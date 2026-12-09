import { Suspense, lazy, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { GovtFooter } from '../components/layout/GovtFooter';
import { PWAInstallButton } from '../components/layout/PWAInstallButton';
import { ROLE_LABELS, type UserRole } from '../types/domain';

const GasCodeExporter = lazy(() =>
  import('../components/admin/GasCodeExporter').then((m) => ({ default: m.GasCodeExporter }))
);

const LOGIN_ROLES: Array<{ value: UserRole; label: string; usernamePlaceholder: string }> = [
  {
    value: 'COLLEGE_CONTROLLER',
    label: ROLE_LABELS.COLLEGE_CONTROLLER,
    usernamePlaceholder: 'e.g. ctrl.ggc.shahpur',
  },
  {
    value: 'TEACHER',
    label: ROLE_LABELS.TEACHER,
    usernamePlaceholder: 'Enter teacher username',
  },
  {
    value: 'DISTRICT_FOCAL_PERSON',
    label: ROLE_LABELS.DISTRICT_FOCAL_PERSON,
    usernamePlaceholder: 'Enter focal person username',
  },
  {
    value: 'SYSTEM_ADMIN',
    label: ROLE_LABELS.SYSTEM_ADMIN,
    usernamePlaceholder: 'Enter administrator username',
  },
];

function HedAcademicCrest() {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className="h-11 w-11 shrink-0"
    >
      <path
        d="M24 4L40 10V23C40 33.4 33.1 41.7 24 44.5C14.9 41.7 8 33.4 8 23V10L24 4Z"
        stroke="#34D399"
        strokeWidth="2"
        fill="#13345C"
      />
      <path
        d="M15.5 19.5C18.3 18.4 21.3 18.8 24 20.6C26.7 18.8 29.7 18.4 32.5 19.5V31.5C29.7 30.4 26.7 30.8 24 32.6C21.3 30.8 18.3 30.4 15.5 31.5V19.5Z"
        stroke="#F8FAFC"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M24 20.6V32.6" stroke="#34D399" strokeWidth="1.75" />
      <circle cx="24" cy="13.5" r="2.2" fill="#34D399" />
    </svg>
  );
}

