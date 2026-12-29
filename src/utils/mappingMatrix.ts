import {
  classifyClassToSchemeStream,
  getSchemeStreamMeta,
  isCompulsorySubjectForYear,
} from './academicScheme';
import { normalizeSectionToken } from './teacherRosterFilter';
import type {
  AcademicSchemeStreamKey,
  AcademicYearLevel,
  ClassRecord,
  ControllerTeacherRecord,
  StudentRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../types/domain';

export interface MatrixColumnBucket {
  key: string;
  classId: string;
  className: string;
  yearLevel: AcademicYearLevel;
  streamKey: AcademicSchemeStreamKey;
  streamShortLabel: string;
  sectionValue: string;
  sectionNorm: string;
  sectionLabel: string;
  studentCount: number;
  emptySubjectStudentCount: number;
}

export interface MatrixCellData {
  key: string;
  subjectId: string;
  columnKey: string;
  classId: string;
  sectionValue: string;
  sectionNorm: string;
  enrolledCount: number;
  emptyFallbackCount: number;
  totalMatching: number;
  isRelevant: boolean;
  existingAssignments: TeacherAssignmentRecord[];
  isAssigned: boolean;
  isCoveredByAll: boolean;
  primaryAssignment: TeacherAssignmentRecord | null;
}

export interface MatrixSubjectRow {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  isCompulsory: boolean;
  totalStudents: number;
  relevantCellCount: number;
  assignedCellCount: number;
  openCellCount: number;
  cells: Record<string, MatrixCellData>;
}

export interface MappingMatrixModel {
  columns: MatrixColumnBucket[];
  rows: MatrixSubjectRow[];
  stats: {
    totalSections: number;
    totalRelevantSlots: number;
    assignedSlots: number;
    openSlots: number;
    totalEmptySubjectStudents: number;
  };
}

export type TeacherMatchTier = 'EXACT' | 'HISTORY' | 'PARTIAL' | 'OTHER';

export interface RankedTeacherOption {
  teacher: ControllerTeacherRecord;
  tier: TeacherMatchTier;
  score: number;
  reason: string;
  activeLoadCount: number;
}

export function makeMatrixCellKey(subjectId: string, columnKey: string): string {
  return `${subjectId}::${columnKey}`;
}

export function makeMatrixColumnKey(classId: string, sectionNorm: string): string {
  return `${classId}::${sectionNorm}`;
}

/**
 * Curated synonym dictionary for Pakistani HSSC faculty departments and subject titles.
 * Maps normalized keyword tokens to canonical subject buckets so e.g. a teacher whose
 * department is "CS", "IT", or "Computer" auto-matches "Computer Science".
 */
const SUBJECT_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['english', 'eng', 'engl'],
  ['urdu', 'urd'],
  ['islamiat', 'islamiyat', 'islamic studies', 'islamic', 'isl', 'islc', 'islamiat compulsory'],
  ['islamiat elective', 'isl e', 'isle', 'ikh', 'islamic history', 'islamic elective'],
  ['pakistan studies', 'pak studies', 'pak study', 'pst', 'ps'],
  ['tarjuma', 'tarjuma tul quran', 'quran', 'thq', 'holy quran'],
  ['ethics', 'eth', 'akhlaqiat'],
  ['physics', 'phy', 'phys'],
  ['chemistry', 'chem', 'chm'],
  ['biology', 'bio', 'botany', 'zoology'],
  ['mathematics', 'maths', 'math', 'mth'],
  ['computer science', 'computer', 'comp sci', 'comp', 'cs', 'it', 'information technology', 'ics'],
  ['statistics', 'stat', 'stats', 'stg'],
  ['economics', 'econ', 'eco'],
  ['civics', 'civ', 'political science', 'pol sci'],
  ['education', 'edu'],
  ['health', 'hpe', 'physical education', 'health and physical education', 'sports'],
  ['psychology', 'psy', 'psych'],
  ['sociology', 'soc'],
  ['library', 'lib', 'library science'],
  ['history', 'hist', 'pak history', 'islamic history', 'history of pakistan'],
  ['geography', 'geo', 'geog'],
  ['punjabi', 'pun', 'punj'],
  ['arabic', 'arb', 'arab'],
  ['persian', 'per', 'farsi'],
  ['fine arts', 'fine art', 'arts', 'drawing'],
  ['home economics', 'home econ', 'he'],
  ['accounting', 'principles of accounting', 'acc', 'commerce', 'banking', 'business math'],
];

