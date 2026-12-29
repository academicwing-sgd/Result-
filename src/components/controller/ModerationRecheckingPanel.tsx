import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { readCachedCollegeBranding } from '../../utils/brandingImages';
import {
  computeBorderlineCandidates,
  exportModerationExcel,
  exportModerationOrderPdf,
  exportRecheckingRegisterPdf,
  readModerationState,
  simulatePassRateImpact,
  writeModerationState,
  type GraceAwardRecord,
  type ModerationAuditEntry,
  type ModerationWorkspaceState,
  type RecheckingCaseRecord,
  type RecheckingCaseStatus,
  type RecheckingCaseType,
} from '../../utils/moderationTracker';
import type {
  AnalyticsStudentResultRow,
  AuthUser,
  CollegeBrandingAssets,
  CollegeRecord,
  ExaminationRecord,
} from '../../types/domain';

interface ModerationRecheckingPanelProps {
  currentUser: AuthUser;
}

type ActiveTab = 'borderline' | 'cases' | 'audit';

const CASE_STATUS_BADGE: Record<RecheckingCaseStatus, string> = {
  SUBMITTED: 'bg-slate-100 text-slate-700 border-slate-200',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  UPDATED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  NO_CHANGE: 'bg-blue-50 text-blue-800 border-blue-200',
  REJECTED: 'bg-red-50 text-red-800 border-red-200',
};

