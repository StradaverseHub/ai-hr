/**
 * Board 0daeb440 — "Leave source is unavailable; review it again." A save of an entitlement table's employees, or of any other
 * leave setting, waits its turn for the leave settings instead of refusing because one step of a background recalculation or an
 * application holds them. On the real database, through the server actions and with the real words:
 *  A. a selection saved while they are held is saved, and says how many employees are in the table; held past the bound it is
 *     refused, nothing is written, and the words say what is going on: with figures for the administrator's own work, without for
 *     anybody else's; creating a table, stopping one and a leave type tab's Save refuse with the same words, the tab once;
 *  B. the reported journey: a table is created and its employees saved at once, then edited, made the default, chosen by group and
 *     another one stopped, all while the recalculations those saves start are running: every save is applied, no step fails, and
 *     the balances end as the last configuration says;
 *  C. the same while the Automatic Entitlement Scheduler (board dea9ee30) is on its run: the saves are applied, the run ends
 *     without a failure and everybody has their days once; a save that does not get its turn is told that the scheduler is running.
 * How the lock itself waits: test/leave-dependency-lock.test.ts. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/entitlement-tables' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { default: messages } = await import('../messages/en.json');
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({ locale: 'en', messages: messages as never, namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never }),
  };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { saveLeaveTypeTabAction } from '../app/admin/actions';
import {
  retireEntitlementTemplateAction,
  setLeaveTypeDefaultTemplateAction,
  updateEntitlementTemplateAction,
} from '../app/admin/leave/entitlements/templates/actions';
import { checkNewEntitlementTableAction, createEntitlementTableAction } from '../app/admin/leave/entitlements/templates/create-actions';
import { saveEntitlementSelectionAction, searchEntitlementSelectionAction } from '../app/admin/leave/entitlements/templates/selection-actions';
import { updateLeaveType } from '../core/admin';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { createEntitlementTemplate, setLeaveTypeDefaultTemplate } from '../core/entitlement-template';
import { openLeaveYear, reprojectEntitlementForLeaveTypeCohort } from '../core/leave';
import { createLeaveRecalcJob } from '../core/leave-cohort-job';
import { lockLeaveDependenciesTx, lockLeaveDependencyConfigurationTx } from '../core/leave-dependency-lock';
import { leaveRecalcJobHandler } from '../core/leave-follow-up-worker';
import { saveLeaveTypeSchedule } from '../core/leave-type-schedule';
import { hireEmployee } from '../core/org';
import type { Tx } from '../db/client';
import * as schema from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import type { SelectionOp } from '../packs/leave/service';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { moment, scheduleWorld, type ScheduleWorld } from './helpers/leave-schedule-world';
import { holdLock, savesWaiting, saveTakingItsTurn } from './helpers/leave-settings-turn';

const TODAY = todayInKualaLumpur();
const YEAR = Number(TODAY.slice(0, 4));
/** Tables from the year before, so a table can be stopped on any day the tests run. */
const FROM = `${YEAR - 1}-01-01`;
const flat = (days: number) => [{ fromYears: 0, toYears: null, days }];
const OTHER = 'Nothing was changed yet. Other leave work is using these settings right now. Try again in about a minute.';

let b: Base;
let people: string[];
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  state.session = adminCtx(b);
  people = [];
  for (let i = 0; i < 16; i++) {
    const { employmentId } = await hireEmployee(adminCtx(b), {
      person: { fullName: `Fictional Person ${String(i).padStart(2, '0')}`, primaryEmail: `turn_${randomUUID().slice(0, 8)}@t.local` },
      companyId: b.companyId, departmentId: i % 2 ? b.deptA : b.deptB, employmentType: 'full_time', hiredOn: `${2018 + (i % 5)}-03-04`,
    });
    people.push(employmentId);
  }
});

