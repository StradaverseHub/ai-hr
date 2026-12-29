// Year-End loader step 6b-i: the live rows read through the real tables; each 6b world answers as OneHR 1b5dee4a does.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as drizzle from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import ts from 'typescript';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as schema from '../db/onehr-yearend-schema';
import * as bands from '../packs/performance/onehr/core-bands';
import * as live from '../packs/performance/onehr/core-live-result';
import { properName } from '../packs/performance/onehr/source-guards';
import * as buLoader from '../packs/performance/onehr/yearend-bu-panel-loader';
import * as groupModel from '../packs/performance/onehr/yearend-calibration-group-model';
import * as loader from '../packs/performance/onehr/yearend-live-loader';
import * as overallsPorts from '../packs/performance/onehr/yearend-overalls-ports';
import * as gate from '../packs/performance/onehr/yearend-super-gate';
import { closeAll, owner, seedBase } from './harness';
import { loadCases, loadExpected } from './support/yearend-5g-world';
import { seed as seedOveralls } from './support/yearend-overalls-seed';
import { openYearend, closeYearend, load, superCtx, truncateYearend, type WorldRow } from './support/yearend-release-db';

type World = Record<string, WorldRow[]>;
interface Case { id: string; uid: number; chair: boolean; calibu: boolean; world: World; expected: unknown }
const cases = (JSON.parse(readFileSync(join(__dirname, '../scripts/onehr-parity/fixtures/yearend-6b-1b5dee4a.json'), 'utf8')) as { cases: Case[] }).cases;
const byId = (id: string) => cases.find((c) => c.id === id)!;

let ctx: SessionContext;
let other: SessionContext;
beforeAll(async () => { await openYearend(); ctx = await superCtx(await seedBase()); other = await superCtx(await seedBase()); });
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

async function seed(tenantId: string, world: World): Promise<void> {
  for (const [name, rows] of Object.entries(world)) await load(tenantId, name, name === 'cycles' ? rows.map((r) => ({ name: 'Cycle A', ...r })) : rows);
}
const names = { properName: (v: string) => properName(v), displayCompany: (_bg: string, company: string) => (company ? String(properName(company)) : company) } as unknown as loader.LiveLoaderDeps['names'];
/** The two ports 6b-ii and the overall loader own, answered from the world. */
function deps(c: Pick<Case, 'chair' | 'calibu' | 'world'>): loader.LiveLoaderDeps {
  const lm = new Map((c.world.lm_overall ?? []).map((r) => [r.subject_id as number, { label: (r.label ?? null) as string | null }]));
  return {
    names, env: { ONEHR_CHAIR: c.chair ? '1' : undefined, ONEHR_CALIBU: c.calibu ? '1' : undefined },
    overalls: async () => lm as never,
    pot360: async (_cycle, ids) => (c.world.pot360 ?? []).filter((r) => ids.includes(r.subject_id as number))
      .map((r) => ({ subjectId: r.subject_id as number, band: (r.band ?? null) as string | null, scoreValid: Boolean(r.score_valid) })) as never,
  };
}
const read = (mod: typeof loader, c: Pick<Case, 'chair' | 'calibu' | 'world'>, ids: number[], as = ctx) =>
  withTenant(as, (tx) => mod.loadLiveRows(tx, as.tenantId, 1, ids, deps(c)));

const camel = (f: bands.FinalResult | null) => (f ? { band: f.band, final: f.final, stage: f.stage, score_valid: f.scoreValid } : null);
function answer(rows: live.LiveRows, c: Case): unknown {
  const p = live.liveSnapshots(rows, c.chair).get(String(c.uid))!;
  const pe = bands.pmEffectiveBand(p.pm, p.pm.lmOverall, []);
  const qe = live.potEffectiveBand(p.pot, p.potInput, []);
  const holds: Record<string, boolean> = {};
  for (const lp of rows.latePins.filter((x) => String(x.subjectId) === String(c.uid))) holds[lp.axis] = live.latePinHolds(lp.axis === 'pm' ? p.pm : p.pot, lp.locks);
  return { pm: camel(bands.finalResult(p.pm, 'pm')), pot: camel(bands.finalResult(p.pm, 'pot')), pmEffective: { band: pe.band, source: pe.source }, potEffective: { band: qe.band, source: qe.source }, holds };
}
const run = async (mod: typeof loader, c: Case) => answer(await read(mod, c, [c.uid]), c);

