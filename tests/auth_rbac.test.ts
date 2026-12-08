import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server.ts';
import { expireSessionForTests, resetDbHandleForTests } from '../server/sqliteMirror.ts';

const tempDbPath = path.join(os.tmpdir(), `hed_sargodha_rbac_test_${Date.now()}.sqlite`);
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
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${tempDbPath}${suffix}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
});

test('Full 4-Role Authentication, RBAC, College Isolation, Teacher Isolation & Session Security', async () => {
  // 1. Bootstrap status & first-run System Admin claim
  const boot1 = await api('GET', '/api/auth/bootstrap-status');
  assert.equal(boot1.status, 200);
  assert.equal(boot1.json.data.needsAdminSetup, true);

  const claim = await api('POST', '/api/auth/claim-admin', null, {
    username: 'sysadmin',
    password: 'AdminPassword!1',
    full_name: 'District System Administrator',
    email: 'sysadmin@hed.punjab.pk',
    phone: '03001112233',
  });
  assert.equal(claim.status, 201);
  assert.equal(claim.json.data.user.role, 'SYSTEM_ADMIN');
  let adminToken = claim.json.data.token as string;

  // Duplicate admin claim must fail
  const dupClaim = await api('POST', '/api/auth/claim-admin', null, {
    username: 'rogueadmin',
    password: 'Password!123',
    full_name: 'Rogue',
  });
  assert.equal(dupClaim.status, 403);

  // Logout & verify token revocation
  const adminLogout = await api('POST', '/api/auth/logout', adminToken);
  assert.equal(adminLogout.status, 200);
  const revokedMe = await api('GET', '/api/auth/me', adminToken);
  assert.equal(revokedMe.status, 401);

  // Re-login as SYSTEM_ADMIN
  const adminLogin = await api('POST', '/api/auth/login', null, {
    username: 'sysadmin',
    password: 'AdminPassword!1',
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.json.data.token;

  // 2. Register 2 Colleges (College A & College B)
  const colA = await api('POST', '/api/colleges', adminToken, {
    college_code: 'SGD-A',
    college_name: 'Govt. Graduate College Sargodha',
    tehsil: 'Sargodha',
    gender_type: 'BOYS',
  });
  assert.equal(colA.status, 201);
  const collegeAId = colA.json.data.college_id as string;

  const colB = await api('POST', '/api/colleges', adminToken, {
    college_code: 'SGD-B',
    college_name: 'Govt. Associate College Bhalwal',
    tehsil: 'Bhalwal',
    gender_type: 'GIRLS',
  });
  assert.equal(colB.status, 201);
  const collegeBId = colB.json.data.college_id as string;

  // 3. Create DISTRICT_FOCAL_PERSON and two COLLEGE_CONTROLLER accounts
  const createDistrict = await api('POST', '/api/users', adminToken, {
    username: 'focal.sgd',
    password: 'FocalPassword!1',
    full_name: 'District Focal Person',
    email: 'focal@hed.pk',
    phone: '03002223344',
    role: 'DISTRICT_FOCAL_PERSON',
  });
  assert.equal(createDistrict.status, 201);

  const createCtrlA = await api('POST', '/api/users', adminToken, {
    username: 'ctrl.colA',
    password: 'CtrlAPassword!1',
    full_name: 'Controller College A',
    email: 'ctrla@hed.pk',
    phone: '03003334455',
    role: 'COLLEGE_CONTROLLER',
    college_id: collegeAId,
  });
  assert.equal(createCtrlA.status, 201);

  const createCtrlB = await api('POST', '/api/users', adminToken, {
    username: 'ctrl.colB',
    password: 'CtrlBPassword!1',
    full_name: 'Controller College B',
    email: 'ctrlb@hed.pk',
    phone: '03004445566',
    role: 'COLLEGE_CONTROLLER',
    college_id: collegeBId,
  });
  assert.equal(createCtrlB.status, 201);

  // 4. Test DISTRICT_FOCAL_PERSON permissions & restrictions
  const focalLogin = await api('POST', '/api/auth/login', null, {
    username: 'focal.sgd',
    password: 'FocalPassword!1',
  });
  assert.equal(focalLogin.status, 200);
  const focalToken = focalLogin.json.data.token as string;
  assert.equal(focalLogin.json.data.user.role, 'DISTRICT_FOCAL_PERSON');

  const focalColleges = await api('GET', '/api/colleges', focalToken);
  assert.equal(focalColleges.status, 200);
  assert.equal(focalColleges.json.data.length, 2);

  // Focal cannot access SYSTEM_ADMIN-only GAS setup or create SYSTEM_ADMIN
  const focalGas = await api('GET', '/api/system/gas-status', focalToken);
  assert.equal(focalGas.status, 403);
  const focalEscalate = await api('POST', '/api/users', focalToken, {
    username: 'badadmin',
    password: 'Password!123',
    full_name: 'Bad Admin',
    role: 'SYSTEM_ADMIN',
  });
  assert.equal(focalEscalate.status, 403);

  // 5. Test COLLEGE_CONTROLLER isolation (College A vs College B)
  const ctrlALogin = await api('POST', '/api/auth/login', null, {
    username: 'ctrl.colA',
    password: 'CtrlAPassword!1',
  });
  assert.equal(ctrlALogin.status, 200);
  const ctrlAToken = ctrlALogin.json.data.token as string;

  // Controller A can read College A private summary
  const ctrlAOwnSummary = await api('GET', `/api/colleges/${collegeAId}/private-summary`, ctrlAToken);
  assert.equal(ctrlAOwnSummary.status, 200);

  // Controller A CANNOT read College B private summary
  const ctrlACrossCollege = await api('GET', `/api/colleges/${collegeBId}/private-summary`, ctrlAToken);
  assert.equal(ctrlACrossCollege.status, 403);

  // Controller A creates Teacher 1 & Teacher 2 in College A
  const createT1 = await api('POST', '/api/users', ctrlAToken, {
    username: 'teacher.one',
    password: 'TempPassword!1',
    full_name: 'Teacher One',
    email: 't1@hed.pk',
    phone: '03005556677',
    role: 'TEACHER',
    college_id: collegeAId,
  });
  assert.equal(createT1.status, 201);
  assert.equal(createT1.json.data.must_change_password, true);
  const teacher1UserId = createT1.json.data.user_id as string;
  const teacher1Id = createT1.json.data.teacher_id as string;

  const createT2 = await api('POST', '/api/users', ctrlAToken, {
    username: 'teacher.two',
    password: 'TempPassword!2',
    full_name: 'Teacher Two',
    email: 't2@hed.pk',
    phone: '03006667788',
    role: 'TEACHER',
    college_id: collegeAId,
  });
  assert.equal(createT2.status, 201);
  const teacher2Id = createT2.json.data.teacher_id as string;

  // Controller A CANNOT create a teacher in College B or escalate to Controller
  const ctrlACrossCreate = await api('POST', '/api/users', ctrlAToken, {
    username: 'teacher.colb',
    password: 'TempPassword!3',
    full_name: 'Cross College Teacher',
    role: 'TEACHER',
    college_id: collegeBId,
  });
  assert.equal(ctrlACrossCreate.status, 403);

  const ctrlAEscalate = await api('POST', '/api/users', ctrlAToken, {
    username: 'rogue.ctrl',
    password: 'TempPassword!3',
    full_name: 'Rogue Controller',
    role: 'COLLEGE_CONTROLLER',
    college_id: collegeAId,
  });
  assert.equal(ctrlAEscalate.status, 403);

  // Controller B creates Teacher 3 in College B; Controller A cannot reset Teacher 3's password
  const ctrlBLogin = await api('POST', '/api/auth/login', null, {
    username: 'ctrl.colB',
    password: 'CtrlBPassword!1',
  });
  const ctrlBToken = ctrlBLogin.json.data.token as string;
  const createT3 = await api('POST', '/api/users', ctrlBToken, {
    username: 'teacher.three',
    password: 'TempPassword!3',
    full_name: 'Teacher Three',
    role: 'TEACHER',
    college_id: collegeBId,
  });
  assert.equal(createT3.status, 201);
  const teacher3UserId = createT3.json.data.user_id as string;

  const ctrlAResetT3 = await api('POST', `/api/users/${teacher3UserId}/reset-password`, ctrlAToken, {
    newPassword: 'HackedPassword!1',
  });
  assert.equal(ctrlAResetT3.status, 403);

  // 6. TEACHER First-Login Mandatory Password Change + Cross-Teacher / Cross-College Isolation
  const t1Login = await api('POST', '/api/auth/login', null, {
    username: 'teacher.one',
    password: 'TempPassword!1',
  });
  assert.equal(t1Login.status, 200);
  assert.equal(t1Login.json.data.user.must_change_password, true);
  const t1Token = t1Login.json.data.token as string;

  // Protected APIs MUST block until password changed
  const t1BlockedDash = await api('GET', '/api/dashboard/summary', t1Token);
  assert.equal(t1BlockedDash.status, 403);
  assert.equal(t1BlockedDash.json.code, 'PASSWORD_CHANGE_REQUIRED');

  const t1ChangePwd = await api('POST', '/api/auth/change-password', t1Token, {
    currentPassword: 'TempPassword!1',
    newPassword: 'NewPersonalPass!1',
  });
  assert.equal(t1ChangePwd.status, 200);
  assert.equal(t1ChangePwd.json.data.user.must_change_password, false);

  // Now Teacher 1 can access dashboard and OWN teacher records
  const t1Dash = await api('GET', '/api/dashboard/summary', t1Token);
  assert.equal(t1Dash.status, 200);
  const t1OwnRecords = await api('GET', `/api/teacher/records/${teacher1Id}`, t1Token);
  assert.equal(t1OwnRecords.status, 200);

  // Teacher 1 CANNOT access Teacher 2's records by changing URL param
  const t1TamperTeacher = await api('GET', `/api/teacher/records/${teacher2Id}`, t1Token);
  assert.equal(t1TamperTeacher.status, 403);

  // Teacher 1 CANNOT access College B or /api/users
  const t1CrossCollege = await api('GET', `/api/colleges/${collegeBId}/private-summary`, t1Token);
  assert.equal(t1CrossCollege.status, 403);
  const t1Users = await api('GET', '/api/users', t1Token);
  assert.equal(t1Users.status, 403);

  // 7. Admin Password Reset revokes Teacher 1's active session & enforces password change
  const resetT1 = await api('POST', `/api/users/${teacher1UserId}/reset-password`, ctrlAToken, {
    newPassword: 'ResetByCtrl!99',
  });
  assert.equal(resetT1.status, 200);
  const t1OldTokenCheck = await api('GET', '/api/auth/me', t1Token);
  assert.equal(t1OldTokenCheck.status, 401);

  const t1Relogin = await api('POST', '/api/auth/login', null, {
    username: 'teacher.one',
    password: 'ResetByCtrl!99',
  });
  assert.equal(t1Relogin.status, 200);
  assert.equal(t1Relogin.json.data.user.must_change_password, true);
  const t1ResetToken = t1Relogin.json.data.token as string;
  await api('POST', '/api/auth/change-password', t1ResetToken, {
    currentPassword: 'ResetByCtrl!99',
    newPassword: 'TeacherFinal!88',
  });

  // 8. Login attempt lockout & admin unlock
  for (let i = 0; i < 5; i++) {
    const bad = await api('POST', '/api/auth/login', null, {
      username: 'teacher.one',
      password: 'WrongPassword!',
    });
    assert.equal(bad.status, i === 4 ? 423 : 401);
  }
  const lockedAttempt = await api('POST', '/api/auth/login', null, {
    username: 'teacher.one',
    password: 'TeacherFinal!88',
  });
  assert.equal(lockedAttempt.status, 423);

  const unlockT1 = await api('POST', `/api/users/${teacher1UserId}/unlock`, ctrlAToken);
  assert.equal(unlockT1.status, 200);
  const postUnlockLogin = await api('POST', '/api/auth/login', null, {
    username: 'teacher.one',
    password: 'TeacherFinal!88',
  });
  assert.equal(postUnlockLogin.status, 200);
  const activeT1Token = postUnlockLogin.json.data.token as string;

  // 9. Account deactivation revokes active sessions and blocks login; reactivation restores login
  const deactivateT1 = await api('PATCH', `/api/users/${teacher1UserId}/status`, ctrlAToken, {
    is_active: false,
  });
  assert.equal(deactivateT1.status, 200);

  const deactivatedSessionCheck = await api('GET', '/api/auth/me', activeT1Token);
  assert.equal(deactivatedSessionCheck.status, 401);

  const deactivatedLogin = await api('POST', '/api/auth/login', null, {
    username: 'teacher.one',
    password: 'TeacherFinal!88',
  });
  assert.equal(deactivatedLogin.status, 403);

  const reactivateT1 = await api('PATCH', `/api/users/${teacher1UserId}/status`, ctrlAToken, {
    is_active: true,
  });
  assert.equal(reactivateT1.status, 200);

  const reactivatedLogin = await api('POST', '/api/auth/login', null, {
    username: 'teacher.one',
    password: 'TeacherFinal!88',
  });
  assert.equal(reactivatedLogin.status, 200);
  const freshT1Token = reactivatedLogin.json.data.token as string;

  // 10. Session expiration (idle timeout & absolute expiry)
  expireSessionForTests(freshT1Token, 'IDLE');
  const expiredIdleCheck = await api('GET', '/api/auth/me', freshT1Token);
  assert.equal(expiredIdleCheck.status, 401);

  expireSessionForTests(focalToken, 'ABSOLUTE');
  const expiredAbsCheck = await api('GET', '/api/auth/me', focalToken);
  assert.equal(expiredAbsCheck.status, 401);

  // Logout remaining test tokens cleanly
  await api('POST', '/api/auth/logout', ctrlAToken);
  await api('POST', '/api/auth/logout', ctrlBToken);
  await api('POST', '/api/auth/logout', adminToken);
});
