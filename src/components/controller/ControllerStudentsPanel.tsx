import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowRightCircle,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  History,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  filterSubjectsForCollege,
  OFFERED_SUBJECTS_EVENT,
  readCollegeOfferedSubjectIds,
} from '../../utils/collegeSubjectsFilter';
import {
  buildClassMergeModel,
  filterClassesForCollege,
  formatClassNameForPdf,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  readCollegeOfferedClassIds,
  saveCollegeClassMergePrefs,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import { VirtualTableBody } from '../common/VirtualTable';
import { PromoteClassModal } from './PromoteClassModal';
import { ExamHallKitModal } from './ExamHallKitModal';
import {
  downloadStudentImportTemplateExcel,
  exportCollegeStudentsExcel,
  exportRollNumberSlipsPdf,
  parseSpreadsheetWorkbook,
  preloadPdfDeps,
  type GeneratedPdfDownload,
  type ParsedSpreadsheetWorkbook,
} from '../../services/reportExport';
import {
  ACADEMIC_SCHEME_EVENT,
  createEmptyAcademicScheme,
  doesSubjectMatchYear,
  isCompulsorySubjectForYear,
  parseYearLevelFromText,
  partitionSubjectsByCompulsory,
  pickBestClassForYearAndSubjects,
  readCachedAcademicScheme,
  resolveSchemeForClass,
  writeCachedAcademicScheme,
} from '../../utils/academicScheme';
import type {
  AcademicSchemeState,
  AcademicYearLevel,
  AuthUser,
  ClassRecord,
  ExaminationRecord,
  ImportLogRecord,
  StudentImportRowInput,
  StudentRecord,
  SubjectRecord,
} from '../../types/domain';

interface ControllerStudentsPanelProps {
  currentUser: AuthUser;
}

interface PreviewImportRow extends StudentImportRowInput {
  row_index: number;
  registration_no: string;
  father_name: string;
  section_name: string;
  enrolled_subject_ids: string[];
  optional_subject_ids: string[];
  compulsory_subject_ids: string[];
  year_level: AcademicYearLevel | null;
  raw_year: string;
  raw_subjects: string;
  admission_year: string;
  raw_class_code: string;
  unmatched_subjects: string[];
  had_empty_subjects?: boolean;
  subjects_auto_filled?: boolean;
}

const IMPORT_BATCH_SIZE = 60;
const PREVIEW_PAGE_SIZE = 50;
const ALL_SHEETS_VALUE = '__ALL_SHEETS__';

export function ControllerStudentsPanel({ currentUser }: ControllerStudentsPanelProps) {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [selectedSlipExamId, setSelectedSlipExamId] = useState('');
  const [exportingSlips, setExportingSlips] = useState(false);
  const [slipPdfDownload, setSlipPdfDownload] = useState<GeneratedPdfDownload | null>(null);
  const [importLogs, setImportLogs] = useState<ImportLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);

  // Single Student Add / Edit Modal
  const [studentModalMode, setStudentModalMode] = useState<'CREATE' | 'EDIT' | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [studentForm, setStudentForm] = useState({
    roll_no: '',
    registration_no: '',
    student_name: '',
    father_name: '',
    class_id: '',
    section_name: '',
    admission_year: String(new Date().getFullYear()),
    enrolled_subject_ids: [] as string[],
  });
  const [saving, setSaving] = useState(false);

  // Excel/CSV Bulk Upload & Pre-Import Preview State
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const studentsTableScrollRef = useRef<HTMLDivElement | null>(null);
  const [importFileName, setImportFileName] = useState('');
  const [parsedWorkbook, setParsedWorkbook] = useState<ParsedSpreadsheetWorkbook | null>(null);
  const [selectedSheetName, setSelectedSheetName] = useState('');
  const [importPartLevel, setImportPartLevel] = useState<'AUTO' | '1' | '2'>('AUTO');
  const [parsingFile, setParsingFile] = useState(false);
  const [previewRows, setPreviewRows] = useState<PreviewImportRow[] | null>(null);
  const [previewStatusFilter, setPreviewStatusFilter] = useState<'ALL' | 'VALID' | 'UPDATE' | 'DUPLICATE' | 'INVALID'>('ALL');
  const [previewPage, setPreviewPage] = useState(1);
  const [bulkMapSelections, setBulkMapSelections] = useState<Record<string, string>>({});
  const [autoFillSchemeSubjects, setAutoFillSchemeSubjects] = useState(true);
  const [autoIncludeCompulsory, setAutoIncludeCompulsory] = useState(true);
  const [studentYearLevel, setStudentYearLevel] = useState<AcademicYearLevel>(1);
  const [manualClassOverride, setManualClassOverride] = useState(false);
  const [showStudentMoreOptions, setShowStudentMoreOptions] = useState(false);
  const [optionalSubjectSearch, setOptionalSubjectSearch] = useState('');
  const [scheme, setScheme] = useState<AcademicSchemeState>(
    () => readCachedAcademicScheme() || createEmptyAcademicScheme()
  );
  const [duplicateMode, setDuplicateMode] = useState<'SKIP' | 'UPDATE'>('SKIP');
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
    batchIndex: number;
    batchCount: number;
    inserted: number;
    updated: number;
  } | null>(null);
  const [showImportHistory, setShowImportHistory] = useState(false);
  const [promoteModalOpen, setPromoteModalOpen] = useState(false);
  const [hallKitOpen, setHallKitOpen] = useState(false);

  // Selection & Delete State
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(() => new Set());
  const [deleteDialog, setDeleteDialog] = useState<
    | { kind: 'SINGLE'; student: StudentRecord }
    | { kind: 'SELECTED'; studentIds: string[] }
    | { kind: 'ALL' }
    | null
  >(null);
  const [deleteAllScope, setDeleteAllScope] = useState<'FILTERED_CLASS' | 'ENTIRE_COLLEGE'>('ENTIRE_COLLEGE');
  const [deleteIncludeInactive, setDeleteIncludeInactive] = useState(true);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [sList, cList, subList, logList, examList] = await Promise.all([
        apiClient.listCollegeStudents({ include_inactive: includeInactive }),
        apiClient.listClasses(),
        apiClient.listSubjects(),
        apiClient.listCollegeImports(),
        apiClient.listExaminations().catch(() => [] as ExaminationRecord[]),
      ]);
      setStudents(sList);
      setSelectedStudentIds((prev) => {
        if (prev.size === 0) return prev;
        const valid = new Set(sList.map((st) => st.student_id));
        const next = new Set<string>();
        for (const id of prev) {
          if (valid.has(id)) next.add(id);
        }
        return next.size === prev.size ? prev : next;
      });
      setClasses(cList);
      setSubjects(subList);
      setImportLogs(logList);
      setExams(examList);
      try {
        const fetchedScheme = await apiClient.getAcademicScheme();
        setScheme(fetchedScheme);
        writeCachedAcademicScheme(fetchedScheme);
      } catch {
        const cached = readCachedAcademicScheme();
        if (cached) setScheme(cached);
      }
      if (!selectedSlipExamId && examList.length > 0) {
        const activeExam = examList.find((ex) => ex.status === 'ACTIVE') || examList[0];
        setSelectedSlipExamId(activeExam.exam_id);
      }
      setError(null);
      if (!studentForm.class_id && cList.length > 0) {
        const savedClasses = readCollegeOfferedClassIds(currentUser.college_id);
        const preferred = filterClassesForCollege(cList, savedClasses);
        setStudentForm((p) => ({
          ...p,
          class_id: preferred[0]?.class_id || cList[0].class_id,
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    void preloadPdfDeps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.college_id, includeInactive]);

  const [offeredSubjectIds, setOfferedSubjectIds] = useState<string[] | null>(() =>
    readCollegeOfferedSubjectIds(currentUser.college_id)
  );

  useEffect(() => {
    setOfferedSubjectIds(readCollegeOfferedSubjectIds(currentUser.college_id));
    const onChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === currentUser.college_id) {
        setOfferedSubjectIds(readCollegeOfferedSubjectIds(currentUser.college_id));
      }
    };
    window.addEventListener(OFFERED_SUBJECTS_EVENT, onChange);
    return () => window.removeEventListener(OFFERED_SUBJECTS_EVENT, onChange);
  }, [currentUser.college_id]);

  const [offeredClassIds, setOfferedClassIds] = useState<string[] | null>(() =>
    readCollegeOfferedClassIds(currentUser.college_id)
  );
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(currentUser.college_id)
  );

  useEffect(() => {
    setOfferedClassIds(readCollegeOfferedClassIds(currentUser.college_id));
    setClassMergePrefs(readCollegeClassMergePrefs(currentUser.college_id));
    const onClassChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === currentUser.college_id) {
        setOfferedClassIds(readCollegeOfferedClassIds(currentUser.college_id));
        setClassMergePrefs(readCollegeClassMergePrefs(currentUser.college_id));
      }
    };
    window.addEventListener(OFFERED_CLASSES_EVENT, onClassChange);
    const onSchemeEvent = (evt: Event) => {
      const next = (evt as CustomEvent<AcademicSchemeState>).detail;
      if (next && typeof next === 'object') setScheme(next);
    };
    window.addEventListener(ACADEMIC_SCHEME_EVENT, onSchemeEvent);
    return () => {
      window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
      window.removeEventListener(ACADEMIC_SCHEME_EVENT, onSchemeEvent);
    };
  }, [currentUser.college_id]);

  const studentCountByClassId = useMemo(() => {
    const map = new Map<string, number>();
    for (const st of students) {
      if (st.class_id) map.set(st.class_id, (map.get(st.class_id) || 0) + 1);
    }
    return map;
  }, [students]);

  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, classMergePrefs, studentCountByClassId),
    [classes, classMergePrefs, studentCountByClassId]
  );

  const studentClassIdsInUse = useMemo(() => {
    const ids = new Set<string>();
    for (const st of students) {
      if (st.class_id) ids.add(st.class_id);
    }
    if (classFilter) ids.add(classFilter);
    return ids;
  }, [students, classFilter]);

  const filterDropdownClasses = useMemo(() => {
    return filterClassesForCollege(classes, offeredClassIds, studentClassIdsInUse);
  }, [classes, offeredClassIds, studentClassIdsInUse]);

  const filterDropdownClassOptions = useMemo(
    () => classMergeModel.deduplicateClasses(filterDropdownClasses, studentCountByClassId),
    [classMergeModel, filterDropdownClasses, studentCountByClassId]
  );

  const selectableStudentClasses = useMemo(() => {
    return filterClassesForCollege(
      classes,
      offeredClassIds,
      studentForm.class_id ? [studentForm.class_id] : undefined
    );
  }, [classes, offeredClassIds, studentForm.class_id]);

  const selectableStudentClassOptions = useMemo(
    () => classMergeModel.deduplicateClasses(selectableStudentClasses, studentCountByClassId),
    [classMergeModel, selectableStudentClasses, studentCountByClassId]
  );

  const selectableStudentSubjects = useMemo(() => {
    return filterSubjectsForCollege(
      subjects,
      offeredSubjectIds,
      studentForm.enrolled_subject_ids
    );
  }, [subjects, offeredSubjectIds, studentForm.enrolled_subject_ids]);

  const studentModalSubjects = useMemo(() => {
    const activeCollege = selectableStudentSubjects.filter((s) => s.is_active);
    const { compulsory, optional } = partitionSubjectsByCompulsory(activeCollege, studentYearLevel);
    // Fallback to full active catalog if college filter accidentally hid compulsory subjects
    const allCompulsory =
      compulsory.length > 0
        ? compulsory
        : partitionSubjectsByCompulsory(subjects, studentYearLevel).compulsory;
    const allOptional =
      optional.length > 0
        ? optional
        : partitionSubjectsByCompulsory(subjects, studentYearLevel).optional;
    return {
      compulsory: allCompulsory,
      optional: allOptional,
    };
  }, [selectableStudentSubjects, subjects, studentYearLevel]);

  const filteredModalOptionalSubjects = useMemo(() => {
    const q = optionalSubjectSearch.trim().toLowerCase();
    if (!q) return studentModalSubjects.optional;
    return studentModalSubjects.optional.filter(
      (s) =>
        s.subject_name.toLowerCase().includes(q) || s.subject_code.toLowerCase().includes(q)
    );
  }, [studentModalSubjects.optional, optionalSubjectSearch]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const allowedClassIds = classFilter
      ? new Set(classMergeModel.getMemberIdsForClassId(classFilter))
      : null;
    return students.filter((s) => {
      if (allowedClassIds && !allowedClassIds.has(s.class_id)) return false;
      if (!q) return true;
      return (
        s.roll_no.toLowerCase().includes(q) ||
        s.student_name.toLowerCase().includes(q) ||
        s.father_name.toLowerCase().includes(q) ||
        s.registration_no.toLowerCase().includes(q)
      );
    });
  }, [students, search, classFilter, classMergeModel]);

  const classById = useMemo(() => new Map(classes.map((c) => [c.class_id, c])), [classes]);
  const pdfClassNameById = useMemo(
    () =>
      new Map(
        classes.map((c) => [
          c.class_id,
          formatClassNameForPdf(classMergeModel, classMergePrefs, c.class_id, c.class_name),
        ])
      ),
    [classes, classMergeModel, classMergePrefs]
  );
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.subject_id, s])), [subjects]);

  const subjectLookupMaps = useMemo(() => {
    const exact = new Map<string, string>();
    const compact = new Map<string, string>();
    const exactByYear: Record<AcademicYearLevel, Map<string, string>> = {
      1: new Map(),
      2: new Map(),
    };
    const compactByYear: Record<AcademicYearLevel, Map<string, string>> = {
      1: new Map(),
      2: new Map(),
    };
    const toCompact = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const s of subjects) {
      if (!s.is_active) continue;
      const id = s.subject_id;
      const matchesY1 = doesSubjectMatchYear(s, 1);
      const matchesY2 = doesSubjectMatchYear(s, 2);
      for (const raw of [s.subject_id, s.subject_code, s.subject_name]) {
        const clean = raw.replace(/\u00a0/g, ' ').trim().toLowerCase();
        if (!clean) continue;
        const c = toCompact(clean);
        if (!exact.has(clean)) exact.set(clean, id);
        if (c && !compact.has(c)) compact.set(c, id);
        if (matchesY1) {
          if (!exactByYear[1].has(clean)) exactByYear[1].set(clean, id);
          if (c && !compactByYear[1].has(c)) compactByYear[1].set(c, id);
        }
        if (matchesY2) {
          if (!exactByYear[2].has(clean)) exactByYear[2].set(clean, id);
          if (c && !compactByYear[2].has(c)) compactByYear[2].set(c, id);
        }
      }
    }
    return { exact, compact, exactByYear, compactByYear, toCompact };
  }, [subjects]);

  // Precomputed once so large preview tables stay responsive on mobile browsers.
  const previewBaseClassOptions = useMemo(
    () =>
      classMergeModel.deduplicateClasses(
        filterClassesForCollege(classes, offeredClassIds, studentClassIdsInUse),
        studentCountByClassId
      ),
    [classMergeModel, classes, offeredClassIds, studentClassIdsInUse, studentCountByClassId]
  );

  // Pre-import validation computation (validates columns, duplicate roll_no in file, duplicate roll_no in DB)
  const validatedPreview = useMemo(() => {
    if (!previewRows) return [];
    const existingKeys = new Set(
      students.filter((s) => s.is_active).map((s) => `${s.class_id}::${s.roll_no.trim().toLowerCase()}`)
    );
    const seenCounts = new Map<string, number>();
    for (const r of previewRows) {
      const key = `${r.class_id}::${r.roll_no.trim().toLowerCase()}`;
      if (r.class_id && r.roll_no.trim()) {
        seenCounts.set(key, (seenCounts.get(key) || 0) + 1);
      }
    }
    return previewRows.map((r, originalIndex) => {
      const reasons: string[] = [];
      if (!r.roll_no.trim()) reasons.push('Missing Roll No');
      if (!r.student_name.trim()) reasons.push('Missing Student Name');
      if (!r.class_id || !classById.has(r.class_id)) {
        reasons.push(r.raw_class_code ? `Unmatched Class (${r.raw_class_code})` : 'Invalid Class');
      }
      const key = `${r.class_id}::${r.roll_no.trim().toLowerCase()}`;
      const isFileDup = Boolean(r.class_id && r.roll_no.trim() && (seenCounts.get(key) || 0) > 1);
      const isDbDup = Boolean(r.class_id && r.roll_no.trim() && existingKeys.has(key));
      if (isFileDup) reasons.push('Duplicate Roll No in file');
      if (isDbDup) reasons.push(duplicateMode === 'UPDATE' ? 'Exists in DB (Will Update)' : 'Duplicate Roll No in College DB');
      const status: 'VALID' | 'UPDATE' | 'DUPLICATE' | 'INVALID' =
        !r.roll_no.trim() || !r.student_name.trim() || !r.class_id || !classById.has(r.class_id) || isFileDup
          ? 'INVALID'
          : isDbDup
            ? duplicateMode === 'UPDATE'
              ? 'UPDATE'
              : 'DUPLICATE'
            : 'VALID';
      return { row: r, originalIndex, status, reasons };
    });
  }, [previewRows, students, classById, duplicateMode]);

  const previewCounts = useMemo(() => {
    let valid = 0;
    let update = 0;
    let duplicate = 0;
    let invalid = 0;
    for (const item of validatedPreview) {
      if (item.status === 'VALID') valid += 1;
      else if (item.status === 'UPDATE') update += 1;
      else if (item.status === 'DUPLICATE') duplicate += 1;
      else invalid += 1;
    }
    return { valid, update, duplicate, invalid, ready: valid + update };
  }, [validatedPreview]);

  const unmatchedClassSummary = useMemo(() => {
    if (!previewRows) return [];
    const counts = new Map<string, number>();
    for (const r of previewRows) {
      if ((!r.class_id || !classById.has(r.class_id)) && r.raw_class_code.trim()) {
        const key = r.raw_class_code.trim();
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count);
  }, [previewRows, classById]);

  const unmatchedSubjectSummary = useMemo(() => {
    if (!previewRows) return [];
    const counts = new Map<string, number>();
    for (const r of previewRows) {
      for (const tok of r.unmatched_subjects) {
        counts.set(tok, (counts.get(tok) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  }, [previewRows]);

  const filteredPreview = useMemo(() => {
    if (previewStatusFilter === 'ALL') return validatedPreview;
    return validatedPreview.filter((v) => v.status === previewStatusFilter);
  }, [validatedPreview, previewStatusFilter]);

  const totalPreviewPages = Math.max(1, Math.ceil(filteredPreview.length / PREVIEW_PAGE_SIZE));
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const paginatedPreview = useMemo(() => {
    const start = (safePreviewPage - 1) * PREVIEW_PAGE_SIZE;
    return filteredPreview.slice(start, start + PREVIEW_PAGE_SIZE);
  }, [filteredPreview, safePreviewPage]);

  function getCompulsorySubjectIds(yearLevel: AcademicYearLevel): string[] {
    const collegeComp = partitionSubjectsByCompulsory(
      filterSubjectsForCollege(subjects, offeredSubjectIds),
      yearLevel
    ).compulsory;
    if (collegeComp.length > 0) return collegeComp.map((s) => s.subject_id);
    return partitionSubjectsByCompulsory(subjects, yearLevel).compulsory.map((s) => s.subject_id);
  }

  function autoPickClassId(
    yearLevel: AcademicYearLevel,
    subjectIds: string[],
    sectionName: string
  ): string {
    const selectedObjs = subjectIds
      .map((id) => subjectById.get(id))
      .filter((s): s is SubjectRecord => Boolean(s));
    const best = pickBestClassForYearAndSubjects(
      classes,
      yearLevel,
      selectedObjs,
      sectionName,
      offeredClassIds
    );
    return best?.class_id || selectableStudentClassOptions[0]?.class_id || classes[0]?.class_id || '';
  }

  function openCreateModal() {
    setEditingStudent(null);
    const filteredCls = classFilter ? classById.get(classFilter) : null;
    const defaultYear: AcademicYearLevel = filteredCls?.year_level === 2 ? 2 : 1;
    const compIds = getCompulsorySubjectIds(defaultYear);
    const defaultClassId =
      filteredCls?.class_id || autoPickClassId(defaultYear, compIds, '');

    setStudentYearLevel(defaultYear);
    setManualClassOverride(Boolean(filteredCls));
    setShowStudentMoreOptions(false);
    setOptionalSubjectSearch('');
    setStudentForm({
      roll_no: '',
      registration_no: '',
      student_name: '',
      father_name: '',
      class_id: defaultClassId,
      section_name: '',
      admission_year: String(new Date().getFullYear()),
      enrolled_subject_ids: compIds,
    });
    setStudentModalMode('CREATE');
  }

  function openEditModal(s: StudentRecord) {
    setEditingStudent(s);
    const yr: AcademicYearLevel =
      s.year_level === 2 || classById.get(s.class_id)?.year_level === 2 ? 2 : 1;
    setStudentYearLevel(yr);
    setManualClassOverride(true);
    setShowStudentMoreOptions(false);
    setOptionalSubjectSearch('');
    setStudentForm({
      roll_no: s.roll_no,
      registration_no: s.registration_no,
      student_name: s.student_name,
      father_name: s.father_name,
      class_id: s.class_id,
      section_name: s.section_name,
      admission_year: s.admission_year || String(new Date().getFullYear()),
      enrolled_subject_ids: [...s.enrolled_subject_ids],
    });
    setStudentModalMode('EDIT');
  }

  function handleStudentYearChange(nextYear: AcademicYearLevel) {
    if (nextYear === studentYearLevel) return;
    const prevCompSet = new Set(getCompulsorySubjectIds(studentYearLevel));
    const nextCompIds = getCompulsorySubjectIds(nextYear);
    const keptOptional = studentForm.enrolled_subject_ids.filter((id) => {
      if (prevCompSet.has(id)) return false;
      const sub = subjectById.get(id);
      if (!sub) return false;
      if (isCompulsorySubjectForYear(sub, studentYearLevel)) return false;
      return doesSubjectMatchYear(sub, nextYear);
    });
    const nextSubjectIds = Array.from(new Set([...nextCompIds, ...keptOptional]));
    const nextClassId = autoPickClassId(nextYear, keptOptional, studentForm.section_name);
    setStudentYearLevel(nextYear);
    setManualClassOverride(false);
    setStudentForm((p) => ({
      ...p,
      class_id: nextClassId || p.class_id,
      enrolled_subject_ids: nextSubjectIds,
    }));
  }

  async function saveStudentRecord(keepOpenForNext: boolean) {
    if (!studentForm.roll_no.trim() || !studentForm.student_name.trim()) {
      setError('Roll No. and Student Name are required.');
      return;
    }
    const resolvedClassId =
      studentForm.class_id ||
      autoPickClassId(studentYearLevel, studentForm.enrolled_subject_ids, studentForm.section_name);
    if (!resolvedClassId) {
      setError('No active class found for the selected year. Please pick a class under More options.');
      return;
    }
    const payload = { ...studentForm, class_id: resolvedClassId };

    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      if (studentModalMode === 'CREATE') {
        await apiClient.createCollegeStudent(payload);
        setFeedback(`Added student ${payload.student_name} (Roll #${payload.roll_no}).`);
        if (keepOpenForNext) {
          setStudentForm((p) => ({
            ...p,
            roll_no: '',
            registration_no: '',
            student_name: '',
            father_name: '',
          }));
          void loadAll();
          return;
        }
      } else if (studentModalMode === 'EDIT' && editingStudent) {
        await apiClient.updateCollegeStudent(editingStudent.student_id, payload);
        setFeedback(`Updated profile for ${payload.student_name}.`);
      }
      setStudentModalMode(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save student record.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStudent(e: FormEvent) {
    e.preventDefault();
    await saveStudentRecord(false);
  }

  async function handleToggleStudentStatus(s: StudentRecord) {
    setError(null);
    setFeedback(null);
    try {
      await apiClient.setCollegeStudentStatus(s.student_id, !s.is_active);
      setFeedback(`Student ${s.student_name} ${!s.is_active ? 'activated' : 'deactivated'}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update student status.');
    }
  }

  function parsePreferredYear(level: 'AUTO' | '1' | '2'): 1 | 2 | null {
    return level === '1' ? 1 : level === '2' ? 2 : null;
  }

  function resolveClassId(rawClass: string, partOverride: 'AUTO' | '1' | '2' = importPartLevel): string {
    return classMergeModel.resolveClassIdFromText(
      rawClass,
      offeredClassIds,
      parsePreferredYear(partOverride)
    );
  }

  function getAutoFilledSubjects(
    classId: string,
    enabled: boolean
  ): { ids: string[]; filled: boolean } {
    if (!enabled || !classId) return { ids: [], filled: false };
    const cls = classById.get(classId);
    const resolved = resolveSchemeForClass(scheme, cls, subjects);
    if (resolved?.hasConfiguredSubjects) {
      return { ids: resolved.subjectIds, filled: true };
    }
    return { ids: [], filled: false };
  }

  function mergeStudentImportSubjects(
    optionalIds: string[],
    compulsoryIds: string[],
    includeCompulsory: boolean,
    hadEmpty: boolean,
    classId: string
  ): { ids: string[]; autoFilled: boolean } {
    if (hadEmpty) {
      if (autoFillSchemeSubjects) {
        const auto = getAutoFilledSubjects(classId, true);
        if (auto.filled) return { ids: auto.ids, autoFilled: true };
      }
      return includeCompulsory
        ? { ids: [...compulsoryIds], autoFilled: false }
        : { ids: [], autoFilled: false };
    }
    const merged = includeCompulsory
      ? Array.from(new Set([...compulsoryIds, ...optionalIds]))
      : [...optionalIds];
    return { ids: merged, autoFilled: false };
  }

  function handleImportPartChange(nextPart: 'AUTO' | '1' | '2') {
    setImportPartLevel(nextPart);
    setBulkMapSelections({});
    setPreviewRows((prev) => {
      if (!prev) return prev;
      return prev.map((r) => {
        const yearFromPart = parsePreferredYear(nextPart);
        const yearLevel =
          yearFromPart || parseYearLevelFromText(r.raw_year) || parseYearLevelFromText(r.raw_class_code) || r.year_level;
        const resolvedSub = resolveSubjectTokens(r.raw_subjects, yearLevel);
        let nextClassId = resolveClassId(r.raw_class_code || r.raw_year, nextPart);
        if (!nextClassId && yearLevel) {
          nextClassId = autoPickClassId(yearLevel, resolvedSub.ids, r.section_name);
        }
        const effectiveYear: AcademicYearLevel =
          yearLevel || (classById.get(nextClassId)?.year_level === 2 ? 2 : 1);
        const compIds = getCompulsorySubjectIds(effectiveYear);
        const merged = mergeStudentImportSubjects(
          resolvedSub.ids,
          compIds,
          autoIncludeCompulsory,
          Boolean(r.had_empty_subjects),
          nextClassId
        );
        return {
          ...r,
          class_id: nextClassId,
          year_level: effectiveYear,
          optional_subject_ids: resolvedSub.ids,
          compulsory_subject_ids: compIds,
          unmatched_subjects: resolvedSub.unmatched,
          enrolled_subject_ids: merged.ids,
          subjects_auto_filled: merged.autoFilled,
        };
      });
    });
    setPreviewPage(1);
  }

  function handleToggleAutoFillScheme(enabled: boolean) {
    setAutoFillSchemeSubjects(enabled);
    setPreviewRows((prev) => {
      if (!prev) return prev;
      return prev.map((r) => {
        if (!r.had_empty_subjects) return r;
        const merged = enabled
          ? getAutoFilledSubjects(r.class_id, true)
          : {
              ids: autoIncludeCompulsory ? [...r.compulsory_subject_ids] : [],
              filled: false,
            };
        return {
          ...r,
          enrolled_subject_ids: merged.ids,
          subjects_auto_filled: merged.filled,
        };
      });
    });
  }

  function handleToggleAutoIncludeCompulsory(enabled: boolean) {
    setAutoIncludeCompulsory(enabled);
    setPreviewRows((prev) => {
      if (!prev) return prev;
      return prev.map((r) => {
        const merged = mergeStudentImportSubjects(
          r.optional_subject_ids,
          r.compulsory_subject_ids,
          enabled,
          Boolean(r.had_empty_subjects),
          r.class_id
        );
        return {
          ...r,
          enrolled_subject_ids: merged.ids,
          subjects_auto_filled: merged.autoFilled,
        };
      });
    });
  }

  function toggleStudentSelection(studentId: string) {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  const allFilteredSelected =
    filteredStudents.length > 0 && filteredStudents.every((s) => selectedStudentIds.has(s.student_id));
  const someFilteredSelected =
    !allFilteredSelected && filteredStudents.some((s) => selectedStudentIds.has(s.student_id));

  function toggleSelectAllFiltered() {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const s of filteredStudents) next.delete(s.student_id);
      } else {
        for (const s of filteredStudents) next.add(s.student_id);
      }
      return next;
    });
  }

  function openDeleteAllModal() {
    setDeleteAllScope(classFilter ? 'FILTERED_CLASS' : 'ENTIRE_COLLEGE');
    setDeleteIncludeInactive(true);
    setDeleteConfirmText('');
    setDeleteDialog({ kind: 'ALL' });
  }

  async function handleConfirmDelete() {
    if (!deleteDialog) return;
    setDeleting(true);
    setError(null);
    setFeedback(null);
    try {
      if (deleteDialog.kind === 'SINGLE') {
        const res = await apiClient.deleteCollegeStudent(deleteDialog.student.student_id);
        setSelectedStudentIds((prev) => {
          if (!prev.has(res.student_id)) return prev;
          const next = new Set(prev);
          next.delete(res.student_id);
          return next;
        });
        setFeedback(`Deleted student ${res.student_name} (Roll #${res.roll_no}).`);
      } else if (deleteDialog.kind === 'SELECTED') {
        const res = await apiClient.bulkDeleteCollegeStudents({
          mode: 'SELECTED',
          student_ids: deleteDialog.studentIds,
        });
        setSelectedStudentIds(new Set());
        const skipNote =
          res.skipped_with_results_count > 0
            ? ` ${res.skipped_with_results_count} student(s) with saved exam marks were skipped to protect results${
                res.skipped_roll_nos.length > 0 ? ` (e.g. ${res.skipped_roll_nos.slice(0, 6).join(', ')})` : ''
              }.`
            : '';
        setFeedback(`Deleted ${res.deleted_count} selected student(s).${skipNote}`);
      } else {
        const targetClassIds =
          deleteAllScope === 'FILTERED_CLASS' && classFilter
            ? classMergeModel.getMemberIdsForClassId(classFilter)
            : undefined;
        const res = await apiClient.bulkDeleteCollegeStudents({
          mode: 'ALL',
          class_ids: targetClassIds,
          include_inactive: deleteIncludeInactive,
        });
        setSelectedStudentIds(new Set());
        const scopeLabel =
          deleteAllScope === 'FILTERED_CLASS' && classFilter
            ? `from ${classMergeModel.getDisplayName(classFilter, classById.get(classFilter)?.class_name || 'selected class')}`
            : 'from your college roster';
        const skipNote =
          res.skipped_with_results_count > 0
            ? ` ${res.skipped_with_results_count} student(s) with saved exam marks were skipped to protect results${
                res.skipped_roll_nos.length > 0 ? ` (e.g. ${res.skipped_roll_nos.slice(0, 6).join(', ')})` : ''
              }.`
            : '';
        setFeedback(`Deleted ${res.deleted_count} student(s) ${scopeLabel}.${skipNote}`);
      }
      setDeleteDialog(null);
      setDeleteConfirmText('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete student record(s).');
      setDeleteDialog(null);
    } finally {
      setDeleting(false);
    }
  }

  function resolveSubjectTokens(
    rawSubjects: string,
    preferredYear?: AcademicYearLevel | null
  ): { ids: string[]; unmatched: string[] } {
    if (!rawSubjects.trim()) return { ids: [], unmatched: [] };
    const tokens = rawSubjects
      .split(/[,;|/&]+/)
      .map((t) => t.replace(/\u00a0/g, ' ').trim())
      .filter(Boolean);
    const ids: string[] = [];
    const unmatched: string[] = [];
    for (const token of tokens) {
      const lower = token.toLowerCase();
      const compactKey = subjectLookupMaps.toCompact(lower);
      const matchedId =
        (preferredYear ? subjectLookupMaps.exactByYear[preferredYear].get(lower) : undefined) ||
        (preferredYear ? subjectLookupMaps.compactByYear[preferredYear].get(compactKey) : undefined) ||
        subjectLookupMaps.exact.get(lower) ||
        subjectLookupMaps.compact.get(compactKey);
      if (matchedId) {
        if (!ids.includes(matchedId)) ids.push(matchedId);
      } else if (!unmatched.includes(token)) {
        unmatched.push(token);
      }
    }
    return { ids, unmatched };
  }

  function mapRawRowsToPreview(rawJson: Record<string, unknown>[]): PreviewImportRow[] {
    const pick = (row: Record<string, unknown>, aliases: string[]): string => {
      const normalized = new Map<string, string>();
      for (const [k, v] of Object.entries(row)) {
        const cleanKey = k.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
        if (cleanKey && !normalized.has(cleanKey)) {
          normalized.set(cleanKey, String(v ?? '').replace(/\u00a0/g, ' ').trim());
        }
      }
      for (const alias of aliases) {
        const val = normalized.get(alias);
        if (val !== undefined && val !== '') return val;
      }
      return '';
    };

    const currentYear = String(new Date().getFullYear());
    const mapped: PreviewImportRow[] = [];

    for (let i = 0; i < rawJson.length; i++) {
      const r = rawJson[i];
      const rollNo = pick(r, ['rollno', 'rollnumber', 'roll', 'rno']);
      const regNo = pick(r, ['registrationno', 'regno', 'boardregno', 'regnumber']);
      const studentName = pick(r, ['studentname', 'name', 'fullname', 'nameofstudent']);
      const fatherName = pick(r, ['fathername', 'guardianname', 'father', 'fathersname']);
      const rawYear = pick(r, ['year', 'part', 'yearlevel', 'academicpart', 'studyyear']);
      const rawClassCode = pick(r, ['classcode', 'classname', 'class', 'classid', 'program', 'discipline']);
      const sectionName = pick(r, ['sectionname', 'section', 'group', 'shift']);
      const rawSubjects = pick(r, [
        'optionalsubjects',
        'optionalsubject',
        'electivesubjects',
        'electivesubject',
        'electives',
        'elective',
        'optional',
        'enrolledsubjects',
        'enrolledsubject',
        'subjects',
        'subject',
        'subjectcodes',
        'subjectcode',
      ]);
      const admissionYear = pick(r, ['admissionyear', 'session']) || currentYear;

      // Skip blank formatted rows that contain no student identity or class information.
      if (!rollNo && !regNo && !studentName && !fatherName && !rawClassCode && !rawYear) {
        continue;
      }

      const preferredPartYear = parsePreferredYear(importPartLevel);
      const parsedYear =
        preferredPartYear ||
        parseYearLevelFromText(rawYear) ||
        parseYearLevelFromText(rawClassCode);

      let resolvedClassId = resolveClassId(rawClassCode || rawYear);
      const effectiveYearForSubjects: AcademicYearLevel | null =
        parsedYear ||
        (resolvedClassId && classById.has(resolvedClassId)
          ? classById.get(resolvedClassId)!.year_level === 2
            ? 2
            : 1
          : null);

      const resolvedSubjects = resolveSubjectTokens(rawSubjects, effectiveYearForSubjects);
      if (!resolvedClassId && parsedYear) {
        resolvedClassId = autoPickClassId(parsedYear, resolvedSubjects.ids, sectionName);
      }

      const finalYear: AcademicYearLevel =
        parsedYear ||
        (resolvedClassId && classById.get(resolvedClassId)?.year_level === 2 ? 2 : 1);
      const compIds = getCompulsorySubjectIds(finalYear);
      const hadEmptySubjects = !rawSubjects.trim();
      const merged = mergeStudentImportSubjects(
        resolvedSubjects.ids,
        compIds,
        autoIncludeCompulsory,
        hadEmptySubjects,
        resolvedClassId
      );

      mapped.push({
        row_index: mapped.length + 1,
        roll_no: rollNo,
        registration_no: regNo,
        student_name: studentName,
        father_name: fatherName,
        class_id: resolvedClassId,
        raw_class_code: rawClassCode || rawYear,
        raw_year: rawYear,
        raw_subjects: rawSubjects,
        year_level: finalYear,
        section_name: sectionName,
        optional_subject_ids: resolvedSubjects.ids,
        compulsory_subject_ids: compIds,
        enrolled_subject_ids: merged.ids,
        unmatched_subjects: resolvedSubjects.unmatched,
        admission_year: admissionYear,
        had_empty_subjects: hadEmptySubjects,
        subjects_auto_filled: merged.autoFilled,
      });
    }

    return mapped;
  }

  function applyWorkbookSheet(workbook: ParsedSpreadsheetWorkbook, sheetName: string) {
    setSelectedSheetName(sheetName);
    setPreviewStatusFilter('ALL');
    setPreviewPage(1);
    setBulkMapSelections({});
    const rows =
      sheetName === ALL_SHEETS_VALUE
        ? workbook.sheets
            .filter((s) => s.rows.length > 0 && s.headerMatchScore >= 2)
            .flatMap((s) => s.rows)
        : workbook.sheets.find((s) => s.name === sheetName)?.rows || [];
    const mapped = mapRawRowsToPreview(rows);
    if (mapped.length === 0) {
      setPreviewRows(null);
      setError(
        `Sheet "${sheetName === ALL_SHEETS_VALUE ? 'All Sheets' : sheetName}" has no recognizable student rows.`
      );
      return;
    }
    setError(null);
    setPreviewRows(mapped);
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setFeedback(null);
    setParsingFile(true);
    setImportFileName(file.name);
    setImportProgress(null);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = await parseSpreadsheetWorkbook(buffer);
      const nonEmpty = workbook.sheets.filter((s) => s.rows.length > 0);
      if (nonEmpty.length === 0) {
        setParsedWorkbook(null);
        setPreviewRows(null);
        setError('Uploaded file contains no data rows. Please check the Excel/CSV sheet and try again.');
        return;
      }
      setParsedWorkbook(workbook);
      const initialSheet = workbook.defaultSheetName || nonEmpty[0].name;
      applyWorkbookSheet(workbook, initialSheet);
    } catch (err) {
      setParsedWorkbook(null);
      setPreviewRows(null);
      setError(err instanceof Error ? err.message : 'Could not parse uploaded Excel/CSV file.');
    } finally {
      setParsingFile(false);
    }
  }

  function updatePreviewRow(index: number, patch: Partial<PreviewImportRow>) {
    setPreviewRows((prev) => {
      if (!prev) return prev;
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }

  function applyBulkClassMapping(rawCode: string, targetClassId: string) {
    if (!targetClassId) return;
    setPreviewRows((prev) => {
      if (!prev) return prev;
      const target = rawCode.trim().toLowerCase();
      return prev.map((r) => {
        if ((!r.class_id || !classById.has(r.class_id)) && r.raw_class_code.trim().toLowerCase() === target) {
          if (r.had_empty_subjects) {
            const auto = getAutoFilledSubjects(targetClassId, autoFillSchemeSubjects);
            return {
              ...r,
              class_id: targetClassId,
              enrolled_subject_ids: auto.ids,
              subjects_auto_filled: auto.filled,
            };
          }
          return { ...r, class_id: targetClassId };
        }
        return r;
      });
    });
  }

  function removePreviewRow(index: number) {
    setPreviewRows((prev) => (prev ? prev.filter((_, i) => i !== index) : null));
  }

  function discardImportPreview() {
    setPreviewRows(null);
    setParsedWorkbook(null);
    setSelectedSheetName('');
    setImportFileName('');
    setImportProgress(null);
    setPreviewStatusFilter('ALL');
    setPreviewPage(1);
    setBulkMapSelections({});
  }

  async function handleConfirmImport() {
    if (!previewRows || previewRows.length === 0) return;

    const importableItems = validatedPreview.filter(
      (v) => v.status === 'VALID' || v.status === 'UPDATE'
    );
    const skippedCount = validatedPreview.length - importableItems.length;

    if (importableItems.length === 0) {
      setError(
        'No valid student rows are ready to import. Fix flagged rows or switch duplicate handling to "Update Existing Student Records".'
      );
      return;
    }

    const batches: Array<typeof importableItems> = [];
    for (let i = 0; i < importableItems.length; i += IMPORT_BATCH_SIZE) {
      batches.push(importableItems.slice(i, i + IMPORT_BATCH_SIZE));
    }

    setImporting(true);
    setError(null);
    setFeedback(null);
    const baseFileName = importFileName || 'student_upload.xlsx';

    let totalInserted = 0;
    let totalUpdated = 0;
    let totalServerFailed = 0;
    let processedCount = 0;
    const succeededRows = new Set<PreviewImportRow>();
    let firstServerError = '';

    setImportProgress({
      done: 0,
      total: importableItems.length,
      batchIndex: 1,
      batchCount: batches.length,
      inserted: 0,
      updated: 0,
    });

    try {
      for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        const cleanRows: StudentImportRowInput[] = batch.map((item) => ({
          row_index: item.row.row_index,
          roll_no: item.row.roll_no.trim(),
          registration_no: item.row.registration_no.trim(),
          student_name: item.row.student_name.trim(),
          father_name: item.row.father_name.trim(),
          class_id: item.row.class_id,
          section_name: item.row.section_name.trim(),
          enrolled_subject_ids: item.row.enrolled_subject_ids,
          admission_year: item.row.admission_year.trim(),
        }));

        setImportProgress({
          done: processedCount,
          total: importableItems.length,
          batchIndex: b + 1,
          batchCount: batches.length,
          inserted: totalInserted,
          updated: totalUpdated,
        });

        const log = await apiClient.importCollegeStudents({
          file_name: batches.length > 1 ? `${baseFileName} (part ${b + 1}/${batches.length})` : baseFileName,
          duplicate_mode: duplicateMode,
          rows: cleanRows,
        });

        totalInserted += Number(log.inserted_rows || 0);
        totalUpdated += Number(log.updated_rows || 0);
        totalServerFailed += Number(log.failed_rows || 0);
        processedCount += batch.length;
        for (const item of batch) succeededRows.add(item.row);

        if (!firstServerError && log.error_report_json) {
          try {
            const parsedErrs = JSON.parse(log.error_report_json) as Array<{ roll_no?: string; reason?: string }>;
            if (Array.isArray(parsedErrs) && parsedErrs[0]?.reason) {
              firstServerError = parsedErrs[0].roll_no
                ? `Roll ${parsedErrs[0].roll_no}: ${parsedErrs[0].reason}`
                : parsedErrs[0].reason;
            }
          } catch {
            // Ignore malformed error report JSON
          }
        }

        setImportProgress({
          done: processedCount,
          total: importableItems.length,
          batchIndex: b + 1,
          batchCount: batches.length,
          inserted: totalInserted,
          updated: totalUpdated,
        });
      }

      discardImportPreview();
      const totalSkippedFailed = skippedCount + totalServerFailed;
      const errNote = firstServerError ? ` First issue: ${firstServerError}` : '';
      setFeedback(
        `Import finished (${baseFileName}): ${totalInserted} inserted, ${totalUpdated} updated, ${totalSkippedFailed} skipped/failed.${errNote}`
      );
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Student import failed.';
      if (succeededRows.size > 0) {
        setPreviewRows((prev) => (prev ? prev.filter((r) => !succeededRows.has(r)) : null));
        setPreviewPage(1);
        setError(
          `Saved ${totalInserted} inserted and ${totalUpdated} updated before a batch failed (${msg}). Remaining un-uploaded rows are still in the preview — click Confirm Import to resume.`
        );
        await loadAll();
      } else {
        setError(msg);
      }
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  }

  async function handleExportRollSlips() {
    const activeBatch = filteredStudents.filter((s) => s.is_active);
    if (activeBatch.length === 0) {
      setError('No active students match the current class filter for Roll Number Slips.');
      return;
    }
    setExportingSlips(true);
    setError(null);
    setSlipPdfDownload(null);
    try {
      const selectedExam = exams.find((ex) => ex.exam_id === selectedSlipExamId) || exams[0] || null;
      const activeCatalogSubjects = subjects.filter((s) => s.is_active);

      const slipStudents = activeBatch.map((st) => {
        const examSubjectsForClass = selectedExam
          ? selectedExam.subjects.filter((es) => es.is_enabled && es.class_id === st.class_id)
          : [];

        const resolvedSubjects =
          st.enrolled_subject_ids.length > 0
            ? st.enrolled_subject_ids
                .map((sid) => {
                  const sub = subjectById.get(sid);
                  const exSub = examSubjectsForClass.find((es) => es.subject_id === sid);
                  if (!sub && !exSub) return null;
                  return {
                    subject_code: exSub?.subject_code || sub?.subject_code || '',
                    subject_name: exSub?.subject_name || sub?.subject_name || sid,
                    max_marks: exSub?.max_marks ?? sub?.default_max_marks ?? 100,
                    pass_marks: exSub?.pass_marks ?? sub?.default_pass_marks ?? 33,
                  };
                })
                .filter((x): x is NonNullable<typeof x> => Boolean(x))
            : examSubjectsForClass.length > 0
              ? examSubjectsForClass.map((es) => {
                  const sub = subjectById.get(es.subject_id);
                  return {
                    subject_code: es.subject_code || sub?.subject_code || '',
                    subject_name: es.subject_name || sub?.subject_name || es.subject_id,
                    max_marks: es.max_marks,
                    pass_marks: es.pass_marks,
                  };
                })
              : activeCatalogSubjects.map((sub) => ({
                  subject_code: sub.subject_code,
                  subject_name: sub.subject_name,
                  max_marks: sub.default_max_marks,
                  pass_marks: sub.default_pass_marks,
                }));

        return {
          roll_no: st.roll_no,
          registration_no: st.registration_no,
          student_name: st.student_name,
          father_name: st.father_name,
          class_name: formatClassNameForPdf(
            classMergeModel,
            classMergePrefs,
            st.class_id,
            st.class_name || classById.get(st.class_id)?.class_name || 'Class'
          ),
          year_level: st.year_level,
          section_name: st.section_name,
          subjects: resolvedSubjects,
        };
      });

      const classLabel = classFilter
        ? classMergePrefs.enabled && classMergePrefs.applyToPdfs
          ? classMergeModel.getDisplayName(
              classFilter,
              classById.get(classFilter)?.class_name || classById.get(classFilter)?.class_code || 'Class'
            )
          : classById.get(classFilter)?.class_code || classById.get(classFilter)?.class_name || 'Class'
        : 'All_Classes';

      const pdfResult = await exportRollNumberSlipsPdf({
        collegeName: currentUser.college_name || 'College Scope',
        examTitle: selectedExam?.exam_title || 'College Examination',
        examCode: selectedExam?.exam_code,
        academicSession: selectedExam?.academic_session,
        startDate: selectedExam?.start_date,
        endDate: selectedExam?.end_date,
        students: slipStudents,
        batchLabel: `${classLabel}_${selectedExam?.exam_code || 'Slips'}`,
      });
      if (pdfResult) {
        setSlipPdfDownload(pdfResult);
      }
      setFeedback(`Generated Roll Number Slips PDF for ${slipStudents.length} active student(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Roll Number Slips PDF.');
    } finally {
      setExportingSlips(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">College Student Roster &amp; Bulk Import</h2>
            <p className="mt-1 text-sm text-slate-600">
              Enroll students manually or via Excel using just 6 fields: Roll No., Name, Father Name, Year, Section, and Optional Subjects. Compulsory subjects are included automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void downloadStudentImportTemplateExcel()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#15803D]" />
              6-Field Template
            </button>
            <select
              aria-label="Part level for bulk upload"
              disabled={parsingFile || importing}
              value={importPartLevel}
              onChange={(e) => handleImportPartChange(e.target.value as 'AUTO' | '1' | '2')}
              className="min-h-[40px] px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
            >
              <option value="AUTO">Part: Auto-detect</option>
              <option value="1">Part-I (1st Year)</option>
              <option value="2">Part-II (2nd Year)</option>
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
              onChange={(e) => void handleFileUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={parsingFile || importing}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
            >
              <Upload className="h-4 w-4" />
              {parsingFile ? 'Reading File...' : 'Upload Excel/CSV'}
            </button>
            <button
              type="button"
              onClick={() =>
                void exportCollegeStudentsExcel(filteredStudents, currentUser.college_name || 'College', subjects)
              }
              disabled={filteredStudents.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Export Roster
            </button>
            <button
              type="button"
              onClick={() => setHallKitOpen(true)}
              disabled={filteredStudents.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Building2 className="h-4 w-4" />
              Exam Hall Kit
            </button>
            <button
              type="button"
              onClick={() => setPromoteModalOpen(true)}
              disabled={classes.length === 0 || students.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <ArrowRightCircle className="h-4 w-4 text-[#0F294A]" />
              Promote Class
            </button>
            <button
              type="button"
              onClick={openDeleteAllModal}
              disabled={students.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="h-4 w-4" />
              Delete All
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Add Student
            </button>
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}
      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          {slipPdfDownload ? (
            <a
              href={slipPdfDownload.url}
              download={slipPdfDownload.filename}
              className="text-xs font-semibold text-[#0F294A] underline hover:text-[#15803D]"
            >
              Tap here if download didn&apos;t start
            </a>
          ) : null}
        </div>
      ) : null}

      {/* Pre-Import Validation & Correction Workspace */}
      {previewRows ? (
        <section className="bg-white border border-slate-300 rounded-xl p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Pre-Import Validation Preview · <span className="font-mono text-sm">{importFileName}</span>
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Large files are uploaded automatically in safe batches of {IMPORT_BATCH_SIZE} rows. Only valid/update rows are sent; invalid or skipped duplicates stay excluded.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {parsedWorkbook && parsedWorkbook.sheets.filter((s) => s.rows.length > 0).length > 1 ? (
                <select
                  aria-label="Select worksheet to import"
                  disabled={importing}
                  value={selectedSheetName}
                  onChange={(e) => applyWorkbookSheet(parsedWorkbook, e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium"
                >
                  {parsedWorkbook.sheets.filter((s) => s.rows.length > 0 && s.headerMatchScore >= 2).length > 1 ? (
                    <option value={ALL_SHEETS_VALUE}>
                      All Matching Sheets (
                      {parsedWorkbook.sheets
                        .filter((s) => s.rows.length > 0 && s.headerMatchScore >= 2)
                        .reduce((acc, s) => acc + s.rows.length, 0)}{' '}
                      rows)
                    </option>
                  ) : null}
                  {parsedWorkbook.sheets
                    .filter((s) => s.rows.length > 0)
                    .map((s) => (
                      <option key={s.name} value={s.name}>
                        Sheet: {s.name} ({s.rows.length} rows)
                      </option>
                    ))}
                </select>
              ) : null}
              <select
                aria-label="Target class part for import"
                disabled={importing}
                value={importPartLevel}
                onChange={(e) => handleImportPartChange(e.target.value as 'AUTO' | '1' | '2')}
                className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-semibold text-[#0F294A]"
              >
                <option value="AUTO">Part: Auto-detect</option>
                <option value="1">Part-I (1st Year)</option>
                <option value="2">Part-II (2nd Year)</option>
              </select>
              <select
                disabled={importing}
                value={duplicateMode}
                onChange={(e) => setDuplicateMode(e.target.value as 'SKIP' | 'UPDATE')}
                className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium"
              >
                <option value="SKIP">Skip Existing Roll Numbers</option>
                <option value="UPDATE">Update Existing Student Records</option>
              </select>
              <button
                type="button"
                disabled={importing}
                onClick={discardImportPreview}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Discard Upload
              </button>
              <button
                type="button"
                disabled={importing || previewCounts.ready === 0}
                onClick={() => void handleConfirmImport()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {importing && importProgress
                  ? `Uploading ${importProgress.done}/${importProgress.total}...`
                  : `Confirm Import (${previewCounts.ready} ready)`}
              </button>
            </div>
          </div>

          {importing && importProgress ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-emerald-900">
                <span>
                  Uploading batch {importProgress.batchIndex} of {importProgress.batchCount} ({importProgress.done} / {importProgress.total} students processed)
                </span>
                <span className="font-mono tabular-nums">
                  {importProgress.inserted} inserted · {importProgress.updated} updated
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-emerald-200/70 overflow-hidden">
                <div
                  className="h-full bg-[#15803D] transition-all duration-200"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          {unmatchedClassSummary.length > 0 ? (
            <div className="rounded-lg border border-red-200 bg-red-50/70 px-4 py-3 space-y-2">
              <p className="text-xs font-semibold text-red-900">
                Some Class Codes in your file did not match an existing class automatically. Map them below in one click:
              </p>
              <div className="flex flex-wrap gap-2">
                {unmatchedClassSummary.map((item) => (
                  <div
                    key={item.code}
                    className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-mono font-semibold text-red-800">{item.code}</span>
                    <span className="text-slate-500">({item.count} rows)</span>
                    <select
                      aria-label={`Map class code ${item.code}`}
                      value={bulkMapSelections[item.code] || ''}
                      onChange={(e) =>
                        setBulkMapSelections((p) => ({ ...p, [item.code]: e.target.value }))
                      }
                      className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                    >
                      <option value="">Choose class...</option>
                      {[...previewBaseClassOptions]
                        .sort((a, b) => {
                          if (importPartLevel === '1' || importPartLevel === '2') {
                            const targetYr = Number(importPartLevel);
                            const aMatch = a.year_level === targetYr ? 0 : 1;
                            const bMatch = b.year_level === targetYr ? 0 : 1;
                            if (aMatch !== bMatch) return aMatch - bMatch;
                          }
                          if (a.year_level !== b.year_level) return a.year_level - b.year_level;
                          return a.display_name.localeCompare(b.display_name);
                        })
                        .map((c) => (
                          <option key={c.canonical_key} value={c.class_id}>
                            {c.display_name} · Part-{c.year_level === 2 ? 'II' : 'I'} ({c.class_code})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!bulkMapSelections[item.code]}
                      onClick={() => applyBulkClassMapping(item.code, bulkMapSelections[item.code] || '')}
                      className="px-2 py-1 rounded bg-[#0F294A] text-white font-semibold disabled:opacity-40"
                    >
                      Apply
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {previewRows ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoIncludeCompulsory}
                    onChange={(e) => handleToggleAutoIncludeCompulsory(e.target.checked)}
                    className="h-4 w-4 accent-[#15803D]"
                  />
                  <span>
                    Auto-include compulsory subjects (Urdu, English, Islamiat / Pak Studies, THQ)
                  </span>
                </label>
                {previewRows.some((r) => r.had_empty_subjects) ? (
                  <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoFillSchemeSubjects}
                      onChange={(e) => handleToggleAutoFillScheme(e.target.checked)}
                      className="h-4 w-4 accent-[#15803D]"
                    />
                    <span>
                      Auto-fill blank subject rows from scheme
                    </span>
                  </label>
                ) : null}
              </div>
              <span className="font-mono text-[11px] text-[#15803D] font-semibold">
                {autoIncludeCompulsory
                  ? 'Compulsory auto-added'
                  : 'Optional only'}
              </span>
            </div>
          ) : null}

          {unmatchedSubjectSummary.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900">
              <span className="font-semibold">Note:</span> Unrecognized subject codes were skipped without blocking import:{' '}
              <span className="font-mono">
                {unmatchedSubjectSummary.map((u) => `${u.code} (${u.count})`).join(', ')}
              </span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2 text-xs font-mono">
              <button
                type="button"
                onClick={() => {
                  setPreviewStatusFilter('ALL');
                  setPreviewPage(1);
                }}
                className={`px-2.5 py-1 rounded border ${
                  previewStatusFilter === 'ALL'
                    ? 'border-[#0F294A] bg-[#0F294A] text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                All: {validatedPreview.length}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewStatusFilter('VALID');
                  setPreviewPage(1);
                }}
                className={`px-2.5 py-1 rounded border ${
                  previewStatusFilter === 'VALID'
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                Valid: {previewCounts.valid}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewStatusFilter('UPDATE');
                  setPreviewPage(1);
                }}
                className={`px-2.5 py-1 rounded border ${
                  previewStatusFilter === 'UPDATE'
                    ? 'border-sky-700 bg-sky-700 text-white'
                    : 'border-sky-200 bg-sky-50 text-sky-800'
                }`}
              >
                Will Update: {previewCounts.update}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewStatusFilter('DUPLICATE');
                  setPreviewPage(1);
                }}
                className={`px-2.5 py-1 rounded border ${
                  previewStatusFilter === 'DUPLICATE'
                    ? 'border-amber-700 bg-amber-700 text-white'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                Duplicates: {previewCounts.duplicate}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewStatusFilter('INVALID');
                  setPreviewPage(1);
                }}
                className={`px-2.5 py-1 rounded border ${
                  previewStatusFilter === 'INVALID'
                    ? 'border-red-700 bg-red-700 text-white'
                    : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                Invalid: {previewCounts.invalid}
              </button>
            </div>

            {totalPreviewPages > 1 ? (
              <div className="inline-flex items-center gap-2 text-xs text-slate-600">
                <button
                  type="button"
                  disabled={safePreviewPage <= 1}
                  onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="font-mono tabular-nums">
                  Page {safePreviewPage} / {totalPreviewPages}
                </span>
                <button
                  type="button"
                  disabled={safePreviewPage >= totalPreviewPages}
                  onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            ) : null}
          </div>

          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                <tr>
                  <th className="py-2 px-2">#</th>
                  <th className="py-2 px-2">Roll No.</th>
                  <th className="py-2 px-2">Name</th>
                  <th className="py-2 px-2">Father Name</th>
                  <th className="py-2 px-2">Year / Class</th>
                  <th className="py-2 px-2">Section</th>
                  <th className="py-2 px-2">Optional Subjects</th>
                  <th className="py-2 px-2">Validation Status</th>
                  <th className="py-2 px-2 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedPreview.map(({ row, originalIndex, status, reasons }) => {
                  const optLabels = row.optional_subject_ids
                    .map((id) => subjectById.get(id)?.subject_code || subjectById.get(id)?.subject_name || '')
                    .filter(Boolean);
                  const compCount = autoIncludeCompulsory
                    ? row.compulsory_subject_ids.filter((id) => row.enrolled_subject_ids.includes(id)).length
                    : 0;
                  return (
                  <tr key={`${row.row_index}-${originalIndex}`} className={status === 'INVALID' ? 'bg-red-50/40' : ''}>
                    <td className="py-2 px-2 font-mono text-slate-400">{row.row_index}</td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={row.roll_no}
                        onChange={(e) => updatePreviewRow(originalIndex, { roll_no: e.target.value })}
                        className="w-24 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={row.student_name}
                        onChange={(e) => updatePreviewRow(originalIndex, { student_name: e.target.value })}
                        className="w-36 px-2 py-1 border border-slate-300 rounded bg-white"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={row.father_name}
                        onChange={(e) => updatePreviewRow(originalIndex, { father_name: e.target.value })}
                        className="w-32 px-2 py-1 border border-slate-300 rounded bg-white"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <select
                        value={row.class_id}
                        onChange={(e) => {
                          const nextCid = e.target.value;
                          const nextYr: AcademicYearLevel =
                            classById.get(nextCid)?.year_level === 2 ? 2 : 1;
                          const nextSub = resolveSubjectTokens(row.raw_subjects, nextYr);
                          const nextComp = getCompulsorySubjectIds(nextYr);
                          const merged = mergeStudentImportSubjects(
                            nextSub.ids,
                            nextComp,
                            autoIncludeCompulsory,
                            Boolean(row.had_empty_subjects),
                            nextCid
                          );
                          updatePreviewRow(originalIndex, {
                            class_id: nextCid,
                            year_level: nextYr,
                            optional_subject_ids: nextSub.ids,
                            compulsory_subject_ids: nextComp,
                            unmatched_subjects: nextSub.unmatched,
                            enrolled_subject_ids: merged.ids,
                            subjects_auto_filled: merged.autoFilled,
                          });
                        }}
                        className="px-2 py-1 border border-slate-300 rounded bg-white max-w-[180px]"
                      >
                        <option value="">Select Class</option>
                        {previewBaseClassOptions.map((c) => {
                          const optionVal =
                            row.class_id && c.member_ids.includes(row.class_id)
                              ? row.class_id
                              : c.class_id;
                          return (
                            <option key={c.canonical_key} value={optionVal}>
                              Part-{c.year_level === 2 ? 'II' : 'I'} · {c.display_name}
                            </option>
                          );
                        })}
                        {row.class_id &&
                        classById.has(row.class_id) &&
                        !previewBaseClassOptions.some((c) => c.member_ids.includes(row.class_id)) ? (
                          <option value={row.class_id}>
                            Part-{classById.get(row.class_id)?.year_level === 2 ? 'II' : 'I'} ·{' '}
                            {classById.get(row.class_id)?.class_name}
                          </option>
                        ) : null}
                      </select>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={row.section_name}
                        onChange={(e) => updatePreviewRow(originalIndex, { section_name: e.target.value })}
                        className="w-16 px-2 py-1 border border-slate-300 rounded bg-white"
                      />
                    </td>
                    <td className="py-2 px-2 max-w-[200px]">
                      {optLabels.length > 0 ? (
                        <div className="space-y-0.5">
                          <p className="text-[11px] text-slate-800 font-mono truncate" title={optLabels.join(', ')}>
                            {optLabels.join(', ')}
                          </p>
                          {compCount > 0 ? (
                            <p className="text-[10px] text-[#15803D] font-medium">
                              + {compCount} compulsory
                            </p>
                          ) : null}
                        </div>
                      ) : row.subjects_auto_filled ? (
                        <span className="text-[11px] text-[#15803D] font-medium">
                          Scheme ({row.enrolled_subject_ids.length})
                        </span>
                      ) : compCount > 0 ? (
                        <span className="text-[11px] text-slate-500">
                          {compCount} compulsory only
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">None</span>
                      )}
                      {row.unmatched_subjects.length > 0 ? (
                        <p className="text-[10px] text-amber-700 truncate" title={row.unmatched_subjects.join(', ')}>
                          Skipped: {row.unmatched_subjects.join(', ')}
                        </p>
                      ) : null}
                    </td>
                    <td className="py-2 px-2">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border font-medium ${
                          status === 'VALID'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : status === 'UPDATE'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : status === 'DUPLICATE'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-red-50 text-red-800 border-red-200'
                        }`}
                      >
                        {reasons.length > 0 ? reasons.join(', ') : 'Ready'}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-right">
                      <button
                        type="button"
                        onClick={() => removePreviewRow(originalIndex)}
                        className="p-1 text-slate-400 hover:text-red-700"
                        aria-label="Remove row"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Roster Search & Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search roll number, student name, father name..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <select
              value={
                classFilter
                  ? classMergeModel.primaryClassIdByClassId.get(classFilter) || classFilter
                  : ''
              }
              onChange={(e) => setClassFilter(e.target.value)}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Classes</option>
              {filterDropdownClassOptions.map((c) => (
                <option key={c.class_id} value={c.class_id}>
                  {c.display_name} (Year {c.year_level})
                  {c.is_merged ? ` · ${c.merged_count} merged` : ''}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show Inactive
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono tabular-nums mr-1">{filteredStudents.length} student(s)</span>
            {exams.length > 0 ? (
              <select
                aria-label="Select examination for Roll Number Slips"
                value={selectedSlipExamId}
                onChange={(e) => setSelectedSlipExamId(e.target.value)}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs text-slate-700"
              >
                {exams.map((ex) => (
                  <option key={ex.exam_id} value={ex.exam_id}>
                    {ex.exam_title} ({ex.status})
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              disabled={exportingSlips || filteredStudents.filter((s) => s.is_active).length === 0}
              onClick={() => void handleExportRollSlips()}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              {exportingSlips ? 'Generating Slips...' : 'Roll No Slips PDF'}
            </button>
            {classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0 ? (
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 min-h-[34px]">
                <input
                  type="checkbox"
                  checked={Boolean(classMergePrefs.applyToPdfs)}
                  onChange={(e) => {
                    const next: CollegeClassMergePrefs = {
                      ...classMergePrefs,
                      applyToPdfs: e.target.checked,
                    };
                    saveCollegeClassMergePrefs(currentUser.college_id, next);
                    setClassMergePrefs(next);
                  }}
                  className="h-3.5 w-3.5 accent-[#15803D]"
                />
                Normalized PDF labels
              </label>
            ) : null}
            <button
              type="button"
              onClick={() => setShowImportHistory((v) => !v)}
              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
            >
              <History className="h-3.5 w-3.5" />
              Import Logs ({importLogs.length})
            </button>
          </div>
        </div>

        {selectedStudentIds.size > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/70 px-4 py-2.5 text-xs">
            <span className="font-semibold text-red-900">
              {selectedStudentIds.size} student(s) selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedStudentIds(new Set())}
                className="min-h-[32px] px-2.5 py-1 rounded border border-slate-300 bg-white font-medium text-slate-700 hover:bg-slate-50"
              >
                Clear Selection
              </button>
              <button
                type="button"
                onClick={() =>
                  setDeleteDialog({
                    kind: 'SELECTED',
                    studentIds: Array.from(selectedStudentIds),
                  })
                }
                className="min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded bg-red-700 font-semibold text-white hover:bg-red-800"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Selected ({selectedStudentIds.size})
              </button>
            </div>
          </div>
        ) : null}

        {showImportHistory && importLogs.length > 0 ? (
          <div className="border border-slate-200 rounded-lg p-4 bg-slate-50">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Recent Bulk Import Batches
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 pr-3">Batch</th>
                    <th className="py-1.5 px-3">File Name</th>
                    <th className="py-1.5 px-3 text-right">Rows</th>
                    <th className="py-1.5 px-3 text-right">Inserted</th>
                    <th className="py-1.5 px-3 text-right">Updated</th>
                    <th className="py-1.5 px-3 text-right">Skipped/Failed</th>
                    <th className="py-1.5 pl-3 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {importLogs.map((log) => (
                    <tr key={log.import_batch_id}>
                      <td className="py-1.5 pr-3 font-mono text-slate-600">{log.import_batch_id}</td>
                      <td className="py-1.5 px-3 font-medium text-slate-800">{log.file_name}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums">{log.total_rows}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-emerald-700">{log.inserted_rows}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-sky-700">{log.updated_rows}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-amber-700">{log.failed_rows}</td>
                      <td className="py-1.5 pl-3 text-right font-mono text-slate-500">
                        {new Date(log.created_at).toLocaleString('en-PK')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {loading ? (
          <p className="text-sm text-slate-500 py-4">Loading students...</p>
        ) : filteredStudents.length === 0 ? (
          <div className="border border-slate-200 rounded-lg p-6 text-center text-sm text-slate-600">
            No students match the selected criteria. Use &ldquo;Add Student&rdquo; or &ldquo;Upload Excel/CSV&rdquo; to populate your college roster.
          </div>
        ) : (
          <div
            ref={studentsTableScrollRef}
            className={`overflow-auto ${filteredStudents.length > 50 ? 'max-h-[620px]' : ''}`}
          >
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-white">
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 pr-3 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all visible students"
                      checked={allFilteredSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someFilteredSelected;
                      }}
                      onChange={toggleSelectAllFiltered}
                      className="h-4 w-4 rounded border-slate-300 accent-[#0F294A]"
                    />
                  </th>
                  <th className="py-3 pr-4">Roll No</th>
                  <th className="py-3 px-4">Student &amp; Father Name</th>
                  <th className="py-3 px-4">Class &amp; Section</th>
                  <th className="py-3 px-4">Enrolled Subjects</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <VirtualTableBody
                items={filteredStudents}
                scrollRef={studentsTableScrollRef}
                colSpan={7}
                estimateSize={66}
                virtualizeThreshold={50}
                className="divide-y divide-slate-100 text-sm"
                getRowKey={(s) => s.student_id}
                renderRow={(s) => (
                  <tr
                    key={s.student_id}
                    className={
                      selectedStudentIds.has(s.student_id)
                        ? 'bg-red-50/40'
                        : 'hover:bg-slate-50/70'
                    }
                  >
                    <td className="py-3 pr-3 w-8">
                      <input
                        type="checkbox"
                        aria-label={`Select student ${s.student_name}`}
                        checked={selectedStudentIds.has(s.student_id)}
                        onChange={() => toggleStudentSelection(s.student_id)}
                        className="h-4 w-4 rounded border-slate-300 accent-[#0F294A]"
                      />
                    </td>
                    <td className="py-3 pr-4 font-mono">
                      <p className="font-semibold text-slate-900">{s.roll_no}</p>
                      {s.registration_no ? (
                        <p className="text-xs text-slate-500">{s.registration_no}</p>
                      ) : null}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{s.student_name}</p>
                      <p className="text-xs text-slate-500">{s.father_name || '—'}</p>
                    </td>
                    <td className="py-3 px-4">
                      {(() => {
                        const displayClass = classMergeModel.getDisplayName(s.class_id, s.class_name);
                        return (
                          <p
                            className="text-slate-800"
                            title={
                              displayClass !== s.class_name
                                ? `Original record: ${s.class_name}`
                                : undefined
                            }
                          >
                            {displayClass}
                          </p>
                        );
                      })()}
                      <p className="text-xs text-slate-500">
                        {s.year_level === 2 ? 'Second Year' : 'First Year'}
                        {s.section_name ? ` · Sec ${s.section_name}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      {s.enrolled_subject_ids.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {s.enrolled_subject_ids.map((sid) => {
                            const sub = subjectById.get(sid);
                            return (
                              <span
                                key={sid}
                                className="px-1.5 py-0.5 text-[11px] bg-slate-100 border border-slate-200 rounded font-mono text-slate-700"
                              >
                                {sub ? sub.subject_code : sid}
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">All class subjects</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 text-xs font-medium border rounded ${
                          s.is_active
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {s.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 pl-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(s)}
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleStudentStatus(s)}
                          className="min-h-[34px] px-2.5 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {s.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteDialog({ kind: 'SINGLE', student: s })}
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50"
                          aria-label={`Delete student ${s.student_name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              />
            </table>
          </div>
        )}
      </section>

      {/* Add / Edit Student Modal */}
      {studentModalMode ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {studentModalMode === 'CREATE' ? 'Enroll Student' : 'Edit Student Profile'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Only 6 quick fields needed — compulsory subjects are included automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStudentModalMode(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStudent} className="mt-4 space-y-3.5">
              {/* Row 1: Roll No., Name, Father Name */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Roll No. *</label>
                  <input
                    type="text"
                    required
                    value={studentForm.roll_no}
                    onChange={(e) => setStudentForm((p) => ({ ...p, roll_no: e.target.value }))}
                    placeholder="e.g. 1001"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Student Name *</label>
                  <input
                    type="text"
                    required
                    value={studentForm.student_name}
                    onChange={(e) => setStudentForm((p) => ({ ...p, student_name: e.target.value }))}
                    placeholder="Full name"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Father Name</label>
                  <input
                    type="text"
                    value={studentForm.father_name}
                    onChange={(e) => setStudentForm((p) => ({ ...p, father_name: e.target.value }))}
                    placeholder="Father name"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Row 2: Year & Section */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Year *</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleStudentYearChange(1)}
                      className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                        studentYearLevel === 1
                          ? 'bg-[#0F294A] text-white border-[#0F294A]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Part-I (1st Year)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStudentYearChange(2)}
                      className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                        studentYearLevel === 2
                          ? 'bg-[#0F294A] text-white border-[#0F294A]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Part-II (2nd Year)
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Section</label>
                  <input
                    type="text"
                    list="controller-student-section-suggestions"
                    value={studentForm.section_name}
                    onChange={(e) => {
                      const nextSection = e.target.value;
                      setStudentForm((p) => {
                        const nextCid =
                          !manualClassOverride && studentModalMode === 'CREATE'
                            ? autoPickClassId(studentYearLevel, p.enrolled_subject_ids, nextSection)
                            : p.class_id;
                        return { ...p, section_name: nextSection, class_id: nextCid || p.class_id };
                      });
                    }}
                    placeholder="e.g. A, B, Pre-Med"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <datalist id="controller-student-section-suggestions">
                    {Array.from(
                      new Set(
                        students
                          .filter((st) => (st.year_level === 2 ? 2 : 1) === studentYearLevel)
                          .map((st) => String(st.section_name || '').trim())
                          .filter(Boolean)
                      )
                    )
                      .sort()
                      .map((sec) => (
                        <option key={sec} value={sec} />
                      ))}
                  </datalist>
                </div>
              </div>

              {/* Row 3: Optional Subjects only */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Optional Subjects{' '}
                    <span className="font-mono text-[11px] text-slate-500">
                      (
                      {
                        studentModalSubjects.optional.filter((s) =>
                          studentForm.enrolled_subject_ids.includes(s.subject_id)
                        ).length
                      }{' '}
                      selected)
                    </span>
                  </label>
                  {studentModalSubjects.optional.some((s) =>
                    studentForm.enrolled_subject_ids.includes(s.subject_id)
                  ) ? (
                    <button
                      type="button"
                      onClick={() => {
                        const compIds = studentModalSubjects.compulsory.map((s) => s.subject_id);
                        setStudentForm((p) => ({
                          ...p,
                          enrolled_subject_ids: p.enrolled_subject_ids.filter((id) =>
                            compIds.includes(id)
                          ),
                        }));
                      }}
                      className="text-[11px] font-medium text-slate-500 hover:text-red-700 hover:underline"
                    >
                      Clear optional
                    </button>
                  ) : null}
                </div>

                {studentModalSubjects.compulsory.length > 0 ? (
                  <p className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-[11px] text-emerald-900">
                    <span className="font-semibold">Compulsory auto-included:</span>{' '}
                    {studentModalSubjects.compulsory.map((s) => s.subject_name).join(', ')}
                  </p>
                ) : null}

                {studentModalSubjects.optional.length > 8 ? (
                  <input
                    type="text"
                    value={optionalSubjectSearch}
                    onChange={(e) => setOptionalSubjectSearch(e.target.value)}
                    placeholder="Filter optional subjects (e.g. Biology, Statistics, Computer)..."
                    className="w-full mb-2 px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50/60"
                  />
                ) : null}

                <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {filteredModalOptionalSubjects.length === 0 ? (
                    <p className="col-span-2 text-xs text-slate-500 py-2 text-center">
                      No matching optional subjects found for Part-{studentYearLevel === 2 ? 'II' : 'I'}.
                    </p>
                  ) : (
                    filteredModalOptionalSubjects.map((sub) => {
                      const checked = studentForm.enrolled_subject_ids.includes(sub.subject_id);
                      return (
                        <label
                          key={sub.subject_id}
                          className={`inline-flex items-center gap-2 px-2 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'bg-[#0F294A]/5 text-[#0F294A] font-medium'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const nextIds = e.target.checked
                                ? Array.from(new Set([...studentForm.enrolled_subject_ids, sub.subject_id]))
                                : studentForm.enrolled_subject_ids.filter((id) => id !== sub.subject_id);
                              setStudentForm((p) => {
                                const nextCid =
                                  !manualClassOverride && studentModalMode === 'CREATE'
                                    ? autoPickClassId(studentYearLevel, nextIds, p.section_name)
                                    : p.class_id;
                                return {
                                  ...p,
                                  enrolled_subject_ids: nextIds,
                                  class_id: nextCid || p.class_id,
                                };
                              });
                            }}
                            className="rounded border-slate-300 accent-[#0F294A]"
                          />
                          <span className="truncate">
                            {sub.subject_name}{' '}
                            <span className="font-mono text-[10px] text-slate-400">
                              {sub.subject_code}
                            </span>
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Collapsed More Options (Class mapping, Reg. No., Compulsory overrides) */}
              <div className="pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setShowStudentMoreOptions((v) => !v)}
                    className="font-medium text-slate-500 hover:text-[#0F294A] underline underline-offset-2"
                  >
                    {showStudentMoreOptions
                      ? 'Hide extra options'
                      : 'More options (Class, Reg. No., Compulsory)'}
                  </button>
                  {studentForm.class_id && classById.has(studentForm.class_id) ? (
                    <span className="text-slate-500">
                      Class:{' '}
                      <span className="font-medium text-slate-700">
                        {classMergeModel.getDisplayName(
                          studentForm.class_id,
                          classById.get(studentForm.class_id)?.class_name || ''
                        )}
                      </span>
                    </span>
                  ) : null}
                </div>

                {showStudentMoreOptions ? (
                  <div className="mt-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Assigned Class
                        </label>
                        <select
                          value={studentForm.class_id}
                          onChange={(e) => {
                            const nextClassId = e.target.value;
                            const nextCls = classById.get(nextClassId);
                            setManualClassOverride(true);
                            if (nextCls) {
                              setStudentYearLevel(nextCls.year_level === 2 ? 2 : 1);
                            }
                            setStudentForm((p) => ({ ...p, class_id: nextClassId }));
                          }}
                          className="w-full min-h-[38px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">Auto-assign from Year &amp; Subjects</option>
                          {selectableStudentClassOptions.map((c) => {
                            const optionVal =
                              studentModalMode === 'EDIT' &&
                              editingStudent &&
                              c.member_ids.includes(editingStudent.class_id)
                                ? editingStudent.class_id
                                : c.class_id;
                            return (
                              <option key={c.canonical_key} value={optionVal}>
                                {c.display_name} (Part-{c.year_level === 2 ? 'II' : 'I'})
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Registration No.
                        </label>
                        <input
                          type="text"
                          value={studentForm.registration_no}
                          onChange={(e) =>
                            setStudentForm((p) => ({ ...p, registration_no: e.target.value }))
                          }
                          placeholder="Optional"
                          className="w-full min-h-[38px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono bg-white"
                        />
                      </div>
                    </div>

                    {studentModalSubjects.compulsory.length > 0 ? (
                      <div>
                        <p className="text-[11px] font-medium text-slate-600 mb-1.5">
                          Compulsory Subjects (override only if needed, e.g. non-Muslim Ethics):
                        </p>
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                          {studentModalSubjects.compulsory.map((sub) => {
                            const checked = studentForm.enrolled_subject_ids.includes(sub.subject_id);
                            return (
                              <label
                                key={sub.subject_id}
                                className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? Array.from(new Set([...studentForm.enrolled_subject_ids, sub.subject_id]))
                                      : studentForm.enrolled_subject_ids.filter((id) => id !== sub.subject_id);
                                    setStudentForm((p) => ({ ...p, enrolled_subject_ids: next }));
                                  }}
                                  className="rounded border-slate-300 accent-[#15803D]"
                                />
                                <span>{sub.subject_name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="pt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setStudentModalMode(null)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                {studentModalMode === 'CREATE' ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveStudentRecord(true)}
                    className="min-h-[40px] px-4 py-2 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save & Add Next'}
                  </button>
                ) : null}
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
                >
                  {saving ? 'Saving...' : studentModalMode === 'CREATE' ? 'Add Student' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <PromoteClassModal
        open={promoteModalOpen}
        onClose={() => setPromoteModalOpen(false)}
        classes={classes}
        students={students}
        initialClassId={classFilter}
        onCompleted={(summary) => {
          setError(null);
          setFeedback(summary);
          void loadAll();
        }}
      />

      <ExamHallKitModal
        open={hallKitOpen}
        onClose={() => setHallKitOpen(false)}
        collegeName={currentUser.college_name || 'College Scope'}
        students={filteredStudents}
        examinations={exams}
        defaultExamId={selectedSlipExamId}
        classById={pdfClassNameById}
      />

      {/* Delete Student Confirmation Modal */}
      {deleteDialog ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-red-800">
                  {deleteDialog.kind === 'SINGLE'
                    ? 'Delete Student Record'
                    : deleteDialog.kind === 'SELECTED'
                      ? `Delete ${deleteDialog.studentIds.length} Selected Student(s)`
                      : 'Delete All Students'}
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Students who already have saved exam marks are automatically protected and skipped.
                </p>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteDialog(null)}
                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deleteDialog.kind === 'SINGLE' ? (
              <p className="text-sm text-slate-700">
                Permanently delete{' '}
                <span className="font-semibold">{deleteDialog.student.student_name}</span>{' '}
                (Roll <span className="font-mono">{deleteDialog.student.roll_no}</span>)? This action cannot be undone.
              </p>
            ) : deleteDialog.kind === 'SELECTED' ? (
              <p className="text-sm text-slate-700">
                Permanently delete <span className="font-semibold">{deleteDialog.studentIds.length}</span> selected student(s) from your college roster? Any exam registrations without saved marks for those students will also be removed.
              </p>
            ) : (
              <div className="space-y-3 text-sm text-slate-700">
                {classFilter ? (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="deleteAllScope"
                        checked={deleteAllScope === 'FILTERED_CLASS'}
                        onChange={() => setDeleteAllScope('FILTERED_CLASS')}
                        className="accent-red-700"
                      />
                      <span>
                        Only filtered class:{' '}
                        <span className="font-semibold">
                          {classMergeModel.getDisplayName(
                            classFilter,
                            classById.get(classFilter)?.class_name || 'Selected Class'
                          )}
                        </span>{' '}
                        ({filteredStudents.length} visible)
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="deleteAllScope"
                        checked={deleteAllScope === 'ENTIRE_COLLEGE'}
                        onChange={() => setDeleteAllScope('ENTIRE_COLLEGE')}
                        className="accent-red-700"
                      />
                      <span>
                        Entire college roster ({students.length} loaded)
                      </span>
                    </label>
                  </div>
                ) : (
                  <p>
                    This will permanently delete all students in your college roster ({students.length} currently loaded) that do not have saved exam marks.
                  </p>
                )}

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteIncludeInactive}
                    onChange={(e) => setDeleteIncludeInactive(e.target.checked)}
                    className="rounded border-slate-300 accent-red-700"
                  />
                  Also delete inactive students
                </label>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Type <span className="font-mono font-bold text-red-700">DELETE</span> to confirm
                  </label>
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="DELETE"
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm border border-red-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-red-200"
                  />
                </div>
              </div>
            )}

            <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteDialog(null)}
                className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  deleting ||
                  (deleteDialog.kind === 'ALL' && deleteConfirmText.trim().toUpperCase() !== 'DELETE')
                }
                onClick={() => void handleConfirmDelete()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-red-700 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting
                  ? 'Deleting...'
                  : deleteDialog.kind === 'ALL'
                    ? 'Confirm Delete All'
                    : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
