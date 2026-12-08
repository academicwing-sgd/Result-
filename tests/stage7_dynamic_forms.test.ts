import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hed_sargodha_stage7_'));
const tempDbPath = path.join(tempDir, 'stage7_test.sqlite');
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

test('Stage 7: Dynamic Form Builder, Conditional Logic, Versioning, File Uploads, Multi-Submission & Strict RBAC/College Isolation', async () => {
  // 1. Setup System Admin, District Focal Person, 2 Colleges, 2 Controllers, 3 Teachers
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
      college_code: 'SGD-201',
      college_name: 'Govt. Graduate College Sargodha',
      tehsil: 'Sargodha',
      gender_type: 'BOYS',
    })
  ).json.data.college_id as string;

  const colBId = (
    await api('POST', '/api/colleges', adminToken, {
      college_code: 'SGD-202',
      college_name: 'Govt. College Shahpur',
      tehsil: 'Shahpur',
      gender_type: 'GIRLS',
    })
  ).json.data.college_id as string;

  await api('POST', '/api/users', adminToken, {
    username: 'ctrl.colA',
    password: 'CtrlPassword!1',
    full_name: 'Controller College A',
    role: 'COLLEGE_CONTROLLER',
    college_id: colAId,
  });
  const ctrlAToken = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.colA', password: 'CtrlPassword!1' })
  ).json.data.token as string;

  await api('POST', '/api/users', adminToken, {
    username: 'ctrl.colB',
    password: 'CtrlPassword!1',
    full_name: 'Controller College B',
    role: 'COLLEGE_CONTROLLER',
    college_id: colBId,
  });
  const ctrlBToken = (
    await api('POST', '/api/auth/login', null, { username: 'ctrl.colB', password: 'CtrlPassword!1' })
  ).json.data.token as string;

  const teacher1Res = await api('POST', '/api/users', ctrlAToken, {
    username: 'teacher.a1',
    password: 'TeacherPassword!1',
    full_name: 'Teacher A1',
    role: 'TEACHER',
  });
  assert.equal(teacher1Res.status, 201);
  const teacher1UserId = teacher1Res.json.data.user_id as string;
  const teacher1Token = (
    await api('POST', '/api/auth/login', null, { username: 'teacher.a1', password: 'TeacherPassword!1' })
  ).json.data.token as string;
  const chg1 = await api('POST', '/api/auth/change-password', teacher1Token, {
    currentPassword: 'TeacherPassword!1',
    newPassword: 'TeacherPassword!2',
  });
  assert.equal(chg1.status, 200);

  const teacher2Res = await api('POST', '/api/users', ctrlAToken, {
    username: 'teacher.a2',
    password: 'TeacherPassword!1',
    full_name: 'Teacher A2',
    role: 'TEACHER',
  });
  assert.equal(teacher2Res.status, 201);
  const teacher2Token = (
    await api('POST', '/api/auth/login', null, { username: 'teacher.a2', password: 'TeacherPassword!1' })
  ).json.data.token as string;
  const chg2 = await api('POST', '/api/auth/change-password', teacher2Token, {
    currentPassword: 'TeacherPassword!1',
    newPassword: 'TeacherPassword!2',
  });
  assert.equal(chg2.status, 200);

  const teacherBRes = await api('POST', '/api/users', ctrlBToken, {
    username: 'teacher.b1',
    password: 'TeacherPassword!1',
    full_name: 'Teacher B1',
    role: 'TEACHER',
  });
  assert.equal(teacherBRes.status, 201);
  const teacherBUserId = teacherBRes.json.data.user_id as string;

  // 2. District Focal Person creates a DISTRICT form assigned ONLY to College A
  const futureDeadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const createDistrictForm = await api('POST', '/api/forms', focalToken, {
    title: 'District Infrastructure & Lab Verification',
    description: 'Annual verification survey for selected colleges',
    instructions: 'Attach signed lab inspection PDF.',
    scope_level: 'DISTRICT',
    is_mandatory: true,
    allow_multiple_submissions: false,
    allow_edit_before_deadline: false,
    is_multipage: true,
    deadline_at: futureDeadline,
    publish_now: true,
    sections: [
      { section_id: 'sec_basic', title: 'Basic Details', order: 0, is_repeatable: false },
      { section_id: 'sec_labs', title: 'Lab Inventory', order: 1, is_repeatable: true, max_repeats: 5 },
    ],
    fields: [
      {
        field_id: 'f_col',
        section_id: 'sec_basic',
        field_order: 0,
        field_key: 'college_ref',
        label: 'Confirm College',
        field_type: 'COLLEGE_SELECT',
        is_required: true,
        options: [],
        validation: {},
        conditional: {},
      },
      {
        field_id: 'f_email',
        section_id: 'sec_basic',
        field_order: 1,
        field_key: 'focal_email',
        label: 'Official Email',
        field_type: 'EMAIL',
        is_required: true,
        options: [],
        validation: {},
        conditional: {},
      },
      {
        field_id: 'f_mobile',
        section_id: 'sec_basic',
        field_order: 2,
        field_key: 'focal_mobile',
        label: 'Focal Mobile',
        field_type: 'MOBILE',
        is_required: true,
        options: [],
        validation: {},
        conditional: {},
      },
      {
        field_id: 'f_has_issue',
        section_id: 'sec_basic',
        field_order: 3,
        field_key: 'has_issues',
        label: 'Any Pending Lab Issues?',
        field_type: 'YES_NO',
        is_required: true,
        options: [],
        validation: {},
        conditional: {},
      },
      {
        field_id: 'f_issue_detail',
        section_id: 'sec_basic',
        field_order: 4,
        field_key: 'issue_detail',
        label: 'Describe Pending Issues',
        field_type: 'LONG_TEXT',
        is_required: false,
        options: [],
        validation: { min_length: 5 },
        conditional: {
          visibility_match: 'ALL',
          visibility_rules: [{ source_field_key: 'has_issues', operator: 'equals', value: 'Yes' }],
          required_match: 'ALL',
          required_rules: [{ source_field_key: 'has_issues', operator: 'equals', value: 'Yes' }],
        },
      },
      {
        field_id: 'f_attachment',
        section_id: 'sec_basic',
        field_order: 5,
        field_key: 'signed_pdf',
        label: 'Signed Verification PDF',
        field_type: 'FILE_UPLOAD',
        is_required: true,
        options: [],
        validation: { max_file_mb: 2 },
        conditional: {},
      },
      {
        field_id: 'f_lab_name',
        section_id: 'sec_labs',
        field_order: 6,
        field_key: 'lab_name',
        label: 'Lab Name',
        field_type: 'SHORT_TEXT',
        is_required: true,
        options: [],
        validation: {},
        conditional: {},
      },
      {
        field_id: 'f_lab_pcs',
        section_id: 'sec_labs',
        field_order: 7,
        field_key: 'working_pcs',
        label: 'Working Computers',
        field_type: 'NUMBER',
        is_required: true,
        options: [],
        validation: { min_value: 0, max_value: 500 },
        conditional: {},
      },
    ],
    assignments: [{ target_type: 'COLLEGES', target_college_id: colAId }],
  });
  assert.equal(createDistrictForm.status, 201);
  const districtFormId = createDistrictForm.json.data.form_id as string;
  assert.equal(createDistrictForm.json.data.version, 1);
  assert.equal(createDistrictForm.json.data.status, 'PUBLISHED');

  // 3. Verify assignment scoping: College A sees it, College B gets 403
  const ctrlAList = await api('GET', '/api/forms', ctrlAToken);
  assert.equal(ctrlAList.status, 200);
  assert.ok(ctrlAList.json.data.assigned_forms.some((f: any) => f.form_id === districtFormId));

  const ctrlBList = await api('GET', '/api/forms', ctrlBToken);
  assert.equal(ctrlBList.status, 200);
  assert.ok(!ctrlBList.json.data.assigned_forms.some((f: any) => f.form_id === districtFormId));

  const ctrlBGet = await api('GET', `/api/forms/${districtFormId}`, ctrlBToken);
  assert.equal(ctrlBGet.status, 403);

  // 4. Verify Controller cannot create DISTRICT form, use COLLEGE_SELECT, or assign external teacher
  const forbiddenDistrict = await api('POST', '/api/forms', ctrlAToken, {
    title: 'Fake District Form',
    scope_level: 'DISTRICT',
    fields: [{ field_key: 'q1', label: 'Q1', field_type: 'SHORT_TEXT' }],
    assignments: [{ target_type: 'ALL_COLLEGES' }],
  });
  assert.equal(forbiddenDistrict.status, 403);

  const forbiddenCollegeSelect = await api('POST', '/api/forms', ctrlAToken, {
    title: 'College Form With College Select',
    scope_level: 'COLLEGE',
    fields: [{ field_key: 'q_col', label: 'Col', field_type: 'COLLEGE_SELECT' }],
    assignments: [{ target_type: 'ALL_COLLEGE_TEACHERS' }],
  });
  assert.equal(forbiddenCollegeSelect.status, 400);

  const forbiddenCrossTeacher = await api('POST', '/api/forms', ctrlAToken, {
    title: 'Cross College Teacher Assign',
    scope_level: 'COLLEGE',
    fields: [{ field_key: 'q1', label: 'Q1', field_type: 'SHORT_TEXT' }],
    assignments: [{ target_type: 'USERS', target_user_id: teacherBUserId }],
  });
  assert.equal(forbiddenCrossTeacher.status, 403);

  // 5. Real File Upload + Download + Cross-College Download Rejection
  const samplePdfBytes = Buffer.from('%PDF-1.4\n%Sample Sargodha Lab Inspection\n', 'utf8');
  const uploadRes = await api('POST', `/api/forms/${districtFormId}/upload`, ctrlAToken, {
    field_type: 'FILE_UPLOAD',
    file_name: 'lab_report.pdf',
    mime_type: 'application/pdf',
    data_base64: samplePdfBytes.toString('base64'),
  });
  assert.equal(uploadRes.status, 201);
  const uploadedFileId = uploadRes.json.data.file_id as string;

  // College B Controller cannot download College A's uploaded file
  const unauthDownload = await fetch(`${baseUrl}/api/forms/files/${uploadedFileId}`, {
    headers: { Authorization: `Bearer ${ctrlBToken}` },
  });
  assert.equal(unauthDownload.status, 403);

  // District Focal Person CAN download it and receives attachment bytes
  const focalDownload = await fetch(`${baseUrl}/api/forms/files/${uploadedFileId}`, {
    headers: { Authorization: `Bearer ${focalToken}` },
  });
  assert.equal(focalDownload.status, 200);
  assert.match(focalDownload.headers.get('content-disposition') || '', /lab_report\.pdf/);
  const downloadedBuf = Buffer.from(await focalDownload.arrayBuffer());
  assert.equal(downloadedBuf.toString('utf8'), samplePdfBytes.toString('utf8'));

  // 6. Test Conditional Required & Field Validation + Draft + Final Submission
  const invalidCondSubmit = await api('POST', `/api/forms/${districtFormId}/submit`, ctrlAToken, {
    answers: {
      college_ref: colAId,
      focal_email: 'ctrl.a@sargodha.edu.pk',
      focal_mobile: '03001234567',
      has_issues: 'Yes',
      // missing issue_detail which is conditionally required!
      signed_pdf: uploadRes.json.data,
    },
    repeat_sections: {
      sec_labs: [{ lab_name: 'Physics Lab', working_pcs: 25 }],
    },
  });
  assert.equal(invalidCondSubmit.status, 400);

  // Save draft first
  const draftRes = await api('POST', `/api/forms/${districtFormId}/draft`, ctrlAToken, {
    answers: {
      college_ref: colAId,
      focal_email: 'ctrl.a@sargodha.edu.pk',
      focal_mobile: '03001234567',
      has_issues: 'No',
      signed_pdf: uploadRes.json.data,
    },
    repeat_sections: {
      sec_labs: [
        { lab_name: 'Computer Lab 1', working_pcs: 40 },
        { lab_name: 'Computer Lab 2', working_pcs: 32 },
      ],
    },
  });
  assert.equal(draftRes.status, 200);
  const draftSubId = draftRes.json.data.submission.form_submission_id as string;
  assert.equal(draftRes.json.data.submission.status, 'DRAFT');

  // Submit final response using draftSubId (note: has_issues = 'No', so issue_detail is hidden & bypassed!)
  const submitRes = await api('POST', `/api/forms/${districtFormId}/submit`, ctrlAToken, {
    form_submission_id: draftSubId,
    answers: {
      college_ref: colAId,
      focal_email: 'ctrl.a@sargodha.edu.pk',
      focal_mobile: '03001234567',
      has_issues: 'No',
      signed_pdf: uploadRes.json.data,
    },
    repeat_sections: {
      sec_labs: [
        { lab_name: 'Computer Lab 1', working_pcs: 40 },
        { lab_name: 'Computer Lab 2', working_pcs: 32 },
      ],
    },
  });
  assert.equal(submitRes.status, 201);
  assert.equal(submitRes.json.data.submission.status, 'SUBMITTED');
  assert.equal(submitRes.json.data.submission.form_version, 1);

  // Duplicate submission blocked when allow_multiple_submissions is false
  const dupSubmit = await api('POST', `/api/forms/${districtFormId}/submit`, ctrlAToken, {
    answers: {
      college_ref: colAId,
      focal_email: 'ctrl.a@sargodha.edu.pk',
      focal_mobile: '03001234567',
      has_issues: 'No',
      signed_pdf: uploadRes.json.data,
    },
    repeat_sections: { sec_labs: [{ lab_name: 'Computer Lab 1', working_pcs: 40 }] },
  });
  assert.equal(dupSubmit.status, 400);

  // 7. Form Versioning: Focal Person edits published form -> bumps to v2, v1 preserved in history & submission
  const v2Res = await api('PUT', `/api/forms/${districtFormId}`, focalToken, {
    title: 'District Infrastructure & Lab Verification (Updated)',
    description: 'Updated v2 survey',
    instructions: 'Attach signed lab inspection PDF.',
    scope_level: 'DISTRICT',
    is_mandatory: true,
    allow_multiple_submissions: false,
    allow_edit_before_deadline: false,
    is_multipage: true,
    deadline_at: futureDeadline,
    sections: createDistrictForm.json.data.sections,
    fields: createDistrictForm.json.data.fields,
    assignments: [{ target_type: 'COLLEGES', target_college_id: colAId }],
  });
  assert.equal(v2Res.status, 200);
  assert.equal(v2Res.json.data.version, 2);
  assert.ok(v2Res.json.data.version_history.some((vh: any) => vh.version === 1));

  // Verify District Focal Person analytics
  const districtResp = await api('GET', `/api/forms/${districtFormId}/responses`, focalToken);
  assert.equal(districtResp.status, 200);
  assert.equal(districtResp.json.data.analytics.total_assigned, 1);
  assert.equal(districtResp.json.data.analytics.total_submitted, 1);
  assert.equal(districtResp.json.data.analytics.submission_percentage, 100);
  assert.equal(districtResp.json.data.submissions[0].form_version, 1);
  assert.equal(districtResp.json.data.submissions[0].schema_snapshot.version, 1);

  // 8. College-Level Form assigned ONLY to Teacher A1 (with allow_multiple_submissions = true)
  const colFormRes = await api('POST', '/api/forms', ctrlAToken, {
    title: 'Faculty Weekly Lecture Log',
    description: 'College A teacher activity form',
    instructions: 'Log classes taken.',
    scope_level: 'COLLEGE',
    is_mandatory: true,
    allow_multiple_submissions: true,
    allow_edit_before_deadline: true,
    is_multipage: false,
    publish_now: true,
    sections: [{ section_id: 'sec_log', title: 'Lecture Log', order: 0, is_repeatable: false }],
    fields: [
      {
        field_id: 'f_note',
        section_id: 'sec_log',
        field_order: 0,
        field_key: 'lecture_summary',
        label: 'Lecture Summary',
        field_type: 'SHORT_TEXT',
        is_required: true,
        options: [],
        validation: {},
        conditional: {},
      },
    ],
    assignments: [{ target_type: 'USERS', target_user_id: teacher1UserId }],
  });
  assert.equal(colFormRes.status, 201);
  const colFormId = colFormRes.json.data.form_id as string;

  // Teacher A2 is NOT assigned -> 403
  const t2Get = await api('GET', `/api/forms/${colFormId}`, teacher2Token);
  assert.equal(t2Get.status, 403);

  // Teacher A1 submits TWO separate entries
  const t1Sub1 = await api('POST', `/api/forms/${colFormId}/submit`, teacher1Token, {
    answers: { lecture_summary: 'Week 1: Optics & Waves' },
  });
  assert.equal(t1Sub1.status, 201);

  const t1Sub2 = await api('POST', `/api/forms/${colFormId}/submit`, teacher1Token, {
    answers: { lecture_summary: 'Week 2: Thermodynamics' },
  });
  assert.equal(t1Sub2.status, 201);
  assert.notEqual(
    t1Sub1.json.data.submission.form_submission_id,
    t1Sub2.json.data.submission.form_submission_id
  );

  // College B Controller CANNOT view College A's form responses
  const crossColResp = await api('GET', `/api/forms/${colFormId}/responses`, ctrlBToken);
  assert.equal(crossColResp.status, 403);

  // College A Controller sees both responses and 100% completion (1/1 assigned user submitted)
  const colAResp = await api('GET', `/api/forms/${colFormId}/responses`, ctrlAToken);
  assert.equal(colAResp.status, 200);
  assert.equal(colAResp.json.data.submissions.length, 2);
  assert.equal(colAResp.json.data.analytics.total_assigned, 1);
  assert.equal(colAResp.json.data.analytics.total_submitted, 1);
  assert.equal(colAResp.json.data.analytics.submission_percentage, 100);
});
