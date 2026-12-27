import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Award,
  Bell,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  History,
  Lock,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  buildClassMergeModel,
  DISTRICT_CLASS_MERGE_SCOPE,
  formatClassNameForPdf,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  saveCollegeClassMergePrefs,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import { VirtualTableBody } from '../common/VirtualTable';
import {
  exportCollegeConsolidationPdf,
  exportDistrictReportExcel,
  exportDistrictReportPdf,
} from '../../services/reportExport';
import type {
  ClassRecord,
  CollegeConsolidationReport,
  DistrictAnalyticsReport,
  DistrictSubmissionDetailResponse,
  ExaminationRecord,
  ResultEntryDetailRow,
} from '../../types/domain';
import { ReadinessAuditPanel } from '../controller/ReadinessAuditPanel';

interface DistrictAnalyticsPanelProps {
  onNavigate?: (navId: string) => void;
}

const SUBMISSION_STATUS_STYLE: Record<string, string> = {
  DISTRICT_ACCEPTED: 'text-[#15803D] font-semibold',
  APPROVED: 'text-[#15803D] font-semibold',
  DISTRICT_SUBMITTED: 'text-[#0F294A] font-semibold',
  SUBMITTED: 'text-[#0F294A] font-semibold',
  DISTRICT_RETURNED: 'text-red-700 font-semibold',
  RETURNED: 'text-red-700 font-semibold',
  DRAFT: 'text-amber-700 font-medium',
  NOT_SUBMITTED: 'text-slate-500',
};

