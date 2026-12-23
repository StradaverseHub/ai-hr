/**
 * 07fa93d7, stage 2 — THE TP1 AND TP3 FORMS BY ASSESSMENT YEAR. No database.
 *
 * The figures below are written out by hand from LHDN's own forms (TP1 and TP3 (1/2027), Bahasa Malaysia and English,
 * read with the 2027 specification and the TP1 explanatory notes; docs/architecture/STATUTORY-SOURCES.md §9), not read
 * from the pack, so a wrong transcription fails here.
 *
 * The rule under test: an item code (`c7`) means nothing without its form. 2026's C7 is breastfeeding equipment with a
 * limit of RM1,000 and 2027's C7 is childcare with a limit of RM3,000, so nothing may read one with the other's list.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { tp1CatalogueFor, tp1CatalogueOf, tp1CountForYear, type Tp1CountableRow } from '../core/tax-relief';
import {
  deriveAccumulatorSeed, prepareTp3, tp3CatalogueFor, tp3CatalogueOf, tp3EpfReliefCap, tp3LineNumber, tp3OtherForm, tp3SectionDHasMoney, TP3_TEXT_LIMITS, Tp3Error,
} from '../core/tp3';
import { readTp1FormInput } from '../lib/tp1-form-input';
import { amountField, readTp3FormInput, subField } from '../lib/tp3-form-input';
import {
  readTp3ImportRow, resolveTp3ImportHeader, tp3HeadingToken, tp3ImportColumns, tp3ImportFileName, tp3ImportHeaderYear, type Tp3ImportCatalogue,
} from '../lib/tp3-import-columns';
import { buildTp3ImportWorkbook, type Tp3WorkbookCopy } from '../lib/tp3-import-workbook';
import { parseCsv } from '../lib/csv';
import { workbookToCsvText } from '../lib/spreadsheet';
import { requirePackFor } from '../localization/registry';
import {
  MY_LP_OPTIONAL_DEDUCTION_CODES, MY_LP_OPTIONAL_DEDUCTION_CODES_2027, MY_TP1_2026_ITEMS, MY_TP1_2026_REBATES, MY_TP1_2027_ITEMS, MY_TP3_2026_SECTION_C,
  myTaxYearFigures, pcbExemptionCodesFor, pcbExemptionCodeSince,
} from '../localization/my/statutory-tables';

vi.setConfig({ testTimeout: 30_000 });

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
type Item = { label: string; sub?: Record<string, string> };
const catalogueOf = (locale: string) => JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${locale}.json`), 'utf8')).taxRelief as {
  items: Record<string, Item>; items2027: Record<string, Item>; rebates: Record<string, Item>; frequency: Record<string, string>;
};
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** TP1 (1/2027), Section C: the annual limit, then each lettered line with its own "Limited RM…", null when it has none. */
const TP1_2027: Record<string, [limit: number | null, sub?: Record<string, number | null>]> = {
  c1: [8_000, { a: null, b: null, c: 1_000 }],
  c2: [6_000],
  c3: [7_000, { a: null, b: 3_000, c: 2_000 }],
  c4: [10_000, { a: null, b: null, c: 1_000, d: 1_000, e: 1_000, f: 3_000, g: 1_000, h: 10_000 }],
  c5: [2_500, { a: null, b: null, c: null, d: null }],
  c6: [1_000, { a: null, b: null, c: null, d: null, e: 300 }],
  c7: [3_000],
  c8: [8_000],
  c9: [4_000],
  c10: [7_000, { a: 4_000, b: 3_000 }],
  c11: [3_000],
  c12: [4_000],
  c13: [500, { a: 350, b: 150 }],
  c14: [2_500],
  c15: [null, { a: 7_000, b: 5_000 }],
  c16: [1_000],
};

