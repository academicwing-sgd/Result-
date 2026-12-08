import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  FormAnalyticsSummary,
  FormAssignmentConfig,
  FormBuilderCatalogs,
  FormCollegeResponseStat,
  FormConditionRule,
  FormFieldConditionalConfig,
  FormFieldConfig,
  FormFieldType,
  FormFieldValidationConfig,
  FormQuestionSummary,
  FormResponsesListResponse,
  FormScopeLevel,
  FormSectionConfig,
  FormStatus,
  FormSubmissionAnswerItem,
  FormSubmissionRecord,
  FormTemplateRecord,
  FormUploadedFileInfo,
  FormVersionSnapshot,
  UserRole,
} from '../src/types/domain.ts';

export interface FormAuthContext {
  user: Record<string, unknown>;
  sanitized: {
    user_id: string;
    username: string;
    full_name: string;
    role: UserRole;
    college_id: string | null;
    college_name: string | null;
    teacher_id: string | null;
  };
}

export interface FormEngineDeps {
  writeAudit: (
    db: DatabaseSync,
    actor: { user_id: string; role: string; college_id?: string | null } | null,
    action: string,
    entityType: string,
    entityId: string,
    summary: string,
    ipHash: string,
    metadata?: {
      remarks?: string;
      workflow_status?: string;
      college_id?: string | null;
      exam_id?: string | null;
    }
  ) => void;
  writeNotification: (
    db: DatabaseSync,
    params: {
      recipient_user_id?: string | null;
      recipient_role?: string | null;
      college_id?: string | null;
      title: string;
      message: string;
      category: 'RESULT' | 'FORM' | 'SYSTEM';
      reference_id?: string;
    }
  ) => void;
  getSettingValue: (db: DatabaseSync, key: string, fallback: string) => string;
}

const VALID_FIELD_TYPES = new Set<FormFieldType>([
  'SHORT_TEXT',
  'LONG_TEXT',
  'NUMBER',
  'DATE',
  'TIME',
  'DATETIME',
  'DROPDOWN',
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'CHECKBOX',
  'YES_NO',
  'EMAIL',
  'MOBILE',
  'FILE_UPLOAD',
  'IMAGE_UPLOAD',
  'COLLEGE_SELECT',
  'TEACHER_SELECT',
  'SUBJECT_SELECT',
  'CLASS_SELECT',
  'INSTRUCTIONS',
  'SECTION_HEADING',
]);

const CHOICE_TYPES = new Set<FormFieldType>(['DROPDOWN', 'SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'CHECKBOX']);
const NON_INPUT_TYPES = new Set<FormFieldType>(['INSTRUCTIONS', 'SECTION_HEADING']);

const ALLOWED_DOCUMENT_MIMES = new Set<string>([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

const ALLOWED_IMAGE_MIMES = new Set<string>(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);

const ALLOWED_EXTENSIONS = new Set<string>([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'csv',
  'txt',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
]);

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizeFieldKey(raw: string, fallbackIndex: number): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || `field_${fallbackIndex + 1}`;
}

function sanitizeFileName(raw: string): string {
  return String(raw || 'upload.bin')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 140);
}

function isValuePresent(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === 'boolean') return true;
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    return Boolean(obj.file_id || obj.file_name || Object.keys(obj).length > 0);
  }
  return false;
}

function normalizeAnswerToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val)) {
    return val.map((item) => normalizeAnswerToString(item)).filter(Boolean).join(', ');
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj.file_name) return String(obj.file_name);
    if (obj.label) return String(obj.label);
    return JSON.stringify(val);
  }
  return String(val);
}

export function evaluateConditionRules(
  rules: FormConditionRule[] | undefined,
  matchMode: 'ALL' | 'ANY' | undefined,
  valuesByKey: Record<string, unknown>
): boolean {
  if (!rules || rules.length === 0) return true;
  const mode = matchMode === 'ANY' ? 'ANY' : 'ALL';

  const checkRule = (rule: FormConditionRule): boolean => {
    const rawActual = valuesByKey[rule.source_field_key];
    const expected = String(rule.value ?? '').trim().toLowerCase();
    const actualStr = normalizeAnswerToString(rawActual).toLowerCase();
    const actualArr = Array.isArray(rawActual) ? rawActual.map((v) => String(v).trim().toLowerCase()) : null;

    switch (rule.operator) {
      case 'not_empty':
        return isValuePresent(rawActual);
      case 'empty':
        return !isValuePresent(rawActual);
      case 'equals':
        if (actualArr) return actualArr.includes(expected);
        return actualStr === expected;
      case 'not_equals':
        if (actualArr) return !actualArr.includes(expected);
        return actualStr !== expected;
      case 'contains':
        if (actualArr) return actualArr.some((item) => item.includes(expected));
        return actualStr.includes(expected);
      case 'gt': {
        const a = Number(rawActual);
        const b = Number(rule.value);
        return Number.isFinite(a) && Number.isFinite(b) && a > b;
      }
      case 'lt': {
        const a = Number(rawActual);
        const b = Number(rule.value);
        return Number.isFinite(a) && Number.isFinite(b) && a < b;
      }
      default:
        return true;
    }
  };

  if (mode === 'ANY') return rules.some(checkRule);
  return rules.every(checkRule);
}

export function isFieldVisible(field: FormFieldConfig, valuesByKey: Record<string, unknown>): boolean {
  const rules = field.conditional?.visibility_rules || [];
  if (rules.length === 0) return true;
  return evaluateConditionRules(rules, field.conditional?.visibility_match, valuesByKey);
}

export function isFieldEffectivelyRequired(field: FormFieldConfig, valuesByKey: Record<string, unknown>): boolean {
  if (NON_INPUT_TYPES.has(field.field_type)) return false;
  if (!isFieldVisible(field, valuesByKey)) return false;
  if (field.is_required) return true;
  const reqRules = field.conditional?.required_rules || [];
  if (reqRules.length === 0) return false;
  return evaluateConditionRules(reqRules, field.conditional?.required_match, valuesByKey);
}

function getFormCatalogsForUser(db: DatabaseSync, caller: FormAuthContext['sanitized']): FormBuilderCatalogs {
  const isDistrict = caller.role === 'SYSTEM_ADMIN' || caller.role === 'DISTRICT_FOCAL_PERSON';

  const colleges = (
    isDistrict
      ? db.prepare('SELECT college_id, college_code, college_name, tehsil FROM Colleges WHERE is_active = 1 ORDER BY college_name ASC').all()
      : caller.college_id
      ? db
          .prepare('SELECT college_id, college_code, college_name, tehsil FROM Colleges WHERE college_id = ? AND is_active = 1')
          .all(caller.college_id)
      : []
  ) as Array<{ college_id: string; college_code: string; college_name: string; tehsil: string }>;

  const teachers = (
    isDistrict
      ? db
          .prepare(`
            SELECT u.user_id, t.teacher_id, u.full_name, u.username, t.college_id, t.designation
            FROM Teachers t
            INNER JOIN Users u ON u.user_id = t.user_id
            WHERE t.is_active = 1 AND u.is_active = 1
            ORDER BY u.full_name ASC
          `)
          .all()
      : caller.college_id
      ? db
          .prepare(`
            SELECT u.user_id, t.teacher_id, u.full_name, u.username, t.college_id, t.designation
            FROM Teachers t
            INNER JOIN Users u ON u.user_id = t.user_id
            WHERE t.college_id = ? AND t.is_active = 1 AND u.is_active = 1
            ORDER BY u.full_name ASC
          `)
          .all(caller.college_id)
      : []
  ) as Array<{ user_id: string; teacher_id: string; full_name: string; username: string; college_id: string; designation: string }>;

  const subjects = db
    .prepare('SELECT subject_id, subject_code, subject_name FROM Subjects WHERE is_active = 1 ORDER BY subject_name ASC')
    .all() as Array<{ subject_id: string; subject_code: string; subject_name: string }>;

  const classes = db
    .prepare('SELECT class_id, class_code, class_name, year_level FROM Classes WHERE is_active = 1 ORDER BY year_level ASC, class_name ASC')
    .all() as Array<{ class_id: string; class_code: string; class_name: string; year_level: number }>;

  return { colleges, teachers, subjects, classes };
}

