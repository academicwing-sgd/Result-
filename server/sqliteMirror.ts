import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../src/types/domain.ts';
import { handleFormSqliteAction } from './formEngine.ts';
import { handleReportSqliteAction } from './reportEngine.ts';
import {
  createDatabaseBackup,
  getNotificationsFeedForUser,
  getSecurityStatus,
  listBackupsWithManifest,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  restoreDatabaseBackup,
  runAutomatedDailyBackupIfDue,
  sendTargetedReminders,
  sweepApproachingDeadlines,
} from './governanceEngine.ts';

const RUNTIME_PEPPER = process.env.PASSWORD_PEPPER || crypto.randomBytes(32).toString('hex');
const SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 60 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

function resolveDbPath(): string {
  return process.env.SQLITE_DB_PATH
    ? path.resolve(process.env.SQLITE_DB_PATH)
    : path.resolve(process.cwd(), '.data', 'hed_sargodha.sqlite');
}

export function initLocalDatabase(): void {
  getDb();
}

export function runBackgroundGovernanceTick(): {
  dailyBackup: { ran: boolean; reason?: string };
  deadlines: { created_count: number };
} {
  const db = getDb();
  const dbFilePath = resolveDbPath();
  const dailyBackup = runAutomatedDailyBackupIfDue(db, dbFilePath, {
    writeAudit,
    writeNotification,
    getSettingValue,
  });
  const deadlines = sweepApproachingDeadlines(db, {
    writeNotification,
    getSettingValue,
  });
  return {
    dailyBackup: { ran: dailyBackup.ran, reason: dailyBackup.reason },
    deadlines,
  };
}

export function resetDbHandleForTests(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }
}

function getDb(): DatabaseSync {
  const targetPath = resolveDbPath();
  if (dbInstance && currentDbPath === targetPath) return dbInstance;
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 8000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeAll28Tables(db);
  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

function initializeAll28Tables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS Colleges (
      college_id TEXT PRIMARY KEY,
      college_code TEXT UNIQUE NOT NULL,
      college_name TEXT NOT NULL,
      tehsil TEXT,
      gender_type TEXT,
      sector TEXT,
      principal_name TEXT,
      contact_phone TEXT,
      email TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Users (
      user_id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      role TEXT NOT NULL,
      college_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Teachers (
      teacher_id TEXT PRIMARY KEY,
      user_id TEXT UNIQUE NOT NULL,
      college_id TEXT NOT NULL,
      employee_code TEXT,
      cnic_last4 TEXT,
      designation TEXT,
      department TEXT,
      phone TEXT,
      qualification TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Subjects (
      subject_id TEXT PRIMARY KEY,
      subject_code TEXT UNIQUE NOT NULL,
      subject_name TEXT NOT NULL,
      stream TEXT,
      default_max_marks REAL NOT NULL DEFAULT 100,
      default_pass_marks REAL NOT NULL DEFAULT 33,
      grading_mode TEXT NOT NULL DEFAULT 'MARKS',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Classes (
      class_id TEXT PRIMARY KEY,
      class_code TEXT UNIQUE NOT NULL,
      class_name TEXT NOT NULL,
      year_level INTEGER NOT NULL,
      program_group TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Teacher_Assignments (
      assignment_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL,
      teacher_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      academic_session TEXT NOT NULL,
      section_name TEXT,
      assigned_by TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Students (
      student_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL,
      roll_no TEXT NOT NULL,
      registration_no TEXT,
      student_name TEXT NOT NULL,
      father_name TEXT,
      class_id TEXT NOT NULL,
      section_name TEXT,
      enrolled_subject_ids TEXT NOT NULL DEFAULT '[]',
      admission_year TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      import_batch_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Examinations (
      exam_id TEXT PRIMARY KEY,
      exam_code TEXT UNIQUE NOT NULL,
      exam_title TEXT NOT NULL,
      exam_type TEXT NOT NULL,
      academic_session TEXT NOT NULL,
      start_date TEXT,
      end_date TEXT,
      submission_deadline TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Exam_Classes (
      exam_class_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS Exam_Subjects (
      exam_subject_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      grading_mode TEXT NOT NULL DEFAULT 'MARKS',
      max_marks REAL NOT NULL DEFAULT 100,
      pass_marks REAL NOT NULL DEFAULT 33,
      is_enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS Student_Exam_Registrations (
      registration_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      is_eligible INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Result_Entries (
      result_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      teacher_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      marks_obtained REAL,
      max_marks REAL NOT NULL,
      pass_marks REAL NOT NULL,
      is_absent INTEGER NOT NULL DEFAULT 0,
      computed_status TEXT NOT NULL,
      teacher_remark TEXT,
      submission_id TEXT,
      entered_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Teacher_Submissions (
      submission_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      teacher_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      total_students INTEGER NOT NULL DEFAULT 0,
      appeared_count INTEGER NOT NULL DEFAULT 0,
      absent_count INTEGER NOT NULL DEFAULT 0,
      passed_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      pass_percentage REAL NOT NULL DEFAULT 0,
      submitted_at TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      controller_remarks TEXT,
      version_no INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Subject_Summary (
      subject_summary_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      teacher_id TEXT NOT NULL,
      total_registered INTEGER NOT NULL DEFAULT 0,
      appeared INTEGER NOT NULL DEFAULT 0,
      absent INTEGER NOT NULL DEFAULT 0,
      passed INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0,
      pass_percentage REAL NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL,
      computed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS College_Summary (
      college_summary_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      total_subjects INTEGER NOT NULL DEFAULT 0,
      approved_subjects INTEGER NOT NULL DEFAULT 0,
      total_candidates INTEGER NOT NULL DEFAULT 0,
      total_appeared INTEGER NOT NULL DEFAULT 0,
      total_absent INTEGER NOT NULL DEFAULT 0,
      total_passed INTEGER NOT NULL DEFAULT 0,
      total_failed INTEGER NOT NULL DEFAULT 0,
      overall_pass_percentage REAL NOT NULL DEFAULT 0,
      computed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS College_Submissions (
      college_submission_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      college_summary_id TEXT NOT NULL,
      report_date TEXT NOT NULL,
      submitted_by TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SUBMITTED',
      controller_note TEXT,
      report_drive_file_id TEXT,
      version_no INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS District_Reviews (
      review_id TEXT PRIMARY KEY,
      college_submission_id TEXT NOT NULL,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      reviewer_user_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      remarks TEXT,
      reviewed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Form_Templates (
      form_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      scope_level TEXT NOT NULL,
      owner_college_id TEXT,
      created_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      allow_multiple_submissions INTEGER NOT NULL DEFAULT 0,
      sections_json TEXT NOT NULL DEFAULT '[]',
      deadline_at TEXT,
      published_at TEXT,
      closed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Form_Fields (
      field_id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      section_id TEXT,
      field_order INTEGER NOT NULL,
      field_key TEXT NOT NULL,
      label TEXT NOT NULL,
      field_type TEXT NOT NULL,
      placeholder TEXT,
      help_text TEXT,
      is_required INTEGER NOT NULL DEFAULT 0,
      options_json TEXT NOT NULL DEFAULT '[]',
      validation_json TEXT NOT NULL DEFAULT '{}',
      conditional_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Form_Assignments (
      form_assignment_id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_college_id TEXT,
      target_user_id TEXT,
      assigned_by TEXT NOT NULL,
      assigned_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Form_Submissions (
      form_submission_id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      submitted_by_user_id TEXT NOT NULL,
      college_id TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      submitted_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Form_Responses (
      response_id TEXT PRIMARY KEY,
      form_submission_id TEXT NOT NULL,
      form_id TEXT NOT NULL,
      field_id TEXT NOT NULL,
      field_key TEXT NOT NULL,
      value_text TEXT,
      value_json TEXT,
      drive_file_id TEXT,
      drive_file_name TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Audit_Logs (
      audit_id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      actor_college_id TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      summary TEXT NOT NULL,
      metadata_json TEXT,
      ip_hash TEXT
    );

    CREATE TABLE IF NOT EXISTS Notifications (
      notification_id TEXT PRIMARY KEY,
      recipient_user_id TEXT,
      recipient_role TEXT,
      college_id TEXT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      reference_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      value_type TEXT NOT NULL,
      description TEXT,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Backup_Logs (
      backup_id TEXT PRIMARY KEY,
      backup_type TEXT NOT NULL,
      trigger_user_id TEXT NOT NULL,
      drive_file_id TEXT,
      drive_file_name TEXT,
      file_size_bytes INTEGER,
      status TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Import_Logs (
      import_batch_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      file_name TEXT NOT NULL,
      drive_file_id TEXT,
      total_rows INTEGER NOT NULL,
      inserted_rows INTEGER NOT NULL,
      updated_rows INTEGER NOT NULL,
      failed_rows INTEGER NOT NULL,
      error_report_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Form_File_Blobs (
      file_id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      college_id TEXT,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      data_base64 TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Sessions (
      session_id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      college_id TEXT,
      ip_hash TEXT,
      user_agent TEXT,
      issued_at TEXT NOT NULL,
      last_activity_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS Notification_Reads (
      user_id TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      read_at TEXT NOT NULL,
      PRIMARY KEY (user_id, notification_id)
    );

    CREATE TABLE IF NOT EXISTS Grace_Marks (
      grace_id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL,
      college_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      original_marks REAL NOT NULL,
      grace_marks REAL NOT NULL,
      final_marks REAL NOT NULL,
      max_marks REAL NOT NULL,
      pass_marks REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      applied_by_user_id TEXT NOT NULL,
      applied_by_name TEXT NOT NULL,
      applied_at TEXT NOT NULL,
      UNIQUE (exam_id, college_id, student_id, subject_id)
    );

    CREATE TABLE IF NOT EXISTS Student_Contacts (
      contact_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      mobile_number TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE (college_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS Result_Dispatch_Logs (
      dispatch_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL,
      exam_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      wa_status TEXT NOT NULL DEFAULT 'NOT_OPENED',
      sms_status TEXT NOT NULL DEFAULT 'NOT_OPENED',
      wa_opened_at TEXT,
      wa_confirmed_at TEXT,
      sms_opened_at TEXT,
      sms_confirmed_at TEXT,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE (college_id, exam_id, student_id)
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_token ON Sessions(token_hash, revoked);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON Sessions(user_id, revoked);
    CREATE INDEX IF NOT EXISTS idx_users_role_college ON Users(role, college_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_users_username ON Users(username);
    CREATE INDEX IF NOT EXISTS idx_teachers_college_user ON Teachers(college_id, user_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_students_college_class ON Students(college_id, class_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_students_college_active ON Students(college_id, is_active, class_id, roll_no);
    CREATE INDEX IF NOT EXISTS idx_assignments_scope ON Teacher_Assignments(college_id, teacher_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_teacher_sub_scope ON Teacher_Submissions(exam_id, college_id, status);
    CREATE INDEX IF NOT EXISTS idx_results_scope ON Result_Entries(exam_id, college_id, class_id, subject_id, teacher_id);
    CREATE INDEX IF NOT EXISTS idx_grace_marks_scope ON Grace_Marks(exam_id, college_id, student_id, subject_id);
    CREATE INDEX IF NOT EXISTS idx_student_contacts_college ON Student_Contacts(college_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_dispatch_logs_scope ON Result_Dispatch_Logs(college_id, exam_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_ser_scope ON Student_Exam_Registrations(exam_id, college_id, class_id, subject_id);
    CREATE INDEX IF NOT EXISTS idx_exam_subjects_scope ON Exam_Subjects(exam_id, class_id, subject_id, is_enabled);
    CREATE INDEX IF NOT EXISTS idx_college_sub_exam ON College_Submissions(exam_id, college_id, version_no);
    CREATE INDEX IF NOT EXISTS idx_audit_time_role ON Audit_Logs(timestamp, actor_role, entity_type);
    CREATE INDEX IF NOT EXISTS idx_notifications_scope ON Notifications(recipient_user_id, recipient_role, college_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_form_submissions_scope ON Form_Submissions(form_id, submitted_by_user_id, college_id);
    CREATE INDEX IF NOT EXISTS idx_form_responses_sub ON Form_Responses(form_submission_id, form_id);
  `);

  // Normalize any earlier Stage 2 role identifiers without altering existing data.
  db.exec(`
    UPDATE Users SET role = 'DISTRICT_FOCAL_PERSON' WHERE role = 'DISTRICT_FOCAL';
    UPDATE Users SET role = 'TEACHER' WHERE role = 'COLLEGE_TEACHER';
    UPDATE Sessions SET role = 'DISTRICT_FOCAL_PERSON' WHERE role = 'DISTRICT_FOCAL';
    UPDATE Sessions SET role = 'TEACHER' WHERE role = 'COLLEGE_TEACHER';
  `);

  // Idempotent column migrations for Stage 6 & Stage 7 metadata
  const ensureColumn = (tableName: string, columnName: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === columnName)) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition};`);
    }
  };
  ensureColumn('Teacher_Submissions', 'workflow_status', "TEXT NOT NULL DEFAULT 'DRAFT'");
  ensureColumn('College_Submissions', 'workflow_status', "TEXT NOT NULL DEFAULT 'DISTRICT_SUBMITTED'");
  ensureColumn('College_Submissions', 'district_remarks', "TEXT DEFAULT ''");
  ensureColumn('College_Submissions', 'reviewed_by', 'TEXT');
  ensureColumn('College_Submissions', 'reviewed_at', 'TEXT');
  ensureColumn('College_Submissions', 'snapshot_json', "TEXT DEFAULT ''");
  ensureColumn('District_Reviews', 'workflow_status', "TEXT NOT NULL DEFAULT 'DISTRICT_ACCEPTED'");

  ensureColumn('Form_Templates', 'owner_role', "TEXT NOT NULL DEFAULT 'DISTRICT_FOCAL_PERSON'");
  ensureColumn('Form_Templates', 'instructions', "TEXT DEFAULT ''");
  ensureColumn('Form_Templates', 'is_mandatory', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('Form_Templates', 'allow_edit_before_deadline', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('Form_Templates', 'is_multipage', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('Form_Templates', 'version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('Form_Templates', 'version_history_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('Form_Fields', 'default_value', "TEXT DEFAULT ''");
  ensureColumn('Form_Assignments', 'status', "TEXT NOT NULL DEFAULT 'ACTIVE'");
  ensureColumn('Form_Submissions', 'form_version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('Form_Submissions', 'schema_snapshot_json', "TEXT DEFAULT ''");
  ensureColumn('Form_Responses', 'updated_at', 'TEXT');

  db.exec(`
    UPDATE Teacher_Submissions
    SET workflow_status = CASE status
      WHEN 'SUBMITTED' THEN 'TEACHER_SUBMITTED'
      WHEN 'RETURNED' THEN 'CONTROLLER_RETURNED'
      WHEN 'APPROVED' THEN 'CONTROLLER_APPROVED'
      ELSE 'DRAFT'
    END
    WHERE workflow_status IS NULL OR workflow_status = '' OR (workflow_status = 'DRAFT' AND status != 'DRAFT');

    UPDATE College_Submissions
    SET workflow_status = CASE status
      WHEN 'APPROVED' THEN 'DISTRICT_ACCEPTED'
      WHEN 'RETURNED' THEN 'DISTRICT_RETURNED'
      ELSE 'DISTRICT_SUBMITTED'
    END
    WHERE workflow_status IS NULL OR workflow_status = '' OR (workflow_status = 'DISTRICT_SUBMITTED' AND status != 'SUBMITTED');

    UPDATE District_Reviews
    SET workflow_status = CASE decision
      WHEN 'RETURNED' THEN 'DISTRICT_RETURNED'
      ELSE 'DISTRICT_ACCEPTED'
    END
    WHERE workflow_status IS NULL OR workflow_status = '' OR (workflow_status = 'DISTRICT_ACCEPTED' AND decision != 'APPROVED');
  `);

  const now = new Date().toISOString();
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO Settings (setting_key, setting_value, value_type, description, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertSetting.run('active_academic_session', '2026-2027', 'STRING', 'Current academic session for District Sargodha colleges', 'SYSTEM', now);
  insertSetting.run('session_ttl_minutes', '480', 'NUMBER', 'Maximum absolute session lifetime in minutes', 'SYSTEM', now);
  insertSetting.run('session_idle_minutes', '60', 'NUMBER', 'Idle timeout in minutes before re-authentication', 'SYSTEM', now);
  insertSetting.run('max_upload_mb', '5', 'NUMBER', 'Maximum form file/image upload size in MB', 'SYSTEM', now);
  insertSetting.run('default_pass_percentage', '33', 'NUMBER', 'Default passing percentage threshold for new examinations', 'SYSTEM', now);
  insertSetting.run('allow_late_submissions', 'false', 'BOOLEAN', 'Allow teachers and controllers to submit results after deadline', 'SYSTEM', now);
  insertSetting.run('require_controller_approval_before_district', 'true', 'BOOLEAN', 'Require College Controller approval before submitting results to District', 'SYSTEM', now);
  insertSetting.run('lock_approved_exams', 'true', 'BOOLEAN', 'Prevent modifying examinations once locked or archived', 'SYSTEM', now);
  insertSetting.run('allow_district_college_edits', 'true', 'BOOLEAN', 'Allow District Focal Person to register, edit, and toggle college records', 'SYSTEM', now);
  insertSetting.run('allow_controller_teacher_creation', 'true', 'BOOLEAN', 'Allow College Controllers to create teacher accounts within their college', 'SYSTEM', now);
  insertSetting.run('enforce_teacher_first_login_reset', 'true', 'BOOLEAN', 'Require newly created teacher accounts to change password on first login', 'SYSTEM', now);
  insertSetting.run('auto_daily_backup_enabled', 'true', 'BOOLEAN', 'Automatically create daily encrypted-hash database & file snapshots covering all 28 worksheets', 'SYSTEM', now);
  insertSetting.run('backup_retention_days', '30', 'NUMBER', 'Number of days to retain automated daily backup files on disk', 'SYSTEM', now);
  insertSetting.run('deadline_reminder_days', '3', 'NUMBER', 'Send approaching-deadline notifications this many days before exam or form deadlines', 'SYSTEM', now);
  insertSetting.run('enable_in_app_notifications', 'true', 'BOOLEAN', 'Deliver real-time in-app notifications for academic, form, and governance events', 'SYSTEM', now);
  insertSetting.run('future_email_notifications_enabled', 'false', 'BOOLEAN', 'Optional future integration flag for SMTP email delivery (not active in Stage 9)', 'SYSTEM', now);
  insertSetting.run('future_whatsapp_notifications_enabled', 'false', 'BOOLEAN', 'Optional future integration flag for WhatsApp gateway delivery (not active in Stage 9)', 'SYSTEM', now);
}

function getSettingValue(db: DatabaseSync, key: string, fallback: string): string {
  const row = db.prepare('SELECT setting_value FROM Settings WHERE setting_key = ?').get(key) as
    | { setting_value: string }
    | undefined;
  return row ? String(row.setting_value) : fallback;
}

function upsertSettingValue(
  db: DatabaseSync,
  key: string,
  value: string,
  description: string,
  updatedBy: string,
  now: string
): void {
  db.prepare(`
    INSERT INTO Settings (setting_key, setting_value, value_type, description, updated_by, updated_at)
    VALUES (?, ?, 'STRING', ?, ?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET
      setting_value = excluded.setting_value,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(key, value, description, updatedBy, now);
}

const ACADEMIC_SCHEME_KEY = 'ACADEMIC_SCHEME_CONFIG_JSON';

interface StoredAcademicSchemeState {
  version: number;
  groups: Record<string, unknown>;
  is_locked: boolean;
  locked_at: string | null;
  locked_by: string | null;
  locked_by_name: string | null;
  updated_at: string | null;
  updated_by: string | null;
  updated_by_name: string | null;
}

function readAcademicSchemeState(db: DatabaseSync): StoredAcademicSchemeState {
  const empty: StoredAcademicSchemeState = {
    version: 1,
    groups: {},
    is_locked: false,
    locked_at: null,
    locked_by: null,
    locked_by_name: null,
    updated_at: null,
    updated_by: null,
    updated_by_name: null,
  };
  const raw = getSettingValue(db, ACADEMIC_SCHEME_KEY, '');
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredAcademicSchemeState>;
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      version: Number(parsed.version) || 1,
      groups: parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : {},
      is_locked: Boolean(parsed.is_locked),
      locked_at: parsed.locked_at || null,
      locked_by: parsed.locked_by || null,
      locked_by_name: parsed.locked_by_name || null,
      updated_at: parsed.updated_at || null,
      updated_by: parsed.updated_by || null,
      updated_by_name: parsed.updated_by_name || null,
    };
  } catch {
    return empty;
  }
}

function writeAcademicSchemeState(
  db: DatabaseSync,
  state: StoredAcademicSchemeState,
  updatedBy: string,
  now: string
): void {
  upsertSettingValue(
    db,
    ACADEMIC_SCHEME_KEY,
    JSON.stringify(state),
    'Part-I and Part-II classes and subjects scheme with SysAdmin lock state',
    updatedBy,
    now
  );
}

function assertControllerSchemeUnlocked(db: DatabaseSync, role: string): void {
  if (role !== 'COLLEGE_CONTROLLER') return;
  const scheme = readAcademicSchemeState(db);
  if (scheme.is_locked) {
    throw new Error(
      'LOCKED: Academic classes & subjects setup is locked by the System Administrator. Existing records remain safe and read-only.'
    );
  }
}

const ASSIGNMENT_ROSTER_EXCLUSIONS_KEY = 'ASSIGNMENT_ROSTER_EXCLUSIONS_JSON';

interface StoredRosterExclusionEntry {
  hidden_student_ids: string[];
  updated_at: string;
  updated_by?: string | null;
}

type StoredRosterExclusionsMap = Record<string, StoredRosterExclusionEntry>;

function normalizeSectionTokenLocal(raw: unknown): string {
  const cleaned = String(raw || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  if (
    !cleaned ||
    cleaned === 'ALL' ||
    cleaned === 'ALL SECTIONS' ||
    cleaned === 'ALL / NO SECTION' ||
    cleaned === 'ALL/NO SECTION' ||
    cleaned === 'NO SECTION' ||
    cleaned === 'NONE' ||
    cleaned === 'UNASSIGNED' ||
    cleaned === 'N/A' ||
    cleaned === '-'
  ) {
    return '';
  }
  return cleaned.replace(/^(SECTION|SEC|GRP|GROUP)[\s.\-:#]+/i, '').trim();
}

function parseEnrolledSubjectTokensLocal(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || '').trim()).filter(Boolean);
  }
  const str = String(raw || '').trim();
  if (!str || str === '[]') return [];
  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) {
      return parsed.map((v) => String(v || '').trim()).filter(Boolean);
    }
    if (typeof parsed === 'string') {
      return parsed.split(/[,;|]+/).map((v) => v.trim()).filter(Boolean);
    }
  } catch {
    return str.split(/[,;|]+/).map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function matchesEnrolledSubjectLocal(
  tokens: string[],
  subjectId: string,
  subjectCode?: string
): boolean {
  if (tokens.length === 0) return true;
  const targetId = String(subjectId || '').trim().toUpperCase();
  const targetCode = String(subjectCode || '').trim().toUpperCase();
  for (const raw of tokens) {
    const tok = String(raw || '').trim().toUpperCase();
    if (!tok) continue;
    if (tok === targetId) return true;
    if (targetCode && tok === targetCode) return true;
  }
  return false;
}

function readRosterExclusionsMap(db: DatabaseSync): StoredRosterExclusionsMap {
  const raw = getSettingValue(db, ASSIGNMENT_ROSTER_EXCLUSIONS_KEY, '');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as StoredRosterExclusionsMap;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeRosterExclusionsMap(
  db: DatabaseSync,
  map: StoredRosterExclusionsMap,
  updatedBy: string,
  now: string
): void {
  upsertSettingValue(
    db,
    ASSIGNMENT_ROSTER_EXCLUSIONS_KEY,
    JSON.stringify(map),
    'Per-assignment hidden/excluded irrelevant student IDs for teacher mark sheets',
    updatedBy,
    now
  );
}

const EXAM_DATESHEET_CONFIG_KEY = 'EXAM_DATESHEET_CONFIG_JSON';

const DEFAULT_DATESHEET_SHIFTS = [
  {
    shift_id: 'SHIFT_MORNING',
    name: 'Morning Shift',
    code: 'MORN',
    reporting_time: '08:30',
    start_time: '09:00',
    end_time: '12:00',
  },
  {
    shift_id: 'SHIFT_EVENING',
    name: 'Evening Shift',
    code: 'EVE',
    reporting_time: '13:30',
    start_time: '14:00',
    end_time: '17:00',
  },
];

interface StoredDatesheetConfig {
  shifts: Array<{
    shift_id: string;
    name: string;
    code: string;
    reporting_time: string;
    start_time: string;
    end_time: string;
  }>;
  halls: Array<{
    hall_id: string;
    college_id: string;
    hall_name: string;
    building: string;
    capacity: number;
    invigilators_count: number;
    notes?: string;
  }>;
  entries: Array<{
    entry_id: string;
    exam_id: string;
    college_id: string;
    date: string;
    shift_id: string;
    start_time: string;
    end_time: string;
    reporting_time: string;
    year_level: 1 | 2;
    class_id: string;
    subject_id: string;
    hall_ids: string[];
    expected_students: number;
    instructions: string;
  }>;
  updated_at: string | null;
  updated_by?: string | null;
}

function readExamDatesheetConfig(db: DatabaseSync): StoredDatesheetConfig {
  const raw = getSettingValue(db, EXAM_DATESHEET_CONFIG_KEY, '');
  if (!raw) {
    return {
      shifts: DEFAULT_DATESHEET_SHIFTS.map((s) => ({ ...s })),
      halls: [],
      entries: [],
      updated_at: null,
      updated_by: null,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredDatesheetConfig>;
    return {
      shifts:
        Array.isArray(parsed.shifts) && parsed.shifts.length > 0
          ? parsed.shifts
          : DEFAULT_DATESHEET_SHIFTS.map((s) => ({ ...s })),
      halls: Array.isArray(parsed.halls) ? parsed.halls : [],
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : null,
      updated_by: typeof parsed.updated_by === 'string' ? parsed.updated_by : null,
    };
  } catch {
    return {
      shifts: DEFAULT_DATESHEET_SHIFTS.map((s) => ({ ...s })),
      halls: [],
      entries: [],
      updated_at: null,
      updated_by: null,
    };
  }
}

function writeExamDatesheetConfig(
  db: DatabaseSync,
  config: StoredDatesheetConfig,
  updatedBy: string,
  now: string
): void {
  upsertSettingValue(
    db,
    EXAM_DATESHEET_CONFIG_KEY,
    JSON.stringify(config),
    'Exam datesheet schedule, shifts, paper timings, and hall allocations across Sargodha colleges',
    updatedBy,
    now
  );
}

function filterStudentsForAssignment(
  db: DatabaseSync,
  allClassStudents: Array<Record<string, unknown>>,
  params: {
    hasRegistrations: boolean;
    eligibleRegSet: Set<string>;
    subjectId: string;
    subjectCode?: string;
    assignmentId: string;
    assignmentSection: unknown;
  }
): Array<Record<string, unknown>> {
  const exclusionsMap = readRosterExclusionsMap(db);
  const hiddenEntry = params.assignmentId ? exclusionsMap[params.assignmentId] : undefined;
  const hiddenSet = new Set(
    Array.isArray(hiddenEntry?.hidden_student_ids)
      ? hiddenEntry!.hidden_student_ids.map(String).filter(Boolean)
      : []
  );

  // Only let Student_Exam_Registrations override enrolled_subject_ids when at least one eligible registration exists.
  const useRegistrations = params.hasRegistrations && params.eligibleRegSet.size > 0;

  let pool = allClassStudents.filter((st) => {
    const sid = String(st.student_id).trim();
    if (hiddenSet.has(sid)) return false;
    if (useRegistrations) {
      return params.eligibleRegSet.has(sid);
    }
    const tokens = parseEnrolledSubjectTokensLocal(st.enrolled_subject_ids);
    return matchesEnrolledSubjectLocal(tokens, params.subjectId, params.subjectCode);
  });

  const aSec = normalizeSectionTokenLocal(params.assignmentSection);
  if (aSec) {
    pool = pool.filter((st) => normalizeSectionTokenLocal(st.section_name) === aSec);
  }
  return pool;
}

function validateBrandingDataUrl(val: unknown, label: string): string {
  if (val === null || val === undefined || val === '') return '';
  const str = String(val).trim();
  if (!str) return '';
  if (str.length > 48000) {
    throw new Error(`VALIDATION: ${label} image exceeds maximum allowed size.`);
  }
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(str)) {
    throw new Error(`VALIDATION: ${label} must be a valid PNG, JPEG, or WebP data URL.`);
  }
  return str;
}

function readCollegeBranding(db: DatabaseSync, collegeId: string) {
  const logoKey = `college_branding_logo_${collegeId}`;
  const ctrlKey = `college_branding_ctrl_sig_${collegeId}`;
  const prinKey = `college_branding_prin_sig_${collegeId}`;
  const rows = db
    .prepare('SELECT setting_key, setting_value, updated_at FROM Settings WHERE setting_key IN (?, ?, ?)')
    .all(logoKey, ctrlKey, prinKey) as Array<{ setting_key: string; setting_value: string; updated_at: string }>;
  const map = new Map(rows.map((r) => [r.setting_key, r]));
  let updatedAt: string | null = null;
  for (const r of rows) {
    if (r.updated_at && (!updatedAt || r.updated_at > updatedAt)) updatedAt = r.updated_at;
  }
  return {
    college_id: collegeId,
    logo_data_url: map.get(logoKey)?.setting_value || null,
    controller_signature_data_url: map.get(ctrlKey)?.setting_value || null,
    principal_signature_data_url: map.get(prinKey)?.setting_value || null,
    updated_at: updatedAt,
  };
}

function normalizeResultAccessCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

function validateResultAccessCode(raw: unknown): string {
  const code = normalizeResultAccessCode(raw);
  if (!code) {
    throw new Error('VALIDATION: Result Access Code is required (4 to 24 letters, digits, or hyphens).');
  }
  if (!/^[A-Z0-9-]{4,24}$/.test(code)) {
    throw new Error('VALIDATION: Result Access Code must be 4 to 24 characters using letters, numbers, or hyphens only.');
  }
  return code;
}

function readCollegeResultAccessCode(db: DatabaseSync, collegeId: string) {
  const key = `college_result_access_code_${collegeId}`;
  const row = db
    .prepare('SELECT setting_value, updated_at FROM Settings WHERE setting_key = ?')
    .get(key) as { setting_value?: string; updated_at?: string } | undefined;
  const code = normalizeResultAccessCode(row?.setting_value || '');
  return {
    college_id: collegeId,
    access_code: code,
    is_configured: Boolean(code),
    updated_at: row?.updated_at || null,
  };
}

function normalizeWaPhoneDigits(raw: unknown): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('923') && digits.length === 12) return digits;
  if (digits.startsWith('00923') && digits.length === 14) return digits.slice(2);
  if (digits.startsWith('03') && digits.length === 11) return `92${digits.slice(1)}`;
  if (digits.startsWith('3') && digits.length === 10) return `92${digits}`;
  return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function validateMobileNumberInput(raw: unknown, allowEmpty = false): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    if (allowEmpty) return '';
    throw new Error('VALIDATION: WhatsApp mobile number is required (e.g. 03001234567 or +923001234567).');
  }
  const digits = normalizeWaPhoneDigits(trimmed);
  if (!digits) {
    throw new Error('VALIDATION: Enter a valid mobile number (10 to 15 digits, e.g. 03001234567 or +923001234567).');
  }
  return trimmed.slice(0, 24);
}

function readCollegeWhatsappNumber(db: DatabaseSync, collegeId: string) {
  const key = `college_whatsapp_number_${collegeId}`;
  const row = db
    .prepare('SELECT setting_value, updated_at FROM Settings WHERE setting_key = ?')
    .get(key) as { setting_value?: string; updated_at?: string } | undefined;
  const rawNumber = String(row?.setting_value || '').trim();
  const normalized = normalizeWaPhoneDigits(rawNumber);
  return {
    college_id: collegeId,
    whatsapp_number: rawNumber,
    normalized_wa_digits: normalized,
    is_configured: Boolean(normalized),
    updated_at: row?.updated_at || null,
  };
}

function normalizeDispatchStatusValue(raw: unknown): 'NOT_OPENED' | 'CHAT_OPENED' | 'CONFIRMED_SENT' {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'CONFIRMED_SENT' || s === 'CHAT_OPENED' || s === 'NOT_OPENED') return s;
  throw new Error('VALIDATION: Dispatch status must be NOT_OPENED, CHAT_OPENED, or CONFIRMED_SENT.');
}

function readDispatchStateForCollegeExam(db: DatabaseSync, collegeId: string, examId: string) {
  const phoneRows = db
    .prepare('SELECT student_id, mobile_number FROM Student_Contacts WHERE college_id = ?')
    .all(collegeId) as Array<{ student_id: string; mobile_number: string }>;
  const phones: Record<string, string> = {};
  for (const r of phoneRows) {
    if (r.student_id && r.mobile_number) {
      phones[String(r.student_id)] = String(r.mobile_number);
    }
  }

  const statuses: Record<
    string,
    {
      student_id: string;
      wa_status: 'NOT_OPENED' | 'CHAT_OPENED' | 'CONFIRMED_SENT';
      sms_status: 'NOT_OPENED' | 'CHAT_OPENED' | 'CONFIRMED_SENT';
      wa_opened_at: string | null;
      wa_confirmed_at: string | null;
      sms_opened_at: string | null;
      sms_confirmed_at: string | null;
      updated_at: string | null;
    }
  > = {};

  if (examId) {
    const statusRows = db
      .prepare('SELECT * FROM Result_Dispatch_Logs WHERE college_id = ? AND exam_id = ?')
      .all(collegeId, examId) as Array<Record<string, unknown>>;
    for (const r of statusRows) {
      const sid = String(r.student_id || '');
      if (!sid) continue;
      const waRaw = String(r.wa_status || 'NOT_OPENED');
      const smsRaw = String(r.sms_status || 'NOT_OPENED');
      statuses[sid] = {
        student_id: sid,
        wa_status:
          waRaw === 'CONFIRMED_SENT' || waRaw === 'CHAT_OPENED' ? waRaw : 'NOT_OPENED',
        sms_status:
          smsRaw === 'CONFIRMED_SENT' || smsRaw === 'CHAT_OPENED' ? smsRaw : 'NOT_OPENED',
        wa_opened_at: r.wa_opened_at ? String(r.wa_opened_at) : null,
        wa_confirmed_at: r.wa_confirmed_at ? String(r.wa_confirmed_at) : null,
        sms_opened_at: r.sms_opened_at ? String(r.sms_opened_at) : null,
        sms_confirmed_at: r.sms_confirmed_at ? String(r.sms_confirmed_at) : null,
        updated_at: r.updated_at ? String(r.updated_at) : null,
      };
    }
  }

  return {
    college_id: collegeId,
    exam_id: examId,
    phones,
    statuses,
  };
}

function timingSafeCodeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(normalizeResultAccessCode(a), 'utf8');
  const bufB = Buffer.from(normalizeResultAccessCode(b), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function writeNotification(
  db: DatabaseSync,
  params: {
    recipient_user_id?: string | null;
    recipient_role?: string | null;
    college_id?: string | null;
    title: string;
    message: string;
    category: 'RESULT' | 'FORM' | 'SYSTEM';
    reference_id?: string;
  }
): void {
  db.prepare(`
    INSERT INTO Notifications (notification_id, recipient_user_id, recipient_role, college_id, title, message, category, reference_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    `NTF-${crypto.randomUUID().slice(0, 12)}`,
    params.recipient_user_id || '',
    params.recipient_role || '',
    params.college_id || '',
    params.title,
    params.message,
    params.category,
    params.reference_id || '',
    new Date().toISOString()
  );
}

function hydrateExaminations(db: DatabaseSync, examRows: Array<Record<string, unknown>>) {
  if (examRows.length === 0) return [];
  const allClasses = db.prepare('SELECT class_id, class_name, year_level FROM Classes').all() as Array<{
    class_id: string;
    class_name: string;
    year_level: number;
  }>;
  const classMap = new Map(allClasses.map((c) => [c.class_id, c]));

  const allSubjects = db.prepare('SELECT subject_id, subject_name, subject_code FROM Subjects').all() as Array<{
    subject_id: string;
    subject_name: string;
    subject_code: string;
  }>;
  const subjectMap = new Map(allSubjects.map((s) => [s.subject_id, s]));

  const examClasses = db.prepare('SELECT * FROM Exam_Classes').all() as Array<Record<string, unknown>>;
  const examSubjects = db.prepare('SELECT * FROM Exam_Subjects').all() as Array<Record<string, unknown>>;

  return examRows.map((e) => {
    const eid = String(e.exam_id);
    const classes = examClasses
      .filter((ec) => String(ec.exam_id) === eid && Number(ec.is_enabled) === 1)
      .map((ec) => {
        const cls = classMap.get(String(ec.class_id));
        return {
          exam_class_id: String(ec.exam_class_id),
          exam_id: eid,
          class_id: String(ec.class_id),
          class_name: cls?.class_name || String(ec.class_id),
          year_level: cls?.year_level || 1,
          is_enabled: Number(ec.is_enabled) === 1,
        };
      });

    const subjects = examSubjects
      .filter((es) => String(es.exam_id) === eid && Number(es.is_enabled) === 1)
      .map((es) => {
        const cls = classMap.get(String(es.class_id));
        const sub = subjectMap.get(String(es.subject_id));
        return {
          exam_subject_id: String(es.exam_subject_id),
          exam_id: eid,
          class_id: String(es.class_id),
          class_name: cls?.class_name || String(es.class_id),
          subject_id: String(es.subject_id),
          subject_name: sub?.subject_name || String(es.subject_id),
          subject_code: sub?.subject_code || '',
          grading_mode: (String(es.grading_mode || 'MARKS') === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS') as
            | 'MARKS'
            | 'PASS_FAIL',
          max_marks: Number(es.max_marks || 100),
          pass_marks: Number(es.pass_marks || 33),
          is_enabled: Number(es.is_enabled) === 1,
        };
      });

    return {
      exam_id: eid,
      exam_code: String(e.exam_code),
      exam_title: String(e.exam_title),
      exam_type: String(e.exam_type),
      academic_session: String(e.academic_session),
      start_date: String(e.start_date || ''),
      end_date: String(e.end_date || ''),
      submission_deadline: String(e.submission_deadline || ''),
      status: String(e.status),
      created_by: String(e.created_by || ''),
      created_at: String(e.created_at),
      updated_at: String(e.updated_at),
      classes,
      subjects,
    };
  });
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password + RUNTIME_PEPPER, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password + RUNTIME_PEPPER, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

type CanonicalWorkflowStatus =
  | 'DRAFT'
  | 'TEACHER_SUBMITTED'
  | 'CONTROLLER_RETURNED'
  | 'CONTROLLER_APPROVED'
  | 'DISTRICT_SUBMITTED'
  | 'DISTRICT_RETURNED'
  | 'DISTRICT_ACCEPTED';

function mapTeacherWorkflowStatus(status?: string | null): CanonicalWorkflowStatus {
  const s = String(status || 'DRAFT').toUpperCase();
  if (s === 'SUBMITTED' || s === 'TEACHER_SUBMITTED') return 'TEACHER_SUBMITTED';
  if (s === 'RETURNED' || s === 'CONTROLLER_RETURNED') return 'CONTROLLER_RETURNED';
  if (s === 'APPROVED' || s === 'CONTROLLER_APPROVED') return 'CONTROLLER_APPROVED';
  return 'DRAFT';
}

function mapCollegeWorkflowStatus(
  status?: string | null
): 'DISTRICT_SUBMITTED' | 'DISTRICT_RETURNED' | 'DISTRICT_ACCEPTED' {
  const s = String(status || 'SUBMITTED').toUpperCase();
  if (s === 'APPROVED' || s === 'DISTRICT_ACCEPTED') return 'DISTRICT_ACCEPTED';
  if (s === 'RETURNED' || s === 'DISTRICT_RETURNED') return 'DISTRICT_RETURNED';
  return 'DISTRICT_SUBMITTED';
}

function writeAudit(
  db: DatabaseSync,
  actor: { user_id: string; role: string; college_id?: string | null } | null,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  ipHash: string,
  metadata?: {
    remarks?: string;
    workflow_status?: string;
    college_id?: string | null;
    exam_id?: string | null;
  }
): void {
  const now = new Date().toISOString();
  const targetCollegeId =
    metadata?.college_id !== undefined ? metadata.college_id || '' : actor?.college_id || '';
  const metaJson = JSON.stringify({
    remarks: metadata?.remarks || '',
    workflow_status: metadata?.workflow_status || '',
    date: now.slice(0, 10),
    time: `${now.slice(11, 19)} UTC`,
    college_id: targetCollegeId,
    exam_id: metadata?.exam_id || '',
  });
  db.prepare(`
    INSERT INTO Audit_Logs (audit_id, timestamp, actor_user_id, actor_role, actor_college_id, action, entity_type, entity_id, summary, metadata_json, ip_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `AUD-${crypto.randomUUID().slice(0, 12)}`,
    now,
    actor ? actor.user_id : 'SYSTEM',
    actor ? actor.role : 'SYSTEM',
    targetCollegeId,
    action,
    entityType,
    entityId,
    summary,
    metaJson,
    ipHash
  );
}

const WORKFLOW_AUDIT_ACTIONS = [
  'TEACHER_DRAFT_SAVED',
  'TEACHER_RESULT_SUBMITTED',
  'TEACHER_RESULT_RESUBMITTED',
  'TEACHER_RESULT_APPROVED',
  'TEACHER_RESULT_RETURNED',
  'TEACHER_RESULT_REOPENED',
  'COLLEGE_RESULT_SUBMITTED',
  'COLLEGE_RESULT_RESUBMITTED',
  'COLLEGE_SUBMISSION_REVIEWED',
  'COLLEGE_SUBMISSION_ACCEPTED',
  'COLLEGE_SUBMISSION_RETURNED',
];

function buildWorkflowAuditTrail(
  db: DatabaseSync,
  options: {
    collegeId?: string | null;
    examId?: string | null;
    teacherEntityIds?: string[];
    limit?: number;
  } = {}
) {
  const placeholders = WORKFLOW_AUDIT_ACTIONS.map(() => '?').join(', ');
  const conditions = [`al.action IN (${placeholders})`];
  const params: Array<string | number> = [...WORKFLOW_AUDIT_ACTIONS];

  if (options.collegeId) {
    conditions.push('al.actor_college_id = ?');
    params.push(options.collegeId);
  }

  const limit = Math.min(250, Math.max(10, Number(options.limit || 100)));
  const rows = db
    .prepare(`
      SELECT
        al.*,
        u.full_name AS actor_name,
        c.college_name AS college_name
      FROM Audit_Logs al
      LEFT JOIN Users u ON u.user_id = al.actor_user_id
      LEFT JOIN Colleges c ON c.college_id = al.actor_college_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY al.timestamp DESC
      LIMIT ?
    `)
    .all(...params, limit) as Array<Record<string, unknown>>;

  let validExamEntityIds: Set<string> | null = null;
  if (options.examId) {
    validExamEntityIds = new Set<string>();
    const tsRows = db
      .prepare('SELECT submission_id FROM Teacher_Submissions WHERE exam_id = ?')
      .all(options.examId) as Array<{ submission_id: string }>;
    for (const r of tsRows) validExamEntityIds.add(r.submission_id);
    const csRows = db
      .prepare('SELECT college_submission_id FROM College_Submissions WHERE exam_id = ?')
      .all(options.examId) as Array<{ college_submission_id: string }>;
    for (const r of csRows) validExamEntityIds.add(r.college_submission_id);
  }

  const teacherEntitySet = options.teacherEntityIds ? new Set(options.teacherEntityIds) : null;

  const mapped = [];
  for (const r of rows) {
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(String(r.metadata_json || '{}')) as Record<string, unknown>;
    } catch {
      meta = {};
    }
    const metaExamId = meta.exam_id ? String(meta.exam_id) : '';
    const entityId = String(r.entity_id || '');
    if (options.examId) {
      const matchesExam = metaExamId ? metaExamId === options.examId : validExamEntityIds?.has(entityId);
      if (!matchesExam) continue;
    }
    if (teacherEntitySet && !teacherEntitySet.has(entityId)) {
      continue;
    }

    const ts = String(r.timestamp);
    mapped.push({
      audit_id: String(r.audit_id),
      user_id: String(r.actor_user_id),
      actor_name: String(r.actor_name || r.actor_user_id),
      user_role: String(r.actor_role),
      college_id: r.actor_college_id ? String(r.actor_college_id) : null,
      college_name: r.college_name ? String(r.college_name) : null,
      date: meta.date ? String(meta.date) : ts.slice(0, 10),
      time: meta.time ? String(meta.time) : `${ts.slice(11, 19)} UTC`,
      timestamp: ts,
      action: String(r.action),
      workflow_status: meta.workflow_status ? (String(meta.workflow_status) as CanonicalWorkflowStatus) : null,
      entity_type: String(r.entity_type),
      entity_id: entityId,
      remarks: meta.remarks ? String(meta.remarks) : '',
      summary: String(r.summary),
    });
  }
  return mapped;
}

function issueSession(
  db: DatabaseSync,
  user: { user_id: string; role: string; college_id: string | null },
  ipHash: string,
  userAgent: string
): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const now = Date.now();
  db.prepare(`
    INSERT INTO Sessions (session_id, token_hash, user_id, role, college_id, ip_hash, user_agent, issued_at, last_activity_at, expires_at, revoked)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `).run(
    `SES-${crypto.randomUUID().slice(0, 12)}`,
    tokenHash,
    user.user_id,
    user.role,
    user.college_id || '',
    ipHash,
    userAgent.slice(0, 180),
    new Date(now).toISOString(),
    new Date(now).toISOString(),
    new Date(now + SESSION_ABSOLUTE_MS).toISOString()
  );
  return rawToken;
}

function sanitizeUser(db: DatabaseSync, row: Record<string, unknown>) {
  let collegeName: string | null = null;
  if (row.college_id) {
    const col = db.prepare('SELECT college_name FROM Colleges WHERE college_id = ?').get(String(row.college_id)) as
      | { college_name: string }
      | undefined;
    collegeName = col ? col.college_name : null;
  }
  const teacherRow = db.prepare('SELECT teacher_id FROM Teachers WHERE user_id = ?').get(String(row.user_id)) as
    | { teacher_id: string }
    | undefined;
  return {
    user_id: String(row.user_id),
    username: String(row.username),
    full_name: String(row.full_name),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    role: String(row.role) as UserRole,
    college_id: row.college_id ? String(row.college_id) : null,
    college_name: collegeName,
    teacher_id: teacherRow ? teacherRow.teacher_id : null,
    must_change_password: Number(row.must_change_password) === 1,
    is_active: Number(row.is_active) === 1,
    last_login_at: row.last_login_at ? String(row.last_login_at) : null,
  };
}

export function validateSessionTokenLocal(
  token: string | null,
  options: { allowPasswordChangePending?: boolean } = {}
) {
  const db = getDb();
  if (!token) {
    throw new Error('UNAUTHORIZED: Missing session token.');
  }
  const tokenHash = sha256Hex(token);
  const session = db
    .prepare('SELECT * FROM Sessions WHERE token_hash = ? AND revoked = 0')
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!session) {
    throw new Error('UNAUTHORIZED: Invalid or revoked session.');
  }

  const nowMs = Date.now();
  const expiresMs = new Date(String(session.expires_at)).getTime();
  const lastActivityMs = new Date(String(session.last_activity_at)).getTime();
  if (nowMs > expiresMs || nowMs - lastActivityMs > SESSION_IDLE_MS) {
    db.prepare('UPDATE Sessions SET revoked = 1 WHERE session_id = ?').run(String(session.session_id));
    throw new Error('UNAUTHORIZED: Session expired due to inactivity or timeout.');
  }

  const user = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(String(session.user_id)) as
    | Record<string, unknown>
    | undefined;
  if (!user || Number(user.is_active) !== 1) {
    db.prepare('UPDATE Sessions SET revoked = 1 WHERE session_id = ?').run(String(session.session_id));
    throw new Error('UNAUTHORIZED: Account inactive or missing.');
  }

  if (!options.allowPasswordChangePending && Number(user.must_change_password) === 1) {
    throw new Error('PASSWORD_CHANGE_REQUIRED: First-login or reset password change is mandatory.');
  }

  db.prepare('UPDATE Sessions SET last_activity_at = ? WHERE session_id = ?').run(
    new Date(nowMs).toISOString(),
    String(session.session_id)
  );

  return {
    session_id: String(session.session_id),
    user: sanitizeUser(db, user),
  };
}

function requireSession(
  db: DatabaseSync,
  token: string | null,
  allowedRoles?: string[],
  options: { allowPasswordChangePending?: boolean } = {}
) {
  const validated = validateSessionTokenLocal(token, options);
  if (allowedRoles && !allowedRoles.includes(validated.user.role)) {
    throw new Error('FORBIDDEN: Insufficient role permissions.');
  }
  const userRow = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(validated.user.user_id) as Record<
    string,
    unknown
  >;
  return { session_id: validated.session_id, user: userRow, sanitized: validated.user };
}

function enforceCollegeScope(
  user: { role: string; college_id?: string | null },
  requestedCollegeId?: string | null
): string | null {
  if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') {
    return requestedCollegeId || null;
  }
  if (!user.college_id) {
    throw new Error('FORBIDDEN: Account has no college assignment.');
  }
  if (requestedCollegeId && String(requestedCollegeId) !== String(user.college_id)) {
    throw new Error('FORBIDDEN: Cross-college access denied.');
  }
  return String(user.college_id);
}

function computeUniqueStudentsByCollegeExam(
  db: DatabaseSync,
  examId: string,
  collegeId: string,
  fallbackSubjectRows: Array<{ class_id: string; total_registered: number }> = []
) {
  const classes = db.prepare('SELECT class_id, year_level FROM Classes').all() as Array<{
    class_id: string;
    year_level: number;
  }>;
  const classYearMap = new Map(classes.map((c) => [c.class_id, Number(c.year_level) === 2 ? 2 : 1]));

  const examClasses = db
    .prepare('SELECT class_id FROM Exam_Classes WHERE exam_id = ? AND is_enabled = 1')
    .all(examId) as Array<{ class_id: string }>;
  const examSubjects = db
    .prepare('SELECT class_id, subject_id FROM Exam_Subjects WHERE exam_id = ? AND is_enabled = 1')
    .all(examId) as Array<{ class_id: string; subject_id: string }>;

  const enabledClassIds = new Set<string>();
  if (examClasses.length > 0) {
    for (const ec of examClasses) enabledClassIds.add(ec.class_id);
  } else if (examSubjects.length > 0) {
    for (const es of examSubjects) enabledClassIds.add(es.class_id);
  } else {
    for (const fb of fallbackSubjectRows) enabledClassIds.add(fb.class_id);
  }

  const enabledSubjectsByClass = new Map<string, Set<string>>();
  for (const es of examSubjects) {
    const s = enabledSubjectsByClass.get(es.class_id) || new Set<string>();
    s.add(es.subject_id);
    enabledSubjectsByClass.set(es.class_id, s);
  }

  const activeStudents = db
    .prepare('SELECT student_id, class_id, enrolled_subject_ids FROM Students WHERE college_id = ? AND is_active = 1')
    .all(collegeId) as Array<{ student_id: string; class_id: string; enrolled_subject_ids: string }>;

  const regRows = db
    .prepare('SELECT student_id, class_id, is_eligible FROM Student_Exam_Registrations WHERE exam_id = ? AND college_id = ?')
    .all(examId, collegeId) as Array<{ student_id: string; class_id: string; is_eligible: number }>;

  const regByClass = new Map<string, Set<string>>();
  const classesWithRegs = new Set<string>();
  for (const r of regRows) {
    classesWithRegs.add(r.class_id);
    if (Number(r.is_eligible) === 1) {
      const s = regByClass.get(r.class_id) || new Set<string>();
      s.add(r.student_id);
      regByClass.set(r.class_id, s);
    }
  }

  const uniqueIdsByClass = new Map<string, Set<string>>();
  const uniqueIdsYear1 = new Set<string>();
  const uniqueIdsYear2 = new Set<string>();
  const uniqueIdsOverall = new Set<string>();

  for (const st of activeStudents) {
    if (enabledClassIds.size > 0 && !enabledClassIds.has(st.class_id)) continue;

    let eligible = true;
    if (classesWithRegs.has(st.class_id)) {
      eligible = Boolean(regByClass.get(st.class_id)?.has(st.student_id));
    } else {
      const classSubjects = enabledSubjectsByClass.get(st.class_id);
      if (classSubjects && classSubjects.size > 0) {
        try {
          const parsed = JSON.parse(String(st.enrolled_subject_ids || '[]'));
          if (Array.isArray(parsed) && parsed.length > 0) {
            eligible = parsed.some((sid) => classSubjects.has(String(sid)));
          }
        } catch {
          eligible = true;
        }
      }
    }
    if (!eligible) continue;

    const clsSet = uniqueIdsByClass.get(st.class_id) || new Set<string>();
    clsSet.add(st.student_id);
    uniqueIdsByClass.set(st.class_id, clsSet);
    uniqueIdsOverall.add(st.student_id);
    const yr = classYearMap.get(st.class_id) || 1;
    if (yr === 2) uniqueIdsYear2.add(st.student_id);
    else uniqueIdsYear1.add(st.student_id);
  }

  // Fallback ONLY for classes that have no Student rows (e.g. direct synthetic SQL summaries):
  // take MAX(total_registered) per class_id so subject counts are never summed across subjects.
  const fallbackMaxByClass = new Map<string, number>();
  for (const fb of fallbackSubjectRows) {
    const prev = fallbackMaxByClass.get(fb.class_id) || 0;
    if (fb.total_registered > prev) fallbackMaxByClass.set(fb.class_id, fb.total_registered);
  }

  const byClass = new Map<string, number>();
  let year1Count = uniqueIdsYear1.size;
  let year2Count = uniqueIdsYear2.size;

  for (const [cid, set] of uniqueIdsByClass.entries()) {
    byClass.set(cid, set.size);
  }
  for (const [cid, maxVal] of fallbackMaxByClass.entries()) {
    if (!byClass.has(cid)) {
      byClass.set(cid, maxVal);
      const yr = classYearMap.get(cid) || 1;
      if (yr === 2) year2Count += maxVal;
      else year1Count += maxVal;
    }
  }

  const overallCount =
    uniqueIdsOverall.size > 0
      ? uniqueIdsOverall.size +
        Array.from(fallbackMaxByClass.entries())
          .filter(([cid]) => !uniqueIdsByClass.has(cid))
          .reduce((acc, [, v]) => acc + v, 0)
      : year1Count + year2Count;

  return {
    byClass,
    year1: year1Count,
    year2: year2Count,
    overall: overallCount,
  };
}

function getEligibleApprovedSubjectSummaries(db: DatabaseSync, examId: string, collegeId: string) {
  const hasExamClasses =
    Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM Exam_Classes WHERE exam_id = ?').get(examId) as { cnt: number }).cnt
    ) > 0;
  const hasExamSubjects =
    Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM Exam_Subjects WHERE exam_id = ?').get(examId) as { cnt: number }).cnt
    ) > 0;
  const hasTeacherSubs =
    Number(
      (
        db
          .prepare('SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ?')
          .get(examId, collegeId) as { cnt: number }
      ).cnt
    ) > 0;

  const rows = db
    .prepare(`
      SELECT
        ss.*,
        cls.class_code, cls.class_name, cls.year_level,
        sub.subject_code, sub.subject_name,
        u.full_name AS teacher_name,
        ts.submission_id AS teacher_submission_id,
        ts.status AS ts_status,
        ts.workflow_status AS ts_workflow_status,
        ta.is_active AS ta_is_active,
        ec.is_enabled AS ec_is_enabled,
        es.is_enabled AS es_is_enabled
      FROM Subject_Summary ss
      LEFT JOIN Classes cls ON cls.class_id = ss.class_id
      LEFT JOIN Subjects sub ON sub.subject_id = ss.subject_id
      LEFT JOIN Teachers t ON t.teacher_id = ss.teacher_id
      LEFT JOIN Users u ON u.user_id = t.user_id
      LEFT JOIN Teacher_Submissions ts
        ON ts.exam_id = ss.exam_id
       AND ts.college_id = ss.college_id
       AND ts.class_id = ss.class_id
       AND ts.subject_id = ss.subject_id
       AND ts.teacher_id = ss.teacher_id
      LEFT JOIN Teacher_Assignments ta
        ON ta.college_id = ss.college_id
       AND ta.class_id = ss.class_id
       AND ta.subject_id = ss.subject_id
       AND ta.teacher_id = ss.teacher_id
       AND ta.is_active = 1
      LEFT JOIN Exam_Classes ec
        ON ec.exam_id = ss.exam_id AND ec.class_id = ss.class_id
      LEFT JOIN Exam_Subjects es
        ON es.exam_id = ss.exam_id AND es.class_id = ss.class_id AND es.subject_id = ss.subject_id
      WHERE ss.exam_id = ? AND ss.college_id = ? AND ss.approval_status = 'APPROVED'
      ORDER BY cls.year_level ASC, cls.class_name ASC, sub.subject_name ASC
    `)
    .all(examId, collegeId) as Array<Record<string, unknown>>;

  return rows.filter((r) => {
    if (hasTeacherSubs) {
      if (String(r.ts_status || '') !== 'APPROVED') return false;
      if (Number(r.ta_is_active) !== 1) return false;
    }
    if (hasExamClasses && Number(r.ec_is_enabled) !== 1) return false;
    if (hasExamSubjects && Number(r.es_is_enabled) !== 1) return false;
    return true;
  });
}

function recomputeCollegeConsolidation(db: DatabaseSync, examId: string, collegeId: string) {
  const eligibleRows = getEligibleApprovedSubjectSummaries(db, examId, collegeId);
  const byClassAgg = new Map<
    string,
    {
      class_id: string;
      approved_subjects: number;
      appeared: number;
      absent: number;
      passed: number;
      failed: number;
      max_registered: number;
    }
  >();
  for (const r of eligibleRows) {
    const cid = String(r.class_id);
    const cur = byClassAgg.get(cid) || {
      class_id: cid,
      approved_subjects: 0,
      appeared: 0,
      absent: 0,
      passed: 0,
      failed: 0,
      max_registered: 0,
    };
    cur.approved_subjects += 1;
    cur.appeared += Number(r.appeared || 0);
    cur.absent += Number(r.absent || 0);
    cur.passed += Number(r.passed || 0);
    cur.failed += Number(r.failed || 0);
    cur.max_registered = Math.max(cur.max_registered, Number(r.total_registered || 0));
    byClassAgg.set(cid, cur);
  }

  const uniqueStudents = computeUniqueStudentsByCollegeExam(
    db,
    examId,
    collegeId,
    eligibleRows.map((r) => ({ class_id: String(r.class_id), total_registered: Number(r.total_registered || 0) }))
  );

  db.prepare('DELETE FROM College_Summary WHERE exam_id = ? AND college_id = ?').run(examId, collegeId);

  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT INTO College_Summary (
      college_summary_id, exam_id, college_id, class_id, total_subjects, approved_subjects,
      total_candidates, total_appeared, total_absent, total_passed, total_failed, overall_pass_percentage, computed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const created: Array<{ college_summary_id: string; class_id: string }> = [];
  for (const r of byClassAgg.values()) {
    const totalAssignedInClass = Number(
      (
        db
          .prepare('SELECT COUNT(*) AS cnt FROM Teacher_Assignments WHERE college_id = ? AND class_id = ? AND is_active = 1')
          .get(collegeId, r.class_id) as { cnt: number }
      ).cnt
    );
    const totalSubjects = Math.max(totalAssignedInClass, r.approved_subjects);
    const uniqueCandidatesForClass = uniqueStudents.byClass.get(r.class_id) ?? r.max_registered;
    const pct = r.appeared > 0 ? Number(((r.passed / r.appeared) * 100).toFixed(2)) : 0;
    const summaryId = `CSM-${crypto.randomUUID().slice(0, 10)}`;
    ins.run(
      summaryId,
      examId,
      collegeId,
      r.class_id,
      totalSubjects,
      r.approved_subjects,
      uniqueCandidatesForClass,
      r.appeared,
      r.absent,
      r.passed,
      r.failed,
      pct,
      now
    );
    created.push({ college_summary_id: summaryId, class_id: r.class_id });
  }
  return created;
}

function buildCollegeConsolidationReport(
  db: DatabaseSync,
  exam: Record<string, unknown>,
  college: Record<string, unknown>,
  collegeId: string,
  options: { recompute?: boolean } = {}
) {
  const examId = String(exam.exam_id);
  if (options.recompute !== false) {
    recomputeCollegeConsolidation(db, examId, collegeId);
  }

  const eligibleSummaries = getEligibleApprovedSubjectSummaries(db, examId, collegeId);
  const mappedSubjects = eligibleSummaries.map((r) => ({
    subject_summary_id: String(r.subject_summary_id),
    teacher_submission_id: r.teacher_submission_id ? String(r.teacher_submission_id) : null,
    class_id: String(r.class_id),
    class_code: String(r.class_code || ''),
    class_name: String(r.class_name || r.class_id),
    year_level: (Number(r.year_level) === 2 ? 2 : 1) as 1 | 2,
    subject_id: String(r.subject_id),
    subject_code: String(r.subject_code || ''),
    subject_name: String(r.subject_name || r.subject_id),
    teacher_id: String(r.teacher_id),
    teacher_name: String(r.teacher_name || r.teacher_id),
    total_registered: Number(r.total_registered || 0),
    appeared: Number(r.appeared || 0),
    absent: Number(r.absent || 0),
    passed: Number(r.passed || 0),
    failed: Number(r.failed || 0),
    pass_percentage: Number(r.pass_percentage || 0),
    approval_status: String(r.approval_status),
    teacher_submission_status: mapTeacherWorkflowStatus(
      r.ts_workflow_status ? String(r.ts_workflow_status) : String(r.ts_status || 'APPROVED')
    ),
    computed_at: String(r.computed_at),
  }));

  const firstYearSubjects = mappedSubjects.filter((s) => s.year_level === 1);
  const secondYearSubjects = mappedSubjects.filter((s) => s.year_level === 2);

  // Build full Subject Status & Eligibility breakdown across all active teacher assignments
  const activeAssignments = db
    .prepare(`
      SELECT
        ta.assignment_id, ta.teacher_id, ta.class_id, ta.subject_id,
        cls.class_code, cls.class_name, cls.year_level,
        sub.subject_code, sub.subject_name,
        u.full_name AS teacher_name
      FROM Teacher_Assignments ta
      INNER JOIN Teachers t ON t.teacher_id = ta.teacher_id
      INNER JOIN Users u ON u.user_id = t.user_id
      LEFT JOIN Classes cls ON cls.class_id = ta.class_id
      LEFT JOIN Subjects sub ON sub.subject_id = ta.subject_id
      WHERE ta.college_id = ? AND ta.is_active = 1
      ORDER BY cls.year_level ASC, cls.class_name ASC, sub.subject_name ASC
    `)
    .all(collegeId) as Array<Record<string, unknown>>;

  const teacherSubs = db
    .prepare('SELECT * FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ?')
    .all(examId, collegeId) as Array<Record<string, unknown>>;
  const subByAssignment = new Map<string, Record<string, unknown>>();
  const subByComposite = new Map<string, Record<string, unknown>>();
  for (const ts of teacherSubs) {
    const aid = String(ts.assignment_id || '').trim();
    if (aid) subByAssignment.set(aid, ts);
    else subByComposite.set(`${ts.teacher_id}::${ts.class_id}::${ts.subject_id}`, ts);
  }

  const examClassesEnabled = new Set(
    (
      db
        .prepare('SELECT class_id FROM Exam_Classes WHERE exam_id = ? AND is_enabled = 1')
        .all(examId) as Array<{ class_id: string }>
    ).map((r) => r.class_id)
  );
  const examSubjectsEnabled = new Set(
    (
      db
        .prepare('SELECT class_id, subject_id FROM Exam_Subjects WHERE exam_id = ? AND is_enabled = 1')
        .all(examId) as Array<{ class_id: string; subject_id: string }>
    ).map((r) => `${r.class_id}::${r.subject_id}`)
  );
  const includedKeySet = new Set(mappedSubjects.map((m) => `${m.teacher_id}::${m.class_id}::${m.subject_id}`));

  const subjectStatuses = activeAssignments.map((a) => {
    const key = `${a.teacher_id}::${a.class_id}::${a.subject_id}`;
    const ts = subByAssignment.get(String(a.assignment_id)) || subByComposite.get(key);
    const status = (ts ? String(ts.status) : 'NOT_STARTED') as
      | 'NOT_STARTED'
      | 'DRAFT'
      | 'SUBMITTED'
      | 'RETURNED'
      | 'APPROVED';
    const wfStatus = mapTeacherWorkflowStatus(ts ? String(ts.workflow_status || ts.status) : 'DRAFT');
    const classOk = examClassesEnabled.size === 0 || examClassesEnabled.has(String(a.class_id));
    const subjectOk = examSubjectsEnabled.size === 0 || examSubjectsEnabled.has(`${a.class_id}::${a.subject_id}`);
    const included = includedKeySet.has(key);

    let exclusionReason: string | null = null;
    if (!included) {
      if (!classOk || !subjectOk) {
        exclusionReason = 'Subject or class is not enabled in this examination configuration';
      } else if (status === 'NOT_STARTED') {
        exclusionReason = 'Not entered by teacher yet';
      } else if (status === 'DRAFT') {
        exclusionReason = 'Saved as Draft - not submitted by teacher';
      } else if (status === 'SUBMITTED') {
        exclusionReason = 'Pending College Controller approval';
      } else if (status === 'RETURNED') {
        exclusionReason = 'Returned to teacher for correction';
      } else {
        exclusionReason = 'Excluded from consolidation';
      }
    }

    return {
      assignment_id: String(a.assignment_id),
      teacher_submission_id: ts ? String(ts.submission_id) : null,
      class_id: String(a.class_id),
      class_code: String(a.class_code || ''),
      class_name: String(a.class_name || a.class_id),
      year_level: (Number(a.year_level) === 2 ? 2 : 1) as 1 | 2,
      subject_id: String(a.subject_id),
      subject_code: String(a.subject_code || ''),
      subject_name: String(a.subject_name || a.subject_id),
      teacher_id: String(a.teacher_id),
      teacher_name: String(a.teacher_name || a.teacher_id),
      total_registered: ts ? Number(ts.total_students || 0) : 0,
      appeared: ts ? Number(ts.appeared_count || 0) : 0,
      absent: ts ? Number(ts.absent_count || 0) : 0,
      passed: ts ? Number(ts.passed_count || 0) : 0,
      failed: ts ? Number(ts.failed_count || 0) : 0,
      pass_percentage: ts ? Number(ts.pass_percentage || 0) : 0,
      status,
      workflow_status: wfStatus,
      included_in_consolidation: included,
      exclusion_reason: exclusionReason,
      controller_remarks: ts ? String(ts.controller_remarks || '') : '',
      updated_at: ts && ts.updated_at ? String(ts.updated_at) : null,
    };
  });

  // Unique Registered Students per Year & College-wide (strictly NEVER sum subject-wise student counts)
  const uniqueStudents = computeUniqueStudentsByCollegeExam(
    db,
    examId,
    collegeId,
    mappedSubjects.map((s) => ({ class_id: s.class_id, total_registered: s.total_registered }))
  );

  const buildYearSummary = (yr: 1 | 2, list: typeof mappedSubjects) => {
    const uniqueReg = yr === 1 ? uniqueStudents.year1 : uniqueStudents.year2;
    const totalAppeared = list.reduce((a, r) => a + r.appeared, 0);
    const totalAbsent = list.reduce((a, r) => a + r.absent, 0);
    const totalPassed = list.reduce((a, r) => a + r.passed, 0);
    const totalFailed = list.reduce((a, r) => a + r.failed, 0);
    const assignedCountForYear = activeAssignments.filter((a) => (Number(a.year_level) === 2 ? 2 : 1) === yr).length;
    return {
      year_level: yr,
      label: yr === 1 ? 'First Year (HSSC-I)' : 'Second Year (HSSC-II)',
      approved_subjects_count: list.length,
      total_assigned_subjects: assignedCountForYear,
      total_candidates: uniqueReg,
      unique_registered_students: uniqueReg,
      total_appeared: totalAppeared,
      total_absent: totalAbsent,
      total_passed: totalPassed,
      total_failed: totalFailed,
      pass_percentage: totalAppeared > 0 ? Number(((totalPassed / totalAppeared) * 100).toFixed(2)) : 0,
    };
  };

  const yearSummaries = [buildYearSummary(1, firstYearSubjects), buildYearSummary(2, secondYearSubjects)];
  const totalAppeared = mappedSubjects.reduce((a, r) => a + r.appeared, 0);
  const totalPassed = mappedSubjects.reduce((a, r) => a + r.passed, 0);

  const totalAssignedSubjects = activeAssignments.length;
  const pendingTeacherSubs = Number(
    (
      db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ? AND status IN ('SUBMITTED', 'DRAFT', 'RETURNED')"
        )
        .get(examId, collegeId) as { cnt: number }
    ).cnt
  );

  const submissionHistoryRaw = db
    .prepare(
      'SELECT * FROM College_Submissions WHERE exam_id = ? AND college_id = ? ORDER BY version_no DESC, submitted_at DESC'
    )
    .all(examId, collegeId) as Array<Record<string, unknown>>;

  const submissionHistory = submissionHistoryRaw.map((s) => ({
    college_submission_id: String(s.college_submission_id),
    exam_id: String(s.exam_id),
    college_id: String(s.college_id),
    college_summary_id: String(s.college_summary_id),
    report_date: String(s.report_date),
    submitted_by: String(s.submitted_by),
    submitted_at: String(s.submitted_at),
    status: String(s.status) as 'SUBMITTED' | 'APPROVED' | 'RETURNED',
    workflow_status: mapCollegeWorkflowStatus(String(s.workflow_status || s.status)),
    controller_note: String(s.controller_note || ''),
    district_remarks: String(s.district_remarks || ''),
    reviewed_by: s.reviewed_by ? String(s.reviewed_by) : null,
    reviewed_at: s.reviewed_at ? String(s.reviewed_at) : null,
    version_no: Number(s.version_no || 1),
  }));

  const latestSubmission = submissionHistory[0] || null;
  const requireApproval = getSettingValue(db, 'require_controller_approval_before_district', 'true') !== 'false';
  let canSubmit = true;
  let blockingReason: string | null = null;
  if (exam.status === 'LOCKED' || exam.status === 'ARCHIVED') {
    canSubmit = false;
    blockingReason = 'This examination is locked or archived and no longer accepts submissions.';
  } else if (latestSubmission && latestSubmission.status === 'APPROVED') {
    canSubmit = false;
    blockingReason =
      'This examination consolidated report has been accepted by the District Focal Person (preserved as final historical record).';
  } else if (latestSubmission && latestSubmission.status === 'SUBMITTED') {
    canSubmit = false;
    blockingReason = `Submission ${latestSubmission.college_submission_id} (v${latestSubmission.version_no}) is awaiting District Focal Person review.`;
  } else if (mappedSubjects.length === 0) {
    canSubmit = false;
    blockingReason = 'Approve at least one eligible teacher subject result before submitting to District Focal Person.';
  } else if (requireApproval && pendingTeacherSubs > 0) {
    canSubmit = false;
    blockingReason = `${pendingTeacherSubs} teacher submission(s) are still unapproved (Draft, Submitted, or Returned).`;
  }

  const districtReviewsRaw = db
    .prepare(`
      SELECT dr.*, u.full_name AS reviewer_name
      FROM District_Reviews dr
      LEFT JOIN Users u ON u.user_id = dr.reviewer_user_id
      WHERE dr.exam_id = ? AND dr.college_id = ?
      ORDER BY dr.reviewed_at DESC
    `)
    .all(examId, collegeId) as Array<Record<string, unknown>>;

  const districtReviews = districtReviewsRaw.map((r) => ({
    review_id: String(r.review_id),
    college_submission_id: String(r.college_submission_id),
    exam_id: String(r.exam_id),
    college_id: String(r.college_id),
    reviewer_user_id: String(r.reviewer_user_id),
    reviewer_name: String(r.reviewer_name || r.reviewer_user_id),
    decision: String(r.decision) as 'APPROVED' | 'RETURNED',
    workflow_status: mapCollegeWorkflowStatus(String(r.workflow_status || r.decision)) as
      | 'DISTRICT_ACCEPTED'
      | 'DISTRICT_RETURNED',
    remarks: String(r.remarks || ''),
    reviewed_at: String(r.reviewed_at),
  }));

  const overallWorkflowStatus: 'NOT_SUBMITTED' | CanonicalWorkflowStatus = latestSubmission
    ? latestSubmission.workflow_status
    : mappedSubjects.length > 0 && pendingTeacherSubs === 0
      ? 'CONTROLLER_APPROVED'
      : 'NOT_SUBMITTED';

  const auditTrail = buildWorkflowAuditTrail(db, { collegeId, examId, limit: 80 });

  return {
    exam: {
      exam_id: examId,
      exam_code: String(exam.exam_code),
      exam_title: String(exam.exam_title),
      exam_type: String(exam.exam_type),
      academic_session: String(exam.academic_session),
      status: String(exam.status),
      submission_deadline: String(exam.submission_deadline || ''),
    },
    college: {
      college_id: String(college.college_id),
      college_code: String(college.college_code),
      college_name: String(college.college_name),
      tehsil: String(college.tehsil || 'Sargodha'),
      district: 'Sargodha',
      principal_name: String(college.principal_name || ''),
    },
    first_year_subjects: firstYearSubjects,
    second_year_subjects: secondYearSubjects,
    subject_statuses: subjectStatuses,
    year_summaries: yearSummaries,
    overall: {
      approved_subjects_count: mappedSubjects.length,
      total_assigned_subjects: totalAssignedSubjects,
      pending_teacher_submissions: pendingTeacherSubs,
      total_candidates: uniqueStudents.overall,
      unique_registered_students: uniqueStudents.overall,
      first_year_registered_students: uniqueStudents.year1,
      second_year_registered_students: uniqueStudents.year2,
      total_appeared: totalAppeared,
      total_absent: mappedSubjects.reduce((a, r) => a + r.absent, 0),
      total_passed: totalPassed,
      total_failed: mappedSubjects.reduce((a, r) => a + r.failed, 0),
      pass_percentage: totalAppeared > 0 ? Number(((totalPassed / totalAppeared) * 100).toFixed(2)) : 0,
    },
    workflow_status: overallWorkflowStatus,
    can_submit: canSubmit,
    blocking_reason: blockingReason,
    latest_submission: latestSubmission,
    submission_history: submissionHistory,
    district_reviews: districtReviews,
    audit_trail: auditTrail,
  };
}

export function checkTeacherOwnershipLocal(
  user: { user_id: string; role: string; college_id: string | null },
  requestedTeacherId: string | null
): string | null {
  const db = getDb();
  if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') {
    return requestedTeacherId;
  }
  if (user.role === 'COLLEGE_CONTROLLER') {
    if (!requestedTeacherId) return null;
    const t = db.prepare('SELECT teacher_id, college_id FROM Teachers WHERE teacher_id = ?').get(requestedTeacherId) as
      | { teacher_id: string; college_id: string }
      | undefined;
    if (!t || String(t.college_id) !== String(user.college_id)) {
      throw new Error('FORBIDDEN: Teacher belongs to a different college.');
    }
    return t.teacher_id;
  }
  if (user.role === 'TEACHER') {
    const own = db.prepare('SELECT teacher_id FROM Teachers WHERE user_id = ?').get(user.user_id) as
      | { teacher_id: string }
      | undefined;
    if (!own) {
      throw new Error('FORBIDDEN: Teacher profile not found.');
    }
    if (requestedTeacherId && String(requestedTeacherId) !== String(own.teacher_id)) {
      throw new Error('FORBIDDEN: Teachers can only access their own records.');
    }
    return own.teacher_id;
  }
  throw new Error('FORBIDDEN: Unauthorized teacher access.');
}

export function checkSubjectAssignmentLocal(
  user: { user_id: string; role: string; college_id: string | null },
  collegeId: string,
  classId: string,
  subjectId: string
): boolean {
  const db = getDb();
  if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') return true;
  if (user.role === 'COLLEGE_CONTROLLER') {
    enforceCollegeScope(user, collegeId);
    return true;
  }
  if (user.role === 'TEACHER') {
    const ownTeacherId = checkTeacherOwnershipLocal(user, null);
    const match = db
      .prepare(
        `SELECT assignment_id FROM Teacher_Assignments
         WHERE is_active = 1 AND teacher_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? LIMIT 1`
      )
      .get(ownTeacherId!, user.college_id || '', classId, subjectId);
    if (!match) {
      throw new Error('FORBIDDEN: You are not assigned to this class and subject.');
    }
    return true;
  }
  throw new Error('FORBIDDEN: Subject assignment verification failed.');
}

export function checkExamPermissionLocal(
  user: { role: string },
  examId: string,
  mode: 'READ' | 'WRITE'
): Record<string, unknown> {
  const db = getDb();
  const exam = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as
    | Record<string, unknown>
    | undefined;
  if (!exam) {
    throw new Error('NOT_FOUND: Examination not found.');
  }
  if (mode === 'WRITE' && (exam.status === 'LOCKED' || exam.status === 'ARCHIVED')) {
    throw new Error('FORBIDDEN: Examination is locked or archived.');
  }
  if (user.role === 'TEACHER') {
    if (mode === 'WRITE' && exam.status !== 'ACTIVE') {
      throw new Error('FORBIDDEN: Only active examinations accept draft saves or result submissions.');
    }
    if (mode === 'READ' && exam.status === 'DRAFT') {
      throw new Error('FORBIDDEN: Teachers cannot view unpublished draft examinations.');
    }
  }
  return exam;
}

function requireManageableTarget(db: DatabaseSync, actor: Record<string, unknown>, targetUserId: string) {
  const target = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(targetUserId) as
    | Record<string, unknown>
    | undefined;
  if (!target) {
    throw new Error('NOT_FOUND: Target user not found.');
  }
  const actorRole = String(actor.role);
  const targetRole = String(target.role);

  if (actorRole === 'SYSTEM_ADMIN') return target;
  if (actorRole === 'DISTRICT_FOCAL_PERSON') {
    if (targetRole !== 'COLLEGE_CONTROLLER') {
      throw new Error('FORBIDDEN: District Focal Person can only manage College Controllers.');
    }
    return target;
  }
  if (actorRole === 'COLLEGE_CONTROLLER') {
    if (targetRole !== 'TEACHER' || String(target.college_id) !== String(actor.college_id)) {
      throw new Error('FORBIDDEN: College Controller can only manage Teachers in their own college.');
    }
    return target;
  }
  throw new Error('FORBIDDEN: Insufficient permissions to manage user accounts.');
}

export function expireSessionForTests(token: string, mode: 'IDLE' | 'ABSOLUTE'): void {
  const db = getDb();
  const tokenHash = sha256Hex(token);
  const past = new Date(Date.now() - 120 * 60 * 1000).toISOString();
  if (mode === 'IDLE') {
    db.prepare('UPDATE Sessions SET last_activity_at = ? WHERE token_hash = ?').run(past, tokenHash);
  } else {
    db.prepare('UPDATE Sessions SET expires_at = ? WHERE token_hash = ?').run(past, tokenHash);
  }
}

export function handleLocalSqliteAction(
  action: string,
  payload: Record<string, unknown>,
  token: string | null,
  ipHash: string
): unknown {
  const db = getDb();

  if (action.startsWith('forms.')) {
    const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    return handleFormSqliteAction(db, auth, action, payload, ipHash, {
      writeAudit,
      writeNotification,
      getSettingValue,
    });
  }

  if (action === 'reports.generate') {
    const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const report = handleReportSqliteAction(db, auth, payload);
    writeAudit(
      db,
      { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
      'REPORT_GENERATED',
      'Reports',
      String(payload.exam_id || 'ALL'),
      `Generated ${report.scope} analytics report${report.selected_exam ? ` for ${report.selected_exam.exam_title}` : ''}`,
      ipHash
    );
    return report;
  }

  if (action === 'reports.logExport') {
    const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const format = String(payload.format || 'PDF').trim().toUpperCase();
    const reportTitle = String(payload.report_title || 'Analytics Report').trim();
    const examId = String(payload.exam_id || 'ALL').trim();
    writeAudit(
      db,
      { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
      'REPORT_EXPORTED',
      'Reports',
      examId,
      `Exported ${format} report: ${reportTitle}`,
      ipHash,
      { college_id: auth.sanitized.college_id, exam_id: examId === 'ALL' ? null : examId }
    );
    return { logged: true, format, report_title: reportTitle };
  }

  switch (action) {
    case 'auth.bootstrapStatus': {
      const adminRow = db
        .prepare("SELECT user_id FROM Users WHERE role = 'SYSTEM_ADMIN' AND is_active = 1 LIMIT 1")
        .get();
      return {
        needsAdminSetup: !adminRow,
        worksheetCount: 28,
      };
    }

    case 'auth.claimAdmin': {
      const existing = db.prepare("SELECT user_id FROM Users WHERE role = 'SYSTEM_ADMIN' LIMIT 1").get();
      if (existing) {
        throw new Error('FORBIDDEN: System Administrator account already initialized.');
      }
      const username = String(payload.username || '').trim().toLowerCase();
      const password = String(payload.password || '');
      const fullName = String(payload.full_name || '').trim();
      const email = String(payload.email || '').trim();
      const phone = String(payload.phone || '').trim();

      if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
        throw new Error('VALIDATION: Username must be 3–40 characters (letters, numbers, ., _, -).');
      }
      if (password.length < 8) {
        throw new Error('VALIDATION: Password must be at least 8 characters.');
      }
      if (fullName.length < 2) {
        throw new Error('VALIDATION: Full name is required.');
      }

      const now = new Date().toISOString();
      const userId = `USR-${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(`
        INSERT INTO Users (
          user_id, username, password_hash, full_name, email, phone, role, college_id,
          is_active, must_change_password, failed_attempts, locked_until, last_login_at,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'SYSTEM_ADMIN', NULL, 1, 0, 0, NULL, ?, 'BOOTSTRAP', ?, ?)
      `).run(userId, username, hashPassword(password), fullName, email, phone, now, now, now);

      const userRow = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(userId) as Record<string, unknown>;
      const rawToken = issueSession(
        db,
        { user_id: userId, role: 'SYSTEM_ADMIN', college_id: null },
        ipHash,
        String(payload.userAgent || '')
      );
      writeAudit(
        db,
        { user_id: userId, role: 'SYSTEM_ADMIN', college_id: null },
        'ADMIN_CLAIMED',
        'Users',
        userId,
        'Initial System Administrator account claimed',
        ipHash
      );
      return { token: rawToken, user: sanitizeUser(db, userRow) };
    }

    case 'auth.login': {
      const username = String(payload.username || '').trim().toLowerCase();
      const password = String(payload.password || '');
      if (!username || !password) {
        throw new Error('VALIDATION: Username and password are required.');
      }
      const user = db.prepare('SELECT * FROM Users WHERE lower(username) = ?').get(username) as
        | Record<string, unknown>
        | undefined;

      if (!user) {
        writeAudit(db, null, 'LOGIN_FAILED', 'Users', username, 'Failed login for unknown username', ipHash);
        throw new Error('UNAUTHORIZED: Invalid username or password.');
      }
      if (Number(user.is_active) !== 1) {
        writeAudit(
          db,
          { user_id: String(user.user_id), role: String(user.role), college_id: user.college_id ? String(user.college_id) : null },
          'LOGIN_BLOCKED_INACTIVE',
          'Users',
          String(user.user_id),
          'Blocked login attempt for deactivated account',
          ipHash
        );
        throw new Error('FORBIDDEN: Account is deactivated. Contact your administrator.');
      }
      if (user.locked_until && new Date(String(user.locked_until)).getTime() > Date.now()) {
        throw new Error('LOCKED: Too many failed attempts. Account temporarily locked.');
      }

      if (!verifyPassword(password, String(user.password_hash))) {
        const attempts = Number(user.failed_attempts || 0) + 1;
        const lockedUntil = attempts >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MS).toISOString() : null;
        db.prepare('UPDATE Users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE user_id = ?').run(
          attempts,
          lockedUntil,
          new Date().toISOString(),
          String(user.user_id)
        );
        writeAudit(
          db,
          {
            user_id: String(user.user_id),
            role: String(user.role),
            college_id: user.college_id ? String(user.college_id) : null,
          },
          lockedUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          'Users',
          String(user.user_id),
          `Invalid password attempt #${attempts}`,
          ipHash
        );
        if (lockedUntil) {
          throw new Error('LOCKED: Too many failed attempts. Account temporarily locked.');
        }
        throw new Error('UNAUTHORIZED: Invalid username or password.');
      }

      const now = new Date().toISOString();
      db.prepare('UPDATE Users SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE user_id = ?').run(
        now,
        now,
        String(user.user_id)
      );
      const rawToken = issueSession(
        db,
        {
          user_id: String(user.user_id),
          role: String(user.role),
          college_id: user.college_id ? String(user.college_id) : null,
        },
        ipHash,
        String(payload.userAgent || '')
      );
      writeAudit(
        db,
        {
          user_id: String(user.user_id),
          role: String(user.role),
          college_id: user.college_id ? String(user.college_id) : null,
        },
        'LOGIN_SUCCESS',
        'Sessions',
        String(user.user_id),
        'User signed in',
        ipHash
      );
      const freshUser = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(String(user.user_id)) as Record<string, unknown>;
      return { token: rawToken, user: sanitizeUser(db, freshUser) };
    }

    case 'auth.logout': {
      const auth = requireSession(db, token, undefined, { allowPasswordChangePending: true });
      db.prepare('UPDATE Sessions SET revoked = 1 WHERE session_id = ?').run(auth.session_id);
      writeAudit(
        db,
        {
          user_id: auth.sanitized.user_id,
          role: auth.sanitized.role,
          college_id: auth.sanitized.college_id,
        },
        'LOGOUT',
        'Sessions',
        auth.session_id,
        'User signed out',
        ipHash
      );
      return { loggedOut: true };
    }

    case 'auth.me': {
      const auth = requireSession(db, token, undefined, { allowPasswordChangePending: true });
      return { user: auth.sanitized };
    }

    case 'auth.changePassword': {
      const auth = requireSession(db, token, undefined, { allowPasswordChangePending: true });
      const currentPassword = String(payload.currentPassword || '');
      const newPassword = String(payload.newPassword || '');
      if (!verifyPassword(currentPassword, String(auth.user.password_hash))) {
        throw new Error('UNAUTHORIZED: Current password is incorrect.');
      }
      if (newPassword.length < 8) {
        throw new Error('VALIDATION: New password must be at least 8 characters.');
      }
      if (currentPassword === newPassword) {
        throw new Error('VALIDATION: New password must be different from your current password.');
      }
      db.prepare('UPDATE Users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE user_id = ?').run(
        hashPassword(newPassword),
        new Date().toISOString(),
        auth.sanitized.user_id
      );
      writeAudit(
        db,
        {
          user_id: auth.sanitized.user_id,
          role: auth.sanitized.role,
          college_id: auth.sanitized.college_id,
        },
        'PASSWORD_CHANGED',
        'Users',
        auth.sanitized.user_id,
        'User updated password',
        ipHash
      );
      const updatedRow = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(auth.sanitized.user_id) as Record<
        string,
        unknown
      >;
      return { updated: true, user: sanitizeUser(db, updatedRow) };
    }

    case 'colleges.list': {
      const auth = requireSession(db, token);
      if (auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON') {
        return db
          .prepare('SELECT * FROM Colleges ORDER BY college_name ASC')
          .all()
          .map((c) => ({ ...c, is_active: Number((c as Record<string, unknown>).is_active) === 1 }));
      }
      return db
        .prepare('SELECT * FROM Colleges WHERE college_id = ?')
        .all(auth.sanitized.college_id || '')
        .map((c) => ({ ...c, is_active: Number((c as Record<string, unknown>).is_active) === 1 }));
    }

    case 'colleges.create': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      if (
        auth.sanitized.role === 'DISTRICT_FOCAL_PERSON' &&
        getSettingValue(db, 'allow_district_college_edits', 'true') === 'false'
      ) {
        throw new Error('FORBIDDEN: College creation is currently restricted to System Administrator by policy.');
      }
      const code = String(payload.college_code || '').trim().toUpperCase();
      const name = String(payload.college_name || '').trim();
      const tehsil = String(payload.tehsil || 'Sargodha').trim();
      const genderType = String(payload.gender_type || 'BOYS').trim().toUpperCase();
      if (!code || !name) {
        throw new Error('VALIDATION: College code and college name are required.');
      }
      if (!['BOYS', 'GIRLS', 'COED'].includes(genderType)) {
        throw new Error('VALIDATION: Gender type must be BOYS, GIRLS, or COED.');
      }
      const dup = db.prepare('SELECT college_id FROM Colleges WHERE upper(college_code) = ?').get(code);
      if (dup) {
        throw new Error('VALIDATION: College code already exists.');
      }
      const now = new Date().toISOString();
      const collegeId = `COL-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(`
        INSERT INTO Colleges (
          college_id, college_code, college_name, tehsil, gender_type, sector,
          principal_name, contact_phone, email, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'PUBLIC', ?, ?, ?, 1, ?, ?)
      `).run(
        collegeId,
        code,
        name,
        tehsil,
        genderType,
        String(payload.principal_name || '').trim(),
        String(payload.contact_phone || '').trim(),
        String(payload.email || '').trim(),
        now,
        now
      );
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'COLLEGE_CREATED',
        'Colleges',
        collegeId,
        `Registered college ${name} (${code})`,
        ipHash
      );
      const created = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as Record<string, unknown>;
      return { ...created, is_active: Number(created.is_active) === 1 };
    }

    case 'colleges.update': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      if (
        auth.sanitized.role === 'DISTRICT_FOCAL_PERSON' &&
        getSettingValue(db, 'allow_district_college_edits', 'true') === 'false'
      ) {
        throw new Error('FORBIDDEN: College updates are currently restricted to System Administrator by policy.');
      }
      const collegeId = String(payload.college_id || '').trim();
      const existing = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        throw new Error('NOT_FOUND: College record not found.');
      }
      const code = String(payload.college_code ?? existing.college_code).trim().toUpperCase();
      const name = String(payload.college_name ?? existing.college_name).trim();
      const tehsil = String(payload.tehsil ?? existing.tehsil ?? 'Sargodha').trim();
      const genderType = String(payload.gender_type ?? existing.gender_type ?? 'BOYS').trim().toUpperCase();
      if (!code || !name) {
        throw new Error('VALIDATION: College code and college name are required.');
      }
      if (!['BOYS', 'GIRLS', 'COED'].includes(genderType)) {
        throw new Error('VALIDATION: Gender type must be BOYS, GIRLS, or COED.');
      }
      const dup = db
        .prepare('SELECT college_id FROM Colleges WHERE upper(college_code) = ? AND college_id != ?')
        .get(code, collegeId);
      if (dup) {
        throw new Error('VALIDATION: Another college already uses this code.');
      }
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE Colleges
        SET college_code = ?, college_name = ?, tehsil = ?, gender_type = ?,
            principal_name = ?, contact_phone = ?, email = ?, updated_at = ?
        WHERE college_id = ?
      `).run(
        code,
        name,
        tehsil,
        genderType,
        String(payload.principal_name ?? existing.principal_name ?? '').trim(),
        String(payload.contact_phone ?? existing.contact_phone ?? '').trim(),
        String(payload.email ?? existing.email ?? '').trim(),
        now,
        collegeId
      );
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'COLLEGE_UPDATED',
        'Colleges',
        collegeId,
        `Updated college ${name} (${code})`,
        ipHash
      );
      const updated = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as Record<string, unknown>;
      return { ...updated, is_active: Number(updated.is_active) === 1 };
    }

    case 'colleges.setStatus': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      if (
        auth.sanitized.role === 'DISTRICT_FOCAL_PERSON' &&
        getSettingValue(db, 'allow_district_college_edits', 'true') === 'false'
      ) {
        throw new Error('FORBIDDEN: College activation status is restricted to System Administrator by policy.');
      }
      const collegeId = String(payload.college_id || '').trim();
      const existing = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        throw new Error('NOT_FOUND: College record not found.');
      }
      const isActive = Boolean(payload.is_active);
      db.prepare('UPDATE Colleges SET is_active = ?, updated_at = ? WHERE college_id = ?').run(
        isActive ? 1 : 0,
        new Date().toISOString(),
        collegeId
      );
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        isActive ? 'COLLEGE_ACTIVATED' : 'COLLEGE_DEACTIVATED',
        'Colleges',
        collegeId,
        `${isActive ? 'Activated' : 'Deactivated'} college ${existing.college_name} (${existing.college_code})`,
        ipHash
      );
      return { college_id: collegeId, is_active: isActive };
    }

    case 'colleges.privateSummary': {
      const auth = requireSession(db, token);
      const requestedCollegeId = String(payload.college_id || '');
      const scopedCollegeId = enforceCollegeScope(auth.sanitized, requestedCollegeId);
      const col = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(scopedCollegeId || '') as
        | Record<string, unknown>
        | undefined;
      if (!col) {
        throw new Error('NOT_FOUND: College not found.');
      }
      const teachersCount = (
        db.prepare('SELECT COUNT(*) AS cnt FROM Teachers WHERE college_id = ? AND is_active = 1').get(col.college_id as string) as {
          cnt: number;
        }
      ).cnt;
      const studentsCount = (
        db.prepare('SELECT COUNT(*) AS cnt FROM Students WHERE college_id = ? AND is_active = 1').get(col.college_id as string) as {
          cnt: number;
        }
      ).cnt;
      return {
        college_id: col.college_id,
        college_name: col.college_name,
        college_code: col.college_code,
        teachersCount,
        studentsCount,
      };
    }

    case 'users.list': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      let rows: Array<Record<string, unknown>>;
      if (auth.sanitized.role === 'SYSTEM_ADMIN') {
        rows = db.prepare('SELECT * FROM Users ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
      } else if (auth.sanitized.role === 'DISTRICT_FOCAL_PERSON') {
        rows = db
          .prepare("SELECT * FROM Users WHERE role IN ('COLLEGE_CONTROLLER', 'DISTRICT_FOCAL_PERSON') ORDER BY created_at DESC")
          .all() as Array<Record<string, unknown>>;
      } else {
        rows = db
          .prepare("SELECT * FROM Users WHERE role = 'TEACHER' AND college_id = ? ORDER BY created_at DESC")
          .all(auth.sanitized.college_id || '') as Array<Record<string, unknown>>;
      }

      const colleges = db.prepare('SELECT college_id, college_name FROM Colleges').all() as Array<{
        college_id: string;
        college_name: string;
      }>;
      const collegeMap = new Map(colleges.map((c) => [c.college_id, c.college_name]));

      return rows.map((u) => ({
        user_id: String(u.user_id),
        username: String(u.username),
        full_name: String(u.full_name),
        email: String(u.email || ''),
        phone: String(u.phone || ''),
        role: String(u.role) as UserRole,
        college_id: u.college_id ? String(u.college_id) : null,
        college_name: u.college_id ? collegeMap.get(String(u.college_id)) || null : null,
        is_active: Number(u.is_active) === 1,
        must_change_password: Number(u.must_change_password) === 1,
        failed_attempts: Number(u.failed_attempts || 0),
        locked_until: u.locked_until ? String(u.locked_until) : null,
        last_login_at: u.last_login_at ? String(u.last_login_at) : null,
        created_by: String(u.created_by || ''),
        created_at: String(u.created_at),
      }));
    }

    case 'users.create': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      const targetRole = String(payload.role || '').trim() as UserRole;
      const username = String(payload.username || '').trim().toLowerCase();
      const password = String(payload.password || '');
      const fullName = String(payload.full_name || '').trim();
      const email = String(payload.email || '').trim();
      const phone = String(payload.phone || '').trim();

      if (!['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'].includes(targetRole)) {
        throw new Error('VALIDATION: Invalid role selected.');
      }
      if (auth.sanitized.role === 'DISTRICT_FOCAL_PERSON' && targetRole !== 'COLLEGE_CONTROLLER') {
        throw new Error('FORBIDDEN: District Focal Person can only create College Controller accounts.');
      }
      if (auth.sanitized.role === 'COLLEGE_CONTROLLER' && targetRole !== 'TEACHER') {
        throw new Error('FORBIDDEN: College Controller can only create Teacher accounts.');
      }
      if (
        auth.sanitized.role === 'COLLEGE_CONTROLLER' &&
        getSettingValue(db, 'allow_controller_teacher_creation', 'true') === 'false'
      ) {
        throw new Error('FORBIDDEN: Teacher account creation by College Controllers is disabled by System Administrator.');
      }
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
        throw new Error('VALIDATION: Username must be 3–40 characters (letters, numbers, ., _, -).');
      }
      if (password.length < 8) {
        throw new Error('VALIDATION: Temporary password must be at least 8 characters.');
      }
      if (fullName.length < 2) {
        throw new Error('VALIDATION: Full name is required.');
      }

      let collegeId: string | null = null;
      if (targetRole === 'COLLEGE_CONTROLLER' || targetRole === 'TEACHER') {
        collegeId = enforceCollegeScope(auth.sanitized, payload.college_id ? String(payload.college_id) : null);
        if (!collegeId) {
          throw new Error('VALIDATION: College assignment is required for this role.');
        }
        const colExists = db.prepare('SELECT college_id FROM Colleges WHERE college_id = ?').get(collegeId);
        if (!colExists) {
          throw new Error('VALIDATION: Selected college does not exist.');
        }
      }

      const dup = db.prepare('SELECT user_id FROM Users WHERE lower(username) = ?').get(username);
      if (dup) {
        throw new Error('VALIDATION: Username already exists.');
      }

      const now = new Date().toISOString();
      const userId = `USR-${crypto.randomUUID().slice(0, 12)}`;
      // Mandatory first-login password change for newly created teacher accounts (governed by policy)
      const enforceTeacherReset = getSettingValue(db, 'enforce_teacher_first_login_reset', 'true') !== 'false';
      const mustChange = (targetRole === 'TEACHER' && enforceTeacherReset) || payload.must_change_password === true ? 1 : 0;

      db.prepare(`
        INSERT INTO Users (
          user_id, username, password_hash, full_name, email, phone, role, college_id,
          is_active, must_change_password, failed_attempts, locked_until, last_login_at,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, NULL, NULL, ?, ?, ?)
      `).run(userId, username, hashPassword(password), fullName, email, phone, targetRole, collegeId, mustChange, auth.sanitized.user_id, now, now);

      let teacherId: string | null = null;
      if (targetRole === 'TEACHER' && collegeId) {
        teacherId = `TCH-${crypto.randomUUID().slice(0, 10)}`;
        db.prepare(`
          INSERT INTO Teachers (
            teacher_id, user_id, college_id, employee_code, cnic_last4, designation,
            department, phone, qualification, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 1, ?, ?)
        `).run(
          teacherId,
          userId,
          collegeId,
          String(payload.employee_code || '').trim(),
          String(payload.designation || 'Lecturer').trim(),
          String(payload.department || '').trim(),
          phone,
          String(payload.qualification || '').trim(),
          now,
          now
        );
      }

      if (targetRole === 'TEACHER') {
        writeNotification(db, {
          recipient_user_id: userId,
          college_id: collegeId,
          title: 'Welcome: Teacher Account Created',
          message: `Your Teacher account (${username}) has been created${collegeId ? '' : ''}. Please sign in and set a new password to access your assigned subjects.`,
          category: 'SYSTEM',
          reference_id: teacherId || userId,
        });
        if (auth.sanitized.role !== 'COLLEGE_CONTROLLER' && collegeId) {
          writeNotification(db, {
            recipient_role: 'COLLEGE_CONTROLLER',
            college_id: collegeId,
            title: `New Teacher Added: ${fullName}`,
            message: `Account ${username} was registered for your college by ${auth.sanitized.full_name}.`,
            category: 'SYSTEM',
            reference_id: teacherId || userId,
          });
        }
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'USER_CREATED',
        'Users',
        userId,
        `Created ${targetRole} account (${username})`,
        ipHash
      );

      return {
        user_id: userId,
        username,
        full_name: fullName,
        role: targetRole,
        college_id: collegeId,
        teacher_id: teacherId,
        must_change_password: mustChange === 1,
      };
    }

    case 'users.resetPassword': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      const target = requireManageableTarget(db, auth.user, String(payload.user_id || ''));
      const newPassword = String(payload.newPassword || '');
      if (newPassword.length < 8) {
        throw new Error('VALIDATION: New temporary password must be at least 8 characters.');
      }
      db.prepare(`
        UPDATE Users
        SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, updated_at = ?
        WHERE user_id = ?
      `).run(hashPassword(newPassword), new Date().toISOString(), String(target.user_id));

      // Immediately revoke active sessions for target user
      db.prepare('UPDATE Sessions SET revoked = 1 WHERE user_id = ?').run(String(target.user_id));

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'PASSWORD_RESET',
        'Users',
        String(target.user_id),
        `Reset password for ${target.username} (must change on next login)`,
        ipHash
      );
      return { reset: true, user_id: String(target.user_id) };
    }

    case 'users.setStatus': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      const target = requireManageableTarget(db, auth.user, String(payload.user_id || ''));
      if (String(target.user_id) === auth.sanitized.user_id) {
        throw new Error('VALIDATION: You cannot deactivate your own account.');
      }
      const isActive = Boolean(payload.is_active);
      db.prepare('UPDATE Users SET is_active = ?, updated_at = ? WHERE user_id = ?').run(
        isActive ? 1 : 0,
        new Date().toISOString(),
        String(target.user_id)
      );
      if (String(target.role) === 'TEACHER') {
        db.prepare('UPDATE Teachers SET is_active = ?, updated_at = ? WHERE user_id = ?').run(
          isActive ? 1 : 0,
          new Date().toISOString(),
          String(target.user_id)
        );
      }
      if (!isActive) {
        db.prepare('UPDATE Sessions SET revoked = 1 WHERE user_id = ?').run(String(target.user_id));
      }
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        'Users',
        String(target.user_id),
        `${isActive ? 'Activated' : 'Deactivated'} account ${target.username}`,
        ipHash
      );
      return { user_id: String(target.user_id), is_active: isActive };
    }

    case 'users.unlock': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      const target = requireManageableTarget(db, auth.user, String(payload.user_id || ''));
      db.prepare('UPDATE Users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE user_id = ?').run(
        new Date().toISOString(),
        String(target.user_id)
      );
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'ACCOUNT_UNLOCKED',
        'Users',
        String(target.user_id),
        `Cleared login lockout for ${target.username}`,
        ipHash
      );
      return { unlocked: true, user_id: String(target.user_id) };
    }

    case 'teacher.records': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
      const scopedTeacherId = checkTeacherOwnershipLocal(
        auth.sanitized,
        payload.teacher_id ? String(payload.teacher_id) : null
      );
      if (!scopedTeacherId) {
        throw new Error('VALIDATION: teacher_id is required.');
      }
      const teacher = db.prepare('SELECT * FROM Teachers WHERE teacher_id = ?').get(scopedTeacherId) as
        | Record<string, unknown>
        | undefined;
      if (!teacher) {
        throw new Error('NOT_FOUND: Teacher record not found.');
      }
      const assignments = db
        .prepare('SELECT * FROM Teacher_Assignments WHERE teacher_id = ? AND is_active = 1')
        .all(scopedTeacherId);
      return { teacher, assignments };
    }

    case 'sessions.active': {
      const auth = requireSession(db, token);
      const rows =
        auth.sanitized.role === 'SYSTEM_ADMIN'
          ? db.prepare('SELECT session_id, user_id, role, college_id, user_agent, issued_at, last_activity_at, expires_at, revoked FROM Sessions WHERE revoked = 0 ORDER BY last_activity_at DESC LIMIT 50').all()
          : db
              .prepare('SELECT session_id, user_id, role, college_id, user_agent, issued_at, last_activity_at, expires_at, revoked FROM Sessions WHERE user_id = ? AND revoked = 0 ORDER BY last_activity_at DESC')
              .all(auth.sanitized.user_id);
      return rows.map((s) => ({
        ...(s as Record<string, unknown>),
        revoked: Number((s as Record<string, unknown>).revoked) === 1,
      }));
    }

    case 'sessions.revoke': {
      const auth = requireSession(db, token);
      const targetSessionId = String(payload.session_id || '');
      const target = db.prepare('SELECT * FROM Sessions WHERE session_id = ?').get(targetSessionId) as
        | Record<string, unknown>
        | undefined;
      if (!target) throw new Error('NOT_FOUND: Session not found.');
      if (auth.sanitized.role !== 'SYSTEM_ADMIN' && String(target.user_id) !== auth.sanitized.user_id) {
        throw new Error('FORBIDDEN: Cannot revoke another user session.');
      }
      db.prepare('UPDATE Sessions SET revoked = 1 WHERE session_id = ?').run(targetSessionId);
      return { revoked: true, session_id: targetSessionId };
    }

    case 'dashboard.summary': {
      const auth = requireSession(db, token);
      const user = auth.sanitized;
      const role = user.role;
      const collegeId = user.college_id;
      const isDistrict = role === 'SYSTEM_ADMIN' || role === 'DISTRICT_FOCAL_PERSON';

      const settingRow = db
        .prepare("SELECT setting_value FROM Settings WHERE setting_key = 'active_academic_session'")
        .get() as { setting_value: string } | undefined;

      const countQuery = (sql: string, params: Array<string | number> = []): number => {
        const row = db.prepare(sql).get(...params) as { cnt: number } | undefined;
        return row ? Number(row.cnt) : 0;
      };

      const collegesCount = isDistrict ? countQuery('SELECT COUNT(*) AS cnt FROM Colleges WHERE is_active = 1') : 1;
      const activeTeachersCount = isDistrict
        ? countQuery('SELECT COUNT(*) AS cnt FROM Teachers WHERE is_active = 1')
        : countQuery('SELECT COUNT(*) AS cnt FROM Teachers WHERE is_active = 1 AND college_id = ?', [collegeId || '']);
      const studentsCount = isDistrict
        ? countQuery('SELECT COUNT(*) AS cnt FROM Students WHERE is_active = 1')
        : countQuery('SELECT COUNT(*) AS cnt FROM Students WHERE is_active = 1 AND college_id = ?', [collegeId || '']);
      const activeExamsCount = countQuery("SELECT COUNT(*) AS cnt FROM Examinations WHERE status = 'ACTIVE'");
      const pendingTeacherSubmissions = isDistrict
        ? countQuery("SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE status = 'SUBMITTED'")
        : countQuery("SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE status = 'SUBMITTED' AND college_id = ?", [
            collegeId || '',
          ]);
      const pendingCollegeSubmissions = isDistrict
        ? countQuery("SELECT COUNT(*) AS cnt FROM College_Submissions WHERE status = 'SUBMITTED'")
        : countQuery("SELECT COUNT(*) AS cnt FROM College_Submissions WHERE status = 'RETURNED' AND college_id = ?", [
            collegeId || '',
          ]);
      const publishedFormsCount = countQuery("SELECT COUNT(*) AS cnt FROM Form_Templates WHERE status = 'PUBLISHED'");

      const assignedSubjectsCount = user.teacher_id
        ? countQuery('SELECT COUNT(*) AS cnt FROM Teacher_Assignments WHERE is_active = 1 AND teacher_id = ?', [
            user.teacher_id,
          ])
        : 0;
      const draftResultsCount = user.teacher_id
        ? countQuery("SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE status = 'DRAFT' AND teacher_id = ?", [
            user.teacher_id,
          ])
        : 0;

      const recentAuditLogs = isDistrict
        ? db.prepare('SELECT * FROM Audit_Logs ORDER BY timestamp DESC LIMIT 10').all()
        : db
            .prepare('SELECT * FROM Audit_Logs WHERE actor_college_id = ? ORDER BY timestamp DESC LIMIT 10')
            .all(collegeId || '');

      const feed = getNotificationsFeedForUser(
        db,
        auth.sanitized,
        { limit: 10 },
        { writeNotification, getSettingValue }
      );

      return {
        role,
        backendMode: 'LOCAL_SQLITE_MIRROR',
        activeAcademicSession: settingRow ? settingRow.setting_value : '2026-2027',
        metrics: {
          collegesCount,
          activeTeachersCount,
          studentsCount,
          activeExamsCount,
          pendingTeacherSubmissions,
          pendingCollegeSubmissions,
          publishedFormsCount,
          unreadNotificationsCount: feed.unread_count,
          assignedSubjectsCount,
          draftResultsCount,
        },
        recentAuditLogs,
        notifications: feed.items,
      };
    }

    case 'classes.list': {
      const auth = requireSession(db, token);
      const isDistrict = auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON';
      const rows = isDistrict
        ? db.prepare('SELECT * FROM Classes ORDER BY year_level ASC, class_name ASC').all()
        : db.prepare('SELECT * FROM Classes WHERE is_active = 1 ORDER BY year_level ASC, class_name ASC').all();
      return rows.map((c) => ({
        ...(c as Record<string, unknown>),
        year_level: Number((c as Record<string, unknown>).year_level) === 2 ? 2 : 1,
        is_active: Number((c as Record<string, unknown>).is_active) === 1,
      }));
    }

    case 'classes.create': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const classCode = String(payload.class_code || '').trim().toUpperCase();
      const className = String(payload.class_name || '').trim();
      const yearLevel = Number(payload.year_level);
      const programGroup = String(payload.program_group || 'General').trim();
      if (!classCode || !className) {
        throw new Error('VALIDATION: Class code and class name are required.');
      }
      if (yearLevel !== 1 && yearLevel !== 2) {
        throw new Error('VALIDATION: Year level must be 1 (First Year) or 2 (Second Year).');
      }
      const dup = db.prepare('SELECT class_id FROM Classes WHERE upper(class_code) = ?').get(classCode);
      if (dup) {
        throw new Error('VALIDATION: Class code already exists.');
      }
      const classId = `CLS-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO Classes (class_id, class_code, class_name, year_level, program_group, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, 1, ?)
      `).run(classId, classCode, className, yearLevel, programGroup, now);
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'CLASS_CREATED',
        'Classes',
        classId,
        `Created class ${className} (${classCode}, Year ${yearLevel})`,
        ipHash
      );
      const created = db.prepare('SELECT * FROM Classes WHERE class_id = ?').get(classId) as Record<string, unknown>;
      return { ...created, year_level: yearLevel, is_active: true };
    }

    case 'classes.update': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const classId = String(payload.class_id || '').trim();
      const existing = db.prepare('SELECT * FROM Classes WHERE class_id = ?').get(classId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Class record not found.');
      const classCode = String(payload.class_code ?? existing.class_code).trim().toUpperCase();
      const className = String(payload.class_name ?? existing.class_name).trim();
      const yearLevel = Number(payload.year_level ?? existing.year_level);
      const programGroup = String(payload.program_group ?? existing.program_group ?? 'General').trim();
      if (!classCode || !className) {
        throw new Error('VALIDATION: Class code and class name are required.');
      }
      if (yearLevel !== 1 && yearLevel !== 2) {
        throw new Error('VALIDATION: Year level must be 1 or 2.');
      }
      const dup = db
        .prepare('SELECT class_id FROM Classes WHERE upper(class_code) = ? AND class_id != ?')
        .get(classCode, classId);
      if (dup) throw new Error('VALIDATION: Another class already uses this code.');
      db.prepare('UPDATE Classes SET class_code = ?, class_name = ?, year_level = ?, program_group = ? WHERE class_id = ?').run(
        classCode,
        className,
        yearLevel,
        programGroup,
        classId
      );
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'CLASS_UPDATED',
        'Classes',
        classId,
        `Updated class ${className} (${classCode})`,
        ipHash
      );
      const updated = db.prepare('SELECT * FROM Classes WHERE class_id = ?').get(classId) as Record<string, unknown>;
      return { ...updated, year_level: yearLevel, is_active: Number(updated.is_active) === 1 };
    }

    case 'classes.setStatus': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const classId = String(payload.class_id || '').trim();
      const existing = db.prepare('SELECT * FROM Classes WHERE class_id = ?').get(classId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Class record not found.');
      const isActive = Boolean(payload.is_active);
      db.prepare('UPDATE Classes SET is_active = ? WHERE class_id = ?').run(isActive ? 1 : 0, classId);
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        isActive ? 'CLASS_ACTIVATED' : 'CLASS_DEACTIVATED',
        'Classes',
        classId,
        `${isActive ? 'Activated' : 'Deactivated'} class ${existing.class_name}`,
        ipHash
      );
      return { class_id: classId, is_active: isActive };
    }

    case 'subjects.list': {
      const auth = requireSession(db, token);
      const isDistrict = auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON';
      const rows = isDistrict
        ? db.prepare('SELECT * FROM Subjects ORDER BY subject_code ASC').all()
        : db.prepare('SELECT * FROM Subjects WHERE is_active = 1 ORDER BY subject_code ASC').all();
      return rows.map((s) => ({
        ...(s as Record<string, unknown>),
        default_max_marks: Number((s as Record<string, unknown>).default_max_marks || 100),
        default_pass_marks: Number((s as Record<string, unknown>).default_pass_marks || 33),
        is_active: Number((s as Record<string, unknown>).is_active) === 1,
      }));
    }

    case 'subjects.create': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      assertControllerSchemeUnlocked(db, auth.sanitized.role);
      const subjectCode = String(payload.subject_code || '').trim().toUpperCase();
      const subjectName = String(payload.subject_name || '').trim();
      const stream = String(payload.stream || 'General').trim();
      const defaultMaxMarks = Number(payload.default_max_marks ?? 100);
      const defaultPassMarks = Number(payload.default_pass_marks ?? 33);
      const gradingMode = String(payload.grading_mode || 'MARKS').trim().toUpperCase();
      if (!subjectCode || !subjectName) {
        throw new Error('VALIDATION: Subject code and subject name are required.');
      }
      if (!['MARKS', 'PASS_FAIL'].includes(gradingMode)) {
        throw new Error('VALIDATION: Grading mode must be MARKS or PASS_FAIL.');
      }
      if (!Number.isFinite(defaultMaxMarks) || defaultMaxMarks <= 0) {
        throw new Error('VALIDATION: Default maximum marks must be greater than zero.');
      }
      if (!Number.isFinite(defaultPassMarks) || defaultPassMarks < 0 || defaultPassMarks > defaultMaxMarks) {
        throw new Error('VALIDATION: Default pass marks must be between 0 and maximum marks.');
      }
      const dup = db.prepare('SELECT subject_id FROM Subjects WHERE upper(subject_code) = ?').get(subjectCode);
      if (dup) throw new Error('VALIDATION: Subject code already exists.');
      const subjectId = `SUB-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO Subjects (subject_id, subject_code, subject_name, stream, default_max_marks, default_pass_marks, grading_mode, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(subjectId, subjectCode, subjectName, stream, defaultMaxMarks, defaultPassMarks, gradingMode, now);
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'SUBJECT_CREATED',
        'Subjects',
        subjectId,
        `Created subject ${subjectName} (${subjectCode})`,
        ipHash
      );
      const created = db.prepare('SELECT * FROM Subjects WHERE subject_id = ?').get(subjectId) as Record<string, unknown>;
      return {
        ...created,
        default_max_marks: Number(created.default_max_marks),
        default_pass_marks: Number(created.default_pass_marks),
        is_active: true,
      };
    }

    case 'subjects.update': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      assertControllerSchemeUnlocked(db, auth.sanitized.role);
      const subjectId = String(payload.subject_id || '').trim();
      const existing = db.prepare('SELECT * FROM Subjects WHERE subject_id = ?').get(subjectId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Subject record not found.');
      const subjectCode = String(payload.subject_code ?? existing.subject_code).trim().toUpperCase();
      const subjectName = String(payload.subject_name ?? existing.subject_name).trim();
      const stream = String(payload.stream ?? existing.stream ?? 'General').trim();
      const defaultMaxMarks = Number(payload.default_max_marks ?? existing.default_max_marks ?? 100);
      const defaultPassMarks = Number(payload.default_pass_marks ?? existing.default_pass_marks ?? 33);
      const gradingMode = String(payload.grading_mode ?? existing.grading_mode ?? 'MARKS').trim().toUpperCase();
      if (!subjectCode || !subjectName) {
        throw new Error('VALIDATION: Subject code and subject name are required.');
      }
      if (!['MARKS', 'PASS_FAIL'].includes(gradingMode)) {
        throw new Error('VALIDATION: Grading mode must be MARKS or PASS_FAIL.');
      }
      if (!Number.isFinite(defaultMaxMarks) || defaultMaxMarks <= 0) {
        throw new Error('VALIDATION: Maximum marks must be positive.');
      }
      if (!Number.isFinite(defaultPassMarks) || defaultPassMarks < 0 || defaultPassMarks > defaultMaxMarks) {
        throw new Error('VALIDATION: Pass marks must be between 0 and maximum marks.');
      }
      const dup = db
        .prepare('SELECT subject_id FROM Subjects WHERE upper(subject_code) = ? AND subject_id != ?')
        .get(subjectCode, subjectId);
      if (dup) throw new Error('VALIDATION: Another subject already uses this code.');
      const syncActiveExams = payload.sync_active_exams !== false;
      db.prepare(`
        UPDATE Subjects
        SET subject_code = ?, subject_name = ?, stream = ?, default_max_marks = ?, default_pass_marks = ?, grading_mode = ?
        WHERE subject_id = ?
      `).run(subjectCode, subjectName, stream, defaultMaxMarks, defaultPassMarks, gradingMode, subjectId);

      let syncedExamsCount = 0;
      let syncedExamSubjectsCount = 0;
      if (syncActiveExams) {
        const editableExams = db
          .prepare(`SELECT exam_id FROM Examinations WHERE status IN ('DRAFT', 'ACTIVE')`)
          .all() as Array<{ exam_id: string }>;
        const affectedExamIds = new Set<string>();
        const updateExamSubStmt = db.prepare(`
          UPDATE Exam_Subjects
          SET max_marks = ?, pass_marks = ?, grading_mode = ?
          WHERE exam_id = ? AND subject_id = ?
        `);
        const approvedSubIdsStmt = db.prepare(`
          SELECT submission_id FROM Teacher_Submissions
          WHERE exam_id = ? AND subject_id = ? AND status = 'APPROVED'
        `);
        const entriesStmt = db.prepare(`
          SELECT result_id, submission_id, marks_obtained, is_absent, computed_status
          FROM Result_Entries
          WHERE exam_id = ? AND subject_id = ?
        `);
        const updateEntryStmt = db.prepare(`
          UPDATE Result_Entries
          SET max_marks = ?, pass_marks = ?, computed_status = ?
          WHERE result_id = ?
        `);

        for (const ex of editableExams) {
          const info = updateExamSubStmt.run(defaultMaxMarks, defaultPassMarks, gradingMode, ex.exam_id, subjectId);
          if (Number(info.changes) > 0) {
            syncedExamSubjectsCount += Number(info.changes);
            affectedExamIds.add(ex.exam_id);
            const approvedSubIds = new Set(
              (approvedSubIdsStmt.all(ex.exam_id, subjectId) as Array<{ submission_id: string }>).map(
                (r) => r.submission_id
              )
            );
            const entries = entriesStmt.all(ex.exam_id, subjectId) as Array<{
              result_id: string;
              submission_id: string | null;
              marks_obtained: number | null;
              is_absent: number;
              computed_status: string;
            }>;
            for (const entry of entries) {
              if (entry.submission_id && approvedSubIds.has(entry.submission_id)) continue;
              let nextStatus = String(entry.computed_status || 'PENDING');
              if (
                Number(entry.is_absent) !== 1 &&
                gradingMode === 'MARKS' &&
                entry.marks_obtained !== null &&
                entry.marks_obtained !== undefined &&
                Number.isFinite(Number(entry.marks_obtained)) &&
                Number(entry.marks_obtained) <= defaultMaxMarks
              ) {
                nextStatus = Number(entry.marks_obtained) >= defaultPassMarks ? 'PASS' : 'FAIL';
              }
              updateEntryStmt.run(defaultMaxMarks, defaultPassMarks, nextStatus, entry.result_id);
            }
          }
        }
        syncedExamsCount = affectedExamIds.size;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'SUBJECT_UPDATED',
        'Subjects',
        subjectId,
        `Updated subject ${subjectName} (${subjectCode}) · Max ${defaultMaxMarks} / Pass ${defaultPassMarks}` +
          (syncedExamSubjectsCount > 0 ? ` · Synced ${syncedExamsCount} active/draft exam(s)` : ''),
        ipHash
      );
      const updated = db.prepare('SELECT * FROM Subjects WHERE subject_id = ?').get(subjectId) as Record<string, unknown>;
      return {
        ...updated,
        default_max_marks: Number(updated.default_max_marks),
        default_pass_marks: Number(updated.default_pass_marks),
        is_active: Number(updated.is_active) === 1,
        synced_exams_count: syncedExamsCount,
        synced_exam_subjects_count: syncedExamSubjectsCount,
      };
    }

    case 'subjects.setStatus': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const subjectId = String(payload.subject_id || '').trim();
      const existing = db.prepare('SELECT * FROM Subjects WHERE subject_id = ?').get(subjectId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Subject record not found.');
      const isActive = Boolean(payload.is_active);
      db.prepare('UPDATE Subjects SET is_active = ? WHERE subject_id = ?').run(isActive ? 1 : 0, subjectId);
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        isActive ? 'SUBJECT_ACTIVATED' : 'SUBJECT_DEACTIVATED',
        'Subjects',
        subjectId,
        `${isActive ? 'Activated' : 'Deactivated'} subject ${existing.subject_name}`,
        ipHash
      );
      return { subject_id: subjectId, is_active: isActive };
    }

    case 'examinations.list': {
      const auth = requireSession(db, token);
      const isDistrict = auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON';
      const rows = isDistrict
        ? (db.prepare('SELECT * FROM Examinations ORDER BY created_at DESC').all() as Array<Record<string, unknown>>)
        : (db
            .prepare("SELECT * FROM Examinations WHERE status != 'DRAFT' ORDER BY created_at DESC")
            .all() as Array<Record<string, unknown>>);
      return hydrateExaminations(db, rows);
    }

    case 'examinations.create': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const examCode = String(payload.exam_code || '').trim().toUpperCase();
      const examTitle = String(payload.exam_title || '').trim();
      const examType = String(payload.exam_type || 'SENDUP').trim().toUpperCase();
      const academicSession = String(
        payload.academic_session || getSettingValue(db, 'active_academic_session', '2026-2027')
      ).trim();
      const startDate = String(payload.start_date || '').trim();
      const endDate = String(payload.end_date || '').trim();
      const submissionDeadline = String(payload.submission_deadline || '').trim();
      const status = String(payload.status || 'DRAFT').trim().toUpperCase();

      if (!examCode || !examTitle) {
        throw new Error('VALIDATION: Examination code and title are required.');
      }
      if (!['SENDUP', 'ANNUAL_PREP', 'MONTHLY', 'MIDTERM'].includes(examType)) {
        throw new Error('VALIDATION: Invalid examination type.');
      }
      if (!['DRAFT', 'ACTIVE'].includes(status)) {
        throw new Error('VALIDATION: New examination status must be DRAFT or ACTIVE.');
      }
      const dup = db.prepare('SELECT exam_id FROM Examinations WHERE upper(exam_code) = ?').get(examCode);
      if (dup) {
        throw new Error('VALIDATION: Examination code already exists. Historical records cannot be overwritten.');
      }

      const rawClasses = Array.isArray(payload.classes) ? payload.classes : [];
      const rawSubjects = Array.isArray(payload.subjects) ? payload.subjects : [];
      if (rawClasses.length === 0) {
        throw new Error('VALIDATION: Select at least one applicable class.');
      }
      if (rawSubjects.length === 0) {
        throw new Error('VALIDATION: Configure at least one applicable subject.');
      }

      const examId = `EXM-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO Examinations (
            exam_id, exam_code, exam_title, exam_type, academic_session,
            start_date, end_date, submission_deadline, status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          examId,
          examCode,
          examTitle,
          examType,
          academicSession,
          startDate,
          endDate,
          submissionDeadline,
          status,
          auth.sanitized.user_id,
          now,
          now
        );

        const insClass = db.prepare(
          'INSERT INTO Exam_Classes (exam_class_id, exam_id, class_id, is_enabled) VALUES (?, ?, ?, 1)'
        );
        for (const item of rawClasses) {
          const cid = typeof item === 'string' ? item : String((item as Record<string, unknown>).class_id || '');
          if (!cid) continue;
          insClass.run(`EXC-${crypto.randomUUID().slice(0, 10)}`, examId, cid);
        }

        const insSub = db.prepare(`
          INSERT INTO Exam_Subjects (exam_subject_id, exam_id, class_id, subject_id, grading_mode, max_marks, pass_marks, is_enabled)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        `);
        for (const item of rawSubjects) {
          const s = item as Record<string, unknown>;
          const cid = String(s.class_id || '');
          const sid = String(s.subject_id || '');
          const gradingMode = String(s.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS';
          const maxMarks = Number(s.max_marks ?? 100);
          const passPct = s.pass_percentage !== undefined ? Number(s.pass_percentage) : null;
          const passMarks =
            passPct !== null && Number.isFinite(passPct)
              ? Math.round((maxMarks * passPct) / 100)
              : Number(s.pass_marks ?? 33);
          if (!cid || !sid) continue;
          if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
            throw new Error('VALIDATION: Subject maximum marks must be positive.');
          }
          if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > maxMarks) {
            throw new Error('VALIDATION: Subject pass marks must be between 0 and max marks.');
          }
          insSub.run(
            `EXS-${crypto.randomUUID().slice(0, 10)}`,
            examId,
            cid,
            sid,
            gradingMode,
            maxMarks,
            passMarks
          );
        }

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'EXAM_CREATED',
        'Examinations',
        examId,
        `Created examination ${examTitle} (${examCode}) [${status}]`,
        ipHash
      );

      if (status === 'ACTIVE') {
        writeNotification(db, {
          recipient_role: 'COLLEGE_CONTROLLER',
          title: `New Examination Activated: ${examTitle}`,
          message: `Examination ${examCode} (${academicSession}) is now active. Submission deadline: ${submissionDeadline || 'TBA'}.`,
          category: 'RESULT',
          reference_id: examId,
        });
        writeNotification(db, {
          recipient_role: 'TEACHER',
          title: `New Examination Activated: ${examTitle}`,
          message: `Examination ${examCode} (${academicSession}) is open for marks entry. Deadline: ${submissionDeadline || 'TBA'}.`,
          category: 'RESULT',
          reference_id: examId,
        });
      }

      const created = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as Record<string, unknown>;
      return hydrateExaminations(db, [created])[0];
    }

    case 'examinations.update': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const examId = String(payload.exam_id || '').trim();
      const existing = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Examination record not found.');

      const lockPolicy = getSettingValue(db, 'lock_approved_exams', 'true') !== 'false';
      if (lockPolicy && (existing.status === 'LOCKED' || existing.status === 'ARCHIVED')) {
        throw new Error(
          'FORBIDDEN: Locked or archived examinations cannot be edited to preserve historical academic records.'
        );
      }

      const examCode = String(payload.exam_code ?? existing.exam_code).trim().toUpperCase();
      const examTitle = String(payload.exam_title ?? existing.exam_title).trim();
      const examType = String(payload.exam_type ?? existing.exam_type).trim().toUpperCase();
      const academicSession = String(payload.academic_session ?? existing.academic_session).trim();
      const startDate = String(payload.start_date ?? existing.start_date ?? '').trim();
      const endDate = String(payload.end_date ?? existing.end_date ?? '').trim();
      const submissionDeadline = String(payload.submission_deadline ?? existing.submission_deadline ?? '').trim();

      if (!examCode || !examTitle) {
        throw new Error('VALIDATION: Examination code and title are required.');
      }
      if (!['SENDUP', 'ANNUAL_PREP', 'MONTHLY', 'MIDTERM'].includes(examType)) {
        throw new Error('VALIDATION: Invalid examination type.');
      }
      const dup = db
        .prepare('SELECT exam_id FROM Examinations WHERE upper(exam_code) = ? AND exam_id != ?')
        .get(examCode, examId);
      if (dup) throw new Error('VALIDATION: Another examination already uses this code.');

      const hasClassesUpdate = Array.isArray(payload.classes);
      const hasSubjectsUpdate = Array.isArray(payload.subjects);

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE Examinations
          SET exam_code = ?, exam_title = ?, exam_type = ?, academic_session = ?,
              start_date = ?, end_date = ?, submission_deadline = ?, updated_at = ?
          WHERE exam_id = ?
        `).run(
          examCode,
          examTitle,
          examType,
          academicSession,
          startDate,
          endDate,
          submissionDeadline,
          new Date().toISOString(),
          examId
        );

        if (hasClassesUpdate) {
          db.prepare('DELETE FROM Exam_Classes WHERE exam_id = ?').run(examId);
          const insClass = db.prepare(
            'INSERT INTO Exam_Classes (exam_class_id, exam_id, class_id, is_enabled) VALUES (?, ?, ?, 1)'
          );
          for (const item of payload.classes as unknown[]) {
            const cid = typeof item === 'string' ? item : String((item as Record<string, unknown>).class_id || '');
            if (!cid) continue;
            insClass.run(`EXC-${crypto.randomUUID().slice(0, 10)}`, examId, cid);
          }
        }

        if (hasSubjectsUpdate) {
          db.prepare('DELETE FROM Exam_Subjects WHERE exam_id = ?').run(examId);
          const insSub = db.prepare(`
            INSERT INTO Exam_Subjects (exam_subject_id, exam_id, class_id, subject_id, grading_mode, max_marks, pass_marks, is_enabled)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1)
          `);
          for (const item of payload.subjects as unknown[]) {
            const s = item as Record<string, unknown>;
            const cid = String(s.class_id || '');
            const sid = String(s.subject_id || '');
            const gradingMode = String(s.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS';
            const maxMarks = Number(s.max_marks ?? 100);
            const passPct = s.pass_percentage !== undefined ? Number(s.pass_percentage) : null;
            const passMarks =
              passPct !== null && Number.isFinite(passPct)
                ? Math.round((maxMarks * passPct) / 100)
                : Number(s.pass_marks ?? 33);
            if (!cid || !sid) continue;
            if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
              throw new Error('VALIDATION: Subject maximum marks must be positive.');
            }
            if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > maxMarks) {
              throw new Error('VALIDATION: Subject pass marks must be between 0 and max marks.');
            }
            insSub.run(
              `EXS-${crypto.randomUUID().slice(0, 10)}`,
              examId,
              cid,
              sid,
              gradingMode,
              maxMarks,
              passMarks
            );
          }
        }

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'EXAM_UPDATED',
        'Examinations',
        examId,
        `Updated examination ${examTitle} (${examCode})`,
        ipHash
      );

      const updated = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as Record<string, unknown>;
      return hydrateExaminations(db, [updated])[0];
    }

    case 'examinations.setStatus': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const examId = String(payload.exam_id || '').trim();
      const nextStatus = String(payload.status || '').trim().toUpperCase();
      const existing = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Examination not found.');
      if (!['DRAFT', 'ACTIVE', 'CLOSED', 'LOCKED', 'ARCHIVED'].includes(nextStatus)) {
        throw new Error('VALIDATION: Invalid examination status.');
      }
      if (
        (existing.status === 'LOCKED' || existing.status === 'ARCHIVED') &&
        auth.sanitized.role !== 'SYSTEM_ADMIN'
      ) {
        throw new Error('FORBIDDEN: Only System Administrator can alter a locked or archived examination.');
      }
      db.prepare('UPDATE Examinations SET status = ?, updated_at = ? WHERE exam_id = ?').run(
        nextStatus,
        new Date().toISOString(),
        examId
      );
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'EXAM_STATUS_CHANGED',
        'Examinations',
        examId,
        `Changed examination ${existing.exam_code} status from ${existing.status} to ${nextStatus}`,
        ipHash
      );
      if (nextStatus === 'ACTIVE' && existing.status !== 'ACTIVE') {
        writeNotification(db, {
          recipient_role: 'COLLEGE_CONTROLLER',
          title: `Examination Activated: ${existing.exam_title}`,
          message: `${existing.exam_code} is now open for marks entry and submission.`,
          category: 'RESULT',
          reference_id: examId,
        });
        writeNotification(db, {
          recipient_role: 'TEACHER',
          title: `Examination Activated: ${existing.exam_title}`,
          message: `${existing.exam_code} is now open for marks entry and submission.`,
          category: 'RESULT',
          reference_id: examId,
        });
      }
      const updated = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as Record<string, unknown>;
      return hydrateExaminations(db, [updated])[0];
    }

    case 'district.analytics': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const requestedExamId = payload.exam_id ? String(payload.exam_id).trim() : '';
      let selectedExam: Record<string, unknown> | undefined;
      if (requestedExamId) {
        selectedExam = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(requestedExamId) as
          | Record<string, unknown>
          | undefined;
      } else {
        selectedExam =
          (db
            .prepare("SELECT * FROM Examinations WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1")
            .get() as Record<string, unknown> | undefined) ||
          (db.prepare('SELECT * FROM Examinations ORDER BY created_at DESC LIMIT 1').get() as
            | Record<string, unknown>
            | undefined);
      }

      const selectedExamId = selectedExam ? String(selectedExam.exam_id) : null;
      const selectedExamTitle = selectedExam ? String(selectedExam.exam_title) : null;
      const activeSession = getSettingValue(db, 'active_academic_session', '2026-2027');

      const colleges = db.prepare('SELECT * FROM Colleges ORDER BY college_name ASC').all() as Array<
        Record<string, unknown>
      >;
      const teachersRows = db
        .prepare('SELECT college_id, COUNT(*) AS cnt FROM Teachers WHERE is_active = 1 GROUP BY college_id')
        .all() as Array<{ college_id: string; cnt: number }>;
      const studentsRows = db
        .prepare('SELECT college_id, COUNT(*) AS cnt FROM Students WHERE is_active = 1 GROUP BY college_id')
        .all() as Array<{ college_id: string; cnt: number }>;
      const teachersByCollege = new Map(teachersRows.map((r) => [r.college_id, Number(r.cnt)]));
      const studentsByCollege = new Map(studentsRows.map((r) => [r.college_id, Number(r.cnt)]));

      const submissionsRows = selectedExamId
        ? (db
            .prepare('SELECT * FROM College_Submissions WHERE exam_id = ? ORDER BY version_no DESC, submitted_at DESC')
            .all(selectedExamId) as Array<Record<string, unknown>>)
        : [];
      const latestSubmissionByCollege = new Map<string, Record<string, unknown>>();
      for (const s of submissionsRows) {
        const cid = String(s.college_id);
        if (!latestSubmissionByCollege.has(cid)) {
          latestSubmissionByCollege.set(cid, s);
        }
      }

      const collegeSummaries = selectedExamId
        ? (db.prepare('SELECT * FROM College_Summary WHERE exam_id = ?').all(selectedExamId) as Array<
            Record<string, unknown>
          >)
        : [];
      const summaryAggByCollege = new Map<
        string,
        { candidates: number; appeared: number; absent: number; passed: number; failed: number }
      >();
      for (const cs of collegeSummaries) {
        const cid = String(cs.college_id);
        const cur = summaryAggByCollege.get(cid) || {
          candidates: 0,
          appeared: 0,
          absent: 0,
          passed: 0,
          failed: 0,
        };
        cur.candidates += Number(cs.total_candidates || 0);
        cur.appeared += Number(cs.total_appeared || 0);
        cur.absent += Number(cs.total_absent || 0);
        cur.passed += Number(cs.total_passed || 0);
        cur.failed += Number(cs.total_failed || 0);
        summaryAggByCollege.set(cid, cur);
      }

      let submittedColleges = 0;
      let pendingReview = 0;
      let approvedSubmissions = 0;
      let returnedSubmissions = 0;
      let totalDistrictAppeared = 0;
      let totalDistrictPassed = 0;

      const rawRankings = colleges.map((c) => {
        const cid = String(c.college_id);
        const sub = latestSubmissionByCollege.get(cid);
        const status = (sub ? String(sub.status) : 'NOT_SUBMITTED') as
          | 'NOT_SUBMITTED'
          | 'DRAFT'
          | 'SUBMITTED'
          | 'RETURNED'
          | 'APPROVED';

        if (status === 'SUBMITTED' || status === 'APPROVED' || status === 'RETURNED') submittedColleges += 1;
        if (status === 'SUBMITTED') pendingReview += 1;
        if (status === 'APPROVED') approvedSubmissions += 1;
        if (status === 'RETURNED') returnedSubmissions += 1;

        const agg = summaryAggByCollege.get(cid) || {
          candidates: 0,
          appeared: 0,
          absent: 0,
          passed: 0,
          failed: 0,
        };
        const uniqueCol = selectedExamId ? computeUniqueStudentsByCollegeExam(db, selectedExamId, cid, []) : null;
        const uniqueCount = uniqueCol && uniqueCol.overall > 0 ? uniqueCol.overall : agg.candidates;

        totalDistrictAppeared += agg.appeared;
        totalDistrictPassed += agg.passed;
        const passPct = agg.appeared > 0 ? Number(((agg.passed / agg.appeared) * 100).toFixed(2)) : 0;

        return {
          rank: 0,
          college_id: cid,
          college_code: String(c.college_code),
          college_name: String(c.college_name),
          tehsil: String(c.tehsil || 'Sargodha'),
          gender_type: String(c.gender_type || 'BOYS'),
          is_active: Number(c.is_active) === 1,
          teachers_count: teachersByCollege.get(cid) || 0,
          students_count: studentsByCollege.get(cid) || 0,
          submission_id: sub ? String(sub.college_submission_id) : null,
          submission_status: status,
          workflow_status: sub ? mapCollegeWorkflowStatus(String(sub.workflow_status || sub.status)) : 'NOT_SUBMITTED',
          version_no: sub ? Number(sub.version_no || 1) : 0,
          report_date: sub ? String(sub.report_date || '') : null,
          submitted_at: sub ? String(sub.submitted_at || '') : null,
          reviewed_at: sub && sub.reviewed_at ? String(sub.reviewed_at) : null,
          controller_note: sub ? String(sub.controller_note || '') : null,
          district_remarks: sub ? String(sub.district_remarks || '') : null,
          total_candidates: uniqueCount,
          unique_registered_students: uniqueCount,
          total_appeared: agg.appeared,
          total_absent: agg.absent,
          total_passed: agg.passed,
          total_failed: agg.failed,
          pass_percentage: passPct,
        };
      });

      rawRankings.sort((a, b) => {
        if (b.pass_percentage !== a.pass_percentage) return b.pass_percentage - a.pass_percentage;
        if (b.total_appeared !== a.total_appeared) return b.total_appeared - a.total_appeared;
        return a.college_name.localeCompare(b.college_name);
      });
      const collegeRankings = rawRankings.map((row, idx) => ({ ...row, rank: idx + 1 }));

      // Subject-wise performance from Subject_Summary joined with Subjects and Classes
      const subjectPerformance = selectedExamId
        ? (db
            .prepare(`
              SELECT
                ss.subject_id,
                sub.subject_code,
                sub.subject_name,
                cls.class_name,
                cls.year_level,
                SUM(ss.total_registered) AS total_registered,
                SUM(ss.appeared) AS appeared,
                SUM(ss.absent) AS absent,
                SUM(ss.passed) AS passed,
                SUM(ss.failed) AS failed,
                COUNT(DISTINCT ss.college_id) AS colleges_reported
              FROM Subject_Summary ss
              LEFT JOIN Subjects sub ON sub.subject_id = ss.subject_id
              LEFT JOIN Classes cls ON cls.class_id = ss.class_id
              WHERE ss.exam_id = ?
              GROUP BY ss.subject_id, ss.class_id
              ORDER BY cls.year_level ASC, sub.subject_name ASC
            `)
            .all(selectedExamId) as Array<Record<string, unknown>>
          ).map((row) => {
            const appeared = Number(row.appeared || 0);
            const passed = Number(row.passed || 0);
            return {
              subject_id: String(row.subject_id),
              subject_code: String(row.subject_code || ''),
              subject_name: String(row.subject_name || row.subject_id),
              class_name: String(row.class_name || ''),
              year_level: Number(row.year_level || 1),
              total_registered: Number(row.total_registered || 0),
              appeared,
              absent: Number(row.absent || 0),
              passed,
              failed: Number(row.failed || 0),
              pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0,
              colleges_reported: Number(row.colleges_reported || 0),
            };
          })
        : [];

      // First Year vs Second Year Comparison
      const yearRowsRaw = selectedExamId
        ? (db
            .prepare(`
              SELECT
                cls.year_level AS year_level,
                COUNT(DISTINCT cs.college_id) AS colleges_reported,
                SUM(cs.total_candidates) AS total_candidates,
                SUM(cs.total_appeared) AS total_appeared,
                SUM(cs.total_absent) AS total_absent,
                SUM(cs.total_passed) AS total_passed,
                SUM(cs.total_failed) AS total_failed
              FROM College_Summary cs
              INNER JOIN Classes cls ON cls.class_id = cs.class_id
              WHERE cs.exam_id = ?
              GROUP BY cls.year_level
            `)
            .all(selectedExamId) as Array<Record<string, unknown>>)
        : [];

      const yearMap = new Map(yearRowsRaw.map((r) => [Number(r.year_level), r]));
      const yearComparison = ([1, 2] as const).map((yr) => {
        const row = yearMap.get(yr);
        const appeared = row ? Number(row.total_appeared || 0) : 0;
        const passed = row ? Number(row.total_passed || 0) : 0;
        const candCount = row ? Number(row.total_candidates || 0) : 0;
        return {
          year_level: yr,
          label: yr === 1 ? 'First Year (HSSC-I)' : 'Second Year (HSSC-II)',
          colleges_reported: row ? Number(row.colleges_reported || 0) : 0,
          total_candidates: candCount,
          unique_registered_students: candCount,
          total_appeared: appeared,
          total_absent: row ? Number(row.total_absent || 0) : 0,
          total_passed: passed,
          total_failed: row ? Number(row.total_failed || 0) : 0,
          pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0,
        };
      });

      const historySql = selectedExamId
        ? `SELECT cs.*, c.college_code, c.college_name, c.tehsil, e.exam_title, e.exam_code, u.full_name AS submitted_by_name
           FROM College_Submissions cs
           LEFT JOIN Colleges c ON c.college_id = cs.college_id
           LEFT JOIN Examinations e ON e.exam_id = cs.exam_id
           LEFT JOIN Users u ON u.user_id = cs.submitted_by
           WHERE cs.exam_id = ?
           ORDER BY cs.submitted_at DESC, cs.version_no DESC`
        : `SELECT cs.*, c.college_code, c.college_name, c.tehsil, e.exam_title, e.exam_code, u.full_name AS submitted_by_name
           FROM College_Submissions cs
           LEFT JOIN Colleges c ON c.college_id = cs.college_id
           LEFT JOIN Examinations e ON e.exam_id = cs.exam_id
           LEFT JOIN Users u ON u.user_id = cs.submitted_by
           ORDER BY cs.submitted_at DESC, cs.version_no DESC`;
      const historyRows = (
        selectedExamId ? db.prepare(historySql).all(selectedExamId) : db.prepare(historySql).all()
      ) as Array<Record<string, unknown>>;

      const submissionHistory = historyRows.map((s) => {
        let uniqueReg = 0;
        let passPct = 0;
        if (s.snapshot_json) {
          try {
            const snap = JSON.parse(String(s.snapshot_json)) as {
              overall?: { unique_registered_students?: number; pass_percentage?: number };
            };
            uniqueReg = Number(snap.overall?.unique_registered_students || 0);
            passPct = Number(snap.overall?.pass_percentage || 0);
          } catch {
            // fallback below
          }
        }
        if (uniqueReg === 0) {
          const rRow = rawRankings.find((r) => r.college_id === String(s.college_id));
          uniqueReg = rRow ? rRow.unique_registered_students : 0;
          passPct = rRow ? rRow.pass_percentage : 0;
        }
        return {
          college_submission_id: String(s.college_submission_id),
          exam_id: String(s.exam_id),
          exam_title: String(s.exam_title || s.exam_id),
          exam_code: String(s.exam_code || ''),
          college_id: String(s.college_id),
          college_code: String(s.college_code || ''),
          college_name: String(s.college_name || s.college_id),
          tehsil: String(s.tehsil || 'Sargodha'),
          report_date: String(s.report_date || ''),
          submitted_by: String(s.submitted_by),
          submitted_by_name: String(s.submitted_by_name || s.submitted_by),
          submitted_at: String(s.submitted_at),
          status: String(s.status) as 'SUBMITTED' | 'APPROVED' | 'RETURNED',
          workflow_status: mapCollegeWorkflowStatus(String(s.workflow_status || s.status)),
          controller_note: String(s.controller_note || ''),
          district_remarks: String(s.district_remarks || ''),
          reviewed_by: s.reviewed_by ? String(s.reviewed_by) : null,
          reviewed_at: s.reviewed_at ? String(s.reviewed_at) : null,
          version_no: Number(s.version_no || 1),
          unique_registered_students: uniqueReg,
          pass_percentage: passPct,
        };
      });

      const activeCollegesCount = colleges.filter((c) => Number(c.is_active) === 1).length;
      const totalTeachers = (
        db.prepare('SELECT COUNT(*) AS cnt FROM Teachers WHERE is_active = 1').get() as { cnt: number }
      ).cnt;
      const totalStudents = (
        db.prepare('SELECT COUNT(*) AS cnt FROM Students WHERE is_active = 1').get() as { cnt: number }
      ).cnt;
      const activeExaminations = (
        db.prepare("SELECT COUNT(*) AS cnt FROM Examinations WHERE status = 'ACTIVE'").get() as { cnt: number }
      ).cnt;

      const feed = getNotificationsFeedForUser(
        db,
        auth.sanitized,
        { limit: 15 },
        { writeNotification, getSettingValue }
      );
      const notifications = feed.items;

      return {
        selected_exam_id: selectedExamId,
        selected_exam_title: selectedExamTitle,
        active_academic_session: activeSession,
        summary: {
          total_colleges: colleges.length,
          active_colleges: activeCollegesCount,
          total_teachers: Number(totalTeachers),
          total_students: Number(totalStudents),
          active_examinations: Number(activeExaminations),
          submitted_colleges: submittedColleges,
          pending_review_submissions: pendingReview,
          approved_submissions: approvedSubmissions,
          returned_submissions: returnedSubmissions,
          not_submitted_colleges: Math.max(0, activeCollegesCount - submittedColleges),
          district_pass_percentage:
            totalDistrictAppeared > 0
              ? Number(((totalDistrictPassed / totalDistrictAppeared) * 100).toFixed(2))
              : 0,
        },
        college_rankings: collegeRankings,
        subject_performance: subjectPerformance,
        year_comparison: yearComparison,
        submission_history: submissionHistory,
        notifications,
      };
    }

    case 'district.submissionDetail': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      const submissionId = String(payload.submission_id || '').trim();
      if (!submissionId) throw new Error('VALIDATION: Submission ID is required.');

      const sub = db
        .prepare(`
          SELECT cs.*, u.full_name AS submitted_by_name
          FROM College_Submissions cs
          LEFT JOIN Users u ON u.user_id = cs.submitted_by
          WHERE cs.college_submission_id = ?
        `)
        .get(submissionId) as Record<string, unknown> | undefined;
      if (!sub) throw new Error('NOT_FOUND: College submission not found.');

      const collegeId = enforceCollegeScope(auth.sanitized, String(sub.college_id)) || String(sub.college_id);
      const examId = String(sub.exam_id);
      const exam = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as
        | Record<string, unknown>
        | undefined;
      const college = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as
        | Record<string, unknown>
        | undefined;
      if (!exam || !college) {
        throw new Error('NOT_FOUND: Associated examination or college record not found.');
      }

      const liveReport = buildCollegeConsolidationReport(db, exam, college, collegeId, { recompute: false });
      let reportPayload = liveReport;
      let isHistoricalSnapshot = false;

      if (sub.snapshot_json && String(sub.snapshot_json).trim().length > 2) {
        try {
          const parsedSnap = JSON.parse(String(sub.snapshot_json)) as Record<string, unknown>;
          reportPayload = {
            ...liveReport,
            ...parsedSnap,
            latest_submission: liveReport.latest_submission,
            submission_history: liveReport.submission_history,
            district_reviews: liveReport.district_reviews,
            audit_trail: liveReport.audit_trail,
          };
          isHistoricalSnapshot = true;
        } catch {
          isHistoricalSnapshot = false;
        }
      }

      return {
        submission: {
          college_submission_id: String(sub.college_submission_id),
          exam_id: examId,
          college_id: collegeId,
          college_summary_id: String(sub.college_summary_id),
          report_date: String(sub.report_date),
          submitted_by: String(sub.submitted_by),
          submitted_by_name: String(sub.submitted_by_name || sub.submitted_by),
          submitted_at: String(sub.submitted_at),
          status: String(sub.status) as 'SUBMITTED' | 'APPROVED' | 'RETURNED',
          workflow_status: mapCollegeWorkflowStatus(String(sub.workflow_status || sub.status)),
          controller_note: String(sub.controller_note || ''),
          district_remarks: String(sub.district_remarks || ''),
          reviewed_by: sub.reviewed_by ? String(sub.reviewed_by) : null,
          reviewed_at: sub.reviewed_at ? String(sub.reviewed_at) : null,
          version_no: Number(sub.version_no || 1),
          is_historical_snapshot: isHistoricalSnapshot,
        },
        report: reportPayload,
        audit_trail: liveReport.audit_trail || [],
      };
    }

    case 'district.reviewSubmission': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const submissionId = String(payload.submission_id || '').trim();
      const rawDecision = String(payload.decision || '').trim().toUpperCase();
      const remarks = String(payload.remarks || '').trim();
      if (!submissionId) throw new Error('VALIDATION: Submission ID is required.');

      let decision: 'APPROVED' | 'RETURNED';
      if (rawDecision === 'APPROVED' || rawDecision === 'DISTRICT_ACCEPTED') {
        decision = 'APPROVED';
      } else if (rawDecision === 'RETURNED' || rawDecision === 'DISTRICT_RETURNED') {
        decision = 'RETURNED';
      } else {
        throw new Error('VALIDATION: Decision must be APPROVED (DISTRICT_ACCEPTED) or RETURNED (DISTRICT_RETURNED).');
      }

      if (decision === 'RETURNED' && remarks.length < 3) {
        throw new Error('VALIDATION: Remarks explaining corrections are required when returning a submission.');
      }
      const submission = db
        .prepare('SELECT * FROM College_Submissions WHERE college_submission_id = ?')
        .get(submissionId) as Record<string, unknown> | undefined;
      if (!submission) throw new Error('NOT_FOUND: College submission not found.');

      if (String(submission.status) === 'APPROVED') {
        throw new Error(
          'FORBIDDEN: Accepted district submissions are preserved as final historical records and cannot be altered.'
        );
      }

      const wfStatus = decision === 'APPROVED' ? 'DISTRICT_ACCEPTED' : 'DISTRICT_RETURNED';
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE College_Submissions
        SET status = ?, workflow_status = ?, district_remarks = ?, reviewed_by = ?, reviewed_at = ?
        WHERE college_submission_id = ?
      `).run(decision, wfStatus, remarks, auth.sanitized.user_id, now, submissionId);

      const reviewId = `REV-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(`
        INSERT INTO District_Reviews (review_id, college_submission_id, exam_id, college_id, reviewer_user_id, decision, workflow_status, remarks, reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        reviewId,
        submissionId,
        String(submission.exam_id),
        String(submission.college_id),
        auth.sanitized.user_id,
        decision,
        wfStatus,
        remarks,
        now
      );

      writeNotification(db, {
        recipient_role: 'COLLEGE_CONTROLLER',
        college_id: String(submission.college_id),
        title: `College Submission ${decision === 'APPROVED' ? 'Accepted' : 'Returned for Revision'}`,
        message: remarks || `Your examination report submission was marked ${wfStatus} by District review.`,
        category: 'RESULT',
        reference_id: submissionId,
      });

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: String(submission.college_id) },
        decision === 'APPROVED' ? 'COLLEGE_SUBMISSION_ACCEPTED' : 'COLLEGE_SUBMISSION_RETURNED',
        'College_Submissions',
        submissionId,
        `District Focal Person marked submission ${submissionId} as ${wfStatus}`,
        ipHash,
        {
          remarks,
          workflow_status: wfStatus,
          college_id: String(submission.college_id),
          exam_id: String(submission.exam_id),
        }
      );
      return {
        review_id: reviewId,
        college_submission_id: submissionId,
        decision,
        workflow_status: wfStatus,
        remarks,
        reviewed_at: now,
      };
    }

    case 'settings.list': {
      requireSession(db, token, ['SYSTEM_ADMIN']);
      return db.prepare('SELECT * FROM Settings ORDER BY setting_key ASC').all();
    }

    case 'settings.update': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN']);
      const updates = Array.isArray(payload.updates) ? payload.updates : [];
      if (updates.length === 0) {
        throw new Error('VALIDATION: Provide at least one setting update.');
      }
      const now = new Date().toISOString();
      const stmt = db.prepare(
        'UPDATE Settings SET setting_value = ?, updated_by = ?, updated_at = ? WHERE setting_key = ?'
      );
      let updatedCount = 0;
      for (const item of updates) {
        const entry = item as Record<string, unknown>;
        const key = String(entry.setting_key || '').trim();
        const val = String(entry.setting_value ?? '').trim();
        if (!key) continue;
        const row = db.prepare('SELECT value_type FROM Settings WHERE setting_key = ?').get(key) as
          | { value_type: string }
          | undefined;
        if (!row) {
          throw new Error(`VALIDATION: Unknown system setting key "${key}".`);
        }
        if (row.value_type === 'NUMBER' && !Number.isFinite(Number(val))) {
          throw new Error(`VALIDATION: Setting "${key}" requires a numeric value.`);
        }
        if (row.value_type === 'BOOLEAN' && val !== 'true' && val !== 'false') {
          throw new Error(`VALIDATION: Setting "${key}" must be "true" or "false".`);
        }
        stmt.run(val, auth.sanitized.user_id, now, key);
        updatedCount += 1;
      }
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'SETTINGS_UPDATED',
        'Settings',
        'POLICY_CONFIG',
        `Updated ${updatedCount} system setting(s) / examination policies`,
        ipHash
      );
      return db.prepare('SELECT * FROM Settings ORDER BY setting_key ASC').all();
    }

    case 'academics.scheme.get': {
      requireSession(db, token, [
        'SYSTEM_ADMIN',
        'DISTRICT_FOCAL_PERSON',
        'COLLEGE_CONTROLLER',
        'TEACHER',
      ]);
      return readAcademicSchemeState(db);
    }

    case 'controller.roster.getExclusions': {
      const auth = requireSession(db, token, [
        'SYSTEM_ADMIN',
        'DISTRICT_FOCAL_PERSON',
        'COLLEGE_CONTROLLER',
        'TEACHER',
      ]);
      const allMap = readRosterExclusionsMap(db);
      if (auth.sanitized.role === 'COLLEGE_CONTROLLER') {
        const collegeId = String(auth.sanitized.college_id || '');
        const rows = db
          .prepare('SELECT assignment_id FROM Teacher_Assignments WHERE college_id = ?')
          .all(collegeId) as Array<{ assignment_id: string }>;
        const allowed = new Set(rows.map((r) => String(r.assignment_id)));
        const scoped: StoredRosterExclusionsMap = {};
        for (const [k, v] of Object.entries(allMap)) {
          if (allowed.has(k)) scoped[k] = v;
        }
        return scoped;
      }
      if (auth.sanitized.role === 'TEACHER') {
        const tRow = db
          .prepare('SELECT teacher_id FROM Teachers WHERE user_id = ?')
          .get(auth.sanitized.user_id) as { teacher_id: string } | undefined;
        if (!tRow) return {};
        const rows = db
          .prepare('SELECT assignment_id FROM Teacher_Assignments WHERE teacher_id = ?')
          .all(tRow.teacher_id) as Array<{ assignment_id: string }>;
        const allowed = new Set(rows.map((r) => String(r.assignment_id)));
        const scoped: StoredRosterExclusionsMap = {};
        for (const [k, v] of Object.entries(allMap)) {
          if (allowed.has(k)) scoped[k] = v;
        }
        return scoped;
      }
      return allMap;
    }

    case 'controller.roster.setExclusions': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'COLLEGE_CONTROLLER']);
      const assignmentId = String(payload.assignment_id || '').trim();
      if (!assignmentId) throw new Error('VALIDATION: assignment_id is required.');
      const asn = db
        .prepare('SELECT assignment_id, college_id, class_id, subject_id FROM Teacher_Assignments WHERE assignment_id = ?')
        .get(assignmentId) as Record<string, unknown> | undefined;
      if (!asn) throw new Error('NOT_FOUND: Teacher assignment not found.');
      if (
        auth.sanitized.role === 'COLLEGE_CONTROLLER' &&
        String(asn.college_id) !== String(auth.sanitized.college_id || '')
      ) {
        throw new Error('FORBIDDEN: You can only manage rosters for your own college.');
      }
      const hiddenIds = Array.isArray(payload.hidden_student_ids)
        ? Array.from(new Set(payload.hidden_student_ids.map((id) => String(id).trim()).filter(Boolean)))
        : [];
      const now = new Date().toISOString();
      const map = readRosterExclusionsMap(db);
      if (hiddenIds.length === 0) {
        delete map[assignmentId];
      } else {
        map[assignmentId] = {
          hidden_student_ids: hiddenIds,
          updated_at: now,
          updated_by: auth.sanitized.user_id,
        };
      }
      writeRosterExclusionsMap(db, map, auth.sanitized.user_id, now);
      writeAudit(
        db,
        auth.sanitized,
        'ROSTER_EXCLUSIONS_UPDATED',
        'Teacher_Assignments',
        assignmentId,
        `Updated hidden irrelevant students (${hiddenIds.length}) for assignment ${assignmentId}`,
        ipHash,
        { college_id: String(asn.college_id) }
      );
      return {
        assignment_id: assignmentId,
        hidden_student_ids: hiddenIds,
        updated_at: now,
      };
    }

    case 'controller.datesheet.get': {
      const auth = requireSession(db, token, [
        'SYSTEM_ADMIN',
        'DISTRICT_FOCAL_PERSON',
        'COLLEGE_CONTROLLER',
        'PRINCIPAL',
        'TEACHER',
      ]);
      const full = readExamDatesheetConfig(db);
      const isDistrict =
        auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON';
      if (isDistrict) {
        const filterCollegeId = String(payload.college_id || '').trim();
        if (!filterCollegeId) return full;
        return {
          ...full,
          halls: full.halls.filter((h) => String(h.college_id) === filterCollegeId),
          entries: full.entries.filter((e) => String(e.college_id) === filterCollegeId),
        };
      }
      const ownCollegeId = String(auth.sanitized.college_id || '');
      return {
        ...full,
        halls: full.halls.filter((h) => String(h.college_id) === ownCollegeId),
        entries: full.entries.filter((e) => String(e.college_id) === ownCollegeId),
      };
    }

    case 'controller.datesheet.save': {
      const auth = requireSession(db, token, [
        'SYSTEM_ADMIN',
        'DISTRICT_FOCAL_PERSON',
        'COLLEGE_CONTROLLER',
      ]);
      const isController = auth.sanitized.role === 'COLLEGE_CONTROLLER';
      const ownCollegeId = String(auth.sanitized.college_id || '');
      const targetCollegeId = isController
        ? ownCollegeId
        : String(payload.college_id || '').trim();
      if (isController && !ownCollegeId) {
        throw new Error('FORBIDDEN: College scope missing for controller session.');
      }

      const current = readExamDatesheetConfig(db);
      const now = new Date().toISOString();

      const nextShifts =
        Array.isArray(payload.shifts) && payload.shifts.length > 0
          ? payload.shifts
              .filter((s) => s && typeof s === 'object' && String((s as Record<string, unknown>).shift_id || '').trim())
              .map((s) => {
                const r = s as Record<string, unknown>;
                const name = String(r.name || 'Shift').trim();
                return {
                  shift_id: String(r.shift_id).trim(),
                  name,
                  code: String(r.code || name.slice(0, 4).toUpperCase()).trim().toUpperCase(),
                  reporting_time: String(r.reporting_time || '08:30').trim(),
                  start_time: String(r.start_time || '09:00').trim(),
                  end_time: String(r.end_time || '12:00').trim(),
                };
              })
          : current.shifts;

      const sanitizeHalls = (rawList: unknown[], forcedCollegeId?: string) =>
        rawList
          .filter((h) => h && typeof h === 'object' && String((h as Record<string, unknown>).hall_id || '').trim())
          .map((h) => {
            const r = h as Record<string, unknown>;
            return {
              hall_id: String(r.hall_id).trim(),
              college_id: forcedCollegeId || String(r.college_id || '').trim(),
              hall_name: String(r.hall_name || 'Hall').trim(),
              building: String(r.building || 'Main Block').trim(),
              capacity: Math.max(1, Math.round(Number(r.capacity) || 40)),
              invigilators_count: Math.max(0, Math.round(Number(r.invigilators_count) || 2)),
              notes: String(r.notes || '').trim(),
            };
          })
          .filter((h) => h.college_id);

      const sanitizeEntries = (rawList: unknown[], forcedCollegeId?: string) =>
        rawList
          .filter((e) => e && typeof e === 'object' && String((e as Record<string, unknown>).entry_id || '').trim())
          .map((e) => {
            const r = e as Record<string, unknown>;
            return {
              entry_id: String(r.entry_id).trim(),
              exam_id: String(r.exam_id || '').trim(),
              college_id: forcedCollegeId || String(r.college_id || '').trim(),
              date: String(r.date || '').trim(),
              shift_id: String(r.shift_id || 'SHIFT_MORNING').trim(),
              start_time: String(r.start_time || '09:00').trim(),
              end_time: String(r.end_time || '12:00').trim(),
              reporting_time: String(r.reporting_time || '08:30').trim(),
              year_level: (Number(r.year_level) === 2 ? 2 : 1) as 1 | 2,
              class_id: String(r.class_id || '').trim(),
              subject_id: String(r.subject_id || '').trim(),
              hall_ids: Array.isArray(r.hall_ids)
                ? Array.from(new Set(r.hall_ids.map((hid) => String(hid || '').trim()).filter(Boolean)))
                : [],
              expected_students: Math.max(0, Math.round(Number(r.expected_students) || 0)),
              instructions: String(r.instructions || '').trim(),
            };
          })
          .filter((e) => e.exam_id && e.college_id && e.date && e.class_id && e.subject_id);

      let nextHalls = current.halls;
      let nextEntries = current.entries;

      if (targetCollegeId) {
        if (Array.isArray(payload.halls)) {
          const otherHalls = current.halls.filter((h) => String(h.college_id) !== targetCollegeId);
          nextHalls = [...otherHalls, ...sanitizeHalls(payload.halls, targetCollegeId)];
        }
        if (Array.isArray(payload.entries)) {
          const otherEntries = current.entries.filter((e) => String(e.college_id) !== targetCollegeId);
          nextEntries = [...otherEntries, ...sanitizeEntries(payload.entries, targetCollegeId)];
        }
      } else {
        if (Array.isArray(payload.halls)) nextHalls = sanitizeHalls(payload.halls);
        if (Array.isArray(payload.entries)) nextEntries = sanitizeEntries(payload.entries);
      }

      const saved: StoredDatesheetConfig = {
        shifts: nextShifts,
        halls: nextHalls,
        entries: nextEntries,
        updated_at: now,
        updated_by: auth.sanitized.user_id,
      };
      writeExamDatesheetConfig(db, saved, auth.sanitized.user_id, now);
      writeAudit(
        db,
        auth.sanitized,
        'DATESHEET_UPDATED',
        'Settings',
        EXAM_DATESHEET_CONFIG_KEY,
        targetCollegeId
          ? `Updated exam datesheet & hall allocations for college ${targetCollegeId}`
          : 'Updated district exam datesheet & shifts configuration',
        ipHash,
        targetCollegeId ? { college_id: targetCollegeId } : undefined
      );

      if (targetCollegeId) {
        return {
          ...saved,
          halls: saved.halls.filter((h) => String(h.college_id) === targetCollegeId),
          entries: saved.entries.filter((e) => String(e.college_id) === targetCollegeId),
        };
      }
      return saved;
    }

    case 'teacher.portal.setHiddenStudents': {
      const auth = requireSession(db, token, ['TEACHER']);
      const teacherRow = db
        .prepare('SELECT teacher_id, college_id FROM Teachers WHERE user_id = ?')
        .get(auth.sanitized.user_id) as { teacher_id: string; college_id: string } | undefined;
      if (!teacherRow) throw new Error('FORBIDDEN: Teacher profile not found.');
      const assignmentId = String(payload.assignment_id || '').trim();
      if (!assignmentId) throw new Error('VALIDATION: assignment_id is required.');
      const asn = db
        .prepare('SELECT assignment_id, teacher_id, college_id FROM Teacher_Assignments WHERE assignment_id = ?')
        .get(assignmentId) as { assignment_id: string; teacher_id: string; college_id: string } | undefined;
      if (!asn) throw new Error('NOT_FOUND: Teacher assignment not found.');
      if (String(asn.teacher_id) !== String(teacherRow.teacher_id) || String(asn.college_id) !== String(teacherRow.college_id)) {
        throw new Error('FORBIDDEN: You can only update your own assigned subject list.');
      }
      const hiddenIds = Array.isArray(payload.hidden_student_ids)
        ? Array.from(new Set(payload.hidden_student_ids.map((id) => String(id).trim()).filter(Boolean)))
        : [];
      const now = new Date().toISOString();
      const map = readRosterExclusionsMap(db);
      if (hiddenIds.length === 0) {
        delete map[assignmentId];
      } else {
        map[assignmentId] = {
          hidden_student_ids: hiddenIds,
          updated_at: now,
          updated_by: auth.sanitized.user_id,
        };
      }
      writeRosterExclusionsMap(db, map, auth.sanitized.user_id, now);
      writeAudit(
        db,
        auth.sanitized,
        'TEACHER_HIDDEN_STUDENTS_UPDATED',
        'Teacher_Assignments',
        assignmentId,
        `Teacher updated hidden students list (${hiddenIds.length}) for assignment ${assignmentId}`,
        ipHash,
        { college_id: String(asn.college_id) }
      );
      return {
        assignment_id: assignmentId,
        hidden_student_ids: hiddenIds,
        updated_at: now,
      };
    }

    case 'academics.scheme.save': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const current = readAcademicSchemeState(db);
      if (current.is_locked) {
        throw new Error(
          'LOCKED: Academic classes & subjects setup is locked by the System Administrator. Unlock it first to make changes.'
        );
      }
      const rawGroups = payload.groups;
      if (!rawGroups || typeof rawGroups !== 'object' || Array.isArray(rawGroups)) {
        throw new Error('VALIDATION: Scheme groups must be a valid object.');
      }
      const allowedStreams = new Set([
        'FSC_PRE_MED',
        'FSC_PRE_ENG',
        'ICS',
        'FA_IT',
        'FA',
        'OTHER',
      ]);
      const cleanGroups: Record<string, unknown> = {};
      const entries = Object.entries(rawGroups as Record<string, unknown>).slice(0, 30);
      for (const [rawKey, rawVal] of entries) {
        if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) continue;
        const g = rawVal as Record<string, unknown>;
        const yearLevel = Number(g.year_level) === 2 ? 2 : 1;
        const streamKey = String(g.stream_key || 'OTHER').trim().toUpperCase();
        if (!allowedStreams.has(streamKey)) continue;
        const key = `Y${yearLevel}::${streamKey}`;
        if (rawKey && rawKey !== key) continue;
        const label = String(g.label || streamKey).trim().slice(0, 60);
        const classIds = Array.isArray(g.class_ids)
          ? Array.from(
              new Set(
                g.class_ids
                  .map((id) => String(id || '').trim())
                  .filter(Boolean)
                  .slice(0, 300)
              )
            )
          : [];
        const subjectIds = Array.isArray(g.subject_ids)
          ? Array.from(
              new Set(
                g.subject_ids
                  .map((id) => String(id || '').trim())
                  .filter(Boolean)
                  .slice(0, 300)
              )
            )
          : [];
        cleanGroups[key] = {
          key,
          year_level: yearLevel,
          stream_key: streamKey,
          label,
          class_ids: classIds,
          subject_ids: subjectIds,
        };
      }
      const now = new Date().toISOString();
      const next = {
        ...current,
        version: 1,
        groups: cleanGroups,
        updated_at: now,
        updated_by: auth.sanitized.user_id,
        updated_by_name: auth.sanitized.full_name || auth.sanitized.username,
      };
      writeAcademicSchemeState(db, next, auth.sanitized.user_id, now);
      writeAudit(
        db,
        {
          user_id: auth.sanitized.user_id,
          role: auth.sanitized.role,
          college_id: auth.sanitized.college_id,
        },
        'ACADEMIC_SCHEME_UPDATED',
        'Settings',
        ACADEMIC_SCHEME_KEY,
        `Updated Part-I/Part-II classes & subjects scheme (${Object.keys(cleanGroups).length} groups)`,
        ipHash
      );
      return next;
    }

    case 'academics.scheme.setLock': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN']);
      const isLocked = Boolean(payload.is_locked);
      const current = readAcademicSchemeState(db);
      const now = new Date().toISOString();
      const next = {
        ...current,
        version: 1,
        is_locked: isLocked,
        locked_at: isLocked ? now : null,
        locked_by: isLocked ? auth.sanitized.user_id : null,
        locked_by_name: isLocked ? auth.sanitized.full_name || auth.sanitized.username : null,
        updated_at: now,
        updated_by: auth.sanitized.user_id,
        updated_by_name: auth.sanitized.full_name || auth.sanitized.username,
      };
      writeAcademicSchemeState(db, next, auth.sanitized.user_id, now);
      writeAudit(
        db,
        {
          user_id: auth.sanitized.user_id,
          role: auth.sanitized.role,
          college_id: auth.sanitized.college_id,
        },
        isLocked ? 'ACADEMIC_SCHEME_LOCKED' : 'ACADEMIC_SCHEME_UNLOCKED',
        'Settings',
        ACADEMIC_SCHEME_KEY,
        isLocked
          ? 'Locked classes & subjects setup across Controller Portal (existing data preserved)'
          : 'Unlocked classes & subjects setup for edits',
        ipHash
      );
      return next;
    }

    case 'backups.list': {
      requireSession(db, token, ['SYSTEM_ADMIN']);
      return listBackupsWithManifest(db, resolveDbPath());
    }

    case 'backups.run': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN']);
      const notes = String(payload.notes || 'Manual system snapshot triggered by System Administrator').trim();
      return createDatabaseBackup(
        db,
        resolveDbPath(),
        {
          backupType: 'MANUAL',
          triggerUserId: auth.sanitized.user_id,
          actor: auth.sanitized,
          notes,
          ipHash,
        },
        { writeAudit, writeNotification, getSettingValue }
      );
    }

    case 'backups.runDaily': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN']);
      const force = payload.force === true;
      const result = runAutomatedDailyBackupIfDue(
        db,
        resolveDbPath(),
        { writeAudit, writeNotification, getSettingValue },
        force
      );
      if (result.ran && result.backup) {
        writeAudit(
          db,
          { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
          'DAILY_BACKUP_TRIGGERED',
          'Backup_Logs',
          result.backup.backup_id,
          `Triggered daily automated backup cycle (${result.backup.drive_file_name})`,
          ipHash
        );
      }
      return result;
    }

    case 'backups.restore': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN']);
      return restoreDatabaseBackup(
        db,
        resolveDbPath(),
        auth.sanitized,
        sha256Hex(token || ''),
        payload,
        ipHash,
        { writeAudit, writeNotification, getSettingValue }
      );
    }

    case 'governance.securityStatus': {
      requireSession(db, token, ['SYSTEM_ADMIN']);
      return getSecurityStatus(db, { getSettingValue });
    }

    case 'notifications.list': {
      const auth = requireSession(db, token);
      return getNotificationsFeedForUser(
        db,
        auth.sanitized,
        {
          category: payload.category ? String(payload.category) : '',
          unread_only: payload.unread_only === true || String(payload.unread_only) === 'true',
          limit: payload.limit ? Number(payload.limit) : 100,
        },
        { writeNotification, getSettingValue }
      );
    }

    case 'notifications.markRead': {
      const auth = requireSession(db, token);
      return markNotificationAsRead(db, auth.sanitized, String(payload.notification_id || ''));
    }

    case 'notifications.markAllRead': {
      const auth = requireSession(db, token);
      return markAllNotificationsAsRead(db, auth.sanitized);
    }

    case 'notifications.checkDeadlines': {
      requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      return sweepApproachingDeadlines(db, { writeNotification, getSettingValue });
    }

    case 'notifications.sendReminder': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
      return sendTargetedReminders(
        db,
        auth.sanitized,
        {
          target_scope: String(payload.target_scope || '') as
            | 'TEACHER'
            | 'ALL_PENDING_TEACHERS'
            | 'COLLEGE'
            | 'ALL_PENDING_COLLEGES',
          exam_id: payload.exam_id ? String(payload.exam_id) : undefined,
          target_user_id: payload.target_user_id ? String(payload.target_user_id) : undefined,
          target_college_id: payload.target_college_id ? String(payload.target_college_id) : undefined,
          subject_label: payload.subject_label ? String(payload.subject_label) : undefined,
          custom_message: payload.custom_message ? String(payload.custom_message) : undefined,
        },
        ipHash,
        { writeAudit, writeNotification, getSettingValue }
      );
    }

    case 'audit.list': {
      requireSession(db, token, ['SYSTEM_ADMIN']);
      const actionFilter = String(payload.action || '').trim();
      const roleFilter = String(payload.actor_role || '').trim();
      const entityFilter = String(payload.entity_type || '').trim();
      const dateFrom = String(payload.date_from || '').trim();
      const dateTo = String(payload.date_to || '').trim();
      const searchFilter = String(payload.search || '').trim().toLowerCase();
      const limit = Math.min(500, Math.max(10, Number(payload.limit || 150)));

      const conditions: string[] = [];
      const params: Array<string | number> = [];

      if (actionFilter) {
        conditions.push('action = ?');
        params.push(actionFilter);
      }
      if (roleFilter) {
        conditions.push('actor_role = ?');
        params.push(roleFilter);
      }
      if (entityFilter) {
        conditions.push('entity_type = ?');
        params.push(entityFilter);
      }
      if (dateFrom) {
        conditions.push('substr(timestamp, 1, 10) >= ?');
        params.push(dateFrom);
      }
      if (dateTo) {
        conditions.push('substr(timestamp, 1, 10) <= ?');
        params.push(dateTo);
      }
      if (searchFilter) {
        conditions.push(
          '(lower(summary) LIKE ? OR lower(entity_type) LIKE ? OR lower(entity_id) LIKE ? OR lower(actor_user_id) LIKE ? OR lower(action) LIKE ?)'
        );
        const like = `%${searchFilter}%`;
        params.push(like, like, like, like, like);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      return db
        .prepare(`SELECT * FROM Audit_Logs ${whereClause} ORDER BY timestamp DESC LIMIT ?`)
        .all(...params, limit);
    }

    // ==================== STAGE 4: COLLEGE CONTROLLER ====================
    case 'controller.branding.get': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      return readCollegeBranding(db, collegeId);
    }

    case 'controller.branding.save': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      const now = new Date().toISOString();
      if (payload.logo_data_url !== undefined) {
        const cleanLogo = validateBrandingDataUrl(payload.logo_data_url, 'College logo');
        upsertSettingValue(
          db,
          `college_branding_logo_${collegeId}`,
          cleanLogo,
          `Official college logo for DMC header (${collegeId})`,
          String(auth.sanitized.user_id),
          now
        );
      }
      if (payload.controller_signature_data_url !== undefined) {
        const cleanCtrl = validateBrandingDataUrl(
          payload.controller_signature_data_url,
          'Controller signature'
        );
        upsertSettingValue(
          db,
          `college_branding_ctrl_sig_${collegeId}`,
          cleanCtrl,
          `Electronic Controller of Examinations signature (${collegeId})`,
          String(auth.sanitized.user_id),
          now
        );
      }
      if (payload.principal_signature_data_url !== undefined) {
        const cleanPrin = validateBrandingDataUrl(
          payload.principal_signature_data_url,
          'Principal signature'
        );
        upsertSettingValue(
          db,
          `college_branding_prin_sig_${collegeId}`,
          cleanPrin,
          `Electronic Principal signature (${collegeId})`,
          String(auth.sanitized.user_id),
          now
        );
      }
      writeAudit(
        db,
        auth.sanitized,
        'COLLEGE_BRANDING_UPDATED',
        'Colleges',
        collegeId,
        'Updated official college DMC logo and/or electronic signatures',
        ipHash,
        { college_id: collegeId }
      );
      return readCollegeBranding(db, collegeId);
    }

    case 'controller.resultAccessCode.get': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      return readCollegeResultAccessCode(db, collegeId);
    }

    case 'controller.resultAccessCode.save': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      const cleanCode = validateResultAccessCode(payload.access_code);
      const now = new Date().toISOString();
      upsertSettingValue(
        db,
        `college_result_access_code_${collegeId}`,
        cleanCode,
        `Mandatory college access code for online student result/DMC viewing (${collegeId})`,
        String(auth.sanitized.user_id),
        now
      );
      writeAudit(
        db,
        auth.sanitized,
        'COLLEGE_RESULT_ACCESS_CODE_UPDATED',
        'Colleges',
        collegeId,
        'Updated mandatory college access code for public result and DMC protection',
        ipHash,
        { college_id: collegeId }
      );
      return readCollegeResultAccessCode(db, collegeId);
    }

    case 'controller.whatsapp.get': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      return readCollegeWhatsappNumber(db, collegeId);
    }

    case 'controller.whatsapp.save': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      const cleanNumber = validateMobileNumberInput(payload.whatsapp_number, true);
      const now = new Date().toISOString();
      upsertSettingValue(
        db,
        `college_whatsapp_number_${collegeId}`,
        cleanNumber,
        `Intended college controller personal WhatsApp sender number for manual result sharing (${collegeId})`,
        String(auth.sanitized.user_id),
        now
      );
      writeAudit(
        db,
        auth.sanitized,
        'COLLEGE_WHATSAPP_NUMBER_UPDATED',
        'Colleges',
        collegeId,
        cleanNumber
          ? 'Updated college personal WhatsApp number for manual result sharing'
          : 'Cleared college personal WhatsApp number',
        ipHash,
        { college_id: collegeId }
      );
      return readCollegeWhatsappNumber(db, collegeId);
    }

    case 'controller.dispatch.get': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      const examId = String(payload.exam_id || '').trim();
      return readDispatchStateForCollegeExam(db, collegeId, examId);
    }

    case 'controller.dispatch.savePhones': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      const items = Array.isArray(payload.entries)
        ? (payload.entries as Array<{ student_id?: unknown; mobile_number?: unknown }>)
        : [];
      if (items.length === 0) {
        throw new Error('VALIDATION: Provide at least one student mobile number entry.');
      }
      if (items.length > 2000) {
        throw new Error('VALIDATION: Maximum 2000 contact entries per batch.');
      }

      const validStudents = new Set(
        (
          db
            .prepare('SELECT student_id FROM Students WHERE college_id = ?')
            .all(collegeId) as Array<{ student_id: string }>
        ).map((r) => String(r.student_id))
      );

      const now = new Date().toISOString();
      const upsertStmt = db.prepare(`
        INSERT INTO Student_Contacts (contact_id, college_id, student_id, mobile_number, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(college_id, student_id) DO UPDATE SET
          mobile_number = excluded.mobile_number,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `);
      const deleteStmt = db.prepare(
        'DELETE FROM Student_Contacts WHERE college_id = ? AND student_id = ?'
      );

      let savedCount = 0;
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const item of items) {
          const sid = String(item.student_id || '').trim();
          if (!sid || !validStudents.has(sid)) continue;
          const rawPhone = String(item.mobile_number || '').trim().slice(0, 24);
          if (!rawPhone) {
            deleteStmt.run(collegeId, sid);
            savedCount += 1;
            continue;
          }
          upsertStmt.run(
            `CNT-${crypto.randomUUID().slice(0, 12)}`,
            collegeId,
            sid,
            rawPhone,
            String(auth.sanitized.user_id),
            now
          );
          savedCount += 1;
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      return { saved_count: savedCount, updated_at: now };
    }

    case 'controller.dispatch.updateStatus': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      const examId = String(payload.exam_id || '').trim();
      const studentId = String(payload.student_id || '').trim();
      const channel = String(payload.channel || 'WA').trim().toUpperCase() === 'SMS' ? 'SMS' : 'WA';
      const nextStatus = normalizeDispatchStatusValue(payload.status);
      if (!examId || !studentId) {
        throw new Error('VALIDATION: exam_id and student_id are required.');
      }

      const belongs = db
        .prepare('SELECT student_id FROM Students WHERE college_id = ? AND student_id = ?')
        .get(collegeId, studentId) as { student_id?: string } | undefined;
      if (!belongs) {
        throw new Error('FORBIDDEN: Student record does not belong to this college.');
      }

      const existing = db
        .prepare(
          'SELECT * FROM Result_Dispatch_Logs WHERE college_id = ? AND exam_id = ? AND student_id = ?'
        )
        .get(collegeId, examId, studentId) as Record<string, unknown> | undefined;

      const now = new Date().toISOString();
      let waStatus = existing?.wa_status ? String(existing.wa_status) : 'NOT_OPENED';
      let smsStatus = existing?.sms_status ? String(existing.sms_status) : 'NOT_OPENED';
      let waOpenedAt = existing?.wa_opened_at ? String(existing.wa_opened_at) : null;
      let waConfirmedAt = existing?.wa_confirmed_at ? String(existing.wa_confirmed_at) : null;
      let smsOpenedAt = existing?.sms_opened_at ? String(existing.sms_opened_at) : null;
      let smsConfirmedAt = existing?.sms_confirmed_at ? String(existing.sms_confirmed_at) : null;

      if (channel === 'WA') {
        waStatus = nextStatus;
        if (nextStatus === 'NOT_OPENED') {
          waOpenedAt = null;
          waConfirmedAt = null;
        } else if (nextStatus === 'CHAT_OPENED') {
          waOpenedAt = waOpenedAt || now;
          waConfirmedAt = null;
        } else {
          waOpenedAt = waOpenedAt || now;
          waConfirmedAt = now;
        }
      } else {
        smsStatus = nextStatus;
        if (nextStatus === 'NOT_OPENED') {
          smsOpenedAt = null;
          smsConfirmedAt = null;
        } else if (nextStatus === 'CHAT_OPENED') {
          smsOpenedAt = smsOpenedAt || now;
          smsConfirmedAt = null;
        } else {
          smsOpenedAt = smsOpenedAt || now;
          smsConfirmedAt = now;
        }
      }

      db.prepare(`
        INSERT INTO Result_Dispatch_Logs (
          dispatch_id, college_id, exam_id, student_id,
          wa_status, sms_status, wa_opened_at, wa_confirmed_at, sms_opened_at, sms_confirmed_at,
          updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(college_id, exam_id, student_id) DO UPDATE SET
          wa_status = excluded.wa_status,
          sms_status = excluded.sms_status,
          wa_opened_at = excluded.wa_opened_at,
          wa_confirmed_at = excluded.wa_confirmed_at,
          sms_opened_at = excluded.sms_opened_at,
          sms_confirmed_at = excluded.sms_confirmed_at,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(
        existing?.dispatch_id ? String(existing.dispatch_id) : `DSP-${crypto.randomUUID().slice(0, 12)}`,
        collegeId,
        examId,
        studentId,
        waStatus,
        smsStatus,
        waOpenedAt,
        waConfirmedAt,
        smsOpenedAt,
        smsConfirmedAt,
        String(auth.sanitized.user_id),
        now
      );

      return {
        student_id: studentId,
        wa_status: waStatus,
        sms_status: smsStatus,
        wa_opened_at: waOpenedAt,
        wa_confirmed_at: waConfirmedAt,
        sms_opened_at: smsOpenedAt,
        sms_confirmed_at: smsConfirmedAt,
        updated_at: now,
      };
    }

    case 'controller.profile': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      const college = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as
        | Record<string, unknown>
        | undefined;
      if (!college) {
        throw new Error('NOT_FOUND: Assigned college record not found.');
      }

      const activeSession = getSettingValue(db, 'active_academic_session', '2026-2027');
      const countRow = (sql: string, ...args: Array<string | number>) =>
        Number((db.prepare(sql).get(...args) as { cnt: number } | undefined)?.cnt || 0);

      // Find controller user for this college (prefer current user if COLLEGE_CONTROLLER)
      const controllerRow =
        auth.sanitized.role === 'COLLEGE_CONTROLLER'
          ? auth.sanitized
          : sanitizeUser(
              db,
              (db
                .prepare("SELECT * FROM Users WHERE role = 'COLLEGE_CONTROLLER' AND college_id = ? ORDER BY is_active DESC LIMIT 1")
                .get(collegeId) as Record<string, unknown> | undefined) || auth.user
            );

      return {
        college: {
          ...college,
          is_active: Number(college.is_active) === 1,
          district: 'Sargodha',
        },
        controller: {
          user_id: controllerRow.user_id,
          username: controllerRow.username,
          full_name: controllerRow.full_name,
          email: controllerRow.email,
          phone: controllerRow.phone,
          last_login_at: controllerRow.last_login_at,
        },
        stats: {
          active_teachers: countRow('SELECT COUNT(*) AS cnt FROM Teachers WHERE college_id = ? AND is_active = 1', collegeId),
          total_teachers: countRow('SELECT COUNT(*) AS cnt FROM Teachers WHERE college_id = ?', collegeId),
          active_assignments: countRow(
            'SELECT COUNT(*) AS cnt FROM Teacher_Assignments WHERE college_id = ? AND is_active = 1',
            collegeId
          ),
          active_students: countRow('SELECT COUNT(*) AS cnt FROM Students WHERE college_id = ? AND is_active = 1', collegeId),
          active_examinations: countRow("SELECT COUNT(*) AS cnt FROM Examinations WHERE status = 'ACTIVE'"),
          pending_teacher_reviews: countRow(
            "SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE college_id = ? AND status = 'SUBMITTED'",
            collegeId
          ),
        },
        active_academic_session: activeSession,
      };
    }

    case 'controller.teachers.list': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const teachers = db
        .prepare(`
          SELECT
            t.teacher_id, t.user_id, t.college_id, t.employee_code, t.designation,
            t.department, t.phone AS teacher_phone, t.qualification, t.is_active AS teacher_active,
            t.created_at, t.updated_at,
            u.username, u.full_name, u.email, u.phone AS user_phone, u.is_active AS user_active,
            u.must_change_password, u.failed_attempts, u.locked_until, u.last_login_at
          FROM Teachers t
          INNER JOIN Users u ON u.user_id = t.user_id
          WHERE t.college_id = ?
          ORDER BY u.full_name ASC
        `)
        .all(collegeId) as Array<Record<string, unknown>>;

      const assignments = db
        .prepare(`
          SELECT
            ta.assignment_id, ta.teacher_id, ta.subject_id, ta.class_id,
            ta.academic_session, ta.section_name, ta.is_active,
            sub.subject_code, sub.subject_name,
            cls.class_name, cls.year_level
          FROM Teacher_Assignments ta
          LEFT JOIN Subjects sub ON sub.subject_id = ta.subject_id
          LEFT JOIN Classes cls ON cls.class_id = ta.class_id
          WHERE ta.college_id = ?
          ORDER BY cls.year_level ASC, sub.subject_name ASC
        `)
        .all(collegeId) as Array<Record<string, unknown>>;

      const subCounts = db
        .prepare(`
          SELECT
            teacher_id,
            COUNT(*) AS total_subs,
            SUM(CASE WHEN status IN ('SUBMITTED', 'APPROVED') THEN 1 ELSE 0 END) AS submitted_cnt
          FROM Teacher_Submissions
          WHERE college_id = ?
          GROUP BY teacher_id
        `)
        .all(collegeId) as Array<{ teacher_id: string; total_subs: number; submitted_cnt: number }>;
      const subCountMap = new Map(subCounts.map((r) => [r.teacher_id, r]));

      return teachers.map((t) => {
        const tid = String(t.teacher_id);
        const teacherAssigns = assignments
          .filter((a) => String(a.teacher_id) === tid)
          .map((a) => ({
            assignment_id: String(a.assignment_id),
            subject_id: String(a.subject_id),
            subject_code: String(a.subject_code || ''),
            subject_name: String(a.subject_name || a.subject_id),
            class_id: String(a.class_id),
            class_name: String(a.class_name || a.class_id),
            year_level: (Number(a.year_level) === 2 ? 2 : 1) as 1 | 2,
            academic_session: String(a.academic_session || ''),
            section_name: String(a.section_name || ''),
            is_active: Number(a.is_active) === 1,
          }));
        const counts = subCountMap.get(tid);
        return {
          teacher_id: tid,
          user_id: String(t.user_id),
          college_id: String(t.college_id),
          username: String(t.username),
          full_name: String(t.full_name),
          email: String(t.email || ''),
          phone: String(t.user_phone || t.teacher_phone || ''),
          employee_code: String(t.employee_code || ''),
          designation: String(t.designation || 'Lecturer'),
          department: String(t.department || ''),
          qualification: String(t.qualification || ''),
          is_active: Number(t.user_active) === 1 && Number(t.teacher_active) === 1,
          must_change_password: Number(t.must_change_password) === 1,
          failed_attempts: Number(t.failed_attempts || 0),
          locked_until: t.locked_until ? String(t.locked_until) : null,
          last_login_at: t.last_login_at ? String(t.last_login_at) : null,
          created_at: String(t.created_at),
          updated_at: String(t.updated_at),
          assignments: teacherAssigns,
          recent_submissions_count: Number(counts?.total_subs || 0),
          submitted_count: Number(counts?.submitted_cnt || 0),
        };
      });
    }

    case 'controller.teachers.update': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const teacherId = String(payload.teacher_id || '').trim();
      const teacher = db.prepare('SELECT * FROM Teachers WHERE teacher_id = ?').get(teacherId) as
        | Record<string, unknown>
        | undefined;
      if (!teacher) throw new Error('NOT_FOUND: Teacher profile not found.');

      enforceCollegeScope(auth.sanitized, String(teacher.college_id));

      const userRow = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(String(teacher.user_id)) as
        | Record<string, unknown>
        | undefined;
      if (!userRow) throw new Error('NOT_FOUND: Linked teacher user account not found.');

      const fullName = String(payload.full_name ?? userRow.full_name).trim();
      if (fullName.length < 2) throw new Error('VALIDATION: Full name is required.');
      const email = String(payload.email ?? userRow.email ?? '').trim();
      const phone = String(payload.phone ?? userRow.phone ?? teacher.phone ?? '').trim();
      const employeeCode = String(payload.employee_code ?? teacher.employee_code ?? '').trim();
      const designation = String(payload.designation ?? teacher.designation ?? 'Lecturer').trim();
      const department = String(payload.department ?? teacher.department ?? '').trim();
      const qualification = String(payload.qualification ?? teacher.qualification ?? '').trim();
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare('UPDATE Users SET full_name = ?, email = ?, phone = ?, updated_at = ? WHERE user_id = ?').run(
          fullName,
          email,
          phone,
          now,
          String(teacher.user_id)
        );
        db.prepare(`
          UPDATE Teachers
          SET employee_code = ?, designation = ?, department = ?, phone = ?, qualification = ?, updated_at = ?
          WHERE teacher_id = ?
        `).run(employeeCode, designation, department, phone, qualification, now, teacherId);
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'TEACHER_UPDATED',
        'Teachers',
        teacherId,
        `Updated teacher profile for ${fullName} (${userRow.username})`,
        ipHash
      );

      return {
        teacher_id: teacherId,
        user_id: String(teacher.user_id),
        full_name: fullName,
        email,
        phone,
        employee_code: employeeCode,
        designation,
        department,
        qualification,
      };
    }

    case 'controller.teachers.delete': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const teacherId = String(payload.teacher_id || '').trim();
      if (!teacherId) throw new Error('VALIDATION: Teacher ID is required.');

      const teacher = db.prepare('SELECT * FROM Teachers WHERE teacher_id = ?').get(teacherId) as
        | Record<string, unknown>
        | undefined;
      if (!teacher) throw new Error('NOT_FOUND: Teacher profile not found.');

      const teacherCollegeId = String(teacher.college_id || '');
      enforceCollegeScope(auth.sanitized, teacherCollegeId);

      const userId = String(teacher.user_id || '');
      if (userId && userId === auth.sanitized.user_id) {
        throw new Error('FORBIDDEN: You cannot delete your own account.');
      }

      const userRow = userId
        ? (db.prepare('SELECT * FROM Users WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined)
        : undefined;
      if (userRow) {
        if (String(userRow.role || '') !== 'TEACHER') {
          throw new Error('FORBIDDEN: Only faculty (teacher) accounts can be deleted from this portal.');
        }
        if (String(userRow.college_id || '') !== teacherCollegeId) {
          throw new Error('CONFLICT: This user account is linked to another college and cannot be deleted here.');
        }
      }

      const otherAssign = db
        .prepare('SELECT COUNT(*) AS cnt FROM Teacher_Assignments WHERE teacher_id = ? AND college_id != ?')
        .get(teacherId, teacherCollegeId) as { cnt: number };
      if (Number(otherAssign?.cnt || 0) > 0) {
        throw new Error(
          'CONFLICT: This faculty member has assignments in another college and cannot be deleted here. Use Deactivate instead.'
        );
      }

      const otherSub = db
        .prepare('SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE teacher_id = ? AND college_id != ?')
        .get(teacherId, teacherCollegeId) as { cnt: number };
      if (Number(otherSub?.cnt || 0) > 0) {
        throw new Error(
          'CONFLICT: This faculty member has marks submissions in another college and cannot be deleted. Use Deactivate instead.'
        );
      }

      const subCount = db
        .prepare('SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE teacher_id = ?')
        .get(teacherId) as { cnt: number };
      if (Number(subCount?.cnt || 0) > 0) {
        throw new Error(
          `CONFLICT: This faculty member has ${Number(subCount.cnt)} marks submission(s) on record. Deletion is blocked to protect submitted results and DMCs — use Deactivate instead.`
        );
      }

      const otherRes = db
        .prepare(
          'SELECT COUNT(*) AS cnt FROM Result_Entries WHERE (teacher_id = ? OR entered_by = ?) AND college_id != ?'
        )
        .get(teacherId, userId, teacherCollegeId) as { cnt: number };
      if (Number(otherRes?.cnt || 0) > 0) {
        throw new Error(
          'CONFLICT: This faculty member has result entries in another college and cannot be deleted. Use Deactivate instead.'
        );
      }

      const resCount = db
        .prepare('SELECT COUNT(*) AS cnt FROM Result_Entries WHERE teacher_id = ? OR entered_by = ?')
        .get(teacherId, userId) as { cnt: number };
      if (Number(resCount?.cnt || 0) > 0) {
        throw new Error(
          `CONFLICT: This faculty member has ${Number(resCount.cnt)} saved student mark(s) on record. Deletion is blocked to protect results — use Deactivate instead.`
        );
      }

      if (userId) {
        const formCount = db
          .prepare('SELECT COUNT(*) AS cnt FROM Form_Submissions WHERE submitted_by_user_id = ?')
          .get(userId) as { cnt: number };
        if (Number(formCount?.cnt || 0) > 0) {
          throw new Error(
            `CONFLICT: This faculty member has ${Number(formCount.cnt)} submitted form record(s). Use Deactivate instead to keep reporting history intact.`
          );
        }
      }

      const deletedName = userRow ? String(userRow.full_name || userRow.username || teacherId) : teacherId;
      const deletedUsername = userRow ? String(userRow.username || '') : '';
      let removedAssignments = 0;

      db.exec('BEGIN IMMEDIATE;');
      try {
        const assignRes = db
          .prepare('DELETE FROM Teacher_Assignments WHERE teacher_id = ? AND college_id = ?')
          .run(teacherId, teacherCollegeId);
        removedAssignments = Number(assignRes.changes || 0);
        if (userId) {
          db.prepare('DELETE FROM Sessions WHERE user_id = ?').run(userId);
        }
        db.prepare('DELETE FROM Teachers WHERE teacher_id = ? AND college_id = ?').run(teacherId, teacherCollegeId);
        if (userRow && String(userRow.role || '') === 'TEACHER' && String(userRow.college_id || '') === teacherCollegeId) {
          db.prepare('DELETE FROM Users WHERE user_id = ? AND role = ? AND college_id = ?').run(
            userId,
            'TEACHER',
            teacherCollegeId
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'TEACHER_DELETED',
        'Teachers',
        teacherId,
        `Deleted faculty member ${deletedName}${deletedUsername ? ` (${deletedUsername})` : ''} and removed ${removedAssignments} unused assignment(s).`,
        ipHash
      );

      return {
        teacher_id: teacherId,
        user_id: userId,
        full_name: deletedName,
        removed_assignments: removedAssignments,
      };
    }

    case 'controller.teachers.activity': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const teacherId = String(payload.teacher_id || '').trim();
      const teacherRow = db.prepare('SELECT * FROM Teachers WHERE teacher_id = ?').get(teacherId) as
        | Record<string, unknown>
        | undefined;
      if (!teacherRow) throw new Error('NOT_FOUND: Teacher not found.');
      enforceCollegeScope(auth.sanitized, String(teacherRow.college_id));

      const userRow = db.prepare('SELECT * FROM Users WHERE user_id = ?').get(String(teacherRow.user_id)) as
        | Record<string, unknown>
        | undefined;
      if (!userRow) throw new Error('NOT_FOUND: Teacher user account not found.');

      const auditLogs = db
        .prepare(
          `SELECT * FROM Audit_Logs
           WHERE actor_user_id = ? OR (entity_type IN ('Teachers', 'Users', 'Teacher_Assignments', 'Teacher_Submissions') AND entity_id IN (?, ?))
           ORDER BY timestamp DESC LIMIT 25`
        )
        .all(String(teacherRow.user_id), teacherId, String(teacherRow.user_id));

      const submissions = db
        .prepare(`
          SELECT
            ts.submission_id, ts.exam_id, ts.status, ts.pass_percentage, ts.submitted_at, ts.updated_at,
            ex.exam_title, cls.class_name, sub.subject_name
          FROM Teacher_Submissions ts
          LEFT JOIN Examinations ex ON ex.exam_id = ts.exam_id
          LEFT JOIN Classes cls ON cls.class_id = ts.class_id
          LEFT JOIN Subjects sub ON sub.subject_id = ts.subject_id
          WHERE ts.teacher_id = ? AND ts.college_id = ?
          ORDER BY ts.updated_at DESC LIMIT 25
        `)
        .all(teacherId, String(teacherRow.college_id)) as Array<Record<string, unknown>>;

      const assignments = db
        .prepare(`
          SELECT
            ta.assignment_id, ta.subject_id, ta.class_id, ta.academic_session, ta.section_name, ta.is_active,
            sub.subject_code, sub.subject_name, cls.class_name, cls.year_level
          FROM Teacher_Assignments ta
          LEFT JOIN Subjects sub ON sub.subject_id = ta.subject_id
          LEFT JOIN Classes cls ON cls.class_id = ta.class_id
          WHERE ta.teacher_id = ?
        `)
        .all(teacherId) as Array<Record<string, unknown>>;

      return {
        teacher: {
          teacher_id: teacherId,
          user_id: String(userRow.user_id),
          college_id: String(teacherRow.college_id),
          username: String(userRow.username),
          full_name: String(userRow.full_name),
          email: String(userRow.email || ''),
          phone: String(userRow.phone || teacherRow.phone || ''),
          employee_code: String(teacherRow.employee_code || ''),
          designation: String(teacherRow.designation || 'Lecturer'),
          department: String(teacherRow.department || ''),
          qualification: String(teacherRow.qualification || ''),
          is_active: Number(userRow.is_active) === 1 && Number(teacherRow.is_active) === 1,
          must_change_password: Number(userRow.must_change_password) === 1,
          failed_attempts: Number(userRow.failed_attempts || 0),
          locked_until: userRow.locked_until ? String(userRow.locked_until) : null,
          last_login_at: userRow.last_login_at ? String(userRow.last_login_at) : null,
          created_at: String(teacherRow.created_at),
          updated_at: String(teacherRow.updated_at),
          assignments: assignments.map((a) => ({
            assignment_id: String(a.assignment_id),
            subject_id: String(a.subject_id),
            subject_code: String(a.subject_code || ''),
            subject_name: String(a.subject_name || a.subject_id),
            class_id: String(a.class_id),
            class_name: String(a.class_name || a.class_id),
            year_level: (Number(a.year_level) === 2 ? 2 : 1) as 1 | 2,
            academic_session: String(a.academic_session || ''),
            section_name: String(a.section_name || ''),
            is_active: Number(a.is_active) === 1,
          })),
          recent_submissions_count: submissions.length,
          submitted_count: submissions.filter((s) => s.status === 'SUBMITTED' || s.status === 'APPROVED').length,
        },
        audit_logs: auditLogs,
        submissions: submissions.map((s) => ({
          submission_id: String(s.submission_id),
          exam_id: String(s.exam_id),
          exam_title: String(s.exam_title || s.exam_id),
          class_name: String(s.class_name || ''),
          subject_name: String(s.subject_name || ''),
          status: String(s.status),
          pass_percentage: Number(s.pass_percentage || 0),
          submitted_at: s.submitted_at ? String(s.submitted_at) : null,
          updated_at: String(s.updated_at),
        })),
      };
    }

    case 'controller.assignments.list': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const rows = db
        .prepare(`
          SELECT
            ta.*,
            u.full_name AS teacher_name, u.username AS teacher_username,
            sub.subject_code, sub.subject_name,
            cls.class_code, cls.class_name, cls.year_level
          FROM Teacher_Assignments ta
          INNER JOIN Teachers t ON t.teacher_id = ta.teacher_id
          INNER JOIN Users u ON u.user_id = t.user_id
          LEFT JOIN Subjects sub ON sub.subject_id = ta.subject_id
          LEFT JOIN Classes cls ON cls.class_id = ta.class_id
          WHERE ta.college_id = ?
          ORDER BY ta.is_active DESC, u.full_name ASC, cls.year_level ASC, sub.subject_name ASC
        `)
        .all(collegeId) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        assignment_id: String(r.assignment_id),
        college_id: String(r.college_id),
        teacher_id: String(r.teacher_id),
        teacher_name: String(r.teacher_name || r.teacher_id),
        teacher_username: String(r.teacher_username || ''),
        subject_id: String(r.subject_id),
        subject_code: String(r.subject_code || ''),
        subject_name: String(r.subject_name || r.subject_id),
        class_id: String(r.class_id),
        class_code: String(r.class_code || ''),
        class_name: String(r.class_name || r.class_id),
        year_level: (Number(r.year_level) === 2 ? 2 : 1) as 1 | 2,
        academic_session: String(r.academic_session),
        section_name: String(r.section_name || ''),
        assigned_by: String(r.assigned_by || ''),
        is_active: Number(r.is_active) === 1,
        created_at: String(r.created_at),
      }));
    }

    case 'controller.assignments.create': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const teacherId = String(payload.teacher_id || '').trim();
      const classId = String(payload.class_id || '').trim();
      const subjectId = String(payload.subject_id || '').trim();
      const academicSession = String(
        payload.academic_session || getSettingValue(db, 'active_academic_session', '2026-2027')
      ).trim();
      const sectionName = String(payload.section_name || '').trim();
      const isActive = payload.is_active === false ? false : true;

      if (!teacherId || !classId || !subjectId || !academicSession) {
        throw new Error('VALIDATION: Teacher, class, subject, and academic session are required.');
      }

      const teacher = db.prepare('SELECT * FROM Teachers WHERE teacher_id = ?').get(teacherId) as
        | Record<string, unknown>
        | undefined;
      if (!teacher) throw new Error('NOT_FOUND: Selected teacher not found.');
      if (String(teacher.college_id) !== collegeId) {
        throw new Error('FORBIDDEN: Cannot assign subjects to a teacher from another college.');
      }
      if (Number(teacher.is_active) !== 1) {
        throw new Error('VALIDATION: Cannot assign subjects to an inactive teacher account.');
      }

      const cls = db.prepare('SELECT class_id, class_name FROM Classes WHERE class_id = ?').get(classId) as
        | { class_id: string; class_name: string }
        | undefined;
      if (!cls) throw new Error('NOT_FOUND: Selected class not found.');

      const sub = db.prepare('SELECT subject_id, subject_name FROM Subjects WHERE subject_id = ?').get(subjectId) as
        | { subject_id: string; subject_name: string }
        | undefined;
      if (!sub) throw new Error('NOT_FOUND: Selected subject not found.');

      if (isActive) {
        const targetSecNorm = normalizeSectionTokenLocal(sectionName);
        const existingActive = db
          .prepare(
            `SELECT assignment_id, section_name FROM Teacher_Assignments
             WHERE college_id = ? AND teacher_id = ? AND subject_id = ? AND class_id = ? AND academic_session = ? AND is_active = 1`
          )
          .all(collegeId, teacherId, subjectId, classId, academicSession) as Array<{
            assignment_id: string;
            section_name: string;
          }>;
        const duplicate = existingActive.find(
          (row) => normalizeSectionTokenLocal(row.section_name) === targetSecNorm
        );
        if (duplicate) {
          const secLabel = targetSecNorm ? ` (Section ${targetSecNorm})` : ' (All Sections)';
          throw new Error(
            `VALIDATION: An active assignment for this teacher, class, subject, and session${secLabel} already exists.`
          );
        }
      }

      const assignmentId = `ASN-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO Teacher_Assignments (
          assignment_id, college_id, teacher_id, subject_id, class_id, academic_session, section_name, assigned_by, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        assignmentId,
        collegeId,
        teacherId,
        subjectId,
        classId,
        academicSession,
        sectionName,
        auth.sanitized.user_id,
        isActive ? 1 : 0,
        now
      );

      writeNotification(db, {
        recipient_user_id: String(teacher.user_id),
        college_id: collegeId,
        title: `Subject Assigned: ${sub.subject_name} (${cls.class_name})`,
        message: `College Controller assigned ${sub.subject_name} for ${cls.class_name} (${academicSession}, Status: ${isActive ? 'Active' : 'Inactive'}).`,
        category: 'SYSTEM',
        reference_id: assignmentId,
      });

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: collegeId },
        'ASSIGNMENT_CREATED',
        'Teacher_Assignments',
        assignmentId,
        `Assigned ${sub.subject_name} (${cls.class_name}) to teacher ${teacherId} for ${academicSession}`,
        ipHash
      );

      return db
        .prepare(`
          SELECT
            ta.*,
            u.full_name AS teacher_name, u.username AS teacher_username,
            sub.subject_code, sub.subject_name,
            cls.class_code, cls.class_name, cls.year_level
          FROM Teacher_Assignments ta
          INNER JOIN Teachers t ON t.teacher_id = ta.teacher_id
          INNER JOIN Users u ON u.user_id = t.user_id
          LEFT JOIN Subjects sub ON sub.subject_id = ta.subject_id
          LEFT JOIN Classes cls ON cls.class_id = ta.class_id
          WHERE ta.assignment_id = ?
        `)
        .get(assignmentId);
    }

    case 'controller.assignments.setStatus': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const assignmentId = String(payload.assignment_id || '').trim();
      const existing = db.prepare('SELECT * FROM Teacher_Assignments WHERE assignment_id = ?').get(assignmentId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Teacher assignment not found.');
      enforceCollegeScope(auth.sanitized, String(existing.college_id));

      const isActive = Boolean(payload.is_active);
      if (isActive) {
        const targetSecNorm = normalizeSectionTokenLocal(String(existing.section_name || ''));
        const existingActive = db
          .prepare(
            `SELECT assignment_id, section_name FROM Teacher_Assignments
             WHERE college_id = ? AND teacher_id = ? AND subject_id = ? AND class_id = ? AND academic_session = ? AND is_active = 1 AND assignment_id != ?`
          )
          .all(
            String(existing.college_id),
            String(existing.teacher_id),
            String(existing.subject_id),
            String(existing.class_id),
            String(existing.academic_session),
            assignmentId
          ) as Array<{ assignment_id: string; section_name: string }>;
        const duplicate = existingActive.find(
          (row) => normalizeSectionTokenLocal(row.section_name) === targetSecNorm
        );
        if (duplicate) {
          const secLabel = targetSecNorm ? ` (Section ${targetSecNorm})` : ' (All Sections)';
          throw new Error(
            `VALIDATION: Another active assignment already exists for this teacher, class, subject, and academic session${secLabel}.`
          );
        }
      }

      db.prepare('UPDATE Teacher_Assignments SET is_active = ? WHERE assignment_id = ?').run(isActive ? 1 : 0, assignmentId);
      const teacherAssignRow = db
        .prepare(
          `SELECT t.user_id, sub.subject_name, cls.class_name
           FROM Teachers t
           LEFT JOIN Subjects sub ON sub.subject_id = ?
           LEFT JOIN Classes cls ON cls.class_id = ?
           WHERE t.teacher_id = ?`
        )
        .get(String(existing.subject_id), String(existing.class_id), String(existing.teacher_id)) as
        | { user_id?: string; subject_name?: string; class_name?: string }
        | undefined;
      if (teacherAssignRow?.user_id) {
        writeNotification(db, {
          recipient_user_id: String(teacherAssignRow.user_id),
          college_id: String(existing.college_id),
          title: `Assignment ${isActive ? 'Activated' : 'Deactivated'}: ${teacherAssignRow.subject_name || existing.subject_id}`,
          message: `Your assignment for ${teacherAssignRow.subject_name || existing.subject_id} (${teacherAssignRow.class_name || existing.class_id}) was marked ${isActive ? 'Active' : 'Inactive'}.`,
          category: 'SYSTEM',
          reference_id: assignmentId,
        });
      }
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        isActive ? 'ASSIGNMENT_ACTIVATED' : 'ASSIGNMENT_DEACTIVATED',
        'Teacher_Assignments',
        assignmentId,
        `${isActive ? 'Activated' : 'Deactivated'} assignment ${assignmentId}`,
        ipHash
      );
      return { assignment_id: assignmentId, is_active: isActive };
    }

    case 'controller.assignments.delete': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const assignmentId = String(payload.assignment_id || '').trim();
      if (!assignmentId) throw new Error('VALIDATION: Assignment ID is required.');

      const existing = db.prepare('SELECT * FROM Teacher_Assignments WHERE assignment_id = ?').get(assignmentId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Teacher assignment not found.');

      const assignCollegeId = String(existing.college_id || '');
      enforceCollegeScope(auth.sanitized, assignCollegeId);

      const teacherId = String(existing.teacher_id || '');
      const subjectId = String(existing.subject_id || '');
      const classId = String(existing.class_id || '');
      const sectionName = String(existing.section_name || '');

      // Check submissions strictly tied to this assignment_id
      const directSubs = db
        .prepare('SELECT submission_id, status FROM Teacher_Submissions WHERE assignment_id = ? AND college_id = ?')
        .all(assignmentId, assignCollegeId) as Array<{ submission_id: string; status: string }>;

      const emptyDraftSubIds: string[] = [];
      for (const sub of directSubs) {
        const statusUpper = String(sub.status || '').toUpperCase();
        const entryRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM Result_Entries WHERE submission_id = ? AND college_id = ?')
          .get(String(sub.submission_id), assignCollegeId) as { cnt: number };
        const entryCount = Number(entryRow?.cnt || 0);
        if (entryCount > 0) {
          throw new Error(
            `CONFLICT: This assignment has ${entryCount} saved student mark(s) on record. Deletion is blocked to protect results — use Deactivate instead.`
          );
        }
        if (statusUpper && statusUpper !== 'DRAFT' && statusUpper !== 'NOT_STARTED') {
          throw new Error(
            `CONFLICT: This assignment has a ${statusUpper.toLowerCase()} marks submission on record and cannot be permanently deleted. Use Deactivate instead to protect results and DMCs.`
          );
        }
        emptyDraftSubIds.push(String(sub.submission_id));
      }

      // Check legacy blank-assignment_id submissions ONLY when no sibling assignment shares the same tuple
      const siblingCountRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM Teacher_Assignments
           WHERE college_id = ? AND teacher_id = ? AND class_id = ? AND subject_id = ? AND assignment_id != ?`
        )
        .get(assignCollegeId, teacherId, classId, subjectId, assignmentId) as { cnt: number };
      if (Number(siblingCountRow?.cnt || 0) === 0) {
        const legacySubs = db
          .prepare(
            `SELECT submission_id, status FROM Teacher_Submissions
             WHERE college_id = ? AND teacher_id = ? AND class_id = ? AND subject_id = ?
               AND (assignment_id = '' OR assignment_id IS NULL)`
          )
          .all(assignCollegeId, teacherId, classId, subjectId) as Array<{ submission_id: string; status: string }>;
        for (const sub of legacySubs) {
          const statusUpper = String(sub.status || '').toUpperCase();
          const entryRow = db
            .prepare('SELECT COUNT(*) AS cnt FROM Result_Entries WHERE submission_id = ? AND college_id = ?')
            .get(String(sub.submission_id), assignCollegeId) as { cnt: number };
          const entryCount = Number(entryRow?.cnt || 0);
          if (entryCount > 0) {
            throw new Error(
              `CONFLICT: This assignment has ${entryCount} saved student mark(s) on record. Deletion is blocked to protect results — use Deactivate instead.`
            );
          }
          if (statusUpper && statusUpper !== 'DRAFT' && statusUpper !== 'NOT_STARTED') {
            throw new Error(
              `CONFLICT: This assignment has a ${statusUpper.toLowerCase()} marks submission on record and cannot be permanently deleted. Use Deactivate instead to protect results and DMCs.`
            );
          }
          emptyDraftSubIds.push(String(sub.submission_id));
        }
      }

      const metaRow = db
        .prepare(
          `SELECT t.user_id, u.full_name AS teacher_name, sub.subject_name, cls.class_name
           FROM Teachers t
           LEFT JOIN Users u ON u.user_id = t.user_id
           LEFT JOIN Subjects sub ON sub.subject_id = ?
           LEFT JOIN Classes cls ON cls.class_id = ?
           WHERE t.teacher_id = ?`
        )
        .get(subjectId, classId, teacherId) as
        | { user_id?: string; teacher_name?: string; subject_name?: string; class_name?: string }
        | undefined;

      const teacherName = String(metaRow?.teacher_name || teacherId);
      const subjectName = String(metaRow?.subject_name || subjectId);
      const className = String(metaRow?.class_name || classId);

      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const subId of emptyDraftSubIds) {
          db.prepare('DELETE FROM Teacher_Submissions WHERE submission_id = ? AND college_id = ?').run(
            subId,
            assignCollegeId
          );
        }
        db.prepare('DELETE FROM Teacher_Assignments WHERE assignment_id = ? AND college_id = ?').run(
          assignmentId,
          assignCollegeId
        );
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      if (metaRow?.user_id) {
        writeNotification(db, {
          recipient_user_id: String(metaRow.user_id),
          college_id: assignCollegeId,
          title: `Assignment Removed: ${subjectName}`,
          message: `Your assignment for ${subjectName} (${className}${sectionName ? `, Sec ${sectionName}` : ''}) was removed by the College Controller.`,
          category: 'SYSTEM',
          reference_id: assignmentId,
        });
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'ASSIGNMENT_DELETED',
        'Teacher_Assignments',
        assignmentId,
        `Permanently deleted assignment ${subjectName} (${className}${sectionName ? ` · Sec ${sectionName}` : ''}) from ${teacherName}.`,
        ipHash
      );

      return {
        assignment_id: assignmentId,
        teacher_id: teacherId,
        teacher_name: teacherName,
        subject_name: subjectName,
        class_name: className,
        section_name: sectionName,
        removed_empty_drafts: emptyDraftSubIds.length,
      };
    }

    case 'controller.students.list': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const classIdFilter = String(payload.class_id || '').trim();
      const searchFilter = String(payload.search || '').trim().toLowerCase();
      const includeInactive = Boolean(payload.include_inactive);

      const conditions = ['st.college_id = ?'];
      const params: Array<string | number> = [collegeId];
      if (!includeInactive) {
        conditions.push('st.is_active = 1');
      }
      if (classIdFilter) {
        conditions.push('st.class_id = ?');
        params.push(classIdFilter);
      }
      if (searchFilter) {
        conditions.push('(lower(st.roll_no) LIKE ? OR lower(st.student_name) LIKE ? OR lower(st.father_name) LIKE ? OR lower(st.registration_no) LIKE ?)');
        const like = `%${searchFilter}%`;
        params.push(like, like, like, like);
      }

      const rawLimit = Number(payload.limit || 0);
      const rawOffset = Number(payload.offset || 0);
      const usePagination = Number.isFinite(rawLimit) && rawLimit > 0;
      const limitClause = usePagination ? ' LIMIT ? OFFSET ?' : '';
      if (usePagination) {
        params.push(Math.min(5000, Math.floor(rawLimit)), Math.max(0, Math.floor(rawOffset || 0)));
      }

      const rows = db
        .prepare(`
          SELECT
            st.student_id, st.college_id, st.roll_no, st.registration_no,
            st.student_name, st.father_name, st.class_id, st.section_name,
            st.enrolled_subject_ids, st.admission_year, st.is_active,
            st.import_batch_id, st.created_at, st.updated_at,
            cls.class_code, cls.class_name, cls.year_level
          FROM Students st
          LEFT JOIN Classes cls ON cls.class_id = st.class_id
          WHERE ${conditions.join(' AND ')}
          ORDER BY cls.year_level ASC, cls.class_name ASC, st.roll_no ASC${limitClause}
        `)
        .all(...params) as Array<Record<string, unknown>>;

      return rows.map((r) => {
        let parsedSubs: string[] = [];
        try {
          const parsed = JSON.parse(String(r.enrolled_subject_ids || '[]'));
          if (Array.isArray(parsed)) parsedSubs = parsed.map(String);
        } catch {
          parsedSubs = [];
        }
        return {
          student_id: String(r.student_id),
          college_id: String(r.college_id),
          roll_no: String(r.roll_no),
          registration_no: String(r.registration_no || ''),
          student_name: String(r.student_name),
          father_name: String(r.father_name || ''),
          class_id: String(r.class_id),
          class_code: String(r.class_code || ''),
          class_name: String(r.class_name || r.class_id),
          year_level: (Number(r.year_level) === 2 ? 2 : 1) as 1 | 2,
          section_name: String(r.section_name || ''),
          enrolled_subject_ids: parsedSubs,
          admission_year: String(r.admission_year || ''),
          is_active: Number(r.is_active) === 1,
          import_batch_id: r.import_batch_id ? String(r.import_batch_id) : null,
          created_at: String(r.created_at),
          updated_at: String(r.updated_at),
        };
      });
    }

    case 'controller.students.create': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const rollNo = String(payload.roll_no || '').trim();
      const registrationNo = String(payload.registration_no || '').trim();
      const studentName = String(payload.student_name || '').trim();
      const fatherName = String(payload.father_name || '').trim();
      const classId = String(payload.class_id || '').trim();
      const sectionName = String(payload.section_name || '').trim();
      const admissionYear = String(payload.admission_year || new Date().getFullYear()).trim();
      const enrolledSubjectIds = Array.isArray(payload.enrolled_subject_ids)
        ? payload.enrolled_subject_ids.map(String).filter(Boolean)
        : [];

      if (!rollNo || !studentName || !classId) {
        throw new Error('VALIDATION: Roll number, student name, and class are required.');
      }
      const cls = db.prepare('SELECT class_id, class_code, class_name, year_level FROM Classes WHERE class_id = ?').get(classId) as
        | { class_id: string; class_code: string; class_name: string; year_level: number }
        | undefined;
      if (!cls) throw new Error('NOT_FOUND: Selected class not found.');

      const dup = db
        .prepare('SELECT student_id FROM Students WHERE college_id = ? AND class_id = ? AND lower(roll_no) = lower(?) AND is_active = 1')
        .get(collegeId, classId, rollNo);
      if (dup) {
        throw new Error(`VALIDATION: Roll number ${rollNo} already exists in ${cls.class_name} for this college.`);
      }

      const studentId = `STD-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO Students (
          student_id, college_id, roll_no, registration_no, student_name, father_name,
          class_id, section_name, enrolled_subject_ids, admission_year, is_active, import_batch_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)
      `).run(
        studentId,
        collegeId,
        rollNo,
        registrationNo,
        studentName,
        fatherName,
        classId,
        sectionName,
        JSON.stringify(enrolledSubjectIds),
        admissionYear,
        now,
        now
      );

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: collegeId },
        'STUDENT_CREATED',
        'Students',
        studentId,
        `Added student ${studentName} (Roll #${rollNo}, ${cls.class_name})`,
        ipHash
      );

      return {
        student_id: studentId,
        college_id: collegeId,
        roll_no: rollNo,
        registration_no: registrationNo,
        student_name: studentName,
        father_name: fatherName,
        class_id: classId,
        class_code: cls.class_code,
        class_name: cls.class_name,
        year_level: cls.year_level === 2 ? 2 : 1,
        section_name: sectionName,
        enrolled_subject_ids: enrolledSubjectIds,
        admission_year: admissionYear,
        is_active: true,
        import_batch_id: null,
        created_at: now,
        updated_at: now,
      };
    }

    case 'controller.students.update': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const studentId = String(payload.student_id || '').trim();
      const existing = db.prepare('SELECT * FROM Students WHERE student_id = ?').get(studentId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Student record not found.');
      const collegeId = enforceCollegeScope(auth.sanitized, String(existing.college_id))!;

      const rollNo = String(payload.roll_no ?? existing.roll_no).trim();
      const registrationNo = String(payload.registration_no ?? existing.registration_no ?? '').trim();
      const studentName = String(payload.student_name ?? existing.student_name).trim();
      const fatherName = String(payload.father_name ?? existing.father_name ?? '').trim();
      const classId = String(payload.class_id ?? existing.class_id).trim();
      const sectionName = String(payload.section_name ?? existing.section_name ?? '').trim();
      const admissionYear = String(payload.admission_year ?? existing.admission_year ?? '').trim();
      const enrolledSubjectIds = Array.isArray(payload.enrolled_subject_ids)
        ? payload.enrolled_subject_ids.map(String).filter(Boolean)
        : (() => {
            try {
              const p = JSON.parse(String(existing.enrolled_subject_ids || '[]'));
              return Array.isArray(p) ? p.map(String) : [];
            } catch {
              return [];
            }
          })();

      if (!rollNo || !studentName || !classId) {
        throw new Error('VALIDATION: Roll number, student name, and class are required.');
      }
      const cls = db.prepare('SELECT class_id, class_code, class_name, year_level FROM Classes WHERE class_id = ?').get(classId) as
        | { class_id: string; class_code: string; class_name: string; year_level: number }
        | undefined;
      if (!cls) throw new Error('NOT_FOUND: Selected class not found.');

      const dup = db
        .prepare(
          'SELECT student_id FROM Students WHERE college_id = ? AND class_id = ? AND lower(roll_no) = lower(?) AND is_active = 1 AND student_id != ?'
        )
        .get(collegeId, classId, rollNo, studentId);
      if (dup) {
        throw new Error(`VALIDATION: Another active student uses Roll #${rollNo} in ${cls.class_name}.`);
      }

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE Students
        SET roll_no = ?, registration_no = ?, student_name = ?, father_name = ?,
            class_id = ?, section_name = ?, enrolled_subject_ids = ?, admission_year = ?, updated_at = ?
        WHERE student_id = ?
      `).run(
        rollNo,
        registrationNo,
        studentName,
        fatherName,
        classId,
        sectionName,
        JSON.stringify(enrolledSubjectIds),
        admissionYear,
        now,
        studentId
      );

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'STUDENT_UPDATED',
        'Students',
        studentId,
        `Updated student ${studentName} (Roll #${rollNo})`,
        ipHash
      );

      return {
        student_id: studentId,
        college_id: collegeId,
        roll_no: rollNo,
        registration_no: registrationNo,
        student_name: studentName,
        father_name: fatherName,
        class_id: classId,
        class_code: cls.class_code,
        class_name: cls.class_name,
        year_level: cls.year_level === 2 ? 2 : 1,
        section_name: sectionName,
        enrolled_subject_ids: enrolledSubjectIds,
        admission_year: admissionYear,
        is_active: Number(existing.is_active) === 1,
        updated_at: now,
      };
    }

    case 'controller.students.setStatus': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const studentId = String(payload.student_id || '').trim();
      const existing = db.prepare('SELECT * FROM Students WHERE student_id = ?').get(studentId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Student record not found.');
      enforceCollegeScope(auth.sanitized, String(existing.college_id));
      const isActive = Boolean(payload.is_active);
      db.prepare('UPDATE Students SET is_active = ?, updated_at = ? WHERE student_id = ?').run(
        isActive ? 1 : 0,
        new Date().toISOString(),
        studentId
      );
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        isActive ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED',
        'Students',
        studentId,
        `${isActive ? 'Activated' : 'Deactivated'} student ${existing.student_name} (${existing.roll_no})`,
        ipHash
      );
      return { student_id: studentId, is_active: isActive };
    }

    case 'controller.students.delete': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const studentId = String(payload.student_id || '').trim();
      if (!studentId) throw new Error('VALIDATION: Student ID is required.');

      const existing = db.prepare('SELECT * FROM Students WHERE student_id = ?').get(studentId) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error('NOT_FOUND: Student record not found.');

      const studentCollegeId = String(existing.college_id || '');
      enforceCollegeScope(auth.sanitized, studentCollegeId);

      const resultsCount = db
        .prepare('SELECT COUNT(*) AS cnt FROM Result_Entries WHERE student_id = ?')
        .get(studentId) as { cnt: number };
      if (Number(resultsCount?.cnt || 0) > 0) {
        throw new Error(
          `CONFLICT: This student has ${Number(resultsCount.cnt)} saved exam mark(s) on record and cannot be permanently deleted to protect submitted results and DMCs. Use Deactivate instead.`
        );
      }

      let removedRegs = 0;
      db.exec('BEGIN IMMEDIATE;');
      try {
        const regRes = db
          .prepare('DELETE FROM Student_Exam_Registrations WHERE student_id = ? AND college_id = ?')
          .run(studentId, studentCollegeId);
        removedRegs = Number(regRes.changes || 0);
        db.prepare('DELETE FROM Students WHERE student_id = ? AND college_id = ?').run(studentId, studentCollegeId);
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      const rollNo = String(existing.roll_no || '');
      const studentName = String(existing.student_name || '');
      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: studentCollegeId },
        'STUDENT_DELETED',
        'Students',
        studentId,
        `Deleted student ${studentName} (${rollNo})`,
        ipHash
      );
      return {
        deleted: true,
        student_id: studentId,
        roll_no: rollNo,
        student_name: studentName,
        removed_registrations_count: removedRegs,
      };
    }

    case 'controller.students.deleteBulk': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const mode = String(payload.mode || 'SELECTED').toUpperCase();
      if (mode !== 'SELECTED' && mode !== 'ALL') {
        throw new Error('VALIDATION: Invalid delete mode.');
      }

      const requestedIds = Array.isArray(payload.student_ids)
        ? (payload.student_ids as unknown[]).map((id) => String(id || '').trim()).filter(Boolean)
        : [];
      if (mode === 'SELECTED' && requestedIds.length === 0) {
        throw new Error('VALIDATION: Select at least one student to delete.');
      }
      const requestedIdSet = new Set(requestedIds);

      const classIds = Array.isArray(payload.class_ids)
        ? (payload.class_ids as unknown[]).map((id) => String(id || '').trim()).filter(Boolean)
        : payload.class_id
          ? [String(payload.class_id).trim()]
          : [];
      const classIdSet = new Set(classIds);
      const includeInactive = payload.include_inactive !== false;

      const collegeStudents = db
        .prepare('SELECT student_id, roll_no, class_id, is_active FROM Students WHERE college_id = ?')
        .all(collegeId) as Array<{ student_id: string; roll_no: string; class_id: string; is_active: number }>;

      const targeted = collegeStudents.filter((s) => {
        if (mode === 'SELECTED') {
          return requestedIdSet.has(s.student_id);
        }
        if (classIdSet.size > 0 && !classIdSet.has(s.class_id)) return false;
        if (!includeInactive && Number(s.is_active) !== 1) return false;
        return true;
      });

      if (targeted.length === 0) {
        return {
          mode,
          total_targeted: 0,
          deleted_count: 0,
          skipped_with_results_count: 0,
          skipped_roll_nos: [],
          removed_registrations_count: 0,
        };
      }

      const marksRows = db
        .prepare('SELECT DISTINCT student_id FROM Result_Entries')
        .all() as Array<{ student_id: string }>;
      const studentsWithMarks = new Set(marksRows.map((r) => String(r.student_id || '')));

      const toDeleteIds: string[] = [];
      const skippedRollNos: string[] = [];
      let skippedCount = 0;

      for (const s of targeted) {
        if (studentsWithMarks.has(s.student_id)) {
          skippedCount += 1;
          if (skippedRollNos.length < 25) {
            skippedRollNos.push(s.roll_no || s.student_id);
          }
        } else {
          toDeleteIds.push(s.student_id);
        }
      }

      let removedRegs = 0;
      if (toDeleteIds.length > 0) {
        db.exec('BEGIN IMMEDIATE;');
        try {
          const delRegStmt = db.prepare(
            'DELETE FROM Student_Exam_Registrations WHERE student_id = ? AND college_id = ?'
          );
          const delStudentStmt = db.prepare('DELETE FROM Students WHERE student_id = ? AND college_id = ?');
          for (const sid of toDeleteIds) {
            const rr = delRegStmt.run(sid, collegeId);
            removedRegs += Number(rr.changes || 0);
            delStudentStmt.run(sid, collegeId);
          }
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: collegeId },
        'STUDENTS_BULK_DELETED',
        'Students',
        collegeId,
        `Bulk deleted ${toDeleteIds.length} student(s) (mode: ${mode}, skipped with marks: ${skippedCount})`,
        ipHash
      );

      return {
        mode,
        total_targeted: targeted.length,
        deleted_count: toDeleteIds.length,
        skipped_with_results_count: skippedCount,
        skipped_roll_nos: skippedRollNos,
        removed_registrations_count: removedRegs,
      };
    }

    case 'controller.students.import': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const rows = Array.isArray(payload.rows) ? (payload.rows as Array<Record<string, unknown>>) : [];
      const fileName = String(payload.file_name || 'student_import.xlsx').trim();
      const duplicateMode = String(payload.duplicate_mode || 'SKIP').toUpperCase(); // SKIP | UPDATE
      if (rows.length === 0) {
        throw new Error('VALIDATION: Upload must contain at least one student row.');
      }

      const validClasses = new Set(
        (db.prepare('SELECT class_id FROM Classes').all() as Array<{ class_id: string }>).map((c) => c.class_id)
      );

      const batchId = `IMP-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      let insertedRows = 0;
      let updatedRows = 0;
      let failedRows = 0;
      const errors: Array<{ row_index: number; roll_no: string; reason: string }> = [];
      const seenInBatch = new Set<string>();

      db.exec('BEGIN IMMEDIATE;');
      try {
        const findExisting = db.prepare(
          'SELECT student_id FROM Students WHERE college_id = ? AND class_id = ? AND lower(trim(roll_no)) = lower(?)'
        );
        const insStmt = db.prepare(`
          INSERT INTO Students (
            student_id, college_id, roll_no, registration_no, student_name, father_name,
            class_id, section_name, enrolled_subject_ids, admission_year, is_active, import_batch_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        `);
        const updStmt = db.prepare(`
          UPDATE Students
          SET registration_no = ?, student_name = ?, father_name = ?, section_name = ?,
              enrolled_subject_ids = ?, admission_year = ?, is_active = 1, import_batch_id = ?, updated_at = ?
          WHERE student_id = ?
        `);

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowIndex = Number(r.row_index ?? i + 1);
          const rollNo = String(r.roll_no || '').trim();
          const studentName = String(r.student_name || '').trim();
          const classId = String(r.class_id || '').trim();
          const fatherName = String(r.father_name || '').trim();
          const registrationNo = String(r.registration_no || '').trim();
          const sectionName = String(r.section_name || '').trim();
          const admissionYear = String(r.admission_year || new Date().getFullYear()).trim();
          const enrolledSubjects = Array.isArray(r.enrolled_subject_ids)
            ? r.enrolled_subject_ids.map(String).filter(Boolean)
            : [];

          if (!rollNo || !studentName || !classId) {
            failedRows += 1;
            errors.push({ row_index: rowIndex, roll_no: rollNo, reason: 'Missing roll_no, student_name, or class_id.' });
            continue;
          }
          if (!validClasses.has(classId)) {
            failedRows += 1;
            errors.push({ row_index: rowIndex, roll_no: rollNo, reason: `Unknown class reference (${classId}).` });
            continue;
          }
          const batchKey = `${classId}::${rollNo.toLowerCase()}`;
          if (seenInBatch.has(batchKey)) {
            failedRows += 1;
            errors.push({ row_index: rowIndex, roll_no: rollNo, reason: 'Duplicate Roll No in uploaded file.' });
            continue;
          }
          seenInBatch.add(batchKey);

          const existing = findExisting.get(collegeId, classId, rollNo) as { student_id: string } | undefined;
          if (existing) {
            if (duplicateMode === 'UPDATE') {
              updStmt.run(
                registrationNo,
                studentName,
                fatherName,
                sectionName,
                JSON.stringify(enrolledSubjects),
                admissionYear,
                batchId,
                now,
                existing.student_id
              );
              updatedRows += 1;
            } else {
              failedRows += 1;
              errors.push({ row_index: rowIndex, roll_no: rollNo, reason: 'Duplicate Roll No already exists in college.' });
            }
            continue;
          }

          insStmt.run(
            `STD-${crypto.randomUUID().slice(0, 10)}`,
            collegeId,
            rollNo,
            registrationNo,
            studentName,
            fatherName,
            classId,
            sectionName,
            JSON.stringify(enrolledSubjects),
            admissionYear,
            batchId,
            now,
            now
          );
          insertedRows += 1;
        }

        db.prepare(`
          INSERT INTO Import_Logs (
            import_batch_id, college_id, uploaded_by, file_name, drive_file_id, total_rows, inserted_rows, updated_rows, failed_rows, error_report_json, created_at
          ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)
        `).run(
          batchId,
          collegeId,
          auth.sanitized.user_id,
          fileName,
          rows.length,
          insertedRows,
          updatedRows,
          failedRows,
          JSON.stringify(errors.slice(0, 100)),
          now
        );

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: collegeId },
        'STUDENTS_IMPORTED',
        'Import_Logs',
        batchId,
        `Imported ${fileName}: ${insertedRows} inserted, ${updatedRows} updated, ${failedRows} skipped/failed`,
        ipHash
      );

      return db.prepare('SELECT * FROM Import_Logs WHERE import_batch_id = ?').get(batchId);
    }

    case 'controller.imports.list': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');
      return db
        .prepare('SELECT * FROM Import_Logs WHERE college_id = ? ORDER BY created_at DESC LIMIT 25')
        .all(collegeId);
    }

    case 'controller.monitoring.list': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const requestedExamId = payload.exam_id ? String(payload.exam_id).trim() : '';
      let exam: Record<string, unknown> | undefined;
      if (requestedExamId) {
        exam = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(requestedExamId) as
          | Record<string, unknown>
          | undefined;
      } else {
        exam =
          (db
            .prepare("SELECT * FROM Examinations WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1")
            .get() as Record<string, unknown> | undefined) ||
          (db.prepare("SELECT * FROM Examinations WHERE status != 'DRAFT' ORDER BY created_at DESC LIMIT 1").get() as
            | Record<string, unknown>
            | undefined);
      }

      if (!exam) {
        return { exam: null, rows: [] };
      }
      const examId = String(exam.exam_id);

      const assignments = db
        .prepare(`
          SELECT
            ta.assignment_id, ta.teacher_id, ta.subject_id, ta.class_id, ta.academic_session, ta.section_name,
            u.full_name AS teacher_name, u.username AS teacher_username,
            sub.subject_code, sub.subject_name,
            cls.class_name, cls.year_level
          FROM Teacher_Assignments ta
          INNER JOIN Teachers t ON t.teacher_id = ta.teacher_id
          INNER JOIN Users u ON u.user_id = t.user_id
          LEFT JOIN Subjects sub ON sub.subject_id = ta.subject_id
          LEFT JOIN Classes cls ON cls.class_id = ta.class_id
          WHERE ta.college_id = ? AND ta.is_active = 1
          ORDER BY cls.year_level ASC, sub.subject_name ASC, u.full_name ASC
        `)
        .all(collegeId) as Array<Record<string, unknown>>;

      const submissions = db
        .prepare('SELECT * FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ?')
        .all(examId, collegeId) as Array<Record<string, unknown>>;

      const subByAssignment = new Map<string, Record<string, unknown>>();
      const subByComposite = new Map<string, Record<string, unknown>>();
      for (const s of submissions) {
        if (s.assignment_id) subByAssignment.set(String(s.assignment_id), s);
        else subByComposite.set(`${s.teacher_id}::${s.class_id}::${s.subject_id}`, s);
      }

      const rows = assignments.map((a) => {
        const sub =
          subByAssignment.get(String(a.assignment_id)) ||
          subByComposite.get(`${a.teacher_id}::${a.class_id}::${a.subject_id}`);
        return {
          assignment_id: String(a.assignment_id),
          submission_id: sub ? String(sub.submission_id) : null,
          exam_id: examId,
          teacher_id: String(a.teacher_id),
          teacher_name: String(a.teacher_name || a.teacher_id),
          teacher_username: String(a.teacher_username || ''),
          class_id: String(a.class_id),
          class_name: String(a.class_name || a.class_id),
          year_level: (Number(a.year_level) === 2 ? 2 : 1) as 1 | 2,
          subject_id: String(a.subject_id),
          subject_code: String(a.subject_code || ''),
          subject_name: String(a.subject_name || a.subject_id),
          academic_session: String(a.academic_session || ''),
          section_name: String(a.section_name || ''),
          status: (sub ? String(sub.status) : 'NOT_STARTED') as
            | 'NOT_STARTED'
            | 'DRAFT'
            | 'SUBMITTED'
            | 'RETURNED'
            | 'APPROVED',
          workflow_status: mapTeacherWorkflowStatus(sub ? String(sub.workflow_status || sub.status) : 'DRAFT'),
          total_students: sub ? Number(sub.total_students || 0) : 0,
          appeared_count: sub ? Number(sub.appeared_count || 0) : 0,
          absent_count: sub ? Number(sub.absent_count || 0) : 0,
          passed_count: sub ? Number(sub.passed_count || 0) : 0,
          failed_count: sub ? Number(sub.failed_count || 0) : 0,
          pass_percentage: sub ? Number(sub.pass_percentage || 0) : 0,
          submitted_at: sub && sub.submitted_at ? String(sub.submitted_at) : null,
          reviewed_by: sub && sub.reviewed_by ? String(sub.reviewed_by) : null,
          reviewed_at: sub && sub.reviewed_at ? String(sub.reviewed_at) : null,
          controller_remarks: sub ? String(sub.controller_remarks || '') : '',
          version_no: sub ? Number(sub.version_no || 1) : 0,
          updated_at: sub && sub.updated_at ? String(sub.updated_at) : null,
        };
      });

      return {
        exam: {
          exam_id: examId,
          exam_code: String(exam.exam_code),
          exam_title: String(exam.exam_title),
          status: String(exam.status),
        },
        rows,
      };
    }

    case 'controller.monitoring.entries': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const submissionId = String(payload.submission_id || '').trim();
      const submission = db.prepare('SELECT * FROM Teacher_Submissions WHERE submission_id = ?').get(submissionId) as
        | Record<string, unknown>
        | undefined;
      if (!submission) throw new Error('NOT_FOUND: Teacher submission not found.');
      enforceCollegeScope(auth.sanitized, String(submission.college_id));

      const scopedEntries = db
        .prepare(`
          SELECT
            re.result_id, re.student_id, re.marks_obtained, re.max_marks,
            re.pass_marks, re.is_absent, re.computed_status, re.teacher_remark, re.updated_at,
            st.roll_no, st.student_name, st.father_name
          FROM Result_Entries re
          LEFT JOIN Students st ON st.student_id = re.student_id
          WHERE re.submission_id = ?
          ORDER BY st.roll_no ASC
        `)
        .all(submissionId) as Array<Record<string, unknown>>;

      const siblingSubCount = Number(
        (
          db
            .prepare(
              'SELECT COUNT(*) AS cnt FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? AND teacher_id = ? AND submission_id != ?'
            )
            .get(
              String(submission.exam_id),
              String(submission.college_id),
              String(submission.class_id),
              String(submission.subject_id),
              String(submission.teacher_id),
              submissionId
            ) as { cnt: number }
        ).cnt
      );

      const entries =
        scopedEntries.length > 0 || siblingSubCount > 0
          ? scopedEntries
          : (db
              .prepare(`
                SELECT
                  re.result_id, re.student_id, re.marks_obtained, re.max_marks,
                  re.pass_marks, re.is_absent, re.computed_status, re.teacher_remark, re.updated_at,
                  st.roll_no, st.student_name, st.father_name
                FROM Result_Entries re
                LEFT JOIN Students st ON st.student_id = re.student_id
                WHERE re.exam_id = ? AND re.college_id = ? AND re.class_id = ? AND re.subject_id = ? AND re.teacher_id = ?
                  AND (re.submission_id IS NULL OR TRIM(re.submission_id) = '')
                ORDER BY st.roll_no ASC
              `)
              .all(
                String(submission.exam_id),
                String(submission.college_id),
                String(submission.class_id),
                String(submission.subject_id),
                String(submission.teacher_id)
              ) as Array<Record<string, unknown>>);

      return entries.map((e) => ({
        result_id: String(e.result_id),
        student_id: String(e.student_id),
        roll_no: String(e.roll_no || ''),
        student_name: String(e.student_name || e.student_id),
        father_name: String(e.father_name || ''),
        marks_obtained: e.marks_obtained === null || e.marks_obtained === undefined ? null : Number(e.marks_obtained),
        max_marks: Number(e.max_marks || 100),
        pass_marks: Number(e.pass_marks || 33),
        is_absent: Number(e.is_absent) === 1,
        computed_status: String(e.computed_status || 'PASS') as 'PASS' | 'FAIL' | 'ABSENT',
        teacher_remark: String(e.teacher_remark || ''),
        updated_at: String(e.updated_at),
      }));
    }

    case 'controller.monitoring.review': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const submissionId = String(payload.submission_id || '').trim();
      const rawDecision = String(payload.decision || '').trim().toUpperCase();
      const remarks = String(payload.remarks || '').trim();

      let decision: 'APPROVED' | 'RETURNED' | 'REOPEN';
      if (rawDecision === 'APPROVED' || rawDecision === 'CONTROLLER_APPROVED') {
        decision = 'APPROVED';
      } else if (rawDecision === 'RETURNED' || rawDecision === 'CONTROLLER_RETURNED') {
        decision = 'RETURNED';
      } else if (rawDecision === 'REOPEN') {
        decision = 'REOPEN';
      } else {
        throw new Error('VALIDATION: Decision must be APPROVED, RETURNED, or REOPEN.');
      }

      if (decision === 'RETURNED' && remarks.length < 3) {
        throw new Error('VALIDATION: Controller remarks are required when returning results for correction.');
      }

      const submission = db.prepare('SELECT * FROM Teacher_Submissions WHERE submission_id = ?').get(submissionId) as
        | Record<string, unknown>
        | undefined;
      if (!submission) throw new Error('NOT_FOUND: Teacher submission not found.');

      const collegeId = enforceCollegeScope(auth.sanitized, String(submission.college_id))!;
      const examId = String(submission.exam_id);
      const exam = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as
        | Record<string, unknown>
        | undefined;
      if (exam && (exam.status === 'LOCKED' || exam.status === 'ARCHIVED')) {
        throw new Error('FORBIDDEN: Examination is locked or archived.');
      }

      if (decision === 'REOPEN') {
        const latestDistrictSub = db
          .prepare(
            'SELECT status FROM College_Submissions WHERE exam_id = ? AND college_id = ? ORDER BY version_no DESC, submitted_at DESC LIMIT 1'
          )
          .get(examId, collegeId) as { status: string } | undefined;
        if (latestDistrictSub && latestDistrictSub.status === 'APPROVED' && auth.sanitized.role === 'COLLEGE_CONTROLLER') {
          throw new Error(
            'FORBIDDEN: Cannot reopen teacher marks after District has approved the college submission.'
          );
        }
      }

      const now = new Date().toISOString();
      const nextStatus = decision === 'REOPEN' ? 'DRAFT' : decision;
      const nextWorkflowStatus = mapTeacherWorkflowStatus(nextStatus);

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE Teacher_Submissions
          SET status = ?, workflow_status = ?, reviewed_by = ?, reviewed_at = ?, controller_remarks = ?, updated_at = ?
          WHERE submission_id = ?
        `).run(nextStatus, nextWorkflowStatus, auth.sanitized.user_id, now, remarks, now, submissionId);

        const approvedSubsForClassSub = db
          .prepare(
            "SELECT * FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? AND status = 'APPROVED' ORDER BY updated_at DESC"
          )
          .all(
            examId,
            collegeId,
            String(submission.class_id),
            String(submission.subject_id)
          ) as Array<Record<string, unknown>>;

        db.prepare(
          'DELETE FROM Subject_Summary WHERE exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ?'
        ).run(examId, collegeId, String(submission.class_id), String(submission.subject_id));

        if (approvedSubsForClassSub.length > 0) {
          const approvedSubIds = approvedSubsForClassSub.map((s) => String(s.submission_id));
          const placeholders = approvedSubIds.map(() => '?').join(', ');
          const entryAgg = db
            .prepare(`
              SELECT
                COUNT(*) AS cnt,
                SUM(CASE WHEN is_absent = 0 THEN 1 ELSE 0 END) AS appeared,
                SUM(CASE WHEN is_absent = 1 THEN 1 ELSE 0 END) AS absent,
                SUM(CASE WHEN is_absent = 0 AND computed_status = 'PASS' THEN 1 ELSE 0 END) AS passed,
                SUM(CASE WHEN is_absent = 0 AND computed_status = 'FAIL' THEN 1 ELSE 0 END) AS failed
              FROM Result_Entries
              WHERE submission_id IN (${placeholders})
            `)
            .get(...approvedSubIds) as { cnt: number; appeared: number; absent: number; passed: number; failed: number };

          const sumTotal = approvedSubsForClassSub.reduce((acc, s) => acc + Number(s.total_students || 0), 0);
          const sumAppeared = approvedSubsForClassSub.reduce((acc, s) => acc + Number(s.appeared_count || 0), 0);
          const sumAbsent = approvedSubsForClassSub.reduce((acc, s) => acc + Number(s.absent_count || 0), 0);
          const sumPassed = approvedSubsForClassSub.reduce((acc, s) => acc + Number(s.passed_count || 0), 0);
          const sumFailed = approvedSubsForClassSub.reduce((acc, s) => acc + Number(s.failed_count || 0), 0);

          const totalReg = Number(entryAgg.cnt) > 0 ? Number(entryAgg.cnt) : sumTotal;
          const appeared = Number(entryAgg.cnt) > 0 ? Number(entryAgg.appeared || 0) : sumAppeared;
          const absent = Number(entryAgg.cnt) > 0 ? Number(entryAgg.absent || 0) : sumAbsent;
          const passed = Number(entryAgg.cnt) > 0 ? Number(entryAgg.passed || 0) : sumPassed;
          const failed = Number(entryAgg.cnt) > 0 ? Number(entryAgg.failed || 0) : sumFailed;
          const passPct = appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0;
          const leadTeacherId = String(approvedSubsForClassSub[0].teacher_id || submission.teacher_id);

          db.prepare(`
            INSERT INTO Subject_Summary (
              subject_summary_id, exam_id, college_id, class_id, subject_id, teacher_id,
              total_registered, appeared, absent, passed, failed, pass_percentage, approval_status, computed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?)
          `).run(
            `SBS-${crypto.randomUUID().slice(0, 10)}`,
            examId,
            collegeId,
            String(submission.class_id),
            String(submission.subject_id),
            leadTeacherId,
            totalReg,
            appeared,
            absent,
            passed,
            failed,
            passPct,
            now
          );
        }

        recomputeCollegeConsolidation(db, examId, collegeId);
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      const teacherUser = db.prepare('SELECT user_id FROM Teachers WHERE teacher_id = ?').get(String(submission.teacher_id)) as
        | { user_id: string }
        | undefined;
      if (teacherUser) {
        writeNotification(db, {
          recipient_user_id: teacherUser.user_id,
          recipient_role: 'TEACHER',
          college_id: collegeId,
          title:
            decision === 'APPROVED'
              ? 'Subject Result Approved by Controller'
              : decision === 'RETURNED'
                ? 'Subject Result Returned for Correction'
                : 'Subject Result Sheet Reopened',
          message: remarks || `Your subject submission status is now ${nextWorkflowStatus}.`,
          category: 'RESULT',
          reference_id: submissionId,
        });
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: collegeId },
        decision === 'APPROVED'
          ? 'TEACHER_RESULT_APPROVED'
          : decision === 'RETURNED'
            ? 'TEACHER_RESULT_RETURNED'
            : 'TEACHER_RESULT_REOPENED',
        'Teacher_Submissions',
        submissionId,
        `Controller marked teacher submission ${submissionId} as ${nextWorkflowStatus}`,
        ipHash,
        {
          remarks,
          workflow_status: nextWorkflowStatus,
          college_id: collegeId,
          exam_id: examId,
        }
      );

      return db.prepare('SELECT * FROM Teacher_Submissions WHERE submission_id = ?').get(submissionId);
    }

    case 'controller.consolidation.get': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const college = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as
        | Record<string, unknown>
        | undefined;
      if (!college) throw new Error('NOT_FOUND: College record not found.');

      const requestedExamId = payload.exam_id ? String(payload.exam_id).trim() : '';
      let exam: Record<string, unknown> | undefined;
      if (requestedExamId) {
        exam = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(requestedExamId) as
          | Record<string, unknown>
          | undefined;
      } else {
        exam =
          (db
            .prepare("SELECT * FROM Examinations WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1")
            .get() as Record<string, unknown> | undefined) ||
          (db.prepare("SELECT * FROM Examinations WHERE status != 'DRAFT' ORDER BY created_at DESC LIMIT 1").get() as
            | Record<string, unknown>
            | undefined);
      }

      if (!exam) {
        return {
          exam: null,
          college: {
            college_id: String(college.college_id),
            college_code: String(college.college_code),
            college_name: String(college.college_name),
            tehsil: String(college.tehsil || 'Sargodha'),
            district: 'Sargodha',
            principal_name: String(college.principal_name || ''),
          },
          first_year_subjects: [],
          second_year_subjects: [],
          subject_statuses: [],
          year_summaries: [
            {
              year_level: 1,
              label: 'First Year (HSSC-I)',
              approved_subjects_count: 0,
              total_assigned_subjects: 0,
              total_candidates: 0,
              unique_registered_students: 0,
              total_appeared: 0,
              total_absent: 0,
              total_passed: 0,
              total_failed: 0,
              pass_percentage: 0,
            },
            {
              year_level: 2,
              label: 'Second Year (HSSC-II)',
              approved_subjects_count: 0,
              total_assigned_subjects: 0,
              total_candidates: 0,
              unique_registered_students: 0,
              total_appeared: 0,
              total_absent: 0,
              total_passed: 0,
              total_failed: 0,
              pass_percentage: 0,
            },
          ],
          overall: {
            approved_subjects_count: 0,
            total_assigned_subjects: 0,
            pending_teacher_submissions: 0,
            total_candidates: 0,
            unique_registered_students: 0,
            first_year_registered_students: 0,
            second_year_registered_students: 0,
            total_appeared: 0,
            total_absent: 0,
            total_passed: 0,
            total_failed: 0,
            pass_percentage: 0,
          },
          workflow_status: 'NOT_SUBMITTED',
          can_submit: false,
          blocking_reason: 'No active or published examination available yet.',
          latest_submission: null,
          submission_history: [],
          district_reviews: [],
          audit_trail: [],
        };
      }

      return buildCollegeConsolidationReport(db, exam, college, collegeId, { recompute: true });
    }

    case 'controller.consolidation.submit': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const examId = String(payload.exam_id || '').trim();
      const reportDate = String(payload.report_date || new Date().toISOString().slice(0, 10)).trim();
      const controllerNote = String(payload.controller_note || '').trim();
      if (!examId) throw new Error('VALIDATION: Examination ID is required.');

      const exam = db.prepare('SELECT * FROM Examinations WHERE exam_id = ?').get(examId) as
        | Record<string, unknown>
        | undefined;
      if (!exam) throw new Error('NOT_FOUND: Examination not found.');
      if (exam.status === 'LOCKED' || exam.status === 'ARCHIVED') {
        throw new Error('FORBIDDEN: Cannot submit results for a locked or archived examination.');
      }

      const college = db.prepare('SELECT * FROM Colleges WHERE college_id = ?').get(collegeId) as
        | Record<string, unknown>
        | undefined;
      if (!college) throw new Error('NOT_FOUND: College record not found.');

      const latestExisting = db
        .prepare(
          'SELECT college_submission_id, status, version_no FROM College_Submissions WHERE exam_id = ? AND college_id = ? ORDER BY version_no DESC, submitted_at DESC LIMIT 1'
        )
        .get(examId, collegeId) as { college_submission_id: string; status: string; version_no: number } | undefined;

      if (latestExisting && latestExisting.status === 'APPROVED') {
        throw new Error(
          'FORBIDDEN: District Focal Person has already accepted this examination submission; historical record is locked.'
        );
      }
      if (latestExisting && latestExisting.status === 'SUBMITTED') {
        throw new Error(
          `VALIDATION: Submission ${latestExisting.college_submission_id} (v${latestExisting.version_no}) is already awaiting District review.`
        );
      }

      const consolidationBeforeSubmit = buildCollegeConsolidationReport(db, exam, college, collegeId, { recompute: true });
      if (consolidationBeforeSubmit.overall.approved_subjects_count === 0) {
        throw new Error('VALIDATION: Approve at least one eligible subject result before submitting to District.');
      }

      const requireApproval = getSettingValue(db, 'require_controller_approval_before_district', 'true') !== 'false';
      if (requireApproval && consolidationBeforeSubmit.overall.pending_teacher_submissions > 0) {
        throw new Error(
          `VALIDATION: All ${consolidationBeforeSubmit.overall.pending_teacher_submissions} pending teacher result sheet(s) must be approved before District submission.`
        );
      }

      const summaries = recomputeCollegeConsolidation(db, examId, collegeId);
      const primarySummaryId = summaries[0]?.college_summary_id || `CSM-${crypto.randomUUID().slice(0, 10)}`;

      const prevVersion = Number(
        (
          db
            .prepare('SELECT MAX(version_no) AS maxv FROM College_Submissions WHERE exam_id = ? AND college_id = ?')
            .get(examId, collegeId) as { maxv: number | null }
        ).maxv || 0
      );
      const versionNo = prevVersion + 1;
      const now = new Date().toISOString();
      const submissionId = `CSUB-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

      const immutableSnapshot = JSON.stringify({
        exam: consolidationBeforeSubmit.exam,
        college: consolidationBeforeSubmit.college,
        first_year_subjects: consolidationBeforeSubmit.first_year_subjects,
        second_year_subjects: consolidationBeforeSubmit.second_year_subjects,
        subject_statuses: consolidationBeforeSubmit.subject_statuses,
        year_summaries: consolidationBeforeSubmit.year_summaries,
        overall: consolidationBeforeSubmit.overall,
      });

      db.prepare(`
        INSERT INTO College_Submissions (
          college_submission_id, exam_id, college_id, college_summary_id, report_date,
          submitted_by, submitted_at, status, workflow_status, controller_note, district_remarks,
          reviewed_by, reviewed_at, snapshot_json, report_drive_file_id, version_no
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', 'DISTRICT_SUBMITTED', ?, '', NULL, NULL, ?, '', ?)
      `).run(
        submissionId,
        examId,
        collegeId,
        primarySummaryId,
        reportDate,
        auth.sanitized.user_id,
        now,
        controllerNote,
        immutableSnapshot,
        versionNo
      );

      writeNotification(db, {
        recipient_role: 'DISTRICT_FOCAL_PERSON',
        title: `College Result ${versionNo > 1 ? 'Resubmitted' : 'Submitted'}: ${String(college.college_name || collegeId)}`,
        message: `Ref ${submissionId} (v${versionNo}) for ${exam.exam_title} submitted on ${reportDate}.`,
        category: 'RESULT',
        reference_id: submissionId,
      });

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: collegeId },
        versionNo > 1 ? 'COLLEGE_RESULT_RESUBMITTED' : 'COLLEGE_RESULT_SUBMITTED',
        'College_Submissions',
        submissionId,
        `${versionNo > 1 ? 'Resubmitted' : 'Submitted'} consolidated college report ${submissionId} (v${versionNo}) for ${exam.exam_code}`,
        ipHash,
        {
          remarks: controllerNote || `Consolidated report submitted (v${versionNo})`,
          workflow_status: 'DISTRICT_SUBMITTED',
          college_id: collegeId,
          exam_id: examId,
        }
      );

      return db
        .prepare('SELECT * FROM College_Submissions WHERE college_submission_id = ?')
        .get(submissionId);
    }

    // Stage 5: Teacher Portal
    case 'teacher.portal.dashboard': {
      const auth = requireSession(db, token, ['TEACHER']);
      const teacherRow = db
        .prepare(`
          SELECT
            t.*,
            u.username, u.full_name, u.email, u.phone AS user_phone,
            u.is_active AS user_active, u.must_change_password, u.last_login_at,
            c.college_code, c.college_name, c.tehsil
          FROM Teachers t
          INNER JOIN Users u ON u.user_id = t.user_id
          LEFT JOIN Colleges c ON c.college_id = t.college_id
          WHERE TRIM(t.user_id) = TRIM(?)
          ORDER BY t.is_active DESC, t.created_at DESC
          LIMIT 1
        `)
        .get(auth.sanitized.user_id) as Record<string, unknown> | undefined;
      if (!teacherRow) {
        throw new Error('FORBIDDEN: Teacher profile not found.');
      }

      const teacherId = String(teacherRow.teacher_id).trim();
      const collegeId = String(teacherRow.college_id).trim();

      const allTeacherAssignments = db
        .prepare(`
          SELECT
            ta.assignment_id, ta.subject_id, ta.class_id, ta.academic_session, ta.section_name, ta.is_active,
            sub.subject_code, sub.subject_name, sub.default_max_marks, sub.default_pass_marks, sub.grading_mode,
            cls.class_code, cls.class_name, cls.year_level
          FROM Teacher_Assignments ta
          LEFT JOIN Subjects sub ON sub.subject_id = ta.subject_id
          LEFT JOIN Classes cls ON cls.class_id = ta.class_id
          WHERE TRIM(ta.teacher_id) = TRIM(?) AND TRIM(ta.college_id) = TRIM(?)
          ORDER BY cls.year_level ASC, cls.class_name ASC, sub.subject_name ASC
        `)
        .all(teacherId, collegeId) as Array<Record<string, unknown>>;
      const assignments = allTeacherAssignments.filter((a) => Number(a.is_active) === 1);
      const inactiveAssignmentsCount = allTeacherAssignments.length - assignments.length;

      const assignedClassesMap = new Map<string, { class_id: string; class_code: string; class_name: string; year_level: 1 | 2 }>();
      const assignedSubjectsMap = new Map<string, { subject_id: string; subject_code: string; subject_name: string }>();
      for (const a of assignments) {
        const cid = String(a.class_id);
        const sid = String(a.subject_id);
        if (!assignedClassesMap.has(cid)) {
          assignedClassesMap.set(cid, {
            class_id: cid,
            class_code: String(a.class_code || ''),
            class_name: String(a.class_name || cid),
            year_level: Number(a.year_level) === 2 ? 2 : 1,
          });
        }
        if (!assignedSubjectsMap.has(sid)) {
          assignedSubjectsMap.set(sid, {
            subject_id: sid,
            subject_code: String(a.subject_code || ''),
            subject_name: String(a.subject_name || sid),
          });
        }
      }

      const nonDraftExams = db
        .prepare("SELECT * FROM Examinations WHERE status != 'DRAFT' ORDER BY created_at DESC")
        .all() as Array<Record<string, unknown>>;
      const activeExams = nonDraftExams.filter((e) => e.status === 'ACTIVE');
      const previousExams = nonDraftExams.filter((e) => e.status !== 'ACTIVE');

      const examSubjects = db
        .prepare('SELECT * FROM Exam_Subjects')
        .all() as Array<Record<string, unknown>>;
      const examSubjectMap = new Map<string, Record<string, unknown>>();
      const disabledExamSubjectKeys = new Set<string>();
      for (const es of examSubjects) {
        const key = `${String(es.exam_id).trim()}::${String(es.class_id).trim()}::${String(es.subject_id).trim()}`;
        if (Number(es.is_enabled) === 1) {
          examSubjectMap.set(key, es);
        } else {
          disabledExamSubjectKeys.add(key);
        }
      }

      const submissions = db
        .prepare('SELECT * FROM Teacher_Submissions WHERE teacher_id = ? AND college_id = ? ORDER BY updated_at DESC')
        .all(teacherId, collegeId) as Array<Record<string, unknown>>;
      const subByAssignment = new Map<string, Record<string, unknown>>();
      const subByKey = new Map<string, Record<string, unknown>>();
      for (const s of submissions) {
        if (s.assignment_id) {
          subByAssignment.set(`${s.exam_id}::${s.assignment_id}`, s);
        } else {
          subByKey.set(`${s.exam_id}::${s.class_id}::${s.subject_id}`, s);
        }
      }

      // Batch-load registrations, active students, exclusions, and entered result counts.
      const exclusionsMap = readRosterExclusionsMap(db);
      const allCollegeRegistrations = db
        .prepare(
          'SELECT exam_id, class_id, subject_id, student_id, is_eligible FROM Student_Exam_Registrations WHERE college_id = ?'
        )
        .all(collegeId) as Array<{
          exam_id: string;
          class_id: string;
          subject_id: string;
          student_id: string;
          is_eligible: number;
        }>;
      const regsByScopeKey = new Map<string, { hasRows: boolean; eligibleIds: Set<string> }>();
      for (const r of allCollegeRegistrations) {
        const key = `${r.exam_id}::${r.class_id}::${r.subject_id}`;
        let bucket = regsByScopeKey.get(key);
        if (!bucket) {
          bucket = { hasRows: true, eligibleIds: new Set<string>() };
          regsByScopeKey.set(key, bucket);
        }
        if (Number(r.is_eligible) === 1) {
          bucket.eligibleIds.add(String(r.student_id));
        }
      }

      const allCollegeStudents = db
        .prepare('SELECT student_id, class_id, section_name, enrolled_subject_ids FROM Students WHERE college_id = ? AND is_active = 1')
        .all(collegeId) as Array<{
          student_id: string;
          class_id: string;
          section_name: string;
          enrolled_subject_ids: string;
        }>;
      const studentsByClass = new Map<
        string,
        Array<{ student_id: string; section_norm: string; subjectTokens: string[] }>
      >();
      for (const s of allCollegeStudents) {
        const subjectTokens = parseEnrolledSubjectTokensLocal(s.enrolled_subject_ids);
        const clsId = String(s.class_id).trim();
        const clsList = studentsByClass.get(clsId) || [];
        clsList.push({
          student_id: String(s.student_id).trim(),
          section_norm: normalizeSectionTokenLocal(s.section_name),
          subjectTokens,
        });
        studentsByClass.set(clsId, clsList);
      }

      const enteredCountRows = db
        .prepare(
          'SELECT exam_id, class_id, subject_id, student_id, submission_id FROM Result_Entries WHERE college_id = ? AND teacher_id = ?'
        )
        .all(collegeId, teacherId) as Array<{
          exam_id: string;
          class_id: string;
          subject_id: string;
          student_id: string;
          submission_id?: string | null;
        }>;
      const enteredStudentsBySubId = new Map<string, Set<string>>();
      const enteredStudentsByKey = new Map<string, Set<string>>();
      for (const row of enteredCountRows) {
        const subId = String(row.submission_id || '').trim();
        if (subId) {
          let subSet = enteredStudentsBySubId.get(subId);
          if (!subSet) {
            subSet = new Set<string>();
            enteredStudentsBySubId.set(subId, subSet);
          }
          subSet.add(String(row.student_id));
        } else {
          const k = `${row.exam_id}::${row.class_id}::${row.subject_id}`;
          let set = enteredStudentsByKey.get(k);
          if (!set) {
            set = new Set<string>();
            enteredStudentsByKey.set(k, set);
          }
          set.add(String(row.student_id));
        }
      }

      const getEligibleStudentsForCard = (
        examId: string,
        classId: string,
        subjectId: string,
        subjectCode: string,
        assignmentId: string,
        assignmentSection: unknown
      ): Set<string> => {
        const clsStudents = studentsByClass.get(String(classId).trim()) || [];
        const hiddenEntry = assignmentId ? exclusionsMap[assignmentId] : undefined;
        const hiddenSet = new Set(
          Array.isArray(hiddenEntry?.hidden_student_ids)
            ? hiddenEntry!.hidden_student_ids.map(String).filter(Boolean)
            : []
        );
        const aSec = normalizeSectionTokenLocal(assignmentSection);
        const regBucket = examId ? regsByScopeKey.get(`${examId}::${classId}::${subjectId}`) : undefined;
        const useRegistrations = Boolean(regBucket && regBucket.hasRows && regBucket.eligibleIds.size > 0);
        const eligibleIds = new Set<string>();
        for (const s of clsStudents) {
          if (hiddenSet.has(s.student_id)) continue;
          if (aSec && s.section_norm !== aSec) continue;
          if (useRegistrations) {
            if (regBucket!.eligibleIds.has(s.student_id)) eligibleIds.add(s.student_id);
          } else if (matchesEnrolledSubjectLocal(s.subjectTokens, subjectId, subjectCode)) {
            eligibleIds.add(s.student_id);
          }
        }
        return eligibleIds;
      };

      const buildSheetCard = (exam: Record<string, unknown>, a: Record<string, unknown>, es: Record<string, unknown>) => {
        const examId = String(exam.exam_id).trim();
        const classId = String(a.class_id).trim();
        const subjectId = String(a.subject_id).trim();
        const subjectCode = String(a.subject_code || '').trim();
        const assignmentId = String(a.assignment_id).trim();
        const sub =
          subByAssignment.get(`${examId}::${assignmentId}`) ||
          subByKey.get(`${examId}::${classId}::${subjectId}`);
        const status = (sub ? String(sub.status) : 'NOT_STARTED') as
          | 'NOT_STARTED'
          | 'DRAFT'
          | 'SUBMITTED'
          | 'RETURNED'
          | 'APPROVED';
        const eligibleSet = getEligibleStudentsForCard(
          examId,
          classId,
          subjectId,
          subjectCode,
          assignmentId,
          a.section_name
        );
        const subId = sub ? String(sub.submission_id || '').trim() : '';
        const enteredSet =
          (subId ? enteredStudentsBySubId.get(subId) : undefined) ||
          enteredStudentsByKey.get(`${examId}::${classId}::${subjectId}`);
        let enteredCount = 0;
        if (enteredSet) {
          for (const sid of eligibleSet) {
            if (enteredSet.has(sid)) enteredCount += 1;
          }
        }
        const eligibleCount = eligibleSet.size;

        let isReadonly = false;
        let readonlyReason: string | null = null;
        if (exam.status !== 'ACTIVE') {
          isReadonly = true;
          readonlyReason = `Examination status is ${exam.status}.`;
        } else if (status === 'APPROVED') {
          isReadonly = true;
          readonlyReason = 'Approved by College Controller (read-only unless reopened).';
        } else if (status === 'SUBMITTED') {
          isReadonly = true;
          readonlyReason = 'Submitted and awaiting College Controller review.';
        }

        const useLiveTotal = !sub || status === 'NOT_STARTED' || status === 'DRAFT' || status === 'RETURNED';

        return {
          assignment_id: assignmentId,
          exam_id: examId,
          exam_code: String(exam.exam_code),
          exam_title: String(exam.exam_title),
          exam_type: String(exam.exam_type),
          exam_status: String(exam.status),
          submission_deadline: String(exam.submission_deadline || ''),
          academic_session: String(a.academic_session || exam.academic_session || ''),
          class_id: classId,
          class_code: String(a.class_code || ''),
          class_name: String(a.class_name || classId),
          year_level: (Number(a.year_level) === 2 ? 2 : 1) as 1 | 2,
          subject_id: subjectId,
          subject_code: subjectCode,
          subject_name: String(a.subject_name || subjectId),
          section_name: String(a.section_name || ''),
          grading_mode: (String(es.grading_mode || a.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS') as
            | 'MARKS'
            | 'PASS_FAIL',
          max_marks:
            es.max_marks !== null && es.max_marks !== undefined && String(es.max_marks).trim() !== '' && Number.isFinite(Number(es.max_marks))
              ? Number(es.max_marks)
              : a.default_max_marks !== null && a.default_max_marks !== undefined && Number.isFinite(Number(a.default_max_marks))
                ? Number(a.default_max_marks)
                : 100,
          pass_marks:
            es.pass_marks !== null && es.pass_marks !== undefined && String(es.pass_marks).trim() !== '' && Number.isFinite(Number(es.pass_marks))
              ? Number(es.pass_marks)
              : a.default_pass_marks !== null && a.default_pass_marks !== undefined && Number.isFinite(Number(a.default_pass_marks))
                ? Number(a.default_pass_marks)
                : 33,
          student_count: eligibleCount,
          submission_id: sub ? String(sub.submission_id) : null,
          status,
          workflow_status: mapTeacherWorkflowStatus(sub ? String(sub.workflow_status || sub.status) : 'DRAFT'),
          total_students: useLiveTotal ? eligibleCount : Number(sub!.total_students || eligibleCount),
          entered_count: enteredCount,
          appeared_count: sub ? Number(sub.appeared_count || 0) : 0,
          absent_count: sub ? Number(sub.absent_count || 0) : 0,
          passed_count: sub ? Number(sub.passed_count || 0) : 0,
          failed_count: sub ? Number(sub.failed_count || 0) : 0,
          pass_percentage: sub ? Number(sub.pass_percentage || 0) : 0,
          submitted_at: sub && sub.submitted_at ? String(sub.submitted_at) : null,
          reviewed_at: sub && sub.reviewed_at ? String(sub.reviewed_at) : null,
          controller_remarks: sub ? String(sub.controller_remarks || '') : '',
          version_no: sub ? Number(sub.version_no || 1) : 0,
          updated_at: sub && sub.updated_at ? String(sub.updated_at) : null,
          is_readonly: isReadonly,
          readonly_reason: readonlyReason,
        };
      };

      const activeSheets: Array<ReturnType<typeof buildSheetCard>> = [];
      for (const exam of activeExams) {
        const eid = String(exam.exam_id).trim();
        for (const a of assignments) {
          const esKey = `${eid}::${String(a.class_id).trim()}::${String(a.subject_id).trim()}`;
          if (disabledExamSubjectKeys.has(esKey)) continue;
          // Use Exam_Subjects config when present; otherwise fall back to master Subject defaults
          // so custom or newly assigned classes/subjects are never hidden from teachers.
          const es = examSubjectMap.get(esKey) || {
            grading_mode: a.grading_mode || 'MARKS',
            max_marks: a.default_max_marks,
            pass_marks: a.default_pass_marks,
          };
          activeSheets.push(buildSheetCard(exam, a, es));
        }
      }

      // Batch-load Class & Subject metadata maps for historical fallback lookups.
      const allClassesMeta = db
        .prepare('SELECT class_id, class_code, class_name, year_level FROM Classes')
        .all() as Array<{ class_id: string; class_code?: string; class_name?: string; year_level?: number }>;
      const classMetaById = new Map(allClassesMeta.map((c) => [c.class_id, c]));
      const allSubjectsMeta = db
        .prepare('SELECT subject_id, subject_code, subject_name, default_max_marks, default_pass_marks, grading_mode FROM Subjects')
        .all() as Array<{
          subject_id: string;
          subject_code?: string;
          subject_name?: string;
          default_max_marks?: number;
          default_pass_marks?: number;
          grading_mode?: string;
        }>;
      const subjectMetaById = new Map(allSubjectsMeta.map((s) => [s.subject_id, s]));

      // History covers all existing teacher submissions (both active and previous exams) plus previous-exam assigned sheets
      const historyMap = new Map<string, ReturnType<typeof buildSheetCard>>();
      for (const s of submissions) {
        const exam = nonDraftExams.find((e) => String(e.exam_id) === String(s.exam_id));
        if (!exam) continue;
        const clsMeta = classMetaById.get(String(s.class_id));
        const subMeta = subjectMetaById.get(String(s.subject_id));
        const a = assignments.find((x) => String(x.assignment_id) === String(s.assignment_id)) || {
          assignment_id: String(s.assignment_id || ''),
          class_id: String(s.class_id),
          subject_id: String(s.subject_id),
          academic_session: String(exam.academic_session || ''),
          section_name: '',
          class_code: clsMeta?.class_code || '',
          class_name: clsMeta?.class_name || String(s.class_id),
          year_level: clsMeta?.year_level || 1,
          subject_code: subMeta?.subject_code || '',
          subject_name: subMeta?.subject_name || String(s.subject_id),
        };
        const es = examSubjectMap.get(`${s.exam_id}::${s.class_id}::${s.subject_id}`) || {
          grading_mode: subMeta?.grading_mode || 'MARKS',
          max_marks: Number.isFinite(Number(subMeta?.default_max_marks)) ? Number(subMeta?.default_max_marks) : 100,
          pass_marks: Number.isFinite(Number(subMeta?.default_pass_marks)) ? Number(subMeta?.default_pass_marks) : 33,
        };
        const historyScope = String(a.assignment_id || '').trim() || String(s.submission_id || '').trim();
        const historyKey = historyScope
          ? `${s.exam_id}::${historyScope}`
          : `${s.exam_id}::${s.class_id}::${s.subject_id}`;
        historyMap.set(historyKey, buildSheetCard(exam, a, es));
      }
      for (const exam of previousExams) {
        for (const a of assignments) {
          const esKey = `${exam.exam_id}::${a.class_id}::${a.subject_id}`;
          const historyKey = `${exam.exam_id}::${String(a.assignment_id || '').trim() || `${a.class_id}::${a.subject_id}`}`;
          const es = examSubjectMap.get(esKey);
          if (es && !historyMap.has(historyKey)) {
            historyMap.set(historyKey, buildSheetCard(exam, a, es));
          }
        }
      }

      const feed = getNotificationsFeedForUser(
        db,
        auth.sanitized,
        { limit: 12 },
        { writeNotification, getSettingValue }
      );
      const notifications = feed.items;

      return {
        profile: {
          teacher_id: teacherId,
          user_id: String(teacherRow.user_id),
          college_id: collegeId,
          college_code: String(teacherRow.college_code || ''),
          college_name: String(teacherRow.college_name || ''),
          tehsil: String(teacherRow.tehsil || 'Sargodha'),
          username: String(teacherRow.username),
          full_name: String(teacherRow.full_name),
          email: String(teacherRow.email || ''),
          phone: String(teacherRow.user_phone || teacherRow.phone || ''),
          employee_code: String(teacherRow.employee_code || ''),
          designation: String(teacherRow.designation || 'Lecturer'),
          department: String(teacherRow.department || ''),
          qualification: String(teacherRow.qualification || ''),
          is_active: Number(teacherRow.user_active) === 1 && Number(teacherRow.is_active) === 1,
          must_change_password: Number(teacherRow.must_change_password) === 1,
          last_login_at: teacherRow.last_login_at ? String(teacherRow.last_login_at) : null,
          inactive_assignments_count: inactiveAssignmentsCount,
          assigned_classes: Array.from(assignedClassesMap.values()),
          assigned_subjects: Array.from(assignedSubjectsMap.values()),
          assignments: assignments.map((a) => ({
            assignment_id: String(a.assignment_id).trim(),
            subject_id: String(a.subject_id).trim(),
            subject_code: String(a.subject_code || '').trim(),
            subject_name: String(a.subject_name || a.subject_id),
            class_id: String(a.class_id).trim(),
            class_name: String(a.class_name || a.class_id),
            year_level: (Number(a.year_level) === 2 ? 2 : 1) as 1 | 2,
            academic_session: String(a.academic_session || ''),
            section_name: String(a.section_name || ''),
            student_count: getEligibleStudentsForCard(
              '',
              String(a.class_id).trim(),
              String(a.subject_id).trim(),
              String(a.subject_code || '').trim(),
              String(a.assignment_id).trim(),
              a.section_name
            ).size,
            is_active: true,
          })),
        },
        metrics: {
          total_assigned_classes: assignedClassesMap.size,
          total_assigned_subjects: assignedSubjectsMap.size,
          active_examinations: activeExams.length,
          pending_entries: activeSheets.filter((s) => s.status === 'NOT_STARTED' || s.status === 'DRAFT').length,
          submitted_results: activeSheets.filter((s) => s.status === 'SUBMITTED').length,
          returned_results: activeSheets.filter((s) => s.status === 'RETURNED').length,
          approved_results: activeSheets.filter((s) => s.status === 'APPROVED').length,
        },
        active_exams: activeExams.map((e) => ({
          exam_id: String(e.exam_id),
          exam_code: String(e.exam_code),
          exam_title: String(e.exam_title),
          exam_type: String(e.exam_type),
          academic_session: String(e.academic_session),
          start_date: String(e.start_date || ''),
          end_date: String(e.end_date || ''),
          submission_deadline: String(e.submission_deadline || ''),
          status: String(e.status),
        })),
        previous_exams: previousExams.map((e) => ({
          exam_id: String(e.exam_id),
          exam_code: String(e.exam_code),
          exam_title: String(e.exam_title),
          exam_type: String(e.exam_type),
          academic_session: String(e.academic_session),
          start_date: String(e.start_date || ''),
          end_date: String(e.end_date || ''),
          submission_deadline: String(e.submission_deadline || ''),
          status: String(e.status),
        })),
        active_sheets: activeSheets,
        history_submissions: Array.from(historyMap.values()),
        notifications: notifications.map((n) => ({
          ...n,
          is_read: Number(n.is_read) === 1,
        })),
      };
    }

    case 'teacher.portal.sheet': {
      const auth = requireSession(db, token, ['TEACHER']);
      const teacherRow = db
        .prepare('SELECT * FROM Teachers WHERE TRIM(user_id) = TRIM(?) ORDER BY is_active DESC, created_at DESC LIMIT 1')
        .get(auth.sanitized.user_id) as Record<string, unknown> | undefined;
      if (!teacherRow) throw new Error('FORBIDDEN: Teacher profile not found.');

      const ownTeacherId = String(teacherRow.teacher_id).trim();
      const collegeId = String(teacherRow.college_id).trim();
      const submissionIdParam = String(payload.submission_id || '').trim();
      const assignmentIdParam = String(payload.assignment_id || '').trim();
      let examId = String(payload.exam_id || '').trim();
      let classId = String(payload.class_id || '').trim();
      let subjectId = String(payload.subject_id || '').trim();
      let assignmentId = assignmentIdParam;

      let existingSub: Record<string, unknown> | undefined;
      if (submissionIdParam) {
        existingSub = db
          .prepare('SELECT * FROM Teacher_Submissions WHERE submission_id = ?')
          .get(submissionIdParam) as Record<string, unknown> | undefined;
        if (!existingSub) throw new Error('NOT_FOUND: Teacher submission not found.');
        if (String(existingSub.teacher_id) !== ownTeacherId || String(existingSub.college_id) !== collegeId) {
          throw new Error('FORBIDDEN: You can only access your own result submissions.');
        }
        examId = String(existingSub.exam_id);
        classId = String(existingSub.class_id);
        subjectId = String(existingSub.subject_id);
        assignmentId = String(existingSub.assignment_id || '');
      } else {
        if (!examId) throw new Error('VALIDATION: Examination ID is required.');
        if (assignmentId) {
          const asn = db
            .prepare('SELECT * FROM Teacher_Assignments WHERE assignment_id = ?')
            .get(assignmentId) as Record<string, unknown> | undefined;
          if (!asn) throw new Error('FORBIDDEN: Assigned subject sheet not found.');
          if (String(asn.teacher_id) !== ownTeacherId || String(asn.college_id) !== collegeId || Number(asn.is_active) !== 1) {
            throw new Error('FORBIDDEN: You are not authorized to access this subject assignment.');
          }
          classId = String(asn.class_id);
          subjectId = String(asn.subject_id);
        } else {
          if (!classId || !subjectId) {
            throw new Error('VALIDATION: Assignment ID or Class & Subject are required.');
          }
          const asn = db
            .prepare(
              'SELECT * FROM Teacher_Assignments WHERE teacher_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? AND is_active = 1 LIMIT 1'
            )
            .get(ownTeacherId, collegeId, classId, subjectId) as Record<string, unknown> | undefined;
          if (!asn) {
            throw new Error('FORBIDDEN: You are not assigned to this class and subject.');
          }
          assignmentId = String(asn.assignment_id);
        }

        existingSub =
          (assignmentId
            ? (db
                .prepare(
                  'SELECT * FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ? AND assignment_id = ?'
                )
                .get(examId, collegeId, assignmentId) as Record<string, unknown> | undefined)
            : undefined) ||
          (db
            .prepare(
              "SELECT * FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ? AND teacher_id = ? AND class_id = ? AND subject_id = ? AND (assignment_id = '' OR assignment_id IS NULL)"
            )
            .get(examId, collegeId, ownTeacherId, classId, subjectId) as Record<string, unknown> | undefined);
      }

      const exam = checkExamPermissionLocal(auth.sanitized, examId, 'READ');
      const examSubAny = db
        .prepare('SELECT * FROM Exam_Subjects WHERE exam_id = ? AND class_id = ? AND subject_id = ? LIMIT 1')
        .get(examId, classId, subjectId) as Record<string, unknown> | undefined;
      const examSub = examSubAny && Number(examSubAny.is_enabled) === 1 ? examSubAny : undefined;
      if (examSubAny && !examSub && !existingSub) {
        throw new Error('FORBIDDEN: This subject and class are disabled for the selected examination.');
      }
      if (!examSub && !existingSub && exam.status !== 'ACTIVE') {
        throw new Error('FORBIDDEN: This subject and class are not configured for the selected examination.');
      }

      const cls = db.prepare('SELECT * FROM Classes WHERE class_id = ?').get(classId) as Record<string, unknown> | undefined;
      const sub = db.prepare('SELECT * FROM Subjects WHERE subject_id = ?').get(subjectId) as Record<string, unknown> | undefined;
      const asnRow = assignmentId
        ? (db.prepare('SELECT * FROM Teacher_Assignments WHERE assignment_id = ?').get(assignmentId) as Record<string, unknown> | undefined)
        : undefined;

      const gradingMode: 'MARKS' | 'PASS_FAIL' =
        String(examSub?.grading_mode || sub?.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS';
      const maxMarks =
        examSub?.max_marks !== null && examSub?.max_marks !== undefined && String(examSub.max_marks).trim() !== '' && Number.isFinite(Number(examSub.max_marks))
          ? Number(examSub.max_marks)
          : sub?.default_max_marks !== null && sub?.default_max_marks !== undefined && Number.isFinite(Number(sub.default_max_marks))
            ? Number(sub.default_max_marks)
            : 100;
      const passMarks =
        examSub?.pass_marks !== null && examSub?.pass_marks !== undefined && String(examSub.pass_marks).trim() !== '' && Number.isFinite(Number(examSub.pass_marks))
          ? Number(examSub.pass_marks)
          : sub?.default_pass_marks !== null && sub?.default_pass_marks !== undefined && Number.isFinite(Number(sub.default_pass_marks))
            ? Number(sub.default_pass_marks)
            : 33;

      const regRows = db
        .prepare(
          'SELECT student_id, is_eligible FROM Student_Exam_Registrations WHERE exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ?'
        )
        .all(examId, collegeId, classId, subjectId) as Array<{ student_id: string; is_eligible: number }>;
      const hasRegistrations = regRows.length > 0;
      const eligibleRegSet = new Set(regRows.filter((r) => Number(r.is_eligible) === 1).map((r) => r.student_id));

      const allClassStudents = db
        .prepare(
          'SELECT student_id, roll_no, registration_no, student_name, father_name, section_name, enrolled_subject_ids FROM Students WHERE college_id = ? AND class_id = ? AND is_active = 1 ORDER BY roll_no ASC'
        )
        .all(collegeId, classId) as Array<Record<string, unknown>>;

      const eligibleStudents = filterStudentsForAssignment(db, allClassStudents, {
        hasRegistrations,
        eligibleRegSet,
        subjectId,
        subjectCode: String(sub?.subject_code || ''),
        assignmentId,
        assignmentSection: asnRow?.section_name,
      });

      const currentSubId = existingSub ? String(existingSub.submission_id || '').trim() : '';
      const savedEntries = currentSubId
        ? (db
            .prepare(
              "SELECT result_id, student_id, marks_obtained, is_absent, computed_status, teacher_remark, submission_id, updated_at FROM Result_Entries WHERE submission_id = ? OR (exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? AND teacher_id = ? AND (submission_id IS NULL OR TRIM(submission_id) = ''))"
            )
            .all(currentSubId, examId, collegeId, classId, subjectId, ownTeacherId) as Array<Record<string, unknown>>)
        : (db
            .prepare(
              "SELECT result_id, student_id, marks_obtained, is_absent, computed_status, teacher_remark, submission_id, updated_at FROM Result_Entries WHERE exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? AND teacher_id = ? AND (submission_id IS NULL OR TRIM(submission_id) = '')"
            )
            .all(examId, collegeId, classId, subjectId, ownTeacherId) as Array<Record<string, unknown>>);
      const entryByStudent = new Map<string, Record<string, unknown>>();
      // Legacy blank-submission_id rows first so explicit currentSubId rows always win.
      for (const e of savedEntries) {
        if (!String(e.submission_id || '').trim()) {
          entryByStudent.set(String(e.student_id), e);
        }
      }
      for (const e of savedEntries) {
        if (currentSubId && String(e.submission_id || '').trim() === currentSubId) {
          entryByStudent.set(String(e.student_id), e);
        }
      }

      const mappedStudents = eligibleStudents.map((st) => {
        const sid = String(st.student_id);
        const entry = entryByStudent.get(sid);
        const isAbsent = entry ? Number(entry.is_absent) === 1 : false;
        const status = entry
          ? (String(entry.computed_status) as 'PASS' | 'FAIL' | 'ABSENT')
          : 'PENDING';
        return {
          student_id: sid,
          roll_no: String(st.roll_no),
          registration_no: String(st.registration_no || ''),
          student_name: String(st.student_name),
          father_name: String(st.father_name || ''),
          section_name: String(st.section_name || ''),
          result_id: entry ? String(entry.result_id) : null,
          marks_obtained: entry && entry.marks_obtained !== null && entry.marks_obtained !== undefined ? Number(entry.marks_obtained) : null,
          is_absent: isAbsent,
          computed_status: status as 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING',
          teacher_remark: entry ? String(entry.teacher_remark || '') : '',
          updated_at: entry ? String(entry.updated_at) : null,
        };
      });

      const enteredRows = mappedStudents.filter((s) => s.computed_status !== 'PENDING');
      const absentCount = enteredRows.filter((s) => s.computed_status === 'ABSENT').length;
      const passedCount = enteredRows.filter((s) => s.computed_status === 'PASS').length;
      const failedCount = enteredRows.filter((s) => s.computed_status === 'FAIL').length;
      const appearedCount = enteredRows.length - absentCount;
      const passPercentage = appearedCount > 0 ? Number(((passedCount / appearedCount) * 100).toFixed(2)) : 0;

      const subStatus = (existingSub ? String(existingSub.status) : 'NOT_STARTED') as
        | 'NOT_STARTED'
        | 'DRAFT'
        | 'SUBMITTED'
        | 'RETURNED'
        | 'APPROVED';

      let isReadonly = false;
      let readonlyReason: string | null = null;
      if (exam.status !== 'ACTIVE') {
        isReadonly = true;
        readonlyReason = `Examination status is ${exam.status}; marks cannot be modified.`;
      } else if (subStatus === 'APPROVED') {
        isReadonly = true;
        readonlyReason = 'Approved by College Controller. Read-only unless formally reopened by the Controller.';
      } else if (subStatus === 'SUBMITTED') {
        isReadonly = true;
        readonlyReason = 'Submitted to College Controller for verification.';
      }

      return {
        exam: {
          exam_id: examId,
          exam_code: String(exam.exam_code),
          exam_title: String(exam.exam_title),
          exam_type: String(exam.exam_type),
          academic_session: String(exam.academic_session),
          status: String(exam.status),
          submission_deadline: String(exam.submission_deadline || ''),
        },
        assignment: {
          assignment_id: assignmentId,
          teacher_id: ownTeacherId,
          college_id: collegeId,
          class_id: classId,
          class_code: String(cls?.class_code || ''),
          class_name: String(cls?.class_name || classId),
          year_level: (Number(cls?.year_level) === 2 ? 2 : 1) as 1 | 2,
          subject_id: subjectId,
          subject_code: String(sub?.subject_code || ''),
          subject_name: String(sub?.subject_name || subjectId),
          section_name: String(asnRow?.section_name || ''),
        },
        config: {
          grading_mode: gradingMode,
          max_marks: maxMarks,
          pass_marks: passMarks,
        },
        submission: {
          submission_id: existingSub ? String(existingSub.submission_id) : null,
          status: subStatus,
          workflow_status: mapTeacherWorkflowStatus(
            existingSub ? String(existingSub.workflow_status || existingSub.status) : 'DRAFT'
          ),
          submitted_at: existingSub && existingSub.submitted_at ? String(existingSub.submitted_at) : null,
          reviewed_at: existingSub && existingSub.reviewed_at ? String(existingSub.reviewed_at) : null,
          controller_remarks: existingSub ? String(existingSub.controller_remarks || '') : '',
          version_no: existingSub ? Number(existingSub.version_no || 1) : 0,
          is_readonly: isReadonly,
          readonly_reason: readonlyReason,
        },
        stats: {
          total_students: mappedStudents.length,
          entered_count: enteredRows.length,
          appeared_count: appearedCount,
          absent_count: absentCount,
          passed_count: passedCount,
          failed_count: failedCount,
          pass_percentage: passPercentage,
        },
        students: mappedStudents,
      };
    }

    case 'teacher.portal.saveDraft':
    case 'teacher.portal.submit': {
      const mode: 'DRAFT' | 'SUBMIT' = action === 'teacher.portal.submit' ? 'SUBMIT' : 'DRAFT';
      const auth = requireSession(db, token, ['TEACHER']);
      const teacherRow = db
        .prepare('SELECT * FROM Teachers WHERE TRIM(user_id) = TRIM(?) ORDER BY is_active DESC, created_at DESC LIMIT 1')
        .get(auth.sanitized.user_id) as Record<string, unknown> | undefined;
      if (!teacherRow) throw new Error('FORBIDDEN: Teacher profile not found.');

      const ownTeacherId = String(teacherRow.teacher_id).trim();
      const collegeId = String(teacherRow.college_id).trim();
      const examId = String(payload.exam_id || '').trim();
      let assignmentId = String(payload.assignment_id || '').trim();
      let classId = String(payload.class_id || '').trim();
      let subjectId = String(payload.subject_id || '').trim();

      if (!examId) throw new Error('VALIDATION: Examination ID is required.');
      const exam = checkExamPermissionLocal(auth.sanitized, examId, 'WRITE');

      let asn: Record<string, unknown> | undefined;
      if (assignmentId) {
        asn = db.prepare('SELECT * FROM Teacher_Assignments WHERE assignment_id = ?').get(assignmentId) as
          | Record<string, unknown>
          | undefined;
        if (!asn) throw new Error('FORBIDDEN: Teacher assignment not found.');
        if (String(asn.teacher_id) !== ownTeacherId || String(asn.college_id) !== collegeId || Number(asn.is_active) !== 1) {
          throw new Error('FORBIDDEN: You are not assigned to this subject and class.');
        }
        classId = String(asn.class_id);
        subjectId = String(asn.subject_id);
      } else {
        if (!classId || !subjectId) {
          throw new Error('VALIDATION: assignment_id or class_id and subject_id are required.');
        }
        asn = db
          .prepare(
            'SELECT * FROM Teacher_Assignments WHERE teacher_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? AND is_active = 1 LIMIT 1'
          )
          .get(ownTeacherId, collegeId, classId, subjectId) as Record<string, unknown> | undefined;
        if (!asn) {
          throw new Error('FORBIDDEN: You are not assigned to this class and subject.');
        }
        assignmentId = String(asn.assignment_id);
      }

      const examSubAny = db
        .prepare('SELECT * FROM Exam_Subjects WHERE exam_id = ? AND class_id = ? AND subject_id = ? LIMIT 1')
        .get(examId, classId, subjectId) as Record<string, unknown> | undefined;
      if (examSubAny && Number(examSubAny.is_enabled) !== 1) {
        throw new Error('FORBIDDEN: This subject and class are disabled in the selected examination.');
      }
      const examSub = examSubAny && Number(examSubAny.is_enabled) === 1 ? examSubAny : undefined;

      const existingSub =
        (assignmentId
          ? (db
              .prepare(
                'SELECT * FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ? AND assignment_id = ?'
              )
              .get(examId, collegeId, assignmentId) as Record<string, unknown> | undefined)
          : undefined) ||
        (db
          .prepare(
            "SELECT * FROM Teacher_Submissions WHERE exam_id = ? AND college_id = ? AND teacher_id = ? AND class_id = ? AND subject_id = ? AND (assignment_id = '' OR assignment_id IS NULL)"
          )
          .get(examId, collegeId, ownTeacherId, classId, subjectId) as Record<string, unknown> | undefined);

      if (existingSub) {
        if (String(existingSub.status) === 'APPROVED') {
          throw new Error('FORBIDDEN: Approved results are read-only unless formally reopened by the College Controller.');
        }
        if (String(existingSub.status) === 'SUBMITTED') {
          throw new Error('FORBIDDEN: Submitted results are locked for Controller review unless returned or reopened.');
        }
      }

      const subRow = db.prepare('SELECT subject_code, default_max_marks, default_pass_marks, grading_mode FROM Subjects WHERE subject_id = ?').get(subjectId) as
        | Record<string, unknown>
        | undefined;
      const gradingMode: 'MARKS' | 'PASS_FAIL' =
        String(examSub?.grading_mode || subRow?.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS';
      const maxMarks =
        examSub?.max_marks !== null && examSub?.max_marks !== undefined && String(examSub.max_marks).trim() !== '' && Number.isFinite(Number(examSub.max_marks))
          ? Number(examSub.max_marks)
          : subRow?.default_max_marks !== null && subRow?.default_max_marks !== undefined && Number.isFinite(Number(subRow.default_max_marks))
            ? Number(subRow.default_max_marks)
            : 100;
      const passMarks =
        examSub?.pass_marks !== null && examSub?.pass_marks !== undefined && String(examSub.pass_marks).trim() !== '' && Number.isFinite(Number(examSub.pass_marks))
          ? Number(examSub.pass_marks)
          : subRow?.default_pass_marks !== null && subRow?.default_pass_marks !== undefined && Number.isFinite(Number(subRow.default_pass_marks))
            ? Number(subRow.default_pass_marks)
            : 33;

      const regRows = db
        .prepare(
          'SELECT student_id, is_eligible FROM Student_Exam_Registrations WHERE exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ?'
        )
        .all(examId, collegeId, classId, subjectId) as Array<{ student_id: string; is_eligible: number }>;
      const hasRegistrations = regRows.length > 0;
      const eligibleRegSet = new Set(regRows.filter((r) => Number(r.is_eligible) === 1).map((r) => r.student_id));

      const allClassStudents = db
        .prepare('SELECT * FROM Students WHERE college_id = ? AND class_id = ? AND is_active = 1 ORDER BY roll_no ASC')
        .all(collegeId, classId) as Array<Record<string, unknown>>;

      const eligibleStudents = filterStudentsForAssignment(db, allClassStudents, {
        hasRegistrations,
        eligibleRegSet,
        subjectId,
        subjectCode: String(subRow?.subject_code || ''),
        assignmentId,
        assignmentSection: asn?.section_name,
      });

      const eligibleMap = new Map<string, Record<string, unknown>>();
      for (const st of eligibleStudents) {
        eligibleMap.set(String(st.student_id), st);
      }

      if (eligibleStudents.length === 0) {
        throw new Error('VALIDATION: No eligible students are enrolled for this class and subject.');
      }

      const rawEntries = Array.isArray(payload.entries) ? (payload.entries as Array<Record<string, unknown>>) : [];
      const seenStudentIds = new Set<string>();
      const validRows: Array<{
        student_id: string;
        marks_obtained: number | null;
        is_absent: number;
        computed_status: 'PASS' | 'FAIL' | 'ABSENT';
        teacher_remark: string;
      }> = [];

      for (const raw of rawEntries) {
        const studentId = String(raw.student_id || '').trim();
        if (!studentId) {
          throw new Error('VALIDATION: Student ID is required for every entry.');
        }
        if (seenStudentIds.has(studentId)) {
          throw new Error(`VALIDATION: Duplicate entry detected for student ${studentId}.`);
        }
        seenStudentIds.add(studentId);

        const studentRow = eligibleMap.get(studentId);
        if (!studentRow) {
          throw new Error(
            `FORBIDDEN: Student ${studentId} is not mapped to this college, class, subject, and examination.`
          );
        }
        const rollNo = String(studentRow.roll_no || studentId);
        const teacherRemark = String(raw.teacher_remark || '').trim();
        const isAbsentFlag = Boolean(raw.is_absent) || String(raw.result_status || '').toUpperCase() === 'ABSENT';

        if (gradingMode === 'MARKS') {
          if (isAbsentFlag) {
            validRows.push({
              student_id: studentId,
              marks_obtained: null,
              is_absent: 1,
              computed_status: 'ABSENT',
              teacher_remark: teacherRemark,
            });
          } else if (raw.marks_obtained !== null && raw.marks_obtained !== undefined && String(raw.marks_obtained).trim() !== '') {
            const numericVal = Number(raw.marks_obtained);
            if (!Number.isFinite(numericVal)) {
              throw new Error(`VALIDATION: Invalid numeric marks for Roll #${rollNo}.`);
            }
            if (numericVal < 0) {
              throw new Error(`VALIDATION: Marks cannot be negative (Roll #${rollNo}).`);
            }
            if (numericVal > maxMarks) {
              throw new Error(
                `VALIDATION: Marks (${numericVal}) cannot exceed maximum marks (${maxMarks}) for Roll #${rollNo}.`
              );
            }
            const rounded = Number(numericVal.toFixed(2));
            validRows.push({
              student_id: studentId,
              marks_obtained: rounded,
              is_absent: 0,
              computed_status: rounded >= passMarks ? 'PASS' : 'FAIL',
              teacher_remark: teacherRemark,
            });
          }
        } else {
          const statusInput = String(raw.result_status || '').trim().toUpperCase();
          if (isAbsentFlag) {
            validRows.push({
              student_id: studentId,
              marks_obtained: null,
              is_absent: 1,
              computed_status: 'ABSENT',
              teacher_remark: teacherRemark,
            });
          } else if (statusInput === 'PASS' || statusInput === 'FAIL') {
            validRows.push({
              student_id: studentId,
              marks_obtained: null,
              is_absent: 0,
              computed_status: statusInput,
              teacher_remark: teacherRemark,
            });
          } else if (statusInput && statusInput !== 'PENDING') {
            throw new Error(`VALIDATION: Result must be PASS, FAIL, or ABSENT (Roll #${rollNo}).`);
          }
        }
      }

      if (mode === 'SUBMIT' && validRows.length < eligibleStudents.length) {
        const missingCount = eligibleStudents.length - validRows.length;
        throw new Error(
          `VALIDATION: Cannot submit incomplete sheet. ${missingCount} student(s) still require marks/status or Absent selection.`
        );
      }

      const absentCount = validRows.filter((r) => r.computed_status === 'ABSENT').length;
      const passedCount = validRows.filter((r) => r.computed_status === 'PASS').length;
      const failedCount = validRows.filter((r) => r.computed_status === 'FAIL').length;
      const appearedCount = validRows.length - absentCount;
      const passPercentage = appearedCount > 0 ? Number(((passedCount / appearedCount) * 100).toFixed(2)) : 0;

      const now = new Date().toISOString();
      const submissionId = existingSub ? String(existingSub.submission_id) : `TSUB-${crypto.randomUUID().slice(0, 10)}`;
      const prevVersion = existingSub ? Number(existingSub.version_no || 1) : 1;
      const isResubmission = Boolean(
        existingSub && mode === 'SUBMIT' && (String(existingSub.status) === 'RETURNED' || Boolean(existingSub.submitted_at))
      );
      const nextVersion = isResubmission ? prevVersion + 1 : prevVersion;
      const nextStatus = mode === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
      const nextWorkflowStatus = mapTeacherWorkflowStatus(nextStatus);
      const submittedAt = mode === 'SUBMIT' ? now : existingSub && existingSub.submitted_at ? String(existingSub.submitted_at) : null;
      const existingRemarks = existingSub ? String(existingSub.controller_remarks || '') : '';

      db.exec('BEGIN IMMEDIATE;');
      try {
        if (existingSub) {
          db.prepare(`
            UPDATE Teacher_Submissions
            SET status = ?, workflow_status = ?, total_students = ?, appeared_count = ?, absent_count = ?,
                passed_count = ?, failed_count = ?, pass_percentage = ?, submitted_at = ?,
                controller_remarks = ?, version_no = ?, updated_at = ?
            WHERE submission_id = ?
          `).run(
            nextStatus,
            nextWorkflowStatus,
            eligibleStudents.length,
            appearedCount,
            absentCount,
            passedCount,
            failedCount,
            passPercentage,
            submittedAt,
            existingRemarks,
            nextVersion,
            now,
            submissionId
          );
        } else {
          db.prepare(`
            INSERT INTO Teacher_Submissions (
              submission_id, exam_id, college_id, teacher_id, class_id, subject_id, assignment_id,
              status, workflow_status, total_students, appeared_count, absent_count, passed_count, failed_count, pass_percentage,
              submitted_at, reviewed_by, reviewed_at, controller_remarks, version_no, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, '', ?, ?)
          `).run(
            submissionId,
            examId,
            collegeId,
            ownTeacherId,
            classId,
            subjectId,
            assignmentId,
            nextStatus,
            nextWorkflowStatus,
            eligibleStudents.length,
            appearedCount,
            absentCount,
            passedCount,
            failedCount,
            passPercentage,
            submittedAt,
            nextVersion,
            now
          );
        }

        // Replace only rows belonging to this section's submission (plus legacy un-scoped rows for this sheet's eligible students)
        db.prepare('DELETE FROM Result_Entries WHERE submission_id = ?').run(submissionId);
        if (eligibleStudents.length > 0) {
          const delLegacy = db.prepare(
            "DELETE FROM Result_Entries WHERE exam_id = ? AND college_id = ? AND class_id = ? AND subject_id = ? AND teacher_id = ? AND student_id = ? AND (submission_id IS NULL OR TRIM(submission_id) = '')"
          );
          for (const st of eligibleStudents) {
            delLegacy.run(examId, collegeId, classId, subjectId, ownTeacherId, String(st.student_id));
          }
        }

        const insEntry = db.prepare(`
          INSERT INTO Result_Entries (
            result_id, exam_id, college_id, class_id, subject_id, teacher_id, student_id,
            marks_obtained, max_marks, pass_marks, is_absent, computed_status, teacher_remark,
            submission_id, entered_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const r of validRows) {
          insEntry.run(
            `RES-${crypto.randomUUID().slice(0, 10)}`,
            examId,
            collegeId,
            classId,
            subjectId,
            ownTeacherId,
            r.student_id,
            r.marks_obtained,
            maxMarks,
            passMarks,
            r.is_absent,
            r.computed_status,
            r.teacher_remark,
            submissionId,
            auth.sanitized.user_id,
            now
          );
        }

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      const cls = db.prepare('SELECT class_name FROM Classes WHERE class_id = ?').get(classId) as { class_name?: string } | undefined;
      const sub = db.prepare('SELECT subject_name FROM Subjects WHERE subject_id = ?').get(subjectId) as { subject_name?: string } | undefined;

      if (mode === 'SUBMIT') {
        writeNotification(db, {
          recipient_role: 'COLLEGE_CONTROLLER',
          college_id: collegeId,
          title: `Result ${isResubmission ? 'Resubmitted' : 'Submitted'}: ${sub?.subject_name || subjectId} (${cls?.class_name || classId})`,
          message: `${auth.sanitized.full_name} ${isResubmission ? 'resubmitted' : 'submitted'} ${validRows.length} student result(s) for ${exam.exam_title}. Pass rate: ${passPercentage}%.`,
          category: 'RESULT',
          reference_id: submissionId,
        });
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: collegeId },
        mode === 'SUBMIT'
          ? isResubmission
            ? 'TEACHER_RESULT_RESUBMITTED'
            : 'TEACHER_RESULT_SUBMITTED'
          : 'TEACHER_DRAFT_SAVED',
        'Teacher_Submissions',
        submissionId,
        `${mode === 'SUBMIT' ? (isResubmission ? 'Resubmitted' : 'Submitted') : 'Saved draft for'} ${sub?.subject_name || subjectId} (${cls?.class_name || classId}) - ${validRows.length}/${eligibleStudents.length} students`,
        ipHash,
        {
          remarks:
            mode === 'SUBMIT'
              ? isResubmission
                ? `Corrected and resubmitted v${nextVersion}`
                : `Submitted result sheet v${nextVersion}`
              : 'Saved draft entries',
          workflow_status: nextWorkflowStatus,
          college_id: collegeId,
          exam_id: examId,
        }
      );

      return {
        submission_id: submissionId,
        status: nextStatus,
        workflow_status: nextWorkflowStatus,
        version_no: nextVersion,
        submitted_at: submittedAt,
        stats: {
          total_students: eligibleStudents.length,
          entered_count: validRows.length,
          appeared_count: appearedCount,
          absent_count: absentCount,
          passed_count: passedCount,
          failed_count: failedCount,
          pass_percentage: passPercentage,
        },
      };
    }

    case 'workflow.auditTrail': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
      const requestedCollegeId = payload.college_id ? String(payload.college_id).trim() : null;
      const requestedExamId = payload.exam_id ? String(payload.exam_id).trim() : null;
      const limit = Number(payload.limit || 100);

      if (auth.sanitized.role === 'TEACHER') {
        const teacherRow = db
          .prepare('SELECT teacher_id, college_id FROM Teachers WHERE user_id = ?')
          .get(auth.sanitized.user_id) as { teacher_id: string; college_id: string } | undefined;
        if (!teacherRow) throw new Error('FORBIDDEN: Teacher profile not found.');
        const ownSubIds = (
          db
            .prepare('SELECT submission_id FROM Teacher_Submissions WHERE teacher_id = ? AND college_id = ?')
            .all(teacherRow.teacher_id, teacherRow.college_id) as Array<{ submission_id: string }>
        ).map((r) => r.submission_id);
        return buildWorkflowAuditTrail(db, {
          collegeId: teacherRow.college_id,
          examId: requestedExamId,
          teacherEntityIds: ownSubIds,
          limit,
        });
      }

      if (auth.sanitized.role === 'COLLEGE_CONTROLLER') {
        const scopedCollegeId = enforceCollegeScope(auth.sanitized, requestedCollegeId);
        return buildWorkflowAuditTrail(db, {
          collegeId: scopedCollegeId,
          examId: requestedExamId,
          limit,
        });
      }

      return buildWorkflowAuditTrail(db, {
        collegeId: requestedCollegeId,
        examId: requestedExamId,
        limit,
      });
    }

    case 'public.results.meta': {
      const exams = db
        .prepare(`
          SELECT e.exam_id, e.exam_code, e.exam_title, e.exam_type, e.academic_session, e.status,
            COUNT(DISTINCT CASE WHEN ts.status = 'APPROVED' THEN ts.college_id END) AS published_colleges_count
          FROM Examinations e
          LEFT JOIN Teacher_Submissions ts ON ts.exam_id = e.exam_id
          WHERE e.status != 'DRAFT'
          GROUP BY e.exam_id
          ORDER BY e.created_at DESC
        `)
        .all() as Array<Record<string, unknown>>;

      const colleges = db
        .prepare(
          'SELECT college_id, college_code, college_name, tehsil FROM Colleges WHERE is_active = 1 ORDER BY college_name ASC'
        )
        .all() as Array<Record<string, unknown>>;

      const classes = db
        .prepare(
          'SELECT class_id, class_code, class_name, year_level FROM Classes WHERE is_active = 1 ORDER BY year_level ASC, class_name ASC'
        )
        .all() as Array<Record<string, unknown>>;

      const configuredCodeRows = db
        .prepare("SELECT setting_key, setting_value FROM Settings WHERE setting_key LIKE 'college_result_access_code_%'")
        .all() as Array<{ setting_key: string; setting_value: string }>;
      const configuredCollegeIds = new Set(
        configuredCodeRows
          .filter((r) => Boolean(normalizeResultAccessCode(r.setting_value)))
          .map((r) => String(r.setting_key).replace('college_result_access_code_', ''))
      );

      return {
        exams: exams.map((e) => ({
          exam_id: String(e.exam_id),
          exam_code: String(e.exam_code),
          exam_title: String(e.exam_title),
          exam_type: String(e.exam_type),
          academic_session: String(e.academic_session),
          status: String(e.status),
          published_colleges_count: Number(e.published_colleges_count || 0),
        })),
        colleges: colleges.map((c) => ({
          college_id: String(c.college_id),
          college_code: String(c.college_code),
          college_name: String(c.college_name),
          tehsil: String(c.tehsil || 'Sargodha'),
          result_access_code_configured: configuredCollegeIds.has(String(c.college_id)),
        })),
        classes: classes.map((cl) => ({
          class_id: String(cl.class_id),
          class_code: String(cl.class_code || ''),
          class_name: String(cl.class_name || ''),
          year_level: (Number(cl.year_level) === 2 ? 2 : 1) as 1 | 2,
        })),
      };
    }

    case 'public.results.branding': {
      const collegeId = String(payload.college_id || '').trim();
      if (!collegeId) {
        throw new Error('VALIDATION: College ID is required.');
      }
      return readCollegeBranding(db, collegeId);
    }

    case 'public.results.lookup': {
      const examId = String(payload.exam_id || '').trim();
      const collegeId = String(payload.college_id || '').trim();
      const rollNo = String(payload.roll_no || '').trim();
      const registrationNo = String(payload.registration_no || '').trim();
      const yearLevelRaw = String(payload.year_level || '').trim();
      const yearLevel = yearLevelRaw === '1' || yearLevelRaw === '2' ? Number(yearLevelRaw) : null;
      const filterClassId = String(payload.class_id || '').trim();
      const filterStudentId = String(payload.student_id || '').trim();
      const suppliedAccessCode = normalizeResultAccessCode(payload.access_code);

      if (!examId || !collegeId || (!rollNo && !registrationNo && !filterStudentId)) {
        throw new Error('VALIDATION: Examination, College, and Roll Number (or Registration Number) are required.');
      }

      const exam = db
        .prepare("SELECT exam_id, exam_code, exam_title, exam_type, academic_session, status FROM Examinations WHERE exam_id = ? AND status != 'DRAFT'")
        .get(examId) as Record<string, unknown> | undefined;
      if (!exam) throw new Error('NOT_FOUND: Selected examination is not published or does not exist.');

      const college = db
        .prepare('SELECT college_id, college_code, college_name, tehsil FROM Colleges WHERE college_id = ? AND is_active = 1')
        .get(collegeId) as Record<string, unknown> | undefined;
      if (!college) throw new Error('NOT_FOUND: Selected college was not found.');

      const codeRecord = readCollegeResultAccessCode(db, collegeId);
      if (!codeRecord.is_configured) {
        throw new Error(
          'FORBIDDEN: Online result viewing is locked for this college until your College Controller sets and shares the College Result Access Code.'
        );
      }
      if (!suppliedAccessCode) {
        throw new Error(
          'VALIDATION: College Result Access Code is mandatory to view your result and DMC.'
        );
      }
      if (!timingSafeCodeEqual(suppliedAccessCode, codeRecord.access_code)) {
        throw new Error(
          'FORBIDDEN: Invalid College Result Access Code. Please verify the code shared by your College Controller.'
        );
      }

      const studentConditions = ['st.college_id = ?'];
      const studentParams: Array<string | number> = [collegeId];
      if (filterStudentId) {
        studentConditions.push('st.student_id = ?');
        studentParams.push(filterStudentId);
      } else {
        if (rollNo) {
          studentConditions.push('lower(st.roll_no) = lower(?)');
          studentParams.push(rollNo);
        }
        if (registrationNo) {
          studentConditions.push('lower(st.registration_no) = lower(?)');
          studentParams.push(registrationNo);
        }
        if (yearLevel !== null) {
          studentConditions.push('COALESCE(cls.year_level, 1) = ?');
          studentParams.push(yearLevel);
        }
        if (filterClassId) {
          studentConditions.push('st.class_id = ?');
          studentParams.push(filterClassId);
        }
      }

      const matchedStudents = db
        .prepare(`
          SELECT st.student_id, st.roll_no, st.registration_no, st.student_name, st.father_name,
                 st.class_id, st.section_name, st.is_active, st.updated_at, cls.class_name, cls.year_level
          FROM Students st
          LEFT JOIN Classes cls ON cls.class_id = st.class_id
          WHERE ${studentConditions.join(' AND ')}
          ORDER BY st.is_active DESC, COALESCE(cls.year_level, 1) ASC, cls.class_name ASC, st.updated_at DESC
        `)
        .all(...studentParams) as Array<Record<string, unknown>>;

      if (matchedStudents.length === 0) {
        throw new Error(
          yearLevel || filterClassId
            ? 'NOT_FOUND: No student record matched that Roll Number for the selected Part/Class in this college.'
            : 'NOT_FOUND: No student record matched that Roll Number in the selected college.'
        );
      }

      const fetchApprovedRows = (targetStudentId: string) =>
        db
          .prepare(`
            SELECT
              re.subject_id, re.max_marks, re.pass_marks, re.marks_obtained, re.is_absent, re.computed_status,
              sub.subject_code, sub.subject_name,
              ts.reviewed_at
            FROM Result_Entries re
            INNER JOIN Teacher_Submissions ts
              ON ts.exam_id = re.exam_id
              AND ts.college_id = re.college_id
              AND ts.class_id = re.class_id
              AND ts.subject_id = re.subject_id
              AND ts.teacher_id = re.teacher_id
              AND ts.status = 'APPROVED'
            LEFT JOIN Subjects sub ON sub.subject_id = re.subject_id
            WHERE re.exam_id = ? AND re.college_id = ? AND re.student_id = ?
            ORDER BY sub.subject_name ASC
          `)
          .all(examId, collegeId, targetStudentId) as Array<Record<string, unknown>>;

      // Resolve only matched students who have approved marks for this examination
      const approvedMatches = matchedStudents
        .map((st) => ({ student: st, rows: fetchApprovedRows(String(st.student_id)) }))
        .filter((item) => item.rows.length > 0);

      if (approvedMatches.length === 0) {
        throw new Error(
          matchedStudents.length > 1
            ? 'NOT_FOUND: Multiple students share this Roll Number, and none have approved results published for the selected examination yet.'
            : 'NOT_FOUND: Verified results for this Roll Number are not yet approved or published for the selected examination.'
        );
      }

      if (approvedMatches.length > 1) {
        return {
          multiple_matches: true as const,
          matches: approvedMatches.map(({ student: st, rows }) => ({
            student_id: String(st.student_id),
            roll_no: String(st.roll_no),
            registration_no: String(st.registration_no || ''),
            student_name: String(st.student_name),
            father_name: String(st.father_name || ''),
            class_id: String(st.class_id),
            class_name: String(st.class_name || st.class_id),
            year_level: (Number(st.year_level) === 2 ? 2 : 1) as 1 | 2,
            section_name: String(st.section_name || ''),
            subjects_count: rows.length,
          })),
        };
      }

      const student = approvedMatches[0].student;
      const approvedRows = approvedMatches[0].rows;
      const studentId = String(student.student_id);
      const classId = String(student.class_id);

      const collegeSub = db
        .prepare(
          "SELECT status, reviewed_at, submitted_at FROM College_Submissions WHERE exam_id = ? AND college_id = ? AND status IN ('APPROVED', 'DISTRICT_ACCEPTED') ORDER BY version_no DESC LIMIT 1"
        )
        .get(examId, collegeId) as { status?: string; reviewed_at?: string; submitted_at?: string } | undefined;

      const graceRows = db
        .prepare(
          'SELECT subject_id, grace_marks FROM Grace_Marks WHERE exam_id = ? AND college_id = ? AND student_id = ?'
        )
        .all(examId, collegeId, studentId) as Array<{ subject_id: string; grace_marks: number }>;
      const graceBySubject = new Map(
        graceRows.map((g) => [String(g.subject_id), Math.max(0, Math.min(3, Number(g.grace_marks) || 0))])
      );

      const subjects = approvedRows.map((r) => {
        const subjectId = String(r.subject_id);
        const maxMarks = Number(r.max_marks || 100);
        const passMarks = Number(r.pass_marks || 33);
        const isAbsent = Number(r.is_absent) === 1;
        const rawMarks =
          isAbsent || r.marks_obtained === null || r.marks_obtained === undefined
            ? null
            : Number(r.marks_obtained);
        const appliedGrace = !isAbsent && rawMarks !== null ? graceBySubject.get(subjectId) || 0 : 0;
        const finalMarks =
          rawMarks !== null && appliedGrace > 0
            ? Math.min(maxMarks, Number((rawMarks + appliedGrace).toFixed(2)))
            : rawMarks;
        const computedStatus: 'PASS' | 'FAIL' | 'ABSENT' = isAbsent
          ? 'ABSENT'
          : finalMarks !== null && appliedGrace > 0
            ? finalMarks >= passMarks
              ? 'PASS'
              : 'FAIL'
            : (String(r.computed_status || 'PASS') as 'PASS' | 'FAIL' | 'ABSENT');
        return {
          subject_id: subjectId,
          subject_code: String(r.subject_code || subjectId),
          subject_name: String(r.subject_name || subjectId),
          max_marks: maxMarks,
          pass_marks: passMarks,
          marks_obtained: finalMarks,
          original_marks: appliedGrace > 0 ? rawMarks : undefined,
          grace_marks: appliedGrace > 0 ? appliedGrace : undefined,
          has_grace_marks: appliedGrace > 0 ? true : undefined,
          is_absent: isAbsent,
          computed_status: computedStatus,
        };
      });

      let totalMax = 0;
      let totalObtained = 0;
      let passedCount = 0;
      let failedCount = 0;
      let absentCount = 0;
      for (const s of subjects) {
        totalMax += s.max_marks;
        if (s.is_absent || s.computed_status === 'ABSENT') {
          absentCount += 1;
        } else {
          totalObtained += s.marks_obtained ?? 0;
          if (s.computed_status === 'PASS') passedCount += 1;
          else failedCount += 1;
        }
      }
      const percentage = totalMax > 0 ? Number(((totalObtained / totalMax) * 100).toFixed(2)) : 0;
      const grade =
        percentage >= 80
          ? 'A+'
          : percentage >= 70
            ? 'A'
            : percentage >= 60
              ? 'B'
              : percentage >= 50
                ? 'C'
                : percentage >= 40
                  ? 'D'
                  : percentage >= 33
                    ? 'E'
                    : 'F';
      const overallStatus: 'PASS' | 'FAIL' | 'ABSENT' =
        absentCount === subjects.length ? 'ABSENT' : failedCount > 0 || absentCount > 0 ? 'FAIL' : 'PASS';

      const latestApprovedAt = approvedRows.reduce<string | null>((latest, row) => {
        const ts = row.reviewed_at ? String(row.reviewed_at) : null;
        if (!ts) return latest;
        if (!latest || ts > latest) return ts;
        return latest;
      }, null);

      return {
        exam: {
          exam_id: String(exam.exam_id),
          exam_code: String(exam.exam_code),
          exam_title: String(exam.exam_title),
          exam_type: String(exam.exam_type),
          academic_session: String(exam.academic_session),
          status: String(exam.status),
        },
        college: {
          college_id: String(college.college_id),
          college_code: String(college.college_code),
          college_name: String(college.college_name),
          tehsil: String(college.tehsil || 'Sargodha'),
        },
        student: {
          student_id: studentId,
          roll_no: String(student.roll_no),
          registration_no: String(student.registration_no || ''),
          student_name: String(student.student_name),
          father_name: String(student.father_name || ''),
          class_id: classId,
          class_name: String(student.class_name || classId),
          year_level: (Number(student.year_level) === 2 ? 2 : 1) as 1 | 2,
          section_name: String(student.section_name || ''),
        },
        verification: {
          district_accepted: Boolean(collegeSub),
          controller_approved_subjects: subjects.length,
          verified_label: collegeSub
            ? 'Verified & Accepted by District Office'
            : 'Verified by College Controller of Examinations',
          verified_at: collegeSub?.reviewed_at || latestApprovedAt || null,
        },
        summary: {
          subjects_count: subjects.length,
          total_max_marks: totalMax,
          total_obtained_marks: totalObtained,
          percentage,
          grade,
          passed_count: passedCount,
          failed_count: failedCount,
          absent_count: absentCount,
          overall_status: overallStatus,
        },
        subjects,
      };
    }

    case 'controller.moderation.list': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const isDistrict = auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON';
      const examId = String(payload.exam_id || '').trim();
      if (!examId) throw new Error('VALIDATION: Examination ID is required.');
      const reqCollegeId = payload.college_id ? String(payload.college_id).trim() : '';
      const effectiveCollegeId = isDistrict ? reqCollegeId : enforceCollegeScope(auth.sanitized, reqCollegeId || null);

      const where = ['gm.exam_id = ?'];
      const params: Array<string> = [examId];
      if (effectiveCollegeId) {
        where.push('gm.college_id = ?');
        params.push(effectiveCollegeId);
      }

      const rows = db
        .prepare(`
          SELECT
            gm.grace_id, gm.exam_id, gm.college_id, gm.student_id, gm.class_id, gm.subject_id,
            gm.original_marks, gm.grace_marks, gm.final_marks, gm.max_marks, gm.pass_marks,
            gm.reason, gm.applied_by_user_id, gm.applied_by_name, gm.applied_at,
            st.roll_no, st.student_name, st.father_name,
            cls.class_name, cls.year_level,
            sub.subject_name
          FROM Grace_Marks gm
          LEFT JOIN Students st ON st.student_id = gm.student_id
          LEFT JOIN Classes cls ON cls.class_id = gm.class_id
          LEFT JOIN Subjects sub ON sub.subject_id = gm.subject_id
          WHERE ${where.join(' AND ')}
          ORDER BY gm.applied_at DESC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      return {
        max_grace_per_subject: 3,
        awards: rows.map((r) => ({
          award_id: String(r.grace_id),
          exam_id: String(r.exam_id),
          college_id: String(r.college_id),
          student_id: String(r.student_id),
          roll_no: String(r.roll_no || r.student_id),
          student_name: String(r.student_name || 'Unknown Student'),
          father_name: String(r.father_name || ''),
          class_id: String(r.class_id),
          class_name: String(r.class_name || r.class_id),
          year_level: (Number(r.year_level) === 2 ? 2 : 1) as 1 | 2,
          subject_id: String(r.subject_id),
          subject_name: String(r.subject_name || r.subject_id),
          original_marks: Number(r.original_marks || 0),
          grace_marks: Number(r.grace_marks || 0),
          final_marks: Number(r.final_marks || 0),
          max_marks: Number(r.max_marks || 100),
          pass_marks: Number(r.pass_marks || 33),
          reason: String(r.reason || ''),
          applied_by: String(r.applied_by_name || r.applied_by_user_id || 'Controller'),
          applied_at: String(r.applied_at || ''),
        })),
      };
    }

    case 'controller.moderation.apply': {
      const MAX_GRACE_PER_SUBJECT = 3;
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const isDistrict = auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON';
      const examId = String(payload.exam_id || '').trim();
      if (!examId) throw new Error('VALIDATION: Examination ID is required.');
      const exam = db.prepare('SELECT exam_id, status FROM Examinations WHERE exam_id = ?').get(examId) as
        | { exam_id: string; status: string }
        | undefined;
      if (!exam) throw new Error('NOT_FOUND: Examination not found.');
      if (exam.status === 'LOCKED' || exam.status === 'ARCHIVED') {
        throw new Error('VALIDATION: Cannot award grace marks on a locked or archived examination.');
      }

      const reqCollegeId = payload.college_id ? String(payload.college_id).trim() : '';
      const scopedCollegeId = isDistrict ? reqCollegeId : enforceCollegeScope(auth.sanitized, reqCollegeId || null);
      const rawAwards = Array.isArray(payload.awards) ? (payload.awards as Array<Record<string, unknown>>) : [];
      if (rawAwards.length === 0) {
        throw new Error('VALIDATION: Provide at least one grace mark award.');
      }
      const maxPerStudent = Math.max(1, Math.min(30, Number(payload.max_grace_per_student) || 8));
      const now = new Date().toISOString();

      const resultEntryStmt = db.prepare(`
        SELECT result_id, college_id, class_id, subject_id, student_id, marks_obtained, max_marks, pass_marks, is_absent
        FROM Result_Entries
        WHERE exam_id = ? AND student_id = ? AND subject_id = ?
        ORDER BY updated_at DESC
        LIMIT 1
      `);
      const upsertGraceStmt = db.prepare(`
        INSERT INTO Grace_Marks (
          grace_id, exam_id, college_id, student_id, class_id, subject_id,
          original_marks, grace_marks, final_marks, max_marks, pass_marks,
          reason, applied_by_user_id, applied_by_name, applied_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(exam_id, college_id, student_id, subject_id) DO UPDATE SET
          class_id = excluded.class_id,
          original_marks = excluded.original_marks,
          grace_marks = excluded.grace_marks,
          final_marks = excluded.final_marks,
          max_marks = excluded.max_marks,
          pass_marks = excluded.pass_marks,
          reason = excluded.reason,
          applied_by_user_id = excluded.applied_by_user_id,
          applied_by_name = excluded.applied_by_name,
          applied_at = excluded.applied_at
      `);

      const existingRows = db
        .prepare('SELECT college_id, student_id, subject_id, grace_marks FROM Grace_Marks WHERE exam_id = ?')
        .all(examId) as Array<{ college_id: string; student_id: string; subject_id: string; grace_marks: number }>;
      const existingByKey = new Map(
        existingRows.map((e) => [`${e.college_id}::${e.student_id}::${e.subject_id}`, Number(e.grace_marks || 0)])
      );
      const studentTotals = new Map<string, number>();
      existingRows.forEach((e) => {
        const sk = `${e.college_id}::${e.student_id}`;
        studentTotals.set(sk, (studentTotals.get(sk) || 0) + Number(e.grace_marks || 0));
      });

      const savedAwards: Array<Record<string, unknown>> = [];
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const item of rawAwards) {
          const studentId = String(item.student_id || '').trim();
          const subjectId = String(item.subject_id || '').trim();
          const graceMarks = Number(item.grace_marks);
          if (!studentId || !subjectId) {
            throw new Error('VALIDATION: Each grace mark award requires student_id and subject_id.');
          }
          if (!Number.isFinite(graceMarks) || graceMarks <= 0 || graceMarks > MAX_GRACE_PER_SUBJECT) {
            throw new Error(
              `VALIDATION: Grace marks per subject must be greater than 0 and cannot exceed ${MAX_GRACE_PER_SUBJECT} marks.`
            );
          }

          const entry = resultEntryStmt.get(examId, studentId, subjectId) as Record<string, unknown> | undefined;
          if (!entry) {
            throw new Error('NOT_FOUND: Original result entry not found for the selected student and subject.');
          }
          const entryCollegeId = String(entry.college_id);
          if (scopedCollegeId && entryCollegeId !== scopedCollegeId) {
            throw new Error('FORBIDDEN: Cannot award grace marks for a student from another college.');
          }
          if (Number(entry.is_absent) === 1 || entry.marks_obtained === null || entry.marks_obtained === undefined) {
            throw new Error('VALIDATION: Grace marks cannot be awarded to absent students.');
          }

          const origMarks = Number(entry.marks_obtained);
          const maxMarks = Number(entry.max_marks || 100);
          const passMarks = Number(entry.pass_marks || 33);
          if (origMarks >= passMarks) {
            throw new Error('VALIDATION: Grace marks can only be awarded to failing subjects below passing marks.');
          }

          const awardKey = `${entryCollegeId}::${studentId}::${subjectId}`;
          const stuKey = `${entryCollegeId}::${studentId}`;
          const prevGraceForSubject = existingByKey.get(awardKey) || 0;
          const nextStudentTotal = (studentTotals.get(stuKey) || 0) - prevGraceForSubject + graceMarks;
          if (nextStudentTotal > maxPerStudent) {
            throw new Error(
              `VALIDATION: Total grace marks for student ${studentId} would exceed the policy limit of ${maxPerStudent} marks.`
            );
          }

          const finalMarks = Math.min(maxMarks, Number((origMarks + graceMarks).toFixed(2)));
          const classId = String(item.class_id || entry.class_id || '');
          const reason = String(item.reason || `Borderline moderation (+${graceMarks} to reach ${passMarks})`).slice(0, 240);
          const graceId = `GRC-${crypto.randomUUID().slice(0, 10).toUpperCase()}`;

          upsertGraceStmt.run(
            graceId,
            examId,
            entryCollegeId,
            studentId,
            classId,
            subjectId,
            origMarks,
            graceMarks,
            finalMarks,
            maxMarks,
            passMarks,
            reason,
            auth.sanitized.user_id,
            auth.sanitized.full_name,
            now
          );
          existingByKey.set(awardKey, graceMarks);
          studentTotals.set(stuKey, nextStudentTotal);

          savedAwards.push({
            award_id: graceId,
            exam_id: examId,
            college_id: entryCollegeId,
            student_id: studentId,
            class_id: classId,
            subject_id: subjectId,
            original_marks: origMarks,
            grace_marks: graceMarks,
            final_marks: finalMarks,
            max_marks: maxMarks,
            pass_marks: passMarks,
            reason,
            applied_by: auth.sanitized.full_name,
            applied_at: now,
          });
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        savedAwards.length > 1 ? 'BULK_GRACE_MARKS_APPLIED' : 'GRACE_MARKS_APPLIED',
        'Grace_Marks',
        examId,
        `Awarded grace marks (max ${MAX_GRACE_PER_SUBJECT}/subject) for ${savedAwards.length} subject row(s) without altering teacher marks`,
        ipHash
      );

      return { applied_count: savedAwards.length, awards: savedAwards };
    }

    case 'controller.moderation.revert': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const isDistrict = auth.sanitized.role === 'SYSTEM_ADMIN' || auth.sanitized.role === 'DISTRICT_FOCAL_PERSON';
      const examId = String(payload.exam_id || '').trim();
      const graceId = String(payload.grace_id || '').trim();
      const studentId = String(payload.student_id || '').trim();
      const subjectId = String(payload.subject_id || '').trim();
      if (!graceId && (!examId || !studentId || !subjectId)) {
        throw new Error('VALIDATION: Provide grace_id or (exam_id, student_id, subject_id) to revert.');
      }

      const existing = graceId
        ? (db.prepare('SELECT * FROM Grace_Marks WHERE grace_id = ?').get(graceId) as Record<string, unknown> | undefined)
        : (db
            .prepare('SELECT * FROM Grace_Marks WHERE exam_id = ? AND student_id = ? AND subject_id = ?')
            .get(examId, studentId, subjectId) as Record<string, unknown> | undefined);

      if (!existing) {
        throw new Error('NOT_FOUND: Grace mark award not found.');
      }
      const targetExamId = String(existing.exam_id);
      const exam = db.prepare('SELECT status FROM Examinations WHERE exam_id = ?').get(targetExamId) as
        | { status: string }
        | undefined;
      if (exam && (exam.status === 'LOCKED' || exam.status === 'ARCHIVED')) {
        throw new Error('VALIDATION: Cannot revert grace marks on a locked or archived examination.');
      }
      if (!isDistrict) {
        enforceCollegeScope(auth.sanitized, String(existing.college_id));
      }

      db.prepare('DELETE FROM Grace_Marks WHERE grace_id = ?').run(String(existing.grace_id));

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'GRACE_MARKS_REVERTED',
        'Grace_Marks',
        String(existing.grace_id),
        `Reverted +${existing.grace_marks} grace marks for student ${existing.student_id} in subject ${existing.subject_id}`,
        ipHash
      );

      return { reverted: true, grace_id: String(existing.grace_id) };
    }

    case 'controller.students.promote': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const mode = String(payload.mode || 'PROMOTE').toUpperCase() === 'ARCHIVE' ? 'ARCHIVE' : 'PROMOTE';
      const sourceClassId = String(payload.source_class_id || '').trim();
      const targetClassId = String(payload.target_class_id || '').trim();
      const newAdmissionYear = String(payload.admission_year || '').trim();
      const excludedIds = new Set<string>(
        Array.isArray(payload.excluded_student_ids) ? payload.excluded_student_ids.map(String) : []
      );

      if (!sourceClassId) throw new Error('VALIDATION: Source class is required.');
      if (mode === 'PROMOTE') {
        if (!targetClassId) throw new Error('VALIDATION: Target class is required for promotion.');
        if (sourceClassId === targetClassId) {
          throw new Error('VALIDATION: Source and target classes must be different.');
        }
        const targetExists = db.prepare('SELECT class_id FROM Classes WHERE class_id = ?').get(targetClassId);
        if (!targetExists) throw new Error('NOT_FOUND: Target class not found.');
      }

      const sourceStudents = db
        .prepare('SELECT student_id, roll_no, student_name FROM Students WHERE college_id = ? AND class_id = ? AND is_active = 1')
        .all(collegeId, sourceClassId) as Array<{ student_id: string; roll_no: string; student_name: string }>;

      const targetRollNos = new Set<string>();
      if (mode === 'PROMOTE') {
        const existingTarget = db
          .prepare('SELECT lower(roll_no) AS rn FROM Students WHERE college_id = ? AND class_id = ? AND is_active = 1')
          .all(collegeId, targetClassId) as Array<{ rn: string }>;
        for (const r of existingTarget) targetRollNos.add(r.rn);
      }

      const now = new Date().toISOString();
      let promotedCount = 0;
      let archivedCount = 0;
      let excludedCount = 0;
      const skippedConflicts: Array<{ roll_no: string; student_name: string; reason: string }> = [];

      const updatePromote = db.prepare(
        "UPDATE Students SET class_id = ?, admission_year = CASE WHEN ? != '' THEN ? ELSE admission_year END, updated_at = ? WHERE student_id = ?"
      );
      const updateArchive = db.prepare(
        'UPDATE Students SET is_active = 0, updated_at = ? WHERE student_id = ?'
      );

      db.exec('BEGIN IMMEDIATE');
      try {
        for (const st of sourceStudents) {
          if (excludedIds.has(st.student_id)) {
            excludedCount += 1;
            continue;
          }
          if (mode === 'ARCHIVE') {
            updateArchive.run(now, st.student_id);
            archivedCount += 1;
          } else {
            const rnKey = st.roll_no.trim().toLowerCase();
            if (targetRollNos.has(rnKey)) {
              skippedConflicts.push({
                roll_no: st.roll_no,
                student_name: st.student_name,
                reason: 'Roll number already exists in target class.',
              });
              continue;
            }
            updatePromote.run(targetClassId, newAdmissionYear, newAdmissionYear, now, st.student_id);
            targetRollNos.add(rnKey);
            promotedCount += 1;
          }
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        mode === 'ARCHIVE' ? 'CLASS_STUDENTS_ARCHIVED' : 'CLASS_STUDENTS_PROMOTED',
        'Students',
        sourceClassId,
        mode === 'ARCHIVE'
          ? `Archived ${archivedCount} graduating student(s) from ${sourceClassId}`
          : `Promoted ${promotedCount} student(s) from ${sourceClassId} to ${targetClassId}`,
        ipHash
      );

      return {
        mode,
        source_class_id: sourceClassId,
        target_class_id: mode === 'PROMOTE' ? targetClassId : null,
        promoted_count: promotedCount,
        archived_count: archivedCount,
        excluded_count: excludedCount,
        skipped_conflicts: skippedConflicts,
      };
    }

    case 'controller.teachers.import': {
      const auth = requireSession(db, token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
      const collegeId = enforceCollegeScope(
        auth.sanitized,
        payload.college_id ? String(payload.college_id) : null
      );
      if (!collegeId) throw new Error('VALIDATION: College ID is required.');

      const rows = Array.isArray(payload.rows) ? (payload.rows as Array<Record<string, unknown>>) : [];
      const defaultPassword = String(payload.default_password || 'Sargodha@2026').trim();
      const academicSession = String(payload.academic_session || '2026-2027').trim();

      if (rows.length === 0) throw new Error('VALIDATION: Provide at least one teacher row to import.');
      if (defaultPassword.length < 8) {
        throw new Error('VALIDATION: Default temporary password must be at least 8 characters.');
      }

      const existingUsers = new Set(
        (db.prepare('SELECT lower(username) AS un FROM Users').all() as Array<{ un: string }>).map((u) => u.un)
      );
      const classesByKey = new Map<string, string>();
      for (const c of db.prepare('SELECT class_id, class_code, class_name FROM Classes WHERE is_active = 1').all() as Array<{
        class_id: string;
        class_code: string;
        class_name: string;
      }>) {
        classesByKey.set(c.class_id.toLowerCase(), c.class_id);
        classesByKey.set(c.class_code.toLowerCase(), c.class_id);
        classesByKey.set(c.class_name.toLowerCase(), c.class_id);
      }
      const subjectsByKey = new Map<string, string>();
      for (const s of db.prepare('SELECT subject_id, subject_code, subject_name FROM Subjects WHERE is_active = 1').all() as Array<{
        subject_id: string;
        subject_code: string;
        subject_name: string;
      }>) {
        subjectsByKey.set(s.subject_id.toLowerCase(), s.subject_id);
        subjectsByKey.set(s.subject_code.toLowerCase(), s.subject_id);
        subjectsByKey.set(s.subject_name.toLowerCase(), s.subject_id);
      }

      const enforceTeacherReset = getSettingValue(db, 'enforce_teacher_first_login_reset', 'true') !== 'false';
      const now = new Date().toISOString();
      let createdCount = 0;
      let assignedCount = 0;
      let skippedCount = 0;
      const errors: Array<{ row_index: number; username: string; reason: string }> = [];

      const insertUser = db.prepare(`
        INSERT INTO Users (
          user_id, username, password_hash, full_name, email, phone, role, college_id,
          is_active, must_change_password, failed_attempts, locked_until, last_login_at,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'TEACHER', ?, 1, ?, 0, NULL, NULL, ?, ?, ?)
      `);
      const insertTeacher = db.prepare(`
        INSERT INTO Teachers (
          teacher_id, user_id, college_id, employee_code, cnic_last4, designation,
          department, phone, qualification, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 1, ?, ?)
      `);
      const insertAssignment = db.prepare(`
        INSERT INTO Teacher_Assignments (
          assignment_id, college_id, teacher_id, subject_id, class_id, academic_session,
          section_name, assigned_by, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);

      const defaultHash = hashPassword(defaultPassword);

      db.exec('BEGIN IMMEDIATE');
      try {
        rows.forEach((row, idx) => {
          const username = String(row.username || '').trim().toLowerCase();
          const fullName = String(row.full_name || '').trim();
          const rowPassword = String(row.password || '').trim();
          const email = String(row.email || '').trim();
          const phone = String(row.phone || '').trim();
          const employeeCode = String(row.employee_code || '').trim();
          const designation = String(row.designation || 'Lecturer').trim();
          const department = String(row.department || '').trim();
          const qualification = String(row.qualification || '').trim();
          const classKey = String(row.class_name || '').trim().toLowerCase();
          const subjectKey = String(row.subject_code || '').trim().toLowerCase();
          const sectionName = String(row.section_name || '').trim();

          if (!username || username.length < 3 || !fullName) {
            skippedCount += 1;
            errors.push({ row_index: idx + 1, username: username || '(blank)', reason: 'Username (min 3 chars) and Full Name are required.' });
            return;
          }
          if (existingUsers.has(username)) {
            skippedCount += 1;
            errors.push({ row_index: idx + 1, username, reason: 'Username already exists.' });
            return;
          }
          if (rowPassword && rowPassword.length < 8) {
            skippedCount += 1;
            errors.push({ row_index: idx + 1, username, reason: 'Password must be at least 8 characters.' });
            return;
          }

          const userId = `USR-${crypto.randomUUID().slice(0, 12)}`;
          const teacherId = `TCH-${crypto.randomUUID().slice(0, 10)}`;
          insertUser.run(
            userId,
            username,
            rowPassword ? hashPassword(rowPassword) : defaultHash,
            fullName,
            email,
            phone,
            collegeId,
            enforceTeacherReset ? 1 : 0,
            auth.sanitized.user_id,
            now,
            now
          );
          insertTeacher.run(
            teacherId,
            userId,
            collegeId,
            employeeCode,
            designation,
            department,
            phone,
            qualification,
            now,
            now
          );
          existingUsers.add(username);
          createdCount += 1;

          if (classKey && subjectKey) {
            const matchedClassId = classesByKey.get(classKey);
            const matchedSubjectId = subjectsByKey.get(subjectKey);
            if (matchedClassId && matchedSubjectId) {
              insertAssignment.run(
                `ASN-${crypto.randomUUID().slice(0, 10)}`,
                collegeId,
                teacherId,
                matchedSubjectId,
                matchedClassId,
                academicSession,
                sectionName,
                auth.sanitized.user_id,
                now
              );
              assignedCount += 1;
            }
          }
        });
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      writeAudit(
        db,
        { user_id: auth.sanitized.user_id, role: auth.sanitized.role, college_id: auth.sanitized.college_id },
        'TEACHERS_BULK_IMPORTED',
        'Teachers',
        collegeId,
        `Bulk imported ${createdCount} teacher(s) with ${assignedCount} initial assignment(s)`,
        ipHash
      );

      return {
        total_rows: rows.length,
        created_count: createdCount,
        assigned_count: assignedCount,
        skipped_count: skippedCount,
        errors,
      };
    }

    case 'reports.studentProgress': {
      const auth = requireSession(db, token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
      const requestedCollegeId = payload.college_id ? String(payload.college_id).trim() : null;
      const classIdFilter = payload.class_id ? String(payload.class_id).trim() : '';
      const searchFilter = payload.search ? String(payload.search).trim().toLowerCase() : '';

      let scopedCollegeId: string | null = requestedCollegeId || null;
      let scopedTeacherId: string | null = null;

      if (auth.sanitized.role === 'COLLEGE_CONTROLLER') {
        scopedCollegeId = enforceCollegeScope(auth.sanitized, requestedCollegeId);
      } else if (auth.sanitized.role === 'TEACHER') {
        const teacherRow = db
          .prepare('SELECT teacher_id, college_id FROM Teachers WHERE user_id = ?')
          .get(auth.sanitized.user_id) as { teacher_id: string; college_id: string } | undefined;
        if (!teacherRow) throw new Error('FORBIDDEN: Teacher profile not found.');
        scopedCollegeId = teacherRow.college_id;
        scopedTeacherId = teacherRow.teacher_id;
      }

      const exams = db
        .prepare("SELECT exam_id, exam_code, exam_title, academic_session, created_at FROM Examinations WHERE status != 'DRAFT' ORDER BY created_at ASC")
        .all() as Array<{ exam_id: string; exam_code: string; exam_title: string; academic_session: string; created_at: string }>;

      const classesList = db
        .prepare('SELECT class_id, class_name, year_level FROM Classes WHERE is_active = 1 ORDER BY year_level ASC, class_name ASC')
        .all() as Array<{ class_id: string; class_name: string; year_level: number }>;

      const conditions: string[] = ["e.status != 'DRAFT'"];
      const params: Array<string> = [];
      if (scopedCollegeId) {
        conditions.push('re.college_id = ?');
        params.push(scopedCollegeId);
      }
      if (scopedTeacherId) {
        conditions.push('re.teacher_id = ?');
        params.push(scopedTeacherId);
      }
      if (classIdFilter) {
        conditions.push('re.class_id = ?');
        params.push(classIdFilter);
      }

      const aggRows = db
        .prepare(`
          SELECT
            re.student_id, re.exam_id, re.college_id, re.class_id,
            st.roll_no, st.student_name, st.father_name,
            col.college_name,
            cls.class_name, cls.year_level,
            COUNT(*) AS subjects_count,
            SUM(COALESCE(re.max_marks, 100)) AS total_max,
            SUM(CASE WHEN re.is_absent = 1 THEN 0 ELSE COALESCE(re.marks_obtained, 0) END) AS total_obtained,
            SUM(CASE WHEN re.computed_status = 'FAIL' THEN 1 ELSE 0 END) AS failed_count,
            SUM(CASE WHEN re.is_absent = 1 OR re.computed_status = 'ABSENT' THEN 1 ELSE 0 END) AS absent_count
          FROM Result_Entries re
          INNER JOIN Examinations e ON e.exam_id = re.exam_id
          LEFT JOIN Students st ON st.student_id = re.student_id
          LEFT JOIN Colleges col ON col.college_id = re.college_id
          LEFT JOIN Classes cls ON cls.class_id = re.class_id
          WHERE ${conditions.join(' AND ')}
          GROUP BY re.student_id, re.exam_id
          ORDER BY cls.year_level ASC, st.roll_no ASC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      const studentMap = new Map<
        string,
        {
          student_id: string;
          roll_no: string;
          student_name: string;
          father_name: string;
          college_id: string;
          college_name: string;
          class_id: string;
          class_name: string;
          year_level: 1 | 2;
          exams: Record<
            string,
            {
              exam_id: string;
              exam_code: string;
              exam_title: string;
              subjects_count: number;
              obtained_marks: number;
              max_marks: number;
              percentage: number;
              overall_status: 'PASS' | 'FAIL' | 'ABSENT';
            }
          >;
        }
      >();
      const examMetaMap = new Map(exams.map((e) => [e.exam_id, e]));
      const examTotals = new Map<string, { sumPct: number; count: number }>();

      for (const r of aggRows) {
        const sid = String(r.student_id);
        const eid = String(r.exam_id);
        const examMeta = examMetaMap.get(eid);
        if (!examMeta) continue;
        const rollNo = String(r.roll_no || sid);
        const studentName = String(r.student_name || sid);
        const fatherName = String(r.father_name || '');
        if (
          searchFilter &&
          !rollNo.toLowerCase().includes(searchFilter) &&
          !studentName.toLowerCase().includes(searchFilter) &&
          !fatherName.toLowerCase().includes(searchFilter)
        ) {
          continue;
        }
        const totalMax = Number(r.total_max || 0);
        const totalObt = Number(r.total_obtained || 0);
        const pct = totalMax > 0 ? Number(((totalObt / totalMax) * 100).toFixed(2)) : 0;
        const subjectsCount = Number(r.subjects_count || 0);
        const absentCount = Number(r.absent_count || 0);
        const failedCount = Number(r.failed_count || 0);
        const overallStatus: 'PASS' | 'FAIL' | 'ABSENT' =
          absentCount === subjectsCount ? 'ABSENT' : failedCount > 0 || absentCount > 0 ? 'FAIL' : 'PASS';

        let stRec = studentMap.get(sid);
        if (!stRec) {
          stRec = {
            student_id: sid,
            roll_no: rollNo,
            student_name: studentName,
            father_name: fatherName,
            college_id: String(r.college_id || ''),
            college_name: String(r.college_name || ''),
            class_id: String(r.class_id || ''),
            class_name: String(r.class_name || ''),
            year_level: (Number(r.year_level) === 2 ? 2 : 1) as 1 | 2,
            exams: {},
          };
          studentMap.set(sid, stRec);
        }
        stRec.exams[eid] = {
          exam_id: eid,
          exam_code: examMeta.exam_code,
          exam_title: examMeta.exam_title,
          subjects_count: subjectsCount,
          obtained_marks: totalObt,
          max_marks: totalMax,
          percentage: pct,
          overall_status: overallStatus,
        };

        const et = examTotals.get(eid) || { sumPct: 0, count: 0 };
        et.sumPct += pct;
        et.count += 1;
        examTotals.set(eid, et);
      }

      const activeExams = exams.filter((e) => examTotals.has(e.exam_id));
      const students = Array.from(studentMap.values()).map((st) => {
        const orderedScores = activeExams
          .map((e) => st.exams[e.exam_id]?.percentage)
          .filter((v): v is number => typeof v === 'number');
        const latestPct = orderedScores.length > 0 ? orderedScores[orderedScores.length - 1] : null;
        const prevPct = orderedScores.length > 1 ? orderedScores[orderedScores.length - 2] : null;
        const delta = latestPct !== null && prevPct !== null ? Number((latestPct - prevPct).toFixed(2)) : null;
        const trend: 'UP' | 'DOWN' | 'FLAT' | 'SINGLE' =
          delta === null ? 'SINGLE' : delta > 0.25 ? 'UP' : delta < -0.25 ? 'DOWN' : 'FLAT';
        return {
          ...st,
          latest_percentage: latestPct,
          previous_percentage: prevPct,
          delta_percentage: delta,
          trend,
        };
      });

      return {
        exams: activeExams.map((e) => {
          const et = examTotals.get(e.exam_id)!;
          return {
            exam_id: e.exam_id,
            exam_code: e.exam_code,
            exam_title: e.exam_title,
            academic_session: e.academic_session,
            created_at: e.created_at,
            average_percentage: et.count > 0 ? Number((et.sumPct / et.count).toFixed(2)) : 0,
            appeared_students: et.count,
          };
        }),
        classes: classesList.map((c) => ({
          class_id: c.class_id,
          class_name: c.class_name,
          year_level: (Number(c.year_level) === 2 ? 2 : 1) as 1 | 2,
        })),
        students,
      };
    }

    default:
      throw new Error(`UNKNOWN_ACTION: ${action}`);
  }
}
