/**
 * Audit 2026-12-20 Tier A (RLS delete-gap audit, A1–A10) — the administrator check for deletes whose row security
 * does not check one.
 *
 * Each table behind these deletes has one FOR ALL policy: USING (tenant) WITH CHECK (tenant AND an admin term).
 * PostgreSQL applies only USING to a DELETE, so the database lets any session of the tenant delete those rows. A
 * server action is a POST any signed-in session can send, and a page's requireAdmin() does not cover it, so the
 * service must check the administrator itself. The actions also open with requireAdmin(); this is the authority.
 *
 * A restrictive FOR DELETE policy per table (the audit's fix plan, step 2) is a separate, unapproved change.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { isAdmin } from '../lib/authz-model';

export const ADMIN_DELETE_MESSAGE = 'Only an HR administrator can delete this.';
/** saveShiftPay replaces a shift's overtime windows, deleting the old ones (A8). */
export const SHIFT_PAY_ADMIN_MESSAGE = 'Only an HR administrator can change shift pay.';
export const COMPANY_ADMIN_DELETE_MESSAGE = 'Only an HR administrator of this company can delete this.';

export class AdminDeleteForbiddenError extends Error {
  constructor(message = ADMIN_DELETE_MESSAGE) {
    super(message);
    this.name = 'AdminDeleteForbiddenError';
  }
}

/** Refuse anyone who is not an HR administrator (hr_admin or super_admin) — the same set as app.is_admin(). */
export function assertAdminDelete(ctx: SessionContext, message = ADMIN_DELETE_MESSAGE): void {
  if (!isAdmin(ctx)) throw new AdminDeleteForbiddenError(message);
}

/**
 * Refuse unless the caller administers `companyId`. Asks the database's own app.is_admin_for, the same term as the
 * table's WITH CHECK, so a parent-company administrator keeps exactly the reach the write policies give them.
 * One statement for one company. A null company (the row does not exist or is not visible) passes: the delete that
 * follows then removes nothing.
 */
export async function assertAdminForCompanyTx(tx: Tx, companyId: string | null | undefined): Promise<void> {
  if (companyId == null) return;
  const [row] = await tx.execute<{ ok: boolean }>(sql`select app.is_admin_for(${companyId}::uuid) as ok`);
  if (row?.ok !== true) throw new AdminDeleteForbiddenError(COMPANY_ADMIN_DELETE_MESSAGE);
}
