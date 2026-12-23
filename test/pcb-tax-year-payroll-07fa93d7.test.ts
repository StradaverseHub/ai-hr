/**
 * 07fa93d7 — PCB BY TAX YEAR, through the real resolver, payroll runs and database.
 *
 * The rule under test: a source dated before 1 January 2027 (a company override, a PCB component, a vendor pack) never
 * supplies the PCB body for a 2027 date, while its EPF, SOCSO, EIS, overtime and HRD Corp bodies keep applying; and
 * every reader of a tax table asks for the pay month's year, whatever day it is opened on.
 *
 * THE CLOCK IS PINNED to 15 January 2027 for the whole file, so nothing here depends on the real date. Every expected
 * PCB is worked by hand from the published tables, in the comment beside it.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { closeBatch, createAdditionalRun, createBatch, generatePayslips, reprocessSelectedEmployees, setPayrollInput, unlockClosedBatch } from '../core/payroll';
import { seedPayrollCycleCatalog } from '../core/payroll-cycle';
import { commitPayrollHistoryImport } from '../core/payroll-history-import';
import { saveTp3 } from '../core/tp3';
import { parseCsvRecords } from '../lib/csv';
import { PAYROLL_HISTORY_HEADERS } from '../lib/payroll-history-import-schema';
import { multiCycleWorksheetMY } from '../localization/my/multicycle-worksheet';
import { crossEmployerPcbExposure } from '../localization/my/reports';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import {
  getActiveStatutoryManyMY,
  getActiveStatutoryResolvedMY,
  PCB_TAX_YEAR_MISMATCH,
  readActiveStatutoryMY,
  saveStatutoryRulesetMY,
  setComponentOverrideMY,
  StatutoryRulesetInvalidError,
} from '../localization/my/statutory-config';
import { DEFAULT_MY_STATUTORY, MY_STATUTORY_2027, STATUTORY_BODIES, type StatutoryBody, type StatutoryRuleset } from '../localization/my/statutory-tables';
import { saveTaxSelectionMY } from '../localization/my/tax-selection';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const NOW = '2027-01-15T12:00:00+08:00';
let b: Base;
let a: SessionContext;

beforeAll(async () => {
  await migrateTestDb();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterAll(async () => {
  vi.useRealTimers();
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  a = adminCtx(b);
});

/** What Postgres jsonb gives back: the open top row is null. */
const stored = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
/** A company's own ruleset: every body differs from the built-in one, so each can be told apart after resolution. */
function ownRuleset(base: StatutoryRuleset = DEFAULT_MY_STATUTORY, pcb: Partial<StatutoryRuleset['pcb']> = {}): StatutoryRuleset {
  const own = stored(base);
  own.epf.employeeRate = 0.12;
  own.socso.verifiedUpTo = 5_999;
  own.eis.rates = { ...own.eis.rates, employee: 0.003 };
  own.ot.wageCeiling = 4_321;
  own.hrdf = { ...own.hrdf!, optionalRate: 0.004 };
  own.pcb = { ...own.pcb, ...pcb, reliefs: { ...own.pcb.reliefs, individual: own.pcb.reliefs.individual + 500 } };
  return own;
}
const insertOverride = (effectiveFrom: string, data: StatutoryRuleset, version = 'own-2026') =>
  owner.db.insert(schema.statutoryRuleset).values({ tenantId: b.tenantId, country: 'MY', version, effectiveFrom, data });
const insertComponent = (body: StatutoryBody, effectiveFrom: string, data: unknown, version = `${body}-own`) =>
  owner.db.insert(schema.statutoryComponentOverride).values({ tenantId: b.tenantId, country: 'MY', body, version, effectiveFrom, data: data as object });
