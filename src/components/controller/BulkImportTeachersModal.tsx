import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { CheckCircle2, FileSpreadsheet, Upload, X } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { parseSpreadsheetBuffer } from '../../services/reportExport';
import type { TeacherBulkImportResult, TeacherBulkImportRowInput } from '../../types/domain';

interface BulkImportTeachersModalProps {
  open: boolean;
  onClose: () => void;
  existingUsernames: Set<string>;
  onImported: (result: TeacherBulkImportResult) => void;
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

async function downloadTeacherTemplateXlsx(): Promise<void> {
  const XLSX = await import('xlsx');
  const sampleRows = [
    {
      username: 'ali.physics',
      full_name: 'Prof. Ali Raza',
      password: '',
      email: 'ali.raza@hed.punjab.pk',
      phone: '0300-1234567',
      employee_code: 'EMP-101',
      designation: 'Assistant Professor',
      department: 'Physics',
      qualification: 'M.Phil Physics',
      class_name: 'FSc Pre-Engineering Part-I',
      subject_code: 'PHY-101',
      section_name: 'Morning',
    },
    {
      username: 'sana.english',
      full_name: 'Sana Tariq',
      password: '',
      email: 'sana.tariq@hed.punjab.pk',
      phone: '0301-9876543',
      employee_code: 'EMP-102',
      designation: 'Lecturer',
      department: 'English',
      qualification: 'M.A English',
      class_name: 'FA Part-I',
      subject_code: 'ENG-101',
      section_name: '',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Teachers');
  XLSX.writeFile(wb, 'Teacher_Bulk_Import_Template.xlsx');
}

export function BulkImportTeachersModal({
  open,
  onClose,
  existingUsernames,
  onImported,
}: BulkImportTeachersModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<TeacherBulkImportRowInput[]>([]);
  const [defaultPassword, setDefaultPassword] = useState('');
  const [academicSession, setAcademicSession] = useState('2026-2027');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TeacherBulkImportResult | null>(null);

  if (!open) return null;

  function resetAndClose() {
    setFileName('');
    setRows([]);
    setDefaultPassword('');
    setError(null);
    setResult(null);
    onClose();
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setResult(null);
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const buffer = evt.target?.result;
        if (!(buffer instanceof ArrayBuffer)) {
          setError('Unable to read the selected file.');
          return;
        }
        const parsed = await parseSpreadsheetBuffer(buffer);
        if (parsed.length === 0) {
          setError('The uploaded spreadsheet contains no data rows.');
          return;
        }
        const mapped: TeacherBulkImportRowInput[] = parsed.map((r) => ({
          username: pickCol(r, ['username', 'userid', 'login']).toLowerCase(),
          full_name: pickCol(r, ['fullname', 'name', 'teachername']),
          password: pickCol(r, ['password', 'temppassword']) || undefined,
          email: pickCol(r, ['email', 'emailaddress']) || undefined,
          phone: pickCol(r, ['phone', 'mobile', 'contact']) || undefined,
          employee_code: pickCol(r, ['employeecode', 'empcode', 'code']) || undefined,
          designation: pickCol(r, ['designation', 'rank', 'title']) || 'Lecturer',
          department: pickCol(r, ['department', 'dept']) || undefined,
          qualification: pickCol(r, ['qualification', 'degree']) || undefined,
          class_name: pickCol(r, ['classname', 'classcode', 'class']) || undefined,
          subject_code: pickCol(r, ['subjectcode', 'subjectname', 'subject']) || undefined,
          section_name: pickCol(r, ['sectionname', 'section', 'group']) || undefined,
        }));
        setRows(mapped);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to parse spreadsheet file.');
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  }

  const fileSeen = new Map<string, number>();
  for (const r of rows) {
    if (r.username) fileSeen.set(r.username, (fileSeen.get(r.username) || 0) + 1);
  }

  const validatedRows = rows.map((r, idx) => {
    const reasons: string[] = [];
    if (!r.username) reasons.push('Missing username');
    if (!r.full_name) reasons.push('Missing full name');
    if (r.username && (fileSeen.get(r.username) || 0) > 1) reasons.push('Duplicate in file');
    if (r.username && existingUsernames.has(r.username)) reasons.push('Username exists');
    const isInvalid = reasons.length > 0;
    return { row: r, index: idx + 1, reasons, isInvalid };
  });

  const validCount = validatedRows.filter((v) => !v.isInvalid).length;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (rows.length === 0) {
      setError('Upload an Excel or CSV file first.');
      return;
    }
    if (defaultPassword.trim().length < 8) {
      setError('Default temporary password must be at least 8 characters.');
      return;
    }
    if (!academicSession.trim()) {
      setError('Academic session is required.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.bulkImportCollegeTeachers({
        rows,
        default_password: defaultPassword.trim(),
        academic_session: academicSession.trim(),
      });
      setResult(res);
      onImported(res);
      if (res.errors.length === 0) {
        resetAndClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk teacher import failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Bulk Import Teachers &amp; Initial Assignments</h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Upload an Excel (.xlsx) or CSV roster to create faculty accounts and optionally assign initial classes and subjects.
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close bulk import teachers modal"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          ) : null}

          {result ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 space-y-2 text-xs text-emerald-900">
              <p className="font-semibold">
                Import summary: {result.created_count} teacher(s) created · {result.assigned_count} subject assignment(s) added · {result.skipped_count} skipped
              </p>
              {result.errors.length > 0 ? (
                <ul className="max-h-28 overflow-y-auto font-mono text-amber-900 space-y-0.5">
                  {result.errors.map((err, i) => (
                    <li key={`${err.row_index}-${i}`}>
                      Row {err.row_index} ({err.username || 'unknown'}): {err.reason}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void downloadTeacherTemplateXlsx()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#15803D]" />
              Download Template (.xlsx)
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
              {fileName ? 'Change File' : 'Upload Excel / CSV'}
            </button>
            {fileName ? (
              <span className="text-xs font-mono text-slate-600 truncate max-w-xs">{fileName}</span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Temporary Password * (min 8 chars)
              </label>
              <input
                type="text"
                required
                minLength={8}
                value={defaultPassword}
                onChange={(e) => setDefaultPassword(e.target.value)}
                placeholder="Used if row password column is blank"
                className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session *</label>
              <input
                type="text"
                required
                value={academicSession}
                onChange={(e) => setAcademicSession(e.target.value)}
                placeholder="2026-2027"
                className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          {rows.length > 0 ? (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>
                  Preview: <strong className="font-mono tabular-nums text-slate-900">{rows.length}</strong> row(s)
                  {' · '}
                  <span className="text-[#15803D] font-medium font-mono tabular-nums">{validCount} ready</span>
                  {rows.length - validCount > 0 ? (
                    <>
                      {' · '}
                      <span className="text-amber-700 font-medium font-mono tabular-nums">
                        {rows.length - validCount} skipped
                      </span>
                    </>
                  ) : null}
                </span>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-white border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                    <tr>
                      <th className="py-2 px-2.5">#</th>
                      <th className="py-2 px-2.5">Username</th>
                      <th className="py-2 px-2.5">Full Name</th>
                      <th className="py-2 px-2.5">Designation</th>
                      <th className="py-2 px-2.5">Initial Class / Subject</th>
                      <th className="py-2 px-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validatedRows.map(({ row, index, reasons, isInvalid }) => (
                      <tr key={`${index}-${row.username}`} className={isInvalid ? 'bg-amber-50/40' : ''}>
                        <td className="py-2 px-2.5 font-mono text-slate-400">{index}</td>
                        <td className="py-2 px-2.5 font-mono text-slate-800">{row.username || '—'}</td>
                        <td className="py-2 px-2.5 font-medium text-slate-900">{row.full_name || '—'}</td>
                        <td className="py-2 px-2.5 text-slate-600">
                          {row.designation || 'Lecturer'}
                          {row.department ? ` · ${row.department}` : ''}
                        </td>
                        <td className="py-2 px-2.5 text-slate-600 font-mono">
                          {row.class_name || row.subject_code
                            ? `${row.class_name || '—'} · ${row.subject_code || '—'}`
                            : 'None'}
                        </td>
                        <td className={`py-2 px-2.5 font-medium ${isInvalid ? 'text-amber-800' : 'text-[#15803D]'}`}>
                          {isInvalid ? reasons.join(', ') : 'Ready'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="border border-dashed border-slate-300 rounded-lg p-6 text-center text-xs text-slate-500">
              Download the template or upload a CSV/XLSX containing columns: <span className="font-mono text-slate-700">username, full_name, email, phone, employee_code, designation, department, qualification, class_name, subject_code, section_name</span>.
            </div>
          )}

          <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-200">
            <button
              type="button"
              onClick={resetAndClose}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {result ? 'Close' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting || rows.length === 0 || validCount === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50 whitespace-nowrap"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Importing...' : `Import ${validCount} Teacher(s)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
