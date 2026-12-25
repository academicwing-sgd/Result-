import type { ClassRecord, TeacherAssignmentRecord } from '../types/domain';

const OFFERED_CLASSES_PREFIX = 'hed_college_offered_classes_v1::';
export const OFFERED_CLASSES_EVENT = 'hed-offered-classes-changed';

export function readCollegeOfferedClassIds(collegeId?: string | null): string[] | null {
  if (!collegeId) return null;
  try {
    const raw = window.localStorage.getItem(`${OFFERED_CLASSES_PREFIX}${collegeId}`);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((id) => String(id)).filter(Boolean);
  } catch {
    return null;
  }
}

export function saveCollegeOfferedClassIds(
  collegeId: string | null | undefined,
  classIds: string[]
): void {
  if (!collegeId) return;
  try {
    const unique = Array.from(new Set(classIds.map((id) => String(id)).filter(Boolean)));
    window.localStorage.setItem(`${OFFERED_CLASSES_PREFIX}${collegeId}`, JSON.stringify(unique));
    window.dispatchEvent(new CustomEvent(OFFERED_CLASSES_EVENT, { detail: { collegeId } }));
  } catch {
    // Ignore storage quota or restricted browsing context errors
  }
}

export function clearCollegeOfferedClassIds(collegeId?: string | null): void {
  if (!collegeId) return;
  try {
    window.localStorage.removeItem(`${OFFERED_CLASSES_PREFIX}${collegeId}`);
    window.dispatchEvent(new CustomEvent(OFFERED_CLASSES_EVENT, { detail: { collegeId } }));
  } catch {
    // Ignore storage errors
  }
}

export function hideCollegeOfferedClassId(
  collegeId: string | null | undefined,
  classId: string,
  allClassIds: string[]
): void {
  if (!collegeId || !classId) return;
  const base = readCollegeOfferedClassIds(collegeId) ?? allClassIds;
  saveCollegeOfferedClassIds(
    collegeId,
    base.filter((id) => String(id) !== String(classId))
  );
}

export function filterClassesForCollege(
  allClasses: ClassRecord[],
  offeredIds: string[] | null,
  alwaysIncludeIds?: Iterable<string>
): ClassRecord[] {
  if (offeredIds === null) return allClasses;
  const allowed = new Set(offeredIds);
  if (alwaysIncludeIds) {
    for (const id of alwaysIncludeIds) {
      if (id) allowed.add(String(id));
    }
  }
  return allClasses.filter((c) => allowed.has(c.class_id));
}

/**
 * Generates a normalized grouping key to detect spelling duplicates of the same class
 * within the same year level (e.g., "First year pre medical", "F.Sc Pre-Medical (Part-I)",
 * "Pre Medical 1st Year" -> "y1::pre-medical").
 *
 * Distinct shifts/tracks (e.g., Morning/Evening, ICS Physics/ICS Stats, Girls/Boys)
 * are preserved so genuinely separate classes are never grouped together.
 */
