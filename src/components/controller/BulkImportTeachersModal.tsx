import { useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { parseSpreadsheetBuffer } from '../../services/reportExport';
import type {
  SubjectRecord,
  TeacherBulkImportResult,
  TeacherBulkImportRowInput,
} from '../../types/domain';

interface BulkImportTeachersModalProps {
  open: boolean;
  onClose: () => void;
  existingUsernames: Set<string>;
  subjects?: SubjectRecord[];
  onImported: (result: TeacherBulkImportResult) => void;
}

interface EditableTeacherRow extends TeacherBulkImportRowInput {
  _id: string;
  subject: string;
  password: string;
}

let rowSeq = 0;
function nextRowId(): string {
  rowSeq += 1;
  return `row-${rowSeq}`;
}

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pickCol(row: Record<string, unknown>, aliases: string[]): string {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const found = entries.find(([k]) => normalizeKey(k) === alias);
    if (found) return String(found[1] ?? '').trim();
  }
  return '';
}

function pickColContains(row: Record<string, unknown>, keywords: string[]): string {
  const entries = Object.entries(row);
  for (const kw of keywords) {
    const found = entries.find(([k]) => normalizeKey(k).includes(kw));
    if (found) return String(found[1] ?? '').trim();
  }
  return '';
}

function buildFourFieldRows(rows: EditableTeacherRow[], fallbackPassword: string) {
  return rows.map((r) => ({
    Name: r.full_name.trim(),
    Username: r.username.trim().toLowerCase(),
    Subject: r.subject.trim(),
    Password: r.password.trim() || fallbackPassword.trim(),
  }));
}