describe('07fa93d7 · the 2027 list', () => {
  it('has LHDN’s 16 items in the form’s order, with every limit the form prints', () => {
    const drawn = Object.fromEntries(MY_TP1_2027_ITEMS.map((item) => [item.code,
      item.subItems.length ? [item.limit, Object.fromEntries(item.subItems.map((sub) => [sub.code, sub.limit]))] : [item.limit]]));
    expect(drawn).toEqual(TP1_2027);
    expect(MY_TP1_2027_ITEMS.map((item) => item.code)).toEqual(Object.keys(TP1_2027));
    expect(MY_TP1_2027_ITEMS.filter((item) => item.perSubLimit).map((item) => item.code), 'only the home loan has a limit per line').toEqual(['c15']);
  });

  it('keeps the restrictions stated in words, on the lines they belong to in 2027', () => {
    const words = MY_TP1_2027_ITEMS.flatMap((item) => [
      ...(item.frequency ? [[item.code, item.frequency]] : []), ...item.subItems.filter((sub) => sub.frequency).map((sub) => [`${item.code}${sub.code}`, sub.frequency]),
    ]);
    expect(words).toEqual([['c4e', 'onceEveryTwoYears'], ['c14', 'compostingThreeYearsShredderCctvTwoYears']]);
    // Section D: zakat, then the Umrah departure levy, two claims in a lifetime. The same two lines as 2026.
    expect(tp1CatalogueFor(2027).rebates).toEqual(MY_TP1_2026_REBATES);
    expect(MY_TP1_2026_REBATES.map((item) => [item.code, item.limit, item.subItems.map((sub) => [sub.code, sub.limit, sub.frequency ?? null])]))
      .toEqual([['d1', null, [['a', null, null], ['b', null, 'twoClaimsLifetime']]]]);
  });

  it('is the 2026 list plus what LHDN changed: every item that only moved kept its limit', () => {
    const before = Object.fromEntries(MY_TP1_2026_ITEMS.map((item) => [item.code, item]));
    const moved = MY_TP1_2027_ITEMS.filter((item) => item.was).map((item) => [item.code, item.was]);
    expect(moved).toEqual([['c7', 'c8'], ['c8', 'c9'], ['c9', 'c10'], ['c10', 'c11'], ['c11', 'c12'], ['c12', 'c13'], ['c13', 'c14'], ['c14', 'c15'], ['c15', 'c16'], ['c16', 'c17']]);
    for (const item of MY_TP1_2027_ITEMS) expect(item.limitWas ?? item.limit, item.code).toBe(before[item.was ?? item.code].limit);
    // 2026's C7 is a lettered line of C4 now, with the limit it had.
    expect(MY_TP1_2027_ITEMS.find((item) => item.code === 'c4')!.subItems.find((sub) => sub.was === 'c7')).toMatchObject({ code: 'e', limit: before.c7.limit });
    expect(MY_TP1_2027_ITEMS.find((item) => item.code === 'c13')).toMatchObject({ limit: 500, limitWas: 350 });
  });

  it('leaves the 2026 forms exactly as they were', () => {
    expect(sha(MY_TP1_2026_ITEMS)).toBe('5ee8625909f17e41ae394fa86c259a31376a8fdc993d49e51e57c54a5a0c815a');
    expect(sha(MY_TP1_2026_REBATES)).toBe('b99bd14968669f508c56ea7c31b9406ccdfc32cbf8bc7918759536fdaff6b655');
    expect(sha(MY_TP3_2026_SECTION_C)).toBe('0d4eb71718586a4f3594ee2b7e5768b192583698f22acf04812f694d7ade2d3f');
    expect(tp1CatalogueFor(2026)).toMatchObject({ form: 'tp1-2026', edition: '1/2026', labels: 'items', formCode: 'PCB FORM /TP1 (1/2026)' });
    expect(tp3CatalogueFor(2026)).toMatchObject({ form: 'tp3-2026', edition: '1/2026', labels: 'items', formCode: 'PCB FORM /TP3 (1/2026)' });
  });

  it('TP3 Section D is the TP1’s own list in every year, and D-numbers follow its order', () => {
    for (const year of ['2026', '2027']) {
      const figures = myTaxYearFigures(year);
      expect(figures.tp3Catalogue.sectionD, year).toBe(figures.taxReliefCatalogue.items);
      expect(figures.tp3Catalogue.sectionC, year).toBe(MY_TP3_2026_SECTION_C);
      expect(figures.tp3Catalogue.maxEmployers).toBe(2);
    }
    const { sectionD } = tp3CatalogueFor(2027);
    // The English TP3 (1/2027) prints "C14" to "C16" for its last three lines; the Bahasa Malaysia one prints D14 to D16.
    expect(sectionD.slice(-3).map((item) => [item.code, tp3LineNumber(sectionD, item.code), item.limit])).toEqual([['c14', 14, 2_500], ['c15', 15, null], ['c16', 16, 1_000]]);
    expect(tp3LineNumber(sectionD, 'c17'), '2026’s seventeenth line is on no 2027 form').toBeNull();
  });
});

