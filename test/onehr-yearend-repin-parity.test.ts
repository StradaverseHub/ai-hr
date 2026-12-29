import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, withTenant, type SessionContext } from '../db/client';
import * as y from '../db/onehr-yearend-schema';
import { drainRepinQueue, enqueueRepin, type RepinDrainDeps } from '../packs/performance/onehr/yearend-repin-queue';
import { repinAxes, repinScopeWide } from '../packs/performance/onehr/yearend-result-pin-service';
import { properName } from '../packs/performance/onehr/source-guards';
import fixture from '../scripts/onehr-parity/fixtures/yearend-8d-1b5dee4a.json';
import { adminCtx, closeAll, createAppUser, owner, seedBase } from './harness';
import { openYearend, calcTestUrl, closeYearend, load, truncateYearend } from './support/yearend-release-db';

// Year-End step 8d against OneHR's own `_result_repin`: ask through the queue as the super admin, drain as the calculation's login over
// the real loaders, and read every pin. Fixture: scripts/onehr-parity/yearend_8d.py. Every value is invented.
interface Pin { band: string | null; stage: string | null; detail: Record<string, unknown> | null }
interface Case {
  id: string; event: string; chair: boolean; world: Record<string, Record<string, unknown>[]>;
  expected: { axes: string[]; scopeWide: boolean; wrote: Record<string, string | null>; pins: Record<string, Pin> };
}
const cases = (fixture as unknown as { cases: Case[] }).cases;
let admin: SessionContext; let boss: SessionContext; let calc: ReturnType<typeof createDb>;

beforeAll(async () => {
  await openYearend();
  const base = await seedBase();
  admin = adminCtx(base);
  boss = { ...admin, userId: await createAppUser(base.tenantId, null, 'super_admin'), roles: ['super_admin'] };
  calc = createDb(calcTestUrl(), { max: 2 });
});
beforeEach(truncateYearend);
afterAll(async () => { await calc?.client.end(); await closeYearend(); await closeAll(); });

const deps = (c: Case): RepinDrainDeps => ({
  withTenant: (ctx, fn) => calc.withTenant(ctx as SessionContext, fn),
  names: { properName: (v) => String(properName(v)), displayCompany: (_bg, company) => String(properName(company)) },
  env: c.chair ? { ONEHR_CHAIR: '1' } : {},
});
async function pinsNow(): Promise<Record<string, Pin>> {
  const p = y.onehrYeResultPin;
  const rows = await owner.db.select().from(p).where(and(eq(p.tenantId, admin.tenantId), eq(p.cycleId, 1), eq(p.subjectId, 1)));
  return Object.fromEntries(rows.map((r) => [r.kind, {
    band: r.band, stage: r.stage, detail: (typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail) as Pin['detail'],
  }]));
}

describe('the drained re-pin against OneHR', () => {
  it('covers what the fixture is for', () => {
    expect(cases.length).toBe(27);
    expect(cases.filter((c) => 'talent' in c.expected.wrote).length).toBeGreaterThan(5);
    expect(cases.filter((c) => !Object.keys(c.expected.wrote).length).length).toBeGreaterThan(4);
  });
  it.each(cases.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(repinAxes(c.event)).toEqual(c.expected.axes);
    if (c.expected.axes.length) expect(repinScopeWide(c.event)).toBe(c.expected.scopeWide);
    for (const [name, rows] of Object.entries(c.world)) {
      if (rows.length) await load(admin.tenantId, name, name === 'cycles' ? rows.map((r) => ({ name: 'Cycle A', is_active: 1, ...r })) : rows);
    }
    const asked = await withTenant(boss, (tx) => enqueueRepin(tx, 1, [1], c.event, null));
    expect(asked).toBe(c.expected.axes.length ? 1 : 0);
    const out = await drainRepinQueue(admin.tenantId, deps(c));
    expect([out.failed, out.corrected]).toEqual([0, Object.keys(c.expected.wrote).length ? 1 : 0]);
    expect(await pinsNow()).toEqual(c.expected.pins);
  });
});
