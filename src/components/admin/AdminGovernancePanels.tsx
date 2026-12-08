import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  BellRing,
  Download,
  FileSearch,
  HardDriveDownload,
  Lock,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
  AuditLogItem,
  BackupLogRecord,
  SecurityStatusResponse,
  SystemSettingRecord,
} from '../../types/domain';

const EXAM_POLICY_KEYS = new Set([
  'default_pass_percentage',
  'allow_late_submissions',
  'require_controller_approval_before_district',
  'lock_approved_exams',
]);

const ACCESS_PERMISSION_KEYS = new Set([
  'allow_district_college_edits',
  'allow_controller_teacher_creation',
  'enforce_teacher_first_login_reset',
]);

const NOTIFICATION_BACKUP_KEYS = new Set([
  'auto_daily_backup_enabled',
  'backup_retention_days',
  'deadline_reminder_days',
  'enable_in_app_notifications',
  'future_email_notifications_enabled',
  'future_whatsapp_notifications_enabled',
]);

export function SystemSettingsPoliciesPanel() {
  const [settings, setSettings] = useState<SystemSettingRecord[]>([]);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiClient.listSettings();
      setSettings(list);
      const map: Record<string, string> = {};
      list.forEach((s) => {
        map[s.setting_key] = s.setting_value;
      });
      setDraftValues(map);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load system settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updates = settings
        .filter((s) => draftValues[s.setting_key] !== s.setting_value)
        .map((s) => ({ setting_key: s.setting_key, setting_value: draftValues[s.setting_key] ?? s.setting_value }));

      if (updates.length === 0) {
        setFeedback('No configuration changes detected.');
        setSaving(false);
        return;
      }

      const updated = await apiClient.updateSettings(updates);
      setSettings(updated);
      const map: Record<string, string> = {};
      updated.forEach((s) => {
        map[s.setting_key] = s.setting_value;
      });
      setDraftValues(map);
      setFeedback(`Saved ${updates.length} system configuration setting(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const generalSettings = settings.filter(
    (s) =>
      !EXAM_POLICY_KEYS.has(s.setting_key) &&
      !ACCESS_PERMISSION_KEYS.has(s.setting_key) &&
      !NOTIFICATION_BACKUP_KEYS.has(s.setting_key)
  );
  const examPolicies = settings.filter((s) => EXAM_POLICY_KEYS.has(s.setting_key));
  const accessPolicies = settings.filter((s) => ACCESS_PERMISSION_KEYS.has(s.setting_key));
  const notificationBackupPolicies = settings.filter((s) => NOTIFICATION_BACKUP_KEYS.has(s.setting_key));

  const renderSettingRow = (s: SystemSettingRecord) => {
    const val = draftValues[s.setting_key] ?? s.setting_value;
    const isFutureConnector =
      s.setting_key === 'future_email_notifications_enabled' ||
      s.setting_key === 'future_whatsapp_notifications_enabled';

    return (
      <div
        key={s.setting_key}
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 py-3.5 border-b border-slate-100 last:border-b-0"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-slate-900">{s.setting_key.replace(/_/g, ' ')}</p>
            {isFutureConnector ? (
              <span className="text-[11px] font-medium text-slate-500">Optional Future Integration</span>
            ) : null}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{s.description}</p>
        </div>
        <div className="shrink-0 sm:w-56">
          {s.value_type === 'BOOLEAN' ? (
            <select
              aria-label={s.setting_key}
              value={val}
              onChange={(e) => setDraftValues((prev) => ({ ...prev, [s.setting_key]: e.target.value }))}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="true">Enabled</option>
              <option value="false">Disabled</option>
            </select>
          ) : (
            <input
              aria-label={s.setting_key}
              type={s.value_type === 'NUMBER' ? 'number' : 'text'}
              value={val}
              onChange={(e) => setDraftValues((prev) => ({ ...prev, [s.setting_key]: e.target.value }))}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Settings2 className="h-5 w-5 text-[#0F294A]" />
              System Settings, Examination Policies &amp; Access Controls
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Configure academic session parameters, examination locking rules, notification windows, automated daily backups, and optional future delivery channels.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving || loading}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60 whitespace-nowrap self-start"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving Changes...' : 'Save Configuration'}
          </button>
        </div>

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        ) : null}

        {loading ? (
          <p className="mt-4 text-sm text-slate-500">Loading settings...</p>
        ) : (
          <div className="mt-6 space-y-6">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Core System &amp; Session Settings
              </h3>
              <div className="rounded-lg border border-slate-200 px-4">{generalSettings.map(renderSettingRow)}</div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Examination Governance Policies
              </h3>
              <div className="rounded-lg border border-slate-200 px-4">{examPolicies.map(renderSettingRow)}</div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[#0F294A]" />
                Access Permission Policies
              </h3>
              <div className="rounded-lg border border-slate-200 px-4">{accessPolicies.map(renderSettingRow)}</div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <BellRing className="h-3.5 w-3.5 text-[#0F294A]" />
                Notifications, Automated Backups &amp; Optional Future Channels
              </h3>
              <div className="rounded-lg border border-slate-200 px-4">
                {notificationBackupPolicies.map(renderSettingRow)}
              </div>
            </div>
          </div>
        )}
      </div>
    </form>
  );
}

export function BackupsAndAuditPanel() {
  const [backups, setBackups] = useState<BackupLogRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [securityStatus, setSecurityStatus] = useState<SecurityStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningBackup, setRunningBackup] = useState(false);
  const [runningDaily, setRunningDaily] = useState(false);
  const [backupNotes, setBackupNotes] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<BackupLogRecord | null>(null);
  const [restoreConfirmed, setRestoreConfirmed] = useState(false);
  const [restorePhrase, setRestorePhrase] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [bList, aList, sec] = await Promise.all([
        apiClient.listBackups(),
        apiClient.listAuditLogs({
          search,
          actor_role: roleFilter,
          entity_type: entityFilter,
          date_from: dateFrom,
          date_to: dateTo,
          limit: 200,
        }),
        apiClient.getSecurityStatus(),
      ]);
      setBackups(bList);
      setAuditLogs(aList);
      setSecurityStatus(sec);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load governance logs.');
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, entityFilter, dateFrom, dateTo]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRunBackup = async () => {
    setRunningBackup(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.runBackup(backupNotes || 'Manual snapshot from System Admin Governance console');
      setBackupNotes('');
      setFeedback(`Backup snapshot created: ${res.drive_file_name} (${res.file_size_bytes.toLocaleString()} bytes).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create backup snapshot.');
    } finally {
      setRunningBackup(false);
    }
  };

  const handleRunDailyCycle = async () => {
    setRunningDaily(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.runDailyBackup(true);
      setFeedback(
        res.ran && res.backup
          ? `Automated daily backup completed: ${res.backup.drive_file_name}.`
          : res.reason || 'Daily backup cycle checked.'
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run automated daily backup.');
    } finally {
      setRunningDaily(false);
    }
  };

  const handleConfirmRestore = async (e: FormEvent) => {
    e.preventDefault();
    if (!restoreTarget) return;
    setRestoring(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.restoreBackup(restoreTarget.backup_id, {
        confirm: restoreConfirmed,
        confirmation_phrase: restorePhrase,
      });
      setFeedback(
        `Restored system state from ${res.restored_from_backup_id}. Pre-restore safety snapshot ${res.pre_restore_backup_id} was automatically preserved.`
      );
      setRestoreTarget(null);
      setRestoreConfirmed(false);
      setRestorePhrase('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup restoration failed.');
    } finally {
      setRestoring(false);
    }
  };

  const handleExportAuditCsv = () => {
    const headers = ['audit_id', 'timestamp', 'actor_role', 'actor_user_id', 'actor_college_id', 'action', 'entity_type', 'entity_id', 'summary'];
    const escapeCell = (v: unknown) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      headers.join(','),
      ...auditLogs.map((l) =>
        [
          l.audit_id,
          l.timestamp,
          l.actor_role,
          l.actor_user_id,
          l.actor_college_id || '',
          l.action,
          l.entity_type,
          l.entity_id,
          l.summary,
        ]
          .map(escapeCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `HED_Sargodha_Audit_Logs_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  return (
    <div className="space-y-6">
      {/* Data Security Overview */}
      {securityStatus ? (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                <Lock className="h-5 w-5 text-[#0F294A]" />
                Data Protection &amp; Security Posture
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Active session governance, credential protection, file upload validation, and historical record safeguards.
              </p>
            </div>
            <span className="text-xs font-mono text-[#15803D] font-semibold">
              Daily Auto-Backup: {securityStatus.auto_daily_backup_enabled ? 'ENABLED' : 'PAUSED'}
            </span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
            <div className="p-3.5 rounded-lg bg-slate-50">
              <p className="text-xs text-slate-500">Active Sessions</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                {securityStatus.active_sessions_count}
              </p>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50">
              <p className="text-xs text-slate-500">Locked Accounts</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                {securityStatus.locked_accounts_count}
              </p>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50">
              <p className="text-xs text-slate-500">Immutable Audit Logs</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                {securityStatus.total_audit_logs}
              </p>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50">
              <p className="text-xs text-slate-500">Backup Snapshots</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                {securityStatus.total_backups}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 pt-4 border-t border-slate-100">
            {securityStatus.protections.map((p) => (
              <div key={p.code} className="text-xs">
                <p className="font-semibold text-slate-900">{p.label}</p>
                <p className="text-slate-600 mt-0.5 leading-relaxed">{p.detail}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Backups & Confirmed Restoration Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Archive className="h-5 w-5 text-[#0F294A]" />
              Automated Daily Backups &amp; Confirmed Restoration
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Snapshots back up all 28 worksheets, examinations, students, results, dynamic forms, responses, and uploaded files.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={backupNotes}
              onChange={(e) => setBackupNotes(e.target.value)}
              placeholder="Optional backup note..."
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
            <button
              type="button"
              onClick={handleRunBackup}
              disabled={runningBackup}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-60 whitespace-nowrap"
            >
              <HardDriveDownload className="h-4 w-4" />
              {runningBackup ? 'Creating...' : 'Create Manual Snapshot'}
            </button>
            <button
              type="button"
              onClick={handleRunDailyCycle}
              disabled={runningDaily}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" />
              {runningDaily ? 'Running...' : 'Run Daily Backup'}
            </button>
          </div>
        </div>

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          {loading ? (
            <p className="text-sm text-slate-500">Loading backup history...</p>
          ) : backups.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
              No backup snapshots recorded yet. Click &ldquo;Create Manual Snapshot&rdquo; or &ldquo;Run Daily Backup&rdquo; to generate the first archive.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-semibold">Backup ID</th>
                  <th className="py-2.5 pr-4 font-semibold">Type</th>
                  <th className="py-2.5 pr-4 font-semibold">Snapshot &amp; Dataset Coverage</th>
                  <th className="py-2.5 pr-4 font-semibold">Size</th>
                  <th className="py-2.5 pr-4 font-semibold">Status</th>
                  <th className="py-2.5 pr-4 font-semibold">Created</th>
                  <th className="py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backups.map((b) => (
                  <tr key={b.backup_id} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-mono text-xs text-slate-700">{b.backup_id}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-700">{b.backup_type}</td>
                    <td className="py-3 pr-4">
                      <p className="font-mono text-xs text-slate-900">{b.drive_file_name}</p>
                      {b.manifest ? (
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          {b.manifest.worksheets} tables · {b.manifest.examinations} exams · {b.manifest.students} students · {b.manifest.result_entries} results · {b.manifest.form_templates} forms · {b.manifest.uploaded_files} files
                        </p>
                      ) : null}
                      {b.notes ? <p className="text-xs text-slate-500 mt-0.5">{b.notes}</p> : null}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {(Number(b.file_size_bytes || 0) / 1024).toFixed(1)} KB
                    </td>
                    <td className="py-3 pr-4 text-xs font-medium text-[#15803D]">{b.status}</td>
                    <td className="py-3 pr-4 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(b.created_at).toLocaleString('en-PK')}
                    </td>
                    <td className="py-3 text-right">
                      {b.can_restore ? (
                        <button
                          type="button"
                          onClick={() => {
                            setRestoreTarget(b);
                            setRestoreConfirmed(false);
                            setRestorePhrase('');
                            setError(null);
                          }}
                          className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-100 whitespace-nowrap"
                        >
                          Restore...
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Audit Logs Explorer */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <FileSearch className="h-5 w-5 text-[#0F294A]" />
              Immutable System Audit Logs
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Complete audit trail covering logins, failed attempts, account resets, assignments, imports, marks, forms, reports, and restorations.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportAuditCsv}
            disabled={auditLogs.length === 0}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 self-start"
          >
            <Download className="h-4 w-4" />
            Export Audit CSV
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <select
            aria-label="Filter audit logs by actor role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All Roles</option>
            <option value="SYSTEM_ADMIN">System Admin</option>
            <option value="DISTRICT_FOCAL_PERSON">District Focal Person</option>
            <option value="COLLEGE_CONTROLLER">College Controller</option>
            <option value="TEACHER">Teacher</option>
            <option value="SYSTEM">System</option>
          </select>

          <select
            aria-label="Filter audit logs by entity"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All Entities</option>
            <option value="Users">Users &amp; Auth</option>
            <option value="Teacher_Assignments">Teacher Assignments</option>
            <option value="Students">Students</option>
            <option value="Import_Logs">Student Imports</option>
            <option value="Teacher_Submissions">Teacher Results</option>
            <option value="College_Submissions">College Submissions</option>
            <option value="Form_Templates">Dynamic Forms</option>
            <option value="Form_Submissions">Form Responses</option>
            <option value="Reports">Reports &amp; Exports</option>
            <option value="Backup_Logs">Backups &amp; Restores</option>
            <option value="Settings">Settings &amp; Policies</option>
          </select>

          <input
            aria-label="Audit logs date from"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />

          <input
            aria-label="Audit logs date to"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action or summary..."
            className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>

        <div className="mt-4 overflow-x-auto">
          {loading ? (
            <p className="text-sm text-slate-500">Loading audit logs...</p>
          ) : auditLogs.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No audit events match the selected filter.</p>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-semibold">Timestamp</th>
                  <th className="py-2.5 pr-4 font-semibold">Actor</th>
                  <th className="py-2.5 pr-4 font-semibold">Action</th>
                  <th className="py-2.5 pr-4 font-semibold">Entity</th>
                  <th className="py-2.5 font-semibold">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.audit_id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleString('en-PK')}
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      <span className="font-medium text-slate-800">{log.actor_role}</span>
                      <span className="block font-mono text-slate-500">{log.actor_user_id}</span>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-[#0F294A]">{log.action}</td>
                    <td className="py-2.5 pr-4 text-xs text-slate-600">
                      {log.entity_type}
                      {log.entity_id ? ` · ${log.entity_id}` : ''}
                    </td>
                    <td className="py-2.5 text-xs text-slate-700">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Confirmed Backup Restoration Modal */}
      {restoreTarget ? (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-backup-title"
        >
          <form
            onSubmit={handleConfirmRestore}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
                Authorized System Restoration
              </p>
              <h3 id="restore-backup-title" className="mt-1 text-lg font-semibold text-slate-900">
                Restore Backup {restoreTarget.backup_id}
              </h3>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Restoring <span className="font-mono text-slate-900">{restoreTarget.drive_file_name}</span> will first create an automatic{' '}
                <span className="font-mono">PRE_RESTORE</span> safety snapshot of the current database, preserve all backup &amp; audit history, and revert academic, student, result, and form tables to this backup.
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={restoreConfirmed}
                onChange={(e) => setRestoreConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0F294A]"
              />
              <span>
                I confirm that I have verified this snapshot and authorize restoring the District Sargodha database state.
              </span>
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Type <span className="font-mono text-[#0F294A]">RESTORE {restoreTarget.backup_id}</span> to proceed
              </label>
              <input
                type="text"
                value={restorePhrase}
                onChange={(e) => setRestorePhrase(e.target.value)}
                placeholder={`RESTORE ${restoreTarget.backup_id}`}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                required
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setRestoreTarget(null);
                  setRestoreConfirmed(false);
                  setRestorePhrase('');
                }}
                disabled={restoring}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  restoring ||
                  !restoreConfirmed ||
                  restorePhrase.trim() !== `RESTORE ${restoreTarget.backup_id}`
                }
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
              >
                {restoring ? 'Restoring Snapshot...' : 'Confirm & Restore Backup'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
