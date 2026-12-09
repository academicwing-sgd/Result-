import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Clock,
  Edit3,
  FileText,
  Lock,
  Plus,
  Send,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
  AuthUser,
  FormBuilderCatalogs,
  FormSubmissionRecord,
  FormTemplateRecord,
} from '../../types/domain';

const DynamicFormBuilder = lazy(() =>
  import('./DynamicFormBuilder').then((m) => ({ default: m.DynamicFormBuilder }))
);
const DynamicFormRunner = lazy(() =>
  import('./DynamicFormRunner').then((m) => ({ default: m.DynamicFormRunner }))
);
const FormResponsesAnalytics = lazy(() =>
  import('./FormResponsesAnalytics').then((m) => ({ default: m.FormResponsesAnalytics }))
);

function SubViewSkeleton() {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 animate-pulse">
      Loading form workspace...
    </div>
  );
}

interface DynamicFormsPanelProps {
  currentUser: AuthUser;
}

type ActiveSubView =
  | { view: 'list' }
  | { view: 'builder'; form: FormTemplateRecord | null }
  | {
      view: 'runner';
      form: FormTemplateRecord;
      mySubmissions: FormSubmissionRecord[];
      activeDraft: FormSubmissionRecord | null;
      catalogs: FormBuilderCatalogs;
    }
  | { view: 'responses'; formId: string };

