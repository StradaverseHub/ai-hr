/**
 * 84c6bd0d (Release B) — P₂'s Table 1 row on the PCB detail page's Step 3 CS line.
 *
 * The engine records M, R and B for P only; for P₂ it records the RESULT, CS. `pcbAdditionalBand` looks P₂'s
 * row up with the engine's own band function (`annualTaxFor`, via the pack) in the ruleset the kernel
 * resolves at the period end, and returns it ONLY when that ruleset's version is the one stamped on the
 * payslip AND the row reproduces the recorded CS to the sen. Otherwise NULL, and the page keeps the symbolic
 * formula with CS shown as recorded. It is scope-checked, fails closed and writes nothing.
 *
 * Every person, company and amount here is fictional. Table 1 rows below are written out by hand from the
 * LHDN 2026 MTD specification, never read from the code under test.
 */
import {randomUUID} from 'node:crypto';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {withTenant, type SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createBatch, generatePayslips, setPayrollInput} from '../core/payroll';
import {listProcessedPayslipsAcross, payslipForReview} from '../core/payroll-view';
import {explainPcb} from '../core/pcb-explain';
import {payslipProvenance} from '../core/payslip-recompute';
import {pcbAdditionalBand} from '../packs/payroll/service';
import {pcbP2BandQuery} from '../app/payroll/pcb-detail/lhdn-steps';
import {getActiveStatutoryMY} from '../localization/my/statutory-config';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {adminCtx, closeAll, entitledCtx, migrateTestDb, resetDb, seedBase, setModule, type Base} from './harness';

/** LHDN 2026 Table 1, Categories 1 and 3 (B for Category 2 differs only in the first two taxable rows). */
const TABLE_1_CAT13 = [
  {upTo: 5000, M: 0, R: 0, B: 0},
  {upTo: 20000, M: 5000, R: 0.01, B: -400},
  {upTo: 35000, M: 20000, R: 0.03, B: -250},
  {upTo: 50000, M: 35000, R: 0.06, B: 600},
  {upTo: 70000, M: 50000, R: 0.11, B: 1500},
  {upTo: 100000, M: 70000, R: 0.19, B: 3700},
  {upTo: 400000, M: 100000, R: 0.25, B: 9400},
  {upTo: 600000, M: 400000, R: 0.26, B: 84400},
  {upTo: 2000000, M: 600000, R: 0.28, B: 136400},
  {upTo: Infinity, M: 2000000, R: 0.3, B: 528400},
];

let b: Base, ctx: SessionContext;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'payroll', 'active');
  ctx = await entitledCtx(b);
});
afterAll(closeAll);