describe('the loaded live rows answer as OneHR does', () => {
  it('has every 6b case', () => { expect(cases.length).toBe(28); });

  it.each(cases.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    await seed(ctx.tenantId, c.world);
    expect(await run(loader, c)).toEqual(c.expected);
  });

  it("never reads another tenant's rows", async () => {
    const c = byId('group-blend');
    await seed(other.tenantId, c.world);
    const theirs = await read(loader, c, [c.uid], other);
    expect(theirs.people.length).toBe(1);
    expect(theirs.sessions.length).toBeGreaterThan(0);
    const mine = await read(loader, c, [c.uid]);
    expect([mine.people, mine.groups, mine.sessions, mine.adjustments, mine.pins]).toEqual([[], [], [], [], []]);
  });

  it('refuses to load with the calibration unit switched on, before any query', async () => {
    const q = { statements: 0 };
    await expect(withTenant(ctx, (tx) => loader.loadLiveRows(counted(tx, q), ctx.tenantId, 1, [1],
      deps({ chair: false, calibu: true, world: {} })))).rejects.toThrow(/ONEHR_CALIBU is on/);
    expect(q.statements).toBe(0);
  });

  it('reads only the releases of the cycle and the people asked for', async () => {
    await seed(ctx.tenantId, { users: [{ id: 1 }, { id: 2 }], result_releases: [
      { cycle_id: 1, subject_id: 1, kind: 'pm' }, { cycle_id: 1, subject_id: 2, kind: 'pm' }, { cycle_id: 2, subject_id: 1, kind: 'pot' }] });
    const rows = await read(loader, { chair: false, calibu: false, world: {} }, [1]);
    expect(rows.releases).toEqual([{ subjectId: 1, kind: 'pm' }]);
  });
});

const fiveH = (JSON.parse(readFileSync(join(__dirname, '../scripts/onehr-parity/fixtures/yearend-5h-8665da59.json'), 'utf8')) as { results: { id: string; world: World; subjects: number[] }[] }).results;

describe('the shared BU panel travels as buParts', () => {
  it('is loadBuPanels for every person, with both axes for every shared one', async () => {
    let shared = 0;
    for (const r of fiveH) {
      await truncateYearend();
      await seed(ctx.tenantId, r.world);
      const rows = await read(loader, { chair: false, calibu: false, world: {} }, r.subjects);
      const panels = await withTenant(ctx, (tx) => buLoader.loadBuPanels(tx, ctx.tenantId, 1, r.subjects));
      for (const p of rows.people) {
        const panel = panels.get(p.id as number)!;
        expect([p.buScopeKey, p.buShared, p.hodHasRole]).toEqual([panel.buScopeKey, panel.buShared, panel.hodHasRole]);
        for (const axis of ['pm', 'pot'] as const) {
          const got = rows.buParts!.find((x) => x.subjectId === p.id && x.axis === axis)?.parts ?? [];
          expect(got).toEqual(panel[axis]);
          if (panel.buShared) { shared += 1; expect(got.length).toBeGreaterThan(1); }
        }
      }
      expect(() => live.liveSnapshots(rows, false)).not.toThrow();
    }
    expect(shared).toBeGreaterThan(0);
  });

  it('fails loudly for a shared person with no entry on an axis, and never falls back to buPanels', () => {
    const rows: live.LiveRows = {
      cycle: { id: 1, midYear: false, hasPotential: true },
      people: [{ id: 1, businessGroup: null, company: null, hodId: null, buScopeKey: null, buShared: true, hodHasRole: false }],
      groups: [], releases: [], pins: [], sessions: [], adjustments: [], groupLocks: [], buLocks: [], latePins: [], lmOverall: [], chairLocks: [], pot360: [],
      buPanels: (['pm', 'pot'] as const).map((axis) => ({ subjectId: 1, axis, band: 'BE', note: null, lockedAt: '2000-01-01 00:00:00' })),
      buParts: [],
    };
    expect(() => live.liveSnapshots(rows, false)).toThrow(/buParts has no pm entry for shared person 1/);
    expect(() => live.liveSnapshots({ ...rows, buParts: [{ subjectId: 1, axis: 'pm', parts: [] }] }, false)).toThrow(/no pot entry/);
    // without buParts the worked-out panel is still read
    expect(live.liveSnapshots({ ...rows, buParts: undefined }, false).get('1')!.pm.buPanel?.band).toBe('BE');
  });
});

