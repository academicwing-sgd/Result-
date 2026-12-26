import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { BookOpen, Edit3, GraduationCap, Layers, Lock, Plus, Power, RotateCcw, X } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  ACADEMIC_SCHEME_EVENT,
  createEmptyAcademicScheme,
  formatLockTimestamp,
  isUnknownActionError,
  readCachedAcademicScheme,
  writeCachedAcademicScheme,
} from '../../utils/academicScheme';
import {
  analyzeClassDuplicates,
  buildClassMergeModel,
  clearCollegeClassMergePrefs,
  DISTRICT_CLASS_MERGE_SCOPE,
  findMatchingClassDuplicates,
  getCanonicalClassDisplayName,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  saveCollegeClassMergePrefs,
  sortClassesGroupingDuplicates,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import { AcademicSchemeManager } from './AcademicSchemeManager';
import type { AcademicSchemeState, AuthUser, ClassRecord, SubjectRecord } from '../../types/domain';

interface SubjectsClassesPanelProps {
  currentUser?: AuthUser;
}

export function SubjectsClassesPanel({ currentUser }: SubjectsClassesPanelProps) {
  const canManageDistrictCatalog =
    !currentUser ||
    currentUser.role === 'SYSTEM_ADMIN' ||
    currentUser.role === 'DISTRICT_FOCAL_PERSON';

  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'SCHEME' | 'CLASSES' | 'SUBJECTS'>(
    currentUser?.role === 'COLLEGE_CONTROLLER' ? 'SUBJECTS' : 'SCHEME'
  );
  const [scheme, setScheme] = useState<AcademicSchemeState>(
    () => readCachedAcademicScheme() || createEmptyAcademicScheme()
  );
  const [schemeLocalOnly, setSchemeLocalOnly] = useState(false);

  const isSchemeLocked = Boolean(scheme.is_locked);
  const isControllerLocked = currentUser?.role === 'COLLEGE_CONTROLLER' && isSchemeLocked;
  const canEditCatalog = canManageDistrictCatalog && !isSchemeLocked;

  // Class create form
  const [showAddClass, setShowAddClass] = useState(false);
  const [classCode, setClassCode] = useState('');
  const [className, setClassName] = useState('');
  const [yearLevel, setYearLevel] = useState<1 | 2>(1);
  const [programGroup, setProgramGroup] = useState('FSc Pre-Medical');
  const [classSaving, setClassSaving] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassRecord | null>(null);

  // Subject create form
  const [showAddSubject, setShowAddSubject] = useState(false);
  const [subjectCode, setSubjectCode] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [stream, setStream] = useState('Science');
  const [defaultMaxMarks, setDefaultMaxMarks] = useState(100);
  const [defaultPassMarks, setDefaultPassMarks] = useState(33);
  const [gradingMode, setGradingMode] = useState<'MARKS' | 'PASS_FAIL'>('MARKS');
  const [subjectSaving, setSubjectSaving] = useState(false);
  const [editingSubject, setEditingSubject] = useState<SubjectRecord | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cls, sub] = await Promise.all([apiClient.listClasses(), apiClient.listSubjects()]);
      setClasses(cls);
      setSubjects(sub);
      try {
        const fetchedScheme = await apiClient.getAcademicScheme();
        setScheme(fetchedScheme);
        setSchemeLocalOnly(false);
        writeCachedAcademicScheme(fetchedScheme);
      } catch (schemeErr) {
        if (isUnknownActionError(schemeErr)) {
          setSchemeLocalOnly(true);
        }
        const cached = readCachedAcademicScheme();
        if (cached) setScheme(cached);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load classes and subjects.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onSchemeEvent = (evt: Event) => {
      const next = (evt as CustomEvent<AcademicSchemeState>).detail;
      if (next && typeof next === 'object') setScheme(next);
    };
    window.addEventListener(ACADEMIC_SCHEME_EVENT, onSchemeEvent);
    return () => window.removeEventListener(ACADEMIC_SCHEME_EVENT, onSchemeEvent);
  }, []);

  const [mergePrefs, setMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE)
  );
  const [showMergeEditor, setShowMergeEditor] = useState(false);
  const [viewMode, setViewMode] = useState<'MERGED' | 'RAW'>('MERGED');

  useEffect(() => {
    setMergePrefs(readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE));
    const onClassChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === DISTRICT_CLASS_MERGE_SCOPE) {
        setMergePrefs(readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE));
      }
    };
    window.addEventListener(OFFERED_CLASSES_EVENT, onClassChange);
    return () => window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
  }, []);

  const classDuplicates = useMemo(() => analyzeClassDuplicates(classes), [classes]);
  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, mergePrefs, new Map()),
    [classes, mergePrefs]
  );
  const sortedRawClasses = useMemo(() => sortClassesGroupingDuplicates(classes), [classes]);

  const liveNormalizedName = useMemo(() => {
    if (!className.trim()) return '';
    return getCanonicalClassDisplayName({
      class_name: className,
      class_code: classCode,
      year_level: yearLevel,
    });
  }, [className, classCode, yearLevel]);

  const liveDuplicateMatches = useMemo(() => {
    if (!className.trim()) return [];
    return findMatchingClassDuplicates(
      classes,
      { class_name: className, class_code: classCode, year_level: yearLevel },
      editingClass?.class_id
    );
  }, [classes, className, classCode, yearLevel, editingClass]);

  const persistMergePrefs = (next: CollegeClassMergePrefs) => {
    setMergePrefs(next);
    saveCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE, next);
  };

  const resetMergePrefs = () => {
    clearCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE);
    setMergePrefs(readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE));
    setShowMergeEditor(false);
    setFeedback('Class spelling merge rules reset. All original District class names are displayed.');
  };

  const handleSaveClass = async (e: FormEvent) => {
    e.preventDefault();
    setClassSaving(true);
    setError(null);
    setFeedback(null);
    try {
      if (editingClass) {
        const updated = await apiClient.updateClass(editingClass.class_id, {
          class_code: classCode,
          class_name: className,
          year_level: yearLevel,
          program_group: programGroup,
        });
        setFeedback(`Updated class ${updated.class_name} (${updated.class_code}).`);
        setEditingClass(null);
      } else {
        const created = await apiClient.createClass({
          class_code: classCode,
          class_name: className,
          year_level: yearLevel,
          program_group: programGroup,
        });
        setFeedback(`Created class ${created.class_name} (${created.class_code}).`);
      }
      setClassCode('');
      setClassName('');
      setShowAddClass(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save class.');
    } finally {
      setClassSaving(false);
    }
  };

  const handleSaveSubject = async (e: FormEvent) => {
    e.preventDefault();
    setSubjectSaving(true);
    setError(null);
    setFeedback(null);
    try {
      if (editingSubject) {
        const updated = await apiClient.updateSubject(editingSubject.subject_id, {
          subject_code: subjectCode,
          subject_name: subjectName,
          stream,
          default_max_marks: Number(defaultMaxMarks),
          default_pass_marks: Number(defaultPassMarks),
          grading_mode: gradingMode,
        });
        setFeedback(`Updated subject ${updated.subject_name} (${updated.subject_code}).`);
        setEditingSubject(null);
      } else {
        const created = await apiClient.createSubject({
          subject_code: subjectCode,
          subject_name: subjectName,
          stream,
          default_max_marks: Number(defaultMaxMarks),
          default_pass_marks: Number(defaultPassMarks),
          grading_mode: gradingMode,
        });
        setFeedback(`Created subject ${created.subject_name} (${created.subject_code}).`);
      }
      setSubjectCode('');
      setSubjectName('');
      setShowAddSubject(false);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save subject.';
      setError(
        msg.includes('FORBIDDEN')
          ? `${msg} If you are using the live Google Apps Script backend, re-deploy GAS_BACKEND/MasterDataService.gs so College Controllers can create subjects.`
          : msg
      );
    } finally {
      setSubjectSaving(false);
    }
  };

  const startEditClass = (c: ClassRecord) => {
    setEditingClass(c);
    setClassCode(c.class_code);
    setClassName(c.class_name);
    setYearLevel(c.year_level);
    setProgramGroup(c.program_group || 'General');
    setShowAddClass(true);
  };

  const startEditSubject = (s: SubjectRecord) => {
    setEditingSubject(s);
    setSubjectCode(s.subject_code);
    setSubjectName(s.subject_name);
    setStream(s.stream || 'General');
    setDefaultMaxMarks(s.default_max_marks);
    setDefaultPassMarks(s.default_pass_marks);
    setGradingMode(s.grading_mode);
    setShowAddSubject(true);
  };

  const toggleClassStatus = async (c: ClassRecord) => {
    setError(null);
    try {
      await apiClient.setClassStatus(c.class_id, !c.is_active);
      setFeedback(`${c.class_name} marked ${!c.is_active ? 'Active' : 'Inactive'}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update class status.');
    }
  };

  const toggleSubjectStatus = async (s: SubjectRecord) => {
    setError(null);
    try {
      await apiClient.setSubjectStatus(s.subject_id, !s.is_active);
      setFeedback(`${s.subject_name} marked ${!s.is_active ? 'Active' : 'Inactive'}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update subject status.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {canManageDistrictCatalog ? 'Subjects & Classes Master Catalog' : 'Subjects & Classes Catalog'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {canManageDistrictCatalog
                ? 'Define District-wide First Year (HSSC-I) & Second Year (HSSC-II) classes and standardized subjects.'
                : 'Add standardized subjects for your college and review active District First Year (HSSC-I) & Second Year (HSSC-II) classes.'}
            </p>
          </div>
          <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-slate-50 p-1 self-start gap-0.5">
            {canManageDistrictCatalog ? (
              <button
                type="button"
                onClick={() => setActiveTab('SCHEME')}
                className={`min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  activeTab === 'SCHEME' ? 'bg-[#0F294A] text-white' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {isSchemeLocked ? <Lock className="h-3.5 w-3.5" /> : null}
                Scheme Setup (Part-I / II)
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setActiveTab('CLASSES')}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                activeTab === 'CLASSES' ? 'bg-[#0F294A] text-white' : 'text-slate-700 hover:bg-white'
              }`}
            >
              Classes ({classes.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('SUBJECTS')}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                activeTab === 'SUBJECTS' ? 'bg-[#0F294A] text-white' : 'text-slate-700 hover:bg-white'
              }`}
            >
              Subjects ({subjects.length})
            </button>
          </div>
        </div>

        {isControllerLocked ? (
          <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-start gap-2.5">
            <Lock className="h-4 w-4 mt-0.5 shrink-0 text-amber-800" />
            <div>
              <p className="font-semibold">Setup Locked by System Administrator</p>
              <p className="text-xs text-amber-900 mt-0.5">
                Classes and subjects are read-only while locked. All existing students, teacher assignments, marks, and historical records remain safe.
                {scheme.locked_at ? ` Locked on ${formatLockTimestamp(scheme.locked_at)}.` : ''}
              </p>
            </div>
          </div>
        ) : null}

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        ) : null}

        {activeTab === 'SCHEME' && canManageDistrictCatalog ? (
          <AcademicSchemeManager
            currentUser={currentUser}
            classes={classes}
            subjects={subjects}
            scheme={scheme}
            localOnlyFallback={schemeLocalOnly}
            onSchemeChange={(next) => setScheme(next)}
            onFeedback={(msg) => setFeedback(msg)}
            onError={(msg) => setError(msg)}
          />
        ) : activeTab === 'CLASSES' ? (
          <div className="mt-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <p className="text-xs text-slate-500">
                Intermediate academic classes grouped by year level.
                {mergePrefs.enabled && classMergeModel.duplicateGroups.length > 0
                  ? ` ${classMergeModel.duplicateGroups.length} duplicate spelling group(s) merged virtually across Admin & Exam views.`
                  : ''}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {classMergeModel.duplicateGroups.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setViewMode((v) => (v === 'MERGED' ? 'RAW' : 'MERGED'))}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Layers className="h-4 w-4 text-[#0F294A]" />
                    {mergePrefs.enabled && viewMode === 'MERGED' ? 'Inspect Raw Records' : 'Merged View'}
                  </button>
                ) : null}
                {canEditCatalog ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingClass(null);
                      setClassCode('');
                      setClassName('');
                      setShowAddClass((v) => !v);
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F294A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b]"
                  >
                    {showAddClass ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    {showAddClass ? 'Cancel' : 'Add Class'}
                  </button>
                ) : null}
              </div>
            </div>

            {/* Duplicate Spelling Detection & Virtual Merge Banner */}
            {classMergeModel.duplicateGroups.length > 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      {mergePrefs.enabled
                        ? `Virtual Class Merge Active · ${classMergeModel.duplicateGroups.length} duplicate spelling group(s) normalized`
                        : `${classMergeModel.duplicateGroups.length} duplicate class spelling group(s) detected (e.g. "${classMergeModel.duplicateGroups[0].default_label}")`}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Merge spelling variants virtually into one clean name across the Admin catalog and Examination Manager. Historical class IDs, marks, exams, and student records are never altered.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowMergeEditor((v) => !v)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      {showMergeEditor ? 'Hide Merge Rules' : 'Customize Labels'}
                    </button>
                    {mergePrefs.enabled ? (
                      <button
                        type="button"
                        onClick={resetMergePrefs}
                        className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          persistMergePrefs({ ...mergePrefs, enabled: true });
                          setViewMode('MERGED');
                          setFeedback(
                            `Merged ${classMergeModel.duplicateGroups.length} duplicate class spelling group(s) virtually. All underlying records remain untouched.`
                          );
                        }}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534]"
                      >
                        Auto-Merge Spellings
                      </button>
                    )}
                  </div>
                </div>

                {showMergeEditor ? (
                  <div className="space-y-2.5 pt-2 border-t border-amber-200/80">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mergePrefs.enabled}
                        onChange={(e) => persistMergePrefs({ ...mergePrefs, enabled: e.target.checked })}
                        className="h-4 w-4 accent-[#15803D]"
                      />
                      Enable virtual merging of duplicate class spellings in Admin &amp; Examination views
                    </label>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      {classMergeModel.duplicateGroups.map((grp) => (
                        <div
                          key={grp.canonical_key}
                          className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium text-slate-500 shrink-0">
                              Year {grp.year_level} Display Name:
                            </span>
                            <input
                              type="text"
                              value={mergePrefs.labelByKey[grp.canonical_key] ?? grp.default_label}
                              onChange={(e) =>
                                persistMergePrefs({
                                  ...mergePrefs,
                                  labelByKey: {
                                    ...mergePrefs.labelByKey,
                                    [grp.canonical_key]: e.target.value,
                                  },
                                })
                              }
                              className="flex-1 min-w-0 px-2.5 py-1 text-xs font-semibold text-slate-900 border border-slate-300 rounded"
                            />
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            {grp.members.map((m) => {
                              const isPrimary = grp.primary_class_id === m.class_id;
                              return (
                                <label
                                  key={m.class_id}
                                  className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="radio"
                                    name={`admin-primary-${grp.canonical_key}`}
                                    checked={isPrimary}
                                    onChange={() =>
                                      persistMergePrefs({
                                        ...mergePrefs,
                                        primaryByKey: {
                                          ...mergePrefs.primaryByKey,
                                          [grp.canonical_key]: m.class_id,
                                        },
                                      })
                                    }
                                    className="accent-[#0F294A]"
                                  />
                                  <span className={isPrimary ? 'font-semibold text-[#0F294A]' : ''}>
                                    {m.class_name}
                                  </span>
                                  <span className="font-mono text-slate-400">({m.class_code})</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {canManageDistrictCatalog && showAddClass ? (
              <form
                onSubmit={handleSaveClass}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 border border-slate-200 rounded-lg p-4 bg-slate-50"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Class Code</label>
                  <input
                    type="text"
                    required
                    value={classCode}
                    onChange={(e) => setClassCode(e.target.value)}
                    placeholder="e.g. HSSC1-FSC-M"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Class Name</label>
                  <input
                    type="text"
                    required
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    placeholder="e.g. First Year FSc Pre-Medical"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Year Level</label>
                  <select
                    value={yearLevel}
                    onChange={(e) => setYearLevel(Number(e.target.value) === 2 ? 2 : 1)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value={1}>First Year (Part-I)</option>
                    <option value={2}>Second Year (Part-II)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Program Group</label>
                  <input
                    type="text"
                    value={programGroup}
                    onChange={(e) => setProgramGroup(e.target.value)}
                    placeholder="e.g. FSc, ICS, FA, ICom"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                {liveNormalizedName || liveDuplicateMatches.length > 0 ? (
                  <div className="sm:col-span-2 lg:col-span-4 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="space-y-0.5">
                      {liveNormalizedName && liveNormalizedName.toLowerCase() !== className.trim().toLowerCase() ? (
                        <p className="text-slate-700">
                          Standardized name suggestion:{' '}
                          <span className="font-semibold text-[#0F294A]">{liveNormalizedName}</span>
                        </p>
                      ) : null}
                      {liveDuplicateMatches.length > 0 ? (
                        <p className="text-amber-800 font-medium">
                          Possible duplicate detected in Year {yearLevel}:{' '}
                          {liveDuplicateMatches.map((m) => `"${m.class_name}"`).join(', ')}. Consider updating the existing record instead of creating another spelling.
                        </p>
                      ) : null}
                    </div>
                    {liveNormalizedName && liveNormalizedName.toLowerCase() !== className.trim().toLowerCase() ? (
                      <button
                        type="button"
                        onClick={() => setClassName(liveNormalizedName)}
                        className="px-2.5 py-1 rounded border border-[#0F294A]/30 bg-slate-50 font-semibold text-[#0F294A] hover:bg-slate-100 shrink-0 self-start sm:self-center"
                      >
                        Use Standardized Name
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={classSaving}
                    className="min-h-[40px] px-5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
                  >
                    {classSaving ? 'Saving...' : editingClass ? 'Update Class' : 'Create Class'}
                  </button>
                </div>
              </form>
            ) : null}

            {loading ? (
              <p className="text-sm text-slate-500">Loading classes...</p>
            ) : classes.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
                <GraduationCap className="h-6 w-6 mx-auto text-slate-400 mb-2" />
                No classes defined yet. Add First Year and Second Year classes to configure examinations.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 pr-4 font-semibold">Code</th>
                      <th className="py-2.5 pr-4 font-semibold">Class Title</th>
                      <th className="py-2.5 pr-4 font-semibold">Year</th>
                      <th className="py-2.5 pr-4 font-semibold">Program Group</th>
                      <th className="py-2.5 pr-4 font-semibold">Status</th>
                      {canEditCatalog ? (
                        <th className="py-2.5 font-semibold text-right">Actions</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {mergePrefs.enabled && viewMode === 'MERGED'
                      ? classMergeModel.groups.map((grp) => {
                          const c = grp.primary_class;
                          const anyActive = grp.members.some((m) => m.is_active);
                          return (
                            <tr key={grp.canonical_key} className="hover:bg-slate-50">
                              <td className="py-3 pr-4 font-mono text-xs text-slate-700">{c.class_code}</td>
                              <td className="py-3 pr-4">
                                <p
                                  className="font-medium text-slate-900"
                                  title={
                                    grp.canonical_label !== c.class_name
                                      ? `Primary record: ${c.class_name}`
                                      : undefined
                                  }
                                >
                                  {grp.canonical_label}
                                </p>
                                {grp.is_duplicate ? (
                                  <p className="mt-0.5 text-[11px] text-[#15803D]">
                                    Merged {grp.members.length} spellings: {grp.member_names.join(' · ')}
                                  </p>
                                ) : null}
                              </td>
                              <td className="py-3 pr-4 text-xs text-slate-700">
                                {grp.year_level === 1 ? 'First Year' : 'Second Year'}
                              </td>
                              <td className="py-3 pr-4 text-xs text-slate-600">{grp.program_group}</td>
                              <td className="py-3 pr-4 text-xs font-medium">
                                <span className={anyActive ? 'text-[#15803D]' : 'text-red-700'}>
                                  {anyActive ? 'Active' : 'Inactive'}
                                </span>
                              </td>
                              {canEditCatalog ? (
                                <td className="py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => startEditClass(c)}
                                      className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                      Edit
                                    </button>
                                    {grp.is_duplicate ? (
                                      <button
                                        type="button"
                                        onClick={() => setViewMode('RAW')}
                                        className="min-h-[34px] rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                      >
                                        Variants ({grp.members.length})
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => toggleClassStatus(c)}
                                        className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                      >
                                        <Power className="h-3.5 w-3.5" />
                                        {c.is_active ? 'Deactivate' : 'Activate'}
                                      </button>
                                    )}
                                  </div>
                                </td>
                              ) : null}
                            </tr>
                          );
                        })
                      : sortedRawClasses.map((c) => {
                          const isDup = classDuplicates.duplicateIds.has(c.class_id);
                          const stdName = getCanonicalClassDisplayName(c);
                          return (
                            <tr key={c.class_id} className="hover:bg-slate-50">
                              <td className="py-3 pr-4 font-mono text-xs text-slate-700">{c.class_code}</td>
                              <td className="py-3 pr-4">
                                <p className="font-medium text-slate-900">{c.class_name}</p>
                                {isDup ? (
                                  <p className="mt-0.5 text-[11px] text-amber-700">
                                    Duplicate spelling · Normalizes to &ldquo;{stdName}&rdquo;
                                  </p>
                                ) : null}
                              </td>
                              <td className="py-3 pr-4 text-xs text-slate-700">
                                {c.year_level === 1 ? 'First Year' : 'Second Year'}
                              </td>
                              <td className="py-3 pr-4 text-xs text-slate-600">{c.program_group}</td>
                              <td className="py-3 pr-4 text-xs font-medium">
                                <span className={c.is_active ? 'text-[#15803D]' : 'text-red-700'}>
                                  {c.is_active ? 'Active' : 'Inactive'}
                                </span>
                              </td>
                              {canEditCatalog ? (
                                <td className="py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => startEditClass(c)}
                                      className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleClassStatus(c)}
                                      className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                    >
                                      <Power className="h-3.5 w-3.5" />
                                      {c.is_active ? 'Deactivate' : 'Activate'}
                                    </button>
                                  </div>
                                </td>
                              ) : null}
                            </tr>
                          );
                        })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-500">Standardized subject catalog with default marking criteria.</p>
              {!isControllerLocked ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingSubject(null);
                    setSubjectCode('');
                    setSubjectName('');
                    setShowAddSubject((v) => !v);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F294A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b]"
                >
                  {showAddSubject ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {showAddSubject ? 'Cancel' : 'Add Subject'}
                </button>
              ) : null}
            </div>

            {showAddSubject && !isControllerLocked ? (
              <form
                onSubmit={handleSaveSubject}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border border-slate-200 rounded-lg p-4 bg-slate-50"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Subject Code</label>
                  <input
                    type="text"
                    required
                    value={subjectCode}
                    onChange={(e) => setSubjectCode(e.target.value)}
                    placeholder="e.g. PHY-101"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Subject Name</label>
                  <input
                    type="text"
                    required
                    value={subjectName}
                    onChange={(e) => setSubjectName(e.target.value)}
                    placeholder="e.g. Physics"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Academic Stream</label>
                  <input
                    type="text"
                    value={stream}
                    onChange={(e) => setStream(e.target.value)}
                    placeholder="e.g. Science / Humanities"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Max Marks</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={defaultMaxMarks}
                    onChange={(e) => setDefaultMaxMarks(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Pass Marks</label>
                  <input
                    type="number"
                    min={0}
                    max={defaultMaxMarks}
                    required
                    value={defaultPassMarks}
                    onChange={(e) => setDefaultPassMarks(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Grading Mode</label>
                  <select
                    value={gradingMode}
                    onChange={(e) => setGradingMode(e.target.value as 'MARKS' | 'PASS_FAIL')}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="MARKS">Marks Entry (Auto Pass/Fail)</option>
                    <option value="PASS_FAIL">Direct Pass / Fail Only</option>
                  </select>
                </div>
                <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={subjectSaving}
                    className="min-h-[40px] px-5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
                  >
                    {subjectSaving ? 'Saving...' : editingSubject ? 'Update Subject' : 'Create Subject'}
                  </button>
                </div>
              </form>
            ) : null}

            {loading ? (
              <p className="text-sm text-slate-500">Loading subjects...</p>
            ) : subjects.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
                <BookOpen className="h-6 w-6 mx-auto text-slate-400 mb-2" />
                No subjects created yet. Add subjects such as English, Urdu, Physics, or Computer Science.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 pr-4 font-semibold">Code</th>
                      <th className="py-2.5 pr-4 font-semibold">Subject Name</th>
                      <th className="py-2.5 pr-4 font-semibold">Stream</th>
                      <th className="py-2.5 pr-4 font-semibold">Max / Pass</th>
                      <th className="py-2.5 pr-4 font-semibold">Mode</th>
                      <th className="py-2.5 pr-4 font-semibold">Status</th>
                      {canEditCatalog ? (
                        <th className="py-2.5 font-semibold text-right">Actions</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {subjects.map((s) => (
                      <tr key={s.subject_id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700">{s.subject_code}</td>
                        <td className="py-3 pr-4 font-medium text-slate-900">{s.subject_name}</td>
                        <td className="py-3 pr-4 text-xs text-slate-600">{s.stream}</td>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums text-slate-700">
                          {s.default_max_marks} / {s.default_pass_marks}
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-600">
                          {s.grading_mode === 'PASS_FAIL' ? 'Pass/Fail' : 'Marks'}
                        </td>
                        <td className="py-3 pr-4 text-xs font-medium">
                          <span className={s.is_active ? 'text-[#15803D]' : 'text-red-700'}>
                            {s.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        {canEditCatalog ? (
                          <td className="py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => startEditSubject(s)}
                                className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleSubjectStatus(s)}
                                className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <Power className="h-3.5 w-3.5" />
                                {s.is_active ? 'Deactivate' : 'Activate'}
                              </button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
