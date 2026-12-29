/** Board acb42d8f — Leave Management › Leave History, the rules without a database (lib/leave-history-view.ts): which year the
 *  tab shows, what each line says was really taken, the days in the panel, and the approval history of one application.
 *  The amounts come from the shared Leave Taken rules (summariseLeaveTaken); every expected value is written out here. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import en from '../messages/en.json';
import { summariseLeaveTaken, type LeaveTakenSource } from '../core/leave-management';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  addLeaveQuantities, applicationDays, approvalHistory, datePeriods, datesText, offeredHistoryYears, selectedHistoryYear, spacedDateTime, takenNote,
  type HistoryEntry, type TakenInYear,
} from '../lib/leave-history-view';
import type {
  LeaveHistoryCancellation, LeaveHistoryDetails, LeaveHistoryEvent, LeaveHistoryLine, LeaveHistoryPart, LeaveHistoryStep,
} from '../packs/leave/service';

const TODAY = '2026-08-20';
const AL = '00000000-0000-4000-8000-0000000000a1', UL = '00000000-0000-4000-8000-0000000000c1';

/** One part of an application: Annual Leave, 10 to 12 August, approved. */
const part = (over: Partial<LeaveHistoryPart> = {}): LeaveHistoryPart => ({
  requestId: 'r1', leaveTypeId: AL, leaveType: 'Annual Leave', leaveCode: 'AL', startDate: '2026-08-10', endDate: '2026-08-12', days: 3, status: 'approved', unpaidDays: 0,
  charged: true, decidedAt: '2026-07-22T02:00:00.000Z', hasDocument: false, unit: 'day', durationType: 'full_day', hours: null, hasRemark: false, importedHistory: false,
  submittedAt: '2026-07-20T03:30:00.000Z', submittedBy: 'Aina Rahman', decision: { by: null, at: null, actingMode: null, onBehalfOf: null }, steps: [], dates: [], ...over,
});
/** The same part as the Leave Taken read gives it, one day on each of its dates. */
const source = (p: LeaveHistoryPart, dates: string[], over: Partial<LeaveTakenSource> = {}): LeaveTakenSource => {
  const weight = Math.round((p.days / dates.length) * 100) / 100, deducted = over.deducted ?? p.days;
  return {
    requestId: p.requestId, reference: `#${p.requestId}`, leaveTypeId: p.leaveTypeId, leaveType: p.leaveType, leaveCode: p.leaveCode, unit: p.unit, startDate: p.startDate, endDate: p.endDate,
    days: p.days, unpaidDays: p.unpaidDays, durationType: p.durationType, hours: p.hours, fromTime: null, toTime: null, importedHistory: p.importedHistory, parentGroupId: null,
    appliedOn: '2026-07-20', decidedAt: null, approver: null, balances: deducted > 0 ? [{ leaveTypeId: AL, leaveType: 'Annual Leave', deducted }] : [], ledger: [], perDate: false, notSplit: false,
    dates: dates.map((date) => ({ date, weight })), ...over, deducted,
  };
};
const inYear = (sources: LeaveTakenSource[], year = 2026, more = false): TakenInYear => ({
  records: new Map(summariseLeaveTaken(sources, { from: `${year}-01-01`, to: `${year}-12-31`, today: TODAY }).records.map((r) => [r.source.requestId, r])),
  read: new Set(sources.map((s) => s.requestId)), more,
});
/** Over the whole application, as the panel asks. */
const own = (sources: LeaveTakenSource[]) => summariseLeaveTaken(sources, { from: '2000-01-01', to: '2099-12-31', today: TODAY }).records;

