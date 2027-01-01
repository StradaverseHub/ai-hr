import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, withTenant, type SessionContext, type Tx } from '../db/client';
import * as y from '../db/onehr-yearend-schema';
import type { LockHooks } from '../packs/performance/onehr/yearend-calibration-lock-service';
import type { BuceoHooks } from '../packs/performance/onehr/yearend-calibration-unlock-buceo-service';
import type { UnlockHooks } from '../packs/performance/onehr/yearend-calibration-unlock-service';
import type { GroupLockHooks } from '../packs/performance/onehr/yearend-calibration-group-service';
import { properName } from '../packs/performance/onehr/source-guards';
import { drainYearendRepinsSoon, repinSweepFailed } from '../packs/performance/onehr/yearend-repin-drain';
import { drainRepinQueue, enqueueRepin, repinErrorText, repinFaultIsSystemic, repinRefresh, type RepinDrainDeps } from '../packs/performance/onehr/yearend-repin-queue';
import { requireYearendSuper } from '../packs/performance/onehr/yearend-super-gate';
import { adminCtx, closeAll, createAppUser, owner, seedBase } from './harness';
import { openYearend, calcTestUrl, closeYearend, load, truncateYearend } from './support/yearend-release-db';

// Year-End step 8d: the re-pin queue's drain, over the real loaders and the calculation's own login. Every value here is invented.
let admin: SessionContext; let other: SessionContext; let plain: SessionContext;
/** The tenant-wide super admins, who may ask for any event. Who else may is in onehr-yearend-repin-queue.test.ts. */
let boss: SessionContext; let otherBoss: SessionContext;
let calc: ReturnType<typeof createDb>;
let deps: RepinDrainDeps;
const q = y.onehrYeRepinQueue;
const T1 = '2030-01-01 09:00:00';

const superOf = async (s: SessionContext): Promise<SessionContext> => ({ ...s, userId: await createAppUser(s.tenantId, null, 'super_admin'), roles: ['super_admin'] });

beforeAll(async () => {
  await openYearend();
  const base = await seedBase();
  admin = adminCtx(base);
  other = adminCtx(await seedBase());
  plain = { ...admin, userId: await createAppUser(base.tenantId, null, 'employee'), roles: ['employee'] };
  boss = await superOf(admin); otherBoss = await superOf(other);
  calc = createDb(calcTestUrl(), { max: 4 });
  deps = {
    withTenant: (ctx, fn) => calc.withTenant(ctx as SessionContext, fn),
    names: { properName: (v) => String(properName(v)), displayCompany: (_bg, company) => String(properName(company)) }, env: {},
  };
});
beforeEach(truncateYearend);
afterAll(async () => { await calc?.client.end(); await closeYearend(); await closeAll(); });

/** Two people under one HOD who moved both to BE and locked; both released pins still say ME. */
async function seed(as = admin, { cycle = {}, person = {}, pins = [1, 2], record = [] as Record<string, unknown>[] } = {}): Promise<void> {
  const world: Record<string, Record<string, unknown>[]> = {
    cycles: [{ id: 1, name: 'Cycle A', half: 2, is_active: 1, no_potential: 0, ...cycle }],
    users: [1, 2].map((id): Record<string, unknown> => ({ id, business_group: 'BGA', company: 'CoA', bu_key: 'CoA', role: 'user', hod_id: 9, ...(id === 1 ? person : {}) }))
      .concat({ id: 9, business_group: 'BGA', company: 'CoA', bu_key: 'CoA', role: 'user', hod_role: 1 }),
    pm_calibration_sessions: [{ id: 1, cycle_id: 1, tier: 'hod', scope_key: '9', locked_at: T1, locked_by: 9 }],
    pm_calibration_adjustments: [1, 2].map((id) => ({ session_id: 1, subject_id: id, adjusted_band: 'BE', justification: 'invented', adjusted_by: 9, adjusted_at: T1 })),
    result_pins: pins.map((id) => ({ cycle_id: 1, subject_id: id, kind: 'pm', band: 'ME', stage: 'Final', business_group: 'BGA', company: 'CoA', hod_id: 9 })),
    ...(record.length ? { rating_records: record } : {}),
  };
  for (const [name, rows] of Object.entries(world)) if (rows.length) await load(as.tenantId, name, rows);
}
const ask = (ids: number[], event = 'pm_final_band', as = boss, axes?: string[], config: number | null = null) =>
  withTenant(as, (tx) => enqueueRepin(tx, 1, ids, event, config, axes));
