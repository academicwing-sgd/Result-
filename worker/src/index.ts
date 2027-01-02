import { forwardToGas, probeGasVersion, type WorkerEnv } from './gasProxy';

const STATIC_ROUTE_ACTION_MAP: Record<string, string> = {
  'GET /api/auth/bootstrap-status': 'auth.bootstrapStatus',
  'POST /api/auth/claim-admin': 'auth.claimAdmin',
  'POST /api/auth/login': 'auth.login',
  'POST /api/auth/logout': 'auth.logout',
  'GET /api/auth/me': 'auth.me',
  'POST /api/auth/change-password': 'auth.changePassword',
  'GET /api/dashboard/summary': 'dashboard.summary',
  'GET /api/colleges': 'colleges.list',
  'POST /api/colleges': 'colleges.create',
  'GET /api/classes': 'classes.list',
  'POST /api/classes': 'classes.create',
  'GET /api/subjects': 'subjects.list',
  'POST /api/subjects': 'subjects.create',
  'GET /api/examinations': 'examinations.list',
  'POST /api/examinations': 'examinations.create',
  'GET /api/district/analytics': 'district.analytics',
  'GET /api/workflow/audit-trail': 'workflow.auditTrail',
  'GET /api/settings': 'settings.list',
  'PUT /api/settings': 'settings.update',
  'GET /api/academics/scheme': 'academics.scheme.get',
  'PUT /api/academics/scheme': 'academics.scheme.save',
  'POST /api/academics/scheme/lock': 'academics.scheme.setLock',
  'GET /api/controller/roster/exclusions': 'controller.roster.getExclusions',
  'PUT /api/controller/roster/exclusions': 'controller.roster.setExclusions',
  'GET /api/controller/datesheet': 'controller.datesheet.get',
  'PUT /api/controller/datesheet': 'controller.datesheet.save',
  'POST /api/teacher/sheet/hidden-students': 'teacher.portal.setHiddenStudents',
  'GET /api/backups': 'backups.list',
  'POST /api/backups/run': 'backups.run',
  'POST /api/backups/run-daily': 'backups.runDaily',
  'GET /api/governance/security-status': 'governance.securityStatus',
  'GET /api/notifications': 'notifications.list',
  'POST /api/notifications/read-all': 'notifications.markAllRead',
  'POST /api/notifications/check-deadlines': 'notifications.checkDeadlines',
  'POST /api/notifications/send-reminder': 'notifications.sendReminder',
  'GET /api/audit-logs': 'audit.list',
  'GET /api/users': 'users.list',
  'POST /api/users': 'users.create',
  'GET /api/sessions/active': 'sessions.active',
  'GET /api/system/gas-status': 'system.gasStatus',
  'POST /api/system/bootstrap-sheets': 'system.bootstrapSheets',
  'GET /api/controller/profile': 'controller.profile',
  'GET /api/controller/branding': 'controller.branding.get',
  'PUT /api/controller/branding': 'controller.branding.save',
  'GET /api/controller/result-access-code': 'controller.resultAccessCode.get',
  'PUT /api/controller/result-access-code': 'controller.resultAccessCode.save',
  'GET /api/public/results/branding': 'public.results.branding',
  'GET /api/controller/teachers': 'controller.teachers.list',
  'GET /api/controller/assignments': 'controller.assignments.list',
  'POST /api/controller/assignments': 'controller.assignments.create',
  'GET /api/controller/students': 'controller.students.list',
  'POST /api/controller/students': 'controller.students.create',
  'POST /api/controller/students/import': 'controller.students.import',
  'POST /api/controller/students/delete-bulk': 'controller.students.deleteBulk',
  'GET /api/controller/imports': 'controller.imports.list',
  'GET /api/controller/monitoring': 'controller.monitoring.list',
  'GET /api/controller/consolidation': 'controller.consolidation.get',
  'POST /api/controller/consolidation/submit': 'controller.consolidation.submit',
  'GET /api/teacher/dashboard': 'teacher.portal.dashboard',
  'GET /api/teacher/sheet': 'teacher.portal.sheet',
  'POST /api/teacher/sheet/draft': 'teacher.portal.saveDraft',
  'POST /api/teacher/sheet/submit': 'teacher.portal.submit',
  'GET /api/forms/catalogs': 'forms.catalogs',
  'GET /api/forms': 'forms.list',
  'POST /api/forms': 'forms.save',
  'GET /api/reports/overview': 'reports.generate',
  'GET /api/reports/student-progress': 'reports.studentProgress',
  'POST /api/reports/audit-export': 'reports.logExport',
  'GET /api/public/results/meta': 'public.results.meta',
  'GET /api/public/results/lookup': 'public.results.lookup',
  'POST /api/controller/students/promote': 'controller.students.promote',
  'POST /api/controller/teachers/import': 'controller.teachers.import',
  'GET /api/controller/moderation/grace': 'controller.moderation.list',
  'POST /api/controller/moderation/grace/apply': 'controller.moderation.apply',
  'POST /api/controller/moderation/grace/revert': 'controller.moderation.revert',
  'GET /api/controller/whatsapp-number': 'controller.whatsapp.get',
  'PUT /api/controller/whatsapp-number': 'controller.whatsapp.save',
  'GET /api/controller/dispatch': 'controller.dispatch.get',
  'POST /api/controller/dispatch/phones': 'controller.dispatch.savePhones',
  'POST /api/controller/dispatch/status': 'controller.dispatch.updateStatus',
};

