import jwt, { type SignOptions } from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';

export type Role = 'customer' | 'merchant' | 'admin';

/** What a signed-in request knows about its user. The tenant is resolved once, at login (T03 slide 6). */
export interface AuthUser {
  id: number;
  role: Role;
  tenantId: number | null; // merchants only
}

interface Claims { sub: string; role: Role; tid?: number }

export function signToken(user: AuthUser): string {
  const claims: Claims = { sub: String(user.id), role: user.role, ...(user.tenantId ? { tid: user.tenantId } : {}) };
  return jwt.sign(claims, config.jwt.secret, { expiresIn: config.jwt.expiresIn as SignOptions['expiresIn'] });
}

export function verifyToken(token: string): AuthUser {
  const c = jwt.verify(token, config.jwt.secret) as Claims;
  return { id: Number(c.sub), role: c.role, tenantId: c.tid ?? null };
}

export const hashPassword = (plain: string) => bcrypt.hash(plain, config.auth.bcryptCost);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

// Compared against when the email does not exist, so "no such user" and "wrong password"
// take the same time and can't be told apart from outside.
export const DUMMY_HASH = '$2b$10$Ce1942WYkNjgCoyNGEeKyOymiRiih.lakdMPD89i9eXiJ27ri3d5m';