const pins = async (tenantId = admin.tenantId): Promise<Record<number, string | null>> => Object.fromEntries((await owner.db.select().from(y.onehrYeResultPin)
  .where(and(eq(y.onehrYeResultPin.tenantId, tenantId), eq(y.onehrYeResultPin.kind, 'pm')))).map((r) => [r.subjectId, r.band]));
const queue = () => owner.db.select().from(q).orderBy(asc(q.id));
const drain = (d = deps, tenantId = admin.tenantId) => drainRepinQueue(tenantId, d);
const none = { people: 0, corrected: 0, failed: 0, cappedOut: false };

/** Subject 2's pin can't be written while `fn` runs. */
async function withBadPin(fn: () => Promise<void>): Promise<void> {
  await owner.db.execute(sql.raw(`create function ye8d_boom() returns trigger language plpgsql as $$ begin if new.subject_id = 2 then raise exception 'band BE'; end if; return new; end $$`));
  await owner.db.execute(sql.raw('create trigger ye8d_boom before update on onehr_ye_result_pin for each row execute function ye8d_boom()'));
  try { await fn(); } finally { await owner.db.execute(sql.raw('drop function ye8d_boom() cascade')); }
}

describe('drainRepinQueue', () => {
  it('corrects the released result and empties the queue; a second run finds nothing', async () => {
    await seed();
    expect(await ask([1])).toBe(1);
    expect(await pins()).toEqual({ 1: 'ME', 2: 'ME' });
    expect(await drain()).toEqual({ ...none, people: 1, corrected: 1 });
    expect(await pins()).toEqual({ 1: 'BE', 2: 'ME' }); // only who was asked for
    expect(await queue()).toEqual([]);
    expect(await drain()).toEqual(none);
    await ask([1]); // asked again, already right
    expect((await drain()).people).toBe(1);
    expect(await pins()).toEqual({ 1: 'BE', 2: 'ME' });
  });
  it('does a person once, however many rows they have', async () => {
    await seed();
    await ask([1, 1, 2]); await ask([1], 'pm_calib_lock_hod'); await ask([1], 'chair_lock');
    expect((await queue()).length).toBe(4);
    expect(await drain()).toEqual({ ...none, people: 2, corrected: 2 });
    expect(await queue()).toEqual([]);
  });
  it('two drains at once share the work: nobody is done twice', async () => {
    await seed();
    await ask([1, 2]);
    // Both have picked the same people before either corrects them.
    let waiting = 0; let open!: () => void; const both = new Promise<void>((r) => { open = r; });
    const met = (): RepinDrainDeps => {
      let first = true;
      return { ...deps, withTenant: async (ctx, fn) => {
        const out = await deps.withTenant(ctx, fn);
        if (first) { first = false; waiting += 1; if (waiting === 2) open(); await both; }
        return out;
      } };
    };
    const [a, b] = await Promise.all([drain(met()), drain(met())]);
    expect([a.people + b.people, a.corrected + b.corrected, a.failed + b.failed]).toEqual([2, 2, 0]);
    expect(await pins()).toEqual({ 1: 'BE', 2: 'BE' });
    expect(await queue()).toEqual([]);
  });
  it('a re-pin that fails keeps the user\'s change and its row, holds nobody else, and is retried when due', async () => {
    await seed();
    await withBadPin(async () => {
      await withTenant(boss, async (tx) => {
        await tx.insert(y.onehrYeActivityLog).values({ tenantId: admin.tenantId, action: 'invented_change' });
        await enqueueRepin(tx, 1, [1, 2], 'pm_final_band', null);
      });
      expect(await drain()).toEqual({ people: 1, corrected: 1, failed: 1, cappedOut: false });
      expect(await pins()).toEqual({ 1: 'BE', 2: 'ME' });
      expect((await owner.db.select().from(y.onehrYeActivityLog).where(eq(y.onehrYeActivityLog.tenantId, admin.tenantId))).map((l) => l.action)).toEqual(['invented_change']);
      const [row, ...rest] = await queue();
      expect(rest).toEqual([]);
      expect(row).toMatchObject({ subjectId: 2, attempts: 1, lastError: 'database error P0001' }); // never the message: it can hold a result
      const wait = +new Date(row.nextAttemptAt) - Date.now();
      expect(wait).toBeGreaterThan(30_000); expect(wait).toBeLessThan(61_000);
      expect(await drain()).toEqual(none); // not due
      await owner.db.update(q).set({ nextAttemptAt: sql`now()` });
      expect((await drain()).failed).toBe(1);
      const [again] = await queue();
      expect(again.attempts).toBe(2);
      expect(+new Date(again.nextAttemptAt) - Date.now()).toBeGreaterThan(90_000);
    });
    await owner.db.update(q).set({ nextAttemptAt: sql`now()` });
    expect(await drain()).toEqual({ ...none, people: 1, corrected: 1 });
    expect(await pins()).toEqual({ 1: 'BE', 2: 'BE' });
    expect(await queue()).toEqual([]);
  });
  it('a request that arrives while a drain is correcting is left for the next batch, not deleted unseen', async () => {
    await seed();
    await ask([1]);
    let calls = 0; const seen: number[] = [];
    await drain({ ...deps, withTenant: (ctx, fn) => deps.withTenant(ctx, async (tx) => {
      calls += 1;
      const out = await fn(tx);
      if (calls === 2) { await ask([1], 'chair_lock'); seen.push((await queue()).length); } // committed before this batch's delete is
      return out;
    }) });
    expect(seen).toEqual([2]);
    expect(calls).toBe(5); // pick, batch, pick, batch, pick: the late row had a batch of its own
    expect(await queue()).toEqual([]);
  });
  it('a request that lands between the read and the delete is kept: rows go by id, not by person', async () => {
    await seed();
    await ask([1]);
    await owner.db.execute(sql.raw(`create function ye8d_late() returns trigger language plpgsql security definer as $$ begin
      insert into onehr_ye_repin_queue (tenant_id, cycle_id, subject_id, event, requested_by) values (new.tenant_id, new.cycle_id, new.subject_id, 'chair_lock', gen_random_uuid()); return new; end $$`));
    await owner.db.execute(sql.raw('create trigger ye8d_late before update on onehr_ye_result_pin for each row execute function ye8d_late()'));
    try { expect(await drain()).toEqual({ ...none, people: 2, corrected: 1 }); } finally { await owner.db.execute(sql.raw('drop function ye8d_late() cascade')); }
    expect(await pins()).toEqual({ 1: 'BE', 2: 'ME' });
    expect(await queue()).toEqual([]);
  });
  it('a 360 score is valid by the ACTIVE cycle\'s minimum, not the corrected cycle\'s', async () => {
    const world: Record<string, Record<string, unknown>[]> = {
      cycles: [{ id: 1, name: 'Cycle A', half: 2, is_active: 0, no_potential: 0, low_max: 1, mid_max: 3, min_valid: 9 }, { id: 2, name: 'Cycle B', half: 1, is_active: 1, no_potential: 0, min_valid: 1 }],
      users: [1, 11].map((id) => ({ id, business_group: 'BGA', company: 'CoA', bu_key: 'CoA', role: 'user', job_grade: '12', is_demo: 0 })),
      cycle_statements: [1, 2, 3, 4].map((id) => ({ id, cycle_id: 1, tier_n: 1, is_future: 0 })),
      assignments: [{ id: 1, cycle_id: 1, subject_id: 1, assessor_id: 11, status: 'submitted', archived: 0 }],
      responses: ['yes', 'yes', 'no', 'no'].map((answer, i) => ({ assignment_id: 1, statement_id: i + 1, answer })),
      result_pins: [{ cycle_id: 1, subject_id: 1, kind: 'pot', band: 'Low', stage: 'Final', business_group: 'BGA', company: 'CoA' }],
    };
    for (const [name, rows] of Object.entries(world)) await load(admin.tenantId, name, rows);
    await ask([1], 'calib_unlock_bugrp', boss, ['pot']);
    expect(await drain()).toEqual({ ...none, people: 1, corrected: 1 });
    const [pin] = await owner.db.select().from(y.onehrYeResultPin).where(eq(y.onehrYeResultPin.tenantId, admin.tenantId));
    expect(pin.band).toBe('Mid');
    expect(JSON.parse(String(pin.detail))).toMatchObject({ score_valid: true });
  });
  it('uses the config cycle the request carried, the last request\'s when there are several', async () => {
    const world: Record<string, Record<string, unknown>[]> = {
      cycles: [{ id: 1, name: 'Cycle A', half: 2, is_active: 1, no_potential: 0, low_max: 1, mid_max: 3, min_valid: 1 }, { id: 2, name: 'Cycle B', half: 1, is_active: 0, no_potential: 0, min_valid: 9 }],
      users: [1, 11].map((id) => ({ id, business_group: 'BGA', company: 'CoA', bu_key: 'CoA', role: 'user', job_grade: '12', is_demo: 0 })),
      cycle_statements: [1, 2, 3, 4].map((id) => ({ id, cycle_id: 1, tier_n: 1, is_future: 0 })),
      assignments: [{ id: 1, cycle_id: 1, subject_id: 1, assessor_id: 11, status: 'submitted', archived: 0 }],
      responses: ['yes', 'yes', 'no', 'no'].map((answer, i) => ({ assignment_id: 1, statement_id: i + 1, answer })),
      result_pins: [{ cycle_id: 1, subject_id: 1, kind: 'pot', band: 'High', stage: 'Final', business_group: 'BGA', company: 'CoA' }],
    };
    for (const [name, rows] of Object.entries(world)) await load(admin.tenantId, name, rows);
    const bandAfter = async (...configs: (number | null)[]): Promise<unknown> => {
      for (const c of configs) await ask([1], 'calib_unlock_bugrp', boss, ['pot'], c);
      expect((await drain()).failed).toBe(0);
      const [pin] = await owner.db.select().from(y.onehrYeResultPin).where(eq(y.onehrYeResultPin.tenantId, admin.tenantId));
      return pin.band;
    };
    // Cycle A takes one rater, cycle B nine: under B's minimum the 360 isn't valid and there's no band.
    expect(await bandAfter(1)).toBe('Mid');
    expect(await bandAfter(2)).toBeNull();
    expect(await bandAfter(null)).toBe('Mid'); // none named: the active one
    expect(await bandAfter(1, 2)).toBeNull();
    expect(await bandAfter(2, 1)).toBe('Mid');
  });
  it.each([
    ['an Early Year cycle', { cycle: { half: 0 } }],
    ['a frozen record', { record: [{ cycle_id: 1, subject_id: 1, employee_id: 'EXAMPLE-1', frozen_at: T1 }] }],
    ['nothing released', { pins: [] as number[] }],
  ])('%s: nothing is corrected and the row goes', async (_name, world) => {
    await seed(admin, world);
    await ask([1]);
    expect(await drain()).toEqual({ ...none, people: 1 });
    expect((await pins())[1]).toBe(world && 'pins' in world ? undefined : 'ME');
    expect(await queue()).toEqual([]);
  });
  it('a scope\'s event leaves a person who has moved out of it; an event about that person does not', async () => {
    await seed(admin, { person: { company: 'CoB', bu_key: 'CoB' } });
    await ask([1, 2], 'pm_calib_lock_hod');
    expect((await drain()).corrected).toBe(1);
    expect(await pins()).toEqual({ 1: 'ME', 2: 'BE' });
    await ask([1], 'pm_final_band');
    await drain();
    expect((await pins())[1]).toBe('BE');
  });
  it('re-pins the axes the caller named, and no other', async () => {
    await seed();
    await ask([1], 'calib_unlock_bugrp', boss, ['pot']);
    await drain();
    expect((await pins())[1]).toBe('ME');
    await ask([1], 'calib_unlock_bugrp', boss, ['pm']);
    await drain();
    expect((await pins())[1]).toBe('BE');
  });
  it('drains one tenant and leaves the other\'s alone', async () => {
    await seed(); await seed(other);
    await ask([1]); await ask([1], 'pm_final_band', otherBoss);
    await drain();
    expect([await pins(), await pins(other.tenantId)]).toEqual([{ 1: 'BE', 2: 'ME' }, { 1: 'ME', 2: 'ME' }]);
    expect((await queue()).map((r) => r.tenantId)).toEqual([other.tenantId]);
  });
});

