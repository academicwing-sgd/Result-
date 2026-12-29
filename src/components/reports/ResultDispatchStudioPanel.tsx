import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  MessageCircle,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Upload,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  buildStudentResultShareText,
  buildVerifyDeepLink,
} from '../../services/certificateHallExport';
import {
  groupStudentDmcCards,
  loadQrModule,
  parseSpreadsheetBuffer,
  type StudentDmcCard,
} from '../../services/reportExport';
import { readCachedCollegeBranding } from '../../utils/brandingImages';
import {
  buildCollegePortalUrl,
  buildSmsCompactText,
  exportNoticeBoardQrPosterPdf,
  exportPhoneTemplateExcel,
  exportSmsGatewayCsv,
  normalizePakistanPhone,
  phoneKeyForCard,
  readDispatchState,
  sentKeyForCard,
  writeDispatchState,
  type DispatchStorageState,
} from '../../utils/resultDispatch';
import type {
  AuthUser,
  CollegeBrandingAssets,
  CollegeRecord,
  ExaminationRecord,
} from '../../types/domain';

interface ResultDispatchStudioPanelProps {
  currentUser: AuthUser;
}

type ActiveTab = 'whatsapp' | 'sms' | 'poster';

export function ResultDispatchStudioPanel({ currentUser }: ResultDispatchStudioPanelProps) {
  const isDistrict =
    currentUser.role === 'SYSTEM_ADMIN' || currentUser.role === 'DISTRICT_FOCAL_PERSON';

  const [tab, setTab] = useState<ActiveTab>('whatsapp');
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [colleges, setColleges] = useState<CollegeRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [selectedCollegeId, setSelectedCollegeId] = useState(currentUser.college_id || '');
  const [cards, setCards] = useState<StudentDmcCard[]>([]);
  const [dispatch, setDispatch] = useState<DispatchStorageState>(() => readDispatchState());

  // Filters
  const [yearFilter, setYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [classFilter, setClassFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PASS' | 'FAIL' | 'ABSENT'>('ALL');
  const [sentFilter, setSentFilter] = useState<'ALL' | 'PENDING' | 'SENT'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Poster settings
  const [posterSize, setPosterSize] = useState<'a4' | 'a3'>('a4');
  const [splitPartQrs, setSplitPartQrs] = useState(true);
  const [posterNote, setPosterNote] = useState('Bring your Roll Number slip for official DMC collection.');
  const [previewQrMain, setPreviewQrMain] = useState<string>('');
  const [previewQrP1, setPreviewQrP1] = useState<string>('');
  const [previewQrP2, setPreviewQrP2] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [loadingResults, setLoadingResults] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeCollegeId = selectedCollegeId || currentUser.college_id || '';
  const activeExam = useMemo(
    () => exams.find((e) => e.exam_id === selectedExamId) || null,
    [exams, selectedExamId]
  );
  const activeCollegeName = useMemo(() => {
    const c = colleges.find((x) => x.college_id === activeCollegeId);
    return c?.college_name || currentUser.college_name || activeCollegeId || 'All Sargodha Colleges';
  }, [colleges, activeCollegeId, currentUser.college_name]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiClient.listExaminations().catch(() => [] as ExaminationRecord[]),
      isDistrict ? apiClient.listColleges().catch(() => [] as CollegeRecord[]) : Promise.resolve([] as CollegeRecord[]),
    ])
      .then(([examRows, collegeRows]) => {
        if (!active) return;
        setExams(examRows);
        if (isDistrict) {
          setColleges(collegeRows);
          setSelectedCollegeId((prev) => prev || collegeRows[0]?.college_id || '');
        }
        setSelectedExamId((prev) => {
          if (prev && examRows.some((e) => e.exam_id === prev)) return prev;
          const published = examRows.find((e) => e.status === 'LOCKED' || e.status === 'CLOSED');
          return published?.exam_id || examRows.find((e) => e.status === 'ACTIVE')?.exam_id || examRows[0]?.exam_id || '';
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isDistrict]);

  const loadCards = useCallback(async () => {
    if (!selectedExamId) {
      setCards([]);
      return;
    }
    setLoadingResults(true);
    setError(null);
    try {
      const report = await apiClient.getAnalyticsReport({
        exam_id: selectedExamId,
        college_id: activeCollegeId || undefined,
      });
      setCards(groupStudentDmcCards(report.student_results || []));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load results for dispatch.');
      setCards([]);
    } finally {
      setLoadingResults(false);
    }
  }, [selectedExamId, activeCollegeId]);

  useEffect(() => {
    if (!loading && selectedExamId) {
      void loadCards();
    }
  }, [loading, selectedExamId, activeCollegeId, loadCards]);

  // Generate QR previews for Poster tab
  useEffect(() => {
    if (!selectedExamId) return;
    let active = true;
    void loadQrModule().then(async (qrMod) => {
      if (!qrMod || !active) return;
      try {
        const [mainUrl, p1Url, p2Url] = await Promise.all([
          qrMod.toDataURL(
            buildCollegePortalUrl({ examId: selectedExamId, collegeId: activeCollegeId || undefined }),
            { width: 260, margin: 1 }
          ),
          qrMod.toDataURL(
            buildCollegePortalUrl({ examId: selectedExamId, collegeId: activeCollegeId || undefined, yearLevel: 1 }),
            { width: 220, margin: 1 }
          ),
          qrMod.toDataURL(
            buildCollegePortalUrl({ examId: selectedExamId, collegeId: activeCollegeId || undefined, yearLevel: 2 }),
            { width: 220, margin: 1 }
          ),
        ]);
        if (active) {
          setPreviewQrMain(mainUrl);
          setPreviewQrP1(p1Url);
          setPreviewQrP2(p2Url);
        }
      } catch {
        // ignore qr preview errors
      }
    });
    return () => {
      active = false;
    };
  }, [selectedExamId, activeCollegeId]);

  const classOptions = useMemo(() => {
    const map = new Map<string, string>();
    cards.forEach((c) => {
      if (yearFilter !== 'ALL' && String(c.year_level) !== yearFilter) return;
      if (!map.has(c.class_id)) map.set(c.class_id, c.class_name);
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [cards, yearFilter]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cards
      .filter((c) => {
        if (yearFilter !== 'ALL' && String(c.year_level) !== yearFilter) return false;
        if (classFilter !== 'ALL' && c.class_id !== classFilter) return false;
        if (statusFilter !== 'ALL' && c.overall_status !== statusFilter) return false;
        const isSent = Boolean(dispatch.sent_at[sentKeyForCard(c)]);
        if (sentFilter === 'SENT' && !isSent) return false;
        if (sentFilter === 'PENDING' && isSent) return false;
        if (!q) return true;
        return `${c.roll_no} ${c.student_name} ${c.father_name} ${c.class_name}`.toLowerCase().includes(q);
      })
      .sort(
        (a, b) =>
          a.year_level - b.year_level ||
          a.class_name.localeCompare(b.class_name) ||
          a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true })
      );
  }, [cards, yearFilter, classFilter, statusFilter, sentFilter, searchQuery, dispatch.sent_at]);

  const stats = useMemo(() => {
    const total = cards.length;
    const withPhone = cards.filter((c) => normalizePakistanPhone(dispatch.phones[phoneKeyForCard(c)] || '').valid).length;
    const sent = cards.filter((c) => Boolean(dispatch.sent_at[sentKeyForCard(c)])).length;
    return { total, withPhone, sent, pending: Math.max(0, total - sent) };
  }, [cards, dispatch.phones, dispatch.sent_at]);

  const persistDispatch = (next: DispatchStorageState) => {
    setDispatch(next);
    writeDispatchState(next);
  };

  const handlePhoneChange = (card: StudentDmcCard, value: string) => {
    const pk = phoneKeyForCard(card);
    persistDispatch({
      ...dispatch,
      phones: { ...dispatch.phones, [pk]: value },
    });
  };

  const handleToggleSent = (card: StudentDmcCard, forceSent?: boolean) => {
    const sk = sentKeyForCard(card);
    const nextSent = { ...dispatch.sent_at };
    const shouldMark = forceSent !== undefined ? forceSent : !nextSent[sk];
    if (shouldMark) nextSent[sk] = new Date().toISOString();
    else delete nextSent[sk];
    persistDispatch({ ...dispatch, sent_at: nextSent });
  };

  const handleCopyMessage = async (card: StudentDmcCard) => {
    const url = buildVerifyDeepLink(card);
    const text = buildStudentResultShareText(card, url);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(card.key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === card.key ? null : prev)), 1800);
    } catch {
      setError('Clipboard copy blocked by browser permission.');
    }
  };

  const handleImportPhones = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setFeedback(null);
    try {
      const buf = await file.arrayBuffer();
      const rows = await parseSpreadsheetBuffer(buf);
      const nextPhones = { ...dispatch.phones };
      let matched = 0;

      rows.forEach((raw) => {
        const roll = String(raw.roll_no ?? raw.RollNo ?? raw['Roll No'] ?? raw.roll ?? '').trim();
        const yearRaw = String(raw.year_level ?? raw.part ?? raw.Part ?? '').trim();
        const phone = String(
          raw.guardian_phone ?? raw.phone ?? raw.Phone ?? raw.mobile ?? raw.Mobile ?? raw.contact ?? ''
        ).trim();
        if (!roll || !phone) return;

        const targetCards = cards.filter((c) => {
          if (c.roll_no.toLowerCase() !== roll.toLowerCase()) return false;
          if (yearRaw === '1' || /part[- ]?i\b/i.test(yearRaw)) return c.year_level === 1;
          if (yearRaw === '2' || /part[- ]?ii\b/i.test(yearRaw)) return c.year_level === 2;
          return true;
        });

        targetCards.forEach((c) => {
          nextPhones[phoneKeyForCard(c)] = phone;
          matched += 1;
        });
      });

      persistDispatch({ ...dispatch, phones: nextPhones });
      setFeedback(`Imported guardian phone numbers for ${matched} student record(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExportSmsCsv = async () => {
    if (filteredCards.length === 0) return;
    setBusy('sms');
    try {
      await exportSmsGatewayCsv({
        cards: filteredCards,
        phones: dispatch.phones,
        collegeName: activeCollegeName,
        examTitle: activeExam?.exam_title || 'Exam',
      });
      setFeedback(`Exported SMS-gateway CSV for ${filteredCards.length} student(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export SMS CSV.');
    } finally {
      setBusy(null);
    }
  };

  const handleExportPoster = async () => {
    if (!activeExam) return;
    setBusy('poster');
    setError(null);
    try {
      let brandingByCollege: Record<string, CollegeBrandingAssets> = {};
      if (activeCollegeId) {
        try {
          const assets = isDistrict
            ? await apiClient.getPublicCollegeBranding(activeCollegeId)
            : await apiClient.getControllerBranding(activeCollegeId);
          brandingByCollege = { [activeCollegeId]: assets };
        } catch {
          const cached = readCachedCollegeBranding(activeCollegeId);
          if (cached) brandingByCollege = { [activeCollegeId]: cached };
        }
      }
      await exportNoticeBoardQrPosterPdf({
        exam: activeExam,
        collegeId: activeCollegeId,
        collegeName: activeCollegeName,
        paperSize: posterSize,
        splitPartQrs,
        customNote: posterNote,
        brandingByCollege,
      });
      setFeedback(`Notice-Board QR Poster (${posterSize.toUpperCase()}) PDF downloaded.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate poster PDF.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#15803D]">
              Parent &amp; Student Outreach · Zero GAS Redeploy
            </p>
            <h2 className="mt-1 text-xl font-semibold text-[#0F294A]">
              Result Dispatch &amp; QR Notice-Board Studio
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Dispatch verified Part-I / Part-II results via WhatsApp share links, export telecom-ready
              SMS Gateway CSV files, and print A4/A3 QR Notice-Board Posters for college gates.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportSmsCsv}
              disabled={filteredCards.length === 0 || busy !== null}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#1a3d6b] disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              {busy === 'sms' ? 'Exporting...' : 'SMS Gateway CSV'}
            </button>
            <button
              type="button"
              onClick={handleExportPoster}
              disabled={!activeExam || busy !== null}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Printer className="h-3.5 w-3.5" />
              {busy === 'poster' ? 'Generating...' : `QR Poster PDF (${posterSize.toUpperCase()})`}
            </button>
          </div>
        </div>

        {/* Selectors */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
          <label className="text-xs font-medium text-slate-600 block">
            Examination
            <select
              value={selectedExamId}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {exams.map((ex) => (
                <option key={ex.exam_id} value={ex.exam_id}>
                  {ex.exam_title} ({ex.academic_session})
                </option>
              ))}
            </select>
          </label>

          {isDistrict ? (
            <label className="text-xs font-medium text-slate-600 block">
              College
              <select
                value={selectedCollegeId}
                onChange={(e) => setSelectedCollegeId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {colleges.map((c) => (
                  <option key={c.college_id} value={c.college_id}>
                    {c.college_name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="text-xs font-medium text-slate-600">
              College
              <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 truncate">
                {activeCollegeName}
              </div>
            </div>
          )}

          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => void handleImportPhones(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={cards.length === 0}
              className="w-full min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Phone List
            </button>
          </div>

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => void exportPhoneTemplateExcel(cards)}
              disabled={cards.length === 0}
              className="flex-1 min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Template
            </button>
            <button
              type="button"
              onClick={() => void loadCards()}
              className="min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center"
              aria-label="Reload results"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingResults ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}
      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {feedback}
        </div>
      ) : null}

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Students</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-[#0F294A] tabular-nums">{stats.total}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Valid Phones Ready</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 tabular-nums">{stats.withPhone}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Marked Sent</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-[#15803D] tabular-nums">{stats.sent}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Dispatch</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-amber-700 tabular-nums">{stats.pending}</p>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'whatsapp' as const, label: 'WhatsApp Share Queue', icon: <MessageCircle className="h-4 w-4" /> },
          { id: 'sms' as const, label: 'SMS Gateway Export', icon: <Send className="h-4 w-4" /> },
          { id: 'poster' as const, label: 'QR Notice-Board Posters', icon: <QrCode className="h-4 w-4" /> },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
              tab === item.id
                ? 'bg-[#0F294A] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* Filters bar for WhatsApp & SMS tabs */}
      {tab !== 'poster' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search roll no, name, father..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs"
            />
          </div>
          <select
            value={yearFilter}
            onChange={(e) => {
              setYearFilter(e.target.value as 'ALL' | '1' | '2');
              setClassFilter('ALL');
            }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
          >
            <option value="ALL">All Parts (I &amp; II)</option>
            <option value="1">Part-I Only</option>
            <option value="2">Part-II Only</option>
          </select>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
          >
            <option value="ALL">All Classes</option>
            {classOptions.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'PASS' | 'FAIL' | 'ABSENT')}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
            >
              <option value="ALL">All Results</option>
              <option value="PASS">PASS</option>
              <option value="FAIL">FAIL</option>
              <option value="ABSENT">ABSENT</option>
            </select>
            <select
              value={sentFilter}
              onChange={(e) => setSentFilter(e.target.value as 'ALL' | 'PENDING' | 'SENT')}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
            >
              <option value="ALL">All</option>
              <option value="PENDING">Pending</option>
              <option value="SENT">Sent</option>
            </select>
          </div>
        </div>
      ) : null}

      {/* TAB 1: WHATSAPP QUEUE */}
      {tab === 'whatsapp' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loadingResults ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading student result cards...</div>
          ) : filteredCards.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No students match the selected filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Student</th>
                    <th className="px-4 py-3 text-left font-semibold">Part / Class</th>
                    <th className="px-4 py-3 text-center font-semibold">Marks / Result</th>
                    <th className="px-4 py-3 text-left font-semibold">Guardian Mobile (PK)</th>
                    <th className="px-4 py-3 text-center font-semibold">Status</th>
                    <th className="px-4 py-3 text-right font-semibold">Dispatch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCards.slice(0, 150).map((c) => {
                    const rawPhone = dispatch.phones[phoneKeyForCard(c)] || '';
                    const norm = normalizePakistanPhone(rawPhone);
                    const sentTimestamp = dispatch.sent_at[sentKeyForCard(c)];
                    const verifyUrl = buildVerifyDeepLink(c);
                    const shareText = buildStudentResultShareText(c, verifyUrl);
                    const waHref = norm.valid
                      ? `https://wa.me/${norm.waDigits}?text=${encodeURIComponent(shareText)}`
                      : `https://wa.me/?text=${encodeURIComponent(shareText)}`;

                    return (
                      <tr key={c.key} className={sentTimestamp ? 'bg-emerald-50/40' : ''}>
                        <td className="px-4 py-3">
                          <p className="font-mono font-semibold text-slate-900">Roll {c.roll_no}</p>
                          <p className="text-slate-700 font-medium">{c.student_name}</p>
                          <p className="text-[11px] text-slate-500">S/O {c.father_name || '—'}</p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="font-semibold text-[#0F294A]">Part-{c.year_level === 2 ? 'II' : 'I'}</span>
                          <p className="text-slate-500">{c.class_name}</p>
                        </td>
                        <td className="px-4 py-3 text-center font-mono tabular-nums whitespace-nowrap">
                          <p className="font-semibold text-slate-900">
                            {c.total_obtained_marks}/{c.total_max_marks}
                          </p>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              c.overall_status === 'PASS'
                                ? 'bg-emerald-100 text-emerald-800'
                                : c.overall_status === 'ABSENT'
                                  ? 'bg-slate-200 text-slate-700'
                                  : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {c.percentage.toFixed(1)}% · {c.overall_status}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="tel"
                            value={rawPhone}
                            onChange={(e) => handlePhoneChange(c, e.target.value)}
                            placeholder="03001234567"
                            className={`w-36 rounded-md border px-2 py-1.5 text-xs font-mono ${
                              rawPhone && !norm.valid ? 'border-red-300 bg-red-50' : 'border-slate-300 bg-white'
                            }`}
                          />
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleSent(c)}
                            className={`px-2 py-1 rounded-full text-[10px] font-semibold border ${
                              sentTimestamp
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-white border-slate-300 text-slate-600'
                            }`}
                          >
                            {sentTimestamp ? 'SENT' : 'PENDING'}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(c)}
                              className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                              title="Copy WhatsApp message"
                            >
                              {copiedKey === c.key ? (
                                <Check className="h-3.5 w-3.5 text-emerald-700" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => handleToggleSent(c, true)}
                              className="px-2.5 py-1.5 rounded-md bg-[#15803D] text-white font-semibold hover:bg-[#166534] inline-flex items-center gap-1"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              Send
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredCards.length > 150 ? (
                <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500">
                  Showing first 150 of {filteredCards.length} students. Use Part/Class filters or export the full SMS CSV.
                </div>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 2: SMS GATEWAY PREVIEW */}
      {tab === 'sms' ? (
        <section className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Telecom Bulk SMS CSV Preview</h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Ready for Pakistan branded SMS portals (Jazz, Telenor, Zong, Ufone). Numbers normalize automatically
                to <code className="font-mono text-slate-800">03XXXXXXXXX</code> and include each student&apos;s Part-I / Part-II verification link.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportSmsCsv}
              disabled={filteredCards.length === 0 || busy !== null}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#1a3d6b] disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download CSV ({filteredCards.length} rows)
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
            {filteredCards.slice(0, 8).map((c) => {
              const rawPhone = dispatch.phones[phoneKeyForCard(c)] || '';
              const norm = normalizePakistanPhone(rawPhone);
              return (
                <div key={c.key} className="p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <span className="font-semibold text-[#0F294A]">
                      {c.student_name} · Roll {c.roll_no} (Part-{c.year_level === 2 ? 'II' : 'I'})
                    </span>
                    <span className="font-mono text-slate-500">
                      {norm.smsLocal || 'No phone number added yet'}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2.5">
                    {buildSmsCompactText(c)}
                  </p>
                </div>
              );
            })}
            {filteredCards.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No students match the selected filters.</div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* TAB 3: QR NOTICE-BOARD POSTERS */}
      {tab === 'poster' ? (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Poster Print Settings</h3>
            <label className="text-xs font-medium text-slate-600 block">
              Paper Size
              <select
                value={posterSize}
                onChange={(e) => setPosterSize(e.target.value as 'a4' | 'a3')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="a4">A4 Portrait (Standard Notice Board)</option>
                <option value="a3">A3 Portrait (Main Gate Banner)</option>
              </select>
            </label>
            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={splitPartQrs}
                onChange={(e) => setSplitPartQrs(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#15803D]"
              />
              <span>
                <strong className="text-slate-900">Show Separate Part-I &amp; Part-II QR Codes</strong>
                <span className="block text-slate-500 mt-0.5">
                  Recommended so parents scanning for Roll No 1 land straight on the right year&apos;s result.
                </span>
              </span>
            </label>
            <label className="text-xs font-medium text-slate-600 block">
              Notice Note on Poster
              <textarea
                rows={3}
                value={posterNote}
                onChange={(e) => setPosterNote(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </label>
            <button
              type="button"
              onClick={handleExportPoster}
              disabled={!activeExam || busy !== null}
              className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Printer className="h-4 w-4" />
              {busy === 'poster' ? 'Generating Poster...' : `Download ${posterSize.toUpperCase()} QR Poster PDF`}
            </button>
          </section>

          <section className="lg:col-span-3 bg-white border-2 border-[#0F294A] rounded-xl overflow-hidden shadow-sm">
            <div className="bg-[#0F294A] text-white px-6 py-5 text-center border-b-4 border-[#15803D]">
              <p className="text-[11px] font-semibold tracking-wider text-emerald-300">
                HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA
              </p>
              <h3 className="mt-1 text-lg font-bold tracking-tight">{activeCollegeName.toUpperCase()}</h3>
            </div>
            <div className="p-6 text-center space-y-4">
              <div>
                <p className="text-xl font-bold text-[#0F294A]">CHECK YOUR RESULT ONLINE</p>
                <p className="text-sm text-slate-600 mt-0.5">
                  {activeExam ? `${activeExam.exam_title} (${activeExam.academic_session})` : 'Select an examination'}
                </p>
              </div>
              {splitPartQrs ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-md mx-auto">
                  <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
                    <span className="inline-block px-3 py-1 rounded bg-[#15803D] text-white text-xs font-bold mb-2">
                      PART-I RESULT
                    </span>
                    {previewQrP1 ? (
                      <img src={previewQrP1} alt="Part-I QR Code" className="w-36 h-36 mx-auto rounded bg-white p-1 border border-slate-200" />
                    ) : (
                      <div className="w-36 h-36 mx-auto bg-slate-200 rounded animate-pulse" />
                    )}
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
                    <span className="inline-block px-3 py-1 rounded bg-[#15803D] text-white text-xs font-bold mb-2">
                      PART-II RESULT
                    </span>
                    {previewQrP2 ? (
                      <img src={previewQrP2} alt="Part-II QR Code" className="w-36 h-36 mx-auto rounded bg-white p-1 border border-slate-200" />
                    ) : (
                      <div className="w-36 h-36 mx-auto bg-slate-200 rounded animate-pulse" />
                    )}
                  </div>
                </div>
              ) : (
                <div className="max-w-[220px] mx-auto border border-[#0F294A] rounded-xl p-3 bg-white">
                  {previewQrMain ? (
                    <img src={previewQrMain} alt="College Results QR Code" className="w-44 h-44 mx-auto" />
                  ) : (
                    <div className="w-44 h-44 mx-auto bg-slate-200 rounded animate-pulse" />
                  )}
                  <p className="mt-1 text-[11px] font-bold text-[#15803D]">SCAN WITH PHONE CAMERA</p>
                </div>
              )}
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-700 max-w-md mx-auto">
                {posterNote}
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
