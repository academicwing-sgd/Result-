import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  CornerDownLeft,
  Download,
  FileSpreadsheet,
  Landmark,
  Loader2,
  Settings,
} from 'lucide-react';
import type { UserRole } from '../../types/domain';
import {
  CONTROLLER_FAQS,
  CONTROLLER_GUIDE_STEPS,
  exportPortalUserManualPdf,
  TEACHER_GUIDE_STEPS,
  type ManualAudience,
} from '../../services/userManualPdf';

interface WorkflowActionLink {
  label: string;
  navId: string;
  roles: UserRole[];
}

interface WorkflowStage {
  id: string;
  stepNumber: string;
  title: string;
  ownerLabel: string;
  ownerRoles: UserRole[];
  summary: string;
  checklist: string[];
  handoffNote: string;
  accentText: string;
  accentBorder: string;
  accentBg: string;
  activeRing: string;
  icon: 'setup' | 'entry' | 'review' | 'district';
  links: WorkflowActionLink[];
}

const WORKFLOW_STAGES: WorkflowStage[] = [
  {
    id: 'college-setup',
    stepNumber: '01',
    title: 'College Setup',
    ownerLabel: 'College Controller',
    ownerRoles: ['COLLEGE_CONTROLLER'],
    summary: 'Prepare student rosters, faculty accounts, subjects, and class assignments before marks entry begins.',
    checklist: [
      'Upload your college official logo and Controller/Principal signatures under College Profile (optional).',
      'Register teachers and ensure their accounts are active.',
      'Add any missing subjects and assign each Teacher to a Class + Subject.',
      'Import or enroll active students for every class, then download roll number slips.',
    ],
    handoffNote: 'Unlocks assigned mark sheets for teachers once the District examination is active for the same Class + Subject.',
    accentText: 'text-[#0F294A]',
    accentBorder: 'border-[#0F294A]',
    accentBg: 'bg-[#0F294A]/5',
    activeRing: 'ring-2 ring-[#0F294A]/20',
    icon: 'setup',
    links: [
      { label: 'Teachers & Assignments', navId: 'controller-teachers', roles: ['COLLEGE_CONTROLLER'] },
      { label: 'Subjects & Assignments', navId: 'controller-subjects', roles: ['COLLEGE_CONTROLLER'] },
      { label: 'Students & Import', navId: 'students', roles: ['COLLEGE_CONTROLLER'] },
    ],
  },
  {
    id: 'teacher-entry',
    stepNumber: '02',
    title: 'Award Entry',
    ownerLabel: 'Teacher',
    ownerRoles: ['TEACHER'],
    summary: 'Enter student marks or Pass/Fail statuses for assigned subjects, save drafts, and submit finalized sheets.',
    checklist: [
      'Open Marks Entry and select the assigned Class + Subject sheet.',
      'Enter marks directly, paste in bulk, or upload the Excel template (mark absentees as needed).',
      'Save Draft while editing, download the Award List PDF, and click Submit when complete.',
    ],
    handoffNote: 'Locks the sheet and forwards it to the College Controller for verification and review.',
    accentText: 'text-sky-800',
    accentBorder: 'border-sky-700',
    accentBg: 'bg-sky-50/70',
    activeRing: 'ring-2 ring-sky-700/20',
    icon: 'entry',
    links: [
      { label: 'Marks Entry', navId: 'results', roles: ['TEACHER'] },
      { label: 'Submission History', navId: 'teacher-history', roles: ['TEACHER'] },
    ],
  },
  {
    id: 'college-review',
    stepNumber: '03',
    title: 'Verification & Consolidation',
    ownerLabel: 'College Controller',
    ownerRoles: ['COLLEGE_CONTROLLER'],
    summary: 'Inspect teacher submissions, approve accurate sheets or return with remarks, and submit one college package.',
    checklist: [
      'Monitor submission progress and verify award lists inside Result Monitoring.',
      'Approve verified sheets, or return sheets with remarks for teacher correction.',
      'Open Consolidation & Submit to bundle approved sheets and forward the college result.',
    ],
    handoffNote: 'Forwards the consolidated college submission to the District Focal Person for final acceptance.',
    accentText: 'text-amber-800',
    accentBorder: 'border-amber-700',
    accentBg: 'bg-amber-50/70',
    activeRing: 'ring-2 ring-amber-700/20',
    icon: 'review',
    links: [
      { label: 'Result Monitoring', navId: 'controller-monitoring', roles: ['COLLEGE_CONTROLLER'] },
      { label: 'Consolidation & Submit', navId: 'controller-consolidation', roles: ['COLLEGE_CONTROLLER'] },
    ],
  },
  {
    id: 'district-consolidation',
    stepNumber: '04',
    title: 'District Consolidation',
    ownerLabel: 'District Focal Person',
    ownerRoles: ['DISTRICT_FOCAL_PERSON', 'SYSTEM_ADMIN'],
    summary: 'Activate examinations, review consolidated college submissions, and publish official district-wide results.',
    checklist: [
      'Create or edit the examination and set status to ACTIVE with required Classes + Subjects enabled.',
      'Review college packages inside District Analytics; accept final results or return with remarks.',
      'Generate district rankings, gazettes, and printable PDF or Excel summary reports.',
    ],
    handoffNote: 'Completes the examination cycle with locked, audit-ready district records.',
    accentText: 'text-[#15803D]',
    accentBorder: 'border-[#15803D]',
    accentBg: 'bg-emerald-50/70',
    activeRing: 'ring-2 ring-[#15803D]/20',
    icon: 'district',
    links: [
      { label: 'Examinations', navId: 'examinations', roles: ['DISTRICT_FOCAL_PERSON', 'SYSTEM_ADMIN'] },
      { label: 'District Analytics', navId: 'district-reports', roles: ['DISTRICT_FOCAL_PERSON', 'SYSTEM_ADMIN'] },
      { label: 'Reports & Analytics', navId: 'reports', roles: ['DISTRICT_FOCAL_PERSON', 'SYSTEM_ADMIN'] },
    ],
  },
];

