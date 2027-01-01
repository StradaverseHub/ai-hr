/**
 * Board db45b286 — the two ORP totals, worked out by their one owner (core/pay-rule.ts).
 *
 *   Unpaid Leave ORP (with Basic Salary) and Overtime ORP (with Basic Salary) = Basic Salary + the actual amounts, in this
 *   payroll, of the pay items ticked for each: recurring, entered for one month, or worked out by a formula.
 *
 * Fictional data only. EVERY EXPECTED FIGURE IS WORKED OUT BY HAND from the approved plan, never read back from the code:
 *   Basic 3,000 + Travel 500 = 3,500 · + Telephone 100 = 3,600 · unpaid leave: 3,000 + Travel 500 + Commission 300 = 3,800
 *   3,600 / 26 / 8 × 1.5 × 10 h = 259.615… (paid as 259.62)
 */
import { describe, expect, it } from 'vitest';
import {
  ORP_TOTAL_MARKERS, orpPricingStages, orpTotalClosure, orpTotalMembersOfRows, payItemMayCountInOrpTotal, payRuleDependencies, payRuleMayNeedOrpTotal, payRuleOrpTotals, planOrpTotals, planResolutionOrder,
  resolvePayComponentSet, resolvePayRule, sumOrpTotal, validatePayRule, validatePayRuleAgainstCatalog,
  type OrpTotal, type OrpTotalRef, type PayRule, type PayRuleCatalogNode, type PayRuleScope, type ResolvablePayComponent,
} from '../core/pay-rule';

type Row = ResolvablePayComponent & { orpUnpaidLeave?: boolean };
const row = (code: string, amount: number, extra: Partial<Row> = {}): Row => ({ code, kind: 'allowance', rule: null, amount, resolutionOrder: 0, orpOvertime: false, orpUnpaidLeave: false, ...extra });
const both = { orpOvertime: true, orpUnpaidLeave: true }, overtime = { orpOvertime: true }, unpaid = { orpUnpaidLeave: true };
const reads = (ref: OrpTotalRef, terms: Extract<PayRule, { kind: 'formula' }>['terms'] = []): PayRule => ({ kind: 'formula', start: { ref }, terms });
const n = (value: number) => ({ ref: 'number' as const, value });
/** Overtime at 1.5: Overtime ORP / 26 / 8 × 1.5 × hours. */
const OT15 = reads('overtime_orp', [{ op: '/', operand: n(26) }, { op: '/', operand: n(8) }, { op: '*', operand: n(1.5) }, { op: '*', operand: { ref: 'hours' } }]);
const SCOPE: PayRuleScope = { basic: 3000, daysWorked: 31, hours: 10, calendarDays: 31, proratedBasic: 3000, components: { BASIC: 3000 } };

/** Resolves the rows as the payroll run does and returns each code's amounts and the totals that were read. */
function run(rows: Row[], basic = 3000) {
  const read: Partial<Record<OrpTotalRef, OrpTotal>> = {};
  const amounts = resolvePayComponentSet(rows, { ...SCOPE, basic, proratedBasic: basic, components: { BASIC: basic }, orpTotals: { basic, members: planOrpTotals(rows).members } }, undefined, undefined, read);
  return { amounts, read, of: (code: string) => rows.flatMap((r, i) => (r.code === code ? [amounts[i]] : [])) };
}
const READERS = [row('READ_UL', 0, { rule: reads('unpaid_leave_orp') }), row('READ_OT', 0, { rule: reads('overtime_orp') })];
const totalsOf = (rows: Row[], basic = 3000) => { const r = run([...rows, ...READERS], basic); return [r.of('READ_UL')[0], r.of('READ_OT')[0]]; };

