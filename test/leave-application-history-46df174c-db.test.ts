/**
 * Board 46df174c — what HR decides on Leave > HR > Application History, against a real database (core/leave-application-decisions.ts).
 *
 *  1. ONE LEVEL AT A TIME: the first approval of two leaves "1 of 2", the second approves. HR in the superior's turn is recorded as an
 *     administrator deciding for that person. A level that asks everybody at once: one decision closes one person's step.
 *  2. EACH ON ITS OWN: in one selection the balance, the payroll run, somebody else's decision and the date-by-date rule refuse
 *     their own request and nothing else.
 *  3. WHO MAY NOT: their own leave (also a Super Admin), leave they applied for, another company, another customer, an HR role of one
 *     company, ids that are made up or sent twice, a list that is empty or too long, no reason.
 *  4. TOGETHER AND CUT SHORT: two administrators at once, and access that ends while a selection is being decided.
 *  5. BESIDE A LEAVE SETTINGS SAVE: a decision that meets one is tried again by itself, and everything is asked again: the step, and
 *     who is asking.
 *  6. THE SAME DECISION AS IN APPROVALS: the same records and the same events, so the same notices.
 *
 * What the screen offers (`turn`) is compared with what the decision then does. The fictional group is
 * test/helpers/outside-approver-fixture.ts. Row security is not mocked. The four server actions, what they read and how long they take
 * are test/leave-application-history-cost-46df174c-db.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionContext, Tx } from '../db/client';
import * as schema from '../db/schema';
import { setCompensation } from '../core/comp';
import { decideLeave, InsufficientLeaveBalanceError, LeaveCancellationPeriodClosedError, LeaveDecidedByDateError, LeaveStaleStepError, MissingRejectReasonError, requestLeave } from '../core/leave';
import {
  decideLeaveApplication, decideLeaveApplicationCancellation, decideLeaveApplicationDates, decideLeaveApplicationSelection,
  LEAVE_APPLICATION_REASON_MAX, LEAVE_APPLICATION_SELECTION_MAX, LeaveApplicationDecisionError, type LeaveApplicationOutcome,
} from '../core/leave-application-decisions';
import { leaveApplicationStatus } from '../core/leave-application-status';
import { lockLeaveDependencyConfigurationTx } from '../core/leave-dependency-lock';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import { LeavePayrollBusyError, listPayrollLeaveExceptions } from '../core/payroll-leave';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { adminCtx, closeAll, ledgerBalance, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { holdLock } from './helpers/leave-settings-turn';
import { addDays, MON, outsideApproverFixture, TODAY, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let f: OutsideApproverFixture, hana: Person, siti: Person, scope: string[];
beforeAll(migrateTestDb);
afterAll(closeAll);
/** Marcus is the superior of Nurul and Siti; Hana is HR of both companies and nobody's superior. */
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  hana = await f.hire('Hana Resources', 'hr_admin');
  siti = await f.hire('Siti Contoh');
  await f.line(siti, f.manager);
  scope = [f.b.companyId, f.secondCompanyId];
});

const screen = (query: Record<string, string> = {}, ctx: SessionContext = hana.ctx, companies = scope) => leaveApplicationStatus(ctx, companies, parseApplicationStatusQuery(query), 'en');
/** One row of the list as this administrator sees it, or undefined. */
const rowOf = async (id: string, ctx?: SessionContext, query: Record<string, string> = {}) => (await screen(query, ctx)).rows.find((r) => r.id === id);
/** The requests as the page would send them: each with the step it shows. */
const ticked = async (ids: string[], ctx?: SessionContext) => {
  const { rows } = await screen({}, ctx);
  return ids.map((id) => {
    const row = rows.find((r) => r.id === id);
    if (!row?.turn) throw new Error(`${id} is not listed as pending`);
    return { id, expectedStepIndex: row.turn.stepIndex };
  });
};
const select = (items: { id: string; expectedStepIndex: number | null }[], over: Partial<Parameters<typeof decideLeaveApplicationSelection>[2]> = {}, ctx = hana.ctx, companies = scope) =>
  decideLeaveApplicationSelection(ctx, companies, { items, decision: 'approved', ...over });
/** An outcome in a word: what became of it, the next approver, or the refusal. */
const word = (o: LeaveApplicationOutcome) => o.status === 'pending' ? `pending: ${o.next}` : o.status !== 'failed' ? o.status
  : o.error instanceof LeaveApplicationDecisionError ? o.error.code : (o.error as Error).name;