async function hire(name: string) {
  return hireEmployee(ctx, {person: {fullName: name, primaryEmail: randomUUID() + '@fixture.test'}, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-01-01'});
}
const activeVersion = (asOf: string) => withTenant(ctx, tx => getActiveStatutoryMY(tx, {asOf})).then(r => r.version);

describe('84c6bd0d — pcbAdditionalBand names P₂’s Table 1 row only when it reproduces the recorded CS', () => {
  it('a recorded CS the row reproduces to the sen: M, R and B come back', async () => {
    const {employmentId} = await hire('Fictional Bracket Subject');
    const version = await activeVersion('2026-09-30');
    // P₂ = 141,475.00, Category 2 → the 100,001 – 400,000 row: (141,475 − 100,000) × 25% + 9,400 = 19,768.75.
    const ask = {companyIds: [b.companyId], employmentId, payPeriod: '2026-09', P2: 141475, CS: 19768.75, category: 2, rulesetVersion: version};
    expect(await pcbAdditionalBand(ctx, ask)).toEqual({M: 100000, R: 0.25, B: 9400});
    // A rebate row whose formula is negative: the engine floors the year's tax at 0, and so does the check.
    // P₂ = 15,000.00, Category 1 → (15,000 − 5,000) × 1% − 400 = −300 → CS 0.00.
    expect(await pcbAdditionalBand(ctx, {...ask, P2: 15000, CS: 0, category: 1})).toEqual({M: 5000, R: 0.01, B: -400});
  });

  it('a CS the row does NOT reproduce to the sen, or another ruleset version, gets nothing', async () => {
    const {employmentId} = await hire('Fictional Mismatch Subject');
    const version = await activeVersion('2026-09-30');
    const ask = {companyIds: [b.companyId], employmentId, payPeriod: '2026-09', P2: 141475, CS: 19768.75, category: 2, rulesetVersion: version};
    expect(await pcbAdditionalBand(ctx, {...ask, CS: 19768.76}), 'one sen off').toBeNull();
    expect(await pcbAdditionalBand(ctx, {...ask, CS: 19768.74}), 'one sen under').toBeNull();
    expect(await pcbAdditionalBand(ctx, {...ask, rulesetVersion: version + '-other'}), 'a different table version').toBeNull();
    expect(await pcbAdditionalBand(ctx, {...ask, rulesetVersion: null}), 'an unstamped payslip').toBeNull();
    expect(await pcbAdditionalBand(ctx, {...ask, payPeriod: '2026-13'}), 'an unreadable period').toBeNull();
  });

  it('fails closed for empty and foreign scopes and for another tenant', async () => {
    const {employmentId} = await hire('Fictional Scope Subject');
    const version = await activeVersion('2026-09-30');
    const ask = {companyIds: [b.companyId], employmentId, payPeriod: '2026-09', P2: 141475, CS: 19768.75, category: 2, rulesetVersion: version};
    expect(await pcbAdditionalBand(ctx, {...ask, companyIds: []})).toBeNull();
    expect(await pcbAdditionalBand(ctx, {...ask, companyIds: [randomUUID()]})).toBeNull();
    expect(await pcbAdditionalBand(ctx, {...ask, employmentId: randomUUID()})).toBeNull();
    const other = await seedBase();
    await setModule(other.tenantId, 'payroll', 'active');
    expect(await pcbAdditionalBand(await entitledCtx(other), ask)).toBeNull();
  });

  it('end to end: a real bonus month’s recorded P₂ and CS, through the same question the page asks', async () => {
    const a = adminCtx(b);
    const e = await hire('Fictional Bonus Month');
    await setCompensation(a, {employmentId: e.employmentId, basicSalary: 12000, monthlyAllowance: 800, effectiveFrom: '2026-01-01'});
    await setStatutoryProfileMY(a, {personId: e.personId, icNumber: '900101011601', taxCategory: 1});
    const {batchId} = await createBatch(a, {companyId: b.companyId, payPeriod: '2026-03'});
    await setPayrollInput(a, {batchId, employmentId: e.employmentId, overtimeAmount: 0, bonusAmount: 30000, zakat: 0});
    await generatePayslips(a, {batchId});

    const [listed] = await listProcessedPayslipsAcross(a, {companyIds: [b.companyId], employmentId: e.employmentId});
    const row = await payslipForReview(a, {companyIds: [b.companyId], payslipId: listed.id});
    const x = explainPcb(row!.statutory, null);
    if (x.kind !== 'mtd') throw new Error('unreachable — a resident bonus month is an MTD month');
    const q = pcbP2BandQuery(x, payslipProvenance(row!.statutory).rulesetVersion);
    expect(q, 'premise: §D.2 ran and the payslip carries its ruleset version').not.toBeNull();

    const band = await pcbAdditionalBand(a, {companyIds: [b.companyId], employmentId: e.employmentId, payPeriod: row!.payPeriod, ...q!});
    // The row the published table gives for the recorded P₂, and the recorded CS it must reproduce.
    const expected = TABLE_1_CAT13.find(r => q!.P2 <= r.upTo)!;
    expect(band).toEqual({M: expected.M, R: expected.R, B: expected.B});
    expect(Math.round(Math.max(0, (q!.P2 - expected.M) * expected.R + expected.B) * 100)).toBe(Math.round(q!.CS * 100));

    // The same payslip with its CS disturbed by one sen is shown as recorded.
    expect(await pcbAdditionalBand(a, {companyIds: [b.companyId], employmentId: e.employmentId, payPeriod: row!.payPeriod, ...q!, CS: q!.CS + 0.01})).toBeNull();
  });
});
