import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as schema from '../db/schema';
import * as y from '../db/onehr-yearend-schema';
import { getTalentRelease, iriToUri, localPath, postRelease, postTalentRelease, type AfterCommit, type ReleaseExternals, type ReleaseHttpRequest, type ReleaseRouteDeps } from '../packs/performance/onehr/yearend-release-route';
import { createYearendFinalResults } from '../packs/performance/onehr/yearend-final-result';
import type { LiveLoaderDeps } from '../packs/performance/onehr/yearend-live-loader';
import { createYearendReleaseStore, lockYearendReleaseWrites, type YearendReleaseStore } from '../packs/performance/onehr/yearend-release-store';
import { ReleaseAbort } from '../packs/performance/onehr/yearend-result-release-service';
import { adminCtx, closeAll, createAppUser, owner, seedBase, type Base } from './harness';
import { openYearend, closeYearend, load, rowsOf, superCtx, truncateYearend, type WorldRow } from './support/yearend-release-db';

// Year-End slice 5c-2(c), review fixes: the release lock, work after commit, bounded reads, the admin-gated RLS, ids and the Location header,
// and the wiring of the route and store.
const NOW = '2026-12-23 04:00:00';
const STAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;
const BIG = 99999999999;
const REFUSED = 'yearend: the release pins, rating records and release writes can be read by the tenant-wide super admin only';
let base: Base; let ctx: SessionContext; let otherCtx: SessionContext; let employee: SessionContext;

beforeAll(async () => {
  await openYearend();
  base = await seedBase();
  ctx = await superCtx(base);
  otherCtx = await superCtx(await seedBase());
  employee = { ...ctx, userId: await createAppUser(base.tenantId, null, 'employee'), roles: ['employee'] };
});
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

const inStore = <T,>(fn: (s: YearendReleaseStore, tx: Tx) => Promise<T>, as: SessionContext = ctx, now: (() => string) | null = () => NOW): Promise<T> =>
  withTenant(as, (tx) => fn(createYearendReleaseStore(tx, as.tenantId, { now: now ?? undefined }), tx));

const cycle = (id: number, over: WorldRow = {}): WorldRow => ({ id, name: `C${id}`, is_active: 0, ...over });
const person = (id: number, over: WorldRow = {}): WorldRow => ({ id, full_name: `P${String(id).padStart(4, '0')}`, business_group: 'BG1', company: 'Co1', department: 'D1', job_grade: '14', confirmation_date: '2020-01-01', ...over });
const put = (name: string, rows: readonly WorldRow[], tenant = ctx.tenantId): Promise<void> => load(tenant, name, rows);
const count = async (name: string, tenant = ctx.tenantId): Promise<number> => (await rowsOf(tenant, name)).length;
/** Personnel's record holds the confirmation date (18151): one employment for each person whose row gives a date, kept for the next test. */
const hired = new Map<string, string>();
const employed = async (people: readonly WorldRow[], tenantId: string): Promise<WorldRow[]> => {
  const key = (p: WorldRow): string => `${tenantId}/${String(p.id)}/${String(p.confirmation_date)}`;
  const fresh = people.filter((p) => p.confirmation_date && !hired.has(key(p)));
  if (fresh.length) {
    const [home] = await owner.db.select({ id: schema.company.id }).from(schema.company).where(eq(schema.company.tenantId, tenantId)).limit(1);
    const made = await owner.db.insert(schema.person).values(fresh.map((p) => ({ tenantId, fullName: String(p.full_name), primaryEmail: `${randomUUID()}@example.invalid` }))).returning({ id: schema.person.id });
    const jobs = await owner.db.insert(schema.employment).values(fresh.map((p, i) => ({ tenantId, personId: made[i]!.id, companyId: home!.id, hiredOn: '2020-01-01',
      confirmationDate: String(p.confirmation_date) }))).returning({ id: schema.employment.id });
    fresh.forEach((p, i) => hired.set(key(p), jobs[i]!.id));
  }
  return people.map((p) => (p.confirmation_date ? { ...p, employment_id: hired.get(key(p)) } : p));
};
const world = async (people: WorldRow[] = [person(1)], cycles: WorldRow[] = [cycle(1, { is_active: 1, name: 'Year' })], tenant = ctx.tenantId): Promise<void> => {
  await put('user_roles', [{ id: 1, builtin: 'full' }], tenant);
  await put('user_role_modules', [{ role_id: 1, module: 'pm' }], tenant);
  await put('cycles', cycles, tenant);
  await put('users', await employed(people, tenant), tenant);
};