describe('07fa93d7 · the assessment year picks the form', () => {
  it.each([[2019, '2026'], [2025, '2026'], [2026, '2026'], [2027, '2027'], [2028, '2027'], [2031, '2027']])('%i uses the %s forms', (year, form) => {
    expect([tp1CatalogueFor(year).form, tp3CatalogueFor(year).form]).toEqual([`tp1-${form}`, `tp3-${form}`]);
  });

  it('a stored row is read on the form it names, whatever year it is for', () => {
    expect(tp1CatalogueOf({ form: 'tp1-2026', items: {} } as never)!.items).toEqual(MY_TP1_2026_ITEMS);
    expect(tp1CatalogueOf({ form: 'tp1-2027', items: {} } as never)!.items).toEqual(MY_TP1_2027_ITEMS);
    expect(tp1CatalogueOf(null)).toBeNull();
    expect(tp3CatalogueOf({ form: 'tp3-2026', sectionC: {}, sectionD: {} })!.sectionD).toEqual(MY_TP1_2026_ITEMS);
    expect(tp3CatalogueOf({ form: 'tp3-2027', sectionC: {}, sectionD: {} })!.sectionD).toEqual(MY_TP1_2027_ITEMS);
  });

  it('the pack hands out the forms, the pay-code limits and the EPF cap by year only', () => {
    const { payroll } = requirePackFor('MY');
    for (const key of ['taxReliefCatalogue', 'tp3Catalogue', 'pcbExemptionTables']) expect(payroll, `a static ${key} would be a second owner`).not.toHaveProperty(key);
    expect([tp3EpfReliefCap(2026), tp3EpfReliefCap(2027)]).toEqual([4_000, 4_000]);
  });
});

describe('07fa93d7 · optional-deduction pay codes', () => {
  it('2027 has the 2026 codes at the 2026 limits, and four more', () => {
    const { LP_UPSKILL_TECHNICAL, LP_POSTNATAL_CARE, LP_SPORT_FOOTWEAR, LP_SOCSO_OUTSIDE_WORK, ...rest } = MY_LP_OPTIONAL_DEDUCTION_CODES_2027;
    expect({ LP_UPSKILL_TECHNICAL, LP_POSTNATAL_CARE, LP_SPORT_FOOTWEAR, LP_SOCSO_OUTSIDE_WORK })
      .toEqual({ LP_UPSKILL_TECHNICAL: 3_000, LP_POSTNATAL_CARE: 3_000, LP_SPORT_FOOTWEAR: 300, LP_SOCSO_OUTSIDE_WORK: 150 });
    expect(rest).toEqual(MY_LP_OPTIONAL_DEDUCTION_CODES);
    expect(sha(MY_LP_OPTIONAL_DEDUCTION_CODES), 'the 2026 table is unchanged').toBe('f43c17a8f6fb35d4b02f689f99b1423bdcba24d6f043e22d23e5b3fa8965d1b4');
    expect(myTaxYearFigures('2026-12').pcbExemptionTables.lp).toBe(MY_LP_OPTIONAL_DEDUCTION_CODES);
    expect(myTaxYearFigures('2027-01').pcbExemptionTables.lp).toBe(MY_LP_OPTIONAL_DEDUCTION_CODES_2027);
    expect(myTaxYearFigures('2027-01').pcbExemptionTables.pcb, 'the exempt-allowance list did not change').toBe(myTaxYearFigures('2026-12').pcbExemptionTables.pcb);
  });

  it('a pay item is classified from the codes of every year, and a new code says the year it starts', () => {
    const offered = pcbExemptionCodesFor('optional_deduction');
    expect(Object.keys(offered).sort()).toEqual(Object.keys(MY_LP_OPTIONAL_DEDUCTION_CODES_2027).sort());
    expect(Object.keys(offered).filter((code) => pcbExemptionCodeSince(code) === 2027).sort())
      .toEqual(['LP_POSTNATAL_CARE', 'LP_SOCSO_OUTSIDE_WORK', 'LP_SPORT_FOOTWEAR', 'LP_UPSKILL_TECHNICAL']);
    expect(pcbExemptionCodeSince('LP_UPSKILL')).toBeNull();
    expect(pcbExemptionCodesFor('optional_deduction', myTaxYearFigures('2026-12').pcbExemptionTables)).not.toHaveProperty('LP_SPORT_FOOTWEAR');
  });
});

