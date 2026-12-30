/**
 * Leave approval and payroll after "Send to payroll module" was removed (board d5444f97, revision 2).
 *
 * The switch (leave_type.send_to_payroll) used to add an advisory `payrollImpact` note to leave-request.approved, which no code
 * read. The switch is gone from the screen and the service, and the note from the event. The column stays, unread and unset, for a
 * later clean-up. This suite proves that nothing else followed the switch:
 *   - approving leave writes the same request, the same ledger rows and the same event whichever way the switch was stored, and
 *     no note; payroll counts the same unpaid days and prints the same payslip;
 *   - a chain still ends in exactly one leave-request.approved, and a rejection leaves none;
 *   - no list gives the stored switch out, and the Malaysian leave pack no longer sets it.
 * Fictional data only.
 */
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { type SessionContext } from '../db/client';
import { setCompensation } from '../core/comp';
import { hireEmployee, setReportingLine } from '../core/org';
import { decideLeave, requestLeave } from '../core/leave';
import { createBatch, generatePayslips } from '../core/payroll';
import { listLeaveTypes } from '../core/read';
import { MY_LEAVE_TYPES } from '../localization/my/leave';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import {
  adminCtx,
  closeAll,
  createAppUser,
  eventTypesFor,
  latestEventPayload,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  type Base,
} from './harness';

let b: Base;

