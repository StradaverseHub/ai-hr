/** Board a8ccc5ab — Leave Management › Leave Taken, Leave History and Adjustment History, against the database.
 *
 *  - Leave Taken: only approved leave counts; pending, rejected, withdrawn and cancelled never appear; approved future
 *    dates are apart; a partial cancellation counts its surviving dates only and its give-back is not deducted;
 *    imported history counts as taken, deducted 0; the 30 Dec – 2 Jan application with 1 Jan a holiday splits
 *    2.00 + 1.00; a calendar-counted type counts every date; date-by-date approval counts only approved dates; a
 *    schedule change since application is NOT split (shown whole on its start date). Statements do not grow with
 *    the number of applications.
 *  - Leave History: Application date vs Leave date on an application made in December for January; Withdrawn vs
 *    Cancelled; a split application is one line; search by reference; the same rows as Employee Leave Record.
 *  - Adjustment History: effective vs created date; a reversed adjustment; automatic system entries left out;
 *    the balance before and after.
 *  - Reconciliation with Leave Entitlement for a whole calendar year.
 *  - Authorization: another employee under the admitted scope, a company outside the selection and a non-admin are refused.
 * All names are invented; the HR date is fixed so the expected values are literal. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext, Tx } from '../db/client';
import { hireEmployee } from '../core/org';
import { A2C_RECALC_REASON_PREFIX, CARRY_FORFEIT_REASON_CAP } from '../core/leave';
import { leaveInquiryRecordsKeysetPageTx, leaveInquirySnapshot, type LeaveInquiryContext } from '../core/leave-inquiry';
import { automaticAdjustmentSql, leaveManagementAdjustmentsTx, leaveManagementHistoryTx, leaveManagementTakenTx, summariseLeaveTaken } from '../core/leave-management';
import { classifyLedgerAdjustment } from '../core/read';
import { readReportTabTx } from '../app/admin/leave-config/leave-management/tab-data';
import { parseInquiryQuery, InquiryQueryError } from '../lib/leave-inquiry-query';
import { parseKeysetPageQuery } from '../lib/pagination';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

const TODAY = '2026-06-15';
let b: Base, emp: string, other: string, annual: string, working: string;
const ids: Record<string, string> = {};

async function hire(name: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `${randomUUID().slice(0, 8)}@tabs.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  return e.employmentId;
}
async function request(key: string, v: Partial<typeof schema.leaveRequest.$inferInsert> & { leaveTypeId: string; startDate: string; endDate: string; days: string; status: 'pending' | 'approved' | 'rejected' | 'cancelled'; appliedAt: string }) {
  const { appliedAt, ...values } = v;
  const [r] = await owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId: emp, createdAt: new Date(appliedAt), ...values }).returning({ id: schema.leaveRequest.id });
  ids[key] = r.id;
  return r.id;
}
const ledger = (v: Partial<typeof schema.leaveLedger.$inferInsert> & { leaveTypeId: string; entryType: 'accrual' | 'debit' | 'adjustment'; days: string; effectiveOn: string }) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp, ...v });
const query = (employmentId = emp) => parseInquiryQuery({ emp: employmentId }, 'balances');
/** As the page reads it: one session for the snapshot and every read in it. */
function inSnapshot<T>(read: (tx: Tx, ctx: SessionContext, scope: LeaveInquiryContext) => Promise<T>, companyIds?: string[], ctx: SessionContext = adminCtx(b)) {
  return leaveInquirySnapshot(ctx, companyIds ?? [b.companyId], query(), (tx, scope) => read(tx, ctx, scope));
}
const tab = (name: 'taken' | 'history' | 'adjustments', sp: Record<string, string | string[] | undefined> = {}) =>
  inSnapshot((tx, ctx, scope) => readReportTabTx(tx, ctx, scope, query(), { tab: name, sp, today: TODAY, locale: 'en' }));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  annual = b.annualLeaveTypeId; // calendar-counted
  const [w] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'FWD', name: 'Fictional Working-day Leave', paid: true, counting: 'working_days' })
    .returning({ id: schema.leaveType.id });
  working = w.id;
  emp = await hire('Fictional Aisyah');
  other = await hire('Fictional Other');
  await owner.db.insert(schema.holiday).values({ tenantId: b.tenantId, country: 'MY', holidayDate: '2026-01-01', name: 'Fictional New Year' });
  await ledger({ leaveTypeId: annual, entryType: 'accrual', days: '14', effectiveOn: '2026-01-01' });
  await ledger({ leaveTypeId: working, entryType: 'accrual', days: '20', effectiveOn: '2025-01-01' });

  // 1. 30 Dec 2025 (Tue) – 2 Jan 2026 (Fri), working days, 1 Jan a holiday: 3 days.
  await request('boundary', { leaveTypeId: working, startDate: '2025-12-30', endDate: '2026-01-02', days: '3', status: 'approved', appliedAt: '2025-12-01T02:00:00Z', decidedAt: new Date('2025-12-02T02:00:00Z') });
  await ledger({ leaveTypeId: working, entryType: 'debit', days: '-3', effectiveOn: '2025-12-30', sourceRequestId: ids.boundary });
  // 2. Calendar-counted, Fri 30 Jan – Mon 2 Feb: 4 days.
  await request('calendar', { leaveTypeId: annual, startDate: '2026-01-30', endDate: '2026-02-02', days: '4', status: 'approved', appliedAt: '2026-01-10T02:00:00Z', decidedAt: new Date('2026-01-11T02:00:00Z') });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-4', effectiveOn: '2026-01-30', sourceRequestId: ids.calendar });
  // 3. Date-by-date approval, Mon 2 – Wed 4 Mar, the middle date rejected: 2 days.
  await request('perDate', { leaveTypeId: working, startDate: '2026-03-02', endDate: '2026-03-04', days: '2', status: 'approved', appliedAt: '2026-02-20T02:00:00Z', decidedAt: new Date('2026-02-21T02:00:00Z') });
  await owner.db.insert(schema.leaveRequestDate).values([
    { tenantId: b.tenantId, leaveRequestId: ids.perDate, subjectEmploymentId: emp, leaveDate: '2026-03-02', days: '1', status: 'approved' },
    { tenantId: b.tenantId, leaveRequestId: ids.perDate, subjectEmploymentId: emp, leaveDate: '2026-03-03', days: '1', status: 'rejected' },
    { tenantId: b.tenantId, leaveRequestId: ids.perDate, subjectEmploymentId: emp, leaveDate: '2026-03-04', days: '1', status: 'approved' },
  ]);
  await ledger({ leaveTypeId: working, entryType: 'debit', days: '-2', effectiveOn: '2026-03-02', sourceRequestId: ids.perDate });
  // 4. Mon 9 – Wed 11 Mar holds 3 working days today, but 5 were recorded (the schedule changed): not split.
  await request('changed', { leaveTypeId: working, startDate: '2026-03-09', endDate: '2026-03-11', days: '5', status: 'approved', appliedAt: '2026-03-01T02:00:00Z', decidedAt: new Date('2026-03-02T02:00:00Z') });
  await ledger({ leaveTypeId: working, entryType: 'debit', days: '-5', effectiveOn: '2026-03-09', sourceRequestId: ids.changed });
  // 5–8. Pending, rejected, withdrawn (cancelled while pending), cancelled after approval (charged, then given back).
  await request('pending', { leaveTypeId: annual, startDate: '2026-04-06', endDate: '2026-04-06', days: '1', status: 'pending', appliedAt: '2026-04-01T02:00:00Z' });
  await request('rejected', { leaveTypeId: annual, startDate: '2026-04-07', endDate: '2026-04-07', days: '1', status: 'rejected', appliedAt: '2026-04-01T03:00:00Z', decidedAt: new Date('2026-04-02T02:00:00Z') });
  await request('withdrawn', { leaveTypeId: annual, startDate: '2026-04-08', endDate: '2026-04-08', days: '1', status: 'cancelled', appliedAt: '2026-04-01T04:00:00Z' });
  await request('cancelled', { leaveTypeId: annual, startDate: '2026-04-09', endDate: '2026-04-09', days: '1', status: 'cancelled', appliedAt: '2026-04-01T05:00:00Z', decidedAt: new Date('2026-04-02T03:00:00Z') });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-1', effectiveOn: '2026-04-09', sourceRequestId: ids.cancelled });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '1', effectiveOn: '2026-04-09', sourceRequestId: ids.cancelled });
  // 9. A partial cancellation: 4–6 May applied (3 days), 6 May given back. The first segment keeps the original id.
  const group = randomUUID();
  await request('splitKept', { leaveTypeId: annual, startDate: '2026-05-04', endDate: '2026-05-05', days: '2', status: 'approved', parentGroupId: group, appliedAt: '2026-04-20T02:00:00Z', decidedAt: new Date('2026-04-21T02:00:00Z') });
  await request('splitGone', { leaveTypeId: annual, startDate: '2026-05-06', endDate: '2026-05-06', days: '1', status: 'cancelled', parentGroupId: group, appliedAt: '2026-04-20T02:00:00Z', decidedAt: new Date('2026-04-21T02:00:00Z') });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-3', effectiveOn: '2026-05-04', sourceRequestId: ids.splitKept });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '3', effectiveOn: '2026-05-04', sourceRequestId: ids.splitKept });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-2', effectiveOn: '2026-05-04', sourceRequestId: ids.splitKept });
  // 10. Approved, after today: 16–17 Jun.
  await request('future', { leaveTypeId: annual, startDate: '2026-06-16', endDate: '2026-06-17', days: '2', status: 'approved', appliedAt: '2026-06-01T02:00:00Z', decidedAt: new Date('2026-06-02T02:00:00Z') });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-2', effectiveOn: '2026-06-16', sourceRequestId: ids.future });
  // 11. Imported from a previous system, never charged here.
  await request('imported', { leaveTypeId: annual, startDate: '2026-02-16', endDate: '2026-02-16', days: '1', status: 'approved', importedHistory: true, externalReference: 'LV/2026/0042', appliedAt: '2026-02-10T02:00:00Z' });
  // 12. Applied for on 20 Dec 2025 (Malaysia) for 5 Jan 2026.
  await request('december', { leaveTypeId: annual, startDate: '2026-01-05', endDate: '2026-01-05', days: '1', status: 'approved', appliedAt: '2025-12-20T03:00:00Z', decidedAt: new Date('2025-12-21T02:00:00Z') });
  await ledger({ leaveTypeId: annual, entryType: 'debit', days: '-1', effectiveOn: '2026-01-05', sourceRequestId: ids.december });
  // Another employee's approved leave in the same period: never in this employee's tabs.
  await owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId: other, leaveTypeId: annual, startDate: '2026-02-10', endDate: '2026-02-11', days: '2', status: 'approved' });

  // Adjustments: a festive grant (made 28 Jan, effective 1 Feb), a reversed correction, and automatic entries.
  const maker = await admin('Fictional Siti Admin');
  const reverser = await admin('Fictional Ravi Admin');
  const [grant] = await owner.db.insert(schema.leaveAdjustmentBatch).values({
    tenantId: b.tenantId, actorUserId: maker, days: '2', effectiveOn: '2026-02-01', reason: 'Fictional festive grant', targetMode: 'criteria', targetedCount: 3, writtenCount: 3,
    criteria: { companyIds: [b.companyId] } as never, createdAt: new Date('2026-01-28T02:00:00Z'),
  }).returning({ id: schema.leaveAdjustmentBatch.id });
  const [undone] = await owner.db.insert(schema.leaveAdjustmentBatch).values({
    tenantId: b.tenantId, actorUserId: maker, days: '1', effectiveOn: '2026-03-01', reason: 'Fictional correction', targetMode: 'individual', targetedCount: 1, writtenCount: 1,
    reversedAt: new Date('2026-03-02T03:00:00Z'), reversedByUserId: reverser,
  }).returning({ id: schema.leaveAdjustmentBatch.id });
  ids.grantBatch = grant.id;
  const [g] = await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp, leaveTypeId: annual, entryType: 'adjustment', days: '2', effectiveOn: '2026-02-01', reason: 'Fictional festive grant', adjustmentBatchId: grant.id })
    .returning({ id: schema.leaveLedger.id });
  ids.grantRow = g.id;
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '1', effectiveOn: '2026-03-01', reason: 'Fictional correction', adjustmentBatchId: undone.id });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '-1', effectiveOn: '2026-03-02', reason: 'Reversal of: Fictional correction', adjustmentBatchId: undone.id });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '-1', effectiveOn: '2026-01-01', reason: CARRY_FORFEIT_REASON_CAP });
  await ledger({ leaveTypeId: annual, entryType: 'adjustment', days: '0.5', effectiveOn: '2026-04-01', reason: `${A2C_RECALC_REASON_PREFIX}:2026-04-01` });
  await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: other, leaveTypeId: annual, entryType: 'adjustment', days: '9', effectiveOn: '2026-02-01', reason: 'Fictional festive grant', adjustmentBatchId: grant.id });
});
async function admin(name: string) {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: name, primaryEmail: `${randomUUID()}@tabs.test` }).returning({ id: schema.person.id });
  return createAppUser(b.tenantId, p.id, 'hr_admin');
}

