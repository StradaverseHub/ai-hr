/** Who the reader is, for the report registry: their ticks and what is on in the cycle. */
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@/db/client';
import { onehrCalibration, onehrCycle, reviewCycle } from '@/db/schema';
import { withPerformanceTenant } from '@/core/module-gate';
import { loadAccess } from './access-store';
import { can } from './core-permissions';
import { coreViewsRuntime } from './core-views-runtime';
import { policySchema } from './model';
import { reportAllowed, reportKeys, type ReportKey, type ReportNeed, type ReportReader, type ReportTick } from './report-registry';

type Tx = Parameters<Parameters<typeof withPerformanceTenant>[1]>[0];

export async function reportReaderTx(tx: Tx, ctx: SessionContext, cycleId?: string): Promise<ReportReader> {
  const ticks = new Set<ReportTick>(), on = new Set<ReportNeed>();
  const [any] = await tx.execute<{ ok: boolean }>(sql`select app.is_group_admin() or exists(select 1 from company c where c.tenant_id=app.current_tenant_id() and app.onehr_admin(c.id)) as ok`);
  if (any?.ok) ticks.add('any_admin');
  const [all] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_super_panel_all() as ok`);
  if (all?.ok) ticks.add('super_admin');
  const { viewer } = await coreViewsRuntime(tx, ctx);
  if (viewer && can(viewer.roles, 'performance.admin_kpis.download')) ticks.add('kpi_list');
  const access = await loadAccess(tx, ctx);
  if (access.admin('f360.read')) ticks.add('f360');
  if (access.admin('pm.read')) ticks.add('pm_read');
  if (access.admin('competency.read')) ticks.add('competency_read');
  if (access.admin('people.read')) ticks.add('people_read');
  if (access.admin('calibration.read')) ticks.add('calibration_read');
  if (access.admin('cycle.late_pass')) ticks.add('late_pass');
  if (access.admin('idp.export')) ticks.add('idp_export');
  if (access.admin('reports.libraries')) ticks.add('libraries');
  if (cycleId && z.uuid().safeParse(cycleId).success) {
    const [admin] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_cycle_admin(${cycleId}::uuid) as ok`);
    const [row] = admin?.ok
      ? await tx.select({ status: reviewCycle.status, policy: onehrCycle.policy }).from(onehrCycle).innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId)).where(eq(onehrCycle.cycleId, cycleId))
      : [];
    if (row) {
      const policy = policySchema.parse(row.policy), m = policy.modules;
      ticks.add('cycle_admin');
      if (row.status !== 'draft') on.add('started');
      if (row.status !== 'closed') on.add('current');
      if (m.pm) on.add('pm');
      if (m.tm) on.add('tm');
      if (m.idp) on.add('idp');
      if (policy.kind === 'year_end' && m.calibration !== false && (m.pm || m.tm)) on.add('calibration');
    }
  }
  return { ticks, on };
}

/** The rows this reader may open in this cycle, in the registry's order. */
export async function listReports(ctx: SessionContext, cycleId: string): Promise<ReportKey[]> {
  return withPerformanceTenant(ctx, async (tx) => {
    const reader = await reportReaderTx(tx, ctx, cycleId);
    return reportKeys.filter((key) => reportAllowed(key, reader));
  });
}

/** What a download route asks before it builds its file. */
export async function reportOpen(ctx: SessionContext, key: ReportKey, cycleId?: string): Promise<boolean> {
  return withPerformanceTenant(ctx, async (tx) => reportAllowed(key, await reportReaderTx(tx, ctx, cycleId)));
}

/** The same, for a file picked by calibration group. */
export async function calibrationReportOpen(ctx: SessionContext, key: ReportKey, sessionId: string): Promise<boolean> {
  if (!z.uuid().safeParse(sessionId).success) return false;
  return withPerformanceTenant(ctx, async (tx) => {
    const [row] = await tx.select({ cycleId: onehrCalibration.cycleId }).from(onehrCalibration).where(eq(onehrCalibration.id, sessionId));
    return !!row && reportAllowed(key, await reportReaderTx(tx, ctx, row.cycleId));
  });
}
