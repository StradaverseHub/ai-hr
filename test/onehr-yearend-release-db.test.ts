import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as y from '../db/onehr-yearend-schema';
import { getTalentRelease, postRelease, postTalentRelease, type ReleaseExternals, type ReleaseHttpRequest, type ReleaseRouteDeps } from '../packs/performance/onehr/yearend-release-route';
import { createYearendReleaseStore, type YearendReleaseStore } from '../packs/performance/onehr/yearend-release-store';
import { ReleaseAbort } from '../packs/performance/onehr/yearend-result-release-service';
import { inPopulation, populationFacts } from '../packs/performance/onehr/yearend-tbox-round2-read-service';
import { closeAll, owner, seedBase } from './harness';
import { openYearend, closeYearend, load, realReplay, rowsOf, superCtx, truncateYearend, type WorldRow } from './support/yearend-release-db';
import * as w5a from './support/yearend-5a-world';
import * as w5d from './support/yearend-5d-world';
import * as w5e from './support/yearend-5e-world';

// Year-End slice 5c-2(c): the release store and the route over real Postgres, as the app role. What the oracle replay can't see.
const NOW = '2026-12-23 04:00:00';
let ctx: SessionContext; let other: SessionContext;
const inStore = <T,>(fn: (s: YearendReleaseStore) => Promise<T>, as: SessionContext = ctx): Promise<T> =>
  withTenant(as, (tx) => fn(createYearendReleaseStore(tx, as.tenantId, { now: () => NOW })));

beforeAll(async () => {
  await openYearend();
  ctx = await superCtx(await seedBase());
  other = await superCtx(await seedBase());
});
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

const cycle = (id: number, over: WorldRow = {}): WorldRow => ({ id, name: `C${id}`, is_active: 0, ...over });
const person = (id: number, over: WorldRow = {}): WorldRow => ({ id, full_name: `P${String(id).padStart(3, '0')}`, business_group: 'BG1', company: 'Co1', department: 'D1', job_grade: '14', confirmation_date: '2020-01-01', ...over });
const roles = async (): Promise<void> => {
  await load(ctx.tenantId, 'user_roles', [{ id: 1, builtin: 'full' }, { id: 2, builtin: 'basic' }, { id: 3, builtin: null }]);
  await load(ctx.tenantId, 'user_role_modules', [{ role_id: 1, module: 'pm' }, { role_id: 2, module: 'competency' }]);
};

// The oracle's cases (OneHR's own answers) through the real store: 5b the release POSTs, 5d the board rows, 5e the board GET.
describe.each([
  ['5b', () => w5a.loadCases('5b'), () => w5a.loadFixture('5b'), (c: w5a.Case) => w5a.run(c, undefined, realReplay(ctx, c.world.users))],
  ['5d', w5d.loadCases, w5d.loadFixture, (c: w5a.Case) => w5d.run(c, realReplay(ctx))],
  ['5e', w5e.loadCases, w5e.loadFixture, (c: w5a.Case) => w5e.run(c, realReplay(ctx))],
] as const)('oracle %s over Postgres', (_slice, cases, fixture, replay) => {
  const expected = new Map(fixture().results.map((r) => [r.id, r.expected]));
  it.each(cases().map((c) => [c.id, c] as const))('%s', async (id, c) => {
    expect(w5a.norm(await replay(c))).toEqual(w5a.norm(expected.get(id)));
  });
});

describe('counts', () => {
  it('counts only submitted, not archived, ratings of the cycle', async () => {
    const a = (cycle_id: number, subject_id: number, assessor_id: number, status: string, archived = 0): WorldRow => ({ cycle_id, subject_id, assessor_id, status, archived });
    await load(ctx.tenantId, 'assignments', [a(1, 10, 1, 'submitted'), a(1, 10, 2, 'submitted'), a(1, 10, 3, 'pending'), a(1, 10, 4, 'submitted', 1), a(2, 10, 5, 'submitted'), a(1, 11, 1, 'submitted')]);
    expect((await inStore((s) => s.submittedRatingCounts(1))).sort((x, z) => x.subject_id - z.subject_id)).toEqual([{ subject_id: 10, n: 2 }, { subject_id: 11, n: 1 }]);
    expect(await inStore((s) => s.submittedCounts(1, [10]))).toEqual(new Map([[10, 2]]));
    expect(await inStore((s) => s.submittedCounts(1, []))).toEqual(new Map());
  });
});