export function normalizeClassFingerprint(cls: Pick<ClassRecord, 'class_name' | 'class_code' | 'year_level'>): string {
  const year = cls.year_level === 2 ? 2 : 1;
  let text = ` ${(cls.class_name || cls.class_code || '').toLowerCase()} `;

  // Normalize punctuation and separators
  text = text
    .replace(/[().[\]{}/\\_,:;–—-]+/g, ' ')
    .replace(/\s+/g, ' ');

  // Remove common year / part / intermediate prefixes & suffixes
  const noisePatterns = [
    /\b(first|1st|second|2nd)\s+year\b/g,
    /\byear\s+(i{1,2}|1|2)\b/g,
    /\bpart\s+(i{1,2}|1|2)\b/g,
    /\bhssc\s+(i{1,2}|1|2)?\b/g,
    /\b(xi|xii|11th|12th|11|12)\b/g,
    /\b(inter|intermediate)\b/g,
    /\bf\s*sc\b/g,
    /\bfsc\b/g,
    /\bf\s*a\b/g,
    /\bclass\b/g,
    /\b(i{1,2}|1|2)\b/g,
  ];
  for (const rx of noisePatterns) {
    text = text.replace(rx, ' ');
  }

  text = text.replace(/\s+/g, ' ').trim();

  // Canonicalize common Pakistani HSSC program spellings
  text = text
    .replace(/\bpre\s*med(?:ical)?\b/g, 'pre-medical')
    .replace(/\bpre\s*eng(?:g|ineering)?\b/g, 'pre-engineering')
    .replace(/\bi\s*c\s*s\b/g, 'ics')
    .replace(/\bcomp(?:uter)?\s+sci(?:ence)?\b/g, 'ics')
    .replace(/\bi\s*com\b/g, 'icom')
    .replace(/\bcommerce\b/g, 'icom')
    .replace(/\bgen(?:eral)?\s+sci(?:ence)?\b/g, 'general-science')
    .replace(/\bg\s*sc\b/g, 'general-science')
    .replace(/\bstat(?:istics|s)?\b/g, 'statistics')
    .replace(/\bphy(?:sics)?\b/g, 'physics')
    .replace(/\becon(?:omics)?\b/g, 'economics')
    .replace(/\bbio(?:logy)?\b/g, 'biology')
    .replace(/\bmath(?:ematics|s)?\b/g, 'mathematics')
    .replace(/\bhumanities\b/g, 'arts')
    .replace(/\bfa\b/g, 'arts')
    .replace(/\bin\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Collapse repeated tokens (e.g. "ics ics" -> "ics")
  const tokens = text.split(' ').filter(Boolean);
  const uniqueTokens: string[] = [];
  for (const tok of tokens) {
    if (!uniqueTokens.includes(tok)) uniqueTokens.push(tok);
  }
  const core = uniqueTokens.sort().join('-') || (cls.class_code || '').toLowerCase().trim() || 'unknown';
  return `y${year}::${core}`;
}

export interface ClassDuplicateAnalysis {
  fingerprintById: Map<string, string>;
  groupsByFingerprint: Map<string, ClassRecord[]>;
  duplicateIds: Set<string>;
  duplicateGroupCount: number;
}

export function analyzeClassDuplicates(classes: ClassRecord[]): ClassDuplicateAnalysis {
  const fingerprintById = new Map<string, string>();
  const allGroups = new Map<string, ClassRecord[]>();

  for (const cls of classes) {
    const fp = normalizeClassFingerprint(cls);
    fingerprintById.set(cls.class_id, fp);
    const list = allGroups.get(fp) || [];
    list.push(cls);
    allGroups.set(fp, list);
  }

  const groupsByFingerprint = new Map<string, ClassRecord[]>();
  const duplicateIds = new Set<string>();
  for (const [fp, list] of allGroups.entries()) {
    if (list.length >= 2) {
      groupsByFingerprint.set(fp, list);
      for (const item of list) {
        duplicateIds.add(item.class_id);
      }
    }
  }

  return {
    fingerprintById,
    groupsByFingerprint,
    duplicateIds,
    duplicateGroupCount: groupsByFingerprint.size,
  };
}

/**
 * Sorts classes so duplicate spelling variants appear right next to each other
 * inside the selector modal, ordered by Year level then normalized name.
 */
export function sortClassesGroupingDuplicates(classes: ClassRecord[]): ClassRecord[] {
  return [...classes].sort((a, b) => {
    if (a.year_level !== b.year_level) return a.year_level - b.year_level;
    const fpA = normalizeClassFingerprint(a);
    const fpB = normalizeClassFingerprint(b);
    if (fpA !== fpB) return fpA.localeCompare(fpB);
    return a.class_name.localeCompare(b.class_name);
  });
}

/**
 * Recommends a clean deduplicated set of class IDs for a college:
 * - Always keeps every class that already has active usage (assignments or students).
 * - For unused duplicate spelling groups, picks the single cleanest representative.
 */
export function recommendUniqueClassIds(
  classes: ClassRecord[],
  usageCountById: Map<string, number>
): string[] {
  const groups = new Map<string, ClassRecord[]>();
  for (const cls of classes) {
    const fp = normalizeClassFingerprint(cls);
    const list = groups.get(fp) || [];
    list.push(cls);
    groups.set(fp, list);
  }

  const keep: string[] = [];
  for (const list of groups.values()) {
    const used = list.filter((c) => (usageCountById.get(c.class_id) || 0) > 0);
    if (used.length > 0) {
      for (const u of used) keep.push(u.class_id);
      continue;
    }
    const sorted = [...list].sort((a, b) => {
      // Prefer properly hyphenated/shorter standard names and earliest creation
      const score = (c: ClassRecord) => {
        const hasHyphen = c.class_name.includes('-') ? -2 : 0;
        const hasCaps = /[A-Z]/.test(c.class_name) ? -2 : 0;
        return hasHyphen + hasCaps + c.class_name.length * 0.01;
      };
      const diff = score(a) - score(b);
      if (Math.abs(diff) > 0.001) return diff;
      return (a.created_at || '').localeCompare(b.created_at || '');
    });
    if (sorted[0]) keep.push(sorted[0].class_id);
  }
  return keep;
}

/**
 * Finds an existing active assignment for the same teacher, subject, and session
 * mapped to a DIFFERENT class_id that looks like a spelling duplicate of the selected class.
 */
export function findSimilarClassAssignmentWarning(
  assignments: TeacherAssignmentRecord[],
  classes: ClassRecord[],
  params: {
    teacher_id: string;
    class_id: string;
    subject_id: string;
    academic_session: string;
    is_active: boolean;
  }
): TeacherAssignmentRecord | null {
  if (!params.is_active || !params.teacher_id || !params.class_id || !params.subject_id) {
    return null;
  }
  const classById = new Map(classes.map((c) => [c.class_id, c]));
  const selectedClass = classById.get(params.class_id);
  if (!selectedClass) return null;
  const targetFp = normalizeClassFingerprint(selectedClass);

  return (
    assignments.find((a) => {
      if (!a.is_active) return false;
      if (a.teacher_id !== params.teacher_id) return false;
      if (a.subject_id !== params.subject_id) return false;
      if (a.academic_session.trim() !== params.academic_session.trim()) return false;
      if (a.class_id === params.class_id) return false;
      const otherClass = classById.get(a.class_id);
      if (!otherClass) return false;
      return normalizeClassFingerprint(otherClass) === targetFp;
    }) || null
  );
}