async function insertPack(effectiveFrom: string, data: StatutoryRuleset) {
  await owner.db.insert(schema.statutorySigningKey).values({
    keyId: 'k1', publicKey: 'x', status: 'active', certifiedAt: new Date('2026-01-01T00:00:00Z'), expiresAt: new Date('2099-01-01T00:00:00Z'), trustSequence: 1,
  });
  await owner.db.insert(schema.statutoryPack).values({
    country: 'MY', schemaVersion: 1, packVersion: '2026.06.01', rulesetVersion: 'pack-2026', effectiveFrom, data, checksum: 'c', signedKeyId: 'k1',
    issuedAt: new Date('2026-05-01T00:00:00Z'), validUntil: new Date('2099-01-01T00:00:00Z'),
  });
}
const resolve = (asOf: string) => withTenant(a, (tx) => getActiveStatutoryResolvedMY(tx, { asOf }));
const OTHER_BODIES = STATUTORY_BODIES.filter((body) => body !== 'pcb');

describe('which source supplies PCB', () => {
  it('nothing stored: the built-in set of the year, and the 2026 object itself until 31 December 2026', async () => {
    const december = await resolve('2026-12-31'), january = await resolve('2027-01-31');
    expect(december.ruleset).toBe(DEFAULT_MY_STATUTORY);
    expect(december).toMatchObject({ version: '2026.11', source: 'default', effectiveFrom: null });
    expect(january.ruleset).toBe(MY_STATUTORY_2027);
    expect(january).toMatchObject({ version: '2027.1', source: 'default', effectiveFrom: '2027-01-01' });
  });

  it.each(['override', 'pack'] as const)('a 2026 %s stops supplying PCB on 1 January 2027 and keeps every other body', async (kind) => {
    const own = ownRuleset();
    if (kind === 'override') await insertOverride('2026-03-01', own);
    else await insertPack('2026-06-01', own);
    const version = kind === 'override' ? 'own-2026' : 'pack-2026';

    const december = await resolve('2026-12-31');
    expect(december.version).toBe(version);
    expect(december.ruleset, 'December 2026 is the stored ruleset, untouched').toEqual(own);
    for (const body of STATUTORY_BODIES) expect(december.components[body], body).toMatchObject({ version, source: kind });

    const january = await resolve('2027-01-31');
    expect(january.ruleset.pcb).toBe(MY_STATUTORY_2027.pcb);
    for (const body of OTHER_BODIES) {
      expect(january.ruleset[body], body).toEqual(own[body]);
      expect(january.components[body], body).toMatchObject({ version, source: kind });
    }
    expect(january.components.pcb).toEqual({ version: '2027.1', source: 'default', effectiveFrom: '2027-01-01' });
    // Two tables in one answer: the version names both, and the source stays that of the bodies it still supplies.
    expect(january).toMatchObject({ version: `2027.1+${version}`, source: kind });
    expect(january.ruleset.version).toBe(`2027.1+${version}`);
  });

  it('a 2026 PCB component stops with the year; components of the other bodies go on', async () => {
    const own = ownRuleset();
    await insertComponent('pcb', '2026-07-01', own.pcb);
    for (const body of OTHER_BODIES) await insertComponent(body, '2026-07-01', own[body]);

    const december = await resolve('2026-12-31'), january = await resolve('2027-01-31');
    expect(december.ruleset.pcb).toEqual(own.pcb);
    expect(december.components.pcb).toMatchObject({ version: 'pcb-own', source: 'component' });
    expect(january.ruleset.pcb).toBe(MY_STATUTORY_2027.pcb);
    expect(january.components.pcb).toMatchObject({ version: '2027.1', source: 'default' });
    for (const body of OTHER_BODIES) {
      expect(january.ruleset[body], body).toEqual(own[body]);
      expect(january.components[body], body).toMatchObject({ version: `${body}-own`, source: 'component' });
    }
  });

  it('a company’s own 2027 figures do supply 2027, from their date', async () => {
    await insertOverride('2026-03-01', ownRuleset());
    await insertOverride('2027-02-01', ownRuleset(MY_STATUTORY_2027), 'own-2027');
    expect((await resolve('2027-01-31')).ruleset.pcb.reliefs.individual).toBe(12_000);
    const february = await resolve('2027-02-28');
    expect(february.ruleset.pcb.reliefs.individual).toBe(12_500);
    expect(february.version).toBe('own-2027');
  });

  it('a stamped table never supplies another year, whatever its date', async () => {
    // A 2027 table dated in 2026 (the save refuses it; a row could still arrive another way).
    await insertComponent('pcb', '2026-11-01', stored(MY_STATUTORY_2027.pcb), 'too-early');
    expect((await resolve('2026-11-30')).ruleset.pcb).toBe(DEFAULT_MY_STATUTORY.pcb);
    // And it still does not supply 2027, because its date is in 2026.
    expect((await resolve('2027-01-31')).components.pcb.source).toBe('default');
  });

  it('several dates resolve from one set of reads to the same answers', async () => {
    await insertOverride('2026-03-01', ownRuleset());
    const many = await withTenant(a, (tx) => getActiveStatutoryManyMY(tx, ['2027-01-31', '2026-12-31', '2026-01-31', '2026-12-31']));
    expect([...many.keys()]).toEqual(['2026-01-31', '2026-12-31', '2027-01-31']);
    for (const [asOf, answer] of many) expect(answer, asOf).toEqual(await resolve(asOf));
  });
});

