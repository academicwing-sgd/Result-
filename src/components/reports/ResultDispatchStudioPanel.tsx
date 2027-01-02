import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  MessageCircle,
  MessageSquare,
  Play,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { buildVerifyDeepLink } from '../../services/certificateHallExport';
import {
  getDmcResultLabel,
  groupStudentDmcCards,
  loadQrModule,
  parseSpreadsheetBuffer,
  type StudentDmcCard,
} from '../../services/reportExport';
import { readCachedCollegeBranding } from '../../utils/brandingImages';
import {
  buildCollegePortalUrl,
  buildSafeSmsHref,
  buildSafeWhatsAppHref,
  buildSmsCompactText,
  buildStudentDetailedWhatsAppText,
  exportNoticeBoardQrPosterPdf,
  exportPhoneTemplateExcel,
  exportSmsGatewayCsv,
  formatDispatchStatusLabel,
  getEffectiveChannelStatus,
  normalizePakistanPhone,
  phoneKeyForCard,
  readDispatchState,
  sentKeyForCard,
  writeDispatchState,
  type DispatchStorageState,
} from '../../utils/resultDispatch';
import { CollegeWhatsappNumberCard } from '../controller/CollegeWhatsappNumberCard';
import type {
  AuthUser,
  CollegeBrandingAssets,
  CollegeRecord,
  DispatchDeliveryStatus,
  DispatchStateEntry,
  ExaminationRecord,
} from '../../types/domain';

interface ResultDispatchStudioPanelProps {
  currentUser: AuthUser;
}

type ActiveTab = 'whatsapp' | 'sms' | 'poster';
type StatusFilterValue = 'ALL' | DispatchDeliveryStatus;

function statusBadgeClasses(status: DispatchDeliveryStatus): string {
  if (status === 'CONFIRMED_SENT') {
    return 'bg-emerald-50 border-emerald-200 text-[#15803D]';
  }
  if (status === 'CHAT_OPENED') {
    return 'bg-amber-50 border-amber-200 text-amber-800';
  }
  return 'bg-slate-50 border-slate-200 text-slate-600';
}

