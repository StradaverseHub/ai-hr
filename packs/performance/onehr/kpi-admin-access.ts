/**
 * Stand-in for the shared OneHR access rule (ACCESS.md shape, `admin(item)`), until that branch is merged here.
 * Strict side: every write item is refused, and seeing the page needs the database's cycle-admin rule.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';

export type KpiAdminItem = 'pm.bu_kpi' | 'pm.kpi_add' | 'pm.kpi_edit' | 'pm.kpi_delete' | 'pm.kpi_reorder';

export async function loadKpiAdminAccess(tx: Tx, cycleId: string) {
  const [row] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_cycle_admin(${cycleId}::uuid) as ok`);
  return { mayView: !!row?.ok, admin: (_item: KpiAdminItem) => false };
}
