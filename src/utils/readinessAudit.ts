import type {
  AcademicSchemeState,
  ClassRecord,
  ControllerMonitoringRow,
  ResultEntryDetailRow,
  StudentRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../types/domain';
import { resolveSchemeForClass } from './academicScheme';

export type ReadinessSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export type ReadinessActionNav =
  | 'students'
  | 'controller-subjects'
  | 'controller-monitoring'
  | 'controller-consolidation';

export type ReadinessCheckKey =
  | 'duplicate_rolls'
  | 'duplicate_regs'
  | 'missing_subjects'
  | 'scheme_mismatch'
  | 'missing_class_section'
  | 'unassigned_subjects'
  | 'pending_sheets'
  | 'enrollment_mismatch'
  | 'anomaly_sheets'
  | 'marks_row_errors';

export interface ReadinessIssueItem {
  id: string;
  label: string;
  detail: string;
  meta?: string;
}

export interface ReadinessCheckResult {
  key: ReadinessCheckKey;
  title: string;
  description: string;
  severity: ReadinessSeverity;
  status: 'PASS' | 'FAIL';
  count: number;
  items: ReadinessIssueItem[];
  truncatedCount: number;
  actionNav?: ReadinessActionNav;
  actionLabel?: string;
  requiresDeepScan?: boolean;
}

export interface ReadinessAuditSummary {
  activeStudents: number;
  activeClasses: number;
  activeSubjects: number;
  activeAssignments: number;
  totalSheets: number;
  approvedSheets: number;
  submittedSheets: number;
  returnedSheets: number;
  draftSheets: number;
  notStartedSheets: number;
  deepScannedSheets: number;
  deepScannedRows: number;
}

export interface ReadinessAuditResult {
  score: number;
  verdict: 'READY' | 'NEEDS_REVIEW' | 'BLOCKED';
  criticalCheckCount: number;
  warningCheckCount: number;
  criticalItemCount: number;
  warningItemCount: number;
  passedCheckCount: number;
  checks: ReadinessCheckResult[];
  summary: ReadinessAuditSummary;
  generatedAt: string;
  deepScanPerformed: boolean;
}

export interface ReadinessAuditInput {
  students: StudentRecord[];
  classes: ClassRecord[];
  subjects: SubjectRecord[];
  assignments: TeacherAssignmentRecord[];
  monitoringRows: ControllerMonitoringRow[];
  scheme?: AcademicSchemeState | null;
  sheetEntriesBySubmissionId?: Map<string, ResultEntryDetailRow[]>;
  deepScanPerformed?: boolean;
}

const MAX_ITEMS_PER_CHECK = 120;

function normalizeToken(val: string | null | undefined): string {
  return String(val || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function capItems(items: ReadinessIssueItem[]): { items: ReadinessIssueItem[]; truncatedCount: number } {
  if (items.length <= MAX_ITEMS_PER_CHECK) {
    return { items, truncatedCount: 0 };
  }
  return {
    items: items.slice(0, MAX_ITEMS_PER_CHECK),
    truncatedCount: items.length - MAX_ITEMS_PER_CHECK,
  };
}

function buildCheck(
  params: Omit<ReadinessCheckResult, 'status' | 'count' | 'items' | 'truncatedCount'> & {
    items: ReadinessIssueItem[];
  }
): ReadinessCheckResult {
  const { items, truncatedCount } = capItems(params.items);
  return {
    key: params.key,
    title: params.title,
    description: params.description,
    severity: params.severity,
    status: params.items.length === 0 ? 'PASS' : 'FAIL',
    count: params.items.length,
    items,
    truncatedCount,
    actionNav: params.actionNav,
    actionLabel: params.actionLabel,
    requiresDeepScan: params.requiresDeepScan,
  };
}

function normalizeSectionKey(val: string | null | undefined): string {
  return String(val || '')
    .trim()
    .toUpperCase();
}

/**
 * Pure client-side Pre-Consolidation Readiness & Error Audit.
 * Works immediately against existing read endpoints with zero backend or Apps Script changes.
 */
export function runReadinessAudit(input: ReadinessAuditInput): ReadinessAuditResult {
  const activeStudents = input.students.filter((s) => s.is_active !== false);
  const activeClasses = input.classes.filter((c) => c.is_active !== false);
  const activeSubjects = input.subjects.filter((s) => s.is_active !== false);
  const activeAssignments = input.assignments.filter((a) => a.is_active !== false);
  const monitoringRows = input.monitoringRows;
  const deepScanPerformed = Boolean(input.deepScanPerformed);
  const entriesMap = input.sheetEntriesBySubmissionId;

  const classById = new Map<string, ClassRecord>();
  for (const c of input.classes) classById.set(c.class_id, c);

  const subjectById = new Map<string, SubjectRecord>();
  for (const s of input.subjects) subjectById.set(s.subject_id, s);

  const activeSubjectById = new Map<string, SubjectRecord>();
  for (const s of activeSubjects) activeSubjectById.set(s.subject_id, s);

  // 1. Duplicate Roll Numbers
  const rollGroups = new Map<string, StudentRecord[]>();
  for (const s of activeStudents) {
    const key = normalizeToken(s.roll_no);
    if (!key) continue;
    const list = rollGroups.get(key) || [];
    list.push(s);
    rollGroups.set(key, list);
  }
  const duplicateRollItems: ReadinessIssueItem[] = [];
  for (const [roll, list] of rollGroups.entries()) {
    if (list.length > 1) {
      duplicateRollItems.push({
        id: `dup-roll-${roll}`,
        label: `Roll No ${list[0].roll_no} (${list.length} records)`,
        detail: list
          .map((st) => `${st.student_name}${st.class_name ? ` [${st.class_name}]` : ''}`)
          .join(' · '),
        meta: list.map((st) => st.section_name || 'No Sec').join(', '),
      });
    }
  }

  // 2. Duplicate Registration Numbers
  const regGroups = new Map<string, StudentRecord[]>();
  for (const s of activeStudents) {
    const key = normalizeToken(s.registration_no);
    if (!key) continue;
    const list = regGroups.get(key) || [];
    list.push(s);
    regGroups.set(key, list);
  }
  const duplicateRegItems: ReadinessIssueItem[] = [];
  for (const [reg, list] of regGroups.entries()) {
    if (list.length > 1) {
      duplicateRegItems.push({
        id: `dup-reg-${reg}`,
        label: `Reg No ${list[0].registration_no} (${list.length} records)`,
        detail: list.map((st) => `${st.roll_no} ${st.student_name}`).join(' · '),
        meta: list.map((st) => st.class_name || 'No Class').join(', '),
      });
    }
  }

  // 3. Students Missing Enrolled Subjects
  const missingSubjectItems: ReadinessIssueItem[] = [];
  for (const s of activeStudents) {
    const validIds = (s.enrolled_subject_ids || []).filter((id) => Boolean(subjectById.get(id)));
    if (validIds.length === 0) {
      missingSubjectItems.push({
        id: `no-sub-${s.student_id}`,
        label: `${s.roll_no} · ${s.student_name}`,
        detail:
          (s.enrolled_subject_ids || []).length > 0
            ? 'Enrolled subject IDs do not match any catalog subject.'
            : 'No enrolled subjects linked to this student record.',
        meta: `${s.class_name || 'Unassigned Class'}${s.section_name ? ` · Sec ${s.section_name}` : ''}`,
      });
    }
  }

  // 4. Scheme Mismatch (Enrolled Subjects vs Part-I / Part-II Scheme)
  const schemeCache = new Map<string, ReturnType<typeof resolveSchemeForClass>>();
  const schemeMismatchItems: ReadinessIssueItem[] = [];
  for (const s of activeStudents) {
    if (!s.class_id || !s.enrolled_subject_ids || s.enrolled_subject_ids.length === 0) continue;
    const cls = classById.get(s.class_id);
    if (!cls) continue;
    if (!schemeCache.has(s.class_id)) {
      schemeCache.set(s.class_id, resolveSchemeForClass(input.scheme, cls, activeSubjects));
    }
    const resolved = schemeCache.get(s.class_id);
    if (!resolved || !resolved.hasConfiguredSubjects) continue;

    const schemeSet = new Set(resolved.subjectIds);
    const enrolledSet = new Set(s.enrolled_subject_ids.filter((id) => activeSubjectById.has(id)));
    if (enrolledSet.size === 0) continue;

    const outsideScheme: string[] = [];
    for (const id of enrolledSet) {
      if (!schemeSet.has(id)) {
        const sub = subjectById.get(id);
        outsideScheme.push(sub?.subject_code || sub?.subject_name || id);
      }
    }

    const expectedMissing: string[] = [];
    if (enrolledSet.size < Math.min(4, schemeSet.size)) {
      for (const id of schemeSet) {
        if (!enrolledSet.has(id)) {
          const sub = subjectById.get(id);
          expectedMissing.push(sub?.subject_code || sub?.subject_name || id);
        }
      }
    }

    if (outsideScheme.length > 0 || expectedMissing.length > 0) {
      const parts: string[] = [];
      if (outsideScheme.length > 0) {
        parts.push(`Outside ${resolved.label}: ${outsideScheme.slice(0, 4).join(', ')}${outsideScheme.length > 4 ? ` +${outsideScheme.length - 4}` : ''}`);
      }
      if (expectedMissing.length > 0) {
        parts.push(`Low subject count (${enrolledSet.size}/${schemeSet.size} scheme subjects)`);
      }
      schemeMismatchItems.push({
        id: `scheme-${s.student_id}`,
        label: `${s.roll_no} · ${s.student_name}`,
        detail: parts.join(' · '),
        meta: `${cls.class_name}${s.section_name ? ` · Sec ${s.section_name}` : ''}`,
      });
    }
  }

  // 5. Students Missing Class or Section
  const missingClassSectionItems: ReadinessIssueItem[] = [];
  for (const s of activeStudents) {
    const cls = s.class_id ? classById.get(s.class_id) : undefined;
    const issues: string[] = [];
    if (!cls) issues.push('Missing or invalid class');
    if (!String(s.section_name || '').trim()) issues.push('Blank section name');
    if (!String(s.roll_no || '').trim()) issues.push('Blank roll number');
    if (issues.length > 0) {
      missingClassSectionItems.push({
        id: `meta-${s.student_id}`,
        label: `${s.roll_no || 'NO-ROLL'} · ${s.student_name}`,
        detail: issues.join(' · '),
        meta: s.class_name || s.class_id || 'Unmapped',
      });
    }
  }

  // 6. Enrolled (Class, Subject) Pairs Without Active Teacher Assignment
  const assignmentByClassSub = new Map<string, TeacherAssignmentRecord[]>();
  const assignmentByClassSubSec = new Map<string, TeacherAssignmentRecord[]>();
  for (const a of activeAssignments) {
    const csKey = `${a.class_id}::${a.subject_id}`;
    const list = assignmentByClassSub.get(csKey) || [];
    list.push(a);
    assignmentByClassSub.set(csKey, list);

    const secKey = `${csKey}::${normalizeSectionKey(a.section_name)}`;
    const secList = assignmentByClassSubSec.get(secKey) || [];
    secList.push(a);
    assignmentByClassSubSec.set(secKey, secList);
  }

  const enrolledPairCounts = new Map<string, { classId: string; subjectId: string; count: number }>();
  const enrolledSecCounts = new Map<string, number>();
  for (const s of activeStudents) {
    if (!s.class_id) continue;
    const sec = normalizeSectionKey(s.section_name);
    for (const subId of new Set(s.enrolled_subject_ids || [])) {
      if (!subId) continue;
      const csKey = `${s.class_id}::${subId}`;
      const existing = enrolledPairCounts.get(csKey) || { classId: s.class_id, subjectId: subId, count: 0 };
      existing.count += 1;
      enrolledPairCounts.set(csKey, existing);

      const secKey = `${csKey}::${sec}`;
      enrolledSecCounts.set(secKey, (enrolledSecCounts.get(secKey) || 0) + 1);
    }
  }

  const unassignedItems: ReadinessIssueItem[] = [];
  for (const [csKey, info] of enrolledPairCounts.entries()) {
    const assigned = assignmentByClassSub.get(csKey);
    if (!assigned || assigned.length === 0) {
      const cls = classById.get(info.classId);
      const sub = subjectById.get(info.subjectId);
      unassignedItems.push({
        id: `unassigned-${csKey}`,
        label: `${cls?.class_name || info.classId} · ${sub?.subject_code || info.subjectId} ${sub?.subject_name || ''}`.trim(),
        detail: `${info.count} enrolled student(s) have no active teacher assignment for this subject.`,
        meta: cls ? `Part-${cls.year_level === 2 ? 'II' : 'I'}` : undefined,
      });
    }
  }

  // 7. Pending / Returned / Draft / Not Started Result Sheets
  const pendingSheetItems: ReadinessIssueItem[] = [];
  let approvedSheets = 0;
  let submittedSheets = 0;
  let returnedSheets = 0;
  let draftSheets = 0;
  let notStartedSheets = 0;

  for (const row of monitoringRows) {
    if (row.status === 'APPROVED') {
      approvedSheets += 1;
      continue;
    }
    if (row.status === 'SUBMITTED') submittedSheets += 1;
    else if (row.status === 'RETURNED') returnedSheets += 1;
    else if (row.status === 'DRAFT') draftSheets += 1;
    else notStartedSheets += 1;

    const statusDetail =
      row.status === 'SUBMITTED'
        ? 'Submitted by teacher — awaiting Controller review & approval.'
        : row.status === 'RETURNED'
          ? `Returned to teacher for correction${row.controller_remarks ? ` (${row.controller_remarks})` : ''}.`
          : row.status === 'DRAFT'
            ? 'Saved as draft only — not yet submitted by teacher.'
            : 'No marks entered yet by assigned teacher.';

    pendingSheetItems.push({
      id: `sheet-${row.assignment_id}`,
      label: `${row.class_name} · ${row.subject_code} ${row.subject_name}`,
      detail: `${row.teacher_name} — ${statusDetail}`,
      meta: `${row.status}${row.section_name ? ` · Sec ${row.section_name}` : ''} · ${row.total_students} std`,
    });
  }

  // 8. Enrollment vs Sheet Student Count Mismatch
  const enrollmentMismatchItems: ReadinessIssueItem[] = [];
  for (const row of monitoringRows) {
    if (row.status === 'NOT_STARTED') continue;
    const csKey = `${row.class_id}::${row.subject_id}`;
    const secNorm = normalizeSectionKey(row.section_name);
    const expectedCount =
      secNorm && secNorm !== 'ALL'
        ? enrolledSecCounts.get(`${csKey}::${secNorm}`) ?? enrolledPairCounts.get(csKey)?.count ?? 0
        : enrolledPairCounts.get(csKey)?.count ?? 0;

    if (expectedCount > 0 && row.total_students !== expectedCount) {
      const diff = expectedCount - row.total_students;
      enrollmentMismatchItems.push({
        id: `mismatch-${row.assignment_id}`,
        label: `${row.class_name} · ${row.subject_code} (${row.teacher_name})`,
        detail: `Sheet has ${row.total_students} student(s), but ${expectedCount} active student(s) are enrolled (${diff > 0 ? `+${diff} missing from sheet` : `${Math.abs(diff)} extra on sheet`}).`,
        meta: `${row.status}${row.section_name ? ` · Sec ${row.section_name}` : ''}`,
      });
    }
  }

  // 9. Anomaly Sheets (0 appeared, high absentee >= 25%, or 0% pass rate)
  const anomalySheetItems: ReadinessIssueItem[] = [];
  for (const row of monitoringRows) {
    if (row.status === 'NOT_STARTED' || row.status === 'DRAFT') continue;
    if (row.total_students === 0) {
      anomalySheetItems.push({
        id: `anom-empty-${row.assignment_id}`,
        label: `${row.class_name} · ${row.subject_code} (${row.teacher_name})`,
        detail: 'Submitted/approved sheet has 0 students recorded.',
        meta: row.status,
      });
      continue;
    }
    const absenteePct = (row.absent_count / row.total_students) * 100;
    const reasons: string[] = [];
    if (row.appeared_count === 0) {
      reasons.push('All students marked absent (0 appeared)');
    } else if (absenteePct >= 25) {
      reasons.push(`High absentee rate: ${absenteePct.toFixed(0)}% (${row.absent_count}/${row.total_students})`);
    }
    if (row.appeared_count >= 5 && row.pass_percentage === 0) {
      reasons.push('0% pass rate across 5+ appeared students — verify pass marks/entries');
    }
    if (reasons.length > 0) {
      anomalySheetItems.push({
        id: `anom-${row.assignment_id}`,
        label: `${row.class_name} · ${row.subject_code} (${row.teacher_name})`,
        detail: reasons.join(' · '),
        meta: `${row.status} · ${row.appeared_count}/${row.total_students} appeared`,
      });
    }
  }

  // 10. Deep Marks Row Audit (when student-level entries have been loaded)
  const marksRowItems: ReadinessIssueItem[] = [];
  let deepScannedSheets = 0;
  let deepScannedRows = 0;
  if (entriesMap && entriesMap.size > 0) {
    const rowMetaBySubId = new Map<string, ControllerMonitoringRow>();
    for (const r of monitoringRows) {
      if (r.submission_id) rowMetaBySubId.set(r.submission_id, r);
    }

    for (const [subId, entries] of entriesMap.entries()) {
      deepScannedSheets += 1;
      deepScannedRows += entries.length;
      const sheet = rowMetaBySubId.get(subId);
      const sheetLabel = sheet
        ? `${sheet.class_name} · ${sheet.subject_code}`
        : `Submission ${subId}`;

      const nonAbsentMarks: number[] = [];
      for (const e of entries) {
        if (!e.is_absent && (e.marks_obtained === null || e.marks_obtained === undefined || Number.isNaN(Number(e.marks_obtained)))) {
          marksRowItems.push({
            id: `mr-blank-${subId}-${e.student_id}`,
            label: `${e.roll_no} · ${e.student_name}`,
            detail: `Blank marks recorded without Absent flag in ${sheetLabel}.`,
            meta: sheet?.teacher_name,
          });
        } else if (!e.is_absent && e.marks_obtained !== null) {
          const val = Number(e.marks_obtained);
          const max = Number(e.max_marks) || 100;
          if (val < 0 || val > max) {
            marksRowItems.push({
              id: `mr-range-${subId}-${e.student_id}`,
              label: `${e.roll_no} · ${e.student_name}`,
              detail: `Out-of-range marks (${val} / ${max}) in ${sheetLabel}.`,
              meta: sheet?.teacher_name,
            });
          } else {
            nonAbsentMarks.push(val);
            if (val === 0) {
              marksRowItems.push({
                id: `mr-zero-${subId}-${e.student_id}`,
                label: `${e.roll_no} · ${e.student_name}`,
                detail: `Zero (0) marks entered while marked Present in ${sheetLabel} — verify if Absent.`,
                meta: sheet?.teacher_name,
              });
            }
          }
        }
      }

      // Detect suspicious identical mark fill-down across 6+ students
      if (nonAbsentMarks.length >= 6) {
        const distinct = new Set(nonAbsentMarks);
        if (distinct.size === 1) {
          marksRowItems.push({
            id: `mr-flat-${subId}`,
            label: `${sheetLabel} (${sheet?.teacher_name || 'Teacher'})`,
            detail: `All ${nonAbsentMarks.length} present students have identical marks (${nonAbsentMarks[0]}) — possible paste/fill-down error.`,
            meta: 'IDENTICAL_MARKS',
          });
        }
      }
    }
  }

  const checks: ReadinessCheckResult[] = [
    buildCheck({
      key: 'duplicate_rolls',
      title: 'Duplicate Roll Numbers',
      description: 'Active students sharing the exact same Roll No can distort DMCs, Gazettes, and student counts.',
      severity: 'CRITICAL',
      items: duplicateRollItems,
      actionNav: 'students',
      actionLabel: 'Fix in Students',
    }),
    buildCheck({
      key: 'missing_subjects',
      title: 'Students Without Enrolled Subjects',
      description: 'Active students with no valid enrolled subjects will be excluded from mark sheets and DMCs.',
      severity: 'CRITICAL',
      items: missingSubjectItems,
      actionNav: 'students',
      actionLabel: 'Assign Subjects',
    }),
    buildCheck({
      key: 'unassigned_subjects',
      title: 'Enrolled Subjects Missing Teacher',
      description: 'Class-subject pairs with enrolled students but no active teacher assignment cannot receive marks.',
      severity: 'CRITICAL',
      items: unassignedItems,
      actionNav: 'controller-subjects',
      actionLabel: 'Assign Teacher',
    }),
    buildCheck({
      key: 'pending_sheets',
      title: 'Unapproved or Missing Result Sheets',
      description: 'Only Controller-approved teacher sheets appear in the final Gazette, DMCs, and District report.',
      severity: submittedSheets + returnedSheets > 0 ? 'CRITICAL' : 'WARNING',
      items: pendingSheetItems,
      actionNav: 'controller-monitoring',
      actionLabel: 'Open Monitoring',
    }),
    buildCheck({
      key: 'duplicate_regs',
      title: 'Duplicate Registration Numbers',
      description: 'Multiple student records sharing the same board/college Registration No.',
      severity: 'WARNING',
      items: duplicateRegItems,
      actionNav: 'students',
      actionLabel: 'Review Students',
    }),
    buildCheck({
      key: 'scheme_mismatch',
      title: 'Part-I / Part-II Scheme Mismatches',
      description: 'Students whose enrolled subjects fall outside or far below their class scheme.',
      severity: 'WARNING',
      items: schemeMismatchItems,
      actionNav: 'students',
      actionLabel: 'Review Enrollment',
    }),
    buildCheck({
      key: 'missing_class_section',
      title: 'Missing Class or Section Metadata',
      description: 'Students missing a valid class link, roll number, or section name.',
      severity: 'WARNING',
      items: missingClassSectionItems,
      actionNav: 'students',
      actionLabel: 'Fix Metadata',
    }),
    buildCheck({
      key: 'enrollment_mismatch',
      title: 'Sheet Student Count Mismatches',
      description: 'Submitted/draft sheet counts differ from active enrolled students (e.g., after bulk add/delete).',
      severity: 'WARNING',
      items: enrollmentMismatchItems,
      actionNav: 'controller-monitoring',
      actionLabel: 'Inspect Sheets',
    }),
    buildCheck({
      key: 'anomaly_sheets',
      title: 'High Absentee or 0% Pass Alerts',
      description: 'Submitted/approved sheets with all absentees, 25%+ absentees, or 0% pass rate.',
      severity: 'WARNING',
      items: anomalySheetItems,
      actionNav: 'controller-monitoring',
      actionLabel: 'Inspect Marks',
    }),
    buildCheck({
      key: 'marks_row_errors',
      title: 'Student-Level Marks Integrity',
      description: deepScanPerformed
        ? 'Checks every scanned row for blank marks, out-of-range scores, 0-present flags, and identical fill-down entries.'
        : 'Run "Deep Scan Marks" to inspect individual student mark rows across submitted and approved sheets.',
      severity: marksRowItems.some((i) => i.detail.includes('Out-of-range') || i.detail.includes('Blank marks'))
        ? 'CRITICAL'
        : 'WARNING',
      items: marksRowItems,
      actionNav: 'controller-monitoring',
      actionLabel: 'Open Monitoring',
      requiresDeepScan: !deepScanPerformed,
    }),
  ];

  // Score calculation: start at 100, deduct for failed critical/warning checks
  let penalty = 0;
  let criticalCheckCount = 0;
  let warningCheckCount = 0;
  let criticalItemCount = 0;
  let warningItemCount = 0;
  let passedCheckCount = 0;

  for (const ch of checks) {
    if (ch.requiresDeepScan) continue;
    if (ch.status === 'PASS') {
      passedCheckCount += 1;
      continue;
    }
    if (ch.severity === 'CRITICAL') {
      criticalCheckCount += 1;
      criticalItemCount += ch.count;
      penalty += 18 + Math.min(10, Math.floor(ch.count / 5) * 2);
    } else if (ch.severity === 'WARNING') {
      warningCheckCount += 1;
      warningItemCount += ch.count;
      penalty += 7 + Math.min(5, Math.floor(ch.count / 10));
    }
  }

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const verdict: ReadinessAuditResult['verdict'] =
    criticalCheckCount > 0 ? 'BLOCKED' : warningCheckCount > 0 ? 'NEEDS_REVIEW' : 'READY';

  return {
    score,
    verdict,
    criticalCheckCount,
    warningCheckCount,
    criticalItemCount,
    warningItemCount,
    passedCheckCount,
    checks,
    summary: {
      activeStudents: activeStudents.length,
      activeClasses: activeClasses.length,
      activeSubjects: activeSubjects.length,
      activeAssignments: activeAssignments.length,
      totalSheets: monitoringRows.length,
      approvedSheets,
      submittedSheets,
      returnedSheets,
      draftSheets,
      notStartedSheets,
      deepScannedSheets,
      deepScannedRows,
    },
    generatedAt: new Date().toISOString(),
    deepScanPerformed,
  };
}

export async function exportReadinessAuditExcel(
  audit: ReadinessAuditResult,
  meta: { collegeName?: string; examLabel?: string }
): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    ['HED Sargodha — Pre-Consolidation Readiness Audit'],
    ['College', meta.collegeName || 'Selected College'],
    ['Examination', meta.examLabel || 'All / Active Examination'],
    ['Generated At', new Date(audit.generatedAt).toLocaleString('en-PK')],
    ['Readiness Score', `${audit.score}% (${audit.verdict})`],
    ['Deep Marks Scan', audit.deepScanPerformed ? `Yes (${audit.summary.deepScannedSheets} sheets, ${audit.summary.deepScannedRows} rows)` : 'No (Summary Scan Only)'],
    [],
    ['Check', 'Severity', 'Status', 'Issue Count', 'Notes'],
    ...audit.checks.map((c) => [
      c.title,
      c.severity,
      c.requiresDeepScan ? 'NOT_SCANNED' : c.status,
      c.count,
      c.description,
    ]),
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 36 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 64 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  const issueRows: (string | number)[][] = [
    ['Check', 'Severity', 'Record / Roll / Subject', 'Issue Detail', 'Context'],
  ];
  for (const ch of audit.checks) {
    if (ch.items.length === 0) continue;
    for (const item of ch.items) {
      issueRows.push([ch.title, ch.severity, item.label, item.detail, item.meta || '']);
    }
    if (ch.truncatedCount > 0) {
      issueRows.push([ch.title, ch.severity, `(+${ch.truncatedCount} more)`, 'Additional items truncated in preview', '']);
    }
  }
  const wsIssues = XLSX.utils.aoa_to_sheet(issueRows);
  wsIssues['!cols'] = [{ wch: 32 }, { wch: 12 }, { wch: 34 }, { wch: 58 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, wsIssues, 'Issues');

  const safeCollege = (meta.collegeName || 'College').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32);
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Readiness_Audit_${safeCollege}_${dateStamp}.xlsx`);
}
