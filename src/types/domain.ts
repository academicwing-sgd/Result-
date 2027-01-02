export type UserRole =
  | 'SYSTEM_ADMIN'
  | 'DISTRICT_FOCAL_PERSON'
  | 'COLLEGE_CONTROLLER'
  | 'TEACHER';

export const ROLE_LABELS: Record<UserRole, string> = {
  SYSTEM_ADMIN: 'System Administrator',
  DISTRICT_FOCAL_PERSON: 'District Focal Person',
  COLLEGE_CONTROLLER: 'College Controller',
  TEACHER: 'Teacher',
};

export const ROLE_HOME_PATHS: Record<UserRole, string> = {
  SYSTEM_ADMIN: '/admin/dashboard',
  DISTRICT_FOCAL_PERSON: '/district/dashboard',
  COLLEGE_CONTROLLER: '/controller/dashboard',
  TEACHER: '/teacher/dashboard',
};

export const WORKSHEET_NAMES = [
  'Colleges',
  'Users',
  'Teachers',
  'Subjects',
  'Classes',
  'Teacher_Assignments',
  'Students',
  'Examinations',
  'Exam_Classes',
  'Exam_Subjects',
  'Student_Exam_Registrations',
  'Result_Entries',
  'Teacher_Submissions',
  'Subject_Summary',
  'College_Summary',
  'College_Submissions',
  'District_Reviews',
  'Form_Templates',
  'Form_Fields',
  'Form_Assignments',
  'Form_Submissions',
  'Form_Responses',
  'Audit_Logs',
  'Notifications',
  'Settings',
  'Backup_Logs',
  'Import_Logs',
  'Sessions',
] as const;

export type WorksheetName = (typeof WORKSHEET_NAMES)[number];

export interface AuthUser {
  user_id: string;
  username: string;
  full_name: string;
  email: string;
  phone: string;
  role: UserRole;
  college_id: string | null;
  college_name: string | null;
  teacher_id: string | null;
  must_change_password: boolean;
  is_active: boolean;
  last_login_at: string | null;
}

export interface ManagedUserRecord {
  user_id: string;
  username: string;
  full_name: string;
  email: string;
  phone: string;
  role: UserRole;
  college_id: string | null;
  college_name: string | null;
  is_active: boolean;
  must_change_password: boolean;
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_by: string;
  created_at: string;
}

