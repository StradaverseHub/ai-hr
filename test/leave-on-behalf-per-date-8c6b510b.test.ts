/**
 * Board 8c6b510b — a leave whose dates are decided one by one is never decided as a whole.
 *
 * Such a leave keeps one row per date (ADR-0068). The calendar, attendance and payroll read those rows, never the request
 * alone, so a decision that settled the request and left its dates waiting was an approved leave that nobody saw. Two ways
 * decide it, and they must leave the same behind: the approver's own Review dates window in Approvals, and the same window on
 * Approve on Behalf. Every other way to decide a leave refuses it and writes nothing.
 *
 * Names are invented. Dates come from the leave booking frame, so nothing depends on the day the suite runs; the payroll
 * case uses the first whole week of last month, which a payroll run can cover on any day.
 */
import { and, eq } from 'drizzle-orm';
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
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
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
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { assignApprovalTemplate, createApprovalTemplate } from '../core/leave-approval-template';
import { decideLeave, decideLeaveDate, decideLeaveDates, decideLeaveDatesOnBehalf, decideLeaveOnBehalf, LeaveDecidedByDateError, leaveCalendarPresenceByEmploymentTx, requestLeave } from '../core/leave';
import { LeaveOnBehalfError } from '../core/leave-on-behalf';
import { ownLeaveApprovalTrails } from '../core/my-leave';
import { createBatch, generatePayslips, unpaidLeaveDaysForPeriod } from '../core/payroll';
import { approvalHistoryPage, plannedAbsences } from '../core/read';
import { shapeApprovalHistoryItems } from '../lib/approval-history';
import { parseKeysetPageQuery } from '../lib/pagination';
import { DECIDE_REQUEST_STEPS } from '../packs/leave/changes';
import { approveLeaveAction, bulkDecideAction } from '../app/approvals/actions';
import { bulkDecideLeaveOnBehalfAction, decideLeaveDatesOnBehalfAction, decideLeaveOnBehalfAction } from '../app/leave/on-behalf/actions';
import { ACTION_NAVIGATION_FIELD } from '../lib/action-navigation';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import { observeStatements } from './helpers/statement-observer';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
type Hired = { personId: string; employmentId: string };
let subject: Hired, manager: Hired, hr: Hired;
let subjectCtx: SessionContext, managerCtx: SessionContext, hrCtx: SessionContext;
const { today: TODAY, applyOn: APPLY_ON, monday: MON } = leaveBookingFrame({ leadDays: 8, lastOffset: 11 });
const WED = addDays(MON, 2);
const DATES = [MON, addDays(MON, 1), WED];

