/**
 * 07fa93d7, stage 2 — THE TP1 AND TP3 SCREENS BY ASSESSMENT YEAR, rendered with the real English wording.
 *
 *  - a year's page draws that year's form: its items, limits, box names and marker;
 *  - in 2027, the first year of the new list, the page says so and marks each line that is new, changed or has another
 *    number; in 2026, and in a later year on the same list, it says nothing;
 *  - a declaration or record keyed on ANOTHER year's form is shown on that form, and none of its figures is put in a box
 *    of this year's form.
 */
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import type { Tp1Counted, Tp1Row } from '../core/tax-relief';
import type { Tp3Identity, Tp3Record } from '../core/tp3';
import { Tp1DeclarationForm } from '../components/tp1-declaration-form';
import { Tp3DeclarationFields } from '../components/tp3-declaration-fields';
import { MyTp3EditableForm } from '../app/me/tp3/form-client';

vi.mock('../app/me/tp3/actions', () => ({ myTp3FormAction: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async (namespace: string) => createTranslator({ locale: 'en', messages: en, namespace: namespace as never }),
}));
vi.mock('../packs/payroll/service', async () => {
  const tp3 = await vi.importActual<typeof import('../core/tp3')>('../core/tp3');
  return {
    deriveAccumulatorSeed: tp3.deriveAccumulatorSeed, tp3CatalogueFor: tp3.tp3CatalogueFor, tp3CatalogueOf: tp3.tp3CatalogueOf, tp3EpfReliefCap: tp3.tp3EpfReliefCap,
    tp3ExemptionOverLimits: tp3.tp3ExemptionOverLimits, tp3LineNumber: tp3.tp3LineNumber, tp3OtherForm: tp3.tp3OtherForm, tp3SectionDHasMoney: tp3.tp3SectionDHasMoney,
  };
});

afterEach(cleanup);
const wrap = (child: ReactNode) => <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{child}</NextIntlClientProvider>;
const named = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement | null;
const names = (prefix: string) => [...document.querySelectorAll<HTMLInputElement>(`input[name^="${prefix}"]`)].map((input) => input.name);

const NOTHING: Tp1Counted = { items: {}, subItems: {}, total: 0, unattributedTotal: 0, sources: [] };
const row = (assessmentYear: number, categories: unknown, status = 'submitted') => ({
  id: '11111111-1111-4111-8111-111111111111', assessmentYear, status, tp1Amount: 950, categories,
  submittedAt: new Date('2027-01-04T01:00:00Z'), createdAt: new Date('2027-01-04T01:00:00Z'), deductionMonth: 1, declaredAt: new Date('2027-01-04T01:00:00Z'),
  approvedBy: null, approvedAt: null, approvedMonth: null, approvedYear: null, approverPosition: null, approvedByName: null,
}) as unknown as Tp1Row;
async function tp1(selectedYear: number, latest: Tp1Row | null = null, readOnly = false, accumulated = NOTHING) {
  render(wrap(await Tp1DeclarationForm({
    selectedYear, deductionMonth: 3, latest, accumulated, readOnly, employer: { name: 'Fictional Sdn Bhd', tin: 'C0000000001' },
    employee: { name: 'Fictional Employee', idNumber: null, tin: null }, formAction: vi.fn(),
  } as never)));
}
const note = () => document.querySelector('[data-tp1-year-note]');

