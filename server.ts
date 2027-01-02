import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import {
  authenticateRequest,
  type AuthedRequest,
  extractBearerToken,
  hashIpAddress,
  requireCollegeOwnership,
  requireRoles,
  requireTeacherOwnership,
} from './server/authMiddleware.ts';
import { handleLocalSqliteAction, initLocalDatabase, runBackgroundGovernanceTick } from './server/sqliteMirror.ts';
import { WORKSHEET_NAMES } from './src/types/domain.ts';

const gzipAsync = promisify(zlib.gzip);
const PORT = Number(process.env.PORT) || 3000;
const rateBucket = new Map<string, { count: number; resetAt: number }>();
let bootstrapStatusCache: { expiresAt: number; payload: Record<string, unknown> } | null = null;
let publicMetaCache: { expiresAt: number; data: unknown } | null = null;

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateBucket.get(key);
  if (!entry || now > entry.resetAt) {
    rateBucket.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

function isGasConfigured(): boolean {
  return Boolean(process.env.GAS_WEB_APP_URL && process.env.GAS_SHARED_SECRET);
}

async function callGasAction(
  action: string,
  payload: Record<string, unknown>,
  token: string | null,
  ipHash: string
): Promise<unknown> {
  const gasUrl = process.env.GAS_WEB_APP_URL!;
  const secret = process.env.GAS_SHARED_SECRET!;
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const canonical = [timestamp, nonce, action, JSON.stringify(payload || {}), token || ''].join('.');
  const signature = crypto.createHmac('sha256', secret).update(canonical).digest('hex');

  const response = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      action,
      payload: payload || {},
      token,
      _gateway: { timestamp, nonce, ipHash, signature },
    }),
  });

  const rawText = await response.text();
  let parsed: { ok: boolean; data?: unknown; error?: string };
  try {
    parsed = JSON.parse(rawText) as { ok: boolean; data?: unknown; error?: string };
  } catch {
    const lower = rawText.toLowerCase();
    let detail = 'Verify Web App access is set to "Anyone" and no syntax or duplicate-name errors exist in Apps Script.';
    if (lower.includes('accounts.google.com') || lower.includes('service login') || lower.includes('sign in')) {
      detail = 'Google returned a Sign-In page. In Apps Script Deploy → Manage deployments, set "Who has access" to "Anyone" and deploy a New version.';
    } else if (
      lower.includes('syntaxerror') ||
      lower.includes('referenceerror') ||
      lower.includes('already been declared') ||
      lower.includes('typeerror')
    ) {
      const m = rawText.match(/(SyntaxError|ReferenceError|TypeError)[^<\n]{0,140}/i);
      detail = m
        ? `Apps Script load error: ${m[0].trim()}`
        : 'Apps Script has a syntax or duplicate-declaration error in one of the .gs files.';
    } else if (lower.includes('exceeded maximum execution time') || lower.includes('too many times')) {
      detail = 'Google Apps Script hit a temporary quota or timeout limit. Please retry in a moment.';
    }
    throw new Error(
      `GAS_GATEWAY_ERROR: Google Apps Script returned HTTP ${response.status} non-JSON response. ${detail}`
    );
  }

  if (!response.ok || !parsed.ok) {
    throw new Error(parsed.error || `GAS_GATEWAY_ERROR: HTTP ${response.status}`);
  }
  return parsed.data;
}

async function dispatchAction(
  action: string,
  payload: Record<string, unknown>,
  token: string | null,
  ipHash: string
): Promise<unknown> {
  if (isGasConfigured()) {
    return callGasAction(action, payload, token, ipHash);
  }
  return handleLocalSqliteAction(action, payload, token, ipHash);
}

function mapErrorStatus(message: string): number {
  if (message.startsWith('UNAUTHORIZED:')) return 401;
  if (message.startsWith('PASSWORD_CHANGE_REQUIRED:')) return 403;
  if (message.startsWith('FORBIDDEN:')) return 403;
  if (message.startsWith('NOT_FOUND:')) return 404;
  if (message.startsWith('LOCKED:')) return 423;
  if (message.startsWith('RATE_LIMITED:')) return 429;
  if (message.startsWith('VALIDATION:')) return 400;
  if (message.startsWith('GAS_GATEWAY_ERROR:')) return 502;
  return 500;
}

