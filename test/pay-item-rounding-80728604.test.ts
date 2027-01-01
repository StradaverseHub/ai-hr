/**
 * Board 80728604 — how a calculated pay item amount becomes ringgit and sen (lib/pay-item-rounding.ts).
 *
 * EVERY EXPECTED FIGURE IS A LITERAL from the request, the approved sketch or a hand calculation. None is read back from
 * the code under test. Money is asserted as decimal text, so a binary rounding error in the test cannot hide one in the code.
 */
import { describe, expect, it } from 'vitest';
import {
  ROUNDING_METHODS, isRoundingMethod, payablePayItemAmount, payItemAmountBeforeSingleRounding, exactPayItemToNearestCent, roundPayItemAmount,
  UnknownRoundingMethodError, type RoundingMethod,
} from '../lib/pay-item-rounding';
import { payItemIssueMessage } from '../lib/pay-item-import-messages';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';

/** Each amount goes in the two ways the code holds one: as the evaluator's double and as the formula language's exact text. */
const bothWays = (amount: string, method: RoundingMethod) => [roundPayItemAmount(amount, method), roundPayItemAmount(Number(amount), method)];
const money = (value: string) => [value, value];
const label = (messages: { payComponents: object }, key: string) => (messages.payComponents as unknown as Record<string, string | undefined>)[key];

describe('the tables of the request', () => {
  it.each([
    ['1.33444448', '1.33'], ['1.33555555', '1.33'], ['1.33999999', '1.33'], ['1.30000000', '1.3'], ['1.99999999', '1.99'], ['100.456789', '100.45'],
  ])('Exact (no rounding): %s gives %s', (amount, expected) => expect(bothWays(amount, 'none')).toEqual(money(expected)));

  it.each([
    ['1.31', '1.3'], ['1.32', '1.3'], ['1.33', '1.35'], ['1.34', '1.35'], ['1.35', '1.35'], ['1.36', '1.35'], ['1.37', '1.35'], ['1.38', '1.4'],
    ['1.39', '1.4'], ['1.42', '1.4'], ['1.43', '1.45'],
  ])('Nearest 5 Cents: %s gives %s', (amount, expected) => expect(bothWays(amount, 'nearest_5_cents')).toEqual(money(expected)));

  it.each([
    ['nearest_5_cents', '1.325', '1.35'], ['nearest_cent', '1.33444448', '1.33'], ['nearest_cent', '1.33555555', '1.34'], ['nearest', '100.4996', '100'],
    ['nearest', '100.50', '101'], ['down', '1.99999999', '1'], ['up', '100.004', '101'],
  ] as const)('the approved sketch, %s: %s gives %s', (method, amount, expected) => expect(bothWays(amount, method)).toEqual(money(expected)));
});

/** The request's seven scenarios. Scenario 7, two methods in one payroll, is in pay-item-rounding-one-result-80728604-db.test.ts. */
describe('the regression scenarios, for every method', () => {
  const scenarios: [string, string, Record<RoundingMethod, string>][] = [
    ['1. more than two decimals', '27.48612345', { none: '27.48', nearest_cent: '27.49', nearest_5_cents: '27.5', nearest: '27', up: '28', down: '27' }],
    ['2. exactly two decimals', '27.43', { none: '27.43', nearest_cent: '27.43', nearest_5_cents: '27.45', nearest: '27', up: '28', down: '27' }],
    ['3. third decimal below 5', '27.424', { none: '27.42', nearest_cent: '27.42', nearest_5_cents: '27.4', nearest: '27', up: '28', down: '27' }],
    ['4. third decimal exactly 5', '27.475', { none: '27.47', nearest_cent: '27.48', nearest_5_cents: '27.5', nearest: '27', up: '28', down: '27' }],
    ['5. third decimal above 5', '27.557', { none: '27.55', nearest_cent: '27.56', nearest_5_cents: '27.55', nearest: '28', up: '28', down: '27' }],
    ['6a. positive', '1.339', { none: '1.33', nearest_cent: '1.34', nearest_5_cents: '1.35', nearest: '1', up: '2', down: '1' }],
    // D3: cut toward zero, and exactly halfway away from zero. Up is the higher ringgit and down the lower one, below zero too.
    ['6b. negative', '-1.339', { none: '-1.33', nearest_cent: '-1.34', nearest_5_cents: '-1.35', nearest: '-1', up: '-1', down: '-2' }],
    ['6c. negative, exactly halfway for every nearest method', '-1.325', { none: '-1.32', nearest_cent: '-1.33', nearest_5_cents: '-1.35', nearest: '-1', up: '-1', down: '-2' }],
    ['6d. negative half ringgit', '-1.50', { none: '-1.5', nearest_cent: '-1.5', nearest_5_cents: '-1.5', nearest: '-2', up: '-1', down: '-2' }],
    ['a whole ringgit stays where it is', '27.00', { none: '27', nearest_cent: '27', nearest_5_cents: '27', nearest: '27', up: '27', down: '27' }],
    ['nothing stays nothing', '0', { none: '0', nearest_cent: '0', nearest_5_cents: '0', nearest: '0', up: '0', down: '0' }],
    ['a negative part of a sen is nothing, never "-0"', '-0.004', { none: '0', nearest_cent: '0', nearest_5_cents: '0', nearest: '0', up: '0', down: '-1' }],
  ];
  it.each(scenarios)('%s: %s', (_name, amount, expected) => {
    expect(Object.keys(expected)).toEqual([...ROUNDING_METHODS]);
    for (const method of ROUNDING_METHODS) expect([method, ...bothWays(amount, method)]).toEqual([method, ...money(expected[method])]);
  });
});