export function ModerationRecheckingPanel({ currentUser }: ModerationRecheckingPanelProps) {
  const isDistrict =
    currentUser.role === 'SYSTEM_ADMIN' || currentUser.role === 'DISTRICT_FOCAL_PERSON';

  const [tab, setTab] = useState<ActiveTab>('borderline');
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [colleges, setColleges] = useState<CollegeRecord[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [selectedCollegeId, setSelectedCollegeId] = useState(currentUser.college_id || '');
  const [yearFilter, setYearFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [results, setResults] = useState<AnalyticsStudentResultRow[]>([]);
  const [workspace, setWorkspace] = useState<ModerationWorkspaceState>(() => readModerationState());

  const [loading, setLoading] = useState(true);
  const [loadingResults, setLoadingResults] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add re-checking case form
  const [showAddCase, setShowAddCase] = useState(false);
  const [caseRollInput, setCaseRollInput] = useState('');
  const [caseResultId, setCaseResultId] = useState('');
  const [caseType, setCaseType] = useState<RecheckingCaseType>('RECHECKING');
  const [caseChallan, setCaseChallan] = useState('');
  const [caseFeePaid, setCaseFeePaid] = useState(true);
  const [caseRemarks, setCaseRemarks] = useState('');

  const activeCollegeId = selectedCollegeId || currentUser.college_id || '';
  const activeExam = useMemo(
    () => exams.find((e) => e.exam_id === selectedExamId) || null,
    [exams, selectedExamId]
  );
  const activeCollegeName = useMemo(() => {
    const c = colleges.find((x) => x.college_id === activeCollegeId);
    return c?.college_name || currentUser.college_name || activeCollegeId || 'All Colleges';
  }, [colleges, activeCollegeId, currentUser.college_name]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiClient.listExaminations().catch(() => [] as ExaminationRecord[]),
      isDistrict ? apiClient.listColleges().catch(() => [] as CollegeRecord[]) : Promise.resolve([] as CollegeRecord[]),
    ])
      .then(([examRows, collegeRows]) => {
        if (!active) return;
        setExams(examRows);
        if (isDistrict) {
          setColleges(collegeRows);
          setSelectedCollegeId((prev) => prev || collegeRows[0]?.college_id || '');
        }
        setSelectedExamId((prev) => {
          if (prev && examRows.some((e) => e.exam_id === prev)) return prev;
          return examRows.find((e) => e.status === 'ACTIVE')?.exam_id || examRows[0]?.exam_id || '';
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isDistrict]);

  const loadResults = useCallback(async () => {
    if (!selectedExamId) {
      setResults([]);
      return;
    }
    setLoadingResults(true);
    setError(null);
    try {
      const report = await apiClient.getAnalyticsReport({
        exam_id: selectedExamId,
        college_id: activeCollegeId || undefined,
      });
      setResults(report.student_results || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load examination results.');
      setResults([]);
    } finally {
      setLoadingResults(false);
    }
  }, [selectedExamId, activeCollegeId]);

  useEffect(() => {
    if (!loading && selectedExamId) {
      void loadResults();
    }
  }, [loading, selectedExamId, activeCollegeId, loadResults]);

  const persistWorkspace = (next: ModerationWorkspaceState) => {
    setWorkspace(next);
    writeModerationState(next);
  };

  const addAudit = (
    list: ModerationAuditEntry[],
    action: ModerationAuditEntry['action'],
    summary: string
  ): ModerationAuditEntry[] => [
    {
      audit_id: `MAUD_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      exam_id: selectedExamId,
      college_id: activeCollegeId,
      action,
      summary,
      actor: currentUser.full_name,
      timestamp: new Date().toISOString(),
    },
    ...list,
  ];

  const scopedResults = useMemo(
    () =>
      results.filter((r) => yearFilter === 'ALL' || String(r.year_level) === yearFilter),
    [results, yearFilter]
  );

  const scopedAwards = useMemo(
    () =>
      workspace.grace_awards.filter(
        (a) =>
          (!selectedExamId || a.exam_id === selectedExamId) &&
          (!activeCollegeId || a.college_id === activeCollegeId) &&
          (yearFilter === 'ALL' || String(a.year_level) === yearFilter)
      ),
    [workspace.grace_awards, selectedExamId, activeCollegeId, yearFilter]
  );

  const scopedCases = useMemo(
    () =>
      workspace.rechecking_cases.filter(
        (c) =>
          (!selectedExamId || c.exam_id === selectedExamId) &&
          (!activeCollegeId || c.college_id === activeCollegeId) &&
          (yearFilter === 'ALL' || String(c.year_level) === yearFilter)
      ),
    [workspace.rechecking_cases, selectedExamId, activeCollegeId, yearFilter]
  );

  const scopedAudit = useMemo(
    () =>
      workspace.audit_log.filter(
        (e) =>
          (!selectedExamId || e.exam_id === selectedExamId) &&
          (!activeCollegeId || e.college_id === activeCollegeId)
      ),
    [workspace.audit_log, selectedExamId, activeCollegeId]
  );

  const borderlineRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computeBorderlineCandidates(
      scopedResults,
      workspace.policy.max_grace_per_subject,
      scopedAwards
    ).filter((b) => {
      if (!q) return true;
      return `${b.row.roll_no} ${b.row.student_name} ${b.row.subject_name} ${b.row.class_name}`
        .toLowerCase()
        .includes(q);
    });
  }, [scopedResults, workspace.policy.max_grace_per_subject, scopedAwards, searchQuery]);

  const impact = useMemo(
    () => simulatePassRateImpact(scopedResults, scopedAwards),
    [scopedResults, scopedAwards]
  );

  const studentGraceTotals = useMemo(() => {
    const map = new Map<string, number>();
    scopedAwards.forEach((a) => {
      const k = `${a.exam_id}::${a.student_id}`;
      map.set(k, (map.get(k) || 0) + a.grace_marks);
    });
    return map;
  }, [scopedAwards]);

  const handleApplySingleGrace = (r: AnalyticsStudentResultRow, amount: number) => {
    setError(null);
    setFeedback(null);
    const key = `${r.exam_id}::${r.student_id}::${r.subject_id}`;
    const alreadyForStudent =
      (studentGraceTotals.get(`${r.exam_id}::${r.student_id}`) || 0) -
      (workspace.grace_awards.find((a) => `${a.exam_id}::${a.student_id}::${a.subject_id}` === key)
        ?.grace_marks || 0);

    if (amount > workspace.policy.max_grace_per_subject) {
      setError(`Exceeds policy cap of ${workspace.policy.max_grace_per_subject} grace marks per subject.`);
      return;
    }
    if (alreadyForStudent + amount > workspace.policy.max_grace_per_student) {
      setError(
        `Exceeds student cap of ${workspace.policy.max_grace_per_student} total grace marks for ${r.student_name}.`
      );
      return;
    }

    const orig = Number(r.marks_obtained ?? 0);
    const nextAward: GraceAwardRecord = {
      award_id: `GRC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      exam_id: r.exam_id,
      college_id: r.college_id,
      student_id: r.student_id,
      roll_no: r.roll_no,
      student_name: r.student_name,
      father_name: r.father_name,
      class_id: r.class_id,
      class_name: r.class_name,
      year_level: r.year_level,
      subject_id: r.subject_id,
      subject_name: r.subject_name,
      original_marks: orig,
      grace_marks: amount,
      final_marks: Math.min(r.max_marks, orig + amount),
      max_marks: r.max_marks,
      pass_marks: r.pass_marks,
      reason: `Borderline moderation (+${amount} to reach ${r.pass_marks})`,
      applied_by: currentUser.full_name,
      applied_at: new Date().toISOString(),
    };

    const filtered = workspace.grace_awards.filter(
      (a) => `${a.exam_id}::${a.student_id}::${a.subject_id}` !== key
    );
    persistWorkspace({
      ...workspace,
      grace_awards: [...filtered, nextAward],
      audit_log: addAudit(
        workspace.audit_log,
        'GRACE_APPLIED',
        `Applied +${amount} grace marks to ${r.student_name} (Roll ${r.roll_no}) in ${r.subject_name}: ${orig} → ${nextAward.final_marks}`
      ),
    });
    setFeedback(`Staged +${amount} grace mark(s) for ${r.student_name} (${r.subject_name}).`);
  };

  const handleRevertGrace = (r: AnalyticsStudentResultRow) => {
    const key = `${r.exam_id}::${r.student_id}::${r.subject_id}`;
    const existing = workspace.grace_awards.find(
      (a) => `${a.exam_id}::${a.student_id}::${a.subject_id}` === key
    );
    if (!existing) return;
    persistWorkspace({
      ...workspace,
      grace_awards: workspace.grace_awards.filter((a) => a.award_id !== existing.award_id),
      audit_log: addAudit(
        workspace.audit_log,
        'GRACE_REVERTED',
        `Reverted +${existing.grace_marks} grace marks for ${r.student_name} (Roll ${r.roll_no}) in ${r.subject_name}.`
      ),
    });
    setFeedback(`Reverted grace marks for ${r.student_name} (${r.subject_name}).`);
  };

  const handleBulkApplyEligible = () => {
    setError(null);
    const updatedAwards = [...workspace.grace_awards];
    const runningStudentTotals = new Map<string, number>();
    updatedAwards
      .filter((a) => a.exam_id === selectedExamId)
      .forEach((a) => {
        const k = `${a.exam_id}::${a.student_id}`;
        runningStudentTotals.set(k, (runningStudentTotals.get(k) || 0) + a.grace_marks);
      });

    let count = 0;
    borderlineRows.forEach((item) => {
      if (!item.eligible || item.applied_grace > 0) return;
      const r = item.row;
      const stuKey = `${r.exam_id}::${r.student_id}`;
      const used = runningStudentTotals.get(stuKey) || 0;
      if (used + item.shortfall > workspace.policy.max_grace_per_student) return;

      const orig = Number(r.marks_obtained ?? 0);
      updatedAwards.push({
        award_id: `GRC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        exam_id: r.exam_id,
        college_id: r.college_id,
        student_id: r.student_id,
        roll_no: r.roll_no,
        student_name: r.student_name,
        father_name: r.father_name,
        class_id: r.class_id,
        class_name: r.class_name,
        year_level: r.year_level,
        subject_id: r.subject_id,
        subject_name: r.subject_name,
        original_marks: orig,
        grace_marks: item.shortfall,
        final_marks: Math.min(r.max_marks, orig + item.shortfall),
        max_marks: r.max_marks,
        pass_marks: r.pass_marks,
        reason: `Auto borderline moderation (+${item.shortfall})`,
        applied_by: currentUser.full_name,
        applied_at: new Date().toISOString(),
      });
      runningStudentTotals.set(stuKey, used + item.shortfall);
      count += 1;
    });

    if (count === 0) {
      setFeedback('No additional eligible borderline rows fit inside the student cap.');
      return;
    }

    persistWorkspace({
      ...workspace,
      grace_awards: updatedAwards,
      audit_log: addAudit(
        workspace.audit_log,
        'BULK_GRACE',
        `Bulk-staged grace marks for ${count} eligible subject row(s) within cap ${workspace.policy.max_grace_per_subject}/${workspace.policy.max_grace_per_student}.`
      ),
    });
    setFeedback(`Staged grace marks for ${count} eligible borderline subject row(s).`);
  };

  const matchedCaseResults = useMemo(() => {
    const q = caseRollInput.trim().toLowerCase();
    if (!q) return scopedResults.slice(0, 30);
    return scopedResults
      .filter((r) => `${r.roll_no} ${r.student_name} ${r.subject_name}`.toLowerCase().includes(q))
      .slice(0, 40);
  }, [scopedResults, caseRollInput]);

  const handleAddCase = () => {
    setError(null);
    const chosen = results.find((r) => r.result_id === caseResultId);
    if (!chosen) {
      setError('Select a student subject result first.');
      return;
    }
    const now = new Date().toISOString();
    const newCase: RecheckingCaseRecord = {
      case_id: `REC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      exam_id: chosen.exam_id,
      college_id: chosen.college_id,
      student_id: chosen.student_id,
      roll_no: chosen.roll_no,
      student_name: chosen.student_name,
      father_name: chosen.father_name,
      class_name: chosen.class_name,
      year_level: chosen.year_level,
      subject_name: chosen.subject_name,
      case_type: caseType,
      status: 'SUBMITTED',
      original_marks: Number(chosen.marks_obtained ?? 0),
      max_marks: chosen.max_marks,
      revised_marks: null,
      challan_no: caseChallan.trim(),
      fee_paid: caseFeePaid,
      remarks: caseRemarks.trim(),
      created_by: currentUser.full_name,
      created_at: now,
      updated_at: now,
    };
    persistWorkspace({
      ...workspace,
      rechecking_cases: [newCase, ...workspace.rechecking_cases],
      audit_log: addAudit(
        workspace.audit_log,
        'CASE_CREATED',
        `Opened ${caseType} case for ${chosen.student_name} (Roll ${chosen.roll_no}) in ${chosen.subject_name}.`
      ),
    });
    setShowAddCase(false);
    setCaseChallan('');
    setCaseRemarks('');
    setCaseResultId('');
    setFeedback(`${caseType} case logged for ${chosen.student_name}.`);
  };

  const handleUpdateCase = (caseId: string, patch: Partial<RecheckingCaseRecord>) => {
    const existing = workspace.rechecking_cases.find((c) => c.case_id === caseId);
    if (!existing) return;
    persistWorkspace({
      ...workspace,
      rechecking_cases: workspace.rechecking_cases.map((c) =>
        c.case_id === caseId ? { ...c, ...patch, updated_at: new Date().toISOString() } : c
      ),
      audit_log: addAudit(
        workspace.audit_log,
        'CASE_UPDATED',
        `Updated ${existing.case_type} case for ${existing.student_name} (${existing.subject_name}) → ${patch.status || existing.status}${patch.revised_marks !== undefined && patch.revised_marks !== null ? ` (revised: ${patch.revised_marks})` : ''}.`
      ),
    });
  };

  const handleDeleteCase = (caseId: string) => {
    persistWorkspace({
      ...workspace,
      rechecking_cases: workspace.rechecking_cases.filter((c) => c.case_id !== caseId),
    });
  };

  const fetchBrandingMap = async (): Promise<Record<string, CollegeBrandingAssets>> => {
    if (!activeCollegeId) return {};
    try {
      const assets = isDistrict
        ? await apiClient.getPublicCollegeBranding(activeCollegeId)
        : await apiClient.getControllerBranding(activeCollegeId);
      return { [activeCollegeId]: assets };
    } catch {
      const cached = readCachedCollegeBranding(activeCollegeId);
      return cached ? { [activeCollegeId]: cached } : {};
    }
  };

  const handleExportOrderPdf = async () => {
    if (scopedAwards.length === 0) return;
    setBusy('order-pdf');
    try {
      const brandingByCollege = await fetchBrandingMap();
      await exportModerationOrderPdf({
        awards: scopedAwards,
        impact,
        policy: workspace.policy,
        exam: activeExam,
        collegeId: activeCollegeId,
        collegeName: activeCollegeName,
        brandingByCollege,
      });
      setFeedback('Moderation & Grace Approval Order PDF downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export Moderation PDF.');
    } finally {
      setBusy(null);
    }
  };

  const handleExportCasesPdf = async () => {
    if (scopedCases.length === 0) return;
    setBusy('cases-pdf');
    try {
      await exportRecheckingRegisterPdf({
        cases: scopedCases,
        exam: activeExam,
        collegeName: activeCollegeName,
      });
      setFeedback('Re-Checking & Supplementary Register PDF downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export register PDF.');
    } finally {
      setBusy(null);
    }
  };

  const handleExportExcel = async () => {
    setBusy('excel');
    try {
      await exportModerationExcel({
        awards: scopedAwards,
        cases: scopedCases,
        auditLog: scopedAudit,
        collegeName: activeCollegeName,
      });
      setFeedback('Moderation & Re-Checking Excel workbook exported.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export Excel.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#15803D]">
              Moderation Staging · Full Audit Trail
            </p>
            <h2 className="mt-1 text-xl font-semibold text-[#0F294A]">
              Grace Marks, Moderation &amp; Re-Checking
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Preview pass-rate impact of policy-capped grace marks for borderline failures without
              overwriting live teacher sheets, and track Part-I / Part-II re-checking and supplementary cases.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportOrderPdf}
              disabled={scopedAwards.length === 0 || busy !== null}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#1a3d6b] disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <FileText className="h-3.5 w-3.5" />
              {busy === 'order-pdf' ? 'Generating...' : 'Grace Order PDF'}
            </button>
            <button
              type="button"
              onClick={handleExportCasesPdf}
              disabled={scopedCases.length === 0 || busy !== null}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Re-Check Register PDF
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={busy !== null}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel
            </button>
          </div>
        </div>

        {/* Selectors */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-4 border-t border-slate-100">
          <label className="text-xs font-medium text-slate-600 block">
            Examination
            <select
              value={selectedExamId}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {exams.map((ex) => (
                <option key={ex.exam_id} value={ex.exam_id}>
                  {ex.exam_title} ({ex.academic_session})
                </option>
              ))}
            </select>
          </label>

          {isDistrict ? (
            <label className="text-xs font-medium text-slate-600 block">
              College
              <select
                value={selectedCollegeId}
                onChange={(e) => setSelectedCollegeId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">All Sargodha Colleges</option>
                {colleges.map((c) => (
                  <option key={c.college_id} value={c.college_id}>
                    {c.college_name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="text-xs font-medium text-slate-600">
              College
              <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 truncate">
                {activeCollegeName}
              </div>
            </div>
          )}

          <label className="text-xs font-medium text-slate-600 block">
            Part / Year
            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value as 'ALL' | '1' | '2')}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">All Parts (I &amp; II)</option>
              <option value="1">Part-I Only</option>
              <option value="2">Part-II Only</option>
            </select>
          </label>

          <label className="text-xs font-medium text-slate-600 block">
            Cap / Subject · Cap / Student
            <div className="mt-1 flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={15}
                value={workspace.policy.max_grace_per_subject}
                onChange={(e) =>
                  persistWorkspace({
                    ...workspace,
                    policy: {
                      ...workspace.policy,
                      max_grace_per_subject: Math.max(1, Math.min(15, Number(e.target.value) || 5)),
                    },
                  })
                }
                className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm font-mono text-center"
              />
              <input
                type="number"
                min={1}
                max={30}
                value={workspace.policy.max_grace_per_student}
                onChange={(e) =>
                  persistWorkspace({
                    ...workspace,
                    policy: {
                      ...workspace.policy,
                      max_grace_per_student: Math.max(1, Math.min(30, Number(e.target.value) || 8)),
                    },
                  })
                }
                className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm font-mono text-center"
              />
            </div>
          </label>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void loadResults()}
              className="w-full min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingResults ? 'animate-spin' : ''}`} />
              Reload Results
            </button>
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}
      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {feedback}
        </div>
      ) : null}

      {/* Live Pass-Rate Impact KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Current Pass Rate</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 tabular-nums">
            {impact.passPctBefore.toFixed(1)}%
          </p>
          <p className="text-[11px] text-slate-500 font-mono">
            {impact.passedBefore} / {impact.appearedStudents} appeared
          </p>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-4">
          <p className="text-xs text-emerald-700">Simulated Pass Rate</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-[#15803D] tabular-nums">
            {impact.passPctAfter.toFixed(1)}%
          </p>
          <p className="text-[11px] text-emerald-700 font-mono">
            +{impact.liftedCount} student(s) lifted
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Borderline Candidates</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-[#0F294A] tabular-nums">
            {borderlineRows.length}
          </p>
          <p className="text-[11px] text-slate-500">Within {workspace.policy.max_grace_per_subject} marks</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Staged Grace Marks</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 tabular-nums">
            {impact.totalGraceMarks}
          </p>
          <p className="text-[11px] text-slate-500 font-mono">{scopedAwards.length} row(s)</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Re-Check / Supp Cases</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-[#0F294A] tabular-nums">
            {scopedCases.length}
          </p>
          <p className="text-[11px] text-slate-500">
            {scopedCases.filter((c) => c.status === 'SUBMITTED' || c.status === 'UNDER_REVIEW').length} open
          </p>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'borderline' as const, label: `Borderline & Grace Preview (${borderlineRows.length})`, icon: <Sparkles className="h-4 w-4" /> },
          { id: 'cases' as const, label: `Re-Checking & Supplementary (${scopedCases.length})`, icon: <ClipboardCheck className="h-4 w-4" /> },
          { id: 'audit' as const, label: `Audit Log (${scopedAudit.length})`, icon: <History className="h-4 w-4" /> },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
              tab === item.id
                ? 'bg-[#0F294A] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: BORDERLINE & GRACE */}
      {tab === 'borderline' ? (
        <section className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search roll no, student, subject..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleBulkApplyEligible}
              disabled={borderlineRows.filter((b) => b.eligible && b.applied_grace === 0).length === 0}
              className="min-h-[38px] px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Stage All Eligible Within Policy Cap
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingResults ? (
              <div className="p-8 text-center text-sm text-slate-500">Scanning examination results...</div>
            ) : borderlineRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No borderline failures found within {workspace.policy.max_grace_per_subject} marks of passing.
                Increase the cap above to inspect wider ranges.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold">Roll &amp; Student</th>
                      <th className="px-4 py-3 text-left font-semibold">Part / Class</th>
                      <th className="px-4 py-3 text-left font-semibold">Subject</th>
                      <th className="px-4 py-3 text-center font-semibold">Marks / Pass</th>
                      <th className="px-4 py-3 text-center font-semibold">Short By</th>
                      <th className="px-4 py-3 text-center font-semibold">Staged Grace</th>
                      <th className="px-4 py-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {borderlineRows.map((item) => {
                      const r = item.row;
                      const stuTotal = studentGraceTotals.get(`${r.exam_id}::${r.student_id}`) || 0;
                      return (
                        <tr key={item.key} className={item.applied_grace > 0 ? 'bg-emerald-50/50' : ''}>
                          <td className="px-4 py-3">
                            <p className="font-mono font-semibold text-slate-900">{r.roll_no}</p>
                            <p className="text-slate-700">{r.student_name}</p>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-semibold text-[#0F294A]">Part-{r.year_level === 2 ? 'II' : 'I'}</span>
                            <p className="text-slate-500">{r.class_name}</p>
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-800">{r.subject_name}</td>
                          <td className="px-4 py-3 text-center font-mono tabular-nums">
                            <span className="text-red-700 font-semibold">{item.marks_obtained}</span>
                            <span className="text-slate-400"> / {r.max_marks}</span>
                            <p className="text-[11px] text-slate-500">Pass: {r.pass_marks}</p>
                          </td>
                          <td className="px-4 py-3 text-center font-mono font-semibold text-amber-700">
                            -{item.shortfall}
                          </td>
                          <td className="px-4 py-3 text-center font-mono tabular-nums">
                            {item.applied_grace > 0 ? (
                              <div>
                                <span className="inline-block px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                                  +{item.applied_grace} → {Math.min(r.max_marks, item.marks_obtained + item.applied_grace)}
                                </span>
                                <p className="text-[10px] text-slate-500 mt-0.5">
                                  Student total: {stuTotal}/{workspace.policy.max_grace_per_student}
                                </p>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {item.applied_grace > 0 ? (
                              <button
                                type="button"
                                onClick={() => handleRevertGrace(r)}
                                className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 font-semibold inline-flex items-center gap-1"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Revert
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleApplySingleGrace(r, item.shortfall)}
                                disabled={!item.eligible}
                                className="px-3 py-1.5 rounded-md bg-[#0F294A] text-white hover:bg-[#1a3d6b] disabled:opacity-40 font-semibold"
                              >
                                Stage +{item.shortfall}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {/* TAB 2: RE-CHECKING & SUPPLEMENTARY */}
      {tab === 'cases' ? (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowAddCase((v) => !v)}
              className="min-h-[38px] px-4 py-2 rounded-lg bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#1a3d6b] inline-flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Re-Checking / Supplementary Case
            </button>
          </div>

          {showAddCase ? (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="text-xs font-medium text-slate-600 block">
                Filter Student / Roll No
                <input
                  type="text"
                  value={caseRollInput}
                  onChange={(e) => setCaseRollInput(e.target.value)}
                  placeholder="Type roll no or name..."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
              </label>
              <label className="text-xs font-medium text-slate-600 block lg:col-span-2">
                Select Student &amp; Subject Result
                <select
                  value={caseResultId}
                  onChange={(e) => setCaseResultId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">Choose a student subject...</option>
                  {matchedCaseResults.map((r) => (
                    <option key={r.result_id} value={r.result_id}>
                      Roll {r.roll_no} · {r.student_name} · Part-{r.year_level === 2 ? 'II' : 'I'} {r.class_name} · {r.subject_name} ({r.marks_obtained ?? 'ABS'}/{r.max_marks})
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-600 block">
                Case Type
                <select
                  value={caseType}
                  onChange={(e) => setCaseType(e.target.value as RecheckingCaseType)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="RECHECKING">Re-Checking</option>
                  <option value="SUPPLEMENTARY">Supplementary</option>
                  <option value="COMPARTMENT">Compartment</option>
                </select>
              </label>
              <label className="text-xs font-medium text-slate-600 block">
                Challan / Reference No
                <input
                  type="text"
                  value={caseChallan}
                  onChange={(e) => setCaseChallan(e.target.value)}
                  placeholder="e.g., CH-2026-1042"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono"
                />
              </label>
              <div className="flex items-end gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 pb-2">
                  <input
                    type="checkbox"
                    checked={caseFeePaid}
                    onChange={(e) => setCaseFeePaid(e.target.checked)}
                    className="rounded border-slate-300 text-[#15803D]"
                  />
                  Fee Paid
                </label>
              </div>
              <label className="text-xs font-medium text-slate-600 block sm:col-span-2">
                Remarks / Reason
                <input
                  type="text"
                  value={caseRemarks}
                  onChange={(e) => setCaseRemarks(e.target.value)}
                  placeholder="Optional note from application"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleAddCase}
                  className="w-full min-h-[34px] px-4 py-2 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534]"
                >
                  Save Case
                </button>
              </div>
            </div>
          ) : null}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {scopedCases.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No re-checking or supplementary cases logged for this examination yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold">Student</th>
                      <th className="px-4 py-3 text-left font-semibold">Subject / Type</th>
                      <th className="px-4 py-3 text-center font-semibold">Original</th>
                      <th className="px-4 py-3 text-center font-semibold">Revised</th>
                      <th className="px-4 py-3 text-left font-semibold">Challan / Fee</th>
                      <th className="px-4 py-3 text-left font-semibold">Status</th>
                      <th className="px-4 py-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scopedCases.map((c) => (
                      <tr key={c.case_id}>
                        <td className="px-4 py-3">
                          <p className="font-mono font-semibold text-slate-900">{c.roll_no}</p>
                          <p className="text-slate-700">{c.student_name}</p>
                          <p className="text-[11px] text-slate-500">
                            Part-{c.year_level === 2 ? 'II' : 'I'} · {c.class_name}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{c.subject_name}</p>
                          <span className="text-[11px] font-semibold text-[#0F294A]">{c.case_type}</span>
                        </td>
                        <td className="px-4 py-3 text-center font-mono">
                          {c.original_marks}/{c.max_marks}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <input
                            type="number"
                            min={0}
                            max={c.max_marks}
                            value={c.revised_marks ?? ''}
                            placeholder="—"
                            onChange={(e) => {
                              const raw = e.target.value;
                              handleUpdateCase(c.case_id, {
                                revised_marks: raw === '' ? null : Math.min(c.max_marks, Math.max(0, Number(raw))),
                              });
                            }}
                            className="w-16 rounded border border-slate-300 px-2 py-1 text-center font-mono"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-mono text-slate-700">{c.challan_no || '—'}</p>
                          <button
                            type="button"
                            onClick={() => handleUpdateCase(c.case_id, { fee_paid: !c.fee_paid })}
                            className={`mt-0.5 text-[10px] font-semibold underline ${
                              c.fee_paid ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {c.fee_paid ? 'FEE PAID' : 'UNPAID'}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            value={c.status}
                            onChange={(e) =>
                              handleUpdateCase(c.case_id, { status: e.target.value as RecheckingCaseStatus })
                            }
                            className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${CASE_STATUS_BADGE[c.status]}`}
                          >
                            <option value="SUBMITTED">SUBMITTED</option>
                            <option value="UNDER_REVIEW">UNDER REVIEW</option>
                            <option value="UPDATED">UPDATED</option>
                            <option value="NO_CHANGE">NO CHANGE</option>
                            <option value="REJECTED">REJECTED</option>
                          </select>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteCase(c.case_id)}
                            className="p-1.5 rounded text-slate-400 hover:text-red-700 hover:bg-red-50"
                            aria-label="Delete case"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {/* TAB 3: AUDIT LOG */}
      {tab === 'audit' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {scopedAudit.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No moderation or re-checking audit entries recorded yet.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {scopedAudit.map((entry) => (
                <li key={entry.audit_id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">{entry.summary}</p>
                    <p className="mt-0.5 text-slate-500 font-mono">
                      {entry.action} · by {entry.actor}
                    </p>
                  </div>
                  <time className="text-slate-400 font-mono shrink-0">
                    {new Date(entry.timestamp).toLocaleString('en-PK')}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