const words = (outcomes: LeaveApplicationOutcome[]) => outcomes.map(word);
const steps = async (id: string) => (await owner.db.execute<{ asks: string; status: string; mode: string | null; behalf: string | null; by: string | null }>(sql`
  select coalesce(p.full_name,s.approver_kind) as asks,s.status,s.acting_mode as mode,bp.full_name as behalf,dp.full_name as by
  from leave_approval_step s left join employment e on e.id=s.approver_employment_id left join person p on p.id=e.person_id
   left join employment b on b.id=s.on_behalf_of_employment_id left join person bp on bp.id=b.person_id
   left join app_user u on u.id=s.decided_by_user_id left join person dp on dp.id=u.person_id
  where s.leave_request_id=${id}::uuid order by s.step_index`)).map((s) => [s.asks, s.status, s.mode, s.behalf, s.by]);
const refused = (code: string) => expect.objectContaining({ name: 'LeaveApplicationDecisionError', code });
const everybody = (...who: (string | Person)[]) => {
  const [first, ...others] = who.map((one, i) => ({ ...(typeof one === 'string' ? { kind: one } : f.named(one)), source: i + 1 }));
  return { ...first, alternates: others, sequentialSources: true, mode: 'all_required', askTogether: true };
};
/** Nothing was decided: every application still waits, nothing was taken from a balance and no step is closed. */
const untouched = async () => {
  const [row] = await owner.db.execute<{ decided: number; steps: number; debits: number }>(sql`select
    (select count(*)::int from leave_request where status<>'pending') as decided,(select count(*)::int from leave_approval_step where status<>'pending') as steps,
    (select count(*)::int from leave_ledger where entry_type='debit') as debits`);
  expect({ ...row }).toEqual({ decided: 0, steps: 0, debits: 0 });
};
/** The role this login holds counts in one company only. */
const onlyFor = async (who: Person, companyId: string): Promise<SessionContext> => {
  await owner.db.update(schema.roleAssignment).set({ companyId }).where(eq(schema.roleAssignment.appUserId, who.ctx.userId!));
  return { ...who.ctx, grants: [{ role: 'hr_admin', companyId }] };
};

describe('one level at a time', () => {
  it('two levels: the first approval is "1 of 2 approved" and goes to the next approver, the second approves', async () => {
    await f.levels(['direct_manager', 'hr_admin']);
    const id = await f.apply(f.nurul);
    const before = await rowOf(id);
    expect(before).toMatchObject({ approvedLevels: 0, levels: 2, turn: { barred: null, byDate: false, insteadOf: 'direct_manager' } });
    const first = await ticked([id]);
    expect(words(await select(first))).toEqual(['pending: hr_admin']);
    const after = await rowOf(id);
    expect(after).toMatchObject({ status: 'pending', approvedLevels: 1, levels: 2, turn: { barred: null, insteadOf: null } });
    expect(after!.turn!.stepIndex).not.toBe(before!.turn!.stepIndex);
    // HR decided in the superior's turn: recorded as an administrator, for the right person.
    expect(await steps(id)).toEqual([['direct_manager', 'approved', 'administrator', 'Marcus Manager', 'Hana Resources'], ['hr_admin', 'pending', null, null, null]]);
    // The page that still shows the first level is refused; its answer never becomes the second approval.
    expect(words(await select(first))).toEqual(['LeaveStaleStepError']);
    expect((await rowOf(id))!.approvedLevels).toBe(1);
    expect(words(await select(await ticked([id])))).toEqual(['approved']);
    expect(await steps(id)).toEqual([['direct_manager', 'approved', 'administrator', 'Marcus Manager', 'Hana Resources'], ['hr_admin', 'approved', 'assigned', null, 'Hana Resources']]);
    expect([await f.status(id), await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)]).toEqual(['approved', 17]);
    expect((await screen()).rows).toEqual([]);
  });

  it('a request without stored levels, as from before there were any, waits for the superior, and one decision ends it', async () => {
    const id = await f.apply(f.nurul);
    await owner.db.delete(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id));
    expect((await rowOf(id))!.turn).toEqual({ stepIndex: null, barred: null, byDate: false, insteadOf: 'direct_manager' });
    expect(words(await select([{ id, expectedStepIndex: 0 }]))).toEqual(['LeaveStaleStepError']);
    expect(words(await select([{ id, expectedStepIndex: null }]))).toEqual(['approved']);
    const [row] = await owner.db.select({ mode: schema.leaveRequest.decidedActingMode, behalf: schema.leaveRequest.decidedOnBehalfOfEmploymentId, by: schema.leaveRequest.decidedByUserId }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
    expect(row).toEqual({ mode: 'administrator', behalf: f.manager.employmentId, by: hana.ctx.userId });
  });

  it('everybody at once: one decision closes one person’s step, and the row says whose is next', async () => {
    const aina = await f.hire('Aina Approver');
    await f.levels([everybody('direct_manager', aina)]);
    const id = await f.apply(f.nurul);
    expect((await rowOf(id))!.turn).toMatchObject({ insteadOf: 'direct_manager' });
    expect(words(await select(await ticked([id])))).toEqual(['pending: specific_employee']);
    expect(await steps(id)).toEqual([['direct_manager', 'approved', 'administrator', 'Marcus Manager', 'Hana Resources'], ['Aina Approver', 'pending', null, null, null]]);
    expect((await rowOf(id))!.turn).toMatchObject({ insteadOf: 'specific_employee' });
    expect(words(await select(await ticked([id])))).toEqual(['approved']);
    expect((await steps(id))[1]).toEqual(['Aina Approver', 'approved', 'administrator', 'Aina Approver', 'Hana Resources']);
  });

  it('everybody at once, HR among them: HR answers for HR, not for the first person who is asked', async () => {
    await f.levels([everybody('direct_manager', 'hr_admin')]);
    const id = await f.apply(f.nurul);
    const [first, second] = await owner.db.select({ index: schema.leaveApprovalStep.stepIndex }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
    expect((await rowOf(id))!.turn).toEqual({ stepIndex: second!.index, barred: null, byDate: false, insteadOf: null });
    expect(words(await select([{ id, expectedStepIndex: first!.index }])), 'the first open step is not the one HR closes').toEqual(['LeaveStaleStepError']);
    expect(words(await select(await ticked([id])))).toEqual(['pending: direct_manager']);
    expect((await steps(id)).map(([asks, status]) => [asks, status])).toEqual([['direct_manager', 'pending'], ['hr_admin', 'approved']]);
  });

  it('rejecting needs a reason, and every employee on the list gets it', async () => {
    const ids = [await f.apply(f.nurul), await f.apply(siti)];
    for (const rejectReason of [undefined, '', '   \n']) await expect(select(await ticked(ids), { decision: 'rejected', rejectReason })).rejects.toBeInstanceOf(MissingRejectReasonError);
    await expect(select(await ticked(ids), { decision: 'rejected', rejectReason: 'x'.repeat(LEAVE_APPLICATION_REASON_MAX + 1) })).rejects.toEqual(refused('invalid'));
    await untouched();
    expect(words(await select(await ticked(ids), { decision: 'rejected', rejectReason: '  Stock count that week ' }))).toEqual(['rejected', 'rejected']);
    for (const id of ids) expect((await screen({ status: 'rejected', request: id })).details).toMatchObject({ row: { status: 'rejected', turn: null }, rejection: { reason: 'Stock count that week' } });
  });
});

