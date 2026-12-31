/**
 * Board bf9cab9e, stage 1 (migration 10830) — a level that asks the first to the fifth person above the employee.
 *
 *  1. THE WALK (app.leave_superiors): the current administrative line, at most five steps, never the employee, ending at a
 *     loop or where nobody is recorded. Every expected list is written out by hand.
 *  2. ONE REQUEST AT EACH LEVEL, 1 to 5: its step, whose inbox it is in, whose name the employee reads, whom a reminder and
 *     Approve on Behalf name, who decides it, and the cancellation after it. Everybody else on the line is refused.
 *  3. TURN ACCESS (ADR 2026-12-22): somebody who cannot see the employee sees the request while it waits for them, and not
 *     before or after. A superior of another level and a former one get nothing.
 *  4. THE SERVICE AND THE DATABASE AGREE: the same people, asked about the same waiting requests, through the decision gate,
 *     the task list and the database functions, against one written-out answer.
 *  5. What a save refuses, and the employee search behind the page.
 *
 * All names are invented.
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { approvalsLeaveTurn } from '../core/account-task-bundle';
import { listPendingTasks } from '../core/approvals-inbox';
import { readEmployeePicks, searchEmployeePicks } from '../core/employee-selection';
import { decideLeave, decideLeaveCancellation, decideLeaveDates, decideLeaveOnBehalf, previewApprovalTemplate, requestLeave } from '../core/leave';
import { createApprovalTemplate, updateApprovalTemplate } from '../core/leave-approval-template';
import { leaveOnBehalfApprovals } from '../core/leave-on-behalf-approvals';
import { assertHigherSuperiorTx, leaveSuperiorsTx } from '../core/leave-superiors';
import { ownLeaveApprovalTrails } from '../core/my-leave';
import { approverEmploymentsForKind } from '../core/notifications';
import { approvalSourcesOf, sanitizeApprovalLevels, SUPERIOR_LEVEL_KINDS } from '../lib/leave-approval-kinds';
import { listOutsideLeaveWaiting, outsideLeaveCancellation, outsideLeaveRequest, pendingLeaveCancellationTaskMetadata, pendingLeaveTaskMetadata, resubmitLeave } from '../packs/leave/service';
import { closeAll, ledgerBalance, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, TODAY, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { restorePreOrgRootReportingLines } from './helpers/pre-org-root-reporting-fixture';

const NO_MODULES = { attendance: false, claims: false, performance: false, rewards: false, probation: false } as const;
const NOTHING = { requests: [], cancellations: [] };
const NOT_FOUND = 'leave request not found (or not visible)';
/** A colleague who can see the employee is told who decides; anybody else is told there is no such request. */
const REFUSED = /can decide this leave (request|cancellation)|not found/;
const LEVELS = SUPERIOR_LEVEL_KINDS.map((kind, i) => [i + 1, kind] as const);
const NAMES = ['Bella Second', 'Chan Third', 'Devi Fourth', 'Evan Fifth', 'Farah Sixth'];
let f: OutsideApproverFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); });

/** Six people above Nurul: [0] is Marcus, whom Nurul reports to, and [5] is above every level. The five above Marcus work here. */
const ladder = async (at: 'first' | 'second' = 'first', height = 6): Promise<Person[]> => {
  const line = [f.manager];
  for (const name of NAMES.slice(0, height - 1)) {
    const next = await f.hire(name, at === 'first' ? 'manager' : 'employee', at);
    await f.line(line[line.length - 1]!, next);
    line.push(next);
  }
  return line;
};
const walk = (ids: string[], ctx: SessionContext = f.nurul.ctx) => withTenant(ctx, async (tx) => {
  const rows = [...await tx.execute<{ employment_id: string; depth: number; superior_employment_id: string; between_employment_ids: string[] }>(
    sql`select * from app.leave_superiors(array[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`,`)}]::uuid[]) order by employment_id,depth`)];
  return ids.map((id) => {
    const mine = rows.filter((row) => row.employment_id === id), people = mine.map((row) => row.superior_employment_id);
    expect(mine.map((row) => row.depth), 'levels are counted from one, without a gap').toEqual(people.map((_, i) => i + 1));
    expect(mine.map((row) => row.between_employment_ids), 'the people between, nearest first').toEqual(people.map((_, i) => people.slice(0, i)));
    return people;
  });
});
const idsOf = (people: Person[]) => people.map((who) => who.employmentId);
const lineOf = (who: Person) => and(eq(schema.reportingLine.lineType, 'administrative'), eq(schema.reportingLine.subordinateEmploymentId, who.employmentId));
/** A line as an older import left it: the screens of today refuse a loop, the walk must survive one. */
const addLine = (who: Pick<Person, 'employmentId'>, manager: string, over: Partial<typeof schema.reportingLine.$inferInsert> = {}) => restorePreOrgRootReportingLines([{
  tenantId: f.b.tenantId, subordinateEmploymentId: who.employmentId, managerEmploymentId: manager, lineType: 'administrative', validFrom: '2024-01-01', ...over }]);
