import { useEffect, useState } from 'react';
import {
  Bell,
  Building2,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { apiClient } from '../services/apiClient';
import { ROLE_LABELS, type AuthUser, type DashboardSummary } from '../types/domain';
import { SystemIntegrationPanel } from '../components/admin/SystemIntegrationPanel';
import { UsersManagementPanel } from '../components/admin/UsersManagementPanel';
import { BackupsAndAuditPanel, SystemSettingsPoliciesPanel } from '../components/admin/AdminGovernancePanels';
import { CollegesQuickPanel } from '../components/district/CollegesQuickPanel';
import { SubjectsClassesPanel } from '../components/academics/SubjectsClassesPanel';
import { ExaminationManagerPanel } from '../components/district/ExaminationManagerPanel';
import { DistrictAnalyticsPanel } from '../components/district/DistrictAnalyticsPanel';
import { SessionsPanel } from '../components/auth/SessionsPanel';
import { ControllerProfilePanel } from '../components/controller/ControllerProfilePanel';
import { ControllerTeachersPanel } from '../components/controller/ControllerTeachersPanel';
import { ControllerStudentsPanel } from '../components/controller/ControllerStudentsPanel';
import { ControllerMonitoringPanel } from '../components/controller/ControllerMonitoringPanel';
import { ControllerConsolidationPanel } from '../components/controller/ControllerConsolidationPanel';
import { TeacherPortalPanel } from '../components/teacher/TeacherPortalPanel';
import { DynamicFormsPanel } from '../components/forms/DynamicFormsPanel';
import { ReportsAnalyticsPanel } from '../components/reports/ReportsAnalyticsPanel';
import { NotificationCenterPanel } from '../components/notifications/NotificationCenterPanel';

interface RoleDashboardProps {
  user: AuthUser;
  activeNav: string;
  onSelectNav: (navId: string) => void;
}

export function RoleDashboard({ user, activeNav, onSelectNav }: RoleDashboardProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiClient
      .getDashboardSummary()
      .then((data) => {
        if (active) {
          setSummary(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load dashboard summary.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.user_id]);

  if (activeNav === 'system-backend' && user.role === 'SYSTEM_ADMIN') {
    return <SystemIntegrationPanel />;
  }

  if (activeNav === 'admin-settings' && user.role === 'SYSTEM_ADMIN') {
    return <SystemSettingsPoliciesPanel />;
  }

  if (activeNav === 'admin-governance' && user.role === 'SYSTEM_ADMIN') {
    return <BackupsAndAuditPanel />;
  }

  if (activeNav === 'forms') {
    return <DynamicFormsPanel currentUser={user} />;
  }

  if (activeNav === 'reports') {
    return <ReportsAnalyticsPanel user={user} />;
  }

  if (activeNav === 'notifications') {
    return <NotificationCenterPanel user={user} />;
  }

  if (
    activeNav === 'users-management' &&
    (user.role === 'SYSTEM_ADMIN' ||
      user.role === 'DISTRICT_FOCAL_PERSON' ||
      user.role === 'COLLEGE_CONTROLLER')
  ) {
    return <UsersManagementPanel currentUser={user} />;
  }

  if (
    activeNav === 'colleges' &&
    (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON')
  ) {
    return <CollegesQuickPanel />;
  }

  if (
    activeNav === 'academics' &&
    (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON')
  ) {
    return <SubjectsClassesPanel />;
  }

  if (
    activeNav === 'examinations' &&
    (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON')
  ) {
    return <ExaminationManagerPanel currentUser={user} />;
  }

  if (
    activeNav === 'district-reports' &&
    (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON')
  ) {
    return <DistrictAnalyticsPanel onNavigate={onSelectNav} />;
  }

  if (activeNav === 'sessions') {
    return <SessionsPanel />;
  }

  // Stage 4: College Controller Routes
  if (user.role === 'COLLEGE_CONTROLLER') {
    if (activeNav === 'controller-teachers') {
      return <ControllerTeachersPanel currentUser={user} />;
    }
    if (activeNav === 'students') {
      return <ControllerStudentsPanel currentUser={user} />;
    }
    if (activeNav === 'controller-monitoring') {
      return <ControllerMonitoringPanel onNavigate={onSelectNav} />;
    }
    if (activeNav === 'controller-consolidation') {
      return <ControllerConsolidationPanel />;
    }
    if (activeNav === 'overview') {
      return <ControllerProfilePanel onNavigate={onSelectNav} />;
    }
  }

  // Stage 5: Teacher Portal Routes
  if (user.role === 'TEACHER') {
    if (activeNav === 'results') {
      return <TeacherPortalPanel viewMode="results" onSelectNav={onSelectNav} />;
    }
    if (activeNav === 'teacher-history') {
      return <TeacherPortalPanel viewMode="history" onSelectNav={onSelectNav} />;
    }
    if (activeNav === 'teacher-profile') {
      return <TeacherPortalPanel viewMode="profile" onSelectNav={onSelectNav} />;
    }
    if (activeNav === 'overview') {
      return <TeacherPortalPanel viewMode="overview" onSelectNav={onSelectNav} />;
    }
  }

  if (user.role === 'DISTRICT_FOCAL_PERSON') {
    return <DistrictAnalyticsPanel onNavigate={onSelectNav} />;
  }

  const m = summary?.metrics;

  const metricCards =
    user.role === 'SYSTEM_ADMIN'
      ? [
          { label: 'Registered Colleges', value: m?.collegesCount ?? 0, icon: <Building2 className="h-4 w-4" /> },
          { label: 'Active Teachers', value: m?.activeTeachersCount ?? 0, icon: <Users className="h-4 w-4" /> },
          { label: 'Active Examinations', value: m?.activeExamsCount ?? 0, icon: <ClipboardCheck className="h-4 w-4" /> },
          { label: 'Pending Reviews', value: m?.pendingCollegeSubmissions ?? 0, icon: <ShieldCheck className="h-4 w-4" /> },
        ]
      : user.role === 'COLLEGE_CONTROLLER'
        ? [
            { label: 'Enrolled Students', value: m?.studentsCount ?? 0, icon: <GraduationCap className="h-4 w-4" /> },
            { label: 'College Teachers', value: m?.activeTeachersCount ?? 0, icon: <Users className="h-4 w-4" /> },
            { label: 'Pending Teacher Results', value: m?.pendingTeacherSubmissions ?? 0, icon: <ClipboardCheck className="h-4 w-4" /> },
            { label: 'Returned Submissions', value: m?.pendingCollegeSubmissions ?? 0, icon: <FileSpreadsheet className="h-4 w-4" /> },
          ]
        : [
            { label: 'Assigned Subjects', value: m?.assignedSubjectsCount ?? 0, icon: <GraduationCap className="h-4 w-4" /> },
            { label: 'Draft Result Sheets', value: m?.draftResultsCount ?? 0, icon: <FileText className="h-4 w-4" /> },
            { label: 'Active Examinations', value: m?.activeExamsCount ?? 0, icon: <ClipboardCheck className="h-4 w-4" /> },
            { label: 'Assigned Forms', value: m?.publishedFormsCount ?? 0, icon: <FileSpreadsheet className="h-4 w-4" /> },
          ];

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-[#15803D]">{ROLE_LABELS[user.role]}</span>
              <span aria-hidden="true">·</span>
              <span>Session {summary?.activeAcademicSession || '2026-2027'}</span>
              {user.college_name ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{user.college_name}</span>
                </>
              ) : null}
            </div>
            <h2 className="mt-1.5 text-xl sm:text-2xl font-semibold text-slate-900">
              Welcome, {user.full_name}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {user.role === 'SYSTEM_ADMIN' &&
                'Configure system settings, examination policies, access controls, District colleges, academic catalogs, backups, and security audits.'}
              {user.role === 'COLLEGE_CONTROLLER' &&
                'Manage your college teachers, import student records, verify marks, and submit consolidated college results.'}
              {user.role === 'TEACHER' &&
                'View your assigned subjects and classes, enter marks or Pass/Fail results, and respond to assigned forms.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {user.role === 'SYSTEM_ADMIN' ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectNav('admin-settings')}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] transition-colors whitespace-nowrap"
                >
                  Policies &amp; Settings
                </button>
                <button
                  type="button"
                  onClick={() => onSelectNav('admin-governance')}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  Backups &amp; Audit Logs
                </button>
                <button
                  type="button"
                  onClick={() => onSelectNav('district-reports')}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  District Analytics
                </button>
                <button
                  type="button"
                  onClick={() => onSelectNav('system-backend')}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  Sheets &amp; GAS Setup
                </button>
              </>
            ) : user.role === 'COLLEGE_CONTROLLER' ? (
              <button
                type="button"
                onClick={() => onSelectNav('users-management')}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] transition-colors whitespace-nowrap"
              >
                Manage Teachers
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {metricCards.map((card) => (
          <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>{card.label}</span>
              <span className="text-[#0F294A]">{card.icon}</span>
            </div>
            <p className="mt-3 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
              {loading ? '—' : card.value}
            </p>
          </div>
        ))}
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Recent Audit Activity</h3>
            <span className="text-xs text-slate-500">Scoped to role</span>
          </div>
          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading activity...</p>
          ) : summary && summary.recentAuditLogs.length > 0 ? (
            <ul className="divide-y divide-slate-100 mt-2">
              {summary.recentAuditLogs.map((log) => (
                <li key={log.audit_id} className="py-3 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800 truncate">{log.summary}</p>
                    <p className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                      {log.action} · {log.entity_type}
                    </p>
                  </div>
                  <time className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
                    {new Date(log.timestamp).toLocaleString('en-PK', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-slate-500">No audit entries recorded yet.</p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Bell className="h-4 w-4 text-[#0F294A]" />
              Notifications
            </h3>
            <button
              type="button"
              onClick={() => onSelectNav('notifications')}
              className="text-xs font-semibold text-[#0F294A] hover:underline tabular-nums"
            >
              {summary?.metrics.unreadNotificationsCount ?? 0} unread · Open Inbox
            </button>
          </div>
          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading notifications...</p>
          ) : summary && summary.notifications.length > 0 ? (
            <ul className="divide-y divide-slate-100 mt-2">
              {summary.notifications.map((n) => (
                <li key={n.notification_id} className="py-3">
                  <p className="text-sm font-medium text-slate-800">{n.title}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{n.message}</p>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              No notifications yet. Exam deadlines, result remarks, and form assignments will
              appear here as District and College workflows begin.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
