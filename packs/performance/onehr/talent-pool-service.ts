/** The talent pool (OneHR onehr_talent.py): the released Stars and Super Stars of a CEO seat's own people. The database decides
 * who may open it and whose people it holds (`app.onehr_talent_pool_scope`, which every talent pool page asks); this file picks
 * the Year-End and adds the released bands through the one released-band reader. Nothing here reads an earlier year's status. */
import { sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { isModuleEnabled } from '../../../core/entitlements';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import type { LeaderRelation } from './core-permissions';
import { pmBands, potentialBands } from './model';
import { properName } from './source-guards';
import { calcRun, liveDeps } from './yearend-released-host';
import { releasedBands } from './yearend-released-band';
import { createYearendReleaseStore } from './yearend-release-store';
import { talentPoolOrder, talentPoolYear, type TalentPoolList, type TalentPoolPerson, type TalentPoolStatus, type TalentPoolYear } from './talent-pool-model';

type Row = {
  id: number; name: string; title: string | null; grade: string | null; department: string | null; businessGroup: string | null;
  company: string | null; status: TalentPoolStatus;
};
const proper = (v: string | null) => (v ? String(properName(v as never)) : '');

/** Whether this login has a talent pool: a ticked CEO seat. The link shows only then. */
export async function hasTalentPool(ctx: SessionContext): Promise<boolean> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return false;
  return withPerformanceTenant(ctx, async (tx) =>
    (await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_open() as ok`))[0]?.ok === true);
}

/** Both bands of these people in one Year-End, as `relation` may read them. */
const bandsOf = (tenantId: string, cycleId: number, ids: readonly number[], relation: LeaderRelation) => calcRun(tenantId, async (calcTx) => {
  const store = createYearendReleaseStore(calcTx, tenantId), deps = liveDeps(calcTx, tenantId, cycleId);
  const audience = new Map(ids.map((id) => [id, relation] as const));
  return {
    pm: await releasedBands(calcTx, tenantId, deps, store, cycleId, 'pm', ids, audience),
    pot: await releasedBands(calcTx, tenantId, deps, store, cycleId, 'pot', ids, audience),
  };
});

/** Whether nobody still waiting for a release has both final bands. The bands stay here. No answer reads as not complete. */
async function complete(tenantId: string, y: TalentPoolYear): Promise<boolean> {
  if (!process.env.YEAREND_CALC_DATABASE_URL) return false;
  try {
    const { pm, pot } = await bandsOf(tenantId, y.cycleId, y.waiting, 'admin');
    return !y.waiting.some((id) => pm.has(id) && pot.has(id));
  } catch (error) {
    console.error('[talent pool] year check unavailable', error);
    return false;
  }
}

/** The list, or null for a login with no talent pool (the page answers "not found"). */
export async function loadTalentPool(ctx: SessionContext): Promise<TalentPoolList | null> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const [open] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_open() as ok`);
    if (!open?.ok) return null;
    const years = [...await tx.execute<{ y: TalentPoolYear }>(sql`select jsonb_build_object('cycleId', cycle_id, 'year', year,
      'releasedAt', released_at, 'waiting', to_jsonb(waiting)) as y from app.onehr_talent_pool_years()`)].map((r) => r.y);
    const year = await talentPoolYear(years, (y) => complete(ctx.tenantId, y));
    if (!year) return { year: null, releasedOn: null, byUnit: false, people: [] };
    const [row] = await tx.execute<{ pool: { byUnit: boolean; people: Row[] } | null }>(sql`select app.onehr_talent_pool(${year.cycleId}::int) as pool`);
    if (!row?.pool) return null;
    const { byUnit, people } = row.pool;
    let bands: Awaited<ReturnType<typeof bandsOf>> | null = null;
    if (people.length && process.env.YEAREND_CALC_DATABASE_URL) {
      // Read as a BU CEO reads them, a BG CEO's too: a band shows only once it is released to leaders.
      try { bands = await bandsOf(ctx.tenantId, year.cycleId, people.map((p) => p.id), 'buceo'); }
      catch (error) { console.error('[talent pool] released bands unavailable', error); }
    }
    return {
      year: year.year,
      releasedOn: year.releasedAt ? todayInKualaLumpur(new Date(`${year.releasedAt.slice(0, 19).replace(' ', 'T')}Z`)) : null,
      byUnit,
      people: talentPoolOrder(people.map((p): TalentPoolPerson => ({
        id: p.id, name: p.name, title: proper(p.title), grade: p.grade?.trim() ?? '', department: proper(p.department),
        unit: proper(p.company), businessGroup: proper(p.businessGroup), status: p.status,
        performance: pmBands.find((b) => b === bands?.pm.get(p.id)) ?? null,
        potential: potentialBands.find((b) => b === bands?.pot.get(p.id)) ?? null,
      }))),
    };
  });
}
