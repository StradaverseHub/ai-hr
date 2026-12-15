/**
 * 7fbcc1e0 — a per-day Pay Item can be priced at the EMPLOYEE's own daily rate instead of one fixed rate.
 *
 * The rule itself, without a database: the rate source, its validation, the three predicates the entry screen and the
 * import ask, the evaluator, and the kernel's recurring resolution refusing it. Fictional figures, expected values
 * worked by hand: RM100.00 × 30 days = RM3,000.00; RM100.00 × 5 days = RM500.00; a fixed RM50.00 × 3 days = RM150.00.
 */
import { describe, expect, it } from 'vitest';
import {
  PayRuleOneOffOnlyError,
  isEmployeeDailyRateRule,
  payRuleAllowsDayByDay,
  payRuleDerivesAmount,
  payRuleInputUnit,
  payRuleQuantityAndRate,
  perDayRateSource,
  resolvePayComponentSet,
  resolvePayRule,
  validatePayRule,
  type PayRule,
} from '../core/pay-rule';

const EMPLOYEE_RATE: PayRule = { kind: 'per_day', rateSource: 'employee_daily_rate' };
const FIXED_LEGACY: PayRule = { kind: 'per_day', rate: 50 };
const FIXED_EXPLICIT: PayRule = { kind: 'per_day', rate: 50, rateSource: 'fixed' };

describe('7fbcc1e0 — the per-day rate source', () => {
  it('reads every rule saved before the change as a fixed rate, and only the new key as the employee rate', () => {
    expect(perDayRateSource(FIXED_LEGACY)).toBe('fixed');
    expect(perDayRateSource(FIXED_EXPLICIT)).toBe('fixed');
    expect(perDayRateSource(EMPLOYEE_RATE)).toBe('employee_daily_rate');
    expect(perDayRateSource({ kind: 'per_hour', rate: 10 })).toBeNull();
    expect(perDayRateSource(null)).toBeNull();
    expect([FIXED_LEGACY, FIXED_EXPLICIT, EMPLOYEE_RATE, null].map(isEmployeeDailyRateRule)).toEqual([false, false, true, false]);
  });

  it('requires a rate only for a fixed rate; keeps the proration conflict; refuses a stray rate or an unknown source', () => {
    expect(validatePayRule(EMPLOYEE_RATE, false)).toEqual({ ok: true });
    expect(validatePayRule(FIXED_LEGACY, false)).toEqual({ ok: true });
    expect(validatePayRule(FIXED_EXPLICIT, false)).toEqual({ ok: true });
    // A fixed rule still needs its own rate.
    expect(validatePayRule({ kind: 'per_day' } as unknown as PayRule, false)).toEqual({ ok: false, code: 'OUT_OF_RANGE' });
    // PRORATION_CONFLICT is unchanged, for both sources.
    expect(validatePayRule(EMPLOYEE_RATE, true)).toEqual({ ok: false, code: 'PRORATION_CONFLICT' });
    expect(validatePayRule(FIXED_LEGACY, true)).toEqual({ ok: false, code: 'PRORATION_CONFLICT' });
    // An employee-rate rule carrying a rate of its own would be a second figure nobody reads.
    expect(validatePayRule({ kind: 'per_day', rateSource: 'employee_daily_rate', rate: 100 } as unknown as PayRule, false))
      .toEqual({ ok: false, code: 'BAD_KIND' });
    expect(validatePayRule({ kind: 'per_day', rate: 100, rateSource: 'company_rate' } as unknown as PayRule, false))
      .toEqual({ ok: false, code: 'BAD_KIND' });
  });

  it('answers the entry screen and the import the same for both sources: calculated, from Days, allowed day by day', () => {
    for (const rule of [EMPLOYEE_RATE, FIXED_LEGACY]) {
      expect(payRuleDerivesAmount(rule)).toBe(true);
      expect(payRuleInputUnit(rule)).toBe('days');
      expect(payRuleAllowsDayByDay(rule)).toBe(true);
    }
  });
});

describe('7fbcc1e0 — the evaluator', () => {
  it('multiplies the employee daily rate it is given by the days: 100 × 30 = 3,000 and 100 × 5 = 500', () => {
    expect(resolvePayRule(EMPLOYEE_RATE, { basic: 0, daysWorked: 30, hours: 0, employeeDailyRate: 100 }, 0)).toBe(3000);
    expect(resolvePayRule(EMPLOYEE_RATE, { basic: 0, daysWorked: 5, hours: 0, employeeDailyRate: 100 }, 0)).toBe(500);
    expect(payRuleQuantityAndRate(EMPLOYEE_RATE, { basic: 0, daysWorked: 30, hours: 0, employeeDailyRate: 100 }))
      .toEqual({ qty: 30, rate: 100, unit: 'days' });
  });

  it('refuses to price without a positive employee daily rate rather than paying 0', () => {
    for (const employeeDailyRate of [undefined, null, 0, -5, Number.NaN]) {
      expect(() => resolvePayRule(EMPLOYEE_RATE, { basic: 5000, daysWorked: 30, hours: 0, employeeDailyRate }, 0))
        .toThrow(PayRuleOneOffOnlyError);
    }
    expect(payRuleQuantityAndRate(EMPLOYEE_RATE, { basic: 0, daysWorked: 30, hours: 0 })).toBeNull();
  });

  it('leaves a fixed per-day rate exactly as it was: the rule rate, never the employee rate', () => {
    expect(resolvePayRule(FIXED_LEGACY, { basic: 0, daysWorked: 3, hours: 0 }, 0)).toBe(150);
    expect(resolvePayRule(FIXED_LEGACY, { basic: 0, daysWorked: 3, hours: 0, employeeDailyRate: 999 }, 0)).toBe(150);
    expect(resolvePayRule(FIXED_EXPLICIT, { basic: 0, daysWorked: 3, hours: 0 }, 0)).toBe(150);
  });
});

describe('7fbcc1e0 — recurring use is refused by name', () => {
  const scope = { basic: 3000, daysWorked: 22, hours: 0, components: { BASIC: 3000 } };

  it('refuses an employee-rate item in the recurring set, naming the pay item, so the automatic daily basic is not paid twice', () => {
    const run = () => resolvePayComponentSet(
      [
        { code: 'TRANSPORT', rule: null, amount: 120, resolutionOrder: 0, kind: 'allowance' },
        { code: 'daily_wages', rule: EMPLOYEE_RATE, amount: 0, resolutionOrder: 0, kind: 'allowance' },
      ],
      // Even a scope that happens to carry a rate is refused: the recurring set is never the place this rule prices.
      { ...scope, employeeDailyRate: 100 },
    );
    expect(run).toThrow(PayRuleOneOffOnlyError);
    expect(run).toThrow(/DAILY_WAGES/);
    expect(run).toThrow(/Individual Transactions/);
  });

  it('still resolves a recurring set holding a fixed per-day item', () => {
    expect(resolvePayComponentSet(
      [
        { code: 'TRANSPORT', rule: null, amount: 120, resolutionOrder: 0, kind: 'allowance' },
        { code: 'SITE_DAYS', rule: FIXED_LEGACY, amount: 0, resolutionOrder: 0, kind: 'allowance' },
      ],
      scope,
    )).toEqual([120, 1100]);
  });
});
