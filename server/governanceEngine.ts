import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  BackupDatasetManifest,
  BackupLogRecord,
  NotificationFeedResponse,
  NotificationItem,
  SecurityStatusResponse,
  UserRole,
} from '../src/types/domain.ts';

export interface GovernanceCaller {
  user_id: string;
  username: string;
  full_name: string;
  role: UserRole;
  college_id: string | null;
}

export interface GovernanceDeps {
  writeAudit: (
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
  ) => void;
  writeNotification: (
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
  ) => void;
  getSettingValue: (db: DatabaseSync, key: string, fallback: string) => string;
}

function getBackupDir(dbFilePath: string): string {
  const dir = path.resolve(path.dirname(dbFilePath), 'backups');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function collectDatasetManifest(db: DatabaseSync, sha256: string, fileSizeBytes: number): BackupDatasetManifest {
  const count = (table: string): number => {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number } | undefined;
      return Number(row?.cnt || 0);
    } catch {
      return 0;
    }
  };
  return {
    worksheets: 28,
    colleges: count('Colleges'),
    users: count('Users'),
    examinations: count('Examinations'),
    students: count('Students'),
    result_entries: count('Result_Entries'),
    teacher_submissions: count('Teacher_Submissions'),
    college_submissions: count('College_Submissions'),
    form_templates: count('Form_Templates'),
    form_submissions: count('Form_Submissions'),
    uploaded_files: count('Form_File_Blobs'),
    audit_logs: count('Audit_Logs'),
    sha256,
    file_size_bytes: fileSizeBytes,
  };
}

function readManifestSidecar(backupFilePath: string): BackupDatasetManifest | null {
  try {
    const manifestPath = `${backupFilePath}.manifest.json`;
    if (!fs.existsSync(manifestPath)) return null;
    const raw = fs.readFileSync(manifestPath, 'utf8');
    return JSON.parse(raw) as BackupDatasetManifest;
  } catch {
    return null;
  }
}

export function isNotificationVisibleToCaller(
  row: Record<string, unknown>,
  caller: { user_id: string; role: UserRole; college_id: string | null }
): boolean {
  const recUserId = String(row.recipient_user_id || '').trim();
  const recRole = String(row.recipient_role || '').trim();
  const recCollegeId = String(row.college_id || '').trim();
  if (recUserId) {
    return recUserId === caller.user_id;
  }
  if (recRole === caller.role) {
    if (caller.role === 'SYSTEM_ADMIN' || caller.role === 'DISTRICT_FOCAL_PERSON') {
      return true;
    }
    return !recCollegeId || recCollegeId === String(caller.college_id || '');
  }
  return false;
}

export function getNotificationsFeedForUser(
  db: DatabaseSync,
  caller: { user_id: string; role: UserRole; college_id: string | null },
  options: { category?: string; unread_only?: boolean; limit?: number } = {},
  deps?: Pick<GovernanceDeps, 'writeNotification' | 'getSettingValue'>
): NotificationFeedResponse {
  if (deps) {
    sweepApproachingDeadlines(db, deps);
  }

  const allScoped = db
    .prepare(
      `SELECT * FROM Notifications
       WHERE recipient_user_id = ?
          OR ((recipient_user_id IS NULL OR recipient_user_id = '')
              AND recipient_role = ?
              AND (college_id IS NULL OR college_id = '' OR college_id = ?))
       ORDER BY created_at DESC
       LIMIT 250`
    )
    .all(caller.user_id, caller.role, caller.college_id || '') as Array<Record<string, unknown>>;

  const readRows = db
    .prepare('SELECT notification_id FROM Notification_Reads WHERE user_id = ?')
    .all(caller.user_id) as Array<{ notification_id: string }>;
  const readSet = new Set(readRows.map((r) => String(r.notification_id)));

  const hydratedAll: NotificationItem[] = allScoped.map((r) => {
    const nid = String(r.notification_id);
    const isRead = Number(r.is_read) === 1 || readSet.has(nid);
    return {
      notification_id: nid,
      recipient_user_id: r.recipient_user_id ? String(r.recipient_user_id) : null,
      recipient_role: r.recipient_role ? String(r.recipient_role) : null,
      college_id: r.college_id ? String(r.college_id) : null,
      title: String(r.title || ''),
      message: String(r.message || ''),
      category: (['RESULT', 'FORM', 'SYSTEM'].includes(String(r.category))
        ? String(r.category)
        : 'SYSTEM') as 'RESULT' | 'FORM' | 'SYSTEM',
      reference_id: String(r.reference_id || ''),
      is_read: isRead,
      created_at: String(r.created_at || ''),
    };
  });

  const unreadCount = hydratedAll.filter((n) => !n.is_read).length;
  const catFilter = String(options.category || '').trim().toUpperCase();
  const unreadOnly = Boolean(options.unread_only);
  const limit = Math.min(200, Math.max(5, Number(options.limit || 100)));

  const filtered = hydratedAll
    .filter((n) => {
      if (catFilter && ['RESULT', 'FORM', 'SYSTEM'].includes(catFilter) && n.category !== catFilter) {
        return false;
      }
      if (unreadOnly && n.is_read) return false;
      return true;
    })
    .slice(0, limit);

  return {
    items: filtered,
    unread_count: unreadCount,
    total_count: hydratedAll.length,
  };
}

