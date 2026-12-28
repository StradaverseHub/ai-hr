/** Board ff39792c — Leave > Leave Calendar: which days of which requests are shown, and that the numbers agree.
 *
 *  - Approved means the request AND the date. Pending, rejected and cancelled requests are never shown; nor is a cancelled request whose
 *    date rows still say approved; of a request decided date by date, only the approved dates are.
 *  - The parts a cancellation of some days leaves (sibling rows under one parent_group_id) each follow their own status, and a request
 *    to cancel that waits changes nothing.
 *  - Half days, hours, emergency leave of two types, leave across a month and a year, imported history, and a leaver's last day.
 *  - Entries drawn and "+X more" together are the total of the day panel, for every day and every filter, in Month and in Week.
 *  - The reason of a request is nowhere in what the page is given.
 * All names are invented. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { decideLeave, decideLeaveCancellation, decideLeaveDates } from '../core/leave';
import { leaveCalendarPeople } from '../core/leave-calendar';
import { LEAVE_CALENDAR_DAY_SHOWN, LEAVE_CALENDAR_SEARCH_ROWS, dayCode, type CalendarDay } from '../lib/leave-calendar';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { companiesOf, dayPanelOf, drawnOn, groupHr, leaveTypeOf, screenOf, storeLeave } from './helpers/leave-calendar-fixture';
import type { SessionContext } from '../db/client';
import { MON, addDays, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let f: OutsideApproverFixture, hr: SessionContext;
let unpaid: string, medical: string;
beforeAll(async () => {
  await migrateTestDb(); await resetDb();
  f = await outsideApproverFixture();
  hr = groupHr(f);
  unpaid = await leaveTypeOf(f.b, 'UNPAID', 'Unpaid Leave', 'grey');
  medical = await leaveTypeOf(f.b, 'MEDICAL', 'Medical Leave', 'red');
}, 300_000);
afterAll(closeAll);

const jan = (day: number) => `2027-01-${String(day).padStart(2, '0')}`;
/** The person's own month: "11 ANNUAL PM", one entry for each leave type of each day. */
const drawn = (days: CalendarDay[]) => days.flatMap((d) => d.shown.flatMap((p) => p.leaves.map((l) => dayCode(`${d.day.slice(5)} ${codes.get(l.leaveTypeId)}`, l))));
let codes = new Map<string, string>();
async function ownMonth(who: Person, date = jan(1)): Promise<string[]> {
  const screen = await screenOf(who.ctx, { date });
  codes = new Map(screen.leaveTypes.map((t) => [t.id, t.code]));
  for (const d of screen.days!) expect(d.total, 'one person is one entry').toBeLessThanOrEqual(1);
  return drawn(screen.days!);
}
const on = (code: string, ...days: number[]) => days.map((d) => `01-${String(d).padStart(2, '0')} ${code}`);

