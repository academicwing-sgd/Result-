import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Building2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Search,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { exportFormResponsesExcel, exportFormResponsesPdf } from '../../services/reportExport';
import type {
  FormBuilderCatalogs,
  FormResponsesListResponse,
  FormSubmissionRecord,
} from '../../types/domain';

interface FormResponsesAnalyticsProps {
  formId: string;
  catalogs: FormBuilderCatalogs;
  onBack: () => void;
}

export const FormResponsesAnalytics: React.FC<FormResponsesAnalyticsProps> = ({
  formId,
  catalogs,
  onBack,
}) => {
  const [data, setData] = useState<FormResponsesListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [collegeId, setCollegeId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [activeTab, setActiveTab] = useState<'responses' | 'colleges' | 'questions'>('responses');
  const [inspectSubmission, setInspectSubmission] = useState<FormSubmissionRecord | null>(null);

  const loadData = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.getFormResponses(formId, {
        search: search || undefined,
        college_id: collegeId || undefined,
        status: statusFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      });
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load form analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formId, collegeId, statusFilter, dateFrom, dateTo]);

  if (loading && !data) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading form responses & analytics...
      </div>
    );
  }

  if (errorMsg && !data) {
    return (
      <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-800">
        <p className="flex items-center gap-2 font-semibold">
          <AlertCircle className="h-4 w-4" />
          {errorMsg}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="rounded border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800"
        >
          Back to Forms
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { form, analytics, submissions } = data;
  const isDistrict = form.scope_level === 'DISTRICT';

  const summaryCards = [
    { label: isDistrict ? 'Assigned Colleges' : 'Assigned Staff', value: analytics.total_assigned },
    { label: 'Submitted', value: analytics.total_submitted },
    { label: 'Pending', value: analytics.total_pending },
    { label: 'Completion Rate', value: `${analytics.submission_percentage}%` },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <button
              type="button"
              onClick={onBack}
              className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F294A] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Forms Manager
            </button>
            <h2 className="text-xl font-bold text-slate-900">{form.title} — Responses & Analytics</h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">
              {form.form_id} · {form.scope_level} · {form.status} · v{form.version}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void exportFormResponsesExcel(data, 'xlsx')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#15803D]" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => void exportFormResponsesExcel(data, 'csv')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => void exportFormResponsesPdf(data)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-[#0F294A] px-3.5 text-xs font-semibold text-white hover:bg-[#173B6A]"
            >
              <FileText className="h-4 w-4" />
              Export PDF
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {summaryCards.map((c) => (
            <div key={c.label} className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-xs font-medium text-slate-500">{c.label}</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F294A]">{c.value}</p>
            </div>
          ))}
        </div>

        {/* Filter Bar */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') loadData();
              }}
              placeholder="Search respondent, college, submission ID, or answer..."
              className="min-h-[40px] w-full rounded-md border border-slate-300 pl-9 pr-3 text-sm"
            />
          </div>

          {isDistrict && (
            <select
              value={collegeId}
              onChange={(e) => setCollegeId(e.target.value)}
              className="min-h-[40px] rounded-md border border-slate-300 bg-white px-2.5 text-xs"
            >
              <option value="">All Colleges</option>
              {catalogs.colleges.map((c) => (
                <option key={c.college_id} value={c.college_id}>
                  {c.college_name}
                </option>
              ))}
            </select>
          )}

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[40px] rounded-md border border-slate-300 bg-white px-2.5 text-xs"
          >
            <option value="">All Statuses</option>
            <option value="SUBMITTED">Submitted Only</option>
            <option value="DRAFT">Drafts Only</option>
          </select>

          <div className="flex gap-1.5">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="min-h-[40px] w-1/2 rounded-md border border-slate-300 px-2 text-xs"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-h-[40px] w-1/2 rounded-md border border-slate-300 px-2 text-xs"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'responses', label: `Submissions (${submissions.length})`, icon: Users },
              ...(isDistrict
                ? [{ id: 'colleges', label: `College Coverage (${analytics.college_stats.length})`, icon: Building2 }]
                : []),
              { id: 'questions', label: 'Question Analytics', icon: BarChart3 },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id as typeof activeTab)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-3 text-xs font-semibold ${
                    activeTab === t.id
                      ? 'bg-[#0F294A] text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={loadData}
            className="text-xs font-semibold text-[#0F294A] hover:underline"
          >
            Refresh / Apply Search
          </button>
        </div>
      </div>

      {activeTab === 'responses' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Submission ID</th>
                <th className="px-4 py-3">Respondent</th>
                <th className="px-4 py-3">College</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Submitted At</th>
                <th className="px-4 py-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {submissions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No form responses match the selected filters.
                  </td>
                </tr>
              ) : (
                submissions.map((sub) => (
                  <tr key={sub.form_submission_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-semibold text-[#0F294A]">{sub.form_submission_id}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{sub.submitted_by_name}</p>
                      <p className="font-mono text-[11px] text-slate-500">@{sub.submitted_by_username}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{sub.college_name || form.owner_college_name || 'District'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          sub.status === 'SUBMITTED'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-amber-300 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {sub.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono">v{sub.form_version}</td>
                    <td className="px-4 py-3 font-mono text-slate-600">
                      {sub.submitted_at ? sub.submitted_at.slice(0, 16).replace('T', ' ') : 'Draft'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setInspectSubmission(sub)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded border border-slate-300 bg-white px-2.5 text-xs font-semibold text-[#0F294A] hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'colleges' && isDistrict && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">College Name</th>
                <th className="px-4 py-3">Tehsil</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Submissions</th>
                <th className="px-4 py-3">Last Submitted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {analytics.college_stats.map((col) => (
                <tr key={col.college_id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono font-semibold">{col.college_code}</td>
                  <td className="px-4 py-3 font-medium text-slate-900">{col.college_name}</td>
                  <td className="px-4 py-3 text-slate-600">{col.tehsil}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        col.status === 'SUBMITTED'
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : col.status === 'DRAFT'
                          ? 'border-amber-300 bg-amber-50 text-amber-800'
                          : 'border-slate-300 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {col.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono">{col.submitted_count}</td>
                  <td className="px-4 py-3 font-mono text-slate-500">
                    {col.last_submitted_at ? col.last_submitted_at.slice(0, 16).replace('T', ' ') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'questions' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {analytics.question_summaries.map((qs) => (
            <div key={qs.field_id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">{qs.label}</h4>
                  <p className="font-mono text-[11px] text-slate-500">{qs.field_type}</p>
                </div>
                <span className="font-mono text-xs font-semibold text-[#0F294A]">
                  {qs.response_count} responses
                </span>
              </div>

              {qs.option_counts && (
                <div className="space-y-2">
                  {qs.option_counts.map((oc) => (
                    <div key={oc.option} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-700">{oc.option}</span>
                        <span className="font-mono text-slate-600">
                          {oc.count} ({oc.percentage}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded bg-slate-100">
                        <div
                          className="h-full bg-[#0F294A]"
                          style={{ width: `${Math.min(100, oc.percentage)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {qs.numeric_stats && (
                <div className="grid grid-cols-3 gap-2 rounded bg-slate-50 p-3 text-center font-mono text-xs">
                  <div>
                    <p className="text-slate-500">Min</p>
                    <p className="font-bold text-slate-900">{qs.numeric_stats.min}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Average</p>
                    <p className="font-bold text-[#0F294A]">{qs.numeric_stats.avg}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Max</p>
                    <p className="font-bold text-slate-900">{qs.numeric_stats.max}</p>
                  </div>
                </div>
              )}

              {qs.sample_values && qs.sample_values.length > 0 && (
                <ul className="space-y-1 text-xs text-slate-700 divide-y divide-slate-100">
                  {qs.sample_values.map((val, i) => (
                    <li key={i} className="pt-1 truncate">
                      {val}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Individual Submission Detail Modal */}
      {inspectSubmission && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-[#0F294A]">
                  Submission Detail: {inspectSubmission.form_submission_id}
                </h3>
                <p className="text-xs text-slate-500">
                  {inspectSubmission.submitted_by_name} · {inspectSubmission.college_name || form.owner_college_name || 'District'} · v{inspectSubmission.form_version}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectSubmission(null)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="divide-y divide-slate-200 p-5">
              {(inspectSubmission.schema_snapshot?.fields || form.fields)
                .filter((f) => f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING')
                .map((f) => {
                  const ans = inspectSubmission.answers[f.field_key];
                  return (
                    <div key={f.field_id} className="py-3 first:pt-0 last:pb-0">
                      <p className="text-xs font-semibold text-slate-500">{f.label}</p>
                      {ans?.drive_file_id ? (
                        <button
                          type="button"
                          onClick={() =>
                            apiClient.downloadFormFileBlob(
                              String(ans.drive_file_id),
                              String(ans.drive_file_name || 'attachment')
                            )
                          }
                          className="mt-1 inline-flex items-center gap-1.5 rounded border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-slate-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download {ans.drive_file_name || 'Attachment'}
                        </button>
                      ) : (
                        <p className="mt-1 whitespace-pre-line text-sm text-slate-900">
                          {ans?.value_text || <span className="italic text-slate-400">No response</span>}
                        </p>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
