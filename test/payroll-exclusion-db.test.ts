/**
 * Board 6c833a14 — PAYROLL EXCLUSION: employees kept in Personnel but not paid through payroll for an effective period.
 * The one owner is core/payroll-exclusion.ts (migration 8210 table payroll_exclusion). What these tests pin, on the real
 * migrated database with the real payroll engine:
 *   a. a whole excluded month leaves the employee out of the month's population: no payslip (never a zero-value one),
 *      not in the draft headcount, counted on the run page's "Excluded from payroll" cell;
 *   b. an exclusion starting inside the month pays the days before it, prorated exactly as a mid-month leaver would be
 *      paid; one ending inside the month pays the days after it, prorated exactly as a mid-month joiner;
 *   c. the shape rules: the database refuses overlap (named by the service), the save refuses a window that runs
 *      straight on from another and a month with paid days on both sides; validation refuses bad input by name;
 *   d. a processed (open) run is marked with the 'payroll_exclusion' change category, and reprocessing the excluded
 *      employee removes their payslip through the removal owner (reason PAYROLL_EXCLUDED), never recalculates it;
 *   e. a closed run is never touched: the save answers with a read-only notice naming it;
 *   f. one-off transactions are refused for a month the employee is excluded from in full;
 *   g. permission keys payroll.exclusion.add / .edit / .remove (override to deny refuses), soft remove with reason,
 *      every change a domain event, and row security keeps the table to payroll administrators;
 *   h. Remove brings the employee back into the next run's population.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, terminateEmployment } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import {
  batchScopeHeadcount,
  closeBatch,
  createBatch,
  generatePayslips,
  listRecalcChangeCategories,
  reprocessSelectedEmployees,
  type ReprocessJobResult,
} from '../core/payroll';
import {
  addPayrollExclusion,
  editPayrollExclusion,
  listPayrollExclusionHistory,
  listPayrollExclusions,
  payrollExclusionRunCount,
  payrollExclusionStatusCounts,
  removePayrollExclusion,
} from '../packs/payroll/service';
import { createIndividualTxn } from '../core/payroll-individual-txn';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

describe('6c833a14 Payroll Exclusion', () => {
  let base: Base;
  let ctx: SessionContext;
  let ic = 720000;
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'payroll', 'active');
    await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
    await setSetting(base.tenantId, 'payroll.reset_enabled', true);
    ctx = await entitledCtx(base);
    ic = 720000;
  });
  afterAll(closeAll);

  async function hire(name: string, basic = 3000, hiredOn = '2024-01-01') {
    const e = await hireEmployee(ctx, {
      person: { fullName: name, primaryEmail: `${randomUUID()}@fb6c833a14.test` },
      companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn,
    });
    await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `900101${++ic}` });
    await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: hiredOn });
    return e;
  }
  const slip = async (batchId: string, employmentId: string) =>
    (await owner.db.select().from(schema.payslip)
      .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
  const batchRow = async (batchId: string) =>
    (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId)))[0];
  const exclude = (employmentId: string, from: string, to: string | null = null, reason = 'Paid by the fictional overseas entity') =>
    addPayrollExclusion(ctx, { companyId: base.companyId, employmentId, from, to, reason });
  async function processed(period = '2026-11') {
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period });
    await generatePayslips(ctx, { batchId });
    return batchId;
  }

  it('a. a whole excluded month: no payslip, not in the headcount, counted on the run page', async () => {
    const away = await hire('Fictional Seconded Abroad');
    const stays = await hire('Fictional Stays Home');
    const partial = await hire('Fictional Part Month');
    await exclude(away.employmentId, '2026-11-01');
    await exclude(partial.employmentId, '2026-11-20');
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    expect(await batchScopeHeadcount(ctx, batchId)).toBe(2);
    expect(await payrollExclusionRunCount(ctx, batchId)).toMatchObject({ excluded: 1, partial: 1, companyId: base.companyId, payPeriod: '2026-11' });
    await generatePayslips(ctx, { batchId });
    expect(await slip(batchId, away.employmentId)).toBeUndefined();
    expect(await slip(batchId, stays.employmentId)).toBeDefined();
    expect(await slip(batchId, partial.employmentId)).toBeDefined();
    expect((await batchRow(batchId)).employeeCount).toBe(2);
    // The month before the exclusion is untouched.
    const october = await processed('2026-10');
    expect(await slip(october, away.employmentId)).toBeDefined();
  });

  it('b. a start or end inside the month prorates exactly like a mid-month leaver or joiner', async () => {
    const goesAway = await hire('Fictional Leaves For Secondment', 6000);
    const leaver = await hire('Fictional Real Leaver', 6000);
    const comesBack = await hire('Fictional Back From Secondment', 6000);
    const joiner = await hire('Fictional Mid Month Joiner', 6000, '2026-11-16');
    await exclude(goesAway.employmentId, '2026-11-16');
    await terminateEmployment(ctx, { employmentId: leaver.employmentId, terminationDate: '2026-11-15', terminationType: 'voluntary' });
    await exclude(comesBack.employmentId, '2026-09-01', '2026-11-15');
    const batchId = await processed('2026-11');
    const [a, l, c, j] = await Promise.all([goesAway, leaver, comesBack, joiner].map((e) => slip(batchId, e.employmentId)));
    expect(Number(a.basicSalary)).toBeGreaterThan(0);
    expect(Number(a.basicSalary)).toBeLessThan(6000);
    expect(a.basicSalary).toBe(l.basicSalary);
    expect(Number(c.basicSalary)).toBeLessThan(6000);
    expect(c.basicSalary).toBe(j.basicSalary);
  });

  it('c. overlap, back-to-back, split months and bad input are refused by name; nothing is written', async () => {
    const e = await hire('Fictional Shape Rules');
    const first = await exclude(e.employmentId, '2026-11-01', '2026-11-30');
    await expect(exclude(e.employmentId, '2026-11-15', '2026-12-31')).rejects.toMatchObject({ name: 'PayrollExclusionOverlapError', from: '2026-11-01', to: '2026-11-30' });
    await expect(exclude(e.employmentId, '2026-12-01')).rejects.toMatchObject({ name: 'PayrollExclusionAdjacentError' });
    await expect(exclude(e.employmentId, '2027-01-10', '2027-01-20')).rejects.toMatchObject({ name: 'PayrollExclusionSplitMonthError', period: '2027-01' });
    await expect(exclude(e.employmentId, '2027-03-01', '2027-02-01')).rejects.toMatchObject({ name: 'PayrollExclusionInputError', problem: 'endBeforeStart' });
    await expect(exclude(e.employmentId, '2027-03-01', null, '   ')).rejects.toMatchObject({ name: 'PayrollExclusionInputError', problem: 'reasonRequired' });
    await expect(exclude(e.employmentId, '2023-01-01', '2023-01-31')).rejects.toMatchObject({ name: 'PayrollExclusionNotInCompanyError' });
    // The database itself refuses an overlap the service did not see (the gist rule is the backstop).
    await expect(owner.db.insert(schema.payrollExclusion).values({
      tenantId: base.tenantId, companyId: base.companyId, employmentId: e.employmentId, effectiveFrom: '2026-11-10', reason: 'Direct write',
    })).rejects.toThrow();
    const rows = await owner.db.select().from(schema.payrollExclusion).where(eq(schema.payrollExclusion.employmentId, e.employmentId));
    expect(rows.map((r) => r.id)).toEqual([first.id]);
    // Edit to extend the same row is the way forward.
    await editPayrollExclusion(ctx, { id: first.id, from: '2026-11-01', to: '2026-12-31', reason: 'Extended secondment' });
    const [edited] = await owner.db.select().from(schema.payrollExclusion).where(eq(schema.payrollExclusion.id, first.id));
    expect(edited).toMatchObject({ effectiveFrom: '2026-11-01', effectiveTo: '2026-12-31', reason: 'Extended secondment' });
  });

  it('d. a processed open run is marked and the excluded payslip leaves it through the removal owner', async () => {
    const away = await hire('Fictional Excluded After Processing');
    const stays = await hire('Fictional Colleague');
    const batchId = await processed('2026-11');
    const old = await slip(batchId, away.employmentId);
    expect(old).toBeDefined();
    const done = await exclude(away.employmentId, '2026-11-01', '2026-11-30');
    expect(done.closedRuns).toEqual([]);
    const marked = await batchRow(batchId);
    expect(marked.needsRecalcAt).not.toBeNull();
    expect(marked.recalcEmploymentIds).toEqual([away.employmentId]);
    expect(await listRecalcChangeCategories(ctx, { batchId })).toEqual({ [away.employmentId]: ['payroll_exclusion'] });
    // Not a recalculation: the payslip is removed (history kept), the colleague is untouched.
    const key = randomUUID();
    await reprocessSelectedEmployees(ctx, { batchId, employmentIds: [away.employmentId], idempotencyKey: key });
    const [job] = await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.idempotencyKey, key));
    const result = job.result as ReprocessJobResult;
    expect(job.status).toBe('completed');
    expect(result.outcomes.find((o) => o.employmentId === away.employmentId)).toMatchObject({ status: 'excluded', reasonCode: 'PAYROLL_EXCLUDED', resultRetained: false });
    expect(await slip(batchId, away.employmentId)).toBeUndefined();
    expect(await slip(batchId, stays.employmentId)).toBeDefined();
    expect((await batchRow(batchId)).employeeCount).toBe(1);
  });

  it('e. a closed run is never changed: the save answers with a read-only notice', async () => {
    const away = await hire('Fictional Excluded Late');
    const batchId = await processed('2026-10');
    await closeBatch(ctx, { batchId });
    const before = await slip(batchId, away.employmentId);
    const done = await exclude(away.employmentId, '2026-10-01');
    expect(done.closedRuns).toEqual([{ batchId, payPeriod: '2026-10', runType: 'regular' }]);
    expect(await slip(batchId, away.employmentId)).toEqual(before);
    expect((await batchRow(batchId)).status).toBe('closed');
  });

  it('f. a one-off transaction is refused for a month the employee is excluded from in full', async () => {
    const away = await hire('Fictional No One Off');
    await exclude(away.employmentId, '2026-11-01', '2026-11-30');
    await expect(createIndividualTxn(ctx, {
      companyId: base.companyId, payPeriod: '2026-11', employmentId: away.employmentId, kind: 'earning', txnDate: '2026-11-10', amount: 100,
    })).rejects.toMatchObject({ name: 'PayrollExclusionCoversPeriodError', period: '2026-11' });
  });

  it('g. permission keys, soft remove, domain events, list reads and row security', async () => {
    const e = await hire('Fictional Audited Exclusion');
    const other = await hire('Fictional Other');
    // An override denying the add key for hr_admin refuses the save with the payroll owner's own error.
    await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: base.tenantId, permissionKey: 'payroll.exclusion.add', role: 'hr_admin', allowed: false });
    await expect(exclude(other.employmentId, '2026-11-01')).rejects.toMatchObject({ name: 'PayrollPermissionDeniedError' });
    await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.permissionKey, 'payroll.exclusion.add'));

    const added = await exclude(e.employmentId, '2026-11-01', null, 'Unpaid sabbatical paid by a fictional grant');
    await editPayrollExclusion(ctx, { id: added.id, from: '2026-11-01', to: '2027-01-31', reason: 'Unpaid sabbatical paid by a fictional grant' });
    await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: base.tenantId, permissionKey: 'payroll.exclusion.remove', role: 'hr_admin', allowed: false });
    await expect(removePayrollExclusion(ctx, { id: added.id })).rejects.toMatchObject({ name: 'PayrollPermissionDeniedError' });
    await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.permissionKey, 'payroll.exclusion.remove'));
    await removePayrollExclusion(ctx, { id: added.id, reason: 'Back early' });

    const [row] = await owner.db.select().from(schema.payrollExclusion).where(eq(schema.payrollExclusion.id, added.id));
    expect(row.removedAt).not.toBeNull();
    expect(row).toMatchObject({ removeReason: 'Back early', removedBy: base.adminUserId, createdBy: base.adminUserId });
    const events = await owner.db.select({ type: schema.domainEvent.eventType }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, added.id), eq(schema.domainEvent.aggregateType, 'payroll-exclusion')))
      .orderBy(schema.domainEvent.occurredAt);
    expect(events.map((x) => x.type)).toEqual(['payroll-exclusion.created', 'payroll-exclusion.updated', 'payroll-exclusion.removed']);
    // The fixture administrator has no person record: the history names nobody (the screen says "System"), until the
    // login is linked to a person, then it names that person.
    expect((await listPayrollExclusionHistory(ctx, [added.id])).map((h) => h.actorName)).toEqual([null, null, null]);
    const officer = await hire('Fictional Payroll Officer');
    await owner.db.update(schema.appUser).set({ personId: officer.personId }).where(eq(schema.appUser.id, base.adminUserId));
    let history: Awaited<ReturnType<typeof listPayrollExclusionHistory>>;
    try { history = await listPayrollExclusionHistory(ctx, [added.id]); }
    finally { await owner.db.update(schema.appUser).set({ personId: null }).where(eq(schema.appUser.id, base.adminUserId)); }
    expect(history.map((h) => h.eventType)).toEqual(['payroll-exclusion.removed', 'payroll-exclusion.updated', 'payroll-exclusion.created']);
    expect(history.map((h) => h.actorName)).toEqual(['Fictional Payroll Officer', 'Fictional Payroll Officer', 'Fictional Payroll Officer']);
    // A removed row cannot be removed or edited again.
    await expect(removePayrollExclusion(ctx, { id: added.id })).rejects.toMatchObject({ name: 'PayrollExclusionNotFoundError' });

    // The list: status filters, counts and search, newest Effective From first.
    const live = await exclude(other.employmentId, '2026-12-01');
    const page = { limit: 25, size: 25 as const, last: false, exactCount: false };
    const today = '2026-11-20';
    const active = await listPayrollExclusions(ctx, { companyIds: [base.companyId], status: 'active', today, page });
    expect(active.rows.map((r) => r.id)).toEqual([live.id]);
    expect(active.rows[0]).toMatchObject({ employeeName: 'Fictional Other', basicSalary: '3000.00', status: 'active', effectiveTo: null });
    const all = await listPayrollExclusions(ctx, { companyIds: [base.companyId], status: null, today, page });
    expect(all.rows.map((r) => r.id)).toEqual([live.id, added.id]);
    expect(await payrollExclusionStatusCounts(ctx, { companyIds: [base.companyId], today })).toEqual({
      active: { count: 1, capped: false }, expired: { count: 0, capped: false }, removed: { count: 1, capped: false },
    });
    const searched = await listPayrollExclusions(ctx, { companyIds: [base.companyId], status: null, search: 'audited', today, page });
    expect(searched.rows.map((r) => r.id)).toEqual([added.id]);
    const novemberOnly = await listPayrollExclusions(ctx, { companyIds: [base.companyId], status: null, period: '2026-11', today, page });
    expect(novemberOnly.rows.map((r) => r.id)).toEqual([added.id]);

    // Row security: a session without payroll administration reads no exclusion at all.
    const employeeCtx = await entitledCtx(base, ['employee']);
    const seen = await withTenant(employeeCtx, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from payroll_exclusion`));
    expect(Number(Array.from(seen)[0].n)).toBe(0);
    const [{ n: total }] = Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from payroll_exclusion`));
    expect(Number(total)).toBe(2);
  });

  it('h. Remove brings the employee back into the next run', async () => {
    const e = await hire('Fictional Comes Back');
    const added = await exclude(e.employmentId, '2026-11-01');
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    expect(await batchScopeHeadcount(ctx, batchId)).toBe(0);
    await removePayrollExclusion(ctx, { id: added.id });
    expect(await batchScopeHeadcount(ctx, batchId)).toBe(1);
    await generatePayslips(ctx, { batchId });
    expect(await slip(batchId, e.employmentId)).toBeDefined();
  });
});
