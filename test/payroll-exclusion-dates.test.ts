/**
 * Board 6c833a14 — the pure Payroll Exclusion date rules (lib/payroll-exclusion-dates.ts) and the refusal → message key
 * mapping (lib/payroll-exclusion-form.ts) the screens use. No database.
 */
import { describe, expect, it } from 'vitest';
import {
  dayAfterIso,
  dayBeforeIso,
  monthBoundsOf,
  monthsBetween,
  paidWindowFor,
  payrollExclusionStatus,
  validateExclusionInput,
  windowCovers,
  windowOverlaps,
} from '../lib/payroll-exclusion-dates';
import { PAYROLL_EXCLUSION_ERROR_KEYS, payrollExclusionErrorKey, payrollExclusionFormValues } from '../lib/payroll-exclusion-form';

describe('6c833a14 payroll exclusion dates', () => {
  it('steps days and months across month and year ends, leap years included', () => {
    expect(dayAfterIso('2026-12-31')).toBe('2027-01-01');
    expect(dayBeforeIso('2028-03-01')).toBe('2028-02-29');
    expect(monthBoundsOf('2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(monthBoundsOf('2026-11')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(monthsBetween('2026-11-15', '2027-02-01')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthsBetween('2026-11-15', null)).toEqual(['2026-11']);
  });

  it('status: removed wins, then expired before today, else active (open-ended included)', () => {
    expect(payrollExclusionStatus({ effectiveTo: null, removedAt: new Date() }, '2026-11-20')).toBe('removed');
    expect(payrollExclusionStatus({ effectiveTo: '2026-11-19', removedAt: null }, '2026-11-20')).toBe('expired');
    expect(payrollExclusionStatus({ effectiveTo: '2026-11-20', removedAt: null }, '2026-11-20')).toBe('active');
    expect(payrollExclusionStatus({ effectiveTo: null, removedAt: null }, '2026-11-20')).toBe('active');
  });

  it('covers and overlaps use the inclusive last day', () => {
    expect(windowCovers({ from: '2026-11-01', to: '2026-11-30' }, '2026-11-01', '2026-11-30')).toBe(true);
    expect(windowCovers({ from: '2026-11-02', to: null }, '2026-11-01', '2026-11-30')).toBe(false);
    expect(windowOverlaps({ from: '2026-10-01', to: '2026-11-01' }, '2026-11-01', '2026-11-30')).toBe(true);
    expect(windowOverlaps({ from: '2026-10-01', to: '2026-10-31' }, '2026-11-01', '2026-11-30')).toBe(false);
  });

  it('the paid window of a month: full, none, one stretch, or split (refused by the service)', () => {
    const nov = ['2026-11-01', '2026-11-30'] as const;
    expect(paidWindowFor(...nov, [])).toEqual({ kind: 'full' });
    expect(paidWindowFor(...nov, [{ from: '2026-12-01', to: null }])).toEqual({ kind: 'full' });
    expect(paidWindowFor(...nov, [{ from: '2026-10-01', to: null }])).toEqual({ kind: 'none' });
    expect(paidWindowFor(...nov, [{ from: '2026-11-16', to: null }])).toEqual({ kind: 'window', from: '2026-11-01', to: '2026-11-15' });
    expect(paidWindowFor(...nov, [{ from: '2026-09-01', to: '2026-11-15' }])).toEqual({ kind: 'window', from: '2026-11-16', to: '2026-11-30' });
    expect(paidWindowFor(...nov, [{ from: '2026-11-10', to: '2026-11-20' }])).toEqual({ kind: 'split' });
    // Two exclusions from either side leave one paid stretch in the middle.
    expect(paidWindowFor(...nov, [{ from: '2026-10-01', to: '2026-11-05' }, { from: '2026-11-21', to: null }]))
      .toEqual({ kind: 'window', from: '2026-11-06', to: '2026-11-20' });
  });

  it('validation trims and names the first problem', () => {
    expect(validateExclusionInput({ from: ' 2026-11-01 ', to: ' ', reason: ' Secondment ' })).toEqual({ ok: true, from: '2026-11-01', to: null, reason: 'Secondment' });
    expect(validateExclusionInput({ from: '', to: null, reason: 'x' })).toEqual({ ok: false, problem: 'fromRequired' });
    expect(validateExclusionInput({ from: '2026-02-30', to: null, reason: 'x' })).toEqual({ ok: false, problem: 'invalidDate' });
    expect(validateExclusionInput({ from: '2026-11-02', to: '2026-11-01', reason: 'x' })).toEqual({ ok: false, problem: 'endBeforeStart' });
    expect(validateExclusionInput({ from: '2026-11-02', to: null, reason: '  ' })).toEqual({ ok: false, problem: 'reasonRequired' });
    expect(validateExclusionInput({ from: '2026-11-02', to: null, reason: 'x'.repeat(501) })).toEqual({ ok: false, problem: 'reasonTooLong' });
  });

  it('maps every service refusal to a message key by name, and reads the form', () => {
    const named = (name: string, fields: Record<string, unknown> = {}) => Object.assign(new Error('x'), { name, ...fields });
    expect(payrollExclusionErrorKey(named('PayrollExclusionInputError', { problem: 'endBeforeStart' }))).toEqual({ key: 'endBeforeStart', args: {} });
    expect(payrollExclusionErrorKey(named('PayrollExclusionOverlapError', { from: '2026-11-01', to: null }))).toEqual({ key: 'overlap', args: { from: '2026-11-01', to: null } });
    expect(payrollExclusionErrorKey(named('PayrollExclusionSplitMonthError', { period: '2026-11' }))).toEqual({ key: 'splitMonth', args: { period: '2026-11' } });
    expect(payrollExclusionErrorKey(named('PayrollExclusionNoPaidDaysError', { period: '2026-11' }))).toEqual({ key: 'noPaidDays', args: { period: '2026-11' } });
    expect(payrollExclusionErrorKey(named('PayrollPermissionDeniedError'))).toEqual({ key: 'permission', args: {} });
    expect(payrollExclusionErrorKey(new Error('boom'))).toEqual({ key: null, args: {} });
    for (const k of ['outOfScope', 'notInCompany', 'adjacent', 'notFound', 'companyRequired', 'employeeRequired']) {
      expect(PAYROLL_EXCLUSION_ERROR_KEYS).toContain(k);
    }
    const f = new FormData();
    f.set('companyId', ' c ');
    f.set('employmentId', 'e');
    f.set('from', '2026-11-01');
    f.set('to', '');
    f.set('reason', ' Why ');
    expect(payrollExclusionFormValues(f)).toEqual({ id: '', companyId: 'c', employmentId: 'e', from: '2026-11-01', to: null, reason: 'Why' });
  });
});
