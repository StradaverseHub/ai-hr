/**
 * Board 29246f3d stage 2, plan point 5: what HR touched in several companies, worked out without a screen or a database
 * (lib/replacement-credit-companies.ts and the `?company=` of the page, lib/company-filter.ts).
 *
 *  - only a setting HR touched is ever among the changes, and a box typed back to the common value is not touched;
 *  - the changes are judged in each company: one whose own half day is longer than the new full day is named;
 *  - a day or a month of a fixed date goes with the other half, and a new unit with the number shown beside it;
 *  - the lines of the confirmation hold every company with the value it has now.
 * Names are examples only.
 */
import { describe, expect, it } from 'vitest';
import { companiesQuery, resolveCompaniesFilter } from '../lib/company-filter';
import {
  commonReplacementCreditValue,
  countReplacementCreditTouched,
  effectiveReplacementCreditTouched,
  readReplacementCreditTouched,
  withReplacementCreditChanges,
  type ReplacementCreditCompanySettings,
  type ReplacementCreditTouched,
} from '../lib/replacement-credit-companies';
import { REPLACEMENT_CREDIT_SETTING_NAMES, type ReplacementCreditSettings } from '../lib/replacement-credit-settings';

const SETTINGS: ReplacementCreditSettings = {
  accrualBasis: 'hours_worked', extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 30, extendedGraceMinutes: 10,
  allowFirstScheduleEligible: false, expiryBasis: 'approval_date', expiryUnit: 'months', expiryDays: 90, expiryMonths: 3, expiryFixedDay: null, expiryFixedMonth: null, onExpiry: 'lapse',
  employeeRequestEnabled: true,
};
const group = (...over: Partial<ReplacementCreditSettings>[]): ReplacementCreditCompanySettings[] =>
  over.map((o, i) => ({ id: `c${i + 1}`, name: ['Cendana', 'Meranti', 'Seraya', 'Jati'][i], version: `v${i + 1}`, settings: { ...SETTINGS, ...o } }));
const read = (companies: ReplacementCreditCompanySettings[], touched: ReplacementCreditTouched) => {
  const r = readReplacementCreditTouched(companies, touched);
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return r;
};

describe('the companies in the address', () => {
  const ids = ['a', 'b', 'c'];
  it('opens every known id once, in the order of the list; leaves out the rest; with none left, the first', () => {
    expect(resolveCompaniesFilter(['c', 'a', 'c', 'elsewhere'], ids)).toEqual(['a', 'c']);
    expect(resolveCompaniesFilter('b', ids)).toEqual(['b']);
    for (const none of [undefined, '', 'elsewhere', ['elsewhere', 'gone']]) expect(resolveCompaniesFilter(none, ids)).toEqual(['a']);
    expect(resolveCompaniesFilter(['a'], [])).toEqual([]);
  });
  it('is written the way it is read, short when every company is ticked', () => {
    const params = (query: string) => new URLSearchParams(query).getAll('company');
    for (const chosen of [['a'], ['a', 'c'], ids]) expect(resolveCompaniesFilter(params(companiesQuery(chosen, ids.length)), ids)).toEqual(chosen);
    expect(companiesQuery(ids, 3)).toBe('company=all');
    expect(companiesQuery(['a'], 1), 'one company is always named').toBe('company=a');
  });
});

