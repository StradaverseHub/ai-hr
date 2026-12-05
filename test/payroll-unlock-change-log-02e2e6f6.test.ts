/**
 * 02e2e6f6 part 1 — Unlock from the Payroll Process list, backed by the closed-run change log (migration 8280).
 *
 *   A. Every marking path that skips a CLOSED run (markBatchNeedsRecalc, markBatchesNeedRecalcTx,
 *      markRunsAffectedByEmploymentChangeTx and its windows variant) records the run's changed employees in
 *      app.payroll_closed_run_change instead, never touching the closed batch row (the 0011 trigger stays respected);
 *      repeating a change does not grow the log; imported history is never recorded.
 *   B. The Unlock screen's read (unlockClosedBatchPreview) states the count, the downstream warnings and the permission.
 *   C. Unlock marks exactly the changed employees Reprocess Required on the reopened run, with their categories, stamps
 *      the rows consumed by its own status-history row, recalculates nobody, and keeps everyone else's result.
 *   D. The list's row-action read (payrollDashboardBatchMetadata) offers Unlock only where payroll.unlock is held, and
 *      the list source offers it on Closed native rows only, behind the tenant switch; the screen and the action's
 *      surface flag follow the Close/Reset screen pattern.
 * All names and figures are invented.
 */
import fs from 'node:fs';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import {
  closeBatch,
  createBatch,
  generatePayslips,
  markBatchNeedsRecalc,
  markBatchesNeedRecalcTx,
  markRunsAffectedByEmploymentChangeTx,
  markRunsAffectedByEmploymentWindowsTx,
  setPayrollPermissionGrant,
  unlockClosedBatch,
  unlockClosedBatchPreview,
} from '../packs/payroll/service';
import { payrollDashboardBatchMetadata } from '../core/payroll-view';
import { payrollListAfterUnlock } from '../lib/return-to';
import { REGISTERED_ROUTES } from '../lib/permissions';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { hireEmployee } from '../core/org';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setSetting, type Base } from './harness';

let base: Base;
let icSeq = 0;
const nextIc = () => `9205050${String(10000 + icSeq++).slice(-5)}`;
const PERIOD = '2026-03';

async function hire(name: string, basic: number) {
  const a = adminCtx(base);
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `${name.toLowerCase().replace(/\s+/g, '')}@unlock.test` },
    companyId: base.companyId,
    departmentId: base.deptA,
    employmentType: 'full_time',
    hiredOn: '2026-01-01',
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: nextIc() });
  return e.employmentId;
}
const batchRow = async (id: string) => (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, id)))[0];
const changes = (batchId: string) =>
  owner.db.select().from(schema.payrollClosedRunChange).where(eq(schema.payrollClosedRunChange.batchId, batchId));
const slips = (batchId: string) =>
  owner.db
    .select({ id: schema.payslip.id, employmentId: schema.payslip.employmentId, net: schema.payslip.netPay })
    .from(schema.payslip)
    .where(eq(schema.payslip.batchId, batchId));
const su = () => entitledCtx(base, ['hr_admin', 'super_admin']);

let staff: string[] = [];
async function closedRun(): Promise<string> {
  const a = adminCtx(base);
  const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: PERIOD });
  await generatePayslips(a, { batchId });
  await closeBatch(a, { batchId });
  expect((await batchRow(batchId)).status).toBe('closed');
  return batchId;
}

