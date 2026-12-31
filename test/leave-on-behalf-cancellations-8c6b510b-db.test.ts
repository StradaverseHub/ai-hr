/**
 * Board 8c6b510b — a request to cancel approved leave, and several requests at once, decided on Leave › HR › Approve on Behalf,
 * against a real database.
 *
 *  1. THE SAME RESULT as the approver's own decision: the leave that stays, the days given back, the calendar and the employee's
 *     notices, for one level, two levels and a level that asks everybody at once, approved and rejected, all days and some.
 *  2. BOTH NAMES: on the level and the request, in the approval history, Application Status and Leave History, and in the notice
 *     to the approver. An ordinary decision keeps no such record.
 *  3. WHO MAY: the same checks as a leave application, and a refusal writes nothing. Two decisions at the same moment: one stands.
 *  4. SEVERAL AT ONCE: what can be decided is decided, the rest is answered with its reason; a list the page does not post, nothing.
 *  5. WHY THE PERSON DECIDES FOR THE APPROVER is neither asked nor stored (revision 2), for an application, its dates, a
 *     cancellation and several at once, also when a page from before still posts it. Notes that were stored before are still shown.
 *
 * Mocked: the request's session and next-intl's translations (each key is its own text). All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => Object.assign((key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`, { has: () => true });
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { bulkDecideLeaveOnBehalfAction, decideLeaveCancellationOnBehalfAction, decideLeaveDatesOnBehalfAction, decideLeaveOnBehalfAction } from '../app/leave/on-behalf/actions';
import { decideLeave, decideLeaveCancellation, decideLeaveCancellationOnBehalf } from '../core/leave';
import { leaveApplicationStatus } from '../core/leave-application-status';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { leaveManagementHistoryDetailsTx } from '../core/leave-management';
import { LeaveOnBehalfError } from '../core/leave-on-behalf';
import { leaveOnBehalfApprovals } from '../core/leave-on-behalf-approvals';
import { dispatchNotifications } from '../core/notifications';
import { approvalHistoryPage, plannedAbsences } from '../core/read';
import { shapeApprovalHistoryItems } from '../lib/approval-history';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { approvalHistory } from '../lib/leave-history-view';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { parseKeysetPageQuery } from '../lib/pagination';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';
import { addDays, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { tablesThatHold } from './helpers/tables-that-hold';

let f: OutsideApproverFixture, hana: Person, siti: Person;
beforeAll(migrateTestDb);
afterAll(closeAll);
/** Marcus is Nurul's superior, Siti a colleague who approves when a level names her, Hana HR. */
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); hana = await f.hire('Hana Resources', 'hr_admin'); siti = await f.hire('Siti Senior'); });