describe('a fault that is nobody\'s data', () => {
  const due = async () => (await queue()).map((r) => [r.subjectId, r.attempts, +new Date(r.nextAttemptAt) <= Date.now() + 1000]);
  it('a missing grant backs nobody off: the rows stay due, and the next drain after the fix corrects them', async () => {
    await seed();
    await ask([1, 2]);
    let calls = 0;
    // Role grants are per database, so this touches no other test file.
    await owner.db.execute(sql.raw('revoke select on onehr_ye_calib_session from ai_hr_ye_calc'));
    try {
      const counted: RepinDrainDeps = { ...deps, withTenant: (ctx, fn) => { calls += 1; return deps.withTenant(ctx, fn); } };
      expect(await drain(counted)).toEqual({ ...none, failed: 2 });
    } finally { await owner.db.execute(sql.raw('grant select on onehr_ye_calib_session to ai_hr_ye_calc')); }
    expect(calls).toBe(2); // the pick and the batch: it stopped there
    expect(await due()).toEqual([[1, 0, true], [2, 0, true]]);
    expect(await drain()).toEqual({ ...none, people: 2, corrected: 2 });
  });
  it('one that starts while people are done one by one stops there too', async () => {
    await seed();
    await ask([1, 2]);
    let calls = 0;
    const flaky: RepinDrainDeps = { ...deps, withTenant: async (ctx, fn) => {
      calls += 1;
      if (calls === 2) throw new Error('invented'); // the batch
      if (calls === 4) throw new Error('q', { cause: { code: 'ECONNRESET' } }); // the second person
      return deps.withTenant(ctx, fn);
    } };
    expect(await drain(flaky)).toEqual({ people: 1, corrected: 1, failed: 1, cappedOut: false });
    expect(calls).toBe(4);
    expect(await due()).toEqual([[2, 0, true]]);
  });
  it('several people failing the same way wait a minute, however often; one alone waits longer each time', async () => {
    await seed();
    await ask([1, 2]);
    const broken: RepinDrainDeps = { ...deps, env: new Proxy({}, { get: () => { throw new Error('yearend: invented set-up fault'); } }) };
    for (let n = 0; n < 3; n += 1) {
      expect(await drain(broken)).toEqual({ ...none, failed: 2 });
      for (const r of await queue()) {
        expect(r).toMatchObject({ attempts: 0, lastError: 'yearend: invented set-up fault' });
        const wait = +new Date(r.nextAttemptAt) - Date.now();
        expect(wait).toBeGreaterThan(30_000); expect(wait).toBeLessThan(61_000);
      }
      await owner.db.update(q).set({ nextAttemptAt: sql`now()` });
    }
    await owner.db.delete(q).where(eq(q.subjectId, 2));
    expect((await drain(broken)).failed).toBe(1);
    expect((await queue()).map((r) => r.attempts)).toEqual([1]);
  });
  it.each([
    ['42501', true], ['42P01', true], ['42883', true], ['08006', true], ['28P01', true], ['3D000', true], ['53300', true], ['57P01', true], ['58030', true],
    ['ECONNREFUSED', true], ['CONNECTION_CLOSED', true], ['P0001', false], ['22P02', false], ['23505', false], ['40P01', false], ['57014', false], [42501, false],
  ])('%s: the system\'s fault is %s', (code, systemic) => {
    expect(repinFaultIsSystemic(new Error('q', { cause: { code } }))).toBe(systemic);
    expect(repinFaultIsSystemic({ code })).toBe(systemic);
  });
  it('the timer raises the alarm for a failure, a full run or any row still waiting', () => {
    expect(repinSweepFailed(none, { rows: 0 })).toBe(false);
    expect(repinSweepFailed({ ...none, people: 3, corrected: 3 }, { rows: 0 })).toBe(false);
    expect(repinSweepFailed(none, { rows: 1 })).toBe(true); // in its back-off: this run did not even try it
    expect(repinSweepFailed({ ...none, failed: 1 }, { rows: 0 })).toBe(true);
    expect(repinSweepFailed({ ...none, cappedOut: true }, { rows: 0 })).toBe(true);
  });
});