export function markNotificationAsRead(
  db: DatabaseSync,
  caller: { user_id: string; role: UserRole; college_id: string | null },
  notificationId: string
): { notification_id: string; is_read: boolean } {
  const nid = String(notificationId || '').trim();
  if (!nid) throw new Error('VALIDATION: notification_id is required.');

  const row = db.prepare('SELECT * FROM Notifications WHERE notification_id = ?').get(nid) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new Error('NOT_FOUND: Notification not found.');
  if (!isNotificationVisibleToCaller(row, caller)) {
    throw new Error('FORBIDDEN: You do not have permission to access this notification.');
  }

  const now = new Date().toISOString();
  db.prepare(
    'INSERT OR IGNORE INTO Notification_Reads (user_id, notification_id, read_at) VALUES (?, ?, ?)'
  ).run(caller.user_id, nid, now);

  if (String(row.recipient_user_id || '').trim() === caller.user_id) {
    db.prepare('UPDATE Notifications SET is_read = 1 WHERE notification_id = ?').run(nid);
  }

  return { notification_id: nid, is_read: true };
}

export function markAllNotificationsAsRead(
  db: DatabaseSync,
  caller: { user_id: string; role: UserRole; college_id: string | null }
): { marked_count: number } {
  const rows = db
    .prepare(
      `SELECT notification_id, recipient_user_id FROM Notifications
       WHERE recipient_user_id = ?
          OR ((recipient_user_id IS NULL OR recipient_user_id = '')
              AND recipient_role = ?
              AND (college_id IS NULL OR college_id = '' OR college_id = ?))`
    )
    .all(caller.user_id, caller.role, caller.college_id || '') as Array<{
    notification_id: string;
    recipient_user_id: string | null;
  }>;

  const now = new Date().toISOString();
  const ins = db.prepare(
    'INSERT OR IGNORE INTO Notification_Reads (user_id, notification_id, read_at) VALUES (?, ?, ?)'
  );
  const upd = db.prepare('UPDATE Notifications SET is_read = 1 WHERE notification_id = ?');

  let markedCount = 0;
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const r of rows) {
      const res = ins.run(caller.user_id, r.notification_id, now);
      if (Number(res.changes || 0) > 0) markedCount += 1;
      if (String(r.recipient_user_id || '').trim() === caller.user_id) {
        upd.run(r.notification_id);
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { marked_count: markedCount };
}

function hasNotificationDuplicate(
  db: DatabaseSync,
  referenceId: string,
  target: { recipient_role?: string; recipient_user_id?: string; college_id?: string }
): boolean {
  if (target.recipient_user_id) {
    return Boolean(
      db
        .prepare('SELECT 1 FROM Notifications WHERE reference_id = ? AND recipient_user_id = ? LIMIT 1')
        .get(referenceId, target.recipient_user_id)
    );
  }
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM Notifications WHERE reference_id = ? AND recipient_role = ? AND COALESCE(college_id, '') = ? LIMIT 1"
      )
      .get(referenceId, target.recipient_role || '', target.college_id || '')
  );
}