export interface CollegeRecord {
  college_id: string;
  college_code: string;
  college_name: string;
  tehsil: string;
  gender_type: 'BOYS' | 'GIRLS' | 'COED';
  sector: string;
  principal_name: string;
  contact_phone: string;
  email: string;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface SubjectRecord {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  stream: string;
  default_max_marks: number;
  default_pass_marks: number;
  grading_mode: 'MARKS' | 'PASS_FAIL';
  is_active: boolean;
  created_at: string;
}

export interface ClassRecord {
  class_id: string;
  class_code: string;
  class_name: string;
  year_level: 1 | 2;
  program_group: string;
  is_active: boolean;
  created_at: string;
}

export type ExamStatus = 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'LOCKED' | 'ARCHIVED';
export type ExamType = 'SENDUP' | 'ANNUAL_PREP' | 'MONTHLY' | 'MIDTERM';

export interface ExamClassConfig {
  exam_class_id?: string;
  exam_id?: string;
  class_id: string;
  class_name?: string;
  year_level?: number;
  is_enabled: boolean;
}

export interface ExamSubjectConfig {
  exam_subject_id?: string;
  exam_id?: string;
  class_id: string;
  class_name?: string;
  subject_id: string;
  subject_name?: string;
  subject_code?: string;
  grading_mode: 'MARKS' | 'PASS_FAIL';
  max_marks: number;
  pass_marks: number;
  is_enabled: boolean;
}

export interface ExaminationRecord {
  exam_id: string;
  exam_code: string;
  exam_title: string;
  exam_type: ExamType;
  academic_session: string;
  start_date: string;
  end_date: string;
  submission_deadline: string;
  status: ExamStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
  classes: ExamClassConfig[];
  subjects: ExamSubjectConfig[];
}

export interface SystemSettingRecord {
  setting_key: string;
  setting_value: string;
  value_type: 'STRING' | 'NUMBER' | 'BOOLEAN';
  description: string;
  updated_by: string;
  updated_at: string;
}

export interface BackupDatasetManifest {
  worksheets: number;
  colleges: number;
  users: number;
  examinations: number;
  students: number;
  result_entries: number;
  teacher_submissions: number;
  college_submissions: number;
  form_templates: number;
  form_submissions: number;
  uploaded_files: number;
  audit_logs: number;
  sha256: string;
  file_size_bytes: number;
}

export interface BackupLogRecord {
  backup_id: string;
  backup_type: 'DAILY_SCHEDULED' | 'DAILY_AUTO' | 'MANUAL' | 'PRE_RESTORE' | 'RESTORE';
  trigger_user_id: string;
  drive_file_id: string;
  drive_file_name: string;
  file_size_bytes: number;
  status: 'SUCCESS' | 'FAILED';
  notes: string;
  created_at: string;
  manifest?: BackupDatasetManifest | null;
  can_restore?: boolean;
}

export interface BackupRestoreResult {
  restored: boolean;
  restored_from_backup_id: string;
  pre_restore_backup_id: string;
  restoration_log_id: string;
  restored_at: string;
  manifest: BackupDatasetManifest;
}

export type WorkflowStatus =
  | 'DRAFT'
  | 'TEACHER_SUBMITTED'
  | 'CONTROLLER_RETURNED'
  | 'CONTROLLER_APPROVED'
  | 'DISTRICT_SUBMITTED'
  | 'DISTRICT_RETURNED'
  | 'DISTRICT_ACCEPTED';

export interface WorkflowAuditTrailItem {
  audit_id: string;
  user_id: string;
  actor_name: string;
  user_role: UserRole | 'SYSTEM';
  college_id: string | null;
  college_name: string | null;
  date: string;
  time: string;
  timestamp: string;
  action: string;
  workflow_status?: WorkflowStatus | null;
  entity_type: string;
  entity_id: string;
  remarks: string;
  summary: string;
}

export interface CollegePerformanceRow {
  rank: number;
  college_id: string;
  college_code: string;
  college_name: string;
  tehsil: string;
  gender_type: string;
  is_active: boolean;
  teachers_count: number;
  students_count: number;
  submission_id: string | null;
  submission_status: 'NOT_SUBMITTED' | 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'APPROVED';
  workflow_status?: 'NOT_SUBMITTED' | WorkflowStatus;
  version_no?: number;
  report_date: string | null;
  submitted_at: string | null;
  reviewed_at?: string | null;
  controller_note: string | null;
  district_remarks?: string | null;
  total_candidates: number;
  unique_registered_students?: number;
  total_appeared: number;
  total_absent: number;
  total_passed: number;
  total_failed: number;
  pass_percentage: number;
}

export interface SubjectPerformanceRow {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  class_name: string;
  year_level: number;
  total_registered: number;
  appeared: number;
  absent: number;
  passed: number;
  failed: number;
  pass_percentage: number;
  colleges_reported: number;
}

export interface YearComparisonRow {
  year_level: 1 | 2;
  label: string;
  colleges_reported: number;
  total_candidates: number;
  unique_registered_students?: number;
  total_appeared: number;
  total_absent: number;
  total_passed: number;
  total_failed: number;
  pass_percentage: number;
}

export interface DistrictSubmissionHistoryRow {
  college_submission_id: string;
  exam_id: string;
  exam_title: string;
  exam_code: string;
  college_id: string;
  college_code: string;
  college_name: string;
  tehsil: string;
  report_date: string;
  submitted_by: string;
  submitted_by_name: string;
  submitted_at: string;
  status: 'SUBMITTED' | 'APPROVED' | 'RETURNED';
  workflow_status: 'DISTRICT_SUBMITTED' | 'DISTRICT_RETURNED' | 'DISTRICT_ACCEPTED';
  controller_note: string;
  district_remarks: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  version_no: number;
  unique_registered_students: number;
  pass_percentage: number;
}

export interface DistrictAnalyticsReport {
  selected_exam_id: string | null;
  selected_exam_title: string | null;
  active_academic_session: string;
  summary: {
    total_colleges: number;
    active_colleges: number;
    total_teachers: number;
    total_students: number;
    active_examinations: number;
    submitted_colleges: number;
    pending_review_submissions: number;
    approved_submissions: number;
    returned_submissions: number;
    not_submitted_colleges: number;
    district_pass_percentage: number;
  };
  college_rankings: CollegePerformanceRow[];
  subject_performance: SubjectPerformanceRow[];
  year_comparison: YearComparisonRow[];
  submission_history?: DistrictSubmissionHistoryRow[];
  notifications: NotificationItem[];
}

export interface SessionInfo {
  session_id: string;
  user_id: string;
  role: UserRole;
  college_id: string | null;
  user_agent: string;
  issued_at: string;
  last_activity_at: string;
  expires_at: string;
  revoked: boolean;
}

export interface BootstrapStatus {
  needsAdminSetup: boolean;
  backendMode: 'GAS_GOOGLE_SHEETS' | 'LOCAL_SQLITE_MIRROR';
  gasConfigured: boolean;
  spreadsheetConfigured: boolean;
  worksheetCount: number;
}

export interface DashboardSummary {
  role: UserRole;
  backendMode: 'GAS_GOOGLE_SHEETS' | 'LOCAL_SQLITE_MIRROR';
  activeAcademicSession: string;
  metrics: {
    collegesCount: number;
    activeTeachersCount: number;
    studentsCount: number;
    activeExamsCount: number;
    pendingTeacherSubmissions: number;
    pendingCollegeSubmissions: number;
    publishedFormsCount: number;
    unreadNotificationsCount: number;
    assignedSubjectsCount: number;
    draftResultsCount: number;
  };
  recentAuditLogs: AuditLogItem[];
  notifications: NotificationItem[];
}

export interface AuditLogItem {
  audit_id: string;
  timestamp: string;
  actor_user_id: string;
  actor_role: UserRole | 'SYSTEM';
  actor_college_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
}

export interface NotificationItem {
  notification_id: string;
  recipient_user_id?: string | null;
  recipient_role?: string | null;
  college_id?: string | null;
  title: string;
  message: string;
  category: 'RESULT' | 'FORM' | 'SYSTEM';
  reference_id: string;
  is_read: boolean;
  created_at: string;
}

export interface NotificationFeedResponse {
  items: NotificationItem[];
  unread_count: number;
  total_count: number;
}

export interface SecurityStatusResponse {
  active_sessions_count: number;
  locked_accounts_count: number;
  must_change_password_count: number;
  total_audit_logs: number;
  total_backups: number;
  last_backup_at: string | null;
  last_daily_auto_backup_at: string | null;
  last_restore_at: string | null;
  auto_daily_backup_enabled: boolean;
  backup_retention_days: number;
  max_upload_mb: number;
  session_ttl_minutes: number;
  session_idle_minutes: number;
  in_app_notifications_enabled: boolean;
  future_email_notifications_enabled: boolean;
  future_whatsapp_notifications_enabled: boolean;
  protections: Array<{
    code: string;
    label: string;
    detail: string;
  }>;
}

export interface GasStatusInfo {
  gasConfigured: boolean;
  spreadsheetConfigured: boolean;
  driveFolderConfigured: boolean;
  backendMode: 'GAS_GOOGLE_SHEETS' | 'LOCAL_SQLITE_MIRROR';
  gasReachable: boolean;
  gasVersion?: string | null;
  gasMessage: string;
  worksheets: readonly string[];
}

// Stage 4: College Controller Types
export interface CollegeProfileResponse {
  college: CollegeRecord & { district: string };
  controller: {
    user_id: string;
    username: string;
    full_name: string;
    email: string;
    phone: string;
    last_login_at: string | null;
  };
  stats: {
    active_teachers: number;
    total_teachers: number;
    active_assignments: number;
    active_students: number;
    active_examinations: number;
    pending_teacher_reviews: number;
  };
  active_academic_session: string;
}

export interface CollegeBrandingAssets {
  college_id: string;
  logo_data_url: string | null;
  controller_signature_data_url: string | null;
  principal_signature_data_url: string | null;
  updated_at: string | null;
}

export interface ControllerTeacherAssignmentSummary {
  assignment_id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  academic_session: string;
  section_name: string;
  student_count?: number;
  is_active: boolean;
}

export interface ControllerTeacherRecord {
  teacher_id: string;
  user_id: string;
  college_id: string;
  username: string;
  full_name: string;
  email: string;
  phone: string;
  employee_code: string;
  designation: string;
  department: string;
  qualification: string;
  is_active: boolean;
  must_change_password: boolean;
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  assignments: ControllerTeacherAssignmentSummary[];
  recent_submissions_count: number;
  submitted_count: number;
}

export interface TeacherActivityResponse {
  teacher: ControllerTeacherRecord;
  audit_logs: AuditLogItem[];
  submissions: Array<{
    submission_id: string;
    exam_id: string;
    exam_title: string;
    class_name: string;
    subject_name: string;
    status: string;
    pass_percentage: number;
    submitted_at: string | null;
    updated_at: string;
  }>;
}

export interface TeacherAssignmentRecord {
  assignment_id: string;
  college_id: string;
  teacher_id: string;
  teacher_name: string;
  teacher_username: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  class_id: string;
  class_code: string;
  class_name: string;
  year_level: 1 | 2;
  academic_session: string;
  section_name: string;
  assigned_by: string;
  is_active: boolean;
  created_at: string;
}

export interface StudentRecord {
  student_id: string;
  college_id: string;
  roll_no: string;
  registration_no: string;
  student_name: string;
  father_name: string;
  class_id: string;
  class_code: string;
  class_name: string;
  year_level: 1 | 2;
  section_name: string;
  enrolled_subject_ids: string[];
  admission_year: string;
  is_active: boolean;
  import_batch_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImportLogRecord {
  import_batch_id: string;
  college_id: string;
  uploaded_by: string;
  file_name: string;
  total_rows: number;
  inserted_rows: number;
  updated_rows: number;
  failed_rows: number;
  error_report_json: string;
  created_at: string;
}

export interface StudentImportRowInput {
  row_index: number;
  roll_no: string;
  registration_no?: string;
  student_name: string;
  father_name?: string;
  class_id: string;
  section_name?: string;
  enrolled_subject_ids?: string[];
  admission_year?: string;
}

export type TeacherSubmissionStatus = 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'APPROVED';

export interface ControllerMonitoringRow {
  assignment_id: string;
  submission_id: string | null;
  exam_id: string;
  teacher_id: string;
  teacher_name: string;
  teacher_username: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  academic_session: string;
  section_name: string;
  status: TeacherSubmissionStatus;
  workflow_status?: WorkflowStatus;
  total_students: number;
  appeared_count: number;
  absent_count: number;
  passed_count: number;
  failed_count: number;
  pass_percentage: number;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  controller_remarks: string;
  version_no: number;
  updated_at: string | null;
}

export interface ResultEntryDetailRow {
  result_id: string;
  student_id: string;
  roll_no: string;
  student_name: string;
  father_name: string;
  marks_obtained: number | null;
  max_marks: number;
  pass_marks: number;
  is_absent: boolean;
  computed_status: 'PASS' | 'FAIL' | 'ABSENT';
  teacher_remark: string;
  updated_at: string;
}

export interface ConsolidationSubjectRow {
  subject_summary_id: string;
  teacher_submission_id?: string | null;
  class_id: string;
  class_code: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  teacher_id: string;
  teacher_name: string;
  total_registered: number;
  appeared: number;
  absent: number;
  passed: number;
  failed: number;
  pass_percentage: number;
  approval_status: string;
  teacher_submission_status?: WorkflowStatus;
  computed_at: string;
}

export interface ConsolidationSubjectStatusRow {
  assignment_id: string;
  teacher_submission_id: string | null;
  class_id: string;
  class_code: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  teacher_id: string;
  teacher_name: string;
  total_registered: number;
  appeared: number;
  absent: number;
  passed: number;
  failed: number;
  pass_percentage: number;
  status: TeacherSubmissionStatus;
  workflow_status: WorkflowStatus;
  included_in_consolidation: boolean;
  exclusion_reason: string | null;
  controller_remarks: string;
  updated_at: string | null;
}

export interface ConsolidationYearSummary {
  year_level: 1 | 2;
  label: string;
  approved_subjects_count: number;
  total_assigned_subjects?: number;
  total_candidates: number;
  unique_registered_students: number;
  total_appeared: number;
  total_absent: number;
  total_passed: number;
  total_failed: number;
  pass_percentage: number;
}

export interface CollegeSubmissionRecord {
  college_submission_id: string;
  exam_id: string;
  college_id: string;
  college_summary_id: string;
  report_date: string;
  submitted_by: string;
  submitted_at: string;
  status: 'SUBMITTED' | 'APPROVED' | 'RETURNED';
  workflow_status?: 'DISTRICT_SUBMITTED' | 'DISTRICT_RETURNED' | 'DISTRICT_ACCEPTED';
  controller_note: string;
  district_remarks?: string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  version_no: number;
}

export interface DistrictReviewRecord {
  review_id: string;
  college_submission_id: string;
  exam_id: string;
  college_id: string;
  reviewer_user_id: string;
  reviewer_name?: string;
  decision: 'APPROVED' | 'RETURNED';
  workflow_status?: 'DISTRICT_ACCEPTED' | 'DISTRICT_RETURNED';
  remarks: string;
  reviewed_at: string;
}

export interface CollegeConsolidationReport {
  exam: {
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    status: ExamStatus;
    submission_deadline: string;
  } | null;
  college: {
    college_id: string;
    college_code: string;
    college_name: string;
    tehsil: string;
    district: string;
    principal_name: string;
  };
  first_year_subjects: ConsolidationSubjectRow[];
  second_year_subjects: ConsolidationSubjectRow[];
  subject_statuses?: ConsolidationSubjectStatusRow[];
  year_summaries: ConsolidationYearSummary[];
  overall: {
    approved_subjects_count: number;
    total_assigned_subjects: number;
    pending_teacher_submissions: number;
    total_candidates: number;
    unique_registered_students: number;
    first_year_registered_students: number;
    second_year_registered_students: number;
    total_appeared: number;
    total_absent: number;
    total_passed: number;
    total_failed: number;
    pass_percentage: number;
  };
  workflow_status?: 'NOT_SUBMITTED' | WorkflowStatus;
  can_submit: boolean;
  blocking_reason: string | null;
  latest_submission: CollegeSubmissionRecord | null;
  submission_history: CollegeSubmissionRecord[];
  district_reviews: DistrictReviewRecord[];
  audit_trail?: WorkflowAuditTrailItem[];
}

export interface DistrictSubmissionDetailResponse {
  submission: CollegeSubmissionRecord & {
    submitted_by_name: string;
    workflow_status: 'DISTRICT_SUBMITTED' | 'DISTRICT_RETURNED' | 'DISTRICT_ACCEPTED';
    is_historical_snapshot: boolean;
  };
  report: CollegeConsolidationReport;
  audit_trail: WorkflowAuditTrailItem[];
}

// Stage 5: Teacher Portal Types
export interface TeacherPortalProfile {
  teacher_id: string;
  user_id: string;
  college_id: string;
  college_code: string;
  college_name: string;
  tehsil: string;
  username: string;
  full_name: string;
  email: string;
  phone: string;
  employee_code: string;
  designation: string;
  department: string;
  qualification: string;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  assigned_classes: Array<{
    class_id: string;
    class_code: string;
    class_name: string;
    year_level: 1 | 2;
  }>;
  assigned_subjects: Array<{
    subject_id: string;
    subject_code: string;
    subject_name: string;
  }>;
  inactive_assignments_count?: number;
  assignments: ControllerTeacherAssignmentSummary[];
}

export interface TeacherDashboardSheetItem {
  assignment_id: string;
  exam_id: string;
  exam_code: string;
  exam_title: string;
  exam_type: string;
  exam_status: ExamStatus;
  submission_deadline: string;
  academic_session: string;
  class_id: string;
  class_code: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  section_name: string;
  grading_mode: 'MARKS' | 'PASS_FAIL';
  max_marks: number;
  pass_marks: number;
  student_count: number;
  submission_id: string | null;
  status: TeacherSubmissionStatus;
  workflow_status?: WorkflowStatus;
  total_students: number;
  entered_count: number;
  appeared_count: number;
  absent_count: number;
  passed_count: number;
  failed_count: number;
  pass_percentage: number;
  submitted_at: string | null;
  reviewed_at: string | null;
  controller_remarks: string;
  version_no: number;
  updated_at: string | null;
  is_readonly: boolean;
  readonly_reason: string | null;
}

export interface TeacherDashboardResponse {
  profile: TeacherPortalProfile;
  metrics: {
    total_assigned_classes: number;
    total_assigned_subjects: number;
    active_examinations: number;
    pending_entries: number;
    submitted_results: number;
    returned_results: number;
    approved_results: number;
  };
  active_exams: Array<{
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    start_date: string;
    end_date: string;
    submission_deadline: string;
    status: ExamStatus;
  }>;
  previous_exams: Array<{
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    start_date: string;
    end_date: string;
    submission_deadline: string;
    status: ExamStatus;
  }>;
  active_sheets: TeacherDashboardSheetItem[];
  history_submissions: TeacherDashboardSheetItem[];
  notifications: NotificationItem[];
}

export interface TeacherMarkSheetStudentRow {
  student_id: string;
  roll_no: string;
  registration_no: string;
  student_name: string;
  father_name: string;
  section_name: string;
  result_id: string | null;
  marks_obtained: number | null;
  is_absent: boolean;
  computed_status: 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING';
  teacher_remark: string;
  updated_at: string | null;
}

export interface TeacherMarkSheetResponse {
  exam: {
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    status: ExamStatus;
    submission_deadline: string;
  };
  assignment: {
    assignment_id: string;
    teacher_id: string;
    college_id: string;
    class_id: string;
    class_code: string;
    class_name: string;
    year_level: 1 | 2;
    subject_id: string;
    subject_code: string;
    subject_name: string;
    section_name: string;
  };
  config: {
    grading_mode: 'MARKS' | 'PASS_FAIL';
    max_marks: number;
    pass_marks: number;
  };
  submission: {
    submission_id: string | null;
    status: TeacherSubmissionStatus;
    workflow_status?: WorkflowStatus;
    submitted_at: string | null;
    reviewed_at: string | null;
    controller_remarks: string;
    version_no: number;
    is_readonly: boolean;
    readonly_reason: string | null;
  };
  stats: {
    total_students: number;
    entered_count: number;
    appeared_count: number;
    absent_count: number;
    passed_count: number;
    failed_count: number;
    pass_percentage: number;
  };
  students: TeacherMarkSheetStudentRow[];
}

export interface TeacherMarkEntryInput {
  student_id: string;
  marks_obtained?: number | null;
  is_absent?: boolean;
  result_status?: 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING';
  teacher_remark?: string;
}

// Stage 7: Dynamic Form Builder & Data Collection Types
export type FormScopeLevel = 'DISTRICT' | 'COLLEGE';
export type FormStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED';
export type FormSubmissionStatus = 'DRAFT' | 'SUBMITTED';

export type FormFieldType =
  | 'SHORT_TEXT'
  | 'LONG_TEXT'
  | 'NUMBER'
  | 'DATE'
  | 'TIME'
  | 'DATETIME'
  | 'DROPDOWN'
  | 'SINGLE_CHOICE'
  | 'MULTIPLE_CHOICE'
  | 'CHECKBOX'
  | 'YES_NO'
  | 'EMAIL'
  | 'MOBILE'
  | 'FILE_UPLOAD'
  | 'IMAGE_UPLOAD'
  | 'COLLEGE_SELECT'
  | 'TEACHER_SELECT'
  | 'SUBJECT_SELECT'
  | 'CLASS_SELECT'
  | 'INSTRUCTIONS'
  | 'SECTION_HEADING';

export type FormConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_empty'
  | 'empty'
  | 'gt'
  | 'lt';

export interface FormConditionRule {
  source_field_key: string;
  operator: FormConditionOperator;
  value?: string;
}

export interface FormFieldConditionalConfig {
  visibility_match?: 'ALL' | 'ANY';
  visibility_rules?: FormConditionRule[];
  required_match?: 'ALL' | 'ANY';
  required_rules?: FormConditionRule[];
}

export interface FormFieldValidationConfig {
  default_value?: string | number | boolean | string[];
  min_value?: number | null;
  max_value?: number | null;
  min_length?: number | null;
  max_length?: number | null;
  pattern?: string;
  pattern_message?: string;
  allowed_extensions?: string[];
  max_file_mb?: number | null;
}

export interface FormSectionConfig {
  section_id: string;
  title: string;
  description?: string;
  order: number;
  is_repeatable?: boolean;
  max_repeats?: number;
}

export interface FormFieldConfig {
  field_id: string;
  form_id?: string;
  section_id: string;
  field_order: number;
  field_key: string;
  label: string;
  field_type: FormFieldType;
  placeholder?: string;
  help_text?: string;
  default_value?: string;
  is_required: boolean;
  options: string[];
  validation: FormFieldValidationConfig;
  conditional: FormFieldConditionalConfig;
  created_at?: string;
}

export interface FormAssignmentConfig {
  form_assignment_id?: string;
  form_id?: string;
  target_type: 'ALL_COLLEGES' | 'COLLEGES' | 'ALL_COLLEGE_TEACHERS' | 'USERS';
  target_college_id?: string | null;
  target_user_id?: string | null;
  status?: 'ACTIVE' | 'REVOKED';
  assigned_by?: string;
  assigned_at?: string;
}

export interface FormVersionSnapshot {
  version: number;
  published_at: string;
  published_by: string;
  title: string;
  sections: FormSectionConfig[];
  fields: FormFieldConfig[];
}

export interface FormTemplateRecord {
  form_id: string;
  title: string;
  description: string;
  instructions: string;
  scope_level: FormScopeLevel;
  owner_role: UserRole;
  owner_college_id: string | null;
  owner_college_name?: string | null;
  created_by: string;
  created_by_name?: string;
  status: FormStatus;
  is_mandatory: boolean;
  allow_multiple_submissions: boolean;
  allow_edit_before_deadline: boolean;
  is_multipage: boolean;
  version: number;
  sections: FormSectionConfig[];
  fields: FormFieldConfig[];
  assignments: FormAssignmentConfig[];
  version_history: FormVersionSnapshot[];
  deadline_at: string | null;
  published_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  // Computed per-caller contextual metadata
  can_manage?: boolean;
  is_assigned_to_me?: boolean;
  my_submissions_count?: number;
  my_latest_submission?: {
    form_submission_id: string;
    status: FormSubmissionStatus;
    submitted_at: string | null;
    updated_at: string;
    form_version: number;
  } | null;
  total_assigned?: number;
  total_submitted?: number;
  submission_percentage?: number;
}

export interface FormUploadedFileInfo {
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
}

export interface FormSubmissionAnswerItem {
  field_id: string;
  field_key: string;
  label?: string;
  field_type?: FormFieldType;
  value_text: string;
  value_json: unknown;
  drive_file_id: string | null;
  drive_file_name: string | null;
}

export interface FormSubmissionRecord {
  form_submission_id: string;
  form_id: string;
  submitted_by_user_id: string;
  submitted_by_name: string;
  submitted_by_username: string;
  submitted_by_role: UserRole;
  college_id: string | null;
  college_code: string | null;
  college_name: string | null;
  status: FormSubmissionStatus;
  form_version: number;
  submitted_at: string | null;
  updated_at: string;
  can_edit?: boolean;
  answers: Record<string, FormSubmissionAnswerItem>;
  schema_snapshot?: {
    version: number;
    sections: FormSectionConfig[];
    fields: FormFieldConfig[];
  } | null;
}

export interface FormQuestionSummary {
  field_id: string;
  field_key: string;
  label: string;
  field_type: FormFieldType;
  response_count: number;
  option_counts?: Array<{ option: string; count: number; percentage: number }>;
  numeric_stats?: { min: number; max: number; avg: number; count: number } | null;
  sample_values?: string[];
}

export interface FormCollegeResponseStat {
  college_id: string;
  college_code: string;
  college_name: string;
  tehsil: string;
  submitted_count: number;
  draft_count: number;
  status: 'SUBMITTED' | 'DRAFT' | 'PENDING';
  last_submitted_at: string | null;
}

export interface FormAnalyticsSummary {
  total_assigned: number;
  total_submitted: number;
  total_drafts: number;
  total_pending: number;
  submission_percentage: number;
  college_stats: FormCollegeResponseStat[];
  question_summaries: FormQuestionSummary[];
}

export interface FormResponsesListResponse {
  form: FormTemplateRecord;
  analytics: FormAnalyticsSummary;
  submissions: FormSubmissionRecord[];
}

export interface FormBuilderCatalogs {
  colleges: Array<{ college_id: string; college_code: string; college_name: string; tehsil: string }>;
  teachers: Array<{ user_id: string; teacher_id: string; full_name: string; username: string; college_id: string; designation: string }>;
  subjects: Array<{ subject_id: string; subject_code: string; subject_name: string }>;
  classes: Array<{ class_id: string; class_code: string; class_name: string; year_level: number }>;
}

// Stage 8: Reporting & Analytics Types
export interface AnalyticsReportFilterInput {
  exam_id?: string;
  college_id?: string;
  tehsil?: string;
  class_id?: string;
  subject_id?: string;
  teacher_id?: string;
  status?: string;
  date_from?: string;
  date_to?: string;
}

export interface AnalyticsFilterOptions {
  exams: Array<{
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    status: ExamStatus;
  }>;
  colleges: Array<{
    college_id: string;
    college_code: string;
    college_name: string;
    tehsil: string;
  }>;
  tehsils: string[];
  classes: Array<{
    class_id: string;
    class_code: string;
    class_name: string;
    year_level: 1 | 2;
  }>;
  subjects: Array<{
    subject_id: string;
    subject_code: string;
    subject_name: string;
  }>;
  teachers: Array<{
    teacher_id: string;
    user_id: string;
    full_name: string;
    college_id: string;
    designation: string;
  }>;
  statuses: string[];
}

export interface AnalyticsSubjectPerformanceRow {
  exam_id: string;
  exam_title: string;
  college_id: string;
  college_name: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  teacher_id: string;
  teacher_name: string;
  submission_id: string | null;
  workflow_status: string;
  total_students: number;
  appeared: number;
  absent: number;
  passed: number;
  failed: number;
  pass_percentage: number;
  average_marks: number | null;
  highest_marks: number | null;
  lowest_marks: number | null;
  submitted_at: string | null;
  version_no: number;
  remarks: string;
}

export interface AnalyticsStudentResultRow {
  result_id: string;
  exam_id: string;
  exam_title: string;
  college_id: string;
  college_name: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  teacher_id: string;
  teacher_name: string;
  student_id: string;
  roll_no: string;
  student_name: string;
  father_name: string;
  marks_obtained: number | null;
  original_marks?: number | null;
  grace_marks?: number;
  has_grace_marks?: boolean;
  max_marks: number;
  pass_marks: number;
  is_absent: boolean;
  computed_status: 'PASS' | 'FAIL' | 'ABSENT';
  teacher_remark: string;
  submission_status: string;
  updated_at: string;
}

export interface AnalyticsTeacherProgressRow {
  assignment_id: string;
  teacher_id: string;
  teacher_name: string;
  designation: string;
  college_id: string;
  college_name: string;
  exam_id: string;
  exam_title: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  submission_id: string | null;
  workflow_status: string;
  total_students: number;
  appeared: number;
  absent: number;
  passed: number;
  failed: number;
  pass_percentage: number;
  submitted_at: string | null;
  reviewed_at: string | null;
  remarks: string;
  version_no: number;
}

export interface AnalyticsCollegePerformanceRow {
  rank: number;
  college_id: string;
  college_code: string;
  college_name: string;
  tehsil: string;
  unique_registered_students: number;
  first_year_students: number;
  second_year_students: number;
  appeared: number;
  absent: number;
  passed: number;
  failed: number;
  pass_percentage: number;
  approved_subjects: number;
  total_assigned_subjects: number;
  district_status: string;
  submission_ref: string | null;
  submitted_at: string | null;
}

export interface AnalyticsYearComparison {
  first_year: {
    label: string;
    unique_students: number;
    subject_entries: number;
    appeared: number;
    absent: number;
    passed: number;
    failed: number;
    pass_percentage: number;
  };
  second_year: {
    label: string;
    unique_students: number;
    subject_entries: number;
    appeared: number;
    absent: number;
    passed: number;
    failed: number;
    pass_percentage: number;
  };
  by_subject: Array<{
    subject_id: string;
    subject_name: string;
    subject_code: string;
    first_year_pass_pct: number;
    second_year_pass_pct: number;
    first_year_appeared: number;
    second_year_appeared: number;
  }>;
}

export interface AnalyticsExamHistoryRow {
  exam_id: string;
  exam_code: string;
  exam_title: string;
  exam_type: string;
  academic_session: string;
  status: ExamStatus;
  start_date: string;
  end_date: string;
  submission_deadline: string;
  colleges_submitted: number;
  colleges_accepted: number;
  colleges_returned: number;
  total_appeared: number;
  total_passed: number;
  pass_percentage: number;
}

export interface AnalyticsFormReportRow {
  form_id: string;
  title: string;
  scope_level: FormScopeLevel;
  owner_college_id: string | null;
  owner_college_name: string | null;
  status: FormStatus;
  is_mandatory: boolean;
  deadline_at: string | null;
  total_assigned: number;
  total_submitted: number;
  total_drafts: number;
  total_pending: number;
  completion_percentage: number;
  last_submitted_at: string | null;
}

export interface AnalyticsPendingItemRow {
  item_type: 'RESULT_SHEET' | 'DYNAMIC_FORM';
  reference_id: string;
  title: string;
  context: string;
  assigned_to: string;
  college_name: string;
  status: string;
  deadline: string | null;
}

export interface ComprehensiveAnalyticsReport {
  scope: 'TEACHER' | 'COLLEGE' | 'DISTRICT';
  generated_at: string;
  viewer: {
    user_id: string;
    full_name: string;
    role: UserRole;
    college_id: string | null;
    college_name: string | null;
    teacher_id: string | null;
  };
  applied_filters: AnalyticsReportFilterInput;
  selected_exam: {
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    status: ExamStatus;
  } | null;
  filter_options: AnalyticsFilterOptions;
  kpis: {
    unique_students: number;
    total_appeared: number;
    total_absent: number;
    total_passed: number;
    total_failed: number;
    pass_percentage: number;
    total_submissions: number;
    approved_or_accepted: number;
    pending_count: number;
    forms_completion_percentage: number;
  };
  year_comparison: AnalyticsYearComparison;
  subject_performance: AnalyticsSubjectPerformanceRow[];
  first_year_subjects: AnalyticsSubjectPerformanceRow[];
  second_year_subjects: AnalyticsSubjectPerformanceRow[];
  student_results: AnalyticsStudentResultRow[];
  teacher_progress: AnalyticsTeacherProgressRow[];
  college_performance: AnalyticsCollegePerformanceRow[];
  exam_history: AnalyticsExamHistoryRow[];
  form_reports: AnalyticsFormReportRow[];
  pending_items: AnalyticsPendingItemRow[];
}

// Public Student Result Lookup Portal
export interface PublicResultMetaResponse {
  exams: Array<{
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    status: ExamStatus;
    published_colleges_count: number;
  }>;
  colleges: Array<{
    college_id: string;
    college_code: string;
    college_name: string;
    tehsil: string;
    result_access_code_configured?: boolean;
  }>;
  classes?: Array<{
    class_id: string;
    class_code: string;
    class_name: string;
    year_level: 1 | 2;
  }>;
}

export interface CollegeResultAccessCodeResponse {
  college_id: string;
  access_code: string;
  is_configured: boolean;
  updated_at: string | null;
}

export type DispatchDeliveryStatus = 'NOT_OPENED' | 'CHAT_OPENED' | 'CONFIRMED_SENT';

export interface CollegeWhatsappNumberResponse {
  college_id: string;
  whatsapp_number: string;
  normalized_wa_digits: string;
  is_configured: boolean;
  updated_at: string | null;
}

export interface DispatchStateEntry {
  student_id: string;
  wa_status: DispatchDeliveryStatus;
  sms_status: DispatchDeliveryStatus;
  wa_opened_at: string | null;
  wa_confirmed_at: string | null;
  sms_opened_at: string | null;
  sms_confirmed_at: string | null;
  updated_at: string | null;
}

export interface DispatchStateResponse {
  college_id: string;
  exam_id: string;
  phones: Record<string, string>;
  statuses: Record<string, DispatchStateEntry>;
}

export interface PublicResultCandidateMatch {
  student_id: string;
  roll_no: string;
  registration_no: string;
  student_name: string;
  father_name: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  section_name: string;
  subjects_count: number;
}

export interface PublicResultMultipleMatchesResponse {
  multiple_matches: true;
  matches: PublicResultCandidateMatch[];
}

export interface PublicResultSubjectRow {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  max_marks: number;
  pass_marks: number;
  marks_obtained: number | null;
  original_marks?: number | null;
  grace_marks?: number;
  has_grace_marks?: boolean;
  is_absent: boolean;
  computed_status: 'PASS' | 'FAIL' | 'ABSENT';
}

export interface PublicStudentResultLookupResponse {
  multiple_matches?: false;
  exam: {
    exam_id: string;
    exam_code: string;
    exam_title: string;
    exam_type: string;
    academic_session: string;
    status: ExamStatus;
  };
  college: {
    college_id: string;
    college_code: string;
    college_name: string;
    tehsil: string;
  };
  student: {
    student_id: string;
    roll_no: string;
    registration_no: string;
    student_name: string;
    father_name: string;
    class_id: string;
    class_name: string;
    year_level: 1 | 2;
    section_name: string;
  };
  verification: {
    district_accepted: boolean;
    controller_approved_subjects: number;
    verified_label: string;
    verified_at: string | null;
  };
  summary: {
    subjects_count: number;
    total_max_marks: number;
    total_obtained_marks: number;
    percentage: number;
    grade: string;
    passed_count: number;
    failed_count: number;
    absent_count: number;
    overall_status: 'PASS' | 'FAIL' | 'ABSENT';
  };
  subjects: PublicResultSubjectRow[];
}

// Student Class Promotion & Rollover
export interface StudentPromoteResult {
  mode: 'PROMOTE' | 'ARCHIVE';
  source_class_id: string;
  target_class_id: string | null;
  promoted_count: number;
  archived_count: number;
  excluded_count: number;
  skipped_conflicts: Array<{ roll_no: string; student_name: string; reason: string }>;
}

export interface StudentDeleteResult {
  deleted: boolean;
  student_id: string;
  roll_no: string;
  student_name: string;
  removed_registrations_count: number;
}

export interface StudentBulkDeleteResult {
  mode: 'SELECTED' | 'ALL';
  total_targeted: number;
  deleted_count: number;
  skipped_with_results_count: number;
  skipped_roll_nos: string[];
  removed_registrations_count: number;
}

// Teacher Bulk Import
export interface TeacherBulkImportRowInput {
  username: string;
  full_name: string;
  password?: string;
  email?: string;
  phone?: string;
  employee_code?: string;
  designation?: string;
  department?: string;
  qualification?: string;
  class_name?: string;
  subject_code?: string;
  section_name?: string;
}

export interface TeacherBulkImportResult {
  total_rows: number;
  created_count: number;
  assigned_count: number;
  skipped_count: number;
  errors: Array<{ row_index: number; username: string; reason: string }>;
}

// Multi-Exam Student Progress Comparison
export interface StudentProgressExamCell {
  exam_id: string;
  exam_code: string;
  exam_title: string;
  subjects_count: number;
  obtained_marks: number;
  max_marks: number;
  percentage: number;
  overall_status: 'PASS' | 'FAIL' | 'ABSENT';
}

export interface StudentProgressRow {
  student_id: string;
  roll_no: string;
  student_name: string;
  father_name: string;
  college_id: string;
  college_name: string;
  class_id: string;
  class_name: string;
  year_level: 1 | 2;
  exams: Record<string, StudentProgressExamCell>;
  latest_percentage: number | null;
  previous_percentage: number | null;
  delta_percentage: number | null;
  trend: 'UP' | 'DOWN' | 'FLAT' | 'SINGLE';
}

export interface StudentProgressComparisonResponse {
  exams: Array<{
    exam_id: string;
    exam_code: string;
    exam_title: string;
    academic_session: string;
    created_at: string;
    average_percentage: number;
    appeared_students: number;
  }>;
  classes: Array<{ class_id: string; class_name: string; year_level: 1 | 2 }>;
  students: StudentProgressRow[];
}

export type AcademicYearLevel = 1 | 2;

export type AcademicSchemeStreamKey =
  | 'FSC_PRE_MED'
  | 'FSC_PRE_ENG'
  | 'ICS'
  | 'FA_IT'
  | 'FA'
  | 'OTHER';

export interface AcademicSchemeGroup {
  key: string;
  year_level: AcademicYearLevel;
  stream_key: AcademicSchemeStreamKey;
  label: string;
  class_ids: string[];
  subject_ids: string[];
}

export interface AcademicSchemeState {
  version: number;
  groups: Record<string, AcademicSchemeGroup>;
  is_locked: boolean;
  locked_at: string | null;
  locked_by: string | null;
  locked_by_name: string | null;
  updated_at: string | null;
  updated_by: string | null;
  updated_by_name: string | null;
}





