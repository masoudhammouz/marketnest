import { Router } from 'express';
import { z } from 'zod';
import { pool, type Row } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { requireRole } from '../auth/middleware.js';

// Platform administration. Admin queries are the one place that reads across tenants on purpose
// (T03 slide 10, "platform-wide report"), so every route here is admin-only.
export const adminRouter = Router();
adminRouter.use(requireRole('admin'));

const limit = z.coerce.number().int().min(1).max(100).default(20);
const after = z.coerce.number().int().positive().optional();

/**
 * Keyset ("seek") pagination instead of OFFSET (use-the-index-luke.com, "Paging Through Results"):
 * WHERE id < :after ORDER BY id DESC LIMIT n reads n index entries on every page, while
 * OFFSET 10000 would read and throw away 10,000 rows first. We fetch n + 1 rows to know if
 * another page exists.
 */
function page<T extends Row>(rows: T[], n: number, key: (r: T) => number) {
  const more = rows.length > n;
  const items = more ? rows.slice(0, n) : rows;
  return { items, nextAfter: more ? key(items[items.length - 1]) : null };
}

// ---------- Dashboard numbers ----------
adminRouter.get('/stats', async (_req, res) => {
  const [[users], [platform], [activity]] = await Promise.all([
    // GROUP BY role is answered from ix_app_users_role alone (covering: "Using index")
    pool.query<Row[]>(`SELECT role, status, COUNT(*) AS n FROM app_users GROUP BY role, status`),
    pool.query<Row[]>(
      `SELECT (SELECT COUNT(*) FROM tenants) AS tenants,
              (SELECT COUNT(*) FROM stores) AS stores,
              (SELECT COUNT(*) FROM store_moderation WHERE status = 'suspended') AS suspended_stores,
              (SELECT COUNT(*) FROM products) AS products,
              (SELECT COUNT(*) FROM customers) AS customers,
              (SELECT COUNT(*) FROM orders) AS orders`, // InnoDB counts via the smallest index (fk_orders_store)
    ),
    // newest audit rows sit at the end of the primary key: a backward PK range, no created_at index needed
    pool.query<Row[]>(
      `SELECT action, COUNT(*) AS n
       FROM (SELECT action FROM audit_log ORDER BY id DESC LIMIT 1000) recent
       GROUP BY action ORDER BY n DESC`,
    ),
  ]);
  res.json({ users, platform: platform[0], recentActivity: activity });
});

// ---------- Accounts ----------
const userQuery = z.object({
  role: z.enum(['customer', 'merchant', 'admin']).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  q: z.string().trim().toLowerCase().max(190).optional(),
  after,
  limit,
});

adminRouter.get('/users', async (req, res) => {
  const f = userQuery.parse(req.query);
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.role) { where.push('u.role = ?'); args.push(f.role); }        // ix_app_users_role = (role, id)
  if (f.status) { where.push('u.status = ?'); args.push(f.status); }
  if (f.q) { where.push('u.email LIKE ?'); args.push(`${f.q.replace(/[%_\\]/g, '\\$&')}%`); } // prefix → range on uq_app_users_email
  if (f.after) { where.push('u.id < ?'); args.push(f.after); }
  const [rows] = await pool.query<Row[]>(
    `SELECT u.id, u.email, u.full_name AS fullName, u.role, u.status, u.failed_logins AS failedLogins,
            u.locked_until AS lockedUntil, u.last_login_at AS lastLoginAt, u.created_at AS createdAt,
            tm.tenant_id AS tenantId
     FROM app_users u
     LEFT JOIN tenant_members tm ON tm.user_id = u.id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY u.id DESC
     LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json(page(rows, f.limit, (r) => r.id));
});

const statusBody = z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().max(255).optional() });

adminRouter.patch('/users/:id/status', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = statusBody.parse(req.body);
  if (id === req.user!.id) throw new HttpError(400, 'You cannot change your own account status', 'self');

  const user = await withTransaction(async (conn) => {
    // FOR UPDATE: take the row's X lock first, so two admins acting at once are serialized (T05)
    const [rows] = await conn.execute<Row[]>('SELECT id, role, status FROM app_users WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw new HttpError(404, 'User not found', 'not_found');
    if (rows[0].role === 'admin') throw new HttpError(400, 'Admins cannot be suspended here', 'admin');
    await conn.execute(
      `UPDATE app_users SET status = ?, failed_logins = 0, locked_until = NULL, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
      [body.status, id],
    );
    await audit(conn, {
      action: `admin.user.${body.status === 'active' ? 'activate' : 'suspend'}`, actorUserId: req.user!.id,
      targetType: 'user', targetId: id, ip: req.ip, details: { from: rows[0].status, reason: body.reason },
    });
    return { id, status: body.status };
  });
  res.json({ user });
});