describe('each on its own', () => {
  it('a mixed selection: every request is decided or refused for its own reason, in the order it was sent', async () => {
    const [raj, mei, chen] = [await f.hire('Raj Contoh'), await f.hire('Mei Contoh'), await f.hire('Chen Contoh')];
    for (const who of [raj, mei, chen]) await f.line(who, f.manager);
    await owner.db.update(schema.leaveType).set({ allowNegativeBalance: false }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    await f.levels(['direct_manager']);
    const poor = await f.apply(siti), taken = await f.apply(raj), last = await f.apply(chen);
    await f.levels(['direct_manager', 'hr_admin']);
    const twoLevels = await f.apply(f.nurul);
    await f.levels(['direct_manager']);
    await f.dateByDate(true);
    const byDate = await f.apply(mei);
    const elsewhere = await f.apply(f.daniel);
    const ids = [twoLevels, poor, taken, byDate, elsewhere, last], items = await ticked(ids);
    expect((await rowOf(byDate))!.turn).toMatchObject({ byDate: true, barred: null });
    // After the page was drawn: days were taken from Siti, and somebody else rejected Raj's.
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: siti.employmentId, leaveTypeId: f.b.annualLeaveTypeId, entryType: 'adjustment', days: '-19.00', effectiveOn: TODAY });
    await decideLeave(f.manager.ctx, { leaveRequestId: taken, decision: 'rejected', rejectReason: 'Stock count' });
    const outcomes = await select(items, {}, hana.ctx, [f.b.companyId]);
    expect(outcomes.map((o) => o.id)).toEqual(ids);
    expect(words(outcomes)).toEqual(['pending: hr_admin', 'InsufficientLeaveBalanceError', 'LeaveStaleStepError', 'LeaveDecidedByDateError', 'notFound', 'approved']);
    expect(outcomes.map((o) => (o.status === 'failed' ? o.error : null))).toEqual([null, expect.any(InsufficientLeaveBalanceError), expect.any(LeaveStaleStepError), expect.any(LeaveDecidedByDateError), refused('notFound'), null]);
    expect(await Promise.all(ids.map(f.status))).toEqual(['pending', 'pending', 'rejected', 'pending', 'pending', 'approved']);
  });

  it('payroll: a run that is being changed refuses its own request; leave inside a closed run is approved and noted for payroll, as in Approvals', async () => {
    const lastMonth = addDays(`${TODAY.slice(0, 7)}-01`, -1).slice(0, 7);
    let monday = `${lastMonth}-01`;
    while (new Date(`${monday}T00:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
    const [unpaid] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'UNPAID', name: 'Unpaid Leave', paid: false, counting: 'working_days', allowNegativeBalance: true, maxNegativeBalance: '30', employeeCancelApproved: true }).returning({ id: schema.leaveType.id });
    await setCompensation(f.hr, { employmentId: f.nurul.employmentId, basicSalary: 4000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await setStatutoryProfileMY(f.hr, { personId: f.nurul.personId, icNumber: '900101015201' });
    const inRun = (await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: unpaid!.id, startDate: monday, endDate: addDays(monday, 2), today: addDays(monday, -30) })).leaveRequestId;
    // Payroll is asked at the last level.
    await decideLeave(f.manager.ctx, { leaveRequestId: inRun, decision: 'approved' });
    await f.levels(['direct_manager']);
    const { batchId } = await createBatch(f.hr, { companyId: f.b.companyId, payPeriod: lastMonth, scope: { employmentIds: [f.nurul.employmentId] } });
    await generatePayslips(f.hr, { batchId });
    const other = await f.apply(siti), items = await ticked([inRun, other]);
    // Somebody holds the run while the selection is decided.
    let release!: () => void, holding!: () => void;
    const held = new Promise<void>((resolve) => { holding = resolve; }), until = new Promise<void>((resolve) => { release = resolve; });
    const holder = owner.db.transaction(async (tx) => { await tx.execute(sql`select 1 from payroll_batch where id=${batchId}::uuid for update`); holding(); await until; });
    await held;
    const outcomes = await select(items).finally(release);
    await holder;
    expect(words(outcomes)).toEqual(['LeavePayrollBusyError', 'approved']);
    expect(outcomes[0]).toMatchObject({ error: expect.any(LeavePayrollBusyError) });
    expect(await f.status(inRun)).toBe('pending');
    await closeBatch(f.hr, { batchId });
    expect(words(await select(await ticked([inRun])))).toEqual(['approved']);
    expect(await listPayrollLeaveExceptions(f.hr, batchId)).toMatchObject([{ leave_request_id: inRun, status: 'open', source_action: 'approval' }]);
    // Giving such a day back is what a closed run refuses.
    const cancellation = await owner.db.insert(schema.leaveCancellationRequest).values({ tenantId: f.b.tenantId, leaveRequestId: inRun, employmentId: f.nurul.employmentId, cancelDates: [monday], requestedDays: '1', reason: 'Came to work', status: 'pending' }).returning({ id: schema.leaveCancellationRequest.id });
    await expect(decideLeaveApplicationCancellation(hana.ctx, scope, { id: cancellation[0]!.id, expectedStepIndex: null, decision: 'approved' })).rejects.toBeInstanceOf(LeaveCancellationPeriodClosedError);
  }, 120_000);
});

describe('who may not', () => {
  it('nobody decides their own leave here, also a Super Admin; Approvals is unchanged', async () => {
    const boss = await f.hire('Bala Super', 'hr_admin');
    await owner.db.update(schema.roleAssignment).set({ role: 'super_admin' }).where(eq(schema.roleAssignment.appUserId, boss.ctx.userId!));
    const asSuper: SessionContext = { ...boss.ctx, roles: ['super_admin'] };
    await f.levels(['hr_admin']);
    for (const [who, ctx] of [[hana, hana.ctx], [boss, asSuper]] as const) {
      const id = await f.apply(who);
      expect((await rowOf(id, ctx))!.turn!.barred).toBe('own');
      const items = await ticked([id], ctx);
      expect(words(await select(items, {}, ctx))).toEqual(['own']);
      await expect(decideLeaveApplication(ctx, scope, { ...items[0]!, decision: 'approved' })).rejects.toEqual(refused('own'));
      await expect(decideLeaveApplicationDates(ctx, scope, { ...items[0]!, decisions: [{ leaveDate: MON, decision: 'approved' }] })).rejects.toEqual(refused('own'));
      expect(await f.status(id)).toBe('pending');
    }
    // The other administrator decides it.
    const hers = (await screen()).rows.find((r) => r.employee === hana.name)!;
    expect(words(await select([{ id: hers.id, expectedStepIndex: hers.turn!.stepIndex }], {}, asSuper))).toEqual(['approved']);
    // The rule of Approvals for a Super Admin's own leave is the one it was.
    const his = (await screen()).rows.find((r) => r.employee === boss.name)!;
    await expect(decideLeave(asSuper, { leaveRequestId: his.id, decision: 'approved', expectedStepIndex: his.turn!.stepIndex })).resolves.toMatchObject({ status: 'approved' });
  });

  it('nobody decides leave they applied for on the employee’s behalf; another administrator does', async () => {
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul), other = await f.hire('Omar Resources', 'hr_admin');
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: hana.ctx.userId, submittedByEmploymentId: hana.employmentId }).where(eq(schema.leaveRequest.id, id));
    expect([(await rowOf(id))!.turn!.barred, (await rowOf(id, other.ctx))!.turn!.barred]).toEqual(['filed', null]);
    expect(words(await select(await ticked([id])))).toEqual(['filed']);
    await untouched();
    expect(words(await select(await ticked([id]), {}, other.ctx))).toEqual(['approved']);
  });

  it('an HR role of one company counts there only: the other company’s request may be seen, and is not decided', async () => {
    await f.levels(['direct_manager']);
    const here = await f.apply(f.daniel), hers = await f.apply(f.nurul), ctx = await onlyFor(hana, f.secondCompanyId);
    const seen = (id: string) => ({ id, expectedStepIndex: null });
    // Nurul works in the other company. Hana cannot read her request: the answer for one that does not exist.
    expect(words(await select([seen(hers)], {}, ctx))).toEqual(['notFound']);
    // As a superior in that company she reads the requests of her department there. Her HR role still is not for it.
    const farid = await f.hire('Farid Driver');
    await f.line(farid, hana);
    const there = await f.apply(farid);
    expect(words(await select([seen(there), seen(hers)], {}, ctx))).toEqual(['notHr', 'notHr']);
    // The list has the companies her HR role is for, whatever is chosen. With those alone the others are "not found" again.
    for (const chosen of [scope, [f.secondCompanyId]]) expect((await screen({}, ctx, chosen)).rows.map((r) => [r.id, r.turn?.barred])).toEqual([[here, null]]);
    const [mine] = await ticked([here], ctx), outcomes = await select([seen(there), mine!], {}, ctx, [f.secondCompanyId]);
    expect(words(outcomes)[0]).toBe('notFound');
    expect(outcomes[1]!.status, 'in her own company she decides').not.toBe('failed');
    expect(await Promise.all([there, hers].map(f.status))).toEqual(['pending', 'pending']);
    // As his superior she decides it where superiors do.
    await expect(decideLeave(ctx, { leaveRequestId: there, decision: 'approved' })).resolves.toMatchObject({ status: 'approved' });
  });

  it('ids that are made up, of another customer or of something else are "not found", and the others are decided', async () => {
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul), other = await seedBase(), stranger = adminCtx(other);
    const foreign = await owner.db.execute<{ id: string }>(sql`select id from leave_type where tenant_id=${other.tenantId}::uuid limit 1`);
    const items = [randomUUID(), foreign[0]!.id, f.nurul.employmentId].map((made) => ({ id: made, expectedStepIndex: null }));
    expect(words(await select([...items, ...(await ticked([id]))]))).toEqual(['notFound', 'notFound', 'notFound', 'approved']);
    const second = await f.apply(siti);
    expect(words(await select([{ id: second, expectedStepIndex: null }], {}, stranger))).toEqual(['notFound']);
    // Also when the stranger names their own company, or nobody's.
    for (const companies of [[other.companyId], []]) expect(words(await select([{ id: second, expectedStepIndex: null }], {}, stranger, companies))).toEqual(['notFound']);
    expect(await f.status(second)).toBe('pending');
  });

  it('a list the page does not send is refused whole, before anything is decided', async () => {
    const id = await f.apply(f.nurul), one = { id, expectedStepIndex: null };
    const list = (n: number) => Array.from({ length: n }, () => ({ id: randomUUID(), expectedStepIndex: null }));
    const bad: [string, unknown, string][] = [
      ['none', { items: [] }, 'selection'], ['201', { items: [one, ...list(LEAVE_APPLICATION_SELECTION_MAX)] }, 'selection'],
      ['twice', { items: [one, one] }, 'invalid'], ['twice in other letters', { items: [one, { ...one, id: id.toUpperCase() }] }, 'invalid'],
      ['not an id', { items: [one, { id: `${id}' or true`, expectedStepIndex: null }] }, 'invalid'], ['no step', { items: [one, { id: randomUUID() }] }, 'invalid'],
      ['a step in words', { items: [{ id, expectedStepIndex: '0' }] }, 'invalid'], ['a negative step', { items: [{ id, expectedStepIndex: -1 }] }, 'invalid'],
      ['no list', { items: { length: 1, 0: one } }, 'invalid'], ['nothing in the list', { items: [one, null] }, 'invalid'], ['another decision', { items: [one], decision: 'cancelled' }, 'invalid'],
    ];
    for (const [what, over, code] of bad) await expect(decideLeaveApplicationSelection(hana.ctx, scope, { decision: 'approved', ...(over as { items: [] }) }), what).rejects.toEqual(refused(code));
    await untouched();
    expect(LEAVE_APPLICATION_SELECTION_MAX).toBe(200);
  });

  it('an employee, the superior and a login without its role any more decide nothing here', async () => {
    const id = await f.apply(f.nurul), items = [{ id, expectedStepIndex: null }];
    // Marcus may approve it in Approvals. This screen is HR's.
    expect(words(await select(items, {}, f.manager.ctx))).toEqual(['notHr']);
    expect(words(await select(items, {}, siti.ctx))).toEqual(['notFound']);
    expect(words(await select(items, {}, f.nurul.ctx))).toEqual(['own']);
    expect(words(await select(items, {}, { ...siti.ctx, roles: ['hr_admin'] })), 'a role the login does not hold').toEqual(['accessChanged']);
    await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, hana.ctx.userId!));
    expect(words(await select([...items, { id: randomUUID(), expectedStepIndex: null }]))).toEqual(['accessChanged', 'accessChanged']);
    await untouched();
  });
});

