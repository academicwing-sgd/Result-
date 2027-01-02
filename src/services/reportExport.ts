import type { jsPDF as JsPdfType } from 'jspdf';
import type {
  AnalyticsStudentResultRow,
  CollegeBrandingAssets,
  CollegeConsolidationReport,
  ComprehensiveAnalyticsReport,
  DistrictAnalyticsReport,
  FormResponsesListResponse,
  StudentRecord,
  SubjectRecord,
} from '../types/domain';

function isStaleChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /dynamically imported module|Loading chunk|Importing a module script failed|Failed to fetch/i.test(
    msg
  );
}

async function importWithChunkRecovery<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (err) {
    if (isStaleChunkError(err) && typeof window !== 'undefined') {
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          await reg?.update();
        }
        const key = 'hed_sargodha_chunk_reload_at';
        const last = Number(window.sessionStorage.getItem(key) || '0');
        if (Date.now() - last >= 15_000) {
          window.sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          throw new Error('A newer portal version was deployed. Refreshing page to load PDF support...');
        }
      } catch (innerErr) {
        if (innerErr instanceof Error && innerErr.message.includes('Refreshing page')) {
          throw innerErr;
        }
      }
      throw new Error(
        'PDF module could not be loaded because the portal was updated. Please refresh your browser (Ctrl+R / reload) and try again.'
      );
    }
    throw err;
  }
}

let xlsxPromise: Promise<typeof import('xlsx')> | null = null;
export function loadXlsx(): Promise<typeof import('xlsx')> {
  if (!xlsxPromise) {
    xlsxPromise = importWithChunkRecovery(() => import('xlsx')).catch((err) => {
      xlsxPromise = null;
      throw err;
    });
  }
  return xlsxPromise;
}

let pdfDepsPromise: Promise<{
  jsPDF: typeof import('jspdf').jsPDF;
  autoTable: typeof import('jspdf-autotable').default;
}> | null = null;
export function loadPdfDeps() {
  if (!pdfDepsPromise) {
    pdfDepsPromise = importWithChunkRecovery(() =>
      Promise.all([import('jspdf'), import('jspdf-autotable')])
    )
      .then(([jspdfMod, autoTableMod]) => {
        const autoTableFn =
          typeof autoTableMod.default === 'function'
            ? autoTableMod.default
            : (autoTableMod as unknown as { autoTable?: typeof autoTableMod.default }).autoTable;
        if (typeof jspdfMod.jsPDF !== 'function' || typeof autoTableFn !== 'function') {
          throw new Error('PDF library failed to initialize.');
        }
        return {
          jsPDF: jspdfMod.jsPDF,
          autoTable: autoTableFn,
        };
      })
      .catch((err) => {
        pdfDepsPromise = null;
        throw err;
      });
  }
  return pdfDepsPromise;
}

export function preloadPdfDeps(): Promise<void> {
  return Promise.all([loadPdfDeps(), loadQrModule()])
    .then(() => undefined)
    .catch(() => undefined);
}

export interface GeneratedPdfDownload {
  filename: string;
  url: string;
}

function savePdfDocument(doc: JsPdfType, filename: string): GeneratedPdfDownload {
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    doc.save(filename);
  }
  // Keep blob URL valid for 3 minutes so fallback manual click works inside mobile WebViews/iframes
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 180_000);
  return { filename, url };
}

export interface ParsedSpreadsheetSheet {
  name: string;
  rows: Record<string, unknown>[];
  headerMatchScore: number;
}

export interface ParsedSpreadsheetWorkbook {
  sheetNames: string[];
  sheets: ParsedSpreadsheetSheet[];
  defaultSheetName: string;
}

const KNOWN_IMPORT_HEADER_TOKENS = new Set([
  'rollno',
  'rollnumber',
  'roll',
  'registrationno',
  'regno',
  'boardregno',
  'regnumber',
  'studentname',
  'name',
  'fullname',
  'fathername',
  'guardianname',
  'father',
  'classcode',
  'classname',
  'class',
  'classid',
  'sectionname',
  'section',
  'group',
  'enrolledsubjects',
  'enrolledsubject',
  'optionalsubjects',
  'optionalsubject',
  'electivesubjects',
  'electivesubject',
  'electives',
  'elective',
  'optional',
  'subjects',
  'subject',
  'subjectcodes',
  'subjectcode',
  'subjectname',
  'admissionyear',
  'part',
  'year',
  'session',
  'username',
  'userid',
  'teachername',
  'facultyname',
  'subject',
  'department',
  'dept',
  'password',
  'pass',
  'pwd',
  'employeecode',
  'designation',
  'email',
  'phone',
  'mobile',
  'marks',
  'obtainedmarks',
  'status',
  'attendance',
]);

function normalizeCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/^\uFEFF/, '')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function normalizeHeaderToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseSheetToRecords(
  XLSX: typeof import('xlsx'),
  sheet: import('xlsx').WorkSheet
): { rows: Record<string, unknown>[]; headerMatchScore: number } {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
    blankrows: false,
  });
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return { rows: [], headerMatchScore: 0 };
  }

  // Strip completely empty rows (WPS Office often persists empty bordered rows).
  const nonEmptyRows: string[][] = [];
  for (const rawRow of matrix) {
    if (!Array.isArray(rawRow)) continue;
    const cleaned = rawRow.map(normalizeCellText);
    if (cleaned.some((cell) => cell.length > 0)) {
      nonEmptyRows.push(cleaned);
    }
  }
  if (nonEmptyRows.length === 0) {
    return { rows: [], headerMatchScore: 0 };
  }

  // Detect the real header row within the top 15 non-empty rows (handles optional title banners).
  const scanLimit = Math.min(15, nonEmptyRows.length);
  let headerIdx = 0;
  let bestScore = -1;
  let bestKnownHits = 0;

  for (let i = 0; i < scanLimit; i++) {
    const row = nonEmptyRows[i];
    let filledCount = 0;
    let knownHits = 0;
    const seen = new Set<string>();
    for (const cell of row) {
      if (!cell) continue;
      filledCount += 1;
      const tok = normalizeHeaderToken(cell);
      if (tok && !seen.has(tok) && KNOWN_IMPORT_HEADER_TOKENS.has(tok)) {
        knownHits += 1;
        seen.add(tok);
      }
    }
    const score = knownHits * 10 + (filledCount >= 3 ? filledCount : 0);
    if (score > bestScore) {
      bestScore = score;
      bestKnownHits = knownHits;
      headerIdx = i;
    }
  }

  const rawHeaders = nonEmptyRows[headerIdx];
  const maxCols = Math.max(
    rawHeaders.length,
    ...nonEmptyRows.slice(headerIdx + 1).map((r) => r.length)
  );
  const usedKeys = new Map<string, number>();
  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const base = rawHeaders[c] || `__EMPTY_${c + 1}`;
    const count = usedKeys.get(base) || 0;
    usedKeys.set(base, count + 1);
    headers.push(count === 0 ? base : `${base}_${count}`);
  }

  const records: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < nonEmptyRows.length; r++) {
    const row = nonEmptyRows[r];
    let hasValue = false;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const val = c < row.length ? row[c] : '';
      if (val !== '') hasValue = true;
      obj[headers[c]] = val;
    }
    if (hasValue) records.push(obj);
  }

  return { rows: records, headerMatchScore: bestKnownHits };
}

export async function parseSpreadsheetWorkbook(
  buffer: ArrayBuffer
): Promise<ParsedSpreadsheetWorkbook> {
  const XLSX = await loadXlsx();
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheets: ParsedSpreadsheetSheet[] = [];

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const parsed = parseSheetToRecords(XLSX, ws);
    sheets.push({
      name,
      rows: parsed.rows,
      headerMatchScore: parsed.headerMatchScore,
    });
  }

  const nonEmptySheets = sheets.filter((s) => s.rows.length > 0);
  const ranked = [...nonEmptySheets].sort((a, b) => {
    if (b.headerMatchScore !== a.headerMatchScore) return b.headerMatchScore - a.headerMatchScore;
    return b.rows.length - a.rows.length;
  });

  return {
    sheetNames: wb.SheetNames,
    sheets,
    defaultSheetName: ranked[0]?.name || wb.SheetNames[0] || '',
  };
}

export async function parseSpreadsheetBuffer(buffer: ArrayBuffer): Promise<Record<string, unknown>[]> {
  const workbook = await parseSpreadsheetWorkbook(buffer);
  const chosen =
    workbook.sheets.find((s) => s.name === workbook.defaultSheetName) || workbook.sheets[0];
  return chosen ? chosen.rows : [];
}

export async function exportDistrictReportExcel(report: DistrictAnalyticsReport): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    ['Higher Education Department Punjab — District Sargodha'],
    ['District Examination & Result Consolidated Report'],
    ['Examination', report.selected_exam_title || 'All Examinations'],
    ['Academic Session', report.active_academic_session],
    ['Generated At', new Date().toLocaleString('en-PK')],
    [],
    ['Metric', 'Value'],
    ['Active Colleges', report.summary.active_colleges],
    ['Total Registered Teachers', report.summary.total_teachers],
    ['Total Enrolled Students', report.summary.total_students],
    ['Active Examinations', report.summary.active_examinations],
    ['Approved Submissions', report.summary.approved_submissions],
    ['Pending Review Submissions', report.summary.pending_review_submissions],
    ['Returned Submissions', report.summary.returned_submissions],
    ['Not Yet Submitted', report.summary.not_submitted_colleges],
    ['Overall District Pass %', `${report.summary.district_pass_percentage}%`],
    [],
    ['Developed & Maintained by Focal Person District.SGD, Academic Wing HED.'],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'District_Overview');

  const collegeHeader = [
    'Rank',
    'College Code',
    'College Name',
    'Tehsil',
    'Category',
    'Teachers',
    'Students',
    'Submission Status',
    'Candidates',
    'Appeared',
    'Absent',
    'Passed',
    'Failed',
    'Pass %',
  ];
  const collegeData = report.college_rankings.map((c) => [
    c.rank || '-',
    c.college_code,
    c.college_name,
    c.tehsil,
    c.gender_type,
    c.teachers_count,
    c.students_count,
    c.submission_status,
    c.total_candidates,
    c.total_appeared,
    c.total_absent,
    c.total_passed,
    c.total_failed,
    c.pass_percentage,
  ]);
  const wsColleges = XLSX.utils.aoa_to_sheet([collegeHeader, ...collegeData]);
  XLSX.utils.book_append_sheet(wb, wsColleges, 'College_Rankings');

  const subjectHeader = [
    'Subject Code',
    'Subject Name',
    'Class',
    'Colleges Reported',
    'Registered',
    'Appeared',
    'Absent',
    'Passed',
    'Failed',
    'Pass %',
  ];
  const subjectData = report.subject_performance.map((s) => [
    s.subject_code,
    s.subject_name,
    s.class_name,
    s.colleges_reported,
    s.total_registered,
    s.appeared,
    s.absent,
    s.passed,
    s.failed,
    s.pass_percentage,
  ]);
  const wsSubjects = XLSX.utils.aoa_to_sheet([subjectHeader, ...subjectData]);
  XLSX.utils.book_append_sheet(wb, wsSubjects, 'Subject_Performance');

  const yearHeader = [
    'Class Level',
    'Colleges Reported',
    'Candidates',
    'Appeared',
    'Absent',
    'Passed',
    'Failed',
    'Pass %',
  ];
  const yearData = report.year_comparison.map((y) => [
    y.label,
    y.colleges_reported,
    y.total_candidates,
    y.total_appeared,
    y.total_absent,
    y.total_passed,
    y.total_failed,
    y.pass_percentage,
  ]);
  const wsYears = XLSX.utils.aoa_to_sheet([yearHeader, ...yearData]);
  XLSX.utils.book_append_sheet(wb, wsYears, 'Year_Comparison');

  const safeTitle = (report.selected_exam_title || 'District_Report').replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `HED_Sargodha_${safeTitle}.xlsx`);
}

export async function exportDistrictReportPdf(report: DistrictAnalyticsReport): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Official Navy Header
  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 64, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text('Higher Education Department Punjab — District Sargodha', 36, 26);
  doc.setFontSize(10);
  doc.text(
    `District Examination Report · ${report.selected_exam_title || 'All Examinations'} · Session ${report.active_academic_session}`,
    36,
    45
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.text(
    `Colleges: ${report.summary.active_colleges} | Teachers: ${report.summary.total_teachers} | Students: ${report.summary.total_students} | Approved: ${report.summary.approved_submissions} | Pending Review: ${report.summary.pending_review_submissions} | District Pass %: ${report.summary.district_pass_percentage}%`,
    36,
    84
  );

  autoTable(doc, {
    startY: 98,
    head: [
      ['Rank', 'Code', 'College Name', 'Tehsil', 'Status', 'Candidates', 'Appeared', 'Passed', 'Failed', 'Pass %'],
    ],
    body: report.college_rankings.map((c) => [
      c.rank > 0 ? String(c.rank) : '—',
      c.college_code,
      c.college_name,
      c.tehsil,
      c.submission_status,
      String(c.total_candidates),
      String(c.total_appeared),
      String(c.total_passed),
      String(c.total_failed),
      `${c.pass_percentage.toFixed(1)}%`,
    ]),
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: [15, 41, 74], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 36, right: 36, bottom: 48 },
  });

  if (report.year_comparison.length > 0) {
    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 220;
    autoTable(doc, {
      startY: finalY + 18,
      head: [['Class Level', 'Colleges Reported', 'Candidates', 'Appeared', 'Absent', 'Passed', 'Failed', 'Pass %']],
      body: report.year_comparison.map((y) => [
        y.label,
        String(y.colleges_reported),
        String(y.total_candidates),
        String(y.total_appeared),
        String(y.total_absent),
        String(y.total_passed),
        String(y.total_failed),
        `${y.pass_percentage.toFixed(1)}%`,
      ]),
      styles: { fontSize: 8, cellPadding: 5 },
      headStyles: { fillColor: [21, 128, 61], textColor: 255 },
      margin: { left: 36, right: 36, bottom: 48 },
    });
  }

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Developed & Maintained by Focal Person District.SGD, Academic Wing HED.', 36, pageHeight - 20);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 90, pageHeight - 20);
  }

  const safeTitle = (report.selected_exam_title || 'District_Report').replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`HED_Sargodha_${safeTitle}.pdf`);
}

