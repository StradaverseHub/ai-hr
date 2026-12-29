// Year-End step 6b-ii: `final_result` over the loaded live rows, as the release ports call it; each 6b world answers as
// OneHR 1b5dee4a does.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as drizzle from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import ts from 'typescript';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as bands from '../packs/performance/onehr/core-bands';
import * as live from '../packs/performance/onehr/core-live-result';
import { properName } from '../packs/performance/onehr/source-guards';
import * as final from '../packs/performance/onehr/yearend-final-result';
import * as loader from '../packs/performance/onehr/yearend-live-loader';
import * as overalls from '../packs/performance/onehr/yearend-overalls';
import * as gate from '../packs/performance/onehr/yearend-super-gate';
import * as y from '../db/onehr-yearend-schema';
import { resultRepin, resultRepinMany, type RepinHooks } from '../packs/performance/onehr/yearend-result-pin-service';
import * as core from '../packs/performance/onehr/core-live-result';
import { createYearendReleaseStore } from '../packs/performance/onehr/yearend-release-store';
import { adminCtx, closeAll, seedBase } from './harness';
import { openYearend, closeYearend, load, superCtx, truncateYearend, type WorldRow } from './support/yearend-release-db';

type World = Record<string, WorldRow[]>;
type Asked = 'pm' | 'pot' | 'pmNoPin' | 'potNoPin' | 'pmOver' | 'pmNoOver';
interface Case { id: string; uid: number; chair: boolean; world: World; direct: Record<Asked, unknown> }
const cases = (JSON.parse(readFileSync(join(__dirname, '../scripts/onehr-parity/fixtures/yearend-6b-1b5dee4a.json'), 'utf8')) as { cases: Case[] }).cases;

let ctx: SessionContext;
beforeAll(async () => { await openYearend(); ctx = await superCtx(await seedBase()); });
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

async function seed(world: World): Promise<void> {
  for (const [name, rows] of Object.entries(world)) await load(ctx.tenantId, name, name === 'cycles' ? rows.map((r) => ({ name: 'Cycle A', ...r })) : rows);
}
const names = { properName: (v: string) => properName(v), displayCompany: (_bg: string, company: string) => (company ? String(properName(company)) : company) } as unknown as loader.LiveLoaderDeps['names'];
function deps(c: Pick<Case, 'chair' | 'world'>, pot360Calls: number[][] = []): loader.LiveLoaderDeps {
  const lm = new Map((c.world.lm_overall ?? []).map((r) => [r.subject_id as number, { label: (r.label ?? null) as string | null }]));
  return {
    names, env: { ONEHR_CHAIR: c.chair ? '1' : undefined },
    overalls: async () => lm as never,
    pot360: async (_cycle, ids) => {
      pot360Calls.push([...ids]);
      return (c.world.pot360 ?? []).filter((r) => ids.includes(r.subject_id as number))
        .map((r) => ({ subjectId: r.subject_id as number, band: (r.band ?? null) as string | null, scoreValid: Boolean(r.score_valid) })) as never;
    },
  };
}
const make = (mod: typeof final, tx: Tx, c: Pick<Case, 'chair' | 'world'>, calls?: number[][]) => {
  const store = createYearendReleaseStore(tx, ctx.tenantId);
  return { store, results: mod.createYearendFinalResults(tx, ctx.tenantId, deps(c, calls), store) };
};
/** The six ways the release ports ask. */
function ask(mod: typeof final, c: Case): Promise<Record<Asked, unknown>> {
  return withTenant(ctx, async (tx) => {
    const { results } = make(mod, tx, c);
    const s = { id: c.uid } as never;
    const over = new Map([[c.uid, { label: 'BE' }]]);
    return {
      pm: await results.finalResult(s, 1, 'pm', true, undefined), pot: await results.finalResult(s, 1, 'pot', true, undefined),
      pmNoPin: await results.finalResult(s, 1, 'pm', false, undefined), potNoPin: await results.finalResult(s, 1, 'pot', false, undefined),
      pmOver: await results.finalResult(s, 1, 'pm', true, over), pmNoOver: await results.finalResult(s, 1, 'pm', true, new Map()),
    };
  });
}

