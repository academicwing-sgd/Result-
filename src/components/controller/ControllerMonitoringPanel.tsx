import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Bell,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Printer,
  RotateCcw,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { apiClient } from '../../services/apiClient';
import { VirtualTableBody } from '../common/VirtualTable';
import {
  exportBlankAttendanceSheetPdf,
  exportSubjectAwardListPdf,
  preloadPdfDeps,
  type GeneratedPdfDownload,
} from '../../services/reportExport';
import {
  buildClassMergeModel,
  formatClassNameForPdf,
  getClassMergeScopeForUser,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  saveCollegeClassMergePrefs,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import type {
  ClassRecord,
  ControllerMonitoringRow,
  ExaminationRecord,
  ResultEntryDetailRow,
  TeacherSubmissionStatus,
} from '../../types/domain';

interface ControllerMonitoringPanelProps {
  onNavigate?: (navId: string) => void;
}

const STATUS_BADGE: Record<TeacherSubmissionStatus, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
  DRAFT: 'bg-amber-50 text-amber-800 border-amber-200',
  SUBMITTED: 'bg-sky-50 text-sky-800 border-sky-200',
  RETURNED: 'bg-red-50 text-red-800 border-red-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

export function ControllerMonitoringPanel({ onNavigate }: ControllerMonitoringPanelProps) {
  const { user } = useAuth();
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [examStatus, setExamStatus] = useState<string>('ACTIVE');
  const [rows, setRows] = useState<ControllerMonitoringRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING_GROUP' | TeacherSubmissionStatus>('ALL');
  const mergeScope = getClassMergeScopeForUser(user);
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(mergeScope)
  );
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [remindingKey, setRemindingKey] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [downloadingRowId, setDownloadingRowId] = useState<string | null>(null);
  const [pdfDownload, setPdfDownload] = useState<GeneratedPdfDownload | null>(null);

  // Inspect Marks Modal
  const [inspectRow, setInspectRow] = useState<ControllerMonitoringRow | null>(null);
  const [entries, setEntries] = useState<ResultEntryDetailRow[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const monitoringScrollRef = useRef<HTMLDivElement | null>(null);
  const entriesScrollRef = useRef<HTMLDivElement | null>(null);

  // Return / Reopen Remarks Modal
  const [remarkAction, setRemarkAction] = useState<{
    row: ControllerMonitoringRow;
    decision: 'RETURNED' | 'REOPEN';
  } | null>(null);
  const [remarksText, setRemarksText] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  async function loadMonitoring(examId?: string) {
    setLoading(true);
    try {
      const [examList, mon, classList] = await Promise.all([
        apiClient.listExaminations(),
        apiClient.getControllerMonitoring(examId),
        apiClient.listClasses().catch(() => [] as ClassRecord[]),
      ]);
      setExams(examList);
      setClasses(classList);
      if (mon.exam) {
        setSelectedExamId(mon.exam.exam_id);
        setExamStatus(mon.exam.status);
      }
      setRows(mon.rows);
      setSelectedSubIds([]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load result monitoring data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMonitoring();
    void preloadPdfDeps();
  }, []);

  useEffect(() => {
    setClassMergePrefs(readCollegeClassMergePrefs(mergeScope));
    const onClassChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === mergeScope) {
        setClassMergePrefs(readCollegeClassMergePrefs(mergeScope));
      }
    };
    window.addEventListener(OFFERED_CLASSES_EVENT, onClassChange);
    return () => window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
  }, [mergeScope]);

  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, classMergePrefs, new Map()),
    [classes, classMergePrefs]
  );

  const monitoringClassOptions = useMemo(() => {
    const classIdsInRows = new Set(rows.map((r) => r.class_id).filter(Boolean));
    const presentClasses: ClassRecord[] = classes.filter((c) => classIdsInRows.has(c.class_id));
    if (presentClasses.length === 0 && classIdsInRows.size > 0) {
      const seen = new Map<string, ClassRecord>();
      for (const r of rows) {
        if (!seen.has(r.class_id)) {
          seen.set(r.class_id, {
            class_id: r.class_id,
            class_code: r.class_id,
            class_name: r.class_name,
            year_level: r.year_level,
            program_group: 'General',
            is_active: true,
            created_at: '',
          });
        }
      }
      return classMergeModel.deduplicateClasses(Array.from(seen.values()));
    }
    return classMergeModel.deduplicateClasses(presentClasses);
  }, [classes, rows, classMergeModel]);

  const selectedClassMemberIds = useMemo(
    () => (classFilter ? new Set(classMergeModel.getMemberIdsForClassId(classFilter)) : null),
    [classFilter, classMergeModel]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'PENDING_GROUP') {
        if (r.status !== 'NOT_STARTED' && r.status !== 'DRAFT') return false;
      } else if (statusFilter !== 'ALL' && r.status !== statusFilter) {
        return false;
      }
      if (selectedClassMemberIds && !selectedClassMemberIds.has(r.class_id)) {
        return false;
      }
      if (!q) return true;
      const displayClass = classMergeModel.getDisplayName(r.class_id, r.class_name);
      return (
        r.teacher_name.toLowerCase().includes(q) ||
        r.teacher_username.toLowerCase().includes(q) ||
        r.subject_name.toLowerCase().includes(q) ||
        r.subject_code.toLowerCase().includes(q) ||
        r.class_name.toLowerCase().includes(q) ||
        displayClass.toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter, selectedClassMemberIds, classMergeModel]);

  const counts = useMemo(() => {
    return {
      total: rows.length,
      submitted: rows.filter((r) => r.status === 'SUBMITTED').length,
      approved: rows.filter((r) => r.status === 'APPROVED').length,
      returned: rows.filter((r) => r.status === 'RETURNED').length,
      pending: rows.filter((r) => r.status === 'NOT_STARTED' || r.status === 'DRAFT').length,
    };
  }, [rows]);

  const approvableVisibleSubIds = useMemo(
    () =>
      filteredRows
        .filter((r) => r.status === 'SUBMITTED' && Boolean(r.submission_id))
        .map((r) => r.submission_id as string),
    [filteredRows]
  );

  const allVisibleSubmittedSelected =
    approvableVisibleSubIds.length > 0 &&
    approvableVisibleSubIds.every((id) => selectedSubIds.includes(id));

  const selectedExamRecord = useMemo(
    () => exams.find((ex) => ex.exam_id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  async function handleInspect(row: ControllerMonitoringRow) {
    if (!row.submission_id) return;
    setInspectRow(row);
    setEntriesLoading(true);
    setError(null);
    try {
      const data = await apiClient.getSubmissionStudentEntries(row.submission_id);
      setEntries(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load student marks.');
    } finally {
      setEntriesLoading(false);
    }
  }

  async function handleApprove(row: ControllerMonitoringRow) {
    if (!row.submission_id) return;
    setActionLoading(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.reviewTeacherSubmission(row.submission_id, 'APPROVED', 'Approved by College Controller');
      setFeedback(`Approved ${row.subject_name} (${row.class_name}) by ${row.teacher_name}. College consolidation updated.`);
      await loadMonitoring(selectedExamId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve submission.');
    } finally {
      setActionLoading(false);
    }
  }

  async function handleSubmitRemarkDecision(e: FormEvent) {
    e.preventDefault();
    if (!remarkAction || !remarkAction.row.submission_id) return;
    setActionLoading(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.reviewTeacherSubmission(
        remarkAction.row.submission_id,
        remarkAction.decision,
        remarksText
      );
      setFeedback(
        remarkAction.decision === 'RETURNED'
          ? `Returned ${remarkAction.row.subject_name} to ${remarkAction.row.teacher_name} with remarks.`
          : `Reopened ${remarkAction.row.subject_name} (${remarkAction.row.class_name}) for teacher revision.`
      );
      setRemarkAction(null);
      setRemarksText('');
      await loadMonitoring(selectedExamId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionLoading(false);
    }
  }

  function toggleSubmissionSelection(subId: string) {
    setSelectedSubIds((prev) =>
      prev.includes(subId) ? prev.filter((id) => id !== subId) : [...prev, subId]
    );
  }

  function toggleSelectAllSubmitted() {
    if (allVisibleSubmittedSelected) {
      setSelectedSubIds((prev) => prev.filter((id) => !approvableVisibleSubIds.includes(id)));
    } else {
      setSelectedSubIds((prev) => Array.from(new Set([...prev, ...approvableVisibleSubIds])));
    }
  }

  async function handleBulkApprove() {
    if (selectedSubIds.length === 0 || examLocked) return;
    setBulkApproving(true);
    setError(null);
    setFeedback(null);
    const queue = [...selectedSubIds];
    let okCount = 0;
    let failCount = 0;
    try {
      for (let i = 0; i < queue.length; i += 4) {
        const chunk = queue.slice(i, i + 4);
        const results = await Promise.allSettled(
          chunk.map((subId) =>
            apiClient.reviewTeacherSubmission(subId, 'APPROVED', 'Bulk approved by College Controller')
          )
        );
        for (const r of results) {
          if (r.status === 'fulfilled') okCount += 1;
          else failCount += 1;
        }
      }
      setFeedback(
        failCount === 0
          ? `Approved ${okCount} submitted subject sheet(s). College consolidation updated automatically.`
          : `Approved ${okCount} sheet(s); ${failCount} could not be approved.`
      );
      setSelectedSubIds([]);
      await loadMonitoring(selectedExamId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk approval encountered an error.');
    } finally {
      setBulkApproving(false);
    }
  }

  async function handleSendTeacherReminder(row: ControllerMonitoringRow) {
    setRemindingKey(row.assignment_id);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.sendDeadlineReminder({
        target_scope: 'TEACHER',
        exam_id: row.exam_id || selectedExamId,
        target_user_id: row.teacher_id,
        subject_label: `${row.subject_name} (${row.class_name})`,
      });
      setFeedback(
        `Sent in-portal deadline reminder to ${res.recipients[0] || row.teacher_name} for ${row.subject_name}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send teacher reminder.');
    } finally {
      setRemindingKey(null);
    }
  }

  async function handleRemindAllPendingTeachers() {
    if (!selectedExamId) return;
    setRemindingKey('ALL');
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.sendDeadlineReminder({
        target_scope: 'ALL_PENDING_TEACHERS',
        exam_id: selectedExamId,
      });
      setFeedback(
        res.sent_count > 0
          ? `Sent deadline reminders to ${res.sent_count} teacher(s) with pending or returned sheets.`
          : 'No pending teachers require reminders for this examination.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send pending teacher reminders.');
    } finally {
      setRemindingKey(null);
    }
  }

  async function handleQuickRowAwardList(row: ControllerMonitoringRow) {
    if (!row.submission_id) return;
    setDownloadingRowId(row.assignment_id);
    setError(null);
    setFeedback(null);
    setPdfDownload(null);
    try {
      const data = await apiClient.getSubmissionStudentEntries(row.submission_id);
      if (data.length === 0) {
        setError(`No student mark entries saved yet for ${row.subject_name} (${row.class_name}).`);
        return;
      }
      const firstEntry = data[0];
      const res = await exportSubjectAwardListPdf({
        examTitle: selectedExamRecord?.exam_title || 'Examination',
        examCode: selectedExamRecord?.exam_code || '',
        collegeName: user?.college_name || user?.college_id || 'College Examination Branch',
        className: formatClassNameForPdf(classMergeModel, classMergePrefs, row.class_id, row.class_name),
        yearLevel: row.year_level,
        sectionName: row.section_name,
        subjectName: row.subject_name,
        subjectCode: row.subject_code,
        teacherName: row.teacher_name,
        maxMarks: firstEntry?.max_marks ?? 100,
        passMarks: firstEntry?.pass_marks ?? 33,
        workflowStatus: row.workflow_status || row.status,
        students: data.map((en) => ({
          roll_no: en.roll_no,
          student_name: en.student_name,
          father_name: en.father_name,
          marks_obtained: en.marks_obtained,
          is_absent: en.is_absent,
          computed_status: en.computed_status,
          teacher_remark: en.teacher_remark,
        })),
      });
      setPdfDownload(res);
      setFeedback(`Award List PDF ready: ${res.filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Award List PDF.');
    } finally {
      setDownloadingRowId(null);
    }
  }

  async function handlePrintInspectPdf(mode: 'award' | 'blank') {
    if (!inspectRow) return;
    setExportingPdf(true);
    setPdfDownload(null);
    try {
      const firstEntry = entries[0];
      const payload = {
        examTitle: selectedExamRecord?.exam_title || 'Examination',
        examCode: selectedExamRecord?.exam_code || '',
        collegeName: user?.college_name || user?.college_id || 'College Examination Branch',
        className: formatClassNameForPdf(
          classMergeModel,
          classMergePrefs,
          inspectRow.class_id,
          inspectRow.class_name
        ),
        yearLevel: inspectRow.year_level,
        sectionName: inspectRow.section_name,
        subjectName: inspectRow.subject_name,
        subjectCode: inspectRow.subject_code,
        teacherName: inspectRow.teacher_name,
        maxMarks: firstEntry?.max_marks ?? 100,
        passMarks: firstEntry?.pass_marks ?? 33,
        workflowStatus: inspectRow.workflow_status || inspectRow.status,
        students: entries.map((en) => ({
          roll_no: en.roll_no,
          student_name: en.student_name,
          father_name: en.father_name,
          marks_obtained: en.marks_obtained,
          is_absent: en.is_absent,
          computed_status: en.computed_status,
          teacher_remark: en.teacher_remark,
        })),
      };
      const res =
        mode === 'award'
          ? await exportSubjectAwardListPdf(payload)
          : await exportBlankAttendanceSheetPdf(payload);
      setPdfDownload(res);
      setFeedback(`PDF ready: ${res.filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate PDF.');
    } finally {
      setExportingPdf(false);
    }
  }

  const examLocked = examStatus === 'LOCKED' || examStatus === 'ARCHIVED';

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Teacher Submission &amp; Result Monitoring
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Monitor subject-wise teacher progress, inspect student marks, approve verified sheets, return with remarks, or reopen authorized entries.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                void loadMonitoring(e.target.value);
              }}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {exams.length === 0 ? <option value="">No Examinations Published</option> : null}
              {exams.map((ex) => (
                <option key={ex.exam_id} value={ex.exam_id}>
                  {ex.exam_title} ({ex.status})
                </option>
              ))}
            </select>
            {onNavigate ? (
              <button
                type="button"
                onClick={() => onNavigate('controller-consolidation')}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534]"
              >
                View Consolidation
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}
      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          {pdfDownload ? (
            <a
              href={pdfDownload.url}
              download={pdfDownload.filename}
              className="text-xs font-semibold text-[#0F294A] underline hover:text-[#15803D]"
            >
              Tap here if download didn&apos;t start
            </a>
          ) : null}
        </div>
      ) : null}

      {/* Progress KPI Cards (Click to filter) */}
      <section className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { key: 'ALL' as const, label: 'Assigned Subjects', val: counts.total, cls: 'text-slate-900' },
          { key: 'SUBMITTED' as const, label: 'Pending Review', val: counts.submitted, cls: 'text-sky-700' },
          { key: 'APPROVED' as const, label: 'Approved', val: counts.approved, cls: 'text-emerald-700' },
          { key: 'RETURNED' as const, label: 'Returned', val: counts.returned, cls: 'text-red-700' },
          { key: 'PENDING_GROUP' as const, label: 'Draft / Not Started', val: counts.pending, cls: 'text-amber-700' },
        ].map((c) => {
          const isActive = statusFilter === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setStatusFilter(c.key)}
              className={`text-left bg-white rounded-xl p-4 border transition-colors ${
                isActive
                  ? 'border-[#0F294A] ring-2 ring-[#0F294A]/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">{c.label}</p>
              <p className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${c.cls}`}>{c.val}</p>
            </button>
          );
        })}
      </section>

      {/* Filters, Bulk Actions & Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search teacher, subject, or class..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <select
              aria-label="Filter monitoring by class"
              value={
                classFilter
                  ? classMergeModel.primaryClassIdByClassId.get(classFilter) || classFilter
                  : ''
              }
              onChange={(e) => setClassFilter(e.target.value)}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Classes</option>
              {monitoringClassOptions.map((c) => (
                <option key={c.class_id} value={c.class_id}>
                  {c.display_name} (Year {c.year_level})
                  {c.is_merged ? ` · ${c.merged_count} merged` : ''}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'ALL' | 'PENDING_GROUP' | TeacherSubmissionStatus)
              }
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="SUBMITTED">Submitted (TEACHER_SUBMITTED)</option>
              <option value="APPROVED">Approved (CONTROLLER_APPROVED)</option>
              <option value="RETURNED">Returned (CONTROLLER_RETURNED)</option>
              <option value="PENDING_GROUP">Pending (Draft / Not Started)</option>
              <option value="DRAFT">Draft Only (DRAFT)</option>
              <option value="NOT_STARTED">Not Started Only</option>
            </select>
            {classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0 ? (
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap px-2 py-1 rounded-lg border border-slate-200 bg-slate-50">
                <input
                  type="checkbox"
                  checked={Boolean(classMergePrefs.applyToPdfs)}
                  onChange={(e) => {
                    const next: CollegeClassMergePrefs = {
                      ...classMergePrefs,
                      applyToPdfs: e.target.checked,
                    };
                    saveCollegeClassMergePrefs(mergeScope, next);
                    setClassMergePrefs(next);
                  }}
                  className="h-3.5 w-3.5 accent-[#15803D]"
                />
                Normalized PDF labels
              </label>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {counts.pending + counts.returned > 0 && !examLocked ? (
              <button
                type="button"
                disabled={remindingKey !== null || !selectedExamId}
                onClick={() => void handleRemindAllPendingTeachers()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                <Bell className="h-3.5 w-3.5" />
                {remindingKey === 'ALL'
                  ? 'Sending Reminders...'
                  : `Remind All Pending (${counts.pending + counts.returned})`}
              </button>
            ) : null}

            {!examLocked && selectedSubIds.length > 0 ? (
              <button
                type="button"
                disabled={bulkApproving}
                onClick={() => void handleBulkApprove()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {bulkApproving
                  ? 'Approving...'
                  : `Approve Selected (${selectedSubIds.length})`}
              </button>
            ) : null}

            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {filteredRows.length} assignment(s)
            </span>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500 py-4">Loading submission monitoring...</p>
        ) : filteredRows.length === 0 ? (
          <div className="border border-slate-200 rounded-lg p-6 text-center text-sm text-slate-600">
            No teacher subject assignments or submissions found for the selected filter.
          </div>
        ) : (
          <div
            ref={monitoringScrollRef}
            className={`overflow-auto ${filteredRows.length > 40 ? 'max-h-[600px]' : ''}`}
          >
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-white">
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 pr-2 w-8">
                    {!examLocked && approvableVisibleSubIds.length > 0 ? (
                      <input
                        type="checkbox"
                        checked={allVisibleSubmittedSelected}
                        onChange={toggleSelectAllSubmitted}
                        aria-label="Select all submitted sheets"
                        title="Select all submitted sheets ready for approval"
                        className="h-4 w-4 rounded border-slate-300 text-[#15803D] focus:ring-[#15803D]"
                      />
                    ) : null}
                  </th>
                  <th className="py-3 pr-4">Teacher</th>
                  <th className="py-3 px-4">Class &amp; Subject</th>
                  <th className="py-3 px-4 text-right">Appeared / Total</th>
                  <th className="py-3 px-4 text-right">Passed / Failed</th>
                  <th className="py-3 px-4 text-right">Pass %</th>
                  <th className="py-3 px-4">Workflow Status &amp; Remarks</th>
                  <th className="py-3 pl-4 text-right">Review Actions</th>
                </tr>
              </thead>
              <VirtualTableBody
                items={filteredRows}
                scrollRef={monitoringScrollRef}
                colSpan={8}
                estimateSize={82}
                virtualizeThreshold={40}
                className="divide-y divide-slate-100 text-sm"
                getRowKey={(r) => r.assignment_id}
                renderRow={(r) => {
                  const canBulkSelect = !examLocked && r.status === 'SUBMITTED' && Boolean(r.submission_id);
                  const isSelected = Boolean(r.submission_id && selectedSubIds.includes(r.submission_id));
                  return (
                  <tr
                    key={r.assignment_id}
                    className={`hover:bg-slate-50/70 align-top ${isSelected ? 'bg-emerald-50/40' : ''}`}
                  >
                    <td className="py-3 pr-2">
                      {canBulkSelect && r.submission_id ? (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSubmissionSelection(r.submission_id as string)}
                          aria-label={`Select ${r.subject_name} by ${r.teacher_name}`}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-[#15803D] focus:ring-[#15803D]"
                        />
                      ) : null}
                    </td>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-slate-900">{r.teacher_name}</p>
                      <p className="text-xs font-mono text-slate-500">{r.teacher_username}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">
                        <span className="font-mono text-xs text-slate-500 mr-1.5">{r.subject_code}</span>
                        {r.subject_name}
                      </p>
                      <p
                        className="text-xs text-slate-500"
                        title={
                          classMergeModel.getDisplayName(r.class_id, r.class_name) !== r.class_name
                            ? `Original record: ${r.class_name}`
                            : undefined
                        }
                      >
                        {classMergeModel.getDisplayName(r.class_id, r.class_name)} ({r.year_level === 2 ? 'Second Year' : 'First Year'})
                        {r.section_name ? ` · Sec ${r.section_name}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {r.submission_id ? `${r.appeared_count} / ${r.total_students}` : '—'}
                      {r.absent_count > 0 ? (
                        <span className="block text-[11px] text-slate-400">{r.absent_count} absent</span>
                      ) : null}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {r.submission_id ? (
                        <>
                          <span className="text-emerald-700">{r.passed_count}</span>
                          {' / '}
                          <span className="text-red-700">{r.failed_count}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {r.submission_id ? `${r.pass_percentage.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${STATUS_BADGE[r.status]}`}
                        >
                          {r.status === 'NOT_STARTED' ? 'NOT_STARTED' : r.workflow_status || r.status}
                        </span>
                        {r.version_no > 0 ? (
                          <span className="text-[11px] font-mono text-slate-400">v{r.version_no}</span>
                        ) : null}
                      </div>
                      {r.controller_remarks ? (
                        <p className="mt-1 text-xs text-slate-600 line-clamp-2">{r.controller_remarks}</p>
                      ) : null}
                      {r.submitted_at ? (
                        <p className="mt-0.5 text-[11px] font-mono text-slate-400">
                          {new Date(r.submitted_at).toLocaleString('en-PK')}
                        </p>
                      ) : null}
                    </td>
                    <td className="py-3 pl-4 text-right">
                      {r.submission_id ? (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleInspect(r)}
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Marks
                          </button>
                          <button
                            type="button"
                            disabled={downloadingRowId !== null}
                            onClick={() => void handleQuickRowAwardList(r)}
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#0F294A] text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                          >
                            <FileSpreadsheet className="h-3.5 w-3.5" />
                            {downloadingRowId === r.assignment_id ? 'PDF...' : 'Award List'}
                          </button>
                          {!examLocked && (r.status === 'SUBMITTED' || r.status === 'RETURNED') ? (
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() => void handleApprove(r)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve
                            </button>
                          ) : null}
                          {!examLocked && (r.status === 'SUBMITTED' || r.status === 'APPROVED') ? (
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() => {
                                setRemarkAction({ row: r, decision: 'RETURNED' });
                                setRemarksText('');
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 text-xs font-medium text-red-700 hover:bg-red-50"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Return
                            </button>
                          ) : null}
                          {!examLocked && (r.status === 'APPROVED' || r.status === 'SUBMITTED') ? (
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() => {
                                setRemarkAction({ row: r, decision: 'REOPEN' });
                                setRemarksText('Reopened by College Controller');
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 text-xs font-medium text-amber-800 hover:bg-amber-50"
                            >
                              <RotateCw className="h-3.5 w-3.5" />
                              Reopen
                            </button>
                          ) : null}
                          {!examLocked && (r.status === 'DRAFT' || r.status === 'RETURNED') ? (
                            <button
                              type="button"
                              disabled={remindingKey !== null}
                              onClick={() => void handleSendTeacherReminder(r)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                            >
                              <Bell className="h-3.5 w-3.5" />
                              {remindingKey === r.assignment_id ? 'Sending...' : 'Remind'}
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex flex-wrap justify-end items-center gap-1.5">
                          <span className="text-xs text-slate-400">Awaiting Teacher</span>
                          {!examLocked ? (
                            <button
                              type="button"
                              disabled={remindingKey !== null}
                              onClick={() => void handleSendTeacherReminder(r)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                            >
                              <Bell className="h-3.5 w-3.5" />
                              {remindingKey === r.assignment_id ? 'Sending...' : 'Remind'}
                            </button>
                          ) : null}
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                }}
              />
            </table>
          </div>
        )}
      </section>

      {/* Inspect Student Marks Modal */}
      {inspectRow ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3
                  className="text-base font-semibold text-slate-900"
                  title={
                    classMergeModel.getDisplayName(inspectRow.class_id, inspectRow.class_name) !==
                    inspectRow.class_name
                      ? `Original record: ${inspectRow.class_name}`
                      : undefined
                  }
                >
                  {inspectRow.subject_name} ({classMergeModel.getDisplayName(inspectRow.class_id, inspectRow.class_name)})
                </h3>
                <p className="text-xs text-slate-500">
                  Teacher: {inspectRow.teacher_name} · Pass Rate: {inspectRow.pass_percentage.toFixed(1)}% ({inspectRow.status})
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {entries.length > 0 ? (
                  <>
                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={() => void handlePrintInspectPdf('blank')}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Blank Sheet
                    </button>
                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={() => void handlePrintInspectPdf('award')}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Award List PDF
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => setInspectRow(null)}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div ref={entriesScrollRef} className="p-6 overflow-y-auto flex-1">
              {entriesLoading ? (
                <p className="text-sm text-slate-500">Loading student marks...</p>
              ) : entries.length === 0 ? (
                <p className="text-sm text-slate-500">No individual student mark entries found in this submission.</p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead className="sticky top-0 z-10 bg-white">
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                      <th className="py-2 pr-3">Roll No</th>
                      <th className="py-2 px-3">Student Name</th>
                      <th className="py-2 px-3 text-right">Marks</th>
                      <th className="py-2 px-3 text-right">Max / Pass</th>
                      <th className="py-2 px-3">Result</th>
                      <th className="py-2 pl-3">Remark</th>
                    </tr>
                  </thead>
                  <VirtualTableBody
                    items={entries}
                    scrollRef={entriesScrollRef}
                    colSpan={6}
                    estimateSize={42}
                    virtualizeThreshold={50}
                    className="divide-y divide-slate-100"
                    getRowKey={(en) => en.result_id}
                    renderRow={(en) => (
                      <tr key={en.result_id}>
                        <td className="py-2 pr-3 font-mono font-medium">{en.roll_no}</td>
                        <td className="py-2 px-3">{en.student_name}</td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums${
                            !en.is_absent && en.computed_status === 'FAIL' ? ' text-red-700' : ''
                          }`}
                        >
                          {en.is_absent ? 'ABS' : en.marks_obtained ?? '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                          {en.max_marks} / {en.pass_marks}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 text-xs font-medium border rounded ${
                              en.computed_status === 'PASS'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : en.computed_status === 'ABSENT'
                                  ? 'bg-slate-100 text-slate-600 border-slate-200'
                                  : 'bg-red-50 text-red-800 border-red-200'
                            }`}
                          >
                            {en.computed_status}
                          </span>
                        </td>
                        <td className="py-2 pl-3 text-xs text-slate-500">{en.teacher_remark || '—'}</td>
                      </tr>
                    )}
                  />
                </table>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Return / Reopen Remarks Modal */}
      {remarkAction ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {remarkAction.decision === 'RETURNED'
                  ? 'Return Results for Correction'
                  : 'Reopen Teacher Result Sheet'}
              </h3>
              <button
                type="button"
                onClick={() => setRemarkAction(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-600">
              Subject: <strong>{remarkAction.row.subject_name}</strong> (
              <span
                title={
                  classMergeModel.getDisplayName(remarkAction.row.class_id, remarkAction.row.class_name) !==
                  remarkAction.row.class_name
                    ? `Original record: ${remarkAction.row.class_name}`
                    : undefined
                }
              >
                {classMergeModel.getDisplayName(remarkAction.row.class_id, remarkAction.row.class_name)}
              </span>
              ) · Teacher:{' '}
              <strong>{remarkAction.row.teacher_name}</strong>
            </p>
            <form onSubmit={handleSubmitRemarkDecision} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Controller Remarks {remarkAction.decision === 'RETURNED' ? '*' : '(Optional)'}
                </label>
                <textarea
                  rows={3}
                  required={remarkAction.decision === 'RETURNED'}
                  minLength={remarkAction.decision === 'RETURNED' ? 3 : 0}
                  value={remarksText}
                  onChange={(e) => setRemarksText(e.target.value)}
                  placeholder="Enter instructions or correction details for the teacher..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRemarkAction(null)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50 ${
                    remarkAction.decision === 'RETURNED'
                      ? 'bg-red-700 hover:bg-red-800'
                      : 'bg-[#0F294A] hover:bg-[#1a3d6b]'
                  }`}
                >
                  {actionLoading
                    ? 'Processing...'
                    : remarkAction.decision === 'RETURNED'
                      ? 'Return to Teacher'
                      : 'Reopen Sheet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