function workflowBadgeClass(status: string): string {
  switch (status) {
    case 'DISTRICT_ACCEPTED':
    case 'CONTROLLER_APPROVED':
    case 'APPROVED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'DISTRICT_SUBMITTED':
    case 'TEACHER_SUBMITTED':
    case 'SUBMITTED':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'DISTRICT_RETURNED':
    case 'CONTROLLER_RETURNED':
    case 'RETURNED':
      return 'bg-red-50 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function DistrictAnalyticsPanel({ onNavigate }: DistrictAnalyticsPanelProps) {
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [report, setReport] = useState<DistrictAnalyticsReport | null>(null);
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE)
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Filters for college monitoring & rankings
  const [search, setSearch] = useState('');
  const [tehsilFilter, setTehsilFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');

  // Rich Submission Detail & Review modal
  const [detailTargetId, setDetailTargetId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<DistrictSubmissionDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reviewDecision, setReviewDecision] = useState<'DISTRICT_ACCEPTED' | 'DISTRICT_RETURNED'>('DISTRICT_ACCEPTED');
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  // Subject marks drill-down inside modal
  const [drillTitle, setDrillTitle] = useState<string | null>(null);
  const [drillEntries, setDrillEntries] = useState<ResultEntryDetailRow[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);

  const [remindingTarget, setRemindingTarget] = useState<string | null>(null);
  const [auditTargetCollege, setAuditTargetCollege] = useState<{
    college_id: string;
    college_name: string;
  } | null>(null);
  const collegeTableScrollRef = useRef<HTMLDivElement | null>(null);
  const drillTableScrollRef = useRef<HTMLDivElement | null>(null);

  const loadAnalytics = useCallback(async (examIdParam?: string) => {
    setLoading(true);
    setError(null);
    try {
      const [examList, analytics, classList] = await Promise.all([
        apiClient.listExaminations(),
        apiClient.getDistrictAnalytics(examIdParam || undefined),
        apiClient.listClasses().catch(() => [] as ClassRecord[]),
      ]);
      setExams(examList);
      setClasses(classList);
      setReport(analytics);
      if (!examIdParam && analytics.selected_exam_id) {
        setSelectedExamId(analytics.selected_exam_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load district analytics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    setClassMergePrefs(readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE));
    const onClassChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === DISTRICT_CLASS_MERGE_SCOPE) {
        setClassMergePrefs(readCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE));
      }
    };
    window.addEventListener(OFFERED_CLASSES_EVENT, onClassChange);
    return () => window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
  }, []);

  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, classMergePrefs, new Map()),
    [classes, classMergePrefs]
  );

  const getDisplayNameByText = useCallback(
    (rawClassName: string) => {
      if (!classMergeModel.enabled) return rawClassName;
      const resolvedId = classMergeModel.resolveClassIdFromText(rawClassName);
      if (!resolvedId) return rawClassName;
      return classMergeModel.getDisplayName(resolvedId, rawClassName);
    },
    [classMergeModel]
  );

  const mapDistrictReportForPdf = (src: DistrictAnalyticsReport): DistrictAnalyticsReport => {
    if (!(classMergePrefs.enabled && classMergePrefs.applyToPdfs)) return src;
    return {
      ...src,
      subject_performance: src.subject_performance.map((sub) => ({
        ...sub,
        class_name: getDisplayNameByText(sub.class_name),
      })),
    };
  };

  const mapConsolidationReportForPdf = (
    src: CollegeConsolidationReport
  ): CollegeConsolidationReport => {
    if (!(classMergePrefs.enabled && classMergePrefs.applyToPdfs)) return src;
    return {
      ...src,
      first_year_subjects: src.first_year_subjects.map((r) => ({
        ...r,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, r.class_id, r.class_name),
      })),
      second_year_subjects: src.second_year_subjects.map((r) => ({
        ...r,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, r.class_id, r.class_name),
      })),
      subject_statuses: src.subject_statuses?.map((r) => ({
        ...r,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, r.class_id, r.class_name),
      })),
    };
  };

  const handleExamChange = (nextExamId: string) => {
    setSelectedExamId(nextExamId);
    loadAnalytics(nextExamId);
  };

  async function openSubmissionDetail(submissionId: string) {
    setDetailTargetId(submissionId);
    setDetailLoading(true);
    setDetailData(null);
    setDrillTitle(null);
    setDrillEntries([]);
    setReviewDecision('DISTRICT_ACCEPTED');
    setReviewRemarks('');
    setError(null);
    try {
      const data = await apiClient.getDistrictSubmissionDetail(submissionId);
      setDetailData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load college submission details.');
      setDetailTargetId(null);
    } finally {
      setDetailLoading(false);
    }
  }

  function closeSubmissionDetail() {
    setDetailTargetId(null);
    setDetailData(null);
    setDrillTitle(null);
    setDrillEntries([]);
    setReviewRemarks('');
  }

  async function handleInspectSubjectMarks(teacherSubmissionId: string, label: string) {
    setDrillTitle(label);
    setDrillLoading(true);
    try {
      const rows = await apiClient.getSubmissionStudentEntries(teacherSubmissionId);
      setDrillEntries(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load subject marks.');
    } finally {
      setDrillLoading(false);
    }
  }

  async function handleRemindCollege(collegeId: string, collegeName: string) {
    setRemindingTarget(collegeId);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.sendDeadlineReminder({
        target_scope: 'COLLEGE',
        exam_id: selectedExamId || report?.selected_exam_id || undefined,
        target_college_id: collegeId,
      });
      setFeedback(`Sent submission deadline reminder to ${collegeName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send college reminder.');
    } finally {
      setRemindingTarget(null);
    }
  }

  async function handleRemindAllPendingColleges() {
    setRemindingTarget('ALL');
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.sendDeadlineReminder({
        target_scope: 'ALL_PENDING_COLLEGES',
        exam_id: selectedExamId || report?.selected_exam_id || undefined,
      });
      setFeedback(
        res.sent_count > 0
          ? `Sent district deadline reminders to ${res.sent_count} pending college(s).`
          : 'All active colleges have already submitted consolidated results for this examination.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reminders to pending colleges.');
    } finally {
      setRemindingTarget(null);
    }
  }

  const handleReviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!detailData) return;
    setReviewSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.reviewCollegeSubmission(
        detailData.submission.college_submission_id,
        reviewDecision,
        reviewRemarks
      );
      setFeedback(
        `Submission ${detailData.submission.college_submission_id} (${detailData.report.college.college_name}) marked ${reviewDecision}.`
      );
      closeSubmissionDetail();
      await loadAnalytics(selectedExamId || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit review decision.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const s = report?.summary;
  const rankings = report?.college_rankings || [];
  const submissionHistory = report?.submission_history || [];
  const tehsils = Array.from(new Set(rankings.map((c) => c.tehsil).filter(Boolean))).sort();

  const filteredColleges = rankings.filter((c) => {
    if (tehsilFilter && c.tehsil !== tehsilFilter) return false;
    if (statusFilter && c.submission_status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        c.college_name.toLowerCase().includes(q) ||
        c.college_code.toLowerCase().includes(q) ||
        c.tehsil.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredHistory = submissionHistory.filter((h) => {
    if (historyFilter && h.workflow_status !== historyFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        h.college_name.toLowerCase().includes(q) ||
        h.college_code.toLowerCase().includes(q) ||
        h.college_submission_id.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalMonitored = Math.max(1, s?.active_colleges || rankings.length || 1);
  const approvedPct = Math.round(((s?.approved_submissions || 0) / totalMonitored) * 100);
  const pendingPct = Math.round(((s?.pending_review_submissions || 0) / totalMonitored) * 100);
  const returnedPct = Math.round(((s?.returned_submissions || 0) / totalMonitored) * 100);
  const unsubmittedPct = Math.max(0, 100 - approvedPct - pendingPct - returnedPct);

  const isDetailLocked =
    detailData?.submission.workflow_status === 'DISTRICT_ACCEPTED' ||
    detailData?.submission.status === 'APPROVED';

  return (
    <div className="space-y-6">
      {/* Header Controls & Export Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#15803D]">
              District Sargodha Overview · Session {report?.active_academic_session || '2026-2027'}
            </p>
            <h2 className="mt-1 text-xl font-semibold text-slate-900">
              District Examination Monitoring &amp; Performance Analytics
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Select examination cycle"
              value={selectedExamId}
              onChange={(e) => handleExamChange(e.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm min-w-[220px]"
            >
              {exams.length === 0 ? (
                <option value="">No examinations scheduled</option>
              ) : (
                exams.map((ex) => (
                  <option key={ex.exam_id} value={ex.exam_id}>
                    {ex.exam_title} ({ex.status})
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              disabled={!report}
              onClick={() => report && void exportDistrictReportExcel(report)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#15803D]" />
              Export Excel
            </button>

            <button
              type="button"
              disabled={!report}
              onClick={() => report && void exportDistrictReportPdf(mapDistrictReportForPdf(report))}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F294A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Export PDF
            </button>

            {classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0 ? (
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 min-h-[40px]">
                <input
                  type="checkbox"
                  checked={Boolean(classMergePrefs.applyToPdfs)}
                  onChange={(e) => {
                    const next: CollegeClassMergePrefs = {
                      ...classMergePrefs,
                      applyToPdfs: e.target.checked,
                    };
                    saveCollegeClassMergePrefs(DISTRICT_CLASS_MERGE_SCOPE, next);
                    setClassMergePrefs(next);
                  }}
                  className="h-3.5 w-3.5 accent-[#15803D]"
                />
                Normalized PDF labels
              </label>
            ) : null}

            {onNavigate ? (
              <button
                type="button"
                onClick={() => onNavigate('examinations')}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#166534] whitespace-nowrap"
              >
                Manage Exams
              </button>
            ) : null}
          </div>
        </div>

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        ) : null}
      </section>

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Colleges</span>
            <Building2 className="h-4 w-4 text-[#0F294A]" />
          </div>
          <p className="mt-2.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {loading ? '—' : s?.total_colleges ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">{s?.active_colleges ?? 0} active</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Registered Teachers</span>
            <Users className="h-4 w-4 text-[#0F294A]" />
          </div>
          <p className="mt-2.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {loading ? '—' : s?.total_teachers ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Active faculty accounts</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Students</span>
            <GraduationCap className="h-4 w-4 text-[#0F294A]" />
          </div>
          <p className="mt-2.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {loading ? '—' : s?.total_students ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Enrolled district-wide</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Active Examinations</span>
            <ClipboardCheck className="h-4 w-4 text-[#15803D]" />
          </div>
          <p className="mt-2.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {loading ? '—' : s?.active_examinations ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            District pass: {(s?.district_pass_percentage ?? 0).toFixed(1)}%
          </p>
        </div>
      </section>

      {/* Submission Statistics & Year Comparison Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">College Submission Statistics</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {report?.selected_exam_title || 'No examination selected'}
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {s?.submitted_colleges ?? 0} / {s?.active_colleges ?? 0} submitted
            </span>
          </div>

          <div className="h-4 w-full rounded-md overflow-hidden bg-slate-100 flex">
            <div style={{ width: `${approvedPct}%` }} className="bg-[#15803D] transition-all" title="Accepted" />
            <div style={{ width: `${pendingPct}%` }} className="bg-[#0F294A] transition-all" title="Pending Review" />
            <div style={{ width: `${returnedPct}%` }} className="bg-red-600 transition-all" title="Returned" />
            <div style={{ width: `${unsubmittedPct}%` }} className="bg-slate-200 transition-all" title="Not Submitted" />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Accepted</p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-[#15803D]">
                {s?.approved_submissions ?? 0}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Pending Review</p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-[#0F294A]">
                {s?.pending_review_submissions ?? 0}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Returned</p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-red-700">
                {s?.returned_submissions ?? 0}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Not Submitted</p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-700">
                {s?.not_submitted_colleges ?? 0}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">First Year vs Second Year Comparison</h3>
              <p className="text-xs text-slate-500 mt-0.5">Aggregated pass rate and turnout by year</p>
            </div>
          </div>

          <div className="space-y-4">
            {(report?.year_comparison || []).map((yr) => (
              <div key={yr.year_level} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">{yr.label}</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {yr.total_passed}/{yr.total_appeared} passed ({yr.pass_percentage.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-3 w-full rounded bg-slate-100 overflow-hidden">
                  <div
                    style={{ width: `${Math.min(100, yr.pass_percentage)}%` }}
                    className={yr.year_level === 1 ? 'h-full bg-[#0F294A]' : 'h-full bg-[#15803D]'}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 font-mono tabular-nums">
                  <span>Colleges: {yr.colleges_reported}</span>
                  <span>Unique Std: {yr.unique_registered_students ?? yr.total_candidates}</span>
                  <span>Absent: {yr.total_absent}</span>
                  <span>Failed: {yr.total_failed}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* College Rankings & Submission Monitoring Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Award className="h-4 w-4 text-[#0F294A]" />
              College-Wise Performance, Rankings &amp; Submission Monitoring
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspect consolidated First Year / Second Year reports, subject-wise marks, and accept or return college submissions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search college or ref..."
                className="min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-sm w-56"
              />
            </div>
            <select
              aria-label="Filter by tehsil"
              value={tehsilFilter}
              onChange={(e) => setTehsilFilter(e.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">All Tehsils</option>
              {tehsils.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by submission status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">All Submissions</option>
              <option value="SUBMITTED">DISTRICT_SUBMITTED</option>
              <option value="APPROVED">DISTRICT_ACCEPTED</option>
              <option value="RETURNED">DISTRICT_RETURNED</option>
              <option value="NOT_SUBMITTED">Not Submitted</option>
            </select>
            <button
              type="button"
              disabled={remindingTarget !== null}
              onClick={() => void handleRemindAllPendingColleges()}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
            >
              <Bell className="h-3.5 w-3.5" />
              {remindingTarget === 'ALL' ? 'Sending...' : 'Remind Pending Colleges'}
            </button>
          </div>
        </div>

        <div
          ref={collegeTableScrollRef}
          className={`mt-4 overflow-auto ${filteredColleges.length > 40 ? 'max-h-[580px]' : ''}`}
        >
          {loading ? (
            <p className="text-sm text-slate-500">Loading college rankings...</p>
          ) : filteredColleges.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No colleges match your current search or filter criteria.</p>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead className="sticky top-0 z-10 bg-white">
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-3 font-semibold">Rank</th>
                  <th className="py-2.5 pr-4 font-semibold">College</th>
                  <th className="py-2.5 pr-4 font-semibold">Tehsil</th>
                  <th className="py-2.5 pr-4 font-semibold">Teachers / Students</th>
                  <th className="py-2.5 pr-4 font-semibold">Workflow Status</th>
                  <th className="py-2.5 pr-4 font-semibold">Appeared / Passed</th>
                  <th className="py-2.5 pr-4 font-semibold">Pass %</th>
                  <th className="py-2.5 font-semibold text-right">Inspection</th>
                </tr>
              </thead>
              <VirtualTableBody
                items={filteredColleges}
                scrollRef={collegeTableScrollRef}
                colSpan={8}
                estimateSize={64}
                virtualizeThreshold={40}
                className="divide-y divide-slate-100"
                getRowKey={(c) => c.college_id}
                renderRow={(c) => {
                  const wf = c.workflow_status || c.submission_status;
                  return (
                    <tr key={c.college_id} className="hover:bg-slate-50">
                      <td className="py-3 pr-3 font-mono text-xs tabular-nums text-slate-600">#{c.rank}</td>
                      <td className="py-3 pr-4">
                        <p className="font-medium text-slate-900">{c.college_name}</p>
                        <p className="text-xs font-mono text-slate-500">{c.college_code}</p>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{c.tehsil}</td>
                      <td className="py-3 pr-4 font-mono text-xs tabular-nums text-slate-700">
                        {c.teachers_count} / {c.students_count}
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        <span className={`font-mono text-[11px] ${SUBMISSION_STATUS_STYLE[wf] || 'text-slate-600'}`}>
                          {wf}
                        </span>
                        {c.version_no ? (
                          <span className="ml-1.5 text-[11px] font-mono text-slate-400">v{c.version_no}</span>
                        ) : null}
                        {c.report_date ? (
                          <span className="block text-[11px] font-mono text-slate-400">{c.report_date}</span>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs tabular-nums text-slate-700">
                        {c.total_appeared} / {c.total_passed}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs tabular-nums font-semibold text-slate-900">
                        {c.pass_percentage.toFixed(1)}%
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setAuditTargetCollege({
                                college_id: c.college_id,
                                college_name: c.college_name,
                              })
                            }
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <ShieldCheck className="h-3.5 w-3.5 text-[#0F294A]" />
                            Audit
                          </button>
                          {c.submission_id ? (
                            <button
                              type="button"
                              onClick={() => void openSubmissionDetail(c.submission_id!)}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-[#0F294A] px-2.5 py-1 text-xs font-medium text-[#0F294A] hover:bg-slate-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Inspect &amp; Review
                            </button>
                          ) : null}
                          {wf !== 'DISTRICT_SUBMITTED' &&
                          wf !== 'DISTRICT_ACCEPTED' &&
                          wf !== 'SUBMITTED' &&
                          wf !== 'APPROVED' ? (
                            <button
                              type="button"
                              disabled={remindingTarget !== null}
                              onClick={() => void handleRemindCollege(c.college_id, c.college_name)}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                            >
                              <Bell className="h-3.5 w-3.5" />
                              {remindingTarget === c.college_id ? 'Sending...' : 'Remind'}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                }}
              />
            </table>
          )}
        </div>
      </section>

      {/* Preserved College Submission History Section */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <History className="h-4 w-4 text-[#0F294A]" />
              Submission History &amp; Preserved Consolidated Records
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              All college submission versions and accepted historical reports remain permanently preserved with snapshots and remarks.
            </p>
          </div>
          <select
            aria-label="Filter submission history"
            value={historyFilter}
            onChange={(e) => setHistoryFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All Workflow Statuses</option>
            <option value="DISTRICT_SUBMITTED">DISTRICT_SUBMITTED</option>
            <option value="DISTRICT_RETURNED">DISTRICT_RETURNED</option>
            <option value="DISTRICT_ACCEPTED">DISTRICT_ACCEPTED</option>
          </select>
        </div>

        {filteredHistory.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">
            No preserved college submissions recorded for the selected filters yet.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider">
                  <th className="py-2 pr-3 font-semibold">Reference No</th>
                  <th className="py-2 px-3 font-semibold">College</th>
                  <th className="py-2 px-3 font-semibold">Ver / Date</th>
                  <th className="py-2 px-3 font-semibold">Workflow Status</th>
                  <th className="py-2 px-3 font-semibold text-right">Unique Std</th>
                  <th className="py-2 px-3 font-semibold text-right">Pass %</th>
                  <th className="py-2 px-3 font-semibold">Remarks</th>
                  <th className="py-2 pl-3 font-semibold text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredHistory.map((h) => (
                  <tr key={h.college_submission_id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono font-semibold text-[#0F294A]">
                      {h.college_submission_id}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-slate-900">{h.college_name}</span>
                      <span className="block font-mono text-[11px] text-slate-500">{h.college_code}</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700">
                      v{h.version_no} · {h.report_date}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${workflowBadgeClass(h.workflow_status)}`}
                      >
                        {h.workflow_status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{h.unique_registered_students}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {h.pass_percentage.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-xs truncate">
                      {h.district_remarks || h.controller_note || '—'}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => void openSubmissionDetail(h.college_submission_id)}
                        className="min-h-[32px] px-2.5 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Subject-wise Performance & District Notifications */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6">
          <div className="pb-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Subject-Wise District Performance</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Aggregated pass percentages and turnout across all reporting colleges.
            </p>
          </div>
          {report && report.subject_performance.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-semibold">Subject</th>
                    <th className="py-2 pr-3 font-semibold">Class</th>
                    <th className="py-2 pr-3 font-semibold">Colleges</th>
                    <th className="py-2 pr-3 font-semibold">Appeared</th>
                    <th className="py-2 pr-3 font-semibold">Passed</th>
                    <th className="py-2 font-semibold">Pass %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.subject_performance.map((sub) => {
                    const displayClass = getDisplayNameByText(sub.class_name);
                    return (
                    <tr key={`${sub.subject_id}-${sub.class_name}`}>
                      <td className="py-2.5 pr-3 font-medium text-slate-800">
                        {sub.subject_name} <span className="font-mono text-slate-400">({sub.subject_code})</span>
                      </td>
                      <td
                        className="py-2.5 pr-3 text-slate-600"
                        title={displayClass !== sub.class_name ? `Original record: ${sub.class_name}` : undefined}
                      >
                        {displayClass}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums">{sub.colleges_reported}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums">{sub.appeared}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums">{sub.passed}</td>
                      <td className="py-2.5 font-mono tabular-nums font-semibold text-[#15803D]">
                        {sub.pass_percentage.toFixed(1)}%
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">
              No subject-level summaries have been consolidated for this examination yet. Subject bars and pass rates will
              populate automatically once colleges submit consolidated results.
            </p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="pb-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Bell className="h-4 w-4 text-[#0F294A]" />
              District Notifications
            </h3>
            <span className="text-xs text-slate-500 tabular-nums">{report?.notifications.length ?? 0}</span>
          </div>
          {report && report.notifications.length > 0 ? (
            <ul className="divide-y divide-slate-100 mt-2">
              {report.notifications.map((n) => (
                <li key={n.notification_id} className="py-3">
                  <p className="text-xs font-semibold text-slate-800">{n.title}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{n.message}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-xs text-slate-500 leading-relaxed">
              No active notifications. Submission alerts, review logs, and examination status updates will appear here.
            </p>
          )}
        </div>
      </section>

      {/* Rich District Submission Inspection & Review Modal */}
      {detailTargetId ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-4xl max-h-[92vh] bg-white border border-slate-200 rounded-xl flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-slate-900">
                    {detailData
                      ? `${detailData.report.college.college_name} (${detailData.report.college.college_code})`
                      : 'Loading College Submission...'}
                  </h3>
                  {detailData ? (
                    <span
                      className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${workflowBadgeClass(detailData.submission.workflow_status)}`}
                    >
                      {detailData.submission.workflow_status}
                    </span>
                  ) : null}
                </div>
                {detailData ? (
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    Ref: {detailData.submission.college_submission_id} · v{detailData.submission.version_no} · Report Date:{' '}
                    {detailData.submission.report_date}
                    {detailData.submission.is_historical_snapshot ? ' · Preserved Snapshot' : ''}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {detailData ? (
                  <button
                    type="button"
                    onClick={() =>
                      exportCollegeConsolidationPdf(
                        mapConsolidationReportForPdf(detailData.report),
                        detailData.submission.report_date
                      )
                    }
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Download PDF
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={closeSubmissionDetail}
                  aria-label="Close submission inspection"
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-6 text-sm">
              {detailLoading || !detailData ? (
                <p className="text-sm text-slate-500">Loading consolidated subject-wise details and audit trail...</p>
              ) : (
                <>
                  {/* Overall & Year Summary Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
                    <div>
                      <span className="text-slate-500 block">First Year (HSSC-I)</span>
                      <span className="text-base font-semibold font-mono text-slate-900">
                        {detailData.report.overall.first_year_registered_students} std ·{' '}
                        {(detailData.report.year_summaries[0]?.pass_percentage || 0).toFixed(1)}%
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Second Year (HSSC-II)</span>
                      <span className="text-base font-semibold font-mono text-slate-900">
                        {detailData.report.overall.second_year_registered_students} std ·{' '}
                        {(detailData.report.year_summaries[1]?.pass_percentage || 0).toFixed(1)}%
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">College Overall Unique Students</span>
                      <span className="text-base font-semibold font-mono text-[#15803D]">
                        {detailData.report.overall.unique_registered_students} std ·{' '}
                        {detailData.report.overall.pass_percentage.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  {/* Subject-Wise Details (First & Second Year) */}
                  {[
                    { title: 'First Year (HSSC-I) Subject-Wise Details', rows: detailData.report.first_year_subjects },
                    { title: 'Second Year (HSSC-II) Subject-Wise Details', rows: detailData.report.second_year_subjects },
                  ].map((sec) => (
                    <div key={sec.title} className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{sec.title}</h4>
                      {sec.rows.length === 0 ? (
                        <p className="text-xs text-slate-500 border border-slate-200 rounded-lg p-3">
                          No subjects reported in this year level.
                        </p>
                      ) : (
                        <div className="border border-slate-200 rounded-lg overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                              <tr>
                                <th className="py-2 px-3 font-semibold">Class &amp; Subject</th>
                                <th className="py-2 px-3 font-semibold">Teacher</th>
                                <th className="py-2 px-3 font-semibold text-right">Reg / App / Abs</th>
                                <th className="py-2 px-3 font-semibold text-right">Pass / Fail</th>
                                <th className="py-2 px-3 font-semibold text-right">Pass %</th>
                                <th className="py-2 px-3 font-semibold text-right">Student Marks</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {sec.rows.map((r) => {
                                const displayClass = classMergeModel.getDisplayName(r.class_id, r.class_name);
                                return (
                                <tr key={r.subject_summary_id}>
                                  <td className="py-2 px-3">
                                    <span
                                      className="font-semibold text-slate-900"
                                      title={displayClass !== r.class_name ? `Original record: ${r.class_name}` : undefined}
                                    >
                                      {displayClass}
                                    </span> · {r.subject_code}{' '}
                                    {r.subject_name}
                                  </td>
                                  <td className="py-2 px-3 text-slate-600">{r.teacher_name}</td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    {r.total_registered} / {r.appeared} / {r.absent}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    <span className="text-emerald-700">{r.passed}</span> /{' '}
                                    <span className="text-red-700">{r.failed}</span>
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                                    {r.pass_percentage.toFixed(1)}%
                                  </td>
                                  <td className="py-2 px-3 text-right">
                                    {r.teacher_submission_id ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleInspectSubjectMarks(
                                            r.teacher_submission_id!,
                                            `${displayClass} · ${r.subject_name} (${r.teacher_name})`
                                          )
                                        }
                                        className="px-2 py-1 rounded border border-slate-300 text-[11px] font-medium text-[#0F294A] hover:bg-slate-100"
                                      >
                                        View Marks
                                      </button>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Optional Student Marks Drilldown */}
                  {drillTitle ? (
                    <div className="border border-slate-300 rounded-xl p-4 bg-slate-50 space-y-2">
                      <div className="flex items-center justify-between">
                        <h5 className="text-xs font-semibold text-slate-900">Student Marks: {drillTitle}</h5>
                        <button
                          type="button"
                          onClick={() => {
                            setDrillTitle(null);
                            setDrillEntries([]);
                          }}
                          className="text-xs text-slate-500 hover:text-slate-800"
                        >
                          Close Marks
                        </button>
                      </div>
                      {drillLoading ? (
                        <p className="text-xs text-slate-500">Loading student marks...</p>
                      ) : drillEntries.length === 0 ? (
                        <p className="text-xs text-slate-500">No individual student mark rows found.</p>
                      ) : (
                        <div
                          ref={drillTableScrollRef}
                          className={`overflow-auto bg-white border border-slate-200 rounded-lg ${drillEntries.length > 40 ? 'max-h-[340px]' : ''}`}
                        >
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="sticky top-0 z-10 bg-white border-b border-slate-200 text-slate-500">
                              <tr>
                                <th className="py-1.5 px-3">Roll No</th>
                                <th className="py-1.5 px-3">Student</th>
                                <th className="py-1.5 px-3 text-right">Marks</th>
                                <th className="py-1.5 px-3">Status</th>
                              </tr>
                            </thead>
                            <VirtualTableBody
                              items={drillEntries}
                              scrollRef={drillTableScrollRef}
                              colSpan={4}
                              estimateSize={36}
                              virtualizeThreshold={40}
                              className="divide-y divide-slate-100"
                              getRowKey={(en) => en.result_id}
                              renderRow={(en) => (
                                <tr key={en.result_id}>
                                  <td className="py-1.5 px-3 font-mono">{en.roll_no}</td>
                                  <td className="py-1.5 px-3">{en.student_name}</td>
                                  <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                                    {en.is_absent ? 'ABS' : en.marks_obtained ?? '—'} / {en.max_marks}
                                  </td>
                                  <td className="py-1.5 px-3 font-semibold">{en.computed_status}</td>
                                </tr>
                              )}
                            />
                          </table>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Workflow Audit Trail */}
                  {detailData.audit_trail.length > 0 ? (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" />
                        Workflow Audit Trail
                      </h4>
                      <div className="border border-slate-200 rounded-lg overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="py-2 px-3 font-semibold">Date &amp; Time</th>
                              <th className="py-2 px-3 font-semibold">User &amp; Role</th>
                              <th className="py-2 px-3 font-semibold">Action</th>
                              <th className="py-2 px-3 font-semibold">Remarks</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {detailData.audit_trail.slice(0, 12).map((a) => (
                              <tr key={a.audit_id}>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">
                                  {a.date} {a.time}
                                </td>
                                <td className="py-2 px-3">
                                  <span className="font-medium text-slate-900">{a.actor_name}</span>{' '}
                                  <span className="font-mono text-[11px] text-slate-500">({a.user_role})</span>
                                </td>
                                <td className="py-2 px-3 font-mono text-[#0F294A]">{a.action}</td>
                                <td className="py-2 px-3 text-slate-600">{a.remarks || a.summary}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  {/* District Decision Form */}
                  {isDetailLocked ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-2.5 text-xs text-emerald-900">
                      <Lock className="h-4 w-4 text-[#15803D] shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">Accepted &amp; Preserved Historical Submission</p>
                        <p className="mt-0.5">
                          This submission has already been marked DISTRICT_ACCEPTED and cannot be modified. District remarks:{' '}
                          {detailData.submission.district_remarks || 'Accepted.'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleReviewSubmit} className="border-t border-slate-200 pt-4 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">District Decision</label>
                          <select
                            value={reviewDecision}
                            onChange={(e) =>
                              setReviewDecision(e.target.value as 'DISTRICT_ACCEPTED' | 'DISTRICT_RETURNED')
                            }
                            className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          >
                            <option value="DISTRICT_ACCEPTED">Accept Submission (DISTRICT_ACCEPTED)</option>
                            <option value="DISTRICT_RETURNED">Return with Remarks (DISTRICT_RETURNED)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Controller Note on Submission
                          </label>
                          <p className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700">
                            {detailData.submission.controller_note || 'No controller note provided'}
                          </p>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          District Focal Person Remarks{' '}
                          {reviewDecision === 'DISTRICT_RETURNED' ? '(Required)' : '(Optional)'}
                        </label>
                        <textarea
                          rows={2}
                          required={reviewDecision === 'DISTRICT_RETURNED'}
                          minLength={reviewDecision === 'DISTRICT_RETURNED' ? 3 : 0}
                          value={reviewRemarks}
                          onChange={(e) => setReviewRemarks(e.target.value)}
                          placeholder="Official review remarks recorded in District_Reviews and Audit_Logs..."
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={closeSubmissionDetail}
                          className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={reviewSubmitting}
                          className={`min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-60 ${
                            reviewDecision === 'DISTRICT_RETURNED'
                              ? 'bg-red-700 hover:bg-red-800'
                              : 'bg-[#15803D] hover:bg-[#166534]'
                          }`}
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          {reviewSubmitting
                            ? 'Recording Decision...'
                            : reviewDecision === 'DISTRICT_RETURNED'
                              ? 'Return Submission'
                              : 'Accept Submission'}
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {auditTargetCollege ? (
        <ReadinessAuditPanel
          isModal
          examId={selectedExamId || report?.selected_exam_id || undefined}
          examLabel={
            exams.find((e) => e.exam_id === (selectedExamId || report?.selected_exam_id))?.exam_title
          }
          collegeId={auditTargetCollege.college_id}
          collegeName={auditTargetCollege.college_name}
          onClose={() => setAuditTargetCollege(null)}
        />
      ) : null}
    </div>
  );
}