describe('release population', () => {
  const people = [
    person(1), person(2, { role: 'admin' }), person(3, { left_at: '2026-01-01 00:00:00' }), person(4, { is_demo: 1 }), person(5, { job_grade: '8' }),
    person(6, { department: 'Out' }), person(7), person(8, { user_role_id: 3 }), person(9, { confirmation_date: '2030-01-01' }), person(10, { bgceo_bg: 'BG1' }),
    person(11, { job_grade: 'H' }), person(12, { confirmation_date: null }), person(13, { job_grade: '8' }),
  ];
  const tables = {
    cycles: [cycle(1, { is_active: 1, min_job_grade: 12 }), cycle(2)],
    cycle_exclusions: [{ cycle_id: 1, business_group: 'BG1', company: 'Co1', department: 'Out' }],
    offline_results: [{ cycle_id: 1, subject_id: 7, scope: 'pmtm', status: 'current' }],
    cycle_participants: [{ cycle_id: 1, subject_id: 13, mode: 'remove' }],
  };
  beforeEach(async () => {
    await roles();
    await load(ctx.tenantId, 'users', people);
    for (const [name, rows] of Object.entries(tables)) await load(ctx.tenantId, name, rows);
  });
  const ids = async (cycleId: number, chair: boolean): Promise<number[]> => (await inStore((s) => s.releasePopulation(cycleId, chair))).map((u) => u.id);

  it('is the participant rule and not demo, as inPopulation says', async () => {
    const facts = populationFacts({
      ...tables, user_roles: [{ id: 1, builtin: 'full' }, { id: 2, builtin: 'basic' }, { id: 3, builtin: null }],
      user_role_modules: [{ role_id: 1, module: 'pm' }, { role_id: 2, module: 'competency' }], app_settings: [],
    }, Date.parse('2026-12-23T04:00:00Z'));
    const rule = people.map((p): WorldRow => ({ is_demo: 0, left_at: null, user_role_id: null, ...p })).filter((p) => inPopulation(p, facts, { bgceoBox: false }) && p.is_demo === 0).map((p) => p.id);
    expect(await ids(1, false)).toEqual(rule);
    expect(rule).toEqual([1, 2, 9, 10, 12]); // admins are not the rule's business; a BG CEO stays in; unconfirmed take the Basic role
  });

  it('adds the chair-locked people of that cycle, but no admin, leaver or demo account', async () => {
    await load(ctx.tenantId, 'chair_locks', [...[2, 3, 4, 5, 6].map((subject_id) => ({ cycle_id: 1, subject_id, axis: 'pm' })), { cycle_id: 2, subject_id: 11, axis: 'pm' }]);
    expect(await ids(1, false)).toEqual([1, 2, 9, 10, 12]);
    expect(await ids(1, true)).toEqual([1, 2, 5, 6, 9, 10, 12]); // 2 is there by the rule already; 3 left, 4 demo
  });

  it('leaves an admin, a leaver and a demo account out of the chair half', async () => {
    await load(ctx.tenantId, 'users', [person(20, { role: 'admin', job_grade: '8' }), person(21, { job_grade: '8' }), person(22, { job_grade: '8', left_at: '2026-01-01 00:00:00' }), person(23, { job_grade: '8', is_demo: 1 })]);
    await load(ctx.tenantId, 'chair_locks', [20, 21, 22, 23].map((subject_id) => ({ cycle_id: 1, subject_id, axis: 'pm' })));
    expect((await ids(1, true)).filter((i) => i >= 20)).toEqual([21]);
  });
});

describe('ordering and types', () => {
  it('orders names as OneHR does: capitals first, accents last', async () => {
    await roles();
    await load(ctx.tenantId, 'cycles', [cycle(1, { is_active: 1 })]);
    await load(ctx.tenantId, 'users', ['adam', 'Zed', 'Émile', 'Bea'].map((full_name, i) => person(i + 1, { full_name })));
    expect((await inStore((s) => s.releasePopulation(1, false))).map((u) => u.full_name)).toEqual(['Bea', 'Zed', 'adam', 'Émile']);
  });

  it('puts periods without a year or half last, newest first', async () => {
    await load(ctx.tenantId, 'cycles', [cycle(1), cycle(2, { year: 2025, half: 2 }), cycle(3, { year: 2026 }), cycle(4, { year: 2026, half: 1 }), cycle(5, { year: 2025, half: 2 })]);
    expect((await inStore((s) => s.periodsNewestFirst())).map((c) => c.id)).toEqual([4, 3, 2, 5, 1]);
  });

  it('takes the lowest id for the active period and for a name used twice', async () => {
    await load(ctx.tenantId, 'cycles', [cycle(9, { name: 'Y', is_active: 1 }), cycle(3, { name: 'Y', is_active: 1 })]);
    expect((await inStore((s) => s.activePeriod()))?.id).toBe(3);
    expect((await inStore((s) => s.cycleByName('Y')))?.id).toBe(3);
  });

  it('hands a numeric grade back as a number and a letter grade as text', async () => {
    await roles();
    await load(ctx.tenantId, 'users', [person(1, { job_grade: '12' }), person(2, { job_grade: 'GM' }), person(3, { job_grade: null })]);
    expect((await inStore((s) => s.nonAdminUsers([3, 2, 1]))).map((u) => [u.id, u.job_grade])).toEqual([[1, 12], [2, 'GM'], [3, null]]);
  });

  it('lists BU CEO seats in the order they were taken', async () => {
    await load(ctx.tenantId, 'users', [person(1), person(2)]);
    await load(ctx.tenantId, 'buceo_seats', [{ business_group: 'BG2', company: 'Z', user_id: 2 }, { business_group: 'BG1', company: 'A', user_id: 1 }]);
    expect((await inStore((s) => s.buceoSeatHolders())).map((h) => h.company)).toEqual(['Z', 'A']);
  });
});