describe('a8ccc5ab Leave Taken', () => {
  it('counts only approved leave taken in the period, with the rules of the plan', async () => {
    const data = await tab('taken');
    if (data.kind !== 'taken') throw new Error(data.kind);
    expect(data.period).toEqual({ preset: 'thisYear', from: '2026-01-01', to: '2026-12-31' });
    const byId = new Map(data.summary.records.map((r) => [r.source.requestId, r]));
    // Never: pending, rejected, withdrawn, cancelled, the cancelled segment, another employee's leave.
    for (const key of ['pending', 'rejected', 'withdrawn', 'cancelled', 'splitGone']) expect(byId.has(ids[key]), key).toBe(false);
    expect(data.summary.records.every((r) => Object.values(ids).includes(r.source.requestId))).toBe(true);
    // The 2026 part of 30 Dec – 2 Jan is 2 Jan only.
    expect(byId.get(ids.boundary)).toMatchObject({ taken: 1, deducted: 1, crossesPeriod: true });
    expect(byId.get(ids.boundary)!.takenDays.map((d) => d.date)).toEqual(['2026-01-02']);
    // Calendar-counted: every date, the weekend included.
    expect(byId.get(ids.calendar)!.takenDays.map((d) => d.date)).toEqual(['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
    // Date-by-date approval: the rejected middle date does not count.
    expect(byId.get(ids.perDate)!.takenDays.map((d) => d.date)).toEqual(['2026-03-02', '2026-03-04']);
    // The schedule changed since application: whole, on its start date, marked.
    expect(byId.get(ids.changed)).toMatchObject({ taken: 5, deducted: 5 });
    expect(byId.get(ids.changed)!.source.notSplit).toBe(true);
    expect(byId.get(ids.changed)!.takenDays.map((d) => d.date)).toEqual(['2026-03-09']);
    // Partial cancellation: the kept dates only, net deducted (the give-back is out of it).
    expect(byId.get(ids.splitKept)).toMatchObject({ taken: 2, deducted: 2 });
    // Imported history: taken, never deducted here; its own reference.
    expect(byId.get(ids.imported)).toMatchObject({ taken: 1, deducted: 0 });
    expect(byId.get(ids.imported)!.source.reference).toBe('LV/2026/0042');
    // Approved after today: apart, never in taken.
    expect(byId.get(ids.future)).toMatchObject({ taken: 0, future: 2 });
    // Totals: 1 + 4 + 2 + 5 + 2 + 1 + 1 = 16 taken; 15 deducted (the imported day is not); 2 not yet taken.
    expect(data.summary.totals.day).toEqual({ taken: 16, deducted: 15, future: 2 });
    // By leave type (ordered by code: ANNUAL, FWD): Annual 4 + 2 + 1 + 1 = 8 (7 deducted); working-day 1 + 2 + 5 = 8.
    expect(data.summary.byType.map((r) => [r.leaveTypeId, r.taken, r.deducted])).toEqual([[annual, 8, 7], [working, 8, 8]]);
  });

  it('keeps an Hours type\'s quantity apart from days in every total', async () => {
    const [h] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'FHR', name: 'Fictional Hourly Leave', paid: true, leaveUnit: 'hour' })
      .returning({ id: schema.leaveType.id });
    await ledger({ leaveTypeId: h.id, entryType: 'accrual', days: '5', effectiveOn: '2026-01-01' });
    const id = await request('hourly', { leaveTypeId: h.id, startDate: '2026-03-16', endDate: '2026-03-16', days: '0.5', durationType: 'hourly', hours: '4', status: 'approved', appliedAt: '2026-03-10T02:00:00Z' });
    await ledger({ leaveTypeId: h.id, entryType: 'debit', days: '-0.5', effectiveOn: '2026-03-16', sourceRequestId: id });
    const data = await tab('taken');
    if (data.kind !== 'taken') throw new Error(data.kind);
    expect(data.summary.units).toEqual(['day', 'hour']);
    // The day totals are exactly those of the first test; the Hours type's quantity is only in its own total.
    expect(data.summary.totals.day).toEqual({ taken: 16, deducted: 15, future: 2 });
    expect(data.summary.totals.hour).toEqual({ taken: 0.5, deducted: 0.5, future: 0 });
    expect(data.summary.byType.find((r) => r.leaveTypeId === h.id)).toMatchObject({ unit: 'hour', taken: 0.5, deducted: 0.5 });
  });

  it('splits 30 Dec – 2 Jan across the years: 2.00 in 2025 and 1.00 in 2026', async () => {
    const y2025 = await tab('taken', { period: 'lastYear' });
    const y2026 = await tab('taken', { type: working, period: 'custom', from: '2026-01-01', to: '2026-01-31' });
    if (y2025.kind !== 'taken' || y2026.kind !== 'taken') throw new Error('not taken');
    expect(y2025.summary.records.map((r) => [r.source.requestId, r.taken, r.takenDays.map((d) => d.date)]))
      .toEqual([[ids.boundary, 2, ['2025-12-30', '2025-12-31']]]);
    expect(y2026.summary.totals.day.taken).toBe(1);
    expect(y2025.summary.totals.day.taken + y2026.summary.totals.day.taken).toBe(3);
  });

  it('filters by leave type and reference, and every total follows', async () => {
    const byType = await tab('taken', { type: annual });
    const byRef = await tab('taken', { q: `#${ids.calendar.slice(0, 8)}` });
    if (byType.kind !== 'taken' || byRef.kind !== 'taken') throw new Error('not taken');
    expect(byType.summary.totals.day).toEqual({ taken: 8, deducted: 7, future: 2 });
    expect(byRef.summary.records.map((r) => r.source.requestId)).toEqual([ids.calendar]);
    expect(byRef.summary.totals.day).toEqual({ taken: 4, deducted: 4, future: 0 });
  });

  it('shows the empty state for a period with no leave, and refuses an invalid range without reading', async () => {
    const empty = await tab('taken', { period: 'custom', from: '2026-08-01', to: '2026-08-31' });
    if (empty.kind !== 'taken') throw new Error(empty.kind);
    expect(empty.summary.records).toEqual([]);
    expect(await tab('taken', { period: 'custom', from: '2026-08-31', to: '2026-08-01' })).toMatchObject({ kind: 'refused', result: { reason: 'order' } });
    expect(await tab('taken', { period: 'custom', from: '2026-08-01' })).toMatchObject({ kind: 'refused', result: { reason: 'missing' } });
  });

  it('explains the difference from Leave Entitlement for a whole calendar year', async () => {
    const data = await tab('taken');
    if (data.kind !== 'taken') throw new Error(data.kind);
    expect(data.reconciliation?.year).toBe(2026);
    // Annual Leave: this tab 8 (calendar 4 + kept 2 + imported 1 + December's 1). Leave Entitlement as of today counts
    // the debits of applications started by today: 4 + 2 + 1 = 7 (the imported day was never deducted; the future
    // application starts tomorrow, so neither screen counts it as taken yet).
    const annualLine = data.reconciliation!.rows.find((r) => r.leaveTypeId === annual);
    expect(annualLine).toEqual({ leaveTypeId: annual, leaveType: 'Annual Leave', entitlement: 7, taken: 8, notYetTaken: 0, startedEarlier: 0, continuesLater: 0, notDeducted: 1, other: 0 });
  });

  it('reads a fixed number of statements whatever the number of applications', async () => {
    const run = () => observeStatements(() => inSnapshot((tx, ctx, scope) => leaveManagementTakenTx(tx, ctx, scope, query(), { from: '2026-01-01', to: '2026-12-31' })));
    const before = await run();
    expect(before.result.sources.length).toBeGreaterThan(5);
    // Twenty more working-day applications, each spanning several dates.
    await owner.db.insert(schema.leaveRequest).values(Array.from({ length: 20 }, (_, i) => {
      const day = String(1 + i).padStart(2, '0');
      return { tenantId: b.tenantId, employmentId: emp, leaveTypeId: working, startDate: `2026-07-${day}`, endDate: `2026-07-${String(2 + i).padStart(2, '0')}`, days: '1', status: 'approved' as const };
    }));
    const after = await run();
    expect(after.result.sources.length).toBe(before.result.sources.length + 20);
    expect(after.statements.length).toBe(before.statements.length);
    expect(after.transactions).toBe(before.transactions);
  });
});

