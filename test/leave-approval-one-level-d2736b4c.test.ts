/**
 * d2736b4c (approved plan, part 1) — a ONE-level approval template is enforced exactly as written.
 *
 * Before: a one-level chain wrote no leave_approval_step row and was decided through the generic gate,
 * so the subject's Direct Superior could decide a level configured for a named employee or for HR.
 * Now only a plain one-level Direct Superior keeps that no-step shape; any other one level writes its
 * single step and the step's own approver decides it (HR admins can still clear any step, as before).
 */
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { decideLeave, decideLeaveDates, previewApprovalChain, requestLeave, requiresApprovalSteps } from '../core/leave';
import { assignApprovalTemplate, updateApprovalTemplate } from '../core/leave-approval-template';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';

let b: Base;
let subject: { personId: string; employmentId: string };
let manager: { personId: string; employmentId: string };
let other: { personId: string; employmentId: string };
let mgrCtx: SessionContext;
const ctx = () => adminCtx(b);

const hire = (name: string) =>
  hireEmployee(ctx(), {
    person: { fullName: name, primaryEmail: `d273_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });

const useTemplate = async (levels: unknown[]) => {
  const { id } = await createStoredTemplate(ctx(), { name: `T ${randomUUID().slice(0, 6)}`, description: null, levels });
  await assignApprovalTemplate(ctx(), { templateId: id, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId] });
  return id;
};

const request = (start: string, end = start) =>
  requestLeave(ctx(), { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: start, endDate: end });

const stepsFor = (leaveRequestId: string) =>
  owner.db
    .select({ kind: schema.leaveApprovalStep.approverKind, approver: schema.leaveApprovalStep.approverEmploymentId, status: schema.leaveApprovalStep.status })
    .from(schema.leaveApprovalStep)
    .where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId))
    .orderBy(schema.leaveApprovalStep.stepIndex);

const statusOf = async (id: string) =>
  (await owner.db.select({ s: schema.leaveRequest.status }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0].s;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  subject = await hire('Subject');
  manager = await hire('Manager');
  other = await hire('Other Approver');
  await createAppUser(b.tenantId, manager.personId, 'manager');
  const [u] = await owner.db.select({ id: schema.appUser.id }).from(schema.appUser).where(eq(schema.appUser.personId, manager.personId));
  mgrCtx = { tenantId: b.tenantId, userId: u.id, personId: manager.personId, roles: ['manager'] };
  await setReportingLine(ctx(), {
    subordinateEmploymentId: subject.employmentId,
    managerEmploymentId: manager.employmentId,
    lineType: 'administrative',
    validFrom: '2024-01-01',
  });
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId,
    entryType: 'accrual', days: '20.00', effectiveOn: '2026-01-01',
  });
});

describe('d2736b4c — requiresApprovalSteps', () => {
  const lvl = (kind: string, alternates: unknown[] = []) => ({ kind, employmentId: kind === 'specific_employee' ? 'e' : null, alternates }) as never;
  it('only a plain one-level Direct Superior chain skips step rows', () => {
    expect(requiresApprovalSteps([lvl('direct_manager')])).toBe(false);
    expect(requiresApprovalSteps([])).toBe(false);
    expect(requiresApprovalSteps([lvl('hr_admin')])).toBe(true);
    expect(requiresApprovalSteps([lvl('specific_employee')])).toBe(true);
    expect(requiresApprovalSteps([lvl('department_head')])).toBe(true);
    expect(requiresApprovalSteps([lvl('direct_manager', [{ kind: 'hr_admin', employmentId: null }])])).toBe(true);
    expect(requiresApprovalSteps([lvl('direct_manager'), lvl('hr_admin')])).toBe(true);
  });
});

describe('d2736b4c — a one-level template is enforced as written', () => {
  it('a level naming another employee: the Direct Superior is refused; the step is closed by the decision', async () => {
    await useTemplate([{ kind: 'specific_employee', employmentId: other.employmentId }]);
    const { leaveRequestId } = await request('2026-07-20');
    expect(await stepsFor(leaveRequestId)).toEqual([{ kind: 'specific_employee', approver: other.employmentId, status: 'pending' }]);
    // Before d2736b4c the superior approved this through the generic gate.
    await expect(decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' })).rejects.toThrow(/named approver/i);
    expect(await statusOf(leaveRequestId)).toBe('pending');
    // One decision settles it (HR clears any step, unchanged): approved, not "advanced".
    expect(await decideLeave(ctx(), { leaveRequestId, decision: 'approved' })).toEqual({ status: 'approved' });
    expect(await stepsFor(leaveRequestId)).toEqual([{ kind: 'specific_employee', approver: other.employmentId, status: 'approved' }]);
  });

  it('a level naming the superior themself: they decide it in one step', async () => {
    await useTemplate([{ kind: 'specific_employee', employmentId: manager.employmentId }]);
    const { leaveRequestId } = await request('2026-07-21');
    expect(await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' })).toEqual({ status: 'approved' });
    expect(await statusOf(leaveRequestId)).toBe('approved');
  });

  it('a one-level HR chain refuses the Direct Superior', async () => {
    await useTemplate(['hr_admin']);
    const { leaveRequestId } = await request('2026-07-22');
    expect((await stepsFor(leaveRequestId)).map((s) => s.kind)).toEqual(['hr_admin']);
    await expect(decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' })).rejects.toThrow();
    expect(await statusOf(leaveRequestId)).toBe('pending');
    await decideLeave(ctx(), { leaveRequestId, decision: 'rejected', rejectReason: 'Fictional reason' });
    expect(await stepsFor(leaveRequestId)).toEqual([{ kind: 'hr_admin', approver: null, status: 'rejected' }]);
  });

  it('the other arm: a plain one-level Direct Superior chain is unchanged — no step, the superior decides', async () => {
    await useTemplate(['direct_manager']);
    const { leaveRequestId } = await request('2026-07-23');
    expect(await stepsFor(leaveRequestId)).toEqual([]);
    const preview = await previewApprovalChain(ctx(), { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId });
    expect(preview!.multiStep).toBe(false);
    expect(await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' })).toEqual({ status: 'approved' });
  });

  it('a request already pending keeps its own shape when the template is changed under it', async () => {
    const id = await useTemplate(['direct_manager']);
    const { leaveRequestId } = await request('2026-07-24');
    await updateApprovalTemplate(ctx(), id, { name: `Renamed ${randomUUID().slice(0, 4)}`, description: null, levels: [{ kind: 'specific_employee', employmentId: other.employmentId }] });
    // The pending request was submitted with no step; the superior still decides it.
    expect(await stepsFor(leaveRequestId)).toEqual([]);
    expect(await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' })).toEqual({ status: 'approved' });
    // A NEW request follows the edited template.
    const next = await request('2026-07-27');
    expect((await stepsFor(next.leaveRequestId)).map((s) => s.kind)).toEqual(['specific_employee']);
  });

  it('per-date approval keeps working and asks the configured approver, closing the one step', async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    await useTemplate([{ kind: 'specific_employee', employmentId: other.employmentId }]);
    const { leaveRequestId } = await request('2026-07-20', '2026-07-21');
    const dates = await owner.db
      .select({ leaveDate: schema.leaveRequestDate.leaveDate })
      .from(schema.leaveRequestDate)
      .where(eq(schema.leaveRequestDate.leaveRequestId, leaveRequestId))
      .orderBy(schema.leaveRequestDate.leaveDate);
    expect(dates.length).toBe(2);
    expect(await stepsFor(leaveRequestId)).toHaveLength(1);
    await expect(
      decideLeaveDates(mgrCtx, { leaveRequestId, decisions: dates.map((d) => ({ leaveDate: d.leaveDate, decision: 'approved' as const })) }),
    ).rejects.toThrow(/named approver/i);
    const untouched = await owner.db.select({ s: schema.leaveRequestDate.status }).from(schema.leaveRequestDate)
      .where(and(eq(schema.leaveRequestDate.leaveRequestId, leaveRequestId), eq(schema.leaveRequestDate.status, 'pending')));
    expect(untouched).toHaveLength(2);
    await decideLeaveDates(ctx(), {
      leaveRequestId,
      expectedStepIndex: 0,
      decisions: [
        { leaveDate: dates[0].leaveDate, decision: 'approved' },
        { leaveDate: dates[1].leaveDate, decision: 'rejected', rejectReason: 'Fictional reason' },
      ],
    });
    expect(await statusOf(leaveRequestId)).toBe('approved');
    expect(await stepsFor(leaveRequestId)).toEqual([{ kind: 'specific_employee', approver: other.employmentId, status: 'approved' }]);
  });
});
