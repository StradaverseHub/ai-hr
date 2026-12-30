/**
 * Board 8c6b510b, part A: a leave whose dates are decided one by one, approved for the approver by somebody else.
 *
 * Such a leave keeps one row per date (ADR-0068). The calendar, attendance and payroll read those rows, never the
 * request alone, so a decision that settles the request and leaves its dates waiting is an approved leave that nobody
 * sees. Every way to decide a leave is put next to the approver's own decision here: afterwards an approved leave has no
 * waiting date and is on the calendar, whoever pressed the button.
 *
 * Names are invented. Dates come from the leave booking frame, so nothing depends on the day the suite runs.
 */
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/approvals' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
  };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { approvedLeavePresenceByEmploymentTx, decideLeave, decideLeaveDates, decideLeaveOnBehalf, requestLeave } from '../core/leave';
import { plannedAbsences } from '../core/read';
import { DECIDE_REQUEST_STEPS } from '../packs/leave/changes';
import { approveLeaveAction, bulkDecideAction } from '../app/approvals/actions';
import { ACTION_NAVIGATION_FIELD } from '../lib/action-navigation';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let subject: { personId: string; employmentId: string }, manager: { personId: string; employmentId: string };
let subjectCtx: SessionContext, managerCtx: SessionContext, hrCtx: SessionContext;
const { today: TODAY, applyOn: APPLY_ON, monday: MON } = leaveBookingFrame({ leadDays: 8, lastOffset: 4 });
const WED = addDays(MON, 2);
const DATES = [MON, addDays(MON, 1), WED];

const hire = (name: string) => hireEmployee(adminCtx(b), {
  person: { fullName: name, primaryEmail: `pdob_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA,
  employmentType: 'full_time', hiredOn: '2024-01-01',
});
const ctxOf = async (who: { personId: string }, role: 'employee' | 'manager' | 'hr_admin'): Promise<SessionContext> =>
  ({ ...adminCtx(b), userId: await createAppUser(b.tenantId, who.personId, role), personId: who.personId, roles: [role], grants: [{ role, companyId: null }] });

/** One application for three dates that are decided one by one, at one level: the direct manager. */
async function apply() {
  const { leaveRequestId } = await requestLeave(subjectCtx, { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: MON, endDate: WED, today: APPLY_ON });
  expect((await dateRows(leaveRequestId)).map((d) => d.status), 'the fixture has one waiting row per date').toEqual(['pending', 'pending', 'pending']);
  return leaveRequestId;
}
const dateRows = (id: string) => owner.db.select({ date: schema.leaveRequestDate.leaveDate, status: schema.leaveRequestDate.status })
  .from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(schema.leaveRequestDate.leaveDate);

/** What the rest of the product sees of the leave: the request, its dates, the days taken, attendance's leave days, the calendar. */
async function seen(id: string) {
  const [request] = await owner.db.select({ status: schema.leaveRequest.status }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
  const debits = await owner.db.select({ days: schema.leaveLedger.days }).from(schema.leaveLedger).where(eq(schema.leaveLedger.sourceRequestId, id));
  const presence = await withTenant(hrCtx, (tx) => approvedLeavePresenceByEmploymentTx(tx, [subject.employmentId], MON, addDays(MON, 4)));
  const calendar = await plannedAbsences(hrCtx, [b.companyId], { from: MON, to: addDays(MON, 4) });
  return {
    status: request.status,
    dates: (await dateRows(id)).map((d) => d.status),
    taken: debits.map((d) => Number(d.days)),
    leaveDays: [...(presence.get(subject.employmentId)?.keys() ?? [])].sort(),
    calendar: calendar.flatMap((p) => p.leaves).filter((l) => l.id === id).map((l) => [l.startDate, l.endDate]),
  };
}
const APPROVED = { status: 'approved', dates: ['approved', 'approved', 'approved'], taken: [-3], leaveDays: DATES, calendar: [[MON, WED]] };
const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries({ [ACTION_NAVIGATION_FIELD]: 'client', ...fields })) form.set(name, value);
  return form;
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  subject = await hire('Aina Fictional');
  manager = await hire('Bakri Fictional');
  subjectCtx = await ctxOf(subject, 'employee');
  managerCtx = await ctxOf(manager, 'manager');
  hrCtx = await ctxOf(await hire('Hana Fictional'), 'hr_admin');
  await setReportingLine(adminCtx(b), { subordinateEmploymentId: subject.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
  await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '30.00', effectiveOn: TODAY });
});

describe('8c6b510b — an approved leave has no date left waiting', () => {
  it("the approver's own decision, date by date: the measure for the others", async () => {
    const id = await apply();
    await decideLeaveDates(managerCtx, { leaveRequestId: id, decisions: DATES.map((leaveDate) => ({ leaveDate, decision: 'approved' as const })) });
    expect(await seen(id)).toEqual(APPROVED);
  });

  it('Approve on Behalf, the whole leave', async () => {
    const id = await apply();
    await decideLeaveOnBehalf(hrCtx, { leaveRequestId: id, onBehalfOfEmploymentId: manager.employmentId, decision: 'approved', note: 'Away today', expectedStepIndex: null });
    expect(await seen(id)).toEqual(APPROVED);
  });

  it('the ordinary decision of the whole leave, as the service takes it', async () => {
    const id = await apply();
    await decideLeave(managerCtx, { leaveRequestId: id, decision: 'approved' });
    expect(await seen(id)).toEqual(APPROVED);
  });

  it('the Approve button of the Approvals page, posted for a leave that is decided date by date', async () => {
    const id = await apply();
    state.session = managerCtx;
    await approveLeaveAction(post({ id, decision: 'approved' }));
    expect(await seen(id)).toEqual(APPROVED);
  });

  it('several at once on the Approvals page, posted for a leave that is decided date by date', async () => {
    const id = await apply();
    state.session = managerCtx;
    await bulkDecideAction(post({ items: JSON.stringify([{ type: 'leave', id }]), decision: 'approved' }));
    expect(await seen(id)).toEqual(APPROVED);
  });

  it("the assistant's decision card, confirmed by the approver", async () => {
    const id = await apply();
    const input = { leaveRequestId: id, decision: 'approved' as const };
    const offered = await withTenant(managerCtx, (tx) => DECIDE_REQUEST_STEPS.preview(tx, managerCtx, { leaveRequestId: id }));
    console.log('PER_DATE_CARD_OFFERED ' + JSON.stringify(offered.allowed));
    await withTenant(managerCtx, async (tx) => { await DECIDE_REQUEST_STEPS.lock(tx, managerCtx, input); await DECIDE_REQUEST_STEPS.commit(tx, managerCtx, input); });
    expect(await seen(id)).toEqual(APPROVED);
  });
});