describe('02e2e6f6 — Unlock and the closed-run change log', () => {
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await owner.db.insert(schema.roleAssignment).values([{ tenantId: base.tenantId, appUserId: base.adminUserId, companyId: null, role: 'super_admin' }]);
    await setSetting(base.tenantId, 'payroll.unlock_enabled', true);
    staff = [await hire('Fictional Ana Unlock', 4100), await hire('Fictional Ben Unlock', 4200), await hire('Fictional Cai Unlock', 4300), await hire('Fictional Dev Unlock', 4400)];
  });
  afterAll(closeAll);

  it('A. every marking path records a closed run\'s changed employees without touching the closed row, once per source', async () => {
    const batchId = await closedRun();
    const ctx: SessionContext = adminCtx(base);
    const [ana, ben, cai, dev] = staff;
    const before = await batchRow(batchId);
    await withTenant(ctx, async (tx) => {
      // The single mark (attendance, tax basis and other direct writers), with no category.
      await markBatchNeedsRecalc(tx, ctx, { batchId, employmentIds: [ben] });
      // The employment-change mark (a compensation save) — returns no closed run as marked.
      expect(await markRunsAffectedByEmploymentChangeTx(tx, ctx, { employmentIds: [ana], category: 'compensation', from: '2026-01-01' })).toEqual([]);
      // Its windows variant (the Fixed Transaction import), two employments.
      expect(await markRunsAffectedByEmploymentWindowsTx(tx, ctx, { category: 'fixed_item', windows: [{ employmentId: ana, from: null }, { employmentId: cai, from: '2026-02-01' }] })).toEqual([]);
      // The set mark naming the run twice, and the same change again: no duplicate.
      await markBatchesNeedRecalcTx(tx, ctx, [{ batchId, employmentIds: [ana], category: 'compensation' }, { batchId, employmentIds: [ben] }]);
    });
    const after = await batchRow(batchId);
    expect(after.status).toBe('closed');
    expect(after.needsRecalcAt).toBeNull();
    expect(after.recalcEmploymentIds).toEqual(before.recalcEmploymentIds);
    const rows = (await changes(batchId)).map((r) => [r.employmentId, r.source, r.consumedAt, r.tenantId, r.recordedBy]).sort((x, y) => `${x[0]}${x[1]}`.localeCompare(`${y[0]}${y[1]}`));
    const expected = [[ana, 'compensation'], [ana, 'fixed_item'], [ben, 'unspecified'], [cai, 'fixed_item']]
      .map(([e, s]) => [e, s, null, base.tenantId, base.adminUserId])
      .sort((x, y) => `${x[0]}${x[1]}`.localeCompare(`${y[0]}${y[1]}`));
    expect(rows).toEqual(expected);
    expect(rows.map((r) => r[0])).not.toContain(dev);
    // No recalc-required event on the closed run: nothing was marked.
    const events = await owner.db.select({ type: schema.domainEvent.eventType }).from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, batchId));
    expect(events.map((e) => e.type)).not.toContain('payroll-batch.recalc-required');
  });

  it('B + C. the screen states the count and warnings; Unlock marks exactly the changed employees and consumes the log', async () => {
    const batchId = await closedRun();
    const ctx: SessionContext = adminCtx(base);
    const [ana, ben, cai] = staff;
    await withTenant(ctx, async (tx) => {
      await markRunsAffectedByEmploymentChangeTx(tx, ctx, { employmentIds: [ana, cai], category: 'compensation', from: null });
      await markBatchNeedsRecalc(tx, ctx, { batchId, employmentIds: [cai] });
    });
    // A payment summary export makes the downstream warning true (the event batchDownstreamWarnings reads).
    await owner.db.insert(schema.domainEvent).values({ tenantId: base.tenantId, aggregateType: 'payroll-batch', aggregateId: batchId, eventType: 'payroll-batch.payment-summary.exported', actorType: 'user', actorId: base.adminUserId, payload: {} });
    const admin = await su();
    const preview = await unlockClosedBatchPreview(admin, batchId);
    expect(preview).toMatchObject({ status: 'closed', companyId: base.companyId, payPeriod: PERIOD, historyImport: false, permitted: true, adoptedByImport: false, reprocessRequired: 2, payslipCount: (await slips(batchId)).length });
    expect(preview?.payslipCount).toBeGreaterThanOrEqual(4);
    expect(preview?.warnings).toMatchObject({ paymentDisbursed: true, statutoryFiled: false });

    const beforeSlips = await slips(batchId);
    const result = await unlockClosedBatch(admin, { batchId, reason: 'Fictional correction after close' });
    expect(result).toMatchObject({ reprocessRequired: 2, warnings: { paymentDisbursed: true } });
    const run = await batchRow(batchId);
    expect(run.status).toBe('processed');
    expect(run.needsRecalcAt).not.toBeNull();
    expect([...(run.recalcEmploymentIds as string[])].sort()).toEqual([ana, cai].sort());
    expect((run.recalcEmploymentIds as string[]).includes(ben)).toBe(false);
    // Nobody recalculated: every payslip is exactly as issued.
    expect((await slips(batchId)).sort((x, y) => x.id.localeCompare(y.id))).toEqual(beforeSlips.sort((x, y) => x.id.localeCompare(y.id)));
    // The log is consumed by this Unlock's own status-history row, which records the count.
    const [history] = await owner.db.select().from(schema.payrollStatusHistory).where(and(eq(schema.payrollStatusHistory.batchId, batchId), eq(schema.payrollStatusHistory.action, 'unlock')));
    expect(history.after).toMatchObject({ status: 'processed', reprocessRequired: 2 });
    const consumed = await changes(batchId);
    expect(consumed.length).toBe(3);
    expect(consumed.every((r) => r.consumedAt !== null && r.consumedByHistoryId === history.id)).toBe(true);
    // The marks carry their categories: compensation for both, and the uncategorised single mark adds none.
    const marks = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, batchId), eq(schema.domainEvent.eventType, 'payroll-batch.recalc-required')));
    expect(marks.map((m) => (m.payload as { changeCategory?: string }).changeCategory ?? null).sort()).toEqual(['compensation', null].sort());
    const [unlocked] = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, batchId), eq(schema.domainEvent.eventType, 'payroll-batch.unlocked')));
    expect((unlocked.payload as { reprocessRequiredEmploymentIds: string[] }).reprocessRequiredEmploymentIds).toEqual([ana, cai].sort());
    // A consumed row is final: the application cannot reopen it (the update rule admits only unconsumed rows).
    await withTenant(admin, (tx) => tx.update(schema.payrollClosedRunChange).set({ consumedAt: null, consumedByHistoryId: null }).where(eq(schema.payrollClosedRunChange.batchId, batchId)));
    expect((await changes(batchId)).every((r) => r.consumedAt !== null)).toBe(true);
    // The run is processed now: a later change marks it directly and the log stays as it was.
    await withTenant(ctx, (tx) => markRunsAffectedByEmploymentChangeTx(tx, ctx, { employmentIds: [ben], category: 'compensation', from: null }));
    expect((await changes(batchId)).length).toBe(3);
    expect((await batchRow(batchId)).recalcEmploymentIds as string[]).toContain(ben);
  });

  it('C. an Unlock with no recorded change marks nobody and is unchanged from before', async () => {
    const batchId = await closedRun();
    const admin = await su();
    expect((await unlockClosedBatchPreview(admin, batchId))?.reprocessRequired).toBe(0);
    expect(await unlockClosedBatch(admin, { batchId, reason: 'Fictional reopen, nothing changed' })).toMatchObject({ reprocessRequired: 0 });
    const run = await batchRow(batchId);
    expect(run.status).toBe('processed');
    expect(run.needsRecalcAt).toBeNull();
  });

  it('D. the row-action read offers Unlock only where payroll.unlock is held, in one transaction', async () => {
    const batchId = await closedRun();
    const admin = await su();
    const meta = await payrollDashboardBatchMetadata(admin, [batchId], [], { unlockCompanyIds: [base.companyId, base.companyId] });
    expect([...meta.unlockCompanies]).toEqual([base.companyId]);
    expect(meta.closeCompanies).toEqual(new Set());
    expect(meta.revertCompanies).toEqual(new Set());
    await setPayrollPermissionGrant(admin, { companyId: base.companyId, permissionKey: 'payroll.unlock', role: 'hr_admin', allowed: false });
    await setPayrollPermissionGrant(admin, { companyId: base.companyId, permissionKey: 'payroll.unlock', role: 'super_admin', allowed: false });
    const denied = await payrollDashboardBatchMetadata(await su(), [batchId], [], { unlockCompanyIds: [base.companyId] });
    expect(denied.unlockCompanies).toEqual(new Set());
    expect((await unlockClosedBatchPreview(await su(), batchId))?.permitted).toBe(false);
  });

  it('D. the list offers Unlock on Closed native rows behind the switch; the screen and action follow the Close/Reset pattern', () => {
    const ROOT = path.resolve(__dirname, '..');
    const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const list = read('app/payroll/page.tsx');
    expect(list).toContain("const unlockOn = settingEnabledOrDefault(s, 'payroll.unlock_enabled');");
    expect(list).toMatch(/\{b\.status === 'closed' && !b\.historyImportAttemptId && unlockOn && unlockCompanies\.has\(b\.companyId\) && \(\s*<Link\s+href=\{`\/payroll\/\$\{b\.id\}\/unlock\?from=\$\{fromQuery\}`\}/);
    expect(list).toMatch(/unlockCompanyIds: unlockOn \? batchPage\.filter\(\(b\) => b\.status === 'closed' && !b\.historyImportAttemptId\)/);
    const screen = read('app/payroll/[batchId]/unlock/page.tsx');
    expect(screen).toContain('<form action={unlockAction}');
    expect(screen).toContain('<input type="hidden" name="surface" value="unlock-screen" />');
    expect(screen).toMatch(/name="reason"/);
    expect(screen).toContain('payrollListReturnTo(sp.from)');
    expect(REGISTERED_ROUTES.has('/payroll/[batchId]/unlock')).toBe(true);
    const actions = read('app/payroll/actions.ts');
    expect(actions).toContain("const onUnlockScreen = formData.get('surface') === 'unlock-screen';");
    expect(actions).toContain('redirect(`/payroll/${batchId}/unlock?${q.toString()}`);');
    // Success from the screen lands on the list, minus a status filter that would hide the run as it now reads.
    expect(payrollListAfterUnlock('/payroll?year=2026&status=closed&q=fictional', 'processed')).toBe('/payroll?year=2026&q=fictional');
    expect(payrollListAfterUnlock('/payroll?year=2026&status=processed', 'processed')).toBe('/payroll?year=2026&status=processed');
    expect(payrollListAfterUnlock('/payroll?year=2026&status=processed', 'reprocess_required')).toBe('/payroll?year=2026');
    expect(payrollListAfterUnlock('https://elsewhere.example/payroll', 'processed')).toBe('/payroll');
  });
});
