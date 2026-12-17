/**
 * 0a107ca2 — THE EA's JOB DESIGNATION (PART A, ITEM 2 "JAWATAN") FOLLOWS THE EMPLOYEE PROFILE's POSITION.
 *
 * A tenant may keep its internal position code in `position.title` (e.g. J0255) and the readable name in
 * `position.label`; the Employee Profile shows the label. The EA printed the title, i.e. the code. The approved
 * plan: print the Position's display name exactly as the profile does (label, else description, else title),
 * never the bare code; the same assignment is chosen as before (in force at 31 Dec, or on the leaving date);
 * the HR EA Form and the employee's own My EA print the same name, because both are the one `eaStatement` read.
 *
 * Fictional data only. Expected values are the literal names written into the fixture, not re-derived.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee, terminateEmployment, transferEmployee } from '../core/org';
import { createPosition } from '../core/admin';
import { employeeEaStatement, myEaStatement } from '../core/reporting';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let base: Base;
// The tax year under test is the current HR year, so the My EA release rules (no future release) hold.
const year = () => todayInKualaLumpur().slice(0, 4);

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
});

async function newPosition(title: string, names: { label?: string | null; description?: string | null } = {}) {
  const pos = await createPosition(adminCtx(base), { companyId: base.companyId, title });
  await owner.db
    .update(schema.position)
    .set({ label: names.label ?? null, description: names.description ?? null })
    .where(eq(schema.position.id, pos.id));
  return pos.id;
}

async function hire(positionId?: string) {
  return hireEmployee(adminCtx(base), {
    person: { fullName: 'Fictional EA designation employee', primaryEmail: `${randomUUID()}@example.invalid` },
    companyId: base.companyId,
    departmentId: base.deptA,
    ...(positionId ? { positionId } : {}),
    employmentType: 'full_time',
    hiredOn: `${Number(year()) - 1}-01-01`,
  });
}

/** One released, closed payslip in the tax year, so both the HR and the employee's own EA have a source. */
async function payslipIn(employmentId: string, period = `${year()}-01`) {
  const [parent] = await owner.db
    .insert(schema.payPeriod)
    .values({ tenantId: base.tenantId, companyId: base.companyId, period })
    .returning();
  const [batch] = await owner.db
    .insert(schema.payrollBatch)
    .values({
      tenantId: base.tenantId,
      companyId: base.companyId,
      payPeriodId: parent.id,
      payPeriod: period,
      batchDate: `${period}-25`,
      status: 'closed',
      releasedAt: new Date(Date.now() - 60_000),
    })
    .returning();
  await owner.db.insert(schema.payslip).values({
    tenantId: base.tenantId,
    batchId: batch.id,
    employmentId,
    basicSalary: '100.00',
    grossPay: '100.00',
    statutory: {},
    totalDeductions: '0.00',
    netPay: '100.00',
    employerCost: '100.00',
  });
}

const hrJobTitle = async (employmentId: string) =>
  (await employeeEaStatement(adminCtx(base), { employmentId, year: year() }))?.employee.jobTitle;

describe('0a107ca2 — Jawatan prints the Position display name, never the internal code', () => {
  it('a code-shaped title with a label prints the label', async () => {
    const pos = await newPosition('J0255', { label: 'Senior Executive, Payroll' });
    const e = await hire(pos);
    await payslipIn(e.employmentId);
    expect(await hrJobTitle(e.employmentId)).toBe('Senior Executive, Payroll');
  });

  it('falls back as the profile does: description when there is no label, then the title', async () => {
    const withDescription = await hire(await newPosition('J0300', { description: 'Payroll Officer' }));
    const titleOnly = await hire(await newPosition('Accounts Assistant'));
    const blankLabel = await hire(await newPosition('J0400', { label: '   ', description: 'Payroll Clerk' }));
    // One pay period per company and month (pay_period_company_period_uq), so each fixture gets its own month.
    const fixtures = [withDescription, titleOnly, blankLabel];
    for (const [i, e] of fixtures.entries()) await payslipIn(e.employmentId, `${year()}-0${i + 1}`);
    expect(await hrJobTitle(withDescription.employmentId)).toBe('Payroll Officer');
    expect(await hrJobTitle(titleOnly.employmentId)).toBe('Accounts Assistant');
    expect(await hrJobTitle(blankLabel.employmentId)).toBe('Payroll Clerk');
  });

  it('no position on the assignment prints nothing (null), as before', async () => {
    const e = await hire();
    await payslipIn(e.employmentId);
    const ea = await employeeEaStatement(adminCtx(base), { employmentId: e.employmentId, year: year() });
    expect(ea).not.toBeNull();
    expect(ea!.employee.jobTitle).toBeNull();
  });

  it('a leaver whose position changed in the year gets the NAME of the position held on the leaving date', async () => {
    const first = await newPosition('J0100', { label: 'Payroll Executive' });
    const second = await newPosition('J0255', { label: 'Senior Executive, Payroll' });
    const e = await hire(first);
    await payslipIn(e.employmentId);
    await transferEmployee(adminCtx(base), {
      employmentId: e.employmentId,
      effectiveDate: `${year()}-02-01`,
      positionId: second,
    });
    expect(await hrJobTitle(e.employmentId)).toBe('Senior Executive, Payroll');
    await terminateEmployment(adminCtx(base), { employmentId: e.employmentId, terminationDate: `${year()}-03-31` });
    expect(await hrJobTitle(e.employmentId)).toBe('Senior Executive, Payroll');
  });

  it('a renamed Position shows its new name the next time the EA is opened', async () => {
    const pos = await newPosition('J0255', { label: 'Senior Executive, Payroll' });
    const e = await hire(pos);
    await payslipIn(e.employmentId);
    expect(await hrJobTitle(e.employmentId)).toBe('Senior Executive, Payroll');
    await owner.db.update(schema.position).set({ label: 'Payroll Lead' }).where(eq(schema.position.id, pos));
    expect(await hrJobTitle(e.employmentId)).toBe('Payroll Lead');
  });

  it('the HR EA Form and the employee’s own My EA print the identical name', async () => {
    const pos = await newPosition('J0255', { label: 'Senior Executive, Payroll' });
    const e = await hire(pos);
    await payslipIn(e.employmentId);
    const userId = await createAppUser(base.tenantId, e.personId, 'employee');
    const self: SessionContext = {
      ...adminCtx(base),
      userId,
      personId: e.personId,
      roles: ['employee'],
      grants: [{ role: 'employee', companyId: base.companyId }],
    };
    const mine = await myEaStatement(self, { employmentId: e.employmentId, companyId: base.companyId, year: year() });
    expect(mine).not.toBeNull();
    expect(mine!.employee.jobTitle).toBe('Senior Executive, Payroll');
    expect(mine!.employee.jobTitle).toBe(await hrJobTitle(e.employmentId));
  });
});