const SUPER = { id: 99, role: 'admin', admin_bg: null };
type Ext = ReleaseExternals<unknown, unknown, unknown>;
type Make = (after: AfterCommit) => Partial<Ext>;
const externals = (over: Partial<Ext>): Ext => ({
  primeFinalResults: async () => {}, finalResult: async () => ({ final: true, band: 'ME' }) as never, pmFinalOveralls: async () => ({}), talentStatus: async () => ({ band: 'x' }),
  ratingRefresh: async () => {}, forgetFinalResults: () => {}, warn: () => {}, emailQueue: async () => null, waveRules: () => ({ size: 200, gap: 30 }), outboxPerMin: 30,
  canAccess: () => true, displayCompany: (_b, c) => c, companyShort: () => null, filterRows: async () => [] as never,
  mailerConfigured: () => true, outboxKick: async () => {}, outboxStatus: async () => ({}), ghReleaseCtx: async () => ({}), ...over,
});
const deps = (make: Make = () => ({}), opts: { as?: SessionContext; env?: Record<string, string>; wrap?: (tx: Tx) => Tx; beforeCommit?: () => Promise<unknown> } = {}): ReleaseRouteDeps<unknown, unknown, unknown> => {
  const as = opts.as ?? ctx;
  return {
    tenantId: as.tenantId, env: opts.env ?? {}, store: { now: () => NOW },
    withTx: (fn) => withTenant(as, async (tx) => { const out = await fn(opts.wrap ? opts.wrap(tx) : tx); await opts.beforeCommit?.(); return out; }),
    externals: (_tx, _request, _store, after) => externals(make(after)),
  };
};
const request = (form: WorldRow, ids: unknown[] = [1], sessionCycleId: number | null = null, me: ReleaseHttpRequest['me'] = SUPER): ReleaseHttpRequest =>
  ({ me, sessionCycleId, values: form, form, formIds: ids });
const release = (form: WorldRow = {}, ids: unknown[] = [1], d = deps()) => postTalentRelease(d, request({ period: '1', result: 'pm', ...form }, ids));
type Board = { status: 200; context: Record<string, unknown> & { rows: { u: { id: number } }[] } };
const board = async (values: WorldRow = {}, d = deps(), sessionCycleId: number | null = null): Promise<Board> =>
  await getTalentRelease(d, request(values, [], sessionCycleId)) as unknown as Board;
/** The release route over the real `createYearendFinalResults`, not the stubbed reads. */
const loaderDeps = {
  env: {}, pot360: async () => [],
  names: { properName: (v: string) => v, displayCompany: (_bg: string, c: string) => c },
  overalls: async () => new Map([[1, { label: 'BE' }]]),
} as unknown as LiveLoaderDeps;
describe('the route over the real final results', () => {
  it('shows the board and releases', async () => {
    await world();
    const bands: unknown[] = [];
    const real: ReleaseRouteDeps<unknown, unknown, unknown> = {
      ...deps(),
      externals: (tx, _request, store) => {
        const results = createYearendFinalResults(tx, ctx.tenantId, loaderDeps, store);
        return externals({
          primeFinalResults: results.prime,
          finalResult: async (...a) => { const r = await results.finalResult(a[0], a[1], a[2], a[3], a[4] as never); bands.push(r?.band); return r; },
          pmFinalOveralls: loaderDeps.overalls as never,
          talentStatus: results.talentStatus,
          forgetFinalResults: results.invalidate,
        });
      },
    };
    expect((await board({ period: '1' }, real)).context.rows.map((r) => r.u.id)).toEqual([1]);
    expect(await release({ to: 'both' }, [1], real)).toMatchObject({ status: 302 });
    expect(await count('result_releases')).toBeGreaterThan(0);
    expect((await rowsOf(ctx.tenantId, 'result_pins')).map((r) => r.band)).toContain('BE');
    expect(bands).toContain('BE');
  });

  it.each<[string, (s: YearendReleaseStore) => Promise<unknown>]>([
    ['reading a pin', (s) => s.pin(1, 1, 'pm')], ['asking for a rating record', (s) => s.recordExists(1, 1)], ['freezing one', (s) => s.freezeRecord(1, 1)],
    ['writing a pin', (s) => s.insertPin(1, 1, 'pm', 'ME', null, { business_group: 'BGA', company: 'CoA', hod_id: null, group_id: null }, null)],
    ['changing a pin', (s) => s.updatePin(1, 1, 'pm', 'ME', null, null)], ['changing a talent pin', (s) => s.updateTalentPin(1, 1, 'Star', null)],
    ['dropping pins', (s) => s.deleteUnreleasedPins(1, 'pm', [1])], ['clearing a freeze', (s) => s.clearFreezeWithoutPins(1, [1])],
    ['reading the Talent Box rounds', (s) => s.rounds(1)],
  ])('the store refuses %s by name for anyone but the super admin', async (_name, act) => {
    for (const as of [adminCtx(base), employee]) await expect(inStore(act, as)).rejects.toThrow(REFUSED);
  });

  // Subject 1 holds a row of each kind, subject 2 none: a delete aims at 1, an insert at 2.
  it.each<[string, string, (s: YearendReleaseStore) => Promise<unknown>]>([
    ['deleting a report release', 'report_releases', (s) => s.deleteReportReleases(1, [1])],
    ['releasing a report', 'report_releases', (s) => s.upsertReportRelease(1, 2, 7)],
    ['deleting a result release', 'result_releases', (s) => s.deleteEmployeeReleases('pm', 1, [1])],
    ['deleting a talent release', 'talent_releases', (s) => s.deleteEmployeeReleases('talent', 1, [1])],
    ['releasing a result', 'result_releases', (s) => s.insertEmployeeRelease('pm', 1, 2, 7)],
    ['releasing a talent status', 'talent_releases', (s) => s.insertEmployeeRelease('talent', 1, 2, 7)],
    ['deleting a leader release', 'leader_releases', (s) => s.deleteLeaderReleases(1, 'pm', [1])],
    ['releasing to leaders', 'leader_releases', (s) => s.insertLeaderRelease(1, 2, 'pm', 7)],
  ])('%s is refused for anyone but the super admin, and changes nothing', async (_name, table, act) => {
    await world([person(1), person(2)]);
    for (const name of ['leader_releases', 'result_releases']) await put(name, [{ cycle_id: 1, subject_id: 1, kind: 'pm' }]);
    for (const name of ['talent_releases', 'report_releases']) await put(name, [{ cycle_id: 1, subject_id: 1 }]);
    const before = await rowsOf(ctx.tenantId, table);
    for (const as of [adminCtx(base), employee]) await expect(inStore(act, as)).rejects.toThrow(REFUSED);
    expect(await rowsOf(ctx.tenantId, table)).toEqual(before);
    await inStore(act); // the same call does change the table for the super admin
    expect(await rowsOf(ctx.tenantId, table)).not.toEqual(before);
  });

  it('refuses a super admin the database does not know, before it reads or writes anything', async () => {
    await world();
    const hr = deps(() => ({}), { as: adminCtx(base) }); // the request still claims a super admin
    await expect(board({ period: '1' }, hr)).rejects.toThrow('the release board can be read by the tenant-wide super admin only');
    await expect(release({ to: 'both' }, [1], hr)).rejects.toThrow('the release board can be read by the tenant-wide super admin only');
    expect(await count('result_releases') + await count('leader_releases') + await count('result_pins')).toBe(0);
  });
});