describe('together, and cut short', () => {
  it('two administrators at once: one decision counts, and the other is refused instead of clearing the next level', async () => {
    const omar = await f.hire('Omar Resources', 'hr_admin');
    await f.levels(['direct_manager', 'hr_admin']);
    const ids = [await f.apply(f.nurul), await f.apply(siti)], items = await ticked(ids);
    const both = await Promise.all([select(items), select([...items].reverse(), {}, omar.ctx)]);
    for (const id of ids) expect(both.flat().filter((o) => o.id === id).map(word).sort(), id).toEqual(['LeaveStaleStepError', 'pending: hr_admin']);
    for (const id of ids) expect((await steps(id)).map(([, status]) => status)).toEqual(['approved', 'pending']);
    // One approves and one rejects.
    const next = await ticked([ids[0]!]);
    const [yes, no] = await Promise.all([select(next), select(next, { decision: 'rejected', rejectReason: 'Stock count' }, omar.ctx)]);
    const said = [...words(yes), ...words(no)];
    expect(said.filter((w) => w === 'LeaveStaleStepError')).toHaveLength(1);
    expect(said).toContain(await f.status(ids[0]!));
  });

  it('access that ends while a selection is decided: what was decided stays, and nothing after it is', async () => {
    const ids = [await f.apply(f.nurul, 0), await f.apply(siti, 0), await f.apply(f.nurul, 1)], items = await ticked(ids);
    // The first decision waits for its row. The login is closed meanwhile: that waits for the decision, and the next ones for it.
    let release!: () => void, holding!: () => void;
    const held = new Promise<void>((resolve) => { holding = resolve; }), until = new Promise<void>((resolve) => { release = resolve; });
    const holder = owner.db.transaction(async (tx) => { await tx.execute(sql`select 1 from leave_request where id=${ids[0]!}::uuid for update`); holding(); await until; });
    await held;
    const deciding = select(items);
    const waiting = async () => (await owner.db.execute<{ n: number }>(sql`select count(distinct pid)::int as n from pg_locks where not granted`))[0]!.n;
    let closing: Promise<unknown> | undefined;
    try {
      await expect.poll(waiting, { timeout: 10_000 }).toBe(1);
      closing = owner.db.update(schema.appUser).set({ archivedAt: new Date() }).where(eq(schema.appUser.id, hana.ctx.userId!)).execute();
      await expect.poll(waiting, { timeout: 10_000 }).toBe(2);
    } finally {
      release();
      await holder;
    }
    await closing;
    const outcomes = await deciding;
    expect(words(outcomes).slice(1)).toEqual(['accessChanged', 'accessChanged']);
    // The one that was on its way is what its answer says it is.
    expect(await f.status(ids[0]!)).toBe(outcomes[0]!.status === 'failed' ? 'pending' : outcomes[0]!.status);
    expect([await f.status(ids[1]!), await f.status(ids[2]!)]).toEqual(['pending', 'pending']);
  }, 60_000);
});

