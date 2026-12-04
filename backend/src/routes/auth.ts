import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, type Result, type Row } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { checkPassword, DUMMY_HASH, hashPassword, signToken, type AuthUser, type Role } from '../auth/tokens.js';
import { requireAuth } from '../auth/middleware.js';

export const authRouter = Router();

const email = z.string().trim().toLowerCase().email().max(190);
const password = z.string().min(8, 'At least 8 characters').max(72); // bcrypt reads at most 72 bytes
const fullName = z.string().trim().min(2).max(120);
const country = z.string().trim().toUpperCase().length(2).default('PS');

const registerCustomer = z.object({ email, password, fullName, countryCode: country });
const registerMerchant = registerCustomer.extend({
  storeName: z.string().trim().min(2).max(120),
  currency: z.string().trim().toUpperCase().length(3).default('USD'),
});
const login = z.object({ email, password: z.string().min(1).max(72) });

const loginLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });

function slugify(name: string): string {
  const s = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
  return s || 'store';
}

function session(user: AuthUser & { email: string; fullName: string }) {
  return {
    token: signToken(user),
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, tenantId: user.tenantId },
  };
}

/** Visitor → customer. A single INSERT; the UNIQUE key on email rejects duplicates (→ 409). */
authRouter.post('/register', async (req, res) => {
  const body = registerCustomer.parse(req.body);
  const hash = await hashPassword(body.password);
  const [r] = await pool.execute<Result>(
    `INSERT INTO app_users (email, password_hash, full_name, country_code, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'customer', UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
    [body.email, hash, body.fullName, body.countryCode],
  );
  const user = { id: r.insertId, role: 'customer' as Role, tenantId: null, email: body.email, fullName: body.fullName };
  await audit(pool, { action: 'auth.register', actorUserId: user.id, targetType: 'user', targetId: user.id, ip: req.ip });
  res.status(201).json(session(user));
});

/**
 * Visitor → merchant. Four rows in four tables must exist together or not at all (T04 atomicity):
 * app_users → tenants → stores → tenant_members (+ the audit row). Any failure rolls back everything,
 * so there is never a tenant without an owner or a login without a store.
 */
authRouter.post('/register-merchant', async (req, res) => {
  const body = registerMerchant.parse(req.body);
  const hash = await hashPassword(body.password); // slow (bcrypt) work happens BEFORE the transaction: no locks held while hashing

  const created = await withTransaction(async (conn) => {
    const [u] = await conn.execute<Result>(
      `INSERT INTO app_users (email, password_hash, full_name, country_code, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'merchant', UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
      [body.email, hash, body.fullName, body.countryCode],
    );
    const [t] = await conn.execute<Result>(
      `INSERT INTO tenants (name, plan, country_code, created_at) VALUES (?, 'basic', ?, UTC_TIMESTAMP())`,
      [body.storeName, body.countryCode],
    );

    // uq_stores_slug decides; on a clash only this statement fails (the transaction lives on) → try another slug
    const base = slugify(body.storeName);
    let storeId = 0;
    let slug = base;
    for (let i = 0; !storeId; i++) {
      slug = i === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`;
      try {
        const [s] = await conn.execute<Result>(
          `INSERT INTO stores (tenant_id, name, slug, currency, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())`,
          [t.insertId, body.storeName, slug, body.currency],
        );
        storeId = s.insertId;
      } catch (err) {
        if ((err as { errno?: number }).errno !== 1062 || i >= 4) throw err;
      }
    }

    await conn.execute(
      `INSERT INTO tenant_members (tenant_id, user_id, member_role, created_at) VALUES (?, ?, 'owner', UTC_TIMESTAMP())`,
      [t.insertId, u.insertId],
    );
    await audit(conn, {
      action: 'auth.register_merchant', actorUserId: u.insertId, tenantId: t.insertId,
      targetType: 'store', targetId: storeId, ip: req.ip, details: { slug },
    });
    return { userId: u.insertId, tenantId: t.insertId, storeId, slug };
  });

  res.status(201).json({
    ...session({ id: created.userId, role: 'merchant', tenantId: created.tenantId, email: body.email, fullName: body.fullName }),
    store: { id: created.storeId, slug: created.slug },
  });
});

/**
 * Sign in. Wrong passwords are counted with ONE atomic UPDATE (failed_logins = failed_logins + 1),
 * never read-modify-write in JavaScript — the "lost update" from T04's 320-orders example.
 * In a single-table MySQL UPDATE the assignments run left to right, so the IF() already sees the
 * incremented value.
 */
authRouter.post('/login', loginLimiter, async (req, res) => {
  const body = login.parse(req.body);
  const [rows] = await pool.execute<Row[]>(
    `SELECT id, email, password_hash, full_name, role, status, failed_logins,
            locked_until > UTC_TIMESTAMP() AS is_locked
     FROM app_users WHERE email = ?`, // uq_app_users_email: one index probe (const access)
    [body.email],
  );
  const u = rows[0];
  const ok = await checkPassword(body.password, u?.password_hash ?? DUMMY_HASH);

  if (!u || (!ok && !u.is_locked)) {
    if (u) {
      await pool.execute(
        `UPDATE app_users
         SET failed_logins = failed_logins + 1,
             locked_until  = IF(failed_logins >= ?, UTC_TIMESTAMP() + INTERVAL ? MINUTE, locked_until)
         WHERE id = ?`,
        [config.auth.maxFailedLogins, config.auth.lockMinutes, u.id],
      );
    }
    await audit(pool, { action: 'auth.login_failed', actorUserId: u?.id ?? null, ip: req.ip, details: { email: body.email } });
    throw new HttpError(401, 'Wrong email or password', 'bad_credentials');
  }
  if (u.is_locked) throw new HttpError(423, `Too many failed attempts. Try again in ${config.auth.lockMinutes} minutes`, 'locked');
  if (u.status !== 'active') throw new HttpError(403, 'Account is suspended', 'suspended');

  let tenantId: number | null = null;
  if (u.role === 'merchant') {
    const [m] = await pool.execute<Row[]>(
      `SELECT tenant_id FROM tenant_members WHERE user_id = ? ORDER BY member_role = 'owner' DESC LIMIT 1`,
      [u.id],
    );
    if (!m.length) throw new HttpError(403, 'This merchant login has no store', 'no_tenant');
    tenantId = m[0].tenant_id;
  }

  await pool.execute(
    `UPDATE app_users SET failed_logins = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP() WHERE id = ?`,
    [u.id],
  );
  await audit(pool, { action: 'auth.login', actorUserId: u.id, tenantId, ip: req.ip });
  res.json(session({ id: u.id, role: u.role, tenantId, email: u.email, fullName: u.full_name }));
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const [rows] = await pool.execute<Row[]>(
    `SELECT id, email, full_name AS fullName, role, country_code AS countryCode, last_login_at AS lastLoginAt
     FROM app_users WHERE id = ?`,
    [req.user!.id],
  );
  res.json({ user: { ...rows[0], tenantId: req.user!.tenantId } });
});
