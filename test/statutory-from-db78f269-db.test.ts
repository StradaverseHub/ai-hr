/**
 * Board db78f269 — a month without wages is charged no EPF, SOCSO, SKBBK or EIS, on real payroll runs. Fictional people.
 *
 * The pure half (every wage from RM0.01 up is charged what it was before) is test/statutory-from-db78f269.test.ts. Here:
 *   · one run: nobody is charged, whoever pays the employee share, and everybody is still in the PERKESO file at RM0.00;
 *   · two runs in one month, no wages then wages and wages then no wages, in both orders of the runs;
 *   · an open run processed before this change is put right when it is processed again.
 *
 * Amounts are the published rows: RM100 → EPF 11 / 13, SOCSO 0.40 / 1.50, SKBBK 0.65, EIS 0.20 / 0.20; RM1,000 → 110 / 130,
 * 4.75 / 16.65, 7.15, 1.90 / 1.90; RM3,000 → 330 / 390, 14.75 / 51.65, 22.15, 5.90 / 5.90; EPF on RM3,500 → 385 / 455.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { listPayComponents, seedPayComponentCatalog, setEmploymentPayComponent, setPayrollBatchComponent, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import { createAdditionalRun, createBatch, generatePayslips, reprocessSelectedEmployees } from '../core/payroll';
import { explainStatutory } from '../core/statutory-explain';
import { setCompanyStatutoryMY } from '../localization/my/company-statutory';
import { socsoEisFileForBatch } from '../localization/my/socso-eis-file';
import { setStatutoryProfileMY, type StatutoryInput } from '../localization/my/statutory';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const PERIOD = '2026-11';
let base: Base;
let a: SessionContext;
let people = 0;

const item = (code: string, name: string, over: Partial<PayComponentInput> = {}): PayComponentInput => ({
  label: name, code, name, kind: 'allowance', includedInEpf: true, includedInSocsoEis: true, includedInPcb: true, includedInHrdfBase: false,
  isNonPayable: false, prorates: false, pcbRemunerationType: 'normal', pcbExemptionCode: 'PCB_TAXABLE', epfBonus2012: false, ...over,
});
/** Takes wages out of every contribution. */
const ABSENCE = item('ABSENTX', 'Absence', { kind: 'deduction' });
/** A one-off payment that counts for EPF, SOCSO, SKBBK and EIS. */
const SPECIAL = item('SPECIALX', 'Special payment', { pcbRemunerationType: 'additional' });
/** A bonus: EPF only. */
const BONUS = item('BNSX', 'Performance bonus', { includedInSocsoEis: false, pcbRemunerationType: 'additional', epfBonus2012: true });
const idByCode = async (code: string) => (await listPayComponents(a, { includeArchived: true })).find((c) => c.code === code)!.id;

beforeAll(async () => { await migrateTestDb(); });
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  a = adminCtx(base);
  people = 0;
  await seedPayComponentCatalog(a);
  await setModule(base.tenantId, 'typed_pay_components', 'active');
  await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
  a = await entitledCtx(base);
  for (const c of [ABSENCE, SPECIAL, BONUS]) await upsertPayComponent(a, c);
});
afterAll(async () => { await closeAll(); });

