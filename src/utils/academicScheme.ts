import type {
  AcademicSchemeGroup,
  AcademicSchemeState,
  AcademicSchemeStreamKey,
  AcademicYearLevel,
  ClassRecord,
  SubjectRecord,
} from '../types/domain';
import { normalizeClassFingerprint } from './collegeClassesFilter';

export const ACADEMIC_SCHEME_SETTING_KEY = 'ACADEMIC_SCHEME_CONFIG_JSON';
export const ACADEMIC_SCHEME_STORAGE_KEY = 'hed_academic_scheme_config_v1';
export const ACADEMIC_SCHEME_EVENT = 'hed-academic-scheme-changed';

export interface SchemeStreamMeta {
  key: AcademicSchemeStreamKey;
  label: string;
  shortLabel: string;
  subtitle: string;
}

export const STANDARD_SCHEME_STREAMS: readonly SchemeStreamMeta[] = [
  {
    key: 'FSC_PRE_MED',
    label: 'F.Sc Pre-Med',
    shortLabel: 'Pre-Med',
    subtitle: 'Biology, Chemistry, Physics & compulsory subjects',
  },
  {
    key: 'FSC_PRE_ENG',
    label: 'F.Sc Pre-Eng',
    shortLabel: 'Pre-Eng',
    subtitle: 'Mathematics, Chemistry, Physics & compulsory subjects',
  },
  {
    key: 'ICS',
    label: 'ICS',
    shortLabel: 'ICS',
    subtitle: 'Computer Science, Mathematics, Physics / Stats / Econ',
  },
  {
    key: 'FA_IT',
    label: 'F.A-IT',
    shortLabel: 'F.A-IT',
    subtitle: 'Information Technology / Computer with humanities',
  },
  {
    key: 'FA',
    label: 'F.A',
    shortLabel: 'F.A',
    subtitle: 'Humanities / Arts electives & compulsory subjects',
  },
] as const;

export const OTHER_SCHEME_STREAM: SchemeStreamMeta = {
  key: 'OTHER',
  label: 'Other Classes',
  shortLabel: 'Other',
  subtitle: 'Additional District classes outside the 5 standard streams',
};

export const YEAR_LEVEL_OPTIONS: ReadonlyArray<{
  year: AcademicYearLevel;
  title: string;
  subtitle: string;
}> = [
  { year: 1, title: 'Part-I', subtitle: '1st Year / HSSC-I' },
  { year: 2, title: 'Part-II', subtitle: '2nd Year / HSSC-II' },
];

export function makeSchemeGroupKey(
  yearLevel: AcademicYearLevel,
  streamKey: AcademicSchemeStreamKey
): string {
  return `Y${yearLevel}::${streamKey}`;
}

export function getSchemeStreamMeta(streamKey: AcademicSchemeStreamKey): SchemeStreamMeta {
  const found = STANDARD_SCHEME_STREAMS.find((s) => s.key === streamKey);
  return found || OTHER_SCHEME_STREAM;
}

export function createEmptyAcademicScheme(): AcademicSchemeState {
  return {
    version: 1,
    groups: {},
    is_locked: false,
    locked_at: null,
    locked_by: null,
    locked_by_name: null,
    updated_at: null,
    updated_by: null,
    updated_by_name: null,
  };
}

/**
 * Maps an existing District ClassRecord to one of the 5 standard scheme streams
 * (or 'OTHER' if it belongs to another group like I.Com / General Science).
 * Strictly read-only: never modifies the ClassRecord itself.
 */
