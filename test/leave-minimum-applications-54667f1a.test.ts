/**
 * Board 54667f1a (owner-approved plan, points 2 and 3) — WHAT EMPLOYEES MAY APPLY FOR, before and after the conversion.
 *
 *   · leave types stored as they were (their ticks, with or without a minimum) are converted by the statements of migration
 *     10950 itself, and then take the applications they took and refuse the ones they refused: a full day, a full day on a
 *     half-day shift, either half, hours, a half day on the first or the last date, two dates charged 1.5 days;
 *   · the one difference is named: a type that had a minimum of 1 day already takes a full day on a half-day shift now;
 *   · the lists the forms, the assistant and the mobile app are given are the same lists as before;
 *   · an application sent before the conversion can still be edited after it, whatever it was;
 *   · a full day on a half-day shift counts as 1 day against a minimum of 1, charged 0.5 as before; above 1 the days charged
 *     decide; Emergency Leave is never refused for the minimum.
 *
 * The conversion over a populated database is in test/leave-durations-10950-upgrade.test.ts. Monday to Friday are full days and
 * Saturday a half-day shift (as in test/half-shift-full-deduction-c3d7050f.test.ts). Fixed dates, "today" is passed in. Fictional.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setAttendancePolicy } from '../core/attendance';
import { editLeaveRequest, LeaveDurationNotAllowedError, LeaveMinDaysPerApplicationError, previewLeaveDeduction, requestLeave } from '../core/leave';
import { hireEmployee } from '../core/org';
import { listEligibleLeaveTypesFor, listLeaveTypes } from '../core/read';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = '2026-07-20';
const day = (monday: string, n: number) => new Date(Date.parse(`${monday}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const FIRST_MONDAY = '2026-08-03';
const HALVES = ['half_day_am', 'half_day_pm'];

let b: Base;
/** Two people, so that an application of two dates never meets one of a single date. */
let people: { employmentId: string; ctx: SessionContext }[];

type TypeValues = Partial<typeof schema.leaveType.$inferInsert>;
/** A leave type as it is stored before the conversion. */
async function typeOf(name: string, values: TypeValues): Promise<string> {
  const [row] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `F${randomUUID().slice(0, 7).toUpperCase()}`, name, paid: true, counting: 'working_days', allowNegativeBalance: true, ...values })
    .returning({ id: schema.leaveType.id });
  return row!.id;
}
/** The migration's own statements. */
const convert = () => owner.client.begin(async (tx) => {
  const chunks = readFileSync('db/migrations/10950_leave_minimum_decides_durations.sql', 'utf8').split('--> statement-breakpoint');
  expect(chunks.length).toBeGreaterThan(2);
  for (const chunk of chunks) await tx.unsafe(chunk);
});
const minimumOf = async (id: string) => (await owner.db.select({ v: schema.leaveType.minDaysPerApplication }).from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!.v;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setAttendancePolicy(adminCtx(b), {
    companyId: b.companyId, workStart: '09:00', workEnd: '18:00', breakMinutes: 60, lateAfter: '09:15', halfDayBefore: '13:00',
    workingDays: [1, 2, 3, 4, 5], halfWorkingDays: [6],
  });
  people = [];
  for (const name of ['Fictional Nadia', 'Fictional Omar']) {
    const hired = await hireEmployee(adminCtx(b), {
      person: { fullName: name, primaryEmail: `${randomUUID().slice(0, 8)}@minimum.test` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
    });
    people.push({ employmentId: hired.employmentId, ctx: { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, hired.personId, 'employee'), personId: hired.personId, roles: ['employee'] } });
  }
});

