/**
 * Board 790f6fbc: GENERATE ENTITLEMENT UNTIL MONTH THROUGH THE BACKGROUND WORKER, on a real database (16 November 2026).
 *
 *  - The job leaves exactly what the direct run leaves, with one earned part and with two, and the preview said the same, also for
 *    3,000 employees.
 *  - One refused part keeps the other part's days, as the direct run does.
 *  - A job queued before the month existed runs as it did; a worker from before the month refuses a run until a month, and writes
 *    nothing.
 *  - The page's own actions: HR only, and a forged month is refused before anything is queued.
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/generate' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = () => Object.assign((key: string) => key, { rich: (key: string) => key, markup: (key: string) => key, raw: (key: string) => key, has: () => true });
  return { getLocale: async () => 'en', getTranslations: async () => translator() };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { openLeaveYearAction } from '../app/admin/actions';
import { previewLeaveGenerationAction } from '../app/admin/leave/generate/actions';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { createLeaveGenerationJob, leaveGenerationJobInput, leaveGenerationRequestOf, readLeaveCohortJob } from '../core/leave-cohort-job';
import { leaveGenerationJobHandler } from '../core/leave-cohort-worker';
import { previewLeaveGeneration, runLeaveGeneration, type LeaveGenerationRequest, type LeaveGenerationResult } from '../core/leave-generation';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { NOW, TODAY, agreed, everyone, untilMonthWorld, type UntilMonthWorld } from './helpers/until-month-world';

let b: Base;
let w: UntilMonthWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = untilMonthWorld(b);
  state.session = w.ctx;
  kinds.clear();
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

/** The kinds of step the jobs of this test had. */
const kinds = new Set<string>();
async function finish(id: string) {
  for (let i = 0; i < 6000; i += 1) {
    // The steps of a finished job are cleared, so what it was made of is read while it runs.
    for (const { kind } of await owner.client<{ kind: string }[]>`select distinct kind from bulk_job_step where job_id = ${id}::uuid`) kinds.add(kind);
    const [row] = await owner.client<{ state: string; notified: boolean }[]>`select state, notified_at is not null as notified from bulk_job where id = ${id}::uuid`;
    if (['completed', 'failed', 'cancelled'].includes(row.state) && row.notified) return row.state;
    if (!(await runBulkJobTick(owner.client, { handlers: [leaveGenerationJobHandler] }))) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The job did not finish.');
}
async function throughWorker(request: LeaveGenerationRequest) {
  const job = await createLeaveGenerationJob(w.ctx, request);
  expect(await finish(job.id)).toBe('completed');
  return { id: job.id, result: (await readLeaveCohortJob(w.ctx, job.id))!.result as LeaveGenerationResult };
}

type Ids = Map<string, string>;
/** Lists of ids are sets: their order is the ids' own, which are random. */
const settled = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(settled).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, settled(v)])) : value;
/** People by name and leave types by code, so two databases can be compared. */
async function names(): Promise<Ids> {
  const rows = await owner.client<{ id: string; name: string }[]>`select e.id, p.full_name as name from employment e join person p on p.id = e.person_id
    union all select id, 'type ' || code from leave_type union all select id, 'the run' from leave_generation_run`;
  return new Map(rows.map((r) => [r.id, r.name]));
}
const named = (value: unknown, ids: Ids): unknown =>
  JSON.parse(JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => ids.get(id) ?? 'another id'));
const sorted = (rows: readonly unknown[]) => rows.map((r) => JSON.stringify(r)).sort();
/** Everything a run leaves behind. */
async function left() {
  const ids = await names();
  const all = async (query: Promise<readonly unknown[]>) => sorted((await query).map((r) => settled(named(r, ids))));
  return {
    ledger: await all(owner.client`select employment_id, leave_type_id, entry_type, days::text, effective_on::text, reason, stage_id from leave_ledger`),
    items: await all(owner.client`select employment_id, leave_type_id, outcome, days::text, carry::text, forfeit::text, earning_method, earned_days::text from leave_generation_run_item`),
    runs: await all(owner.client`select leave_year, until_month, target_mode, employees_selected, granted, skipped, forfeits, employees_passed, employees_failed from leave_generation_run`),
    events: await all(owner.client`select event_type, payload from domain_event where event_type in ('leave-year.opened', 'leave.earned-accrual.run', 'leave-generation.run')`),
  };
}
const comparable = async (r: LeaveGenerationResult) => {
  const { counts, untilMonth, accrual, employees, lines } = named(agreed(r), await names()) as ReturnType<typeof agreed>;
  return { counts, untilMonth, accrual, employees: employees.sort(), lines: lines.sort() };
};

