/** Board a32e894e Stages 2 and 3 (owner decisions, 21 December 2026) — the pure halves:
 *  - carry forward per entitlement table: the seed rule (migration 10370 in TypeScript), the one switch every reader
 *    asks (`carryPolicyForOpening`), parity for unswitched types and for switched types whose tables equal the type,
 *    two tables of one type differing, the form reader and validator, and the screen summaries;
 *  - the unpaid-leave pay item: the parts are a label (shares of the same amount), and the payslip rows read them back;
 *  - the operator CLI's printable lines name no person. */
import { describe, expect, it } from 'vitest';
import {
  applyLeaveTypeRules,
  policyFromTemplateBand,
  resolveCarryAllowance,
  type LeaveTypeRules,
  type ServiceBand,
} from '../core/leave-compute';
import {
  carryByTableApplies,
  carryPolicyForOpening,
  registerTableCarry,
  sameTableCarry,
  tableCarryColumns,
  tableCarryExpirySummary,
  tableCarryFromColumns,
  tableCarryFromForm,
  tableCarryFromRules,
  tableCarryOfBand,
  tableCarryPolicy,
  tableCarrySummary,
  validateTableCarry,
  type TableCarry,
} from '../core/leave-table-carry';
import { payslipAbsenceLines, unpaidLeavePayItemParts, unpaidLeaveRows } from '../core/payslip-absence-lines';
import { tableCarryComparisonLines } from '../scripts/table-carry-compare';

const band = (over: Partial<ServiceBand> = {}): ServiceBand => ({ fromYears: 0, toYears: null, days: 14, ...over }) as ServiceBand;
const typePolicy = (b: ServiceBand, rules: LeaveTypeRules | null) => applyLeaveTypeRules(policyFromTemplateBand(b), rules);
const BALANCES = [-2, 0, 0.5, 3, 7.5, 12, 40];

/** The leave type rule shapes the seed must reproduce (owner: "nothing changes on day one"). */
const RULES: Array<[string, LeaveTypeRules | null]> = [
  ['no rule of its own', null],
  ['carry off', { carryForwardEnabled: false, carryForwardMax: 5 }],
  ['fixed 5 days', { carryForwardEnabled: true, carryForwardMax: 5 }],
  ['fixed 5 days, enabled unset', { carryForwardMax: 5 }],
  ['enabled with 0 days', { carryForwardEnabled: true, carryForwardMax: 0 }],
  ['50% uncapped', { carryForwardPercent: 50 }],
  ['50% capped at 4', { carryForwardPercent: 50, carryForwardMax: 4 }],
  ['fixed 6, expires 3 months after', { carryForwardMax: 6, carryForwardExpiryMode: 'months', carryForwardExpiryMonths: 3 }],
  ['fixed 6, expires 31 March', { carryForwardMax: 6, carryForwardExpiryMode: 'date', carryForwardExpiryMonth: 3, carryForwardExpiryDay: 31 }],
  ['only a balance cap', { maxBalanceDays: 30 }],
];

