import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Archive, ArrowRightCircle, Search, X } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { ClassRecord, StudentPromoteResult, StudentRecord } from '../../types/domain';

interface PromoteClassModalProps {
  open: boolean;
  onClose: () => void;
  classes: ClassRecord[];
  students: StudentRecord[];
  initialClassId?: string;
  onCompleted: (summary: string, result: StudentPromoteResult) => void;
}

export function PromoteClassModal({
  open,
  onClose,
  classes,
  students,
  initialClassId = '',
  onCompleted,
}: PromoteClassModalProps) {
  const [mode, setMode] = useState<'PROMOTE' | 'ARCHIVE'>('PROMOTE');
  const [sourceClassId, setSourceClassId] = useState(initialClassId || classes[0]?.class_id || '');
  const [targetClassId, setTargetClassId] = useState('');
  const [admissionYear, setAdmissionYear] = useState('');
  const [search, setSearch] = useState('');
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StudentPromoteResult | null>(null);

  useEffect(() => {
    if (!open) return;
    const defaultSource = initialClassId || classes[0]?.class_id || '';
    setSourceClassId(defaultSource);
    setTargetClassId('');
    setAdmissionYear('');
    setSearch('');
    setExcludedIds(new Set());
    setError(null);
    setResult(null);
    setMode('PROMOTE');
  }, [open, initialClassId, classes]);

  const classById = useMemo(() => new Map(classes.map((c) => [c.class_id, c])), [classes]);

  const sourceStudents = useMemo(
    () =>
      students
        .filter((s) => s.is_active && s.class_id === sourceClassId)
        .sort((a, b) => a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true })),
    [students, sourceClassId]
  );

  const filteredSourceStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sourceStudents;
    return sourceStudents.filter(
      (s) =>
        s.roll_no.toLowerCase().includes(q) ||
        s.student_name.toLowerCase().includes(q) ||
        s.father_name.toLowerCase().includes(q)
    );
  }, [sourceStudents, search]);

  const targetClassOptions = useMemo(
    () => classes.filter((c) => c.class_id !== sourceClassId),
    [classes, sourceClassId]
  );

  const selectedCount = sourceStudents.length - sourceStudents.filter((s) => excludedIds.has(s.student_id)).length;

  function toggleExclude(studentId: string) {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  function handleSelectAllVisible(include: boolean) {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      for (const s of filteredSourceStudents) {
        if (include) next.delete(s.student_id);
        else next.add(s.student_id);
      }
      return next;
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!sourceClassId) {
      setError('Select a source class.');
      return;
    }
    if (mode === 'PROMOTE' && !targetClassId) {
      setError('Select a target class to promote students into.');
      return;
    }
    if (selectedCount === 0) {
      setError('At least one student must remain selected for this action.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.promoteCollegeStudents({
        mode,
        source_class_id: sourceClassId,
        target_class_id: mode === 'PROMOTE' ? targetClassId : undefined,
        admission_year: admissionYear.trim() || undefined,
        excluded_student_ids: Array.from(excludedIds),
      });
      setResult(res);
      const sourceLabel = classById.get(sourceClassId)?.class_name || 'source class';
      const targetLabel = targetClassId ? classById.get(targetClassId)?.class_name || 'target class' : '';
      const summary =
        mode === 'ARCHIVE'
          ? `Archived ${res.archived_count} student(s) from ${sourceLabel} (${res.excluded_count} retained). Historical exam results remain preserved.`
          : `Promoted ${res.promoted_count} student(s) from ${sourceLabel} to ${targetLabel}${
              res.skipped_conflicts.length > 0
                ? ` (${res.skipped_conflicts.length} skipped due to roll number conflict)`
                : ''
            }${res.excluded_count > 0 ? ` · ${res.excluded_count} kept in current class` : ''}.`;
      onCompleted(summary, res);
      if (res.skipped_conflicts.length === 0) {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process class rollover.');
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Class Promotion &amp; Session Rollover</h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Promote an active class to the next year or archive graduating students. Previous examination marks are preserved.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close promote class modal"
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

          {result && result.skipped_conflicts.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 space-y-2">
              <p className="text-xs font-semibold text-amber-900">
                Promoted {result.promoted_count} student(s). {result.skipped_conflicts.length} skipped due to roll number conflicts:
              </p>
              <ul className="text-xs text-amber-800 space-y-1 max-h-32 overflow-y-auto font-mono">
                {result.skipped_conflicts.map((c) => (
                  <li key={`${c.roll_no}-${c.student_name}`}>
                    Roll {c.roll_no} · {c.student_name} — {c.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Action Mode */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setMode('PROMOTE');
                setResult(null);
              }}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === 'PROMOTE'
                  ? 'border-[#0F294A] bg-[#0F294A] text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <ArrowRightCircle className="h-4 w-4 shrink-0" />
              Promote to Next Class
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('ARCHIVE');
                setResult(null);
              }}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === 'ARCHIVE'
                  ? 'border-amber-700 bg-amber-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Archive className="h-4 w-4 shrink-0" />
              Archive Graduating Class
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Source Class *</label>
              <select
                required
                value={sourceClassId}
                onChange={(e) => {
                  setSourceClassId(e.target.value);
                  setTargetClassId('');
                  setExcludedIds(new Set());
                  setResult(null);
                }}
                className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select Class</option>
                {classes.map((c) => (
                  <option key={c.class_id} value={c.class_id}>
                    {c.class_name} (Year {c.year_level})
                  </option>
                ))}
              </select>
            </div>

            {mode === 'PROMOTE' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Target Class *</label>
                <select
                  required
                  value={targetClassId}
                  onChange={(e) => setTargetClassId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select Target Class</option>
                  {targetClassOptions.map((c) => (
                    <option key={c.class_id} value={c.class_id}>
                      {c.class_name} (Year {c.year_level})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Archive Effect</label>
                <div className="min-h-[40px] flex items-center px-3 py-2 text-xs text-slate-600 rounded-lg border border-slate-200 bg-slate-50">
                  Marks selected students inactive without deleting results.
                </div>
              </div>
            )}
          </div>

          {mode === 'PROMOTE' ? (
            <div className="max-w-xs">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Updated Admission / Session Year (Optional)
              </label>
              <input
                type="text"
                value={admissionYear}
                onChange={(e) => setAdmissionYear(e.target.value)}
                placeholder="Leave blank to keep existing"
                className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          ) : null}

          {/* Student Inclusion / Exclusion Table */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="relative flex-1 max-w-xs">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter roll no or name to exclude..."
                  className="w-full min-h-[34px] pl-8 pr-2.5 py-1 text-xs border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-600">
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {selectedCount} / {sourceStudents.length} selected
                </span>
                <button
                  type="button"
                  onClick={() => handleSelectAllVisible(true)}
                  className="font-medium text-[#0F294A] hover:underline whitespace-nowrap"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectAllVisible(false)}
                  className="font-medium text-slate-600 hover:underline whitespace-nowrap"
                >
                  Clear
                </button>
              </div>
            </div>

            {sourceStudents.length === 0 ? (
              <p className="p-4 text-xs text-slate-500 text-center">
                No active students found in this class.
              </p>
            ) : (
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                {filteredSourceStudents.map((st) => {
                  const included = !excludedIds.has(st.student_id);
                  return (
                    <label
                      key={st.student_id}
                      className={`flex items-center gap-3 px-3.5 py-2 text-xs cursor-pointer transition-colors ${
                        included ? 'bg-white hover:bg-slate-50' : 'bg-slate-50/70 text-slate-500'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={included}
                        onChange={() => toggleExclude(st.student_id)}
                        className="rounded border-slate-300"
                      />
                      <span className="font-mono tabular-nums font-semibold text-slate-800 w-20 shrink-0">
                        {st.roll_no}
                      </span>
                      <span className="flex-1 min-w-0 truncate">
                        <span className="font-medium text-slate-900">{st.student_name}</span>
                        {st.father_name ? (
                          <span className="text-slate-500"> · S/O {st.father_name}</span>
                        ) : null}
                      </span>
                      <span className="text-[11px] font-medium shrink-0">
                        {included ? (mode === 'ARCHIVE' ? 'Archive' : 'Promote') : 'Keep'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {result ? 'Close' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting || selectedCount === 0}
              className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap ${
                mode === 'ARCHIVE'
                  ? 'bg-amber-700 hover:bg-amber-800'
                  : 'bg-[#0F294A] hover:bg-[#1a3d6b]'
              }`}
            >
              {submitting
                ? mode === 'ARCHIVE'
                  ? 'Archiving...'
                  : 'Promoting...'
                : mode === 'ARCHIVE'
                  ? `Archive ${selectedCount} Student(s)`
                  : `Promote ${selectedCount} Student(s)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
