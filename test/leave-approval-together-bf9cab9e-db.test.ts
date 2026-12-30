/**
 * Board bf9cab9e, stage 2 (migration 10920) — A LEVEL THAT ASKS EVERYONE AT ONCE, against a real database.
 *
 *  1. THE OPEN STEPS: the same cases to the application's rule and to the database's two (test/helpers/leave-open-step-cases.ts).
 *  2. DECIDING: any order; one rejection ends it; two decisions at the same moment, held by the database until both are under
 *     way; one person's answer, for somebody named twice, for a stand-in and for HR.
 *  3. WHO SEES IT: only the people the open level still waits for. A former approver, a later level, another superior,
 *     another company and another customer get nothing, from the service and from row security.
 *  4. WITHDRAWN, EDITED, SENT AGAIN AND CANCELLED while part of the level has approved.
 *  5. EVERY READER: lists, counts, Application Status, the employee's own request, the phone, on-behalf, notices, escalation
 *     and the assistant's reviewed decision.
 *  6. WHAT EXISTS: a workflow saved before, a request submitted before, and approval date by date.
 *
 * All names are invented.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { listPendingTasks, countPendingTasks } from '../core/approvals-inbox';
import {
  cancelOwnLeave, decideLeave, decideLeaveCancellation, decideLeaveDates, decideLeaveOnBehalf, decideReviewedLeaveTx, editLeaveRequest, LeaveStaleStepError, prepareReviewedLeaveDecisionTx,
} from '../core/leave';
import { leaveApplicationStatus } from '../core/leave-application-status';
import { sweepLeaveApprovalEscalations } from '../core/leave-escalation';
import { leaveOnBehalfApprovals } from '../core/leave-on-behalf-approvals';
import { taskDetailV2 } from '../core/mobile-approvals';
import { ownLeaveRequestDetail } from '../core/mobile-leave-history';
import { ownLeaveApprovalTrails } from '../core/my-leave';
import { dispatchNotifications } from '../core/notifications';
import { listLeaveRequests, listPendingLeaveCancellations } from '../core/read';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { openLeaveSteps, type LeaveStepState } from '../lib/leave-open-steps';
import { listOutsideLeaveWaiting, outsideLeaveCancellation, outsideLeaveRequest, resubmitLeave } from '../packs/leave/service';
import { closeAll, entitledCtx, latestEventPayload, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { OPEN_STEP_CASES } from './helpers/leave-open-step-cases';
import { addDays, APPLY_ON, MON, outsideApproverFixture, TODAY, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

const NO_MODULES = { attendance: false, claims: false, performance: false, rewards: false, probation: false } as const;
const NOTHING = { requests: [], cancellations: [] };
const NOT_FOUND = 'leave request not found (or not visible)';
const REFUSED = /can decide this leave (request|cancellation)|not found|already|cannot decide/;
let f: OutsideApproverFixture;
let aina: Person, evan: Person;
beforeAll(migrateTestDb);
afterAll(closeAll);
/** Marcus is Nurul's superior; Daniel and Evan work in the other company and see nothing of Nurul; Aina is a colleague. */
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  aina = await f.hire('Aina Approver');
  evan = await f.hire('Evan Later', 'employee', 'second');
});

type Asked = Person | string;
const approver = (who: Asked) => (typeof who === 'string' ? { kind: who } : f.named(who));
/** "Everyone Needs to Approve" over these approvers: all at once, or, as a workflow saved before this stage, in order. */
const everyone = (who: Asked[], atOnce = true) => {
  const [first, ...others] = who.map((one, i) => ({ ...approver(one), source: i + 1 }));
  return { ...first, alternates: others, sequentialSources: true, mode: 'all_required', ...(atOnce ? { askTogether: true } : {}) };
};
const stepsOf = async (id: string) => (await owner.db.execute<{ asks: string; status: string; level: number | null; together: boolean | null; acting: string | null; behalf: string | null; by: string | null }>(sql`
  select coalesce(p.full_name,s.approver_kind) as asks,s.status,s.level_index as level,s.open_together as together,s.acting_mode as acting,bp.full_name as behalf,dp.full_name as by
  from leave_approval_step s left join employment e on e.id=s.approver_employment_id left join person p on p.id=e.person_id
   left join employment b on b.id=s.on_behalf_of_employment_id left join person bp on bp.id=b.person_id
   left join app_user u on u.id=s.decided_by_user_id left join person dp on dp.id=u.person_id
  where s.leave_request_id=${id}::uuid order by s.step_index`)).map((row) => ({ ...row }));
const answers = async (id: string) => (await stepsOf(id)).map((step) => `${step.asks}: ${step.status}`);
const cancellationSteps = async (id: string) => (await owner.db.select({ status: schema.leaveCancellationStep.status, level: schema.leaveCancellationStep.levelIndex, together: schema.leaveCancellationStep.openTogether })
  .from(schema.leaveCancellationStep).where(eq(schema.leaveCancellationStep.cancellationRequestId, id)).orderBy(asc(schema.leaveCancellationStep.stepIndex)));
const inbox = async (who: Person) => (await listPendingTasks(who.ctx, undefined, NO_MODULES)).filter((t) => t.kind === 'leave' || t.kind === 'leaveCancellation').map((t) => t.id);
/** Whose inbox the request is in, of these people. */
const waitsFor = async (id: string, people: Person[]) => {
  const out: string[] = [];
  for (const who of people) if ((await inbox(who)).includes(id)) out.push(who.name);
  return out;
};
const outside = async (who: Person) => {
  const { requests, cancellations } = await listOutsideLeaveWaiting(who.ctx);
  return { requests: requests.map((r) => r.id), cancellations: cancellations.map((c) => c.id) };
};
const approve = (who: Person | SessionContext, leaveRequestId: string) => decideLeave('ctx' in who ? who.ctx : who, { leaveRequestId, decision: 'approved' });
const reject = (who: Person, leaveRequestId: string) => decideLeave(who.ctx, { leaveRequestId, decision: 'rejected', rejectReason: 'Stock count that week' });
const cancelDecision = (who: Person | SessionContext, cancellationRequestId: string, decision: 'approved' | 'rejected' = 'approved') =>
  decideLeaveCancellation('ctx' in who ? who.ctx : who, { cancellationRequestId, decision });