async function downloadSimpleTemplateXlsx(): Promise<void> {
  const XLSX = await import('xlsx');
  const sampleRows = [
    {
      Name: 'Prof. Muhammad Ali',
      Username: 'ali.physics',
      Subject: 'Physics',
      Password: 'Teacher@2026',
    },
    {
      Name: 'Sana Tariq',
      Username: 'sana.english',
      Subject: 'English',
      Password: 'Teacher@2026',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sampleRows, {
    header: ['Name', 'Username', 'Subject', 'Password'],
  });
  ws['!cols'] = [{ wch: 26 }, { wch: 20 }, { wch: 20 }, { wch: 18 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Teachers');
  XLSX.writeFile(wb, 'Teachers_Quick_Upload_Template.xlsx');
}

async function downloadFullTemplateXlsx(): Promise<void> {
  const XLSX = await import('xlsx');
  const sampleRows = [
    {
      Name: 'Prof. Ali Raza',
      Username: 'ali.physics',
      Subject: 'PHY-101',
      Password: '',
      email: 'ali.raza@hed.punjab.pk',
      phone: '0300-1234567',
      employee_code: 'EMP-101',
      designation: 'Assistant Professor',
      department: 'Physics',
      qualification: 'M.Phil Physics',
      class_name: 'FSc Pre-Engineering Part-I',
      section_name: 'Morning',
    },
    {
      Name: 'Sana Tariq',
      Username: 'sana.english',
      Subject: 'ENG-101',
      Password: '',
      email: 'sana.tariq@hed.punjab.pk',
      phone: '0301-9876543',
      employee_code: 'EMP-102',
      designation: 'Lecturer',
      department: 'English',
      qualification: 'M.A English',
      class_name: 'FA Part-I',
      section_name: '',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = [
    { wch: 22 },
    { wch: 18 },
    { wch: 14 },
    { wch: 16 },
    { wch: 26 },
    { wch: 15 },
    { wch: 14 },
    { wch: 20 },
    { wch: 14 },
    { wch: 16 },
    { wch: 26 },
    { wch: 12 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Teachers');
  XLSX.writeFile(wb, 'Teacher_Full_Import_Template.xlsx');
}

async function downloadCredentialsXlsx(
  rows: Array<{ Name: string; Username: string; Subject: string; Password: string }>
): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(rows, {
    header: ['Name', 'Username', 'Subject', 'Password'],
  });
  ws['!cols'] = [{ wch: 26 }, { wch: 22 }, { wch: 22 }, { wch: 20 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Imported Teachers');
  XLSX.writeFile(wb, `Imported_Teachers_Credentials_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function mapSpreadsheetRow(r: Record<string, unknown>): EditableTeacherRow {
  const fullName =
    pickCol(r, [
      'name',
      'fullname',
      'teachername',
      'facultyname',
      'staffname',
      'employeename',
      'teacher',
    ]) || pickColContains(r, ['fullname', 'teachername', 'facultyname']);

  const usernameRaw =
    pickCol(r, ['username', 'userid', 'login', 'loginid', 'user', 'account']) ||
    pickColContains(r, ['username', 'userid']);

  const subject =
    pickCol(r, [
      'subject',
      'subjectname',
      'subjectcode',
      'sub',
      'department',
      'dept',
      'discipline',
      'specialization',
    ]) || pickColContains(r, ['subject']);

  const password =
    pickCol(r, [
      'password',
      'pass',
      'pwd',
      'passwd',
      'temppassword',
      'initialpassword',
      'loginpassword',
    ]) || pickColContains(r, ['password']);

  const departmentCol = pickCol(r, ['department', 'dept']);

  return {
    _id: nextRowId(),
    full_name: fullName,
    username: usernameRaw.toLowerCase(),
    subject,
    password,
    email: pickCol(r, ['email', 'emailaddress']) || undefined,
    phone: pickCol(r, ['phone', 'mobile', 'contact']) || undefined,
    employee_code: pickCol(r, ['employeecode', 'empcode', 'code']) || undefined,
    designation: pickCol(r, ['designation', 'rank', 'title']) || 'Lecturer',
    department: departmentCol || subject || undefined,
    qualification: pickCol(r, ['qualification', 'degree']) || undefined,
    class_name: pickCol(r, ['classname', 'classcode', 'class']) || undefined,
    subject_code: pickCol(r, ['subjectcode', 'subjectname', 'subject']) || undefined,
    section_name: pickCol(r, ['sectionname', 'section', 'group']) || undefined,
  };
}

export function BulkImportTeachersModal({
  open,
  onClose,
  existingUsernames,
  subjects = [],
  onImported,
}: BulkImportTeachersModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<EditableTeacherRow[]>([]);
  const [defaultPassword, setDefaultPassword] = useState('');
  const [academicSession, setAcademicSession] = useState('2026-2027');
  const [showPasswords, setShowPasswords] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TeacherBulkImportResult | null>(null);
  const [lastImportedCreds, setLastImportedCreds] = useState<
    Array<{ Name: string; Username: string; Subject: string; Password: string }>
  >([]);

  const subjectSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const s of subjects) {
      if (s.subject_name) names.add(s.subject_name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [subjects]);

  if (!open) return null;

  function resetAll() {
    setFileName('');
    setRows([]);
    setDefaultPassword('');
    setError(null);
    setResult(null);
    setLastImportedCreds([]);
    setDragging(false);
    setShowAdvanced(false);
  }

  function resetAndClose() {
    resetAll();
    onClose();
  }

  async function processFile(file: File) {
    setError(null);
    setResult(null);
    setLastImportedCreds([]);
    setFileName(file.name);
    setParsing(true);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = await parseSpreadsheetBuffer(buffer);
      if (parsed.length === 0) {
        setError('No rows found in the uploaded file. Please include Name, Username, Subject, and Password columns.');
        setRows([]);
        return;
      }
      const mapped = parsed
        .map(mapSpreadsheetRow)
        .filter((r) => r.full_name || r.username || r.subject || r.password);

      if (mapped.length === 0) {
        setError(
          'Could not detect columns. Use Excel headers: Name, Username, Subject, Password (or download the 4-field template).'
        );
        setRows([]);
        return;
      }
      setRows(mapped);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read spreadsheet file.');
      setRows([]);
    } finally {
      setParsing(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void processFile(file);
    e.target.value = '';
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.xlsx') && !ext.endsWith('.xls') && !ext.endsWith('.csv')) {
      setError('Please drop an Excel (.xlsx, .xls) or CSV (.csv) file.');
      return;
    }
    void processFile(file);
  }

  function updateRow(id: string, patch: Partial<EditableTeacherRow>) {
    setRows((prev) => prev.map((r) => (r._id === id ? { ...r, ...patch } : r)));
  }

  function removeRow(id: string) {
    setRows((prev) => prev.filter((r) => r._id !== id));
  }

  function addBlankRow() {
    setRows((prev) => [
      ...prev,
      {
        _id: nextRowId(),
        full_name: '',
        username: '',
        subject: '',
        password: defaultPassword.trim(),
        designation: 'Lecturer',
      },
    ]);
  }

  function cleanUsernameSpaces() {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        username: r.username
          .trim()
          .toLowerCase()
          .replace(/\s+/g, '.')
          .replace(/[^a-z0-9._-]/g, ''),
      }))
    );
  }

  function fillBlankPasswords() {
    if (defaultPassword.trim().length < 8) {
      setError('Enter a fallback password of at least 8 characters first.');
      return;
    }
    setError(null);
    const pwd = defaultPassword.trim();
    setRows((prev) => prev.map((r) => (r.password.trim() ? r : { ...r, password: pwd })));
  }

  const fileSeen = new Map<string, number>();
  for (const r of rows) {
    const u = r.username.trim().toLowerCase();
    if (u) fileSeen.set(u, (fileSeen.get(u) || 0) + 1);
  }

  const hasSpacedUsernames = rows.some((r) => /\s/.test(r.username.trim()));
  const blankPasswordCount = rows.filter((r) => !r.password.trim()).length;
  const trimmedDefault = defaultPassword.trim();

  const validatedRows = rows.map((r, idx) => {
    const reasons: string[] = [];
    const username = r.username.trim().toLowerCase();
    const fullName = r.full_name.trim();
    const pwd = r.password.trim();

    if (!fullName) reasons.push('Missing name');
    if (!username) reasons.push('Missing username');
    else if (username.length < 3) reasons.push('Username < 3 chars');
    else if (/\s/.test(username)) reasons.push('Spaces in username');
    if (username && (fileSeen.get(username) || 0) > 1) reasons.push('Duplicate in file');
    if (username && existingUsernames.has(username)) reasons.push('Username exists');

    if (pwd) {
      if (pwd.length < 8) reasons.push('Password < 8 chars');
    } else if (trimmedDefault.length < 8) {
      reasons.push('Missing password');
    }

    return { row: r, index: idx + 1, reasons, isInvalid: reasons.length > 0 };
  });

  const readyItems = validatedRows.filter((v) => !v.isInvalid);
  const invalidCount = validatedRows.length - readyItems.length;
  const allRowsHaveOwnPassword = rows.length > 0 && blankPasswordCount === 0;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (rows.length === 0) {
      setError('Upload an Excel or CSV file first (or add rows manually).');
      return;
    }
    if (blankPasswordCount > 0 && trimmedDefault.length < 8) {
      setError('Some rows have blank passwords. Enter a fallback password (min 8 chars) or fill them in the table.');
      return;
    }
    if (readyItems.length === 0) {
      setError('No valid rows ready to import. Fix the highlighted fields and try again.');
      return;
    }

    const payloadRows: TeacherBulkImportRowInput[] = readyItems.map(({ row }) => {
      const subjectVal = row.subject.trim();
      const deptVal = (row.department && row.department.trim() !== row.subject_code?.trim())
        ? row.department.trim()
        : subjectVal;
      return {
        username: row.username.trim().toLowerCase(),
        full_name: row.full_name.trim(),
        password: row.password.trim() || undefined,
        email: row.email,
        phone: row.phone,
        employee_code: row.employee_code,
        designation: row.designation || 'Lecturer',
        department: deptVal || undefined,
        qualification: row.qualification,
        class_name: row.class_name,
        subject_code: row.subject_code || subjectVal || undefined,
        section_name: row.section_name,
      };
    });

    const backendFallbackPwd = trimmedDefault.length >= 8 ? trimmedDefault : 'Sargodha@2026';

    setSubmitting(true);
    try {
      const res = await apiClient.bulkImportCollegeTeachers({
        rows: payloadRows,
        default_password: backendFallbackPwd,
        academic_session: academicSession.trim() || '2026-2027',
      });
      setResult(res);
      const failedSet = new Set(res.errors.map((err) => err.username.toLowerCase()));
      setLastImportedCreds(
        buildFourFieldRows(
          readyItems
            .map((item) => item.row)
            .filter((r) => !failedSet.has(r.username.trim().toLowerCase())),
          backendFallbackPwd
        )
      );
      onImported(res);
      if (invalidCount === 0 && res.errors.length === 0) {
        setRows([]);
        setFileName('');
      } else {
        // Keep only skipped/invalid rows in the table so user can fix & retry cleanly
        setRows((prev) =>
          prev.filter((r) => {
            const u = r.username.trim().toLowerCase();
            return failedSet.has(u) || validatedRows.find((v) => v.row._id === r._id)?.isInvalid;
          })
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk teacher import failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Bulk Upload Teachers from Excel
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Upload a simple 4-column Excel or CSV file with{' '}
              <span className="font-semibold text-slate-800">Name</span>,{' '}
              <span className="font-semibold text-slate-800">Username</span>,{' '}
              <span className="font-semibold text-slate-800">Subject</span>, and{' '}
              <span className="font-semibold text-slate-800">Password</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close bulk upload teachers modal"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : null}

          {result ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 space-y-2.5 text-xs text-emerald-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                  {result.created_count} teacher account(s) created
                  {result.assigned_count > 0 ? ` · ${result.assigned_count} class assignment(s) added` : ''}
                  {result.skipped_count > 0 ? ` · ${result.skipped_count} skipped` : ''}
                </p>
                {lastImportedCreds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void downloadCredentialsXlsx(lastImportedCreds)}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 font-semibold hover:bg-emerald-100/60 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Credentials (.xlsx)
                  </button>
                ) : null}
              </div>
              {result.errors.length > 0 ? (
                <ul className="max-h-28 overflow-y-auto font-mono text-amber-900 space-y-0.5 bg-white/70 rounded-md p-2 border border-amber-200">
                  {result.errors.map((err, i) => (
                    <li key={`${err.row_index}-${i}`}>
                      Row {err.row_index} ({err.username || 'unknown'}): {err.reason}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void downloadSimpleTemplateXlsx()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-4 w-4 text-[#15803D]" />
                Download 4-Field Template (.xlsx)
              </button>

              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] whitespace-nowrap"
              >
                <Upload className="h-4 w-4" />
                {fileName ? 'Upload Different File' : 'Choose Excel / CSV'}
              </button>

              {fileName ? (
                <span className="text-xs font-mono text-slate-600 truncate max-w-[220px]">{fileName}</span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => void downloadFullTemplateXlsx()}
              className="text-xs font-medium text-slate-500 hover:text-[#0F294A] underline underline-offset-2 whitespace-nowrap"
            >
              Need class assignments? Full template
            </button>
          </div>

          {/* Expected 4-field strip */}
          {rows.length === 0 ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileRef.current?.click();
                }
              }}
              className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
                dragging
                  ? 'border-[#15803D] bg-emerald-50/70'
                  : 'border-slate-300 bg-slate-50/50 hover:border-[#0F294A]/50 hover:bg-slate-50'
              }`}
            >
              <Upload className="h-8 w-8 mx-auto text-slate-400 mb-2.5" />
              <p className="text-sm font-semibold text-slate-800">
                {parsing ? 'Reading your spreadsheet...' : 'Drop your Excel or CSV file here, or click to browse'}
              </p>
              <p className="mt-1 text-xs text-slate-500">Supports .xlsx, .xls, and .csv files</p>

              <div className="mt-4 inline-grid grid-cols-2 sm:grid-cols-4 gap-2 text-left max-w-xl w-full">
                {[
                  { col: 'Column 1', label: 'Name', hint: 'e.g. Prof. Ali Raza' },
                  { col: 'Column 2', label: 'Username', hint: 'e.g. ali.physics' },
                  { col: 'Column 3', label: 'Subject', hint: 'e.g. Physics' },
                  { col: 'Column 4', label: 'Password', hint: 'min 8 characters' },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                      {item.col}
                    </p>
                    <p className="text-xs font-semibold text-slate-900 mt-0.5">{item.label}</p>
                    <p className="text-[11px] text-slate-500">{item.hint}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Password guidance / conditional fallback */}
          {rows.length > 0 && blankPasswordCount > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <label className="block text-xs font-semibold text-amber-900 mb-1">
                  Fallback Password for {blankPasswordCount} Blank Row(s) * (min 8 chars)
                </label>
                <input
                  type="text"
                  value={defaultPassword}
                  onChange={(e) => setDefaultPassword(e.target.value)}
                  placeholder="e.g. Teacher@2026"
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-amber-300 rounded-lg font-mono"
                />
              </div>
              <button
                type="button"
                onClick={fillBlankPasswords}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-semibold text-amber-900 hover:bg-amber-100/70 whitespace-nowrap"
              >
                Apply to Blank Rows
              </button>
            </div>
          ) : null}

          {allRowsHaveOwnPassword ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2 text-xs text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#15803D] shrink-0" />
              <span>Every teacher row already has its own password — no extra default password needed.</span>
            </div>
          ) : null}

          {/* Editable Preview Table */}
          {rows.length > 0 ? (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="text-slate-600">
                  <strong className="font-mono tabular-nums text-slate-900">{rows.length}</strong> row(s)
                  {' · '}
                  <span className="text-[#15803D] font-semibold font-mono tabular-nums">
                    {readyItems.length} ready
                  </span>
                  {invalidCount > 0 ? (
                    <>
                      {' · '}
                      <span className="text-amber-700 font-semibold font-mono tabular-nums">
                        {invalidCount} need attention
                      </span>
                    </>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hasSpacedUsernames ? (
                    <button
                      type="button"
                      onClick={cleanUsernameSpaces}
                      className="px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 text-amber-900 font-semibold hover:bg-amber-100"
                    >
                      Clean Spaces in Usernames
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setShowPasswords((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-100"
                  >
                    {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {showPasswords ? 'Hide Passwords' : 'Show Passwords'}
                  </button>
                  <button
                    type="button"
                    onClick={addBlankRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Row
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-white border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                    <tr>
                      <th className="py-2 px-2.5 w-8">#</th>
                      <th className="py-2 px-2 min-w-[160px]">Name *</th>
                      <th className="py-2 px-2 min-w-[140px]">Username *</th>
                      <th className="py-2 px-2 min-w-[130px]">Subject</th>
                      <th className="py-2 px-2 min-w-[140px]">Password *</th>
                      <th className="py-2 px-2 min-w-[120px]">Status</th>
                      <th className="py-2 px-2 w-10" aria-label="Remove row" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validatedRows.map(({ row, index, reasons, isInvalid }) => (
                      <tr key={row._id} className={isInvalid ? 'bg-amber-50/40' : 'hover:bg-slate-50/60'}>
                        <td className="py-1.5 px-2.5 font-mono text-slate-400">{index}</td>
                        <td className="py-1.5 px-1.5">
                          <input
                            type="text"
                            value={row.full_name}
                            onChange={(e) => updateRow(row._id, { full_name: e.target.value })}
                            placeholder="Teacher Name"
                            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900 text-xs focus:border-[#0F294A] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-1.5">
                          <input
                            type="text"
                            value={row.username}
                            onChange={(e) =>
                              updateRow(row._id, { username: e.target.value.toLowerCase() })
                            }
                            placeholder="ali.physics"
                            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white font-mono text-slate-800 text-xs focus:border-[#0F294A] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-1.5">
                          <input
                            type="text"
                            list="teacher-bulk-subjects"
                            value={row.subject}
                            onChange={(e) =>
                              updateRow(row._id, {
                                subject: e.target.value,
                                department: e.target.value,
                                subject_code: e.target.value,
                              })
                            }
                            placeholder="e.g. Physics"
                            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-800 text-xs focus:border-[#0F294A] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-1.5">
                          <input
                            type={showPasswords ? 'text' : 'password'}
                            value={row.password}
                            onChange={(e) => updateRow(row._id, { password: e.target.value })}
                            placeholder={
                              trimmedDefault.length >= 8 ? '(uses fallback)' : 'Min 8 chars'
                            }
                            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white font-mono text-slate-800 text-xs focus:border-[#0F294A] focus:outline-none"
                          />
                        </td>
                        <td
                          className={`py-1.5 px-2 font-medium whitespace-nowrap ${
                            isInvalid ? 'text-amber-800' : 'text-[#15803D]'
                          }`}
                        >
                          {isInvalid ? reasons.join(', ') : 'Ready'}
                        </td>
                        <td className="py-1.5 px-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => removeRow(row._id)}
                            aria-label={`Remove row ${index}`}
                            className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <datalist id="teacher-bulk-subjects">
                {subjectSuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
          ) : null}

          {/* Subtle Advanced Options */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              More options (Academic Session)
            </button>
            {showAdvanced ? (
              <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50/60">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Academic Session
                  </label>
                  <input
                    type="text"
                    value={academicSession}
                    onChange={(e) => setAcademicSession(e.target.value)}
                    placeholder="2026-2027"
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                {rows.length > 0 && blankPasswordCount === 0 ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Optional Fallback Password (min 8 chars)
                    </label>
                    <input
                      type="text"
                      value={defaultPassword}
                      onChange={(e) => setDefaultPassword(e.target.value)}
                      placeholder="Only used if a row is blank"
                      className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="pt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200">
            <p className="text-[11px] text-slate-500">
              Teachers can be assigned to specific classes and sections right after upload.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={resetAndClose}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {result ? 'Done' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submitting || readyItems.length === 0}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="h-4 w-4" />
                {submitting
                  ? 'Uploading...'
                  : `Upload ${readyItems.length} Teacher${readyItems.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
