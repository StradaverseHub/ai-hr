/**
 * 0f4f9b77 — Minutes as an Individual Transaction Input Type: the pure owners. No database.
 *
 * - The ledger's Input Types are the existing five, unchanged and in order, with Minutes appended.
 * - The Formula Builder quantity units likewise.
 * - Which Pay Items take Minutes (payRuleAcceptsMinutes), over every rule kind: Formula Builder and typed-amount items
 *   do; an item whose own rule prices the keyed quantity (per hour, per day, inline formula) does not.
 * - The payslip's unit word for a Minutes line, in all three renderers' one mapping, and the printed document.
 * - Every locale names Minutes, and every Input Type select in the messages has a Minutes branch.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createTranslator, type AbstractIntlMessages } from 'next-intl';
import { TXN_UNITS, isTxnUnit } from '../lib/payroll-transaction-units';
import { PAY_FORMULA_QUANTITY_UNITS } from '../lib/pay-formula-input';
import {
  PAY_RULE_KINDS,
  payRuleAcceptsMinutes,
  payRuleDerivesAmount,
  payRuleInputUnit,
  resolveDailyImportInput,
  type PayRule,
} from '../core/pay-rule';
import { payItemQuantityUnitWord } from '../core/payslip-earning-lines';
import { buildPayslipPdfData, payslipPresentationRows } from '../lib/payslip-pdf';
import { labels } from './fixtures/payslip-pdf-fixture';

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const catalogue = (loc: string) => JSON.parse(readFileSync(`messages/${loc}.json`, 'utf8'));

describe('0f4f9b77 — the unit lists', () => {
  it('keeps the existing five Input Types in their order and appends Minutes', () => {
    expect([...TXN_UNITS]).toEqual(['amount', 'qty', 'hours', 'days', 'units', 'minutes']);
    expect(TXN_UNITS.slice(0, 5)).toEqual(['amount', 'qty', 'hours', 'days', 'units']);
  });
  it('keeps the existing four Formula Builder quantity units in their order and appends Minutes', () => {
    expect([...PAY_FORMULA_QUANTITY_UNITS]).toEqual(['qty', 'hours', 'days', 'units', 'minutes']);
  });
  it('recognises "minutes" exactly — no aliases, no other case (the import lower-cases and trims before asking)', () => {
    expect(['minutes', 'Minutes', 'MINUTES', 'mins', 'minute', 'min', ' minutes'].map(isTxnUnit)).toEqual([true, false, false, false, false, false, false]);
  });
});

describe('0f4f9b77 — which Pay Items take Minutes (payRuleAcceptsMinutes)', () => {
  // One rule of every kind, so a kind added later must be placed here on purpose.
  const RULES: Record<(typeof PAY_RULE_KINDS)[number], PayRule[]> = {
    fixed: [{ kind: 'fixed' }],
    qty_rate: [{ kind: 'qty_rate', qty: 2, rate: 10 }],
    percent_of: [{ kind: 'percent_of', base: 'basic', pct: 10 }],
    flat_capped: [{ kind: 'flat_capped', value: 100, cap: 80 }],
    formula_builder: [{ kind: 'formula_builder', formulaId: 'MIN_OT', dependencies: [] }],
    per_hour: [{ kind: 'per_hour', rate: 12 }],
    per_day: [{ kind: 'per_day', rate: 100 }, { kind: 'per_day', rateSource: 'employee_daily_rate' }],
    formula: [
      { kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '*', operand: { ref: 'hours' } }] },
      { kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '/', operand: { ref: 'days' } }] },
      { kind: 'formula', start: { ref: 'basic' }, terms: [] },
    ],
  };
  const TAKES = new Set(['fixed', 'qty_rate', 'percent_of', 'flat_capped', 'formula_builder']);

  it('covers every rule kind the catalogue knows', () => {
    expect(Object.keys(RULES).sort()).toEqual([...PAY_RULE_KINDS].sort());
  });
  it.each(PAY_RULE_KINDS.map((k) => [k]))('%s', (kind) => {
    for (const rule of RULES[kind]) expect(payRuleAcceptsMinutes(rule), JSON.stringify(rule)).toBe(TAKES.has(kind));
  });
  it('a Pay Item with no rule (amount typed) takes Minutes', () => {
    expect(payRuleAcceptsMinutes(null)).toBe(true);
    expect(payRuleAcceptsMinutes(undefined)).toBe(true);
  });
  it('an item that refuses Minutes is exactly one whose own rule prices the amount; its fixed unit is unchanged', () => {
    for (const rules of Object.values(RULES)) for (const rule of rules) {
      expect(payRuleAcceptsMinutes(rule)).toBe(!payRuleDerivesAmount(rule));
    }
    expect(payRuleInputUnit(RULES.per_hour[0])).toBe('hours');
    expect(payRuleInputUnit(RULES.per_day[0])).toBe('days');
    expect(payRuleInputUnit(RULES.per_day[1])).toBe('days');
  });
  it('the withdrawn Day by Day layout is unchanged: Minutes is refused there by the existing messages', () => {
    expect(resolveDailyImportInput(null, 'minutes')).toEqual({ reason: 'dailyInputTypeMismatch', expected: 'amount' });
    expect(resolveDailyImportInput(RULES.per_hour[0], 'minutes')).toEqual({ reason: 'dailyInputTypeMismatch', expected: 'hours' });
    expect(resolveDailyImportInput(RULES.per_hour[0], 'hours')).toEqual({ unit: 'hours' });
    expect(resolveDailyImportInput(null, 'mins')).toEqual({ reason: 'inputTypeInvalid' });
  });
});

describe('0f4f9b77 — the payslip says "minutes", never hours', () => {
  it('names the unit word for every quantity the payslip prints', () => {
    expect(payItemQuantityUnitWord({ qty: 90, unit: 'minutes' })).toBe('minutesUnit');
    expect(payItemQuantityUnitWord({ qty: 1, unit: 'minutes' })).toBe('minuteUnit');
    // The existing words are unchanged.
    expect(payItemQuantityUnitWord({ qty: 10, unit: 'hours' })).toBe('hoursUnit');
    expect(payItemQuantityUnitWord({ qty: 1, unit: 'hours' })).toBe('hourUnit');
    expect(payItemQuantityUnitWord({ qty: 2, unit: 'days' })).toBe('daysUnit');
    expect(payItemQuantityUnitWord({ qty: 1, unit: 'days' })).toBe('dayUnit');
    for (const unit of ['qty', 'units', 'amount', null]) expect(payItemQuantityUnitWord({ qty: 3, unit })).toBeNull();
  });
  it('the printed payslip (and the statement built from the same rows) says "90 minutes" beside a Minutes line', () => {
    const d = buildPayslipPdfData({
      employee: 'Fictional', employeeCode: null, company: 'Fictional', companyReg: null, payPeriod: '2026-08', basic: 3000, allowance: 0, overtime: 0,
      bonus: 15, gross: 3015, otherDeductions: 0, totalDeductions: 0, net: 3015, employerCost: 3015, daysWorked: 26,
      statutory: {
        displayEarnings: { basic: 3000, allowance: 0, overtime: 15, bonus: 0, claim: 0 },
        componentLines: [
          { code: 'MIN_OT', name: 'Minutes overtime', amount: 15, displayCategory: 'overtime', buckets: [{ bucket: 'bonus', amount: 15 }], inputQuantity: { qty: 90, unit: 'minutes' } },
        ],
      },
    }, { epf: 'EPF', socso: 'SOCSO', skbbk: 'SKBBK', eis: 'EIS', tax: 'PCB' }, { adminReview: true });
    const rows = payslipPresentationRows(d, { ...labels, periodLabel: 'August 2026', paymentDate: '31 Aug 2026' }, String);
    expect(rows.earnings).toContainEqual(expect.objectContaining({ label: 'Minutes overtime', quantity: '90 minutes', amount: 15 }));
    expect(JSON.stringify(rows)).not.toContain('1.5');
  });
  it.each(LOCALES)('%s has a non-empty word for every key the mapping can return', (loc) => {
    const slip = catalogue(loc).me.payslip;
    for (const key of ['hourUnit', 'hoursUnit', 'dayUnit', 'daysUnit', 'minuteUnit', 'minutesUnit']) {
      expect(typeof slip[key], `${loc} me.payslip.${key}`).toBe('string');
      expect(String(slip[key]).trim().length, `${loc} me.payslip.${key}`).toBeGreaterThan(0);
    }
    expect(slip.minutesUnit).not.toBe(slip.hoursUnit);
  });
});

describe('0f4f9b77 — every locale names Minutes', () => {
  const WORD: Record<(typeof LOCALES)[number], string> = { en: 'Minutes', ms: 'Minit', zh: '分钟', ta: 'நிமிடங்கள்', th: 'นาที', vi: 'Phút' };
  it.each(LOCALES)('%s: the Input Type list, the quantity box and the re-priced item summary', (loc) => {
    const c = catalogue(loc);
    expect(c.payroll.transactions.individual.unitLabel.minutes).toBe(WORD[loc]);
    expect(c.payroll.transactions.individual.quantityLabel.minutes).toBe(WORD[loc]);
    expect(c.payroll.batch.reprocessPayItemQuantity_minutes).toContain('{qty}');
    expect(c.payroll.batch.reprocessPayItemQuantity_minutes).toContain(loc === 'en' ? 'minutes' : WORD[loc].toLowerCase());
  });
  it.each(LOCALES)('%s: every Input Type select names Minutes rather than echoing the raw word', (loc) => {
    const c = catalogue(loc);
    const selects = collect(c).filter(([, v]) => /\{type, select, amount \{/.test(v));
    // inputTypeName + duplicateInRunTyped, duplicateInFileTyped, duplicateInRunDated, sameValueOtherDate
    expect(selects.length).toBe(5);
    const t = createTranslator({ locale: loc, messages: c as AbstractIntlMessages } as Parameters<typeof createTranslator>[0]) as unknown as
      (key: string, values: Record<string, string | number>) => string;
    for (const [path] of selects) {
      const out = t(path, { type: 'minutes', code: 'OT', value: '90', row: 2, pays: '15.00', date: '2026-08-14' });
      expect(out, `${loc} ${path}`).toContain(WORD[loc]);
      expect(out, `${loc} ${path}`).not.toContain('minutes 90');
    }
  });
});

function collect(o: unknown, path = ''): Array<[string, string]> {
  if (typeof o === 'string') return [[path, o]];
  if (o && typeof o === 'object') return Object.entries(o).flatMap(([k, v]) => collect(v, path ? `${path}.${k}` : k));
  return [];
}