/** Joiners, leavers, a carry limit and leave taken, over more employees than one batch holds. */
async function mixture(twoParts: boolean, study = false) {
  await w.monthlyAnnual(12, { carryForwardMax: '5' });
  const sick = await w.upFront('FICT_SICK', 'Sick Leave', 14);
  if (twoParts) await w.otherAnnual('earned_daily', 36.5);
  // 54667f1a: a type that is not Annual Leave, which HR set to earn by the month, for employees with six months of service.
  if (study) {
    const id = await w.addType('FICT_STUDY', 'Study Leave', { accrualMethod: 'earned_monthly', earningChangedAt: new Date('2026-01-05T04:00:00Z'), eligibility: { minServiceMonths: 6 } });
    await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: 6, validFrom: '2020-01-01' });
  }
  const hired = ['2019-03-04', '2023-01-02', '2025-05-20', '2026-02-10', '2026-09-10', '2026-10-05'];
  for (let i = 0; i < 36; i += 1) {
    const id = await w.hire(`Fictional ${String(i).padStart(2, '0')}`, hired[i % hired.length], i % 12 === 1 ? '2026-06-30' : i % 12 === 7 ? '2026-10-15' : null);
    if (i % 5 === 0) await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: id, leaveTypeId: w.annual, entryType: 'adjustment', days: '9.00', effectiveOn: '2025-12-31' });
    if (i % 7 === 0) await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: id, leaveTypeId: sick, entryType: 'debit', days: '-2.00', effectiveOn: '2026-08-03' });
  }
}

describe('the job is the direct run', () => {
  it.each([['one earned part', false, false], ['two earned parts', true, false], ['two earned parts and Study Leave that earns', true, true]])('%s: the same rows, records, events and answer, and the preview said so', async (_what, twoParts, study) => {
    await mixture(twoParts, study);
    const direct = await runLeaveGeneration(w.ctx, everyone(9));
    const directSaid = await comparable(direct), directLeft = await left();

    await resetDb();
    b = await seedBase();
    w = untilMonthWorld(b);
    await mixture(twoParts, study);
    const rehearsed = await previewLeaveGeneration(w.ctx, everyone(9));
    const { result } = await throughWorker(everyone(9));
    expect(agreed(result)).toEqual(agreed(rehearsed));
    expect(await comparable(result)).toEqual(directSaid);
    expect(await left()).toEqual(directLeft);
    // It is a real comparison: Annual Leave to September for most, forfeits, and somebody who joined later.
    expect(result.accrual).toMatchObject({ month: { untilMonth: 9, asOf: '2026-09-30' }, error: null });
    expect(result.accrual!.posted).toBeGreaterThan(20);
    expect(result.forfeits).toBeGreaterThan(0);
    expect(result.lines.some((l) => l.joinedAfterMonth === '2026-10-05')).toBe(true);
    // Study Leave: half a day a month to September for who has the service, nothing for the others, and the messages know.
    expect(result.accrual!.otherTypes).toBe(study ? true : undefined);
    const earned = result.accrual!.byLeaveType.find((t) => t.leaveTypeName === 'Study Leave');
    if (study) expect([earned!.posted > 10, earned!.posted < 36, earned!.days > 0]).toEqual([true, true, true]);
    else expect(earned).toBeUndefined();
    expect([...kinds].sort()).toEqual(['accrue', 'accrue_month', 'open']);
  }, 300_000);

  it('3,000 employees: the preview, the job, and a second job that adds nothing', async () => {
    await w.monthlyAnnual();
    await w.upFront('FICT_SICK', 'Sick Leave', 14);
    // One in ten joined in October, after the month.
    await owner.client`with people as (
        insert into person (tenant_id, full_name, primary_email) select ${b.tenantId}::uuid, 'Fictional ' || lpad(g::text, 4, '0'), 'many-' || g || '@example.test' from generate_series(1, 3000) g returning id, full_name),
      jobs as (
        insert into employment (tenant_id, person_id, company_id, employee_code, hired_on)
        select ${b.tenantId}::uuid, id, ${b.companyId}::uuid, 'MANY-' || right(full_name, 4), case when right(full_name, 1) = '7' then date '2026-10-05' else date '2023-01-02' end from people returning id, hired_on)
      insert into assignment (tenant_id, employment_id, company_id, department_id, employment_type, valid_from)
      select ${b.tenantId}::uuid, id, ${b.companyId}::uuid, ${b.deptA}::uuid, 'full_time', hired_on from jobs`;
    await owner.client`analyze employment, person, assignment`;
    const rehearsed = await previewLeaveGeneration(w.ctx, everyone(9));
    expect(rehearsed.employeesSelected).toBe(3000);
    expect(rehearsed.accrual).toMatchObject({ posted: 2700, days: 24_300, error: null });
    const { result } = await throughWorker(everyone(9));
    expect(agreed(result)).toEqual(agreed(rehearsed));
    const totals = () => owner.client`select t.code, l.effective_on::text as on, count(*)::int as rows, sum(l.days)::float as days from leave_ledger l join leave_type t on t.id = l.leave_type_id group by 1, 2 order by 1, 2`;
    const once = [...(await totals())];
    expect(once.filter((r) => r.code === 'ANNUAL')).toEqual([{ code: 'ANNUAL', on: '2026-09-30', rows: 2700, days: 24_300 }]);
    expect((await throughWorker(everyone(9))).result.accrual).toMatchObject({ posted: 0, upToDate: 2700, days: 0 });
    expect([...(await totals())]).toEqual(once);
  }, 600_000);
});

