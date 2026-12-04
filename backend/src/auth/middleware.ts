import type { RequestHandler } from 'express';
import { pool, type Row } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { verifyToken, type AuthUser, type Role } from './tokens.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * Reads "Authorization: Bearer <jwt>". Visitors (no token) pass through with req.user undefined.
 * For a signed-in user it also re-checks app_users.status by primary key, so suspending an
 * account takes effect on the next request rather than when the token expires.
 * (One PK lookup per request; Section 3's Redis session cache can take this over later.)
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next();
  let user: AuthUser;
  try {
    user = verifyToken(header.slice(7));
  } catch {
    throw new HttpError(401, 'Session expired, please sign in again', 'invalid_token');
  }
  const [rows] = await pool.execute<Row[]>('SELECT status FROM app_users WHERE id = ?', [user.id]);
  if (!rows.length || rows[0].status !== 'active') throw new HttpError(403, 'Account is suspended', 'suspended');
  req.user = user;
  next();
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) throw new HttpError(401, 'Please sign in', 'unauthenticated');
  next();
};

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) throw new HttpError(401, 'Please sign in', 'unauthenticated');
    if (!roles.includes(req.user.role)) throw new HttpError(403, 'Not allowed for your account type', 'forbidden');
    next();
  };

/**
 * The tenant of the signed-in merchant. Every merchant query takes its tenant from HERE and never
 * from the URL or the body, so a merchant can't ask for another tenant's rows by changing an id
 * (T03: isolation enforced in one place).
 */
export function tenantOf(user: AuthUser | undefined): number {
  if (!user || user.role !== 'merchant' || !user.tenantId) throw new HttpError(403, 'Merchant account required', 'forbidden');
  return user.tenantId;
}
