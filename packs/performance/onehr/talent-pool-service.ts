/** The talent pool (OneHR onehr_talent.py): the released Stars and Super Stars of a CEO seat's own people. The database decides
 * who may open it and whose people it holds (`app.onehr_talent_pool_scope`, which every talent pool page asks); this file picks
 * the Year-End and adds the released bands through the one released-band reader. An earlier year's status is read by the year box
 * only (`loadTalentPoolYearBox`), and goes nowhere else. */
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
import {
  talentPoolOrder, talentPoolYear, yearBoxes, YEAR_BOX_KEYS, type TalentPoolFacts, type TalentPoolList, type TalentPoolPerson, type TalentPoolPlanItem,
  type TalentPoolRecord, type TalentPoolStatus, type TalentPoolView, type TalentPoolYear, type YearBox, type YearBoxAsk,
} from './talent-pool-model';

type PerformanceTx = Parameters<Parameters<typeof withPerformanceTenant>[1]>[0];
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

/** The Year-End the pool shows now: every talent pool page reads this one. */
async function poolYear(tx: PerformanceTx, tenantId: string): Promise<TalentPoolYear | null> {
  const years = [...await tx.execute<{ y: TalentPoolYear }>(sql`select jsonb_build_object('cycleId', cycle_id, 'year', year,
    'releasedAt', released_at, 'waiting', to_jsonb(waiting)) as y from app.onehr_talent_pool_years()`)].map((r) => r.y);
  return talentPoolYear(years, (y) => complete(tenantId, y));
}

const releasedOn = (at: string | null) => (at ? todayInKualaLumpur(new Date(`${at.slice(0, 19).replace(' ', 'T')}Z`)) : null);

type Bands = Awaited<ReturnType<typeof bandsOf>>;
/** Read as a BU CEO reads them, a BG CEO's too: a band shows only once it is released to leaders. */
async function leaderBands(tenantId: string, cycleId: number, ids: readonly number[]): Promise<Bands | null> {
  if (!ids.length || !process.env.YEAREND_CALC_DATABASE_URL) return null;
  try { return await bandsOf(tenantId, cycleId, ids, 'buceo'); }
  catch (error) { console.error('[talent pool] released bands unavailable', error); return null; }
}

const shown = (p: Row, bands: Bands | null): TalentPoolPerson => ({
  id: p.id, name: p.name, title: proper(p.title), grade: p.grade?.trim() ?? '', department: proper(p.department),
  unit: proper(p.company), businessGroup: proper(p.businessGroup), status: p.status,
  performance: pmBands.find((b) => b === bands?.pm.get(p.id)) ?? null,
  potential: potentialBands.find((b) => b === bands?.pot.get(p.id)) ?? null,
});

/** The dashboard row (OneHR `row_line`): how many are in the pool, `count` null while no result is out. Null means no row: no
 * talent pool, or the Executive Chairman, whose own dashboard has none. */
export async function loadTalentPoolRow(ctx: SessionContext): Promise<{ count: number | null } | null> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const [open] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_box_open() as ok`);
    if (!open?.ok) return null;
    const year = await poolYear(tx, ctx.tenantId);
    if (!year) return { count: null };
    const [row] = await tx.execute<{ n: number }>(sql`select jsonb_array_length(app.onehr_talent_pool(${year.cycleId}::int)->'people') as n`);
    return { count: row?.n ?? null };
  });
}

/** The list, or null for a login with no talent pool (the page answers "not found"). */
export async function loadTalentPool(ctx: SessionContext): Promise<TalentPoolList | null> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const [open] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_open() as ok`);
    if (!open?.ok) return null;
    const year = await poolYear(tx, ctx.tenantId);
    if (!year) return { year: null, releasedOn: null, byUnit: false, people: [], hasBox: false, noPlan: null };
    const [row] = await tx.execute<{ pool: { byUnit: boolean; people: Row[] } | null; box: boolean; noPlan: number[] | null }>(sql`select app.onehr_talent_pool(${year.cycleId}::int) as pool,
      app.onehr_talent_pool_box_open() as box, to_jsonb(app.onehr_talent_pool_no_plan(${year.cycleId}::int)) as "noPlan"`);
    if (!row?.pool) return null;
    const { byUnit, people } = row.pool;
    const bands = await leaderBands(ctx.tenantId, year.cycleId, people.map((p) => p.id));
    return {
      year: year.year,
      releasedOn: releasedOn(year.releasedAt),
      byUnit,
      hasBox: row.box,
      noPlan: row.noPlan,
      people: talentPoolOrder(people.map((p) => shown(p, bands))),
    };
  });
}