const flashesOf = (out: unknown): string => (out as { flashes: { message: string }[] }).flashes.map((f) => f.message).join(' | ');

const gate = () => { let open!: () => void; const passed = new Promise<void>((r) => { open = r; }); return { open, passed }; };
const soon = <T,>(p: Promise<T>): Promise<T | 'waiting'> => Promise.race([p, new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), 1500))]);

describe('one release writer per tenant at a time', () => {
  const state = async (): Promise<number[]> => [await count('leader_releases'), await count('result_releases'), await count('result_pins')];

  it('a revoke from leaders waits for an uncommitted release to the person, then sees it', async () => {
    await world();
    await release({ to: 'leaders' });
    const held = gate(); const reached = gate();
    const a = release({ to: 'employees' }, [1], deps(() => ({}), { beforeCommit: async () => { reached.open(); await held.passed; } }));
    await reached.passed;
    const b = release({ to: 'leaders', action: 'revoke' });
    try { expect(await soon(b)).toBe('waiting'); } finally { held.open(); }
    await a;
    expect(flashesOf(await b)).toContain('Still with employees');
    expect(await state()).toEqual([1, 1, 1]); // never an employee release without its leader release and pin
  });

  it('a release to the person waits for an uncommitted revoke from leaders, then releases nothing', async () => {
    await world();
    await release({ to: 'leaders' });
    const held = gate(); const reached = gate();
    const a = release({ to: 'leaders', action: 'revoke' }, [1], deps(() => ({}), { beforeCommit: async () => { reached.open(); await held.passed; } }));
    await reached.passed;
    const b = release({ to: 'employees' });
    try { expect(await soon(b)).toBe('waiting'); } finally { held.open(); }
    await a;
    expect(flashesOf(await b)).toContain('release to leaders first');
    expect(await state()).toEqual([0, 0, 0]);
  });

  it('both POSTs wait for the lock; the board, a refused actor and another tenant do not', async () => {
    await world();
    await world([person(1)], [cycle(1, { is_active: 1, name: 'Year' })], otherCtx.tenantId);
    const held = gate(); const reached = gate();
    const holder = withTenant(ctx, async (tx) => { await lockYearendReleaseWrites(tx, ctx.tenantId); reached.open(); await held.passed; });
    await reached.passed;
    const talent = release();
    const report = postRelease(deps(), request({}));
    const pinRead = inStore((s) => s.anyPin(1, 1));
    try {
      expect(await soon(talent)).toBe('waiting');
      expect(await soon(report)).toBe('waiting');
      expect(await soon(pinRead)).toBe('waiting'); // the maps are only ever loaded under the lock
      expect((await soon(board()) as Board).status).toBe(200);
      expect(await soon(postRelease(deps(), request({}, [1], null, { id: 5, role: 'user', admin_bg: null })))).toEqual({ status: 403 });
      expect(await soon(postRelease(deps(() => ({}), { as: otherCtx }), request({})))).toMatchObject({ status: 302 });
    } finally { held.open(); }
    await Promise.all([holder, talent, report, pinRead]);
  });
});