function normalizeAlphaNum(raw: string | null | undefined): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[-_./(),:&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCanonicalGroupsForText(raw: string): Set<number> {
  const norm = normalizeAlphaNum(raw);
  const hits = new Set<number>();
  if (!norm) return hits;

  const tokens = new Set(norm.split(' ').filter(Boolean));
  const padded = ` ${norm} `;

  SUBJECT_SYNONYM_GROUPS.forEach((group, idx) => {
    for (const term of group) {
      if (term.includes(' ')) {
        if (padded.includes(` ${term} `)) {
          hits.add(idx);
          break;
        }
      } else if (tokens.has(term)) {
        hits.add(idx);
        break;
      }
    }
  });
  return hits;
}

/**
 * Strips year suffixes from subject codes (e.g. "PHY-1" -> "phy", "MATH-2" -> "math")
 * while keeping electives distinct ("ISL-E-1" -> "isl e").
 */
function stripYearSuffix(code: string): string {
  return normalizeAlphaNum(code).replace(/\b[12]\b$/, '').trim();
}

/**
 * Ranks active faculty for a given subject using:
 * 1) Exact / synonym match against teacher department
 * 2) Active assignment history (teacher already teaches this subject)
 * 3) Partial token overlap against department/designation
 * 4) Remaining active faculty (always accessible so nothing hits a dead end)
 */
export function rankTeachersForSubject(
  subject: Pick<SubjectRecord, 'subject_id' | 'subject_code' | 'subject_name'>,
  teachers: ControllerTeacherRecord[],
  assignments: TeacherAssignmentRecord[],
  stagedLoadByTeacher?: Map<string, number>
): RankedTeacherOption[] {
  const activeTeachers = teachers.filter((t) => t.is_active);
  const subNameNorm = normalizeAlphaNum(subject.subject_name);
  const subCodeNorm = stripYearSuffix(subject.subject_code);
  const subGroups = getCanonicalGroupsForText(`${subject.subject_name} ${subject.subject_code}`);
  const subTokens = new Set(
    `${subNameNorm} ${subCodeNorm}`
      .split(' ')
      .filter((tok) => tok.length >= 3 && !['part', 'year', 'compulsory', 'comp', 'subject'].includes(tok))
  );

  // Guard against confusing Islamiat Compulsory with Islamiat Elective
  const isIslElective =
    subNameNorm.includes('elective') ||
    subCodeNorm === 'isl e' ||
    subCodeNorm === 'isle' ||
    subCodeNorm.startsWith('ikh');

  // Precompute current active assignment load and history per teacher
  const activeLoad = new Map<string, number>();
  const teachesSameSubject = new Set<string>();
  const teachesSameSubjectGroup = new Set<string>();

  for (const a of assignments) {
    if (!a.is_active) continue;
    activeLoad.set(a.teacher_id, (activeLoad.get(a.teacher_id) || 0) + 1);
    if (a.subject_id === subject.subject_id) {
      teachesSameSubject.add(a.teacher_id);
      continue;
    }
    const aGroups = getCanonicalGroupsForText(`${a.subject_name} ${a.subject_code}`);
    for (const g of aGroups) {
      if (subGroups.has(g)) {
        const aIsIslElective =
          normalizeAlphaNum(a.subject_name).includes('elective') ||
          stripYearSuffix(a.subject_code) === 'isl e';
        if (aIsIslElective === isIslElective) {
          teachesSameSubjectGroup.add(a.teacher_id);
          break;
        }
      }
    }
  }

  const ranked: RankedTeacherOption[] = activeTeachers.map((t) => {
    const deptNorm = normalizeAlphaNum(t.department);
    const desigNorm = normalizeAlphaNum(t.designation);
    const deptGroups = getCanonicalGroupsForText(`${t.department} ${t.designation}`);
    const load = (activeLoad.get(t.teacher_id) || 0) + (stagedLoadByTeacher?.get(t.teacher_id) || 0);

    const exactDeptMatch = Boolean(
      deptNorm &&
        (deptNorm === subNameNorm ||
          deptNorm === subCodeNorm ||
          (subCodeNorm.length >= 2 && deptNorm.split(' ').includes(subCodeNorm)))
    );

    let groupMatch = false;
    for (const g of deptGroups) {
      if (subGroups.has(g)) {
        // Group index 2 is Islamiat Comp, 3 is Islamiat Elective
        if (g === 2 && isIslElective) continue;
        if (g === 3 && !isIslElective) continue;
        groupMatch = true;
        break;
      }
    }

    // Special case: department simply says "Islamiat" -> match compulsory first, still allow elective as partial
    const isGenericIslDept = deptNorm === 'islamiat' || deptNorm === 'islamiyat' || deptNorm === 'islamic studies';
    if (isIslElective && isGenericIslDept) {
      groupMatch = false;
    }

    if (exactDeptMatch || groupMatch) {
      return {
        teacher: t,
        tier: 'EXACT',
        score: 3,
        reason: t.department ? `Dept: ${t.department}` : 'Subject match',
        activeLoadCount: load,
      };
    }

    if (teachesSameSubject.has(t.teacher_id) || teachesSameSubjectGroup.has(t.teacher_id)) {
      return {
        teacher: t,
        tier: 'HISTORY',
        score: 2,
        reason: teachesSameSubject.has(t.teacher_id)
          ? 'Already teaches this subject'
          : 'Teaches related paper',
        activeLoadCount: load,
      };
    }

    let partialMatch = false;
    if (deptNorm || desigNorm) {
      const combined = `${deptNorm} ${desigNorm}`;
      if (isIslElective && isGenericIslDept) {
        partialMatch = true;
      } else if (subNameNorm.length >= 4 && combined.includes(subNameNorm)) {
        partialMatch = true;
      } else if (deptNorm.length >= 4 && subNameNorm.includes(deptNorm)) {
        partialMatch = true;
      } else {
        for (const tok of subTokens) {
          if (combined.split(' ').some((dTok) => dTok === tok || (tok.length >= 4 && dTok.startsWith(tok)))) {
            partialMatch = true;
            break;
          }
        }
      }
    }

    if (partialMatch) {
      return {
        teacher: t,
        tier: 'PARTIAL',
        score: 1,
        reason: t.department ? `Related: ${t.department}` : 'Related profile',
        activeLoadCount: load,
      };
    }

    return {
      teacher: t,
      tier: 'OTHER',
      score: 0,
      reason: t.department || 'General',
      activeLoadCount: load,
    };
  });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.activeLoadCount !== b.activeLoadCount) return a.activeLoadCount - b.activeLoadCount;
    return a.teacher.full_name.localeCompare(b.teacher.full_name);
  });

  return ranked;
}

