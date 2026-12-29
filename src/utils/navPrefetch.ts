const NAV_PREFETCHERS: Record<string, () => Promise<unknown>> = {
  'system-backend': () => import('../components/admin/SystemIntegrationPanel'),
  'admin-settings': () => import('../components/admin/AdminGovernancePanels'),
  'admin-governance': () => import('../components/admin/AdminGovernancePanels'),
  forms: () => import('../components/forms/DynamicFormsPanel'),
  reports: () => import('../components/reports/ReportsAnalyticsPanel'),
  notifications: () => import('../components/notifications/NotificationCenterPanel'),
  'users-management': () => import('../components/admin/UsersManagementPanel'),
  colleges: () => import('../components/district/CollegesQuickPanel'),
  academics: () => import('../components/academics/SubjectsClassesPanel'),
  examinations: () => import('../components/district/ExaminationManagerPanel'),
  'district-reports': () => import('../components/district/DistrictAnalyticsPanel'),
  sessions: () => import('../components/auth/SessionsPanel'),
  'controller-teachers': () => import('../components/controller/ControllerTeachersPanel'),
  'controller-config': () => import('../components/controller/CollegeCurriculumConfigPanel'),
  'controller-subjects': () => import('../components/controller/ControllerSubjectsPanel'),
  students: () => import('../components/controller/ControllerStudentsPanel'),
  'controller-monitoring': () => import('../components/controller/ControllerMonitoringPanel'),
  'controller-datesheet': () => import('../components/controller/ExamDatesheetPanel'),
  'invigilation-control': () => import('../components/controller/InvigilationControlPanel'),
  'moderation-rechecking': () => import('../components/controller/ModerationRecheckingPanel'),
  'controller-consolidation': () => import('../components/controller/ControllerConsolidationPanel'),
  'gazette-dmc': () => import('../components/reports/GazetteDmcStudioPanel'),
  'result-dispatch': () => import('../components/reports/ResultDispatchStudioPanel'),
  results: () => import('../components/teacher/TeacherPortalPanel'),
  'teacher-history': () => import('../components/teacher/TeacherPortalPanel'),
  'teacher-profile': () => import('../components/teacher/TeacherPortalPanel'),
  overview: () => import('../components/controller/ControllerProfilePanel'),
};

const prefetchedNavIds = new Set<string>();

export function prefetchNavChunk(navId: string): void {
  if (prefetchedNavIds.has(navId)) return;
  const loader = NAV_PREFETCHERS[navId];
  if (!loader) return;
  prefetchedNavIds.add(navId);
  void loader().catch(() => {
    prefetchedNavIds.delete(navId);
  });
}
