/**
 * Board df384f3d, D6 — THE MOBILE APP AND THE ASSISTANT KEEP WORKING AS THEY DID. Neither has the list of reasons: the released
 * app types its reason, and so does the assistant's card. Real handlers and readers, real row security.
 *
 *   · what each receives has the same fields as before, and nothing about the reasons of a leave type: not the setting, not the
 *     ticks, not a reason's name or id;
 *   · Required still reaches the app as `employeeRemarkRequired`, and a typed reason or a remark is accepted;
 *   · the app cannot send a reason's id, nor say of itself that it has the list or has not.
 *
 * Only the bearer session is injected, as in test/mobile-native-journeys.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { updateLeaveType } from '../core/admin';
import { readOwnLeaveApplyMenu } from '../core/assistant-actions/own-leave-apply-form';
import { readOwnLeaveCandidateTx } from '../core/assistant-actions/own-leave-candidate';
import { readOwnLeaveChoicesTx } from '../core/assistant-actions/own-leave-choices';
import { grantAssistant } from '../core/assistant-grant';
import type { LeaveTypeReasonChoice } from '../core/leave-type-reasons';
import { hireEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { bookableWeekdays } from './helpers/leave-year-days';

let caller: SessionContext;
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getMobileSession: async () => caller }));
const leave = await import('../app/api/mobile/v1/leave-requests/route');
const options = await import('../app/api/mobile/v1/leave-options/route');

let b: Base;
let employmentId: string;
let r: Record<'Family matters' | 'Funeral', string>;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'assistant', 'active');
  const person = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Applicant', primaryEmail: `${randomUUID()}@callers.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
  employmentId = person.employmentId;
  const userId = await createAppUser(b.tenantId, person.personId, 'employee');
  await grantAssistant(adminCtx(b), { appUserId: userId });
  caller = { ...await entitledCtx(b, ['employee']), userId, personId: person.personId, grants: [{ role: 'employee', companyId: null }] };
  await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '20.00', effectiveOn: `${todayInKualaLumpur().slice(0, 4)}-01-01` });
  const rows = await owner.db.insert(schema.leaveReason).values(['Family matters', 'Funeral'].map((name) => ({ tenantId: b.tenantId, name }))).returning({ id: schema.leaveReason.id, name: schema.leaveReason.name });
  r = Object.fromEntries(rows.map((row) => [row.name, row.id])) as typeof r;
});

const choose = (leaveReason: LeaveTypeReasonChoice) => updateLeaveType(adminCtx(b), { id: b.annualLeaveTypeId, name: 'Annual Leave', leaveReason });
const required = (): LeaveTypeReasonChoice => ({ setting: 'required', reasonIds: [r['Family matters']] });
/** Optional with a short list, which only the web forms know of. */
const optional = (): LeaveTypeReasonChoice => ({ ...required(), setting: 'optional' });
/** Nothing the reasons of a leave type are made of is in it. */
const saysNothingOfReasons = (payload: unknown) => {
  const text = JSON.stringify(payload);
  for (const value of ['Family matters', 'Funeral', r['Family matters'], r.Funeral, 'reasonRule', 'reasonIds']) expect(text).not.toContain(value);
};

