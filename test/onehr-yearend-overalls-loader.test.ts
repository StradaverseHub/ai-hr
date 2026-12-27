// Year-End loader step 2: the 5g cases written into the onehr_ye_* tables, read back by the batched loader, give OneHR's answers.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import { loadOverallRows } from '../packs/performance/onehr/yearend-overalls-loader';
import { finalOveralls, overallData, type OverallRows } from '../packs/performance/onehr/yearend-overalls';
import { properName } from '../packs/performance/onehr/source-guards';
import { adminCtx, closeAll, seedBase } from './harness';
import { openYearend, closeYearend, load, superCtx, truncateYearend } from './support/yearend-release-db';
import { loadCases, loadExpected, type Case } from './support/yearend-5g-world';
import { seed } from './support/yearend-overalls-seed';

const cases = loadCases();
const expected = loadExpected();
let ctx: SessionContext;
let other: SessionContext;

beforeAll(async () => { await openYearend(); ctx = await superCtx(await seedBase()); other = await superCtx(await seedBase()); });
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

const read = (cid: number, ids: number[], as = ctx): Promise<OverallRows> =>
  withTenant(as, (tx) => loadOverallRows(tx, as.tenantId, cid, ids));

async function answer(c: Case): Promise<unknown> {
  const cid = c.cycle ?? 1;
  const ids = c.ids ?? [c.uid ?? 1];
  const data = overallData(await read(cid, ids), {
    properName: (s) => properName(s),
    displayCompany: (bg, company) => (company
      ? (c.world.org_names ?? []).find((r) => r.business_group === bg && r.company === company)?.name || properName(company)
      : company),
  });
  const { overalls, why } = finalOveralls(data, cid, ids);
  return JSON.parse(JSON.stringify({
    overalls: Object.fromEntries(overalls), why: Object.fromEntries(ids.filter((i) => why.has(i)).map((i) => [i, why.get(i)])),
    unsplit: Object.fromEntries(finalOveralls(data, cid, ids, false).overalls),
  }));
}
const part = (id: string): unknown => {
  const e = expected.get(id) as { overalls: unknown; why: unknown; unsplit: unknown };
  return { overalls: e.overalls, why: e.why, unsplit: e.unsplit };
};

