import { useEffect, useState, type ReactNode } from 'react';
import {
  Archive,
  BarChart3,
  Bell,
  Building2,
  CalendarCheck2,
  CalendarDays,
  ClipboardCheck,
  Database,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  Scale,
  Send,
  Settings2,
  Shield,
  SlidersHorizontal,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ROLE_LABELS, type AuthUser, type UserRole } from '../../types/domain';
import { prefetchNavChunk } from '../../utils/navPrefetch';
import { GovtFooter } from './GovtFooter';
import { PWAInstallButton } from './PWAInstallButton';

export interface NavItem {
  id: string;
  path: string;
  label: string;
  icon: ReactNode;
  roles: UserRole[];
  stageTag?: string;
}

export const ROLE_NAV_ITEMS: NavItem[] = [
  {
    id: 'overview',
    path: '/dashboard',
    label: 'Dashboard',
    icon: <LayoutDashboard className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'],
  },
  {
    id: 'district-reports',
    path: '/district/reports',
    label: 'District Analytics',
    icon: <BarChart3 className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'colleges',
    path: '/district/colleges',
    label: 'Colleges Registry',
    icon: <Building2 className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'academics',
    path: '/district/academics',
    label: 'Subjects & Classes',
    icon: <GraduationCap className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'examinations',
    path: '/district/examinations',
    label: 'Examinations',
    icon: <ClipboardCheck className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'users-management',
    path: '/users',
    label: 'Accounts & Access',
    icon: <Users className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'controller-teachers',
    path: '/controller/teachers',
    label: 'Teachers & Assignments',
    icon: <Users className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER'],
  },
  {
    id: 'controller-config',
    path: '/controller/curriculum-config',
    label: 'Offered Subjects & Classes',
    icon: <SlidersHorizontal className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER'],
  },
  {
    id: 'controller-subjects',
    path: '/controller/subjects',
    label: 'Subjects & Assignments',
    icon: <GraduationCap className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER'],
  },
  {
    id: 'students',
    path: '/controller/students',
    label: 'Students & Import',
    icon: <FileSpreadsheet className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER'],
  },
  {
    id: 'controller-monitoring',
    path: '/controller/monitoring',
    label: 'Result Monitoring',
    icon: <ClipboardCheck className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER'],
  },
  {
    id: 'controller-datesheet',
    path: '/controller/datesheet',
    label: 'Datesheet & Schedule',
    icon: <CalendarDays className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'invigilation-control',
    path: '/controller/invigilation',
    label: 'Duty Roster & Control',
    icon: <CalendarCheck2 className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'moderation-rechecking',
    path: '/controller/moderation',
    label: 'Grace & Re-Checking',
    icon: <Scale className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'controller-consolidation',
    path: '/controller/consolidation',
    label: 'Consolidation & Submit',
    icon: <FileText className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER'],
  },
  {
    id: 'gazette-dmc',
    path: '/gazette-dmc',
    label: 'Gazette & Bulk DMCs',
    icon: <QrCode className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'result-dispatch',
    path: '/result-dispatch',
    label: 'Result Dispatch & QR',
    icon: <Send className="h-4 w-4" />,
    roles: ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'],
  },
  {
    id: 'admin-settings',
    path: '/admin/settings',
    label: 'Policies & Settings',
    icon: <Settings2 className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN'],
  },
  {
    id: 'admin-governance',
    path: '/admin/governance',
    label: 'Backups & Audit Logs',
    icon: <Archive className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN'],
  },
  {
    id: 'sessions',
    path: '/security/sessions',
    label: 'Active Sessions',
    icon: <Shield className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'],
  },
  {
    id: 'results',
    path: '/results',
    label: 'Marks Entry',
    icon: <FileSpreadsheet className="h-4 w-4" />,
    roles: ['TEACHER'],
  },
  {
    id: 'teacher-history',
    path: '/teacher/history',
    label: 'Submission History',
    icon: <History className="h-4 w-4" />,
    roles: ['TEACHER'],
  },
  {
    id: 'teacher-profile',
    path: '/teacher/profile',
    label: 'Teacher Profile',
    icon: <UserCheck className="h-4 w-4" />,
    roles: ['TEACHER'],
  },
  {
    id: 'forms',
    path: '/forms',
    label: 'Dynamic Forms',
    icon: <FileText className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'],
  },
  {
    id: 'reports',
    path: '/reports',
    label: 'Reports & Analytics',
    icon: <BarChart3 className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'],
  },
  {
    id: 'notifications',
    path: '/notifications',
    label: 'Notifications',
    icon: <Bell className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'],
  },
  {
    id: 'system-backend',
    path: '/admin/backend',
    label: 'Sheets & GAS Setup',
    icon: <Database className="h-4 w-4" />,
    roles: ['SYSTEM_ADMIN'],
  },
];

