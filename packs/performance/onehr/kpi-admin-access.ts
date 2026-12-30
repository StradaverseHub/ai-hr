/**
 * Who may see and write KPI admin pages: the shared access rule (access.ts) beside the database check.
 * Own scope is the company: every page also filters by app.onehr_admin(company), and every write asks it. KPI targets alone
 * opens on the wider "may open this cycle" (19850): its one read, app.onehr_kpi_targets, filters the people itself.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';

export type KpiAdminItem = 'pm.bu_kpi' | 'pm.kpi_add' | 'pm.kpi_edit' | 'pm.kpi_delete' | 'pm.kpi_reorder';

export async function loadKpiAdminAccess(tx: Tx, ctx: SessionContext, cycleId: string) {
  const [row] = await tx.execute<{ ok: boolean; opens: boolean }>(sql`select app.onehr_cycle_admin(${cycleId}::uuid) as ok,
    app.onehr_cycle_admin_view(${cycleId}::uuid) as opens`);
  const access = await loadAccess(tx, ctx);
  const inCycle = !!row?.ok;
  return {
    isSuper: access.isSuper,
    mayViewTargets: !!row?.opens && access.admin('pm.read'),
    mayView: inCycle && access.admin('pm.read'),
    admin: (item: KpiAdminItem) => inCycle && access.admin(item),
  };
}

export async function ownsCompany(tx: Tx, companyId: string) {
  const [row] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_admin(${companyId}::uuid) as ok`);
  return !!row?.ok;
}

/** Which KPI pages open for this person on this cycle: the menu shows their links on the same answer. */
export const canViewKpiAdmin = (ctx: SessionContext, cycleId: string) =>
  withPerformanceTenant(ctx, async (tx) => {
    const access = await loadKpiAdminAccess(tx, ctx, cycleId);
    return { 'kpi-targets': access.mayViewTargets, 'bu-kpis': access.mayView };
  });

/** Whether the unit figure card shows for this person on this cycle. */
export const canFillUnitFigure = (ctx: SessionContext, cycleId: string) =>
  withPerformanceTenant(ctx, async (tx) => (await loadKpiAdminAccess(tx, ctx, cycleId)).admin('pm.bu_kpi'));

/** Whether the Email page opens for this person: the super admin's alone. */
export const canOpenEmails = (ctx: SessionContext) =>
  withPerformanceTenant(ctx, async (tx) => (await loadAccess(tx, ctx)).isSuper);