function hydrateFormRecord(
  db: DatabaseSync,
  row: Record<string, unknown>,
  caller?: FormAuthContext['sanitized']
): FormTemplateRecord {
  const formId = String(row.form_id);
  const sectionsRaw = safeParseJson<FormSectionConfig[]>(row.sections_json, []);
  const sections: FormSectionConfig[] =
    sectionsRaw.length > 0
      ? sectionsRaw.map((s, idx) => ({
          section_id: String(s.section_id || `sec_${idx + 1}`),
          title: String(s.title || `Section ${idx + 1}`),
          description: s.description ? String(s.description) : '',
          order: Number(s.order ?? idx),
          is_repeatable: Boolean(s.is_repeatable),
          max_repeats: s.max_repeats ? Number(s.max_repeats) : 10,
        }))
      : [{ section_id: 'sec_1', title: 'General Information', description: '', order: 0, is_repeatable: false, max_repeats: 10 }];

  const fieldRows = db
    .prepare('SELECT * FROM Form_Fields WHERE form_id = ? ORDER BY field_order ASC, created_at ASC')
    .all(formId) as Array<Record<string, unknown>>;

  const fields: FormFieldConfig[] = fieldRows.map((fr, idx) => ({
    field_id: String(fr.field_id),
    form_id: formId,
    section_id: String(fr.section_id || sections[0].section_id),
    field_order: Number(fr.field_order ?? idx),
    field_key: String(fr.field_key),
    label: String(fr.label),
    field_type: String(fr.field_type) as FormFieldType,
    placeholder: fr.placeholder ? String(fr.placeholder) : '',
    help_text: fr.help_text ? String(fr.help_text) : '',
    default_value: fr.default_value ? String(fr.default_value) : '',
    is_required: Number(fr.is_required) === 1,
    options: safeParseJson<string[]>(fr.options_json, []),
    validation: safeParseJson<FormFieldValidationConfig>(fr.validation_json, {}),
    conditional: safeParseJson<FormFieldConditionalConfig>(fr.conditional_json, {}),
    created_at: String(fr.created_at),
  }));

  const assignmentRows = db
    .prepare("SELECT * FROM Form_Assignments WHERE form_id = ? AND COALESCE(status, 'ACTIVE') = 'ACTIVE'")
    .all(formId) as Array<Record<string, unknown>>;

  const assignments: FormAssignmentConfig[] = assignmentRows.map((ar) => ({
    form_assignment_id: String(ar.form_assignment_id),
    form_id: formId,
    target_type: String(ar.target_type) as FormAssignmentConfig['target_type'],
    target_college_id: ar.target_college_id ? String(ar.target_college_id) : null,
    target_user_id: ar.target_user_id ? String(ar.target_user_id) : null,
    status: (ar.status ? String(ar.status) : 'ACTIVE') as 'ACTIVE' | 'REVOKED',
    assigned_by: ar.assigned_by ? String(ar.assigned_by) : '',
    assigned_at: ar.assigned_at ? String(ar.assigned_at) : '',
  }));

  let ownerCollegeName: string | null = null;
  if (row.owner_college_id) {
    const c = db.prepare('SELECT college_name FROM Colleges WHERE college_id = ?').get(String(row.owner_college_id)) as
      | { college_name: string }
      | undefined;
    ownerCollegeName = c?.college_name || null;
  }

  const creator = db.prepare('SELECT full_name FROM Users WHERE user_id = ?').get(String(row.created_by)) as
    | { full_name: string }
    | undefined;

  const versionHistory = safeParseJson<FormVersionSnapshot[]>(row.version_history_json, []);

  const base: FormTemplateRecord = {
    form_id: formId,
    title: String(row.title),
    description: String(row.description || ''),
    instructions: String(row.instructions || ''),
    scope_level: String(row.scope_level) as FormScopeLevel,
    owner_role: String(row.owner_role || 'DISTRICT_FOCAL_PERSON') as UserRole,
    owner_college_id: row.owner_college_id ? String(row.owner_college_id) : null,
    owner_college_name: ownerCollegeName,
    created_by: String(row.created_by),
    created_by_name: creator?.full_name || String(row.created_by),
    status: String(row.status) as FormStatus,
    is_mandatory: Number(row.is_mandatory ?? 1) === 1,
    allow_multiple_submissions: Number(row.allow_multiple_submissions ?? 0) === 1,
    allow_edit_before_deadline: Number(row.allow_edit_before_deadline ?? 0) === 1,
    is_multipage: Number(row.is_multipage ?? 0) === 1,
    version: Number(row.version ?? 1),
    sections,
    fields,
    assignments,
    version_history: versionHistory,
    deadline_at: row.deadline_at ? String(row.deadline_at) : null,
    published_at: row.published_at ? String(row.published_at) : null,
    closed_at: row.closed_at ? String(row.closed_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };

  if (caller) {
    base.can_manage = canManageForm(base, caller);
    base.is_assigned_to_me = isCallerAssignedToForm(db, base, caller);

    const mySubs = db
      .prepare(
        'SELECT form_submission_id, status, submitted_at, updated_at, form_version FROM Form_Submissions WHERE form_id = ? AND submitted_by_user_id = ? ORDER BY updated_at DESC'
      )
      .all(formId, caller.user_id) as Array<Record<string, unknown>>;

    base.my_submissions_count = mySubs.filter((s) => String(s.status) === 'SUBMITTED').length;
    if (mySubs.length > 0) {
      const top = mySubs[0];
      base.my_latest_submission = {
        form_submission_id: String(top.form_submission_id),
        status: String(top.status) as 'DRAFT' | 'SUBMITTED',
        submitted_at: top.submitted_at ? String(top.submitted_at) : null,
        updated_at: String(top.updated_at),
        form_version: Number(top.form_version || 1),
      };
    } else {
      base.my_latest_submission = null;
    }

    if (base.can_manage) {
      const assignedStats = computeAssignedTargets(db, base);
      const submittedIds = new Set(
        (
          db
            .prepare("SELECT submitted_by_user_id, college_id FROM Form_Submissions WHERE form_id = ? AND status = 'SUBMITTED'")
            .all(formId) as Array<{ submitted_by_user_id: string; college_id: string | null }>
        ).map((r) => (base.scope_level === 'DISTRICT' ? String(r.college_id || r.submitted_by_user_id) : String(r.submitted_by_user_id)))
      );
      base.total_assigned = assignedStats.totalAssigned;
      base.total_submitted = submittedIds.size;
      base.submission_percentage =
        assignedStats.totalAssigned > 0
          ? Number(((Math.min(submittedIds.size, assignedStats.totalAssigned) / assignedStats.totalAssigned) * 100).toFixed(1))
          : 0;
    }
  }

  return base;
}

function canManageForm(form: Pick<FormTemplateRecord, 'scope_level' | 'owner_college_id'>, caller: FormAuthContext['sanitized']): boolean {
  if (caller.role === 'SYSTEM_ADMIN') return true;
  if (caller.role === 'DISTRICT_FOCAL_PERSON') return form.scope_level === 'DISTRICT';
  if (caller.role === 'COLLEGE_CONTROLLER') {
    return form.scope_level === 'COLLEGE' && Boolean(caller.college_id) && form.owner_college_id === caller.college_id;
  }
  return false;
}

function isCallerAssignedToForm(
  db: DatabaseSync,
  form: Pick<FormTemplateRecord, 'form_id' | 'scope_level' | 'owner_college_id' | 'assignments'>,
  caller: FormAuthContext['sanitized']
): boolean {
  if (form.scope_level === 'DISTRICT') {
    if (caller.role !== 'COLLEGE_CONTROLLER' || !caller.college_id) return false;
    return form.assignments.some(
      (a) =>
        a.target_type === 'ALL_COLLEGES' ||
        (a.target_type === 'COLLEGES' && a.target_college_id === caller.college_id)
    );
  }

  // COLLEGE scope form
  if (!caller.college_id || caller.college_id !== form.owner_college_id) return false;
  if (caller.role === 'TEACHER') {
    return form.assignments.some(
      (a) =>
        a.target_type === 'ALL_COLLEGE_TEACHERS' ||
        (a.target_type === 'USERS' && a.target_user_id === caller.user_id)
    );
  }
  if (caller.role === 'COLLEGE_CONTROLLER') {
    return form.assignments.some((a) => a.target_type === 'USERS' && a.target_user_id === caller.user_id);
  }
  return false;
}

function computeAssignedTargets(db: DatabaseSync, form: FormTemplateRecord): {
  totalAssigned: number;
  assignedColleges: Array<{ college_id: string; college_code: string; college_name: string; tehsil: string }>;
  assignedUserIds: string[];
} {
  if (form.scope_level === 'DISTRICT') {
    const hasAll = form.assignments.some((a) => a.target_type === 'ALL_COLLEGES');
    let colleges: Array<{ college_id: string; college_code: string; college_name: string; tehsil: string }>;
    if (hasAll) {
      colleges = db
        .prepare('SELECT college_id, college_code, college_name, tehsil FROM Colleges WHERE is_active = 1 ORDER BY college_name ASC')
        .all() as Array<{ college_id: string; college_code: string; college_name: string; tehsil: string }>;
    } else {
      const targetIds = Array.from(
        new Set(form.assignments.filter((a) => a.target_type === 'COLLEGES' && a.target_college_id).map((a) => String(a.target_college_id)))
      );
      if (targetIds.length === 0) {
        colleges = [];
      } else {
        const placeholders = targetIds.map(() => '?').join(', ');
        colleges = db
          .prepare(`SELECT college_id, college_code, college_name, tehsil FROM Colleges WHERE college_id IN (${placeholders}) ORDER BY college_name ASC`)
          .all(...targetIds) as Array<{ college_id: string; college_code: string; college_name: string; tehsil: string }>;
      }
    }
    return { totalAssigned: colleges.length, assignedColleges: colleges, assignedUserIds: [] };
  }

  // COLLEGE level
  if (!form.owner_college_id) {
    return { totalAssigned: 0, assignedColleges: [], assignedUserIds: [] };
  }
  const hasAllTeachers = form.assignments.some((a) => a.target_type === 'ALL_COLLEGE_TEACHERS');
  let userIds: string[];
  if (hasAllTeachers) {
    userIds = (
      db
        .prepare("SELECT user_id FROM Users WHERE college_id = ? AND role = 'TEACHER' AND is_active = 1")
        .all(form.owner_college_id) as Array<{ user_id: string }>
    ).map((r) => r.user_id);
  } else {
    userIds = Array.from(
      new Set(form.assignments.filter((a) => a.target_type === 'USERS' && a.target_user_id).map((a) => String(a.target_user_id)))
    );
  }
  return { totalAssigned: userIds.length, assignedColleges: [], assignedUserIds: userIds };
}

function validateAndNormalizeFieldValue(
  field: FormFieldConfig,
  rawValue: unknown,
  required: boolean,
  catalogs: FormBuilderCatalogs,
  db: DatabaseSync,
  formId: string
): { valueText: string; valueJson: unknown; driveFileId: string | null; driveFileName: string | null } {
  const present = isValuePresent(rawValue);
  if (required && !present) {
    throw new Error(`VALIDATION: "${field.label}" is required.`);
  }
  if (!present) {
    return { valueText: '', valueJson: null, driveFileId: null, driveFileName: null };
  }

  const v = field.validation || {};
  const str = typeof rawValue === 'string' ? rawValue.trim() : normalizeAnswerToString(rawValue);

  switch (field.field_type) {
    case 'SHORT_TEXT':
    case 'LONG_TEXT': {
      if (v.min_length !== undefined && v.min_length !== null && str.length < Number(v.min_length)) {
        throw new Error(`VALIDATION: "${field.label}" must be at least ${v.min_length} characters.`);
      }
      if (v.max_length !== undefined && v.max_length !== null && str.length > Number(v.max_length)) {
        throw new Error(`VALIDATION: "${field.label}" must be at most ${v.max_length} characters.`);
      }
      if (v.pattern) {
        const regex = new RegExp(v.pattern);
        if (!regex.test(str)) {
          throw new Error(`VALIDATION: ${v.pattern_message || `"${field.label}" does not match required format.`}`);
        }
      }
      return { valueText: str, valueJson: str, driveFileId: null, driveFileName: null };
    }

    case 'NUMBER': {
      const num = Number(rawValue);
      if (!Number.isFinite(num)) {
        throw new Error(`VALIDATION: "${field.label}" must be a valid number.`);
      }
      if (v.min_value !== undefined && v.min_value !== null && num < Number(v.min_value)) {
        throw new Error(`VALIDATION: "${field.label}" cannot be less than ${v.min_value}.`);
      }
      if (v.max_value !== undefined && v.max_value !== null && num > Number(v.max_value)) {
        throw new Error(`VALIDATION: "${field.label}" cannot exceed ${v.max_value}.`);
      }
      return { valueText: String(num), valueJson: num, driveFileId: null, driveFileName: null };
    }

    case 'EMAIL': {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
      if (!emailRegex.test(str)) {
        throw new Error(`VALIDATION: "${field.label}" must be a valid email address.`);
      }
      return { valueText: str, valueJson: str, driveFileId: null, driveFileName: null };
    }

    case 'MOBILE': {
      const digits = str.replace(/[\s()-]/g, '');
      if (!/^\+?[0-9]{10,15}$/.test(digits)) {
        throw new Error(`VALIDATION: "${field.label}" must be a valid 10–15 digit mobile number (e.g. 03001234567).`);
      }
      return { valueText: str, valueJson: str, driveFileId: null, driveFileName: null };
    }

    case 'DATE': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        throw new Error(`VALIDATION: "${field.label}" must be a valid date (YYYY-MM-DD).`);
      }
      return { valueText: str, valueJson: str, driveFileId: null, driveFileName: null };
    }

    case 'TIME': {
      if (!/^\d{2}:\d{2}(:\d{2})?$/.test(str)) {
        throw new Error(`VALIDATION: "${field.label}" must be a valid time (HH:MM).`);
      }
      return { valueText: str, valueJson: str, driveFileId: null, driveFileName: null };
    }

    case 'DATETIME': {
      const d = new Date(str);
      if (Number.isNaN(d.getTime())) {
        throw new Error(`VALIDATION: "${field.label}" must be a valid date and time.`);
      }
      return { valueText: str, valueJson: str, driveFileId: null, driveFileName: null };
    }

    case 'YES_NO': {
      const normalized = str.toLowerCase();
      if (normalized !== 'yes' && normalized !== 'no' && normalized !== 'true' && normalized !== 'false') {
        throw new Error(`VALIDATION: "${field.label}" must be Yes or No.`);
      }
      const out = normalized === 'yes' || normalized === 'true' ? 'Yes' : 'No';
      return { valueText: out, valueJson: out, driveFileId: null, driveFileName: null };
    }

    case 'DROPDOWN':
    case 'SINGLE_CHOICE': {
      if (field.options.length > 0 && !field.options.includes(str)) {
        throw new Error(`VALIDATION: "${field.label}" has an invalid option "${str}".`);
      }
      return { valueText: str, valueJson: str, driveFileId: null, driveFileName: null };
    }

    case 'MULTIPLE_CHOICE':
    case 'CHECKBOX': {
      const arr = Array.isArray(rawValue)
        ? rawValue.map((x) => String(x).trim()).filter(Boolean)
        : typeof rawValue === 'boolean'
        ? rawValue
          ? ['Checked']
          : []
        : str
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);

      if (required && arr.length === 0) {
        throw new Error(`VALIDATION: "${field.label}" requires at least one selection.`);
      }
      if (field.options.length > 0) {
        for (const item of arr) {
          if (!field.options.includes(item)) {
            throw new Error(`VALIDATION: "${field.label}" contains invalid option "${item}".`);
          }
        }
      }
      return { valueText: arr.join(', '), valueJson: arr, driveFileId: null, driveFileName: null };
    }

    case 'COLLEGE_SELECT': {
      const match = catalogs.colleges.find((c) => c.college_id === str || c.college_name === str || c.college_code === str);
      if (!match) {
        throw new Error(`VALIDATION: "${field.label}" must reference a valid active college.`);
      }
      return {
        valueText: `${match.college_name} (${match.college_code})`,
        valueJson: { college_id: match.college_id, college_code: match.college_code, college_name: match.college_name },
        driveFileId: null,
        driveFileName: null,
      };
    }

    case 'TEACHER_SELECT': {
      const match = catalogs.teachers.find((t) => t.teacher_id === str || t.user_id === str || t.full_name === str);
      if (!match) {
        throw new Error(`VALIDATION: "${field.label}" must reference an authorized active teacher.`);
      }
      return {
        valueText: `${match.full_name} (${match.designation || 'Teacher'})`,
        valueJson: { teacher_id: match.teacher_id, user_id: match.user_id, full_name: match.full_name },
        driveFileId: null,
        driveFileName: null,
      };
    }

    case 'SUBJECT_SELECT': {
      const match = catalogs.subjects.find((s) => s.subject_id === str || s.subject_code === str || s.subject_name === str);
      if (!match) {
        throw new Error(`VALIDATION: "${field.label}" must reference an active subject.`);
      }
      return {
        valueText: `${match.subject_name} (${match.subject_code})`,
        valueJson: { subject_id: match.subject_id, subject_code: match.subject_code, subject_name: match.subject_name },
        driveFileId: null,
        driveFileName: null,
      };
    }

    case 'CLASS_SELECT': {
      const match = catalogs.classes.find((c) => c.class_id === str || c.class_code === str || c.class_name === str);
      if (!match) {
        throw new Error(`VALIDATION: "${field.label}" must reference an active class.`);
      }
      return {
        valueText: match.class_name,
        valueJson: { class_id: match.class_id, class_code: match.class_code, class_name: match.class_name },
        driveFileId: null,
        driveFileName: null,
      };
    }

    case 'FILE_UPLOAD':
    case 'IMAGE_UPLOAD': {
      const obj = typeof rawValue === 'object' && rawValue !== null ? (rawValue as Record<string, unknown>) : { file_id: str };
      const fileId = String(obj.file_id || obj.drive_file_id || '').trim();
      if (!fileId) {
        throw new Error(`VALIDATION: "${field.label}" requires an uploaded file reference.`);
      }
      const blob = db
        .prepare('SELECT file_id, form_id, file_name, mime_type, size_bytes FROM Form_File_Blobs WHERE file_id = ?')
        .get(fileId) as { file_id: string; form_id: string; file_name: string; mime_type: string; size_bytes: number } | undefined;

      if (!blob || blob.form_id !== formId) {
        throw new Error(`VALIDATION: Uploaded file for "${field.label}" was not found for this form.`);
      }
      if (field.field_type === 'IMAGE_UPLOAD' && !ALLOWED_IMAGE_MIMES.has(blob.mime_type.toLowerCase())) {
        throw new Error(`VALIDATION: "${field.label}" requires an image file (PNG, JPG, WEBP, or GIF).`);
      }
      return {
        valueText: blob.file_name,
        valueJson: { file_id: blob.file_id, file_name: blob.file_name, mime_type: blob.mime_type, size_bytes: blob.size_bytes },
        driveFileId: blob.file_id,
        driveFileName: blob.file_name,
      };
    }

    default:
      return { valueText: str, valueJson: rawValue, driveFileId: null, driveFileName: null };
  }
}

