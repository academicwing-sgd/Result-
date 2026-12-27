import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Archive, Calendar, CheckCircle2, ClipboardCheck, Edit3, Lock, Plus, Search, X } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  buildClassMergeModel,
  DISTRICT_CLASS_MERGE_SCOPE,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import type {
  AuthUser,
  ClassRecord,
  ExaminationRecord,
  ExamStatus,
  ExamType,
  SubjectRecord,
} from '../../types/domain';

interface SubjectDraftRow {
  selected: boolean;
  class_id: string;
  subject_id: string;
  grading_mode: 'MARKS' | 'PASS_FAIL';
  max_marks: number;
  pass_mode: 'MARKS' | 'PERCENTAGE';
  pass_value: number;
}

interface ExaminationManagerPanelProps {
  currentUser: AuthUser;
}

const STATUS_TEXT_COLOR: Record<ExamStatus, string> = {
  DRAFT: 'text-slate-600',
  ACTIVE: 'text-[#15803D]',
  CLOSED: 'text-amber-700',
  LOCKED: 'text-[#0F294A]',
  ARCHIVED: 'text-slate-500',
};

export function ExaminationManagerPanel({ currentUser }: ExaminationManagerPanelProps) {
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create / Edit builder state
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingExam, setEditingExam] = useState<ExaminationRecord | null>(null);
  const [examCode, setExamCode] = useState('');
  const [examTitle, setExamTitle] = useState('');
  const [examType, setExamType] = useState<ExamType>('SENDUP');
  const [academicSession, setAcademicSession] = useState('2026-2027');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [submissionDeadline, setSubmissionDeadline] = useState('');
  const [initialStatus, setInitialStatus] = useState<'DRAFT' | 'ACTIVE'>('ACTIVE');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [subjectRows, setSubjectRows] = useState<Record<string, SubjectDraftRow>>({});
  const [saving, setSaving] = useState(false);

  // District virtual class merge prefs & Step 2 filters
  const [districtMergePrefs, setDistrictMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE)
  );
  const [matrixClassFilter, setMatrixClassFilter] = useState('ALL');
  const [matrixSearch, setMatrixSearch] = useState('');
  const [matrixSelectedOnly, setMatrixSelectedOnly] = useState(false);

  useEffect(() => {
    setDistrictMergePrefs(readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE));
    const onClassChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === DISTRICT_CLASS_MERGE_SCOPE) {
        setDistrictMergePrefs(readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE));
      }
    };
    window.addEventListener(OFFERED_CLASSES_EVENT, onClassChange);
    return () => window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
  }, []);

  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, districtMergePrefs, new Map()),
    [classes, districtMergePrefs]
  );

  const builderClassOptions = useMemo(
    () => classMergeModel.deduplicateClasses(classes),
    [classMergeModel, classes]
  );

  const selectedRawClasses = useMemo(
    () => classes.filter((c) => selectedClassIds.includes(c.class_id)),
    [classes, selectedClassIds]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [examList, classList, subjectList] = await Promise.all([
        apiClient.listExaminations(),
        apiClient.listClasses(),
        apiClient.listSubjects(),
      ]);
      setExams(examList);
      setClasses(classList.filter((c) => c.is_active));
      setSubjects(subjectList.filter((s) => s.is_active));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load examinations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const makeRowKey = (classId: string, subjectId: string) => `${classId}::${subjectId}`;

  const resetBuilderForCreate = () => {
    setEditingExam(null);
    setExamCode('');
    setExamTitle('');
    setExamType('SENDUP');
    setAcademicSession('2026-2027');
    setStartDate('');
    setEndDate('');
    setSubmissionDeadline('');
    setInitialStatus('ACTIVE');
    const defaultClassIds = classes.map((c) => c.class_id);
    setSelectedClassIds(defaultClassIds);

    const draft: Record<string, SubjectDraftRow> = {};
    classes.forEach((c) => {
      subjects.forEach((s) => {
        draft[makeRowKey(c.class_id, s.subject_id)] = {
          selected: true,
          class_id: c.class_id,
          subject_id: s.subject_id,
          grading_mode: s.grading_mode,
          max_marks: s.default_max_marks,
          pass_mode: 'MARKS',
          pass_value: s.default_pass_marks,
        };
      });
    });
    setSubjectRows(draft);
    setShowBuilder(true);
  };

  const openEditExam = (exam: ExaminationRecord) => {
    setEditingExam(exam);
    setExamCode(exam.exam_code);
    setExamTitle(exam.exam_title);
    setExamType(exam.exam_type);
    setAcademicSession(exam.academic_session);
    setStartDate(exam.start_date);
    setEndDate(exam.end_date);
    setSubmissionDeadline(exam.submission_deadline);
    setSelectedClassIds(exam.classes.map((c) => c.class_id));

    const existingSubMap = new Map(exam.subjects.map((s) => [makeRowKey(s.class_id, s.subject_id), s]));
    const draft: Record<string, SubjectDraftRow> = {};
    classes.forEach((c) => {
      subjects.forEach((s) => {
        const key = makeRowKey(c.class_id, s.subject_id);
        const match = existingSubMap.get(key);
        draft[key] = match
          ? {
              selected: true,
              class_id: c.class_id,
              subject_id: s.subject_id,
              grading_mode: match.grading_mode,
              max_marks: match.max_marks,
              pass_mode: 'MARKS',
              pass_value: match.pass_marks,
            }
          : {
              selected: false,
              class_id: c.class_id,
              subject_id: s.subject_id,
              grading_mode: s.grading_mode,
              max_marks: s.default_max_marks,
              pass_mode: 'MARKS',
              pass_value: s.default_pass_marks,
            };
      });
    });
    setSubjectRows(draft);
    setShowBuilder(true);
  };

  const toggleClassSelection = (classId: string) => {
    setSelectedClassIds((prev) => {
      const exists = prev.includes(classId);
      const next = exists ? prev.filter((id) => id !== classId) : [...prev, classId];
      if (!exists) {
        setSubjectRows((curr) => {
          const copy = { ...curr };
          subjects.forEach((s) => {
            const k = makeRowKey(classId, s.subject_id);
            if (!copy[k]) {
              copy[k] = {
                selected: true,
                class_id: classId,
                subject_id: s.subject_id,
                grading_mode: s.grading_mode,
                max_marks: s.default_max_marks,
                pass_mode: 'MARKS',
                pass_value: s.default_pass_marks,
              };
            }
          });
          return copy;
        });
      }
      return next;
    });
  };

  const updateSubjectDraft = (key: string, patch: Partial<SubjectDraftRow>) => {
    setSubjectRows((prev) => ({
      ...prev,
      [key]: { ...prev[key], ...patch },
    }));
  };

  const syncSubjectDraftsWithCatalog = () => {
    let updatedCount = 0;
    const subById = new Map(subjects.map((s) => [s.subject_id, s]));
    setSubjectRows((prev) => {
      const next: Record<string, SubjectDraftRow> = { ...prev };
      for (const [key, row] of Object.entries(prev)) {
        const catalogSub = subById.get(row.subject_id);
        if (!catalogSub) continue;
        const effectivePass =
          row.pass_mode === 'PERCENTAGE'
            ? Math.round((row.max_marks * row.pass_value) / 100)
            : row.pass_value;
        if (
          row.max_marks !== catalogSub.default_max_marks ||
          effectivePass !== catalogSub.default_pass_marks ||
          row.grading_mode !== catalogSub.grading_mode ||
          row.pass_mode !== 'MARKS'
        ) {
          if (row.selected && selectedClassIds.includes(row.class_id)) {
            updatedCount += 1;
          }
          next[key] = {
            ...row,
            grading_mode: catalogSub.grading_mode,
            max_marks: catalogSub.default_max_marks,
            pass_mode: 'MARKS',
            pass_value: catalogSub.default_pass_marks,
          };
        }
      }
      return next;
    });
    setError(null);
    setFeedback(
      updatedCount > 0
        ? `Synced ${updatedCount} included class-subject row(s) with the latest Subject Catalog defaults. Click Save Changes to apply.`
        : 'All included subject rows already match the latest Subject Catalog defaults.'
    );
  };

  const handleSubmitExam = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (selectedClassIds.length === 0) {
      setError('Select at least one applicable class for this examination.');
      return;
    }

    const configuredSubjects = Object.values(subjectRows)
      .filter((r) => r.selected && selectedClassIds.includes(r.class_id))
      .map((r) => ({
        class_id: r.class_id,
        subject_id: r.subject_id,
        grading_mode: r.grading_mode,
        max_marks: Number(r.max_marks),
        ...(r.pass_mode === 'PERCENTAGE'
          ? { pass_percentage: Number(r.pass_value) }
          : { pass_marks: Number(r.pass_value) }),
      }));

    if (configuredSubjects.length === 0) {
      setError('Select and configure at least one subject for the chosen classes.');
      return;
    }

    setSaving(true);
    try {
      if (editingExam) {
        const updated = await apiClient.updateExamination(editingExam.exam_id, {
          exam_code: examCode,
          exam_title: examTitle,
          exam_type: examType,
          academic_session: academicSession,
          start_date: startDate,
          end_date: endDate,
          submission_deadline: submissionDeadline,
          classes: selectedClassIds,
          subjects: configuredSubjects,
        });
        setFeedback(`Updated examination "${updated.exam_title}" (${updated.exam_code}).`);
      } else {
        const created = await apiClient.createExamination({
          exam_code: examCode,
          exam_title: examTitle,
          exam_type: examType,
          academic_session: academicSession,
          start_date: startDate,
          end_date: endDate,
          submission_deadline: submissionDeadline,
          status: initialStatus,
          classes: selectedClassIds,
          subjects: configuredSubjects,
        });
        setFeedback(
          `Created examination "${created.exam_title}" (${created.exam_code}). Historical examination records remain untouched.`
        );
      }
      setShowBuilder(false);
      setEditingExam(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save examination.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (exam: ExaminationRecord, status: ExamStatus) => {
    setError(null);
    setFeedback(null);
    try {
      await apiClient.setExaminationStatus(exam.exam_id, status);
      setFeedback(`Examination ${exam.exam_code} status changed to ${status}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change examination status.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">District Examinations Management</h2>
            <p className="mt-1 text-sm text-slate-600">
              Create centralized examination schedules, bind classes &amp; subjects, set marks/percentage criteria, and
              manage submission windows without overwriting historical cycles.
            </p>
          </div>
          <button
            type="button"
            onClick={() => (showBuilder ? setShowBuilder(false) : resetBuilderForCreate())}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-lg bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b] whitespace-nowrap self-start"
          >
            {showBuilder ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {showBuilder ? 'Close Builder' : 'Create Examination'}
          </button>
        </div>

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        ) : null}

        {showBuilder ? (
          <form onSubmit={handleSubmitExam} className="mt-6 space-y-6 border border-slate-200 rounded-xl p-5 bg-slate-50">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingExam ? `Edit Examination · ${editingExam.exam_code}` : 'New District Examination'}
              </h3>
              <span className="text-xs text-slate-500">
                {editingExam ? 'Preserves existing submissions' : 'Creates a separate immutable exam cycle'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Exam Code</label>
                <input
                  type="text"
                  required
                  value={examCode}
                  onChange={(e) => setExamCode(e.target.value)}
                  placeholder="e.g. SGD-SENDUP-2026"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Examination Title</label>
                <input
                  type="text"
                  required
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  placeholder="e.g. Send-Up Examination December 2026"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Exam Type</label>
                <select
                  value={examType}
                  onChange={(e) => setExamType(e.target.value as ExamType)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="SENDUP">Send-Up</option>
                  <option value="ANNUAL_PREP">Annual Prep Test</option>
                  <option value="MIDTERM">Mid-Term</option>
                  <option value="MONTHLY">Monthly Assessment</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session</label>
                <input
                  type="text"
                  required
                  value={academicSession}
                  onChange={(e) => setAcademicSession(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Closing Date</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Result Submission Deadline</label>
                <input
                  type="date"
                  value={submissionDeadline}
                  onChange={(e) => setSubmissionDeadline(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>

            {!editingExam ? (
              <div className="max-w-xs">
                <label className="block text-xs font-medium text-slate-700 mb-1">Initial Publication State</label>
                <select
                  value={initialStatus}
                  onChange={(e) => setInitialStatus(e.target.value as 'DRAFT' | 'ACTIVE')}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="ACTIVE">Publish as Active Immediately</option>
                  <option value="DRAFT">Save as Draft</option>
                </select>
              </div>
            ) : null}

            {/* Applicable Classes */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <p className="text-xs font-semibold text-slate-700">1. Select Applicable Classes</p>
                {classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0 ? (
                  <span className="text-[11px] font-medium text-[#15803D]">
                    {classMergeModel.duplicateGroups.length} duplicate spelling group(s) merged virtually
                  </span>
                ) : null}
              </div>
              {classes.length === 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  No active classes found. Add First Year / Second Year classes in &ldquo;Subjects &amp; Classes&rdquo; first.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {builderClassOptions.map((opt) => {
                    const checked = opt.member_ids.some((id) => selectedClassIds.includes(id));
                    return (
                      <label
                        key={opt.canonical_key}
                        title={
                          opt.is_merged
                            ? `Includes: ${opt.member_names.join(', ')}`
                            : undefined
                        }
                        className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm cursor-pointer bg-white ${
                          checked ? 'border-[#0F294A] text-slate-900' : 'border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            if (checked) {
                              setSelectedClassIds((prev) =>
                                prev.filter((id) => !opt.member_ids.includes(id))
                              );
                            } else {
                              toggleClassSelection(opt.class_id);
                            }
                          }}
                          className="h-4 w-4 accent-[#0F294A]"
                        />
                        <span className="min-w-0">
                          <span className="font-medium block truncate">{opt.display_name}</span>
                          {opt.is_merged ? (
                            <span className="text-[11px] text-[#15803D] block">
                              {opt.merged_count} spellings merged
                            </span>
                          ) : null}
                        </span>
                        <span className="ml-auto text-xs font-mono text-slate-500">Y{opt.year_level}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Applicable Subjects & Marking Rules */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700">
                  2. Configure Applicable Subjects, Maximum Marks, Passing Criteria &amp; Result Mode
                </p>
                {selectedRawClasses.length > 0 && subjects.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={matrixSearch}
                        onChange={(e) => setMatrixSearch(e.target.value)}
                        placeholder="Filter subject..."
                        className="pl-7 pr-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs w-36"
                      />
                    </div>
                    <select
                      value={matrixClassFilter}
                      onChange={(e) => setMatrixClassFilter(e.target.value)}
                      aria-label="Filter matrix by class"
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                    >
                      <option value="ALL">All Selected Classes ({selectedRawClasses.length})</option>
                      {selectedRawClasses.map((c) => (
                        <option key={c.class_id} value={c.class_id}>
                          {classMergeModel.getDisplayName(c.class_id, c.class_name)} (Y{c.year_level})
                        </option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={matrixSelectedOnly}
                        onChange={(e) => setMatrixSelectedOnly(e.target.checked)}
                        className="accent-[#0F294A]"
                      />
                      Included only
                    </label>
                    <button
                      type="button"
                      onClick={syncSubjectDraftsWithCatalog}
                      className="min-h-[34px] rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      title="Overwrite outdated exam max/pass marks with each subject's current catalog defaults"
                    >
                      Sync Marks with Subject Defaults
                    </button>
                  </div>
                ) : null}
              </div>
              {subjects.length === 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  No active subjects found. Add subjects in &ldquo;Subjects &amp; Classes&rdquo; first.
                </div>
              ) : selectedClassIds.length === 0 ? (
                <p className="text-xs text-slate-500">Select one or more classes above to configure subjects.</p>
              ) : (
                <div className="overflow-x-auto max-h-[460px] bg-white border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-3 font-semibold">Include</th>
                        <th className="py-2.5 px-3 font-semibold">Class</th>
                        <th className="py-2.5 px-3 font-semibold">Subject</th>
                        <th className="py-2.5 px-3 font-semibold">Result Mode</th>
                        <th className="py-2.5 px-3 font-semibold">Max Marks</th>
                        <th className="py-2.5 px-3 font-semibold">Pass Rule</th>
                        <th className="py-2.5 px-3 font-semibold">Threshold</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedRawClasses
                        .filter((c) => matrixClassFilter === 'ALL' || c.class_id === matrixClassFilter)
                        .flatMap((c) => {
                          const displayClass = classMergeModel.getDisplayName(c.class_id, c.class_name);
                          const q = matrixSearch.trim().toLowerCase();
                          return subjects
                            .filter((s) =>
                              !q
                                ? true
                                : s.subject_name.toLowerCase().includes(q) ||
                                  s.subject_code.toLowerCase().includes(q)
                            )
                            .map((s) => {
                              const key = makeRowKey(c.class_id, s.subject_id);
                              const row = subjectRows[key] || {
                                selected: true,
                                class_id: c.class_id,
                                subject_id: s.subject_id,
                                grading_mode: s.grading_mode,
                                max_marks: s.default_max_marks,
                                pass_mode: 'MARKS' as const,
                                pass_value: s.default_pass_marks,
                              };
                              if (matrixSelectedOnly && !row.selected) return null;
                              const computedPassMarks =
                                row.pass_mode === 'PERCENTAGE'
                                  ? Math.round((row.max_marks * row.pass_value) / 100)
                                  : row.pass_value;
                              return (
                                <tr key={key} className={row.selected ? 'bg-white' : 'bg-slate-50/60 opacity-60'}>
                                  <td className="py-2 px-3">
                                    <input
                                      type="checkbox"
                                      checked={row.selected}
                                      onChange={(e) => updateSubjectDraft(key, { selected: e.target.checked })}
                                      className="h-4 w-4 accent-[#0F294A]"
                                    />
                                  </td>
                                  <td
                                    className="py-2 px-3 font-medium text-slate-800"
                                    title={
                                      displayClass !== c.class_name
                                        ? `Original record: ${c.class_name}`
                                        : undefined
                                    }
                                  >
                                    {displayClass}
                                  </td>
                                  <td className="py-2 px-3 text-slate-800">
                                    <span>
                                      {s.subject_name}{' '}
                                      <span className="font-mono text-slate-400">({s.subject_code})</span>
                                    </span>
                                    {row.selected &&
                                    (row.max_marks !== s.default_max_marks ||
                                      computedPassMarks !== s.default_pass_marks) ? (
                                      <span className="ml-2 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 font-mono">
                                        Catalog: {s.default_max_marks}/{s.default_pass_marks}
                                      </span>
                                    ) : null}
                                  </td>
                                <td className="py-2 px-3">
                                  <select
                                    disabled={!row.selected}
                                    value={row.grading_mode}
                                    onChange={(e) =>
                                      updateSubjectDraft(key, {
                                        grading_mode: e.target.value as 'MARKS' | 'PASS_FAIL',
                                      })
                                    }
                                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                  >
                                    <option value="MARKS">Marks Entry</option>
                                    <option value="PASS_FAIL">Pass / Fail</option>
                                  </select>
                                </td>
                                <td className="py-2 px-3">
                                  <input
                                    type="number"
                                    min={1}
                                    disabled={!row.selected}
                                    value={row.max_marks}
                                    onChange={(e) =>
                                      updateSubjectDraft(key, { max_marks: Number(e.target.value) })
                                    }
                                    className="w-20 rounded border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums"
                                  />
                                </td>
                                <td className="py-2 px-3">
                                  <select
                                    disabled={!row.selected}
                                    value={row.pass_mode}
                                    onChange={(e) =>
                                      updateSubjectDraft(key, {
                                        pass_mode: e.target.value as 'MARKS' | 'PERCENTAGE',
                                        pass_value: e.target.value === 'PERCENTAGE' ? 33 : Math.round(row.max_marks * 0.33),
                                      })
                                    }
                                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                  >
                                    <option value="MARKS">Fixed Marks</option>
                                    <option value="PERCENTAGE">Pass %</option>
                                  </select>
                                </td>
                                <td className="py-2 px-3 whitespace-nowrap">
                                  <input
                                    type="number"
                                    min={0}
                                    max={row.pass_mode === 'PERCENTAGE' ? 100 : row.max_marks}
                                    disabled={!row.selected}
                                    value={row.pass_value}
                                    onChange={(e) =>
                                      updateSubjectDraft(key, { pass_value: Number(e.target.value) })
                                    }
                                    className="w-16 rounded border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums"
                                  />
                                  <span className="ml-1.5 font-mono text-slate-500">
                                    {row.pass_mode === 'PERCENTAGE' ? `% (${computedPassMarks}m)` : 'm'}
                                  </span>
                                </td>
                                </tr>
                              );
                            });
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowBuilder(false)}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
              >
                {saving ? 'Saving Examination...' : editingExam ? 'Update Examination' : 'Create Examination'}
              </button>
            </div>
          </form>
        ) : null}

        {/* Examinations List */}
        <div className="mt-6 space-y-4">
          {loading ? (
            <p className="text-sm text-slate-500">Loading examinations...</p>
          ) : exams.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
              <ClipboardCheck className="h-6 w-6 mx-auto text-slate-400 mb-2" />
              No examinations configured yet. Click &ldquo;Create Examination&rdquo; to schedule the first assessment.
            </div>
          ) : (
            exams.map((ex) => {
              const isImmutable = ex.status === 'LOCKED' || ex.status === 'ARCHIVED';
              return (
                <div key={ex.exam_id} className="border border-slate-200 rounded-xl p-5 bg-white">
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-[#0F294A]">{ex.exam_code}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-600">{ex.exam_type}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-600">Session {ex.academic_session}</span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${STATUS_TEXT_COLOR[ex.status]}`}>{ex.status}</span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900">{ex.exam_title}</h3>
                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 pt-1">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5" />
                          Window: {ex.start_date || 'TBA'} to {ex.end_date || 'TBA'}
                        </span>
                        <span>Deadline: {ex.submission_deadline || 'TBA'}</span>
                        <span>
                          {ex.classes.length} class(es) · {ex.subjects.length} subject config(s)
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!isImmutable ? (
                        <button
                          type="button"
                          onClick={() => openEditExam(ex)}
                          className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                      ) : null}

                      {ex.status === 'DRAFT' || ex.status === 'CLOSED' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ex, 'ACTIVE')}
                          className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#166534]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Activate
                        </button>
                      ) : null}

                      {ex.status === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ex, 'CLOSED')}
                          className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
                        >
                          Close Entry
                        </button>
                      ) : null}

                      {(ex.status === 'ACTIVE' || ex.status === 'CLOSED') ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ex, 'LOCKED')}
                          className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Lock
                        </button>
                      ) : null}

                      {ex.status === 'LOCKED' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ex, 'ARCHIVED')}
                          className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                        >
                          <Archive className="h-3.5 w-3.5" />
                          Archive
                        </button>
                      ) : null}

                      {isImmutable && currentUser.role === 'SYSTEM_ADMIN' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ex, 'CLOSED')}
                          className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Unlock to Closed
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
