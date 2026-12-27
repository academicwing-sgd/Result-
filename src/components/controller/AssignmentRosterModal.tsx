import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Link2Off,
  RefreshCw,
  Search,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
  AcademicSchemeState,
  ClassRecord,
  StudentRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../../types/domain';
import {
  isUnknownActionError,
  readCachedAcademicScheme,
  resolveSchemeForClass,
  writeCachedAcademicScheme,
} from '../../utils/academicScheme';
import {
  classifyStudentForAssignment,
  getHiddenStudentIdsForAssignment,
  readCachedRosterExclusions,
  updateCachedAssignmentExclusions,
  writeCachedRosterExclusions,
  type RosterExclusionsMap,
  type StudentAssignmentClassification,
} from '../../utils/teacherRosterFilter';

interface AssignmentRosterModalProps {
  assignment: TeacherAssignmentRecord | null;
  classes: ClassRecord[];
  subjects: SubjectRecord[];
  onClose: () => void;
  onChanged?: () => void;
}

type RosterTab = 'ASSIGNED' | 'HIDDEN' | 'ADD_CLASSMATES';

export function AssignmentRosterModal({
  assignment,
  classes,
  subjects,
  onClose,
  onChanged,
}: AssignmentRosterModalProps) {
  const [tab, setTab] = useState<RosterTab>('ASSIGNED');
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [exclusionsMap, setExclusionsMap] = useState<RosterExclusionsMap>(() =>
    readCachedRosterExclusions()
  );
  const [scheme, setScheme] = useState<AcademicSchemeState | null>(() => readCachedAcademicScheme());
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [reasonFilter, setReasonFilter] = useState<'ALL' | 'IRRELEVANT' | 'ENROLLED'>('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadRoster = useCallback(async () => {
    if (!assignment) return;
    setLoading(true);
    setError(null);
    setSelectedIds(new Set());
    try {
      const studentList = await apiClient.listCollegeStudents({
        class_id: assignment.class_id,
      });
      setStudents(studentList.filter((s) => s.is_active !== false));

      try {
        const remoteMap = await apiClient.getRosterExclusions();
        setExclusionsMap(remoteMap);
        writeCachedRosterExclusions(remoteMap);
      } catch {
        setExclusionsMap(readCachedRosterExclusions());
      }

      try {
        const remoteScheme = await apiClient.getAcademicScheme();
        setScheme(remoteScheme);
        writeCachedAcademicScheme(remoteScheme);
      } catch {
        setScheme(readCachedAcademicScheme());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load class students for this assignment.');
    } finally {
      setLoading(false);
    }
  }, [assignment]);

  useEffect(() => {
    if (assignment) {
      setTab('ASSIGNED');
      setSearch('');
      setReasonFilter('ALL');
      setNotice(null);
      void loadRoster();
    }
  }, [assignment, loadRoster]);

  const targetClass = useMemo(
    () => (assignment ? classes.find((c) => c.class_id === assignment.class_id) || null : null),
    [assignment, classes]
  );

  const classScheme = useMemo(
    () => (targetClass ? resolveSchemeForClass(scheme, targetClass, subjects) : null),
    [scheme, targetClass, subjects]
  );

  const hiddenIdSet = useMemo(() => {
    if (!assignment) return new Set<string>();
    return new Set(getHiddenStudentIdsForAssignment(exclusionsMap, assignment.assignment_id));
  }, [exclusionsMap, assignment]);

  const classifiedRows = useMemo(() => {
    if (!assignment) return [] as Array<{ student: StudentRecord; info: StudentAssignmentClassification }>;
    return students
      .map((student) => ({
        student,
        info: classifyStudentForAssignment(student, assignment, hiddenIdSet),
      }))
      .sort((a, b) => a.student.roll_no.localeCompare(b.student.roll_no, undefined, { numeric: true }));
  }, [students, assignment, hiddenIdSet]);

  const assignedRows = useMemo(
    () => classifiedRows.filter((r) => r.info.isShownOnSheet),
    [classifiedRows]
  );
  const hiddenRows = useMemo(
    () => classifiedRows.filter((r) => r.info.isHidden),
    [classifiedRows]
  );
  const addableRows = useMemo(
    () => classifiedRows.filter((r) => r.info.status === 'NOT_ENROLLED'),
    [classifiedRows]
  );

  const counts = useMemo(() => {
    let enrolled = 0;
    let emptyFallback = 0;
    let sectionMismatch = 0;
    for (const r of assignedRows) {
      if (r.info.status === 'ENROLLED') enrolled += 1;
      else if (r.info.status === 'EMPTY_SUBJECTS_FALLBACK') emptyFallback += 1;
      else if (r.info.status === 'SECTION_MISMATCH') sectionMismatch += 1;
    }
    return {
      shown: assignedRows.length,
      enrolled,
      emptyFallback,
      sectionMismatch,
      irrelevant: emptyFallback + sectionMismatch,
      hidden: hiddenRows.length,
      addable: addableRows.length,
    };
  }, [assignedRows, hiddenRows, addableRows]);

  const visibleRows = useMemo(() => {
    const base = tab === 'ASSIGNED' ? assignedRows : tab === 'HIDDEN' ? hiddenRows : addableRows;
    const q = search.trim().toLowerCase();
    return base.filter(({ student, info }) => {
      if (tab === 'ASSIGNED') {
        if (reasonFilter === 'IRRELEVANT' && !info.isIrrelevant) return false;
        if (reasonFilter === 'ENROLLED' && info.status !== 'ENROLLED') return false;
      }
      if (!q) return true;
      return (
        student.roll_no.toLowerCase().includes(q) ||
        student.student_name.toLowerCase().includes(q) ||
        (student.registration_no || '').toLowerCase().includes(q) ||
        (student.section_name || '').toLowerCase().includes(q) ||
        info.badgeLabel.toLowerCase().includes(q)
      );
    });
  }, [tab, assignedRows, hiddenRows, addableRows, search, reasonFilter]);

  if (!assignment) return null;

  async function persistHiddenIds(nextHiddenIds: string[], successMessage: string) {
    if (!assignment) return;
    const deduped = Array.from(new Set(nextHiddenIds.map(String).filter(Boolean)));
    const nextCache = updateCachedAssignmentExclusions(assignment.assignment_id, deduped);
    setExclusionsMap(nextCache);
    try {
      await apiClient.setRosterExclusions(assignment.assignment_id, deduped);
      setNotice(successMessage);
    } catch (err) {
      if (isUnknownActionError(err)) {
        setNotice(
          `${successMessage} (Saved locally. For live server-side hiding before Apps Script redeploy, use "Unlink Subject" or "Fix Empty via Scheme".)`
        );
      } else {
        setError(err instanceof Error ? err.message : 'Unable to save hidden students on server.');
      }
    }
    onChanged?.();
  }

  async function handleHideStudents(idsToHide: string[]) {
    if (idsToHide.length === 0) return;
    setBulkBusy(true);
    setError(null);
    const next = Array.from(new Set([...Array.from(hiddenIdSet), ...idsToHide]));
    await persistHiddenIds(next, `Hidden ${idsToHide.length} student(s) from this teacher’s assigned list.`);
    setSelectedIds(new Set());
    setBulkBusy(false);
  }

  async function handleRestoreStudents(idsToRestore: string[]) {
    if (idsToRestore.length === 0) return;
    setBulkBusy(true);
    setError(null);
    const drop = new Set(idsToRestore);
    const next = Array.from(hiddenIdSet).filter((id) => !drop.has(id));
    await persistHiddenIds(next, `Restored ${idsToRestore.length} student(s) to this teacher’s assigned list.`);
    setSelectedIds(new Set());
    setBulkBusy(false);
  }

  async function handleUnlinkSubject(student: StudentRecord) {
    if (!assignment) return;
    setBusyId(student.student_id);
    setError(null);
    try {
      const nextSubjects = (student.enrolled_subject_ids || []).filter(
        (id) => String(id) !== String(assignment.subject_id)
      );
      await apiClient.updateCollegeStudent(student.student_id, {
        enrolled_subject_ids: nextSubjects,
      });
      setStudents((prev) =>
        prev.map((s) =>
          s.student_id === student.student_id ? { ...s, enrolled_subject_ids: nextSubjects } : s
        )
      );
      setNotice(
        `Unlinked ${assignment.subject_code} from ${student.student_name} (Roll ${student.roll_no}) immediately on the server.${
          nextSubjects.length === 0
            ? ' Note: student now has 0 subjects — apply the scheme if they should be excluded from all other sheets.'
            : ''
        }`
      );
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlink subject from student.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleEnrollStudents(targetStudents: StudentRecord[]) {
    if (!assignment || targetStudents.length === 0) return;
    setBulkBusy(true);
    setError(null);
    let updatedCount = 0;
    try {
      for (const student of targetStudents) {
        const nextSubjects = Array.from(
          new Set([...(student.enrolled_subject_ids || []).map(String), String(assignment.subject_id)])
        );
        await apiClient.updateCollegeStudent(student.student_id, {
          enrolled_subject_ids: nextSubjects,
        });
        setStudents((prev) =>
          prev.map((s) =>
            s.student_id === student.student_id ? { ...s, enrolled_subject_ids: nextSubjects } : s
          )
        );
        updatedCount += 1;
      }
      setSelectedIds(new Set());
      setNotice(`Linked ${updatedCount} student(s) to ${assignment.subject_code} (${assignment.class_name}).`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enroll selected students.');
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleApplySchemeToEmpty(targetStudents: StudentRecord[]) {
    if (!classScheme?.hasConfiguredSubjects) {
      setError('No Part-I / Part-II scheme subjects configured for this class yet. Open Subjects & Classes → Scheme to configure.');
      return;
    }
    setBulkBusy(true);
    setError(null);
    let fixedCount = 0;
    try {
      for (const student of targetStudents) {
        await apiClient.updateCollegeStudent(student.student_id, {
          enrolled_subject_ids: classScheme.subjectIds,
        });
        setStudents((prev) =>
          prev.map((s) =>
            s.student_id === student.student_id
              ? { ...s, enrolled_subject_ids: [...classScheme.subjectIds] }
              : s
          )
        );
        fixedCount += 1;
      }
      setNotice(
        `Applied ${classScheme.label} scheme (${classScheme.subjectIds.length} subjects) to ${fixedCount} student(s). Empty-subject fallback removed immediately on the server.`
      );
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply scheme subjects to empty students.');
    } finally {
      setBulkBusy(false);
    }
  }

  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every(({ student }) => selectedIds.has(student.student_id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleRows.map(({ student }) => student.student_id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-5xl max-h-[92vh] bg-white border border-slate-200 rounded-2xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50/70">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Users className="h-5 w-5 text-[#0F294A] shrink-0" />
              <h3 className="text-base font-semibold text-slate-900">
                Manage Teacher Assigned Student List
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              <span className="font-semibold text-slate-900">{assignment.teacher_name}</span>
              {' · '}
              <span className="font-mono font-semibold text-[#0F294A]">
                {assignment.subject_code} {assignment.subject_name}
              </span>
              {' · '}
              <span>{assignment.class_name}</span>
              {assignment.section_name ? ` · Section ${assignment.section_name}` : ' · All Sections'}
              {` · Session ${assignment.academic_session}`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadRoster()}
              disabled={loading}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close roster modal"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          ) : null}
          {notice ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
              {notice}
            </div>
          ) : null}

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <span className="block text-[11px] text-slate-500">Shown on Sheet</span>
              <span className="mt-0.5 block text-xl font-mono font-semibold text-[#0F294A] tabular-nums">
                {counts.shown}
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <span className="block text-[11px] text-slate-500">Properly Enrolled</span>
              <span className="mt-0.5 block text-xl font-mono font-semibold text-[#15803D] tabular-nums">
                {counts.enrolled}
              </span>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <span className="block text-[11px] text-amber-900">No Subjects Set</span>
              <span className="mt-0.5 block text-xl font-mono font-semibold text-amber-800 tabular-nums">
                {counts.emptyFallback}
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <span className="block text-[11px] text-slate-500">Hidden Irrelevant</span>
              <span className="mt-0.5 block text-xl font-mono font-semibold text-slate-800 tabular-nums">
                {counts.hidden}
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 col-span-2 sm:col-span-1">
              <span className="block text-[11px] text-slate-500">Unlinked Classmates</span>
              <span className="mt-0.5 block text-xl font-mono font-semibold text-slate-700 tabular-nums">
                {counts.addable}
              </span>
            </div>
          </div>

          {/* Root Cause Auto-Fix Banner */}
          {counts.emptyFallback > 0 ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    Root Cause Found: {counts.emptyFallback} student(s) have empty enrolled subjects
                  </p>
                  <p className="mt-0.5 text-amber-900">
                    When a student has zero enrolled subjects, the portal shows them on EVERY teacher&apos;s mark sheet in this class. Apply their Part-I / Part-II scheme once to fix this permanently on the live server.
                  </p>
                </div>
              </div>
              {classScheme?.hasConfiguredSubjects ? (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() =>
                    void handleApplySchemeToEmpty(
                      assignedRows
                        .filter((r) => r.info.status === 'EMPTY_SUBJECTS_FALLBACK')
                        .map((r) => r.student)
                    )
                  }
                  className="min-h-[36px] shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Apply Scheme ({counts.emptyFallback})
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Tabs + Filter + Search */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ASSIGNED', label: `Assigned List (${counts.shown})` },
                  { id: 'HIDDEN', label: `Hidden (${counts.hidden})` },
                  { id: 'ADD_CLASSMATES', label: `Add Classmates (${counts.addable})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setSelectedIds(new Set());
                  }}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                    tab === t.id
                      ? 'bg-[#0F294A] text-white border-[#0F294A]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {tab === 'ASSIGNED' ? (
                <select
                  aria-label="Filter inclusion reason"
                  value={reasonFilter}
                  onChange={(e) => setReasonFilter(e.target.value as 'ALL' | 'IRRELEVANT' | 'ENROLLED')}
                  className="min-h-[36px] px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Shown ({counts.shown})</option>
                  <option value="IRRELEVANT">Irrelevant / Flagged ({counts.irrelevant})</option>
                  <option value="ENROLLED">Properly Enrolled ({counts.enrolled})</option>
                </select>
              ) : null}
              <div className="relative w-full sm:w-56">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search roll no, name..."
                  className="w-full min-h-[36px] pl-8 pr-3 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>
          </div>

          {/* Bulk Action Toolbar */}
          {selectedIds.size > 0 ? (
            <div className="rounded-lg border border-[#0F294A]/20 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800">
                {selectedIds.size} student(s) selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {tab === 'ASSIGNED' ? (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleHideStudents(Array.from(selectedIds))}
                    className="min-h-[32px] inline-flex items-center gap-1 px-3 py-1 rounded-md bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    Hide Selected from List
                  </button>
                ) : tab === 'HIDDEN' ? (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleRestoreStudents(Array.from(selectedIds))}
                    className="min-h-[32px] inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[#15803D] text-white font-semibold hover:bg-[#166534] disabled:opacity-50"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Restore Selected
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() =>
                      void handleEnrollStudents(
                        addableRows
                          .filter((r) => selectedIds.has(r.student.student_id))
                          .map((r) => r.student)
                      )
                    }
                    className="min-h-[32px] inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[#15803D] text-white font-semibold hover:bg-[#166534] disabled:opacity-50"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Enroll Selected in {assignment.subject_code}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-slate-600 hover:underline px-1.5"
                >
                  Clear
                </button>
              </div>
            </div>
          ) : null}

          {/* Table */}
          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600">
              Loading students for {assignment.class_name}...
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600">
              {tab === 'HIDDEN'
                ? 'No hidden students for this teacher assignment.'
                : tab === 'ADD_CLASSMATES'
                  ? 'All active students in this class are already linked or using the empty-subjects fallback.'
                  : 'No students match the current filter.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-[380px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                  <tr className="text-slate-500 uppercase tracking-wider">
                    <th className="py-2.5 pl-3 pr-2 w-8">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all visible students"
                        className="rounded border-slate-300"
                      />
                    </th>
                    <th className="py-2.5 px-2 font-semibold">Roll No</th>
                    <th className="py-2.5 px-2 font-semibold">Student</th>
                    <th className="py-2.5 px-2 font-semibold">Section</th>
                    <th className="py-2.5 px-2 font-semibold">Reason / Status</th>
                    <th className="py-2.5 pl-2 pr-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {visibleRows.map(({ student, info }) => {
                    const isBusy = busyId === student.student_id || bulkBusy;
                    const badgeStyle =
                      info.status === 'ENROLLED'
                        ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
                        : info.status === 'EMPTY_SUBJECTS_FALLBACK'
                          ? 'bg-amber-50 text-amber-900 border-amber-300'
                          : info.status === 'SECTION_MISMATCH'
                            ? 'bg-orange-50 text-orange-900 border-orange-300'
                            : info.status === 'HIDDEN'
                              ? 'bg-slate-200 text-slate-700 border-slate-300'
                              : 'bg-slate-50 text-slate-600 border-slate-200';
                    return (
                      <tr key={student.student_id} className="hover:bg-slate-50/80">
                        <td className="py-2.5 pl-3 pr-2">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(student.student_id)}
                            onChange={() => toggleSelectOne(student.student_id)}
                            aria-label={`Select ${student.student_name}`}
                            className="rounded border-slate-300"
                          />
                        </td>
                        <td className="py-2.5 px-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {student.roll_no}
                        </td>
                        <td className="py-2.5 px-2">
                          <p className="font-medium text-slate-900">{student.student_name}</p>
                          <p className="text-[11px] text-slate-500">
                            {student.father_name || '—'}
                            {student.registration_no ? ` · ${student.registration_no}` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-2 font-mono text-slate-700">
                          {student.section_name || '—'}
                        </td>
                        <td className="py-2.5 px-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold border rounded ${badgeStyle}`}
                          >
                            {info.status === 'ENROLLED' ? <CheckCircle2 className="h-3 w-3" /> : null}
                            {info.badgeLabel}
                          </span>
                          <p className="mt-0.5 text-[11px] text-slate-500 max-w-xs">{info.explanation}</p>
                        </td>
                        <td className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            {tab === 'ASSIGNED' ? (
                              <>
                                {info.emptyEnrolledSubjects && classScheme?.hasConfiguredSubjects ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleApplySchemeToEmpty([student])}
                                    className="min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                                  >
                                    <Sparkles className="h-3 w-3" />
                                    Apply Scheme
                                  </button>
                                ) : null}
                                {info.explicitlyEnrolled ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleUnlinkSubject(student)}
                                    title="Remove this subject from the student's enrollment"
                                    className="min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 bg-white text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                                  >
                                    <Link2Off className="h-3 w-3" />
                                    Unlink
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleHideStudents([student.student_id])}
                                  title="Hide irrelevant student from this teacher's list"
                                  className="min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                                >
                                  <EyeOff className="h-3 w-3" />
                                  Hide
                                </button>
                              </>
                            ) : tab === 'HIDDEN' ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRestoreStudents([student.student_id])}
                                className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-[11px] font-semibold text-[#15803D] hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <Eye className="h-3 w-3" />
                                Restore
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleEnrollStudents([student])}
                                className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#15803D] text-[11px] font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                              >
                                <UserPlus className="h-3 w-3" />
                                Enroll
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
