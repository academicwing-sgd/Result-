import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ButtonProgressFill } from '../common/ActionProgressBar';
import { doesSubjectMatchYear } from '../../utils/academicScheme';
import { normalizeSectionToken } from '../../utils/teacherRosterFilter';
import type {
  AcademicYearLevel,
  ClassRecord,
  ControllerTeacherRecord,
  StudentRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../../types/domain';

export interface SectionCardItem {
  key: string;
  classId: string;
  className: string;
  yearLevel: AcademicYearLevel;
  sectionValue: string;
  sectionNorm: string;
  sectionLabel: string;
  enrolledCount: number;
  emptyFallbackCount: number;
  totalMatching: number;
  assignedToSelf: boolean;
  coveredBySelfAll: boolean;
  selfAssignments: TeacherAssignmentRecord[];
  otherTeachers: string[];
  otherAssignments: TeacherAssignmentRecord[];
}

interface QuickAssignClassesPanelProps {
  teachers: ControllerTeacherRecord[];
  classes: ClassRecord[];
  subjects: SubjectRecord[];
  students: StudentRecord[];
  assignments: TeacherAssignmentRecord[];
  academicSession: string;
  onSessionChange: (nextSession: string) => void;
  getClassDisplayName: (classId: string, fallback: string) => string;
  preferredTeacherId?: string;
  onTeacherChange?: (teacherId: string) => void;
  onDeleteAssignment?: (assignment: TeacherAssignmentRecord) => void;
  onAssigned: (summary: string) => void;
  onError: (msg: string) => void;
}

function matchSubjectForTeacher(
  teacher: ControllerTeacherRecord | undefined,
  subjects: SubjectRecord[],
  yearFilter: 'ALL' | '1' | '2'
): string {
  if (!teacher) return '';
  const hint = (teacher.department || '').trim().toLowerCase();
  if (!hint) return '';
  const targetYear: AcademicYearLevel | null =
    yearFilter === '1' ? 1 : yearFilter === '2' ? 2 : null;
  const active = subjects.filter((s) => s.is_active);
  const yearPool = targetYear ? active.filter((s) => doesSubjectMatchYear(s, targetYear)) : active;
  const pool = yearPool.length > 0 ? yearPool : active;

  const exact = pool.find(
    (s) =>
      s.subject_name.trim().toLowerCase() === hint ||
      s.subject_code.trim().toLowerCase() === hint
  );
  if (exact) return exact.subject_id;

  const partial = pool.find(
    (s) =>
      s.subject_name.toLowerCase().includes(hint) ||
      hint.includes(s.subject_name.toLowerCase()) ||
      s.subject_code.toLowerCase() === hint.split(/\s+/)[0]
  );
  return partial ? partial.subject_id : '';
}

export function QuickAssignClassesPanel({
  teachers,
  classes,
  subjects,
  students,
  assignments,
  academicSession,
  onSessionChange,
  getClassDisplayName,
  preferredTeacherId,
  onTeacherChange,
  onDeleteAssignment,
  onAssigned,
  onError,
}: QuickAssignClassesPanelProps) {
  const activeTeachers = useMemo(
    () => teachers.filter((t) => t.is_active),
    [teachers]
  );
  const activeStudents = useMemo(
    () => students.filter((s) => s.is_active !== false),
    [students]
  );
  const classById = useMemo(
    () => new Map(classes.map((c) => [c.class_id, c])),
    [classes]
  );

  // Auto-default year filter to Part-I if all active students are Part-I (or mixed -> Part-I if Part-II has 0)
  const studentYearStats = useMemo(() => {
    let y1 = 0;
    let y2 = 0;
    for (const st of activeStudents) {
      const clsYr = classById.get(st.class_id)?.year_level ?? st.year_level;
      if (clsYr === 2) y2 += 1;
      else y1 += 1;
    }
    return { y1, y2 };
  }, [activeStudents, classById]);

  const [yearFilter, setYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [teacherId, setTeacherId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number } | null>(null);

  // Set smart initial year filter once students load
  const [yearInitialized, setYearInitialized] = useState(false);
  useEffect(() => {
    if (yearInitialized || activeStudents.length === 0) return;
    if (studentYearStats.y1 > 0 && studentYearStats.y2 === 0) {
      setYearFilter('1');
    } else if (studentYearStats.y2 > 0 && studentYearStats.y1 === 0) {
      setYearFilter('2');
    }
    setYearInitialized(true);
  }, [activeStudents.length, studentYearStats.y1, studentYearStats.y2, yearInitialized]);

  // Select preferred or first active teacher if none chosen
  useEffect(() => {
    if (preferredTeacherId && activeTeachers.some((t) => t.teacher_id === preferredTeacherId)) {
      setTeacherId((prev) => (prev === preferredTeacherId ? prev : preferredTeacherId));
      return;
    }
    if (!teacherId && activeTeachers.length > 0) {
      setTeacherId(activeTeachers[0].teacher_id);
    }
  }, [activeTeachers, teacherId, preferredTeacherId]);

  const selectedTeacher = useMemo(
    () => activeTeachers.find((t) => t.teacher_id === teacherId),
    [activeTeachers, teacherId]
  );

  // Filter active students by selected Year
  const yearFilteredStudents = useMemo(() => {
    if (yearFilter === 'ALL') return activeStudents;
    const target = Number(yearFilter);
    return activeStudents.filter((st) => {
      const clsYr = classById.get(st.class_id)?.year_level ?? st.year_level;
      return (clsYr === 2 ? 2 : 1) === target;
    });
  }, [activeStudents, yearFilter, classById]);

  // Count how many students have each subject enrolled (explicitly) so the Subject dropdown is super clear
  const subjectEnrollmentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const st of yearFilteredStudents) {
      const list = Array.isArray(st.enrolled_subject_ids) ? st.enrolled_subject_ids : [];
      for (const sid of list) {
        const key = String(sid);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return counts;
  }, [yearFilteredStudents]);

  const subjectOptions = useMemo(() => {
    const active = subjects.filter((s) => s.is_active);
    const targetYear: AcademicYearLevel | null =
      yearFilter === '1' ? 1 : yearFilter === '2' ? 2 : null;
    const list = targetYear
      ? active.filter((s) => doesSubjectMatchYear(s, targetYear) || (subjectEnrollmentCounts.get(s.subject_id) || 0) > 0)
      : active;
    return [...list].sort((a, b) => {
      const ca = subjectEnrollmentCounts.get(a.subject_id) || 0;
      const cb = subjectEnrollmentCounts.get(b.subject_id) || 0;
      if (cb !== ca) return cb - ca;
      return a.subject_name.localeCompare(b.subject_name);
    });
  }, [subjects, yearFilter, subjectEnrollmentCounts]);

  // Auto-match subject whenever teacher or year changes
  function handleTeacherChange(nextId: string) {
    setTeacherId(nextId);
    onTeacherChange?.(nextId);
    setSelectedKeys(new Set());
    const nextTeacher = activeTeachers.find((t) => t.teacher_id === nextId);
    const matched = matchSubjectForTeacher(nextTeacher, subjectOptions, yearFilter);
    if (matched) setSubjectId(matched);
  }

  useEffect(() => {
    if (!preferredTeacherId) return;
    const nextTeacher = activeTeachers.find((t) => t.teacher_id === preferredTeacherId);
    if (!nextTeacher) return;
    const matched = matchSubjectForTeacher(nextTeacher, subjectOptions, yearFilter);
    if (matched) setSubjectId(matched);
    setSelectedKeys(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredTeacherId]);

  useEffect(() => {
    if (!subjectId && subjectOptions.length > 0) {
      const matched = matchSubjectForTeacher(selectedTeacher, subjectOptions, yearFilter);
      setSubjectId(matched || subjectOptions[0].subject_id);
    }
  }, [subjectId, subjectOptions, selectedTeacher, yearFilter]);

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.subject_id === subjectId) || null,
    [subjects, subjectId]
  );

  // Build real (Class × Section) cards ONLY for students enrolled in the chosen subject
  const { groupedCards, allCards, totalEmptySubjectStudents } = useMemo(() => {
    if (!subjectId) {
      return {
        groupedCards: [] as Array<{ classId: string; className: string; yearLevel: AcademicYearLevel; cards: SectionCardItem[] }>,
        allCards: [] as SectionCardItem[],
        totalEmptySubjectStudents: 0,
      };
    }

    const bucketMap = new Map<
      string,
      {
        classId: string;
        sectionValue: string;
        sectionNorm: string;
        enrolledCount: number;
        emptyFallbackCount: number;
      }
    >();

    let emptyGlobal = 0;

    for (const st of yearFilteredStudents) {
      const enrolled = Array.isArray(st.enrolled_subject_ids)
        ? st.enrolled_subject_ids.map(String).filter(Boolean)
        : [];
      const isEmpty = enrolled.length === 0;
      const isExplicit = enrolled.includes(subjectId);
      if (isEmpty) emptyGlobal += 1;
      if (!isExplicit && !isEmpty) continue;

      const secNorm = normalizeSectionToken(st.section_name);
      const secValue = secNorm || '';
      const key = `${st.class_id}::${secNorm}`;
      let bucket = bucketMap.get(key);
      if (!bucket) {
        bucket = {
          classId: st.class_id,
          sectionValue: secValue,
          sectionNorm: secNorm,
          enrolledCount: 0,
          emptyFallbackCount: 0,
        };
        bucketMap.set(key, bucket);
      }
      if (isExplicit) bucket.enrolledCount += 1;
      else if (isEmpty) bucket.emptyFallbackCount += 1;
    }

    // Lookup existing active assignments for this subject & session
    const sessionTrim = academicSession.trim();
    const relevantAssignments = assignments.filter(
      (a) =>
        a.is_active &&
        a.subject_id === subjectId &&
        (!sessionTrim || a.academic_session.trim() === sessionTrim)
    );

    const cards: SectionCardItem[] = [];
    for (const [key, b] of bucketMap.entries()) {
      const cls = classById.get(b.classId);
      const yearLevel: AcademicYearLevel = cls?.year_level === 2 ? 2 : 1;
      const displayName = getClassDisplayName(b.classId, cls?.class_name || b.classId);
      const forClass = relevantAssignments.filter((a) => a.class_id === b.classId);

      const selfAssignments = teacherId
        ? forClass.filter(
            (a) =>
              a.teacher_id === teacherId &&
              (normalizeSectionToken(a.section_name) === '' ||
                normalizeSectionToken(a.section_name) === b.sectionNorm)
          )
        : [];
      const selfExact = Boolean(
        teacherId &&
          selfAssignments.some((a) => normalizeSectionToken(a.section_name) === b.sectionNorm)
      );
      const selfAll = Boolean(
        teacherId &&
          selfAssignments.some((a) => normalizeSectionToken(a.section_name) === '')
      );
      const otherAssignments = forClass.filter(
        (a) =>
          a.teacher_id !== teacherId &&
          (normalizeSectionToken(a.section_name) === '' ||
            normalizeSectionToken(a.section_name) === b.sectionNorm)
      );
      const otherTeachers = Array.from(new Set(otherAssignments.map((a) => a.teacher_name)));

      cards.push({
        key,
        classId: b.classId,
        className: displayName,
        yearLevel,
        sectionValue: b.sectionValue,
        sectionNorm: b.sectionNorm,
        sectionLabel: b.sectionNorm ? `Section ${b.sectionNorm}` : 'All / No Section',
        enrolledCount: b.enrolledCount,
        emptyFallbackCount: b.emptyFallbackCount,
        totalMatching: b.enrolledCount + b.emptyFallbackCount,
        assignedToSelf: selfExact || selfAll,
        coveredBySelfAll: selfAll && !selfExact,
        selfAssignments,
        otherTeachers,
        otherAssignments,
      });
    }

    cards.sort((a, b) => {
      if (a.yearLevel !== b.yearLevel) return a.yearLevel - b.yearLevel;
      const cmpCls = a.className.localeCompare(b.className);
      if (cmpCls !== 0) return cmpCls;
      return a.sectionLabel.localeCompare(b.sectionLabel, undefined, { numeric: true });
    });

    const groupMap = new Map<
      string,
      { classId: string; className: string; yearLevel: AcademicYearLevel; cards: SectionCardItem[] }
    >();
    for (const card of cards) {
      let grp = groupMap.get(card.classId);
      if (!grp) {
        grp = {
          classId: card.classId,
          className: card.className,
          yearLevel: card.yearLevel,
          cards: [],
        };
        groupMap.set(card.classId, grp);
      }
      grp.cards.push(card);
    }

    return {
      groupedCards: Array.from(groupMap.values()),
      allCards: cards,
      totalEmptySubjectStudents: emptyGlobal,
    };
  }, [
    subjectId,
    yearFilteredStudents,
    academicSession,
    assignments,
    classById,
    getClassDisplayName,
    teacherId,
  ]);

  const selectableCards = useMemo(
    () => allCards.filter((c) => !c.assignedToSelf),
    [allCards]
  );
  const unassignedCards = useMemo(
    () => selectableCards.filter((c) => c.otherTeachers.length === 0),
    [selectableCards]
  );

  const selectedCards = useMemo(
    () => selectableCards.filter((c) => selectedKeys.has(c.key)),
    [selectableCards, selectedKeys]
  );
  const selectedStudentsTotal = useMemo(
    () => selectedCards.reduce((sum, c) => sum + c.totalMatching, 0),
    [selectedCards]
  );

  function toggleCard(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function selectAllUnassigned() {
    setSelectedKeys(new Set(unassignedCards.map((c) => c.key)));
  }

  function clearSelection() {
    setSelectedKeys(new Set());
  }

  async function handleQuickAssignSubmit() {
    if (!teacherId) {
      onError('Please select a teacher first.');
      return;
    }
    if (!subjectId) {
      onError('Please select a subject first.');
      return;
    }
    if (selectedCards.length === 0) {
      onError('Tap at least one class/section card to assign.');
      return;
    }
    if (!academicSession.trim()) {
      onError('Academic session is required.');
      return;
    }

    setSaving(true);
    setSaveProgress({ done: 0, total: selectedCards.length });
    onError('');
    let created = 0;
    const errors: string[] = [];

    // Small controlled batches (3 at a time) stay fast on SQLite and avoid lock contention on Sheets
    for (let i = 0; i < selectedCards.length; i += 3) {
      const chunk = selectedCards.slice(i, i + 3);
      const results = await Promise.allSettled(
        chunk.map((card) =>
          apiClient.createTeacherAssignment({
            teacher_id: teacherId,
            class_id: card.classId,
            subject_id: subjectId,
            academic_session: academicSession.trim(),
            section_name: card.sectionValue,
            is_active: true,
          })
        )
      );
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          created += 1;
        } else {
          const card = chunk[idx];
          const reason = res.reason instanceof Error ? res.reason.message : 'Failed';
          errors.push(`${card.className} (${card.sectionLabel}): ${reason}`);
        }
      });
      setSaveProgress({
        done: Math.min(i + chunk.length, selectedCards.length),
        total: selectedCards.length,
      });
    }

    setSaving(false);
    setSaveProgress(null);
    setSelectedKeys(new Set());

    if (created > 0) {
      const tName = selectedTeacher?.full_name || 'Teacher';
      const sName = selectedSubject?.subject_name || 'Subject';
      const errNote = errors.length > 0 ? ` (${errors.length} skipped: ${errors[0]})` : '';
      onAssigned(
        `Assigned ${sName} to ${tName} across ${created} section(s) (${selectedStudentsTotal} matching student(s)).${errNote}`
      );
    } else if (errors.length > 0) {
      onError(errors[0]);
    }
  }

  return (
    <div className="space-y-4">
      {/* 3-step selector bar */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            1. Select Teacher
          </label>
          <select
            value={teacherId}
            onChange={(e) => handleTeacherChange(e.target.value)}
            className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
          >
            <option value="">Choose Teacher...</option>
            {activeTeachers.map((t) => (
              <option key={t.teacher_id} value={t.teacher_id}>
                {t.full_name}
                {t.department ? ` · ${t.department}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-4">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            2. Subject Taught
          </label>
          <select
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setSelectedKeys(new Set());
            }}
            className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
          >
            <option value="">Choose Subject...</option>
            {subjectOptions.map((s) => {
              const cnt = subjectEnrollmentCounts.get(s.subject_id) || 0;
              return (
                <option key={s.subject_id} value={s.subject_id}>
                  {s.subject_name} ({s.subject_code}){cnt > 0 ? ` — ${cnt} students` : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Year Filter
          </label>
          <select
            value={yearFilter}
            onChange={(e) => {
              setYearFilter(e.target.value as 'ALL' | '1' | '2');
              setSelectedKeys(new Set());
            }}
            className="w-full min-h-[42px] px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-[#0F294A]"
          >
            <option value="ALL">All Years ({activeStudents.length})</option>
            <option value="1">Part-I ({studentYearStats.y1})</option>
            <option value="2">Part-II ({studentYearStats.y2})</option>
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Session
          </label>
          <input
            type="text"
            value={academicSession}
            onChange={(e) => onSessionChange(e.target.value)}
            placeholder="2026-2027"
            className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
          />
        </div>
      </div>

      {/* Warning if any uploaded students have blank subjects */}
      {totalEmptySubjectStudents > 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong>{totalEmptySubjectStudents} student(s)</strong> in this year have no subjects set. They appear as fallback entries on every teacher&apos;s sheet in their class until subjects are assigned in the Students tab.
          </span>
        </div>
      ) : null}

      {/* Step 3: Tap-to-Select Class × Section Cards */}
      {activeStudents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-6 text-center text-xs text-slate-600">
          No students uploaded yet. Upload your Part-I / Part-II students in the <strong>Students</strong> tab first, and their exact classes &amp; sections will appear here for 1-click teacher assignment — or use <strong>Single / Custom Assignment</strong> below.
        </div>
      ) : !subjectId ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-6 text-center text-xs text-slate-600">
          Select a subject above to see every class and section where students are enrolled in it.
        </div>
      ) : groupedCards.length === 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-5 text-center text-xs text-amber-900">
          No {yearFilter === '1' ? 'Part-I ' : yearFilter === '2' ? 'Part-II ' : ''}students are currently enrolled in{' '}
          <strong>{selectedSubject?.subject_name}</strong> ({selectedSubject?.subject_code}). Pick the matching subject or change the Year Filter.
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Layers className="h-4 w-4 text-[#0F294A]" />
              3. Tap Class &amp; Section(s) to assign ({allCards.length} available)
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {unassignedCards.length > 0 ? (
                <button
                  type="button"
                  onClick={selectAllUnassigned}
                  className="px-2.5 py-1 rounded-md border border-[#15803D] bg-emerald-50 text-[#15803D] font-semibold hover:bg-emerald-100"
                >
                  Select All Unassigned ({unassignedCards.length})
                </button>
              ) : null}
              {selectedKeys.size > 0 ? (
                <button
                  type="button"
                  onClick={clearSelection}
                  className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-600 font-medium hover:bg-slate-50"
                >
                  Clear ({selectedKeys.size})
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {groupedCards.map((grp) => (
              <div
                key={grp.classId}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900">
                    {grp.className}
                    <span className="ml-1.5 text-[11px] font-medium text-slate-500">
                      · Part-{grp.yearLevel === 2 ? 'II' : 'I'}
                    </span>
                  </p>
                  <span className="text-[11px] font-mono text-slate-500">
                    {grp.cards.reduce((s, c) => s + c.totalMatching, 0)} students
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {grp.cards.map((card) => {
                    const checked = selectedKeys.has(card.key);
                    const disabled = card.assignedToSelf;
                    const assignedRecords = disabled
                      ? [...card.selfAssignments, ...card.otherAssignments]
                      : card.otherAssignments;
                    return (
                      <div
                        key={card.key}
                        className={`rounded-lg border transition-colors flex flex-col ${
                          disabled
                            ? 'border-emerald-200 bg-emerald-50/70'
                            : checked
                              ? 'border-[#0F294A] bg-[#0F294A]/5 ring-1 ring-[#0F294A]'
                              : 'border-slate-200 bg-white hover:border-[#0F294A]/50'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleCard(card.key)}
                          className={`text-left w-full px-3 pt-2.5 pb-1.5 flex flex-col gap-1 ${
                            disabled ? 'cursor-default' : 'cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {card.sectionLabel}
                            </span>
                            {disabled ? (
                              <CheckCircle2 className="h-4 w-4 text-[#15803D] shrink-0" />
                            ) : (
                              <span
                                className={`h-4 w-4 rounded border inline-flex items-center justify-center shrink-0 text-[10px] font-bold ${
                                  checked
                                    ? 'bg-[#0F294A] border-[#0F294A] text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {checked ? '✓' : ''}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                            <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                              <Users className="h-3 w-3 text-slate-400" />
                              {card.enrolledCount} enrolled
                              {card.emptyFallbackCount > 0 ? (
                                <span className="text-amber-700 font-semibold">
                                  +{card.emptyFallbackCount} blank
                                </span>
                              ) : null}
                            </span>
                            {assignedRecords.length === 0 ? (
                              <span className="text-slate-400">Open</span>
                            ) : disabled && card.otherAssignments.length === 0 ? (
                              <span className="text-[#15803D] font-semibold">
                                {card.coveredBySelfAll ? 'Covered (All)' : 'Assigned'}
                              </span>
                            ) : null}
                          </div>
                        </button>

                        {assignedRecords.length > 0 ? (
                          <div className="px-2.5 pb-2 pt-1 flex flex-wrap items-center gap-1.5 border-t border-slate-200/70">
                            {assignedRecords.map((asgn) => {
                              const isSelf = Boolean(teacherId && asgn.teacher_id === teacherId);
                              const isAllSec = normalizeSectionToken(asgn.section_name) === '';
                              return (
                                <div
                                  key={asgn.assignment_id}
                                  className={`inline-flex items-center gap-1 rounded-md border pl-2 pr-1 py-0.5 text-[11px] max-w-full ${
                                    isSelf
                                      ? 'border-emerald-300 bg-white text-[#15803D]'
                                      : 'border-amber-200 bg-amber-50/90 text-amber-900'
                                  }`}
                                >
                                  <span
                                    className="font-medium truncate max-w-[140px]"
                                    title={`Assigned to ${asgn.teacher_name}${
                                      isAllSec ? ' (All Sections)' : ` (Sec ${asgn.section_name})`
                                    }`}
                                  >
                                    {isSelf ? 'Assigned' : asgn.teacher_name}
                                    {isAllSec && card.sectionNorm ? ' · All' : ''}
                                  </span>
                                  {onDeleteAssignment ? (
                                    <button
                                      type="button"
                                      onClick={() => onDeleteAssignment(asgn)}
                                      title={`Remove assignment from ${asgn.teacher_name} (keeps class & students in database)`}
                                      aria-label={`Remove assignment from ${asgn.teacher_name}`}
                                      className="inline-flex items-center justify-center h-6 w-6 rounded text-red-700 hover:bg-red-100 active:bg-red-200 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200">
            <p className="text-xs text-slate-600 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#15803D]" />
              Tap the trash icon on any assigned card to unassign a teacher without deleting the class or students.
            </p>
            <button
              type="button"
              disabled={saving || selectedCards.length === 0 || !teacherId}
              onClick={() => void handleQuickAssignSubmit()}
              className="relative overflow-hidden min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60 whitespace-nowrap"
            >
              {saving ? (
                <ButtonProgressFill
                  percent={
                    saveProgress && saveProgress.total > 0
                      ? (saveProgress.done / saveProgress.total) * 100
                      : null
                  }
                  tone="green"
                />
              ) : null}
              <span className="relative z-10 inline-flex items-center gap-2">
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {saveProgress
                      ? `Assigning ${saveProgress.done}/${saveProgress.total}...`
                      : 'Assigning...'}
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    {selectedCards.length === 0
                      ? 'Select Class & Section Above'
                      : `Assign ${selectedCards.length} Section${selectedCards.length === 1 ? '' : 's'} (${selectedStudentsTotal} students)`}
                  </>
                )}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