describe('the year', () => {
  it('offers the current year always, every year back to the first leave, and a later year only with leave in it', () => {
    expect(offeredHistoryYears([], 2026)).toEqual([2026]);
    expect(offeredHistoryYears([2023, 2026], 2026)).toEqual([2026, 2025, 2024, 2023]);
    expect(offeredHistoryYears([2027], 2026)).toEqual([2027, 2026]);
    expect(offeredHistoryYears([2024, 2029], 2026)).toEqual([2029, 2026, 2025, 2024]);
    // A mistyped date (1026 for 2026) does not fill the list with a thousand years.
    expect(offeredHistoryYears([1026, 2026], 2026)).toEqual([2026, 1026]);
  });

  it('is the one the address asks for when it is offered, else the current one', () => {
    const offered = [2027, 2026, 2025];
    const year = (sp: Parameters<typeof selectedHistoryYear>[0]) => selectedHistoryYear(sp, offered, TODAY);
    expect([year({}), year({ year: '2025' }), year({ year: '2027' })]).toEqual([2026, 2025, 2027]);
    for (const wrong of ['2024', '2028', '', '25', '2025.5', '2025 ', 'next', '-2025', ['2025', '2027']]) expect(year({ year: wrong }), JSON.stringify(wrong)).toBe(2026);
  });

  it('of a link from before is the year its period starts in', () => {
    const year = (sp: Parameters<typeof selectedHistoryYear>[0]) => selectedHistoryYear(sp, [2026, 2025, 2024], TODAY);
    expect([year({ period: 'lastYear' }), year({ period: 'thisYear' }), year({ period: 'lastMonth' })]).toEqual([2025, 2026, 2026]);
    expect(year({ period: 'custom', from: '2024-11-01', to: '2025-02-28' })).toBe(2024);
    // A period that was never valid, and a year chosen since.
    expect([year({ period: 'custom', from: '2025-11-01' }), year({ period: 'whenever' }), year({ year: '2026', period: 'lastYear' })]).toEqual([2026, 2026, 2026]);
  });

  it('turns with the calendar of Malaysia, not of Greenwich', () => {
    const at = (instant: string) => selectedHistoryYear({}, [2027, 2026], todayInKualaLumpur(new Date(instant)));
    expect([at('2026-12-31T15:59:59Z'), at('2026-12-31T16:00:00Z')]).toEqual([2026, 2027]);
  });
});

describe('the line under Duration', () => {
  const AUG = ['2026-08-10', '2026-08-11', '2026-08-12'];
  it('says how much was taken, half days and unpaid days included', () => {
    const p = part(), half = part({ days: 0.5, startDate: AUG[0], endDate: AUG[0], durationType: 'half_day_am' }), unpaid = part({ unpaidDays: 1 });
    expect(takenNote([p], inYear([source(p, AUG)]), 2026)).toEqual({ kind: 'taken', amounts: [{ unit: 'day', amount: 3 }], year: null });
    expect(takenNote([half], inYear([source(half, [AUG[0]])]), 2026)).toEqual({ kind: 'taken', amounts: [{ unit: 'day', amount: 0.5 }], year: null });
    expect(takenNote([unpaid], inYear([source(unpaid, AUG, { deducted: 2 })]), 2026)).toEqual({ kind: 'taken', amounts: [{ unit: 'day', amount: 3 }], year: null });
  });

  it('never counts leave that is pending, rejected, withdrawn or cancelled', () => {
    for (const status of ['pending', 'rejected', 'cancelled']) expect(takenNote([part({ status })], inYear([]), 2026), status).toEqual({ kind: 'notCounted' });
  });

  it('counts what is left of a partly cancelled application, and every part of an Emergency Leave application', () => {
    const kept = part({ days: 2, endDate: AUG[1] }), gone = part({ requestId: 'r2', days: 1, startDate: AUG[2], status: 'cancelled' });
    expect(takenNote([kept, gone], inYear([source(kept, AUG.slice(0, 2))]), 2026)).toMatchObject({ kind: 'taken', amounts: [{ unit: 'day', amount: 2 }] });
    const unpaid = part({ requestId: 'r3', leaveTypeId: UL, leaveType: 'Unpaid Leave', days: 1, startDate: AUG[2] });
    expect(takenNote([kept, unpaid], inYear([source(kept, AUG.slice(0, 2)), source(unpaid, [AUG[2]], { deducted: 0 })]), 2026)).toMatchObject({ kind: 'taken', amounts: [{ unit: 'day', amount: 3 }] });
  });

  it('counts each year its own days when the leave runs over the end of one, and says which year', () => {
    const p = part({ startDate: '2025-12-30', endDate: '2026-01-02' }), s = source(p, ['2025-12-30', '2025-12-31', '2026-01-02']);
    expect(takenNote([p], inYear([s], 2025), 2025)).toEqual({ kind: 'taken', amounts: [{ unit: 'day', amount: 2 }], year: 2025 });
    expect(takenNote([p], inYear([s], 2026), 2026)).toEqual({ kind: 'taken', amounts: [{ unit: 'day', amount: 1 }], year: 2026 });
  });

  it('says Not yet taken only while none of it has been, and says so when it was not worked out', () => {
    const later = part({ startDate: '2026-08-21', endDate: '2026-08-22', days: 2 }), now = part({ startDate: '2026-08-19', endDate: '2026-08-21' });
    expect(takenNote([later], inYear([source(later, ['2026-08-21', '2026-08-22'])]), 2026)).toEqual({ kind: 'notYetTaken' });
    expect(takenNote([now], inYear([source(now, ['2026-08-19', '2026-08-20', '2026-08-21'])]), 2026)).toMatchObject({ kind: 'taken', amounts: [{ unit: 'day', amount: 2 }] });
    // The year holds more than one read considers: a line it read keeps its figure, one it did not has none, never a zero.
    const read = part(), unread = part({ requestId: 'r9' });
    expect(takenNote([read], inYear([source(read, AUG)], 2026, true), 2026)).toMatchObject({ kind: 'taken' });
    expect(takenNote([unread], inYear([source(read, AUG)], 2026, true), 2026)).toEqual({ kind: 'notWorkedOut' });
  });

  it('never adds hours to days', () => {
    expect(addLeaveQuantities([{ unit: 'hour', amount: 4 }, { unit: 'day', amount: 1 }, { unit: 'day', amount: 0.25 }])).toEqual([{ unit: 'day', amount: 1.25 }, { unit: 'hour', amount: 4 }]);
    const hours = part({ unit: 'hour', days: 4, startDate: AUG[0], endDate: AUG[0], durationType: 'hourly', hours: 4 });
    expect(takenNote([hours], inYear([source(hours, [AUG[0]])]), 2026)).toMatchObject({ kind: 'taken', amounts: [{ unit: 'hour', amount: 4 }] });
  });
});