describe('work after commit', () => {
  const kicking = (kicks: number[], end: () => null = () => null): Make => (after) => ({
    emailQueue: async () => { after(async () => { kicks.push(await count('result_releases')); }); return end(); }, // the count is read on another connection
  });

  it('runs once the release is committed', async () => {
    await world();
    const kicks: number[] = [];
    expect(await release({}, [1], deps(kicking(kicks)))).toMatchObject({ status: 302 });
    expect(kicks).toEqual([1]);
  });

  it('runs once when withTx retries the whole request', async () => {
    await world();
    const kicks: number[] = [];
    const d = deps(kicking(kicks));
    const once = d.withTx;
    let tries = 0;
    d.withTx = async (fn) => {
      await expect(once(async (tx) => { await fn(tx); tries += 1; throw new Error('serialization failure'); })).rejects.toThrow('serialization failure');
      return once(fn);
    };
    await release({}, [1], d);
    expect([tries, kicks.length, await count('leader_releases')]).toEqual([1, 1, 1]);
  });

  it('never runs after an abort, an error or a commit that fails', async () => {
    await world();
    const kicks: number[] = [];
    expect(await release({}, [1], deps(kicking(kicks, () => { throw new ReleaseAbort(400); })))).toEqual({ status: 400 });
    await expect(release({}, [1], deps(kicking(kicks, () => { throw new Error('queue down'); })))).rejects.toThrow('queue down');
    await expect(release({}, [1], deps(kicking(kicks), { beforeCommit: async () => { throw new Error('commit failed'); } }))).rejects.toThrow('commit failed');
    expect(kicks).toEqual([]);
    expect(await count('result_releases')).toBe(0);
  });

  it('the board kicks the outbox before it reads its status, as OneHR does', async () => {
    await world();
    const seen: string[] = [];
    await board({}, deps(() => ({ outboxKick: async () => { seen.push('kick'); }, outboxStatus: async () => { seen.push('status'); return {}; } })));
    expect(seen).toEqual(['kick', 'status']);
  });

  it('builds the externals only for a request the gate lets through', async () => {
    await world();
    let built = 0;
    const d = deps(() => { built += 1; return {}; });
    for (const me of [null, { id: 5, role: 'user', admin_bg: null }, { id: 5, role: 'admin', admin_bg: 'BG1' }]) {
      await postTalentRelease(d, request({ period: '1' }, [1], null, me));
      await postRelease(d, request({}, [1], null, me));
      await getTalentRelease(d, request({}, [], null, me));
    }
    expect(built).toBe(0);
    await postRelease(d, request({}));
    expect(built).toBe(1);
  });
});

describe('statements of a bulk release', () => {
  /** Counts what the route asks of its transaction and of the savepoints inside it. */
  const counting = (n: { reads: number; all: number }) => function wrap(tx: Tx): Tx {
    return new Proxy(tx, {
      get(target, key) {
        const value = Reflect.get(target, key, target) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => unknown).bind(target);
        if (key === 'transaction') return (cb: (sp: Tx) => unknown) => { n.all += 2; return fn((sp: Tx) => cb(wrap(sp))); };
        if (key === 'select') return (...a: unknown[]) => { n.reads += 1; n.all += 1; return fn(...a); };
        if (key === 'insert' || key === 'update' || key === 'delete' || key === 'execute') return (...a: unknown[]) => { n.all += 1; return fn(...a); };
        return fn;
      },
    });
  };
  const reads = async (people: number, form: WorldRow, records: boolean): Promise<number> => {
    await truncateYearend();
    const ids = Array.from({ length: people }, (_, i) => i + 1);
    await world(ids.map((i) => person(i)));
    if (records) await put('rating_records', ids.map((i) => ({ cycle_id: 1, subject_id: i, employee_id: `E${i}` })));
    if (form.action === 'revoke') await release({ result: 'three' }, ids);
    const n = { reads: 0, all: 0 };
    expect(await release({ result: 'three', ...form }, ids, deps(() => ({}), { wrap: counting(n) }))).toMatchObject({ status: 302 });
    expect(await count('leader_releases')).toBe(form.action === 'revoke' ? 0 : people * 3);
    return n.reads;
  };

  it.each([['release with records', {}, true], ['release without records', {}, false], ['revoke', { action: 'revoke' }, true]] as const)(
    '%s: reads do not grow with the people', async (_name, form, records) => {
      expect(await reads(30, form, records)).toBe(await reads(5, form, records));
    });
});

describe('the maps follow the store writes', () => {
  const ORG = { business_group: 'BG1', company: 'Co1', hod_id: 2, group_id: 3 };
  it('answers pin and anyPin from its own inserts, updates and deletes', async () => {
    await inStore(async (s) => {
      expect(await s.anyPin(1, 1)).toBe(false);
      await s.insertPin(1, 1, 'pm', 'ME', 'Final', ORG, '{}');
      await s.insertPin(1, 1, 'pm', 'EE', 'Final', ORG, '{}'); // the first stays
      expect(await s.pin(1, 1, 'pm')).toEqual({ band: 'ME', stage: 'Final', detail: '{}', ...ORG });
      expect(await s.anyPin(1, 1)).toBe(true);
      await s.updatePin(1, 1, 'pm', 'EE', 'HOD', 'd');
      expect(await s.pin(1, 1, 'pm')).toMatchObject({ band: 'EE', stage: 'HOD', detail: 'd' });
      await s.insertPin(1, 1, 'talent', 'Star', 'Final', ORG, '{}');
      await s.updateTalentPin(1, 1, 'Core', 't');
      expect(await s.pin(1, 1, 'talent')).toMatchObject({ band: 'Core', stage: 'Final', detail: 't' });
      await s.deleteUnreleasedPins(1, 'talent', [1]);
      expect([await s.pin(1, 1, 'talent'), await s.anyPin(1, 1)]).toEqual([null, true]);
      await s.deleteUnreleasedPins(1, 'pm', [1]);
      expect(await s.anyPin(1, 1)).toBe(false);
    });
  });

  it('asks again for a rating record it was told was missing', async () => {
    await inStore(async (s) => {
      expect(await s.recordExists(1, 1)).toBe(false);
      await put('rating_records', [{ cycle_id: 1, subject_id: 1, employee_id: 'E1' }]); // the refresh built it
      expect(await s.recordExists(1, 1)).toBe(true);
    });
  });

  it('stays usable when a rating record read fails, on the first read and on a second ask', async () => {
    const revoke = () => owner.db.execute(sql.raw('REVOKE SELECT ON onehr_ye_rating_record FROM ai_hr_app'));
    const restore = () => owner.db.execute(sql.raw('GRANT SELECT ON onehr_ye_rating_record TO ai_hr_app'));
    try {
      await revoke();
      await inStore(async (s) => {
        await expect(s.recordExists(1, 1)).rejects.toThrow();
        expect(await s.anyPin(1, 1)).toBe(false);
        await restore();
        expect(await s.recordExists(1, 1)).toBe(false);
        await revoke();
        await expect(s.recordExists(1, 1)).rejects.toThrow();
        expect(await s.anyPin(1, 1)).toBe(false);
      });
    } finally { await restore(); }
  });
});

