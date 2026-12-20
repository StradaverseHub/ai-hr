/**
 * Board 0c726f32 — System Configuration > Holiday › Load Malaysia public holidays (core/holiday-pack-load.ts, bulk-job
 * kind 'holiday_pack_load', migration 10220). Real PostgreSQL, real row security, real worker ticks.
 *
 *  - Loading 2027 creates every published row once through the Holidays writer (one holiday.created each) and one
 *    holiday.pack-loaded summary; loading again adds nothing (all skipped) and changes no row.
 *  - A different holiday already on a published date and scope is a clash: listed in the preview and the result, never
 *    overwritten, and the rest still load.
 *  - A state holiday is created only for the states the table lists (never for another state).
 *  - "Subject to change" is carried over as Tentative, the Malay name as the Description.
 *  - The calendar resolver gives a Selangor employee and a Sabah employee the national holidays plus their own state's
 *    only (independent expected sets from the published arrays).
 *  - Group ticks add the load's holidays to the chosen group (national, and the group's own states only), removing none.
 *  - A pending leave application made before the load that a new holiday falls on is listed as affected.
 *  - A non-administrator is refused; an administrator whose role covers no Malaysian company is refused (non-vacuous:
 *    the same shape with a Malaysian company previews).
 * All names are invented except the published holiday names.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { originalHolidayDatesFor } from '../core/holidays';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { BULK_JOB_HANDLERS } from '../core/bulk-job-handlers';
import { BULK_JOB_LANES } from '../core/bulk-job-lanes';
import { BULK_JOB_NOTICES } from '../lib/bulk-job';
import {
  HOLIDAY_PACK_LOAD_JOB,
  HolidayPackLoadRefused,
  isHolidayPackLoadResult,
  previewHolidayPackLoad,
  startHolidayPackLoad,
  type HolidayPackLoadResult,
} from '../core/holiday-pack-load';
import { MY_HOLIDAYS_2027, MY_STATE_HOLIDAYS_2027 } from '../localization/my/holidays';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const PUBLISHED = MY_HOLIDAYS_2027.length + MY_STATE_HOLIDAYS_2027.length;
let b: Base, ctx: SessionContext;

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  // The group-wide HR administrator role seedBase assigns, as getSession carries it.
  ctx = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
});
afterAll(closeAll);

const tick = () => runBulkJobTick(owner.client, { handlers: BULK_JOB_HANDLERS });
type JobRow = { id: string; state: string; result: unknown; error: string | null; counters: Record<string, number> };
async function finish(id: string): Promise<JobRow> {
  for (let i = 0; i < 2000; i++) {
    const [row] = await owner.client<JobRow[]>`select id,state,result,error,counters from bulk_job where id=${id}::uuid`;
    if (['completed', 'failed', 'cancelled'].includes(row.state)) return row;
    if (!(await tick())) await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the holiday load did not finish');
}
async function load(as: SessionContext = ctx, alsoTickGroupIds: string[] = []): Promise<HolidayPackLoadResult> {
  const { jobId } = await startHolidayPackLoad(as, { country: 'MY', year: 2027, alsoTickGroupIds });
  const row = await finish(jobId);
  expect(row.state, row.error ?? '').toBe('completed');
  expect(isHolidayPackLoadResult(row.result)).toBe(true);
  return row.result as HolidayPackLoadResult;
}
const rows2027 = () =>
  owner.db.select().from(schema.holiday).where(and(eq(schema.holiday.tenantId, b.tenantId), sql`extract(year from ${schema.holiday.holidayDate}) = 2027`));
const eventCount = async (eventType: string) =>
  Number((await owner.client<{ n: string }[]>`select count(*) as n from domain_event where tenant_id=${b.tenantId}::uuid and event_type=${eventType}`)[0].n);
const refusal = async (work: Promise<unknown>) => {
  try { await work; } catch (e) { return e instanceof HolidayPackLoadRefused ? e.code : `other: ${(e as Error).message}`; }
  return 'not refused';
};
const hire = async (workState: string) => {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: `Fictional ${workState} Person`, primaryEmail: `hpl-${randomUUID().slice(0, 8)}@fixture.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await owner.db.update(schema.employment).set({ workState }).where(eq(schema.employment.id, e.employmentId));
  return e.employmentId;
};

describe('0c726f32: the job kind is registered once, in the default lane, with a notice', () => {
  it('registers the handler, lane and notice', () => {
    expect(BULK_JOB_HANDLERS.filter((h) => h.kind === HOLIDAY_PACK_LOAD_JOB)).toHaveLength(1);
    expect(BULK_JOB_LANES.default).toContain(HOLIDAY_PACK_LOAD_JOB);
    expect(BULK_JOB_NOTICES[HOLIDAY_PACK_LOAD_JOB]).toEqual({ messages: 'holidayPackLoad', linkPath: '/admin/holidays' });
  });
});

describe('0c726f32: loading the Malaysia 2027 calendar', () => {
  it('adds every published row once, and a second load adds nothing', async () => {
    const preview = await previewHolidayPackLoad(ctx, { country: 'MY', year: 2027 });
    expect(preview.add).toHaveLength(PUBLISHED);
    expect(preview.already).toHaveLength(0);
    expect(preview.clashes).toHaveLength(0);

    const first = await load();
    expect(first).toMatchObject({ added: PUBLISHED, skipped: 0, failed: 0, clashes: [] });
    const after = await rows2027();
    expect(after).toHaveLength(PUBLISHED);
    expect(await eventCount('holiday.created')).toBe(PUBLISHED);
    expect(await eventCount('holiday.pack-loaded')).toBe(1);

    const again = await previewHolidayPackLoad(ctx, { country: 'MY', year: 2027 });
    expect(again.add).toHaveLength(0);
    expect(again.already).toHaveLength(PUBLISHED);
    const second = await load();
    expect(second).toMatchObject({ added: 0, skipped: PUBLISHED, clashes: [] });
    const unchanged = await rows2027();
    expect(unchanged.map((r) => r.id).sort()).toEqual(after.map((r) => r.id).sort());
    expect(await eventCount('holiday.created')).toBe(PUBLISHED);
    const [summary] = await owner.client<{ payload: Record<string, unknown> }[]>`select payload from domain_event
      where tenant_id=${b.tenantId}::uuid and event_type='holiday.pack-loaded' order by sequence desc limit 1`;
    expect(summary.payload).toMatchObject({ country: 'MY', year: 2027, added: 0, skipped: PUBLISHED, clashes: 0 });
  }, 300_000);

  it('lists a clash and never overwrites it', async () => {
    const [mine] = await owner.db.insert(schema.holiday)
      .values({ tenantId: b.tenantId, country: 'MY', state: null, holidayDate: '2027-05-17', name: 'Fictional Company Day' })
      .returning({ id: schema.holiday.id });
    const preview = await previewHolidayPackLoad(ctx, { country: 'MY', year: 2027 });
    expect(preview.clashes.map((c) => [c.holidayDate, c.state, c.existingName])).toEqual([['2027-05-17', null, 'Fictional Company Day']]);
    const result = await load();
    expect(result.added).toBe(PUBLISHED - 1);
    expect(result.clashes.map((c) => c.holidayDate)).toEqual(['2027-05-17']);
    const [still] = await owner.db.select().from(schema.holiday).where(eq(schema.holiday.id, mine.id));
    expect(still.name).toBe('Fictional Company Day');
    // The Perlis holiday on the same date is a different scope, so it loads.
    expect((await rows2027()).filter((r) => r.holidayDate === '2027-05-17').map((r) => r.state).sort()).toEqual(['Perlis', null].sort());
  }, 300_000);

  it('creates a state holiday only for the states the table lists, and carries Tentative and the Malay name', async () => {
    await load();
    const rows = await rows2027();
    const published = new Set([...MY_HOLIDAYS_2027.map((h) => `${h.date}||${h.name}`), ...MY_STATE_HOLIDAYS_2027.map((h) => `${h.date}|${h.state}|${h.name}`)]);
    expect(rows.filter((r) => !published.has(`${r.holidayDate}|${r.state ?? ''}|${r.name}`))).toEqual([]);
    // Birthday of the Sultan of Selangor: Selangor only.
    expect(rows.filter((r) => r.name === 'Birthday of the Sultan of Selangor').map((r) => r.state)).toEqual(['Selangor']);
    const tentative = MY_HOLIDAYS_2027.find((h) => h.verify)!;
    const row = rows.find((r) => r.holidayDate === tentative.date && r.state === null)!;
    expect(row).toMatchObject({ tentative: true, description: tentative.nameMs, holidayType: 'public', active: true });
    const firm = MY_STATE_HOLIDAYS_2027.find((h) => !h.verify)!;
    expect(rows.find((r) => r.holidayDate === firm.date && r.state === firm.state)).toMatchObject({ tentative: false, description: firm.nameMs });
  }, 300_000);

  it('resolves national plus own-state holidays for a Selangor and a Sabah employee in 2027', async () => {
    const selangor = await hire('Selangor');
    const sabah = await hire('Sabah');
    await load();
    const expected = (state: string) => new Set([...MY_HOLIDAYS_2027.map((h) => h.date), ...MY_STATE_HOLIDAYS_2027.filter((h) => h.state === state).map((h) => h.date)]);
    for (const [employmentId, state] of [[selangor, 'Selangor'], [sabah, 'Sabah']] as const) {
      const got = await withTenant(adminCtx(b), (tx) => originalHolidayDatesFor(tx, { employmentId, startDate: '2027-01-01', endDate: '2027-12-31' }));
      expect([...got].sort(), state).toEqual([...expected(state)].sort());
    }
    // Non-vacuous: the two calendars differ (Sabah's Harvest Festival, Selangor's Sultan's birthday).
    expect(expected('Sabah').has('2027-05-30')).toBe(true);
    expect(expected('Selangor').has('2027-05-30')).toBe(false);
  }, 300_000);

  it('ticks the load into a chosen group: national and the group\'s own states, removing nothing', async () => {
    const [group] = await owner.db.insert(schema.holidayGroup)
      .values({ tenantId: b.tenantId, name: 'Fictional Selangor Office', states: ['Selangor'] })
      .returning({ id: schema.holidayGroup.id });
    const [kept] = await owner.db.insert(schema.holiday)
      .values({ tenantId: b.tenantId, country: 'MY', state: null, holidayDate: '2026-12-31', name: 'Fictional Year End' })
      .returning({ id: schema.holiday.id });
    await owner.db.insert(schema.holidayGroupHoliday).values({ tenantId: b.tenantId, holidayGroupId: group.id, holidayId: kept.id });
    const result = await load(ctx, [group.id]);
    const wanted = MY_HOLIDAYS_2027.length + MY_STATE_HOLIDAYS_2027.filter((h) => h.state === 'Selangor').length;
    expect(result.ticked).toBe(wanted);
    const ticked = await owner.client<{ state: string | null; holiday_id: string }[]>`select h.state, h.id as holiday_id from holiday_group_holiday g
      join holiday h on h.id=g.holiday_id where g.holiday_group_id=${group.id}::uuid`;
    expect(ticked).toHaveLength(wanted + 1);
    expect(ticked.some((t) => t.holiday_id === kept.id)).toBe(true);
    expect(ticked.filter((t) => t.state !== null && t.state !== 'Selangor')).toEqual([]);
    // Again: nothing new to tick.
    expect((await load(ctx, [group.id])).ticked).toBe(0);
  }, 300_000);

  it('lists a pending application made before the load that a new holiday falls on', async () => {
    const selangor = await hire('Selangor');
    const sabah = await hire('Sabah');
    const apply = (employmentId: string) => owner.db.insert(schema.leaveRequest).values({
      tenantId: b.tenantId, employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: '2027-12-10', endDate: '2027-12-13', days: '2', status: 'pending',
    }).returning({ id: schema.leaveRequest.id });
    const [mine] = await apply(selangor);
    await apply(sabah); // 11 December is Selangor's holiday only
    const result = await load();
    expect(result.affected.map((a) => [a.leaveRequestId, a.holidayDate, a.holidayName])).toEqual([[mine.id, '2027-12-11', 'Birthday of the Sultan of Selangor']]);
  }, 300_000);
});

describe('0c726f32: who may load', () => {
  it('refuses a person who is not an HR administrator', async () => {
    const employee: SessionContext = { ...ctx, roles: ['employee'], grants: [{ role: 'employee', companyId: b.companyId }] };
    expect(await refusal(previewHolidayPackLoad(employee, { country: 'MY', year: 2027 }))).toBe('notAdmin');
    expect(await refusal(startHolidayPackLoad(employee, { country: 'MY', year: 2027 }))).toBe('notAdmin');
    expect(await rows2027()).toHaveLength(0);
  });

  it('refuses an administrator whose role covers no Malaysian company, and serves one whose role does', async () => {
    const [sg] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Singapore Pte Ltd', country: 'SG' })
      .returning({ id: schema.company.id });
    const sgAdmin: SessionContext = { ...ctx, grants: [{ role: 'hr_admin', companyId: sg.id }] };
    expect(await refusal(previewHolidayPackLoad(sgAdmin, { country: 'MY', year: 2027 }))).toBe('noCompany');
    expect(await refusal(startHolidayPackLoad(sgAdmin, { country: 'MY', year: 2027 }))).toBe('noCompany');
    const myAdmin: SessionContext = { ...ctx, grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    expect((await previewHolidayPackLoad(myAdmin, { country: 'MY', year: 2027 })).add).toHaveLength(PUBLISHED);
    expect(await refusal(previewHolidayPackLoad(ctx, { country: 'MY', year: 2031 }))).toBe('noCalendar');
    expect(await rows2027()).toHaveLength(0);
  });

  it('refuses a group of another tenant', async () => {
    const other = await seedBase();
    const [foreign] = await owner.db.insert(schema.holidayGroup).values({ tenantId: other.tenantId, name: 'Fictional Other Tenant Group' })
      .returning({ id: schema.holidayGroup.id });
    expect(await refusal(startHolidayPackLoad(ctx, { country: 'MY', year: 2027, alsoTickGroupIds: [foreign.id] }))).toBe('unknownGroup');
  });
});