describe('finalResult over the loaded rows answers as OneHR does', () => {
  it('has every 6b case', () => { expect(cases.length).toBe(28); });

  it.each(cases.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    await seed(c.world);
    expect(await ask(final, c)).toEqual(c.direct);
  });

  it('answers null with no cycle, no person or an unknown person', async () => {
    await seed({ cycles: [{ id: 1, half: 2 }], users: [{ id: 1 }] });
    await withTenant(ctx, async (tx) => {
      const { results } = make(final, tx, { chair: false, world: {} });
      expect(await results.finalResult(null, 1, 'pm', true, undefined)).toBeNull();
      expect(await results.finalResult({ id: 1 } as never, 0, 'pm', true, undefined)).toBeNull();
      expect(await results.finalResult({ id: 9 } as never, 1, 'pm', true, undefined)).toBeNull();
    });
  });
});

const PLACED = { business_group: 'Group A', company: 'Unit 1', hod_id: null, group_id: null };
const blank: World = { cycles: [{ id: 1, half: 2 }], users: [{ id: 1, business_group: 'Group A', company: 'Unit 1' }] };

/** A pin written, changed and removed by this request's own store, read back through the same cache. */
function pinned(mod: typeof final): Promise<unknown[]> {
  return withTenant(ctx, async (tx) => {
    const { store, results } = make(mod, tx, { chair: false, world: blank });
    const read = async (usePin = true) => (await results.finalResult({ id: 1 } as never, 1, 'pm', usePin, undefined))?.band ?? null;
    const out: unknown[] = [await read()];
    await store.insertPin(1, 1, 'pm', 'BE', 'Final', PLACED, '{}');
    out.push(await read(), await read(false));
    await store.updatePin(1, 1, 'pm', 'EE', 'Final', '{}');
    out.push(await read());
    await store.deleteUnreleasedPins(1, 'pm', [1]);
    out.push(await read());
    return out;
  });
}

describe('who may ask', () => {
  // half 1 is a Mid-Year, half 2 a Year-End
  it.each([1, 2])('refuses an hr_admin by name in half %i, never a live band in place of a pin', async (half) => {
    await seed({ ...blank, cycles: [{ id: 1, half }] });
    await withTenant(ctx, (tx) => createYearendReleaseStore(tx, ctx.tenantId).insertPin(1, 1, 'pm', 'BE', 'Final', PLACED, '{}'));
    const hr = adminCtx({ tenantId: ctx.tenantId } as never);
    await expect(withTenant(hr, (tx) => make(final, tx, { chair: false, world: {} }).results.finalResult({ id: 1 } as never, 1, 'pm', true, undefined)))
      .rejects.toThrow('the live results can be read by the tenant-wide super admin only');
  });
});

describe('the per-request cache', () => {
  it('picks up pins written, changed and removed in the same request', async () => {
    await seed(blank);
    const [before, pin, noPin, changed, removed] = await pinned(final);
    expect([pin, noPin, changed, removed]).toEqual(['BE', before, 'EE', before]);
    expect(before).not.toBe('BE');
    expect(before).not.toBe('EE');
  });

  const people = (n: number): World => ({
    cycles: [{ id: 1, half: 2 }],
    users: Array.from({ length: n }, (_, i) => ({ id: i + 1, business_group: 'Group A', company: `Unit ${i % 5}`, hod_id: (i % 9) + 1, department: 'Dept A' })),
  });
  const count = async (mod: typeof final, n: number) => {
    await truncateYearend();
    await seed(people(n));
    const q = { statements: 0 };
    const calls: number[][] = [];
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    return withTenant(ctx, async (tx) => {
      const { results } = make(mod, counted(tx, q), { chair: false, world: {} }, calls);
      await results.prime(1, ids);
      const primed = q.statements;
      for (const id of ids) {
        for (const kind of ['pm', 'pot'] as const) await results.finalResult({ id } as never, 1, kind, true, undefined);
      }
      await results.prime(1, ids);
      return { primed, after: q.statements - primed, batches: calls.map((c) => c.length) };
    });
  };

  it('reads 10 and 500 people with the same statements, once', async () => {
    const small = await count(final, 10);
    const large = await count(final, 500);
    console.log(`final-result statements: ${small.primed}/${large.primed} to prime, ${small.after}/${large.after} after (10/500 people)`);
    expect(large.primed).toBe(small.primed);
    expect([small.after, large.after]).toEqual([0, 0]);
    expect([small.batches, large.batches]).toEqual([[10], [500]]);
  }, 120_000);

  it('loads only who is new in a later batch', async () => {
    await seed(people(3));
    const calls: number[][] = [];
    await withTenant(ctx, async (tx) => {
      const { results } = make(final, tx, { chair: false, world: {} }, calls);
      await results.prime(1, [1, 2]);
      await results.prime(1, [2, 3, 3]);
    });
    expect(calls).toEqual([[1, 2], [3]]);
  });
});