describe('db45b286 — the figures of the approved plan', () => {
  it('Basic 3,000 and Travel 500, ticked for both, is 3,500 for both totals', () => {
    expect(totalsOf([row('TRAVEL', 500, both)])).toEqual([3500, 3500]);
  });

  it('one employee: 3,800 for unpaid leave and 3,600 for overtime, and ten hours at 1.5 pay 259.62', () => {
    const rows = [row('TRAVEL', 500, both), row('COMMISSION', 300, { ...unpaid, oneOff: true }), row('TELEPHONE', 100, { ...overtime, oneOff: true }), row('OT15', 0, { rule: OT15 })];
    const r = run([...rows, ...READERS]);
    expect(r.of('READ_UL')).toEqual([3800]);
    expect(r.of('READ_OT')).toEqual([3600]);
    expect(Math.round(r.of('OT15')[0] * 100) / 100).toBe(259.62);
    expect(r.read).toEqual({
      unpaid_leave_orp: { basic: 3000, parts: [{ code: 'COMMISSION', amount: 300 }, { code: 'TRAVEL', amount: 500 }], total: 3800 },
      overtime_orp: { basic: 3000, parts: [{ code: 'TELEPHONE', amount: 100 }, { code: 'TRAVEL', amount: 500 }], total: 3600 },
    });
  });

  it('nothing entered counts as nothing, whether the item is ticked or not, and the total is exactly the Basic Salary', () => {
    expect(totalsOf([])).toEqual([3000, 3000]);
    expect(totalsOf([row('TRAVEL', 500)]), 'an item that is not ticked').toEqual([3000, 3000]);
    // 2,999.995 is not a payable figure, but the total of an empty list must not round or touch it.
    expect(sumOrpTotal(2999.995, [], new Set(['TRAVEL']))).toEqual({ basic: 2999.995, parts: [], total: 2999.995 });
  });

  it('several entries of one item add up, a negative one counts as entered, and their order does not matter', () => {
    const entries = [row('BONUS', 100, { ...overtime, oneOff: true }), row('BONUS', 250.5, { ...overtime, oneOff: true }), row('BONUS', -50, { ...overtime, oneOff: true }), row('TRAVEL', 500, both)];
    for (const rows of [entries, [...entries].reverse(), [...READERS, ...entries]]) expect(totalsOf(rows)).toEqual([3500, 3800.5]);
    expect(run([...entries, ...READERS]).read.overtime_orp!.parts).toEqual([{ code: 'BONUS', amount: 300.5 }, { code: 'TRAVEL', amount: 500 }]);
  });

  it('counts each row as it is paid, rounded with its own item’s rounding', () => {
    const members = new Set(['A', 'B']);
    // 80728604 — on Exact 33.335 pays 33.33, so two of them are 66.66, not 66.67; on Nearest cent each pays 33.34.
    expect(sumOrpTotal(1000, [{ code: 'a', amount: 33.335, rounding: 'none' }, { code: 'A', amount: 33.335, rounding: 'none' }], members).total).toBe(1066.66);
    expect(sumOrpTotal(1000, [{ code: 'a', amount: 33.335, rounding: 'nearest_cent' }, { code: 'A', amount: 33.335, rounding: 'nearest_cent' }], members).total).toBe(1066.68);
    // A whole-ringgit item: 10.40 worked out pays 10, and 10.40 saved on a one-off transaction pays 10.40.
    expect(sumOrpTotal(1000, [{ code: 'A', amount: 10.4, rounding: 'nearest' }], members).total).toBe(1010);
    expect(sumOrpTotal(1000, [{ code: 'A', amount: 10.4, rounding: 'nearest', settled: true }], members).total).toBe(1010.4);
    expect(sumOrpTotal(1000, [{ code: 'C', amount: 5 }, { code: 'B', amount: 7 }], members)).toEqual({ basic: 1000, parts: [{ code: 'B', amount: 7 }], total: 1007 });
    expect(() => sumOrpTotal(1000, [{ code: 'A', amount: Number.NaN }], members)).toThrow();
  });

  it('counts an item worked out by a formula at the amount the formula gives', () => {
    // Attendance bonus: 5 % of Basic 3,000 = 150, entered as a formula and ticked for overtime.
    const rows = [row('ATT', 0, { ...overtime, rule: { kind: 'percent_of', base: 'basic', pct: 5 } }), row('DAILY', 0, { ...overtime, rule: { kind: 'qty_rate', qty: 4, rate: 12.5 } })];
    expect(totalsOf(rows)).toEqual([3000, 3200]);
  });
});