const balance = () => ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId);
const events = async (aggregateId: string, eventType: string) =>
  (await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, aggregateId), eq(schema.domainEvent.eventType, eventType))).orderBy(asc(schema.domainEvent.sequence))).map((e) => e.payload as Record<string, unknown>);
/** Everything about the employee this login reads directly, table by table. */
const directReads = (who: Person) => withTenant(who.ctx, async (tx) => (await tx.execute<Record<string, number>>(sql`select
    (select count(*)::int from leave_request where employment_id=${f.nurul.employmentId}::uuid) as requests,
    (select count(*)::int from leave_approval_step where subject_employment_id=${f.nurul.employmentId}::uuid) as steps,
    (select count(*)::int from leave_cancellation_request where employment_id=${f.nurul.employmentId}::uuid) as cancellations,
    (select count(*)::int from leave_cancellation_step where subject_employment_id=${f.nurul.employmentId}::uuid) as "cancellationSteps",
    (select count(*)::int from leave_ledger where employment_id=${f.nurul.employmentId}::uuid) as ledger,
    (select count(*)::int from employment where id=${f.nurul.employmentId}::uuid) as employment,
    (select count(*)::int from person where id=${f.nurul.personId}::uuid) as person`))[0]!);
const SEES_NOTHING = { requests: 0, steps: 0, cancellations: 0, cancellationSteps: 0, ledger: 0, employment: 0, person: 0 };
/** Whether the database opens the decision window for this login, asked past the service. */
const windowOpens = (who: Person, id: string, task = 'leave.application') => withTenant(who.ctx, async (tx) =>
  (await tx.execute<{ opened: boolean }>(sql`select app.open_leave_decision(${task},${id}::uuid) as opened`))[0]!.opened);
/** Somebody outside the employee's company, while nothing waits for them: no list, no details, no rows, no window, no decision. */
const getsNothing = async (who: Person, id: string) => {
  expect([who.name, await inbox(who), await outside(who), await outsideLeaveRequest(who.ctx, id), await directReads(who), await windowOpens(who, id)])
    .toEqual([who.name, [], NOTHING, null, SEES_NOTHING, false]);
  await expect(approve(who, id), who.name).rejects.toThrow(NOT_FOUND);
  await expect(reject(who, id), who.name).rejects.toThrow(NOT_FOUND);
};
/** These decisions at the same moment: the row they need is held until the database says all of them are waiting for it or
 *  for each other, and only then let go. */