type Decision = 'approved' | 'rejected';
/** Why the person decided for the approver, as Approve on Behalf asked and stored it before revision 2. */
const NOTE = 'Away until Monday';
/** The levels of each case, and who decides in which order. */
const CHAINS = {
  'one level': () => ({ levels: ['direct_manager'] as unknown[], turns: [f.manager] }),
  'two levels': () => ({ levels: ['direct_manager', f.named(siti)] as unknown[], turns: [f.manager, siti] }),
  'a level that asks everybody at once': () => ({ turns: [siti, f.manager],
    levels: [{ ...f.named(f.manager), source: 1, alternates: [{ ...f.named(siti), source: 2 }], sequentialSources: true, mode: 'all_required', askTogether: true }] as unknown[] }),
};
type Chain = keyof typeof CHAINS;
const post = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.set(name, value); return data; };
/** Where the page goes: the chosen approver and what it says. */
const answered = (answer: { navigate: string }) => Object.fromEntries(new URLSearchParams(answer.navigate.split('?')[1]));
/** Leave in week `n`, approved by everybody it asks, and a request to give back some of its three days. */
async function approvedThenCancelled(n: number, turns: readonly Person[], days: readonly number[]) {
  const leaveRequestId = await f.apply(f.nurul, n);
  for (const who of turns) await decideLeave(who.ctx, { leaveRequestId, decision: 'approved' });
  expect(await f.status(leaveRequestId)).toBe('approved');
  return { leaveRequestId, id: await f.cancel(f.nurul, leaveRequestId, days.map((d) => addDays(MON, 7 * n + d))) };
}
/** The step this cancellation asks the approver at, as the page lists it; undefined when the page does not list it. */
async function turnOf(approver: Person, id: string) {
  const waiting = await leaveOnBehalfApprovals(hana.ctx, approver.employmentId);
  if (!waiting || waiting === 'notAllowed') throw new Error('nobody to act for');
  return waiting.cancellations.find((c) => c.id === id)?.turn.stepIndex;
}
async function press(approver: Person, id: string, decision: Decision, over: Record<string, string> = {}) {
  state.session = hana.ctx;
  return decideLeaveCancellationOnBehalfAction(post({ approver: approver.employmentId, id, decision, expectedStep: String((await turnOf(approver, id)) ?? ''), sort: '', ...over }));
}
const requestOf = async (id: string) => (await owner.db.select().from(schema.leaveCancellationRequest).where(eq(schema.leaveCancellationRequest.id, id)))[0]!;
const stepsOf = (id: string) => owner.db.select().from(schema.leaveCancellationStep).where(eq(schema.leaveCancellationStep.cancellationRequestId, id)).orderBy(asc(schema.leaveCancellationStep.stepIndex));
const eventsOf = async (id: string) => (await owner.db.select({ type: schema.domainEvent.eventType, about: schema.domainEvent.subjectEmploymentId, payload: schema.domainEvent.payload })
  .from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, id)).orderBy(asc(schema.domainEvent.sequence)));
/** What the rest of the product sees of the leave of week `n`: its parts, the days taken and given back, the calendar, and the
 *  cancellation with what the employee is told. Days are counted from that week's Monday. */
async function outcome(n: number, id: string) {
  const from = addDays(MON, 7 * n), to = addDays(from, 6), day = (iso: string) => (Date.parse(iso) - Date.parse(from)) / 86_400_000;
  const parts = await owner.db.select().from(schema.leaveRequest)
    .where(and(eq(schema.leaveRequest.employmentId, f.nurul.employmentId), gte(schema.leaveRequest.startDate, from), lte(schema.leaveRequest.startDate, to))).orderBy(asc(schema.leaveRequest.startDate));
  const ledger = await owner.db.select({ type: schema.leaveLedger.entryType, days: schema.leaveLedger.days }).from(schema.leaveLedger).where(inArray(schema.leaveLedger.sourceRequestId, parts.map((r) => r.id)));
  const calendar = (await plannedAbsences(hana.ctx, [f.b.companyId], { from, to })).flatMap((p) => p.leaves).map((l) => [day(l.startDate), day(l.endDate)]);
  return {
    parts: parts.map((r) => [r.status, day(r.startDate), day(r.endDate), Number(r.days)].join(' ')).sort(),
    ledger: ledger.map((l) => `${l.type} ${Number(l.days)}`).sort(), calendar: calendar.sort((a, b) => a[0]! - b[0]!),
    cancellation: (await requestOf(id)).status, levels: (await stepsOf(id)).map((s) => s.status),
    told: (await eventsOf(id)).filter((e) => e.type !== 'leave-cancellation.on-behalf-decided').map((e) => [e.type, e.about === f.nurul.employmentId]),
  };
}

