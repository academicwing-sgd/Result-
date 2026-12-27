export interface ExamShiftRecord {
  shift_id: string;
  name: string;
  code: string;
  reporting_time: string; // HH:mm
  start_time: string; // HH:mm
  end_time: string; // HH:mm
}

export interface ExamHallRecord {
  hall_id: string;
  college_id: string;
  hall_name: string;
  building: string;
  capacity: number;
  invigilators_count: number;
  notes?: string;
}

export interface ExamDatesheetEntry {
  entry_id: string;
  exam_id: string;
  college_id: string;
  date: string; // YYYY-MM-DD
  shift_id: string;
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  reporting_time: string; // HH:mm
  year_level: 1 | 2;
  class_id: string;
  subject_id: string;
  hall_ids: string[];
  expected_students: number;
  instructions: string;
}

export interface ExamDatesheetConfig {
  shifts: ExamShiftRecord[];
  halls: ExamHallRecord[];
  entries: ExamDatesheetEntry[];
  updated_at: string | null;
  updated_by?: string | null;
}

export type DatesheetConflictType =
  | 'CLASS_OVERLAP'
  | 'HALL_OVERLAP'
  | 'HALL_CAPACITY'
  | 'UNASSIGNED_HALL'
  | 'INVALID_TIME';

export type DatesheetConflictSeverity = 'ERROR' | 'WARNING';

export interface DatesheetConflict {
  conflict_id: string;
  type: DatesheetConflictType;
  severity: DatesheetConflictSeverity;
  date: string;
  entry_ids: string[];
  title: string;
  detail: string;
}

export const DATESHEET_STORAGE_KEY = 'hed_exam_datesheet_config_v1';
export const DATESHEET_CHANGED_EVENT = 'hed-datesheet-changed';

export const DEFAULT_EXAM_SHIFTS: ExamShiftRecord[] = [
  {
    shift_id: 'SHIFT_MORNING',
    name: 'Morning Shift',
    code: 'MORN',
    reporting_time: '08:30',
    start_time: '09:00',
    end_time: '12:00',
  },
  {
    shift_id: 'SHIFT_EVENING',
    name: 'Evening Shift',
    code: 'EVE',
    reporting_time: '13:30',
    start_time: '14:00',
    end_time: '17:00',
  },
];

export function createEmptyDatesheetConfig(): ExamDatesheetConfig {
  return {
    shifts: DEFAULT_EXAM_SHIFTS.map((s) => ({ ...s })),
    halls: [],
    entries: [],
    updated_at: null,
    updated_by: null,
  };
}

function normalizeTime(value: unknown, fallback: string): string {
  const s = String(value || '').trim();
  if (/^\d{2}:\d{2}$/.test(s)) return s;
  return fallback;
}

