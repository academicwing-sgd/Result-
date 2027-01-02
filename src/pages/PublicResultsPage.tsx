import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Printer,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiClient } from '../services/apiClient';
import { ButtonProgressFill } from '../components/common/ActionProgressBar';
import {
  computeDivisionLabel,
  computeSubjectGrade,
  exportStudentDmcsPdf,
  getDmcResultLabel,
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
  PublicResultCandidateMatch,
  PublicResultMetaResponse,
  PublicStudentResultLookupResponse,
} from '../types/domain';
import { readCachedCollegeBranding } from '../utils/brandingImages';
import { GovtFooter } from '../components/layout/GovtFooter';

interface PublicResultsPageProps {
  onBackToLogin: () => void;
}

function readHashLookupParams(): {
  exam?: string;
  college?: string;
  roll?: string;
  year?: '1' | '2';
  classId?: string;
} {
  if (typeof window === 'undefined') return {};
  const hash = window.location.hash || '';
  const qIndex = hash.indexOf('?');
  if (qIndex === -1) return {};
  const params = new URLSearchParams(hash.slice(qIndex + 1));
  const rawYear = params.get('year');
  return {
    exam: params.get('exam') || undefined,
    college: params.get('college') || undefined,
    roll: params.get('roll') || undefined,
    year: rawYear === '1' || rawYear === '2' ? rawYear : undefined,
    classId: params.get('class') || undefined,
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
      original_marks: s.original_marks,
      grace_marks: s.grace_marks,
      has_grace_marks: s.has_grace_marks,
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
  const [yearLevel, setYearLevel] = useState<'' | '1' | '2'>('');
  const [classId, setClassId] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [registrationNo, setRegistrationNo] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [showAccessCode, setShowAccessCode] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchProgress, setSearchProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<PublicStudentResultLookupResponse | null>(null);
  const [candidateMatches, setCandidateMatches] = useState<PublicResultCandidateMatch[]>([]);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingCert, setDownloadingCert] = useState(false);
  const [downloadingXlsx, setDownloadingXlsx] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [collegeSearchQuery, setCollegeSearchQuery] = useState('');
  const [collegeDropdownOpen, setCollegeDropdownOpen] = useState(false);
  const [collegeHighlightedIndex, setCollegeHighlightedIndex] = useState(0);
  const collegePickerRef = useRef<HTMLDivElement>(null);
  const collegeInputRef = useRef<HTMLInputElement>(null);
  const accessCodeInputRef = useRef<HTMLInputElement>(null);

  const runLookup = useCallback(
    async (opts: {
      eId: string;
      cId: string;
      rNo: string;
      code: string;
      regNo?: string;
      year?: '' | '1' | '2';
      clsId?: string;
      studentId?: string;
    }) => {
      setError(null);
      setNotice(null);
      setResult(null);
      setCandidateMatches([]);
      setCopiedSummary(false);
      if (!opts.eId || !opts.cId || (!opts.rNo.trim() && !opts.regNo?.trim() && !opts.studentId)) {
        setError('Please select an examination, college, and enter a Roll Number.');
        return;
      }
      if (!opts.code.trim()) {
        setError('Please enter the mandatory College Result Access Code provided by your College Controller.');
        accessCodeInputRef.current?.focus();
        return;
      }
      setSearching(true);
      setSearchProgress(16);
      const timer = window.setInterval(() => {
        setSearchProgress((prev) => {
          if (prev >= 92) return prev;
          if (prev < 48) return prev + 12;
          if (prev < 74) return prev + 6;
          return prev + 2;
        });
      }, 170);
      try {
        const data = await apiClient.lookupPublicStudentResult({
          exam_id: opts.eId,
          college_id: opts.cId,
          roll_no: opts.rNo.trim(),
          access_code: opts.code.trim().toUpperCase(),
          registration_no: opts.regNo?.trim() || undefined,
          year_level: opts.year || undefined,
          class_id: opts.clsId || undefined,
          student_id: opts.studentId || undefined,
        });
        setSearchProgress(100);
        if ('multiple_matches' in data && data.multiple_matches) {
          setCandidateMatches(data.matches);
        } else {
          setResult(data as PublicStudentResultLookupResponse);
        }
      } catch (err) {
        setSearchProgress(0);
        setError(err instanceof Error ? err.message : 'No matching verified result was found.');
      } finally {
        window.clearInterval(timer);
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
        if (qrParams.year) setYearLevel(qrParams.year);
        if (qrParams.classId) setClassId(qrParams.classId);
        if (qrParams.roll) setRollNo(qrParams.roll);

        if (matchedExam && matchedCollege && qrParams.roll && qrParams.roll.trim()) {
          setNotice(
            'Enter the College Result Access Code shared by your College Controller to unlock and view this DMC.'
          );
          window.setTimeout(() => accessCodeInputRef.current?.focus(), 120);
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
  }, []);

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

  const availableClasses = useMemo(() => {
    const all = meta?.classes || [];
    if (!yearLevel) return all;
    return all.filter((cl) => String(cl.year_level) === yearLevel);
  }, [meta?.classes, yearLevel]);

  const selectedCollegeMeta = useMemo(
    () => meta?.colleges.find((c) => c.college_id === collegeId) || null,
    [meta?.colleges, collegeId]
  );

  const filteredColleges = useMemo(() => {
    const all = meta?.colleges || [];
    const tokens = collegeSearchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return all;
    return all.filter((c) => {
      const haystack = `${c.college_name || ''} ${c.college_code || ''} ${c.tehsil || ''}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [meta?.colleges, collegeSearchQuery]);

  useEffect(() => {
    if (!collegeDropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (collegePickerRef.current && !collegePickerRef.current.contains(event.target as Node)) {
        setCollegeDropdownOpen(false);
        setCollegeSearchQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [collegeDropdownOpen]);

  const handleSelectCollege = (nextCollegeId: string) => {
    setCollegeId(nextCollegeId);
    setCollegeSearchQuery('');
    setCollegeDropdownOpen(false);
    setCollegeHighlightedIndex(0);
    collegeInputRef.current?.blur();
  };

  const handleLookup = async (e: FormEvent) => {
    e.preventDefault();
    await runLookup({
      eId: examId,
      cId: collegeId,
      rNo: rollNo,
      code: accessCode,
      regNo: registrationNo,
      year: yearLevel,
      clsId: classId,
    });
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
              Select your examination and college, enter your Roll Number, and enter the mandatory <strong>College Result Access Code</strong> issued by your College Controller to protect student privacy and view your verified Detailed Marks Certificate.
            </p>
          </div>

          {selectedCollegeMeta && selectedCollegeMeta.result_access_code_configured === false ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-900 flex items-start gap-2.5">
              <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Online result viewing is currently locked for <strong>{selectedCollegeMeta.college_name}</strong> until the College Controller sets and shares the College Result Access Code.
              </span>
            </div>
          ) : null}

          {notice ? (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs sm:text-sm text-sky-900 flex items-start gap-2">
              <KeyRound className="h-4 w-4 text-sky-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          ) : null}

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

            <div className="lg:col-span-2" ref={collegePickerRef}>
              <label htmlFor="pub-college" className="block text-xs font-medium text-slate-700 mb-1.5">
                College
              </label>
              <div className="relative">
                <Search
                  className="h-4 w-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  ref={collegeInputRef}
                  id="pub-college"
                  type="text"
                  role="combobox"
                  aria-expanded={collegeDropdownOpen}
                  aria-controls="pub-college-listbox"
                  aria-autocomplete="list"
                  autoComplete="off"
                  disabled={loadingMeta || !meta || meta.colleges.length === 0}
                  value={
                    collegeDropdownOpen
                      ? collegeSearchQuery
                      : selectedCollegeMeta
                        ? `${selectedCollegeMeta.college_name} (${selectedCollegeMeta.college_code})`
                        : ''
                  }
                  placeholder={
                    loadingMeta
                      ? 'Loading colleges...'
                      : meta && meta.colleges.length > 0
                        ? 'Search college by name, code, or tehsil...'
                        : 'No active colleges found'
                  }
                  onFocus={() => {
                    if (loadingMeta || !meta || meta.colleges.length === 0) return;
                    setCollegeSearchQuery('');
                    setCollegeDropdownOpen(true);
                    const currentIdx = meta.colleges.findIndex((c) => c.college_id === collegeId);
                    setCollegeHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
                  }}
                  onBlur={(e) => {
                    if (collegePickerRef.current && collegePickerRef.current.contains(e.relatedTarget as Node)) {
                      return;
                    }
                    setCollegeDropdownOpen(false);
                    setCollegeSearchQuery('');
                  }}
                  onChange={(e) => {
                    setCollegeSearchQuery(e.target.value);
                    setCollegeDropdownOpen(true);
                    setCollegeHighlightedIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (!collegeDropdownOpen) {
                      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault();
                        setCollegeSearchQuery('');
                        setCollegeDropdownOpen(true);
                        setCollegeHighlightedIndex(0);
                      }
                      return;
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setCollegeHighlightedIndex((prev) =>
                        filteredColleges.length > 0 ? (prev + 1) % filteredColleges.length : 0
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setCollegeHighlightedIndex((prev) =>
                        filteredColleges.length > 0
                          ? (prev - 1 + filteredColleges.length) % filteredColleges.length
                          : 0
                      );
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const picked = filteredColleges[collegeHighlightedIndex] || filteredColleges[0];
                      if (picked) {
                        handleSelectCollege(picked.college_id);
                      }
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setCollegeDropdownOpen(false);
                      setCollegeSearchQuery('');
                    }
                  }}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white pl-9 pr-16 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F294A] disabled:bg-slate-50 disabled:text-slate-500"
                />
                <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  {collegeDropdownOpen && collegeSearchQuery ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label="Clear college search"
                      onClick={() => {
                        setCollegeSearchQuery('');
                        setCollegeHighlightedIndex(0);
                        collegeInputRef.current?.focus();
                      }}
                      className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    tabIndex={-1}
                    disabled={loadingMeta || !meta || meta.colleges.length === 0}
                    aria-label={collegeDropdownOpen ? 'Close college list' : 'Open college list'}
                    onClick={() => {
                      if (collegeDropdownOpen) {
                        setCollegeDropdownOpen(false);
                        setCollegeSearchQuery('');
                      } else {
                        setCollegeSearchQuery('');
                        setCollegeDropdownOpen(true);
                        const currentIdx = meta?.colleges.findIndex((c) => c.college_id === collegeId) ?? -1;
                        setCollegeHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
                        collegeInputRef.current?.focus();
                      }
                    }}
                    className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
                  >
                    <ChevronDown
                      className={`h-4 w-4 transition-transform ${collegeDropdownOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </div>

                {collegeDropdownOpen ? (
                  <ul
                    id="pub-college-listbox"
                    role="listbox"
                    aria-label="Colleges"
                    className="absolute z-30 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
                  >
                    {filteredColleges.length > 0 ? (
                      filteredColleges.map((c, idx) => {
                        const isSelected = c.college_id === collegeId;
                        const isHighlighted = idx === collegeHighlightedIndex;
                        return (
                          <li
                            key={c.college_id}
                            role="option"
                            aria-selected={isSelected}
                            onMouseEnter={() => setCollegeHighlightedIndex(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectCollege(c.college_id);
                            }}
                            className={`cursor-pointer px-3 py-2 text-sm flex items-center justify-between gap-2 transition-colors ${
                              isHighlighted
                                ? 'bg-[#0F294A]/10 text-[#0F294A]'
                                : isSelected
                                  ? 'bg-emerald-50 text-slate-900'
                                  : 'text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="font-medium block truncate">{c.college_name}</span>
                              <span className="text-[11px] text-slate-500 font-mono">
                                {c.college_code}
                                {c.tehsil ? ` · ${c.tehsil}` : ''}
                              </span>
                            </div>
                            {isSelected ? (
                              <Check className="h-4 w-4 text-[#15803D] shrink-0" aria-hidden="true" />
                            ) : null}
                          </li>
                        );
                      })
                    ) : (
                      <li className="px-3 py-3 text-xs text-slate-500 text-center">
                        No colleges match &ldquo;{collegeSearchQuery}&rdquo;
                      </li>
                    )}
                  </ul>
                ) : null}
              </div>
            </div>

            <div>
              <label htmlFor="pub-year" className="block text-xs font-medium text-slate-700 mb-1.5">
                Part / Year
              </label>
              <select
                id="pub-year"
                value={yearLevel}
                onChange={(e) => {
                  const nextYear = e.target.value as '' | '1' | '2';
                  setYearLevel(nextYear);
                  if (classId && meta?.classes) {
                    const clsMatch = meta.classes.find((cl) => cl.class_id === classId);
                    if (clsMatch && nextYear && String(clsMatch.year_level) !== nextYear) {
                      setClassId('');
                    }
                  }
                }}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                <option value="">All Parts (I &amp; II)</option>
                <option value="1">Part-I (1st Year)</option>
                <option value="2">Part-II (2nd Year)</option>
              </select>
            </div>

            {meta?.classes && meta.classes.length > 0 ? (
              <div>
                <label htmlFor="pub-class" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Class (optional)
                </label>
                <select
                  id="pub-class"
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                >
                  <option value="">All Classes</option>
                  {availableClasses.map((cl) => (
                    <option key={cl.class_id} value={cl.class_id}>
                      Part-{cl.year_level === 2 ? 'II' : 'I'} · {cl.class_name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div>
              <label htmlFor="pub-roll" className="block text-xs font-medium text-slate-700 mb-1.5">
                Roll Number
              </label>
              <input
                id="pub-roll"
                type="text"
                required={!registrationNo.trim()}
                value={rollNo}
                onChange={(e) => setRollNo(e.target.value)}
                placeholder="e.g. 1 or 101"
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

            <div className="md:col-span-2 lg:col-span-2">
              <label htmlFor="pub-access-code" className="block text-xs font-medium text-slate-700 mb-1.5">
                College Result Access Code <span className="text-red-600">*</span>
              </label>
              <div className="relative">
                <KeyRound
                  className="h-4 w-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  ref={accessCodeInputRef}
                  id="pub-access-code"
                  type={showAccessCode ? 'text' : 'password'}
                  required
                  autoComplete="off"
                  value={accessCode}
                  onChange={(e) =>
                    setAccessCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
                  }
                  placeholder="Enter code given by College Controller"
                  maxLength={24}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white pl-9 pr-11 text-sm font-mono font-semibold tracking-wider text-slate-900 uppercase focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
                />
                <button
                  type="button"
                  onClick={() => setShowAccessCode((v) => !v)}
                  aria-label={showAccessCode ? 'Hide access code' : 'Show access code'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  {showAccessCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                Mandatory verification code issued by your college to protect student DMCs.
              </p>
            </div>

            <div className="md:col-span-2 lg:col-span-2 self-end">
              {searching ? (
                <div
                  role="progressbar"
                  aria-label="Searching verified result"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={searchProgress}
                  className="relative w-full min-h-[44px] rounded-lg bg-[#091b33] overflow-hidden border border-[#0F294A] flex items-center justify-between px-4 select-none shadow-inner"
                >
                  <div
                    className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#0F294A] via-[#1a3d6b] to-[#15803D] transition-all duration-200 ease-out"
                    style={{ width: `${searchProgress}%` }}
                  />
                  <div
                    aria-hidden="true"
                    className="hed-progress-shimmer pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                  />
                  <span className="relative z-10 inline-flex items-center gap-2 text-sm font-semibold text-white">
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>
                      {searchProgress >= 65
                        ? 'Loading Verified DMC...'
                        : 'Verifying College Code...'}
                    </span>
                  </span>
                  <span className="relative z-10 text-xs font-mono font-semibold tabular-nums text-white/95">
                    {searchProgress}%
                  </span>
                </div>
              ) : (
                <button
                  type="submit"
                  disabled={loadingMeta || !examId || !collegeId}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F294A] px-5 text-sm font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50 transition-colors"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  Search Result
                </button>
              )}
              <p className="mt-1 text-[11px] text-transparent select-none hidden lg:block" aria-hidden="true">
                spacer
              </p>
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

        {candidateMatches.length > 1 ? (
          <section className="bg-white border border-amber-300 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Multiple Students Matched Roll Number <span className="font-mono">{rollNo}</span>
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                This roll number is assigned to more than one student (for example, in both Part-I and Part-II or across different classes). Select the exact student below to open their verified result:
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {candidateMatches.map((m) => (
                <button
                  key={m.student_id}
                  type="button"
                  onClick={() =>
                    void runLookup({
                      eId: examId,
                      cId: collegeId,
                      rNo: m.roll_no,
                      code: accessCode,
                      year: String(m.year_level) as '1' | '2',
                      clsId: m.class_id,
                      studentId: m.student_id,
                    })
                  }
                  className="text-left rounded-xl border border-slate-200 bg-slate-50 hover:bg-white hover:border-[#0F294A] p-4 transition-colors space-y-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex rounded bg-[#0F294A] px-2 py-0.5 text-[11px] font-semibold text-white">
                      Part-{m.year_level === 2 ? 'II' : 'I'}
                    </span>
                    <span className="text-xs font-semibold text-slate-800">
                      {m.class_name}
                      {m.section_name ? ` (Sec ${m.section_name})` : ''}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900">{m.student_name}</div>
                  <div className="text-xs text-slate-600">
                    Father&apos;s Name: <span className="font-medium text-slate-800">{m.father_name || '—'}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-mono">
                    <span>Roll: {m.roll_no}</span>
                    {m.registration_no ? <span>Reg: {m.registration_no}</span> : null}
                    <span>{m.subjects_count} subject(s)</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ) : null}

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
                    className="relative overflow-hidden min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-75 transition-colors whitespace-nowrap"
                  >
                    {downloadingPdf ? <ButtonProgressFill tone="green" /> : null}
                    <span className="relative z-10 inline-flex items-center gap-1.5">
                      {downloadingPdf ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {downloadingPdf ? 'Preparing PDF...' : 'DMC PDF'}
                    </span>
                  </button>
                  {result.summary.overall_status === 'PASS' ? (
                    <button
                      type="button"
                      disabled={downloadingCert}
                      onClick={() => void handleDownloadCertificate()}
                      className="relative overflow-hidden min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-75 transition-colors whitespace-nowrap"
                    >
                      {downloadingCert ? <ButtonProgressFill tone="navy" /> : null}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        {downloadingCert ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Award className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {downloadingCert ? 'Preparing...' : 'Merit Certificate PDF'}
                      </span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={downloadingXlsx}
                    onClick={() => void handleDownloadExcel()}
                    className="relative overflow-hidden min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-75 transition-colors whitespace-nowrap"
                  >
                    <span className="relative z-10 inline-flex items-center gap-1.5">
                      {downloadingXlsx ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {downloadingXlsx ? 'Exporting...' : 'Excel Sheet'}
                    </span>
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
                            {sub.is_absent
                              ? 'ABS'
                              : sub.marks_obtained !== null && sub.marks_obtained !== undefined
                                ? `${sub.marks_obtained}${Number(sub.grace_marks || 0) > 0 ? '*' : ''}`
                                : '—'}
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
                {result.subjects.some((s) => Number(s.grace_marks || 0) > 0) ? (
                  <p className="mt-2.5 text-xs text-slate-600">
                    <span className="font-semibold text-[#0F294A]">*</span> = Grace marks awarded (maximum 3 marks per subject; original teacher marks preserved).
                  </p>
                ) : null}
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
                      {getDmcResultLabel({
                        overall_status: result.summary.overall_status,
                        failed_count: result.summary.failed_count,
                      })}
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
