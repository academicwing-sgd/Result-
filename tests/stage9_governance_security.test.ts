import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage9_'));
const tempDbPath = path.join(tempDir, 'stage9_test.sqlite');
process.env.SQLITE_DB_PATH = tempDbPath;

let server: http.Server;
let baseUrl = '';

async function api(
  method: string,
  route: string,
  token?: string | null,
  body?: Record<string, unknown>
): Promise<{ status: number; json: { ok: boolean; data?: any; error?: string } }> {
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as { ok: boolean; data?: any; error?: string };
  return { status: res.status, json };
}

before(async () => {
  const app = await createApp({ attachFrontend: false });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  resetDbHandleForTests();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('Stage 9: Centralized Notifications (12 Events + Per-User Read Isolation), Audit Logs, Automated Backups, Confirmed Restore & Data Security', async () => {
  // 1. Setup Admin, District Focal Person, Colleges A & B, Controllers A & B
  const adminClaim = await api('POST', '/api/auth/claim-admin', null, {
    username: 'sysadmin',
    password: 'AdminPassword!1',
    full_name: 'System Admin Sargodha',
    email: 'admin@hed.pk',
    phone: '03000000001',
  });
  assert.equal(adminClaim.status, 201);
  const adminToken = adminClaim.json.data.token as string;

  await api('POST', '/api/users', adminToken, {
    username: 'focal.sgd',
    password: 'FocalPassword!1',
    full_name: 'District Focal Person',
    role: 'DISTRICT_FOCAL_PERSON',
  });
  const focalToken = (
    await api('POST', '/api/auth/login', null, { username: 'focal.sgd', password: 'FocalPassword!1' })
  ).json.data.token as string;

  const colAId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-901',
      college_name: 'Govt. Graduate College Sargodha',
      tehsil: 'Sargodha',
      gender_type: 'BOYS',
    })
  ).json.data.college_id as string;

  const colBId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-902',
      college_name: 'Govt. Associate College Kot Momin',
      tehsil: 'Kot Momin',
      gender_type: 'GIRLS',
    })
  ).json.data.college_id as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.a',
    password: 'CtrlPassword!1',
    full_name: 'Controller College A',
    role: 'COLLEGE_CONTROLLER',
    college_id: colAId,
  });
  const ctrlAToken = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.a', password: 'CtrlPassword!1' })
  ).json.data.token as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.b',
    password: 'CtrlPassword!2',
    full_name: 'Controller College B',
    role: 'COLLEGE_CONTROLLER',
    college_id: colBId,
  });
  const ctrlBToken = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.b', password: 'CtrlPassword!2' })
  ).json.data.token as string;

  // Test failed login + logout auditing
  const failedLogin = await api('POST', '/api/auth/login', null, {
    username: 'ctrl.a',
    password: 'WrongPassword!',
  });
  assert.equal(failedLogin.status, 401);

  const tempSess = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.b', password: 'CtrlPassword!2' })
  ).json.data.token as string;
  const logoutRes = await api('POST', '/api/auth/logout', tempSess);
  assert.equal(logoutRes.status, 200);

  // 2. Notification Trigger #1: Teacher account created + Password reset audit
  const t1User = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.one',
    password: 'TempPassword!1',
    full_name: 'Prof. Imran Ali',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  assert.equal(t1User.status, 201);
  const t1UserId = t1User.json.data.user_id as string;
  const t1Id = t1User.json.data.teacher_id as string;

  const t2User = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.two',
    password: 'TempPassword!2',
    full_name: 'Prof. Ayesha Noor',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  assert.equal(t2User.status, 201);
  const t2Id = t2User.json.data.teacher_id as string;

  // Password reset audited
  const resetRes = await api('POST', `/api/users/${t1UserId}/reset-password`, ctrlAToken, {
    newPassword: 'TempPassword!9',
  });
  assert.equal(resetRes.status, 200);

  const t1Pre = (await api('POST', '/api/auth/login', null, { username: 'tch.one', password: 'TempPassword!9' })).json.data
    .token as string;
  await api('POST', '/api/auth/change-password', t1Pre, {
    currentPassword: 'TempPassword!9',
    newPassword: 'TeacherPassword!1',
  });
  const t1Token = (await api('POST', '/api/auth/login', null, { username: 'tch.one', password: 'TeacherPassword!1' })).json
    .data.token as string;

  const t2Pre = (await api('POST', '/api/auth/login', null, { username: 'tch.two', password: 'TempPassword!2' })).json.data
    .token as string;
  await api('POST', '/api/auth/change-password', t2Pre, {
    currentPassword: 'TempPassword!2',
    newPassword: 'TeacherPassword!2',
  });
  const t2Token = (await api('POST', '/api/auth/login', null, { username: 'tch.two', password: 'TeacherPassword!2' })).json
    .data.token as string;

  const t1InboxAfterCreate = await api('GET', '/api/notifications', t1Token);
  assert.equal(t1InboxAfterCreate.status, 200);
  assert.ok(
    t1InboxAfterCreate.json.data.items.some((n: any) => String(n.title).includes('Teacher Account Created')),
    'Teacher 1 should receive welcome notification on account creation'
  );

  // 3. Notification Trigger #2: Assignment created & status toggled
  const yr1Id = (
    await api('POST', '/api/classes', focalToken, {
      class_code: 'HSSC1',
      class_name: 'First Year FSc',
      year_level: 1,
      program_group: 'Science',
    })
  ).json.data.class_id as string;

  const engId = (
    await api('POST', '/api/subjects', focalToken, {
      subject_code: 'ENG',
      subject_name: 'English',
      stream: 'Compulsory',
      default_max_marks: 100,
      default_pass_marks: 33,
      grading_mode: 'MARKS',
    })
  ).json.data.subject_id as string;

  const asgRes = await api('POST', '/api/controller/assignments', ctrlAToken, {
    teacher_id: t1Id,
    class_id: yr1Id,
    subject_id: engId,
    academic_session: '2026-2027',
  });
  assert.equal(asgRes.status, 201);
  const asgId = asgRes.json.data.assignment_id as string;

  await api('PATCH', `/api/controller/assignments/${asgId}/status`, ctrlAToken, { is_active: false });
  await api('PATCH', `/api/controller/assignments/${asgId}/status`, ctrlAToken, { is_active: true });

  const t1AfterAsg = await api('GET', '/api/notifications', t1Token);
  assert.ok(
    t1AfterAsg.json.data.items.some((n: any) => n.reference_id === asgId && String(n.title).includes('Subject Assigned')),
    'Teacher should be notified when assignment is created'
  );
  assert.ok(
    t1AfterAsg.json.data.items.some((n: any) => n.reference_id === asgId && String(n.title).includes('Assignment Deactivated')),
    'Teacher should be notified when assignment status changes'
  );

  // 4. Notification Trigger #3: Examination activated (notifies BOTH Controller & Teacher)
  const soonDeadline = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const examRes = await api('POST', '/api/examinations', focalToken, {
    exam_code: 'DEC-2026-S9',
    exam_title: 'Stage 9 Send-Up Exam',
    exam_type: 'SENDUP',
    academic_session: '2026-2027',
    start_date: '2026-12-01',
    end_date: '2026-12-10',
    submission_deadline: soonDeadline,
    status: 'DRAFT',
    classes: [yr1Id],
    subjects: [{ class_id: yr1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 }],
  });
  assert.equal(examRes.status, 201);
  const examId = examRes.json.data.exam_id as string;

  const activateExam = await api('PATCH', `/api/examinations/${examId}/status`, focalToken, { status: 'ACTIVE' });
  assert.equal(activateExam.status, 200);

  const ctrlAAfterExam = await api('GET', '/api/notifications', ctrlAToken);
  const t1AfterExam = await api('GET', '/api/notifications', t1Token);
  const t2AfterExam = await api('GET', '/api/notifications', t2Token);
  const examNotifT1 = t1AfterExam.json.data.items.find(
    (n: any) => n.reference_id === examId && String(n.title).includes('Examination Activated')
  );
  const examNotifCtrl = ctrlAAfterExam.json.data.items.find(
    (n: any) => n.reference_id === examId && String(n.title).includes('Examination Activated')
  );
  assert.ok(examNotifCtrl, 'Controller should be notified when exam is activated');
  assert.ok(examNotifT1, 'Teacher should be notified when exam is activated');

  // Verify per-user read isolation on role-broadcast notification!
  const markT1Read = await api('POST', `/api/notifications/${examNotifT1.notification_id}/read`, t1Token);
  assert.equal(markT1Read.status, 200);
  const t1Check = await api('GET', '/api/notifications', t1Token);
  const t2Check = await api('GET', '/api/notifications', t2Token);
  assert.equal(
    t1Check.json.data.items.find((n: any) => n.notification_id === examNotifT1.notification_id).is_read,
    true,
    'Teacher 1 should see role-broadcast alert as read'
  );
  assert.equal(
    t2Check.json.data.items.find((n: any) => n.notification_id === examNotifT1.notification_id).is_read,
    false,
    'Teacher 2 must still see role-broadcast alert as unread!'
  );

  // Teacher 2 cannot mark Teacher 1's private notification read (403)
  const t1PrivateNotif = t1InboxAfterCreate.json.data.items.find((n: any) => n.recipient_user_id === t1UserId);
  assert.ok(t1PrivateNotif);
  const forbiddenMark = await api('POST', `/api/notifications/${t1PrivateNotif.notification_id}/read`, t2Token);
  assert.equal(forbiddenMark.status, 403);

  // 5. Notification Trigger #5, #6, #7, #8, #9: Results workflow notifications + Student Import audit
  const importRes = await api('POST', '/api/controller/students/import', ctrlAToken, {
    file_name: 'students_stage9.csv',
    rows: [
      { roll_no: '901', student_name: 'Student Nine One', class_id: yr1Id, enrolled_subject_ids: [engId] },
      { roll_no: '902', student_name: 'Student Nine Two', class_id: yr1Id, enrolled_subject_ids: [engId] },
    ],
  });
  assert.equal(importRes.status, 201);

  const studentsList = await api('GET', `/api/controller/students?class_id=${yr1Id}`, ctrlAToken);
  assert.equal(studentsList.status, 200);
  const stIds = studentsList.json.data.map((s: any) => s.student_id) as string[];
  assert.equal(stIds.length, 2);

  // College B controller cannot read College A students (student PII isolation)
  const crossCollegeStudents = await api('GET', `/api/controller/students?college_id=${colAId}`, ctrlBToken);
  assert.equal(crossCollegeStudents.status, 403);

  const sub1 = await api('POST', '/api/teacher/sheet/submit', t1Token, {
    exam_id: examId,
    assignment_id: asgId,
    entries: [
      { student_id: stIds[0], marks_obtained: 82 },
      { student_id: stIds[1], marks_obtained: 45 },
    ],
  });
  assert.equal(sub1.status, 201);
  const teacherSubId = sub1.json.data.submission_id as string;

  // Controller notified of teacher submission
  const ctrlAfterTeacherSub = await api('GET', '/api/notifications', ctrlAToken);
  assert.ok(
    ctrlAfterTeacherSub.json.data.items.some((n: any) => n.reference_id === teacherSubId),
    'Controller should receive notification when teacher submits results'
  );

  // Controller returns then approves
  await api('POST', `/api/controller/submissions/${teacherSubId}/review`, ctrlAToken, {
    decision: 'RETURNED',
    remarks: 'Recheck student 902',
  });
  await api('POST', '/api/teacher/sheet/submit', t1Token, {
    exam_id: examId,
    assignment_id: asgId,
    entries: [
      { student_id: stIds[0], marks_obtained: 82 },
      { student_id: stIds[1], marks_obtained: 52 },
    ],
  });
  await api('POST', `/api/controller/submissions/${teacherSubId}/review`, ctrlAToken, {
    decision: 'APPROVED',
    remarks: 'Approved',
  });

  const t1AfterReviews = await api('GET', '/api/notifications', t1Token);
  assert.ok(
    t1AfterReviews.json.data.items.some((n: any) => String(n.title).includes('Returned')),
    'Teacher should be notified when Controller returns results'
  );
  assert.ok(
    t1AfterReviews.json.data.items.some((n: any) => String(n.title).includes('Approved')),
    'Teacher should be notified when Controller approves results'
  );

  // College submits final report -> District notified; District accepts -> Controller notified
  const colSubRes = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-12',
    controller_note: 'Final verified submission',
  });
  assert.equal(colSubRes.status, 201);
  const colSubId = colSubRes.json.data.college_submission_id as string;

  const focalAfterColSub = await api('GET', '/api/notifications', focalToken);
  assert.ok(
    focalAfterColSub.json.data.items.some((n: any) => n.reference_id === colSubId),
    'District Focal Person should be notified when college submits final report'
  );

  const distAccept = await api('POST', `/api/district/submissions/${colSubId}/review`, focalToken, {
    decision: 'DISTRICT_ACCEPTED',
    remarks: 'Accepted by HED Sargodha',
  });
  assert.equal(distAccept.status, 200);

  const ctrlAfterDistAccept = await api('GET', '/api/notifications', ctrlAToken);
  assert.ok(
    ctrlAfterDistAccept.json.data.items.some(
      (n: any) => n.reference_id === colSubId && String(n.title).includes('Accepted')
    ),
    'Controller should be notified when District accepts report'
  );

  // 6. Notification Trigger #10, #11, #12 + File Upload Validation: Dynamic Forms + Approaching Deadlines
  const soonFormDeadline = new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString();
  const formRes = await api('POST', '/api/forms', focalToken, {
    title: 'Stage 9 Lab Safety Checklist',
    description: 'Mandatory compliance form',
    scope_level: 'DISTRICT',
    is_mandatory: true,
    deadline_at: soonFormDeadline,
    publish_now: false,
    sections: [{ section_id: 's1', title: 'General', order: 0, is_repeatable: false }],
    fields: [
      {
        field_id: 'f_note',
        section_id: 's1',
        field_order: 0,
        field_key: 'note',
        label: 'Safety Note',
        field_type: 'SHORT_TEXT',
        is_required: true,
      },
      {
        field_id: 'f_doc',
        section_id: 's1',
        field_order: 1,
        field_key: 'doc',
        label: 'Inspection Document',
        field_type: 'FILE_UPLOAD',
        is_required: true,
      },
    ],
    assignments: [{ target_type: 'COLLEGES', target_college_id: colAId }],
  });
  assert.equal(formRes.status, 201);
  const formId = formRes.json.data.form_id as string;

  // Edit form slightly to test FORM_UPDATED audit, then publish to emit FORM_STATUS_PUBLISHED + notification
  await api('PUT', `/api/forms/${formId}`, focalToken, {
    title: 'Stage 9 Lab Safety Checklist',
    description: 'Mandatory compliance form (Updated)',
    scope_level: 'DISTRICT',
    is_mandatory: true,
    deadline_at: soonFormDeadline,
    sections: [{ section_id: 's1', title: 'General', order: 0, is_repeatable: false }],
    fields: [
      {
        field_id: 'f_note',
        section_id: 's1',
        field_order: 0,
        field_key: 'note',
        label: 'Safety Note',
        field_type: 'SHORT_TEXT',
        is_required: true,
      },
      {
        field_id: 'f_doc',
        section_id: 's1',
        field_order: 1,
        field_key: 'doc',
        label: 'Inspection Document',
        field_type: 'FILE_UPLOAD',
        is_required: true,
      },
    ],
    assignments: [{ target_type: 'COLLEGES', target_college_id: colAId }],
  });

  const publishForm = await api('PATCH', `/api/forms/${formId}/status`, focalToken, { status: 'PUBLISHED' });
  assert.equal(publishForm.status, 200);

  const ctrlAfterFormPub = await api('GET', '/api/notifications', ctrlAToken);
  assert.ok(
    ctrlAfterFormPub.json.data.items.some(
      (n: any) => n.reference_id === formId && String(n.title).includes('New District Form')
    ),
    'Assigned College Controller should be notified when dynamic form is published'
  );

  // Disallowed executable file upload MUST be rejected (400)
  const badUpload = await api('POST', `/api/forms/${formId}/upload`, ctrlAToken, {
    field_type: 'FILE_UPLOAD',
    file_name: 'payload.exe',
    mime_type: 'application/x-msdownload',
    data_base64: Buffer.from('MZ9000').toString('base64'),
  });
  assert.equal(badUpload.status, 400);

  // Valid PDF upload + form submission notifies District Focal Person
  const goodUpload = await api('POST', `/api/forms/${formId}/upload`, ctrlAToken, {
    field_type: 'FILE_UPLOAD',
    file_name: 'safety_cert.pdf',
    mime_type: 'application/pdf',
    data_base64: Buffer.from('%PDF-1.4\n%Stage 9 safety certificate\n').toString('base64'),
  });
  assert.equal(goodUpload.status, 201);

  const formSubmit = await api('POST', `/api/forms/${formId}/submit`, ctrlAToken, {
    answers: {
      note: 'All fire extinguishers verified.',
      doc: goodUpload.json.data,
    },
  });
  assert.equal(formSubmit.status, 201);
  const formSubId = formSubmit.json.data.submission.form_submission_id as string;

  const focalAfterFormSub = await api('GET', '/api/notifications', focalToken);
  assert.ok(
    focalAfterFormSub.json.data.items.some(
      (n: any) => n.reference_id === formSubId && String(n.title).includes('Form Response Submitted')
    ),
    'Form owner should receive notification when form submission arrives'
  );

  // Approaching deadlines sweep (exam + form) & deduplication
  // Note: prior GET /api/notifications calls already triggered sweepApproachingDeadlines once automatically;
  // check that approaching deadline notifications exist in both Controller and Teacher feeds and that explicit sweep does not duplicate.
  const sweep = await api('POST', '/api/notifications/check-deadlines', focalToken);
  assert.equal(sweep.status, 200);
  assert.equal(sweep.json.data.created_count, 0, 'Duplicate approaching-deadline reminders must be suppressed');

  const ctrlAfterDeadlineCheck = await api('GET', '/api/notifications', ctrlAToken);
  assert.ok(
    ctrlAfterDeadlineCheck.json.data.items.some((n: any) => String(n.title).includes('Submission Deadline Approaching')),
    'Controller should receive approaching exam deadline alert'
  );
  assert.ok(
    ctrlAfterDeadlineCheck.json.data.items.some((n: any) => String(n.title).includes('Form Deadline Approaching')),
    'Controller should receive approaching form deadline alert'
  );

  // Mark all read works cleanly for ctrlA
  const markAllCtrl = await api('POST', '/api/notifications/read-all', ctrlAToken);
  assert.equal(markAllCtrl.status, 200);
  const ctrlUnreadAfterAll = await api('GET', '/api/notifications?unread_only=true', ctrlAToken);
  assert.equal(ctrlUnreadAfterAll.json.data.unread_count, 0);

  // 7. Reports Generation + Export Audit + Settings Update Audit
  const rptRes = await api('GET', `/api/reports/overview?exam_id=${examId}`, focalToken);
  assert.equal(rptRes.status, 200);
  const exportAudit = await api('POST', '/api/reports/audit-export', focalToken, {
    format: 'PDF',
    report_type: 'CONSOLIDATED_DISTRICT_REPORT',
    exam_id: examId,
  });
  assert.equal(exportAudit.status, 200);

  const settingsUpdate = await api('PUT', '/api/settings', adminToken, {
    updates: [
      { setting_key: 'future_email_notifications_enabled', setting_value: 'false' },
      { setting_key: 'backup_retention_days', setting_value: '30' },
    ],
  });
  assert.equal(settingsUpdate.status, 200);

  // 8. Automated Daily Backups, Manifest Coverage & Confirmed Restoration
  // Non-admin cannot access backups or security status (403)
  assert.equal((await api('GET', '/api/backups', focalToken)).status, 403);
  assert.equal((await api('POST', '/api/backups/run', ctrlAToken)).status, 403);
  assert.equal((await api('POST', '/api/backups/run-daily', focalToken)).status, 403);
  assert.equal((await api('GET', '/api/governance/security-status', focalToken)).status, 403);

  const secStatus = await api('GET', '/api/governance/security-status', adminToken);
  assert.equal(secStatus.status, 200);
  assert.equal(secStatus.json.data.in_app_notifications_enabled, true);
  assert.equal(secStatus.json.data.future_email_notifications_enabled, false);
  assert.equal(secStatus.json.data.future_whatsapp_notifications_enabled, false);
  assert.ok(secStatus.json.data.protections.some((p: any) => p.code === 'CREDENTIAL_ISOLATION'));

  // Create manual snapshot BEFORE post-snapshot mutation
  const manualBackup = await api('POST', '/api/backups/run', adminToken, {
    notes: 'Pre-mutation baseline snapshot',
  });
  assert.equal(manualBackup.status, 201);
  const baselineBackupId = manualBackup.json.data.backup_id as string;
  assert.equal(manualBackup.json.data.manifest.worksheets, 28);
  assert.ok(manualBackup.json.data.manifest.students >= 2);
  assert.ok(manualBackup.json.data.manifest.uploaded_files >= 1);
  assert.ok(manualBackup.json.data.manifest.result_entries >= 2);

  // Mutate database AFTER snapshot: add an extra student & change a setting
  const extraStudent = await api('POST', '/api/controller/students', ctrlAToken, {
    roll_no: '999',
    student_name: 'Post Snapshot Ephemeral Student',
    class_id: yr1Id,
    enrolled_subject_ids: [engId],
  });
  assert.equal(extraStudent.status, 201);
  await api('PUT', '/api/settings', adminToken, {
    updates: [{ setting_key: 'backup_retention_days', setting_value: '99' }],
  });

  // Unconfirmed restore MUST be rejected (400) and leave data untouched
  const unconfirmedRestore = await api('POST', `/api/backups/${baselineBackupId}/restore`, adminToken, {
    confirm: false,
    confirmation_phrase: `RESTORE ${baselineBackupId}`,
  });
  assert.equal(unconfirmedRestore.status, 400);

  const wrongPhraseRestore = await api('POST', `/api/backups/${baselineBackupId}/restore`, adminToken, {
    confirm: true,
    confirmation_phrase: 'WRONG PHRASE',
  });
  assert.equal(wrongPhraseRestore.status, 400);

  // Extra student still exists after rejected restore
  const afterRejectedStudents = await api('GET', `/api/controller/students?class_id=${yr1Id}`, ctrlAToken);
  assert.equal(afterRejectedStudents.json.data.length, 3);

  // Confirmed restore MUST succeed, revert student 999 & setting '99', preserve audit/backup history + admin session
  const confirmedRestore = await api('POST', `/api/backups/${baselineBackupId}/restore`, adminToken, {
    confirm: true,
    confirmation_phrase: `RESTORE ${baselineBackupId}`,
  });
  assert.equal(confirmedRestore.status, 200);
  assert.equal(confirmedRestore.json.data.restored_from_backup_id, baselineBackupId);
  assert.ok(confirmedRestore.json.data.pre_restore_backup_id);

  const adminMe = await api('GET', '/api/auth/me', adminToken);
  assert.equal(adminMe.status, 200, 'Active admin session must survive confirmed restoration');

  const studentsAfterRestore = await api('GET', `/api/controller/students?class_id=${yr1Id}`, ctrlAToken);
  assert.equal(studentsAfterRestore.json.data.length, 2, 'Post-snapshot student 999 must be rolled back on restore');

  const settingsAfterRestore = await api('GET', '/api/settings', adminToken);
  const retSetting = settingsAfterRestore.json.data.find((s: any) => s.setting_key === 'backup_retention_days');
  assert.equal(retSetting.setting_value, '30', 'Setting should be restored to pre-mutation value 30');

  // Automated daily backup endpoint works and marks DAILY_AUTO
  const dailyRun = await api('POST', '/api/backups/run-daily', adminToken, { force: true });
  assert.equal(dailyRun.status, 200);
  assert.equal(dailyRun.json.data.ran, true);
  assert.equal(dailyRun.json.data.backup.backup_type, 'DAILY_AUTO');

  const backupHistory = await api('GET', '/api/backups', adminToken);
  assert.equal(backupHistory.status, 200);
  assert.ok(backupHistory.json.data.some((b: any) => b.backup_type === 'PRE_RESTORE'));
  assert.ok(backupHistory.json.data.some((b: any) => b.backup_type === 'RESTORE'));
  assert.ok(backupHistory.json.data.some((b: any) => b.backup_type === 'DAILY_AUTO'));

  // 9. Comprehensive Audit Log Verification & Filters + Credential Exposure Check
  const todayStr = new Date().toISOString().slice(0, 10);
  const allAudit = await api('GET', `/api/audit-logs?date_from=${todayStr}&date_to=${todayStr}&limit=500`, adminToken);
  assert.equal(allAudit.status, 200);
  const actions = new Set(allAudit.json.data.map((a: any) => a.action));

  for (const expectedAction of [
    'LOGIN_SUCCESS',
    'LOGIN_FAILED',
    'LOGOUT',
    'USER_CREATED',
    'PASSWORD_RESET',
    'ASSIGNMENT_CREATED',
    'STUDENTS_IMPORTED',
    'TEACHER_RESULT_SUBMITTED',
    'TEACHER_RESULT_RETURNED',
    'TEACHER_RESULT_APPROVED',
    'COLLEGE_RESULT_SUBMITTED',
    'COLLEGE_SUBMISSION_ACCEPTED',
    'FORM_CREATED',
    'FORM_UPDATED',
    'FORM_STATUS_PUBLISHED',
    'FORM_FILE_UPLOADED',
    'FORM_RESPONSE_SUBMITTED',
    'REPORT_GENERATED',
    'REPORT_EXPORTED',
    'SETTINGS_UPDATED',
    'BACKUP_CREATED',
    'BACKUP_RESTORE_REJECTED',
    'BACKUP_RESTORED',
    'DAILY_BACKUP_CREATED',
  ]) {
    assert.ok(actions.has(expectedAction), `Expected audit action ${expectedAction} to be recorded`);
  }

  // Filter audit logs by entity_type & actor_role
  const backupAuditFiltered = await api('GET', '/api/audit-logs?entity_type=Backup_Logs&actor_role=SYSTEM_ADMIN', adminToken);
  assert.equal(backupAuditFiltered.status, 200);
  assert.ok(backupAuditFiltered.json.data.length >= 3);
  assert.ok(backupAuditFiltered.json.data.every((row: any) => row.entity_type === 'Backup_Logs'));

  // Ensure no credential hashes ever leak in API responses
  const usersResp = await api('GET', '/api/users', adminToken);
  assert.equal(usersResp.status, 200);
  const serializedAll = JSON.stringify({
    users: usersResp.json.data,
    audit: allAudit.json.data,
    backups: backupHistory.json.data,
    security: secStatus.json.data,
  });
  assert.equal(serializedAll.includes('password_hash'), false, 'password_hash must never be serialized in API output');
  assert.equal(serializedAll.includes('token_hash'), false, 'token_hash must never be serialized in API output');
});