// ---------- Stores ----------
const storeQuery = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  q: z.string().trim().max(120).optional(),
  after: z.coerce.number().int().min(0).optional(),
  limit,
});

adminRouter.get('/stores', async (req, res) => {
  const f = storeQuery.parse(req.query);
  const where: string[] = ['s.id > ?'];
  const args: (string | number)[] = [f.after ?? 0];
  if (f.status === 'suspended') where.push(`m.status = 'suspended'`);
  if (f.status === 'active') where.push(`(m.status IS NULL OR m.status = 'active')`);
  if (f.q) { where.push('(s.name LIKE ? OR s.slug LIKE ?)'); args.push(`%${f.q}%`, `%${f.q}%`); } // 200 rows: a scan is fine here
  const [rows] = await pool.query<Row[]>(
    `SELECT s.id, s.name, s.slug, s.currency, s.created_at AS createdAt,
            t.id AS tenantId, t.name AS tenantName, t.plan,
            COALESCE(m.status, 'active') AS status, m.reason, m.changed_at AS statusChangedAt,
            (SELECT u.email FROM tenant_members tm JOIN app_users u ON u.id = tm.user_id
              WHERE tm.tenant_id = s.tenant_id AND tm.member_role = 'owner' LIMIT 1) AS ownerEmail,
            -- counted only for the 20 stores on this page; each one is a range on an index that
            -- starts with store_id (uq_products_store_sku, fk_orders_store) — "Using index", no row reads
            (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id) AS products,
            (SELECT COUNT(*) FROM orders o WHERE o.store_id = s.id) AS orders
     FROM stores s
     JOIN tenants t ON t.id = s.tenant_id
     LEFT JOIN store_moderation m ON m.store_id = s.id
     WHERE ${where.join(' AND ')}
     ORDER BY s.id
     LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json(page(rows, f.limit, (r) => r.id));
});

adminRouter.patch('/stores/:id/status', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = statusBody.parse(req.body);

  const store = await withTransaction(async (conn) => {
    // Lock order is always store → store_moderation (T05: one fixed order = no deadlock between admins)
    const [rows] = await conn.execute<Row[]>('SELECT id, tenant_id FROM stores WHERE id = ? FOR SHARE', [id]);
    if (!rows.length) throw new HttpError(404, 'Store not found', 'not_found');
    await conn.execute(
      `INSERT INTO store_moderation (store_id, tenant_id, status, reason, changed_by, changed_at)
       VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE status = VALUES(status), reason = VALUES(reason),
                               changed_by = VALUES(changed_by), changed_at = VALUES(changed_at)`,
      [id, rows[0].tenant_id, body.status, body.reason ?? null, req.user!.id],
    );
    await audit(conn, {
      action: `admin.store.${body.status === 'active' ? 'activate' : 'suspend'}`, actorUserId: req.user!.id,
      tenantId: rows[0].tenant_id, targetType: 'store', targetId: id, ip: req.ip, details: { reason: body.reason },
    });
    return { id, status: body.status };
  });
  res.json({ store });
});

// ---------- Activity ----------
const auditQuery = z.object({ tenantId: z.coerce.number().int().positive().optional(), after, limit });

adminRouter.get('/audit', async (req, res) => {
  const f = auditQuery.parse(req.query);
  const where: string[] = [];
  const args: number[] = [];
  if (f.tenantId) { where.push('a.tenant_id = ?'); args.push(f.tenantId); } // ix_audit_tenant = (tenant_id, id)
  if (f.after) { where.push('a.id < ?'); args.push(f.after); }
  const [rows] = await pool.query<Row[]>(
    `SELECT a.id, a.action, a.tenant_id AS tenantId, a.target_type AS targetType, a.target_id AS targetId,
            a.ip, a.details, a.created_at AS createdAt, u.email AS actorEmail
     FROM audit_log a LEFT JOIN app_users u ON u.id = a.actor_user_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY a.id DESC LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json(page(rows, f.limit, (r) => r.id));
});
