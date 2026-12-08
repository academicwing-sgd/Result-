import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage8_'));
const tempDbPath = path.join(tempDir, 'stage8_test.sqlite');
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

test('Stage 8: Role-Scoped Reporting, 8 Filters, Real DB Metrics, Year Comparison, Forms/Pending & Strict RBAC', async () => {
  // 1. Setup System Admin & District Focal Person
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

  // 2. Colleges A (Sargodha) & B (Bhalwal)
  const colAId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-301',
      college_name: 'Govt. Graduate College Sargodha',
      tehsil: 'Sargodha',
      gender_type: 'BOYS',
    })
  ).json.data.college_id as string;

  const colBId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-302',
      college_name: 'Govt. Associate College Bhalwal',
      tehsil: 'Bhalwal',
      gender_type: 'GIRLS',
    })
  ).json.data.college_id as string;

  // Controllers A & B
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

  // 3. Classes, Subjects, and 2 Examinations (historical + active)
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

  const phyId = (
    await api('POST', '/api/subjects', focalToken, {
      subject_code: 'PHY',
      subject_name: 'Physics',
      stream: 'Science',
      default_max_marks: 100,
      default_pass_marks: 33,
      grading_mode: 'MARKS',
    })
  ).json.data.subject_id as string;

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

  const oldExamRes = await api('POST', '/api/examinations', focalToken, {
    exam_code: 'MID-OCT-2026',
    exam_title: 'October Mid-Term 2026',
    exam_type: 'MIDTERM',
    academic_session: '2026-2027',
    start_date: '2026-10-01',
    end_date: '2026-10-10',
    submission_deadline: '2026-10-15',
    status: 'ACTIVE',
    classes: [yr1Id],
    subjects: [{ class_id: yr1Id, subject_id: phyId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 }],
  });
  assert.equal(oldExamRes.status, 201);
  const oldExamId = oldExamRes.json.data.exam_id as string;
  const closeOldRes = await api('PATCH', `/api/examinations/${oldExamId}/status`, focalToken, {
    status: 'CLOSED',
  });
  assert.equal(closeOldRes.status, 200);

  const examId = (
    await api('POST', '/api/examinations', focalToken, {
      exam_code: 'SENDUP-DEC-2026',
      exam_title: 'December Send-Up 2026',
      exam_type: 'SENDUP',
      academic_session: '2026-2027',
      start_date: '2026-12-01',
      end_date: '2026-12-12',
      submission_deadline: '2026-12-20',
      status: 'ACTIVE',
      classes: [yr1Id, yr2Id],
      subjects: [
        { class_id: yr1Id, subject_id: phyId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
        { class_id: yr1Id, subject_id: engId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
        { class_id: yr2Id, subject_id: phyId, grading_mode: 'MARKS', max_marks: 100, pass_marks: 33 },
      ],
    })
  ).json.data.exam_id as string;

  // 4. Create Teachers (A1, A2 in College A; B1 in College B) & change initial passwords
  const tA1Res = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.a1',
    password: 'TempPassword!1',
    full_name: 'Teacher A1 Physics',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  const tA1Id = tA1Res.json.data.teacher_id as string;
  const tA1UserId = tA1Res.json.data.user_id as string;

  const tA2Res = await api('POST', '/api/users', ctrlAToken, {
    username: 'tch.a2',
    password: 'TempPassword!2',
    full_name: 'Teacher A2 English',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  const tA2Id = tA2Res.json.data.teacher_id as string;

  const tB1Res = await api('POST', '/api/users', ctrlBToken, {
    username: 'tch.b1',
    password: 'TempPassword!3',
    full_name: 'Teacher B1 English',
    role: 'TEACHER',
    designation: 'Lecturer',
  });
  const tB1Id = tB1Res.json.data.teacher_id as string;

  const activateTeacher = async (username: string, tempPass: string, newPass: string) => {
    const pre = (await api('POST', '/api/auth/login', null, { username, password: tempPass })).json.data.token as string;
    const chg = await api('POST', '/api/auth/change-password', pre, {
      currentPassword: tempPass,
      newPassword: newPass,
    });
    assert.equal(chg.status, 200);
    return (await api('POST', '/api/auth/login', null, { username, password: newPass })).json.data.token as string;
  };

  const tA1Token = await activateTeacher('tch.a1', 'TempPassword!1', 'TeacherPass!1');
  const tA2Token = await activateTeacher('tch.a2', 'TempPassword!2', 'TeacherPass!2');
  const tB1Token = await activateTeacher('tch.b1', 'TempPassword!3', 'TeacherPass!3');

  // Assignments
  const asgA1Y1 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: tA1Id,
      class_id: yr1Id,
      subject_id: phyId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  const asgA1Y2 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: tA1Id,
      class_id: yr2Id,
      subject_id: phyId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  const asgA2Y1 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: tA2Id,
      class_id: yr1Id,
      subject_id: engId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  const asgB1Y1 = (
    await api('POST', '/api/controller/assignments', ctrlBToken, {
      teacher_id: tB1Id,
      class_id: yr1Id,
      subject_id: engId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  // 5. Students: College A has 4 unique Year 1 students (enrolled in PHY + ENG) + 2 unique Year 2 students = 6 unique
  const colAY1Ids: string[] = [];
  for (let i = 1; i <= 4; i++) {
    const res = await api('POST', '/api/controller/students', ctrlAToken, {
      roll_no: `A-10${i}`,
      student_name: `Ali Raza ${i}`,
      class_id: yr1Id,
      enrolled_subject_ids: [phyId, engId],
    });
    colAY1Ids.push(res.json.data.student_id as string);
  }
  const colAY2Ids: string[] = [];
  for (let i = 1; i <= 2; i++) {
    const res = await api('POST', '/api/controller/students', ctrlAToken, {
      roll_no: `A-20${i}`,
      student_name: `Bilal Ahmed ${i}`,
      class_id: yr2Id,
      enrolled_subject_ids: [phyId],
    });
    colAY2Ids.push(res.json.data.student_id as string);
  }

  // College B has 2 unique Year 1 students
  const colBY1Ids: string[] = [];
  for (let i = 1; i <= 2; i++) {
    const res = await api('POST', '/api/controller/students', ctrlBToken, {
      roll_no: `B-10${i}`,
      student_name: `Sara Khan ${i}`,
      class_id: yr1Id,
      enrolled_subject_ids: [engId],
    });
    colBY1Ids.push(res.json.data.student_id as string);
  }

  // 6. Teacher submissions & drafts
  // T-A1 Year 1 Physics: 2 PASS, 1 FAIL, 1 ABSENT (appeared=3, passed=2 -> 66.67%)
  const subA1Y1 = await api('POST', '/api/teacher/sheet/submit', tA1Token, {
    exam_id: examId,
    assignment_id: asgA1Y1,
    entries: [
      { student_id: colAY1Ids[0], marks_obtained: 82 },
      { student_id: colAY1Ids[1], marks_obtained: 58 },
      { student_id: colAY1Ids[2], marks_obtained: 22 },
      { student_id: colAY1Ids[3], is_absent: true },
    ],
  });
  assert.equal(subA1Y1.status, 201);
  await api('POST', `/api/controller/submissions/${subA1Y1.json.data.submission_id}/review`, ctrlAToken, {
    decision: 'APPROVED',
    remarks: 'Verified Y1 Physics',
  });

  // T-A1 Year 2 Physics: 2 PASS (100%)
  const subA1Y2 = await api('POST', '/api/teacher/sheet/submit', tA1Token, {
    exam_id: examId,
    assignment_id: asgA1Y2,
    entries: [
      { student_id: colAY2Ids[0], marks_obtained: 74 },
      { student_id: colAY2Ids[1], marks_obtained: 66 },
    ],
  });
  assert.equal(subA1Y2.status, 201);
  await api('POST', `/api/controller/submissions/${subA1Y2.json.data.submission_id}/review`, ctrlAToken, {
    decision: 'APPROVED',
    remarks: 'Verified Y2 Physics',
  });

  // T-A2 Year 1 English stays in DRAFT (shows up in Controller pending_items)
  await api('POST', '/api/teacher/sheet/draft', tA2Token, {
    exam_id: examId,
    assignment_id: asgA2Y1,
    entries: [{ student_id: colAY1Ids[0], marks_obtained: 70 }],
  });

  // T-B1 Year 1 English: 1 PASS, 1 FAIL (50%), Approved & College B submits to District
  const subB1Y1 = await api('POST', '/api/teacher/sheet/submit', tB1Token, {
    exam_id: examId,
    assignment_id: asgB1Y1,
    entries: [
      { student_id: colBY1Ids[0], marks_obtained: 64 },
      { student_id: colBY1Ids[1], marks_obtained: 18 },
    ],
  });
  await api('POST', `/api/controller/submissions/${subB1Y1.json.data.submission_id}/review`, ctrlBToken, {
    decision: 'APPROVED',
    remarks: 'Verified B1 English',
  });
  const colBSub = await api('POST', '/api/controller/consolidation/submit', ctrlBToken, {
    exam_id: examId,
    report_date: '2026-12-20',
  });
  assert.equal(colBSub.status, 201);

  // 7. Create District Form (Colleges A & B; College A submits, College B stays pending) & College A Form (A1 & A2)
  const distFormRes = await api('POST', '/api/forms', focalToken, {
    title: 'Infrastructure Readiness Survey',
    description: 'Annual lab verification',
    instructions: 'Complete all fields',
    scope_level: 'DISTRICT',
    is_mandatory: true,
    allow_multiple_submissions: false,
    allow_edit_before_deadline: true,
    is_multipage: false,
    deadline_at: '2026-12-30',
    publish_now: true,
    sections: [{ section_id: 'S1', title: 'Main', description: '', page_number: 1, sort_order: 0 }],
    fields: [
      {
        field_key: 'labs_ready',
        label: 'Physics Lab Ready',
        field_type: 'YES_NO',
        is_required: true,
        section_id: 'S1',
        sort_order: 0,
      },
    ],
    assignments: [{ target_type: 'ALL_COLLEGES' }],
  });
  assert.equal(distFormRes.status, 201);
  const distFormId = distFormRes.json.data.form_id as string;

  await api('POST', `/api/forms/${distFormId}/submit`, ctrlAToken, {
    answers: { labs_ready: true },
  });

  const colFormRes = await api('POST', '/api/forms', ctrlAToken, {
    title: 'Invigilation Duty Availability',
    description: 'College A teachers',
    instructions: '',
    scope_level: 'COLLEGE',
    is_mandatory: true,
    allow_multiple_submissions: false,
    allow_edit_before_deadline: true,
    is_multipage: false,
    deadline_at: '2026-12-28',
    publish_now: true,
    sections: [{ section_id: 'S1', title: 'Main', description: '', page_number: 1, sort_order: 0 }],
    fields: [
      {
        field_key: 'available',
        label: 'Available for Evening Shift',
        field_type: 'YES_NO',
        is_required: true,
        section_id: 'S1',
        sort_order: 0,
      },
    ],
    assignments: [{ target_type: 'ALL_COLLEGE_TEACHERS' }],
  });
  assert.equal(colFormRes.status, 201);
  const colFormId = colFormRes.json.data.form_id as string;

  await api('POST', `/api/forms/${colFormId}/submit`, tA1Token, {
    answers: { available: true },
  });

  // 8. Verify TEACHER A1 Report & Strict RBAC
  const tReport = await api('GET', `/api/reports/overview?exam_id=${examId}`, tA1Token);
  assert.equal(tReport.status, 200);
  assert.equal(tReport.json.data.scope, 'TEACHER');
  assert.equal(tReport.json.data.subject_performance.length, 2); // Y1 Phy + Y2 Phy only
  assert.ok(tReport.json.data.subject_performance.every((s: any) => s.teacher_id === tA1Id));
  assert.equal(tReport.json.data.student_results.length, 6); // 4 Y1 + 2 Y2 marks rows
  assert.equal(tReport.json.data.kpis.total_appeared, 5); // 3 Y1 + 2 Y2
  assert.equal(tReport.json.data.kpis.total_passed, 4); // 2 Y1 + 2 Y2
  assert.equal(tReport.json.data.kpis.total_absent, 1);
  assert.equal(tReport.json.data.teacher_progress.length, 2);

  // Teacher RBAC blocks
  const tForbiddenTeacher = await api('GET', `/api/reports/overview?teacher_id=${tA2Id}`, tA1Token);
  assert.equal(tForbiddenTeacher.status, 403);
  const tForbiddenCollege = await api('GET', `/api/reports/overview?college_id=${colBId}`, tA1Token);
  assert.equal(tForbiddenCollege.status, 403);

  // 9. Verify CONTROLLER A Report & Strict RBAC
  const cReport = await api('GET', `/api/reports/overview?exam_id=${examId}`, ctrlAToken);
  assert.equal(cReport.status, 200);
  assert.equal(cReport.json.data.scope, 'COLLEGE');
  assert.equal(cReport.json.data.kpis.unique_students, 6); // 4 Y1 + 2 Y2 unique students (NOT summed across subjects)
  assert.equal(cReport.json.data.first_year_subjects.length, 2); // Y1 Phy (APPROVED) + Y1 Eng (DRAFT)
  assert.equal(cReport.json.data.second_year_subjects.length, 1); // Y2 Phy
  assert.equal(cReport.json.data.teacher_progress.length, 3);
  assert.ok(cReport.json.data.form_reports.length >= 2); // Own college form + assigned district form
  assert.ok(
    cReport.json.data.pending_items.some(
      (p: any) => p.item_type === 'RESULT_SHEET' && p.status === 'DRAFT' && p.assigned_to === 'Teacher A2 English'
    )
  );
  assert.ok(
    cReport.json.data.pending_items.some(
      (p: any) => p.item_type === 'DYNAMIC_FORM' && p.reference_id === colFormId && p.assigned_to === 'Teacher A2 English'
    )
  );

  // Controller RBAC blocks
  const cForbiddenCol = await api('GET', `/api/reports/overview?college_id=${colBId}`, ctrlAToken);
  assert.equal(cForbiddenCol.status, 403);
  const cForbiddenTeacher = await api('GET', `/api/reports/overview?teacher_id=${tB1Id}`, ctrlAToken);
  assert.equal(cForbiddenTeacher.status, 403);

  // 10. Verify DISTRICT FOCAL PERSON Report, Rankings, Comparison, Exam History, Forms & 8 Filters
  const dReport = await api('GET', `/api/reports/overview?exam_id=${examId}`, focalToken);
  assert.equal(dReport.status, 200);
  assert.equal(dReport.json.data.scope, 'DISTRICT');
  assert.equal(dReport.json.data.college_performance.length, 2);
  // College A has higher pass % (4/5 + 1/1 draft = 5/6 = 83.33%) vs College B (1/2 = 50%)
  assert.equal(dReport.json.data.college_performance[0].college_id, colAId);
  assert.equal(dReport.json.data.college_performance[0].rank, 1);
  assert.equal(dReport.json.data.college_performance[1].college_id, colBId);
  assert.equal(dReport.json.data.college_performance[1].district_status, 'DISTRICT_SUBMITTED');

  // Exam history retains BOTH exams (historical closed + active)
  assert.equal(dReport.json.data.exam_history.length, 2);
  assert.ok(dReport.json.data.exam_history.some((e: any) => e.exam_id === oldExamId && e.status === 'CLOSED'));

  // Year Comparison check
  assert.equal(dReport.json.data.year_comparison.first_year.unique_students, 6); // 4 in Col A + 2 in Col B
  assert.equal(dReport.json.data.year_comparison.second_year.unique_students, 2);

  // District form stats check (2 active colleges assigned; 1 submitted (Col A), 1 pending (Col B))
  const distFormStat = dReport.json.data.form_reports.find((f: any) => f.form_id === distFormId);
  assert.ok(distFormStat);
  assert.equal(distFormStat.total_assigned, 2);
  assert.equal(distFormStat.total_submitted, 1);
  assert.equal(distFormStat.total_pending, 1);
  assert.equal(distFormStat.completion_percentage, 50);

  // Filter: Tehsil = Bhalwal -> only College B returned
  const tehsilFiltered = await api('GET', `/api/reports/overview?exam_id=${examId}&tehsil=Bhalwal`, focalToken);
  assert.equal(tehsilFiltered.status, 200);
  assert.equal(tehsilFiltered.json.data.college_performance.length, 1);
  assert.equal(tehsilFiltered.json.data.college_performance[0].college_id, colBId);

  // Filter: Class = Year 2 & Subject = Physics
  const classSubFiltered = await api(
    'GET',
    `/api/reports/overview?exam_id=${examId}&class_id=${yr2Id}&subject_id=${phyId}`,
    focalToken
  );
  assert.equal(classSubFiltered.status, 200);
  assert.equal(classSubFiltered.json.data.subject_performance.length, 1);
  assert.equal(classSubFiltered.json.data.kpis.pass_percentage, 100);

  // Filter: Status = CONTROLLER_APPROVED
  const statusFiltered = await api(
    'GET',
    `/api/reports/overview?exam_id=${examId}&status=CONTROLLER_APPROVED`,
    focalToken
  );
  assert.equal(statusFiltered.status, 200);
  assert.equal(statusFiltered.json.data.subject_performance.length, 3); // A1 Y1, A1 Y2, B1 Y1

  // Filter: Date Range (future dates -> empty submissions)
  const dateFiltered = await api(
    'GET',
    `/api/reports/overview?exam_id=${examId}&date_from=2099-01-01&date_to=2099-12-31`,
    focalToken
  );
  assert.equal(dateFiltered.status, 200);
  assert.equal(dateFiltered.json.data.subject_performance.length, 0);
  assert.equal(dateFiltered.json.data.student_results.length, 0);

  // Verify teacher user_id exists check passes cleanly
  assert.ok(tA1UserId);
});
