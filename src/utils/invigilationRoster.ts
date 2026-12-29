import {
  drawCollegeLogoMedallion,
  fitImageDimensions,
  loadPdfDeps,
  loadXlsx,
  prepareBrandingMap,
  type StudentDmcCard,
} from '../services/reportExport';
import type {
  ClassRecord,
  CollegeBrandingAssets,
  ControllerTeacherRecord,
  ExaminationRecord,
  SubjectRecord,
} from '../types/domain';
import {
  formatDayOfWeek,
  formatTime12h,
  timeRangesOverlap,
  type ExamDatesheetEntry,
  type ExamHallRecord,
  type ExamShiftRecord,
} from './examDatesheet';

export type DutyRoleType = 'INVIGILATOR' | 'CHIEF_INVIGILATOR' | 'RELIEVER' | 'SUPERINTENDENT';
export type PacketStatus = 'PENDING' | 'DISPATCHED' | 'COLLECTED' | 'SEALED';

export interface InvigilationDutyRecord {
  duty_id: string;
  exam_id: string;
  college_id: string;
  entry_id: string; // matches ExamDatesheetEntry.entry_id or custom key
  date: string; // YYYY-MM-DD
  shift_id: string;
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  hall_id: string;
  hall_name: string;
  subject_id: string;
  subject_name: string;
  class_name: string;
  year_level: 1 | 2;
  teacher_id: string;
  teacher_name: string;
  teacher_designation: string;
  role: DutyRoleType;
  notes: string;
  created_at: string;
}

export interface ExamDayHallLog {
  log_id: string;
  exam_id: string;
  college_id: string;
  entry_id: string;
  hall_id: string;
  hall_name: string;
  date: string;
  shift_id: string;
  subject_name: string;
  class_name: string;
  expected_count: number;
  present_count: number;
  absent_count: number;
  umc_count: number;
  umc_notes: string;
  packet_status: PacketStatus;
  packet_code: string;
  superintendent_name: string;
  updated_at: string;
}

export interface InvigilationRosterConfig {
  superintendent_name: string;
  duties: InvigilationDutyRecord[];
  hall_logs: ExamDayHallLog[];
  updated_at: string | null;
}

export type DutyConflictSeverity = 'ERROR' | 'WARNING';
export type DutyConflictType =
  | 'TEACHER_TIME_CLASH'
  | 'OWN_SUBJECT_CONFLICT'
  | 'UNDERSTAFFED_HALL'
  | 'DUPLICATE_IN_HALL';

export interface DutyConflict {
  conflict_id: string;
  severity: DutyConflictSeverity;
  type: DutyConflictType;
  date: string;
  title: string;
  detail: string;
  duty_ids: string[];
}

export const INVIGILATION_STORAGE_KEY = 'hed_invigilation_roster_v1';
export const INVIGILATION_CHANGED_EVENT = 'hed-invigilation-changed';

export function createEmptyRosterConfig(): InvigilationRosterConfig {
  return {
    superintendent_name: '',
    duties: [],
    hall_logs: [],
    updated_at: null,
  };
}

export function readRosterConfig(): InvigilationRosterConfig {
  try {
    const raw = window.localStorage.getItem(INVIGILATION_STORAGE_KEY);
    if (!raw) return createEmptyRosterConfig();
    const parsed = JSON.parse(raw) as Partial<InvigilationRosterConfig>;
    return {
      superintendent_name: typeof parsed.superintendent_name === 'string' ? parsed.superintendent_name : '',
      duties: Array.isArray(parsed.duties) ? parsed.duties : [],
      hall_logs: Array.isArray(parsed.hall_logs) ? parsed.hall_logs : [],
      updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : null,
    };
  } catch {
    return createEmptyRosterConfig();
  }
}

export function writeRosterConfig(config: InvigilationRosterConfig): void {
  try {
    const next: InvigilationRosterConfig = {
      ...config,
      updated_at: new Date().toISOString(),
    };
    window.localStorage.setItem(INVIGILATION_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(INVIGILATION_CHANGED_EVENT, { detail: next }));
  } catch {
    // ignore storage errors
  }
}