describe('the days in the panel', () => {
  it('lists the dates taken, still to come and cancelled, and the balance each came off', () => {
    const kept = part({ days: 2, startDate: '2026-08-20', endDate: '2026-08-21' }), gone = part({ requestId: 'r2', days: 1, startDate: '2026-08-24', endDate: '2026-08-24', status: 'cancelled' });
    const sources = [source(kept, ['2026-08-20', '2026-08-21'])];
    expect(applicationDays([kept, gone], own(sources), inYear(sources))).toEqual({
      taken: { amounts: [{ unit: 'day', amount: 1 }], dates: ['2026-08-20'] }, notYetTaken: { amounts: [{ unit: 'day', amount: 1 }], dates: ['2026-08-21'] },
      cancelled: { amounts: [{ unit: 'day', amount: 1 }], periods: [{ from: '2026-08-24', to: '2026-08-24' }] },
      deductedFrom: [{ leaveType: 'Annual Leave', unit: 'day', amount: 2 }], notSplit: false, imported: false,
    });
  });

  it('counts every day of leave over the end of a year, whichever year is open', () => {
    const p = part({ startDate: '2025-12-30', endDate: '2026-01-02' }), sources = [source(p, ['2025-12-30', '2025-12-31', '2026-01-02'])];
    for (const year of [2025, 2026]) expect(applicationDays([p], own(sources), inYear(sources, year)).taken).toEqual({ amounts: [{ unit: 'day', amount: 3 }], dates: ['2025-12-30', '2025-12-31', '2026-01-02'] });
  });

  it('gives no dates where the working days have changed since, and no deduction where there was none', () => {
    const p = part({ days: 5 }), changed = [source(p, ['2026-08-10'], { notSplit: true })];
    expect(applicationDays([p], own(changed), inYear(changed))).toMatchObject({ taken: { amounts: [{ unit: 'day', amount: 5 }], dates: null }, notSplit: true });
    const old = part({ importedHistory: true, charged: false }), imported = [source(old, ['2026-08-10', '2026-08-11', '2026-08-12'], { deducted: 0 })];
    expect(applicationDays([old], own(imported), inYear(imported))).toMatchObject({ deductedFrom: [], imported: true });
  });

  it('counts nothing for leave that was not approved; only leave that had been approved has cancelled dates', () => {
    const none = { taken: 'notCounted', notYetTaken: null, cancelled: null, deductedFrom: [] };
    expect(applicationDays([part({ status: 'pending', charged: false, decidedAt: null })], [], inYear([]))).toMatchObject(none);
    expect(applicationDays([part({ status: 'cancelled', charged: false, decidedAt: null })], [], inYear([]))).toMatchObject(none);
    expect(applicationDays([part({ status: 'cancelled' })], [], inYear([]))).toMatchObject({ ...none, cancelled: { amounts: [{ unit: 'day', amount: 3 }], periods: [{ from: '2026-08-10', to: '2026-08-12' }] } });
  });

  it('is not worked out only when the read was cut before a part of the application: no figure at all, never a part of one', () => {
    const kept = part({ days: 2, startDate: '2026-08-10', endDate: '2026-08-11' }), late = part({ requestId: 'r2', days: 1, startDate: '2026-08-21', endDate: '2026-08-21' });
    const both = [source(kept, ['2026-08-10', '2026-08-11']), source(late, ['2026-08-21'])];
    expect(applicationDays([kept, late], own(both.slice(0, 1)), inYear(both.slice(0, 1), 2026, true))).toMatchObject({ taken: 'notWorkedOut', notYetTaken: null });
    // Cut, but after both of its parts; and not cut at all.
    for (const more of [true, false]) expect(applicationDays([kept, late], own(both), inYear(both, 2026, more)), String(more))
      .toMatchObject({ taken: { amounts: [{ unit: 'day', amount: 2 }] }, notYetTaken: { amounts: [{ unit: 'day', amount: 1 }], dates: ['2026-08-21'] } });
  });
});

