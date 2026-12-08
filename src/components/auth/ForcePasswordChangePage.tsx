import { useState, type FormEvent } from 'react';
import { KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ROLE_LABELS, type AuthUser } from '../../types/domain';
import { GovtFooter } from '../layout/GovtFooter';

interface ForcePasswordChangePageProps {
  user: AuthUser;
  onPasswordUpdated: (updatedUser: AuthUser) => void;
  onLogout: () => void;
}

export function ForcePasswordChangePage({
  user,
  onPasswordUpdated,
  onLogout,
}: ForcePasswordChangePageProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your temporary password.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiClient.changePassword(currentPassword, newPassword);
      onPasswordUpdated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <header className="bg-[#0F294A] text-white border-b border-slate-800 px-4 sm:px-8 py-4 flex items-center justify-between">
        <div>
          <p className="text-xs text-emerald-300">Higher Education Department Punjab · District Sargodha</p>
          <h1 className="text-base sm:text-lg font-semibold text-white">Security Password Update Required</h1>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-start gap-3 mb-5">
            <div className="h-10 w-10 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Change Your Temporary Password</h2>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Signed in as <span className="font-semibold text-slate-800">{user.full_name}</span> (
                {ROLE_LABELS[user.role]}). You must set a personal password before accessing examination
                records.
              </p>
            </div>
          </div>

          {error ? (
            <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="forceCurPwd" className="block text-sm font-medium text-slate-700 mb-1">
                Temporary / Current Password
              </label>
              <input
                id="forceCurPwd"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F294A] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="forceNewPwd" className="block text-sm font-medium text-slate-700 mb-1">
                New Personal Password (min 8 characters)
              </label>
              <input
                id="forceNewPwd"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F294A] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="forceCnfPwd" className="block text-sm font-medium text-slate-700 mb-1">
                Confirm New Password
              </label>
              <input
                id="forceCnfPwd"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F294A] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#15803D] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" />
              {submitting ? 'Updating Password...' : 'Save Password & Continue'}
            </button>
          </form>
        </div>
      </main>

      <GovtFooter />
    </div>
  );
}