/** Basic salary less absence: with the two equal, the month has no wages for any contribution. */
async function hire(name: string, basic: number, absence: number, profile: Omit<StatutoryInput, 'personId' | 'icNumber'> & { bornIn?: number } = {}) {
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@statutory-from.test` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01',
  });
  const { bornIn = 1991, ...rest } = profile;
  people += 1;
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: `${String(bornIn).slice(2)}01010154${String(people).padStart(2, '0')}`, subjectToSkbbk: true, ...rest });
  await owner.db.update(schema.person).set({ dateOfBirth: `${bornIn}-01-01` }).where(eq(schema.person.id, e.personId));
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  await setEmploymentPayComponent(a, { employmentId: e.employmentId, componentId: await idByCode('BASIC'), amount: basic, effectiveFrom: '2026-01-01' });
  if (absence) await setEmploymentPayComponent(a, { employmentId: e.employmentId, componentId: await idByCode('ABSENTX'), amount: absence, effectiveFrom: '2026-01-01' });
  return e.employmentId;
}
const monthlyRun = async () => {
  const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: PERIOD });
  await generatePayslips(a, { batchId });
  return batchId;
};
const bonusRun = async (pay: [employmentId: string, code: string, amount: number][]) => {
  const { batchId } = await createAdditionalRun(a, { companyId: base.companyId, payPeriod: PERIOD, runType: 'bonus' });
  for (const [employmentId, code, amount] of pay) await setPayrollBatchComponent(a, { batchId, employmentId, componentId: await idByCode(code), amount });
  await generatePayslips(a, { batchId });
  return batchId;
};

type Scheme = { notApplicable?: string; band?: { from: number; upTo: number } };
type Trace = Record<'epf' | 'socso' | 'skbbk' | 'eis', Scheme> & { run: { kind: string; before?: Record<'epf' | 'socso' | 'skbbk' | 'eis', Scheme>; thisRun: Record<string, number> } };
type Stat = Record<string, unknown> & { statutoryTrace: Trace; employerBorne?: Record<string, number> };
async function slip(batchId: string, employmentId: string) {
  const [row] = await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
  const st = row.statutory as Stat;
  return { row, st, trace: st.statutoryTrace, net: Number(row.netPay),
    money: [st.epfEmployee, st.epfEmployer, st.socsoEmployee, st.socsoEmployer, st.socsoSkbbk, st.eisEmployee, st.eisEmployer] };
}
const reasons = (t: Pick<Trace, 'epf' | 'socso' | 'skbbk' | 'eis'>) => [t.epf.notApplicable, t.socso.notApplicable, t.skbbk.notApplicable, t.eis.notApplicable];
const NOTHING = [0, 0, 0, 0, 0, 0, 0];
const NO_WAGE = ['no_wage', 'no_wage', 'no_wage', 'no_wage'];
/** EPF, SOCSO, SKBBK and EIS on RM1,000. */
const ON_1000 = [110, 130, 4.75, 16.65, 7.15, 1.9, 1.9];

it('a month without wages: nothing is charged, whoever pays the employee share, and the PERKESO file still has the person at RM0.00', async () => {
  const plain = await hire('Fictional Aina', 1000, 1000);
  const senior = await hire('Fictional Bala', 1000, 1000, { bornIn: 1961 });
  const bears = { employerBearsSocso: true, employerBearsEis: true, employerBearsSkbbk: true };
  const borne = await hire('Fictional Chong', 1000, 1000, bears);
  // The same arrangement with RM100 of wages is charged as it always was.
  const borneWithWages = await hire('Fictional Devi', 1000, 900, bears);
  const batchId = await monthlyRun();

  for (const id of [plain, senior, borne]) {
    const s = await slip(batchId, id);
    expect(s.money).toEqual(NOTHING);
    expect(s.net).toBe(0);
    expect(explainStatutory(s.st, 'regular').traceStatus).toBe('recorded');
    for (const scheme of [s.trace.epf, s.trace.socso, s.trace.skbbk, s.trace.eis]) expect(scheme.band).toBeUndefined();
  }
  expect(reasons((await slip(batchId, plain)).trace)).toEqual(NO_WAGE);
  // From 60 there is no EIS at all, and that stays the reason.
  expect(reasons((await slip(batchId, senior)).trace)).toEqual(['no_wage', 'no_wage', 'no_wage', 'age_60_plus']);
  expect((await slip(batchId, borne)).st.employerBorne).toEqual({ socso: 0, eis: 0, skbbk: 0, tax: 0, epf: 0, total: 0 });

  const wages = await slip(batchId, borneWithWages);
  expect(wages.money).toEqual([11, 13, 0.4, 1.5, 0.65, 0.2, 0.2]);
  expect(wages.st.employerBorne).toEqual({ socso: 0.4, eis: 0.2, skbbk: 0.65, tax: 0, epf: 0, total: 1.25 });
  expect(wages.net).toBe(89); // RM100 less the employee EPF

  await setCompanyStatutoryMY(a, { companyId: base.companyId, socsoEmployerCode: 'B3201005082P', ssmRegistrationNo: '202301012345' });
  const file = await socsoEisFileForBatch(a, { companyId: base.companyId, periodKey: PERIOD });
  // Four people; only the one with RM100 of wages carries money.
  expect(file.totals).toMatchObject({ records: 4, salaryCents: 10_000, socsoCents: 190, eisCents: 40, skbbkCents: 65 });
});

it('no wages in the monthly run, then wages in a second run: the second run is charged the whole month', async () => {
  const none = await hire('Fictional Aina', 1000, 1000);
  const paid = await hire('Fictional Bala', 3000, 0);
  const first = await monthlyRun();
  expect((await slip(first, none)).money).toEqual(NOTHING);
  expect((await slip(first, paid)).money).toEqual([330, 390, 14.75, 51.65, 22.15, 5.9, 5.9]);

  const second = await bonusRun([[none, 'SPECIALX', 1000], [paid, 'BNSX', 500]]);
  const later = await slip(second, none);
  expect(later.money).toEqual(ON_1000);
  expect(later.trace.run.kind).toBe('additional');
  expect(reasons(later.trace.run.before!)).toEqual(NO_WAGE);
  expect(explainStatutory(later.st, 'bonus').traceStatus).toBe('recorded');
  // Wages first, then a run without any for SOCSO, SKBBK and EIS: as before, only EPF on the bonus is added.
  const bonus = await slip(second, paid);
  expect(bonus.money).toEqual([55, 65, 0, 0, 0, 0, 0]);
  expect(reasons(bonus.trace)).toEqual([undefined, undefined, undefined, undefined]);
  expect(explainStatutory(bonus.st, 'bonus').traceStatus).toBe('recorded');
});

it('wages in a bonus run, then a monthly run with none: the monthly run adds nothing', async () => {
  const none = await hire('Fictional Aina', 1000, 1000);
  const first = await bonusRun([[none, 'SPECIALX', 1000]]);
  expect((await slip(first, none)).money).toEqual(ON_1000);
  const second = await slip(await monthlyRun(), none);
  expect(second.money).toEqual(NOTHING);
  expect(second.net).toBe(0);
  // The working is the whole month's, which did have wages: it names the RM1,000 row and what was already charged.
  expect(second.trace.run.kind).toBe('restate');
  expect(reasons(second.trace)).toEqual([undefined, undefined, undefined, undefined]);
  expect(second.trace.socso.band).toEqual({ from: 900.01, upTo: 1000 });
  expect(explainStatutory(second.st, 'regular').traceStatus).toBe('recorded');
});

it('an open run processed before this change is put right when it is processed again', async () => {
  const none = await hire('Fictional Aina', 1000, 1000);
  const batchId = await monthlyRun();
  const now = await slip(batchId, none);
  // The payslip as payroll wrote it before: the first row of SOCSO, SKBBK and EIS, and a net below zero.
  const firstRow = (employee: number, employer: number) => ({ wage: 0, band: { from: 0, upTo: 30 }, scheduleEmployee: employee, scheduleEmployer: employer, employee, employer });
  const charged = { socsoEmployee: 0.1, socsoEmployer: 0.4, socsoSkbbk: 0.2, eisEmployee: 0.05, eisEmployer: 0.05 };
  await owner.db.update(schema.payslip).set({ netPay: '-0.35', totalDeductions: '1000.35', statutory: {
    ...now.st, ...charged,
    statutoryTrace: { ...now.trace, socso: { category: 1, ...firstRow(0.1, 0.4) }, skbbk: firstRow(0.2, 0), eis: firstRow(0.05, 0.05),
      run: { ...now.trace.run, thisRun: { ...now.trace.run.thisRun, ...charged } } },
  } }).where(eq(schema.payslip.id, now.row.id));
  const old = await slip(batchId, none);
  expect(old.money).toEqual([0, 0, 0.1, 0.4, 0.2, 0.05, 0.05]);
  expect(explainStatutory(old.st, 'regular').traceStatus, 'its working still opens').toBe('recorded');

  await reprocessSelectedEmployees(a, { batchId, employmentIds: [none], reason: 'No wages this month', idempotencyKey: randomUUID() });
  const after = await slip(batchId, none);
  expect(after.row.version).toBe(now.row.version + 1);
  expect(after.money).toEqual(NOTHING);
  expect(after.net).toBe(0);
  expect(reasons(after.trace)).toEqual(NO_WAGE);
  expect(explainStatutory(after.st, 'regular').traceStatus).toBe('recorded');
});