describe('dates in words', () => {
  const to = (from: string, until: string) => `${from} to ${until}`;
  it('lists one or two days, and makes a period of three or more', () => {
    expect(datesText(datePeriods(['2026-08-11', '2026-08-10']), to)).toBe('10 Aug, 11 Aug');
    expect(datesText(datePeriods(['2026-08-10', '2026-08-31', '2026-09-01', '2026-09-02', '2026-08-10']), to)).toBe('10 Aug, 31 Aug to 02 Sep');
    expect(datesText(datePeriods(['2026-08-10']), to, true)).toBe('10 Aug 2026');
    expect(datesText(datePeriods(['2026-12-31', '2027-01-01']), to), 'two years').toBe('31 Dec 2026, 01 Jan 2027');
  });
  it('writes an instant on the Malaysian clock', () => {
    expect([spacedDateTime('2026-07-21T01:05:00.000Z'), spacedDateTime('2026-12-31T16:30:00.000Z')]).toEqual(['21 Jul 2026, 09:05', '01 Jan 2027, 00:30']);
  });
});

// ─── The approval history ────────────────────────────────────────────────────────────────────────────────────

const step = (stepIndex: number, over: Partial<LeaveHistoryStep> = {}): LeaveHistoryStep => ({
  stepIndex, approverKind: stepIndex === 0 ? 'direct_manager' : 'hr_admin', status: 'approved', decidedBy: null, decidedAt: `2026-07-2${1 + stepIndex}T01:05:00.000Z`, actingMode: null, onBehalfOf: null, ...over,
});
const event = (type: string, at: string, over: Partial<LeaveHistoryEvent> = {}): LeaveHistoryEvent => ({
  subjectId: 'r1', type: `leave-request.${type}`, at, actor: null, automatic: false, stepIndex: null, approverKind: null, remark: null, actingNote: null, reason: null, dateReasons: [], cancelDate: null,
  cancelledIds: [], splitFromId: null, superseded: false, ...over,
});
const cancellation = (over: Partial<LeaveHistoryCancellation> = {}): LeaveHistoryCancellation => ({
  id: 'c1', requestId: 'r1', dates: ['2026-08-12'], status: 'pending', reason: 'Trip shortened', requestedAt: '2026-08-06T00:50:00.000Z', decidedAt: null, decidedBy: null, ...over,
});
const SENT = '2026-07-20T03:30:00.000Z';
const submitted = event('submitted', SENT, { actor: 'Aina Rahman' });
const details = (parts: LeaveHistoryPart[], events: LeaveHistoryEvent[] = [submitted], cancellations: LeaveHistoryCancellation[] = [], emergency = false): LeaveHistoryDetails => ({
  line: { requestId: parts[0].requestId, emergency, members: parts } as unknown as LeaveHistoryLine, reason: null, remark: null, parts, events, cancellations, documents: [],
});
const history = (...args: Parameters<typeof details>) => approvalHistory(details(...args)).entries;
/** What matters of an entry in one line. */
const say = (e: HistoryEntry) => [e.kind, e.level, e.outcome, e.who, e.remark].map((v) => v ?? '-').join(' | ');