describe('a8ccc5ab Leave History', () => {
  it('keeps Application date and Leave date apart: applied in December for January', async () => {
    const applied2026 = await tab('history', { basis: 'applied' });
    const leave2026 = await tab('history', { basis: 'leave' });
    const applied2025 = await tab('history', { basis: 'applied', period: 'lastYear' });
    if (applied2026.kind !== 'history' || leave2026.kind !== 'history' || applied2025.kind !== 'history') throw new Error('not history');
    const lineIds = (d: typeof applied2026) => d.page.lines.map((l) => l.requestId);
    expect(lineIds(applied2026)).not.toContain(ids.december);
    expect(lineIds(leave2026)).toContain(ids.december);
    expect(lineIds(applied2025)).toContain(ids.december);
    // The boundary application: applied in 2025; its leave dates reach into 2026.
    expect(lineIds(applied2025)).toContain(ids.boundary);
    expect(lineIds(leave2026)).toContain(ids.boundary);
    expect(lineIds(applied2026)).not.toContain(ids.boundary);
  });

  it('shows as Applied on the same date the Application-date filter reads, even when submitted_on differs', async () => {
    // Entered 31 Dec 2025 23:30 UTC = 1 Jan 2026 07:30 in Malaysia; the employee's submitted_on says 28 Dec 2025.
    const id = await request('submittedEarlier', { leaveTypeId: annual, startDate: '2026-01-12', endDate: '2026-01-12', days: '1', status: 'pending', appliedAt: '2025-12-31T23:30:00Z', submittedOn: '2025-12-28' });
    const y2026 = await tab('history', { basis: 'applied' });
    const y2025 = await tab('history', { basis: 'applied', period: 'lastYear' });
    if (y2026.kind !== 'history' || y2025.kind !== 'history') throw new Error('not history');
    const line = y2026.page.lines.find((l) => l.requestId === id);
    expect(line?.appliedOn).toBe('2026-01-01');
    expect(y2025.page.lines.some((l) => l.requestId === id)).toBe(false);
    // Every line shown under a basis-applied period has its Applied on date inside that period.
    for (const l of y2026.page.lines) expect(l.appliedOn >= '2026-01-01' && l.appliedOn <= '2026-12-31', l.requestId).toBe(true);
    for (const l of y2025.page.lines) expect(l.appliedOn >= '2025-01-01' && l.appliedOn <= '2025-12-31', l.requestId).toBe(true);
    // Leave Taken's details use the same Application date.
    await owner.db.update(schema.leaveRequest).set({ status: 'approved' }).where(eq(schema.leaveRequest.id, id));
    const taken = await tab('taken');
    if (taken.kind !== 'taken') throw new Error(taken.kind);
    expect(taken.summary.records.find((r) => r.source.requestId === id)?.source.appliedOn).toBe('2026-01-01');
  });

  it('says what happened: Withdrawn, Cancelled, Partially cancelled (one line), Pending, Rejected', async () => {
    const data = await tab('history', { basis: 'leave' });
    if (data.kind !== 'history') throw new Error(data.kind);
    const byId = new Map(data.page.lines.map((l) => [l.requestId, l]));
    expect(byId.get(ids.withdrawn)?.status).toBe('withdrawn');
    expect(byId.get(ids.cancelled)?.status).toBe('cancelled');
    expect(byId.get(ids.pending)?.status).toBe('pending');
    expect(byId.get(ids.rejected)?.status).toBe('rejected');
    const split = byId.get(ids.splitKept);
    expect(split).toMatchObject({ status: 'partiallyCancelled', grouped: true, days: 3, startDate: '2026-05-04', endDate: '2026-05-06' });
    expect(split!.members.map((m) => [m.requestId, m.status])).toEqual([[ids.splitKept, 'approved'], [ids.splitGone, 'cancelled']]);
    // One line for the split application, never a second one for its cancelled segment.
    expect(data.page.lines.filter((l) => l.members.some((m) => m.requestId === ids.splitGone))).toHaveLength(1);
    // Another employee's application is never here.
    expect(data.page.lines.every((l) => Object.values(ids).includes(l.requestId))).toBe(true);
  });

  it('finds an application by its reference and opens its details', async () => {
    const data = await tab('history', { basis: 'leave', q: `#${ids.cancelled.slice(0, 8)}`, open: ids.cancelled });
    if (data.kind !== 'history') throw new Error(data.kind);
    expect(data.page.lines.map((l) => l.requestId)).toEqual([ids.cancelled]);
    expect(data.open?.details?.ledger.map((l) => l.days).sort()).toEqual([-1, 1]);
    // A details id of another employee reads nothing.
    const [theirs] = await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, other));
    const foreign = await tab('history', { open: theirs.id });
    if (foreign.kind !== 'history') throw new Error(foreign.kind);
    expect(foreign.open).toEqual({ requestId: theirs.id, details: null });
  });

  it('reads the same rows as Employee Leave Record for the same filters', async () => {
    for (const basis of ['applied', 'leave'] as const) {
      const out = await inSnapshot(async (tx, ctx, scope) => {
        const records = parseInquiryQuery({ emp, from: '2026-01-01', to: '2026-12-31', dateMode: basis, sort: 'applied', dir: 'desc', size: '50' }, 'records');
        const keyset = parseKeysetPageQuery({ size: '50' });
        const history = await leaveManagementHistoryTx(tx, ctx, scope, query(), { records, page: keyset });
        const screen = await leaveInquiryRecordsKeysetPageTx(tx, ctx, scope, records, keyset);
        return { history, screen };
      });
      expect(out.history.rowIds).toEqual(out.screen.rows.map((r) => r.id));
      expect(out.screen.rows.length).toBeGreaterThan(0);
      const shown = new Set(out.history.lines.flatMap((l) => l.members.map((m) => m.requestId)));
      for (const r of out.screen.rows) expect(shown.has(r.id), r.id).toBe(true);
    }
  });
});