describe('a32e894e Stage 2 · the seed is the leave type\'s carry, so nothing changes on day one', () => {
  it.each(RULES)('%s — the table policy carries exactly what the leave type carries, at every balance', (_label, rules) => {
    const seed = validateTableCarry(tableCarryFromRules(rules));
    // Bands without a range figure (a range figure is the one place a ruled type and its table may differ: the
    // migration's NOTICE counts those tables).
    const b = band();
    registerTableCarry([b], seed);
    const pol = typePolicy(b, rules)!;
    const switched = carryPolicyForOpening(pol, b, { carryByTableFromYear: 2027 }, '2027-01-01');
    for (const bal of BALANCES) {
      expect(resolveCarryAllowance(switched, bal), `balance ${bal}`).toBe(resolveCarryAllowance(pol, bal));
    }
    // Whatever is carried expires on the same date.
    if (resolveCarryAllowance(pol, 10) > 0) expect(switched.carryExpiry ?? null).toEqual(pol.carryExpiry ?? null);
  });

  it('a type with no rule of its own keeps each range\'s own figure and expiry', () => {
    const seed = tableCarryFromRules(null);
    expect(seed).toEqual({ method: 'fixed', days: null, percent: null, expiryMode: 'date', expiryMonths: null, expiryMonth: null, expiryDay: null });
    for (const b of [band({ carryForwardDays: 4 }), band({ carryForwardDays: 0 }), band(), band({ carryForwardDays: 6, carryForwardExpiryMonth: 6, carryForwardExpiryDay: 30 })]) {
      registerTableCarry([b], seed);
      const pol = typePolicy(b, null)!;
      const switched = carryPolicyForOpening(pol, b, { carryByTableFromYear: 2027 }, '2027-01-01');
      for (const bal of BALANCES) expect(resolveCarryAllowance(switched, bal)).toBe(resolveCarryAllowance(pol, bal));
      expect(switched.carryExpiry ?? null).toEqual(pol.carryExpiry ?? null);
      expect(switched.carryForwardEnabled).toBe(pol.carryForwardEnabled);
    }
  });

  it('the seed survives the column round trip the migration and the writers use', () => {
    for (const [, rules] of RULES) {
      const seed = validateTableCarry(tableCarryFromRules(rules));
      expect(tableCarryFromColumns(tableCarryColumns(seed))).toEqual(seed);
    }
    expect(tableCarryColumns(null).carryMethod).toBeNull();
    expect(tableCarryFromColumns({ carryMethod: null })).toBeNull();
  });
});

describe('a32e894e Stage 2 · one switch, from the next leave year only', () => {
  const b = band();
  const carry: TableCarry = { method: 'fixed', days: 2, percent: null, expiryMode: 'date', expiryMonths: null, expiryMonth: null, expiryDay: null };
  registerTableCarry([b], carry);
  const rules: LeaveTypeRules = { carryForwardMax: 8, carryForwardEnabled: true };
  const pol = typePolicy(b, rules)!;

  it('an unswitched type gets the very same policy object back, so its posted carry is byte-identical', () => {
    expect(carryPolicyForOpening(pol, b, { carryByTableFromYear: null }, '2027-01-01')).toBe(pol);
    expect(carryPolicyForOpening(pol, b, {}, '2030-01-01')).toBe(pol);
    expect(carryPolicyForOpening(pol, b, undefined, '2030-01-01')).toBe(pol);
  });

  it('a switched type reads its table only from the switch year; earlier openings keep the type\'s carry', () => {
    expect(carryPolicyForOpening(pol, b, { carryByTableFromYear: 2027 }, '2026-12-31')).toBe(pol);
    expect(carryByTableApplies({ carryByTableFromYear: 2027 }, '2026-01-01')).toBe(false);
    expect(carryByTableApplies({ carryByTableFromYear: 2027 }, '2027-01-01')).toBe(true);
    const switched = carryPolicyForOpening(pol, b, { carryByTableFromYear: 2027 }, '2027-01-01');
    expect(resolveCarryAllowance(pol, 10)).toBe(8);
    expect(resolveCarryAllowance(switched, 10)).toBe(2);
  });

  it('a band from no table (or a null policy) is left alone', () => {
    const orphan = band();
    expect(tableCarryOfBand(orphan)).toBeNull();
    const p = typePolicy(orphan, rules)!;
    expect(carryPolicyForOpening(p, orphan, { carryByTableFromYear: 2020 }, '2027-01-01')).toBe(p);
    expect(carryPolicyForOpening(null, b, { carryByTableFromYear: 2020 }, '2027-01-01')).toBeNull();
  });

  it('two tables of one type carry differently, and changing one never touches the other', () => {
    const exec = band({ fromYears: 0 });
    const staff = band({ fromYears: 0 });
    registerTableCarry([exec], { ...carry, method: 'percent', percent: 50, days: 10 });
    registerTableCarry([staff], { ...carry, method: 'none', days: null });
    const sw = { carryByTableFromYear: 2027 };
    const execPol = carryPolicyForOpening(typePolicy(exec, rules)!, exec, sw, '2027-01-01');
    const staffPol = carryPolicyForOpening(typePolicy(staff, rules)!, staff, sw, '2027-01-01');
    expect(resolveCarryAllowance(execPol, 30)).toBe(10);
    expect(resolveCarryAllowance(execPol, 8)).toBe(4);
    expect(resolveCarryAllowance(staffPol, 30)).toBe(0);
    registerTableCarry([staff], { ...carry, days: 3 });
    expect(resolveCarryAllowance(carryPolicyForOpening(typePolicy(exec, rules)!, exec, sw, '2027-01-01'), 30)).toBe(10);
    expect(resolveCarryAllowance(carryPolicyForOpening(typePolicy(staff, rules)!, staff, sw, '2027-01-01'), 30)).toBe(3);
  });

  it('a range\'s own Carry Forward Days and expiry outrank the table figure (Fixed Days per service range)', () => {
    const ranged = band({ carryForwardDays: 6, carryForwardExpiryMonth: 6, carryForwardExpiryDay: 30 });
    const p = tableCarryPolicy({ ...carry, days: 2, expiryMode: 'months', expiryMonths: 3 }, ranged);
    expect(p.carryMax).toBe(6);
    expect(p.carryExpiry).toEqual({ month: 6, day: 30 });
    expect(tableCarryPolicy({ ...carry, method: 'percent', percent: 0 }, band()).carryForwardEnabled).toBe(false);
  });
});

