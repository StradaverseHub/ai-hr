/**
 * Board 790f6fbc: THE RULE FOR MONTHS (lib/leave-generation-month.ts) and the words of a run until a month, in all six languages.
 * Pure: no database, no screen. Fictional data only.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import type { LeaveGenerationAccrual } from '../core/leave-generation';
import { locales } from '../i18n/config';
import {
  GENERATION_MONTHS, assertGenerationMonth, canGenerateUntilMonth, defaultUntilMonth, generationMonthKey, generationMonthName, lastStartedMonth, untilMonthAsOf,
} from '../lib/leave-generation-month';
import { leaveGenerationMessages, type GenerationTranslate } from '../lib/leave-generation-message';
import { formatPayPeriodMonth } from '../lib/hr-date';

const TODAY = '2026-10-20';
const catalogue = (locale: string) => JSON.parse(readFileSync(resolve(__dirname, `../messages/${locale}.json`), 'utf8'));

describe('which months can be chosen', () => {
  it('this year: up to the current month; a past year: all twelve; a year to come: none', () => {
    const open = (year: number) => GENERATION_MONTHS.filter((m) => canGenerateUntilMonth(year, m, TODAY));
    expect(open(2026)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(open(2025)).toEqual([...GENERATION_MONTHS]);
    expect(open(2027)).toEqual([]);
    expect([lastStartedMonth(2026, TODAY), lastStartedMonth(2025, TODAY), lastStartedMonth(2027, TODAY)]).toEqual([10, 12, 0]);
    expect([defaultUntilMonth(2026, TODAY), defaultUntilMonth(2025, TODAY), defaultUntilMonth(2027, TODAY)]).toEqual([10, 12, null]);
  });

  it('a month opens on its first day and not on the last day of the one before', () => {
    expect([canGenerateUntilMonth(2026, 11, '2026-10-31'), canGenerateUntilMonth(2026, 11, '2026-11-01')]).toEqual([false, true]);
    expect([canGenerateUntilMonth(2027, 1, '2026-12-31'), canGenerateUntilMonth(2027, 1, '2027-01-01')]).toEqual([false, true]);
  });

  it('only a whole number from 1 to 12, and the refusal says what to choose', () => {
    for (const month of [0, 13, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(canGenerateUntilMonth(2025, month, TODAY), String(month)).toBe(false);
      expect(() => assertGenerationMonth({ year: 2025, untilMonth: month }, TODAY), String(month)).toThrow('Choose a month from January to December.');
    }
    expect(() => assertGenerationMonth({ year: 2026, untilMonth: 11 }, TODAY)).toThrow('November 2026 has not started');
    expect(() => assertGenerationMonth({ year: 2026, untilMonth: 10 }, TODAY)).not.toThrow();
    expect(() => assertGenerationMonth({ year: 2099 }, TODAY)).not.toThrow();
  });

  it('a month stands for its last day, or for today while it is not over', () => {
    expect([untilMonthAsOf(2026, 9, TODAY), untilMonthAsOf(2026, 10, TODAY), untilMonthAsOf(2026, 2, TODAY), untilMonthAsOf(2024, 2, TODAY), untilMonthAsOf(2025, 12, TODAY)])
      .toEqual(['2026-09-30', TODAY, '2026-02-28', '2024-02-29', '2025-12-31']);
    expect(untilMonthAsOf(2026, 10, '2026-10-31')).toBe('2026-10-31');
    expect(generationMonthKey(2026, 9)).toBe('2026-09');
    expect(generationMonthName(9, 'en')).toBe('September');
  });
});

describe('the words', () => {
  const KEYS = {
    'admin.leaveGenerate.month': ['label', 'notEarned', 'none', 'usedFor', 'notStarted', 'yearOver', 'yearNotStarted', 'until'],
    'admin.leaveGenerate.summary': ['aria', 'month', 'notUsed', 'earned', 'existing', 'additional', 'working', 'adjusted', 'firstYear'],
    'admin.leave': ['generateReason_joined_after_month', 'generateAccrualFailedMonth', 'generateAccrualHeldBackMonth', 'generateAccrualAsAtMonth', 'generateToastMonth', 'generateToastAccrualFailedMonth', 'generateToastAccrualHeldBackMonth'],
  };
  const VALUES = {
    month: 'M-NAME', types: 'T-NAMES', type: 'T-NAME', from: 'FROM', to: 'TO', count: 3, left: 3, year: 2026, name: 'P-NAME', annual: '16.00', months: 9, result: '12.00', date: 'D-DATE', monthDate: 'M-DATE', reason: 'R-WHY',
  };
  it.each(locales)('%s: every sentence is there, takes its values, and is not English left in place', (locale) => {
    const errors: unknown[] = [];
    const said: string[] = [];
    for (const [namespace, keys] of Object.entries(KEYS)) {
      const t = createTranslator({ locale, messages: catalogue(locale), namespace: namespace as never, onError: (e) => { errors.push(e); } }) as unknown as GenerationTranslate;
      const en = createTranslator({ locale: 'en', messages: catalogue('en'), namespace: namespace as never }) as unknown as GenerationTranslate;
      for (const key of keys) {
        const text = t(key, VALUES);
        said.push(text);
        if (locale !== 'en') expect(text, `${locale} ${namespace}.${key}`).not.toBe(en(key, VALUES));
        // Every value the English sentence names is named here too.
        for (const value of Object.values(VALUES).map(String).filter((v) => /[A-Z]-|FROM|TO$/.test(v) && en(key, VALUES).includes(v))) expect(text, `${locale} ${namespace}.${key}`).toContain(value);
      }
    }
    expect(errors).toEqual([]);
    expect(said.join(' ')).not.toMatch(/[{}]/);
  });

  const accrual = (over: Partial<LeaveGenerationAccrual> = {}): LeaveGenerationAccrual => ({
    annualLeaveLines: 2, notAnnualLeaveLines: 0, skippedFutureYear: false, heldBackNextYearStarted: 0, forfeits: 0, asOf: '2026-09-30', posted: 2, upToDate: 0, days: 18, byLeaveType: [], error: null,
    month: { untilMonth: 9, asOf: '2026-09-30', leaveTypeIds: ['lt-annual'] }, ...over,
  });
  const say = (over: Partial<LeaveGenerationAccrual>, untilMonth?: number) => leaveGenerationMessages(
    createTranslator({ locale: 'en', messages: catalogue('en'), namespace: 'admin.leave' }) as unknown as GenerationTranslate,
    { year: 2026, people: { total: 6, ready: 4, granted: 1, notEligible: 1, needsReview: 0 }, forfeits: 0, accrual: accrual(over), ...(untilMonth ? { untilMonth } : {}) },
    (month) => formatPayPeriodMonth(month, 'en'),
  );

  it('a finished run says until which month', () => {
    const { toast, error } = say({}, 9);
    expect(toast).toContain('Monthly Accrual was generated until September 2026.');
    expect(error).toBeNull();
    expect(say({ month: undefined }).toast).not.toContain('Monthly Accrual was generated until');
  });

  it('one failed accrual: the days that were added are said, and the failed leave type with what adds its days', () => {
    const { toast, error } = say({ error: 'Injected', failedLeaveTypes: ['Annual Leave'], posted: 3, days: 32 }, 9);
    expect(toast).toContain('32');
    expect(error).toBe('The entitlement for 2026 was generated and is kept, but the earned days of Annual Leave were NOT added. Generate Entitlement again until the same month to add them. Reason: Injected');
  });

  it('held back: their next leave year, which need not be next January', () => {
    expect(say({ heldBackNextYearStarted: 1 }, 9).toast).toContain('1 employee got no more earned days for 2026: their next leave year has already started');
  });
});