describe('approved is the request and the date', () => {
  it('pending, rejected and cancelled leave is not shown, also when its date rows say approved', async () => {
    const who = await f.hire('Nadia Not Shown');
    for (const status of ['pending', 'rejected', 'cancelled'] as const) await storeLeave(f.b, who, jan(11), jan(12), { status });
    await storeLeave(f.b, who, jan(18), jan(19), { status: 'cancelled' }, [{ date: jan(18) }, { date: jan(19) }]);
    await storeLeave(f.b, who, jan(20), jan(21), { status: 'rejected' }, [{ date: jan(20) }, { date: jan(21), status: 'rejected' }]);
    expect(await ownMonth(who)).toEqual([]);
    const { list, leaveTypes } = await screenOf(who.ctx, { from: jan(1), to: jan(31) });
    expect([list!.rows, list!.read.total.count, leaveTypes]).toEqual([[], 0, []]);
  });

  it('of a request decided date by date only the approved dates, with the weekend between two of them', async () => {
    const who = await f.hire('Dina Date By Date');
    const id = await storeLeave(f.b, who, jan(11), jan(20), { days: '7' }, [11, 12, 13, 14, 15, 18, 19, 20].map((d) => ({ date: jan(d), status: d === 12 ? 'rejected' as const : 'approved' as const })));
    expect(await ownMonth(who)).toEqual(on('ANNUAL', 11, 13, 14, 15, 16, 17, 18, 19, 20));
    const { details, list } = await screenOf(who.ctx, { from: jan(1), to: jan(31), leave: id });
    expect(details!.leaves).toMatchObject([{ requestId: id, days: 7, partial: true, cancelling: false, runs: [{ from: jan(11), to: jan(11) }, { from: jan(13), to: jan(20) }] }]);
    expect(list!.rows.map((r) => [r.from, r.to, r.leaves.length])).toEqual([[jan(11), jan(20), 2]]);
    // The day between is nobody's.
    expect(await dayPanelOf(who.ctx, jan(12))).toEqual({ names: [], total: 0 });
  });

  it('a request still being decided shows the dates that are approved already', async () => {
    const who = await f.hire('Wati Half Decided');
    await storeLeave(f.b, who, jan(11), jan(13), { status: 'pending' }, [{ date: jan(11) }, { date: jan(12), status: 'pending' }, { date: jan(13), status: 'rejected' }]);
    expect(await ownMonth(who)).toEqual(on('ANNUAL', 11));
  });

  it('partly cancelled: the parts that are left follow their own status, and the panel shows the one that was pressed', async () => {
    const who = await f.hire('Chandra Cancelled One Day');
    const id = await f.apply(who, 1, { endDate: addDays(MON, 11) });
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    const asked = await f.cancel(who, id, [addDays(MON, 9)]);
    const days = async () => (await screenOf(who.ctx, { from: addDays(MON, 7), to: addDays(MON, 13) })).list!.rows.map((r) => [r.from, r.to]);
    // Waiting: the leave stays whole, and the panel says that a request to cancel waits.
    expect(await days()).toEqual([[addDays(MON, 7), addDays(MON, 11)]]);
    expect((await screenOf(who.ctx, { leave: id })).details!.leaves).toMatchObject([{ cancelling: true, partial: false }]);
    await decideLeaveCancellation(f.hr, { cancellationRequestId: asked, decision: 'approved' });
    const rows = await owner.db.select({ status: schema.leaveRequest.status, group: schema.leaveRequest.parentGroupId }).from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, who.employmentId));
    expect(rows.length, 'the product keeps the parts as sibling rows').toBeGreaterThan(1);
    expect(await days()).toEqual([[addDays(MON, 7), addDays(MON, 8)], [addDays(MON, 10), addDays(MON, 11)]]);
    const { list } = await screenOf(who.ctx, { from: addDays(MON, 7), to: addDays(MON, 13) });
    for (const row of list!.rows) {
      const { details } = await screenOf(who.ctx, { leave: row.id });
      expect(details!.leaves).toMatchObject([{ requestId: row.id, cancelling: false, runs: [{ from: row.from, to: row.to }], days: 2 }]);
    }
  });

  it('partly approved through the approver\'s own decision (D2)', async () => {
    const who = await f.hire('Rahim Real Decision');
    await f.line(who, f.manager);
    await f.dateByDate(true);
    await f.levels(['direct_manager']);
    const id = await f.apply(who);
    await decideLeaveDates(f.manager.ctx, { leaveRequestId: id, decisions: [0, 1, 2].map((n) => ({ leaveDate: addDays(MON, n), decision: n === 1 ? 'rejected' as const : 'approved' as const, ...(n === 1 ? { rejectReason: 'Stock count' } : {}) })) });
    expect(await f.status(id)).toBe('approved');
    const { details } = await screenOf(who.ctx, { date: MON, leave: id });
    expect(details!.leaves).toMatchObject([{ partial: true, days: 2, runs: [{ from: MON, to: MON }, { from: addDays(MON, 2), to: addDays(MON, 2) }] }]);
    await f.dateByDate(false);
  });

  it('sibling rows of one group, one of them cancelled, are two leaves of one person', async () => {
    const who = await f.hire('Sibling Rows'), parentGroupId = randomUUID();
    await storeLeave(f.b, who, jan(11), jan(12), { parentGroupId });
    await storeLeave(f.b, who, jan(13), jan(13), { parentGroupId, status: 'cancelled' });
    await storeLeave(f.b, who, jan(14), jan(15), { parentGroupId });
    expect(await ownMonth(who)).toEqual(on('ANNUAL', 11, 12, 14, 15));
    expect((await screenOf(who.ctx, { from: jan(1), to: jan(31) })).list!.rows.map((r) => [r.from, r.to])).toEqual([[jan(11), jan(12)], [jan(14), jan(15)]]);
  });
});