/** HR corrects who somebody reports to: the old line keeps its dates and is superseded. */
const replaceSuperior = async (who: Person, manager: Person) => {
  await owner.db.update(schema.reportingLine).set({ supersededAt: new Date() }).where(and(lineOf(who), isNull(schema.reportingLine.supersededAt)));
  await addLine(who, manager.employmentId);
};
const stepsOf = (id: string) => owner.db.select({ kind: schema.leaveApprovalStep.approverKind, status: schema.leaveApprovalStep.status }).from(schema.leaveApprovalStep)
  .where(eq(schema.leaveApprovalStep.leaveRequestId, id)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
const inbox = async (who: Person) => (await listPendingTasks(who.ctx, undefined, NO_MODULES)).filter((t) => t.kind === 'leave' || t.kind === 'leaveCancellation').map((t) => t.id);
const waitingFor = async (who: Person) => {
  const { requests, cancellations } = await listOutsideLeaveWaiting(who.ctx);
  return { requests: requests.map((r) => r.id), cancellations: cancellations.map((c) => c.id) };
};
const approve = (who: Person | SessionContext, leaveRequestId: string) => decideLeave('ctx' in who ? who.ctx : who, { leaveRequestId, decision: 'approved' });
const balance = () => ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId);
/** Everything about the employee this login reads directly, table by table. */
const directReads = (who: Person) => withTenant(who.ctx, async (tx) => (await tx.execute<Record<string, number>>(sql`select
    (select count(*)::int from leave_request where employment_id=${f.nurul.employmentId}::uuid) as requests,
    (select count(*)::int from leave_approval_step where subject_employment_id=${f.nurul.employmentId}::uuid) as steps,
    (select count(*)::int from leave_cancellation_request where employment_id=${f.nurul.employmentId}::uuid) as cancellations,
    (select count(*)::int from leave_ledger where employment_id=${f.nurul.employmentId}::uuid) as ledger,
    (select count(*)::int from employment where id=${f.nurul.employmentId}::uuid) as employment,
    (select count(*)::int from person where id=${f.nurul.personId}::uuid) as person`))[0]!);
const SEES_NOTHING = { requests: 0, steps: 0, cancellations: 0, ledger: 0, employment: 0, person: 0 };
/** The preview of one level asking this superior: who it is, or why it is skipped. */
const previewed = async (kinds: readonly string[]) => {
  const preview = await previewApprovalTemplate(f.hr, { employmentId: f.nurul.employmentId, levels: sanitizeApprovalLevels([...kinds]), cc: [{ kind: 'direct_manager' }] });
  return { levels: preview!.levels.map((l) => l.approvers[0]!.person?.employmentId ?? l.approvers[0]!.droppedBecause), cc: preview!.cc.map((c) => c.person.employmentId) };
};
const SKIPPED = ['no_manager', 'no_manager_manager', 'no_third_level_manager', 'no_fourth_level_manager', 'no_fifth_level_manager'];

