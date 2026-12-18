/** Board a8ccc5ab — Leave Management › Leave Taken's counting rules and the Leave History status, pure
 * (core/leave-management.ts `summariseLeaveTaken`, `reconcileLeaveTaken`, `deriveLeaveHistoryStatus`).
 * The applications are hand-built; every expected figure is worked out by hand in the comment beside it. */
import { describe, expect, it } from 'vitest';
import { deriveLeaveHistoryStatus, reconcileLeaveTaken, summariseLeaveTaken, type LeaveTakenSource } from '../core/leave-management';

const AL = '00000000-0000-4000-8000-0000000000a1';
const EL = '00000000-0000-4000-8000-0000000000e1';
const UL = '00000000-0000-4000-8000-0000000000c1';
let seq = 0;
function source(p: Partial<LeaveTakenSource> & { dates: { date: string; weight: number }[] }): LeaveTakenSource {
  const id = `${(0xa0000000 + ++seq).toString(16)}-0000-4000-8000-000000000000`;
  const days = p.days ?? Math.round(p.dates.reduce((n, d) => n + d.weight, 0) * 100) / 100;
  const deducted = p.deducted ?? days;
  // By default whatever was deducted came off Annual Leave's balance.
  const balances = p.balances ?? (deducted > 0 ? [{ leaveTypeId: AL, leaveType: 'Annual Leave', deducted }] : []);
  return {
    requestId: id, reference: `#${id.slice(0, 8)}`, leaveTypeId: AL, leaveType: 'Annual Leave', leaveCode: 'AL', unit: 'day',
    startDate: p.dates[0].date, endDate: p.dates[p.dates.length - 1].date, days, unpaidDays: 0, durationType: 'full_day', hours: null,
    fromTime: null, toTime: null, importedHistory: false, parentGroupId: null, appliedOn: '2025-12-01', decidedAt: null, approver: null,
    ledger: [], perDate: false, notSplit: false,
    ...p,
    deducted, balances,
  } as LeaveTakenSource;
}
const d = (date: string, weight = 1) => ({ date, weight });

