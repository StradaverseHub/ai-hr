// `pm_final_overalls` through the onehr_ye_* tables: the 5g answers, the resolve and fit adapters, and what each caller does with them.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { groupLockPeople, type GroupLockCtx, type GroupLockHooks } from '../packs/performance/onehr/yearend-calibration-group-service';
import { yearendOverallsPorts } from '../packs/performance/onehr/yearend-overalls-ports';
import { properName } from '../packs/performance/onehr/source-guards';
import { closeAll, seedBase } from './harness';
import { loadCases, loadExpected, type Case } from './support/yearend-5g-world';
import { seed } from './support/yearend-overalls-seed';
import { openYearend, closeYearend, load, superCtx, truncateYearend } from './support/yearend-release-db';

const cases = loadCases();
const expected = loadExpected() as Map<string, { overalls: Record<string, { value: number | null; label: string | null } | null> }>;
let ctx: SessionContext;

beforeAll(async () => { await openYearend(); ctx = await superCtx(await seedBase()); });
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

const namesOf = (c: Case | null) => ({
  properName: (s: string) => properName(s),
  displayCompany: (bg: string, company: string) => (company
    ? (c?.world.org_names ?? []).find((r) => r.business_group === bg && r.company === company)?.name || properName(company)
    : company),
});
const ports = <T>(fn: (p: ReturnType<typeof yearendOverallsPorts>) => Promise<T>, c: Case | null = null, counter?: { n: number }): Promise<T> =>
  withTenant(ctx, (tx) => {
    const seen = counter ? (new Proxy(tx, { get: (t, k) => {
      const v = Reflect.get(t, k) as unknown;
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => { if (k === 'select') counter.n++; return (v as (...x: unknown[]) => unknown).apply(t, a); };
    } }) as Tx) : tx;
    return fn(yearendOverallsPorts(seen, ctx.tenantId, namesOf(c)));
  });

describe('pm_final_overalls on the loader', () => {
  it.each(cases.map((c) => [c.id, c] as const))('%s', async (id, c) => {
    await seed(ctx.tenantId, c.world);
    const cid = c.cycle ?? 1, ids = c.ids ?? [c.uid ?? 1];
    const want = expected.get(id)!.overalls;
    const got = await ports((p) => p.pmFinalOveralls(cid, ids), c);
    expect(JSON.parse(JSON.stringify(Object.fromEntries(got)))).toEqual(want);
    const rated = Object.entries(want).filter(([, o]) => o !== null) as [string, { value: number | null; label: string | null }][];
    expect(Object.fromEntries(await ports((p) => p.resolveOveralls(cid, ids), c))).toEqual(Object.fromEntries(rated.map(([k, o]) => [k, o.label])));
    expect(await ports((p) => p.fitOveralls(cid, ids.map(String)), c))
      .toEqual(Object.fromEntries(rated.filter(([, o]) => o.value != null).map(([k, o]) => [k, o.value])));
  });

  it('the cases cover every branch the adapters split on', () => {
    const all = [...expected.values()].flatMap((e) => Object.values(e.overalls));
    expect(all.filter((o) => o === null).length).toBeGreaterThan(0);
    expect(all.filter((o) => o && o.value === null && o.label !== null).length).toBeGreaterThan(0); // mixed split: a label, no value
    expect(all.filter((o) => o && o.value !== null).length).toBeGreaterThan(0);
  });

  it('asks the same number of queries for 10 and for 500 people, and none for nobody', async () => {
    const people = Array.from({ length: 500 }, (_, i) => i + 1);
    await load(ctx.tenantId, 'users', people.map((id) => ({ id, business_group: 'G', company: 'C', department: 'D' })));
    const counts: number[] = [];
    for (const n of [0, 10, 500]) {
      const counter = { n: 0 };
      const got = await ports((p) => p.pmFinalOveralls(1, people.slice(0, n)), null, counter);
      expect(got.size).toBe(n);
      counts.push(counter.n);
    }
    expect(counts).toEqual([0, 15, 15]);
  });

  it.each([['rule-department', 'pm_cycle_band_rules', 'pm_cycle_band_rule_depts'], ['template-rule', 'pm_band_rules', 'pm_band_rule_depts']])(
    '%s: the last written of two department rows that differ only in spaces wins, as SQLite reads them', async (id, rules, depts) => {
      const c = cases.find((x) => x.id === id)!;
      const cycle = rules === 'pm_cycle_band_rules' ? { cycle_id: 1 } : {};
      const high = { ...cycle, id: 21, min_ua: 0, min_be: 30, min_me: 40, min_ae: 50, min_ou: 90 };
      const low = { ...cycle, id: 22, min_ua: 0, min_be: 50, min_me: 95, min_ae: 110, min_ou: 130 };
      const row = (rule: number, department: string) => ({ rule_id: rule, business_group: 'BGA', company: 'CoA', department });
      for (const [first, last, label] of [[row(21, ' DeptA '), row(22, 'DeptA '), 'BE'], [row(22, 'DeptA '), row(21, ' DeptA '), 'OU']] as const) {
        await truncateYearend();
        const world = { ...c.world, [rules]: [high, low], [depts]: [first, last] } as Case['world'];
        await seed(ctx.tenantId, world);
        expect((await ports((p) => p.resolveOveralls(1, [1]), { ...c, world })).get(1)).toBe(label);
      }
    });
});

describe('the disagreement resolve reads the adapter', () => {
  it('counts someone with an overall but no label as rated, as OneHR does', async () => {
    const lock = async (overalls: GroupLockCtx['overalls']) => {
      const store = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : async () => new Map()) }) as Parameters<typeof groupLockPeople>[0];
      const hooks = { windowClosedGroup: async () => null, incomings: async () => new Map() } as unknown as GroupLockHooks;
      const lctx: GroupLockCtx = { period: { id: 1 }, business_group: 'G', scope_label: 'G', session: { id: 1, locked_at: null } as never, overalls,
        population: [{ id: 2, full_name: 'Test Person', company: 'C' }] };
      const [, skipped] = await groupLockPeople(store, hooks, { id: 1 } as never, lctx, 1, [2]);
      return skipped;
    };
    expect(await lock(new Map([[2, null]]))).toEqual(['Test Person has no band to lock']);
    expect(await lock(new Map())).toEqual(["Test Person's rating isn't final yet"]);
  });
});