describe('what HR touched', () => {
  it('a value is common only when every company has it, as its box shows it', () => {
    const companies = group({ extendedBreakMinutes: 0, extendedGraceMinutes: 45 }, { extendedBreakMinutes: 60, extendedGraceMinutes: 45 });
    expect(commonReplacementCreditValue(companies, 'extendedBreakMinutes')).toBeUndefined();
    expect(commonReplacementCreditValue(companies, 'extendedGraceMinutes')).toBe('0.75');
    expect(commonReplacementCreditValue(companies, 'extendedHoursEnabled')).toBe(true);
  });

  it('one setting changed is the only one sent; everything else of each company stays its own', () => {
    const companies = group({ extendedBreakMinutes: 0, extendedHalfDayMinutes: 239 }, { extendedBreakMinutes: 60, onExpiry: 'convert_to_pay' }, { extendedBreakMinutes: 0, expiryUnit: 'days', expiryDays: 45 });
    const r = read(companies, { extendedBreakMinutes: '0.5' });
    expect(r.changes).toEqual({ extendedBreakMinutes: 30 });
    expect(r.plan).toEqual([{ field: 'extendedBreakMinutes', to: 30, companies: [{ id: 'c1', name: 'Cendana', from: 0 }, { id: 'c2', name: 'Meranti', from: 60 }, { id: 'c3', name: 'Seraya', from: 0 }] }]);
    for (const c of companies) expect(withReplacementCreditChanges(c.settings, r.changes)).toEqual({ ...c.settings, extendedBreakMinutes: 30 });
  });

  it('a box typed back to the value they all have is not a change, and one set to what only some of them have is', () => {
    const companies = group({ extendedBreakMinutes: 0 }, { extendedBreakMinutes: 60 });
    expect(effectiveReplacementCreditTouched(companies, { extendedGraceMinutes: '0.17', onExpiry: 'lapse', extendedFullDayMinutes: '8.0' })).toEqual({});
    const sent = effectiveReplacementCreditTouched(companies, { extendedBreakMinutes: '1' });
    expect([sent, countReplacementCreditTouched(sent)]).toEqual([{ extendedBreakMinutes: '1' }, 1]);
    expect(read(companies, { extendedBreakMinutes: '1' }).plan[0].companies.map((c) => c.from)).toEqual([0, 60]);
  });

  it('is judged in each company: the ones it does not suit are named, and none is when it suits no company', () => {
    const companies = group({}, { extendedHalfDayMinutes: 420 }, {});
    expect(readReplacementCreditTouched(companies, { extendedFullDayMinutes: '7' })).toEqual({ ok: false, problems: [{ field: 'extendedFullDayMinutes', code: 'order' }], companies: ['Meranti'] });
    expect(readReplacementCreditTouched(companies, { extendedFullDayMinutes: '30' })).toEqual({ ok: false, problems: [{ field: 'extendedFullDayMinutes', code: 'range' }], companies: [] });
    expect(readReplacementCreditTouched(companies, { extendedBreakMinutes: '1.234' })).toEqual({ ok: false, problems: [{ field: 'extendedBreakMinutes', code: 'hours' }], companies: [] });
  });

  it('a new unit takes the number on screen with it, and asks for one where the companies store different ones', () => {
    const companies = group({ expiryDays: 90 }, { expiryDays: 60, expiryUnit: 'days' });
    expect(readReplacementCreditTouched(companies, { expiryUnit: 'days' })).toEqual({ ok: false, problems: [{ field: 'expiryDays', code: 'range' }], companies: [] });
    const r = read(companies, { expiryUnit: 'days', expiryDays: '60' });
    expect(r.changes).toEqual({ expiryUnit: 'days', expiryDays: 60 });
    expect(r.plan, 'a company that counted in months had no number of days').toEqual([
      { field: 'expiryUnit', to: 'days', companies: [{ id: 'c1', name: 'Cendana', from: 'months' }, { id: 'c2', name: 'Meranti', from: 'days' }] },
      { field: 'expiryDays', to: 60, companies: [{ id: 'c1', name: 'Cendana', from: null }, { id: 'c2', name: 'Meranti', from: 60 }] },
    ]);
    // The number they share is on screen, so it goes with the unit.
    expect(read(group({ expiryUnit: 'days' }, {}), { expiryUnit: 'months' }).changes).toEqual({ expiryUnit: 'months', expiryMonths: 3 });
    // The number of a unit nobody chose is not on screen, so it is not sent.
    expect(effectiveReplacementCreditTouched(group({}, {}), { expiryDays: '10' })).toEqual({});
  });

  it('a fixed date is one setting: its day and month go together, or the save is refused', () => {
    const fixed = (day: number, month: number) => ({ expiryUnit: 'fixed_date', expiryFixedDay: day, expiryFixedMonth: month }) as const;
    const june = group(fixed(30, 6), fixed(15, 6));
    expect(read(june, { expiryFixedDay: 10 }).changes).toEqual({ expiryFixedDay: 10, expiryFixedMonth: 6 });
    const apart = group(fixed(30, 6), fixed(15, 9));
    expect(readReplacementCreditTouched(apart, { expiryFixedDay: 10 })).toEqual({ ok: false, problems: [{ field: 'expiryFixedMonth', code: 'date' }], companies: [] });
    const r = read(apart, { expiryFixedDay: 31, expiryFixedMonth: 12 });
    expect(r.plan).toEqual([{ field: 'expiryFixedDate', to: '12-31', companies: [{ id: 'c1', name: 'Cendana', from: '6-30' }, { id: 'c2', name: 'Meranti', from: '9-15' }] }]);
    expect(countReplacementCreditTouched(effectiveReplacementCreditTouched(apart, { expiryFixedDay: 31, expiryFixedMonth: 12 }))).toBe(1);
    expect(countReplacementCreditTouched(effectiveReplacementCreditTouched(group({}, {}), { expiryUnit: 'fixed_date', expiryFixedDay: 31, expiryFixedMonth: 12 }))).toBe(1);
    expect(withReplacementCreditChanges(june[0].settings, { expiryUnit: 'months' }), 'leaving the unit leaves the date').toEqual({ ...june[0].settings, expiryUnit: 'months', expiryFixedDay: null, expiryFixedMonth: null });
  });

  it('every setting of the page can be changed for several companies, and reaches that setting only', () => {
    const edits: ReplacementCreditTouched = {
      accrualBasis: 'premium_equivalent', extendedHoursEnabled: false, extendedHalfDayMinutes: '3.5', extendedFullDayMinutes: '9', extendedBreakMinutes: '1', extendedGraceMinutes: '0',
      allowFirstScheduleEligible: true, expiryBasis: 'worked_date', expiryMonths: '6', onExpiry: 'convert_to_pay', employeeRequestEnabled: false,
    };
    const companies = group({}, { expiryDays: 60, extendedBreakMinutes: 15 });
    for (const name of Object.keys(edits) as (keyof ReplacementCreditTouched)[]) {
      const { changes, plan } = read(companies, { [name]: edits[name] });
      expect(Object.keys(changes), name).toEqual([name]);
      expect(plan.map((l) => l.field), name).toEqual([name]);
    }
    expect([...Object.keys(edits), 'expiryUnit', 'expiryDays', 'expiryFixedDay', 'expiryFixedMonth'].sort(), 'none forgotten').toEqual([...REPLACEMENT_CREDIT_SETTING_NAMES].sort());
  });
});