export async function downloadStudentImportTemplateExcel(_sampleClassCode = 'Part-I'): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const rows = [
    ['Roll No.', 'Name', 'Father Name', 'Year', 'Section', 'Optional Subjects'],
    ['1001', 'Muhammad Bilal', 'Abdul Hameed', 'Part-I', 'A', 'Physics, Chemistry, Biology'],
    ['1002', 'Ayesha Siddiqua', 'Tariq Mahmood', 'Part-II', 'B', 'Mathematics, Computer Science, Physics'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 12 }, { wch: 24 }, { wch: 24 }, { wch: 12 }, { wch: 10 }, { wch: 38 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Students_Import');
  XLSX.writeFile(wb, 'HED_Sargodha_Student_Import_Template.xlsx');
}

export async function exportCollegeStudentsExcel(
  students: StudentRecord[],
  collegeName: string,
  subjects: SubjectRecord[]
): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const subjectCodeMap = new Map(subjects.map((s) => [s.subject_id, `${s.subject_code} (${s.subject_name})`]));
  const header = [
    'Roll No',
    'Registration No',
    'Student Name',
    'Father Name',
    'Class',
    'Year',
    'Section',
    'Enrolled Subjects',
    'Admission Year',
    'Status',
  ];
  const rows = students.map((s) => [
    s.roll_no,
    s.registration_no || '',
    s.student_name,
    s.father_name || '',
    s.class_name,
    s.year_level === 2 ? 'Second Year' : 'First Year',
    s.section_name || '',
    s.enrolled_subject_ids.map((id) => subjectCodeMap.get(id) || id).join(', '),
    s.admission_year || '',
    s.is_active ? 'Active' : 'Inactive',
  ]);
  const ws = XLSX.utils.aoa_to_sheet([
    ['Higher Education Department Punjab — District Sargodha'],
    [`Student Roster — ${collegeName}`],
    [`Exported At: ${new Date().toLocaleString('en-PK')}`],
    [],
    header,
    ...rows,
    [],
    ['Developed & Maintained by Focal Person District.SGD, Academic Wing HED.'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Students_Roster');
  const safeName = collegeName.replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `${safeName}_Students_Roster.xlsx`);
}

export async function exportCollegeConsolidationExcel(
  report: CollegeConsolidationReport,
  reportDate: string
): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const refNo = report.latest_submission?.college_submission_id || 'Draft Consolidation';
  const workflowStatus =
    report.workflow_status || report.latest_submission?.workflow_status || 'NOT_SUBMITTED';
  const summarySheet = XLSX.utils.aoa_to_sheet([
    ['Higher Education Department Punjab — District Sargodha'],
    ['Consolidated College Examination Result Report'],
    ['College', `${report.college.college_name} (${report.college.college_code})`],
    ['Tehsil / District', `${report.college.tehsil} / ${report.college.district}`],
    ['Examination', report.exam ? `${report.exam.exam_title} (${report.exam.exam_code})` : 'N/A'],
    ['Academic Session', report.exam?.academic_session || ''],
    ['Report Date', reportDate],
    ['Submission Reference No.', refNo],
    ['Workflow Status', workflowStatus],
    ['Note', 'Unique registered students are counted distinctly per class/year and never summed across subjects.'],
    [],
    [
      'Year Summary',
      'Approved Subjects',
      'Unique Registered Students',
      'Subject Enrollments',
      'Appeared',
      'Absent',
      'Passed',
      'Failed',
      'Pass %',
    ],
    ...report.year_summaries.map((y) => [
      y.label,
      y.approved_subjects_count,
      y.unique_registered_students ?? 0,
      y.total_candidates,
      y.total_appeared,
      y.total_absent,
      y.total_passed,
      y.total_failed,
      y.pass_percentage,
    ]),
    [
      'College Overall',
      report.overall.approved_subjects_count,
      report.overall.unique_registered_students ?? 0,
      report.overall.total_candidates,
      report.overall.total_appeared,
      report.overall.total_absent,
      report.overall.total_passed,
      report.overall.total_failed,
      report.overall.pass_percentage,
    ],
    [],
    ['Developed & Maintained by Focal Person District.SGD, Academic Wing HED.'],
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'College_Summary');

  const subHeader = [
    'Class',
    'Subject Code',
    'Subject Name',
    'Teacher',
    'Teacher Status',
    'Registered',
    'Appeared',
    'Absent',
    'Passed',
    'Failed',
    'Pass %',
  ];
  const mapRows = (rows: CollegeConsolidationReport['first_year_subjects']) =>
    rows.map((r) => [
      r.class_name,
      r.subject_code,
      r.subject_name,
      r.teacher_name,
      r.teacher_submission_status || 'CONTROLLER_APPROVED',
      r.total_registered,
      r.appeared,
      r.absent,
      r.passed,
      r.failed,
      r.pass_percentage,
    ]);

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([subHeader, ...mapRows(report.first_year_subjects)]),
    'First_Year_HSSC_I'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([subHeader, ...mapRows(report.second_year_subjects)]),
    'Second_Year_HSSC_II'
  );

  const safeCode = report.college.college_code.replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `${safeCode}_Consolidated_Result_${reportDate}.xlsx`);
}

export interface ConsolidationPartSummaryCounts {
  total: number;
  appeared: number;
  passed: number;
  failed: number;
  absent: number;
  struckOff: number;
  fined: number;
}

export interface CollegeConsolidationPdfOptions {
  part1?: Partial<ConsolidationPartSummaryCounts>;
  part2?: Partial<ConsolidationPartSummaryCounts>;
}

function resolvePartSummaryValues(
  report: CollegeConsolidationReport,
  yearLevel: 1 | 2,
  override?: Partial<ConsolidationPartSummaryCounts>
): [string, string, string, string, string, string, string] {
  const ys = report.year_summaries.find((y) => y.year_level === yearLevel);
  const subjects = yearLevel === 1 ? report.first_year_subjects : report.second_year_subjects;
  const fallbackTotal =
    ys?.unique_registered_students ??
    (yearLevel === 1
      ? report.overall.first_year_registered_students
      : report.overall.second_year_registered_students) ??
    ys?.total_candidates ??
    0;

  const hasOverrideCounts =
    override &&
    (override.total !== undefined ||
      override.appeared !== undefined ||
      override.passed !== undefined ||
      override.failed !== undefined ||
      override.absent !== undefined);

  const total = Number(override?.total ?? fallbackTotal ?? 0);
  const appeared = Number(override?.appeared ?? ys?.total_appeared ?? 0);
  const passed = Number(override?.passed ?? ys?.total_passed ?? 0);
  const failed = Number(override?.failed ?? ys?.total_failed ?? 0);
  const absent = Number(override?.absent ?? ys?.total_absent ?? 0);
  const struckOff = Number(override?.struckOff ?? 0);
  const fined = Number(override?.fined ?? 0);

  const hasAnyActivity =
    hasOverrideCounts
      ? total > 0 || appeared > 0 || passed > 0 || failed > 0 || absent > 0 || struckOff > 0 || fined > 0
      : (ys &&
          (ys.approved_subjects_count > 0 ||
            total > 0 ||
            appeared > 0 ||
            passed > 0 ||
            failed > 0 ||
            absent > 0)) ||
        subjects.length > 0 ||
        struckOff > 0 ||
        fined > 0;

  if (!hasAnyActivity) {
    return ['—', '—', '—', '—', '—', '—', '—'];
  }
  return [
    String(total),
    String(appeared),
    String(passed),
    String(failed),
    String(absent),
    String(struckOff),
    String(fined),
  ];
}

async function buildCollegeConsolidationPdfDoc(
  report: CollegeConsolidationReport,
  reportDate: string,
  options: CollegeConsolidationPdfOptions = {}
): Promise<JsPdfType> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const refNo = report.latest_submission?.college_submission_id || 'Pending District Submission';
  const wfStatus =
    report.workflow_status || report.latest_submission?.workflow_status || 'NOT_SUBMITTED';

  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 68, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text('Higher Education Department Punjab — District Sargodha', 36, 26);
  doc.setFontSize(10);
  doc.text(
    `${report.college.college_name} (${report.college.college_code}) · Tehsil ${report.college.tehsil} · Consolidated Exam Report`,
    36,
    46
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.text(
    `Exam: ${report.exam?.exam_title || 'N/A'} | Report Date: ${reportDate} | Reference: ${refNo} | Status: ${wfStatus}`,
    36,
    86
  );
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Part-I & Part-II Consolidated Result Summary (7-Column Submission Format) · Session ${report.exam?.academic_session || 'N/A'}`,
    36,
    99
  );

  const part1Cols = resolvePartSummaryValues(report, 1, options.part1);
  const part2Cols = resolvePartSummaryValues(report, 2, options.part2);
  const usableW = pageWidth - 72;
  const idxW = 24;
  const nameW = 158;
  const statColW = (usableW - idxW - nameW) / 14;

  autoTable(doc, {
    startY: 110,
    head: [
      [
        { content: '#', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [15, 41, 74], textColor: 255, fontSize: 7.5 } },
        { content: 'COLLEGE NAME', rowSpan: 2, styles: { halign: 'left', valign: 'middle', fillColor: [15, 41, 74], textColor: 255, fontSize: 7.5 } },
        { content: '1ST YEAR (PART-I)', colSpan: 7, styles: { halign: 'center', valign: 'middle', fillColor: [220, 224, 236], textColor: [15, 41, 74], fontSize: 7.8, fontStyle: 'bold' } },
        { content: '2ND YEAR (PART-II)', colSpan: 7, styles: { halign: 'center', valign: 'middle', fillColor: [237, 213, 219], textColor: [15, 41, 74], fontSize: 7.8, fontStyle: 'bold' } },
      ],
      [
        'TOTAL\nSTUDENTS',
        'NO. OF\nSTUDENTS\nAPPEARED',
        'NO. OF\nSTUDENTS\nPASSED',
        'NO. OF\nSTUDENTS\nFAILED',
        'NO. OF\nABSENT\nSTUDENTS',
        'NO. OF\nSTRUCK OFF\nSTUDENTS',
        'NO. OF\nSTUDENTS\nWHO HAVE\nBEEN FINED',
        'TOTAL\nSTUDENTS',
        'NO. OF\nSTUDENTS\nAPPEARED',
        'NO. OF\nSTUDENTS\nPASSED',
        'NO. OF\nSTUDENTS\nFAILED',
        'NO. OF\nABSENT\nSTUDENTS',
        'NO. OF\nSTRUCK OFF\nSTUDENTS',
        'NO. OF\nSTUDENTS\nWHO HAVE\nBEEN FINED',
      ],
    ],
    body: [[
      '1',
      `${report.college.college_name} (${report.college.college_code})`,
      ...part1Cols,
      ...part2Cols,
    ]],
    styles: {
      fontSize: 7.8,
      cellPadding: { top: 4.5, right: 3, bottom: 4.5, left: 3 },
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.5,
      valign: 'middle',
      halign: 'right',
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 5.9,
      halign: 'center',
      valign: 'middle',
      lineColor: [203, 213, 225],
      lineWidth: 0.5,
      cellPadding: { top: 3.5, right: 2, bottom: 3.5, left: 2 },
    },
    columnStyles: {
      0: { cellWidth: idxW, halign: 'center' },
      1: { cellWidth: nameW, halign: 'left', fontStyle: 'bold', fontSize: 7 },
      2: { cellWidth: statColW },
      3: { cellWidth: statColW },
      4: { cellWidth: statColW },
      5: { cellWidth: statColW },
      6: { cellWidth: statColW },
      7: { cellWidth: statColW },
      8: { cellWidth: statColW },
      9: { cellWidth: statColW },
      10: { cellWidth: statColW },
      11: { cellWidth: statColW },
      12: { cellWidth: statColW },
      13: { cellWidth: statColW },
      14: { cellWidth: statColW },
      15: { cellWidth: statColW },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body') {
        const raw = String(hookData.cell.raw ?? '').trim();
        if (raw === '—') {
          hookData.cell.styles.halign = 'center';
          hookData.cell.styles.textColor = [148, 163, 184];
          return;
        }
        // Passed columns (Part-I: index 4, Part-II: index 11)
        if (hookData.column.index === 4 || hookData.column.index === 11) {
          hookData.cell.styles.textColor = [21, 128, 61];
          hookData.cell.styles.fontStyle = 'bold';
        }
        // Failed columns (Part-I: index 5, Part-II: index 12)
        if (hookData.column.index === 5 || hookData.column.index === 12) {
          hookData.cell.styles.textColor = [217, 119, 6];
          hookData.cell.styles.fontStyle = 'bold';
        }
      }
    },
    theme: 'grid',
    margin: { left: 36, right: 36, bottom: 48 },
  });

  const renderSubjectSection = (
    title: string,
    rows: CollegeConsolidationReport['first_year_subjects'],
    color: [number, number, number]
  ) => {
    const startY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 180) + 20;
    doc.setFontSize(10);
    doc.setTextColor(15, 41, 74);
    doc.text(title, 36, startY);
    autoTable(doc, {
      startY: startY + 8,
      head: [
        [
          'Class',
          'Subject',
          'Teacher',
          'Status',
          'Registered',
          'Appeared',
          'Absent',
          'Passed',
          'Failed',
          'Pass %',
        ],
      ],
      body:
        rows.length > 0
          ? rows.map((r) => [
              r.class_name,
              `${r.subject_code} - ${r.subject_name}`,
              r.teacher_name,
              r.teacher_submission_status || 'CONTROLLER_APPROVED',
              String(r.total_registered),
              String(r.appeared),
              String(r.absent),
              String(r.passed),
              String(r.failed),
              `${r.pass_percentage.toFixed(1)}%`,
            ])
          : [['—', 'No approved subject results recorded yet', '—', '—', '0', '0', '0', '0', '0', '0.0%']],
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: color, textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 36, right: 36, bottom: 48 },
    });
  };

  renderSubjectSection('First Year (HSSC-I) Subject-Wise Results', report.first_year_subjects, [21, 128, 61]);
  renderSubjectSection('Second Year (HSSC-II) Subject-Wise Results', report.second_year_subjects, [15, 41, 74]);

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Developed & Maintained by Focal Person District.SGD, Academic Wing HED.', 36, pageHeight - 20);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 90, pageHeight - 20);
  }

  return doc;
}

export async function buildCollegeConsolidationPdfBlobUrl(
  report: CollegeConsolidationReport,
  reportDate: string,
  options?: CollegeConsolidationPdfOptions
): Promise<string> {
  const doc = await buildCollegeConsolidationPdfDoc(report, reportDate, options);
  const blob = doc.output('blob');
  return URL.createObjectURL(blob);
}

export async function exportCollegeConsolidationPdf(
  report: CollegeConsolidationReport,
  reportDate: string,
  options?: CollegeConsolidationPdfOptions
): Promise<void> {
  const doc = await buildCollegeConsolidationPdfDoc(report, reportDate, options);
  const safeCode = report.college.college_code.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${safeCode}_Consolidated_Result_${reportDate}.pdf`);
}

export async function exportFormResponsesExcel(
  data: FormResponsesListResponse,
  format: 'xlsx' | 'csv' = 'xlsx'
): Promise<void> {
  const { form, analytics, submissions } = data;
  const inputFields = form.fields.filter(
    (f) => f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING'
  );

  const header = [
    'Submission ID',
    'Status',
    'Version',
    'Respondent Name',
    'Username',
    'Role',
    'College',
    'Submitted At',
    ...inputFields.map((f) => f.label),
  ];

  const rows = submissions.map((s) => [
    s.form_submission_id,
    s.status,
    `v${s.form_version}`,
    s.submitted_by_name,
    s.submitted_by_username,
    s.submitted_by_role,
    s.college_name || form.owner_college_name || 'District',
    s.submitted_at ? s.submitted_at.slice(0, 19).replace('T', ' ') : 'Draft',
    ...inputFields.map((f) => s.answers[f.field_key]?.value_text || ''),
  ]);

  const safeTitle = form.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48);

  if (format === 'csv') {
    const csvLines = [header, ...rows].map((row) =>
      row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
    );
    const blob = new Blob([csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeTitle}_Responses.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return;
  }

  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const summarySheet = XLSX.utils.aoa_to_sheet([
    ['Higher Education Department Punjab — District Sargodha'],
    [`Dynamic Form Analytics Report: ${form.title}`],
    ['Form ID', form.form_id],
    ['Scope Level', form.scope_level],
    ['Status / Version', `${form.status} (v${form.version})`],
    ['Deadline', form.deadline_at || 'No deadline'],
    ['Generated At', new Date().toLocaleString('en-PK')],
    [],
    ['Total Assigned', analytics.total_assigned],
    ['Total Submitted', analytics.total_submitted],
    ['Total Drafts', analytics.total_drafts],
    ['Total Pending', analytics.total_pending],
    ['Completion Rate %', `${analytics.submission_percentage}%`],
    [],
    ['Developed & Maintained by Focal Person District.SGD, Academic Wing HED.'],
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Responses');

  if (analytics.college_stats.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['College Code', 'College Name', 'Tehsil', 'Status', 'Submitted Count', 'Draft Count', 'Last Submitted At'],
        ...analytics.college_stats.map((c) => [
          c.college_code,
          c.college_name,
          c.tehsil,
          c.status,
          c.submitted_count,
          c.draft_count,
          c.last_submitted_at || '—',
        ]),
      ]),
      'College_Stats'
    );
  }

  XLSX.writeFile(wb, `${safeTitle}_Responses.xlsx`);
}