/** A band read, pinned, then changed by a band writer and re-pinned, all through one cache. */
async function repinned(mod: typeof final, ids: number[], many = false) {
  const lm = new Map(ids.map((id) => [id, { label: 'BE' as string | null }]));
  const calls: number[][] = [];
  await truncateYearend();
  await seed({ cycles: [{ id: 1, half: 2 }], users: ids.map((id) => ({ id, business_group: 'Group A', company: 'Unit 1' })) });
  return withTenant(ctx, async (tx) => {
    const store = createYearendReleaseStore(tx, ctx.tenantId);
    const results = mod.createYearendFinalResults(tx, ctx.tenantId, { ...deps({ chair: false, world: {} }, calls), overalls: async () => lm as never }, store);
    const hooks: RepinHooks & { prime: typeof results.prime } = { ...results, ratingRefresh: async () => {}, warn: () => {} };
    await results.prime(1, ids);
    const before = (await results.finalResult({ id: ids[0] } as never, 1, 'pm', false, undefined))?.band;
    for (const id of ids) {
      await store.insertPin(1, id, 'pm', before!, 'Final', PLACED, '{}');
      lm.set(id, { label: 'EE' });
    }
    const subjects = ids.map((id) => ({ id }) as never);
    calls.length = 0;
    if (many) await resultRepinMany(store, hooks, 1, subjects, ['pm']);
    else await resultRepin(store, hooks, 1, subjects[0], ['pm']);
    return { before, pin: (await store.pin(1, ids[0], 'pm'))?.band, batches: calls };
  });
}

describe('a re-pin after a band writer', () => {
  it('reads the person again, so the pin takes the new band', async () => {
    const { before, pin } = await repinned(final, [1]);
    expect([before, pin]).toEqual(['BE', 'EE']);
  });

  it('reads a scope again in one batch', async () => {
    const { pin, batches } = await repinned(final, [1, 2, 3], true);
    expect(pin).toBe('EE');
    expect(batches).toEqual([[1, 2, 3]]);
  });

  it('would keep the old band without invalidate', async () => {
    const { pin } = await repinned(broken('else for (const id of subjectIds)', 'else if (!store) for (const id of subjectIds)'), [1]);
    expect(pin).toBe('BE');
  });
});