type Asked = Omit<Parameters<typeof requestLeave>[1], 'employmentId' | 'leaveTypeId' | 'today'>;
/** One week of applications: each on dates of its own, by the first person, the ones of two dates by the second. */
const APPLICATIONS = {
  full: { who: 0, ask: (m: string): Asked => ({ startDate: day(m, 0), endDate: day(m, 0) }) },
  morning: { who: 0, ask: (m: string): Asked => ({ startDate: day(m, 1), endDate: day(m, 1), durationType: 'half_day_am' }) },
  afternoon: { who: 0, ask: (m: string): Asked => ({ startDate: day(m, 2), endDate: day(m, 2), durationType: 'half_day_pm' }) },
  hours: { who: 0, ask: (m: string): Asked => ({ startDate: day(m, 3), endDate: day(m, 3), durationType: 'hourly', fromTime: '09:00', toTime: '11:00' }) },
  halfShift: { who: 0, ask: (m: string): Asked => ({ startDate: day(m, 5), endDate: day(m, 5) }) },
  firstDateHalf: { who: 1, ask: (m: string): Asked => ({ startDate: day(m, 0), endDate: day(m, 1), halfDayEdge: 'first' }) },
  lastDateHalf: { who: 1, ask: (m: string): Asked => ({ startDate: day(m, 2), endDate: day(m, 3), halfDayEdge: 'last' }) },
  fridaySaturday: { who: 1, ask: (m: string): Asked => ({ startDate: day(m, 4), endDate: day(m, 5) }) },
} as const;
type Kind = keyof typeof APPLICATIONS;
const KINDS = Object.keys(APPLICATIONS) as Kind[];
/** What it is charged, or why it is refused. */
async function answer(leaveTypeId: string, kind: Kind, monday: string): Promise<number | 'duration' | 'minimum'> {
  const { who, ask } = APPLICATIONS[kind];
  try {
    return (await requestLeave(people[who]!.ctx, { employmentId: people[who]!.employmentId, leaveTypeId, today: TODAY, ...ask(monday) })).days;
  } catch (e) {
    if (e instanceof LeaveDurationNotAllowedError) return 'duration';
    if (e instanceof LeaveMinDaysPerApplicationError) return 'minimum';
    throw e;
  }
}

/** By hand: `before` is what the build before this one answers for the row as it is stored. */
type Case = { name: string; stored: TypeValues; minimum: string | null; before: Record<Kind, number | 'duration' | 'minimum'>; differs?: Partial<Record<Kind, number>> };
const FULL_ONLY = { full: 1, morning: 'duration', afternoon: 'duration', hours: 'duration', halfShift: 0.5, firstDateHalf: 'duration', lastDateHalf: 'duration', fridaySaturday: 1.5 } as const;
const WITH_HALVES = { ...FULL_ONLY, morning: 0.5, afternoon: 0.5, firstDateHalf: 1.5, lastDateHalf: 1.5 } as const;
const CASES: Case[] = [
  { name: 'nothing ticked', stored: {}, minimum: '1.00', before: FULL_ONLY },
  { name: 'an empty list', stored: { durations: [] }, minimum: '1.00', before: FULL_ONLY },
  { name: 'both halves', stored: { durations: HALVES }, minimum: '0.50', before: WITH_HALVES },
  { name: 'both halves and hours', stored: { durations: [...HALVES, 'hourly'] }, minimum: null, before: { ...WITH_HALVES, hours: 0.25 } },
  // Kept: no minimum says these.
  { name: 'only First Half', stored: { durations: ['half_day_am'] }, minimum: null, before: { ...FULL_ONLY, morning: 0.5, lastDateHalf: 1.5 } },
  { name: 'only hours', stored: { durations: ['hourly'] }, minimum: null, before: { ...FULL_ONLY, hours: 0.25 } },
  { name: 'both halves under a minimum of 1', stored: { durations: HALVES, minDaysPerApplication: '1.00' }, minimum: '1.00',
    before: { ...WITH_HALVES, morning: 'minimum', afternoon: 'minimum', halfShift: 'minimum' } },
  // Said by its minimum already.
  { name: 'a minimum of 2', stored: { minDaysPerApplication: '2.00' }, minimum: '2.00', before: { ...FULL_ONLY, full: 'minimum', halfShift: 'minimum', fridaySaturday: 'minimum' } },
  { name: 'a minimum of 1', stored: { minDaysPerApplication: '1.00' }, minimum: '1.00', before: { ...FULL_ONLY, halfShift: 'minimum' }, differs: { halfShift: 0.5 } },
];