describe('the same result as the approver’s own decision', () => {
  const days = { 'all days': [0, 1, 2], 'one day': [1] } as const;
  const cases = (Object.keys(CHAINS) as Chain[]).flatMap((chain) => ([['approved', 'all days'], ['approved', 'one day'], ['rejected', 'all days']] as const).map(([decision, which]) => [chain, decision, which] as const));
  it.each(cases)('%s, %s, %s', async (chain, decision, which) => {
    const { levels, turns } = CHAINS[chain]();
    await f.levels(levels);
    const own = await approvedThenCancelled(0, turns, days[which]), forThem = await approvedThenCancelled(1, turns, days[which]);
    // A rejection ends it at the first answer.
    const deciding = decision === 'approved' ? turns : turns.slice(0, 1);
    for (const who of deciding) await decideLeaveCancellation(who.ctx, { cancellationRequestId: own.id, decision });
    for (const [i, who] of deciding.entries()) {
      const answer = await press(who, forThem.id, decision), last = i === deciding.length - 1;
      expect(answered(answer)).toEqual({ approver: who.employmentId, toast: `leaveOnBehalf.${last ? (decision === 'approved' ? 'cancellationApprovedToast' : 'cancellationRejectedToast') : 'stepRecorded'}`,
        ...(last && decision === 'approved' ? { approvalSeal: '1' } : {}) });
      expect(answer.refreshShellApprovals).toBe(true);
      expect(await turnOf(who, forThem.id), 'it no longer waits for them').toBeUndefined();
    }
    const result = await outcome(1, forThem.id);
    expect(result).toEqual(await outcome(0, own.id));
    expect(result.cancellation).toBe(decision);
    // Days were taken, and given back only by an approval.
    expect(result.ledger.length).toBeGreaterThan(decision === 'approved' ? 1 : 0);

    const acting = (row: { actingMode: string | null; onBehalfOfEmploymentId: string | null; decidedByUserId: string | null }) => [row.actingMode, row.onBehalfOfEmploymentId, row.decidedByUserId];
    const last = deciding.at(-1)!, request = await requestOf(forThem.id), before = await requestOf(own.id);
    expect([request.decidedActingMode, request.decidedOnBehalfOfEmploymentId, request.decidedByUserId, request.decidedByEmploymentId]).toEqual(['on_behalf', last.employmentId, hana.ctx.userId, hana.employmentId]);
    expect((await stepsOf(forThem.id)).filter((s) => s.status !== 'pending').map(acting).sort()).toEqual((await stepsOf(forThem.id)).length ? deciding.map((who) => ['on_behalf', who.employmentId, hana.ctx.userId]).sort() : []);
    expect([before.decidedActingMode, before.decidedOnBehalfOfEmploymentId, before.decidedByUserId], 'an ordinary decision keeps no such record').toEqual([null, null, null]);
    expect((await stepsOf(own.id)).flatMap(acting).filter((value) => value !== null)).toEqual([]);
  });

  it('the approver and HR at the same moment: one decision stands, and the days come back once', async () => {
    await f.levels(['direct_manager']);
    const { id } = await approvedThenCancelled(0, [f.manager], [0, 1, 2]), expectedStepIndex = (await turnOf(f.manager, id)) ?? null;
    const both = await Promise.allSettled([decideLeaveCancellation(f.manager.ctx, { cancellationRequestId: id, decision: 'approved' }),
      decideLeaveCancellationOnBehalf(hana.ctx, { cancellationRequestId: id, onBehalfOfEmploymentId: f.manager.employmentId, decision: 'approved', expectedStepIndex })]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const { ledger, cancellation } = await outcome(0, id);
    expect([cancellation, ledger.length, ledger.reduce((sum, line) => sum + Number(line.split(' ')[1]), 0)]).toEqual(['approved', 2, 0]);
  });
});

describe('both names, wherever the decision is read', () => {
  it('Application Status, the approval history, Leave History and the approvers’ notices', async () => {
    await setModule(f.b.tenantId, 'notifications', 'active');
    const { levels, turns } = CHAINS['two levels']();
    await f.levels(levels);
    const { id, leaveRequestId } = await approvedThenCancelled(0, turns, [0, 1, 2]);
    await press(f.manager, id, 'approved');
    const { details } = await leaveApplicationStatus(f.hr, [f.b.companyId], parseApplicationStatusQuery({ status: 'all', request: leaveRequestId }), 'en');
    expect(details!.cancellation!.levels).toMatchObject([
      { status: 'approved', decidedByName: 'Hana Resources', actingMode: 'on_behalf', onBehalfOfName: 'Marcus Manager' },
      { status: 'pending', decidedByName: null, actingMode: null, onBehalfOfName: null }]);
    await press(siti, id, 'approved');

    const { rows } = await approvalHistoryPage(hana.ctx, { module: 'leave' }, parseKeysetPageQuery({ size: '50' }));
    const lines = shapeApprovalHistoryItems(rows.filter((r) => r.aggregateId === id)).filter((item) => item.actingMode);
    // The history lists the last decision on a cancellation, whoever takes it; its levels are on Application Status, as above.
    expect(lines.map((item) => [item.deciderName, item.onBehalfOfName, item.actingMode])).toEqual([['Hana Resources', 'Siti Senior', 'on_behalf']]);

    const query = parseInquiryQuery({ emp: f.nurul.employmentId }, 'balances');
    const read = () => leaveInquirySnapshot(hana.ctx, [f.b.companyId], query, (tx, scope) => leaveManagementHistoryDetailsTx(tx, hana.ctx, scope, query, leaveRequestId));
    const history = await read();
    const decided = { outcome: 'approved', who: 'Hana Resources', actingMode: 'on_behalf', onBehalfOf: 'Siti Senior', at: expect.any(String) };
    expect(approvalHistory(history!).entries.filter((entry) => entry.decided)).toMatchObject([{ actingNote: null, decided }]);

    const told = (await eventsOf(id)).filter((e) => e.type === 'leave-cancellation.on-behalf-decided');
    expect(told.map((e) => e.about)).toEqual([f.manager.employmentId, siti.employmentId]);
    expect(told[0]!.payload).toMatchObject({ decision: 'approved', onBehalfOfEmploymentId: f.manager.employmentId, deciderEmploymentId: hana.employmentId, cancelDates: [0, 1, 2].map((d) => addDays(MON, d)) });
    await dispatchNotifications(await entitledCtx(f.b));
    const notices = await owner.db.select({ to: schema.notification.recipientEmploymentId, title: schema.notification.title, body: schema.notification.body }).from(schema.notification)
      .where(eq(schema.notification.kind, 'leave.cancellation-on-behalf-decided'));
    expect(notices.map((n) => n.to).sort()).toEqual([f.manager.employmentId, siti.employmentId].sort());
    for (const { title, body } of notices) { expect(title).toBe('Leave cancellation approved on your behalf'); expect(body, 'it ends there').toMatch(/that was waiting for you, on your behalf\.$/); }
    const employee = await owner.db.select({ to: schema.notification.recipientEmploymentId }).from(schema.notification).where(eq(schema.notification.kind, 'leave.cancellation-approved'));
    expect(employee).toEqual([{ to: f.nurul.employmentId }]);

    // A decision from before revision 2 has its note on its event, and Leave History still shows it.
    await owner.db.execute(sql`update domain_event set payload = payload || jsonb_build_object('actingNote', ${NOTE}::text) where aggregate_id = ${id}::uuid and event_type = 'leave-cancellation.approved'`);
    expect(approvalHistory((await read())!).entries.filter((entry) => entry.decided)).toMatchObject([{ actingNote: NOTE, decided }]);
  });
});

/** Everything a decision on this cancellation writes. */
const written = async (id: string) => {
  const request = await requestOf(id);
  return { request, steps: await stepsOf(id), events: (await eventsOf(id)).length,
    leave: await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, request.employmentId)).orderBy(asc(schema.leaveRequest.id)),
    ledger: await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, request.employmentId)).orderBy(asc(schema.leaveLedger.id)) };
};