export async function createApp(options: { attachFrontend?: boolean } = {}) {
  const attachFrontend = options.attachFrontend !== false;
  if (!isGasConfigured()) {
    initLocalDatabase();
  }

  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set(
    [process.env.ALLOWED_ORIGIN || '', process.env.APP_URL || '']
      .flatMap((v) => v.split(','))
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const reqOrigin = req.headers.origin ? String(req.headers.origin).replace(/\/+$/, '') : '';
    if (reqOrigin && allowedOrigins.has(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-None-Match');
      res.setHeader('Access-Control-Expose-Headers', 'ETag');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '12mb' }));

  // Payload optimization: Weak ETag (304 Not Modified), safe Cache-Control, and gzip compression for API JSON responses.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.json = (body: unknown) => {
      if (res.headersSent) return res;
      const serialized = JSON.stringify(body);
      if (typeof serialized !== 'string') {
        res.end();
        return res;
      }
      const buffer = Buffer.from(serialized, 'utf8');
      const isGet = req.method === 'GET';
      const isAuthSensitive =
        req.path.startsWith('/auth/') ||
        req.path.startsWith('/sessions/') ||
        req.path === '/health';

      res.setHeader('Content-Type', 'application/json; charset=utf-8');

      if (isGet && !isAuthSensitive && res.statusCode === 200) {
        const digest = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16);
        const etag = `W/"${buffer.length.toString(36)}-${digest}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'private, no-cache');
        const ifNoneMatch = req.headers['if-none-match'];
        if (ifNoneMatch && String(ifNoneMatch).split(',').map((s) => s.trim()).includes(etag)) {
          res.status(304).end();
          return res;
        }
      } else if (isAuthSensitive && isGet) {
        res.setHeader('Cache-Control', 'private, no-store');
      }

      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      if (buffer.length >= 1024 && /\bgzip\b/i.test(acceptEncoding) && !res.getHeader('Content-Encoding')) {
        void gzipAsync(buffer, { level: 4 })
          .then((compressed) => {
            if (res.headersSent) return;
            if (compressed.length < buffer.length) {
              res.setHeader('Content-Encoding', 'gzip');
              const existingVary = res.getHeader('Vary');
              res.setHeader(
                'Vary',
                existingVary ? `${String(existingVary)}, Accept-Encoding` : 'Accept-Encoding'
              );
              res.setHeader('Content-Length', String(compressed.length));
              res.send(compressed);
            } else {
              res.setHeader('Content-Length', String(buffer.length));
              res.send(buffer);
            }
          })
          .catch(() => {
            if (!res.headersSent) {
              res.setHeader('Content-Length', String(buffer.length));
              res.send(buffer);
            }
          });
        return res;
      }

      res.setHeader('Content-Length', String(buffer.length));
      res.send(buffer);
      return res;
    };
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      backendMode: isGasConfigured() ? 'GAS_GOOGLE_SHEETS' : 'LOCAL_SQLITE_MIRROR',
      worksheets: WORKSHEET_NAMES.length,
    });
  });

  // Public Student Result Lookup Portal (strictly returns approved/published marks only; rate-limited by IP)
  app.get('/api/public/results/meta', async (req: Request, res: Response) => {
    try {
      if (publicMetaCache && publicMetaCache.expiresAt > Date.now() && req.query.fresh !== '1') {
        res.json({ ok: true, data: publicMetaCache.data });
        return;
      }
      const data = await dispatchAction('public.results.meta', {}, null, hashIpAddress(req));
      publicMetaCache = { expiresAt: Date.now() + 90_000, data };
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load published examinations';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/public/results/lookup', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const ipHash = hashIpAddress(req);
    const collegeId = req.query.college_id ? String(req.query.college_id).trim() : '';
    if (!checkRateLimit(`public-result:${ipHash}`, 30, 5 * 60 * 1000)) {
      res.status(429).json({ ok: false, error: 'Too many result lookup requests. Please wait a few minutes.' });
      return;
    }
    const failBucketKey = `public-result-code-fail:${ipHash}:${collegeId || 'none'}`;
    const existingFail = rateBucket.get(failBucketKey);
    if (existingFail && Date.now() <= existingFail.resetAt && existingFail.count >= 10) {
      res.status(429).json({
        ok: false,
        error: 'Too many invalid access code attempts. Please wait 10 minutes and try again.',
      });
      return;
    }
    try {
      const data = await dispatchAction(
        'public.results.lookup',
        {
          exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
          college_id: collegeId,
          roll_no: req.query.roll_no ? String(req.query.roll_no) : '',
          registration_no: req.query.registration_no ? String(req.query.registration_no) : '',
          year_level: req.query.year_level ? String(req.query.year_level) : '',
          class_id: req.query.class_id ? String(req.query.class_id) : '',
          student_id: req.query.student_id ? String(req.query.student_id) : '',
          access_code: req.query.access_code ? String(req.query.access_code) : '',
        },
        null,
        ipHash
      );
      rateBucket.delete(failBucketKey);
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Result lookup failed';
      if (msg.includes('Invalid College Result Access Code')) {
        checkRateLimit(failBucketKey, 10, 10 * 60 * 1000);
      }
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/public/results/branding', async (req: Request, res: Response) => {
    const ipHash = hashIpAddress(req);
    if (!checkRateLimit(`public-branding:${ipHash}`, 90, 5 * 60 * 1000)) {
      res.status(429).json({ ok: false, error: 'Too many requests. Please wait a moment.' });
      return;
    }
    try {
      const data = await dispatchAction(
        'public.results.branding',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        null,
        ipHash
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load college branding';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/auth/bootstrap-status', async (req: Request, res: Response) => {
    try {
      if (bootstrapStatusCache && bootstrapStatusCache.expiresAt > Date.now()) {
        res.json({ ok: true, data: bootstrapStatusCache.payload });
        return;
      }
      const data = (await dispatchAction('auth.bootstrapStatus', {}, null, hashIpAddress(req))) as Record<string, unknown>;
      const responsePayload = {
        ...data,
        backendMode: isGasConfigured() ? 'GAS_GOOGLE_SHEETS' : 'LOCAL_SQLITE_MIRROR',
        gasConfigured: isGasConfigured(),
        spreadsheetConfigured: Boolean(process.env.SPREADSHEET_ID),
      };
      if (data.needsAdminSetup === false) {
        bootstrapStatusCache = {
          expiresAt: Date.now() + 30_000,
          payload: responsePayload,
        };
      } else {
        bootstrapStatusCache = null;
      }
      res.json({
        ok: true,
        data: responsePayload,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load bootstrap status';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/auth/claim-admin', async (req: Request, res: Response) => {
    try {
      const data = await dispatchAction(
        'auth.claimAdmin',
        { ...(req.body || {}), userAgent: req.headers['user-agent'] || '' },
        null,
        hashIpAddress(req)
      );
      bootstrapStatusCache = null;
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Admin setup failed';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const ipHash = hashIpAddress(req);
    if (!checkRateLimit(`login:${ipHash}`, 30, 5 * 60 * 1000)) {
      res.status(429).json({ ok: false, error: 'Too many login requests. Please wait a few minutes.' });
      return;
    }
    try {
      const data = await dispatchAction(
        'auth.login',
        { ...(req.body || {}), userAgent: req.headers['user-agent'] || '' },
        null,
        ipHash
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/auth/logout', authenticateRequest({ allowPasswordChangePending: true }), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('auth.logout', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Logout failed';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/auth/me', authenticateRequest({ allowPasswordChangePending: true }), async (req: AuthedRequest, res: Response) => {
    res.json({ ok: true, data: { user: req.auth!.user } });
  });

  app.post('/api/auth/change-password', authenticateRequest({ allowPasswordChangePending: true }), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('auth.changePassword', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Password change failed';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  // Protected Dashboard Summary
  app.get('/api/dashboard/summary', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('dashboard.summary', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Dashboard summary failed';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  // Protected Colleges Routes
  app.get('/api/colleges', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('colleges.list', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list colleges';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post(
    '/api/colleges',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('colleges.create', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.status(201).json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create college';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/colleges/:collegeId',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'colleges.update',
          { ...(req.body || {}), college_id: req.params.collegeId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update college';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.patch(
    '/api/colleges/:collegeId/status',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'colleges.setStatus',
          { ...(req.body || {}), college_id: req.params.collegeId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update college status';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Scoped College Private Summary (enforces college ownership middleware)
  app.get(
    '/api/colleges/:collegeId/private-summary',
    authenticateRequest(),
    requireCollegeOwnership((req) => req.params.collegeId),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'colleges.privateSummary',
          { college_id: req.params.collegeId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load college summary';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Protected User Management Routes (SYSTEM_ADMIN, DISTRICT_FOCAL_PERSON, COLLEGE_CONTROLLER)
  app.get(
    '/api/users',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('users.list', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to list users';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/users',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    requireCollegeOwnership((req) => (req.body?.college_id ? String(req.body.college_id) : null)),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('users.create', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.status(201).json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create user';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/users/:userId/reset-password',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'users.resetPassword',
          { ...(req.body || {}), user_id: req.params.userId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to reset password';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.patch(
    '/api/users/:userId/status',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'users.setStatus',
          { ...(req.body || {}), user_id: req.params.userId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update account status';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/users/:userId/unlock',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'users.unlock',
          { user_id: req.params.userId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to unlock user';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Scoped Teacher Records Route (enforces teacher ownership against URL tampering)
  app.get(
    '/api/teacher/records/:teacherId',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'),
    requireTeacherOwnership((req) => req.params.teacherId),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'teacher.records',
          { teacher_id: req.params.teacherId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load teacher records';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Active Sessions Management
  app.get('/api/sessions/active', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('sessions.active', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list active sessions';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/sessions/:sessionId/revoke', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'sessions.revoke',
        { session_id: req.params.sessionId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to revoke session';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  // System Admin Backend Status & Sheet Bootstrap
  app.get(
    '/api/system/gas-status',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (_req: AuthedRequest, res: Response) => {
      let gasReachable = false;
      let gasVersion: string | null = null;
      let gasMessage = 'GAS_WEB_APP_URL is not configured yet. Running on server-side 28-table SQLite store.';
      if (isGasConfigured()) {
        try {
          const probe = await fetch(process.env.GAS_WEB_APP_URL!, {
            method: 'GET',
            signal: AbortSignal.timeout(8000),
          });
          gasReachable = probe.ok;
          if (probe.ok) {
            try {
              const probeJson = (await probe.json()) as { version?: unknown };
              gasVersion = typeof probeJson.version === 'string' ? probeJson.version : null;
            } catch {
              gasVersion = null;
            }
          }
          gasMessage = probe.ok
            ? 'Connected to live Google Apps Script Web App.'
            : `GAS endpoint responded with HTTP ${probe.status}`;
        } catch {
          gasReachable = false;
          gasMessage = 'Configured GAS_WEB_APP_URL could not be reached within 8 seconds.';
        }
      }

      res.json({
        ok: true,
        data: {
          gasConfigured: isGasConfigured(),
          spreadsheetConfigured: Boolean(process.env.SPREADSHEET_ID),
          driveFolderConfigured: Boolean(process.env.DRIVE_ROOT_FOLDER_ID),
          backendMode: isGasConfigured() ? 'GAS_GOOGLE_SHEETS' : 'LOCAL_SQLITE_MIRROR',
          gasReachable,
          gasVersion,
          gasMessage,
          worksheets: WORKSHEET_NAMES,
        },
      });
    }
  );

  app.post(
    '/api/system/bootstrap-sheets',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        if (!isGasConfigured()) {
          res.status(400).json({
            ok: false,
            error:
              'VALIDATION: Configure GAS_WEB_APP_URL and GAS_SHARED_SECRET in server environment secrets before bootstrapping remote Google Sheets.',
          });
          return;
        }
        const data = await dispatchAction('system.bootstrapSheets', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to bootstrap Google Sheets';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Stage 3: System-Wide Classes & Subjects Master Data
  app.get('/api/classes', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('classes.list', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list classes';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post(
    '/api/classes',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('classes.create', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.status(201).json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create class';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/classes/:classId',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'classes.update',
          { ...(req.body || {}), class_id: req.params.classId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update class';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.patch(
    '/api/classes/:classId/status',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'classes.setStatus',
          { ...(req.body || {}), class_id: req.params.classId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update class status';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.get('/api/subjects', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('subjects.list', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list subjects';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post(
    '/api/subjects',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('subjects.create', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.status(201).json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create subject';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/subjects/:subjectId',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'subjects.update',
          { ...(req.body || {}), subject_id: req.params.subjectId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update subject';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.patch(
    '/api/subjects/:subjectId/status',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'subjects.setStatus',
          { ...(req.body || {}), subject_id: req.params.subjectId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update subject status';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Stage 3: Examinations Management
  app.get('/api/examinations', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('examinations.list', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list examinations';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post(
    '/api/examinations',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('examinations.create', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.status(201).json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create examination';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/examinations/:examId',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'examinations.update',
          { ...(req.body || {}), exam_id: req.params.examId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update examination';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.patch(
    '/api/examinations/:examId/status',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'examinations.setStatus',
          { ...(req.body || {}), exam_id: req.params.examId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update examination status';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Stage 3: District Focal Person Analytics & Submission Reviews
  app.get(
    '/api/district/analytics',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const examId = req.query.exam_id ? String(req.query.exam_id) : '';
        const data = await dispatchAction(
          'district.analytics',
          { exam_id: examId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load district analytics';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.get(
    '/api/district/submissions/:submissionId',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'district.submissionDetail',
          { submission_id: req.params.submissionId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load college submission detail';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/district/submissions/:submissionId/review',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'district.reviewSubmission',
          { ...(req.body || {}), submission_id: req.params.submissionId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to review college submission';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.get(
    '/api/workflow/audit-trail',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'workflow.auditTrail',
          {
            college_id: req.query.college_id ? String(req.query.college_id) : '',
            exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
            limit: req.query.limit ? Number(req.query.limit) : 100,
          },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load workflow audit trail';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Stage 3: System Administrator Settings, Policies, Backups & Audit Logs
  app.get(
    '/api/settings',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('settings.list', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load settings';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/settings',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('settings.update', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update settings';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Academic Scheme (Part-I / Part-II -> Class -> Subjects) & SysAdmin Lock
  app.get(
    '/api/academics/scheme',
    authenticateRequest(),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('academics.scheme.get', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load academic scheme';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/academics/scheme',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('academics.scheme.save', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save academic scheme';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/academics/scheme/lock',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('academics.scheme.setLock', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update academic scheme lock';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Per-Assignment Roster Exclusions (Hide / Restore Irrelevant Students)
  app.get(
    '/api/controller/roster/exclusions',
    authenticateRequest(),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('controller.roster.getExclusions', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load roster exclusions';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/controller/roster/exclusions',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('controller.roster.setExclusions', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update roster exclusions';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Exam Datesheet, Shifts, Timings & Hall Allocations
  app.get(
    '/api/controller/datesheet',
    authenticateRequest(),
    async (req: AuthedRequest, res: Response) => {
      try {
        const collegeId = typeof req.query.college_id === 'string' ? req.query.college_id : '';
        const data = await dispatchAction(
          'controller.datesheet.get',
          collegeId ? { college_id: collegeId } : {},
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load datesheet schedule';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.put(
    '/api/controller/datesheet',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'controller.datesheet.save',
          req.body || {},
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save datesheet schedule';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/teacher/sheet/hidden-students',
    authenticateRequest(),
    requireRoles('TEACHER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('teacher.portal.setHiddenStudents', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update hidden students';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.get(
    '/api/backups',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('backups.list', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load backup logs';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/backups/run',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('backups.run', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.status(201).json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to execute backup';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/backups/run-daily',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('backups.runDaily', req.body || {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to run daily backup cycle';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/backups/:backupId/restore',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'backups.restore',
          { ...(req.body || {}), backup_id: req.params.backupId },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to restore backup';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.get(
    '/api/governance/security-status',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('governance.securityStatus', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load security status';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Stage 9: Centralized In-App Notifications
  app.get('/api/notifications', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'notifications.list',
        {
          category: req.query.category ? String(req.query.category) : '',
          unread_only: req.query.unread_only === 'true',
          limit: req.query.limit ? Number(req.query.limit) : 100,
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load notifications';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/notifications/read-all', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('notifications.markAllRead', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to mark notifications as read';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post(
    '/api/notifications/check-deadlines',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction('notifications.checkDeadlines', {}, extractBearerToken(req), hashIpAddress(req));
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to check approaching deadlines';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post(
    '/api/notifications/send-reminder',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'notifications.sendReminder',
          req.body ?? {},
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to send deadline reminder';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  app.post('/api/notifications/:notificationId/read', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'notifications.markRead',
        { notification_id: req.params.notificationId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to mark notification as read';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get(
    '/api/audit-logs',
    authenticateRequest(),
    requireRoles('SYSTEM_ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const data = await dispatchAction(
          'audit.list',
          {
            action: req.query.action ? String(req.query.action) : '',
            actor_role: req.query.actor_role ? String(req.query.actor_role) : '',
            entity_type: req.query.entity_type ? String(req.query.entity_type) : '',
            date_from: req.query.date_from ? String(req.query.date_from) : '',
            date_to: req.query.date_to ? String(req.query.date_to) : '',
            search: req.query.search ? String(req.query.search) : '',
            limit: req.query.limit ? Number(req.query.limit) : 150,
          },
          extractBearerToken(req),
          hashIpAddress(req)
        );
        res.json({ ok: true, data });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load audit logs';
        res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
      }
    }
  );

  // Stage 4: College Controller Portal Routes (strictly scoped to College_ID)
  const controllerRoles = requireRoles('COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON');
  const controllerCollegeGuard = requireCollegeOwnership(
    (req) => (req.query.college_id ? String(req.query.college_id) : req.body?.college_id ? String(req.body.college_id) : null)
  );

  app.get('/api/controller/profile', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.profile',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load college profile';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/branding', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.branding.get',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load college branding';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.put('/api/controller/branding', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.branding.save',
        req.body || {},
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save college branding';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/result-access-code', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.resultAccessCode.get',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load result access code';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.put('/api/controller/result-access-code', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.resultAccessCode.save',
        req.body || {},
        extractBearerToken(req),
        hashIpAddress(req)
      );
      publicMetaCache = null;
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save result access code';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/whatsapp-number', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.whatsapp.get',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load college WhatsApp number';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.put('/api/controller/whatsapp-number', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.whatsapp.save',
        req.body || {},
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save college WhatsApp number';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/dispatch', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.dispatch.get',
        {
          college_id: req.query.college_id ? String(req.query.college_id) : '',
          exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load dispatch tracking';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/dispatch/phones', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.dispatch.savePhones',
        req.body || {},
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save student mobile numbers';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/dispatch/status', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.dispatch.updateStatus',
        req.body || {},
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update dispatch status';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/teachers', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.teachers.list',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list college teachers';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.put('/api/controller/teachers/:teacherId', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.teachers.update',
        { ...(req.body || {}), teacher_id: req.params.teacherId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update teacher profile';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.delete('/api/controller/teachers/:teacherId', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.teachers.delete',
        { teacher_id: req.params.teacherId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete faculty member';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/teachers/:teacherId/activity', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.teachers.activity',
        { teacher_id: req.params.teacherId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load teacher activity';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/assignments', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.assignments.list',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list subject assignments';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/assignments', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('controller.assignments.create', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create subject assignment';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.patch('/api/controller/assignments/:assignmentId/status', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.assignments.setStatus',
        { ...(req.body || {}), assignment_id: req.params.assignmentId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update assignment status';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.delete('/api/controller/assignments/:assignmentId', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.assignments.delete',
        { assignment_id: req.params.assignmentId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete assignment';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/students', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.students.list',
        {
          college_id: req.query.college_id ? String(req.query.college_id) : '',
          class_id: req.query.class_id ? String(req.query.class_id) : '',
          search: req.query.search ? String(req.query.search) : '',
          include_inactive: req.query.include_inactive === 'true',
          limit: req.query.limit ? Number(req.query.limit) : 0,
          offset: req.query.offset ? Number(req.query.offset) : 0,
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list college students';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/students', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('controller.students.create', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create student record';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.put('/api/controller/students/:studentId', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.students.update',
        { ...(req.body || {}), student_id: req.params.studentId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update student profile';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.patch('/api/controller/students/:studentId/status', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.students.setStatus',
        { ...(req.body || {}), student_id: req.params.studentId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update student status';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/students/import', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('controller.students.import', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import students';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/students/delete-bulk', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('controller.students.deleteBulk', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete students';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.delete('/api/controller/students/:studentId', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.students.delete',
        { student_id: req.params.studentId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete student';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/students/promote', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('controller.students.promote', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to promote students';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/teachers/import', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('controller.teachers.import', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import teachers';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/imports', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.imports.list',
        { college_id: req.query.college_id ? String(req.query.college_id) : '' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load import logs';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/monitoring', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.monitoring.list',
        {
          college_id: req.query.college_id ? String(req.query.college_id) : '',
          exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load result monitoring';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/submissions/:submissionId/entries', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.monitoring.entries',
        { submission_id: req.params.submissionId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load student marks sheet';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/submissions/:submissionId/review', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.monitoring.review',
        { ...(req.body || {}), submission_id: req.params.submissionId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to review teacher submission';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/moderation/grace', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.moderation.list',
        {
          exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
          college_id: req.query.college_id ? String(req.query.college_id) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load grace marks';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/moderation/grace/apply', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.moderation.apply',
        req.body || {},
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply grace marks';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/moderation/grace/revert', authenticateRequest(), controllerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.moderation.revert',
        req.body || {},
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to revert grace marks';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/controller/consolidation', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'controller.consolidation.get',
        {
          college_id: req.query.college_id ? String(req.query.college_id) : '',
          exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load college consolidation';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/controller/consolidation/submit', authenticateRequest(), controllerRoles, controllerCollegeGuard, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('controller.consolidation.submit', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit college consolidation';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  // Stage 5: Teacher Portal Routes (strictly scoped to own teacher_id, college_id, and active assignments)
  app.get('/api/teacher/dashboard', authenticateRequest(), requireRoles('TEACHER'), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('teacher.portal.dashboard', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load teacher portal dashboard';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/teacher/sheet', authenticateRequest(), requireRoles('TEACHER'), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'teacher.portal.sheet',
        {
          exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
          assignment_id: req.query.assignment_id ? String(req.query.assignment_id) : '',
          class_id: req.query.class_id ? String(req.query.class_id) : '',
          subject_id: req.query.subject_id ? String(req.query.subject_id) : '',
          submission_id: req.query.submission_id ? String(req.query.submission_id) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load subject mark sheet';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/teacher/sheet/draft', authenticateRequest(), requireRoles('TEACHER'), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('teacher.portal.saveDraft', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save marks draft';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/teacher/sheet/submit', authenticateRequest(), requireRoles('TEACHER'), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('teacher.portal.submit', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit subject results';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  // Stage 7: Dynamic Form Builder, Submission, File Upload & Response Analytics Routes
  const formManagerRoles = requireRoles('SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER');

  app.get('/api/forms/catalogs', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('forms.catalogs', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load form catalogs';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/forms/files/:fileId', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = (await dispatchAction(
        'forms.getFile',
        { file_id: req.params.fileId },
        extractBearerToken(req),
        hashIpAddress(req)
      )) as { file_id: string; file_name: string; mime_type: string; size_bytes: number; data_base64: string };
      const buf = Buffer.from(String(data.data_base64 || ''), 'base64');
      const safeName = String(data.file_name || 'attachment').replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', data.mime_type || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to download attachment';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/forms', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('forms.list', {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list forms';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/forms', authenticateRequest(), formManagerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('forms.save', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create form';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/forms/:formId', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'forms.get',
        { form_id: req.params.formId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load form';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.put('/api/forms/:formId', authenticateRequest(), formManagerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'forms.save',
        { ...(req.body || {}), form_id: req.params.formId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update form';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.patch('/api/forms/:formId/status', authenticateRequest(), formManagerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'forms.setStatus',
        { ...(req.body || {}), form_id: req.params.formId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update form status';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/forms/:formId/upload', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'forms.uploadFile',
        { ...(req.body || {}), form_id: req.params.formId },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upload attachment';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/forms/:formId/draft', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'forms.submit',
        { ...(req.body || {}), form_id: req.params.formId, mode: 'DRAFT' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save form draft';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/forms/:formId/submit', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'forms.submit',
        { ...(req.body || {}), form_id: req.params.formId, mode: 'SUBMIT' },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.status(201).json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit form response';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/forms/:formId/responses', authenticateRequest(), formManagerRoles, async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'forms.responses',
        {
          form_id: req.params.formId,
          college_id: req.query.college_id ? String(req.query.college_id) : '',
          user_id: req.query.user_id ? String(req.query.user_id) : '',
          status: req.query.status ? String(req.query.status) : '',
          date_from: req.query.date_from ? String(req.query.date_from) : '',
          date_to: req.query.date_to ? String(req.query.date_to) : '',
          search: req.query.search ? String(req.query.search) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load form responses';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  // Stage 8: Comprehensive Role-Scoped Reporting & Analytics
  app.get('/api/reports/overview', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'reports.generate',
        {
          exam_id: req.query.exam_id ? String(req.query.exam_id) : '',
          college_id: req.query.college_id ? String(req.query.college_id) : '',
          tehsil: req.query.tehsil ? String(req.query.tehsil) : '',
          class_id: req.query.class_id ? String(req.query.class_id) : '',
          subject_id: req.query.subject_id ? String(req.query.subject_id) : '',
          teacher_id: req.query.teacher_id ? String(req.query.teacher_id) : '',
          status: req.query.status ? String(req.query.status) : '',
          date_from: req.query.date_from ? String(req.query.date_from) : '',
          date_to: req.query.date_to ? String(req.query.date_to) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate analytics report';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.get('/api/reports/student-progress', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction(
        'reports.studentProgress',
        {
          college_id: req.query.college_id ? String(req.query.college_id) : '',
          class_id: req.query.class_id ? String(req.query.class_id) : '',
          search: req.query.search ? String(req.query.search) : '',
        },
        extractBearerToken(req),
        hashIpAddress(req)
      );
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load student progress comparison';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  app.post('/api/reports/audit-export', authenticateRequest(), async (req: AuthedRequest, res: Response) => {
    try {
      const data = await dispatchAction('reports.logExport', req.body || {}, extractBearerToken(req), hashIpAddress(req));
      res.json({ ok: true, data });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to audit report export';
      res.status(mapErrorStatus(msg)).json({ ok: false, error: msg });
    }
  });

  // Ensure any unmatched /api route or Express middleware error returns JSON, never HTML.
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      res.status(400).json({ ok: false, error: msg });
      return;
    }
    next(err);
  });

  if (attachFrontend) {
    if (process.env.NODE_ENV !== 'production') {
      const enableHmr = process.env.ENABLE_HMR === 'true';
      let viteServer: ViteDevServer | null = null;
      const viteReady = createViteServer({
        server: {
          middlewareMode: true,
          hmr: enableHmr,
          ws: enableHmr ? undefined : false,
        },
        appType: 'spa',
      }).then((server) => {
        viteServer = server;
        return server;
      });

      app.use(async (req: Request, res: Response, next: NextFunction) => {
        const vite = viteServer || (await viteReady);
        if (!enableHmr && req.path === '/@vite/client') {
          try {
            const transformed = await vite.transformRequest('/@vite/client');
            if (transformed?.code) {
              const patchedCode = transformed.code
                .replace(
                  'transport.connect(createHMRHandler(handleMessage));',
                  '/* HMR WebSocket disabled in preview */'
                )
                .replace(
                  'else throw new SendBeforeConnectError("send was called before connect");',
                  'else return;'
                )
                .replace(
                  'else throw new SendBeforeConnectError("invoke was called before connect");',
                  'else return;'
                )
                .replace(
                  'setupForwardConsoleHandler(transport, forwardConsole);',
                  '/* Console forwarding disabled in preview */'
                );
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache');
              res.send(patchedCode);
              return;
            }
          } catch {
            // Fall through to standard Vite middleware on transform edge case
          }
        }
        vite.middlewares(req, res, next);
      });
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

const isMainEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainEntry) {
  createApp().then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`HED Sargodha Exam System listening on port ${PORT}`);
      if (!isGasConfigured()) {
        try {
          runBackgroundGovernanceTick();
        } catch (err) {
          console.error('Initial governance tick failed:', err);
        }
        const interval = setInterval(() => {
          try {
            runBackgroundGovernanceTick();
          } catch (err) {
            console.error('Background governance tick failed:', err);
          }
        }, 60 * 60 * 1000);
        interval.unref();
      }
    });
  });
}
