import type { ClassRecord, TeacherAssignmentRecord } from '../types/domain';

const OFFERED_CLASSES_PREFIX = 'hed_college_offered_classes_v1::';
const CLASS_MERGE_PREFS_PREFIX = 'hed_college_class_merge_prefs_v1::';
export const OFFERED_CLASSES_EVENT = 'hed-offered-classes-changed';
export const DISTRICT_CLASS_MERGE_SCOPE = '__DISTRICT_ADMIN__';

export interface CollegeClassMergePrefs {
  enabled: boolean;
  applyToPdfs?: boolean;
  primaryByKey: Record<string, string>;
  labelByKey: Record<string, string>;
}

const DEFAULT_MERGE_PREFS: CollegeClassMergePrefs = {
  enabled: false,
  applyToPdfs: false,
  primaryByKey: {},
  labelByKey: {},
};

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

export function readCollegeClassMergePrefs(collegeId?: string | null): CollegeClassMergePrefs {
  if (!collegeId) return { ...DEFAULT_MERGE_PREFS, primaryByKey: {}, labelByKey: {} };
  try {
    const raw = window.localStorage.getItem(`${CLASS_MERGE_PREFS_PREFIX}${collegeId}`);
    if (!raw) return { ...DEFAULT_MERGE_PREFS, primaryByKey: {}, labelByKey: {} };
    const parsed = JSON.parse(raw) as Partial<CollegeClassMergePrefs>;
    return {
      enabled: Boolean(parsed.enabled),
      applyToPdfs: Boolean(parsed.applyToPdfs),
      primaryByKey:
        parsed.primaryByKey && typeof parsed.primaryByKey === 'object' ? parsed.primaryByKey : {},
      labelByKey:
        parsed.labelByKey && typeof parsed.labelByKey === 'object' ? parsed.labelByKey : {},
    };
  } catch {
    return { ...DEFAULT_MERGE_PREFS, primaryByKey: {}, labelByKey: {} };
  }
}

export function saveCollegeClassMergePrefs(
  collegeId: string | null | undefined,
  prefs: CollegeClassMergePrefs
): void {
  if (!collegeId) return;
  try {
    const clean: CollegeClassMergePrefs = {
      enabled: Boolean(prefs.enabled),
      applyToPdfs: Boolean(prefs.applyToPdfs),
      primaryByKey: { ...prefs.primaryByKey },
      labelByKey: { ...prefs.labelByKey },
    };
    window.localStorage.setItem(`${CLASS_MERGE_PREFS_PREFIX}${collegeId}`, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(OFFERED_CLASSES_EVENT, { detail: { collegeId } }));
  } catch {
    // Ignore storage quota or restricted browsing context errors
  }
}

