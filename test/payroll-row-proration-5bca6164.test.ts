/**
 * 5bca6164 — a Fixed Transaction's own Start Date and End Date prorate a pay item with Prorates on (pure, no database).
 *
 * `payrollRowProrationRatio` (lib/payroll-proration.ts) is the only new arithmetic: it narrows the paid days to the later
 * of the hire date and the row's start, and the earlier of the employment end and the row's end, then counts them with
 * the existing `payrollProrationRatio` (same divisor, working-day basis and salary window). These tests pin:
 *   A) the reporter's worked example (RM 300, November 2026, 30 calendar days) to the cent, against amounts worked by
 *      hand in the approved plan, never above the amount entered;
 *   B) null — "keep the period factor, byte-identical" — whenever the row's window does not cut the paid days;
 *   C) the same working-day basis and divisor as a joiner/leaver, and the salary cut-off window;
 *   D) an empty overlap is a 0 numerator (the run pays nothing and prints no line).
 */
import { describe, expect, it } from 'vitest';
import { payrollProrationRatio, payrollRowProrationRatio } from '../lib/payroll-proration';
import { roundPayItemAmount } from '../lib/pay-item-rounding';

const NOV = '2026-11';
const JOINED = '2025-01-01';
/** The kernel's own arithmetic for a prorating row: amount × paid days / days, by the item's method (none ⇒ cut to the sen). */
const paid = (amount: number, hiredOn: string, endsOn: string | null, row: { validFrom: string; validTo: string | null }, opts?: Parameters<typeof payrollProrationRatio>[3], period = NOV) => {
  const ratio = payrollRowProrationRatio(period, hiredOn, endsOn, row, opts) ?? payrollProrationRatio(period, hiredOn, endsOn, opts);
  return Number(roundPayItemAmount(amount, 'none', ratio));
};

describe('5bca6164 · the worked example (RM 300, November 2026, calendar basis, Prorates on)', () => {
  // [Resignation Date, Fixed Transaction End Date, hire, FT start, expected amount], worked by hand in the plan.
  const table: [string | null, string | null, string, string, number][] = [
    ['2026-11-01', '2026-11-30', JOINED, JOINED, 10.0], //       1/30: the Resignation Date is earlier
    ['2026-11-10', '2026-11-05', JOINED, JOINED, 50.0], //       5/30: the End Date is earlier
    [null, '2026-11-15', JOINED, JOINED, 150.0], //              15/30: only the End Date
    ['2026-11-20', null, JOINED, JOINED, 200.0], //              20/30: only the Resignation Date
    [null, null, JOINED, JOINED, 300.0], //                      30/30: no additional end-date proration
    [null, null, JOINED, '2026-11-16', 150.0], //                15/30: starts on the 16th
    [null, null, '2026-11-20', '2026-11-16', 110.0], //          11/30: joined after the start, the Join Date wins
  ];
  it.each(table)('resign %s, end %s, joined %s, start %s pays %d', (resign, end, hired, start, expected) => {
    const amount = paid(300, hired, resign, { validFrom: start, validTo: end });
    expect(amount).toBe(expected);
    expect(amount).toBeLessThanOrEqual(300);
  });

  it('rows 1, 4, 5 and 7 keep the period factor itself (no ratio of their own), so they are byte-identical to today', () => {
    expect(payrollRowProrationRatio(NOV, JOINED, '2026-11-01', { validFrom: JOINED, validTo: '2026-11-30' })).toBeNull();
    expect(payrollRowProrationRatio(NOV, JOINED, '2026-11-20', { validFrom: JOINED, validTo: null })).toBeNull();
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: JOINED, validTo: null })).toBeNull();
    expect(payrollRowProrationRatio(NOV, '2026-11-20', null, { validFrom: '2026-11-16', validTo: null })).toBeNull();
  });

  it('rows 2, 3 and 6 carry their own ratio', () => {
    expect(payrollRowProrationRatio(NOV, JOINED, '2026-11-10', { validFrom: JOINED, validTo: '2026-11-05' })).toEqual({ numerator: 5, denominator: 30 });
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: JOINED, validTo: '2026-11-15' })).toEqual({ numerator: 15, denominator: 30 });
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: '2026-11-16', validTo: null })).toEqual({ numerator: 15, denominator: 30 });
  });
});