export function sweepApproachingDeadlines(
  db: DatabaseSync,
  deps: Pick<GovernanceDeps, 'writeNotification' | 'getSettingValue'>
): { created_count: number } {
  if (deps.getSettingValue(db, 'enable_in_app_notifications', 'true') === 'false') {
    return { created_count: 0 };
  }

  const reminderDays = Math.min(14, Math.max(1, Number(deps.getSettingValue(db, 'deadline_reminder_days', '3')) || 3));
  const nowMs = Date.now();
  const windowEndMs = nowMs + reminderDays * 24 * 60 * 60 * 1000;
  let createdCount = 0;

  // 1. Active Examination Submission Deadlines
  const activeExams = db
    .prepare("SELECT exam_id, exam_code, exam_title, submission_deadline FROM Examinations WHERE status = 'ACTIVE'")
    .all() as Array<{ exam_id: string; exam_code: string; exam_title: string; submission_deadline: string }>;

  for (const ex of activeExams) {
    const rawDeadline = String(ex.submission_deadline || '').trim();
    if (!rawDeadline) continue;
    // Normalize date-only YYYY-MM-DD to end of that day UTC so reminders trigger cleanly on deadline day
    const normalizedIso = rawDeadline.length === 10 ? `${rawDeadline}T23:59:59Z` : rawDeadline;
    const deadlineMs = Date.parse(normalizedIso);
    if (!Number.isFinite(deadlineMs)) continue;
    if (deadlineMs < nowMs - 60 * 60 * 1000 || deadlineMs > windowEndMs) continue;

    const hoursLeft = Math.max(1, Math.round((deadlineMs - nowMs) / (60 * 60 * 1000)));
    const daysLeft = Math.ceil(hoursLeft / 24);
    const refId = `DEADLINE_EXM:${ex.exam_id}:${rawDeadline.slice(0, 10)}`;
    const title = `Submission Deadline Approaching: ${ex.exam_title}`;
    const msg = `Examination ${ex.exam_code} result submission deadline is ${rawDeadline.slice(0, 16).replace('T', ' ')} (${
      daysLeft <= 1 ? `${hoursLeft}h remaining` : `${daysLeft} day(s) remaining`
    }).`;

    for (const role of ['COLLEGE_CONTROLLER', 'TEACHER'] as const) {
      if (!hasNotificationDuplicate(db, refId, { recipient_role: role, college_id: '' })) {
        deps.writeNotification(db, {
          recipient_role: role,
          title,
          message: msg,
          category: 'RESULT',
          reference_id: refId,
        });
        createdCount += 1;
      }
    }
  }

  // 2. Published Dynamic Form Deadlines
  const publishedForms = db
    .prepare(
      "SELECT form_id, title, scope_level, owner_college_id, deadline_at FROM Form_Templates WHERE status = 'PUBLISHED' AND deadline_at IS NOT NULL AND deadline_at != ''"
    )
    .all() as Array<{
    form_id: string;
    title: string;
    scope_level: string;
    owner_college_id: string | null;
    deadline_at: string;
  }>;

  for (const frm of publishedForms) {
    const rawDeadline = String(frm.deadline_at || '').trim();
    const normalizedIso = rawDeadline.length === 10 ? `${rawDeadline}T23:59:59Z` : rawDeadline;
    const deadlineMs = Date.parse(normalizedIso);
    if (!Number.isFinite(deadlineMs)) continue;
    if (deadlineMs < nowMs - 60 * 60 * 1000 || deadlineMs > windowEndMs) continue;

    const hoursLeft = Math.max(1, Math.round((deadlineMs - nowMs) / (60 * 60 * 1000)));
    const daysLeft = Math.ceil(hoursLeft / 24);
    const refId = `DEADLINE_FRM:${frm.form_id}:${rawDeadline.slice(0, 10)}`;
    const title = `Form Deadline Approaching: ${frm.title}`;
    const msg = `Dynamic form submission deadline is ${rawDeadline.slice(0, 16).replace('T', ' ')} (${
      daysLeft <= 1 ? `${hoursLeft}h remaining` : `${daysLeft} day(s) remaining`
    }).`;

    const assigns = db
      .prepare("SELECT target_type, target_college_id, target_user_id FROM Form_Assignments WHERE form_id = ? AND status = 'ACTIVE'")
      .all(frm.form_id) as Array<{
      target_type: string;
      target_college_id: string | null;
      target_user_id: string | null;
    }>;

    if (frm.scope_level === 'DISTRICT') {
      if (assigns.some((a) => a.target_type === 'ALL_COLLEGES')) {
        if (!hasNotificationDuplicate(db, refId, { recipient_role: 'COLLEGE_CONTROLLER', college_id: '' })) {
          deps.writeNotification(db, {
            recipient_role: 'COLLEGE_CONTROLLER',
            title,
            message: msg,
            category: 'FORM',
            reference_id: refId,
          });
          createdCount += 1;
        }
      } else {
        for (const a of assigns) {
          if (a.target_college_id) {
            if (!hasNotificationDuplicate(db, refId, { recipient_role: 'COLLEGE_CONTROLLER', college_id: a.target_college_id })) {
              deps.writeNotification(db, {
                recipient_role: 'COLLEGE_CONTROLLER',
                college_id: a.target_college_id,
                title,
                message: msg,
                category: 'FORM',
                reference_id: refId,
              });
              createdCount += 1;
            }
          }
        }
      }
    } else if (frm.owner_college_id) {
      if (assigns.some((a) => a.target_type === 'ALL_COLLEGE_TEACHERS')) {
        if (!hasNotificationDuplicate(db, refId, { recipient_role: 'TEACHER', college_id: frm.owner_college_id })) {
          deps.writeNotification(db, {
            recipient_role: 'TEACHER',
            college_id: frm.owner_college_id,
            title,
            message: msg,
            category: 'FORM',
            reference_id: refId,
          });
          createdCount += 1;
        }
      } else {
        for (const a of assigns) {
          if (a.target_user_id) {
            if (!hasNotificationDuplicate(db, refId, { recipient_user_id: a.target_user_id })) {
              deps.writeNotification(db, {
                recipient_user_id: a.target_user_id,
                college_id: frm.owner_college_id,
                title,
                message: msg,
                category: 'FORM',
                reference_id: refId,
              });
              createdCount += 1;
            }
          }
        }
      }
    }
  }

  return { created_count: createdCount };
}

export interface SendReminderInput {
  target_scope: 'TEACHER' | 'ALL_PENDING_TEACHERS' | 'COLLEGE' | 'ALL_PENDING_COLLEGES';
  exam_id?: string;
  target_user_id?: string;
  target_college_id?: string;
  subject_label?: string;
  custom_message?: string;
}

