// Year-End step 7: `talent_status_for` over the loaded rows, and HR's imported talent history. The 5g worlds answer as
// OneHR 8665da59 does; the gates, the history filter and the pins are then checked on invented rows.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as drizzle from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import ts from 'typescript';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as gate from '../packs/performance/onehr/yearend-super-gate';
import * as y from '../db/onehr-yearend-schema';
import * as bands from '../packs/performance/onehr/core-bands';
import * as liveResult from '../packs/performance/onehr/core-live-result';
import { properName } from '../packs/performance/onehr/source-guards';
import * as final from '../packs/performance/onehr/yearend-final-result';
import * as loader from '../packs/performance/onehr/yearend-live-loader';
import * as overallsPure from '../packs/performance/onehr/yearend-overalls';
import { createYearendReleaseStore } from '../packs/performance/onehr/yearend-release-store';
import { adminCtx, closeAll, createAppUser, owner, seedBase } from './harness';
import { openYearend, closeYearend, load, truncateYearend, type WorldRow } from './support/yearend-release-db';

type World = Record<string, WorldRow[]>;
interface Case { id: string; cycle?: number; uid?: number; chair?: boolean; world: World }
interface Expected { overalls: Record<string, { label: string | null } | null>; talent: unknown; talentAny: unknown; talentNoPin: unknown }
const PARITY = join(__dirname, '../scripts/onehr-parity');
const allCases = (JSON.parse(readFileSync(join(PARITY, 'cases-yearend-5g.json'), 'utf8')) as { cases: Case[] }).cases;
const expected = new Map((JSON.parse(readFileSync(join(PARITY, 'fixtures/yearend-5g-8665da59.json'), 'utf8')) as
  { results: { id: string; expected: Expected }[] }).results.map((r) => [r.id, r.expected]));
/** A BU panel and a calibration group's mode are 5g shims for another loader's rows. The `bu_key` and `hod_role` on
 *  its users are shims too, and dropped on load: the loader works them out. */
const cases = allCases.filter((c) => !c.world.bu_panel && !c.world.calib_groups
  // a BU CEO session is keyed on the oracle's bu_key, which the loader derives itself
  && ![...(c.world.pm_calibration_sessions ?? []), ...(c.world.calibration_sessions ?? [])].some((r) => r.tier === 'buceo'));