describe('07fa93d7 · the wording, in six languages', () => {
  it.each(LOCALES)('%s has a sentence for every line of both forms, and no other', (locale) => {
    const words = catalogueOf(locale);
    for (const year of [2026, 2027]) {
      const { labels, items, rebates } = tp1CatalogueFor(year);
      const group = words[labels as 'items' | 'items2027'];
      expect(Object.keys(group).sort(), `${year}`).toEqual(items.map((item) => item.code).sort());
      for (const [entry, item] of [...items.map((item) => [group[item.code], item] as const), ...rebates.map((item) => [words.rebates[item.code], item] as const)]) {
        expect(entry.label.trim().length, item.code).toBeGreaterThan(1);
        expect(Object.keys(entry.sub ?? {}).sort(), item.code).toEqual(item.subItems.map((sub) => sub.code).sort());
        for (const sub of item.subItems) {
          expect(entry.sub![sub.code].trim().length, `${item.code}(${sub.code})`).toBeGreaterThan(1);
          if (sub.frequency) expect(words.frequency[sub.frequency], sub.frequency).toBeTruthy();
        }
        if (item.frequency) expect(words.frequency[item.frequency], item.frequency).toBeTruthy();
      }
    }
  });

  it.each(LOCALES.filter((locale) => locale !== 'en'))('%s words the lines that are new or changed in its own language', (locale) => {
    const own = catalogueOf(locale).items2027, english = catalogueOf('en').items2027;
    const lines = MY_TP1_2027_ITEMS.flatMap((item) => item.subItems.filter((sub) => sub.change).map((sub) => [item.code, sub.code] as const));
    expect(lines.map(([code, sub]) => `${code}${sub}`)).toEqual(['c3b', 'c3c', 'c4e', 'c4f', 'c5c', 'c5d', 'c6e', 'c13b']);
    for (const [code, sub] of lines) expect(own[code].sub![sub], `${code}(${sub})`).not.toBe(english[code].sub![sub]);
  });

  it.each(LOCALES)('%s keeps the old sentence for an item that only got a new number', (locale) => {
    const { items, items2027 } = catalogueOf(locale);
    for (const [now, was] of [['c8', 'c9'], ['c9', 'c10'], ['c10', 'c11'], ['c11', 'c12'], ['c12', 'c13'], ['c14', 'c15'], ['c15', 'c16'], ['c16', 'c17']]) expect(items2027[now], now).toEqual(items[was]);
    expect(items2027.c4.sub!.e).toBe(items.c7.label);
    // The number they share now names two different reliefs.
    expect(items2027.c7.label).not.toBe(items.c7.label);
  });
});

// ─────────────── reading a post ───────────────

const post = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.append(name, value); return data; };

describe('07fa93d7 · what a TP1 page posts', () => {
  it('reads the boxes of the posted year’s form: 2027 has no C17 box and C13 has two lines', () => {
    const fields = { tp1Form: 'tp1-2027', assessmentYear: '2027', tp1_items_c7_amount: '3000', tp1_items_c13_sub_a: '350', tp1_items_c13_sub_b: '150', tp1_items_c17_amount: '900' };
    const read = readTp1FormInput(post(fields)).categories as { form: string; items: Record<string, { amount?: number; subItems?: Record<string, number> }> };
    expect(read.form).toBe('tp1-2027');
    expect(read.items.c7).toEqual({ amount: 3_000 });
    expect(read.items.c13).toEqual({ subItems: { a: 350, b: 150 } });
    expect(read.items).not.toHaveProperty('c17');
    const in2026 = readTp1FormInput(post({ ...fields, tp1Form: 'tp1-2026', assessmentYear: '2026', tp1_items_c13_amount: '4000' })).categories as typeof read;
    expect(in2026).toMatchObject({ form: 'tp1-2026', items: { c13: { amount: 4_000 }, c17: { amount: 900 } } });
  });

  it('passes the page’s own marker on, so the service can refuse a page of another year', () => {
    expect((readTp1FormInput(post({ tp1Form: 'tp1-2026', assessmentYear: '2027', tp1_items_c7_amount: '900' })).categories as { form: string }).form).toBe('tp1-2026');
  });
});

