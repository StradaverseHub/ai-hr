/** For the Year-End tables only the tenant-wide super admin reads (the pins, rating records and Talent Box rounds of
 * migration 10720, and those of migration 10730): RLS would give anyone else no
 * rows, which reads as "nothing there". Ask first and refuse by name.
 *
 * One other login passes: `ai_hr_ye_calc` (slice 8d), which corrects released results after a user's write and has read policies of its own
 * (migration 10740). `current_user` is the login itself, so no session setting can claim it. */
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';

export async function requireYearendSuper(tx: Tx, tenantId: string, what: string): Promise<void> {
  const res = await tx.execute(sql`SELECT (app.onehr_ye_super() OR current_user = 'ai_hr_ye_calc') AND app.current_tenant_id() = ${tenantId} AS ok`);
  if ((res as unknown as { ok: boolean | null }[])[0]?.ok !== true) {
    throw new Error(`yearend: ${what} can be read by the tenant-wide super admin only`);
  }
}
