/**
 * Board 0daeb440 — "Leave source is unavailable; review it again." A save of an entitlement table's employees, or of any other
 * leave setting, waits its turn for the leave settings instead of refusing because one step of a background recalculation or an
 * application holds them. On the real database, through the server actions and with the real words:
 *  A. a selection saved while they are held is saved, and says how many employees are in the table; held past the bound it is
 *     refused, nothing is written, and the words say what is going on: with figures for the administrator's own work, without for
 *     anybody else's; creating a table, stopping one and a leave type tab's Save refuse with the same words, the tab once;
 *  B. the reported journey: a table is created and its employees saved at once, then edited, made the default, chosen by group and
 *     another one stopped, all while the recalculations those saves start are running: every save is applied, no step fails, and
 *     the balances end as the last configuration says.
 * How the lock itself waits: test/leave-dependency-lock.test.ts. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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
  createEntitlementTemplateAction,
  retireEntitlementTemplateAction,
  setLeaveTypeDefaultTemplateAction,
  updateEntitlementTemplateAction,
} from '../app/admin/leave/entitlements/templates/actions';
import { saveEntitlementSelectionAction, searchEntitlementSelectionAction } from '../app/admin/leave/entitlements/templates/selection-actions';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { createEntitlementTemplate, setLeaveTypeDefaultTemplate } from '../core/entitlement-template';
import { openLeaveYear, reprojectEntitlementForLeaveTypeCohort } from '../core/leave';
import { createLeaveRecalcJob } from '../core/leave-cohort-job';
import { lockLeaveDependenciesTx } from '../core/leave-dependency-lock';
import { leaveRecalcJobHandler } from '../core/leave-follow-up-worker';
import { hireEmployee } from '../core/org';
import type { Tx } from '../db/client';
import { todayInKualaLumpur } from '../lib/hr-date';
import type { SelectionOp } from '../packs/leave/service';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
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

const table = async (name: string, days: number) => (await createEntitlementTemplate(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, name, serviceBands: flat(days), validFrom: FROM })).lineageId;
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
/** Where an action of the page sends HR: the message it shows there, and the table it opens. */
async function sent(action: Promise<unknown>) {
  const error = await action.then(() => null, (e: Error) => e);
  const url = new URL(/^NEXT_REDIRECT (.*)$/.exec(error?.message ?? '')?.[1] ?? `/nowhere?was=${error?.message}`, 'https://hr.test');
  return { error: url.searchParams.get('error'), toast: url.searchParams.get('toast'), opens: url.hash.replace('#select-', ''), url: url.href };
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
    const refusedWhileHeld = async () => {
      const held = await holdLock(adminCtx(b), inUse, 20_000);
      try {
        const before = await written();
        const answer = await save(office, choice, basis);
        expect(await written(), 'nothing was written').toEqual(before);
        return answer;
      } finally {
        await held.release();
      }
    };
    // An application, somebody else's work: nothing this administrator could be told more about.
    expect(await refusedWhileHeld()).toEqual({ ok: false, error: OTHER, busy: { work: 'other' } });

    // Their own recalculation, some of the way through.
    const job = await createLeaveRecalcJob(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, trigger: 'test', asOf: TODAY });
    const waiting = await refusedWhileHeld();
    expect(waiting, 'a job that has not started holds nothing').toMatchObject({ busy: { work: 'other' } });
    let now = (await jobs())[0];
    for (let i = 0; i < 50 && now.steps_done === 0; i++) {
      await tick();
      [now] = await jobs();
    }
    expect([now.id, now.state, now.steps_done > 0, now.steps_done < now.steps_total], 'it is running').toEqual([job.id, 'running', true, true]);
    const figures = { done: now.steps_done, total: now.steps_total };
    expect(await refusedWhileHeld()).toEqual({
      ok: false,
      error: `Nothing was changed yet. Leave balances are being worked out from an earlier change (${figures.done} of ${figures.total} employees done). Try again in about a minute.`,
      busy: { work: 'recalculating', ...figures },
    });
    // Another administrator of the same tenant is not told of it.
    state.session = { ...adminCtx(b), userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    expect(await refusedWhileHeld()).toEqual({ ok: false, error: OTHER, busy: { work: 'other' } });
    state.session = adminCtx(b);
    // A run that adds leave is called what it is.
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update bulk_job set kind = 'leave_generation' where id = ${job.id}::uuid`;
    });
    expect(await refusedWhileHeld()).toMatchObject({
      error: `Nothing was changed yet. Leave days are being added by a run you started (${figures.done} of ${figures.total} employees done). Try again in about a minute.`,
      busy: { work: 'adding', ...figures },
    });
  }, 90_000);

  it('creating and stopping a table, and a leave type tab with three changed cards, refuse in the same words; the tab waits once', async () => {
    const office = await table('Office Staff', 14);
    const held = await holdLock(adminCtx(b), inUse, 40_000);
    try {
      const before = await written();
      const create = form({ leaveTypeId: b.annualLeaveTypeId, name: 'Senior Management', serviceBands: JSON.stringify(flat(20)), validFrom: FROM });
      expect(await sent(createEntitlementTemplateAction(create))).toMatchObject({ error: OTHER, toast: null });
      expect(await sent(retireEntitlementTemplateAction(form({ lineageId: office, name: 'Office Staff', validTo: TODAY })))).toMatchObject({ error: OTHER, toast: null });
      const identity: [string, string][] = [['id', b.annualLeaveTypeId], ['name', 'Annual Leave']];
      const started = performance.now();
      const tab = await saveLeaveTypeTabAction({
        leaveTypeId: b.annualLeaveTypeId,
        cards: [
          { kind: 'type', entries: [...identity, ['backdating', '1'], ['backdatingLimitDays', '5']] },
          { kind: 'type', entries: [...identity, ['allowUpl', '1'], ['allowUnpaidLeaveValue', 'yes']] },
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
      const created = await sent(createEntitlementTemplateAction(form({ leaveTypeId: b.annualLeaveTypeId, name: 'Office Staff', serviceBands: JSON.stringify(flat(14)), validFrom: FROM })));
      expect(created).toMatchObject({ error: null, toast: 'Saved Office Staff' });
      const office = created.opens;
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
