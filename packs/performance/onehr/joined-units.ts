/**
 * Units calibrated together (17902, 17903): the PAT curve of their shared scope, and what the other joined units'
 * BU CEOs read of it. The lead unit's BU CEO holds the scope itself through its seat; the others only read here.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { company, onehrUnitJoin } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { profitCurveFor } from './calibration-curve-model';
import { profitAchievementsTx } from './profit-service';
import type { JoinedScope } from './joined-units-model';

/** The curve picked for units calibrated together, or null when this scope is not a joined one. */
export async function joinedCurveTx(tx: Tx, session: { cycleId: string; companyId: string | null; tier: string; anchorKind: string | null }) {
  if (session.tier !== 'bu' || session.anchorKind !== 'bu_ceo' || !session.companyId) return null;
  const [unit] = await tx.select({ id: company.id, parent: company.parentCompanyId }).from(onehrUnitJoin)
    .innerJoin(company, eq(company.id, onehrUnitJoin.curveCompanyId))
    .where(and(eq(onehrUnitJoin.cycleId, session.cycleId), eq(onehrUnitJoin.companyId, session.companyId), eq(onehrUnitJoin.leadCompanyId, session.companyId)));
  if (!unit) return null;
  return profitCurveFor(unit.id, unit.parent, await profitAchievementsTx(tx, session.cycleId, [unit.id, ...(unit.parent ? [unit.parent] : [])]));
}

/** The shared scopes another unit's BU CEO calibrates for the viewer's unit: read only, no way into the scope. */
export async function listJoinedScopes(ctx: SessionContext): Promise<JoinedScope[]> {
  return withPerformanceTenant(ctx, async (tx) => {
    const scopes = await tx.execute<{ session_id: string; cycle_name: string; lead_name: string; lead_ceo: string | null; units: string[]; performance_locked: boolean; potential_locked: boolean }>(
      sql`select session_id,cycle_name,lead_name,lead_ceo,units,performance_locked,potential_locked from app.onehr_joined_scopes() order by cycle_name,name,session_id`);
    if (!scopes.length) return [];
    const people = await tx.execute<{ session_id: string; employment_id: string; full_name: string; company_name: string; performance: string | null; potential: string | null }>(
      sql`select session_id,employment_id,full_name,company_name,performance,potential from app.onehr_joined_scope_people() order by lower(company_name),lower(full_name),employment_id`);
    return scopes.map((s) => ({
      id: s.session_id, cycleName: s.cycle_name, leadName: s.lead_name, leadCeo: s.lead_ceo, units: s.units,
      lock: s.performance_locked && s.potential_locked ? 'locked' as const : s.performance_locked || s.potential_locked ? 'partial' as const : 'open' as const,
      people: people.filter((p) => p.session_id === s.session_id).map((p) => ({ id: p.employment_id, name: p.full_name, unit: p.company_name, performance: p.performance, potential: p.potential })),
    }));
  });
}