describe('the walk up the reporting line', () => {
  it('counts the levels as the service does: one list of kinds', async () => {
    const [row] = await owner.db.execute<{ kinds: string[] }>(sql`select app.leave_superior_kinds() as kinds`);
    expect(row!.kinds).toEqual([...SUPERIOR_LEVEL_KINDS]);
    expect(row!.kinds).toEqual(['direct_manager', 'manager_manager', 'third_level_manager', 'fourth_level_manager', 'fifth_level_manager']);
  });

  it('answers for a set of employees at once: five people at most, nearest first, and the people between', async () => {
    const line = await ladder(), other = await f.hire('Omar Other'), alone = await f.hire('Aina Alone');
    await f.line(other, line[2]!);
    const all = idsOf(line);
    expect(await walk([f.nurul.employmentId, other.employmentId, alone.employmentId, line[4]!.employmentId]))
      .toEqual([all.slice(0, 5), all.slice(2), [], all.slice(5)]);
    expect(await withTenant(f.nurul.ctx, (tx) => leaveSuperiorsTx(tx, f.nurul.employmentId))).toEqual(all.slice(0, 5));
    expect(await previewed(SUPERIOR_LEVEL_KINDS)).toEqual({ levels: all.slice(0, 5), cc: [all[0]] });
  });

  it.each([
    ['a short line names only who is there', async () => (await ladder('first', 3)).map((p) => p.employmentId)],
    ['a line that comes back to the employee stops before them', async () => {
      const line = await ladder('first', 2);
      await addLine(line[1]!, f.nurul.employmentId);
      return idsOf(line);
    }],
    ['a loop above the employee is walked once', async () => {
      const line = await ladder('first', 3);
      await addLine(line[2]!, line[0]!.employmentId);
      return idsOf(line);
    }],
    ['the employee is not their own superior through a second job', async () => {
      const [second] = await owner.db.insert(schema.employment).values({ tenantId: f.b.tenantId, personId: f.nurul.personId, companyId: f.secondCompanyId, employeeCode: 'FX-SECOND', hiredOn: '2024-01-01' }).returning({ id: schema.employment.id });
      await addLine(f.manager, second!.id);
      await addLine({ employmentId: second!.id }, f.daniel.employmentId);
      return [f.manager.employmentId];
    }],
    ['a corrected superior counts, and the one they replaced does not', async () => {
      const line = await ladder('first', 3), gita = await f.hire('Gita New', 'manager');
      await replaceSuperior(line[0]!, gita);
      return idsOf([line[0]!, gita]);
    }],
    ['a superior who starts next week or ended yesterday does not count', async () => {
      const line = await ladder('first', 2), later = await f.hire('Lara Later', 'manager'), past = await f.hire('Paul Past', 'manager');
      await addLine(line[1]!, later.employmentId, { validFrom: addDays(TODAY, 7) });
      await addLine(line[1]!, past.employmentId, { validTo: addDays(TODAY, -1) });
      return idsOf(line);
    }],
    ['of two current superiors, the newest', async () => {
      const gita = await f.hire('Gita New', 'manager');
      await addLine(f.manager, f.daniel.employmentId);
      await addLine(f.manager, gita.employmentId, { validFrom: '2025-01-01' });
      return idsOf([f.manager, gita]);
    }],
    ['somebody who has left keeps their place, and the line goes on above them', async () => {
      const line = await ladder('first', 4);
      await owner.db.update(schema.employment).set({ terminatedOn: addDays(TODAY, -30) }).where(eq(schema.employment.id, line[1]!.employmentId));
      return idsOf(line);
    }],
    ['a hire that was voided ends the line', async () => {
      const line = await ladder('first', 4);
      await owner.db.update(schema.employment).set({ voidedAt: new Date(), voidedBy: f.b.adminUserId, voidReason: 'Fictional import error',
        voidedImportAttemptId: randomUUID(), voidedEmployeeCode: 'FICTIONAL-VOID', employeeCode: null }).where(eq(schema.employment.id, line[1]!.employmentId));
      return idsOf(line.slice(0, 1));
    }],
  ] as [string, () => Promise<string[]>][])('%s', async (_name, arrange) => {
    const expected = await arrange();
    expect(expected.length).toBeGreaterThan(0);
    expect(expected).not.toContain(f.nurul.employmentId);
    expect(await walk([f.nurul.employmentId])).toEqual([expected]);
    expect(await previewed(SUPERIOR_LEVEL_KINDS), 'the preview, and so a new request, says the same')
      .toEqual({ levels: SKIPPED.map((reason, i) => expected[i] ?? reason), cc: expected.slice(0, 1) });
  });

  it('answers nothing about another customer’s employee', async () => {
    const elsewhere = await f.hire('Fiona Foreign', 'employee', 'first', await seedBase());
    expect(await walk([f.nurul.employmentId])).toEqual([[f.manager.employmentId]]);
    expect(await walk([f.nurul.employmentId], elsewhere.ctx)).toEqual([[]]);
    // Not even for the owner of the functions: the tenant of the session is part of every step.
    const [row] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from app.leave_superiors(array[${f.nurul.employmentId}::uuid])`);
    expect(row!.n).toBe(0);
  });
});

describe('one request at each level', () => {
  it.each(LEVELS)('level %i (%s): waits for that person alone, everywhere it is shown, and only they decide it', async (depth, kind) => {
    const line = await ladder(), holder = line[depth - 1]!, others = line.filter((who) => who !== holder);
    const hana = await f.hire('Hana Resources', 'hr_admin');
    await f.levels([kind, 'hr_admin']);
    const id = await f.apply(f.nurul), before = await balance();
    expect(await stepsOf(id)).toEqual([{ kind, status: 'pending' }, { kind: 'hr_admin', status: 'pending' }]);
    // The employee reads the name; a reminder and Approve on Behalf name the same person.
    expect((await ownLeaveApprovalTrails(f.nurul.ctx, [id])).get(id)!.steps[0]).toMatchObject({ kind, approverName: holder.name });
    expect(await withTenant(f.hr, (tx) => approverEmploymentsForKind(tx, f.nurul.employmentId, kind))).toEqual([holder.employmentId]);
    for (const who of line) {
      const waiting = await leaveOnBehalfApprovals(hana.ctx, who.employmentId);
      if (!waiting || waiting === 'notAllowed') throw new Error('no queue');
      expect([who.name, await inbox(who), waiting.requests.map((r) => r.id)]).toEqual([who.name, who === holder ? [id] : [], who === holder ? [id] : []]);
    }
    for (const who of others) await expect(approve(who, id), who.name).rejects.toThrow(REFUSED);
    expect(await f.status(id)).toBe('pending');
    expect(await approve(holder, id)).toMatchObject({ status: 'pending', advancedTo: 'hr_admin' });
    expect(await inbox(holder)).toEqual([]);
    expect(await approve(f.hr, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance()).toBe(3);

    // The cancellation copies the levels.
    const cancellation = await f.cancel(f.nurul, id, [MON]);
    for (const who of line) expect([who.name, await inbox(who)]).toEqual([who.name, who === holder ? [cancellation] : []]);
    for (const who of others) await expect(decideLeaveCancellation(who.ctx, { cancellationRequestId: cancellation, decision: 'approved' }), who.name).rejects.toThrow(REFUSED);
    await decideLeaveCancellation(holder.ctx, { cancellationRequestId: cancellation, decision: 'approved' });
    expect(await decideLeaveCancellation(f.hr, { cancellationRequestId: cancellation, decision: 'approved' })).toMatchObject({ status: 'approved' });
    expect(before - await balance()).toBe(2);
  });

  it('several levels in one: either person decides, nobody between them does, and the employee reads both names', async () => {
    const line = await ladder();
    await f.levels([{ kind: 'direct_manager', alternates: ['third_level_manager', 'fifth_level_manager'] }, 'hr_admin']);
    const [first, second] = [await f.apply(f.nurul), await f.apply(f.nurul, 1)];
    expect((await ownLeaveApprovalTrails(f.nurul.ctx, [first])).get(first)!.steps[0]).toMatchObject({ approverName: line[0]!.name, alternateNames: [line[2]!.name, line[4]!.name] });
    for (const who of [line[1]!, line[3]!, line[5]!]) {
      expect(await inbox(who), who.name).toEqual([]);
      await expect(approve(who, first), who.name).rejects.toThrow(REFUSED);
    }
    expect((await inbox(line[4]!)).sort()).toEqual([first, second].sort());
    expect(await approve(line[4]!, first)).toMatchObject({ advancedTo: 'hr_admin' });
    expect(await approve(line[2]!, second)).toMatchObject({ advancedTo: 'hr_admin' });
  });

  it('Everyone Needs to Approve asks one after another, and skips a level nobody holds', async () => {
    const line = await ladder('first', 3);
    await f.levels([{ kind: 'direct_manager', source: 1, alternates: [{ kind: 'third_level_manager', source: 2 }, { kind: 'fifth_level_manager', source: 3 }], sequentialSources: true, mode: 'all_required' }, 'hr_admin']);
    const id = await f.apply(f.nurul);
    expect((await stepsOf(id)).map((s) => s.kind)).toEqual(['direct_manager', 'third_level_manager', 'hr_admin']);
    expect(await inbox(line[2]!), 'not before the first has approved').toEqual([]);
    await approve(line[0]!, id);
    expect(await inbox(line[2]!)).toEqual([id]);
    expect(await approve(line[2]!, id)).toMatchObject({ advancedTo: 'hr_admin' });
  });

  it('date by date: the person at that level decides the dates, a person at another does not', async () => {
    const line = await ladder('first', 4);
    await f.levels(['third_level_manager']);
    await f.dateByDate(true);
    const id = await f.apply(f.nurul), decisions = [0, 1, 2].map((n) => ({ leaveDate: addDays(MON, n), decision: 'approved' as const }));
    for (const who of [line[0]!, line[1]!, line[3]!]) await expect(decideLeaveDates(who.ctx, { leaveRequestId: id, decisions }), who.name).rejects.toThrow(REFUSED);
    await decideLeaveDates(line[2]!.ctx, { leaveRequestId: id, decisions });
    expect(await f.status(id)).toBe('approved');
  });

  it.each(LEVELS)('level %i (%s): applied for by HR, decided on behalf of, and applied again after a rejection, it is the same person each time', async (depth, kind) => {
    const line = await ladder(), holder = line[depth - 1]!, others = line.filter((who) => who !== holder), hana = await f.hire('Hana Resources', 'hr_admin');
    await f.levels([kind, 'hr_admin']);
    const filed = (await requestLeave(hana.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId, startDate: addDays(MON, 7), endDate: addDays(MON, 9), reason: 'Filed by HR', today: APPLY_ON })).leaveRequestId;
    expect(await inbox(holder)).toEqual([filed]);
    const original = await f.apply(f.nurul);
    const behalf = (approver: Person) => decideLeaveOnBehalf(hana.ctx, { leaveRequestId: original, onBehalfOfEmploymentId: approver.employmentId, decision: 'rejected', rejectReason: 'Stock count', note: 'On leave this week', expectedStepIndex: 0 });
    for (const who of others) await expect(behalf(who), who.name).rejects.toMatchObject({ code: 'notApprover' });
    expect(await behalf(holder)).toMatchObject({ status: 'rejected' });
    const again = (await resubmitLeave(f.nurul.ctx, { originalId: original, leaveTypeId: f.b.annualLeaveTypeId, startDate: MON, endDate: addDays(MON, 2), reason: 'Once more', attachment: 'none', today: APPLY_ON })).leaveRequestId;
    expect(await stepsOf(again)).toEqual([{ kind, status: 'pending' }, { kind: 'hr_admin', status: 'pending' }]);
    expect((await inbox(holder)).sort()).toEqual([filed, again].sort());
    expect(await approve(holder, again)).toMatchObject({ advancedTo: 'hr_admin' });
  });

  it('a level nobody holds is skipped, and a submitted request keeps the levels it was given', async () => {
    const line = await ladder('first', 2);
    await f.levels(['third_level_manager', 'manager_manager', 'hr_admin']);
    const id = await f.apply(f.nurul);
    expect((await stepsOf(id)).map((s) => s.kind)).toEqual(['manager_manager', 'hr_admin']);
    // HR changes the workflow afterwards: the waiting request does not follow it, the next one does.
    await f.levels(['direct_manager', 'hr_admin']);
    expect((await stepsOf(id)).map((s) => s.kind)).toEqual(['manager_manager', 'hr_admin']);
    expect(await approve(line[1]!, id)).toMatchObject({ advancedTo: 'hr_admin' });
    expect((await stepsOf(await f.apply(f.nurul, 1))).map((s) => s.kind)).toEqual(['direct_manager', 'hr_admin']);
  });

  it('waits for HR when the line gets shorter or that person leaves, and says so', async () => {
    const line = await ladder('first', 3), third = line[2]!;
    await f.levels(['third_level_manager']);
    const shorter = await f.apply(f.nurul);
    await owner.db.update(schema.reportingLine).set({ validTo: addDays(TODAY, -1) }).where(lineOf(line[1]!));
    await expect(approve(line[0]!, shorter)).rejects.toThrow('No third-level superior is recorded for this employee — an admin must decide');
    expect(await inbox(third)).toEqual([]);
    expect((await ownLeaveApprovalTrails(f.nurul.ctx, [shorter])).get(shorter)!.steps[0]).toMatchObject({ kind: 'third_level_manager', approverName: null });
    expect(await approve(f.hr, shorter)).toMatchObject({ status: 'approved' });

    await owner.db.update(schema.reportingLine).set({ validTo: null }).where(lineOf(line[1]!));
    const left = await f.apply(f.nurul, 1);
    expect(await inbox(third)).toEqual([left]);
    await owner.db.update(schema.employment).set({ terminatedOn: addDays(TODAY, -1) }).where(eq(schema.employment.id, third.employmentId));
    await expect(inbox(third), 'a login whose employment ended opens no inbox').rejects.toThrow('Assigned work is unavailable for this principal');
    expect(await waitingFor(third)).toEqual(NOTHING);
    await expect(approve(third, left)).rejects.toThrow();
    expect(await stepsOf(left)).toEqual([{ kind: 'third_level_manager', status: 'pending' }]);
    await expect(approve(line[0]!, left)).rejects.toThrow('Only the third-level superior or HR can decide this leave request');
    expect(await approve(f.hr, left)).toMatchObject({ status: 'approved' });
  });
});

describe('turn access for a superior in another company', () => {
  it.each(LEVELS.slice(1))('level %i (%s): nothing before the turn, the approved fields during it, nothing after it', async (depth, kind) => {
    const line = await ladder('second'), holder = line[depth - 1]!, others = line.slice(1).filter((who) => who !== holder);
    await f.levels(['direct_manager', kind]);
    const id = await f.apply(f.nurul), before = await balance();
    const nobody = async (who: Person, request = id) => {
      expect([who.name, await waitingFor(who), await outsideLeaveRequest(who.ctx, request), await inbox(who), await directReads(who)]).toEqual([who.name, NOTHING, null, [], SEES_NOTHING]);
      await expect(approve(who, request), who.name).rejects.toThrow(NOT_FOUND);
    };
    for (const who of line.slice(1)) await nobody(who);
    expect(await approve(f.manager, id)).toMatchObject({ status: 'pending', advancedTo: kind });

    for (const who of others) await nobody(who);
    expect(await waitingFor(holder)).toEqual({ requests: [id], cancellations: [] });
    expect(await outsideLeaveRequest(holder.ctx, id)).toMatchObject({ id, employee: 'Nurul Aina', company: 'Contoh Retail Sdn Bhd', leaveType: 'Annual Leave', startDate: MON,
      endDate: addDays(MON, 2), days: '3.00', reason: 'My cousin\'s wedding', hasDocument: false, currentStepIndex: 1, currentStepKind: kind, stepCount: 2 });
    expect((await pendingLeaveTaskMetadata(holder.ctx)).map((t) => t.id)).toEqual([id]);
    const turn = await approvalsLeaveTurn(holder.ctx, { decisions: true });
    expect([[...turn.decides!.leave], turn.outside.requests.map((r) => r.id)]).toEqual([[id], [id]]);
    expect(await directReads(holder), 'the rows stay closed, with everything beside them').toEqual(SEES_NOTHING);
    expect(await approve(holder, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance()).toBe(3);
    await nobody(holder);

    const cancellation = await f.cancel(f.nurul, id, [MON]);
    expect(await waitingFor(holder)).toEqual(NOTHING);
    await decideLeaveCancellation(f.manager.ctx, { cancellationRequestId: cancellation, decision: 'approved' });
    for (const who of others) {
      expect([who.name, await waitingFor(who), await outsideLeaveCancellation(who.ctx, cancellation)]).toEqual([who.name, NOTHING, null]);
      await expect(decideLeaveCancellation(who.ctx, { cancellationRequestId: cancellation, decision: 'approved' }), who.name).rejects.toThrow(/not found/);
    }
    expect(await waitingFor(holder)).toEqual({ requests: [], cancellations: [cancellation] });
    expect(await outsideLeaveCancellation(holder.ctx, cancellation)).toMatchObject({ currentStepIndex: 1, currentStepKind: kind, stepCount: 2, cancelDates: [MON] });
    expect((await pendingLeaveCancellationTaskMetadata(holder.ctx)).map((t) => t.id)).toEqual([cancellation]);
    expect(await decideLeaveCancellation(holder.ctx, { cancellationRequestId: cancellation, decision: 'approved' })).toMatchObject({ status: 'approved' });
    expect(before - await balance()).toBe(2);
    expect(await waitingFor(holder)).toEqual(NOTHING);
    expect(await directReads(holder)).toEqual(SEES_NOTHING);
  });

  it.each(['first', 'second'] as const)('a former superior loses the request the moment HR corrects the line, and the new one has it (%s company)', async (at) => {
    const line = await ladder(at, 4), former = line[2]!, gita = await f.hire('Gita New', 'manager', at);
    await f.levels(['third_level_manager', 'hr_admin']);
    const id = await f.apply(f.nurul);
    expect([await inbox(former), await inbox(gita)]).toEqual([[id], []]);
    await replaceSuperior(line[1]!, gita);
    expect([await inbox(former), await inbox(gita)]).toEqual([[], [id]]);
    expect([await waitingFor(former), await outsideLeaveRequest(former.ctx, id), await directReads(former)]).toEqual([NOTHING, null, SEES_NOTHING]);
    await expect(approve(former, id)).rejects.toThrow(NOT_FOUND);
    // The person above the former superior held no level here before and holds none now. In the first company they still head
    // Nurul's department (the former superior works there and reports to them), so they see the request as any head does and
    // are told who decides; in the second company there is nothing to see.
    expect([await inbox(line[3]!), await waitingFor(line[3]!)]).toEqual([[], NOTHING]);
    await expect(approve(line[3]!, id)).rejects.toThrow(at === 'first' ? 'Only the third-level superior or HR can decide this leave request' : NOT_FOUND);
    expect((await stepsOf(id))[0], 'nobody of the three moved it').toEqual({ kind: 'third_level_manager', status: 'pending' });
    expect((await ownLeaveApprovalTrails(f.nurul.ctx, [id])).get(id)!.steps[0]).toMatchObject({ approverName: 'Gita New' });
    expect(await approve(gita, id)).toMatchObject({ advancedTo: 'hr_admin' });
  });

  it('nobody gets a turn for their own request, and an AI agent under the approver’s login gets none', async () => {
    const line = await ladder('second', 3), third = line[2]!;
    await f.levels(['third_level_manager']);
    const id = await f.apply(f.nurul);
    // The third person now reports to Nurul: Nurul is two steps above them, never above Nurul.
    await addLine(third, f.nurul.employmentId);
    expect([await inbox(f.nurul), await waitingFor(f.nurul)]).toEqual([[], NOTHING]);
    await expect(approve(f.nurul, id)).rejects.toThrow('You cannot decide your own leave request');
    const listed = (agent: boolean) => withTenant(third.ctx, async (tx) => {
      if (agent) await tx.execute(sql`select set_config('app.ai_agent_acting','{"v":1}',true)`);
      return (await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.leave_waiting_outside('leave.application')`))[0]!.n;
    });
    expect([await listed(false), await listed(true)]).toEqual([1, 0]);
    expect(await approve(third, id)).toMatchObject({ status: 'approved' });
  });
});