describe('who may decide a cancellation for somebody else', () => {
  it('is asked by the same checks as a leave application, and a refusal writes nothing', async () => {
    const { levels, turns } = CHAINS['two levels']();
    await f.levels(levels);
    const { id, leaveRequestId } = await approvedThenCancelled(0, turns, [0, 1, 2]), expectedStepIndex = (await turnOf(f.manager, id)) ?? null, before = await written(id);
    const base = { cancellationRequestId: id, onBehalfOfEmploymentId: f.manager.employmentId, decision: 'approved' as 'approved' | 'rejected', expectedStepIndex };
    const code = (ctx: SessionContext, over: Partial<typeof base> = {}) => decideLeaveCancellationOnBehalf(ctx, { ...base, ...over })
      .then(() => 'decided', (e: unknown) => (e instanceof LeaveOnBehalfError ? e.code : (e as Error).name));
    const as = (who: Person) => ({ ...hana.ctx, personId: who.personId });
    expect(await code(f.daniel.ctx), 'no key').toBe('notAllowed');
    expect(await code({ ...hana.ctx, grants: [{ role: 'hr_admin', companyId: f.secondCompanyId }] }), 'the key for another company').toBe('notFound');
    expect(await code(hana.ctx, { cancellationRequestId: randomUUID() }), 'no such request').toBe('notFound');
    expect(await code(as(f.nurul)), 'their own leave, with the key').toBe('self');
    expect(await code(as(f.manager)), 'the approver, with the key').toBe('isApprover');
    expect(await code(hana.ctx, { onBehalfOfEmploymentId: siti.employmentId }), 'the approver of a later level').toBe('notApprover');
    expect(await code(hana.ctx, { onBehalfOfEmploymentId: hana.employmentId }), 'nobody’s approver').toBe('notApprover');
    expect(await code(hana.ctx, { expectedStepIndex: 7 }), 'a step that is not open').toBe('LeaveStaleStepError');
    expect(await code(hana.ctx, { expectedStepIndex: null }), 'no step named').toBe('LeaveStaleStepError');
    expect(await written(id)).toEqual(before);
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: hana.ctx.userId }).where(eq(schema.leaveRequest.id, leaveRequestId));
    expect(await code(hana.ctx), 'they applied for the leave').toBe('submitter');
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: null }).where(eq(schema.leaveRequest.id, leaveRequestId));
    expect(await code(hana.ctx, { decision: 'rejected' }), 'a rejection asks for no reason of its own').toBe('decided');
    expect(await code(hana.ctx), 'a second time').toBe('notPending');
  });

  it('a post the page does not make: answered, and nothing is written', async () => {
    await f.levels(['direct_manager']);
    const { id } = await approvedThenCancelled(0, [f.manager], [0, 1, 2]), before = await written(id);
    for (const forged of [{ approver: 'x' }, { id: 'x' }, { decision: 'maybe' }, { expectedStep: '-1' }, { expectedStep: '9999' }] as Record<string, string>[]) {
      const said = answered(await press(f.manager, id, 'approved', { ...forged, sort: 'javascript' }));
      expect(said, JSON.stringify(forged)).toEqual({ ...('approver' in forged ? {} : { approver: f.manager.employmentId }), error: 'leaveOnBehalf.errors.invalid' });
    }
    expect(answered(await press(f.manager, id, 'approved', { approver: randomUUID() }))).toMatchObject({ error: 'leaveOnBehalf.errors.notApprover' });
    expect(await written(id)).toEqual(before);
  });
});