export function sendTargetedReminders(
  db: DatabaseSync,
  caller: GovernanceCaller,
  input: SendReminderInput,
  ipHash: string,
  deps: GovernanceDeps
): { sent_count: number; recipients: string[] } {
  const scope = String(input.target_scope || '').trim().toUpperCase();
  const examId = String(input.exam_id || '').trim();
  const customMsg = String(input.custom_message || '').trim();
  const recipients: string[] = [];
  let sentCount = 0;

  let examLabel = 'Active Examination';
  let deadlineNote = '';
  if (examId) {
    const ex = db
      .prepare('SELECT exam_code, exam_title, submission_deadline FROM Examinations WHERE exam_id = ?')
      .get(examId) as { exam_code: string; exam_title: string; submission_deadline: string } | undefined;
    if (ex) {
      examLabel = `${ex.exam_title} (${ex.exam_code})`;
      if (ex.submission_deadline) {
        deadlineNote = ` Deadline: ${ex.submission_deadline}.`;
      }
    }
  }

  if (scope === 'TEACHER' || scope === 'ALL_PENDING_TEACHERS') {
    if (!['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'].includes(caller.role)) {
      throw new Error('FORBIDDEN: Only College Controllers or Administrators can send teacher reminders.');
    }
    const collegeId = caller.role === 'COLLEGE_CONTROLLER' ? String(caller.college_id || '') : String(input.target_college_id || caller.college_id || '');
    if (!collegeId) {
      throw new Error('VALIDATION: College context is required to send teacher reminders.');
    }

    if (scope === 'TEACHER') {
      const targetUserId = String(input.target_user_id || '').trim();
      if (!targetUserId) throw new Error('VALIDATION: target_user_id is required.');
      const targetUser = db
        .prepare("SELECT user_id, full_name, college_id, role FROM Users WHERE user_id = ? AND is_active = 1")
        .get(targetUserId) as { user_id: string; full_name: string; college_id: string | null; role: string } | undefined;
      if (!targetUser || String(targetUser.college_id || '') !== collegeId) {
        throw new Error('FORBIDDEN: Target teacher does not belong to your college.');
      }

      const subjectLabel = String(input.subject_label || '').trim();
      const title = subjectLabel
        ? `Result Submission Reminder: ${subjectLabel}`
        : `Result Submission Reminder: ${examLabel}`;
      const message =
        customMsg ||
        `College Controller (${caller.full_name}) reminded you to finalize and submit pending marks${
          subjectLabel ? ` for ${subjectLabel}` : ''
        } in ${examLabel}.${deadlineNote}`;

      deps.writeNotification(db, {
        recipient_user_id: targetUser.user_id,
        recipient_role: 'TEACHER',
        college_id: collegeId,
        title,
        message,
        category: 'RESULT',
        reference_id: `NUDGE_TCH:${examId || 'GEN'}:${targetUser.user_id}:${Date.now()}`,
      });
      sentCount = 1;
      recipients.push(targetUser.full_name);
    } else {
      const assignments = db
        .prepare(
          `SELECT ta.assignment_id, ta.teacher_id, u.full_name AS teacher_name, s.subject_name, c.class_name, ts.status AS sub_status
           FROM Teacher_Assignments ta
           JOIN Users u ON u.user_id = ta.teacher_id AND u.is_active = 1
           LEFT JOIN Subjects s ON s.subject_id = ta.subject_id
           LEFT JOIN Classes c ON c.class_id = ta.class_id
           LEFT JOIN Teacher_Submissions ts ON ts.assignment_id = ta.assignment_id AND ts.exam_id = ?
           WHERE ta.college_id = ? AND ta.is_active = 1`
        )
        .all(examId, collegeId) as Array<{
        assignment_id: string;
        teacher_id: string;
        teacher_name: string;
        subject_name: string | null;
        class_name: string | null;
        sub_status: string | null;
      }>;

      const byTeacher = new Map<string, { name: string; subjects: string[] }>();
      for (const row of assignments) {
        const st = String(row.sub_status || 'NOT_STARTED').toUpperCase();
        if (st === 'SUBMITTED' || st === 'APPROVED') continue;
        const entry = byTeacher.get(row.teacher_id) || { name: row.teacher_name, subjects: [] };
        entry.subjects.push(`${row.subject_name || 'Subject'} (${row.class_name || ''})`);
        byTeacher.set(row.teacher_id, entry);
      }

      for (const [teacherId, info] of byTeacher.entries()) {
        const preview = info.subjects.slice(0, 3).join(', ') + (info.subjects.length > 3 ? ` +${info.subjects.length - 3} more` : '');
        deps.writeNotification(db, {
          recipient_user_id: teacherId,
          recipient_role: 'TEACHER',
          college_id: collegeId,
          title: `Pending Marks Reminder: ${examLabel}`,
          message:
            customMsg ||
            `College Controller (${caller.full_name}) sent a reminder for ${info.subjects.length} pending sheet(s): ${preview}.${deadlineNote}`,
          category: 'RESULT',
          reference_id: `NUDGE_TCH_BULK:${examId || 'GEN'}:${teacherId}:${Date.now()}`,
        });
        sentCount += 1;
        recipients.push(info.name);
      }
    }
  } else if (scope === 'COLLEGE' || scope === 'ALL_PENDING_COLLEGES') {
    if (!['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'].includes(caller.role)) {
      throw new Error('FORBIDDEN: Only District Focal Person or System Admin can remind colleges.');
    }

    if (scope === 'COLLEGE') {
      const collegeId = String(input.target_college_id || '').trim();
      if (!collegeId) throw new Error('VALIDATION: target_college_id is required.');
      const col = db
        .prepare('SELECT college_id, college_name, college_code FROM Colleges WHERE college_id = ?')
        .get(collegeId) as { college_id: string; college_name: string; college_code: string } | undefined;
      if (!col) throw new Error('NOT_FOUND: College not found.');

      deps.writeNotification(db, {
        recipient_role: 'COLLEGE_CONTROLLER',
        college_id: col.college_id,
        title: `District Submission Reminder: ${examLabel}`,
        message:
          customMsg ||
          `District Focal Person (${caller.full_name}) reminded ${col.college_name} (${col.college_code}) to finalize and submit consolidated results for ${examLabel}.${deadlineNote}`,
        category: 'RESULT',
        reference_id: `NUDGE_COL:${examId || 'GEN'}:${col.college_id}:${Date.now()}`,
      });
      sentCount = 1;
      recipients.push(col.college_name);
    } else {
      const activeColleges = db
        .prepare("SELECT college_id, college_name, college_code FROM Colleges WHERE status = 'ACTIVE'")
        .all() as Array<{ college_id: string; college_name: string; college_code: string }>;

      const submittedSet = new Set<string>();
      if (examId) {
        const latestRows = db
          .prepare(
            `SELECT college_id, status FROM College_Submissions WHERE exam_id = ? ORDER BY version_no DESC, submitted_at DESC`
          )
          .all(examId) as Array<{ college_id: string; status: string }>;
        const seen = new Set<string>();
        for (const r of latestRows) {
          if (seen.has(r.college_id)) continue;
          seen.add(r.college_id);
          if (r.status === 'SUBMITTED' || r.status === 'APPROVED') {
            submittedSet.add(r.college_id);
          }
        }
      }

      for (const col of activeColleges) {
        if (submittedSet.has(col.college_id)) continue;
        deps.writeNotification(db, {
          recipient_role: 'COLLEGE_CONTROLLER',
          college_id: col.college_id,
          title: `District Submission Reminder: ${examLabel}`,
          message:
            customMsg ||
            `District Focal Person (${caller.full_name}) reminded ${col.college_name} (${col.college_code}) to submit pending consolidated results for ${examLabel}.${deadlineNote}`,
          category: 'RESULT',
          reference_id: `NUDGE_COL_BULK:${examId || 'GEN'}:${col.college_id}:${Date.now()}`,
        });
        sentCount += 1;
        recipients.push(col.college_name);
      }
    }
  } else {
    throw new Error('VALIDATION: Invalid reminder target_scope.');
  }

  deps.writeAudit(
    db,
    caller,
    'REMINDER_SENT',
    'Notification',
    examId || scope,
    `Sent ${sentCount} reminder notification(s) via ${scope}.`,
    ipHash,
    { exam_id: examId || null }
  );

  return { sent_count: sentCount, recipients };
}