describe('the savepoints', () => {
  it('leaves the request usable when the freeze fails', async () => {
    await owner.db.execute(sql.raw('REVOKE UPDATE (org_frozen_at) ON onehr_ye_rating_record FROM ai_hr_app'));
    try {
      expect(await inStore(async (s) => {
        await expect(s.freezeRecord(1, 1)).rejects.toThrow();
        return s.anyPin(1, 1);
      })).toBe(false);
    } finally { await owner.db.execute(sql.raw('GRANT UPDATE (org_frozen_at) ON onehr_ye_rating_record TO ai_hr_app')); }
  });
});

describe('the tenant wall', () => {
  const seedOther = async (): Promise<void> => {
    await load(other.tenantId, 'cycles', [cycle(1, { is_active: 1 })]);
    await load(other.tenantId, 'users', [person(1)]);
    await load(other.tenantId, 'result_releases', [{ cycle_id: 1, subject_id: 1, kind: 'pm' }]);
  };

  it("hides another tenant's rows, even from a statement that names that tenant", async () => {
    await seedOther();
    expect(await inStore((s) => s.resultReleases(1, 'pm'))).toEqual([]);
    const named = await withTenant(ctx, (tx) => createYearendReleaseStore(tx, other.tenantId).resultReleases(1, 'pm'));
    expect(named).toEqual([]);
    expect(await withTenant(ctx, (tx) => tx.select().from(y.onehrYePerson))).toEqual([]);
    expect(await withTenant(other, (tx) => createYearendReleaseStore(tx, other.tenantId).resultReleases(1, 'pm'))).toHaveLength(1);
  });

  it("cannot write another tenant's rows", async () => {
    await seedOther();
    await expect(withTenant(ctx, (tx) => createYearendReleaseStore(tx, other.tenantId).insertEmployeeRelease('pm', 1, 2, 9))).rejects.toThrow();
    await withTenant(ctx, (tx) => tx.delete(y.onehrYeResultRelease));
    expect(await rowsOf(other.tenantId, 'result_releases')).toHaveLength(1);
  });

  it('gives the app role no write on the projection of people', async () => {
    await load(ctx.tenantId, 'users', [person(1)]);
    await expect(withTenant(ctx, (tx) => tx.update(y.onehrYePerson).set({ fullName: 'x' }).where(eq(y.onehrYePerson.id, 1)))).rejects.toThrow();
  });
});