const hire = (name: string): Promise<Hired> => hireEmployee(adminCtx(b), {
  person: { fullName: name, primaryEmail: `pdob_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA,
  employmentType: 'full_time', hiredOn: '2024-01-01',
});
const ctxOf = async (who: { personId: string }, role: 'employee' | 'manager' | 'hr_admin'): Promise<SessionContext> =>
  ({ ...adminCtx(b), userId: await createAppUser(b.tenantId, who.personId, role), personId: who.personId, roles: [role], grants: [{ role, companyId: null }] });

const reportsToManager = (who: Hired) => setReportingLine(adminCtx(b), { subordinateEmploymentId: who.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });

/** One application for three dates that are decided one by one, at one level: the direct manager. */
async function apply(later = 0) {
  const { leaveRequestId } = await requestLeave(subjectCtx, { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: addDays(MON, later), endDate: addDays(WED, later), today: APPLY_ON });
  expect((await dateRows(leaveRequestId)).map((d) => d.status), 'the fixture has one waiting row per date').toEqual(['pending', 'pending', 'pending']);
  return leaveRequestId;
}
const dateRows = (id: string) => owner.db.select({ date: schema.leaveRequestDate.leaveDate, status: schema.leaveRequestDate.status })
  .from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(schema.leaveRequestDate.leaveDate);

/** What the rest of the product sees of the leave: the request, its dates, the days taken, the leave days attendance counts
 * and those it only shows as asked for, and the calendar. */
async function seen(id: string, later = 0) {
  const [request] = await owner.db.select({ status: schema.leaveRequest.status }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
  const debits = await owner.db.select({ days: schema.leaveLedger.days }).from(schema.leaveLedger).where(eq(schema.leaveLedger.sourceRequestId, id));
  const presence = await withTenant(hrCtx, (tx) => leaveCalendarPresenceByEmploymentTx(tx, [subject.employmentId], addDays(MON, later), addDays(MON, later + 4)));
  const calendar = await plannedAbsences(hrCtx, [b.companyId], { from: addDays(MON, later), to: addDays(MON, later + 4) });
  const dates = (of: Map<string, Map<string, unknown>>) => [...(of.get(subject.employmentId)?.keys() ?? [])].sort();
  return {
    status: request.status,
    dates: (await dateRows(id)).map((d) => d.status),
    taken: debits.map((d) => Number(d.days)),
    leaveDays: dates(presence.approved),
    stillAsked: dates(presence.pending),
    calendar: calendar.flatMap((p) => p.leaves).filter((l) => l.id === id).map((l) => [l.startDate, l.endDate]),
  };
}
const approvedLeave = (later = 0) => ({ status: 'approved', dates: ['approved', 'approved', 'approved'], taken: [-3], leaveDays: DATES.map((d) => addDays(d, later)), stillAsked: [],
  calendar: [[addDays(MON, later), addDays(WED, later)]] });
const REJECTED = { status: 'rejected', dates: ['rejected', 'rejected', 'rejected'], taken: [], leaveDays: [], stillAsked: [], calendar: [] };
/** Everything a decision writes: the request, its dates, its steps, the days taken and the events every notice is made from. */
async function written(id: string) {
  const [request] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
  return {
    request,
    dates: await owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(schema.leaveRequestDate.leaveDate),
    steps: await owner.db.select().from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id)),
    ledger: await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, subject.employmentId)).orderBy(schema.leaveLedger.id),
    events: (await owner.db.select({ id: schema.domainEvent.id }).from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, id))).map((e) => e.id).sort(),
  };
}
const events = (id: string, eventType: string) => owner.db.select().from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, eventType)));
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const post = (fields: Record<string, string>) => form({ [ACTION_NAVIGATION_FIELD]: 'client', ...fields });
/** What a decision on the Approve on Behalf page answers with: where the page goes and what it says. */
const said = (answer: { navigate: string }) => decodeURIComponent(answer.navigate.replaceAll('+', ' '));
const FOR_MANAGER = () => ({ approver: manager.employmentId, expectedStep: '', note: 'Away today' });
/** The Review dates window on the Approve on Behalf page: one answer for every date that still waits. */
async function pressOnBehalf(id: string, decision: 'approved' | 'rejected', extra: { rejectReason?: string; expectedStep?: string } = {}) {
  state.session = hrCtx;
  const { rejectReason, ...fields } = extra;
  const decisions = (await dateRows(id)).filter((d) => d.status === 'pending').map((d) => ({ leaveDate: d.date, decision, rejectReason }));
  return said(await decideLeaveDatesOnBehalfAction(post({ ...FOR_MANAGER(), id, decisions: JSON.stringify(decisions), ...fields })));
}
const everyDate = (decision: 'approved' | 'rejected', rejectReason?: string) => DATES.map((leaveDate) => ({ leaveDate, decision, rejectReason }));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  subject = await hire('Aina Fictional');
  manager = await hire('Bakri Fictional');
  hr = await hire('Hana Fictional');
  subjectCtx = await ctxOf(subject, 'employee');
  managerCtx = await ctxOf(manager, 'manager');
  hrCtx = await ctxOf(hr, 'hr_admin');
  await reportsToManager(subject);
  await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '30.00', effectiveOn: TODAY });
});

describe('8c6b510b — the two ways that decide a leave date by date leave the same behind', () => {
  it("approved: the approver's own decision, and the same window on Approve on Behalf", async () => {
    const own = await apply();
    await decideLeaveDates(managerCtx, { leaveRequestId: own, decisions: everyDate('approved') });
    expect(await seen(own)).toEqual(approvedLeave());
    const forThem = await apply(7);
    expect(await pressOnBehalf(forThem, 'approved')).toContain('toast=leaveOnBehalf.datesToast');
    expect(await seen(forThem, 7)).toEqual(approvedLeave(7));
  });

  it("rejected: the approver's own decision, and the same window on Approve on Behalf, with the reason on every date", async () => {
    const own = await apply();
    await decideLeaveDates(managerCtx, { leaveRequestId: own, decisions: everyDate('rejected', 'Stock take') });
    expect(await seen(own)).toEqual(REJECTED);
    const forThem = await apply();
    expect(await pressOnBehalf(forThem, 'rejected', { rejectReason: 'Stock take' })).toContain('toast=leaveOnBehalf.datesToast');
    expect(await seen(forThem)).toEqual(REJECTED);
    const reasons = async (id: string) => (await written(id)).dates.map((d) => d.rejectReason);
    expect(await reasons(forThem)).toEqual(['Stock take', 'Stock take', 'Stock take']);
    expect(await reasons(forThem)).toEqual(await reasons(own));
    const reasonTold = async (id: string) => (await events(id, 'leave-request.rejected')).map((e) => (e.payload as { rejectReason?: string }).rejectReason);
    expect(await reasonTold(forThem), 'the employee is told the same').toEqual(await reasonTold(own));
  });

  it('answers only for the dates that still wait: one the approver rejected stays rejected', async () => {
    const id = await apply();
    await decideLeaveDate(managerCtx, { leaveRequestId: id, leaveDate: MON, decision: 'rejected', rejectReason: 'Stock take', deciderEmploymentId: manager.employmentId });
    await pressOnBehalf(id, 'approved');
    expect(await seen(id)).toMatchObject({ status: 'approved', dates: ['rejected', 'approved', 'approved'], taken: [-2], leaveDays: DATES.slice(1), stillAsked: [] });
    expect((await written(id)).dates.map((d) => d.decidedByEmploymentId)).toEqual([manager.employmentId, hr.employmentId, hr.employmentId]);
  });

  it('some approved and some rejected in one window: the approved days are taken once, and each date keeps its own answer', async () => {
    const answers = (later: number) => [
      { leaveDate: addDays(MON, later), decision: 'approved' as const }, { leaveDate: addDays(MON, later + 1), decision: 'rejected' as const, rejectReason: 'Stock take' },
      { leaveDate: addDays(MON, later + 2), decision: 'approved' as const }];
    const mixed = (later: number) => ({ status: 'approved', dates: ['approved', 'rejected', 'approved'], taken: [-2], leaveDays: [addDays(MON, later), addDays(MON, later + 2)], stillAsked: [] });
    const own = await apply(), forThem = await apply(7);
    await decideLeaveDates(managerCtx, { leaveRequestId: own, decisions: answers(0) });
    state.session = hrCtx;
    expect(said(await decideLeaveDatesOnBehalfAction(post({ ...FOR_MANAGER(), id: forThem, decisions: JSON.stringify(answers(7)) })))).toContain('toast=leaveOnBehalf.datesToast');
    expect(await seen(own)).toMatchObject(mixed(0));
    expect(await seen(forThem, 7)).toMatchObject(mixed(7));
    // The approver is told that the dates were answered differently.
    expect((await events(forThem, 'leave-request.on-behalf-decided')).map((e) => (e.payload as { decision: string }).decision)).toEqual(['mixed']);
  });

  it('keeps both names: on the request, every event, the approval history, the employee\'s own trail and the notice to the approver', async () => {
    const id = await apply();
    await pressOnBehalf(id, 'approved');
    const { request } = await written(id);
    expect(request).toMatchObject({ decidedActingMode: 'on_behalf', decidedOnBehalfOfEmploymentId: manager.employmentId, decidedByUserId: hrCtx.userId, decidedByEmploymentId: hr.employmentId });
    const acting = { actingMode: 'on_behalf', onBehalfOfEmploymentId: manager.employmentId, actingNote: 'Away today' };
    const perDate = await events(id, 'leave-request.date.decided');
    expect(perDate).toHaveLength(3);
    for (const event of [...perDate, ...await events(id, 'leave-request.approved')]) expect(event.payload).toMatchObject(acting);
    const [notice] = await events(id, 'leave-request.on-behalf-decided');
    expect(notice.subjectEmploymentId).toBe(manager.employmentId);
    expect(notice.payload).toMatchObject({ ...acting, decision: 'approved', deciderEmploymentId: hr.employmentId, startDate: MON, endDate: WED });
    const { rows } = await approvalHistoryPage(hrCtx, { module: 'leave' }, parseKeysetPageQuery({ size: '50' }));
    const items = shapeApprovalHistoryItems(rows.filter((r) => r.aggregateId === id));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(item).toMatchObject({ actingMode: 'on_behalf', onBehalfOfName: 'Bakri Fictional', deciderName: 'Hana Fictional' });
    expect((await ownLeaveApprovalTrails(subjectCtx, [id])).get(id)).toMatchObject({ decidedByName: 'Hana Fictional', actingMode: 'on_behalf', onBehalfOfName: 'Bakri Fictional' });
    // The approver's own decision stays as it was: no acting record.
    const own = await apply(7);
    await decideLeaveDates(managerCtx, { leaveRequestId: own, decisions: (await dateRows(own)).map((d) => ({ leaveDate: d.date, decision: 'approved' as const })) });
    expect((await written(own)).request).toMatchObject({ status: 'approved', decidedActingMode: null, decidedByUserId: null });
    for (const event of await events(own, 'leave-request.date.decided')) expect(event.payload).not.toHaveProperty('actingMode');
  });

  it('closes the one step of a level that names its approver, with both names', async () => {
    const { id: templateId } = await createApprovalTemplate(adminCtx(b), { name: 'One named approver', description: null, levels: [{ kind: 'specific_employee', employmentId: manager.employmentId }] });
    await assignApprovalTemplate(adminCtx(b), { templateId, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId] });
    const id = await apply();
    expect((await written(id)).steps).toHaveLength(1);
    await pressOnBehalf(id, 'approved', { expectedStep: '0' });
    expect(await seen(id)).toEqual(approvedLeave());
    expect((await written(id)).steps).toMatchObject([{ status: 'approved', actingMode: 'on_behalf', onBehalfOfEmploymentId: manager.employmentId, decidedByUserId: hrCtx.userId, decidedByEmploymentId: hr.employmentId }]);
  });
});

describe('8c6b510b — decided as a whole, it is refused and nothing is written', () => {
  const decisions = [['approved', undefined], ['rejected', 'Stock take']] as const;

  it.each(decisions)('by the services: %s', async (decision, rejectReason) => {
    const id = await apply(), before = await written(id);
    await expect(decideLeave(managerCtx, { leaveRequestId: id, decision, rejectReason })).rejects.toBeInstanceOf(LeaveDecidedByDateError);
    await expect(decideLeave(managerCtx, { leaveRequestId: id, decision, rejectReason, expectedStepIndex: null })).rejects.toBeInstanceOf(LeaveDecidedByDateError);
    await expect(decideLeaveOnBehalf(hrCtx, { leaveRequestId: id, onBehalfOfEmploymentId: manager.employmentId, decision, rejectReason, note: 'Away today', expectedStepIndex: null }))
      .rejects.toBeInstanceOf(LeaveDecidedByDateError);
    expect(await written(id)).toEqual(before);
  });

  it.each(decisions)('by the Approvals page, one leave and several at once: %s', async (decision, rejectReason) => {
    const id = await apply(), before = await written(id);
    state.session = managerCtx;
    const one = await approveLeaveAction(post({ id, decision, rejectReason: rejectReason ?? '' }));
    expect(JSON.stringify(one), 'the refusal in the reader\'s language').toContain('leave.errors.decidedByDate');
    const several = await bulkDecideAction(post({ items: JSON.stringify([{ type: 'leave', id }]), decision, rejectReason: rejectReason ?? '' }));
    expect(decodeURIComponent(JSON.stringify(several))).toContain('"skipped":1');
    expect(await written(id)).toEqual(before);
  });

  it.each(decisions)('by the Approve on Behalf page, one leave and several at once: %s', async (decision, rejectReason) => {
    const id = await apply(), before = await written(id);
    state.session = hrCtx;
    const reason = rejectReason ?? '';
    expect(said(await decideLeaveOnBehalfAction(post({ ...FOR_MANAGER(), id, decision, rejectReason: reason })))).toContain('error=leave.errors.decidedByDate');
    expect(await bulkDecideLeaveOnBehalfAction(post({ ...FOR_MANAGER(), items: JSON.stringify([{ type: 'leave', id }]), decision, rejectReason: reason })))
      .toMatchObject({ navigate: expect.stringContaining('error=leaveOnBehalf.bulkNone'), refused: [{ type: 'leave', id, reason: 'leave.errors.decidedByDate' }] });
    expect(await written(id)).toEqual(before);
  });

  it("by the assistant's card: it is sent to Approvals, and a confirm would be refused all the same", async () => {
    const id = await apply(), before = await written(id);
    const offered = await withTenant(managerCtx, (tx) => DECIDE_REQUEST_STEPS.preview(tx, managerCtx, { leaveRequestId: id }));
    expect(offered).toMatchObject({ allowed: false, code: 'use_approvals_page' });
    const input = { leaveRequestId: id, decision: 'approved' as const };
    await expect(withTenant(managerCtx, async (tx) => { await DECIDE_REQUEST_STEPS.lock(tx, managerCtx, input); await DECIDE_REQUEST_STEPS.commit(tx, managerCtx, input, { review: {}, reviewedDigest: 'fictional' }); }))
      .rejects.toBeInstanceOf(LeaveDecidedByDateError);
    expect(await written(id)).toEqual(before);
  });

  it('and a leave without dates is refused by the way that decides dates, so neither stands in for the other', async () => {
    await owner.db.update(schema.leaveType).set({ perDateApproval: false }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const { leaveRequestId: id } = await requestLeave(subjectCtx, { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: MON, endDate: WED, today: APPLY_ON });
    const before = await written(id);
    expect(before.dates).toEqual([]);
    const asked = { leaveRequestId: id, onBehalfOfEmploymentId: manager.employmentId, decision: 'approved' as const, note: 'Away today', expectedStepIndex: null };
    await expect(decideLeaveDatesOnBehalf(hrCtx, { ...asked, decisions: everyDate('approved') })).rejects.toMatchObject({ code: 'invalid' });
    expect(await written(id)).toEqual(before);
    // Decided whole, as before.
    expect(await decideLeaveOnBehalf(hrCtx, asked)).toEqual({ status: 'approved' });
    expect(await seen(id)).toEqual({ ...approvedLeave(), dates: [] });
  });
});

describe('8c6b510b — who may decide the dates for somebody else', () => {
  it('is asked by the same checks as a whole decision, and a refusal writes nothing', async () => {
    const id = await apply(), before = await written(id);
    const base = { leaveRequestId: id, onBehalfOfEmploymentId: manager.employmentId, decisions: everyDate('approved'), note: 'Away today', expectedStepIndex: null };
    const code = (ctx: SessionContext, over: Partial<Parameters<typeof decideLeaveDatesOnBehalf>[1]> = {}) => decideLeaveDatesOnBehalf(ctx, { ...base, ...over })
      .then(() => 'decided', (e: unknown) => (e instanceof LeaveOnBehalfError ? e.code : (e as Error).name));
    const stranger = await hire('Chong Fictional'), strangerCtx = await ctxOf(stranger, 'employee');
    expect(await code(strangerCtx), 'no key').toBe('notAllowed');
    expect(await code(subjectCtx), 'the employee').toBe('notAllowed');
    expect(await code({ ...hrCtx, personId: subject.personId }), 'their own leave, with the key').toBe('self');
    expect(await code({ ...hrCtx, personId: manager.personId }), 'the approver, with the key').toBe('isApprover');
    expect(await code(hrCtx, { onBehalfOfEmploymentId: stranger.employmentId }), 'not an approver of it').toBe('notApprover');
    expect(await code(hrCtx, { leaveRequestId: randomUUID() }), 'no such leave').toBe('notFound');
    expect(await code(hrCtx, { note: ' ' }), 'no reason for acting').toBe('noteRequired');
    expect(await code(hrCtx, { decisions: [...everyDate('approved').slice(1), { leaveDate: MON, decision: 'rejected' }] }), 'a date rejected without a reason').toBe('MissingRejectReasonError');
    expect(await code(hrCtx, { decisions: [] }), 'no date').toBe('invalid');
    expect(await code(hrCtx, { decisions: [...everyDate('approved'), { leaveDate: MON, decision: 'approved' }] }), 'a date named twice').toBe('invalid');
    expect(await code(hrCtx, { decisions: [...everyDate('approved').slice(1), { leaveDate: addDays(MON, 7), decision: 'approved' }] }), 'a date of another leave').toBe('invalid');
    expect(await code(hrCtx, { expectedStepIndex: 0 }), 'a step that is not open').toBe('LeaveStaleStepError');
    expect(await written(id)).toEqual(before);
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: hrCtx.userId }).where(eq(schema.leaveRequest.id, id));
    expect(await code(hrCtx), 'they applied for the employee').toBe('submitter');
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: null }).where(eq(schema.leaveRequest.id, id));
    expect(await code(hrCtx)).toBe('decided');
    expect(await code(hrCtx), 'a second time').toBe('notPending');
  });

  it('costs no statement more for a leave without dates: the question is part of the read that locks it', async () => {
    await owner.db.update(schema.leaveType).set({ perDateApproval: false }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const { leaveRequestId: id } = await requestLeave(subjectCtx, { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: MON, endDate: WED, today: APPLY_ON });
    const observed = await observeStatements(() => decideLeave(managerCtx, { leaveRequestId: id, decision: 'approved' }));
    const asking = observed.statements.filter((statement) => /leave_request_date requested_date/.test(statement.sql));
    expect(asking).toHaveLength(1);
    expect(asking[0].sql).toMatch(/for update/i);
  });
});

describe('8c6b510b — payroll takes the same days, whoever approved', () => {
  it('deducts the approved dates of an unpaid leave, not the whole leave', async () => {
    const period = addDays(`${TODAY.slice(0, 7)}-01`, -1).slice(0, 7);
    let monday = `${period}-01`;
    while (new Date(`${monday}T00:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
    const wednesday = addDays(monday, 2);
    const [unpaid] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'UNPAID', name: 'Unpaid leave', paid: false, counting: 'working_days',
      allowNegativeBalance: true, maxNegativeBalance: '30', perDateApproval: true }).returning({ id: schema.leaveType.id });
    const people = { own: subject, forThem: await hire('Devi Fictional'), without: await hire('Encik Fictional') };
    await reportsToManager(people.forThem);
    for (const [index, who] of Object.values(people).entries()) {
      await setCompensation(adminCtx(b), { employmentId: who.employmentId, basicSalary: 4000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
      await setStatutoryProfileMY(adminCtx(b), { personId: who.personId, icNumber: `90010101520${index + 1}` });
    }
    const ask = async (who: Hired) => {
      const { leaveRequestId } = await requestLeave(adminCtx(b), { employmentId: who.employmentId, leaveTypeId: unpaid.id, startDate: monday, endDate: wednesday, today: addDays(monday, -30) });
      expect(await dateRows(leaveRequestId)).toHaveLength(3);
      // The approver turns the Monday down first; two dates wait.
      await decideLeaveDate(managerCtx, { leaveRequestId, leaveDate: monday, decision: 'rejected', rejectReason: 'Stock take' });
      return leaveRequestId;
    };
    const own = await ask(people.own), forThem = await ask(people.forThem);
    await decideLeaveDates(managerCtx, { leaveRequestId: own, decisions: [1, 2].map((n) => ({ leaveDate: addDays(monday, n), decision: 'approved' as const })) });
    expect(await pressOnBehalf(forThem, 'approved')).toContain('toast=');
    const days = await unpaidLeaveDaysForPeriod(adminCtx(b), `${period}-01`, addDays(`${TODAY.slice(0, 7)}-01`, -1));
    expect([days.get(people.own.employmentId), days.get(people.forThem.employmentId)]).toEqual([2, 2]);
    const { batchId } = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: period, scope: { employmentIds: Object.values(people).map((who) => who.employmentId) } });
    await generatePayslips(adminCtx(b), { batchId });
    const net = async (who: Hired) => Number((await owner.db.select({ net: schema.payslip.netPay }).from(schema.payslip)
      .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, who.employmentId))))[0].net);
    expect(await net(people.forThem)).toBe(await net(people.own));
    expect(await net(people.forThem), 'something was deducted').toBeLessThan(await net(people.without));
  });
});
