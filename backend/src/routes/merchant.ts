import { Router } from 'express';
import { pool, type Row } from '../db/pool.js';
import { requireRole, tenantOf } from '../auth/middleware.js';

// Section 1 only proves the merchant's tenant context works; Section 4 (seller dashboard) adds
// products, stock, orders and sales here. Rule for every route in this file: the tenant comes from
// tenantOf(req.user) and is the FIRST condition of the WHERE clause (T03 rules 1 and 2).
export const merchantRouter = Router();
merchantRouter.use(requireRole('merchant'));

merchantRouter.get('/stores', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const [rows] = await pool.execute<Row[]>(
    `SELECT s.id, s.name, s.slug, s.currency, s.created_at AS createdAt,
            COALESCE(m.status, 'active') AS status, m.reason
     FROM stores s
     LEFT JOIN store_moderation m ON m.store_id = s.id
     WHERE s.tenant_id = ?            -- fk_stores_tenant index
     ORDER BY s.id`,
    [tenantId],
  );
  const [tenant] = await pool.execute<Row[]>('SELECT id, name, plan, country_code AS countryCode FROM tenants WHERE id = ?', [tenantId]);
  res.json({ tenant: tenant[0], stores: rows });
});