type PersonRow = Row & Omit<TalentPoolFacts, 'plan'> & {
  plan: { state: TalentPoolFacts['plan']['state']; items: (Omit<TalentPoolPlanItem, 'kind'> & { kind: TalentPoolPlanItem['kind'] | 'session' })[] };
};

/** One person of this reader's pool, or null for anyone else (the page answers "not found"). `view` is the part they opened;
 * the look is logged after the answer is ready, so a page nobody may read leaves no line. */
export async function loadTalentPoolPerson(ctx: SessionContext, id: number, view: TalentPoolView | null): Promise<TalentPoolRecord | null> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance') || !Number.isInteger(id) || id < 1 || id > 2147483647) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const [open] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_open() as ok`);
    if (!open?.ok) return null;
    const year = await poolYear(tx, ctx.tenantId);
    if (!year) return null;
    const [row] = await tx.execute<{ facts: PersonRow | null }>(sql`select app.onehr_talent_pool_person(${year.cycleId}::int, ${id}::int) as facts`);
    const p = row?.facts;
    if (!p) return null;
    const bands = await leaderBands(ctx.tenantId, year.cycleId, [id]);
    const record: TalentPoolRecord = {
      person: shown(p, bands), year: p.year, manager: p.manager, joinedOn: p.joinedOn, strengths: p.strengths, gaps: p.gaps, three60: p.three60,
      // The database calls a programme's sitting a session.
      plan: { state: p.plan.state, items: p.plan.items.map((i) => ({ ...i, kind: i.kind === 'session' ? 'programme' : i.kind })) },
      nextKpis: p.nextKpis, yearKpis: p.yearKpis,
    };
    const [log] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_log(${year.cycleId}::int, ${id}::int, ${view}::text) as ok`);
    if (!log?.ok) return null;
    return record;
  });
}

type BoxRow = Omit<Row, 'grade' | 'status'> & { status: string; performance: string | null; potential: string | null; inPool: boolean };
type BoxFacts = {
  year: number; poolYear: number; years: number[]; releasedAt: string | null; kept: boolean;
  units: { businessGroup: string | null; company: string | null; people: number }[]; people: BoxRow[];
};

/** One released year's Talent Box of this reader's people today, or null (not found) with no pool, before the first release, or
 * for a year, unit or box not offered. The look is logged once the answer is ready. */
export async function loadTalentPoolYearBox(ctx: SessionContext, ask: YearBoxAsk): Promise<YearBox | null> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance') || (ask.box !== null && !YEAR_BOX_KEYS.includes(ask.box))) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const [open] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_open() as ok`);
    if (!open?.ok) return null;
    const pool = await poolYear(tx, ctx.tenantId);
    if (!pool) return null;
    const [row] = await tx.execute<{ facts: BoxFacts | null }>(sql`select app.onehr_talent_pool_year_box(${pool.cycleId}::int, ${ask.year}::int) as facts`);
    const f = row?.facts;
    if (!f) return null;
    const units = [...new Set(f.units.map((u) => proper(u.company)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
    if (ask.unit !== null && !units.includes(ask.unit)) return null;
    const inUnit = (company: string | null) => ask.unit === null || proper(company) === ask.unit;
    const rows = f.people.filter((p) => inUnit(p.company));
    // This year's bands come from the one released-band reader; an earlier year's are the ones kept with it.
    const bands = f.year === f.poolYear ? await leaderBands(ctx.tenantId, pool.cycleId, rows.map((p) => p.id)) : null;
    const { boxes, placed, bare } = yearBoxes(rows.map((p) => {
      const performance = p.performance ?? bands?.pm.get(p.id), potential = p.potential ?? bands?.pot.get(p.id);
      return {
        id: p.id, name: p.name, title: proper(p.title), department: proper(p.department), unit: proper(p.company), status: p.status, inPool: p.inPool,
        performance: pmBands.find((b) => b === performance) ?? null, potential: potentialBands.find((b) => b === potential) ?? null,
      };
    }));
    const seen = ask.box === null ? placed : boxes.find((b) => b.key === ask.box)!.people.length;
    const unit = ask.unit === null ? null : f.units.find((u) => proper(u.company) === ask.unit)!.company;
    const [log] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_talent_pool_box_log(${pool.cycleId}::int, ${f.year}::int, ${unit}::text, ${ask.box}::text, ${seen}::int) as ok`);
    if (!log?.ok) return null;
    return {
      year: f.year, poolYear: f.poolYear, years: f.years, units, unit: ask.unit, box: ask.box, releasedOn: releasedOn(f.releasedAt), kept: f.kept,
      placed, bare, total: f.units.filter((u) => inUnit(u.company)).reduce((n, u) => n + u.people, 0), boxes,
    };
  });
}