describe('TP1 on screen', () => {
  it('2027: LHDN’s 16 items, the note, and a mark on every line that is not where it was', async () => {
    await tp1(2027);
    expect(named('tp1Form')!.value).toBe('tp1-2027');
    expect(screen.getByText('MTD/TP1 FORM (1/2027)')).toBeInTheDocument();
    expect(note()!.textContent).toBe('A claim deducted in a 2027 pay month uses LHDN’s 2027 list. Claims already saved for 2026 stay on the 2026 list with their own item numbers.');
    expect(names('tp1_items_')).toEqual([
      'c1_sub_a', 'c1_sub_b', 'c1_sub_c', 'c2_amount', 'c3_sub_a', 'c3_sub_b', 'c3_sub_c', ...'abcdefgh'.split('').map((sub) => `c4_sub_${sub}`),
      ...'abcd'.split('').map((sub) => `c5_sub_${sub}`), ...'abcde'.split('').map((sub) => `c6_sub_${sub}`), 'c7_amount', 'c8_amount', 'c9_amount', 'c10_sub_a', 'c10_sub_b',
      'c11_amount', 'c12_amount', 'c13_sub_a', 'c13_sub_b', 'c14_amount', 'c15_sub_a', 'c15_sub_b', 'c16_amount',
    ].map((name) => `tp1_items_${name}`));
    expect(names('tp1_rebates_')).toEqual(['tp1_rebates_d1_sub_a', 'tp1_rebates_d1_sub_b']);
    // New: C3(b), C4(f), C5(d), C6(e), C13(b). Changed: C3(c), C5(c). Another number: C4(e) and C7 to C16.
    expect(screen.getAllByText('New')).toHaveLength(5);
    expect(screen.getAllByText('Changed')).toHaveLength(2);
    expect(screen.getAllByText(/^Was C\d+ on the 2026 form$/).map((tag) => tag.textContent)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((n) => `Was C${n} on the 2026 form`));
    expect(screen.getByText('The limit was RM 350.00 on the 2026 form.')).toBeInTheDocument();
  });

  it('2026: the 17 items it always had, and no mark', async () => {
    await tp1(2026);
    expect(named('tp1Form')!.value).toBe('tp1-2026');
    expect(screen.getByText('PCB FORM /TP1 (1/2026)')).toBeInTheDocument();
    expect(named('tp1_items_c17_amount')).not.toBeNull();
    expect(named('tp1_items_c13_sub_b')).toBeNull();
    expect(note()).toBeNull();
    for (const mark of [/^New$/, /^Changed$/, /^Was C\d+/]) expect(screen.queryByText(mark)).toBeNull();
  });

  it('2028 is still on the 2027 list, where nothing is new any more', async () => {
    await tp1(2028);
    expect(named('tp1Form')!.value).toBe('tp1-2027');
    expect(note()).toBeNull();
    expect(screen.queryByText('New')).toBeNull();
  });

  it('a 2027 declaration keyed on the 2026 form is listed on that form and fills no box', async () => {
    await tp1(2027, row(2027, { form: 'tp1-2026', items: { c7: { amount: 950 } }, rebates: {} }));
    const block = document.querySelector('[data-tp1-other-form="tp1-2026"]') as HTMLElement;
    expect(within(block).getByText(en.taxRelief.items.c7.label)).toBeInTheDocument();
    expect(within(block).getByText('C7')).toBeInTheDocument();
    expect(block.textContent).toContain('950.00');
    // C7 is childcare on this form; the RM950 was breastfeeding equipment.
    expect(named('tp1_items_c7_amount')!.value).toBe('');
    for (const name of names('tp1_items_')) expect(named(name)!.value, name).toBe('');
  });

  it('read-only, the same declaration is drawn on its own form with its own figures', async () => {
    await tp1(2027, row(2027, { form: 'tp1-2026', items: { c7: { amount: 950 } }, rebates: {} }), true);
    expect(screen.getByText('PCB FORM /TP1 (1/2026)')).toBeInTheDocument();
    expect(screen.getByText(en.taxRelief.items.c7.label)).toBeInTheDocument();
    expect(screen.queryByText(en.taxRelief.items2027.c7.label)).toBeNull();
    expect(note()).toBeNull();
    expect(document.querySelectorAll('input[name^="tp1_"]')).toHaveLength(0);
  });

  it('a 2027 declaration on the 2027 form fills its own boxes', async () => {
    await tp1(2027, row(2027, { form: 'tp1-2027', items: { c7: { amount: 950 }, c13: { amount: 150, subItems: { b: 150 } } }, rebates: {} }));
    expect(document.querySelector('[data-tp1-other-form]')).toBeNull();
    expect([named('tp1_items_c7_amount')!.value, named('tp1_items_c13_sub_b')!.value]).toEqual(['950.00', '150.00']);
  });
});

