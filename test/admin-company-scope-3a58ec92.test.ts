/**
 * Board 3a58ec92 — being employed at a company never adds admin access to it.
 *
 * The reported pattern, with fictional companies and people: an HR administrator of one company (the role company) who
 * is employed at another (the employer). Before this change the admin company list included the employer and Payroll
 * Process showed its payroll cycles, because payroll_cycle was readable tenant-wide. Now:
 *  - admin screens scope to role-covered companies only (core/admin-company-scope.ts over allowedCompanies; parent
 *    company descendants and group-wide roles still count);
 *  - payroll screens use the companies the person administers payroll for (core/read.ts payrollAdminCompanies,
 *    app.payroll_admin_company_ids of migration 8210, which payroll_cycle's read rule asks since migration 8470), and a request naming any other company is refused and recorded;
 *  - payroll_cycle reads only for a payroll administrator of its company, or for the cycles of one's own payslips (Mine
 *    keeps the cycle name);
 *  - the run register says when a run is visible only through one's own payslip, so the admin page refuses it.
 * Nonempty fixtures throughout; every expected set is computed independently from the owner connection.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type Grant, type SessionContext } from '../db/client';
import { adminCtx, closeAll, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { createBatch, generatePayslips, closeBatch } from '../packs/payroll/service';
import { allowedCompanies, myReleasedPayslipRuns, payrollAdminCompanies } from '../core/read';
import { isRoleCovered } from '../core/admin-company-scope';
import { assertPayrollCompanies, isPayrollCompanyAccessRefused, payrollScreenCompanies, PAYROLL_COMPANY_REFUSED_MESSAGE } from '../core/payroll-company-access';
import { companiesMissingCycle, saveMultiCompanyPayrollDrafts } from '../core/payroll-run-group';
import { listPayrollCyclesForCompanies } from '../core/payroll-cycle';
import { payrollRunRegisterPage } from '../core/payroll';
import { parsePageQuery } from '../lib/pagination';
import { requirePackFor } from '../localization/registry';
import { todayInKualaLumpur } from '../lib/hr-date';

let b: Base;
beforeAll(async () => { await migrateTestDb(); });
afterAll(async () => { await closeAll(); });
beforeEach(async () => { await resetDb(); b = await seedBase(); });

type AssignedGrant = Grant & { role: (typeof schema.roleEnum.enumValues)[number] };

const company = async (legalName: string, parentCompanyId: string | null = null) =>
  (await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName, parentCompanyId }).returning({ id: schema.company.id }))[0].id;
const department = async (companyId: string, name: string) =>
  (await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId, name }).returning({ id: schema.department.id }))[0].id;
const cycle = async (companyId: string, name: string, code: string, runType: 'regular' | 'bonus' | 'off_cycle') =>
  (await owner.db.insert(schema.payrollCycle).values({ tenantId: b.tenantId, companyId, name, code, runType }).returning({ id: schema.payrollCycle.id }))[0].id;

/** A real login for `personId` holding exactly `grants` as role assignments, so the session matches the database. */
async function login(personId: string | null, grants: AssignedGrant[]): Promise<SessionContext> {
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${crypto.randomUUID()}`, personId }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values(grants.map(grant => ({ tenantId: b.tenantId, appUserId: user.id, role: grant.role, companyId: grant.companyId })));
  return { tenantId: b.tenantId, userId: user.id, personId: personId ?? undefined, grants, roles: [...new Set(grants.map(grant => grant.role))], entitlements: harnessSnapshot(b.tenantId) };
}

/** The previous HR month and a hire date before it (repository HR date owner). */
function period() {
  const today = todayInKualaLumpur(), start = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 1);
  const payPeriod = start.toISOString().slice(0, 7);
  return { payPeriod, hiredOn: `${Number(payPeriod.slice(0, 4)) - 1}-01-01` };
}

/**
 * The employer (seedBase's company) pays two people in a closed run under its regular cycle: the administrator and a
 * colleague. The role company has its own cycles and one paid employee. The administrator holds hr_admin on the role
 * company only, plus the employee role.
 */
async function fixture() {
  const root = adminCtx(b), { payPeriod, hiredOn } = period();
  const employer = b.companyId;
  const roleCompany = await company('Fictional Role Company Sdn Bhd');
  const roleDept = await department(roleCompany, 'Fictional Role Operations');
  const roleCycles = { regular: await cycle(roleCompany, 'Fictional Role Monthly', 'RM', 'regular'), bonus: await cycle(roleCompany, 'Fictional Role Bonus', 'RB', 'bonus') };
  const employerCycles = {
    regular: await cycle(employer, 'Fictional Employer Monthly', 'EM', 'regular'),
    bonus: await cycle(employer, 'Fictional Employer Bonus', 'EB', 'bonus'),
    mid: await cycle(employer, 'Fictional Employer Mid-Month', 'EMM', 'off_cycle'),
  };
  const hire = async (fullName: string, companyId: string, departmentId: string, ic: string) => {
    const e = await hireEmployee(root, { person: { fullName, primaryEmail: `${fullName.toLowerCase().replace(/\W+/g, '.')}@fictional.test` }, companyId, departmentId, employmentType: 'full_time', hiredOn });
    await setCompensation(root, { employmentId: e.employmentId, basicSalary: 4200, effectiveFrom: hiredOn });
    await requirePackFor('MY').statutory.set(root, { personId: e.personId, icNumber: ic, taxCategory: 1, numChildren: 0 });
    return e;
  };
  const admin = await hire('Fictional Nur Aina', employer, b.deptA, '900101015551');
  const colleague = await hire('Fictional Employer Colleague', employer, b.deptA, '900101015552');
  const rolePayee = await hire('Fictional Role Payee', roleCompany, roleDept, '900101015553');
  const run = await createBatch(root, { companyId: employer, payPeriod, payrollCycleId: employerCycles.regular });
  await generatePayslips(root, { batchId: run.batchId });
  await closeBatch(root, { batchId: run.batchId });
  const scoped = await login(admin.personId, [{ role: 'hr_admin', companyId: roleCompany }, { role: 'employee', companyId: null }]);
  return { root, payPeriod, employer, roleCompany, roleCycles, employerCycles, admin, colleague, rolePayee, run, scoped };
}

const cyclesSeenBy = (ctx: SessionContext) =>
  withTenant(ctx, tx => tx.select({ id: schema.payrollCycle.id }).from(schema.payrollCycle).orderBy(asc(schema.payrollCycle.id))).then(rows => rows.map(row => row.id));
const cyclesOf = async (companyIds: string[]) =>
  (await owner.db.select({ id: schema.payrollCycle.id }).from(schema.payrollCycle).where(inArray(schema.payrollCycle.companyId, companyIds)).orderBy(asc(schema.payrollCycle.id))).map(row => row.id);
const refusals = (userId: string) => owner.db.select({ payload: schema.domainEvent.payload, actorId: schema.domainEvent.actorId }).from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.tenantId, b.tenantId), eq(schema.domainEvent.eventType, 'payroll-data.accessed'), eq(schema.domainEvent.actorId, userId),
    sql`${schema.domainEvent.payload}->>'action' = 'refused'`)).orderBy(asc(schema.domainEvent.sequence));

describe('board 3a58ec92: the admin company scope', () => {
  it('drops the employer from the admin scope and keeps it for Mine', async () => {
    const f = await fixture();
    const rows = await allowedCompanies(f.scoped);
    expect(new Map(rows.map(row => [row.id, row.access]))).toEqual(new Map([[f.employer, 'employment'], [f.roleCompany, 'role']]));
    expect(rows.filter(isRoleCovered).map(row => row.id)).toEqual([f.roleCompany]);
    expect((await payrollAdminCompanies(f.scoped)).map(row => row.id)).toEqual([f.roleCompany]);
    // A group administrator administers payroll for both, by name.
    const byName = (await owner.db.select({ id: schema.company.id }).from(schema.company).where(eq(schema.company.tenantId, b.tenantId)).orderBy(asc(schema.company.legalName), asc(schema.company.id))).map(row => row.id);
    expect(byName).toHaveLength(2);
    expect((await payrollAdminCompanies(f.root)).map(row => row.id)).toEqual(byName);
    // Mine still shows her own payslip with its cycle name.
    const mine = await myReleasedPayslipRuns(f.scoped);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ companyId: f.employer, payPeriod: f.payPeriod, cycleId: f.employerCycles.regular, cycleName: 'Fictional Employer Monthly' });
  });

  it('keeps descendants of a granted parent company and every company under a group-wide payroll role', async () => {
    const f = await fixture();
    const holding = await company('Fictional Holding Bhd');
    await owner.db.update(schema.company).set({ parentCompanyId: holding }).where(eq(schema.company.id, f.employer));
    const parentAdmin = await login(f.colleague.personId, [{ role: 'hr_admin', companyId: holding }, { role: 'employee', companyId: null }]);
    expect((await allowedCompanies(parentAdmin)).filter(isRoleCovered).map(row => row.id).sort()).toEqual([f.employer, holding].sort());
    expect((await payrollAdminCompanies(parentAdmin)).map(row => row.id).sort()).toEqual([f.employer, holding].sort());
    expect(await cyclesSeenBy(parentAdmin)).toEqual(await cyclesOf([f.employer, holding]));
    const partner = await login(null, [{ role: 'payroll_partner', companyId: null }]);
    expect((await payrollAdminCompanies(partner)).map(row => row.id).sort()).toEqual([f.employer, f.roleCompany, holding].sort());
    expect(await cyclesSeenBy(partner)).toEqual(await cyclesOf([f.employer, f.roleCompany, holding]));
  });

  it('gives an employee-only login no admin scope and only the cycles of their own payslips', async () => {
    const f = await fixture();
    const employee = await login(f.colleague.personId, [{ role: 'employee', companyId: null }]);
    expect((await allowedCompanies(employee)).filter(isRoleCovered)).toEqual([]);
    expect(await payrollAdminCompanies(employee)).toEqual([]);
    expect(await cyclesSeenBy(employee)).toEqual([f.employerCycles.regular]);
    const unpaid = await login(f.rolePayee.personId, [{ role: 'employee', companyId: null }]);
    expect(await cyclesSeenBy(unpaid)).toEqual([]);
  });
});

describe('board 3a58ec92: payroll_cycle read rule (migration 8470)', () => {
  it('reads a cycle only for a payroll administrator of its company or through one\'s own payslip', async () => {
    const f = await fixture();
    const all = await cyclesOf([f.employer, f.roleCompany]);
    expect(all).toHaveLength(5);
    expect(await cyclesSeenBy(f.root)).toEqual(all);
    // The role company's two cycles, and of the employer's three only the cycle of her own payslip.
    const expected = [...await cyclesOf([f.roleCompany]), f.employerCycles.regular].sort();
    expect(await cyclesSeenBy(f.scoped)).toEqual(expected);
    expect((await cyclesOf([f.employer])).filter(id => !expected.includes(id))).toHaveLength(2);
    // The screen read (company list given) answers the same rows.
    expect((await listPayrollCyclesForCompanies(f.scoped, [f.employer])).map(row => row.id)).toEqual([f.employerCycles.regular]);
    expect((await listPayrollCyclesForCompanies(f.scoped, [f.roleCompany], { activeOnly: true })).map(row => row.name)).toEqual(['Fictional Role Bonus', 'Fictional Role Monthly']);
    // Writes are unchanged: still only for a payroll administrator of the company.
    await expect(withTenant(f.scoped, tx => tx.insert(schema.payrollCycle).values({ tenantId: b.tenantId, companyId: f.employer, name: 'Fictional refused cycle', runType: 'bonus' }))).rejects.toThrow();
    await withTenant(f.scoped, tx => tx.insert(schema.payrollCycle).values({ tenantId: b.tenantId, companyId: f.roleCompany, name: 'Fictional allowed cycle', runType: 'bonus' }));
    expect(await cyclesSeenBy(f.scoped)).toHaveLength(4);
  });

  it('keeps tenants apart', async () => {
    const f = await fixture();
    const foreign = adminCtx(await seedBase());
    const seen = await withTenant(foreign, tx => tx.select({ id: schema.payrollCycle.id }).from(schema.payrollCycle).where(eq(schema.payrollCycle.tenantId, b.tenantId)));
    expect(seen).toEqual([]);
    expect(await payrollAdminCompanies(foreign)).toHaveLength(1);
    expect((await payrollAdminCompanies(foreign)).map(row => row.id)).not.toContain(f.employer);
  });
});

describe('board 3a58ec92: Payroll Process refuses another company', () => {
  it('lists only payroll-administered companies and their cycles', async () => {
    const f = await fixture();
    expect((await payrollScreenCompanies(f.scoped, [f.employer, f.roleCompany])).map(row => row.id)).toEqual([f.roleCompany]);
    expect(await payrollScreenCompanies(f.scoped, [f.employer])).toEqual([]);
    // The readiness pre-flight drops a company outside the payroll-admin set and reads cycles once for the rest.
    expect(await companiesMissingCycle(f.scoped, [f.employer, f.roleCompany], 'regular')).toEqual([]);
    expect(await companiesMissingCycle(f.root, [f.employer, f.roleCompany], 'off_cycle')).toEqual([{ companyId: f.roleCompany, companyName: 'Fictional Role Company Sdn Bhd' }]);
  });

  it('refuses a request naming the employer and records the attempt, naming nothing about it', async () => {
    const f = await fixture();
    const allowed = await assertPayrollCompanies(f.scoped, [f.roleCompany], { surface: 'payroll_process' });
    expect([...allowed.entries()]).toEqual([[f.roleCompany, 'Fictional Role Company Sdn Bhd']]);
    expect(await refusals(f.scoped.userId!)).toEqual([]);
    const refused = await assertPayrollCompanies(f.scoped, [f.roleCompany, f.employer], { surface: 'payroll_process', payPeriod: f.payPeriod }).then(() => null, e => e);
    expect(isPayrollCompanyAccessRefused(refused)).toBe(true);
    expect((refused as Error).message).toBe(PAYROLL_COMPANY_REFUSED_MESSAGE);
    const recorded = await refusals(f.scoped.userId!);
    expect(recorded).toEqual([{ actorId: f.scoped.userId, payload: { surface: 'payroll_process', action: 'refused', companyId: f.employer, payPeriod: f.payPeriod } }]);
  });

  it('drops the employer to a NOT_AUTHORIZED row in a multi-company draft and creates only the role company\'s run', async () => {
    const f = await fixture();
    // The current HR month: the month after the fixture's closed run.
    const next = todayInKualaLumpur().slice(0, 7);
    expect(next > f.payPeriod).toBe(true);
    const result = await saveMultiCompanyPayrollDrafts(f.scoped, { companyIds: [f.roleCompany, f.employer], payPeriod: next, payrollCycleId: f.roleCycles.regular, employmentIds: [], explicitSelection: false });
    expect(result.perCompany.find(c => c.companyId === f.employer)).toMatchObject({ status: 'failed', reason: 'NOT_AUTHORIZED', companyName: f.employer });
    expect(result.perCompany.find(c => c.companyId === f.roleCompany)).toMatchObject({ status: 'succeeded' });
    const drafts = await owner.db.select({ companyId: schema.payrollBatch.companyId }).from(schema.payrollBatch).where(eq(schema.payrollBatch.payPeriod, next));
    expect(drafts).toEqual([{ companyId: f.roleCompany }]);
  });

  it('marks a run visible only through her own payslip as not hers to administer', async () => {
    const f = await fixture();
    const asRoot = await payrollRunRegisterPage(f.root, f.run.batchId, parsePageQuery());
    expect(asRoot?.payrollAdmin).toBe(true);
    expect(asRoot?.runPayslipCount).toBe(2);
    const asScoped = await payrollRunRegisterPage(f.scoped, f.run.batchId, parsePageQuery());
    expect(asScoped).not.toBeNull();
    expect(asScoped!.payrollAdmin).toBe(false);
    expect(asScoped!.slipPage.rows.map(row => row.employmentId)).toEqual([f.admin.employmentId]);
  });
});
