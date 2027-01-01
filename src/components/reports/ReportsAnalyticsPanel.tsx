import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trophy,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  exportCollegeGazettePdf,
  exportComprehensiveReportExcel,
  exportComprehensiveReportPdf,
  exportStudentDmcsPdf,
  getDmcResultLabel,
  groupStudentDmcCards,
  preloadPdfDeps,
  type StudentDmcCard,
} from '../../services/reportExport';
import {
  buildMeritRankings,
  exportMeritListExcel,
  exportPositionCertificatesPdf,
} from '../../services/certificateHallExport';
import type {
  AnalyticsReportFilterInput,
  AnalyticsSubjectPerformanceRow,
  AuthUser,
  ClassRecord,
  CollegeBrandingAssets,
  ComprehensiveAnalyticsReport,
} from '../../types/domain';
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
import { DonutPieChart, HorizontalBarChart, YearComparisonChart } from './ReportCharts';
import { StudentProgressPanel } from './StudentProgressPanel';

interface ReportsAnalyticsPanelProps {
  user: AuthUser;
}

type ReportTabId =
  | 'overview'
  | 'first-year'
  | 'second-year'
  | 'subjects'
  | 'students'
  | 'teachers'
  | 'history'
  | 'colleges'
  | 'monitoring'
  | 'forms'
  | 'progress';