describe('while leave settings are being saved', () => {
  /** A save that has the leave settings until it is let go; `inside` works in its transaction. */
  const saving = async (ctx: SessionContext = adminCtx(f.b)) => {
    let inside!: Tx;
    const { release } = await holdLock(ctx, async (tx) => { inside = tx; await lockLeaveDependencyConfigurationTx(tx, f.b.tenantId); });
    return { release, inside };
  };
  const moment = () => new Promise((resolve) => { setTimeout(resolve, 400); });
  /** Starts a decision beside a save, sees that nothing is decided, does something in the pause, and lets the save end. */
  const beside = async <T,>(decide: () => Promise<T>, save = saving(), inThePause?: (inside: Tx) => Promise<unknown>): Promise<T> => {
    const { release, inside } = await save;
    let deciding: Promise<T> | undefined;
    try {
      deciding = decide();
      const early = deciding.then(() => { throw new Error('it was decided while the settings were being saved'); });
      early.catch(() => {});
      await Promise.race([moment(), early]);
      await inThePause?.(inside);
    } finally {
      await release();
    }
    return deciding;
  };

  it('every decision of this screen waits for its turn by itself and is made once the save is over', async () => {
    await f.levels(['direct_manager', 'hr_admin']);
    const items = await ticked([await f.apply(f.nurul), await f.apply(siti), await f.apply(f.nurul, 1)]);
    expect(words(await beside(() => select(items)))).toEqual(Array.from({ length: 3 }, () => 'pending: hr_admin'));
    const [one] = await ticked([items[0]!.id]);
    expect(await beside(() => decideLeaveApplication(hana.ctx, scope, { ...one!, decision: 'approved' }))).toMatchObject({ status: 'approved' });
    const cancellation = await f.cancel(f.nurul, one!.id, [addDays(MON, 1)]), { stepIndex } = (await screen({ cancelling: '1', request: one!.id })).details!.row.turn!;
    expect(await beside(() => decideLeaveApplicationCancellation(hana.ctx, scope, { id: cancellation, expectedStepIndex: stepIndex, decision: 'rejected' }))).toMatchObject({ status: 'rejected' });
    await f.dateByDate(true);
    await f.levels(['direct_manager']);
    const [byDate] = await ticked([await f.apply(f.nurul, 2)]);
    await beside(() => decideLeaveApplicationDates(hana.ctx, scope, { ...byDate!, decisions: [14, 15, 16].map((n) => ({ leaveDate: addDays(MON, n), decision: 'approved' as const })) }));
    expect(await f.status(byDate!.id)).toBe('approved');
  }, 60_000);

  it('the step moved on in the pause: refused, not applied to the next level', async () => {
    await f.levels(['direct_manager', 'hr_admin']);
    const [item] = await ticked([await f.apply(f.nurul)]);
    // The save's own transaction may decide while it has the settings: the superior's approval lands before the next attempt.
    await expect(beside(() => decideLeaveApplication(hana.ctx, scope, { ...item!, decision: 'approved' }), saving(f.manager.ctx),
      (inside) => decideLeave(f.manager.ctx, { leaveRequestId: item!.id, decision: 'approved', expectedStepIndex: item!.expectedStepIndex }, inside))).rejects.toBeInstanceOf(LeaveStaleStepError);
    expect(await steps(item!.id)).toEqual([['direct_manager', 'approved', 'assigned', null, 'Marcus Manager'], ['hr_admin', 'pending', null, null, null]]);
  }, 60_000);

  it('the HR role was taken away in the pause: refused, and the rest of the selection too', async () => {
    const items = await ticked([await f.apply(f.nurul), await f.apply(siti)]);
    expect(words(await beside(() => select(items), saving(), () => owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, hana.ctx.userId!)).execute()))).toEqual(['accessChanged', 'accessChanged']);
    await untouched();
  }, 60_000);
});