describe('db45b286 — what a total never counts', () => {
  it('deductions, benefits not paid in cash, statutory lines and Basic Salary itself, however they are ticked', () => {
    const rows = [
      row('PARKING', 60, { ...both, kind: 'deduction' }), row('BIK_CAR', 300, { ...both, nonPayable: true }), row('RECORD', 99, { ...both, kind: 'non_payable' }),
      row('EPF', 550, both), row('SOCSO', 20, both), row('EIS', 5, both), row('PCB', 75, both), row('LEVY', 30, { ...both, kind: 'contribution' }), row('BASIC', 3000, both),
    ];
    expect(totalsOf(rows)).toEqual([3000, 3000]);
    const plan = planOrpTotals(rows);
    expect([...plan.members.overtime_orp, ...plan.members.unpaid_leave_orp, ...plan.leftOut.overtime_orp, ...plan.leftOut.unpaid_leave_orp]).toEqual([]);
    expect(payItemMayCountInOrpTotal('basic', 'allowance')).toBe(false);
    expect(payItemMayCountInOrpTotal('TRAVEL', 'allowance')).toBe(true);
  });

  it('an item worked out from a total is left out of that total only (D4), directly or through another item', () => {
    const rows = [
      row('OT15', 0, { ...both, rule: OT15 }),
      // Reads OT15, so its own chain reaches the Overtime ORP too.
      row('OT_TOPUP', 0, { ...overtime, rule: { kind: 'percent_of', base: 'component', componentCode: 'OT15', pct: 10 } }),
      row('SAVED', 0, { ...overtime, rule: { kind: 'formula_builder', formulaId: 'F1', dependencies: [ORP_TOTAL_MARKERS.overtime_orp] } }),
      row('TRAVEL', 500, both),
    ];
    const { members, leftOut } = planOrpTotals(rows);
    expect([...members.overtime_orp]).toEqual(['TRAVEL']);
    expect([...leftOut.overtime_orp].sort()).toEqual(['OT15', 'OT_TOPUP', 'SAVED']);
    // Ticked for unpaid leave, the overtime item does count there: it does not read that total.
    expect([...members.unpaid_leave_orp].sort()).toEqual(['OT15', 'TRAVEL']);
    // Overtime 3,500 / 26 / 8 × 1.5 × 10 = 252.40 (252.4038…), so the unpaid leave total is 3,000 + 500 + 252.40.
    const r = run([...rows.filter((x) => x.code !== 'SAVED'), ...READERS]);
    expect(Math.round(r.of('OT15')[0] * 100) / 100).toBe(252.4);
    expect(r.of('READ_OT')).toEqual([3500]);
    expect(r.of('READ_UL')).toEqual([3752.4]);
  });
});

describe('db45b286 — the item list from the rows a payroll already holds', () => {
  const half = (code: string): PayRule => ({ kind: 'percent_of', base: 'component', componentCode: code, pct: 50 });
  const lists = (items: Row[]) => { const m = orpTotalMembersOfRows(items); return m && [[...m.unpaid_leave_orp].sort(), [...m.overtime_orp].sort()]; };

  it('is the list of the whole catalogue, for the items that have a row', () => {
    const held = [row('TRAVEL', 0, both), row('PHONE', 0, overtime), row('BONUS', 0), row('OT15', 0, { ...both, rule: OT15 }), row('LOAN', 0, { ...both, kind: 'deduction' }),
      row('CAR', 0, { ...both, kind: 'non_payable' }), row('PER_DAY', 0, { ...unpaid, rule: { kind: 'per_day', rate: 10 } })];
    const whole = planOrpTotals([...held, row('NO_ROW', 0, both)]).members;
    expect(lists(held)).toEqual([['OT15', 'PER_DAY', 'TRAVEL'], ['PHONE', 'TRAVEL']]);
    expect([[...whole.unpaid_leave_orp].sort(), [...whole.overtime_orp].sort()]).toEqual([['NO_ROW', 'OT15', 'PER_DAY', 'TRAVEL'], ['NO_ROW', 'PHONE', 'TRAVEL']]);
    expect(lists([])).toEqual([[], []]);
  });

  it('is not settled from the rows when the rule of a ticked item names another item, which may have no row', () => {
    // HALF_OT is half of OT15, and OT15 reads the Overtime ORP: only the catalogue shows that HALF_OT cannot count there.
    const halfOt = row('HALF_OT', 0, { ...overtime, rule: half('OT15') });
    expect(lists([row('TRAVEL', 0, both), halfOt])).toBeNull();
    expect([...planOrpTotals([halfOt, row('OT15', 0, { rule: OT15 })]).leftOut.overtime_orp]).toEqual(['HALF_OT']);
    // Not ticked, or never part of a total: its rule decides nothing.
    expect(lists([row('TRAVEL', 0, both), { ...halfOt, orpOvertime: false }])).toEqual([['TRAVEL'], ['TRAVEL']]);
    expect(lists([row('TRAVEL', 0, both), { ...halfOt, kind: 'deduction' }])).toEqual([['TRAVEL'], ['TRAVEL']]);
  });

  it('an entry may need a total only when its rule reads one or names another item', () => {
    const rules: [PayRule | null, boolean][] = [[null, false], [{ kind: 'per_day', rate: 100 }, false], [{ kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '+', operand: { ref: 'fixed_allowances' } }] }, false],
      [{ kind: 'formula_builder', formulaId: 'F', dependencies: [] }, false], [OT15, true], [half('OT15'), true], [{ kind: 'formula_builder', formulaId: 'F', dependencies: [ORP_TOTAL_MARKERS.overtime_orp] }, true],
      [{ kind: 'formula_builder', formulaId: 'F', dependencies: ['OT15'] }, true]];
    for (const [rule, may] of rules) {
      expect(payRuleMayNeedOrpTotal(rule), JSON.stringify(rule)).toBe(may);
      // The other way round: whenever the stages say an entry waits for a total, this has said it may.
      if (!may) expect(orpPricingStages([row('X', 0, { rule }), row('OT15', 0, { rule: OT15 }), row('TRAVEL', 0, both)], ['X']).get('X')).toBe(0);
    }
  });
});

