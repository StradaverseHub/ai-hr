/**
 * Board 4a310717 — the warnings about entitlement tables on Review & Activate (app/admin/leave-config/policy/review-health.ts)
 * come from the one health derivation, `leaveTypeConfigHealth` (lib/leave-config-health.ts), and from nothing else.
 *
 *   · a selection that ended or ends soon, a table nobody is selected for, job grades without a table and a maximum balance
 *     of 0 are each shown once, by name, and with the day where a day matters;
 *   · nothing is shown twice: what the page's own checks say is left to them;
 *   · no false warning beside a table that reaches everybody: the only table, or the default one;
 *   · Replacement Leave that follows RL Credit shows only its own;
 *   · every code has its words, in six languages, with the names in them.
 *
 * Pure rules, no database: test/leave-review-activate-4a310717.test.ts reads the rows and makes the leave type active. All
 * names are invented.
 */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { reviewHealthWarnings } from '../app/admin/leave-config/policy/review-health';
import { addDaysIso, leaveTypeConfigHealth, type HealthLeaveType, type HealthRule, type HealthTemplate, type LeaveConfigFinding } from '../lib/leave-config-health';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';

const TODAY = '2026-08-19';
const ENDED = '2026-08-13';
const type = (over: Partial<HealthLeaveType> = {}): HealthLeaveType => ({
  id: 'fictional', name: 'Fictional Study Leave', accrualMethod: 'grant_on_hire_prorated', accrualUnconfigured: false, daysFromLeaveCreditOnly: false,
  defaultEntitlementTemplateLineageId: null, archived: true, earnedMethodNotAnnualLeave: false, ...over,
});
const table = (id: string, over: Partial<HealthTemplate> = {}): HealthTemplate => ({
  lineageId: id, leaveTypeId: 'fictional', name: `Fictional Table ${id}`, validFrom: '2026-01-01', validTo: null, serviceBands: [{ days: 10, maxBalanceDays: null }], ...over,
});
const selection = (id: string, to: string, over: Partial<HealthRule> = {}): HealthRule => ({
  lineageId: id, name: `Fictional ${id}`, templateLineageId: to, validFrom: '2026-01-01', validTo: null, criteria: {}, ...over,
});
const GRADES = [{ id: 'g1', name: 'Fictional Grade 1' }, { id: 'g2', name: 'Fictional Grade 2' }];
type SetUp = { type?: Partial<HealthLeaveType>; tables?: HealthTemplate[]; selections?: HealthRule[] };
const derive = (p: SetUp) => leaveTypeConfigHealth({ leaveType: type(p.type), templates: p.tables ?? [], rules: p.selections ?? [], grades: GRADES, today: TODAY });
const warnings = (p: SetUp, tableMaximumsUsed = true) => reviewHealthWarnings(derive(p), { tableMaximumsUsed });
const codes = (list: ReturnType<typeof warnings>) => list.map((w) => w.code);

/** A leave type with everything the strip on Leave Policy warned about. */
const everything = {
  tables: [table('A', { serviceBands: [{ days: 10, maxBalanceDays: 0 }] }), table('B')],
  selections: [
    selection('Executives', 'A', { criteria: { gradeIds: ['g1'] }, validTo: addDaysIso(TODAY, 20) }),
    selection('Everyone', 'A', { validTo: ENDED }),
  ],
};

describe('the warnings Leave Policy showed above its tables', () => {
  it('names the table, the selection, the grade and the day, for an inactive and an active leave type alike', () => {
    const inactive = warnings(everything);
    expect(inactive).toEqual([
      { code: 'table_without_rule', about: [{ name: 'Fictional Table B' }] },
      { code: 'rule_expired', about: [{ name: 'Fictional Everyone', from: ENDED }] },
      { code: 'rule_expiring', about: [{ name: 'Fictional Executives', from: '2026-09-08' }] },
      { code: 'grades_without_table', about: [{ name: 'Fictional Grade 2' }] },
      { code: 'max_balance_zero', about: [{ name: 'Fictional Table A' }] },
    ]);
    expect(warnings({ ...everything, type: { archived: false } })).toEqual(inactive);
  });

  it('a whole leave type left without a selection: the reason and the ended selection, and each table named once', () => {
    // The state that read 0.00 for everybody: one selection, ended.
    const list = warnings({ tables: [table('A'), table('B')], selections: [selection('Everyone', 'A', { validTo: ENDED })] });
    expect(list).toEqual([
      { code: 'no_rule_in_force', about: [{ name: 'Fictional Table A' }, { name: 'Fictional Table B' }] },
      { code: 'rule_expired', about: [{ name: 'Fictional Everyone', from: ENDED }] },
    ]);
  });

  it('says nothing about a healthy leave type', () => {
    expect(warnings({ tables: [table('A'), table('B')], selections: [selection('One', 'A', { criteria: { gradeIds: ['g1'] } }), selection('Two', 'B', { criteria: { gradeIds: ['g2'] } })] })).toEqual([]);
  });
});