describe('the loaded rows answer as OneHR does', () => {
  it('has every 5g case', () => { expect(cases.length).toBe(105); });

  it.each(cases.map((c) => [c.id, c] as const))('%s', async (id, c) => {
    await seed(ctx.tenantId, c.world);
    expect(await answer(c)).toEqual(part(id));
  });

  it("never reads another tenant's rows", async () => {
    const rich = cases.filter((c) => c.world.pm_split_year?.length || c.world.pm_cycle_band_rule_people?.length);
    expect(rich.length).toBeGreaterThan(0);
    for (const c of rich) {
      await truncateYearend();
      await seed(other.tenantId, c.world);
      const got = await read(c.cycle ?? 1, c.ids ?? [c.uid ?? 1]);
      for (const [key, rows] of Object.entries(got)) if (key !== 'cycleIds') expect([c.id, key, rows]).toEqual([c.id, key, []]);
      expect(got.cycleIds).toEqual([c.cycle ?? 1]);
      // the other tenant's id on this session is refused, not answered with nothing
      await expect(withTenant(ctx, (tx) => loadOverallRows(tx, other.tenantId, c.cycle ?? 1, c.ids ?? [c.uid ?? 1]))).rejects.toThrow('the KPI results can be read by the tenant-wide super admin only');
    }
  });

  it('refuses an hr_admin by name, who would otherwise get people with no results', async () => {
    await load(ctx.tenantId, 'users', [{ id: 1, business_group: 'G', company: 'C' }]);
    await expect(read(1, [1], adminCtx({ tenantId: ctx.tenantId } as never))).rejects.toThrow('the KPI results can be read by the tenant-wide super admin only');
  });

  it('asks the same number of queries for 10 and for 500 people, mixed Mid-Years included', async () => {
    const people = Array.from({ length: 500 }, (_, i) => i + 1);
    await load(ctx.tenantId, 'users', people.map((id) => ({ id, business_group: 'G', company: 'C', department: 'D' })));
    await load(ctx.tenantId, 'pm_split_year', people.map((id) => ({
      id, cycle_id: 1, subject_id: id, mid_cycle_id: 2 + (id % 3), weight_mid: 50, weight_ye: 50,
    })));
    await load(ctx.tenantId, 'pm_kpi_targets', people.flatMap((id) => [1, 2 + (id % 3)].map((cycle, n) => ({
      id: id * 2 + n, cycle_id: cycle, subject_id: id, business_group: 'G', weightage: 100, method: 'more', target: 10,
    }))));
    const count = async (ids: number[]): Promise<{ queries: number; rows: OverallRows }> => withTenant(ctx, async (tx) => {
      let queries = 0;
      const counted = new Proxy(tx, { get: (o, key) => {
        if (key === 'select') queries += 1;
        const v = Reflect.get(o, key, o) as unknown;
        return typeof v === 'function' ? v.bind(o) : v;
      } });
      return { rows: await loadOverallRows(counted, ctx.tenantId, 1, ids), queries };
    });
    const ten = await count(people.slice(0, 10)), all = await count(people);
    expect([ten.queries, all.queries]).toEqual([15, 15]);
    expect(ten.rows.targets.length).toBe(20);
    expect(all.rows.targets.length).toBe(1000);
    expect(all.rows.cycleIds.length).toBe(4);
  });

  it("reads a split person's Mid-Year lines only, and no removed split", async () => {
    await load(ctx.tenantId, 'pm_split_year', [
      { id: 1, cycle_id: 1, subject_id: 1, mid_cycle_id: 2, weight_mid: 50, weight_ye: 50 },
      { id: 2, cycle_id: 1, subject_id: 2, mid_cycle_id: 3, weight_mid: 50, weight_ye: 50, removed_at: '2030-01-01 00:00:00' },
    ]);
    await load(ctx.tenantId, 'pm_kpi_targets', [[1, 2, 1], [2, 3, 2], [3, 2, 2], [4, 1, 3]].map(([id, cycle_id, subject_id]) => ({
      id, cycle_id, subject_id, business_group: 'G', weightage: 100, method: 'more', target: 10,
    })));
    const got = await read(1, [1, 2]);
    expect(got.cycleIds).toEqual([1, 2]);
    expect(got.targets.map((r) => r.id)).toEqual([1]);
    expect(got.splits.map((r) => r.subjectId)).toEqual([1]);
  });

  it("hands rows over in OneHR's order, however they were written", async () => {
    const line = { cycle_id: 1, subject_id: 1, business_group: 'G', weightage: 50, method: 'more', target: 10 };
    await load(ctx.tenantId, 'users', [7, 8].map((id) => ({ id })));
    await load(ctx.tenantId, 'pm_kpi_targets', [3, 1, 2].map((id) => ({ ...line, id })));
    await load(ctx.tenantId, 'pm_kpi_target_approvers', [[2, 2, 8], [1, 2, 8], [1, 1, 7]].map(([kpi_target_id, seq, approver_id]) => ({ kpi_target_id, seq, approver_id })));
    await load(ctx.tenantId, 'pm_kpi_approvals', [2, 1].map((seq) => ({ kpi_target_id: 1, seq, action: 'confirm' })));
    await load(ctx.tenantId, 'pm_rating_bands', [['H', 1], ['G', 2], ['G', 1]].map(([business_group, sort_order]) => ({ business_group, sort_order, label: 'ME', min_value: 1 })));
    await load(ctx.tenantId, 'pm_band_rules', [2, 1].map((id) => ({ id, min_ua: 1, min_be: 2, min_me: 3, min_ae: 4, min_ou: 5 })));
    // The departments of a rule: the one numbered later is written first.
    await load(ctx.tenantId, 'pm_cycle_bands', [{ cycle_id: 1, business_group: '', label: 'ME', min_value: 1, sort_order: 1 }]);
    await load(ctx.tenantId, 'pm_cycle_band_rules', [{ id: 1, cycle_id: 1, min_ua: 1, min_be: 2, min_me: 3, min_ae: 4, min_ou: 5 }]);
    const dept = { rule_id: 1, business_group: 'G', company: 'C' };
    for (const name of ['pm_cycle_band_rule_depts', 'pm_band_rule_depts']) await load(ctx.tenantId, name, [['a', 2], ['b', 1]].map(([department, seq]) => ({ ...dept, cycle_id: 1, department, seq })));
    const got = await read(1, [1]);
    expect(got.cycleBandRuleDepts.map((r) => r.department)).toEqual(['b', 'a']);
    expect(got.bandRuleDepts.map((r) => r.department)).toEqual(['b', 'a']);
    expect(got.targets.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(got.approvers.map((r) => [r.targetId, r.seq])).toEqual([[1, 1], [1, 2], [2, 2]]);
    expect(got.approvals.map((r) => r.seq)).toEqual([1, 2]);
    expect(got.ratingBands.map((r) => [r.businessGroup, r.sortOrder])).toEqual([['G', 1], ['G', 2], ['H', 1]]);
    expect(got.bandRules.map((r) => r.id)).toEqual([1, 2]);
  });

  it("reads the latest cycle's band starts for a cycle with none, and not the older ones", async () => {
    await load(ctx.tenantId, 'pm_cycle_bands', [3, 7].map((cycle_id) => ({ cycle_id, business_group: '', label: 'ME', min_value: cycle_id, sort_order: 1 })));
    expect((await read(1, [1])).cycleBands.map((r) => r.cycleId)).toEqual([7]);
    expect((await read(3, [1])).cycleBands.map((r) => r.cycleId)).toEqual([3, 7]);
  });
});
