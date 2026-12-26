import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  GraduationCap,
  Layers,
  Lock,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  ACADEMIC_SCHEME_EVENT,
  createEmptyAcademicScheme,
  formatLockTimestamp,
  isUnknownActionError,
  readCachedAcademicScheme,
  writeCachedAcademicScheme,
} from '../../utils/academicScheme';
import { AcademicSchemeManager } from '../academics/AcademicSchemeManager';
import {
  clearCollegeOfferedSubjectIds,
  OFFERED_SUBJECTS_EVENT,
  readCollegeOfferedSubjectIds,
  saveCollegeOfferedSubjectIds,
} from '../../utils/collegeSubjectsFilter';
import {
  analyzeClassDuplicates,
  buildClassMergeModel,
  clearCollegeClassMergePrefs,
  clearCollegeOfferedClassIds,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  readCollegeOfferedClassIds,
  recommendUniqueClassIds,
  saveCollegeClassMergePrefs,
  saveCollegeOfferedClassIds,
  sortClassesGroupingDuplicates,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import type {
  AcademicSchemeState,
  AuthUser,
  ClassRecord,
  StudentRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../../types/domain';

interface CollegeCurriculumConfigPanelProps {
  currentUser: AuthUser;
  onNavigate?: (navId: string) => void;
}

type FocusSection = 'BOTH' | 'SCHEME' | 'SUBJECTS' | 'CLASSES';

function areIdSetsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  for (const id of a) {
    if (!setB.has(id)) return false;
  }
  return true;
}

function areMergePrefsEqual(a: CollegeClassMergePrefs, b: CollegeClassMergePrefs): boolean {
  if (a.enabled !== b.enabled) return false;
  if (Boolean(a.applyToPdfs) !== Boolean(b.applyToPdfs)) return false;
  const aPrimaryKeys = Object.keys(a.primaryByKey);
  const bPrimaryKeys = Object.keys(b.primaryByKey);
  if (aPrimaryKeys.length !== bPrimaryKeys.length) return false;
  for (const k of aPrimaryKeys) {
    if (a.primaryByKey[k] !== b.primaryByKey[k]) return false;
  }
  const aLabelKeys = Object.keys(a.labelByKey);
  const bLabelKeys = Object.keys(b.labelByKey);
  if (aLabelKeys.length !== bLabelKeys.length) return false;
  for (const k of aLabelKeys) {
    if ((a.labelByKey[k] ?? '') !== (b.labelByKey[k] ?? '')) return false;
  }
  return true;
}

export function CollegeCurriculumConfigPanel({
  currentUser,
  onNavigate,
}: CollegeCurriculumConfigPanelProps) {
  const collegeId = currentUser.college_id;

  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [assignments, setAssignments] = useState<TeacherAssignmentRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [focusSection, setFocusSection] = useState<FocusSection>('BOTH');
  const [scheme, setScheme] = useState<AcademicSchemeState>(
    () => readCachedAcademicScheme() || createEmptyAcademicScheme()
  );
  const [schemeLocalOnly, setSchemeLocalOnly] = useState(false);
  const isSchemeLocked = Boolean(scheme.is_locked);

  // Saved baseline prefs
  const [savedSubjectIds, setSavedSubjectIds] = useState<string[] | null>(() =>
    readCollegeOfferedSubjectIds(collegeId)
  );
  const [savedClassIds, setSavedClassIds] = useState<string[] | null>(() =>
    readCollegeOfferedClassIds(collegeId)
  );
  const [savedMergePrefs, setSavedMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(collegeId)
  );

  // Editable draft state
  const [draftSubjectIds, setDraftSubjectIds] = useState<string[]>([]);
  const [draftClassIds, setDraftClassIds] = useState<string[]>([]);
  const [draftMergePrefs, setDraftMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(collegeId)
  );
  const [subjectsTouched, setSubjectsTouched] = useState(false);
  const [classesTouched, setClassesTouched] = useState(false);

  // Filters
  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [classSearch, setClassSearch] = useState('');
  const [classFilter, setClassFilter] = useState('ALL');

  const syncDraftFromSaved = useCallback(
    (sList: SubjectRecord[], cList: ClassRecord[]) => {
      const subSaved = readCollegeOfferedSubjectIds(collegeId);
      const clsSaved = readCollegeOfferedClassIds(collegeId);
      const mergeSaved = readCollegeClassMergePrefs(collegeId);
      setSavedSubjectIds(subSaved);
      setSavedClassIds(clsSaved);
      setSavedMergePrefs(mergeSaved);
      setDraftSubjectIds(subSaved ?? sList.map((s) => s.subject_id));
      setDraftClassIds(clsSaved ?? cList.map((c) => c.class_id));
      setDraftMergePrefs({
        enabled: mergeSaved.enabled,
        applyToPdfs: Boolean(mergeSaved.applyToPdfs),
        primaryByKey: { ...mergeSaved.primaryByKey },
        labelByKey: { ...mergeSaved.labelByKey },
      });
      setSubjectsTouched(false);
      setClassesTouched(false);
    },
    [collegeId]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sList, cList, aList, stList] = await Promise.all([
        apiClient.listSubjects(),
        apiClient.listClasses(),
        apiClient.listTeacherAssignments().catch(() => [] as TeacherAssignmentRecord[]),
        apiClient.listCollegeStudents({ include_inactive: true }).catch(() => [] as StudentRecord[]),
      ]);
      setSubjects(sList);
      setClasses(cList);
      setAssignments(aList);
      setStudents(stList);
      syncDraftFromSaved(sList, cList);
      try {
        const fetchedScheme = await apiClient.getAcademicScheme();
        setScheme(fetchedScheme);
        setSchemeLocalOnly(false);
        writeCachedAcademicScheme(fetchedScheme);
      } catch (schemeErr) {
        if (isUnknownActionError(schemeErr)) setSchemeLocalOnly(true);
        const cached = readCachedAcademicScheme();
        if (cached) setScheme(cached);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load subjects and classes for configuration.'
      );
    } finally {
      setLoading(false);
    }
  }, [syncDraftFromSaved]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Keep in sync if changed from Subjects modal in another tab/panel
  useEffect(() => {
    const onSubEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === collegeId) {
        const latest = readCollegeOfferedSubjectIds(collegeId);
        setSavedSubjectIds(latest);
        if (!subjectsTouched) {
          setDraftSubjectIds(latest ?? subjects.map((s) => s.subject_id));
        }
      }
    };
    const onClsEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === collegeId) {
        const latestCls = readCollegeOfferedClassIds(collegeId);
        const latestMerge = readCollegeClassMergePrefs(collegeId);
        setSavedClassIds(latestCls);
        setSavedMergePrefs(latestMerge);
        if (!classesTouched) {
          setDraftClassIds(latestCls ?? classes.map((c) => c.class_id));
          setDraftMergePrefs({
            enabled: latestMerge.enabled,
            applyToPdfs: Boolean(latestMerge.applyToPdfs),
            primaryByKey: { ...latestMerge.primaryByKey },
            labelByKey: { ...latestMerge.labelByKey },
          });
        }
      }
    };
    window.addEventListener(OFFERED_SUBJECTS_EVENT, onSubEvent);
    window.addEventListener(OFFERED_CLASSES_EVENT, onClsEvent);
    const onSchemeEvent = (evt: Event) => {
      const next = (evt as CustomEvent<AcademicSchemeState>).detail;
      if (next && typeof next === 'object') setScheme(next);
    };
    window.addEventListener(ACADEMIC_SCHEME_EVENT, onSchemeEvent);
    return () => {
      window.removeEventListener(OFFERED_SUBJECTS_EVENT, onSubEvent);
      window.removeEventListener(OFFERED_CLASSES_EVENT, onClsEvent);
      window.removeEventListener(ACADEMIC_SCHEME_EVENT, onSchemeEvent);
    };
  }, [collegeId, subjects, classes, subjectsTouched, classesTouched]);

  // Live usage counts
  const assignmentCountBySubjectId = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assignments) {
      if (a.is_active) map.set(a.subject_id, (map.get(a.subject_id) || 0) + 1);
    }
    return map;
  }, [assignments]);

  const studentCountBySubjectId = useMemo(() => {
    const map = new Map<string, number>();
    for (const st of students) {
      for (const sid of st.enrolled_subject_ids || []) {
        map.set(sid, (map.get(sid) || 0) + 1);
      }
    }
    return map;
  }, [students]);

  const assignmentCountByClassId = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assignments) {
      if (a.is_active) map.set(a.class_id, (map.get(a.class_id) || 0) + 1);
    }
    return map;
  }, [assignments]);

  const studentCountByClassId = useMemo(() => {
    const map = new Map<string, number>();
    for (const st of students) {
      if (st.class_id) map.set(st.class_id, (map.get(st.class_id) || 0) + 1);
    }
    return map;
  }, [students]);

  const combinedUsageByClassId = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of classes) {
      const total =
        (assignmentCountByClassId.get(c.class_id) || 0) +
        (studentCountByClassId.get(c.class_id) || 0);
      if (total > 0) map.set(c.class_id, total);
    }
    return map;
  }, [classes, assignmentCountByClassId, studentCountByClassId]);

  const usedSubjectIds = useMemo(() => {
    const set = new Set<string>();
    for (const [id, cnt] of assignmentCountBySubjectId.entries()) if (cnt > 0) set.add(id);
    for (const [id, cnt] of studentCountBySubjectId.entries()) if (cnt > 0) set.add(id);
    return set;
  }, [assignmentCountBySubjectId, studentCountBySubjectId]);

  const usedClassIds = useMemo(
    () => new Set(combinedUsageByClassId.keys()),
    [combinedUsageByClassId]
  );

  // Merge analysis
  const classDuplicates = useMemo(() => analyzeClassDuplicates(classes), [classes]);
  const draftMergeModel = useMemo(
    () => buildClassMergeModel(classes, draftMergePrefs, combinedUsageByClassId),
    [classes, draftMergePrefs, combinedUsageByClassId]
  );

  // Streams for subject filter
  const availableStreams = useMemo(() => {
    const set = new Set<string>();
    for (const s of subjects) {
      set.add((s.stream || 'General').trim() || 'General');
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [subjects]);

  const draftSubjectSet = useMemo(() => new Set(draftSubjectIds), [draftSubjectIds]);
  const draftClassSet = useMemo(() => new Set(draftClassIds), [draftClassIds]);

  const visibleSubjects = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    return subjects.filter((s) => {
      const stream = (s.stream || 'General').trim() || 'General';
      if (subjectFilter === 'SELECTED' && !draftSubjectSet.has(s.subject_id)) return false;
      if (subjectFilter === 'HIDDEN' && draftSubjectSet.has(s.subject_id)) return false;
      if (subjectFilter === 'ASSIGNED' && !usedSubjectIds.has(s.subject_id)) return false;
      if (
        subjectFilter !== 'ALL' &&
        subjectFilter !== 'SELECTED' &&
        subjectFilter !== 'HIDDEN' &&
        subjectFilter !== 'ASSIGNED' &&
        stream !== subjectFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.subject_code.toLowerCase().includes(q) ||
        s.subject_name.toLowerCase().includes(q) ||
        stream.toLowerCase().includes(q)
      );
    });
  }, [subjects, subjectSearch, subjectFilter, draftSubjectSet, usedSubjectIds]);

  const visibleClasses = useMemo(() => {
    const sorted = sortClassesGroupingDuplicates(classes);
    const q = classSearch.trim().toLowerCase();
    return sorted.filter((c) => {
      if (classFilter === 'YEAR1' && c.year_level !== 1) return false;
      if (classFilter === 'YEAR2' && c.year_level !== 2) return false;
      if (classFilter === 'DUPLICATES' && !classDuplicates.duplicateIds.has(c.class_id)) return false;
      if (classFilter === 'SELECTED' && !draftClassSet.has(c.class_id)) return false;
      if (classFilter === 'HIDDEN' && draftClassSet.has(c.class_id)) return false;
      if (classFilter === 'IN_USE' && !usedClassIds.has(c.class_id)) return false;
      if (!q) return true;
      return (
        c.class_name.toLowerCase().includes(q) ||
        c.class_code.toLowerCase().includes(q) ||
        (c.program_group || '').toLowerCase().includes(q)
      );
    });
  }, [classes, classSearch, classFilter, classDuplicates.duplicateIds, draftClassSet, usedClassIds]);

  // Dirty detection
  const baselineSubjectIds = useMemo(
    () => savedSubjectIds ?? subjects.map((s) => s.subject_id),
    [savedSubjectIds, subjects]
  );
  const baselineClassIds = useMemo(
    () => savedClassIds ?? classes.map((c) => c.class_id),
    [savedClassIds, classes]
  );
  const isDirty = useMemo(() => {
    if (subjects.length > 0 && !areIdSetsEqual(draftSubjectIds, baselineSubjectIds)) return true;
    if (classes.length > 0 && !areIdSetsEqual(draftClassIds, baselineClassIds)) return true;
    if (!areMergePrefsEqual(draftMergePrefs, savedMergePrefs)) return true;
    return false;
  }, [
    subjects.length,
    classes.length,
    draftSubjectIds,
    baselineSubjectIds,
    draftClassIds,
    baselineClassIds,
    draftMergePrefs,
    savedMergePrefs,
  ]);

  // Handlers
  function toggleSubject(subjectId: string, checked: boolean) {
    if (isSchemeLocked) return;
    setSubjectsTouched(true);
    setDraftSubjectIds((prev) =>
      checked ? Array.from(new Set([...prev, subjectId])) : prev.filter((id) => id !== subjectId)
    );
  }

  function toggleClass(classId: string, checked: boolean) {
    if (isSchemeLocked) return;
    setClassesTouched(true);
    setDraftClassIds((prev) =>
      checked ? Array.from(new Set([...prev, classId])) : prev.filter((id) => id !== classId)
    );
  }

  function handleSaveConfiguration() {
    if (isSchemeLocked) {
      setError('Academic classes & subjects setup is locked by the System Administrator. Changes cannot be saved.');
      return;
    }
    setError(null);
    // If every single subject is checked and none was filtered previously, save full list cleanly
    if (draftSubjectIds.length === subjects.length && subjects.length > 0) {
      clearCollegeOfferedSubjectIds(collegeId);
      setSavedSubjectIds(null);
    } else {
      saveCollegeOfferedSubjectIds(collegeId, draftSubjectIds);
      setSavedSubjectIds(draftSubjectIds);
    }

    if (draftClassIds.length === classes.length && classes.length > 0) {
      clearCollegeOfferedClassIds(collegeId);
      setSavedClassIds(null);
    } else {
      saveCollegeOfferedClassIds(collegeId, draftClassIds);
      setSavedClassIds(draftClassIds);
    }

    saveCollegeClassMergePrefs(collegeId, draftMergePrefs);
    setSavedMergePrefs({
      enabled: draftMergePrefs.enabled,
      applyToPdfs: Boolean(draftMergePrefs.applyToPdfs),
      primaryByKey: { ...draftMergePrefs.primaryByKey },
      labelByKey: { ...draftMergePrefs.labelByKey },
    });
    setSubjectsTouched(false);
    setClassesTouched(false);

    const mergeNote =
      draftMergePrefs.enabled && draftMergeModel.duplicateGroups.length > 0
        ? ` and ${draftMergeModel.duplicateGroups.length} duplicate class spelling group(s) merged virtually`
        : '';
    setFeedback(
      `Saved configuration: ${draftSubjectIds.length}/${subjects.length} subject(s) and ${draftClassIds.length}/${classes.length} class(es) enabled${mergeNote}. All historical records, students, and marks remain untouched.`
    );
  }

  function handleDiscardChanges() {
    syncDraftFromSaved(subjects, classes);
    setFeedback(null);
  }

  function handleResetSubjectsToAll() {
    if (isSchemeLocked) return;
    setSubjectsTouched(true);
    setDraftSubjectIds(subjects.map((s) => s.subject_id));
  }

  function handleResetClassesToAll() {
    if (isSchemeLocked) return;
    setClassesTouched(true);
    setDraftClassIds(classes.map((c) => c.class_id));
  }

  function handleResetMergeRules() {
    if (isSchemeLocked) return;
    clearCollegeClassMergePrefs(collegeId);
    const fresh = readCollegeClassMergePrefs(collegeId);
    setSavedMergePrefs(fresh);
    setDraftMergePrefs(fresh);
    setFeedback('Class spelling merge rules reset to original District names.');
  }

  const activeAssignmentsCount = useMemo(
    () => assignments.filter((a) => a.is_active).length,
    [assignments]
  );

  return (
    <div className="space-y-6 pb-10">
      {/* Header & Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
              <span className="font-semibold text-[#15803D]">College-Level Configuration</span>
              <span aria-hidden="true">·</span>
              <span>{currentUser.college_name || 'Your College'}</span>
              <span aria-hidden="true">·</span>
              <span>Non-Destructive</span>
            </div>
            <h2 className="text-lg sm:text-xl font-semibold text-slate-900 flex items-center gap-2">
              <SlidersHorizontal className="h-5 w-5 text-[#0F294A]" />
              Offered Subjects &amp; Classes Setup
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Check only the subjects and classes actually taught at your college. Unchecked items are hidden from your dropdowns across Subjects, Teachers, and Students—without deleting any shared District data, affecting other colleges, or altering historical records.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isSchemeLocked ? (
              <span className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900">
                <Lock className="h-4 w-4 text-amber-800" />
                Locked by System Admin
              </span>
            ) : (
              <>
                {isDirty ? (
                  <button
                    type="button"
                    onClick={handleDiscardChanges}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Discard
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!isDirty || loading}
                  onClick={handleSaveConfiguration}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50 transition-colors"
                >
                  <Save className="h-4 w-4" />
                  {isDirty ? 'Save Configuration' : 'All Changes Saved'}
                </button>
              </>
            )}
          </div>
        </div>

        {isSchemeLocked ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5">
            <Lock className="h-4 w-4 mt-0.5 shrink-0 text-amber-800" />
            <div>
              <p className="font-semibold text-sm">
                Classes &amp; Subjects Setup Locked by System Administrator
              </p>
              <p className="mt-0.5 text-amber-900">
                Configuration is read-only on the Controller Portal so the finalized Part-I &amp; Part-II scheme cannot be altered. All existing students, teacher assignments, marks, and historical records remain completely safe.
                {scheme.locked_by_name
                  ? ` Locked by ${scheme.locked_by_name}${
                      scheme.locked_at ? ` on ${formatLockTimestamp(scheme.locked_at)}` : ''
                    }.`
                  : ''}
              </p>
            </div>
          </div>
        ) : null}

        {/* Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-200">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Offered Subjects</span>
              <BookOpen className="h-4 w-4 text-[#0F294A]" />
            </div>
            <p className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              {loading ? '—' : `${draftSubjectIds.length} / ${subjects.length}`}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {usedSubjectIds.size} linked to teachers or students
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Offered Classes</span>
              <GraduationCap className="h-4 w-4 text-[#0F294A]" />
            </div>
            <p className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              {loading ? '—' : `${draftClassIds.length} / ${classes.length}`}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {draftMergePrefs.enabled && draftMergeModel.duplicateGroups.length > 0
                ? `${draftMergeModel.duplicateGroups.length} duplicate group(s) merged virtually`
                : draftMergeModel.duplicateGroups.length > 0
                  ? `${draftMergeModel.duplicateGroups.length} duplicate spelling group(s) found`
                  : 'No spelling duplicates detected'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Historical Protection</span>
              <ShieldCheck className="h-4 w-4 text-[#15803D]" />
            </div>
            <p className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              {loading ? '—' : activeAssignmentsCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Active assignment(s) &amp; {students.length} student record(s) safe
            </p>
          </div>
        </div>

        {/* View Switcher & Quick Links */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-slate-50 p-1 gap-0.5">
            {(
              [
                { id: 'BOTH', label: 'Side-by-Side' },
                { id: 'SCHEME', label: 'Part-I / II Scheme' },
                { id: 'SUBJECTS', label: `Subjects (${draftSubjectIds.length})` },
                { id: 'CLASSES', label: `Classes & Merge (${draftClassIds.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFocusSection(tab.id)}
                className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                  focusSection === tab.id
                    ? 'bg-[#0F294A] text-white'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {onNavigate ? (
            <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-[#0F294A]">
              <button
                type="button"
                onClick={() => onNavigate('controller-subjects')}
                className="hover:underline"
              >
                Subjects &amp; Assignments &rarr;
              </button>
              <button
                type="button"
                onClick={() => onNavigate('controller-teachers')}
                className="hover:underline"
              >
                Assign to Teachers &rarr;
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-[#15803D] shrink-0" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading District subjects, classes, and college usage counts...
        </div>
      ) : focusSection === 'SCHEME' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <AcademicSchemeManager
            currentUser={currentUser}
            classes={classes}
            subjects={subjects}
            scheme={scheme}
            localOnlyFallback={schemeLocalOnly}
            onSchemeChange={(next) => setScheme(next)}
          />
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 gap-6 ${
            focusSection === 'BOTH' ? 'xl:grid-cols-2' : ''
          }`}
        >
          {/* Left Panel: Offered Subjects Checklist */}
          {focusSection !== 'CLASSES' ? (
            <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-[#0F294A]" />
                    Offered Subjects ({draftSubjectIds.length}/{subjects.length})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Uncheck subjects not taught at your college to hide them from teacher &amp; student dropdowns.
                  </p>
                </div>
                {draftSubjectIds.length < subjects.length ? (
                  <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                    {subjects.length - draftSubjectIds.length} hidden
                  </span>
                ) : null}
              </div>

              {/* Filters */}
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={subjectSearch}
                    onChange={(e) => setSubjectSearch(e.target.value)}
                    placeholder="Search code, subject name, or stream..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
                  />
                </div>
                <select
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                  aria-label="Filter subjects"
                  className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Subjects ({subjects.length})</option>
                  <option value="SELECTED">Checked Only ({draftSubjectIds.length})</option>
                  <option value="HIDDEN">Hidden Only ({subjects.length - draftSubjectIds.length})</option>
                  <option value="ASSIGNED">In Use ({usedSubjectIds.size})</option>
                  {availableStreams.map((stream) => (
                    <option key={stream} value={stream}>
                      Stream: {stream}
                    </option>
                  ))}
                </select>
              </div>

              {/* Bulk Actions */}
              {!isSchemeLocked ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setSubjectsTouched(true);
                      const ids = visibleSubjects.map((s) => s.subject_id);
                      setDraftSubjectIds((prev) => Array.from(new Set([...prev, ...ids])));
                    }}
                    className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Check Visible
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSubjectsTouched(true);
                      setDraftSubjectIds(Array.from(usedSubjectIds));
                    }}
                    className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Keep In-Use Only ({usedSubjectIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSubjectsTouched(true);
                      const visibleIds = new Set(visibleSubjects.map((s) => s.subject_id));
                      setDraftSubjectIds((prev) =>
                        prev.filter((id) => !visibleIds.has(id) || usedSubjectIds.has(id))
                      );
                    }}
                    className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Hide Unused Visible
                  </button>
                  <button
                    type="button"
                    onClick={handleResetSubjectsToAll}
                    className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50 ml-auto"
                  >
                    Check All
                  </button>
                </div>
              ) : null}

              {/* Checklist */}
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-y-auto max-h-[500px]">
                {visibleSubjects.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">
                    No subjects match the current search or filter.
                  </p>
                ) : (
                  visibleSubjects.map((sub) => {
                    const checked = draftSubjectSet.has(sub.subject_id);
                    const aCount = assignmentCountBySubjectId.get(sub.subject_id) || 0;
                    const sCount = studentCountBySubjectId.get(sub.subject_id) || 0;
                    return (
                      <label
                        key={sub.subject_id}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors ${
                          isSchemeLocked ? 'cursor-default opacity-85' : 'cursor-pointer'
                        } ${
                          checked ? 'bg-emerald-50/35 hover:bg-emerald-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isSchemeLocked}
                            onChange={(e) => toggleSubject(sub.subject_id, e.target.checked)}
                            className="h-4 w-4 accent-[#15803D] shrink-0 disabled:cursor-not-allowed"
                          />
                          <span className="min-w-0">
                            <span className="font-medium text-slate-900 block truncate">
                              {sub.subject_name}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono">
                              {sub.subject_code} · {sub.stream || 'General'} · {sub.default_max_marks}/{sub.default_pass_marks}
                            </span>
                          </span>
                        </span>
                        <span className="flex flex-col items-end gap-0.5 shrink-0 text-[11px]">
                          {aCount > 0 ? (
                            <span className="font-medium text-[#15803D]">
                              {aCount} teacher(s)
                            </span>
                          ) : null}
                          {sCount > 0 ? (
                            <span className="text-slate-500">{sCount} student(s)</span>
                          ) : null}
                          {aCount === 0 && sCount === 0 && !checked ? (
                            <span className="text-slate-400">Hidden</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </section>
          ) : null}

          {/* Right Panel: Offered Classes & Virtual Spelling Merge */}
          {focusSection !== 'SUBJECTS' ? (
            <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-[#0F294A]" />
                    Offered Classes &amp; Normalization ({draftClassIds.length}/{classes.length})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Merge duplicate spellings virtually and uncheck classes not offered at your college.
                  </p>
                </div>
                {draftClassIds.length < classes.length ? (
                  <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                    {classes.length - draftClassIds.length} hidden
                  </span>
                ) : null}
              </div>

              {/* Virtual Spelling Merge Controls */}
              {draftMergeModel.duplicateGroups.length > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <label
                      className={`flex items-start gap-2.5 flex-1 ${
                        isSchemeLocked ? 'cursor-default opacity-80' : 'cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={draftMergePrefs.enabled}
                        disabled={isSchemeLocked}
                        onChange={(e) =>
                          setDraftMergePrefs((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                        className="h-4 w-4 mt-0.5 accent-[#15803D] shrink-0 disabled:cursor-not-allowed"
                      />
                      <div>
                        <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 text-[#0F294A]" />
                          Merge Duplicate Spellings Virtually ({draftMergeModel.duplicateGroups.length} group(s))
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Collapses spelling variations (e.g., &ldquo;Pre Medical&rdquo;, &ldquo;Pre Madical&rdquo;) into one clean name without altering historical class IDs or submitted marks.
                        </p>
                      </div>
                    </label>
                    {!isSchemeLocked ? (
                      <button
                        type="button"
                        onClick={handleResetMergeRules}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-50 shrink-0"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Reset
                      </button>
                    ) : null}
                  </div>

                  {draftMergePrefs.enabled ? (
                    <>
                      <label
                        className={`flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs ${
                          isSchemeLocked ? 'cursor-default opacity-80' : 'cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(draftMergePrefs.applyToPdfs)}
                          disabled={isSchemeLocked}
                          onChange={(e) =>
                            setDraftMergePrefs((prev) => ({
                              ...prev,
                              applyToPdfs: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 mt-0.5 accent-[#15803D] shrink-0 disabled:cursor-not-allowed"
                        />
                        <span>
                          <span className="font-semibold text-slate-900 block">
                            Use normalized class names on printed PDFs
                          </span>
                          <span className="text-[11px] text-slate-600">
                            Applies clean labels to DMCs, Gazettes, Roll Number Slips, Award Lists, and Consolidated PDFs. Leave unchecked to keep original record spellings on official prints.
                          </span>
                        </span>
                      </label>
                      <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                      {draftMergeModel.duplicateGroups.map((grp) => (
                        <div
                          key={grp.canonical_key}
                          className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                              <span className="text-[11px] font-medium text-slate-500 shrink-0">
                                Year {grp.year_level} Name:
                              </span>
                              <input
                                type="text"
                                disabled={isSchemeLocked}
                                value={draftMergePrefs.labelByKey[grp.canonical_key] ?? grp.default_label}
                                onChange={(e) =>
                                  setDraftMergePrefs((prev) => ({
                                    ...prev,
                                    labelByKey: {
                                      ...prev.labelByKey,
                                      [grp.canonical_key]: e.target.value,
                                    },
                                  }))
                                }
                                className="flex-1 min-w-0 px-2 py-1 text-xs font-semibold text-slate-900 border border-slate-300 rounded disabled:bg-slate-100 disabled:cursor-not-allowed"
                              />
                            </div>
                            <span className="text-[11px] font-mono text-slate-500">
                              {grp.members.length} variants · {grp.total_usage} used
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            {grp.members.map((m) => {
                              const isPrimary = grp.primary_class_id === m.class_id;
                              const usage = combinedUsageByClassId.get(m.class_id) || 0;
                              return (
                                <label
                                  key={m.class_id}
                                  className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="radio"
                                    name={`config-primary-${grp.canonical_key}`}
                                    checked={isPrimary}
                                    disabled={isSchemeLocked}
                                    onChange={() =>
                                      setDraftMergePrefs((prev) => ({
                                        ...prev,
                                        primaryByKey: {
                                          ...prev.primaryByKey,
                                          [grp.canonical_key]: m.class_id,
                                        },
                                      }))
                                    }
                                    className="accent-[#0F294A] disabled:cursor-not-allowed"
                                  />
                                  <span className={isPrimary ? 'font-semibold text-[#0F294A]' : ''}>
                                    {m.class_name}
                                  </span>
                                  {usage > 0 ? (
                                    <span className="text-[#15803D]">({usage})</span>
                                  ) : null}
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}

              {/* Filters */}
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={classSearch}
                    onChange={(e) => setClassSearch(e.target.value)}
                    placeholder="Search class name, code, or program..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
                  />
                </div>
                <select
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                  aria-label="Filter classes"
                  className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Classes ({classes.length})</option>
                  <option value="YEAR1">First Year (Part-I)</option>
                  <option value="YEAR2">Second Year (Part-II)</option>
                  {classDuplicates.duplicateIds.size > 0 ? (
                    <option value="DUPLICATES">
                      Duplicate Spellings ({classDuplicates.duplicateIds.size})
                    </option>
                  ) : null}
                  <option value="SELECTED">Checked Only ({draftClassIds.length})</option>
                  <option value="HIDDEN">Hidden Only ({classes.length - draftClassIds.length})</option>
                  <option value="IN_USE">In Use ({usedClassIds.size})</option>
                </select>
              </div>

              {/* Bulk Actions */}
              {!isSchemeLocked ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {classDuplicates.duplicateGroupCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setClassesTouched(true);
                        setDraftClassIds(
                          recommendUniqueClassIds(classes, combinedUsageByClassId)
                        );
                      }}
                      className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Auto-Hide Duplicates
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setClassesTouched(true);
                      const ids = visibleClasses.map((c) => c.class_id);
                      setDraftClassIds((prev) => Array.from(new Set([...prev, ...ids])));
                    }}
                    className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Check Visible
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClassesTouched(true);
                      setDraftClassIds(Array.from(usedClassIds));
                    }}
                    className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Keep In-Use Only ({usedClassIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={handleResetClassesToAll}
                    className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50 ml-auto"
                  >
                    Check All
                  </button>
                </div>
              ) : null}

              {/* Checklist */}
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-y-auto max-h-[420px]">
                {visibleClasses.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">
                    No classes match the current search or filter.
                  </p>
                ) : (
                  visibleClasses.map((cls) => {
                    const checked = draftClassSet.has(cls.class_id);
                    const aCount = assignmentCountByClassId.get(cls.class_id) || 0;
                    const sCount = studentCountByClassId.get(cls.class_id) || 0;
                    const isDup = classDuplicates.duplicateIds.has(cls.class_id);
                    return (
                      <label
                        key={cls.class_id}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors ${
                          isSchemeLocked ? 'cursor-default opacity-85' : 'cursor-pointer'
                        } ${
                          checked ? 'bg-emerald-50/35 hover:bg-emerald-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isSchemeLocked}
                            onChange={(e) => toggleClass(cls.class_id, e.target.checked)}
                            className="h-4 w-4 accent-[#15803D] shrink-0 disabled:cursor-not-allowed"
                          />
                          <span className="min-w-0">
                            <span className="font-medium text-slate-900 block truncate">
                              {cls.class_name}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono">
                              {cls.class_code} · Year {cls.year_level} · {cls.program_group || 'General'}
                            </span>
                          </span>
                        </span>
                        <span className="flex flex-col items-end gap-0.5 shrink-0 text-[11px]">
                          {isDup ? (
                            <span className="font-medium text-amber-700">Duplicate spelling</span>
                          ) : null}
                          {aCount > 0 ? (
                            <span className="font-medium text-[#15803D]">
                              {aCount} assignment(s)
                            </span>
                          ) : null}
                          {sCount > 0 ? (
                            <span className="text-slate-500">{sCount} student(s)</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </section>
          ) : null}
        </div>
      )}

      {/* Sticky Save Bar when dirty */}
      {isDirty && !loading && !isSchemeLocked ? (
        <div className="sticky bottom-4 z-30 mx-auto max-w-4xl rounded-xl border border-[#0F294A]/20 bg-[#0F294A] px-5 py-3.5 text-white shadow-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-xs">
            <p className="font-semibold">You have unsaved college configuration changes</p>
            <p className="text-slate-200 mt-0.5">
              {draftSubjectIds.length}/{subjects.length} subjects · {draftClassIds.length}/{classes.length} classes
              {draftMergePrefs.enabled ? ' · Virtual spelling merge ON' : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDiscardChanges}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-white/25 text-xs font-semibold text-white hover:bg-white/10"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={handleSaveConfiguration}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534]"
            >
              <Save className="h-4 w-4" />
              Save Configuration
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