describe('no false warning beside a table that reaches everybody', () => {
  it('the only table needs no selection; a second one ends that', () => {
    expect(warnings({ tables: [table('A')] })).toEqual([]);
    expect(warnings({ tables: [table('A'), table('B')] })).toEqual([{ code: 'no_rule_in_force', about: [{ name: 'Fictional Table A' }, { name: 'Fictional Table B' }] }]);
    // A stopped table is not counted, so the other one is still the only one.
    expect(warnings({ tables: [table('A'), table('B', { validTo: ENDED })] })).toEqual([]);
  });

  it('the default table is never "nobody is selected"; another table without a selection is, and no job grade is left out', () => {
    const withDefault = { type: { defaultEntitlementTemplateLineageId: 'A' }, tables: [table('A'), table('B')] };
    expect(warnings(withDefault)).toEqual([{ code: 'table_without_rule', about: [{ name: 'Fictional Table B' }] }]);
    expect(warnings({ ...withDefault, selections: [selection('One', 'B', { criteria: { gradeIds: ['g1'] } })] })).toEqual([]);
    // A default table that was stopped reaches nobody.
    expect(codes(warnings({ ...withDefault, tables: [table('A', { validTo: ENDED }), table('B'), table('C')] }))).toEqual(['no_rule_in_force']);
  });

  it('a maximum balance of 0 is reported only while the engine reads the tables\' maximum', () => {
    expect(codes(warnings(everything, false))).toEqual(['table_without_rule', 'rule_expired', 'rule_expiring', 'grades_without_table']);
  });
});

describe('nothing is said twice', () => {
  it('leaves to the page\'s own checks what they say: no table, employees in two tables, the earning method', () => {
    const said: [LeaveConfigFinding, SetUp][] = [
      ['no_entitlement_table', {}],
      ['no_earning_method', { type: { accrualUnconfigured: true }, tables: [table('A')] }],
      ['earned_method_not_annual_leave', { type: { earnedMethodNotAnnualLeave: true }, tables: [table('A')] }],
      ['employees_in_several_tables', { type: { employeesInSeveralTables: 2 }, tables: [table('A')] }],
    ];
    for (const [code, setUp] of said) {
      expect(derive(setUp).findings, `${code} is derived`).toEqual([code]);
      expect(warnings(setUp), code).toEqual([]);
    }
  });

  it('Replacement Leave shows only what applies to it', () => {
    const credit = { daysFromLeaveCreditOnly: true, accrualMethod: null, accrualUnconfigured: true };
    // It needs no table, and an ended selection of a table it no longer has means nothing to it.
    expect(warnings({ type: { ...credit, followsReplacementCredit: true, noCompanyUsesReplacementCredit: false }, tables: [table('A', { validTo: ENDED })], selections: [selection('Everyone', 'A', { validTo: ENDED })] })).toEqual([]);
    expect(warnings({ type: { ...credit, followsReplacementCredit: true, noCompanyUsesReplacementCredit: true } })).toEqual([{ code: 'no_company_uses_replacement_credit', about: [] }]);
    // Not following yet, with a table still giving days.
    expect(warnings({ ...everything, type: credit })).toEqual([{ code: 'replacement_leave_has_entitlement_table', about: [{ name: 'Fictional Table A' }, { name: 'Fictional Table B' }] }]);
  });
});

describe('the words', () => {
  const SHOWN = ['no_rule_in_force', 'table_without_rule', 'rule_expired', 'rule_expiring', 'grades_without_table', 'max_balance_zero',
    'replacement_leave_has_entitlement_table', 'no_company_uses_replacement_credit'] as const;

  it.each(Object.entries({ en, ms, ta, th, vi, zh }))('%s: a title and a text for every code, with the names in the text', (locale, messages) => {
    const review = messages.admin.leaveConfigTypes.review;
    expect(Object.keys(review.healthTitle).sort()).toEqual([...SHOWN].sort());
    expect(Object.keys(review.healthText).sort()).toEqual([...SHOWN].sort());
    const failures: string[] = [];
    const t = createTranslator({ locale, messages: messages as typeof en, namespace: 'admin.leaveConfigTypes.review', onError: (e) => failures.push(String(e)) });
    for (const code of SHOWN) {
      expect(t(`healthTitle.${code}`).trim(), code).toBeTruthy();
      for (const names of [['Fictional A'], ['Fictional A', 'Fictional B']]) {
        const text = t(`healthText.${code}`, { count: names.length, names: names.join(', ') });
        expect(text, code).not.toMatch(/[{}]/);
        if (code !== 'no_company_uses_replacement_credit') expect(text, code).toContain(names.join(', '));
      }
    }
    expect(failures).toEqual([]);
  });

  it('English says one table and several tables differently', () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'admin.leaveConfigTypes.review' });
    expect(t('healthText.table_without_rule', { count: 1, names: 'Fictional A' })).toBe('Nobody receives this table today: Fictional A. Select eligible employees, or stop the table if it is not needed.');
    expect(t('healthText.table_without_rule', { count: 2, names: 'Fictional A, Fictional B' })).toBe('Nobody receives these tables today: Fictional A, Fictional B. Select eligible employees, or stop the tables if they are not needed.');
  });
});