const STORAGE_KEY = 'hed_sgd_workflow_collapsed_v1';

function StageIcon({ kind, className }: { kind: WorkflowStage['icon']; className?: string }) {
  switch (kind) {
    case 'setup':
      return <Settings className={className} aria-hidden="true" />;
    case 'entry':
      return <FileSpreadsheet className={className} aria-hidden="true" />;
    case 'review':
      return <ClipboardCheck className={className} aria-hidden="true" />;
    case 'district':
      return <Landmark className={className} aria-hidden="true" />;
  }
}

interface ExamWorkflowFlowchartProps {
  userRole: UserRole;
  onNavigate: (navId: string) => void;
}

export function ExamWorkflowFlowchart({ userRole, onNavigate }: ExamWorkflowFlowchartProps) {
  const defaultStageId = useMemo(() => {
    if (userRole === 'TEACHER') return 'teacher-entry';
    if (userRole === 'COLLEGE_CONTROLLER') return 'college-setup';
    return 'district-consolidation';
  }, [userRole]);

  const [selectedStageId, setSelectedStageId] = useState<string>(defaultStageId);
  const [viewMode, setViewMode] = useState<'flowchart' | 'guide'>('flowchart');
  const [guideAudience, setGuideAudience] = useState<'CONTROLLER' | 'TEACHER'>(
    userRole === 'TEACHER' ? 'TEACHER' : 'CONTROLLER'
  );
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const selectedStage =
    WORKFLOW_STAGES.find((stage) => stage.id === selectedStageId) || WORKFLOW_STAGES[0];

  const availableLinks = selectedStage.links.filter((link) => link.roles.includes(userRole));

  const pdfAudience: ManualAudience =
    userRole === 'TEACHER'
      ? 'TEACHER'
      : userRole === 'COLLEGE_CONTROLLER'
        ? 'CONTROLLER'
        : 'BOTH';

  const handleDownloadGuidePdf = async () => {
    setDownloadingPdf(true);
    try {
      await exportPortalUserManualPdf(pdfAudience);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const activeGuideSteps =
    guideAudience === 'TEACHER' ? TEACHER_GUIDE_STEPS : CONTROLLER_GUIDE_STEPS;

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage write errors in restricted browsing contexts.
      }
      return next;
    });
  };

  return (
    <section
      aria-label="Examination lifecycle workflow"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-medium text-slate-700">Examination Lifecycle</span>
            <span aria-hidden="true">·</span>
            <span>College to Teacher to District Focal Person</span>
          </div>
          <h2 className="mt-1 text-base sm:text-lg font-semibold text-slate-900 tracking-tight">
            Portal Workflow Guide
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => void handleDownloadGuidePdf()}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A] transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {downloadingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {userRole === 'TEACHER'
                ? 'Teacher Guide PDF'
                : userRole === 'COLLEGE_CONTROLLER'
                  ? 'Controller Guide PDF'
                  : 'Guide Manual PDF'}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleCollapsed}
            aria-expanded={!collapsed}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A] transition-colors whitespace-nowrap"
          >
            {collapsed ? (
              <>
                <span>Show Flowchart</span>
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </>
            ) : (
              <>
                <span>Hide Flowchart</span>
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div className="mt-4 space-y-4">
          {/* Compact Mode Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
            <div className="inline-flex items-center gap-4 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setViewMode('flowchart')}
                className={`pb-1 -mb-[11px] border-b-2 transition-colors ${
                  viewMode === 'flowchart'
                    ? 'border-[#0F294A] text-[#0F294A]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Workflow Flowchart
              </button>
              <button
                type="button"
                onClick={() => setViewMode('guide')}
                className={`pb-1 -mb-[11px] border-b-2 inline-flex items-center gap-1.5 transition-colors ${
                  viewMode === 'guide'
                    ? 'border-[#0F294A] text-[#0F294A]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Step-by-Step Guide</span>
              </button>
            </div>

            {viewMode === 'guide' && userRole !== 'TEACHER' && userRole !== 'COLLEGE_CONTROLLER' ? (
              <div className="inline-flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setGuideAudience('CONTROLLER')}
                  className={`px-2.5 py-1 rounded border transition-colors ${
                    guideAudience === 'CONTROLLER'
                      ? 'border-[#0F294A] bg-[#0F294A] text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Controller
                </button>
                <button
                  type="button"
                  onClick={() => setGuideAudience('TEACHER')}
                  className={`px-2.5 py-1 rounded border transition-colors ${
                    guideAudience === 'TEACHER'
                      ? 'border-[#0F294A] bg-[#0F294A] text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Teacher
                </button>
              </div>
            ) : null}
          </div>

          {viewMode === 'flowchart' ? (
            <>
          {/* Desktop / Tablet Connected Horizontal Flowchart */}
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_28px_1fr_28px_1fr_28px_1fr] items-stretch gap-2 lg:gap-0">
            {WORKFLOW_STAGES.map((stage, idx) => {
              const isSelected = stage.id === selectedStage.id;
              const isUserRoleStage = stage.ownerRoles.includes(userRole);

              return (
                <div key={stage.id} className="contents">
                  <button
                    type="button"
                    onClick={() => setSelectedStageId(stage.id)}
                    aria-pressed={isSelected}
                    className={`group flex flex-col justify-between text-left rounded-lg border p-4 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A] min-h-[124px] ${
                      isSelected
                        ? `${stage.accentBorder} ${stage.accentBg} ${stage.activeRing}`
                        : 'border-slate-200 bg-slate-50/40 hover:bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`font-mono text-xs font-semibold tabular-nums ${stage.accentText}`}>
                          {stage.stepNumber}
                        </span>
                        <StageIcon
                          kind={stage.icon}
                          className={`h-4 w-4 shrink-0 ${isSelected ? stage.accentText : 'text-slate-500 group-hover:text-slate-700'}`}
                        />
                      </div>

                      <div>
                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          {stage.title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600">
                          {stage.ownerLabel}
                          {isUserRoleStage ? (
                            <>
                              <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                              <span className={`font-medium ${stage.accentText}`}>Your role</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                    </div>

                    <p className="mt-3 text-xs text-slate-500 line-clamp-2 leading-relaxed">
                      {stage.summary}
                    </p>
                  </button>

                  {/* Connector arrow between stages */}
                  {idx < WORKFLOW_STAGES.length - 1 ? (
                    <div
                      className="flex items-center justify-center py-0.5 lg:py-0"
                      aria-hidden="true"
                    >
                      <svg
                        viewBox="0 0 28 24"
                        className="hidden lg:block h-6 w-7 text-slate-400"
                        fill="none"
                      >
                        <line x1="2" y1="12" x2="21" y2="12" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
                        <polyline points="16,7 22,12 16,17" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <svg
                        viewBox="0 0 24 20"
                        className="block lg:hidden h-5 w-6 text-slate-400"
                        fill="none"
                      >
                        <line x1="12" y1="2" x2="12" y2="15" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
                        <polyline points="7,11 12,16 17,11" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Feedback / Return Loops SVG Track (Desktop & Mobile Summary) */}
          <div
            className="hidden lg:grid grid-cols-[1fr_28px_1fr_28px_1fr_28px_1fr] items-center -mt-1"
            aria-label="Revision return loops"
          >
            <div className="flex items-center justify-center px-2">
              <span className="text-[11px] text-slate-500">
                Requires active District exam
              </span>
            </div>
            <div />
            {/* Loop 1: Verification -> Award Entry */}
            <div className="col-span-3 flex flex-col items-center">
              <div className="w-[72%] flex items-center gap-1.5 text-slate-500">
                <span className="inline-flex items-center text-amber-700 shrink-0" aria-hidden="true">
                  <CornerDownLeft className="h-3.5 w-3.5" />
                </span>
                <div className="flex-1 border-b border-dashed border-amber-400" />
                <span className="text-[11px] text-amber-800 whitespace-nowrap">
                  Returned with remarks for marks correction
                </span>
                <div className="flex-1 border-b border-dashed border-amber-400" />
              </div>
            </div>
            <div />
            {/* Loop 2 hint under District */}
            <div className="flex items-center justify-center px-1">
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 whitespace-nowrap">
                <CornerDownLeft className="h-3 w-3 text-slate-400" aria-hidden="true" />
                Can return to College
              </span>
            </div>
          </div>

          {/* Mobile compact note for return loops */}
          <p className="lg:hidden flex items-start gap-1.5 text-xs text-slate-500">
            <CornerDownLeft className="h-3.5 w-3.5 text-amber-700 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Returned sheets move back one step with remarks: Controller to Teacher for mark corrections, or District to College for package updates.
            </span>
          </p>

          {/* Selected Stage Detail Strip (separated by hairline divider, no nested card box) */}
          <div className="border-t border-slate-200 pt-4">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
              <div className="min-w-0 max-w-3xl space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className={`font-mono font-semibold tabular-nums ${selectedStage.accentText}`}>
                    Step {selectedStage.stepNumber}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-slate-900">{selectedStage.title}</span>
                  <span aria-hidden="true">·</span>
                  <span>Handled by {selectedStage.ownerLabel}</span>
                </div>

                <ol className="space-y-1.5 text-sm text-slate-700">
                  {selectedStage.checklist.map((item, index) => (
                    <li key={item} className="flex items-start gap-2.5 leading-relaxed">
                      <span className="font-mono text-xs text-slate-400 tabular-nums mt-0.5 shrink-0">
                        {index + 1}.
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ol>

                <p className="text-xs text-slate-500 leading-relaxed">
                  Next step: {selectedStage.handoffNote}
                </p>
              </div>

              {availableLinks.length > 0 ? (
                <div className="flex flex-wrap lg:flex-col items-stretch gap-2 shrink-0 lg:min-w-[210px]">
                  {availableLinks.map((link, i) => (
                    <button
                      key={link.navId}
                      type="button"
                      onClick={() => onNavigate(link.navId)}
                      className={`min-h-[40px] inline-flex items-center justify-between gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A] ${
                        i === 0
                          ? 'bg-[#0F294A] text-white hover:bg-[#1a3d6b]'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span>{link.label}</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 lg:max-w-[220px] lg:text-right shrink-0">
                  Performed by the <span className="font-medium text-slate-700">{selectedStage.ownerLabel}</span> account.
                </p>
              )}
            </div>
          </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {activeGuideSteps.map((step) => (
                  <article
                    key={step.number}
                    className="rounded-lg border border-slate-200 bg-slate-50/40 p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center justify-center h-6 w-7 rounded bg-[#0F294A] text-white font-mono text-[11px] font-semibold shrink-0">
                          {step.number}
                        </span>
                        <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                          {step.title}
                        </h3>
                      </div>
                    </div>
                    <p className="text-[11px] font-mono text-slate-500">{step.menuPath}</p>
                    <p className="text-xs text-slate-600 leading-relaxed">{step.summary}</p>
                    <ul className="space-y-1 text-xs text-slate-700 leading-relaxed">
                      {step.actions.map((act) => (
                        <li key={act} className="flex items-start gap-2">
                          <span className="text-[#15803D] font-bold shrink-0">•</span>
                          <span>{act}</span>
                        </li>
                      ))}
                    </ul>
                    {step.tip ? (
                      <p className="rounded border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] text-emerald-900">
                        <span className="font-semibold">Tip:</span> {step.tip}
                      </p>
                    ) : null}
                  </article>
                ))}
              </div>

              {guideAudience === 'CONTROLLER' ? (
                <div className="border-t border-slate-200 pt-3">
                  <h3 className="text-xs font-semibold text-slate-900 mb-2">
                    Quick Troubleshooting
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {CONTROLLER_FAQS.map((faq) => (
                      <div
                        key={faq.question}
                        className="rounded-lg border border-slate-200 bg-white p-3"
                      >
                        <p className="text-xs font-semibold text-[#0F294A]">{faq.question}</p>
                        <p className="mt-1 text-xs text-slate-600 leading-relaxed">{faq.answer}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