describe('a32e894e Stage 2 · the table form', () => {
  const form = (fields: Record<string, string>) => (name: string) => fields[name] ?? null;

  it('reads nothing without its marker, so a form without the section keeps the table\'s carry', () => {
    expect(tableCarryFromForm(form({ carryMethod: 'fixed', carryDays: '3' }))).toBeUndefined();
  });

  it('reads each method and expiry shape, and the validator normalises them', () => {
    expect(validateTableCarry(tableCarryFromForm(form({ tableCarry: '1', carryMethod: 'none', carryDays: '9', carryExpiryMode: 'date' }))!))
      .toEqual({ method: 'none', days: null, percent: null, expiryMode: 'date', expiryMonths: null, expiryMonth: null, expiryDay: null });
    expect(validateTableCarry(tableCarryFromForm(form({ tableCarry: '1', carryMethod: 'percent', carryPercent: '40', carryDays: '', carryExpiryMode: 'months', carryExpiryMonths: '3' }))!))
      .toEqual({ method: 'percent', days: null, percent: 40, expiryMode: 'months', expiryMonths: 3, expiryMonth: null, expiryDay: null });
    expect(validateTableCarry(tableCarryFromForm(form({ tableCarry: '1', carryMethod: 'fixed', carryDays: '5.5', carryExpiryMode: 'date', carryExpiryMonth: '3', carryExpiryDay: '31' }))!))
      .toEqual({ method: 'fixed', days: 5.5, percent: null, expiryMode: 'date', expiryMonths: null, expiryMonth: 3, expiryDay: 31 });
  });

  it.each([
    ['no method', { tableCarry: '1', carryMethod: '' }],
    ['days not a number', { tableCarry: '1', carryMethod: 'fixed', carryDays: 'abc' }],
    ['days above 999', { tableCarry: '1', carryMethod: 'fixed', carryDays: '1000' }],
    ['days not in half steps', { tableCarry: '1', carryMethod: 'fixed', carryDays: '1.3' }],
    ['percentage missing', { tableCarry: '1', carryMethod: 'percent' }],
    ['percentage above 100', { tableCarry: '1', carryMethod: 'percent', carryPercent: '101' }],
    ['months out of range', { tableCarry: '1', carryMethod: 'fixed', carryDays: '2', carryExpiryMode: 'months', carryExpiryMonths: '13' }],
    ['not a real day', { tableCarry: '1', carryMethod: 'fixed', carryDays: '2', carryExpiryMode: 'date', carryExpiryMonth: '2', carryExpiryDay: '30' }],
  ])('refuses %s', (_label, fields) => {
    expect(() => validateTableCarry(tableCarryFromForm(form(fields as Record<string, string>))!)).toThrow();
  });

  it('summarises each setting in the words the screen uses', () => {
    expect(tableCarrySummary(null).key).toBe('carryUnset');
    expect(tableCarrySummary({ ...tableCarryFromRules(null) }).key).toBe('carryFixedRanges');
    expect(tableCarrySummary(tableCarryFromRules({ carryForwardMax: 5 }))).toEqual({ key: 'carryFixed', days: 5 });
    expect(tableCarrySummary(tableCarryFromRules({ carryForwardPercent: 50, carryForwardMax: 4 }))).toEqual({ key: 'carryPercentCapped', percent: 50, days: 4 });
    expect(tableCarryExpirySummary(tableCarryFromRules({ carryForwardMax: 6, carryForwardExpiryMode: 'months', carryForwardExpiryMonths: 3 })))
      .toEqual({ key: 'expiryMonths', months: 3 });
  });

  // 10581fd1 — a draft that says "Same as the leave type" is compared with the leave type's settings by this, on the page and on the server.
  it('calls two settings the same when they carry the same, whatever is stored for a choice that is not made', () => {
    const fixed: TableCarry = { method: 'fixed', days: 5, percent: null, expiryMode: 'months', expiryMonths: 3, expiryMonth: null, expiryDay: null };
    const none: TableCarry = { ...fixed, method: 'none' };
    const same: [TableCarry | null, TableCarry | null][] = [
      [null, null], [fixed, { ...fixed }], [fixed, { ...fixed, percent: 50 }], [fixed, { ...fixed, expiryMonth: 3, expiryDay: 31 }],
      [none, { ...none, days: 0, expiryMode: 'date', expiryMonths: null }],
    ];
    const other: [TableCarry | null, TableCarry | null][] = [
      [null, fixed], [fixed, null], [fixed, none], [fixed, { ...fixed, days: 7 }], [fixed, { ...fixed, days: null }], [fixed, { ...fixed, expiryMonths: 6 }],
      [fixed, { ...fixed, expiryMode: 'date' }], [fixed, { ...fixed, expiryMode: 'date', expiryMonth: 3, expiryDay: 31 }],
      [{ ...fixed, method: 'percent', percent: 50 }, { ...fixed, method: 'percent', percent: 40 }],
    ];
    expect(same.map(([a, b]) => sameTableCarry(a, b))).toEqual(same.map(() => true));
    expect(other.map(([a, b]) => sameTableCarry(a, b))).toEqual(other.map(() => false));
  });
});