describe('an amount with two decimals never moves under Exact', () => {
  /** Sen as decimal text, put together from whole numbers only. */
  const text = (sen: number) => `${Math.trunc(sen / 100)}${sen % 100 ? '.' + String(sen % 100).padStart(2, '0').replace(/0$/, '') : ''}`;
  it('every value from 0.00 to 1000.00, and its negative, as a double and as text', () => {
    const moved: string[] = [];
    for (let sen = 0; sen <= 100_000; sen++) {
      const expected = text(sen), negative = sen === 0 ? '0' : '-' + expected;
      if (roundPayItemAmount(sen / 100, 'none') !== expected || roundPayItemAmount(expected, 'none') !== expected
        || roundPayItemAmount(-sen / 100, 'none') !== negative || roundPayItemAmount(negative, 'none') !== negative
        || roundPayItemAmount(sen / 100, 'nearest_cent') !== expected) moved.push(expected);
    }
    expect(moved).toEqual([]);
    // The cut this replaces would have taken a sen off ordinary amounts: 1.15 x 100 is 114.99999999999999 in binary.
    expect([Math.floor(1.15 * 100) / 100, roundPayItemAmount(1.15, 'none')]).toEqual([1.14, '1.15']);
  }, 60_000);

  it('a rate in sen times a whole quantity, where the double is often a hair below the sen', () => {
    const moved: string[] = [];
    for (let rate = 1; rate <= 2_000; rate++) for (let quantity = 1; quantity <= 31; quantity++) {
      if (roundPayItemAmount((rate / 100) * quantity, 'none') !== text(rate * quantity)) moved.push(`${rate} x ${quantity}`);
    }
    expect(moved).toEqual([]);
  }, 60_000);

  it('large amounts, whose doubles carry fewer decimals', () => {
    expect([1234567.89, 99999999.99, -99999999.99, 123456789.01].map((v) => roundPayItemAmount(v, 'none'))).toEqual(['1234567.89', '99999999.99', '-99999999.99', '123456789.01']);
  });
});

describe('the noise of a calculation never costs a sen', () => {
  it('3,100 for 10 of 31 days is 1,000.00, whichever way the part of the month is given', () => {
    expect(roundPayItemAmount(3100, 'none', { numerator: 10, denominator: 31 })).toBe('1000');
    expect(roundPayItemAmount('3100', 'none', { numerator: 10, denominator: 31 })).toBe('1000');
    expect(roundPayItemAmount(3100 * (10 / 31), 'none')).toBe('1000');
    // A payslip keeps the quotient as a double: every digit of it is used.
    expect(roundPayItemAmount(31000, 'none', { numerator: 10 / 31, denominator: 1 })).toBe('10000');
    expect(roundPayItemAmount(3_100_000, 'none', { numerator: 10 / 31, denominator: 1 })).toBe('1000000');
  });
  it('every part of every month length gives back the whole days it was worked out from', () => {
    const moved: string[] = [];
    for (const month of [26, 28, 29, 30, 31]) for (let days = 0; days <= month; days++) for (const perDay of [1, 7, 100, 1234]) {
      if (roundPayItemAmount(perDay * month, 'none', { numerator: days, denominator: month }) !== String(perDay * days)) moved.push(`${perDay}, ${days}/${month}`);
      if (roundPayItemAmount(perDay * month, 'down', { numerator: days / month, denominator: 1 }) !== String(perDay * days)) moved.push(`${perDay}, ${days}/${month} as a double`);
    }
    expect(moved).toEqual([]);
  });
  it('0.1 + 0.2 is 0.30, and a true ninth decimal is still not a sen', () => {
    expect(roundPayItemAmount(0.1 + 0.2, 'none')).toBe('0.3');
    expect(roundPayItemAmount('1.339999990', 'none')).toBe('1.33');
    // Beyond the eighth decimal it is noise, which is what lets 999.9999999999999 be 1,000.00.
    expect(roundPayItemAmount('1.339999999', 'none')).toBe('1.34');
  });
  it('proration is rounded once, with the item’s method, from the full amount', () => {
    // 500 x 22 / 31 = 354.8387…
    const part = { numerator: 22, denominator: 31 };
    expect(ROUNDING_METHODS.map((method) => roundPayItemAmount(500, method, part))).toEqual(['354.83', '354.84', '354.85', '355', '355', '354']);
    // 100.4996 for a whole month went to 100.50 first, and from there to 101.
    expect(roundPayItemAmount('100.4996', 'nearest', { numerator: 31, denominator: 31 })).toBe('100');
  });
});

