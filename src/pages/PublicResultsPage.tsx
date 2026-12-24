import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Printer,
  Search,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { apiClient } from '../services/apiClient';
import {
  computeDivisionLabel,
  computeSubjectGrade,
  exportStudentDmcsPdf,
  marksToWords,
  preloadPdfDeps,
  type StudentDmcCard,
} from '../services/reportExport';
import {
  buildStudentResultShareText,
  buildVerifyDeepLink,
  exportPositionCertificatesPdf,
  exportStudentMarksheetExcel,
} from '../services/certificateHallExport';
import type {
  CollegeBrandingAssets,
  PublicResultMetaResponse,
  PublicStudentResultLookupResponse,
} from '../types/domain';
import { readCachedCollegeBranding } from '../utils/brandingImages';
import { GovtFooter } from '../components/layout/GovtFooter';

interface PublicResultsPageProps {
  onBackToLogin: () => void;
}

function readHashLookupParams(): { exam?: string; college?: string; roll?: string } {
  if (typeof window === 'undefined') return {};
  const hash = window.location.hash || '';
  const qIndex = hash.indexOf('?');
  if (qIndex === -1) return {};
  const params = new URLSearchParams(hash.slice(qIndex + 1));
  return {
    exam: params.get('exam') || undefined,
    college: params.get('college') || undefined,
    roll: params.get('roll') || undefined,
  };
}

function mapResultToDmcCard(result: PublicStudentResultLookupResponse): StudentDmcCard {
  return {
    key: `${result.exam.exam_id}::${result.student.student_id}`,
    exam_id: result.exam.exam_id,
    exam_title: result.exam.exam_title,
    college_id: result.college.college_id,
    college_name: result.college.college_name,
    class_id: result.student.class_id,
    class_name: result.student.class_name,
    year_level: result.student.year_level,
    student_id: result.student.student_id,
    roll_no: result.student.roll_no,
    registration_no: result.student.registration_no || undefined,
    academic_session: result.exam.academic_session || undefined,
    verified_label: result.verification.verified_label || undefined,
    student_name: result.student.student_name,
    father_name: result.student.father_name,
    subjects: result.subjects.map((s) => ({
      result_id: `${result.student.student_id}-${s.subject_id}`,
      exam_id: result.exam.exam_id,
      exam_title: result.exam.exam_title,
      college_id: result.college.college_id,
      college_name: result.college.college_name,
      class_id: result.student.class_id,
      class_name: result.student.class_name,
      year_level: result.student.year_level,
      subject_id: s.subject_id,
      subject_code: s.subject_code,
      subject_name: s.subject_name,
      student_id: result.student.student_id,
      roll_no: result.student.roll_no,
      student_name: result.student.student_name,
      father_name: result.student.father_name,
      marks_obtained: s.marks_obtained,
      max_marks: s.max_marks,
      pass_marks: s.pass_marks,
      is_absent: s.is_absent,
      computed_status: s.computed_status,
      teacher_id: '',
      teacher_name: '',
      teacher_remark: '',
      submission_status: 'APPROVED',
      updated_at: result.verification.verified_at || new Date().toISOString(),
    })),
    total_max_marks: result.summary.total_max_marks,
    total_obtained_marks: result.summary.total_obtained_marks,
    percentage: result.summary.percentage,
    grade: result.summary.grade,
    passed_count: result.summary.passed_count,
    failed_count: result.summary.failed_count,
    absent_count: result.summary.absent_count,
    overall_status: result.summary.overall_status,
  };
}