export async function exportFormResponsesPdf(data: FormResponsesListResponse): Promise<void> {
  const { form, analytics, submissions } = data;
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 64, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text('Higher Education Department Punjab — District Sargodha', 36, 25);
  doc.setFontSize(10);
  doc.text(`Form Report: ${form.title} (${form.scope_level} · v${form.version} · ${form.status})`, 36, 44);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.text(
    `Assigned: ${analytics.total_assigned} | Submitted: ${analytics.total_submitted} | Pending: ${analytics.total_pending} | Completion: ${analytics.submission_percentage}%`,
    36,
    82
  );

  const previewFields = form.fields
    .filter((f) => f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING')
    .slice(0, 6);

  autoTable(doc, {
    startY: 96,
    head: [['Submission ID', 'Respondent', 'College', 'Status', 'Submitted At', ...previewFields.map((f) => f.label)]],
    body:
      submissions.length > 0
        ? submissions.map((s) => [
            s.form_submission_id,
            s.submitted_by_name,
            s.college_name || form.owner_college_name || 'District',
            `${s.status} (v${s.form_version})`,
            s.submitted_at ? s.submitted_at.slice(0, 16).replace('T', ' ') : 'Draft',
            ...previewFields.map((f) => String(s.answers[f.field_key]?.value_text || '—').slice(0, 40)),
          ])
        : [['—', 'No responses recorded', '—', '—', '—', ...previewFields.map(() => '—')]],
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [15, 41, 74], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 36, right: 36, bottom: 44 },
  });

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Developed & Maintained by Focal Person District.SGD, Academic Wing HED.', 36, pageHeight - 20);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 90, pageHeight - 20);
  }

  const safeTitle = form.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48);
  doc.save(`${safeTitle}_Responses.pdf`);
}

function downloadCsvRows(filename: string, header: string[], rows: Array<Array<string | number>>): void {
  const csvLines = [header, ...rows].map((row) =>
    row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
  );
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function resolveCollegeDisplay(report: ComprehensiveAnalyticsReport): string {
  if (report.viewer.college_name) return report.viewer.college_name;
  if (report.applied_filters.college_id) {
    const found = report.filter_options.colleges.find(
      (c) => c.college_id === report.applied_filters.college_id
    );
    if (found) return `${found.college_name} (${found.college_code})`;
  }
  return report.scope === 'DISTRICT' ? 'All District Sargodha Colleges' : 'College Scope';
}

export async function exportComprehensiveReportExcel(
  report: ComprehensiveAnalyticsReport,
  format: 'xlsx' | 'csv' = 'xlsx',
  customTitle?: string
): Promise<void> {
  const scopeDefaultTitle =
    report.scope === 'TEACHER'
      ? 'Teacher Subject Results & Marks Report'
      : report.scope === 'COLLEGE'
        ? 'College Controller Academic & Consolidation Report'
        : 'District Sargodha Examination & Analytics Report';
  const reportTitle = customTitle || scopeDefaultTitle;
  const examLabel = report.selected_exam
    ? `${report.selected_exam.exam_title} (${report.selected_exam.exam_code} · ${report.selected_exam.academic_session})`
    : 'All Examinations';
  const collegeDisplay = resolveCollegeDisplay(report);
  const safeBase = reportTitle.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48);

  if (format === 'csv') {
    if (report.scope === 'TEACHER' || (report.student_results.length > 0 && report.applied_filters.subject_id)) {
      const header = [
        'Roll No',
        'Student Name',
        'Father Name',
        'Class',
        'Subject',
        'Marks Obtained',
        'Max Marks',
        'Pass Marks',
        'Status',
        'Submission Status',
        'Remark',
      ];
      const rows = report.student_results.map((r) => [
        r.roll_no,
        r.student_name,
        r.father_name,
        r.class_name,
        `${r.subject_code ? `${r.subject_code} - ` : ''}${r.subject_name}`,
        r.is_absent ? 'ABSENT' : r.marks_obtained !== null && r.marks_obtained !== undefined ? `${r.marks_obtained}${Number(r.grace_marks || 0) > 0 ? '*' : ''}` : '',
        r.max_marks,
        r.pass_marks,
        r.computed_status,
        r.submission_status,
        r.teacher_remark,
      ]);
      downloadCsvRows(`${safeBase}_Student_Marks.csv`, header, rows);
      return;
    }

    if (report.scope === 'DISTRICT' && report.college_performance.length > 0) {
      const header = [
        'Rank',
        'College Code',
        'College Name',
        'Tehsil',
        'Unique Students',
        'Appeared',
        'Absent',
        'Passed',
        'Failed',
        'Pass %',
        'Approved Subjects',
        'Total Assigned',
        'District Status',
        'Submission Ref',
      ];
      const rows = report.college_performance.map((c) => [
        c.rank,
        c.college_code,
        c.college_name,
        c.tehsil,
        c.unique_registered_students,
        c.appeared,
        c.absent,
        c.passed,
        c.failed,
        c.pass_percentage,
        c.approved_subjects,
        c.total_assigned_subjects,
        c.district_status,
        c.submission_ref || '',
      ]);
      downloadCsvRows(`${safeBase}_College_Performance.csv`, header, rows);
      return;
    }

    const header = [
      'Examination',
      'College',
      'Class',
      'Year Level',
      'Subject',
      'Teacher',
      'Total Students',
      'Appeared',
      'Absent',
      'Passed',
      'Failed',
      'Pass %',
      'Avg Marks',
      'Status',
    ];
    const rows = report.subject_performance.map((s) => [
      s.exam_title,
      s.college_name,
      s.class_name,
      s.year_level === 2 ? 'Second Year' : 'First Year',
      s.subject_name,
      s.teacher_name,
      s.total_students,
      s.appeared,
      s.absent,
      s.passed,
      s.failed,
      s.pass_percentage,
      s.average_marks ?? '',
      s.workflow_status,
    ]);
    downloadCsvRows(`${safeBase}_Subject_Performance.csv`, header, rows);
    return;
  }

  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const generatedStr = new Date(report.generated_at || Date.now()).toLocaleString('en-PK');
  const summaryRows = [
    ['Higher Education Department Punjab · HED Academic Wing'],
    ['District Sargodha'],
    [reportTitle],
    [],
    ['Examination', examLabel],
    ['College / Scope', collegeDisplay],
    ['Generated By', `${report.viewer.full_name} (${report.viewer.role})`],
    ['Generated At', generatedStr],
    ['Tehsil Filter', report.applied_filters.tehsil || 'All Tehsils'],
    ['Status Filter', report.applied_filters.status || 'All Statuses'],
    [],
    ['Summary Metric', 'Value'],
    ['Unique Registered / Evaluated Students', report.kpis.unique_students],
    ['Total Subject Appearances', report.kpis.total_appeared],
    ['Total Absent', report.kpis.total_absent],
    ['Total Passed', report.kpis.total_passed],
    ['Total Failed', report.kpis.total_failed],
    ['Overall Pass Percentage', `${report.kpis.pass_percentage}%`],
    ['Total Submissions', report.kpis.total_submissions],
    ['Approved / Accepted', report.kpis.approved_or_accepted],
    ['Pending Actions / Forms', report.kpis.pending_count],
    ['Forms Completion Rate', `${report.kpis.forms_completion_percentage}%`],
    [],
    ['Developed & Maintained by Focal Person District.SGD, Academic Wing HED.'],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Summary');

  if (report.college_performance.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        [
          'Rank',
          'Code',
          'College Name',
          'Tehsil',
          'Unique Students',
          '1st Year',
          '2nd Year',
          'Appeared',
          'Absent',
          'Passed',
          'Failed',
          'Pass %',
          'Approved Subjects',
          'Assigned Subjects',
          'District Status',
          'Submission Ref',
        ],
        ...report.college_performance.map((c) => [
          c.rank,
          c.college_code,
          c.college_name,
          c.tehsil,
          c.unique_registered_students,
          c.first_year_students,
          c.second_year_students,
          c.appeared,
          c.absent,
          c.passed,
          c.failed,
          c.pass_percentage,
          c.approved_subjects,
          c.total_assigned_subjects,
          c.district_status,
          c.submission_ref || '',
        ]),
      ]),
      'College_Rankings'
    );
  }

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Year Level', 'Unique Students', 'Subject Sheets', 'Appeared', 'Absent', 'Passed', 'Failed', 'Pass %'],
      [
        report.year_comparison.first_year.label,
        report.year_comparison.first_year.unique_students,
        report.year_comparison.first_year.subject_entries,
        report.year_comparison.first_year.appeared,
        report.year_comparison.first_year.absent,
        report.year_comparison.first_year.passed,
        report.year_comparison.first_year.failed,
        report.year_comparison.first_year.pass_percentage,
      ],
      [
        report.year_comparison.second_year.label,
        report.year_comparison.second_year.unique_students,
        report.year_comparison.second_year.subject_entries,
        report.year_comparison.second_year.appeared,
        report.year_comparison.second_year.absent,
        report.year_comparison.second_year.passed,
        report.year_comparison.second_year.failed,
        report.year_comparison.second_year.pass_percentage,
      ],
    ]),
    'Year_Comparison'
  );

  if (report.subject_performance.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        [
          'Exam',
          'College',
          'Class',
          'Year',
          'Subject Code',
          'Subject',
          'Teacher',
          'Students',
          'Appeared',
          'Absent',
          'Passed',
          'Failed',
          'Pass %',
          'Avg Marks',
          'Highest',
          'Lowest',
          'Status',
        ],
        ...report.subject_performance.map((s) => [
          s.exam_title,
          s.college_name,
          s.class_name,
          s.year_level === 2 ? 'Second Year' : 'First Year',
          s.subject_code,
          s.subject_name,
          s.teacher_name,
          s.total_students,
          s.appeared,
          s.absent,
          s.passed,
          s.failed,
          s.pass_percentage,
          s.average_marks ?? '',
          s.highest_marks ?? '',
          s.lowest_marks ?? '',
          s.workflow_status,
        ]),
      ]),
      'Subject_Performance'
    );
  }

  if (report.teacher_progress.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        [
          'Teacher',
          'Designation',
          'College',
          'Exam',
          'Class',
          'Subject',
          'Status',
          'Version',
          'Students',
          'Appeared',
          'Passed',
          'Failed',
          'Pass %',
          'Submitted At',
          'Remarks',
        ],
        ...report.teacher_progress.map((t) => [
          t.teacher_name,
          t.designation,
          t.college_name,
          t.exam_title,
          t.class_name,
          t.subject_name,
          t.workflow_status,
          t.version_no,
          t.total_students,
          t.appeared,
          t.passed,
          t.failed,
          t.pass_percentage,
          t.submitted_at || '',
          t.remarks,
        ]),
      ]),
      'Teacher_Progress'
    );
  }

  if (report.student_results.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        [
          'Roll No',
          'Student Name',
          'Father Name',
          'College',
          'Class',
          'Subject',
          'Marks Obtained',
          'Max Marks',
          'Pass Marks',
          'Status',
          'Submission Status',
          'Teacher Remark',
        ],
        ...report.student_results.map((r) => [
          r.roll_no,
          r.student_name,
          r.father_name,
          r.college_name,
          r.class_name,
          r.subject_name,
          r.is_absent ? 'ABSENT' : r.marks_obtained !== null && r.marks_obtained !== undefined ? `${r.marks_obtained}${Number(r.grace_marks || 0) > 0 ? '*' : ''}` : '',
          r.max_marks,
          r.pass_marks,
          r.computed_status,
          r.submission_status,
          r.teacher_remark,
        ]),
      ]),
      'Student_Marks'
    );
  }

  if (report.exam_history.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        [
          'Exam Code',
          'Title',
          'Type',
          'Session',
          'Status',
          'Colleges Submitted',
          'Accepted',
          'Returned',
          'Appeared',
          'Passed',
          'Pass %',
        ],
        ...report.exam_history.map((e) => [
          e.exam_code,
          e.exam_title,
          e.exam_type,
          e.academic_session,
          e.status,
          e.colleges_submitted,
          e.colleges_accepted,
          e.colleges_returned,
          e.total_appeared,
          e.total_passed,
          e.pass_percentage,
        ]),
      ]),
      'Exam_History'
    );
  }

  if (report.form_reports.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Form Title', 'Scope', 'Status', 'Mandatory', 'Deadline', 'Assigned', 'Submitted', 'Drafts', 'Pending', 'Completion %'],
        ...report.form_reports.map((f) => [
          f.title,
          f.scope_level,
          f.status,
          f.is_mandatory ? 'Yes' : 'No',
          f.deadline_at || '—',
          f.total_assigned,
          f.total_submitted,
          f.total_drafts,
          f.total_pending,
          f.completion_percentage,
        ]),
      ]),
      'Dynamic_Forms'
    );
  }

  if (report.pending_items.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Type', 'Title', 'Context', 'Assigned To', 'College', 'Status', 'Deadline'],
        ...report.pending_items.map((p) => [
          p.item_type,
          p.title,
          p.context,
          p.assigned_to,
          p.college_name,
          p.status,
          p.deadline || '—',
        ]),
      ]),
      'Pending_Data'
    );
  }

  XLSX.writeFile(wb, `HED_Sargodha_${safeBase}.xlsx`);
}