describe('one earned part is refused', () => {
  it.each([['the month’s', 'ANNUAL', ['Annual Leave']], ['the other', 'OTHER_ANNUAL', ['Other Annual Leave']]])('%s: none of its days, all of the other’s, and the year opening stays', async (_which, code, failed) => {
    await mixture(true);
    const [victim] = await owner.client<{ id: string }[]>`select e.id from employment e join person p on p.id = e.person_id where p.full_name = 'Fictional 30'`;
    await owner.client.unsafe(`create or replace function public.test_refuse_part() returns trigger language plpgsql as $$ begin
      if new.employment_id = '${victim.id}' and new.entry_type = 'accrual' and new.leave_type_id = (select id from leave_type where code = '${code}') then raise exception 'injected refusal'; end if; return new; end $$`);
    await owner.client.unsafe('create trigger test_refuse_part before insert on leave_ledger for each row execute function public.test_refuse_part()');
    try {
      const { result } = await throughWorker(everyone(9));
      expect(result.accrual!.error).toBeTruthy();
      expect(result.accrual!.failedLeaveTypes).toEqual(failed);
      expect(result.accrual!.posted).toBeGreaterThan(20);
      const given = await owner.client<{ code: string; n: number }[]>`select t.code, count(*)::int as n from leave_ledger l join leave_type t on t.id = l.leave_type_id where l.entry_type = 'accrual' group by 1`;
      const count = (of: string) => given.find((g) => g.code === of)?.n ?? 0;
      expect(count(code)).toBe(0);
      expect(count(code === 'ANNUAL' ? 'OTHER_ANNUAL' : 'ANNUAL')).toBe(result.accrual!.posted);
      expect(count('FICT_SICK')).toBeGreaterThan(20);
      expect((await owner.client`select 1 from leave_ledger where stage_id is not null`).length).toBe(0);
    } finally {
      await owner.client.unsafe('drop trigger if exists test_refuse_part on leave_ledger; drop function if exists public.test_refuse_part()');
    }
    // The same run again adds what was refused, and nothing else.
    const again = (await throughWorker(everyone(9))).result.accrual!;
    expect(again).toMatchObject({ error: null });
    expect(again.byLeaveType.filter((t) => t.posted > 0).map((t) => t.leaveTypeName)).toEqual(failed);
  }, 300_000);
});

describe('across the release', () => {
  it('a job queued before the month existed runs to today, in one earned part, and records no month', async () => {
    await mixture(false);
    const request = everyone();
    // What the version before this one put in the queue is what a run without a month still puts there.
    expect(leaveGenerationJobInput(request)).toEqual({ year: 2026, targetMode: 'criteria', criteria: {} });
    const rehearsed = await previewLeaveGeneration(w.ctx, request);
    const { result } = await throughWorker(request);
    expect(agreed(result)).toEqual(agreed(rehearsed));
    expect(result).not.toHaveProperty('untilMonth');
    expect(result.accrual).toMatchObject({ asOf: TODAY });
    expect([...kinds].sort()).toEqual(['accrue', 'open']);
    expect(await owner.client`select until_month from leave_generation_run`).toMatchObject([{ until_month: null }]);
  }, 300_000);

  it('a worker from before the month refuses a run until a month, and writes nothing', async () => {
    await w.monthlyAnnual();
    await w.hire('Fictional Aina');
    const input = leaveGenerationJobInput(everyone(9));
    expect(input).toEqual({ year: 0, untilYear: 2026, untilMonth: 9, targetMode: 'criteria', criteria: {} });
    expect(leaveGenerationRequestOf(input)).toEqual(everyone(9));
    const before = await w.stored();
    // That worker hands the queued input to the run as it is.
    await expect(runLeaveGeneration(w.ctx, input)).rejects.toThrow('Choose an entitlement year between 2020 and 2100.');
    expect(await w.stored()).toEqual(before);
  });
});

