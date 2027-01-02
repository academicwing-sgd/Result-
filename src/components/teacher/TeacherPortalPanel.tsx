import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  History,
  Lock,
  Printer,
  Save,
  Search,
  Send,
  Upload,
  UserCheck,
} from 'lucide-react';
import type { Virtualizer } from '@tanstack/react-virtual';
import { apiClient } from '../../services/apiClient';
import { VirtualTableBody } from '../common/VirtualTable';
import {
  downloadTeacherMarksTemplateExcel,
  exportBlankAttendanceSheetPdf,
  exportSubjectAwardListPdf,
  parseSpreadsheetWorkbook,
  preloadPdfDeps,
  type GeneratedPdfDownload,
  type ParsedSpreadsheetWorkbook,
} from '../../services/reportExport';
import {
  buildClassMergeModel,
  formatClassNameForPdf,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import { isUnknownActionError } from '../../utils/academicScheme';
import {
  getHiddenStudentIdsForAssignment,
  readCachedRosterExclusions,
  ROSTER_EXCLUSIONS_EVENT,
  updateCachedAssignmentExclusions,
  writeCachedRosterExclusions,
  type RosterExclusionsMap,
} from '../../utils/teacherRosterFilter';
import type {
  ClassRecord,
  SubjectRecord,
  TeacherDashboardResponse,
  TeacherDashboardSheetItem,
  TeacherMarkEntryInput,
  TeacherMarkSheetResponse,
  TeacherSubmissionStatus,
} from '../../types/domain';

export type TeacherViewMode = 'overview' | 'results' | 'history' | 'profile';

function formatSectionSuffix(sectionName?: string | null): string {
  const clean = String(sectionName || '').trim();
  if (!clean) return '';
  return ` · ${/^sec(tion)?\b/i.test(clean) ? clean : `Sec ${clean}`}`;
}

function getSheetSelectKey(item: {
  exam_id: string;
  assignment_id?: string | null;
  submission_id?: string | null;
  class_id: string;
  subject_id: string;
}): string {
  const scope = String(item.assignment_id || '').trim() || String(item.submission_id || '').trim();
  return scope ? `${item.exam_id}::${scope}` : `${item.exam_id}::${item.class_id}::${item.subject_id}`;
}

interface TeacherPortalPanelProps {
  viewMode: TeacherViewMode;
  onSelectNav: (navId: string) => void;
}

interface DraftRowState {
  student_id: string;
  roll_no: string;
  registration_no: string;
  student_name: string;
  father_name: string;
  section_name: string;
  marks_input: string;
  is_absent: boolean;
  result_status: 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING';
  teacher_remark: string;
}

interface MarksImportPreviewRow {
  excel_row: number;
  roll_input: string;
  student_id: string | null;
  student_name: string;
  current_display: string;
  incoming_display: string;
  status: 'NEW' | 'OVERWRITE' | 'UNCHANGED' | 'INVALID' | 'UNMATCHED';
  message: string;
  patch: Partial<DraftRowState> | null;
}

function statusLabel(status: TeacherSubmissionStatus): string {
  switch (status) {
    case 'NOT_STARTED':
      return 'NOT_STARTED';
    case 'DRAFT':
      return 'DRAFT';
    case 'SUBMITTED':
      return 'TEACHER_SUBMITTED';
    case 'RETURNED':
      return 'CONTROLLER_RETURNED';
    case 'APPROVED':
      return 'CONTROLLER_APPROVED';
    default:
      return status;
  }
}

function statusTextClass(status: TeacherSubmissionStatus): string {
  switch (status) {
    case 'APPROVED':
      return 'text-[#15803D] font-semibold';
    case 'SUBMITTED':
      return 'text-[#0F294A] font-semibold';
    case 'RETURNED':
      return 'text-amber-700 font-semibold';
    case 'DRAFT':
      return 'text-slate-700 font-medium';
    default:
      return 'text-slate-500';
  }
}

export function TeacherPortalPanel({ viewMode, onSelectNav }: TeacherPortalPanelProps) {
  const [dashboard, setDashboard] = useState<TeacherDashboardResponse | null>(null);
  const [loadingDash, setLoadingDash] = useState(true);
  const [dashError, setDashError] = useState<string | null>(null);

  // Overview & History filters
  const [examFilter, setExamFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Selected Sheet & Mark Entry state
  const [selectedSheetKey, setSelectedSheetKey] = useState<{
    exam_id?: string;
    assignment_id?: string;
    submission_id?: string;
  } | null>(null);
  const [sheet, setSheet] = useState<TeacherMarkSheetResponse | null>(null);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetNotice, setSheetNotice] = useState<string | null>(null);
  const [draftRows, setDraftRows] = useState<DraftRowState[]>([]);
  const [dirty, setDirty] = useState(false);

  // Sheet Filtering & Bulk Paste Modal
  const [studentSearch, setStudentSearch] = useState('');
  const [studentStatusFilter, setStudentStatusFilter] = useState<'ALL' | 'PENDING' | 'PASS' | 'FAIL' | 'ABSENT'>('ALL');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkReport, setBulkReport] = useState<string | null>(null);
  const [marksWorkbook, setMarksWorkbook] = useState<ParsedSpreadsheetWorkbook | null>(null);
  const [marksSheetName, setMarksSheetName] = useState('');
  const [marksFileName, setMarksFileName] = useState('');
  const [marksOverwriteExisting, setMarksOverwriteExisting] = useState(true);
  const [marksPreviewRows, setMarksPreviewRows] = useState<MarksImportPreviewRow[] | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submittingSheet, setSubmittingSheet] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [exportingPdfMode, setExportingPdfMode] = useState<'award' | 'blank' | null>(null);
  const [pdfDownload, setPdfDownload] = useState<GeneratedPdfDownload | null>(null);
  const [quickExportKey, setQuickExportKey] = useState<string | null>(null);
  const [quickPdfDownload, setQuickPdfDownload] = useState<GeneratedPdfDownload | null>(null);
  const [quickExportError, setQuickExportError] = useState<string | null>(null);

  const desktopInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const mobileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const desktopTableScrollRef = useRef<HTMLDivElement | null>(null);
  const desktopVirtualizerRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(null);
  const marksFileInputRef = useRef<HTMLInputElement | null>(null);

  const draftBackupKey = useMemo(() => {
    if (!sheet) return null;
    return `hed_teacher_unsaved_${sheet.exam.exam_id}_${sheet.assignment.assignment_id}`;
  }, [sheet]);

  const clearLocalDraftBackup = useCallback((examId: string, assignmentId: string) => {
    try {
      window.sessionStorage.removeItem(`hed_teacher_unsaved_${examId}_${assignmentId}`);
    } catch {
      // Ignore storage unavailability
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoadingDash(true);
    setDashError(null);
    try {
      const res = await apiClient.getTeacherPortalDashboard();
      setDashboard(res);
    } catch (err) {
      setDashError(err instanceof Error ? err.message : 'Unable to load Teacher Portal data.');
    } finally {
      setLoadingDash(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    void preloadPdfDeps();
  }, [loadDashboard]);

  const teacherCollegeId = dashboard?.profile?.college_id || null;
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(null)
  );
  const [rosterExclusionsMap, setRosterExclusionsMap] = useState<RosterExclusionsMap>(() =>
    readCachedRosterExclusions()
  );
  const [showHiddenDrawer, setShowHiddenDrawer] = useState(false);
  const [hidingBusyId, setHidingBusyId] = useState<string | null>(null);
  const [hiddenStudentMeta, setHiddenStudentMeta] = useState<
    Record<string, { roll_no: string; student_name: string }>
  >({});

  useEffect(() => {
    apiClient
      .getRosterExclusions()
      .then((map) => {
        setRosterExclusionsMap(map);
        writeCachedRosterExclusions(map);
      })
      .catch(() => {
        setRosterExclusionsMap(readCachedRosterExclusions());
      });
    const onExclusionsChange = (evt: Event) => {
      const detail = (evt as CustomEvent<RosterExclusionsMap>).detail;
      if (detail) setRosterExclusionsMap(detail);
    };
    window.addEventListener(ROSTER_EXCLUSIONS_EVENT, onExclusionsChange);
    return () => window.removeEventListener(ROSTER_EXCLUSIONS_EVENT, onExclusionsChange);
  }, []);

  const [catalogSubjectsById, setCatalogSubjectsById] = useState<Map<string, SubjectRecord>>(() => new Map());
  useEffect(() => {
    apiClient
      .listSubjects()
      .then((rows) => {
        if (Array.isArray(rows)) {
          setCatalogSubjectsById(new Map(rows.map((s) => [s.subject_id, s])));
        }
      })
      .catch(() => {
        // Optional lookup; ignore if restricted for role or temporarily offline
      });
  }, []);

  const catalogMarksMismatch = useMemo(() => {
    if (!sheet || sheet.config.grading_mode !== 'MARKS') return null;
    const cat = catalogSubjectsById.get(sheet.assignment.subject_id);
    if (!cat || cat.grading_mode !== 'MARKS') return null;
    if (cat.default_max_marks !== sheet.config.max_marks || cat.default_pass_marks !== sheet.config.pass_marks) {
      return {
        sheetMax: sheet.config.max_marks,
        sheetPass: sheet.config.pass_marks,
        catalogMax: cat.default_max_marks,
        catalogPass: cat.default_pass_marks,
      };
    }
    return null;
  }, [sheet, catalogSubjectsById]);

  useEffect(() => {
    setClassMergePrefs(readCollegeClassMergePrefs(teacherCollegeId));
    const onClassChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === teacherCollegeId) {
        setClassMergePrefs(readCollegeClassMergePrefs(teacherCollegeId));
      }
    };
    window.addEventListener(OFFERED_CLASSES_EVENT, onClassChange);
    return () => window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
  }, [teacherCollegeId]);

  const teacherClassRecords: ClassRecord[] = useMemo(() => {
    const map = new Map<string, ClassRecord>();
    for (const c of dashboard?.profile?.assigned_classes || []) {
      map.set(c.class_id, {
        class_id: c.class_id,
        class_code: c.class_code,
        class_name: c.class_name,
        year_level: c.year_level,
        program_group: 'General',
        is_active: true,
        created_at: '',
      });
    }
    if (sheet?.assignment && !map.has(sheet.assignment.class_id)) {
      map.set(sheet.assignment.class_id, {
        class_id: sheet.assignment.class_id,
        class_code: sheet.assignment.class_code,
        class_name: sheet.assignment.class_name,
        year_level: sheet.assignment.year_level,
        program_group: 'General',
        is_active: true,
        created_at: '',
      });
    }
    return Array.from(map.values());
  }, [dashboard?.profile?.assigned_classes, sheet?.assignment]);

  const classMergeModel = useMemo(
    () => buildClassMergeModel(teacherClassRecords, classMergePrefs, new Map()),
    [teacherClassRecords, classMergePrefs]
  );

  const hydrateDraftFromSheet = useCallback((loaded: TeacherMarkSheetResponse) => {
    const baseRows: DraftRowState[] = loaded.students.map((st) => ({
      student_id: st.student_id,
      roll_no: st.roll_no,
      registration_no: st.registration_no,
      student_name: st.student_name,
      father_name: st.father_name,
      section_name: st.section_name,
      marks_input:
        st.marks_obtained !== null && st.marks_obtained !== undefined && !st.is_absent ? String(st.marks_obtained) : '',
      is_absent: st.is_absent,
      result_status: st.computed_status,
      teacher_remark: st.teacher_remark || '',
    }));

    let restoredUnsaved = false;
    let finalRows = baseRows;
    if (!loaded.submission.is_readonly) {
      try {
        const key = `hed_teacher_unsaved_${loaded.exam.exam_id}_${loaded.assignment.assignment_id}`;
        const rawBackup = window.sessionStorage.getItem(key);
        if (rawBackup) {
          const parsed = JSON.parse(rawBackup) as {
            entries?: Record<string, Pick<DraftRowState, 'marks_input' | 'is_absent' | 'result_status' | 'teacher_remark'>>;
          };
          if (parsed && parsed.entries) {
            finalRows = baseRows.map((row) => {
              const saved = parsed.entries![row.student_id];
              return saved ? { ...row, ...saved } : row;
            });
            restoredUnsaved = true;
          }
        }
      } catch {
        // Ignore corrupt session backup
      }
    }

    setDraftRows(finalRows);
    setDirty(restoredUnsaved);
    setSheetError(null);
    if (restoredUnsaved) {
      setSheetNotice('Restored your unsaved marks edits from this tab session. Click Save Draft when ready.');
    }
    setStudentSearch('');
    setStudentStatusFilter('ALL');
  }, []);

  const openMarkSheet = useCallback(
    async (target: { exam_id?: string; assignment_id?: string; submission_id?: string }, navigateToResults = false) => {
      setSelectedSheetKey(target);
      setLoadingSheet(true);
      setSheetError(null);
      setSheetNotice(null);
      if (navigateToResults && viewMode !== 'results') {
        onSelectNav('results');
      }
      try {
        const res = await apiClient.getTeacherMarkSheet(target);
        setSheet(res);
        hydrateDraftFromSheet(res);
      } catch (err) {
        setSheetError(err instanceof Error ? err.message : 'Failed to load mark sheet.');
      } finally {
        setLoadingSheet(false);
      }
    },
    [hydrateDraftFromSheet, onSelectNav, viewMode]
  );

  // Auto-open first actionable sheet when navigating directly to Results tab without one chosen
  useEffect(() => {
    if (viewMode === 'results' && dashboard && !selectedSheetKey && !loadingSheet) {
      const preferred =
        dashboard.active_sheets.find((s) => s.status === 'RETURNED') ||
        dashboard.active_sheets.find((s) => !s.is_readonly) ||
        dashboard.active_sheets[0] ||
        dashboard.history_submissions[0];
      if (preferred) {
        openMarkSheet(
          preferred.submission_id && preferred.exam_status !== 'ACTIVE'
            ? { submission_id: preferred.submission_id }
            : { exam_id: preferred.exam_id, assignment_id: preferred.assignment_id }
        );
      }
    }
  }, [dashboard, loadingSheet, openMarkSheet, selectedSheetKey, viewMode]);

  const computeRowOutcome = useCallback(
    (row: DraftRowState, cfg: TeacherMarkSheetResponse['config']): 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING' => {
      if (row.is_absent || row.result_status === 'ABSENT') return 'ABSENT';
      if (cfg.grading_mode === 'PASS_FAIL') {
        return row.result_status === 'PASS' || row.result_status === 'FAIL' ? row.result_status : 'PENDING';
      }
      const trimmed = row.marks_input.trim();
      if (!trimmed) return 'PENDING';
      const val = Number(trimmed);
      if (!Number.isFinite(val) || val < 0 || val > cfg.max_marks) return 'PENDING';
      return val >= cfg.pass_marks ? 'PASS' : 'FAIL';
    },
    []
  );

  const activeHiddenStudentIds = useMemo(() => {
    if (!sheet) return [] as string[];
    return getHiddenStudentIdsForAssignment(rosterExclusionsMap, sheet.assignment.assignment_id);
  }, [rosterExclusionsMap, sheet]);

  const activeHiddenStudentSet = useMemo(
    () => new Set(activeHiddenStudentIds),
    [activeHiddenStudentIds]
  );

  const visibleDraftRows = useMemo(
    () => draftRows.filter((r) => !activeHiddenStudentSet.has(r.student_id)),
    [draftRows, activeHiddenStudentSet]
  );

  const rowValidationErrors = useMemo(() => {
    if (!sheet) return {} as Record<string, string>;
    const errs: Record<string, string> = {};
    if (sheet.config.grading_mode === 'MARKS') {
      for (const r of visibleDraftRows) {
        if (r.is_absent) continue;
        const t = r.marks_input.trim();
        if (!t) continue;
        const val = Number(t);
        if (!Number.isFinite(val)) {
          errs[r.student_id] = 'Enter a valid number.';
        } else if (val < 0) {
          errs[r.student_id] = 'Marks cannot be negative.';
        } else if (val > sheet.config.max_marks) {
          errs[r.student_id] = `Exceeds maximum (${sheet.config.max_marks}).`;
        }
      }
    }
    return errs;
  }, [visibleDraftRows, sheet]);

  const liveStats = useMemo(() => {
    if (!sheet) {
      return {
        total_students: 0,
        entered_count: 0,
        appeared_count: 0,
        absent_count: 0,
        passed_count: 0,
        failed_count: 0,
        pass_percentage: 0,
      };
    }
    let entered = 0;
    let absent = 0;
    let passed = 0;
    let failed = 0;
    for (const r of visibleDraftRows) {
      const outcome = computeRowOutcome(r, sheet.config);
      if (outcome !== 'PENDING') {
        entered += 1;
        if (outcome === 'ABSENT') absent += 1;
        else if (outcome === 'PASS') passed += 1;
        else if (outcome === 'FAIL') failed += 1;
      }
    }
    const appeared = entered - absent;
    const passPct = appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0;
    return {
      total_students: visibleDraftRows.length,
      entered_count: entered,
      appeared_count: appeared,
      absent_count: absent,
      passed_count: passed,
      failed_count: failed,
      pass_percentage: passPct,
    };
  }, [computeRowOutcome, visibleDraftRows, sheet]);

  const updateMarksInput = (studentId: string, rawVal: string) => {
    if (!sheet || sheet.submission.is_readonly) return;
    const sanitized = rawVal.replace(/[^0-9.]/g, '');
    if (sanitized.split('.').length > 2) return;
    setDirty(true);
    setSheetNotice(null);
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.student_id !== studentId) return row;
        const trimmed = sanitized.trim();
        const num = Number(trimmed);
        let nextStatus: DraftRowState['result_status'] = 'PENDING';
        if (trimmed && Number.isFinite(num) && num >= 0 && num <= sheet.config.max_marks) {
          nextStatus = num >= sheet.config.pass_marks ? 'PASS' : 'FAIL';
        }
        return {
          ...row,
          marks_input: sanitized,
          is_absent: false,
          result_status: nextStatus,
        };
      })
    );
  };

  const toggleAbsent = (studentId: string) => {
    if (!sheet || sheet.submission.is_readonly) return;
    setDirty(true);
    setSheetNotice(null);
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.student_id !== studentId) return row;
        const nextAbsent = !row.is_absent;
        if (nextAbsent) {
          return { ...row, is_absent: true, marks_input: '', result_status: 'ABSENT' };
        }
        return { ...row, is_absent: false, marks_input: '', result_status: 'PENDING' };
      })
    );
  };

  const setPassFailStatus = (studentId: string, status: 'PASS' | 'FAIL' | 'ABSENT') => {
    if (!sheet || sheet.submission.is_readonly) return;
    setDirty(true);
    setSheetNotice(null);
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.student_id !== studentId) return row;
        const isToggleOff =
          (status === 'ABSENT' && row.is_absent) || (!row.is_absent && row.result_status === status);
        if (isToggleOff) {
          return { ...row, is_absent: false, result_status: 'PENDING' };
        }
        return {
          ...row,
          is_absent: status === 'ABSENT',
          marks_input: '',
          result_status: status,
        };
      })
    );
  };

  const updateRemark = (studentId: string, remark: string) => {
    if (!sheet || sheet.submission.is_readonly) return;
    setDirty(true);
    setDraftRows((prev) => prev.map((r) => (r.student_id === studentId ? { ...r, teacher_remark: remark } : r)));
  };

  const buildPayloadEntries = (): TeacherMarkEntryInput[] => {
    if (!sheet) return [];
    return visibleDraftRows.map((row) => {
      if (sheet.config.grading_mode === 'MARKS') {
        const trimmed = row.marks_input.trim();
        return {
          student_id: row.student_id,
          is_absent: row.is_absent,
          marks_obtained: row.is_absent || !trimmed ? null : Number(trimmed),
          result_status: row.is_absent ? 'ABSENT' : undefined,
          teacher_remark: row.teacher_remark,
        };
      }
      return {
        student_id: row.student_id,
        is_absent: row.is_absent || row.result_status === 'ABSENT',
        marks_obtained: null,
        result_status: row.is_absent ? 'ABSENT' : row.result_status,
        teacher_remark: row.teacher_remark,
      };
    });
  };

  const handleSaveDraft = useCallback(async () => {
    if (!sheet || Object.keys(rowValidationErrors).length > 0) return;
    setSavingDraft(true);
    setSheetError(null);
    setSheetNotice(null);
    try {
      const res = await apiClient.saveTeacherSheetDraft({
        exam_id: sheet.exam.exam_id,
        assignment_id: sheet.assignment.assignment_id,
        class_id: sheet.assignment.class_id,
        subject_id: sheet.assignment.subject_id,
        entries: buildPayloadEntries(),
      });
      clearLocalDraftBackup(sheet.exam.exam_id, sheet.assignment.assignment_id);
      setDirty(false);
      setSheetNotice(
        `Draft saved (${res.stats.entered_count}/${res.stats.total_students} entered · Pass ${res.stats.pass_percentage}%).`
      );
      await openMarkSheet({ exam_id: sheet.exam.exam_id, assignment_id: sheet.assignment.assignment_id });
      await loadDashboard();
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : 'Unable to save marks draft.');
    } finally {
      setSavingDraft(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, rowValidationErrors, draftRows, clearLocalDraftBackup, openMarkSheet, loadDashboard]);

  const handleSubmitSheet = async () => {
    if (!sheet || Object.keys(rowValidationErrors).length > 0) return;
    setSubmittingSheet(true);
    setSheetError(null);
    setSheetNotice(null);
    try {
      const res = await apiClient.submitTeacherMarkSheet({
        exam_id: sheet.exam.exam_id,
        assignment_id: sheet.assignment.assignment_id,
        class_id: sheet.assignment.class_id,
        subject_id: sheet.assignment.subject_id,
        entries: buildPayloadEntries(),
      });
      clearLocalDraftBackup(sheet.exam.exam_id, sheet.assignment.assignment_id);
      setDirty(false);
      setConfirmSubmitOpen(false);
      setSheetNotice(
        `Results submitted to College Controller (Version v${res.version_no} · Pass ${res.stats.pass_percentage}%).`
      );
      await openMarkSheet({ exam_id: sheet.exam.exam_id, assignment_id: sheet.assignment.assignment_id });
      await loadDashboard();
    } catch (err) {
      setConfirmSubmitOpen(false);
      setSheetError(err instanceof Error ? err.message : 'Unable to submit marks sheet.');
    } finally {
      setSubmittingSheet(false);
    }
  };

  const handleApplyBulkPaste = () => {
    if (!sheet || sheet.submission.is_readonly) return;
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setBulkReport('Paste at least one line with Roll No and Marks/Status.');
      return;
    }

    const rollMap = new Map<string, DraftRowState>();
    for (const r of draftRows) {
      rollMap.set(r.roll_no.trim().toLowerCase(), r);
    }

    const updates = new Map<string, Partial<DraftRowState>>();
    const errors: string[] = [];
    let applied = 0;

    lines.forEach((line, idx) => {
      const parts = line.split(/[\t,;]+|\s{2,}/).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) {
        const spaceParts = line.split(/\s+/).filter(Boolean);
        if (spaceParts.length >= 2) {
          parts.splice(0, parts.length, spaceParts[0], spaceParts[1]);
        }
      }
      if (parts.length < 2) {
        errors.push(`Line ${idx + 1}: Expected "RollNo, Marks" or "RollNo, PASS/FAIL/ABSENT".`);
        return;
      }
      const rollKey = parts[0].toLowerCase();
      const rawValue = parts[1].toUpperCase();
      const student = rollMap.get(rollKey);
      if (!student) {
        errors.push(`Line ${idx + 1}: Roll # "${parts[0]}" does not belong to this sheet.`);
        return;
      }

      if (rawValue === 'A' || rawValue === 'ABS' || rawValue === 'ABSENT') {
        updates.set(student.student_id, { is_absent: true, marks_input: '', result_status: 'ABSENT' });
        applied += 1;
        return;
      }

      if (sheet.config.grading_mode === 'PASS_FAIL') {
        if (rawValue === 'P' || rawValue === 'PASS') {
          updates.set(student.student_id, { is_absent: false, marks_input: '', result_status: 'PASS' });
          applied += 1;
        } else if (rawValue === 'F' || rawValue === 'FAIL') {
          updates.set(student.student_id, { is_absent: false, marks_input: '', result_status: 'FAIL' });
          applied += 1;
        } else {
          errors.push(`Line ${idx + 1}: Expected PASS, FAIL, or ABSENT for Roll #${student.roll_no}.`);
        }
        return;
      }

      const numVal = Number(parts[1]);
      if (!Number.isFinite(numVal)) {
        errors.push(`Line ${idx + 1}: "${parts[1]}" is not valid numeric marks.`);
        return;
      }
      if (numVal < 0 || numVal > sheet.config.max_marks) {
        errors.push(
          `Line ${idx + 1}: Marks ${numVal} out of range (0–${sheet.config.max_marks}) for Roll #${student.roll_no}.`
        );
        return;
      }
      updates.set(student.student_id, {
        is_absent: false,
        marks_input: String(Number(numVal.toFixed(2))),
        result_status: numVal >= sheet.config.pass_marks ? 'PASS' : 'FAIL',
      });
      applied += 1;
    });

    if (updates.size > 0) {
      setDirty(true);
      setDraftRows((prev) =>
        prev.map((row) => (updates.has(row.student_id) ? { ...row, ...updates.get(row.student_id)! } : row))
      );
    }

    if (errors.length === 0) {
      setBulkReport(`Applied ${applied} row(s). Review and Save Draft when ready.`);
      setBulkOpen(false);
      setBulkText('');
      setSheetNotice(`Bulk entry applied to ${applied} student(s).`);
    } else {
      setBulkReport(`Applied ${applied} row(s) with ${errors.length} issue(s): ${errors.slice(0, 3).join(' | ')}`);
    }
  };

  const buildMarksPreviewFromRows = useCallback(
    (rows: Record<string, unknown>[], currentDraft: DraftRowState[], currentSheet: TeacherMarkSheetResponse): MarksImportPreviewRow[] => {
      const pickCell = (row: Record<string, unknown>, prefixes: string[]): string => {
        const entries = Object.entries(row);
        for (const prefix of prefixes) {
          const exact = entries.find(
            ([k]) => k.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') === prefix
          );
          if (exact) return String(exact[1] ?? '').replace(/\u00a0/g, ' ').trim();
        }
        for (const prefix of prefixes) {
          const starts = entries.find(([k]) =>
            k.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(prefix)
          );
          if (starts) return String(starts[1] ?? '').replace(/\u00a0/g, ' ').trim();
        }
        return '';
      };

      const rollMap = new Map<string, DraftRowState>();
      const regMap = new Map<string, DraftRowState>();
      for (const r of currentDraft) {
        if (r.roll_no) rollMap.set(r.roll_no.trim().toLowerCase(), r);
        if (r.registration_no) regMap.set(r.registration_no.trim().toLowerCase(), r);
      }

      const formatCurrent = (r: DraftRowState): string => {
        if (r.is_absent || r.result_status === 'ABSENT') return 'ABSENT';
        if (currentSheet.config.grading_mode === 'PASS_FAIL') {
          return r.result_status === 'PENDING' ? '—' : r.result_status;
        }
        return r.marks_input.trim() ? r.marks_input.trim() : '—';
      };

      const preview: MarksImportPreviewRow[] = [];
      rows.forEach((rawRow, idx) => {
        const rollStr = pickCell(rawRow, ['rollno', 'rollnumber', 'roll', 'rno']);
        const regStr = pickCell(rawRow, ['registrationno', 'regno', 'boardregno']);
        const valStr = pickCell(rawRow, [
          'marksorstatus',
          'marksobtained',
          'obtainedmarks',
          'marks',
          'score',
          'resultstatus',
          'status',
          'result',
        ]);
        const remarkStr = pickCell(rawRow, ['teacherremark', 'remark', 'remarks', 'note']);

        if (!rollStr && !regStr && !valStr) return;
        const student =
          (rollStr ? rollMap.get(rollStr.toLowerCase()) : undefined) ||
          (regStr ? regMap.get(regStr.toLowerCase()) : undefined);

        if (!student) {
          preview.push({
            excel_row: idx + 2,
            roll_input: rollStr || regStr || '—',
            student_id: null,
            student_name: 'Not in this mark sheet',
            current_display: '—',
            incoming_display: valStr || '—',
            status: 'UNMATCHED',
            message: 'Student Roll / Reg # not found on this subject sheet.',
            patch: null,
          });
          return;
        }

        const currentDisp = formatCurrent(student);
        const hasExisting = currentDisp !== '—';

        if (!valStr) {
          if (remarkStr && remarkStr !== student.teacher_remark) {
            preview.push({
              excel_row: idx + 2,
              roll_input: student.roll_no,
              student_id: student.student_id,
              student_name: student.student_name,
              current_display: currentDisp,
              incoming_display: `${currentDisp} (+remark)`,
              status: 'OVERWRITE',
              message: 'Updates remark only.',
              patch: { teacher_remark: remarkStr },
            });
          }
          return;
        }

        const upperVal = valStr.toUpperCase();
        if (upperVal === 'A' || upperVal === 'AB' || upperVal === 'ABS' || upperVal === 'ABSENT') {
          const same = student.is_absent && (!remarkStr || remarkStr === student.teacher_remark);
          preview.push({
            excel_row: idx + 2,
            roll_input: student.roll_no,
            student_id: student.student_id,
            student_name: student.student_name,
            current_display: currentDisp,
            incoming_display: 'ABSENT',
            status: same ? 'UNCHANGED' : hasExisting ? 'OVERWRITE' : 'NEW',
            message: same ? 'Matches current draft.' : 'Marks student as Absent.',
            patch: {
              is_absent: true,
              marks_input: '',
              result_status: 'ABSENT',
              ...(remarkStr ? { teacher_remark: remarkStr } : {}),
            },
          });
          return;
        }

        if (currentSheet.config.grading_mode === 'PASS_FAIL') {
          if (upperVal === 'P' || upperVal === 'PASS' || upperVal === 'F' || upperVal === 'FAIL') {
            const nextStatus = upperVal === 'P' || upperVal === 'PASS' ? 'PASS' : 'FAIL';
            const same =
              !student.is_absent &&
              student.result_status === nextStatus &&
              (!remarkStr || remarkStr === student.teacher_remark);
            preview.push({
              excel_row: idx + 2,
              roll_input: student.roll_no,
              student_id: student.student_id,
              student_name: student.student_name,
              current_display: currentDisp,
              incoming_display: nextStatus,
              status: same ? 'UNCHANGED' : hasExisting ? 'OVERWRITE' : 'NEW',
              message: same ? 'Matches current draft.' : `Sets result to ${nextStatus}.`,
              patch: {
                is_absent: false,
                marks_input: '',
                result_status: nextStatus,
                ...(remarkStr ? { teacher_remark: remarkStr } : {}),
              },
            });
          } else {
            preview.push({
              excel_row: idx + 2,
              roll_input: student.roll_no,
              student_id: student.student_id,
              student_name: student.student_name,
              current_display: currentDisp,
              incoming_display: valStr,
              status: 'INVALID',
              message: 'Expected PASS, FAIL, or ABSENT.',
              patch: null,
            });
          }
          return;
        }

        const numVal = Number(valStr);
        if (!Number.isFinite(numVal)) {
          preview.push({
            excel_row: idx + 2,
            roll_input: student.roll_no,
            student_id: student.student_id,
            student_name: student.student_name,
            current_display: currentDisp,
            incoming_display: valStr,
            status: 'INVALID',
            message: `"${valStr}" is not a valid number.`,
            patch: null,
          });
          return;
        }
        if (numVal < 0 || numVal > currentSheet.config.max_marks) {
          preview.push({
            excel_row: idx + 2,
            roll_input: student.roll_no,
            student_id: student.student_id,
            student_name: student.student_name,
            current_display: currentDisp,
            incoming_display: String(numVal),
            status: 'INVALID',
            message: `Out of range (0–${currentSheet.config.max_marks}).`,
            patch: null,
          });
          return;
        }

        const cleanStr = String(Number(numVal.toFixed(2)));
        const nextStatus = numVal >= currentSheet.config.pass_marks ? 'PASS' : 'FAIL';
        const same =
          !student.is_absent &&
          student.marks_input.trim() === cleanStr &&
          (!remarkStr || remarkStr === student.teacher_remark);
        preview.push({
          excel_row: idx + 2,
          roll_input: student.roll_no,
          student_id: student.student_id,
          student_name: student.student_name,
          current_display: currentDisp,
          incoming_display: cleanStr,
          status: same ? 'UNCHANGED' : hasExisting ? 'OVERWRITE' : 'NEW',
          message: same ? 'Matches current draft.' : `Sets ${cleanStr} (${nextStatus}).`,
          patch: {
            is_absent: false,
            marks_input: cleanStr,
            result_status: nextStatus,
            ...(remarkStr ? { teacher_remark: remarkStr } : {}),
          },
        });
      });

      return preview;
    },
    []
  );

  const handleMarksFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !sheet || sheet.submission.is_readonly) return;
    setBulkReport(null);
    setSheetError(null);

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const buffer = evt.target?.result;
        if (!(buffer instanceof ArrayBuffer)) {
          setBulkReport('Could not read uploaded spreadsheet.');
          return;
        }
        const workbook = await parseSpreadsheetWorkbook(buffer);
        const nonEmpty = workbook.sheets.filter((s) => s.rows.length > 0);
        if (nonEmpty.length === 0) {
          setBulkReport('Uploaded Excel/CSV file has no data rows.');
          return;
        }
        const initialSheet = workbook.defaultSheetName || nonEmpty[0].name;
        const rows = workbook.sheets.find((s) => s.name === initialSheet)?.rows || [];
        const preview = buildMarksPreviewFromRows(rows, draftRows, sheet);
        if (preview.length === 0) {
          setBulkReport(`Sheet "${initialSheet}" has no recognizable marks rows (check Roll No and Marks columns).`);
          return;
        }
        setMarksWorkbook(workbook);
        setMarksSheetName(initialSheet);
        setMarksFileName(file.name);
        setMarksPreviewRows(preview);
        setBulkOpen(true);
      } catch (err) {
        setBulkReport(err instanceof Error ? err.message : 'Unable to parse uploaded Excel/CSV marks file.');
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  const handleMarksSheetSwitch = (nextSheetName: string) => {
    if (!marksWorkbook || !sheet) return;
    setMarksSheetName(nextSheetName);
    const rows = marksWorkbook.sheets.find((s) => s.name === nextSheetName)?.rows || [];
    setMarksPreviewRows(buildMarksPreviewFromRows(rows, draftRows, sheet));
  };

  const marksPreviewCounts = useMemo(() => {
    const counts = { newCount: 0, overwrite: 0, unchanged: 0, invalid: 0, unmatched: 0, applicable: 0 };
    if (!marksPreviewRows) return counts;
    for (const r of marksPreviewRows) {
      if (r.status === 'NEW') counts.newCount += 1;
      else if (r.status === 'OVERWRITE') counts.overwrite += 1;
      else if (r.status === 'UNCHANGED') counts.unchanged += 1;
      else if (r.status === 'INVALID') counts.invalid += 1;
      else if (r.status === 'UNMATCHED') counts.unmatched += 1;
    }
    counts.applicable = counts.newCount + (marksOverwriteExisting ? counts.overwrite : 0);
    return counts;
  }, [marksPreviewRows, marksOverwriteExisting]);

  const handleApplyMarksPreview = () => {
    if (!marksPreviewRows || !sheet || sheet.submission.is_readonly) return;
    const updates = new Map<string, Partial<DraftRowState>>();
    for (const r of marksPreviewRows) {
      if (!r.student_id || !r.patch) continue;
      if (r.status === 'NEW' || (marksOverwriteExisting && r.status === 'OVERWRITE')) {
        updates.set(r.student_id, r.patch);
      }
    }
    if (updates.size > 0) {
      setDirty(true);
      setDraftRows((prev) =>
        prev.map((row) => (updates.has(row.student_id) ? { ...row, ...updates.get(row.student_id)! } : row))
      );
      setSheetNotice(
        `Applied ${updates.size} row(s) from ${marksFileName || 'spreadsheet'} to your draft. Review and click Save Draft to persist.`
      );
    }
    setMarksPreviewRows(null);
    setMarksWorkbook(null);
    setMarksSheetName('');
    setBulkReport(null);
    setBulkOpen(false);
  };

  const filteredActiveSheets = useMemo(() => {
    if (!dashboard) return [];
    return dashboard.active_sheets.filter((s) => {
      if (examFilter !== 'ALL' && s.exam_id !== examFilter) return false;
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      return true;
    });
  }, [dashboard, examFilter, statusFilter]);

  const filteredHistorySheets = useMemo(() => {
    if (!dashboard) return [];
    return dashboard.history_submissions.filter((s) => {
      if (examFilter !== 'ALL' && s.exam_id !== examFilter) return false;
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      return true;
    });
  }, [dashboard, examFilter, statusFilter]);

  const handleHideStudentFromSheet = async (row: DraftRowState) => {
    if (!sheet || sheet.submission.is_readonly) return;
    setHidingBusyId(row.student_id);
    setSheetError(null);
    const assignmentId = sheet.assignment.assignment_id;
    const nextHiddenIds = Array.from(new Set([...activeHiddenStudentIds, row.student_id]));
    setHiddenStudentMeta((prev) => ({
      ...prev,
      [row.student_id]: { roll_no: row.roll_no, student_name: row.student_name },
    }));
    const updatedMap = updateCachedAssignmentExclusions(assignmentId, nextHiddenIds);
    setRosterExclusionsMap(updatedMap);
    try {
      await apiClient.setTeacherHiddenStudents(assignmentId, nextHiddenIds);
      setSheetNotice(
        `Hidden ${row.student_name} (Roll ${row.roll_no}) from this assigned list. You can restore anytime under "Hidden Students".`
      );
      await openMarkSheet({ exam_id: sheet.exam.exam_id, assignment_id: assignmentId });
      await loadDashboard();
    } catch (err) {
      if (isUnknownActionError(err)) {
        setSheetNotice(
          `Hidden ${row.student_name} (Roll ${row.roll_no}) locally. Ask your College Controller to unlink/fix this student in "Manage Roster" so the server excludes them during final submit.`
        );
      } else {
        setSheetError(err instanceof Error ? err.message : 'Unable to hide student from sheet.');
      }
    } finally {
      setHidingBusyId(null);
    }
  };

  const handleRestoreStudentToSheet = async (studentId: string) => {
    if (!sheet || sheet.submission.is_readonly) return;
    setHidingBusyId(studentId);
    setSheetError(null);
    const assignmentId = sheet.assignment.assignment_id;
    const nextHiddenIds = activeHiddenStudentIds.filter((id) => id !== studentId);
    const updatedMap = updateCachedAssignmentExclusions(assignmentId, nextHiddenIds);
    setRosterExclusionsMap(updatedMap);
    try {
      await apiClient.setTeacherHiddenStudents(assignmentId, nextHiddenIds);
      setSheetNotice('Student restored to this assigned list.');
      await openMarkSheet({ exam_id: sheet.exam.exam_id, assignment_id: assignmentId });
      await loadDashboard();
    } catch (err) {
      if (isUnknownActionError(err)) {
        setSheetNotice('Student restored in this browser view.');
      } else {
        setSheetError(err instanceof Error ? err.message : 'Unable to restore student.');
      }
    } finally {
      setHidingBusyId(null);
    }
  };

  const filteredDraftRows = useMemo(() => {
    if (!sheet) return [];
    const q = studentSearch.trim().toLowerCase();
    return visibleDraftRows.filter((row) => {
      const outcome = computeRowOutcome(row, sheet.config);
      if (studentStatusFilter !== 'ALL' && outcome !== studentStatusFilter) return false;
      if (q) {
        return (
          row.roll_no.toLowerCase().includes(q) ||
          row.student_name.toLowerCase().includes(q) ||
          row.father_name.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [computeRowOutcome, visibleDraftRows, sheet, studentSearch, studentStatusFilter]);

  const focusStudentInput = useCallback(
    (studentId: string) => {
      const attemptFocus = () => {
        const desktopEl = desktopInputRefs.current[studentId];
        const mobileEl = mobileInputRefs.current[studentId];
        const target =
          desktopEl && desktopEl.offsetParent !== null
            ? desktopEl
            : mobileEl && mobileEl.offsetParent !== null
              ? mobileEl
              : desktopEl || mobileEl;
        if (target) {
          target.focus();
          target.select();
          target.scrollIntoView({ block: 'center', behavior: 'auto' });
          return true;
        }
        return false;
      };

      if (attemptFocus()) return;

      // If row is outside the virtualized viewport window, scroll it into view first and focus on next frame.
      const rowIndex = filteredDraftRows.findIndex((r) => r.student_id === studentId);
      if (rowIndex >= 0 && desktopVirtualizerRef.current) {
        desktopVirtualizerRef.current.scrollToIndex(rowIndex, { align: 'center' });
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            attemptFocus();
          });
        });
      }
    },
    [filteredDraftRows]
  );

  const handleKeyNavigate = useCallback(
    (currentIdx: number, direction: 'NEXT' | 'PREV') => {
      const step = direction === 'NEXT' ? 1 : -1;
      for (let i = currentIdx + step; i >= 0 && i < filteredDraftRows.length; i += step) {
        const candidate = filteredDraftRows[i];
        if (!candidate.is_absent) {
          focusStudentInput(candidate.student_id);
          return;
        }
      }
    },
    [filteredDraftRows, focusStudentInput]
  );

  const handleJumpToNextPending = useCallback(() => {
    if (!sheet) return;
    const pendingRow = filteredDraftRows.find((r) => computeRowOutcome(r, sheet.config) === 'PENDING');
    if (pendingRow) {
      focusStudentInput(pendingRow.student_id);
      return;
    }
    const anyPending = draftRows.find((r) => computeRowOutcome(r, sheet.config) === 'PENDING');
    if (anyPending) {
      setStudentSearch('');
      setStudentStatusFilter('ALL');
      requestAnimationFrame(() => focusStudentInput(anyPending.student_id));
    }
  }, [computeRowOutcome, draftRows, filteredDraftRows, focusStudentInput, sheet]);

  // Persist unsaved edits locally in sessionStorage while dirty + warn on tab close + support Ctrl+S / Cmd+S
  useEffect(() => {
    if (!draftBackupKey || !sheet || sheet.submission.is_readonly) return;
    if (!dirty) return;
    try {
      const entries: Record<string, Pick<DraftRowState, 'marks_input' | 'is_absent' | 'result_status' | 'teacher_remark'>> = {};
      for (const row of draftRows) {
        entries[row.student_id] = {
          marks_input: row.marks_input,
          is_absent: row.is_absent,
          result_status: row.result_status,
          teacher_remark: row.teacher_remark,
        };
      }
      window.sessionStorage.setItem(draftBackupKey, JSON.stringify({ entries, savedAt: Date.now() }));
    } catch {
      // Ignore storage quota errors
    }
  }, [dirty, draftBackupKey, draftRows, sheet]);

  useEffect(() => {
    if (!dirty || !sheet || sheet.submission.is_readonly) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, sheet]);

  useEffect(() => {
    if (viewMode !== 'results' || !sheet || sheet.submission.is_readonly) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!savingDraft && !submittingSheet && Object.keys(rowValidationErrors).length === 0) {
          void handleSaveDraft();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, sheet, savingDraft, submittingSheet, rowValidationErrors, handleSaveDraft]);

  if (loadingDash && !dashboard) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Loading your Teacher Portal workspace...
      </div>
    );
  }

  if (dashError && !dashboard) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700 space-y-3">
        <p>{dashError}</p>
        <button
          type="button"
          onClick={loadDashboard}
          className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!dashboard) return null;
  const { profile, metrics } = dashboard;

  // PROFILE VIEW
  if (viewMode === 'profile') {
    return (
      <div className="space-y-6 pb-16 md:pb-4">
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
            <div>
              <p className="text-xs font-medium text-[#15803D]">
                Teacher Profile · {profile.college_name || profile.college_id}
              </p>
              <h2 className="mt-1 text-xl font-semibold text-slate-900">{profile.full_name}</h2>
              <p className="mt-1 text-xs text-slate-500 font-mono">
                ID: {profile.teacher_id} · Username: {profile.username}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSelectNav('overview')}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-2 self-start"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Dashboard
            </button>
          </div>

          <dl className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <dt className="text-xs text-slate-500">Teacher ID</dt>
              <dd className="mt-1 font-mono font-semibold text-slate-900">{profile.teacher_id}</dd>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <dt className="text-xs text-slate-500">Teacher Name</dt>
              <dd className="mt-1 font-semibold text-slate-900">{profile.full_name}</dd>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <dt className="text-xs text-slate-500">College</dt>
              <dd className="mt-1 font-semibold text-slate-900">
                {profile.college_name} {profile.college_code ? `(${profile.college_code})` : ''}
              </dd>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <dt className="text-xs text-slate-500">Designation &amp; Department</dt>
              <dd className="mt-1 font-semibold text-slate-900">
                {profile.designation}
                {profile.department ? ` · ${profile.department}` : ''}
              </dd>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <dt className="text-xs text-slate-500">Mobile Number</dt>
              <dd className="mt-1 font-mono font-semibold text-slate-900">{profile.phone || 'Not provided'}</dd>
            </div>
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <dt className="text-xs text-slate-500">Username &amp; Account Status</dt>
              <dd className="mt-1 flex items-center gap-2">
                <span className="font-mono font-semibold text-slate-900">{profile.username}</span>
                <span aria-hidden="true">·</span>
                <span className={profile.is_active ? 'text-[#15803D] font-semibold' : 'text-red-700 font-semibold'}>
                  {profile.is_active ? 'Active' : 'Inactive'}
                </span>
              </dd>
            </div>
          </dl>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
            <h3 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-200 flex items-center justify-between">
              <span>Assigned Subjects</span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {profile.assigned_subjects.length} subject(s)
              </span>
            </h3>
            {profile.assigned_subjects.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No subjects assigned by your College Controller yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 mt-2">
                {profile.assigned_subjects.map((sub) => (
                  <li key={sub.subject_id} className="py-3 flex items-center justify-between gap-4 text-sm">
                    <span className="font-medium text-slate-900">{sub.subject_name}</span>
                    <span className="font-mono text-xs text-slate-500">{sub.subject_code}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
            <h3 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-200 flex items-center justify-between">
              <span>Assigned Classes</span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {profile.assigned_classes.length} class(es)
              </span>
            </h3>
            {profile.assigned_classes.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No classes assigned by your College Controller yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 mt-2">
                {profile.assigned_classes.map((cls) => (
                  <li key={cls.class_id} className="py-3 flex items-center justify-between gap-4 text-sm">
                    <span className="font-medium text-slate-900">{cls.class_name}</span>
                    <span className="font-mono text-xs text-slate-500">
                      Year {cls.year_level} · {cls.class_code}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Active Subject &amp; Class Combinations
            </h3>
            {profile.assignments.length > 0 ? (
              <button
                type="button"
                onClick={() => onSelectNav('results')}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-[#0F294A] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Open Marks &amp; Award List PDF
              </button>
            ) : null}
          </div>
          {profile.assignments.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">
              Your College Controller will assign your teaching classes and subjects here.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {profile.assignments.map((a) => (
                <div key={a.assignment_id} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                  <p className="text-sm font-semibold text-slate-900">
                    {a.class_name} · {a.subject_name}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 font-mono">
                    {a.subject_code} · Session {a.academic_session}
                    {a.section_name ? ` · Sec ${a.section_name}` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  const handleQuickAwardListDownload = async (item: TeacherDashboardSheetItem) => {
    const key = `${item.exam_id}::${item.assignment_id}`;
    setQuickExportKey(key);
    setQuickExportError(null);
    setQuickPdfDownload(null);
    try {
      const targetSheet = await apiClient.getTeacherMarkSheet(
        item.submission_id && item.exam_status !== 'ACTIVE'
          ? { submission_id: item.submission_id }
          : { exam_id: item.exam_id, assignment_id: item.assignment_id }
      );
      const result = await exportSubjectAwardListPdf({
        examTitle: targetSheet.exam.exam_title,
        examCode: targetSheet.exam.exam_code,
        collegeName: profile.college_name || profile.college_id,
        className: formatClassNameForPdf(
          classMergeModel,
          classMergePrefs,
          targetSheet.assignment.class_id,
          targetSheet.assignment.class_name
        ),
        yearLevel: targetSheet.assignment.year_level,
        sectionName: targetSheet.assignment.section_name,
        subjectName: targetSheet.assignment.subject_name,
        subjectCode: targetSheet.assignment.subject_code,
        teacherName: profile.full_name,
        maxMarks: targetSheet.config.max_marks,
        passMarks: targetSheet.config.pass_marks,
        gradingMode: targetSheet.config.grading_mode,
        workflowStatus: statusLabel(targetSheet.submission.status),
        students: targetSheet.students.map((st) => ({
          roll_no: st.roll_no,
          student_name: st.student_name,
          father_name: st.father_name,
          marks_obtained: st.marks_obtained,
          is_absent: st.is_absent,
          computed_status: st.computed_status,
          teacher_remark: st.teacher_remark,
        })),
      });
      setQuickPdfDownload(result);
    } catch (err) {
      setQuickExportError(err instanceof Error ? err.message : 'Unable to generate Award List PDF.');
    } finally {
      setQuickExportKey(null);
    }
  };

  // SUBMISSION HISTORY & PREVIOUS EXAMINATIONS VIEW
  if (viewMode === 'history') {
    const allExamsForHistory = [...dashboard.active_exams, ...dashboard.previous_exams];
    return (
      <div className="space-y-6 pb-16 md:pb-4">
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Submission History &amp; Previous Examinations</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Inspect submission statuses, Controller remarks, and download official Award List PDFs.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={examFilter}
                onChange={(e) => setExamFilter(e.target.value)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
                aria-label="Filter by examination"
              >
                <option value="ALL">All Examinations</option>
                {allExamsForHistory.map((ex) => (
                  <option key={ex.exam_id} value={ex.exam_id}>
                    {ex.exam_title} ({ex.status})
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
                aria-label="Filter by status"
              >
                <option value="ALL">All Statuses</option>
                <option value="SUBMITTED">Submitted</option>
                <option value="RETURNED">Returned</option>
                <option value="APPROVED">Approved</option>
                <option value="DRAFT">Draft</option>
              </select>
            </div>
          </div>

          {quickExportError ? (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {quickExportError}
            </div>
          ) : null}

          {quickPdfDownload ? (
            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <span>Award List PDF generated: {quickPdfDownload.filename}</span>
              <a
                href={quickPdfDownload.url}
                download={quickPdfDownload.filename}
                className="font-semibold text-[#0F294A] underline hover:text-[#15803D]"
              >
                Tap here if download didn&apos;t start
              </a>
            </div>
          ) : null}

          {filteredHistorySheets.length === 0 ? (
            <p className="mt-5 text-sm text-slate-500">No historical or submitted result records match your filters yet.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {filteredHistorySheets.map((item) => {
                const rowKey = getSheetSelectKey(item);
                return (
                <div
                  key={rowKey}
                  className="border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono">{item.exam_code}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.exam_status}</span>
                      <span aria-hidden="true">·</span>
                      <span className={statusTextClass(item.status)}>{statusLabel(item.status)}</span>
                      {item.version_no > 0 ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">v{item.version_no}</span>
                        </>
                      ) : null}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {item.class_name}
                      {formatSectionSuffix(item.section_name)} · {item.subject_name} ({item.subject_code})
                    </h3>
                    <p className="text-xs text-slate-600 font-mono tabular-nums">
                      Entered {item.entered_count}/{item.total_students} · Appeared {item.appeared_count} · Passed{' '}
                      {item.passed_count} · Failed {item.failed_count} · Absent {item.absent_count} · Pass{' '}
                      {item.pass_percentage}%
                    </p>
                    {item.controller_remarks ? (
                      <p className="mt-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        Controller Remark: {item.controller_remarks}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={quickExportKey !== null}
                      onClick={() => void handleQuickAwardListDownload(item)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {quickExportKey === rowKey ? 'Preparing PDF...' : 'Award List PDF'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openMarkSheet(
                          item.submission_id
                            ? { submission_id: item.submission_id }
                            : { exam_id: item.exam_id, assignment_id: item.assignment_id },
                          true
                        )
                      }
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#1a3d6b] whitespace-nowrap"
                    >
                      {item.status === 'RETURNED' && item.exam_status === 'ACTIVE' ? 'Open & Correct' : 'View Sheet'}
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  // MARKS ENTRY WORKSPACE VIEW
  if (viewMode === 'results') {
    const selectableSheets = [...dashboard.active_sheets, ...dashboard.history_submissions.filter((h) => h.exam_status !== 'ACTIVE')];
    const hasErrors = Object.keys(rowValidationErrors).length > 0;
    const isComplete = liveStats.total_students > 0 && liveStats.entered_count === liveStats.total_students;

    return (
      <div className="space-y-4 pb-24 md:pb-8">
        {/* Top Sheet Switcher */}
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectNav('overview')}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                aria-label="Back to dashboard"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div>
                <p className="text-xs text-slate-500">Subject &amp; Class Assignment</p>
                <p className="text-sm font-semibold text-slate-900">
                  {sheet
                    ? `${sheet.assignment.class_name}${formatSectionSuffix(sheet.assignment.section_name)} · ${sheet.assignment.subject_name}`
                    : 'Select an assigned subject sheet'}
                </p>
              </div>
            </div>

            {selectableSheets.length > 0 ? (
              <select
                value={
                  sheet
                    ? getSheetSelectKey({
                        exam_id: sheet.exam.exam_id,
                        assignment_id: sheet.assignment.assignment_id,
                        submission_id: sheet.submission.submission_id,
                        class_id: sheet.assignment.class_id,
                        subject_id: sheet.assignment.subject_id,
                      })
                    : ''
                }
                onChange={(e) => {
                  const chosen = selectableSheets.find(
                    (s) => getSheetSelectKey(s) === e.target.value
                  );
                  if (chosen) {
                    openMarkSheet(
                      chosen.submission_id && chosen.exam_status !== 'ACTIVE'
                        ? { submission_id: chosen.submission_id }
                        : { exam_id: chosen.exam_id, assignment_id: chosen.assignment_id }
                    );
                  }
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 max-w-full sm:max-w-sm"
                aria-label="Select assigned subject and class"
              >
                {selectableSheets.map((s) => {
                  const optionKey = getSheetSelectKey(s);
                  return (
                    <option key={optionKey} value={optionKey}>
                      {s.class_name}
                      {formatSectionSuffix(s.section_name)} · {s.subject_name} ({s.exam_code} · {statusLabel(s.status)})
                    </option>
                  );
                })}
              </select>
            ) : null}
          </div>
        </section>

        {loadingSheet ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
            Loading student roll list and examination configuration...
          </div>
        ) : !sheet ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
            No assigned examination subject sheets are currently configured for you. Contact your College Controller to
            assign classes and subjects or wait for an active examination.
          </div>
        ) : (
          <>
            {catalogMarksMismatch ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="font-semibold">Subject Marks Mismatch Detected:</strong>{' '}
                  This examination sheet is currently set to{' '}
                  <span className="font-mono font-semibold">
                    {catalogMarksMismatch.sheetMax} max / {catalogMarksMismatch.sheetPass} pass
                  </span>
                  , while the subject catalog default for {sheet.assignment.subject_name} is{' '}
                  <span className="font-mono font-semibold">
                    {catalogMarksMismatch.catalogMax} max / {catalogMarksMismatch.catalogPass} pass
                  </span>
                  . Please ask your College Controller to re-save the subject (with active exam sync enabled) or District Admin to click{' '}
                  <em>Sync Marks with Subject Defaults</em> in Examinations before final submission.
                </div>
              </div>
            ) : null}
            {/* Exam Mode & Submission Status Card */}
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono">{sheet.exam.exam_code}</span>
                    <span aria-hidden="true">·</span>
                    <span>{sheet.exam.exam_title}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#0F294A]">
                      {sheet.config.grading_mode === 'MARKS'
                        ? `Marks Entry (Max ${sheet.config.max_marks} · Pass ${sheet.config.pass_marks})`
                        : 'Pass / Fail Entry'}
                    </span>
                  </div>
                  <h3 className="mt-1 text-lg font-semibold text-slate-900">
                    {sheet.assignment.class_name}
                    {formatSectionSuffix(sheet.assignment.section_name)} · {sheet.assignment.subject_name} ({sheet.assignment.subject_code})
                  </h3>
                </div>
                <div className="flex flex-col md:items-end gap-2 text-xs">
                  <div className="text-left md:text-right space-y-0.5">
                    <p className={statusTextClass(sheet.submission.status)}>{statusLabel(sheet.submission.status)}</p>
                    {sheet.exam.submission_deadline ? (
                      <p className="text-slate-500 font-mono">Deadline: {sheet.exam.submission_deadline}</p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={exportingPdfMode !== null}
                      onClick={async () => {
                        setExportingPdfMode('blank');
                        setSheetError(null);
                        setPdfDownload(null);
                        try {
                          const res = await exportBlankAttendanceSheetPdf({
                            examTitle: sheet.exam.exam_title,
                            examCode: sheet.exam.exam_code,
                            collegeName: profile.college_name || profile.college_id,
                            className: formatClassNameForPdf(
                              classMergeModel,
                              classMergePrefs,
                              sheet.assignment.class_id,
                              sheet.assignment.class_name
                            ),
                            yearLevel: sheet.assignment.year_level,
                            sectionName: sheet.assignment.section_name,
                            subjectName: sheet.assignment.subject_name,
                            subjectCode: sheet.assignment.subject_code,
                            teacherName: profile.full_name,
                            maxMarks: sheet.config.max_marks,
                            passMarks: sheet.config.pass_marks,
                            gradingMode: sheet.config.grading_mode,
                            students: draftRows.map((r) => ({
                              roll_no: r.roll_no,
                              student_name: r.student_name,
                              father_name: r.father_name,
                            })),
                          });
                          setPdfDownload(res);
                          setSheetNotice(`Blank Attendance Sheet PDF ready: ${res.filename}`);
                        } catch (err) {
                          setSheetError(
                            err instanceof Error ? err.message : 'Unable to generate Blank Attendance Sheet PDF.'
                          );
                        } finally {
                          setExportingPdfMode(null);
                        }
                      }}
                      className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      {exportingPdfMode === 'blank' ? 'Generating...' : 'Blank Attendance Sheet'}
                    </button>
                    <button
                      type="button"
                      disabled={exportingPdfMode !== null}
                      onClick={async () => {
                        setExportingPdfMode('award');
                        setSheetError(null);
                        setPdfDownload(null);
                        try {
                          const res = await exportSubjectAwardListPdf({
                            examTitle: sheet.exam.exam_title,
                            examCode: sheet.exam.exam_code,
                            collegeName: profile.college_name || profile.college_id,
                            className: formatClassNameForPdf(
                              classMergeModel,
                              classMergePrefs,
                              sheet.assignment.class_id,
                              sheet.assignment.class_name
                            ),
                            yearLevel: sheet.assignment.year_level,
                            sectionName: sheet.assignment.section_name,
                            subjectName: sheet.assignment.subject_name,
                            subjectCode: sheet.assignment.subject_code,
                            teacherName: profile.full_name,
                            maxMarks: sheet.config.max_marks,
                            passMarks: sheet.config.pass_marks,
                            gradingMode: sheet.config.grading_mode,
                            workflowStatus: statusLabel(sheet.submission.status),
                            students: draftRows.map((r) => ({
                              roll_no: r.roll_no,
                              student_name: r.student_name,
                              father_name: r.father_name,
                              marks_obtained: r.marks_input !== '' ? r.marks_input : null,
                              is_absent: r.is_absent,
                              computed_status: computeRowOutcome(r, sheet.config),
                              teacher_remark: r.teacher_remark,
                            })),
                          });
                          setPdfDownload(res);
                          setSheetNotice(`Award List PDF ready: ${res.filename}`);
                        } catch (err) {
                          setSheetError(
                            err instanceof Error ? err.message : 'Unable to generate Award List PDF.'
                          );
                        } finally {
                          setExportingPdfMode(null);
                        }
                      }}
                      className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#0F294A] bg-white text-[11px] font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      {exportingPdfMode === 'award' ? 'Generating PDF...' : 'Award List PDF'}
                    </button>
                  </div>
                </div>
              </div>

              {sheet.submission.controller_remarks ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">College Controller Remarks</p>
                    <p className="mt-0.5">{sheet.submission.controller_remarks}</p>
                  </div>
                </div>
              ) : null}

              {sheet.submission.is_readonly ? (
                <div className="rounded-lg border border-slate-300 bg-slate-100 px-4 py-3 text-xs text-slate-800 flex items-start gap-2.5">
                  <Lock className="h-4 w-4 text-[#0F294A] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Read-Only Result Sheet</p>
                    <p className="mt-0.5">{sheet.submission.readonly_reason}</p>
                  </div>
                </div>
              ) : null}

              {sheetError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                  {sheetError}
                </div>
              ) : null}

              {sheetNotice ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#15803D] shrink-0" />
                    <span>{sheetNotice}</span>
                  </div>
                  {pdfDownload ? (
                    <a
                      href={pdfDownload.url}
                      download={pdfDownload.filename}
                      className="font-semibold text-[#0F294A] underline hover:text-[#15803D]"
                    >
                      Tap here if download didn&apos;t start
                    </a>
                  ) : null}
                </div>
              ) : null}

              {/* Live Auto-Calculated Statistics Strip */}
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 pt-1">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">Entered</p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900 font-mono tabular-nums">
                    {liveStats.entered_count}/{liveStats.total_students}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">Appeared</p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900 font-mono tabular-nums">
                    {liveStats.appeared_count}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">Absent</p>
                  <p className="mt-0.5 text-sm font-semibold text-amber-700 font-mono tabular-nums">
                    {liveStats.absent_count}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">Passed</p>
                  <p className="mt-0.5 text-sm font-semibold text-[#15803D] font-mono tabular-nums">
                    {liveStats.passed_count}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">Failed</p>
                  <p className="mt-0.5 text-sm font-semibold text-red-700 font-mono tabular-nums">
                    {liveStats.failed_count}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">Pass %</p>
                  <p className="mt-0.5 text-sm font-semibold text-[#0F294A] font-mono tabular-nums">
                    {liveStats.pass_percentage}%
                  </p>
                </div>
              </div>

              {/* Search, Filter & Bulk Paste Controls */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search student by roll number or name..."
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(['ALL', 'PENDING', 'PASS', 'FAIL', 'ABSENT'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setStudentStatusFilter(tab)}
                      className={`min-h-[44px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        studentStatusFilter === tab
                          ? 'bg-[#0F294A] text-white'
                          : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase()}
                    </button>
                  ))}

                  {!sheet.submission.is_readonly && liveStats.entered_count < liveStats.total_students ? (
                    <button
                      type="button"
                      onClick={handleJumpToNextPending}
                      className="min-h-[44px] px-3.5 rounded-lg border border-emerald-300 bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ArrowDown className="h-4 w-4" />
                      Next Pending
                    </button>
                  ) : null}

                  {!sheet.submission.is_readonly ? (
                    <button
                      type="button"
                      onClick={() => {
                        setBulkReport(null);
                        setBulkOpen((v) => !v);
                      }}
                      className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-[#0F294A] hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Upload className="h-4 w-4" />
                      Bulk / Excel Upload
                    </button>
                  ) : null}
                </div>
              </div>

              {!sheet.submission.is_readonly ? (
                <p className="text-[11px] text-slate-500">
                  Tip: Use <span className="font-mono font-semibold text-slate-700">Enter</span> or{' '}
                  <span className="font-mono font-semibold text-slate-700">↓ / ↑</span> to move between students, press{' '}
                  <span className="font-mono font-semibold text-slate-700">A</span> to mark Absent and advance, and{' '}
                  <span className="font-mono font-semibold text-slate-700">Ctrl+S</span> to save draft.
                </p>
              ) : null}

              {bulkOpen && !sheet.submission.is_readonly ? (
                <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <h4 className="text-xs font-semibold text-slate-900">
                      Bulk Entry — Upload Excel/CSV or Paste (RollNo,{' '}
                      {sheet.config.grading_mode === 'MARKS' ? `Marks 0–${sheet.config.max_marks} or ABSENT` : 'PASS / FAIL / ABSENT'})
                    </h4>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void downloadTeacherMarksTemplateExcel({
                            examCode: sheet.exam.exam_code,
                            className: sheet.assignment.class_name,
                            subjectCode: sheet.assignment.subject_code,
                            gradingMode: sheet.config.grading_mode,
                            maxMarks: sheet.config.max_marks,
                            rows: draftRows,
                          })
                        }
                        className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <Download className="h-3.5 w-3.5 text-[#15803D]" />
                        Download Excel Template
                      </button>
                      <input
                        ref={marksFileInputRef}
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={handleMarksFileUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => marksFileInputRef.current?.click()}
                        className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534]"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Upload Excel / CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => setBulkOpen(false)}
                        className="text-xs text-slate-500 hover:text-slate-800 ml-1"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                  {marksPreviewRows ? (
                    <div className="rounded-lg border border-slate-300 bg-white p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-slate-900">
                            Import Preview: {marksFileName} ({marksPreviewRows.length} rows)
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Nothing is saved to the server until you apply and click Save Draft / Submit.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {marksWorkbook && marksWorkbook.sheets.filter((s) => s.rows.length > 0).length > 1 ? (
                            <select
                              aria-label="Select Excel worksheet"
                              value={marksSheetName}
                              onChange={(e) => handleMarksSheetSwitch(e.target.value)}
                              className="min-h-[32px] px-2 py-1 text-xs border border-slate-300 rounded-md bg-white"
                            >
                              {marksWorkbook.sheets
                                .filter((s) => s.rows.length > 0)
                                .map((s) => (
                                  <option key={s.name} value={s.name}>
                                    Sheet: {s.name} ({s.rows.length})
                                  </option>
                                ))}
                            </select>
                          ) : null}
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={marksOverwriteExisting}
                              onChange={(e) => setMarksOverwriteExisting(e.target.checked)}
                              className="h-3.5 w-3.5 accent-[#0F294A]"
                            />
                            Overwrite existing marks ({marksPreviewCounts.overwrite})
                          </label>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                        <span className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800">
                          New: {marksPreviewCounts.newCount}
                        </span>
                        <span className="px-2 py-0.5 rounded border border-sky-200 bg-sky-50 text-sky-800">
                          Overwrite: {marksPreviewCounts.overwrite}
                        </span>
                        <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600">
                          Unchanged: {marksPreviewCounts.unchanged}
                        </span>
                        {marksPreviewCounts.invalid > 0 ? (
                          <span className="px-2 py-0.5 rounded border border-red-200 bg-red-50 text-red-800">
                            Invalid: {marksPreviewCounts.invalid}
                          </span>
                        ) : null}
                        {marksPreviewCounts.unmatched > 0 ? (
                          <span className="px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-800">
                            Unmatched: {marksPreviewCounts.unmatched}
                          </span>
                        ) : null}
                      </div>

                      <div className="overflow-x-auto max-h-56 overflow-y-auto border border-slate-200 rounded-md">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="sticky top-0 bg-slate-100 text-[11px] text-slate-600">
                            <tr>
                              <th className="py-1.5 px-2.5 font-semibold">Row</th>
                              <th className="py-1.5 px-2.5 font-semibold">Roll #</th>
                              <th className="py-1.5 px-2.5 font-semibold">Student</th>
                              <th className="py-1.5 px-2.5 font-semibold">Current → New</th>
                              <th className="py-1.5 px-2.5 font-semibold">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {marksPreviewRows.slice(0, 150).map((pr, i) => (
                              <tr key={`${pr.excel_row}-${i}`}>
                                <td className="py-1.5 px-2.5 font-mono text-slate-400">{pr.excel_row}</td>
                                <td className="py-1.5 px-2.5 font-mono text-slate-800">{pr.roll_input}</td>
                                <td className="py-1.5 px-2.5 text-slate-700">{pr.student_name}</td>
                                <td className="py-1.5 px-2.5 font-mono text-slate-800">
                                  {pr.current_display} → <span className="font-semibold">{pr.incoming_display}</span>
                                </td>
                                <td className="py-1.5 px-2.5">
                                  <span
                                    className={
                                      pr.status === 'NEW'
                                        ? 'text-[#15803D] font-semibold'
                                        : pr.status === 'OVERWRITE'
                                          ? 'text-sky-700 font-semibold'
                                          : pr.status === 'INVALID'
                                            ? 'text-red-700 font-semibold'
                                            : pr.status === 'UNMATCHED'
                                              ? 'text-amber-700 font-semibold'
                                              : 'text-slate-400'
                                    }
                                    title={pr.message}
                                  >
                                    {pr.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMarksPreviewRows(null);
                            setMarksWorkbook(null);
                            setMarksSheetName('');
                          }}
                          className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Cancel Preview
                        </button>
                        <button
                          type="button"
                          disabled={marksPreviewCounts.applicable === 0}
                          onClick={handleApplyMarksPreview}
                          className="min-h-[34px] inline-flex items-center gap-1.5 px-4 py-1 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Apply {marksPreviewCounts.applicable} Row(s) to Draft
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <textarea
                    rows={4}
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    placeholder={
                      sheet.config.grading_mode === 'MARKS'
                        ? 'Or paste lines directly:\nSGD-1001, 74\nSGD-1002, ABSENT\nSGD-1003, 41'
                        : 'Or paste lines directly:\nSGD-1001, PASS\nSGD-1002, FAIL\nSGD-1003, ABSENT'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white p-3 text-xs font-mono text-slate-800"
                  />
                  {bulkReport ? <p className="text-xs text-slate-700">{bulkReport}</p> : null}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleApplyBulkPaste}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b]"
                    >
                      Apply Pasted Lines
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Student Entry Rows */}
            {filteredDraftRows.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
                {draftRows.length === 0
                  ? 'No active students are enrolled in this class and subject.'
                  : 'No students match the selected search or status filter.'}
              </div>
            ) : (
              <>
                {/* Mobile Android Card Layout (< md) */}
                <div className="md:hidden space-y-3">
                  {filteredDraftRows.map((row, idx) => {
                    const outcome = computeRowOutcome(row, sheet.config);
                    const err = rowValidationErrors[row.student_id];
                    return (
                      <div
                        key={row.student_id}
                        className={`bg-white border rounded-xl p-4 space-y-3 ${
                          err ? 'border-red-400' : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-mono text-xs font-semibold text-[#0F294A]">
                              #{idx + 1}/{filteredDraftRows.length} · Roll # {row.roll_no}
                            </p>
                            <p className="text-sm font-semibold text-slate-900 truncate">{row.student_name}</p>
                            {row.father_name ? (
                              <p className="text-xs text-slate-500 truncate">S/O or D/O {row.father_name}</p>
                            ) : null}
                          </div>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <span
                              className={`text-xs font-semibold ${
                                outcome === 'PASS'
                                  ? 'text-[#15803D]'
                                  : outcome === 'FAIL'
                                    ? 'text-red-700'
                                    : outcome === 'ABSENT'
                                      ? 'text-amber-700'
                                      : 'text-slate-400'
                              }`}
                            >
                              {outcome === 'PENDING' ? 'Pending' : outcome}
                            </span>
                            {!sheet.submission.is_readonly ? (
                              <button
                                type="button"
                                disabled={hidingBusyId === row.student_id}
                                onClick={() => void handleHideStudentFromSheet(row)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-slate-50 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                              >
                                <EyeOff className="h-3 w-3" />
                                Hide
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {sheet.config.grading_mode === 'MARKS' ? (
                          <div className="flex items-center gap-2">
                            <input
                              ref={(el) => {
                                mobileInputRefs.current[row.student_id] = el;
                              }}
                              type="text"
                              inputMode="decimal"
                              enterKeyHint="next"
                              disabled={sheet.submission.is_readonly || row.is_absent}
                              value={row.is_absent ? '' : row.marks_input}
                              onChange={(e) => updateMarksInput(row.student_id, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  handleKeyNavigate(idx, 'NEXT');
                                } else if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  handleKeyNavigate(idx, 'PREV');
                                } else if (e.key === 'a' || e.key === 'A') {
                                  e.preventDefault();
                                  if (!row.is_absent) toggleAbsent(row.student_id);
                                  requestAnimationFrame(() => handleKeyNavigate(idx, 'NEXT'));
                                }
                              }}
                              placeholder={row.is_absent ? 'Absent' : `0–${sheet.config.max_marks}`}
                              aria-label={`Marks for Roll ${row.roll_no}`}
                              className="flex-1 min-w-0 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-base font-mono tabular-nums text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                            />
                            <button
                              type="button"
                              disabled={sheet.submission.is_readonly}
                              onClick={() => toggleAbsent(row.student_id)}
                              aria-pressed={row.is_absent}
                              className={`min-h-[44px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                                row.is_absent
                                  ? 'bg-amber-600 text-white'
                                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              } disabled:opacity-60`}
                            >
                              {row.is_absent ? 'Absent ✓' : 'Absent'}
                            </button>
                            {idx < filteredDraftRows.length - 1 ? (
                              <button
                                type="button"
                                onClick={() => handleKeyNavigate(idx, 'NEXT')}
                                aria-label="Focus next student"
                                className="min-h-[44px] px-3 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-[#0F294A] whitespace-nowrap"
                              >
                                Next ↓
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <div className="grid grid-cols-3 gap-2">
                            {(['PASS', 'FAIL', 'ABSENT'] as const).map((choice) => {
                              const active =
                                (choice === 'ABSENT' && row.is_absent) ||
                                (choice !== 'ABSENT' && !row.is_absent && row.result_status === choice);
                              return (
                                <button
                                  key={choice}
                                  type="button"
                                  disabled={sheet.submission.is_readonly}
                                  onClick={() => setPassFailStatus(row.student_id, choice)}
                                  className={`min-h-[44px] rounded-lg text-xs font-semibold transition-colors ${
                                    active
                                      ? choice === 'PASS'
                                        ? 'bg-[#15803D] text-white'
                                        : choice === 'FAIL'
                                          ? 'bg-red-700 text-white'
                                          : 'bg-amber-600 text-white'
                                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                  } disabled:opacity-60`}
                                >
                                  {choice.charAt(0) + choice.slice(1).toLowerCase()}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {err ? <p className="text-xs font-medium text-red-700">{err}</p> : null}

                        <input
                          type="text"
                          disabled={sheet.submission.is_readonly}
                          value={row.teacher_remark}
                          onChange={(e) => updateRemark(row.student_id, e.target.value)}
                          placeholder="Optional teacher remark..."
                          aria-label={`Remark for Roll ${row.roll_no}`}
                          className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 disabled:bg-slate-100"
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Hidden Irrelevant Students Drawer */}
                {activeHiddenStudentIds.length > 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                        <EyeOff className="h-3.5 w-3.5 text-slate-600" />
                        {activeHiddenStudentIds.length} irrelevant student(s) hidden from this list
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowHiddenDrawer((v) => !v)}
                        className="font-semibold text-[#0F294A] hover:underline"
                      >
                        {showHiddenDrawer ? 'Hide List' : 'View / Restore'}
                      </button>
                    </div>
                    {showHiddenDrawer ? (
                      <div className="mt-2.5 pt-2.5 border-t border-slate-200 flex flex-wrap gap-2">
                        {activeHiddenStudentIds.map((sid) => {
                          const fromDraft = draftRows.find((r) => r.student_id === sid);
                          const meta = fromDraft || hiddenStudentMeta[sid];
                          return (
                            <span
                              key={sid}
                              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] text-slate-700"
                            >
                              <span className="font-mono font-semibold text-slate-900">
                                {meta ? `${meta.roll_no} · ${meta.student_name}` : sid}
                              </span>
                              {!sheet.submission.is_readonly ? (
                                <button
                                  type="button"
                                  disabled={hidingBusyId === sid}
                                  onClick={() => void handleRestoreStudentToSheet(sid)}
                                  className="inline-flex items-center gap-1 font-semibold text-[#15803D] hover:underline disabled:opacity-50"
                                >
                                  <Eye className="h-3 w-3" />
                                  Restore
                                </button>
                              ) : null}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Desktop Table Layout (md+) */}
                <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div
                    ref={desktopTableScrollRef}
                    className={`overflow-auto ${filteredDraftRows.length > 50 ? 'max-h-[620px]' : ''}`}
                  >
                    <table className="w-full text-left border-collapse text-sm">
                      <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                        <tr>
                          <th className="py-3 px-4">Roll No</th>
                          <th className="py-3 px-4">Student Name</th>
                          <th className="py-3 px-4">
                            {sheet.config.grading_mode === 'MARKS'
                              ? `Obtained Marks (Max ${sheet.config.max_marks})`
                              : 'Pass / Fail / Absent'}
                          </th>
                          {sheet.config.grading_mode === 'MARKS' ? <th className="py-3 px-4">Attendance</th> : null}
                          <th className="py-3 px-4">Auto Result</th>
                          <th className="py-3 px-4">Remark</th>
                          {!sheet.submission.is_readonly ? <th className="py-3 px-3 text-right">List</th> : null}
                        </tr>
                      </thead>
                      <VirtualTableBody
                        items={filteredDraftRows}
                        scrollRef={desktopTableScrollRef}
                        virtualizerRef={desktopVirtualizerRef}
                        colSpan={
                          (sheet.config.grading_mode === 'MARKS' ? 6 : 5) +
                          (!sheet.submission.is_readonly ? 1 : 0)
                        }
                        estimateSize={64}
                        virtualizeThreshold={50}
                        className="divide-y divide-slate-100"
                        getRowKey={(row) => row.student_id}
                        renderRow={(row, idx) => {
                          const outcome = computeRowOutcome(row, sheet.config);
                          const err = rowValidationErrors[row.student_id];
                          return (
                            <tr key={row.student_id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-4 font-mono text-xs font-semibold text-[#0F294A] whitespace-nowrap">
                                {row.roll_no}
                              </td>
                              <td className="py-2.5 px-4">
                                <p className="font-medium text-slate-900">{row.student_name}</p>
                                {row.father_name ? (
                                  <p className="text-xs text-slate-500">{row.father_name}</p>
                                ) : null}
                              </td>
                              <td className="py-2.5 px-4">
                                {sheet.config.grading_mode === 'MARKS' ? (
                                  <div className="space-y-1">
                                    <input
                                      ref={(el) => {
                                        desktopInputRefs.current[row.student_id] = el;
                                      }}
                                      type="text"
                                      inputMode="decimal"
                                      enterKeyHint="next"
                                      disabled={sheet.submission.is_readonly || row.is_absent}
                                      value={row.is_absent ? '' : row.marks_input}
                                      onChange={(e) => updateMarksInput(row.student_id, e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                          e.preventDefault();
                                          handleKeyNavigate(idx, 'NEXT');
                                        } else if (e.key === 'ArrowUp') {
                                          e.preventDefault();
                                          handleKeyNavigate(idx, 'PREV');
                                        } else if (e.key === 'a' || e.key === 'A') {
                                          e.preventDefault();
                                          if (!row.is_absent) toggleAbsent(row.student_id);
                                          requestAnimationFrame(() => handleKeyNavigate(idx, 'NEXT'));
                                        }
                                      }}
                                      placeholder={row.is_absent ? 'Absent' : `0–${sheet.config.max_marks}`}
                                      className={`w-32 min-h-[40px] rounded-lg border px-3 text-sm font-mono tabular-nums disabled:bg-slate-100 ${
                                        err ? 'border-red-500 bg-red-50 text-red-900' : 'border-slate-300 bg-white'
                                      }`}
                                    />
                                    {err ? <p className="text-[11px] text-red-700">{err}</p> : null}
                                  </div>
                                ) : (
                                  <div className="inline-flex items-center gap-1.5">
                                    {(['PASS', 'FAIL', 'ABSENT'] as const).map((choice) => {
                                      const active =
                                        (choice === 'ABSENT' && row.is_absent) ||
                                        (choice !== 'ABSENT' && !row.is_absent && row.result_status === choice);
                                      return (
                                        <button
                                          key={choice}
                                          type="button"
                                          disabled={sheet.submission.is_readonly}
                                          onClick={() => setPassFailStatus(row.student_id, choice)}
                                          className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                                            active
                                              ? choice === 'PASS'
                                                ? 'bg-[#15803D] text-white'
                                                : choice === 'FAIL'
                                                  ? 'bg-red-700 text-white'
                                                  : 'bg-amber-600 text-white'
                                              : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                          } disabled:opacity-60`}
                                        >
                                          {choice.charAt(0) + choice.slice(1).toLowerCase()}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </td>
                              {sheet.config.grading_mode === 'MARKS' ? (
                                <td className="py-2.5 px-4">
                                  <button
                                    type="button"
                                    disabled={sheet.submission.is_readonly}
                                    onClick={() => toggleAbsent(row.student_id)}
                                    className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                                      row.is_absent
                                        ? 'bg-amber-600 text-white'
                                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                    } disabled:opacity-60`}
                                  >
                                    {row.is_absent ? 'Absent' : 'Mark Absent'}
                                  </button>
                                </td>
                              ) : null}
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                <span
                                  className={`text-xs font-semibold ${
                                    outcome === 'PASS'
                                      ? 'text-[#15803D]'
                                      : outcome === 'FAIL'
                                        ? 'text-red-700'
                                        : outcome === 'ABSENT'
                                          ? 'text-amber-700'
                                          : 'text-slate-400'
                                  }`}
                                >
                                  {outcome === 'PENDING' ? 'Pending' : outcome}
                                </span>
                              </td>
                              <td className="py-2.5 px-4">
                                <input
                                  type="text"
                                  disabled={sheet.submission.is_readonly}
                                  value={row.teacher_remark}
                                  onChange={(e) => updateRemark(row.student_id, e.target.value)}
                                  placeholder="Optional remark..."
                                  className="w-full min-w-[150px] min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700 disabled:bg-slate-100"
                                />
                              </td>
                              {!sheet.submission.is_readonly ? (
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    disabled={hidingBusyId === row.student_id}
                                    onClick={() => void handleHideStudentFromSheet(row)}
                                    title="Hide irrelevant student from this assigned list"
                                    className="min-h-[34px] inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:border-slate-400 hover:text-slate-900 disabled:opacity-50"
                                  >
                                    <EyeOff className="h-3.5 w-3.5" />
                                    Hide
                                  </button>
                                </td>
                              ) : null}
                            </tr>
                          );
                        }}
                      />
                    </table>
                  </div>
                </div>
              </>
            )}

            {/* Sticky Thumb-Zone Save Draft & Submit Bar */}
            {!sheet.submission.is_readonly && draftRows.length > 0 ? (
              <div className="sticky bottom-14 md:bottom-3 z-20 bg-white/95 backdrop-blur border border-slate-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="text-xs text-slate-600">
                  {hasErrors ? (
                    <span className="text-red-700 font-semibold">
                      Resolve highlighted mark validation errors before saving.
                    </span>
                  ) : !isComplete ? (
                    <span>
                      {liveStats.total_students - liveStats.entered_count} student(s) remaining. You can Save Draft now or
                      complete all rows to Submit.
                    </span>
                  ) : (
                    <span className="text-[#15803D] font-semibold">
                      All {liveStats.total_students} students entered{dirty ? ' · Unsaved changes' : ''}. Ready to submit.
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={savingDraft || submittingSheet || hasErrors}
                    onClick={handleSaveDraft}
                    className="flex-1 sm:flex-none min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="h-4 w-4" />
                    {savingDraft ? 'Saving...' : 'Save Draft'}
                  </button>
                  <button
                    type="button"
                    disabled={savingDraft || submittingSheet || hasErrors || !isComplete}
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="flex-1 sm:flex-none min-h-[44px] px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#126932] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Send className="h-4 w-4" />
                    {sheet.submission.status === 'RETURNED' ? 'Resubmit Results' : 'Submit Results'}
                  </button>
                </div>
              </div>
            ) : null}

            {/* Confirmation Modal before final Submit */}
            {confirmSubmitOpen ? (
              <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-6 space-y-4">
                  <h3 className="text-base font-semibold text-slate-900">Confirm Result Submission</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Submitting <strong>{sheet.assignment.class_name}{formatSectionSuffix(sheet.assignment.section_name)} · {sheet.assignment.subject_name}</strong> for{' '}
                    <strong>{sheet.exam.exam_title}</strong> sends {liveStats.total_students} records to your College
                    Controller. Once submitted, this sheet becomes locked unless returned or reopened.
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 font-mono tabular-nums">
                    <div>
                      <span className="text-slate-500 block">Appeared</span>
                      <span className="font-semibold text-slate-900">{liveStats.appeared_count}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Passed</span>
                      <span className="font-semibold text-[#15803D]">{liveStats.passed_count}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Pass %</span>
                      <span className="font-semibold text-[#0F294A]">{liveStats.pass_percentage}%</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setConfirmSubmitOpen(false)}
                      className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submittingSheet}
                      onClick={handleSubmitSheet}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#126932] disabled:opacity-50"
                    >
                      {submittingSheet ? 'Submitting...' : 'Confirm & Submit'}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    );
  }

  // OVERVIEW DASHBOARD VIEW
  const returnedSheets = dashboard.active_sheets.filter((s) => s.status === 'RETURNED');
  const kpiCards = [
    { label: 'Assigned Classes', value: metrics.total_assigned_classes, icon: <GraduationCap className="h-4 w-4" /> },
    { label: 'Assigned Subjects', value: metrics.total_assigned_subjects, icon: <BookOpen className="h-4 w-4" /> },
    { label: 'Active Exams', value: metrics.active_examinations, icon: <ClipboardCheck className="h-4 w-4" /> },
    { label: 'Pending Entries', value: metrics.pending_entries, icon: <FileSpreadsheet className="h-4 w-4" /> },
    { label: 'Submitted', value: metrics.submitted_results, icon: <Send className="h-4 w-4" /> },
    { label: 'Returned', value: metrics.returned_results, icon: <AlertTriangle className="h-4 w-4" /> },
    { label: 'Approved', value: metrics.approved_results, icon: <CheckCircle2 className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-6 pb-20 md:pb-6">
      {/* Header Welcome Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-[#15803D]">{profile.designation}</span>
              <span aria-hidden="true">·</span>
              <span>{profile.college_name || profile.college_id}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{profile.teacher_id}</span>
            </div>
            <h2 className="mt-1.5 text-xl sm:text-2xl font-semibold text-slate-900">
              Welcome, {profile.full_name}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Enter marks or Pass/Fail outcomes strictly for your assigned classes and subjects, save drafts on mobile or
              desktop, and track College Controller verification.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSelectNav('teacher-profile')}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <UserCheck className="h-4 w-4" />
              Teacher Profile
            </button>
            <button
              type="button"
              onClick={() => onSelectNav('teacher-history')}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <History className="h-4 w-4" />
              Submission History
            </button>
          </div>
        </div>
      </section>

      {/* Returned Submissions Banner */}
      {returnedSheets.length > 0 ? (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            <span>Action Required: {returnedSheets.length} Submission(s) Returned by College Controller</span>
          </div>
          <div className="space-y-2">
            {returnedSheets.map((item) => (
              <div
                key={`ret-${item.exam_id}-${item.assignment_id}`}
                className="bg-white border border-amber-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div className="text-xs space-y-0.5">
                  <p className="font-semibold text-slate-900">
                    {item.class_name}
                    {formatSectionSuffix(item.section_name)} · {item.subject_name} ({item.exam_code})
                  </p>
                  <p className="text-amber-800">Remarks: {item.controller_remarks || 'Corrections requested.'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => openMarkSheet({ exam_id: item.exam_id, assignment_id: item.assignment_id }, true)}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap self-start sm:self-auto"
                >
                  Open &amp; Correct
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 7 Teacher Dashboard KPIs */}
      <section className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
        {kpiCards.map((card) => (
          <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 gap-1">
              <span className="truncate">{card.label}</span>
              <span className="text-[#0F294A] shrink-0">{card.icon}</span>
            </div>
            <p className="mt-2.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">{card.value}</p>
          </div>
        ))}
      </section>

      {/* Assigned Classes & Subjects for Active Examinations */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Assigned Subjects &amp; Result Entry</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Showing only the class and subject combinations assigned to your account for active examinations.
            </p>
          </div>
          {dashboard.active_exams.length > 1 ? (
            <select
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All Active Examinations</option>
              {dashboard.active_exams.map((ex) => (
                <option key={ex.exam_id} value={ex.exam_id}>
                  {ex.exam_title}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {filteredActiveSheets.length === 0 ? (
          <div className="space-y-4">
            {(profile.inactive_assignments_count || 0) > 0 ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs sm:text-sm text-amber-900 flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  <strong>{profile.inactive_assignments_count} assignment(s)</strong> on your account are currently marked{' '}
                  <strong>Inactive</strong> by your College Controller. Ask your Controller to click{' '}
                  <strong>Activate</strong> in Faculty &amp; Assignments so those classes and students appear here.
                </span>
              </div>
            ) : null}

            {profile.assignments.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
                No active subjects or classes are assigned to your account yet. Contact your College Controller.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:text-sm text-slate-700">
                  Your assigned classes and enrolled students are shown below. Result entry sheets will unlock here as soon as an active examination is opened by the District Focal Person.
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {profile.assignments.map((asn) => (
                    <div
                      key={`asn-card-${asn.assignment_id}`}
                      className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2 bg-white"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-mono truncate">{asn.subject_code || asn.subject_id}</span>
                        <span className="text-slate-600 font-medium">Awaiting Active Exam</span>
                      </div>
                      <h4 className="text-base font-semibold text-slate-900">
                        {asn.class_name} · {asn.subject_name}
                      </h4>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        {asn.academic_session}
                        {asn.section_name
                          ? ` · ${/^sec(tion)?\b/i.test(asn.section_name.trim()) ? asn.section_name.trim() : `Sec ${asn.section_name.trim()}`}`
                          : ' · All Sections'}
                        {typeof asn.student_count === 'number' ? ` · ${asn.student_count} student(s)` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredActiveSheets.map((item: TeacherDashboardSheetItem) => (
              <div
                key={`${item.exam_id}-${item.assignment_id}`}
                className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4 bg-white"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-mono truncate">{item.exam_code}</span>
                    <span className={statusTextClass(item.status)}>{statusLabel(item.status)}</span>
                  </div>
                  <h4 className="text-base font-semibold text-slate-900">
                    {item.class_name}
                    {formatSectionSuffix(item.section_name)} · {item.subject_name}
                  </h4>
                  <p className="text-xs text-slate-500">
                    {item.grading_mode === 'MARKS'
                      ? `Marks Entry · Max ${item.max_marks} · Pass ${item.pass_marks}`
                      : 'Pass / Fail Entry'}
                    {item.submission_deadline ? ` · Due ${item.submission_deadline}` : ''}
                  </p>
                  <div className="pt-1 flex items-center justify-between text-xs text-slate-600 font-mono tabular-nums">
                    <span>
                      Entered {item.entered_count}/{item.student_count}
                    </span>
                    {item.entered_count > 0 ? <span>Pass {item.pass_percentage}%</span> : null}
                  </div>
                  {item.controller_remarks ? (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                      {item.controller_remarks}
                    </p>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => openMarkSheet({ exam_id: item.exam_id, assignment_id: item.assignment_id }, true)}
                  className={`w-full min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    item.status === 'RETURNED'
                      ? 'bg-amber-600 text-white hover:bg-amber-700'
                      : item.is_readonly
                        ? 'border border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
                        : 'bg-[#0F294A] text-white hover:bg-[#1a3d6b]'
                  }`}
                >
                  {item.status === 'RETURNED'
                    ? 'Correct & Resubmit'
                    : item.is_readonly
                      ? 'View Submitted Sheet'
                      : item.status === 'DRAFT'
                        ? 'Continue Draft'
                        : 'Enter Marks'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Notifications */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#0F294A]" />
            Notifications &amp; Controller Updates
          </h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {dashboard.notifications.length} item(s)
          </span>
        </div>
        {dashboard.notifications.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">
            No notifications yet. Controller approvals, return remarks, and exam updates will appear here.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 mt-2">
            {dashboard.notifications.map((n) => (
              <li key={n.notification_id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <div>
                  <p className="text-sm font-medium text-slate-800">{n.title}</p>
                  <p className="text-xs text-slate-600">{n.message}</p>
                </div>
                <time className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
                  {new Date(n.created_at).toLocaleString('en-PK', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