describe('the route', () => {
  const SUPER = { id: 99, role: 'admin', admin_bg: null };
  const warnings: string[] = [];
  const externals = (over: Partial<ReleaseExternals<unknown, unknown, unknown>> = {}): ReleaseExternals<unknown, unknown, unknown> => ({
    primeFinalResults: async () => {}, finalResult: async () => ({ final: true, band: 'ME' }) as never, pmFinalOveralls: async () => ({}), talentStatus: async () => ({ band: 'x' }),
    ratingRefresh: async () => {}, forgetFinalResults: () => {}, warn: (m) => { warnings.push(m); }, emailQueue: async () => null, waveRules: () => ({ size: 200, gap: 30 }), outboxPerMin: 30,
    canAccess: () => true, displayCompany: (_b, c) => c, companyShort: () => null, filterRows: async () => [] as never,
    mailerConfigured: () => true, outboxKick: async () => {}, outboxStatus: async () => ({}), ghReleaseCtx: async () => ({}), ...over,
  });
  const deps = (over: Partial<ReleaseExternals<unknown, unknown, unknown>> = {}): ReleaseRouteDeps<unknown, unknown, unknown> => ({
    tenantId: ctx.tenantId, withTx: (fn) => withTenant(ctx, fn), externals: () => externals(over), env: {}, store: { now: () => NOW },
  });
  const request = (form: WorldRow, ids: unknown[] = [1], me: ReleaseHttpRequest['me'] = SUPER): ReleaseHttpRequest =>
    ({ me, sessionCycleId: null, values: form, form, formIds: ids });
  beforeEach(async () => {
    warnings.length = 0;
    await roles();
    await load(ctx.tenantId, 'cycles', [cycle(1, { is_active: 1, name: 'Year' })]);
    await load(ctx.tenantId, 'users', [person(1)]);
  });
  const releases = async (): Promise<number> => (await rowsOf(ctx.tenantId, 'result_releases')).length;

  it('releases and redirects back with the flashes', async () => {
    const out = await postTalentRelease(deps(), request({ period: '1', result: 'pm', to: 'both', bg: 'A & B' }));
    expect(out).toMatchObject({ status: 302, location: '/admin/talent-release?period=1&bg=A+%26+B' });
    expect('flashes' in out && out.flashes.length).toBeGreaterThan(0);
    expect(await releases()).toBe(1);
    // The facts kept with the frozen result, then the release: each once, and by account, as this login has no person row.
    expect((await rowsOf(ctx.tenantId, 'activity_log')).map((r) => [r.action, r.user_account])).toEqual([['release_facts_kept', ctx.userId], ['result_release', ctx.userId]]);
    expect((await rowsOf(ctx.tenantId, 'result_releases')).map((r) => r.released_by_user)).toEqual([ctx.userId]);
  });

  it('reads the chosen people in one batch before asking for any result, on the release and on the board', async () => {
    const seen: string[] = [];
    const spy = deps({
      primeFinalResults: async (c, ids) => { seen.push(`prime ${c} ${ids.join(',')}`); },
      finalResult: async () => { seen.push('read'); return { final: true, band: 'ME' } as never; },
    });
    await postTalentRelease(spy, request({ period: '1', result: 'pm', to: 'both' }));
    expect(seen[0]).toBe('prime 1 1');
    expect(seen).toContain('read');
    seen.length = 0;
    await getTalentRelease(spy, request({ period: '1' }, []));
    expect(seen.slice(0, 2)).toEqual(['prime 1 1', 'prime 1 1']);
  });

  it('sends a signed-out visitor to the login page and refuses anyone but the super admin', async () => {
    expect(await postTalentRelease(deps(), request({ period: '1' }, [1], null))).toMatchObject({ status: 302, location: '/login' });
    expect(await postRelease(deps(), request({}, [1], { id: 5, role: 'user', admin_bg: null }))).toEqual({ status: 403 });
    expect(await getTalentRelease(deps(), request({}, [], null))).toMatchObject({ status: 302 });
    expect(await releases()).toBe(0);
  });

  it('writes nothing when a person is unknown or out of scope', async () => {
    expect(await postTalentRelease(deps(), request({ period: '1', result: 'pm' }, [1, 77]))).toEqual({ status: 404 });
    expect(await postRelease(deps({ canAccess: () => false }), request({}))).toEqual({ status: 403 });
    expect(await rowsOf(ctx.tenantId, 'report_releases')).toEqual([]);
    expect(await releases()).toBe(0);
  });

  it('rolls back what was written when the request aborts', async () => {
    const out = await postTalentRelease(deps({ emailQueue: async () => { throw new ReleaseAbort(400); } }), request({ period: '1', result: 'pm' }));
    expect(out).toEqual({ status: 400 });
    expect(await releases()).toBe(0);
    expect(await rowsOf(ctx.tenantId, 'activity_log')).toEqual([]);
  });

  it('undoes the whole release when the e-mail queue fails after the commit point', async () => {
    await expect(postTalentRelease(deps({ emailQueue: async () => { throw new Error('queue down'); } }), request({ period: '1', result: 'pm' }))).rejects.toThrow('queue down');
    expect(await releases()).toBe(0);
    expect(await rowsOf(ctx.tenantId, 'result_pins')).toEqual([]);
    expect(await rowsOf(ctx.tenantId, 'activity_log')).toEqual([]);
  });

  it('keeps the release when the rating refresh fails in the database', async () => {
    const forgot: number[] = [];
    const out = await postTalentRelease(deps({
      ratingRefresh: async (sp) => { await sp.execute(sql`select * from no_such_table`); },
      forgetFinalResults: (c) => { forgot.push(c); },
    }), request({ period: '1', result: 'pm' }));
    expect(forgot).toContain(1);
    expect(out).toMatchObject({ status: 302 });
    expect(warnings.length).toBeGreaterThan(0);
    expect(await releases()).toBe(1);
  });

  it('answers the board for the super admin', async () => {
    await load(ctx.tenantId, 'result_releases', [{ cycle_id: 1, subject_id: 1, kind: 'pm' }]);
    const out = await getTalentRelease(deps(), request({}));
    expect(out).toMatchObject({ status: 200, template: 'admin_talent_release.html' });
    expect('context' in out && out.context).toMatchObject({ period: { id: 1 }, topCyc: { id: 1 } });
  });
});
