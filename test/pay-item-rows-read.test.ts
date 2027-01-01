/**
 * The ongoing pay items a one-off amount reads (core/pay-rule.ts payItemRowsReadBy), and the refusal that names one.
 *
 * A one-off amount used to be worked out from every ongoing item of the employee. It is now worked out from the items it
 * reads. NO AMOUNT MAY MOVE because of that, so the first test works out every item of a few hundred made-up pay
 * structures from both sets, with the payroll's own evaluator, and compares them. Everything here is invented.
 */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import { messagesForLocale } from '../i18n/catalogs';
import { PayItemReadsSavedFormulaError } from '../core/pay-components';
import { payItemRowsReadBy, planResolutionOrder, resolvePayComponentSet, type FormulaOperand, type PayRule, type PayRuleScope, type ResolvablePayComponent } from '../core/pay-rule';
import { transferErrorCode } from '../core/payroll-txn-submission-transfer';
import { PayFormulaError } from '../lib/pay-formula-model';
import en from '../messages/en.json';

type Row = ResolvablePayComponent & { rule: PayRule | null };
const PINNED = new Set(['BASIC']);
const SCOPE: PayRuleScope = {
  basic: 5200, daysWorked: 31, hours: 10, calendarDays: 31, proratedBasic: 5200, components: { BASIC: 5200 },
  orpTotals: { basic: 5200, members: { unpaid_leave_orp: new Set(), overtime_orp: new Set() }, known: { overtime_orp: { basic: 5200, parts: [], total: 5460 }, unpaid_leave_orp: { basic: 5200, parts: [], total: 5300 } } },
};
const row = (code: string, rule: PayRule | null, amount = 0, over: Partial<Row> = {}): Row => ({ code, rule, amount, kind: 'allowance', orpOvertime: rule == null || rule.kind === 'fixed', resolutionOrder: 0, ...over });
const ref = (code: string): FormulaOperand => ({ ref: 'component', code });
const sum = (start: FormulaOperand, ...rest: FormulaOperand[]): PayRule => ({ kind: 'formula', start, terms: rest.map((operand) => ({ op: '+' as const, operand })) });
const saved: PayRule = { kind: 'formula_builder', formulaId: 'SKILL_RATE', dependencies: [] };
const codes = (rows: readonly Row[]) => rows.map((r) => r.code);
/** The target's amount, worked out beside these rows. */
const amountOf = (target: Row, others: readonly Row[], scope = SCOPE) => resolvePayComponentSet([...others, target], scope).at(-1)!;

/** A repeatable sequence, so a failure can be run again. */
function sequence(seed: number) {
  let state = seed;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
  return { chance: (p: number) => next() < p, upTo: (n: number) => Math.floor(next() * n) };
}
/** One made-up pay structure: each item may read the items before it, so there is no circle, and the employee has some of them. */
function structure(seed: number): { catalogue: Row[]; held: Row[] } {
  const random = sequence(seed), catalogue: Row[] = [];
  for (let n = 0; n < 9; n++) {
    const code = `ITEM_${String.fromCharCode(65 + n)}`, amount = 10 * (1 + random.upTo(60));
    const operand = (): FormulaOperand => {
      if (n > 0 && random.chance(0.45)) return ref(`ITEM_${String.fromCharCode(65 + random.upTo(n))}`);
      return [{ ref: 'basic' }, { ref: 'hours' }, { ref: 'fixed_allowances' }, { ref: 'overtime_orp' }, { ref: 'number', value: 7 }, { ref: 'component', code: 'BASIC' }][random.upTo(6)] as FormulaOperand;
    };
    const rules: (() => PayRule | null)[] = [
      () => null, () => ({ kind: 'fixed' }), () => ({ kind: 'per_hour', rate: 16.5 }), () => ({ kind: 'qty_rate', qty: 3, rate: 12 }),
      () => (n > 0 ? { kind: 'percent_of', base: 'component', componentCode: `ITEM_${String.fromCharCode(65 + random.upTo(n))}`, pct: 50 } : { kind: 'percent_of', base: 'basic', pct: 5 }),
      () => ({ kind: 'formula', start: operand(), terms: [{ op: '+', operand: operand() }, { op: '/', operand: { ref: 'number', value: 4 } }, { op: '*', operand: operand() }] }),
      () => ({ kind: 'formula', start: operand(), terms: [{ op: '+', operand: operand() }] }),
    ];
    const rule = rules[random.chance(0.35) ? random.upTo(2) : 2 + random.upTo(5)]();
    catalogue.push(row(code, rule, amount, { kind: random.chance(0.85) ? 'allowance' : 'deduction', orpOvertime: random.chance(0.7), nonPayable: random.chance(0.1) }));
  }
  const plan = planResolutionOrder(catalogue.map((r) => ({ code: r.code, rule: r.rule, kind: r.kind, orpOvertime: r.orpOvertime, nonPayable: r.nonPayable })));
  if (!plan.ok) throw new Error('A made-up pay structure must not contain a circle');
  for (const r of catalogue) r.resolutionOrder = plan.order.get(r.code) ?? 0;
  // Some items are missing, and some have two rows in the month.
  const held = catalogue.filter(() => random.chance(0.75)).flatMap((r) => (random.chance(0.2) ? [r, { ...r, amount: r.amount + 5 }] : [r]));
  return { catalogue, held };
}

