import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FolderDown,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  exportCollegeGazettePdf,
  exportStudentDmcsPdf,
  getDmcResultLabel,
  groupStudentDmcCards,
  preloadPdfDeps,
  type StudentDmcCard,
} from '../../services/reportExport';
import {
  exportMeritListExcel,
  exportPositionCertificatesPdf,
} from '../../services/certificateHallExport';
import { readCachedCollegeBranding } from '../../utils/brandingImages';
import {
  buildClassMergeModel,
  formatClassNameForPdf,
  readCollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import type {
  AuthUser,
  ClassRecord,
  CollegeBrandingAssets,
  CollegeRecord,
  ExaminationRecord,
} from '../../types/domain';

interface GazetteDmcStudioPanelProps {
  currentUser: AuthUser;
}

export function GazetteDmcStudioPanel({ currentUser }: GazetteDmcStudioPanelProps) {
  const isDistrict =
    currentUser.role === 'SYSTEM_ADMIN' || currentUser.role === 'DISTRICT_FOCAL_PERSON';

  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [colleges, setColleges] = useState<CollegeRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [selectedCollegeId, setSelectedCollegeId] = useState(currentUser.college_id || '');

  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingResults, setLoadingResults] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [allCards, setAllCards] = useState<StudentDmcCard[]>([]);
  const [branding, setBranding] = useState<CollegeBrandingAssets | null>(null);

  // Filters
  const [yearFilter, setYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PASS' | 'FAIL' | 'ABSENT'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());

  // Print Options
  const [includeQrCode, setIncludeQrCode] = useState(true);
  const [includeClassSummary, setIncludeClassSummary] = useState(true);
  const [includePositionHolders, setIncludePositionHolders] = useState(true);
  const [pageBreakPerClass, setPageBreakPerClass] = useState(false);
  const [normalizePdfLabels, setNormalizePdfLabels] = useState(true);

  const activeCollegeId = selectedCollegeId || currentUser.college_id || '';
  const activeCollege = useMemo(
    () => colleges.find((c) => c.college_id === activeCollegeId) || null,
    [colleges, activeCollegeId]
  );
  const activeExam = useMemo(
    () => exams.find((e) => e.exam_id === selectedExamId) || null,
    [exams, selectedExamId]
  );
  const activeCollegeName =
    activeCollege?.college_name ||
    currentUser.college_name ||
    allCards[0]?.college_name ||
    activeCollegeId ||
    'All Sargodha Colleges';

  const classMergePrefs = useMemo(
    () => readCollegeClassMergePrefs(activeCollegeId || null),
    [activeCollegeId]
  );
  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, classMergePrefs, new Map()),
    [classes, classMergePrefs]
  );

  // Initial metadata load
  useEffect(() => {
    let active = true;
    setLoadingInit(true);
    void preloadPdfDeps();
    Promise.all([
      apiClient.listExaminations().catch(() => [] as ExaminationRecord[]),
      isDistrict
        ? apiClient.listColleges().catch(() => [] as CollegeRecord[])
        : Promise.resolve([] as CollegeRecord[]),
      apiClient.listClasses().catch(() => [] as ClassRecord[]),
    ])
      .then(([examRows, collegeRows, classRows]) => {
        if (!active) return;
        setExams(examRows);
        setClasses(classRows);
        if (isDistrict) {
          setColleges(collegeRows);
          setSelectedCollegeId((prev) => prev || collegeRows[0]?.college_id || '');
        }
        setSelectedExamId((prev) => {
          if (prev && examRows.some((e) => e.exam_id === prev)) return prev;
          const lockedOrActive =
            examRows.find((e) => e.status === 'LOCKED' || e.status === 'CLOSED') ||
            examRows.find((e) => e.status === 'ACTIVE');
          return lockedOrActive?.exam_id || examRows[0]?.exam_id || '';
        });
      })
      .finally(() => {
        if (active) setLoadingInit(false);
      });
    return () => {
      active = false;
    };
  }, [isDistrict]);

  // Load branding assets for active college
  const loadCollegeBranding = useCallback(async (cid: string): Promise<CollegeBrandingAssets | null> => {
    if (!cid) return null;
    try {
      const assets = isDistrict
        ? await apiClient.getPublicCollegeBranding(cid)
        : await apiClient.getControllerBranding(cid);
      setBranding(assets);
      return assets;
    } catch {
      const cached = readCachedCollegeBranding(cid);
      setBranding(cached || null);
      return cached || null;
    }
  }, [isDistrict]);

  const loadCards = useCallback(async () => {
    if (!selectedExamId) {
      setAllCards([]);
      return;
    }
    setLoadingResults(true);
    setError(null);
    setSelectedKeys(new Set());
    try {
      const analytics = await apiClient.getAnalyticsReport({
        exam_id: selectedExamId,
        college_id: activeCollegeId || undefined,
      });
      const grouped = groupStudentDmcCards(analytics.student_results || []);
      setAllCards(grouped);
      if (activeCollegeId) {
        await loadCollegeBranding(activeCollegeId);
      } else {
        setBranding(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load examination results for printing.');
      setAllCards([]);
    } finally {
      setLoadingResults(false);
    }
  }, [selectedExamId, activeCollegeId, loadCollegeBranding]);

  useEffect(() => {
    if (!loadingInit && selectedExamId) {
      void loadCards();
    }
  }, [loadingInit, selectedExamId, activeCollegeId, loadCards]);

  const classOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string; year_level: 1 | 2 }>();
    allCards.forEach((c) => {
      if (yearFilter !== 'ALL' && String(c.year_level) !== yearFilter) return;
      const label = normalizePdfLabels
        ? classMergeModel.getDisplayName(c.class_id, c.class_name)
        : c.class_name;
      if (!map.has(c.class_id)) {
        map.set(c.class_id, { id: c.class_id, label, year_level: c.year_level });
      }
    });
    return Array.from(map.values()).sort(
      (a, b) => a.year_level - b.year_level || a.label.localeCompare(b.label)
    );
  }, [allCards, yearFilter, normalizePdfLabels, classMergeModel]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...allCards]
      .filter((c) => {
        if (yearFilter !== 'ALL' && String(c.year_level) !== yearFilter) return false;
        if (classFilter !== 'ALL' && c.class_id !== classFilter) return false;
        if (statusFilter !== 'ALL' && c.overall_status !== statusFilter) return false;
        if (!q) return true;
        const hay = `${c.roll_no} ${c.student_name} ${c.father_name} ${c.class_name}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        if (a.year_level !== b.year_level) return a.year_level - b.year_level;
        const cc = a.class_name.localeCompare(b.class_name);
        if (cc !== 0) return cc;
        return a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true });
      });
  }, [allCards, yearFilter, classFilter, statusFilter, searchQuery]);

  const targetCards = useMemo(() => {
    if (selectedKeys.size === 0) return filteredCards;
    const chosen = filteredCards.filter((c) => selectedKeys.has(c.key));
    return chosen.length > 0 ? chosen : filteredCards;
  }, [filteredCards, selectedKeys]);

  const mapCardsForExport = useCallback(
    (cards: StudentDmcCard[]): StudentDmcCard[] => {
      if (!normalizePdfLabels) return cards;
      return cards.map((c) => ({
        ...c,
        class_name: formatClassNameForPdf(classMergeModel, classMergePrefs, c.class_id, c.class_name),
      }));
    },
    [normalizePdfLabels, classMergeModel, classMergePrefs]
  );

  const buildBrandingMap = useCallback(
    async (cards: StudentDmcCard[]): Promise<Record<string, CollegeBrandingAssets>> => {
      const map: Record<string, CollegeBrandingAssets> = {};
      const uniqueIds = Array.from(new Set(cards.map((c) => c.college_id).filter(Boolean)));
      await Promise.all(
        uniqueIds.map(async (cid) => {
          if (cid === activeCollegeId && branding) {
            map[cid] = branding;
            return;
          }
          try {
            map[cid] = isDistrict
              ? await apiClient.getPublicCollegeBranding(cid)
              : await apiClient.getControllerBranding(cid);
          } catch {
            const cached = readCachedCollegeBranding(cid);
            if (cached) map[cid] = cached;
          }
        })
      );
      return map;
    },
    [activeCollegeId, branding, isDistrict]
  );

  const stats = useMemo(() => {
    const total = filteredCards.length;
    const passed = filteredCards.filter((c) => c.overall_status === 'PASS').length;
    const absent = filteredCards.filter((c) => c.overall_status === 'ABSENT').length;
    const failed = total - passed - absent;
    const appeared = total - absent;
    const passPct = appeared > 0 ? ((passed / appeared) * 100).toFixed(1) : '0.0';
    return { total, passed, failed, absent, appeared, passPct };
  }, [filteredCards]);

  const brandingStatus = useMemo(() => {
    if (!activeCollegeId) return null;
    return {
      hasLogo: Boolean(branding?.logo_data_url),
      hasControllerSig: Boolean(branding?.controller_signature_data_url),
      hasPrincipalSig: Boolean(branding?.principal_signature_data_url),
    };
  }, [activeCollegeId, branding]);

  const toggleSelectAll = () => {
    if (selectedKeys.size === filteredCards.length && filteredCards.length > 0) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(filteredCards.map((c) => c.key)));
    }
  };

  const toggleRowKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // --- Export Handlers ---
  const handleExportGazette = async () => {
    if (targetCards.length === 0 || !activeExam) return;
    setBusyAction('gazette');
    setError(null);
    setFeedback(null);
    try {
      const brandingByCollege = await buildBrandingMap(targetCards);
      await exportCollegeGazettePdf(mapCardsForExport(targetCards), {
        collegeName: activeCollegeName,
        collegeId: activeCollegeId || undefined,
        examId: activeExam.exam_id,
        examTitle: activeExam.exam_title,
        examCode: activeExam.exam_code,
        academicSession: activeExam.academic_session,
        preparedBy: currentUser.full_name,
        batchLabel: `${activeExam.exam_code}_${activeCollege?.college_code || 'Scope'}`,
        includeQrCode,
        includeClassSummary,
        includePositionHolders,
        pageBreakPerClass,
        brandingByCollege,
      });
      setFeedback(
        `Downloaded Official Result Gazette PDF (${targetCards.length} candidate(s)) with${
          includeQrCode ? ' QR verification code and' : ''
        } college branding.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate Gazette PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportBulkDmcs = async (singleCards?: StudentDmcCard[], label?: string) => {
    const chosen = singleCards || targetCards;
    if (chosen.length === 0 || !activeExam) return;
    setBusyAction(singleCards ? 'single-dmc' : 'bulk-dmc');
    setError(null);
    setFeedback(null);
    try {
      const brandingByCollege = await buildBrandingMap(chosen);
      await exportStudentDmcsPdf(mapCardsForExport(chosen), {
        preparedBy: currentUser.full_name,
        batchLabel: label || `${activeExam.exam_code}_${yearFilter === 'ALL' ? 'AllParts' : `Part${yearFilter}`}`,
        brandingByCollege,
      });
      setFeedback(
        `Downloaded QR-verified DMC PDF (${chosen.length} student${chosen.length === 1 ? '' : 's'}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate DMC PDF pack.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportPerClassDmcs = async () => {
    if (targetCards.length === 0 || !activeExam) return;
    const byClass = new Map<string, StudentDmcCard[]>();
    targetCards.forEach((c) => {
      const key = `${c.year_level === 2 ? 'PartII' : 'PartI'}_${c.class_name.replace(/[^a-zA-Z0-9]+/g, '_')}`;
      const list = byClass.get(key) || [];
      list.push(c);
      byClass.set(key, list);
    });
    const groups = Array.from(byClass.entries());
    setBusyAction('per-class-dmc');
    setError(null);
    setFeedback(null);
    try {
      const brandingByCollege = await buildBrandingMap(targetCards);
      for (let i = 0; i < groups.length; i++) {
        const [classSlug, groupCards] = groups[i];
        setBatchProgress(`Generating class ${i + 1} of ${groups.length}...`);
        await exportStudentDmcsPdf(mapCardsForExport(groupCards), {
          preparedBy: currentUser.full_name,
          batchLabel: `${activeExam.exam_code}_${classSlug}`,
          brandingByCollege,
        });
        if (i < groups.length - 1) {
          await new Promise((res) => setTimeout(res, 250));
        }
      }
      setFeedback(`Downloaded ${groups.length} separate class-wise DMC PDF pack(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed during per-class DMC batch export.');
    } finally {
      setBatchProgress(null);
      setBusyAction(null);
    }
  };

  const handleExportTopCertificates = async () => {
    const passed = targetCards
      .filter((c) => c.overall_status === 'PASS' && c.total_max_marks > 0)
      .sort((a, b) => b.percentage - a.percentage || b.total_obtained_marks - a.total_obtained_marks)
      .slice(0, 10);
    if (passed.length === 0 || !activeExam) {
      setError('No passing students with marks available to issue merit certificates.');
      return;
    }
    setBusyAction('certs');
    setError(null);
    setFeedback(null);
    try {
      const brandingByCollege = await buildBrandingMap(passed);
      await exportPositionCertificatesPdf(mapCardsForExport(passed), {
        certificateKind: 'MERIT',
        batchLabel: `${activeExam.exam_code}_Position_Holders`,
        brandingByCollege,
      });
      setFeedback(`Downloaded Position Holder Merit Certificates PDF (${passed.length} student(s)).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate Merit Certificates PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportMeritExcel = async () => {
    if (targetCards.length === 0 || !activeExam) return;
    setBusyAction('excel');
    setError(null);
    setFeedback(null);
    try {
      await exportMeritListExcel(mapCardsForExport(targetCards), {
        title: `Gazette & Merit List — ${activeCollegeName}`,
        examTitle: activeExam.exam_title,
        scopeName: activeCollegeName,
        passedOnly: false,
      });
      setFeedback(`Exported Merit & Gazette Excel workbook (${targetCards.length} candidate(s)).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export Merit Excel.');
    } finally {
      setBusyAction(null);
    }
  };

  if (loadingInit) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Loading Gazette &amp; Bulk DMC Studio...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Scope */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#0F294A]">
              <QrCode className="h-4 w-4 text-[#15803D]" />
              <span>Official Publication &amp; Verification</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">
              College Gazette &amp; Bulk DMC Studio
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl">
              Generate print-ready College Result Gazettes and batch class-wise Detailed Marks Certificates (DMCs) with embedded QR verification codes, college crest, official signatures, and Part-I / Part-II breakdowns.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingResults || !selectedExamId}
            onClick={() => void loadCards()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 self-start"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingResults ? 'animate-spin' : ''}`} />
            Refresh Data
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-4 border-t border-slate-200">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
              Examination
            </label>
            <select
              value={selectedExamId}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
            >
              {exams.length === 0 ? (
                <option value="">No examinations found</option>
              ) : (
                exams.map((ex) => (
                  <option key={ex.exam_id} value={ex.exam_id}>
                    {ex.exam_title} ({ex.exam_code}) · {ex.status}
                  </option>
                ))
              )}
            </select>
          </div>

          {isDistrict ? (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                Sargodha College
              </label>
              <select
                value={selectedCollegeId}
                onChange={(e) => setSelectedCollegeId(e.target.value)}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="">All Sargodha Colleges (District Gazette)</option>
                {colleges.map((c) => (
                  <option key={c.college_id} value={c.college_id}>
                    {c.college_name} ({c.college_code})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                College
              </label>
              <div className="min-h-[38px] flex items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800">
                {activeCollegeName}
              </div>
            </div>
          )}

          {brandingStatus ? (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                Print Branding Status
              </label>
              <div className="min-h-[38px] flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]">
                <span className={brandingStatus.hasLogo ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                  {brandingStatus.hasLogo ? '✓ Logo' : '○ Logo'}
                </span>
                <span className="text-slate-300">|</span>
                <span className={brandingStatus.hasControllerSig ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                  {brandingStatus.hasControllerSig ? '✓ Controller Sig' : '○ Controller Sig'}
                </span>
                <span className="text-slate-300">|</span>
                <span className={brandingStatus.hasPrincipalSig ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                  {brandingStatus.hasPrincipalSig ? '✓ Principal Sig' : '○ Principal Sig'}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Alerts */}
      {error ? (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      {feedback ? (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            {feedback}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-emerald-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Filtered Candidates</div>
          <div className="mt-1 text-2xl font-bold text-[#0F294A] tabular-nums">{stats.total}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {selectedKeys.size > 0 ? `${selectedKeys.size} selected for print` : 'All filtered will export'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Overall Passed</div>
          <div className="mt-1 text-2xl font-bold text-[#15803D] tabular-nums">{stats.passed}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{stats.passPct}% pass rate</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Fail / Compartment</div>
          <div className="mt-1 text-2xl font-bold text-red-700 tabular-nums">{stats.failed}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{stats.appeared} appeared</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Absent</div>
          <div className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">{stats.absent}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Excluded from pass %</div>
        </div>
      </div>

      {/* Print Options & Primary Actions */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-700">
          <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-[#15803D]" /> Print Settings:
          </span>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeQrCode}
              onChange={(e) => setIncludeQrCode(e.target.checked)}
              className="h-4 w-4 accent-[#0F294A]"
            />
            QR Verification Code
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeClassSummary}
              onChange={(e) => setIncludeClassSummary(e.target.checked)}
              className="h-4 w-4 accent-[#0F294A]"
            />
            Part-I/II Class Summary
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includePositionHolders}
              onChange={(e) => setIncludePositionHolders(e.target.checked)}
              className="h-4 w-4 accent-[#0F294A]"
            />
            Merit Honor Roll
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={pageBreakPerClass}
              onChange={(e) => setPageBreakPerClass(e.target.checked)}
              className="h-4 w-4 accent-[#0F294A]"
            />
            New Page per Class (Notice Board)
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={normalizePdfLabels}
              onChange={(e) => setNormalizePdfLabels(e.target.checked)}
              className="h-4 w-4 accent-[#0F294A]"
            />
            Normalize Class Names
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100">
          <button
            type="button"
            disabled={targetCards.length === 0 || busyAction !== null}
            onClick={() => void handleExportGazette()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#163a66] disabled:opacity-50"
          >
            <FileText className="h-4 w-4" />
            {busyAction === 'gazette' ? 'Generating Gazette...' : `Official Gazette PDF (${targetCards.length})`}
          </button>

          <button
            type="button"
            disabled={targetCards.length === 0 || busyAction !== null}
            onClick={() => void handleExportBulkDmcs()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <Printer className="h-4 w-4" />
            {busyAction === 'bulk-dmc' ? 'Generating DMCs...' : `Bulk DMC PDF Pack (${targetCards.length})`}
          </button>

          <button
            type="button"
            disabled={targetCards.length === 0 || busyAction !== null}
            onClick={() => void handleExportPerClassDmcs()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <FolderDown className="h-4 w-4" />
            {busyAction === 'per-class-dmc' ? batchProgress || 'Exporting...' : 'Per-Class DMC Packs'}
          </button>

          <button
            type="button"
            disabled={targetCards.length === 0 || busyAction !== null}
            onClick={() => void handleExportTopCertificates()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Award className="h-4 w-4 text-amber-600" />
            {busyAction === 'certs' ? 'Generating...' : 'Merit Certificates PDF'}
          </button>

          <button
            type="button"
            disabled={targetCards.length === 0 || busyAction !== null}
            onClick={() => void handleExportMeritExcel()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            {busyAction === 'excel' ? 'Exporting...' : 'Merit Excel'}
          </button>
        </div>
      </section>

      {/* Candidate Filter & Selection Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search roll no, name..."
                className="min-h-[34px] pl-8 pr-3 py-1 rounded-lg border border-slate-300 text-xs w-52"
              />
            </div>
            <select
              value={yearFilter}
              onChange={(e) => {
                setYearFilter(e.target.value as 'ALL' | '1' | '2');
                setClassFilter('ALL');
              }}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            >
              <option value="ALL">All Parts (I &amp; II)</option>
              <option value="1">Part-I (1st Year)</option>
              <option value="2">Part-II (2nd Year)</option>
            </select>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            >
              <option value="ALL">All Classes</option>
              {classOptions.map((cl) => (
                <option key={cl.id} value={cl.id}>
                  Part-{cl.year_level === 2 ? 'II' : 'I'} · {cl.label}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'PASS' | 'FAIL' | 'ABSENT')}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            >
              <option value="ALL">All Results</option>
              <option value="PASS">Pass</option>
              <option value="FAIL">Fail / Compartment</option>
              <option value="ABSENT">Absent</option>
            </select>
          </div>
          {selectedKeys.size > 0 ? (
            <button
              type="button"
              onClick={() => setSelectedKeys(new Set())}
              className="text-xs font-semibold text-[#0F294A] hover:underline self-start md:self-auto"
            >
              Clear selection ({selectedKeys.size})
            </button>
          ) : null}
        </div>

        <div className="overflow-x-auto max-h-[540px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 w-10">
                  <input
                    type="checkbox"
                    checked={filteredCards.length > 0 && selectedKeys.size === filteredCards.length}
                    onChange={toggleSelectAll}
                    aria-label="Select all students"
                    className="h-4 w-4 accent-[#0F294A]"
                  />
                </th>
                <th className="py-2.5 px-3 font-semibold">Roll No</th>
                <th className="py-2.5 px-3 font-semibold">Part / Class</th>
                <th className="py-2.5 px-3 font-semibold">Student &amp; Father Name</th>
                <th className="py-2.5 px-3 font-semibold text-right">Marks</th>
                <th className="py-2.5 px-3 font-semibold text-right">%</th>
                <th className="py-2.5 px-3 font-semibold text-center">Grade</th>
                <th className="py-2.5 px-3 font-semibold text-center">Result</th>
                <th className="py-2.5 px-3 font-semibold text-right">DMC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingResults ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    Loading student result cards...
                  </td>
                </tr>
              ) : filteredCards.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    No student result records found for the selected examination and filters.
                  </td>
                </tr>
              ) : (
                filteredCards.map((card) => {
                  const checked = selectedKeys.has(card.key);
                  const displayClass = normalizePdfLabels
                    ? classMergeModel.getDisplayName(card.class_id, card.class_name)
                    : card.class_name;
                  return (
                    <tr key={card.key} className={checked ? 'bg-slate-50' : 'hover:bg-slate-50/60'}>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRowKey(card.key)}
                          className="h-4 w-4 accent-[#0F294A]"
                        />
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {card.roll_no}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 mr-1.5">
                          Part-{card.year_level === 2 ? 'II' : 'I'}
                        </span>
                        <span className="text-slate-800">{displayClass}</span>
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-900">{card.student_name}</div>
                        {card.father_name ? (
                          <div className="text-[11px] text-slate-500">S/O {card.father_name}</div>
                        ) : null}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {card.total_obtained_marks} / {card.total_max_marks}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {card.percentage.toFixed(1)}%
                      </td>
                      <td className="py-2 px-3 text-center font-bold text-slate-800">{card.grade}</td>
                      <td className="py-2 px-3 text-center">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-[10px] font-bold ${
                            card.overall_status === 'PASS'
                              ? 'bg-emerald-100 text-emerald-800'
                              : card.overall_status === 'ABSENT'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {getDmcResultLabel(card)}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            void handleExportBulkDmcs([card], `DMC_${card.roll_no}`)
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-[#0F294A] hover:bg-slate-100 disabled:opacity-50"
                          title="Download individual QR-verified DMC PDF"
                        >
                          <Download className="h-3 w-3" /> PDF
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