describe('a8ccc5ab Adjustment History', () => {
  it('lists manual adjustments by effective date, apart from their creation date, without automatic entries', async () => {
    const data = await tab('adjustments');
    if (data.kind !== 'adjustments') throw new Error(data.kind);
    expect(data.rows.map((r) => [r.effectiveOn, r.days, r.reason, r.source])).toEqual([
      ['2026-03-02', -1, 'Reversal of: Fictional correction', 'adjustment'],
      ['2026-03-01', 1, 'Fictional correction', 'adjustment'],
      ['2026-02-01', 2, 'Fictional festive grant', 'adjustment'],
    ]);
    const grant = data.rows.find((r) => r.ledgerId === ids.grantRow)!;
    expect(grant).toMatchObject({ effectiveOn: '2026-02-01', createdOn: '2026-01-28', createdBy: 'Fictional Siti Admin', reversedAt: null });
    expect(grant.batch).toMatchObject({ targetMode: 'criteria', targetedCount: 3, writtenCount: 3 });
    const corrected = data.rows.find((r) => r.reason === 'Fictional correction')!;
    expect(corrected.reversedBy).toBe('Fictional Ravi Admin');
    // The period filters on the effective date: February holds the grant only, January nothing (its creation month).
    const feb = await tab('adjustments', { period: 'custom', from: '2026-02-01', to: '2026-02-28' });
    const jan = await tab('adjustments', { period: 'custom', from: '2026-01-01', to: '2026-01-31' });
    if (feb.kind !== 'adjustments' || jan.kind !== 'adjustments') throw new Error('not adjustments');
    expect(feb.rows.map((r) => r.ledgerId)).toEqual([ids.grantRow]);
    expect(jan.rows).toEqual([]);
  });

  it('leaves out in SQL exactly the entries the ledger owner\'s classifier calls automatic', async () => {
    const reasons = [null, 'Fictional festive grant', 'Reversal of: Fictional correction', CARRY_FORFEIT_REASON_CAP, 'sys:carry_forward_expiry',
      'sys:leave_type_expiry', 'sys:ineligible_grant_reversal', 'sys:policy_recalc:2026', 'sys:profile_recalc:2026', `${A2C_RECALC_REASON_PREFIX}:2026-04-01`,
      'sys:event_quota:2026-05-01', 'sys:policy_recalc', 'sys:something_else', 'Fictional sys:policy_recalc: typed by HR'];
    const out = await owner.db.execute<{ reason: string | null; automatic: boolean }>(sql`
      select v.reason, ${automaticAdjustmentSql(sql`v.reason`)} as automatic
      from unnest(${`{${reasons.map((r) => (r == null ? 'NULL' : `"${r}"`)).join(',')}}`}::text[]) as v(reason)`);
    expect(out.length).toBe(reasons.length);
    for (const r of out) expect(r.automatic, String(r.reason)).toBe(classifyLedgerAdjustment(r.reason) !== 'config');
    expect(out.filter((r) => r.automatic).length).toBe(8);
  });

  it('works out the balance before and after one opened adjustment', async () => {
    const data = await tab('adjustments', { open: ids.grantRow });
    if (data.kind !== 'adjustments') throw new Error(data.kind);
    // Annual Leave ledger up to 1 Feb: +14 accrual, −1 carry cap, −1 (5 Jan), −4 (30 Jan), +2 grant = 10 after, 8 before.
    expect(data.open).toEqual({ ledgerId: ids.grantRow, balance: { ledgerId: ids.grantRow, before: 8, after: 10, sameDay: 0 } });
  });
});

