import type { StudentRecord, TeacherAssignmentRecord } from '../types/domain';

export const ASSIGNMENT_ROSTER_EXCLUSIONS_KEY = 'ASSIGNMENT_ROSTER_EXCLUSIONS_JSON';
export const ASSIGNMENT_ROSTER_EXCLUSIONS_STORAGE_KEY = 'hed_assignment_roster_exclusions_v1';
export const ROSTER_EXCLUSIONS_EVENT = 'hed-roster-exclusions-changed';

export interface AssignmentRosterExclusionEntry {
  hidden_student_ids: string[];
  updated_at: string;
  updated_by?: string | null;
}

export type RosterExclusionsMap = Record<string, AssignmentRosterExclusionEntry>;

export type StudentAssignmentReason =
  | 'HIDDEN'
  | 'ENROLLED'
  | 'EMPTY_SUBJECTS_FALLBACK'
  | 'SECTION_MISMATCH'
  | 'NOT_ENROLLED';

export interface StudentAssignmentClassification {
  status: StudentAssignmentReason;
  isShownOnSheet: boolean;
  isIrrelevant: boolean;
  badgeLabel: string;
  explanation: string;
  explicitlyEnrolled: boolean;
  emptyEnrolledSubjects: boolean;
  sectionMismatch: boolean;
  isHidden: boolean;
}

export function normalizeSectionToken(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  if (
    !cleaned ||
    cleaned === 'ALL' ||
    cleaned === 'ALL SECTIONS' ||
    cleaned === 'ALL / NO SECTION' ||
    cleaned === 'ALL/NO SECTION' ||
    cleaned === 'NO SECTION' ||
    cleaned === 'NONE' ||
    cleaned === 'UNASSIGNED' ||
    cleaned === 'N/A' ||
    cleaned === '-'
  ) {
    return '';
  }
  return cleaned
    .replace(/^(SECTION|SEC|GRP|GROUP)[\s.\-:#]+/i, '')
    .trim();
}

export function sectionsMatch(
  assignmentSection: string | null | undefined,
  studentSection: string | null | undefined
): boolean {
  const aTok = normalizeSectionToken(assignmentSection);
  if (!aTok) return true;
  const sTok = normalizeSectionToken(studentSection);
  if (!sTok) return false;
  return aTok === sTok;
}

export function readCachedRosterExclusions(): RosterExclusionsMap {
  try {
    const raw = window.localStorage.getItem(ASSIGNMENT_ROSTER_EXCLUSIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as RosterExclusionsMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeCachedRosterExclusions(map: RosterExclusionsMap): void {
  try {
    window.localStorage.setItem(ASSIGNMENT_ROSTER_EXCLUSIONS_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(ROSTER_EXCLUSIONS_EVENT, { detail: map }));
  } catch {
    // Ignore restricted storage contexts
  }
}

export function getHiddenStudentIdsForAssignment(
  map: RosterExclusionsMap | null | undefined,
  assignmentId: string | null | undefined
): string[] {
  if (!map || !assignmentId) return [];
  const entry = map[assignmentId];
  if (!entry || !Array.isArray(entry.hidden_student_ids)) return [];
  return Array.from(new Set(entry.hidden_student_ids.map(String).filter(Boolean)));
}

export function updateCachedAssignmentExclusions(
  assignmentId: string,
  hiddenStudentIds: string[],
  updatedBy?: string | null
): RosterExclusionsMap {
  const current = readCachedRosterExclusions();
  const deduped = Array.from(new Set(hiddenStudentIds.map(String).filter(Boolean)));
  const next: RosterExclusionsMap = { ...current };
  if (deduped.length === 0) {
    delete next[assignmentId];
  } else {
    next[assignmentId] = {
      hidden_student_ids: deduped,
      updated_at: new Date().toISOString(),
      updated_by: updatedBy || null,
    };
  }
  writeCachedRosterExclusions(next);
  return next;
}

/**
 * Explains exactly why a student is (or is not) shown on a teacher's assigned mark sheet.
 */
export function classifyStudentForAssignment(
  student: Pick<StudentRecord, 'student_id' | 'class_id' | 'section_name' | 'enrolled_subject_ids'>,
  assignment: Pick<TeacherAssignmentRecord, 'assignment_id' | 'class_id' | 'subject_id' | 'section_name'>,
  hiddenIds: Set<string>
): StudentAssignmentClassification {
  const isHidden = hiddenIds.has(student.student_id);
  const enrolledList = Array.isArray(student.enrolled_subject_ids)
    ? student.enrolled_subject_ids.map(String).filter(Boolean)
    : [];
  const emptyEnrolledSubjects = enrolledList.length === 0;
  const explicitlyEnrolled = enrolledList.includes(String(assignment.subject_id));
  const sectionMismatch =
    Boolean(normalizeSectionToken(assignment.section_name)) &&
    !sectionsMatch(assignment.section_name, student.section_name);

  if (isHidden) {
    return {
      status: 'HIDDEN',
      isShownOnSheet: false,
      isIrrelevant: true,
      badgeLabel: 'Hidden',
      explanation: 'Manually hidden from this teacher’s assigned list.',
      explicitlyEnrolled,
      emptyEnrolledSubjects,
      sectionMismatch,
      isHidden: true,
    };
  }

  if (sectionMismatch) {
    return {
      status: 'SECTION_MISMATCH',
      isShownOnSheet: false,
      isIrrelevant: true,
      badgeLabel: 'Other Section',
      explanation: `Assignment is strictly for Section ${normalizeSectionToken(assignment.section_name)}; this student is in ${student.section_name || 'no section'} and is excluded.`,
      explicitlyEnrolled,
      emptyEnrolledSubjects,
      sectionMismatch: true,
      isHidden: false,
    };
  }

  if (emptyEnrolledSubjects) {
    return {
      status: 'EMPTY_SUBJECTS_FALLBACK',
      isShownOnSheet: true,
      isIrrelevant: true,
      badgeLabel: 'No Subjects Set',
      explanation:
        'Enrolled subjects are empty, so the server includes this student on EVERY teacher’s sheet in this class and section.',
      explicitlyEnrolled: false,
      emptyEnrolledSubjects: true,
      sectionMismatch: false,
      isHidden: false,
    };
  }

  if (!explicitlyEnrolled) {
    return {
      status: 'NOT_ENROLLED',
      isShownOnSheet: false,
      isIrrelevant: false,
      badgeLabel: 'Not Enrolled',
      explanation: 'Student is enrolled in other subjects, not this one.',
      explicitlyEnrolled: false,
      emptyEnrolledSubjects: false,
      sectionMismatch: false,
      isHidden: false,
    };
  }

  return {
    status: 'ENROLLED',
    isShownOnSheet: true,
    isIrrelevant: false,
    badgeLabel: 'Enrolled',
    explanation: 'Properly linked to this class, subject, and section.',
    explicitlyEnrolled: true,
    emptyEnrolledSubjects: false,
    sectionMismatch: false,
    isHidden: false,
  };
}