describe('the store', () => {
  it('pins the highest calibration group of the person', async () => {
    await world([person(1, { hod_id: 7 })]);
    await put('pm_calibration_group_members', [{ group_id: 4, subject_id: 1 }, { group_id: 9, subject_id: 1 }, { group_id: 2, subject_id: 1 }]);
    await release();
    expect((await rowsOf(ctx.tenantId, 'result_pins'))[0]).toMatchObject({ business_group: 'BG1', company: 'Co1', hod_id: 7, group_id: 9 });
  });

  it('stamps in the stored format when no clock is given, by column default and by the freeze', async () => {
    await put('rating_records', [{ cycle_id: 1, subject_id: 1, employee_id: 'E1' }]);
    await inStore(async (s) => {
      await s.upsertReportRelease(1, 1, 9);
      await s.insertEmployeeRelease('pm', 1, 1, 9);
      await s.insertEmployeeRelease('talent', 1, 1, 9);
      await s.insertLeaderRelease(1, 1, 'pm', 9);
      await s.insertPin(1, 1, 'pm', 'ME', null, { business_group: null, company: null, hod_id: null, group_id: null }, null);
      await s.logActivity(9, 'a', 'd', 1);
      await s.freezeRecord(1, 1);
    }, ctx, null);
    const stamps: unknown[] = [];
    for (const [table, column] of [['report_releases', 'released_at'], ['result_releases', 'released_at'], ['talent_releases', 'released_at'], ['leader_releases', 'released_at'],
      ['result_pins', 'pinned_at'], ['activity_log', 'created_at'], ['rating_records', 'org_frozen_at']]) stamps.push((await rowsOf(ctx.tenantId, table))[0][column]);
    for (const stamp of stamps) {
      expect(stamp).toMatch(STAMP);
      expect(Math.abs(Date.parse(`${String(stamp).replace(' ', 'T')}Z`) - Date.now())).toBeLessThan(120_000); // UTC
    }
  });

  it('keeps a pin that still has an employee release, performance or talent', async () => {
    await put('result_pins', [1, 2].flatMap((subject_id) => ['pm', 'talent'].map((kind) => ({ cycle_id: 1, subject_id, kind }))));
    await put('result_releases', [{ cycle_id: 1, subject_id: 1, kind: 'pm' }]);
    await put('talent_releases', [{ cycle_id: 1, subject_id: 1 }]);
    await inStore(async (s) => { await s.deleteUnreleasedPins(1, 'pm', [1, 2]); await s.deleteUnreleasedPins(1, 'talent', [1, 2]); });
    expect((await rowsOf(ctx.tenantId, 'result_pins')).map((p) => `${p.subject_id}${p.kind}`).sort()).toEqual(['1pm', '1talent']);
  });

  it('lifts the org freeze only from a record that is not frozen', async () => {
    const at = '2026-01-01 00:00:00';
    await put('rating_records', [{ cycle_id: 1, subject_id: 1, employee_id: 'E1', frozen_at: at, org_frozen_at: at }, { cycle_id: 1, subject_id: 2, employee_id: 'E2', org_frozen_at: at }]);
    await inStore((s) => s.clearFreezeWithoutPins(1, [1, 2]));
    expect((await rowsOf(ctx.tenantId, 'rating_records')).sort((a, b) => Number(a.subject_id) - Number(b.subject_id)).map((r) => r.org_frozen_at)).toEqual([at, null]);
  });

  it('a report released again takes the new stamp and releaser', async () => {
    await put('report_releases', [{ cycle_id: 1, subject_id: 1, released_at: '2026-01-01 00:00:00', released_by: 3 }]);
    await inStore((s) => s.upsertReportRelease(1, 1, 9));
    expect((await rowsOf(ctx.tenantId, 'report_releases'))[0]).toMatchObject({ released_at: NOW, released_by: 9 });
  });

  it('counts neither a leaver nor an admin as someone to e-mail', async () => {
    await put('users', [person(1), person(2, { left_at: '2026-01-01 00:00:00' }), person(3, { role: 'admin' })]);
    expect(await inStore((s) => s.activeNonAdminIds([1, 2, 3]))).toEqual(new Set([1]));
  });
});

