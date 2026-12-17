/**
 * Board 34beedcd — PAYROLL EXCLUSION, ADD MANY AT ONCE (core/payroll-exclusion-bulk.ts), on the real migrated database.
 * What these tests pin:
 *   a. candidates: only the chosen companies this session may add for; employees with the company today (a leaver still
 *      ahead is found, one already gone or voided is not); Name order; filters by the profile's own fields; search by
 *      name or Employee ID; 25 a page with keyset Next / Previous; a capped total;
 *   b. filter choices are only those that apply to the chosen companies; "still matches" ignores the search;
 *   c. Review: ready, and each refusal by name (not in the company on Effective From, overlap, straight run-on, a month
 *      left paid on both sides, a company this session may not add for); nothing is written;
 *   d. Exclude: the ready employees saved together in their own company with one window and reason, one event each, the
 *      processed run that paid them marked for reprocessing, a closed run only named;
 *   e. all or nothing: when the ready set changed since the Review, nothing is saved and the fresh Review comes back;
 *   f. more than PAYROLL_EXCLUSION_BULK_MAX employees is refused by name, never clipped;
 *   g. "+ Add Employee" is offered per company only with payroll.exclusion.add.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { type SessionContext } from '../db/client';
import { hireEmployee, terminateEmployment } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { closeBatch, createBatch, generatePayslips, listRecalcChangeCategories } from '../core/payroll';
import {
  addPayrollExclusion,
  confirmPayrollExclusionBulk,
  listPayrollExclusionCandidates,
  payrollExclusionActionsAllowed,
  payrollExclusionCandidateIds,
  payrollExclusionCandidatesMatching,
  payrollExclusionFilterOptions,
  reviewPayrollExclusionBulk,
} from '../packs/payroll/service';
import { PAYROLL_EXCLUSION_BULK_MAX } from '../lib/payroll-exclusion-bulk';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

describe('34beedcd Payroll Exclusion: add many at once', () => {
  let base: Base;
  let ctx: SessionContext;
  let two: { companyId: string; departmentId: string };
  let ic = 340000;
  const TODAY = '2026-11-15';
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'payroll', 'active');
    await setSetting(base.tenantId, 'payroll.reset_enabled', true);
    ctx = await entitledCtx(base);
    ic = 340000;
    const [co] = await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName: 'Fictional Second Entity Sdn Bhd' }).returning({ id: schema.company.id });
    const [d] = await owner.db.insert(schema.department).values({ tenantId: base.tenantId, companyId: co.id, name: 'Fictional Second Ops' }).returning({ id: schema.department.id });
    two = { companyId: co.id, departmentId: d.id };
  });
  afterAll(closeAll);

  const scopeIds = () => [base.companyId, two.companyId];
  async function hire(name: string, p: { companyId?: string; departmentId?: string; hiredOn?: string; code?: string; paid?: boolean } = {}) {
    const hiredOn = p.hiredOn ?? '2024-01-01';
    const e = await hireEmployee(ctx, {
      person: { fullName: name, primaryEmail: `${randomUUID()}@fb34beedcd.test` },
      companyId: p.companyId ?? base.companyId, departmentId: p.departmentId ?? base.deptA, employmentType: 'full_time', hiredOn,
      ...(p.code ? { employeeCode: p.code } : {}),
    });
    if (p.paid) {
      await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `900101${++ic}` });
      await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 3000, monthlyAllowance: 0, effectiveFrom: hiredOn });
    }
    return e;
  }
  const liveRows = (employmentIds: readonly string[]) =>
    owner.db.select().from(schema.payrollExclusion)
      .where(and(inArray(schema.payrollExclusion.employmentId, [...employmentIds]), isNull(schema.payrollExclusion.removedAt)));
  const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name);

  it('a. candidates: allowed companies, with the company today, Name order, filters, search and keyset pages', async () => {
    const alpha = await hire('Fictional Alpha', { code: 'FX-A01' });
    const bravo = await hire('Fictional Bravo', { departmentId: base.deptB, code: 'FX-B02' });
    const leaverAhead = await hire('Fictional Charlie Leaving Later', { code: 'FX-C03' });
    await terminateEmployment(ctx, { employmentId: leaverAhead.employmentId, terminationDate: '2026-12-31', terminationType: 'voluntary' });
    const gone = await hire('Fictional Delta Already Gone', { code: 'FX-D04' });
    await terminateEmployment(ctx, { employmentId: gone.employmentId, terminationDate: '2026-10-31', terminationType: 'voluntary' });
    const voided = await hire('Fictional Echo Voided', { code: 'FX-E05' });
    // A voided employment as an import Void leaves it (employment_void_complete_ck), written without the void guard trigger.
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update employment set voided_at = now(), voided_by = ${base.adminUserId}::uuid, void_reason = 'Fictional import error',
        voided_import_attempt_id = gen_random_uuid(), voided_employee_code = employee_code, employee_code = null where id = ${voided.employmentId}::uuid`;
    });
    await hire('Fictional Foxtrot Not Yet Hired', { hiredOn: '2027-01-01', code: 'FX-F06' });
    const other = await hire('Fictional Golf Second Entity', { companyId: two.companyId, departmentId: two.departmentId, code: 'FX-G07' });

    const list = (companyIds: string[], extra: Partial<Parameters<typeof listPayrollExclusionCandidates>[1]> = {}) =>
      listPayrollExclusionCandidates(ctx, { companyIds, scopeIds: scopeIds(), today: TODAY, ...extra });
    const first = await list([base.companyId]);
    expect(names(first.rows)).toEqual(['Fictional Alpha', 'Fictional Bravo', 'Fictional Charlie Leaving Later']);
    expect(first.rows[0]).toMatchObject({ employmentId: alpha.employmentId, employeeCode: 'FX-A01', companyId: base.companyId, department: 'Finance' });
    expect(first.total).toMatchObject({ count: 3, capped: false });
    expect(names((await list([base.companyId, two.companyId])).rows)).toEqual([
      'Fictional Alpha', 'Fictional Bravo', 'Fictional Charlie Leaving Later', 'Fictional Golf Second Entity',
    ]);
    // A company outside the switcher scope is ignored, never widened.
    expect((await listPayrollExclusionCandidates(ctx, { companyIds: [two.companyId], scopeIds: [base.companyId], today: TODAY })).rows).toEqual([]);
    // Filters by the profile's own fields; search by name or (folded) Employee ID.
    expect(names((await list([base.companyId], { criteria: { departmentIds: [base.deptB] } })).rows)).toEqual(['Fictional Bravo']);
    expect(names((await list([base.companyId, two.companyId], { q: 'fx b02' })).rows)).toEqual(['Fictional Bravo']);
    expect(names((await list([base.companyId, two.companyId], { q: 'golf' })).rows)).toEqual(['Fictional Golf Second Entity']);
    expect(other.employmentId).toBeTruthy();
    expect([gone, voided].map((e) => e.employmentId).some((id) => first.rows.some((r) => r.employmentId === id))).toBe(false);

    // 30 more: a page of 25, then 8 (3 above + 30), and back.
    for (let i = 0; i < 30; i++) await hire(`Fictional Page ${String(i).padStart(2, '0')}`);
    const p1 = await list([base.companyId]);
    expect(p1.rows).toHaveLength(25);
    expect(p1).toMatchObject({ hasPrev: false, hasNext: true, total: { count: 33 } });
    const p2 = await list([base.companyId], { after: p1.rows.at(-1)!.employmentId });
    expect(p2.rows).toHaveLength(8);
    expect(p2).toMatchObject({ hasPrev: true, hasNext: false });
    const back = await list([base.companyId], { before: p2.rows[0].employmentId });
    expect(back.rows.map((r) => r.employmentId)).toEqual(p1.rows.map((r) => r.employmentId));
    // "Select all results" returns every match with what the Selected list shows.
    const all = await payrollExclusionCandidateIds(ctx, { companyIds: [base.companyId], scopeIds: scopeIds(), today: TODAY });
    expect(all).toHaveLength(33);
    expect(all.slice(0, 25).map((r) => r.employmentId)).toEqual(p1.rows.map((r) => r.employmentId));
  });

  it('b. filter choices apply to the chosen companies; "still matches" ignores the search', async () => {
    await owner.db.insert(schema.profileOption).values([
      { tenantId: base.tenantId, category: 'branch', value: 'Fictional HQ', label: 'Fictional HQ', isActive: true, scopeCompanyIds: [base.companyId] },
      { tenantId: base.tenantId, category: 'branch', value: 'Fictional Port', label: 'Fictional Port', isActive: true, scopeCompanyIds: [two.companyId] },
      { tenantId: base.tenantId, category: 'branch', value: 'Fictional Closed', label: 'Fictional Closed', isActive: false, scopeCompanyIds: null },
    ]);
    const one = await payrollExclusionFilterOptions(ctx, { companyIds: [base.companyId], scopeIds: scopeIds() });
    expect(one.orgBranch.map((o) => o.value)).toEqual(['Fictional HQ']);
    expect(one.departmentIds.map((o) => o.value)).toEqual(expect.arrayContaining([base.deptA, base.deptB]));
    expect(one.departmentIds.map((o) => o.value)).not.toContain(two.departmentId);
    expect(one.employmentTypes.map((o) => o.value)).toEqual(['full_time', 'part_time', 'contract', 'intern']);
    const both = await payrollExclusionFilterOptions(ctx, { companyIds: [base.companyId, two.companyId], scopeIds: scopeIds() });
    expect(both.orgBranch.map((o) => o.value).sort()).toEqual(['Fictional HQ', 'Fictional Port']);
    expect(both.departmentIds.map((o) => o.value)).toContain(two.departmentId);

    const a = await hire('Fictional Matches A');
    const b = await hire('Fictional Matches B', { departmentId: base.deptB });
    const still = await payrollExclusionCandidatesMatching(ctx, {
      companyIds: [base.companyId], scopeIds: scopeIds(), criteria: { departmentIds: [base.deptA] }, q: 'nobody by this name',
      employmentIds: [a.employmentId, b.employmentId], today: TODAY,
    });
    expect(still).toEqual([a.employmentId]);
  });

  it('c. Review names who is ready and why the others cannot be excluded, and writes nothing', async () => {
    const ready = await hire('Fictional Ready');
    const leftBefore = await hire('Fictional Left Before From');
    await terminateEmployment(ctx, { employmentId: leftBefore.employmentId, terminationDate: '2026-10-15', terminationType: 'voluntary' });
    const overlapping = await hire('Fictional Already Excluded');
    await addPayrollExclusion(ctx, { companyId: base.companyId, employmentId: overlapping.employmentId, from: '2026-12-01', to: null, reason: 'Fictional earlier' });
    const runsOn = await hire('Fictional Runs On');
    await addPayrollExclusion(ctx, { companyId: base.companyId, employmentId: runsOn.employmentId, from: '2026-09-01', to: '2026-10-31', reason: 'Fictional earlier' });
    const denied = await hire('Fictional Denied Entity', { companyId: two.companyId, departmentId: two.departmentId });
    await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: base.tenantId, companyId: two.companyId, permissionKey: 'payroll.exclusion.add', role: 'hr_admin', allowed: false });

    const ids = [ready, leftBefore, overlapping, runsOn, denied].map((e) => e.employmentId);
    const review = await reviewPayrollExclusionBulk(ctx, { employmentIds: ids, from: '2026-11-01', to: null, reason: 'Fictional secondment', scopeIds: scopeIds() });
    expect(review.readyIds).toEqual([ready.employmentId]);
    const why = Object.fromEntries(review.refused.map((r) => [r.employmentId, r]));
    expect(why[leftBefore.employmentId]).toMatchObject({ key: 'notInCompany', args: { from: '2026-11-01' }, name: 'Fictional Left Before From' });
    expect(why[overlapping.employmentId]).toMatchObject({ key: 'overlap', args: { from: '2026-12-01', to: null } });
    expect(why[runsOn.employmentId]).toMatchObject({ key: 'adjacent', args: { from: '2026-09-01', to: '2026-10-31' } });
    expect(why[denied.employmentId]).toMatchObject({ key: 'outOfScope' });
    expect(review.warnings).toEqual({ loan: 0, claim: 0, cp38: 0, zakat: 0, fixedItem: 0 });
    // A window leaving paid days on both sides of it in one month.
    const split = await reviewPayrollExclusionBulk(ctx, { employmentIds: [ready.employmentId], from: '2026-11-10', to: '2026-11-20', reason: 'Fictional', scopeIds: scopeIds() });
    expect(split).toMatchObject({ readyIds: [], refused: [{ employmentId: ready.employmentId, key: 'splitMonth', args: { period: '2026-11' } }] });
    expect(await liveRows([ready.employmentId])).toEqual([]);
    // Bad input is refused by name, like the single Add.
    await expect(reviewPayrollExclusionBulk(ctx, { employmentIds: ids, from: '2026-11-01', to: '2026-10-01', reason: 'x', scopeIds: scopeIds() }))
      .rejects.toMatchObject({ name: 'PayrollExclusionInputError' });
  });

  it('d. Exclude saves the ready employees together, one event each, marks the processed run and names a closed one', async () => {
    const a = await hire('Fictional Bulk A', { paid: true });
    const b = await hire('Fictional Bulk B', { paid: true });
    const c = await hire('Fictional Bulk C Second', { companyId: two.companyId, departmentId: two.departmentId });
    const { batchId: october } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-10' });
    await generatePayslips(ctx, { batchId: october });
    await closeBatch(ctx, { batchId: october });
    const { batchId: november } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    await generatePayslips(ctx, { batchId: november });

    const ids = [a, b, c].map((e) => e.employmentId);
    const input = { employmentIds: ids, from: '2026-10-01', to: null, reason: 'Fictional group secondment', scopeIds: scopeIds() };
    const review = await reviewPayrollExclusionBulk(ctx, input);
    expect(review.readyIds).toEqual([...ids].sort());
    const done = await confirmPayrollExclusionBulk(ctx, { ...input, readyIds: review.readyIds });
    expect(done).toMatchObject({ ok: true, created: 3, closedRunCount: 1, closedRuns: [{ batchId: october, payPeriod: '2026-10', runType: 'regular' }] });

    const rows = await liveRows(ids);
    expect(rows.map((r) => [r.employmentId, r.companyId, r.effectiveFrom, r.effectiveTo, r.reason]).sort()).toEqual([
      [a.employmentId, base.companyId, '2026-10-01', null, 'Fictional group secondment'],
      [b.employmentId, base.companyId, '2026-10-01', null, 'Fictional group secondment'],
      [c.employmentId, two.companyId, '2026-10-01', null, 'Fictional group secondment'],
    ].sort());
    const events = await owner.db.select().from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.tenantId, base.tenantId), eq(schema.domainEvent.eventType, 'payroll-exclusion.created')));
    expect(events.map((e) => e.aggregateId).sort()).toEqual(rows.map((r) => r.id).sort());
    expect(events.every((e) => (e.payload as { bulk?: boolean }).bulk === true)).toBe(true);
    // The processed November run is marked for exactly the two it paid; the closed October run is untouched.
    const [nov] = await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, november));
    expect([...(nov.recalcEmploymentIds ?? [])].sort()).toEqual([a.employmentId, b.employmentId].sort());
    expect(await listRecalcChangeCategories(ctx, { batchId: november })).toEqual({ [a.employmentId]: ['payroll_exclusion'], [b.employmentId]: ['payroll_exclusion'] });
    const [oct] = await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, october));
    expect(oct.status).toBe('closed');
  });

  it('e. all or nothing: a change since the Review saves nothing and returns the fresh Review', async () => {
    const a = await hire('Fictional Stale A');
    const b = await hire('Fictional Stale B');
    const input = { employmentIds: [a.employmentId, b.employmentId], from: '2026-11-01', to: null, reason: 'Fictional', scopeIds: scopeIds() };
    const review = await reviewPayrollExclusionBulk(ctx, input);
    expect(review.readyIds).toHaveLength(2);
    // Someone excludes B on their own in the meantime.
    await addPayrollExclusion(ctx, { companyId: base.companyId, employmentId: b.employmentId, from: '2026-11-01', to: null, reason: 'Fictional single' });
    const done = await confirmPayrollExclusionBulk(ctx, { ...input, readyIds: review.readyIds });
    expect(done).toMatchObject({ ok: false, changed: { readyIds: [a.employmentId], refused: [{ employmentId: b.employmentId, key: 'overlap' }] } });
    expect(await liveRows([a.employmentId])).toEqual([]);
    // Saving what the fresh Review shows works.
    if (done.ok) throw new Error('expected a changed review');
    expect(await confirmPayrollExclusionBulk(ctx, { ...input, readyIds: done.changed.readyIds })).toMatchObject({ ok: true, created: 1 });
  });

  it('f. more than the maximum is refused by name, never clipped', async () => {
    const tooMany = Array.from({ length: PAYROLL_EXCLUSION_BULK_MAX + 1 }, () => randomUUID());
    await expect(reviewPayrollExclusionBulk(ctx, { employmentIds: tooMany, from: '2026-11-01', to: null, reason: 'Fictional', scopeIds: scopeIds() }))
      .rejects.toMatchObject({ name: 'PayrollExclusionBulkTooManyError', count: PAYROLL_EXCLUSION_BULK_MAX + 1 });
    await expect(payrollExclusionCandidatesMatching(ctx, { companyIds: [base.companyId], scopeIds: scopeIds(), employmentIds: tooMany }))
      .rejects.toMatchObject({ name: 'PayrollExclusionBulkTooManyError' });
    const [{ n }] = Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from payroll_exclusion where tenant_id = ${base.tenantId}::uuid`));
    expect(n).toBe(0);
  });

  it('g. "+ Add Employee" is offered per company only with payroll.exclusion.add', async () => {
    await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: base.tenantId, companyId: two.companyId, permissionKey: 'payroll.exclusion.add', role: 'hr_admin', allowed: false });
    const allowed = await payrollExclusionActionsAllowed(ctx, scopeIds());
    expect(allowed.get(base.companyId)).toMatchObject({ add: true });
    expect(allowed.get(two.companyId)).toMatchObject({ add: false });
    const inTwo = await hire('Fictional Not Offered', { companyId: two.companyId, departmentId: two.departmentId });
    const listed = await listPayrollExclusionCandidates(ctx, { companyIds: [two.companyId], scopeIds: scopeIds(), today: TODAY });
    expect(listed.rows).toEqual([]);
    expect(await payrollExclusionCandidatesMatching(ctx, { companyIds: [two.companyId], scopeIds: scopeIds(), employmentIds: [inTwo.employmentId], today: TODAY })).toEqual([]);
    expect((await payrollExclusionFilterOptions(ctx, { companyIds: [two.companyId], scopeIds: scopeIds() })).departmentIds).toEqual([]);
  });
});