describe('a saved table stays in its own year', () => {
  const save = (effectiveFrom: string, data: StatutoryRuleset, sections?: readonly StatutoryBody[]) =>
    saveStatutoryRulesetMY(a, { effectiveFrom, version: `saved-${effectiveFrom}`, data, sections });
  const refused = (work: Promise<unknown>) =>
    expect(work).rejects.toSatisfy((e: unknown) => e instanceof StatutoryRulesetInvalidError && e.problems.includes(PCB_TAX_YEAR_MISMATCH));
  const rows = () => owner.db.select().from(schema.statutoryRuleset).where(eq(schema.statutoryRuleset.tenantId, b.tenantId));

  it('refuses 2027 PCB dated in 2026 and 2026 PCB dated in 2027, and writes nothing', async () => {
    await refused(save('2026-12-31', stored(MY_STATUTORY_2027), ['pcb']));
    await refused(save('2027-01-01', stored(DEFAULT_MY_STATUTORY), ['pcb']));
    await refused(save('2027-01-01', stored(DEFAULT_MY_STATUTORY), STATUTORY_BODIES));
    await refused(save('2027-01-01', stored(DEFAULT_MY_STATUTORY)));
    await refused(setComponentOverrideMY(a, { body: 'pcb', effectiveFrom: '2026-12-31', version: 'x', data: stored(MY_STATUTORY_2027.pcb) }));
    await refused(setComponentOverrideMY(a, { body: 'pcb', effectiveFrom: '2027-01-01', version: 'x', data: stored(DEFAULT_MY_STATUTORY.pcb) }));
    expect(await rows()).toEqual([]);
    expect(await owner.db.select().from(schema.statutoryComponentOverride).where(eq(schema.statutoryComponentOverride.tenantId, b.tenantId))).toEqual([]);
  });

  it('accepts each in its own year', async () => {
    await save('2026-12-31', stored(DEFAULT_MY_STATUTORY), ['pcb']);
    await save('2027-01-01', stored(MY_STATUTORY_2027), ['pcb']);
    await setComponentOverrideMY(a, { body: 'pcb', effectiveFrom: '2027-01-01', version: 'x', data: stored(MY_STATUTORY_2027.pcb) });
    expect((await rows()).map((r) => (r.data as StatutoryRuleset).pcb.taxYear).sort()).toEqual([2027, undefined]);
  });

  it('an EPF edit opened on the 2026 figures and dated in 2027 carries the 2027 PCB, not the one it was opened with', async () => {
    const opened = stored((await readActiveStatutoryMY(a, { asOf: '2026-12-20' })).ruleset);
    opened.epf.employeeRate = 0.115;
    await save('2027-01-01', opened, ['epf']);
    const january = await resolve('2027-01-31');
    expect(january.ruleset.epf.employeeRate).toBe(0.115);
    expect(january.ruleset.pcb.reliefs.individual).toBe(12_000);
    expect(january.ruleset.pcb.taxYear).toBe(2027);
    expect(january.version, 'one saved version supplies every body').toBe('saved-2027-01-01');
  });

  it('a PCB edit stores the other bodies as they are on its date, not as they were on the day it opened', async () => {
    const opened = stored((await readActiveStatutoryMY(a, { asOf: '2027-01-15' })).ruleset);
    const raised = stored(MY_STATUTORY_2027);
    raised.epf.employeeRate = 0.12;
    await insertOverride('2027-02-01', raised, 'epf-february');
    opened.pcb.reliefs.individual = 12_345;
    await save('2027-03-01', opened, ['pcb']);
    const march = await resolve('2027-03-31');
    expect(march.ruleset.pcb.reliefs.individual).toBe(12_345);
    expect(march.ruleset.epf.employeeRate).toBe(0.12);
  });
});

