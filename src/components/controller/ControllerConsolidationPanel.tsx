import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  Printer,
  Search,
  Send,
  ShieldCheck,
  Trophy,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { apiClient } from '../../services/apiClient';
import type { CollegeBrandingAssets } from '../../types/domain';
import { readCachedCollegeBranding } from '../../utils/brandingImages';
import {
  buildClassMergeModel,
  formatClassNameForPdf,
  getClassMergeScopeForUser,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  saveCollegeClassMergePrefs,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import { VirtualTableBody } from '../common/VirtualTable';
import {
  buildCollegeConsolidationPdfBlobUrl,
  exportCollegeConsolidationExcel,
  exportCollegeConsolidationPdf,
  exportCollegeGazettePdf,
  exportStudentDmcsPdf,
  getDmcResultLabel,
  groupStudentDmcCards,
  preloadPdfDeps,
  type CollegeConsolidationPdfOptions,
  type StudentDmcCard,
} from '../../services/reportExport';
import {
  buildMeritRankings,
  exportMeritListExcel,
  exportPositionCertificatesPdf,
} from '../../services/certificateHallExport';
import type {
  ClassRecord,
  CollegeConsolidationReport,
  CollegeSubmissionRecord,
  ConsolidationSubjectRow,
  ExaminationRecord,
} from '../../types/domain';
import { ReadinessAuditPanel } from './ReadinessAuditPanel';
import type { ReadinessAuditResult } from '../../utils/readinessAudit';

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
    case 'DRAFT':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function SubjectBreakdownTable({
  title,
  accentClass,
  rows,
  uniqueStudents,
  getClassDisplayName,
}: {
  title: string;
  accentClass: string;
  rows: ConsolidationSubjectRow[];
  uniqueStudents: number;
  getClassDisplayName: (classId: string, fallback: string) => string;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-200">
        <div>
          <h3 className={`text-sm font-semibold ${accentClass}`}>{title}</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Unique Registered Students in this Year:{' '}
            <span className="font-mono font-semibold text-slate-900 tabular-nums">{uniqueStudents}</span>
          </p>
        </div>
        <span className="text-xs text-slate-500 font-mono tabular-nums">{rows.length} approved subject(s)</span>
      </div>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">
          No eligible approved subject results recorded in this year level yet. Approve teacher submissions in Result Monitoring to compile automatically.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-2.5 pr-4">Class</th>
                <th className="py-2.5 px-3">Subject</th>
                <th className="py-2.5 px-3">Teacher</th>
                <th className="py-2.5 px-3">Teacher Status</th>
                <th className="py-2.5 px-3 text-right">Registered</th>
                <th className="py-2.5 px-3 text-right">Appeared</th>
                <th className="py-2.5 px-3 text-right">Absent</th>
                <th className="py-2.5 px-3 text-right">Passed</th>
                <th className="py-2.5 px-3 text-right">Failed</th>
                <th className="py-2.5 pl-3 text-right">Pass %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const tStatus = r.teacher_submission_status || 'CONTROLLER_APPROVED';
                const displayClass = getClassDisplayName(r.class_id, r.class_name);
                return (
                  <tr key={r.subject_summary_id} className="hover:bg-slate-50/70">
                    <td
                      className="py-2.5 pr-4 font-medium text-slate-900"
                      title={displayClass !== r.class_name ? `Original record: ${r.class_name}` : undefined}
                    >
                      {displayClass}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-mono text-xs text-slate-500 mr-1.5">{r.subject_code}</span>
                      <span className="text-slate-900">{r.subject_name}</span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{r.teacher_name}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${workflowBadgeClass(tStatus)}`}
                      >
                        {tStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{r.total_registered}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{r.appeared}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{r.absent}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {r.passed}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">{r.failed}</td>
                    <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {r.pass_percentage.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

type SubmissionStep = 1 | 2 | 3 | 4;

export function ControllerConsolidationPanel({ onNavigate }: { onNavigate?: (navId: string) => void } = {}) {
  const { user } = useAuth();
  const mergeScope = getClassMergeScopeForUser(user);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [report, setReport] = useState<CollegeConsolidationReport | null>(null);
  const [reportDate, setReportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [controllerNote, setControllerNote] = useState('');
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(mergeScope)
  );

  // 4-step District Submission Modal state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<SubmissionStep>(1);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [confirmedDeclaration, setConfirmedDeclaration] = useState(false);
  const [submittedReceipt, setSubmittedReceipt] = useState<CollegeSubmissionRecord | null>(null);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Printable Student DMC Modal state
  const [dmcModalOpen, setDmcModalOpen] = useState(false);
  const [dmcLoading, setDmcLoading] = useState(false);
  const [dmcCards, setDmcCards] = useState<StudentDmcCard[]>([]);
  const [dmcClassFilter, setDmcClassFilter] = useState('');
  const [dmcSearch, setDmcSearch] = useState('');
  const [dmcExporting, setDmcExporting] = useState(false);
  const dmcTableScrollRef = useRef<HTMLDivElement | null>(null);

  // Pre-Consolidation Readiness Audit state
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [latestAudit, setLatestAudit] = useState<ReadinessAuditResult | null>(null);

  // Distinct student-level cards for the 7-column Part-I / Part-II submission summary table
  const [summaryCards, setSummaryCards] = useState<StudentDmcCard[]>([]);
  const [manualCounts, setManualCounts] = useState<{
    p1StruckOff: number;
    p1Fined: number;
    p2StruckOff: number;
    p2Fined: number;
  }>({ p1StruckOff: 0, p1Fined: 0, p2StruckOff: 0, p2Fined: 0 });

  const manualCountsStorageKey =
    report?.exam?.exam_id && report?.college?.college_id
      ? `hed_consol_7col_${report.exam.exam_id}_${report.college.college_id}`
      : '';

  useEffect(() => {
    if (!manualCountsStorageKey) return;
    try {
      const raw = window.localStorage.getItem(manualCountsStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<typeof manualCounts>;
        setManualCounts({
          p1StruckOff: Math.max(0, Number(parsed.p1StruckOff) || 0),
          p1Fined: Math.max(0, Number(parsed.p1Fined) || 0),
          p2StruckOff: Math.max(0, Number(parsed.p2StruckOff) || 0),
          p2Fined: Math.max(0, Number(parsed.p2Fined) || 0),
        });
        return;
      }
    } catch {
      // Ignore storage read errors
    }
    setManualCounts({ p1StruckOff: 0, p1Fined: 0, p2StruckOff: 0, p2Fined: 0 });
  }, [manualCountsStorageKey]);

  const updateManualCount = (
    field: 'p1StruckOff' | 'p1Fined' | 'p2StruckOff' | 'p2Fined',
    rawValue: string
  ) => {
    const parsed = rawValue.trim() === '' ? 0 : Math.max(0, Math.floor(Number(rawValue) || 0));
    setManualCounts((prev) => {
      const next = { ...prev, [field]: parsed };
      if (manualCountsStorageKey) {
        try {
          window.localStorage.setItem(manualCountsStorageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
      return next;
    });
  };

  async function loadConsolidation(examId?: string) {
    setLoading(true);
    setLatestAudit(null);
    setSummaryCards([]);
    try {
      const [examList, data, classList] = await Promise.all([
        apiClient.listExaminations(),
        apiClient.getCollegeConsolidation(examId),
        apiClient.listClasses().catch(() => [] as ClassRecord[]),
      ]);
      setExams(examList);
      setClasses(classList);
      setReport(data);
      if (data.exam) {
        setSelectedExamId(data.exam.exam_id);
        // Non-blocking read-only fetch to populate exact distinct Part-I / Part-II student counts
        apiClient
          .getAnalyticsReport({ exam_id: data.exam.exam_id })
          .then((analytics) => {
            setSummaryCards(groupStudentDmcCards(analytics.student_results || []));
          })
          .catch(() => {
            setSummaryCards([]);
          });
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load consolidated college report.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadConsolidation();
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

  const mapReportForPdf = (src: CollegeConsolidationReport): CollegeConsolidationReport => {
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

  const mapCardsForPdf = (cards: StudentDmcCard[]): StudentDmcCard[] => {
    if (!(classMergePrefs.enabled && classMergePrefs.applyToPdfs)) return cards;
    return cards.map((card) => ({
      ...card,
      class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, card.class_id, card.class_name),
    }));
  };

  const consolidationPdfOptions = useMemo<CollegeConsolidationPdfOptions>(() => {
    const computeYearCounts = (
      yearLevel: 1 | 2,
      struckOff: number,
      fined: number
    ) => {
      const yearCards = summaryCards.filter((c) => c.year_level === yearLevel);
      if (yearCards.length === 0) {
        return { struckOff, fined };
      }
      const ys = report?.year_summaries.find((y) => y.year_level === yearLevel);
      const uniqueReg =
        ys?.unique_registered_students ??
        (yearLevel === 1
          ? report?.overall.first_year_registered_students
          : report?.overall.second_year_registered_students) ??
        0;
      const absent = yearCards.filter((c) => c.overall_status === 'ABSENT').length;
      const appeared = yearCards.length - absent;
      const passed = yearCards.filter((c) => c.overall_status === 'PASS').length;
      const failed = appeared - passed;
      const total = Math.max(uniqueReg, yearCards.length);
      return { total, appeared, passed, failed, absent, struckOff, fined };
    };
    return {
      part1: computeYearCounts(1, manualCounts.p1StruckOff, manualCounts.p1Fined),
      part2: computeYearCounts(2, manualCounts.p2StruckOff, manualCounts.p2Fined),
    };
  }, [summaryCards, report, manualCounts]);

  useEffect(() => {
    if (!dmcModalOpen) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => preloadPdfDeps(), { timeout: 2000 });
      return () => {
        if (typeof win.cancelIdleCallback === 'function') {
          win.cancelIdleCallback(id);
        }
      };
    }
    const timer = window.setTimeout(() => preloadPdfDeps(), 800);
    return () => window.clearTimeout(timer);
  }, [dmcModalOpen]);

  // Build and clean up live PDF blob URL only when wizard is open on Step 2
  useEffect(() => {
    if (!wizardOpen || wizardStep !== 2 || !report) {
      return;
    }
    let cancelled = false;
    let activeUrl: string | null = null;
    setPdfPreviewUrl(null);
    const pdfReport = mapReportForPdf(report);
    void buildCollegeConsolidationPdfBlobUrl(pdfReport, reportDate, consolidationPdfOptions)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        activeUrl = url;
        setPdfPreviewUrl(url);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to generate PDF preview.');
        }
      });
    return () => {
      cancelled = true;
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
      setPdfPreviewUrl(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wizardOpen, wizardStep, report, reportDate, classMergePrefs, classMergeModel, consolidationPdfOptions]);

  function openWizard(initialStep: SubmissionStep = 1) {
    setWizardStep(initialStep);
    setConfirmedDeclaration(false);
    setSubmittedReceipt(null);
    setWizardOpen(true);
  }

  function closeWizard() {
    setWizardOpen(false);
    setWizardStep(1);
    setConfirmedDeclaration(false);
    setSubmittedReceipt(null);
  }

  async function handleSubmitToDistrict() {
    if (!report?.exam || !confirmedDeclaration) return;
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const receipt = await apiClient.submitCollegeConsolidation({
        exam_id: report.exam.exam_id,
        report_date: reportDate,
        controller_note: controllerNote,
      });
      setSubmittedReceipt(receipt);
      setWizardStep(4);
      setControllerNote('');
      setFeedback(
        `Consolidated report submitted to District Focal Person. Reference No: ${receipt.college_submission_id} (Version v${receipt.version_no}).`
      );
      await loadConsolidation(report.exam.exam_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit consolidated report.');
    } finally {
      setSubmitting(false);
    }
  }

  async function openDmcModal() {
    if (!report?.exam) return;
    setDmcModalOpen(true);
    setDmcLoading(true);
    setDmcClassFilter('');
    setDmcSearch('');
    try {
      const analytics = await apiClient.getAnalyticsReport({ exam_id: report.exam.exam_id });
      setDmcCards(groupStudentDmcCards(analytics.student_results));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student result cards.');
      setDmcCards([]);
    } finally {
      setDmcLoading(false);
    }
  }

  const dmcClassOptions = useMemo(() => {
    const names = new Set<string>();
    dmcCards.forEach((c) => {
      const display = classMergeModel.getDisplayName(c.class_id, c.class_name);
      if (display) names.add(display);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [dmcCards, classMergeModel]);

  const filteredDmcCards = useMemo(() => {
    const q = dmcSearch.trim().toLowerCase();
    return dmcCards.filter((card) => {
      const displayClass = classMergeModel.getDisplayName(card.class_id, card.class_name);
      if (dmcClassFilter && displayClass !== dmcClassFilter) return false;
      if (!q) return true;
      return (
        card.roll_no.toLowerCase().includes(q) ||
        card.student_name.toLowerCase().includes(q) ||
        card.father_name.toLowerCase().includes(q) ||
        card.class_name.toLowerCase().includes(q) ||
        displayClass.toLowerCase().includes(q)
      );
    });
  }, [dmcCards, dmcClassFilter, dmcSearch, classMergeModel]);

  async function loadCollegeBrandingMap(cards: StudentDmcCard[]) {
    const brandingByCollege: Record<string, CollegeBrandingAssets> = {};
    const collegeId = cards[0]?.college_id;
    if (collegeId) {
      try {
        brandingByCollege[collegeId] = await apiClient.getControllerBranding(collegeId);
      } catch {
        const cached = readCachedCollegeBranding(collegeId);
        if (cached) brandingByCollege[collegeId] = cached;
      }
    }
    return brandingByCollege;
  }

  async function handlePrintDmcs(cards: StudentDmcCard[]) {
    if (cards.length === 0 || !report?.exam) return;
    setDmcExporting(true);
    try {
      const brandingByCollege = await loadCollegeBrandingMap(cards);
      await exportStudentDmcsPdf(mapCardsForPdf(cards), {
        issuedDate: reportDate,
        batchLabel: dmcClassFilter || report.exam.exam_code || 'College',
        brandingByCollege,
      });
      apiClient
        .logReportExport({
          format: 'PDF',
          report_title:
            cards.length === 1
              ? `Controller Student DMC (${cards[0].roll_no})`
              : `Controller Student DMCs (${cards.length} students)`,
          exam_id: report.exam.exam_id,
        })
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export Student DMC PDF.');
    } finally {
      setDmcExporting(false);
    }
  }

  async function handleExportGazette(overrideCards?: StudentDmcCard[]) {
    if (!report?.exam) return;
    setDmcExporting(true);
    setError(null);
    try {
      let cards = overrideCards;
      if (!cards) {
        const analytics = await apiClient.getAnalyticsReport({ exam_id: report.exam.exam_id });
        cards = groupStudentDmcCards(analytics.student_results);
      }
      if (cards.length === 0) {
        setError('No compiled student marks found yet to generate the Result Gazette.');
        return;
      }
      const brandingByCollege = await loadCollegeBrandingMap(cards);
      await exportCollegeGazettePdf(mapCardsForPdf(cards), {
        collegeName: report.college.college_name,
        examTitle: report.exam.exam_title,
        examCode: report.exam.exam_code,
        academicSession: report.exam.academic_session,
        issuedDate: reportDate,
        batchLabel: dmcClassFilter || `${report.college.college_code}_${report.exam.exam_code}`,
        brandingByCollege,
      });
      apiClient
        .logReportExport({
          format: 'PDF',
          report_title: `College Result Gazette & Position Holders (${report.exam.exam_code})`,
          exam_id: report.exam.exam_id,
        })
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export College Result Gazette PDF.');
    } finally {
      setDmcExporting(false);
    }
  }

  async function handleExportMeritExcel(cards: StudentDmcCard[]) {
    if (!report?.exam || cards.length === 0) return;
    setDmcExporting(true);
    setError(null);
    try {
      await exportMeritListExcel(mapCardsForPdf(cards), {
        title: `MERIT LIST — ${report.college.college_name.toUpperCase()}`,
        examTitle: report.exam.exam_title,
        scopeName: dmcClassFilter || report.college.college_name,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export Merit List Excel.');
    } finally {
      setDmcExporting(false);
    }
  }

  async function handleExportTopCertificates(cards: StudentDmcCard[]) {
    if (!report?.exam || cards.length === 0) return;
    const ranked = buildMeritRankings(cards, { passedOnly: true });
    const top = ranked.filter((e) => e.rank <= 3);
    if (top.length === 0) {
      setError('No passed students available to generate Position Holder Certificates.');
      return;
    }
    setDmcExporting(true);
    setError(null);
    try {
      const rankMap = new Map<string, { rank: number; scopeLabel: string }>();
      top.forEach((e) => {
        rankMap.set(e.card.key, {
          rank: e.rank,
          scopeLabel: dmcClassFilter ? `${dmcClassFilter}` : report.college.college_name,
        });
      });
      const topCards = mapCardsForPdf(top.map((e) => e.card));
      const brandingByCollege = await loadCollegeBrandingMap(topCards);
      await exportPositionCertificatesPdf(topCards, {
        issuedDate: reportDate,
        certificateKind: 'MERIT',
        batchLabel: dmcClassFilter || `${report.college.college_code}_Top_Positions`,
        rankMap,
        brandingByCollege,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Position Certificates PDF.');
    } finally {
      setDmcExporting(false);
    }
  }

  const latestSub = report?.latest_submission || null;
  const currentWorkflowStatus =
    report?.workflow_status || latestSub?.workflow_status || 'NOT_SUBMITTED';
  const subjectStatuses = report?.subject_statuses || [];
  const auditTrail = report?.audit_trail || [];
  const submissionHistory = report?.submission_history || [];
  const firstYearUnique =
    report?.overall.first_year_registered_students ??
    report?.year_summaries.find((y) => y.year_level === 1)?.unique_registered_students ??
    0;
  const secondYearUnique =
    report?.overall.second_year_registered_students ??
    report?.year_summaries.find((y) => y.year_level === 2)?.unique_registered_students ??
    0;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-900">
                College Consolidation &amp; District Submission
              </h2>
              {report ? (
                <span
                  className={`px-2.5 py-0.5 text-[11px] font-mono font-semibold border rounded ${workflowBadgeClass(currentWorkflowStatus)}`}
                >
                  {currentWorkflowStatus}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-slate-600">
              Compiles eligible approved subject results into First Year (HSSC-I) and Second Year (HSSC-II) reports. Unique registered students are counted distinctly per student and never summed across subjects.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                void loadConsolidation(e.target.value);
              }}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {exams.length === 0 ? <option value="">No Examinations</option> : null}
              {exams.map((ex) => (
                <option key={ex.exam_id} value={ex.exam_id}>
                  {ex.exam_title} ({ex.status})
                </option>
              ))}
            </select>

            <input
              type="date"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              aria-label="Report date"
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono bg-white"
            />

            <button
              type="button"
              disabled={!report}
              onClick={() => report && void exportCollegeConsolidationExcel(report, reportDate)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Excel
            </button>
            <button
              type="button"
              disabled={!report}
              onClick={() =>
                report &&
                void exportCollegeConsolidationPdf(
                  mapReportForPdf(report),
                  reportDate,
                  consolidationPdfOptions
                )
              }
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FileText className="h-4 w-4" />
              PDF
            </button>
            <button
              type="button"
              disabled={!report?.exam}
              onClick={() => void openDmcModal()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#15803D] bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" />
              Student DMCs
            </button>
            <button
              type="button"
              disabled={!report?.exam || dmcExporting}
              onClick={() => void handleExportGazette()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
            >
              <Trophy className="h-4 w-4" />
              {dmcExporting ? 'Generating...' : 'Gazette & Merit PDF'}
            </button>
            <button
              type="button"
              disabled={!report?.exam}
              onClick={() => setAuditExpanded(true)}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 ${
                latestAudit?.verdict === 'BLOCKED'
                  ? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100'
                  : latestAudit?.verdict === 'NEEDS_REVIEW'
                    ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              {latestAudit ? `Audit ${latestAudit.score}%` : 'Readiness Audit'}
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
                    saveCollegeClassMergePrefs(mergeScope, next);
                    setClassMergePrefs(next);
                  }}
                  className="h-3.5 w-3.5 accent-[#15803D]"
                />
                Normalized PDF labels
              </label>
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

      {loading || !report ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
          Compiling eligible approved college examination results...
        </div>
      ) : (
        <>
          {/* Year Comparison + College Overall Cards */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {report.year_summaries.map((y) => (
              <div key={y.year_level} className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0F294A]">{y.label}</span>
                  <span className="text-xs font-mono text-slate-500">
                    {y.approved_subjects_count} approved subject(s)
                  </span>
                </div>
                <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                  {y.pass_percentage.toFixed(1)}% <span className="text-xs font-normal text-slate-500">Subject Pass</span>
                </p>
                <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                  <div>
                    <span className="block text-slate-400">Unique Std</span>
                    <span className="font-semibold text-[#0F294A]">{y.unique_registered_students ?? 0}</span>
                  </div>
                  <div>
                    <span className="block text-slate-400">Appeared</span>
                    <span className="font-semibold text-slate-800">{y.total_appeared}</span>
                  </div>
                  <div>
                    <span className="block text-slate-400">Passed</span>
                    <span className="font-semibold text-emerald-700">{y.total_passed}</span>
                  </div>
                  <div>
                    <span className="block text-slate-400">Failed</span>
                    <span className="font-semibold text-red-700">{y.total_failed}</span>
                  </div>
                </div>
              </div>
            ))}

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#15803D]">College Consolidated Total</span>
                <span className="text-xs font-mono text-slate-500">
                  {report.overall.approved_subjects_count}/{report.overall.total_assigned_subjects} approved
                </span>
              </div>
              <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                {report.overall.pass_percentage.toFixed(1)}% <span className="text-xs font-normal text-slate-500">Overall</span>
              </p>
              <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                <div>
                  <span className="block text-slate-400">Unique Std</span>
                  <span className="font-semibold text-[#15803D]">{report.overall.unique_registered_students}</span>
                </div>
                <div>
                  <span className="block text-slate-400">Appeared</span>
                  <span className="font-semibold text-slate-800">{report.overall.total_appeared}</span>
                </div>
                <div>
                  <span className="block text-slate-400">Passed</span>
                  <span className="font-semibold text-emerald-700">{report.overall.total_passed}</span>
                </div>
                <div>
                  <span className="block text-slate-400">Failed</span>
                  <span className="font-semibold text-red-700">{report.overall.total_failed}</span>
                </div>
              </div>
            </div>
          </section>

          {/* 7-Column Part-I & Part-II Consolidated Summary (Reference Submission Format) */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Part-I &amp; Part-II Consolidated Submission Summary (7-Column Format)
                </h3>
                <p className="text-xs text-slate-500">
                  Included in your consolidated PDF preview and download. You may optionally enter Struck Off and Fined student counts before exporting.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full border-collapse text-[11px] min-w-[920px]">
                <thead>
                  <tr>
                    <th
                      rowSpan={2}
                      className="bg-[#0F294A] text-white font-bold px-2 py-2 border border-slate-300 text-center w-8"
                    >
                      #
                    </th>
                    <th
                      rowSpan={2}
                      className="bg-[#0F294A] text-white font-bold px-3 py-2 border border-slate-300 text-left min-w-[180px]"
                    >
                      COLLEGE NAME
                    </th>
                    <th
                      colSpan={7}
                      className="bg-[#DCE0EC] text-[#0F294A] font-bold px-2 py-1.5 border border-slate-300 text-center tracking-wide"
                    >
                      1ST YEAR (PART-I)
                    </th>
                    <th
                      colSpan={7}
                      className="bg-[#EDD5DB] text-[#0F294A] font-bold px-2 py-1.5 border border-slate-300 text-center tracking-wide"
                    >
                      2ND YEAR (PART-II)
                    </th>
                  </tr>
                  <tr className="bg-slate-50 text-slate-800 text-[10px] leading-tight">
                    {[1, 2].flatMap((part) => [
                      <th key={`t-${part}`} className="px-1.5 py-2 border border-slate-300 text-center font-bold">
                        TOTAL STUDENTS
                      </th>,
                      <th key={`a-${part}`} className="px-1.5 py-2 border border-slate-300 text-center font-bold">
                        NO. OF STUDENTS APPEARED
                      </th>,
                      <th key={`p-${part}`} className="px-1.5 py-2 border border-slate-300 text-center font-bold">
                        NO. OF STUDENTS PASSED
                      </th>,
                      <th key={`f-${part}`} className="px-1.5 py-2 border border-slate-300 text-center font-bold">
                        NO. OF STUDENTS FAILED
                      </th>,
                      <th key={`ab-${part}`} className="px-1.5 py-2 border border-slate-300 text-center font-bold">
                        NO. OF ABSENT STUDENTS
                      </th>,
                      <th key={`so-${part}`} className="px-1.5 py-2 border border-slate-300 text-center font-bold">
                        NO. OF STRUCK OFF STUDENTS
                      </th>,
                      <th key={`fn-${part}`} className="px-1.5 py-2 border border-slate-300 text-center font-bold">
                        NO. OF STUDENTS WHO HAVE BEEN FINED
                      </th>,
                    ])}
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const p1 = consolidationPdfOptions.part1;
                    const p2 = consolidationPdfOptions.part2;
                    const y1 = report.year_summaries.find((y) => y.year_level === 1);
                    const y2 = report.year_summaries.find((y) => y.year_level === 2);
                    const disp = (v: number | undefined, fallback: number | undefined) => {
                      const n = v ?? fallback ?? 0;
                      return String(n);
                    };
                    return (
                      <tr className="bg-white font-mono tabular-nums">
                        <td className="px-2 py-2.5 border border-slate-200 text-center text-slate-600">1</td>
                        <td className="px-3 py-2.5 border border-slate-200 font-sans font-semibold text-slate-900">
                          {report.college.college_name} ({report.college.college_code})
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right">
                          {disp(p1?.total, y1?.unique_registered_students)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right">
                          {disp(p1?.appeared, y1?.total_appeared)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right font-bold text-[#15803D]">
                          {disp(p1?.passed, y1?.total_passed)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right font-bold text-amber-600">
                          {disp(p1?.failed, y1?.total_failed)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right">
                          {disp(p1?.absent, y1?.total_absent)}
                        </td>
                        <td className="px-1 py-1 border border-slate-200 text-right">
                          <input
                            type="number"
                            min={0}
                            aria-label="Part-I Struck Off Students"
                            value={manualCounts.p1StruckOff}
                            onChange={(e) => updateManualCount('p1StruckOff', e.target.value)}
                            className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-[#0F294A]"
                          />
                        </td>
                        <td className="px-1 py-1 border border-slate-200 text-right">
                          <input
                            type="number"
                            min={0}
                            aria-label="Part-I Fined Students"
                            value={manualCounts.p1Fined}
                            onChange={(e) => updateManualCount('p1Fined', e.target.value)}
                            className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-[#0F294A]"
                          />
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right">
                          {disp(p2?.total, y2?.unique_registered_students)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right">
                          {disp(p2?.appeared, y2?.total_appeared)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right font-bold text-[#15803D]">
                          {disp(p2?.passed, y2?.total_passed)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right font-bold text-amber-600">
                          {disp(p2?.failed, y2?.total_failed)}
                        </td>
                        <td className="px-2 py-2 border border-slate-200 text-right">
                          {disp(p2?.absent, y2?.total_absent)}
                        </td>
                        <td className="px-1 py-1 border border-slate-200 text-right">
                          <input
                            type="number"
                            min={0}
                            aria-label="Part-II Struck Off Students"
                            value={manualCounts.p2StruckOff}
                            onChange={(e) => updateManualCount('p2StruckOff', e.target.value)}
                            className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-[#0F294A]"
                          />
                        </td>
                        <td className="px-1 py-1 border border-slate-200 text-right">
                          <input
                            type="number"
                            min={0}
                            aria-label="Part-II Fined Students"
                            value={manualCounts.p2Fined}
                            onChange={(e) => updateManualCount('p2Fined', e.target.value)}
                            className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-[#0F294A]"
                          />
                        </td>
                      </tr>
                    );
                  })()}
                </tbody>
              </table>
            </div>
          </section>

          {/* Live Pre-Consolidation Readiness & Error Audit Banner */}
          <section
            className={`rounded-xl border px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              latestAudit?.verdict === 'BLOCKED'
                ? 'border-red-200 bg-red-50/70'
                : latestAudit?.verdict === 'NEEDS_REVIEW'
                  ? 'border-amber-200 bg-amber-50/70'
                  : latestAudit?.verdict === 'READY'
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : 'border-slate-200 bg-white'
            }`}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck
                  className={`h-4 w-4 shrink-0 ${
                    latestAudit?.verdict === 'BLOCKED'
                      ? 'text-red-700'
                      : latestAudit?.verdict === 'NEEDS_REVIEW'
                        ? 'text-amber-700'
                        : latestAudit?.verdict === 'READY'
                          ? 'text-[#15803D]'
                          : 'text-[#0F294A]'
                  }`}
                />
                <h3 className="text-sm font-semibold text-slate-900">
                  Pre-Consolidation Readiness &amp; Error Audit
                </h3>
                {latestAudit ? (
                  <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-white/80 border border-slate-200 text-slate-800 tabular-nums">
                    Score {latestAudit.score}% · {latestAudit.criticalCheckCount} Critical · {latestAudit.warningCheckCount} Warnings
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                {latestAudit
                  ? latestAudit.verdict === 'READY'
                    ? 'No critical errors or warnings detected across students, scheme subjects, teacher assignments, and mark sheets.'
                    : `Found ${latestAudit.criticalItemCount} critical issue(s) and ${latestAudit.warningItemCount} warning(s). Review and jump straight to fix before generating DMCs, Gazette, or submitting.`
                  : 'Check for duplicate Roll/Reg numbers, students missing enrolled subjects, Part-I/II scheme mismatches, unassigned teachers, and pending sheets before submitting.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAuditExpanded(true)}
              className="min-h-[38px] shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {latestAudit ? 'Inspect Audit Details' : 'Run Readiness Audit'}
            </button>
          </section>

          {/* Subject Submission & Eligibility Breakdown */}
          {subjectStatuses.length > 0 ? (
            <section className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Subject Eligibility &amp; Teacher Approval Gate
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Only subjects with status CONTROLLER_APPROVED and enabled in the examination configuration are included in the consolidated report.
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {subjectStatuses.filter((s) => s.included_in_consolidation).length} / {subjectStatuses.length} eligible &amp; included
                </span>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider">
                      <th className="py-2 pr-3 font-semibold">Class &amp; Subject</th>
                      <th className="py-2 px-3 font-semibold">Teacher</th>
                      <th className="py-2 px-3 font-semibold">Workflow Status</th>
                      <th className="py-2 px-3 font-semibold">Consolidation</th>
                      <th className="py-2 pl-3 font-semibold">Details / Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {subjectStatuses.map((st) => (
                      <tr key={st.assignment_id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3">
                          <span
                            className="font-semibold text-slate-900"
                            title={
                              classMergeModel.getDisplayName(st.class_id, st.class_name) !== st.class_name
                                ? `Original record: ${st.class_name}`
                                : undefined
                            }
                          >
                            {classMergeModel.getDisplayName(st.class_id, st.class_name)}
                          </span>
                          <span className="text-slate-400 mx-1">·</span>
                          <span className="font-mono text-slate-500 mr-1">{st.subject_code}</span>
                          <span className="text-slate-800">{st.subject_name}</span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{st.teacher_name}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${workflowBadgeClass(st.workflow_status)}`}
                          >
                            {st.workflow_status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-semibold">
                          {st.included_in_consolidation ? (
                            <span className="text-emerald-700">Included</span>
                          ) : (
                            <span className="text-amber-700">Excluded</span>
                          )}
                        </td>
                        <td className="py-2.5 pl-3 text-slate-600">
                          {st.exclusion_reason || st.controller_remarks || 'Verified and compiled'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {/* Separate First Year & Second Year Reports */}
          <SubjectBreakdownTable
            title="First Year (HSSC-I) Subject-Wise Consolidated Report"
            accentClass="text-[#15803D]"
            rows={report.first_year_subjects}
            uniqueStudents={firstYearUnique}
            getClassDisplayName={classMergeModel.getDisplayName}
          />
          <SubjectBreakdownTable
            title="Second Year (HSSC-II) Subject-Wise Consolidated Report"
            accentClass="text-[#0F294A]"
            rows={report.second_year_subjects}
            uniqueStudents={secondYearUnique}
            getClassDisplayName={classMergeModel.getDisplayName}
          />

          {/* District Submission Card & Receipt */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  District Focal Person Submission &amp; Review Status
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Follow the 4-step workflow: Review Report, Preview Final PDF, Confirm Declaration, and Submit to District Focal Person.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!report.exam}
                  onClick={() => openWizard(2)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Eye className="h-4 w-4" />
                  Preview Final PDF
                </button>
                <button
                  type="button"
                  disabled={!report.can_submit || submitting}
                  onClick={() => openWizard(1)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  Start District Submission
                </button>
              </div>
            </div>

            {!report.can_submit && report.blocking_reason ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                Submission Requirement: {report.blocking_reason}
              </div>
            ) : null}

            {/* Latest Submission Receipt */}
            {latestSub ? (
              <div className="border border-slate-200 rounded-xl p-5 bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Official Submission Reference Number</p>
                    <p className="text-base font-semibold font-mono text-[#0F294A]">
                      {latestSub.college_submission_id}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 text-xs font-mono font-semibold border rounded ${workflowBadgeClass(latestSub.workflow_status || latestSub.status)}`}
                  >
                    {latestSub.workflow_status || latestSub.status}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <dt className="text-slate-500">Report Date</dt>
                    <dd className="mt-0.5 font-mono font-medium text-slate-900">{latestSub.report_date}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Submitted Timestamp</dt>
                    <dd className="mt-0.5 font-mono font-medium text-slate-900">
                      {new Date(latestSub.submitted_at).toLocaleString('en-PK')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Submission Version</dt>
                    <dd className="mt-0.5 font-mono font-medium text-slate-900">v{latestSub.version_no}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Controller Note</dt>
                    <dd className="mt-0.5 text-slate-700">{latestSub.controller_note || '—'}</dd>
                  </div>
                </dl>

                {report.district_reviews.length > 0 ? (
                  <div className="mt-4 pt-3 border-t border-slate-200">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                      District Focal Person Review Remarks
                    </h4>
                    <ul className="space-y-2">
                      {report.district_reviews.map((rev) => (
                        <li
                          key={rev.review_id}
                          className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-start justify-between gap-4 text-xs"
                        >
                          <div>
                            <span
                              className={`inline-block px-1.5 py-0.5 text-[11px] font-mono font-semibold border rounded mr-2 ${workflowBadgeClass(rev.workflow_status || rev.decision)}`}
                            >
                              {rev.workflow_status || rev.decision}
                            </span>
                            <span className="text-slate-700">{rev.remarks || 'No remarks provided'}</span>
                          </div>
                          <time className="font-mono text-slate-400 shrink-0">
                            {new Date(rev.reviewed_at).toLocaleString('en-PK')}
                          </time>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg p-4 text-sm text-slate-600 bg-slate-50">
                This college has not submitted a consolidated report for the selected examination yet.
              </div>
            )}
          </section>

          {/* Preserved College Submission History */}
          {submissionHistory.length > 0 ? (
            <section className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <History className="h-4 w-4 text-[#0F294A]" />
                  Preserved District Submission History
                </h3>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {submissionHistory.length} submission(s)
                </span>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider">
                      <th className="py-2 pr-3 font-semibold">Reference No</th>
                      <th className="py-2 px-3 font-semibold">Version</th>
                      <th className="py-2 px-3 font-semibold">Report Date</th>
                      <th className="py-2 px-3 font-semibold">Workflow Status</th>
                      <th className="py-2 px-3 font-semibold">Submitted At</th>
                      <th className="py-2 pl-3 font-semibold">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {submissionHistory.map((h) => (
                      <tr key={h.college_submission_id}>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#0F294A]">
                          {h.college_submission_id}
                        </td>
                        <td className="py-2.5 px-3 font-mono">v{h.version_no}</td>
                        <td className="py-2.5 px-3 font-mono">{h.report_date}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${workflowBadgeClass(h.workflow_status || h.status)}`}
                          >
                            {h.workflow_status || h.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-500">
                          {new Date(h.submitted_at).toLocaleString('en-PK')}
                        </td>
                        <td className="py-2.5 pl-3 text-slate-600">
                          {h.district_remarks || h.controller_note || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {/* Complete Workflow Audit Trail */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#15803D]" />
                  Complete Approval &amp; Submission Audit Trail
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Records User ID, User Role, College ID, Date, Time, Action, and Remarks across teacher, controller, and district steps.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {auditTrail.length} event(s)
              </span>
            </div>
            {auditTrail.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">No workflow audit events recorded for this college yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider">
                      <th className="py-2 pr-3 font-semibold">Date &amp; Time</th>
                      <th className="py-2 px-3 font-semibold">User ID &amp; Role</th>
                      <th className="py-2 px-3 font-semibold">College ID</th>
                      <th className="py-2 px-3 font-semibold">Action</th>
                      <th className="py-2 pl-3 font-semibold">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditTrail.map((item) => (
                      <tr key={item.audit_id} className="align-top">
                        <td className="py-2.5 pr-3 font-mono whitespace-nowrap text-slate-700">
                          <span className="block">{item.date}</span>
                          <span className="text-[11px] text-slate-400">{item.time}</span>
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-medium text-slate-900">{item.actor_name}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {item.user_id} · {item.user_role}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{item.college_id || '—'}</td>
                        <td className="py-2.5 px-3">
                          <p className="font-mono font-semibold text-[#0F294A]">{item.action}</p>
                          {item.workflow_status ? (
                            <span
                              className={`mt-1 inline-block px-1.5 py-0.5 text-[10px] font-mono border rounded ${workflowBadgeClass(item.workflow_status)}`}
                            >
                              {item.workflow_status}
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pl-3 text-slate-700">{item.remarks || item.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* 4-Step District Submission Modal */}
      {wizardOpen && report ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  District Submission Workflow ({report.college.college_code})
                </h3>
                <p className="text-xs text-slate-500">
                  {report.college.college_name} · {report.exam?.exam_title} · Report Date: {reportDate}
                </p>
              </div>
              <button
                type="button"
                onClick={closeWizard}
                aria-label="Close submission modal"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Step Indicator Strip */}
            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-4 gap-2 text-xs">
              {[
                { step: 1 as const, label: '1. Review Report' },
                { step: 2 as const, label: '2. Preview PDF' },
                { step: 3 as const, label: '3. Confirm' },
                { step: 4 as const, label: '4. Reference' },
              ].map((s) => {
                const active = wizardStep === s.step;
                const done = wizardStep > s.step;
                return (
                  <button
                    key={s.step}
                    type="button"
                    disabled={s.step === 4 && !submittedReceipt}
                    onClick={() => {
                      if (s.step < 4 || submittedReceipt) setWizardStep(s.step);
                    }}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-left font-semibold transition-colors ${
                      active
                        ? 'bg-[#0F294A] text-white border-[#0F294A]'
                        : done
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-white text-slate-500 border-slate-200'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-5 text-sm">
              {/* STEP 1: REVIEW CONSOLIDATED REPORT */}
              {wizardStep === 1 ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
                    <div>
                      <span className="text-slate-500 block">First Year Unique Students &amp; Pass %</span>
                      <span className="text-base font-semibold font-mono text-slate-900">
                        {firstYearUnique} std · {(report.year_summaries[0]?.pass_percentage || 0).toFixed(1)}%
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Second Year Unique Students &amp; Pass %</span>
                      <span className="text-base font-semibold font-mono text-slate-900">
                        {secondYearUnique} std · {(report.year_summaries[1]?.pass_percentage || 0).toFixed(1)}%
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">College Total Unique Students</span>
                      <span className="text-base font-semibold font-mono text-[#15803D]">
                        {report.overall.unique_registered_students} std ({report.overall.pass_percentage.toFixed(1)}%)
                      </span>
                    </div>
                  </div>

                  {latestAudit && latestAudit.verdict !== 'READY' ? (
                    <div
                      className={`rounded-lg border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                        latestAudit.verdict === 'BLOCKED'
                          ? 'border-red-200 bg-red-50 text-red-900'
                          : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      <span>
                        Readiness Audit ({latestAudit.score}%): {latestAudit.criticalCheckCount} critical check(s) and{' '}
                        {latestAudit.warningCheckCount} warning(s) flagged.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setWizardOpen(false);
                          setAuditExpanded(true);
                        }}
                        className="font-semibold underline hover:opacity-80"
                      >
                        Review Audit
                      </button>
                    </div>
                  ) : null}

                  <div>
                    <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">
                      Eligible Approved Subjects Compiled ({report.overall.approved_subjects_count})
                    </h4>
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                      {[...report.first_year_subjects, ...report.second_year_subjects].map((s) => (
                        <div key={s.subject_summary_id} className="px-3 py-2 flex items-center justify-between">
                          <span
                            title={
                              classMergeModel.getDisplayName(s.class_id, s.class_name) !== s.class_name
                                ? `Original record: ${s.class_name}`
                                : undefined
                            }
                          >
                            <strong>{classMergeModel.getDisplayName(s.class_id, s.class_name)}</strong> · {s.subject_code} {s.subject_name} ({s.teacher_name})
                          </span>
                          <span className="font-mono tabular-nums">
                            {s.passed}/{s.appeared} ({s.pass_percentage.toFixed(1)}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Controller Submission Note for District Focal Person (Optional)
                    </label>
                    <textarea
                      rows={2}
                      value={controllerNote}
                      onChange={(e) => setControllerNote(e.target.value)}
                      placeholder="e.g. All HSSC-I and HSSC-II Send-Up marks verified and enclosed."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </>
              ) : null}

              {/* STEP 2: PREVIEW FINAL PDF */}
              {wizardStep === 2 ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-600">
                      Official consolidated PDF preview generated with dated header, separate First Year / Second Year breakdowns, and unique student counts.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void exportCollegeConsolidationPdf(
                          mapReportForPdf(report),
                          reportDate,
                          consolidationPdfOptions
                        )
                      }
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download PDF Copy
                    </button>
                  </div>

                  {pdfPreviewUrl && pdfPreviewUrl.startsWith('blob:') ? (
                    <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-100">
                      <iframe
                        title="Final Consolidated College Result PDF Preview"
                        src={pdfPreviewUrl}
                        className="w-full h-[420px] hidden sm:block"
                      />
                      <div className="sm:hidden p-4 bg-white text-xs space-y-2">
                        <p className="font-semibold text-slate-900">
                          {report.college.college_name} — {report.exam?.exam_title}
                        </p>
                        <p className="text-slate-600">
                          Unique Students: {report.overall.unique_registered_students} (1st Yr: {firstYearUnique}, 2nd Yr: {secondYearUnique}) · Overall Pass: {report.overall.pass_percentage.toFixed(1)}%
                        </p>
                        <p className="text-slate-500">Tap &ldquo;Download PDF Copy&rdquo; above to inspect on mobile.</p>
                      </div>
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg p-6 text-xs text-slate-500">
                      Generating official PDF preview...
                    </div>
                  )}
                </div>
              ) : null}

              {/* STEP 3: CONFIRM SUBMISSION */}
              {wizardStep === 3 ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                    <p className="font-semibold text-slate-900">Pre-Submission Verification Summary</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 font-mono">
                      <div>
                        <span className="text-slate-500 block">Examination</span>
                        <span className="font-semibold text-slate-900">{report.exam?.exam_code}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Report Date</span>
                        <span className="font-semibold text-slate-900">{reportDate}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Approved Subjects</span>
                        <span className="font-semibold text-slate-900">{report.overall.approved_subjects_count}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Unique Students</span>
                        <span className="font-semibold text-[#15803D]">{report.overall.unique_registered_students}</span>
                      </div>
                    </div>
                    {controllerNote ? (
                      <p className="pt-2 text-slate-700">Controller Note: {controllerNote}</p>
                    ) : null}
                  </div>

                  <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-300 bg-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmedDeclaration}
                      onChange={(e) => setConfirmedDeclaration(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      I confirm that all eligible teacher subject submissions for this examination have been verified, approved, and accurately compiled into the consolidated First Year and Second Year report for submission to the District Focal Person, Sargodha.
                    </span>
                  </label>
                </div>
              ) : null}

              {/* STEP 4: SUBMISSION RECEIPT */}
              {wizardStep === 4 && submittedReceipt ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 space-y-4">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="h-6 w-6 text-[#15803D] shrink-0" />
                    <div>
                      <h4 className="text-base font-semibold text-slate-900">
                        Report Officially Submitted to District Focal Person
                      </h4>
                      <p className="text-xs text-slate-600">
                        An immutable snapshot has been recorded and preserved in the submission ledger.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-white border border-emerald-200 rounded-lg p-4 text-xs">
                    <div>
                      <span className="text-slate-500 block">Submission Reference</span>
                      <span className="font-mono text-sm font-semibold text-[#0F294A]">
                        {submittedReceipt.college_submission_id}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Workflow Status</span>
                      <span className="font-mono font-semibold text-sky-800">
                        {submittedReceipt.workflow_status || 'DISTRICT_SUBMITTED'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Version &amp; Date</span>
                      <span className="font-mono font-semibold text-slate-900">
                        v{submittedReceipt.version_no} · {submittedReceipt.report_date}
                      </span>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              {!report.can_submit && report.blocking_reason && wizardStep < 4 ? (
                <p className="text-xs text-red-700">{report.blocking_reason}</p>
              ) : (
                <p className="text-xs text-slate-500">
                  {wizardStep === 4
                    ? 'You may download a PDF copy or close this window.'
                    : `Step ${wizardStep} of 4 · District Sargodha Submission Portal`}
                </p>
              )}
              <div className="flex items-center gap-2 shrink-0">
                {wizardStep > 1 && wizardStep < 4 ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep((s) => (s > 1 ? ((s - 1) as SubmissionStep) : 1))}
                    className="min-h-[40px] inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Back
                  </button>
                ) : null}

                {wizardStep < 3 ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep((s) => ((s + 1) as SubmissionStep))}
                    className="min-h-[40px] inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b]"
                  >
                    Next Step
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : null}

                {wizardStep === 3 ? (
                  <button
                    type="button"
                    disabled={!report.can_submit || !confirmedDeclaration || submitting}
                    onClick={() => void handleSubmitToDistrict()}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {submitting ? 'Submitting...' : 'Submit Consolidated Report'}
                  </button>
                ) : null}

                {wizardStep === 4 ? (
                  <button
                    type="button"
                    onClick={closeWizard}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white"
                  >
                    Done
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Printable Student DMC Cards Modal */}
      {dmcModalOpen && report ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Printable Student Result Cards (DMCs)
                </h3>
                <p className="text-xs text-slate-500">
                  {report.college.college_name} · {report.exam?.exam_title} · Issue Date: {reportDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDmcModalOpen(false)}
                aria-label="Close student DMCs modal"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative w-full sm:w-64">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={dmcSearch}
                    onChange={(e) => setDmcSearch(e.target.value)}
                    placeholder="Search roll no or student name..."
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                  />
                </div>
                <select
                  aria-label="Filter DMCs by class"
                  value={dmcClassFilter}
                  onChange={(e) => setDmcClassFilter(e.target.value)}
                  className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
                >
                  <option value="">All Classes ({dmcCards.length} students)</option>
                  {dmcClassOptions.map((cls) => (
                    <option key={cls} value={cls}>
                      {cls}
                    </option>
                  ))}
                </select>
                {classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0 ? (
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap px-2.5 py-2 rounded-lg border border-slate-200 bg-white min-h-[40px]">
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

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={dmcLoading || filteredDmcCards.length === 0 || dmcExporting}
                  onClick={() => void handleExportMeritExcel(filteredDmcCards)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#15803D] bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  Merit Excel
                </button>
                <button
                  type="button"
                  disabled={dmcLoading || filteredDmcCards.length === 0 || dmcExporting}
                  onClick={() => void handleExportTopCertificates(filteredDmcCards)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-600 bg-amber-50 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  <Award className="h-4 w-4" />
                  Top 3 Certificates
                </button>
                <button
                  type="button"
                  disabled={dmcLoading || filteredDmcCards.length === 0 || dmcExporting}
                  onClick={() => void handleExportGazette(filteredDmcCards)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                >
                  <Trophy className="h-4 w-4" />
                  Gazette &amp; Merit PDF
                </button>
                <button
                  type="button"
                  disabled={dmcLoading || filteredDmcCards.length === 0 || dmcExporting}
                  onClick={() => void handlePrintDmcs(filteredDmcCards.slice(0, 250))}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                >
                  <Printer className="h-4 w-4" />
                  {dmcExporting
                    ? 'Generating PDF...'
                    : `Print All Filtered DMCs (${Math.min(filteredDmcCards.length, 250)})`}
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1">
              {dmcLoading ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Compiling student result cards from examination marks...
                </div>
              ) : filteredDmcCards.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  No student marks records found for this examination or filter.
                </div>
              ) : (
                <div
                  ref={dmcTableScrollRef}
                  className={`overflow-auto ${filteredDmcCards.length > 50 ? 'max-h-[540px]' : ''}`}
                >
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                        <th className="py-2.5 px-3 font-semibold">Roll No</th>
                        <th className="py-2.5 px-3 font-semibold">Student &amp; Father Name</th>
                        <th className="py-2.5 px-3 font-semibold">Class</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Subjects</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Total Marks</th>
                        <th className="py-2.5 px-3 font-semibold text-right">% / Grade</th>
                        <th className="py-2.5 px-3 font-semibold">Result</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <VirtualTableBody
                      items={filteredDmcCards}
                      scrollRef={dmcTableScrollRef}
                      colSpan={8}
                      estimateSize={52}
                      virtualizeThreshold={50}
                      className="divide-y divide-slate-100"
                      getRowKey={(card) => card.key}
                      renderRow={(card) => (
                        <tr key={card.key} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                            {card.roll_no}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {card.student_name}
                            {card.father_name ? (
                              <span className="block text-[11px] text-slate-500">S/O {card.father_name}</span>
                            ) : null}
                          </td>
                          <td
                            className="py-2.5 px-3 text-slate-700"
                            title={
                              classMergeModel.getDisplayName(card.class_id, card.class_name) !== card.class_name
                                ? `Original record: ${card.class_name}`
                                : undefined
                            }
                          >
                            {classMergeModel.getDisplayName(card.class_id, card.class_name)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {card.subjects.length}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {card.total_obtained_marks} / {card.total_max_marks}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0F294A]">
                            {card.percentage.toFixed(1)}% ({card.grade})
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${
                                card.overall_status === 'PASS'
                                  ? 'bg-emerald-50 text-[#15803D]'
                                  : card.overall_status === 'ABSENT'
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-red-50 text-red-700'
                              }`}
                            >
                              {card.overall_status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              disabled={dmcExporting}
                              onClick={() => void handlePrintDmcs([card])}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#0F294A] bg-white text-[11px] font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                            >
                              <Printer className="h-3 w-3" />
                              Print DMC
                            </button>
                          </td>
                        </tr>
                      )}
                    />
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {auditExpanded && report?.exam ? (
        <ReadinessAuditPanel
          isModal
          examId={report.exam.exam_id}
          examLabel={report.exam.exam_title}
          collegeId={report.college?.college_id}
          collegeName={report.college?.college_name}
          onNavigate={onNavigate}
          onAuditComplete={setLatestAudit}
          onClose={() => setAuditExpanded(false)}
        />
      ) : null}
    </div>
  );
}
