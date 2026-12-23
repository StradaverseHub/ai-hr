/**
 * 07fa93d7, stage 2 — THE 2027 FORMS THROUGH THE REAL SERVICES, PAYROLL RUNS, PRINT ROUTES AND ACTIONS.
 *
 * The rule under test: a claim is checked, counted, paid and printed on the list of its own year. 2026's C7 is
 * breastfeeding equipment (RM1,000) and 2027's C7 is childcare (RM3,000), so C7 is the item these cases turn on.
 *
 * THE CLOCK IS PINNED to 15 January 2027. Every expected PCB is worked by hand in the comment beside it.
 */
import { inflateSync } from 'node:zlib';
import { and, eq } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';

const mocks = vi.hoisted(() => ({ session: null as unknown, scopeIds: [] as string[], locale: 'en' }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); },
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));
vi.mock('next-intl/server', () => {
  const messages = { en, ms } as Record<string, Record<string, unknown>>;
  return {
    getLocale: async () => mocks.locale,
    getTranslations: async (p: string | { locale: string; namespace: string }) => {
      const { locale, namespace } = typeof p === 'string' ? { locale: mocks.locale, namespace: p } : p;
      return createTranslator({ locale, messages: messages[locale] as never, namespace: namespace as never });
    },
  };
});
vi.mock('@/lib/scope', async (original) => ({ ...(await original<object>()), scopedAdmin: async () => ({ s: mocks.session, scopeIds: mocks.scopeIds }) }));
vi.mock('@/lib/authz', async (original) => ({ ...(await original<object>()), requireAdmin: async () => mocks.session }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { createBatch, generatePayslips } from '../core/payroll';
import { listPayComponents, seedPayComponentCatalog, setEmploymentPayComponent, upsertPayComponent } from '../core/pay-components';
import {
  approveTp1ForPerson, getTp1AccumulatedForPerson, listTp1DeclarationsForPersonYear, saveTp1DraftForPerson, submitTp1ForPerson, tp1CatalogueFor, Tp1LimitError, Tp1OtherFormError,
} from '../core/tax-relief';
import { getTp3ForPersonYear, saveTp3, tp3CatalogueFor } from '../core/tp3';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { pcbSlipData } from '../app/payroll/pcb-detail/slip-data';
import { pcbSlipSections, type PcbExplanation } from '../core/pcb-explain';
import { adminTp1FormAction } from '../app/payroll/transactions/deductions-actions';
import { saveTp3Action } from '../app/payroll/transactions/tp3/actions';
import { GET as tp1Pdf } from '../app/payroll/transactions/tp1/[year]/[month]/pdf/route';
import { GET as tp3Pdf } from '../app/payroll/transactions/tp3/pdf/route';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

let b: Base;
let a: SessionContext;

beforeAll(async () => {
  await migrateTestDb();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-15T12:00:00+08:00'));
});
afterAll(async () => { vi.useRealTimers(); await closeAll(); });
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  a = adminCtx(b);
  mocks.session = a; mocks.scopeIds = [b.companyId]; mocks.locale = 'en';
});

