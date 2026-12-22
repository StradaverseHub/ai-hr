/**
 * b19e17cd Stage 2 — the half day on the edge of a multi-day leave on the calendar and team surfaces, against the
 * database, with absence relief (and so the absence pay deduction) left exactly as it was.
 *
 * Fixture, on a Monday–Friday schedule with no holidays, both approved:
 *  - FIRST: Wed 13 – Wed 20 Jan 2027 with a first-day half (13 Jan: the afternoon off);
 *  - LAST:  Wed 3 – Wed 10 Feb 2027 with a last-day half (10 Feb: the morning off).
 * Expected values are written out by hand from those dates, never derived from the code under test.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '../db/client';
import { hireEmployee } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { setAttendancePolicy, calendarWindowDatedFacts } from '../core/attendance';
import { readCalendarWindowInputsTx } from '../core/calendar-window-inputs';
import { plannedAbsences } from '../core/read';
import {
  approvedLeaveDates,
  approvedLeavePresenceByEmploymentTx,
  approvedLeavePresenceFromRows,
  decideLeave,
  leaveCalendarPresenceByEmploymentTx,
  leaveCalendarPresenceRowsJsonSql,
  myTeamLeaveProjection,
  nextApprovedLeavePresenceTx,
  requestLeave,
} from '../core/leave';
import { attendanceDayEditor } from '../packs/attendance/day-adjustment';
import { halfDayEdgePillPieces } from '../lib/leave-half-day-edge-pill';
import { myTeamLeaveOn, myTeamTodayLeaveFlags } from '../lib/my-team-leave-day';
import * as schema from '../db/schema';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = '2027-01-04';
let b: Base;
let emp: string;
let personId: string;
let firstId: string;
let lastId: string;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  await setAttendancePolicy(adminCtx(b), {
    companyId: b.companyId, workStart: '09:00', workEnd: '18:00', breakMinutes: 60, lateAfter: '09:15', halfDayBefore: '13:00',
    workingDays: [1, 2, 3, 4, 5], halfWorkingDays: [],
  });
  await owner.db.update(schema.leaveType)
    .set({ counting: 'working_days', durations: ['full_day', 'half_day_am', 'half_day_pm'] })
    .where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  const hired = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Edge Stage Two', primaryEmail: `hde2_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  emp = hired.employmentId;
  personId = hired.personId;
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId, employmentId: emp, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '20.00', effectiveOn: '2027-01-01',
  });
  const apply = async (startDate: string, endDate: string, halfDayEdge: 'first' | 'last') => {
    const r = await requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: b.annualLeaveTypeId, startDate, endDate, halfDayEdge, today: TODAY });
    expect(r.days).toBe(5.5);
    await decideLeave(adminCtx(b), { leaveRequestId: r.leaveRequestId, decision: 'approved' });
    return r.leaveRequestId;
  };
  firstId = await apply('2027-01-13', '2027-01-20', 'first');
  lastId = await apply('2027-02-03', '2027-02-10', 'last');
});
afterAll(async () => {
  await closeAll();
});

const read = <T,>(fn: (tx: Tx) => Promise<T>) => withTenant(adminCtx(b), fn, { readOnlySnapshot: true });

describe('calendar presence', () => {
  it('shows the edge date as a half day and every other date as a full day', async () => {
    const { approved, pending } = await read(tx => leaveCalendarPresenceByEmploymentTx(tx, [emp], '2027-01-13', '2027-02-10'));
    const days = approved.get(emp)!;
    expect(days.get('2027-01-13')).toBe('part_day');
    expect(days.get('2027-01-14')).toBe('full_day');
    expect(days.get('2027-01-20')).toBe('full_day');
    expect(days.get('2027-02-03')).toBe('full_day');
    expect(days.get('2027-02-09')).toBe('full_day');
    expect(days.get('2027-02-10')).toBe('part_day');
    expect(pending.get(emp)).toBeUndefined();
    const single = await read(tx => approvedLeavePresenceByEmploymentTx(tx, [emp], '2027-01-13', '2027-01-13'));
    expect([...single.get(emp)!]).toEqual([['2027-01-13', 'part_day']]);
  });

  it('the bundled Home rows say the same, and the full-day rows keep the edge date', async () => {
    const [display, relief] = await read(async tx => {
      const rows = await tx.execute(sql`select ${leaveCalendarPresenceRowsJsonSql([emp], '2027-02-09', '2027-02-10', false)} as display,
        ${leaveCalendarPresenceRowsJsonSql([emp], '2027-02-09', '2027-02-10', true)} as relief`) as unknown as { display: unknown; relief: unknown }[];
      return [rows[0].display, rows[0].relief];
    });
    expect([...approvedLeavePresenceFromRows(display).get(emp)!]).toEqual([['2027-02-09', 'full_day'], ['2027-02-10', 'part_day']]);
    expect([...approvedLeavePresenceFromRows(relief).get(emp)!]).toEqual([['2027-02-09', 'full_day'], ['2027-02-10', 'full_day']]);
  });

  it('the calendar window statement answers the same display, and its absence facts keep the edge date', async () => {
    const out = await read(async tx => {
      const pre = await readCalendarWindowInputsTx(tx, emp, '2027-01-01', '2027-02-28');
      const shown = await leaveCalendarPresenceByEmploymentTx(tx, [emp], '2027-01-13', '2027-01-14', pre);
      const relieved = await calendarWindowDatedFacts(pre).approvedLeaveDates(tx, [emp], '2027-01-13', '2027-01-14');
      const row = pre.presence?.approved.find(r => r.date === '2027-01-13');
      return { shown: [...shown.approved.get(emp)!], relieved: [...relieved.get(emp)!].sort(), row };
    });
    expect(out.shown).toEqual([['2027-01-13', 'part_day'], ['2027-01-14', 'full_day']]);
    expect(out.relieved).toEqual(['2027-01-13', '2027-01-14']);
    expect(out.row).toMatchObject({ presence: 'full_day', edge: true });
  });
});

describe('absence relief is unchanged (payroll: D3 and nothing else)', () => {
  it('approvedLeaveDates still relieves both edge dates as full leave dates', async () => {
    const dates = await read(tx => approvedLeaveDates(tx, [emp], '2027-01-13', '2027-02-10'));
    const mine = dates.get(emp)!;
    expect(mine.has('2027-01-13')).toBe(true);
    expect(mine.has('2027-02-10')).toBe(true);
    expect(mine.has('2027-01-21')).toBe(false);
  });
});

describe('the Today next-leave card', () => {
  it('is a half day on the edge date and a full day after it', async () => {
    const at = (today: string) => read(tx => nextApprovedLeavePresenceTx(tx, emp, today));
    expect(await at('2027-01-13')).toEqual({ requestId: firstId, date: '2027-01-13', duration: 'part_day' });
    expect(await at('2027-01-14')).toEqual({ requestId: firstId, date: '2027-01-14', duration: 'full_day' });
    expect(await at('2027-01-21')).toEqual({ requestId: lastId, date: '2027-02-03', duration: 'full_day' });
    expect(await at('2027-02-10')).toEqual({ requestId: lastId, date: '2027-02-10', duration: 'part_day' });
  });
});

describe('My Team', () => {
  it('the edge date is the afternoon half and counts as half-day leave', async () => {
    const projected = await myTeamLeaveProjection(adminCtx(b), { employmentIds: [emp], from: '2027-01-13', to: '2027-01-14', today: TODAY });
    const edge = myTeamLeaveOn(projected, emp, '2027-01-13');
    expect(edge.map(l => [l.requestId, l.session, l.days])).toEqual([[firstId, 'PM', 0.5]]);
    expect(myTeamTodayLeaveFlags(edge)).toEqual({ onLeave: false, halfDayLeave: true });
    const next = myTeamLeaveOn(projected, emp, '2027-01-14');
    expect(next.map(l => [l.session, l.days])).toEqual([['full_day', 1]]);
    expect(myTeamTodayLeaveFlags(next)).toEqual({ onLeave: true, halfDayLeave: false });
  });
});

describe('the leave calendar', () => {
  it('carries each request\'s half day, and its pill draws that date as the half', async () => {
    const rows = await plannedAbsences(adminCtx(b), [b.companyId], { from: '2027-01-01', to: '2027-02-28' }, TODAY, { personIds: [personId] });
    const leaves = rows.find(r => r.id === personId)!.leaves;
    const first = leaves.filter(l => l.id === firstId), last = leaves.filter(l => l.id === lastId);
    expect(first.length).toBeGreaterThan(0);
    expect(last.length).toBeGreaterThan(0);
    for (const l of first) expect(l.halfDayEdgeDay).toEqual({ date: '2027-01-13', half: 'pm' });
    for (const l of last) expect(l.halfDayEdgeDay).toEqual({ date: '2027-02-10', half: 'am' });
    expect(first.flatMap(l => halfDayEdgePillPieces(l)).filter(p => p.half)).toEqual([{ startDate: '2027-01-13', endDate: '2027-01-13', half: 'pm' }]);
    expect(last.flatMap(l => halfDayEdgePillPieces(l)).filter(p => p.half)).toEqual([{ startDate: '2027-02-10', endDate: '2027-02-10', half: 'am' }]);
    // The pill's own duration is still the request's: the cancel and approval affordances key off it unchanged.
    for (const l of [...first, ...last]) expect(l.durationType).toBe('full_day');
  });
});

describe('the attendance day screen', () => {
  it('shows the edge date\'s leave as its half and every other date as the request\'s own', async () => {
    const duration = async (date: string) => (await attendanceDayEditor(adminCtx(b), emp, date))!.leave.map(l => l.duration);
    expect(await duration('2027-01-13')).toEqual(['half_day_pm']);
    expect(await duration('2027-01-14')).toEqual(['full_day']);
    expect(await duration('2027-02-10')).toEqual(['half_day_am']);
    expect(await duration('2027-02-03')).toEqual(['full_day']);
  });
});