describe("a late pin's lock check", () => {
  const rows = (lmLabel: string | null, holdsOverall?: { subjectId: number; label: string }[]) => ({
    cycle: { id: 1, midYear: false, hasPotential: false },
    people: [{ id: 1, businessGroup: 'Group A', company: 'Unit 1', hodId: null, buScopeKey: 'Group A', buShared: true, hodHasRole: false }],
    groups: [], releases: [], pins: [], sessions: [], adjustments: [], groupLocks: [], buLocks: [], chairLocks: [], buPanels: [], pot360: [],
    lmOverall: [{ subjectId: 1, label: lmLabel }], holdsOverall,
    latePins: [{ subjectId: 1, axis: 'pm', band: 'EE', locks: JSON.stringify({ buceo: '2026-01-02' }) }],
    buParts: ['pm', 'pot'].map((axis) => ({ subjectId: 1, axis, parts: [{ locked: true, locked_at: '2026-01-02', band: null, note: '', weight: 100 }] })),
  }) as unknown as core.LiveRows;
  const holds = (r: core.LiveRows) => core.liveSnapshots(r, false).get('1')!.pm.latePin?.holds;

  it("reads the loaded overall, not the caller's", () => {
    expect(holds(rows('BE'))).toBe(true);
    expect(holds(rows(null))).toBe(false);
    expect(holds(rows(null, [{ subjectId: 1, label: 'BE' }]))).toBe(true);
  });
  it('the service passes the loaded overall when the caller brings their own', async () => {
    const band = (from: string, to: string, loaded: string | null) => withTenant(ctx, async (tx) => {
      const mod = broken(from, to, { './yearend-live-loader': { loadLiveRows: async () => rows(loaded) } });
      const c = { chair: false, world: {} };
      return ((await make(mod, tx, c).results.finalResult({ id: 1 } as never, 1, 'pm', true, new Map())) as { band: string | null } | null)?.band;
    });
    const line = 'holdsOverall: batch.rows.lmOverall';
    expect(await band(line, line, 'BE')).toBe('EE'); // the late pin holds
    expect(await band(line, line, null)).not.toBe('EE');
    expect(await band(line, 'holdsOverall: undefined', 'BE')).not.toBe('EE');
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

/** The module with one line changed. */
function broken(from: string, to: string, swap: Record<string, unknown> = {}): typeof final {
  const src = readFileSync(join(__dirname, '../packs/performance/onehr/yearend-final-result.ts'), 'utf8');
  expect(src.split(from).length - 1, from).toBe(1);
  const js = ts.transpileModule(src.replace(from, to), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const known: Record<string, unknown> = { './yearend-super-gate': gate, 'drizzle-orm': drizzle, './core-bands': bands, './core-live-result': live, './yearend-live-loader': loader,
    './yearend-overalls': overalls, '../../../db/onehr-yearend-schema': y, ...swap };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, (p: string) => {
    if (!(p in known)) throw new Error(`unexpected import ${p}`);
    return known[p];
  });
  return mod.exports as unknown as typeof final;
}

describe('each guard is needed', () => {
  /** True when some case answers differently. */
  async function drifts(mod: typeof final): Promise<boolean> {
    for (const c of cases) {
      await truncateYearend();
      await seed(c.world);
      if (JSON.stringify(sorted(await ask(mod, c))) !== JSON.stringify(sorted(c.direct))) return true;
    }
    return false;
  }
  const sorted = (v: unknown): unknown => (v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v);

  it('the unchanged copy passes', async () => { expect(await drifts(broken('A fresh object', 'A fresh object'))).toBe(false); }, 120_000);
  it('usePin off drops the pins', async () => { expect(await drifts(broken('snap = { ...snap, pins: {} };', 'snap = { ...snap };'))).toBe(true); }, 120_000);
  it("the caller's overalls are read", async () => {
    expect(await drifts(broken("kind === 'pm' && ovMap ? under(batch, ovMap) : batch.live", 'batch.live'))).toBe(true);
  }, 120_000);
  it('a written pin is read from the store', async () => {
    await seed(blank);
    const [before, pin] = await pinned(broken('} else if (store.wrotePins(cycleId)) {', '} else if (!store) {'));
    expect(pin).toBe(before);
  });
  /** A pin that was there when the rows were loaded and is removed by this request. */
  async function removed(mod: typeof final): Promise<unknown[]> {
    await truncateYearend();
    await seed({ ...blank, result_pins: [{ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'BE', stage: 'Final' }] });
    return withTenant(ctx, async (tx) => {
      const { store, results } = make(mod, tx, { chair: false, world: {} });
      const read = async () => (await results.finalResult({ id: 1 } as never, 1, 'pm', true, undefined))?.band ?? null;
      const before = await read();
      await store.deleteUnreleasedPins(1, 'pm', [1]);
      return [before, await read()];
    });
  }
  it('a changed pin is read as changed, with nothing else written first', async () => {
    await seed({ ...blank, result_pins: [{ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'BE', stage: 'Final' }] });
    await withTenant(ctx, async (tx) => {
      const { store, results } = make(final, tx, { chair: false, world: {} });
      const read = async () => (await results.finalResult({ id: 1 } as never, 1, 'pm', true, undefined))?.band;
      expect(await read()).toBe('BE');
      await store.updatePin(1, 1, 'pm', 'EE', 'Final', '{}');
      expect(await read()).toBe('EE');
    });
  });
  it('a removed pin does not come back from the loaded rows', async () => {
    const [before, after] = await removed(final);
    expect(before).toBe('BE');
    expect(after).not.toBe('BE');
    expect(await removed(broken(' : {} };\n      }', ' : snap.pins };\n      }'))).toEqual(['BE', 'BE']);
  });
  it('only missing people are loaded', async () => {
    expect((await count2(broken('.filter((id) => !held.has(id))', ''))).length).toBe(2);
  });
  async function count2(mod: typeof final): Promise<number[][]> {
    await seed(blank);
    const calls: number[][] = [];
    await withTenant(ctx, async (tx) => {
      const { results } = make(mod, tx, { chair: false, world: {} }, calls);
      await results.prime(1, [1]);
      await results.prime(1, [1]);
    });
    return calls;
  }
});