export function detectDutyConflicts(
  duties: InvigilationDutyRecord[],
  halls: ExamHallRecord[],
  teachers: ControllerTeacherRecord[]
): DutyConflict[] {
  const conflicts: DutyConflict[] = [];
  const hallMap = new Map(halls.map((h) => [h.hall_id, h]));
  const teacherMap = new Map(teachers.map((t) => [t.teacher_id, t]));

  // 1. Teacher time clash on same date across different entries/halls
  for (let i = 0; i < duties.length; i += 1) {
    const a = duties[i];
    for (let j = i + 1; j < duties.length; j += 1) {
      const b = duties[j];
      if (a.teacher_id !== b.teacher_id || a.date !== b.date) continue;
      if (a.entry_id === b.entry_id && a.hall_id === b.hall_id) {
        conflicts.push({
          conflict_id: `DUP-${a.duty_id}-${b.duty_id}`,
          severity: 'ERROR',
          type: 'DUPLICATE_IN_HALL',
          date: a.date,
          title: `Duplicate duty for ${a.teacher_name}`,
          detail: `Assigned more than once to ${a.hall_name} (${a.subject_name}) on ${a.date}.`,
          duty_ids: [a.duty_id, b.duty_id],
        });
      } else if (timeRangesOverlap(a.start_time, a.end_time, b.start_time, b.end_time)) {
        conflicts.push({
          conflict_id: `CLASH-${a.duty_id}-${b.duty_id}`,
          severity: 'ERROR',
          type: 'TEACHER_TIME_CLASH',
          date: a.date,
          title: `Time clash: ${a.teacher_name}`,
          detail: `${a.hall_name} (${a.start_time}–${a.end_time}) overlaps with ${b.hall_name} (${b.start_time}–${b.end_time}) on ${a.date}.`,
          duty_ids: [a.duty_id, b.duty_id],
        });
      }
    }
  }

  // 2. Teacher invigilating own taught subject
  for (const d of duties) {
    const teacher = teacherMap.get(d.teacher_id);
    if (!teacher || !d.subject_id) continue;
    const teachesSubject = (teacher.assignments || []).some((asgn) => asgn.subject_id === d.subject_id);
    if (teachesSubject) {
      conflicts.push({
        conflict_id: `OWN-${d.duty_id}`,
        severity: 'WARNING',
        type: 'OWN_SUBJECT_CONFLICT',
        date: d.date,
        title: `Own-subject duty: ${d.teacher_name}`,
        detail: `${d.teacher_name} teaches ${d.subject_name} and is assigned to ${d.hall_name} on ${d.date}.`,
        duty_ids: [d.duty_id],
      });
    }
  }

  // 3. Understaffed halls (based on hall.invigilators_count)
  const grouped = new Map<string, InvigilationDutyRecord[]>();
  for (const d of duties) {
    const key = `${d.entry_id}::${d.hall_id}`;
    const list = grouped.get(key) || [];
    list.push(d);
    grouped.set(key, list);
  }
  grouped.forEach((group) => {
    const sample = group[0];
    const hall = hallMap.get(sample.hall_id);
    const required = hall?.invigilators_count ?? 0;
    if (required > 0 && group.length < required) {
      conflicts.push({
        conflict_id: `UNDER-${sample.entry_id}-${sample.hall_id}`,
        severity: 'WARNING',
        type: 'UNDERSTAFFED_HALL',
        date: sample.date,
        title: `Understaffed hall: ${sample.hall_name}`,
        detail: `${group.length} of ${required} required invigilators assigned for ${sample.subject_name} on ${sample.date}.`,
        duty_ids: group.map((g) => g.duty_id),
      });
    }
  });

  return conflicts.sort((a, b) => a.date.localeCompare(b.date) || a.severity.localeCompare(b.severity));
}

