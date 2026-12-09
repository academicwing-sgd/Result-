/**
 * Idempotent 28-Worksheet Initializer & Automated Daily Backup Scheduler
 * Never overwrites existing records or deletes existing worksheets.
 */
function initializeWorkbook28Sheets() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getCentralSpreadsheet_();
    const createdSheets = [];
    const verifiedSheets = [];

    Object.keys(SHEET_SCHEMAS).forEach(function (sheetName) {
      const expectedHeaders = SHEET_SCHEMAS[sheetName];
      let sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
        sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
        formatHeaderRow_(sheet, expectedHeaders.length);
        // Format data rows as plain text to preserve leading zeros and ISO date strings
        if (sheet.getMaxRows() > 1) {
          sheet.getRange(2, 1, sheet.getMaxRows() - 1, expectedHeaders.length).setNumberFormat('@');
        }
        createdSheets.push(sheetName);
      } else {
        const lastCol = Math.max(sheet.getLastColumn(), expectedHeaders.length);
        const currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
        const isFirstRowEmpty = currentHeaders.every(function (cell) { return cell === ''; });
        if (isFirstRowEmpty) {
          sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
          formatHeaderRow_(sheet, expectedHeaders.length);
        }
        verifiedSheets.push(sheetName);
      }
    });

    ensureDefaultSettings_(ss);
    ensureDriveFolderHierarchy_();
    SheetRepository.invalidateAllCaches();

    return {
      spreadsheetId: ss.getId(),
      spreadsheetUrl: ss.getUrl(),
      createdSheets: createdSheets,
      verifiedSheets: verifiedSheets,
      totalWorksheets: Object.keys(SHEET_SCHEMAS).length
    };
  } finally {
    lock.releaseLock();
  }
}

let _cachedCentralSpreadsheet = null;
let _cachedCentralSpreadsheetId = '';

function clearCentralSpreadsheetCache_() {
  _cachedCentralSpreadsheet = null;
  _cachedCentralSpreadsheetId = '';
}

function getCentralSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const ssId = props.getProperty(CONFIG.PROP_SPREADSHEET_ID) || '';
  if (ssId) {
    if (_cachedCentralSpreadsheet && _cachedCentralSpreadsheetId === ssId) {
      return _cachedCentralSpreadsheet;
    }
    _cachedCentralSpreadsheet = SpreadsheetApp.openById(ssId);
    _cachedCentralSpreadsheetId = ssId;
    return _cachedCentralSpreadsheet;
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    props.setProperty(CONFIG.PROP_SPREADSHEET_ID, active.getId());
    _cachedCentralSpreadsheet = active;
    _cachedCentralSpreadsheetId = active.getId();
    return active;
  }
  throw new Error('SPREADSHEET_ID is not configured in ScriptProperties.');
}

