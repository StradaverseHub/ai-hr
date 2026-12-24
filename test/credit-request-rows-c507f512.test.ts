/**
 * c507f512 · 2af612d5 — Replacement Credit Request: the join of the employee's requests with the credits nobody
 * requested and the days HR took back, what each request had asked for, the filters and the address, in
 * lib/leave-credit-history.ts. No database and no clock (the DB half is test/r389-leave-credit-history.test.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_TABS,
  CREDIT_REQUEST_PAGE_SIZES,
  applyCreditRequestFilters,
  creditDatesReversed,
  creditRequestParams,
  creditRequestRows,
  creditRequestYears,
  isCreditRequestFiltered,
  parseCreditRequestQuery,
  requestRefOf,
  type CreditHistoryLine,
  type CreditRequestFilters,
  type OwnCreditAdjustment,
  type OwnCreditGrant,
  type OwnCreditScreenFacts,
  type OwnCreditSubmission,
} from '../lib/leave-credit-history';
import { formatDays, formatSignedDays } from '../lib/day-format';

const credit = (accrualId: string, over: Partial<NonNullable<CreditHistoryLine['credit']>> = {}): NonNullable<CreditHistoryLine['credit']> => ({
  accrualId, status: 'available', expiresOn: '2027-01-15', daysCredited: 1, used: 0.25, remaining: 0.75, settled: null, reversedOn: null,
  usage: [{ leaveRequestId: 'lr-1', startDate: '2026-11-02', endDate: '2026-11-02', leaveTypeId: 'lt', days: 0.25 }], ...over,
});
const line = (over: Partial<CreditHistoryLine> & Pick<CreditHistoryLine, 'lineId' | 'workedDate' | 'approvalStatus'>): CreditHistoryLine => ({
  requestId: `req-${over.lineId}`, requestRef: 'REF', dayType: 'rest_day', fromTime: null, toTime: null, hours: null, days: 1, submittedOn: '2026-10-20',
  decidedOn: null, decidedTime: null, decidedByName: null, decisionNote: null, reason: null, shiftEnd: null, actualClockOut: null, eligibleMinutes: null, credit: null, ...over,
});
const grant = (over: Partial<OwnCreditGrant> & Pick<OwnCreditGrant, 'accrualId' | 'workedDate'>): OwnCreditGrant => ({
  dayType: 'rest_day', source: 'hr', hours: null, approvedDays: 1, approvedOn: '2026-10-21', approvedTime: '09:00', grantedByName: null,
  expiresOn: '2027-01-15', reversal: null, reason: null, remarks: null, ...over,
});
const adjustment = (over: Partial<OwnCreditAdjustment> & Pick<OwnCreditAdjustment, 'ledgerId' | 'days'>): OwnCreditAdjustment => ({
  effectiveOn: '2025-03-01', createdOn: '2025-03-04', createdTime: '11:20', reason: null, ...over,
});
const facts = (over: Partial<OwnCreditScreenFacts> = {}): OwnCreditScreenFacts => ({ grants: [], adjustments: [], submissions: [], ...over });
const OPEN: CreditRequestFilters = { status: 'all', dayType: null, year: null, from: null, to: null };

describe('one row per transaction', () => {
  it('a credit that came from a request is listed once, as the request; one without a request has a source and no status', () => {
    const rows = creditRequestRows(
      [line({ lineId: 'l1', workedDate: '2026-10-10', approvalStatus: 'approved', decidedOn: '2026-10-21', credit: credit('a1') })],
      facts({ grants: [grant({ accrualId: 'a1', workedDate: '2026-10-10' }), grant({ accrualId: 'a2', workedDate: '2026-10-11', source: 'roster' }), grant({ accrualId: 'a3', workedDate: '2026-10-12', source: 'attendance' }), grant({ accrualId: 'a4', workedDate: '2026-10-13', source: 'hr' })] }),
    );
    expect(rows.map((r) => [r.rowId, r.kind, r.source, r.status, r.creditedDays])).toEqual([
      ['a4', 'credit', 'hr', null, 1], ['a3', 'credit', 'attendance', null, 1], ['a2', 'credit', 'roster', null, 1], ['l1', 'request', 'request', 'approved', 1],
    ]);
    expect(rows.filter((r) => r.kind !== 'request').every((r) => r.requestedDays === null && r.requestId === null)).toBe(true);
  });

  it('a request that is not approved has credited nothing, even if a stray value reached it', () => {
    for (const approvalStatus of ['pending', 'rejected', 'cancelled'] as const) {
      const [r] = creditRequestRows([line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus, decidedOn: '2026-10-21', days: 1, credit: credit('a', { reversedOn: '2026-11-01' }) })], facts());
      expect(r, approvalStatus).toMatchObject({ status: approvalStatus, requestedDays: 1, creditedDays: null, expiresOn: null, reversedOn: null });
    }
  });

  it('credited is the credit’s own days, whatever the figure: never the request’s, never rounded or capped', () => {
    for (const daysCredited of [0.37, 0.5, 1.25, 2]) {
      const [asked, byHr] = creditRequestRows(
        [line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus: 'approved', submittedOn: '2026-10-22', days: 1, credit: credit('a', { daysCredited }) })],
        facts({ grants: [grant({ accrualId: 'b', workedDate: '2026-10-09', approvedDays: daysCredited })] }),
      );
      expect(asked).toMatchObject({ requestedDays: 1, creditedDays: daysCredited, expiresOn: '2027-01-15' });
      expect(byHr.creditedDays).toBe(daysCredited);
    }
  });

  it('a credit HR took back is two rows, and its request stays Approved', () => {
    const reversal = { on: '2026-11-01', time: '09:32', reason: 'Wrong date', byName: 'Hana Grants' };
    const rows = creditRequestRows(
      [line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus: 'approved', decidedOn: '2026-10-21', credit: credit('a', { status: 'reversed', reversedOn: '2026-11-01' }) })],
      facts({ grants: [grant({ accrualId: 'a', workedDate: '2026-10-10', approvedDays: 1, reversal }), grant({ accrualId: 'b', workedDate: '2026-10-09', approvedDays: 0.37, approvedOn: '2026-11-02', dayType: 'off_day', reversal: { ...reversal, on: '2026-11-02', byName: null } })] }),
    );
    expect(rows.map((r) => [r.rowId, r.kind, r.date, r.creditedDays, r.status, r.reversedOn])).toEqual([
      ['b:reversal', 'deduction', '2026-11-02', -0.37, null, null],
      ['b', 'credit', '2026-11-02', 0.37, null, '2026-11-02'],
      ['a:reversal', 'deduction', '2026-11-01', -1, null, null],
      ['l', 'request', '2026-10-20', 1, 'approved', '2026-11-01'],
    ]);
    expect(rows[0]).toMatchObject({ source: 'hr', workedDate: '2026-10-09', dayType: 'off_day', reverses: { days: 0.37, on: '2026-11-02' }, actedByName: null });
    expect(rows[2]).toMatchObject({ workedDate: '2026-10-10', reason: 'Wrong date', actedOn: '2026-11-01', actedTime: '09:32', actedByName: 'Hana Grants', reverses: { days: 1, on: '2026-10-21' }, expiresOn: null });
    // The two add up to nothing: the credit's row keeps its amount.
    expect(rows[0].creditedDays! + rows[1].creditedDays!).toBe(0);
    expect(applyCreditRequestFilters(rows, { ...OPEN, status: 'approved' }).rows.map((r) => r.rowId)).toEqual(['l']);
  });

  it('an older adjustment has its sign, its two dates and no date worked', () => {
    const rows = creditRequestRows([], facts({ adjustments: [adjustment({ ledgerId: 'plus', days: 2 }), adjustment({ ledgerId: 'minus', days: -1.25, reason: 'Counted twice' })] }));
    expect(rows.map((r) => [r.rowId, r.kind, r.source, r.creditedDays, r.workedDate, r.dayType, r.status])).toEqual([
      ['minus', 'deduction', 'hr', -1.25, null, null, null], ['plus', 'credit', 'hr', 2, null, null, null],
    ]);
    expect(rows[0]).toMatchObject({ date: '2025-03-01', actedOn: '2025-03-04', actedTime: '11:20', reason: 'Counted twice', actedByName: null, reverses: null });
  });

  it('no row holds a used, remaining or usage figure', () => {
    const rows = creditRequestRows([line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus: 'approved', decidedOn: '2026-10-21', credit: credit('a') })], facts({ grants: [grant({ accrualId: 'b', workedDate: '2026-10-09' })] }));
    expect(rows).toHaveLength(2);
    for (const r of rows) for (const key of Object.keys(r)) expect(key).not.toMatch(/used|remain|usage|taken|balance|available|amount|credit$/i);
    expect(JSON.stringify(rows)).not.toMatch(/0\.25|0\.75|lr-1/);
  });

  it('newest first by the day of the request or adjustment; the order does not depend on the input order', () => {
    const lines = [
      line({ lineId: 'a', workedDate: '2026-10-09', approvalStatus: 'cancelled', submittedOn: '2026-10-12' }),
      line({ lineId: 'b', workedDate: '2026-10-10', approvalStatus: 'pending', submittedOn: '2026-10-12' }),
      line({ lineId: 'c', workedDate: '2026-12-31', approvalStatus: 'pending', submittedOn: '2026-10-11' }),
      line({ lineId: 'd', workedDate: '2026-01-01', approvalStatus: 'pending', submittedOn: '2027-01-02' }),
    ];
    const more = facts({ adjustments: [adjustment({ ledgerId: 'e', days: 1, effectiveOn: '2026-10-12' }), adjustment({ ledgerId: 'f', days: -1, effectiveOn: '2026-10-12' })] });
    const order = ['d', 'f', 'b', 'a', 'e', 'c'];
    expect(creditRequestRows(lines, more).map((r) => r.rowId)).toEqual(order);
    expect(creditRequestRows([...lines].reverse(), { ...more, adjustments: [...more.adjustments].reverse() }).map((r) => r.rowId)).toEqual(order);
  });
});

describe('Requested is what was asked, never what approval made of it', () => {
  const R = { requestId: 'r', submittedOn: '2026-10-20' };
  const sent = (over: Partial<OwnCreditSubmission> = {}): OwnCreditSubmission => ({ requestId: 'r', totalDays: 1, extended: [], windows: [], ...over });
  const asked = (lines: CreditHistoryLine[], submissions: OwnCreditSubmission[]) => Object.fromEntries(creditRequestRows(lines, facts({ submissions })).map((r) => [r.workedDate, r.requestedDays]));
  // Approval found fewer hours: the line now says 0.37, and so does its credit.
  const cut = (lineId: string, workedDate: string, over: Partial<CreditHistoryLine> = {}) =>
    line({ ...R, lineId, workedDate, approvalStatus: 'approved', days: 0.37, eligibleMinutes: 178, credit: credit(`c-${lineId}`, { daysCredited: 0.37 }), ...over });

  it('an extended-hours date takes the days its submission named', () => {
    expect(asked([cut('a', '2026-10-10')], [sent({ extended: [{ workedDate: '2026-10-10', days: 0.5 }], totalDays: 0.5 })])).toEqual({ '2026-10-10': 0.5 });
  });

  it('the one other date takes the request’s total less the extended dates', () => {
    const lines = [cut('a', '2026-10-10'), cut('b', '2026-10-11')];
    expect(asked(lines, [sent({ totalDays: 1.75, extended: [{ workedDate: '2026-10-10', days: 0.5 }] })])).toEqual({ '2026-10-10': 0.5, '2026-10-11': 1.25 });
    expect(asked([cut('a', '2026-10-10')], [sent({ totalDays: 1 })])).toEqual({ '2026-10-10': 1 });
  });

  it('several other dates: the stored days only when neither the times nor the total moved, otherwise a dash', () => {
    const two = (over: Partial<CreditHistoryLine> = {}) => [
      cut('a', '2026-10-10', { days: 1, fromTime: '09:00:00', toTime: '17:00:00' }), cut('b', '2026-10-11', { days: 0.5, fromTime: '09:00:00', toTime: '13:00:00', ...over }),
    ];
    const windows = [{ workedDate: '2026-10-10', from: '09:00', to: '17:00' }, { workedDate: '2026-10-11', from: '09:00', to: '13:00' }];
    expect(asked(two(), [sent({ totalDays: 1.5, windows })])).toEqual({ '2026-10-10': 1, '2026-10-11': 0.5 });
    expect(asked(two({ toTime: '12:00:00' }), [sent({ totalDays: 1.5, windows })]), 'a time moved').toEqual({ '2026-10-10': null, '2026-10-11': null });
    expect(asked(two(), [sent({ totalDays: 2, windows })]), 'the total moved').toEqual({ '2026-10-10': null, '2026-10-11': null });
    expect(asked(two(), [sent({ totalDays: 1.5 })]), 'no times recorded').toEqual({ '2026-10-10': null, '2026-10-11': null });
  });

  it('nothing recorded is a dash, and so is a figure the record does not have; the approved figure never stands in', () => {
    expect(asked([cut('a', '2026-10-10')], [])).toEqual({ '2026-10-10': null });
    expect(asked([cut('a', '2026-10-10')], [sent({ totalDays: null })])).toEqual({ '2026-10-10': null });
    expect(asked([cut('a', '2026-10-10')], [sent({ extended: [{ workedDate: '2026-10-10', days: null }] })])).toEqual({ '2026-10-10': null });
    expect(asked([cut('a', '2026-10-10')], [{ ...sent(), requestId: 'another' }])).toEqual({ '2026-10-10': null });
  });

  it('a line approval never rewrites keeps its own days', () => {
    // Declared days, before attendance gave the times: no counted minutes.
    expect(asked([line({ ...R, lineId: 'a', workedDate: '2026-10-10', approvalStatus: 'approved', days: 2, credit: credit('c', { daysCredited: 1.25 }) })], [])).toEqual({ '2026-10-10': 2 });
    for (const approvalStatus of ['pending', 'rejected', 'cancelled'] as const)
      expect(asked([cut('a', '2026-10-10', { approvalStatus, credit: null })], []), approvalStatus).toEqual({ '2026-10-10': 0.37 });
  });
});

describe('the filters', () => {
  const DAYS = ['2024-02-29', '2025-12-31', '2026-01-01', '2026-01-31', '2026-02-01'];
  const STATUS = ['approved', 'pending', 'rejected', 'cancelled', 'approved'] as const;
  const TYPE = ['rest_day', 'workday', 'rest_day', 'holiday', 'off_day'] as const;
  const all = creditRequestRows(
    DAYS.map((workedDate, i) => line({ lineId: `l${i}`, workedDate, submittedOn: workedDate, dayType: TYPE[i], approvalStatus: STATUS[i], credit: STATUS[i] === 'approved' ? credit(`a${i}`) : null })),
    facts({ grants: [grant({ accrualId: 'hr', workedDate: '2026-01-15', approvedOn: '2026-01-16', reversal: { on: '2026-01-20', time: '08:00', reason: null, byName: null } })], adjustments: [adjustment({ ledgerId: 'old', days: -1 })] }),
  );
  const run = (f: Partial<CreditRequestFilters>) => applyCreditRequestFilters(all, { ...OPEN, ...f });
  const ids = (f: Partial<CreditRequestFilters>) => run(f).rows.map((r) => r.rowId);

  it('opens on everything, so an earlier year is there without choosing it', () => {
    const { filters } = parseCreditRequestQuery({});
    expect(filters).toEqual(OPEN);
    expect(isCreditRequestFiltered(filters)).toBe(false);
    expect(ids(filters)).toEqual(['l4', 'l3', 'hr:reversal', 'hr', 'l2', 'l1', 'old', 'l0']);
  });

  it('All is the requests and the adjustments; the four statuses count and list requests only', () => {
    expect(run({}).counts).toEqual({ all: 8, pending: 1, approved: 2, rejected: 1, cancelled: 1 });
    expect(ids({ status: 'approved' })).toEqual(['l4', 'l0']);
    for (const status of APPROVAL_TABS) {
      expect(run({ status }).counts, status).toEqual(run({}).counts);
      expect(run({ status }).rows, status).toHaveLength(run({}).counts[status]);
      expect(isCreditRequestFiltered({ ...OPEN, status }), status).toBe(status !== 'all');
    }
  });

  it('includes the first and the last day worked, across a month and a year end', () => {
    expect(ids({ from: '2025-12-31', to: '2026-01-31' })).toEqual(['l3', 'hr:reversal', 'hr', 'l2', 'l1']);
    expect(ids({ from: '2026-01-31', to: '2026-02-01' })).toEqual(['l4', 'l3']);
    expect(ids({ from: '2024-02-29', to: '2024-02-29' })).toEqual(['l0']);
    expect(ids({ to: '2024-12-31' })).toEqual(['l0']);
  });

  it('a year is the year worked; with dates both apply; a day type is the day worked', () => {
    expect(ids({ year: '2026' })).toEqual(['l4', 'l3', 'hr:reversal', 'hr', 'l2']);
    expect(ids({ year: '2026', to: '2026-01-15' })).toEqual(['hr:reversal', 'hr', 'l2']);
    expect(ids({ year: '2025', from: '2026-01-01' })).toEqual([]);
    expect(ids({ dayType: 'rest_day' })).toEqual(['hr:reversal', 'hr', 'l2', 'l0']);
    expect(ids({ dayType: 'workday', status: 'approved' })).toEqual([]);
    expect(run({ dayType: 'rest_day', year: '2026' }).counts).toEqual({ all: 3, pending: 0, approved: 0, rejected: 1, cancelled: 0 });
  });

  it('an adjustment with no date worked is listed only while no year, day type or date is chosen', () => {
    expect(ids({})).toContain('old');
    for (const f of [{ year: '2025' }, { dayType: 'rest_day' as const }, { from: '2020-01-01' }, { to: '2030-01-01' }, { status: 'approved' as const }]) expect(ids(f), JSON.stringify(f)).not.toContain('old');
  });

  it('From after To is said, and lists and counts nothing', () => {
    expect(creditDatesReversed({ from: '2026-02-01', to: '2026-01-31' })).toBe(true);
    expect(creditDatesReversed({ from: '2026-02-01', to: '2026-02-01' })).toBe(false);
    expect(creditDatesReversed({ from: null, to: '2026-01-31' })).toBe(false);
    expect(run({ from: '2026-02-01', to: '2026-01-31' })).toEqual({ rows: [], counts: { all: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 } });
  });

  it('the years to choose from are the ones worked, this year and the one in the address', () => {
    expect(creditRequestYears(all, '2027-01-03', null)).toEqual(['2027', '2026', '2025', '2024']);
    expect(creditRequestYears([], '2026-12-31', null)).toEqual(['2026']);
    expect(creditRequestYears([], '2026-12-31', '2019')).toEqual(['2026', '2019']);
  });
});

describe('the address', () => {
  it('writes only what differs from the opening view, and reads it back', () => {
    expect(creditRequestParams({ filters: OPEN, page: 0, size: 10 }).toString()).toBe('');
    const q = { filters: { status: 'pending' as const, dayType: 'off_day' as const, year: '2026', from: '2026-01-01', to: '2026-01-31' }, page: 2, size: 50 as const };
    expect(creditRequestParams(q).toString()).toBe('day=off_day&year=2026&from=2026-01-01&to=2026-01-31&status=pending&size=50&page=2');
    expect(parseCreditRequestQuery(Object.fromEntries(creditRequestParams(q)))).toEqual(q);
    // A tab keeps the filters and the page size, and starts at the first page.
    expect(creditRequestParams(q, { status: 'all', page: 0 }).toString()).toBe('day=off_day&year=2026&from=2026-01-01&to=2026-01-31&size=50');
  });

  it('addresses saved before still open: tab, a year and a day type; the Credit Status filter is ignored', () => {
    expect(parseCreditRequestQuery({ tab: 'approved', credit: 'used', day: 'off_day', year: '2025', size: '20' })).toEqual({ filters: { status: 'approved', dayType: 'off_day', year: '2025', from: null, to: null }, page: 0, size: 20 });
    expect(parseCreditRequestQuery({ year: 'all', day: 'all' }).filters).toEqual(OPEN);
    // A year names the same rows its first and last day do.
    const rows = creditRequestRows(['2024-12-31', '2025-01-01', '2025-12-31', '2026-01-01'].map((workedDate) => line({ lineId: workedDate, workedDate, approvalStatus: 'pending' })), facts());
    const listed = (f: Partial<CreditRequestFilters>) => applyCreditRequestFilters(rows, { ...OPEN, ...f }).rows.map((r) => r.workedDate);
    expect(listed({ year: '2025' })).toEqual(['2025-12-31', '2025-01-01']);
    expect(listed({ year: '2025' })).toEqual(listed({ from: '2025-01-01', to: '2025-12-31' }));
  });

  it('a value it could not have written is no filter', () => {
    expect(parseCreditRequestQuery({ status: 'deleted', day: 'birthday', from: '2026-02-30', to: '2026-1-1', year: '20x5', size: '7', page: '-2' })).toEqual({ filters: OPEN, page: 0, size: CREDIT_REQUEST_PAGE_SIZES[0] });
    expect(parseCreditRequestQuery({ status: ['rejected', 'approved'], page: '1.5' })).toMatchObject({ filters: { status: 'rejected' }, page: 0 });
  });

  it('the reference is the first eight characters of the id, upper-cased', () => {
    expect(requestRefOf('7c41e0a9-1111-4222-8333-444455556666')).toBe('7C41E0A9');
  });
});

describe('a signed figure', () => {
  it('has two decimals, a plus or the true minus sign, and nothing for no figure', () => {
    expect([0.37, 1.25, 2, -1, '-0.50', 0].map((n) => formatSignedDays(n))).toEqual(['+0.37', '+1.25', '+2.00', '−1.00', '−0.50', '0.00']);
    expect(formatSignedDays(null)).toBe('—');
    // A file gets the plain number, which a spreadsheet can add up.
    expect(formatDays(-1)).toBe('-1.00');
  });
});