describe('enqueueRepin and repinRefresh', () => {
  it('adds nothing for an event that re-pins nothing, no people, no cycle or no axes, and refuses an axis it can\'t re-pin', async () => {
    const add = (cycle: number, ids: number[], event: string, axes?: string[]) => withTenant(boss, (tx) => enqueueRepin(tx, cycle, ids, event, null, axes));
    for (const [cycle, ids, event, axes] of [[1, [1], 'kpi_saved'], [1, [], 'pm_final_band'], [1, [0], 'pm_final_band'], [0, [1], 'pm_final_band'], [1, [1], 'pm_final_band', []]] as const) {
      expect(await add(cycle, [...ids], event, axes && [...axes])).toBe(0);
    }
    await expect(add(1, [1], 'pm_final_band', ['kpi'])).rejects.toThrow('can re-pin pm and pot only');
    expect(await queue()).toEqual([]);
  });
  it('fits the calibration services\' ports, queues in their transaction and starts one drain, after commit', async () => {
    await seed();
    const started: string[] = []; const after: (() => void | Promise<void>)[] = [];
    await withTenant(boss, async (tx) => {
      const r = repinRefresh(tx, boss.tenantId, 1, (w) => { after.push(w); }, (t) => { started.push(t); });
      const lock: Pick<LockHooks, 'recordRefresh'> = r; const unlock: Pick<UnlockHooks, 'recordRefreshAxes'> = r;
      const buceo: Pick<BuceoHooks, 'recordRefreshAxes'> = r; const group: Pick<GroupLockHooks, 'recordRefresh'> = r;
      await lock.recordRefresh(1, [1], 'kpi_saved', 9);
      expect(after.length).toBe(0); // nothing queued, nothing to start
      await lock.recordRefresh(1, [1], 'pot_calib_lock_buceo', 9);
      await buceo.recordRefreshAxes(1, [2], 'calib_unlock_buceo', 9, ['pm', 'pot']);
      await unlock.recordRefreshAxes(1, [2], 'calib_unlock_bugrp', 9, ['pot']);
      await group.recordRefresh(1, [1], 'pm_group_lock');
    });
    expect((await queue()).every((r) => r.configCycleId === 1)).toBe(true);
    expect((await queue()).map((r) => [r.subjectId, r.event, r.axes])).toEqual([[1, 'pot_calib_lock_buceo', null], [2, 'calib_unlock_buceo', ['pm', 'pot']], [2, 'calib_unlock_bugrp', ['pot']], [1, 'pm_group_lock', null]]);
    expect([after.length, started]).toEqual([1, []]);
    await after[0]();
    expect(started).toEqual([plain.tenantId]);
  });
  it('a user\'s write that rolls back takes its request with it', async () => {
    await seed();
    await expect(withTenant(boss, async (tx) => { expect(await enqueueRepin(tx, 1, [1], 'pm_final_band', null)).toBe(1); throw new Error('undo'); })).rejects.toThrow('undo');
    expect(await queue()).toEqual([]);
  });
});