export function ReportsAnalyticsPanel({ user }: ReportsAnalyticsPanelProps) {
  const mergeScope = getClassMergeScopeForUser(user);
  const [filters, setFilters] = useState<AnalyticsReportFilterInput>({});
  const [selectedClassFilter, setSelectedClassFilter] = useState('');
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(mergeScope)
  );
  const [report, setReport] = useState<ComprehensiveAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentViewMode, setStudentViewMode] = useState<'dmc' | 'rows'>('dmc');
  const [dmcExporting, setDmcExporting] = useState(false);
  const [dmcPage, setDmcPage] = useState(1);
  const DMC_PAGE_SIZE = 24;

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

  const filterClassesAsRecords: ClassRecord[] = useMemo(
    () =>
      (report?.filter_options.classes || []).map((cl) => ({
        class_id: cl.class_id,
        class_code: cl.class_code,
        class_name: cl.class_name,
        year_level: cl.year_level,
        program_group: 'General',
        is_active: true,
        created_at: '',
      })),
    [report?.filter_options.classes]
  );

  const classMergeModel = useMemo(
    () => buildClassMergeModel(filterClassesAsRecords, classMergePrefs, new Map()),
    [filterClassesAsRecords, classMergePrefs]
  );

  const classFilterOptions = useMemo(
    () => classMergeModel.deduplicateClasses(filterClassesAsRecords),
    [classMergeModel, filterClassesAsRecords]
  );

  const activeMergedMemberIds = useMemo(() => {
    if (!selectedClassFilter || !classMergeModel.enabled) return null;
    const ids = classMergeModel.getMemberIdsForClassId(selectedClassFilter);
    return ids.length > 1 ? new Set(ids) : null;
  }, [selectedClassFilter, classMergeModel]);

  const defaultTab: ReportTabId =
    user.role === 'TEACHER'
      ? 'overview'
      : user.role === 'COLLEGE_CONTROLLER'
        ? 'overview'
        : 'colleges';

  const [activeTab, setActiveTab] = useState<ReportTabId>(defaultTab);

  const loadReport = useCallback(async (activeFilters: AnalyticsReportFilterInput) => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getAnalyticsReport(activeFilters);
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate analytics report.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport(filters);
  }, [filters, loadReport]);

  const effectiveReport = useMemo(() => {
    if (!report || !activeMergedMemberIds) return report;
    const keepClass = (cid: string) => activeMergedMemberIds.has(cid);
    const subjectPerformance = report.subject_performance.filter((r) => keepClass(r.class_id));
    const firstYearSubjects = report.first_year_subjects.filter((r) => keepClass(r.class_id));
    const secondYearSubjects = report.second_year_subjects.filter((r) => keepClass(r.class_id));
    const studentResults = report.student_results.filter((r) => keepClass(r.class_id));
    const teacherProgress = report.teacher_progress.filter((r) => keepClass(r.class_id));

    const uniqueStudents = new Set(studentResults.map((r) => r.student_id || r.roll_no)).size;
    const totalAbsent = studentResults.filter((r) => r.computed_status === 'ABSENT' || r.is_absent).length;
    const totalPassed = studentResults.filter((r) => r.computed_status === 'PASS').length;
    const totalFailed = studentResults.filter((r) => r.computed_status === 'FAIL').length;
    const totalAppeared = studentResults.length - totalAbsent;
    const passPct = totalAppeared > 0 ? (totalPassed / totalAppeared) * 100 : 0;

    return {
      ...report,
      subject_performance: subjectPerformance,
      first_year_subjects: firstYearSubjects,
      second_year_subjects: secondYearSubjects,
      student_results: studentResults,
      teacher_progress: teacherProgress,
      kpis: {
        ...report.kpis,
        unique_students: uniqueStudents,
        total_appeared: totalAppeared,
        total_absent: totalAbsent,
        total_passed: totalPassed,
        total_failed: totalFailed,
        pass_percentage: passPct,
      },
    };
  }, [report, activeMergedMemberIds]);

  const mapCardsForPdf = (cards: StudentDmcCard[]): StudentDmcCard[] => {
    if (!(classMergePrefs.enabled && classMergePrefs.applyToPdfs)) return cards;
    return cards.map((card) => ({
      ...card,
      class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, card.class_id, card.class_name),
    }));
  };

  const mapReportForPdf = (src: ComprehensiveAnalyticsReport): ComprehensiveAnalyticsReport => {
    if (!(classMergePrefs.enabled && classMergePrefs.applyToPdfs)) return src;
    return {
      ...src,
      subject_performance: src.subject_performance.map((s) => ({
        ...s,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, s.class_id, s.class_name),
      })),
      first_year_subjects: src.first_year_subjects.map((s) => ({
        ...s,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, s.class_id, s.class_name),
      })),
      second_year_subjects: src.second_year_subjects.map((s) => ({
        ...s,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, s.class_id, s.class_name),
      })),
      student_results: src.student_results.map((r) => ({
        ...r,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, r.class_id, r.class_name),
      })),
      teacher_progress: src.teacher_progress.map((tp) => ({
        ...tp,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, tp.class_id, tp.class_name),
      })),
    };
  };

  const roleTabs: Array<{ id: ReportTabId; label: string }> = useMemo(() => {
    if (user.role === 'TEACHER') {
      return [
        { id: 'overview', label: 'Subject Pass/Fail Stats' },
        { id: 'students', label: 'Student Marks & DMCs' },
        { id: 'progress', label: 'Progress Trends' },
        { id: 'history', label: 'Submission History' },
      ];
    }
    if (user.role === 'COLLEGE_CONTROLLER') {
      return [
        { id: 'overview', label: 'Consolidated & Year Comparison' },
        { id: 'first-year', label: 'First Year Report' },
        { id: 'second-year', label: 'Second Year Report' },
        { id: 'teachers', label: 'Teacher Progress' },
        { id: 'students', label: 'Student Marks & DMCs' },
        { id: 'progress', label: 'Progress Trends' },
        { id: 'forms', label: 'Forms & Pending Data' },
      ];
    }
    return [
      { id: 'colleges', label: 'All-College Consolidated & Rankings' },
      { id: 'overview', label: 'First vs Second Year' },
      { id: 'subjects', label: 'Subject Performance' },
      { id: 'students', label: 'Student Marks & DMCs' },
      { id: 'progress', label: 'Progress Trends' },
      { id: 'monitoring', label: 'Submission Monitoring & Pending' },
      { id: 'history', label: 'Examination History' },
      { id: 'forms', label: 'District Form Statistics' },
    ];
  }, [user.role]);

  const filteredStudents = useMemo(() => {
    if (!effectiveReport || activeTab !== 'students') return [];
    const q = studentSearch.trim().toLowerCase();
    if (!q) return effectiveReport.student_results;
    return effectiveReport.student_results.filter((s) => {
      const displayClass = classMergeModel.getDisplayName(s.class_id, s.class_name);
      return (
        s.roll_no.toLowerCase().includes(q) ||
        s.student_name.toLowerCase().includes(q) ||
        s.subject_name.toLowerCase().includes(q) ||
        s.class_name.toLowerCase().includes(q) ||
        displayClass.toLowerCase().includes(q)
      );
    });
  }, [effectiveReport, studentSearch, activeTab, classMergeModel]);

  const dmcCards = useMemo(
    () => (activeTab === 'students' ? groupStudentDmcCards(filteredStudents) : []),
    [filteredStudents, activeTab]
  );

  const totalDmcPages = Math.max(1, Math.ceil(dmcCards.length / DMC_PAGE_SIZE));
  const safeDmcPage = Math.min(dmcPage, totalDmcPages);
  const pagedDmcCards = useMemo(() => {
    const start = (safeDmcPage - 1) * DMC_PAGE_SIZE;
    return dmcCards.slice(start, start + DMC_PAGE_SIZE);
  }, [dmcCards, safeDmcPage]);

  useEffect(() => {
    setDmcPage(1);
  }, [studentSearch, report, studentViewMode]);

  useEffect(() => {
    if (studentViewMode !== 'dmc' || dmcCards.length === 0) return;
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
    const timer = window.setTimeout(() => preloadPdfDeps(), 1000);
    return () => window.clearTimeout(timer);
  }, [studentViewMode, dmcCards.length]);

  const loadCollegeBrandingMap = async (cards: StudentDmcCard[]) => {
    const brandingByCollege: Record<string, CollegeBrandingAssets> = {};
    const uniqueCollegeIds = Array.from(new Set(cards.map((c) => c.college_id).filter(Boolean)));
    const canUseControllerBranding =
      user.role === 'COLLEGE_CONTROLLER' ||
      user.role === 'SYSTEM_ADMIN' ||
      user.role === 'DISTRICT_FOCAL_PERSON';
    await Promise.allSettled(
      uniqueCollegeIds.map(async (cid) => {
        try {
          brandingByCollege[cid] = canUseControllerBranding
            ? await apiClient.getControllerBranding(cid)
            : await apiClient.getPublicCollegeBranding(cid);
        } catch {
          const cached = readCachedCollegeBranding(cid);
          if (cached) brandingByCollege[cid] = cached;
        }
      })
    );
    return brandingByCollege;
  };

  const handleExportDmcCards = async (cards: StudentDmcCard[]) => {
    if (cards.length === 0 || !report) return;
    setDmcExporting(true);
    try {
      const brandingByCollege = await loadCollegeBrandingMap(cards);
      await exportStudentDmcsPdf(mapCardsForPdf(cards), {
        preparedBy: user.full_name,
        batchLabel: report.selected_exam?.exam_code || 'Filtered',
        brandingByCollege,
      });
      apiClient
        .logReportExport({
          format: 'PDF',
          report_title:
            cards.length === 1
              ? `Student DMC (${cards[0].roll_no})`
              : `Student DMCs Batch (${cards.length} students)`,
          exam_id: report.selected_exam?.exam_id || 'ALL',
        })
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Student DMC PDF.');
    } finally {
      setDmcExporting(false);
    }
  };

  const handleExportGazetteCards = async () => {
    if (dmcCards.length === 0 || !report) return;
    setDmcExporting(true);
    try {
      const uniqueCollegeIds = Array.from(new Set(dmcCards.map((c) => c.college_id).filter(Boolean)));
      const brandingByCollege =
        uniqueCollegeIds.length === 1 ? await loadCollegeBrandingMap(dmcCards) : undefined;
      await exportCollegeGazettePdf(mapCardsForPdf(dmcCards), {
        collegeName: user.college_name || report.viewer.college_name || undefined,
        examTitle: report.selected_exam?.exam_title,
        examCode: report.selected_exam?.exam_code,
        academicSession: report.selected_exam?.academic_session,
        preparedBy: user.full_name,
        batchLabel: report.selected_exam?.exam_code || 'Gazette',
        brandingByCollege,
      });
      apiClient
        .logReportExport({
          format: 'PDF',
          report_title: `Result Gazette & Position Holders (${dmcCards.length} students)`,
          exam_id: report.selected_exam?.exam_id || 'ALL',
        })
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Result Gazette PDF.');
    } finally {
      setDmcExporting(false);
    }
  };

  const handleExportMeritExcel = async () => {
    if (dmcCards.length === 0 || !report) return;
    setDmcExporting(true);
    try {
      await exportMeritListExcel(mapCardsForPdf(dmcCards), {
        title: `${report.scope} MERIT LIST & POSITION HOLDERS`,
        examTitle: report.selected_exam?.exam_title,
        scopeName: user.college_name || report.viewer.college_name || 'District_Sargodha',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export Merit List Excel.');
    } finally {
      setDmcExporting(false);
    }
  };

  const handleExportTopCertificates = async () => {
    if (dmcCards.length === 0 || !report) return;
    const ranked = buildMeritRankings(dmcCards, { passedOnly: true });
    const top = ranked.filter((e) => e.rank <= 3);
    if (top.length === 0) {
      setError('No passed students match the current filter for Position Holder Certificates.');
      return;
    }
    setDmcExporting(true);
    try {
      const rankMap = new Map<string, { rank: number; scopeLabel: string }>();
      const scopeLabel = user.college_name || report.viewer.college_name || 'District Sargodha';
      top.forEach((e) => {
        rankMap.set(e.card.key, { rank: e.rank, scopeLabel });
      });
      const topCards = mapCardsForPdf(top.map((e) => e.card));
      const brandingByCollege = await loadCollegeBrandingMap(topCards);
      await exportPositionCertificatesPdf(topCards, {
        certificateKind: 'MERIT',
        batchLabel: report.selected_exam?.exam_code || 'Top_Positions',
        rankMap,
        brandingByCollege,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Position Certificates PDF.');
    } finally {
      setDmcExporting(false);
    }
  };

  const barChartItems = useMemo(() => {
    if (!effectiveReport) return [];
    if (effectiveReport.scope === 'DISTRICT' && effectiveReport.college_performance.length > 0 && activeTab === 'colleges') {
      return effectiveReport.college_performance.slice(0, 10).map((c) => ({
        id: c.college_id,
        label: c.college_name,
        sublabel: `Tehsil ${c.tehsil}`,
        value: c.pass_percentage,
        displayValue: `${c.pass_percentage.toFixed(1)}%`,
        detailText: `Rank #${c.rank} · Appeared: ${c.appeared} · Passed: ${c.passed} · Status: ${c.district_status}`,
        tone: (c.pass_percentage >= 70 ? 'emerald' : c.pass_percentage >= 50 ? 'navy' : 'amber') as
          | 'emerald'
          | 'navy'
          | 'amber',
      }));
    }

    return effectiveReport.subject_performance.slice(0, 10).map((s) => ({
      id: `${s.college_id}-${s.class_id}-${s.subject_id}-${s.teacher_id}`,
      label: `${s.subject_name} (${classMergeModel.getDisplayName(s.class_id, s.class_name)})`,
      sublabel: effectiveReport.scope === 'DISTRICT' ? s.college_name : s.teacher_name,
      value: s.pass_percentage,
      displayValue: `${s.pass_percentage.toFixed(1)}%`,
      detailText: `Appeared: ${s.appeared} · Passed: ${s.passed} · Failed: ${s.failed}${
        s.average_marks !== null ? ` · Avg: ${s.average_marks}` : ''
      }`,
      tone: (s.pass_percentage >= 70 ? 'emerald' : s.pass_percentage >= 50 ? 'navy' : 'amber') as
        | 'emerald'
        | 'navy'
        | 'amber',
    }));
  }, [effectiveReport, activeTab, classMergeModel]);

  const pieChartSlices = useMemo(() => {
    if (!effectiveReport) return [];
    return [
      { id: 'passed', label: 'Passed', value: effectiveReport.kpis.total_passed, color: '#15803D' },
      { id: 'failed', label: 'Failed', value: effectiveReport.kpis.total_failed, color: '#DC2626' },
      { id: 'absent', label: 'Absent', value: effectiveReport.kpis.total_absent, color: '#D97706' },
    ];
  }, [effectiveReport]);

  const handleResetFilters = () => {
    setFilters({});
    setSelectedClassFilter('');
    setStudentSearch('');
  };

  const scopeSubtitle =
    user.role === 'TEACHER'
      ? 'Teacher Reporting & Subject Result Analytics'
      : user.role === 'COLLEGE_CONTROLLER'
        ? `College Controller Analytics · ${user.college_name || 'Assigned College'}`
        : 'District Sargodha Examination & Data Collection Analytics';

  const renderSubjectRowsTable = (rows: AnalyticsSubjectPerformanceRow[], emptyText: string) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
            <th className="py-3 px-3 font-semibold">Subject</th>
            <th className="py-3 px-3 font-semibold">Class</th>
            {user.role !== 'TEACHER' ? <th className="py-3 px-3 font-semibold">Teacher</th> : null}
            {report?.scope === 'DISTRICT' ? <th className="py-3 px-3 font-semibold">College</th> : null}
            <th className="py-3 px-3 font-semibold text-right">Students</th>
            <th className="py-3 px-3 font-semibold text-right">Appeared</th>
            <th className="py-3 px-3 font-semibold text-right">Absent</th>
            <th className="py-3 px-3 font-semibold text-right">Passed</th>
            <th className="py-3 px-3 font-semibold text-right">Failed</th>
            <th className="py-3 px-3 font-semibold text-right">Avg Marks</th>
            <th className="py-3 px-3 font-semibold text-right">Pass %</th>
            <th className="py-3 px-3 font-semibold">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={12} className="py-8 text-center text-slate-500">
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((s) => (
              <tr
                key={`${s.exam_id}-${s.college_id}-${s.class_id}-${s.subject_id}-${s.teacher_id}`}
                className="hover:bg-slate-50"
              >
                <td className="py-2.5 px-3 font-medium text-slate-900">
                  {s.subject_code ? `${s.subject_code} · ` : ''}
                  {s.subject_name}
                </td>
                <td
                  className="py-2.5 px-3 text-slate-600"
                  title={
                    classMergeModel.getDisplayName(s.class_id, s.class_name) !== s.class_name
                      ? `Original record: ${s.class_name}`
                      : undefined
                  }
                >
                  {classMergeModel.getDisplayName(s.class_id, s.class_name)}
                </td>
                {user.role !== 'TEACHER' ? (
                  <td className="py-2.5 px-3 text-slate-700">{s.teacher_name}</td>
                ) : null}
                {report?.scope === 'DISTRICT' ? (
                  <td className="py-2.5 px-3 text-slate-700">{s.college_name}</td>
                ) : null}
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">{s.total_students}</td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">{s.appeared}</td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">{s.absent}</td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#15803D] font-semibold">
                  {s.passed}
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">{s.failed}</td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                  {s.average_marks !== null ? s.average_marks.toFixed(1) : '—'}
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                  {s.pass_percentage.toFixed(1)}%
                </td>
                <td className="py-2.5 px-3 font-mono text-[11px] font-medium text-slate-700">
                  {s.workflow_status}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header & Export Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#15803D] uppercase tracking-wider">
              HED Academic Wing · District Sargodha
            </p>
            <h2 className="mt-1 text-xl sm:text-2xl font-semibold text-slate-900">
              Reports &amp; Analytics
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-600">{scopeSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadReport(filters)}
              disabled={loading}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={!report || loading}
              onClick={() => {
                if (!report) return;
                void exportComprehensiveReportExcel(report, 'csv');
                apiClient
                  .logReportExport({
                    format: 'CSV',
                    report_title: `${report.scope} Analytics Report`,
                    exam_id: report.selected_exam?.exam_id || 'ALL',
                  })
                  .catch(() => {});
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              disabled={!report || loading}
              onClick={() => {
                if (!report) return;
                void exportComprehensiveReportExcel(report, 'xlsx');
                apiClient
                  .logReportExport({
                    format: 'XLSX',
                    report_title: `${report.scope} Analytics Report`,
                    exam_id: report.selected_exam?.exam_id || 'ALL',
                  })
                  .catch(() => {});
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#15803D] bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel XLSX
            </button>
            <button
              type="button"
              disabled={!report || loading}
              onClick={() => {
                if (!effectiveReport) return;
                void exportComprehensiveReportPdf(mapReportForPdf(effectiveReport));
                apiClient
                  .logReportExport({
                    format: 'PDF',
                    report_title: `${effectiveReport.scope} Analytics Report`,
                    exam_id: effectiveReport.selected_exam?.exam_id || 'ALL',
                  })
                  .catch(() => {});
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              Official Govt PDF
            </button>
          </div>
        </div>

        {/* 8-Filter Control Grid */}
        <div className="mt-5 pt-5 border-t border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Filter className="h-3.5 w-3.5 text-[#0F294A]" />
              Report Filters
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0 ? (
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50">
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
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Filters
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* 1. Examination */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Examination
              </label>
              <select
                aria-label="Filter by Examination"
                value={filters.exam_id ?? report?.applied_filters.exam_id ?? 'ALL'}
                onChange={(e) => setFilters((f) => ({ ...f, exam_id: e.target.value }))}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                <option value="ALL">All Examinations</option>
                {(report?.filter_options.exams || []).map((ex) => (
                  <option key={ex.exam_id} value={ex.exam_id}>
                    {ex.exam_title} ({ex.academic_session})
                  </option>
                ))}
              </select>
            </div>

            {/* 2. College */}
            {user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON' ? (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  College
                </label>
                <select
                  aria-label="Filter by College"
                  value={filters.college_id || ''}
                  onChange={(e) =>
                    setFilters((f) => ({ ...f, college_id: e.target.value || undefined, teacher_id: undefined }))
                  }
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                >
                  <option value="">All Colleges</option>
                  {(report?.filter_options.colleges || []).map((c) => (
                    <option key={c.college_id} value={c.college_id}>
                      {c.college_name} ({c.college_code})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {/* 3. Tehsil */}
            {user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON' ? (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Tehsil
                </label>
                <select
                  aria-label="Filter by Tehsil"
                  value={filters.tehsil || ''}
                  onChange={(e) => setFilters((f) => ({ ...f, tehsil: e.target.value || undefined }))}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                >
                  <option value="">All Tehsils</option>
                  {(report?.filter_options.tehsils || []).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {/* 4. Class */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Class
              </label>
              <select
                aria-label="Filter by Class"
                value={
                  selectedClassFilter
                    ? classMergeModel.primaryClassIdByClassId.get(selectedClassFilter) || selectedClassFilter
                    : ''
                }
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedClassFilter(nextId);
                  if (!nextId) {
                    setFilters((f) => ({ ...f, class_id: undefined }));
                    return;
                  }
                  const memberIds = classMergeModel.getMemberIdsForClassId(nextId);
                  if (classMergeModel.enabled && memberIds.length > 1) {
                    // Fetch all spelling variants from backend and filter client-side
                    setFilters((f) => ({ ...f, class_id: undefined }));
                  } else {
                    setFilters((f) => ({ ...f, class_id: nextId }));
                  }
                }}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                <option value="">All Classes</option>
                {classFilterOptions.map((cl) => (
                  <option key={cl.class_id} value={cl.class_id}>
                    {cl.display_name} ({cl.year_level === 2 ? '2nd Year' : '1st Year'})
                    {cl.is_merged ? ` · ${cl.merged_count} merged` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* 5. Subject */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Subject
              </label>
              <select
                aria-label="Filter by Subject"
                value={filters.subject_id || ''}
                onChange={(e) => setFilters((f) => ({ ...f, subject_id: e.target.value || undefined }))}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                <option value="">All Subjects</option>
                {(report?.filter_options.subjects || []).map((sub) => (
                  <option key={sub.subject_id} value={sub.subject_id}>
                    {sub.subject_code ? `${sub.subject_code} · ` : ''}
                    {sub.subject_name}
                  </option>
                ))}
              </select>
            </div>

            {/* 6. Teacher */}
            {user.role !== 'TEACHER' ? (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Teacher
                </label>
                <select
                  aria-label="Filter by Teacher"
                  value={filters.teacher_id || ''}
                  onChange={(e) => setFilters((f) => ({ ...f, teacher_id: e.target.value || undefined }))}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                >
                  <option value="">All Teachers</option>
                  {(report?.filter_options.teachers || []).map((t) => (
                    <option key={t.teacher_id} value={t.teacher_id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {/* 7. Submission Status */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Submission Status
              </label>
              <select
                aria-label="Filter by Submission Status"
                value={filters.status || ''}
                onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value || undefined }))}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                <option value="">All Statuses</option>
                {(report?.filter_options.statuses || []).map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            {/* 8. Date Range */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  From Date
                </label>
                <input
                  type="date"
                  aria-label="Filter From Date"
                  value={filters.date_from || ''}
                  onChange={(e) => setFilters((f) => ({ ...f, date_from: e.target.value || undefined }))}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  To Date
                </label>
                <input
                  type="date"
                  aria-label="Filter To Date"
                  value={filters.date_to || ''}
                  onChange={(e) => setFilters((f) => ({ ...f, date_to: e.target.value || undefined }))}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">
            {user.role === 'TEACHER' ? 'Evaluated Students' : 'Unique Registered Students'}
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {loading || !effectiveReport ? '—' : effectiveReport.kpis.unique_students}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Appeared: {effectiveReport?.kpis.total_appeared ?? 0} · Absent: {effectiveReport?.kpis.total_absent ?? 0}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Overall Pass Percentage</p>
          <p className="mt-2 text-2xl font-semibold text-[#15803D] font-mono tabular-nums">
            {loading || !effectiveReport ? '—' : `${effectiveReport.kpis.pass_percentage.toFixed(1)}%`}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Passed: {effectiveReport?.kpis.total_passed ?? 0} · Failed: {effectiveReport?.kpis.total_failed ?? 0}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">
            {effectiveReport?.scope === 'DISTRICT' ? 'College Submissions' : 'Result Submissions'}
          </p>
          <p className="mt-2 text-2xl font-semibold text-[#0F294A] font-mono tabular-nums">
            {loading || !effectiveReport ? '—' : effectiveReport.kpis.total_submissions}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Approved / Accepted: {effectiveReport?.kpis.approved_or_accepted ?? 0}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">
            {user.role === 'TEACHER' ? 'Subject Sheets Listed' : 'Pending Actions & Forms'}
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {loading || !effectiveReport
              ? '—'
              : user.role === 'TEACHER'
                ? effectiveReport.subject_performance.length
                : effectiveReport.kpis.pending_count}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            {user.role === 'TEACHER'
              ? `Student Rows: ${effectiveReport?.student_results.length ?? 0}`
              : `Forms Completion: ${effectiveReport?.kpis.forms_completion_percentage ?? 0}%`}
          </p>
        </div>
      </section>

      {/* Interactive Database-Backed Charts */}
      {effectiveReport ? (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <HorizontalBarChart
            title={
              effectiveReport.scope === 'DISTRICT' && activeTab === 'colleges'
                ? 'Top College Pass Percentages'
                : 'Subject-Wise Pass Percentage'
            }
            subtitle="Calculated from live submitted & draft marks records"
            items={barChartItems}
          />
          <DonutPieChart
            title="Candidate Pass / Fail / Absent Split"
            subtitle="Across filtered examination subject entries"
            slices={pieChartSlices}
            centerValue={`${effectiveReport.kpis.pass_percentage.toFixed(1)}%`}
            centerLabel="Pass Rate"
          />
          <YearComparisonChart comparison={effectiveReport.year_comparison} />
        </section>
      ) : null}

      {/* Role-Specific Report Tabs & Data Tables */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="border-b border-slate-200 px-4 sm:px-6 flex items-center gap-1 overflow-x-auto">
          {roleTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors ${
                  active
                    ? 'border-[#0F294A] text-[#0F294A]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="p-4 sm:p-6">
          {activeTab === 'progress' ? (
            <StudentProgressPanel
              collegeId={
                user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON'
                  ? filters.college_id
                  : undefined
              }
              showCollegeColumn={
                user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON'
              }
            />
          ) : loading || !report ? (
            <div className="py-10 text-center text-sm text-slate-500">Generating report from live records...</div>
          ) : (
            <>
              {/* DISTRICT: College Consolidated & Rankings */}
              {activeTab === 'colleges' && report.scope === 'DISTRICT' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                        <th className="py-3 px-3 font-semibold">Rank</th>
                        <th className="py-3 px-3 font-semibold">Code</th>
                        <th className="py-3 px-3 font-semibold">College Name</th>
                        <th className="py-3 px-3 font-semibold">Tehsil</th>
                        <th className="py-3 px-3 font-semibold text-right">Unique Students</th>
                        <th className="py-3 px-3 font-semibold text-right">Appeared</th>
                        <th className="py-3 px-3 font-semibold text-right">Passed</th>
                        <th className="py-3 px-3 font-semibold text-right">Failed</th>
                        <th className="py-3 px-3 font-semibold text-right">Pass %</th>
                        <th className="py-3 px-3 font-semibold text-right">Approved Subj.</th>
                        <th className="py-3 px-3 font-semibold">District Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.college_performance.length === 0 ? (
                        <tr>
                          <td colSpan={11} className="py-8 text-center text-slate-500">
                            No college records match the selected filters.
                          </td>
                        </tr>
                      ) : (
                        report.college_performance.map((c) => (
                          <tr key={c.college_id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-[#0F294A]">
                              #{c.rank}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-600">{c.college_code}</td>
                            <td className="py-2.5 px-3 font-medium text-slate-900">{c.college_name}</td>
                            <td className="py-2.5 px-3 text-slate-600">{c.tehsil}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {c.unique_registered_students}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{c.appeared}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#15803D] font-semibold">
                              {c.passed}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">
                              {c.failed}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {c.pass_percentage.toFixed(1)}%
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {c.approved_subjects}/{c.total_assigned_subjects}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] font-medium text-slate-700">
                              {c.district_status}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {/* OVERVIEW (Teacher Pass/Fail, Controller Consolidated, District Year Comparison) */}
              {activeTab === 'overview' ? (
                <div className="space-y-6">
                  {user.role !== 'TEACHER' ? (
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 mb-3">
                        First Year (HSSC-I) vs. Second Year (HSSC-II) Summary
                      </h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                              <th className="py-3 px-3 font-semibold">Academic Year</th>
                              <th className="py-3 px-3 font-semibold text-right">Unique Students</th>
                              <th className="py-3 px-3 font-semibold text-right">Subject Entries</th>
                              <th className="py-3 px-3 font-semibold text-right">Appeared</th>
                              <th className="py-3 px-3 font-semibold text-right">Absent</th>
                              <th className="py-3 px-3 font-semibold text-right">Passed</th>
                              <th className="py-3 px-3 font-semibold text-right">Failed</th>
                              <th className="py-3 px-3 font-semibold text-right">Pass %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {[report.year_comparison.first_year, report.year_comparison.second_year].map((yr) => (
                              <tr key={yr.label} className="hover:bg-slate-50">
                                <td className="py-2.5 px-3 font-semibold text-slate-900">{yr.label}</td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                  {yr.unique_students}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                  {yr.subject_entries}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums">{yr.appeared}</td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                                  {yr.absent}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#15803D] font-semibold">
                                  {yr.passed}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">
                                  {yr.failed}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                                  {yr.pass_percentage.toFixed(1)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 mb-3">
                      Subject-Wise Result Summary
                    </h3>
                    {renderSubjectRowsTable(
                      (effectiveReport || report).subject_performance,
                      'No subject result submissions match the selected filters.'
                    )}
                  </div>
                </div>
              ) : null}

              {/* CONTROLLER: First Year Report */}
              {activeTab === 'first-year' ? (
                renderSubjectRowsTable(
                  (effectiveReport || report).first_year_subjects,
                  'No First Year (HSSC-I) subject results found for the selected filters.'
                )
              ) : null}

              {/* CONTROLLER: Second Year Report */}
              {activeTab === 'second-year' ? (
                renderSubjectRowsTable(
                  (effectiveReport || report).second_year_subjects,
                  'No Second Year (HSSC-II) subject results found for the selected filters.'
                )
              ) : null}

              {/* DISTRICT: Subject Performance */}
              {activeTab === 'subjects' ? (
                renderSubjectRowsTable(
                  (effectiveReport || report).subject_performance,
                  'No subject performance rows found for the selected filters.'
                )
              ) : null}

              {/* Individual Student Marks & Printable DMC Cards */}
              {activeTab === 'students' ? (
                <div className="space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                    <div className="relative w-full lg:w-80">
                      <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Search by roll no, student name, or subject..."
                        className="w-full min-h-[44px] pl-9 pr-3 rounded-lg border border-slate-300 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                        <button
                          type="button"
                          onClick={() => setStudentViewMode('dmc')}
                          className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                            studentViewMode === 'dmc'
                              ? 'bg-white text-[#0F294A] shadow-xs border border-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Student DMC Cards ({dmcCards.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setStudentViewMode('rows')}
                          className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                            studentViewMode === 'rows'
                              ? 'bg-white text-[#0F294A] shadow-xs border border-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Subject Rows ({filteredStudents.length})
                        </button>
                      </div>

                      {user.role !== 'TEACHER' ? (
                        <>
                          <button
                            type="button"
                            disabled={dmcCards.length === 0 || dmcExporting}
                            onClick={() => void handleExportMeritExcel()}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#15803D] bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100 disabled:opacity-50"
                          >
                            <FileSpreadsheet className="h-3.5 w-3.5" />
                            Merit Excel
                          </button>
                          <button
                            type="button"
                            disabled={dmcCards.length === 0 || dmcExporting}
                            onClick={() => void handleExportTopCertificates()}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-600 bg-amber-50 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <Award className="h-3.5 w-3.5" />
                            Top 3 Certificates
                          </button>
                          <button
                            type="button"
                            disabled={dmcCards.length === 0 || dmcExporting}
                            onClick={() => void handleExportGazetteCards()}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Trophy className="h-3.5 w-3.5" />
                            Gazette &amp; Merit PDF
                          </button>
                        </>
                      ) : null}

                      <button
                        type="button"
                        disabled={dmcCards.length === 0 || dmcExporting}
                        onClick={() => void handleExportDmcCards(dmcCards.slice(0, 250))}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        {dmcExporting
                          ? 'Generating PDF...'
                          : `Print All Filtered DMCs (${Math.min(dmcCards.length, 250)})`}
                      </button>
                    </div>
                  </div>

                  {studentViewMode === 'dmc' ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                            <th className="py-3 px-3 font-semibold">Roll No</th>
                            <th className="py-3 px-3 font-semibold">Student &amp; Father Name</th>
                            <th className="py-3 px-3 font-semibold">Class &amp; Exam</th>
                            <th className="py-3 px-3 font-semibold text-right">Subjects</th>
                            <th className="py-3 px-3 font-semibold text-right">Total Marks</th>
                            <th className="py-3 px-3 font-semibold text-right">% / Grade</th>
                            <th className="py-3 px-3 font-semibold">Result</th>
                            <th className="py-3 px-3 font-semibold text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dmcCards.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="py-8 text-center text-slate-500">
                                No student result records match the current filters.
                              </td>
                            </tr>
                          ) : (
                            pagedDmcCards.map((card) => (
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
                                <td className="py-2.5 px-3 text-slate-700">
                                  <span
                                    className="font-medium"
                                    title={
                                      classMergeModel.getDisplayName(card.class_id, card.class_name) !==
                                      card.class_name
                                        ? `Original record: ${card.class_name}`
                                        : undefined
                                    }
                                  >
                                    {classMergeModel.getDisplayName(card.class_id, card.class_name)}
                                  </span>
                                  <span className="block text-[11px] text-slate-500">
                                    {card.exam_title}
                                  </span>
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
                                    {getDmcResultLabel(card)}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  <button
                                    type="button"
                                    disabled={dmcExporting}
                                    onClick={() => void handleExportDmcCards([card])}
                                    className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#0F294A] bg-white text-[11px] font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                                  >
                                    <Printer className="h-3 w-3" />
                                    Print DMC
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                      {totalDmcPages > 1 ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 border-t border-slate-200 bg-slate-50 text-xs text-slate-600">
                          <span>
                            Showing {(safeDmcPage - 1) * DMC_PAGE_SIZE + 1}–
                            {Math.min(safeDmcPage * DMC_PAGE_SIZE, dmcCards.length)} of{' '}
                            {dmcCards.length} students
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={safeDmcPage <= 1}
                              onClick={() => setDmcPage((p) => Math.max(1, p - 1))}
                              className="min-h-[34px] px-3 rounded-md border border-slate-300 bg-white font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                            >
                              Previous
                            </button>
                            <span className="font-mono tabular-nums text-slate-700">
                              {safeDmcPage} / {totalDmcPages}
                            </span>
                            <button
                              type="button"
                              disabled={safeDmcPage >= totalDmcPages}
                              onClick={() => setDmcPage((p) => Math.min(totalDmcPages, p + 1))}
                              className="min-h-[34px] px-3 rounded-md border border-slate-300 bg-white font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                            <th className="py-3 px-3 font-semibold">Roll No</th>
                            <th className="py-3 px-3 font-semibold">Student Name</th>
                            <th className="py-3 px-3 font-semibold">Class</th>
                            <th className="py-3 px-3 font-semibold">Subject</th>
                            <th className="py-3 px-3 font-semibold text-right">Marks</th>
                            <th className="py-3 px-3 font-semibold text-right">Max</th>
                            <th className="py-3 px-3 font-semibold">Result</th>
                            <th className="py-3 px-3 font-semibold">Submission</th>
                            <th className="py-3 px-3 font-semibold">Remark</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredStudents.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="py-8 text-center text-slate-500">
                                No student marks entries match the current filters.
                              </td>
                            </tr>
                          ) : (
                            filteredStudents.slice(0, 250).map((r) => (
                              <tr key={r.result_id} className="hover:bg-slate-50">
                                <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">{r.roll_no}</td>
                                <td className="py-2.5 px-3 font-medium text-slate-900">
                                  {r.student_name}
                                  {r.father_name ? (
                                    <span className="block text-[11px] text-slate-500">S/O {r.father_name}</span>
                                  ) : null}
                                </td>
                                <td
                                  className="py-2.5 px-3 text-slate-600"
                                  title={
                                    classMergeModel.getDisplayName(r.class_id, r.class_name) !== r.class_name
                                      ? `Original record: ${r.class_name}`
                                      : undefined
                                  }
                                >
                                  {classMergeModel.getDisplayName(r.class_id, r.class_name)}
                                </td>
                                <td className="py-2.5 px-3 text-slate-700">{r.subject_name}</td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                                  {r.is_absent ? 'ABSENT' : r.marks_obtained ?? '—'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                                  {r.max_marks}
                                </td>
                                <td
                                  className={`py-2.5 px-3 font-mono font-semibold ${
                                    r.computed_status === 'PASS'
                                      ? 'text-[#15803D]'
                                      : r.computed_status === 'ABSENT'
                                        ? 'text-amber-700'
                                        : 'text-red-700'
                                  }`}
                                >
                                  {r.computed_status}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                                  {r.submission_status}
                                </td>
                                <td className="py-2.5 px-3 text-slate-600">{r.teacher_remark || '—'}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : null}

              {/* CONTROLLER: Teacher Submission Progress */}
              {activeTab === 'teachers' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                        <th className="py-3 px-3 font-semibold">Teacher</th>
                        <th className="py-3 px-3 font-semibold">Class</th>
                        <th className="py-3 px-3 font-semibold">Subject</th>
                        <th className="py-3 px-3 font-semibold">Examination</th>
                        <th className="py-3 px-3 font-semibold">Status</th>
                        <th className="py-3 px-3 font-semibold text-right">Appeared</th>
                        <th className="py-3 px-3 font-semibold text-right">Pass %</th>
                        <th className="py-3 px-3 font-semibold">Submitted At</th>
                        <th className="py-3 px-3 font-semibold">Controller Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(effectiveReport || report).teacher_progress.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-8 text-center text-slate-500">
                            No teacher assignment progress rows match the selected filters.
                          </td>
                        </tr>
                      ) : (
                        (effectiveReport || report).teacher_progress.map((tp) => (
                          <tr
                            key={`${tp.exam_id}-${tp.assignment_id}`}
                            className="hover:bg-slate-50"
                          >
                            <td className="py-2.5 px-3 font-medium text-slate-900">
                              {tp.teacher_name}
                              <span className="block text-[11px] text-slate-500">{tp.designation}</span>
                            </td>
                            <td
                              className="py-2.5 px-3 text-slate-600"
                              title={
                                classMergeModel.getDisplayName(tp.class_id, tp.class_name) !== tp.class_name
                                  ? `Original record: ${tp.class_name}`
                                  : undefined
                              }
                            >
                              {classMergeModel.getDisplayName(tp.class_id, tp.class_name)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-800">{tp.subject_name}</td>
                            <td className="py-2.5 px-3 text-slate-600">{tp.exam_title}</td>
                            <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-slate-800">
                              {tp.workflow_status}
                              {tp.version_no > 0 ? ` (v${tp.version_no})` : ''}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{tp.appeared}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                              {tp.pass_percentage.toFixed(1)}%
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-500">
                              {tp.submitted_at ? tp.submitted_at.slice(0, 10) : 'Pending'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">{tp.remarks || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {/* TEACHER Submission History OR DISTRICT Examination History */}
              {activeTab === 'history' ? (
                user.role === 'TEACHER' ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                          <th className="py-3 px-3 font-semibold">Examination</th>
                          <th className="py-3 px-3 font-semibold">Class</th>
                          <th className="py-3 px-3 font-semibold">Subject</th>
                          <th className="py-3 px-3 font-semibold">Workflow Status</th>
                          <th className="py-3 px-3 font-semibold text-right">Version</th>
                          <th className="py-3 px-3 font-semibold text-right">Pass %</th>
                          <th className="py-3 px-3 font-semibold">Submitted At</th>
                          <th className="py-3 px-3 font-semibold">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(effectiveReport || report).teacher_progress.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-slate-500">
                              No submission history records found.
                            </td>
                          </tr>
                        ) : (
                          (effectiveReport || report).teacher_progress.map((tp) => (
                            <tr key={`${tp.exam_id}-${tp.assignment_id}`} className="hover:bg-slate-50">
                              <td className="py-2.5 px-3 font-medium text-slate-900">{tp.exam_title}</td>
                              <td
                                className="py-2.5 px-3 text-slate-600"
                                title={
                                  classMergeModel.getDisplayName(tp.class_id, tp.class_name) !== tp.class_name
                                    ? `Original record: ${tp.class_name}`
                                    : undefined
                                }
                              >
                                {classMergeModel.getDisplayName(tp.class_id, tp.class_name)}
                              </td>
                              <td className="py-2.5 px-3 text-slate-800">{tp.subject_name}</td>
                              <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">
                                {tp.workflow_status}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                {tp.version_no > 0 ? `v${tp.version_no}` : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                                {tp.pass_percentage.toFixed(1)}%
                              </td>
                              <td className="py-2.5 px-3 font-mono text-slate-500">
                                {tp.submitted_at ? tp.submitted_at.slice(0, 16).replace('T', ' ') : 'Not submitted'}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600">{tp.remarks || '—'}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                          <th className="py-3 px-3 font-semibold">Code</th>
                          <th className="py-3 px-3 font-semibold">Examination Title</th>
                          <th className="py-3 px-3 font-semibold">Session</th>
                          <th className="py-3 px-3 font-semibold">Status</th>
                          <th className="py-3 px-3 font-semibold text-right">Submitted</th>
                          <th className="py-3 px-3 font-semibold text-right">Accepted</th>
                          <th className="py-3 px-3 font-semibold text-right">Returned</th>
                          <th className="py-3 px-3 font-semibold text-right">Appeared</th>
                          <th className="py-3 px-3 font-semibold text-right">Pass %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.exam_history.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="py-8 text-center text-slate-500">
                              No historical examinations recorded.
                            </td>
                          </tr>
                        ) : (
                          report.exam_history.map((ex) => (
                            <tr key={ex.exam_id} className="hover:bg-slate-50">
                              <td className="py-2.5 px-3 font-mono text-slate-600">{ex.exam_code}</td>
                              <td className="py-2.5 px-3 font-medium text-slate-900">{ex.exam_title}</td>
                              <td className="py-2.5 px-3 font-mono text-slate-600">{ex.academic_session}</td>
                              <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">{ex.status}</td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                {ex.colleges_submitted}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#15803D] font-semibold">
                                {ex.colleges_accepted}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                                {ex.colleges_returned}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                {ex.total_appeared}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                                {ex.pass_percentage.toFixed(1)}%
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}

              {/* DISTRICT: Submission Monitoring & Pending Items */}
              {activeTab === 'monitoring' ? (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 mb-3">
                      Pending College Result Submissions &amp; Open Form Collections
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                            <th className="py-3 px-3 font-semibold">Category</th>
                            <th className="py-3 px-3 font-semibold">Item</th>
                            <th className="py-3 px-3 font-semibold">Assigned College / Entity</th>
                            <th className="py-3 px-3 font-semibold">Context</th>
                            <th className="py-3 px-3 font-semibold">Status</th>
                            <th className="py-3 px-3 font-semibold">Deadline</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {report.pending_items.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-slate-500">
                                All monitored submissions and forms are up to date.
                              </td>
                            </tr>
                          ) : (
                            report.pending_items.map((p, idx) => (
                              <tr key={`${p.item_type}-${p.reference_id}-${idx}`} className="hover:bg-slate-50">
                                <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-[#0F294A]">
                                  {p.item_type}
                                </td>
                                <td className="py-2.5 px-3 font-medium text-slate-900">{p.title}</td>
                                <td className="py-2.5 px-3 text-slate-700">{p.assigned_to}</td>
                                <td className="py-2.5 px-3 text-slate-600">{p.context}</td>
                                <td className="py-2.5 px-3 font-mono font-semibold text-amber-700">
                                  {p.status}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-slate-500">
                                  {p.deadline ? p.deadline.slice(0, 10) : '—'}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* CONTROLLER & DISTRICT: Dynamic Form Reports & Pending Data */}
              {activeTab === 'forms' ? (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 mb-3">
                      Dynamic Form Response Completion Report
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                            <th className="py-3 px-3 font-semibold">Form Title</th>
                            <th className="py-3 px-3 font-semibold">Scope</th>
                            <th className="py-3 px-3 font-semibold">Status</th>
                            <th className="py-3 px-3 font-semibold text-right">Assigned</th>
                            <th className="py-3 px-3 font-semibold text-right">Submitted</th>
                            <th className="py-3 px-3 font-semibold text-right">Drafts</th>
                            <th className="py-3 px-3 font-semibold text-right">Pending</th>
                            <th className="py-3 px-3 font-semibold text-right">Completion %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {report.form_reports.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="py-8 text-center text-slate-500">
                                No dynamic form campaigns recorded for this scope.
                              </td>
                            </tr>
                          ) : (
                            report.form_reports.map((f) => (
                              <tr key={f.form_id} className="hover:bg-slate-50">
                                <td className="py-2.5 px-3 font-medium text-slate-900">
                                  {f.title}
                                  {f.owner_college_name ? (
                                    <span className="block text-[11px] text-slate-500">{f.owner_college_name}</span>
                                  ) : null}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                                  {f.scope_level}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">{f.status}</td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                  {f.total_assigned}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#15803D] font-semibold">
                                  {f.total_submitted}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                                  {f.total_drafts}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 font-semibold">
                                  {f.total_pending}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                                  {f.completion_percentage.toFixed(1)}%
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {user.role === 'COLLEGE_CONTROLLER' ? (
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 mb-3">
                        Pending Data Collection &amp; Unsubmitted Result Sheets
                      </h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
                              <th className="py-3 px-3 font-semibold">Type</th>
                              <th className="py-3 px-3 font-semibold">Title</th>
                              <th className="py-3 px-3 font-semibold">Assigned To</th>
                              <th className="py-3 px-3 font-semibold">Context</th>
                              <th className="py-3 px-3 font-semibold">Status</th>
                              <th className="py-3 px-3 font-semibold">Deadline</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {report.pending_items.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-8 text-center text-slate-500">
                                  No pending teacher sheets or form responses.
                                </td>
                              </tr>
                            ) : (
                              report.pending_items.map((p, idx) => (
                                <tr key={`${p.item_type}-${p.reference_id}-${idx}`} className="hover:bg-slate-50">
                                  <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-[#0F294A]">
                                    {p.item_type}
                                  </td>
                                  <td className="py-2.5 px-3 font-medium text-slate-900">{p.title}</td>
                                  <td className="py-2.5 px-3 text-slate-700">{p.assigned_to}</td>
                                  <td className="py-2.5 px-3 text-slate-600">{p.context}</td>
                                  <td className="py-2.5 px-3 font-mono font-semibold text-amber-700">
                                    {p.status}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-slate-500">
                                    {p.deadline ? p.deadline.slice(0, 10) : '—'}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
