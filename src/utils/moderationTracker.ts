import {
  drawCollegeLogoMedallion,
  loadPdfDeps,
  loadXlsx,
  prepareBrandingMap,
  type StudentDmcCard,
} from '../services/reportExport';
import type {
  AnalyticsStudentResultRow,
  CollegeBrandingAssets,
  ExaminationRecord,
} from '../types/domain';

export type RecheckingCaseType = 'RECHECKING' | 'SUPPLEMENTARY' | 'COMPARTMENT';
export type RecheckingCaseStatus =
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'UPDATED'
  | 'NO_CHANGE'
  | 'REJECTED';

export interface GraceAwardRecord {
  award_id: string;
  exam_id: string;
  college_id: string;
  student_id: string;
  roll_no: string;
  student_name: string;
  father_name: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_name: string;
  original_marks: number;
  grace_marks: number;
  final_marks: number;
  max_marks: number;
  pass_marks: number;
  reason: string;
  applied_by: string;
  applied_at: string;
}

export interface RecheckingCaseRecord {
  case_id: string;
  exam_id: string;
  college_id: string;
  student_id: string;
  roll_no: string;
  student_name: string;
  father_name: string;
  class_name: string;
  year_level: 1 | 2;
  subject_name: string;
  case_type: RecheckingCaseType;
  status: RecheckingCaseStatus;
  original_marks: number;
  max_marks: number;
  revised_marks: number | null;
  challan_no: string;
  fee_paid: boolean;
  remarks: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ModerationAuditEntry {
  audit_id: string;
  exam_id: string;
  college_id: string;
  action: 'GRACE_APPLIED' | 'GRACE_REVERTED' | 'BULK_GRACE' | 'CASE_CREATED' | 'CASE_UPDATED';
  summary: string;
  actor: string;
  timestamp: string;
}

export interface ModerationPolicy {
  max_grace_per_subject: number;
  max_grace_per_student: number;
}

export interface ModerationWorkspaceState {
  policy: ModerationPolicy;
  grace_awards: GraceAwardRecord[];
  rechecking_cases: RecheckingCaseRecord[];
  audit_log: ModerationAuditEntry[];
}

export const MODERATION_STORAGE_KEY = 'hed_moderation_workspace_v1';
export const MAX_GRACE_MARKS_PER_SUBJECT = 3;

export function createEmptyModerationState(): ModerationWorkspaceState {
  return {
    policy: {
      max_grace_per_subject: MAX_GRACE_MARKS_PER_SUBJECT,
      max_grace_per_student: 8,
    },
    grace_awards: [],
    rechecking_cases: [],
    audit_log: [],
  };
}

export function readModerationState(): ModerationWorkspaceState {
  try {
    const raw = window.localStorage.getItem(MODERATION_STORAGE_KEY);
    if (!raw) return createEmptyModerationState();
    const parsed = JSON.parse(raw) as Partial<ModerationWorkspaceState>;
    return {
      policy: {
        max_grace_per_subject: Math.max(
          1,
          Math.min(MAX_GRACE_MARKS_PER_SUBJECT, Number(parsed.policy?.max_grace_per_subject) || MAX_GRACE_MARKS_PER_SUBJECT)
        ),
        max_grace_per_student: Math.max(
          1,
          Math.min(30, Number(parsed.policy?.max_grace_per_student) || 8)
        ),
      },
      grace_awards: Array.isArray(parsed.grace_awards) ? parsed.grace_awards : [],
      rechecking_cases: Array.isArray(parsed.rechecking_cases) ? parsed.rechecking_cases : [],
      audit_log: Array.isArray(parsed.audit_log) ? parsed.audit_log : [],
    };
  } catch {
    return createEmptyModerationState();
  }
}

export function writeModerationState(state: ModerationWorkspaceState): void {
  try {
    window.localStorage.setItem(MODERATION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export interface BorderlineCandidateRow {
  key: string;
  row: AnalyticsStudentResultRow;
  marks_obtained: number;
  shortfall: number;
  applied_grace: number;
  eligible: boolean;
}

export function computeBorderlineCandidates(
  rows: AnalyticsStudentResultRow[],
  maxGracePerSubject: number,
  awards: GraceAwardRecord[]
): BorderlineCandidateRow[] {
  const effectiveCap = Math.max(1, Math.min(MAX_GRACE_MARKS_PER_SUBJECT, maxGracePerSubject));
  const awardMap = new Map(
    awards.map((a) => [`${a.exam_id}::${a.student_id}::${a.subject_id}`, a])
  );

  return rows
    .filter((r) => !r.is_absent && r.marks_obtained !== null)
    .map((r) => {
      const key = `${r.exam_id}::${r.student_id}::${r.subject_id}`;
      const existingAward = awardMap.get(key);
      const hasAppliedGrace = Boolean(existingAward || (r.grace_marks && r.grace_marks > 0));
      const baseMarks = hasAppliedGrace
        ? Number(existingAward?.original_marks ?? r.original_marks ?? r.marks_obtained ?? 0)
        : Number(r.marks_obtained ?? 0);
      const passMarks = Number(r.pass_marks || 0);
      const wasOriginallyFailing = baseMarks < passMarks;
      if (!wasOriginallyFailing && !hasAppliedGrace) return null;
      const shortfall = Math.max(0, Math.ceil(passMarks - baseMarks));
      const applied = existingAward ? existingAward.grace_marks : Number(r.grace_marks || 0);
      return {
        key,
        row: r,
        marks_obtained: baseMarks,
        shortfall,
        applied_grace: applied,
        eligible: shortfall > 0 && shortfall <= effectiveCap,
      };
    })
    .filter((item): item is BorderlineCandidateRow =>
      item !== null && item.shortfall > 0 && (item.shortfall <= effectiveCap || item.applied_grace > 0)
    )
    .sort((a, b) => a.shortfall - b.shortfall || a.row.roll_no.localeCompare(b.row.roll_no, undefined, { numeric: true }));
}

export interface PassImpactSummary {
  totalStudents: number;
  appearedStudents: number;
  passedBefore: number;
  passedAfter: number;
  passPctBefore: number;
  passPctAfter: number;
  liftedCount: number;
  totalGraceMarks: number;
}

export function simulatePassRateImpact(
  rows: AnalyticsStudentResultRow[],
  awards: GraceAwardRecord[]
): PassImpactSummary {
  const awardMap = new Map(
    awards.map((a) => [`${a.exam_id}::${a.student_id}::${a.subject_id}`, a])
  );

  const byStudent = new Map<string, AnalyticsStudentResultRow[]>();
  rows.forEach((r) => {
    const key = `${r.exam_id}::${r.student_id}`;
    const list = byStudent.get(key) || [];
    list.push(r);
    byStudent.set(key, list);
  });

  let appearedStudents = 0;
  let passedBefore = 0;
  let passedAfter = 0;
  let totalGraceMarks = 0;

  byStudent.forEach((studentRows) => {
    const allAbsent = studentRows.every((r) => r.is_absent);
    if (!allAbsent) appearedStudents += 1;

    const beforePass =
      !allAbsent &&
      studentRows.every((r) => {
        if (r.is_absent) return false;
        const existingAward = awardMap.get(`${r.exam_id}::${r.student_id}::${r.subject_id}`);
        const baseMarks =
          existingAward || (r.grace_marks && r.grace_marks > 0)
            ? Number(existingAward?.original_marks ?? r.original_marks ?? r.marks_obtained ?? 0)
            : Number(r.marks_obtained ?? 0);
        return baseMarks >= r.pass_marks;
      });

    const afterPass =
      !allAbsent &&
      studentRows.every((r) => {
        if (r.is_absent) return false;
        const existingAward = awardMap.get(`${r.exam_id}::${r.student_id}::${r.subject_id}`);
        const grace = existingAward ? existingAward.grace_marks : Number(r.grace_marks || 0);
        const baseMarks =
          existingAward || (r.grace_marks && r.grace_marks > 0)
            ? Number(existingAward?.original_marks ?? r.original_marks ?? r.marks_obtained ?? 0)
            : Number(r.marks_obtained ?? 0);
        totalGraceMarks += grace;
        const finalMarks = Math.min(r.max_marks, baseMarks + grace);
        return finalMarks >= r.pass_marks;
      });

    if (beforePass) passedBefore += 1;
    if (afterPass) passedAfter += 1;
  });

  const totalStudents = byStudent.size;
  return {
    totalStudents,
    appearedStudents,
    passedBefore,
    passedAfter,
    passPctBefore: appearedStudents > 0 ? (passedBefore / appearedStudents) * 100 : 0,
    passPctAfter: appearedStudents > 0 ? (passedAfter / appearedStudents) * 100 : 0,
    liftedCount: Math.max(0, passedAfter - passedBefore),
    totalGraceMarks,
  };
}

export async function exportModerationOrderPdf(params: {
  awards: GraceAwardRecord[];
  impact: PassImpactSummary;
  policy: ModerationPolicy;
  exam: ExaminationRecord | null;
  collegeId: string;
  collegeName: string;
  brandingByCollege?: Record<string, CollegeBrandingAssets>;
}): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const brandingMap = await prepareBrandingMap(
    params.collegeId ? ([{ college_id: params.collegeId }] as StudentDmcCard[]) : [],
    params.brandingByCollege
  );
  const brand = brandingMap.get(params.collegeId);

  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageW, 74, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 74, pageW, 4, 'F');
  const textX = brand?.logo ? 88 : 30;
  if (brand?.logo) {
    try {
      drawCollegeLogoMedallion(doc, 52, 36, 22, brand.logo);
    } catch {
      // ignore
    }
  }
  doc.setTextColor(134, 239, 172);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA', textX, 27);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14.5);
  doc.text('GRACE MARKS & MODERATION WORKING ORDER', textX, 46);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`${params.collegeName}  |  ${params.exam?.exam_title || 'Examination'}`, textX, 62);

  doc.setTextColor(226, 232, 240);
  doc.setFontSize(8.5);
  doc.text(
    `Policy Cap: ${params.policy.max_grace_per_subject}/subj · ${params.policy.max_grace_per_student}/student`,
    pageW - 30,
    34,
    { align: 'right' }
  );
  doc.text(
    `Pass Rate: ${params.impact.passPctBefore.toFixed(1)}% -> ${params.impact.passPctAfter.toFixed(1)}% (+${params.impact.liftedCount} students)`,
    pageW - 30,
    49,
    { align: 'right' }
  );
  doc.text(`Issued: ${new Date().toLocaleDateString('en-PK')}`, pageW - 30, 62, { align: 'right' });

  autoTable(doc, {
    startY: 94,
    margin: { left: 26, right: 26, bottom: 70 },
    head: [['Roll No', 'Student & Father', 'Part / Class', 'Subject', 'Original', 'Grace (+)', 'Final / Pass', 'Reason', 'Applied By']],
    body: params.awards.map((a) => [
      a.roll_no,
      `${a.student_name}\nS/O ${a.father_name || '—'}`,
      `Part-${a.year_level === 2 ? 'II' : 'I'}\n${a.class_name}`,
      a.subject_name,
      `${a.original_marks}/${a.max_marks}`,
      `+${a.grace_marks}`,
      `${a.final_marks}* (Pass ${a.pass_marks})`,
      a.reason || 'Borderline Moderation',
      `${a.applied_by}\n${new Date(a.applied_at).toLocaleDateString('en-PK')}`,
    ]),
    styles: { fontSize: 7.8, cellPadding: 4.5, lineColor: [203, 213, 225], lineWidth: 0.5 },
    headStyles: { fillColor: [15, 41, 74], textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(71, 85, 105);
  doc.text(
    '* = Grace marks awarded (maximum 3 marks per subject; original teacher marks preserved unchanged).',
    26,
    pageH - 64
  );

  const sigY = pageH - 46;
  doc.setDrawColor(100, 116, 139);
  doc.line(40, sigY, 210, sigY);
  doc.line(pageW - 210, sigY, pageW - 40, sigY);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 41, 74);
  doc.text('Controller of Examinations', 125, sigY + 12, { align: 'center' });
  doc.text('Principal / District Approval', pageW - 125, sigY + 12, { align: 'center' });

  const safeCollege = params.collegeName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 32);
  doc.save(`Moderation_Grace_Order_${safeCollege}.pdf`);
}

export async function exportRecheckingRegisterPdf(params: {
  cases: RecheckingCaseRecord[];
  exam: ExaminationRecord | null;
  collegeName: string;
}): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();

  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageW, 64, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 64, pageW, 3.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('RE-CHECKING & SUPPLEMENTARY CANDIDATE REGISTER', 30, 32);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`${params.collegeName}  |  ${params.exam?.exam_title || 'Examination'}`, 30, 50);

