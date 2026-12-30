import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Eye,
  EyeOff,
  GraduationCap,
  Landmark,
  Loader2,
  Lock,
  Search,
  Shield,
  UserCheck,
  UserRound,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { GovtFooter } from '../components/layout/GovtFooter';
import { PWAInstallButton } from '../components/layout/PWAInstallButton';
import { PanelErrorBoundary, lazyWithRetry } from '../components/common/ChunkErrorBoundary';
import { ROLE_LABELS, type UserRole } from '../types/domain';

const GasCodeExporter = lazyWithRetry(() =>
  import('../components/admin/GasCodeExporter').then((m) => ({ default: m.GasCodeExporter }))
);

const LAST_ROLE_STORAGE_KEY = 'hed_sargodha_last_login_role';

interface LoginRoleOption {
  value: UserRole;
  label: string;
  subtitle: string;
  usernamePlaceholder: string;
  icon: typeof Building2;
}

const LOGIN_ROLES: LoginRoleOption[] = [
  {
    value: 'COLLEGE_CONTROLLER',
    label: ROLE_LABELS.COLLEGE_CONTROLLER,
    subtitle: 'Consolidation & staff',
    usernamePlaceholder: 'e.g. ctrl.ggc.shahpur',
    icon: Building2,
  },
  {
    value: 'TEACHER',
    label: ROLE_LABELS.TEACHER,
    subtitle: 'Subject marks entry',
    usernamePlaceholder: 'Enter teacher username',
    icon: GraduationCap,
  },
  {
    value: 'DISTRICT_FOCAL_PERSON',
    label: ROLE_LABELS.DISTRICT_FOCAL_PERSON,
    subtitle: 'District review & forms',
    usernamePlaceholder: 'Enter focal person username',
    icon: Landmark,
  },
  {
    value: 'SYSTEM_ADMIN',
    label: ROLE_LABELS.SYSTEM_ADMIN,
    subtitle: 'Portal & user governance',
    usernamePlaceholder: 'Enter administrator username',
    icon: Shield,
  },
];

function readSavedRole(): UserRole | '' {
  try {
    const saved = window.localStorage.getItem(LAST_ROLE_STORAGE_KEY);
    if (saved && LOGIN_ROLES.some((r) => r.value === saved)) {
      return saved as UserRole;
    }
  } catch {
    // Ignore storage unavailability
  }
  return '';
}

function saveSelectedRole(role: UserRole): void {
  try {
    window.localStorage.setItem(LAST_ROLE_STORAGE_KEY, role);
  } catch {
    // Ignore storage unavailability
  }
}

