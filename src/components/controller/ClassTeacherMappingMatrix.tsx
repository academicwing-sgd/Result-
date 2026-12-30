import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Eraser,
  Loader2,
  Search,
  Send,
  Trash2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ButtonProgressFill } from '../common/ActionProgressBar';
import {
  buildMappingMatrixModel,
  computeAutoFillSuggestions,
  rankTeachersForSubject,
  type MatrixCellData,
  type RankedTeacherOption,
} from '../../utils/mappingMatrix';
import type {
  AcademicSchemeStreamKey,
  ClassRecord,
  ControllerTeacherRecord,
  StudentRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../../types/domain';

interface ClassTeacherMappingMatrixProps {
  teachers: ControllerTeacherRecord[];
  classes: ClassRecord[];
  subjects: SubjectRecord[];
  students: StudentRecord[];
  assignments: TeacherAssignmentRecord[];
  academicSession: string;
  onSessionChange: (nextSession: string) => void;
  getClassDisplayName: (classId: string, fallback: string) => string;
  onInspectAssignment: (assignment: TeacherAssignmentRecord) => void;
  onDeleteAssignment?: (assignment: TeacherAssignmentRecord) => void;
  onAssigned: (summary: string) => void;
  onError: (msg: string) => void;
}

type CellStatusFilter = 'ALL' | 'OPEN' | 'STAGED' | 'ASSIGNED';

export function ClassTeacherMappingMatrix({
  teachers,
  classes,
  subjects,
  students,
  assignments,
  academicSession,
  onSessionChange,
  getClassDisplayName,
  onInspectAssignment,
  onDeleteAssignment,
  onAssigned,
  onError,
}: ClassTeacherMappingMatrixProps) {
  const activeTeachers = useMemo(
    () => teachers.filter((t) => t.is_active),
    [teachers]
  );
  const activeStudents = useMemo(
    () => students.filter((s) => s.is_active !== false),
    [students]
  );
  const classById = useMemo(
    () => new Map(classes.map((c) => [c.class_id, c])),
    [classes]
  );
  const subjectById = useMemo(
    () => new Map(subjects.map((s) => [s.subject_id, s])),
    [subjects]
  );
  const teacherById = useMemo(
    () => new Map(activeTeachers.map((t) => [t.teacher_id, t])),
    [activeTeachers]
  );

  // Count students per year so Part-I / Part-II auto-defaults intelligently
  const yearCounts = useMemo(() => {
    let y1 = 0;
    let y2 = 0;
    for (const st of activeStudents) {
      const yr = classById.get(st.class_id)?.year_level ?? st.year_level;
      if (yr === 2) y2 += 1;
      else y1 += 1;
    }
    return { y1, y2 };
  }, [activeStudents, classById]);

  const [yearFilter, setYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [yearInitialized, setYearInitialized] = useState(false);
  useEffect(() => {
    if (yearInitialized || activeStudents.length === 0) return;
    if (yearCounts.y1 > 0 && yearCounts.y2 === 0) setYearFilter('1');
    else if (yearCounts.y2 > 0 && yearCounts.y1 === 0) setYearFilter('2');
    setYearInitialized(true);
  }, [activeStudents.length, yearCounts.y1, yearCounts.y2, yearInitialized]);

  const [streamFilter, setStreamFilter] = useState<'ALL' | AcademicSchemeStreamKey>('ALL');
  const [statusFilter, setStatusFilter] = useState<CellStatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [matchedOnly, setMatchedOnly] = useState(false);
  const [staged, setStaged] = useState<Record<string, string>>({});
  const [autoFillNote, setAutoFillNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number } | null>(null);

  // Full unfiltered-by-stream model for discovering available stream options
  const allStreamsModel = useMemo(
    () =>
      buildMappingMatrixModel({
        students,
        classes,
        subjects,
        assignments,
        academicSession,
        yearFilter,
        streamFilter: 'ALL',
        getClassDisplayName,
      }),
    [students, classes, subjects, assignments, academicSession, yearFilter, getClassDisplayName]
  );

  const availableStreams = useMemo(() => {
    const seen = new Map<AcademicSchemeStreamKey, { key: AcademicSchemeStreamKey; label: string; count: number }>();
    for (const col of allStreamsModel.columns) {
      const existing = seen.get(col.streamKey);
      if (existing) {
        existing.count += 1;
      } else {
        seen.set(col.streamKey, {
          key: col.streamKey,
          label: col.streamShortLabel,
          count: 1,
        });
      }
    }
    return Array.from(seen.values());
  }, [allStreamsModel.columns]);

  // Reset stream filter if selected stream disappeared after year change
  useEffect(() => {
    if (
      streamFilter !== 'ALL' &&
      availableStreams.length > 0 &&
      !availableStreams.some((s) => s.key === streamFilter)
    ) {
      setStreamFilter('ALL');
    }
  }, [availableStreams, streamFilter]);

  const matrixModel = useMemo(() => {
    if (streamFilter === 'ALL') return allStreamsModel;
    return buildMappingMatrixModel({
      students,
      classes,
      subjects,
      assignments,
      academicSession,
      yearFilter,
      streamFilter,
      getClassDisplayName,
    });
  }, [
    streamFilter,
    allStreamsModel,
    students,
    classes,
    subjects,
    assignments,
    academicSession,
    yearFilter,
    getClassDisplayName,
  ]);

  // Lookup map for all active cells in the current model (used when saving staged batch)
  const cellLookup = useMemo(() => {
    const map = new Map<string, MatrixCellData>();
    for (const row of matrixModel.rows) {
      for (const col of matrixModel.columns) {
        const cell = row.cells[col.key];
        if (cell) map.set(cell.key, cell);
      }
    }
    return map;
  }, [matrixModel]);

  // Live staged workload per teacher so dropdowns show balanced load counts
  const stagedLoadByTeacher = useMemo(() => {
    const map = new Map<string, number>();
    for (const [cellKey, teacherId] of Object.entries(staged)) {
      if (!teacherId) continue;
      const cell = cellLookup.get(cellKey);
      if (!cell || cell.isAssigned || !cell.isRelevant) continue;
      map.set(teacherId, (map.get(teacherId) || 0) + 1);
    }
    return map;
  }, [staged, cellLookup]);

  // Pre-rank teachers per subject row
  const rankedBySubject = useMemo(() => {
    const map = new Map<
      string,
      { matched: RankedTeacherOption[]; others: RankedTeacherOption[]; all: RankedTeacherOption[] }
    >();
    for (const row of matrixModel.rows) {
      const sub = subjectById.get(row.subjectId);
      if (!sub) continue;
      const ranked = rankTeachersForSubject(sub, activeTeachers, assignments, stagedLoadByTeacher);
      const matched = ranked.filter((r) => r.score >= 1);
      const others = ranked.filter((r) => r.score === 0);
      map.set(row.subjectId, { matched, others, all: ranked });
    }
    return map;
  }, [matrixModel.rows, subjectById, activeTeachers, assignments, stagedLoadByTeacher]);

  // Staged summary metrics strictly for currently visible/valid open cells
  const stagedEntries = useMemo(() => {
    const list: Array<{ cell: MatrixCellData; teacherId: string; subjectName: string; colLabel: string }> = [];
    for (const [cellKey, teacherId] of Object.entries(staged)) {
      if (!teacherId) continue;
      const cell = cellLookup.get(cellKey);
      if (!cell || !cell.isRelevant || cell.isAssigned) continue;
      const sub = subjectById.get(cell.subjectId);
      const col = matrixModel.columns.find((c) => c.key === cell.columnKey);
      list.push({
        cell,
        teacherId,
        subjectName: sub?.subject_name || cell.subjectId,
        colLabel: col ? `${col.className} (${col.sectionLabel})` : cell.columnKey,
      });
    }
    return list;
  }, [staged, cellLookup, subjectById, matrixModel.columns]);

  const stagedStats = useMemo(() => {
    const teacherSet = new Set<string>();
    const sectionSet = new Set<string>();
    let totalStudents = 0;
    for (const item of stagedEntries) {
      teacherSet.add(item.teacherId);
      sectionSet.add(item.cell.columnKey);
      totalStudents += item.cell.totalMatching;
    }
    return {
      count: stagedEntries.length,
      teacherCount: teacherSet.size,
      sectionCount: sectionSet.size,
      studentSlots: totalStudents,
    };
  }, [stagedEntries]);

  // Filter rows and columns based on search and cell status filter
  const { visibleColumns, visibleRows } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const colsMatchingSearch = q
      ? matrixModel.columns.filter(
          (col) =>
            col.className.toLowerCase().includes(q) ||
            col.sectionLabel.toLowerCase().includes(q) ||
            col.streamShortLabel.toLowerCase().includes(q)
        )
      : [];

    const filteredRows = matrixModel.rows.filter((row) => {
      if (q) {
        const subMatch =
          row.subjectName.toLowerCase().includes(q) ||
          row.subjectCode.toLowerCase().includes(q);
        const teacherMatch = Object.values(row.cells).some((cell) => {
          if (cell.primaryAssignment?.teacher_name.toLowerCase().includes(q)) return true;
          const sid = staged[cell.key];
          if (sid && teacherById.get(sid)?.full_name.toLowerCase().includes(q)) return true;
          return false;
        });
        const rankedMatch = (rankedBySubject.get(row.subjectId)?.matched || []).some(
          (r) =>
            r.teacher.full_name.toLowerCase().includes(q) ||
            (r.teacher.department || '').toLowerCase().includes(q)
        );
        if (!subMatch && !teacherMatch && !rankedMatch && colsMatchingSearch.length === 0) {
          return false;
        }
      }

      if (statusFilter === 'OPEN') {
        return row.openCellCount > 0;
      }
      if (statusFilter === 'STAGED') {
        return Object.values(row.cells).some(
          (c) => c.isRelevant && !c.isAssigned && Boolean(staged[c.key])
        );
      }
      if (statusFilter === 'ASSIGNED') {
        return row.assignedCellCount > 0;
      }
      return true;
    });

    let filteredCols =
      q && colsMatchingSearch.length > 0 ? colsMatchingSearch : matrixModel.columns;

    if (statusFilter === 'OPEN') {
      filteredCols = filteredCols.filter((col) =>
        filteredRows.some((row) => {
          const c = row.cells[col.key];
          return c && c.isRelevant && !c.isAssigned;
        })
      );
    } else if (statusFilter === 'STAGED') {
      filteredCols = filteredCols.filter((col) =>
        filteredRows.some((row) => {
          const c = row.cells[col.key];
          return c && c.isRelevant && !c.isAssigned && Boolean(staged[c.key]);
        })
      );
    } else if (statusFilter === 'ASSIGNED') {
      filteredCols = filteredCols.filter((col) =>
        filteredRows.some((row) => {
          const c = row.cells[col.key];
          return c && c.isRelevant && c.isAssigned;
        })
      );
    }

    return { visibleColumns: filteredCols, visibleRows: filteredRows };
  }, [matrixModel, searchQuery, statusFilter, staged, teacherById, rankedBySubject]);

  function setCellTeacher(cellKey: string, teacherId: string) {
    setAutoFillNote(null);
    setStaged((prev) => {
      const next = { ...prev };
      if (!teacherId) delete next[cellKey];
      else next[cellKey] = teacherId;
      return next;
    });
  }

  function fillSubjectRow(subjectId: string, teacherId: string) {
    if (!teacherId) return;
    const row = matrixModel.rows.find((r) => r.subjectId === subjectId);
    if (!row) return;
    let filled = 0;
    setStaged((prev) => {
      const next = { ...prev };
      for (const col of visibleColumns) {
        const cell = row.cells[col.key];
        if (!cell || !cell.isRelevant || cell.isAssigned) continue;
        next[cell.key] = teacherId;
        filled += 1;
      }
      return next;
    });
    const tName = teacherById.get(teacherId)?.full_name || 'teacher';
    setAutoFillNote(
      filled > 0
        ? `Staged ${tName} across ${filled} open section(s) of ${row.subjectName}. Review and click Assign Now.`
        : `No open sections remaining for ${row.subjectName} in the current filter.`
    );
  }

  function handleAutoFillOpen() {
    onError('');
    const result = computeAutoFillSuggestions({
      model: matrixModel,
      subjects,
      teachers: activeTeachers,
      assignments,
      existingStaged: staged,
      minScore: 2,
    });
    if (result.addedCount === 0) {
      // Fallback pass: allow partial token match (score >= 1) only if no strong match filled anything
      const relaxed = computeAutoFillSuggestions({
        model: matrixModel,
        subjects,
        teachers: activeTeachers,
        assignments,
        existingStaged: staged,
        minScore: 1,
      });
      if (relaxed.addedCount === 0) {
        setAutoFillNote(
          matrixModel.stats.openSlots === 0
            ? 'Every relevant class and section already has an assigned teacher.'
            : 'No automatic department matches found for the remaining open cells. Pick teachers directly inside each cell or add their subject under Department in Faculty Directory.'
        );
        return;
      }
      setStaged((prev) => ({ ...prev, ...relaxed.suggestions }));
      setAutoFillNote(
        `Staged ${relaxed.addedCount} mapping(s) using related department titles. ${
          relaxed.unmatchedCount > 0 ? `${relaxed.unmatchedCount} open cell(s) still need manual selection.` : ''
        } Review before saving.`
      );
      return;
    }

    setStaged((prev) => ({ ...prev, ...result.suggestions }));
    setAutoFillNote(
      `Auto-staged ${result.addedCount} open mapping(s) using faculty departments and assignment history (balanced by workload).${
        result.unmatchedCount > 0
          ? ` ${result.unmatchedCount} open cell(s) had no matching faculty and remain open.`
          : ''
      }`
    );
  }

  function handleClearStaged() {
    setStaged({});
    setAutoFillNote(null);
  }

  async function handleBatchAssign() {
    if (stagedEntries.length === 0) return;
    if (!academicSession.trim()) {
      onError('Academic session is required before assigning.');
      return;
    }

    setSaving(true);
    setSaveProgress({ done: 0, total: stagedEntries.length });
    onError('');
    setAutoFillNote(null);

    let created = 0;
    const errors: string[] = [];
    const succeededKeys = new Set<string>();
    const sessionTrim = academicSession.trim();

    // Small controlled batches of 3 stay fast on SQLite and avoid lock contention on Google Sheets
    for (let i = 0; i < stagedEntries.length; i += 3) {
      const chunk = stagedEntries.slice(i, i + 3);
      const results = await Promise.allSettled(
        chunk.map((item) =>
          apiClient.createTeacherAssignment({
            teacher_id: item.teacherId,
            class_id: item.cell.classId,
            subject_id: item.cell.subjectId,
            academic_session: sessionTrim,
            section_name: item.cell.sectionValue,
            is_active: true,
          })
        )
      );
      results.forEach((res, idx) => {
        const item = chunk[idx];
        if (res.status === 'fulfilled') {
          created += 1;
          succeededKeys.add(item.cell.key);
        } else {
          const reason = res.reason instanceof Error ? res.reason.message : 'Failed';
          errors.push(`${item.subjectName} · ${item.colLabel}: ${reason}`);
        }
      });
      setSaveProgress({
        done: Math.min(i + chunk.length, stagedEntries.length),
        total: stagedEntries.length,
      });
    }

    setSaving(false);
    setSaveProgress(null);

    if (succeededKeys.size > 0) {
      setStaged((prev) => {
        const next = { ...prev };
        for (const k of succeededKeys) delete next[k];
        return next;
      });
    }

    if (created > 0) {
      const errSuffix =
        errors.length > 0 ? ` (${errors.length} could not be saved: ${errors[0]})` : '';
      onAssigned(
        `Assigned ${created} class-section mapping(s) across ${stagedStats.teacherCount} teacher(s) in one batch.${errSuffix}`
      );
    } else if (errors.length > 0) {
      onError(errors[0]);
    }
  }

  function renderTeacherOptions(subjectId: string) {
    const info = rankedBySubject.get(subjectId);
    if (!info) return null;
    const { matched, others } = info;

    return (
      <>
        {matched.length > 0 ? (
          <optgroup label="Matched Faculty">
            {matched.map((r) => (
              <option key={r.teacher.teacher_id} value={r.teacher.teacher_id}>
                {r.teacher.full_name}
                {r.activeLoadCount > 0 ? ` (${r.activeLoadCount} sec)` : ''}
              </option>
            ))}
          </optgroup>
        ) : null}
        {!matchedOnly && others.length > 0 ? (
          <optgroup label={matched.length > 0 ? 'Other Faculty' : 'All Active Faculty'}>
            {others.map((r) => (
              <option key={r.teacher.teacher_id} value={r.teacher.teacher_id}>
                {r.teacher.full_name}
                {r.teacher.department ? ` · ${r.teacher.department}` : ''}
                {r.activeLoadCount > 0 ? ` (${r.activeLoadCount})` : ''}
              </option>
            ))}
          </optgroup>
        ) : null}
      </>
    );
  }

  if (activeStudents.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center space-y-2">
        <Users className="h-6 w-6 text-slate-400 mx-auto" />
        <p className="text-sm font-semibold text-slate-800">No students uploaded yet</p>
        <p className="text-xs text-slate-600 max-w-md mx-auto">
          Upload your Part-I / Part-II student list in the <strong>Students</strong> tab first. This matrix will automatically build columns for every real class and section and rows for every enrolled subject.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Coverage Summary Strip (unboxed hairline metrics) */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <div>
            <span className="text-slate-500">Sections</span>
            <span className="ml-2 font-mono font-semibold text-slate-900 tabular-nums">
              {matrixModel.stats.totalSections}
            </span>
          </div>
          <div className="h-4 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />
          <div>
            <span className="text-slate-500">Subject Slots</span>
            <span className="ml-2 font-mono font-semibold text-slate-900 tabular-nums">
              {matrixModel.stats.totalRelevantSlots}
            </span>
          </div>
          <div className="h-4 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />
          <div>
            <span className="text-slate-500">Assigned</span>
            <span className="ml-2 font-mono font-semibold text-[#15803D] tabular-nums">
              {matrixModel.stats.assignedSlots}
            </span>
          </div>
          <div className="h-4 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />
          <div>
            <span className="text-slate-500">Open</span>
            <span className="ml-2 font-mono font-semibold text-amber-700 tabular-nums">
              {matrixModel.stats.openSlots}
            </span>
          </div>
          {stagedStats.count > 0 ? (
            <>
              <div className="h-4 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />
              <div>
                <span className="text-slate-500">Staged</span>
                <span className="ml-2 font-mono font-semibold text-[#0F294A] tabular-nums">
                  {stagedStats.count}
                </span>
              </div>
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={matchedOnly}
              onChange={(e) => setMatchedOnly(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#0F294A]"
            />
            Hide unmatched faculty
          </label>

          <button
            type="button"
            onClick={handleAutoFillOpen}
            disabled={saving || matrixModel.stats.openSlots === 0 || activeTeachers.length === 0}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A]"
          >
            <Wand2 className="h-3.5 w-3.5" />
            Auto-Fill Open ({matrixModel.stats.openSlots})
          </button>

          {stagedStats.count > 0 ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleBatchAssign()}
              className="relative overflow-hidden min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-75 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
            >
              {saving ? (
                <ButtonProgressFill
                  percent={
                    saveProgress && saveProgress.total > 0
                      ? (saveProgress.done / saveProgress.total) * 100
                      : null
                  }
                  tone="green"
                />
              ) : null}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {saveProgress
                      ? `Saving ${saveProgress.done}/${saveProgress.total}...`
                      : 'Saving...'}
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    {`Assign ${stagedStats.count} Mapping${stagedStats.count === 1 ? '' : 's'}`}
                  </>
                )}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter subject, faculty, class, or section..."
            aria-label="Filter mapping matrix"
            className="w-full min-h-[38px] pl-9 pr-8 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0F294A]"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear matrix search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Status segmented filter */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            {([
              ['ALL', 'All'],
              ['OPEN', 'Open'],
              ['STAGED', `Staged (${stagedStats.count})`],
              ['ASSIGNED', 'Assigned'],
            ] as Array<[CellStatusFilter, string]>).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === val
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value as 'ALL' | '1' | '2')}
            aria-label="Filter by academic year"
            className="min-h-[38px] px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-[#0F294A]"
          >
            <option value="ALL">All Years ({activeStudents.length})</option>
            <option value="1">Part-I ({yearCounts.y1})</option>
            <option value="2">Part-II ({yearCounts.y2})</option>
          </select>

          {availableStreams.length > 1 ? (
            <select
              value={streamFilter}
              onChange={(e) => setStreamFilter(e.target.value as 'ALL' | AcademicSchemeStreamKey)}
              aria-label="Filter by class stream"
              className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              <option value="ALL">All Streams ({allStreamsModel.columns.length})</option>
              {availableStreams.map((st) => (
                <option key={st.key} value={st.key}>
                  {st.label} ({st.count})
                </option>
              ))}
            </select>
          ) : null}

          <input
            type="text"
            value={academicSession}
            onChange={(e) => onSessionChange(e.target.value)}
            placeholder="2026-2027"
            aria-label="Academic session"
            className="w-[104px] min-h-[38px] px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
          />
        </div>
      </div>

      {/* Warning for students without enrolled subjects */}
      {matrixModel.stats.totalEmptySubjectStudents > 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong>{matrixModel.stats.totalEmptySubjectStudents} student(s)</strong> have blank subjects in this view. They are counted as fallback entries (marked <em>+blank</em>) until their subjects are updated in the Students tab.
          </span>
        </div>
      ) : null}

      {/* Plain feedback from Auto-Fill or Row Fill */}
      {autoFillNote ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700 flex items-center justify-between gap-3">
          <span>{autoFillNote}</span>
          <button
            type="button"
            onClick={() => setAutoFillNote(null)}
            aria-label="Dismiss note"
            className="text-slate-400 hover:text-slate-700 shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Interactive Mapping Matrix Grid */}
      {visibleColumns.length === 0 || visibleRows.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-6 text-center text-xs text-slate-600">
          {statusFilter === 'STAGED'
            ? 'No mappings are staged yet. Use Auto-Fill Open or choose a teacher in any open cell.'
            : statusFilter === 'OPEN'
              ? 'All relevant class and section slots in this view are already assigned.'
              : 'No classes, sections, or subjects match your current filter.'}
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="sticky left-0 z-20 bg-slate-50 min-w-[230px] max-w-[270px] px-3.5 py-3 text-xs font-semibold text-slate-700 border-r border-slate-200">
                  Subject &amp; Quick Row Fill
                </th>
                {visibleColumns.map((col) => (
                  <th
                    key={col.key}
                    className="min-w-[168px] px-3 py-2.5 text-left align-top border-r border-slate-200 last:border-r-0"
                  >
                    <p className="text-xs font-semibold text-slate-900 truncate" title={col.className}>
                      {col.streamShortLabel !== 'Other' ? col.streamShortLabel : col.className}
                      <span className="font-normal text-slate-500"> · {col.sectionLabel}</span>
                    </p>
                    <p className="mt-0.5 text-[11px] font-normal text-slate-500 font-mono tabular-nums">
                      Part-{col.yearLevel === 2 ? 'II' : 'I'} · {col.studentCount} st
                      {col.emptySubjectStudentCount > 0 ? (
                        <span className="text-amber-700"> (+{col.emptySubjectStudentCount} blank)</span>
                      ) : null}
                    </p>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {visibleRows.map((row) => {
                const rankInfo = rankedBySubject.get(row.subjectId);
                const matchedCount = rankInfo?.matched.length || 0;
                const openInVisibleCols = visibleColumns.filter((col) => {
                  const c = row.cells[col.key];
                  return c && c.isRelevant && !c.isAssigned;
                }).length;

                return (
                  <tr key={row.subjectId} className="hover:bg-slate-50/40">
                    <td className="sticky left-0 z-10 bg-white px-3.5 py-2.5 align-top border-r border-slate-200">
                      <p className="font-semibold text-slate-900 leading-snug">
                        {row.subjectName}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                        {row.subjectCode} · {row.assignedCellCount}/{row.relevantCellCount} mapped · {row.totalStudents} st
                      </p>
                      {openInVisibleCols > 0 ? (
                        <select
                          value=""
                          onChange={(e) => fillSubjectRow(row.subjectId, e.target.value)}
                          aria-label={`Fill all open sections of ${row.subjectName}`}
                          className="mt-1.5 w-full min-h-[30px] px-2 py-1 text-[11px] border border-slate-200 rounded bg-slate-50 text-slate-700 hover:border-[#0F294A] focus:outline-none focus:border-[#0F294A]"
                        >
                          <option value="">
                            Fill {openInVisibleCols} open section{openInVisibleCols === 1 ? '' : 's'}
                            {matchedCount > 0 ? ` (${matchedCount} matched)` : '...'}
                          </option>
                          {renderTeacherOptions(row.subjectId)}
                        </select>
                      ) : (
                        <p className="mt-1 text-[11px] text-[#15803D] inline-flex items-center gap-1">
                          <Check className="h-3 w-3" />
                          All sections assigned
                        </p>
                      )}
                    </td>

                    {visibleColumns.map((col) => {
                      const cell = row.cells[col.key];
                      if (!cell || !cell.isRelevant) {
                        return (
                          <td
                            key={col.key}
                            className="px-3 py-2.5 align-middle text-center text-slate-300 bg-slate-50/50 border-r border-slate-200 last:border-r-0 select-none"
                            title="No students in this section are enrolled in this subject"
                          >
                            —
                          </td>
                        );
                      }

                      if (cell.isAssigned && cell.primaryAssignment) {
                        const a = cell.primaryAssignment;
                        return (
                          <td
                            key={col.key}
                            className="px-2.5 py-2 align-top bg-emerald-50/45 border-r border-slate-200 last:border-r-0"
                          >
                            <div className="flex items-start justify-between gap-1">
                              <button
                                type="button"
                                onClick={() => onInspectAssignment(a)}
                                title="Click to view exact enrolled students on this teacher's sheet"
                                className="flex-1 min-w-0 text-left rounded px-1.5 py-1 hover:bg-emerald-100/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
                              >
                                <p className="font-semibold text-[#166534] truncate">
                                  {a.teacher_name}
                                </p>
                                <p className="text-[11px] text-slate-600 font-mono tabular-nums mt-0.5">
                                  {cell.enrolledCount} st
                                  {cell.emptyFallbackCount > 0 ? ` +${cell.emptyFallbackCount}b` : ''}
                                  {cell.isCoveredByAll ? ' · All sec' : ''}
                                  {cell.existingAssignments.length > 1
                                    ? ` · +${cell.existingAssignments.length - 1} more`
                                    : ''}
                                </p>
                              </button>
                              {onDeleteAssignment ? (
                                <button
                                  type="button"
                                  onClick={() => onDeleteAssignment(a)}
                                  title={`Permanently delete assignment from ${a.teacher_name}`}
                                  aria-label={`Delete ${row.subjectName} assignment for ${a.teacher_name}`}
                                  className="mt-0.5 p-1.5 rounded text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                            </div>
                          </td>
                        );
                      }

                      const stagedTeacherId = staged[cell.key] || '';
                      const isStaged = Boolean(stagedTeacherId);

                      return (
                        <td
                          key={col.key}
                          className={`px-2.5 py-2 align-top border-r border-slate-200 last:border-r-0 ${
                            isStaged ? 'bg-[#0F294A]/[0.04]' : 'bg-white'
                          }`}
                        >
                          <div className="flex items-center gap-1">
                            <select
                              value={stagedTeacherId}
                              onChange={(e) => setCellTeacher(cell.key, e.target.value)}
                              aria-label={`${row.subjectName} for ${col.className} ${col.sectionLabel}`}
                              className={`w-full min-h-[34px] px-2 py-1 text-[11px] rounded border transition-colors focus:outline-none focus:ring-1 focus:ring-[#0F294A] ${
                                isStaged
                                  ? 'border-[#0F294A] bg-white font-semibold text-[#0F294A]'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                              }`}
                            >
                              <option value="">
                                {matchedCount > 0 ? 'Select matched...' : 'Assign teacher...'}
                              </option>
                              {renderTeacherOptions(row.subjectId)}
                            </select>
                            {isStaged ? (
                              <button
                                type="button"
                                onClick={() => setCellTeacher(cell.key, '')}
                                aria-label="Remove staged teacher"
                                className="p-1 text-slate-400 hover:text-red-700 shrink-0"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                          <p className="mt-1 px-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                            {cell.enrolledCount} enrolled
                            {cell.emptyFallbackCount > 0 ? (
                              <span className="text-amber-700"> +{cell.emptyFallbackCount} blank</span>
                            ) : null}
                          </p>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Bottom Batch Review Bar (visible when ≥ 1 mapping is staged) */}
      {stagedStats.count > 0 ? (
        <div className="rounded-lg border border-[#0F294A]/25 bg-slate-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-xs text-slate-700">
            <span className="font-semibold text-[#0F294A]">
              {stagedStats.count} mapping{stagedStats.count === 1 ? '' : 's'} ready
            </span>
            <span className="text-slate-500 mx-1.5">·</span>
            <span className="font-mono tabular-nums">{stagedStats.teacherCount} teacher(s)</span>
            <span className="text-slate-500 mx-1.5">·</span>
            <span className="font-mono tabular-nums">{stagedStats.sectionCount} section(s)</span>
            <span className="text-slate-500 mx-1.5">·</span>
            <span className="font-mono tabular-nums">{stagedStats.studentSlots} student-subject slots</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={handleClearStaged}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              <Eraser className="h-3.5 w-3.5" />
              Clear Staged
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleBatchAssign()}
              className="relative overflow-hidden min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-75 whitespace-nowrap"
            >
              {saving ? (
                <ButtonProgressFill
                  percent={
                    saveProgress && saveProgress.total > 0
                      ? (saveProgress.done / saveProgress.total) * 100
                      : null
                  }
                  tone="green"
                />
              ) : null}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {saveProgress
                      ? `Assigning ${saveProgress.done} of ${saveProgress.total}...`
                      : 'Assigning...'}
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    {`Assign ${stagedStats.count} Mapping${stagedStats.count === 1 ? '' : 's'} Now`}
                  </>
                )}
              </span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
