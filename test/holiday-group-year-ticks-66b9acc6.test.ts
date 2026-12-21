/**
 * Board 66b9acc6, stage 2 (owner decisions D1–D3, 21 Dec 2026; docs/adr/0086-addendum-holiday-group-year-ticks.md) —
 * A HOLIDAY GROUP IS THE HOLIDAYS TICKED FOR EACH YEAR, and switching to that changes nobody's holidays.
 *
 * One populated fixture (2026 and 2027, Malaysia) holds every group shape the old rule knew: Standard with Member
 * States and a hand tick, Extended, Custom with a tick and its own extra day, a parent with an extra day and a linked
 * child with its own states (ignored) and extra day, a two-state group, and a group with no states (the new-screen
 * shape). Plus an employee with no group and one with a work state.
 *
 *  1. Before migration 10320, the read-only rehearsal (core/holiday-group-year-rehearsal.ts) finds ZERO differing
 *     employment-years and counts exactly the ticks 10320 will write.
 *  2. Replaying 10320's statements writes them; afterwards every employee's calendar (holidayDatesFor), working-day
 *     leave count (previewLeaveDeduction) and attendance day type (dayTypeFor) are the independent expected values
 *     the old rule gave. The re-queue trigger is back on, the replacement queue did not move, and a rerun adds nothing.
 *  3. A year a group has not saved keeps the old automatic rule (D1); a new group with nothing set is National only.
 *  4. holidayDatesFor and effectiveHolidayState agree: a saved year carries no gazette (s.60D) warning; an unsaved one
 *     still does.
 *  5. A company-wide calendar still comes first.
 *  6. Adding a holiday with groups ticked writes the ticks in the same transaction.
 *  7. A non-administrator is refused on every writer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createHoliday, createHolidayGroup, setGroupHolidays, updateHolidayGroup } from '../core/admin';
import { hireEmployee, setEmploymentHolidayCalendar } from '../core/org';
import { previewLeaveDeduction, requestLeave } from '../core/leave';
import { dayTypeFor } from '../core/attendance';
import { automaticHolidayCalendarFor, effectiveHolidayState, holidayDatesFor } from '../core/holidays';
import { HOLIDAY_GROUP_YEAR_TICKS_SELECT } from '../core/holiday-group-year-ticks';
import { rehearseHolidayGroupYearTicksTx } from '../core/holiday-group-year-rehearsal';
import { holidayGroupYearTicks, holidayGroupYearsNotSetUp } from '../core/holiday-group-usage';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const SQL = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '10320_holiday_group_year_ticks.sql'), 'utf8');
const statements = SQL.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
const applyMigration = async () => {
  for (const st of statements) await owner.client.unsafe(st);
};

// Two windows: ten weekdays of July 2026, and the first week of 2027.
const W1 = { startDate: '2026-07-20', endDate: '2026-07-31' };
const W2 = { startDate: '2027-01-01', endDate: '2027-01-08' };
const N = '2026-07-21'; // National
const SW = '2026-07-22'; // Sarawak
const SB = '2026-07-23'; // Sabah
const JH = '2026-07-24'; // Johor
const X = '2026-07-27'; // the Custom group's own extra day
const PX = '2026-07-28'; // the parent group's own extra day
const CX = '2026-07-29'; // the linked child's own extra day
const N27 = '2027-01-01'; // National, 2027
const WEEKDAYS_W1 = ['2026-07-20', '2026-07-21', '2026-07-22', '2026-07-23', '2026-07-24', '2026-07-27', '2026-07-28', '2026-07-29', '2026-07-30', '2026-07-31'];

type Who = 'plain' | 'wsSarawak' | 'std' | 'ext' | 'cus' | 'par' | 'chd' | 'two' | 'empty';
/** What the pre-Stage-2 rule gives each employee — written out by hand, never derived from the code under test. */
const EXPECTED: Record<Who, { w1: string[]; w2: string[] }> = {
  plain: { w1: [N], w2: [N27] },
  wsSarawak: { w1: [N, SW], w2: [N27] },
  std: { w1: [N, SW, JH], w2: [N27] }, // Sarawak by state, Johor by a hand tick
  ext: { w1: [N, SB], w2: [N27] },
  cus: { w1: [N, X], w2: [] }, // ticked National and its own extra day; no gazette
  par: { w1: [N, SW, PX], w2: [N27] },
  chd: { w1: [N, SW, PX, CX], w2: [N27] }, // the parent's Sarawak and extra day, its own extra day; its own Johor ignored
  two: { w1: [N, SB, JH], w2: [N27] },
  empty: { w1: [N], w2: [N27] }, // no states stored: National only
};

