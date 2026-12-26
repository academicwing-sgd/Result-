import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  GraduationCap,
  Lock,
  Save,
  Search,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  areSchemeGroupsEqual,
  buildNormalizedSchemeGroups,
  formatLockTimestamp,
  isUnknownActionError,
  makeSchemeGroupKey,
  OTHER_SCHEME_STREAM,
  STANDARD_SCHEME_STREAMS,
  suggestSubjectsForGroup,
  writeCachedAcademicScheme,
  YEAR_LEVEL_OPTIONS,
} from '../../utils/academicScheme';
import type {
  AcademicSchemeGroup,
  AcademicSchemeState,
  AcademicSchemeStreamKey,
  AcademicYearLevel,
  AuthUser,
  ClassRecord,
  SubjectRecord,
} from '../../types/domain';

interface AcademicSchemeManagerProps {
  currentUser?: AuthUser;
  classes: ClassRecord[];
  subjects: SubjectRecord[];
  scheme: AcademicSchemeState;
  localOnlyFallback: boolean;
  onSchemeChange: (next: AcademicSchemeState) => void;
  onFeedback?: (msg: string) => void;
  onError?: (msg: string | null) => void;
}

export function AcademicSchemeManager({
  currentUser,
  classes,
  subjects,
  scheme,
  localOnlyFallback,
  onSchemeChange,
  onFeedback,
  onError,
}: AcademicSchemeManagerProps) {
  const isSysAdmin = currentUser?.role === 'SYSTEM_ADMIN';
  const isFocalPerson = currentUser?.role === 'DISTRICT_FOCAL_PERSON';
  const canEditRole = isSysAdmin || isFocalPerson;
  const isLocked = Boolean(scheme.is_locked);
  const canEdit = canEditRole && !isLocked;

  const [selectedYear, setSelectedYear] = useState<AcademicYearLevel>(1);
  const [selectedStream, setSelectedStream] = useState<AcademicSchemeStreamKey>('FSC_PRE_MED');
  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [saving, setSaving] = useState(false);
  const [lockSaving, setLockSaving] = useState(false);
  const [confirmLockModal, setConfirmLockModal] = useState<'LOCK' | 'UNLOCK' | null>(null);

  const baselineGroups = useMemo(
    () => buildNormalizedSchemeGroups(scheme, classes, subjects),
    [scheme, classes, subjects]
  );

  const [draftGroups, setDraftGroups] = useState<Record<string, AcademicSchemeGroup>>(baselineGroups);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!touched) {
      setDraftGroups(baselineGroups);
    }
  }, [baselineGroups, touched]);

  const activeGroupKey = makeSchemeGroupKey(selectedYear, selectedStream);

  // Include 'OTHER' card only if present for the currently selected year
  const streamsForSelectedYear = useMemo(() => {
    const otherKey = makeSchemeGroupKey(selectedYear, 'OTHER');
    return draftGroups[otherKey]
      ? [...STANDARD_SCHEME_STREAMS, OTHER_SCHEME_STREAM]
      : [...STANDARD_SCHEME_STREAMS];
  }, [draftGroups, selectedYear]);

  // If user switches year and OTHER does not exist for that year, fall back to FSC_PRE_MED
  useEffect(() => {
    if (!streamsForSelectedYear.some((s) => s.key === selectedStream)) {
      setSelectedStream('FSC_PRE_MED');
    }
  }, [streamsForSelectedYear, selectedStream]);

  const activeGroup: AcademicSchemeGroup = useMemo(() => {
    const existing = draftGroups[activeGroupKey];
    if (existing) return existing;
    const meta =
      streamsForSelectedYear.find((s) => s.key === selectedStream) || STANDARD_SCHEME_STREAMS[0];
    return {
      key: activeGroupKey,
      year_level: selectedYear,
      stream_key: selectedStream,
      label: meta.label,
      class_ids: [],
      subject_ids: [],
    };
  }, [draftGroups, activeGroupKey, streamsForSelectedYear, selectedStream, selectedYear]);

  const isDirty = useMemo(
    () => canEdit && !areSchemeGroupsEqual(draftGroups, baselineGroups),
    [canEdit, draftGroups, baselineGroups]
  );

  const yearClasses = useMemo(
    () => classes.filter((c) => (c.year_level === 2 ? 2 : 1) === selectedYear),
    [classes, selectedYear]
  );

  const availableStreams = useMemo(() => {
    const set = new Set<string>();
    for (const s of subjects) {
      set.add((s.stream || 'General').trim() || 'General');
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [subjects]);

  const selectedClassIdSet = useMemo(() => new Set(activeGroup.class_ids), [activeGroup.class_ids]);
  const selectedSubjectIdSet = useMemo(
    () => new Set(activeGroup.subject_ids),
    [activeGroup.subject_ids]
  );

  const visibleSubjects = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    return subjects.filter((s) => {
      const st = (s.stream || 'General').trim() || 'General';
      if (subjectFilter === 'SELECTED' && !selectedSubjectIdSet.has(s.subject_id)) return false;
      if (subjectFilter === 'UNSELECTED' && selectedSubjectIdSet.has(s.subject_id)) return false;
      if (
        subjectFilter !== 'ALL' &&
        subjectFilter !== 'SELECTED' &&
        subjectFilter !== 'UNSELECTED' &&
        st !== subjectFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.subject_name.toLowerCase().includes(q) ||
        s.subject_code.toLowerCase().includes(q) ||
        st.toLowerCase().includes(q)
      );
    });
  }, [subjects, subjectSearch, subjectFilter, selectedSubjectIdSet]);

  const classById = useMemo(() => {
    const map = new Map<string, ClassRecord>();
    for (const c of classes) map.set(c.class_id, c);
    return map;
  }, [classes]);

  function updateActiveGroup(updater: (prev: AcademicSchemeGroup) => AcademicSchemeGroup) {
    if (!canEdit) return;
    setTouched(true);
    setDraftGroups((prev) => {
      const current = prev[activeGroupKey] || activeGroup;
      return {
        ...prev,
        [activeGroupKey]: updater(current),
      };
    });
  }

  function toggleClassLink(classId: string, checked: boolean) {
    updateActiveGroup((grp) => ({
      ...grp,
      class_ids: checked
        ? Array.from(new Set([...grp.class_ids, classId]))
        : grp.class_ids.filter((id) => id !== classId),
    }));
  }

  function toggleSubjectLink(subjectId: string, checked: boolean) {
    updateActiveGroup((grp) => ({
      ...grp,
      subject_ids: checked
        ? Array.from(new Set([...grp.subject_ids, subjectId]))
        : grp.subject_ids.filter((id) => id !== subjectId),
    }));
  }

  function handleAutoSuggestForActive() {
    const suggested = suggestSubjectsForGroup(subjects, selectedYear, selectedStream);
    updateActiveGroup((grp) => ({
      ...grp,
      subject_ids: Array.from(new Set([...grp.subject_ids, ...suggested])),
    }));
    onFeedback?.(
      `Added ${suggested.length} suggested subject(s) for ${
        selectedYear === 1 ? 'Part-I' : 'Part-II'
      } ${activeGroup.label}. Click "Save Scheme" to persist.`
    );
  }

  function handleCheckVisibleSubjects() {
    const ids = visibleSubjects.map((s) => s.subject_id);
    updateActiveGroup((grp) => ({
      ...grp,
      subject_ids: Array.from(new Set([...grp.subject_ids, ...ids])),
    }));
  }

  function handleClearActiveSubjects() {
    updateActiveGroup((grp) => ({
      ...grp,
      subject_ids: [],
    }));
  }

  function handleDiscard() {
    setDraftGroups(baselineGroups);
    setTouched(false);
    onError?.(null);
  }

  async function handleSaveScheme() {
    if (!canEdit) return;
    setSaving(true);
    onError?.(null);
    try {
      const saved = await apiClient.saveAcademicScheme(draftGroups);
      writeCachedAcademicScheme(saved);
      onSchemeChange(saved);
      setTouched(false);
      onFeedback?.(
        'Saved Part-I & Part-II classes and subjects scheme. All existing student, assignment, and marks records remain untouched.'
      );
    } catch (err) {
      if (isUnknownActionError(err)) {
        const now = new Date().toISOString();
        const localNext: AcademicSchemeState = {
          ...scheme,
          version: 1,
          groups: draftGroups,
          updated_at: now,
          updated_by: currentUser?.user_id || null,
          updated_by_name: currentUser?.full_name || currentUser?.username || 'Local Admin',
        };
        writeCachedAcademicScheme(localNext);
        onSchemeChange(localNext);
        setTouched(false);
        onFeedback?.(
          'Saved scheme locally in this browser. Redeploy GAS_BACKEND/MasterDataService.gs, Router.gs, and worker/src/index.ts to sync across all colleges.'
        );
      } else {
        onError?.(err instanceof Error ? err.message : 'Failed to save academic scheme.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmLock(targetLocked: boolean) {
    if (!isSysAdmin) return;
    setLockSaving(true);
    onError?.(null);
    try {
      let updatedScheme = scheme;
      if (targetLocked && isDirty) {
        try {
          updatedScheme = await apiClient.saveAcademicScheme(draftGroups);
          writeCachedAcademicScheme(updatedScheme);
          onSchemeChange(updatedScheme);
          setTouched(false);
        } catch (saveErr) {
          if (!isUnknownActionError(saveErr)) throw saveErr;
          const now = new Date().toISOString();
          updatedScheme = {
            ...scheme,
            groups: draftGroups,
            updated_at: now,
            updated_by: currentUser?.user_id || null,
            updated_by_name: currentUser?.full_name || currentUser?.username || 'System Admin',
          };
          writeCachedAcademicScheme(updatedScheme);
          onSchemeChange(updatedScheme);
          setTouched(false);
        }
      }

      const lockedState = await apiClient.setAcademicSchemeLock(targetLocked);
      writeCachedAcademicScheme(lockedState);
      onSchemeChange(lockedState);
      setConfirmLockModal(null);
      onFeedback?.(
        targetLocked
          ? 'Scheme setup is now LOCKED. Controllers can no longer alter classes or subjects, while all existing records remain safe and accessible.'
          : 'Scheme setup is now UNLOCKED. System Admin and District Focal Person can update the scheme.'
      );
    } catch (err) {
      if (isUnknownActionError(err)) {
        const now = new Date().toISOString();
        const localNext: AcademicSchemeState = {
          ...scheme,
          groups: targetLocked && isDirty ? draftGroups : scheme.groups,
          is_locked: targetLocked,
          locked_at: targetLocked ? now : null,
          locked_by: targetLocked ? currentUser?.user_id || null : null,
          locked_by_name: targetLocked
            ? currentUser?.full_name || currentUser?.username || 'System Admin'
            : null,
          updated_at: now,
          updated_by: currentUser?.user_id || null,
          updated_by_name: currentUser?.full_name || currentUser?.username || 'System Admin',
        };
        writeCachedAcademicScheme(localNext);
        onSchemeChange(localNext);
        setTouched(false);
        setConfirmLockModal(null);
        onFeedback?.(
          targetLocked
            ? 'Scheme locked in this browser. Redeploy MasterDataService.gs, Router.gs, and worker/src/index.ts to enforce the lock on every Controller device.'
            : 'Scheme unlocked in this browser.'
        );
      } else {
        onError?.(err instanceof Error ? err.message : 'Unable to update lock state.');
      }
    } finally {
      setLockSaving(false);
    }
  }

  return (
    <div className="space-y-5 mt-5">
      {/* SysAdmin Lock Banner & Action Bar */}
      <div
        className={`rounded-xl border p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 ${
          isLocked
            ? 'border-amber-300 bg-amber-50/80'
            : 'border-slate-200 bg-slate-50/70'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
              isLocked ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-[#15803D]'
            }`}
          >
            {isLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">
              {isLocked
                ? 'Scheme Setup Locked by System Administrator'
                : 'Scheme Setup Unlocked (Editable)'}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              {isLocked
                ? `Controllers cannot change offered classes, subjects, or add/edit subjects. All existing student rosters, assignments, marks, and historical records remain safe.${
                    scheme.locked_by_name
                      ? ` Locked by ${scheme.locked_by_name}${
                          scheme.locked_at ? ` on ${formatLockTimestamp(scheme.locked_at)}` : ''
                        }.`
                      : ''
                  }`
                : 'Organize the scheme by Year (Part-I / Part-II), then Class (F.Sc Pre-Med, F.Sc Pre-Eng, ICS, F.A-IT, F.A), then Subjects. Once finalized, System Admin can lock setup across the Controller Portal.'}
            </p>
            {localOnlyFallback ? (
              <p className="mt-1 text-[11px] font-medium text-amber-800">
                Running in local browser mode until GAS_BACKEND/MasterDataService.gs, Router.gs, and worker/src/index.ts are redeployed for cross-device lock sync.
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canEdit && isDirty ? (
            <>
              <button
                type="button"
                onClick={handleDiscard}
                disabled={saving}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => void handleSaveScheme()}
                disabled={saving}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving...' : 'Save Scheme'}
              </button>
            </>
          ) : null}

          {isSysAdmin ? (
            <button
              type="button"
              disabled={lockSaving || saving}
              onClick={() => setConfirmLockModal(isLocked ? 'UNLOCK' : 'LOCK')}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${
                isLocked
                  ? 'border border-amber-400 bg-white text-amber-900 hover:bg-amber-100'
                  : 'bg-[#0F294A] text-white hover:bg-[#1a3d6b]'
              }`}
            >
              {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {isLocked ? 'Unlock Setup' : 'Lock Setup'}
            </button>
          ) : null}
        </div>
      </div>

      {/* Step 1: Select Year Level */}
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Step 1 · Select Year
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {YEAR_LEVEL_OPTIONS.map((yr) => {
            const isActive = selectedYear === yr.year;
            const yearGroups = Object.values(draftGroups).filter((g) => g.year_level === yr.year);
            const linkedClassesTotal = new Set(yearGroups.flatMap((g) => g.class_ids)).size;
            const mappedSubjectsTotal = new Set(yearGroups.flatMap((g) => g.subject_ids)).size;
            return (
              <button
                key={yr.year}
                type="button"
                onClick={() => setSelectedYear(yr.year)}
                className={`text-left rounded-xl border p-4 transition-colors ${
                  isActive
                    ? 'border-[#0F294A] bg-[#0F294A] text-white'
                    : 'border-slate-200 bg-white text-slate-900 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-semibold">{yr.title}</p>
                    <p
                      className={`text-xs mt-0.5 ${
                        isActive ? 'text-slate-200' : 'text-slate-500'
                      }`}
                    >
                      {yr.subtitle}
                    </p>
                  </div>
                  <div className="text-right text-xs font-mono tabular-nums">
                    <p className={isActive ? 'text-emerald-300 font-semibold' : 'text-[#15803D] font-semibold'}>
                      {mappedSubjectsTotal} subject(s)
                    </p>
                    <p className={isActive ? 'text-slate-300' : 'text-slate-500'}>
                      {linkedClassesTotal} class(es)
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 2: Select Class / Stream */}
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Step 2 · Select Class for {selectedYear === 1 ? 'Part-I' : 'Part-II'}
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {streamsForSelectedYear.map((meta) => {
            const key = makeSchemeGroupKey(selectedYear, meta.key);
            const grp = draftGroups[key];
            const isActive = selectedStream === meta.key;
            const clsCount = grp?.class_ids.length || 0;
            const subCount = grp?.subject_ids.length || 0;
            return (
              <button
                key={meta.key}
                type="button"
                onClick={() => setSelectedStream(meta.key)}
                className={`text-left rounded-xl border px-3.5 py-3 transition-colors ${
                  isActive
                    ? 'border-[#15803D] bg-emerald-50 ring-1 ring-[#15803D]'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <p
                  className={`text-sm font-semibold truncate ${
                    isActive ? 'text-[#0F294A]' : 'text-slate-900'
                  }`}
                >
                  {meta.label}
                </p>
                <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                  {clsCount} cls · {subCount} subj
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 3: Linked Classes & Subjects Configuration */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-50/60">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Step 3 · Configure Classes &amp; Subjects
            </p>
            <h3 className="text-base font-semibold text-slate-900 mt-0.5">
              {selectedYear === 1 ? 'Part-I' : 'Part-II'} — {activeGroup.label}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono tabular-nums text-slate-700 bg-white border border-slate-200 rounded-md px-2.5 py-1">
              {activeGroup.class_ids.length} linked class(es)
            </span>
            <span className="font-mono tabular-nums text-[#15803D] font-semibold bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">
              {activeGroup.subject_ids.length} assigned subject(s)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
          {/* Linked District Classes */}
          <div className="xl:col-span-4 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <GraduationCap className="h-4 w-4 text-[#0F294A]" />
                Linked District Classes ({selectedYear === 1 ? 'Part-I' : 'Part-II'})
              </h4>
            </div>
            <p className="text-[11px] text-slate-500">
              Link existing {selectedYear === 1 ? 'Part-I' : 'Part-II'} class records belonging to{' '}
              <span className="font-semibold text-slate-700">{activeGroup.label}</span>. Underlying class records stay untouched.
            </p>

            {yearClasses.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                No {selectedYear === 1 ? 'Part-I' : 'Part-II'} classes found in the catalog yet.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                {yearClasses.map((cls) => {
                  const checked = selectedClassIdSet.has(cls.class_id);
                  return (
                    <label
                      key={cls.class_id}
                      className={`flex items-start gap-2.5 px-3 py-2.5 text-xs transition-colors ${
                        canEdit ? 'cursor-pointer' : 'cursor-default opacity-80'
                      } ${checked ? 'bg-emerald-50/50' : 'hover:bg-slate-50'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canEdit}
                        onChange={(e) => toggleClassLink(cls.class_id, e.target.checked)}
                        className="h-4 w-4 mt-0.5 accent-[#15803D] shrink-0 disabled:cursor-not-allowed"
                      />
                      <span className="min-w-0">
                        <span className="font-medium text-slate-900 block truncate">
                          {cls.class_name}
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {cls.class_code} · {cls.program_group || 'General'}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {activeGroup.class_ids.length > 0 ? (
              <p className="text-[11px] text-slate-600">
                Linked:{' '}
                <span className="font-medium text-slate-800">
                  {activeGroup.class_ids
                    .map((id) => classById.get(id)?.class_code || id)
                    .slice(0, 6)
                    .join(', ')}
                  {activeGroup.class_ids.length > 6
                    ? ` +${activeGroup.class_ids.length - 6} more`
                    : ''}
                </span>
              </p>
            ) : null}
          </div>

          {/* Assigned Subjects */}
          <div className="xl:col-span-8 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <BookOpen className="h-4 w-4 text-[#0F294A]" />
                Subjects in {selectedYear === 1 ? 'Part-I' : 'Part-II'} {activeGroup.label}
              </h4>
              {canEdit ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={handleAutoSuggestForActive}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#0F294A]/30 bg-slate-50 font-semibold text-[#0F294A] hover:bg-slate-100"
                  >
                    <Sparkles className="h-3 w-3" />
                    Auto-Suggest
                  </button>
                  <button
                    type="button"
                    onClick={handleCheckVisibleSubjects}
                    className="px-2.5 py-1 rounded-md border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Check Visible
                  </button>
                  <button
                    type="button"
                    onClick={handleClearActiveSubjects}
                    className="px-2.5 py-1 rounded-md border border-slate-300 font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                </div>
              ) : null}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={subjectSearch}
                  onChange={(e) => setSubjectSearch(e.target.value)}
                  placeholder="Search subject code, name, or stream..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
                />
              </div>
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                aria-label="Filter subjects in scheme"
                className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Subjects ({subjects.length})</option>
                <option value="SELECTED">Assigned ({activeGroup.subject_ids.length})</option>
                <option value="UNSELECTED">
                  Not Assigned ({Math.max(0, subjects.length - activeGroup.subject_ids.length)})
                </option>
                {availableStreams.map((st) => (
                  <option key={st} value={st}>
                    Stream: {st}
                  </option>
                ))}
              </select>
            </div>

            {visibleSubjects.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                No subjects match the current search or filter.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[380px] overflow-y-auto pr-1">
                {visibleSubjects.map((sub) => {
                  const checked = selectedSubjectIdSet.has(sub.subject_id);
                  return (
                    <label
                      key={sub.subject_id}
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs transition-colors ${
                        canEdit ? 'cursor-pointer' : 'cursor-default opacity-85'
                      } ${
                        checked
                          ? 'border-emerald-300 bg-emerald-50/60'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canEdit}
                        onChange={(e) => toggleSubjectLink(sub.subject_id, e.target.checked)}
                        className="h-4 w-4 mt-0.5 accent-[#15803D] shrink-0 disabled:cursor-not-allowed"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-slate-900 block truncate">
                          {sub.subject_name}
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {sub.subject_code} · {sub.stream || 'General'} · {sub.default_max_marks}/
                          {sub.default_pass_marks}
                        </span>
                      </span>
                      {checked ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D] shrink-0 mt-0.5" />
                      ) : null}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Overview Matrix: Part-I vs Part-II across all 5 standard streams */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/60">
          <h4 className="text-xs font-semibold text-slate-800">
            Scheme Overview — Click any cell to inspect or edit
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-4 font-semibold">Class Stream</th>
                <th className="py-2.5 px-4 font-semibold">Part-I (1st Year)</th>
                <th className="py-2.5 px-4 font-semibold">Part-II (2nd Year)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {STANDARD_SCHEME_STREAMS.map((meta) => {
                const g1 = draftGroups[makeSchemeGroupKey(1, meta.key)];
                const g2 = draftGroups[makeSchemeGroupKey(2, meta.key)];
                return (
                  <tr key={meta.key} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{meta.label}</td>
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedYear(1);
                          setSelectedStream(meta.key);
                        }}
                        className={`rounded-md px-2.5 py-1 font-mono tabular-nums transition-colors ${
                          selectedYear === 1 && selectedStream === meta.key
                            ? 'bg-[#0F294A] text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {g1?.class_ids.length || 0} cls · {g1?.subject_ids.length || 0} subj
                      </button>
                    </td>
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedYear(2);
                          setSelectedStream(meta.key);
                        }}
                        className={`rounded-md px-2.5 py-1 font-mono tabular-nums transition-colors ${
                          selectedYear === 2 && selectedStream === meta.key
                            ? 'bg-[#0F294A] text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {g2?.class_ids.length || 0} cls · {g2?.subject_ids.length || 0} subj
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Dirty Sticky Save Bar */}
      {canEdit && isDirty ? (
        <div className="sticky bottom-4 z-30 mx-auto max-w-3xl rounded-xl border border-[#0F294A]/20 bg-[#0F294A] px-5 py-3.5 text-white shadow-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-xs">
            <p className="font-semibold">Unsaved Part-I &amp; Part-II scheme changes</p>
            <p className="text-slate-200 mt-0.5">
              Save to apply your updated class-subject mapping without affecting existing data.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDiscard}
              disabled={saving}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/25 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={() => void handleSaveScheme()}
              disabled={saving}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Scheme'}
            </button>
          </div>
        </div>
      ) : null}

      {/* SysAdmin Lock / Unlock Confirmation Modal */}
      {confirmLockModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    confirmLockModal === 'LOCK'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-[#15803D]'
                  }`}
                >
                  {confirmLockModal === 'LOCK' ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Unlock className="h-4 w-4" />
                  )}
                </div>
                <h3 className="text-base font-semibold text-slate-900">
                  {confirmLockModal === 'LOCK'
                    ? 'Lock Classes & Subjects Setup?'
                    : 'Unlock Classes & Subjects Setup?'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmLockModal(null)}
                className="p-1 rounded-lg hover:bg-slate-100"
                aria-label="Close modal"
              >
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>

            {confirmLockModal === 'LOCK' ? (
              <div className="space-y-2 text-sm text-slate-600">
                <p>
                  Locking will freeze the finalized Part-I &amp; Part-II class and subject setup so College Controllers cannot modify offered classes, offered subjects, spelling merge rules, or add/edit subjects.
                </p>
                <p className="text-xs font-medium text-[#15803D] bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  No existing students, teacher assignments, marks, DMCs, or historical records will be modified or deleted.
                </p>
                {isDirty ? (
                  <p className="text-xs text-amber-800">
                    Your current unsaved scheme changes will be saved automatically before locking.
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                Unlocking allows System Admin and District Focal Person to edit the Part-I &amp; Part-II scheme, and restores college-level configuration on the Controller Portal.
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={lockSaving}
                onClick={() => setConfirmLockModal(null)}
                className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={lockSaving}
                onClick={() => void handleConfirmLock(confirmLockModal === 'LOCK')}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50 ${
                  confirmLockModal === 'LOCK'
                    ? 'bg-[#0F294A] hover:bg-[#1a3d6b]'
                    : 'bg-[#15803D] hover:bg-[#166534]'
                }`}
              >
                {confirmLockModal === 'LOCK' ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Unlock className="h-3.5 w-3.5" />
                )}
                {lockSaving
                  ? 'Updating...'
                  : confirmLockModal === 'LOCK'
                    ? 'Confirm & Lock'
                    : 'Confirm & Unlock'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