describe('several at once', () => {
  const stepsOfLeave = async (id: string) => (await owner.db.select().from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id)).orderBy(asc(schema.leaveApprovalStep.stepIndex))).map((s) => [s.status, s.actingMode]);
  const bulk = (items: unknown, over: Record<string, string> = {}) => {
    state.session = hana.ctx;
    return bulkDecideLeaveOnBehalfAction(post({ approver: f.manager.employmentId, decision: 'approved', sort: 'oldest', items: typeof items === 'string' ? items : JSON.stringify(items), ...over }));
  };
  const leave = (id: string) => ({ type: 'leave', id, expectedStageIndex: 0 }), cancellation = (id: string) => ({ type: 'leaveCancellation', id, expectedStageIndex: 0 });

  it('decides what it can, each on its own, and answers the rest with its reason', async () => {
    const both = CHAINS['two levels']();
    await f.levels(both.levels);
    const { id: cancelled } = await approvedThenCancelled(0, both.turns, [0, 1, 2]), waiting = await f.apply(f.nurul, 1), filed = await f.apply(f.nurul, 2), gone = await f.apply(f.nurul, 3);
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: hana.ctx.userId }).where(eq(schema.leaveRequest.id, filed));
    await decideLeave(f.manager.ctx, { leaveRequestId: gone, decision: 'approved' });
    await f.levels([f.named(siti), 'direct_manager']);
    const another = await f.apply(f.nurul, 4);
    // The same request twice is one request.
    const answer = await bulk([leave(waiting), leave(filed), cancellation(cancelled), leave(gone), leave(another), leave(waiting)]);
    expect(answered(answer)).toEqual({ approver: f.manager.employmentId, sort: 'oldest', toast: 'leaveOnBehalf.bulkApproved{"done":2}' });
    expect(answer).toMatchObject({ refreshShellApprovals: true, refused: [
      { type: 'leave', id: filed, reason: 'leaveOnBehalf.errors.submitter' }, { type: 'leave', id: gone, reason: 'leaveOnBehalf.errors.stale' }, { type: 'leave', id: another, reason: 'leaveOnBehalf.errors.notApprover' }] });
    const next = ['pending', null], done = ['approved', 'on_behalf'];
    expect([await stepsOfLeave(waiting), await stepsOfLeave(filed), await stepsOfLeave(gone), await stepsOfLeave(another)]).toEqual([[done, next], [next, next], [['approved', 'assigned'], next], [next, next]]);
    expect((await stepsOf(cancelled)).map((s) => [s.status, s.actingMode])).toEqual([done, next]);
  });

  it('a rejection needs its reason for a leave application, and none for a cancellation', async () => {
    const both = CHAINS['two levels']();
    await f.levels(both.levels);
    const { id: cancelled } = await approvedThenCancelled(0, both.turns, [0, 1, 2]), waiting = await f.apply(f.nurul, 1);
    const first = await bulk([leave(waiting), cancellation(cancelled)], { decision: 'rejected', rejectReason: ' ' });
    expect([answered(first).toast, first.refused]).toEqual(['leaveOnBehalf.bulkRejected{"done":1}', [{ type: 'leave', id: waiting, reason: 'leaveOnBehalf.errors.rejectReason' }]]);
    expect([(await requestOf(cancelled)).status, await f.status(waiting)]).toEqual(['rejected', 'pending']);
    const second = await bulk([leave(waiting)], { decision: 'rejected', rejectReason: 'Stock count' });
    expect([answered(second).toast, second.refused, await f.status(waiting)]).toEqual(['leaveOnBehalf.bulkRejected{"done":1}', undefined, 'rejected']);
    // Nothing left to decide: said as an error, and the count in the menu stays.
    const third = await bulk([leave(waiting)]);
    expect([answered(third).error, third.refreshShellApprovals, third.refused?.length]).toEqual(['leaveOnBehalf.bulkNone', false, 1]);
  });

  it('a list the page does not post decides nothing, not even its good lines', async () => {
    await f.levels(['direct_manager', f.named(siti)]);
    const waiting = await f.apply(f.nurul, 0), good = leave(waiting);
    const lists: unknown[] = ['not json', '{}', [], [good, { type: 'claim', id: randomUUID() }], [good, { type: 'leave', id: 'x' }], [good, { ...good, expectedStageIndex: 0.5 }], [good, null],
      [good, ...Array.from({ length: 400 }, () => leave(randomUUID()))]];
    for (const items of lists) expect(answered(await bulk(items)), JSON.stringify(items).slice(0, 80)).toMatchObject({ error: 'leaveOnBehalf.errors.invalid' });
    for (const over of [{ approver: 'x' }, { decision: 'pending' }] as Record<string, string>[]) expect(answered(await bulk([good], over))).toMatchObject({ error: 'leaveOnBehalf.errors.invalid' });
    expect(await stepsOfLeave(waiting)).toEqual([['pending', null], ['pending', null]]);
  });
});