/**
 * Builds the real (Subject × Class-Section) matrix model strictly from uploaded active students.
 * Non-enrolled intersections are marked `isRelevant: false` so irrelevant students/subjects can
 * never be batch-assigned by accident.
 */
export function buildMappingMatrixModel(params: {
  students: StudentRecord[];
  classes: ClassRecord[];
  subjects: SubjectRecord[];
  assignments: TeacherAssignmentRecord[];
  academicSession: string;
  yearFilter: 'ALL' | '1' | '2';
  streamFilter: 'ALL' | AcademicSchemeStreamKey;
  getClassDisplayName: (classId: string, fallback: string) => string;
}): MappingMatrixModel {
  const {
    students,
    classes,
    subjects,
    assignments,
    academicSession,
    yearFilter,
    streamFilter,
    getClassDisplayName,
  } = params;

  const classById = new Map(classes.map((c) => [c.class_id, c]));
  const subjectById = new Map(subjects.map((s) => [s.subject_id, s]));
  const sessionTrim = academicSession.trim();

  const activeStudents = students.filter((s) => s.is_active !== false);

  // Build real (Class × Section) columns
  const columnMap = new Map<string, MatrixColumnBucket>();
  const columnStudentsMap = new Map<string, StudentRecord[]>();
  let totalEmptySubjectStudents = 0;

  for (const st of activeStudents) {
    const cls = classById.get(st.class_id);
    const yearLevel: AcademicYearLevel = (cls?.year_level ?? st.year_level) === 2 ? 2 : 1;
    if (yearFilter !== 'ALL' && String(yearLevel) !== yearFilter) continue;

    const streamKey: AcademicSchemeStreamKey = cls
      ? classifyClassToSchemeStream(cls)
      : classifyClassToSchemeStream({
          class_name: st.class_name,
          class_code: st.class_code,
          year_level: yearLevel,
          program_group: '',
        });
    if (streamFilter !== 'ALL' && streamKey !== streamFilter) continue;

    const sectionNorm = normalizeSectionToken(st.section_name);
    const colKey = makeMatrixColumnKey(st.class_id, sectionNorm);
    const enrolled = Array.isArray(st.enrolled_subject_ids)
      ? st.enrolled_subject_ids.map(String).filter(Boolean)
      : [];
    const isEmpty = enrolled.length === 0;
    if (isEmpty) totalEmptySubjectStudents += 1;

    let col = columnMap.get(colKey);
    if (!col) {
      const displayName = getClassDisplayName(st.class_id, cls?.class_name || st.class_name || st.class_id);
      col = {
        key: colKey,
        classId: st.class_id,
        className: displayName,
        yearLevel,
        streamKey,
        streamShortLabel: getSchemeStreamMeta(streamKey).shortLabel,
        sectionValue: sectionNorm,
        sectionNorm,
        sectionLabel: sectionNorm ? `Sec ${sectionNorm}` : 'All / No Sec',
        studentCount: 0,
        emptySubjectStudentCount: 0,
      };
      columnMap.set(colKey, col);
      columnStudentsMap.set(colKey, []);
    }
    col.studentCount += 1;
    if (isEmpty) col.emptySubjectStudentCount += 1;
    columnStudentsMap.get(colKey)!.push(st);
  }

  const columns = Array.from(columnMap.values()).sort((a, b) => {
    if (a.yearLevel !== b.yearLevel) return a.yearLevel - b.yearLevel;
    const cmpCls = a.className.localeCompare(b.className);
    if (cmpCls !== 0) return cmpCls;
    return a.sectionLabel.localeCompare(b.sectionLabel, undefined, { numeric: true });
  });

  // Collect subjects that appear in any enrolled student within these columns
  const subjectIdsInScope = new Set<string>();
  const hasEmptySubjectStudentsInCols = totalEmptySubjectStudents > 0;
  for (const col of columns) {
    const colStudents = columnStudentsMap.get(col.key) || [];
    for (const st of colStudents) {
      const list = Array.isArray(st.enrolled_subject_ids)
        ? st.enrolled_subject_ids.map(String).filter(Boolean)
        : [];
      for (const sid of list) {
        if (subjectById.has(sid)) subjectIdsInScope.add(sid);
      }
    }
  }

  // If every student in scope has blank subjects, expose active subjects matching the year filter
  if (subjectIdsInScope.size === 0 && hasEmptySubjectStudentsInCols) {
    for (const sub of subjects) {
      if (sub.is_active) subjectIdsInScope.add(sub.subject_id);
    }
  }

  // Index active assignments for this session by (class_id, subject_id)
  const assignByClassSub = new Map<string, TeacherAssignmentRecord[]>();
  for (const a of assignments) {
    if (!a.is_active) continue;
    if (sessionTrim && a.academic_session.trim() !== sessionTrim) continue;
    const key = `${a.class_id}::${a.subject_id}`;
    const list = assignByClassSub.get(key) || [];
    list.push(a);
    assignByClassSub.set(key, list);
  }

  let totalRelevantSlots = 0;
  let assignedSlots = 0;
  let openSlots = 0;

  const rows: MatrixSubjectRow[] = [];
  const defaultYearForComp: AcademicYearLevel = yearFilter === '2' ? 2 : 1;

  for (const subjectId of subjectIdsInScope) {
    const sub = subjectById.get(subjectId);
    if (!sub) continue;

    const cells: Record<string, MatrixCellData> = {};
    let totalStudents = 0;
    let relevantCellCount = 0;
    let assignedCellCount = 0;
    let openCellCount = 0;

    for (const col of columns) {
      const colStudents = columnStudentsMap.get(col.key) || [];
      let enrolledCount = 0;
      let emptyFallbackCount = 0;
      for (const st of colStudents) {
        const list = Array.isArray(st.enrolled_subject_ids)
          ? st.enrolled_subject_ids.map(String).filter(Boolean)
          : [];
        if (list.length === 0) emptyFallbackCount += 1;
        else if (list.includes(subjectId)) enrolledCount += 1;
      }

      const totalMatching = enrolledCount + emptyFallbackCount;
      const isRelevant = enrolledCount > 0 || emptyFallbackCount > 0;

      const classSubAssigns = assignByClassSub.get(`${col.classId}::${subjectId}`) || [];
      const matchingAssigns = classSubAssigns.filter((a) => {
        const aSec = normalizeSectionToken(a.section_name);
        return aSec === '' || aSec === col.sectionNorm;
      });
      const exactAssign =
        matchingAssigns.find((a) => normalizeSectionToken(a.section_name) === col.sectionNorm) || null;
      const allAssign =
        matchingAssigns.find((a) => normalizeSectionToken(a.section_name) === '') || null;
      const primaryAssignment = exactAssign || allAssign || matchingAssigns[0] || null;
      const isAssigned = matchingAssigns.length > 0;
      const isCoveredByAll = Boolean(allAssign && !exactAssign && col.sectionNorm !== '');

      if (isRelevant) {
        relevantCellCount += 1;
        totalRelevantSlots += 1;
        totalStudents += totalMatching;
        if (isAssigned) {
          assignedCellCount += 1;
          assignedSlots += 1;
        } else {
          openCellCount += 1;
          openSlots += 1;
        }
      }

      cells[col.key] = {
        key: makeMatrixCellKey(subjectId, col.key),
        subjectId,
        columnKey: col.key,
        classId: col.classId,
        sectionValue: col.sectionValue,
        sectionNorm: col.sectionNorm,
        enrolledCount,
        emptyFallbackCount,
        totalMatching,
        isRelevant,
        existingAssignments: matchingAssigns,
        isAssigned,
        isCoveredByAll,
        primaryAssignment,
      };
    }

    if (relevantCellCount === 0) continue;

    rows.push({
      subjectId,
      subjectCode: sub.subject_code,
      subjectName: sub.subject_name,
      isCompulsory: isCompulsorySubjectForYear(sub, defaultYearForComp),
      totalStudents,
      relevantCellCount,
      assignedCellCount,
      openCellCount,
      cells,
    });
  }

  rows.sort((a, b) => {
    if (a.isCompulsory !== b.isCompulsory) return a.isCompulsory ? -1 : 1;
    if (b.totalStudents !== a.totalStudents) return b.totalStudents - a.totalStudents;
    return a.subjectName.localeCompare(b.subjectName);
  });

  return {
    columns,
    rows,
    stats: {
      totalSections: columns.length,
      totalRelevantSlots,
      assignedSlots,
      openSlots,
      totalEmptySubjectStudents,
    },
  };
}