type Slip = { pcb: number; version: string; componentVersions?: Record<string, string>; pcbMeta: { ytdNet: number; pcbPaid: number } };
let serial = 0;
async function hire(name: string, p: { basic: number; from: string; category?: 1 | 2 | 3; children?: number }) {
  serial += 1;
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `year${serial}@fixture.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: p.from,
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: p.basic, monthlyAllowance: 0, effectiveFrom: p.from });
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: `9001010${String(12_345 + serial)}`, taxCategory: p.category ?? 1, numChildren: p.children ?? 0 });
  return e;
}
const slipOf = async (batchId: string, employmentId: string) => {
  const [slip] = await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
  return slip.statutory as unknown as Slip;
};
async function run(payPeriod: string, companyId = b.companyId) {
  const { batchId } = await createBatch(a, { companyId, payPeriod });
  await generatePayslips(a, { batchId });
  return batchId;
}

describe('payroll runs on both sides of New Year', () => {
  /*
   * RM120,000 a month from December 2026; EPF relief capped at RM4,000; no spouse or children.
   *   December 2026, the only month of the year: P = 120,000 − 4,000 − 9,000 = 107,000
   *     2026 table: 7,000 × 25% + 9,400 = 11,150.00        (on the 2027 table: 104,000 → 4,000 × 24% + 9,100 = 10,060.00)
   *   January 2027, projected over twelve months: P = 1,440,000 − 4,000 − 12,000 = 1,424,000
   *     2027 table: (424,000 × 30% + 247,600) / 12 = 31,233.33, paid as 31,233.35
   *                                                        (on the 2026 table: 1,427,000 → 367,960 / 12 = 30,663.35)
   */
  const DECEMBER = 11_150, JANUARY = 31_233.35;

  it('December 2026 and January 2027 side by side, processed on the same day in January', async () => {
    const e = await hire('Year End', { basic: 120_000, from: '2026-12-01' });
    const december = await slipOf(await run('2026-12'), e.employmentId);
    const january = await slipOf(await run('2027-01'), e.employmentId);
    expect([december.pcb, december.version]).toEqual([DECEMBER, '2026.11']);
    expect([january.pcb, january.version]).toEqual([JANUARY, '2027.1']);
    expect(january.pcbMeta, 'a new tax year starts from zero').toMatchObject({ ytdNet: 0, pcbPaid: 0 });
    for (const slip of [december, january]) expect(slip.componentVersions, 'one table for every body needs no second stamp').toBeUndefined();
  });

  it('January 2027 for RM8,000 is 458.35, and 514.20 a year earlier', async () => {
    const e = await hire('Exhibit Pay', { basic: 8_000, from: '2026-01-01' });
    expect((await slipOf(await run('2026-01'), e.employmentId)).pcb).toBe(514.2);
    expect((await slipOf(await run('2027-01'), e.employmentId)).pcb).toBe(458.35);
  });

  it('a December run closed, reopened and recalculated in January keeps the 2026 table', async () => {
    await setModule(b.tenantId, 'multi_cycle_payroll', 'active'); // recalculating chosen employees belongs to this module
    const e = await hire('Reopened', { basic: 120_000, from: '2026-12-01' });
    const batchId = await run('2026-12');
    const before = await slipOf(batchId, e.employmentId);
    await closeBatch(a, { batchId });
    await setSetting(b.tenantId, 'payroll.unlock_enabled', true);
    const unlocker = await entitledCtx(b);
    await unlockClosedBatch(unlocker, { batchId, reason: 'Fictional correction after New Year' });
    // A changed salary, so the recalculation cannot pass by leaving the old payslip in place:
    // P = 130,000 − 4,000 − 9,000 = 117,000 → 17,000 × 25% + 9,400 = 13,650.00 (2027 table: 12,460.00).
    await setCompensation(a, { employmentId: e.employmentId, basicSalary: 130_000, monthlyAllowance: 0, effectiveFrom: '2026-12-01' });
    await reprocessSelectedEmployees(unlocker, { batchId, employmentIds: [e.employmentId], reason: 'Fictional correction after New Year' });
    const after = await slipOf(batchId, e.employmentId);
    expect(before.pcb).toBe(DECEMBER);
    expect([after.pcb, after.version]).toEqual([13_650, '2026.11']);
  });

  it('a company on its own 2026 ruleset: the January payslip names both tables', async () => {
    // Saved the way an administrator saves it: every body, under the company's own version name.
    await saveStatutoryRulesetMY(a, { effectiveFrom: '2026-01-01', version: 'own-2026', data: stored(DEFAULT_MY_STATUTORY) });
    const e = await hire('Own Ruleset', { basic: 120_000, from: '2026-12-01' });
    const december = await slipOf(await run('2026-12'), e.employmentId);
    const january = await slipOf(await run('2027-01'), e.employmentId);
    expect([december.pcb, december.version, december.componentVersions]).toEqual([DECEMBER, 'own-2026', undefined]);
    expect([january.pcb, january.version]).toEqual([JANUARY, '2027.1+own-2026']);
    expect(january.componentVersions).toEqual({ epf: 'own-2026', socso: 'own-2026', eis: 'own-2026', ot: 'own-2026', hrdf: 'own-2026', pcb: '2027.1' });
  });

  it('LHDN Exhibit 5 for a February joiner whose Form TP3 carries January: 95.00', async () => {
    const e = await hire('February Joiner', { basic: 5_500, from: '2027-02-01', category: 3, children: 3 });
    await saveTp3(a, {
      personId: e.personId, assessmentYear: 2027, deductionMonth: 1, previousEmployers: [{ name: 'Fictional Former Employer' }],
      sectionC: { c1: { amount: 5_500 }, c3: { amount: 605 }, c5: { amount: 95 } },
    });
    const february = await slipOf(await run('2027-02'), e.employmentId);
    expect(february.pcbMeta).toMatchObject({ ytdNet: 4_895, pcbPaid: 95 });
    expect([february.pcb, february.version]).toEqual([95, '2027.1']);
  });
});

describe('the other readers follow the pay month', () => {
  it('a worksheet opened after New Year replays December on 2026 and January on 2027', async () => {
    await setModule(b.tenantId, 'multi_cycle_payroll', 'active');
    a = await entitledCtx(b);
    const e = await hire('Two Runs', { basic: 120_000, from: '2026-12-01' });
    for (const payPeriod of ['2026-12', '2027-01']) {
      await run(payPeriod);
      const extra = await createAdditionalRun(a, { companyId: b.companyId, payPeriod, runType: 'bonus' });
      await setPayrollInput(a, { batchId: extra.batchId, employmentId: e.employmentId, overtimeAmount: 0, bonusAmount: 10_000 });
      await generatePayslips(a, { batchId: extra.batchId });
    }
    const w = await multiCycleWorksheetMY(a, { companyIds: [b.companyId] });
    expect(w.employeeMonthsCompared).toBe(2);
    expect(w.rows.map((r) => r.verdict)).toEqual(['already_aggregated', 'already_aggregated']);
    for (const row of w.rows) expect(row.monthAsOne.pcb, row.period).toBe(row.paid.pcb);
    expect(w.replayVersion).toBe('2026.11, 2027.1');
    expect(w.illustration.version, 'the worked example belongs to no month: it uses the day it is opened').toBe('2027.1');
  });

  it('pay from two employers is compared on the table of its own month', async () => {
    const e = await hire('Two Employers', { basic: 8_000, from: '2025-01-01' });
    const [second] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Acme Two Sdn Bhd' }).returning({ id: schema.company.id });
    const [other] = await owner.db.insert(schema.employment).values({ tenantId: b.tenantId, personId: e.personId, companyId: second.id, hiredOn: '2025-01-01' })
      .returning({ id: schema.employment.id });
    await setCompensation(a, { employmentId: other.id, basicSalary: 8_000, effectiveFrom: '2025-01-01' });
    await saveTaxSelectionMY(a, { employmentId: other.id, expectedCompanyId: second.id, scheme: 'resident' });
    // RM16,000 a month together. 2026: P 179,000 → (79,000 × 25% + 9,400) / 12 = 2,429.20. 2027: P 176,000 →
    // (26,000 × 25% + 21,100) / 12 = 2,300.00.
    for (const [period, summed, combined] of [['2026-01', 1_028.4, 2_429.2], ['2027-01', 916.7, 2_300]] as const) {
      for (const companyId of [b.companyId, second.id]) await run(period, companyId);
      const [row] = await crossEmployerPcbExposure(a, period);
      expect([row.summedMtd, row.combinedMtd], period).toEqual([summed, combined]);
    }
  });

  it('an imported month names the set of its own year', async () => {
    await owner.db.update(schema.company).set({ companyLabel: 'ACME' }).where(eq(schema.company.id, b.companyId));
    await seedPayrollCycleCatalog(a, b.companyId);
    await owner.db.insert(schema.payComponent).values({ tenantId: b.tenantId, code: 'BASIC', name: 'Basic salary', kind: 'allowance', displayCategory: 'basic' });
    const { employmentId } = await hireEmployee(a, {
      person: { fullName: 'Imported Months', primaryEmail: 'imported@fixture.test' },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', employeeCode: 'EY001', hiredOn: '2026-01-01',
    });
    const lines = ['202612', '202701'].flatMap((period) =>
      [['BASIC', '5000.00'], ['EEEPF', '550.00'], ['EESOCSO', '24.75'], ['EEEIS', '9.90'], ['PCB', '100.00']].map(([code, amount]) => ['EY001', period, 'ME', code, 'ACME', amount, '1'].join(',')));
    await commitPayrollHistoryImport(a, { companyId: b.companyId, records: parseCsvRecords([PAYROLL_HISTORY_HEADERS.join(','), ...lines].join('\n')).records });
    const slips = await owner.db.select({ period: schema.payrollBatch.payPeriod, statutory: schema.payslip.statutory }).from(schema.payslip)
      .innerJoin(schema.payrollBatch, eq(schema.payrollBatch.id, schema.payslip.batchId)).where(eq(schema.payslip.employmentId, employmentId)).orderBy(schema.payrollBatch.payPeriod);
    expect(slips.map((s) => [s.period, (s.statutory as unknown as Slip).version])).toEqual([['2026-12', '2026.11'], ['2027-01', '2027.1']]);
  });
});
