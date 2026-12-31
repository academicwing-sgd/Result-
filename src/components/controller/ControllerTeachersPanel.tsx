import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  BookOpen,
  Edit3,
  KeyRound,
  Loader2,
  Plus,
  Search,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ButtonProgressFill } from '../common/ActionProgressBar';
import {
  filterSubjectsForCollege,
  includeCollegeOfferedSubjectId,
  OFFERED_SUBJECTS_EVENT,
  readCollegeOfferedSubjectIds,
} from '../../utils/collegeSubjectsFilter';
import {
  analyzeClassDuplicates,
  buildClassMergeModel,
  filterClassesForCollege,
  findSimilarClassAssignmentWarning,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  readCollegeOfferedClassIds,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import { BulkImportTeachersModal } from './BulkImportTeachersModal';
import { AssignmentRosterModal } from './AssignmentRosterModal';
import { QuickAssignClassesPanel } from './QuickAssignClassesPanel';
import { ClassTeacherMappingMatrix } from './ClassTeacherMappingMatrix';
import { normalizeSectionToken } from '../../utils/teacherRosterFilter';
import {
  ACADEMIC_SCHEME_EVENT,
  readCachedAcademicScheme,
  resolveSchemeForClass,
  writeCachedAcademicScheme,
} from '../../utils/academicScheme';
import type {
  AcademicSchemeState,
  AuthUser,
  ClassRecord,
  ControllerTeacherRecord,
  StudentRecord,
  SubjectRecord,
  TeacherActivityResponse,
  TeacherAssignmentRecord,
} from '../../types/domain';

interface ControllerTeachersPanelProps {
  currentUser: AuthUser;
}

export function ControllerTeachersPanel({ currentUser }: ControllerTeachersPanelProps) {
  const [subTab, setSubTab] = useState<'teachers' | 'assignments'>('teachers');
  const [teachers, setTeachers] = useState<ControllerTeacherRecord[]>([]);
  const [assignments, setAssignments] = useState<TeacherAssignmentRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Create Teacher Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [createForm, setCreateForm] = useState({
    username: '',
    password: '',
    full_name: '',
    email: '',
    phone: '',
    employee_code: '',
    designation: 'Lecturer',
    department: '',
    qualification: '',
  });
  const [submitting, setSubmitting] = useState(false);

  // Edit Teacher Modal
  const [editTeacher, setEditTeacher] = useState<ControllerTeacherRecord | null>(null);
  const [editForm, setEditForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    employee_code: '',
    designation: 'Lecturer',
    department: '',
    qualification: '',
  });

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<ControllerTeacherRecord | null>(null);
  const [newTempPassword, setNewTempPassword] = useState('');

  // Teacher Activity Drawer/Modal
  const [activityData, setActivityData] = useState<TeacherActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);

  // Delete Faculty Modal
  const [deleteTarget, setDeleteTarget] = useState<ControllerTeacherRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);

  // Subject Assignment Form
  const [assignForm, setAssignForm] = useState({
    teacher_id: '',
    class_id: '',
    subject_id: '',
    academic_session: '2026-2027',
    section_name: '',
    is_active: true,
  });

  // Assignment Matrix instant search & filters
  const [matrixSearch, setMatrixSearch] = useState('');
  const [matrixClassFilter, setMatrixClassFilter] = useState('ALL');
  const [matrixTeacherFilter, setMatrixTeacherFilter] = useState('ALL');
  const [matrixStatusFilter, setMatrixStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [matrixSessionFilter, setMatrixSessionFilter] = useState('ALL');
  const [togglingAssignmentId, setTogglingAssignmentId] = useState<string | null>(null);
  const [scheme, setScheme] = useState<AcademicSchemeState | null>(() => readCachedAcademicScheme());
  const [showAllAssignSubjects, setShowAllAssignSubjects] = useState(false);
  const [assignViewMode, setAssignViewMode] = useState<'matrix' | 'teacher' | 'manual'>('matrix');
  const [rosterAssignment, setRosterAssignment] = useState<TeacherAssignmentRecord | null>(null);
  const [deleteAssignmentTarget, setDeleteAssignmentTarget] = useState<TeacherAssignmentRecord | null>(null);
  const [deletingAssignment, setDeletingAssignment] = useState(false);
  const [deleteAssignmentError, setDeleteAssignmentError] = useState<string | null>(null);

  // Add Subject Modal
  const [showAddSubjectModal, setShowAddSubjectModal] = useState(false);
  const [subjectSaving, setSubjectSaving] = useState(false);
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [subjectForm, setSubjectForm] = useState({
    subject_code: '',
    subject_name: '',
    stream: 'Science',
    default_max_marks: 100,
    default_pass_marks: 33,
    grading_mode: 'MARKS' as 'MARKS' | 'PASS_FAIL',
  });

  async function loadAll() {
    setLoading(true);
    try {
      const [tList, aList, cList, sList, stList] = await Promise.all([
        apiClient.listCollegeTeachers(),
        apiClient.listTeacherAssignments(),
        apiClient.listClasses(),
        apiClient.listSubjects(),
        apiClient.listCollegeStudents().catch(() => [] as StudentRecord[]),
      ]);
      setTeachers(tList);
      setAssignments(aList);
      setClasses(cList);
      setSubjects(sList);
      setStudents(stList);
      setError(null);
      if (!assignForm.teacher_id && tList.length > 0) {
        const firstActive = tList.find((t) => t.is_active) || tList[0];
        setAssignForm((prev) => ({ ...prev, teacher_id: firstActive.teacher_id }));
      }
      if (!assignForm.class_id && cList.length > 0) {
        const savedClasses = readCollegeOfferedClassIds(currentUser.college_id);
        const preferred = filterClassesForCollege(cList, savedClasses);
        setAssignForm((prev) => ({
          ...prev,
          class_id: preferred[0]?.class_id || cList[0].class_id,
        }));
      }
      if (!assignForm.subject_id && sList.length > 0) {
        setAssignForm((prev) => ({ ...prev, subject_id: sList[0].subject_id }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load teachers and assignments.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    apiClient
      .getAcademicScheme()
      .then((s) => {
        setScheme(s);
        writeCachedAcademicScheme(s);
      })
      .catch(() => {
        setScheme(readCachedAcademicScheme());
      });
    const onSchemeChange = (evt: Event) => {
      const detail = (evt as CustomEvent<AcademicSchemeState>).detail;
      if (detail) setScheme(detail);
    };
    window.addEventListener(ACADEMIC_SCHEME_EVENT, onSchemeChange);
    return () => window.removeEventListener(ACADEMIC_SCHEME_EVENT, onSchemeChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.college_id]);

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
    return () => window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
  }, [currentUser.college_id]);

  const assignmentCountByClassId = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assignments) {
      if (a.is_active) map.set(a.class_id, (map.get(a.class_id) || 0) + 1);
    }
    return map;
  }, [assignments]);

  const classMergeModel = useMemo(
    () => buildClassMergeModel(classes, classMergePrefs, assignmentCountByClassId),
    [classes, classMergePrefs, assignmentCountByClassId]
  );

  const assignableClasses = useMemo(() => {
    return filterClassesForCollege(
      classes,
      offeredClassIds,
      assignForm.class_id ? [assignForm.class_id] : undefined
    );
  }, [classes, offeredClassIds, assignForm.class_id]);

  const assignableClassDuplicates = useMemo(
    () => analyzeClassDuplicates(assignableClasses),
    [assignableClasses]
  );

  const assignableClassOptions = useMemo(
    () => classMergeModel.deduplicateClasses(assignableClasses, assignmentCountByClassId),
    [classMergeModel, assignableClasses, assignmentCountByClassId]
  );

  useEffect(() => {
    if (!classMergeModel.enabled || !assignForm.class_id) return;
    const primaryId = classMergeModel.primaryClassIdByClassId.get(assignForm.class_id);
    if (primaryId && primaryId !== assignForm.class_id) {
      setAssignForm((prev) => ({ ...prev, class_id: primaryId }));
    }
  }, [classMergeModel, assignForm.class_id]);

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
  }, [assignForm.class_id, classes, scheme, subjects]);

  const assignFormSubjectOptions = useMemo(() => {
    if (showAllAssignSubjects || !selectedAssignClassScheme?.hasConfiguredSubjects) {
      return assignableSubjects;
    }
    const allowed = new Set(selectedAssignClassScheme.subjectIds);
    const filtered = assignableSubjects.filter(
      (s) => allowed.has(s.subject_id) || s.subject_id === assignForm.subject_id
    );
    return filtered.length > 0 ? filtered : assignableSubjects;
  }, [assignableSubjects, showAllAssignSubjects, selectedAssignClassScheme, assignForm.subject_id]);

  const filteredTeachers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter(
      (t) =>
        t.full_name.toLowerCase().includes(q) ||
        t.username.toLowerCase().includes(q) ||
        t.department.toLowerCase().includes(q) ||
        t.employee_code.toLowerCase().includes(q) ||
        t.assignments.some(
          (a) =>
            a.subject_name.toLowerCase().includes(q) ||
            a.class_name.toLowerCase().includes(q) ||
            classMergeModel.getDisplayName(a.class_id, a.class_name).toLowerCase().includes(q)
        )
    );
  }, [teachers, search, classMergeModel]);

  const assignmentSessions = useMemo(() => {
    const set = new Set<string>();
    for (const a of assignments) {
      if (a.academic_session) set.add(a.academic_session);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [assignments]);

  const matrixClassOptions = useMemo(() => {
    const usedIds = new Set(assignments.map((a) => a.class_id));
    const relevantClasses = classes.filter((c) => usedIds.has(c.class_id));
    return classMergeModel.deduplicateClasses(relevantClasses, assignmentCountByClassId);
  }, [assignments, classes, classMergeModel, assignmentCountByClassId]);

  const matrixTeacherOptions = useMemo(() => {
    const seen = new Map<string, { teacher_id: string; teacher_name: string }>();
    for (const a of assignments) {
      if (!seen.has(a.teacher_id)) {
        seen.set(a.teacher_id, { teacher_id: a.teacher_id, teacher_name: a.teacher_name });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.teacher_name.localeCompare(b.teacher_name));
  }, [assignments]);

  const hasActiveMatrixFilters =
    Boolean(matrixSearch.trim()) ||
    matrixClassFilter !== 'ALL' ||
    matrixTeacherFilter !== 'ALL' ||
    matrixStatusFilter !== 'ALL' ||
    matrixSessionFilter !== 'ALL';

  const filteredAssignments = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    const allowedClassIds =
      matrixClassFilter !== 'ALL'
        ? new Set(classMergeModel.getMemberIdsForClassId(matrixClassFilter))
        : null;
    return assignments.filter((a) => {
      if (matrixStatusFilter === 'ACTIVE' && !a.is_active) return false;
      if (matrixStatusFilter === 'INACTIVE' && a.is_active) return false;
      if (matrixTeacherFilter !== 'ALL' && a.teacher_id !== matrixTeacherFilter) return false;
      if (matrixSessionFilter !== 'ALL' && a.academic_session !== matrixSessionFilter) return false;
      if (allowedClassIds && !allowedClassIds.has(a.class_id)) return false;
      if (!q) return true;
      const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name).toLowerCase();
      return (
        a.teacher_name.toLowerCase().includes(q) ||
        a.teacher_username.toLowerCase().includes(q) ||
        a.subject_name.toLowerCase().includes(q) ||
        a.subject_code.toLowerCase().includes(q) ||
        a.class_name.toLowerCase().includes(q) ||
        displayClass.includes(q) ||
        (a.section_name || '').toLowerCase().includes(q) ||
        (a.academic_session || '').toLowerCase().includes(q)
      );
    });
  }, [
    assignments,
    matrixSearch,
    matrixClassFilter,
    matrixTeacherFilter,
    matrixStatusFilter,
    matrixSessionFilter,
    classMergeModel,
  ]);

  const existingUsernames = useMemo(
    () => new Set(teachers.map((t) => t.username.trim().toLowerCase())),
    [teachers]
  );

  const activeStudents = useMemo(
    () => students.filter((s) => s.is_active !== false),
    [students]
  );

  const sectionSuggestionsForAssignClass = useMemo(() => {
    if (!assignForm.class_id) return [] as string[];
    const seen = new Set<string>();
    for (const st of activeStudents) {
      if (st.class_id !== assignForm.class_id) continue;
      const norm = normalizeSectionToken(st.section_name);
      if (norm) seen.add(norm);
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [activeStudents, assignForm.class_id]);

  const studentCountsByAssignmentId = useMemo(() => {
    const map = new Map<string, { enrolled: number; emptyFallback: number; total: number }>();
    const byClass = new Map<string, StudentRecord[]>();
    for (const st of activeStudents) {
      let arr = byClass.get(st.class_id);
      if (!arr) {
        arr = [];
        byClass.set(st.class_id, arr);
      }
      arr.push(st);
    }
    for (const a of assignments) {
      const pool = byClass.get(a.class_id) || [];
      const aSec = normalizeSectionToken(a.section_name);
      let enrolled = 0;
      let emptyFallback = 0;
      for (const st of pool) {
        if (aSec && normalizeSectionToken(st.section_name) !== aSec) continue;
        const list = Array.isArray(st.enrolled_subject_ids)
          ? st.enrolled_subject_ids.map(String).filter(Boolean)
          : [];
        if (list.length === 0) {
          emptyFallback += 1;
        } else if (list.includes(a.subject_id)) {
          enrolled += 1;
        }
      }
      map.set(a.assignment_id, { enrolled, emptyFallback, total: enrolled + emptyFallback });
    }
    return map;
  }, [activeStudents, assignments]);

  const duplicateAssignMatch = useMemo(() => {
    if (!assignForm.is_active) return null;
    const formSec = normalizeSectionToken(assignForm.section_name);
    return (
      assignments.find(
        (a) =>
          a.is_active &&
          a.teacher_id === assignForm.teacher_id &&
          a.class_id === assignForm.class_id &&
          a.subject_id === assignForm.subject_id &&
          a.academic_session.trim() === assignForm.academic_session.trim() &&
          normalizeSectionToken(a.section_name) === formSec
      ) || null
    );
  }, [assignments, assignForm]);

  const similarClassAssignWarning = useMemo(() => {
    if (duplicateAssignMatch) return null;
    return findSimilarClassAssignmentWarning(assignments, classes, assignForm);
  }, [duplicateAssignMatch, assignments, classes, assignForm]);

  async function handleCreateTeacher(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.createUser({
        username: createForm.username,
        password: createForm.password,
        full_name: createForm.full_name,
        email: createForm.email,
        phone: createForm.phone,
        role: 'TEACHER',
        college_id: currentUser.college_id,
        employee_code: createForm.employee_code,
        designation: createForm.designation,
        department: createForm.department,
      });
      // Save qualification if provided
      const refreshed = await apiClient.listCollegeTeachers();
      const created = refreshed.find((t) => t.username === createForm.username.trim().toLowerCase());
      if (created && createForm.qualification.trim()) {
        await apiClient.updateCollegeTeacher(created.teacher_id, {
          qualification: createForm.qualification.trim(),
        });
      }
      setShowCreateModal(false);
      setCreateForm({
        username: '',
        password: '',
        full_name: '',
        email: '',
        phone: '',
        employee_code: '',
        designation: 'Lecturer',
        department: '',
        qualification: '',
      });
      setFeedback('Teacher account created. Mandatory password change is enabled for first sign-in.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create teacher account.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEditTeacher(e: FormEvent) {
    e.preventDefault();
    if (!editTeacher) return;
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.updateCollegeTeacher(editTeacher.teacher_id, editForm);
      setEditTeacher(null);
      setFeedback(`Updated profile for ${editForm.full_name}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update teacher profile.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.resetUserPassword(resetTarget.user_id, newTempPassword);
      setFeedback(
        `Temporary password updated for ${resetTarget.full_name}. Active sessions revoked and reset required at next sign-in.`
      );
      setResetTarget(null);
      setNewTempPassword('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleStatus(t: ControllerTeacherRecord) {
    setError(null);
    setFeedback(null);
    try {
      await apiClient.setUserStatus(t.user_id, !t.is_active);
      setFeedback(`Teacher ${t.full_name} is now ${!t.is_active ? 'Active' : 'Deactivated'}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change teacher status.');
    }
  }

  async function handleUnlockTeacher(t: ControllerTeacherRecord) {
    setError(null);
    setFeedback(null);
    try {
      await apiClient.unlockUser(t.user_id);
      setFeedback(`Login lockout cleared for ${t.full_name}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock teacher.');
    }
  }

  async function handleConfirmDeleteTeacher() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteModalError(null);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.deleteCollegeTeacher(deleteTarget.teacher_id);
      setDeleteTarget(null);
      setFeedback(
        `Deleted faculty member ${res.full_name}${
          res.removed_assignments > 0
            ? ` and removed ${res.removed_assignments} unused assignment(s)`
            : ''
        }. Other colleges and submitted results were not affected.`
      );
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete faculty member.';
      if (msg.toLowerCase().includes('unknown action') || msg.includes('404') || msg.includes('405')) {
        setDeleteModalError(
          'Permanent delete is not yet active on the live server. Redeploy the updated Apps Script (ControllerService.gs & Router.gs) and Cloudflare Worker, or click Deactivate Account Instead below.'
        );
      } else {
        setDeleteModalError(msg);
      }
    } finally {
      setDeleting(false);
    }
  }

  async function handleOpenActivity(t: ControllerTeacherRecord) {
    setActivityLoading(true);
    setError(null);
    try {
      const data = await apiClient.getTeacherActivity(t.teacher_id);
      setActivityData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load teacher activity.');
    } finally {
      setActivityLoading(false);
    }
  }

  async function handleCreateAssignment(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.createTeacherAssignment({
        teacher_id: assignForm.teacher_id,
        class_id: assignForm.class_id,
        subject_id: assignForm.subject_id,
        academic_session: assignForm.academic_session,
        section_name: assignForm.section_name,
        is_active: assignForm.is_active,
      });
      setAssignForm((prev) => ({ ...prev, section_name: '' }));
      setFeedback('Subject and class assignment saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign subject.');
    } finally {
      setSubmitting(false);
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
      setTeachers((prev) =>
        prev.map((t) =>
          t.teacher_id === a.teacher_id
            ? {
                ...t,
                assignments: t.assignments.map((item) =>
                  item.assignment_id === a.assignment_id
                    ? { ...item, is_active: nextActive }
                    : item
                ),
              }
            : t
        )
      );
      const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name);
      setFeedback(
        `Assignment ${a.subject_name} (${displayClass}) ${nextActive ? 'activated' : 'deactivated'}.`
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
      setTeachers((prev) =>
        prev.map((t) =>
          t.teacher_id === target.teacher_id
            ? { ...t, assignments: t.assignments.filter((item) => item.assignment_id !== target.assignment_id) }
            : t
        )
      );
      setDeleteAssignmentTarget(null);
      const displayClass = classMergeModel.getDisplayName(target.class_id, target.class_name);
      const secText = target.section_name ? ` · Sec ${target.section_name}` : '';
      setFeedback(
        `Permanently deleted ${res.subject_name} (${displayClass}${secText}) from ${res.teacher_name}. You can now assign it to the correct teacher.`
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

  function openAddSubjectModal() {
    setSubjectError(null);
    setShowAddSubjectModal(true);
  }

  async function handleCreateSubject(e: FormEvent) {
    e.preventDefault();
    setSubjectSaving(true);
    setSubjectError(null);
    setError(null);
    setFeedback(null);
    try {
      const created = await apiClient.createSubject({
        subject_code: subjectForm.subject_code.trim().toUpperCase(),
        subject_name: subjectForm.subject_name.trim(),
        stream: subjectForm.stream.trim() || 'General',
        default_max_marks: Number(subjectForm.default_max_marks),
        default_pass_marks: Number(subjectForm.default_pass_marks),
        grading_mode: subjectForm.grading_mode,
      });
      setSubjects((prev) =>
        [...prev, created].sort((a, b) => a.subject_code.localeCompare(b.subject_code))
      );
      includeCollegeOfferedSubjectId(currentUser.college_id, created.subject_id);
      setOfferedSubjectIds(readCollegeOfferedSubjectIds(currentUser.college_id));
      setAssignForm((prev) => ({ ...prev, subject_id: created.subject_id }));
      setSubjectForm({
        subject_code: '',
        subject_name: '',
        stream: 'Science',
        default_max_marks: 100,
        default_pass_marks: 33,
        grading_mode: 'MARKS',
      });
      setShowAddSubjectModal(false);
      setFeedback(
        `Subject ${created.subject_name} (${created.subject_code}) added and selected for assignment.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to add subject.';
      setSubjectError(
        msg.includes('FORBIDDEN')
          ? `${msg} If you are running on the live Google Apps Script backend, re-deploy GAS_BACKEND/MasterDataService.gs so College Controllers can create subjects.`
          : msg
      );
    } finally {
      setSubjectSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Teacher Accounts &amp; Subject Assignments
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Create and manage college faculty accounts, reset credentials, inspect activity, and assign multiple subjects and classes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openAddSubjectModal}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <BookOpen className="h-4 w-4 text-[#15803D]" />
              Add Subject
            </button>
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Upload className="h-4 w-4 text-[#0F294A]" />
              Bulk Upload (Excel)
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] transition-colors whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4" />
              Create Teacher
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            onClick={() => setSubTab('teachers')}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subTab === 'teachers'
                ? 'bg-[#0F294A] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Faculty Directory ({teachers.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('assignments')}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subTab === 'assignments'
                ? 'bg-[#15803D] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Subject &amp; Class Assignments ({assignments.filter((a) => a.is_active).length} Active)
          </button>
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}
      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {feedback}
        </div>
      ) : null}

      {subTab === 'teachers' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by teacher name, username, department, or subject..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
              />
            </div>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              Showing {filteredTeachers.length} of {teachers.length} teacher(s)
            </p>
          </div>

          {loading ? (
            <p className="text-sm text-slate-500 py-4">Loading teachers...</p>
          ) : filteredTeachers.length === 0 ? (
            <div className="border border-slate-200 rounded-lg p-6 text-center text-sm text-slate-600">
              No teachers found for this college yet. Click &ldquo;Create Teacher&rdquo; to add one manually or &ldquo;Bulk Upload (Excel)&rdquo; to upload from a 4-column sheet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 pr-4">Teacher &amp; Credentials</th>
                    <th className="py-3 px-4">Designation / Dept</th>
                    <th className="py-3 px-4">Assigned Subjects &amp; Classes</th>
                    <th className="py-3 px-4">Status &amp; Activity</th>
                    <th className="py-3 pl-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredTeachers.map((t) => {
                    const isLocked = Boolean(t.locked_until && new Date(t.locked_until).getTime() > Date.now());
                    const activeAssigns = t.assignments.filter((a) => a.is_active);
                    return (
                      <tr key={t.teacher_id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3.5 pr-4">
                          <p className="font-semibold text-slate-900">{t.full_name}</p>
                          <p className="text-xs font-mono text-slate-500 mt-0.5">
                            {t.username}
                            {t.employee_code ? ` · ${t.employee_code}` : ''}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {t.phone || '—'} {t.email ? `· ${t.email}` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="text-slate-800 font-medium">{t.designation || 'Lecturer'}</p>
                          <p className="text-xs text-slate-500">{t.department || 'General'}</p>
                          {t.qualification ? (
                            <p className="text-xs text-slate-500 mt-0.5">{t.qualification}</p>
                          ) : null}
                        </td>
                        <td className="py-3.5 px-4 max-w-xs">
                          {activeAssigns.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {activeAssigns.map((a) => {
                                const displayClass = classMergeModel.getDisplayName(
                                  a.class_id,
                                  a.class_name
                                );
                                return (
                                  <button
                                    key={a.assignment_id}
                                    type="button"
                                    onClick={() => {
                                      const full = assignments.find(
                                        (item) => item.assignment_id === a.assignment_id
                                      );
                                      if (full) {
                                        setRosterAssignment(full);
                                      } else {
                                        setRosterAssignment({
                                          assignment_id: a.assignment_id,
                                          college_id: t.college_id,
                                          teacher_id: t.teacher_id,
                                          teacher_name: t.full_name,
                                          teacher_username: t.username,
                                          subject_id: a.subject_id,
                                          subject_code: a.subject_code,
                                          subject_name: a.subject_name,
                                          class_id: a.class_id,
                                          class_code:
                                            classes.find((c) => c.class_id === a.class_id)?.class_code || '',
                                          class_name: a.class_name,
                                          year_level: a.year_level,
                                          academic_session: a.academic_session,
                                          section_name: a.section_name,
                                          assigned_by: '',
                                          is_active: a.is_active,
                                          created_at: '',
                                        });
                                      }
                                    }}
                                    title="Click to inspect & manage students on this teacher's assigned list"
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-slate-100 text-slate-800 border border-slate-200 rounded hover:border-[#0F294A] hover:bg-slate-200/70 transition-colors"
                                  >
                                    {a.subject_code || a.subject_name} · {displayClass}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">No active subjects assigned</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 text-xs font-medium border rounded ${
                                t.is_active
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {t.is_active ? 'Active' : 'Inactive'}
                            </span>
                            {t.must_change_password ? (
                              <span className="px-2 py-0.5 text-xs font-medium border rounded bg-amber-50 text-amber-800 border-amber-200">
                                Temp Password
                              </span>
                            ) : null}
                            {isLocked ? (
                              <span className="px-2 py-0.5 text-xs font-medium border rounded bg-red-50 text-red-800 border-red-200">
                                Locked
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1.5 text-xs text-slate-500 font-mono">
                            {t.last_login_at
                              ? `Last login: ${new Date(t.last_login_at).toLocaleDateString('en-PK')}`
                              : 'Never signed in'}
                          </p>
                          <p className="text-xs text-slate-500 font-mono tabular-nums">
                            Submissions: {t.submitted_count}/{t.recent_submissions_count}
                          </p>
                        </td>
                        <td className="py-3.5 pl-4 text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {t.is_active ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setAssignForm((prev) => ({ ...prev, teacher_id: t.teacher_id }));
                                  setAssignViewMode('teacher');
                                  setSubTab('assignments');
                                }}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#15803D] bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100"
                              >
                                <BookOpen className="h-3.5 w-3.5" />
                                Assign
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => {
                                setEditTeacher(t);
                                setEditForm({
                                  full_name: t.full_name,
                                  email: t.email,
                                  phone: t.phone,
                                  employee_code: t.employee_code,
                                  designation: t.designation,
                                  department: t.department,
                                  qualification: t.qualification,
                                });
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(t);
                                setNewTempPassword('');
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              Reset
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleOpenActivity(t)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Activity className="h-3.5 w-3.5" />
                              Activity
                            </button>
                            {isLocked ? (
                              <button
                                type="button"
                                onClick={() => void handleUnlockTeacher(t)}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-xs font-medium text-amber-800 hover:bg-amber-100"
                              >
                                <Unlock className="h-3.5 w-3.5" />
                                Unlock
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => void handleToggleStatus(t)}
                              className={`min-h-[34px] px-2.5 py-1 rounded border text-xs font-medium ${
                                t.is_active
                                  ? 'border-amber-200 text-amber-800 hover:bg-amber-50'
                                  : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                              }`}
                            >
                              {t.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteModalError(null);
                                setDeleteTarget(t);
                              }}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50"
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
          )}
        </section>
      ) : (
        <div className="space-y-6">
          {/* Assignment Creation Panel */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#15803D]" />
                  {assignViewMode === 'matrix'
                    ? 'Class–Teacher Mapping Matrix'
                    : assignViewMode === 'teacher'
                      ? 'Quick Assign Classes & Sections by Teacher'
                      : 'Single / Custom Assignment'}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {assignViewMode === 'matrix'
                    ? 'Auto-filters faculty to matching subjects and shows only real class sections with enrolled students. Stage multiple cells or auto-fill open slots, then assign all in one batch.'
                    : assignViewMode === 'teacher'
                      ? 'Pick one teacher and subject to tap only the real classes and sections containing enrolled students.'
                      : 'Manually link a teacher to a class and section before students are uploaded. The same teacher can hold multiple sections of the same class.'}
                </p>
              </div>
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start lg:self-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setAssignViewMode('matrix')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    assignViewMode === 'matrix'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mapping Matrix
                </button>
                <button
                  type="button"
                  onClick={() => setAssignViewMode('teacher')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    assignViewMode === 'teacher'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Teacher
                </button>
                <button
                  type="button"
                  onClick={() => setAssignViewMode('manual')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    assignViewMode === 'manual'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Custom Form
                </button>
              </div>
            </div>

            {assignViewMode === 'matrix' ? (
              <ClassTeacherMappingMatrix
                teachers={teachers}
                classes={classes}
                subjects={subjects}
                students={students}
                assignments={assignments}
                academicSession={assignForm.academic_session}
                onSessionChange={(nextSession) =>
                  setAssignForm((p) => ({ ...p, academic_session: nextSession }))
                }
                getClassDisplayName={(classId, fallback) =>
                  classMergeModel.getDisplayName(classId, fallback)
                }
                onInspectAssignment={(a) => setRosterAssignment(a)}
                onDeleteAssignment={(a) => {
                  setDeleteAssignmentError(null);
                  setDeleteAssignmentTarget(a);
                }}
                onAssigned={(summary) => {
                  setError(null);
                  setFeedback(summary);
                  void loadAll();
                }}
                onError={(msg) => setError(msg || null)}
              />
            ) : null}

            {assignViewMode === 'teacher' ? (
              <QuickAssignClassesPanel
                teachers={teachers}
                classes={classes}
                subjects={subjects}
                students={students}
                assignments={assignments}
                academicSession={assignForm.academic_session}
                onSessionChange={(nextSession) =>
                  setAssignForm((p) => ({ ...p, academic_session: nextSession }))
                }
                getClassDisplayName={(classId, fallback) =>
                  classMergeModel.getDisplayName(classId, fallback)
                }
                preferredTeacherId={assignForm.teacher_id}
                onTeacherChange={(nextTeacherId) =>
                  setAssignForm((p) => ({ ...p, teacher_id: nextTeacherId }))
                }
                onDeleteAssignment={(a) => {
                  setDeleteAssignmentError(null);
                  setDeleteAssignmentTarget(a);
                }}
                onAssigned={(summary) => {
                  setError(null);
                  setFeedback(summary);
                  void loadAll();
                }}
                onError={(msg) => setError(msg || null)}
              />
            ) : null}

            {assignViewMode === 'manual' ? (
              <div>
                <p className="text-xs text-slate-500">
                  {offeredClassIds !== null || offeredSubjectIds !== null
                    ? `Showing ${assignableClassOptions.length} class option(s) (${assignableClasses.length}/${classes.length} raw) and ${assignableSubjects.length}/${subjects.length} subject(s).`
                    : 'All active classes and subjects are available for manual assignment.'}
                  {classMergeModel.enabled && classMergeModel.duplicateGroups.length > 0
                    ? ` ${classMergeModel.duplicateGroups.length} duplicate spelling group(s) merged virtually.`
                    : ''}
                </p>

                <form onSubmit={handleCreateAssignment} className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Teacher</label>
                <select
                  value={assignForm.teacher_id}
                  onChange={(e) => setAssignForm((p) => ({ ...p, teacher_id: e.target.value }))}
                  required
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Teacher</option>
                  {teachers
                    .filter((t) => t.is_active)
                    .map((t) => (
                      <option key={t.teacher_id} value={t.teacher_id}>
                        {t.full_name} ({t.username})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
                <select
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
                  required
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Class</option>
                  {assignableClassOptions.map((c) => {
                    const isDup = !c.is_merged && assignableClassDuplicates.duplicateIds.has(c.class_id);
                    const suffix = c.is_merged
                      ? ` · ${c.merged_count} spellings merged${c.total_usage > 0 ? `, ${c.total_usage} used` : ''}`
                      : isDup
                        ? ` · ${c.class_code}${c.total_usage > 0 ? `, ${c.total_usage} used` : ''}`
                        : '';
                    return (
                      <option key={c.class_id} value={c.class_id}>
                        {c.display_name} (Year {c.year_level}){suffix}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">Subject</label>
                  <div className="flex items-center gap-2">
                    {selectedAssignClassScheme?.hasConfiguredSubjects ? (
                      <label className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showAllAssignSubjects}
                          onChange={(e) => setShowAllAssignSubjects(e.target.checked)}
                          className="h-3 w-3 accent-[#0F294A]"
                        />
                        All ({assignableSubjects.length})
                      </label>
                    ) : null}
                    <button
                      type="button"
                      onClick={openAddSubjectModal}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D] hover:underline"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                </div>
                <select
                  value={assignForm.subject_id}
                  onChange={(e) => setAssignForm((p) => ({ ...p, subject_id: e.target.value }))}
                  required
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Subject</option>
                  {assignFormSubjectOptions.map((s) => (
                    <option key={s.subject_id} value={s.subject_id}>
                      {s.subject_code} - {s.subject_name}
                    </option>
                  ))}
                </select>
                {selectedAssignClassScheme?.hasConfiguredSubjects && !showAllAssignSubjects ? (
                  <p className="mt-1 text-[10px] text-[#15803D]">
                    {selectedAssignClassScheme.label} ({assignFormSubjectOptions.length})
                  </p>
                ) : null}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session</label>
                <input
                  type="text"
                  value={assignForm.academic_session}
                  onChange={(e) => setAssignForm((p) => ({ ...p, academic_session: e.target.value }))}
                  required
                  placeholder="2026-2027"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={assignForm.is_active ? 'ACTIVE' : 'INACTIVE'}
                  onChange={(e) => setAssignForm((p) => ({ ...p, is_active: e.target.value === 'ACTIVE' }))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                </select>
              </div>

              <div className="sm:col-span-2 lg:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Section / Group (Optional)
                  {sectionSuggestionsForAssignClass.length > 0 ? (
                    <span className="ml-2 font-normal text-slate-500">
                      Uploaded: {sectionSuggestionsForAssignClass.join(', ')}
                    </span>
                  ) : null}
                </label>
                <input
                  type="text"
                  list="controller-assign-section-suggestions"
                  value={assignForm.section_name}
                  onChange={(e) => setAssignForm((p) => ({ ...p, section_name: e.target.value }))}
                  placeholder="e.g. A, B, Morning (leave blank for all sections)"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                {sectionSuggestionsForAssignClass.length > 0 ? (
                  <datalist id="controller-assign-section-suggestions">
                    {sectionSuggestionsForAssignClass.map((sec) => (
                      <option key={sec} value={sec} />
                    ))}
                  </datalist>
                ) : null}
              </div>

              <div className="lg:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={submitting || Boolean(duplicateAssignMatch)}
                  className="relative overflow-hidden w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60 transition-colors"
                >
                  {submitting ? <ButtonProgressFill tone="green" /> : null}
                  <span className="relative z-10 inline-flex items-center gap-2">
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Saving Assignment...
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        Save Subject Assignment
                      </>
                    )}
                  </span>
                </button>
              </div>
            </form>

            {duplicateAssignMatch ? (
              <p className="mt-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                Duplicate active assignment detected: this teacher is already actively assigned to this subject, class, and section ({assignForm.section_name.trim() || 'All Sections'}) for session {assignForm.academic_session}.
              </p>
            ) : similarClassAssignWarning ? (
              <p className="mt-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Possible duplicate class spelling: this teacher is already assigned to {similarClassAssignWarning.subject_name} in &ldquo;{similarClassAssignWarning.class_name}&rdquo; for session {assignForm.academic_session}. Verify before saving.
              </p>
            ) : null}
              </div>
            ) : null}
          </section>

          {/* Assignments List */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Saved Assignments Ledger ({assignments.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Search instantly by teacher, subject code, class spelling, or section to find and toggle assignments.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Showing {filteredAssignments.length} of {assignments.length} assignment(s)
              </span>
            </div>

            {assignments.length > 0 ? (
              <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={matrixSearch}
                    onChange={(e) => setMatrixSearch(e.target.value)}
                    placeholder="Instant search teacher, subject, code, class, or section..."
                    aria-label="Search subject assignments"
                    className="w-full min-h-[38px] pl-9 pr-8 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
                  />
                  {matrixSearch ? (
                    <button
                      type="button"
                      onClick={() => setMatrixSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={matrixClassFilter}
                    onChange={(e) => setMatrixClassFilter(e.target.value)}
                    aria-label="Filter assignments by class"
                    className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ALL">All Classes</option>
                    {matrixClassOptions.map((c) => (
                      <option key={c.canonical_key} value={c.class_id}>
                        {c.display_name} (Y{c.year_level})
                      </option>
                    ))}
                  </select>

                  <select
                    value={matrixTeacherFilter}
                    onChange={(e) => setMatrixTeacherFilter(e.target.value)}
                    aria-label="Filter assignments by teacher"
                    className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ALL">All Teachers</option>
                    {matrixTeacherOptions.map((t) => (
                      <option key={t.teacher_id} value={t.teacher_id}>
                        {t.teacher_name}
                      </option>
                    ))}
                  </select>

                  {assignmentSessions.length > 1 ? (
                    <select
                      value={matrixSessionFilter}
                      onChange={(e) => setMatrixSessionFilter(e.target.value)}
                      aria-label="Filter assignments by session"
                      className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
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
                    value={matrixStatusFilter}
                    onChange={(e) =>
                      setMatrixStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
                    }
                    aria-label="Filter assignments by status"
                    className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ALL">All Status</option>
                    <option value="ACTIVE">Active Only</option>
                    <option value="INACTIVE">Inactive Only</option>
                  </select>

                  {hasActiveMatrixFilters ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMatrixSearch('');
                        setMatrixClassFilter('ALL');
                        setMatrixTeacherFilter('ALL');
                        setMatrixStatusFilter('ALL');
                        setMatrixSessionFilter('ALL');
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {assignments.length === 0 ? (
              <p className="text-sm text-slate-500">No subject assignments created yet.</p>
            ) : filteredAssignments.length === 0 ? (
              <div className="border border-slate-200 rounded-lg p-6 text-center text-sm text-slate-600">
                No assignments match your current search or filters.
              </div>
            ) : (
              <>
                {/* Mobile Card List (no horizontal clipping of Delete on phones) */}
                <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                  {filteredAssignments.map((a) => {
                    const isToggling = togglingAssignmentId === a.assignment_id;
                    const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name);
                    const counts = studentCountsByAssignmentId.get(a.assignment_id) || {
                      enrolled: 0,
                      emptyFallback: 0,
                      total: 0,
                    };
                    return (
                      <div key={a.assignment_id} className="p-3.5 space-y-2.5 bg-white">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {a.teacher_name}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {a.teacher_username}
                            </p>
                          </div>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-medium border rounded shrink-0 ${
                              a.is_active
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {a.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </div>

                        <div className="text-xs text-slate-700 space-y-0.5">
                          <p>
                            <span className="font-mono text-slate-500 mr-1.5">{a.subject_code}</span>
                            <span className="font-medium text-slate-900">{a.subject_name}</span>
                          </p>
                          <p className="text-slate-600">
                            {displayClass} ({a.year_level === 2 ? 'Year II' : 'Year I'}) ·{' '}
                            <span className="font-mono">
                              {a.academic_session}{' '}
                              {a.section_name
                                ? `· ${/^sec(tion)?\b/i.test(a.section_name.trim()) ? a.section_name.trim() : `Sec ${a.section_name.trim()}`}`
                                : '· All'}
                            </span>
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {counts.total} student(s)
                            {counts.emptyFallback > 0 ? ` (+${counts.emptyFallback} blank)` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setRosterAssignment(a)}
                            className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Users className="h-3.5 w-3.5" />
                            Roster
                          </button>
                          <button
                            type="button"
                            disabled={isToggling}
                            onClick={() => void handleToggleAssignment(a)}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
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
                            className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50/60 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap ml-auto"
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
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                        <th className="py-3 pr-4">Teacher</th>
                        <th className="py-3 px-4">Class</th>
                        <th className="py-3 px-4">Subject</th>
                        <th className="py-3 px-4">Session &amp; Section</th>
                        <th className="py-3 px-4">Students</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 pl-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredAssignments.map((a) => {
                        const isToggling = togglingAssignmentId === a.assignment_id;
                        const displayClass = classMergeModel.getDisplayName(a.class_id, a.class_name);
                        const counts = studentCountsByAssignmentId.get(a.assignment_id) || {
                          enrolled: 0,
                          emptyFallback: 0,
                          total: 0,
                        };
                        return (
                          <tr key={a.assignment_id} className="hover:bg-slate-50/70">
                            <td className="py-3 pr-4">
                              <p className="font-medium text-slate-900">{a.teacher_name}</p>
                              <p className="text-xs font-mono text-slate-500">{a.teacher_username}</p>
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className="text-slate-800"
                                title={
                                  displayClass !== a.class_name
                                    ? `Original record: ${a.class_name}`
                                    : undefined
                                }
                              >
                                {displayClass}
                              </span>
                              <span className="ml-1.5 text-xs text-slate-500">
                                ({a.year_level === 2 ? 'Year II' : 'Year I'})
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <span className="font-mono text-xs text-slate-500 mr-1.5">{a.subject_code}</span>
                              <span className="font-medium text-slate-900">{a.subject_name}</span>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-600">
                              {a.academic_session}{' '}
                              {a.section_name
                                ? `· ${/^sec(tion)?\b/i.test(a.section_name.trim()) ? a.section_name.trim() : `Sec ${a.section_name.trim()}`}`
                                : '· All'}
                            </td>
                            <td className="py-3 px-4">
                              <button
                                type="button"
                                onClick={() => setRosterAssignment(a)}
                                title="Click to inspect exact student roster for this assignment"
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-mono tabular-nums transition-colors ${
                                  counts.total === 0
                                    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-[#0F294A] hover:bg-slate-100'
                                }`}
                              >
                                <span>{counts.total}</span>
                                {counts.emptyFallback > 0 ? (
                                  <span className="text-amber-700 font-semibold">
                                    (+{counts.emptyFallback} blank)
                                  </span>
                                ) : null}
                              </button>
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`px-2 py-0.5 text-xs font-medium border rounded ${
                                  a.is_active
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {a.is_active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td className="py-3 pl-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setRosterAssignment(a)}
                                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50"
                                >
                                  <Users className="h-3.5 w-3.5" />
                                  Manage Roster
                                </button>
                                <button
                                  type="button"
                                  disabled={isToggling}
                                  onClick={() => void handleToggleAssignment(a)}
                                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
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
                                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50"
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
        </div>
      )}

      {/* Create Teacher Modal */}
      {showCreateModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Create Teacher Account</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTeacher} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={createForm.full_name}
                    onChange={(e) => setCreateForm((p) => ({ ...p, full_name: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Username *</label>
                  <input
                    type="text"
                    required
                    value={createForm.username}
                    onChange={(e) => setCreateForm((p) => ({ ...p, username: e.target.value }))}
                    placeholder="e.g. tariq.phy"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Temporary Password * (min 8 characters)
                </label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={createForm.password}
                  onChange={(e) => setCreateForm((p) => ({ ...p, password: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={createForm.email}
                    onChange={(e) => setCreateForm((p) => ({ ...p, email: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={createForm.phone}
                    onChange={(e) => setCreateForm((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Employee Code</label>
                  <input
                    type="text"
                    value={createForm.employee_code}
                    onChange={(e) => setCreateForm((p) => ({ ...p, employee_code: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Designation</label>
                  <input
                    type="text"
                    value={createForm.designation}
                    onChange={(e) => setCreateForm((p) => ({ ...p, designation: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                  <input
                    type="text"
                    value={createForm.department}
                    onChange={(e) => setCreateForm((p) => ({ ...p, department: e.target.value }))}
                    placeholder="e.g. Physics"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Qualification</label>
                <input
                  type="text"
                  value={createForm.qualification}
                  onChange={(e) => setCreateForm((p) => ({ ...p, qualification: e.target.value }))}
                  placeholder="e.g. M.Phil Physics"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="relative overflow-hidden min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-65"
                >
                  {submitting ? <ButtonProgressFill tone="navy" /> : null}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {submitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Creating...
                      </>
                    ) : (
                      'Create Account'
                    )}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Teacher Profile Modal */}
      {editTeacher ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                Edit Teacher Profile · <span className="font-mono text-sm">{editTeacher.username}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditTeacher(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleEditTeacher} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={editForm.full_name}
                  onChange={(e) => setEditForm((p) => ({ ...p, full_name: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={editForm.email}
                    onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={editForm.phone}
                    onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Employee Code</label>
                  <input
                    type="text"
                    value={editForm.employee_code}
                    onChange={(e) => setEditForm((p) => ({ ...p, employee_code: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Designation</label>
                  <input
                    type="text"
                    value={editForm.designation}
                    onChange={(e) => setEditForm((p) => ({ ...p, designation: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                  <input
                    type="text"
                    value={editForm.department}
                    onChange={(e) => setEditForm((p) => ({ ...p, department: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Qualification</label>
                <input
                  type="text"
                  value={editForm.qualification}
                  onChange={(e) => setEditForm((p) => ({ ...p, qualification: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditTeacher(null)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="relative overflow-hidden min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-65"
                >
                  {submitting ? <ButtonProgressFill tone="navy" /> : null}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {submitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      'Save Changes'
                    )}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Reset Password Modal */}
      {resetTarget ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Reset Teacher Password</h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-600">
              Issuing a new temporary password for <strong>{resetTarget.full_name}</strong> ({resetTarget.username}) revokes active sessions and enforces a password update at next login.
            </p>
            <form onSubmit={handleResetPassword} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">New Temporary Password *</label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={newTempPassword}
                  onChange={(e) => setNewTempPassword(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="relative overflow-hidden min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-65"
                >
                  {submitting ? <ButtonProgressFill tone="navy" /> : null}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {submitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Resetting...
                      </>
                    ) : (
                      'Reset Password'
                    )}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Teacher Activity Modal */}
      {activityLoading || activityData ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[88vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {activityData ? `Teacher Activity · ${activityData.teacher.full_name}` : 'Loading Teacher Activity...'}
                </h3>
                {activityData ? (
                  <p className="text-xs text-slate-500 font-mono">
                    {activityData.teacher.username} · Last login:{' '}
                    {activityData.teacher.last_login_at
                      ? new Date(activityData.teacher.last_login_at).toLocaleString('en-PK')
                      : 'Never signed in'}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setActivityData(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {activityLoading ? (
              <p className="py-6 text-sm text-slate-500">Loading teacher activity logs...</p>
            ) : activityData ? (
              <div className="mt-4 space-y-5">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                    Recent Result Submissions ({activityData.submissions.length})
                  </h4>
                  {activityData.submissions.length === 0 ? (
                    <p className="text-xs text-slate-500">No result sheets recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {activityData.submissions.map((s) => (
                        <div key={s.submission_id} className="px-3 py-2 flex items-center justify-between text-xs">
                          <div>
                            <span className="font-medium text-slate-900">{s.subject_name}</span>{' '}
                            <span className="text-slate-500">({s.class_name})</span> · {s.exam_title}
                          </div>
                          <div className="font-mono flex items-center gap-3">
                            <span>{s.pass_percentage}%</span>
                            <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50">
                              {s.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                    Audit Trail ({activityData.audit_logs.length})
                  </h4>
                  {activityData.audit_logs.length === 0 ? (
                    <p className="text-xs text-slate-500">No audit events logged yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {activityData.audit_logs.map((l) => (
                        <div key={l.audit_id} className="px-3 py-2 flex items-start justify-between gap-3 text-xs">
                          <div>
                            <p className="font-medium text-slate-800">{l.summary}</p>
                            <p className="font-mono text-slate-400">{l.action}</p>
                          </div>
                          <time className="font-mono text-slate-400 shrink-0">
                            {new Date(l.timestamp).toLocaleString('en-PK')}
                          </time>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Add Subject Modal */}
      {showAddSubjectModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Add New Subject</h3>
              <button
                type="button"
                onClick={() => setShowAddSubjectModal(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubject} className="mt-4 space-y-3">
              {subjectError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {subjectError}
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
                  value={subjectForm.stream}
                  onChange={(e) => setSubjectForm((p) => ({ ...p, stream: e.target.value }))}
                  placeholder="e.g. Science / Humanities"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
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

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddSubjectModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={subjectSaving}
                  className="relative overflow-hidden min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-65"
                >
                  {subjectSaving ? <ButtonProgressFill tone="green" /> : null}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {subjectSaving ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Adding...
                      </>
                    ) : (
                      'Create Subject'
                    )}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <BulkImportTeachersModal
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        existingUsernames={existingUsernames}
        subjects={subjects}
        onImported={(res) => {
          setError(null);
          setFeedback(
            `Bulk upload finished: ${res.created_count} teacher(s) created${
              res.assigned_count > 0 ? `, ${res.assigned_count} initial assignment(s) added` : ''
            }${res.skipped_count > 0 ? `, ${res.skipped_count} skipped` : ''}.`
          );
          void loadAll();
        }}
      />

      {/* Safe Delete Faculty Member Modal */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Delete Faculty Member</h3>
                <p className="mt-0.5 text-xs text-slate-500 font-mono">
                  {deleteTarget.full_name} ({deleteTarget.username})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 shrink-0"
                aria-label="Close delete modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deleteModalError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">
                {deleteModalError}
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500">College Assignments</p>
                <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
                  {deleteTarget.assignments.length}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500">Marks Submissions</p>
                <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
                  {deleteTarget.recent_submissions_count}
                </p>
              </div>
            </div>

            {deleteTarget.recent_submissions_count > 0 ? (
              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 leading-relaxed">
                This faculty member has submitted marks on record, so permanent deletion is blocked to protect your college&apos;s results and DMCs. Use <strong>Deactivate</strong> instead to revoke login access safely without losing history.
              </p>
            ) : (
              <p className="text-xs text-slate-600 leading-relaxed">
                This permanently removes <strong>{deleteTarget.full_name}</strong>&apos;s account, login sessions, and {deleteTarget.assignments.length} unused assignment(s) from your college only. Other colleges and submitted records are never affected.
              </p>
            )}

            <div className="pt-3 flex flex-wrap justify-end gap-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              {deleteTarget.recent_submissions_count > 0 || deleteModalError ? (
                deleteTarget.is_active ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = deleteTarget;
                      setDeleteTarget(null);
                      void handleToggleStatus(target);
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-700 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    Deactivate Account Instead
                  </button>
                ) : null
              ) : null}
              {deleteTarget.recent_submissions_count === 0 ? (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDeleteTeacher()}
                  className="relative overflow-hidden min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-700 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-65"
                >
                  {deleting ? <ButtonProgressFill tone="red" /> : null}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {deleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    {deleting ? 'Deleting...' : 'Delete Permanently'}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Permanent Delete Assignment Modal */}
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

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
              <p className="text-slate-600">
                Class:{' '}
                <strong className="text-slate-900">
                  {classMergeModel.getDisplayName(
                    deleteAssignmentTarget.class_id,
                    deleteAssignmentTarget.class_name
                  )}
                </strong>
                {deleteAssignmentTarget.section_name
                  ? ` · Sec ${deleteAssignmentTarget.section_name}`
                  : ' · All Sections'}
              </p>
              <p className="text-slate-600">
                Subject: <strong className="text-slate-900">{deleteAssignmentTarget.subject_name}</strong>{' '}
                <span className="font-mono text-slate-500">({deleteAssignmentTarget.subject_code})</span>
              </p>
              <p className="text-slate-600">
                Session: <span className="font-mono text-slate-800">{deleteAssignmentTarget.academic_session}</span>
              </p>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              This removes this assignment <strong>only from {deleteAssignmentTarget.teacher_name}</strong> — the class and students stay safely in the database so you can assign them to the right teacher. If marks have already been entered or submitted for this assignment, deletion is automatically blocked to protect results.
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
