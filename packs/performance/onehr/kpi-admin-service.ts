/** The admin's KPI targets page (production: Get ready > KPI targets): every participant's line state, and one person's lines. */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadKpiAdminAccess } from './kpi-admin-access';
import { chairLeavesUnmoderated } from './chair-model';
import { chairState } from './chair-state';
import { kpiSchema } from './model';
import { loadCycle } from './review-access';

/** A line as it was set: the database read hands over no result, remark or approval step. */
const targetSchema = kpiSchema.pick({ id: true, title: true, description: true, weightBp: true, unit: true, scoring: true, moderatorEmploymentId: true });
export type KpiStage = 'none' | 'no_mod' | 'ready';
type Raw = { review_id: string; subject: string; manager_id: string | null; kpis: unknown; name: string | null; code: string | null; company: string | null; manager: string | null };

export async function getKpiTargets(ctx: SessionContext, cycleId: string) {
  z.uuid().parse(cycleId);
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadKpiAdminAccess(tx, ctx, cycleId);
    if (!access.mayViewTargets) return null;
    const cycle = await loadCycle(tx, cycleId, false);
    const rows = await tx.execute<Raw>(sql`
      select review_id, kpis, subject, manager_id, name, code, company, manager from app.onehr_kpi_targets(${cycleId}::uuid)`);
    // The Executive Chairman's direct reports have nobody to name while his Moderate switch is off, so none is missing.
    const seat = await chairState(tx);
    const people = [...rows].map((row) => {
      const lines = z.array(targetSchema).parse(row.kpis);
      const stage: KpiStage = !lines.length ? 'none' : !chairLeavesUnmoderated(seat, row.subject, row.manager_id) && lines.some((line) => !line.moderatorEmploymentId) ? 'no_mod' : 'ready';
      return {
        reviewId: row.review_id, name: row.name ?? '—', code: row.code, company: row.company, manager: row.manager, lines, stage,
        weight: lines.reduce((sum, line) => sum + line.weightBp, 0) / 100,
      };
    }).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    return { cycleName: cycle.native.name, people };
  });
}