export function createDatabaseBackup(
  db: DatabaseSync,
  dbFilePath: string,
  options: {
    backupType: 'MANUAL' | 'DAILY_AUTO' | 'PRE_RESTORE';
    triggerUserId: string;
    actor: GovernanceCaller | null;
    notes: string;
    ipHash: string;
  },
  deps: Pick<GovernanceDeps, 'writeAudit' | 'writeNotification' | 'getSettingValue'>
): BackupLogRecord {
  const backupsDir = getBackupDir(dbFilePath);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const tag = options.backupType === 'DAILY_AUTO' ? 'DailyAuto' : options.backupType === 'PRE_RESTORE' ? 'PreRestore' : 'Manual';
  const fileName = `HED_Sargodha_${tag}_${stamp}_${crypto.randomUUID().slice(0, 6)}.sqlite`;
  const targetBackupPath = path.join(backupsDir, fileName);
  const escapedTarget = targetBackupPath.replace(/'/g, "''");

  db.exec(`VACUUM INTO '${escapedTarget}';`);
  const fileBytes = fs.readFileSync(targetBackupPath);
  const sha256 = crypto.createHash('sha256').update(fileBytes).digest('hex');
  const stats = fs.statSync(targetBackupPath);

  const backupId = `BKP-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const manifest = collectDatasetManifest(db, sha256, stats.size);

  fs.writeFileSync(`${targetBackupPath}.manifest.json`, JSON.stringify({
    backup_id: backupId,
    backup_type: options.backupType,
    created_at: now,
    ...manifest,
  }, null, 2));

  const enrichedNotes = `${options.notes} [28 tables · ${manifest.students} students · ${manifest.examinations} exams · ${manifest.result_entries} results · ${manifest.form_templates} forms · ${manifest.form_submissions} responses · ${manifest.uploaded_files} files · SHA256:${sha256.slice(0, 12)}]`;

  db.prepare(`
    INSERT INTO Backup_Logs (backup_id, backup_type, trigger_user_id, drive_file_id, drive_file_name, file_size_bytes, status, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'SUCCESS', ?, ?)
  `).run(backupId, options.backupType, options.triggerUserId, targetBackupPath, fileName, stats.size, enrichedNotes, now);

  const auditAction =
    options.backupType === 'DAILY_AUTO'
      ? 'DAILY_BACKUP_CREATED'
      : options.backupType === 'PRE_RESTORE'
        ? 'PRE_RESTORE_BACKUP_CREATED'
        : 'BACKUP_CREATED';

  deps.writeAudit(
    db,
    options.actor
      ? { user_id: options.actor.user_id, role: options.actor.role, college_id: options.actor.college_id }
      : null,
    auditAction,
    'Backup_Logs',
    backupId,
    `Created ${options.backupType} snapshot ${fileName} (${stats.size} bytes, SHA256:${sha256.slice(0, 12)})`,
    options.ipHash
  );

  // Prune old DAILY_AUTO files beyond retention policy (keep Backup_Logs audit records intact)
  if (options.backupType === 'DAILY_AUTO') {
    const retentionDays = Math.min(365, Math.max(3, Number(deps.getSettingValue(db, 'backup_retention_days', '30')) || 30));
    const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const oldDaily = db
      .prepare("SELECT drive_file_id FROM Backup_Logs WHERE backup_type = 'DAILY_AUTO' AND created_at < ?")
      .all(cutoffIso) as Array<{ drive_file_id: string }>;
    for (const row of oldDaily) {
      const candidate = path.resolve(String(row.drive_file_id || ''));
      if (candidate.startsWith(backupsDir + path.sep) && fs.existsSync(candidate)) {
        try {
          fs.unlinkSync(candidate);
          if (fs.existsSync(`${candidate}.manifest.json`)) {
            fs.unlinkSync(`${candidate}.manifest.json`);
          }
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  const saved = db.prepare('SELECT * FROM Backup_Logs WHERE backup_id = ?').get(backupId) as Record<string, unknown>;
  return {
    backup_id: String(saved.backup_id),
    backup_type: String(saved.backup_type) as BackupLogRecord['backup_type'],
    trigger_user_id: String(saved.trigger_user_id),
    drive_file_id: String(saved.drive_file_id || ''),
    drive_file_name: String(saved.drive_file_name || ''),
    file_size_bytes: Number(saved.file_size_bytes || 0),
    status: String(saved.status) as 'SUCCESS' | 'FAILED',
    notes: String(saved.notes || ''),
    created_at: String(saved.created_at),
    manifest,
    can_restore: true,
  };
}

export function runAutomatedDailyBackupIfDue(
  db: DatabaseSync,
  dbFilePath: string,
  deps: Pick<GovernanceDeps, 'writeAudit' | 'writeNotification' | 'getSettingValue'>,
  force = false
): { ran: boolean; reason?: string; backup?: BackupLogRecord } {
  const enabled = deps.getSettingValue(db, 'auto_daily_backup_enabled', 'true') !== 'false';
  if (!force && !enabled) {
    return { ran: false, reason: 'Automated daily backups are disabled in System Settings.' };
  }

  if (!force) {
    const todayUtc = new Date().toISOString().slice(0, 10);
    const latestDaily = db
      .prepare(
        "SELECT created_at FROM Backup_Logs WHERE backup_type IN ('DAILY_AUTO', 'DAILY_SCHEDULED') AND status = 'SUCCESS' ORDER BY created_at DESC LIMIT 1"
      )
      .get() as { created_at: string } | undefined;

    if (latestDaily) {
      const lastDate = String(latestDaily.created_at || '').slice(0, 10);
      const ageMs = Date.now() - Date.parse(String(latestDaily.created_at || ''));
      if (lastDate === todayUtc || (Number.isFinite(ageMs) && ageMs < 23 * 60 * 60 * 1000)) {
        return { ran: false, reason: 'Daily backup already completed for current cycle.' };
      }
    }
  }

  const backup = createDatabaseBackup(
    db,
    dbFilePath,
    {
      backupType: 'DAILY_AUTO',
      triggerUserId: 'SYSTEM_SCHEDULER',
      actor: null,
      notes: 'Automated daily snapshot covering all 28 database worksheets, exams, students, results, dynamic forms, responses, and uploaded files',
      ipHash: 'DAILY_SCHEDULER',
    },
    deps
  );

  return { ran: true, backup };
}

export function listBackupsWithManifest(db: DatabaseSync, dbFilePath: string): BackupLogRecord[] {
  const backupsDir = getBackupDir(dbFilePath);
  const rows = db.prepare('SELECT * FROM Backup_Logs ORDER BY created_at DESC LIMIT 120').all() as Array<
    Record<string, unknown>
  >;

  return rows.map((r) => {
    const filePath = String(r.drive_file_id || '');
    const resolved = filePath ? path.resolve(filePath) : '';
    const isConfined = Boolean(resolved && resolved.startsWith(backupsDir + path.sep) && fs.existsSync(resolved));
    const bType = String(r.backup_type);
    const manifest = isConfined ? readManifestSidecar(resolved) : null;
    return {
      backup_id: String(r.backup_id),
      backup_type: bType as BackupLogRecord['backup_type'],
      trigger_user_id: String(r.trigger_user_id),
      drive_file_id: filePath,
      drive_file_name: String(r.drive_file_name || ''),
      file_size_bytes: Number(r.file_size_bytes || 0),
      status: String(r.status) as 'SUCCESS' | 'FAILED',
      notes: String(r.notes || ''),
      created_at: String(r.created_at),
      manifest,
      can_restore:
        isConfined &&
        String(r.status) === 'SUCCESS' &&
        ['MANUAL', 'DAILY_AUTO', 'DAILY_SCHEDULED', 'PRE_RESTORE'].includes(bType),
    };
  });
}

const DOMAIN_TABLES_TO_RESTORE = [
  'Colleges',
  'Users',
  'Teachers',
  'Subjects',
  'Classes',
  'Teacher_Assignments',
  'Students',
  'Examinations',
  'Exam_Classes',
  'Exam_Subjects',
  'Student_Exam_Registrations',
  'Result_Entries',
  'Teacher_Submissions',
  'Subject_Summary',
  'College_Summary',
  'College_Submissions',
  'District_Reviews',
  'Form_Templates',
  'Form_Fields',
  'Form_Assignments',
  'Form_Submissions',
  'Form_Responses',
  'Form_File_Blobs',
  'Settings',
  'Notifications',
  'Notification_Reads',
  'Import_Logs',
] as const;

export function restoreDatabaseBackup(
  db: DatabaseSync,
  dbFilePath: string,
  caller: GovernanceCaller,
  currentTokenHash: string,
  payload: Record<string, unknown>,
  ipHash: string,
  deps: GovernanceDeps
): {
  restored: boolean;
  restored_from_backup_id: string;
  pre_restore_backup_id: string;
  restoration_log_id: string;
  restored_at: string;
  manifest: BackupDatasetManifest;
} {
  if (caller.role !== 'SYSTEM_ADMIN') {
    throw new Error('FORBIDDEN: Only System Administrator can restore backups.');
  }

  const backupId = String(payload.backup_id || '').trim();
  if (!backupId) {
    throw new Error('VALIDATION: backup_id is required.');
  }

  const backupRow = db.prepare('SELECT * FROM Backup_Logs WHERE backup_id = ?').get(backupId) as
    | Record<string, unknown>
    | undefined;
  if (!backupRow) {
    throw new Error('NOT_FOUND: Backup record not found.');
  }

  // Strict explicit confirmation guard (never restore without confirmation)
  const expectedPhrase = `RESTORE ${backupId}`;
  const confirmedFlag = payload.confirm === true;
  const providedPhrase = String(payload.confirmation_phrase || '').trim();
  if (!confirmedFlag || providedPhrase !== expectedPhrase) {
    deps.writeAudit(
      db,
      { user_id: caller.user_id, role: caller.role, college_id: caller.college_id },
      'BACKUP_RESTORE_REJECTED',
      'Backup_Logs',
      backupId,
      `Rejected unconfirmed restoration attempt for ${backupId}`,
      ipHash
    );
    throw new Error(
      `VALIDATION: Explicit confirmation is required before restoring a backup. Confirm checkbox and enter "${expectedPhrase}".`
    );
  }

  const backupsDir = getBackupDir(dbFilePath);
  const rawFilePath = String(backupRow.drive_file_id || '');
  const resolvedBackupPath = rawFilePath ? path.resolve(rawFilePath) : '';
  if (!resolvedBackupPath || !resolvedBackupPath.startsWith(backupsDir + path.sep) || !fs.existsSync(resolvedBackupPath)) {
    throw new Error('NOT_FOUND: Backup snapshot file could not be verified inside the protected backup directory.');
  }

  const srcDb = new DatabaseSync(resolvedBackupPath, { readOnly: true });
  try {
    const integrity = srcDb.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
    if (!integrity || String(integrity.integrity_check).toLowerCase() !== 'ok') {
      throw new Error('VALIDATION: Backup archive failed SQLite integrity verification.');
    }

    const srcTables = new Set(
      (
        srcDb
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((t) => t.name)
    );
    for (const requiredTable of ['Users', 'Colleges', 'Examinations', 'Students', 'Result_Entries', 'Form_Templates', 'Settings']) {
      if (!srcTables.has(requiredTable)) {
        throw new Error(`VALIDATION: Backup snapshot is missing required table ${requiredTable}.`);
      }
    }

    // Create automatic pre-restore safety snapshot before altering live tables
    const preRestore = createDatabaseBackup(
      db,
      dbFilePath,
      {
        backupType: 'PRE_RESTORE',
        triggerUserId: caller.user_id,
        actor: caller,
        notes: `Automatic safety snapshot created prior to restoring ${backupId}`,
        ipHash,
      },
      deps
    );

    const callerSession = db
      .prepare('SELECT * FROM Sessions WHERE token_hash = ? LIMIT 1')
      .get(currentTokenHash) as Record<string, unknown> | undefined;

    const getTableColumns = (targetDb: DatabaseSync, tableName: string): string[] => {
      const cols = targetDb.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
      return cols.map((c) => c.name);
    };

    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const table of DOMAIN_TABLES_TO_RESTORE) {
        if (!srcTables.has(table)) continue;
        const destCols = getTableColumns(db, table);
        const srcColSet = new Set(getTableColumns(srcDb, table));
        const sharedCols = destCols.filter((c) => srcColSet.has(c));
        if (sharedCols.length === 0) continue;

        db.prepare(`DELETE FROM ${table}`).run();

        const colList = sharedCols.map((c) => `"${c}"`).join(', ');
        const placeholders = sharedCols.map(() => '?').join(', ');
        const rows = srcDb.prepare(`SELECT ${colList} FROM ${table}`).all() as Array<Record<string, unknown>>;
        if (rows.length > 0) {
          const ins = db.prepare(`INSERT INTO ${table} (${colList}) VALUES (${placeholders})`);
          for (const row of rows) {
            ins.run(...sharedCols.map((c) => (row[c] === undefined ? null : (row[c] as string | number | null))));
          }
        }
      }

      // Restore missing historical Backup_Logs & Audit_Logs rows while keeping post-backup audit/backup history intact
      for (const preserveTable of ['Backup_Logs', 'Audit_Logs'] as const) {
        if (!srcTables.has(preserveTable)) continue;
        const destCols = getTableColumns(db, preserveTable);
        const srcColSet = new Set(getTableColumns(srcDb, preserveTable));
        const sharedCols = destCols.filter((c) => srcColSet.has(c));
        if (sharedCols.length === 0) continue;
        const colList = sharedCols.map((c) => `"${c}"`).join(', ');
        const placeholders = sharedCols.map(() => '?').join(', ');
        const rows = srcDb.prepare(`SELECT ${colList} FROM ${preserveTable}`).all() as Array<Record<string, unknown>>;
        const ins = db.prepare(`INSERT OR IGNORE INTO ${preserveTable} (${colList}) VALUES (${placeholders})`);
        for (const row of rows) {
          ins.run(...sharedCols.map((c) => (row[c] === undefined ? null : (row[c] as string | number | null))));
        }
      }

      // Preserve the restoring admin's active session so they remain authenticated seamlessly
      if (callerSession) {
        db.prepare(`
          INSERT OR REPLACE INTO Sessions (
            session_id, token_hash, user_id, role, college_id, ip_hash, user_agent, issued_at, last_activity_at, expires_at, revoked
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
          String(callerSession.session_id),
          String(callerSession.token_hash),
          String(callerSession.user_id),
          String(callerSession.role),
          callerSession.college_id ? String(callerSession.college_id) : null,
          String(callerSession.ip_hash || ''),
          String(callerSession.user_agent || ''),
          String(callerSession.issued_at),
          new Date().toISOString(),
          String(callerSession.expires_at)
        );
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }

    const restoredAt = new Date().toISOString();
    const restorationLogId = `RST-${crypto.randomUUID().slice(0, 10)}`;
    const fileBytes = fs.readFileSync(resolvedBackupPath);
    const sha256 = crypto.createHash('sha256').update(fileBytes).digest('hex');
    const manifest = collectDatasetManifest(db, sha256, fileBytes.length);

    db.prepare(`
      INSERT INTO Backup_Logs (backup_id, backup_type, trigger_user_id, drive_file_id, drive_file_name, file_size_bytes, status, notes, created_at)
      VALUES (?, 'RESTORE', ?, ?, ?, ?, 'SUCCESS', ?, ?)
    `).run(
      restorationLogId,
      caller.user_id,
      resolvedBackupPath,
      String(backupRow.drive_file_name || path.basename(resolvedBackupPath)),
      fileBytes.length,
      `Restored database from ${backupId} (pre-restore snapshot: ${preRestore.backup_id}). Verified ${manifest.students} students, ${manifest.examinations} exams, ${manifest.result_entries} results, ${manifest.form_templates} forms.`,
      restoredAt
    );

    deps.writeAudit(
      db,
      { user_id: caller.user_id, role: caller.role, college_id: caller.college_id },
      'BACKUP_RESTORED',
      'Backup_Logs',
      backupId,
      `Restored system database from backup ${backupId} (${backupRow.drive_file_name}); pre-restore safety snapshot ${preRestore.backup_id}`,
      ipHash
    );

    deps.writeNotification(db, {
      recipient_role: 'SYSTEM_ADMIN',
      title: `Backup Restored: ${backupRow.drive_file_name}`,
      message: `System Administrator restored backup ${backupId}. Pre-restore snapshot ${preRestore.backup_id} was preserved automatically.`,
      category: 'SYSTEM',
      reference_id: restorationLogId,
    });

    return {
      restored: true,
      restored_from_backup_id: backupId,
      pre_restore_backup_id: preRestore.backup_id,
      restoration_log_id: restorationLogId,
      restored_at: restoredAt,
      manifest,
    };
  } finally {
    srcDb.close();
  }
}

