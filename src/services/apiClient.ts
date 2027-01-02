import type {
  AcademicSchemeGroup,
  AcademicSchemeState,
  AnalyticsReportFilterInput,
  AuditLogItem,
  AuthUser,
  BackupLogRecord,
  BackupRestoreResult,
  BootstrapStatus,
  ClassRecord,
  CollegeBrandingAssets,
  CollegeConsolidationReport,
  CollegeProfileResponse,
  CollegeRecord,
  CollegeResultAccessCodeResponse,
  CollegeSubmissionRecord,
  CollegeWhatsappNumberResponse,
  ComprehensiveAnalyticsReport,
  ControllerMonitoringRow,
  ControllerTeacherRecord,
  DashboardSummary,
  DispatchDeliveryStatus,
  DispatchStateEntry,
  DispatchStateResponse,
  DistrictAnalyticsReport,
  DistrictSubmissionDetailResponse,
  ExaminationRecord,
  ExamStatus,
  ExamType,
  FormAssignmentConfig,
  FormBuilderCatalogs,
  FormFieldConfig,
  FormResponsesListResponse,
  FormScopeLevel,
  FormSectionConfig,
  FormStatus,
  FormSubmissionRecord,
  FormTemplateRecord,
  FormUploadedFileInfo,
  GasStatusInfo,
  ImportLogRecord,
  ManagedUserRecord,
  NotificationFeedResponse,
  ResultEntryDetailRow,
  SecurityStatusResponse,
  SessionInfo,
  StudentImportRowInput,
  StudentRecord,
  SubjectRecord,
  SystemSettingRecord,
  TeacherActivityResponse,
  TeacherAssignmentRecord,
  TeacherDashboardResponse,
  TeacherMarkEntryInput,
  TeacherMarkSheetResponse,
  PublicResultMetaResponse,
  PublicStudentResultLookupResponse,
  StudentProgressComparisonResponse,
  StudentBulkDeleteResult,
  StudentDeleteResult,
  StudentPromoteResult,
  TeacherBulkImportResult,
  TeacherBulkImportRowInput,
  UserRole,
  WorkflowAuditTrailItem,
} from '../types/domain';

const SESSION_TOKEN_STORAGE_KEY = 'hed_sargodha_session_token';

function readStoredSessionToken(): string | null {
  try {
    const token = window.sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
    return token && token.trim() ? token : null;
  } catch {
    return null;
  }
}

// Session token is held in memory and mirrored in sessionStorage so page refreshes keep the active tab signed in.
let memoryToken: string | null = readStoredSessionToken();

interface CachedGetEntry {
  expiresAt: number;
  staleUntil: number;
  data: unknown;
  etag?: string;
}

const MAX_CACHE_ENTRIES = 120;
const SWR_STORAGE_PREFIX = 'hed_api_swr_v1::';
const MAX_PERSISTED_ITEM_CHARS = 120_000;
const getResponseCache = new Map<string, CachedGetEntry>();
const inFlightGetRequests = new Map<string, Promise<unknown>>();

export interface ApiActivityState {
  activeCount: number;
  mutationCount: number;
}

const apiActivityListeners = new Set<(state: ApiActivityState) => void>();
let activeRequestCount = 0;
let activeMutationCount = 0;

function emitApiActivity(): void {
  const snapshot: ApiActivityState = {
    activeCount: activeRequestCount,
    mutationCount: activeMutationCount,
  };
  apiActivityListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {
      // Ignore listener errors so requests never fail
    }
  });
}

function beginApiActivity(isMutation: boolean): () => void {
  activeRequestCount += 1;
  if (isMutation) activeMutationCount += 1;
  emitApiActivity();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeRequestCount = Math.max(0, activeRequestCount - 1);
    if (isMutation) {
      activeMutationCount = Math.max(0, activeMutationCount - 1);
    }
    emitApiActivity();
  };
}

export function subscribeApiActivity(listener: (state: ApiActivityState) => void): () => void {
  apiActivityListeners.add(listener);
  listener({
    activeCount: activeRequestCount,
    mutationCount: activeMutationCount,
  });
  return () => {
    apiActivityListeners.delete(listener);
  };
}

function tokenScopeTag(token: string | null): string {
  if (!token) return 'anon';
  // Lightweight non-reversible fingerprint so the raw bearer token is never used as a storage key
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `t${(h >>> 0).toString(36)}_${token.length}`;
}

function isPersistableUrl(url: string): boolean {
  return (
    url.startsWith('/api/colleges') ||
    url.startsWith('/api/classes') ||
    url.startsWith('/api/subjects') ||
    url.startsWith('/api/settings') ||
    url.startsWith('/api/forms/catalogs') ||
    url.startsWith('/api/examinations') ||
    url.startsWith('/api/academics/scheme') ||
    url.startsWith('/api/controller/profile') ||
    url.startsWith('/api/controller/teachers') ||
    url.startsWith('/api/controller/assignments') ||
    url.startsWith('/api/controller/datesheet') ||
    url.startsWith('/api/dashboard/summary')
  );
}

function getSwrGraceMs(url: string): number {
  if (
    url.startsWith('/api/colleges') ||
    url.startsWith('/api/classes') ||
    url.startsWith('/api/subjects') ||
    url.startsWith('/api/settings') ||
    url.startsWith('/api/forms/catalogs') ||
    url.startsWith('/api/examinations') ||
    url.startsWith('/api/academics/scheme')
  ) {
    return 15 * 60_000;
  }
  if (
    url.startsWith('/api/controller/teachers') ||
    url.startsWith('/api/controller/assignments') ||
    url.startsWith('/api/controller/profile')
  ) {
    return 10 * 60_000;
  }
  return 5 * 60_000;
}