export function LoginPage() {
  const { bootstrap, login, claimAdmin } = useAuth();
  const isSetupMode = Boolean(bootstrap?.needsAdminSetup);

  const [selectedRole, setSelectedRole] = useState<UserRole | ''>('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showSetupCodeCopy, setShowSetupCodeCopy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeRoleMeta = LOGIN_ROLES.find((r) => r.value === selectedRole);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isSetupMode && !selectedRole) {
      setError('Please select your role from "Log in as" first.');
      return;
    }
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
      } else if (selectedRole) {
        await login(username.trim(), password, selectedRole);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Official Government Header */}
      <header className="bg-[#0F294A] text-white border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <span className="text-sm sm:text-base font-semibold tracking-tight text-white whitespace-nowrap truncate">
            Higher Education Department Punjab
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs font-medium text-slate-300 whitespace-nowrap">
              Academic Wing · District Sargodha
            </span>
            <PWAInstallButton variant="header-dark" />
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col justify-center px-4 sm:px-8 py-8 lg:py-12">
        <div className="w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-stretch bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Clean Institutional Heading Panel */}
          <section className="lg:col-span-5 bg-[#0F294A] text-white p-6 sm:p-10 flex flex-col justify-between gap-8">
            <div className="space-y-5">
              <div className="flex items-center gap-3.5">
                <HedAcademicCrest />
                <div className="text-xs leading-snug">
                  <div className="font-semibold text-emerald-300">Higher Education Department</div>
                  <div className="text-slate-300">District Sargodha Academic Wing</div>
                </div>
              </div>

              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white leading-tight [text-wrap:balance]">
                College Examination &amp; Result Management Portal
              </h1>

              <p className="text-sm text-slate-300 leading-relaxed">
                Centralized examination results, college consolidation, and district reporting for
                government colleges of District Sargodha.
              </p>
            </div>

            <div className="border-t border-white/15 pt-4 text-xs text-slate-300">
              Official Academic Wing Portal
            </div>
          </section>

          {/* Clean Sign-In Panel */}
          <section className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center bg-white">
            <div className="w-full max-w-md mx-auto">
              <div className="mb-6">
                <div className="inline-flex items-center justify-center h-11 w-11 rounded-lg bg-slate-100 text-[#0F294A] mb-4">
                  {isSetupMode ? <UserCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
                </div>
                <h2 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
                  {isSetupMode ? 'Initialize System Administrator' : 'Sign In to Your Account'}
                </h2>
                <p className="mt-1.5 text-sm text-slate-600">
                  {isSetupMode
                    ? 'Create the primary System Administrator account to initialize the portal.'
                    : 'Select your role to enter your username and password.'}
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
                {!isSetupMode ? (
                  <div>
                    <label
                      htmlFor="loginAsRole"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Log in as
                    </label>
                    <select
                      id="loginAsRole"
                      value={selectedRole}
                      onChange={(e) => {
                        setSelectedRole(e.target.value as UserRole | '');
                        setError(null);
                      }}
                      className="w-full min-h-[46px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                    >
                      <option value="">— Select your role —</option>
                      {LOGIN_ROLES.map((roleOpt) => (
                        <option key={roleOpt.value} value={roleOpt.value}>
                          {roleOpt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {isSetupMode ? (
                  <>
                    <div>
                      <label
                        htmlFor="fullName"
                        className="block text-sm font-medium text-slate-700 mb-1.5"
                      >
                        Administrator Full Name
                      </label>
                      <input
                        id="fullName"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Saif Ullah Khan"
                        className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="email"
                          className="block text-sm font-medium text-slate-700 mb-1.5"
                        >
                          Official Email
                        </label>
                        <input
                          id="email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="admin@hed.punjab.pk"
                          className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="phone"
                          className="block text-sm font-medium text-slate-700 mb-1.5"
                        >
                          Contact Phone
                        </label>
                        <input
                          id="phone"
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="0300-0000000"
                          className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                        />
                      </div>
                    </div>
                  </>
                ) : null}

                {(isSetupMode || selectedRole !== '') ? (
                  <>
                    <div>
                      <label
                        htmlFor="username"
                        className="block text-sm font-medium text-slate-700 mb-1.5"
                      >
                        Username
                      </label>
                      <input
                        id="username"
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={
                          isSetupMode
                            ? 'e.g. sysadmin'
                            : activeRoleMeta?.usernamePlaceholder || 'Enter your username'
                        }
                        className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="password"
                        className="block text-sm font-medium text-slate-700 mb-1.5"
                      >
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
                          placeholder={
                            isSetupMode ? 'Minimum 8 characters' : 'Enter password or initial PIN'
                          }
                          className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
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
                      className="w-full min-h-[46px] rounded-lg bg-[#0F294A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-60 transition-colors"
                    >
                      {submitting
                        ? isSetupMode
                          ? 'Creating Administrator Account...'
                          : 'Verifying Credentials...'
                        : isSetupMode
                          ? 'Create Administrator Account'
                          : 'Sign In to Portal'}
                    </button>
                  </>
                ) : null}
              </form>

              <div className="mt-6 pt-5 border-t border-slate-200 flex items-start gap-2.5 text-xs text-slate-500">
                <ShieldCheck className="h-4 w-4 text-[#15803D] shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Secured with salted PBKDF2 password protection and college-isolated access control.
                </p>
              </div>

              {isSetupMode ? (
                <div className="mt-4 pt-4 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowSetupCodeCopy((v) => !v)}
                    className="w-full min-h-[44px] inline-flex items-center justify-between gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-[#0F294A] hover:bg-slate-100"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Code2 className="h-4 w-4" />
                      Need to copy/update Apps Script files on mobile?
                    </span>
                    {showSetupCodeCopy ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </div>
              ) : null}
            </div>
          </section>
        </div>

        {isSetupMode && showSetupCodeCopy ? (
          <div className="w-full max-w-5xl mx-auto mt-6">
            <Suspense
              fallback={
                <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
                  Loading Google Apps Script Mobile Copy Center...
                </div>
              }
            >
              <GasCodeExporter />
            </Suspense>
          </div>
        ) : null}
      </main>

      <GovtFooter />
    </div>
  );
}