describe('5bca6164 · when the row does not cut the paid days, the period factor stays the owner', () => {
  it('a window that starts on or before the 1st and ends on or after the month end', () => {
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: '2026-11-01', validTo: '2026-11-30' })).toBeNull();
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: '2026-10-05', validTo: '2027-01-31' })).toBeNull();
  });
  it('a row starting on the hire date (the production mid-month joiners) keeps the joiner factor', () => {
    expect(payrollRowProrationRatio(NOV, '2026-11-12', null, { validFrom: '2026-11-12', validTo: null })).toBeNull();
  });
  it('a row ending on or after the employment end keeps the leaver factor', () => {
    expect(payrollRowProrationRatio(NOV, JOINED, '2026-11-12', { validFrom: JOINED, validTo: '2026-11-12' })).toBeNull();
    expect(payrollRowProrationRatio(NOV, JOINED, '2026-11-12', { validFrom: JOINED, validTo: '2026-11-20' })).toBeNull();
  });
  it('an employee with no paid day in the period at all keeps the period factor (already 0)', () => {
    expect(payrollRowProrationRatio(NOV, '2026-12-05', null, { validFrom: '2026-11-10', validTo: null })).toBeNull();
  });
});

describe('5bca6164 · no paid day inside the row', () => {
  it('a row starting after the employment end is a 0 numerator', () => {
    expect(payrollRowProrationRatio(NOV, JOINED, '2026-11-10', { validFrom: '2026-11-20', validTo: null })).toEqual({ numerator: 0, denominator: 30 });
  });
  it('a row ending before the salary window opens is a 0 numerator', () => {
    const window = { start: '2026-10-26', end: '2026-11-25' };
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: JOINED, validTo: '2026-10-20' }, { window })?.numerator).toBe(0);
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: '2026-11-28', validTo: null }, { window })?.numerator).toBe(0);
  });
});

describe('5bca6164 · the same formula as a joiner or leaver', () => {
  it('working-day basis (Mon–Fri): 1–15 November 2026 holds 10 of the month’s 21 working days', () => {
    const workingDayBasis = { roster: [1, 2, 3, 4, 5], holidays: new Set<string>() };
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: JOINED, validTo: '2026-11-15' }, { workingDayBasis })).toEqual({ numerator: 10, denominator: 21 });
    expect(paid(300, JOINED, null, { validFrom: JOINED, validTo: '2026-11-15' }, { workingDayBasis })).toBe(142.85); // 142.857…, cut
    // A holiday inside the row's days leaves both counts, exactly as for a leaver.
    const withHoliday = { roster: [1, 2, 3, 4, 5], holidays: new Set(['2026-11-09']) };
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: JOINED, validTo: '2026-11-15' }, { workingDayBasis: withHoliday })).toEqual({ numerator: 9, denominator: 20 });
  });

  it('a custom divisor caps the days at the divisor, so the amount never exceeds the amount entered', () => {
    // 26-day divisor: 1–30 November would be 30 days, capped at 26/26; 16–30 is 15/26.
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: '2026-11-16', validTo: null }, { divisorDays: 26 })).toEqual({ numerator: 15, denominator: 26 });
    expect(paid(300, JOINED, null, { validFrom: '2026-11-02', validTo: null }, { divisorDays: 26 })).toBe(300);
  });

  it('salary cut-off window [26 Oct … 25 Nov] (31 days): the row is counted against that window', () => {
    const window = { start: '2026-10-26', end: '2026-11-25' };
    // Ended 28 October: 26–28 October belong to the November window ⇒ 3/31.
    expect(paid(300, JOINED, null, { validFrom: JOINED, validTo: '2026-10-28' }, { window })).toBe(29.03);
    // Ended 15 November ⇒ 26 October – 15 November = 21/31.
    expect(paid(300, JOINED, null, { validFrom: JOINED, validTo: '2026-11-15' }, { window })).toBe(203.22); // 203.225…, cut
    // Ended 28 November, after the window closes ⇒ no cut, the period factor (full).
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: JOINED, validTo: '2026-11-28' }, { window })).toBeNull();
    // Started 1 November ⇒ 1–25 November = 25/31, the same way a 1 November joiner is paid in that window.
    expect(payrollRowProrationRatio(NOV, JOINED, null, { validFrom: '2026-11-01', validTo: null }, { window })).toEqual(payrollProrationRatio(NOV, '2026-11-01', null, { window }));
  });
});