describe('drainYearendRepinsSoon', () => {
  it('reports a drain that fails and throws nothing', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loose: unknown[] = []; const note = (e: unknown) => { loose.push(e); };
    process.on('unhandledRejection', note);
    try {
      for (const bad of [async () => { throw new Error('band BE'); }, () => { throw new Error('band BE'); }]) expect(drainYearendRepinsSoon('t1', bad)).toBeUndefined();
      drainYearendRepinsSoon('t1', async () => ({ ...none, failed: 3 }));
      await new Promise((r) => { setTimeout(r, 20); });
      expect(said.mock.calls.map(([m]) => m)).toEqual(expect.arrayContaining([
        'Year-End re-pin did not run for tenant t1: failed: Error', 'Year-End re-pin: 3 left to retry for tenant t1']));
      expect(said).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(said.mock.calls)).not.toContain('band BE');
      expect(loose).toEqual([]);
    } finally { process.off('unhandledRejection', note); said.mockRestore(); }
  });
  it('repinErrorText keeps a code or our own words, never a parameter', () => {
    expect(repinErrorText(new Error('q', { cause: { code: '42501', message: 'x' } }))).toBe('database error 42501');
    expect(repinErrorText(new Error('yearend: no cycle'))).toBe('yearend: no cycle');
    expect(repinErrorText(new TypeError('band BE'))).toBe('failed: TypeError');
  });
});