const hire = (name: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `pi_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });

/** Insert a leave type as an installation may hold it, with the switch as it was last saved, returning its id. */
async function leaveType(code: string, opts: { paid: boolean; sendToPayroll: boolean; unpaidPayItemId?: string }) {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({
      allowNegativeBalance: true, // 0ef0defd: test type opts out of the submit-time balance gate (test not about balance)
      tenantId: b.tenantId,
      code,
      name: code,
      paid: opts.paid,
      counting: 'calendar_days',
      sendToPayroll: opts.sendToPayroll,
      unpaidPayItemId: opts.unpaidPayItemId,
    })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

/** Give an employment a leave balance so a final approval can debit it. */
async function grant(employmentId: string, leaveTypeId: string, days = 20) {
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId,
    leaveTypeId,
    entryType: 'accrual',
    days: days.toFixed(2),
    effectiveOn: '2026-01-01',
  });
}

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});
afterAll(async () => {
  await closeAll();
});

describe('d5444f97 · what the switch was stored as changes nothing', () => {
  it.each([{ paid: false }, { paid: true }])('paid=$paid: the same request, ledger rows, event and payslip, and no payroll note', async ({ paid }) => {
    const hr = adminCtx(b);
    // With a pay item the payslip says how many unpaid days it counted (it has no such line without one).
    const [{ id: unpaidPayItemId }] = await owner.db.insert(schema.payComponent)
      .values({ tenantId: b.tenantId, code: 'FIC_UPL', name: 'Fictional unpaid leave', kind: 'deduction' }).returning({ id: schema.payComponent.id });
    /** One employee who takes three days of a leave type whose switch was stored as `sendToPayroll`. */
    const takeLeave = async (sendToPayroll: boolean, icNumber: string) => {
      const leaveTypeId = await leaveType(sendToPayroll ? 'FIC_ON' : 'FIC_OFF', { paid, sendToPayroll, ...(paid ? {} : { unpaidPayItemId }) });
      const emp = await hire('Fictional Subject');
      await setCompensation(hr, { employmentId: emp.employmentId, basicSalary: 2600, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
      await setStatutoryProfileMY(hr, { personId: emp.personId, icNumber });
      await grant(emp.employmentId, leaveTypeId);
      const { leaveRequestId } = await requestLeave(hr, {
        employmentId: emp.employmentId, leaveTypeId, startDate: '2026-07-01', endDate: '2026-07-03', today: '2026-06-01',
      });
      await decideLeave(hr, { leaveRequestId, decision: 'approved' });
      return { employmentId: emp.employmentId, leaveTypeId, leaveRequestId };
    };
    const [on, off] = [await takeLeave(true, '900101015201'), await takeLeave(false, '900101015203')];
    const employmentIds = [on.employmentId, off.employmentId];
    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07', scope: { employmentIds } });
    await generatePayslips(hr, { batchId });
    const slips = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
    expect(slips).toHaveLength(2);

    const resultOf = async ({ employmentId, leaveTypeId, leaveRequestId }: typeof on) => {
      const [request] = await owner.db
        .select({ status: schema.leaveRequest.status, days: schema.leaveRequest.days, startDate: schema.leaveRequest.startDate, endDate: schema.leaveRequest.endDate })
        .from(schema.leaveRequest)
        .where(eq(schema.leaveRequest.id, leaveRequestId));
      const ledger = await owner.db
        .select({ entryType: schema.leaveLedger.entryType, days: schema.leaveLedger.days, effectiveOn: schema.leaveLedger.effectiveOn })
        .from(schema.leaveLedger)
        .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId)))
        .orderBy(asc(schema.leaveLedger.effectiveOn), asc(schema.leaveLedger.days));
      const payload = await latestEventPayload(b.tenantId, leaveRequestId, 'leave-request.approved');
      expect(payload).toMatchObject({ decision: 'approved' });
      expect(payload).not.toHaveProperty('payrollImpact');
      const slip = slips.find((row) => row.employmentId === employmentId)!;
      const { unpaidLeave } = slip.statutory as unknown as { unpaidLeave?: { days?: number } };
      return { request, ledger, eventKeys: Object.keys(payload!).sort(), unpaidDays: unpaidLeave?.days ?? 0, otherDeductions: slip.otherDeductions, grossPay: slip.grossPay, netPay: slip.netPay };
    };
    const stored = await resultOf(on);
    expect(stored.request).toEqual({ status: 'approved', days: '3.00', startDate: '2026-07-01', endDate: '2026-07-03' });
    expect(stored.ledger.reduce((sum, row) => sum + Number(row.days), 0), '20 days less 3').toBe(17);
    expect(stored.unpaidDays, 'payroll reads the approved leave itself').toBe(paid ? 0 : 3);
    expect(Number(stored.netPay)).toBeGreaterThan(0);
    expect(await resultOf(off), 'the switch was off').toEqual(stored);
  });

  it('no list of leave types gives the stored switch out', async () => {
    await leaveType('FIC_ON', { paid: false, sendToPayroll: true });
    const listed = (await listLeaveTypes(adminCtx(b))).find((t) => t.code === 'FIC_ON');
    expect(listed).toMatchObject({ code: 'FIC_ON', paid: false });
    expect(listed).not.toHaveProperty('sendToPayroll');
  });

  it('the Malaysian leave pack no longer sets it', () => {
    expect(MY_LEAVE_TYPES.some((t) => !t.paid), 'it still holds unpaid leave types').toBe(true);
    for (const type of MY_LEAVE_TYPES) expect(type, type.code).not.toHaveProperty('sendToPayroll');
  });
});

describe('d5444f97 · the approval event', () => {
  it('is written once, when the last level of a chain approves, and carries no note at any level', async () => {
    // r79 0322 — the chain, not a company flag, decides. No rule is configured for this company, so the
    // built-in direct_manager → hr_admin fallback resolves: two levels ⇒ a real multi-step chain.
    const ltId = await leaveType('UNPAID', { paid: false, sendToPayroll: true });
    const subject = await hire('Chain Subject');
    const manager = await hire('Chain Manager');
    const uM = await createAppUser(b.tenantId, manager.personId, 'manager');
    await setReportingLine(adminCtx(b), {
      subordinateEmploymentId: subject.employmentId,
      managerEmploymentId: manager.employmentId,
      lineType: 'administrative',
      validFrom: '2024-01-01',
    });
    const mgrCtx: SessionContext = { tenantId: b.tenantId, userId: uM, personId: manager.personId, roles: ['manager'] };
    await grant(subject.employmentId, ltId);

    const { leaveRequestId } = await requestLeave(adminCtx(b), {
      employmentId: subject.employmentId,
      leaveTypeId: ltId,
      startDate: '2026-08-03',
      endDate: '2026-08-05',
    });

    await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' });
    const stepPayload = await latestEventPayload(b.tenantId, leaveRequestId, 'leave-request.step.approved');
    expect(stepPayload).not.toBeNull();
    expect(stepPayload).not.toHaveProperty('payrollImpact');
    expect(await latestEventPayload(b.tenantId, leaveRequestId, 'leave-request.approved')).toBeNull();

    await decideLeave(adminCtx(b), { leaveRequestId, decision: 'approved' });
    const finalPayload = await latestEventPayload(b.tenantId, leaveRequestId, 'leave-request.approved');
    expect(finalPayload).toMatchObject({ decision: 'approved' });
    expect(finalPayload).not.toHaveProperty('payrollImpact');
    const approvedEvents = (await eventTypesFor(b.tenantId, leaveRequestId)).filter((t) => t === 'leave-request.approved');
    expect(approvedEvents).toHaveLength(1);
  });

  it('a rejection writes no approval, and no note', async () => {
    const ltId = await leaveType('UNPAID', { paid: false, sendToPayroll: true });
    const emp = await hire('Reject Subject');
    await grant(emp.employmentId, ltId);
    const { leaveRequestId } = await requestLeave(adminCtx(b), {
      employmentId: emp.employmentId,
      leaveTypeId: ltId,
      startDate: '2026-07-10',
      endDate: '2026-07-10',
    });
    // Partial Leave Approval (0131): a reject now requires a reason.
    await decideLeave(adminCtx(b), { leaveRequestId, decision: 'rejected', rejectReason: 'not approved' });
    expect(await latestEventPayload(b.tenantId, leaveRequestId, 'leave-request.approved')).toBeNull();
    const rejected = await latestEventPayload(b.tenantId, leaveRequestId, 'leave-request.rejected');
    expect(rejected).toMatchObject({ decision: 'rejected' });
    expect(rejected).not.toHaveProperty('payrollImpact');
  });
});
