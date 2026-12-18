/**
 * f03e1456 — Leave Settings > Leave Reasons (core/leave-reason.ts, migration 10160) and the reason an application
 * records (core/leave.ts requestLeave / editLeaveRequest through resolveLeaveReasonForApplicationTx).
 *
 *  §1 HR keeps one flat list: a new reason is active at once; names are trimmed and unique ignoring case; blank and
 *     over-long names are refused; renaming and (de)activating write an event each; the list reads alphabetically.
 *  §2 Only an administrator writes the list: the service refuses an employee, and so does row security on a direct
 *     insert; the employee still reads the active reasons the form offers.
 *  §3 An application records the chosen reason's CURRENT name and its id; renaming or deactivating the reason later
 *     never changes what was recorded.
 *  §4 A deactivated, unknown, malformed or other tenant's reason is refused at submit and nothing is written.
 *  §5 Typed text: recorded as today while the tenant has no active reason; refused from a form that offers the list
 *     once it has one; still accepted, as typed, from a caller that does not offer the list (the mobile app).
 *  §6 Editing a pending application keeps the recorded reason when asked (typed, renamed or deactivated), records a
 *     newly chosen one, or clears it; a deactivated choice and typed text from the list form are refused.
 * Leave dates are 2026-08-10 onwards, one working day each, so no two applications overlap. All names are invented.
 */
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { editLeaveRequest, requestLeave } from '../core/leave';
import {
  createLeaveReason,
  listActiveLeaveReasons,
  listLeaveReasons,
  renameLeaveReason,
  setLeaveReasonActive,
  LeaveReasonAdminRequiredError,
  LeaveReasonNameRequiredError,
  LeaveReasonNameTakenError,
  LeaveReasonNameTooLongError,
  LeaveReasonNotFoundError,
  LeaveReasonNotListedError,
  LeaveReasonUnavailableError,
} from '../core/leave-reason';
import { adminCtx, closeAll, createAppUser, eventTypesFor, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let subject: { personId: string; employmentId: string };
let subjectCtx: SessionContext;

/** The SQLSTATE anywhere in an error's cause chain (drizzle wraps the driver's error). */
function sqlState(error: unknown): string | null {
  for (let depth = 0, value = error; depth < 8 && value && typeof value === 'object'; depth++) {
    const e = value as { code?: unknown; cause?: unknown };
    if (typeof e.code === 'string') return e.code;
    value = e.cause;
  }
  return null;
}

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  subject = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Applicant', primaryEmail: `lr_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  const userId = await createAppUser(b.tenantId, subject.personId, 'employee');
  subjectCtx = { tenantId: b.tenantId, userId, personId: subject.personId, roles: ['employee'] };
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId,
    entryType: 'accrual', days: '20.00', effectiveOn: '2026-01-01',
  });
});
afterAll(async () => {
  await closeAll();
});

/** One working day of annual leave on `date`, as the employee. */
function apply(date: string, reason: { reason?: string; leaveReasonId?: string; listedReasonOnly?: boolean } = {}) {
  return requestLeave(subjectCtx, {
    employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: date, endDate: date, ...reason,
  });
}
function edit(id: string, date: string, reason: { reason?: string; leaveReasonId?: string; keepReason?: boolean; listedReasonOnly?: boolean }) {
  return editLeaveRequest(subjectCtx, { leaveRequestId: id, leaveTypeId: b.annualLeaveTypeId, startDate: date, endDate: date, ...reason });
}
async function recorded(id: string) {
  const [row] = await owner.db
    .select({ reason: schema.leaveRequest.reason, leaveReasonId: schema.leaveRequest.leaveReasonId })
    .from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
  return row;
}
async function applicationsOfSubject() {
  const [{ n }] = Array.from(await owner.db.execute<{ n: number }>(
    sql`select count(*)::int as n from leave_request where employment_id = ${subject.employmentId}::uuid`));
  return n;
}

