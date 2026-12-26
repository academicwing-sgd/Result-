import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus, RefreshCw, Search } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { apiClient } from '../../services/apiClient';
import {
  buildClassMergeModel,
  getClassMergeScopeForUser,
  OFFERED_CLASSES_EVENT,
  readCollegeClassMergePrefs,
  type CollegeClassMergePrefs,
} from '../../utils/collegeClassesFilter';
import { VirtualTableBody } from '../common/VirtualTable';
import type {
  ClassRecord,
  StudentProgressComparisonResponse,
  StudentProgressRow,
} from '../../types/domain';

interface StudentProgressPanelProps {
  collegeId?: string;
  showCollegeColumn?: boolean;
}

function ProgressSparkline({ values }: { values: Array<number | null> }) {
  const numeric = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (numeric.length < 2) {
    return <span className="text-[11px] text-slate-400">—</span>;
  }
  const width = 64;
  const height = 20;
  const pad = 2;
  const min = Math.max(0, Math.min(...numeric) - 5);
  const max = Math.min(100, Math.max(...numeric) + 5);
  const span = Math.max(10, max - min);

  const pts = numeric.map((v, idx) => {
    const x = pad + (idx / (numeric.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const trendingUp = numeric[numeric.length - 1] >= numeric[0];
  const stroke = trendingUp ? '#15803D' : '#DC2626';

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="inline-block shrink-0" aria-hidden="true">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(' ')}
      />
      {(() => {
        const last = pts[pts.length - 1].split(',');
        return <circle cx={last[0]} cy={last[1]} r="2" fill={stroke} />;
      })()}
    </svg>
  );
}

function TrendDelta({ row }: { row: StudentProgressRow }) {
  if (row.delta_percentage === null || row.trend === 'SINGLE') {
    return <span className="text-xs text-slate-400">Single exam</span>;
  }
  const formatted = `${row.delta_percentage > 0 ? '+' : ''}${row.delta_percentage.toFixed(1)}%`;
  if (row.trend === 'UP') {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-mono tabular-nums font-semibold text-[#15803D]">
        <ArrowUpRight className="h-3.5 w-3.5" />
        {formatted}
      </span>
    );
  }
  if (row.trend === 'DOWN') {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-mono tabular-nums font-semibold text-red-700">
        <ArrowDownRight className="h-3.5 w-3.5" />
        {formatted}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-xs font-mono tabular-nums text-slate-600">
      <Minus className="h-3.5 w-3.5" />
      {formatted}
    </span>
  );
}

export function StudentProgressPanel({ collegeId, showCollegeColumn = false }: StudentProgressPanelProps) {
  const { user } = useAuth();
  const mergeScope = getClassMergeScopeForUser(user);
  const [classMergePrefs, setClassMergePrefs] = useState<CollegeClassMergePrefs>(() =>
    readCollegeClassMergePrefs(mergeScope)
  );
  const [data, setData] = useState<StudentProgressComparisonResponse | null>(null);
  const [classId, setClassId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setClassMergePrefs(readCollegeClassMergePrefs(mergeScope));
    const onClassChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ collegeId?: string }>).detail;
      if (!detail?.collegeId || detail.collegeId === mergeScope) {
        setClassMergePrefs(readCollegeClassMergePrefs(mergeScope));
      }
    };
    window.addEventListener(OFFERED_CLASSES_EVENT, onClassChange);
    return () => window.removeEventListener(OFFERED_CLASSES_EVENT, onClassChange);
  }, [mergeScope]);

  const progressClassesAsRecords: ClassRecord[] = useMemo(
    () =>
      (data?.classes || []).map((c) => ({
        class_id: c.class_id,
        class_code: c.class_id,
        class_name: c.class_name,
        year_level: c.year_level,
        program_group: 'General',
        is_active: true,
        created_at: '',
      })),
    [data?.classes]
  );

  const classMergeModel = useMemo(
    () => buildClassMergeModel(progressClassesAsRecords, classMergePrefs, new Map()),
    [progressClassesAsRecords, classMergePrefs]
  );

  const classFilterOptions = useMemo(
    () => classMergeModel.deduplicateClasses(progressClassesAsRecords),
    [classMergeModel, progressClassesAsRecords]
  );

  const activeMergedMemberIds = useMemo(() => {
    if (!classId || !classMergeModel.enabled) return null;
    const ids = classMergeModel.getMemberIdsForClassId(classId);
    return ids.length > 1 ? new Set(ids) : null;
  }, [classId, classMergeModel]);

  async function loadProgress(selectedClassId: string) {
    setLoading(true);
    setError(null);
    try {
      const isMerged =
        Boolean(selectedClassId) &&
        classMergeModel.enabled &&
        classMergeModel.getMemberIdsForClassId(selectedClassId).length > 1;
      const res = await apiClient.getStudentProgressComparison({
        college_id: collegeId || undefined,
        class_id: isMerged ? undefined : selectedClassId || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load multi-exam progress trends.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProgress(classId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collegeId, classId]);

  const filteredStudents = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.students.filter((s) => {
      if (activeMergedMemberIds && !activeMergedMemberIds.has(s.class_id)) return false;
      if (!q) return true;
      const displayClass = classMergeModel.getDisplayName(s.class_id, s.class_name);
      return (
        s.roll_no.toLowerCase().includes(q) ||
        s.student_name.toLowerCase().includes(q) ||
        s.father_name.toLowerCase().includes(q) ||
        s.class_name.toLowerCase().includes(q) ||
        displayClass.toLowerCase().includes(q) ||
        s.college_name.toLowerCase().includes(q)
      );
    });
  }, [data, search, activeMergedMemberIds, classMergeModel]);

  const examColumns = data?.exams || [];

  const trendCounts = useMemo(() => {
    let up = 0;
    let down = 0;
    let flat = 0;
    for (const s of filteredStudents) {
      if (s.trend === 'UP') up += 1;
      else if (s.trend === 'DOWN') down += 1;
      else if (s.trend === 'FLAT') flat += 1;
    }
    return { up, down, flat };
  }, [filteredStudents]);

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[210px] max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search roll no, student, or class..."
              className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <select
            aria-label="Filter progress by class"
            value={
              classId
                ? classMergeModel.primaryClassIdByClassId.get(classId) || classId
                : ''
            }
            onChange={(e) => setClassId(e.target.value)}
            className="min-h-[40px] px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All Classes</option>
            {classFilterOptions.map((c) => (
              <option key={c.class_id} value={c.class_id}>
                {c.display_name} (Year {c.year_level})
                {c.is_merged ? ` · ${c.merged_count} merged` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadProgress(classId)}
            disabled={loading}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono tabular-nums">
          <span className="text-[#15803D]">Improved: {trendCounts.up}</span>
          <span aria-hidden="true">·</span>
          <span className="text-red-700">Declined: {trendCounts.down}</span>
          <span aria-hidden="true">·</span>
          <span>Steady: {trendCounts.flat}</span>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      {/* Exam Average Strip */}
      {examColumns.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {examColumns.map((ex) => (
            <div key={ex.exam_id} className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-600 truncate" title={ex.exam_title}>
                {ex.exam_title}
              </p>
              <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-[#0F294A]">
                {ex.average_percentage.toFixed(1)}%
              </p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                {ex.appeared_students} student(s) · {ex.academic_session}
              </p>
            </div>
          ))}
        </div>
      ) : null}

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500">Loading multi-exam student progress...</div>
      ) : examColumns.length === 0 || filteredStudents.length === 0 ? (
        <div className="border border-slate-200 rounded-lg p-6 text-center text-sm text-slate-600">
          No multi-exam student result entries are available yet for the selected filters.
        </div>
      ) : (
        <div
          ref={scrollRef}
          className={`overflow-auto border border-slate-200 rounded-lg ${filteredStudents.length > 40 ? 'max-h-[580px]' : ''}`}
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                <th className="py-3 px-3">Roll No</th>
                <th className="py-3 px-3">Student</th>
                {showCollegeColumn ? <th className="py-3 px-3">College</th> : null}
                <th className="py-3 px-3">Class</th>
                {examColumns.map((ex) => (
                  <th key={ex.exam_id} className="py-3 px-3 text-right whitespace-nowrap">
                    {ex.exam_code || ex.exam_title}
                  </th>
                ))}
                <th className="py-3 px-3 text-center">Trend</th>
                <th className="py-3 px-3 text-right">Delta</th>
              </tr>
            </thead>
            <VirtualTableBody
              items={filteredStudents}
              scrollRef={scrollRef}
              colSpan={(showCollegeColumn ? 6 : 5) + examColumns.length}
              estimateSize={54}
              virtualizeThreshold={40}
              className="divide-y divide-slate-100 bg-white"
              getRowKey={(s) => s.student_id}
              renderRow={(s) => {
                const series = examColumns.map((ex) => s.exams[ex.exam_id]?.percentage ?? null);
                return (
                  <tr key={s.student_id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {s.roll_no}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-slate-900">{s.student_name}</span>
                      {s.father_name ? (
                        <span className="block text-[11px] text-slate-500">{s.father_name}</span>
                      ) : null}
                    </td>
                    {showCollegeColumn ? (
                      <td className="py-2.5 px-3 text-slate-600 max-w-[180px] truncate" title={s.college_name}>
                        {s.college_name}
                      </td>
                    ) : null}
                    <td
                      className="py-2.5 px-3 text-slate-700 whitespace-nowrap"
                      title={
                        classMergeModel.getDisplayName(s.class_id, s.class_name) !== s.class_name
                          ? `Original record: ${s.class_name}`
                          : undefined
                      }
                    >
                      {classMergeModel.getDisplayName(s.class_id, s.class_name)}
                    </td>
                    {examColumns.map((ex) => {
                      const cell = s.exams[ex.exam_id];
                      if (!cell) {
                        return (
                          <td key={ex.exam_id} className="py-2.5 px-3 text-right font-mono text-slate-300">
                            —
                          </td>
                        );
                      }
                      const tone =
                        cell.overall_status === 'FAIL'
                          ? 'text-red-700'
                          : cell.overall_status === 'ABSENT'
                            ? 'text-amber-700'
                            : 'text-slate-900';
                      return (
                        <td
                          key={ex.exam_id}
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${tone}`}
                          title={`${cell.obtained_marks} / ${cell.max_marks} (${cell.overall_status})`}
                        >
                          <span className="font-semibold">{cell.percentage.toFixed(1)}%</span>
                          <span className="block text-[10px] text-slate-400">
                            {cell.obtained_marks}/{cell.max_marks}
                          </span>
                        </td>
                      );
                    })}
                    <td className="py-2.5 px-3 text-center">
                      <ProgressSparkline values={series} />
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <TrendDelta row={s} />
                    </td>
                  </tr>
                );
              }}
            />
          </table>
        </div>
      )}
    </div>
  );
}
