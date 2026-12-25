import type { SubjectRecord } from '../types/domain';

const OFFERED_SUBJECTS_PREFIX = 'hed_college_offered_subjects_v1::';
export const OFFERED_SUBJECTS_EVENT = 'hed-offered-subjects-changed';

export function readCollegeOfferedSubjectIds(collegeId?: string | null): string[] | null {
  if (!collegeId) return null;
  try {
    const raw = window.localStorage.getItem(`${OFFERED_SUBJECTS_PREFIX}${collegeId}`);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((id) => String(id)).filter(Boolean);
  } catch {
    return null;
  }
}

export function saveCollegeOfferedSubjectIds(
  collegeId: string | null | undefined,
  subjectIds: string[]
): void {
  if (!collegeId) return;
  try {
    const unique = Array.from(new Set(subjectIds.map((id) => String(id)).filter(Boolean)));
    window.localStorage.setItem(`${OFFERED_SUBJECTS_PREFIX}${collegeId}`, JSON.stringify(unique));
    window.dispatchEvent(new CustomEvent(OFFERED_SUBJECTS_EVENT, { detail: { collegeId } }));
  } catch {
    // Ignore storage quota or restricted browsing context errors
  }
}

export function clearCollegeOfferedSubjectIds(collegeId?: string | null): void {
  if (!collegeId) return;
  try {
    window.localStorage.removeItem(`${OFFERED_SUBJECTS_PREFIX}${collegeId}`);
    window.dispatchEvent(new CustomEvent(OFFERED_SUBJECTS_EVENT, { detail: { collegeId } }));
  } catch {
    // Ignore storage errors
  }
}

export function includeCollegeOfferedSubjectId(
  collegeId: string | null | undefined,
  subjectId: string
): void {
  if (!collegeId || !subjectId) return;
  const current = readCollegeOfferedSubjectIds(collegeId);
  if (current === null) return;
  if (!current.includes(subjectId)) {
    saveCollegeOfferedSubjectIds(collegeId, [...current, subjectId]);
  }
}

export function hideCollegeOfferedSubjectId(
  collegeId: string | null | undefined,
  subjectId: string,
  allSubjectIds: string[]
): void {
  if (!collegeId || !subjectId) return;
  const base = readCollegeOfferedSubjectIds(collegeId) ?? allSubjectIds;
  saveCollegeOfferedSubjectIds(
    collegeId,
    base.filter((id) => String(id) !== String(subjectId))
  );
}

export function filterSubjectsForCollege(
  allSubjects: SubjectRecord[],
  offeredIds: string[] | null,
  alwaysIncludeIds?: Iterable<string>
): SubjectRecord[] {
  if (offeredIds === null) return allSubjects;
  const allowed = new Set(offeredIds);
  if (alwaysIncludeIds) {
    for (const id of alwaysIncludeIds) {
      if (id) allowed.add(String(id));
    }
  }
  return allSubjects.filter((s) => allowed.has(s.subject_id));
}
