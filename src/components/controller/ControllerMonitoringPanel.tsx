import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Eye,
  RotateCcw,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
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
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [examStatus, setExamStatus] = useState<string>('ACTIVE');
  const [rows, setRows] = useState<ControllerMonitoringRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TeacherSubmissionStatus>('ALL');

  // Inspect Marks Modal
  const [inspectRow, setInspectRow] = useState<ControllerMonitoringRow | null>(null);
  const [entries, setEntries] = useState<ResultEntryDetailRow[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);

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
      const [examList, mon] = await Promise.all([
        apiClient.listExaminations(),
        apiClient.getControllerMonitoring(examId),
      ]);
      setExams(examList);
      if (mon.exam) {
        setSelectedExamId(mon.exam.exam_id);
        setExamStatus(mon.exam.status);
      }
      setRows(mon.rows);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load result monitoring data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMonitoring();
  }, []);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.teacher_name.toLowerCase().includes(q) ||
        r.teacher_username.toLowerCase().includes(q) ||
        r.subject_name.toLowerCase().includes(q) ||
        r.subject_code.toLowerCase().includes(q) ||
        r.class_name.toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const counts = useMemo(() => {
    return {
      total: rows.length,
      submitted: rows.filter((r) => r.status === 'SUBMITTED').length,
      approved: rows.filter((r) => r.status === 'APPROVED').length,
      returned: rows.filter((r) => r.status === 'RETURNED').length,
      pending: rows.filter((r) => r.status === 'NOT_STARTED' || r.status === 'DRAFT').length,
    };
  }, [rows]);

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
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {feedback}
        </div>
      ) : null}

      {/* Progress KPI Cards */}
      <section className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Assigned Subjects', val: counts.total, cls: 'text-slate-900' },
          { label: 'Pending Review', val: counts.submitted, cls: 'text-sky-700' },
          { label: 'Approved', val: counts.approved, cls: 'text-emerald-700' },
          { label: 'Returned', val: counts.returned, cls: 'text-red-700' },
          { label: 'Draft / Not Started', val: counts.pending, cls: 'text-amber-700' },
        ].map((c) => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">{c.label}</p>
            <p className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${c.cls}`}>{c.val}</p>
          </div>
        ))}
      </section>

      {/* Filters & Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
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
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TeacherSubmissionStatus)}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="SUBMITTED">Submitted (TEACHER_SUBMITTED)</option>
              <option value="APPROVED">Approved (CONTROLLER_APPROVED)</option>
              <option value="RETURNED">Returned (CONTROLLER_RETURNED)</option>
              <option value="DRAFT">Draft (DRAFT)</option>
              <option value="NOT_STARTED">Not Started</option>
            </select>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Showing {filteredRows.length} assignment(s)
          </span>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500 py-4">Loading submission monitoring...</p>
        ) : filteredRows.length === 0 ? (
          <div className="border border-slate-200 rounded-lg p-6 text-center text-sm text-slate-600">
            No teacher subject assignments or submissions found for the selected filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 pr-4">Teacher</th>
                  <th className="py-3 px-4">Class &amp; Subject</th>
                  <th className="py-3 px-4 text-right">Appeared / Total</th>
                  <th className="py-3 px-4 text-right">Passed / Failed</th>
                  <th className="py-3 px-4 text-right">Pass %</th>
                  <th className="py-3 px-4">Workflow Status &amp; Remarks</th>
                  <th className="py-3 pl-4 text-right">Review Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRows.map((r) => (
                  <tr key={r.assignment_id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3 pr-4">
                      <p className="font-medium text-slate-900">{r.teacher_name}</p>
                      <p className="text-xs font-mono text-slate-500">{r.teacher_username}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">
                        <span className="font-mono text-xs text-slate-500 mr-1.5">{r.subject_code}</span>
                        {r.subject_name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {r.class_name} ({r.year_level === 2 ? 'Second Year' : 'First Year'})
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
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Awaiting Teacher</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Inspect Student Marks Modal */}
      {inspectRow ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {inspectRow.subject_name} ({inspectRow.class_name})
                </h3>
                <p className="text-xs text-slate-500">
                  Teacher: {inspectRow.teacher_name} · Pass Rate: {inspectRow.pass_percentage.toFixed(1)}% ({inspectRow.status})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRow(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              {entriesLoading ? (
                <p className="text-sm text-slate-500">Loading student marks...</p>
              ) : entries.length === 0 ? (
                <p className="text-sm text-slate-500">No individual student mark entries found in this submission.</p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                      <th className="py-2 pr-3">Roll No</th>
                      <th className="py-2 px-3">Student Name</th>
                      <th className="py-2 px-3 text-right">Marks</th>
                      <th className="py-2 px-3 text-right">Max / Pass</th>
                      <th className="py-2 px-3">Result</th>
                      <th className="py-2 pl-3">Remark</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((en) => (
                      <tr key={en.result_id}>
                        <td className="py-2 pr-3 font-mono font-medium">{en.roll_no}</td>
                        <td className="py-2 px-3">{en.student_name}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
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
                    ))}
                  </tbody>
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
              Subject: <strong>{remarkAction.row.subject_name}</strong> ({remarkAction.row.class_name}) · Teacher:{' '}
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