function isOriginAllowed(normalizedOrigin: string, allowedList: string[], requestOrigin: string): boolean {
  if (!normalizedOrigin) return false;
  if (normalizedOrigin === requestOrigin) return true;
  return allowedList.some((pattern) => {
    if (pattern === '*') return true;
    if (pattern.includes('*')) {
      const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+');
      return new RegExp(`^${escaped}$`).test(normalizedOrigin);
    }
    return pattern === normalizedOrigin;
  });
}

function corsHeaders(
  origin: string | null,
  allowedOriginConfig: string,
  requestOrigin: string
): Record<string, string> {
  const allowedList = String(allowedOriginConfig || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const normalizedOrigin = origin ? origin.replace(/\/+$/, '') : '';
  const baseHeaders: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };
  if (isOriginAllowed(normalizedOrigin, allowedList, requestOrigin)) {
    baseHeaders['Access-Control-Allow-Origin'] = normalizedOrigin;
    baseHeaders['Vary'] = 'Origin';
  }
  return baseHeaders;
}

interface WorkerExecutionContext {
  waitUntil?: (promise: Promise<unknown>) => void;
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WorkerExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && env.ASSETS) {
      const assetResponse = await env.ASSETS.fetch(request);
      if (url.pathname.startsWith('/assets/')) {
        const contentType = assetResponse.headers.get('content-type') || '';
        if (contentType.includes('text/html')) {
          return new Response('Asset version no longer exists. Please refresh the page.', {
            status: 404,
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          });
        }
        if (assetResponse.ok) {
          const immutableHeaders = new Headers(assetResponse.headers);
          immutableHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');
          return new Response(assetResponse.body, {
            status: assetResponse.status,
            headers: immutableHeaders,
          });
        }
      }
      return assetResponse;
    }

    const origin = request.headers.get('Origin');
    const headers = corsHeaders(origin, env.ALLOWED_ORIGIN || '', url.origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === '/api/health') {
      const gasConfigured = Boolean(env.GAS_WEB_APP_URL && env.GAS_SHARED_SECRET);
      const shouldProbe = url.searchParams.get('probe') === '1';
      if (shouldProbe && env.GAS_WEB_APP_URL) {
        const probe = await probeGasVersion(env.GAS_WEB_APP_URL);
        return Response.json(
          {
            ok: true,
            gateway: 'cloudflare',
            gasConfigured,
            ...probe,
          },
          { headers: { ...headers, 'Cache-Control': 'no-store' } }
        );
      }
      return Response.json(
        {
          ok: true,
          gateway: 'cloudflare',
          gasConfigured,
        },
        { headers: { ...headers, 'Cache-Control': 'no-store' } }
      );
    }

    const bodyPayload: Record<string, unknown> =
      request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH'
        ? ((await request.json().catch(() => ({}))) as Record<string, unknown>)
        : {};

    if (request.method === 'GET') {
      url.searchParams.forEach((v: string, k: string) => {
        bodyPayload[k] = v;
      });
    }

    let action = STATIC_ROUTE_ACTION_MAP[`${request.method} ${url.pathname}`];
    if (!action) {
      const resetMatch = url.pathname.match(/^\/api\/users\/([^/]+)\/reset-password$/);
      const userStatusMatch = url.pathname.match(/^\/api\/users\/([^/]+)\/status$/);
      const userUnlockMatch = url.pathname.match(/^\/api\/users\/([^/]+)\/unlock$/);
      const collegeUpdateMatch = url.pathname.match(/^\/api\/colleges\/([^/]+)$/);
      const collegeStatusMatch = url.pathname.match(/^\/api\/colleges\/([^/]+)\/status$/);
      const classUpdateMatch = url.pathname.match(/^\/api\/classes\/([^/]+)$/);
      const classStatusMatch = url.pathname.match(/^\/api\/classes\/([^/]+)\/status$/);
      const subjectUpdateMatch = url.pathname.match(/^\/api\/subjects\/([^/]+)$/);
      const subjectStatusMatch = url.pathname.match(/^\/api\/subjects\/([^/]+)\/status$/);
      const examUpdateMatch = url.pathname.match(/^\/api\/examinations\/([^/]+)$/);
      const examStatusMatch = url.pathname.match(/^\/api\/examinations\/([^/]+)\/status$/);
      const distSubDetailMatch = url.pathname.match(/^\/api\/district\/submissions\/([^/]+)$/);
      const reviewSubMatch = url.pathname.match(/^\/api\/district\/submissions\/([^/]+)\/review$/);
      const revokeSessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/revoke$/);
      const ctrlTeacherUpdateMatch = url.pathname.match(/^\/api\/controller\/teachers\/([^/]+)$/);
      const ctrlTeacherActivityMatch = url.pathname.match(/^\/api\/controller\/teachers\/([^/]+)\/activity$/);
      const ctrlAssignStatusMatch = url.pathname.match(/^\/api\/controller\/assignments\/([^/]+)\/status$/);
      const ctrlAssignDeleteMatch = url.pathname.match(/^\/api\/controller\/assignments\/([^/]+)$/);
      const ctrlStudentUpdateMatch = url.pathname.match(/^\/api\/controller\/students\/([^/]+)$/);
      const ctrlStudentStatusMatch = url.pathname.match(/^\/api\/controller\/students\/([^/]+)\/status$/);
      const ctrlSubEntriesMatch = url.pathname.match(/^\/api\/controller\/submissions\/([^/]+)\/entries$/);
      const ctrlSubReviewMatch = url.pathname.match(/^\/api\/controller\/submissions\/([^/]+)\/review$/);
      const formFileMatch = url.pathname.match(/^\/api\/forms\/files\/([^/]+)$/);
      const formGetOrUpdateMatch = url.pathname.match(/^\/api\/forms\/([^/]+)$/);
      const formStatusMatch = url.pathname.match(/^\/api\/forms\/([^/]+)\/status$/);
      const formUploadMatch = url.pathname.match(/^\/api\/forms\/([^/]+)\/upload$/);
      const formDraftMatch = url.pathname.match(/^\/api\/forms\/([^/]+)\/draft$/);
      const formSubmitMatch = url.pathname.match(/^\/api\/forms\/([^/]+)\/submit$/);
      const formResponsesMatch = url.pathname.match(/^\/api\/forms\/([^/]+)\/responses$/);
      const backupRestoreMatch = url.pathname.match(/^\/api\/backups\/([^/]+)\/restore$/);
      const notifReadMatch = url.pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);

      if (request.method === 'POST' && backupRestoreMatch) {
        action = 'backups.restore';
        bodyPayload.backup_id = backupRestoreMatch[1];
      } else if (request.method === 'POST' && notifReadMatch) {
        action = 'notifications.markRead';
        bodyPayload.notification_id = notifReadMatch[1];
      } else if (request.method === 'POST' && resetMatch) {
        action = 'users.resetPassword';
        bodyPayload.user_id = resetMatch[1];
      } else if (request.method === 'PATCH' && userStatusMatch) {
        action = 'users.setStatus';
        bodyPayload.user_id = userStatusMatch[1];
      } else if (request.method === 'POST' && userUnlockMatch) {
        action = 'users.unlock';
        bodyPayload.user_id = userUnlockMatch[1];
      } else if (request.method === 'PUT' && collegeUpdateMatch) {
        action = 'colleges.update';
        bodyPayload.college_id = collegeUpdateMatch[1];
      } else if (request.method === 'PATCH' && collegeStatusMatch) {
        action = 'colleges.setStatus';
        bodyPayload.college_id = collegeStatusMatch[1];
      } else if (request.method === 'PUT' && classUpdateMatch) {
        action = 'classes.update';
        bodyPayload.class_id = classUpdateMatch[1];
      } else if (request.method === 'PATCH' && classStatusMatch) {
        action = 'classes.setStatus';
        bodyPayload.class_id = classStatusMatch[1];
      } else if (request.method === 'PUT' && subjectUpdateMatch) {
        action = 'subjects.update';
        bodyPayload.subject_id = subjectUpdateMatch[1];
      } else if (request.method === 'PATCH' && subjectStatusMatch) {
        action = 'subjects.setStatus';
        bodyPayload.subject_id = subjectStatusMatch[1];
      } else if (request.method === 'PUT' && examUpdateMatch) {
        action = 'examinations.update';
        bodyPayload.exam_id = examUpdateMatch[1];
      } else if (request.method === 'PATCH' && examStatusMatch) {
        action = 'examinations.setStatus';
        bodyPayload.exam_id = examStatusMatch[1];
      } else if (request.method === 'GET' && distSubDetailMatch) {
        action = 'district.submissionDetail';
        bodyPayload.submission_id = distSubDetailMatch[1];
      } else if (request.method === 'POST' && reviewSubMatch) {
        action = 'district.reviewSubmission';
        bodyPayload.submission_id = reviewSubMatch[1];
      } else if (request.method === 'POST' && revokeSessionMatch) {
        action = 'sessions.revoke';
        bodyPayload.session_id = revokeSessionMatch[1];
      } else if (request.method === 'PUT' && ctrlTeacherUpdateMatch) {
        action = 'controller.teachers.update';
        bodyPayload.teacher_id = ctrlTeacherUpdateMatch[1];
      } else if (request.method === 'DELETE' && ctrlTeacherUpdateMatch) {
        action = 'controller.teachers.delete';
        bodyPayload.teacher_id = ctrlTeacherUpdateMatch[1];
      } else if (request.method === 'GET' && ctrlTeacherActivityMatch) {
        action = 'controller.teachers.activity';
        bodyPayload.teacher_id = ctrlTeacherActivityMatch[1];
      } else if (request.method === 'PATCH' && ctrlAssignStatusMatch) {
        action = 'controller.assignments.setStatus';
        bodyPayload.assignment_id = ctrlAssignStatusMatch[1];
      } else if (request.method === 'DELETE' && ctrlAssignDeleteMatch) {
        action = 'controller.assignments.delete';
        bodyPayload.assignment_id = ctrlAssignDeleteMatch[1];
      } else if (request.method === 'PUT' && ctrlStudentUpdateMatch) {
        action = 'controller.students.update';
        bodyPayload.student_id = ctrlStudentUpdateMatch[1];
      } else if (request.method === 'DELETE' && ctrlStudentUpdateMatch) {
        action = 'controller.students.delete';
        bodyPayload.student_id = ctrlStudentUpdateMatch[1];
      } else if (request.method === 'PATCH' && ctrlStudentStatusMatch) {
        action = 'controller.students.setStatus';
        bodyPayload.student_id = ctrlStudentStatusMatch[1];
      } else if (request.method === 'GET' && ctrlSubEntriesMatch) {
        action = 'controller.monitoring.entries';
        bodyPayload.submission_id = ctrlSubEntriesMatch[1];
      } else if (request.method === 'POST' && ctrlSubReviewMatch) {
        action = 'controller.monitoring.review';
        bodyPayload.submission_id = ctrlSubReviewMatch[1];
      } else if (request.method === 'GET' && formFileMatch) {
        action = 'forms.getFile';
        bodyPayload.file_id = formFileMatch[1];
      } else if (request.method === 'PATCH' && formStatusMatch) {
        action = 'forms.setStatus';
        bodyPayload.form_id = formStatusMatch[1];
      } else if (request.method === 'POST' && formUploadMatch) {
        action = 'forms.uploadFile';
        bodyPayload.form_id = formUploadMatch[1];
      } else if (request.method === 'POST' && formDraftMatch) {
        action = 'forms.submit';
        bodyPayload.form_id = formDraftMatch[1];
        bodyPayload.mode = 'DRAFT';
      } else if (request.method === 'POST' && formSubmitMatch) {
        action = 'forms.submit';
        bodyPayload.form_id = formSubmitMatch[1];
        bodyPayload.mode = 'SUBMIT';
      } else if (request.method === 'GET' && formResponsesMatch) {
        action = 'forms.responses';
        bodyPayload.form_id = formResponsesMatch[1];
      } else if (request.method === 'GET' && formGetOrUpdateMatch) {
        action = 'forms.get';
        bodyPayload.form_id = formGetOrUpdateMatch[1];
      } else if (request.method === 'PUT' && formGetOrUpdateMatch) {
        action = 'forms.save';
        bodyPayload.form_id = formGetOrUpdateMatch[1];
      }
    }

    if (!action) {
      return Response.json({ ok: false, error: 'Route not found' }, { status: 404, headers });
    }

    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    const edgeCache = (caches as unknown as { default?: Cache }).default;
    const bypassEdgeCache = url.searchParams.get('fresh') === '1';

    let cacheKey: Request | null = null;
    let cacheTtlSeconds = 0;
    let cacheSwrSeconds = 0;

    if (edgeCache && !bypassEdgeCache) {
      if (action === 'auth.bootstrapStatus') {
        cacheKey = new Request(`${url.origin}/__edge-cache/bootstrap-status`, { method: 'GET' });
        cacheTtlSeconds = 120;
        cacheSwrSeconds = 600;
      } else if (action === 'public.results.meta') {
        cacheKey = new Request(`${url.origin}/__edge-cache/public-results-meta`, { method: 'GET' });
        cacheTtlSeconds = 180;
        cacheSwrSeconds = 600;
      } else if (action === 'public.results.branding') {
        const college = String(bodyPayload.college_id || '').trim();
        if (college) {
          const qp = new URLSearchParams({ college });
          cacheKey = new Request(`${url.origin}/__edge-cache/public-branding?${qp.toString()}`, {
            method: 'GET',
          });
          cacheTtlSeconds = 120;
          cacheSwrSeconds = 600;
        }
      }
    }

    const storeIfCacheable = async (
      resToCheck: Response,
      targetKey: Request,
      freshSec: number,
      swrSec: number
    ): Promise<{ text: string; stored: boolean }> => {
      const text = await resToCheck.text();
      let stored = false;
      try {
        const parsed = JSON.parse(text) as {
          ok?: boolean;
          data?: { needsAdminSetup?: boolean };
        };
        const canStore =
          resToCheck.ok &&
          parsed.ok === true &&
          (action !== 'auth.bootstrapStatus' ||
            (parsed.data && parsed.data.needsAdminSetup === false));
        if (canStore) {
          const cacheHeaders = new Headers(resToCheck.headers);
          Object.entries(headers).forEach(([k, v]) => cacheHeaders.set(k, v));
          cacheHeaders.set('Cache-Control', `public, max-age=${freshSec + swrSec}`);
          cacheHeaders.set('X-Edge-Cached-At', String(Date.now()));
          await edgeCache!.put(
            targetKey,
            new Response(text, { status: 200, headers: cacheHeaders })
          );
          stored = true;
        }
      } catch {
        // Ignore parse error; pass raw text through without caching
      }
      return { text, stored };
    };

    if (cacheKey && edgeCache) {
      const cachedRes = await edgeCache.match(cacheKey);
      if (cachedRes) {
        const cachedAt = Number(cachedRes.headers.get('X-Edge-Cached-At') || '0');
        const ageSec = cachedAt > 0 ? (Date.now() - cachedAt) / 1000 : 0;
        const isStale = ageSec > cacheTtlSeconds;

        if (isStale && ctx && typeof ctx.waitUntil === 'function') {
          const keyForBg = cacheKey;
          ctx.waitUntil(
            forwardToGas(env, action, bodyPayload, token, clientIp)
              .then((bgRes) => storeIfCacheable(bgRes, keyForBg, cacheTtlSeconds, cacheSwrSeconds))
              .catch(() => {
                // Keep serving existing cached response if background refresh fails
              })
          );
        }

        const hitHeaders = new Headers(cachedRes.headers);
        Object.entries(headers).forEach(([k, v]) => hitHeaders.set(k, v));
        hitHeaders.delete('X-Edge-Cached-At');
        hitHeaders.set('X-Edge-Cache', isStale ? 'STALE' : 'HIT');
        if (action.startsWith('public.results.')) {
          hitHeaders.set('Cache-Control', 'no-store');
        }
        return new Response(cachedRes.body, { status: cachedRes.status, headers: hitHeaders });
      }
    }

    const proxied = await forwardToGas(env, action, bodyPayload, token, clientIp);
    const mergedHeaders = new Headers(proxied.headers);
    Object.entries(headers).forEach(([k, v]) => mergedHeaders.set(k, v));
    if (url.pathname.startsWith('/api/public/results/')) {
      mergedHeaders.set('Cache-Control', 'no-store');
    }

    if (cacheKey && edgeCache && cacheTtlSeconds > 0 && proxied.ok) {
      const { text, stored } = await storeIfCacheable(
        proxied,
        cacheKey,
        cacheTtlSeconds,
        cacheSwrSeconds
      );
      if (stored) {
        mergedHeaders.set('X-Edge-Cache', 'MISS');
      }
      return new Response(text, { status: proxied.status, headers: mergedHeaders });
    }

    if (action === 'auth.claimAdmin' && edgeCache && proxied.ok) {
      const bootstrapCacheKey = new Request(`${url.origin}/__edge-cache/bootstrap-status`, {
        method: 'GET',
      });
      await edgeCache.delete(bootstrapCacheKey);
    }

    if (action === 'controller.branding.save' && edgeCache && proxied.ok) {
      const college = String(bodyPayload.college_id || '').trim();
      if (college) {
        const qp = new URLSearchParams({ college });
        await edgeCache.delete(
          new Request(`${url.origin}/__edge-cache/public-branding?${qp.toString()}`, {
            method: 'GET',
          })
        );
      }
    }

    if (action === 'controller.resultAccessCode.save' && edgeCache && proxied.ok) {
      await edgeCache.delete(
        new Request(`${url.origin}/__edge-cache/public-results-meta`, { method: 'GET' })
      );
    }

    if (action === 'forms.getFile' && proxied.ok) {
      const parsed = (await proxied.json()) as {
        ok: boolean;
        data?: { file_name: string; mime_type: string; data_base64: string };
      };
      if (parsed.ok && parsed.data) {
        const binStr = atob(parsed.data.data_base64 || '');
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        const safeName = String(parsed.data.file_name || 'attachment').replace(/["\r\n]/g, '_');
        mergedHeaders.set('Content-Type', parsed.data.mime_type || 'application/octet-stream');
        mergedHeaders.set('Content-Disposition', `attachment; filename="${safeName}"`);
        mergedHeaders.set('X-Content-Type-Options', 'nosniff');
        return new Response(bytes, { status: 200, headers: mergedHeaders });
      }
    }

    return new Response(proxied.body, { status: proxied.status, headers: mergedHeaders });
  },
};