describe('07fa93d7 · what a TP3 page posts', () => {
  const base = { assessmentYear: '2027', tp3Form: 'tp3-2027', [amountField('c', 'c1')]: '9000', [amountField('d', 'c7')]: '2500', [subField('d', 'c4', 'f')]: '3000', [amountField('d', 'c17')]: '700' };

  it('reads the posted year’s Section D and the marker', () => {
    const read = readTp3FormInput(post(base));
    expect(read).toMatchObject({ form: 'tp3-2027', assessmentYear: 2027, replacesOtherForm: false, sectionD: { c7: { amount: 2_500 }, c4: { subItems: { f: 3_000 } } } });
    expect(read.sectionD).not.toHaveProperty('c17');
  });

  it('the confirmation is read by value, like the declaration', () => {
    const data = post(base); data.append('replacesOtherForm', 'no');
    expect(readTp3FormInput(data).replacesOtherForm).toBe(false);
    data.append('replacesOtherForm', 'yes');
    expect(readTp3FormInput(data).replacesOtherForm).toBe(true);
  });
});

// ─────────────── TP3 checks ───────────────

const refusal = (input: Parameters<typeof prepareTp3>[0]) => { try { prepareTp3(input); return null; } catch (error) { return error as Tp3Error; } };

describe('07fa93d7 · a TP3 is checked on its own year’s limits', () => {
  it('D7 is breastfeeding equipment up to RM1,000 in 2026 and childcare up to RM3,000 in 2027', () => {
    const of = (assessmentYear: number, amount: number) => ({ personId: 'p', assessmentYear, sectionD: { c7: { amount } } });
    expect(prepareTp3(of(2026, 1_000)).payload).toMatchObject({ form: 'tp3-2026', sectionD: { c7: { amount: 1_000 } } });
    expect(refusal(of(2026, 1_000.01))).toMatchObject({ reason: 'overAnnualLimit', field: 'D7', detail: { limit: '1,000.00' } });
    expect(prepareTp3(of(2027, 3_000)).payload).toMatchObject({ form: 'tp3-2027', sectionD: { c7: { amount: 3_000 } } });
    expect(refusal(of(2027, 3_000.01))).toMatchObject({ reason: 'overAnnualLimit', field: 'D7', detail: { limit: '3,000.00' } });
  });

  it('the new lines hold their own limit inside the item’s limit', () => {
    const subs = (code: string, subItems: Record<string, number>) => ({ personId: 'p', assessmentYear: 2027, sectionD: { [code]: { subItems } } });
    expect(prepareTp3(subs('c13', { a: 350, b: 150 })).payload.sectionD.c13).toEqual({ amount: 500, subItems: { a: 350, b: 150 } });
    expect(refusal(subs('c13', { b: 150.01 }))).toMatchObject({ reason: 'overLimit', field: 'D13(b)' });
    expect(refusal(subs('c6', { e: 300.01 }))).toMatchObject({ reason: 'overLimit', field: 'D6(e)' });
    expect(refusal(subs('c3', { b: 3_000.01 }))).toMatchObject({ reason: 'overLimit', field: 'D3(b)' });
    expect(refusal(subs('c4', { f: 3_000.01 }))).toMatchObject({ reason: 'overLimit', field: 'D4(f)' });
    expect(refusal(subs('c6', { a: 800, e: 300 }))).toMatchObject({ reason: 'overAnnualLimit', field: 'D6' });
    // The English TP3 leaves D14 to D16 without a limit; the limits are the TP1's.
    expect(refusal({ personId: 'p', assessmentYear: 2027, sectionD: { c14: { amount: 2_500.01 } } })).toMatchObject({ field: 'D14' });
    expect(prepareTp3(subs('c15', { a: 7_000, b: 5_000 })).payload.sectionD.c15.amount, 'two claims, each with its own limit').toBe(12_000);
    expect(refusal({ personId: 'p', assessmentYear: 2027, sectionD: { c16: { amount: 1_000.01 } } })).toMatchObject({ field: 'D16' });
  });

  it('refuses a page or a file of another year’s form instead of reading it', () => {
    expect(refusal({ personId: 'p', assessmentYear: 2027, form: 'tp3-2026' })).toMatchObject({ reason: 'otherForm', detail: { year: '2027', current: '2027' } });
    expect(refusal({ personId: 'p', assessmentYear: 2026, form: 'tp3-2027' })).toMatchObject({ reason: 'otherForm', detail: { year: '2026', current: '2026' } });
    expect(refusal({ personId: 'p', assessmentYear: 2028, form: 'tp3-2028' }), 'no 2028 form exists yet').toMatchObject({ reason: 'otherForm' });
    expect(refusal({ personId: 'p', assessmentYear: 2027, form: 'tp3-2027' })).toBeNull();
  });

  it('the figures payroll starts from are the same for a record on either form', () => {
    // C1 30,000 − C3 capped at the year’s RM4,000 = 26,000; D 1,200 in total. Section C has the same lines on both forms.
    const payload = (form: `tp3-${number}`) => ({ form, sectionC: { c1: { amount: 30_000 }, c3: { amount: 5_000 }, c5: { amount: 700 } }, sectionD: { c2: { amount: 200 }, c7: { amount: 1_000 } } });
    for (const form of ['tp3-2026', 'tp3-2027'] as const) expect(deriveAccumulatorSeed(payload(form), 2027), form).toMatchObject({ netRemuneration: 26_000, epfClaimed: 5_000, epfAllowable: 4_000, pcbPaid: 700, lpDeclared: 1_200 });
  });

  it('knows a record of another form, and whether its Section D holds money', () => {
    const payload = { form: 'tp3-2026' as const, sectionC: { c1: { amount: 1 } }, sectionD: { c7: { amount: 0 } } };
    expect(tp3OtherForm(payload, 2027)!.form).toBe('tp3-2026');
    expect(tp3OtherForm(payload, 2026)).toBeNull();
    expect(tp3OtherForm(null, 2027)).toBeNull();
    expect(tp3SectionDHasMoney(payload)).toBe(false);
    expect(tp3SectionDHasMoney({ ...payload, sectionD: { c7: { amount: 5 } } })).toBe(true);
  });
});