describe('the wiring of the route', () => {
  const two = [cycle(1, { is_active: 1, name: 'Year' }), cycle(2, { name: 'Old' })];

  it("takes the session's cycle as the viewed one, on the board and on the report release", async () => {
    await world([person(1)], two);
    expect((await board({}, deps(), 2)).context.topCyc).toMatchObject({ id: 2 });
    await postRelease(deps(), request({}, [1], 2));
    expect((await rowsOf(ctx.tenantId, 'report_releases')).map((r) => r.cycle_id)).toEqual([2]);
  });

  it.each([
    ['the viewed cycle', [cycle(1, { is_active: 1, name: 'Year', min_valid: 5 }), cycle(2, { min_valid: 1 })], [], 2, 1],
    ['the active cycle', [cycle(1, { is_active: 1, name: 'Year', min_valid: 5 }), cycle(2, { min_valid: 1 })], [], null, 0],
    ['the setting', [cycle(1, { is_active: 1, name: 'Year' })], [{ key: 'min_valid', value: '1' }], null, 1],
  ] as const)('takes the minimum rating count from %s', async (_name, cycles, settings, session, released) => {
    await world([person(1)], [...cycles]);
    await put('app_settings', settings);
    await put('assignments', [{ cycle_id: 1, subject_id: 1, assessor_id: 2, status: 'submitted' }]);
    await postTalentRelease(deps(), request({ period: '1', result: 'report' }, [1], session));
    expect(await count('report_releases')).toBe(released);
  });

  it('lists a person once the confirmation date of their employment record has come', async () => {
    await world([person(1), person(2, { confirmation_date: '2999-01-01' }), person(3, { confirmation_date: null })]);
    expect((await board()).context.rows.map((r) => r.u.id)).toEqual([1]);
  });

  it("lists a chair-locked person outside the population only when the Chairman's view is on", async () => {
    await world([person(1), person(2, { job_grade: '8' })], [cycle(1, { is_active: 1, name: 'Year', min_job_grade: 12 })]);
    await put('chair_locks', [{ cycle_id: 1, subject_id: 2, axis: 'pm' }]);
    const ids = async (env: Record<string, string>) => (await board({}, deps(() => ({}), { env }))).context.rows.map((r) => r.u.id);
    expect(await ids({})).toEqual([1]);
    expect(await ids({ ONEHR_CHAIR: '1' })).toEqual([1, 2]);
  });

  it('hands the board who each e-mail would reach', async () => {
    await world([person(1, { manager_id: 2 }), person(2, { email: 'lead@t.local' })]);
    const context = (await board()).context as unknown as { leadReach: Map<number, Map<number, string[]>>; leadWho: Map<number, unknown> };
    expect([...context.leadReach.get(1)!.keys()]).toEqual([2]);
    expect(context.leadWho.get(2)).toEqual(['P0002', true]);
  });

  it.each([[1, 0, '1', true, false, true], [2, 1, '0', false, true, false]])(
    'half %i, no_potential %i, show_potential_band %s', async (half, no_potential, setting, midYear, noPot, showBand) => {
      await world([person(1)], [cycle(1, { is_active: 1, name: 'Year', half, no_potential })]);
      await put('app_settings', [{ key: 'show_potential_band', value: setting }]);
      expect((await board()).context).toMatchObject({ midYear, noPot, showBand });
    });

  it("releases nothing while the unit's Talent Box Round 2 is waiting", async () => {
    await world();
    await put('tb_rounds', [{ id: 1, period_id: 1, cycle_id: 1, business_group: 'BG1', company: 'Co1', actual_pct: 5, curve_before: 'normal', curve_after: 'stretch' }]);
    expect(flashesOf(await release())).toContain("Talent Box Round 2 isn't finished");
    expect(await count('result_releases')).toBe(0);
  });

  it.each([
    ['//evil.example/x', '/admin/subjects'], ['https://evil.example', '/admin/subjects'], ['/\\evil.example', '/admin/subjects'],
    ['/admin/x?q=李', '/admin/x?q=%E6%9D%8E'],
  ])('redirects a next of %s to %s', async (next, location) => {
    await world();
    expect(await postRelease(deps(), request({ next }))).toMatchObject({ status: 302, location });
  });
});