export function autoGenerateDutyRoster(params: {
  entries: ExamDatesheetEntry[];
  halls: ExamHallRecord[];
  teachers: ControllerTeacherRecord[];
  classes: ClassRecord[];
  subjects: SubjectRecord[];
  existingDuties: InvigilationDutyRecord[];
  avoidOwnSubject: boolean;
  includeChiefInvigilator: boolean;
}): { generated: InvigilationDutyRecord[]; unfilledSlots: number } {
  const {
    entries,
    halls,
    teachers,
    classes,
    subjects,
    existingDuties,
    avoidOwnSubject,
    includeChiefInvigilator,
  } = params;

  const activeTeachers = teachers.filter((t) => t.is_active);
  if (activeTeachers.length === 0 || entries.length === 0) {
    return { generated: [], unfilledSlots: 0 };
  }

  const hallMap = new Map(halls.map((h) => [h.hall_id, h]));
  const classMap = new Map(classes.map((c) => [c.class_id, c]));
  const subjectMap = new Map(subjects.map((s) => [s.subject_id, s]));

  const allDuties = [...existingDuties];
  const loadCount = new Map<string, number>();
  activeTeachers.forEach((t) => loadCount.set(t.teacher_id, 0));
  existingDuties.forEach((d) => loadCount.set(d.teacher_id, (loadCount.get(d.teacher_id) || 0) + 1));

  const sortedEntries = [...entries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)
  );

  const generated: InvigilationDutyRecord[] = [];
  let unfilledSlots = 0;

  for (const entry of sortedEntries) {
    const hallIds = entry.hall_ids.length > 0 ? entry.hall_ids : halls.slice(0, 1).map((h) => h.hall_id);
    const subj = subjectMap.get(entry.subject_id);
    const cls = classMap.get(entry.class_id);

    for (const hallId of hallIds) {
      const hall = hallMap.get(hallId);
      const hallName = hall?.hall_name || hallId;
      const neededTotal = Math.max(1, hall?.invigilators_count || 2);
      const alreadyAssigned = allDuties.filter((d) => d.entry_id === entry.entry_id && d.hall_id === hallId);
      const remaining = neededTotal - alreadyAssigned.length;

      for (let slot = 0; slot < remaining; slot += 1) {
        const candidates = activeTeachers
          .filter((teacher) => {
            const busySameTime = allDuties.some(
              (d) =>
                d.teacher_id === teacher.teacher_id &&
                d.date === entry.date &&
                (d.entry_id === entry.entry_id || timeRangesOverlap(d.start_time, d.end_time, entry.start_time, entry.end_time))
            );
            return !busySameTime;
          })
          .sort((a, b) => {
            const aOwn = (a.assignments || []).some((x) => x.subject_id === entry.subject_id);
            const bOwn = (b.assignments || []).some((x) => x.subject_id === entry.subject_id);
            if (avoidOwnSubject && aOwn !== bOwn) return aOwn ? 1 : -1;
            const loadDiff = (loadCount.get(a.teacher_id) || 0) - (loadCount.get(b.teacher_id) || 0);
            if (loadDiff !== 0) return loadDiff;
            return a.full_name.localeCompare(b.full_name);
          });

        const picked = avoidOwnSubject
          ? candidates.find((t) => !(t.assignments || []).some((x) => x.subject_id === entry.subject_id)) || null
          : candidates[0] || null;

        if (!picked) {
          unfilledSlots += 1;
          continue;
        }

        const isFirstInHall = alreadyAssigned.length === 0 && slot === 0;
        const duty: InvigilationDutyRecord = {
          duty_id: `DUTY_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          exam_id: entry.exam_id,
          college_id: entry.college_id,
          entry_id: entry.entry_id,
          date: entry.date,
          shift_id: entry.shift_id,
          start_time: entry.start_time,
          end_time: entry.end_time,
          hall_id: hallId,
          hall_name: hallName,
          subject_id: entry.subject_id,
          subject_name: subj ? `${subj.subject_name}` : entry.subject_id,
          class_name: cls ? cls.class_name : entry.class_id,
          year_level: entry.year_level,
          teacher_id: picked.teacher_id,
          teacher_name: picked.full_name,
          teacher_designation: picked.designation || 'Lecturer',
          role: includeChiefInvigilator && isFirstInHall ? 'CHIEF_INVIGILATOR' : 'INVIGILATOR',
          notes: '',
          created_at: new Date().toISOString(),
        };

        generated.push(duty);
        allDuties.push(duty);
        loadCount.set(picked.teacher_id, (loadCount.get(picked.teacher_id) || 0) + 1);
      }
    }
  }

  return { generated, unfilledSlots };
}

export async function exportDutyOrdersPdf(params: {
  duties: InvigilationDutyRecord[];
  exam: ExaminationRecord | null;
  collegeId: string;
  collegeName: string;
  superintendentName: string;
  shifts: ExamShiftRecord[];
  brandingByCollege?: Record<string, CollegeBrandingAssets>;
}): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const shiftMap = new Map(params.shifts.map((s) => [s.shift_id, s.name]));

  const brandingMap = await prepareBrandingMap(
    params.collegeId ? ([{ college_id: params.collegeId }] as StudentDmcCard[]) : [],
    params.brandingByCollege
  );
  const collegeBrand = brandingMap.get(params.collegeId);

  // Header band
  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageW, 74, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 74, pageW, 4, 'F');

  if (collegeBrand?.logo) {
    try {
      drawCollegeLogoMedallion(doc, 55, 37, 23, collegeBrand.logo);
    } catch {
      // ignore image errors
    }
  }

  const textX = collegeBrand?.logo ? 90 : 34;
  doc.setTextColor(134, 239, 172);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA', textX, 27);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.text('OFFICIAL INVIGILATION DUTY ORDER', textX, 46);

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${params.collegeName}  |  ${params.exam?.exam_title || 'Examination'}${params.exam?.academic_session ? ` (${params.exam.academic_session})` : ''}`,
    textX,
    62
  );

  doc.setTextColor(226, 232, 240);
  doc.setFontSize(8.5);
  doc.text(`Superintendent: ${params.superintendentName || 'Not Specified'}`, pageW - 34, 34, { align: 'right' });
  doc.text(`Total Duties: ${params.duties.length}`, pageW - 34, 48, { align: 'right' });
  doc.text(`Issued: ${new Date().toLocaleDateString('en-PK')}`, pageW - 34, 62, { align: 'right' });

  const sorted = [...params.duties].sort(
    (a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time) || a.hall_name.localeCompare(b.hall_name)
  );

  const roleLabels: Record<DutyRoleType, string> = {
    CHIEF_INVIGILATOR: 'Chief Invigilator',
    INVIGILATOR: 'Invigilator',
    RELIEVER: 'Reliever',
    SUPERINTENDENT: 'Superintendent',
  };

  autoTable(doc, {
    startY: 94,
    margin: { left: 28, right: 28, bottom: 72 },
    head: [['Date / Day', 'Shift & Time', 'Hall / Room', 'Part & Class', 'Subject', 'Faculty Name', 'Designation', 'Duty Role', 'Signature']],
    body: sorted.map((d) => [
      `${d.date}\n${formatDayOfWeek(d.date)}`,
      `${shiftMap.get(d.shift_id) || d.shift_id}\n${formatTime12h(d.start_time)} – ${formatTime12h(d.end_time)}`,
      d.hall_name,
      `Part-${d.year_level === 2 ? 'II' : 'I'}\n${d.class_name}`,
      d.subject_name,
      d.teacher_name,
      d.teacher_designation || 'Lecturer',
      roleLabels[d.role] || d.role,
      '',
    ]),
    styles: { fontSize: 8, cellPadding: 5, textColor: [30, 41, 59], lineColor: [203, 213, 225], lineWidth: 0.5 },
    headStyles: { fillColor: [15, 41, 74], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'left' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      8: { cellWidth: 68 },
    },
  });

  // Signatures footer
  const sigY = pageH - 52;
  if (collegeBrand?.ctrlSig) {
    try {
      const sz = fitImageDimensions(collegeBrand.ctrlSig, 84, 24);
      doc.addImage(collegeBrand.ctrlSig.dataUrl, collegeBrand.ctrlSig.format, 120 - sz.w / 2, sigY - sz.h - 4, sz.w, sz.h);
    } catch {
      // ignore
    }
  }
  if (collegeBrand?.prinSig) {
    try {
      const sz = fitImageDimensions(collegeBrand.prinSig, 84, 24);
      doc.addImage(collegeBrand.prinSig.dataUrl, collegeBrand.prinSig.format, pageW - 120 - sz.w / 2, sigY - sz.h - 4, sz.w, sz.h);
    } catch {
      // ignore
    }
  }

  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.7);
  doc.line(40, sigY, 200, sigY);
  doc.line(pageW / 2 - 80, sigY, pageW / 2 + 80, sigY);
  doc.line(pageW - 200, sigY, pageW - 40, sigY);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 41, 74);
  doc.text('Controller of Examinations', 120, sigY + 12, { align: 'center' });
  doc.text('Examination Superintendent', pageW / 2, sigY + 12, { align: 'center' });
  doc.text('Principal', pageW - 120, sigY + 12, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.5);
  doc.text('HED Sargodha Examination Portal — Duty Order', 28, pageH - 14);
  doc.text('All staff must report 30 minutes prior to paper start.', pageW - 28, pageH - 14, { align: 'right' });

  const safeCollege = params.collegeName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 32);
  doc.save(`Duty_Orders_${safeCollege}_${params.exam?.academic_session || 'Exam'}.pdf`);
}

