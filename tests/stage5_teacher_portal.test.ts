import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage5_'));
const tempDbPath = path.join(tempDir, 'stage5_test.sqlite');
process.env.SQLITE_DB_PATH = tempDbPath;

let server: http.Server;
let baseUrl = '';

async function api(
  method: string,
  route: string,
  token?: string | null,
  body?: Record<string, unknown>
): Promise<{ status: number; json: { ok: boolean; data?: any; error?: string; code?: string } }> {
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as { ok: boolean; data?: any; error?: string; code?: string };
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

test('Stage 5: Teacher Portal Multi-Teacher Isolation, Marks/Pass-Fail Modes, Validation & Approval Locking', async () => {
  // 1. Setup System Admin, District Focal Person, 2 Colleges, 2 Controllers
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
  const focalToken = (await api('POST', '/api/auth/login', null, { username: 'focal.sgd', password: 'FocalPassword!1' })).json.data.token as string;

  const col1Id = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-01',
      college_name: 'Govt. Graduate College Sargodha',
      tehsil: 'Sargodha',
      gender_type: 'BOYS',
    })
  ).json.data.college_id as string;

  const col2Id = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-02',
      college_name: 'Govt. Associate College Shahpur',
      tehsil: 'Shahpur',
      gender_type: 'GIRLS',
    })
  ).json.data.college_id as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.col1',
    password: 'CtrlPassword!1',
    full_name: 'Controller One',
    role: 'COLLEGE_CONTROLLER',
    college_id: col1Id,
  });
  const ctrl1Token = (await api('POST', '/api/auth/login', null, { username: 'ctrl.col1', password: 'CtrlPassword!1' })).json.data.token as string;

  await api('POST', '/api/users', focalToken, {
    username: 'ctrl.col2',
    password: 'CtrlPassword!2',
    full_name: 'Controller Two',
    role: 'COLLEGE_CONTROLLER',
    college_id: col2Id,
  });
  const ctrl2Token = (await api('POST', '/api/auth/login', null, { username: 'ctrl.col2', password: 'CtrlPassword!2' })).json.data.token as string;

  // 2. Classes & Subjects (Year 1, Year 2; English, Education, Physics)
  const yr1Id = (await api('POST', '/api/classes', focalToken, { class_code: 'HSSC1', class_name: 'First Year FA/FSc', year_level: 1, program_group: 'General' })).json.data.class_id as string;
  const yr2Id = (await api('POST', '/api/classes', focalToken, { class_code: 'HSSC2', class_name: 'Second Year FA/FSc', year_level: 2, program_group: 'General' })).json.data.class_id as string;

  const engId = (await api('POST', '/api/subjects', focalToken, { subject_code: 'ENG', subject_name: 'English', stream: 'Compulsory', default_max_marks: 100, default_pass_marks: 33, grading_mode: 'MARKS' })).json.data.subject_id as string;
  const eduId = (await api('POST', '/api/subjects', focalToken, { subject_code: 'EDU', subject_name: 'Education', stream: 'Humanities', default_max_marks: 100, default_pass_marks: 33, grading_mode: 'PASS_FAIL' })).json.data.subject_id as string;
  const phyId = (await api('POST', '/api/subjects', focalToken, { subject_code: 'PHY', subject_name: 'Physics', stream: 'Science', default_max_marks: 85, default_pass_marks: 28, grading_mode: 'MARKS' })).json.data.subject_id as string;

  // 3. Examinations: 1 ACTIVE exam (mixed MARKS + PASS_FAIL), 1 DRAFT exam, 1 historical CLOSED exam
  const activeExamId = (
    await api('POST', '/api/examinations', focalToken, {
      exam_code: 'SENDUP-2026',
      exam_title: 'Send-Up Exam December 2026',
      exam_type: 'SENDUP',
      academic_session: '2026-2027',
      start_date: '2026-12-01',
      end_date: '2026-12-15',
      submission_deadline: '2026-12-22',
      status: 'ACTIVE',
      classes: [yr1Id, yr2Id],
      subjects: [
        { class_id: yr1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
        { class_id: yr2Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
        { class_id: yr1Id, subject_id: eduId, grading_mode: 'PASS_FAIL', max_marks: 100, pass_marks: 33 },
        { class_id: yr1Id, subject_id: phyId, grading_mode: 'MARKS', max_marks: 85, pass_marks: 28 },
      ],
    })
  ).json.data.exam_id as string;

  const draftExamId = (
    await api('POST', '/api/examinations', focalToken, {
      exam_code: 'DRAFT-2027',
      exam_title: 'Unpublished Draft Exam',
      exam_type: 'MONTHLY',
      academic_session: '2026-2027',
      start_date: '2027-03-01',
      end_date: '2027-03-05',
      submission_deadline: '2027-03-10',
      status: 'DRAFT',
      classes: [yr1Id],
      subjects: [{ class_id: yr1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 }],
    })
  ).json.data.exam_id as string;

  const histExamId = (
    await api('POST', '/api/examinations', focalToken, {
      exam_code: 'HIST-OCT-2026',
      exam_title: 'October Assessment 2026',
      exam_type: 'MONTHLY',
      academic_session: '2026-2027',
      start_date: '2026-10-01',
      end_date: '2026-10-10',
      submission_deadline: '2026-10-15',
      status: 'ACTIVE',
      classes: [yr1Id],
      subjects: [{ class_id: yr1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 50, pass_marks: 17 }],
    })
  ).json.data.exam_id as string;

  // 4. Create Teacher A & Teacher B in College 1, Teacher C in College 2
  const tACreate = await api('POST', '/api/users', ctrl1Token, {
    username: 'tch.a',
    password: 'TempPassword!1',
    full_name: 'Prof. Ayesha Siddiqa',
    phone: '03007778899',
    role: 'TEACHER',
    designation: 'Assistant Professor',
    department: 'English',
  });
  const tAId = tACreate.json.data.teacher_id as string;

  const tBCreate = await api('POST', '/api/users', ctrl1Token, {
    username: 'tch.b',
    password: 'TempPassword!2',
    full_name: 'Prof. Bilal Physics',
    role: 'TEACHER',
    designation: 'Lecturer',
    department: 'Physics',
  });
  const tBId = tBCreate.json.data.teacher_id as string;

  const tCCreate = await api('POST', '/api/users', ctrl2Token, {
    username: 'tch.c',
    password: 'TempPassword!3',
    full_name: 'Prof. Saba Shahpur',
    role: 'TEACHER',
  });
  const tCId = tCCreate.json.data.teacher_id as string;

  // Assign subjects & classes:
  // Teacher A -> Year 1 English, Year 2 English, Year 1 Education
  // Teacher B -> Year 1 Physics
  // Teacher C -> Year 1 English (College 2)
  const asnA_Y1Eng = (await api('POST', '/api/controller/assignments', ctrl1Token, { teacher_id: tAId, class_id: yr1Id, subject_id: engId, academic_session: '2026-2027' })).json.data.assignment_id as string;
  const asnA_Y2Eng = (await api('POST', '/api/controller/assignments', ctrl1Token, { teacher_id: tAId, class_id: yr2Id, subject_id: engId, academic_session: '2026-2027' })).json.data.assignment_id as string;
  const asnA_Y1Edu = (await api('POST', '/api/controller/assignments', ctrl1Token, { teacher_id: tAId, class_id: yr1Id, subject_id: eduId, academic_session: '2026-2027' })).json.data.assignment_id as string;
  const asnB_Y1Phy = (await api('POST', '/api/controller/assignments', ctrl1Token, { teacher_id: tBId, class_id: yr1Id, subject_id: phyId, academic_session: '2026-2027' })).json.data.assignment_id as string;
  const asnC_Y1Eng = (await api('POST', '/api/controller/assignments', ctrl2Token, { teacher_id: tCId, class_id: yr1Id, subject_id: engId, academic_session: '2026-2027' })).json.data.assignment_id as string;

  // Enroll Students in College 1 and College 2
  const s1Col1Y1 = (await api('POST', '/api/controller/students', ctrl1Token, { roll_no: '101', student_name: 'Ali Hamza', class_id: yr1Id })).json.data.student_id as string;
  const s2Col1Y1 = (await api('POST', '/api/controller/students', ctrl1Token, { roll_no: '102', student_name: 'Zainab Noor', class_id: yr1Id })).json.data.student_id as string;
  const s3Col1Y1 = (await api('POST', '/api/controller/students', ctrl1Token, { roll_no: '103', student_name: 'Umar Farooq', class_id: yr1Id })).json.data.student_id as string;
  const s4Col1Y2 = (await api('POST', '/api/controller/students', ctrl1Token, { roll_no: '201', student_name: 'Sana Mir', class_id: yr2Id })).json.data.student_id as string;
  const s1Col2Y1 = (await api('POST', '/api/controller/students', ctrl2Token, { roll_no: '501', student_name: 'Hira Fatima', class_id: yr1Id })).json.data.student_id as string;

  // 5. Log in Teacher A, B, C & complete first-login mandatory password change
  const loginAndActivate = async (username: string, tempPass: string, finalPass: string) => {
    const login = await api('POST', '/api/auth/login', null, { username, password: tempPass });
    assert.equal(login.status, 200);
    assert.equal(login.json.data.user.must_change_password, true);
    const tok = login.json.data.token as string;
    const blocked = await api('GET', '/api/teacher/dashboard', tok);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.code, 'PASSWORD_CHANGE_REQUIRED');
    const changed = await api('POST', '/api/auth/change-password', tok, { currentPassword: tempPass, newPassword: finalPass });
    assert.equal(changed.status, 200);
    return tok;
  };

  const tAToken = await loginAndActivate('tch.a', 'TempPassword!1', 'TeacherA!2026');
  const tBToken = await loginAndActivate('tch.b', 'TempPassword!2', 'TeacherB!2026');
  const tCToken = await loginAndActivate('tch.c', 'TempPassword!3', 'TeacherC!2026');

  // 6. Verify Teacher A Profile, Dashboard Metrics & Strict Assignment Visibility
  const dashA = await api('GET', '/api/teacher/dashboard', tAToken);
  assert.equal(dashA.status, 200);
  assert.equal(dashA.json.data.profile.teacher_id, tAId);
  assert.equal(dashA.json.data.profile.designation, 'Assistant Professor');
  assert.equal(dashA.json.data.metrics.total_assigned_classes, 2); // First Year + Second Year
  assert.equal(dashA.json.data.metrics.total_assigned_subjects, 2); // English + Education
  assert.equal(dashA.json.data.metrics.active_examinations, 2); // SENDUP-2026 + HIST-OCT-2026
  // Active sheets only include assigned combinations (3 in SENDUP-2026 + 1 in HIST-OCT-2026 = 4) and ZERO Physics
  const subjectsSeenByA = new Set(dashA.json.data.active_sheets.map((s: any) => s.subject_id));
  assert.equal(subjectsSeenByA.has(phyId), false);
  assert.equal(subjectsSeenByA.has(engId), true);
  assert.equal(subjectsSeenByA.has(eduId), true);

  // 7. Strict Access Restriction Tests Across Multiple Teachers & Colleges
  // Teacher A CANNOT access Teacher B's Physics sheet or draft/submit to it
  assert.equal((await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&assignment_id=${asnB_Y1Phy}`, tAToken)).status, 403);
  assert.equal((await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&class_id=${yr1Id}&subject_id=${phyId}`, tAToken)).status, 403);
  assert.equal((await api('POST', '/api/teacher/sheet/draft', tAToken, { exam_id: activeExamId, assignment_id: asnB_Y1Phy, entries: [] })).status, 403);

  // Teacher A CANNOT access Teacher C's assignment in College 2
  assert.equal((await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&assignment_id=${asnC_Y1Eng}`, tAToken)).status, 403);

  // Teacher A CANNOT view DRAFT examination
  assert.equal((await api('GET', `/api/teacher/sheet?exam_id=${draftExamId}&assignment_id=${asnA_Y1Eng}`, tAToken)).status, 403);

  // Controller CANNOT call teacher portal write endpoints
  assert.equal((await api('POST', '/api/teacher/sheet/draft', ctrl1Token, { exam_id: activeExamId, assignment_id: asnA_Y1Eng, entries: [] })).status, 403);

  // 8. Mode A (MARKS ENTRY): Validation, Save Draft, Auto Pass/Fail, Duplicate & Mapping Checks
  const sheetA_Y1Eng = await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&assignment_id=${asnA_Y1Eng}`, tAToken);
  assert.equal(sheetA_Y1Eng.status, 200);
  assert.equal(sheetA_Y1Eng.json.data.config.grading_mode, 'MARKS');
  assert.equal(sheetA_Y1Eng.json.data.config.max_marks, 100);
  assert.equal(sheetA_Y1Eng.json.data.students.length, 3); // s1, s2, s3 in College 1 Year 1 (never s1Col2Y1!)

  // Prevent negative marks
  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/draft', tAToken, {
        exam_id: activeExamId,
        assignment_id: asnA_Y1Eng,
        entries: [{ student_id: s1Col1Y1, marks_obtained: -2 }],
      })
    ).status,
    400
  );

  // Prevent marks exceeding maximum
  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/draft', tAToken, {
        exam_id: activeExamId,
        assignment_id: asnA_Y1Eng,
        entries: [{ student_id: s1Col1Y1, marks_obtained: 105 }],
      })
    ).status,
    400
  );

  // Prevent duplicate entries for same student
  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/draft', tAToken, {
        exam_id: activeExamId,
        assignment_id: asnA_Y1Eng,
        entries: [
          { student_id: s1Col1Y1, marks_obtained: 70 },
          { student_id: s1Col1Y1, marks_obtained: 75 },
        ],
      })
    ).status,
    400
  );

  // Prevent foreign-college student or wrong-class student mapping
  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/draft', tAToken, {
        exam_id: activeExamId,
        assignment_id: asnA_Y1Eng,
        entries: [{ student_id: s1Col2Y1, marks_obtained: 80 }],
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/draft', tAToken, {
        exam_id: activeExamId,
        assignment_id: asnA_Y1Eng,
        entries: [{ student_id: s4Col1Y2, marks_obtained: 80 }],
      })
    ).status,
    403
  );

  // Save partial Draft cleanly (2 of 3 students entered)
  const saveDraft = await api('POST', '/api/teacher/sheet/draft', tAToken, {
    exam_id: activeExamId,
    assignment_id: asnA_Y1Eng,
    entries: [
      { student_id: s1Col1Y1, marks_obtained: 72 }, // PASS
      { student_id: s2Col1Y1, is_absent: true }, // ABSENT
    ],
  });
  assert.equal(saveDraft.status, 200);
  assert.equal(saveDraft.json.data.status, 'DRAFT');
  assert.equal(saveDraft.json.data.stats.entered_count, 2);
  assert.equal(saveDraft.json.data.stats.passed_count, 1);
  assert.equal(saveDraft.json.data.stats.absent_count, 1);

  // Prevent incomplete submission (missing s3Col1Y1)
  const incompleteSubmit = await api('POST', '/api/teacher/sheet/submit', tAToken, {
    exam_id: activeExamId,
    assignment_id: asnA_Y1Eng,
    entries: [
      { student_id: s1Col1Y1, marks_obtained: 72 },
      { student_id: s2Col1Y1, is_absent: true },
    ],
  });
  assert.equal(incompleteSubmit.status, 400);

  // Complete Mode A Submit: 1 PASS (72), 1 FAIL (25), 1 ABSENT -> appeared=2, passed=1, failed=1, pass%=50
  const submitEng = await api('POST', '/api/teacher/sheet/submit', tAToken, {
    exam_id: activeExamId,
    assignment_id: asnA_Y1Eng,
    entries: [
      { student_id: s1Col1Y1, marks_obtained: 72 },
      { student_id: s2Col1Y1, is_absent: true },
      { student_id: s3Col1Y1, marks_obtained: 25, teacher_remark: 'Needs coaching' },
    ],
  });
  assert.equal(submitEng.status, 201);
  assert.equal(submitEng.json.data.status, 'SUBMITTED');
  assert.equal(submitEng.json.data.stats.appeared_count, 2);
  assert.equal(submitEng.json.data.stats.passed_count, 1);
  assert.equal(submitEng.json.data.stats.failed_count, 1);
  assert.equal(submitEng.json.data.stats.absent_count, 1);
  assert.equal(submitEng.json.data.stats.pass_percentage, 50);
  const subEngId = submitEng.json.data.submission_id as string;

  // Teacher B cannot access Teacher A's submission_id
  assert.equal((await api('GET', `/api/teacher/sheet?submission_id=${subEngId}`, tBToken)).status, 403);

  // Locked while SUBMITTED awaiting review
  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/draft', tAToken, {
        exam_id: activeExamId,
        assignment_id: asnA_Y1Eng,
        entries: [
          { student_id: s1Col1Y1, marks_obtained: 90 },
          { student_id: s2Col1Y1, is_absent: true },
          { student_id: s3Col1Y1, marks_obtained: 40 },
        ],
      })
    ).status,
    403
  );

  // 9. Mode B (PASS_FAIL ENTRY) Verification on Year 1 Education
  const sheetA_Y1Edu = await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&assignment_id=${asnA_Y1Edu}`, tAToken);
  assert.equal(sheetA_Y1Edu.status, 200);
  assert.equal(sheetA_Y1Edu.json.data.config.grading_mode, 'PASS_FAIL');

  const submitEdu = await api('POST', '/api/teacher/sheet/submit', tAToken, {
    exam_id: activeExamId,
    assignment_id: asnA_Y1Edu,
    entries: [
      { student_id: s1Col1Y1, result_status: 'PASS' },
      { student_id: s2Col1Y1, result_status: 'PASS' },
      { student_id: s3Col1Y1, result_status: 'FAIL' },
    ],
  });
  assert.equal(submitEdu.status, 201);
  assert.equal(submitEdu.json.data.stats.passed_count, 2);
  assert.equal(submitEdu.json.data.stats.failed_count, 1);
  assert.equal(submitEdu.json.data.stats.pass_percentage, 66.67);

  // 10. Controller Returns -> Teacher Sees Remarks & Corrects -> Controller Approves -> Read-Only -> Reopen
  const ctrlReturn = await api('POST', `/api/controller/submissions/${subEngId}/review`, ctrl1Token, {
    decision: 'RETURNED',
    remarks: 'Recheck Roll #103 English answer script.',
  });
  assert.equal(ctrlReturn.status, 200);

  const dashAfterReturn = await api('GET', '/api/teacher/dashboard', tAToken);
  assert.equal(dashAfterReturn.json.data.metrics.returned_results, 1);

  // Teacher sees Controller remarks, updates Roll #103 to 45 (PASS), and resubmits -> version 2
  const sheetReturned = await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&assignment_id=${asnA_Y1Eng}`, tAToken);
  assert.equal(sheetReturned.json.data.submission.controller_remarks, 'Recheck Roll #103 English answer script.');
  assert.equal(sheetReturned.json.data.submission.is_readonly, false);

  const resubmitEng = await api('POST', '/api/teacher/sheet/submit', tAToken, {
    exam_id: activeExamId,
    assignment_id: asnA_Y1Eng,
    entries: [
      { student_id: s1Col1Y1, marks_obtained: 72 },
      { student_id: s2Col1Y1, is_absent: true },
      { student_id: s3Col1Y1, marks_obtained: 45 },
    ],
  });
  assert.equal(resubmitEng.status, 201);
  assert.equal(resubmitEng.json.data.version_no, 2);
  assert.equal(resubmitEng.json.data.stats.passed_count, 2);
  assert.equal(resubmitEng.json.data.stats.pass_percentage, 100);

  // Controller Approves -> Teacher records MUST become strictly read-only
  const ctrlApprove = await api('POST', `/api/controller/submissions/${subEngId}/review`, ctrl1Token, {
    decision: 'APPROVED',
    remarks: 'Verified and approved.',
  });
  assert.equal(ctrlApprove.status, 200);

  const approvedSheet = await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&assignment_id=${asnA_Y1Eng}`, tAToken);
  assert.equal(approvedSheet.json.data.submission.status, 'APPROVED');
  assert.equal(approvedSheet.json.data.submission.is_readonly, true);

  assert.equal(
    (
      await api('POST', '/api/teacher/sheet/draft', tAToken, {
        exam_id: activeExamId,
        assignment_id: asnA_Y1Eng,
        entries: [
          { student_id: s1Col1Y1, marks_obtained: 99 },
          { student_id: s2Col1Y1, is_absent: true },
          { student_id: s3Col1Y1, marks_obtained: 45 },
        ],
      })
    ).status,
    403
  );

  // Controller formally reopens -> Teacher can edit again
  assert.equal(
    (await api('POST', `/api/controller/submissions/${subEngId}/review`, ctrl1Token, { decision: 'REOPEN', remarks: 'Correction authorized' })).status,
    200
  );
  const reopenedSheet = await api('GET', `/api/teacher/sheet?exam_id=${activeExamId}&assignment_id=${asnA_Y1Eng}`, tAToken);
  assert.equal(reopenedSheet.json.data.submission.is_readonly, false);

  // 11. Historical / Previous Exam Read-Only Verification
  // Submit on HIST-OCT-2026 while active, then Focal Person closes it -> Teacher can read history, cannot write
  const histSub = await api('POST', '/api/teacher/sheet/submit', tAToken, {
    exam_id: histExamId,
    assignment_id: asnA_Y1Eng,
    entries: [
      { student_id: s1Col1Y1, marks_obtained: 40 },
      { student_id: s2Col1Y1, marks_obtained: 35 },
      { student_id: s3Col1Y1, marks_obtained: 30 },
    ],
  });
  assert.equal(histSub.status, 201);
  const histSubId = histSub.json.data.submission_id as string;

  await api('PATCH', `/api/examinations/${histExamId}/status`, focalToken, { status: 'CLOSED' });

  const histRead = await api('GET', `/api/teacher/sheet?submission_id=${histSubId}`, tAToken);
  assert.equal(histRead.status, 200);
  assert.equal(histRead.json.data.submission.is_readonly, true);

  const histWriteBlocked = await api('POST', '/api/teacher/sheet/draft', tAToken, {
    exam_id: histExamId,
    assignment_id: asnA_Y1Eng,
    entries: [{ student_id: s1Col1Y1, marks_obtained: 49 }],
  });
  assert.equal(histWriteBlocked.status, 403);
});