describe('the dates of one request, and a cancellation', () => {
  it('date by date: approved and rejected dates in one decision, refused whole and for a step that moved on', async () => {
    await f.dateByDate(true);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul), [item] = await ticked([id]), days = [0, 1, 2].map((n) => addDays(MON, n));
    expect((await screen({ request: id })).details!.dates.map((d) => [d.leaveDate, Number(d.days), d.status])).toEqual(days.map((day) => [day, 1, 'pending']));
    await expect(decideLeaveApplication(hana.ctx, scope, { ...item!, decision: 'approved' })).rejects.toBeInstanceOf(LeaveDecidedByDateError);
    const decide = (decisions: Parameters<typeof decideLeaveApplicationDates>[2]['decisions'], over = {}) => decideLeaveApplicationDates(hana.ctx, scope, { ...item!, decisions, ...over });
    await expect(decide([{ leaveDate: days[0]!, decision: 'rejected' }])).rejects.toBeInstanceOf(MissingRejectReasonError);
    await expect(decide([])).rejects.toEqual(refused('invalid'));
    await expect(decide([{ leaveDate: days[0]!, decision: 'approved' }], { expectedStepIndex: 7 })).rejects.toBeInstanceOf(LeaveStaleStepError);
    await untouched();
    await decide([{ leaveDate: days[0]!, decision: 'approved' }, { leaveDate: days[1]!, decision: 'rejected', rejectReason: 'Stock count' }, { leaveDate: days[2]!, decision: 'approved' }]);
    const stored = await owner.db.execute<{ day: string; status: string }>(sql`select d.leave_date::text as day,d.status from leave_request_date d where d.tenant_id=${f.b.tenantId}::uuid order by d.leave_date`);
    expect(stored.map((d) => [d.day, d.status])).toEqual([[days[0], 'approved'], [days[1], 'rejected'], [days[2], 'approved']]);
    expect(await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)).toBe(18);
  });

  it('a cancellation of approved leave: one level at a time, by its own step, and never by the employee themselves', async () => {
    await f.levels(['direct_manager', 'hr_admin']);
    const leave = async (who: Person, week: number) => {
      const id = await f.apply(who, week);
      while ((await rowOf(id))) expect(words(await select(await ticked([id])))[0]).toMatch(/approved|pending/);
      return { id, cancellation: await f.cancel(who, id, [addDays(MON, 7 * week + 1)]) };
    };
    const kept = await leave(f.nurul, 0), given = await leave(f.nurul, 1);
    const turn = async (id: string) => (await screen({ cancelling: '1', request: id })).details!;
    const details = await turn(kept.id);
    expect(details).toMatchObject({ dates: [], cancellation: { id: kept.cancellation }, row: { status: 'approved', turn: { barred: null, byDate: false, insteadOf: 'direct_manager' } } });
    const decide = (of: { cancellation: string }, decision: 'approved' | 'rejected', expectedStepIndex: number | null, ctx = hana.ctx) =>
      decideLeaveApplicationCancellation(ctx, scope, { id: of.cancellation, expectedStepIndex, decision });
    const first = details.row.turn!.stepIndex;
    await expect(decide(kept, 'approved', first, f.nurul.ctx)).rejects.toEqual(refused('own'));
    await expect(decide({ cancellation: kept.id }, 'approved', first), 'the id of the leave is not the id of its cancellation').rejects.toEqual(refused('notFound'));
    await expect(decide(kept, 'rejected', first)).resolves.toMatchObject({ status: 'rejected' });
    expect([await f.status(kept.id), (await turn(kept.id)).row.turn]).toEqual(['approved', null]);
    const step = (await turn(given.id)).row.turn!.stepIndex;
    await expect(decide(given, 'approved', step)).resolves.toMatchObject({ status: 'pending' });
    await expect(decide(given, 'approved', step)).rejects.toBeInstanceOf(LeaveStaleStepError);
    await expect(decide(given, 'approved', (await turn(given.id)).row.turn!.stepIndex)).resolves.toMatchObject({ status: 'approved' });
    // Twice three days taken, one given back.
    expect(await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)).toBe(15);
  });
});

