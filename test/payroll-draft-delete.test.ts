/**
 * Payroll Process listing — DRAFT delete + resume-on-Step-1 (feedback 4f00d8f0).
 *
 * The feature: a Draft payroll process can be permanently deleted from the listing (confirmation-gated in
 * the UI, draft-only in the service), and resuming a draft re-enters the wizard on Step 1 (Payroll Period &
 * Company Selection, shown read-only for review) instead of jumping to Employee Selection.
 *
 * Tests (harness conventions of test/payroll-draft-resume.test.ts):
 *   a. (pure) wizardInitialStep — BOTH fresh and resume flows open on Step 1 (index 0); pins the
 *      resume-lands-on-Step-1 rule against a regression back to `isResume ? 1 : 0`.
 *   b. Happy-path cascade — deleteDraftBatch removes the batch + its payroll_input /
 *      payroll_individual_txn rows, RELEASES the reserved loan instalment back to 'scheduled'
 *      (reservedBatchId cleared), DETACHES the queued claim (payroll_batch_id → null, claim survives),
 *      deletes the now-orphaned OPEN pay_period, and appends the full event trail
 *      (payroll-batch.deleted with teardown payload, pay-period.deleted,
 *      loan.instalment.reservation-released, claim-request.unqueued-from-payroll). The same
 *      (company, period) can then be re-created — the reporter's delete-and-recreate objective.
 *   c. Draft-only guard — a processed and a closed batch both throw BatchNotDraftError and mutate
 *      nothing (batch + payslips intact). Unwinding a processed run is the sibling Reset feature
 *      (a03b2d9b), never delete.
 *   d. Orphan-period guard — deleting one of two sibling runs leaves the shared pay_period (and the
 *      other run) intact.
 *   e. RLS/company scope — an admin granted only company A cannot delete company B's draft (resolves to
 *      DraftBatchNotFoundError; row untouched).
 *   g. 82a98bda — a draft reset from Processed that still carries a statutory adjustment deletes cleanly, and
 *      the same company + period + cycle can be created again as a clean draft.
 *   h. 82a98bda — a record the delete must not remove (here an applied loan instalment) refuses the delete with
 *      a NAMED reason (DraftDeleteBlockedError 'loan'), and nothing is removed.
 *   i. 82a98bda — a second delete of the same draft (double click) is DraftBatchNotFoundError, not the general
 *      failure.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { randomUUID } from 'node:crypto';
import {
  BatchNotDraftError,
  DraftBatchNotFoundError,
  DraftDeleteBlockedError,
  closeBatch,
  createAdditionalRun,
  createBatch,
  deleteDraftBatch,
  generatePayslips,
  resetProcessedBatch,
  setPayrollInput,
} from '../core/payroll';
import { createLoan, prefillLoansForBatch } from '../core/loans';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { hireEmployee } from '../core/org';
import { wizardInitialStep } from '../app/payroll/process/selection-logic';
import {
  adminCtx,
  closeAll,
  entitledCtx,
  eventTypesFor,
  latestEventPayload,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  setModule,
  setSetting,
  type Base,
  harnessSnapshot,
} from './harness';

let icSeq = 0;
const nextIc = () => `9003030${String(10000 + icSeq++).slice(-5)}`;

let base: Base;

async function hire(name: string, basic = 4000) {
  const a = adminCtx(base);
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `${name.toLowerCase().replace(/\s+/g, '')}@acme.test` },
    companyId: base.companyId,
    departmentId: base.deptA,
    employmentType: 'full_time',
    hiredOn: '2026-01-01',
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: nextIc() });
  return e;
}

const batchRows = (batchId: string) =>
  owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId));

const periodRows = (companyId: string, period: string) =>
  owner.db
    .select()
    .from(schema.payPeriod)
    .where(and(eq(schema.payPeriod.companyId, companyId), eq(schema.payPeriod.period, period)));

describe('Payroll draft delete — pure wizard-entry rule', () => {
  it('a. wizardInitialStep: fresh AND resume flows both open on Step 1 (index 0)', () => {
    expect(wizardInitialStep(false)).toBe(0);
    // The reporter-expected behaviour: resuming a draft returns the user to Step 1 for review, NOT
    // straight to Employee Selection (the pre-feature `isResume ? 1 : 0`).
    expect(wizardInitialStep(true)).toBe(0);
  });
});

describe('Payroll draft delete — deleteDraftBatch (DB)', () => {
  beforeAll(async () => {
    await migrateTestDb();
  });
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
  });
  afterAll(async () => {
    await closeAll();
  });

  it('b. cascades draft child data, releases the loan reservation, detaches the claim, removes the orphan period, and appends the event trail', async () => {
    const a = adminCtx(base);
    const e1 = await hire('Delete One', 5000);

    // A loan whose next instalment will be RESERVED onto the draft.
    await createLoan(a, {
      employmentId: e1.employmentId,
      loanType: 'personal',
      principal: 2400,
      interestRate: 0,
      interestMethod: 'none',
      durationMonths: 12,
      startDate: '2026-01-01',
    });

    const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-05' });
    await prefillLoansForBatch(a, { batchId });
    await setPayrollInput(a, { batchId, employmentId: e1.employmentId, overtimeAmount: 123 });

    // A dated individual transaction on the draft — since f1564110 Phase 2 it must SURVIVE the delete
    // DETACHED (batch_id → null, keeping its (company, pay month) home), not be deleted with the batch.
    const [indivTxn] = await owner.db
      .insert(schema.payrollIndividualTxn)
      .values({
        tenantId: base.tenantId,
        batchId,
        employmentId: e1.employmentId,
        kind: 'earning',
        txnDate: '2026-05-10',
        amount: '150.00',
      })
      .returning({ id: schema.payrollIndividualTxn.id });

    // An approved taxable claim STAMPED onto the draft (as prefillClaimsForBatch does) — must survive
    // the delete DETACHED, not be deleted with the batch.
    const [ct] = await owner.db
      .insert(schema.claimType)
      .values({ tenantId: base.tenantId, code: `MEDICAL_${randomUUID().slice(0, 8)}`, name: 'Medical' })
      .returning({ id: schema.claimType.id });
    const [claim] = await owner.db
      .insert(schema.claimRequest)
      .values({
        tenantId: base.tenantId,
        employmentId: e1.employmentId,
        claimTypeId: ct.id,
        amount: '80.00',
        incurredOn: '2026-05-03',
        taxable: true,
        status: 'approved',
        payrollBatchId: batchId,
      })
      .returning({ id: schema.claimRequest.id });

    // Sanity: the reservation exists before the delete.
    const [reservedBefore] = await owner.db
      .select()
      .from(schema.loanRepayment)
      .where(eq(schema.loanRepayment.reservedBatchId, batchId));
    expect(reservedBefore.status).toBe('reserved');

    const res = await deleteDraftBatch(a, { batchId });
    expect(res.id).toBe(batchId);

    // Batch + draft child rows are gone.
    expect(await batchRows(batchId)).toHaveLength(0);
    expect(
      await owner.db.select().from(schema.payrollInput).where(eq(schema.payrollInput.batchId, batchId)),
    ).toHaveLength(0);
    // The individual transaction SURVIVES the delete, detached back to its (company, pay month) home
    // (f1564110 Phase 2 — draft teardown detaches instead of deleting; ADR-0056 amendment).
    const [indivAfter] = await owner.db
      .select()
      .from(schema.payrollIndividualTxn)
      .where(eq(schema.payrollIndividualTxn.id, indivTxn.id));
    expect(indivAfter).toBeTruthy();
    expect(indivAfter.batchId).toBeNull();
    expect(indivAfter.companyId).toBe(base.companyId);
    expect(indivAfter.payPeriod).toBe('2026-05');

    // The loan reservation is RELEASED, not stranded: back to 'scheduled', reservedBatchId cleared.
    const [repaymentAfter] = await owner.db
      .select()
      .from(schema.loanRepayment)
      .where(eq(schema.loanRepayment.id, reservedBefore.id));
    expect(repaymentAfter.status).toBe('scheduled');
    expect(repaymentAfter.reservedBatchId).toBeNull();

    // The claim SURVIVES, detached and re-queueable (still approved, no batch link).
    const [claimAfter] = await owner.db.select().from(schema.claimRequest).where(eq(schema.claimRequest.id, claim.id));
    expect(claimAfter.status).toBe('approved');
    expect(claimAfter.payrollBatchId).toBeNull();

    // The sole-run OPEN pay_period is tidied away.
    expect(await periodRows(base.companyId, '2026-05')).toHaveLength(0);

    // Event trail: the batch-level delete event carries the teardown audit payload…
    const batchEvents = await eventTypesFor(base.tenantId, batchId);
    expect(batchEvents).toContain('payroll-batch.deleted');
    const payload = (await latestEventPayload(base.tenantId, batchId, 'payroll-batch.deleted')) as {
      payPeriodId: string;
      payPeriodDeleted: boolean;
      deletedChildCounts: { inputs: number; components: number; payslips: number };
      releasedLoanRepaymentIds: string[];
      detachedClaimIds: string[];
      detachedIndividualTxnIds: string[];
    };
    expect(payload.payPeriodDeleted).toBe(true);
    expect(payload.deletedChildCounts.inputs).toBeGreaterThanOrEqual(1);
    expect(payload.deletedChildCounts.payslips).toBe(0); // a draft has no payslips — defensive delete found none
    expect(payload.releasedLoanRepaymentIds).toEqual([reservedBefore.id]);
    expect(payload.detachedClaimIds).toEqual([claim.id]);
    expect(payload.detachedIndividualTxnIds).toEqual([indivTxn.id]); // detached, not deleted (f1564110 Phase 2)
    // …and the per-row cross-aggregate events landed on their own aggregates.
    expect(await eventTypesFor(base.tenantId, reservedBefore.id)).toContain('loan.instalment.reservation-released');
    expect(await eventTypesFor(base.tenantId, claim.id)).toContain('claim-request.unqueued-from-payroll');
    expect(await eventTypesFor(base.tenantId, indivTxn.id)).toContain('payroll.individual-txn.detached');
    expect(await eventTypesFor(base.tenantId, payload.payPeriodId)).toContain('pay-period.deleted');

    // Reporter's objective: the mistaken draft can be re-created cleanly for the SAME company+period.
    const recreated = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-05' });
    expect(recreated.batchId).toBeTruthy();
  });

  it('f. a batch reverted Processed→Draft (with rollback status-history + unlock/reprocess children) still deletes cleanly (feedback ec3873a6)', async () => {
    // The reported bug: a draft created by reverting a PROCESSED run carries payroll_status_history
    // ('rollback') rows that FK-reference the batch with NO onDelete cascade, so the final
    // tx.delete(payroll_batch) threw a foreign-key violation and leaked the raw SQL. teardownDraftChildren
    // must now clear EVERY batch-keyed audit/control child so the hard delete completes.
    // The Reset gate, ON for THIS tenant (ADR-0077 slice 3). `resetProcessedBatch` reads
    // `payroll.reset_enabled` from the tenant's rows now, not from the environment: seedBase seeds no
    // row for it (the suite's env has the legacy flag deleted, so `legacyEnabledSettingsIn` is empty)
    // and the catalog default is FALSE, so the revert below needs an explicit grant, exactly as an
    // operator would make it. Nothing leaks into the shared worker any more — the state is a row in
    // this tenant that `resetDb` truncates, which is why the old try/finally is gone.
    await setSetting(base.tenantId, 'payroll.reset_enabled', true);
    // …and it must be driven through a REAL snapshot. `adminCtx`'s snapshot is synthetic: its settings
    // map is `legacyEnabledSettingsIn(process.env)`, which the suite makes EMPTY, so every setting reads
    // its CATALOG DEFAULT and the row above reaches it only via the harness's in-memory mirror.
    // `entitledCtx` reads the tenant's rows, point-in-time, hence after the grant.
    const a = await entitledCtx(base);
    const e1 = await hire('Revert Delete', 4200);
    const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-07' });
    await generatePayslips(a, { batchId }); // → 'processed'

    // Revert to draft — this writes the 'rollback' payroll_status_history row that caused the FK leak.
    await resetProcessedBatch(a, { batchId, reason: 'correcting a keyed figure' });
    expect((await batchRows(batchId))[0].status).toBe('draft');

    const statusHistBefore = await owner.db
      .select()
      .from(schema.payrollStatusHistory)
      .where(eq(schema.payrollStatusHistory.batchId, batchId));
    expect(statusHistBefore.length).toBeGreaterThanOrEqual(1); // the rollback snapshot — reproduces the bug

    // Also plant the OTHER batch-keyed children an unlock-then-reprocess path can leave, so the teardown
    // is proven to clear all four FK tables (result-history, reprocess-job, step-up challenge), not just
    // status-history. Owner client bypasses RLS for the fixture insert.
    await owner.db.insert(schema.payrollEmployeeResultHistory).values({
      tenantId: base.tenantId,
      batchId,
      employmentId: e1.employmentId,
      action: 'reprocess',
      actorType: 'user',
      actorId: null,
    });
    await owner.db.insert(schema.payrollReprocessJob).values({
      tenantId: base.tenantId,
      batchId,
      idempotencyKey: `idem_${randomUUID()}`,
      status: 'completed',
      employmentIds: [e1.employmentId],
    });
    await owner.db.insert(schema.payrollStepUpChallenge).values({
      tenantId: base.tenantId,
      userId: randomUUID(),
      batchId,
      purpose: 'unlock',
      codeHash: 'x'.repeat(16),
      expiresAt: new Date(Date.now() + 60_000),
    });

    // The delete now succeeds where it previously threw the FK "Failed query" error.
    const res = await deleteDraftBatch(a, { batchId });
    expect(res.id).toBe(batchId);

    // Batch gone, and EVERY batch-keyed child cleared (no orphan pointing at the deleted batch).
    expect(await batchRows(batchId)).toHaveLength(0);
    expect(
      await owner.db.select().from(schema.payrollStatusHistory).where(eq(schema.payrollStatusHistory.batchId, batchId)),
    ).toHaveLength(0);
    expect(
      await owner.db
        .select()
        .from(schema.payrollEmployeeResultHistory)
        .where(eq(schema.payrollEmployeeResultHistory.batchId, batchId)),
    ).toHaveLength(0);
    expect(
      await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.batchId, batchId)),
    ).toHaveLength(0);
    expect(
      await owner.db.select().from(schema.payrollStepUpChallenge).where(eq(schema.payrollStepUpChallenge.batchId, batchId)),
    ).toHaveLength(0);

    // The deletion is audited (durable trail survives the hard delete) with the child counts.
    const payload = (await latestEventPayload(base.tenantId, batchId, 'payroll-batch.deleted')) as {
      deletedChildCounts: {
        statusHistory: number;
        resultHistory: number;
        reprocessJobs: number;
        stepUpChallenges: number;
      };
    };
    expect(payload.deletedChildCounts.statusHistory).toBeGreaterThanOrEqual(1);
    expect(payload.deletedChildCounts.resultHistory).toBe(1);
    expect(payload.deletedChildCounts.reprocessJobs).toBe(1);
    expect(payload.deletedChildCounts.stepUpChallenges).toBe(1);
  });

  it('c. draft-only guard: processed and closed batches throw BatchNotDraftError and mutate nothing', async () => {
    const a = adminCtx(base);
    await hire('Guard One');
    const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-05' });
    await generatePayslips(a, { batchId }); // → 'processed'

    await expect(deleteDraftBatch(a, { batchId })).rejects.toBeInstanceOf(BatchNotDraftError);
    expect(await batchRows(batchId)).toHaveLength(1);
    const slips = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
    expect(slips.length).toBeGreaterThanOrEqual(1); // payslips untouched — Reset (a03b2d9b) owns that path

    await closeBatch(a, { batchId }); // → 'closed'
    await expect(deleteDraftBatch(a, { batchId })).rejects.toBeInstanceOf(BatchNotDraftError);
    expect(await batchRows(batchId)).toHaveLength(1);
  });

  it('d. deleting one of two sibling runs leaves the shared pay_period and the other run intact', async () => {
    // Multi-cycle ON for THIS tenant (ADR-0077 slice 3): `createAdditionalRun` reads the
    // `multi_cycle_payroll` entitlement row now, not MULTI_CYCLE_PAYROLL_ENABLED. seedBase seeds no row
    // (it narrows the parity set by the live env, and test/env.ts deletes the flag), so the second run
    // below needs an explicit grant — and it is driven through a REAL snapshot because `adminCtx` is
    // entitlements-exempt and would answer true for the module whether or not the grant existed.
    // `entitledCtx` reads point-in-time, hence after `setModule`. (The old env write was never cleaned
    // up and leaked into the shared worker; the row is truncated by `resetDb`.)
    await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
    const a = await entitledCtx(base);
    await hire('Sibling One');
    const { batchId: regularId } = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-05' });
    const { batchId: offCycleId } = await createAdditionalRun(a, {
      companyId: base.companyId,
      payPeriod: '2026-05',
      runType: 'off_cycle',
      remarks: 'Advance Salary',
      paymentDate: '2026-05-10',
    });

    await deleteDraftBatch(a, { batchId: offCycleId });

    expect(await batchRows(offCycleId)).toHaveLength(0);
    expect(await batchRows(regularId)).toHaveLength(1); // sibling untouched
    expect(await periodRows(base.companyId, '2026-05')).toHaveLength(1); // shared parent stays
    const payload = (await latestEventPayload(base.tenantId, offCycleId, 'payroll-batch.deleted')) as {
      payPeriodDeleted: boolean;
    };
    expect(payload.payPeriodDeleted).toBe(false);
  });

  it('e. company scope (RLS): an admin granted only company A cannot delete company B\'s draft', async () => {
    const a = adminCtx(base);
    // Company B in the same tenant, with a draft created by the group-wide admin.
    const [coB] = await owner.db
      .insert(schema.company)
      .values({ tenantId: base.tenantId, legalName: 'Other Sdn Bhd' })
      .returning({ id: schema.company.id });
    const { batchId } = await createBatch(a, { companyId: coB.id, payPeriod: '2026-05' });

    // An hr_admin GRANTED ONLY company A (the base company) — RLS hides company B's batch entirely.
    const [u] = await owner.db
      .insert(schema.appUser)
      .values({ tenantId: base.tenantId, workosUserId: `user_${randomUUID()}`, personId: null })
      .returning({ id: schema.appUser.id });
    await owner.db
      .insert(schema.roleAssignment)
      .values({ tenantId: base.tenantId, appUserId: u.id, companyId: base.companyId, role: 'hr_admin' });
    const scoped: SessionContext = {
      tenantId: base.tenantId,
      userId: u.id,
      grants: [{ role: 'hr_admin', companyId: base.companyId }],
      // r292 — a REAL snapshot: core/payroll.ts is module-gated now (core/module-gate.ts), and a context
      // with neither entitlements nor an exemption marker throws EntitlementsUnresolvedError before RLS
      // gets a word in. This assertion is about COMPANY SCOPE, so the tenant must hold Payroll or the
      // green would be pinning the wrong refusal.
      entitlements: harnessSnapshot(base.tenantId),
    };

    await expect(deleteDraftBatch(scoped, { batchId })).rejects.toBeInstanceOf(DraftBatchNotFoundError);
    expect(await batchRows(batchId)).toHaveLength(1); // untouched
  });

  it('g. a reset draft that still carries a statutory adjustment deletes cleanly and can be recreated (82a98bda)', async () => {
    await setSetting(base.tenantId, 'payroll.reset_enabled', true);
    const a = await entitledCtx(base);
    const e1 = await hire('Adjusted Delete', 4300);
    const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-08' });
    await generatePayslips(a, { batchId }); // → 'processed'
    // A statutory adjustment saved on the processed run (owner insert: the fixture, not the adjustment
    // screen, is under test). Reset keeps it, which is what used to hold the draft.
    await owner.db.insert(schema.payrollStatutoryAdjustment).values({
      tenantId: base.tenantId,
      batchId,
      employmentId: e1.employmentId,
      pcb: '12.00',
      reason: 'fixture: keyed PCB correction',
    });
    await resetProcessedBatch(a, { batchId, reason: 'correcting a keyed figure' });
    expect((await batchRows(batchId))[0].status).toBe('draft');

    const res = await deleteDraftBatch(a, { batchId });
    expect(res.id).toBe(batchId);
    expect(await batchRows(batchId)).toHaveLength(0);
    expect(
      await owner.db
        .select()
        .from(schema.payrollStatutoryAdjustment)
        .where(eq(schema.payrollStatutoryAdjustment.batchId, batchId)),
    ).toHaveLength(0);
    const payload = (await latestEventPayload(base.tenantId, batchId, 'payroll-batch.deleted')) as {
      deletedChildCounts: { statutoryAdjustments: number };
    };
    expect(payload.deletedChildCounts.statutoryAdjustments).toBe(1);

    // The reporter's objective: the same company, period and cycle start again as a clean draft.
    const recreated = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-08' });
    expect(recreated.batchId).not.toBe(batchId);
    expect((await batchRows(recreated.batchId))[0].status).toBe('draft');
    expect(
      await owner.db
        .select()
        .from(schema.payrollStatutoryAdjustment)
        .where(eq(schema.payrollStatutoryAdjustment.batchId, recreated.batchId)),
    ).toHaveLength(0);
  });

  it('h. a record the delete must not remove refuses with a named reason and removes nothing (82a98bda)', async () => {
    const a = adminCtx(base);
    const e1 = await hire('Blocked Delete', 5000);
    await createLoan(a, {
      employmentId: e1.employmentId,
      loanType: 'personal',
      principal: 2400,
      interestRate: 0,
      interestMethod: 'none',
      durationMonths: 12,
      startDate: '2026-01-01',
    });
    const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-05' });
    await setPayrollInput(a, { batchId, employmentId: e1.employmentId, overtimeAmount: 50 });
    // An instalment recorded as APPLIED by this run. Delete has no business undoing a repayment, so the link
    // must refuse the delete rather than be cleared.
    const [instalment] = await owner.db
      .select({ id: schema.loanRepayment.id })
      .from(schema.loanRepayment)
      .where(and(eq(schema.loanRepayment.employmentId, e1.employmentId), eq(schema.loanRepayment.sequenceNo, 2)));
    expect(instalment).toBeTruthy();
    await owner.db
      .update(schema.loanRepayment)
      .set({ status: 'applied', appliedBatchId: batchId, appliedAmount: '200.00', appliedAt: new Date() })
      .where(eq(schema.loanRepayment.id, instalment.id));

    const refusal = await deleteDraftBatch(a, { batchId }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(refusal).toBeInstanceOf(DraftDeleteBlockedError);
    expect((refusal as DraftDeleteBlockedError).reason).toBe('loan');

    // One transaction: the draft, its inputs, its open period and the instalment are all exactly as before.
    expect(await batchRows(batchId)).toHaveLength(1);
    expect(
      await owner.db.select().from(schema.payrollInput).where(eq(schema.payrollInput.batchId, batchId)),
    ).toHaveLength(1);
    expect(await periodRows(base.companyId, '2026-05')).toHaveLength(1);
    const [after] = await owner.db.select().from(schema.loanRepayment).where(eq(schema.loanRepayment.id, instalment.id));
    expect(after.appliedBatchId).toBe(batchId);
    expect(await eventTypesFor(base.tenantId, batchId)).not.toContain('payroll-batch.deleted');
  });

  it('i. a second delete of the same draft is DraftBatchNotFoundError (82a98bda)', async () => {
    const a = adminCtx(base);
    await hire('Twice Delete');
    const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: '2026-05' });
    await deleteDraftBatch(a, { batchId });
    await expect(deleteDraftBatch(a, { batchId })).rejects.toBeInstanceOf(DraftBatchNotFoundError);
  });
});