export async function exportPaperDispatchRegisterPdf(params: {
  logs: ExamDayHallLog[];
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
  const collegeBrand = brandingMap.get(params.collegeId);

  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageW, 68, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 68, pageW, 3.5, 'F');
  const textX = collegeBrand?.logo ? 86 : 30;
  if (collegeBrand?.logo) {
    try {
      drawCollegeLogoMedallion(doc, 52, 34, 21, collegeBrand.logo);
    } catch {
      // ignore
    }
  }
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('QUESTION PAPER DISPATCH, ATTENDANCE & UMC CONTROL REGISTER', textX, 34);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`${params.collegeName}  |  ${params.exam?.exam_title || 'Examination'}`, textX, 52);

  const sorted = [...params.logs].sort((a, b) => a.date.localeCompare(b.date) || a.hall_name.localeCompare(b.hall_name));
  autoTable(doc, {
    startY: 86,
    margin: { left: 26, right: 26, bottom: 56 },
    head: [['Date', 'Hall', 'Class / Subject', 'Packet Ref', 'Expected', 'Present', 'Absent', 'UMC', 'Packet Status', 'UMC / Dispatch Notes', 'Sign']],
    body: sorted.map((l) => [
      l.date,
      l.hall_name,
      `${l.class_name}\n${l.subject_name}`,
      l.packet_code || '—',
      l.expected_count,
      l.present_count,
      l.absent_count,
      l.umc_count,
      l.packet_status,
      l.umc_notes || '—',
      '',
    ]),
    styles: { fontSize: 7.8, cellPadding: 4.5, lineColor: [203, 213, 225], lineWidth: 0.5 },
    headStyles: { fillColor: [15, 41, 74], textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Printed ${new Date().toLocaleString('en-PK')}`, 26, pageH - 16);
  doc.text('Controller / Superintendent Verification Required', pageW - 26, pageH - 16, { align: 'right' });

  const safeCollege = params.collegeName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 32);
  doc.save(`Paper_Dispatch_Register_${safeCollege}.pdf`);
}

export async function exportInvigilationExcel(params: {
  duties: InvigilationDutyRecord[];
  logs: ExamDayHallLog[];
  collegeName: string;
  examTitle: string;
}): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();

  const dutyRows = params.duties.map((d) => ({
    Date: d.date,
    Day: formatDayOfWeek(d.date),
    Start: d.start_time,
    End: d.end_time,
    Hall: d.hall_name,
    Part: `Part-${d.year_level === 2 ? 'II' : 'I'}`,
    Class: d.class_name,
    Subject: d.subject_name,
    Teacher: d.teacher_name,
    Designation: d.teacher_designation,
    Role: d.role,
    Notes: d.notes,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dutyRows), 'Duty_Roster');

  const workloadMap = new Map<string, { Teacher: string; Designation: string; Duties: number; Chief_Roles: number }>();
  params.duties.forEach((d) => {
    const cur = workloadMap.get(d.teacher_id) || {
      Teacher: d.teacher_name,
      Designation: d.teacher_designation,
      Duties: 0,
      Chief_Roles: 0,
    };
    cur.Duties += 1;
    if (d.role === 'CHIEF_INVIGILATOR') cur.Chief_Roles += 1;
    workloadMap.set(d.teacher_id, cur);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(Array.from(workloadMap.values())), 'Teacher_Load');

  const logRows = params.logs.map((l) => ({
    Date: l.date,
    Hall: l.hall_name,
    Class: l.class_name,
    Subject: l.subject_name,
    Packet_Code: l.packet_code,
    Expected: l.expected_count,
    Present: l.present_count,
    Absent: l.absent_count,
    UMC: l.umc_count,
    Packet_Status: l.packet_status,
    UMC_Notes: l.umc_notes,
    Superintendent: l.superintendent_name,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(logRows), 'Control_Room_Log');

  const safeName = `${params.collegeName}_${params.examTitle}`.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 48);
  XLSX.writeFile(wb, `Invigilation_Control_${safeName}.xlsx`);
}