describe('the approval history', () => {
  it('keeps every level apart: who decided it, when, and their own remark', () => {
    const p = part({ status: 'rejected', steps: [step(0, { decidedBy: 'Daniel Wong' }), step(1, { status: 'rejected' })] });
    const entries = history([p], [submitted, event('step.approved', '2026-07-21T01:05:00.100Z', { stepIndex: 0, actor: 'Somebody Else', approverKind: 'direct_manager' }),
      event('rejected', '2026-07-22T01:05:00.100Z', { stepIndex: 1, actor: 'Mei Ling', remark: 'Year-end closing' })]);
    expect(entries.map(say)).toEqual(['submitted | - | - | Aina Rahman | -', 'level | 1 | approved | Daniel Wong | -', 'level | 2 | rejected | Mei Ling | Year-end closing']);
    expect(entries.map((e) => e.at)).toEqual([SENT, '2026-07-21T01:05:00.000Z', '2026-07-22T01:05:00.000Z']);
  });

  it('takes a name from the level first, then from the level’s own event, and never from an event that is only close in time', () => {
    const two = (events: LeaveHistoryEvent[]) => history([part({ steps: [step(0), step(1)] })], [submitted, ...events]).filter((e) => e.kind === 'level').map((e) => e.who);
    const first = event('step.approved', '2026-07-21T01:05:00.000Z', { stepIndex: 0, actor: 'Daniel Wong' });
    // The approval of the whole application says no level: it is the last level's.
    expect(two([first, event('approved', '2026-07-22T01:05:00.000Z', { actor: 'Mei Ling' })])).toEqual(['Daniel Wong', 'Mei Ling']);
    // An event of the second level at the very time of the first says nothing about the first.
    expect(two([event('step.approved', '2026-07-21T01:05:00.000Z', { stepIndex: 1, actor: 'Mei Ling' })])).toEqual([null, 'Mei Ling']);
    expect(two([])).toEqual([null, null]);
    // A rejection of the same level is not its approval.
    expect(two([event('rejected', '2026-07-21T01:05:00.000Z', { stepIndex: 0, actor: 'Mei Ling' })])[0]).toBeNull();
  });

  it('passes on a decision made on behalf of somebody, and one the system made', () => {
    const entries = history([part({ steps: [step(0, { decidedBy: 'Siti Rahman', actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong' }), step(1)] })],
      [submitted, event('approved', '2026-07-22T01:05:00.000Z', { automatic: true })]);
    expect(entries[1]).toMatchObject({ who: 'Siti Rahman', actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong', automatic: false });
    expect(entries[2]).toMatchObject({ who: null, automatic: true });
  });

  it('has the note of a decision taken on behalf: the remark of an approval, a text of its own next to the reason of a rejection', () => {
    const texts = (entries: HistoryEntry[]) => entries.slice(1).map((e) => [e.kind, e.outcome, e.remark, e.actingNote]);
    const behalf = { actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong', decidedBy: 'Siti Rahman' }, at = ['2026-07-21T01:05:00.000Z', '2026-07-22T01:05:00.000Z'] as const;
    const first = event('step.approved', at[0], { stepIndex: 0, actingNote: 'Daniel is travelling' }), last = event('approved', at[1], { actingNote: 'Mei Ling is on leave' });
    expect(texts(history([part({ steps: [step(0, behalf), step(1, behalf)] })], [submitted, first, last]))).toEqual([['level', 'approved', 'Daniel is travelling', null], ['level', 'approved', 'Mei Ling is on leave', null]]);
    // Only the level it was written for has it, also when the levels were decided at the same moment.
    expect(texts(history([part({ steps: [step(0, { decidedAt: at[1] }), step(1, behalf)] })], [submitted, event('step.approved', at[1], { stepIndex: 0 }), last]))).toEqual([['level', 'approved', null, null], ['level', 'approved', 'Mei Ling is on leave', null]]);
    const rejection = { remark: 'Year-end closing', actingNote: 'Daniel asked me by telephone' };
    expect(texts(history([part({ status: 'rejected', steps: [step(0, { ...behalf, status: 'rejected' })] })], [submitted, event('rejected', at[0], { stepIndex: 0, ...rejection })]))).toEqual([['level', 'rejected', 'Year-end closing', 'Daniel asked me by telephone']]);
    // An application without recorded levels, and a level approved before the application was changed.
    const decision = { by: 'Siti Rahman', at: at[1], actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong' };
    expect(texts(history([part({ decision })], [submitted, last]))).toEqual([['decision', 'approved', 'Mei Ling is on leave', null]]);
    expect(texts(history([part({ status: 'rejected', decision })], [submitted, event('rejected', at[1], rejection)]))).toEqual([['decision', 'rejected', 'Year-end closing', 'Daniel asked me by telephone']]);
    expect(texts(history([part({ status: 'pending', decidedAt: null, steps: [step(0, { status: 'pending', decidedAt: null })] })], [submitted, first, event('edited', '2026-07-23T01:00:00.000Z')])))
      .toEqual([['earlierLevel', 'approved', 'Daniel is travelling', null], ['edited', null, null, null], ['level', 'pending', null, null]]);
    // The notice to the approver repeats the note: it is not an entry, and not where the note comes from.
    expect(texts(history([part({ steps: [step(0, behalf)] })], [submitted, event('on-behalf-decided', at[0], { stepIndex: 0, actingNote: 'Daniel is travelling' })]))).toEqual([['level', 'approved', null, null]]);
  });

  it('lists dates rejected one by one with their reasons under the decision, and no reason twice', () => {
    const dates = [{ date: '2026-08-10', status: 'approved', reason: null }, { date: '2026-08-11', status: 'rejected', reason: 'Audit day' }, { date: '2026-08-12', status: 'rejected', reason: null }];
    const some = history([part({ dates, steps: [step(0, { decidedBy: 'Daniel Wong' })] })], [submitted, event('date.decided', '2026-07-21T01:05:00.000Z', { remark: 'Audit day' })]);
    expect(some).toHaveLength(2);
    expect(some[1]).toMatchObject({ kind: 'level', outcome: 'approved', remark: null, rejectedDates: [{ date: '2026-08-11', reason: 'Audit day' }, { date: '2026-08-12', reason: null }] });
    // Every date rejected: the event joins the reasons into one text, which the dates already say.
    const all = history([part({ status: 'rejected', dates: dates.map((d) => ({ ...d, status: 'rejected' })), steps: [step(0, { status: 'rejected' })] })],
      [submitted, event('rejected', '2026-07-21T01:05:00.000Z', { stepIndex: 0, actor: 'Daniel Wong', remark: '10 Aug: Stock count; 11 Aug: Audit day',
        dateReasons: [{ date: '2026-08-10', reason: 'Stock count' }, { date: '2026-08-11', reason: 'Audit day' }] })]);
    expect(all[1]).toMatchObject({ outcome: 'rejected', who: 'Daniel Wong', remark: null,
      rejectedDates: [{ date: '2026-08-10', reason: 'Stock count' }, { date: '2026-08-11', reason: 'Audit day' }, { date: '2026-08-12', reason: null }] });
    // One reason for all of them is the decision's remark.
    const one = history([part({ status: 'rejected', dates: dates.map((d) => ({ ...d, status: 'rejected', reason: 'Audit week' })), steps: [step(0, { status: 'rejected' })] })],
      [submitted, event('rejected', '2026-07-21T01:05:00.000Z', { stepIndex: 0, remark: 'Audit week' })]);
    expect(one[1]).toMatchObject({ remark: 'Audit week', rejectedDates: [] });
  });

  it('shows the levels still waiting last, and says Not reached once the application is finished', () => {
    const steps = [step(0, { decidedBy: 'Daniel Wong' }), step(1, { status: 'pending', decidedAt: null })];
    expect(history([part({ status: 'pending', decidedAt: null, steps })], [submitted, event('escalation-due', '2026-08-01T00:00:00.000Z', { automatic: true })]).map(say))
      .toEqual(['submitted | - | - | Aina Rahman | -', 'level | 1 | approved | Daniel Wong | -', 'reminder | - | - | - | -', 'level | 2 | pending | - | -']);
    const withdrawn = history([part({ status: 'cancelled', charged: false, decidedAt: null, steps })], [submitted, event('self-cancelled', '2026-08-01T00:00:00.000Z', { actor: 'Aina Rahman' })]);
    expect(withdrawn.map(say)).toEqual(['submitted | - | - | Aina Rahman | -', 'level | 1 | approved | Daniel Wong | -', 'level | 2 | notReached | - | -', 'withdrawn | - | - | Aina Rahman | -']);
  });

  it('shows one decision for an application without recorded levels, and invents none', () => {
    const decided = part({ decision: { by: 'Mei Ling', at: '2026-07-22T02:00:00.000Z', actingMode: null, onBehalfOf: null } });
    expect(history([decided]).map(say)).toEqual(['submitted | - | - | Aina Rahman | -', 'decision | - | approved | Mei Ling | -']);
    expect(history([part({ status: 'rejected' })], [submitted, event('rejected', '2026-07-22T02:00:00.000Z', { actor: 'Mei Ling', remark: 'Short of staff' })])[1])
      .toMatchObject({ kind: 'decision', outcome: 'rejected', who: 'Mei Ling', at: '2026-07-22T02:00:00.000Z', remark: 'Short of staff' });
    expect(history([part({ status: 'pending', decidedAt: null, charged: false })]).map(say).at(-1)).toBe('decision | - | pending | - | -');
    // Withdrawn before any decision: there is none to show.
    expect(history([part({ status: 'cancelled', charged: false, decidedAt: null })]).map((e) => e.kind)).toEqual(['submitted']);
  });

  it('has nothing to tell of imported leave but the day it was decided, when that was passed on', () => {
    const old = part({ importedHistory: true, submittedBy: null });
    expect(approvalHistory(details([old], []))).toEqual({ entries: [], imported: true });
    const { entries } = approvalHistory(details([{ ...old, decision: { by: null, at: '2026-07-21T16:30:00.000Z', actingMode: null, onBehalfOf: null } }], []));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'decision', outcome: 'approved', at: '2026-07-22', who: null });
  });

  it('keeps the levels decided before the application was changed, apart from the ones that count', () => {
    const p = part({ status: 'pending', decidedAt: null, steps: [step(0, { status: 'pending', decidedAt: null }), step(1, { status: 'pending', decidedAt: null })] });
    const entries = history([p], [submitted, event('step.approved', '2026-07-21T01:05:00.000Z', { stepIndex: 0, actor: 'Daniel Wong', approverKind: 'direct_manager' }),
      event('edited', '2026-07-23T01:00:00.000Z', { actor: 'Aina Rahman' })]);
    expect(entries.map(say)).toEqual(['submitted | - | - | Aina Rahman | -', 'earlierLevel | 1 | approved | Daniel Wong | -', 'edited | - | - | Aina Rahman | -',
      'level | 1 | pending | - | -', 'level | 2 | pending | - | -']);
    // Approved again after the change: the new event is the level's, the old one stays an earlier level.
    const again = history([part({ steps: [step(0, { decidedAt: '2026-07-24T01:00:00.000Z' })] })], [submitted,
      event('step.approved', '2026-07-21T01:05:00.000Z', { stepIndex: 0, actor: 'Daniel Wong' }), event('edited', '2026-07-23T01:00:00.000Z', { actor: 'Aina Rahman' }),
      event('approved', '2026-07-24T01:00:00.000Z', { actor: 'Mei Ling' })]);
    expect(again.map((e) => [e.kind, e.who])).toEqual([['submitted', 'Aina Rahman'], ['earlierLevel', 'Daniel Wong'], ['edited', 'Aina Rahman'], ['level', 'Mei Ling']]);
  });

  it('tells a cancellation once, with its dates, its reason and what became of the request', () => {
    const kept = part({ days: 2, endDate: '2026-08-11', steps: [step(0, { decidedBy: 'Daniel Wong' })] }), gone = part({ requestId: 'r2', days: 1, startDate: '2026-08-12', status: 'cancelled' });
    const about = (type: string, over: Partial<LeaveHistoryEvent> = {}): LeaveHistoryEvent => ({ ...event('x', '2026-08-06T00:50:00.000Z', over), subjectId: 'c1', type: `leave-cancellation.${type}` });
    const requested = about('requested', { actor: 'Aina Rahman' });
    const split = event('split', '2026-08-07T00:00:00.000Z', { subjectId: 'r2', splitFromId: 'r1' }), removed = event('cancelled', '2026-08-07T00:00:00.000Z', { subjectId: 'r2', cancelDate: '2026-08-12' });
    const approved = history([kept, gone], [submitted, requested, split, removed, about('approved', { at: '2026-08-07T00:00:00.000Z', actor: 'Daniel Wong', cancelledIds: ['r2'] })], [cancellation({ status: 'approved' })]);
    expect(approved.map(say)).toEqual(['submitted | - | - | Aina Rahman | -', 'level | 1 | approved | Daniel Wong | -', 'cancellation | - | - | Aina Rahman | Trip shortened']);
    expect(approved[2]).toMatchObject({ at: '2026-08-06T00:50:00.000Z', dates: ['2026-08-12'], decided: { outcome: 'approved', who: 'Daniel Wong', at: '2026-08-07T00:00:00.000Z', automatic: false } });
    expect(history([kept], [submitted, requested], [cancellation()]).at(-1)!.decided).toBeNull();
    expect(history([kept], [submitted, requested, about('rejected', { actor: 'Daniel Wong' })], [cancellation({ status: 'rejected' })]).at(-1)!.decided).toMatchObject({ outcome: 'rejected', who: 'Daniel Wong' });
    const closed = history([part({ status: 'cancelled' })], [submitted, requested, about('rejected', { superseded: true }), event('admin-cancelled', '2026-08-08T00:00:00.000Z', { actor: 'Mei Ling', reason: 'Entered twice' })], [cancellation({ status: 'rejected' })]);
    expect(closed.map((e) => [e.kind, e.decided?.outcome ?? null, e.remark])).toEqual([['submitted', null, null], ['decision', null, null], ['cancellation', 'closed', 'Trip shortened'], ['cancelledByHr', null, 'Entered twice']]);
  });

  it('has words for every other event, and only Other change for one it does not know', () => {
    const p = part({ steps: [step(0, { decidedBy: 'Daniel Wong' })] });
    expect(history([p], [submitted, event('dates-corrected', '2026-08-13T00:00:00.000Z'), event('something-new', '2026-08-14T00:00:00.000Z')]).map((e) => e.kind)).toEqual(['submitted', 'level', 'datesCorrected', 'other']);
    // A holiday calendar that is not complete is HR's to finish: it is recorded on the application, and nothing happened to it.
    expect(history([p], [submitted, { ...event('x', SENT, { actor: 'Aina Rahman' }), type: 'holiday.completeness.warned' }]).map((e) => e.kind)).toEqual(['submitted', 'level']);
    // What only accompanies another event is not told twice.
    expect(history([p], [submitted, ...['credit-dates.frozen', 'per-date.initialized', 'on-behalf-decided', 'approved'].map((type) => event(type, '2026-07-21T01:05:00.000Z'))]).map((e) => e.kind)).toEqual(['submitted', 'level']);
  });

  it('counts a document sent with the application as part of sending it, and lists one added later', () => {
    const at = (minutes: number) => event('document.attached', new Date(Date.parse(SENT) + minutes * 60_000).toISOString(), { actor: 'Aina Rahman' });
    expect(history([part()], [submitted, at(1), at(4)]).filter((e) => e.kind === 'document')).toEqual([]);
    expect(history([part()], [submitted, at(1), at(600)]).filter((e) => e.kind === 'document')).toHaveLength(1);
  });

  it('says once what happened alike to every leave type of an Emergency Leave application, and names the type of the rest', () => {
    const annual = part({ days: 2, endDate: '2026-08-11', steps: [step(0, { decidedBy: 'Daniel Wong' })] });
    const unpaid = part({ requestId: 'r2', leaveTypeId: UL, leaveType: 'Unpaid Leave', days: 1, startDate: '2026-08-12', steps: [step(0, { decidedBy: 'Daniel Wong' })] });
    const group = event('emergency.submitted', SENT, { subjectId: 'g1', actor: 'Aina Rahman' }), each = [submitted, event('submitted', SENT, { subjectId: 'r2', actor: 'Aina Rahman' })];
    expect(history([annual, unpaid], [group, ...each], [], true).map((e) => [say(e), e.leaveType])).toEqual([['submitted | - | - | Aina Rahman | -', null], ['level | 1 | approved | Daniel Wong | -', null]]);
    const apart = history([annual, { ...unpaid, status: 'rejected', steps: [step(0, { status: 'rejected' })] }], [group, ...each, event('rejected', '2026-07-21T01:05:00.000Z', { subjectId: 'r2', stepIndex: 0, actor: 'Daniel Wong', remark: 'No unpaid leave now' })], [], true);
    expect(apart.map((e) => [e.kind, e.outcome, e.leaveType, e.remark])).toEqual([['submitted', null, null, null], ['level', 'approved', 'Annual Leave', null], ['level', 'rejected', 'Unpaid Leave', 'No unpaid leave now']]);
  });
});

describe('the words', () => {
  it('exist in every language, and nothing of the former tab is left', () => {
    const keys = Object.keys(en.admin.leaveManagement.history).sort();
    expect(keys.length).toBeGreaterThan(80);
    expect(locales).toHaveLength(6);
    for (const locale of locales) {
      const own = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8')).admin.leaveManagement as Record<string, unknown>;
      expect(Object.keys(own.history as object).sort(), locale).toEqual(keys);
      for (const gone of ['taken', 'tabTaken', 'tabDescTaken']) expect(own, `${locale} ${gone}`).not.toHaveProperty(gone);
    }
    expect(en.admin.leaveManagement.history.empty).toBe('No leave records found for the selected year and leave type.');
    expect([en.admin.leaveManagement.pageDescription, en.admin.leaveManagement.tabDescHistory].join(' ')).not.toMatch(/Leave Taken|leave taken,/);
  });
  it('cover every outcome, entry and note the rules can give', () => {
    const words = en.admin.leaveManagement.history as Record<string, string>;
    for (const key of ['noRemark', 'actingNote'].concat(['approved', 'rejected', 'pending', 'notReached'].map((o) => `outcome_${o}`))
      .concat(['submitted', 'edited', 'document', 'cancelledByHr', 'datesCorrected', 'reminder', 'other'].map((k) => `entry_${k}`))
      .concat(['pending', 'rejected', 'closed'].map((k) => `entryCancel_${k}`)).concat(['taken', 'takenInYear', 'notYetTaken', 'notCounted', 'notWorkedOut'].map((k) => `note_${k}`))
      .concat(['pending', 'approved', 'rejected', 'withdrawn', 'cancelled', 'partiallyCancelled'].map((k) => `status_${k}`))) expect(words[key], key).toBeTruthy();
  });
});