export function clearCollegeClassMergePrefs(collegeId?: string | null): void {
  if (!collegeId) return;
  try {
    window.localStorage.removeItem(`${CLASS_MERGE_PREFS_PREFIX}${collegeId}`);
    window.dispatchEvent(new CustomEvent(OFFERED_CLASSES_EVENT, { detail: { collegeId } }));
  } catch {
    // Ignore storage errors
  }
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
 * Words that represent genuinely distinct class tracks, shifts, or cohorts.
 * Two classes differing in any of these tokens are never fuzzy-merged together.
 */
const PROTECTED_DISTINCTION_TOKENS = new Set([
  'morning',
  'evening',
  'afternoon',
  'girls',
  'boys',
  'female',
  'male',
  'physics',
  'statistics',
  'economics',
  'biology',
  'mathematics',
  'it',
  'technology',
  'combined',
]);

/**
 * Bounded Levenshtein distance for conservative typo matching within the same year level.
 */
function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function tokenizeNormalizedCore(
  cls: Pick<ClassRecord, 'class_name' | 'class_code' | 'year_level'>
): string[] {
  let text = ` ${(cls.class_name || cls.class_code || '').toLowerCase()} `;

  // Normalize punctuation and separators
  text = text
    .replace(/[().[\]{}/\\_,:;–—-]+/g, ' ')
    .replace(/\s+/g, ' ');

  // Canonicalize multi-word/initialism program names BEFORE stripping standalone "I"/"II"
  text = text
    .replace(/\bi\s*c\s*s\b/g, 'ics')
    .replace(/\bi\s*com\b/g, 'icom')
    .replace(/\bf\s*sc\b/g, ' ')
    .replace(/\bfsc\b/g, ' ')
    .replace(/\bf\s*a\b/g, 'arts');

  // Remove common year / part / intermediate prefixes & suffixes
  const noisePatterns = [
    /\b(first|1st|second|2nd)\s+year\b/g,
    /\byear\s+(i{1,2}|1|2)\b/g,
    /\bpart\s+(i{1,2}|1|2)\b/g,
    /\bhssc\s+(i{1,2}|1|2)?\b/g,
    /\b(xi|xii|11th|12th|11|12)\b/g,
    /\b(inter|intermediate)\b/g,
    /\bclass\b/g,
    /\b(i{1,2}|1|2)\b/g,
  ];
  for (const rx of noisePatterns) {
    text = text.replace(rx, ' ');
  }

  text = text.replace(/\s+/g, ' ').trim();

  // Canonicalize common Pakistani HSSC program spellings and real-world typos
  text = text
    .replace(/\bpre\s*(?:med|mad|md)(?:i?cal|icl|ical)?\b/g, 'pre-medical')
    .replace(/\bpremed(?:ical)?\b/g, 'pre-medical')
    .replace(/\bpre\s*eng(?:g|in+e*ring|e*n+ering|ring)?\b/g, 'pre-engineering')
    .replace(/\bpreeng(?:g|ineering)?\b/g, 'pre-engineering')
    .replace(/\bcomp(?:uter|utr)?\s+sci(?:ence|nce|nece)?\b/g, 'ics')
    .replace(/\bcom+er+ce\b/g, 'icom')
    .replace(/\bgen(?:eral|ral)?\s+sci(?:ence|nce|nece)?\b/g, 'general-science')
    .replace(/\bg\s*sc\b/g, 'general-science')
    .replace(/\bstat(?:istic|istc|st|s)?s?\b/g, 'statistics')
    .replace(/\bphysic(?:s)?\b/g, 'physics')
    .replace(/\bphy\b/g, 'physics')
    .replace(/\becon(?:omic|omics)?\b/g, 'economics')
    .replace(/\bbio(?:logy)?\b/g, 'biology')
    .replace(/\bmath(?:ematic|ematics|s)?\b/g, 'mathematics')
    .replace(/\bhuman(?:it)?ies\b/g, 'arts')
    .replace(/\bhumanties\b/g, 'arts')
    .replace(/\bfa\b/g, 'arts')
    .replace(/\bmed\s+tech(?:nology)?\b/g, 'medical-technology')
    .replace(/\bmedical\s+tech(?:nology)?\b/g, 'medical-technology')
    .replace(/\bin\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = text.split(' ').filter(Boolean);
  const uniqueTokens: string[] = [];
  for (const tok of tokens) {
    if (!uniqueTokens.includes(tok)) uniqueTokens.push(tok);
  }
  return uniqueTokens.sort();
}

/**
 * Generates a normalized grouping key to detect spelling duplicates of the same class
 * within the same year level (e.g., "First year pre medical", "F.Sc Pre-Medical (Part-I)",
 * "Pre Madical 1st Year" -> "y1::pre-medical").
 *
 * Distinct shifts/tracks (e.g., Morning/Evening, ICS Physics/ICS Stats, Girls/Boys)
 * are preserved so genuinely separate classes are never grouped together.
 */
export function normalizeClassFingerprint(
  cls: Pick<ClassRecord, 'class_name' | 'class_code' | 'year_level'>
): string {
  const year = cls.year_level === 2 ? 2 : 1;
  const tokens = tokenizeNormalizedCore(cls);
  const core = tokens.join('-') || (cls.class_code || '').toLowerCase().trim() || 'unknown';
  return `y${year}::${core}`;
}

/**
 * Returns true when two normalized fingerprints in the same year level differ only
 * by a single character typo on a long non-protected program name.
 */
function areFingerprintsTypoEquivalent(fpA: string, fpB: string): boolean {
  if (fpA === fpB) return true;
  const [yearA, coreA] = fpA.split('::');
  const [yearB, coreB] = fpB.split('::');
  if (!coreA || !coreB || yearA !== yearB) return false;
  if (coreA.length < 7 || coreB.length < 7) return false;
  if (/\d/.test(coreA) || /\d/.test(coreB)) return false;

  const tokensA = new Set(coreA.split('-'));
  const tokensB = new Set(coreB.split('-'));
  for (const tok of PROTECTED_DISTINCTION_TOKENS) {
    if (tokensA.has(tok) !== tokensB.has(tok)) return false;
  }

  return levenshteinDistance(coreA, coreB) === 1;
}

const TOKEN_DISPLAY_LABELS: Record<string, string> = {
  'pre-medical': 'Pre-Medical',
  'pre-engineering': 'Pre-Engineering',
  ics: 'ICS',
  icom: 'I.Com',
  'general-science': 'General Science',
  arts: 'FA (Humanities)',
  'medical-technology': 'Medical Technology',
  physics: 'Physics',
  statistics: 'Statistics',
  economics: 'Economics',
  biology: 'Biology',
  mathematics: 'Mathematics',
  it: 'IT',
  morning: 'Morning',
  evening: 'Evening',
  afternoon: 'Afternoon',
  girls: 'Girls',
  boys: 'Boys',
  combined: 'Combined',
};

function toTitleCaseWord(word: string): string {
  if (!word) return '';
  if (word.length <= 2) return word.toUpperCase();
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * Produces a clean, standardized display name for any class record or normalized fingerprint.
 * Example: "First year pre medical" -> "Pre-Medical", "ics physics part i" -> "ICS (Physics)".
 */
export function getCanonicalClassDisplayName(
  cls: Pick<ClassRecord, 'class_name' | 'class_code' | 'year_level'>
): string {
  const fp = normalizeClassFingerprint(cls);
  const core = fp.split('::')[1] || '';
  if (!core || core === 'unknown') {
    return cls.class_name || cls.class_code || 'Class';
  }

  // Known primary programs come first when formatting qualifiers in parentheses
  const priority = [
    'pre-medical',
    'pre-engineering',
    'ics',
    'icom',
    'general-science',
    'arts',
    'medical-technology',
  ];
  const rawTokens = tokenizeNormalizedCore(cls);
  const primary = rawTokens.find((t) => priority.includes(t));
  const rest = rawTokens.filter((t) => t !== primary);

  if (primary) {
    const base = TOKEN_DISPLAY_LABELS[primary] || toTitleCaseWord(primary);
    if (rest.length === 0) return base;
    const qualifier = rest.map((t) => TOKEN_DISPLAY_LABELS[t] || toTitleCaseWord(t)).join(' ');
    if (primary === 'arts') return `FA (${qualifier})`;
    return `${base} (${qualifier})`;
  }

  return rawTokens
    .map((t) =>
      TOKEN_DISPLAY_LABELS[t] ||
      t
        .split('-')
        .map(toTitleCaseWord)
        .join('-')
    )
    .join(' ');
}

export function formatCanonicalClassWithYear(label: string, yearLevel: number): string {
  return `${label} (Year ${yearLevel === 2 ? 'II' : 'I'})`;
}

export interface ClassDuplicateAnalysis {
  fingerprintById: Map<string, string>;
  groupsByFingerprint: Map<string, ClassRecord[]>;
  duplicateIds: Set<string>;
  duplicateGroupCount: number;
}

/**
 * Computes canonical spelling-group keys across a list of classes,
 * coalescing exact matches AND conservative single-character typos within the same year level.
 */
function computeCanonicalKeyMap(classes: ClassRecord[]): Map<string, string> {
  const rawFpById = new Map<string, string>();
  const fpCounts = new Map<string, number>();

  for (const cls of classes) {
    const fp = normalizeClassFingerprint(cls);
    rawFpById.set(cls.class_id, fp);
    fpCounts.set(fp, (fpCounts.get(fp) || 0) + 1);
  }

  // Prefer the most frequent (or lexicographically cleanest) fingerprint as cluster root
  const distinctFps = Array.from(fpCounts.keys()).sort((a, b) => {
    const diff = (fpCounts.get(b) || 0) - (fpCounts.get(a) || 0);
    if (diff !== 0) return diff;
    return a.localeCompare(b);
  });

  const rootByFp = new Map<string, string>();
  for (const fp of distinctFps) {
    let matchedRoot: string | null = null;
    for (const existingRoot of rootByFp.values()) {
      if (areFingerprintsTypoEquivalent(fp, existingRoot)) {
        matchedRoot = existingRoot;
        break;
      }
    }
    rootByFp.set(fp, matchedRoot || fp);
  }

  const keyByClassId = new Map<string, string>();
  for (const cls of classes) {
    const rawFp = rawFpById.get(cls.class_id) || normalizeClassFingerprint(cls);
    keyByClassId.set(cls.class_id, rootByFp.get(rawFp) || rawFp);
  }
  return keyByClassId;
}

export function analyzeClassDuplicates(classes: ClassRecord[]): ClassDuplicateAnalysis {
  const fingerprintById = computeCanonicalKeyMap(classes);
  const allGroups = new Map<string, ClassRecord[]>();

  for (const cls of classes) {
    const fp = fingerprintById.get(cls.class_id) || normalizeClassFingerprint(cls);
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
  const keyMap = computeCanonicalKeyMap(classes);
  return [...classes].sort((a, b) => {
    if (a.year_level !== b.year_level) return a.year_level - b.year_level;
    const fpA = keyMap.get(a.class_id) || normalizeClassFingerprint(a);
    const fpB = keyMap.get(b.class_id) || normalizeClassFingerprint(b);
    if (fpA !== fpB) return fpA.localeCompare(fpB);
    return a.class_name.localeCompare(b.class_name);
  });
}

function pickDefaultPrimaryClass(
  list: ClassRecord[],
  usageCountById: Map<string, number>
): ClassRecord {
  const sorted = [...list].sort((a, b) => {
    const usageDiff = (usageCountById.get(b.class_id) || 0) - (usageCountById.get(a.class_id) || 0);
    if (usageDiff !== 0) return usageDiff;
    const score = (c: ClassRecord) => {
      const hasHyphen = c.class_name.includes('-') ? -2 : 0;
      const hasCaps = /[A-Z]/.test(c.class_name) ? -2 : 0;
      return hasHyphen + hasCaps + c.class_name.length * 0.01;
    };
    const scoreDiff = score(a) - score(b);
    if (Math.abs(scoreDiff) > 0.001) return scoreDiff;
    return (a.created_at || '').localeCompare(b.created_at || '');
  });
  return sorted[0];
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
  const keyMap = computeCanonicalKeyMap(classes);
  const groups = new Map<string, ClassRecord[]>();
  for (const cls of classes) {
    const fp = keyMap.get(cls.class_id) || normalizeClassFingerprint(cls);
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
    const primary = pickDefaultPrimaryClass(list, usageCountById);
    if (primary) keep.push(primary.class_id);
  }
  return keep;
}

export interface ClassMergeGroup {
  canonical_key: string;
  default_label: string;
  canonical_label: string;
  year_level: 1 | 2;
  program_group: string;
  primary_class: ClassRecord;
  primary_class_id: string;
  members: ClassRecord[];
  member_ids: string[];
  member_names: string[];
  total_usage: number;
  is_duplicate: boolean;
}

export interface MergedClassOption {
  canonical_key: string;
  class_id: string; // Primary target class_id for new records
  class_code: string;
  display_name: string;
  year_level: 1 | 2;
  program_group: string;
  member_ids: string[];
  member_names: string[];
  merged_count: number;
  total_usage: number;
  is_merged: boolean;
}

export interface ClassMergeModel {
  enabled: boolean;
  groups: ClassMergeGroup[];
  duplicateGroups: ClassMergeGroup[];
  groupByClassId: Map<string, ClassMergeGroup>;
  primaryClassIdByClassId: Map<string, string>;
  displayNameByClassId: Map<string, string>;
  getDisplayName: (classId: string, fallbackName?: string) => string;
  getMemberIdsForClassId: (classId: string) => string[];
  deduplicateClasses: (
    list: ClassRecord[],
    usageOverrideById?: Map<string, number>
  ) => MergedClassOption[];
  resolveClassIdFromText: (
    rawText: string,
    offeredIds?: string[] | null,
    preferredYear?: 1 | 2 | null
  ) => string;
}

/**
 * Builds a non-destructive virtual merge & normalization model over District classes.
 * Submitted marks, assignments, and student rows keep their original class_id values untouched.
 */
export function buildClassMergeModel(
  allClasses: ClassRecord[],
  prefs: CollegeClassMergePrefs,
  usageCountById: Map<string, number> = new Map()
): ClassMergeModel {
  const keyMap = computeCanonicalKeyMap(allClasses);
  const grouped = new Map<string, ClassRecord[]>();

  for (const cls of allClasses) {
    const key = keyMap.get(cls.class_id) || normalizeClassFingerprint(cls);
    const list = grouped.get(key) || [];
    list.push(cls);
    grouped.set(key, list);
  }

  const groups: ClassMergeGroup[] = [];
  const groupByClassId = new Map<string, ClassMergeGroup>();
  const primaryClassIdByClassId = new Map<string, string>();
  const displayNameByClassId = new Map<string, string>();

  for (const [key, members] of grouped.entries()) {
    const sortedMembers = [...members].sort((a, b) => a.class_name.localeCompare(b.class_name));
    const chosenId = prefs.primaryByKey[key];
    const primary =
      sortedMembers.find((m) => m.class_id === chosenId) ||
      pickDefaultPrimaryClass(sortedMembers, usageCountById);

    const defaultLabel = getCanonicalClassDisplayName(primary);
    const customLabel = (prefs.labelByKey[key] || '').trim();
    const canonicalLabel = customLabel || defaultLabel;

    let totalUsage = 0;
    for (const m of sortedMembers) {
      totalUsage += usageCountById.get(m.class_id) || 0;
    }

    const group: ClassMergeGroup = {
      canonical_key: key,
      default_label: defaultLabel,
      canonical_label: canonicalLabel,
      year_level: primary.year_level === 2 ? 2 : 1,
      program_group: primary.program_group || 'General',
      primary_class: primary,
      primary_class_id: primary.class_id,
      members: sortedMembers,
      member_ids: sortedMembers.map((m) => m.class_id),
      member_names: sortedMembers.map((m) => m.class_name),
      total_usage: totalUsage,
      is_duplicate: sortedMembers.length >= 2,
    };

    groups.push(group);
    for (const m of sortedMembers) {
      groupByClassId.set(m.class_id, group);
      primaryClassIdByClassId.set(
        m.class_id,
        prefs.enabled ? primary.class_id : m.class_id
      );
      displayNameByClassId.set(
        m.class_id,
        prefs.enabled ? canonicalLabel : m.class_name
      );
    }
  }

  groups.sort((a, b) => {
    if (a.year_level !== b.year_level) return a.year_level - b.year_level;
    return a.canonical_label.localeCompare(b.canonical_label);
  });

  const duplicateGroups = groups.filter((g) => g.is_duplicate);

  function getDisplayName(classId: string, fallbackName?: string): string {
    if (!prefs.enabled) return fallbackName || displayNameByClassId.get(classId) || classId;
    return displayNameByClassId.get(classId) || fallbackName || classId;
  }

  function getMemberIdsForClassId(classId: string): string[] {
    if (!classId) return [];
    if (!prefs.enabled) return [classId];
    const grp = groupByClassId.get(classId);
    return grp ? grp.member_ids : [classId];
  }

  function deduplicateClasses(
    list: ClassRecord[],
    usageOverrideById?: Map<string, number>
  ): MergedClassOption[] {
    const counts = usageOverrideById || usageCountById;
    if (!prefs.enabled) {
      return list.map((c) => ({
        canonical_key: keyMap.get(c.class_id) || c.class_id,
        class_id: c.class_id,
        class_code: c.class_code,
        display_name: c.class_name,
        year_level: c.year_level === 2 ? 2 : 1,
        program_group: c.program_group || 'General',
        member_ids: [c.class_id],
        member_names: [c.class_name],
        merged_count: 1,
        total_usage: counts.get(c.class_id) || 0,
        is_merged: false,
      }));
    }

    const byKey = new Map<string, ClassRecord[]>();
    for (const c of list) {
      const grp = groupByClassId.get(c.class_id);
      const key = grp ? grp.canonical_key : c.class_id;
      const bucket = byKey.get(key) || [];
      bucket.push(c);
      byKey.set(key, bucket);
    }

    const options: MergedClassOption[] = [];
    for (const [key, bucket] of byKey.entries()) {
      const grp = groupByClassId.get(bucket[0].class_id);
      if (grp) {
        const total = grp.member_ids.reduce((acc, id) => acc + (counts.get(id) || 0), 0);
        options.push({
          canonical_key: key,
          class_id: grp.primary_class_id,
          class_code: grp.primary_class.class_code,
          display_name: grp.canonical_label,
          year_level: grp.year_level,
          program_group: grp.program_group,
          member_ids: grp.member_ids,
          member_names: grp.member_names,
          merged_count: grp.members.length,
          total_usage: total,
          is_merged: grp.members.length >= 2,
        });
      } else {
        const first = bucket[0];
        options.push({
          canonical_key: key,
          class_id: first.class_id,
          class_code: first.class_code,
          display_name: first.class_name,
          year_level: first.year_level === 2 ? 2 : 1,
          program_group: first.program_group || 'General',
          member_ids: bucket.map((b) => b.class_id),
          member_names: bucket.map((b) => b.class_name),
          merged_count: bucket.length,
          total_usage: bucket.reduce((acc, b) => acc + (counts.get(b.class_id) || 0), 0),
          is_merged: bucket.length >= 2,
        });
      }
    }

    options.sort((a, b) => {
      if (a.year_level !== b.year_level) return a.year_level - b.year_level;
      return a.display_name.localeCompare(b.display_name);
    });
    return options;
  }

  function resolveClassIdFromText(
    rawText: string,
    offeredIds?: string[] | null,
    preferredYear?: 1 | 2 | null
  ): string {
    const clean = rawText.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!clean) return '';

    const pickCanonical = (cls: ClassRecord): string => {
      if (prefs.enabled) {
        const grp = groupByClassId.get(cls.class_id);
        return grp ? grp.primary_class_id : cls.class_id;
      }
      return cls.class_id;
    };

    const classPool =
      preferredYear === 1 || preferredYear === 2
        ? allClasses.filter((c) => (c.year_level === 2 ? 2 : 1) === preferredYear)
        : allClasses;

    // 1. Exact ID, code, or name match within the effective year pool
    const exact = classPool.find(
      (c) =>
        c.class_id.trim().toLowerCase() === clean ||
        c.class_code.trim().toLowerCase() === clean ||
        c.class_name.trim().toLowerCase() === clean
    );
    if (exact) return pickCanonical(exact);

    // 1b. Compact alphanumeric code/name match (e.g., "FSC M 1", "FSC_M_1", "FSC-M-I" -> "FSC-M-1")
    const toCompactCode = (val: string) =>
      val
        .toLowerCase()
        .replace(/[-_\s.]+ii$/i, '2')
        .replace(/[-_\s.]+i$/i, '1')
        .replace(/[^a-z0-9]/g, '');
    const compactClean = toCompactCode(clean);
    if (compactClean) {
      const compactMatch = classPool.find(
        (c) =>
          toCompactCode(c.class_code) === compactClean ||
          toCompactCode(c.class_id) === compactClean ||
          toCompactCode(c.class_name) === compactClean
      );
      if (compactMatch) return pickCanonical(compactMatch);

      // 1c. When Part-I or Part-II is explicitly selected, allow swapping a trailing year token
      // (e.g., "FSC-M-1" -> "FSC-M-2" when Part-II is selected, or "FA-IT" -> "FA-IT-2").
      if (preferredYear === 1 || preferredYear === 2) {
        const targetYearStr = String(preferredYear);
        const swappedBase = compactClean.replace(/[12]$/, '');
        const candidates = new Set<string>([
          `${compactClean}${targetYearStr}`,
          swappedBase && swappedBase !== compactClean ? `${swappedBase}${targetYearStr}` : '',
        ]);
        candidates.delete('');
        const swappedMatch = classPool.find((c) => {
          const codeCompact = toCompactCode(c.class_code);
          const idCompact = toCompactCode(c.class_id);
          return candidates.has(codeCompact) || candidates.has(idCompact);
        });
        if (swappedMatch) return pickCanonical(swappedMatch);
      }
    }

    // 2. Normalized spelling / typo match (strictly honors preferredYear if specified)
    const inferredYear: 1 | 2 | null =
      preferredYear === 1 || preferredYear === 2
        ? preferredYear
        : /\b(second|2nd|part\s*ii|part\s*2|hssc\s*ii|hssc\s*2|xii|12th|year\s*2|year\s*ii)\b/i.test(clean)
          ? 2
          : /\b(first|1st|part\s*i|part\s*1|hssc\s*i|hssc\s*1|xi|11th|year\s*1|year\s*i)\b/i.test(clean)
            ? 1
            : null;

    const candidateYears: Array<1 | 2> = inferredYear ? [inferredYear] : [1, 2];
    const offeredSet = offeredIds ? new Set(offeredIds) : null;

    for (const yr of candidateYears) {
      const probeFp = normalizeClassFingerprint({
        class_name: rawText,
        class_code: '',
        year_level: yr,
      });

      const match = groups.find(
        (g) =>
          g.year_level === yr &&
          (g.canonical_key === probeFp || areFingerprintsTypoEquivalent(probeFp, g.canonical_key)) &&
          (!offeredSet || g.member_ids.some((id) => offeredSet.has(id)))
      );
      if (match) return match.primary_class_id;

      const anyYearMatch = groups.find(
        (g) =>
          g.year_level === yr &&
          (g.canonical_key === probeFp || areFingerprintsTypoEquivalent(probeFp, g.canonical_key))
      );
      if (anyYearMatch) return anyYearMatch.primary_class_id;
    }

    return '';
  }

  return {
    enabled: prefs.enabled,
    groups,
    duplicateGroups,
    groupByClassId,
    primaryClassIdByClassId,
    displayNameByClassId,
    getDisplayName,
    getMemberIdsForClassId,
    deduplicateClasses,
    resolveClassIdFromText,
  };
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
  const keyMap = computeCanonicalKeyMap(classes);
  const targetFp = keyMap.get(params.class_id);
  if (!targetFp) return null;

  return (
    assignments.find((a) => {
      if (!a.is_active) return false;
      if (a.teacher_id !== params.teacher_id) return false;
      if (a.subject_id !== params.subject_id) return false;
      if (a.academic_session.trim() !== params.academic_session.trim()) return false;
      if (a.class_id === params.class_id) return false;
      return keyMap.get(a.class_id) === targetFp;
    }) || null
  );
}

/**
 * Checks whether a candidate class name/code/year collides with existing classes
 * under normalized spelling or single-character typo matching.
 */
export function findMatchingClassDuplicates(
  classes: ClassRecord[],
  probe: Pick<ClassRecord, 'class_name' | 'class_code' | 'year_level'>,
  excludeClassId?: string
): ClassRecord[] {
  const cleanName = probe.class_name.trim();
  if (!cleanName) return [];
  const probeFp = normalizeClassFingerprint(probe);
  return classes.filter((c) => {
    if (excludeClassId && c.class_id === excludeClassId) return false;
    if (c.year_level !== probe.year_level) return false;
    const fp = normalizeClassFingerprint(c);
    return fp === probeFp || areFingerprintsTypoEquivalent(probeFp, fp);
  });
}

/**
 * Resolves the localStorage scope key for class merge preferences based on user role.
 */
export function getClassMergeScopeForUser(
  user?: { role?: string; college_id?: string | null } | null
): string {
  if (
    user &&
    (user.role === 'COLLEGE_CONTROLLER' || user.role === 'TEACHER') &&
    user.college_id
  ) {
    return user.college_id;
  }
  return DISTRICT_CLASS_MERGE_SCOPE;
}

/**
 * Returns the class display label to print on official PDFs (DMCs, Gazettes, Slips, Award Lists).
 * Uses normalized label only when both virtual merge and applyToPdfs are explicitly enabled.
 */
export function formatClassNameForPdf(
  model: ClassMergeModel,
  prefs: CollegeClassMergePrefs,
  classId: string | undefined | null,
  fallbackName?: string
): string {
  if (prefs.enabled && prefs.applyToPdfs && classId) {
    return model.getDisplayName(classId, fallbackName);
  }
  return fallbackName || classId || 'Class';
}