describe('db45b286 — circles', () => {
  const nodes = (list: Row[]): PayRuleCatalogNode[] => list.map((r) => ({ code: r.code, kind: r.kind ?? null, rule: r.rule, orpOvertime: r.orpOvertime, orpUnpaidLeave: r.orpUnpaidLeave, nonPayable: r.nonPayable }));
  // FROM_UL is worked out from the Unpaid Leave ORP and counts in the Overtime ORP; FROM_OT is the reverse.
  const fromUl = row('FROM_UL', 0, { ...overtime, rule: reads('unpaid_leave_orp') }), fromOt = row('FROM_OT', 0, { ...unpaid, rule: reads('overtime_orp') });

  it('a circle through the other total is refused, and the refusal names both items', () => {
    const refused = validatePayRuleAgainstCatalog({ code: 'FROM_OT', rule: fromOt.rule, kind: 'allowance', orpOvertime: false, orpUnpaidLeave: true, nonPayable: false }, nodes([fromUl, row('TRAVEL', 0, both)]));
    expect(refused).toMatchObject({ ok: false, code: 'CYCLE' });
    expect([...(refused as { path: string[] }).path].sort()).toEqual(['FROM_OT', 'FROM_UL']);
  });

  it('a tick that closes the circle is refused the same way, and is accepted without the tick', () => {
    const catalog = nodes([fromUl, { ...fromOt, orpUnpaidLeave: false }]);
    const save = (orpUnpaidLeave: boolean) => validatePayRuleAgainstCatalog({ code: 'FROM_OT', rule: fromOt.rule, kind: 'allowance', orpOvertime: false, orpUnpaidLeave, nonPayable: false }, catalog);
    expect(save(false)).toEqual({ ok: true });
    expect(save(true)).toMatchObject({ ok: false, code: 'CYCLE' });
    // A benefit not paid in cash counts in no total, so the same tick on it closes nothing.
    expect(validatePayRuleAgainstCatalog({ code: 'FROM_OT', rule: fromOt.rule, kind: 'non_payable', orpUnpaidLeave: true, nonPayable: true }, catalog)).toEqual({ ok: true });
  });

  it('a catalogue already holding a circle stops with a message instead of paying a figure', () => {
    expect(() => run([fromUl, fromOt])).toThrow(/circle/);
    expect(() => orpPricingStages(nodes([fromUl, fromOt]), ['FROM_OT'])).toThrow(/circle/);
  });

  it('entries are priced again in the order the totals need: the items of a total before what reads it', () => {
    const catalog = nodes([row('TRAVEL', 0, both), fromUl, row('OT15', 0, { rule: OT15 }), row('PLAIN', 0)]);
    expect([...orpPricingStages(catalog, ['OT15', 'FROM_UL', 'TRAVEL', 'PLAIN'])].sort()).toEqual([['FROM_UL', 1], ['OT15', 2], ['PLAIN', 0], ['TRAVEL', 0]]);
    expect([...orpTotalClosure(catalog, { codes: ['OT15'] }).codes].sort()).toEqual(['FROM_UL', 'OT15', 'TRAVEL']);
    expect([...orpTotalClosure(catalog, { codes: ['OT15'], withoutMembers: true }).totals]).toEqual(['overtime_orp']);
    expect(orpTotalClosure(catalog, { codes: ['PLAIN', 'TRAVEL'] }).totals.size).toBe(0);
    // Unpaid Leave ORP = 3,500 = FROM_UL; Overtime ORP = 3,000 + 500 + 3,500 = 7,000.
    expect(run([row('TRAVEL', 500, both), fromUl, ...READERS]).of('READ_OT')).toEqual([7000]);
  });
});

