import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage6_'));
const tempDbPath = path.join(tempDir, 'stage6_test.sqlite');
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

test('Stage 6: Complete Result Consolidation, Unique Students, PDF/District Submission, Return/Resubmit & Acceptance Locking', async () => {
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
    full_name: 'District Focal Person Sargodha',
    role: 'DISTRICT_FOCAL_PERSON',
  });
  const focalToken = (
    await api('POST', '/api/auth/login', null, { username: 'focal.sgd', password: 'FocalPassword!1' })
  ).json.data.token as string;

  const colAId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-101',
      college_name: 'Govt. Graduate College Sargodha',
      tehsil: 'Sargodha',
      gender_type: 'BOYS',
    })
  ).json.data.college_id as string;

  const colBId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-102',
      college_name: 'Govt. College Bhalwal',
      tehsil: 'Bhalwal',
      gender_type: 'GIRLS',
    })
  ).json.data.college_id as string;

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

  // 2. Classes & Subjects
  const yr1Id = (
    await api('POST', '/api/classes', focalToken, {
      class_code: 'HSSC1',
      class_name: 'First Year FSc',
      year_level: 1,
      program_group: 'Science',
    })
  ).json.data.class_id as string;
  const yr2Id = (
    await api('POST', '/api/classes', focalToken, {
      class_code: 'HSSC2',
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

  const examId = (
    await api('POST', '/api/examinations', focalToken, {
      exam_code: 'SENDUP-DEC-2026',
      exam_title: 'December Send-Up Examination 2026',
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

  // 3. Teachers in College A
  const t1Id = (
    await api('POST', '/api/users', ctrlAToken, {
      username: 'tch.phy',
      password: 'TempPassword!1',
      full_name: 'Prof. Tariq Mahmood',
      role: 'TEACHER',
      designation: 'Associate Professor',
    })
  ).json.data.teacher_id as string;

  const t2Id = (
    await api('POST', '/api/users', ctrlAToken, {
      username: 'tch.eng',
      password: 'TempPassword!2',
      full_name: 'Prof. Nadia Khan',
      role: 'TEACHER',
      designation: 'Lecturer',
    })
  ).json.data.teacher_id as string;

  const t1PreToken = (
    await api('POST', '/api/auth/login', null, { username: 'tch.phy', password: 'TempPassword!1' })
  ).json.data.token as string;
  await api('POST', '/api/auth/change-password', t1PreToken, {
    currentPassword: 'TempPassword!1',
    newPassword: 'TeacherPassword!1',
  });
  const t1Token = (
    await api('POST', '/api/auth/login', null, { username: 'tch.phy', password: 'TeacherPassword!1' })
  ).json.data.token as string;

  const t2PreToken = (
    await api('POST', '/api/auth/login', null, { username: 'tch.eng', password: 'TempPassword!2' })
  ).json.data.token as string;
  await api('POST', '/api/auth/change-password', t2PreToken, {
    currentPassword: 'TempPassword!2',
    newPassword: 'TeacherPassword!2',
  });
  const t2Token = (
    await api('POST', '/api/auth/login', null, { username: 'tch.eng', password: 'TeacherPassword!2' })
  ).json.data.token as string;

  // Assign T1 to Year 1 Physics + Year 2 Physics; T2 to Year 1 English
  const asgPhyY1 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: t1Id,
      class_id: yr1Id,
      subject_id: phyId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;
  const asgPhyY2 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: t1Id,
      class_id: yr2Id,
      subject_id: phyId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;
  const asgEngY1 = (
    await api('POST', '/api/controller/assignments', ctrlAToken, {
      teacher_id: t2Id,
      class_id: yr1Id,
      subject_id: engId,
      academic_session: '2026-2027',
    })
  ).json.data.assignment_id as string;

  // 4. Enroll 4 unique First Year students in BOTH Physics & English (subject enrollments = 8, unique = 4)
  //    and 2 unique Second Year students in Physics (unique = 2 -> College total = 6)
  const y1Students: string[] = [];
  for (let i = 1; i <= 4; i++) {
    const st = await api('POST', '/api/controller/students', ctrlAToken, {
      roll_no: `10${i}`,
      student_name: `First Year Student ${i}`,
      class_id: yr1Id,
      enrolled_subject_ids: [phyId, engId],
    });
    assert.equal(st.status, 201);
    y1Students.push(st.json.data.student_id as string);
  }
  const y2Students: string[] = [];
  for (let i = 1; i <= 2; i++) {
    const st = await api('POST', '/api/controller/students', ctrlAToken, {
      roll_no: `20${i}`,
      student_name: `Second Year Student ${i}`,
      class_id: yr2Id,
      enrolled_subject_ids: [phyId],
    });
    assert.equal(st.status, 201);
    y2Students.push(st.json.data.student_id as string);
  }

  // 5. Teacher 1 submits Year 1 Physics & Year 2 Physics; Teacher 2 saves Draft for Year 1 English
  const subPhyY1 = await api('POST', '/api/teacher/sheet/submit', t1Token, {
    exam_id: examId,
    assignment_id: asgPhyY1,
    entries: [
      { student_id: y1Students[0], marks_obtained: 80 },
      { student_id: y1Students[1], marks_obtained: 60 },
      { student_id: y1Students[2], marks_obtained: 20 },
      { student_id: y1Students[3], is_absent: true },
    ],
  });
  assert.equal(subPhyY1.status, 201);
  assert.equal(subPhyY1.json.data.workflow_status, 'TEACHER_SUBMITTED');
  const phyY1SubId = subPhyY1.json.data.submission_id as string;

  const subPhyY2 = await api('POST', '/api/teacher/sheet/submit', t1Token, {
    exam_id: examId,
    assignment_id: asgPhyY2,
    entries: [
      { student_id: y2Students[0], marks_obtained: 75 },
      { student_id: y2Students[1], marks_obtained: 55 },
    ],
  });
  assert.equal(subPhyY2.status, 201);
  const phyY2SubId = subPhyY2.json.data.submission_id as string;

  const draftEngY1 = await api('POST', '/api/teacher/sheet/draft', t2Token, {
    exam_id: examId,
    assignment_id: asgEngY1,
    entries: [{ student_id: y1Students[0], marks_obtained: 70 }],
  });
  assert.equal(draftEngY1.status, 200);
  assert.equal(draftEngY1.json.data.workflow_status, 'DRAFT');

  // Controller cannot consolidate Draft English nor submit incomplete consolidation
  const preConsol = await api('GET', `/api/controller/consolidation?exam_id=${examId}`, ctrlAToken);
  assert.equal(preConsol.status, 200);
  assert.equal(preConsol.json.data.first_year_subjects.length, 0);
  assert.equal(preConsol.json.data.can_submit, false);

  const blockedSubmit = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-21',
  });
  assert.equal(blockedSubmit.status, 400);

  // 6. Controller returns Year 1 Physics -> Teacher 1 fixes & resubmits -> Controller approves all 3
  const retPhyY1 = await api('POST', `/api/controller/submissions/${phyY1SubId}/review`, ctrlAToken, {
    decision: 'RETURNED',
    remarks: 'Please verify roll 103 physics marks',
  });
  assert.equal(retPhyY1.status, 200);
  assert.equal(retPhyY1.json.data.workflow_status, 'CONTROLLER_RETURNED');

  const resubPhyY1 = await api('POST', '/api/teacher/sheet/submit', t1Token, {
    exam_id: examId,
    assignment_id: asgPhyY1,
    entries: [
      { student_id: y1Students[0], marks_obtained: 80 },
      { student_id: y1Students[1], marks_obtained: 60 },
      { student_id: y1Students[2], marks_obtained: 45 }, // corrected to PASS
      { student_id: y1Students[3], is_absent: true },
    ],
  });
  assert.equal(resubPhyY1.status, 201);
  assert.equal(resubPhyY1.json.data.version_no, 2);

  await api('POST', `/api/controller/submissions/${phyY1SubId}/review`, ctrlAToken, {
    decision: 'APPROVED',
    remarks: 'Verified Year 1 Physics',
  });
  await api('POST', `/api/controller/submissions/${phyY2SubId}/review`, ctrlAToken, {
    decision: 'APPROVED',
    remarks: 'Verified Year 2 Physics',
  });

  const subEngY1 = await api('POST', '/api/teacher/sheet/submit', t2Token, {
    exam_id: examId,
    assignment_id: asgEngY1,
    entries: [
      { student_id: y1Students[0], marks_obtained: 72 },
      { student_id: y1Students[1], marks_obtained: 65 },
      { student_id: y1Students[2], marks_obtained: 50 },
      { student_id: y1Students[3], marks_obtained: 20 },
    ],
  });
  assert.equal(subEngY1.status, 201);
  const engY1SubId = subEngY1.json.data.submission_id as string;

  await api('POST', `/api/controller/submissions/${engY1SubId}/review`, ctrlAToken, {
    decision: 'APPROVED',
    remarks: 'Verified Year 1 English',
  });

  // 7. Verify Consolidated Report separates Year 1 & Year 2 AND never sums subject enrollments into unique students
  const consol = await api('GET', `/api/controller/consolidation?exam_id=${examId}`, ctrlAToken);
  assert.equal(consol.status, 200);
  const cData = consol.json.data;
  assert.equal(cData.first_year_subjects.length, 2);
  assert.equal(cData.second_year_subjects.length, 1);
  assert.equal(cData.overall.first_year_registered_students, 4);
  assert.equal(cData.overall.second_year_registered_students, 2);
  assert.equal(cData.overall.unique_registered_students, 6);
  // Year 1: Physics (4 reg, 3 app, 1 abs, 3 pass, 0 fail) + English (4 reg, 4 app, 0 abs, 3 pass, 1 fail)
  const y1Summary = cData.year_summaries.find((y: any) => y.year_level === 1);
  assert.equal(y1Summary.unique_registered_students, 4);
  assert.equal(y1Summary.total_appeared, 7);
  assert.equal(y1Summary.total_passed, 6);
  assert.equal(cData.can_submit, true);

  // 8. Controller submits v1 consolidated report to District Focal Person
  const subV1 = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-21',
    controller_note: 'First complete submission from College A',
  });
  assert.equal(subV1.status, 201);
  const subV1Id = subV1.json.data.college_submission_id as string;
  assert.match(subV1Id, /^CSUB-/);
  assert.equal(subV1.json.data.workflow_status, 'DISTRICT_SUBMITTED');
  assert.equal(subV1.json.data.version_no, 1);

  // Duplicate submit while pending review must fail
  const dupSubmit = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-21',
  });
  assert.equal(dupSubmit.status, 400);

  // Authorization checks on submission detail
  const crossColDetail = await api('GET', `/api/district/submissions/${subV1Id}`, ctrlBToken);
  assert.equal(crossColDetail.status, 403);
  const teacherDetail = await api('GET', `/api/district/submissions/${subV1Id}`, t1Token);
  assert.equal(teacherDetail.status, 403);

  // 9. District Focal Person inspects submission detail and returns v1 with remarks
  const detailV1 = await api('GET', `/api/district/submissions/${subV1Id}`, focalToken);
  assert.equal(detailV1.status, 200);
  assert.equal(detailV1.json.data.submission.workflow_status, 'DISTRICT_SUBMITTED');
  assert.equal(detailV1.json.data.report.overall.unique_registered_students, 6);
  assert.ok(detailV1.json.data.audit_trail.length >= 4);

  const missingRemarksReturn = await api('POST', `/api/district/submissions/${subV1Id}/review`, focalToken, {
    decision: 'DISTRICT_RETURNED',
    remarks: '',
  });
  assert.equal(missingRemarksReturn.status, 400);

  const returnV1 = await api('POST', `/api/district/submissions/${subV1Id}/review`, focalToken, {
    decision: 'DISTRICT_RETURNED',
    remarks: 'Verify absent candidate in Year 1 Physics',
  });
  assert.equal(returnV1.status, 200);
  assert.equal(returnV1.json.data.workflow_status, 'DISTRICT_RETURNED');

  // 10. Controller reopens Year 1 Physics -> Teacher 1 updates -> Controller approves -> Submits v2
  const reopenRes = await api('POST', `/api/controller/submissions/${phyY1SubId}/review`, ctrlAToken, {
    decision: 'REOPEN',
    remarks: 'District asked to verify absent candidate',
  });
  assert.equal(reopenRes.status, 200);

  const resubPhyV3 = await api('POST', '/api/teacher/sheet/submit', t1Token, {
    exam_id: examId,
    assignment_id: asgPhyY1,
    entries: [
      { student_id: y1Students[0], marks_obtained: 80 },
      { student_id: y1Students[1], marks_obtained: 60 },
      { student_id: y1Students[2], marks_obtained: 45 },
      { student_id: y1Students[3], marks_obtained: 40 },
    ],
  });
  assert.equal(resubPhyV3.status, 201);
  assert.equal(resubPhyV3.json.data.version_no, 3);

  await api('POST', `/api/controller/submissions/${phyY1SubId}/review`, ctrlAToken, {
    decision: 'APPROVED',
    remarks: 'Confirmed roll 104 appeared in supplementary check',
  });

  const subV2 = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-22',
    controller_note: 'Resubmitted after District review',
  });
  assert.equal(subV2.status, 201);
  const subV2Id = subV2.json.data.college_submission_id as string;
  assert.equal(subV2.json.data.version_no, 2);
  assert.notEqual(subV2Id, subV1Id);

  // 11. District Focal Person accepts v2 (DISTRICT_ACCEPTED) -> historical v1 & v2 preserved, locking enforced
  const acceptV2 = await api('POST', `/api/district/submissions/${subV2Id}/review`, focalToken, {
    decision: 'DISTRICT_ACCEPTED',
    remarks: 'Accepted and verified for District Sargodha record',
  });
  assert.equal(acceptV2.status, 200);
  assert.equal(acceptV2.json.data.workflow_status, 'DISTRICT_ACCEPTED');

  // Cannot re-review accepted submission
  const reReviewAccepted = await api('POST', `/api/district/submissions/${subV2Id}/review`, focalToken, {
    decision: 'DISTRICT_RETURNED',
    remarks: 'Should be blocked',
  });
  assert.equal(reReviewAccepted.status, 403);

  // Controller cannot submit v3 or reopen teacher sheet after DISTRICT_ACCEPTED
  const blockedResubmit = await api('POST', '/api/controller/consolidation/submit', ctrlAToken, {
    exam_id: examId,
    report_date: '2026-12-23',
  });
  assert.equal(blockedResubmit.status, 403);

  const blockedReopen = await api('POST', `/api/controller/submissions/${phyY1SubId}/review`, ctrlAToken, {
    decision: 'REOPEN',
    remarks: 'Should be blocked after district acceptance',
  });
  assert.equal(blockedReopen.status, 403);

  // District Analytics preserves both v1 (DISTRICT_RETURNED) and v2 (DISTRICT_ACCEPTED)
  const analytics = await api('GET', `/api/district/analytics?exam_id=${examId}`, focalToken);
  assert.equal(analytics.status, 200);
  const hist = analytics.json.data.submission_history as Array<any>;
  assert.equal(hist.length, 2);
  assert.ok(hist.some((h) => h.college_submission_id === subV1Id && h.workflow_status === 'DISTRICT_RETURNED'));
  assert.ok(hist.some((h) => h.college_submission_id === subV2Id && h.workflow_status === 'DISTRICT_ACCEPTED'));

  // 12. Verify complete Workflow Audit Trail and role-based scoping
  const focalAudit = await api('GET', `/api/workflow/audit-trail?college_id=${colAId}`, focalToken);
  assert.equal(focalAudit.status, 200);
  const items = focalAudit.json.data as Array<any>;
  assert.ok(items.length >= 6);
  for (const row of items) {
    assert.ok(row.user_id);
    assert.ok(row.user_role);
    assert.ok(row.date);
    assert.ok(row.time);
    assert.ok(row.action);
  }
  assert.ok(items.some((r) => r.action === 'COLLEGE_SUBMISSION_ACCEPTED' && r.college_id === colAId));

  // Teacher 1 sees only own teacher submission audit records (not College-wide or Teacher 2 events)
  const t1Audit = await api('GET', '/api/workflow/audit-trail', t1Token);
  assert.equal(t1Audit.status, 200);
  assert.ok((t1Audit.json.data as Array<any>).every((r) => r.entity_id === phyY1SubId || r.entity_id === phyY2SubId));

  // College B Controller cannot view College A's audit trail
  const colBAudit = await api('GET', `/api/workflow/audit-trail?college_id=${colAId}`, ctrlBToken);
  assert.equal(colBAudit.status, 403);
});