let ctx: SessionContext; let other: SessionContext; let employee: SessionContext; let hr: SessionContext;
beforeAll(async () => {
  await openYearend();
  // past talent status is the super admin's alone, so the history is read as one
  const sup = async (): Promise<SessionContext> => {
    const b = await seedBase();
    return { ...adminCtx(b), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'] };
  };
  ctx = await sup();
  other = await sup();
  hr = { ...adminCtx({ tenantId: ctx.tenantId } as never), userId: await createAppUser(ctx.tenantId, null, 'hr_admin') };
  employee = { ...ctx, userId: '00000000-0000-4000-8000-000000000001', roles: ['hr_admin'] };
});
beforeEach(truncateYearend);

/** The owner connection, naming the super admin: row security is passed, the loader's own role check is not. */
const ownerAsSuper = <T>(run: (tx: Tx) => Promise<T>): Promise<T> => owner.db.transaction(async (t) => {
  await t.execute(drizzle.sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.userId}, true)`);
  return run(t as unknown as Tx);
});
afterAll(async () => { await closeYearend(); await closeAll(); });

const names = { properName: (v: string) => properName(v), displayCompany: (_bg: string, company: string) => company } as unknown as loader.LiveLoaderDeps['names'];
function deps(world: World, overalls: Expected['overalls'], chair = false): loader.LiveLoaderDeps {
  return {
    names, env: { ONEHR_CHAIR: chair ? '1' : undefined },
    overalls: async () => new Map(Object.entries(overalls).map(([k, v]) => [Number(k), v])) as never,
    pot360: async (_cycle, ids) => (world.pot360 ?? []).filter((r) => ids.includes(r.subject_id as number))
      .map((r) => ({ subjectId: r.subject_id as number, band: (r.band ?? null) as string | null, scoreValid: Boolean(r.score_valid) })) as never,
  };
}
async function seed(world: World, tenantId = ctx.tenantId): Promise<void> {
  // the oracle's SQLite takes any variant; anything but 'excellence' is 'base' to OneHR, and the table checks for those two
  const fit: Record<string, (r: WorldRow) => WorldRow> = {
    cycles: (r) => ({ name: 'Cycle A', ...r, year: Number(r.year) || null, half: r.half === 'HY2' ? 2 : r.half }),
    pm_bg_config: (r) => ({ ...r, variant: r.variant === 'excellence' ? 'excellence' : 'base' }),
    pm_kpi_approvals: (r) => ({ ...r, action: r.action === 'adjust' ? 'adjust' : 'confirm' }),
    // the oracle's tables are looser than ours: a rule's rows carry no cycle, a whole unit is NULL, and half is 'HY2'
    pm_cycle_band_rule_depts: (r) => ({ cycle_id: cycleOfRule(r.rule_id), ...r }),
    pm_cycle_band_rule_people: (r) => ({ cycle_id: cycleOfRule(r.rule_id), ...r }),
    pm_band_rule_depts: (r) => ({ ...r, department: r.department ?? '' }),
  };
  function cycleOfRule(id: unknown): unknown { return (world.pm_cycle_band_rules ?? []).find((r) => r.id === id)?.cycle_id; }
  for (const [name, rows] of Object.entries(world)) await load(tenantId, name, rows.map(fit[name] ?? ((r) => r)));
}
const make = (tx: Tx, mod: typeof final = final, d: loader.LiveLoaderDeps = deps({}, {}), tenantId = ctx.tenantId) => {
  const store = createYearendReleaseStore(tx, tenantId);
  return { store, results: mod.createYearendFinalResults(tx, tenantId, d, store) };
};

async function ask(mod: typeof final, c: Case): Promise<Omit<Expected, 'overalls'>> {
  const want = expected.get(c.id)!;
  return withTenant(ctx, async (tx) => {
    const { results } = make(tx, mod, deps(c.world, want.overalls, c.chair));
    const s = { id: c.uid ?? 1 } as never;
    const cid = c.cycle ?? 1;
    return {
      talent: await results.talentStatusFor(s, cid),
      talentAny: await results.talentStatus(s, cid),
      talentNoPin: await results.unreleasedTalentStatus(s, cid, false),
    };
  });
}
const sorted = (v: unknown): unknown => (v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v);
const want = (c: Case): unknown => { const { talent, talentAny, talentNoPin } = expected.get(c.id)!; return sorted({ talent, talentAny, talentNoPin }); };

describe('talent status over the loaded rows answers as OneHR does', () => {
  it('replays the 5g worlds that need no shim', () => {
    expect(cases.length).toBeGreaterThan(90);
    expect(cases.filter((c) => (expected.get(c.id)!.talentAny as { imported?: boolean } | null)?.imported).length).toBeGreaterThan(2);
    expect(cases.filter((c) => expected.get(c.id)!.talent).length).toBeGreaterThan(20);
  });
  it.each(cases.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    await seed(c.world);
    expect(sorted(await ask(final, c))).toEqual(want(c));
  });
});

/** Nobody has a band or an overall, so HR's imported status is all there is. */
const HISTORY = { year: 2031, category: 'Star', source: 'import' };
const world = (n = 1, half = 2): World => ({
  cycles: [{ id: 1, year: 2031, half }, { id: 2, year: 2031, half: 2 }],
  users: Array.from({ length: n }, (_, i) => ({ id: i + 1 })),
  talent_status_history: Array.from({ length: n }, (_, i) => ({ ...HISTORY, subject_id: i + 1 })),
  talent_releases: Array.from({ length: n }, (_, i) => ({ cycle_id: 1, subject_id: i + 1 })),
});
const IMPORTED = { name: 'Star', slug: 'star', imported: true, perf: null, pot: null };
const subject = { id: 1 } as never;
/** What the person sees (`releasedOnly`) and what a pin would freeze. */
const both = (mod: typeof final, as = ctx, cycleId = 1): Promise<unknown[]> => withTenant(as, async (tx) => {
  const { results } = make(tx, mod, deps({}, {}), as.tenantId);
  return [await results.talentStatusFor(subject, cycleId), await results.talentStatus(subject, cycleId)];
});

/** The module with one line changed. */
function broken(from: string, to: string): typeof final {
  const src = readFileSync(join(__dirname, '../packs/performance/onehr/yearend-final-result.ts'), 'utf8');
  expect(src.split(from).length - 1, from).toBe(1);
  const js = ts.transpileModule(src.replace(from, to), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const known: Record<string, unknown> = { './yearend-super-gate': gate, 'drizzle-orm': drizzle, '../../../db/onehr-yearend-schema': y, './core-bands': bands,
    './core-live-result': liveResult, './yearend-live-loader': loader, './yearend-overalls': overallsPure };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, (p: string) => {
    if (!(p in known)) throw new Error(`unexpected import ${p}`);
    return known[p];
  });
  return mod.exports as unknown as typeof final;
}

describe('the gates', () => {
  it('shows the person nothing until this cycle is released, and still freezes it in a pin', async () => {
    await seed({ ...world(), talent_releases: [{ cycle_id: 2, subject_id: 1 }] });
    expect(await both(final)).toEqual([null, IMPORTED]);
    expect((await both(broken('(await released(cycleId, batch)).has(subject.id)', 'true')))[0]).toEqual(IMPORTED);
    expect((await both(broken('eq(t.cycleId, cycleId), inArray(t.subjectId, batch.ids)', 'inArray(t.subjectId, batch.ids)')))[0]).toEqual(IMPORTED);
  });

  it.each([
    ['another source', { source: 'manual' }, "eq(h.source, 'import'),", ''],
    ['an ended row', { ended_at: '2031-01-01 00:00:00' }, 'isNull(h.endedAt)', 'undefined'],
    ['another year', { year: 2030 }, 'eq(h.year, yearEnd), ', ''],
  ])('reads no %s from the history', async (_what, change, from, to) => {
    await seed({ ...world(), talent_status_history: [{ ...HISTORY, subject_id: 1, ...change }] });
    expect(await both(final)).toEqual([null, null]);
    expect(await both(broken(from, to))).toEqual([IMPORTED, IMPORTED]);
  });

  it('does not query the history on a Mid-Year cycle', async () => {
    await seed(world(1, 1));
    const count = async (mod: typeof final): Promise<number> => {
      const n = { statements: 0 };
      await withTenant(ctx, async (tx) => { await make(counted(tx, n), mod).results.talentStatus(subject, 1); });
      return n.statements;
    };
    expect(await both(final)).toEqual([null, null]);
    // the Year-End path asks two more: the super-admin check and the history itself
    expect(await count(final)).toBe(await count(broken('const yearEnd = half === 2 && year', 'const yearEnd = half === 1 && year')) - 2);
    // the pins are read in either half, so another admin is refused in a Mid-Year too
    await expect(both(final, hr)).rejects.toThrow('the live results can be read by the tenant-wide super admin only');
  });

  it("reads nothing of another tenant's, by the query and by row security", async () => {
    await seed({ ...world(), talent_status_history: [] });
    await seed({ talent_status_history: [{ ...HISTORY, subject_id: 1 }] }, other.tenantId);
    expect(await both(final)).toEqual([null, null]);
    // the owner connection passes row security, so only the query's own tenant filter is left
    const asOwner = (mod: typeof final): Promise<unknown> => ownerAsSuper((tx) => make(tx, mod).results.talentStatus(subject, 1));
    expect(await asOwner(final)).toBeNull();
    expect(await asOwner(broken('eq(h.tenantId, tenantId), ', ''))).toEqual(IMPORTED);
    await withTenant(employee, async (tx) => { expect(await tx.select().from(y.onehrYeTalentHistory)).toEqual([]); });
    await withTenant(other, async (tx) => { expect((await tx.select().from(y.onehrYeTalentHistory)).length).toBe(1); });
  });

  it('gives the history to the super admin only', async () => {
    await seed(world());
    const rows = (as: SessionContext): Promise<number> => withTenant(as, async (tx) => (await tx.select().from(y.onehrYeTalentHistory)).length);
    expect([await rows(ctx), await rows(hr)]).toEqual([1, 0]);
    await expect(both(final, hr)).rejects.toThrow(/super admin only/);
  });

  it('takes a release back in the same request', async () => {
    const run = async (mod: typeof final): Promise<unknown[]> => {
      await truncateYearend();
      await seed({ ...world(), talent_releases: [] });
      return withTenant(ctx, async (tx) => {
        const { store, results } = make(tx, mod);
        const seen = async (): Promise<boolean> => (await results.talentStatusFor(subject, 1)) !== null;
        const out = [await seen()];
        await store.insertEmployeeRelease('talent', 1, 1, 1);
        out.push(await seen());
        await store.deleteEmployeeReleases('talent', 1, [1]);
        out.push(await seen());
        return out;
      });
    };
    expect(await run(final)).toEqual([false, true, false]);
    expect(await run(broken('batch.released?.at !== at', '!batch.released'))).not.toEqual([false, true, false]);
  });
});

describe('a talent pin', () => {
  const PIN = { name: 'Solid Core', slug: 'solid-core', perf: 'ME', pot: 'Medium' };
  const pinned = (detail = JSON.stringify(PIN)): World => ({ ...world(), result_pins: [{ cycle_id: 1, subject_id: 1, kind: 'talent', stage: 'Final', detail }] });

  it('is what is shown, unless the pin is skipped or cannot be read', async () => {
    await seed(pinned());
    expect(await both(final)).toEqual([PIN, PIN]);
    await withTenant(ctx, async (tx) => { expect(await make(tx).results.unreleasedTalentStatus(subject, 1, false)).toEqual(IMPORTED); });
    expect(await both(broken("=== 'talent')?.detail", "=== 'pot')?.detail"))).toEqual([IMPORTED, IMPORTED]);
    await truncateYearend();
    await seed(pinned('{not json'));
    expect(await both(final)).toEqual([IMPORTED, IMPORTED]);
  });

  async function rewritten(mod: typeof final): Promise<unknown[]> {
    await truncateYearend();
    await seed(pinned());
    return withTenant(ctx, async (tx) => {
      const { store, results } = make(tx, mod);
      const before = await results.talentStatus(subject, 1);
      await store.updatePin(1, 1, 'talent', null, 'Final', JSON.stringify({ ...PIN, name: 'Super Star' }));
      return [(before as { name: string }).name, (await results.talentStatus(subject, 1) as { name: string }).name];
    });
  }
  it('written during the request is read from the store', async () => {
    expect(await rewritten(final)).toEqual(['Solid Core', 'Super Star']);
    expect(await rewritten(broken("(await store.pin(cycleId, subject.id, 'talent'))?.detail ?? null", 'null'))).not.toEqual(['Solid Core', 'Super Star']);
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
  async function count(mod: typeof final, n: number): Promise<number> {
    await truncateYearend();
    await seed(world(n));
    const seen = { statements: 0 };
    await withTenant(ctx, async (tx) => {
      const { results } = make(counted(tx, seen), mod);
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      await results.prime(1, ids);
      for (const id of ids) {
        expect(await results.talentStatusFor({ id } as never, 1)).toEqual(IMPORTED);
        expect(await results.talentStatus({ id } as never, 1)).toEqual(IMPORTED);
      }
    });
    return seen.statements;
  }
  it('is the same for 10 people and 500', async () => {
    expect(await count(final, 500)).toBe(await count(final, 10));
  }, 120_000);
  it('would grow if the history were read for each person', async () => {
    const each = broken('if (!batch.history) {', 'if (batch.history !== null) {');
    expect(await count(each, 20)).toBeGreaterThan(await count(each, 10));
  }, 120_000);
});

/** Read as the database owner, so only the query's own tenant filter stands between the two tenants. */
const asOwner = (mod: typeof final) => ({
  talentStatusFor: (who: typeof subject, cycleId: number): Promise<unknown> =>
    ownerAsSuper((tx) => make(tx, mod).results.talentStatusFor(who, cycleId)),
});

describe('the filters no other test reaches', () => {
  it('does not take another tenant\'s release as its own', async () => {
    await seed({ ...world(), talent_releases: [] });
    await seed({ talent_releases: [{ cycle_id: 1, subject_id: 1 }] }, other.tenantId);
    expect(await asOwner(final).talentStatusFor(subject, 1)).toBeNull();
    expect(await asOwner(broken('eq(t.tenantId, tenantId), ', '')).talentStatusFor(subject, 1)).toEqual(IMPORTED);
  });

  it('does not take another tenant\'s cycle as its own', async () => {
    await seed({ cycles: [{ id: 1, year: 2030, half: 2 }] }, other.tenantId);
    await seed(world());
    expect(await asOwner(final).talentStatusFor(subject, 1)).toEqual(IMPORTED);
    expect(await asOwner(broken('and(eq(c.tenantId, tenantId), eq(c.id, cycleId))', 'eq(c.id, cycleId)'))
      .talentStatusFor(subject, 1)).not.toEqual(IMPORTED);
  });

  it('reads again after invalidate with no ids', async () => {
    await seed(world());
    const again = (mod: typeof final) => withTenant(ctx, async (tx) => {
      const { results } = make(tx, mod);
      expect(await results.talentStatus(subject, 1)).toEqual(IMPORTED);
      await owner.db.execute(drizzle.sql`update onehr_ye_talent_history set ended_at = now()`);
      results.invalidate(1);
      const after = await results.talentStatus(subject, 1);
      await owner.db.execute(drizzle.sql`update onehr_ye_talent_history set ended_at = null`);
      return after;
    });
    expect(await again(final)).toBeNull();
    expect(await again(broken('if (!subjectIds) cycles.delete(cycleId);', 'if (!subjectIds) return;'))).toEqual(IMPORTED);
  });
});