describe('a32e894e Stage 3 · the unpaid-leave pay item is a label on the same amount', () => {
  const items = [
    { payItemId: 'p1', code: 'D100', name: 'Fictional Unpaid Leave', days: 2 },
    { payItemId: 'p2', code: 'D200', name: 'Fictional Study Leave', days: 1 },
  ];

  it('splits the computed amount by days; when every day is named the parts add up to the amount exactly', () => {
    const parts = unpaidLeavePayItemParts(100, 3, items);
    expect(parts.map((p) => p.amount)).toEqual([66.67, 33.33]);
    expect(parts.reduce((a, p) => a + p.amount, 0)).toBeCloseTo(100, 10);
  });

  it('leaves unnamed days to the plain "Unpaid leave" row, and no item means no parts at all', () => {
    expect(unpaidLeavePayItemParts(100, 4, items).reduce((a, p) => a + p.amount, 0)).toBeCloseTo(75, 10);
    expect(unpaidLeavePayItemParts(100, 3, [])).toEqual([]);
    expect(unpaidLeavePayItemParts(0, 3, items)).toEqual([]);
  });

  it('the payslip rows read the parts back, and the line total never changes', () => {
    const parts = unpaidLeavePayItemParts(120, 4, items);
    const named = payslipAbsenceLines({ unpaidLeave: { days: 4, amount: 120, parts } }, 120);
    const plain = payslipAbsenceLines({ unpaidLeave: { days: 4, amount: 120 } }, 120);
    expect(named.unpaidLeave!.amount).toBe(plain.unpaidLeave!.amount);
    expect(named.residual).toBe(plain.residual);
    const rows = unpaidLeaveRows(named.unpaidLeave!);
    expect(rows.map((r) => r.payItem?.code ?? null)).toEqual(['D100', 'D200', null]);
    expect(rows.reduce((a, r) => a + r.amount, 0)).toBeCloseTo(120, 10);
    expect(unpaidLeaveRows(plain.unpaidLeave!)).toEqual([{ payItem: null, days: 4, amount: 120 }]);
  });

  it('refuses parts that claim more than the line (the slip keeps its plain row)', () => {
    const line = payslipAbsenceLines({ unpaidLeave: { days: 1, amount: 50, parts: [{ payItemId: 'p1', code: 'D100', name: 'X', days: 1, amount: 80 }] } }, 50);
    expect(line.unpaidLeave!.parts).toBeUndefined();
  });
});