describe('requireYearendSuper', () => {
  const gate = (tenantId: string) => (tx: Tx) => requireYearendSuper(tx, tenantId, 'the result').then(() => 'ok', (e: Error) => e.message);
  it('takes the calculation\'s login and a tenant-wide super admin, each for their own tenant, and nobody else', async () => {
    const no = 'yearend: the result can be read by the tenant-wide super admin only';
    expect(await deps.withTenant({ tenantId: admin.tenantId }, gate(admin.tenantId))).toBe('ok');
    expect(await deps.withTenant({ tenantId: admin.tenantId }, gate(other.tenantId))).toBe(no);
    const superAdmin = { ...admin, userId: await createAppUser(admin.tenantId, null, 'super_admin'), roles: ['super_admin'] } as SessionContext;
    expect(await withTenant(superAdmin, gate(admin.tenantId))).toBe('ok');
    expect(await withTenant(superAdmin, gate(other.tenantId))).toBe(no);
    expect(await withTenant(admin, gate(admin.tenantId))).toBe(no); // an HR administrator is not one
    expect(await withTenant(plain, gate(admin.tenantId))).toBe(no);
    expect(await owner.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${admin.tenantId}, true)`);
      return gate(admin.tenantId)(tx as unknown as Tx);
    })).toBe(no); // the owner's login is not the calculation's
  });
});
