import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { GovtFooter } from '../components/layout/GovtFooter';

export function LoginPage() {
  const { bootstrap, login, claimAdmin } = useAuth();
  const isSetupMode = Boolean(bootstrap?.needsAdminSetup);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (isSetupMode) {
        await claimAdmin({
          username: username.trim(),
          password,
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
        });
      } else {
        await login(username.trim(), password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      {/* Official Government Header Strip */}
      <header className="bg-[#0F294A] text-white border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-emerald-300">
              Higher Education Department Punjab
            </p>
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-white">
              District Sargodha College Examination & Result Management System
            </h1>
          </div>
          <div className="text-xs text-slate-300 font-mono">
            28-Sheet Centralized Registry
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="mb-6">
            <div className="inline-flex items-center justify-center h-11 w-11 rounded-lg bg-[#0F294A] text-white mb-4">
              {isSetupMode ? <UserCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
            </div>
            <h2 className="text-xl font-semibold text-slate-900">
              {isSetupMode ? 'Initialize System Administrator' : 'Portal Sign In'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              {isSetupMode
                ? 'First-run setup: create the primary System Administrator account to unlock District, College Controller, and Teacher portals.'
                : 'Enter your assigned username and password to access your role workspace.'}
            </p>
          </div>

          {error ? (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            {isSetupMode ? (
              <>
                <div>
                  <label htmlFor="fullName" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Administrator Full Name
                  </label>
                  <input
                    id="fullName"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Saif Ullah Khan"
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Official Email
                    </label>
                    <input
                      id="email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@hed.punjab.pk"
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                    />
                  </div>
                  <div>
                    <label htmlFor="phone" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Contact Phone
                    </label>
                    <input
                      id="phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0300-0000000"
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                    />
                  </div>
                </div>
              </>
            ) : null}

            <div>
              <label htmlFor="username" className="block text-sm font-medium text-slate-700 mb-1.5">
                Username
              </label>
              <input
                id="username"
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={isSetupMode ? 'e.g. sysadmin' : 'Enter your username'}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={isSetupMode ? 8 : 1}
                  autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSetupMode ? 'Minimum 8 characters' : 'Enter your password'}
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 pl-3.5 pr-11 py-2 text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-1 top-1 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-700"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] rounded-lg bg-[#0F294A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-60 transition-colors"
            >
              {submitting
                ? isSetupMode
                  ? 'Creating Administrator Account...'
                  : 'Verifying Credentials...'
                : isSetupMode
                  ? 'Create Administrator Account'
                  : 'Sign In to Portal'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 flex items-start gap-2.5 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-[#15803D] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Protected by cryptographic password hashing, server-verified session expiration, and
              college-isolated role permissions.
            </p>
          </div>
        </div>
      </main>

      <GovtFooter />
    </div>
  );
}
