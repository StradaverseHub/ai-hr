/**
 * Who may see and write KPI admin pages: the shared access rule (access.ts) beside the database check.
 * Own scope is the company: every page also filters by app.onehr_admin(company), and every write asks it.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { loadAccess } from './access-store';

export type KpiAdminItem = 'pm.bu_kpi' | 'pm.kpi_add' | 'pm.kpi_edit' | 'pm.kpi_delete' | 'pm.kpi_reorder';

export async function loadKpiAdminAccess(tx: Tx, ctx: SessionContext, cycleId: string) {
  const [row] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_cycle_admin(${cycleId}::uuid) as ok`);
  const access = await loadAccess(tx, ctx);
  const inCycle = !!row?.ok;
  return {
    isSuper: access.isSuper,
    mayView: inCycle && access.admin('pm.read'),
    admin: (item: KpiAdminItem) => inCycle && access.admin(item),
  };
}

export async function ownsCompany(tx: Tx, companyId: string) {
  const [row] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_admin(${companyId}::uuid) as ok`);
  return !!row?.ok;
}