function makeDefaultEntry(studentId: string): DispatchStateEntry {
  return {
    student_id: studentId,
    wa_status: 'NOT_OPENED',
    sms_status: 'NOT_OPENED',
    wa_opened_at: null,
    wa_confirmed_at: null,
    sms_opened_at: null,
    sms_confirmed_at: null,
    updated_at: null,
  };
}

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
  const [collegeWhatsappNumber, setCollegeWhatsappNumber] = useState('');

  // Filters
  const [yearFilter, setYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [classFilter, setClassFilter] = useState('ALL');
  const [resultFilter, setResultFilter] = useState<'ALL' | 'PASS' | 'FAIL' | 'ABSENT'>('ALL');
  const [deliveryFilter, setDeliveryFilter] = useState<StatusFilterValue>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Sequential Queue ("Process All Students")
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueKeys, setQueueKeys] = useState<string[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);

  // Message preview modal for single student
  const [previewCard, setPreviewCard] = useState<StudentDmcCard | null>(null);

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
  const pendingPhoneSyncRef = useRef<Map<string, string>>(new Map());
  const phoneSyncTimerRef = useRef<number | null>(null);

  const activeCollegeId = selectedCollegeId || currentUser.college_id || '';
  const activeExam = useMemo(
    () => exams.find((e) => e.exam_id === selectedExamId) || null,
    [exams, selectedExamId]
  );
  const activeCollegeName = useMemo(() => {
    const c = colleges.find((x) => x.college_id === activeCollegeId);
    return c?.college_name || currentUser.college_name || activeCollegeId || 'All Sargodha Colleges';
  }, [colleges, activeCollegeId, currentUser.college_name]);

  // Initial metadata load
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

  // Load results + server dispatch state (merging cleanly with any localStorage records)
  const loadCards = useCallback(async () => {
    if (!selectedExamId) {
      setCards([]);
      return;
    }
    setLoadingResults(true);
    setError(null);
    try {
      const [report, serverDispatch] = await Promise.all([
        apiClient.getAnalyticsReport({
          exam_id: selectedExamId,
          college_id: activeCollegeId || undefined,
        }),
        activeCollegeId
          ? apiClient
              .getDispatchState({ college_id: activeCollegeId, exam_id: selectedExamId })
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      setCards(groupStudentDmcCards(report.student_results || []));

      if (serverDispatch && activeCollegeId) {
        setDispatch((prev) => {
          const nextPhones = { ...prev.phones };
          Object.entries(serverDispatch.phones || {}).forEach(([studentId, mobile]) => {
            if (mobile) nextPhones[`${activeCollegeId}::${studentId}`] = mobile;
          });
          const nextStatuses: Record<string, DispatchStateEntry> = { ...(prev.statuses || {}) };
          Object.entries(serverDispatch.statuses || {}).forEach(([studentId, entry]) => {
            nextStatuses[`${selectedExamId}::${activeCollegeId}::${studentId}`] = entry;
          });
          const next: DispatchStorageState = {
            ...prev,
            phones: nextPhones,
            statuses: nextStatuses,
          };
          writeDispatchState(next);
          return next;
        });
      }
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

  // Flush pending debounced phone saves on unmount
  useEffect(() => {
    return () => {
      if (phoneSyncTimerRef.current) {
        window.clearTimeout(phoneSyncTimerRef.current);
      }
    };
  }, []);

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

  const activeChannel: 'WA' | 'SMS' = tab === 'sms' ? 'SMS' : 'WA';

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
        if (resultFilter !== 'ALL') {
          if (resultFilter === 'FAIL') {
            if (c.overall_status !== 'FAIL' && c.overall_status !== 'COMPARTMENT') return false;
          } else if (c.overall_status !== resultFilter) {
            return false;
          }
        }
        const st = getEffectiveChannelStatus(dispatch, c, activeChannel);
        if (deliveryFilter !== 'ALL' && st !== deliveryFilter) return false;
        if (!q) return true;
        return `${c.roll_no} ${c.student_name} ${c.father_name} ${c.class_name}`.toLowerCase().includes(q);
      })
      .sort(
        (a, b) =>
          a.year_level - b.year_level ||
          a.class_name.localeCompare(b.class_name) ||
          a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true })
      );
  }, [cards, yearFilter, classFilter, resultFilter, deliveryFilter, searchQuery, dispatch, activeChannel]);

  const stats = useMemo(() => {
    const total = cards.length;
    const withPhone = cards.filter((c) => normalizePakistanPhone(dispatch.phones[phoneKeyForCard(c)] || '').valid).length;
    let opened = 0;
    let confirmed = 0;
    cards.forEach((c) => {
      const st = getEffectiveChannelStatus(dispatch, c, activeChannel);
      if (st === 'CHAT_OPENED') opened += 1;
      else if (st === 'CONFIRMED_SENT') confirmed += 1;
    });
    return {
      total,
      withPhone,
      notOpened: Math.max(0, total - opened - confirmed),
      opened,
      confirmed,
    };
  }, [cards, dispatch, activeChannel]);

  const persistDispatch = (next: DispatchStorageState) => {
    setDispatch(next);
    writeDispatchState(next);
  };

  const flushPhoneSync = useCallback(() => {
    if (!activeCollegeId || pendingPhoneSyncRef.current.size === 0) return;
    const entries = Array.from(pendingPhoneSyncRef.current.entries()).map(
      ([student_id, mobile_number]) => ({ student_id, mobile_number })
    );
    pendingPhoneSyncRef.current.clear();
    void apiClient
      .saveDispatchPhones({ college_id: activeCollegeId, entries })
      .catch(() => {
        // Keep local copy safely if backend is older
      });
  }, [activeCollegeId]);

  const handlePhoneChange = (card: StudentDmcCard, value: string) => {
    const pk = phoneKeyForCard(card);
    persistDispatch({
      ...dispatch,
      phones: { ...dispatch.phones, [pk]: value },
    });
    pendingPhoneSyncRef.current.set(card.student_id, value.trim());
    if (phoneSyncTimerRef.current) window.clearTimeout(phoneSyncTimerRef.current);
    phoneSyncTimerRef.current = window.setTimeout(() => {
      flushPhoneSync();
    }, 700);
  };

  const updateChannelStatus = (
    card: StudentDmcCard,
    channel: 'WA' | 'SMS',
    nextStatus: DispatchDeliveryStatus
  ) => {
    const sk = sentKeyForCard(card);
    const now = new Date().toISOString();
    const prevEntry = dispatch.statuses?.[sk] || makeDefaultEntry(card.student_id);
    const updated: DispatchStateEntry = { ...prevEntry, updated_at: now };

    if (channel === 'WA') {
      updated.wa_status = nextStatus;
      if (nextStatus === 'NOT_OPENED') {
        updated.wa_opened_at = null;
        updated.wa_confirmed_at = null;
      } else if (nextStatus === 'CHAT_OPENED') {
        updated.wa_opened_at = updated.wa_opened_at || now;
        updated.wa_confirmed_at = null;
      } else {
        updated.wa_opened_at = updated.wa_opened_at || now;
        updated.wa_confirmed_at = now;
      }
    } else {
      updated.sms_status = nextStatus;
      if (nextStatus === 'NOT_OPENED') {
        updated.sms_opened_at = null;
        updated.sms_confirmed_at = null;
      } else if (nextStatus === 'CHAT_OPENED') {
        updated.sms_opened_at = updated.sms_opened_at || now;
        updated.sms_confirmed_at = null;
      } else {
        updated.sms_opened_at = updated.sms_opened_at || now;
        updated.sms_confirmed_at = now;
      }
    }

    const nextSentAt = { ...dispatch.sent_at };
    if (channel === 'WA') {
      if (nextStatus === 'CONFIRMED_SENT') nextSentAt[sk] = now;
      else delete nextSentAt[sk];
    }

    persistDispatch({
      ...dispatch,
      sent_at: nextSentAt,
      statuses: {
        ...(dispatch.statuses || {}),
        [sk]: updated,
      },
    });

    if (card.college_id && card.exam_id) {
      void apiClient
        .updateDispatchStatus({
          college_id: card.college_id,
          exam_id: card.exam_id,
          student_id: card.student_id,
          channel,
          status: nextStatus,
        })
        .catch(() => {
          // Local state already persisted as safe fallback
        });
    }
  };

  const getCardMessageText = (card: StudentDmcCard) => {
    const verifyUrl = buildVerifyDeepLink(card);
    return buildStudentDetailedWhatsAppText(card, {
      verifyUrl,
      collegeWhatsappNumber: collegeWhatsappNumber || undefined,
    });
  };

  const handleCopyMessage = async (card: StudentDmcCard, channel: 'WA' | 'SMS' = 'WA') => {
    const text = channel === 'SMS' ? buildSmsCompactText(card) : getCardMessageText(card);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(`${channel}-${card.key}`);
      window.setTimeout(
        () => setCopiedKey((prev) => (prev === `${channel}-${card.key}` ? null : prev)),
        1800
      );
    } catch {
      setError('Clipboard copy blocked by browser permission.');
    }
  };

  const handleStartQueue = (includeOpened = false) => {
    const eligible = filteredCards.filter((c) => {
      const norm = normalizePakistanPhone(dispatch.phones[phoneKeyForCard(c)] || '');
      if (!norm.valid) return false;
      const st = getEffectiveChannelStatus(dispatch, c, 'WA');
      if (st === 'CONFIRMED_SENT') return false;
      if (!includeOpened && st === 'CHAT_OPENED') return false;
      return true;
    });

    if (eligible.length === 0) {
      const fallback = filteredCards.filter((c) =>
        normalizePakistanPhone(dispatch.phones[phoneKeyForCard(c)] || '').valid
      );
      if (fallback.length === 0) {
        setError('Add or import valid student mobile numbers first before starting the sequential queue.');
        return;
      }
      setQueueKeys(fallback.map((c) => c.key));
      setQueueIndex(0);
      setQueueOpen(true);
      return;
    }

    setError(null);
    setQueueKeys(eligible.map((c) => c.key));
    setQueueIndex(0);
    setQueueOpen(true);
  };

  const queueCard = useMemo(() => {
    if (!queueOpen || queueKeys.length === 0) return null;
    const key = queueKeys[queueIndex];
    return cards.find((c) => c.key === key) || null;
  }, [queueOpen, queueKeys, queueIndex, cards]);

  const handleImportPhones = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setFeedback(null);
    try {
      const buf = await file.arrayBuffer();
      const rows = await parseSpreadsheetBuffer(buf);
      const nextPhones = { ...dispatch.phones };
      const serverEntries: Array<{ student_id: string; mobile_number: string }> = [];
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
          serverEntries.push({ student_id: c.student_id, mobile_number: phone });
          matched += 1;
        });
      });

      persistDispatch({ ...dispatch, phones: nextPhones });
      if (activeCollegeId && serverEntries.length > 0) {
        void apiClient
          .saveDispatchPhones({ college_id: activeCollegeId, entries: serverEntries })
          .catch(() => {
            // Local state already persisted
          });
      }
      setFeedback(`Imported mobile numbers for ${matched} student record(s).`);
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
      setFeedback(`Exported SMS CSV for ${filteredCards.length} student(s).`);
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

  const readyQueueCount = useMemo(
    () =>
      filteredCards.filter((c) => {
        const norm = normalizePakistanPhone(dispatch.phones[phoneKeyForCard(c)] || '');
        if (!norm.valid) return false;
        return getEffectiveChannelStatus(dispatch, c, 'WA') !== 'CONFIRMED_SENT';
      }).length,
    [filteredCards, dispatch]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#15803D]">
              Click-to-Chat Outreach · No Business API or Paid Gateway
            </p>
            <h2 className="mt-1 text-xl font-semibold text-[#0F294A]">
              WhatsApp &amp; SMS Result Sharing Studio
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Send personalized subject-wise results manually using free WhatsApp{' '}
              <span className="font-mono text-xs">wa.me</span> links and native phone{' '}
              <span className="font-mono text-xs">sms:</span> links, or print QR Notice-Board Posters.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setTab('whatsapp');
                handleStartQueue(true);
              }}
              disabled={filteredCards.length === 0 || busy !== null}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Play className="h-3.5 w-3.5" />
              Process All Students ({readyQueueCount})
            </button>
            <button
              type="button"
              onClick={handleExportSmsCsv}
              disabled={filteredCards.length === 0 || busy !== null}
              className="min-h-[42px] px-3.5 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#1a3d6b] disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              {busy === 'sms' ? 'Exporting...' : 'SMS CSV'}
            </button>
            <button
              type="button"
              onClick={handleExportPoster}
              disabled={!activeExam || busy !== null}
              className="min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Printer className="h-3.5 w-3.5" />
              {busy === 'poster' ? 'Generating...' : `QR Poster (${posterSize.toUpperCase()})`}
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
              className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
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
                className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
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
              <div className="mt-1 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 truncate flex items-center">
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
              className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Mobile Numbers
            </button>
          </div>

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => void exportPhoneTemplateExcel(cards)}
              disabled={cards.length === 0}
              className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Template
            </button>
            <button
              type="button"
              onClick={() => void loadCards()}
              className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center"
              aria-label="Reload results"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingResults ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </section>

      {/* Official College Personal WhatsApp Number Card */}
      {activeCollegeId && tab !== 'poster' ? (
        <CollegeWhatsappNumberCard
          collegeId={activeCollegeId}
          collegeName={activeCollegeName}
          compact
          onSaved={setCollegeWhatsappNumber}
        />
      ) : null}

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="text-red-500 hover:text-red-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {/* KPI Strip — Honest Manual Tracking */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Students</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-[#0F294A] tabular-nums">{stats.total}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Valid Mobiles</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 tabular-nums">{stats.withPhone}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Not Opened</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-700 tabular-nums">{stats.notOpened}</p>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4">
          <p className="text-xs text-amber-700">Chat Opened</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-amber-700 tabular-nums">{stats.opened}</p>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-4 col-span-2 sm:col-span-1">
          <p className="text-xs text-[#15803D]">Confirmed Sent</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-[#15803D] tabular-nums">{stats.confirmed}</p>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'whatsapp' as const, label: 'Send Results via WhatsApp', icon: <MessageCircle className="h-4 w-4" /> },
          { id: 'sms' as const, label: 'Native SMS & CSV', icon: <MessageSquare className="h-4 w-4" /> },
          { id: 'poster' as const, label: 'QR Notice-Board Posters', icon: <QrCode className="h-4 w-4" /> },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[42px] px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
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
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs"
            />
          </div>
          <select
            value={yearFilter}
            onChange={(e) => {
              setYearFilter(e.target.value as 'ALL' | '1' | '2');
              setClassFilter('ALL');
            }}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
          >
            <option value="ALL">All Parts (I &amp; II)</option>
            <option value="1">Part-I Only</option>
            <option value="2">Part-II Only</option>
          </select>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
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
              value={resultFilter}
              onChange={(e) => setResultFilter(e.target.value as 'ALL' | 'PASS' | 'FAIL' | 'ABSENT')}
              className="flex-1 min-h-[40px] rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
            >
              <option value="ALL">All Results</option>
              <option value="PASS">PASS</option>
              <option value="FAIL">FAIL / FAILED</option>
              <option value="ABSENT">ABSENT</option>
            </select>
            <select
              value={deliveryFilter}
              onChange={(e) => setDeliveryFilter(e.target.value as StatusFilterValue)}
              className="flex-1 min-h-[40px] rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="NOT_OPENED">Not Opened</option>
              <option value="CHAT_OPENED">Chat Opened</option>
              <option value="CONFIRMED_SENT">Confirmed Sent</option>
            </select>
          </div>
        </div>
      ) : null}

      {/* TAB 1: WHATSAPP CLICK-TO-CHAT QUEUE */}
      {tab === 'whatsapp' ? (
        <section className="space-y-3">
          {/* Quick Process All Banner */}
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-emerald-950 leading-relaxed">
              <strong>Manual Sending &amp; Honest Tracking:</strong> Opening a WhatsApp link marks
              the row as <span className="font-semibold">Chat Opened</span>—never automatically
              delivered. After you press Send in WhatsApp, return and tap{' '}
              <span className="font-semibold">Confirm Sent</span>.
            </div>
            <button
              type="button"
              onClick={() => handleStartQueue(false)}
              disabled={filteredCards.length === 0}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Process All Students
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingResults ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading student result cards...</div>
            ) : filteredCards.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No students match the selected filters.
              </div>
            ) : (
              <>
                {/* Mobile / Android Card List */}
                <div className="md:hidden divide-y divide-slate-200">
                  {filteredCards.slice(0, 150).map((c) => {
                    const rawPhone = dispatch.phones[phoneKeyForCard(c)] || '';
                    const norm = normalizePakistanPhone(rawPhone);
                    const waStatus = getEffectiveChannelStatus(dispatch, c, 'WA');
                    const message = getCardMessageText(c);
                    const waHref = buildSafeWhatsAppHref(rawPhone, message);
                    const smsHref = buildSafeSmsHref(rawPhone, buildSmsCompactText(c));
                    const resultLabel = getDmcResultLabel(c);

                    return (
                      <article
                        key={c.key}
                        className={`p-4 space-y-3 ${
                          waStatus === 'CONFIRMED_SENT'
                            ? 'bg-emerald-50/40'
                            : waStatus === 'CHAT_OPENED'
                              ? 'bg-amber-50/30'
                              : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-mono text-xs font-bold text-[#0F294A]">
                              Roll {c.roll_no} · Part-{c.year_level === 2 ? 'II' : 'I'}
                            </p>
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {c.student_name}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {c.class_name} · S/O {c.father_name || '—'}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              {c.total_obtained_marks}/{c.total_max_marks}
                            </p>
                            <span
                              className={`inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                resultLabel === 'PASS'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : resultLabel === 'ABSENT'
                                    ? 'bg-slate-200 text-slate-700'
                                    : 'bg-red-100 text-red-700'
                              }`}
                            >
                              {c.percentage.toFixed(1)}% · {resultLabel}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="tel"
                            inputMode="tel"
                            value={rawPhone}
                            onChange={(e) => handlePhoneChange(c, e.target.value)}
                            placeholder="Student mobile: 03001234567"
                            className={`flex-1 min-h-[42px] rounded-lg border px-3 py-2 text-sm font-mono ${
                              rawPhone && !norm.valid
                                ? 'border-red-300 bg-red-50'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setPreviewCard(c)}
                            className="min-h-[42px] min-w-[42px] rounded-lg border border-slate-300 bg-white text-slate-700 inline-flex items-center justify-center"
                            aria-label="Preview message"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${statusBadgeClasses(
                              waStatus
                            )}`}
                          >
                            {formatDispatchStatusLabel(waStatus)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {waStatus !== 'CONFIRMED_SENT' ? (
                              <button
                                type="button"
                                onClick={() => updateChannelStatus(c, 'WA', 'CONFIRMED_SENT')}
                                className="min-h-[34px] px-2.5 rounded-md border border-emerald-300 bg-white text-[11px] font-semibold text-[#15803D]"
                              >
                                Confirm Sent
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => updateChannelStatus(c, 'WA', 'NOT_OPENED')}
                                className="min-h-[34px] px-2.5 rounded-md border border-slate-300 bg-white text-[11px] font-medium text-slate-600 inline-flex items-center gap-1"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Reset
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          {waHref ? (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => {
                                if (waStatus === 'NOT_OPENED') {
                                  updateChannelStatus(c, 'WA', 'CHAT_OPENED');
                                }
                              }}
                              className="min-h-[44px] px-3 rounded-lg bg-[#15803D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:bg-[#166534]"
                            >
                              <MessageCircle className="h-4 w-4" />
                              WhatsApp
                            </a>
                          ) : (
                            <span className="min-h-[44px] px-3 rounded-lg bg-slate-100 text-slate-400 text-xs font-semibold inline-flex items-center justify-center gap-1.5">
                              <MessageCircle className="h-4 w-4" />
                              Add Mobile
                            </span>
                          )}

                          {smsHref ? (
                            <a
                              href={smsHref}
                              onClick={() => {
                                if (getEffectiveChannelStatus(dispatch, c, 'SMS') === 'NOT_OPENED') {
                                  updateChannelStatus(c, 'SMS', 'CHAT_OPENED');
                                }
                              }}
                              className="min-h-[44px] px-3 rounded-lg bg-[#0F294A] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                            >
                              <MessageSquare className="h-4 w-4" />
                              Open SMS
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(c, 'WA')}
                              className="min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                            >
                              {copiedKey === `WA-${c.key}` ? (
                                <>
                                  <Check className="h-4 w-4 text-[#15803D]" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-4 w-4" />
                                  Copy Text
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider">
                      <tr>
                        <th className="px-4 py-3 text-left font-semibold">Student</th>
                        <th className="px-4 py-3 text-left font-semibold">Part / Class</th>
                        <th className="px-4 py-3 text-center font-semibold">Marks / Result</th>
                        <th className="px-4 py-3 text-left font-semibold">Student Mobile</th>
                        <th className="px-4 py-3 text-center font-semibold">Status</th>
                        <th className="px-4 py-3 text-right font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCards.slice(0, 150).map((c) => {
                        const rawPhone = dispatch.phones[phoneKeyForCard(c)] || '';
                        const norm = normalizePakistanPhone(rawPhone);
                        const waStatus = getEffectiveChannelStatus(dispatch, c, 'WA');
                        const message = getCardMessageText(c);
                        const waHref = buildSafeWhatsAppHref(rawPhone, message);
                        const smsHref = buildSafeSmsHref(rawPhone, buildSmsCompactText(c));
                        const resultLabel = getDmcResultLabel(c);

                        return (
                          <tr
                            key={c.key}
                            className={
                              waStatus === 'CONFIRMED_SENT'
                                ? 'bg-emerald-50/40'
                                : waStatus === 'CHAT_OPENED'
                                  ? 'bg-amber-50/30'
                                  : ''
                            }
                          >
                            <td className="px-4 py-3">
                              <p className="font-mono font-semibold text-slate-900">Roll {c.roll_no}</p>
                              <p className="text-slate-800 font-medium">{c.student_name}</p>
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
                                  resultLabel === 'PASS'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : resultLabel === 'ABSENT'
                                      ? 'bg-slate-200 text-slate-700'
                                      : 'bg-red-100 text-red-700'
                                }`}
                              >
                                {c.percentage.toFixed(1)}% · {resultLabel}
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
                              <div className="flex flex-col items-center gap-1">
                                <span
                                  className={`px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${statusBadgeClasses(
                                    waStatus
                                  )}`}
                                >
                                  {formatDispatchStatusLabel(waStatus)}
                                </span>
                                {waStatus !== 'CONFIRMED_SENT' ? (
                                  <button
                                    type="button"
                                    onClick={() => updateChannelStatus(c, 'WA', 'CONFIRMED_SENT')}
                                    className="text-[10px] font-semibold text-[#15803D] hover:underline"
                                  >
                                    Mark Confirmed Sent
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => updateChannelStatus(c, 'WA', 'NOT_OPENED')}
                                    className="text-[10px] font-medium text-slate-500 hover:underline"
                                  >
                                    Reset to Not Opened
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setPreviewCard(c)}
                                  className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                  title="Preview personalized message"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyMessage(c, 'WA')}
                                  className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                  title="Copy WhatsApp message"
                                >
                                  {copiedKey === `WA-${c.key}` ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                {smsHref ? (
                                  <a
                                    href={smsHref}
                                    onClick={() => {
                                      if (getEffectiveChannelStatus(dispatch, c, 'SMS') === 'NOT_OPENED') {
                                        updateChannelStatus(c, 'SMS', 'CHAT_OPENED');
                                      }
                                    }}
                                    className="px-2 py-1.5 rounded-md border border-slate-300 bg-white text-[#0F294A] font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
                                    title="Open in device SMS app"
                                  >
                                    <MessageSquare className="h-3.5 w-3.5" />
                                    SMS
                                  </a>
                                ) : null}
                                {waHref ? (
                                  <a
                                    href={waHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => {
                                      if (waStatus === 'NOT_OPENED') {
                                        updateChannelStatus(c, 'WA', 'CHAT_OPENED');
                                      }
                                    }}
                                    className="px-2.5 py-1.5 rounded-md bg-[#15803D] text-white font-semibold hover:bg-[#166534] inline-flex items-center gap-1"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    WhatsApp
                                  </a>
                                ) : (
                                  <span
                                    className="px-2.5 py-1.5 rounded-md bg-slate-100 text-slate-400 font-semibold inline-flex items-center gap-1"
                                    title="Enter a valid student mobile number first"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    No Phone
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {filteredCards.length > 150 ? (
                  <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-500">
                    Showing first 150 of {filteredCards.length} students. Use Part/Class filters to process remaining students.
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>
      ) : null}

      {/* TAB 2: NATIVE SMS & CSV EXPORT */}
      {tab === 'sms' ? (
        <section className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Native Phone SMS (<span className="font-mono">sms:</span>) &amp; Bulk CSV Export
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Tap <strong>Open SMS</strong> on Android/mobile to launch your phone&apos;s built-in Messages app
                with the pre-filled result for manual review and sending, or download a CSV for Pakistan SMS portals.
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
            {filteredCards.slice(0, 100).map((c) => {
              const rawPhone = dispatch.phones[phoneKeyForCard(c)] || '';
              const norm = normalizePakistanPhone(rawPhone);
              const smsText = buildSmsCompactText(c);
              const smsHref = buildSafeSmsHref(rawPhone, smsText);
              const smsStatus = getEffectiveChannelStatus(dispatch, c, 'SMS');

              return (
                <div key={c.key} className="p-4 text-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#0F294A]">
                        {c.student_name} · Roll {c.roll_no} (Part-{c.year_level === 2 ? 'II' : 'I'})
                      </span>
                      <span className="ml-2 font-mono text-slate-500">
                        {norm.smsLocal || 'No mobile number'}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${statusBadgeClasses(
                        smsStatus
                      )}`}
                    >
                      {formatDispatchStatusLabel(smsStatus)}
                    </span>
                  </div>

                  <p className="font-mono text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2.5 whitespace-pre-wrap break-words">
                    {smsText}
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    {smsHref ? (
                      <a
                        href={smsHref}
                        onClick={() => {
                          if (smsStatus === 'NOT_OPENED') {
                            updateChannelStatus(c, 'SMS', 'CHAT_OPENED');
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-lg bg-[#0F294A] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Open SMS App
                      </a>
                    ) : (
                      <span className="min-h-[38px] px-3.5 rounded-lg bg-slate-100 text-slate-400 text-xs font-semibold inline-flex items-center gap-1.5">
                        Add Mobile in WhatsApp Tab
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleCopyMessage(c, 'SMS')}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {copiedKey === `SMS-${c.key}` ? (
                        <Check className="h-3.5 w-3.5 text-[#15803D]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey === `SMS-${c.key}` ? 'Copied' : 'Copy SMS'}
                    </button>

                    {smsStatus !== 'CONFIRMED_SENT' ? (
                      <button
                        type="button"
                        onClick={() => updateChannelStatus(c, 'SMS', 'CONFIRMED_SENT')}
                        className="min-h-[38px] px-3 rounded-lg border border-emerald-300 bg-emerald-50 text-[#15803D] text-xs font-semibold"
                      >
                        Confirm Sent
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => updateChannelStatus(c, 'SMS', 'NOT_OPENED')}
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-medium"
                      >
                        Reset
                      </button>
                    )}
                  </div>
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

      {/* SEQUENTIAL "PROCESS ALL STUDENTS" MODAL (Android-friendly) */}
      {queueOpen && queueCard ? (() => {
        const rawPhone = dispatch.phones[phoneKeyForCard(queueCard)] || '';
        const norm = normalizePakistanPhone(rawPhone);
        const msg = getCardMessageText(queueCard);
        const waHref = buildSafeWhatsAppHref(rawPhone, msg);
        const smsHref = buildSafeSmsHref(rawPhone, buildSmsCompactText(queueCard));
        const waStatus = getEffectiveChannelStatus(dispatch, queueCard, 'WA');
        const resultLabel = getDmcResultLabel(queueCard);
        const isLast = queueIndex >= queueKeys.length - 1;
        const pct = queueKeys.length > 0 ? Math.round(((queueIndex + 1) / queueKeys.length) * 100) : 0;

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
              <div className="px-5 py-4 bg-[#0F294A] text-white flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                    Sequential WhatsApp Queue · {queueIndex + 1} of {queueKeys.length}
                  </p>
                  <h3 className="text-base font-semibold leading-tight mt-0.5">
                    {queueCard.student_name} (Roll {queueCard.roll_no})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setQueueOpen(false)}
                  aria-label="Close queue"
                  className="h-9 w-9 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center justify-center shrink-0"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="h-1.5 w-full bg-slate-200">
                <div className="h-full bg-[#15803D] transition-all" style={{ width: `${pct}%` }} />
              </div>

              <div className="p-5 space-y-4 overflow-y-auto">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {queueCard.class_name} · Part-{queueCard.year_level === 2 ? 'II' : 'I'}
                    </p>
                    <p className="font-mono text-slate-600 mt-0.5">
                      To: {norm.smsLocal || rawPhone || 'No valid number'}
                    </p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadgeClasses(
                        waStatus
                      )}`}
                    >
                      {formatDispatchStatusLabel(waStatus)}
                    </span>
                    <p className="font-mono text-xs font-bold text-slate-900 mt-1">
                      {queueCard.total_obtained_marks}/{queueCard.total_max_marks} · {resultLabel}
                    </p>
                  </div>
                </div>

                {collegeWhatsappNumber ? (
                  <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    Intended sender WhatsApp: <strong className="font-mono">{collegeWhatsappNumber}</strong>.
                    Make sure this account is active in WhatsApp on your phone/browser before pressing Send.
                  </p>
                ) : null}

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    Personalized Result Message Preview
                  </p>
                  <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-3.5 max-h-52 overflow-y-auto">
                    {msg}
                  </pre>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {waHref ? (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (waStatus === 'NOT_OPENED') {
                          updateChannelStatus(queueCard, 'WA', 'CHAT_OPENED');
                        }
                      }}
                      className="min-h-[48px] px-4 rounded-xl bg-[#15803D] text-white text-sm font-semibold hover:bg-[#166534] inline-flex items-center justify-center gap-2"
                    >
                      <MessageCircle className="h-4 w-4" />
                      1. Open WhatsApp Chat
                      <ExternalLink className="h-3.5 w-3.5 opacity-80" />
                    </a>
                  ) : (
                    <div className="min-h-[48px] px-4 rounded-xl bg-slate-100 text-slate-500 text-xs font-semibold inline-flex items-center justify-center">
                      No valid mobile number
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      updateChannelStatus(queueCard, 'WA', 'CONFIRMED_SENT');
                      if (!isLast) setQueueIndex((i) => i + 1);
                      else {
                        setQueueOpen(false);
                        setFeedback(`Finished processing all ${queueKeys.length} student(s) in queue.`);
                      }
                    }}
                    className="min-h-[48px] px-4 rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#1a3d6b] inline-flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {isLast ? '2. Confirm Sent & Finish' : '2. Confirm Sent & Next'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={queueIndex === 0}
                    onClick={() => setQueueIndex((i) => Math.max(0, i - 1))}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 disabled:opacity-40 inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </button>

                  {smsHref ? (
                    <a
                      href={smsHref}
                      onClick={() => {
                        if (getEffectiveChannelStatus(dispatch, queueCard, 'SMS') === 'NOT_OPENED') {
                          updateChannelStatus(queueCard, 'SMS', 'CHAT_OPENED');
                        }
                      }}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[#0F294A] inline-flex items-center gap-1.5"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Send via SMS
                    </a>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      if (!isLast) setQueueIndex((i) => i + 1);
                      else setQueueOpen(false);
                    }}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                  >
                    {isLast ? 'Close' : 'Skip'}
                    {!isLast ? <ChevronRight className="h-4 w-4" /> : null}
                  </button>
                </div>

                <p className="text-[11px] text-slate-500 text-center">
                  Tap <strong>Open WhatsApp Chat</strong>, press Send inside WhatsApp manually, then
                  return here and tap <strong>Confirm Sent &amp; Next</strong>.
                </p>
              </div>
            </div>
          </div>
        );
      })() : null}

      {/* SINGLE STUDENT MESSAGE PREVIEW MODAL */}
      {previewCard ? (() => {
        const msg = getCardMessageText(previewCard);
        const rawPhone = dispatch.phones[phoneKeyForCard(previewCard)] || '';
        const waHref = buildSafeWhatsAppHref(rawPhone, msg);
        const smsHref = buildSafeSmsHref(rawPhone, buildSmsCompactText(previewCard));
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 bg-[#0F294A] text-white flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  Message Preview · Roll {previewCard.roll_no}
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewCard(null)}
                  aria-label="Close preview"
                  className="h-8 w-8 rounded-lg hover:bg-white/15 inline-flex items-center justify-center"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-4 space-y-3">
                <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-3.5 max-h-72 overflow-y-auto">
                  {msg}
                </pre>
                <div className="flex flex-wrap gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => void handleCopyMessage(previewCard, 'WA')}
                    className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedKey === `WA-${previewCard.key}` ? 'Copied!' : 'Copy'}
                  </button>
                  {smsHref ? (
                    <a
                      href={smsHref}
                      onClick={() => {
                        if (getEffectiveChannelStatus(dispatch, previewCard, 'SMS') === 'NOT_OPENED') {
                          updateChannelStatus(previewCard, 'SMS', 'CHAT_OPENED');
                        }
                      }}
                      className="min-h-[40px] px-3.5 rounded-lg bg-[#0F294A] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Open SMS
                    </a>
                  ) : null}
                  {waHref ? (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (getEffectiveChannelStatus(dispatch, previewCard, 'WA') === 'NOT_OPENED') {
                          updateChannelStatus(previewCard, 'WA', 'CHAT_OPENED');
                        }
                      }}
                      className="min-h-[40px] px-3.5 rounded-lg bg-[#15803D] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      Open WhatsApp
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        );
      })() : null}
    </div>
  );
}