describe('the Location header is Werkzeug 3.1.9 iri_to_uri', () => {
  // printed by OneHR's pinned Werkzeug 3.1.9 on Python 3.11 (redirect(x).get_wsgi_headers(...)["Location"])
  it.each([
    ['/a?q=李', '/a?q=%E6%9D%8E'],
    ['/admin/李 e?x=a b&y=%E6%9D%8E#李 f', '/admin/%E6%9D%8E%20e?x=a%20b&y=%E6%9D%8E#%E6%9D%8E%20f'],
    ['/a?', '/a'], ['/a#', '/a'], ['/a?#', '/a'], ['/a%zz%2', '/a%zz%2'],
    ["/p;a=1:@!$&'()*+,=?/?:@", "/p;a=1:@!$&'()*+,=?/?:@"],
    ['/a"<>[]{}|^`', '/a%22%3C%3E%5B%5D%7B%7D%7C%5E%60'],
    ['/x?"<>[]{}|^`\\\\#"<>[]{}|^`\\\\#z', '/x?%22%3C%3E%5B%5D%7B%7D%7C%5E%60%5C%5C#%22%3C%3E%5B%5D%7B%7D%7C%5E%60%5C%5C#z'],
    ['/é😀?k=\u00a0v', '/%C3%A9%F0%9F%98%80?k=%C2%A0v'],
    ['/admin/subjects?bg=A+%26+B', '/admin/subjects?bg=A+%26+B'],
  ])('%s', (from, to) => { expect(iriToUri(from)).toBe(to); });
  it('leaves the path check itself returning the field as it is', () => { expect(localPath('/a?q=李', '/d')).toBe('/a?q=李'); });
});

describe('ids beyond int4 are not found, not an error', () => {
  it.each([BIG, -BIG])('period %i: the POST flashes no period, the board shows none', async (period) => {
    await world();
    expect(await release({ period: String(period) })).toMatchObject({ status: 302, location: '/admin/talent-release', flashes: [{ message: 'No period with a matching 360 cycle to release for.', category: 'error' }] });
    expect((await board({ period: String(period) })).context).toMatchObject({ period: null, rows: [] });
  });

  it.each([[[String(BIG)]], [['1', String(BIG)]], [['99999999999999999999']]])('ids %j: 404 on both POSTs, nothing written', async (ids) => {
    await world();
    expect(await release({}, ids)).toEqual({ status: 404 });
    expect(await postRelease(deps(), request({}, ids))).toEqual({ status: 404 });
    expect(await count('report_releases')).toBe(0);
  });

  it('a session cycle beyond int4 is ignored on all three routes', async () => {
    await world();
    expect((await board({}, deps(), BIG)).context.topCyc).toMatchObject({ id: 1 });
    expect(await postTalentRelease(deps(), request({ period: '1', result: 'pm' }, [1], BIG))).toMatchObject({ status: 302 });
    expect(await postRelease(deps(), request({}, [1], BIG))).toMatchObject({ status: 302 });
    expect((await rowsOf(ctx.tenantId, 'report_releases')).map((r) => r.cycle_id)).toEqual([1]);
  });
});