export function PublicResultsPage({ onBackToLogin }: PublicResultsPageProps) {
  const [meta, setMeta] = useState<PublicResultMetaResponse | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [examId, setExamId] = useState('');
  const [collegeId, setCollegeId] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [registrationNo, setRegistrationNo] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublicStudentResultLookupResponse | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingCert, setDownloadingCert] = useState(false);
  const [downloadingXlsx, setDownloadingXlsx] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const autoLookedUpRef = useRef(false);

  const runLookup = useCallback(
    async (eId: string, cId: string, rNo: string, regNo?: string) => {
      setError(null);
      setResult(null);
      setCopiedSummary(false);
      if (!eId || !cId || (!rNo.trim() && !regNo?.trim())) {
        setError('Please select an examination, college, and enter a Roll Number.');
        return;
      }
      setSearching(true);
      try {
        const data = await apiClient.lookupPublicStudentResult({
          exam_id: eId,
          college_id: cId,
          roll_no: rNo.trim(),
          registration_no: regNo?.trim() || undefined,
        });
        setResult(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No matching verified result was found.');
      } finally {
        setSearching(false);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    const qrParams = readHashLookupParams();
    setLoadingMeta(true);
    apiClient
      .getPublicResultsMeta()
      .then((data) => {
        if (!active) return;
        setMeta(data);
        const matchedExam = qrParams.exam
          ? data.exams.find((e) => e.exam_id === qrParams.exam)
          : undefined;
        const resolvedExam =
          matchedExam ||
          data.exams.find((e) => e.published_colleges_count > 0) ||
          data.exams[0];
        const matchedCollege = qrParams.college
          ? data.colleges.find((c) => c.college_id === qrParams.college)
          : undefined;
        const resolvedCollege = matchedCollege || data.colleges[0];

        if (resolvedExam) setExamId(resolvedExam.exam_id);
        if (resolvedCollege) setCollegeId(resolvedCollege.college_id);
        if (qrParams.roll) setRollNo(qrParams.roll);

        if (
          !autoLookedUpRef.current &&
          matchedExam &&
          matchedCollege &&
          qrParams.roll &&
          qrParams.roll.trim()
        ) {
          autoLookedUpRef.current = true;
          void runLookup(matchedExam.exam_id, matchedCollege.college_id, qrParams.roll.trim());
        }
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Unable to load published examinations.';
        setError(msg);
      })
      .finally(() => {
        if (active) setLoadingMeta(false);
      });
    return () => {
      active = false;
    };
  }, [runLookup]);

  useEffect(() => {
    if (!result) return;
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
    const timer = window.setTimeout(() => preloadPdfDeps(), 1200);
    return () => window.clearTimeout(timer);
  }, [result]);

  const handleLookup = async (e: FormEvent) => {
    e.preventDefault();
    await runLookup(examId, collegeId, rollNo, registrationNo);
  };

  const resultCard = useMemo(() => (result ? mapResultToDmcCard(result) : null), [result]);
  const verifyUrl = useMemo(() => (resultCard ? buildVerifyDeepLink(resultCard) : ''), [resultCard]);
  const shareText = useMemo(
    () => (resultCard ? buildStudentResultShareText(resultCard, verifyUrl) : ''),
    [resultCard, verifyUrl]
  );

  const handleDownloadDmc = async () => {
    if (!resultCard) return;
    setDownloadingPdf(true);
    try {
      const brandingByCollege: Record<string, CollegeBrandingAssets> = {};
      if (resultCard.college_id) {
        try {
          brandingByCollege[resultCard.college_id] = await apiClient.getPublicCollegeBranding(
            resultCard.college_id
          );
        } catch {
          const cached = readCachedCollegeBranding(resultCard.college_id);
          if (cached) brandingByCollege[resultCard.college_id] = cached;
        }
      }
      await exportStudentDmcsPdf([resultCard], {
        batchLabel: `Roll-${resultCard.roll_no}`,
        brandingByCollege,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download DMC PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadCertificate = async () => {
    if (!resultCard) return;
    setDownloadingCert(true);
    try {
      const brandingByCollege: Record<string, CollegeBrandingAssets> = {};
      if (resultCard.college_id) {
        try {
          brandingByCollege[resultCard.college_id] = await apiClient.getPublicCollegeBranding(
            resultCard.college_id
          );
        } catch {
          const cached = readCachedCollegeBranding(resultCard.college_id);
          if (cached) brandingByCollege[resultCard.college_id] = cached;
        }
      }
      await exportPositionCertificatesPdf([resultCard], {
        certificateKind: 'ACHIEVEMENT',
        batchLabel: `Roll-${resultCard.roll_no}`,
        brandingByCollege,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download Achievement Certificate PDF.');
    } finally {
      setDownloadingCert(false);
    }
  };

  const handleDownloadExcel = async () => {
    if (!resultCard) return;
    setDownloadingXlsx(true);
    try {
      await exportStudentMarksheetExcel(resultCard);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download Excel marksheet.');
    } finally {
      setDownloadingXlsx(false);
    }
  };

  const handleCopySummary = async () => {
    if (!shareText) return;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2500);
    } catch {
      setError('Unable to copy automatically on this browser. Use Share on WhatsApp instead.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Clean Institutional Top Bar */}
      <header className="bg-[#0F294A] text-white border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Award className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="font-semibold text-sm sm:text-base tracking-tight whitespace-nowrap truncate">
              HED Sargodha Student Result Portal
            </span>
          </div>
          <button
            type="button"
            onClick={onBackToLogin}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/25 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Staff Sign In
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
          <div>
            <p className="text-xs font-medium text-[#15803D]">
              Verified Public Gazette · Higher Education Department Punjab
            </p>
            <h1 className="mt-1 text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
              Check Official Examination Result
            </h1>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              Select your examination and college, then enter your Roll Number to view and download your verified Detailed Marks Certificate. Only approved results are shown.
            </p>
          </div>

          <form onSubmit={handleLookup} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div className="lg:col-span-2">
              <label htmlFor="pub-exam" className="block text-xs font-medium text-slate-700 mb-1.5">
                Examination
              </label>
              <select
                id="pub-exam"
                required
                disabled={loadingMeta || !meta || meta.exams.length === 0}
                value={examId}
                onChange={(e) => setExamId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                {loadingMeta ? (
                  <option value="">Loading examinations...</option>
                ) : meta && meta.exams.length > 0 ? (
                  meta.exams.map((ex) => (
                    <option key={ex.exam_id} value={ex.exam_id}>
                      {ex.exam_title} ({ex.academic_session})
                    </option>
                  ))
                ) : (
                  <option value="">No published examinations available</option>
                )}
              </select>
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="pub-college" className="block text-xs font-medium text-slate-700 mb-1.5">
                College
              </label>
              <select
                id="pub-college"
                required
                disabled={loadingMeta || !meta || meta.colleges.length === 0}
                value={collegeId}
                onChange={(e) => setCollegeId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                {loadingMeta ? (
                  <option value="">Loading colleges...</option>
                ) : meta && meta.colleges.length > 0 ? (
                  meta.colleges.map((c) => (
                    <option key={c.college_id} value={c.college_id}>
                      {c.college_name} ({c.college_code})
                    </option>
                  ))
                ) : (
                  <option value="">No active colleges found</option>
                )}
              </select>
            </div>

            <div>
              <label htmlFor="pub-roll" className="block text-xs font-medium text-slate-700 mb-1.5">
                Roll Number
              </label>
              <input
                id="pub-roll"
                type="text"
                required
                value={rollNo}
                onChange={(e) => setRollNo(e.target.value)}
                placeholder="e.g. 101"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              />
            </div>

            <div>
              <label htmlFor="pub-reg" className="block text-xs font-medium text-slate-700 mb-1.5">
                Registration No. (optional)
              </label>
              <input
                id="pub-reg"
                type="text"
                value={registrationNo}
                onChange={(e) => setRegistrationNo(e.target.value)}
                placeholder="Optional verification"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={searching || loadingMeta || !examId || !collegeId}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F294A] px-5 text-sm font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50 transition-colors"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                {searching ? 'Checking Verified Records...' : 'Search Result'}
              </button>
            </div>
          </form>

          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 space-y-2">
              <p className="font-mono text-xs sm:text-sm break-words">{error}</p>
              {error.includes('UNKNOWN_ACTION') ? (
                <ul className="list-disc pl-5 text-xs text-red-700 space-y-1">
                  <li>
                    In Google Apps Script, use <strong>Deploy → Manage deployments → Edit</strong>, change{' '}
                    <strong>Version</strong> to <strong>New version</strong>, and click <strong>Deploy</strong> (do not create a New deployment URL).
                  </li>
                  <li>
                    Check the left file list for any extra/old file (such as <span className="font-mono">Code.gs</span>) containing another{' '}
                    <span className="font-mono">function doPost</span>, which overrides <span className="font-mono">Router.gs</span>.
                  </li>
                  <li>
                    Confirm Cloudflare&apos;s <span className="font-mono">GAS_WEB_APP_URL</span> secret points to the exact <span className="font-mono">/exec</span> URL of that updated deployment.
                  </li>
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>

        {result && resultCard ? (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* Result Card Header */}
            <div className="bg-[#0F294A] text-white px-6 py-5 flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <p className="text-xs text-emerald-300 font-medium flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>{result.verification.verified_label}</span>
                  </p>
                  <h2 className="mt-1 text-lg sm:text-xl font-semibold">
                    {result.student.student_name}
                  </h2>
                  <p className="text-xs text-slate-200 mt-0.5">
                    Father&apos;s Name: {result.student.father_name || '—'} · Roll No:{' '}
                    <span className="font-mono font-semibold">{result.student.roll_no}</span>
                    {result.student.registration_no ? ` · Reg: ${result.student.registration_no}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadDmc()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    {downloadingPdf ? 'Preparing...' : 'DMC PDF'}
                  </button>
                  {result.summary.overall_status === 'PASS' ? (
                    <button
                      type="button"
                      disabled={downloadingCert}
                      onClick={() => void handleDownloadCertificate()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      <Award className="h-3.5 w-3.5" aria-hidden="true" />
                      {downloadingCert ? 'Preparing...' : 'Merit Certificate PDF'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={downloadingXlsx}
                    onClick={() => void handleDownloadExcel()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                    {downloadingXlsx ? 'Exporting...' : 'Excel Sheet'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopySummary()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors whitespace-nowrap"
                  >
                    {copiedSummary ? <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                    {copiedSummary ? 'Copied' : 'Copy'}
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-600/30 px-3 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-600/50 transition-colors whitespace-nowrap"
                  >
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    WhatsApp
                  </a>
                </div>
              </div>
            </div>

            {/* Metadata Strip */}
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block">Examination</span>
                <span className="font-semibold text-slate-900">{result.exam.exam_title}</span>
              </div>
              <div>
                <span className="text-slate-500 block">College</span>
                <span className="font-semibold text-slate-900">{result.college.college_name}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Class &amp; Session</span>
                <span className="font-semibold text-slate-900">
                  {result.student.class_name} ({result.student.year_level === 2 ? 'HSSC-II' : 'HSSC-I'}) ·{' '}
                  {result.exam.academic_session}
                </span>
              </div>
            </div>

            {/* Subject-wise Marks Table */}
            <div className="p-6 space-y-6">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      <th className="py-2.5 pr-3">Code</th>
                      <th className="py-2.5 px-3">Subject</th>
                      <th className="py-2.5 px-3 text-right">Max</th>
                      <th className="py-2.5 px-3 text-right">Pass</th>
                      <th className="py-2.5 px-3 text-right">Obtained</th>
                      <th className="py-2.5 px-3 text-right hidden sm:table-cell">Score %</th>
                      <th className="py-2.5 px-3 text-center">Grade</th>
                      <th className="py-2.5 pl-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.subjects.map((sub) => {
                      const subMax = Number(sub.max_marks || 0);
                      const subObt = sub.is_absent ? null : Number(sub.marks_obtained ?? 0);
                      const subPct =
                        !sub.is_absent && subMax > 0 && subObt !== null
                          ? Math.min(100, Math.max(0, (subObt / subMax) * 100))
                          : 0;
                      const subGrade = computeSubjectGrade(subPct, sub.computed_status);
                      return (
                        <tr key={sub.subject_id}>
                          <td className="py-3 pr-3 font-mono text-xs text-slate-600">{sub.subject_code}</td>
                          <td className="py-3 px-3">
                            <span className="font-medium text-slate-900 block">{sub.subject_name}</span>
                            <div className="mt-1 h-1.5 w-28 max-w-full rounded-full bg-slate-100 overflow-hidden sm:hidden">
                              <div
                                className={`h-full rounded-full ${
                                  sub.computed_status === 'PASS'
                                    ? 'bg-[#15803D]'
                                    : sub.computed_status === 'ABSENT'
                                      ? 'bg-amber-500'
                                      : 'bg-red-500'
                                }`}
                                style={{ width: `${subPct}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                            {sub.max_marks}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500">
                            {sub.pass_marks}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {sub.is_absent ? 'ABS' : sub.marks_obtained ?? '—'}
                          </td>
                          <td className="py-3 px-3 text-right hidden sm:table-cell">
                            <div className="inline-flex items-center justify-end gap-2">
                              <div className="h-1.5 w-14 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    sub.computed_status === 'PASS'
                                      ? 'bg-[#15803D]'
                                      : sub.computed_status === 'ABSENT'
                                        ? 'bg-amber-500'
                                        : 'bg-red-500'
                                  }`}
                                  style={{ width: `${subPct}%` }}
                                />
                              </div>
                              <span className="font-mono text-xs tabular-nums text-slate-600 w-10 text-right">
                                {sub.is_absent || subMax <= 0 ? '—' : `${subPct.toFixed(0)}%`}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center font-mono text-xs font-semibold text-slate-800">
                            {subGrade}
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <span
                              className={`text-xs font-semibold ${
                                sub.computed_status === 'PASS'
                                  ? 'text-[#15803D]'
                                  : sub.computed_status === 'ABSENT'
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {sub.computed_status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Overall Summary Totals */}
              <div className="border-t border-slate-200 pt-5 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">Total Marks</p>
                    <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                      {result.summary.total_obtained_marks} / {result.summary.total_max_marks}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Percentage</p>
                    <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-[#0F294A]">
                      {result.summary.percentage.toFixed(2)}%
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Grade</p>
                    <p className="mt-1 text-lg font-semibold font-mono text-slate-900">
                      {result.summary.grade}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Division</p>
                    <p className="mt-1 text-lg font-semibold text-slate-900">
                      {computeDivisionLabel(result.summary.percentage, result.summary.overall_status)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Overall Result</p>
                    <p
                      className={`mt-1 text-lg font-semibold inline-flex items-center gap-1.5 ${
                        result.summary.overall_status === 'PASS'
                          ? 'text-[#15803D]'
                          : result.summary.overall_status === 'ABSENT'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {result.summary.overall_status === 'PASS' ? (
                        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      ) : null}
                      {result.summary.overall_status}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                  <p className="text-slate-700">
                    <span className="font-semibold text-[#0F294A]">Marks in Words:</span>{' '}
                    <span className="italic">{marksToWords(result.summary.total_obtained_marks)}</span>{' '}
                    <span className="text-slate-500">(Out of {result.summary.total_max_marks})</span>
                  </p>
                  <p className="text-slate-600 tabular-nums shrink-0">
                    Passed: {result.summary.passed_count} · Failed: {result.summary.failed_count} · Absent:{' '}
                    {result.summary.absent_count}
                  </p>
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </main>

      <GovtFooter />
    </div>
  );
}