describe('the mobile app', () => {
  const item = async () => {
    const response = await options.GET(new Request('https://hr.example.com/api/mobile/v1/leave-options'));
    expect(response.status).toBe(200);
    const body = await response.json();
    saysNothingOfReasons(body);
    return body.items.find((row: { id: string }) => row.id === b.annualLeaveTypeId);
  };
  const send = async (given: Record<string, unknown>, day = bookableWeekdays(1)[0]) => {
    const form = new FormData();
    form.set('command', JSON.stringify({ requestId: randomUUID(), leaveTypeId: b.annualLeaveTypeId, startDate: day, endDate: day, durationType: 'full_day', ...given }));
    const response = await leave.POST(new Request('https://hr.example.com/api/mobile/v1/leave-requests', { method: 'POST', body: form }));
    return { status: response.status, body: await response.json() };
  };
  const recorded = async () => owner.db.select({ reason: schema.leaveRequest.reason, id: schema.leaveRequest.leaveReasonId, remark: schema.leaveRequest.employeeRemark }).from(schema.leaveRequest).orderBy(schema.leaveRequest.createdAt);

  it('gets the same leave options, with Required where it always was', async () => {
    const before = await item();
    expect(Object.keys(before).sort()).toEqual(['allowedMimeTypes', 'code', 'durations', 'emergencySplit', 'employeeRemarkRequired', 'id', 'mandatoryAfterDays', 'maternity', 'maxDocBytes', 'name', 'notice', 'requiresDocument']);
    expect(before.employeeRemarkRequired).toBe(false);
    await choose(required());
    expect(await item()).toEqual({ ...before, employeeRemarkRequired: true });
    await choose(optional());
    expect(await item()).toEqual(before);
  });

  it('a Required leave type takes a typed reason or a remark, and refuses neither', async () => {
    await choose(required());
    const [first, second, third] = bookableWeekdays(3);
    expect((await send({ reason: 'Typed on the phone' }, first)).body.outcome).toBe('accepted');
    expect((await send({ employeeRemark: 'Childcare' }, second)).body.outcome).toBe('accepted');
    expect((await send({}, third)).body).toMatchObject({ outcome: 'refused', code: 'leave_refused' });
    expect(await recorded()).toEqual([{ reason: 'Typed on the phone', id: null, remark: null }, { reason: null, id: null, remark: 'Childcare' }]);
  });

  it.each([
    ['a reason\'s id', () => ({ leaveReasonId: r['Family matters'] })],
    ['that it has the list', () => ({ reason: 'Typed on the phone', listedReasonOnly: true })],
    ['that it has none', () => ({ reason: 'Typed on the phone', listedReasonOnly: false })],
  ])('cannot send %s: its command has no such field', async (_name, extra) => {
    await choose(required());
    expect((await send(extra())).status).toBe(400);
    expect(await recorded()).toEqual([]);
  });
});

describe('the assistant', () => {
  const choices = () => withTenant(caller, (tx) => readOwnLeaveChoicesTx(tx, caller, 'en'));
  const candidate = (text: { reason?: string; employeeRemark?: string }) => {
    const [date] = bookableWeekdays(1, { fromToday: true });
    const intent = { action: 'leave.apply', contractVersion: 1, employmentId, leaveTypeId: b.annualLeaveTypeId, date, durationType: 'full_day' };
    return withTenant(caller, (tx) => readOwnLeaveCandidateTx(tx, caller, intent, { employmentId, leaveTypeId: b.annualLeaveTypeId }, text, 'en'));
  };

  it('reads the same choices and the same menu, whatever the setting', async () => {
    const before = [await choices(), await readOwnLeaveApplyMenu(caller, 'en')];
    expect(before.map((answer) => answer.kind)).toEqual(['choices', 'menu']);
    for (const setting of [required(), optional()]) {
      await choose(setting);
      const after = [await choices(), await readOwnLeaveApplyMenu(caller, 'en')];
      expect(after).toEqual(before);
      saysNothingOfReasons(after);
    }
  });

  it('prepares the same card, and asks for a remark where it asked before', async () => {
    const text = { reason: 'Typed by the person', employeeRemark: 'Childcare' };
    const before = await candidate(text);
    expect(before.kind).toBe('candidate');
    await choose(required());
    expect(await candidate(text)).toEqual(before);
    saysNothingOfReasons(await candidate(text));
    expect(await candidate({ reason: 'Typed by the person' })).toEqual({ kind: 'needs_employee_remark' });
    await choose(optional());
    expect((await candidate({ reason: 'Typed by the person' })).kind).toBe('candidate');
    expect(await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, employmentId))).toEqual([]);
  });
});