let b: Base;
let ctx: SessionContext;
let leaveTypeId: string;
const E = {} as Record<Who, string>;
const G = {} as Record<'std' | 'ext' | 'cus' | 'par' | 'chd' | 'two' | 'empty', string>;
const H = {} as Record<'n' | 'sw' | 'sb' | 'jh' | 'n27', string>;

const sorted = (s: Iterable<string>) => [...s].sort();
const datesFor = (employmentId: string, w: { startDate: string; endDate: string }) =>
  withTenant(ctx, async (tx) => sorted(await holidayDatesFor(tx, { employmentId, ...w })));
const automaticFor = (employmentId: string, w: { startDate: string; endDate: string }) =>
  withTenant(ctx, async (tx) => sorted(new Set((await automaticHolidayCalendarFor(tx, { employmentId, ...w })).map((h) => h.date))));
const ticksOf = async (groupId: string) =>
  (await owner.client<{ d: string }[]>`select h.holiday_date::text as d from holiday_group_holiday j join holiday h on h.id = j.holiday_id
    where j.holiday_group_id = ${groupId}::uuid order by 1`).map((r) => r.d);
const hire = async () =>
  (await hireEmployee(ctx, {
    person: { fullName: 'Fictional Calendar Person', primaryEmail: `cal_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  })).employmentId;
const assign = (employmentId: string, groupId: string) =>
  setEmploymentHolidayCalendar(ctx, { employmentId, selection: { kind: 'group', groupId } });
const queueGenerations = async () =>
  (await owner.client<{ n: string }[]>`select coalesce(sum(generation), 0)::text as n from replacement_holiday_queue where tenant_id = ${b.tenantId}::uuid`)[0].n;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  ctx = adminCtx(b);
  await owner.db.update(schema.company).set({ defaultWorkState: null }).where(eq(schema.company.id, b.companyId));
  const [lt] = await owner.db
    .insert(schema.leaveType)
    .values({ allowNegativeBalance: true, tenantId: b.tenantId, code: 'WDY', name: 'Fictional working-day leave', paid: true, counting: 'working_days' })
    .returning({ id: schema.leaveType.id });
  leaveTypeId = lt.id;
  const gazette = await owner.db
    .insert(schema.holiday)
    .values([
      { tenantId: b.tenantId, country: 'MY', state: null, holidayDate: N, name: 'Fictional National Day' },
      { tenantId: b.tenantId, country: 'MY', state: 'Sarawak', holidayDate: SW, name: 'Fictional Sarawak Day' },
      { tenantId: b.tenantId, country: 'MY', state: 'Sabah', holidayDate: SB, name: 'Fictional Sabah Day' },
      { tenantId: b.tenantId, country: 'MY', state: 'Johor', holidayDate: JH, name: 'Fictional Johor Day' },
      { tenantId: b.tenantId, country: 'MY', state: null, holidayDate: N27, name: 'Fictional New Year' },
    ])
    .returning({ id: schema.holiday.id, d: schema.holiday.holidayDate });
  const idOn = (d: string) => gazette.find((r) => r.d === d)!.id;
  Object.assign(H, { n: idOn(N), sw: idOn(SW), sb: idOn(SB), jh: idOn(JH), n27: idOn(N27) });

  // Every shape of the pre-Stage-2 rule, created through the service as the old screen did.
  G.std = (await createHolidayGroup(ctx, { name: 'Fictional Standard Sarawak', states: ['Sarawak'], archetype: 'standard', holidayIds: [H.jh] })).id;
  G.ext = (await createHolidayGroup(ctx, { name: 'Fictional Extended Sabah', states: ['Sabah'], archetype: 'extended' })).id;
  G.cus = (await createHolidayGroup(ctx, { name: 'Fictional Custom', states: [], archetype: 'custom', holidayIds: [H.n] })).id;
  G.par = (await createHolidayGroup(ctx, { name: 'Fictional Parent Sarawak', states: ['Sarawak'], archetype: 'standard' })).id;
  G.chd = (await createHolidayGroup(ctx, { name: 'Fictional Linked Child', states: ['Johor'], archetype: 'standard', parentGroupId: G.par })).id;
  G.two = (await createHolidayGroup(ctx, { name: 'Fictional Sabah and Johor', states: ['Sabah', 'Johor'] })).id;
  G.empty = (await createHolidayGroup(ctx, { name: 'Fictional New Screen Group' })).id;
  await owner.db.insert(schema.holiday).values([
    { tenantId: b.tenantId, country: 'MY', holidayGroupId: G.cus, holidayDate: X, name: 'Fictional Custom Family Day', holidayType: 'company' },
    { tenantId: b.tenantId, country: 'MY', holidayGroupId: G.par, holidayDate: PX, name: 'Fictional Parent Family Day', holidayType: 'company' },
    { tenantId: b.tenantId, country: 'MY', holidayGroupId: G.chd, holidayDate: CX, name: 'Fictional Child Family Day', holidayType: 'company' },
  ]);

  E.plain = await hire();
  E.wsSarawak = await hire();
  await owner.db.update(schema.employment).set({ workState: 'Sarawak' }).where(eq(schema.employment.id, E.wsSarawak));
  for (const k of ['std', 'ext', 'cus', 'par', 'chd', 'two', 'empty'] as const) {
    E[k] = await hire();
    await assign(E[k], G[k]);
  }
}, 240_000);
afterAll(closeAll);

describe('66b9acc6 stage 2 — migration 10320 file', () => {
  it('holds the trigger hold, ONE insert of the shared SELECT verbatim, and the trigger release; nothing else', () => {
    expect(statements).toHaveLength(3);
    expect(statements[0]).toMatch(/DISABLE TRIGGER "replacement_holiday_dirty";?$/m);
    expect(statements[1]).toMatch(/^INSERT INTO "holiday_group_holiday" \("tenant_id", "holiday_group_id", "holiday_id"\)$/m);
    expect(statements[1]).toContain(HOLIDAY_GROUP_YEAR_TICKS_SELECT);
    expect(statements[1]).toMatch(/ON CONFLICT \("holiday_group_id", "holiday_id"\) DO NOTHING;?$/);
    expect(statements[2]).toMatch(/^ALTER TABLE "holiday_group_holiday" ENABLE TRIGGER "replacement_holiday_dirty";?$/);
    const code = SQL.replace(/--[^\n]*/g, '');
    for (const forbidden of [/\bDROP\b/i, /\bGRANT\b/i, /\bPOLICY\b/i, /\bADD COLUMN\b/i, /\bDELETE\b/i, /\bUPDATE\s+"?holiday/i])
      expect(code, String(forbidden)).not.toMatch(forbidden);
  });
});

describe('66b9acc6 stage 2 — the switch on a populated fixture', () => {
  it('before: the old rule gives the expected calendars, and the rehearsal finds zero difference', async () => {
    for (const who of Object.keys(EXPECTED) as Who[]) {
      expect(await automaticFor(E[who], W1), `${who} 2026`).toEqual(EXPECTED[who].w1);
      expect(await automaticFor(E[who], W2), `${who} 2027`).toEqual(EXPECTED[who].w2);
    }
    const r = await withTenant(ctx, (tx) => rehearseHolidayGroupYearTicksTx(tx, b.tenantId), { readOnlySnapshot: true });
    expect(r.loadedYears).toEqual([2026, 2027]);
    expect(r.groups).toEqual({ total: 7, standard: 5, extended: 1, custom: 1, withParent: 1, withStates: 5 });
    // Independently counted: std 3, ext 3, cus 1, par 4, chd 5, two 4, empty 2 new ticks; 13 group-years saved.
    expect(r.ticksToInsert).toBe(22);
    expect(r.groupYearsToSave).toBe(13);
    expect(r.employmentsWithGroup).toBe(7);
    expect(r.employmentYearsCompared).toBeGreaterThanOrEqual(2 * 9);
    expect(r.employmentYearsDiffering).toBe(0);
    expect(r.holidaysMissingAfter + r.holidaysExtraAfter).toBe(0);
  });

  it('applies: every calendar, leave count and day type is what it was; the trigger is back and nothing re-queued', async () => {
    const queued = await queueGenerations();
    await applyMigration();
    expect(await queueGenerations(), 'no re-queue for the inserted ticks').toBe(queued);
    const [trigger] = await owner.client<{ tgenabled: string }[]>`select tgenabled from pg_trigger
      where tgname = 'replacement_holiday_dirty' and tgrelid = 'holiday_group_holiday'::regclass`;
    expect(trigger.tgenabled).toBe('O');

    expect(await ticksOf(G.std)).toEqual([N, SW, JH, N27]);
    expect(await ticksOf(G.cus)).toEqual([N, X]);
    expect(await ticksOf(G.chd)).toEqual([N, SW, PX, CX, N27]); // D2: the parent's holidays are the child's own ticks
    expect(await ticksOf(G.empty)).toEqual([N, N27]);

    for (const who of Object.keys(EXPECTED) as Who[]) {
      const { w1, w2 } = EXPECTED[who];
      expect(await datesFor(E[who], W1), `${who} 2026`).toEqual(w1);
      expect(await datesFor(E[who], W2), `${who} 2027`).toEqual(w2);
      const preview = await previewLeaveDeduction(ctx, { employmentId: E[who], leaveTypeId, ...W1 });
      expect(Number(preview.days), `${who} working days`).toBe(WEEKDAYS_W1.length - w1.length);
      for (const date of WEEKDAYS_W1) {
        const type = await dayTypeFor(ctx, E[who], date);
        expect(type === 'holiday', `${who} ${date}`).toBe(w1.includes(date));
      }
    }

    // A second run writes nothing.
    const [{ n: before }] = await owner.client<{ n: number }[]>`select count(*)::int as n from holiday_group_holiday where tenant_id = ${b.tenantId}::uuid`;
    await applyMigration();
    const [{ n: after }] = await owner.client<{ n: number }[]>`select count(*)::int as n from holiday_group_holiday where tenant_id = ${b.tenantId}::uuid`;
    expect(after).toBe(before);
  });

  it('after the switch a saved year no longer follows the old parent (D2) or the stored states', async () => {
    // Changing the parent's states (through the API, which still takes them) moves nobody in a saved year.
    await updateHolidayGroup(ctx, { id: G.par, states: ['Sabah'] });
    expect(await datesFor(E.chd, W1)).toEqual(EXPECTED.chd.w1);
    expect(await datesFor(E.par, W1)).toEqual(EXPECTED.par.w1);
    await updateHolidayGroup(ctx, { id: G.par, states: ['Sarawak'] });
  });

  it('a year the group has not saved keeps the old automatic rule; a new group with nothing set is National only', async () => {
    const fresh = await createHolidayGroup(ctx, { name: 'Fictional Fresh Group' });
    const freshSabah = await createHolidayGroup(ctx, { name: 'Fictional Fresh Sabah', states: ['Sabah'] });
    const e1 = await hire();
    const e2 = await hire();
    await assign(e1, fresh.id);
    await assign(e2, freshSabah.id);
    expect(await datesFor(e1, W1)).toEqual([N]);
    expect(await datesFor(e2, W1)).toEqual([N, SB]);
    // The Holiday Groups list counts them for each loaded year from the given date on.
    const notSetUp = await holidayGroupYearsNotSetUp(ctx, '2026-07-01');
    const y2026 = notSetUp.find((y) => y.year === 2026)!;
    expect(sorted(y2026.groupIds)).toEqual(sorted([fresh.id, freshSabah.id]));
    expect(y2026.employees).toBe(2);
    const y2027 = notSetUp.find((y) => y.year === 2027)!;
    expect(sorted(y2027.groupIds)).toEqual(sorted([fresh.id, freshSabah.id, G.cus])); // Custom has nothing in 2027
    expect(y2027.employees).toBe(3);
  });

  it('holidayDatesFor and effectiveHolidayState agree: a saved year carries no gazette warning, an unsaved one does', async () => {
    const eff = await withTenant(ctx, (tx) => effectiveHolidayState(tx, E.std));
    expect(eff?.tickedYears).toEqual([2026, 2027]);
    expect(eff?.states).toEqual(['Sarawak']); // kept for the replacement-holiday regions
    const saved = await requestLeave(ctx, { employmentId: E.std, leaveTypeId, ...W1 });
    expect(saved.holidayWarnings ?? null).toBeNull();
    const unsavedGroup = await createHolidayGroup(ctx, { name: 'Fictional Unsaved Sarawak', states: ['Sarawak'] });
    const e = await hire();
    await assign(e, unsavedGroup.id);
    const effUnsaved = await withTenant(ctx, (tx) => effectiveHolidayState(tx, e));
    expect(effUnsaved?.tickedYears).toBeUndefined();
    const unsaved = await requestLeave(ctx, { employmentId: e, leaveTypeId, ...W1 });
    expect(unsaved.holidayWarnings).toBeTruthy();
  });

  it('a company-wide calendar still comes first; a group adds its extra days and the ticks the old rule let through', async () => {
    const CO = '2026-07-30';
    const [row] = await owner.db
      .insert(schema.holiday)
      .values({ tenantId: b.tenantId, country: 'MY', companyId: b.companyId, holidayDate: CO, name: 'Fictional Company Day', holidayType: 'company' })
      .returning({ id: schema.holiday.id });
    try {
      expect(await datesFor(E.plain, W1)).toEqual([CO]);
      expect(await datesFor(E.std, W1)).toEqual([CO]); // ticked gazette rows never reach through a company calendar
      expect(await datesFor(E.chd, W1)).toEqual([PX, CX, CO].sort()); // a Standard child: scoped ticks only
      expect(await datesFor(E.cus, W1)).toEqual([N, X, CO].sort()); // a Custom group: all its ticks, as before
      // Both exactly what the old rule gave under the company calendar.
      expect(await automaticFor(E.chd, W1)).toEqual([PX, CX, CO].sort());
      expect(await automaticFor(E.cus, W1)).toEqual([N, X, CO].sort());
      // Only the documented residual differs: the Standard group's HAND-ticked Johor day reached through the company
      // calendar before (old: CO + Johor); it cannot be told from a written-in gazette tick now (new: CO).
      expect(await automaticFor(E.std, W1)).toEqual([JH, CO].sort());
    } finally {
      await owner.db.delete(schema.holiday).where(eq(schema.holiday.id, row.id));
    }
  });

  it('adding a holiday with groups ticked writes the ticks in the same transaction; others do not get it', async () => {
    const offered = await holidayGroupYearTicks(ctx);
    const std2026 = offered.find((g) => g.groupId === G.std && g.year === 2026 && g.country === 'MY')!;
    expect(sorted(std2026.states)).toEqual(['Johor', 'Sarawak']);
    expect(std2026.national).toBe(true);
    const added = await createHoliday(ctx, { country: 'MY', holidayDate: '2026-07-30', name: 'Fictional Harvest', addToGroupIds: [G.std] });
    expect(await datesFor(E.std, W1)).toEqual([...EXPECTED.std.w1, '2026-07-30'].sort());
    expect(await datesFor(E.ext, W1)).toEqual(EXPECTED.ext.w1);
    const [event] = await owner.client<{ payload: { added: string[] } }[]>`select payload from domain_event
      where tenant_id = ${b.tenantId}::uuid and aggregate_id = ${G.std}::uuid and event_type = 'holiday-group.holidays.set'
      order by occurred_at desc, id desc limit 1`;
    expect(event.payload.added).toEqual([added.id]);
  });

  it('a non-administrator is refused on every writer and nothing changes', async () => {
    const employee: SessionContext = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] };
    const [{ n: links }] = await owner.client<{ n: number }[]>`select count(*)::int as n from holiday_group_holiday where tenant_id = ${b.tenantId}::uuid`;
    await expect(createHoliday(employee, { country: 'MY', holidayDate: '2026-07-31', name: 'Fictional Sneaky', addToGroupIds: [G.std] })).rejects.toThrow();
    await expect(createHolidayGroup(employee, { name: 'Fictional Sneaky Group' })).rejects.toThrow();
    await expect(updateHolidayGroup(employee, { id: G.std, name: 'Fictional Sneaky Rename' })).rejects.toThrow();
    await expect(setGroupHolidays(employee, { groupId: G.std, holidayIds: [] })).rejects.toThrow();
    const [{ n: after }] = await owner.client<{ n: number }[]>`select count(*)::int as n from holiday_group_holiday where tenant_id = ${b.tenantId}::uuid`;
    expect(after).toBe(links);
  });
});