export async function exportComprehensiveReportPdf(
  report: ComprehensiveAnalyticsReport,
  customTitle?: string
): Promise<void> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const reportTitle =
    customTitle ||
    (report.scope === 'TEACHER'
      ? 'Official Teacher Subject Result & Marks Report'
      : report.scope === 'COLLEGE'
        ? 'Official College Controller Academic & Consolidation Report'
        : 'Official District Sargodha Examination & Analytics Report');

  const examText = report.selected_exam
    ? `${report.selected_exam.exam_title} (${report.selected_exam.exam_code} · Session ${report.selected_exam.academic_session} · ${report.selected_exam.status})`
    : 'All Recorded Examinations';
  const collegeText = resolveCollegeDisplay(report);
  const generatedText = new Date(report.generated_at || Date.now()).toLocaleString('en-PK');

  // Official Government Navy Banner
  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 72, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 72, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text('Higher Education Department Punjab · HED Academic Wing', 36, 25);
  doc.setFontSize(11);
  doc.text(`District Sargodha — ${reportTitle}`, 36, 44);
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(`Generated: ${generatedText} · Prepared By: ${report.viewer.full_name} (${report.viewer.role})`, 36, 61);

  // Examination & College Metadata Grid
  autoTable(doc, {
    startY: 88,
    head: [['Report Metadata', 'Official Value', 'Active Scope & Filters', 'Applied Setting']],
    body: [
      ['Examination', examText, 'College / Scope', collegeText],
      [
        'District',
        'District Sargodha, Punjab',
        'Tehsil / Status',
        `${report.applied_filters.tehsil || 'All Tehsils'} · ${report.applied_filters.status || 'All Statuses'}`,
      ],
      [
        'Unique Students',
        String(report.kpis.unique_students),
        'Date Window',
        report.applied_filters.date_from || report.applied_filters.date_to
          ? `${report.applied_filters.date_from || '...'} to ${report.applied_filters.date_to || '...'}`
          : 'All Dates',
      ],
    ],
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 41, 74], fontStyle: 'bold' },
    margin: { left: 36, right: 36, bottom: 54 },
  });

  const getNextY = (fallback = 170) =>
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || fallback) + 16;

  // Executive KPI Summary Table
  autoTable(doc, {
    startY: getNextY(),
    head: [
      [
        'Unique Students',
        'Subject Appearances',
        'Passed',
        'Failed',
        'Absent',
        'Overall Pass %',
        'Submissions',
        'Approved / Accepted',
        'Pending Items',
        'Forms Completion',
      ],
    ],
    body: [
      [
        String(report.kpis.unique_students),
        String(report.kpis.total_appeared),
        String(report.kpis.total_passed),
        String(report.kpis.total_failed),
        String(report.kpis.total_absent),
        `${report.kpis.pass_percentage.toFixed(1)}%`,
        String(report.kpis.total_submissions),
        String(report.kpis.approved_or_accepted),
        String(report.kpis.pending_count),
        `${report.kpis.forms_completion_percentage.toFixed(1)}%`,
      ],
    ],
    styles: { fontSize: 8, cellPadding: 5, halign: 'center' },
    headStyles: { fillColor: [15, 41, 74], textColor: 255 },
    margin: { left: 36, right: 36, bottom: 54 },
  });

  // First Year vs Second Year Comparison
  if (report.year_comparison.first_year.subject_entries > 0 || report.year_comparison.second_year.subject_entries > 0) {
    autoTable(doc, {
      startY: getNextY(),
      head: [['Class Level', 'Unique Students', 'Subject Sheets', 'Appeared', 'Absent', 'Passed', 'Failed', 'Pass %']],
      body: [
        [
          report.year_comparison.first_year.label,
          String(report.year_comparison.first_year.unique_students),
          String(report.year_comparison.first_year.subject_entries),
          String(report.year_comparison.first_year.appeared),
          String(report.year_comparison.first_year.absent),
          String(report.year_comparison.first_year.passed),
          String(report.year_comparison.first_year.failed),
          `${report.year_comparison.first_year.pass_percentage.toFixed(1)}%`,
        ],
        [
          report.year_comparison.second_year.label,
          String(report.year_comparison.second_year.unique_students),
          String(report.year_comparison.second_year.subject_entries),
          String(report.year_comparison.second_year.appeared),
          String(report.year_comparison.second_year.absent),
          String(report.year_comparison.second_year.passed),
          String(report.year_comparison.second_year.failed),
          `${report.year_comparison.second_year.pass_percentage.toFixed(1)}%`,
        ],
      ],
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [21, 128, 61], textColor: 255 },
      margin: { left: 36, right: 36, bottom: 54 },
    });
  }

  // District College Rankings
  if (report.scope === 'DISTRICT' && report.college_performance.length > 0) {
    autoTable(doc, {
      startY: getNextY(),
      head: [['Rank', 'Code', 'College Name', 'Tehsil', 'Unique Students', 'Appeared', 'Passed', 'Failed', 'Pass %', 'Status']],
      body: report.college_performance.map((c) => [
        String(c.rank),
        c.college_code,
        c.college_name,
        c.tehsil,
        String(c.unique_registered_students),
        String(c.appeared),
        String(c.passed),
        String(c.failed),
        `${c.pass_percentage.toFixed(1)}%`,
        c.district_status,
      ]),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [15, 41, 74], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 36, right: 36, bottom: 54 },
    });
  }

  // Subject Performance Table
  if (report.subject_performance.length > 0) {
    autoTable(doc, {
      startY: getNextY(),
      head: [['Class', 'Subject', 'Teacher', 'College', 'Appeared', 'Absent', 'Passed', 'Failed', 'Avg Marks', 'Pass %', 'Status']],
      body: report.subject_performance.map((s) => [
        s.class_name,
        `${s.subject_code ? `${s.subject_code} ` : ''}${s.subject_name}`,
        s.teacher_name,
        s.college_name,
        String(s.appeared),
        String(s.absent),
        String(s.passed),
        String(s.failed),
        s.average_marks !== null ? String(s.average_marks) : '—',
        `${s.pass_percentage.toFixed(1)}%`,
        s.workflow_status,
      ]),
      styles: { fontSize: 7.5, cellPadding: 4 },
      headStyles: { fillColor: [15, 41, 74], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 36, right: 36, bottom: 54 },
    });
  }

  // Teacher Progress Table (Controller & District)
  if (report.scope !== 'TEACHER' && report.teacher_progress.length > 0) {
    autoTable(doc, {
      startY: getNextY(),
      head: [['Teacher', 'Class', 'Subject', 'Exam', 'Status', 'Version', 'Appeared', 'Passed', 'Pass %', 'Submitted At']],
      body: report.teacher_progress.slice(0, 60).map((t) => [
        t.teacher_name,
        t.class_name,
        t.subject_name,
        t.exam_title,
        t.workflow_status,
        t.version_no > 0 ? `v${t.version_no}` : '—',
        String(t.appeared),
        String(t.passed),
        `${t.pass_percentage.toFixed(1)}%`,
        t.submitted_at ? t.submitted_at.slice(0, 10) : 'Pending',
      ]),
      styles: { fontSize: 7.5, cellPadding: 4 },
      headStyles: { fillColor: [30, 58, 138], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 36, right: 36, bottom: 54 },
    });
  }

  // Individual Student Marks (Teacher always; Controller when records <= 150 or subject filtered)
  if (
    report.student_results.length > 0 &&
    (report.scope === 'TEACHER' || report.applied_filters.subject_id || report.student_results.length <= 120)
  ) {
    autoTable(doc, {
      startY: getNextY(),
      head: [['Roll No', 'Student Name', 'Father Name', 'Class', 'Subject', 'Marks', 'Max', 'Pass', 'Result', 'Remark']],
      body: report.student_results.slice(0, 250).map((r) => [
        r.roll_no,
        r.student_name,
        r.father_name || '—',
        r.class_name,
        r.subject_name,
        r.is_absent ? 'ABSENT' : r.marks_obtained !== null && r.marks_obtained !== undefined ? `${r.marks_obtained}${Number(r.grace_marks || 0) > 0 ? '*' : ''}` : '—',
        String(r.max_marks),
        String(r.pass_marks),
        r.computed_status,
        r.teacher_remark || '—',
      ]),
      styles: { fontSize: 7.5, cellPadding: 3.5 },
      headStyles: { fillColor: [21, 128, 61], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 36, right: 36, bottom: 54 },
    });
  }

  // Dynamic Forms Summary (Controller & District)
  if (report.scope !== 'TEACHER' && report.form_reports.length > 0) {
    autoTable(doc, {
      startY: getNextY(),
      head: [['Dynamic Form Title', 'Scope', 'Status', 'Mandatory', 'Assigned', 'Submitted', 'Pending', 'Completion %']],
      body: report.form_reports.map((f) => [
        f.title,
        f.scope_level,
        f.status,
        f.is_mandatory ? 'Mandatory' : 'Optional',
        String(f.total_assigned),
        String(f.total_submitted),
        String(f.total_pending),
        `${f.completion_percentage.toFixed(1)}%`,
      ]),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [15, 41, 74], textColor: 255 },
      margin: { left: 36, right: 36, bottom: 54 },
    });
  }

  // Official Verification & Signatures Block
  let sigY = getNextY(pageHeight - 160);
  if (sigY + 95 > pageHeight - 36) {
    doc.addPage();
    sigY = 54;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(36, sigY, pageWidth - 72, 82, 4, 4, 'FD');

  doc.setTextColor(15, 41, 74);
  doc.setFontSize(9);
  doc.text('OFFICIAL VERIFICATION & SIGNATURES', 48, sigY + 18);

  const colW = (pageWidth - 96) / 3;
  const sigLabels =
    report.scope === 'TEACHER'
      ? ['Subject Teacher Signature & Date', 'Controller of Examinations Verification', 'Principal Countersignature & Stamp']
      : report.scope === 'COLLEGE'
        ? ['Prepared By (Data / Exam Clerk)', 'College Controller of Examinations', 'Principal Signature & Official Stamp']
        : ['Prepared By (District MIS Cell)', 'District Focal Person Verification', 'Director Colleges / Competent Authority'];

  sigLabels.forEach((lbl, idx) => {
    const x = 48 + idx * colW;
    doc.setDrawColor(100, 116, 139);
    doc.line(x, sigY + 56, x + colW - 24, sigY + 56);
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(lbl, x, sigY + 70);
  });

  // Page numbers & attribution footer on every page
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Developed & Maintained by Focal Person District.SGD, Academic Wing HED.', 36, pageHeight - 18);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 92, pageHeight - 18);
  }

  const safeBase = reportTitle.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48);
  doc.save(`HED_Sargodha_${safeBase}.pdf`);
}

export interface StudentDmcCard {
  key: string;
  exam_id: string;
  exam_title: string;
  college_id: string;
  college_name: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  student_id: string;
  roll_no: string;
  registration_no?: string;
  academic_session?: string;
  verified_label?: string;
  student_name: string;
  father_name: string;
  subjects: AnalyticsStudentResultRow[];
  total_max_marks: number;
  total_obtained_marks: number;
  percentage: number;
  grade: string;
  passed_count: number;
  failed_count: number;
  absent_count: number;
  overall_status: 'PASS' | 'FAIL' | 'COMPARTMENT' | 'ABSENT';
}

export function getDmcResultLabel(
  card: Pick<StudentDmcCard, 'overall_status' | 'failed_count'>
): string {
  if (card.overall_status === 'ABSENT') return 'ABSENT';
  if (card.overall_status === 'PASS') return 'PASS';
  if (Number(card.failed_count || 0) > 2) return 'FAILED';
  return card.overall_status;
}

function computeDmcGrade(pct: number, overallStatus: StudentDmcCard['overall_status']): string {
  if (overallStatus !== 'PASS') return 'F';
  if (pct >= 80) return 'A+';
  if (pct >= 70) return 'A';
  if (pct >= 60) return 'B';
  if (pct >= 50) return 'C';
  if (pct >= 40) return 'D';
  if (pct >= 33) return 'E';
  return 'F';
}

export function computeSubjectGrade(pct: number, status: AnalyticsStudentResultRow['computed_status']): string {
  if (status === 'ABSENT') return 'ABS';
  if (status !== 'PASS') return 'F';
  if (pct >= 80) return 'A+';
  if (pct >= 70) return 'A';
  if (pct >= 60) return 'B';
  if (pct >= 50) return 'C';
  if (pct >= 40) return 'D';
  if (pct >= 33) return 'E';
  return 'F';
}

export function computeDivisionLabel(pct: number, overallStatus: StudentDmcCard['overall_status']): string {
  if (overallStatus !== 'PASS') return '—';
  if (pct >= 60) return '1st Div';
  if (pct >= 45) return '2nd Div';
  if (pct >= 33) return '3rd Div';
  return '—';
}

function integerToEnglishWords(n: number): string {
  const num = Math.floor(Math.abs(n));
  if (!Number.isFinite(num) || num === 0) return 'Zero';
  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const belowHundred = (v: number): string => {
    if (v < 20) return ones[v];
    const t = Math.floor(v / 10);
    const o = v % 10;
    return o ? `${tens[t]}-${ones[o]}` : tens[t];
  };

  const belowThousand = (v: number): string => {
    if (v < 100) return belowHundred(v);
    const h = Math.floor(v / 100);
    const r = v % 100;
    return r ? `${ones[h]} Hundred ${belowHundred(r)}` : `${ones[h]} Hundred`;
  };

  if (num < 1000) return belowThousand(num);
  if (num < 1_000_000) {
    const th = Math.floor(num / 1000);
    const r = num % 1000;
    return r ? `${belowThousand(th)} Thousand ${belowThousand(r)}` : `${belowThousand(th)} Thousand`;
  }
  return String(num);
}

export function marksToWords(value: number): string {
  if (!Number.isFinite(value) || value < 0) return 'Zero Only';
  const rounded = Number(value.toFixed(2));
  const whole = Math.floor(rounded);
  const decimalPart = Math.round((rounded - whole) * 100);
  if (decimalPart === 0) {
    return `${integerToEnglishWords(whole)} Only`;
  }
  const decimalDigits = String(decimalPart)
    .replace(/0+$/, '')
    .split('')
    .map((d) => integerToEnglishWords(Number(d)))
    .join(' ');
  return `${integerToEnglishWords(whole)} Point ${decimalDigits} Only`;
}

