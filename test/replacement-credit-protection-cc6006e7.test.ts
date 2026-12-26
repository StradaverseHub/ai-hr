/**
 * cc6006e7 · PROTECTION FIX — the overtime-law check gives the same answer whoever grants the credit.
 *
 * Before this fix the check read the employee's salary under the caller's own row security. A line manager may not
 * read a salary, and a salary that could not be read was taken to mean "not protected". So a manager's roster
 * election, a manager's approval and an automatic credit on a manager's approval all skipped the company setting,
 * the employee's agreement and the "unused time is paid, never lost" rule.
 *
 * The manager here holds the plain `employee` role and one administrative reporting line, which is the ordinary
 * line manager. Nothing in this file acts as HR except the fixture set-up and the cases that say so.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { closeAll, createAppUser, entitledCtx, latestEventPayload, migrateTestDb, owner, resetDb, setModule, type Base } from './harness';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { accrueToil, setToilPolicy, ToilNotEligibleError, type ToilPolicyInput } from '../core/toil';
import { PROTECTED_CREDIT_REFUSED } from '../core/first-schedule-protection';
import { requestedBeforeTheOneRule } from './helpers/first-schedule-before-one-rule';
import { decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';

const REST_DAY = '2026-07-04';
const TODAY = '2026-07-20';
const DECIDED_AT = new Date('2026-07-25T03:00:00.000Z');
const PROTECTED_PAY = 3127;
const ABOVE_CEILING_PAY = 8353;
const MANAGER_TEXT = 'Credit not available. Contact HR.';

let b: Base;
let hr: SessionContext;
let manager: SessionContext;
let managerEmploymentId: string;

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse',
  allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false,
  employeeRequestEnabled: true, ...over,
});

async function hire(name: string, basic: number | null) {
  const employee = await hireEmployee(hr, {
    person: { fullName: name, primaryEmail: `credit-protection-${randomUUID()}@test.local` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  if (basic != null)
    await setCompensation(hr, { employmentId: employee.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return employee;
}

/** An employee who reports to the manager, with a rostered rest day to earn the credit from. */
async function report(basic: number | null) {
  const employee = await hire('Reports to the manager', basic);
  await setReportingLine(hr, { subordinateEmploymentId: employee.employmentId, managerEmploymentId, lineType: 'administrative', validFrom: '2024-01-01' });
  await setRestDay(hr, { employmentId: employee.employmentId, shiftDate: REST_DAY });
  return employee.employmentId;
}

async function workRestDay(employmentId: string) {
  await checkIn(hr, { employmentId, date: REST_DAY, time: '08:00:00' });
  await checkOut(hr, { employmentId, date: REST_DAY, time: '17:00:00' });
}

/** No CURRENT salary: the row is closed, not deleted, which is what a salary that has ended looks like. */
const endSalary = (employmentId: string) => owner.db.update(schema.compensation).set({ validTo: '2026-06-30' })
  .where(and(eq(schema.compensation.employmentId, employmentId), isNull(schema.compensation.validTo)));

const credits = (employmentId: string) => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId));

/** The refusal itself, so a case can read its class and its text. A grant that succeeds fails the case. */
async function refusal(work: Promise<unknown>): Promise<Error> {
  try { await work; } catch (error) { return error as Error; }
  throw new Error('The credit was granted. It should have been refused.');
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  hr = await entitledCtx(b);
  const person = await hire('Line manager', 9000);
  managerEmploymentId = person.employmentId;
  manager = { ...hr, personId: person.personId, userId: await createAppUser(b.tenantId, person.personId, 'employee'),
    roles: ['employee'], grants: [{ role: 'employee', companyId: b.companyId }] };
});

describe('The manager fixture', () => {
  it('sees the employee and cannot read the salary, which is what made the check wrong', async () => {
    const employmentId = await report(PROTECTED_PAY);
    const seen = await withTenant(manager, tx => tx.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.id, employmentId)));
    const pay = await withTenant(manager, tx => tx.select({ id: schema.compensation.id }).from(schema.compensation).where(eq(schema.compensation.employmentId, employmentId)));
    expect(seen).toHaveLength(1);
    expect(pay).toEqual([]);
  });
});

describe('A line manager grants a credit from the roster', () => {
  const grant = (employmentId: string) => accrueToil(manager, { employmentId, workedDate: REST_DAY });

  // 29246f3d point 4 · one rule in every company, whatever it had stored, and an agreement sent with the click changes nothing.
  it.each([false, true])('is refused for a protected employee, with the old company setting at %s', async (allowed) => {
    const employmentId = await report(PROTECTED_PAY);
    await workRestDay(employmentId);
    await setToilPolicy(hr, policy({ allowFirstScheduleEligible: allowed }));
    const posted = { employmentId, workedDate: REST_DAY, firstScheduleConsent: true };
    for (const work of [() => grant(employmentId), () => accrueToil(manager, posted)]) {
      const error = await refusal(work());
      expect(error).toBeInstanceOf(ToilNotEligibleError);
      expect(error.message).toBe(PROTECTED_CREDIT_REFUSED);
    }
    expect(await credits(employmentId)).toEqual([]);
  });

  it('is granted as before for an employee above the ceiling', async () => {
    const employmentId = await report(ABOVE_CEILING_PAY);
    await workRestDay(employmentId);
    await setToilPolicy(hr, policy());
    const granted = await grant(employmentId);
    expect(granted.forcedConvertOnExpiry).toBe(false);
    expect(await credits(employmentId)).toMatchObject([{ expiryAction: 'lapse', firstScheduleConsent: null, daysCredited: '1.00' }]);
  });

  it('is refused when no current salary is on record, and tells the manager only to contact HR', async () => {
    const employmentId = await report(null);
    await workRestDay(employmentId);
    await setToilPolicy(hr, policy());
    const error = await refusal(grant(employmentId));
    expect(error).toBeInstanceOf(ToilNotEligibleError);
    expect(error.message).toBe(MANAGER_TEXT);
    expect(await credits(employmentId)).toEqual([]);
  });
});

