// Year-End loader step 5: OneHR's BU tier for people with several calibrators, the 5h worlds read back through the real tables.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import { buCameIn, buCalTag, buEqualWeights, buPanelCall, buWeightsFor, type BuPart } from '../packs/performance/onehr/yearend-bu-panel';
import { loadBuPanels, type BuPanelRows } from '../packs/performance/onehr/yearend-bu-panel-loader';
import type { BandSnapshot } from '../packs/performance/onehr/core-bands';
import { adminCtx, closeAll, seedBase } from './harness';
import { openYearend, closeYearend, load, superCtx, truncateYearend } from './support/yearend-release-db';

interface Came { subject_id: number; axis: string; band: string | null }
interface Call { band: string; note: string; lockedAt: string | null; lockedBy: number | null }
interface Side { parts: BuPart[]; given: Call | null; derived: Call | null; asked: { subject: number; axis: string; skip: string[] }[] }
interface Result {
  id: string; world: Record<string, Record<string, unknown>[]>; subjects: number[];
  expected: Record<string, { groups: number[]; weights: Record<string, number>; buShared: boolean; buScopeKey: string; hodHasRole: boolean; pm: Side; pot: Side }>;
}
const fixture = JSON.parse(readFileSync(join(__dirname, '../scripts/onehr-parity/fixtures/yearend-5h-8665da59.json'), 'utf8')) as { results: Result[] };

let ctx: SessionContext;
let other: SessionContext;
beforeAll(async () => { await openYearend(); ctx = await superCtx(await seedBase()); other = await superCtx(await seedBase()); });
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

async function seed(tenantId: string, world: Result['world']): Promise<void> {
  for (const [name, rows] of Object.entries(world)) await load(tenantId, name, rows);
}
const read = (ids: number[], as = ctx, tenantId = as.tenantId): Promise<Map<number, BuPanelRows>> =>
  withTenant(as, (tx) => loadBuPanels(tx, tenantId, 1, ids));
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('the BU tier answers as OneHR does', () => {
  it('has every 5h case', () => { expect(fixture.results.length).toBe(7); });

  it.each(fixture.results.map((r) => [r.id, r] as const))('%s', async (_id, r) => {
    await seed(ctx.tenantId, r.world);
    const rows = await read(r.subjects);
    const came = (r.world.came ?? []) as unknown as Came[];
    for (const [sid, want] of Object.entries(r.expected)) {
      const got = rows.get(Number(sid))!;
      expect([sid, got.groupIds, got.buShared, got.buScopeKey, got.hodHasRole])
        .toEqual([sid, want.groups, want.buShared, want.buScopeKey, want.hodHasRole]);
      for (const axis of ['pm', 'pot'] as const) {
        const side = want[axis];
        expect([sid, axis, plain(got[axis])]).toEqual([sid, axis, side.parts]);
        expect(Object.fromEntries(got[axis].map((p) => [p.gid, p.weight]))).toEqual(want.weights);
        expect([sid, axis, buPanelCall(got[axis], axis, () => (axis === 'pm' ? 'AE' : 'High'))]).toEqual([sid, axis, side.given]);
        let asked = 0;
        const derived = buPanelCall(got[axis], axis, () => {
          asked += 1;
          return came.find((c) => c.subject_id === Number(sid) && c.axis === axis)?.band ?? null;
        });
        expect([sid, axis, derived]).toEqual([sid, axis, side.derived]);
        expect([sid, axis, asked]).toEqual([sid, axis, side.asked.length]);
      }
    }
  });

  it("never reads another tenant's rows", async () => {
    const r = fixture.results[0]!;
    await seed(other.tenantId, r.world);
    expect((await read(r.subjects)).size).toBe(0);
    await expect(read(r.subjects, ctx, other.tenantId)).rejects.toThrow('the BU calibration can be read by the tenant-wide super admin only');
    expect((await read(r.subjects, other)).size).toBe(r.subjects.length);
    // the same ids on this tenant, with no groups of its own, take nothing from the other's
    await load(ctx.tenantId, 'users', r.subjects.map((id) => ({ id, business_group: 'G', company: 'C' })));
    for (const row of (await read(r.subjects)).values()) expect([row.groupIds, row.pm, row.pot]).toEqual([[], [], []]);
  });

  it('refuses an hr_admin by name, asked for nobody too', async () => {
    const hr = adminCtx({ tenantId: ctx.tenantId } as never);
    for (const ids of [[1], []]) await expect(read(ids, hr)).rejects.toThrow('the BU calibration can be read by the tenant-wide super admin only');
  });

  it('asks the same number of queries for 10 and for 500 people', async () => {
    const people = Array.from({ length: 500 }, (_, i) => i + 1);
    await load(ctx.tenantId, 'users', people.map((id) => ({ id, business_group: 'G', company: 'C', department: 'D' })));
    await load(ctx.tenantId, 'calib_bu_groups', [{ id: 1, business_group: 'G', company: 'C', name: 'One', calibrator_id: 1, active: 1 }]);
    await load(ctx.tenantId, 'calib_bu_group_units', [{ group_id: 1, business_group: 'G', company: 'C', department: 'D' }]);
    const count = (ids: number[]) => withTenant(ctx, async (tx) => {
      let queries = 0;
      const counted = new Proxy(tx, { get: (o, key) => {
        const v: unknown = Reflect.get(o, key);
        if (key === 'select') queries += 1;
        return typeof v === 'function' ? v.bind(o) : v;
      } });
      const rows = await loadBuPanels(counted, ctx.tenantId, 1, ids);
      return { queries, size: rows.size, last: rows.get(ids.at(-1)!)?.groupIds };
    });
    const ten = await count(people.slice(0, 10)), all = await count(people);
    expect([ten.size, all.size]).toEqual([10, 500]);
    expect(all.last).toEqual([1]);
    expect(all.queries).toBe(ten.queries);
    expect(all.queries).toBe(13);
  });
});