export function handleFormSqliteAction(
  db: DatabaseSync,
  auth: FormAuthContext,
  action: string,
  payload: Record<string, unknown>,
  ipHash: string,
  deps: FormEngineDeps
): unknown {
  const caller = auth.sanitized;

  switch (action) {
    case 'forms.catalogs': {
      return getFormCatalogsForUser(db, caller);
    }

    case 'forms.list': {
      const allFormRows = db.prepare('SELECT * FROM Form_Templates ORDER BY updated_at DESC').all() as Array<
        Record<string, unknown>
      >;
      const managedForms: FormTemplateRecord[] = [];
      const assignedForms: FormTemplateRecord[] = [];

      for (const row of allFormRows) {
        const hydrated = hydrateFormRecord(db, row, caller);
        if (hydrated.can_manage) {
          if (caller.role === 'SYSTEM_ADMIN' || caller.role === 'DISTRICT_FOCAL_PERSON') {
            if (hydrated.scope_level === 'DISTRICT' || caller.role === 'SYSTEM_ADMIN') {
              managedForms.push(hydrated);
            }
          } else {
            managedForms.push(hydrated);
          }
        }
        const hasOwnSub = Boolean(hydrated.my_latest_submission);
        if (
          hydrated.is_assigned_to_me &&
          (hydrated.status === 'PUBLISHED' || (hydrated.status === 'CLOSED' && hasOwnSub))
        ) {
          assignedForms.push(hydrated);
        }
      }

      return {
        managed_forms: managedForms,
        assigned_forms: assignedForms,
      };
    }

    case 'forms.get': {
      const formId = String(payload.form_id || '').trim();
      if (!formId) throw new Error('VALIDATION: form_id is required.');
      const row = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(formId) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new Error('NOT_FOUND: Form template not found.');

      const form = hydrateFormRecord(db, row, caller);
      const isManager = canManageForm(form, caller);
      const isAssigned = isCallerAssignedToForm(db, form, caller);
      const ownSubsRows = db
        .prepare(
          'SELECT * FROM Form_Submissions WHERE form_id = ? AND submitted_by_user_id = ? ORDER BY updated_at DESC'
        )
        .all(formId, caller.user_id) as Array<Record<string, unknown>>;

      if (!isManager && !isAssigned && ownSubsRows.length === 0) {
        throw new Error('FORBIDDEN: You are not authorized to access this form.');
      }

      const mySubmissions: FormSubmissionRecord[] = ownSubsRows.map((sr) => {
        const subId = String(sr.form_submission_id);
        const respRows = db
          .prepare('SELECT * FROM Form_Responses WHERE form_submission_id = ?')
          .all(subId) as Array<Record<string, unknown>>;
        const answers: Record<string, FormSubmissionAnswerItem> = {};
        for (const rr of respRows) {
          answers[String(rr.field_key)] = {
            field_id: String(rr.field_id),
            field_key: String(rr.field_key),
            value_text: String(rr.value_text || ''),
            value_json: safeParseJson(rr.value_json, rr.value_text || ''),
            drive_file_id: rr.drive_file_id ? String(rr.drive_file_id) : null,
            drive_file_name: rr.drive_file_name ? String(rr.drive_file_name) : null,
          };
        }
        const deadlinePassed = form.deadline_at ? Date.now() > new Date(form.deadline_at).getTime() : false;
        const canEdit =
          form.status === 'PUBLISHED' &&
          !deadlinePassed &&
          (String(sr.status) === 'DRAFT' || form.allow_edit_before_deadline);

        return {
          form_submission_id: subId,
          form_id: formId,
          submitted_by_user_id: String(sr.submitted_by_user_id),
          submitted_by_name: caller.full_name,
          submitted_by_username: caller.username,
          submitted_by_role: caller.role,
          college_id: sr.college_id ? String(sr.college_id) : null,
          college_code: null,
          college_name: caller.college_name,
          status: String(sr.status) as 'DRAFT' | 'SUBMITTED',
          form_version: Number(sr.form_version || 1),
          submitted_at: sr.submitted_at ? String(sr.submitted_at) : null,
          updated_at: String(sr.updated_at),
          can_edit: canEdit,
          answers,
          schema_snapshot: safeParseJson(sr.schema_snapshot_json, null),
        };
      });

      const activeDraft = mySubmissions.find((s) => s.status === 'DRAFT') || null;
      return {
        form,
        my_submissions: mySubmissions,
        active_draft: activeDraft,
        catalogs: getFormCatalogsForUser(db, caller),
      };
    }

    case 'forms.save': {
      if (!['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'].includes(caller.role)) {
        throw new Error('FORBIDDEN: Only System Admin, District Focal Person, or College Controller can create or edit forms.');
      }

      const incomingId = payload.form_id ? String(payload.form_id).trim() : '';
      const existingRow = incomingId
        ? (db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(incomingId) as Record<string, unknown> | undefined)
        : undefined;

      if (incomingId && !existingRow) {
        throw new Error('NOT_FOUND: Form template not found.');
      }

      const title = String(payload.title || '').trim();
      if (!title) throw new Error('VALIDATION: Form title is required.');

      const description = String(payload.description || '').trim();
      const instructions = String(payload.instructions || '').trim();
      const allowMultiple = Boolean(payload.allow_multiple_submissions);
      const allowEditBeforeDeadline = Boolean(payload.allow_edit_before_deadline);
      const isMandatory = payload.is_mandatory === undefined ? true : Boolean(payload.is_mandatory);
      const isMultipage = Boolean(payload.is_multipage);
      const deadlineAt = payload.deadline_at ? String(payload.deadline_at).trim() : null;

      let scopeLevel: FormScopeLevel;
      let ownerCollegeId: string | null = null;

      if (caller.role === 'COLLEGE_CONTROLLER') {
        if (!caller.college_id) throw new Error('FORBIDDEN: Controller account is missing college linkage.');
        if (payload.scope_level && String(payload.scope_level).toUpperCase() === 'DISTRICT') {
          throw new Error('FORBIDDEN: College Controllers cannot create district-level forms.');
        }
        if (payload.owner_college_id && String(payload.owner_college_id) !== caller.college_id) {
          throw new Error('FORBIDDEN: College Controllers cannot create forms for another college.');
        }
        if (existingRow) {
          if (String(existingRow.scope_level) !== 'COLLEGE' || String(existingRow.owner_college_id || '') !== caller.college_id) {
            throw new Error('FORBIDDEN: Cannot modify another college or district form.');
          }
        }
        scopeLevel = 'COLLEGE';
        ownerCollegeId = caller.college_id;
      } else {
        const requestedScope = String(payload.scope_level || (existingRow ? existingRow.scope_level : 'DISTRICT')).toUpperCase();
        scopeLevel = requestedScope === 'COLLEGE' && caller.role === 'SYSTEM_ADMIN' ? 'COLLEGE' : 'DISTRICT';
        if (scopeLevel === 'DISTRICT' && payload.scope_level === 'COLLEGE' && caller.role !== 'SYSTEM_ADMIN') {
          throw new Error('FORBIDDEN: District Focal Person manages district-level forms.');
        }
        ownerCollegeId = scopeLevel === 'COLLEGE' ? (payload.owner_college_id ? String(payload.owner_college_id) : null) : null;
      }

      // Normalize sections
      const rawSections = Array.isArray(payload.sections) ? (payload.sections as Array<Record<string, unknown>>) : [];
      const sections: FormSectionConfig[] =
        rawSections.length > 0
          ? rawSections.map((s, idx) => ({
              section_id: String(s.section_id || `sec_${idx + 1}`).trim(),
              title: String(s.title || `Section ${idx + 1}`).trim(),
              description: String(s.description || '').trim(),
              order: idx,
              is_repeatable: Boolean(s.is_repeatable),
              max_repeats: Math.min(50, Math.max(1, Number(s.max_repeats || 10))),
            }))
          : [{ section_id: 'sec_1', title: 'General Information', description: '', order: 0, is_repeatable: false, max_repeats: 10 }];

      const sectionIds = new Set(sections.map((s) => s.section_id));

      // Normalize & validate fields
      const rawFields = Array.isArray(payload.fields) ? (payload.fields as Array<Record<string, unknown>>) : [];
      if (rawFields.length === 0) {
        throw new Error('VALIDATION: Add at least one question or field before saving the form.');
      }

      const usedKeys = new Set<string>();
      const normalizedFields: FormFieldConfig[] = rawFields.map((rf, idx) => {
        const ftype = String(rf.field_type || 'SHORT_TEXT').toUpperCase() as FormFieldType;
        if (!VALID_FIELD_TYPES.has(ftype)) {
          throw new Error(`VALIDATION: Unsupported field type "${ftype}".`);
        }
        if (scopeLevel === 'COLLEGE' && ftype === 'COLLEGE_SELECT') {
          throw new Error('VALIDATION: "College Selection" field is allowed on district-level forms only.');
        }

        const label = String(rf.label || '').trim();
        if (!label) {
          throw new Error(`VALIDATION: Field #${idx + 1} is missing a label.`);
        }

        let key = sanitizeFieldKey(String(rf.field_key || label), idx);
        while (usedKeys.has(key)) {
          key = `${key}_${idx + 1}`;
        }
        usedKeys.add(key);

        const options = Array.isArray(rf.options)
          ? rf.options.map((o) => String(o).trim()).filter(Boolean)
          : [];
        if (CHOICE_TYPES.has(ftype) && ftype !== 'CHECKBOX' && options.length === 0) {
          throw new Error(`VALIDATION: "${label}" (${ftype}) requires at least one option.`);
        }

        const valObj = (rf.validation || {}) as FormFieldValidationConfig;
        if (valObj.pattern) {
          try {
            new RegExp(valObj.pattern);
          } catch {
            throw new Error(`VALIDATION: Invalid regex pattern configured on "${label}".`);
          }
        }
        if (
          valObj.min_value !== undefined &&
          valObj.min_value !== null &&
          valObj.max_value !== undefined &&
          valObj.max_value !== null &&
          Number(valObj.min_value) > Number(valObj.max_value)
        ) {
          throw new Error(`VALIDATION: Minimum value cannot exceed maximum value on "${label}".`);
        }

        const condObj = (rf.conditional || {}) as FormFieldConditionalConfig;
        const secId = rf.section_id && sectionIds.has(String(rf.section_id)) ? String(rf.section_id) : sections[0].section_id;

        return {
          field_id: rf.field_id ? String(rf.field_id).trim() : `FLD-${crypto.randomUUID().slice(0, 10)}`,
          section_id: secId,
          field_order: idx,
          field_key: key,
          label,
          field_type: ftype,
          placeholder: String(rf.placeholder || '').trim(),
          help_text: String(rf.help_text || '').trim(),
          default_value: rf.default_value !== undefined && rf.default_value !== null ? String(rf.default_value) : '',
          is_required: NON_INPUT_TYPES.has(ftype) ? false : Boolean(rf.is_required),
          options,
          validation: valObj,
          conditional: condObj,
        };
      });

      // Validate assignments
      const rawAssignments = Array.isArray(payload.assignments) ? (payload.assignments as Array<Record<string, unknown>>) : [];
      const normalizedAssignments: FormAssignmentConfig[] = [];

      if (scopeLevel === 'DISTRICT') {
        if (rawAssignments.length === 0 || rawAssignments.some((a) => String(a.target_type) === 'ALL_COLLEGES')) {
          normalizedAssignments.push({
            target_type: 'ALL_COLLEGES',
            target_college_id: null,
            target_user_id: null,
          });
        } else {
          const validCollegeIds = new Set(
            (db.prepare('SELECT college_id FROM Colleges').all() as Array<{ college_id: string }>).map((c) => c.college_id)
          );
          const seen = new Set<string>();
          for (const a of rawAssignments) {
            const cid = String(a.target_college_id || '').trim();
            if (!cid || !validCollegeIds.has(cid)) {
              throw new Error(`VALIDATION: Assigned college "${cid}" does not exist.`);
            }
            if (!seen.has(cid)) {
              seen.add(cid);
              normalizedAssignments.push({ target_type: 'COLLEGES', target_college_id: cid, target_user_id: null });
            }
          }
          if (normalizedAssignments.length === 0) {
            throw new Error('VALIDATION: Select at least one target college or All Colleges.');
          }
        }
      } else {
        if (rawAssignments.some((a) => ['ALL_COLLEGES', 'COLLEGES'].includes(String(a.target_type)))) {
          throw new Error('FORBIDDEN: College-level forms cannot target external colleges.');
        }
        if (rawAssignments.length === 0 || rawAssignments.some((a) => String(a.target_type) === 'ALL_COLLEGE_TEACHERS')) {
          normalizedAssignments.push({
            target_type: 'ALL_COLLEGE_TEACHERS',
            target_college_id: ownerCollegeId,
            target_user_id: null,
          });
        } else {
          const collegeUserIds = new Set(
            (
              db
                .prepare('SELECT user_id FROM Users WHERE college_id = ? AND is_active = 1')
                .all(ownerCollegeId || '') as Array<{ user_id: string }>
            ).map((u) => u.user_id)
          );
          const seen = new Set<string>();
          for (const a of rawAssignments) {
            const uid = String(a.target_user_id || '').trim();
            if (!uid || !collegeUserIds.has(uid)) {
              throw new Error('FORBIDDEN: Assigned teacher or staff member does not belong to your college.');
            }
            if (!seen.has(uid)) {
              seen.add(uid);
              normalizedAssignments.push({
                target_type: 'USERS',
                target_college_id: ownerCollegeId,
                target_user_id: uid,
              });
            }
          }
          if (normalizedAssignments.length === 0) {
            throw new Error('VALIDATION: Select at least one college teacher/staff member or All College Teachers.');
          }
        }
      }

      const now = new Date().toISOString();
      const formId = existingRow ? String(existingRow.form_id) : `FRM-${crypto.randomUUID().slice(0, 10)}`;
      const publishNow = Boolean(payload.publish_now);

      let nextStatus: FormStatus = existingRow ? (String(existingRow.status) as FormStatus) : 'DRAFT';
      let nextVersion = existingRow ? Number(existingRow.version || 1) : 1;
      let versionHistory: FormVersionSnapshot[] = existingRow
        ? safeParseJson<FormVersionSnapshot[]>(existingRow.version_history_json, [])
        : [];
      let publishedAt: string | null = existingRow && existingRow.published_at ? String(existingRow.published_at) : null;
      const closedAt: string | null = existingRow && existingRow.closed_at ? String(existingRow.closed_at) : null;

      if (existingRow && String(existingRow.status) === 'PUBLISHED') {
        const currentHydrated = hydrateFormRecord(db, existingRow);
        if (!versionHistory.some((vh) => vh.version === currentHydrated.version)) {
          versionHistory = [
            ...versionHistory,
            {
              version: currentHydrated.version,
              published_at: currentHydrated.published_at || currentHydrated.updated_at,
              published_by: currentHydrated.created_by,
              title: currentHydrated.title,
              sections: currentHydrated.sections,
              fields: currentHydrated.fields,
            },
          ];
        }
        nextVersion = currentHydrated.version + 1;
        publishedAt = now;
      } else if (publishNow) {
        nextStatus = 'PUBLISHED';
        publishedAt = now;
      }

      if (nextStatus === 'PUBLISHED' && !versionHistory.some((vh) => vh.version === nextVersion)) {
        versionHistory = [
          ...versionHistory,
          {
            version: nextVersion,
            published_at: now,
            published_by: caller.user_id,
            title,
            sections,
            fields: normalizedFields.map((f) => ({ ...f, form_id: formId })),
          },
        ];
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        if (existingRow) {
          db.prepare(`
            UPDATE Form_Templates
            SET title = ?, description = ?, instructions = ?, is_mandatory = ?,
                allow_multiple_submissions = ?, allow_edit_before_deadline = ?, is_multipage = ?,
                version = ?, version_history_json = ?, sections_json = ?, deadline_at = ?,
                status = ?, published_at = ?, closed_at = ?, updated_at = ?
            WHERE form_id = ?
          `).run(
            title,
            description,
            instructions,
            isMandatory ? 1 : 0,
            allowMultiple ? 1 : 0,
            allowEditBeforeDeadline ? 1 : 0,
            isMultipage ? 1 : 0,
            nextVersion,
            JSON.stringify(versionHistory),
            JSON.stringify(sections),
            deadlineAt,
            nextStatus,
            publishedAt,
            closedAt,
            now,
            formId
          );
        } else {
          db.prepare(`
            INSERT INTO Form_Templates (
              form_id, title, description, instructions, scope_level, owner_role, owner_college_id,
              created_by, status, is_mandatory, allow_multiple_submissions, allow_edit_before_deadline,
              is_multipage, version, version_history_json, sections_json, deadline_at, published_at,
              closed_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
          `).run(
            formId,
            title,
            description,
            instructions,
            scopeLevel,
            caller.role,
            ownerCollegeId,
            caller.user_id,
            nextStatus,
            isMandatory ? 1 : 0,
            allowMultiple ? 1 : 0,
            allowEditBeforeDeadline ? 1 : 0,
            isMultipage ? 1 : 0,
            nextVersion,
            JSON.stringify(versionHistory),
            JSON.stringify(sections),
            deadlineAt,
            publishedAt,
            now,
            now
          );
        }

        db.prepare('DELETE FROM Form_Fields WHERE form_id = ?').run(formId);
        const insField = db.prepare(`
          INSERT INTO Form_Fields (
            field_id, form_id, section_id, field_order, field_key, label, field_type,
            placeholder, help_text, default_value, is_required, options_json,
            validation_json, conditional_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const f of normalizedFields) {
          insField.run(
            f.field_id,
            formId,
            f.section_id,
            f.field_order,
            f.field_key,
            f.label,
            f.field_type,
            f.placeholder || '',
            f.help_text || '',
            f.default_value || '',
            f.is_required ? 1 : 0,
            JSON.stringify(f.options || []),
            JSON.stringify(f.validation || {}),
            JSON.stringify(f.conditional || {}),
            now
          );
        }

        db.prepare('DELETE FROM Form_Assignments WHERE form_id = ?').run(formId);
        const insAssign = db.prepare(`
          INSERT INTO Form_Assignments (
            form_assignment_id, form_id, target_type, target_college_id, target_user_id, status, assigned_by, assigned_at
          ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
        `);
        for (const a of normalizedAssignments) {
          insAssign.run(
            `FAS-${crypto.randomUUID().slice(0, 10)}`,
            formId,
            a.target_type,
            a.target_college_id || null,
            a.target_user_id || null,
            caller.user_id,
            now
          );
        }

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      if (publishNow && (!existingRow || String(existingRow.status) !== 'PUBLISHED')) {
        notifyFormPublished(db, formId, title, scopeLevel, ownerCollegeId, normalizedAssignments, deadlineAt, deps);
      }

      deps.writeAudit(
        db,
        { user_id: caller.user_id, role: caller.role, college_id: ownerCollegeId },
        existingRow ? 'FORM_UPDATED' : 'FORM_CREATED',
        'Form_Templates',
        formId,
        `${existingRow ? 'Updated' : 'Created'} ${scopeLevel} form "${title}" (v${nextVersion}, ${normalizedFields.length} fields, status: ${nextStatus})`,
        ipHash,
        { college_id: ownerCollegeId }
      );

      const savedRow = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(formId) as Record<string, unknown>;
      return hydrateFormRecord(db, savedRow, caller);
    }

    case 'forms.setStatus': {
      if (!['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'].includes(caller.role)) {
        throw new Error('FORBIDDEN: Insufficient permissions to change form status.');
      }
      const formId = String(payload.form_id || '').trim();
      const targetStatus = String(payload.status || '').toUpperCase() as FormStatus;
      if (!formId || !['DRAFT', 'PUBLISHED', 'CLOSED'].includes(targetStatus)) {
        throw new Error('VALIDATION: form_id and valid status (DRAFT, PUBLISHED, CLOSED) are required.');
      }

      const row = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(formId) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new Error('NOT_FOUND: Form template not found.');

      const hydrated = hydrateFormRecord(db, row, caller);
      if (!canManageForm(hydrated, caller)) {
        throw new Error('FORBIDDEN: You cannot modify this form.');
      }
      if (targetStatus === 'PUBLISHED' && hydrated.fields.length === 0) {
        throw new Error('VALIDATION: Cannot publish a form with zero fields.');
      }

      const now = new Date().toISOString();
      let publishedAt = hydrated.published_at;
      let closedAt = hydrated.closed_at;
      let versionHistory = hydrated.version_history || [];

      if (targetStatus === 'PUBLISHED') {
        publishedAt = now;
        closedAt = null;
        if (!versionHistory.some((vh) => vh.version === hydrated.version)) {
          versionHistory = [
            ...versionHistory,
            {
              version: hydrated.version,
              published_at: now,
              published_by: caller.user_id,
              title: hydrated.title,
              sections: hydrated.sections,
              fields: hydrated.fields,
            },
          ];
        }
      } else if (targetStatus === 'CLOSED') {
        closedAt = now;
      }

      db.prepare(`
        UPDATE Form_Templates
        SET status = ?, published_at = ?, closed_at = ?, version_history_json = ?, updated_at = ?
        WHERE form_id = ?
      `).run(targetStatus, publishedAt, closedAt, JSON.stringify(versionHistory), now, formId);

      if (targetStatus === 'PUBLISHED' && hydrated.status !== 'PUBLISHED') {
        notifyFormPublished(
          db,
          formId,
          hydrated.title,
          hydrated.scope_level,
          hydrated.owner_college_id,
          hydrated.assignments,
          hydrated.deadline_at,
          deps
        );
      }

      deps.writeAudit(
        db,
        { user_id: caller.user_id, role: caller.role, college_id: hydrated.owner_college_id },
        `FORM_STATUS_${targetStatus}`,
        'Form_Templates',
        formId,
        `Changed form "${hydrated.title}" status from ${hydrated.status} to ${targetStatus}`,
        ipHash,
        { college_id: hydrated.owner_college_id }
      );

      const updated = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(formId) as Record<string, unknown>;
      return hydrateFormRecord(db, updated, caller);
    }

    case 'forms.uploadFile': {
      const formId = String(payload.form_id || '').trim();
      const fieldType = String(payload.field_type || 'FILE_UPLOAD').toUpperCase();
      const fileName = sanitizeFileName(String(payload.file_name || 'upload.bin'));
      const mimeType = String(payload.mime_type || 'application/octet-stream').trim().toLowerCase();
      const rawBase64 = String(payload.data_base64 || '').trim();

      if (!formId || !rawBase64) {
        throw new Error('VALIDATION: form_id and file content are required.');
      }

      const row = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(formId) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new Error('NOT_FOUND: Form template not found.');

      const form = hydrateFormRecord(db, row, caller);
      const isAllowed = canManageForm(form, caller) || (form.status === 'PUBLISHED' && isCallerAssignedToForm(db, form, caller));
      if (!isAllowed) {
        throw new Error('FORBIDDEN: You are not authorized to upload files to this form.');
      }

      const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() || '' : rawBase64;
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.length === 0) {
        throw new Error('VALIDATION: Uploaded file is empty.');
      }

      const configuredMaxMb = Math.max(1, Number(deps.getSettingValue(db, 'max_upload_mb', '5')) || 5);
      const requestedMaxMb = payload.max_file_mb ? Math.min(configuredMaxMb, Number(payload.max_file_mb)) : configuredMaxMb;
      if (buf.length > requestedMaxMb * 1024 * 1024) {
        throw new Error(`VALIDATION: File "${fileName}" exceeds maximum limit of ${requestedMaxMb} MB.`);
      }

      const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
      if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_DOCUMENT_MIMES.has(mimeType)) {
        throw new Error('VALIDATION: Unsupported file format. Allowed: PDF, Word, Excel, CSV, TXT, PNG, JPG, WEBP, GIF.');
      }
      if (fieldType === 'IMAGE_UPLOAD' && !ALLOWED_IMAGE_MIMES.has(mimeType)) {
        throw new Error('VALIDATION: Image upload requires PNG, JPG, WEBP, or GIF.');
      }

      const fileId = `FILE-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO Form_File_Blobs (file_id, form_id, uploaded_by, college_id, file_name, mime_type, size_bytes, data_base64, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(fileId, formId, caller.user_id, caller.college_id || null, fileName, mimeType, buf.length, cleanBase64, now);

      deps.writeAudit(
        db,
        { user_id: caller.user_id, role: caller.role, college_id: caller.college_id },
        'FORM_FILE_UPLOADED',
        'Form_File_Blobs',
        fileId,
        `Uploaded file "${fileName}" (${mimeType}, ${buf.length} bytes) to form "${form.title}"`,
        ipHash,
        { college_id: caller.college_id }
      );

      const info: FormUploadedFileInfo = {
        file_id: fileId,
        file_name: fileName,
        mime_type: mimeType,
        size_bytes: buf.length,
      };
      return info;
    }

    case 'forms.getFile': {
      const fileId = String(payload.file_id || '').trim();
      if (!fileId) throw new Error('VALIDATION: file_id is required.');

      const blob = db.prepare('SELECT * FROM Form_File_Blobs WHERE file_id = ?').get(fileId) as
        | Record<string, unknown>
        | undefined;
      if (!blob) throw new Error('NOT_FOUND: Uploaded file not found.');

      const formRow = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(String(blob.form_id)) as
        | Record<string, unknown>
        | undefined;
      if (!formRow) throw new Error('NOT_FOUND: Associated form not found.');

      const form = hydrateFormRecord(db, formRow, caller);
      const isUploader = String(blob.uploaded_by) === caller.user_id;
      if (!isUploader && !canManageForm(form, caller)) {
        throw new Error('FORBIDDEN: You do not have permission to download this file.');
      }

      return {
        file_id: String(blob.file_id),
        file_name: String(blob.file_name),
        mime_type: String(blob.mime_type),
        size_bytes: Number(blob.size_bytes),
        data_base64: String(blob.data_base64),
      };
    }

    case 'forms.submit': {
      const formId = String(payload.form_id || '').trim();
      const mode = String(payload.mode || 'SUBMIT').toUpperCase() === 'DRAFT' ? 'DRAFT' : 'SUBMIT';
      const requestedSubId = payload.form_submission_id ? String(payload.form_submission_id).trim() : '';

      if (!formId) throw new Error('VALIDATION: form_id is required.');
      const row = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(formId) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new Error('NOT_FOUND: Form template not found.');

      const form = hydrateFormRecord(db, row, caller);
      if (form.status !== 'PUBLISHED') {
        throw new Error('VALIDATION: This form is not open for submissions.');
      }
      if (!isCallerAssignedToForm(db, form, caller)) {
        throw new Error('FORBIDDEN: This form is not assigned to your account or college.');
      }

      const allowLate = deps.getSettingValue(db, 'allow_late_submissions', 'false') === 'true';
      const deadlinePassed = form.deadline_at ? Date.now() > new Date(form.deadline_at).getTime() : false;
      if (mode === 'SUBMIT' && deadlinePassed && !allowLate) {
        throw new Error('VALIDATION: The submission deadline for this form has passed.');
      }

      const existingTargetSub = requestedSubId
        ? (db
            .prepare('SELECT * FROM Form_Submissions WHERE form_submission_id = ? AND form_id = ?')
            .get(requestedSubId, formId) as Record<string, unknown> | undefined)
        : undefined;

      if (requestedSubId && !existingTargetSub) {
        throw new Error('NOT_FOUND: Submission record not found.');
      }
      if (existingTargetSub && String(existingTargetSub.submitted_by_user_id) !== caller.user_id) {
        throw new Error('FORBIDDEN: You cannot modify another user submission.');
      }

      if (existingTargetSub && String(existingTargetSub.status) === 'SUBMITTED') {
        if (!form.allow_edit_before_deadline || (deadlinePassed && !allowLate)) {
          throw new Error('VALIDATION: Editing submitted responses is locked for this form.');
        }
      }

      // Prevent duplicate submissions unless allow_multiple_submissions is enabled
      if (!existingTargetSub && !form.allow_multiple_submissions) {
        const priorSubmitted =
          form.scope_level === 'DISTRICT' && caller.college_id
            ? (db
                .prepare(
                  "SELECT form_submission_id FROM Form_Submissions WHERE form_id = ? AND college_id = ? AND status = 'SUBMITTED'"
                )
                .get(formId, caller.college_id) as { form_submission_id: string } | undefined)
            : (db
                .prepare(
                  "SELECT form_submission_id FROM Form_Submissions WHERE form_id = ? AND submitted_by_user_id = ? AND status = 'SUBMITTED'"
                )
                .get(formId, caller.user_id) as { form_submission_id: string } | undefined);

        if (priorSubmitted && mode === 'SUBMIT') {
          throw new Error('VALIDATION: A response has already been submitted and multiple submissions are disabled.');
        }
      }

      // If saving draft without specific submission id, reuse caller's existing draft if one exists and multiple submissions is false
      let targetSubRow = existingTargetSub;
      if (!targetSubRow && !form.allow_multiple_submissions) {
        targetSubRow = db
          .prepare(
            "SELECT * FROM Form_Submissions WHERE form_id = ? AND submitted_by_user_id = ? AND status = 'DRAFT' ORDER BY updated_at DESC LIMIT 1"
          )
          .get(formId, caller.user_id) as Record<string, unknown> | undefined;
      }

      const rawAnswers = (payload.answers && typeof payload.answers === 'object' ? payload.answers : {}) as Record<
        string,
        unknown
      >;
      const rawRepeatSections = (
        payload.repeat_sections && typeof payload.repeat_sections === 'object' ? payload.repeat_sections : {}
      ) as Record<string, unknown>;

      // Build unified lookup map by field_key for condition evaluation
      const answersByKey: Record<string, unknown> = {};
      for (const f of form.fields) {
        if (rawAnswers[f.field_key] !== undefined) {
          answersByKey[f.field_key] = rawAnswers[f.field_key];
        } else if (rawAnswers[f.field_id] !== undefined) {
          answersByKey[f.field_key] = rawAnswers[f.field_id];
        } else if (f.default_value) {
          answersByKey[f.field_key] = f.default_value;
        }
      }

      const catalogs = getFormCatalogsForUser(db, caller);
      const sectionById = new Map(form.sections.map((s) => [s.section_id, s]));
      const preparedResponses: Array<{
        field_id: string;
        field_key: string;
        value_text: string;
        value_json: string;
        drive_file_id: string | null;
        drive_file_name: string | null;
      }> = [];

      for (const f of form.fields) {
        if (NON_INPUT_TYPES.has(f.field_type)) continue;
        const sec = sectionById.get(f.section_id);

        if (sec?.is_repeatable && Array.isArray(rawRepeatSections[sec.section_id])) {
          const rows = rawRepeatSections[sec.section_id] as Array<Record<string, unknown>>;
          const maxR = sec.max_repeats || 10;
          if (rows.length > maxR) {
            throw new Error(`VALIDATION: Section "${sec.title}" cannot exceed ${maxR} repeat entries.`);
          }
          const normalizedItems: unknown[] = [];
          const summaryTexts: string[] = [];
          let firstFileId: string | null = null;
          let firstFileName: string | null = null;

          for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
            const rowObj = rows[rIdx] || {};
            const rowScopedValues = { ...answersByKey, ...rowObj };
            const visible = isFieldVisible(f, rowScopedValues);
            if (!visible) continue;
            const req = mode === 'SUBMIT' && isFieldEffectivelyRequired(f, rowScopedValues);
            const rawVal = rowObj[f.field_key] !== undefined ? rowObj[f.field_key] : rowObj[f.field_id];
            const res = validateAndNormalizeFieldValue(f, rawVal, req, catalogs, db, formId);
            normalizedItems.push(res.valueJson ?? res.valueText);
            if (res.valueText) summaryTexts.push(`#${rIdx + 1}: ${res.valueText}`);
            if (!firstFileId && res.driveFileId) {
              firstFileId = res.driveFileId;
              firstFileName = res.driveFileName;
            }
          }

          if (mode === 'SUBMIT' && rows.length === 0 && f.is_required && isFieldVisible(f, answersByKey)) {
            throw new Error(`VALIDATION: Section "${sec.title}" requires at least one entry for "${f.label}".`);
          }

          preparedResponses.push({
            field_id: f.field_id,
            field_key: f.field_key,
            value_text: summaryTexts.join(' | '),
            value_json: JSON.stringify(normalizedItems),
            drive_file_id: firstFileId,
            drive_file_name: firstFileName,
          });
          continue;
        }

        const visible = isFieldVisible(f, answersByKey);
        if (!visible) continue;

        const req = mode === 'SUBMIT' && isFieldEffectivelyRequired(f, answersByKey);
        const rawVal = answersByKey[f.field_key];
        const normalized = validateAndNormalizeFieldValue(f, rawVal, req, catalogs, db, formId);
        if (isValuePresent(rawVal) || normalized.driveFileId) {
          preparedResponses.push({
            field_id: f.field_id,
            field_key: f.field_key,
            value_text: normalized.valueText,
            value_json: JSON.stringify(normalized.valueJson),
            drive_file_id: normalized.driveFileId,
            drive_file_name: normalized.driveFileName,
          });
        }
      }

      const now = new Date().toISOString();
      const isNew = !targetSubRow;
      const subId = targetSubRow ? String(targetSubRow.form_submission_id) : `FSUB-${crypto.randomUUID().slice(0, 10)}`;
      const nextStatus = mode === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
      const submittedAt = mode === 'SUBMIT' ? now : targetSubRow?.submitted_at ? String(targetSubRow.submitted_at) : null;
      const snapshotJson = JSON.stringify({
        version: form.version,
        sections: form.sections,
        fields: form.fields,
      });

      db.exec('BEGIN IMMEDIATE;');
      try {
        if (targetSubRow) {
          db.prepare(`
            UPDATE Form_Submissions
            SET status = ?, form_version = ?, schema_snapshot_json = ?, submitted_at = ?, updated_at = ?
            WHERE form_submission_id = ?
          `).run(nextStatus, form.version, snapshotJson, submittedAt, now, subId);
        } else {
          db.prepare(`
            INSERT INTO Form_Submissions (
              form_submission_id, form_id, submitted_by_user_id, college_id, status, form_version, schema_snapshot_json, submitted_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(subId, formId, caller.user_id, caller.college_id || null, nextStatus, form.version, snapshotJson, submittedAt, now);
        }

        db.prepare('DELETE FROM Form_Responses WHERE form_submission_id = ?').run(subId);
        const insResp = db.prepare(`
          INSERT INTO Form_Responses (
            response_id, form_submission_id, form_id, field_id, field_key, value_text, value_json, drive_file_id, drive_file_name, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of preparedResponses) {
          insResp.run(
            `FRSP-${crypto.randomUUID().slice(0, 10)}`,
            subId,
            formId,
            r.field_id,
            r.field_key,
            r.value_text,
            r.value_json,
            r.drive_file_id,
            r.drive_file_name,
            now,
            now
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      if (mode === 'SUBMIT') {
        if (form.scope_level === 'DISTRICT') {
          deps.writeNotification(db, {
            recipient_role: 'DISTRICT_FOCAL_PERSON',
            college_id: '',
            title: `Form Response Submitted: ${form.title}`,
            message: `${caller.college_name || caller.full_name} submitted response (${subId}).`,
            category: 'FORM',
            reference_id: subId,
          });
        } else if (form.owner_college_id) {
          deps.writeNotification(db, {
            recipient_role: 'COLLEGE_CONTROLLER',
            college_id: form.owner_college_id,
            title: `Form Response Submitted: ${form.title}`,
            message: `${caller.full_name} submitted response (${subId}).`,
            category: 'FORM',
            reference_id: subId,
          });
        }
      }

      deps.writeAudit(
        db,
        { user_id: caller.user_id, role: caller.role, college_id: caller.college_id },
        mode === 'SUBMIT' ? 'FORM_RESPONSE_SUBMITTED' : 'FORM_RESPONSE_DRAFT_SAVED',
        'Form_Submissions',
        subId,
        `${mode === 'SUBMIT' ? 'Submitted' : 'Saved draft for'} form "${form.title}" (v${form.version})`,
        ipHash,
        { college_id: caller.college_id }
      );

      const answersMap: Record<string, FormSubmissionAnswerItem> = {};
      for (const r of preparedResponses) {
        answersMap[r.field_key] = {
          field_id: r.field_id,
          field_key: r.field_key,
          value_text: r.value_text,
          value_json: safeParseJson(r.value_json, r.value_text),
          drive_file_id: r.drive_file_id,
          drive_file_name: r.drive_file_name,
        };
      }

      return {
        is_new: isNew,
        submission: {
          form_submission_id: subId,
          form_id: formId,
          submitted_by_user_id: caller.user_id,
          submitted_by_name: caller.full_name,
          submitted_by_username: caller.username,
          submitted_by_role: caller.role,
          college_id: caller.college_id,
          college_code: null,
          college_name: caller.college_name,
          status: nextStatus,
          form_version: form.version,
          submitted_at: submittedAt,
          updated_at: now,
          can_edit: form.allow_edit_before_deadline && !deadlinePassed,
          answers: answersMap,
        },
      };
    }

    case 'forms.responses': {
      if (!['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'].includes(caller.role)) {
        throw new Error('FORBIDDEN: Teachers cannot view other users responses.');
      }

      const formId = String(payload.form_id || '').trim();
      if (!formId) throw new Error('VALIDATION: form_id is required.');

      const row = db.prepare('SELECT * FROM Form_Templates WHERE form_id = ?').get(formId) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new Error('NOT_FOUND: Form template not found.');

      const form = hydrateFormRecord(db, row, caller);
      if (!canManageForm(form, caller)) {
        throw new Error('FORBIDDEN: You do not have permission to view responses for this form.');
      }

      const subRows = db
        .prepare(`
          SELECT
            fs.*,
            u.full_name AS submitted_by_name,
            u.username AS submitted_by_username,
            u.role AS submitted_by_role,
            c.college_code AS college_code,
            c.college_name AS college_name
          FROM Form_Submissions fs
          LEFT JOIN Users u ON u.user_id = fs.submitted_by_user_id
          LEFT JOIN Colleges c ON c.college_id = fs.college_id
          WHERE fs.form_id = ?
          ORDER BY COALESCE(fs.submitted_at, fs.updated_at) DESC
        `)
        .all(formId) as Array<Record<string, unknown>>;

      const allResponseRows = db
        .prepare('SELECT * FROM Form_Responses WHERE form_id = ?')
        .all(formId) as Array<Record<string, unknown>>;

      const responsesBySub = new Map<string, Record<string, FormSubmissionAnswerItem>>();
      for (const rr of allResponseRows) {
        const sid = String(rr.form_submission_id);
        if (!responsesBySub.has(sid)) responsesBySub.set(sid, {});
        responsesBySub.get(sid)![String(rr.field_key)] = {
          field_id: String(rr.field_id),
          field_key: String(rr.field_key),
          value_text: String(rr.value_text || ''),
          value_json: safeParseJson(rr.value_json, rr.value_text || ''),
          drive_file_id: rr.drive_file_id ? String(rr.drive_file_id) : null,
          drive_file_name: rr.drive_file_name ? String(rr.drive_file_name) : null,
        };
      }

      const allSubmissions: FormSubmissionRecord[] = subRows.map((sr) => ({
        form_submission_id: String(sr.form_submission_id),
        form_id: formId,
        submitted_by_user_id: String(sr.submitted_by_user_id),
        submitted_by_name: String(sr.submitted_by_name || sr.submitted_by_user_id),
        submitted_by_username: String(sr.submitted_by_username || ''),
        submitted_by_role: String(sr.submitted_by_role || 'TEACHER') as UserRole,
        college_id: sr.college_id ? String(sr.college_id) : null,
        college_code: sr.college_code ? String(sr.college_code) : null,
        college_name: sr.college_name ? String(sr.college_name) : null,
        status: String(sr.status) as 'DRAFT' | 'SUBMITTED',
        form_version: Number(sr.form_version || 1),
        submitted_at: sr.submitted_at ? String(sr.submitted_at) : null,
        updated_at: String(sr.updated_at),
        answers: responsesBySub.get(String(sr.form_submission_id)) || {},
        schema_snapshot: safeParseJson(sr.schema_snapshot_json, null),
      }));

      // Analytics over ALL submissions for this form
      const targets = computeAssignedTargets(db, form);
      const submittedOnly = allSubmissions.filter((s) => s.status === 'SUBMITTED');
      const draftsOnly = allSubmissions.filter((s) => s.status === 'DRAFT');

      const collegeStats: FormCollegeResponseStat[] = targets.assignedColleges.map((col) => {
        const colSubs = submittedOnly.filter((s) => s.college_id === col.college_id);
        const colDrafts = draftsOnly.filter((s) => s.college_id === col.college_id);
        return {
          college_id: col.college_id,
          college_code: col.college_code,
          college_name: col.college_name,
          tehsil: col.tehsil,
          submitted_count: colSubs.length,
          draft_count: colDrafts.length,
          status: colSubs.length > 0 ? 'SUBMITTED' : colDrafts.length > 0 ? 'DRAFT' : 'PENDING',
          last_submitted_at: colSubs[0]?.submitted_at || null,
        };
      });

      const uniqueSubmittedEntities = new Set(
        submittedOnly.map((s) => (form.scope_level === 'DISTRICT' ? s.college_id || s.submitted_by_user_id : s.submitted_by_user_id))
      );
      const uniqueDraftEntities = new Set(
        draftsOnly
          .filter((s) => !uniqueSubmittedEntities.has(form.scope_level === 'DISTRICT' ? s.college_id || s.submitted_by_user_id : s.submitted_by_user_id))
          .map((s) => (form.scope_level === 'DISTRICT' ? s.college_id || s.submitted_by_user_id : s.submitted_by_user_id))
      );

      const totalAssigned = targets.totalAssigned;
      const totalSubmitted = uniqueSubmittedEntities.size;
      const totalDrafts = uniqueDraftEntities.size;
      const totalPending = Math.max(0, totalAssigned - totalSubmitted);
      const submissionPct =
        totalAssigned > 0 ? Number(((Math.min(totalSubmitted, totalAssigned) / totalAssigned) * 100).toFixed(1)) : 0;

      const questionSummaries: FormQuestionSummary[] = form.fields
        .filter((f) => !NON_INPUT_TYPES.has(f.field_type))
        .map((f) => {
          const items = submittedOnly
            .map((s) => s.answers[f.field_key])
            .filter((ans) => ans && isValuePresent(ans.value_json ?? ans.value_text));

          const summary: FormQuestionSummary = {
            field_id: f.field_id,
            field_key: f.field_key,
            label: f.label,
            field_type: f.field_type,
            response_count: items.length,
          };

          if (CHOICE_TYPES.has(f.field_type) || f.field_type === 'YES_NO') {
            const counts = new Map<string, number>();
            const baseOptions = f.field_type === 'YES_NO' ? ['Yes', 'No'] : f.options;
            for (const opt of baseOptions) counts.set(opt, 0);
            for (const it of items) {
              const vals = Array.isArray(it.value_json) ? it.value_json.map(String) : [it.value_text];
              for (const v of vals) {
                if (!v) continue;
                counts.set(v, (counts.get(v) || 0) + 1);
              }
            }
            summary.option_counts = Array.from(counts.entries()).map(([option, count]) => ({
              option,
              count,
              percentage: items.length > 0 ? Number(((count / items.length) * 100).toFixed(1)) : 0,
            }));
          } else if (f.field_type === 'NUMBER') {
            const nums = items
              .map((it) => Number(it.value_json ?? it.value_text))
              .filter((n) => Number.isFinite(n));
            if (nums.length > 0) {
              const sum = nums.reduce((a, b) => a + b, 0);
              summary.numeric_stats = {
                min: Math.min(...nums),
                max: Math.max(...nums),
                avg: Number((sum / nums.length).toFixed(2)),
                count: nums.length,
              };
            }
          } else {
            summary.sample_values = items.slice(0, 5).map((it) => it.value_text);
          }

          return summary;
        });

      const analytics: FormAnalyticsSummary = {
        total_assigned: totalAssigned,
        total_submitted: totalSubmitted,
        total_drafts: totalDrafts,
        total_pending: totalPending,
        submission_percentage: submissionPct,
        college_stats: collegeStats,
        question_summaries: questionSummaries,
      };

      // Filter displayed submissions
      const filterCollegeId = payload.college_id ? String(payload.college_id).trim() : '';
      const filterUserId = payload.user_id ? String(payload.user_id).trim() : '';
      const filterStatus = payload.status ? String(payload.status).trim().toUpperCase() : '';
      const filterDateFrom = payload.date_from ? String(payload.date_from).trim() : '';
      const filterDateTo = payload.date_to ? String(payload.date_to).trim() : '';
      const filterSearch = payload.search ? String(payload.search).trim().toLowerCase() : '';

      const filteredSubmissions = allSubmissions.filter((s) => {
        if (filterCollegeId && s.college_id !== filterCollegeId) return false;
        if (filterUserId && s.submitted_by_user_id !== filterUserId) return false;
        if (filterStatus && s.status !== filterStatus) return false;
        const cmpDate = (s.submitted_at || s.updated_at).slice(0, 10);
        if (filterDateFrom && cmpDate < filterDateFrom) return false;
        if (filterDateTo && cmpDate > filterDateTo) return false;
        if (filterSearch) {
          const hay = [
            s.form_submission_id,
            s.submitted_by_name,
            s.submitted_by_username,
            s.college_name || '',
            s.college_code || '',
            ...Object.values(s.answers).map((a) => a.value_text),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(filterSearch)) return false;
        }
        return true;
      });

      const result: FormResponsesListResponse = {
        form,
        analytics,
        submissions: filteredSubmissions,
      };
      return result;
    }

    default:
      throw new Error(`UNKNOWN_ACTION: ${action}`);
  }
}

function notifyFormPublished(
  db: DatabaseSync,
  formId: string,
  title: string,
  scopeLevel: FormScopeLevel,
  ownerCollegeId: string | null,
  assignments: FormAssignmentConfig[],
  deadlineAt: string | null,
  deps: FormEngineDeps
): void {
  const deadlineText = deadlineAt ? ` Deadline: ${deadlineAt.slice(0, 16).replace('T', ' ')}.` : '';
  if (scopeLevel === 'DISTRICT') {
    const isAll = assignments.some((a) => a.target_type === 'ALL_COLLEGES');
    if (isAll) {
      deps.writeNotification(db, {
        recipient_role: 'COLLEGE_CONTROLLER',
        title: `New District Form Published: ${title}`,
        message: `District Focal Person published a district-wide form.${deadlineText}`,
        category: 'FORM',
        reference_id: formId,
      });
    } else {
      for (const a of assignments) {
        if (a.target_college_id) {
          deps.writeNotification(db, {
            recipient_role: 'COLLEGE_CONTROLLER',
            college_id: a.target_college_id,
            title: `New District Form Assigned: ${title}`,
            message: `Your college has been assigned a new district form.${deadlineText}`,
            category: 'FORM',
            reference_id: formId,
          });
        }
      }
    }
  } else if (ownerCollegeId) {
    const isAllTeachers = assignments.some((a) => a.target_type === 'ALL_COLLEGE_TEACHERS');
    if (isAllTeachers) {
      deps.writeNotification(db, {
        recipient_role: 'TEACHER',
        college_id: ownerCollegeId,
        title: `New College Form Published: ${title}`,
        message: `College Controller published a form for faculty.${deadlineText}`,
        category: 'FORM',
        reference_id: formId,
      });
    } else {
      for (const a of assignments) {
        if (a.target_user_id) {
          deps.writeNotification(db, {
            recipient_user_id: a.target_user_id,
            college_id: ownerCollegeId,
            title: `New Form Assigned: ${title}`,
            message: `College Controller assigned a form to your account.${deadlineText}`,
            category: 'FORM',
            reference_id: formId,
          });
        }
      }
    }
  }
}