let serial = 0;
async function hire(name: string, p: { basic?: number; from?: string; category?: 1 | 2 | 3; children?: number } = {}) {
  serial += 1;
  const from = p.from ?? '2026-01-01', basic = p.basic ?? 5_500;
  const e = await hireEmployee(a, { person: { fullName: name, primaryEmail: `forms${serial}@fixture.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: from });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: from });
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: `9001010${String(22_345 + serial)}`, taxCategory: p.category ?? 1, numChildren: p.children ?? 0 });
  return e;
}
type Items = Record<string, number | Record<string, number>>;
const items = (source: Items) => Object.fromEntries(Object.entries(source).map(([code, value]) => [code, typeof value === 'number' ? { amount: value } : { subItems: value }]));
const claim = (personId: string, assessmentYear: number, deductionMonth: number, source: Items, form: string = tp1CatalogueFor(assessmentYear).form) =>
  ({ personId, assessmentYear, deductionMonth, declarationAccepted: true, categories: { form, items: items(source), rebates: {} } });
async function approved(personId: string, year: number, month: number, source: Items) {
  const { id } = await submitTp1ForPerson(a, claim(personId, year, month, source));
  await approveTp1ForPerson(a, { personId, id, approvedMonth: month, approvedYear: year });
  return id;
}
/** A row the previous version wrote: the year's declaration, on the 2026 form. */
async function onOldForm(personId: string, year: number, month: number, source: Items, total: number, status: 'draft' | 'submitted' | 'approved' = 'approved') {
  const [row] = await owner.db.insert(schema.tp1Relief).values({
    tenantId: b.tenantId, personId, assessmentYear: year, deductionMonth: month, tp1Amount: total.toFixed(2), status,
    categories: { form: 'tp1-2026', items: Object.fromEntries(Object.entries(source).map(([code, amount]) => [code, { amount: amount as number }])), rebates: {} },
    submittedAt: status === 'draft' ? null : new Date(), approvedAt: status === 'approved' ? new Date() : null,
    approvedMonth: status === 'approved' ? month : null, approvedYear: status === 'approved' ? year : null,
  }).returning({ id: schema.tp1Relief.id });
  return row.id;
}
const slipOf = async (batchId: string, employmentId: string) =>
  (await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0]
    .statutory as unknown as { pcb: number; lp?: number; exemptionUsed?: Record<string, number>; version: string };
async function run(payPeriod: string) {
  const { batchId } = await createBatch(a, { companyId: b.companyId, payPeriod });
  await generatePayslips(a, { batchId });
  return batchId;
}

describe('a TP1 claim is checked and counted on its own year’s list', () => {
  it('C7 takes RM1,000 in 2026 and RM3,000 in 2027, and each year counts its own', async () => {
    const { personId } = await hire('Two Years');
    await expect(submitTp1ForPerson(a, claim(personId, 2026, 3, { c7: 1_000.01 }))).rejects.toBeInstanceOf(Tp1LimitError);
    await approved(personId, 2026, 3, { c7: 1_000 });
    await approved(personId, 2027, 1, { c7: 1_800 });
    // The year's allowance is used up by the other months of the SAME year only: RM1,200 is left for February 2027.
    await expect(submitTp1ForPerson(a, claim(personId, 2027, 2, { c7: 1_200.01 }))).rejects.toMatchObject({ breach: { label: 'C7', limit: 3_000, already: 1_800, remaining: 1_200 } });
    await approved(personId, 2027, 2, { c7: 1_200 });
    const counted = (assessmentYear: number) => getTp1AccumulatedForPerson(a, { personId, assessmentYear, deductionMonth: 12 });
    expect(await counted(2026)).toMatchObject({ items: { c7: 1_000 }, total: 1_000, unattributedTotal: 0 });
    expect(await counted(2027)).toMatchObject({ items: { c7: 3_000 }, total: 3_000, unattributedTotal: 0 });
  });

  it('the new 2027 lines hold their own limit, and 2026’s C17 does not exist', async () => {
    const { personId } = await hire('New Lines');
    for (const [code, sub, limit] of [['c3', 'b', 3_000], ['c4', 'f', 3_000], ['c6', 'e', 300], ['c13', 'b', 150]] as const) {
      await expect(submitTp1ForPerson(a, claim(personId, 2027, 1, { [code]: { [sub]: limit + 0.01 } })), `${code}${sub}`).rejects.toMatchObject({ breach: { limit } });
    }
    await submitTp1ForPerson(a, claim(personId, 2027, 1, { c3: { b: 3_000 }, c4: { f: 3_000 }, c6: { e: 300 }, c13: { a: 350, b: 150 }, c17: 900 }));
    const [row] = await listTp1DeclarationsForPersonYear(a, { personId, assessmentYear: 2027 });
    expect(row.tp1Amount, 'a line the form does not have is not taken').toBe(6_800);
  });

  it('a page of another year’s form is refused and writes nothing', async () => {
    const { personId } = await hire('Stale Page');
    for (const [year, form] of [[2027, 'tp1-2026'], [2026, 'tp1-2027'], [2027, 'tp1-2028'], [2027, 'nonsense']] as const) {
      await expect(submitTp1ForPerson(a, claim(personId, year, 1, { c7: 500 }, form)), `${year} ${form}`).rejects.toBeInstanceOf(Tp1OtherFormError);
      await expect(saveTp1DraftForPerson(a, claim(personId, year, 1, { c7: 500 }, form))).rejects.toBeInstanceOf(Tp1OtherFormError);
    }
    expect(await owner.db.select().from(schema.tp1Relief)).toEqual([]);
  });

  it('a 2027 claim approved on the 2026 form keeps its total and its item numbers, and takes no allowance of a 2027 item', async () => {
    const { personId } = await hire('Old Form');
    const id = await onOldForm(personId, 2027, 1, { c7: 950 }, 950);
    const counted = await getTp1AccumulatedForPerson(a, { personId, assessmentYear: 2027, deductionMonth: 2 });
    expect([counted.total, counted.unattributedTotal, counted.items]).toEqual([950, 950, {}]);
    await approved(personId, 2027, 2, { c7: 3_000 });
    const [row] = await owner.db.select().from(schema.tp1Relief).where(eq(schema.tp1Relief.id, id));
    expect(row).toMatchObject({ tp1Amount: '950.00', categories: { form: 'tp1-2026', items: { c7: { amount: 950 } } } });
  });

  it('a draft on the 2026 form is kept beside the new draft, never rewritten onto the 2027 list', async () => {
    const { personId } = await hire('Old Draft');
    const id = await onOldForm(personId, 2027, 1, { c7: 950 }, 950, 'draft');
    await saveTp1DraftForPerson(a, claim(personId, 2027, 1, { c4: { e: 950 } }));
    const rows = await owner.db.select().from(schema.tp1Relief).where(eq(schema.tp1Relief.personId, personId));
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === id)!.categories).toMatchObject({ form: 'tp1-2026', items: { c7: { amount: 950 } } });
    expect(rows.find((row) => row.id !== id)!.categories).toMatchObject({ form: 'tp1-2027', items: { c4: { amount: 950, subItems: { e: 950 } } } });
  });
});

describe('what the pages post', () => {
  const post = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.append(name, value); return data; };

  it('TP1: a page left open over New Year is refused in the reader’s language, and the right one is saved', async () => {
    const e = await hire('Tp1 Post');
    const fields = { intent: 'draft', employmentId: e.employmentId, assessmentYear: '2027', deductionMonth: '1', tp1_items_c7_amount: '2500', declarationAccepted: 'yes' };
    for (const [locale, words] of [['en', en], ['ms', ms]] as const) {
      mocks.locale = locale;
      expect(await adminTp1FormAction({ error: null }, post({ ...fields, tp1Form: 'tp1-2026' }))).toEqual({ error: words.taxRelief.otherFormPosted.replace('{year}', '2027') });
    }
    expect(await owner.db.select().from(schema.tp1Relief)).toEqual([]);
    await expect(adminTp1FormAction({ error: null }, post({ ...fields, tp1Form: 'tp1-2027' }))).rejects.toThrow(/NEXT_REDIRECT:.*toast=Draft/);
    const [row] = await owner.db.select().from(schema.tp1Relief);
    expect(row).toMatchObject({ assessmentYear: 2027, categories: { form: 'tp1-2027', items: { c7: { amount: 2_500 } } } });
  });

  it('TP3: another year’s page is refused, and a record on the 2026 form is replaced only when the box is ticked', async () => {
    const e = await hire('Tp3 Post', { from: '2027-01-01' });
    const old = { form: 'tp3-2026' as const, sectionC: { c1: { amount: 9_000 } }, sectionD: { c7: { amount: 950 } } };
    await owner.db.insert(schema.employeeTp3).values({ tenantId: b.tenantId, personId: e.personId, assessmentYear: 2027, previousEmployers: [], payload: old });
    const fields = { employmentId: e.employmentId, assessmentYear: '2027', tp3Form: 'tp3-2027', tp3_c_c1_amount: '9000', tp3_d_c4_sub_e: '950', replacesOtherForm: 'no' };
    const stored = async () => (await getTp3ForPersonYear(a, { personId: e.personId, assessmentYear: 2027 }))!.payload;
    const outcome = async (data: FormData) => { try { await saveTp3Action(data); return ''; } catch (error) { return decodeURIComponent((error as Error).message); } };
    const words = en.taxRelief.tp3;
    const said = (text: string) => text.replaceAll('{year}', '2027').replaceAll('{current}', '2027').replaceAll('{form}', '2026');
    expect(await outcome(post({ ...fields, tp3Form: 'tp3-2026' }))).toContain(said(words.otherFormRefusal));
    expect(await outcome(post(fields))).toContain(said(words.replacesOtherFormRefusal));
    expect(await stored()).toEqual(old);
    const ticked = post(fields); ticked.append('replacesOtherForm', 'yes');
    expect(await outcome(ticked)).toContain('toast=saved');
    expect(await stored()).toMatchObject({ form: 'tp3-2027', sectionD: { c4: { amount: 950, subItems: { e: 950 } }, c7: { amount: 0 } } });
    // The replaced record stays readable: it is the "before" of the save's own event.
    const [event] = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'employee.tp3form.updated'));
    expect(event.payload).toMatchObject({ before: { payload: old } });
  });
});

describe('payroll', () => {
  /*
   * LHDN Exhibit 5 (2027): RM5,500 a month, EPF RM605, category 3 with 3 children, January earned elsewhere (TP3: C1 5,500, C3 605, C5 95).
   *   February: P = 66,000 − 4,000 EPF − 12,000 − 6,000 = 44,000 → 9,000 × 6% + 600 = 1,140; (1,140 − 95) / 11 = 95.00
   *   With RM3,000 in Section D of the TP3:                 P = 41,000 → 6,000 × 6% + 600 =   960; (  960 − 95) / 11 = 78.63 → 78.65
   *   And RM3,000 of childcare claimed here in February:    P = 38,000 → 3,000 × 6% + 600 =   780; (  780 − 95) / 11 = 62.27 → 62.30
   */
  const former = { c1: { amount: 5_500 }, c3: { amount: 605 }, c5: { amount: 95 } };
  it('a joiner’s 2027 TP3 opens the year, its Section D included, and a 2027-size C7 claim lowers PCB further', async () => {
    const plain = await hire('Exhibit Five', { from: '2027-02-01', category: 3, children: 3 });
    const relief = await hire('Former Relief', { from: '2027-02-01', category: 3, children: 3 });
    const both = await hire('Relief And Claim', { from: '2027-02-01', category: 3, children: 3 });
    for (const [e, sectionD] of [[plain, {}], [relief, { c3: { subItems: { b: 3_000 } } }], [both, { c3: { subItems: { b: 3_000 } } }]] as const)
      await saveTp3(a, { personId: e.personId, assessmentYear: 2027, form: 'tp3-2027', deductionMonth: 1, previousEmployers: [{ name: 'Fictional Former Employer' }], sectionC: former, sectionD });
    await approved(both.personId, 2027, 2, { c7: 3_000 });
    const batchId = await run('2027-02');
    expect([(await slipOf(batchId, plain.employmentId)).pcb, (await slipOf(batchId, relief.employmentId)).pcb, (await slipOf(batchId, both.employmentId)).pcb]).toEqual([95, 78.65, 62.3]);
  });

  it('a pay code that starts in 2027 gives relief up to its limit in January 2027 and none in December 2026', async () => {
    await seedPayComponentCatalog(a);
    const component = async (code: string) => (await listPayComponents(a, { includeArchived: true })).find((c) => c.code === code)!.id;
    await upsertPayComponent(a, { code: 'FOOTWEAR', name: 'Footwear', label: 'Footwear', kind: 'deduction', includedInEpf: false, includedInSocsoEis: false, includedInPcb: true, includedInHrdfBase: false,
      isNonPayable: false, prorates: false, pcbRemunerationType: 'optional_deduction', pcbExemptionCode: 'LP_SPORT_FOOTWEAR' });
    const e = await hire('Footwear Claim', { basic: 8_000 });
    await setEmploymentPayComponent(a, { employmentId: e.employmentId, componentId: await component('BASIC'), amount: 8_000, effectiveFrom: '2026-01-01' });
    await setEmploymentPayComponent(a, { employmentId: e.employmentId, componentId: await component('FOOTWEAR'), amount: 200, effectiveFrom: '2026-12-01' });
    await setModule(b.tenantId, 'typed_pay_components', 'active');
    a = await entitledCtx(b);
    const [december, january, february, march] = [await run('2026-12'), await run('2027-01'), await run('2027-02'), await run('2027-03')];
    const used = async (batchId: string) => { const slip = await slipOf(batchId, e.employmentId); return [Number(slip.lp ?? 0), slip.exemptionUsed?.LP_SPORT_FOOTWEAR ?? 0]; };
    expect([await used(december), await used(january), await used(february), await used(march)]).toEqual([[0, 0], [200, 200], [100, 100], [0, 0]]);
  });
});

describe('the PCB slip draws the schedule of the payslip’s year', () => {
  it('2026 and 2027 lines and labels, and the previous employer’s on the form the TP3 was entered on', async () => {
    const e = await hire('Slip Years');
    await approved(e.personId, 2027, 1, { c7: 2_500 });
    const batchId = await run('2027-01');
    await owner.db.insert(schema.employeeTp3).values({ tenantId: b.tenantId, personId: e.personId, assessmentYear: 2027, previousEmployers: [], payload: { form: 'tp3-2026', sectionC: {}, sectionD: { c7: { amount: 950 } } } });
    const data = (taxYear: number) => pcbSlipData(a, { companyIds: [b.companyId], employmentId: e.employmentId, taxYear, month: 1 });
    const last = await data(2026), now = await data(2027);
    expect(last.schedule).toMatchObject({ catalogueLabels: 'items', previousCatalogueLabels: 'items' });
    expect(last.schedule.catalogue).toBe(tp1CatalogueFor(2026).items);
    expect(now.schedule).toMatchObject({ catalogueLabels: 'items2027', previousCatalogueLabels: 'items' });
    expect(now.schedule.catalogue).toBe(tp1CatalogueFor(2027).items);
    expect(now.schedule.previousCatalogue).toBe(tp3CatalogueFor(2026).sectionD);

    const [slip] = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
    const { explainPcb } = await import('../core/pcb-explain');
    const x: PcbExplanation = explainPcb(slip.statutory as never, { individual: 12_000, spouse: 0, children: 0, disabledIndividual: 0, disabledSpouse: 0, lp: 0, total: 12_000 });
    const sections = pcbSlipSections(x, { ...now, ...now.schedule });
    const captions = (heading: string) => sections.find((section) => section.heading === heading)!.rows.map((line) => line.caption);
    expect(captions('slipCurrentDeductionHeading')).toContain('items2027.c7.label');
    expect(captions('slipCurrentDeductionHeading').some((caption) => caption.startsWith('items.'))).toBe(false);
    expect(captions('slipPrevDeductionHeading')).toContain('items.c17.label');
    expect(captions('slipPrevDeductionHeading').some((caption) => caption.startsWith('items2027.'))).toBe(false);
  });
});

/** Every string the document draws, in order, one per cell. */
async function cellsOf(response: Response) {
  expect(response.status).toBe(200);
  const raw = Buffer.from(await response.arrayBuffer()).toString('latin1');
  expect(raw.slice(0, 5)).toBe('%PDF-');
  const cells: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length, end = raw.indexOf('endstream', start);
    if (end < 0) continue;
    const chunk = Buffer.from(raw.slice(start, end), 'latin1');
    let body: string;
    try { body = inflateSync(chunk).toString('latin1'); } catch { body = chunk.toString('latin1'); }
    for (const hit of body.matchAll(/<([0-9A-Fa-f]{2,})>\s*Tj/g)) cells.push(Buffer.from(hit[1], 'hex').toString('latin1'));
  }
  return cells;
}
/** The cells of one numbered line, up to the next numbered line. */
const lineOf = (cells: string[], number: string) => {
  const at = cells.lastIndexOf(number);
  expect(at, `${number} is printed`).toBeGreaterThanOrEqual(0);
  const next = cells.slice(at + 1).findIndex((cell) => /^[CD]\d+$/.test(cell));
  return cells.slice(at + 1, next < 0 ? undefined : at + 1 + next);
};
/** The words of those cells: the money of a line is drawn beside the first row of its wording, so it is left out here. */
const flat = (cells: string[]) => cells.map((cell) => cell.trim()).filter((cell) => !/^[\d,]+\.\d{2}$/.test(cell)).join(' ').replace(/\s+/g, ' ');

describe('the printed forms', () => {
  const tp1 = (employmentId: string, year: number, month: number, lang: string) =>
    tp1Pdf(new Request(`http://localhost/x?employmentId=${employmentId}&lang=${lang}`), { params: Promise.resolve({ year: String(year), month: String(month) }) });
  const tp3 = (employmentId: string, year: number, lang: string) => tp3Pdf(new Request(`http://localhost/x?employmentId=${employmentId}&year=${year}&lang=${lang}`));

  it.each([['en', en], ['ms', ms]] as const)('TP1 in %s: a 2026 claim on the 2026 form and a 2027 claim on the 2027 form', async (lang, words) => {
    const e = await hire('Printed Claims');
    await approved(e.personId, 2026, 5, { c7: 700 });
    await approved(e.personId, 2026, 6, { c7: 250 });
    await approved(e.personId, 2027, 1, { c7: 2_500, c13: { b: 150 } });
    const old = await cellsOf(await tp1(e.employmentId, 2026, 6, lang)), now = await cellsOf(await tp1(e.employmentId, 2027, 1, lang));
    expect(old).toContain('PCB FORM /TP1 (1/2026)');
    expect(flat(lineOf(old, 'C7'))).toContain(words.taxRelief.items.c7.label);
    expect(lineOf(old, 'C7'), 'limit, this claim, and what May already took').toEqual(expect.arrayContaining(['1,000.00', '250.00', '700.00']));
    expect(old).toContain('C17');
    expect(now).toContain('MTD/TP1 FORM (1/2027)');
    expect(flat(lineOf(now, 'C7'))).toContain(words.taxRelief.items2027.c7.label.replace(/[’‘]/g, "'"));
    expect(lineOf(now, 'C7')).toEqual(expect.arrayContaining(['3,000.00', '2,500.00']));
    expect(lineOf(now, 'C13')).toEqual(expect.arrayContaining(['500.00', '350.00', '150.00']));
    expect(now).toContain('C16');
    expect(now).not.toContain('C17');
    expect(flat(old)).toContain('(1/2026) form.');
    expect(flat(now)).toContain('(1/2027) form.');
  });

  it('TP1: a 2027 claim entered on the 2026 form prints on that form, without another item’s accumulated figure', async () => {
    const e = await hire('Printed Old Form');
    await onOldForm(e.personId, 2027, 1, { c7: 950 }, 950);
    await approved(e.personId, 2027, 2, { c7: 1_234 });
    const cells = await cellsOf(await tp1(e.employmentId, 2027, 1, 'en'));
    expect(cells).toContain('PCB FORM /TP1 (1/2026)');
    expect(flat(lineOf(cells, 'C7'))).toContain(en.taxRelief.items.c7.label);
    expect(lineOf(cells, 'C7')).toContain('950.00');
    expect(cells, 'February’s childcare is not this form’s C7').not.toContain('1,234.00');
  });

  it.each([['en', en], ['ms', ms]] as const)('TP3 in %s: Section D on the record’s own form, with the numbers and limits the English form misprints', async (lang, words) => {
    const e = await hire('Printed Tp3');
    const sectionC = { c1: { amount: 9_000 } };
    await saveTp3(a, { personId: e.personId, assessmentYear: 2026, sectionC, sectionD: { c7: { amount: 700 } } });
    await saveTp3(a, { personId: e.personId, assessmentYear: 2027, sectionC, sectionD: { c7: { amount: 2_500 }, c14: { amount: 1_111 }, c15: { subItems: { b: 4_444 } }, c16: { amount: 333 } } });
    const old = await cellsOf(await tp3(e.employmentId, 2026, lang)), now = await cellsOf(await tp3(e.employmentId, 2027, lang));
    expect(old).toContain('PCB FORM /TP3 (1/2026)');
    expect(flat(lineOf(old, 'D7'))).toContain(words.taxRelief.items.c7.label);
    expect(lineOf(old, 'D7')).toEqual(expect.arrayContaining(['1,000.00', '700.00']));
    expect(old).toContain('D17');
    expect(now).toContain('MTD FORM /TP3 (1/2027)');
    expect(lineOf(now, 'D7')).toEqual(expect.arrayContaining(['3,000.00', '2,500.00']));
    expect(lineOf(now, 'D14')).toEqual(expect.arrayContaining(['2,500.00', '1,111.00']));
    expect(lineOf(now, 'D15')).toEqual(expect.arrayContaining(['7,000.00', '5,000.00', '4,444.00']));
    expect(lineOf(now, 'D16')).toEqual(expect.arrayContaining(['1,000.00', '333.00']));
    expect(now).not.toContain('D17');
    expect(now.filter((cell) => /^C\d+$/.test(cell)), 'Section C has five lines; no Section D line is numbered C').toEqual(['C1', 'C2', 'C3', 'C4', 'C5']);
  });
});
