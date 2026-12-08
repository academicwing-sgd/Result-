import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage10_'));
const tempDbPath = path.join(tempDir, 'stage10_audit.sqlite');
process.env.SQLITE_DB_PATH = tempDbPath;
process.env.ALLOWED_ORIGIN = 'https://hed-sargodha-exams.pages.dev';

let server: http.Server;
let baseUrl = '';

async function api(
  method: string,
  route: string,
  token?: string | null,
  body?: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): Promise<{ status: number; headers: Headers; json: { ok: boolean; data?: any; error?: string; code?: string } }> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as { ok: boolean; data?: any; error?: string; code?: string };
  return { status: res.status, headers: res.headers, json };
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

test('Stage 10 Complete System Audit: All 4 Roles, Auth/Expiration, RBAC, Functional E2E, Data Integrity & Concurrent Load', async () => {
  // ---------------------------------------------------------------------------
  // 1. ALL 4 ROLES SETUP + CORS & SECURITY HEADERS AUDIT
  // ---------------------------------------------------------------------------
  const allowedPreflight = await fetch(`${baseUrl}/api/health`, {
    method: 'GET',
    headers: { Origin: 'https://hed-sargodha-exams.pages.dev' },
  });
  assert.equal(allowedPreflight.status, 200);
  assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), 'https://hed-sargodha-exams.pages.dev');
  assert.equal(allowedPreflight.headers.get('x-content-type-options'), 'nosniff');

  const disallowedOriginRes = await fetch(`${baseUrl}/api/health`, {
    method: 'GET',
    headers: { Origin: 'https://evil-untrusted-site.example' },
  });
  assert.equal(disallowedOriginRes.headers.get('access-control-allow-origin'), null);

  // Claim System Admin (Role 1)
  const adminClaim = await api('POST', '/api/auth/claim-admin', null, {
    username: 'sysadmin',
    password: 'AdminPassword!1',
    full_name: 'System Admin Sargodha',
    email: 'academicwing.sgd@gmail.com',
    phone: '03000000001',
  });
  assert.equal(adminClaim.status, 201);
  const adminToken = adminClaim.json.data.token as string;

  // Create District Focal Person (Role 2)
  const createFocal = await api('POST', '/api/users', adminToken, {
    username: 'focal.sgd',
    password: 'FocalPassword!1',
    full_name: 'District Focal Person Sargodha',
    role: 'DISTRICT_FOCAL_PERSON',
  });
  assert.equal(createFocal.status, 201);
  const focalToken = (
    await api('POST', '/api/auth/login', null, { username: 'focal.sgd', password: 'FocalPassword!1' })
  ).json.data.token as string;

  // Create 3 Colleges (Sargodha, Bhalwal, Shahpur)
  const colAId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-1001',
      college_name: 'Govt. Graduate College Sargodha',
      tehsil: 'Sargodha',
      gender_type: 'BOYS',
    })
  ).json.data.college_id as string;

  const colBId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-1002',
      college_name: 'Govt. Associate College Bhalwal',
      tehsil: 'Bhalwal',
      gender_type: 'GIRLS',
    })
  ).json.data.college_id as string;

  const colCId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-1003',
      college_name: 'Govt. College Shahpur',
      tehsil: 'Shahpur',
      gender_type: 'BOYS',
    })
  ).json.data.college_id as string;

  // Create 3 College Controllers (Role 3)
  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.cola',
    password: 'CtrlPassword!1',
    full_name: 'Controller College A',
    role: 'COLLEGE_CONTROLLER',
    college_id: colAId,
  });
  const ctrlAToken = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.cola', password: 'CtrlPassword!1' })
  ).json.data.token as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.colb',
    password: 'CtrlPassword!2',
    full_name: 'Controller College B',
    role: 'COLLEGE_CONTROLLER',
    college_id: colBId,
  });
  const ctrlBToken = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.colb', password: 'CtrlPassword!2' })
  ).json.data.token as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.colc',
    password: 'CtrlPassword!3',
    full_name: 'Controller College C',
    role: 'COLLEGE_CONTROLLER',
    college_id: colCId,
  });
  const ctrlCToken = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.colc', password: 'CtrlPassword!3' })
  ).json.data.token as string;

  // Create Teachers (Role 4) across Colleges A, B, C
  const tA1Create = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.a1',
    password: 'TempPassword!1',
    full_name: 'Prof. Tariq A1',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  assert.equal(tA1Create.status, 201);
  const tA1UserId = tA1Create.json.data.user_id as string;
  const tA1TeacherId = tA1Create.json.data.teacher_id as string;

  const tA2Create = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.a2',
    password: 'TempPassword!2',
    full_name: 'Prof. Nadia A2',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  assert.equal(tA2Create.status, 201);
  const tA2UserId = tA2Create.json.data.user_id as string;
  const tA2TeacherId = tA2Create.json.data.teacher_id as string;

  const tB1Create = await api('POST', '/api/users', ctrlBToken, {
    username: 'tch.b1',
    password: 'TempPassword!3',
    full_name: 'Prof. Hina B1',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  const tB1TeacherId = tB1Create.json.data.teacher_id as string;

  const tC1Create = await api('POST', '/api/users', ctrlCToken, {
    username: 'tch.c1',
    password: 'TempPassword!4',
    full_name: 'Prof. Bilal C1',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  const tC1TeacherId = tC1Create.json.data.teacher_id as string;

  // ---------------------------------------------------------------------------
  // 2. AUTHENTICATION TESTS: Correct, Incorrect, Password Change/Reset, Logout, Expiration, Inactive
  // ---------------------------------------------------------------------------
  // Incorrect login
  const badLogin = await api('POST', '/api/auth/login', null, { username: 'tch.a1', password: 'WrongPassword!' });
  assert.equal(badLogin.status, 401);

  // First-login password change gate + change password
  const tA1Pre = (await api('POST', '/api/auth/login', null, { username: 'tch.a1', password: 'TempPassword!1' })).json.data
    .token as string;
  assert.equal((await api('GET', '/api/teacher/dashboard', tA1Pre)).status, 403);
  assert.equal(
    (await api('POST', '/api/auth/change-password', tA1Pre, { currentPassword: 'TempPassword!1', newPassword: 'TeacherPass!1' }))
      .status,
    200
  );
  let tA1Token = (await api('POST', '/api/auth/login', null, { username: 'tch.a1', password: 'TeacherPass!1' })).json.data
    .token as string;

  // Helper to activate remaining teachers cleanly
  async function activateTeacher(username: string, tempPass: string, finalPass: string): Promise<string> {
    const pre = (await api('POST', '/api/auth/login', null, { username, password: tempPass })).json.data.token as string;
    await api('POST', '/api/auth/change-password', pre, { currentPassword: tempPass, newPassword: finalPass });
    return (await api('POST', '/api/auth/login', null, { username, password: finalPass })).json.data.token as string;
  }
  const tA2Token = await activateTeacher('tch.a2', 'TempPassword!2', 'TeacherPass!2');
  const tB1Token = await activateTeacher('tch.b1', 'TempPassword!3', 'TeacherPass!3');
  const tC1Token = await activateTeacher('tch.c1', 'TempPassword!4', 'TeacherPass!4');

  // Password reset revokes active token & forces password change again
  const oldSessionMe = await api('GET', '/api/auth/me', tA1Token);
  assert.equal(oldSessionMe.status, 200);
  await api('POST', `/api/users/${tA1UserId}/reset-password`, ctrlAToken, { newPassword: 'ResetTemp!1' });
  assert.equal((await api('GET', '/api/auth/me', tA1Token)).status, 401);
  tA1Token = await activateTeacher('tch.a1', 'ResetTemp!1', 'TeacherPass!10');

  // Logout invalidates token
  const tempLogoutToken = (await api('POST', '/api/auth/login', null, { username: 'tch.a1', password: 'TeacherPass!10' })).json
    .data.token as string;
  assert.equal((await api('POST', '/api/auth/logout', tempLogoutToken)).status, 200);
  assert.equal((await api('GET', '/api/auth/me', tempLogoutToken)).status, 401);

  // Session expiration check (backdate expires_at directly on a throwaway session in temp SQLite)
  const expToken = (await api('POST', '/api/auth/login', null, { username: 'tch.a1', password: 'TeacherPass!10' })).json.data
    .token as string;
  const expMeBefore = await api('GET', '/api/auth/me', expToken);
  assert.equal(expMeBefore.status, 200);
  const directDb = new DatabaseSync(tempDbPath);
  directDb.prepare("UPDATE Sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ? AND expires_at > '2025-01-01'").run(
    tA1UserId
  );
  directDb.close();
  // Because UPDATE matched all non-expired sessions for tA1UserId, re-issue fresh valid token after checking expiration
  assert.equal((await api('GET', '/api/auth/me', expToken)).status, 401);
  tA1Token = (await api('POST', '/api/auth/login', null, { username: 'tch.a1', password: 'TeacherPass!10' })).json.data
    .token as string;

  // Inactive account blocked from login and active token rejected
  const tTempRes = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.inactive',
    password: 'TempPassword!8',
    full_name: 'Temp Inactive Teacher',
    role: 'TEACHER',
  });
  const tTempUserId = tTempRes.json.data.user_id as string;
  const tTempToken = await activateTeacher('tch.inactive', 'TempPassword!8', 'TeacherPass!8');
  await api('PATCH', `/api/users/${tTempUserId}/status`, ctrlAToken, { is_active: false });
  assert.equal((await api('GET', '/api/auth/me', tTempToken)).status, 401);
  assert.equal((await api('POST', '/api/auth/login', null, { username: 'tch.inactive', password: 'TeacherPass!8' })).status, 403);

  // ---------------------------------------------------------------------------
  // 3. MASTER DATA, HISTORICAL EXAM + ACTIVE EXAM, MULTI-SUBJECT ASSIGNMENTS
  // ---------------------------------------------------------------------------
  const yr1Id = (
    await api('POST', '/api/classes', focalToken, {
      class_code: 'HSSC-I',
      class_name: 'First Year FSc',
      year_level: 1,
      program_group: 'Science',
    })
  ).json.data.class_id as string;

  const yr2Id = (
    await api('POST', '/api/classes', focalToken, {
      class_code: 'HSSC-II',
      class_name: 'Second Year FSc',
      year_level: 2,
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

  const islId = (
    await api('POST', '/api/subjects', focalToken, {
      subject_code: 'ISL-PF',
      subject_name: 'Islamic Studies (Pass/Fail)',
      stream: 'Compulsory',
      default_max_marks: 50,
      default_pass_marks: 20,
      grading_mode: 'PASS_FAIL',
    })
  ).json.data.subject_id as string;

  // Historical locked exam + active current exam
  const histExamRes = await api('POST', '/api/examinations', focalToken, {
    exam_code: 'HIST-2025',
    exam_title: 'Historical Annual Prep Exam 2025',
    exam_type: 'ANNUAL_PREP',
    academic_session: '2025-2026',
    start_date: '2025-11-01',
    end_date: '2025-11-10',
    submission_deadline: '2025-11-20',
    status: 'ACTIVE',
    classes: [yr1Id],
    subjects: [{ class_id: yr1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 }],
  });
  assert.equal(histExamRes.status, 201);
  const histExamId = histExamRes.json.data.exam_id as string;
  assert.equal((await api('PATCH', `/api/examinations/${histExamId}/status`, focalToken, { status: 'LOCKED' })).status, 200);

  const activeExamId = (
    await api('POST', '/api/examinations', focalToken, {
      exam_code: 'SENDUP-2026',
      exam_title: 'District Send-Up Exam 2026',
      exam_type: 'SENDUP',
      academic_session: '2026-2027',
      start_date: '2026-12-01',
      end_date: '2026-12-10',
      submission_deadline: '2026-12-28',
      status: 'ACTIVE',
      classes: [yr1Id, yr2Id],
      subjects: [
        { class_id: yr1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
        { class_id: yr2Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
        { class_id: yr1Id, subject_id: islId, grading_mode: 'PASS_FAIL', max_marks: 50, pass_marks: 20 },
      ],
    })
  ).json.data.exam_id as string;

  // Multiple subject assignments: Teacher A1 gets First Year English + Second Year English; A2 gets First Year Islamic Studies (PASS_FAIL)
  const asgA1Y1 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: tA1TeacherId,
      class_id: yr1Id,
      subject_id: engId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  const asgA1Y2 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: tA1TeacherId,
      class_id: yr2Id,
      subject_id: engId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  const asgA2Isl = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: tA2TeacherId,
      class_id: yr1Id,
      subject_id: islId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  const asgB1Y1 = (
    await api('POST', '/api/controller/assignments', ctrlBToken, {
      teacher_id: tB1TeacherId,
      class_id: yr1Id,
      subject_id: engId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  const asgC1Y1 = (
    await api('POST', '/api/controller/assignments', ctrlCToken, {
      teacher_id: tC1TeacherId,
      class_id: yr1Id,
      subject_id: engId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  // ---------------------------------------------------------------------------
  // 4. PERMISSION & ISOLATION TESTS
  // ---------------------------------------------------------------------------
  assert.equal((await api('GET', `/api/teacher/records/${tA2TeacherId}`, tA1Token)).status, 403);
  assert.equal((await api('GET', `/api/colleges/${colBId}/private-summary`, tA1Token)).status, 403);
  assert.equal((await api('GET', `/api/controller/students?college_id=${colBId}`, ctrlAToken)).status, 403);
  assert.equal((await api('GET', `/api/colleges/${colBId}/private-summary`, ctrlAToken)).status, 403);
  assert.equal((await api('GET', '/api/teacher/sheet?exam_id=' + activeExamId + '&assignment_id=' + asgA2Isl, tA1Token)).status, 403);

  // ---------------------------------------------------------------------------
  // 5. FUNCTIONAL E2E: CSV IMPORT + DUPLICATE DETECTION + MARKS & PASS/FAIL + ABSENT + CONSOLIDATION + LOCKING
  // ---------------------------------------------------------------------------
  const impFirst = await api('POST', '/api/controller/students/import', ctrlAToken, {
    file_name: 'college_a_students.csv',
    duplicate_mode: 'SKIP',
    rows: [
      { roll_no: '101', student_name: 'Ali Raza', class_id: yr1Id, enrolled_subject_ids: [engId, islId] },
      { roll_no: '102', student_name: 'Hamza Tariq', class_id: yr1Id, enrolled_subject_ids: [engId, islId] },
      { roll_no: '103', student_name: 'Bilal Ahmad', class_id: yr1Id, enrolled_subject_ids: [engId, islId] },
      { roll_no: '104', student_name: 'Usman Shah', class_id: yr1Id, enrolled_subject_ids: [engId, islId] },
      { roll_no: '201', student_name: 'Zainab Bibi', class_id: yr2Id, enrolled_subject_ids: [engId] },
      { roll_no: '202', student_name: 'Sara Khan', class_id: yr2Id, enrolled_subject_ids: [engId] },
      // Duplicate inside same file:
      { roll_no: '101', student_name: 'Duplicate File Row', class_id: yr1Id, enrolled_subject_ids: [engId] },
    ],
  });
  assert.equal(impFirst.status, 201);
  assert.equal(impFirst.json.data.inserted_rows, 6);
  assert.equal(impFirst.json.data.failed_rows, 1);

  const stY1 = (await api('GET', `/api/controller/students?class_id=${yr1Id}`, ctrlAToken)).json.data as any[];
  const stY2 = (await api('GET', `/api/controller/students?class_id=${yr2Id}`, ctrlAToken)).json.data as any[];
  assert.equal(stY1.length, 4);
  assert.equal(stY2.length, 2);

  // Teacher A1 submits MARKS mode for Year 1 (2 pass, 1 fail, 1 absent) & Year 2 (2 pass)
  const subA1Y1 = await api('POST', '/api/teacher/sheet/submit', tA1Token, {
    exam_id: activeExamId,
    assignment_id: asgA1Y1,
    entries: [
      { student_id: stY1[0].student_id, marks_obtained: 85 },
      { student_id: stY1[1].student_id, marks_obtained: 55 },
      { student_id: stY1[2].student_id, marks_obtained: 22 },
      { student_id: stY1[3].student_id, is_absent: true },
    ],
  });
  assert.equal(subA1Y1.status, 201);
  assert.equal(subA1Y1.json.data.stats.appeared_count, 3);
  assert.equal(subA1Y1.json.data.stats.absent_count, 1);
  assert.equal(subA1Y1.json.data.stats.passed_count, 2);
  assert.equal(subA1Y1.json.data.stats.failed_count, 1);
  assert.equal(subA1Y1.json.data.stats.pass_percentage, 66.67);

  const subA1Y2 = await api('POST', '/api/teacher/sheet/submit', tA1Token, {
    exam_id: activeExamId,
    assignment_id: asgA1Y2,
    entries: [
      { student_id: stY2[0].student_id, marks_obtained: 74 },
      { student_id: stY2[1].student_id, marks_obtained: 61 },
    ],
  });
  assert.equal(subA1Y2.status, 201);

  // Teacher A2 submits PASS_FAIL mode for Year 1 Islamic Studies
  const subA2Isl = await api('POST', '/api/teacher/sheet/submit', tA2Token, {
    exam_id: activeExamId,
    assignment_id: asgA2Isl,
    entries: [
      { student_id: stY1[0].student_id, result_status: 'PASS' },
      { student_id: stY1[1].student_id, result_status: 'PASS' },
      { student_id: stY1[2].student_id, result_status: 'PASS' },
      { student_id: stY1[3].student_id, is_absent: true },
    ],
  });
  assert.equal(subA2Isl.status, 201);
  assert.equal(subA2Isl.json.data.stats.pass_percentage, 100);

  // Controller approves all 3
  for (const sId of [
    subA1Y1.json.data.submission_id,
    subA1Y2.json.data.submission_id,
    subA2Isl.json.data.submission_id,
  ]) {
    const rev = await api('POST', `/api/controller/submissions/${sId}/review`, ctrlAToken, {
      decision: 'APPROVED',
      remarks: 'Verified',
    });
    assert.equal(rev.status, 200);
  }

  // Unique students must be 4 (Y1) + 2 (Y2) = 6 (NEVER 10 from 4+4+2 subject enrollments!)
  const consol = await api('GET', `/api/controller/consolidation?exam_id=${activeExamId}`, ctrlAToken);
  assert.equal(consol.status, 200);
  assert.equal(consol.json.data.overall.first_year_registered_students, 4);
  assert.equal(consol.json.data.overall.second_year_registered_students, 2);
  assert.equal(consol.json.data.overall.unique_registered_students, 6);

  // Controller submits to District -> Controller CANNOT approve District submission -> District Focal Person accepts
  const colASub = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: activeExamId,
    report_date: '2026-12-15',
  });
  assert.equal(colASub.status, 201);
  const colASubId = colASub.json.data.college_submission_id as string;

  assert.equal(
    (await api('POST', `/api/district/submissions/${colASubId}/review`, ctrlAToken, { decision: 'DISTRICT_ACCEPTED', remarks: 'Self approve' })).status,
    403
  );
  assert.equal(
    (await api('POST', `/api/district/submissions/${colASubId}/review`, focalToken, { decision: 'DISTRICT_ACCEPTED', remarks: 'Approved for Sargodha' })).status,
    200
  );

  // Post-approval locking: teacher cannot overwrite approved marks, controller cannot reopen after district acceptance
  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/submit', tA1Token, {
        exam_id: activeExamId,
        assignment_id: asgA1Y1,
        entries: [{ student_id: stY1[0].student_id, marks_obtained: 99 }],
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('POST', `/api/controller/submissions/${subA1Y1.json.data.submission_id}/review`, ctrlAToken, {
        decision: 'REOPEN',
        remarks: 'Try tamper',
      })
    ).status,
    403
  );

  // Historical exam remains preserved
  const examsList = await api('GET', '/api/examinations', focalToken);
  assert.ok(examsList.json.data.some((e: any) => e.exam_id === histExamId && e.status === 'LOCKED'));

  // ---------------------------------------------------------------------------
  // 6. DYNAMIC FORMS: DISTRICT + COLLEGE SCOPING, VERSIONING, CONDITIONAL FIELDS & EXPORTS
  // ---------------------------------------------------------------------------
  const dFormCreate = await api('POST', '/api/forms', focalToken, {
    title: 'District Audit Return',
    scope_level: 'DISTRICT',
    is_mandatory: true,
    publish_now: true,
    sections: [{ section_id: 's1', title: 'Audit', order: 0, is_repeatable: false }],
    fields: [
      { field_id: 'f1', section_id: 's1', field_order: 0, field_key: 'need_repair', label: 'Repair Needed?', field_type: 'YES_NO', is_required: true },
      {
        field_id: 'f2',
        section_id: 's1',
        field_order: 1,
        field_key: 'repair_detail',
        label: 'Repair Details',
        field_type: 'SHORT_TEXT',
        is_required: false,
        conditional: {
          visibility_match: 'ALL',
          visibility_rules: [{ source_field_key: 'need_repair', operator: 'equals', value: 'Yes' }],
          required_match: 'ALL',
          required_rules: [{ source_field_key: 'need_repair', operator: 'equals', value: 'Yes' }],
        },
      },
    ],
    assignments: [{ target_type: 'COLLEGES', target_college_id: colAId }],
  });
  assert.equal(dFormCreate.status, 201);
  const dFormId = dFormCreate.json.data.form_id as string;

  // Edit published form -> preserves v1 in version_history and increments to v2
  const dFormUpdate = await api('PUT', `/api/forms/${dFormId}`, focalToken, {
    title: 'District Audit Return v2',
    scope_level: 'DISTRICT',
    is_mandatory: true,
    sections: [{ section_id: 's1', title: 'Audit', order: 0, is_repeatable: false }],
    fields: [
      { field_id: 'f1', section_id: 's1', field_order: 0, field_key: 'need_repair', label: 'Repair Needed?', field_type: 'YES_NO', is_required: true },
      {
        field_id: 'f2',
        section_id: 's1',
        field_order: 1,
        field_key: 'repair_detail',
        label: 'Repair Details',
        field_type: 'SHORT_TEXT',
        is_required: false,
        conditional: {
          visibility_match: 'ALL',
          visibility_rules: [{ source_field_key: 'need_repair', operator: 'equals', value: 'Yes' }],
          required_match: 'ALL',
          required_rules: [{ source_field_key: 'need_repair', operator: 'equals', value: 'Yes' }],
        },
      },
    ],
    assignments: [{ target_type: 'COLLEGES', target_college_id: colAId }],
  });
  assert.equal(dFormUpdate.status, 200);
  assert.equal(dFormUpdate.json.data.version, 2);
  assert.ok(dFormUpdate.json.data.version_history.some((v: any) => v.version === 1));

  // Unassigned College B gets 403; conditional missing repair_detail gets 400; valid submit returns 201
  assert.equal((await api('GET', `/api/forms/${dFormId}`, ctrlBToken)).status, 403);
  assert.equal((await api('POST', `/api/forms/${dFormId}/submit`, ctrlAToken, { answers: { need_repair: 'Yes' } })).status, 400);
  assert.equal(
    (await api('POST', `/api/forms/${dFormId}/submit`, ctrlAToken, { answers: { need_repair: 'Yes', repair_detail: 'Roof waterproofing' } })).status,
    201
  );

  // College-level form restricted to assigned teacher in own college
  const cForm = await api('POST', '/api/forms', ctrlAToken, {
    title: 'College A Duty Roster',
    scope_level: 'COLLEGE',
    publish_now: true,
    sections: [{ section_id: 'cs1', title: 'Roster', order: 0, is_repeatable: false }],
    fields: [{ field_id: 'cf1', section_id: 'cs1', field_order: 0, field_key: 'duty_day', label: 'Preferred Day', field_type: 'SHORT_TEXT', is_required: true }],
    assignments: [{ target_type: 'USERS', target_user_id: tA1UserId }],
  });
  assert.equal(cForm.status, 201);
  const cFormId = cForm.json.data.form_id as string;
  assert.equal((await api('GET', `/api/forms/${cFormId}`, tA2Token)).status, 403);
  assert.equal((await api('GET', `/api/forms/${cFormId}`, ctrlBToken)).status, 403);
  assert.equal((await api('POST', `/api/forms/${cFormId}/submit`, tA1Token, { answers: { duty_day: 'Monday' } })).status, 201);

  // Form responses & reports + export audit
  const fResp = await api('GET', `/api/forms/${dFormId}/responses`, focalToken);
  assert.equal(fResp.status, 200);
  assert.equal(fResp.json.data.submissions.length, 1);

  // Close District & College forms -> new submissions rejected, historical fields/snapshots/responses & report rows preserved
  assert.equal((await api('PATCH', `/api/forms/${dFormId}/status`, focalToken, { status: 'CLOSED' })).status, 200);
  assert.equal((await api('PATCH', `/api/forms/${cFormId}/status`, ctrlAToken, { status: 'CLOSED' })).status, 200);
  assert.equal(
    (await api('POST', `/api/forms/${dFormId}/submit`, ctrlAToken, { answers: { need_repair: 'No' } })).status,
    400
  );
  const closedDistrictForm = await api('GET', `/api/forms/${dFormId}`, ctrlAToken);
  assert.equal(closedDistrictForm.status, 200);
  assert.equal(closedDistrictForm.json.data.form.status, 'CLOSED');
  assert.equal(closedDistrictForm.json.data.form.fields.length, 2);
  assert.equal(closedDistrictForm.json.data.my_submissions.length, 1);
  assert.ok(closedDistrictForm.json.data.my_submissions[0].schema_snapshot?.fields?.length === 2);
  assert.equal(closedDistrictForm.json.data.my_submissions[0].answers.repair_detail.value_text, 'Roof waterproofing');

  const closedTeacherForm = await api('GET', `/api/forms/${cFormId}`, tA1Token);
  assert.equal(closedTeacherForm.status, 200);
  assert.equal(closedTeacherForm.json.data.form.status, 'CLOSED');
  assert.equal(closedTeacherForm.json.data.my_submissions[0].answers.duty_day.value_text, 'Monday');

  const gasStatusRes = await api('GET', '/api/system/gas-status', adminToken);
  assert.equal(gasStatusRes.status, 200);
  assert.equal(gasStatusRes.json.data.worksheets.length, 28);

  const reportOverview = await api('GET', `/api/reports/overview?exam_id=${activeExamId}`, focalToken);
  assert.equal(reportOverview.status, 200);
  assert.ok(reportOverview.json.data.form_reports.some((fr: any) => fr.form_id === dFormId && fr.status === 'CLOSED' && fr.total_submitted === 1));
  assert.equal((await api('POST', '/api/reports/audit-export', focalToken, { format: 'PDF', report_type: 'STAGE10_AUDIT', exam_id: activeExamId })).status, 200);
  assert.equal((await api('POST', '/api/reports/audit-export', focalToken, { format: 'EXCEL_XLSX', report_type: 'STAGE10_AUDIT', exam_id: activeExamId })).status, 200);

  // ---------------------------------------------------------------------------
  // 7. CONCURRENT PERFORMANCE BURST: SIMULTANEOUS MULTI-COLLEGE & MULTI-TEACHER LOAD
  // ---------------------------------------------------------------------------
  const makeBatchRows = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      roll_no: `${prefix}-${1000 + idx}`,
      student_name: `Concurrent Student ${prefix} ${idx + 1}`,
      class_id: yr1Id,
      enrolled_subject_ids: [engId],
    }));

  const burstStart = Date.now();
  const [impB, impC] = await Promise.all([
    api('POST', '/api/controller/students/import', ctrlBToken, {
      file_name: 'col_b_50.csv',
      duplicate_mode: 'SKIP',
      rows: makeBatchRows('CB', 50),
    }),
    api('POST', '/api/controller/students/import', ctrlCToken, {
      file_name: 'col_c_50.csv',
      duplicate_mode: 'SKIP',
      rows: makeBatchRows('CC', 50),
    }),
  ]);
  assert.equal(impB.status, 201);
  assert.equal(impC.status, 201);
  assert.equal(impB.json.data.inserted_rows, 50);
  assert.equal(impC.json.data.inserted_rows, 50);

  const [studentsB, studentsC] = await Promise.all([
    api('GET', `/api/controller/students?class_id=${yr1Id}`, ctrlBToken),
    api('GET', `/api/controller/students?class_id=${yr1Id}`, ctrlCToken),
  ]);
  const entriesB = (studentsB.json.data as any[]).map((s, idx) => ({
    student_id: s.student_id,
    marks_obtained: 30 + (idx % 65),
  }));
  const entriesC = (studentsC.json.data as any[]).map((s, idx) => ({
    student_id: s.student_id,
    marks_obtained: 35 + (idx % 60),
  }));

  // Launch 12 simultaneous requests across colleges, teachers, district analytics, notifications & reports
  const concurrentOps = await Promise.all([
    api('POST', '/api/teacher/sheet/draft', tB1Token, { exam_id: activeExamId, assignment_id: asgB1Y1, entries: entriesB.slice(0, 25) }),
    api('POST', '/api/teacher/sheet/draft', tC1Token, { exam_id: activeExamId, assignment_id: asgC1Y1, entries: entriesC.slice(0, 25) }),
    api('GET', '/api/district/analytics', focalToken),
    api('GET', '/api/reports/overview', focalToken),
    api('GET', '/api/reports/overview', ctrlAToken),
    api('GET', '/api/reports/overview', ctrlBToken),
    api('GET', '/api/notifications', ctrlAToken),
    api('GET', '/api/notifications', tA1Token),
    api('GET', '/api/notifications', tB1Token),
    api('GET', '/api/notifications', focalToken),
  ]);
  for (const op of concurrentOps) {
    assert.equal(op.status, 200, `Concurrent op failed with ${op.status}: ${op.json.error}`);
  }

  // Final concurrent submissions from College B & College C teachers
  const [subB, subC] = await Promise.all([
    api('POST', '/api/teacher/sheet/submit', tB1Token, { exam_id: activeExamId, assignment_id: asgB1Y1, entries: entriesB }),
    api('POST', '/api/teacher/sheet/submit', tC1Token, { exam_id: activeExamId, assignment_id: asgC1Y1, entries: entriesC }),
  ]);
  assert.equal(subB.status, 201);
  assert.equal(subC.status, 201);
  const burstDurationMs = Date.now() - burstStart;
  assert.ok(burstDurationMs < 10000, `Concurrent burst took ${burstDurationMs}ms, expected <10000ms`);

  // Verify ZERO duplicate Result_Entries & zero cross-college leakage
  const dbCheck = new DatabaseSync(tempDbPath);
  const dupCount = dbCheck
    .prepare(
      `SELECT COUNT(*) AS cnt FROM (
         SELECT exam_id, college_id, class_id, subject_id, teacher_id, student_id, COUNT(*) AS c
         FROM Result_Entries
         GROUP BY exam_id, college_id, class_id, subject_id, teacher_id, student_id
         HAVING c > 1
       )`
    )
    .get() as { cnt: number };
  assert.equal(dupCount.cnt, 0, 'Result_Entries must have zero duplicate student records');

  const crossLeak = dbCheck
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM Result_Entries r
       INNER JOIN Students s ON s.student_id = r.student_id
       WHERE r.college_id != s.college_id`
    )
    .get() as { cnt: number };
  assert.equal(crossLeak.cnt, 0, 'Result_Entries must never link a student from another college');
  dbCheck.close();
});