describe('the guards on their own', () => {
  const part = (over: Partial<BuPart>): BuPart => ({
    gid: 1, key: 'grp:1', who: 'A', title: '', tag: 'A', weight: 50, band: 'ME', locked: true, note: '',
    locked_at: '2026-12-01 10:00:00', locked_by: 1, gp: false, ...over,
  });

  it('says nothing until a calibrator has locked, and never counts an unlocked band', () => {
    expect(buPanelCall([part({ locked: false, band: 'OU' })], 'pm', () => 'OU')).toBeNull();
    expect(buPanelCall([part({ band: 'ME' }), part({ gid: 2, locked: false, band: 'OU' })], 'pm', () => 'OU')?.band).toBe('ME');
  });
  it('asks what they came in with only when a locked calibrator moved nothing', () => {
    let asked = 0;
    buPanelCall([part({}), part({ gid: 2, band: null, locked: false })], 'pm', () => { asked += 1; return 'OU'; });
    expect(asked).toBe(0);
    buPanelCall([part({ band: null })], 'pm', () => { asked += 1; return 'OU'; });
    expect(asked).toBe(1);
  });
  it('takes the latest lock, the first of a tie, and the notes of the locked only', () => {
    const got = buPanelCall([
      part({ who: 'A', note: 'one', locked_by: 1 }), part({ who: 'B', locked_by: 2 }),
      part({ who: 'C', note: 'hidden', locked: false, locked_at: '2026-12-09 10:00:00', locked_by: 3 }),
    ], 'pm', () => null);
    expect(got).toEqual({ band: 'ME', note: 'A: one', lockedAt: '2026-12-01 10:00:00', lockedBy: 1 });
  });
  it('uses a saved split only when it is whole', () => {
    const groups = [{ id: 1, panel_id: 9 }, { id: 2, panel_id: 9 }];
    const split = (a: number, b: number, active = 1) => [...buWeightsFor(groups, [{ id: 9, active }],
      [{ panelId: 9, combo: '1,2', groupId: 1, weight: a }, { panelId: 9, combo: '1,2', groupId: 2, weight: b }]).values()];
    expect(split(70, 30)).toEqual([70, 30]);
    expect(split(70, 29)).toEqual([50, 50]);
    expect(split(100, 0)).toEqual([50, 50]);
    expect(split(70, 30, 0)).toEqual([50, 50]);
    expect([...buEqualWeights([3, 1, 2])]).toEqual([[1, 34], [2, 33], [3, 33]]);
  });
  it('tags a Chief by initials, anyone else by name', () => {
    expect(buCalTag('GROUP CHIEF FINANCIAL OFFICER', 'Ann')).toBe('CFO');
    expect(buCalTag('Finance Manager', 'Ann')).toBe('Ann');
    expect(buCalTag('Chief', 'Ann')).toBe('Ann');
  });
  it('asks the came-in band without the BU tier or anything above it', () => {
    const lock = (tier: string, scopeKey: string, band: string) => ({ tier, scopeKey, lockedAt: '2026-12-01 10:00:00', adjustment: { band, justification: null } });
    const snapshot = {
      cycle: { midYear: false },
      subject: { id: 1, businessGroup: 'G', company: 'C', hodId: null, buScopeKey: 'C', buShared: false, groupId: null, groupMode: null, hodHasRole: false },
      released: {}, pins: {}, groupPersonLocked: false, buLocks: [], latePin: null, lmOverall: null, chairBand: null, buPanel: null,
      sessions: [lock('super', 'ALL', 'OU'), lock('bgceo', 'G', 'OU'), lock('buceo', 'C', 'OU')],
    } as unknown as BandSnapshot;
    expect(buCameIn('pm', snapshot, 'ME', { hasPotential: true, raw360: null })).toBe('ME');
    expect(buCameIn('pot', snapshot, null, { hasPotential: true, raw360: { band: 'Mid', scoreValid: true } as never })).toBe('Mid');
  });
});