describe('the rows an amount is worked out from', () => {
  it('give every item of 400 pay structures the amount that all the rows give', () => {
    const counted = { targets: 0, fewerRows: 0, readsAnItem: 0, readsThroughAnItem: 0 };
    for (let seed = 1; seed <= 400; seed++) {
      const { catalogue, held } = structure(seed);
      for (const target of catalogue) {
        const others = held.filter((r) => r.code !== target.code), read = payItemRowsReadBy(target.rule, others, PINNED);
        expect(amountOf(target, read), `structure ${seed}, ${target.code}`).toBe(amountOf(target, others));
        const direct = payItemRowsReadBy(target.rule, others.map((r) => ({ ...r, rule: null })), PINNED).length;
        counted.targets += 1;
        if (read.length < others.length) counted.fewerRows += 1;
        if (read.length) counted.readsAnItem += 1;
        if (read.length > direct) counted.readsThroughAnItem += 1;
      }
    }
    // The comparison means something only if rows were left out and others were read, also through another item.
    expect(counted.targets).toBe(3600);
    expect(counted.fewerRows).toBeGreaterThan(2000);
    expect(counted.readsAnItem).toBeGreaterThan(800);
    expect(counted.readsThroughAnItem).toBeGreaterThan(100);
  });

  it('leave out a saved-formula item that is not read, and keep one that is, however far away', () => {
    const rows = [row('SKILL', saved), row('MEAL', null, 260), row('HALF', { kind: 'percent_of', base: 'component', componentCode: 'SKILL', pct: 50 }), row('LINK', sum({ ref: 'basic' }, ref('HALF')))];
    expect(codes(payItemRowsReadBy({ kind: 'per_hour', rate: 16.5 }, rows, PINNED))).toEqual([]);
    expect(codes(payItemRowsReadBy({ kind: 'per_day', rate: 100 }, rows, PINNED))).toEqual([]);
    expect(codes(payItemRowsReadBy(null, rows, PINNED))).toEqual([]);
    expect(codes(payItemRowsReadBy(sum({ ref: 'basic' }, { ref: 'fixed_allowances' }), rows, PINNED))).toEqual(['MEAL']);
    expect(codes(payItemRowsReadBy(sum(ref('SKILL')), rows, PINNED))).toEqual(['SKILL']);
    expect(codes(payItemRowsReadBy(sum(ref('LINK')), rows, PINNED))).toEqual(['SKILL', 'HALF', 'LINK']);
    // Without the item in between, the saved formula is not read.
    expect(codes(payItemRowsReadBy(sum(ref('LINK')), rows.filter((r) => r.code !== 'HALF'), PINNED))).toEqual(['LINK']);
  });

  it('read every fixed allowance when an item on the way adds them up, and every row of an item', () => {
    const rows = [row('MEAL', null, 260), row('MEAL', null, 40), row('CAR', null, 300, { nonPayable: true }), row('PHONE', null, 50, { orpOvertime: false }), row('ALL', sum({ ref: 'fixed_allowances' })), row('SKILL', saved, 0, { orpOvertime: true })];
    expect(codes(payItemRowsReadBy(sum(ref('all ')), rows, PINNED))).toEqual(['MEAL', 'MEAL', 'ALL']);
    expect(amountOf(row('TARGET', sum({ ref: 'basic' }, ref('ALL')), 0, { resolutionOrder: 2 }), payItemRowsReadBy(sum(ref('ALL')), rows, PINNED))).toBe(5500);
  });

  it('do not go behind Basic Salary, which the caller supplies', () => {
    const rows = [row('SKILL', saved), row('BASIC', sum(ref('SKILL')), 1)];
    expect(codes(payItemRowsReadBy(sum(ref('BASIC')), rows, PINNED))).toEqual(['BASIC']);
    expect(codes(payItemRowsReadBy(sum(ref('BASIC')), rows, new Set()))).toEqual(['SKILL', 'BASIC']);
  });
});

describe('the refusal', () => {
  const error = new PayItemReadsSavedFormulaError('READS', ['skill ', 'BONUS', 'SKILL']);

  it('names each item once, and is a formula refusal to a route that has no words of its own for it', () => {
    expect(error).toBeInstanceOf(PayFormulaError);
    expect(error).toMatchObject({ name: 'PayItemReadsSavedFormulaError', code: 'READS_SAVED_FORMULA', payItemCode: 'READS', items: ['BONUS', 'SKILL'] });
    expect(error.message).toContain('Pay item READS reads BONUS, SKILL');
    // A submitted transaction that is transferred shows "Pay Item not usable", not a refusal without a reason.
    expect(transferErrorCode(error)).toBe('payItem');
  });

  it.each(locales)('is worded with the item on the entry form, in the import and on the pay item screen (%s)', async (locale) => {
    const messages = await messagesForLocale(locale), items = error.items.join(', ');
    const say = (namespace: string, values: Record<string, string>) => (createTranslator({ locale, messages, namespace, onError: (e: Error) => { throw e; } } as never) as unknown as (key: string, values: Record<string, string>) => string)('readsSavedFormula', values);
    const shown = [say('payroll.transactions.individual', { items }), say('payroll.txnImport.reason', { code: 'READS', items }), say('payRule', { items })];
    for (const text of shown) expect(text).toContain('BONUS, SKILL');
    expect(shown[1]).toContain('READS');
    // Each language has its own words, not the English ones.
    if (locale !== 'en') expect(shown).not.toContain(createTranslator({ locale: 'en', messages: en, namespace: 'payRule' })('readsSavedFormula', { items }));
  });
});