describe('db45b286 — the rule and its saved form', () => {
  it('both totals are accepted as a formula value, and the validator needs no pay code for them', () => {
    for (const ref of ['unpaid_leave_orp', 'overtime_orp'] as const) {
      expect(validatePayRule(reads(ref), false)).toEqual({ ok: true });
      expect(payRuleOrpTotals(reads(ref))).toEqual([ref]);
      expect(payRuleDependencies(reads(ref))).toEqual([]);
      expect(payRuleOrpTotals({ kind: 'formula_builder', formulaId: 'F', dependencies: ['TRAVEL', ORP_TOTAL_MARKERS[ref]] })).toEqual([ref]);
      expect(payRuleDependencies({ kind: 'formula_builder', formulaId: 'F', dependencies: ['TRAVEL', ORP_TOTAL_MARKERS[ref]] })).toEqual(['TRAVEL']);
    }
  });

  it('a formula that reads a total never falls back to a figure when the total is missing', () => {
    expect(() => resolvePayRule(reads('overtime_orp'), SCOPE, 0)).toThrow(/ORP total/);
    expect(() => resolvePayComponentSet([row('READ_OT', 0, { rule: reads('overtime_orp') })], SCOPE)).toThrow(/ORP total/);
    // A finished total supplied by the caller is used as it is, for one entry priced on its own.
    const known = { overtime_orp: { basic: 3000, parts: [], total: 3600 } };
    expect(resolvePayComponentSet([row('READ_OT', 0, { rule: reads('overtime_orp') })], { ...SCOPE, orpTotals: { basic: 3000, members: planOrpTotals([]).members, known } })).toEqual([3600]);
  });
});

describe('db45b286 — every formula that existed before pays the same, one-month entries present (D1)', () => {
  /** Every rule kind, over: Housing 800 and Travel 400 recurring, both ticked; a one-month Bonus 2,000, ticked; 10 h, 31 days. */
  const rows = (ticked: boolean): Row[] => {
    const tick = { orpOvertime: true, orpUnpaidLeave: ticked };
    const formula = (start: Extract<PayRule, { kind: 'formula' }>['start'], terms: Extract<PayRule, { kind: 'formula' }>['terms']): PayRule => ({ kind: 'formula', start, terms });
    return [
      row('HOUSING', 800, tick), row('TRAVEL', 400, { ...tick, rule: { kind: 'fixed' } }), row('BONUS', 2000, { ...tick, oneOff: true }),
      row('OT_OLD', 0, { ...tick, resolutionOrder: 1, rule: formula({ ref: 'basic' }, [{ op: '+', operand: { ref: 'fixed_allowances' } }, { op: '/', operand: n(26) }, { op: '/', operand: n(8) }, { op: '*', operand: { ref: 'hours' } }]) }),
      row('PCT', 0, { ...tick, rule: { kind: 'percent_of', base: 'basic', pct: 10 } }),
      row('PCT_OF', 0, { ...tick, resolutionOrder: 1, rule: { kind: 'percent_of', base: 'component', componentCode: 'HOUSING', pct: 25 } }),
      row('PER_DAY', 0, { ...tick, rule: { kind: 'per_day', rate: 10 } }), row('PER_HOUR', 0, { ...tick, rule: { kind: 'per_hour', rate: 20 } }),
      row('CAPPED', 0, { ...tick, rule: { kind: 'flat_capped', value: 300, cap: 200 } }), row('QTY', 0, { ...tick, rule: { kind: 'qty_rate', qty: 3, rate: 25 } }),
      row('NPL_OLD', 0, { kind: 'deduction', rule: formula({ ref: 'prorated_basic' }, [{ op: '/', operand: { ref: 'calendar_days' } }]) }),
    ];
  };
  // (3,000 + 800 + 400) / 26 / 8 × 10 = 201.923…: the Bonus stays out of "All fixed allowances", as before.
  const expected = [800, 400, 2000, 201.9230769, 300, 200, 310, 200, 200, 75, 96.7741935];

  it('hand-worked amounts, with and without the ticks', () => {
    for (const ticked of [false, true]) {
      const amounts = resolvePayComponentSet(rows(ticked), SCOPE);
      amounts.forEach((amount, i) => expect(amount, rows(ticked)[i].code).toBeCloseTo(expected[i], 6));
    }
  });

  it('adding an item that reads a total changes no other amount and no stored order', () => {
    const before = resolvePayComponentSet(rows(true), SCOPE);
    expect(run([...rows(true), ...READERS]).amounts.slice(0, before.length)).toEqual(before);
    const order = planResolutionOrder(rows(true));
    expect(order.ok).toBe(true);
    if (!order.ok) return;
    expect([...order.order].sort()).toEqual([['BONUS', 0], ['CAPPED', 0], ['HOUSING', 0], ['NPL_OLD', 0], ['OT_OLD', 1], ['PCT', 0], ['PCT_OF', 1], ['PER_DAY', 0], ['PER_HOUR', 0], ['QTY', 0], ['TRAVEL', 0]]);
  });
});
