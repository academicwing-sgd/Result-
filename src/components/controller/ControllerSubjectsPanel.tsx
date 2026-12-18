import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Edit3,
  GraduationCap,
  Layers,
  Plus,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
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

  const [search, setSearch] = useState('');
  const [streamFilter, setStreamFilter] = useState('ALL');
  const [assignmentSearch, setAssignmentSearch] = useState('');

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
  });

  // Assign Subject Modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignModalError, setAssignModalError] = useState<string | null>(null);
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load subject catalog and assignments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, currentUser.college_id]);

  const activeTeachers = useMemo(() => teachers.filter((t) => t.is_active), [teachers]);
  const activeAssignments = useMemo(() => assignments.filter((a) => a.is_active), [assignments]);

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

  const filteredSubjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subjects.filter((s) => {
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
  }, [subjects, search, streamFilter, assignmentsBySubjectId]);

  const filteredAssignments = useMemo(() => {
    const q = assignmentSearch.trim().toLowerCase();
    if (!q) return assignments;
    return assignments.filter(
      (a) =>
        a.subject_name.toLowerCase().includes(q) ||
        a.subject_code.toLowerCase().includes(q) ||
        a.teacher_name.toLowerCase().includes(q) ||
        a.teacher_username.toLowerCase().includes(q) ||
        a.class_name.toLowerCase().includes(q) ||
        (a.section_name || '').toLowerCase().includes(q)
    );
  }, [assignments, assignmentSearch]);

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

  function openAddSubjectModal() {
    setEditingSubject(null);
    setSubjectModalError(null);
    setSubjectForm({
      subject_code: '',
      subject_name: '',
      stream: 'Science',
      default_max_marks: 100,
      default_pass_marks: 33,
      grading_mode: 'MARKS',
    });
    setSubjectModalOpen(true);
  }

  function openEditSubjectModal(subject: SubjectRecord) {
    setEditingSubject(subject);
    setSubjectModalError(null);
    setSubjectForm({
      subject_code: subject.subject_code,
      subject_name: subject.subject_name,
      stream: subject.stream || 'General',
      default_max_marks: subject.default_max_marks,
      default_pass_marks: subject.default_pass_marks,
      grading_mode: subject.grading_mode,
    });
    setSubjectModalOpen(true);
  }

  function openAssignModal(preselectedSubjectId?: string) {
    setAssignModalError(null);
    const defaultTeacherId =
      assignForm.teacher_id || activeTeachers[0]?.teacher_id || teachers[0]?.teacher_id || '';
    const defaultClassId = assignForm.class_id || classes[0]?.class_id || '';
    const defaultSubjectId = preselectedSubjectId || assignForm.subject_id || subjects[0]?.subject_id || '';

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
        const updated = await apiClient.updateSubject(editingSubject.subject_id, payload);
        setSubjectModalOpen(false);
        setEditingSubject(null);
        setFeedback(`Updated subject ${updated.subject_name} (${updated.subject_code}).`);
      } else {
        const created = await apiClient.createSubject(payload);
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
    setError(null);
    setFeedback(null);
    try {
      await apiClient.setTeacherAssignmentStatus(a.assignment_id, !a.is_active);
      setFeedback(
        `Assignment ${a.subject_name} (${a.class_name}) for ${a.teacher_name} marked ${
          !a.is_active ? 'Active' : 'Inactive'
        }.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update assignment status.');
    }
  }

  const kpiCards = [
    {
      label: 'Active Subjects',
      value: subjects.length,
      sub: `${availableStreams.length} stream(s)`,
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
      label: 'District Classes',
      value: classes.length,
      sub: 'HSSC-I & HSSC-II',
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
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Add Subject
            </button>
          </div>
        </div>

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
              Subjects Catalog ({subjects.length})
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
              District Classes ({classes.length})
            </button>
          </div>

          {onNavigate ? (
            <button
              type="button"
              onClick={() => onNavigate('controller-teachers')}
              className="text-xs font-semibold text-[#0F294A] hover:underline"
            >
              Manage Teacher Accounts &rarr;
            </button>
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
                <option value="ALL">All Streams ({subjects.length})</option>
                {availableStreams.map((stream) => (
                  <option key={stream} value={stream}>
                    {stream}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              Showing {filteredSubjects.length} of {subjects.length} subject(s)
            </p>
          </div>

          {loading ? (
            <p className="text-sm text-slate-500 py-4">Loading subjects...</p>
          ) : filteredSubjects.length === 0 ? (
            <div className="border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
              <BookOpen className="h-6 w-6 mx-auto text-slate-400 mb-2" />
              {subjects.length === 0
                ? 'No subjects found in the catalog yet. Click "Add Subject" to create one.'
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
                                  <span className="text-slate-500">
                                    · {a.class_name}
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
                              onClick={() => openEditSubjectModal(subject)}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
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
                placeholder="Search by teacher, subject, class, or section..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F294A]"
              />
            </div>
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

          {filteredAssignments.length === 0 ? (
            <div className="border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
              <Layers className="h-6 w-6 mx-auto text-slate-400 mb-2" />
              No subject assignments match your filter yet. Click &ldquo;New Subject Assignment&rdquo; to assign a subject to a teacher.
            </div>
          ) : (
            <div className="overflow-x-auto">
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
                  {filteredAssignments.map((a) => (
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
                        <span className="text-slate-800">{a.class_name}</span>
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
                      <td className="py-3 pl-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleToggleAssignment(a)}
                          className="min-h-[34px] px-3 py-1 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {a.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* Tab 3: District Classes Reference */}
      {activeTab === 'classes' ? (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Active District Intermediate Classes</h3>
            <p className="mt-1 text-xs text-slate-500">
              Standardized First Year (HSSC-I) and Second Year (HSSC-II) classes configured by District Administration for subject assignments.
            </p>
          </div>
          {classes.length === 0 ? (
            <p className="text-sm text-slate-500">No active classes available.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 pr-4">Class Code</th>
                    <th className="py-3 px-4">Class Name</th>
                    <th className="py-3 px-4">Year Level</th>
                    <th className="py-3 px-4">Program Group</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classes.map((c) => (
                    <tr key={c.class_id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4 font-mono text-xs text-slate-700">{c.class_code}</td>
                      <td className="py-3 px-4 font-medium text-slate-900">{c.class_name}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {c.year_level === 2 ? 'Second Year (Part-II)' : 'First Year (Part-I)'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{c.program_group || 'General'}</td>
                    </tr>
                  ))}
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject *</label>
                <select
                  required
                  value={assignForm.subject_id}
                  onChange={(e) => setAssignForm((p) => ({ ...p, subject_id: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Subject</option>
                  {subjects.map((s) => (
                    <option key={s.subject_id} value={s.subject_id}>
                      {s.subject_code} - {s.subject_name}
                    </option>
                  ))}
                </select>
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
                  <label className="block text-xs font-medium text-slate-700 mb-1">Class *</label>
                  <select
                    required
                    value={assignForm.class_id}
                    onChange={(e) => setAssignForm((p) => ({ ...p, class_id: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Class</option>
                    {classes.map((c) => (
                      <option key={c.class_id} value={c.class_id}>
                        {c.class_name} (Year {c.year_level})
                      </option>
                    ))}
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
    </div>
  );
}