  autoTable(doc, {
    startY: 82,
    margin: { left: 26, right: 26, bottom: 40 },
    head: [['Roll No', 'Student', 'Part / Class', 'Subject', 'Type', 'Challan / Fee', 'Original', 'Revised', 'Status', 'Remarks']],
    body: params.cases.map((c) => [
      c.roll_no,
      `${c.student_name}\n${c.father_name || ''}`,
      `Part-${c.year_level === 2 ? 'II' : 'I'}\n${c.class_name}`,
      c.subject_name,
      c.case_type,
      `${c.challan_no || '—'}\n${c.fee_paid ? 'PAID' : 'UNPAID'}`,
      `${c.original_marks}/${c.max_marks}`,
      c.revised_marks !== null ? `${c.revised_marks}/${c.max_marks}` : 'Pending',
      c.status,
      c.remarks || '—',
    ]),
    styles: { fontSize: 7.8, cellPadding: 4.5, lineColor: [203, 213, 225], lineWidth: 0.5 },
    headStyles: { fillColor: [15, 41, 74], textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  const safeCollege = params.collegeName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 32);
  doc.save(`Rechecking_Supplementary_Register_${safeCollege}.pdf`);
}

export async function exportModerationExcel(params: {
  awards: GraceAwardRecord[];
  cases: RecheckingCaseRecord[];
  auditLog: ModerationAuditEntry[];
  collegeName: string;
}): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      params.awards.map((a) => ({
        Roll_No: a.roll_no,
        Student: a.student_name,
        Father: a.father_name,
        Part: `Part-${a.year_level === 2 ? 'II' : 'I'}`,
        Class: a.class_name,
        Subject: a.subject_name,
        Original_Marks: a.original_marks,
        Grace_Marks: a.grace_marks,
        Final_Marks: `${a.final_marks}*`,
        Pass_Marks: a.pass_marks,
        Reason: a.reason,
        Applied_By: a.applied_by,
        Applied_At: a.applied_at,
      }))
    ),
    'Grace_Awards'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      params.cases.map((c) => ({
        Roll_No: c.roll_no,
        Student: c.student_name,
        Part: `Part-${c.year_level === 2 ? 'II' : 'I'}`,
        Class: c.class_name,
        Subject: c.subject_name,
        Case_Type: c.case_type,
        Status: c.status,
        Original_Marks: c.original_marks,
        Revised_Marks: c.revised_marks ?? '',
        Challan_No: c.challan_no,
        Fee_Paid: c.fee_paid ? 'YES' : 'NO',
        Remarks: c.remarks,
        Updated_At: c.updated_at,
      }))
    ),
    'Rechecking_Cases'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      params.auditLog.map((e) => ({
        Timestamp: e.timestamp,
        Action: e.action,
        Actor: e.actor,
        Summary: e.summary,
      }))
    ),
    'Audit_Log'
  );

  const safeName = params.collegeName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 32);
  XLSX.writeFile(wb, `Moderation_Rechecking_${safeName}.xlsx`);
}
