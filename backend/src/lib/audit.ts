import type { Db } from '../db/pool.js';

export interface AuditEntry {
  action: string;
  actorUserId?: number | null;
  tenantId?: number | null;
  targetType?: string;
  targetId?: number;
  ip?: string;
  details?: Record<string, unknown>;
}

/**
 * Appends to audit_log. Pass the transaction's connection when the action is part of a
 * transaction, so the log row commits (or rolls back) together with the change it describes.
 */
export async function audit(db: Db, e: AuditEntry): Promise<void> {
  await db.execute(
    `INSERT INTO audit_log (tenant_id, actor_user_id, action, target_type, target_id, ip, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
    [
      e.tenantId ?? null,
      e.actorUserId ?? null,
      e.action,
      e.targetType ?? null,
      e.targetId ?? null,
      e.ip ?? null,
      e.details ? JSON.stringify(e.details) : null,
    ],
  );
}