function HedAcademicCrest() {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className="h-10 w-10 sm:h-11 sm:w-11 shrink-0"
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

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface LoginPageProps {
  onOpenPublicResults?: () => void;
}

export function LoginPage({ onOpenPublicResults }: LoginPageProps) {
  const { bootstrap, login, claimAdmin } = useAuth();
  const isSetupMode = Boolean(bootstrap?.needsAdminSetup);

  const [selectedRole, setSelectedRole] = useState<UserRole | ''>(() => readSavedRole());
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showSetupCodeCopy, setShowSetupCodeCopy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loginProgress, setLoginProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [roleNudgeCount, setRoleNudgeCount] = useState(0);

  const usernameInputRef = useRef<HTMLInputElement>(null);
  const roleButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeRoleMeta = LOGIN_ROLES.find((r) => r.value === selectedRole);

  useEffect(() => {
    if (selectedRole) {
      saveSelectedRole(selectedRole);
    }
  }, [selectedRole]);

  useEffect(() => {
    if (isSetupMode) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetch = () => {
      void import('../pages/RoleDashboard');
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prefetch, { timeout: 1500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(prefetch, 600);
    return () => window.clearTimeout(timer);
  }, [isSetupMode]);

  const handleSelectRole = (role: UserRole, focusUsername = false) => {
    setSelectedRole(role);
    setError(null);
    if (focusUsername && username.trim() === '') {
      requestAnimationFrame(() => {
        usernameInputRef.current?.focus();
      });
    }
  };

  const handleRoleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIndex = (index + 1) % LOGIN_ROLES.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIndex = (index - 1 + LOGIN_ROLES.length) % LOGIN_ROLES.length;
    }
    if (nextIndex !== null) {
      e.preventDefault();
      const nextRole = LOGIN_ROLES[nextIndex];
      handleSelectRole(nextRole.value, false);
      roleButtonRefs.current[nextIndex]?.focus();
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isSetupMode && !selectedRole) {
      setRoleNudgeCount((c) => c + 1);
      setError('Select your role above before signing in.');
      roleButtonRefs.current[0]?.focus();
      return;
    }
    setSubmitting(true);
    setLoginProgress(14);
    const progressTimer = window.setInterval(() => {
      setLoginProgress((prev) => {
        if (prev >= 92) return prev;
        if (prev < 45) return prev + 11;
        if (prev < 72) return prev + 6;
        return prev + 2;
      });
    }, 180);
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
      setLoginProgress(100);
    } catch (err) {
      setLoginProgress(0);
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      window.clearInterval(progressTimer);
      setSubmitting(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        {/* Top Institutional Bar */}
        <header className="bg-[#0F294A] text-white border-b border-white/10">
          <div className="max-w-5xl mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
            <span className="text-sm sm:text-base font-semibold tracking-tight text-white whitespace-nowrap truncate">
              Higher Education Department Punjab
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <PWAInstallButton variant="header-dark" />
            </div>
          </div>
        </header>

        <main className="flex-1 flex flex-col justify-center px-4 sm:px-8 py-5 sm:py-8 lg:py-12">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
            className="w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-stretch bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm"
          >
            {/* Institutional Context Panel */}
            <section className="relative lg:col-span-5 bg-[#0F294A] text-white p-5 sm:p-8 lg:p-10 flex flex-col justify-between gap-6 overflow-hidden">
              {/* Subtle geometric architectural grid backdrop */}
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.06]"
              >
                <defs>
                  <pattern id="hed-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                    <path d="M 32 0 L 0 0 0 32" fill="none" stroke="white" strokeWidth="1" />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#hed-grid)" />
              </svg>

              <div className="relative z-10 space-y-4 sm:space-y-5">
                <div className="flex items-center gap-3">
                  <HedAcademicCrest />
                  <div className="text-xs leading-snug min-w-0">
                    <div className="font-semibold text-emerald-300 tracking-wide">
                      Higher Education Department
                    </div>
                    <div className="text-slate-300 truncate">District Sargodha Academic Wing</div>
                  </div>
                </div>

                <h1 className="text-xl sm:text-2xl lg:text-[1.85rem] font-semibold tracking-tight text-white leading-snug [text-wrap:balance]">
                  College Examination &amp; Result Management Portal
                </h1>

                <p className="hidden sm:block text-sm text-slate-300 leading-relaxed">
                  Centralized examination results, college consolidation, and district reporting for
                  government colleges of District Sargodha.
                </p>
              </div>

              <div className="relative z-10 hidden lg:block border-t border-white/15 pt-5 space-y-2">
                <div className="text-xs font-medium text-slate-200">
                  District Sargodha Workflow
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-300">
                  <span>Subject Marks Entry</span>
                  <span aria-hidden="true">·</span>
                  <span>College Consolidation</span>
                  <span aria-hidden="true">·</span>
                  <span>District Review</span>
                </div>
              </div>
            </section>

            {/* Sign-In & Role Selection Panel */}
            <section className="lg:col-span-7 p-5 sm:p-8 lg:p-10 flex flex-col justify-center bg-white">
              <div className="w-full max-w-md mx-auto">
                <div className="flex items-start gap-3.5 mb-5 sm:mb-6">
                  <div className="inline-flex items-center justify-center h-11 w-11 rounded-xl bg-slate-100 text-[#0F294A] shrink-0">
                    {isSetupMode ? <UserCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg sm:text-2xl font-semibold text-slate-900 tracking-tight leading-snug">
                      {isSetupMode ? 'Initialize System Administrator' : 'Sign In to Your Account'}
                    </h2>
                    <p className="mt-1 text-xs sm:text-sm text-slate-600">
                      {isSetupMode
                        ? 'Create the primary System Administrator account to initialize the portal.'
                        : 'Choose your role and enter your credentials.'}
                    </p>
                  </div>
                </div>

                <AnimatePresence mode="wait">
                  {error ? (
                    <motion.div
                      key={error}
                      role="alert"
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                      className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                    >
                      {error}
                    </motion.div>
                  ) : null}
                </AnimatePresence>

                <form onSubmit={handleSubmit} className="space-y-4">
                  {!isSetupMode ? (
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span
                          id="login-role-label"
                          className="text-xs sm:text-sm font-medium text-slate-700"
                        >
                          Log in as
                        </span>
                        <AnimatePresence mode="wait">
                          {activeRoleMeta ? (
                            <motion.span
                              key={activeRoleMeta.value}
                              initial={{ opacity: 0, y: -3 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: 3 }}
                              transition={{ duration: 0.14 }}
                              className="text-xs font-medium text-[#15803D] truncate"
                            >
                              {activeRoleMeta.label} selected
                            </motion.span>
                          ) : (
                            <span className="text-xs text-slate-500">Tap a role</span>
                          )}
                        </AnimatePresence>
                      </div>

                      <motion.div
                        key={roleNudgeCount}
                        animate={
                          roleNudgeCount > 0 ? { x: [0, -6, 6, -4, 4, 0] } : { x: 0 }
                        }
                        transition={{ duration: 0.28 }}
                        role="radiogroup"
                        aria-labelledby="login-role-label"
                        className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                      >
                        {LOGIN_ROLES.map((roleOpt, idx) => {
                          const Icon = roleOpt.icon;
                          const isSelected = selectedRole === roleOpt.value;
                          return (
                            <motion.button
                              key={roleOpt.value}
                              ref={(el) => {
                                roleButtonRefs.current[idx] = el;
                              }}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              whileTap={{ scale: 0.985 }}
                              transition={{ duration: 0.12 }}
                              onClick={() => handleSelectRole(roleOpt.value, true)}
                              onKeyDown={(e) => handleRoleKeyDown(e, idx)}
                              className={`group relative flex items-center gap-3 rounded-xl border px-3 py-2.5 min-h-[54px] text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A] focus-visible:ring-offset-1 ${
                                isSelected
                                  ? 'border-[#0F294A] bg-[#0F294A]/[0.04] text-[#0F294A] ring-1 ring-[#0F294A]'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50/80'
                              }`}
                            >
                              <span
                                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 ${
                                  isSelected
                                    ? 'bg-[#0F294A] text-white'
                                    : 'bg-slate-100 text-slate-600 group-hover:bg-slate-200/70 group-hover:text-slate-900'
                                }`}
                              >
                                <Icon className="h-4 w-4" />
                              </span>

                              <span className="min-w-0 flex-1">
                                <span
                                  className={`block text-[13px] font-semibold leading-tight whitespace-nowrap truncate ${
                                    isSelected ? 'text-[#0F294A]' : 'text-slate-900'
                                  }`}
                                >
                                  {roleOpt.label}
                                </span>
                                <span className="block mt-0.5 text-[11px] text-slate-500 whitespace-nowrap truncate">
                                  {roleOpt.subtitle}
                                </span>
                              </span>

                              <span
                                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
                                  isSelected
                                    ? 'border-[#15803D] bg-[#15803D] text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                                aria-hidden="true"
                              >
                                {isSelected ? (
                                  <motion.span
                                    initial={{ scale: 0.5, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    transition={{ duration: 0.15, ease: EASE_OUT_EXPO }}
                                  >
                                    <Check className="h-3 w-3 stroke-[2.75]" />
                                  </motion.span>
                                ) : null}
                              </span>
                            </motion.button>
                          );
                        })}
                      </motion.div>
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
                          className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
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
                            className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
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
                            className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                          />
                        </div>
                      </div>
                    </>
                  ) : null}

                  <div>
                    <label
                      htmlFor="username"
                      className="block text-xs sm:text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Username
                    </label>
                    <div className="relative group">
                      <UserRound
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-[#0F294A] transition-colors duration-150"
                        aria-hidden="true"
                      />
                      <input
                        ref={usernameInputRef}
                        id="username"
                        type="text"
                        required
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={
                          isSetupMode
                            ? 'e.g. sysadmin'
                            : activeRoleMeta?.usernamePlaceholder || 'Select a role & enter username'
                        }
                        className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="password"
                      className="block text-xs sm:text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative group">
                      <Lock
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-[#0F294A] transition-colors duration-150"
                        aria-hidden="true"
                      />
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
                        className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-12 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0F294A] focus:outline-none focus:ring-2 focus:ring-[#0F294A]/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 active:scale-95 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A]"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {submitting ? (
                    <div
                      role="progressbar"
                      aria-label={
                        isSetupMode
                          ? 'Creating administrator account'
                          : 'Signing in to portal'
                      }
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={loginProgress}
                      className="relative w-full min-h-[48px] rounded-xl bg-[#091b33] overflow-hidden border border-[#0F294A] flex items-center justify-between px-4 select-none shadow-inner"
                    >
                      <div
                        className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#0F294A] via-[#1a3d6b] to-[#15803D] transition-all duration-200 ease-out"
                        style={{ width: `${loginProgress}%` }}
                      />
                      <div
                        aria-hidden="true"
                        className="hed-progress-shimmer pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                      />
                      <span className="relative z-10 inline-flex items-center gap-2 text-sm font-semibold text-white">
                        <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                        <span>
                          {isSetupMode
                            ? 'Creating Account...'
                            : loginProgress >= 65
                              ? 'Loading Portal...'
                              : 'Verifying Credentials...'}
                        </span>
                      </span>
                      <span className="relative z-10 text-xs font-mono font-semibold tabular-nums text-white/95">
                        {loginProgress}%
                      </span>
                    </div>
                  ) : (
                    <motion.button
                      type="submit"
                      whileTap={{ scale: 0.99 }}
                      transition={{ duration: 0.12 }}
                      className="group w-full min-h-[48px] rounded-xl bg-[#0F294A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1a3d6b] transition-colors duration-150 inline-flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A] focus-visible:ring-offset-2"
                    >
                      <span>
                        {isSetupMode ? 'Create Administrator Account' : 'Sign In to Portal'}
                      </span>
                      <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </motion.button>
                  )}
                </form>

                {!isSetupMode ? (
                  <div className="mt-5 pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">Student or parent?</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenPublicResults) {
                          onOpenPublicResults();
                        } else {
                          window.location.hash = '#/results-lookup';
                        }
                      }}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F294A]"
                    >
                      <Search className="h-3.5 w-3.5 text-[#15803D] shrink-0" />
                      Check Student Result
                    </button>
                  </div>
                ) : (
                  <div className="mt-5 pt-4 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setShowSetupCodeCopy((v) => !v)}
                      className="w-full min-h-[44px] inline-flex items-center justify-between gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-[#0F294A] hover:bg-slate-100 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0 truncate">
                        <Code2 className="h-4 w-4 shrink-0" />
                        <span className="truncate">
                          Need to copy/update Apps Script files on mobile?
                        </span>
                      </span>
                      {showSetupCodeCopy ? (
                        <ChevronUp className="h-4 w-4 shrink-0" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            </section>
          </motion.div>

          <AnimatePresence>
            {isSetupMode && showSetupCodeCopy ? (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                className="w-full max-w-5xl mx-auto mt-6"
              >
                <PanelErrorBoundary title="Google Apps Script copy center failed to load">
                  <Suspense
                    fallback={
                      <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-600">
                        Loading Google Apps Script Mobile Copy Center...
                      </div>
                    }
                  >
                    <GasCodeExporter />
                  </Suspense>
                </PanelErrorBoundary>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </main>

        <GovtFooter />
      </div>
    </MotionConfig>
  );
}
