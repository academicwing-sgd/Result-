import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage4_'));
const tempDbPath = path.join(tempDir, 'stage4_test.sqlite');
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

test('Stage 4: College Controller Portal, Strict College Isolation, Consolidation & District Submission', async () => {
  // 1. Bootstrap Admin, District Focal Person, 2 Colleges, 2 Controllers, Classes, Subjects, Active Exam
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
    username: 'focal.sargodha',
    password: 'FocalPassword!1',
    full_name: 'District Focal Person',
    role: 'DISTRICT_FOCAL_PERSON',
  });
  const focalLogin = await api('POST', '/api/auth/login', null, {
    username: 'focal.sargodha',
    password: 'FocalPassword!1',
  });
  const focalToken = focalLogin.json.data.token as string;

  const colARes = await api('POST', '/api/colleges', adminToken, {
    college_code: 'SGD-A-01',
    college_name: 'Govt. Graduate College Sargodha A',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
    principal_name: 'Prof. Rashid Ali',
    contact_phone: '048-1111111',
    email: 'cola@hed.pk',
  });
  assert.equal(colARes.status, 201);
  const collegeAId = colARes.json.data.college_id as string;

  const colBRes = await api('POST', '/api/colleges', adminToken, {
    college_code: 'SGD-B-02',
    college_name: 'Govt. Associate College Bhalwal',
    tehsil: 'Bhalwal',
    gender_type: 'GIRLS',
    principal_name: 'Prof. Naila Khan',
  });
  assert.equal(colBRes.status, 201);
  const collegeBId = colBRes.json.data.college_id as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.cola',
    password: 'CtrlPassword!1',
    full_name: 'Controller College A',
    email: 'ctrla@hed.pk',
    phone: '03001112221',
    role: 'COLLEGE_CONTROLLER',
    college_id: collegeAId,
  });
  const ctrlALogin = await api('POST', '/api/auth/login', null, {
    username: 'ctrl.cola',
    password: 'CtrlPassword!1',
  });
  const ctrlAToken = ctrlALogin.json.data.token as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.colb',
    password: 'CtrlPassword!2',
    full_name: 'Controller College B',
    role: 'COLLEGE_CONTROLLER',
    college_id: collegeBId,
  });
  const ctrlBLogin = await api('POST', '/api/auth/login', null, {
    username: 'ctrl.colb',
    password: 'CtrlPassword!2',
  });
  const ctrlBToken = ctrlBLogin.json.data.token as string;

  // Classes (Year 1 and Year 2) & Subjects
  const c1Res = await api('POST', '/api/classes', focalToken, {
    class_code: 'HSSC1-FSC',
    class_name: 'First Year FSc Pre-Medical',
    year_level: 1,
    program_group: 'Science',
  });
  const class1Id = c1Res.json.data.class_id as string;

  const c2Res = await api('POST', '/api/classes', focalToken, {
    class_code: 'HSSC2-FSC',
    class_name: 'Second Year FSc Pre-Medical',
    year_level: 2,
    program_group: 'Science',
  });
  const class2Id = c2Res.json.data.class_id as string;

  const subEngRes = await api('POST', '/api/subjects', focalToken, {
    subject_code: 'ENG-101',
    subject_name: 'English Compulsory',
    stream: 'Compulsory',
    default_max_marks: 100,
    default_pass_marks: 33,
    grading_mode: 'MARKS',
  });
  const engId = subEngRes.json.data.subject_id as string;

  const subPhyRes = await api('POST', '/api/subjects', focalToken, {
    subject_code: 'PHY-101',
    subject_name: 'Physics',
    stream: 'Science',
    default_max_marks: 85,
    default_pass_marks: 28,
    grading_mode: 'MARKS',
  });
  const phyId = subPhyRes.json.data.subject_id as string;

  const examRes = await api('POST', '/api/examinations', focalToken, {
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
      { class_id: class1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
      { class_id: class1Id, subject_id: phyId, grading_mode: 'MARKS', max_marks: 85, pass_marks: 28 },
      { class_id: class2Id, subject_id: phyId, grading_mode: 'MARKS', max_marks: 85, pass_marks: 28 },
    ],
  });
  assert.equal(examRes.status, 201);
  const examId = examRes.json.data.exam_id as string;

  // A. College Profile & Strict Ownership Isolation
  const profileA = await api('GET', '/api/controller/profile', ctrlAToken);
  assert.equal(profileA.status, 200);
  assert.equal(profileA.json.data.college.college_id, collegeAId);
  assert.equal(profileA.json.data.college.district, 'Sargodha');
  assert.equal(profileA.json.data.controller.username, 'ctrl.cola');

  // Controller A attempting to query College B's profile must receive 403 Forbidden
  const crossProfile = await api('GET', `/api/controller/profile?college_id=${collegeBId}`, ctrlAToken);
  assert.equal(crossProfile.status, 403);

  // B. Teacher Management (Create, Edit, Password Reset, Activity, Toggle, Cross-College Guard)
  const createTeacher1 = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.imran',
    password: 'TempPassword!1',
    full_name: 'Prof. Imran Haider',
    email: 'imran@hed.pk',
    phone: '03005551111',
    role: 'TEACHER',
    employee_code: 'EMP-101',
    designation: 'Assistant Professor',
    department: 'Physics',
    qualification: 'M.Phil Physics',
  });
  assert.equal(createTeacher1.status, 201);
  assert.equal(createTeacher1.json.data.must_change_password, true);
  const teacher1Id = createTeacher1.json.data.teacher_id as string;
  const teacher1UserId = createTeacher1.json.data.user_id as string;

  const listTeachersA = await api('GET', '/api/controller/teachers', ctrlAToken);
  assert.equal(listTeachersA.status, 200);
  assert.equal(listTeachersA.json.data.length, 1);
  assert.equal(listTeachersA.json.data[0].qualification, 'M.Phil Physics');

  // Edit teacher profile
  const updateTeacher1 = await api('PUT', `/api/controller/teachers/${teacher1Id}`, ctrlAToken, {
    full_name: 'Prof. Dr. Imran Haider',
    designation: 'Associate Professor',
    department: 'Physics',
    qualification: 'PhD Physics',
  });
  assert.equal(updateTeacher1.status, 200);
  assert.equal(updateTeacher1.json.data.qualification, 'PhD Physics');

  // Cross-college: Controller B cannot edit or view Controller A's teacher
  assert.equal((await api('PUT', `/api/controller/teachers/${teacher1Id}`, ctrlBToken, { full_name: 'Hack' })).status, 403);
  assert.equal((await api('GET', `/api/controller/teachers/${teacher1Id}/activity`, ctrlBToken)).status, 403);

  // Teacher activity
  const activityRes = await api('GET', `/api/controller/teachers/${teacher1Id}/activity`, ctrlAToken);
  assert.equal(activityRes.status, 200);
  assert.ok(activityRes.json.data.audit_logs.length >= 1);

  // Password reset for teacher
  const resetTch = await api('POST', `/api/users/${teacher1UserId}/reset-password`, ctrlAToken, {
    newPassword: 'ResetPassword!9',
  });
  assert.equal(resetTch.status, 200);

  // C. Subject & Class Multi-Assignment + Duplicate Prevention
  const assign1 = await api('POST', '/api/controller/assignments', ctrlAToken, {
    teacher_id: teacher1Id,
    class_id: class1Id,
    subject_id: phyId,
    academic_session: '2026-2027',
    section_name: 'Section A',
  });
  assert.equal(assign1.status, 201);
  const assign1Id = assign1.json.data.assignment_id as string;

  // Same teacher assigned to multiple classes and multiple subjects
  const assign2 = await api('POST', '/api/controller/assignments', ctrlAToken, {
    teacher_id: teacher1Id,
    class_id: class2Id,
    subject_id: phyId,
    academic_session: '2026-2027',
  });
  assert.equal(assign2.status, 201);

  const assign3 = await api('POST', '/api/controller/assignments', ctrlAToken, {
    teacher_id: teacher1Id,
    class_id: class1Id,
    subject_id: engId,
    academic_session: '2026-2027',
  });
  assert.equal(assign3.status, 201);

  // Prevent duplicate active assignment (same college + teacher + class + subject + session)
  const dupAssign = await api('POST', '/api/controller/assignments', ctrlAToken, {
    teacher_id: teacher1Id,
    class_id: class1Id,
    subject_id: phyId,
    academic_session: '2026-2027',
  });
  assert.equal(dupAssign.status, 400);

  // Cross-college assignment blocked
  assert.equal(
    (
      await api('POST', '/api/controller/assignments', ctrlBToken, {
        teacher_id: teacher1Id,
        class_id: class1Id,
        subject_id: phyId,
        academic_session: '2026-2027',
      })
    ).status,
    403
  );

  // Deactivate assign3, verify re-activation works cleanly
  assert.equal((await api('PATCH', `/api/controller/assignments/${assign3.json.data.assignment_id}/status`, ctrlAToken, { is_active: false })).status, 200);
  assert.equal((await api('PATCH', `/api/controller/assignments/${assign3.json.data.assignment_id}/status`, ctrlAToken, { is_active: true })).status, 200);

  // Verify Controller B cannot see College A assignments or toggle them
  const listAssignB = await api('GET', '/api/controller/assignments', ctrlBToken);
  assert.equal(listAssignB.status, 200);
  assert.equal(listAssignB.json.data.length, 0);
  assert.equal((await api('PATCH', `/api/controller/assignments/${assign1Id}/status`, ctrlBToken, { is_active: false })).status, 403);

  // D. Student Management & Bulk Excel/CSV Import Validation
  const std1 = await api('POST', '/api/controller/students', ctrlAToken, {
    roll_no: 'SGD-1001',
    registration_no: 'BISE-2026-1001',
    student_name: 'Bilal Ahmad',
    father_name: 'Mukhtar Ahmad',
    class_id: class1Id,
    section_name: 'A',
    admission_year: '2026',
  });
  assert.equal(std1.status, 201);
  const student1Id = std1.json.data.student_id as string;

  // Duplicate Roll No in same college + class rejected
  const stdDup = await api('POST', '/api/controller/students', ctrlAToken, {
    roll_no: 'SGD-1001',
    student_name: 'Duplicate Bilal',
    class_id: class1Id,
  });
  assert.equal(stdDup.status, 400);

  // Edit student
  const stdEdit = await api('PUT', `/api/controller/students/${student1Id}`, ctrlAToken, {
    student_name: 'Muhammad Bilal Ahmad',
    father_name: 'Mukhtar Ahmad',
    roll_no: 'SGD-1001',
    class_id: class1Id,
  });
  assert.equal(stdEdit.status, 200);
  assert.equal(stdEdit.json.data.student_name, 'Muhammad Bilal Ahmad');

  // Bulk import in SKIP mode: 1 existing roll (skipped), 2 valid new students, 1 duplicate within file (failed)
  const importSkip = await api('POST', '/api/controller/students/import', ctrlAToken, {
    file_name: 'hssc_batch_1.xlsx',
    duplicate_mode: 'SKIP',
    rows: [
      { row_index: 1, roll_no: 'SGD-1001', student_name: 'Muhammad Bilal Ahmad', class_id: class1Id },
      { row_index: 2, roll_no: 'SGD-1002', student_name: 'Usman Tariq', father_name: 'Tariq Mahmood', class_id: class1Id },
      { row_index: 3, roll_no: 'SGD-2001', student_name: 'Hamza Raza', father_name: 'Raza Khan', class_id: class2Id },
      { row_index: 4, roll_no: 'SGD-1002', student_name: 'In-file Duplicate', class_id: class1Id },
    ],
  });
  assert.equal(importSkip.status, 201);
  assert.equal(importSkip.json.data.inserted_rows, 2);
  assert.equal(importSkip.json.data.failed_rows, 2);

  // Re-import in UPDATE mode updates existing student SGD-1002
  const importUpdate = await api('POST', '/api/controller/students/import', ctrlAToken, {
    file_name: 'hssc_batch_update.csv',
    duplicate_mode: 'UPDATE',
    rows: [
      { row_index: 1, roll_no: 'SGD-1002', student_name: 'Usman Tariq Updated', father_name: 'Tariq Mahmood', class_id: class1Id },
    ],
  });
  assert.equal(importUpdate.status, 201);
  assert.equal(importUpdate.json.data.updated_rows, 1);

  const importLogs = await api('GET', '/api/controller/imports', ctrlAToken);
  assert.equal(importLogs.status, 200);
  assert.equal(importLogs.json.data.length, 2);

  // Search & Class filter
  const searchRes = await api('GET', `/api/controller/students?class_id=${class1Id}&search=Usman`, ctrlAToken);
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.json.data.length, 1);
  assert.equal(searchRes.json.data[0].student_name, 'Usman Tariq Updated');

  // Cross-college student isolation
  assert.equal((await api('PUT', `/api/controller/students/${student1Id}`, ctrlBToken, { student_name: 'Hack' })).status, 403);
  const colBStudents = await api('GET', '/api/controller/students', ctrlBToken);
  assert.equal(colBStudents.status, 200);
  assert.equal(colBStudents.json.data.length, 0);

  // E. Result Monitoring (Seed Teacher_Submissions & Result_Entries in test SQLite DB)
  const listAllA = await api('GET', '/api/controller/students', ctrlAToken);
  const stdMap = new Map<string, string>(listAllA.json.data.map((s: any) => [s.roll_no, s.student_id]));
  const s1Id = stdMap.get('SGD-1001')!;
  const s2Id = stdMap.get('SGD-1002')!;
  const s3Id = stdMap.get('SGD-2001')!;

  const rawDb = new DatabaseSync(tempDbPath);
  const now = new Date().toISOString();
  // Seed 3 Teacher_Submissions matching our 3 active assignments:
  // 1) Year 1 Physics (assign1Id): 2 students -> 1 PASS, 1 ABSENT -> appeared=1, passed=1, absent=1, pass%=100
  // 2) Year 2 Physics (assign2.assignment_id): 1 student -> 1 PASS -> appeared=1, passed=1, pass%=100
  // 3) Year 1 English (assign3.assignment_id): 2 students -> 1 PASS, 1 FAIL -> appeared=2, passed=1, failed=1, pass%=50
  rawDb.prepare(`
    INSERT INTO Teacher_Submissions (
      submission_id, exam_id, college_id, assignment_id, teacher_id, class_id, subject_id,
      status, total_students, appeared_count, absent_count, passed_count, failed_count, pass_percentage,
      submitted_at, version_no, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', 2, 1, 1, 1, 0, 100, ?, 1, ?)
  `).run('TSUB-PHY1', examId, collegeAId, assign1Id, teacher1Id, class1Id, phyId, now, now);

  rawDb.prepare(`
    INSERT INTO Teacher_Submissions (
      submission_id, exam_id, college_id, assignment_id, teacher_id, class_id, subject_id,
      status, total_students, appeared_count, absent_count, passed_count, failed_count, pass_percentage,
      submitted_at, version_no, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', 1, 1, 0, 1, 0, 100, ?, 1, ?)
  `).run('TSUB-PHY2', examId, collegeAId, assign2.json.data.assignment_id, teacher1Id, class2Id, phyId, now, now);

  rawDb.prepare(`
    INSERT INTO Teacher_Submissions (
      submission_id, exam_id, college_id, assignment_id, teacher_id, class_id, subject_id,
      status, total_students, appeared_count, absent_count, passed_count, failed_count, pass_percentage,
      submitted_at, version_no, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', 2, 2, 0, 1, 1, 50, ?, 1, ?)
  `).run('TSUB-ENG1', examId, collegeAId, assign3.json.data.assignment_id, teacher1Id, class1Id, engId, now, now);

  const insertEntry = rawDb.prepare(`
    INSERT INTO Result_Entries (
      result_id, exam_id, college_id, class_id, subject_id, teacher_id, student_id,
      marks_obtained, max_marks, pass_marks, is_absent, computed_status, teacher_remark, entered_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertEntry.run('RES-1', examId, collegeAId, class1Id, phyId, teacher1Id, s1Id, 74, 85, 28, 0, 'PASS', '', teacher1UserId, now);
  insertEntry.run('RES-2', examId, collegeAId, class1Id, phyId, teacher1Id, s2Id, null, 85, 28, 1, 'ABSENT', 'Medical leave', teacher1UserId, now);
  insertEntry.run('RES-3', examId, collegeAId, class2Id, phyId, teacher1Id, s3Id, 68, 85, 28, 0, 'PASS', '', teacher1UserId, now);
  insertEntry.run('RES-4', examId, collegeAId, class1Id, engId, teacher1Id, s1Id, 78, 100, 33, 0, 'PASS', '', teacher1UserId, now);
  insertEntry.run('RES-5', examId, collegeAId, class1Id, engId, teacher1Id, s2Id, 24, 100, 33, 0, 'FAIL', 'Needs improvement', teacher1UserId, now);
  rawDb.close();

  const monitoring = await api('GET', `/api/controller/monitoring?exam_id=${examId}`, ctrlAToken);
  assert.equal(monitoring.status, 200);
  assert.equal(monitoring.json.data.rows.length, 3);

  // Inspect individual student entries
  const entriesRes = await api('GET', '/api/controller/submissions/TSUB-PHY1/entries', ctrlAToken);
  assert.equal(entriesRes.status, 200);
  assert.equal(entriesRes.json.data.length, 2);

  // Cross-college monitoring guard: Controller B cannot inspect or review Controller A's submissions
  assert.equal((await api('GET', '/api/controller/submissions/TSUB-PHY1/entries', ctrlBToken)).status, 403);
  assert.equal(
    (await api('POST', '/api/controller/submissions/TSUB-PHY1/review', ctrlBToken, { decision: 'APPROVED' })).status,
    403
  );

  // Return requires mandatory remarks
  const badReturn = await api('POST', '/api/controller/submissions/TSUB-ENG1/review', ctrlAToken, {
    decision: 'RETURNED',
    remarks: '',
  });
  assert.equal(badReturn.status, 400);

  const returnEng = await api('POST', '/api/controller/submissions/TSUB-ENG1/review', ctrlAToken, {
    decision: 'RETURNED',
    remarks: 'Please verify Roll #SGD-1002 marks.',
  });
  assert.equal(returnEng.status, 200);
  assert.equal(returnEng.json.data.status, 'RETURNED');

  // Approve PHY1 and PHY2, check consolidation blocks District submission while ENG1 is still RETURNED
  assert.equal((await api('POST', '/api/controller/submissions/TSUB-PHY1/review', ctrlAToken, { decision: 'APPROVED', remarks: 'Verified' })).status, 200);
  assert.equal((await api('POST', '/api/controller/submissions/TSUB-PHY2/review', ctrlAToken, { decision: 'APPROVED', remarks: 'Verified' })).status, 200);

  const blockedSubmit = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-20',
  });
  assert.equal(blockedSubmit.status, 400);

  // Approve ENG1 too -> now all 3 are approved
  assert.equal((await api('POST', '/api/controller/submissions/TSUB-ENG1/review', ctrlAToken, { decision: 'APPROVED', remarks: 'All corrected' })).status, 200);

  // F. College Consolidation: Separate First Year & Second Year reports
  const consol = await api('GET', `/api/controller/consolidation?exam_id=${examId}`, ctrlAToken);
  assert.equal(consol.status, 200);
  assert.equal(consol.json.data.can_submit, true);
  assert.equal(consol.json.data.first_year_subjects.length, 2);
  assert.equal(consol.json.data.second_year_subjects.length, 1);
  // Year 1 totals: PHY1 (appeared=1, absent=1, passed=1, failed=0) + ENG1 (appeared=2, absent=0, passed=1, failed=1)
  const yr1Summary = consol.json.data.year_summaries.find((y: any) => y.year_level === 1);
  const yr2Summary = consol.json.data.year_summaries.find((y: any) => y.year_level === 2);
  assert.equal(yr1Summary.total_appeared, 3);
  assert.equal(yr1Summary.total_absent, 1);
  assert.equal(yr1Summary.total_passed, 2);
  assert.equal(yr1Summary.total_failed, 1);
  assert.equal(yr1Summary.pass_percentage, 66.67);
  assert.equal(yr2Summary.total_appeared, 1);
  assert.equal(yr2Summary.total_passed, 1);
  assert.equal(yr2Summary.pass_percentage, 100);

  // G. District Submission & District Focal Person Review
  const distSubmit = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-20',
    controller_note: 'Final consolidated HSSC-I & HSSC-II submission from College A.',
  });
  assert.equal(distSubmit.status, 201);
  assert.ok(String(distSubmit.json.data.college_submission_id).startsWith('CSUB-'));
  assert.equal(distSubmit.json.data.version_no, 1);
  assert.equal(distSubmit.json.data.report_date, '2026-12-20');
  const colSubId = distSubmit.json.data.college_submission_id as string;

  // Verify District Analytics immediately reflects College A's submission and Year 1 vs Year 2 numbers
  const distAnalytics = await api('GET', `/api/district/analytics?exam_id=${examId}`, focalToken);
  assert.equal(distAnalytics.status, 200);
  assert.equal(distAnalytics.json.data.summary.pending_review_submissions, 1);

  // District Focal Person approves College A's submission
  const focalApprove = await api('POST', `/api/district/submissions/${colSubId}/review`, focalToken, {
    decision: 'APPROVED',
    remarks: 'Accepted by District Focal Person Sargodha.',
  });
  assert.equal(focalApprove.status, 200);

  // Controller sees District Review & is blocked from reopening after District approval
  const consolAfterReview = await api('GET', `/api/controller/consolidation?exam_id=${examId}`, ctrlAToken);
  assert.equal(consolAfterReview.status, 200);
  assert.equal(consolAfterReview.json.data.latest_submission.status, 'APPROVED');
  assert.equal(consolAfterReview.json.data.district_reviews.length, 1);

  const blockedReopen = await api('POST', '/api/controller/submissions/TSUB-PHY1/review', ctrlAToken, {
    decision: 'REOPEN',
    remarks: 'Attempt to reopen after district approval',
  });
  assert.equal(blockedReopen.status, 403);
});