const table = async (name: string, days: number, leaveTypeId = b.annualLeaveTypeId, validFrom = FROM) => (await createEntitlementTemplate(adminCtx(b), { leaveTypeId, name, serviceBands: flat(days), validFrom })).lineageId;
/** One step of a recalculation, or an application being sent, as far as a save can tell. */
const inUse = (tx: Tx) => lockLeaveDependenciesTx(tx, b.tenantId, [people[0]]);
type Choice = { mode: 'named'; ops: SelectionOp[] } | { mode: 'criteria'; criteria: Record<string, unknown> };
const named = (ids: string[]): Choice => ({ mode: 'named', ops: [{ kind: 'clear' }, { kind: 'add', employmentIds: ids }] });
async function basisOf(templateLineageId: string, choice: Choice): Promise<string> {
  const read = await searchEntitlementSelectionAction({ templateLineageId, selection: choice });
  if (!read.ok) throw new Error(read.error);
  return read.value.check!.basis;
}
const save = (templateLineageId: string, choice: Choice, basis: string) => saveEntitlementSelectionAction({ templateLineageId, ...choice, basis });
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [name, value] of Object.entries({ tablesLeaveTypeId: b.annualLeaveTypeId, ...fields })) fd.set(name, value);
  return fd;
};
/** Create Table, as the page that creates one presses it (1472380d): the figures first, then the creation that sends them back. */
async function create(name: string, days: number, leaveTypeId = b.annualLeaveTypeId, validFrom = FROM) {
  const draft = { leaveTypeId, name, validFrom, selection: null, settled: [] };
  const read = await checkNewEntitlementTableAction({ draft });
  if (!read.ok) throw new Error(read.error);
  return createEntitlementTableAction({ draft, serviceBands: flat(days), carry: {}, basis: read.value.check!.basis });
}
/** Where an action of the page sends HR, and the message it shows there. */
async function sent(action: Promise<unknown>) {
  const error = await action.then(() => null, (e: Error) => e);
  const url = new URL(/^NEXT_REDIRECT (.*)$/.exec(error?.message ?? '')?.[1] ?? `/nowhere?was=${error?.message}`, 'https://hr.test');
  return { error: url.searchParams.get('error'), toast: url.searchParams.get('toast'), url: url.href };
}
/** Everything one of these saves can write. */
const written = async () =>
  Array.from(await owner.db.execute<Record<string, string>>(sql`select
    (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]')::text from entitlement_template x where x.tenant_id = ${b.tenantId}::uuid) as tables,
    (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]')::text from entitlement_eligibility_rule x where x.tenant_id = ${b.tenantId}::uuid) as rules,
    (select coalesce(jsonb_agg(x.rule_id::text || x.employment_id order by x.rule_id, x.employment_id), '[]')::text from entitlement_eligibility_member x where x.tenant_id = ${b.tenantId}::uuid) as members,
    (select to_jsonb(x)::text from leave_type x where x.id = ${b.annualLeaveTypeId}::uuid) as type,
    (select count(*)::text from bulk_job x where x.tenant_id = ${b.tenantId}::uuid) as jobs,
    (select count(*)::text from domain_event x where x.tenant_id = ${b.tenantId}::uuid) as events`))[0];
type Job = { id: string; state: string; steps_done: number; steps_total: number; failed: number | null };
const jobs = async () =>
  Array.from(await owner.db.execute<Job>(sql`select j.id, j.state, j.steps_done, j.steps_total, (j.counters->>'failedEmployees')::int as failed
    from bulk_job j where j.tenant_id = ${b.tenantId}::uuid order by j.created_at, j.id`));
/** What `save` answers while the leave settings stay held for longer than it waits. Nothing is written meanwhile. */
async function refusedWhileHeld<T>(attempt: () => Promise<T>, acquire: (tx: Tx) => Promise<unknown> = inUse): Promise<T> {
  const held = await holdLock(adminCtx(b), acquire, 20_000);
  try {
    const before = await written();
    const answer = await attempt();
    expect(await written(), 'nothing was written').toEqual(before);
    return answer;
  } finally {
    await held.release();
  }
}
/** The scheduler's card of a leave type, as its tab posts it. */
const schedulerCard = (leaveTypeId: string, hour: number) => saveLeaveTypeTabAction({
  leaveTypeId, tab: 'identity',
  cards: [{ kind: 'schedule', entries: [['id', leaveTypeId], ['scheduleEnabled', '1'], ['scheduleHour', String(hour)], ['scheduleExisting', '1'], ['scheduleNewJoiners', '1']] }],
});
const scheduledHour = async (leaveTypeId: string) =>
  (await owner.db.execute<{ hour: number }>(sql`select run_hour as hour from leave_type_schedule where leave_type_id = ${leaveTypeId}::uuid`))[0]?.hour ?? null;
