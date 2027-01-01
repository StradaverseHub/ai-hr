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

export type KpiStage = 'none' | 'no_mod' | 'ready';
type Raw = { review_id: string; subject: string; manager_id: string | null; kpis: unknown; name: string | null; code: string | null; company: string | null; manager: string | null };

export async function getKpiTargets(ctx: SessionContext, cycleId: string) {
  z.uuid().parse(cycleId);
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadKpiAdminAccess(tx, ctx, cycleId);
    if (!access.mayView) return null;
    const cycle = await loadCycle(tx, cycleId, false);
    const rows = await tx.execute<Raw>(sql`
      select r.review_id, r.kpis, pr.employment_id as subject, pr.reviewer_employment_id as manager_id, app.onehr_review_header(r.review_id)->>'name' as name,
        e.employee_code as code, c.legal_name as company, mp.full_name as manager
      from performance_onehr_review r
      join performance_review pr on pr.id = r.review_id and pr.tenant_id = r.tenant_id
      join employment e on e.id = pr.employment_id and e.tenant_id = r.tenant_id
      left join company c on c.id = e.company_id and c.tenant_id = r.tenant_id
      left join employment m on m.id = pr.reviewer_employment_id and m.tenant_id = r.tenant_id
      left join person mp on mp.id = m.person_id
      where r.cycle_id = ${cycleId}::uuid and app.assessment_review_participates(r.review_id) and app.onehr_admin(r.company_id)`);
    // The Executive Chairman's direct reports have nobody to name while his Moderate switch is off, so none is missing.
    const seat = await chairState(tx);
    const people = [...rows].map((row) => {
      const lines = z.array(kpiSchema).parse(row.kpis);
      const stage: KpiStage = !lines.length ? 'none' : !chairLeavesUnmoderated(seat, row.subject, row.manager_id) && lines.some((line) => !line.moderatorEmploymentId) ? 'no_mod' : 'ready';
      return {
        reviewId: row.review_id, name: row.name ?? '—', code: row.code, company: row.company, manager: row.manager, lines, stage,
        weight: lines.reduce((sum, line) => sum + line.weightBp, 0) / 100,
      };
    }).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    return { cycleName: cycle.native.name, people };
  });
}
