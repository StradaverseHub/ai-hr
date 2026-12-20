/**
 * Board e742b5d2 — the EPF Contribution Rounding Method on REAL payslips, through the company setting's owner, the
 * payroll kernel and the database. Fictional fixtures only. Expected figures are hand-worked:
 *
 *   Top-up +1% employee, basic RM6,250 (citizen, 36):
 *     Round by Table        6,250 → 6,300; 12% × 6,300 = 756; employer the 6,300 row, 12% × 6,300 = 756.
 *     Round to Next Ringgit 12% × 6,250 = 750; employer 756 (the table, no top-up on that side).
 *   Manual 11% / 13%, basic RM4,985:
 *     table 11% / 13% × 5,000 = 550 / 650; next 11% × 4,985 = 548.35 → 549, 13% × 4,985 = 648.05 → 649.
 *   Semi-Auto 11%, basic RM4,985: table 550; next 549 is below the 5,000 row's 550, so 550. Employer the row, 650.
 *   Auto, basic RM4,985: the 5,000 row, 550 / 650, under both settings.
 *
 * It proves: a never-set company is Round by Table; a saved choice is read by every later process and reprocess;
 * a closed payroll refuses reprocessing and keeps its stored figures byte for byte; the audit event carries the
 * old and new choice only on a real change; an Organization statutory save does not reset it; an administrator of
 * another company is refused (and RLS refuses a direct write); the explanation names the method.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { closeBatch, createBatch, generatePayslips, reprocessSelectedEmployees } from '../core/payroll';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import {
  CompanyEpfRoundingError,
  getCompanyStatutoryMY,
  listCompanyEpfRoundingMY,
  setCompanyStatutoryMY,
} from '../localization/my/company-statutory';
import { mapEpfUiMode } from '../lib/epf-mode-map';
import { explainStatutory } from '../core/statutory-explain';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, createAppUser, entitledCtx, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

let base: Base;
let a: SessionContext;
const today = todayInKualaLumpur();
const period = today.slice(0, 7);
const start = `${today.slice(0, 4)}-01-01`;

type Stat = { epfEmployee: number; epfEmployer: number; epfWorking?: Record<string, unknown> };

let icSerial = 0;
async function hire(name: string, basic: number, epf: ReturnType<typeof mapEpfUiMode> | null) {
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `${name.toLowerCase().replaceAll(' ', '-')}@example.invalid` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: start,
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: start });
  // Born 1 January 1990: a Malaysian citizen below 60, KWSP Part A.
  // Distinct fictional IC numbers, one per employee.
  icSerial += 1;
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: `90010101${String(1230 + icSerial)}`, ...(epf ?? {}) });
  return e;
}
async function slipOf(batchId: string, employmentId: string) {
  const [row] = await owner.db.select().from(schema.payslip)
    .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
  expect(row, 'payslip exists').toBeTruthy();
  return row!;
}
const statOf = (row: { statutory: unknown }) => row.statutory as Stat;
const figures = async (batchId: string, employmentId: string) => {
  const st = statOf(await slipOf(batchId, employmentId));
  return [st.epfEmployee, st.epfEmployer];
};
const storedRounding = async (companyId: string) => {
  const [row] = await owner.db.select({ v: schema.companyStatutoryMy.epfRateRounding }).from(schema.companyStatutoryMy)
    .where(eq(schema.companyStatutoryMy.companyId, companyId));
  return row?.v ?? null;
};
const statutoryRowId = async (companyId: string) => {
  const [row] = await owner.db.select({ id: schema.companyStatutoryMy.id }).from(schema.companyStatutoryMy)
    .where(eq(schema.companyStatutoryMy.companyId, companyId));
  return row!.id;
};

beforeAll(async () => { await migrateTestDb(); });
beforeEach(async () => {
  await resetDb(); base = await seedBase();
  // Selective reprocess (the Reprocess button) is part of the multi-cycle payroll module.
  await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
  a = await entitledCtx(base);
});
afterAll(async () => { await closeAll(); });

describe('e742b5d2 — the company rounding method through process, reprocess and close', () => {
  it('Round by Table by default; a saved Round to Next Ringgit is read on reprocess; Auto never moves; closed payroll is never recalculated', async () => {
    const topup = await hire('Fictional Topup Employee', 6250, mapEpfUiMode('voluntary_percentage', '1', ''));
    const manual = await hire('Fictional Manual Employee', 4985, mapEpfUiMode('manual_percentage', '11', '13'));
    const semi = await hire('Fictional Semi Employee', 4985, mapEpfUiMode('semi_auto', '11', ''));
    const auto = await hire('Fictional Auto Employee', 4985, null);
    const all = [topup, manual, semi, auto].map((e) => e.employmentId);

    // Never set: the column is NULL (or there is no row) and reads as Round by Table.
    expect(await storedRounding(base.companyId)).toBeNull();
    expect(await listCompanyEpfRoundingMY(a, [base.companyId])).toEqual([
      { companyId: base.companyId, name: expect.any(String), rounding: 'table' },
    ]);

    const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: period });
    await generatePayslips(a, { batchId });
    expect(await figures(batchId, topup.employmentId)).toEqual([756, 756]);
    expect(await figures(batchId, manual.employmentId)).toEqual([550, 650]);
    expect(await figures(batchId, semi.employmentId)).toEqual([550, 650]);
    expect(await figures(batchId, auto.employmentId)).toEqual([550, 650]);
    const tableTopup = statOf(await slipOf(batchId, topup.employmentId));
    expect(tableTopup.epfWorking).toMatchObject({ category: 'topup_percentage', rounding: 'table', roundedWage: 6300, increment: 100 });
    // The Auto payslip's EPF as the run recorded it: figures, mode and the lookup trace.
    const autoEpf = async () => {
      const st = (await slipOf(batchId, auto.employmentId)).statutory as Stat & { epfMode?: string; statutoryTrace?: { epf?: unknown } };
      return { employee: st.epfEmployee, employer: st.epfEmployer, mode: st.epfMode, working: st.epfWorking ?? null, trace: st.statutoryTrace?.epf ?? null };
    };
    const autoBefore = await autoEpf();
    expect(autoBefore).toMatchObject({ employee: 550, employer: 650, working: null });

    // The administrator chooses Round to Next Ringgit; every later reprocess reads the latest saved setting.
    await setCompanyStatutoryMY(a, { companyId: base.companyId, epfRateRounding: 'next_ringgit' });
    expect(await storedRounding(base.companyId)).toBe('next_ringgit');
    await reprocessSelectedEmployees(a, { batchId, employmentIds: all, reason: 'EPF rounding method changed' });
    expect(await figures(batchId, topup.employmentId)).toEqual([750, 756]);
    expect(await figures(batchId, manual.employmentId)).toEqual([549, 649]);
    expect(await figures(batchId, semi.employmentId)).toEqual([550, 650]);
    expect(await figures(batchId, auto.employmentId)).toEqual([550, 650]);
    // Auto (statutory) never reads the setting: its EPF figures, mode and recorded lookup are unchanged.
    expect(await autoEpf()).toEqual(autoBefore);

    const nextTopup = statOf(await slipOf(batchId, topup.employmentId));
    expect(nextTopup.epfWorking).toMatchObject({ category: 'topup_percentage', rounding: 'next_ringgit', actualWage: 6250 });
    expect(nextTopup.epfWorking).not.toHaveProperty('roundedWage');
    const ex = explainStatutory(nextTopup, 'regular');
    expect(ex.epfWorking).toMatchObject({ rounding: 'next_ringgit', finalEmployee: 750, finalEmployer: 756 });
    const semiWorking = statOf(await slipOf(batchId, semi.employmentId)).epfWorking;
    expect(semiWorking).toMatchObject({ rounding: 'next_ringgit', employee: { formulaAmount: 549, statutoryAmount: 550, amount: 550 } });

    // Close the month, then change the setting back: the closed payroll refuses reprocessing and keeps every figure.
    await closeBatch(a, { batchId });
    const closed = await Promise.all(all.map(async (id) => (await slipOf(batchId, id)).statutory));
    await setCompanyStatutoryMY(a, { companyId: base.companyId, epfRateRounding: 'table' });
    await expect(reprocessSelectedEmployees(a, { batchId, employmentIds: [topup.employmentId], reason: 'try a closed month' })).rejects.toThrow();
    expect(await Promise.all(all.map(async (id) => (await slipOf(batchId, id)).statutory))).toEqual(closed);
    expect(await figures(batchId, topup.employmentId)).toEqual([750, 756]);
  });
});

describe('e742b5d2 — the setting owner: audit, partial saves and company scope', () => {
  it('audits old and new on an actual change only, and an Organization statutory save never resets it', async () => {
    await setCompanyStatutoryMY(a, { companyId: base.companyId, epfRateRounding: 'next_ringgit' });
    const id = await statutoryRowId(base.companyId);
    // First save of a never-set company: Round by Table → Round to Next Ringgit.
    expect(await latestEventPayload(base.tenantId, id, 'company.statutory.my.created')).toEqual({
      companyId: base.companyId, before: { epfRateRounding: 'table' }, after: { epfRateRounding: 'next_ringgit' },
    });
    // Saving the same choice again is not a change: no before/after.
    await setCompanyStatutoryMY(a, { companyId: base.companyId, epfRateRounding: 'next_ringgit' });
    expect(await latestEventPayload(base.tenantId, id, 'company.statutory.my.updated')).toEqual({ companyId: base.companyId });
    // The Organization statutory forms post filing numbers and the HRDF rate, never the rounding method.
    await setCompanyStatutoryMY(a, { companyId: base.companyId, epfEmployerNo: 'EPF-FICTIONAL-1', hrdfStatus: 'mandatory' });
    expect(await storedRounding(base.companyId)).toBe('next_ringgit');
    expect(await getCompanyStatutoryMY(a, base.companyId)).toMatchObject({ epfEmployerNo: 'EPF-FICTIONAL-1', epfRateRounding: 'next_ringgit' });
    // Back to Round by Table: audited, stored as chosen.
    await setCompanyStatutoryMY(a, { companyId: base.companyId, epfRateRounding: 'table' });
    expect(await latestEventPayload(base.tenantId, id, 'company.statutory.my.updated')).toEqual({
      companyId: base.companyId, before: { epfRateRounding: 'next_ringgit' }, after: { epfRateRounding: 'table' },
    });
    expect(await storedRounding(base.companyId)).toBe('table');
  });

  it('refuses an unknown method and a non-Malaysian company before any write', async () => {
    await expect(setCompanyStatutoryMY(a, { companyId: base.companyId, epfRateRounding: 'nearest' as never }))
      .rejects.toMatchObject({ name: 'CompanyEpfRoundingError', code: 'invalid_method' });
    const [sg] = await owner.db.insert(schema.company)
      .values({ tenantId: base.tenantId, legalName: 'Fictional Singapore Pte Ltd', companyLabel: 'FSG', country: 'SG', currency: 'SGD' })
      .returning({ id: schema.company.id });
    await expect(setCompanyStatutoryMY(a, { companyId: sg.id, epfRateRounding: 'next_ringgit' }))
      .rejects.toMatchObject({ code: 'not_my_company' });
    expect(await storedRounding(sg.id)).toBeNull();
    // The card's reader lists Malaysian companies only.
    expect((await listCompanyEpfRoundingMY(a, [base.companyId, sg.id])).map((c) => c.companyId)).toEqual([base.companyId]);
  });

  it('an administrator of another company is refused, and row security refuses a direct write', async () => {
    const [foreign] = await owner.db.insert(schema.company)
      .values({ tenantId: base.tenantId, legalName: 'Fictional Other Sdn Bhd', companyLabel: 'FOS', country: 'MY', currency: 'MYR' })
      .returning({ id: schema.company.id });
    const admin = await hireEmployee(a, {
      person: { fullName: 'Fictional Scoped Administrator', primaryEmail: 'scoped-admin@example.invalid' },
      companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: start,
    });
    const userId = await createAppUser(base.tenantId, admin.personId, 'hr_admin');
    await owner.db.update(schema.roleAssignment).set({ companyId: base.companyId }).where(eq(schema.roleAssignment.appUserId, userId));
    const scoped: SessionContext = { ...adminCtx(base), userId, personId: admin.personId, grants: [{ role: 'hr_admin' as const, companyId: base.companyId }] };

    // Positive control: their own company.
    await setCompanyStatutoryMY(scoped, { companyId: base.companyId, epfRateRounding: 'next_ringgit' });
    expect(await storedRounding(base.companyId)).toBe('next_ringgit');
    // Another company: refused by the owner, nothing written.
    let caught: unknown;
    try { await setCompanyStatutoryMY(scoped, { companyId: foreign.id, epfRateRounding: 'next_ringgit' }); } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(CompanyEpfRoundingError);
    expect((caught as CompanyEpfRoundingError).code).toBe('forbidden');
    expect(await storedRounding(foreign.id)).toBeNull();
    // The database backstop: a direct insert under their session violates the row policy's WITH CHECK.
    await expect(withTenant(scoped, (tx) => tx.insert(schema.companyStatutoryMy)
      .values({ tenantId: base.tenantId, companyId: foreign.id, epfRateRounding: 'next_ringgit' }))).rejects.toThrow();
    expect(await storedRounding(foreign.id)).toBeNull();
  });
});