export function normalizeDatesheetConfig(raw: unknown): ExamDatesheetConfig {
  if (!raw || typeof raw !== 'object') {
    return createEmptyDatesheetConfig();
  }
  const obj = raw as Record<string, unknown>;
  const rawShifts = Array.isArray(obj.shifts) ? obj.shifts : [];
  const shifts: ExamShiftRecord[] = rawShifts
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const shiftId = String(r.shift_id || '').trim();
      const name = String(r.name || '').trim();
      if (!shiftId || !name) return null;
      return {
        shift_id: shiftId,
        name,
        code: String(r.code || name.slice(0, 4).toUpperCase()).trim().toUpperCase(),
        reporting_time: normalizeTime(r.reporting_time, '08:30'),
        start_time: normalizeTime(r.start_time, '09:00'),
        end_time: normalizeTime(r.end_time, '12:00'),
      };
    })
    .filter((x): x is ExamShiftRecord => x !== null);

  const rawHalls = Array.isArray(obj.halls) ? obj.halls : [];
  const halls: ExamHallRecord[] = rawHalls
    .map((item): ExamHallRecord | null => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const hallId = String(r.hall_id || '').trim();
      const hallName = String(r.hall_name || '').trim();
      const collegeId = String(r.college_id || '').trim();
      if (!hallId || !hallName || !collegeId) return null;
      const cap = Math.max(1, Math.round(Number(r.capacity) || 40));
      const inv = Math.max(0, Math.round(Number(r.invigilators_count) || 2));
      return {
        hall_id: hallId,
        college_id: collegeId,
        hall_name: hallName,
        building: String(r.building || 'Main Block').trim(),
        capacity: cap,
        invigilators_count: inv,
        notes: String(r.notes || '').trim(),
      };
    })
    .filter((x): x is ExamHallRecord => x !== null);

  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
  const entries: ExamDatesheetEntry[] = rawEntries
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const r = item as Record<string, unknown>;
      const entryId = String(r.entry_id || '').trim();
      const examId = String(r.exam_id || '').trim();
      const collegeId = String(r.college_id || '').trim();
      const date = String(r.date || '').trim();
      const classId = String(r.class_id || '').trim();
      const subjectId = String(r.subject_id || '').trim();
      if (!entryId || !examId || !collegeId || !date || !classId || !subjectId) return null;
      const hallIds = Array.isArray(r.hall_ids)
        ? Array.from(new Set(r.hall_ids.map((h) => String(h || '').trim()).filter(Boolean)))
        : [];
      return {
        entry_id: entryId,
        exam_id: examId,
        college_id: collegeId,
        date,
        shift_id: String(r.shift_id || 'SHIFT_MORNING').trim(),
        start_time: normalizeTime(r.start_time, '09:00'),
        end_time: normalizeTime(r.end_time, '12:00'),
        reporting_time: normalizeTime(r.reporting_time, '08:30'),
        year_level: (Number(r.year_level) === 2 ? 2 : 1) as 1 | 2,
        class_id: classId,
        subject_id: subjectId,
        hall_ids: hallIds,
        expected_students: Math.max(0, Math.round(Number(r.expected_students) || 0)),
        instructions: String(r.instructions || '').trim(),
      };
    })
    .filter((x): x is ExamDatesheetEntry => x !== null);

  return {
    shifts: shifts.length > 0 ? shifts : DEFAULT_EXAM_SHIFTS.map((s) => ({ ...s })),
    halls,
    entries,
    updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : null,
    updated_by: typeof obj.updated_by === 'string' ? obj.updated_by : null,
  };
}

export function readCachedDatesheetConfig(): ExamDatesheetConfig {
  try {
    const raw = window.localStorage.getItem(DATESHEET_STORAGE_KEY);
    if (!raw) return createEmptyDatesheetConfig();
    return normalizeDatesheetConfig(JSON.parse(raw));
  } catch {
    return createEmptyDatesheetConfig();
  }
}

export function writeCachedDatesheetConfig(config: ExamDatesheetConfig): void {
  try {
    window.localStorage.setItem(DATESHEET_STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent(DATESHEET_CHANGED_EVENT, { detail: config }));
  } catch {
    // Ignore storage unavailability
  }
}

export function timeToMinutes(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return NaN;
  return h * 60 + min;
}

export function timeRangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  const s1 = timeToMinutes(aStart);
  const e1 = timeToMinutes(aEnd);
  const s2 = timeToMinutes(bStart);
  const e2 = timeToMinutes(bEnd);
  if (![s1, e1, s2, e2].every(Number.isFinite)) return false;
  return s1 < e2 && s2 < e1;
}