export function buildDmcReferenceCode(card: StudentDmcCard): string {
  const seed = `${card.exam_id}|${card.college_id}|${card.student_id}|${card.roll_no}|${card.total_obtained_marks}/${card.total_max_marks}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const code = (hash >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(-6);
  const rollClean = card.roll_no.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8) || 'STD';
  return `SGD-${card.year_level === 2 ? 'II' : 'I'}-${rollClean}-${code}`;
}

export function drawInstitutionalCrest(doc: JsPdfType, cx: number, cy: number, radius: number): void {
  // Subtle outer gold starburst ticks
  doc.setDrawColor(212, 175, 55);
  doc.setLineWidth(0.7);
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12;
    const r1 = radius + 0.5;
    const r2 = i % 2 === 0 ? radius + 3.2 : radius + 1.9;
    doc.line(
      cx + Math.cos(angle) * r1,
      cy + Math.sin(angle) * r1,
      cx + Math.cos(angle) * r2,
      cy + Math.sin(angle) * r2
    );
  }

  // Outer white halo
  doc.setFillColor(255, 255, 255);
  doc.circle(cx, cy, radius, 'F');

  // Gold bezel ring
  doc.setDrawColor(197, 155, 39);
  doc.setLineWidth(1.8);
  doc.circle(cx, cy, radius - 1.2, 'S');

  // Emerald inner ring fill
  doc.setFillColor(21, 128, 61);
  doc.circle(cx, cy, radius - 3.6, 'F');

  // Deep navy inner medallion
  doc.setFillColor(15, 41, 74);
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.7);
  doc.circle(cx, cy, radius - 7.2, 'FD');

  // Inner monogram
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9.5);
  doc.text('HED', cx, cy - 0.5, { align: 'center' });

  // Gold accent bar inside medallion
  doc.setDrawColor(212, 175, 55);
  doc.setLineWidth(0.8);
  doc.line(cx - 8, cy + 2.3, cx + 8, cy + 2.3);

  doc.setFontSize(5.8);
  doc.setTextColor(253, 230, 138);
  doc.text('SARGODHA', cx, cy + 7.8, { align: 'center' });

  // Top & bottom tiny gold dots in emerald ring
  doc.setFillColor(253, 224, 71);
  doc.circle(cx, cy - radius + 5.3, 1.1, 'F');
  doc.circle(cx, cy + radius - 5.3, 1.1, 'F');
}

export function drawCornerBrackets(
  doc: JsPdfType,
  x: number,
  y: number,
  w: number,
  h: number,
  size: number
): void {
  doc.setDrawColor(180, 138, 44);
  doc.setLineWidth(1.1);
  // Top-left
  doc.line(x, y + size, x, y);
  doc.line(x, y, x + size, y);
  // Top-right
  doc.line(x + w - size, y, x + w, y);
  doc.line(x + w, y, x + w, y + size);
  // Bottom-left
  doc.line(x, y + h - size, x, y + h);
  doc.line(x, y + h, x + size, y + h);
  // Bottom-right
  doc.line(x + w - size, y + h, x + w, y + h);
  doc.line(x + w, y + h, x + w, y + h - size);
}

let qrModulePromise: Promise<typeof import('qrcode') | null> | null = null;
export function loadQrModule(): Promise<typeof import('qrcode') | null> {
  if (!qrModulePromise) {
    qrModulePromise = importWithChunkRecovery(() => import('qrcode')).catch(() => {
      qrModulePromise = null;
      return null;
    });
  }
  return qrModulePromise;
}

export function groupStudentDmcCards(rows: AnalyticsStudentResultRow[]): StudentDmcCard[] {
  const map = new Map<string, AnalyticsStudentResultRow[]>();
  for (const row of rows) {
    const key = `${row.exam_id}::${row.college_id}::${row.class_id}::${row.student_id || row.roll_no}`;
    const existing = map.get(key);
    if (existing) {
      existing.push(row);
    } else {
      map.set(key, [row]);
    }
  }

  const cards: StudentDmcCard[] = [];
  for (const [key, list] of map.entries()) {
    const first = list[0];
    const sortedSubjects = [...list].sort((a, b) =>
      `${a.subject_code} ${a.subject_name}`.localeCompare(`${b.subject_code} ${b.subject_name}`)
    );

    let totalMax = 0;
    let totalObtained = 0;
    let passed = 0;
    let failed = 0;
    let absent = 0;

    for (const s of sortedSubjects) {
      totalMax += Number(s.max_marks || 0);
      if (s.is_absent || s.computed_status === 'ABSENT') {
        absent += 1;
      } else {
        totalObtained += Number(s.marks_obtained ?? 0);
        if (s.computed_status === 'PASS') passed += 1;
        else failed += 1;
      }
    }

    const percentage = totalMax > 0 ? Number(((totalObtained / totalMax) * 100).toFixed(2)) : 0;
    const overallStatus: StudentDmcCard['overall_status'] =
      failed === 0 && absent === 0 && sortedSubjects.length > 0
        ? 'PASS'
        : passed === 0 && failed === 0 && absent > 0
          ? 'ABSENT'
          : passed > 0 && (failed > 0 || absent > 0)
            ? 'COMPARTMENT'
            : 'FAIL';

    cards.push({
      key,
      exam_id: first.exam_id,
      exam_title: first.exam_title,
      college_id: first.college_id,
      college_name: first.college_name,
      class_id: first.class_id,
      class_name: first.class_name,
      year_level: first.year_level,
      student_id: first.student_id,
      roll_no: first.roll_no,
      student_name: first.student_name,
      father_name: first.father_name,
      subjects: sortedSubjects,
      total_max_marks: totalMax,
      total_obtained_marks: Number(totalObtained.toFixed(2)),
      percentage,
      grade: computeDmcGrade(percentage, overallStatus),
      passed_count: passed,
      failed_count: failed,
      absent_count: absent,
      overall_status: overallStatus,
    });
  }

  return cards.sort((a, b) => {
    const clsCmp = a.class_name.localeCompare(b.class_name);
    if (clsCmp !== 0) return clsCmp;
    return a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true });
  });
}

export interface PreparedPdfImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

export interface PreparedCollegeBranding {
  logo: PreparedPdfImage | null;
  ctrlSig: PreparedPdfImage | null;
  prinSig: PreparedPdfImage | null;
}

async function preparePdfImage(dataUrl: string | null | undefined): Promise<PreparedPdfImage | null> {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:image/')) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width || 1;
      const h = img.naturalHeight || img.height || 1;
      const isJpeg = trimmed.startsWith('data:image/jpeg') || trimmed.startsWith('data:image/jpg');
      const isPng = trimmed.startsWith('data:image/png');
      if (isPng || isJpeg) {
        resolve({ dataUrl: trimmed, format: isJpeg ? 'JPEG' : 'PNG', width: w, height: h });
        return;
      }
      // Convert WebP or other raster formats to PNG so jsPDF always renders reliably
      try {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ dataUrl: canvas.toDataURL('image/png'), format: 'PNG', width: w, height: h });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = trimmed;
  });
}

export function fitImageDimensions(
  img: PreparedPdfImage,
  maxW: number,
  maxH: number
): { w: number; h: number } {
  const scale = Math.min(maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
  return {
    w: Math.max(1, img.width * scale),
    h: Math.max(1, img.height * scale),
  };
}

export async function prepareBrandingMap(
  cards: StudentDmcCard[],
  brandingByCollege?: Record<string, CollegeBrandingAssets>
): Promise<Map<string, PreparedCollegeBranding>> {
  const map = new Map<string, PreparedCollegeBranding>();
  if (!brandingByCollege) return map;
  const uniqueCollegeIds = Array.from(new Set(cards.map((c) => c.college_id).filter(Boolean)));
  await Promise.all(
    uniqueCollegeIds.map(async (cid) => {
      const assets = brandingByCollege[cid];
      if (!assets) return;
      const [logo, ctrlSig, prinSig] = await Promise.all([
        preparePdfImage(assets.logo_data_url),
        preparePdfImage(assets.controller_signature_data_url),
        preparePdfImage(assets.principal_signature_data_url),
      ]);
      map.set(cid, { logo, ctrlSig, prinSig });
    })
  );
  return map;
}

export function drawCollegeLogoMedallion(
  doc: JsPdfType,
  cx: number,
  cy: number,
  radius: number,
  logo: PreparedPdfImage
): boolean {
  try {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(197, 155, 39);
    doc.setLineWidth(Math.max(1.2, radius * 0.065));
    doc.circle(cx, cy, radius, 'FD');
    doc.setDrawColor(21, 128, 61);
    doc.setLineWidth(Math.max(0.5, radius * 0.025));
    doc.circle(cx, cy, radius * 0.885, 'S');
    const maxBox = radius * 1.44;
    const fit = fitImageDimensions(logo, maxBox, maxBox);
    doc.addImage(logo.dataUrl, logo.format, cx - fit.w / 2, cy - fit.h / 2, fit.w, fit.h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

export async function exportStudentDmcsPdf(
  cards: StudentDmcCard[],
  options: {
    issuedDate?: string;
    preparedBy?: string;
    batchLabel?: string;
    originUrl?: string;
    brandingByCollege?: Record<string, CollegeBrandingAssets>;
  } = {}
): Promise<void> {
  if (cards.length === 0) return;
  const [{ jsPDF, autoTable }, qrMod] = await Promise.all([loadPdfDeps(), loadQrModule()]);

  // Pre-decode unique college branding assets once per batch export
  const preparedBrandingMap = await prepareBrandingMap(cards, options.brandingByCollege);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 36;
  const contentW = pageWidth - marginX * 2;
  const issuedDate = options.issuedDate || new Date().toLocaleDateString('en-PK');
  const originUrl =
    options.originUrl || (typeof window !== 'undefined' ? window.location.origin : '');

  for (let idx = 0; idx < cards.length; idx++) {
    const card = cards[idx];
    const collegeBranding = preparedBrandingMap.get(card.college_id);
    if (idx > 0) {
      doc.addPage();
    }

    const certRef = buildDmcReferenceCode(card);
    const dmcStatusLabel = getDmcResultLabel(card);
    const totalPassMarks = card.subjects.reduce((acc, s) => acc + Number(s.pass_marks || 0), 0);
    const statusColors: { rgb: [number, number, number]; tint: [number, number, number] } =
      card.overall_status === 'PASS'
        ? { rgb: [21, 128, 61], tint: [240, 253, 244] }
        : card.overall_status === 'ABSENT'
          ? { rgb: [180, 83, 9], tint: [255, 251, 235] }
          : { rgb: [185, 28, 28], tint: [254, 242, 242] };

    // 1. Engraved Triple-Rule Institutional Border + Corner Brackets
    doc.setDrawColor(15, 41, 74);
    doc.setLineWidth(1.6);
    doc.rect(18, 18, pageWidth - 36, pageHeight - 36);
    doc.setDrawColor(180, 138, 44);
    doc.setLineWidth(0.9);
    doc.rect(22.5, 22.5, pageWidth - 45, pageHeight - 45);
    doc.setDrawColor(21, 128, 61);
    doc.setLineWidth(0.45);
    doc.rect(25.5, 25.5, pageWidth - 51, pageHeight - 51);
    drawCornerBrackets(doc, 30, 118, pageWidth - 60, pageHeight - 148, 12);

    // 2. Subtle Diagonal Security Watermark
    try {
      const GStateCtor = (doc as unknown as { GState?: new (opts: { opacity: number }) => unknown })
        .GState;
      const setGState = (doc as unknown as { setGState?: (s: unknown) => void }).setGState;
      if (GStateCtor && setGState) {
        doc.saveGraphicsState();
        setGState.call(doc, new GStateCtor({ opacity: 0.055 }));
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(42);
        doc.setTextColor(15, 41, 74);
        doc.text('HED SARGODHA', pageWidth / 2 + 24, pageHeight / 2 + 52, {
          align: 'center',
          angle: 35,
        });
        doc.setFontSize(18);
        doc.text('OFFICIAL PROVISIONAL DMC', pageWidth / 2 + 38, pageHeight / 2 + 86, {
          align: 'center',
          angle: 35,
        });
        doc.restoreGraphicsState();
      } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(40);
        doc.setTextColor(238, 242, 246);
        doc.text('HED SARGODHA', pageWidth / 2 + 24, pageHeight / 2 + 52, {
          align: 'center',
          angle: 35,
        });
      }
    } catch {
      // Watermark is decorative; safely skip if unsupported
    }

    // 3. Formal Header Banner with Vector Seal & Reference Stamp
    const headerTop = 25.5;
    const headerH = 82;
    doc.setFillColor(15, 41, 74);
    doc.rect(25.5, headerTop, pageWidth - 51, headerH, 'F');
    // Antique gold divider + emerald base stripe
    doc.setFillColor(197, 155, 39);
    doc.rect(25.5, headerTop + headerH, pageWidth - 51, 2.2, 'F');
    doc.setFillColor(21, 128, 61);
    doc.rect(25.5, headerTop + headerH + 2.2, pageWidth - 51, 3.2, 'F');

    const crestCx = 65;
    const crestCy = headerTop + headerH / 2 + 1;
    const customLogoDrawn = collegeBranding?.logo
      ? drawCollegeLogoMedallion(doc, crestCx, crestCy, 23.5, collegeBranding.logo)
      : false;
    if (!customLogoDrawn) {
      drawInstitutionalCrest(doc, crestCx, crestCy, 24);
    }

    // Reference Stamp Box (right side of header)
    const refBoxW = 92;
    const refBoxX = pageWidth - 34 - refBoxW;
    doc.setDrawColor(212, 175, 55);
    doc.setLineWidth(0.65);
    doc.roundedRect(refBoxX, headerTop + 17, refBoxW, 48, 3, 3, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);
    doc.setTextColor(253, 224, 71);
    doc.text('CERTIFICATE REF.', refBoxX + refBoxW / 2, headerTop + 28, { align: 'center' });
    doc.setFont('courier', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(255, 255, 255);
    doc.text(certRef, refBoxX + refBoxW / 2, headerTop + 40, { align: 'center' });
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.4);
    doc.line(refBoxX + 8, headerTop + 45.5, refBoxX + refBoxW - 8, headerTop + 45.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(226, 232, 240);
    doc.text(`Issued: ${issuedDate}`, refBoxX + refBoxW / 2, headerTop + 56, { align: 'center' });

    // Center Header Typography (carefully balanced between left crest and right stamp)
    const headerCenterX = (94 + refBoxX - 6) / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(253, 224, 71);
    doc.text('GOVERNMENT OF THE PUNJAB', headerCenterX, headerTop + 20, { align: 'center' });

    doc.setFontSize(10.2);
    doc.setTextColor(255, 255, 255);
    doc.text('HIGHER EDUCATION DEPARTMENT', headerCenterX, headerTop + 34, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(203, 213, 225);
    doc.text('ACADEMIC WING · DISTRICT SARGODHA', headerCenterX, headerTop + 46, {
      align: 'center',
    });

    // Subtle divider + DMC Title
    doc.setDrawColor(197, 155, 39);
    doc.setLineWidth(0.6);
    doc.line(headerCenterX - 96, headerTop + 53, headerCenterX + 96, headerTop + 53);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.6);
    doc.setTextColor(255, 255, 255);
    doc.text('DETAILED MARKS CERTIFICATE', headerCenterX, headerTop + 68, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(187, 247, 208);
    doc.text(
      `PROVISIONAL STATEMENT OF MARKS · ${card.exam_title.toUpperCase()}`.slice(0, 66),
      headerCenterX,
      headerTop + 77,
      { align: 'center' }
    );

    // 4. Section 1: Candidate & Examination Particulars
    let cursorY = 128;
    doc.setFillColor(180, 138, 44);
    doc.rect(marginX, cursorY, 3, 10, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 41, 74);
    doc.text('CANDIDATE & EXAMINATION PARTICULARS', marginX + 8, cursorY + 8);
    if (card.verified_label) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(21, 128, 61);
      doc.text(card.verified_label.toUpperCase(), pageWidth - marginX, cursorY + 8, {
        align: 'right',
      });
    }

    const sessionOrDate = card.academic_session || issuedDate;
    autoTable(doc, {
      startY: cursorY + 14,
      body: [
        [
          'Roll Number',
          card.roll_no,
          'Class / Level',
          `${card.class_name} (${card.year_level === 2 ? 'HSSC-II' : 'HSSC-I'})`,
        ],
        [
          'Student Name',
          card.student_name.toUpperCase(),
          "Father's Name",
          (card.father_name || '—').toUpperCase(),
        ],
        [
          'Institution',
          card.college_name || card.college_id,
          'Examination',
          card.exam_title,
        ],
        [
          card.registration_no ? 'Registration No.' : 'Certificate Ref.',
          card.registration_no || certRef,
          card.academic_session ? 'Academic Session' : 'Issue Date',
          sessionOrDate,
        ],
      ],
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: { top: 4.8, right: 6.5, bottom: 4.8, left: 6.5 },
        textColor: [15, 23, 42],
        lineColor: [203, 213, 225],
        lineWidth: 0.5,
        valign: 'middle',
      },
      columnStyles: {
        0: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [51, 65, 85], cellWidth: 84 },
        1: { fontStyle: 'bold', cellWidth: 176 },
        2: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [51, 65, 85], cellWidth: 86 },
        3: { cellWidth: contentW - 84 - 176 - 86 },
      },
      didParseCell: (hookData) => {
        if (hookData.row.index === 0 && hookData.column.index === 1) {
          hookData.cell.styles.fontSize = 9.5;
          hookData.cell.styles.textColor = [15, 41, 74];
          hookData.cell.styles.font = 'courier';
        }
      },
      theme: 'grid',
      margin: { left: marginX, right: marginX },
    });

    cursorY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 226) + 14;

    // 5. Section 2: Statement of Subject-Wise Marks (9 clean columns + Grand Total footer)
    doc.setFillColor(21, 128, 61);
    doc.rect(marginX, cursorY, 3, 10, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 41, 74);
    doc.text('STATEMENT OF SUBJECT-WISE MARKS', marginX + 8, cursorY + 8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`Total Subjects: ${card.subjects.length}`, pageWidth - marginX, cursorY + 8, {
      align: 'right',
    });

    const subjectRemarks = card.subjects
      .filter((s) => s.teacher_remark && s.teacher_remark.trim() && s.teacher_remark.trim() !== '—')
      .map((s) => `${s.subject_code || s.subject_name}: ${s.teacher_remark.trim()}`);

    autoTable(doc, {
      startY: cursorY + 14,
      head: [['Sr.', 'Code', 'Subject Name', 'Max', 'Pass', 'Obtained', '%', 'Grade', 'Status']],
      body: card.subjects.map((sub, sIdx) => {
        const subMax = Number(sub.max_marks || 0);
        const subObt = sub.is_absent ? null : Number(sub.marks_obtained ?? 0);
        const subPct = !sub.is_absent && subMax > 0 && subObt !== null ? (subObt / subMax) * 100 : 0;
        return [
          String(sIdx + 1),
          sub.subject_code || '—',
          sub.subject_name,
          String(sub.max_marks),
          String(sub.pass_marks),
          sub.is_absent
            ? 'ABS'
            : sub.marks_obtained !== null && sub.marks_obtained !== undefined
              ? `${sub.marks_obtained}${Number(sub.grace_marks || 0) > 0 ? '*' : ''}`
              : '—',
          sub.is_absent || subMax <= 0 ? '—' : `${subPct.toFixed(1)}%`,
          computeSubjectGrade(subPct, sub.computed_status),
          sub.computed_status,
        ];
      }),
      foot: [
        [
          '',
          '',
          'GRAND TOTAL / AGGREGATE',
          String(card.total_max_marks),
          String(totalPassMarks),
          String(card.total_obtained_marks),
          `${card.percentage.toFixed(2)}%`,
          card.grade,
          dmcStatusLabel,
        ],
      ],
      showFoot: 'lastPage',
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: { top: 4.8, right: 5.5, bottom: 4.8, left: 5.5 },
        textColor: [15, 23, 42],
        lineColor: [203, 213, 225],
        lineWidth: 0.45,
        valign: 'middle',
      },
      headStyles: {
        fillColor: [15, 41, 74],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.8,
        halign: 'center',
      },
      footStyles: {
        fillColor: [238, 242, 246],
        textColor: [15, 41, 74],
        fontStyle: 'bold',
        fontSize: 8.4,
        lineColor: [15, 41, 74],
        lineWidth: 0.75,
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', cellWidth: 24 },
        1: { font: 'courier', fontSize: 7.6, halign: 'left', cellWidth: 50 },
        2: { halign: 'left', fontStyle: 'bold' },
        3: { halign: 'right', cellWidth: 40 },
        4: { halign: 'right', cellWidth: 40 },
        5: { halign: 'right', fontStyle: 'bold', cellWidth: 50 },
        6: { halign: 'right', cellWidth: 44 },
        7: { halign: 'center', fontStyle: 'bold', cellWidth: 38 },
        8: { halign: 'center', fontStyle: 'bold', cellWidth: 64 },
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'head' && hookData.column.index === 2) {
          hookData.cell.styles.halign = 'left';
        }
        if (hookData.section === 'body' && hookData.column.index === 8) {
          const val = String(hookData.cell.raw || '').toUpperCase();
          if (val === 'PASS') {
            hookData.cell.styles.textColor = [21, 128, 61];
            hookData.cell.styles.fillColor = [240, 253, 244];
          } else if (val === 'ABSENT') {
            hookData.cell.styles.textColor = [180, 83, 9];
            hookData.cell.styles.fillColor = [255, 251, 235];
          } else {
            hookData.cell.styles.textColor = [185, 28, 28];
            hookData.cell.styles.fillColor = [254, 242, 242];
          }
        }
        if (hookData.section === 'foot') {
          if (hookData.column.index === 2) hookData.cell.styles.halign = 'left';
          if ([3, 4, 5, 6].includes(hookData.column.index)) hookData.cell.styles.halign = 'right';
          if ([7, 8].includes(hookData.column.index)) hookData.cell.styles.halign = 'center';
          if (hookData.column.index === 8) {
            hookData.cell.styles.textColor = statusColors.rgb;
            hookData.cell.styles.fillColor = statusColors.tint;
          }
        }
      },
      theme: 'grid',
      margin: { left: marginX, right: marginX, bottom: 210 },
    });

    cursorY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 440) + 14;

    // Optional compact Subject Remarks note (only when actual remarks exist)
    if (subjectRemarks.length > 0 && cursorY < pageHeight - 285) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(71, 85, 105);
      const remarksText = `Remarks: ${subjectRemarks.join('  |  ')}`;
      const remarkLines = doc.splitTextToSize(remarksText, contentW - 16).slice(0, 2);
      const rBoxH = 12 + remarkLines.length * 9;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.5);
      doc.roundedRect(marginX, cursorY, contentW, rBoxH, 2.5, 2.5, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.text(remarkLines, marginX + 8, cursorY + 11.5);
      cursorY += rBoxH + 12;
    }

    // 6. Aggregate Result Summary Card Strip (5 clean tiles + Marks in Words)
    const maxSummaryY = pageHeight - 270;
    const summaryY = Math.min(cursorY, maxSummaryY);
    const summaryH = 60;
    const tiles: Array<{ label: string; value: string; color: [number, number, number] }> = [
      {
        label: 'TOTAL MARKS',
        value: `${card.total_obtained_marks} / ${card.total_max_marks}`,
        color: [15, 41, 74],
      },
      {
        label: 'PERCENTAGE',
        value: `${card.percentage.toFixed(2)}%`,
        color: [15, 41, 74],
      },
      {
        label: 'GRADE',
        value: card.grade,
        color: [15, 41, 74],
      },
      {
        label: 'DIVISION',
        value: computeDivisionLabel(card.percentage, card.overall_status),
        color: [15, 41, 74],
      },
      {
        label: 'OVERALL RESULT',
        value: dmcStatusLabel,
        color: statusColors.rgb,
      },
    ];

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.7);
    doc.roundedRect(marginX, summaryY, contentW, summaryH, 4, 4, 'FD');

    // Status accent stripe across top edge of summary strip
    doc.setFillColor(...statusColors.rgb);
    doc.rect(marginX + 1, summaryY + 0.5, contentW - 2, 3, 'F');

    const tileW = contentW / tiles.length;
    tiles.forEach((tile, tIdx) => {
      const tx = marginX + tIdx * tileW;
      if (tIdx > 0) {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.6);
        doc.line(tx, summaryY + 11, tx, summaryY + summaryH - 10);
      }
      if (tIdx === tiles.length - 1) {
        doc.setFillColor(...statusColors.tint);
        doc.rect(tx + 0.5, summaryY + 3.5, tileW - 1.5, summaryH - 4.5, 'F');
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(tile.label, tx + tileW / 2, summaryY + 21, { align: 'center' });
      doc.setFontSize(tile.value.length > 10 ? 9.5 : 12);
      doc.setTextColor(...tile.color);
      doc.text(tile.value, tx + tileW / 2, summaryY + 41, { align: 'center' });
    });

    // Marks in Words & Subject Counts Bar
    const wordsY = summaryY + summaryH + 10;
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.5);
    doc.roundedRect(marginX, wordsY, contentW, 24, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(15, 41, 74);
    doc.text('MARKS IN WORDS:', marginX + 9, wordsY + 15);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.8);
    doc.setTextColor(30, 41, 59);
    const wordsStr = `${marksToWords(card.total_obtained_marks)}  (Out of ${card.total_max_marks})`;
    doc.text(doc.splitTextToSize(wordsStr, contentW - 225)[0] || wordsStr, marginX + 86, wordsY + 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Passed: ${card.passed_count}  ·  Failed: ${card.failed_count}  ·  Absent: ${card.absent_count}`,
      pageWidth - marginX - 9,
      wordsY + 15,
      { align: 'right' }
    );

    // 7. Verification QR Code + Grading Scale + Official Notice Block
    const verifyY = pageHeight - 172;
    const qrBoxSize = 62;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, verifyY, qrBoxSize + 8, qrBoxSize + 14, 3, 3, 'FD');

    const verifyParams = new URLSearchParams({
      exam: card.exam_id,
      college: card.college_id,
      roll: card.roll_no,
    });
    const verifyUrl = originUrl
      ? `${originUrl.replace(/\/+$/, '')}/#/results-lookup?${verifyParams.toString()}`
      : `HED-SGD|${certRef}|${card.roll_no}|${card.total_obtained_marks}/${card.total_max_marks}|${dmcStatusLabel}`;

    let qrRendered = false;
    if (qrMod && typeof qrMod.toDataURL === 'function') {
      try {
        const qrDataUrl = await qrMod.toDataURL(verifyUrl, {
          width: 180,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0F294A', light: '#FFFFFF' },
        });
        doc.addImage(qrDataUrl, 'PNG', marginX + 4, verifyY + 3, qrBoxSize, qrBoxSize);
        qrRendered = true;
      } catch {
        qrRendered = false;
      }
    }
    if (!qrRendered) {
      doc.setFont('courier', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(100, 116, 139);
      doc.text('VERIFY\nONLINE', marginX + (qrBoxSize + 8) / 2, verifyY + 30, {
        align: 'center',
      });
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.7);
    doc.setTextColor(15, 41, 74);
    doc.text('SCAN TO VERIFY', marginX + (qrBoxSize + 8) / 2, verifyY + qrBoxSize + 10.5, {
      align: 'center',
    });

    const infoX = marginX + qrBoxSize + 20;
    const infoW = contentW - (qrBoxSize + 20);

    // Grading scale pill box
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.roundedRect(infoX, verifyY, infoW, 25, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(15, 41, 74);
    doc.text('GRADING SCALE:', infoX + 8, verifyY + 10.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(51, 65, 85);
    doc.text(
      'A+ (80%+)   ·   A (70–79%)   ·   B (60–69%)   ·   C (50–59%)   ·   D (40–49%)   ·   E (33–39%)   ·   F (<33%)',
      infoX + 8,
      verifyY + 19.5
    );

    // Official Disclaimer & Authenticity Notice
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(71, 85, 105);
    doc.text('OFFICIAL NOTE & AUTHENTICITY', infoX + 2, verifyY + 38);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(100, 116, 139);
    const hasCardGrace = card.subjects.some((s) => Number(s.grace_marks || 0) > 0);
    const disclaimerLines = doc.splitTextToSize(
      `${hasCardGrace ? '* = Grace marks awarded (maximum 3 marks per subject; original teacher marks preserved).  ' : ''}This provisional Detailed Marks Certificate is computer-generated by the Examination & Result Management System, Academic Wing, Higher Education Department, District Sargodha. Errors and omissions are excepted (E&OE). In case of any discrepancy, the official record verified by the College Controller of Examinations shall prevail. Verify online using the Reference Code or QR code.`,
      infoW - 4
    );
    doc.text(disclaimerLines, infoX + 2, verifyY + 48);

    // 8. Overflow-Safe Two-Column Signatures Block (Controller & Principal only)
    const sigY = pageHeight - 78;
    const colW = contentW / 2;
    const sigs = [
      {
        title: 'Controller of Examinations',
        subtitle: 'College Examination Cell',
        image: collegeBranding?.ctrlSig || null,
      },
      {
        title: 'Principal Signature & Stamp',
        subtitle: 'Official Seal Required',
        image: collegeBranding?.prinSig || null,
      },
    ];

    sigs.forEach((sig, sIdx) => {
      const colLeft = marginX + sIdx * colW;
      const centerX = colLeft + colW / 2;
      if (sig.image) {
        try {
          const fit = fitImageDimensions(sig.image, 124, 34);
          doc.addImage(
            sig.image.dataUrl,
            sig.image.format,
            centerX - fit.w / 2,
            sigY - 2.5 - fit.h,
            fit.w,
            fit.h,
            undefined,
            'FAST'
          );
        } catch {
          // Leave signature line blank if image fails to render
        }
      }
      doc.setDrawColor(71, 85, 105);
      doc.setLineWidth(0.75);
      doc.line(colLeft + 34, sigY, colLeft + colW - 34, sigY);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(15, 23, 42);
      doc.text(sig.title, centerX, sigY + 11.5, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      const subLine = doc.splitTextToSize(sig.subtitle, colW - 24)[0] || sig.subtitle;
      doc.text(subLine, centerX, sigY + 20.5, { align: 'center' });
    });

    // 9. Official Bottom Footer Strip (inside triple border)
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 48, pageWidth - marginX, pageHeight - 48);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Developed & Maintained by Focal Person District.SGD, Academic Wing HED.',
      marginX + 6,
      pageHeight - 36
    );
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.2);
    doc.text(`Ref: ${certRef}`, pageWidth - marginX - 78, pageHeight - 36, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(15, 41, 74);
    doc.text(`DMC ${idx + 1} of ${cards.length}`, pageWidth - marginX - 6, pageHeight - 36, {
      align: 'right',
    });
  }

  if (cards.length === 1) {
    const safeRoll = cards[0].roll_no.replace(/[^a-zA-Z0-9_-]+/g, '_');
    doc.save(`HED_Sargodha_DMC_${safeRoll}.pdf`);
  } else {
    const safeBatch = (options.batchLabel || cards[0].class_name || 'Batch').replace(
      /[^a-zA-Z0-9_-]+/g,
      '_'
    );
    doc.save(`HED_Sargodha_Student_DMCs_${safeBatch}.pdf`);
  }
}

