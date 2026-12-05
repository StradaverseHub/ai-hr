/**
 * 84c6bd0d (Release B) — the "View income tax correction history" panel's read.
 *
 * `taxBasisCorrectionHistoryForPayslip` is authorize-first (scope, then `payroll.tax-basis.view` for the
 * payslip's company), bounded, and one set-based statement over the recorded correction rows. It lists
 * date and time, actor, the recalculation the correction belongs to, and the previous and new values the
 * reviewer confirmed — copied from the record, never recomputed — and it writes nothing.
 *
 * Every person and company here is fictional.
 */
import {randomUUID} from 'node:crypto';
import {eq, sql} from 'drizzle-orm';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {withTenant, type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {taxBasisCorrectionHistoryForPayslip} from '../core/payroll-tax-basis-notices';
import {closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base} from './harness';

let b: Base, ctx: SessionContext;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'payroll', 'active');
  ctx = await entitledCtx(b);
});
afterAll(closeAll);

const NONE = {permitted: false, entries: [], truncated: false};

async function hire(name: string) {
  return (await hireEmployee(ctx, {person: {fullName: name, primaryEmail: randomUUID() + '@fixture.test'}, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-01-01'})).employmentId;
}

/** One payslip for March 2026 and two recorded corrections to it, an hour apart; the second supersedes the first.
 *  A correction for a DIFFERENT employee in the same period must not appear. */
async function fixture() {
  const employmentId = await hire('Fictional Correction Subject');
  const otherEmploymentId = await hire('Fictional Bystander');
  const [period] = await owner.db.insert(s.payPeriod).values({tenantId: b.tenantId, companyId: b.companyId, period: '2026-03', status: 'closed'}).returning();
  const [batch] = await owner.db.insert(s.payrollBatch).values({tenantId: b.tenantId, companyId: b.companyId, payPeriodId: period.id, payPeriod: '2026-03', batchDate: '2026-03-25', status: 'closed'}).returning();
  const slipValues = (emp: string) => ({tenantId: b.tenantId, batchId: batch.id, employmentId: emp, basicSalary: '6000', grossPay: '6400', totalDeductions: '900', netPay: '5500', employerCost: '7100', statutory: {pcb: 210, bases: {pcb: 6400}}});
  const [slip] = await owner.db.insert(s.payslip).values(slipValues(employmentId)).returning();
  const [otherSlip] = await owner.db.insert(s.payslip).values(slipValues(otherEmploymentId)).returning();
  const ids = {first: randomUUID(), second: randomUUID(), other: randomUUID(), batch1: randomUUID(), batch2: randomUUID(), batch3: randomUUID()};
  const preview = (upToMonth: number, months: {emp: string; payslipId: string; before: number; after: number; beforeExempt: number; exempt: number}[]) => JSON.stringify({
    year: 2026, upToMonth, companyName: 'Fictional Holdings', employees: months.map(m => ({id: m.emp, months: [{payslipId: m.payslipId, period: '2026-03', beforeTaxable: m.before, taxable: m.after, difference: m.after - m.before, beforeExempt: m.beforeExempt, exempt: m.exempt}]})),
  });
  await withTenant(ctx, async tx => {
    const batchRow = async (batchId: string, json: string) => {
      const previewId = randomUUID();
      await tx.execute(sql`insert into payroll_tax_basis_preview(id,tenant_id,company_id,created_by,preview,selection,preview_hash,expires_at) values(${previewId}::uuid,${b.tenantId}::uuid,${b.companyId}::uuid,${ctx.userId!}::uuid,${json}::jsonb,'{}',${'a'.repeat(64)},now()+interval '15 minutes')`);
      await tx.execute(sql`insert into payroll_tax_basis_batch(id,tenant_id,company_id,created_by,preview_id) values(${batchId}::uuid,${b.tenantId}::uuid,${b.companyId}::uuid,${ctx.userId!}::uuid,${previewId}::uuid)`);
    };
    await batchRow(ids.batch1, preview(3, [{emp: employmentId, payslipId: slip.id, before: 6400, after: 6000, beforeExempt: 0, exempt: 400}]));
    await batchRow(ids.batch2, preview(6, [{emp: employmentId, payslipId: slip.id, before: 6000, after: 5850, beforeExempt: 400, exempt: 550}]));
    await batchRow(ids.batch3, preview(3, [{emp: otherEmploymentId, payslipId: otherSlip.id, before: 6400, after: 1, beforeExempt: 0, exempt: 6399}]));
    await tx.execute(sql`insert into payroll_tax_basis_revision(id,tenant_id,company_id,employment_id,payslip_id,period,source_hash,ordinal,batch_id,basis,created_at)
      values(${ids.first}::uuid,${b.tenantId}::uuid,${b.companyId}::uuid,${employmentId}::uuid,${slip.id}::uuid,'2026-03',${'0'.repeat(64)},1,${ids.batch1}::uuid,'{"version":1}',now()-interval '1 hour')`);
    await tx.execute(sql`insert into payroll_tax_basis_revision(id,tenant_id,company_id,employment_id,payslip_id,period,source_hash,ordinal,batch_id,basis,supersedes,created_at)
      values(${ids.second}::uuid,${b.tenantId}::uuid,${b.companyId}::uuid,${employmentId}::uuid,${slip.id}::uuid,'2026-03',${'0'.repeat(64)},2,${ids.batch2}::uuid,'{"version":1}',array[${ids.first}::uuid]::uuid[],now())`);
    await tx.execute(sql`insert into payroll_tax_basis_revision(id,tenant_id,company_id,employment_id,payslip_id,period,source_hash,ordinal,batch_id,basis)
      values(${ids.other}::uuid,${b.tenantId}::uuid,${b.companyId}::uuid,${otherEmploymentId}::uuid,${otherSlip.id}::uuid,'2026-03',${'0'.repeat(64)},1,${ids.batch3}::uuid,'{"version":1}')`);
  });
  return {slip, ids};
}

describe('84c6bd0d — income tax correction history for one payslip', () => {
  it('lists each correction oldest first: when, who, which recalculation, previous and new values', async () => {
    const {slip, ids} = await fixture();
    const history = await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [b.companyId], payslipId: slip.id});
    expect(history.permitted).toBe(true);
    expect(history.truncated).toBe(false);
    expect(history.entries.map(e => e.id), 'this employee’s two corrections, oldest first, and not the bystander’s').toEqual([ids.first, ids.second]);
    const [first, second] = history.entries;
    expect(first).toMatchObject({
      kind: 'correction', batchId: ids.batch1, reference: 'TAX-' + ids.batch1.toUpperCase(), year: 2026, upToMonth: 3,
      replacesEarlier: false, recalculated: null, beforeTaxable: 6400, taxable: 6000, beforeExempt: 0, exempt: 400,
      versionBefore: null, versionAfter: null,
    });
    expect(second).toMatchObject({
      kind: 'correction', batchId: ids.batch2, reference: 'TAX-' + ids.batch2.toUpperCase(), year: 2026, upToMonth: 6,
      replacesEarlier: true, beforeTaxable: 6000, taxable: 5850, beforeExempt: 400, exempt: 550,
    });
    for (const e of history.entries) {
      expect(e.createdAt, 'an ISO instant the page formats in its own time zone').toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      expect(e.actorName, 'who made it').toBeTruthy();
    }
    expect(Date.parse(first.createdAt)).toBeLessThan(Date.parse(second.createdAt));
  });

  it('is bounded, and says when the list was cut', async () => {
    const {slip, ids} = await fixture();
    const one = await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [b.companyId], payslipId: slip.id, limit: 1});
    expect(one.entries.map(e => e.id)).toEqual([ids.first]);
    expect(one.truncated).toBe(true);
    // A silly limit is clamped, never trusted.
    const clamped = await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [b.companyId], payslipId: slip.id, limit: 1e9});
    expect(clamped.entries).toHaveLength(2);
  });

  it('a reader without payroll.tax-basis.view for the company sees no correction detail', async () => {
    const {slip} = await fixture();
    await owner.db.insert(s.payrollPermissionGrant).values({tenantId: b.tenantId, companyId: b.companyId, role: 'hr_admin', permissionKey: 'payroll.tax-basis.view', allowed: false});
    expect(await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [b.companyId], payslipId: slip.id})).toEqual(NONE);
  });

  it('fails closed for empty, malformed and foreign scopes, and for another tenant', async () => {
    const {slip} = await fixture();
    expect(await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [], payslipId: slip.id})).toEqual(NONE);
    expect(await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [b.companyId], payslipId: '-'.repeat(36)})).toEqual(NONE);
    expect(await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: ['not-a-uuid'], payslipId: slip.id})).toEqual(NONE);
    expect(await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [randomUUID()], payslipId: slip.id})).toEqual(NONE);
    const other = await seedBase();
    await setModule(other.tenantId, 'payroll', 'active');
    expect(await taxBasisCorrectionHistoryForPayslip(await entitledCtx(other), {companyIds: [b.companyId], payslipId: slip.id})).toEqual(NONE);
  });

  it('a payslip with no correction is an empty, permitted list', async () => {
    const employmentId = await hire('Fictional Uncorrected');
    const [period] = await owner.db.insert(s.payPeriod).values({tenantId: b.tenantId, companyId: b.companyId, period: '2026-04', status: 'closed'}).returning();
    const [batch] = await owner.db.insert(s.payrollBatch).values({tenantId: b.tenantId, companyId: b.companyId, payPeriodId: period.id, payPeriod: '2026-04', batchDate: '2026-04-25', status: 'closed'}).returning();
    const [slip] = await owner.db.insert(s.payslip).values({tenantId: b.tenantId, batchId: batch.id, employmentId, basicSalary: '4000', grossPay: '4000', totalDeductions: '400', netPay: '3600', employerCost: '4600', statutory: {pcb: 40}}).returning();
    expect(await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [b.companyId], payslipId: slip.id})).toEqual({permitted: true, entries: [], truncated: false});
  });

  it('reads only: the payslip and the correction rows are unchanged afterwards', async () => {
    const {slip} = await fixture();
    const revisionsBefore = await owner.db.select().from(s.payrollTaxBasisRevision).orderBy(s.payrollTaxBasisRevision.id);
    await taxBasisCorrectionHistoryForPayslip(ctx, {companyIds: [b.companyId], payslipId: slip.id});
    expect((await owner.db.select().from(s.payslip).where(eq(s.payslip.id, slip.id)))[0]).toEqual(slip);
    expect(await owner.db.select().from(s.payrollTaxBasisRevision).orderBy(s.payrollTaxBasisRevision.id)).toEqual(revisionsBefore);
  });
});