describe('a8ccc5ab authorization', () => {
  it('refuses another employee under the admitted scope, a company outside the selection and a non-admin', async () => {
    const period = { from: '2026-01-01', to: '2026-12-31' };
    // Control: the admitted employee reads.
    await expect(inSnapshot((tx, ctx, scope) => leaveManagementTakenTx(tx, ctx, scope, query(), period))).resolves.toMatchObject({ more: false });
    await expect(inSnapshot((tx, ctx, scope) => leaveManagementTakenTx(tx, ctx, scope, query(other), period))).rejects.toBeInstanceOf(InquiryQueryError);
    await expect(inSnapshot((tx, ctx, scope) => leaveManagementAdjustmentsTx(tx, ctx, scope, query(other), period))).rejects.toBeInstanceOf(InquiryQueryError);
    await expect(inSnapshot((tx, ctx, scope) => leaveManagementTakenTx(tx, ctx, scope, query(), period), [])).rejects.toBeInstanceOf(InquiryQueryError);
    const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Staff', primaryEmail: `${randomUUID()}@tabs.test` }).returning({ id: schema.person.id });
    const staff: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, p.id, 'employee'), roles: ['employee'] };
    await expect(inSnapshot((tx, ctx, scope) => leaveManagementTakenTx(tx, ctx, scope, query(), period), undefined, staff)).rejects.toBeInstanceOf(InquiryQueryError);
    // A history records query naming another employee is refused even under this employee's admission.
    const records = parseInquiryQuery({ emp: other, from: '2026-01-01', to: '2026-12-31' }, 'records');
    await expect(inSnapshot((tx, ctx, scope) => leaveManagementHistoryTx(tx, ctx, scope, query(), { records, page: parseKeysetPageQuery({}) }))).rejects.toBeInstanceOf(InquiryQueryError);
    // The pure rules never see other people's rows: summarising the admitted read finds only this employee's ids.
    const own = await inSnapshot((tx, ctx, scope) => leaveManagementTakenTx(tx, ctx, scope, query(), period));
    expect(summariseLeaveTaken(own.sources, { ...period, today: TODAY }).records.every((r) => Object.values(ids).includes(r.source.requestId))).toBe(true);
  });
});