export function formatTime12h(hhmm: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return hhmm || '—';
  let h = Number(m[1]);
  const min = m[2];
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}:${min} ${period}`;
}

export function formatDayOfWeek(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

export function formatDateDisplay(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return isoDate || '—';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export interface DatesheetLookupLabels {
  classLabel?: (classId: string) => string;
  subjectLabel?: (subjectId: string) => string;
  shiftLabel?: (shiftId: string) => string;
}

export function detectDatesheetConflicts(
  entries: ExamDatesheetEntry[],
  halls: ExamHallRecord[],
  labels: DatesheetLookupLabels = {}
): DatesheetConflict[] {
  const conflicts: DatesheetConflict[] = [];
  const hallById = new Map(halls.map((h) => [h.hall_id, h]));
  const getClassLabel = (id: string) => labels.classLabel?.(id) || id;
  const getSubjectLabel = (id: string) => labels.subjectLabel?.(id) || id;

  // 1. Per-entry checks (invalid time, unassigned hall, single-paper capacity)
  for (const e of entries) {
    const startMin = timeToMinutes(e.start_time);
    const endMin = timeToMinutes(e.end_time);
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
      conflicts.push({
        conflict_id: `INVALID_TIME::${e.entry_id}`,
        type: 'INVALID_TIME',
        severity: 'ERROR',
        date: e.date,
        entry_ids: [e.entry_id],
        title: `Invalid paper timing (${getSubjectLabel(e.subject_id)})`,
        detail: `${getClassLabel(e.class_id)} on ${formatDateDisplay(e.date)} ends at ${formatTime12h(e.end_time)}, which is not after ${formatTime12h(e.start_time)}.`,
      });
    }

    if (e.hall_ids.length === 0) {
      conflicts.push({
        conflict_id: `UNASSIGNED_HALL::${e.entry_id}`,
        type: 'UNASSIGNED_HALL',
        severity: 'WARNING',
        date: e.date,
        entry_ids: [e.entry_id],
        title: `No hall assigned (${getSubjectLabel(e.subject_id)})`,
        detail: `${getClassLabel(e.class_id)} on ${formatDateDisplay(e.date)} (${formatTime12h(e.start_time)}–${formatTime12h(e.end_time)}) has no examination hall allocated.`,
      });
    } else {
      const totalCap = e.hall_ids.reduce((acc, hid) => acc + (hallById.get(hid)?.capacity || 0), 0);
      if (e.expected_students > 0 && totalCap > 0 && e.expected_students > totalCap) {
        conflicts.push({
          conflict_id: `HALL_CAPACITY_SINGLE::${e.entry_id}`,
          type: 'HALL_CAPACITY',
          severity: 'ERROR',
          date: e.date,
          entry_ids: [e.entry_id],
          title: `Hall capacity exceeded (${getSubjectLabel(e.subject_id)})`,
          detail: `${e.expected_students} expected students exceed combined seating capacity (${totalCap}) of assigned hall(s) for ${getClassLabel(e.class_id)}.`,
        });
      }
    }
  }

  // 2. Pairwise checks within same exam, college, and date
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      if (a.exam_id !== b.exam_id || a.college_id !== b.college_id || a.date !== b.date) continue;
      const overlaps =
        a.shift_id === b.shift_id || timeRangesOverlap(a.start_time, a.end_time, b.start_time, b.end_time);
      if (!overlaps) continue;

      // Class double-booking
      if (a.class_id === b.class_id) {
        conflicts.push({
          conflict_id: `CLASS_OVERLAP::${a.entry_id}::${b.entry_id}`,
          type: 'CLASS_OVERLAP',
          severity: 'ERROR',
          date: a.date,
          entry_ids: [a.entry_id, b.entry_id],
          title: `Class clash: ${getClassLabel(a.class_id)}`,
          detail: `${getSubjectLabel(a.subject_id)} and ${getSubjectLabel(b.subject_id)} overlap on ${formatDateDisplay(a.date)} (${formatTime12h(a.start_time)}–${formatTime12h(a.end_time)}).`,
        });
      }

      // Shared hall overlap
      const sharedHalls = a.hall_ids.filter((hid) => b.hall_ids.includes(hid));
      if (sharedHalls.length > 0) {
        const names = sharedHalls.map((hid) => hallById.get(hid)?.hall_name || hid).join(', ');
        const combinedStudents = a.expected_students + b.expected_students;
        const sharedCap = sharedHalls.reduce((acc, hid) => acc + (hallById.get(hid)?.capacity || 0), 0);
        const isOverCap = sharedCap > 0 && combinedStudents > sharedCap && sharedHalls.length === a.hall_ids.length && sharedHalls.length === b.hall_ids.length;
        conflicts.push({
          conflict_id: `HALL_OVERLAP::${a.entry_id}::${b.entry_id}`,
          type: isOverCap ? 'HALL_CAPACITY' : 'HALL_OVERLAP',
          severity: isOverCap ? 'ERROR' : 'WARNING',
          date: a.date,
          entry_ids: [a.entry_id, b.entry_id],
          title: isOverCap ? `Shared hall over capacity: ${names}` : `Shared hall allocation: ${names}`,
          detail: `${getClassLabel(a.class_id)} (${getSubjectLabel(a.subject_id)}, ${a.expected_students}) and ${getClassLabel(b.class_id)} (${getSubjectLabel(b.subject_id)}, ${b.expected_students}) share ${names} on ${formatDateDisplay(a.date)}.`,
        });
      }
    }
  }

  return conflicts.sort((x, y) => {
    if (x.severity !== y.severity) return x.severity === 'ERROR' ? -1 : 1;
    return x.date.localeCompare(y.date);
  });
}

export async function exportDatesheetPdf(params: {
  examTitle: string;
  examCode: string;
  academicSession: string;
  collegeName: string;
  collegeCode?: string;
  entries: ExamDatesheetEntry[];
  shifts: ExamShiftRecord[];
  halls: ExamHallRecord[];
  getClassLabel: (classId: string) => string;
  getSubjectLabel: (subjectId: string) => string;
}): Promise<{ fileName: string; blobUrl: string }> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const autoTable = autoTableMod.default || autoTableMod;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header
  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 68, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('HIGHER EDUCATION DEPARTMENT · SARGODHA DIVISION', pageWidth / 2, 26, { align: 'center' });
  doc.setFontSize(11);
  doc.setFont('helvetica', 'normal');
  doc.text('OFFICIAL EXAMINATION DATESHEET & HALL ALLOCATION SCHEDULE', pageWidth / 2, 44, { align: 'center' });
  doc.setFontSize(9);
  doc.text(
    `${params.collegeName}${params.collegeCode ? ` (${params.collegeCode})` : ''}  |  ${params.examTitle} (${params.examCode})  |  Session ${params.academicSession}`,
    pageWidth / 2,
    59,
    { align: 'center' }
  );

  const shiftById = new Map(params.shifts.map((s) => [s.shift_id, s]));
  const hallById = new Map(params.halls.map((h) => [h.hall_id, h]));

  const sorted = [...params.entries].sort((a, b) => {
    const dc = a.date.localeCompare(b.date);
    if (dc !== 0) return dc;
    const tc = a.start_time.localeCompare(b.start_time);
    if (tc !== 0) return tc;
    if (a.year_level !== b.year_level) return a.year_level - b.year_level;
    return params.getClassLabel(a.class_id).localeCompare(params.getClassLabel(b.class_id));
  });

  const rows = sorted.map((e, idx) => {
    const shift = shiftById.get(e.shift_id);
    const hallNames = e.hall_ids.length > 0
      ? e.hall_ids.map((id) => {
          const h = hallById.get(id);
          return h ? `${h.hall_name} (${h.capacity})` : id;
        }).join(', ')
      : 'Unassigned';
    return [
      String(idx + 1),
      `${formatDateDisplay(e.date)}\n${formatDayOfWeek(e.date)}`,
      `${shift?.name || 'Shift'}\n${formatTime12h(e.start_time)} – ${formatTime12h(e.end_time)}\n(Rep: ${formatTime12h(e.reporting_time)})`,
      `Part-${e.year_level === 2 ? 'II' : 'I'}\n${params.getClassLabel(e.class_id)}`,
      params.getSubjectLabel(e.subject_id),
      String(e.expected_students || '—'),
      hallNames,
      e.instructions || '—',
    ];
  });

  autoTable(doc, {
    startY: 84,
    head: [['#', 'Date / Day', 'Shift & Timing', 'Year / Class', 'Subject / Paper', 'Students', 'Allocated Hall(s)', 'Instructions']],
    body: rows.length > 0 ? rows : [['—', 'No papers scheduled yet', '—', '—', '—', '—', '—', '—']],
    theme: 'grid',
    headStyles: { fillColor: [15, 41, 74], textColor: 255, fontSize: 8.5, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59], valign: 'middle' },
    columnStyles: {
      0: { cellWidth: 26, halign: 'center' },
      1: { cellWidth: 76 },
      2: { cellWidth: 112 },
      3: { cellWidth: 105 },
      4: { cellWidth: 145 },
      5: { cellWidth: 52, halign: 'center' },
      6: { cellWidth: 145 },
      7: { cellWidth: 'auto' },
    },
    margin: { left: 28, right: 28 },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 120) + 46;
  const sigY = finalY > doc.internal.pageSize.getHeight() - 50 ? doc.internal.pageSize.getHeight() - 36 : finalY;
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Generated on: ${new Date().toLocaleDateString('en-GB')}`, 28, sigY);
  doc.text('Controller of Examinations', pageWidth / 2, sigY, { align: 'center' });
  doc.text('Principal / Head of Institution', pageWidth - 28, sigY, { align: 'right' });

  const safeCode = params.examCode.replace(/[^A-Za-z0-9_-]/g, '_');
  const fileName = `Datesheet_${safeCode}.pdf`;
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return { fileName, blobUrl };
}