export interface SubjectSheetPdfStudent {
  roll_no: string;
  student_name: string;
  father_name?: string;
  marks_obtained?: number | string | null;
  is_absent?: boolean;
  computed_status?: string;
  teacher_remark?: string;
}

export interface SubjectSheetPdfPayload {
  examTitle: string;
  examCode?: string;
  collegeName: string;
  className: string;
  yearLevel?: 1 | 2;
  sectionName?: string;
  subjectName: string;
  subjectCode?: string;
  teacherName: string;
  maxMarks: number;
  passMarks: number;
  gradingMode?: 'MARKS' | 'PASS_FAIL';
  workflowStatus?: string;
  students: SubjectSheetPdfStudent[];
  preparedBy?: string;
}

export async function exportSubjectAwardListPdf(
  payload: SubjectSheetPdfPayload
): Promise<GeneratedPdfDownload> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const generatedStr = new Date().toLocaleString('en-PK');

  const safeCollegeName = String(payload.collegeName || 'Government College');
  const safeExamTitle = String(payload.examTitle || 'Examination');
  const safeExamCode = String(payload.examCode || '');
  const safeClassName = String(payload.className || 'Class');
  const safeSubjectName = String(payload.subjectName || 'Subject');
  const safeSubjectCode = String(payload.subjectCode || '');
  const safeTeacherName = String(payload.teacherName || 'Subject Teacher');

  const sorted = [...(payload.students || [])].sort((a, b) =>
    String(a.roll_no ?? '').localeCompare(String(b.roll_no ?? ''), undefined, { numeric: true })
  );

  // Official Banner
  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 72, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 72, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12.5);
  doc.text('HIGHER EDUCATION DEPARTMENT PUNJAB · HED ACADEMIC WING', 36, 26);
  doc.setFontSize(11);
  doc.text('District Sargodha — Official Subject Result Award List', 36, 44);
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(
    `Generated: ${generatedStr}${payload.workflowStatus ? ` · Status: ${payload.workflowStatus}` : ''}`,
    36,
    61
  );

  const subjectDisplay = safeSubjectCode
    ? `${safeSubjectCode} · ${safeSubjectName}`
    : safeSubjectName;
  const classDisplay = `${safeClassName}${
    payload.yearLevel ? ` (${payload.yearLevel === 2 ? 'HSSC-II' : 'HSSC-I'})` : ''
  }${payload.sectionName ? ` · Sec ${payload.sectionName}` : ''}`;

  autoTable(doc, {
    startY: 88,
    body: [
      ['College', safeCollegeName, 'Examination', `${safeExamTitle}${safeExamCode ? ` (${safeExamCode})` : ''}`],
      ['Class / Section', classDisplay, 'Subject', subjectDisplay],
      [
        'Subject Teacher',
        safeTeacherName,
        'Marks Standard',
        payload.gradingMode === 'PASS_FAIL'
          ? 'Pass / Fail Grading'
          : `Max: ${payload.maxMarks} · Pass: ${payload.passMarks}`,
      ],
    ],
    styles: { fontSize: 8.5, cellPadding: 4.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 78 },
      1: { cellWidth: 185 },
      2: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 82 },
      3: { cellWidth: pageWidth - 72 - 78 - 185 - 82 },
    },
    theme: 'grid',
    margin: { left: 36, right: 36 },
  });

  let appeared = 0;
  let absent = 0;
  let passed = 0;
  let failed = 0;
  const numericMarks: number[] = [];

  for (const st of sorted) {
    if (st.is_absent || st.computed_status === 'ABSENT') {
      absent += 1;
    } else if (st.computed_status && st.computed_status !== 'PENDING') {
      appeared += 1;
      if (st.computed_status === 'PASS') passed += 1;
      else if (st.computed_status === 'FAIL') failed += 1;
      const num = Number(st.marks_obtained);
      if (st.marks_obtained !== null && st.marks_obtained !== undefined && st.marks_obtained !== '' && Number.isFinite(num)) {
        numericMarks.push(num);
      }
    }
  }

  const passPct = appeared > 0 ? ((passed / appeared) * 100).toFixed(1) : '0.0';
  const avgMarks =
    numericMarks.length > 0
      ? (numericMarks.reduce((a, b) => a + b, 0) / numericMarks.length).toFixed(1)
      : '—';
  const highMarks = numericMarks.length > 0 ? String(Math.max(...numericMarks)) : '—';

  const getNextY = (fb = 175) =>
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || fb) + 12;

  autoTable(doc, {
    startY: getNextY(),
    head: [['Registered', 'Appeared', 'Absent', 'Passed', 'Failed', 'Pass %', 'Average', 'Highest']],
    body: [[
      String(sorted.length),
      String(appeared),
      String(absent),
      String(passed),
      String(failed),
      `${passPct}%`,
      avgMarks,
      highMarks,
    ]],
    styles: { fontSize: 8.5, cellPadding: 4.5, halign: 'center', fontStyle: 'bold' },
    headStyles: { fillColor: [21, 128, 61], textColor: 255, fontSize: 8 },
    margin: { left: 36, right: 36 },
  });

  autoTable(doc, {
    startY: getNextY(230),
    head: [['Sr.', 'Roll No', 'Student Name', 'Father Name', 'Max', 'Obtained', 'Result', 'Remarks']],
    body: sorted.map((st, i) => [
      String(i + 1),
      String(st.roll_no ?? '—'),
      String(st.student_name ?? '—'),
      String(st.father_name || '—'),
      payload.gradingMode === 'PASS_FAIL' ? 'P/F' : String(payload.maxMarks),
      st.is_absent
        ? 'ABSENT'
        : st.marks_obtained !== null && st.marks_obtained !== undefined && st.marks_obtained !== ''
          ? String(st.marks_obtained)
          : st.computed_status === 'PASS' || st.computed_status === 'FAIL'
            ? st.computed_status
            : '—',
      String(st.computed_status || 'PENDING'),
      String(st.teacher_remark || '—'),
    ]),
    styles: { fontSize: 8, cellPadding: 4, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 41, 74], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { halign: 'center', cellWidth: 26 },
      1: { fontStyle: 'bold', cellWidth: 58 },
      4: { halign: 'right', cellWidth: 36 },
      5: { halign: 'right', fontStyle: 'bold', cellWidth: 52 },
      6: { halign: 'center', fontStyle: 'bold', cellWidth: 52 },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.column.index === 5) {
        const st = sorted[hookData.row.index];
        if (st) {
          const status = String(st.computed_status || '').toUpperCase();
          const isFailed =
            !st.is_absent &&
            status !== 'ABSENT' &&
            (status === 'FAIL' ||
              (status !== 'PASS' &&
                payload.gradingMode !== 'PASS_FAIL' &&
                st.marks_obtained !== null &&
                st.marks_obtained !== undefined &&
                st.marks_obtained !== '' &&
                Number.isFinite(Number(st.marks_obtained)) &&
                Number(st.marks_obtained) < Number(payload.passMarks)));
          if (isFailed) {
            hookData.cell.styles.textColor = [185, 28, 28];
          }
        }
      }
    },
    theme: 'grid',
    margin: { left: 36, right: 36, bottom: 95 },
  });

  let sigY = getNextY(pageHeight - 130) + 12;
  if (sigY + 65 > pageHeight - 36) {
    doc.addPage();
    sigY = 56;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(36, sigY, pageWidth - 72, 68, 4, 4, 'FD');

  const colW = (pageWidth - 96) / 3;
  const sigLabels = [
    `Subject Teacher (${safeTeacherName})`,
    'Controller of Examinations',
    'Principal Signature & Official Stamp',
  ];
  sigLabels.forEach((lbl, idx) => {
    const x = 48 + idx * colW;
    doc.setDrawColor(100, 116, 139);
    doc.line(x, sigY + 42, x + colW - 22, sigY + 42);
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(lbl, x, sigY + 55);
  });

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Developed & Maintained by Focal Person District.SGD, Academic Wing HED.', 36, pageHeight - 18);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 36, pageHeight - 18, { align: 'right' });
  }

  const safeSubject = `${safeClassName}_${safeSubjectCode || safeSubjectName}`.replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  return savePdfDocument(doc, `HED_Sargodha_Award_List_${safeSubject}.pdf`);
}