function readPersistedCache(url: string): CachedGetEntry | undefined {
  if (!isPersistableUrl(url)) return undefined;
  try {
    const raw = window.sessionStorage.getItem(`${SWR_STORAGE_PREFIX}${tokenScopeTag(memoryToken)}::${url}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as CachedGetEntry;
    if (!parsed || typeof parsed.staleUntil !== 'number' || parsed.staleUntil <= Date.now()) {
      window.sessionStorage.removeItem(`${SWR_STORAGE_PREFIX}${tokenScopeTag(memoryToken)}::${url}`);
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function writePersistedCache(url: string, entry: CachedGetEntry): void {
  if (!isPersistableUrl(url)) return;
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length <= MAX_PERSISTED_ITEM_CHARS) {
      window.sessionStorage.setItem(
        `${SWR_STORAGE_PREFIX}${tokenScopeTag(memoryToken)}::${url}`,
        serialized
      );
    }
  } catch {
    // Ignore sessionStorage quota or availability errors
  }
}

function removePersistedCacheByPrefix(prefix?: string): void {
  try {
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const k = window.sessionStorage.key(i);
      if (!k || !k.startsWith(SWR_STORAGE_PREFIX)) continue;
      if (!prefix || k.includes(prefix)) {
        window.sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage unavailability
  }
}

function setCacheEntry(key: string, url: string, entry: CachedGetEntry): void {
  if (getResponseCache.has(key)) {
    getResponseCache.delete(key);
  } else if (getResponseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = getResponseCache.keys().next().value;
    if (oldestKey !== undefined) {
      getResponseCache.delete(oldestKey);
    }
  }
  getResponseCache.set(key, entry);
  writePersistedCache(url, entry);
}

export function invalidateApiCache(prefix?: string): void {
  if (!prefix) {
    getResponseCache.clear();
    removePersistedCacheByPrefix();
    return;
  }
  for (const key of Array.from(getResponseCache.keys())) {
    if (key.includes(prefix)) {
      getResponseCache.delete(key);
    }
  }
  removePersistedCacheByPrefix(prefix);
}

const MUTATION_INVALIDATION_RULES: Array<{ match: string; invalidate: string[] }> = [
  {
    match: '/api/colleges',
    invalidate: [
      '/api/colleges',
      '/api/forms/catalogs',
      '/api/dashboard/summary',
      '/api/controller/profile',
      '/api/district/',
      '/api/reports/',
    ],
  },
  {
    match: '/api/classes',
    invalidate: ['/api/classes', '/api/forms/catalogs', '/api/examinations', '/api/dashboard/summary'],
  },
  {
    match: '/api/subjects',
    invalidate: [
      '/api/subjects',
      '/api/forms/catalogs',
      '/api/examinations',
      '/api/dashboard/summary',
      '/api/controller/assignments',
      '/api/controller/teachers',
    ],
  },
  {
    match: '/api/examinations',
    invalidate: [
      '/api/examinations',
      '/api/dashboard/summary',
      '/api/controller/monitoring',
      '/api/controller/consolidation',
      '/api/teacher/',
      '/api/district/',
      '/api/reports/',
    ],
  },
  {
    match: '/api/users',
    invalidate: [
      '/api/users',
      '/api/controller/teachers',
      '/api/forms/catalogs',
      '/api/dashboard/summary',
      '/api/audit-logs',
    ],
  },
  {
    match: '/api/controller/branding',
    invalidate: ['/api/controller/branding', '/api/public/results/branding'],
  },
  {
    match: '/api/controller/result-access-code',
    invalidate: ['/api/controller/result-access-code', '/api/public/results/meta'],
  },
  {
    match: '/api/controller/whatsapp-number',
    invalidate: ['/api/controller/whatsapp-number'],
  },
  {
    match: '/api/controller/dispatch',
    invalidate: ['/api/controller/dispatch'],
  },
  {
    match: '/api/controller/teachers',
    invalidate: ['/api/controller/teachers', '/api/controller/assignments', '/api/dashboard/summary', '/api/audit-logs'],
  },
  {
    match: '/api/controller/assignments',
    invalidate: [
      '/api/controller/assignments',
      '/api/controller/teachers',
      '/api/controller/monitoring',
      '/api/teacher/',
      '/api/dashboard/summary',
    ],
  },
  {
    match: '/api/controller/students',
    invalidate: [
      '/api/controller/students',
      '/api/controller/imports',
      '/api/dashboard/summary',
      '/api/controller/monitoring',
      '/api/controller/consolidation',
      '/api/teacher/',
    ],
  },
  {
    match: '/api/controller/submissions',
    invalidate: [
      '/api/controller/monitoring',
      '/api/controller/consolidation',
      '/api/controller/submissions',
      '/api/district/',
      '/api/dashboard/summary',
      '/api/reports/',
      '/api/workflow/',
    ],
  },
  {
    match: '/api/controller/consolidation',
    invalidate: [
      '/api/controller/consolidation',
      '/api/controller/monitoring',
      '/api/district/',
      '/api/dashboard/summary',
      '/api/reports/',
      '/api/workflow/',
    ],
  },
  {
    match: '/api/controller/moderation',
    invalidate: [
      '/api/controller/moderation',
      '/api/controller/consolidation',
      '/api/district/',
      '/api/dashboard/summary',
      '/api/reports/',
      '/api/audit-logs',
    ],
  },
  {
    match: '/api/teacher/sheet',
    invalidate: [
      '/api/teacher/',
      '/api/controller/monitoring',
      '/api/controller/consolidation',
      '/api/dashboard/summary',
      '/api/reports/',
    ],
  },
  {
    match: '/api/district/submissions',
    invalidate: [
      '/api/district/',
      '/api/controller/consolidation',
      '/api/dashboard/summary',
      '/api/reports/',
      '/api/workflow/',
    ],
  },
  {
    match: '/api/notifications',
    invalidate: ['/api/notifications', '/api/dashboard/summary'],
  },
  {
    match: '/api/settings',
    invalidate: ['/api/settings', '/api/governance/'],
  },
  {
    match: '/api/academics/scheme',
    invalidate: ['/api/academics/scheme', '/api/subjects', '/api/classes'],
  },
  {
    match: '/api/forms',
    invalidate: ['/api/forms'],
  },
  {
    match: '/api/backups',
    invalidate: ['/api/backups', '/api/governance/'],
  },
  {
    match: '/api/reports/audit-export',
    invalidate: ['/api/audit-logs'],
  },
];

function invalidateCacheForMutation(url: string): void {
  const path = url.split('?')[0];
  for (const rule of MUTATION_INVALIDATION_RULES) {
    if (path.startsWith(rule.match)) {
      for (const prefix of rule.invalidate) {
        invalidateApiCache(prefix);
      }
      return;
    }
  }
  invalidateApiCache();
}

function getCacheTtlMs(url: string): number {
  if (url.startsWith('/api/auth/')) return 0;
  if (url.startsWith('/api/sessions/')) return 0;
  if (url.startsWith('/api/system/gas-status')) return 0;
  if (url.startsWith('/api/public/results/')) return 0;
  if (url.startsWith('/api/controller/moderation/grace')) return 0;
  if (url.startsWith('/api/controller/whatsapp-number')) return 0;
  if (url.startsWith('/api/controller/dispatch')) return 0;
  if (url.startsWith('/api/controller/branding')) return 5 * 60_000;
  if (
    url.startsWith('/api/colleges') ||
    url.startsWith('/api/classes') ||
    url.startsWith('/api/subjects') ||
    url.startsWith('/api/settings') ||
    url.startsWith('/api/forms/catalogs')
  ) {
    return 5 * 60_000;
  }
  if (url.startsWith('/api/academics/scheme') || url.startsWith('/api/controller/datesheet')) {
    return 2 * 60_000;
  }
  if (
    url.startsWith('/api/examinations') ||
    url.startsWith('/api/controller/profile') ||
    url.startsWith('/api/controller/teachers') ||
    url.startsWith('/api/controller/assignments')
  ) {
    return 2 * 60_000;
  }
  if (
    url.startsWith('/api/controller/students') ||
    url.startsWith('/api/controller/monitoring') ||
    url.startsWith('/api/controller/consolidation') ||
    url.startsWith('/api/controller/submissions/') ||
    url.startsWith('/api/teacher/') ||
    url.startsWith('/api/district/') ||
    url.startsWith('/api/reports/')
  ) {
    return 60_000;
  }
  return 45_000;
}

export function setAuthToken(token: string | null): void {
  if (memoryToken !== token) {
    invalidateApiCache();
    inFlightGetRequests.clear();
  }
  memoryToken = token;
  try {
    if (token) {
      window.sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function getAuthToken(): string | null {
  return memoryToken;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

async function requestJson<T>(url: string, options: RequestInit = {}, retries = 2): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const cacheKey = `${memoryToken || 'anon'}::${url}`;

  let staleCachedEntry: CachedGetEntry | undefined;
  let shouldServeStaleAndRevalidate = false;

  if (isGet) {
    const ttl = getCacheTtlMs(url);
    if (ttl > 0) {
      let cached = getResponseCache.get(cacheKey);
      if (!cached) {
        cached = readPersistedCache(url);
        if (cached) {
          getResponseCache.set(cacheKey, cached);
        }
      }
      const now = Date.now();
      if (cached && cached.expiresAt > now) {
        // Refresh LRU position and return immediately.
        getResponseCache.delete(cacheKey);
        getResponseCache.set(cacheKey, cached);
        return cached.data as T;
      }
      if (cached) {
        staleCachedEntry = cached;
        if (cached.staleUntil > now) {
          shouldServeStaleAndRevalidate = true;
        }
      }
    }

    if (!shouldServeStaleAndRevalidate) {
      const existingPromise = inFlightGetRequests.get(cacheKey);
      if (existingPromise) {
        return existingPromise as Promise<T>;
      }
    }
  }

  const execute = async (remainingRetries: number): Promise<T> => {
    const headers = new Headers(options.headers || {});
    if (!headers.has('Content-Type') && options.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (memoryToken) {
      headers.set('Authorization', `Bearer ${memoryToken}`);
    }
    if (isGet && staleCachedEntry?.etag) {
      headers.set('If-None-Match', staleCachedEntry.etag);
    }

    const targetUrl = `${API_BASE}${url}`;
    const timeoutSignal =
      !options.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(isGet ? 25_000 : 40_000)
        : options.signal;
    let res: Response;
    try {
      res = await fetch(targetUrl, { ...options, headers, signal: timeoutSignal });
    } catch (networkErr) {
      if (remainingRetries > 0 && isGet) {
        await new Promise((r) => setTimeout(r, 350));
        return execute(remainingRetries - 1);
      }
      throw new Error(networkErr instanceof Error ? networkErr.message : 'Network error reaching server.');
    }

    // Reuse cached payload without re-parsing JSON when server confirms data is unchanged (304 Not Modified).
    if (isGet && res.status === 304 && staleCachedEntry) {
      const ttl = getCacheTtlMs(url);
      if (ttl > 0) {
        const now = Date.now();
        setCacheEntry(cacheKey, url, {
          ...staleCachedEntry,
          expiresAt: now + ttl,
          staleUntil: now + ttl + getSwrGraceMs(url),
        });
      }
      return staleCachedEntry.data as T;
    }

    if ((res.status === 502 || res.status === 503 || res.status === 504) && remainingRetries > 0 && isGet) {
      await new Promise((r) => setTimeout(r, 350));
      return execute(remainingRetries - 1);
    }

    const rawText = await res.text();
    let body: {
      ok: boolean;
      data?: T;
      error?: string;
      gasVersion?: string | null;
      gasReachable?: boolean;
      gasProbeError?: string;
    };
    try {
      body = JSON.parse(rawText) as {
        ok: boolean;
        data?: T;
        error?: string;
        gasVersion?: string | null;
        gasReachable?: boolean;
        gasProbeError?: string;
      };
    } catch {
      const contentType = res.headers.get('content-type') || 'unknown';
      throw new Error(
        `Server returned non-JSON response (HTTP ${res.status}, ${contentType}). Please retry or verify the API gateway is running.`
      );
    }

    if (!res.ok || !body.ok) {
      let cleanMsg = (body.error || `Request failed (${res.status})`).replace(
        /^(UNAUTHORIZED|FORBIDDEN|VALIDATION|LOCKED|NOT_FOUND|PASSWORD_CHANGE_REQUIRED|GAS_GATEWAY_ERROR):\s*/,
        ''
      );
      if (cleanMsg.includes('UNKNOWN_ACTION') && 'gasVersion' in body) {
        const versionLabel = body.gasVersion
          ? body.gasVersion
          : body.gasProbeError
            ? `unreadable (${body.gasProbeError})`
            : 'older unversioned deployment';
        cleanMsg = `${cleanMsg} [Live GAS version: ${versionLabel}]`;
      }
      throw new Error(cleanMsg);
    }

    if (isGet) {
      const ttl = getCacheTtlMs(url);
      if (ttl > 0) {
        const etag = res.headers.get('ETag') || res.headers.get('etag') || undefined;
        const now = Date.now();
        setCacheEntry(cacheKey, url, {
          expiresAt: now + ttl,
          staleUntil: now + ttl + getSwrGraceMs(url),
          data: body.data,
          etag,
        });
      }
    } else {
      invalidateCacheForMutation(url);
    }

    return body.data as T;
  };

  if (isGet) {
    if (shouldServeStaleAndRevalidate && staleCachedEntry) {
      if (!inFlightGetRequests.has(cacheKey)) {
        const bgRefresh = execute(0)
          .catch(() => {
            // Keep serving cached copy on transient background refresh failure
          })
          .finally(() => {
            inFlightGetRequests.delete(cacheKey);
          });
        inFlightGetRequests.set(cacheKey, bgRefresh);
      }
      return staleCachedEntry.data as T;
    }
    const endActivity = beginApiActivity(!isGet);
    const pending = execute(retries).finally(() => {
      endActivity();
      inFlightGetRequests.delete(cacheKey);
    });
    inFlightGetRequests.set(cacheKey, pending);
    return pending;
  }

  const endActivity = beginApiActivity(true);
  return execute(retries).finally(endActivity);
}

export const apiClient = {
  getBootstrapStatus(): Promise<BootstrapStatus> {
    return requestJson<BootstrapStatus>('/api/auth/bootstrap-status');
  },

  claimAdmin(payload: {
    username: string;
    password: string;
    full_name: string;
    email: string;
    phone: string;
  }): Promise<{ token: string; user: AuthUser }> {
    return requestJson<{ token: string; user: AuthUser }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(username: string, password: string): Promise<{ token: string; user: AuthUser }> {
    return requestJson<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  },

  logout(): Promise<{ loggedOut: boolean }> {
    return requestJson<{ loggedOut: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  me(): Promise<{ user: AuthUser }> {
    return requestJson<{ user: AuthUser }>('/api/auth/me');
  },

  changePassword(currentPassword: string, newPassword: string): Promise<{ updated: boolean; user: AuthUser }> {
    return requestJson<{ updated: boolean; user: AuthUser }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  getDashboardSummary(): Promise<DashboardSummary> {
    return requestJson<DashboardSummary>('/api/dashboard/summary');
  },

  listColleges(): Promise<CollegeRecord[]> {
    return requestJson<CollegeRecord[]>('/api/colleges');
  },

  createCollege(payload: {
    college_code: string;
    college_name: string;
    tehsil: string;
    gender_type: 'BOYS' | 'GIRLS' | 'COED';
    principal_name: string;
    contact_phone: string;
    email: string;
  }): Promise<CollegeRecord> {
    return requestJson<CollegeRecord>('/api/colleges', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCollege(
    collegeId: string,
    payload: Partial<{
      college_code: string;
      college_name: string;
      tehsil: string;
      gender_type: 'BOYS' | 'GIRLS' | 'COED';
      principal_name: string;
      contact_phone: string;
      email: string;
    }>
  ): Promise<CollegeRecord> {
    return requestJson<CollegeRecord>(`/api/colleges/${encodeURIComponent(collegeId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  setCollegeStatus(collegeId: string, isActive: boolean): Promise<{ college_id: string; is_active: boolean }> {
    return requestJson(`/api/colleges/${encodeURIComponent(collegeId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  listClasses(): Promise<ClassRecord[]> {
    return requestJson<ClassRecord[]>('/api/classes');
  },

  createClass(payload: {
    class_code: string;
    class_name: string;
    year_level: 1 | 2;
    program_group: string;
  }): Promise<ClassRecord> {
    return requestJson<ClassRecord>('/api/classes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateClass(
    classId: string,
    payload: Partial<{ class_code: string; class_name: string; year_level: 1 | 2; program_group: string }>
  ): Promise<ClassRecord> {
    return requestJson<ClassRecord>(`/api/classes/${encodeURIComponent(classId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  setClassStatus(classId: string, isActive: boolean): Promise<{ class_id: string; is_active: boolean }> {
    return requestJson(`/api/classes/${encodeURIComponent(classId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  listSubjects(): Promise<SubjectRecord[]> {
    return requestJson<SubjectRecord[]>('/api/subjects');
  },

  createSubject(payload: {
    subject_code: string;
    subject_name: string;
    stream: string;
    default_max_marks: number;
    default_pass_marks: number;
    grading_mode: 'MARKS' | 'PASS_FAIL';
  }): Promise<SubjectRecord> {
    return requestJson<SubjectRecord>('/api/subjects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateSubject(
    subjectId: string,
    payload: Partial<{
      subject_code: string;
      subject_name: string;
      stream: string;
      default_max_marks: number;
      default_pass_marks: number;
      grading_mode: 'MARKS' | 'PASS_FAIL';
      sync_active_exams: boolean;
    }>
  ): Promise<SubjectRecord & { synced_exams_count?: number; synced_exam_subjects_count?: number }> {
    return requestJson<SubjectRecord & { synced_exams_count?: number; synced_exam_subjects_count?: number }>(
      `/api/subjects/${encodeURIComponent(subjectId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  setSubjectStatus(subjectId: string, isActive: boolean): Promise<{ subject_id: string; is_active: boolean }> {
    return requestJson(`/api/subjects/${encodeURIComponent(subjectId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  listExaminations(): Promise<ExaminationRecord[]> {
    return requestJson<ExaminationRecord[]>('/api/examinations');
  },

  createExamination(payload: {
    exam_code: string;
    exam_title: string;
    exam_type: ExamType;
    academic_session: string;
    start_date: string;
    end_date: string;
    submission_deadline: string;
    status: 'DRAFT' | 'ACTIVE';
    classes: string[];
    subjects: Array<{
      class_id: string;
      subject_id: string;
      grading_mode: 'MARKS' | 'PASS_FAIL';
      max_marks: number;
      pass_marks?: number;
      pass_percentage?: number;
    }>;
  }): Promise<ExaminationRecord> {
    return requestJson<ExaminationRecord>('/api/examinations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateExamination(
    examId: string,
    payload: Partial<{
      exam_code: string;
      exam_title: string;
      exam_type: ExamType;
      academic_session: string;
      start_date: string;
      end_date: string;
      submission_deadline: string;
      classes: string[];
      subjects: Array<{
        class_id: string;
        subject_id: string;
        grading_mode: 'MARKS' | 'PASS_FAIL';
        max_marks: number;
        pass_marks?: number;
        pass_percentage?: number;
      }>;
    }>
  ): Promise<ExaminationRecord> {
    return requestJson<ExaminationRecord>(`/api/examinations/${encodeURIComponent(examId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  setExaminationStatus(examId: string, status: ExamStatus): Promise<ExaminationRecord> {
    return requestJson<ExaminationRecord>(`/api/examinations/${encodeURIComponent(examId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  getDistrictAnalytics(examId?: string): Promise<DistrictAnalyticsReport> {
    const query = examId ? `?exam_id=${encodeURIComponent(examId)}` : '';
    return requestJson<DistrictAnalyticsReport>(`/api/district/analytics${query}`);
  },

  getDistrictSubmissionDetail(submissionId: string): Promise<DistrictSubmissionDetailResponse> {
    return requestJson<DistrictSubmissionDetailResponse>(
      `/api/district/submissions/${encodeURIComponent(submissionId)}`
    );
  },

  getWorkflowAuditTrail(filters?: {
    college_id?: string;
    exam_id?: string;
    limit?: number;
  }): Promise<WorkflowAuditTrailItem[]> {
    const params = new URLSearchParams();
    if (filters?.college_id) params.set('college_id', filters.college_id);
    if (filters?.exam_id) params.set('exam_id', filters.exam_id);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const q = params.toString();
    return requestJson<WorkflowAuditTrailItem[]>(`/api/workflow/audit-trail${q ? `?${q}` : ''}`);
  },

  reviewCollegeSubmission(
    submissionId: string,
    decision: 'APPROVED' | 'RETURNED' | 'DISTRICT_ACCEPTED' | 'DISTRICT_RETURNED',
    remarks: string
  ): Promise<{
    review_id: string;
    college_submission_id: string;
    decision: string;
    workflow_status?: string;
  }> {
    return requestJson(`/api/district/submissions/${encodeURIComponent(submissionId)}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, remarks }),
    });
  },

  listSettings(): Promise<SystemSettingRecord[]> {
    return requestJson<SystemSettingRecord[]>('/api/settings');
  },

  updateSettings(updates: Array<{ setting_key: string; setting_value: string }>): Promise<SystemSettingRecord[]> {
    return requestJson<SystemSettingRecord[]>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ updates }),
    });
  },

  listBackups(): Promise<BackupLogRecord[]> {
    return requestJson<BackupLogRecord[]>('/api/backups');
  },

  runBackup(notes?: string): Promise<BackupLogRecord> {
    return requestJson<BackupLogRecord>('/api/backups/run', {
      method: 'POST',
      body: JSON.stringify({ notes: notes || '' }),
    });
  },

  runDailyBackup(force = false): Promise<{ ran: boolean; reason?: string; backup?: BackupLogRecord }> {
    return requestJson('/api/backups/run-daily', {
      method: 'POST',
      body: JSON.stringify({ force }),
    });
  },

  restoreBackup(
    backupId: string,
    payload: { confirm: boolean; confirmation_phrase: string }
  ): Promise<BackupRestoreResult> {
    return requestJson<BackupRestoreResult>(`/api/backups/${encodeURIComponent(backupId)}/restore`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getSecurityStatus(): Promise<SecurityStatusResponse> {
    return requestJson<SecurityStatusResponse>('/api/governance/security-status');
  },

  listNotifications(filters?: {
    category?: string;
    unread_only?: boolean;
    limit?: number;
  }): Promise<NotificationFeedResponse> {
    const params = new URLSearchParams();
    if (filters?.category) params.set('category', filters.category);
    if (filters?.unread_only) params.set('unread_only', 'true');
    if (filters?.limit) params.set('limit', String(filters.limit));
    const q = params.toString();
    return requestJson<NotificationFeedResponse>(`/api/notifications${q ? `?${q}` : ''}`);
  },

  markNotificationRead(notificationId: string): Promise<{ notification_id: string; is_read: boolean }> {
    return requestJson(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: 'POST',
    });
  },

  markAllNotificationsRead(): Promise<{ marked_count: number }> {
    return requestJson('/api/notifications/read-all', { method: 'POST' });
  },

  checkApproachingDeadlines(): Promise<{ created_count: number }> {
    return requestJson('/api/notifications/check-deadlines', { method: 'POST' });
  },

  sendDeadlineReminder(payload: {
    target_scope: 'TEACHER' | 'ALL_PENDING_TEACHERS' | 'COLLEGE' | 'ALL_PENDING_COLLEGES';
    exam_id?: string;
    target_user_id?: string;
    target_college_id?: string;
    subject_label?: string;
    custom_message?: string;
  }): Promise<{ sent_count: number; recipients: string[] }> {
    return requestJson('/api/notifications/send-reminder', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listAuditLogs(filters?: {
    action?: string;
    actor_role?: string;
    entity_type?: string;
    date_from?: string;
    date_to?: string;
    search?: string;
    limit?: number;
  }): Promise<AuditLogItem[]> {
    const params = new URLSearchParams();
    if (filters?.action) params.set('action', filters.action);
    if (filters?.actor_role) params.set('actor_role', filters.actor_role);
    if (filters?.entity_type) params.set('entity_type', filters.entity_type);
    if (filters?.date_from) params.set('date_from', filters.date_from);
    if (filters?.date_to) params.set('date_to', filters.date_to);
    if (filters?.search) params.set('search', filters.search);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const q = params.toString();
    return requestJson<AuditLogItem[]>(`/api/audit-logs${q ? `?${q}` : ''}`);
  },

  listUsers(): Promise<ManagedUserRecord[]> {
    return requestJson<ManagedUserRecord[]>('/api/users');
  },

  createUser(payload: {
    username: string;
    password: string;
    full_name: string;
    email: string;
    phone: string;
    role: UserRole;
    college_id?: string | null;
    must_change_password?: boolean;
    employee_code?: string;
    designation?: string;
    department?: string;
  }): Promise<{ user_id: string; username: string; role: UserRole }> {
    return requestJson('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resetUserPassword(userId: string, newPassword: string): Promise<{ reset: boolean }> {
    return requestJson(`/api/users/${encodeURIComponent(userId)}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
  },

  setUserStatus(userId: string, isActive: boolean): Promise<{ user_id: string; is_active: boolean }> {
    return requestJson(`/api/users/${encodeURIComponent(userId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  unlockUser(userId: string): Promise<{ unlocked: boolean }> {
    return requestJson(`/api/users/${encodeURIComponent(userId)}/unlock`, { method: 'POST' });
  },

  getActiveSessions(): Promise<SessionInfo[]> {
    return requestJson<SessionInfo[]>('/api/sessions/active');
  },

  revokeSession(sessionId: string): Promise<{ revoked: boolean }> {
    return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/revoke`, { method: 'POST' });
  },

  getGasStatus(): Promise<GasStatusInfo> {
    return requestJson<GasStatusInfo>('/api/system/gas-status');
  },

  bootstrapRemoteSheets(): Promise<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    createdSheets: string[];
    verifiedSheets: string[];
    totalWorksheets: number;
  }> {
    return requestJson('/api/system/bootstrap-sheets', { method: 'POST' });
  },

  // Stage 4: College Controller Endpoints
  getControllerProfile(collegeId?: string): Promise<CollegeProfileResponse> {
    const q = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson<CollegeProfileResponse>(`/api/controller/profile${q}`);
  },

  getControllerBranding(collegeId?: string): Promise<CollegeBrandingAssets> {
    const q = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson<CollegeBrandingAssets>(`/api/controller/branding${q}`);
  },

  saveControllerBranding(payload: {
    college_id?: string;
    logo_data_url?: string | null;
    controller_signature_data_url?: string | null;
    principal_signature_data_url?: string | null;
  }): Promise<CollegeBrandingAssets> {
    return requestJson<CollegeBrandingAssets>('/api/controller/branding', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getControllerResultAccessCode(collegeId?: string): Promise<CollegeResultAccessCodeResponse> {
    const q = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson<CollegeResultAccessCodeResponse>(`/api/controller/result-access-code${q}`);
  },

  saveControllerResultAccessCode(payload: {
    college_id?: string;
    access_code: string;
  }): Promise<CollegeResultAccessCodeResponse> {
    return requestJson<CollegeResultAccessCodeResponse>('/api/controller/result-access-code', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getControllerWhatsappNumber(collegeId?: string): Promise<CollegeWhatsappNumberResponse> {
    const q = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson<CollegeWhatsappNumberResponse>(`/api/controller/whatsapp-number${q}`);
  },

  saveControllerWhatsappNumber(payload: {
    college_id?: string;
    whatsapp_number: string;
  }): Promise<CollegeWhatsappNumberResponse> {
    return requestJson<CollegeWhatsappNumberResponse>('/api/controller/whatsapp-number', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getDispatchState(params: { college_id?: string; exam_id: string }): Promise<DispatchStateResponse> {
    const qs = new URLSearchParams();
    if (params.college_id) qs.set('college_id', params.college_id);
    qs.set('exam_id', params.exam_id);
    return requestJson<DispatchStateResponse>(`/api/controller/dispatch?${qs.toString()}`);
  },

  saveDispatchPhones(payload: {
    college_id?: string;
    entries: Array<{ student_id: string; mobile_number: string }>;
  }): Promise<{ saved_count: number; updated_at: string }> {
    return requestJson('/api/controller/dispatch/phones', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDispatchStatus(payload: {
    college_id?: string;
    exam_id: string;
    student_id: string;
    channel: 'WA' | 'SMS';
    status: DispatchDeliveryStatus;
  }): Promise<DispatchStateEntry> {
    return requestJson('/api/controller/dispatch/status', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listCollegeTeachers(collegeId?: string): Promise<ControllerTeacherRecord[]> {
    const q = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson<ControllerTeacherRecord[]>(`/api/controller/teachers${q}`);
  },

  updateCollegeTeacher(
    teacherId: string,
    payload: {
      full_name?: string;
      email?: string;
      phone?: string;
      employee_code?: string;
      designation?: string;
      department?: string;
      qualification?: string;
    }
  ): Promise<{ teacher_id: string; full_name: string }> {
    return requestJson(`/api/controller/teachers/${encodeURIComponent(teacherId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteCollegeTeacher(
    teacherId: string
  ): Promise<{ teacher_id: string; user_id: string; full_name: string; removed_assignments: number }> {
    return requestJson(`/api/controller/teachers/${encodeURIComponent(teacherId)}`, {
      method: 'DELETE',
    });
  },

  getTeacherActivity(teacherId: string): Promise<TeacherActivityResponse> {
    return requestJson<TeacherActivityResponse>(`/api/controller/teachers/${encodeURIComponent(teacherId)}/activity`);
  },

  listTeacherAssignments(collegeId?: string): Promise<TeacherAssignmentRecord[]> {
    const q = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson<TeacherAssignmentRecord[]>(`/api/controller/assignments${q}`);
  },

  createTeacherAssignment(payload: {
    teacher_id: string;
    class_id: string;
    subject_id: string;
    academic_session: string;
    section_name?: string;
    is_active?: boolean;
    college_id?: string;
  }): Promise<TeacherAssignmentRecord> {
    return requestJson<TeacherAssignmentRecord>('/api/controller/assignments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  setTeacherAssignmentStatus(
    assignmentId: string,
    isActive: boolean
  ): Promise<{ assignment_id: string; is_active: boolean }> {
    return requestJson(`/api/controller/assignments/${encodeURIComponent(assignmentId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  deleteTeacherAssignment(
    assignmentId: string
  ): Promise<{
    assignment_id: string;
    teacher_id: string;
    teacher_name: string;
    subject_name: string;
    class_name: string;
    section_name: string;
    removed_empty_drafts: number;
  }> {
    return requestJson(`/api/controller/assignments/${encodeURIComponent(assignmentId)}`, {
      method: 'DELETE',
    });
  },

  listCollegeStudents(filters?: {
    college_id?: string;
    class_id?: string;
    search?: string;
    include_inactive?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<StudentRecord[]> {
    const params = new URLSearchParams();
    if (filters?.college_id) params.set('college_id', filters.college_id);
    if (filters?.class_id) params.set('class_id', filters.class_id);
    if (filters?.search) params.set('search', filters.search);
    if (filters?.include_inactive) params.set('include_inactive', 'true');
    if (filters?.limit && filters.limit > 0) params.set('limit', String(filters.limit));
    if (filters?.offset && filters.offset > 0) params.set('offset', String(filters.offset));
    const q = params.toString();
    return requestJson<StudentRecord[]>(`/api/controller/students${q ? `?${q}` : ''}`);
  },

  createCollegeStudent(payload: {
    roll_no: string;
    registration_no?: string;
    student_name: string;
    father_name?: string;
    class_id: string;
    section_name?: string;
    enrolled_subject_ids?: string[];
    admission_year?: string;
    college_id?: string;
  }): Promise<StudentRecord> {
    return requestJson<StudentRecord>('/api/controller/students', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCollegeStudent(
    studentId: string,
    payload: Partial<{
      roll_no: string;
      registration_no: string;
      student_name: string;
      father_name: string;
      class_id: string;
      section_name: string;
      enrolled_subject_ids: string[];
      admission_year: string;
    }>
  ): Promise<StudentRecord> {
    return requestJson<StudentRecord>(`/api/controller/students/${encodeURIComponent(studentId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  setCollegeStudentStatus(
    studentId: string,
    isActive: boolean
  ): Promise<{ student_id: string; is_active: boolean }> {
    return requestJson(`/api/controller/students/${encodeURIComponent(studentId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  deleteCollegeStudent(studentId: string): Promise<StudentDeleteResult> {
    return requestJson<StudentDeleteResult>(`/api/controller/students/${encodeURIComponent(studentId)}`, {
      method: 'DELETE',
    });
  },

  bulkDeleteCollegeStudents(payload: {
    mode: 'SELECTED' | 'ALL';
    student_ids?: string[];
    class_id?: string;
    class_ids?: string[];
    include_inactive?: boolean;
    college_id?: string;
  }): Promise<StudentBulkDeleteResult> {
    return requestJson<StudentBulkDeleteResult>('/api/controller/students/delete-bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  importCollegeStudents(payload: {
    file_name: string;
    duplicate_mode: 'SKIP' | 'UPDATE';
    rows: StudentImportRowInput[];
    college_id?: string;
  }): Promise<ImportLogRecord> {
    return requestJson<ImportLogRecord>('/api/controller/students/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listCollegeImports(collegeId?: string): Promise<ImportLogRecord[]> {
    const q = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson<ImportLogRecord[]>(`/api/controller/imports${q}`);
  },

  getControllerMonitoring(examId?: string, collegeId?: string): Promise<{
    exam: { exam_id: string; exam_code: string; exam_title: string; status: string } | null;
    rows: ControllerMonitoringRow[];
  }> {
    const params = new URLSearchParams();
    if (examId) params.set('exam_id', examId);
    if (collegeId) params.set('college_id', collegeId);
    const q = params.toString();
    return requestJson(`/api/controller/monitoring${q ? `?${q}` : ''}`);
  },

  getSubmissionStudentEntries(submissionId: string): Promise<ResultEntryDetailRow[]> {
    return requestJson<ResultEntryDetailRow[]>(
      `/api/controller/submissions/${encodeURIComponent(submissionId)}/entries`
    );
  },

  reviewTeacherSubmission(
    submissionId: string,
    decision: 'APPROVED' | 'RETURNED' | 'REOPEN',
    remarks: string
  ): Promise<{ submission_id: string; status: string; controller_remarks: string }> {
    return requestJson(`/api/controller/submissions/${encodeURIComponent(submissionId)}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, remarks }),
    });
  },

  getCollegeConsolidation(examId?: string, collegeId?: string): Promise<CollegeConsolidationReport> {
    const params = new URLSearchParams();
    if (examId) params.set('exam_id', examId);
    if (collegeId) params.set('college_id', collegeId);
    const q = params.toString();
    return requestJson<CollegeConsolidationReport>(`/api/controller/consolidation${q ? `?${q}` : ''}`);
  },

  submitCollegeConsolidation(payload: {
    exam_id: string;
    report_date: string;
    controller_note?: string;
    college_id?: string;
  }): Promise<CollegeSubmissionRecord> {
    return requestJson<CollegeSubmissionRecord>('/api/controller/consolidation/submit', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listGraceMarks(examId: string, collegeId?: string): Promise<{
    max_grace_per_subject: number;
    awards: Array<{
      award_id: string;
      exam_id: string;
      college_id: string;
      student_id: string;
      roll_no: string;
      student_name: string;
      father_name: string;
      class_id: string;
      class_name: string;
      year_level: 1 | 2;
      subject_id: string;
      subject_name: string;
      original_marks: number;
      grace_marks: number;
      final_marks: number;
      max_marks: number;
      pass_marks: number;
      reason: string;
      applied_by: string;
      applied_at: string;
    }>;
  }> {
    const params = new URLSearchParams({ exam_id: examId });
    if (collegeId) params.set('college_id', collegeId);
    return requestJson(`/api/controller/moderation/grace?${params.toString()}`);
  },

  applyGraceMarks(payload: {
    exam_id: string;
    college_id?: string;
    max_grace_per_student?: number;
    awards: Array<{
      student_id: string;
      class_id: string;
      subject_id: string;
      grace_marks: number;
      reason?: string;
    }>;
  }): Promise<{ applied_count: number; awards: Array<Record<string, unknown>> }> {
    return requestJson('/api/controller/moderation/grace/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revertGraceMarks(payload: {
    exam_id?: string;
    grace_id?: string;
    student_id?: string;
    subject_id?: string;
  }): Promise<{ reverted: boolean; grace_id: string }> {
    return requestJson('/api/controller/moderation/grace/revert', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Stage 5: Teacher Portal Endpoints
  getTeacherPortalDashboard(): Promise<TeacherDashboardResponse> {
    return requestJson<TeacherDashboardResponse>('/api/teacher/dashboard');
  },

  getTeacherMarkSheet(params: {
    exam_id?: string;
    assignment_id?: string;
    class_id?: string;
    subject_id?: string;
    submission_id?: string;
  }): Promise<TeacherMarkSheetResponse> {
    const q = new URLSearchParams();
    if (params.exam_id) q.set('exam_id', params.exam_id);
    if (params.assignment_id) q.set('assignment_id', params.assignment_id);
    if (params.class_id) q.set('class_id', params.class_id);
    if (params.subject_id) q.set('subject_id', params.subject_id);
    if (params.submission_id) q.set('submission_id', params.submission_id);
    const qs = q.toString();
    return requestJson<TeacherMarkSheetResponse>(`/api/teacher/sheet${qs ? `?${qs}` : ''}`);
  },

  saveTeacherSheetDraft(payload: {
    exam_id: string;
    assignment_id?: string;
    class_id?: string;
    subject_id?: string;
    entries: TeacherMarkEntryInput[];
  }): Promise<{
    submission_id: string;
    status: string;
    version_no: number;
    submitted_at: string | null;
    stats: TeacherMarkSheetResponse['stats'];
  }> {
    return requestJson('/api/teacher/sheet/draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitTeacherMarkSheet(payload: {
    exam_id: string;
    assignment_id?: string;
    class_id?: string;
    subject_id?: string;
    entries: TeacherMarkEntryInput[];
  }): Promise<{
    submission_id: string;
    status: string;
    version_no: number;
    submitted_at: string | null;
    stats: TeacherMarkSheetResponse['stats'];
  }> {
    return requestJson('/api/teacher/sheet/submit', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Stage 7: Dynamic Form Builder, Submissions, Uploads & Analytics Endpoints
  getFormCatalogs(): Promise<FormBuilderCatalogs> {
    return requestJson<FormBuilderCatalogs>('/api/forms/catalogs');
  },

  listForms(): Promise<{
    managed_forms: FormTemplateRecord[];
    assigned_forms: FormTemplateRecord[];
  }> {
    return requestJson('/api/forms');
  },

  getFormDetail(formId: string): Promise<{
    form: FormTemplateRecord;
    my_submissions: FormSubmissionRecord[];
    active_draft: FormSubmissionRecord | null;
    catalogs: FormBuilderCatalogs;
  }> {
    return requestJson(`/api/forms/${encodeURIComponent(formId)}`);
  },

  saveForm(payload: {
    form_id?: string;
    title: string;
    description: string;
    instructions: string;
    scope_level: FormScopeLevel;
    owner_college_id?: string | null;
    is_mandatory: boolean;
    allow_multiple_submissions: boolean;
    allow_edit_before_deadline: boolean;
    is_multipage: boolean;
    deadline_at: string | null;
    sections: FormSectionConfig[];
    fields: FormFieldConfig[];
    assignments: FormAssignmentConfig[];
    publish_now?: boolean;
  }): Promise<FormTemplateRecord> {
    if (payload.form_id) {
      return requestJson<FormTemplateRecord>(`/api/forms/${encodeURIComponent(payload.form_id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return requestJson<FormTemplateRecord>('/api/forms', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  setFormStatus(formId: string, status: FormStatus): Promise<FormTemplateRecord> {
    return requestJson<FormTemplateRecord>(`/api/forms/${encodeURIComponent(formId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  uploadFormFile(
    formId: string,
    payload: {
      field_type: 'FILE_UPLOAD' | 'IMAGE_UPLOAD';
      file_name: string;
      mime_type: string;
      data_base64: string;
      max_file_mb?: number | null;
    }
  ): Promise<FormUploadedFileInfo> {
    return requestJson<FormUploadedFileInfo>(`/api/forms/${encodeURIComponent(formId)}/upload`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async downloadFormFileBlob(fileId: string, fallbackName = 'attachment'): Promise<void> {
    const headers = new Headers();
    if (memoryToken) {
      headers.set('Authorization', `Bearer ${memoryToken}`);
    }
    const res = await fetch(`${API_BASE}/api/forms/files/${encodeURIComponent(fileId)}`, { headers });
    if (!res.ok) {
      let errMsg = `Failed to download attachment (HTTP ${res.status})`;
      try {
        const json = (await res.json()) as { error?: string };
        if (json.error) errMsg = json.error;
      } catch {
        // ignore JSON parse error
      }
      throw new Error(errMsg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },

  saveFormDraft(
    formId: string,
    payload: {
      form_submission_id?: string | null;
      answers: Record<string, unknown>;
      repeat_sections?: Record<string, Array<Record<string, unknown>>>;
    }
  ): Promise<{ is_new: boolean; submission: FormSubmissionRecord }> {
    return requestJson(`/api/forms/${encodeURIComponent(formId)}/draft`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitFormResponse(
    formId: string,
    payload: {
      form_submission_id?: string | null;
      answers: Record<string, unknown>;
      repeat_sections?: Record<string, Array<Record<string, unknown>>>;
    }
  ): Promise<{ is_new: boolean; submission: FormSubmissionRecord }> {
    return requestJson(`/api/forms/${encodeURIComponent(formId)}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getFormResponses(
    formId: string,
    filters: {
      college_id?: string;
      user_id?: string;
      status?: string;
      date_from?: string;
      date_to?: string;
      search?: string;
    } = {}
  ): Promise<FormResponsesListResponse> {
    const params = new URLSearchParams();
    if (filters.college_id) params.set('college_id', filters.college_id);
    if (filters.user_id) params.set('user_id', filters.user_id);
    if (filters.status) params.set('status', filters.status);
    if (filters.date_from) params.set('date_from', filters.date_from);
    if (filters.date_to) params.set('date_to', filters.date_to);
    if (filters.search) params.set('search', filters.search);
    const qs = params.toString();
    return requestJson<FormResponsesListResponse>(`/api/forms/${encodeURIComponent(formId)}/responses${qs ? `?${qs}` : ''}`);
  },

  // Stage 8: Comprehensive Role-Scoped Reporting & Analytics
  getAnalyticsReport(filters: AnalyticsReportFilterInput = {}): Promise<ComprehensiveAnalyticsReport> {
    const params = new URLSearchParams();
    if (filters.exam_id) params.set('exam_id', filters.exam_id);
    if (filters.college_id) params.set('college_id', filters.college_id);
    if (filters.tehsil) params.set('tehsil', filters.tehsil);
    if (filters.class_id) params.set('class_id', filters.class_id);
    if (filters.subject_id) params.set('subject_id', filters.subject_id);
    if (filters.teacher_id) params.set('teacher_id', filters.teacher_id);
    if (filters.status) params.set('status', filters.status);
    if (filters.date_from) params.set('date_from', filters.date_from);
    if (filters.date_to) params.set('date_to', filters.date_to);
    const qs = params.toString();
    return requestJson<ComprehensiveAnalyticsReport>(`/api/reports/overview${qs ? `?${qs}` : ''}`);
  },

  logReportExport(payload: {
    format: 'PDF' | 'XLSX' | 'CSV';
    report_title: string;
    exam_id?: string;
  }): Promise<{ logged: boolean; format: string; report_title: string }> {
    return requestJson('/api/reports/audit-export', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getStudentProgressComparison(filters: {
    college_id?: string;
    class_id?: string;
    search?: string;
  } = {}): Promise<StudentProgressComparisonResponse> {
    const params = new URLSearchParams();
    if (filters.college_id) params.set('college_id', filters.college_id);
    if (filters.class_id) params.set('class_id', filters.class_id);
    if (filters.search) params.set('search', filters.search);
    const qs = params.toString();
    return requestJson<StudentProgressComparisonResponse>(
      `/api/reports/student-progress${qs ? `?${qs}` : ''}`
    );
  },

  getPublicResultsMeta(): Promise<PublicResultMetaResponse> {
    return requestJson<PublicResultMetaResponse>('/api/public/results/meta');
  },

  getPublicCollegeBranding(collegeId: string): Promise<CollegeBrandingAssets> {
    return requestJson<CollegeBrandingAssets>(
      `/api/public/results/branding?college_id=${encodeURIComponent(collegeId)}`
    );
  },

  lookupPublicStudentResult(params: {
    exam_id: string;
    college_id: string;
    roll_no: string;
    access_code: string;
    registration_no?: string;
    year_level?: '1' | '2' | '';
    class_id?: string;
    student_id?: string;
  }): Promise<
    | PublicStudentResultLookupResponse
    | import('../types/domain').PublicResultMultipleMatchesResponse
  > {
    const q = new URLSearchParams();
    q.set('exam_id', params.exam_id);
    q.set('college_id', params.college_id);
    q.set('access_code', params.access_code.trim());
    if (params.roll_no) q.set('roll_no', params.roll_no);
    if (params.registration_no) q.set('registration_no', params.registration_no);
    if (params.year_level) q.set('year_level', params.year_level);
    if (params.class_id) q.set('class_id', params.class_id);
    if (params.student_id) q.set('student_id', params.student_id);
    return requestJson(`/api/public/results/lookup?${q.toString()}`);
  },

  promoteCollegeStudents(payload: {
    mode: 'PROMOTE' | 'ARCHIVE';
    source_class_id: string;
    target_class_id?: string;
    admission_year?: string;
    excluded_student_ids?: string[];
  }): Promise<StudentPromoteResult> {
    return requestJson<StudentPromoteResult>('/api/controller/students/promote', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  bulkImportCollegeTeachers(payload: {
    rows: TeacherBulkImportRowInput[];
    default_password: string;
    academic_session: string;
  }): Promise<TeacherBulkImportResult> {
    return requestJson<TeacherBulkImportResult>('/api/controller/teachers/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAcademicScheme(): Promise<AcademicSchemeState> {
    return requestJson<AcademicSchemeState>('/api/academics/scheme');
  },

  saveAcademicScheme(groups: Record<string, AcademicSchemeGroup>): Promise<AcademicSchemeState> {
    return requestJson<AcademicSchemeState>('/api/academics/scheme', {
      method: 'PUT',
      body: JSON.stringify({ groups }),
    });
  },

  setAcademicSchemeLock(isLocked: boolean): Promise<AcademicSchemeState> {
    return requestJson<AcademicSchemeState>('/api/academics/scheme/lock', {
      method: 'POST',
      body: JSON.stringify({ is_locked: isLocked }),
    });
  },

  getRosterExclusions(): Promise<
    Record<string, { hidden_student_ids: string[]; updated_at: string; updated_by?: string | null }>
  > {
    return requestJson('/api/controller/roster/exclusions');
  },

  setRosterExclusions(
    assignmentId: string,
    hiddenStudentIds: string[]
  ): Promise<{ assignment_id: string; hidden_student_ids: string[]; updated_at: string }> {
    return requestJson('/api/controller/roster/exclusions', {
      method: 'PUT',
      body: JSON.stringify({ assignment_id: assignmentId, hidden_student_ids: hiddenStudentIds }),
    });
  },

  setTeacherHiddenStudents(
    assignmentId: string,
    hiddenStudentIds: string[]
  ): Promise<{ assignment_id: string; hidden_student_ids: string[]; updated_at: string }> {
    return requestJson('/api/teacher/sheet/hidden-students', {
      method: 'POST',
      body: JSON.stringify({ assignment_id: assignmentId, hidden_student_ids: hiddenStudentIds }),
    });
  },

  getDatesheetConfig(collegeId?: string): Promise<import('../utils/examDatesheet').ExamDatesheetConfig> {
    const qs = collegeId ? `?college_id=${encodeURIComponent(collegeId)}` : '';
    return requestJson(`/api/controller/datesheet${qs}`);
  },

  saveDatesheetConfig(payload: {
    college_id?: string;
    shifts?: import('../utils/examDatesheet').ExamShiftRecord[];
    halls?: import('../utils/examDatesheet').ExamHallRecord[];
    entries?: import('../utils/examDatesheet').ExamDatesheetEntry[];
  }): Promise<import('../utils/examDatesheet').ExamDatesheetConfig> {
    return requestJson('/api/controller/datesheet', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  /**
   * Silently warms read-mostly catalogs in the background immediately after login/restore
   * so switching between tabs, forms, and data-entry screens feels instantaneous.
   */
  warmRoleCache(user: AuthUser): void {
    if (!memoryToken) return;
    const warm = (fn: () => Promise<unknown>) => {
      void fn().catch(() => {
        // Non-blocking background prefetch
      });
    };
    window.setTimeout(() => {
      warm(() => apiClient.listExaminations());
      warm(() => apiClient.listClasses());
      warm(() => apiClient.listSubjects());
      if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') {
        warm(() => apiClient.listColleges());
      } else if (user.role === 'COLLEGE_CONTROLLER') {
        warm(() => apiClient.listCollegeTeachers(user.college_id || undefined));
        warm(() => apiClient.listTeacherAssignments(user.college_id || undefined));
      } else if (user.role === 'TEACHER') {
        warm(() => apiClient.getTeacherPortalDashboard());
      }
    }, 150);
  },
};