describe('what a day says', () => {
  it('half days alone, at the start and at the end of a span, and hours', async () => {
    const who = await f.hire('Hana Half Day');
    await storeLeave(f.b, who, jan(4), jan(4), { durationType: 'half_day_am', days: '0.5' });
    await storeLeave(f.b, who, jan(5), jan(5), { durationType: 'half_day_pm', days: '0.5' });
    await storeLeave(f.b, who, jan(6), jan(6), { durationType: 'hourly', days: '0.25', hours: '2' });
    await storeLeave(f.b, who, jan(11), jan(13), { halfDayEdge: 'first', days: '2.5' });
    await storeLeave(f.b, who, jan(18), jan(20), { halfDayEdge: 'last', days: '2.5' });
    await storeLeave(f.b, who, jan(25), jan(27), { halfDayEdge: 'both', days: '2' });
    expect(await ownMonth(who)).toEqual(['01-04 ANNUAL AM', '01-05 ANNUAL PM', '01-06 ANNUAL 2h', '01-11 ANNUAL PM', '01-12 ANNUAL', '01-13 ANNUAL', '01-18 ANNUAL', '01-19 ANNUAL', '01-20 ANNUAL AM', '01-25 ANNUAL PM', '01-26 ANNUAL', '01-27 ANNUAL AM']);
  });

  it('emergency leave of two types is one person a day, one row of the List, and both types in the panel', async () => {
    const who = await f.hire('Ezra Emergency'), parentGroupId = randomUUID();
    const paid = await storeLeave(f.b, who, jan(11), jan(12), { parentGroupId, days: '1' });
    const rest = await storeLeave(f.b, who, jan(11), jan(12), { parentGroupId, days: '1', leaveTypeId: unpaid });
    expect((await ownMonth(who)).sort()).toEqual([...on('ANNUAL', 11, 12), ...on('UNPAID', 11, 12)].sort());
    const { list, days } = await screenOf(who.ctx, { from: jan(1), to: jan(31) }).then(async (l) => ({ list: l.list!, days: (await screenOf(who.ctx)).days! }));
    expect(days.filter((d) => d.total > 0).map((d) => [d.day, d.total, d.shown.length])).toEqual([[jan(11), 1, 1], [jan(12), 1, 1]]);
    expect(list.rows.map((r) => new Set(r.leaves.map((l) => l.leaveTypeId)))).toEqual([new Set([f.b.annualLeaveTypeId, unpaid])]);
    for (const id of [paid, rest]) {
      const { details } = await screenOf(who.ctx, { leave: id });
      expect(details!.leaves.map((l) => l.requestId).sort(), 'both, whichever was pressed').toEqual([paid, rest].sort());
      expect(details!.leaves[0]!.requestId, 'the pressed one first').toBe(id);
    }
    const panel = (await screenOf(who.ctx, { day: jan(11) })).dayPanel!;
    expect([panel.total, panel.rows.length, panel.rows[0]!.leaves.length]).toEqual([1, 1, 2]);
  });

  it('leave across a month and a year is in both, whole in the List and in the panel', async () => {
    const who = await f.hire('Yusuf Year End');
    const id = await storeLeave(f.b, who, '2026-12-30', '2027-01-04', { days: '4' });
    expect(await ownMonth(who, '2026-12-01')).toEqual(['12-30 ANNUAL', '12-31 ANNUAL', '01-01 ANNUAL', '01-02 ANNUAL', '01-03 ANNUAL']);
    expect(await ownMonth(who)).toEqual(['12-30 ANNUAL', '12-31 ANNUAL', ...on('ANNUAL', 1, 2, 3, 4)]);
    expect(drawn((await screenOf(who.ctx, { view: 'week', date: jan(1) })).days!)).toEqual(['12-30 ANNUAL', '12-31 ANNUAL', ...on('ANNUAL', 1, 2, 3)]);
    for (const range of [{ from: '2026-12-01', to: '2026-12-31' }, { from: jan(1), to: jan(31) }, { from: jan(4), to: jan(4) }])
      expect((await screenOf(who.ctx, range)).list!.rows.map((r) => [r.id, r.from, r.to])).toEqual([[id, '2026-12-30', '2027-01-04']]);
    expect((await screenOf(who.ctx, { from: jan(5), to: jan(31) })).list!.rows).toEqual([]);
  });

  it('imported history is shown like any other approved leave', async () => {
    const who = await f.hire('Ivy Imported');
    await storeLeave(f.b, who, jan(11), jan(12), { importedHistory: true, externalReference: 'LV/FICTION/1' });
    expect(await ownMonth(who)).toEqual(on('ANNUAL', 11, 12));
  });

  it('a leaver is shown up to their last day, that day too', async () => {
    const who = await f.hire('Lina Leaver');
    const id = await storeLeave(f.b, who, jan(11), jan(15), { leaveTypeId: medical }), after = await storeLeave(f.b, who, jan(18), jan(19), { leaveTypeId: medical });
    const dated = await storeLeave(f.b, who, jan(4), jan(20), { leaveTypeId: medical, status: 'approved' }, [{ date: jan(4) }, { date: jan(12) }, { date: jan(20) }]);
    await owner.db.update(schema.employment).set({ terminatedOn: jan(12) }).where(eq(schema.employment.id, who.employmentId));
    const shown = async (day: number) => (await dayPanelOf(hr, jan(day), { type: medical })).names;
    expect([await shown(11), await shown(12), await shown(13), await shown(18)]).toEqual([['Lina Leaver'], ['Lina Leaver'], [], []]);
    expect((await screenOf(hr, { leave: after })).details).toBeNull();
    const { details } = await screenOf(hr, { leave: id });
    expect(details!.leaves[0]).toMatchObject({ requestId: id, runs: [{ from: jan(11), to: jan(12) }], days: null, endsWithEmployment: jan(12) });
    // Days stored one by one can still be counted.
    expect((await screenOf(hr, { leave: dated })).details!.leaves[0]).toMatchObject({ requestId: dated, runs: [{ from: jan(4), to: jan(12) }], days: 2, endsWithEmployment: jan(12) });
  });
});