// ─────────────── the year's count ───────────────

describe('07fa93d7 · a declaration on another year’s form counts, but on no item of this year’s form', () => {
  const row = (id: string, form: string, amount: number): Tp1CountableRow => ({
    id, assessmentYear: 2027, deductionMonth: Number(id), approvedMonth: Number(id), createdAt: new Date(`2027-0${id}-05T00:00:00Z`), tp1Amount: amount,
    categories: { form, items: { c7: { amount } } } as never,
  });
  it('is in the total and named as not itemised', () => {
    const counted = tp1CountForYear([row('1', 'tp1-2026', 900), row('2', 'tp1-2027', 2_000)], { throughMonth: null });
    expect(counted).toMatchObject({ total: 2_900, unattributedTotal: 900, items: { c7: 2_000 } });
    expect(counted.sources.map((source) => [source.id, source.attributed])).toEqual([['1', false], ['2', true]]);
  });
});

// ─────────────── the TP3 import workbook ───────────────

const importCatalogue = (year: number): Tp3ImportCatalogue => ({ ...tp3CatalogueFor(year), textLimits: TP3_TEXT_LIMITS });
const copy: Tp3WorkbookCopy = {
  sheetImport: 'TP3 Import', sheetInstructions: 'Instructions', sheetEmployees: 'Employees',
  wording: (column) => `Wording of ${column.token}`, format: () => 'format', limit: () => 'limit', required: 'Required', optional: 'Optional',
  title: 'Title', intro: ['Intro'], instructionsHeader: ['Column', 'Meaning', 'Required', 'Format', 'Limit'], employeesHeader: ['Employee ID', 'Name', 'Company'],
};

