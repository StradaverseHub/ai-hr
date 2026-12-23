/**
 * c507f512 — Replacement Credit Request: the join of the employee's requests with the credits nobody requested, the
 * filters and the address, in lib/leave-credit-history.ts. No database and no clock (the DB half is
 * test/r389-leave-credit-history.test.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_TABS,
  CREDIT_REQUEST_PAGE_SIZES,
  applyCreditRequestFilters,
  creditDatesReversed,
  creditRequestParams,
  creditRequestRows,
  isCreditRequestFiltered,
  parseCreditRequestQuery,
  requestRefOf,
  type CreditHistoryLine,
  type CreditRequestFilters,
  type OwnCreditGrant,
} from '../lib/leave-credit-history';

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
  expiresOn: '2027-01-15', reversedOn: null, reason: null, remarks: null, ...over,
});

describe('one row per date worked', () => {
  it('a credit that came from a request is listed once, as the request; one without a request is listed as Approved', () => {
    const rows = creditRequestRows(
      [line({ lineId: 'l1', workedDate: '2026-10-10', approvalStatus: 'approved', decidedOn: '2026-10-21', credit: credit('a1') })],
      [grant({ accrualId: 'a1', workedDate: '2026-10-10' }), grant({ accrualId: 'a2', workedDate: '2026-10-11', source: 'roster' })],
    );
    expect(rows.map((r) => [r.rowId, r.status, r.source, r.submittedOn])).toEqual([['a2', 'approved', 'roster', null], ['l1', 'approved', null, '2026-10-20']]);
  });

  it('a request that is not approved shows no approved date, credit or expiry, even if a stray value reached it', () => {
    for (const approvalStatus of ['pending', 'rejected', 'cancelled'] as const) {
      const [r] = creditRequestRows([line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus, decidedOn: '2026-10-21', days: 1, credit: credit('a') })], []);
      expect(r, approvalStatus).toMatchObject({ status: approvalStatus, approvedOn: null, approvedDays: null, expiresOn: null });
    }
  });

  it('approved for fewer days than asked: the credit’s days, never the request’s', () => {
    const [r] = creditRequestRows([line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus: 'approved', decidedOn: '2026-10-21', days: 1, credit: credit('a', { daysCredited: 0.5 }) })], []);
    expect(r).toMatchObject({ approvedOn: '2026-10-21', approvedDays: 0.5, expiresOn: '2027-01-15' });
  });

  it('a reversed credit stays Approved and carries the day it was reversed, with or without a request', () => {
    const rows = creditRequestRows(
      [line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus: 'approved', decidedOn: '2026-10-21', credit: credit('a', { status: 'reversed', reversedOn: '2026-11-01' }) })],
      [grant({ accrualId: 'b', workedDate: '2026-10-09', reversedOn: '2026-11-02' })],
    );
    expect(rows.map((r) => [r.status, r.reversedOn])).toEqual([['approved', '2026-11-01'], ['approved', '2026-11-02']]);
  });

  it('no row holds a used, remaining or usage figure', () => {
    const rows = creditRequestRows([line({ lineId: 'l', workedDate: '2026-10-10', approvalStatus: 'approved', decidedOn: '2026-10-21', credit: credit('a') })], [grant({ accrualId: 'b', workedDate: '2026-10-09' })]);
    expect(rows).toHaveLength(2);
    for (const r of rows) for (const key of Object.keys(r)) expect(key).not.toMatch(/used|remain|usage|taken|balance|available|credit$/i);
    expect(JSON.stringify(rows)).not.toMatch(/0\.25|0\.75|lr-1/);
  });

  it('newest date worked first; on one date the later submission first; the order does not depend on the input order', () => {
    const lines = [
      line({ lineId: 'a', workedDate: '2026-10-10', approvalStatus: 'cancelled', submittedOn: '2026-10-11' }),
      line({ lineId: 'b', workedDate: '2026-10-10', approvalStatus: 'pending', submittedOn: '2026-10-12' }),
      line({ lineId: 'c', workedDate: '2026-12-31', approvalStatus: 'pending', submittedOn: '2027-01-02' }),
      line({ lineId: 'd', workedDate: '2027-01-01', approvalStatus: 'pending', submittedOn: '2027-01-02' }),
    ];
    const order = ['d', 'c', 'b', 'a'];
    expect(creditRequestRows(lines, []).map((r) => r.rowId)).toEqual(order);
    expect(creditRequestRows([...lines].reverse(), []).map((r) => r.rowId)).toEqual(order);
  });
});

describe('the filters', () => {
  const DAYS = ['2024-02-29', '2025-12-31', '2026-01-01', '2026-01-31', '2026-02-01'];
  const STATUS = ['approved', 'pending', 'rejected', 'cancelled', 'approved'] as const;
  const all = creditRequestRows(DAYS.map((workedDate, i) => line({ lineId: `l${i}`, workedDate, approvalStatus: STATUS[i], decidedOn: '2026-02-02', credit: STATUS[i] === 'approved' ? credit(`a${i}`) : null })), []);
  const days = (f: Partial<CreditRequestFilters>) => applyCreditRequestFilters(all, { status: 'all', from: null, to: null, ...f }).rows.map((r) => r.workedDate);

  it('opens on every date and every status, so an earlier year is there without choosing it', () => {
    const { filters } = parseCreditRequestQuery({});
    expect(isCreditRequestFiltered(filters)).toBe(false);
    expect(applyCreditRequestFilters(all, filters).rows.map((r) => r.workedDate)).toEqual([...DAYS].reverse());
  });

  it('includes the first and the last day, across a month and a year end', () => {
    expect(days({ from: '2025-12-31', to: '2026-01-31' })).toEqual(['2026-01-31', '2026-01-01', '2025-12-31']);
    expect(days({ from: '2026-01-31', to: '2026-02-01' })).toEqual(['2026-02-01', '2026-01-31']);
    expect(days({ from: '2024-02-29', to: '2024-02-29' })).toEqual(['2024-02-29']);
    expect(days({ from: '2026-02-01' })).toEqual(['2026-02-01']);
    expect(days({ to: '2024-12-31' })).toEqual(['2024-02-29']);
  });

  it('From after To is said, and lists and counts nothing', () => {
    expect(creditDatesReversed({ from: '2026-02-01', to: '2026-01-31' })).toBe(true);
    expect(creditDatesReversed({ from: '2026-02-01', to: '2026-02-01' })).toBe(false);
    expect(creditDatesReversed({ from: null, to: '2026-01-31' })).toBe(false);
    expect(applyCreditRequestFilters(all, { status: 'all', from: '2026-02-01', to: '2026-01-31' })).toEqual({ rows: [], counts: { all: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 } });
  });

  it('counts follow the dates and ignore the status', () => {
    for (const status of APPROVAL_TABS)
      expect(applyCreditRequestFilters(all, { status, from: '2026-01-01', to: null }).counts, status).toEqual({ all: 3, pending: 0, approved: 1, rejected: 1, cancelled: 1 });
    expect(days({ status: 'approved', from: '2026-01-01' })).toEqual(['2026-02-01']);
  });
});

describe('the address', () => {
  it('writes only what differs from the opening view, and reads it back', () => {
    expect(creditRequestParams({ filters: { status: 'all', from: null, to: null }, page: 0, size: 10 }).toString()).toBe('');
    const q = { filters: { status: 'pending' as const, from: '2026-01-01', to: '2026-01-31' }, page: 2, size: 50 as const };
    expect(creditRequestParams(q).toString()).toBe('from=2026-01-01&to=2026-01-31&status=pending&size=50&page=2');
    expect(parseCreditRequestQuery(Object.fromEntries(creditRequestParams(q)))).toEqual(q);
  });

  it('addresses saved before still open: tab, a year, and the two retired filters', () => {
    expect(parseCreditRequestQuery({ tab: 'approved', credit: 'used', day: 'off_day', year: '2025', size: '20' })).toEqual({ filters: { status: 'approved', from: '2025-01-01', to: '2025-12-31' }, page: 0, size: 20 });
    expect(parseCreditRequestQuery({ year: 'all' }).filters).toEqual({ status: 'all', from: null, to: null });
    // Dates that were given win over the year beside them.
    expect(parseCreditRequestQuery({ year: '2025', from: '2024-05-01' }).filters).toMatchObject({ from: '2024-05-01', to: null });
  });

  it('a value it could not have written is no filter', () => {
    expect(parseCreditRequestQuery({ status: 'deleted', from: '2026-02-30', to: '2026-1-1', year: '20x5', size: '7', page: '-2' })).toEqual({ filters: { status: 'all', from: null, to: null }, page: 0, size: CREDIT_REQUEST_PAGE_SIZES[0] });
    expect(parseCreditRequestQuery({ status: ['rejected', 'approved'], page: '1.5' })).toMatchObject({ filters: { status: 'rejected' }, page: 0 });
  });

  it('the reference is the first eight characters of the id, upper-cased', () => {
    expect(requestRefOf('7c41e0a9-1111-4222-8333-444455556666')).toBe('7C41E0A9');
  });
});