export async function exportBlankAttendanceSheetPdf(
  payload: SubjectSheetPdfPayload
): Promise<GeneratedPdfDownload> {
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const generatedStr = new Date().toLocaleDateString('en-PK');

  const safeCollegeName = String(payload.collegeName || 'Government College');
  const safeExamTitle = String(payload.examTitle || 'Examination');
  const safeExamCode = String(payload.examCode || '');
  const safeClassName = String(payload.className || 'Class');
  const safeSubjectName = String(payload.subjectName || 'Subject');
  const safeSubjectCode = String(payload.subjectCode || '');
  const safeTeacherName = String(payload.teacherName || 'Subject Teacher');

  const sorted = [...(payload.students || [])].sort((a, b) =>
    String(a.roll_no ?? '').localeCompare(String(b.roll_no ?? ''), undefined, { numeric: true })
  );

  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 70, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 70, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.text('HIGHER EDUCATION DEPARTMENT PUNJAB · HED ACADEMIC WING', 36, 25);
  doc.setFontSize(11);
  doc.text('Exam Attendance & Paper Marks Collection Sheet', 36, 43);
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(
    `Printed: ${generatedStr} · Total Registered: ${sorted.length} · Exam Date: __________________ · Room: ________`,
    36,
    59
  );

  const subjectDisplay = safeSubjectCode
    ? `${safeSubjectCode} · ${safeSubjectName}`
    : safeSubjectName;
  const classDisplay = `${safeClassName}${
    payload.yearLevel ? ` (${payload.yearLevel === 2 ? 'HSSC-II' : 'HSSC-I'})` : ''
  }${payload.sectionName ? ` · Sec ${payload.sectionName}` : ''}`;

  autoTable(doc, {
    startY: 86,
    body: [
      ['College', safeCollegeName, 'Examination', `${safeExamTitle}${safeExamCode ? ` (${safeExamCode})` : ''}`],
      ['Class / Section', classDisplay, 'Subject', subjectDisplay],
      [
        'Teacher / Examiner',
        safeTeacherName,
        'Max / Pass Marks',
        payload.gradingMode === 'PASS_FAIL'
          ? 'Pass / Fail'
          : `Max: ${payload.maxMarks}  |  Pass: ${payload.passMarks}`,
      ],
    ],
    styles: { fontSize: 8.5, cellPadding: 4.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 85 },
      1: { cellWidth: 178 },
      2: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 84 },
      3: { cellWidth: pageWidth - 72 - 85 - 178 - 84 },
    },
    theme: 'grid',
    margin: { left: 36, right: 36 },
  });

  const startTableY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 168) + 12;

  autoTable(doc, {
    startY: startTableY,
    head: [['Sr.', 'Roll No', 'Student Name', 'Father Name', 'Candidate Signature / ABS', 'Marks', 'Remarks']],
    body: sorted.map((st, i) => [
      String(i + 1),
      String(st.roll_no ?? '—'),
      String(st.student_name ?? '—'),
      String(st.father_name || '—'),
      '',
      '',
      '',
    ]),
    styles: { fontSize: 8, cellPadding: 5, minCellHeight: 22, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 41, 74], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { halign: 'center', cellWidth: 24 },
      1: { fontStyle: 'bold', cellWidth: 56 },
      4: { cellWidth: 105 },
      5: { cellWidth: 46 },
      6: { cellWidth: 68 },
    },
    theme: 'grid',
    margin: { left: 36, right: 36, bottom: 95 },
  });

  let sigY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || pageHeight - 130) + 14;
  if (sigY + 72 > pageHeight - 36) {
    doc.addPage();
    sigY = 56;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(36, sigY, pageWidth - 72, 72, 4, 4, 'FD');

  doc.setFontSize(8.5);
  doc.setTextColor(15, 41, 74);
  doc.text(
    `Attendance Summary — Registered: ${sorted.length}     Present: _________     Absent: _________`,
    48,
    sigY + 20
  );

  const colW = (pageWidth - 96) / 3;
  ['Invigilator Signature & Date', 'Examiner / Subject Teacher', 'Controller / Centre Supdt.'].forEach(
    (lbl, idx) => {
      const x = 48 + idx * colW;
      doc.setDrawColor(100, 116, 139);
      doc.line(x, sigY + 49, x + colW - 22, sigY + 49);
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.text(lbl, x, sigY + 61);
    }
  );

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Developed & Maintained by Focal Person District.SGD, Academic Wing HED.', 36, pageHeight - 18);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 36, pageHeight - 18, { align: 'right' });
  }

  const safeSubject = `${safeClassName}_${safeSubjectCode || safeSubjectName}`.replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  return savePdfDocument(doc, `HED_Sargodha_Attendance_Sheet_${safeSubject}.pdf`);
}

export interface RollSlipSubjectItem {
  subject_code: string;
  subject_name: string;
  max_marks: number;
  pass_marks: number;
}

export interface RollNumberSlipStudent {
  roll_no: string;
  registration_no?: string;
  student_name: string;
  father_name?: string;
  class_name: string;
  year_level?: 1 | 2;
  section_name?: string;
  subjects: RollSlipSubjectItem[];
}

export interface RollNumberSlipsPayload {
  collegeName: string;
  examTitle: string;
  examCode?: string;
  academicSession?: string;
  startDate?: string;
  endDate?: string;
  students: RollNumberSlipStudent[];
  batchLabel?: string;
}

export async function exportRollNumberSlipsPdf(
  payload: RollNumberSlipsPayload
): Promise<GeneratedPdfDownload | undefined> {
  if (payload.students.length === 0) return undefined;
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const sorted = [...payload.students].sort((a, b) =>
    String(a.roll_no ?? '').localeCompare(String(b.roll_no ?? ''), undefined, { numeric: true })
  );

  const slipHeight = (pageHeight - 54) / 2;

  sorted.forEach((student, idx) => {
    if (idx > 0 && idx % 2 === 0) {
      doc.addPage();
    }
    const isTop = idx % 2 === 0;
    const originY = isTop ? 20 : 20 + slipHeight + 14;
    const boxX = 28;
    const boxW = pageWidth - 56;
    const boxH = slipHeight - 6;

    // Cut guide between top and bottom slip
    if (!isTop) {
      doc.setDrawColor(148, 163, 184);
      doc.setLineDashPattern([4, 3], 0);
      doc.line(24, originY - 7, pageWidth - 24, originY - 7);
      doc.setLineDashPattern([], 0);
    }

    // Outer slip border
    doc.setDrawColor(15, 41, 74);
    doc.setLineWidth(1);
    doc.rect(boxX, originY, boxW, boxH);

    // Header band
    doc.setFillColor(15, 41, 74);
    doc.rect(boxX, originY, boxW, 42, 'F');
    doc.setFillColor(21, 128, 61);
    doc.rect(boxX, originY + 42, boxW, 3, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(9.5);
    doc.text('HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA', boxX + 12, originY + 17);
    doc.setFontSize(8.5);
    doc.setTextColor(226, 232, 240);
    const examSubtitle = `${String(payload.examTitle || 'College Examination')}${
      payload.examCode ? ` (${payload.examCode})` : ''
    }${payload.academicSession ? ` · Session ${payload.academicSession}` : ''}`;
    doc.text(examSubtitle.slice(0, 74), boxX + 12, originY + 32);

    // Roll Number badge on right of header
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(boxX + boxW - 124, originY + 7, 112, 28, 3, 3, 'F');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('ROLL NUMBER', boxX + boxW - 68, originY + 16, { align: 'center' });
    doc.setFontSize(10.5);
    doc.setTextColor(15, 41, 74);
    doc.text(String(student.roll_no ?? '—'), boxX + boxW - 68, originY + 30, { align: 'center' });

    const classDisplay = `${String(student.class_name || 'Class')}${
      student.year_level ? ` (${student.year_level === 2 ? 'HSSC-II' : 'HSSC-I'})` : ''
    }${student.section_name ? ` · Sec ${student.section_name}` : ''}`;

    const scheduleStr =
      payload.startDate && payload.endDate
        ? `${payload.startDate} to ${payload.endDate}`
        : payload.startDate || 'As per College Date Sheet';

    autoTable(doc, {
      startY: originY + 52,
      body: [
        ['Student Name', String(student.student_name || '—'), 'Father Name', String(student.father_name || '—')],
        ['College', String(payload.collegeName || 'College'), 'Class / Section', classDisplay],
        ['Reg. No', String(student.registration_no || '—'), 'Exam Dates', scheduleStr],
      ],
      styles: { fontSize: 7.5, cellPadding: 3, textColor: [15, 23, 42] },
      columnStyles: {
        0: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 66 },
        1: { cellWidth: 186 },
        2: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 72 },
        3: { cellWidth: boxW - 20 - 66 - 186 - 72 },
      },
      theme: 'grid',
      margin: { left: boxX + 10, right: boxX + 10 },
    });

    const afterInfoY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || originY + 112) + 6;

    const slipSubjects = student.subjects.slice(0, 8);
    autoTable(doc, {
      startY: afterInfoY,
      head: [['Sr.', 'Code', 'Subject Title', 'Max Marks', 'Pass Marks']],
      body:
        slipSubjects.length > 0
          ? slipSubjects.map((sub, sIdx) => [
              String(sIdx + 1),
              String(sub.subject_code || '—'),
              String(sub.subject_name || 'Subject'),
              String(sub.max_marks),
              String(sub.pass_marks),
            ])
          : [['—', '—', 'All class subjects scheduled for examination', '—', '—']],
      styles: { fontSize: 7, cellPadding: 2.5, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 41, 74], textColor: 255, fontSize: 7, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', cellWidth: 24 },
        1: { cellWidth: 66 },
        3: { halign: 'right', cellWidth: 56 },
        4: { halign: 'right', cellWidth: 56 },
      },
      theme: 'grid',
      margin: { left: boxX + 10, right: boxX + 10 },
    });

    // Candidate Note & Signature Line at bottom of slip
    const slipBottomY = originY + boxH;
    doc.setFontSize(6.8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      'Instructions: Present this Roll No Slip at the exam hall 15 min before start. Electronic gadgets & smart devices are prohibited.',
      boxX + 10,
      slipBottomY - 30
    );

    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.6);
    doc.line(boxX + 10, slipBottomY - 14, boxX + 170, slipBottomY - 14);
    doc.line(boxX + boxW - 170, slipBottomY - 14, boxX + boxW - 10, slipBottomY - 14);

    doc.setFontSize(7);
    doc.setTextColor(51, 65, 85);
    doc.text('Candidate Signature', boxX + 10, slipBottomY - 6);
    doc.text('Controller of Examinations / Principal', boxX + boxW - 10, slipBottomY - 6, { align: 'right' });
  });

  const safeBatch = (payload.batchLabel || payload.examCode || 'Batch').replace(/[^a-zA-Z0-9_-]+/g, '_');
  return savePdfDocument(doc, `HED_Sargodha_Roll_Number_Slips_${safeBatch}.pdf`);
}

export interface GazetteExportOptions {
  collegeName?: string;
  collegeId?: string;
  examId?: string;
  examTitle?: string;
  examCode?: string;
  academicSession?: string;
  issuedDate?: string;
  preparedBy?: string;
  batchLabel?: string;
  originUrl?: string;
  includeQrCode?: boolean;
  includeClassSummary?: boolean;
  includePositionHolders?: boolean;
  pageBreakPerClass?: boolean;
  brandingByCollege?: Record<string, CollegeBrandingAssets>;
}