export async function exportDatesheetExcel(params: {
  examTitle: string;
  examCode: string;
  collegeName: string;
  entries: ExamDatesheetEntry[];
  shifts: ExamShiftRecord[];
  halls: ExamHallRecord[];
  getClassLabel: (classId: string) => string;
  getSubjectLabel: (subjectId: string) => string;
}): Promise<string> {
  const XLSX = await import('xlsx');
  const shiftById = new Map(params.shifts.map((s) => [s.shift_id, s]));
  const hallById = new Map(params.halls.map((h) => [h.hall_id, h]));

  const sorted = [...params.entries].sort((a, b) => {
    const dc = a.date.localeCompare(b.date);
    if (dc !== 0) return dc;
    return a.start_time.localeCompare(b.start_time);
  });

  const scheduleRows = sorted.map((e, i) => ({
    'Sr #': i + 1,
    Date: e.date,
    Day: formatDayOfWeek(e.date),
    Shift: shiftById.get(e.shift_id)?.name || e.shift_id,
    'Reporting Time': e.reporting_time,
    'Start Time': e.start_time,
    'End Time': e.end_time,
    Year: e.year_level === 2 ? 'Part-II' : 'Part-I',
    Class: params.getClassLabel(e.class_id),
    Subject: params.getSubjectLabel(e.subject_id),
    'Expected Students': e.expected_students,
    'Allocated Halls': e.hall_ids.map((id) => hallById.get(id)?.hall_name || id).join(', '),
    Instructions: e.instructions,
  }));

  const shiftRows = params.shifts.map((s) => ({
    'Shift Code': s.code,
    'Shift Name': s.name,
    'Reporting Time': s.reporting_time,
    'Start Time': s.start_time,
    'End Time': s.end_time,
  }));

  const hallRows = params.halls.map((h) => ({
    'Hall Name': h.hall_name,
    Building: h.building,
    'Seating Capacity': h.capacity,
    Invigilators: h.invigilators_count,
    'Papers Scheduled': params.entries.filter((e) => e.hall_ids.includes(h.hall_id)).length,
    Notes: h.notes || '',
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scheduleRows.length ? scheduleRows : [{ Note: 'No scheduled papers yet' }]), 'Datesheet Schedule');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shiftRows), 'Shifts & Timings');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hallRows.length ? hallRows : [{ Note: 'No halls configured yet' }]), 'Halls & Allocations');

  const safeCode = params.examCode.replace(/[^A-Za-z0-9_-]/g, '_');
  const fileName = `Datesheet_${safeCode}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return fileName;
}
