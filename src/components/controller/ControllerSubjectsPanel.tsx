import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Edit3,
  EyeOff,
  GraduationCap,
  Layers,
  Loader2,
  Lock,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ButtonProgressFill } from '../common/ActionProgressBar';
import {
  ACADEMIC_SCHEME_EVENT,
  createEmptyAcademicScheme,
  formatLockTimestamp,
  readCachedAcademicScheme,
  resolveSchemeForClass,
  writeCachedAcademicScheme,
} from '../../utils/academicScheme';
import { AssignmentRosterModal } from './AssignmentRosterModal';
import {
  clearCollegeOfferedSubjectIds,
  filterSubjectsForCollege,
  hideCollegeOfferedSubjectId,
  includeCollegeOfferedSubjectId,
  OFFERED_SUBJECTS_EVENT,
  readCollegeOfferedSubjectIds,
  saveCollegeOfferedSubjectIds,
} from '../../utils/collegeSubjectsFilter';
import {
  analyzeClassDuplicates,
  buildClassMergeModel,
  clearCollegeClassMergePrefs,
  clearCollegeOfferedClassIds,
  filterClassesForCollege,
  findSimilarClassAssignmentWarning,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  readCollegeOfferedClassIds,
  recommendUniqueClassIds,
  saveCollegeClassMergePrefs,
  saveCollegeOfferedClassIds,
  sortClassesGroupingDuplicates,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import type {
  AcademicSchemeState,
  AuthUser,
  ClassRecord,
  ControllerTeacherRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../../types/domain';

interface ControllerSubjectsPanelProps {
  currentUser: AuthUser;
  onNavigate?: (navId: string) => void;
}

const STREAM_PRESETS = ['Science', 'Computer Science', 'Commerce', 'Humanities', 'Compulsory', 'General'];

export function ControllerSubjectsPanel({ currentUser, onNavigate }: ControllerSubjectsPanelProps) {
  const [activeTab, setActiveTab] = useState<'subjects' | 'assignments' | 'classes'>('subjects');
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [teachers, setTeachers] = useState<ControllerTeacherRecord[]>([]);
  const [assignments, setAssignments] = useState<TeacherAssignmentRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [scheme, setScheme] = useState<AcademicSchemeState>(
    () => readCachedAcademicScheme() || createEmptyAcademicScheme()
  );
  const isSchemeLocked = Boolean(scheme.is_locked);

  const [search, setSearch] = useState('');
  const [streamFilter, setStreamFilter] = useState('ALL');
  const [assignmentSearch, setAssignmentSearch] = useState('');
  const [assignmentClassFilter, setAssignmentClassFilter] = useState('ALL');
  const [assignmentTeacherFilter, setAssignmentTeacherFilter] = useState('ALL');
  const [assignmentStatusFilter, setAssignmentStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [assignmentSessionFilter, setAssignmentSessionFilter] = useState('ALL');
  const [togglingAssignmentId, setTogglingAssignmentId] = useState<string | null>(null);
  const [deleteAssignmentTarget, setDeleteAssignmentTarget] = useState<TeacherAssignmentRecord | null>(null);
  const [deletingAssignment, setDeletingAssignment] = useState(false);
  const [deleteAssignmentError, setDeleteAssignmentError] = useState<string | null>(null);

  // Per-college offered subjects filter (hides irrelevant subjects on this college's portal only)
  const [offeredSubjectIds, setOfferedSubjectIds] = useState<string[] | null>(() =>
    readCollegeOfferedSubjectIds(currentUser.college_id)
  );
  const [offeredModalOpen, setOfferedModalOpen] = useState(false);
  const [offeredDraftIds, setOfferedDraftIds] = useState<string[]>([]);
  const [offeredSearch, setOfferedSearch] = useState('');
  const [offeredStreamFilter, setOfferedStreamFilter] = useState('ALL');

  // Per-college offered classes filter & spelling-duplicate cleaner (non-destructive)
  const [offeredClassIds, setOfferedClassIds] = useState<string[] | null>(() =>
    readCollegeOfferedClassIds(currentUser.college_id)
  );
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(currentUser.college_id)
  );
  const [offeredClassesModalOpen, setOfferedClassesModalOpen] = useState(false);
  const [offeredClassDraftIds, setOfferedClassDraftIds] = useState<string[]>([]);
  const [draftMergePrefs, setDraftMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(currentUser.college_id)
  );
  const [offeredClassSearch, setOfferedClassSearch] = useState('');
  const [offeredClassYearFilter, setOfferedClassYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [offeredClassDuplicatesOnly, setOfferedClassDuplicatesOnly] = useState(false);

  // Add / Edit Subject Modal
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<SubjectRecord | null>(null);
  const [subjectSaving, setSubjectSaving] = useState(false);
  const [subjectModalError, setSubjectModalError] = useState<string | null>(null);
  const [subjectForm, setSubjectForm] = useState({
    subject_code: '',
    subject_name: '',
    stream: 'Science',
    default_max_marks: 100,
    default_pass_marks: 33,
    grading_mode: 'MARKS' as 'MARKS' | 'PASS_FAIL',
    sync_active_exams: true,
  });

  // Assign Subject Modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignModalError, setAssignModalError] = useState<string | null>(null);
  const [showAllAssignSubjects, setShowAllAssignSubjects] = useState(false);
  const [rosterAssignment, setRosterAssignment] = useState<TeacherAssignmentRecord | null>(null);
  const [assignForm, setAssignForm] = useState({
    teacher_id: '',
    class_id: '',
    subject_id: '',
    academic_session: '2026-2027',
    section_name: '',
    is_active: true,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sList, cList, tList, aList] = await Promise.all([
        apiClient.listSubjects(),
        apiClient.listClasses(),
        apiClient.listCollegeTeachers(),
        apiClient.listTeacherAssignments(),
      ]);
      setSubjects(sList);
      setClasses(cList);
      setTeachers(tList);
      setAssignments(aList);
      setError(null);
      try {
        const fetchedScheme = await apiClient.getAcademicScheme();
        setScheme(fetchedScheme);
        writeCachedAcademicScheme(fetchedScheme);
      } catch {
        const cached = readCachedAcademicScheme();
        if (cached) setScheme(cached);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load subject catalog and assignments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, currentUser.college_id]);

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

  const activeTeachers = useMemo(() => teachers.filter((t) => t.is_active), [teachers]);
  const activeAssignments = useMemo(() => assignments.filter((a) => a.is_active), [assignments]);

  const assignedSubjectIds = useMemo(() => {
    return new Set(activeAssignments.map((a) => a.subject_id));
  }, [activeAssignments]);

  const assignmentCountByClassId = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of activeAssignments) {
      map.set(a.class_id, (map.get(a.class_id) || 0) + 1);
    }
    return map;
  }, [activeAssignments]);

  const classDuplicates = useMemo(() => analyzeClassDuplicates(classes), [classes]);

  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, classMergePrefs, assignmentCountByClassId),
    [classes, classMergePrefs, assignmentCountByClassId]
  );

  const draftMergeModel = useMemo(
    () => buildClassMergeModel(classes, draftMergePrefs, assignmentCountByClassId),
    [classes, draftMergePrefs, assignmentCountByClassId]
  );

  const collegeClasses = useMemo(() => {
    return filterClassesForCollege(classes, offeredClassIds);
  }, [classes, offeredClassIds]);

  const deduplicatedCollegeClasses = useMemo(() => {
    return classMergeModel.deduplicateClasses(collegeClasses, assignmentCountByClassId);
  }, [classMergeModel, collegeClasses, assignmentCountByClassId]);

  const assignableClasses = useMemo(() => {
    return filterClassesForCollege(
      classes,
      offeredClassIds,
      assignForm.class_id ? [assignForm.class_id] : undefined
    );
  }, [classes, offeredClassIds, assignForm.class_id]);

  const assignableClassOptions = useMemo(() => {
    return classMergeModel.deduplicateClasses(assignableClasses, assignmentCountByClassId);
  }, [classMergeModel, assignableClasses, assignmentCountByClassId]);

  const assignableClassDuplicates = useMemo(
    () => analyzeClassDuplicates(assignableClasses),
    [assignableClasses]
  );

  const visibleClassDuplicates = useMemo(
    () => analyzeClassDuplicates(collegeClasses),
    [collegeClasses]
  );

  const offeredModalClasses = useMemo(() => {
    const q = offeredClassSearch.trim().toLowerCase();
    const sorted = sortClassesGroupingDuplicates(classes);
    return sorted.filter((c) => {
      if (offeredClassYearFilter !== 'ALL' && String(c.year_level) !== offeredClassYearFilter) {
        return false;
      }
      if (offeredClassDuplicatesOnly && !classDuplicates.duplicateIds.has(c.class_id)) {
        return false;
      }
      if (!q) return true;
      return (
        c.class_name.toLowerCase().includes(q) ||
        c.class_code.toLowerCase().includes(q) ||
        (c.program_group || '').toLowerCase().includes(q)
      );
    });
  }, [
    classes,
    offeredClassSearch,
    offeredClassYearFilter,
    offeredClassDuplicatesOnly,
    classDuplicates.duplicateIds,
  ]);

  const collegeSubjects = useMemo(() => {
    return filterSubjectsForCollege(subjects, offeredSubjectIds);
  }, [subjects, offeredSubjectIds]);

  const assignableSubjects = useMemo(() => {
    return filterSubjectsForCollege(
      subjects,
      offeredSubjectIds,
      assignForm.subject_id ? [assignForm.subject_id] : undefined
    );
  }, [subjects, offeredSubjectIds, assignForm.subject_id]);

  const selectedAssignClassScheme = useMemo(() => {
    if (!assignForm.class_id) return null;
    const cls = classes.find((c) => c.class_id === assignForm.class_id) || null;
    return resolveSchemeForClass(scheme, cls, subjects);
  }, [scheme, assignForm.class_id, classes, subjects]);

  const assignModalSubjectOptions = useMemo(() => {
    if (
      showAllAssignSubjects ||
      !selectedAssignClassScheme ||
      !selectedAssignClassScheme.hasConfiguredSubjects
    ) {
      return assignableSubjects;
    }
    const allowed = new Set(selectedAssignClassScheme.subjectIds);
    if (assignForm.subject_id) allowed.add(assignForm.subject_id);
    const filtered = assignableSubjects.filter((s) => allowed.has(s.subject_id));
    return filtered.length > 0 ? filtered : assignableSubjects;
  }, [assignableSubjects, showAllAssignSubjects, selectedAssignClassScheme, assignForm.subject_id]);

  const assignmentsBySubjectId = useMemo(() => {
    const map = new Map<string, TeacherAssignmentRecord[]>();
    for (const a of activeAssignments) {
      const list = map.get(a.subject_id) || [];
      list.push(a);
      map.set(a.subject_id, list);
    }
    return map;
  }, [activeAssignments]);

  const availableStreams = useMemo(() => {
    const set = new Set<string>();
    subjects.forEach((s) => {
      if (s.stream) set.add(s.stream);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [subjects]);

  const offeredModalSubjects = useMemo(() => {
    const q = offeredSearch.trim().toLowerCase();
    return subjects.filter((s) => {
      if (offeredStreamFilter !== 'ALL' && (s.stream || 'General') !== offeredStreamFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.subject_code.toLowerCase().includes(q) ||
        s.subject_name.toLowerCase().includes(q) ||
        (s.stream || '').toLowerCase().includes(q)
      );
    });
  }, [subjects, offeredSearch, offeredStreamFilter]);

  const filteredSubjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return collegeSubjects.filter((s) => {
      if (streamFilter !== 'ALL' && (s.stream || 'General') !== streamFilter) return false;
      if (!q) return true;
      const mapped = assignmentsBySubjectId.get(s.subject_id) || [];
      return (
        s.subject_code.toLowerCase().includes(q) ||
        s.subject_name.toLowerCase().includes(q) ||
        (s.stream || '').toLowerCase().includes(q) ||
        mapped.some(
          (a) =>
            a.teacher_name.toLowerCase().includes(q) || a.class_name.toLowerCase().includes(q)
        )
      );
    });
  }, [collegeSubjects, search, streamFilter, assignmentsBySubjectId]);

  const assignmentSessions = useMemo(() => {
    const set = new Set<string>();
    for (const a of assignments) {
      if (a.academic_session) set.add(a.academic_session);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [assignments]);

  const assignmentClassOptions = useMemo(() => {
    const usedIds = new Set(assignments.map((a) => a.class_id));
    const relevantClasses = classes.filter((c) => usedIds.has(c.class_id));
    return classMergeModel.deduplicateClasses(relevantClasses, assignmentCountByClassId);
  }, [assignments, classes, classMergeModel, assignmentCountByClassId]);

  const assignmentTeacherOptions = useMemo(() => {
    const seen = new Map<string, { teacher_id: string; teacher_name: string }>();
    for (const a of assignments) {
      if (!seen.has(a.teacher_id)) {
        seen.set(a.teacher_id, { teacher_id: a.teacher_id, teacher_name: a.teacher_name });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.teacher_name.localeCompare(b.teacher_name));
  }, [assignments]);

  const hasActiveAssignmentFilters =
    Boolean(assignmentSearch.trim()) ||
    assignmentClassFilter !== 'ALL' ||
    assignmentTeacherFilter !== 'ALL' ||
    assignmentStatusFilter !== 'ALL' ||
    assignmentSessionFilter !== 'ALL';

  const filteredAssignments = useMemo(() => {
    const q = assignmentSearch.trim().toLowerCase();
    const allowedClassIds =
      assignmentClassFilter !== 'ALL'
        ? new Set(classMergeModel.getMemberIdsForClassId(assignmentClassFilter))
        : null;
    return assignments.filter((a) => {
      if (assignmentStatusFilter === 'ACTIVE' && !a.is_active) return false;
      if (assignmentStatusFilter === 'INACTIVE' && a.is_active) return false;
      if (assignmentTeacherFilter !== 'ALL' && a.teacher_id !== assignmentTeacherFilter) return false;
      if (assignmentSessionFilter !== 'ALL' && a.academic_session !== assignmentSessionFilter) return false;
      if (allowedClassIds && !allowedClassIds.has(a.class_id)) return false;
      if (!q) return true;
      const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name).toLowerCase();
      return (
        a.subject_name.toLowerCase().includes(q) ||
        a.subject_code.toLowerCase().includes(q) ||
        a.teacher_name.toLowerCase().includes(q) ||
        a.teacher_username.toLowerCase().includes(q) ||
        a.class_name.toLowerCase().includes(q) ||
        displayClass.includes(q) ||
        (a.section_name || '').toLowerCase().includes(q) ||
        (a.academic_session || '').toLowerCase().includes(q)
      );
    });
  }, [
    assignments,
    assignmentSearch,
    assignmentClassFilter,
    assignmentTeacherFilter,
    assignmentStatusFilter,
    assignmentSessionFilter,
    classMergeModel,
  ]);

  const uniqueAssignedTeachersCount = useMemo(() => {
    return new Set(activeAssignments.map((a) => a.teacher_id)).size;
  }, [activeAssignments]);

  const duplicateAssignMatch = useMemo(() => {
    if (!assignForm.is_active || !assignForm.teacher_id || !assignForm.class_id || !assignForm.subject_id) {
      return null;
    }
    return (
      assignments.find(
        (a) =>
          a.is_active &&
          a.teacher_id === assignForm.teacher_id &&
          a.class_id === assignForm.class_id &&
          a.subject_id === assignForm.subject_id &&
          a.academic_session.trim() === assignForm.academic_session.trim()
      ) || null
    );
  }, [assignments, assignForm]);

  const similarClassAssignWarning = useMemo(() => {
    if (duplicateAssignMatch) return null;
    return findSimilarClassAssignmentWarning(assignments, classes, assignForm);
  }, [duplicateAssignMatch, assignments, classes, assignForm]);

  function openAddSubjectModal() {
    if (isSchemeLocked) return;
    setEditingSubject(null);
    setSubjectModalError(null);
    setSubjectForm({
      subject_code: '',
      subject_name: '',
      stream: 'Science',
      default_max_marks: 100,
      default_pass_marks: 33,
      grading_mode: 'MARKS',
      sync_active_exams: true,
    });
    setSubjectModalOpen(true);
  }

  function openEditSubjectModal(subject: SubjectRecord) {
    if (isSchemeLocked) return;
    setEditingSubject(subject);
    setSubjectModalError(null);
    setSubjectForm({
      subject_code: subject.subject_code,
      subject_name: subject.subject_name,
      stream: subject.stream || 'General',
      default_max_marks: subject.default_max_marks,
      default_pass_marks: subject.default_pass_marks,
      grading_mode: subject.grading_mode,
      sync_active_exams: true,
    });
    setSubjectModalOpen(true);
  }

  function openOfferedSubjectsModal() {
    if (isSchemeLocked) return;
    const initial =
      offeredSubjectIds !== null
        ? offeredSubjectIds
        : subjects.map((s) => s.subject_id);
    setOfferedDraftIds(initial);
    setOfferedSearch('');
    setOfferedStreamFilter('ALL');
    setOfferedModalOpen(true);
  }

  function handleSaveOfferedSubjects() {
    if (isSchemeLocked) return;
    saveCollegeOfferedSubjectIds(currentUser.college_id, offeredDraftIds);
    setOfferedSubjectIds(offeredDraftIds);
    setOfferedModalOpen(false);
    setFeedback(
      `Saved ${offeredDraftIds.length} offered subject(s) for your college. Other subjects are hidden on your portal only — nothing was deleted and other colleges are unaffected.`
    );
  }

  function handleResetOfferedSubjects() {
    if (isSchemeLocked) return;
    clearCollegeOfferedSubjectIds(currentUser.college_id);
    setOfferedSubjectIds(null);
    setOfferedModalOpen(false);
    setFeedback('Showing all active District subjects again on your college portal.');
  }

  function openOfferedClassesModal() {
    if (isSchemeLocked) return;
    const initial =
      offeredClassIds !== null ? offeredClassIds : classes.map((c) => c.class_id);
    setOfferedClassDraftIds(initial);
    setDraftMergePrefs({
      enabled: classMergePrefs.enabled,
      applyToPdfs: Boolean(classMergePrefs.applyToPdfs),
      primaryByKey: { ...classMergePrefs.primaryByKey },
      labelByKey: { ...classMergePrefs.labelByKey },
    });
    setOfferedClassSearch('');
    setOfferedClassYearFilter('ALL');
    setOfferedClassDuplicatesOnly(false);
    setOfferedClassesModalOpen(true);
  }

  function handleSaveOfferedClasses() {
    if (isSchemeLocked) return;
    saveCollegeOfferedClassIds(currentUser.college_id, offeredClassDraftIds);
    saveCollegeClassMergePrefs(currentUser.college_id, draftMergePrefs);
    setOfferedClassIds(offeredClassDraftIds);
    setClassMergePrefs(draftMergePrefs);
    setOfferedClassesModalOpen(false);
    setFeedback(
      `Saved ${offeredClassDraftIds.length} active class(es)${
        draftMergePrefs.enabled && draftMergeModel.duplicateGroups.length > 0
          ? ` and merged ${draftMergeModel.duplicateGroups.length} duplicate spelling group(s) on display`
          : ''
      }. Historical marks, assignments, and student IDs remain completely untouched.`
    );
  }

  function handleResetOfferedClasses() {
    if (isSchemeLocked) return;
    clearCollegeOfferedClassIds(currentUser.college_id);
    clearCollegeClassMergePrefs(currentUser.college_id);
    setOfferedClassIds(null);
    setClassMergePrefs({ enabled: false, primaryByKey: {}, labelByKey: {} });
    setOfferedClassesModalOpen(false);
    setFeedback('Showing all original District classes again on your college portal.');
  }

  function openAssignModal(preselectedSubjectId?: string) {
    setAssignModalError(null);
    const defaultTeacherId =
      assignForm.teacher_id || activeTeachers[0]?.teacher_id || teachers[0]?.teacher_id || '';
    const defaultClassId =
      assignForm.class_id && collegeClasses.some((c) => c.class_id === assignForm.class_id)
        ? assignForm.class_id
        : collegeClasses[0]?.class_id || classes[0]?.class_id || '';
    const fallbackSubId =
      collegeSubjects[0]?.subject_id || subjects[0]?.subject_id || '';
    const defaultSubjectId =
      preselectedSubjectId ||
      (assignForm.subject_id && collegeSubjects.some((s) => s.subject_id === assignForm.subject_id)
        ? assignForm.subject_id
        : fallbackSubId);

    const targetCls = classes.find((c) => c.class_id === defaultClassId) || null;
    const clsScheme = resolveSchemeForClass(scheme, targetCls, subjects);
    setShowAllAssignSubjects(
      Boolean(
        preselectedSubjectId &&
          clsScheme?.hasConfiguredSubjects &&
          !clsScheme.subjectIds.includes(preselectedSubjectId)
      )
    );

    setAssignForm((prev) => ({
      ...prev,
      teacher_id: defaultTeacherId,
      class_id: defaultClassId,
      subject_id: defaultSubjectId,
      section_name: '',
      is_active: true,
    }));
    setAssignModalOpen(true);
  }

  async function handleSaveSubject(e: FormEvent) {
    e.preventDefault();
    setSubjectSaving(true);
    setSubjectModalError(null);
    setError(null);
    setFeedback(null);

    const payload = {
      subject_code: subjectForm.subject_code.trim().toUpperCase(),
      subject_name: subjectForm.subject_name.trim(),
      stream: subjectForm.stream.trim() || 'General',
      default_max_marks: Number(subjectForm.default_max_marks),
      default_pass_marks: Number(subjectForm.default_pass_marks),
      grading_mode: subjectForm.grading_mode,
    };

    try {
      if (editingSubject) {
        const updated = await apiClient.updateSubject(editingSubject.subject_id, {
          ...payload,
          sync_active_exams: subjectForm.sync_active_exams,
        });
        setSubjectModalOpen(false);
        setEditingSubject(null);
        const syncedExams = Number(updated.synced_exams_count || 0);
        setFeedback(
          `Updated subject ${updated.subject_name} (${updated.subject_code}) · Max ${updated.default_max_marks} / Pass ${updated.default_pass_marks}.` +
            (syncedExams > 0
              ? ` Automatically synced ${syncedExams} active/draft examination(s).`
              : '')
        );
      } else {
        const created = await apiClient.createSubject(payload);
        includeCollegeOfferedSubjectId(currentUser.college_id, created.subject_id);
        setOfferedSubjectIds(readCollegeOfferedSubjectIds(currentUser.college_id));
        setSubjectModalOpen(false);
        setAssignForm((prev) => ({ ...prev, subject_id: created.subject_id }));
        setFeedback(`Added subject ${created.subject_name} (${created.subject_code}) to the catalog.`);
      }
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save subject.';
      setSubjectModalError(
        msg.includes('FORBIDDEN')
          ? `${msg} If you are running on the live Google Apps Script backend, re-deploy GAS_BACKEND/MasterDataService.gs so College Controllers can add and edit subjects.`
          : msg
      );
    } finally {
      setSubjectSaving(false);
    }
  }

  async function handleSaveAssignment(e: FormEvent) {
    e.preventDefault();
    setAssignSaving(true);
    setAssignModalError(null);
    setError(null);
    setFeedback(null);

    try {
      const created = await apiClient.createTeacherAssignment({
        teacher_id: assignForm.teacher_id,
        class_id: assignForm.class_id,
        subject_id: assignForm.subject_id,
        academic_session: assignForm.academic_session.trim(),
        section_name: assignForm.section_name.trim(),
        is_active: assignForm.is_active,
      });
      setAssignModalOpen(false);
      setAssignForm((prev) => ({ ...prev, section_name: '' }));
      setFeedback(
        `Assigned ${created.subject_name} (${created.class_name}) to ${created.teacher_name}.`
      );
      await loadAll();
    } catch (err) {
      setAssignModalError(err instanceof Error ? err.message : 'Failed to assign subject.');
    } finally {
      setAssignSaving(false);
    }
  }

  async function handleToggleAssignment(a: TeacherAssignmentRecord) {
    const nextActive = !a.is_active;
    setTogglingAssignmentId(a.assignment_id);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.setTeacherAssignmentStatus(a.assignment_id, nextActive);
      setAssignments((prev) =>
        prev.map((item) =>
          item.assignment_id === a.assignment_id ? { ...item, is_active: nextActive } : item
        )
      );
      const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name);
      setFeedback(
        `Assignment ${a.subject_name} (${displayClass}) for ${a.teacher_name} marked ${
          nextActive ? 'Active' : 'Inactive'
        }.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update assignment status.');
    } finally {
      setTogglingAssignmentId(null);
    }
  }

  async function handleConfirmDeleteAssignment() {
    if (!deleteAssignmentTarget) return;
    setDeletingAssignment(true);
    setDeleteAssignmentError(null);
    setError(null);
    setFeedback(null);
    try {
      const target = deleteAssignmentTarget;
      const res = await apiClient.deleteTeacherAssignment(target.assignment_id);
      setAssignments((prev) => prev.filter((item) => item.assignment_id !== target.assignment_id));
      setDeleteAssignmentTarget(null);
      const displayClass = classMergeModel.getDisplayName(target.class_id, target.class_name);
      const secText = target.section_name ? ` · Sec ${target.section_name}` : '';
      setFeedback(
        `Permanently deleted ${res.subject_name} (${displayClass}${secText}) from ${res.teacher_name}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete assignment.';
      if (msg.toLowerCase().includes('unknown action') || msg.includes('404') || msg.includes('405')) {
        setDeleteAssignmentError(
          'Permanent assignment delete is not yet active on the live Google Sheets server. Redeploy the updated Router.gs and ControllerService.gs, or click Deactivate Instead below.'
        );
      } else {
        setDeleteAssignmentError(msg);
      }
    } finally {
      setDeletingAssignment(false);
    }
  }

  const kpiCards = [
    {
      label: offeredSubjectIds !== null ? 'Offered Subjects' : 'Active Subjects',
      value: collegeSubjects.length,
      sub:
        offeredSubjectIds !== null
          ? `of ${subjects.length} district subject(s)`
          : `${availableStreams.length} stream(s)`,
      icon: <BookOpen className="h-4 w-4" />,
    },
    {
      label: 'College Assignments',
      value: activeAssignments.length,
      sub: `${assignments.length} total mapped`,
      icon: <CheckCircle2 className="h-4 w-4" />,
    },
    {
      label: 'Assigned Faculty',
      value: uniqueAssignedTeachersCount,
      sub: `of ${activeTeachers.length} active teacher(s)`,
      icon: <Users className="h-4 w-4" />,
    },
    {
      label: offeredClassIds !== null ? 'Offered Classes' : 'District Classes',
      value: collegeClasses.length,
      sub:
        offeredClassIds !== null
          ? `of ${classes.length} district class(es)`
          : classDuplicates.duplicateGroupCount > 0
            ? `${classDuplicates.duplicateGroupCount} duplicate group(s)`
            : 'HSSC-I & HSSC-II',
      icon: <GraduationCap className="h-4 w-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Subject Management &amp; Faculty Assignments
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Add and update standardized subjects, inspect active District classes, and assign subjects to teachers in your college.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openOfferedSubjectsModal}
              disabled={isSchemeLocked || subjects.length === 0}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#0F294A]/30 bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="h-4 w-4" />
              {offeredSubjectIds !== null
                ? `Offered Subjects (${collegeSubjects.length}/${subjects.length})`
                : 'Select Offered Subjects'}
            </button>
            <button
              type="button"
              onClick={openOfferedClassesModal}
              disabled={isSchemeLocked || classes.length === 0}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#0F294A]/30 bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <GraduationCap className="h-4 w-4" />
              {offeredClassIds !== null
                ? `Classes (${collegeClasses.length}/${classes.length})`
                : 'Select Classes'}
            </button>
            <button
              type="button"
              onClick={() => openAssignModal()}
              disabled={subjects.length === 0 || activeTeachers.length === 0 || classes.length === 0}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4 text-[#15803D]" />
              Assign Subject
            </button>
            <button
              type="button"
              onClick={openAddSubjectModal}
              disabled={isSchemeLocked}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Add Subject
            </button>
          </div>
        </div>

        {isSchemeLocked ? (
          <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5">
            <Lock className="h-4 w-4 mt-0.5 shrink-0 text-amber-800" />
            <div>
              <p className="font-semibold text-sm">
                Classes &amp; Subjects Setup Locked by System Administrator
              </p>
              <p className="mt-0.5 text-amber-900">
                Adding, editing, hiding, or changing offered classes and subjects is disabled while locked. You can still assign existing subjects to teachers and manage active assignments without disturbing historical records.
                {scheme.locked_at ? ` Locked on ${formatLockTimestamp(scheme.locked_at)}.` : ''}
              </p>
            </div>
          </div>
        ) : null}

        {/* Navigation Tabs */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('subjects')}
              className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'subjects'
                  ? 'bg-[#0F294A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Subjects Catalog ({collegeSubjects.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('assignments')}
              className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'assignments'
                  ? 'bg-[#15803D] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              College Assignments ({activeAssignments.length} Active)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('classes')}
              className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'classes'
                  ? 'bg-[#0F294A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              District Classes ({collegeClasses.length})
            </button>
          </div>

          {onNavigate ? (
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('controller-config')}
                className="text-xs font-semibold text-[#15803D] hover:underline"
              >
                Full Subjects &amp; Classes Setup &rarr;
              </button>
              <button
                type="button"
                onClick={() => onNavigate('controller-teachers')}
                className="text-xs font-semibold text-[#0F294A] hover:underline"
              >
                Manage Teacher Accounts &rarr;
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {/* KPI Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => (
          <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>{card.label}</span>
              <span className="text-[#0F294A]">{card.icon}</span>
            </div>
            <p className="mt-2.5 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
              {loading ? '—' : card.value}
            </p>
            <p className="mt-1 text-xs text-slate-500">{card.sub}</p>
          </div>
        ))}
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}
      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {feedback}
        </div>
      ) : null}

      {/* Tab 1: Subjects Catalog */}
      {activeTab === 'subjects' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex flex-col sm:flex-row gap-3 flex-1">
              <div className="relative flex-1 max-w-md">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by subject code, name, stream, or assigned teacher..."
                  className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
                />
              </div>
              <select
                value={streamFilter}
                onChange={(e) => setStreamFilter(e.target.value)}
                aria-label="Filter by stream"
                className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Streams ({collegeSubjects.length})</option>
                {availableStreams.map((stream) => (
                  <option key={stream} value={stream}>
                    {stream}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              {offeredSubjectIds !== null && !isSchemeLocked ? (
                <button
                  type="button"
                  onClick={openOfferedSubjectsModal}
                  className="font-semibold text-[#0F294A] hover:underline"
                >
                  {subjects.length - collegeSubjects.length} hidden · Edit list
                </button>
              ) : null}
              <p className="font-mono tabular-nums">
                Showing {filteredSubjects.length} of {collegeSubjects.length} subject(s)
              </p>
            </div>
          </div>

          {loading ? (
            <p className="text-sm text-slate-500 py-4">Loading subjects...</p>
          ) : filteredSubjects.length === 0 ? (
            <div className="border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
              <BookOpen className="h-6 w-6 mx-auto text-slate-400 mb-2" />
              {subjects.length === 0
                ? 'No subjects found in the catalog yet. Click "Add Subject" to create one.'
                : collegeSubjects.length === 0
                  ? 'No subjects are selected as offered in your college yet. Click "Select Offered Subjects" above to pick the subjects taught here.'
                  : 'No subjects match your current search or stream filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 pr-4">Code</th>
                    <th className="py-3 px-4">Subject &amp; Stream</th>
                    <th className="py-3 px-4">Max / Pass</th>
                    <th className="py-3 px-4">Grading Mode</th>
                    <th className="py-3 px-4">College Assignments</th>
                    <th className="py-3 pl-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSubjects.map((subject) => {
                    const subjectAssignments = assignmentsBySubjectId.get(subject.subject_id) || [];
                    return (
                      <tr key={subject.subject_id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3.5 pr-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                          {subject.subject_code}
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-medium text-slate-900">{subject.subject_name}</p>
                          <p className="text-xs text-slate-500 mt-0.5">{subject.stream || 'General'}</p>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                          {subject.default_max_marks} / {subject.default_pass_marks}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {subject.grading_mode === 'PASS_FAIL' ? 'Pass / Fail' : 'Marks Entry'}
                        </td>
                        <td className="py-3.5 px-4 min-w-[200px]">
                          {subjectAssignments.length === 0 ? (
                            <span className="text-xs text-slate-400">Not assigned yet</span>
                          ) : (
                            <ul className="space-y-1 text-xs text-slate-700">
                              {subjectAssignments.slice(0, 3).map((a) => (
                                <li key={a.assignment_id}>
                                  <span className="font-medium text-slate-900">{a.teacher_name}</span>{' '}
                                  <span
                                    className="text-slate-500"
                                    title={
                                      classMergeModel.enabled &&
                                      classMergeModel.getDisplayName(a.class_id, a.class_name) !==
                                        a.class_name
                                        ? `Original record: ${a.class_name}`
                                        : undefined
                                    }
                                  >
                                    · {classMergeModel.getDisplayName(a.class_id, a.class_name)}
                                    {a.section_name ? ` (${a.section_name})` : ''}
                                  </span>
                                </li>
                              ))}
                              {subjectAssignments.length > 3 ? (
                                <li className="text-slate-500 font-medium">
                                  +{subjectAssignments.length - 3} more assignment(s)
                                </li>
                              ) : null}
                            </ul>
                          )}
                        </td>
                        <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isSchemeLocked}
                              onClick={() => openEditSubjectModal(subject)}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => openAssignModal(subject.subject_id)}
                              disabled={activeTeachers.length === 0 || classes.length === 0}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-md bg-[#15803D] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                            >
                              <UserPlus className="h-3.5 w-3.5" />
                              Assign
                            </button>
                            {subjectAssignments.length === 0 && !isSchemeLocked ? (
                              <button
                                type="button"
                                onClick={() => {
                                  hideCollegeOfferedSubjectId(
                                    currentUser.college_id,
                                    subject.subject_id,
                                    subjects.map((s) => s.subject_id)
                                  );
                                  setOfferedSubjectIds(readCollegeOfferedSubjectIds(currentUser.college_id));
                                  setFeedback(
                                    `Hidden "${subject.subject_name}" on your college portal only. Click "Offered Subjects" anytime to restore it.`
                                  );
                                }}
                                title="Hide this subject from your college portal (does not delete it)"
                                className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                              >
                                <EyeOff className="h-3.5 w-3.5" />
                                Hide
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* Tab 2: College Assignments Matrix */}
      {activeTab === 'assignments' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={assignmentSearch}
                onChange={(e) => setAssignmentSearch(e.target.value)}
                placeholder="Instant search teacher, subject, code, class, or section..."
                aria-label="Search college assignments"
                className="w-full min-h-[40px] pl-9 pr-8 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
              />
              {assignmentSearch ? (
                <button
                  type="button"
                  onClick={() => setAssignmentSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Showing {filteredAssignments.length} of {assignments.length}
              </span>
              <button
                type="button"
                onClick={() => openAssignModal()}
                disabled={subjects.length === 0 || activeTeachers.length === 0 || classes.length === 0}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                New Subject Assignment
              </button>
            </div>
          </div>

          {assignments.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={assignmentClassFilter}
                onChange={(e) => setAssignmentClassFilter(e.target.value)}
                aria-label="Filter assignments by class"
                className="min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Classes</option>
                {assignmentClassOptions.map((c) => (
                  <option key={c.canonical_key} value={c.class_id}>
                    {c.display_name} (Y{c.year_level})
                  </option>
                ))}
              </select>

              <select
                value={assignmentTeacherFilter}
                onChange={(e) => setAssignmentTeacherFilter(e.target.value)}
                aria-label="Filter assignments by teacher"
                className="min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Teachers</option>
                {assignmentTeacherOptions.map((t) => (
                  <option key={t.teacher_id} value={t.teacher_id}>
                    {t.teacher_name}
                  </option>
                ))}
              </select>

              {assignmentSessions.length > 1 ? (
                <select
                  value={assignmentSessionFilter}
                  onChange={(e) => setAssignmentSessionFilter(e.target.value)}
                  aria-label="Filter assignments by session"
                  className="min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                >
                  <option value="ALL">All Sessions</option>
                  {assignmentSessions.map((ses) => (
                    <option key={ses} value={ses}>
                      {ses}
                    </option>
                  ))}
                </select>
              ) : null}

              <select
                value={assignmentStatusFilter}
                onChange={(e) =>
                  setAssignmentStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
                }
                aria-label="Filter assignments by status"
                className="min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Status</option>
                <option value="ACTIVE">Active Only</option>
                <option value="INACTIVE">Inactive Only</option>
              </select>

              {hasActiveAssignmentFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setAssignmentSearch('');
                    setAssignmentClassFilter('ALL');
                    setAssignmentTeacherFilter('ALL');
                    setAssignmentStatusFilter('ALL');
                    setAssignmentSessionFilter('ALL');
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Clear Filters
                </button>
              ) : null}
            </div>
          ) : null}

          {filteredAssignments.length === 0 ? (
            <div className="border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
              <Layers className="h-6 w-6 mx-auto text-slate-400 mb-2" />
              {assignments.length === 0
                ? 'No subject assignments created yet. Click "New Subject Assignment" to assign a subject to a teacher.'
                : 'No subject assignments match your current search or filters.'}
            </div>
          ) : (
            <>
              {/* Mobile Card List (no horizontal clipping of Delete on phones) */}
              <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                {filteredAssignments.map((a) => {
                  const isToggling = togglingAssignmentId === a.assignment_id;
                  const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name);
                  return (
                    <div key={a.assignment_id} className="p-3.5 space-y-2.5 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {a.subject_name}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">{a.subject_code}</p>
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            a.is_active ? 'text-[#15803D]' : 'text-slate-500'
                          }`}
                        >
                          {a.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>

                      <div className="text-xs text-slate-600 space-y-0.5">
                        <p>
                          Teacher: <strong className="text-slate-900">{a.teacher_name}</strong>{' '}
                          <span className="font-mono text-slate-500">({a.teacher_username})</span>
                        </p>
                        <p>
                          {displayClass} ({a.year_level === 2 ? 'Year 2' : 'Year 1'}) ·{' '}
                          <span className="font-mono">
                            {a.academic_session}
                            {a.section_name ? ` · Sec ${a.section_name}` : ''}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setRosterAssignment(a)}
                          className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Users className="h-3.5 w-3.5" />
                          Roster
                        </button>
                        <button
                          type="button"
                          disabled={isToggling}
                          onClick={() => void handleToggleAssignment(a)}
                          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap"
                        >
                          {isToggling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          {isToggling ? 'Updating...' : a.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteAssignmentError(null);
                            setDeleteAssignmentTarget(a);
                          }}
                          title="Remove this assignment from the teacher (keeps class & students)"
                          className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-200 bg-red-50/60 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap ml-auto"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      <th className="py-3 pr-4">Subject</th>
                      <th className="py-3 px-4">Teacher</th>
                      <th className="py-3 px-4">Class</th>
                      <th className="py-3 px-4">Session &amp; Section</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 pl-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAssignments.map((a) => {
                      const isToggling = togglingAssignmentId === a.assignment_id;
                      const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name);
                      return (
                        <tr key={a.assignment_id} className="hover:bg-slate-50/70">
                          <td className="py-3 pr-4">
                            <p className="font-medium text-slate-900">{a.subject_name}</p>
                            <p className="text-xs font-mono text-slate-500">{a.subject_code}</p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">{a.teacher_name}</p>
                            <p className="text-xs font-mono text-slate-500">{a.teacher_username}</p>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className="text-slate-800"
                              title={
                                classMergeModel.enabled && displayClass !== a.class_name
                                  ? `Original record: ${a.class_name}`
                                  : undefined
                              }
                            >
                              {displayClass}
                            </span>
                            <span className="ml-1.5 text-xs text-slate-500">
                              ({a.year_level === 2 ? 'Year 2' : 'Year 1'})
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 font-mono">
                            {a.academic_session}
                            {a.section_name ? ` · Sec ${a.section_name}` : ''}
                          </td>
                          <td className="py-3 px-4 text-xs font-medium">
                            <span className={a.is_active ? 'text-[#15803D]' : 'text-slate-500'}>
                              {a.is_active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-3 pl-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setRosterAssignment(a)}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50"
                              >
                                <Users className="h-3.5 w-3.5" />
                                Manage Roster
                              </button>
                              <button
                                type="button"
                                disabled={isToggling}
                                onClick={() => void handleToggleAssignment(a)}
                                className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                              >
                                {isToggling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                                {isToggling ? 'Updating...' : a.is_active ? 'Deactivate' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteAssignmentError(null);
                                  setDeleteAssignmentTarget(a);
                                }}
                                title="Remove this assignment from the teacher (keeps class & students)"
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : null}

      {/* Tab 3: District Classes Reference */}
      {activeTab === 'classes' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Active College &amp; District Intermediate Classes
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Hide duplicate spelling entries (e.g. &ldquo;Pre Medical&rdquo; vs &ldquo;Pre-Medical&rdquo;) on your portal only without changing any submitted marks, assignments, or student records.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {offeredClassIds !== null && !isSchemeLocked ? (
                <button
                  type="button"
                  onClick={openOfferedClassesModal}
                  className="text-xs font-semibold text-[#0F294A] hover:underline"
                >
                  {classes.length - collegeClasses.length} hidden · Edit list
                </button>
              ) : null}
              <button
                type="button"
                onClick={openOfferedClassesModal}
                disabled={isSchemeLocked || classes.length === 0}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#0F294A]/30 bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {classDuplicates.duplicateGroupCount > 0 && offeredClassIds === null
                  ? `Hide Duplicate Classes (${classDuplicates.duplicateGroupCount})`
                  : 'Select Offered Classes'}
              </button>
            </div>
          </div>

          {visibleClassDuplicates.duplicateGroupCount > 0 && !classMergeModel.enabled ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Detected {visibleClassDuplicates.duplicateGroupCount} group(s) of classes with similar spellings (e.g. &ldquo;Pre Medical&rdquo; vs &ldquo;Pre-Medical&rdquo;).
              </span>
              {!isSchemeLocked ? (
                <button
                  type="button"
                  onClick={() => {
                    const nextPrefs: CollegeClassMergePrefs = {
                      enabled: true,
                      applyToPdfs: Boolean(classMergePrefs.applyToPdfs),
                      primaryByKey: { ...classMergePrefs.primaryByKey },
                      labelByKey: { ...classMergePrefs.labelByKey },
                    };
                    saveCollegeClassMergePrefs(currentUser.college_id, nextPrefs);
                    setClassMergePrefs(nextPrefs);
                    setFeedback(
                      `Merged ${visibleClassDuplicates.duplicateGroupCount} duplicate spelling group(s) virtually on your portal. Historical marks and submitted records remain completely untouched.`
                    );
                  }}
                  className="font-semibold underline hover:text-amber-950"
                >
                  Auto-merge spellings
                </button>
              ) : null}
            </div>
          ) : classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Virtual spelling merge is active for {classMergeModel.duplicateGroups.length} duplicate group(s). Historical submitted records keep their original class IDs safely.
              </span>
              <label className="inline-flex items-center gap-1.5 font-semibold text-emerald-950 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={Boolean(classMergePrefs.applyToPdfs)}
                  onChange={(e) => {
                    const nextPrefs: CollegeClassMergePrefs = {
                      ...classMergePrefs,
                      applyToPdfs: e.target.checked,
                    };
                    saveCollegeClassMergePrefs(currentUser.college_id, nextPrefs);
                    setClassMergePrefs(nextPrefs);
                  }}
                  className="h-3.5 w-3.5 accent-[#15803D]"
                />
                Normalized PDF labels
              </label>
            </div>
          ) : null}

          {deduplicatedCollegeClasses.length === 0 ? (
            <p className="text-sm text-slate-500">
              {classes.length === 0
                ? 'No active classes available.'
                : 'No classes are selected for your college yet. Click "Select Offered Classes" above to pick the classes taught here.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 pr-4">Class Code</th>
                    <th className="py-3 px-4">Class Name</th>
                    <th className="py-3 px-4">Year Level</th>
                    <th className="py-3 px-4">Program Group</th>
                    <th className="py-3 px-4 text-right">Assignments</th>
                    <th className="py-3 pl-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {deduplicatedCollegeClasses.map((c) => {
                    const count = c.total_usage;
                    const isDup =
                      !classMergeModel.enabled && visibleClassDuplicates.duplicateIds.has(c.class_id);
                    return (
                      <tr key={c.canonical_key} className="hover:bg-slate-50/70">
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700">{c.class_code}</td>
                        <td className="py-3 px-4">
                          <span className="font-medium text-slate-900">{c.display_name}</span>
                          {c.is_merged ? (
                            <span className="block text-[11px] text-slate-500 mt-0.5">
                              Merged {c.merged_count} spellings: {c.member_names.join(', ')}
                            </span>
                          ) : isDup ? (
                            <span className="ml-2 text-[11px] font-medium text-amber-700">
                              Duplicate spelling
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {c.year_level === 2 ? 'Second Year (Part-II)' : 'First Year (Part-I)'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">{c.program_group || 'General'}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700">
                          {count > 0 ? count : '—'}
                        </td>
                        <td className="py-3 pl-4 text-right whitespace-nowrap">
                          {count === 0 && !isSchemeLocked ? (
                            <button
                              type="button"
                              onClick={() => {
                                const memberSet = new Set(c.member_ids);
                                const base =
                                  readCollegeOfferedClassIds(currentUser.college_id) ??
                                  classes.map((cls) => cls.class_id);
                                const next = base.filter((id) => !memberSet.has(id));
                                saveCollegeOfferedClassIds(currentUser.college_id, next);
                                setOfferedClassIds(next);
                                setFeedback(
                                  `Hidden "${c.display_name}" on your college portal only. Click "Classes" anytime to restore it.`
                                );
                              }}
                              title="Hide this class from your college portal (does not delete it)"
                              className="min-h-[32px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                              Hide
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {count > 0 ? 'In use' : 'Locked'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* Add / Edit Subject Modal */}
      {subjectModalOpen ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingSubject ? `Edit Subject · ${editingSubject.subject_code}` : 'Add New Subject'}
              </h3>
              <button
                type="button"
                onClick={() => setSubjectModalOpen(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSubject} className="mt-4 space-y-3">
              {subjectModalError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {subjectModalError}
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Subject Code *</label>
                  <input
                    type="text"
                    required
                    value={subjectForm.subject_code}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, subject_code: e.target.value }))}
                    placeholder="e.g. PHY-101"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Subject Name *</label>
                  <input
                    type="text"
                    required
                    value={subjectForm.subject_name}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, subject_name: e.target.value }))}
                    placeholder="e.g. Physics"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Academic Stream</label>
                <input
                  type="text"
                  list="hed-subject-streams"
                  value={subjectForm.stream}
                  onChange={(e) => setSubjectForm((p) => ({ ...p, stream: e.target.value }))}
                  placeholder="e.g. Science / Humanities"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <datalist id="hed-subject-streams">
                  {STREAM_PRESETS.map((st) => (
                    <option key={st} value={st} />
                  ))}
                </datalist>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Max Marks *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={subjectForm.default_max_marks}
                    onChange={(e) =>
                      setSubjectForm((p) => ({ ...p, default_max_marks: Number(e.target.value) }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Pass Marks *</label>
                  <input
                    type="number"
                    min={0}
                    max={subjectForm.default_max_marks}
                    required
                    value={subjectForm.default_pass_marks}
                    onChange={(e) =>
                      setSubjectForm((p) => ({ ...p, default_pass_marks: Number(e.target.value) }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Grading Mode</label>
                  <select
                    value={subjectForm.grading_mode}
                    onChange={(e) =>
                      setSubjectForm((p) => ({
                        ...p,
                        grading_mode: e.target.value as 'MARKS' | 'PASS_FAIL',
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="MARKS">Marks Entry</option>
                    <option value="PASS_FAIL">Pass / Fail Only</option>
                  </select>
                </div>
              </div>

              {editingSubject ? (
                <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={subjectForm.sync_active_exams}
                    onChange={(e) =>
                      setSubjectForm((p) => ({ ...p, sync_active_exams: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-[#0F294A]"
                  />
                  <span>
                    <strong className="font-semibold text-slate-900">
                      Sync updated marks &amp; grading mode to Active / Draft examinations
                    </strong>
                    <span className="block text-[11px] text-slate-500 mt-0.5">
                      Updates existing teacher mark sheets (such as Max {subjectForm.default_max_marks} / Pass{' '}
                      {subjectForm.default_pass_marks}) without disturbing approved sheets or entered scores.
                    </span>
                  </span>
                </label>
              ) : null}

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSubjectModalOpen(false)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={subjectSaving}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                >
                  {subjectSaving ? 'Saving...' : editingSubject ? 'Save Changes' : 'Create Subject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Assign Subject Modal */}
      {assignModalOpen ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Assign Subject to Teacher</h3>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
                aria-label="Close assignment modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignment} className="mt-4 space-y-3">
              {assignModalError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {assignModalError}
                </div>
              ) : null}

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">Subject *</label>
                  {selectedAssignClassScheme?.hasConfiguredSubjects ? (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAllAssignSubjects}
                        onChange={(e) => setShowAllAssignSubjects(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0F294A]"
                      />
                      Show all subjects ({assignableSubjects.length})
                    </label>
                  ) : null}
                </div>
                <select
                  required
                  value={assignForm.subject_id}
                  onChange={(e) => setAssignForm((p) => ({ ...p, subject_id: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Subject</option>
                  {assignModalSubjectOptions.map((s) => (
                    <option key={s.subject_id} value={s.subject_id}>
                      {s.subject_code} - {s.subject_name}
                    </option>
                  ))}
                </select>
                {selectedAssignClassScheme?.hasConfiguredSubjects && !showAllAssignSubjects ? (
                  <p className="mt-1 text-[11px] text-[#15803D]">
                    Filtered to <span className="font-semibold">{selectedAssignClassScheme.label}</span> scheme ({assignModalSubjectOptions.length} subject(s)). Check &ldquo;Show all subjects&rdquo; to pick outside the scheme.
                  </p>
                ) : offeredSubjectIds !== null ? (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Showing only your college&apos;s {collegeSubjects.length} selected offered subject(s).
                  </p>
                ) : null}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Teacher *</label>
                <select
                  required
                  value={assignForm.teacher_id}
                  onChange={(e) => setAssignForm((p) => ({ ...p, teacher_id: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Teacher</option>
                  {activeTeachers.map((t) => (
                    <option key={t.teacher_id} value={t.teacher_id}>
                      {t.full_name} ({t.username})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-medium text-slate-700">Class *</label>
                    <button
                      type="button"
                      onClick={openOfferedClassesModal}
                      className="text-[11px] font-semibold text-[#0F294A] hover:underline"
                    >
                      Hide duplicates
                    </button>
                  </div>
                  <select
                    required
                    value={assignForm.class_id}
                    onChange={(e) => {
                      const nextClassId = e.target.value;
                      const nextCls = classes.find((c) => c.class_id === nextClassId) || null;
                      const nextScheme = resolveSchemeForClass(scheme, nextCls, subjects);
                      setAssignForm((p) => {
                        const keepSub =
                          showAllAssignSubjects ||
                          !nextScheme?.hasConfiguredSubjects ||
                          nextScheme.subjectIds.includes(p.subject_id);
                        return {
                          ...p,
                          class_id: nextClassId,
                          subject_id: keepSub ? p.subject_id : nextScheme.subjectIds[0] || p.subject_id,
                        };
                      });
                    }}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Class</option>
                    {assignableClassOptions.map((c) => {
                      const isDup =
                        !classMergeModel.enabled && assignableClassDuplicates.duplicateIds.has(c.class_id);
                      const suffix = c.is_merged
                        ? ` · ${c.merged_count} spellings merged`
                        : isDup
                          ? ` · ${c.class_code}${c.total_usage > 0 ? `, ${c.total_usage} used` : ''}`
                          : '';
                      return (
                        <option key={c.canonical_key} value={c.class_id}>
                          {c.display_name} (Year {c.year_level}){suffix}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session *</label>
                  <input
                    type="text"
                    required
                    value={assignForm.academic_session}
                    onChange={(e) => setAssignForm((p) => ({ ...p, academic_session: e.target.value }))}
                    placeholder="2026-2027"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Section / Group (Optional)</label>
                <input
                  type="text"
                  value={assignForm.section_name}
                  onChange={(e) => setAssignForm((p) => ({ ...p, section_name: e.target.value }))}
                  placeholder="e.g. Section A, Morning"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {duplicateAssignMatch ? (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  Duplicate active assignment detected: {duplicateAssignMatch.teacher_name} is already assigned to{' '}
                  {duplicateAssignMatch.subject_name} ({duplicateAssignMatch.class_name}) for session{' '}
                  {assignForm.academic_session}.
                </p>
              ) : similarClassAssignWarning ? (
                <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Possible duplicate class spelling: {similarClassAssignWarning.teacher_name} is already assigned to{' '}
                  {similarClassAssignWarning.subject_name} in &ldquo;{similarClassAssignWarning.class_name}&rdquo; for session{' '}
                  {assignForm.academic_session}. Verify before saving.
                </p>
              ) : null}

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignSaving || Boolean(duplicateAssignMatch)}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                >
                  {assignSaving ? 'Assigning...' : 'Save Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Select Offered Subjects Modal (Per-College Filter — Non-Destructive) */}
      {offeredModalOpen ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col p-6">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Select Subjects Offered in Your College
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Check only the subjects taught at your college. Unchecked subjects are simply hidden on your portal — nothing is deleted and other colleges are never affected.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOfferedModalOpen(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 shrink-0"
                aria-label="Close offered subjects selector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={offeredSearch}
                  onChange={(e) => setOfferedSearch(e.target.value)}
                  placeholder="Search subject name, code, or stream..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
                />
              </div>
              <select
                value={offeredStreamFilter}
                onChange={(e) => setOfferedStreamFilter(e.target.value)}
                aria-label="Filter subjects by stream"
                className="min-h-[38px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Streams</option>
                {availableStreams.map((stream) => (
                  <option key={stream} value={stream}>
                    {stream}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700 font-mono tabular-nums">
                {offeredDraftIds.length} of {subjects.length} selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const visibleIds = offeredModalSubjects.map((s) => s.subject_id);
                    setOfferedDraftIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                  }}
                  className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Select Visible
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const assignedIds = Array.from(assignedSubjectIds);
                    setOfferedDraftIds(assignedIds);
                  }}
                  className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Keep Assigned Only ({assignedSubjectIds.size})
                </button>
                <button
                  type="button"
                  onClick={() => setOfferedDraftIds([])}
                  className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="mt-3 flex-1 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {offeredModalSubjects.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No subjects match your search.
                </p>
              ) : (
                offeredModalSubjects.map((sub) => {
                  const isChecked = offeredDraftIds.includes(sub.subject_id);
                  const isAssigned = assignedSubjectIds.has(sub.subject_id);
                  return (
                    <label
                      key={sub.subject_id}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer text-xs ${
                        isChecked ? 'bg-emerald-50/40' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            setOfferedDraftIds((prev) =>
                              e.target.checked
                                ? [...prev, sub.subject_id]
                                : prev.filter((id) => id !== sub.subject_id)
                            );
                          }}
                          className="h-4 w-4 accent-[#15803D] shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="font-medium text-slate-900 block truncate">
                            {sub.subject_name}
                          </span>
                          <span className="text-[11px] text-slate-500 font-mono">
                            {sub.subject_code} · {sub.stream || 'General'} · Max {sub.default_max_marks}
                          </span>
                        </span>
                      </span>
                      {isAssigned ? (
                        <span className="text-[11px] font-medium text-[#15803D] shrink-0">
                          Assigned
                        </span>
                      ) : null}
                    </label>
                  );
                })
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              {offeredSubjectIds !== null ? (
                <button
                  type="button"
                  onClick={handleResetOfferedSubjects}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  Show All District Subjects
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Existing assignments &amp; marks remain completely untouched.
                </span>
              )}
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setOfferedModalOpen(false)}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveOfferedSubjects}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534]"
                >
                  Save Offered Subjects ({offeredDraftIds.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Select Offered Classes Modal (Per-College Filter & Duplicate Cleaner — Non-Destructive) */}
      {offeredClassesModalOpen ? (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col p-6">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Normalize, Merge &amp; Select College Classes
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Merge spelling variants (such as &ldquo;Pre Medical&rdquo;, &ldquo;Pre Madical&rdquo;, and &ldquo;F.Sc Pre-Medical&rdquo;) into one clean name across your portal — historical marks, assignments, and student IDs are never modified.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOfferedClassesModalOpen(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 shrink-0"
                aria-label="Close offered classes selector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {draftMergeModel.duplicateGroups.length > 0 ? (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Merge Duplicate Spellings Virtually ({draftMergeModel.duplicateGroups.length} group(s) detected)
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Collapses spelling variants into one standardized display label and routes new assignments to your chosen primary class without changing historical records.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftMergePrefs.enabled}
                    onChange={(e) =>
                      setDraftMergePrefs((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                    className="h-4 w-4 mt-0.5 accent-[#15803D] shrink-0"
                  />
                </label>

                {draftMergePrefs.enabled ? (
                  <div className="max-h-40 overflow-y-auto space-y-2 pr-1">
                    {draftMergeModel.duplicateGroups.map((grp) => (
                      <div
                        key={grp.canonical_key}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 text-xs"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <span className="text-[11px] font-medium text-slate-500 shrink-0">
                              Year {grp.year_level} label:
                            </span>
                            <input
                              type="text"
                              value={draftMergePrefs.labelByKey[grp.canonical_key] ?? grp.default_label}
                              onChange={(e) =>
                                setDraftMergePrefs((prev) => ({
                                  ...prev,
                                  labelByKey: {
                                    ...prev.labelByKey,
                                    [grp.canonical_key]: e.target.value,
                                  },
                                }))
                              }
                              className="flex-1 min-w-0 px-2 py-1 text-xs font-medium text-slate-900 border border-slate-300 rounded"
                            />
                          </div>
                          <span className="text-[11px] text-slate-500 shrink-0 font-mono">
                            {grp.members.length} variants · {grp.total_usage} used
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          {grp.members.map((m) => {
                            const count = assignmentCountByClassId.get(m.class_id) || 0;
                            const isPrimary = grp.primary_class_id === m.class_id;
                            return (
                              <label
                                key={m.class_id}
                                className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                              >
                                <input
                                  type="radio"
                                  name={`primary-${grp.canonical_key}`}
                                  checked={isPrimary}
                                  onChange={() =>
                                    setDraftMergePrefs((prev) => ({
                                      ...prev,
                                      primaryByKey: {
                                        ...prev.primaryByKey,
                                        [grp.canonical_key]: m.class_id,
                                      },
                                    }))
                                  }
                                  className="accent-[#0F294A]"
                                />
                                <span className={isPrimary ? 'font-semibold text-[#0F294A]' : ''}>
                                  {m.class_name}
                                </span>
                                {count > 0 ? (
                                  <span className="text-[#15803D]">({count})</span>
                                ) : null}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="mt-4 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={offeredClassSearch}
                  onChange={(e) => setOfferedClassSearch(e.target.value)}
                  placeholder="Search class name, code, or program..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
                />
              </div>
              <select
                value={offeredClassYearFilter}
                onChange={(e) => setOfferedClassYearFilter(e.target.value as 'ALL' | '1' | '2')}
                aria-label="Filter classes by year"
                className="min-h-[38px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Years</option>
                <option value="1">First Year (Part-I)</option>
                <option value="2">Second Year (Part-II)</option>
              </select>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700 font-mono tabular-nums">
                {offeredClassDraftIds.length} of {classes.length} selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {classDuplicates.duplicateGroupCount > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setOfferedClassDraftIds(
                          recommendUniqueClassIds(classes, assignmentCountByClassId)
                        )
                      }
                      className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Auto-Hide Duplicates
                    </button>
                    <button
                      type="button"
                      onClick={() => setOfferedClassDuplicatesOnly((v) => !v)}
                      className={`px-2.5 py-1 rounded border font-medium ${
                        offeredClassDuplicatesOnly
                          ? 'border-[#0F294A] bg-[#0F294A] text-white'
                          : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Duplicates Only ({classDuplicates.duplicateIds.size})
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    const visibleIds = offeredModalClasses.map((c) => c.class_id);
                    setOfferedClassDraftIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                  }}
                  className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Select Visible
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOfferedClassDraftIds(Array.from(assignmentCountByClassId.keys()));
                  }}
                  className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Keep Assigned Only ({assignmentCountByClassId.size})
                </button>
                <button
                  type="button"
                  onClick={() => setOfferedClassDraftIds([])}
                  className="px-2.5 py-1 rounded border border-slate-300 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="mt-3 flex-1 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {offeredModalClasses.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No classes match your filter.
                </p>
              ) : (
                offeredModalClasses.map((cls) => {
                  const isChecked = offeredClassDraftIds.includes(cls.class_id);
                  const assignCount = assignmentCountByClassId.get(cls.class_id) || 0;
                  const isDup = classDuplicates.duplicateIds.has(cls.class_id);
                  return (
                    <label
                      key={cls.class_id}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer text-xs ${
                        isChecked ? 'bg-emerald-50/40' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            setOfferedClassDraftIds((prev) =>
                              e.target.checked
                                ? [...prev, cls.class_id]
                                : prev.filter((id) => id !== cls.class_id)
                            );
                          }}
                          className="h-4 w-4 accent-[#15803D] shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="font-medium text-slate-900 block truncate">
                            {cls.class_name}
                          </span>
                          <span className="text-[11px] text-slate-500 font-mono">
                            {cls.class_code} · Year {cls.year_level} · {cls.program_group || 'General'}
                          </span>
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0 text-[11px]">
                        {isDup ? (
                          <span className="font-medium text-amber-700">Duplicate spelling</span>
                        ) : null}
                        {assignCount > 0 ? (
                          <span className="font-medium text-[#15803D]">
                            Assigned ({assignCount})
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              {offeredClassIds !== null ? (
                <button
                  type="button"
                  onClick={handleResetOfferedClasses}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  Show All District Classes
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Existing assignments, students &amp; marks remain completely untouched.
                </span>
              )}
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setOfferedClassesModalOpen(false)}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveOfferedClasses}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534]"
                >
                  Save Offered Classes ({offeredClassDraftIds.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {deleteAssignmentTarget ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Delete Class Assignment</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {deleteAssignmentTarget.teacher_name} · {deleteAssignmentTarget.subject_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteAssignmentTarget(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 shrink-0"
                aria-label="Close delete assignment modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deleteAssignmentError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">
                {deleteAssignmentError}
              </div>
            ) : null}

            <p className="text-xs text-slate-600 leading-relaxed">
              This removes <strong>{deleteAssignmentTarget.subject_name}</strong> (
              {classMergeModel.getDisplayName(
                deleteAssignmentTarget.class_id,
                deleteAssignmentTarget.class_name
              )}
              {deleteAssignmentTarget.section_name ? ` · Sec ${deleteAssignmentTarget.section_name}` : ''}
              ) <strong>only from {deleteAssignmentTarget.teacher_name}</strong> — the class and students stay safely in the database. Deletion is automatically blocked if marks have been saved or submitted.
            </p>

            <div className="pt-3 flex flex-wrap justify-end gap-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteAssignmentTarget(null)}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              {deleteAssignmentError && deleteAssignmentTarget.is_active ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = deleteAssignmentTarget;
                    setDeleteAssignmentTarget(null);
                    void handleToggleAssignment(target);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-700 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  Deactivate Instead
                </button>
              ) : null}
              <button
                type="button"
                disabled={deletingAssignment}
                onClick={() => void handleConfirmDeleteAssignment()}
                className="relative overflow-hidden min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-65"
              >
                {deletingAssignment ? <ButtonProgressFill tone="red" /> : null}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  {deletingAssignment ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  {deletingAssignment ? 'Removing...' : 'Remove from Teacher'}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <AssignmentRosterModal
        assignment={rosterAssignment}
        classes={classes}
        subjects={subjects}
        onClose={() => setRosterAssignment(null)}
        onChanged={() => void loadAll()}
      />
    </div>
  );
}