describe('07fa93d7 · the TP3 import has one workbook per form', () => {
  it('the 2027 columns are the 2027 form’s boxes, and only its year column names the form', () => {
    const tokens = (year: number) => tp3ImportColumns(importCatalogue(year)).map((column) => column.token);
    expect(tokens(2026)[1]).toBe('Assessment Year');
    expect(tokens(2027)[1]).toBe('Assessment Year 2027');
    expect(tokens(2027).filter((token) => token.startsWith('D'))).toEqual(['Deduction Month', ...Object.entries(TP1_2027).flatMap(([code, [, sub]]) =>
      sub ? Object.keys(sub).map((letter) => `D${code.slice(1)}(${letter})`) : [`D${code.slice(1)}`])]);
    expect(tokens(2026).filter((token) => !tokens(2027).includes(token)), 'headings of the 2026 template only')
      .toEqual(['Assessment Year', 'D10', 'D11(a)', 'D11(b)', 'D13', 'D15', 'D16(a)', 'D16(b)', 'D17']);
    expect([tp3ImportFileName('template', 'tp3-2026'), tp3ImportFileName('sample', 'tp3-2027')]).toEqual(['form-tp3-import-template.xlsx', 'form-tp3-2027-import-sample.xlsx']);
  });

  it.each([2026, 2027])('the %i template and sample are read back on their own form', async (year) => {
    const catalogue = importCatalogue(year), columns = tp3ImportColumns(catalogue);
    const [header] = parseCsv(await workbookToCsvText(await buildTp3ImportWorkbook(catalogue, copy, { kind: 'template', employees: [] })));
    expect(tp3ImportHeaderYear(header)).toBe(year);
    const [sampleHeader, ...rows] = parseCsv(await workbookToCsvText(await buildTp3ImportWorkbook(catalogue, copy, { kind: 'sample' })));
    const resolved = resolveTp3ImportHeader(sampleHeader, columns);
    if (!('byIndex' in resolved)) throw new Error('sample header unreadable');
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const cells of rows) {
      const read = readTp3ImportRow(cells, resolved.byIndex, catalogue);
      expect(read.problem).toBeNull();
      expect(read.year, 'a sample row belongs to the form’s own year').toBe(year);
      expect(prepareTp3({ ...read.input!, personId: 'fictional' }).payload.form).toBe(`tp3-${year}`);
    }
  });

  it('a heading of one form is not a heading of the other, and a row for the other year is refused', () => {
    const columns2026 = tp3ImportColumns(importCatalogue(2026)), columns2027 = tp3ImportColumns(importCatalogue(2027));
    expect(resolveTp3ImportHeader(['Employee ID *', 'Assessment Year 2027 *', 'D7'], columns2026)).toMatchObject({ fileError: 'unknownColumn', detail: { column: 'Assessment Year 2027 *' } });
    expect(resolveTp3ImportHeader(['Employee ID *', 'Assessment Year *', 'D7'], columns2027)).toMatchObject({ fileError: 'unknownColumn', detail: { column: 'Assessment Year *' } });
    const header = resolveTp3ImportHeader(['Employee ID', 'Assessment Year 2027', 'D7'], columns2027);
    if (!('byIndex' in header)) throw new Error('header unreadable');
    const read = readTp3ImportRow(['F0001', '2026', '900'], header.byIndex, importCatalogue(2027));
    expect(read.input).toMatchObject({ form: 'tp3-2027', assessmentYear: 2026 });
    expect(refusal({ ...read.input!, personId: 'p' })).toMatchObject({ reason: 'otherForm' });
  });

  it('the header alone says which form a file was made for; the first template had no year in it', () => {
    expect(tp3ImportHeaderYear(['Employee ID *', 'Assessment Year * · Tahun taksiran', 'D7'])).toBe(2026);
    expect(tp3ImportHeaderYear(['Employee ID *', 'ASSESSMENT YEAR 2027 * · Tahun taksiran', 'D7'])).toBe(2027);
    expect(tp3ImportHeaderYear(['Employee ID *'])).toBe(2026);
    expect(tp3HeadingToken('Assessment Year 2027 * · anything')).toBe('assessment year 2027');
  });
});