export function getSecurityStatus(
  db: DatabaseSync,
  deps: Pick<GovernanceDeps, 'getSettingValue'>
): SecurityStatusResponse {
  const nowIso = new Date().toISOString();
  const countSql = (sql: string, ...args: Array<string | number>): number =>
    Number((db.prepare(sql).get(...args) as { cnt: number } | undefined)?.cnt || 0);

  const lastBackup = db
    .prepare("SELECT created_at FROM Backup_Logs WHERE status = 'SUCCESS' AND backup_type != 'RESTORE' ORDER BY created_at DESC LIMIT 1")
    .get() as { created_at: string } | undefined;

  const lastDailyBackup = db
    .prepare("SELECT created_at FROM Backup_Logs WHERE status = 'SUCCESS' AND backup_type IN ('DAILY_AUTO', 'DAILY_SCHEDULED') ORDER BY created_at DESC LIMIT 1")
    .get() as { created_at: string } | undefined;

  const lastRestore = db
    .prepare("SELECT created_at FROM Backup_Logs WHERE status = 'SUCCESS' AND backup_type = 'RESTORE' ORDER BY created_at DESC LIMIT 1")
    .get() as { created_at: string } | undefined;

  return {
    active_sessions_count: countSql(
      'SELECT COUNT(*) AS cnt FROM Sessions WHERE revoked = 0 AND expires_at > ?',
      nowIso
    ),
    locked_accounts_count: countSql(
      'SELECT COUNT(*) AS cnt FROM Users WHERE locked_until IS NOT NULL AND locked_until > ?',
      nowIso
    ),
    must_change_password_count: countSql(
      'SELECT COUNT(*) AS cnt FROM Users WHERE is_active = 1 AND must_change_password = 1'
    ),
    total_audit_logs: countSql('SELECT COUNT(*) AS cnt FROM Audit_Logs'),
    total_backups: countSql("SELECT COUNT(*) AS cnt FROM Backup_Logs WHERE backup_type != 'RESTORE'"),
    last_backup_at: lastBackup?.created_at || null,
    last_daily_auto_backup_at: lastDailyBackup?.created_at || null,
    last_restore_at: lastRestore?.created_at || null,
    auto_daily_backup_enabled: deps.getSettingValue(db, 'auto_daily_backup_enabled', 'true') !== 'false',
    backup_retention_days: Number(deps.getSettingValue(db, 'backup_retention_days', '30')) || 30,
    max_upload_mb: Number(deps.getSettingValue(db, 'max_upload_mb', '5')) || 5,
    session_ttl_minutes: Number(deps.getSettingValue(db, 'session_ttl_minutes', '480')) || 480,
    session_idle_minutes: Number(deps.getSettingValue(db, 'session_idle_minutes', '60')) || 60,
    in_app_notifications_enabled: deps.getSettingValue(db, 'enable_in_app_notifications', 'true') !== 'false',
    future_email_notifications_enabled:
      deps.getSettingValue(db, 'future_email_notifications_enabled', 'false') === 'true',
    future_whatsapp_notifications_enabled:
      deps.getSettingValue(db, 'future_whatsapp_notifications_enabled', 'false') === 'true',
    protections: [
      {
        code: 'CREDENTIAL_ISOLATION',
        label: 'Credential Protection',
        detail: 'Passwords hashed with per-user salt + scrypt pepper; password hashes and tokens are never returned by APIs or UI.',
      },
      {
        code: 'SESSION_SECURITY',
        label: 'Secure Session Tokens',
        detail: 'Bearer tokens stored server-side as SHA-256 digests with TTL, idle timeout, and immediate revocation on logout/reset.',
      },
      {
        code: 'RBAC_AND_DATA_ISOLATION',
        label: 'Role & College Data Isolation',
        detail: 'Server-side RBAC enforces strict College_ID and Teacher_ID scoping on student PII, marks, and form submissions.',
      },
      {
        code: 'UPLOAD_VALIDATION',
        label: 'Uploaded File Validation',
        detail: 'Attachments validated by MIME type, safe filename sanitization, allowlisted extensions, and configured MB caps.',
      },
      {
        code: 'IMMUTABLE_HISTORY',
        label: 'Historical & Audit Preservation',
        detail: 'Audit_Logs are append-only; locked exams, submissions, and student records cannot be deleted.',
      },
      {
        code: 'CONFIRMED_RESTORE',
        label: 'Confirmed Backup Restoration',
        detail: 'Restoring any backup requires System Admin role, explicit confirmation phrase, integrity verification, and an automatic pre-restore snapshot.',
      },
    ],
  };
}