describe('why the person decides for the approver', () => {
  /** The page does not post it. A page that was open when revision 2 was installed still does. */
  it.each([['is not asked: every kind of decision goes through without it', {}], ['is not read when an old page still posts it, and nothing of it is stored', { note: NOTE }]] as [string, Record<string, string>][])('%s', async (_, posted) => {
    await f.levels([f.named(f.manager)]);
    const reason = 'Stock count that week', act = { approver: f.manager.employmentId, expectedStep: '0', sort: '', ...posted };
    const whole = await f.apply(f.nurul, 0), { id: cancellation } = await approvedThenCancelled(1, [f.manager], [0, 1, 2]), ticked = await f.apply(f.nurul, 2);
    await f.dateByDate(true);
    const byDate = await f.apply(f.nurul, 3), dates = [0, 1, 2].map((n) => addDays(MON, 21 + n));
    state.session = hana.ctx;
    const said = [
      await decideLeaveOnBehalfAction(post({ ...act, id: whole, decision: 'rejected', rejectReason: reason })),
      await decideLeaveCancellationOnBehalfAction(post({ ...act, id: cancellation, decision: 'rejected' })),
      await bulkDecideLeaveOnBehalfAction(post({ ...act, decision: 'approved', items: JSON.stringify([{ type: 'leave', id: ticked, expectedStageIndex: 0 }]) })),
      await decideLeaveDatesOnBehalfAction(post({ ...act, id: byDate, decisions: JSON.stringify(dates.map((leaveDate, n) => (n ? { leaveDate, decision: 'approved' } : { leaveDate, decision: 'rejected', rejectReason: reason }))) })),
    ].map((answer) => answered(answer).toast ?? answered(answer).error);
    expect(said).toEqual(['rejectedToast', 'cancellationRejectedToast', 'bulkApproved{"done":1}', 'datesToast'].map((key) => `leaveOnBehalf.${key}`));

    const how = { actingMode: 'on_behalf', onBehalfOfEmploymentId: f.manager.employmentId }, by = { decidedByUserId: hana.ctx.userId, decidedByEmploymentId: hana.employmentId, decidedAt: expect.any(Date) };
    for (const [id, status, types] of [[whole, 'rejected', ['leave-request.rejected']], [cancellation, 'rejected', ['leave-cancellation.rejected']],
      [ticked, 'approved', ['leave-request.approved']], [byDate, 'approved', ['leave-request.approved', 'leave-request.date.decided']]] as const) {
      const steps = id === cancellation ? await stepsOf(id) : await owner.db.select().from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id));
      expect(steps, 'who, for whom and when').toMatchObject([{ status, ...how, ...by }]);
      const written = (await eventsOf(id)).filter((e) => (e.payload as Record<string, unknown>).actingMode);
      expect([...new Set(written.map((e) => e.type))], 'the decision, and the notice to the approver').toEqual(expect.arrayContaining([...types, id === cancellation ? 'leave-cancellation.on-behalf-decided' : 'leave-request.on-behalf-decided']));
      for (const { type, payload } of written) { expect(payload, type).toMatchObject(how); expect(payload, type).not.toHaveProperty('actingNote'); }
    }
    // Looked for in every table of the product; the reason of a rejection shows that the search finds what is stored.
    expect(await tablesThatHold(reason)).toEqual(expect.arrayContaining(['public.domain_event', 'public.leave_request_date']));
    expect(await tablesThatHold(NOTE)).toEqual([]);
  });

  it('a rejection still needs its own reason, for an application and for a date, also when an old page posts a note', async () => {
    await f.levels([f.named(f.manager)]);
    const whole = await f.apply(f.nurul, 0);
    await f.dateByDate(true);
    const byDate = await f.apply(f.nurul, 1), act = { approver: f.manager.employmentId, expectedStep: '0', sort: '', note: NOTE };
    state.session = hana.ctx;
    const refused = { approver: f.manager.employmentId, error: 'leaveOnBehalf.errors.rejectReason' };
    for (const rejectReason of ['', '  ']) {
      expect(answered(await decideLeaveOnBehalfAction(post({ ...act, id: whole, decision: 'rejected', rejectReason })))).toEqual(refused);
      const decisions = [0, 1, 2].map((n) => ({ leaveDate: addDays(MON, 7 + n), ...(n ? { decision: 'approved' } : { decision: 'rejected', rejectReason }) }));
      expect(answered(await decideLeaveDatesOnBehalfAction(post({ ...act, id: byDate, decisions: JSON.stringify(decisions) })))).toEqual(refused);
    }
    expect([await f.status(whole), await f.status(byDate)]).toEqual(['pending', 'pending']);
  });
});