describe('the service and the database give one answer', () => {
  /** What each door says about the four waiting requests, one at each level from the second to the fifth. */
  const answers = async (who: Person, requests: string[]) => {
    const gate: number[] = [];
    for (const [i, kind] of SUPERIOR_LEVEL_KINDS.slice(1).entries()) {
      const allowed = await withTenant(who.ctx, (tx) => assertHigherSuperiorTx(tx, who.ctx, f.nurul.employmentId, kind, 'leave request', 'leave.application')).then(() => true, (e: Error) => { expect(e.message).toMatch(/can decide this leave request/); return false; });
      if (allowed) gate.push(i + 2);
    }
    const levelsOf = (ids: string[]) => ids.map((id) => requests.indexOf(id) + 2).sort();
    return { gate, tasks: levelsOf((await pendingLeaveTaskMetadata(who.ctx)).map((t) => t.id)), database: levelsOf((await waitingFor(who)).requests) };
  };
  const agreed = (levels: number[]) => ({ gate: levels, tasks: levels, database: levels });
  const oneAtEachLevel = async () => {
    const out: string[] = [];
    for (const [week, kind] of SUPERIOR_LEVEL_KINDS.slice(1).entries()) { await f.levels([kind, 'hr_admin']); out.push(await f.apply(f.nurul, week)); }
    return out;
  };

  it('superiors in another company: exactly their own level', async () => {
    const line = await ladder('second'), requests = await oneAtEachLevel(), stranger = await f.hire('Stella Stranger', 'employee', 'second');
    for (const [i, who] of line.slice(1).entries()) expect([who.name, await answers(who, requests)]).toEqual([who.name, agreed(i < 4 ? [i + 2] : [])]);
    expect(await answers(stranger, requests)).toEqual(agreed([]));
  });

  it('stand-ins: the level of the person they cover, and only where one cover reaches the employee and everybody between', async () => {
    const line = await ladder(), requests = await oneAtEachLevel(), standIns: Person[] = [];
    for (const [i, covered] of line.slice(1).entries()) { const who = await f.hire(`Sara Standin ${i + 2}`); await f.coverFor(covered, who); standIns.push(who); }
    for (const [i, who] of standIns.entries()) expect([who.name, await answers(who, requests)]).toEqual([who.name, agreed(i < 4 ? [i + 2] : [])]);
    // A cover for claims, and one that has ended, answer for nothing.
    const claims = await f.hire('Clara Claims'), ended = await f.hire('Eddy Ended');
    await f.coverFor(line[3]!, claims, 'claims');
    await f.coverFor(line[3]!, ended);
    await owner.db.update(schema.reportingLine).set({ validTo: addDays(TODAY, -1) }).where(eq(schema.reportingLine.managerEmploymentId, ended.employmentId));
    for (const who of [claims, ended]) expect([who.name, await answers(who, requests)]).toEqual([who.name, agreed([])]);
    // The third person moves to another company: covers that stop at this one no longer reach the levels above them.
    await owner.db.update(schema.employment).set({ companyId: f.secondCompanyId }).where(eq(schema.employment.id, line[2]!.employmentId));
    const after = [];
    for (const who of standIns) after.push(await answers(who, requests));
    expect(after).toEqual([[2], [3], [], [], []].map(agreed));
    // And the two who are still reached decide.
    expect(await approve(standIns[0]!, requests[0]!)).toMatchObject({ advancedTo: 'hr_admin' });
    expect(await approve(standIns[1]!, requests[1]!)).toMatchObject({ advancedTo: 'hr_admin' });
    for (const id of requests.slice(2)) await expect(approve(standIns[2]!, id)).rejects.toThrow(NOT_FOUND);
  });

  it('the employee’s own superior never clears a higher level by standing in for it', async () => {
    const line = await ladder('first', 3);
    await f.coverFor(line[1]!, f.manager);
    await f.levels(['manager_manager', 'hr_admin']);
    const id = await f.apply(f.nurul);
    expect(await inbox(f.manager)).toEqual([]);
    await expect(approve(f.manager, id)).rejects.toThrow("Only the manager's manager or HR can decide this leave request");
    expect(await approve(line[1]!, id)).toMatchObject({ advancedTo: 'hr_admin' });
  });
});

