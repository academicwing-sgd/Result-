import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  RefreshCw,
  ScanSearch,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
  AcademicSchemeState,
  ClassRecord,
  ControllerMonitoringRow,
  ResultEntryDetailRow,
  StudentRecord,
  SubjectRecord,
  TeacherAssignmentRecord,
} from '../../types/domain';
import {
  readCachedAcademicScheme,
  writeCachedAcademicScheme,
} from '../../utils/academicScheme';
import {
  exportReadinessAuditExcel,
  runReadinessAudit,
  type ReadinessActionNav,
  type ReadinessAuditResult,
  type ReadinessCheckResult,
} from '../../utils/readinessAudit';

export interface ReadinessAuditPanelProps {
  examId?: string;
  examLabel?: string;
  collegeId?: string;
  collegeName?: string;
  /** Controller-only quick navigation to fix issues. Omit for District read-only audit. */
  onNavigate?: (navId: ReadinessActionNav) => void;
  /** Optional callback so parent view can show live readiness score badge. */
  onAuditComplete?: (audit: ReadinessAuditResult) => void;
  /** Render as a modal wrapper with close button (used by District Focal Person & Controller trigger). */
  isModal?: boolean;
  onClose?: () => void;
  /** Pre-loaded audit dataset optional override (avoids duplicate fetch when parent already fetched). */
  autoLoad?: boolean;
}

type AuditFilter = 'ALL' | 'CRITICAL' | 'WARNING' | 'PASS';