interface AppShellProps {
  user: AuthUser;
  activeNav: string;
  onSelectNav: (id: string) => void;
  onOpenPasswordModal: () => void;
  onLogout: () => void;
  children: ReactNode;
}

export function AppShell({
  user,
  activeNav,
  onSelectNav,
  onOpenPasswordModal,
  onLogout,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let active = true;
    let receivedSummaryCount = false;
    const fetchUnread = () => {
      apiClient
        .listNotifications({ limit: 5 })
        .then((feed) => {
          if (active) setUnreadCount(feed.unread_count);
        })
        .catch(() => {
          // ignore transient poll errors
        });
    };
    const isAdminOverview = user.role === 'SYSTEM_ADMIN' && activeNav === 'overview';
    const initialTimer = window.setTimeout(
      () => {
        if (!receivedSummaryCount) fetchUnread();
      },
      isAdminOverview ? 800 : 100
    );
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchUnread();
      }
    }, 90_000);
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ unreadCount?: number }>).detail;
      if (typeof detail?.unreadCount === 'number') {
        receivedSummaryCount = true;
        if (active) setUnreadCount(detail.unreadCount);
        return;
      }
      fetchUnread();
    };
    window.addEventListener('hed-notifications-updated', handler);
    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      window.removeEventListener('hed-notifications-updated', handler);
    };
  }, [user.user_id, user.role]);

  const visibleItems = ROLE_NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const currentTitle = visibleItems.find((i) => i.id === activeNav)?.label || 'Dashboard';
  const hasMobileBottomBar = user.role === 'TEACHER' || user.role === 'COLLEGE_CONTROLLER';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 overflow-x-hidden">
      <div className="flex flex-1">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0F294A] text-white border-r border-slate-800">
          <div className="px-5 py-5 border-b border-white/10">
            <p className="text-xs font-medium text-emerald-300 tracking-wide">HED Punjab · Sargodha</p>
            <h1 className="mt-1 text-base font-semibold leading-snug text-white">
              College Examination System
            </h1>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary navigation">
            {visibleItems.map((item) => {
              const isActive = item.id === activeNav;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectNav(item.id)}
                  onMouseEnter={() => prefetchNavChunk(item.id)}
                  onFocus={() => prefetchNavChunk(item.id)}
                  className={`w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg transition-colors text-left ${
                    isActive
                      ? 'bg-[#15803D] text-white'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'notifications' && unreadCount > 0 ? (
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-emerald-300 shrink-0 ml-2">
                      {unreadCount}
                    </span>
                  ) : item.stageTag ? (
                    <span className="text-[11px] text-slate-300 font-normal shrink-0 ml-2">
                      {item.stageTag}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-white/10 text-xs text-slate-300 space-y-2">
            <div>
              <p className="font-medium text-white truncate">{user.full_name}</p>
              <p className="text-slate-300 truncate">{ROLE_LABELS[user.role]}</p>
              {user.college_name ? (
                <p className="text-emerald-300 truncate mt-0.5">{user.college_name}</p>
              ) : null}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenPasswordModal}
                className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-md border border-white/20 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/10 transition-colors whitespace-nowrap"
              >
                <KeyRound className="h-3.5 w-3.5" />
                Password
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20 transition-colors whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </aside>

        {/* Mobile Drawer Overlay */}
        {mobileMenuOpen ? (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/50"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative w-72 max-w-[85vw] bg-[#0F294A] text-white flex flex-col h-full">
              <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
                <div>
                  <p className="text-xs text-emerald-300">HED Punjab · Sargodha</p>
                  <p className="text-sm font-semibold text-white">Examination Portal</p>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-200 hover:bg-white/10"
                  aria-label="Close navigation menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
                {visibleItems.map((item) => {
                  const isActive = item.id === activeNav;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      onMouseEnter={() => prefetchNavChunk(item.id)}
                      onFocus={() => prefetchNavChunk(item.id)}
                      className={`w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg text-left ${
                        isActive ? 'bg-[#15803D] text-white' : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        {item.icon}
                        <span>{item.label}</span>
                      </span>
                      {item.id === 'notifications' && unreadCount > 0 ? (
                        <span className="text-[11px] font-mono tabular-nums font-semibold text-emerald-300 shrink-0 ml-2">
                          {unreadCount}
                        </span>
                      ) : item.stageTag ? (
                        <span className="text-[11px] text-slate-300">{item.stageTag}</span>
                      ) : null}
                    </button>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-white/10 space-y-2">
                <PWAInstallButton variant="drawer" />
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenPasswordModal();
                  }}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg border border-white/20 text-sm font-medium text-white hover:bg-white/10"
                >
                  <KeyRound className="h-4 w-4" />
                  Change Password
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg bg-white/10 text-sm font-medium text-white hover:bg-white/20"
                >
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Main Workspace */}
        <div
          className={`flex-1 lg:pl-64 flex flex-col min-w-0 ${
            hasMobileBottomBar ? 'pb-16 md:pb-0' : ''
          }`}
        >
          <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-3 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden min-h-[44px] min-w-[44px] -ml-1.5 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <span className="text-sm sm:text-base font-semibold text-[#0F294A] truncate whitespace-nowrap">
                {currentTitle}
              </span>
            </div>

            <div className="hidden md:flex items-center gap-3 text-xs text-slate-500 whitespace-nowrap">
              <span>{ROLE_LABELS[user.role]}</span>
              {user.college_name ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-700 font-medium truncate max-w-[240px]">
                    {user.college_name}
                  </span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-600">{user.username}</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden sm:inline-flex">
                <PWAInstallButton variant="header-light" />
              </div>
              <button
                type="button"
                onClick={() => onSelectNav('notifications')}
                className="min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
                aria-label="Open notifications inbox"
              >
                <Bell className="h-3.5 w-3.5 text-[#0F294A]" />
                <span className="hidden sm:inline">Alerts</span>
                {unreadCount > 0 ? (
                  <span className="font-mono tabular-nums font-semibold text-[#15803D]">
                    ({unreadCount})
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="min-h-[42px] px-3 sm:px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Sign Out
              </button>
            </div>
          </header>

          <main className="flex-1 px-3.5 sm:px-8 py-5 sm:py-6 max-w-7xl w-full mx-auto min-w-0">
            {children}
          </main>

          <GovtFooter />

          {hasMobileBottomBar ? (
            <nav
              aria-label="Mobile quick navigation"
              className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 pb-[env(safe-area-inset-bottom)] bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-4 items-center"
            >
              {(user.role === 'TEACHER'
                ? [
                    { id: 'overview', label: 'Home', icon: <LayoutDashboard className="h-4 w-4" /> },
                    { id: 'results', label: 'Marks', icon: <FileSpreadsheet className="h-4 w-4" /> },
                    { id: 'teacher-history', label: 'History', icon: <History className="h-4 w-4" /> },
                    { id: 'teacher-profile', label: 'Profile', icon: <UserCheck className="h-4 w-4" /> },
                  ]
                : [
                    { id: 'overview', label: 'Home', icon: <LayoutDashboard className="h-4 w-4" /> },
                    { id: 'controller-teachers', label: 'Teachers', icon: <Users className="h-4 w-4" /> },
                    { id: 'students', label: 'Students', icon: <FileSpreadsheet className="h-4 w-4" /> },
                    { id: 'controller-monitoring', label: 'Monitor', icon: <ClipboardCheck className="h-4 w-4" /> },
                  ]
              ).map((tab) => {
                const active = activeNav === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onSelectNav(tab.id)}
                    onMouseEnter={() => prefetchNavChunk(tab.id)}
                    onFocus={() => prefetchNavChunk(tab.id)}
                    className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                      active ? 'text-[#15803D] font-semibold' : 'text-slate-600'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          ) : null}
        </div>
      </div>
    </div>
  );
}