async function atOnce(table: 'leave_request' | 'leave_cancellation_request', id: string, ...decisions: (() => Promise<unknown>)[]) {
  let release!: () => void, inside!: () => void;
  const let_go = new Promise<void>((resolve) => { release = resolve; }), held = new Promise<void>((resolve) => { inside = resolve; });
  const holder = owner.db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from ${sql.identifier(table)} where id=${id}::uuid for update`);
    inside();
    await let_go;
  });
  await held;
  const running = Promise.allSettled(decisions.map((decide) => decide()));
  try {
    await expect.poll(async () => (await owner.db.execute<{ n: number }>(sql`select count(distinct pid)::int as n from pg_locks where not granted`))[0]!.n, { timeout: 15_000 }).toBeGreaterThanOrEqual(decisions.length);
  } finally {
    release();
    await holder;
  }
  return running;
}

describe('the open steps', () => {
  it('the application and the database’s two functions give one answer to every case', async () => {
    await f.levels(['direct_manager', 'hr_admin']);
    const id = await f.apply(f.nurul), approved = await f.apply(f.nurul, 1);
    await approve(f.manager, approved);
    await approve(f.hr, approved);
    const cancellation = await f.cancel(f.nurul, approved, [addDays(MON, 7)]);
    const ask = (fn: 'leave_open_steps' | 'leave_cancellation_open_steps', of: string) => withTenant(f.hr, async (tx) =>
      (await tx.execute<{ step_index: number }>(sql`select step_index from app.${sql.identifier(fn)}(${of}::uuid) order by step_index`)).map((row) => row.step_index));
    for (const { name, steps, open } of OPEN_STEP_CASES) {
      await owner.db.delete(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id));
      await owner.db.delete(schema.leaveCancellationStep).where(eq(schema.leaveCancellationStep.cancellationRequestId, cancellation));
      const row = (step: LeaveStepState) => ({ tenantId: f.b.tenantId, subjectEmploymentId: f.nurul.employmentId, stepIndex: step.stepIndex, approverKind: 'hr_admin',
        status: step.status as 'pending' | 'approved', levelIndex: step.levelIndex ?? null, openTogether: step.openTogether ?? null });
      if (steps.length) {
        await owner.db.insert(schema.leaveApprovalStep).values(steps.map((step) => ({ ...row(step), leaveRequestId: id })));
        await owner.db.insert(schema.leaveCancellationStep).values(steps.map((step) => ({ ...row(step), cancellationRequestId: cancellation })));
      }
      expect({ name, app: openLeaveSteps(steps).map((s) => s.stepIndex), request: await ask('leave_open_steps', id), cancellation: await ask('leave_cancellation_open_steps', cancellation) })
        .toEqual({ name, app: open, request: open, cancellation: open });
    }
  }, 60_000);
});

describe('deciding', () => {
  it.each([[0, 1, 2], [2, 1, 0], [1, 2, 0]])('any order (%i, %i, %i): everyone is asked at once, and the next level only when all have approved', async (...order) => {
    const people = [f.manager, f.daniel, aina], everybody = [...people, evan];
    await f.levels([everyone(['direct_manager', f.daniel, aina]), f.named(evan)]);
    const id = await f.apply(f.nurul), before = await balance();
    expect((await stepsOf(id)).map((s) => [s.asks, s.level, s.together])).toEqual([['direct_manager', 0, true], ['Daniel Lim', 0, true], ['Aina Approver', 0, true], ['Evan Later', 1, false]]);
    const left = new Set(people);
    for (const place of order) {
      expect(await waitsFor(id, everybody)).toEqual(people.filter((who) => left.has(who)).map((who) => who.name));
      expect(await approve(people[place]!, id)).toMatchObject({ status: 'pending' });
      left.delete(people[place]!);
      expect(before - await balance(), 'nothing is deducted yet').toBe(0);
    }
    expect(await waitsFor(id, everybody)).toEqual(['Evan Later']);
    expect(await approve(evan, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance()).toBe(3);
    expect((await events(id, 'leave-request.step.approved')).map((e) => [e.step, e.steps])).toEqual(order.map((place) => [place, undefined]));
    expect(await events(id, 'leave-request.approved')).toHaveLength(1);
    expect((await stepsOf(id)).map((s) => s.by), 'each under their own name').toEqual(['Marcus Manager', 'Daniel Lim', 'Aina Approver', 'Evan Later']);
  });

  it.each([['first', 0], ['after two approvals', 2]] as const)('one rejection ends it, %s: nobody is asked any more and nothing is deducted', async (_when, approvals) => {
    await f.levels([everyone(['direct_manager', f.daniel, aina]), 'hr_admin']);
    const id = await f.apply(f.nurul), before = await balance();
    for (const who of [f.manager, aina].slice(0, approvals)) await approve(who, id);
    expect(await reject(f.daniel, id)).toMatchObject({ status: 'rejected' });
    expect(await f.status(id)).toBe('rejected');
    const others = approvals ? 'approved' : 'pending';
    expect(await answers(id)).toEqual([`direct_manager: ${others}`, 'Daniel Lim: rejected', `Aina Approver: ${others}`, 'hr_admin: pending']);
    expect(await waitsFor(id, [f.manager, f.daniel, aina])).toEqual([]);
    for (const who of [f.manager, f.daniel, aina]) await expect(approve(who, id), who.name).rejects.toThrow(REFUSED);
    await getsNothing(f.daniel, id);
    expect(await balance()).toBe(before);
    expect([(await events(id, 'leave-request.rejected')).length, (await events(id, 'leave-request.approved')).length]).toEqual([1, 0]);
  });

  it('two approvals at the same moment both count, and the level closes once', async () => {
    await f.levels([everyone(['direct_manager', f.daniel])]);
    for (const week of [0, 1, 2]) {
      const id = await f.apply(f.nurul, week), before = await balance();
      const both = [() => approve(f.manager, id), () => approve(f.daniel, id)];
      const outcomes = await atOnce('leave_request', id, ...(week % 2 ? both.reverse() : both));
      expect(outcomes.map((o) => (o.status === 'fulfilled' ? (o.value as { status: string }).status : String(o.reason))).sort()).toEqual(['approved', 'pending']);
      expect([await f.status(id), before - await balance()]).toEqual(['approved', 3]);
      expect(await answers(id)).toEqual(['direct_manager: approved', 'Daniel Lim: approved']);
      expect([(await events(id, 'leave-request.approved')).length, (await events(id, 'leave-request.step.approved')).length]).toEqual([1, 1]);
      expect(await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.sourceRequestId, id))).toHaveLength(1);
    }
  }, 60_000);

  it('three at the same moment, before a later level: the request moves on once and is not final', async () => {
    await f.levels([everyone(['direct_manager', f.daniel, aina]), f.named(evan)]);
    const id = await f.apply(f.nurul), before = await balance();
    const outcomes = await atOnce('leave_request', id, () => approve(aina, id), () => approve(f.manager, id), () => approve(f.daniel, id));
    expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect([await f.status(id), await waitsFor(id, [f.manager, f.daniel, aina, evan]), before - await balance()]).toEqual(['pending', ['Evan Later'], 0]);
  }, 60_000);

  it('an approval and a rejection at the same moment: always rejected, whichever comes first', async () => {
    await f.levels([everyone(['direct_manager', f.daniel])]);
    const before = await balance();
    for (const week of [0, 1, 2, 3]) {
      const id = await f.apply(f.nurul, week), pair = [() => approve(f.manager, id), () => reject(f.daniel, id)];
      const outcomes = await atOnce('leave_request', id, ...(week % 2 ? [...pair].reverse() : pair));
      const [approval, rejection] = week % 2 ? [...outcomes].reverse() : outcomes;
      expect(rejection!.status, 'the rejection always counts').toBe('fulfilled');
      // First, the approval is one of two and stays on the record; second, it is told that the request has ended.
      if (approval!.status === 'rejected') expect(String(approval!.reason)).toMatch(/already rejected/);
      expect([await f.status(id), (await answers(id))[0]]).toEqual(['rejected', `direct_manager: ${approval!.status === 'fulfilled' ? 'approved' : 'pending'}`]);
      expect([(await events(id, 'leave-request.approved')).length, (await events(id, 'leave-request.rejected')).length]).toEqual([0, 1]);
    }
    expect(await balance()).toBe(before);
  }, 90_000);

  it('the same person twice at the same moment is one answer', async () => {
    await f.levels([everyone(['direct_manager', f.daniel])]);
    const id = await f.apply(f.nurul);
    const outcomes = await atOnce('leave_request', id, () => approve(f.manager, id), () => approve(f.manager, id));
    expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await answers(id)).toEqual(['direct_manager: approved', 'Daniel Lim: pending']);
  }, 60_000);

  it('somebody the level names twice decides once, for both places', async () => {
    await f.levels([everyone(['direct_manager', f.daniel, f.manager])]);
    const id = await f.apply(f.nurul);
    expect(await answers(id)).toEqual(['direct_manager: pending', 'Daniel Lim: pending', 'Marcus Manager: pending']);
    expect(await approve(f.manager, id)).toMatchObject({ status: 'pending' });
    expect(await answers(id)).toEqual(['direct_manager: approved', 'Daniel Lim: pending', 'Marcus Manager: approved']);
    expect(await events(id, 'leave-request.step.approved')).toEqual([expect.objectContaining({ step: 0, steps: [0, 2] })]);
    expect(await waitsFor(id, [f.manager, f.daniel])).toEqual(['Daniel Lim']);
    await expect(approve(f.manager, id)).rejects.toThrow(REFUSED);
    expect(await approve(f.daniel, id)).toMatchObject({ status: 'approved' });
  });

  it('a stand-in for one of several answers for that one', async () => {
    const sara = await f.hire('Sara Standin');
    await f.coverFor(f.manager, sara);
    await f.levels([everyone(['direct_manager', f.daniel, aina])]);
    const id = await f.apply(f.nurul);
    expect(await waitsFor(id, [f.manager, f.daniel, aina, sara])).toEqual(['Marcus Manager', 'Daniel Lim', 'Aina Approver', 'Sara Standin']);
    expect(await approve(sara, id)).toMatchObject({ status: 'pending' });
    expect((await stepsOf(id)).map((s) => [s.status, s.acting, s.by])).toEqual([['approved', 'delegate', 'Sara Standin'], ['pending', null, null], ['pending', null, null]]);
    expect(await waitsFor(id, [f.manager, f.daniel, aina, sara]), 'the person covered is not asked again').toEqual(['Daniel Lim', 'Aina Approver']);
    for (const who of [sara, f.manager]) await expect(approve(who, id), who.name).rejects.toThrow(REFUSED);
  });

  it('an approver who also stands in for another one is asked twice, and each answer counts for one person', async () => {
    const sara = await f.hire('Sara Standin');
    await f.coverFor(f.manager, sara);
    await f.levels([everyone(['direct_manager', f.daniel, sara])]);
    const id = await f.apply(f.nurul);
    expect(await approve(sara, id)).toMatchObject({ status: 'pending' });
    expect((await stepsOf(id)).map((s) => [s.asks, s.status, s.acting]), 'their own first').toEqual([['direct_manager', 'pending', null], ['Daniel Lim', 'pending', null], ['Sara Standin', 'approved', 'assigned']]);
    expect(await waitsFor(id, [f.manager, sara]), 'and still asked for the person they cover').toEqual(['Marcus Manager', 'Sara Standin']);
    expect(await approve(sara, id)).toMatchObject({ status: 'pending' });
    expect((await stepsOf(id)).map((s) => [s.status, s.acting])).toEqual([['approved', 'delegate'], ['pending', null], ['approved', 'assigned']]);
    expect(await waitsFor(id, [f.manager, sara])).toEqual([]);
    expect(await approve(f.daniel, id)).toMatchObject({ status: 'approved' });
  });

  it('somebody who stands in for two approvers answers for one of them at a time', async () => {
    const sara = await f.hire('Sara Standin'), devi = await f.hire('Devi Head');
    await owner.db.update(schema.department).set({ headEmploymentId: devi.employmentId }).where(eq(schema.department.id, f.b.deptA));
    await f.coverFor(f.manager, sara);
    await f.coverFor(devi, sara);
    await f.levels([everyone(['direct_manager', 'department_head'])]);
    const id = await f.apply(f.nurul);
    expect(await approve(sara, id)).toMatchObject({ status: 'pending' });
    expect(await answers(id)).toEqual(['direct_manager: approved', 'department_head: pending']);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
    expect((await stepsOf(id)).map((s) => [s.asks, s.acting, s.by])).toEqual([['direct_manager', 'delegate', 'Sara Standin'], ['department_head', 'delegate', 'Sara Standin']]);
  });

  it('HR can answer for an approver who is away, one at a time, and one decision never clears the level', async () => {
    await f.levels([everyone(['direct_manager', f.daniel])]);
    const id = await f.apply(f.nurul), before = await balance();
    expect(await approve(f.hr, id)).toMatchObject({ status: 'pending' });
    expect(await answers(id)).toEqual(['direct_manager: approved', 'Daniel Lim: pending']);
    expect(await approve(f.hr, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance()).toBe(3);
  });

  it('the applicant, named in the level, never approves their own request: that place waits for HR', async () => {
    await f.levels([everyone(['direct_manager', f.nurul])]);
    const id = await f.apply(f.nurul);
    expect(await waitsFor(id, [f.nurul, f.manager])).toEqual(['Marcus Manager']);
    await expect(approve(f.nurul, id)).rejects.toThrow('You cannot decide your own leave request');
    expect(await approve(f.manager, id)).toMatchObject({ status: 'pending' });
    expect(await approve(f.hr, id)).toMatchObject({ status: 'approved' });
  });

  it('the step somebody was shown: theirs stays current while the others decide, and another’s is refused', async () => {
    await f.levels([everyone([f.daniel, 'direct_manager', aina])]);
    const id = await f.apply(f.nurul);
    const as = (who: Person, expectedStepIndex: number | null) => decideLeave(who.ctx, { leaveRequestId: id, decision: 'approved', expectedStepIndex });
    for (const wrong of [0, 2, 3, null]) await expect(as(f.manager, wrong), String(wrong)).rejects.toThrow(LeaveStaleStepError);
    await approve(f.daniel, id);
    expect(await as(f.manager, 1)).toMatchObject({ status: 'pending' });
    await expect(as(aina, 0), 'somebody’s who has decided').rejects.toThrow(LeaveStaleStepError);
    expect(await as(aina, 2)).toMatchObject({ status: 'approved' });
  });
});

describe('who sees the request', () => {
  it('an approver in another company: the approved fields while the level waits for them, nothing before and nothing after', async () => {
    const dewi = await f.hire('Dewi Outside', 'employee', 'second'), stranger = await f.hire('Stella Stranger', 'employee', 'second');
    await f.levels([everyone(['direct_manager', f.daniel, dewi]), f.named(evan)]);
    const id = await f.apply(f.nurul), foreign = await f.hire('Fiona Foreign', 'employee', 'first', await seedBase());
    for (const who of [evan, stranger, foreign]) await getsNothing(who, id);
    for (const [who, stepIndex] of [[f.daniel, 1], [dewi, 2]] as const) {
      expect([await inbox(who), await outside(who), await directReads(who)]).toEqual([[id], { requests: [id], cancellations: [] }, SEES_NOTHING]);
      expect(await outsideLeaveRequest(who.ctx, id)).toMatchObject({ id, employee: 'Nurul Aina', currentStepIndex: stepIndex, stepCount: 4, openLevel: { approved: 0, total: 3 } });
    }
    await approve(f.daniel, id);
    // The level is still open, but no longer for Daniel: a former approver.
    await getsNothing(f.daniel, id);
    await getsNothing(evan, id);
    expect(await outsideLeaveRequest(dewi.ctx, id)).toMatchObject({ currentStepIndex: 2, openLevel: { approved: 1, total: 3 } });
    await approve(dewi, id);
    await approve(f.manager, id);
    for (const who of [f.daniel, dewi, stranger, foreign]) await getsNothing(who, id);
    const alone = await outsideLeaveRequest(evan.ctx, id);
    expect(alone).toMatchObject({ currentStepIndex: 3, stepCount: 4 });
    expect(alone, 'asked alone: nothing about a level').not.toHaveProperty('openLevel');
    await approve(evan, id);
    for (const who of [f.daniel, dewi, evan]) await getsNothing(who, id);
  });

  it('superiors: exactly the levels the open level names, and a former one loses it at once', async () => {
    const line = [f.manager];
    for (const name of ['Bella Second', 'Chan Third', 'Devi Fourth']) { const next = await f.hire(name, 'employee', 'second'); await f.line(line.at(-1)!, next); line.push(next); }
    const [, second, third, fourth] = line as [Person, Person, Person, Person];
    await f.levels([everyone(['direct_manager', 'third_level_manager']), 'fourth_level_manager']);
    const id = await f.apply(f.nurul);
    await getsNothing(second, id);
    await getsNothing(fourth, id);
    expect(await outside(third)).toEqual({ requests: [id], cancellations: [] });
    // HR corrects the reporting line: Gita is the third person above Nurul from now on.
    const gita = await f.hire('Gita New', 'employee', 'second'), up = and(eq(schema.reportingLine.lineType, 'administrative'), eq(schema.reportingLine.subordinateEmploymentId, second.employmentId));
    await owner.db.update(schema.reportingLine).set({ supersededAt: new Date() }).where(up);
    await f.line(second, gita);
    await getsNothing(third, id);
    expect(await outside(gita)).toEqual({ requests: [id], cancellations: [] });
    expect(await approve(gita, id)).toMatchObject({ status: 'pending' });
    await getsNothing(gita, id);
    expect(await approve(f.manager, id)).toMatchObject({ status: 'pending' });
    // Nobody is the fourth person above Nurul after the correction: HR decides, and the earlier fourth sees nothing.
    await getsNothing(fourth, id);
    expect(await approve(f.hr, id)).toMatchObject({ status: 'approved' });
  });

  it('an AI agent under an approver’s login gets no turn', async () => {
    await f.levels([everyone(['direct_manager', f.daniel])]);
    const id = await f.apply(f.nurul);
    const listed = (agent: boolean) => withTenant(f.daniel.ctx, async (tx) => {
      if (agent) await tx.execute(sql`select set_config('app.ai_agent_acting','{"v":1}',true)`);
      return (await tx.execute<{ id: string }>(sql`select id from app.leave_waiting_outside('leave.application')`)).map((row) => row.id);
    });
    expect([await listed(false), await listed(true)]).toEqual([[id], []]);
  });
});

describe('while part of the level has approved', () => {
  beforeEach(async () => { await f.levels([everyone(['direct_manager', f.daniel, aina])]); });

  it('withdrawn: nobody is asked any more, and nothing was deducted', async () => {
    const id = await f.apply(f.nurul), before = await balance();
    await approve(f.daniel, id);
    await cancelOwnLeave(f.nurul.ctx, { leaveRequestId: id });
    expect([await f.status(id), await waitsFor(id, [f.manager, f.daniel, aina]), await balance()]).toEqual(['cancelled', [], before]);
    await getsNothing(f.daniel, id);
    await expect(approve(aina, id)).rejects.toThrow(REFUSED);
  });

  it('edited: everyone is asked again, by the workflow of that day', async () => {
    const id = await f.apply(f.nurul);
    await approve(f.daniel, id);
    const edit = () => editLeaveRequest(f.nurul.ctx, { leaveRequestId: id, leaveTypeId: f.b.annualLeaveTypeId, startDate: addDays(MON, 7), endDate: addDays(MON, 8), reason: 'A day less', today: APPLY_ON });
    await edit();
    expect(await answers(id)).toEqual(['direct_manager: pending', 'Daniel Lim: pending', 'Aina Approver: pending']);
    expect(await waitsFor(id, [f.manager, f.daniel, aina])).toEqual(['Marcus Manager', 'Daniel Lim', 'Aina Approver']);
    await f.levels([everyone(['direct_manager', f.daniel], false)]);
    await edit();
    expect((await stepsOf(id)).map((s) => [s.asks, s.together])).toEqual([['direct_manager', false], ['Daniel Lim', false]]);
    expect(await waitsFor(id, [f.manager, f.daniel, aina])).toEqual(['Marcus Manager']);
  });

  it('rejected and sent again: a new request that asks everyone', async () => {
    const original = await f.apply(f.nurul);
    await approve(aina, original);
    await reject(f.manager, original);
    const again = (await resubmitLeave(f.nurul.ctx, { originalId: original, leaveTypeId: f.b.annualLeaveTypeId, startDate: MON, endDate: addDays(MON, 2), reason: 'Once more', attachment: 'none', today: APPLY_ON })).leaveRequestId;
    expect(await answers(again)).toEqual(['direct_manager: pending', 'Daniel Lim: pending', 'Aina Approver: pending']);
    expect(await waitsFor(again, [f.manager, f.daniel, aina])).toEqual(['Marcus Manager', 'Daniel Lim', 'Aina Approver']);
    expect(await waitsFor(original, [f.manager, f.daniel, aina])).toEqual([]);
  });
});

describe('a cancellation of approved leave', () => {
  const approvedLeave = async (week = 0) => {
    const id = await f.apply(f.nurul, week);
    for (const who of [f.manager, f.daniel, aina]) await approve(who, id);
    expect(await f.status(id)).toBe('approved');
    return id;
  };
  beforeEach(async () => { await f.levels([everyone(['direct_manager', f.daniel, aina])]); });

  it('asks the same people at once, in any order, and gives the day back once', async () => {
    const id = await approvedLeave(), before = await balance(), cancellation = await f.cancel(f.nurul, id, [MON]);
    expect(await cancellationSteps(cancellation)).toEqual([0, 1, 2].map(() => ({ status: 'pending', level: 0, together: true })));
    expect(await waitsFor(cancellation, [f.manager, f.daniel, aina])).toEqual(['Marcus Manager', 'Daniel Lim', 'Aina Approver']);
    expect(await outsideLeaveCancellation(f.daniel.ctx, cancellation)).toMatchObject({ currentStepIndex: 1, stepCount: 3, openLevel: { approved: 0, total: 3 } });
    expect(await cancelDecision(f.daniel, cancellation)).toMatchObject({ status: 'pending' });
    expect([await outside(f.daniel), await outsideLeaveCancellation(f.daniel.ctx, cancellation), await directReads(f.daniel), await windowOpens(f.daniel, cancellation, 'leave.cancellation')])
      .toEqual([NOTHING, null, SEES_NOTHING, false]);
    await expect(cancelDecision(f.daniel, cancellation)).rejects.toThrow(/not found/);
    // The list of HR and of an approver who can see the employee counts the answers.
    expect((await listPendingLeaveCancellations(f.hr)).find((c) => c.id === cancellation)).toMatchObject({ openLevel: { approved: 1, total: 3 }, stepCount: 3 });
    const outcomes = await atOnce('leave_cancellation_request', cancellation, () => cancelDecision(aina, cancellation), () => cancelDecision(f.manager, cancellation));
    expect(outcomes.map((o) => (o.status === 'fulfilled' ? (o.value as { status: string }).status : String(o.reason))).sort()).toEqual(['approved', 'pending']);
    expect(await balance() - before).toBe(1);
  }, 60_000);

  it('one refusal ends it, and the leave stays approved', async () => {
    const id = await approvedLeave(), before = await balance(), cancellation = await f.cancel(f.nurul, id, [MON]);
    await cancelDecision(aina, cancellation);
    expect(await cancelDecision(f.daniel, cancellation, 'rejected')).toMatchObject({ status: 'rejected' });
    expect([await f.status(id), await waitsFor(cancellation, [f.manager, f.daniel, aina]), await balance()]).toEqual(['approved', [], before]);
    await expect(cancelDecision(f.manager, cancellation)).rejects.toThrow(/already/);
  });

  it('leave approved one after another is cancelled one after another, whatever the workflow says now', async () => {
    await f.levels([everyone(['direct_manager', f.daniel, aina], false)]);
    const id = await approvedLeave(), cancellation = await f.cancel(f.nurul, id, [MON]);
    expect(await waitsFor(cancellation, [f.manager, f.daniel, aina])).toEqual(['Marcus Manager']);
    await cancelDecision(f.manager, cancellation);
    expect(await waitsFor(cancellation, [f.manager, f.daniel, aina])).toEqual(['Daniel Lim']);
  });

  it('the notice of a request reaches each approver of the first level, once, and nobody again when one decides', async () => {
    await setModule(f.b.tenantId, 'notifications', 'active');
    await owner.db.update(schema.leaveType).set({ cancelNotify: true }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    const id = await approvedLeave(), cancellation = await f.cancel(f.nurul, id, [MON]);
    const told = async () => {
      await dispatchNotifications(await entitledCtx(f.b));
      const rows = await owner.db.select({ to: schema.notification.recipientEmploymentId }).from(schema.notification).where(eq(schema.notification.kind, 'leave.cancellation-requested'));
      return rows.map((row) => String(row.to)).sort();
    };
    const approvers = [f.manager, f.daniel, aina].map((who) => who.employmentId).sort();
    expect((await told()).filter((to) => approvers.includes(to))).toEqual(approvers);
    await cancelDecision(f.daniel, cancellation);
    expect((await told()).filter((to) => approvers.includes(to))).toEqual(approvers);
  });
});

describe('every reader', () => {
  it('lists, counts, Application Status and the employee’s own request say the same', async () => {
    await f.levels([everyone([f.daniel, 'direct_manager', 'hr_admin']), f.named(evan)]);
    const id = await f.apply(f.nurul);
    const listed = async () => (await listLeaveRequests(f.hr, undefined, 10, { status: 'pending', requestId: id }))[0]!;
    expect(await listed()).toMatchObject({ stepCount: 4, currentStepIndex: 0, openLevel: { approved: 0, total: 3 }, openStepKinds: ['specific_employee', 'direct_manager', 'hr_admin'] });
    expect(await countPendingTasks(f.manager.ctx, undefined, NO_MODULES)).toBe(1);
    // With the employment they decide from, as every screen sends it: the employee reads the name of the one who decided from it.
    await decideLeave(f.daniel.ctx, { leaveRequestId: id, decision: 'approved', deciderEmploymentId: f.daniel.employmentId });
    expect(await listed()).toMatchObject({ stepCount: 4, currentStepIndex: 1, openLevel: { approved: 1, total: 3 }, openStepKinds: ['direct_manager', 'hr_admin'] });

    const status = (params: Record<string, string>) => leaveApplicationStatus(f.hr, [f.b.companyId], parseApplicationStatusQuery(params), 'en');
    const { rows } = await status({});
    expect(rows.map((r) => [r.id, r.approvedLevels, r.levels, r.approvers.map((a) => a.name)])).toEqual([[id, 1, 4, ['Marcus Manager', null]]]);
    const found = async (approver: string) => (await status({ approver })).rows.map((r) => r.id);
    expect([await found(f.manager.employmentId), await found('role:hr_admin'), await found(f.daniel.employmentId), await found(evan.employmentId)]).toEqual([[id], [id], [], []]);

    const trail = (await ownLeaveApprovalTrails(f.nurul.ctx, [id])).get(id)!;
    expect(trail.steps.map((s) => [s.decidedByName ?? s.approverName ?? s.kind, s.status, s.levelIndex, s.openTogether])).toEqual([
      ['Daniel Lim', 'approved', 0, true], ['Marcus Manager', 'pending', 0, true], ['hr_admin', 'pending', 0, true], ['Evan Later', 'pending', undefined, undefined]]);
    const phone = await ownLeaveRequestDetail(f.nurul.ctx, f.nurul.employmentId, id, (key: string) => key);
    expect(phone).toMatchObject({ outcome: 'found', request: { approvals: [{ level: 1, status: 'waiting' }, { level: 2, status: 'not_reached', names: ['Evan Later'] }] } });
    expect((phone as { request: { approvals: { names: string[] }[] } }).request.approvals[0]!.names[0], 'who has not decided').toBe('Marcus Manager');
  });

  it('a decision without an employment leaves no empty name and no error, for the employee, the phone and HR', async () => {
    await f.levels([everyone([f.daniel, 'hr_admin'])]);
    const id = await f.apply(f.nurul);
    const web = async () => (await ownLeaveApprovalTrails(f.nurul.ctx, [id])).get(id)!;
    const phone = async () => {
      const detail = await ownLeaveRequestDetail(f.nurul.ctx, f.nurul.employmentId, id, (key: string) => key);
      return detail.outcome === 'found' ? detail.request.approvals : detail.outcome;
    };
    await decideLeave(f.daniel.ctx, { leaveRequestId: id, decision: 'approved', deciderEmploymentId: f.daniel.employmentId });
    // Only HR is left: the phone's own label says so, and the name does not repeat it.
    expect(await phone()).toMatchObject([{ level: 1, status: 'waiting', kindLabel: 'hr', names: [] }]);
    // The administrator's login of this fixture has no employment, so there is none to send.
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    expect(await f.status(id)).toBe('approved');
    const seen = await web();
    expect(seen.steps.map((s) => [s.kind, s.status, s.decidedByName, s.decidedAt !== null])).toEqual([['specific_employee', 'approved', 'Daniel Lim', true], ['hr_admin', 'approved', null, true]]);
    expect(seen.decidedByName).toBeNull();
    expect(await phone()).toMatchObject([{ level: 1, status: 'approved', kindLabel: null, names: ['Daniel Lim', 'hr'], decidedAt: expect.any(String) }]);
    // HR's page names the login when the login has a name, and otherwise says the approver type alone: never an empty name.
    const { details } = await leaveApplicationStatus(f.hr, [f.b.companyId], parseApplicationStatusQuery({ status: 'all', request: id }), 'en');
    expect(details!.approval.map((l) => [l.kind, l.status, l.decidedByName === null || l.decidedByName.trim().length > 0, l.decidedAt !== null])).toEqual([['specific_employee', 'approved', true, true], ['hr_admin', 'approved', true, true]]);
    expect(details!.approval[0]!.decidedByName).toBe('Daniel Lim');
  });

  it('the phone gives each approver their own step', async () => {
    await f.levels([everyone([f.daniel, 'direct_manager', aina])]);
    const id = await f.apply(f.nurul);
    const shown = async (who: Person) => {
      const seen = await taskDetailV2(who.ctx, 'leave', id, 'en');
      return seen.outcome === 'found' ? (seen.task as { expected: unknown }).expected : seen.outcome;
    };
    expect([await shown(f.daniel), await shown(f.manager), await shown(aina)]).toEqual([{ stepIndex: 0 }, { stepIndex: 1 }, { stepIndex: 2 }]);
    await approve(f.manager, id);
    expect([await shown(f.daniel), await shown(f.manager), await shown(aina)]).toEqual([{ stepIndex: 0 }, 'refused', { stepIndex: 2 }]);
  });

  it('Approve on Behalf: each approver’s queue while the level waits for them, and the decision is for that one', async () => {
    const hana = await f.hire('Hana Resources', 'hr_admin');
    await f.levels([everyone(['direct_manager', f.daniel])]);
    const id = await f.apply(f.nurul);
    const queue = async (who: Person) => {
      const waiting = await leaveOnBehalfApprovals(hana.ctx, who.employmentId);
      if (!waiting || waiting === 'notAllowed') throw new Error('no queue');
      return waiting.requests.map((r) => [r.id, r.turn.stepIndex]);
    };
    expect([await queue(f.manager), await queue(f.daniel)]).toEqual([[[id, 0]], [[id, 1]]]);
    const behalf = (who: Person, expectedStepIndex: number) => decideLeaveOnBehalf(hana.ctx, { leaveRequestId: id, onBehalfOfEmploymentId: who.employmentId, decision: 'approved', note: 'Away this week', expectedStepIndex });
    await expect(behalf(evan, 1)).rejects.toMatchObject({ code: 'notApprover' });
    expect(await behalf(f.daniel, 1)).toMatchObject({ status: 'pending' });
    expect((await stepsOf(id)).map((s) => [s.status, s.acting, s.behalf])).toEqual([['pending', null, null], ['approved', 'on_behalf', 'Daniel Lim']]);
    expect([await queue(f.manager), await queue(f.daniel)]).toEqual([[[id, 0]], []]);
    await expect(behalf(f.daniel, 1)).rejects.toThrow();
    expect(await behalf(f.manager, 0)).toMatchObject({ status: 'approved' });
  });

  it('escalation: each open step is late on its own, once, and goes to the next level', async () => {
    await owner.db.update(schema.company).set({ escalationEnabled: true, escalateAfterDays: 3, escalationTarget: 'next_level', escalationUpdatedAt: new Date('2020-01-01T00:00:00Z') }).where(eq(schema.company.id, f.b.companyId));
    await f.levels([everyone(['direct_manager', f.daniel, aina]), f.named(evan)]);
    const [id, partly] = [await f.apply(f.nurul), await f.apply(f.nurul, 1)];
    await approve(aina, partly);
    await owner.db.update(schema.leaveRequest).set({ createdAt: new Date(`${addDays(TODAY, -21)}T04:00:00Z`) });
    const sweep = () => sweepLeaveApprovalEscalations(f.hr, { today: TODAY });
    expect((await sweep()).escalated).toBe(5);
    const chased = async (request: string) => (await events(request, 'leave-request.escalation-due')).map((e) => [e.stepIndex, e.targetKind, e.targetEmploymentId]).sort();
    expect(await chased(id)).toEqual([0, 1, 2].map((step) => [step, 'specific_employee', evan.employmentId]));
    expect(await chased(partly), 'Aina has answered; the other two are as late as before').toEqual([0, 1].map((step) => [step, 'specific_employee', evan.employmentId]));
    await approve(f.manager, id);
    expect((await sweep()).escalated, 'never twice').toBe(0);
  });

  it('the assistant’s reviewed decision names the person’s own step, and records that one', async () => {
    await f.levels([everyone(['direct_manager', aina, 'hr_admin'])]);
    const id = await f.apply(f.nurul), before = await balance();
    const [first] = await owner.db.select({ id: schema.leaveApprovalStep.id }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
    const decide = (ctx: SessionContext) => withTenant(ctx, async (tx) => {
      const review = await prepareReviewedLeaveDecisionTx(tx, ctx, { leaveRequestId: id, decision: 'approved', rejectReason: null });
      const done = await decideReviewedLeaveTx(tx, ctx, { leaveRequestId: id, currentStepId: review.currentStepId, decision: 'approved', rejectReason: null }, review.reviewedDigest);
      return [review.stepIndex, review.outcome, done.stepIndex, done.currentStatus];
    });
    // HR's own place comes before the ones HR could clear for somebody else.
    expect(await decide(f.hr)).toEqual([2, 'step_decision_if_confirmed', 2, 'pending']);
    // Somebody else's step cannot be named: it is not the one this person's decision closes.
    const hers = { leaveRequestId: id, currentStepId: (await owner.db.select({ id: schema.leaveApprovalStep.id }).from(schema.leaveApprovalStep)
      .where(and(eq(schema.leaveApprovalStep.leaveRequestId, id), eq(schema.leaveApprovalStep.stepIndex, 1))))[0]!.id, decision: 'approved' as const, rejectReason: null };
    await expect(withTenant(f.manager.ctx, (tx) => prepareReviewedLeaveDecisionTx(tx, f.manager.ctx, hers))).rejects.toThrow('Leave decision source changed');
    await approve(aina, id);
    const last = await withTenant(f.manager.ctx, (tx) => prepareReviewedLeaveDecisionTx(tx, f.manager.ctx, { leaveRequestId: id, decision: 'approved', rejectReason: null }));
    expect([last.currentStepId, last.outcome]).toEqual([first!.id, 'approval_if_native_checks_pass']);
    expect(await decide(f.manager.ctx)).toEqual([0, 'approval_if_native_checks_pass', 0, 'approved']);
    expect(before - await balance()).toBe(3);
  });
});

describe('what exists stays as it is', () => {
  it('a workflow saved before asks one after another, and its stored bytes are the ones it was given', async () => {
    const before = everyone(['direct_manager', f.daniel, aina], false);
    await f.levels([before]);
    const [saved] = await owner.db.execute<{ levels: string }>(sql`select levels::text as levels from leave_approval_template order by created_at desc limit 1`);
    expect(saved!.levels).not.toContain('askTogether');
    const id = await f.apply(f.nurul), people = [f.manager, f.daniel, aina];
    expect((await stepsOf(id)).map((s) => [s.level, s.together])).toEqual([[0, false], [0, false], [0, false]]);
    for (const [n, who] of people.entries()) {
      expect(await waitsFor(id, people)).toEqual([who.name]);
      for (const other of people.slice(n + 1)) await expect(approve(other, id), other.name).rejects.toThrow(REFUSED);
      await approve(who, id);
    }
    expect(await f.status(id)).toBe('approved');
    expect((await listLeaveRequests(f.hr, undefined, 10, { requestId: id }))[0]).toMatchObject({ openLevel: null });
  });

  it('a request submitted before the migration, or by the previous build, has neither fact and is asked one at a time', async () => {
    await f.levels([everyone(['direct_manager', f.daniel, aina])]);
    const id = await f.apply(f.nurul), people = [f.manager, f.daniel, aina];
    await owner.db.update(schema.leaveApprovalStep).set({ levelIndex: null, openTogether: null }).where(eq(schema.leaveApprovalStep.leaveRequestId, id));
    expect(await waitsFor(id, people)).toEqual(['Marcus Manager']);
    await getsNothing(f.daniel, id);
    await approve(f.manager, id);
    expect(await waitsFor(id, people)).toEqual(['Daniel Lim']);
    const event = await latestEventPayload(f.b.tenantId, id, 'leave-request.step.approved');
    expect([event!.step, 'steps' in event!]).toEqual([0, false]);
  });

  it('the previous build, whose rule is the lowest pending step, never finishes a request that waits for somebody', () => {
    for (const { name, steps } of OPEN_STEP_CASES) {
      const lowest = steps.find((s) => s.status === 'pending');
      if (!lowest) continue;
      expect(openLeaveSteps(steps), name).toContain(lowest);
      const final = !steps.some((s) => s.stepIndex > lowest.stepIndex && s.status === 'pending');
      expect(final, name).toBe(steps.filter((s) => s.status === 'pending').length === 1);
    }
  });

  it('date by date stays for a single approver: a level that needs everyone is decided whole', async () => {
    await f.dateByDate(true);
    const dates = (id: string) => owner.db.select({ on: schema.leaveRequestDate.leaveDate }).from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id));
    await f.levels([everyone(['direct_manager', f.daniel])]);
    const whole = await f.apply(f.nurul);
    expect(await dates(whole)).toEqual([]);
    await expect(decideLeaveDates(f.manager.ctx, { leaveRequestId: whole, decisions: [{ leaveDate: MON, decision: 'approved' }] })).rejects.toThrow();
    expect(await answers(whole)).toEqual(['direct_manager: pending', 'Daniel Lim: pending']);
    await f.levels([f.named(f.daniel)]);
    expect(await dates(await f.apply(f.nurul, 1)), 'one named approver').toHaveLength(3);
  });

  it('a level that needs everyone and is left with one approver after the others were skipped is one step', async () => {
    await f.levels([everyone(['department_head', 'direct_manager']), f.named(evan)]);
    const id = await f.apply(f.nurul);
    expect((await stepsOf(id)).map((s) => [s.asks, s.level, s.together])).toEqual([['direct_manager', 0, true], ['Evan Later', 1, false]]);
    expect((await listLeaveRequests(f.hr, undefined, 10, { status: 'pending', requestId: id }))[0]).toMatchObject({ openLevel: null, stepCount: 2 });
    await approve(f.manager, id);
    expect(await waitsFor(id, [f.manager, evan])).toEqual(['Evan Later']);
    expect(await approve(evan, id)).toMatchObject({ status: 'approved' });
    // The same for an approver outside the reporting line, whose card is read another way.
    await f.levels([everyone(['department_head', f.daniel]), f.named(evan)]);
    const outside = await outsideLeaveRequest(f.daniel.ctx, await f.apply(f.nurul, 1));
    expect(outside).toMatchObject({ currentStepIndex: 0, stepCount: 2 });
    expect(outside).not.toHaveProperty('openLevel');
  });
});