describe('A line manager approves a credit request', () => {
  /** Sent while HR could still accept it, so that what the manager's own approval does is what is measured. */
  const submit = async (employmentId: string) => {
    await workRestDay(employmentId);
    return submitReplacementLeaveRequest(hr, { employmentId, unit: 'day', lines: [{ workedDate: REST_DAY, days: 1 }], today: TODAY });
  };
  const approve = (requestId: string) => decideReplacementLeaveRequest(manager, { requestId, decision: 'approved', decidedAt: DECIDED_AT });

  // 29246f3d point 4 · an agreement could only be stored while the company allowed it, so it is what still lets the credit through.
  it('is refused for a protected employee whose request holds no agreement', async () => {
    const employmentId = await report(ABOVE_CEILING_PAY);
    await setToilPolicy(hr, policy({ allowFirstScheduleEligible: true }));
    const { requestId } = await submit(employmentId);
    await owner.db.update(schema.compensation).set({ basicSalary: String(PROTECTED_PAY) }).where(eq(schema.compensation.employmentId, employmentId));
    const error = await refusal(approve(requestId));
    expect(error).toBeInstanceOf(ToilNotEligibleError);
    expect(error.message).toBe(PROTECTED_CREDIT_REFUSED);
    expect(await credits(employmentId)).toEqual([]);
  });

  it.each([false, true])('is granted on a request sent with their agreement, with the old company setting at %s, and always converts to pay', async (allowed) => {
    const employmentId = await report(PROTECTED_PAY);
    await setToilPolicy(hr, policy({ allowFirstScheduleEligible: allowed }));
    const { requestId } = await requestedBeforeTheOneRule(employmentId, () => submit(employmentId));
    await approve(requestId);
    const [credit] = await credits(employmentId);
    expect(credit).toMatchObject({ expiryAction: 'convert_to_pay', firstScheduleConsent: true, source: 'employee_request' });
    expect(await latestEventPayload(b.tenantId, credit.id, 'toil.accrued')).toMatchObject({ eligible: true, forcedConvertOnExpiry: true, firstScheduleConsent: true });
  });

  it('is granted as before for an employee above the ceiling', async () => {
    const employmentId = await report(ABOVE_CEILING_PAY);
    await setToilPolicy(hr, policy());
    const { requestId } = await submit(employmentId);
    expect((await approve(requestId)).granted).toBe(1);
    expect(await credits(employmentId)).toMatchObject([{ expiryAction: 'lapse', firstScheduleConsent: null }]);
  });

  it('is refused when the salary has ended since the request, and the request stays pending', async () => {
    const employmentId = await report(ABOVE_CEILING_PAY);
    await setToilPolicy(hr, policy());
    const { requestId } = await submit(employmentId);
    await endSalary(employmentId);
    expect((await refusal(approve(requestId))).message).toBe(MANAGER_TEXT);
    expect(await credits(employmentId)).toEqual([]);
    const [request] = await owner.db.select({ status: schema.replacementLeaveRequest.status }).from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, requestId));
    expect(request.status).toBe('pending');
  });
});

describe('An automatic credit when a line manager approves attendance', () => {
  async function approveCorrection(employmentId: string) {
    const correction = await requestAttendanceCorrection(hr, { employmentId, date: REST_DAY, checkIn: '08:00:00', checkOut: '17:00:00', reason: 'Worked the rest day' });
    return decideAttendanceCorrection(manager, { expectedStageIndex: 0, correctionId: correction.correctionId, decision: 'approved' });
  }
  const overtime = async (employmentId: string) => (await owner.db.select({ minutes: schema.attendance.otMinutes }).from(schema.attendance)
    .where(and(eq(schema.attendance.employmentId, employmentId), eq(schema.attendance.attendanceDate, REST_DAY))))[0]?.minutes;

  it.each([['a protected employee', PROTECTED_PAY], ['an employee with no salary on record', null]] as const)(
    'approves the attendance, grants nothing and keeps the overtime for %s', async (_label, pay) => {
      const employmentId = await report(pay);
      await setToilPolicy(hr, policy({ autoAccrueOnApproval: true }));
      expect(await approveCorrection(employmentId)).toMatchObject({ status: 'approved' });
      expect(await credits(employmentId)).toEqual([]);
      expect(await overtime(employmentId)).toBe(480);
    });

  it('grants the credit as before for an employee above the ceiling', async () => {
    const employmentId = await report(ABOVE_CEILING_PAY);
    await setToilPolicy(hr, policy({ autoAccrueOnApproval: true }));
    expect(await approveCorrection(employmentId)).toMatchObject({ status: 'approved' });
    expect(await credits(employmentId)).toMatchObject([{ source: 'auto_approval', expiryAction: 'lapse' }]);
  });
});