export function classifyClassToSchemeStream(
  cls: Pick<ClassRecord, 'class_name' | 'class_code' | 'year_level' | 'program_group'>
): AcademicSchemeStreamKey {
  const combined = `${cls.class_code || ''} ${cls.class_name || ''} ${cls.program_group || ''}`
    .replace(/[-_./(),:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  // Check explicit compact code prefixes first (e.g. FSC-M-1, FSC-E-1, ICS-P-1, FA-IT-1, FA-1)
  const code = (cls.class_code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (/^fscm/.test(code) || /^premed/.test(code)) return 'FSC_PRE_MED';
  if (/^fsce/.test(code) || /^preeng/.test(code)) return 'FSC_PRE_ENG';
  if (/^ics/.test(code)) return 'ICS';
  if (/^fait/.test(code)) return 'FA_IT';
  if (/^fa[12]?$/.test(code) || /^fahum/.test(code)) return 'FA';

  const fpCore = normalizeClassFingerprint(cls).split('::')[1] || '';
  const fpTokens = new Set(fpCore.split('-').filter(Boolean));

  if (
    fpTokens.has('pre-medical') ||
    /\bpre\s*(?:med|mad|md)\b|\bmedical\b/.test(combined)
  ) {
    return 'FSC_PRE_MED';
  }
  if (
    fpTokens.has('pre-engineering') ||
    /\bpre\s*eng\b|\bengineering\b/.test(combined)
  ) {
    return 'FSC_PRE_ENG';
  }
  if (
    fpTokens.has('ics') ||
    /\bics\b|\bi\s*c\s*s\b|\bcomp(?:uter)?\s+sci/.test(combined)
  ) {
    return 'ICS';
  }
  if (
    (fpTokens.has('arts') && fpTokens.has('it')) ||
    /\bf\s*a\s+i\s*t\b|\bfa\s+it\b|\barts\s+it\b|\bhumanities\s+it\b/.test(combined)
  ) {
    return 'FA_IT';
  }
  if (
    fpTokens.has('arts') &&
    !fpTokens.has('it') &&
    !fpTokens.has('icom') &&
    !fpTokens.has('general-science')
  ) {
    return 'FA';
  }
  if (/\bf\s*a\b|\bhumanities\b|\barts\b/.test(combined)) {
    return 'FA';
  }
  return 'OTHER';
}

function getSubjectSearchBlob(sub: SubjectRecord): string {
  return `${sub.subject_code || ''} ${sub.subject_name || ''} ${sub.stream || ''}`
    .toLowerCase()
    .replace(/[-_./]+/g, ' ');
}

function subjectMatchesYear(sub: SubjectRecord, yearLevel: AcademicYearLevel): boolean {
  const code = (sub.subject_code || '').trim().toUpperCase();
  const name = (sub.subject_name || '').trim().toLowerCase();
  // Explicit year suffix like PHY-1 / PHY-2 or 101/201 or Part-I / Part-II
  if (/[-_\s]1$/.test(code) || /\b(part\s*i|part\s*1|1st\s*year|first\s*year)\b/.test(name)) {
    return yearLevel === 1;
  }
  if (/[-_\s]2$/.test(code) || /\b(part\s*ii|part\s*2|2nd\s*year|second\s*year)\b/.test(name)) {
    return yearLevel === 2;
  }
  if (/\b1\d{2}\b/.test(code)) return yearLevel === 1;
  if (/\b2\d{2}\b/.test(code)) return yearLevel === 2;
  // Shared/year-agnostic subject codes apply to both years
  return true;
}

/**
 * Suggests default SubjectRecord IDs for a given (Year, Stream) group based on
 * Pakistani HSSC curriculum naming conventions. Used only when initializing an
 * empty slot or when Admin clicks "Auto-Suggest Defaults".
 */
export function suggestSubjectsForGroup(
  subjects: SubjectRecord[],
  yearLevel: AcademicYearLevel,
  streamKey: AcademicSchemeStreamKey
): string[] {
  const picked: string[] = [];
  for (const sub of subjects) {
    if (!sub.is_active) continue;
    if (!subjectMatchesYear(sub, yearLevel)) continue;
    const blob = getSubjectSearchBlob(sub);
    const code = (sub.subject_code || '').toUpperCase();

    const isUrdu = /\burdu\b/.test(blob) || code.startsWith('URD');
    const isEnglish = /\benglish\b/.test(blob) || code.startsWith('ENG');
    const isIslamiatComp =
      (/\bislamiat\b|\bislamiyat\b|\bislamic\s+studies\b/.test(blob) &&
        !/elective|ikh|isl\s*e/.test(blob) &&
        !code.startsWith('ISL-E') &&
        !code.startsWith('ISLE')) ||
      code === 'ISLC' ||
      code.startsWith('ISLC-');
    const isPakStudies =
      /\bpak(?:istan)?\s+stud/.test(blob) || code.startsWith('PS-') || code.startsWith('PST');
    const isThq = /\btarjuma|\bthq\b|\bquran\b/.test(blob) || code.startsWith('THQ');
    const isEthics = /\bethics\b/.test(blob);

    const isCompulsoryForYear =
      isUrdu ||
      isEnglish ||
      isThq ||
      (yearLevel === 1 ? isIslamiatComp || isEthics : isPakStudies);

    if (isCompulsoryForYear && streamKey !== 'OTHER') {
      picked.push(sub.subject_id);
      continue;
    }

    const isBio = /\bbiology\b|\bbio\b/.test(blob) || code.startsWith('BIO');
    const isChem = /\bchemistry\b|\bchem\b/.test(blob) || code.startsWith('CHEM');
    const isPhy = /\bphysics\b|\bphy\b/.test(blob) || code.startsWith('PHY');
    const isMath = /\bmath(?:ematic|s)?\b/.test(blob) || code.startsWith('MATH');
    const isComp =
      /\bcomputer\b|\bcomp\b|\binformation\s+tech|\bics\b/.test(blob) || code.startsWith('COMP');
    const isStat = /\bstat(?:istic)?s?\b/.test(blob) || code.startsWith('STG') || code.startsWith('STAT');
    const isEcon = /\beconomic/.test(blob) || code.startsWith('ECO');
    const isArtsElective =
      /\bcivics?\b|\beducation\b|\bhealth\b|\bhpe\b|\blibrary\b|\bislamiat\s*elect|\bisl\s*e\b|\bpsycholog|\bsociolog|\bpunjabi\b|\barabic\b|\bpersian\b|\bhistory\b|\bgeograph|\bhome\s*econ|\bfine\s*art/.test(
        blob
      ) ||
      ['CIV', 'EDU', 'HPE', 'LIB', 'ISL-E', 'ISLE', 'PSY', 'SOC', 'PUN', 'ARB'].some((p) =>
        code.startsWith(p)
      );

    if (streamKey === 'FSC_PRE_MED' && (isBio || isChem || isPhy)) {
      picked.push(sub.subject_id);
    } else if (streamKey === 'FSC_PRE_ENG' && (isMath || isChem || isPhy)) {
      picked.push(sub.subject_id);
    } else if (streamKey === 'ICS' && (isComp || isMath || isPhy || isStat || isEcon)) {
      picked.push(sub.subject_id);
    } else if (streamKey === 'FA_IT' && (isComp || isArtsElective)) {
      picked.push(sub.subject_id);
    } else if (streamKey === 'FA' && isArtsElective) {
      picked.push(sub.subject_id);
    }
  }
  return Array.from(new Set(picked));
}

/**
 * Ensures every standard (Part-I / Part-II × 5 classes) slot exists in the scheme,
 * preserving saved selections and optionally auto-linking existing classes for
 * unconfigured slots.
 */
export function buildNormalizedSchemeGroups(
  existing: AcademicSchemeState | null | undefined,
  classes: ClassRecord[],
  subjects: SubjectRecord[]
): Record<string, AcademicSchemeGroup> {
  const savedGroups = existing?.groups || {};
  const hasAnySavedGroup = Object.keys(savedGroups).length > 0;

  const classesByGroupKey = new Map<string, string[]>();
  const otherKeysWithClasses = new Set<AcademicYearLevel>();
  for (const cls of classes) {
    const year: AcademicYearLevel = cls.year_level === 2 ? 2 : 1;
    const stream = classifyClassToSchemeStream(cls);
    const key = makeSchemeGroupKey(year, stream);
    const list = classesByGroupKey.get(key) || [];
    list.push(cls.class_id);
    classesByGroupKey.set(key, list);
    if (stream === 'OTHER') {
      otherKeysWithClasses.add(year);
    }
  }

  const validClassIds = new Set(classes.map((c) => c.class_id));
  const validSubjectIds = new Set(subjects.map((s) => s.subject_id));

  const nextGroups: Record<string, AcademicSchemeGroup> = {};
  const years: AcademicYearLevel[] = [1, 2];

  for (const year of years) {
    const streamsToInclude: SchemeStreamMeta[] = [...STANDARD_SCHEME_STREAMS];
    const otherKey = makeSchemeGroupKey(year, 'OTHER');
    if (otherKeysWithClasses.has(year) || savedGroups[otherKey]) {
      streamsToInclude.push(OTHER_SCHEME_STREAM);
    }

    for (const meta of streamsToInclude) {
      const key = makeSchemeGroupKey(year, meta.key);
      const saved = savedGroups[key];
      if (saved) {
        nextGroups[key] = {
          key,
          year_level: year,
          stream_key: meta.key,
          label: saved.label || meta.label,
          class_ids: Array.from(
            new Set((saved.class_ids || []).filter((id) => classes.length === 0 || validClassIds.has(id)))
          ),
          subject_ids: Array.from(
            new Set(
              (saved.subject_ids || []).filter((id) => subjects.length === 0 || validSubjectIds.has(id))
            )
          ),
        };
      } else {
        nextGroups[key] = {
          key,
          year_level: year,
          stream_key: meta.key,
          label: meta.label,
          class_ids: classesByGroupKey.get(key) || [],
          subject_ids: hasAnySavedGroup ? [] : suggestSubjectsForGroup(subjects, year, meta.key),
        };
      }
    }
  }

  return nextGroups;
}

export function readCachedAcademicScheme(): AcademicSchemeState | null {
  try {
    const raw = window.localStorage.getItem(ACADEMIC_SCHEME_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AcademicSchemeState>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      version: Number(parsed.version) || 1,
      groups: parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : {},
      is_locked: Boolean(parsed.is_locked),
      locked_at: parsed.locked_at || null,
      locked_by: parsed.locked_by || null,
      locked_by_name: parsed.locked_by_name || null,
      updated_at: parsed.updated_at || null,
      updated_by: parsed.updated_by || null,
      updated_by_name: parsed.updated_by_name || null,
    };
  } catch {
    return null;
  }
}

export function writeCachedAcademicScheme(state: AcademicSchemeState): void {
  try {
    window.localStorage.setItem(ACADEMIC_SCHEME_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(ACADEMIC_SCHEME_EVENT, { detail: state }));
  } catch {
    // Ignore storage quota or restricted browsing context errors
  }
}

export function isUnknownActionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.includes('UNKNOWN_ACTION') || msg.includes('Route not found');
}

export function areSchemeGroupsEqual(
  a: Record<string, AcademicSchemeGroup>,
  b: Record<string, AcademicSchemeGroup>
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const ga = a[key];
    const gb = b[key];
    if (!gb) return false;
    if (ga.label !== gb.label) return false;
    if (ga.class_ids.length !== gb.class_ids.length) return false;
    if (ga.subject_ids.length !== gb.subject_ids.length) return false;
    const clsB = new Set(gb.class_ids);
    for (const id of ga.class_ids) {
      if (!clsB.has(id)) return false;
    }
    const subB = new Set(gb.subject_ids);
    for (const id of ga.subject_ids) {
      if (!subB.has(id)) return false;
    }
  }
  return true;
}

export function formatLockTimestamp(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-PK', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export interface ResolvedClassSchemeInfo {
  group: AcademicSchemeGroup | null;
  yearLevel: AcademicYearLevel;
  streamKey: AcademicSchemeStreamKey;
  label: string;
  subjectIds: string[];
  hasConfiguredSubjects: boolean;
}

/**
 * Resolves the Part-I / Part-II scheme group and mapped subject IDs for a given ClassRecord.
 * Checks explicit `class_ids` links in the saved scheme first, then falls back to
 * `classifyClassToSchemeStream(cls)` + `year_level`. When no scheme has been saved yet,
 * falls back to suggested subjects for that (year, stream) so workflows still benefit right away.
 */
export function resolveSchemeForClass(
  scheme: AcademicSchemeState | null | undefined,
  cls: ClassRecord | null | undefined,
  subjects: SubjectRecord[]
): ResolvedClassSchemeInfo | null {
  if (!cls) return null;
  const yearLevel: AcademicYearLevel = cls.year_level === 2 ? 2 : 1;
  const groups = scheme?.groups || {};
  const hasSavedGroups = Object.keys(groups).length > 0;

  let matchedGroup: AcademicSchemeGroup | null = null;
  for (const grp of Object.values(groups)) {
    if (grp.year_level === yearLevel && Array.isArray(grp.class_ids) && grp.class_ids.includes(cls.class_id)) {
      matchedGroup = grp;
      break;
    }
  }

  const streamKey: AcademicSchemeStreamKey = matchedGroup
    ? matchedGroup.stream_key
    : classifyClassToSchemeStream(cls);

  if (!matchedGroup && hasSavedGroups) {
    const candidate = groups[makeSchemeGroupKey(yearLevel, streamKey)];
    if (candidate) matchedGroup = candidate;
  }

  const meta = getSchemeStreamMeta(streamKey);
  const yearLabel = yearLevel === 2 ? 'Part-II' : 'Part-I';
  const validSubjectIds = new Set(subjects.map((s) => s.subject_id));

  let subjectIds: string[] = [];
  if (matchedGroup && Array.isArray(matchedGroup.subject_ids) && matchedGroup.subject_ids.length > 0) {
    subjectIds = matchedGroup.subject_ids.filter((id) => validSubjectIds.has(id));
  } else if (!hasSavedGroups && streamKey !== 'OTHER') {
    subjectIds = suggestSubjectsForGroup(subjects, yearLevel, streamKey);
  }

  return {
    group: matchedGroup,
    yearLevel,
    streamKey,
    label: `${yearLabel} · ${matchedGroup?.label || meta.label}`,
    subjectIds: Array.from(new Set(subjectIds)),
    hasConfiguredSubjects: subjectIds.length > 0,
  };
}

/**
 * Returns true if the given SubjectRecord matches the requested HSSC year (or is year-agnostic).
 */
export function doesSubjectMatchYear(
  sub: SubjectRecord,
  yearLevel: AcademicYearLevel
): boolean {
  return subjectMatchesYear(sub, yearLevel);
}

/**
 * Identifies compulsory HSSC subjects for a given year:
 * - Part-I: Urdu, English, Tarjuma-tul-Quran, Islamiat Compulsory
 * - Part-II: Urdu, English, Tarjuma-tul-Quran, Pakistan Studies
 * Ethics stays selectable under optional subjects for non-Muslim students.
 */
export function isCompulsorySubjectForYear(
  sub: SubjectRecord,
  yearLevel: AcademicYearLevel
): boolean {
  const blob = getSubjectSearchBlob(sub);
  const code = (sub.subject_code || '').toUpperCase();

  const isUrdu = /\burdu\b/.test(blob) || code.startsWith('URD');
  const isEnglish = /\benglish\b/.test(blob) || code.startsWith('ENG');
  const isIslamiatComp =
    (/\bislamiat\b|\bislamiyat\b|\bislamic\s+studies\b/.test(blob) &&
      !/elective|ikh|isl\s*e/.test(blob) &&
      !code.startsWith('ISL-E') &&
      !code.startsWith('ISLE')) ||
    code === 'ISLC' ||
    code.startsWith('ISLC-');
  const isPakStudies =
    /\bpak(?:istan)?\s+stud/.test(blob) || code.startsWith('PS-') || code.startsWith('PST');
  const isThq = /\btarjuma|\bthq\b|\bquran\b/.test(blob) || code.startsWith('THQ');

  return isUrdu || isEnglish || isThq || (yearLevel === 1 ? isIslamiatComp : isPakStudies);
}

/**
 * Splits active subjects for the selected year into compulsory (auto-included)
 * and optional/elective (chosen by the controller).
 */
export function partitionSubjectsByCompulsory(
  subjects: SubjectRecord[],
  yearLevel: AcademicYearLevel
): { compulsory: SubjectRecord[]; optional: SubjectRecord[] } {
  const compulsory: SubjectRecord[] = [];
  const optional: SubjectRecord[] = [];
  for (const sub of subjects) {
    if (!sub.is_active) continue;
    if (!subjectMatchesYear(sub, yearLevel)) continue;
    if (isCompulsorySubjectForYear(sub, yearLevel)) {
      compulsory.push(sub);
    } else {
      optional.push(sub);
    }
  }
  return { compulsory, optional };
}

/**
 * Parses a pure Year / Part token like "Part-I", "1st Year", "1", "Part-II", "2nd Year", "2",
 * "HSSC-I", "HSSC-II", "11", "12", etc. Returns null if the text is not a recognizable year.
 */
export function parseYearLevelFromText(raw: string): AcademicYearLevel | null {
  const cleaned = String(raw || '')
    .replace(/[-_./(),:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return null;

  if (
    /^(2|ii|y2|yr\s*2|year\s*2|part\s*2|part\s*ii|2nd|2nd\s*year|second\s*year|hssc\s*2|hssc\s*ii|inter\s*2|inter\s*ii|12|12th|grade\s*12|class\s*12)$/.test(
      cleaned
    ) ||
    /\b(part\s*(?:ii|2)|2nd\s*year|second\s*year|hssc\s*(?:ii|2))\b/.test(cleaned)
  ) {
    return 2;
  }

  if (
    /^(1|i|y1|yr\s*1|year\s*1|part\s*1|part\s*i|1st|1st\s*year|first\s*year|hssc\s*1|hssc\s*i|inter\s*1|inter\s*i|11|11th|grade\s*11|class\s*11)$/.test(
      cleaned
    ) ||
    /\b(part\s*(?:i|1)|1st\s*year|first\s*year|hssc\s*(?:i|1))\b/.test(cleaned)
  ) {
    return 1;
  }

  return null;
}

/**
 * Infers the most likely HSSC stream from selected optional subjects and/or section label.
 */
export function inferStreamFromSubjectsOrSection(
  selectedSubjects: SubjectRecord[],
  sectionText = ''
): AcademicSchemeStreamKey | null {
  const sec = sectionText.trim().toLowerCase();
  if (/\bpre\s*[- ]?med|\bmedical\b/.test(sec)) return 'FSC_PRE_MED';
  if (/\bpre\s*[- ]?eng|\bengineering\b/.test(sec)) return 'FSC_PRE_ENG';
  if (/\bics\b|\bcomp(?:uter)?\s*sci/.test(sec)) return 'ICS';
  if (/\bfa\s*[- ]?it\b|\barts\s*it\b/.test(sec)) return 'FA_IT';

  if (selectedSubjects.length === 0) {
    if (/\bf\s*\.?\s*a\b|\barts\b|\bhumanities\b/.test(sec)) return 'FA';
    return null;
  }

  let hasBio = false;
  let hasChem = false;
  let hasPhy = false;
  let hasMath = false;
  let hasComp = false;
  let hasStat = false;
  let hasEcon = false;
  let hasArts = false;

  for (const sub of selectedSubjects) {
    const blob = getSubjectSearchBlob(sub);
    const code = (sub.subject_code || '').toUpperCase();
    if (/\bbiology\b|\bbio\b/.test(blob) || code.startsWith('BIO')) hasBio = true;
    else if (/\bchemistry\b|\bchem\b/.test(blob) || code.startsWith('CHEM')) hasChem = true;
    else if (/\bphysics\b|\bphy\b/.test(blob) || code.startsWith('PHY')) hasPhy = true;
    else if (/\bmath(?:ematic|s)?\b/.test(blob) || code.startsWith('MATH')) hasMath = true;
    else if (/\bcomputer\b|\bcomp\b|\binformation\s+tech|\bics\b/.test(blob) || code.startsWith('COMP')) hasComp = true;
    else if (/\bstat(?:istic)?s?\b/.test(blob) || code.startsWith('STG') || code.startsWith('STAT')) hasStat = true;
    else if (/\beconomic/.test(blob) || code.startsWith('ECO')) hasEcon = true;
    else if (!isCompulsorySubjectForYear(sub, 1) && !isCompulsorySubjectForYear(sub, 2)) hasArts = true;
  }

  if (hasBio) return 'FSC_PRE_MED';
  if (hasComp && hasMath) return 'ICS';
  if (hasComp && hasArts) return 'FA_IT';
  if (hasComp && (hasPhy || hasStat || hasEcon)) return 'ICS';
  if (hasMath && (hasChem || hasPhy)) return 'FSC_PRE_ENG';
  if (hasArts || hasStat || hasEcon) return 'FA';
  if (hasComp) return 'ICS';
  return null;
}

/**
 * Picks the best matching ClassRecord for a given (yearLevel, optionalSubjects, sectionName),
 * preferring college-offered classes and falling back cleanly to the first class of that year.
 */
export function pickBestClassForYearAndSubjects(
  classes: ClassRecord[],
  yearLevel: AcademicYearLevel,
  selectedSubjects: SubjectRecord[],
  sectionText = '',
  preferredClassIds?: string[] | null
): ClassRecord | null {
  const active = classes.filter((c) => c.is_active);
  if (active.length === 0) return null;

  const sameYear = active.filter((c) => (c.year_level === 2 ? 2 : 1) === yearLevel);
  const pool = sameYear.length > 0 ? sameYear : active;

  const preferredSet =
    preferredClassIds && preferredClassIds.length > 0 ? new Set(preferredClassIds) : null;
  const preferredPool = preferredSet
    ? pool.filter((c) => preferredSet.has(c.class_id))
    : pool;
  const candidates = preferredPool.length > 0 ? preferredPool : pool;

  const stream = inferStreamFromSubjectsOrSection(selectedSubjects, sectionText);
  if (stream) {
    const exactMatch = candidates.find((c) => classifyClassToSchemeStream(c) === stream);
    if (exactMatch) return exactMatch;
    if (preferredPool.length > 0) {
      const broaderMatch = pool.find((c) => classifyClassToSchemeStream(c) === stream);
      if (broaderMatch) return broaderMatch;
    }
  }

  return candidates[0] || null;
}