/**
 * Generates non-destructive staged teacher assignments for open relevant matrix cells
 * using matched faculty ranked by department/history match first, then lowest workload.
 */
export function computeAutoFillSuggestions(params: {
  model: MappingMatrixModel;
  subjects: SubjectRecord[];
  teachers: ControllerTeacherRecord[];
  assignments: TeacherAssignmentRecord[];
  existingStaged: Record<string, string>;
  minScore?: number;
}): {
  suggestions: Record<string, string>;
  addedCount: number;
  unmatchedCount: number;
} {
  const { model, subjects, teachers, assignments, existingStaged, minScore = 2 } = params;
  const subjectById = new Map(subjects.map((s) => [s.subject_id, s]));
  const stagedLoad = new Map<string, number>();
  for (const tid of Object.values(existingStaged)) {
    if (tid) stagedLoad.set(tid, (stagedLoad.get(tid) || 0) + 1);
  }

  const suggestions: Record<string, string> = {};
  let addedCount = 0;
  let unmatchedCount = 0;

  for (const row of model.rows) {
    const sub = subjectById.get(row.subjectId);
    if (!sub) continue;

    for (const col of model.columns) {
      const cell = row.cells[col.key];
      if (!cell || !cell.isRelevant || cell.isAssigned) continue;
      if (existingStaged[cell.key]) continue;

      const ranked = rankTeachersForSubject(sub, teachers, assignments, stagedLoad);
      const best = ranked.find((r) => r.score >= minScore);
      if (best) {
        suggestions[cell.key] = best.teacher.teacher_id;
        stagedLoad.set(best.teacher.teacher_id, (stagedLoad.get(best.teacher.teacher_id) || 0) + 1);
        addedCount += 1;
      } else {
        unmatchedCount += 1;
      }
    }
  }

  return { suggestions, addedCount, unmatchedCount };
}