export const DynamicFormsPanel: React.FC<DynamicFormsPanelProps> = ({ currentUser }) => {
  const canCreateForms = ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'].includes(
    currentUser.role
  );

  const [managedForms, setManagedForms] = useState<FormTemplateRecord[]>([]);
  const [assignedForms, setAssignedForms] = useState<FormTemplateRecord[]>([]);
  const [catalogs, setCatalogs] = useState<FormBuilderCatalogs>({
    colleges: [],
    teachers: [],
    subjects: [],
    classes: [],
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [subView, setSubView] = useState<ActiveSubView>({ view: 'list' });
  const [tab, setTab] = useState<'assigned' | 'manage'>(
    currentUser.role === 'TEACHER' ? 'assigned' : canCreateForms ? 'manage' : 'assigned'
  );

  const loadAll = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [listRes, catRes] = await Promise.all([apiClient.listForms(), apiClient.getFormCatalogs()]);
      setManagedForms(listRes.managed_forms);
      setAssignedForms(listRes.assigned_forms);
      setCatalogs(catRes);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load dynamic forms.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [currentUser.user_id]);

  const openRunner = async (formId: string) => {
    setErrorMsg(null);
    try {
      const detail = await apiClient.getFormDetail(formId);
      setSubView({
        view: 'runner',
        form: detail.form,
        mySubmissions: detail.my_submissions,
        activeDraft: detail.active_draft,
        catalogs: detail.catalogs,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open form.');
    }
  };

  const quickStatusChange = async (form: FormTemplateRecord, status: 'PUBLISHED' | 'CLOSED' | 'DRAFT') => {
    setErrorMsg(null);
    try {
      await apiClient.setFormStatus(form.form_id, status);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update form status.');
    }
  };

  if (subView.view === 'builder') {
    return (
      <Suspense fallback={<SubViewSkeleton />}>
        <DynamicFormBuilder
          currentUser={currentUser}
          catalogs={catalogs}
          initialForm={subView.form}
          onBack={() => {
            setSubView({ view: 'list' });
            loadAll();
          }}
          onSaved={() => {
            loadAll();
          }}
        />
      </Suspense>
    );
  }

  if (subView.view === 'runner') {
    return (
      <Suspense fallback={<SubViewSkeleton />}>
        <DynamicFormRunner
          form={subView.form}
          catalogs={subView.catalogs}
          initialSubmission={subView.activeDraft || subView.mySubmissions[0] || null}
          mySubmissions={subView.mySubmissions}
          onBack={() => {
            setSubView({ view: 'list' });
            loadAll();
          }}
          onSubmitted={() => {
            loadAll();
          }}
        />
      </Suspense>
    );
  }

  if (subView.view === 'responses') {
    return (
      <Suspense fallback={<SubViewSkeleton />}>
        <FormResponsesAnalytics
          formId={subView.formId}
          catalogs={catalogs}
          onBack={() => {
            setSubView({ view: 'list' });
            loadAll();
          }}
        />
      </Suspense>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-[#0F294A]">Dynamic Forms & Data Collection</h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {currentUser.role === 'TEACHER'
                ? 'Complete and submit forms assigned by your College Controller.'
                : currentUser.role === 'COLLEGE_CONTROLLER'
                ? 'Respond to District forms and build no-code data collection forms for your college teachers.'
                : 'Build no-code district-wide forms, assign colleges, track completion, and export consolidated reports.'}
            </p>
          </div>
          {canCreateForms && (
            <button
              type="button"
              onClick={() => setSubView({ view: 'builder', form: null })}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-[#0F294A] px-4 text-sm font-semibold text-white hover:bg-[#173B6A]"
            >
              <Plus className="h-4 w-4" />
              Create New Form
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-3">
          {canCreateForms && (
            <button
              type="button"
              onClick={() => setTab('manage')}
              className={`min-h-[40px] rounded-md px-3.5 text-xs font-semibold ${
                tab === 'manage'
                  ? 'bg-[#0F294A] text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Forms I Manage ({managedForms.length})
            </button>
          )}
          {(currentUser.role === 'COLLEGE_CONTROLLER' || currentUser.role === 'TEACHER') && (
            <button
              type="button"
              onClick={() => setTab('assigned')}
              className={`min-h-[40px] rounded-md px-3.5 text-xs font-semibold ${
                tab === 'assigned'
                  ? 'bg-[#0F294A] text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Assigned To Me ({assignedForms.length})
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading dynamic forms...
        </div>
      ) : tab === 'manage' && canCreateForms ? (
        managedForms.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
            <FileText className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 text-sm font-semibold text-slate-700">No forms created yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Click &ldquo;Create New Form&rdquo; to design a drag-and-drop form without writing any code.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {managedForms.map((f) => (
              <div key={f.form_id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">{f.title}</h3>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        f.status === 'PUBLISHED'
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : f.status === 'CLOSED'
                          ? 'border-red-300 bg-red-50 text-red-800'
                          : 'border-slate-300 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {f.status} · v{f.version}
                    </span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                      {f.scope_level}
                    </span>
                  </div>
                  {f.description && <p className="text-xs text-slate-600">{f.description}</p>}
                  <p className="font-mono text-[11px] text-slate-500">
                    {f.fields.length} fields · Responses: {f.total_submitted ?? 0}/{f.total_assigned ?? 0} (
                    {f.submission_percentage ?? 0}%)
                    {f.deadline_at ? ` · Due ${f.deadline_at.slice(0, 16).replace('T', ' ')}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSubView({ view: 'responses', formId: f.form_id })}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0F294A] hover:bg-slate-50"
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                    Responses
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubView({ view: 'builder', form: f })}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  {f.status !== 'PUBLISHED' ? (
                    <button
                      type="button"
                      onClick={() => quickStatusChange(f, 'PUBLISHED')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded bg-[#15803D] px-3 text-xs font-semibold text-white hover:bg-[#166534]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Publish
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => quickStatusChange(f, 'CLOSED')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-800 hover:bg-red-100"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Close
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : assignedForms.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
          <FileText className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm font-semibold text-slate-700">No forms currently assigned to you</p>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {assignedForms.map((f) => {
            const sub = f.my_latest_submission;
            return (
              <div key={f.form_id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">{f.title}</h3>
                    {f.is_mandatory && (
                      <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                        Mandatory
                      </span>
                    )}
                    {f.status === 'CLOSED' && (
                      <span className="rounded border border-red-300 bg-red-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-red-800">
                        CLOSED
                      </span>
                    )}
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        sub?.status === 'SUBMITTED'
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : sub?.status === 'DRAFT'
                          ? 'border-amber-300 bg-amber-50 text-amber-800'
                          : 'border-slate-300 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {sub ? `${sub.status} (v${sub.form_version})` : 'PENDING'}
                    </span>
                  </div>
                  {f.description && <p className="text-xs text-slate-600">{f.description}</p>}
                  <p className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500">
                    <span>{f.scope_level === 'DISTRICT' ? 'District Sargodha Form' : `College Form · ${f.owner_college_name || ''}`}</span>
                    {f.deadline_at && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        Due {f.deadline_at.slice(0, 16).replace('T', ' ')}
                      </span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openRunner(f.form_id)}
                  className="min-h-[42px] rounded-md bg-[#0F294A] px-4 text-xs font-semibold text-white hover:bg-[#173B6A] shrink-0"
                >
                  {f.status === 'CLOSED'
                    ? 'View Historical Response'
                    : sub?.status === 'SUBMITTED'
                    ? f.allow_edit_before_deadline || f.allow_multiple_submissions
                      ? 'View / Update Response'
                      : 'View Submitted Response'
                    : sub?.status === 'DRAFT'
                    ? 'Continue Draft'
                    : 'Fill & Submit Form'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