it('the same decision as in Approvals: the same records and the same events, so the same notices', async () => {
  await f.levels(['direct_manager', 'hr_admin']);
  const there = await f.apply(f.nurul, 0), here = await f.apply(f.nurul, 1);
  const asInApprovals = async (decision: 'approved' | 'rejected', rejectReason?: string) => {
    const [item] = await ticked([there]);
    await decideLeave(hana.ctx, { leaveRequestId: there, decision, rejectReason, deciderEmploymentId: hana.employmentId, expectedStepIndex: item!.expectedStepIndex });
  };
  await asInApprovals('approved');
  await select(await ticked([here]));
  await asInApprovals('rejected', 'Stock count');
  await select(await ticked([here]), { decision: 'rejected', rejectReason: 'Stock count' });
  const story = async (id: string) => {
    const events = await owner.db.select({ type: schema.domainEvent.eventType, payload: schema.domainEvent.payload, by: schema.domainEvent.actorId, subject: schema.domainEvent.subjectEmploymentId }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.aggregateType, 'leave-request'))).orderBy(asc(schema.domainEvent.sequence));
    const [stored] = await owner.db.select({ status: schema.leaveRequest.status, by: schema.leaveRequest.decidedByEmploymentId, user: schema.leaveRequest.decidedByUserId, mode: schema.leaveRequest.decidedActingMode }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
    return { steps: await steps(id), stored, events: events.filter((e) => e.type !== 'leave-request.submitted') };
  };
  const [approvals, history] = [await story(there), await story(here)];
  expect(approvals.events.map((e) => e.type)).toEqual(['leave-request.step.approved', 'leave-request.rejected']);
  expect(history).toEqual(approvals);
});
