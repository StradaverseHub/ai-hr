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
/** A8: saving a shift's overtime windows (replaceShiftOtWindows) deletes the ones left out. The shift premium is saved apart from
 *  them since cd72cebb (saveShiftPay) and keeps the same check. */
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
 * The caller administers `companyId`: an hr_admin or super_admin grant that is group-wide, on the company, or on one of
 * its ancestors. That is app.is_admin_for's rule (2303, and the tables' WITH CHECK), written out so the statement reads
 * the session's grants once and calls no per-row access function (read-cost ratchet, ADR 2026-12-14 access-primitive
 * sweep). Same shape as the reviewed ai-sensitivity turnStrictnessQuery. test/tier-a-delete-admin-checks.test.ts
 * compares the answer with app.is_admin_for for every grant shape.
 */
export function companyAdminQuery(companyId: string) {
  return sql`select exists(
    select 1 from app.current_grants() as g
     where g.role in ('hr_admin', 'super_admin')
       and (g.company_id is null or g.company_id = ${companyId}::uuid or app.is_company_descendant(${companyId}::uuid, g.company_id))) as ok`;
}

/**
 * Refuse unless the caller administers `companyId` (companyAdminQuery), so a parent-company administrator keeps exactly
 * the reach the write policies give them. One statement. A null company (the row does not exist or is not visible)
 * passes: the delete that follows then removes nothing.
 */
export async function assertAdminForCompanyTx(tx: Tx, companyId: string | null | undefined): Promise<void> {
  if (companyId == null) return;
  const [row] = await tx.execute<{ ok: boolean }>(companyAdminQuery(companyId));
  if (row?.ok !== true) throw new AdminDeleteForbiddenError(COMPANY_ADMIN_DELETE_MESSAGE);
}