describe('the list, and a value that is not on it', () => {
  it('has the six methods in the order of the sketch', () => {
    expect([...ROUNDING_METHODS]).toEqual(['none', 'nearest_cent', 'nearest_5_cents', 'nearest', 'up', 'down']);
    expect(ROUNDING_METHODS.map((m) => label(en, `rounding_${m}`)))
      .toEqual(['Exact (no rounding)', 'Nearest cent', 'Nearest 5 Cents', 'Nearest RM', 'Round up (RM)', 'Round down (RM)']);
  });
  it('is named, and refused by name, in all six languages', () => {
    for (const messages of [en, ms, ta, th, vi, zh]) {
      const names = ROUNDING_METHODS.map((m) => label(messages, `rounding_${m}`));
      expect(names.every((name) => typeof name === 'string' && name.trim() !== '')).toBe(true);
      expect(new Set(names).size).toBe(6);
      const t = (key: string) => { const text = label(messages, key); if (!text) throw new Error(key); return text; };
      expect(payItemIssueMessage('invalidRounding', t, t)).toBe(messages.payComponents.importIssue_invalidRounding);
      expect(payItemIssueMessage('invalidRounding', t, t)).not.toBe(messages.payComponents.importIssue_configuration);
    }
  });
  it('no method at all is Exact; an unknown one is refused with its name, never read as Exact', () => {
    expect([roundPayItemAmount('1.339', null), roundPayItemAmount('1.339', undefined)]).toEqual(['1.33', '1.33']);
    for (const method of ['sideways', 'Nearest', '', 'nearest_10_cents', 'constructor']) {
      expect(isRoundingMethod(method)).toBe(false);
      expect(() => roundPayItemAmount('1.339', method)).toThrow(UnknownRoundingMethodError);
    }
    expect(() => roundPayItemAmount('1.339', 'sideways')).toThrow('The pay item rounding method "sideways" is not supported.');
  });
  it('refuses what is not a number, and a month without days', () => {
    for (const amount of [Number.NaN, Number.POSITIVE_INFINITY, 1e21, '1e3', '', 'RM 5', '1,000']) expect(() => roundPayItemAmount(amount, 'none')).toThrow(RangeError);
    expect(() => roundPayItemAmount(5, 'none', { numerator: 1, denominator: 0 })).toThrow(RangeError);
  });
});

describe('the amounts around it', () => {
  it('an amount already saved on a transaction is paid as saved; only a part of the month is a new calculation', () => {
    for (const rounding of ROUNDING_METHODS) expect(payablePayItemAmount({ amount: 10.43, rounding, settled: true })).toBe('10.43');
    expect(payablePayItemAmount({ amount: 10.43, rounding: 'nearest', settled: true }, { numerator: 30, denominator: 30 })).toBe('10.43');
    expect(payablePayItemAmount({ amount: 10.43, rounding: 'nearest', settled: true }, { numerator: 15, denominator: 30 })).toBe('5');
    expect(payablePayItemAmount({ amount: 10.43, rounding: 'nearest' })).toBe('10');
  });
  it('only Exact has a nearest-sen amount to pay where its cut is below a legal minimum', () => {
    // 4.6875 is 4.68 on Exact and 4.69 to the nearest sen; part of a month is worked out before it is rounded.
    expect(ROUNDING_METHODS.map((m) => exactPayItemToNearestCent('4.6875', m))).toEqual(['4.69', null, null, null, null, null]);
    expect(exactPayItemToNearestCent('4.6799', null)).toBe('4.68');
    expect(exactPayItemToNearestCent('9.375', 'none', { numerator: 15, denominator: 30 })).toBe('4.69');
  });
  it('recognises what a payroll paid before: the nearest sen first, then the method', () => {
    expect([['none', '1.33555555'], ['nearest', '100.4996'], ['down', '1.99999999'], ['up', '100.004']].map(([m, a]) => payItemAmountBeforeSingleRounding(a, m)))
      .toEqual(['1.34', '101', '2', '100']);
  });
});