describe('what a save refuses', () => {
  const save = (levels: unknown[], ctx: SessionContext = f.hr) => createApprovalTemplate(ctx, { name: `Fictional ${randomUUID().slice(0, 6)}`, description: null, levels });

  it('the same superior level twice in one level, wherever it stands, on a new template and on a saved one', async () => {
    const twice = [
      [{ kind: 'third_level_manager', alternates: ['third_level_manager'] }],
      ['hr_admin', { kind: 'direct_manager', source: 1, alternates: [{ kind: 'hr_admin', source: 2 }, { kind: 'direct_manager', source: 3 }], sequentialSources: true }],
    ];
    for (const levels of twice) await expect(save(levels)).rejects.toThrow('The same Direct Superior level is chosen twice in one approval level');
    const { id } = await save(['direct_manager']);
    await expect(updateApprovalTemplate(f.hr, id, { name: 'Fictional', description: null, levels: twice[0]! })).rejects.toThrow('chosen twice');
    // The same level in two approval levels is two decisions, and different levels in one are two people.
    await save(['third_level_manager', 'third_level_manager']);
    await save([{ kind: 'direct_manager', alternates: ['manager_manager', 'third_level_manager', 'fourth_level_manager', 'fifth_level_manager'] }]);
  });

  it('a level that does not exist, and a person who is no administrator', async () => {
    await expect(save(['sixth_level_manager'])).rejects.toThrow();
    for (const who of [f.nurul, f.manager]) await expect(save(['third_level_manager'], who.ctx), who.name).rejects.toThrow();
expect(await owner.db.select().from(schema.leaveApprovalTemplate), 'nothing was saved').toEqual([]);
  });

  it('people in one Selected Employees source under Everyone Needs to Approve are asked one after another, in the order shown', async () => {
    const [omar, aina] = [await f.hire('Omar One', 'employee', 'second'), await f.hire('Aina Two', 'employee', 'second')];
    const level = { kind: 'specific_employee', employmentId: aina.employmentId, source: 1, alternates: [{ kind: 'specific_employee', employmentId: omar.employmentId, source: 2 }], sequentialSources: true, mode: 'all_required' };
    expect(approvalSourcesOf(sanitizeApprovalLevels([level])[0]!)).toHaveLength(2);
    await f.levels([level]);
    const id = await f.apply(f.nurul);
    expect([(await waitingFor(aina)).requests, (await waitingFor(omar)).requests]).toEqual([[id], []]);
    expect(await approve(aina, id)).toMatchObject({ status: 'pending' });
    expect([(await waitingFor(aina)).requests, (await waitingFor(omar)).requests]).toEqual([[], [id]]);
    expect(await approve(omar, id)).toMatchObject({ status: 'approved' });
  });
});

