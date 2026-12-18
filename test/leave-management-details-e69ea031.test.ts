/** Board e69ea031 — Leave Management › Leave Entitlement Details, against the database.
 *
 *  - The section opens only for a row of the year's overview (`?type=`); any other type (one the employee is not
 *    eligible for, an unknown or malformed id) closes it with a note.
 *  - Its figures are the overview row's own (same object), and the records behind them come from one bounded read:
 *    a manual adjustment shows who made it and when, a reversed one who reversed it, an automatic one no person;
 *    forfeits keep their kind and date; Leave Taken lists the applications this leave year debited.
 *  - The entitlement table's effective date is its version's start, or null ("Not recorded") when it cannot be
 *    named with certainty. A failed records read leaves the snapshot usable (savepoint).
 *  - Refusal: the records are read only for the employee the snapshot admitted.
 * All names are invented; the HR date is fixed so the expected values are literal. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { leaveManagementDetailRecordsTx, leaveManagementHeaderTx } from '../core/leave-management';
import { leaveEntitlementDetailsTx, leaveEntitlementOverviewTx } from '../app/admin/leave-config/leave-management/overview-data';
import { parseInquiryQuery, InquiryQueryError } from '../lib/leave-inquiry-query';
import { entitlementTransactionHistory, historyTotal } from '../lib/leave-entitlement-overview';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = '2026-06-15';
let b: Base, emp: string, other: string, annual: string, femaleOnly: string, approvedId: string, importedId: string, grantId: string, undoneId: string;

const ledger = (values: Partial<typeof schema.leaveLedger.$inferInsert> & { leaveTypeId: string; entryType: 'accrual' | 'debit' | 'adjustment'; days: string; effectiveOn: string }) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp, ...values });
async function admin(name: string) {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: name, primaryEmail: `${randomUUID()}@details.test` }).returning({ id: schema.person.id });
  return createAppUser(b.tenantId, p.id, 'hr_admin');
}
async function hire(name: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `${randomUUID().slice(0, 8)}@details.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await owner.db.update(schema.person).set({ gender: 'male' }).where(eq(schema.person.id, e.personId));
  return e.employmentId;
}
const query = (employmentId = emp) => parseInquiryQuery({ emp: employmentId, asOf: TODAY }, 'balances');
/** As the page reads it: one session object for the snapshot and every read in it (the scope is admitted for it). */
const details = (rawType: string | undefined, rawYear?: string) => {
  const ctx = adminCtx(b);
  const q = query();
  return leaveInquirySnapshot(ctx, [b.companyId], q, async (tx, scope) => {
    const overview = await leaveEntitlementOverviewTx(tx, ctx, scope, q, { today: TODAY, rawYear, locale: 'en' });
    return { overview, details: await leaveEntitlementDetailsTx(tx, ctx, scope, q, overview, rawType) };
  });
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  annual = b.annualLeaveTypeId;
  emp = await hire('Fictional Nurul');
  other = await hire('Fictional Other');
  const [r] = await owner.db.insert(schema.leaveType).values({
    tenantId: b.tenantId, code: 'FFO', name: 'Fictional Female-only Leave', paid: true, counting: 'calendar_days', eligibility: { gender: ['female'] } as never,
  }).returning({ id: schema.leaveType.id });
  femaleOnly = r.id;
  const maker = await admin('Fictional Siti Admin');
  const reverser = await admin('Fictional Ravi Admin');
  const [grant] = await owner.db.insert(schema.leaveAdjustmentBatch).values({
    tenantId: b.tenantId, actorUserId: maker, days: '2', effectiveOn: '2026-02-01', reason: 'Fictional festive grant', targetMode: 'individual', targetedCount: 1, writtenCount: 1,
  }).returning({ id: schema.leaveAdjustmentBatch.id });
  const [undone] = await owner.db.insert(schema.leaveAdjustmentBatch).values({
    tenantId: b.tenantId, actorUserId: maker, days: '1', effectiveOn: '2026-03-01', reason: 'Fictional correction', targetMode: 'individual', targetedCount: 1, writtenCount: 1,
    reversedAt: new Date('2026-03-02T03:00:00Z'), reversedByUserId: reverser,
  }).returning({ id: schema.leaveAdjustmentBatch.id });
  await ledger({ leaveTypeId: annual, entryType: 'accrual', days: '14', effectiveOn: '2026-01-01' });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '2', effectiveOn: '2026-02-01', reason: 'Fictional festive grant', adjustmentBatchId: grant.id });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '1', effectiveOn: '2026-03-01', reason: 'Fictional correction', adjustmentBatchId: undone.id });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '-1', effectiveOn: '2026-03-02', reason: 'Reversal of: Fictional correction', adjustmentBatchId: undone.id });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '-1', effectiveOn: '2026-01-01', reason: 'sys:carry_forward_cap' });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '-2', effectiveOn: '2026-03-31', reason: 'sys:carry_forward_expiry' });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '0.5', effectiveOn: '2026-04-01', reason: 'sys:profile_recalc:fictional' });
  const [approved] = await owner.db.insert(schema.leaveRequest).values({
    tenantId: b.tenantId, employmentId: emp, leaveTypeId: annual, startDate: '2026-02-10', endDate: '2026-02-11', days: '2', status: 'approved',
  }).returning({ id: schema.leaveRequest.id });
  approvedId = approved.id;
  grantId = grant.id;
  undoneId = undone.id;
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-2', effectiveOn: '2026-02-10', sourceRequestId: approved.id });
  // 6da9ffc4: an imported application keeps its own reference.
  const [imported] = await owner.db.insert(schema.leaveRequest).values({
    tenantId: b.tenantId, employmentId: emp, leaveTypeId: annual, startDate: '2026-05-04', endDate: '2026-05-04', days: '1', status: 'approved', externalReference: 'FIC-IMP-0042',
  }).returning({ id: schema.leaveRequest.id });
  importedId = imported.id;
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-1', effectiveOn: '2026-05-04', sourceRequestId: imported.id });
  // Another employee's application and adjustment: never in this employee's records.
  await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: other, leaveTypeId: annual, entryType: 'adjustment', days: '9', effectiveOn: '2026-02-01', reason: 'Fictional festive grant', adjustmentBatchId: grant.id });
  // The female-only type holds days, but this (male) employee is not eligible for it, so it has no overview row.
  await ledger({ leaveTypeId: femaleOnly, entryType: 'accrual', days: '4', effectiveOn: '2026-02-01' });
  await ledger({ leaveTypeId: annual, entryType: 'accrual', days: '10', effectiveOn: '2025-01-01' });
});