describe('§1 one flat list kept by HR', () => {
  it('creates active reasons, trims and folds spaces, refuses blank, long and duplicate names ignoring case', async () => {
    const admin = adminCtx(b);
    const family = await createLeaveReason(admin, { name: 'Family Matters' });
    const child = await createLeaveReason(admin, { name: '  Child   care ' });
    await expect(createLeaveReason(admin, { name: 'family matters' })).rejects.toBeInstanceOf(LeaveReasonNameTakenError);
    await expect(createLeaveReason(admin, { name: '   ' })).rejects.toBeInstanceOf(LeaveReasonNameRequiredError);
    await expect(createLeaveReason(admin, { name: 'x'.repeat(101) })).rejects.toBeInstanceOf(LeaveReasonNameTooLongError);
    // 100 characters is allowed, counted as characters (each of these is two bytes).
    const long = await createLeaveReason(admin, { name: 'é'.repeat(100) });
    const listed = await listLeaveReasons(admin);
    expect(listed.find((r) => r.id === long.id)).toEqual({ id: long.id, name: 'é'.repeat(100), active: true });
    expect(listed.filter((r) => r.id !== long.id).map((r) => [r.name, r.active]), 'alphabetical').toEqual([
      ['Child care', true], ['Family Matters', true],
    ]);
    expect(listed.find((r) => r.name === 'Child care')!.id).toBe(child.id);
    expect(await eventTypesFor(b.tenantId, family.id)).toEqual(['leave-reason.created']);
  });

  it('renames (a case change of its own name is allowed, another reason\'s name is not) and (de)activates', async () => {
    const admin = adminCtx(b);
    const family = await createLeaveReason(admin, { name: 'Family matters' });
    await createLeaveReason(admin, { name: 'Wedding' });
    await expect(renameLeaveReason(admin, { id: family.id, name: 'WEDDING' })).rejects.toBeInstanceOf(LeaveReasonNameTakenError);
    await renameLeaveReason(admin, { id: family.id, name: 'Family Matters' });
    await renameLeaveReason(admin, { id: family.id, name: 'Family Matters' }); // unchanged: no event
    await setLeaveReasonActive(admin, { id: family.id, active: false });
    await setLeaveReasonActive(admin, { id: family.id, active: false }); // unchanged: no event
    expect((await listActiveLeaveReasons(admin)).map((r) => r.name)).toEqual(['Wedding']);
    expect((await listLeaveReasons(admin)).map((r) => [r.name, r.active])).toEqual([['Family Matters', false], ['Wedding', true]]);
    await setLeaveReasonActive(admin, { id: family.id, active: true });
    expect((await listActiveLeaveReasons(admin)).map((r) => r.name)).toEqual(['Family Matters', 'Wedding']);
    expect(await eventTypesFor(b.tenantId, family.id)).toEqual([
      'leave-reason.created', 'leave-reason.renamed', 'leave-reason.deactivated', 'leave-reason.activated',
    ]);
    await expect(renameLeaveReason(admin, { id: randomUUID(), name: 'Anything' })).rejects.toBeInstanceOf(LeaveReasonNotFoundError);
    await expect(setLeaveReasonActive(admin, { id: 'not-an-id', active: false })).rejects.toBeInstanceOf(LeaveReasonNotFoundError);
  });
});

describe('§2 only an administrator writes the list', () => {
  it('refuses the employee in the service and in row security, and lets them read the active reasons', async () => {
    const reason = await createLeaveReason(adminCtx(b), { name: 'Family matters' });
    await expect(createLeaveReason(subjectCtx, { name: 'Mine' })).rejects.toBeInstanceOf(LeaveReasonAdminRequiredError);
    await expect(renameLeaveReason(subjectCtx, { id: reason.id, name: 'Mine' })).rejects.toBeInstanceOf(LeaveReasonAdminRequiredError);
    await expect(setLeaveReasonActive(subjectCtx, { id: reason.id, active: false })).rejects.toBeInstanceOf(LeaveReasonAdminRequiredError);
    const inserted = await withTenant(subjectCtx, (tx) => tx.insert(schema.leaveReason).values({ tenantId: b.tenantId, name: 'Forged' }))
      .then(() => null, (e: unknown) => e);
    expect(sqlState(inserted), 'row security refuses a non-administrator insert').toBe('42501');
    const updated = await withTenant(subjectCtx, (tx) => tx.update(schema.leaveReason).set({ active: false })
      .where(eq(schema.leaveReason.id, reason.id)).returning({ id: schema.leaveReason.id }));
    expect(updated, 'row security hides the row from a non-administrator update').toEqual([]);
    expect(await listActiveLeaveReasons(subjectCtx)).toEqual([{ id: reason.id, name: 'Family matters' }]);
  });
});

describe('§3 an application records the chosen reason', () => {
  it('stores the current name and id, and a later rename or deactivation changes nothing recorded', async () => {
    const admin = adminCtx(b);
    const family = await createLeaveReason(admin, { name: 'Family matters' });
    const { leaveRequestId } = await apply('2026-08-10', { leaveReasonId: family.id, listedReasonOnly: true });
    expect(await recorded(leaveRequestId)).toEqual({ reason: 'Family matters', leaveReasonId: family.id });
    await renameLeaveReason(admin, { id: family.id, name: 'Family affairs' });
    await setLeaveReasonActive(admin, { id: family.id, active: false });
    expect(await recorded(leaveRequestId), 'history keeps the wording it was submitted with').toEqual({ reason: 'Family matters', leaveReasonId: family.id });
    // A typed reason sent beside the chosen one is ignored: the listed reason wins.
    await setLeaveReasonActive(admin, { id: family.id, active: true });
    const second = await apply('2026-08-11', { leaveReasonId: family.id, reason: 'something typed', listedReasonOnly: true });
    expect(await recorded(second.leaveRequestId)).toEqual({ reason: 'Family affairs', leaveReasonId: family.id });
  });
});