function verdictBadgeClasses(verdict: ReadinessAuditResult['verdict']): string {
  if (verdict === 'READY') {
    return 'bg-emerald-50 text-[#15803D] border-emerald-200';
  }
  if (verdict === 'BLOCKED') {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  return 'bg-amber-50 text-amber-900 border-amber-200';
}

function verdictLabel(verdict: ReadinessAuditResult['verdict']): string {
  if (verdict === 'READY') return 'Ready for Consolidation';
  if (verdict === 'BLOCKED') return 'Action Required Before Submit';
  return 'Needs Review';
}

export function ReadinessAuditPanel({
  examId,
  examLabel,
  collegeId,
  collegeName,
  onNavigate,
  onAuditComplete,
  isModal = false,
  onClose,
  autoLoad = true,
}: ReadinessAuditPanelProps) {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [assignments, setAssignments] = useState<TeacherAssignmentRecord[]>([]);
  const [monitoringRows, setMonitoringRows] = useState<ControllerMonitoringRow[]>([]);
  const [scheme, setScheme] = useState<AcademicSchemeState | null>(() => readCachedAcademicScheme());
  const [entriesMap, setEntriesMap] = useState<Map<string, ResultEntryDetailRow[]>>(new Map());
  const [deepScanPerformed, setDeepScanPerformed] = useState(false);

  const [loading, setLoading] = useState(false);
  const [deepScanning, setDeepScanning] = useState(false);
  const [deepScanProgress, setDeepScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const [filter, setFilter] = useState<AuditFilter>('ALL');
  const [search, setSearch] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setEntriesMap(new Map());
    setDeepScanPerformed(false);
    setDeepScanProgress(null);
    try {
      const [studentList, classList, subjectList, assignmentList, monitoringRes] = await Promise.all([
        apiClient.listCollegeStudents(collegeId ? { college_id: collegeId } : undefined),
        apiClient.listClasses(),
        apiClient.listSubjects(),
        apiClient.listTeacherAssignments(collegeId),
        apiClient.getControllerMonitoring(examId || undefined, collegeId),
      ]);

      let schemeState = readCachedAcademicScheme();
      try {
        const remote = await apiClient.getAcademicScheme();
        schemeState = remote;
        writeCachedAcademicScheme(remote);
      } catch {
        // Fallback to local cached scheme when live GAS doesn't expose the endpoint yet
      }

      setStudents(studentList);
      setClasses(classList);
      setSubjects(subjectList);
      setAssignments(assignmentList);
      setMonitoringRows(monitoringRes.rows || []);
      setScheme(schemeState);
      setLoadedOnce(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load examination records for readiness audit.');
    } finally {
      setLoading(false);
    }
  }, [examId, collegeId]);

  useEffect(() => {
    if (autoLoad) {
      void loadData();
    }
  }, [autoLoad, loadData]);

  const audit = useMemo(() => {
    if (!loadedOnce) return null;
    return runReadinessAudit({
      students,
      classes,
      subjects,
      assignments,
      monitoringRows,
      scheme,
      sheetEntriesBySubmissionId: entriesMap,
      deepScanPerformed,
    });
  }, [loadedOnce, students, classes, subjects, assignments, monitoringRows, scheme, entriesMap, deepScanPerformed]);

  useEffect(() => {
    if (audit && onAuditComplete) {
      onAuditComplete(audit);
    }
  }, [audit, onAuditComplete]);

  // Auto-expand failed critical checks on first load
  useEffect(() => {
    if (!audit) return;
    setExpandedKeys((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<string, boolean> = {};
      for (const ch of audit.checks) {
        if (ch.status === 'FAIL' && ch.severity === 'CRITICAL') {
          next[ch.key] = true;
        }
      }
      return next;
    });
  }, [audit]);

  const handleDeepScan = async () => {
    const targets = monitoringRows.filter(
      (r) => r.submission_id && (r.status === 'SUBMITTED' || r.status === 'APPROVED' || r.status === 'RETURNED' || r.status === 'DRAFT')
    );
    if (targets.length === 0) {
      setDeepScanPerformed(true);
      setEntriesMap(new Map());
      return;
    }

    setDeepScanning(true);
    setError(null);
    setDeepScanProgress({ done: 0, total: targets.length });

    const nextMap = new Map<string, ResultEntryDetailRow[]>();
    const concurrency = 4;
    let cursor = 0;

    try {
      const workers = Array.from({ length: Math.min(concurrency, targets.length) }, async () => {
        while (cursor < targets.length) {
          const idx = cursor;
          cursor += 1;
          const row = targets[idx];
          if (!row.submission_id) continue;
          try {
            const entries = await apiClient.getSubmissionStudentEntries(row.submission_id);
            nextMap.set(row.submission_id, entries);
          } catch {
            // Continue scanning remaining sheets even if a single sheet read fails
          } finally {
            setDeepScanProgress((p) => (p ? { done: Math.min(p.total, p.done + 1), total: p.total } : null));
          }
        }
      });
      await Promise.all(workers);
      setEntriesMap(nextMap);
      setDeepScanPerformed(true);
      setExpandedKeys((prev) => ({ ...prev, marks_row_errors: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deep marks scan encountered an error.');
    } finally {
      setDeepScanning(false);
    }
  };

  const handleExport = async () => {
    if (!audit) return;
    setExporting(true);
    try {
      await exportReadinessAuditExcel(audit, { collegeName, examLabel });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export readiness audit Excel.');
    } finally {
      setExporting(false);
    }
  };

  const filteredChecks = useMemo(() => {
    if (!audit) return [] as ReadinessCheckResult[];
    const q = search.trim().toLowerCase();
    return audit.checks
      .filter((ch) => {
        if (filter === 'CRITICAL') return ch.status === 'FAIL' && ch.severity === 'CRITICAL';
        if (filter === 'WARNING') return ch.status === 'FAIL' && ch.severity === 'WARNING';
        if (filter === 'PASS') return ch.status === 'PASS' && !ch.requiresDeepScan;
        return true;
      })
      .map((ch) => {
        if (!q) return ch;
        const headerMatch =
          ch.title.toLowerCase().includes(q) || ch.description.toLowerCase().includes(q);
        const matchingItems = ch.items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.detail.toLowerCase().includes(q) ||
            (item.meta || '').toLowerCase().includes(q)
        );
        if (headerMatch) return ch;
        if (matchingItems.length === 0) return null;
        return { ...ch, items: matchingItems };
      })
      .filter((ch): ch is ReadinessCheckResult => Boolean(ch));
  }, [audit, filter, search]);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const content = (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#0F294A]" />
              Pre-Consolidation Readiness &amp; Error Audit
            </h3>
            {audit ? (
              <span
                className={`px-2.5 py-0.5 text-[11px] font-semibold border rounded ${verdictBadgeClasses(audit.verdict)}`}
              >
                {verdictLabel(audit.verdict)}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs text-slate-600">
            {collegeName ? `${collegeName} · ` : ''}
            {examLabel ? `${examLabel} · ` : ''}
            Scans students, duplicate Roll/Reg numbers, Part-I/II scheme coverage, teacher assignments, and mark sheets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading || deepScanning || !loadedOnce}
            onClick={() => void handleDeepScan()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F294A] bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50"
          >
            <ScanSearch className="h-3.5 w-3.5" />
            {deepScanning && deepScanProgress
              ? `Scanning ${deepScanProgress.done}/${deepScanProgress.total}...`
              : deepScanPerformed
                ? 'Re-scan Marks Rows'
                : 'Deep Scan Marks'}
          </button>
          <button
            type="button"
            disabled={loading || deepScanning}
            onClick={() => void loadData()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={!audit || exporting}
            onClick={() => void handleExport()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Exporting...' : 'Export Excel'}
          </button>
          {isModal && onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close readiness audit"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      {loading && !loadedOnce ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-sm text-slate-600">
          Running readiness checks across students, assignments, and mark sheets...
        </div>
      ) : audit ? (
        <>
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <span className="text-[11px] font-medium text-slate-500 block">Readiness Score</span>
              <span
                className={`mt-1 block text-2xl font-mono font-semibold tabular-nums ${
                  audit.score >= 90
                    ? 'text-[#15803D]'
                    : audit.score >= 70
                      ? 'text-amber-700'
                      : 'text-red-700'
                }`}
              >
                {audit.score}%
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <span className="text-[11px] font-medium text-slate-500 block">Critical Checks</span>
              <span className={`mt-1 block text-2xl font-mono font-semibold tabular-nums ${audit.criticalCheckCount > 0 ? 'text-red-700' : 'text-slate-900'}`}>
                {audit.criticalCheckCount}
              </span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {audit.criticalItemCount} issue(s)
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <span className="text-[11px] font-medium text-slate-500 block">Warning Checks</span>
              <span className={`mt-1 block text-2xl font-mono font-semibold tabular-nums ${audit.warningCheckCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                {audit.warningCheckCount}
              </span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {audit.warningItemCount} issue(s)
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <span className="text-[11px] font-medium text-slate-500 block">Approved Sheets</span>
              <span className="mt-1 block text-2xl font-mono font-semibold tabular-nums text-[#0F294A]">
                {audit.summary.approvedSheets}/{audit.summary.totalSheets}
              </span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {audit.summary.submittedSheets} pending · {audit.summary.returnedSheets} returned
              </span>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 col-span-2 lg:col-span-1">
              <span className="text-[11px] font-medium text-slate-500 block">Active Records</span>
              <span className="mt-1 block text-2xl font-mono font-semibold tabular-nums text-slate-900">
                {audit.summary.activeStudents}
              </span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                students · {audit.summary.activeAssignments} assignments
              </span>
            </div>
          </div>

          {deepScanPerformed ? (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Deep marks integrity scan complete: inspected{' '}
                <strong className="font-mono">{audit.summary.deepScannedRows}</strong> student mark row(s) across{' '}
                <strong className="font-mono">{audit.summary.deepScannedSheets}</strong> sheet(s).
              </span>
              <span className="text-[11px] font-mono text-sky-700">
                Updated {new Date(audit.generatedAt).toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          ) : null}

          {/* Filters & Search */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All (${audit.checks.length})` },
                  { id: 'CRITICAL', label: `Critical (${audit.criticalCheckCount})` },
                  { id: 'WARNING', label: `Warnings (${audit.warningCheckCount})` },
                  { id: 'PASS', label: `Passed (${audit.passedCheckCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-semibold transition-colors ${
                    filter === tab.id
                      ? 'bg-[#0F294A] text-white border-[#0F294A]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search roll no, subject, teacher..."
                className="w-full min-h-[34px] pl-8 pr-3 py-1 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          {/* Checks List */}
          <div className="space-y-2.5">
            {filteredChecks.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600">
                No audit checks match the current filter.
              </div>
            ) : (
              filteredChecks.map((ch) => {
                const isExpanded = Boolean(expandedKeys[ch.key]);
                const icon = ch.requiresDeepScan ? (
                  <ScanSearch className="h-4 w-4 text-slate-500 shrink-0" />
                ) : ch.status === 'PASS' ? (
                  <CheckCircle2 className="h-4 w-4 text-[#15803D] shrink-0" />
                ) : ch.severity === 'CRITICAL' ? (
                  <ShieldAlert className="h-4 w-4 text-red-700 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                );

                const badgeClass = ch.requiresDeepScan
                  ? 'bg-slate-100 text-slate-600 border-slate-200'
                  : ch.status === 'PASS'
                    ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
                    : ch.severity === 'CRITICAL'
                      ? 'bg-red-50 text-red-800 border-red-200'
                      : 'bg-amber-50 text-amber-900 border-amber-200';

                const badgeText = ch.requiresDeepScan
                  ? 'OPTIONAL SCAN'
                  : ch.status === 'PASS'
                    ? 'PASS'
                    : `${ch.severity} · ${ch.count}`;

                return (
                  <div
                    key={ch.key}
                    className={`rounded-xl border bg-white overflow-hidden ${
                      ch.status === 'FAIL' && ch.severity === 'CRITICAL'
                        ? 'border-red-200'
                        : ch.status === 'FAIL' && ch.severity === 'WARNING'
                          ? 'border-amber-200'
                          : 'border-slate-200'
                    }`}
                  >
                    <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => (ch.items.length > 0 ? toggleExpand(ch.key) : undefined)}
                        className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                      >
                        <span className="mt-0.5">{icon}</span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">{ch.title}</span>
                            <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold border rounded ${badgeClass}`}>
                              {badgeText}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-600">{ch.description}</p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 pl-6 sm:pl-0">
                        {ch.requiresDeepScan ? (
                          <button
                            type="button"
                            disabled={deepScanning}
                            onClick={() => void handleDeepScan()}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#0F294A] text-xs font-semibold text-[#0F294A] hover:bg-slate-50"
                          >
                            <ScanSearch className="h-3.5 w-3.5" />
                            Run Deep Scan
                          </button>
                        ) : null}
                        {ch.status === 'FAIL' && onNavigate && ch.actionNav ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (isModal && onClose) onClose();
                              onNavigate(ch.actionNav!);
                            }}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b]"
                          >
                            {ch.actionLabel || 'Open & Fix'}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                        {ch.items.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => toggleExpand(ch.key)}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            {isExpanded ? (
                              <>
                                Hide <ChevronUp className="h-3.5 w-3.5" />
                              </>
                            ) : (
                              <>
                                Details <ChevronDown className="h-3.5 w-3.5" />
                              </>
                            )}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {isExpanded && ch.items.length > 0 ? (
                      <div className="border-t border-slate-100 bg-slate-50/70 max-h-64 overflow-y-auto divide-y divide-slate-100">
                        {ch.items.map((item) => (
                          <div
                            key={item.id}
                            className="px-4 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-semibold text-slate-900">{item.label}</span>
                              <span className="block sm:inline sm:ml-2 text-slate-600">{item.detail}</span>
                            </div>
                            {item.meta ? (
                              <span className="font-mono text-[11px] text-slate-500 shrink-0">
                                {item.meta}
                              </span>
                            ) : null}
                          </div>
                        ))}
                        {ch.truncatedCount > 0 ? (
                          <div className="px-4 py-2 text-[11px] text-slate-500 font-medium bg-slate-100">
                            Showing first {ch.items.length} of {ch.count} items — export Excel to inspect all {ch.count} records.
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : null}
    </div>
  );

  if (isModal) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-6">
        <div className="w-full max-w-5xl max-h-[90vh] bg-white border border-slate-200 rounded-2xl shadow-xl flex flex-col overflow-hidden">
          <div className="p-5 sm:p-6 overflow-y-auto flex-1">{content}</div>
        </div>
      </div>
    );
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
      {content}
    </section>
  );
}