function formatHeaderRow_(sheet, colCount) {
  const range = sheet.getRange(1, 1, 1, colCount);
  range.setBackground('#0F294A');
  range.setFontColor('#FFFFFF');
  range.setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function ensureDefaultSettings_(ss) {
  const sheet = ss.getSheetByName('Settings');
  const existing = sheet.getDataRange().getValues();
  const keys = {};
  for (let i = 1; i < existing.length; i++) {
    keys[String(existing[i][0])] = true;
  }
  const now = new Date().toISOString();
  const defaults = [
    ['active_academic_session', '2026-2027', 'STRING', 'Current academic session for District Sargodha colleges', 'SYSTEM', now],
    ['session_ttl_minutes', '480', 'NUMBER', 'Maximum absolute session lifetime in minutes', 'SYSTEM', now],
    ['session_idle_minutes', '60', 'NUMBER', 'Idle timeout in minutes before re-authentication', 'SYSTEM', now],
    ['max_upload_mb', '5', 'NUMBER', 'Maximum form file/image upload size in MB', 'SYSTEM', now],
    ['daily_backup_hour', '2', 'NUMBER', 'Hour of day (Asia/Karachi) for automated Drive snapshot', 'SYSTEM', now],
    ['default_pass_percentage', '33', 'NUMBER', 'Default passing percentage threshold for new examinations', 'SYSTEM', now],
    ['allow_late_submissions', 'false', 'BOOLEAN', 'Allow teachers and controllers to submit results after deadline', 'SYSTEM', now],
    ['require_controller_approval_before_district', 'true', 'BOOLEAN', 'Require College Controller approval before submitting results to District', 'SYSTEM', now],
    ['lock_approved_exams', 'true', 'BOOLEAN', 'Prevent modifying examinations once locked or archived', 'SYSTEM', now],
    ['allow_district_college_edits', 'true', 'BOOLEAN', 'Allow District Focal Person to register, edit, and toggle college records', 'SYSTEM', now],
    ['allow_controller_teacher_creation', 'true', 'BOOLEAN', 'Allow College Controllers to create teacher accounts within their college', 'SYSTEM', now],
    ['enforce_teacher_first_login_reset', 'true', 'BOOLEAN', 'Require newly created teacher accounts to change password on first login', 'SYSTEM', now],
    ['auto_daily_backup_enabled', 'true', 'BOOLEAN', 'Automatically create daily Google Drive snapshots covering all 28 worksheets', 'SYSTEM', now],
    ['backup_retention_days', '30', 'NUMBER', 'Number of days to retain automated daily backup snapshots', 'SYSTEM', now],
    ['deadline_reminder_days', '3', 'NUMBER', 'Send approaching-deadline notifications this many days before exam or form deadlines', 'SYSTEM', now],
    ['enable_in_app_notifications', 'true', 'BOOLEAN', 'Deliver real-time in-app notifications for academic, form, and governance events', 'SYSTEM', now],
    ['future_email_notifications_enabled', 'false', 'BOOLEAN', 'Optional future integration flag for SMTP email delivery', 'SYSTEM', now],
    ['future_whatsapp_notifications_enabled', 'false', 'BOOLEAN', 'Optional future integration flag for WhatsApp gateway delivery', 'SYSTEM', now]
  ];
  const toAppend = defaults.filter(function (row) { return !keys[row[0]]; });
  if (toAppend.length > 0) {
    const startRow = Math.max(2, sheet.getLastRow() + 1);
    const range = sheet.getRange(startRow, 1, toAppend.length, toAppend[0].length);
    range.setNumberFormat('@');
    range.setValues(toAppend);
  }
}

function ensureDriveFolderHierarchy_() {
  const props = PropertiesService.getScriptProperties();
  const rootId = props.getProperty(CONFIG.PROP_DRIVE_ROOT_FOLDER_ID);
  let rootFolder;
  if (rootId) {
    rootFolder = DriveApp.getFolderById(rootId);
  } else {
    const folders = DriveApp.getFoldersByName('HED_Sargodha_Exam_System');
    rootFolder = folders.hasNext() ? folders.next() : DriveApp.createFolder('HED_Sargodha_Exam_System');
    props.setProperty(CONFIG.PROP_DRIVE_ROOT_FOLDER_ID, rootFolder.getId());
  }
  ['FormUploads', 'ImportFiles', 'DailyBackups', 'GeneratedReports'].forEach(function (subName) {
    const it = rootFolder.getFoldersByName(subName);
    if (!it.hasNext()) {
      rootFolder.createFolder(subName);
    }
  });
  return rootFolder.getId();
}

/**
 * Installs an idempotent time-driven daily backup & deadline reminder trigger (2:00 AM Asia/Karachi).
 * Run once manually from the Apps Script Editor after setting ScriptProperties.
 */
function installDailyAutomationTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (t.getHandlerFunction() === 'runScheduledDailyMaintenance') {
      ScriptApp.deleteTrigger(t);
    }
  });
  const hour = Math.min(23, Math.max(0, Number(MasterDataService.getSetting_('daily_backup_hour', '2')) || 2));
  ScriptApp.newTrigger('runScheduledDailyMaintenance')
    .timeBased()
    .everyDays(1)
    .atHour(hour)
    .inTimezone('Asia/Karachi')
    .create();
  return { installed: true, handler: 'runScheduledDailyMaintenance', hourKarachi: hour };
}

/**
 * Automated daily time-driven handler: executes daily Drive snapshot & checks approaching deadlines.
 */
function runScheduledDailyMaintenance() {
  SheetRepository.clearExecCache();
  try {
    DriveService.runDailyBackup(null, { force: false }, 'SCHEDULER');
  } catch (err) {
    AuditNotificationService.log(null, 'DAILY_BACKUP_FAILED', 'Backup_Logs', 'SCHEDULER', 'Scheduled daily backup error: ' + err.message, {}, 'SCHEDULER');
  }
  try {
    AuditNotificationService.checkApproachingDeadlines(null);
  } catch (_err) {
    // Non-fatal reminder sweep error
  }
}