describe('the line manager overall, from the overall ports', () => {
  it('is what 5g answers', async () => {
    const expected = loadExpected() as Map<string, { overalls?: Record<string, { value: number | null; label: string | null } | null> }>;
    const some = loadCases().filter((c) => Object.values(expected.get(c.id)?.overalls ?? {}).some((o) => o?.label)).slice(0, 8);
    expect(some.length).toBe(8);
    for (const c of some) {
      await truncateYearend();
      await seedOveralls(ctx.tenantId, c.world);
      const ids = c.ids ?? [c.uid ?? 1];
      const rows = await withTenant(ctx, (tx) => loader.loadLiveRows(tx, ctx.tenantId, c.cycle ?? 1, ids, { names, env: {}, pot360: async () => [] }));
      const want = rows.people.flatMap((p) => { const o = expected.get(c.id)!.overalls![String(p.id)]; return o ? [{ subjectId: p.id, label: o.label }] : []; });
      expect([c.id, rows.lmOverall]).toEqual([c.id, want]);
    }
  });
});

/** Every statement sent through `tx`. */
function counted(tx: Tx, n: { statements: number }): Tx {
  return new Proxy(tx, { get(o, k) {
    const v = Reflect.get(o, k, o) as unknown;
    if (typeof v !== 'function') return v;
    if (/^(select|execute|query|insert|update|delete)/.test(String(k))) return (...a: unknown[]) => { n.statements += 1; return (v as (...x: unknown[]) => unknown).apply(o, a); };
    return (v as (...x: unknown[]) => unknown).bind(o);
  } });
}

describe('the query count', () => {
  const people = (n: number): World => ({
    cycles: [{ id: 1, half: 2 }],
    users: Array.from({ length: n }, (_, i) => ({ id: i + 1, business_group: 'Group A', company: `Unit ${i % 5}`, hod_id: (i % 9) + 1, department: 'Dept A' })),
    pm_calibration_group_members: Array.from({ length: n }, (_, i) => ({ group_id: (i % 7) + 1, subject_id: i + 1 })),
  });
  const count = async (n: number, chair: boolean) => {
    await truncateYearend();
    await seed(ctx.tenantId, people(n));
    const q = { statements: 0 };
    const rows = await withTenant(ctx, (tx) => loader.loadLiveRows(counted(tx, q), ctx.tenantId, 1, Array.from({ length: n }, (_, i) => i + 1),
      { names, env: { ONEHR_CHAIR: chair ? '1' : undefined }, pot360: async () => [] }));
    expect([rows.people.length, rows.groups.length]).toEqual([n, n]);
    return q.statements;
  };

  it('is the same for 10 people and for 500', async () => {
    const off = [await count(10, false), await count(500, false)];
    const on = [await count(10, true), await count(500, true)];
    console.log(`loadLiveRows statements: chair off ${off.join('/')}, chair on ${on.join('/')} (10/500 people)`);
    expect(off[0]).toBeGreaterThan(20);
    expect(off[1]).toBe(off[0]);
    expect(on).toEqual([off[0]! + 1, off[0]! + 1]);
  }, 120_000);
});

