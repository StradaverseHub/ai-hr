/** The fictional group for the leave approver outside the reporting line (migration 10420). Two companies of one tenant:
 * Nurul works in the first, under a manager; Daniel works in the second and has no reporting relationship to anybody in
 * the first. Used by test/leave-outside-approver.test.ts, test/approvals-page-decide-controls.test.ts and
 * test/mobile-outside-approver.test.ts. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import type { SessionContext } from '../../db/client';
import { hireEmployee, setReportingLine } from '../../core/org';
import { assignApprovalTemplate } from '../../core/leave-approval-template';
import { requestLeave, requestLeaveCancellation } from '../../core/leave';
import { addDays, leaveBookingFrame } from './leave-booking-frame';
import { adminCtx, createAppUser, harnessSnapshot, owner, seedBase, type Base } from '../harness';
import { createStoredTemplate } from './older-approval-sources';

const { today: TODAY, applyOn: APPLY_ON, monday: MON } = leaveBookingFrame({ leadDays: 21, lastOffset: 25 });
export { APPLY_ON, MON, TODAY, addDays };
export type Role = 'employee' | 'manager' | 'hr_admin';
export type Person = { personId: string; employmentId: string; name: string; ctx: SessionContext };

export async function outsideApproverFixture() {
  const b = await seedBase();
  await owner.db.update(schema.company).set({ legalName: 'Contoh Retail Sdn Bhd' }).where(eq(schema.company.id, b.companyId));
  const [second] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Contoh Logistics Sdn Bhd' }).returning({ id: schema.company.id });
  const [secondDepartment] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: second!.id, name: 'Fleet' }).returning({ id: schema.department.id });
  const hire = async (name: string, role: Role = 'employee', at: 'first' | 'second' = 'first', base: Base = b): Promise<Person> => {
    const companyId = at === 'first' ? base.companyId : second!.id;
    const e = await hireEmployee(adminCtx(base), { person: { fullName: name, primaryEmail: `${randomUUID()}@outside.test` }, companyId,
      departmentId: at === 'first' ? base.deptA : secondDepartment!.id, employmentType: 'full_time', hiredOn: '2024-01-01' });
    const userId = await createAppUser(base.tenantId, e.personId, role);
    await owner.db.insert(schema.leaveLedger).values({ tenantId: base.tenantId, employmentId: e.employmentId, leaveTypeId: base.annualLeaveTypeId, entryType: 'accrual', days: '20.00', effectiveOn: APPLY_ON });
    return { personId: e.personId, employmentId: e.employmentId, name,
      ctx: { tenantId: base.tenantId, userId, personId: e.personId, roles: [role], entitlements: harnessSnapshot(base.tenantId) } };
  };
  const line = (subordinate: Person, manager: Person) => setReportingLine(adminCtx(b), { subordinateEmploymentId: subordinate.employmentId,
    managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
  /** `standIn` covers for `manager` while they are away: every approval, or the ones of one module. */
  const coverFor = async (manager: Person, standIn: Person, module?: 'leave' | 'claims') => {
    const [cover] = await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, subordinateEmploymentId: manager.employmentId, managerEmploymentId: standIn.employmentId,
      lineType: 'delegate', validFrom: '2024-01-01', reason: 'Fictional cover' }).returning({ id: schema.reportingLine.id });
    if (module) await owner.db.insert(schema.reportingLineScope).values({ tenantId: b.tenantId, reportingLineId: cover!.id, module });
  };
  /** Every Annual Leave request of the first company from now on goes through these levels. */
  const levels = async (chain: unknown[]) => {
    const { id } = await createStoredTemplate(adminCtx(b), { name: `Fictional ${randomUUID().slice(0, 6)}`, description: null, levels: chain });
    await assignApprovalTemplate(adminCtx(b), { templateId: id, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId] });
  };
  /** Annual Leave decided date by date (it needs a working-days type and a single level), or whole again. */
  const dateByDate = (on: boolean) => owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: on }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  const named = (person: Person) => ({ kind: 'specific_employee', employmentId: person.employmentId });
  /** Monday to Wednesday of week n, with the employee's own words. */
  const apply = async (who: Person, n = 0, extra: Partial<Parameters<typeof requestLeave>[1]> = {}) => (await requestLeave(who.ctx, { employmentId: who.employmentId,
    leaveTypeId: b.annualLeaveTypeId, startDate: addDays(MON, 7 * n), endDate: addDays(MON, 7 * n + 2), reason: 'My cousin\'s wedding', today: APPLY_ON, ...extra })).leaveRequestId;
  const cancel = async (who: Person, leaveRequestId: string, cancelDates: string[]) =>
    (await requestLeaveCancellation(who.ctx, { leaveRequestId, cancelDates, reason: 'The wedding moved', today: APPLY_ON })).cancellationRequestId as string;
  const status = async (leaveRequestId: string) => (await owner.db.select({ s: schema.leaveRequest.status }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId)))[0]?.s;
  const nurul = await hire('Nurul Aina'), manager = await hire('Marcus Manager', 'manager'), daniel = await hire('Daniel Lim', 'employee', 'second');
  await line(nurul, manager);
  return { b, secondCompanyId: second!.id, secondDepartmentId: secondDepartment!.id, hire, line, coverFor, levels, dateByDate, named, apply, cancel, status, nurul, manager, daniel, hr: adminCtx(b) };
}
export type OutsideApproverFixture = Awaited<ReturnType<typeof outsideApproverFixture>>;