const tick = () => runBulkJobTick(owner.client, { handlers: [leaveRecalcJobHandler] });
/** This year's leave of each of the people, in their order. */
async function balances(): Promise<number[]> {
  const rows = await owner.db.execute<{ id: string; days: number }>(sql`select employment_id as id, sum(days)::float8 as days from leave_ledger
    where leave_type_id = ${b.annualLeaveTypeId}::uuid and effective_on >= ${`${YEAR}-01-01`}::date group by 1`);
  const days = new Map(Array.from(rows).map((r) => [r.id, r.days]));
  return people.map((id) => days.get(id) ?? 0);
}

describe('0daeb440 A: a save takes its turn, and says so when it does not get it', () => {
  it('the employees of a table are saved after the step in front of them, and the page is told how many there are', async () => {
    const office = await table('Office Staff', 14);
    const basis = await basisOf(office, named(people.slice(0, 5)));
    const saved = await saveTakingItsTurn(adminCtx(b), inUse, () => save(office, named(people.slice(0, 5)), basis));
    expect(saved).toEqual({ ok: true, value: { memberCount: 5, retiredRules: 0, employees: 5, startsOn: null, recalculating: true } });
    expect((await jobs()).map((j) => j.state)).toEqual(['queued']);
    // By group: counted by the save itself.
    const group: Choice = { mode: 'criteria', criteria: { departmentIds: [b.deptA] } };
    expect(await save(office, group, await basisOf(office, group))).toMatchObject({ ok: true, value: { memberCount: null, employees: 8, recalculating: true } });
  });

  it('held past the bound nothing is written; figures are given for the administrator\'s own work only', async () => {
    const office = await table('Office Staff', 14);
    const choice = named(people.slice(0, 5));
    const basis = await basisOf(office, choice);
    const refused = () => refusedWhileHeld(() => save(office, choice, basis));
    // An application, somebody else's work: nothing this administrator could be told more about.
    expect(await refused()).toEqual({ ok: false, error: OTHER, busy: { work: 'other' } });

    // Their own recalculation, some of the way through.
    const job = await createLeaveRecalcJob(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, trigger: 'test', asOf: TODAY });
    const waiting = await refused();
    expect(waiting, 'a job that has not started holds nothing').toMatchObject({ busy: { work: 'other' } });
    let now = (await jobs())[0];
    for (let i = 0; i < 50 && now.steps_done === 0; i++) {
      await tick();
      [now] = await jobs();
    }
    expect([now.id, now.state, now.steps_done > 0, now.steps_done < now.steps_total], 'it is running').toEqual([job.id, 'running', true, true]);
    const figures = { done: now.steps_done, total: now.steps_total };
    expect(await refused()).toEqual({
      ok: false,
      error: `Nothing was changed yet. Leave balances are being worked out from an earlier change (${figures.done} of ${figures.total} employees done). Try again in about a minute.`,
      busy: { work: 'recalculating', ...figures },
    });
    // Another administrator of the same tenant is not told of it.
    state.session = { ...adminCtx(b), userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    expect(await refused()).toEqual({ ok: false, error: OTHER, busy: { work: 'other' } });
    state.session = adminCtx(b);
    // A run that adds leave is called what it is.
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update bulk_job set kind = 'leave_generation' where id = ${job.id}::uuid`;
    });
    expect(await refused()).toMatchObject({
      error: `Nothing was changed yet. Leave days are being added by a run you started (${figures.done} of ${figures.total} employees done). Try again in about a minute.`,
      busy: { work: 'adding', ...figures },
    });
  }, 90_000);

  it('creating and stopping a table, and a leave type tab with three changed cards, refuse in the same words; the tab waits once', async () => {
    const office = await table('Office Staff', 14);
    const held = await holdLock(adminCtx(b), inUse, 40_000);
    try {
      const before = await written();
      expect(await create('Senior Management', 20)).toEqual({ ok: false, error: OTHER, busy: { work: 'other' } });
      expect(await sent(retireEntitlementTemplateAction(form({ lineageId: office, name: 'Office Staff', validTo: TODAY })))).toMatchObject({ error: OTHER, toast: null });
      const identity: [string, string][] = [['id', b.annualLeaveTypeId], ['name', 'Annual Leave']];
      const started = performance.now();
      const tab = await saveLeaveTypeTabAction({
        leaveTypeId: b.annualLeaveTypeId,
        cards: [
          { kind: 'type', entries: [...identity, ['backdating', '1'], ['backdatingLimitDays', '5']] },
          { kind: 'type', entries: [...identity, ['halfShift', '1'], ['halfShiftFullDeduction', 'on']] }, // d5444f97: Allow Unpaid Leave has no card of its own any more
          { kind: 'type', entries: [...identity, ['minAdvance', '1'], ['minAdvanceDays', '3'], ['minAdvanceDayType', 'calendar_days']] },
        ],
      });
      expect(tab).toEqual({ ok: false, errors: [{ index: -1, error: OTHER }] });
      expect(performance.now() - started, 'one wait for the tab, not one for each card').toBeLessThan(9_000);
      expect(await written(), 'nothing was written').toEqual(before);
    } finally {
      await held.release();
    }
  }, 90_000);
});

describe('0daeb440 A: the Automatic Entitlement Scheduler of a leave type', () => {
  const settingsSave = (tx: Tx) => lockLeaveDependencyConfigurationTx(tx, b.tenantId);

  it('is saved beside background work, takes its turn behind a settings save, and past the bound says so with nothing changed', async () => {
    const [{ id }] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'TURN', name: 'Fictional Turn Leave', paid: true, accrualMethod: 'grant_on_hire_prorated' }).returning({ id: schema.leaveType.id });
    const step = await holdLock(adminCtx(b), inUse);
    try {
      expect(await schedulerCard(id, 1), 'a step of a recalculation is not in its way').toEqual({ ok: true, saved: 1 });
    } finally {
      await step.release();
    }
    expect(await scheduledHour(id)).toBe(1);
    expect(await saveTakingItsTurn(adminCtx(b), settingsSave, () => schedulerCard(id, 2), async () => { expect(await scheduledHour(id)).toBe(1); }, 'ShareLock')).toEqual({ ok: true, saved: 1 });
    expect(await scheduledHour(id)).toBe(2);
    // The service refuses in the same way for a caller of its own.
    const direct = () => saveLeaveTypeSchedule(adminCtx(b), { leaveTypeId: id, enabled: true, hour: 4, existing: true, newJoiners: true }).then(() => null, (e: unknown) => e);
    const started = performance.now();
    const [answer, error] = await refusedWhileHeld(() => Promise.all([schedulerCard(id, 3), direct()]), settingsSave);
    const took = performance.now() - started;
    expect(answer).toEqual({ ok: false, errors: [{ index: -1, error: OTHER }] });
    expect(error).toMatchObject({ name: 'LeaveDependencyUnavailable', reason: 'busy' });
    expect([took >= 4_900, took < 9_000], `${took} ms: it waited, once`).toEqual([true, true]);
    expect(await scheduledHour(id)).toBe(2);
  }, 60_000);

  it('a save of the leave type that stood behind it sees the schedule just saved, and turns it off when it has to', async () => {
    const [{ id }] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'AFTER', name: 'Fictional After Leave', paid: true, accrualMethod: 'grant_on_hire_prorated' }).returning({ id: schema.leaveType.id });
    const schedule = async () => (await owner.db.execute<{ enabled: boolean; reason: string | null }>(sql`select enabled, stopped_reason as reason from leave_type_schedule where leave_type_id = ${id}::uuid`))[0] ?? null;
    await saveTakingItsTurn(adminCtx(b),
      (tx) => saveLeaveTypeSchedule(adminCtx(b), { leaveTypeId: id, enabled: true, hour: 1, existing: true, newJoiners: true }, tx),
      () => updateLeaveType(adminCtx(b), { id, name: 'Fictional After Leave', yearCycleOverride: 'event', eventDaysPerEvent: 3 }),
      async () => { expect(await schedule(), 'not committed yet').toBeNull(); });
    expect(await schedule()).toEqual({ enabled: false, reason: 'event' });
  });
});

describe('0daeb440 B: saves during the recalculations they start', () => {
  it('every save is applied, no step fails, and the balances end as the last configuration says', async () => {
    // Everyone was given this year's leave by the default table: a recalculation corrects leave that was given, and gives none.
    await setLeaveTypeDefaultTemplate(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, templateLineageId: await table('Everyone Else', 8) });
    await openLeaveYear(adminCtx(b), { year: YEAR });
    expect(await balances()).toEqual(Array<number>(16).fill(8));
    const senior = await table('Senior Management', 20);
    const contract = await table('Contract Staff', 8);
    const first = named(people.slice(12, 14));
    expect(await save(senior, first, await basisOf(senior, first))).toMatchObject({ ok: true });
    // Every correction takes a moment, so a chunk of the recalculation holds the settings for as long as a large one does.
    await owner.client.unsafe(`create or replace function public.test_slow_correction() returns trigger language plpgsql as $$ begin perform pg_sleep(0.08); return new; end $$`);
    await owner.client.unsafe(`create trigger test_slow_correction before insert on leave_ledger for each row execute function public.test_slow_correction()`);
    let working = true, mostWaiting = 0;
    const errors: unknown[] = [];
    const worker = (async () => {
      while (working || (await jobs()).some((j) => !['completed', 'failed', 'cancelled'].includes(j.state))) {
        if (!(await tick())) await new Promise((resolve) => setTimeout(resolve, 10));
      }
    })().catch((error) => { errors.push(error); });
    const watcher = (async () => {
      while (working) {
        mostWaiting = Math.max(mostWaiting, await savesWaiting(b.tenantId));
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })().catch((error) => { errors.push(error); });
    try {
      // The reported journey: a new table, and its employees at once.
      const created = await create('Office Staff', 14);
      if (!created.ok) throw new Error(created.error);
      expect(created.value).toMatchObject({ name: 'Office Staff', employees: null, recalculating: true });
      const office = created.value.lineageId;
      const twelve = named(people.slice(0, 12));
      expect(await save(office, twelve, await basisOf(office, twelve))).toMatchObject({ ok: true, value: { employees: 12, recalculating: true } });
      // And on while the balances of those twelve are worked out.
      for (const days of [15, 16, 17]) {
        expect(await sent(updateEntitlementTemplateAction(form({ lineageId: office, name: 'Office Staff', serviceBands: JSON.stringify(flat(days)), validFrom: FROM })))).toMatchObject({ error: null, toast: 'Saved Office Staff' });
        const seniors = named(people.slice(12, days - 1));
        expect(await save(senior, seniors, await basisOf(senior, seniors))).toMatchObject({ ok: true, value: { employees: days - 13 } });
      }
      expect(await sent(retireEntitlementTemplateAction(form({ lineageId: contract, name: 'Contract Staff', validTo: TODAY })))).toMatchObject({ error: null, toast: 'Stopped Contract Staff' });
      expect(await sent(setLeaveTypeDefaultTemplateAction(form({ leaveTypeId: b.annualLeaveTypeId, defaultTemplateLineageId: office })))).toMatchObject({ error: null });
    } finally {
      working = false;
      await Promise.all([worker, watcher]);
      await owner.client.unsafe(`drop trigger if exists test_slow_correction on leave_ledger; drop function if exists public.test_slow_correction()`);
    }
    expect(errors).toEqual([]);
    expect(mostWaiting, 'a save did stand behind a step').toBeGreaterThan(0);
    const done = await jobs();
    expect(done.length, 'every save queued its recalculation').toBe(11);
    // `failed` is the number of steps that were not applied, counted when the job ends (core/leave-follow-up-worker.ts).
    for (const job of done) expect(job, JSON.stringify(done)).toMatchObject({ state: 'completed', failed: 0, steps_done: job.steps_total });
    expect(done.every((j) => j.steps_total >= 16), 'non-vacuous').toBe(true);

    expect(await balances(), 'the last days typed for Office Staff, twenty for Senior Management').toEqual([...Array<number>(12).fill(17), ...Array<number>(4).fill(20)]);
    expect((await reprojectEntitlementForLeaveTypeCohort(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, trigger: 'test', asOf: TODAY })).affected, 'nothing is left to correct').toBe(0);
  }, 240_000);
});

describe('0daeb440 C: saves during an automatic entitlement run', () => {
  const EVE = '2026-11-15T09:00', NIGHT = '2026-11-16T00:01';
  let w: ScheduleWorld;
  beforeEach(() => {
    w = scheduleWorld(b);
    vi.setSystemTime(moment(EVE));
  });
  afterEach(() => { vi.useRealTimers(); });

  /** A leave type that earns every day, on a schedule since the day before: its first run adds everything earned so far. */
  async function daily(): Promise<string> {
    const id = await w.addType('DAILY', 'Fictional Daily Leave', { role: 'annual', accrualMethod: 'earned_daily' });
    await setLeaveTypeDefaultTemplate(adminCtx(b), { leaveTypeId: id, templateLineageId: await table('Everyone Else', 36.5, id, '2020-01-01') });
    await w.schedule(id, EVE);
    return id;
  }

  it('each takes its turn between two batches; the run ends without a failure, and everybody has their days once', async () => {
    const id = await daily();
    const contract = await table('Contract Staff', 36.5, id, '2020-01-01');
    vi.setSystemTime(moment(NIGHT));
    const three = named(people.slice(0, 3));
    const basis = await basisOf(contract, three);
    // Every credit takes a moment, so a batch of five holds the settings for about as long as a batch may.
    await owner.client.unsafe(`create or replace function public.test_slow_credit() returns trigger language plpgsql as $$ begin perform pg_sleep(0.18); return new; end $$`);
    await owner.client.unsafe(`create trigger test_slow_credit before insert on leave_ledger for each row execute function public.test_slow_credit()`);
    let working = true, mostWaiting = 0;
    const errors: unknown[] = [], whileRunning: boolean[] = [];
    const credited = async () => (await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_ledger where leave_type_id = ${id}::uuid`))[0].n;
    const running = async () => (await w.runs()).some((r) => r.status === 'running');
    const watcher = (async () => {
      while (working) {
        mostWaiting = Math.max(mostWaiting, await savesWaiting(b.tenantId));
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })().catch((error) => { errors.push(error); });
    const run = w.look(NIGHT).catch((error) => { errors.push(error); });
    try {
      for (let i = 0; i < 2_000 && (await credited()) === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
      expect([await credited() > 0, await credited() < 16], 'the run is under way').toEqual([true, true]);
      whileRunning.push(await running());
      expect(await save(contract, three, basis)).toMatchObject({ ok: true, value: { employees: 3, recalculating: true } });
      whileRunning.push(await running());
      expect(await create('Office Staff', 14, id, '2020-01-01')).toMatchObject({ ok: true, value: { name: 'Office Staff', recalculating: true } });
      expect(await schedulerCard(id, 1)).toEqual({ ok: true, saved: 1 });
    } finally {
      await run;
      working = false;
      await watcher;
      await owner.client.unsafe(`drop trigger if exists test_slow_credit on leave_ledger; drop function if exists public.test_slow_credit()`);
    }
    expect(errors).toEqual([]);
    expect(whileRunning, 'the run went on around the save').toEqual([true, true]);
    expect(mostWaiting, 'a save did stand behind a batch').toBeGreaterThan(0);
    expect((await w.runs()).map((r) => [r.employeeGroup, r.status, r.employeesPassed, r.employeesFailed, r.employeesErrored])).toEqual([['existing', 'completed', 16, 0, 0], ['new_joiner', 'completed', 0, 0, 0]]);
    for (const person of people) expect(await w.rows(person, id)).toEqual(['32 on 2026-11-16 accrual']);
    expect(await scheduledHour(id)).toBe(1);
  }, 120_000);

  it('one that does not get its turn says that the scheduler is running, but not for a run a crash left', async () => {
    await daily();
    const office = await table('Office Staff', 14, b.annualLeaveTypeId, '2020-01-01');
    await w.look(NIGHT);
    const choice = named(people.slice(0, 5));
    const basis = await basisOf(office, choice);
    const refused = () => refusedWhileHeld(() => save(office, choice, basis));
    const [run] = await w.runs();
    expect(await refused(), 'its run has ended').toEqual({ ok: false, error: OTHER, busy: { work: 'other' } });
    await owner.client`update leave_generation_run set status = 'running', finished_at = null, heartbeat_at = now(), claim_token = gen_random_uuid() where id = ${run.id}::uuid`;
    expect(await refused()).toEqual({
      ok: false,
      error: 'Nothing was changed yet. The Automatic Entitlement Scheduler is running right now. Try again in about a minute.',
      busy: { work: 'automatic' },
    });
    await w.abandon(run.id);
    expect(await refused()).toEqual({ ok: false, error: OTHER, busy: { work: 'other' } });
  }, 90_000);
});