describe('the tables are admin-gated', () => {
  const HELD = ['result_pins', 'leader_releases', 'result_releases', 'talent_releases', 'report_releases', 'users', 'cycles', 'app_settings', 'rating_records'] as const;
  const seed = async (): Promise<void> => {
    await world();
    await put('result_pins', [{ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'ME' }]);
    for (const name of ['leader_releases', 'result_releases']) await put(name, [{ cycle_id: 1, subject_id: 1, kind: 'pm' }]);
    for (const name of ['talent_releases', 'report_releases']) await put(name, [{ cycle_id: 1, subject_id: 1 }]);
    await put('app_settings', [{ key: 'min_valid', value: '1' }]);
    await put('rating_records', [{ cycle_id: 1, subject_id: 1, employee_id: 'E1' }]);
  };
  const tables = { result_pins: y.onehrYeResultPin, leader_releases: y.onehrYeLeaderRelease, result_releases: y.onehrYeResultRelease, talent_releases: y.onehrYeTalentRelease,
    report_releases: y.onehrYeReportRelease, users: y.onehrYePerson, cycles: y.onehrYeCycle, app_settings: y.onehrYeAppSetting, rating_records: y.onehrYeRatingRecord };
  const visible = async (as: SessionContext): Promise<number[]> => withTenant(as, async (tx) => {
    const out: number[] = [];
    for (const name of HELD) out.push((await tx.select().from(tables[name])).length);
    return out;
  });

  it('enables RLS on every table: one admin policy each, leaders only read their own reach, and the rest only narrow', async () => {
    const SUPER_ONLY = ['result_pin', 'rating_record', 'tb_round', 'talent_history', 'response', 'cycle_statement', 'tc_assessment', 'tc_assignment', 'tc_score', 'tc_band_weight',
      'kpi_approval', 'kpi_result', 'calib_session', 'calib_adjustment', 'late_band_pin', 'curve_pass', 'tbox_person', 'tbox_saved', 'tb_round1_mark', 'release_facts'];
    // No policy, and no privilege for the application: reached through functions only.
    const SHUT = ['chair_call', 'offline_band', 'profile_follow', 'repin_queue'];
    // 12820 and 12770: what a leader's pages read, for the people, units or groups they reach.
    const LED = ['app_setting', 'bu_lock', 'buceo_seat', 'calib_bu_group', 'calib_bu_group_left', 'calib_bu_group_out', 'calib_bu_group_person', 'calib_bu_group_unit', 'calib_bu_panel',
      'calib_session', 'calib_unit_join', 'cycle', 'cycle_exclusion', 'cycle_module', 'cycle_participant', 'group_lock', 'kpi_target', 'offline_result', 'pbt_achievement', 'person', 'pm_group',
      'pm_group_member', 'result_release', 'talent_release', 'user_role', 'user_role_module'];
    type Policy = { name: string; cmd: string; permissive: boolean; uses: string | null; checks: string | null };
    // Policies of the calculation's login are left out: checked whole in onehr-yearend-repin-queue.test.ts.
    const got = await owner.db.execute(sql`select substr(c.relname, 10) as name, c.relrowsecurity as enabled,
      has_table_privilege('ai_hr_app', c.oid, 'select, insert, update, delete, truncate, references, trigger') or has_any_column_privilege('ai_hr_app', c.oid, 'select, insert, update, references') as granted,
      coalesce((select json_agg(json_build_object('name', p.polname, 'cmd', p.polcmd::text, 'permissive', p.polpermissive, 'uses', pg_get_expr(p.polqual, c.oid), 'checks', pg_get_expr(p.polwithcheck, c.oid)))
        from pg_policy p where p.polrelid = c.oid and not 'ai_hr_ye_calc'::regrole = any(p.polroles)), '[]') as policies
      from pg_class c where c.relkind = 'r' and c.relname like 'onehr\_ye\_%'`) as unknown as { name: string; enabled: boolean; granted: boolean; policies: Policy[] }[];
    expect(got.length).toBe(69); // 21 of 12010, 35 of 12020, the re-pin queue of 12030 and 12 of later steps
    expect(got.filter((t) => !t.enabled).map((t) => t.name)).toEqual([]);
    expect(got.filter((t) => !t.policies.length).map((t) => t.name).sort()).toEqual(SHUT);
    expect(got.filter((t) => !t.granted).map((t) => t.name).sort()).toEqual(SHUT);
    const led = (p: Policy): boolean => p.permissive && p.name.endsWith('_leader');
    expect(got.filter((t) => t.policies.some(led)).map((t) => t.name).sort()).toEqual(LED);
    for (const t of got.filter((g) => g.policies.length)) {
      const main = t.policies.filter((p) => p.permissive && !led(p));
      expect(main, t.name).toHaveLength(1);
      for (const rule of [main[0]!.uses, main[0]!.checks]) if (rule !== null) {
        expect(rule, t.name).toContain('current_tenant_id');
        expect(rule, t.name).toContain(SUPER_ONLY.includes(t.name) ? 'onehr_ye_super' : 'onehr_admin');
      }
      for (const p of t.policies.filter(led)) {
        expect([p.cmd, p.checks], p.name).toEqual(['r', null]);
        expect(p.uses, p.name).toContain('current_tenant_id');
        expect(p.uses, p.name).toMatch(/onehr_ye_(reach|me)/);
      }
      for (const p of t.policies.filter((q) => !q.permissive)) for (const rule of [p.uses, p.checks]) if (rule !== null) expect(rule, p.name).toContain('onehr_ye_super');
    }
  });

  it('shows the super admin the rows, an hr_admin all but the pins and rating records, and an employee or another tenant nothing', async () => {
    await seed();
    expect(await visible(ctx)).toEqual(HELD.map(() => 1));
    expect(await visible(adminCtx(base))).toEqual(HELD.map((n) => (n === 'result_pins' || n === 'rating_records' ? 0 : 1)));
    expect(await visible(employee)).toEqual(HELD.map(() => 0));
    expect(await visible(otherCtx)).toEqual(HELD.map(() => 0));
    expect(await visible({ ...employee, roles: ['hr_admin'] })).toEqual(HELD.map(() => 0)); // a claimed role is not enough: the database is asked
  });

  it('lets neither write: no delete of a leader release, no new release, no change to a pin', async () => {
    await seed();
    for (const as of [employee, otherCtx]) {
      await withTenant(as, async (tx) => {
        await tx.delete(y.onehrYeLeaderRelease);
        await tx.delete(y.onehrYeResultPin);
        await tx.update(y.onehrYeResultPin).set({ band: 'x' });
      });
      await expect(withTenant(as, (tx) => tx.insert(y.onehrYeResultRelease).values({ tenantId: base.tenantId, cycleId: 1, subjectId: 2, kind: 'pm' }))).rejects.toThrow();
      await expect(withTenant(as, (tx) => tx.insert(y.onehrYeActivityLog).values({ tenantId: base.tenantId, action: 'x' }))).rejects.toThrow();
    }
    expect(await count('leader_releases')).toBe(1);
    expect((await rowsOf(ctx.tenantId, 'result_pins')).map((p) => p.band)).toEqual(['ME']);
  });

  it("refuses a person linked to another tenant's employment", async () => {
    const [p] = await owner.db.insert(schema.person).values({ tenantId: base.tenantId, fullName: 'Own', primaryEmail: 'own-fk@t.local' }).returning({ id: schema.person.id });
    const [e] = await owner.db.insert(schema.employment).values({ tenantId: base.tenantId, personId: p.id, companyId: base.companyId, hiredOn: '2020-01-01' }).returning({ id: schema.employment.id });
    const link = (tenantId: string) => owner.db.insert(y.onehrYePerson).values({ tenantId, id: 500, employmentId: e.id, role: 'user', fullName: 'L' });
    await expect(link(otherCtx.tenantId)).rejects.toThrow();
    await link(base.tenantId);
    expect((await owner.db.select().from(y.onehrYePerson).where(eq(y.onehrYePerson.id, 500))).length).toBe(1);
  });
});