describe('a32e894e · the operator comparison prints counts and anonymised examples only', () => {
  it('names no person', () => {
    const lines = tableCarryComparisonLines({
      leaveTypeId: '00000000-0000-4000-8000-000000000001', asOf: '2026-12-21', employees: 3, noTable: 1, fromYear: null, confirmedAt: null, nextYear: 2027,
      tables: [{ lineageId: 'l1', tableName: 'Fictional Staff', carry: null, employees: 2, same: 1, more: 1, less: 0, expiryDiffers: 0, typeCarryDays: 5, tableCarryDays: 7,
        examples: [{ serviceYears: 3, balance: 9, typeCarry: 5, tableCarry: 7 }] }],
    });
    expect(lines.join('\n')).toContain('Fictional Staff: 2 employee(s); same 1, more 1, less 0');
    expect(lines.join('\n')).toContain('example 1: 3 service year(s), balance 9');
    expect(lines.join('\n')).not.toMatch(/employment|person|[0-9a-f]{8}-[0-9a-f]{4}-/i);
  });
});

describe('a32e894e Stage 3 · payroll learning classifies a slip the same with and without a named pay item', () => {
  it('skips a label-only unpaid-leave stamp; counts a stamp the absence switch made, with or without parts', async () => {
    const { isPartMonth } = await import('../core/payroll-learning/history');
    const parts = [{ payItemId: '00000000-0000-4000-8000-000000000001', code: 'DUPL', name: 'Fictional unpaid', days: 2, amount: 300 }];
    // Absence switch off: no item ⇒ no stamp; item ⇒ a label-only stamp. Both read as a full month.
    expect(isPartMonth({})).toBe(false);
    expect(isPartMonth({ unpaidLeave: { days: 2, amount: 300, parts, labelOnly: true } })).toBe(false);
    // Absence switch on: the stamp is there either way, and both read as part-month.
    expect(isPartMonth({ unpaidLeave: { days: 2, amount: 300 } })).toBe(true);
    expect(isPartMonth({ unpaidLeave: { days: 2, amount: 300, parts } })).toBe(true);
    // A label-only stamp never hides the other signals.
    expect(isPartMonth({ unpaidLeave: { days: 2, amount: 300, parts, labelOnly: true }, absent: { days: 1, amount: 100 } })).toBe(true);
    expect(isPartMonth({ unpaidLeave: { days: 2, amount: 300, parts, labelOnly: true }, reportContext: { proration: { factor: 0.5 } } })).toBe(true);
  });
});
