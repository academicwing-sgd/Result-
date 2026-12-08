/**
 * Google Drive Backup & Snapshot Service for GAS Backend.
 */
const DriveService = {
  listBackups: function (token) {
    Security.requireSession(token, ['SYSTEM_ADMIN']);
    return SheetRepository.readAll('Backup_Logs').reverse().slice(0, 100);
  },

  runBackup: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN']);
    const rootId = ensureDriveFolderHierarchy_();
    const rootFolder = DriveApp.getFolderById(rootId);
    const it = rootFolder.getFoldersByName('DailyBackups');
    const backupsFolder = it.hasNext() ? it.next() : rootFolder.createFolder('DailyBackups');

    const ss = getCentralSpreadsheet_();
    const stamp = Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd_HHmmss');
    const fileName = 'HED_Sargodha_Workbook_Snapshot_' + stamp;
    const copyFile = DriveApp.getFileById(ss.getId()).makeCopy(fileName, backupsFolder);

    const record = {
      backup_id: 'BKP-' + Utilities.getUuid().slice(0, 10),
      backup_type: 'MANUAL',
      trigger_user_id: auth.user.user_id,
      drive_file_id: copyFile.getId(),
      drive_file_name: fileName,
      file_size_bytes: copyFile.getSize(),
      status: 'SUCCESS',
      notes: String((payload && payload.notes) || 'Manual Google Drive spreadsheet snapshot'),
      created_at: new Date().toISOString()
    };
    SheetRepository.appendRow('Backup_Logs', record);
    AuditNotificationService.log(auth.user, 'BACKUP_CREATED', 'Backup_Logs', record.backup_id, 'Created Google Drive backup ' + fileName, record, ipHash);
    return Object.assign({}, record, { can_restore: true });
  },

  runDailyBackup: function (token, payload, ipHash) {
    const auth = token ? Security.requireSession(token, ['SYSTEM_ADMIN']) : null;
    const settings = SheetRepository.readAll('Settings');
    const enabledRow = settings.find(function (s) { return String(s.setting_key) === 'auto_daily_backup_enabled'; });
    const enabled = !enabledRow || String(enabledRow.setting_value) !== 'false';
    const force = Boolean(payload && payload.force === true);
    if (!force && !enabled) {
      return { ran: false, reason: 'Automated daily backups are disabled in System Settings.' };
    }
    const today = new Date().toISOString().slice(0, 10);
    const already = SheetRepository.readAll('Backup_Logs').some(function (b) {
      return (b.backup_type === 'DAILY_AUTO' || b.backup_type === 'DAILY_SCHEDULED') &&
        b.status === 'SUCCESS' && String(b.created_at).slice(0, 10) === today;
    });
    if (!force && already) {
      return { ran: false, reason: 'Daily backup already completed for today.' };
    }
    const rootId = ensureDriveFolderHierarchy_();
    const rootFolder = DriveApp.getFolderById(rootId);
    const it = rootFolder.getFoldersByName('DailyBackups');
    const backupsFolder = it.hasNext() ? it.next() : rootFolder.createFolder('DailyBackups');
    const ss = getCentralSpreadsheet_();
    const stamp = Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd_HHmmss');
    const fileName = 'HED_Sargodha_DailyAuto_' + stamp;
    const copyFile = DriveApp.getFileById(ss.getId()).makeCopy(fileName, backupsFolder);
    const record = {
      backup_id: 'BKP-' + Utilities.getUuid().slice(0, 10),
      backup_type: 'DAILY_AUTO',
      trigger_user_id: auth ? auth.user.user_id : 'SYSTEM_SCHEDULER',
      drive_file_id: copyFile.getId(),
      drive_file_name: fileName,
      file_size_bytes: copyFile.getSize(),
      status: 'SUCCESS',
      notes: 'Automated daily Google Drive snapshot covering all 28 worksheets',
      created_at: new Date().toISOString()
    };
    SheetRepository.appendRow('Backup_Logs', record);
    AuditNotificationService.log(auth ? auth.user : null, 'DAILY_BACKUP_CREATED', 'Backup_Logs', record.backup_id, 'Created daily Google Drive backup ' + fileName, record, ipHash || 'SCHEDULER');
    return { ran: true, backup: record };
  },

  restoreBackup: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN']);
    const backupId = String((payload && payload.backup_id) || '').trim();
    const row = SheetRepository.readAll('Backup_Logs').find(function (b) { return String(b.backup_id) === backupId; });
    if (!row) throw new Error('NOT_FOUND: Backup record not found.');
    const expectedPhrase = 'RESTORE ' + backupId;
    if (!payload || payload.confirm !== true || String(payload.confirmation_phrase || '').trim() !== expectedPhrase) {
      AuditNotificationService.log(auth.user, 'BACKUP_RESTORE_REJECTED', 'Backup_Logs', backupId, 'Rejected unconfirmed restore attempt for ' + backupId, null, ipHash);
      throw new Error('VALIDATION: Explicit confirmation and phrase "' + expectedPhrase + '" are required before restoring a backup.');
    }
    const backupSs = SpreadsheetApp.openById(String(row.drive_file_id));
    const preBackup = this.runBackup(token, { notes: 'Pre-restore safety snapshot before restoring ' + backupId }, ipHash);
    const targetSs = getCentralSpreadsheet_();
    SheetRepository.withLock(function () {
      Object.keys(SHEET_SCHEMAS).forEach(function (name) {
        if (name === 'Backup_Logs' || name === 'Audit_Logs' || name === 'Sessions') return;
        const srcSheet = backupSs.getSheetByName(name);
        const dstSheet = targetSs.getSheetByName(name);
        if (!srcSheet || !dstSheet) return;
        const values = srcSheet.getDataRange().getValues();
        dstSheet.clearContents();
        if (values.length > 0 && values[0].length > 0) {
          dstSheet.getRange(1, 1, values.length, values[0].length).setValues(values);
        }
      });
      SheetRepository.invalidateAllCaches();
    });
    const rstId = 'RST-' + Utilities.getUuid().slice(0, 10);
    const now = new Date().toISOString();
    SheetRepository.appendRow('Backup_Logs', {
      backup_id: rstId,
      backup_type: 'RESTORE',
      trigger_user_id: auth.user.user_id,
      drive_file_id: row.drive_file_id,
      drive_file_name: row.drive_file_name,
      file_size_bytes: row.file_size_bytes,
      status: 'SUCCESS',
      notes: 'Restored workbook from ' + backupId + ' (pre-restore snapshot: ' + preBackup.backup_id + ')',
      created_at: now
    });
    AuditNotificationService.log(auth.user, 'BACKUP_RESTORED', 'Backup_Logs', backupId, 'Restored Google Drive backup ' + backupId, { pre_restore_backup_id: preBackup.backup_id }, ipHash);
    return { restored: true, restored_from_backup_id: backupId, pre_restore_backup_id: preBackup.backup_id, restoration_log_id: rstId, restored_at: now };
  },

  getSecurityStatus: function (token) {
    Security.requireSession(token, ['SYSTEM_ADMIN']);
    const nowIso = new Date().toISOString();
    const sessions = SheetRepository.readAll('Sessions');
    const users = SheetRepository.readAll('Users');
    const logs = SheetRepository.readAll('Audit_Logs');
    const backups = SheetRepository.readAll('Backup_Logs');
    const getSet = function (k, fb) { return MasterDataService.getSetting_(k, fb); };
    return {
      active_sessions_count: sessions.filter(function (s) { return String(s.revoked).toUpperCase() !== 'TRUE' && String(s.expires_at) > nowIso; }).length,
      locked_accounts_count: users.filter(function (u) { return u.locked_until && String(u.locked_until) > nowIso; }).length,
      must_change_password_count: users.filter(function (u) { return String(u.is_active).toUpperCase() === 'TRUE' && String(u.must_change_password).toUpperCase() === 'TRUE'; }).length,
      total_audit_logs: logs.length,
      total_backups: backups.filter(function (b) { return String(b.backup_type) !== 'RESTORE'; }).length,
      last_backup_at: (backups.filter(function (b) { return String(b.backup_type) !== 'RESTORE'; }).pop() || {}).created_at || null,
      last_daily_auto_backup_at: (backups.filter(function (b) { return b.backup_type === 'DAILY_AUTO' || b.backup_type === 'DAILY_SCHEDULED'; }).pop() || {}).created_at || null,
      last_restore_at: (backups.filter(function (b) { return String(b.backup_type) === 'RESTORE'; }).pop() || {}).created_at || null,
      auto_daily_backup_enabled: getSet('auto_daily_backup_enabled', 'true') !== 'false',
      backup_retention_days: Number(getSet('backup_retention_days', '30')) || 30,
      max_upload_mb: Number(getSet('max_upload_mb', '5')) || 5,
      session_ttl_minutes: Number(getSet('session_ttl_minutes', '480')) || 480,
      session_idle_minutes: Number(getSet('session_idle_minutes', '60')) || 60,
      in_app_notifications_enabled: getSet('enable_in_app_notifications', 'true') !== 'false',
      future_email_notifications_enabled: getSet('future_email_notifications_enabled', 'false') === 'true',
      future_whatsapp_notifications_enabled: getSet('future_whatsapp_notifications_enabled', 'false') === 'true',
      protections: []
    };
  }
};