describe('the numbers agree', () => {
  const PEOPLE = 63;
  let people: Person[];
  beforeAll(async () => {
    // Sixty-three people with one or two leaves of three types and all lengths, on the days around the 11th.
    people = [];
    for (let i = 0; i < PEOPLE; i++) {
      const who = await f.hire(`Crowd ${String(i).padStart(2, '0')}`, 'employee', i % 6 === 5 ? 'second' : 'first');
      people.push(who);
      if (i % 6 === 0) await owner.db.update(schema.assignment).set({ departmentId: f.b.deptB }).where(eq(schema.assignment.employmentId, who.employmentId));
      if (i % 4 === 0) await owner.db.update(schema.employment).set({ orgTeam: 'Night Shift' }).where(eq(schema.employment.id, who.employmentId));
    }
    for (const [i, who] of people.entries()) {
      const type = [f.b.annualLeaveTypeId, medical, unpaid][i % 3]!, start = 11 - (i % 4), days = i % 5;
      await storeLeave(f.b, who, jan(start), jan(start + days), { leaveTypeId: type });
      if (i % 7 === 0) await storeLeave(f.b, who, jan(25), jan(25 + (i % 3)), { leaveTypeId: medical });
      if (i % 9 === 0) await storeLeave(f.b, who, jan(11), jan(11), { leaveTypeId: unpaid, status: 'pending' });
    }
  }, 300_000);

  it('entries drawn and "+X more" are the day panel\'s total, in the same order, on every day under every filter', async () => {
    for (const type of [undefined, f.b.annualLeaveTypeId, medical, unpaid]) {
      const params: Record<string, string> = type ? { type } : {}, screen = await screenOf(hr, params);
      let crowded = 0;
      for (const d of screen.days!) {
        const { names, more } = drawnOn(screen, d.day);
        if (d.total === 0) { expect([names, more], d.day).toEqual([[], 0]); continue; }
        const panel = await dayPanelOf(hr, d.day, params), at = `${d.day} ${type ?? 'every type'}`;
        expect(names.length + more, at).toBe(panel.total);
        expect(panel.names.length, `${at}: the panel lists them all`).toBe(panel.total);
        expect(new Set(panel.names).size, `${at}: each person once`).toBe(panel.total);
        expect(d.shown.map((p) => p.name), `${at}: the first ones of the panel`).toEqual(panel.names.slice(0, LEAVE_CALENDAR_DAY_SHOWN));
        expect([...names].sort(), at).toEqual(d.shown.map((p) => p.name).sort());
        // The List of that one day holds the same people.
        const list = (await screenOf(hr, { ...params, from: d.day, to: d.day, size: '200' })).list!;
        expect(new Set(list.rows.map((r) => r.name)), at).toEqual(new Set(panel.names));
        if (panel.total > 50) crowded++;
      }
      if (!type) expect(crowded, 'a day with more than one page of people').toBeGreaterThan(0);
    }
  }, 600_000);

  it('and in Week, for company, department, team, chosen people and all of them together', async () => {
    // Their leave starts up to three days before the 11th and is up to five days long: the ones it does not reach are back at work that week.
    const crowd = (keep: (i: number) => boolean) => people.flatMap((_, i) => (keep(i) && i % 5 >= i % 4 ? [`Crowd ${String(i).padStart(2, '0')}`] : []));
    const some = [3, 12, 17, 24, 29].map((i) => people[i]!.employmentId).join(',');
    const cases: [Record<string, string>, (i: number) => boolean][] = [
      [{ company: f.secondCompanyId }, (i) => i % 6 === 5],
      [{ department: f.b.deptB }, (i) => i % 6 === 0],
      [{ team: 'Night Shift' }, (i) => i % 4 === 0],
      [{ people: some }, (i) => [3, 12, 17, 24, 29].includes(i)],
      [{ company: f.b.companyId, department: f.b.deptB, team: 'Night Shift', type: f.b.annualLeaveTypeId, people: some }, (i) => i === 12 || i === 24],
      [{ company: f.secondCompanyId, department: f.b.deptB }, () => false],
    ];
    for (const [params, keep] of cases) {
      const at = Object.keys(params).join('+'), screen = await screenOf(hr, { ...params, view: 'week', date: jan(11) }), seen = new Set<string>();
      expect([screen.unavailable, screen.days!.map((d) => d.day)], at).toEqual([false, [11, 12, 13, 14, 15, 16, 17].map(jan)]);
      for (const d of screen.days!) {
        const { names, more } = drawnOn(screen, d.day);
        const panel = await dayPanelOf(hr, d.day, params), list = (await screenOf(hr, { ...params, from: d.day, to: d.day, size: '200' })).list!;
        expect([names.length + more, panel.names.length, new Set(list.rows.map((r) => r.name)).size], `${at} ${d.day}`).toEqual([panel.total, panel.total, panel.total]);
        expect([...names].sort(), `${at} ${d.day}`).toEqual(panel.names.slice(0, LEAVE_CALENDAR_DAY_SHOWN).sort());
        for (const name of panel.names) seen.add(name);
      }
      expect([...seen].filter((n) => n.startsWith('Crowd')).sort(), at).toEqual(crowd(keep));
    }
    // The people chosen are named in the order they were chosen, with their Employee ID.
    const chosen = (await screenOf(hr, { people: some.split(',').reverse().join(',') })).people;
    expect(chosen.map((p) => p.name)).toEqual(['Crowd 29', 'Crowd 24', 'Crowd 17', 'Crowd 12', 'Crowd 03']);
    expect(chosen.every((p) => p.employeeCode)).toBe(true);
  }, 600_000);

  it('the employee search finds by name and by Employee ID, offers the first ones of many, and leavers last', async () => {
    const companies = await companiesOf(hr), search = (text: string) => leaveCalendarPeople(hr, companies, text);
    const crowd = await search('crowd');
    expect([crowd.people.map((p) => p.name), crowd.more]).toEqual([Array.from({ length: LEAVE_CALENDAR_SEARCH_ROWS }, (_, i) => `Crowd ${String(i).padStart(2, '0')}`), true]);
    const one = await search('Crowd 07');
    expect([one.people.map((p) => p.id), one.more]).toEqual([[people[7]!.employmentId], false]);
    expect((await search(one.people[0]!.employeeCode!)).people.map((p) => p.id)).toContain(people[7]!.employmentId);
    expect(await search('nobody has this name')).toEqual({ people: [], more: false });
    // Text that means something to the database is only text.
    expect((await search('%')).people).toEqual([]);
    await expect(async () => search('x'.repeat(101))).rejects.toThrow('Invalid search');
    await owner.db.update(schema.employment).set({ terminatedOn: jan(31) }).where(eq(schema.employment.id, people[0]!.employmentId));
    expect((await search('crowd 0')).people.map((p) => p.name).at(-1)).toBe('Crowd 00');
    await owner.db.update(schema.employment).set({ terminatedOn: null }).where(eq(schema.employment.id, people[0]!.employmentId));
  });

  it('leave of several days comes first, then the name', async () => {
    const { names } = await dayPanelOf(hr, jan(11), { type: medical });
    const long = new Map((await screenOf(hr, { type: medical, from: jan(11), to: jan(11), size: '200' })).list!.rows.map((r) => [r.name, r.from < r.to]));
    const wanted = [...names].sort((a, b) => Number(long.get(b)) - Number(long.get(a)) || (a < b ? -1 : 1));
    expect(names).toEqual(wanted);
    expect(new Set(long.values()).size, 'both kinds are there').toBe(2);
  });

  it('the List\'s pages hold every leave once, forwards, backwards and from the last page', async () => {
    const range = { from: '2026-12-01', to: jan(31) }, all = (await screenOf(hr, { ...range, size: '200' })).list!;
    expect(all.read.total.count).toBe(all.rows.length);
    expect(all.rows.length).toBeGreaterThan(PEOPLE);
    const ids = all.rows.map((r) => r.id);
    expect(all.rows.map((r) => r.from)).toEqual(all.rows.map((r) => r.from).toSorted());
    const forwards: string[] = [];
    let page = 0, after: string | undefined, read = all.read;
    do {
      const { list } = await screenOf(hr, { ...range, ...(after ? { after, page: String(page) } : {}) });
      forwards.push(...list!.rows.map((r) => r.id)); read = list!.read; after = list!.rows.at(-1)!.id; page++;
    } while (read.hasNext);
    expect(forwards).toEqual(ids);
    const last = (await screenOf(hr, { ...range, last: '1' })).list!;
    expect([last.rows.map((r) => r.id), last.read.hasNext, last.read.hasPrev]).toEqual([ids.slice(-25), false, true]);
    const before = (await screenOf(hr, { ...range, before: last.rows[0]!.id, page: '2' })).list!;
    expect(before.rows.map((r) => r.id)).toEqual(ids.slice(-50, -25));
  });

  it('the day panel goes back a page to where it was', async () => {
    const first = (await screenOf(hr, { day: jan(11) })).dayPanel!;
    const second = (await screenOf(hr, { day: jan(11), dayPage: '1', dayAfter: first.rows.at(-1)!.personId })).dayPanel!;
    expect([first.rows.length, first.read.hasNext, second.read.hasPrev, second.total]).toEqual([50, true, true, first.total]);
    const back = (await screenOf(hr, { day: jan(11), dayPage: '0', dayBefore: second.rows[0]!.personId })).dayPanel!;
    expect(back.rows.map((r) => r.personId)).toEqual(first.rows.map((r) => r.personId));
  });
});

it('a range that cannot be listed lists nothing, and no reason or document is in what the page is given', async () => {
  for (const range of [{ from: jan(31), to: jan(1) }, { from: '2027-01-01', to: '2028-06-01' }]) {
    const { list } = await screenOf(hr, range);
    expect([list!.rows, list!.read.total.count]).toEqual([[], 0]);
  }
  const { list } = await screenOf(hr, { from: jan(1), to: jan(31), size: '200' });
  const everything = JSON.stringify([await screenOf(hr, { day: jan(11), leave: list!.rows[0]!.id }), list]);
  expect(everything).toContain('Crowd');
  expect(everything).not.toMatch(/private reason|wedding|remark|attachment|document|"reason"/i);
});