const identity: Tp3Identity = {
  employee: { name: 'Fictional Employee', idNumber: null, tin: null },
  stored: { tp3Year: null, netRemuneration: null, epfClaimed: null, pcbPaid: null, zakatPaid: null, lp: null },
} as Tp3Identity;
const record = (form: string, sectionD: Record<string, unknown>) => ({
  id: 'r', personId: 'p', assessmentYear: 2027, deductionMonth: 1, previousEmployers: [{ name: 'Fictional Former Employer', tin: null }],
  payload: { form, sectionC: { c1: { amount: 9_000 }, c5: { amount: 120 } }, sectionD }, declaredAt: null, remarks: null, updatedAt: new Date('2027-01-05T00:00:00Z'),
}) as unknown as Tp3Record;

describe('TP3 on screen', () => {
  it('2027: a record keyed on the 2026 form keeps Sections A to C in the boxes and lists its Section D beside them', async () => {
    render(wrap(<form>{await Tp3DeclarationFields({ record: record('tp3-2026', { c7: { amount: 950 }, c16: { amount: 400, subItems: { a: 400 } } }), identity, selectedYear: 2027 })}</form>));
    const block = document.querySelector('[data-tp3-other-form="tp3-2026"]') as HTMLElement;
    expect(within(block).getByText('D7')).toBeInTheDocument();
    expect(within(block).getByText(en.taxRelief.items.c7.label)).toBeInTheDocument();
    expect(within(block).getByText('D16(a)')).toBeInTheDocument();
    expect(named('tp3_c_c1_amount')!.value).toBe('9000');
    expect(named('tp3_employer_1_name')!.value).toBe('Fictional Former Employer');
    for (const name of names('tp3_d_')) expect(named(name)!.value, name).toBe('');
    // Saving needs the confirmation: a hidden "no" first, then a box that starts unticked and is required.
    const confirm = [...document.querySelectorAll<HTMLInputElement>('[name="replacesOtherForm"]')];
    expect(confirm.map((input) => [input.type, input.value, input.checked, input.required])).toEqual([['hidden', 'no', false, false], ['checkbox', 'yes', false, true]]);
    expect(block.textContent).toContain('I have entered these reliefs again on the 2027 form.');
  });

  it('an own draft on the 2026 form is shown the same way to the employee', async () => {
    render(wrap(<MyTp3EditableForm>{await Tp3DeclarationFields({ record: record('tp3-2026', { c7: { amount: 950 } }), identity, selectedYear: 2027, mode: 'personal' })}</MyTp3EditableForm>));
    expect(document.querySelector('[data-tp3-other-form="tp3-2026"]')!.textContent).toContain('950.00');
    expect(named('tp3_d_c7_amount')!.value).toBe('');
    expect(screen.getByRole('checkbox', { name: /I have entered these reliefs again/ })).not.toBeChecked();
  });

  it('asks for no confirmation when the other form’s Section D holds no money', async () => {
    render(wrap(<form>{await Tp3DeclarationFields({ record: record('tp3-2026', {}), identity, selectedYear: 2027 })}</form>));
    expect(document.querySelector('[data-tp3-other-form="tp3-2026"]')).not.toBeNull();
    expect(document.querySelectorAll('[name="replacesOtherForm"]')).toHaveLength(0);
  });

  it('read-only, the record is drawn on its own form', async () => {
    render(wrap(<fieldset disabled>{await Tp3DeclarationFields({ record: record('tp3-2026', { c7: { amount: 950 } }), identity, selectedYear: 2027, mode: 'personal', editable: false })}</fieldset>));
    expect(named('tp3_d_c7_amount')!.value).toBe('950');
    expect(screen.getByText(en.taxRelief.items.c7.label)).toBeInTheDocument();
    expect(named('tp3_d_c17_amount')).not.toBeNull();
    expect(document.querySelectorAll('[name="replacesOtherForm"]')).toHaveLength(0);
  });

  it('a record on its year’s own form fills its own boxes, and shows no such card', async () => {
    render(wrap(<form>{await Tp3DeclarationFields({ record: record('tp3-2027', { c7: { amount: 2_500 }, c13: { amount: 150, subItems: { b: 150 } } }), identity, selectedYear: 2027 })}</form>));
    expect(document.querySelector('[data-tp3-other-form]')).toBeNull();
    expect([named('tp3_d_c7_amount')!.value, named('tp3_d_c13_sub_b')!.value]).toEqual(['2500', '150']);
    expect(screen.getByText(en.taxRelief.items2027.c7.label)).toBeInTheDocument();
  });
});
