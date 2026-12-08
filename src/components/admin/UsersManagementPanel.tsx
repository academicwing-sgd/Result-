import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { KeyRound, LockOpen, Plus, Search, ShieldCheck, UserCheck, UserX, X } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  ROLE_LABELS,
  type AuthUser,
  type CollegeRecord,
  type ManagedUserRecord,
  type UserRole,
} from '../../types/domain';

interface UsersManagementPanelProps {
  currentUser: AuthUser;
}

export function UsersManagementPanel({ currentUser }: UsersManagementPanelProps) {
  const [users, setUsers] = useState<ManagedUserRecord[]>([]);
  const [colleges, setColleges] = useState<CollegeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create form fields
  const allowedCreateRoles: UserRole[] =
    currentUser.role === 'SYSTEM_ADMIN'
      ? ['DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER', 'SYSTEM_ADMIN']
      : currentUser.role === 'DISTRICT_FOCAL_PERSON'
        ? ['COLLEGE_CONTROLLER']
        : ['TEACHER'];

  const [role, setRole] = useState<UserRole>(allowedCreateRoles[0]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [collegeId, setCollegeId] = useState(currentUser.college_id || '');
  const [designation, setDesignation] = useState('Lecturer');
  const [department, setDepartment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Password Reset modal
  const [resetTarget, setResetTarget] = useState<ManagedUserRecord | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resetSubmitting, setResetSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [userList, collegeList] = await Promise.all([apiClient.listUsers(), apiClient.listColleges()]);
      setUsers(userList);
      setColleges(collegeList);
      if (!collegeId && currentUser.college_id) {
        setCollegeId(currentUser.college_id);
      } else if (!collegeId && collegeList.length > 0) {
        setCollegeId(collegeList[0].college_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load user directory.');
    } finally {
      setLoading(false);
    }
  }, [collegeId, currentUser.college_id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      const needsCollege = role === 'COLLEGE_CONTROLLER' || role === 'TEACHER';
      await apiClient.createUser({
        username: username.trim(),
        password,
        full_name: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        role,
        college_id: needsCollege ? (currentUser.role === 'COLLEGE_CONTROLLER' ? currentUser.college_id : collegeId) : null,
        must_change_password: role === 'TEACHER',
        designation,
        department,
      });
      setFeedback(`Created ${ROLE_LABELS[role]} account "${username.trim()}".`);
      setUsername('');
      setPassword('');
      setFullName('');
      setEmail('');
      setPhone('');
      setDepartment('');
      setShowCreate(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (target: ManagedUserRecord) => {
    setError(null);
    setFeedback(null);
    try {
      await apiClient.setUserStatus(target.user_id, !target.is_active);
      setFeedback(
        `${target.username} has been ${!target.is_active ? 'activated' : 'deactivated'}.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account status.');
    }
  };

  const handleUnlock = async (target: ManagedUserRecord) => {
    setError(null);
    setFeedback(null);
    try {
      await apiClient.unlockUser(target.user_id);
      setFeedback(`Login lockout cleared for ${target.username}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock user.');
    }
  };

  const handleResetPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiClient.resetUserPassword(resetTarget.user_id, resetPasswordValue);
      setFeedback(
        `Password reset for ${resetTarget.username}. Active sessions were revoked and mandatory password change is enabled.`
      );
      setResetTarget(null);
      setResetPasswordValue('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setResetSubmitting(false);
    }
  };

  const filteredUsers = users.filter((u) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      u.username.toLowerCase().includes(q) ||
      u.full_name.toLowerCase().includes(q) ||
      (u.college_name || '').toLowerCase().includes(q) ||
      ROLE_LABELS[u.role].toLowerCase().includes(q)
    );
  });

  const needsCollege = role === 'COLLEGE_CONTROLLER' || role === 'TEACHER';

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {currentUser.role === 'COLLEGE_CONTROLLER'
                ? 'College Teacher Accounts'
                : currentUser.role === 'DISTRICT_FOCAL_PERSON'
                  ? 'College Controller Accounts'
                  : 'User Accounts & Role Management'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Create individual accounts, reset passwords, manage activation status, and unlock restricted logins.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-lg bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b] whitespace-nowrap self-start"
          >
            <Plus className="h-4 w-4" />
            {showCreate ? 'Close Form' : 'Create Account'}
          </button>
        </div>

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        ) : null}

        {showCreate ? (
          <form
            onSubmit={handleCreateUser}
            className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-b border-slate-200 pb-6"
          >
            <div>
              <label htmlFor="usrRole" className="block text-xs font-medium text-slate-700 mb-1">
                Account Role
              </label>
              <select
                id="usrRole"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                {allowedCreateRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="usrFullName" className="block text-xs font-medium text-slate-700 mb-1">
                Full Name
              </label>
              <input
                id="usrFullName"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full official name"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="usrUsername" className="block text-xs font-medium text-slate-700 mb-1">
                Username
              </label>
              <input
                id="usrUsername"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. teacher.ali"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="usrTempPwd" className="block text-xs font-medium text-slate-700 mb-1">
                Temporary Password (min 8 chars)
              </label>
              <input
                id="usrTempPwd"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {needsCollege ? (
              <div>
                <label htmlFor="usrCollege" className="block text-xs font-medium text-slate-700 mb-1">
                  Assigned College
                </label>
                {currentUser.role === 'COLLEGE_CONTROLLER' ? (
                  <input
                    id="usrCollege"
                    type="text"
                    disabled
                    value={currentUser.college_name || currentUser.college_id || 'Assigned College'}
                    className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700"
                  />
                ) : (
                  <select
                    id="usrCollege"
                    required
                    value={collegeId}
                    onChange={(e) => setCollegeId(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="">Select College...</option>
                    {colleges.map((c) => (
                      <option key={c.college_id} value={c.college_id}>
                        {c.college_code} — {c.college_name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : null}

            <div>
              <label htmlFor="usrEmail" className="block text-xs font-medium text-slate-700 mb-1">
                Email
              </label>
              <input
                id="usrEmail"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="usrPhone" className="block text-xs font-medium text-slate-700 mb-1">
                Phone
              </label>
              <input
                id="usrPhone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {role === 'TEACHER' ? (
              <>
                <div>
                  <label htmlFor="usrDesig" className="block text-xs font-medium text-slate-700 mb-1">
                    Designation
                  </label>
                  <input
                    id="usrDesig"
                    type="text"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="usrDept" className="block text-xs font-medium text-slate-700 mb-1">
                    Department
                  </label>
                  <input
                    id="usrDept"
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g. Physics"
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </>
            ) : null}

            <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between pt-2">
              <p className="text-xs text-slate-500">
                {role === 'TEACHER'
                  ? 'New teacher accounts require an immediate password change on first login.'
                  : 'All passwords are salted and hashed on the server.'}
              </p>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] px-5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
              >
                {submitting ? 'Creating...' : 'Create User Account'}
              </button>
            </div>
          </form>
        ) : null}

        {/* Search */}
        <div className="mt-5 flex items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by username, name, role, or college..."
              className="w-full min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-sm"
            />
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{filteredUsers.length} account(s)</span>
        </div>

        <div className="mt-4 overflow-x-auto">
          {loading ? (
            <p className="text-sm text-slate-500">Loading user accounts...</p>
          ) : filteredUsers.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
              <ShieldCheck className="h-6 w-6 mx-auto text-slate-400 mb-2" />
              No accounts match your scope or search filter.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-semibold">User</th>
                  <th className="py-2.5 pr-4 font-semibold">Role</th>
                  <th className="py-2.5 pr-4 font-semibold">College</th>
                  <th className="py-2.5 pr-4 font-semibold">Security State</th>
                  <th className="py-2.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => {
                  const isLocked = Boolean(u.locked_until && new Date(u.locked_until).getTime() > Date.now());
                  return (
                    <tr key={u.user_id} className="hover:bg-slate-50">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-slate-900">{u.full_name}</p>
                        <p className="text-xs font-mono text-slate-500">{u.username}</p>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-700">{ROLE_LABELS[u.role]}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{u.college_name || 'District / Central'}</td>
                      <td className="py-3 pr-4 text-xs">
                        <div className="text-slate-700">
                          <span className={u.is_active ? 'text-[#15803D] font-medium' : 'text-red-700 font-medium'}>
                            {u.is_active ? 'Active' : 'Deactivated'}
                          </span>
                          {u.must_change_password ? (
                            <span className="text-amber-700"> · Must change password</span>
                          ) : null}
                          {isLocked ? <span className="text-red-700"> · Locked</span> : null}
                        </div>
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(u);
                              setResetPasswordValue('');
                            }}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Reset
                          </button>

                          {isLocked ? (
                            <button
                              type="button"
                              onClick={() => handleUnlock(u)}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                            >
                              <LockOpen className="h-3.5 w-3.5" />
                              Unlock
                            </button>
                          ) : null}

                          {u.user_id !== currentUser.user_id ? (
                            <button
                              type="button"
                              onClick={() => handleToggleStatus(u)}
                              className={`min-h-[34px] inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium ${
                                u.is_active
                                  ? 'border-red-200 text-red-700 hover:bg-red-50'
                                  : 'border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                              }`}
                            >
                              {u.is_active ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                              {u.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Password Reset Modal */}
      {resetTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                Reset Password · {resetTarget.username}
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleResetPasswordSubmit} className="mt-4 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                This sets a temporary password for <span className="font-semibold">{resetTarget.full_name}</span>,
                immediately revokes any active login sessions, and requires them to set a new password at next sign-in.
              </p>
              <div>
                <label htmlFor="resetPwdInput" className="block text-sm font-medium text-slate-700 mb-1">
                  New Temporary Password (min 8 characters)
                </label>
                <input
                  id="resetPwdInput"
                  type="password"
                  required
                  minLength={8}
                  value={resetPasswordValue}
                  onChange={(e) => setResetPasswordValue(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetSubmitting}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-60"
                >
                  {resetSubmitting ? 'Resetting...' : 'Confirm Password Reset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