describe('the employees the page finds and names', () => {
  /** An HR Admin whose role was given for the first company only. */
  const hrOfFirst = async (): Promise<SessionContext> => {
    const hana = await f.hire('Hana Resources', 'hr_admin');
    await owner.db.update(schema.roleAssignment).set({ companyId: f.b.companyId }).where(eq(schema.roleAssignment.appUserId, hana.ctx.userId!));
    return { ...hana.ctx, grants: [{ role: 'hr_admin', companyId: f.b.companyId }] };
  };

  it('never another company’s employee, by search or by id, and says who has left', async () => {
    const hr = await hrOfFirst(), leaver = await f.hire('Lily Leaver');
    await owner.db.update(schema.employment).set({ terminatedOn: addDays(TODAY, -30) }).where(eq(schema.employment.id, leaver.employmentId));
    const all = await searchEmployeePicks(hr, { search: '', left: true });
    expect(all.rows.map((r) => [r.name, r.left])).toEqual([['Hana Resources', false], ['Lily Leaver', true], ['Marcus Manager', false], ['Nurul Aina', false]]);
    expect(all.total).toEqual({ count: 4, capped: false });
    expect((await searchEmployeePicks(hr, { search: 'Daniel', left: true })).rows).toEqual([]);
    expect((await searchEmployeePicks(f.hr, { search: 'Daniel', left: true })).rows.map((r) => r.id), 'the group administrator finds them').toEqual([f.daniel.employmentId]);
    // The other screens that search do not ask who has left, and their answer does not change.
    expect((await searchEmployeePicks(hr, { search: 'Lily' })).rows).toEqual([expect.not.objectContaining({ left: expect.anything() })]);

    const ids = [f.daniel.employmentId, leaver.employmentId, f.nurul.employmentId, f.nurul.employmentId, randomUUID(), 'not-an-id'];
    expect((await readEmployeePicks(hr, ids)).map((r) => [r.id, r.name, r.left])).toEqual([[leaver.employmentId, 'Lily Leaver', true], [f.nurul.employmentId, 'Nurul Aina', false]]);
    expect((await readEmployeePicks(f.hr, ids)).map((r) => r.name)).toEqual(['Daniel Lim', 'Lily Leaver', 'Nurul Aina']);
    expect(await readEmployeePicks(hr, [])).toEqual([]);
  });
});