describe('a8ccc5ab Leave Taken counting rules', () => {
  it('splits an application across the period boundary: 30 Dec – 2 Jan with 1 Jan a holiday is 2.00 + 1.00', () => {
    // The weighed dates as the leave owner gives them: 30, 31 Dec and 2 Jan (1 Jan weighs 0 and is absent).
    const s = source({ dates: [d('2025-12-30'), d('2025-12-31'), d('2026-01-02')] });
    const y2025 = summariseLeaveTaken([s], { from: '2025-01-01', to: '2025-12-31', today: '2026-06-15' });
    const y2026 = summariseLeaveTaken([s], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(y2025.totals.day).toEqual({ taken: 2, deducted: 2, future: 0 });
    expect(y2026.totals.day).toEqual({ taken: 1, deducted: 1, future: 0 });
    expect(y2025.totals.day.taken + y2026.totals.day.taken).toBe(s.days);
    expect(y2025.records[0].takenDays.map((x) => x.date)).toEqual(['2025-12-30', '2025-12-31']);
    expect(y2025.records[0].crossesPeriod).toBe(true);
  });

  it('counts dates up to today as taken and later dates as approved, not yet taken (never added in)', () => {
    const s = source({ dates: [d('2026-06-14'), d('2026-06-15'), d('2026-06-16'), d('2026-06-17')] });
    const out = summariseLeaveTaken([s], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(out.totals.day).toEqual({ taken: 2, deducted: 2, future: 2 });
    expect(out.records[0].futureDays.map((x) => x.date)).toEqual(['2026-06-16', '2026-06-17']);
    // A wholly future application appears only as approved, not yet taken.
    const later = summariseLeaveTaken([source({ dates: [d('2026-07-01')] })], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(later.totals.day).toEqual({ taken: 0, deducted: 0, future: 1 });
  });

  it('places the unpaid part on the last dates, labelled when the application crosses the period', () => {
    // 4 days, 1 unpaid: deducted 3. Laid from the first date: 29, 30, 31 Dec deducted; 2 Jan taken but not deducted.
    const s = source({ dates: [d('2025-12-29'), d('2025-12-30'), d('2025-12-31'), d('2026-01-02')], unpaidDays: 1, deducted: 3 });
    const y2026 = summariseLeaveTaken([s], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(y2026.totals.day).toEqual({ taken: 1, deducted: 0, future: 0 });
    expect(y2026.records[0].unpaidOnLastDates).toBe(true);
    const y2025 = summariseLeaveTaken([s], { from: '2025-01-01', to: '2025-12-31', today: '2026-06-15' });
    expect(y2025.totals.day).toEqual({ taken: 3, deducted: 3, future: 0 });
    // Inside one period there is nothing to place: the label is not shown.
    const whole = summariseLeaveTaken([s], { from: '2025-12-01', to: '2026-01-31', today: '2026-06-15' });
    expect(whole.totals.day).toEqual({ taken: 4, deducted: 3, future: 0 });
    expect(whole.records[0].unpaidOnLastDates).toBe(false);
  });

  it('counts an imported record this system never charged as taken and deducted 0', () => {
    const s = source({ dates: [d('2026-02-02'), d('2026-02-03')], importedHistory: true, deducted: 0 });
    const out = summariseLeaveTaken([s], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(out.totals.day).toEqual({ taken: 2, deducted: 0, future: 0 });
    expect(out.balances).toEqual([]);
    // Crossing the period, it is labelled imported (by the screen), never "unpaid on the last dates".
    const crossing = source({ dates: [d('2025-12-31'), d('2026-01-02')], importedHistory: true, deducted: 0 });
    const part = summariseLeaveTaken([crossing], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(part.records[0]).toMatchObject({ crossesPeriod: true, unpaidOnLastDates: false });
  });

  it('keeps half-day and hourly units as recorded', () => {
    const half = source({ dates: [d('2026-03-02', 0.5)], durationType: 'half_day_am' });
    const hourly = source({ dates: [d('2026-03-03', 0.25)], durationType: 'hourly', hours: 2 });
    const out = summariseLeaveTaken([half, hourly], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(out.totals.day).toEqual({ taken: 0.75, deducted: 0.75, future: 0 });
  });

  it('keeps totals per unit: an Hours type is never added to days', () => {
    const daysRecord = source({ dates: [d('2026-03-02'), d('2026-03-03'), d('2026-03-04')] });
    const hoursRecord = source({ leaveTypeId: EL, leaveType: 'Fictional Hourly Leave', leaveCode: 'FHL', unit: 'hour', dates: [d('2026-03-05', 4)], durationType: 'hourly', hours: 4, balances: [] , deducted: 0 });
    const out = summariseLeaveTaken([daysRecord, hoursRecord], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(out.units).toEqual(['day', 'hour']);
    expect(out.totals.day).toEqual({ taken: 3, deducted: 3, future: 0 });
    expect(out.totals.hour).toEqual({ taken: 4, deducted: 0, future: 0 });
    expect(summariseLeaveTaken([daysRecord], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' }).units).toEqual(['day']);
  });

  it('names every balance an application drew on, and the filter matches any of them', () => {
    const two = source({ leaveTypeId: EL, leaveType: 'Emergency Leave', leaveCode: 'EL', dates: [d('2026-04-01'), d('2026-04-02')],
      balances: [{ leaveTypeId: AL, leaveType: 'Annual Leave', deducted: 1 }, { leaveTypeId: UL, leaveType: 'Fictional Pool', deducted: 1 }] });
    const p = { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' };
    const out = summariseLeaveTaken([two], p);
    expect(out.byType[0].deductedFrom).toEqual(['Annual Leave', 'Fictional Pool']);
    expect(out.balances.map((b) => b.leaveTypeId).sort()).toEqual([AL, UL].sort());
    expect(summariseLeaveTaken([two], { ...p, balanceTypeIds: [UL] }).records).toHaveLength(1);
    expect(summariseLeaveTaken([two], { ...p, balanceTypeIds: [AL] }).records).toHaveLength(1);
    expect(summariseLeaveTaken([two], { ...p, balanceTypeIds: [EL] }).records).toHaveLength(0);
  });

  it('counts a shared balance once, under the type applied for, naming the balance it came off', () => {
    // Emergency Leave drawing on Annual Leave's balance: 1 day. Annual Leave itself: 2 days.
    const el = source({ leaveTypeId: EL, leaveType: 'Emergency Leave', leaveCode: 'EL', dates: [d('2026-04-01')] });
    const al = source({ dates: [d('2026-04-06'), d('2026-04-07')] });
    const out = summariseLeaveTaken([el, al], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' });
    expect(out.totals.day).toEqual({ taken: 3, deducted: 3, future: 0 });
    const byType = new Map(out.byType.map((r) => [r.leaveTypeId, r]));
    expect(byType.get(EL)).toMatchObject({ taken: 1, deducted: 1, deductedFrom: ['Annual Leave'] });
    expect(byType.get(AL)).toMatchObject({ taken: 2, deducted: 2, deductedFrom: [] });
    // Filtering by the balance keeps both records (both came off Annual Leave), and the totals follow the filter.
    expect(summariseLeaveTaken([el, al], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15', balanceTypeIds: [AL] }).totals.day.taken).toBe(3);
    expect(summariseLeaveTaken([el, al], { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15', typeIds: [EL] }).totals.day).toEqual({ taken: 1, deducted: 1, future: 0 });
  });

  it('shows an Emergency Leave application\'s Annual and Unpaid children as their own records', () => {
    const group = '00000000-0000-4000-8000-00000000fe01';
    const annualChild = source({ dates: [d('2026-05-04'), d('2026-05-05')], parentGroupId: group });
    const unpaidChild = source({ leaveTypeId: UL, leaveType: 'Unpaid Leave', leaveCode: 'UL', dates: [d('2026-05-06')], parentGroupId: group, deducted: 0 });
    const out = summariseLeaveTaken([annualChild, unpaidChild], { from: '2026-05-01', to: '2026-05-31', today: '2026-06-15' });
    expect(out.totals.day).toEqual({ taken: 3, deducted: 2, future: 0 });
    expect(out.byType.map((r) => [r.leaveCode, r.taken, r.deducted])).toEqual([['AL', 2, 2], ['UL', 1, 0]]);
  });

  it('finds an application by its reference, with or without #', () => {
    const a = source({ dates: [d('2026-02-02')] });
    const b = source({ dates: [d('2026-02-03')] });
    const p = { from: '2026-01-01', to: '2026-12-31', today: '2026-06-15' };
    expect(summariseLeaveTaken([a, b], { ...p, q: a.reference }).records.map((r) => r.source.requestId)).toEqual([a.requestId]);
    expect(summariseLeaveTaken([a, b], { ...p, q: b.requestId.slice(0, 8) }).records.map((r) => r.source.requestId)).toEqual([b.requestId]);
  });

  it('has nothing to show for a period with no dates (the empty state)', () => {
    const out = summariseLeaveTaken([source({ dates: [d('2026-02-02')] })], { from: '2026-03-01', to: '2026-03-31', today: '2026-06-15' });
    expect(out.records).toEqual([]);
    expect(out.totals.day).toEqual({ taken: 0, deducted: 0, future: 0 });
  });
});

describe('a8ccc5ab reconciliation with Leave Entitlement', () => {
  it('explains the difference for a calendar year with a future leave and a cross-year application', () => {
    const today = '2026-12-20';
    // Started 2025-12-31, ends 2026-01-02: 1 day in 2025, 1 day (2 Jan) in 2026. Leave Entitlement counts it in 2025.
    const cross = source({ dates: [d('2025-12-31'), d('2026-01-02')] });
    // 10–11 Feb: taken, and counted on Leave Entitlement.
    const feb = source({ dates: [d('2026-02-10'), d('2026-02-11')] });
    // 18–22 Dec 2026 (started before today, continues after): 18, 19 taken; 21, 22 not yet taken. Counted whole.
    const now = source({ dates: [d('2026-12-18'), d('2026-12-19'), d('2026-12-21'), d('2026-12-22')] });
    // Starting 31 Dec 2026 and running into 2027: Leave Entitlement as of today does not count it.
    const later = source({ dates: [d('2026-12-31'), d('2027-01-04')] });
    // Leave Entitlement (as of today): feb 2 + now 4 = 6. This tab: cross 1 + feb 2 + now 2 = 5.
    const rows = reconcileLeaveTaken([cross, feb, now, later], 2026, today, [
      { leaveTypeId: AL, leaveType: 'Annual Leave', taken: 6, cycleStart: '2026-01-01', asOf: today },
    ]);
    expect(rows).toEqual([{ leaveTypeId: AL, leaveType: 'Annual Leave', entitlement: 6, taken: 5, notYetTaken: 2, startedEarlier: 1, continuesLater: 0, notDeducted: 0, other: 0 }]);
    // A past year read at its end: the application running into the next year is counted whole there.
    const past = reconcileLeaveTaken([cross], 2025, today, [{ leaveTypeId: AL, leaveType: 'Annual Leave', taken: 2, cycleStart: '2025-01-01', asOf: '2025-12-31' }]);
    expect(past).toEqual([{ leaveTypeId: AL, leaveType: 'Annual Leave', entitlement: 2, taken: 1, notYetTaken: 0, startedEarlier: 0, continuesLater: 1, notDeducted: 0, other: 0 }]);
  });

  it('says nothing when the two agree, names anything unexplained, and leaves an anniversary year alone', () => {
    const s = source({ dates: [d('2026-02-10')] });
    expect(reconcileLeaveTaken([s], 2026, '2026-06-15', [{ leaveTypeId: AL, leaveType: 'Annual Leave', taken: 1, cycleStart: '2026-01-01', asOf: '2026-06-15' }])).toEqual([]);
    expect(reconcileLeaveTaken([s], 2026, '2026-06-15', [{ leaveTypeId: AL, leaveType: 'Annual Leave', taken: 1.5, cycleStart: '2026-01-01', asOf: '2026-06-15' }]))
      .toMatchObject([{ other: 0.5 }]);
    expect(reconcileLeaveTaken([s], 2026, '2026-06-15', [{ leaveTypeId: AL, leaveType: 'Annual Leave', taken: 7, cycleStart: '2026-04-10', asOf: '2026-06-15' }])).toEqual([]);
    // Imported history never deducted: counted here, not on Leave Entitlement.
    const imported = source({ dates: [d('2026-03-02')], importedHistory: true, deducted: 0 });
    expect(reconcileLeaveTaken([s, imported], 2026, '2026-06-15', [{ leaveTypeId: AL, leaveType: 'Annual Leave', taken: 1, cycleStart: '2026-01-01', asOf: '2026-06-15' }]))
      .toMatchObject([{ entitlement: 1, taken: 2, notDeducted: 1, other: 0 }]);
    // Part-unpaid: 3 days, 1 unpaid, 2 deducted. Imported and partly charged here: 2 days, 0.5 deducted.
    const partUnpaid = source({ dates: [d('2026-04-06'), d('2026-04-07'), d('2026-04-08')], unpaidDays: 1, deducted: 2 });
    const partImported = source({ dates: [d('2026-05-04'), d('2026-05-05')], importedHistory: true, deducted: 0.5 });
    // Leave Entitlement counts the deductions: 1 + 2 + 0.5 = 3.5. This tab: 1 + 3 + 2 = 6. Not deducted: 1 + 1.5 = 2.5.
    expect(reconcileLeaveTaken([s, partUnpaid, partImported], 2026, '2026-06-15', [{ leaveTypeId: AL, leaveType: 'Annual Leave', taken: 3.5, cycleStart: '2026-01-01', asOf: '2026-06-15' }]))
      .toEqual([{ leaveTypeId: AL, leaveType: 'Annual Leave', entitlement: 3.5, taken: 6, notYetTaken: 0, startedEarlier: 0, continuesLater: 0, notDeducted: 2.5, other: 0 }]);
    // Days deducted from another balance (a borrower's own type) are not this balance's deductions.
    const borrowed = source({ dates: [d('2026-02-11')], balances: [{ leaveTypeId: EL, leaveType: 'Emergency Leave', deducted: 1 }] });
    expect(reconcileLeaveTaken([s, borrowed], 2026, '2026-06-15', [{ leaveTypeId: AL, leaveType: 'Annual Leave', taken: 1, cycleStart: '2026-01-01', asOf: '2026-06-15' }]))
      .toMatchObject([{ taken: 2, notDeducted: 1, other: 0 }]);
  });
});

describe('a8ccc5ab Leave History status', () => {
  const m = (status: string, charged = false, decidedAt: string | null = null) => ({ status, charged, decidedAt });
  it('derives Withdrawn and Cancelled from what happened', () => {
    expect(deriveLeaveHistoryStatus([m('cancelled')])).toBe('withdrawn');
    expect(deriveLeaveHistoryStatus([m('cancelled', true, '2026-02-01 03:00:00+00')])).toBe('cancelled');
    // Cancelled after approval of a type that deducts nothing: the decision is still recorded.
    expect(deriveLeaveHistoryStatus([m('cancelled', false, '2026-02-01 03:00:00+00')])).toBe('cancelled');
  });
  it('keeps a split application as one status', () => {
    expect(deriveLeaveHistoryStatus([m('approved', true), m('cancelled', true), m('approved', true)])).toBe('partiallyCancelled');
    expect(deriveLeaveHistoryStatus([m('approved', true), m('approved', false)])).toBe('approved');
    expect(deriveLeaveHistoryStatus([m('pending'), m('pending')])).toBe('pending');
    expect(deriveLeaveHistoryStatus([m('rejected')])).toBe('rejected');
  });
});