describe('the page’s own actions', () => {
  const form = (entries: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries({ year: '2026', targetMode: 'criteria', ...entries })) data.append(name, value);
    return data;
  };
  const asked = (untilMonth?: number) => previewLeaveGenerationAction({ year: 2026, leaveTypeIds: [], targetMode: 'criteria', criteria: {}, employmentIds: [], untilMonth });
  const sentTo = async (promise: Promise<unknown>) => promise.then(() => 'nowhere', (e: Error) => decodeURIComponent(e.message));

  it('queue the month HR chose, and nothing for a blank one', async () => {
    await w.monthlyAnnual();
    const aina = await w.hire('Fictional Aina');
    // fed8129b: the screen is given the counts and one page of employees.
    const { people, first } = await asked(9);
    expect(people).toEqual({ total: 1, ready: 1, granted: 0, notEligible: 0, needsReview: 0 });
    expect(first.rows.find((r) => r.employmentId === aina)?.summary?.find((l) => l.leaveTypeId === w.annual)?.summary).toMatchObject({ untilMonth: 9, additional: 9 });
    expect(await sentTo(openLeaveYearAction(form({ untilMonth: '9' })))).toMatch(/^NEXT_REDIRECT \/admin\/leave-config\/generate\?job=/);
    const [job] = await owner.db.select({ id: schema.bulkJob.id, input: schema.bulkJob.input }).from(schema.bulkJob);
    expect(job.input).toMatchObject({ year: 0, untilYear: 2026, untilMonth: 9 });
    expect(await finish(job.id)).toBe('completed');
    expect(await w.rows(aina)).toEqual(['9 on 2026-09-30 accrual']);
    await sentTo(openLeaveYearAction(form({ untilMonth: '' })));
    const second = await owner.db.select({ input: schema.bulkJob.input }).from(schema.bulkJob).where(eq(schema.bulkJob.state, 'queued'));
    expect(second).toHaveLength(1);
    expect(second[0].input).toMatchObject({ year: 2026 });
    expect(second[0].input).not.toHaveProperty('untilMonth');
  }, 120_000);

  it('refuse a forged month before anything is queued', async () => {
    await w.monthlyAnnual();
    await w.hire('Fictional Aina');
    const before = await w.stored();
    for (const [entries, message] of [
      [{ untilMonth: '12' }, 'December 2026 has not started'], [{ untilMonth: '13' }, 'Choose a month from January to December.'], [{ untilMonth: 'September' }, 'Choose a month from January to December.'],
      [{ untilMonth: '-1' }, 'Choose a month from January to December.'], [{ year: '2027', untilMonth: '1' }, 'January 2027 has not started'],
    ] as [Record<string, string>, string][]) {
      const where = await sentTo(openLeaveYearAction(form(entries)));
      expect(where, JSON.stringify(entries)).toMatch(/error=/);
      expect(where.replaceAll('+', ' '), JSON.stringify(entries)).toContain(message);
    }
    await expect(asked(12)).rejects.toThrow('December 2026 has not started');
    expect(await w.stored()).toEqual(before);
  });

  it('are HR’s alone: an employee and a manager are sent away and nothing is read or queued', async () => {
    await w.monthlyAnnual();
    await w.hire('Fictional Aina');
    const before = await w.stored();
    for (const role of ['employee', 'manager'] as const) {
      state.session = { ...w.ctx, userId: await createAppUser(b.tenantId, null, role), roles: [role], grants: undefined } as SessionContext;
      expect(await sentTo(openLeaveYearAction(form({ untilMonth: '9' }))), role).toMatch(/^NEXT_REDIRECT (?!.*job=)/);
      await expect(asked(9), role).rejects.toThrow(/NEXT_REDIRECT/);
    }
    expect(await w.stored()).toEqual(before);
  });
});
