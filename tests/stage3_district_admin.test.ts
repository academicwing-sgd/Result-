import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage3_'));
const tempDbPath = path.join(tempDir, 'stage3_test.sqlite');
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

test('Stage 3: System Admin Governance, Colleges, Classes/Subjects, Examinations & District Analytics', async () => {
  // 1. Setup System Admin & District Focal Person & College Controller
  const adminClaim = await api('POST', '/api/auth/claim-admin', null, {
    username: 'sysadmin',
    password: 'AdminPassword!1',
    full_name: 'System Admin Sargodha',
    email: 'admin@hed.pk',
    phone: '03000000001',
  });
  assert.equal(adminClaim.status, 201);
  const adminToken = adminClaim.json.data.token as string;

  const createDistrict = await api('POST', '/api/users', adminToken, {
    username: 'focal.sargodha',
    password: 'FocalPassword!1',
    full_name: 'District Focal Person Sargodha',
    email: 'focal@hed.pk',
    phone: '03000000002',
    role: 'DISTRICT_FOCAL_PERSON',
  });
  assert.equal(createDistrict.status, 201);

  const focalLogin = await api('POST', '/api/auth/login', null, {
    username: 'focal.sargodha',
    password: 'FocalPassword!1',
  });
  assert.equal(focalLogin.status, 200);
  const focalToken = focalLogin.json.data.token as string;

  // 2. College CRUD & Activation/Deactivation
  const createCollege = await api('POST', '/api/colleges', adminToken, {
    college_code: 'SGD-GGCS-01',
    college_name: 'Govt. Graduate College, Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    principal_name: 'Prof. Tariq Mahmood',
    contact_phone: '048-3210000',
    email: 'ggcs@hed.pk',
  });
  assert.equal(createCollege.status, 201);
  const collegeId = createCollege.json.data.college_id as string;

  const updateCollege = await api('PUT', `/api/colleges/${collegeId}`, focalToken, {
    college_name: 'Govt. Graduate College Sargodha Main',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    principal_name: 'Prof. Tariq Mahmood Updated',
  });
  assert.equal(updateCollege.status, 200);
  assert.equal(updateCollege.json.data.college_name, 'Govt. Graduate College Sargodha Main');

  const deactivateCol = await api('PATCH', `/api/colleges/${collegeId}/status`, adminToken, { is_active: false });
  assert.equal(deactivateCol.status, 200);
  assert.equal(deactivateCol.json.data.is_active, false);

  const reactivateCol = await api('PATCH', `/api/colleges/${collegeId}/status`, adminToken, { is_active: true });
  assert.equal(reactivateCol.status, 200);
  assert.equal(reactivateCol.json.data.is_active, true);

  // Create Controller to verify strict 403 blocking on Stage 3 admin/district endpoints
  const createCtrl = await api('POST', '/api/users', focalToken, {
    username: 'ctrl.ggcs',
    password: 'CtrlPassword!1',
    full_name: 'Controller GGCS',
    email: 'ctrl@hed.pk',
    phone: '03000000003',
    role: 'COLLEGE_CONTROLLER',
    college_id: collegeId,
  });
  assert.equal(createCtrl.status, 201);
  const ctrlLogin = await api('POST', '/api/auth/login', null, {
    username: 'ctrl.ggcs',
    password: 'CtrlPassword!1',
  });
  const ctrlToken = ctrlLogin.json.data.token as string;

  // Unauthorized controller must be blocked from settings, backups, audit logs, district analytics, exam creation
  assert.equal((await api('GET', '/api/settings', ctrlToken)).status, 403);
  assert.equal((await api('GET', '/api/settings', focalToken)).status, 403);
  assert.equal((await api('POST', '/api/backups/run', focalToken, {})).status, 403);
  assert.equal((await api('GET', '/api/audit-logs', focalToken)).status, 403);
  assert.equal((await api('GET', '/api/district/analytics', ctrlToken)).status, 403);
  assert.equal((await api('POST', '/api/classes', ctrlToken, { class_code: 'X', class_name: 'X', year_level: 1 })).status, 403);

  // 3. System Settings & Policies
  const settingsRes = await api('GET', '/api/settings', adminToken);
  assert.equal(settingsRes.status, 200);
  assert.ok(settingsRes.json.data.some((s: any) => s.setting_key === 'default_pass_percentage'));

  const updateSetting = await api('PUT', '/api/settings', adminToken, {
    updates: [
      { setting_key: 'default_pass_percentage', setting_value: '40' },
      { setting_key: 'allow_district_college_edits', setting_value: 'false' },
    ],
  });
  assert.equal(updateSetting.status, 200);

  // Verify access permission policy immediately restricts District Focal Person from editing college
  const blockedEdit = await api('PUT', `/api/colleges/${collegeId}`, focalToken, {
    college_name: 'Should Fail',
  });
  assert.equal(blockedEdit.status, 403);

  // Re-enable policy
  await api('PUT', '/api/settings', adminToken, {
    updates: [{ setting_key: 'allow_district_college_edits', setting_value: 'true' }],
  });

  // 4. Classes & Subjects CRUD
  const c1 = await api('POST', '/api/classes', focalToken, {
    class_code: 'HSSC1-FSC',
    class_name: 'First Year FSc',
    year_level: 1,
    program_group: 'Science',
  });
  assert.equal(c1.status, 201);
  const class1Id = c1.json.data.class_id as string;

  const c2 = await api('POST', '/api/classes', focalToken, {
    class_code: 'HSSC2-FSC',
    class_name: 'Second Year FSc',
    year_level: 2,
    program_group: 'Science',
  });
  assert.equal(c2.status, 201);
  const class2Id = c2.json.data.class_id as string;

  const sub1 = await api('POST', '/api/subjects', focalToken, {
    subject_code: 'PHY-101',
    subject_name: 'Physics',
    stream: 'Science',
    default_max_marks: 85,
    default_pass_marks: 28,
    grading_mode: 'MARKS',
  });
  assert.equal(sub1.status, 201);
  const subject1Id = sub1.json.data.subject_id as string;

  // 5. Examinations Creation + Historical Immutability Verification
  const exam1 = await api('POST', '/api/examinations', focalToken, {
    exam_code: 'SENDUP-DEC-2026',
    exam_title: 'Send-Up Examination Dec 2026',
    exam_type: 'SENDUP',
    academic_session: '2026-2027',
    start_date: '2026-12-01',
    end_date: '2026-12-15',
    submission_deadline: '2026-12-22',
    status: 'ACTIVE',
    classes: [class1Id, class2Id],
    subjects: [
      { class_id: class1Id, subject_id: subject1Id, grading_mode: 'MARKS', max_marks: 85, pass_percentage: 40 },
      { class_id: class2Id, subject_id: subject1Id, grading_mode: 'PASS_FAIL', max_marks: 85, pass_marks: 33 },
    ],
  });
  assert.equal(exam1.status, 201);
  const exam1Id = exam1.json.data.exam_id as string;
  assert.equal(exam1.json.data.classes.length, 2);
  assert.equal(exam1.json.data.subjects.length, 2);
  assert.equal(exam1.json.data.subjects[0].pass_marks, 34); // 40% of 85

  // Creating a second examination must NOT overwrite historical exam1
  const exam2 = await api('POST', '/api/examinations', focalToken, {
    exam_code: 'PREP-FEB-2027',
    exam_title: 'Annual Prep Examination Feb 2027',
    exam_type: 'ANNUAL_PREP',
    academic_session: '2026-2027',
    start_date: '2027-02-01',
    end_date: '2027-02-12',
    submission_deadline: '2027-02-18',
    status: 'DRAFT',
    classes: [class1Id],
    subjects: [{ class_id: class1Id, subject_id: subject1Id, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 }],
  });
  assert.equal(exam2.status, 201);

  const allExams = await api('GET', '/api/examinations', focalToken);
  assert.equal(allExams.status, 200);
  assert.equal(allExams.json.data.length, 2);

  // Lock exam1 and confirm edits are blocked by lock_approved_exams policy
  const lockExam1 = await api('PATCH', `/api/examinations/${exam1Id}/status`, focalToken, { status: 'LOCKED' });
  assert.equal(lockExam1.status, 200);
  const editLocked = await api('PUT', `/api/examinations/${exam1Id}`, focalToken, { exam_title: 'Tampered' });
  assert.equal(editLocked.status, 403);

  // 6. District Analytics & Submission Review (insert a real submission + summaries via DB for exam1)
  const rawDb = new DatabaseSync(tempDbPath);
  const now = new Date().toISOString();
  rawDb.prepare(`
    INSERT INTO College_Summary (college_summary_id, exam_id, college_id, class_id, total_subjects, approved_subjects, total_candidates, total_appeared, total_absent, total_passed, total_failed, overall_pass_percentage, computed_at)
    VALUES (?, ?, ?, ?, 1, 1, 100, 95, 5, 80, 15, 84.21, ?)
  `).run('CSUM-1', exam1Id, collegeId, class1Id, now);
  rawDb.prepare(`
    INSERT INTO College_Summary (college_summary_id, exam_id, college_id, class_id, total_subjects, approved_subjects, total_candidates, total_appeared, total_absent, total_passed, total_failed, overall_pass_percentage, computed_at)
    VALUES (?, ?, ?, ?, 1, 1, 100, 90, 10, 72, 18, 80.0, ?)
  `).run('CSUM-2', exam1Id, collegeId, class2Id, now);
  rawDb.prepare(`
    INSERT INTO Subject_Summary (subject_summary_id, exam_id, college_id, class_id, subject_id, teacher_id, total_registered, appeared, absent, passed, failed, pass_percentage, approval_status, computed_at)
    VALUES (?, ?, ?, ?, ?, 'TCH-TEST', 100, 95, 5, 80, 15, 84.21, 'APPROVED', ?)
  `).run('SSUM-1', exam1Id, collegeId, class1Id, subject1Id, now);
  rawDb.prepare(`
    INSERT INTO College_Submissions (college_submission_id, exam_id, college_id, college_summary_id, report_date, submitted_by, submitted_at, status, controller_note, report_drive_file_id, version_no)
    VALUES (?, ?, ?, 'CSUM-1', '2026-12-20', 'ctrl.ggcs', ?, 'SUBMITTED', 'Verified all sheets', '', 1)
  `).run('CSUB-1', exam1Id, collegeId, now);
  rawDb.close();

  const analytics = await api('GET', `/api/district/analytics?exam_id=${exam1Id}`, focalToken);
  assert.equal(analytics.status, 200);
  assert.equal(analytics.json.data.summary.pending_review_submissions, 1);
  assert.equal(analytics.json.data.year_comparison[0].total_passed, 80);
  assert.equal(analytics.json.data.year_comparison[1].total_passed, 72);
  assert.equal(analytics.json.data.subject_performance.length, 1);

  const reviewApprove = await api('POST', '/api/district/submissions/CSUB-1/review', focalToken, {
    decision: 'APPROVED',
    remarks: 'Checked and accepted by District Focal Person.',
  });
  assert.equal(reviewApprove.status, 200);
  assert.equal(reviewApprove.json.data.decision, 'APPROVED');

  const analyticsAfter = await api('GET', `/api/district/analytics?exam_id=${exam1Id}`, focalToken);
  assert.equal(analyticsAfter.json.data.summary.approved_submissions, 1);

  // 7. Backups & Audit Logs Verification
  const runBackup = await api('POST', '/api/backups/run', adminToken, { notes: 'Stage 3 verification backup' });
  assert.equal(runBackup.status, 201);
  assert.ok(fs.existsSync(runBackup.json.data.drive_file_id));
  assert.ok(runBackup.json.data.file_size_bytes > 0);

  const backupsList = await api('GET', '/api/backups', adminToken);
  assert.equal(backupsList.status, 200);
  assert.equal(backupsList.json.data.length, 1);

  const auditLogs = await api('GET', '/api/audit-logs?action=BACKUP_CREATED', adminToken);
  assert.equal(auditLogs.status, 200);
  assert.equal(auditLogs.json.data.length, 1);
});