export async function exportCollegeGazettePdf(
  cards: StudentDmcCard[],
  options: GazetteExportOptions = {}
): Promise<void> {
  if (cards.length === 0) return;
  const shouldDrawQr = options.includeQrCode !== false;
  const [{ jsPDF, autoTable }, qrMod] = await Promise.all([
    loadPdfDeps(),
    shouldDrawQr ? loadQrModule() : Promise.resolve(null),
  ]);
  const uniqueCollegeIds = Array.from(new Set(cards.map((c) => c.college_id).filter(Boolean)));
  const isSingleCollege = uniqueCollegeIds.length === 1;
  const preparedBrandingMap = isSingleCollege
    ? await prepareBrandingMap(cards, options.brandingByCollege)
    : new Map<string, PreparedCollegeBranding>();
  const singleBranding = isSingleCollege ? preparedBrandingMap.get(uniqueCollegeIds[0]) : undefined;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const collegeDisplay = options.collegeName || cards[0].college_name || 'College Scope';
  const examDisplay = options.examTitle || cards[0].exam_title || 'Consolidated Examination';
  const sessionDisplay = options.academicSession || cards[0].academic_session || '';
  const dateDisplay = options.issuedDate || new Date().toLocaleDateString('en-PK');
  const resolvedExamId = options.examId || cards[0].exam_id || '';
  const resolvedCollegeId = options.collegeId || (isSingleCollege ? uniqueCollegeIds[0] : '');
  const originUrl =
    options.originUrl || (typeof window !== 'undefined' ? window.location.origin : '');

  // Official Gazette Header
  doc.setFillColor(15, 41, 74);
  doc.rect(0, 0, pageWidth, 76, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 76, pageWidth, 4, 'F');

  const logoDrawn = singleBranding?.logo
    ? drawCollegeLogoMedallion(doc, 60, 38, 22, singleBranding.logo)
    : false;
  const headerTextX = logoDrawn ? 94 : 36;

  // Header QR Verification Code (top right) linking directly to Public Result Portal
  let qrDrawn = false;
  if (shouldDrawQr && qrMod && typeof qrMod.toDataURL === 'function' && resolvedExamId && originUrl) {
    try {
      const q = new URLSearchParams({ exam: resolvedExamId });
      if (resolvedCollegeId) q.set('college', resolvedCollegeId);
      const verifyUrl = `${originUrl.replace(/\/+$/, '')}/#/results-lookup?${q.toString()}`;
      const qrDataUrl = await qrMod.toDataURL(verifyUrl, {
        width: 140,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0F294A', light: '#FFFFFF' },
      });
      const qrSize = 52;
      const qrX = pageWidth - 36 - qrSize;
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(qrX - 3, 7, qrSize + 6, qrSize + 13, 3, 3, 'F');
      doc.addImage(qrDataUrl, 'PNG', qrX, 9, qrSize, qrSize);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.2);
      doc.setTextColor(15, 41, 74);
      doc.text('VERIFY ONLINE', qrX + qrSize / 2, 68, { align: 'center' });
      qrDrawn = true;
    } catch {
      qrDrawn = false;
    }
  }

  const maxHeaderW = pageWidth - headerTextX - (qrDrawn ? 104 : 36);
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('HIGHER EDUCATION DEPARTMENT PUNJAB · HED ACADEMIC WING, DISTRICT SARGODHA', headerTextX, 26, {
    maxWidth: maxHeaderW,
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(`Official Result Gazette & Merit Honor Roll — ${collegeDisplay}`, headerTextX, 46, {
    maxWidth: maxHeaderW,
  });
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(
    `Examination: ${examDisplay}${options.examCode ? ` (${options.examCode})` : ''}${
      sessionDisplay ? ` · Session ${sessionDisplay}` : ''
    } · Published: ${dateDisplay}`,
    headerTextX,
    64,
    { maxWidth: maxHeaderW }
  );

  // Summary Counts
  const totalStudents = cards.length;
  const passedCount = cards.filter((c) => c.overall_status === 'PASS').length;
  const absentCount = cards.filter((c) => c.overall_status === 'ABSENT').length;
  const failCount = totalStudents - passedCount - absentCount;
  const appearedCount = totalStudents - absentCount;
  const overallPassPct = appearedCount > 0 ? ((passedCount / appearedCount) * 100).toFixed(1) : '0.0';

  autoTable(doc, {
    startY: 92,
    head: [['Total Candidates', 'Appeared', 'Absent', 'Overall Passed', 'Fail / Compartment', 'Overall Pass %']],
    body: [[
      String(totalStudents),
      String(appearedCount),
      String(absentCount),
      String(passedCount),
      String(failCount),
      `${overallPassPct}%`,
    ]],
    styles: { fontSize: 9, cellPadding: 5, halign: 'center', fontStyle: 'bold' },
    headStyles: { fillColor: [21, 128, 61], textColor: 255, fontSize: 8.5 },
    margin: { left: 36, right: 36 },
  });

  const getNextY = (fb = 140) =>
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || fb) + 14;

  // Group all candidates by Class Name (used for both Summary Table and Complete Gazette Register)
  const groupedByClass = new Map<string, StudentDmcCard[]>();
  cards.forEach((c) => {
    const key = `${c.year_level === 2 ? '2' : '1'}::${c.class_name}`;
    const list = groupedByClass.get(key) || [];
    list.push(c);
    groupedByClass.set(key, list);
  });
  const sortedClassGroups = Array.from(groupedByClass.entries()).sort(([a], [b]) => a.localeCompare(b));

  // Optional Part-I / Part-II Class-wise Summary Table
  if (options.includeClassSummary !== false && sortedClassGroups.length > 0) {
    const summaryHeadingY = getNextY(140);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 41, 74);
    doc.text('Part-I & Part-II Class-Wise Result Summary', 36, summaryHeadingY);

    autoTable(doc, {
      startY: summaryHeadingY + 6,
      head: [['Year', 'Class / Program', 'Candidates', 'Appeared', 'Passed', 'Fail / Comp', 'Absent', 'Pass %']],
      body: sortedClassGroups.map(([, groupCards]) => {
        const total = groupCards.length;
        const abs = groupCards.filter((c) => c.overall_status === 'ABSENT').length;
        const pass = groupCards.filter((c) => c.overall_status === 'PASS').length;
        const fail = total - pass - abs;
        const app = total - abs;
        const pct = app > 0 ? ((pass / app) * 100).toFixed(1) : '0.0';
        return [
          groupCards[0].year_level === 2 ? 'Part-II' : 'Part-I',
          groupCards[0].class_name,
          String(total),
          String(app),
          String(pass),
          String(fail),
          String(abs),
          `${pct}%`,
        ];
      }),
      styles: { fontSize: 8, cellPadding: 3.5, textColor: [15, 23, 42] },
      headStyles: { fillColor: [30, 64, 102], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', fontStyle: 'bold', cellWidth: 54 },
        2: { halign: 'center', cellWidth: 64 },
        3: { halign: 'center', cellWidth: 60 },
        4: { halign: 'center', cellWidth: 56 },
        5: { halign: 'center', cellWidth: 66 },
        6: { halign: 'center', cellWidth: 52 },
        7: { halign: 'right', fontStyle: 'bold', cellWidth: 56 },
      },
      theme: 'grid',
      margin: { left: 36, right: 36 },
    });
  }

  // Position Holders / Merit Honor Roll (Top 5 per Year Level among Passed Students)
  if (options.includePositionHolders !== false) {
    const buildPositionRows = (yearLevel: 1 | 2, yearLabel: string) => {
      const eligible = cards
        .filter((c) => c.year_level === yearLevel && c.overall_status === 'PASS' && c.total_max_marks > 0)
        .sort((a, b) => b.percentage - a.percentage || b.total_obtained_marks - a.total_obtained_marks);
      return eligible.slice(0, 5).map((c, idx) => [
        yearLabel,
        `#${idx + 1}`,
        c.roll_no,
        c.student_name,
        c.father_name || '—',
        c.class_name,
        `${c.total_obtained_marks} / ${c.total_max_marks}`,
        `${c.percentage.toFixed(2)}%`,
        c.grade,
      ]);
    };

    const meritRows = [
      ...buildPositionRows(1, 'First Year (HSSC-I)'),
      ...buildPositionRows(2, 'Second Year (HSSC-II)'),
    ];

    let meritHeadingY = getNextY(180);
    if (meritHeadingY > pageHeight - 130) {
      doc.addPage();
      meritHeadingY = 44;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 41, 74);
    doc.text('Top Position Holders (Merit Honor Roll)', 36, meritHeadingY);

    autoTable(doc, {
      startY: meritHeadingY + 6,
      head: [['Year Level', 'Pos', 'Roll No', 'Student Name', 'Father Name', 'Class', 'Marks (Obt/Max)', '%', 'Grade']],
      body:
        meritRows.length > 0
          ? meritRows
          : [['—', '—', '—', 'No passing candidates with numeric marks recorded yet', '—', '—', '—', '—', '—']],
      styles: { fontSize: 8, cellPadding: 4, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 41, 74], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        1: { halign: 'center', fontStyle: 'bold', cellWidth: 32 },
        2: { fontStyle: 'bold', cellWidth: 64 },
        6: { halign: 'right', fontStyle: 'bold', cellWidth: 82 },
        7: { halign: 'right', fontStyle: 'bold', cellWidth: 52 },
        8: { halign: 'center', fontStyle: 'bold', cellWidth: 42 },
      },
      theme: 'grid',
      margin: { left: 36, right: 36 },
    });
  }

  sortedClassGroups.forEach(([, groupCards], gIdx) => {
    const classTitle = groupCards[0].class_name;
    const yearTag = groupCards[0].year_level === 2 ? 'Second Year (HSSC-II)' : 'First Year (HSSC-I)';
    const sortedStudents = [...groupCards].sort((a, b) =>
      a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true })
    );

    let startHeadingY: number;
    if (options.pageBreakPerClass && gIdx > 0) {
      doc.addPage();
      startHeadingY = 44;
    } else if (options.pageBreakPerClass && gIdx === 0) {
      doc.addPage();
      startHeadingY = 44;
    } else {
      startHeadingY = getNextY(220) + 6;
      if (startHeadingY > pageHeight - 100) {
        doc.addPage();
        startHeadingY = 44;
      }
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 41, 74);
    doc.text(`${classTitle} · ${yearTag} (${sortedStudents.length} Students)`, 36, startHeadingY);

    const isSubjectFailed = (sub: AnalyticsStudentResultRow): boolean => {
      if (sub.is_absent) return false;
      const stCode = String(sub.computed_status || '').toUpperCase();
      if (stCode === 'ABSENT' || stCode === 'PASS') return false;
      if (stCode === 'FAIL') return true;
      const obt = Number(sub.marks_obtained);
      const pass = Number(sub.pass_marks);
      return (
        sub.marks_obtained !== null &&
        sub.marks_obtained !== undefined &&
        Number.isFinite(obt) &&
        Number.isFinite(pass) &&
        obt < pass
      );
    };

    const gazetteSubColW = pageWidth - 72 - (26 + 64 + 148 + 58 + 44 + 38 + 56);
    const gazetteSubUsableW = Math.max(120, gazetteSubColW - 7);
    const sepToken = '  |  ';
    const gazetteFontSize = 7.5;

    const buildWrappedSubjectLines = (st: StudentDmcCard) => {
      const tokens = st.subjects.map((sub) => {
        const code = sub.subject_code || sub.subject_name.slice(0, 6).toUpperCase();
        const val = sub.is_absent
          ? 'ABS'
          : sub.marks_obtained !== null && sub.marks_obtained !== undefined
            ? `${sub.marks_obtained}${Number(sub.grace_marks || 0) > 0 ? '*' : ''}`
            : sub.computed_status;
        return { text: `${code}:${val}`, failed: isSubjectFailed(sub) };
      });
      if (tokens.length === 0) return [] as Array<Array<{ text: string; failed: boolean; isSep?: boolean }>>;
      doc.setFontSize(gazetteFontSize);
      const sepW = (() => {
        doc.setFont('helvetica', 'normal');
        return doc.getTextWidth(sepToken);
      })();
      const lines: Array<Array<{ text: string; failed: boolean; isSep?: boolean }>> = [];
      let currentLine: Array<{ text: string; failed: boolean; isSep?: boolean }> = [];
      let currentW = 0;
      tokens.forEach((tok, tIdx) => {
        doc.setFont('helvetica', tok.failed ? 'bold' : 'normal');
        const tokW = doc.getTextWidth(tok.text);
        const addSep = currentLine.length > 0 && tIdx > 0;
        const neededW = (addSep ? sepW : 0) + tokW;
        if (currentLine.length > 0 && currentW + neededW > gazetteSubUsableW) {
          lines.push(currentLine);
          currentLine = [{ text: tok.text, failed: tok.failed }];
          currentW = tokW;
        } else {
          if (addSep) {
            currentLine.push({ text: sepToken, failed: false, isSep: true });
            currentW += sepW;
          }
          currentLine.push({ text: tok.text, failed: tok.failed });
          currentW += tokW;
        }
      });
      if (currentLine.length > 0) lines.push(currentLine);
      return lines;
    };

    const wrappedByRow = sortedStudents.map((st) => buildWrappedSubjectLines(st));

    autoTable(doc, {
      startY: startHeadingY + 6,
      head: [['Sr.', 'Roll No', 'Student & Father Name', 'Subject-Wise Marks Breakdown', 'Total', '%', 'Grade', 'Result']],
      body: sortedStudents.map((st, sIdx) => {
        const lines = wrappedByRow[sIdx];
        const subjectSummary =
          lines.length > 0
            ? lines.map((ln) => ln.map((seg) => seg.text).join('')).join('\n')
            : '—';
        return [
          String(sIdx + 1),
          st.roll_no,
          st.father_name ? `${st.student_name}\nS/O ${st.father_name}` : st.student_name,
          subjectSummary,
          `${st.total_obtained_marks}/${st.total_max_marks}`,
          `${st.percentage.toFixed(1)}%`,
          st.grade,
          getDmcResultLabel(st),
        ];
      }),
      styles: { fontSize: gazetteFontSize, cellPadding: 3.5, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 41, 74], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', cellWidth: 26 },
        1: { fontStyle: 'bold', cellWidth: 64 },
        2: { cellWidth: 148 },
        4: { halign: 'right', fontStyle: 'bold', cellWidth: 58 },
        5: { halign: 'right', cellWidth: 44 },
        6: { halign: 'center', cellWidth: 38 },
        7: { halign: 'center', fontStyle: 'bold', cellWidth: 56 },
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index === 7) {
          const val = String(hookData.cell.raw || '').toUpperCase();
          if (val === 'PASS') {
            hookData.cell.styles.textColor = [21, 128, 61];
          } else if (val === 'ABSENT') {
            hookData.cell.styles.textColor = [180, 83, 9];
          } else {
            hookData.cell.styles.textColor = [185, 28, 28];
          }
        }
      },
      willDrawCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index === 3) {
          const lines = wrappedByRow[hookData.row.index];
          if (lines && lines.length > 0) {
            hookData.cell.text = [];
          }
        }
      },
      didDrawCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index === 3) {
          const lines = wrappedByRow[hookData.row.index];
          if (!lines || lines.length === 0) return;
          const cell = hookData.cell;
          const padL = cell.padding('left');
          const padT = cell.padding('top');
          const padB = cell.padding('bottom');
          const lineH = gazetteFontSize * doc.getLineHeightFactor();
          const totalTextH = lines.length * lineH;
          const startY = cell.y + Math.max(padT, (cell.height - totalTextH) / 2) + gazetteFontSize * 0.8;
          doc.setFontSize(gazetteFontSize);
          lines.forEach((segs, lIdx) => {
            let x = cell.x + padL;
            const y = Math.min(cell.y + cell.height - padB, startY + lIdx * lineH);
            segs.forEach((seg) => {
              if (seg.isSep) {
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(148, 163, 184);
              } else if (seg.failed) {
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(185, 28, 28);
              } else {
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(15, 23, 42);
              }
              doc.text(seg.text, x, y);
              x += doc.getTextWidth(seg.text);
            });
          });
        }
      },
      theme: 'grid',
      margin: { left: 36, right: 36, bottom: 72 },
    });
  });

  // Verification Signatures Block at end
  let sigY = getNextY(pageHeight - 100) + 14;
  if (sigY + 60 > pageHeight - 30) {
    doc.addPage();
    sigY = 56;
  }
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(36, sigY, pageWidth - 72, 60, 4, 4, 'FD');

  const colW = (pageWidth - 96) / 3;
  [
    {
      label: options.preparedBy ? `Prepared By: ${options.preparedBy}` : 'Prepared By (Examination Clerk)',
      image: null as PreparedPdfImage | null,
    },
    {
      label: 'College Controller of Examinations',
      image: singleBranding?.ctrlSig || null,
    },
    {
      label: 'Principal Signature & Official Stamp',
      image: singleBranding?.prinSig || null,
    },
  ].forEach((sig, idx) => {
    const x = 48 + idx * colW;
    const lineW = colW - 24;
    if (sig.image) {
      try {
        const fit = fitImageDimensions(sig.image, Math.min(130, lineW - 12), 29);
        doc.addImage(
          sig.image.dataUrl,
          sig.image.format,
          x + (lineW - fit.w) / 2,
          sigY + 35.5 - fit.h,
          fit.w,
          fit.h,
          undefined,
          'FAST'
        );
      } catch {
        // Leave blank signature line if rendering fails
      }
    }
    doc.setDrawColor(100, 116, 139);
    doc.line(x, sigY + 38, x + lineW, sigY + 38);
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(sig.label, x, sigY + 51);
  });

  const hasGazetteGrace = cards.some((c) => c.subjects.some((s) => Number(s.grace_marks || 0) > 0));
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    if (hasGazetteGrace) {
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text('* = Grace marks awarded (maximum 3 marks per subject; original teacher marks preserved).', 36, pageHeight - 28);
    }
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Developed & Maintained by Focal Person District.SGD, Academic Wing HED.', 36, pageHeight - 16);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 36, pageHeight - 16, { align: 'right' });
  }

  const safeBatch = (options.batchLabel || options.examCode || collegeDisplay).replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`HED_Sargodha_Result_Gazette_${safeBatch}.pdf`);
}

export async function downloadTeacherMarksTemplateExcel(payload: {
  examCode: string;
  className: string;
  subjectCode: string;
  gradingMode: 'MARKS' | 'PASS_FAIL';
  maxMarks: number;
  rows: Array<{
    roll_no: string;
    student_name: string;
    father_name: string;
    section_name?: string;
    marks_input: string;
    is_absent: boolean;
    result_status: string;
    teacher_remark: string;
  }>;
}): Promise<void> {
  const XLSX = await loadXlsx();
  const valueColHeader =
    payload.gradingMode === 'PASS_FAIL'
      ? 'Marks_or_Status (PASS / FAIL / ABSENT)'
      : `Marks_or_Status (0-${payload.maxMarks} or ABSENT)`;
  const sheetRows = payload.rows.map((r) => ({
    Roll_No: r.roll_no,
    Student_Name: r.student_name,
    Father_Name: r.father_name || '',
    Section: r.section_name || '',
    [valueColHeader]: r.is_absent
      ? 'ABSENT'
      : payload.gradingMode === 'PASS_FAIL'
        ? r.result_status === 'PASS' || r.result_status === 'FAIL'
          ? r.result_status
          : ''
        : r.marks_input || '',
    Teacher_Remark: r.teacher_remark || '',
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Marks_Template');
  const safeName = `${payload.examCode}_${payload.className}_${payload.subjectCode}`.replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  XLSX.writeFile(wb, `Marks_Template_${safeName}.xlsx`);
}