/** The loader with one line changed. */
function broken(from: string, to: string): typeof loader {
  const src = readFileSync(join(__dirname, '../packs/performance/onehr/yearend-live-loader.ts'), 'utf8');
  expect(src.split(from).length - 1, from).toBe(1);
  const js = ts.transpileModule(src.replace(from, to), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const known: Record<string, unknown> = {
    'drizzle-orm': drizzle, '../../../db/onehr-yearend-schema': schema, './core-live-result': live, './yearend-bu-panel-loader': buLoader,
    './yearend-calibration-group-model': groupModel, './yearend-overalls-ports': overallsPorts, './yearend-super-gate': gate,
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, (p: string) => {
    if (!(p in known)) throw new Error(`unexpected import ${p}`);
    return known[p];
  });
  return mod.exports as unknown as typeof loader;
}

describe('each loader guard, falsified', () => {
  it.each([
    ['the highest group wins', 'members.map((r) => [r.subjectId, r.groupId])', '[...members].reverse().map((r) => [r.subjectId, r.groupId])'],
    ['a left seat holder has no seat', 'isNull(u.leftAt), ne(u.role', 'ne(u.role'],
    ['an admin has no seat', ", ne(u.role, 'admin')", ''],
    ['sessions of this cycle only', 'eq(cs.tenantId, tenantId), eq(cs.cycleId, cycleId)', 'eq(cs.tenantId, tenantId)'],
    ['each BU lock axis reads its own period', '...(periodId === cycleId ? [', '...(periodId === cycleId || own === cycleId ? ['],
    ['the chair only while switched on', 'chairOn(deps.env)\n', 'false\n'],
  ])('%s', async (_name, from, to) => {
    const mod = broken(from, to);
    const drift: string[] = [];
    for (const c of cases) {
      await truncateYearend();
      await seed(ctx.tenantId, c.world);
      if (JSON.stringify(await run(mod, c)) !== JSON.stringify(await run(loader, c))) drift.push(c.id);
    }
    expect(drift.length).toBeGreaterThan(0);
  }, 120_000);
});

describe('the cycle filters', () => {
  const at = '2030-01-01 09:00:00';
  const otherCycle: World = {
    users: [{ id: 1 }],
    pm_group_locks: [{ cycle_id: 2, group_id: 5, subject_id: 1, locked_at: at, locked_by: 9 }],
    late_band_pins: [{ cycle_id: 2, subject_id: 1, axis: 'pm', band: 'UA', locks: '{}' }],
  };
  it.each([
    ['group locks', 'groupLocks', 'eq(gl.cycleId, cycleId), ', ''],
    ['late pins', 'latePins', 'eq(lp.cycleId, cycleId), ', ''],
  ] as const)('leave out the %s of another cycle', async (_name, key, from, to) => {
    await seed(ctx.tenantId, otherCycle);
    const c = { chair: false, calibu: false, world: {} };
    expect((await read(loader, c, [1]))[key]).toEqual([]);
    expect((await read(broken(from, to), c, [1]))[key]).toHaveLength(1);
  });
});

describe('the tenant predicates, on the owner connection where RLS does not stand in', () => {
  const at = '2030-01-01 09:00:00';
  const world = fiveH.find((r) => r.id === 'all-locked')!;
  const ids = world.subjects;
  const id = ids[0]!;
  const rich: World = {
    ...world.world,
    result_releases: [{ cycle_id: 1, subject_id: id, kind: 'pm' }],
    result_pins: [{ cycle_id: 1, subject_id: id, kind: 'pm', band: 'OU', stage: 'Final', detail: null }],
    pm_group_locks: [{ cycle_id: 1, group_id: 5, subject_id: id, locked_at: at, locked_by: 9 }],
    pot_group_locks: [{ cycle_id: 1, group_id: 5, subject_id: id, locked_at: at, locked_by: 9 }],
    talent_box_bu_locks: [{ period_id: 1, cycle_id: 1, business_group: 'Group A', company: 'Unit A', locked_at: at, locked_by: 9 }],
    late_band_pins: [{ cycle_id: 1, subject_id: id, axis: 'pm', band: 'UA', locks: '{}' }],
    chair_locks: [{ cycle_id: 1, subject_id: id, axis: 'pm', band: 'UA', locked_at: at }],
    pm_calibration_group_members: [{ group_id: 5, subject_id: id }],
  };
  const own: World = { users: world.world.users!, cycles: world.world.cycles! };
  const onOwner = (mod: typeof loader, tenantId: string) =>
    owner.db.transaction(async (tx) => {
      const { userId } = tenantId === ctx.tenantId ? ctx : other; // for the super admin's gate; the owner's reads take no notice of it
      await tx.execute(drizzle.sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.user_id', ${userId!}, true)`);
      return mod.loadLiveRows(tx as unknown as Tx, tenantId, 1, ids, deps({ chair: true, calibu: false, world: {} }));
    });
  const both = async () => { await seed(ctx.tenantId, own); await seed(other.tenantId, rich); };

  it('gives the whole result as if the other tenant were not there', async () => {
    await seed(ctx.tenantId, own);
    const alone = await onOwner(loader, ctx.tenantId);
    await seed(other.tenantId, rich);
    expect(await onOwner(loader, ctx.tenantId)).toEqual(alone);
    const theirs = await onOwner(loader, other.tenantId);
    for (const key of ['releases', 'pins', 'sessions', 'adjustments', 'groupLocks', 'buLocks', 'latePins', 'chairLocks', 'groups', 'buParts'] as const) {
      expect([key, theirs[key]!.length > 0]).toEqual([key, true]);
    }
  });

  it.each([
    ['releases', 'eq(rr.tenantId, tenantId), ', ''],
    ['pins', 'eq(rp.tenantId, tenantId), ', ''],
    ['sessions', 'eq(cs.tenantId, tenantId), ', ''],
    ['adjustments', 'eq(ca.tenantId, tenantId), ', ''],
    ['groupLocks', 'eq(gl.tenantId, tenantId), ', ''],
    ['buLocks', 'eq(bl.tenantId, tenantId), ', ''],
    ['latePins', 'eq(lp.tenantId, tenantId), ', ''],
    ['chairLocks', 'eq(ch.tenantId, tenantId), ', ''],
    ['groups', 'eq(m.tenantId, tenantId), ', ''],
  ] as const)('leaks %s without it', async (key, from, to) => {
    await both();
    expect((await onOwner(broken(from, to), ctx.tenantId))[key]).not.toEqual((await onOwner(loader, ctx.tenantId))[key]);
  });
});
