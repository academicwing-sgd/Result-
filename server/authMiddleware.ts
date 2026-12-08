import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import type { UserRole } from '../src/types/domain.ts';
import {
  checkExamPermissionLocal,
  checkSubjectAssignmentLocal,
  checkTeacherOwnershipLocal,
  validateSessionTokenLocal,
} from './sqliteMirror.ts';

export interface AuthenticatedContext {
  session_id: string;
  user: {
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
  };
}

export type AuthedRequest = Request & { auth?: AuthenticatedContext };

export function hashIpAddress(req: Request): string {
  const raw = req.headers['x-forwarded-for']?.toString() || req.ip || 'local';
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

/**
 * Reusable authentication middleware.
 * Validates user identity, active session, session expiration, active status,
 * and mandatory password change gate.
 */
export function authenticateRequest(options: { allowPasswordChangePending?: boolean } = {}) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ ok: false, error: 'UNAUTHORIZED: Missing session token.' });
        return;
      }

      if (process.env.GAS_WEB_APP_URL && process.env.GAS_SHARED_SECRET) {
        // When GAS is active, token validation happens inside GAS Security.requireSession;
        // attach raw token via req.auth placeholder after /api/auth/me check when needed.
        // Local middleware still validates via GAS me endpoint for route-level guards.
        const timestamp = String(Date.now());
        const nonce = crypto.randomUUID();
        const ipHash = hashIpAddress(req);
        const canonical = [timestamp, nonce, 'auth.me', '{}', token].join('.');
        const signature = crypto.createHmac('sha256', process.env.GAS_SHARED_SECRET).update(canonical).digest('hex');
        const gasRes = await fetch(process.env.GAS_WEB_APP_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'auth.me',
            payload: {},
            token,
            _gateway: { timestamp, nonce, ipHash, signature },
          }),
        });
        const parsed = (await gasRes.json()) as {
          ok: boolean;
          data?: { user: AuthenticatedContext['user'] };
          error?: string;
        };
        if (!parsed.ok || !parsed.data?.user) {
          res.status(401).json({ ok: false, error: parsed.error || 'UNAUTHORIZED: Invalid session.' });
          return;
        }
        const user = parsed.data.user;
        if (!options.allowPasswordChangePending && user.must_change_password) {
          res.status(403).json({
            ok: false,
            code: 'PASSWORD_CHANGE_REQUIRED',
            error: 'PASSWORD_CHANGE_REQUIRED: You must change your temporary password before continuing.',
          });
          return;
        }
        req.auth = { session_id: 'GAS', user };
        next();
        return;
      }

      const auth = validateSessionTokenLocal(token, options);
      req.auth = auth;
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'UNAUTHORIZED: Session validation failed.';
      const status = msg.startsWith('PASSWORD_CHANGE_REQUIRED:')
        ? 403
        : msg.startsWith('FORBIDDEN:')
          ? 403
          : 401;
      res.status(status).json({
        ok: false,
        code: msg.startsWith('PASSWORD_CHANGE_REQUIRED:') ? 'PASSWORD_CHANGE_REQUIRED' : undefined,
        error: msg,
      });
    }
  };
}

/**
 * Role-based authorization middleware.
 */
export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.auth?.user;
    if (!user) {
      res.status(401).json({ ok: false, error: 'UNAUTHORIZED: Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(user.role)) {
      res.status(403).json({ ok: false, error: 'FORBIDDEN: Insufficient role permissions.' });
      return;
    }
    next();
  };
}

/**
 * College ownership guard: blocks COLLEGE_CONTROLLER and TEACHER from accessing any other college_id.
 */
export function requireCollegeOwnership(getRequestedCollegeId: (req: AuthedRequest) => string | null | undefined) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.auth?.user;
    if (!user) {
      res.status(401).json({ ok: false, error: 'UNAUTHORIZED: Authentication required.' });
      return;
    }
    if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') {
      next();
      return;
    }
    if (!user.college_id) {
      res.status(403).json({ ok: false, error: 'FORBIDDEN: Account has no assigned college.' });
      return;
    }
    const requested = getRequestedCollegeId(req);
    if (requested && String(requested) !== String(user.college_id)) {
      res.status(403).json({ ok: false, error: 'FORBIDDEN: Cross-college access is prohibited.' });
      return;
    }
    next();
  };
}

/**
 * Teacher ownership guard: blocks a TEACHER from reading/modifying another teacher's records via URL/param tampering,
 * and blocks a COLLEGE_CONTROLLER from accessing teachers outside their college.
 */
export function requireTeacherOwnership(getRequestedTeacherId: (req: AuthedRequest) => string | null | undefined) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.auth?.user;
    if (!user) {
      res.status(401).json({ ok: false, error: 'UNAUTHORIZED: Authentication required.' });
      return;
    }
    try {
      const requestedTeacherId = getRequestedTeacherId(req);
      checkTeacherOwnershipLocal(user, requestedTeacherId || null);
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'FORBIDDEN: Teacher ownership check failed.';
      res.status(403).json({ ok: false, error: msg });
    }
  };
}

/**
 * Subject & class assignment guard for teacher mark-entry and assignment-scoped endpoints.
 */
export function requireSubjectAssignment(
  getScope: (req: AuthedRequest) => { collegeId?: string; classId?: string; subjectId?: string }
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.auth?.user;
    if (!user) {
      res.status(401).json({ ok: false, error: 'UNAUTHORIZED: Authentication required.' });
      return;
    }
    try {
      const { collegeId, classId, subjectId } = getScope(req);
      checkSubjectAssignmentLocal(user, collegeId || '', classId || '', subjectId || '');
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'FORBIDDEN: Subject assignment check failed.';
      res.status(403).json({ ok: false, error: msg });
    }
  };
}

/**
 * Examination status and permission guard.
 */
export function requireExamPermission(
  getExamId: (req: AuthedRequest) => string | null | undefined,
  mode: 'READ' | 'WRITE'
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.auth?.user;
    if (!user) {
      res.status(401).json({ ok: false, error: 'UNAUTHORIZED: Authentication required.' });
      return;
    }
    try {
      const examId = getExamId(req);
      if (!examId) {
        res.status(400).json({ ok: false, error: 'VALIDATION: Examination ID is required.' });
        return;
      }
      checkExamPermissionLocal(user, examId, mode);
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'FORBIDDEN: Examination permission check failed.';
      const status = msg.startsWith('NOT_FOUND:') ? 404 : 403;
      res.status(status).json({ ok: false, error: msg });
    }
  };
}