describe('e69ea031 Leave Entitlement Details', () => {
  it('opens for an overview row, with that row\'s own figures and the records behind them', async () => {
    const { overview, details: d } = await details(annual);
    expect(d?.open).toBe(true);
    if (!d?.open) return;
    // The very row the overview shows: the figures cannot disagree.
    expect(d.row).toBe(overview.rows.find((r) => r.leaveTypeId === annual));
    expect(d.records).not.toBeNull();
    const records = d.records!;
    // Adjustments, in effective-date order, this employee only (the other employee's 9.00 is absent).
    expect(records.adjustments.map((a) => [a.effectiveOn, a.days, a.reason])).toEqual([
      ['2026-01-01', -1, 'sys:carry_forward_cap'],
      ['2026-02-01', 2, 'Fictional festive grant'],
      ['2026-03-01', 1, 'Fictional correction'],
      ['2026-03-02', -1, 'Reversal of: Fictional correction'],
      ['2026-03-31', -2, 'sys:carry_forward_expiry'],
      ['2026-04-01', 0.5, 'sys:profile_recalc:fictional'],
    ]);
    const byReason = new Map(records.adjustments.map((a) => [a.reason, a]));
    expect(byReason.get('Fictional festive grant')).toMatchObject({ fromAdjustment: true, madeBy: 'Fictional Siti Admin', reversedBy: null, reversedAt: null });
    expect(byReason.get('Fictional festive grant')!.madeAt).toMatch(/^\d{4}-\d{2}-\d{2} /);
    expect(byReason.get('Fictional correction')).toMatchObject({ madeBy: 'Fictional Siti Admin', reversedBy: 'Fictional Ravi Admin' });
    expect(byReason.get('Fictional correction')!.reversedAt).toMatch(/^2026-03-02/);
    expect(byReason.get('sys:profile_recalc:fictional')).toMatchObject({ fromAdjustment: false, madeBy: null, madeAt: null });
    // Leave Taken: the one approved application this leave year debited.
    expect(records.applications).toEqual([
      { requestId: approvedId, startDate: '2026-02-10', endDate: '2026-02-11', days: 2, debited: 2, status: 'approved', externalReference: null },
      { requestId: importedId, startDate: '2026-05-04', endDate: '2026-05-04', days: 1, debited: 1, status: 'approved', externalReference: 'FIC-IMP-0042' },
    ]);
    // 6da9ffc4: each adjustment carries its Leave Adjustments action's id (Transaction History's reference); an
    // automatic row has none.
    expect(byReason.get('Fictional festive grant')!.batchId).toBe(grantId);
    expect(byReason.get('Reversal of: Fictional correction')!.batchId).toBe(undoneId);
    expect(byReason.get('sys:profile_recalc:fictional')!.batchId).toBeNull();
    expect(records.adjustmentsMore).toBe(false);
    expect(records.applicationsMore).toBe(false);
    // The breakdown, not the records, classifies: forfeits by kind with dates; the HR adjustments as manual items.
    const dv = d.row.breakdown!.derivation!;
    expect(dv.forfeited.map((f) => [f.effectiveOn, f.days, f.kind])).toEqual([['2026-01-01', 1, 'carry_cap'], ['2026-03-31', 2, 'carry_expiry']]);
    expect(dv.adjustments.manual.map((m) => m.reason)).toEqual(['Fictional festive grant', 'Fictional correction', 'Reversal of: Fictional correction']);
    // The automatic recalculation is an Earned to Date credit or an automatic correction, never a manual item.
    const recalc = [...dv.earned.credits.map((c) => c.kind), ...dv.adjustments.system.map((s) => s.kind)];
    expect(recalc).toContain('profile_recalc');
    expect(d.row.taken).toBe(3);
    // 6da9ffc4: Transaction History is these same records, merged; kind by kind its ledger rows add up to the
    // Balance Movement lines the drawer prints (the row's own figures). Brought Forward and its expiry are derived
    // carry figures, reconciled against consistent fixtures in leave-entitlement-overview-6da9ffc4.dom.test.tsx.
    const history = entitlementTransactionHistory(d.row.breakdown!, records, { borrower: false });
    expect(history.recordsFailed).toBe(false);
    expect(history.entries.map((e) => e.date)).toEqual([...history.entries.map((e) => e.date)].sort());
    expect(historyTotal(history, ['credit'])).toBe(d.row.breakdown!.currentYearEntitlement);
    expect(historyTotal(history, ['adjustment', 'system_adjustment'])).toBe(d.row.adjustment);
    expect(historyTotal(history, ['taken', 'other_deduction'])).toBe(-d.row.taken!);
    expect(history.entries.filter((e) => e.kind === 'taken').map((e) => e.reference)).toEqual([approvedId.replace(/-/g, '').slice(0, 8).toUpperCase(), 'FIC-IMP-0042']);
    expect(history.entries.find((e) => e.description === null && e.kind === 'adjustment')).toBeUndefined();
  });

  it('closes for a type that has no row that year, and keeps it across a year change when it applies', async () => {
    const ineligible = await details(femaleOnly);
    expect(ineligible.overview.rows.some((r) => r.leaveTypeId === femaleOnly)).toBe(false);
    expect(ineligible.details).toEqual({ open: false, closedNote: true });
    const past = await details(annual, '2025');
    expect(past.overview.selectedYear).toBe(2025);
    expect(past.details).toMatchObject({ open: true });
    if (past.details?.open) {
      expect(past.details.row.asOf).toBe('2025-12-31');
      // The 2025 leave year's records only: none of 2026's adjustments or applications.
      expect(past.details.records!.adjustments).toEqual([]);
      expect(past.details.records!.applications).toEqual([]);
    }
    expect((await details(randomUUID())).details).toEqual({ open: false, closedNote: true });
    expect((await details('not-a-uuid')).details).toEqual({ open: false, closedNote: true });
    expect((await details(undefined)).details).toBeNull();
  });

  it('names the entitlement table version in force on the as-at date, and nothing when there is none', async () => {
    // Two versions of one table: the first ran from 1 Jul 2025 to 1 Jan 2026, its successor from 1 Jan 2026.
    const lineage = randomUUID();
    const bands = [{ fromYears: 0, toYears: null, days: 14 }];
    await owner.db.insert(schema.entitlementTemplate).values([
      { id: lineage, lineageId: lineage, tenantId: b.tenantId, leaveTypeId: annual, name: 'Fictional Table', serviceBands: bands, validFrom: '2025-07-01', validTo: '2026-01-01' },
      { lineageId: lineage, tenantId: b.tenantId, leaveTypeId: annual, name: 'Fictional Table', serviceBands: bands, validFrom: '2026-01-01' },
    ]);
    const read = (tableName: string | null, asOf = TODAY, cycleStart = '2026-01-01') => {
      const ctx = adminCtx(b);
      const q = query();
      return leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) =>
        leaveManagementDetailRecordsTx(tx, ctx, scope, q, { leaveTypeId: annual, storyTypeId: annual, cycleStart, asOf, tableName }));
    };
    expect((await read('Fictional Table'))!.tableEffectiveOn).toBe('2026-01-01');
    expect((await read('Fictional Table', '2025-12-31', '2025-01-01'))!.tableEffectiveOn).toBe('2025-07-01');
    expect((await read('Fictional Table', '2025-06-30', '2025-01-01'))!.tableEffectiveOn).toBeNull();
    expect((await read('Fictional Other Table'))!.tableEffectiveOn).toBeNull();
    expect((await read(null))!.tableEffectiveOn).toBeNull();
  });

  it('answers null when the records read fails, and the snapshot carries on', async () => {
    const ctx = adminCtx(b);
    const q = query();
    const out = await leaveInquirySnapshot(ctx, [b.companyId], q, async (tx, scope) => {
      const failed = await leaveManagementDetailRecordsTx(tx, ctx, scope, q, { leaveTypeId: annual, storyTypeId: annual, cycleStart: 'not-a-date', asOf: TODAY, tableName: null });
      const [alive] = await tx.execute<{ one: number }>(sql`select 1 as one`);
      const header = await leaveManagementHeaderTx(tx, ctx, scope, q, TODAY);
      return { failed, alive, header };
    });
    expect(out.failed).toBeNull();
    expect(Number(out.alive.one)).toBe(1);
    expect(out.header.employmentId).toBe(emp);
  });

  it('reads records only for the employee the snapshot admitted', async () => {
    const ctx = adminCtx(b);
    const q = query();
    const p = { leaveTypeId: annual, storyTypeId: annual, cycleStart: '2026-01-01', asOf: TODAY, tableName: null };
    // Control: the admitted employee's records read; the other employee's under the same admission are refused.
    await expect(leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) => leaveManagementDetailRecordsTx(tx, ctx, scope, q, p)))
      .resolves.toMatchObject({ adjustmentsMore: false });
    await expect(leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) => leaveManagementDetailRecordsTx(tx, ctx, scope, query(other), p)))
      .rejects.toBeInstanceOf(InquiryQueryError);
  });
});