describe('§4 a reason that is not an active reason of the tenant is refused at submit', () => {
  it('refuses deactivated, unknown, malformed and other-tenant reasons, writing nothing', async () => {
    const admin = adminCtx(b);
    const retired = await createLeaveReason(admin, { name: 'Retired reason' });
    await setLeaveReasonActive(admin, { id: retired.id, active: false });
    const other = await seedBase();
    const foreign = await createLeaveReason(adminCtx(other), { name: 'Other tenant reason' });
    for (const leaveReasonId of [retired.id, randomUUID(), 'not-an-id', foreign.id]) {
      await expect(apply('2026-08-12', { leaveReasonId, listedReasonOnly: true }), leaveReasonId).rejects.toBeInstanceOf(LeaveReasonUnavailableError);
    }
    expect(await applicationsOfSubject(), 'nothing was written').toBe(0);
    // Non-vacuous: the same submission succeeds with an active reason.
    const ok = await createLeaveReason(admin, { name: 'Active reason' });
    await apply('2026-08-12', { leaveReasonId: ok.id, listedReasonOnly: true });
    expect(await applicationsOfSubject()).toBe(1);
  });
});

describe('§5 typed reasons', () => {
  it('keeps today\'s typed box until the first reason, then refuses typed text from the list form only', async () => {
    const first = await apply('2026-08-10', { reason: 'Typed before the list', listedReasonOnly: true });
    expect(await recorded(first.leaveRequestId)).toEqual({ reason: 'Typed before the list', leaveReasonId: null });
    await createLeaveReason(adminCtx(b), { name: 'Family matters' });
    await expect(apply('2026-08-11', { reason: 'Typed after the list', listedReasonOnly: true }))
      .rejects.toBeInstanceOf(LeaveReasonNotListedError);
    expect(await applicationsOfSubject()).toBe(1);
    // No reason at all is still fine (the reason stays optional).
    const none = await apply('2026-08-11', { listedReasonOnly: true });
    expect(await recorded(none.leaveRequestId)).toEqual({ reason: null, leaveReasonId: null });
    // A caller that does not offer the list (the mobile app) still records typed text, as typed.
    const mobile = await apply('2026-08-12', { reason: 'Typed on the phone' });
    expect(await recorded(mobile.leaveRequestId)).toEqual({ reason: 'Typed on the phone', leaveReasonId: null });
  });
});

describe('§6 editing a pending application', () => {
  it('keeps, replaces or clears the recorded reason, and refuses a deactivated choice or typed text', async () => {
    const admin = adminCtx(b);
    const { leaveRequestId: id } = await apply('2026-08-13', { reason: 'Typed earlier' });
    const family = await createLeaveReason(admin, { name: 'Family matters' });
    await edit(id, '2026-08-13', { keepReason: true, listedReasonOnly: true });
    expect(await recorded(id), 'the typed reason is kept').toEqual({ reason: 'Typed earlier', leaveReasonId: null });
    await edit(id, '2026-08-13', { leaveReasonId: family.id, listedReasonOnly: true });
    expect(await recorded(id)).toEqual({ reason: 'Family matters', leaveReasonId: family.id });
    await renameLeaveReason(admin, { id: family.id, name: 'Family affairs' });
    await setLeaveReasonActive(admin, { id: family.id, active: false });
    await edit(id, '2026-08-14', { keepReason: true, listedReasonOnly: true });
    expect(await recorded(id), 'a renamed, deactivated reason is kept as recorded').toEqual({ reason: 'Family matters', leaveReasonId: family.id });
    await expect(edit(id, '2026-08-14', { leaveReasonId: family.id, listedReasonOnly: true })).rejects.toBeInstanceOf(LeaveReasonUnavailableError);
    await createLeaveReason(admin, { name: 'Wedding' });
    await expect(edit(id, '2026-08-14', { reason: 'Typed now', listedReasonOnly: true })).rejects.toBeInstanceOf(LeaveReasonNotListedError);
    expect(await recorded(id), 'refusals change nothing').toEqual({ reason: 'Family matters', leaveReasonId: family.id });
    await edit(id, '2026-08-14', { listedReasonOnly: true });
    expect(await recorded(id), 'No reason clears both').toEqual({ reason: null, leaveReasonId: null });
    const [row] = await owner.db.select({ start: schema.leaveRequest.startDate }).from(schema.leaveRequest)
      .where(and(eq(schema.leaveRequest.id, id), eq(schema.leaveRequest.status, 'pending')));
    expect(row.start, 'the edits themselves applied').toBe('2026-08-14');
  });
});