describe('54667f1a · every leave type goes on taking the applications it took', () => {
  it('a full day, a half-day shift, either half, hours, and a half day on an edge date', async () => {
    const ids: string[] = [];
    for (const c of CASES) ids.push(await typeOf(`Fictional ${c.name}`, c.stored));
    const lists = async () => Object.fromEntries((await listLeaveTypes(adminCtx(b))).filter((t) => ids.includes(t.id)).map((t) => [t.name, t.durations]));
    const offered = async () => Object.fromEntries((await listEligibleLeaveTypesFor(people[0]!.ctx, people[0]!.employmentId)).filter((t) => ids.includes(t.id)).map((t) => [t.name, t.durations]));
    const listsBefore = await lists(), offeredBefore = await offered();
    expect(Object.keys(offeredBefore)).toHaveLength(CASES.length);
    // Full days only is null, however it was stored; the rest is the stored list.
    expect(offeredBefore).toEqual(Object.fromEntries(CASES.map((c) => [`Fictional ${c.name}`, c.stored.durations?.length ? c.stored.durations : null])));

    await convert();

    expect(await lists()).toEqual(listsBefore);
    expect(await offered()).toEqual(offeredBefore);
    for (const [i, c] of CASES.entries()) {
      expect(await minimumOf(ids[i]!), c.name).toBe(c.minimum);
      const monday = day(FIRST_MONDAY, 7 * i);
      const now = {} as Record<Kind, number | 'duration' | 'minimum'>;
      for (const kind of KINDS) now[kind] = await answer(ids[i]!, kind, monday);
      expect(now, c.name).toEqual({ ...c.before, ...c.differs });
    }
  });

  it('an application sent before the conversion is edited after it, whatever it was', async () => {
    const [nadia] = people;
    const filed: { id: string; type: string; kind: Kind; monday: string }[] = [];
    const wanted: [TypeValues, Kind][] = [[{}, 'halfShift'], [{}, 'full'], [{ durations: HALVES }, 'morning'], [{ durations: HALVES }, 'halfShift'],
      [{ durations: [...HALVES, 'hourly'] }, 'hours'], [{ durations: ['half_day_pm'] }, 'afternoon']];
    for (const [i, [stored, kind]] of wanted.entries()) {
      const type = await typeOf(`Fictional ${kind} ${i}`, stored), monday = day(FIRST_MONDAY, 7 * i);
      const { leaveRequestId } = await requestLeave(nadia!.ctx, { employmentId: nadia!.employmentId, leaveTypeId: type, today: TODAY, ...APPLICATIONS[kind].ask(monday) });
      filed.push({ id: leaveRequestId, type, kind, monday });
    }
    await convert();
    for (const { id, type, kind, monday } of filed) {
      const { days: was } = (await owner.db.select({ days: schema.leaveRequest.days }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0]!;
      const asked = APPLICATIONS[kind].ask(monday);
      const edited = await editLeaveRequest(nadia!.ctx, { leaveRequestId: id, leaveTypeId: type, today: TODAY, ...asked, reason: 'Fictional: a clearer reason' });
      expect(edited.days, kind).toBe(Number(was));
      const [now] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
      expect(now, kind).toMatchObject({ status: 'pending', days: was, durationType: asked.durationType ?? 'full_day', reason: 'Fictional: a clearer reason' });
    }
  });
});

describe('54667f1a · a full day on a half-day shift', () => {
  const saturday = day(FIRST_MONDAY, 5);
  const file = (leaveTypeId: string, startDate: string, endDate: string) =>
    requestLeave(people[0]!.ctx, { employmentId: people[0]!.employmentId, leaveTypeId, startDate, endDate, today: TODAY });

  it('counts as 1 day against a minimum of 1 and is charged 0.5, when it is sent and when it is edited', async () => {
    const type = await typeOf('Fictional Study Leave', { minDaysPerApplication: '1.00' });
    expect((await previewLeaveDeduction(people[0]!.ctx, { employmentId: people[0]!.employmentId, leaveTypeId: type, startDate: saturday, endDate: saturday, today: TODAY })).days).toBe(0.5);
    const { leaveRequestId, days } = await file(type, saturday, saturday);
    expect(days).toBe(0.5);
    const next = day(saturday, 7);
    expect((await editLeaveRequest(people[0]!.ctx, { leaveRequestId, leaveTypeId: type, startDate: next, endDate: next, today: TODAY })).days).toBe(0.5);
    // Another leave type with a higher minimum: the days charged decide, in an edit as well.
    const longer = await typeOf('Fictional Long Leave', { minDaysPerApplication: '1.50' });
    await expect(editLeaveRequest(people[0]!.ctx, { leaveRequestId, leaveTypeId: longer, startDate: next, endDate: next, today: TODAY })).rejects.toBeInstanceOf(LeaveMinDaysPerApplicationError);
    const refusal = await file(longer, saturday, saturday).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(LeaveMinDaysPerApplicationError);
    expect(refusal).toMatchObject({ minDays: 1.5, requestedDays: 0.5 });
    expect((await file(longer, day(saturday, -1), saturday)).days, 'Friday and Saturday').toBe(1.5);
  });

  it('Emergency Leave is never refused for the minimum, which only decides what it offers', async () => {
    const type = await typeOf('Emergency Leave', { code: 'EMERGENCY', minDaysPerApplication: '3.00', balanceSourceTypeId: b.annualLeaveTypeId });
    expect((await file(type, FIRST_MONDAY, FIRST_MONDAY)).days).toBe(1);
    await expect(requestLeave(people[1]!.ctx, { employmentId: people[1]!.employmentId, leaveTypeId: type, startDate: FIRST_MONDAY, endDate: FIRST_MONDAY, durationType: 'half_day_am', today: TODAY }))
      .rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
  });
});
