/**
 * Central Configuration and 28-Worksheet Schema Definitions
 * Higher Education Department (HED) Academic Wing, District Sargodha
 * College Examination & Result Management System
 */

const CONFIG = {
  PROP_SPREADSHEET_ID: 'SPREADSHEET_ID',
  PROP_DRIVE_ROOT_FOLDER_ID: 'DRIVE_ROOT_FOLDER_ID',
  PROP_GATEWAY_SECRET: 'GAS_SHARED_SECRET',
  PROP_PASSWORD_PEPPER: 'PASSWORD_PEPPER',
  SESSION_ABSOLUTE_TTL_MS: 8 * 60 * 60 * 1000,
  SESSION_IDLE_TTL_MS: 60 * 60 * 1000,
  MAX_FAILED_LOGINS: 5,
  LOCKOUT_DURATION_MS: 15 * 60 * 1000,
  PBKDF2_ITERATIONS: 4000,
  SIGNATURE_MAX_SKEW_MS: 5 * 60 * 1000,
  NONCE_CACHE_TTL_SEC: 360
};

const SHEET_SCHEMAS = {
  Colleges: [
    'college_id', 'college_code', 'college_name', 'tehsil', 'gender_type',
    'sector', 'principal_name', 'contact_phone', 'email', 'is_active',
    'created_at', 'updated_at'
  ],
  Users: [
    'user_id', 'username', 'password_hash', 'full_name', 'email', 'phone',
    'role', 'college_id', 'is_active', 'must_change_password', 'failed_attempts',
    'locked_until', 'last_login_at', 'created_by', 'created_at', 'updated_at'
  ],
  Teachers: [
    'teacher_id', 'user_id', 'college_id', 'employee_code', 'cnic_last4',
    'designation', 'department', 'phone', 'qualification', 'is_active',
    'created_at', 'updated_at'
  ],
  Subjects: [
    'subject_id', 'subject_code', 'subject_name', 'stream',
    'default_max_marks', 'default_pass_marks', 'grading_mode',
    'is_active', 'created_at'
  ],
  Classes: [
    'class_id', 'class_code', 'class_name', 'year_level',
    'program_group', 'is_active', 'created_at'
  ],
  Teacher_Assignments: [
    'assignment_id', 'college_id', 'teacher_id', 'subject_id', 'class_id',
    'academic_session', 'section_name', 'assigned_by', 'is_active', 'created_at'
  ],
  Students: [
    'student_id', 'college_id', 'roll_no', 'registration_no', 'student_name',
    'father_name', 'class_id', 'section_name', 'enrolled_subject_ids',
    'admission_year', 'is_active', 'import_batch_id', 'created_at', 'updated_at'
  ],
  Examinations: [
    'exam_id', 'exam_code', 'exam_title', 'exam_type', 'academic_session',
    'start_date', 'end_date', 'submission_deadline', 'status',
    'created_by', 'created_at', 'updated_at'
  ],
  Exam_Classes: [
    'exam_class_id', 'exam_id', 'class_id', 'is_enabled'
  ],
  Exam_Subjects: [
    'exam_subject_id', 'exam_id', 'class_id', 'subject_id',
    'grading_mode', 'max_marks', 'pass_marks', 'is_enabled'
  ],
  Student_Exam_Registrations: [
    'registration_id', 'exam_id', 'college_id', 'student_id',
    'class_id', 'subject_id', 'is_eligible', 'created_at'
  ],
  Result_Entries: [
    'result_id', 'exam_id', 'college_id', 'class_id', 'subject_id',
    'teacher_id', 'student_id', 'marks_obtained', 'max_marks', 'pass_marks',
    'is_absent', 'computed_status', 'teacher_remark', 'submission_id',
    'entered_by', 'updated_at'
  ],
  Teacher_Submissions: [
    'submission_id', 'exam_id', 'college_id', 'teacher_id', 'class_id',
    'subject_id', 'assignment_id', 'status', 'workflow_status', 'total_students',
    'appeared_count', 'absent_count', 'passed_count', 'failed_count',
    'pass_percentage', 'submitted_at', 'reviewed_by', 'reviewed_at',
    'controller_remarks', 'version_no', 'updated_at'
  ],
  Subject_Summary: [
    'subject_summary_id', 'exam_id', 'college_id', 'class_id', 'subject_id',
    'teacher_id', 'total_registered', 'appeared', 'absent', 'passed',
    'failed', 'pass_percentage', 'approval_status', 'computed_at'
  ],
  College_Summary: [
    'college_summary_id', 'exam_id', 'college_id', 'class_id',
    'total_subjects', 'approved_subjects', 'total_candidates',
    'total_appeared', 'total_absent', 'total_passed', 'total_failed',
    'overall_pass_percentage', 'computed_at'
  ],
  College_Submissions: [
    'college_submission_id', 'exam_id', 'college_id', 'college_summary_id',
    'report_date', 'submitted_by', 'submitted_at', 'status', 'workflow_status',
    'controller_note', 'district_remarks', 'reviewed_by', 'reviewed_at',
    'snapshot_json', 'report_drive_file_id', 'version_no'
  ],
  District_Reviews: [
    'review_id', 'college_submission_id', 'exam_id', 'college_id',
    'reviewer_user_id', 'decision', 'workflow_status', 'remarks', 'reviewed_at'
  ],
  Form_Templates: [
    'form_id', 'title', 'description', 'instructions', 'scope_level', 'owner_role',
    'owner_college_id', 'created_by', 'status', 'is_mandatory',
    'allow_multiple_submissions', 'allow_edit_before_deadline', 'is_multipage',
    'version', 'sections_json', 'version_history_json', 'deadline_at',
    'published_at', 'closed_at', 'created_at', 'updated_at'
  ],
  Form_Fields: [
    'field_id', 'form_id', 'section_id', 'field_order', 'field_key',
    'label', 'field_type', 'placeholder', 'help_text', 'default_value',
    'is_required', 'options_json', 'validation_json', 'conditional_json', 'created_at'
  ],
  Form_Assignments: [
    'form_assignment_id', 'form_id', 'target_type', 'target_college_id',
    'target_user_id', 'status', 'assigned_by', 'assigned_at'
  ],
  Form_Submissions: [
    'form_submission_id', 'form_id', 'submitted_by_user_id', 'college_id',
    'status', 'form_version', 'schema_snapshot_json', 'submitted_at', 'updated_at'
  ],
  Form_Responses: [
    'response_id', 'form_submission_id', 'form_id', 'field_id', 'field_key',
    'value_text', 'value_json', 'drive_file_id', 'drive_file_name', 'created_at', 'updated_at'
  ],
  Audit_Logs: [
    'audit_id', 'timestamp', 'actor_user_id', 'actor_role',
    'actor_college_id', 'action', 'entity_type', 'entity_id',
    'summary', 'metadata_json', 'ip_hash'
  ],
  Notifications: [
    'notification_id', 'recipient_user_id', 'recipient_role', 'college_id',
    'title', 'message', 'category', 'reference_id', 'is_read', 'created_at'
  ],
  Settings: [
    'setting_key', 'setting_value', 'value_type', 'description',
    'updated_by', 'updated_at'
  ],
  Backup_Logs: [
    'backup_id', 'backup_type', 'trigger_user_id', 'drive_file_id',
    'drive_file_name', 'file_size_bytes', 'status', 'notes', 'created_at'
  ],
  Import_Logs: [
    'import_batch_id', 'college_id', 'uploaded_by', 'file_name',
    'drive_file_id', 'total_rows', 'inserted_rows', 'updated_rows',
    'failed_rows', 'error_report_json', 'created_at'
  ],
  Sessions: [
    'session_id', 'token_hash', 'user_id', 'role', 'college_id',
    'ip_hash', 'user_agent', 'issued_at', 'last_activity_at',
    'expires_at', 'revoked'
  ],
  Grace_Marks: [
    'grace_id', 'exam_id', 'college_id', 'student_id', 'class_id', 'subject_id',
    'original_marks', 'grace_marks', 'final_marks', 'max_marks', 'pass_marks',
    'reason', 'applied_by_user_id', 'applied_by_name', 'applied_at'
  ],
  Student_Contacts: [
    'contact_id', 'college_id', 'student_id', 'mobile_number', 'updated_by', 'updated_at'
  ],
  Result_Dispatch_Logs: [
    'dispatch_id', 'college_id', 'exam_id', 'student_id',
    'wa_status', 'sms_status', 'wa_opened_at', 'wa_confirmed_at',
    'sms_opened_at', 'sms_confirmed_at', 'updated_by', 'updated_at'
  ]
};
