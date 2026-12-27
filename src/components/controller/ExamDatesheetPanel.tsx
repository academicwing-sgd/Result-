import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  isUnknownActionError,
  readCachedAcademicScheme,
  resolveSchemeForClass,
} from '../../utils/academicScheme';
import {
  buildClassMergeModel,
  readCollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import {
  createEmptyDatesheetConfig,
  detectDatesheetConflicts,
  exportDatesheetExcel,
  exportDatesheetPdf,
  formatDateDisplay,
  formatDayOfWeek,
  formatTime12h,
  normalizeDatesheetConfig,
  readCachedDatesheetConfig,
  writeCachedDatesheetConfig,
  type ExamDatesheetConfig,
  type ExamDatesheetEntry,
  type ExamHallRecord,
  type ExamShiftRecord,
} from '../../utils/examDatesheet';
import type {
  AcademicSchemeState,
  ClassRecord,
  CollegeRecord,
  ExaminationRecord,
  AuthUser,
  StudentRecord,
  SubjectRecord,
} from '../../types/domain';

interface ExamDatesheetPanelProps {
  currentUser: AuthUser;
}

type DatesheetTab = 'schedule' | 'shifts' | 'halls';

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function ExamDatesheetPanel({ currentUser }: ExamDatesheetPanelProps) {
  const isDistrict =
    currentUser.role === 'SYSTEM_ADMIN' || currentUser.role === 'DISTRICT_FOCAL_PERSON';

  const [tab, setTab] = useState<DatesheetTab>('schedule');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [localOnlyNotice, setLocalOnlyNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [colleges, setColleges] = useState<CollegeRecord[]>([]);
  const [selectedCollegeId, setSelectedCollegeId] = useState<string>(
    currentUser.college_id || ''
  );
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [schemeState, setSchemeState] = useState<AcademicSchemeState | null>(() =>
    readCachedAcademicScheme()
  );

  const [config, setConfig] = useState<ExamDatesheetConfig>(() =>
    createEmptyDatesheetConfig()
  );
  const [dirty, setDirty] = useState(false);
  const [showConflictsDrawer, setShowConflictsDrawer] = useState(false);

  // Schedule filters
  const [yearFilter, setYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [shiftFilter, setShiftFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Paper Slot Modal
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [slotForm, setSlotForm] = useState<{
    date: string;
    shift_id: string;
    reporting_time: string;
    start_time: string;
    end_time: string;
    year_level: 1 | 2;
    class_id: string;
    subject_id: string;
    hall_ids: string[];
    expected_students: number;
    instructions: string;
  }>({
    date: new Date().toISOString().slice(0, 10),
    shift_id: 'SHIFT_MORNING',
    reporting_time: '08:30',
    start_time: '09:00',
    end_time: '12:00',
    year_level: 1,
    class_id: '',
    subject_id: '',
    hall_ids: [],
    expected_students: 0,
    instructions: '',
  });
  const [slotShowAllSubjects, setSlotShowAllSubjects] = useState(false);

  // Hall Modal
  const [hallModalOpen, setHallModalOpen] = useState(false);
  const [editingHallId, setEditingHallId] = useState<string | null>(null);
  const [hallForm, setHallForm] = useState({
    hall_name: '',
    building: 'Main Block',
    capacity: 50,
    invigilators_count: 2,
    notes: '',
  });

  // Shift Modal
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [editingShiftId, setEditingShiftId] = useState<string | null>(null);
  const [shiftForm, setShiftForm] = useState({
    name: '',
    code: '',
    reporting_time: '08:30',
    start_time: '09:00',
    end_time: '12:00',
  });

  const [pendingDeleteEntryId, setPendingDeleteEntryId] = useState<string | null>(null);
  const [pendingDeleteHallId, setPendingDeleteHallId] = useState<string | null>(null);

  const loadReferenceData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [examRows, classRows, subjectRows, collegeRows, schemeRes] = await Promise.all([
        apiClient.listExaminations().catch(() => [] as ExaminationRecord[]),
        apiClient.listClasses().catch(() => [] as ClassRecord[]),
        apiClient.listSubjects().catch(() => [] as SubjectRecord[]),
        isDistrict
          ? apiClient.listColleges().catch(() => [] as CollegeRecord[])
          : Promise.resolve([] as CollegeRecord[]),
        apiClient.getAcademicScheme().catch(() => readCachedAcademicScheme()),
      ]);

      setExams(examRows);
      setClasses(classRows);
      setSubjects(subjectRows);
      if (schemeRes) setSchemeState(schemeRes);

      let initialCollegeId = currentUser.college_id || '';
      if (isDistrict) {
        setColleges(collegeRows);
        if (!selectedCollegeId && collegeRows.length > 0) {
          initialCollegeId = collegeRows[0].college_id;
          setSelectedCollegeId(initialCollegeId);
        } else if (selectedCollegeId) {
          initialCollegeId = selectedCollegeId;
        }
      }

      setSelectedExamId((prev) => {
        if (prev && examRows.some((e) => e.exam_id === prev)) return prev;
        const active = examRows.find((e) => e.status === 'ACTIVE');
        return active?.exam_id || examRows[0]?.exam_id || '';
      });

      // Load datesheet config (graceful fallback to localStorage if live GAS lacks endpoint)
      try {
        const remote = await apiClient.getDatesheetConfig(initialCollegeId || undefined);
        const normalized = normalizeDatesheetConfig(remote);
        setConfig(normalized);
        writeCachedDatesheetConfig(normalized);
        setLocalOnlyNotice(false);
      } catch (err) {
        if (isUnknownActionError(err)) {
          setLocalOnlyNotice(true);
          setConfig(readCachedDatesheetConfig());
        } else {
          setConfig(readCachedDatesheetConfig());
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load datesheet reference data.');
    } finally {
      setLoading(false);
    }
  }, [currentUser.college_id, isDistrict, selectedCollegeId]);

  useEffect(() => {
    void loadReferenceData();
  }, [loadReferenceData]);

  // Reload students for accurate expected student counts when college changes
  useEffect(() => {
    const cid = selectedCollegeId || currentUser.college_id || '';
    if (!cid) return;
    apiClient
      .listCollegeStudents({ college_id: cid, include_inactive: false })
      .then((rows) => setStudents(rows))
      .catch(() => setStudents([]));
  }, [selectedCollegeId, currentUser.college_id]);

  // Reload college-scoped datesheet when district admin switches Sargodha college
  const handleSelectCollege = async (nextCollegeId: string) => {
    setSelectedCollegeId(nextCollegeId);
    setDirty(false);
    setError(null);
    setFeedback(null);
    try {
      const remote = await apiClient.getDatesheetConfig(nextCollegeId || undefined);
      const normalized = normalizeDatesheetConfig(remote);
      setConfig(normalized);
      setLocalOnlyNotice(false);
    } catch (err) {
      if (isUnknownActionError(err)) {
        setLocalOnlyNotice(true);
        setConfig(readCachedDatesheetConfig());
      } else {
        setConfig(readCachedDatesheetConfig());
      }
    }
  };

  const activeCollegeId = selectedCollegeId || currentUser.college_id || '';
  const activeCollegeObj = useMemo(
    () => colleges.find((c) => c.college_id === activeCollegeId) || null,
    [colleges, activeCollegeId]
  );
  const activeCollegeName =
    activeCollegeObj?.college_name ||
    currentUser.college_name ||
    activeCollegeId ||
    'Selected College';
  const activeExam = useMemo(
    () => exams.find((e) => e.exam_id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, readCollegeClassMergePrefs(activeCollegeId || null), new Map()),
    [classes, activeCollegeId]
  );
  const classById = useMemo(() => new Map(classes.map((c) => [c.class_id, c])), [classes]);
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.subject_id, s])), [subjects]);
  const shiftById = useMemo(() => new Map(config.shifts.map((s) => [s.shift_id, s])), [config.shifts]);

  const getClassLabel = useCallback(
    (classId: string) => {
      const cls = classById.get(classId);
      if (!cls) return classId;
      return classMergeModel.getDisplayName(classId, cls.class_name);
    },
    [classById, classMergeModel]
  );
  const getSubjectLabel = useCallback(
    (subjectId: string) => {
      const sub = subjectById.get(subjectId);
      if (!sub) return subjectId;
      return `${sub.subject_name} (${sub.subject_code})`;
    },
    [subjectById]
  );

  const collegeHalls = useMemo(
    () => config.halls.filter((h) => !activeCollegeId || h.college_id === activeCollegeId),
    [config.halls, activeCollegeId]
  );

  const examEntries = useMemo(
    () =>
      config.entries.filter(
        (e) =>
          (!activeCollegeId || e.college_id === activeCollegeId) &&
          (!selectedExamId || e.exam_id === selectedExamId)
      ),
    [config.entries, activeCollegeId, selectedExamId]
  );

  const conflicts = useMemo(
    () =>
      detectDatesheetConflicts(examEntries, collegeHalls, {
        classLabel: getClassLabel,
        subjectLabel: getSubjectLabel,
        shiftLabel: (id) => shiftById.get(id)?.name || id,
      }),
    [examEntries, collegeHalls, getClassLabel, getSubjectLabel, shiftById]
  );

  const conflictEntryIds = useMemo(() => {
    const errors = new Set<string>();
    const warnings = new Set<string>();
    for (const c of conflicts) {
      for (const eid of c.entry_ids) {
        if (c.severity === 'ERROR') errors.add(eid);
        else warnings.add(eid);
      }
    }
    return { errors, warnings };
  }, [conflicts]);

  const errorCount = conflicts.filter((c) => c.severity === 'ERROR').length;
  const warningCount = conflicts.filter((c) => c.severity === 'WARNING').length;

  const uniqueDates = useMemo(
    () => Array.from(new Set(examEntries.map((e) => e.date))).sort(),
    [examEntries]
  );
  const totalSeats = useMemo(
    () => collegeHalls.reduce((acc, h) => acc + h.capacity, 0),
    [collegeHalls]
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...examEntries]
      .filter((e) => {
        if (yearFilter !== 'ALL' && String(e.year_level) !== yearFilter) return false;
        if (classFilter !== 'ALL' && e.class_id !== classFilter) return false;
        if (shiftFilter !== 'ALL' && e.shift_id !== shiftFilter) return false;
        if (!q) return true;
        const hay = `${getClassLabel(e.class_id)} ${getSubjectLabel(e.subject_id)} ${e.date} ${e.instructions}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const dc = a.date.localeCompare(b.date);
        if (dc !== 0) return dc;
        const tc = a.start_time.localeCompare(b.start_time);
        if (tc !== 0) return tc;
        return getClassLabel(a.class_id).localeCompare(getClassLabel(b.class_id));
      });
  }, [examEntries, yearFilter, classFilter, shiftFilter, searchQuery, getClassLabel, getSubjectLabel]);

  const countEnrolledStudents = useCallback(
    (classId: string, subjectId: string) => {
      if (!classId || !subjectId) return 0;
      return students.filter((st) => {
        if (st.class_id !== classId) return false;
        if (!st.enrolled_subject_ids || st.enrolled_subject_ids.length === 0) return true;
        return st.enrolled_subject_ids.includes(subjectId);
      }).length;
    },
    [students]
  );

  const persistConfig = async (nextConfig: ExamDatesheetConfig, successMsg: string) => {
    setConfig(nextConfig);
    writeCachedDatesheetConfig(nextConfig);
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const saved = await apiClient.saveDatesheetConfig({
        college_id: activeCollegeId || undefined,
        shifts: nextConfig.shifts,
        halls: nextConfig.halls.filter((h) => !activeCollegeId || h.college_id === activeCollegeId),
        entries: nextConfig.entries.filter((e) => !activeCollegeId || e.college_id === activeCollegeId),
      });
      const normalized = normalizeDatesheetConfig({
        ...nextConfig,
        ...saved,
        // Keep other colleges' records untouched locally if district view
        halls: isDistrict && activeCollegeId
          ? [
              ...nextConfig.halls.filter((h) => h.college_id !== activeCollegeId),
              ...saved.halls,
            ]
          : saved.halls,
        entries: isDistrict && activeCollegeId
          ? [
              ...nextConfig.entries.filter((e) => e.college_id !== activeCollegeId),
              ...saved.entries,
            ]
          : saved.entries,
      });
      setConfig(normalized);
      writeCachedDatesheetConfig(normalized);
      setDirty(false);
      setLocalOnlyNotice(false);
      setFeedback(successMsg);
    } catch (err) {
      if (isUnknownActionError(err)) {
        setLocalOnlyNotice(true);
        setDirty(false);
        setFeedback(`${successMsg} (Saved locally on this browser — redeploy GAS/Worker for cross-device sync.)`);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save datesheet schedule.');
        setDirty(true);
      }
    } finally {
      setSaving(false);
    }
  };

  // --- Slot Modal Helpers ---
  const classesForSlotYear = useMemo(
    () => classes.filter((c) => Number(c.year_level) === slotForm.year_level),
    [classes, slotForm.year_level]
  );

  const subjectsForSlotClass = useMemo(() => {
    if (slotShowAllSubjects || !slotForm.class_id) return subjects;
    const cls = classById.get(slotForm.class_id);
    if (!cls) return subjects;
    const scheme = resolveSchemeForClass(schemeState, cls, subjects);
    if (!scheme || scheme.subjectIds.length === 0) return subjects;
    const allowed = new Set(scheme.subjectIds);
    const filtered = subjects.filter((s) => allowed.has(s.subject_id));
    return filtered.length > 0 ? filtered : subjects;
  }, [slotShowAllSubjects, slotForm.class_id, classById, schemeState, subjects]);

  const openAddSlot = () => {
    if (!selectedExamId) {
      setError('Select an examination first before scheduling papers.');
      return;
    }
    const defaultShift = config.shifts[0];
    const defaultCls = classes.find((c) => Number(c.year_level) === 1) || classes[0];
    const defaultSub = subjects[0];
    setEditingEntryId(null);
    setSlotShowAllSubjects(false);
    setSlotForm({
      date: activeExam?.start_date || new Date().toISOString().slice(0, 10),
      shift_id: defaultShift?.shift_id || 'SHIFT_MORNING',
      reporting_time: defaultShift?.reporting_time || '08:30',
      start_time: defaultShift?.start_time || '09:00',
      end_time: defaultShift?.end_time || '12:00',
      year_level: (defaultCls?.year_level === 2 ? 2 : 1) as 1 | 2,
      class_id: defaultCls?.class_id || '',
      subject_id: defaultSub?.subject_id || '',
      hall_ids: collegeHalls[0] ? [collegeHalls[0].hall_id] : [],
      expected_students:
        defaultCls && defaultSub ? countEnrolledStudents(defaultCls.class_id, defaultSub.subject_id) : 0,
      instructions: '',
    });
    setSlotModalOpen(true);
  };

  const openEditSlot = (entry: ExamDatesheetEntry) => {
    setEditingEntryId(entry.entry_id);
    setSlotShowAllSubjects(false);
    setSlotForm({
      date: entry.date,
      shift_id: entry.shift_id,
      reporting_time: entry.reporting_time,
      start_time: entry.start_time,
      end_time: entry.end_time,
      year_level: entry.year_level,
      class_id: entry.class_id,
      subject_id: entry.subject_id,
      hall_ids: [...entry.hall_ids],
      expected_students: entry.expected_students,
      instructions: entry.instructions,
    });
    setSlotModalOpen(true);
  };

  const handleSaveSlot = async (e: FormEvent) => {
    e.preventDefault();
    if (!slotForm.date || !slotForm.class_id || !slotForm.subject_id || !selectedExamId || !activeCollegeId) {
      setError('Date, class, and subject are required.');
      return;
    }
    const entry: ExamDatesheetEntry = {
      entry_id: editingEntryId || makeLocalId('PAPER'),
      exam_id: selectedExamId,
      college_id: activeCollegeId,
      date: slotForm.date,
      shift_id: slotForm.shift_id,
      reporting_time: slotForm.reporting_time,
      start_time: slotForm.start_time,
      end_time: slotForm.end_time,
      year_level: slotForm.year_level,
      class_id: slotForm.class_id,
      subject_id: slotForm.subject_id,
      hall_ids: slotForm.hall_ids,
      expected_students: Math.max(0, Number(slotForm.expected_students) || 0),
      instructions: slotForm.instructions.trim(),
    };
    const nextEntries = editingEntryId
      ? config.entries.map((x) => (x.entry_id === editingEntryId ? entry : x))
      : [...config.entries, entry];
    const nextConfig: ExamDatesheetConfig = { ...config, entries: nextEntries, updated_at: new Date().toISOString() };
    setSlotModalOpen(false);
    await persistConfig(
      nextConfig,
      editingEntryId
        ? `Updated scheduled paper for ${getSubjectLabel(entry.subject_id)}.`
        : `Scheduled ${getSubjectLabel(entry.subject_id)} on ${formatDateDisplay(entry.date)}.`
    );
  };

  const handleDeleteSlot = async (entryId: string) => {
    const nextEntries = config.entries.filter((x) => x.entry_id !== entryId);
    setPendingDeleteEntryId(null);
    await persistConfig(
      { ...config, entries: nextEntries, updated_at: new Date().toISOString() },
      'Removed scheduled paper from datesheet.'
    );
  };

  // --- Hall Modal Helpers ---
  const openAddHall = () => {
    setEditingHallId(null);
    setHallForm({ hall_name: '', building: 'Main Block', capacity: 50, invigilators_count: 2, notes: '' });
    setHallModalOpen(true);
  };
  const openEditHall = (h: ExamHallRecord) => {
    setEditingHallId(h.hall_id);
    setHallForm({
      hall_name: h.hall_name,
      building: h.building,
      capacity: h.capacity,
      invigilators_count: h.invigilators_count,
      notes: h.notes || '',
    });
    setHallModalOpen(true);
  };
  const handleSaveHall = async (e: FormEvent) => {
    e.preventDefault();
    if (!hallForm.hall_name.trim() || !activeCollegeId) return;
    const hall: ExamHallRecord = {
      hall_id: editingHallId || makeLocalId('HALL'),
      college_id: activeCollegeId,
      hall_name: hallForm.hall_name.trim(),
      building: hallForm.building.trim() || 'Main Block',
      capacity: Math.max(1, Math.round(Number(hallForm.capacity) || 40)),
      invigilators_count: Math.max(0, Math.round(Number(hallForm.invigilators_count) || 2)),
      notes: hallForm.notes.trim(),
    };
    const nextHalls = editingHallId
      ? config.halls.map((h) => (h.hall_id === editingHallId ? hall : h))
      : [...config.halls, hall];
    setHallModalOpen(false);
    await persistConfig(
      { ...config, halls: nextHalls, updated_at: new Date().toISOString() },
      editingHallId ? `Updated hall ${hall.hall_name}.` : `Added examination hall ${hall.hall_name}.`
    );
  };
  const handleDeleteHall = async (hallId: string) => {
    const nextHalls = config.halls.filter((h) => h.hall_id !== hallId);
    const nextEntries = config.entries.map((e) => ({
      ...e,
      hall_ids: e.hall_ids.filter((id) => id !== hallId),
    }));
    setPendingDeleteHallId(null);
    await persistConfig(
      { ...config, halls: nextHalls, entries: nextEntries, updated_at: new Date().toISOString() },
      'Removed examination hall and cleared it from affected papers.'
    );
  };

  // --- Shift Modal Helpers ---
  const openAddShift = () => {
    setEditingShiftId(null);
    setShiftForm({ name: '', code: '', reporting_time: '08:30', start_time: '09:00', end_time: '12:00' });
    setShiftModalOpen(true);
  };
  const openEditShift = (s: ExamShiftRecord) => {
    setEditingShiftId(s.shift_id);
    setShiftForm({
      name: s.name,
      code: s.code,
      reporting_time: s.reporting_time,
      start_time: s.start_time,
      end_time: s.end_time,
    });
    setShiftModalOpen(true);
  };
  const handleSaveShift = async (e: FormEvent) => {
    e.preventDefault();
    if (!shiftForm.name.trim()) return;
    const shift: ExamShiftRecord = {
      shift_id: editingShiftId || makeLocalId('SHIFT'),
      name: shiftForm.name.trim(),
      code: (shiftForm.code.trim() || shiftForm.name.trim().slice(0, 4)).toUpperCase(),
      reporting_time: shiftForm.reporting_time,
      start_time: shiftForm.start_time,
      end_time: shiftForm.end_time,
    };
    const nextShifts = editingShiftId
      ? config.shifts.map((s) => (s.shift_id === editingShiftId ? shift : s))
      : [...config.shifts, shift];
    setShiftModalOpen(false);
    await persistConfig(
      { ...config, shifts: nextShifts, updated_at: new Date().toISOString() },
      editingShiftId ? `Updated shift ${shift.name}.` : `Added shift ${shift.name}.`
    );
  };
  const handleDeleteShift = async (shiftId: string) => {
    if (config.shifts.length <= 1) {
      setError('At least one examination shift must remain configured.');
      return;
    }
    const nextShifts = config.shifts.filter((s) => s.shift_id !== shiftId);
    await persistConfig(
      { ...config, shifts: nextShifts, updated_at: new Date().toISOString() },
      'Removed examination shift.'
    );
  };

  // --- Exports ---
  const handleExportPdf = async () => {
    if (!activeExam) return;
    setExportingPdf(true);
    setError(null);
    try {
      const res = await exportDatesheetPdf({
        examTitle: activeExam.exam_title,
        examCode: activeExam.exam_code,
        academicSession: activeExam.academic_session,
        collegeName: activeCollegeName,
        collegeCode: activeCollegeObj?.college_code,
        entries: examEntries,
        shifts: config.shifts,
        halls: collegeHalls,
        getClassLabel,
        getSubjectLabel,
      });
      setFeedback(`Downloaded official datesheet PDF (${res.fileName}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate datesheet PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportExcel = async () => {
    if (!activeExam) return;
    setExportingExcel(true);
    setError(null);
    try {
      const fileName = await exportDatesheetExcel({
        examTitle: activeExam.exam_title,
        examCode: activeExam.exam_code,
        collegeName: activeCollegeName,
        entries: examEntries,
        shifts: config.shifts,
        halls: collegeHalls,
        getClassLabel,
        getSubjectLabel,
      });
      setFeedback(`Exported datesheet workbook (${fileName}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export datesheet Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  const slotHallCapacityTotal = useMemo(() => {
    const map = new Map(collegeHalls.map((h) => [h.hall_id, h.capacity]));
    return slotForm.hall_ids.reduce((acc, id) => acc + (map.get(id) || 0), 0);
  }, [slotForm.hall_ids, collegeHalls]);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Loading examination datesheet and hall configuration...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#0F294A]">
              <CalendarDays className="h-4 w-4" />
              <span>Examination Scheduling</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">
              Datesheet, Shifts &amp; Hall Allocations
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl">
              Schedule Part-I and Part-II examination papers, configure Morning/Evening shifts and reporting timings, allocate examination halls with capacity checks, and print official datesheets across Sargodha colleges.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!activeExam || exportingPdf}
              onClick={() => void handleExportPdf()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingPdf ? 'Generating...' : 'Export PDF'}
            </button>
            <button
              type="button"
              disabled={!activeExam || exportingExcel}
              onClick={() => void handleExportExcel()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {exportingExcel ? 'Exporting...' : 'Export Excel'}
            </button>
            {dirty ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void persistConfig(config, 'Datesheet schedule saved.')}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            ) : null}
          </div>
        </div>

        {/* Selectors */}
        <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {isDistrict ? (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                Sargodha College
              </label>
              <select
                value={selectedCollegeId}
                onChange={(e) => void handleSelectCollege(e.target.value)}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
              >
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
                Institution
              </label>
              <div className="min-h-[38px] flex items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800">
                {activeCollegeName}
              </div>
            </div>
          )}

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

          <div className="flex items-end">
            <button
              type="button"
              disabled={!selectedExamId || !activeCollegeId}
              onClick={openAddSlot}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#163a66] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Schedule Paper
            </button>
          </div>
        </div>
      </section>

      {/* Alerts */}
      {error ? (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-700 hover:text-red-900">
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
          <button type="button" onClick={() => setFeedback(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      {localOnlyNotice ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          Running in browser-local schedule storage because the live backend has not yet been redeployed with the datesheet endpoint. All PDF/Excel exports and conflict checks work immediately.
        </div>
      ) : null}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Scheduled Papers</div>
          <div className="mt-1 text-2xl font-bold text-[#0F294A] tabular-nums">{examEntries.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{config.shifts.length} shift template(s)</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Exam Days</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{uniqueDates.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {uniqueDates.length > 0
              ? `${formatDateDisplay(uniqueDates[0])} – ${formatDateDisplay(uniqueDates[uniqueDates.length - 1])}`
              : 'Not scheduled yet'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Halls &amp; Seating</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{collegeHalls.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{totalSeats} total seats</div>
        </div>
        <button
          type="button"
          onClick={() => setShowConflictsDrawer((p) => !p)}
          className={`text-left border rounded-xl p-4 transition-colors ${
            errorCount > 0
              ? 'bg-red-50 border-red-200 hover:bg-red-100/70'
              : warningCount > 0
                ? 'bg-amber-50 border-amber-200 hover:bg-amber-100/70'
                : 'bg-emerald-50 border-emerald-200 hover:bg-emerald-100/70'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Conflicts Check</div>
          <div
            className={`mt-1 text-2xl font-bold tabular-nums ${
              errorCount > 0 ? 'text-red-700' : warningCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {conflicts.length}
          </div>
          <div className="text-[11px] text-slate-600 mt-0.5">
            {conflicts.length === 0
              ? 'No clashes detected'
              : `${errorCount} error(s) · ${warningCount} warning(s)`}
          </div>
        </button>
      </div>

      {/* Expandable Conflict Summary */}
      {showConflictsDrawer && conflicts.length > 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Detected Scheduling Conflicts ({conflicts.length})
            </h3>
            <button
              type="button"
              onClick={() => setShowConflictsDrawer(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Hide
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {conflicts.map((c) => (
              <div key={c.conflict_id} className="py-2 flex items-start gap-2.5 text-xs">
                <span
                  className={`mt-0.5 inline-flex shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    c.severity === 'ERROR'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {c.severity}
                </span>
                <div>
                  <div className="font-semibold text-slate-900">{c.title}</div>
                  <div className="text-slate-600">{c.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-1 overflow-x-auto">
        {(
          [
            { id: 'schedule', label: 'Datesheet Schedule', icon: CalendarClock },
            { id: 'shifts', label: 'Shifts & Timings', icon: Clock },
            { id: 'halls', label: 'Halls & Allocations', icon: Building2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                active
                  ? 'border-[#0F294A] text-[#0F294A]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: SCHEDULE */}
      {tab === 'schedule' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search class, subject, notes..."
                  className="min-h-[34px] pl-8 pr-3 py-1 rounded-lg border border-slate-300 text-xs w-52"
                />
              </div>
              <select
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value as 'ALL' | '1' | '2')}
                className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="ALL">All Years</option>
                <option value="1">Part-I (1st Year)</option>
                <option value="2">Part-II (2nd Year)</option>
              </select>
              <select
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="ALL">All Classes</option>
                {classes.map((c) => (
                  <option key={c.class_id} value={c.class_id}>
                    {getClassLabel(c.class_id)}
                  </option>
                ))}
              </select>
              <select
                value={shiftFilter}
                onChange={(e) => setShiftFilter(e.target.value)}
                className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="ALL">All Shifts</option>
                {config.shifts.map((s) => (
                  <option key={s.shift_id} value={s.shift_id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-[11px] text-slate-500">
              Showing {filteredEntries.length} of {examEntries.length} paper(s)
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date / Day</th>
                  <th className="py-2.5 px-3 font-semibold">Shift &amp; Timing</th>
                  <th className="py-2.5 px-3 font-semibold">Part / Class</th>
                  <th className="py-2.5 px-3 font-semibold">Subject / Paper</th>
                  <th className="py-2.5 px-3 font-semibold text-center">Students</th>
                  <th className="py-2.5 px-3 font-semibold">Allocated Hall(s)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      <CalendarDays className="h-8 w-8 mx-auto text-slate-300 mb-2" />
                      <p className="font-medium text-slate-700">No papers scheduled yet</p>
                      <p className="text-[11px] mt-0.5">
                        Click <strong>Schedule Paper</strong> to build the datesheet and allocate halls.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry) => {
                    const shift = shiftById.get(entry.shift_id);
                    const hasError = conflictEntryIds.errors.has(entry.entry_id);
                    const hasWarning = !hasError && conflictEntryIds.warnings.has(entry.entry_id);
                    const assignedHalls = entry.hall_ids
                      .map((id) => collegeHalls.find((h) => h.hall_id === id))
                      .filter((h): h is ExamHallRecord => Boolean(h));
                    const hallCap = assignedHalls.reduce((acc, h) => acc + h.capacity, 0);
                    return (
                      <tr
                        key={entry.entry_id}
                        className={
                          hasError
                            ? 'bg-red-50/40'
                            : hasWarning
                              ? 'bg-amber-50/30'
                              : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{formatDateDisplay(entry.date)}</div>
                          <div className="text-[11px] text-slate-500">{formatDayOfWeek(entry.date)}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-medium text-[#0F294A]">{shift?.name || 'Shift'}</div>
                          <div className="text-[11px] text-slate-600 font-mono">
                            {formatTime12h(entry.start_time)} – {formatTime12h(entry.end_time)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Reporting: {formatTime12h(entry.reporting_time)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 mr-1.5">
                            Part-{entry.year_level === 2 ? 'II' : 'I'}
                          </span>
                          <span className="font-medium text-slate-900">{getClassLabel(entry.class_id)}</span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{getSubjectLabel(entry.subject_id)}</div>
                          {entry.instructions ? (
                            <div className="text-[11px] text-slate-500 mt-0.5">{entry.instructions}</div>
                          ) : null}
                          {hasError ? (
                            <span className="mt-1 inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-800">
                              <AlertTriangle className="h-3 w-3" /> Conflict Error
                            </span>
                          ) : hasWarning ? (
                            <span className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              <AlertTriangle className="h-3 w-3" /> Check Hall
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{entry.expected_students}</div>
                          {hallCap > 0 ? (
                            <div
                              className={`text-[10px] ${
                                entry.expected_students > hallCap ? 'text-red-700 font-semibold' : 'text-slate-400'
                              }`}
                            >
                              / {hallCap} seats
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2.5 px-3">
                          {assignedHalls.length === 0 ? (
                            <span className="text-[11px] text-amber-700 font-medium">Unassigned</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {assignedHalls.map((h) => (
                                <span
                                  key={h.hall_id}
                                  className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700"
                                >
                                  {h.hall_name} ({h.capacity})
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {pendingDeleteEntryId === entry.entry_id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteSlot(entry.entry_id)}
                                className="rounded bg-red-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-700"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteEntryId(null)}
                                className="rounded border border-slate-300 px-2 py-1 text-[10px] text-slate-600"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditSlot(entry)}
                                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-[#0F294A]"
                                title="Edit paper slot"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteEntryId(entry.entry_id)}
                                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-red-50 hover:text-red-700"
                                title="Delete paper slot"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* TAB 2: SHIFTS */}
      {tab === 'shifts' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Examination Shifts &amp; Standard Timings</h3>
              <p className="text-xs text-slate-500">
                Define default reporting, start, and end times applied automatically when scheduling papers.
              </p>
            </div>
            <button
              type="button"
              onClick={openAddShift}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#163a66]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Shift
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {config.shifts.map((s) => (
              <div key={s.shift_id} className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900">{s.name}</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                      {s.code}
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1 text-xs text-slate-600">
                    <div>
                      Reporting Time:{' '}
                      <strong className="font-mono text-slate-900">{formatTime12h(s.reporting_time)}</strong>
                    </div>
                    <div>
                      Paper Timing:{' '}
                      <strong className="font-mono text-slate-900">
                        {formatTime12h(s.start_time)} – {formatTime12h(s.end_time)}
                      </strong>
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => openEditShift(s)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Pencil className="h-3 w-3" /> Edit
                  </button>
                  {config.shifts.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteShift(s.shift_id)}
                      className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3 w-3" /> Remove
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* TAB 3: HALLS */}
      {tab === 'halls' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Examination Halls &amp; Rooms — {activeCollegeName}
              </h3>
              <p className="text-xs text-slate-500">
                Configure seating capacities and invigilator counts for automated conflict and capacity verification.
              </p>
            </div>
            <button
              type="button"
              disabled={!activeCollegeId}
              onClick={openAddHall}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#163a66] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Hall / Room
            </button>
          </div>
          {collegeHalls.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-xl p-8 text-center text-xs text-slate-500">
              <Building2 className="h-8 w-8 mx-auto text-slate-300 mb-2" />
              <p className="font-medium text-slate-700">No examination halls configured yet</p>
              <p className="mt-0.5">Add your college examination halls or rooms to enable hall allocation and seating capacity checks.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {collegeHalls.map((h) => {
                const usedCount = examEntries.filter((e) => e.hall_ids.includes(h.hall_id)).length;
                return (
                  <div key={h.hall_id} className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-slate-900">{h.hall_name}</div>
                          <div className="text-[11px] text-slate-500">{h.building}</div>
                        </div>
                        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-800 font-mono">
                          <Users className="h-3 w-3" /> {h.capacity}
                        </span>
                      </div>
                      <div className="mt-2.5 text-xs text-slate-600 space-y-1">
                        <div>Invigilators per shift: <strong className="text-slate-900">{h.invigilators_count}</strong></div>
                        <div>Scheduled papers (current exam): <strong className="text-slate-900">{usedCount}</strong></div>
                        {h.notes ? <div className="text-[11px] text-slate-500">{h.notes}</div> : null}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      {pendingDeleteHallId === h.hall_id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleDeleteHall(h.hall_id)}
                            className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteHallId(null)}
                            className="rounded border border-slate-300 px-2.5 py-1 text-[11px] text-slate-600"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditHall(h)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteHallId(h.hall_id)}
                            className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3 w-3" /> Remove
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* MODAL: Schedule / Edit Paper Slot */}
      {slotModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                {editingEntryId ? 'Edit Scheduled Paper' : 'Schedule Examination Paper'}
              </h3>
              <button type="button" onClick={() => setSlotModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSlot} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Exam Date *</label>
                  <input
                    type="date"
                    required
                    value={slotForm.date}
                    onChange={(e) => setSlotForm((p) => ({ ...p, date: e.target.value }))}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shift *</label>
                  <select
                    value={slotForm.shift_id}
                    onChange={(e) => {
                      const sh = config.shifts.find((s) => s.shift_id === e.target.value);
                      setSlotForm((p) => ({
                        ...p,
                        shift_id: e.target.value,
                        reporting_time: sh?.reporting_time || p.reporting_time,
                        start_time: sh?.start_time || p.start_time,
                        end_time: sh?.end_time || p.end_time,
                      }));
                    }}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {config.shifts.map((s) => (
                      <option key={s.shift_id} value={s.shift_id}>
                        {s.name} ({formatTime12h(s.start_time)}–{formatTime12h(s.end_time)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reporting</label>
                  <input
                    type="time"
                    required
                    value={slotForm.reporting_time}
                    onChange={(e) => setSlotForm((p) => ({ ...p, reporting_time: e.target.value }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Start Time</label>
                  <input
                    type="time"
                    required
                    value={slotForm.start_time}
                    onChange={(e) => setSlotForm((p) => ({ ...p, start_time: e.target.value }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">End Time</label>
                  <input
                    type="time"
                    required
                    value={slotForm.end_time}
                    onChange={(e) => setSlotForm((p) => ({ ...p, end_time: e.target.value }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Year *</label>
                  <select
                    value={slotForm.year_level}
                    onChange={(e) => {
                      const yl = (Number(e.target.value) === 2 ? 2 : 1) as 1 | 2;
                      const firstCls = classes.find((c) => Number(c.year_level) === yl);
                      const cid = firstCls?.class_id || '';
                      setSlotForm((p) => ({
                        ...p,
                        year_level: yl,
                        class_id: cid,
                        expected_students: cid && p.subject_id ? countEnrolledStudents(cid, p.subject_id) : p.expected_students,
                      }));
                    }}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    <option value={1}>Part-I (1st Year)</option>
                    <option value={2}>Part-II (2nd Year)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Class *</label>
                  <select
                    required
                    value={slotForm.class_id}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setSlotForm((p) => ({
                        ...p,
                        class_id: cid,
                        expected_students: cid && p.subject_id ? countEnrolledStudents(cid, p.subject_id) : p.expected_students,
                      }));
                    }}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    <option value="">Select class...</option>
                    {(classesForSlotYear.length > 0 ? classesForSlotYear : classes).map((c) => (
                      <option key={c.class_id} value={c.class_id}>
                        {getClassLabel(c.class_id)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">Subject / Paper *</label>
                    <button
                      type="button"
                      onClick={() => setSlotShowAllSubjects((v) => !v)}
                      className="text-[11px] font-medium text-[#0F294A] hover:underline"
                    >
                      {slotShowAllSubjects ? 'Scheme subjects only' : 'Show all subjects'}
                    </button>
                  </div>
                  <select
                    required
                    value={slotForm.subject_id}
                    onChange={(e) => {
                      const sid = e.target.value;
                      setSlotForm((p) => ({
                        ...p,
                        subject_id: sid,
                        expected_students: p.class_id && sid ? countEnrolledStudents(p.class_id, sid) : p.expected_students,
                      }));
                    }}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    <option value="">Select subject...</option>
                    {subjectsForSlotClass.map((s) => (
                      <option key={s.subject_id} value={s.subject_id}>
                        {s.subject_name} ({s.subject_code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Expected Students</label>
                  <input
                    type="number"
                    min={0}
                    value={slotForm.expected_students}
                    onChange={(e) =>
                      setSlotForm((p) => ({ ...p, expected_students: Number(e.target.value) }))
                    }
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Allocate Examination Hall(s)
                  </label>
                  {slotForm.hall_ids.length > 0 ? (
                    <span
                      className={`text-[11px] font-semibold font-mono ${
                        slotForm.expected_students > slotHallCapacityTotal
                          ? 'text-red-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      Selected Capacity: {slotHallCapacityTotal} seats
                    </span>
                  ) : null}
                </div>
                {collegeHalls.length === 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    No halls configured yet. You can save now and add halls under the &ldquo;Halls &amp; Allocations&rdquo; tab.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2.5">
                    {collegeHalls.map((h) => {
                      const checked = slotForm.hall_ids.includes(h.hall_id);
                      return (
                        <label
                          key={h.hall_id}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer ${
                            checked
                              ? 'border-[#0F294A] bg-slate-50 text-slate-900'
                              : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSlotForm((p) => ({
                                  ...p,
                                  hall_ids: e.target.checked
                                    ? [...p.hall_ids, h.hall_id]
                                    : p.hall_ids.filter((id) => id !== h.hall_id),
                                }))
                              }
                              className="h-4 w-4 accent-[#0F294A]"
                            />
                            <span className="font-medium">{h.hall_name}</span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">{h.capacity} seats</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Instructions / Remarks (Optional)
                </label>
                <input
                  type="text"
                  value={slotForm.instructions}
                  onChange={(e) => setSlotForm((p) => ({ ...p, instructions: e.target.value }))}
                  placeholder="e.g., Bring scientific calculator, objective sheet first 20 min"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSlotModalOpen(false)}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#163a66] disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingEntryId ? 'Update Paper' : 'Save to Datesheet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* MODAL: Add / Edit Hall */}
      {hallModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                {editingHallId ? 'Edit Examination Hall' : 'Add Examination Hall / Room'}
              </h3>
              <button type="button" onClick={() => setHallModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveHall} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Hall / Room Name *</label>
                <input
                  type="text"
                  required
                  value={hallForm.hall_name}
                  onChange={(e) => setHallForm((p) => ({ ...p, hall_name: e.target.value }))}
                  placeholder="e.g., Main Examination Hall A / Room 12"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Block / Building</label>
                <input
                  type="text"
                  value={hallForm.building}
                  onChange={(e) => setHallForm((p) => ({ ...p, building: e.target.value }))}
                  placeholder="e.g., Science Block"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Seating Capacity *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={hallForm.capacity}
                    onChange={(e) => setHallForm((p) => ({ ...p, capacity: Number(e.target.value) }))}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Invigilators</label>
                  <input
                    type="number"
                    min={0}
                    value={hallForm.invigilators_count}
                    onChange={(e) =>
                      setHallForm((p) => ({ ...p, invigilators_count: Number(e.target.value) }))
                    }
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={hallForm.notes}
                  onChange={(e) => setHallForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="e.g., Ground floor, backup generator connected"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setHallModalOpen(false)}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white"
                >
                  {editingHallId ? 'Update Hall' : 'Add Hall'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* MODAL: Add / Edit Shift */}
      {shiftModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                {editingShiftId ? 'Edit Examination Shift' : 'Add Examination Shift'}
              </h3>
              <button type="button" onClick={() => setShiftModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveShift} className="p-5 space-y-3.5">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shift Name *</label>
                  <input
                    type="text"
                    required
                    value={shiftForm.name}
                    onChange={(e) => setShiftForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g., Morning Shift"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Code</label>
                  <input
                    type="text"
                    maxLength={8}
                    value={shiftForm.code}
                    onChange={(e) => setShiftForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                    placeholder="MORN"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-mono uppercase"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reporting</label>
                  <input
                    type="time"
                    required
                    value={shiftForm.reporting_time}
                    onChange={(e) => setShiftForm((p) => ({ ...p, reporting_time: e.target.value }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Start</label>
                  <input
                    type="time"
                    required
                    value={shiftForm.start_time}
                    onChange={(e) => setShiftForm((p) => ({ ...p, start_time: e.target.value }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">End</label>
                  <input
                    type="time"
                    required
                    value={shiftForm.end_time}
                    onChange={(e) => setShiftForm((p) => ({ ...p, end_time: e.target.value }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>
              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShiftModalOpen(false)}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white"
                >
                  {editingShiftId ? 'Update Shift' : 'Add Shift'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
