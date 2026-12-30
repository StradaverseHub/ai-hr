/**
 * Board dea9ee30, owner decision D5 of 30 December 2026: DAILY ACCRUAL DAYS ARE ADDED AT ONCE WHEN SOMEONE NEEDS THEM FOR AN
 * APPLICATION, on the real services and a real database.
 *
 *  - An application, an edited one, Emergency Leave and the final approval add what was earned since the last month end when the
 *    balance does not cover them, before the balance is judged and before days become unpaid. The preview, and the assistant's, show
 *    the same figure and write nothing. A refused application leaves no row.
 *  - Two applications at one moment, and one beside the nightly run, give the days once.
 *  - One balance explained says what was earned since and when it is added. Reading adds nothing.
 *  - With the schedule off or never saved, or with a balance that covers the days, it is as it was, statement by statement.
 *  - The engine writes inside its caller's locks only while this very transaction holds them.
 * On 10 July 2026 an employee has 0.5 days: 18.1 were added up to 30 June, and 1.0 has been earned since. All names are invented; no
 * figure depends on the day the test runs.
 */
import { desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { grantAssistant } from '../core/assistant-grant';
import { readOwnLeaveCandidateTx } from '../core/assistant-actions/own-leave-candidate';
import * as leave from '../core/leave';
import {
  decideLeave,
  editLeaveRequest,
  InsufficientLeaveBalanceError,
  InsufficientLeaveBalanceOnSubmitError,
  NegativeLeaveBalanceLimitExceededError,
  previewLeaveDeduction,
  requestLeave,
  UnpaidConsentRequiredError,
} from '../core/leave';
import { assertLeaveDependenciesOwnedTx, lockLeaveDependenciesTx, lockLeaveDependenciesWaitTx, lockLeaveDependencyReadConfigurationTx } from '../core/leave-dependency-lock';
import { runDueLeaveSchedules } from '../core/leave-entitlement-scheduler';
import { assignApprovalTemplate, createApprovalTemplate } from '../core/leave-approval-template';
import { setReportingLine } from '../core/org';
import { leaveEntitlementBreakdown } from '../core/read';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, createAppUser, entitledCtx, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, setModule, type Base } from './harness';
import { sumIn } from './helpers/leave-earning-world';
import { moment, scheduleWorld, type ScheduleWorld } from './helpers/leave-schedule-world';
import { observeStatements } from './helpers/statement-observer';

type Person = { employmentId: string; personId: string; ctx: SessionContext };
const TODAY = '2026-07-10', MON = '2026-07-13', TUE = '2026-07-14', WED = '2026-07-15';
const GIVEN = ['18 on 2026-06-29 accrual', '0.1 on 2026-06-30 accrual'];
let b: Base;
let w: ScheduleWorld;
let aina: Person;
beforeAll(migrateTestDb);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

async function person(name: string, role: 'employee' | 'manager' = 'employee', hiredOn?: string): Promise<Person> {
  const employmentId = await w.hire(name, hiredOn);
  const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId));
  const userId = await createAppUser(b.tenantId, personId, role);
  return { employmentId, personId, ctx: { tenantId: b.tenantId, userId, personId, roles: [role], entitlements: harnessSnapshot(b.tenantId) } };
}
/** HR's own correction of a balance, of which the engine knows nothing. */
const correct = (who: Person, days: number, on = '2026-07-01') => owner.db.insert(schema.leaveLedger)
  .values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: w.annual, entryType: 'adjustment', days: days.toFixed(2), effectiveOn: on });

beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = scheduleWorld(b);
  vi.setSystemTime(moment('2026-01-02T09:00'));
  // A tenth of a day for every day of the year.
  await w.setType(w.annual, { accrualMethod: 'earned_daily', counting: 'working_days', allowNegativeBalance: false, carryForwardMax: '2' });
  await seedEntitlement(w.ctx, { leaveTypeId: w.annual, annualDays: 36.5, validFrom: '2020-01-01' });
  aina = await person('Fictional Aina');
  await w.schedule(w.annual, '2026-06-28T09:00');
  await w.look('2026-06-29T00:01');
  await w.look('2026-06-30T00:01');
  await correct(aina, -17.6);
});

type Asked = Partial<Parameters<typeof requestLeave>[1]>;
const wanted = (who: Person, startDate: string, endDate: string, over: Asked = {}) => ({ employmentId: who.employmentId, leaveTypeId: w.annual, startDate, endDate, reason: 'Fictional reason', ...over });
const file = (who: Person, startDate: string, endDate: string, over: Asked = {}) => requestLeave(who.ctx, wanted(who, startDate, endDate, over));
const apply = (who: Person, startDate: string, endDate: string, over: Asked = {}, day = TODAY) => w.on(day, () => file(who, startDate, endDate, over));
const accruals = async (who: Person) => (await w.rows(who.employmentId)).filter((r) => r.endsWith('accrual'));
const requests = async () => (await owner.db.select().from(schema.leaveRequest)).map((r) => [r.startDate, Number(r.days), r.unpaidDays === null ? null : Number(r.unpaidDays), r.status]);
/** What a refused application may not change. */
const everything = async () => ({ ...(await w.stored()), requests: await requests(), rows: await w.rows(aina.employmentId) });

describe('an application', () => {
  it('gets the days it needs, once, with the event of what was added', async () => {
    await apply(aina, MON, MON);
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual']);
    expect(await requests()).toEqual([[MON, 1, null, 'pending']]);
    const [event] = await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'leave.earned-accrual.run')).orderBy(desc(schema.domainEvent.sequence)).limit(1);
    expect([event.actorType, event.actorId, (event.payload as { granted: number }).granted]).toEqual(['user', aina.ctx.userId, 1]);
    // Half a day is left. Nothing has been earned since on the same day, and tomorrow's tenth does not cover a whole one.
    await expect(apply(aina, TUE, TUE)).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    await expect(apply(aina, TUE, TUE, {}, '2026-07-11')).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    expect(await accruals(aina)).toHaveLength(3);
    await w.look('2026-07-31T00:01');
    expect((await accruals(aina)).slice(3)).toEqual(['2.1 on 2026-07-31 accrual']);
  }, 120_000);

  it('that is refused leaves no row behind', async () => {
    const before = await everything();
    await expect(apply(aina, MON, TUE)).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    expect(await everything()).toEqual(before);
    // Below zero is allowed for this leave type, but not that far.
    await w.setType(w.annual, { allowNegativeBalance: true, maxNegativeBalance: '1' });
    await expect(apply(aina, MON, WED)).rejects.toThrow(NegativeLeaveBalanceLimitExceededError);
    expect(await everything()).toEqual(before);
    await apply(aina, MON, TUE);
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual']);
  }, 120_000);

  it('takes them before a day beyond the balance becomes unpaid', async () => {
    await w.setType(w.annual, { allowUnpaidLeave: true });
    await apply(aina, MON, TUE);
    expect(await requests()).toEqual([[MON, 2, 0.5, 'pending']]);
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual']);
  }, 60_000);

  it('for a leave type that uses this balance adds them to this balance', async () => {
    const family = await w.addType('FAMILY', 'Fictional Family Leave', { counting: 'working_days', allowNegativeBalance: false, balanceSourceTypeId: w.annual });
    await apply(aina, MON, MON, { leaveTypeId: family });
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual']);
    expect(await w.rows(aina.employmentId, family)).toEqual([]);
  }, 60_000);

  it('in January, after a missed 31 December: the old year first, then its carry, then the new year', async () => {
    const shown = await w.on('2027-01-05', () => previewLeaveDeduction(aina.ctx, wanted(aina, '2027-01-06', '2027-01-07')));
    expect(shown).toMatchObject({ days: 2, balanceAvailable: 2.5, balanceAfter: 0.5 });
    expect(await accruals(aina)).toEqual(GIVEN);
    await apply(aina, '2027-01-06', '2027-01-07', {}, '2027-01-05');
    expect((await w.rows(aina.employmentId)).slice(-3).sort()).toEqual(['-16.9 on 2027-01-01 adjustment', '0.5 on 2027-01-05 accrual', '18.4 on 2026-12-31 accrual']);
    await w.look('2027-01-06T00:01');
    await w.look('2027-01-31T00:01');
    expect([sumIn(await accruals(aina), 2026), sumIn(await accruals(aina), 2027)]).toEqual([36.5, 3.1]);
  }, 120_000);

  it('while HR has to review a correction first is judged on the balance as it stands', async () => {
    await owner.client`insert into domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, subject_employment_id, payload)
      values (${b.tenantId}::uuid, 'employment', ${aina.employmentId}::uuid, 'employment.information.corrected', 'system', ${aina.employmentId}::uuid, ${JSON.stringify({ effectiveOn: '2026-12-01' })}::jsonb)`;
    const before = await everything();
    await expect(apply(aina, MON, MON)).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    expect(await everything()).toEqual(before);
  }, 60_000);
});

describe('at the same moment', () => {
  /** On 20 July 2.0 days have been earned since 30 June. */
  const DAY = '2026-07-20';

  it('two applications of one employee: both fit, and the days are added once', async () => {
    await w.on(DAY, () => Promise.all([file(aina, '2026-07-21', '2026-07-21'), file(aina, '2026-07-22', '2026-07-22')]));
    expect(await accruals(aina)).toEqual([...GIVEN, '2 on 2026-07-20 accrual']);
    expect((await requests()).map((r) => r[1])).toEqual([1, 1]);
  }, 60_000);

  it('two applications of one employee: only one fits, and the other one is refused', async () => {
    const answers = await w.on(DAY, () => Promise.allSettled([file(aina, '2026-07-21', '2026-07-22'), file(aina, '2026-07-23', '2026-07-24')]));
    expect(answers.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((answers.find((a) => a.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(InsufficientLeaveBalanceOnSubmitError);
    expect(await accruals(aina)).toEqual([...GIVEN, '2 on 2026-07-20 accrual']);
    expect(await requests()).toHaveLength(1);
  }, 60_000);

  it('an application and the nightly run of the month end', async () => {
    const others = [await person('Fictional Badrul'), await person('Fictional Chitra')];
    const { errors, runs } = await w.on('2026-07-31', async () => {
      const now = moment('2026-07-31T00:01');
      const [summary] = await Promise.all([runDueLeaveSchedules(owner.db, { now }), file(aina, '2026-08-03', '2026-08-05')]);
      return summary;
    });
    expect(errors).toEqual([]);
    expect(runs.map((r) => [r.status, r.failed])).toEqual([['completed', 0], ['completed', 0]]);
    expect(await requests()).toEqual([['2026-08-03', 3, null, 'pending']]);
    expect((await accruals(aina)).slice(2)).toEqual(['3.1 on 2026-07-31 accrual']);
    for (const other of others) expect(sumIn(await accruals(other), 2026)).toBe(21.2);
  }, 120_000);
});

describe('what is shown before an application is sent', () => {
  it('counts the days and writes nothing; a balance that covers the days is shown as it is', async () => {
    const before = await everything();
    const preview = (startDate: string, endDate: string, over: Asked = {}) => w.on(TODAY, () => previewLeaveDeduction(aina.ctx, { ...wanted(aina, startDate, endDate, over), includeAvailableBalance: true }));
    expect(await preview(MON, MON)).toMatchObject({ days: 1, balanceAvailable: 1.5, balanceAfter: 0.5, availableBalance: 1.5, availableAfter: 0.5 });
    expect(await preview(MON, MON, { durationType: 'half_day_am' })).toMatchObject({ days: 0.5, balanceAvailable: 0.5, availableBalance: 0.5 });
    await w.setType(w.annual, { allowUnpaidLeave: true });
    expect(await preview(MON, WED)).toMatchObject({ days: 3, balanceAvailable: 1.5, unpaidDays: 1.5 });
    expect(await everything()).toEqual(before);
  }, 60_000);

  it('is the same in the assistant', async () => {
    await setModule(b.tenantId, 'assistant', 'active');
    await grantAssistant(w.ctx, { appUserId: aina.ctx.userId! });
    const ctx: SessionContext = { ...(await entitledCtx(b, ['employee'])), userId: aina.ctx.userId, personId: aina.personId, grants: [{ role: 'employee', companyId: null }] };
    const selection = { employmentId: aina.employmentId, leaveTypeId: w.annual };
    const nomination = { action: 'leave.apply', contractVersion: 1, ...selection, date: MON, durationType: 'full_day' };
    const before = await everything();
    const outcome = await w.on(TODAY, () => withTenant(ctx, (tx) => readOwnLeaveCandidateTx(tx, ctx, nomination, selection, { reason: 'Fictional reason', employeeRemark: 'Fictional remark' }, 'en')));
    expect(outcome.kind).toBe('candidate');
    if (outcome.kind === 'candidate') expect(outcome.candidate).toMatchObject({ deductionDays: 1, availableBalance: 1.5, estimatedAvailableAfter: 0.5 });
    expect(await everything()).toEqual(before);
  }, 60_000);
});

describe('one balance, explained', () => {
  const read = async (who: Person, day: string, ctx: SessionContext = who.ctx, leaveTypeId = w.annual) => {
    const seen = await observeStatements(() => w.on(day, () => leaveEntitlementBreakdown(ctx, who.employmentId, leaveTypeId, day, 'en', { derivation: true })));
    const rule = seen.result!.derivation!.earned.byRule!;
    return { said: { balance: seen.result!.balance, next: rule.nextChangeOn, waiting: rule.waiting }, credits: seen.result!.derivation!.earned.credits.length, statements: seen.statements.map((s) => s.sql) };
  };

  it('says what was earned since and when it is added, for the employee and for HR, and adds nothing by being read', async () => {
    const before = await everything();
    for (const ctx of [aina.ctx, w.ctx]) {
      expect((await read(aina, TODAY, ctx)).said).toEqual({ balance: 0.5, next: '2026-07-31', waiting: { days: 1, addedOn: '2026-07-31' } });
      expect((await read(aina, '2026-06-30', ctx)).said, 'nothing waits on the day of a month end').toEqual({ balance: 18.1, next: '2026-07-31', waiting: undefined });
    }
    expect(await everything()).toEqual(before);
    await apply(aina, MON, MON);
    const after = await read(aina, TODAY);
    expect([after.said, after.credits], 'added for the application: a line of its own').toEqual([{ balance: 1.5, next: '2026-07-31', waiting: undefined }, 3]);
    await owner.db.update(schema.employment).set({ terminatedOn: '2026-07-20' }).where(eq(schema.employment.id, aina.employmentId));
    expect((await read(aina, '2026-07-12')).said).toEqual({ balance: 1.5, next: '2026-07-20', waiting: { days: 0.2, addedOn: '2026-07-20' } });
  }, 120_000);

  it('on the last and the first day of a year, and of a month', async () => {
    const none = { waiting: undefined };
    expect((await read(aina, '2026-12-31')).said, '31 December, before its run').toEqual({ balance: 0.5, next: '2026-12-31', waiting: { days: 18.4, addedOn: '2026-12-31' } });
    await w.look('2026-12-31T00:01');
    expect((await read(aina, '2026-12-31')).said, 'after it: no more in this leave year').toEqual({ balance: 18.9, next: null, ...none });
    expect((await read(aina, '2027-01-01')).said, '1 January, before its run').toMatchObject({ next: '2027-01-31', waiting: { days: 0.1, addedOn: '2027-01-31' } });
    // The carry is cut to its 2 days that night, and the day's tenth comes with it.
    await w.look('2027-01-01T00:01');
    expect((await read(aina, '2027-01-01')).said).toEqual({ balance: 2.1, next: '2027-01-31', ...none });
    expect((await read(aina, '2027-01-31')).said).toEqual({ balance: 2.1, next: '2027-01-31', waiting: { days: 3, addedOn: '2027-01-31' } });
    await w.look('2027-01-31T00:01');
    expect((await read(aina, '2027-01-31')).said).toEqual({ balance: 5.1, next: '2027-02-28', ...none });
    expect((await read(aina, '2027-02-01')).said).toEqual({ balance: 5.1, next: '2027-02-28', waiting: { days: 0.1, addedOn: '2027-02-28' } });
  }, 180_000);

  it('for a joiner of this year whose leave year began on the day of joining: the group they are in on the day of the credit decides', async () => {
    // Joined on 1 June 2026: 214 days to 31 December, 245 to 31 January. The leave year ends on 31 May 2027.
    const joiner = await person('Fictional Joiner', 'employee', '2026-06-01');
    const type = async (code: string, over: Parameters<ScheduleWorld['schedule']>[2]) => {
      const id = await w.addType(code, `Fictional ${code} Leave`, { role: 'annual', accrualMethod: 'earned_daily', yearCycleOverride: 'a2a', carryForwardMax: '50' });
      await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: 36.5, validFrom: '2020-01-01' });
      await w.schedule(id, '2026-12-30T09:00', over);
      return id;
    };
    const joinersOnly = await type('JOINERS', { existing: false }), both = await type('BOTH', {}), existingOnly = await type('EXISTING', { newJoiners: false });
    const said = async (id: string, day: string) => (({ next, waiting }) => ({ next, waiting: waiting?.addedOn }))((await read(joiner, day, w.ctx, id)).said);
    await w.look('2026-12-31T00:01');
    expect([await said(joinersOnly, '2026-12-31'), await said(joinersOnly, '2027-01-01')], 'only New Joiners').toEqual([{ next: null, waiting: undefined }, { next: null, waiting: undefined }]);
    expect(await said(both, '2026-12-31')).toEqual({ next: '2027-01-31', waiting: undefined });
    expect(await said(existingOnly, '2026-12-31')).toEqual({ next: '2027-01-31', waiting: '2027-01-31' });
    // And that is what the runs do.
    for (const day of ['2027-01-01', '2027-01-31']) await w.look(`${day}T00:01`);
    const given = async (id: string) => (await w.rows(joiner.employmentId, id)).filter((r) => r.endsWith('accrual'));
    expect([await given(joinersOnly), await given(both), await given(existingOnly)])
      .toEqual([['21.4 on 2026-12-31 accrual'], ['21.4 on 2026-12-31 accrual', '3.1 on 2027-01-31 accrual'], ['24.5 on 2027-01-31 accrual']]);
  }, 180_000);

  it('without a schedule it is as it was: a day at a time, and not a statement more', async () => {
    const on = await read(aina, TODAY);
    await w.schedule(w.annual, '2026-07-10T09:00', { enabled: false });
    const off = await read(aina, TODAY);
    expect(off.said).toEqual({ balance: 0.5, next: '2026-07-11', waiting: undefined });
    expect(off.statements).toEqual(on.statements);
  }, 60_000);
});

describe('later in the life of an application', () => {
  it('an edit gets the days it needs; one that is refused leaves no row and no change', async () => {
    await correct(aina, 0.5);
    const { leaveRequestId } = await apply(aina, MON, MON);
    expect(await accruals(aina), 'one day was covered').toEqual(GIVEN);
    const before = await everything();
    const edit = (endDate: string) => w.on(TODAY, () => editLeaveRequest(aina.ctx, { leaveRequestId, leaveTypeId: w.annual, startDate: MON, endDate, reason: 'Fictional reason' }));
    await expect(edit(WED)).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    expect(await everything()).toEqual(before);
    await edit(TUE);
    expect(await requests()).toEqual([[MON, 2, null, 'pending']]);
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual']);
  }, 60_000);

  it('the final approval counts what was earned meanwhile, before it refuses', async () => {
    const marcus = await person('Fictional Marcus', 'manager');
    await setReportingLine(w.ctx, { subordinateEmploymentId: aina.employmentId, managerEmploymentId: marcus.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
    // The Direct Superior alone decides, so their approval is the last one and runs under their own rights.
    const { id: templateId } = await createApprovalTemplate(w.ctx, { name: 'Fictional one level', description: null, levels: ['direct_manager'] });
    await assignApprovalTemplate(w.ctx, { templateId, companyIds: [b.companyId], leaveTypeIds: [w.annual] });
    await correct(aina, 0.5);
    const { leaveRequestId } = await apply(aina, '2026-07-27', '2026-07-28', {}, '2026-07-10');
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual']);
    const approve = (day: string) => w.on(day, () => decideLeave(marcus.ctx, { leaveRequestId, decision: 'approved', deciderEmploymentId: marcus.employmentId }));
    // HR takes a day and a half back. By 20 July one more day has been earned, by 25 July one and a half.
    await correct(aina, -1.5, '2026-07-15');
    const before = await everything();
    await expect(approve('2026-07-20')).rejects.toThrow(InsufficientLeaveBalanceError);
    expect(await everything()).toEqual(before);
    await approve('2026-07-25');
    expect(await requests()).toEqual([['2026-07-27', 2, null, 'approved']]);
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual', '1.5 on 2026-07-25 accrual']);
    expect(await w.rows(aina.employmentId)).toContain('-2 on 2026-07-27 debit');
  }, 60_000);

  it('Emergency Leave takes them before a day goes to unpaid leave', async () => {
    await w.addType('UNPAID', 'Fictional Unpaid Leave', { paid: false, counting: 'calendar_days' });
    const emergency = await w.addType('EMERGENCY', 'Fictional Emergency Leave', { counting: 'calendar_days' });
    await correct(aina, 0.5);
    const before = await everything();
    // Two days are covered. The third would be unpaid, which the employee has not agreed to.
    await expect(apply(aina, MON, WED, { leaveTypeId: emergency })).rejects.toThrow(UnpaidConsentRequiredError);
    expect(await everything()).toEqual(before);
    await apply(aina, MON, TUE, { leaveTypeId: emergency });
    const parts = await owner.db.select({ leaveTypeId: schema.leaveRequest.leaveTypeId, days: schema.leaveRequest.days }).from(schema.leaveRequest);
    expect(parts.map((p) => [p.leaveTypeId, Number(p.days)])).toEqual([[w.annual, 2]]);
    expect(await accruals(aina)).toEqual([...GIVEN, '1 on 2026-07-10 accrual']);
  }, 60_000);
});

describe('everybody else', () => {
  const texts = async (work: () => Promise<unknown>) => (await observeStatements(() => work().catch((error: unknown) => { if (!(error instanceof InsufficientLeaveBalanceOnSubmitError)) throw error; }))).statements.map((s) => s.sql);

  it('schedule off or never saved: refused as before, and not a statement more', async () => {
    const short = () => texts(() => apply(aina, MON, TUE));
    await short();
    const on = await short();
    await w.schedule(w.annual, '2026-07-10T09:00', { enabled: false });
    const off = await short();
    await owner.db.delete(schema.leaveTypeSchedule).where(eq(schema.leaveTypeSchedule.leaveTypeId, w.annual));
    const never = await short();
    await expect(apply(aina, MON, MON)).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    expect(off).toEqual(never);
    expect(on.length, 'non-vacuous: a short balance on a schedule asks the engine').toBeGreaterThan(off.length);
    expect(await accruals(aina)).toEqual(GIVEN);
    console.log('DAYS_WHEN_NEEDED ' + JSON.stringify({ label: 'refused application', schedule: on.length, without: off.length }));
  }, 60_000);

  it('a balance that covers the days: not a statement more, sent or only shown', async () => {
    await correct(aina, 9);
    const sent = (day: string) => texts(() => apply(aina, day, day));
    const shown = () => texts(() => w.on(TODAY, () => previewLeaveDeduction(aina.ctx, { ...wanted(aina, MON, MON), includeAvailableBalance: true })));
    await sent('2026-07-13');
    await shown();
    const on = [await sent('2026-07-14'), await shown()];
    await owner.db.delete(schema.leaveTypeSchedule).where(eq(schema.leaveTypeSchedule.leaveTypeId, w.annual));
    expect([await sent('2026-07-15'), await shown()]).toEqual(on);
    expect(await accruals(aina)).toEqual(GIVEN);
  }, 60_000);

  it('an employee group the schedule does not cover keeps today\'s balance', async () => {
    await w.schedule(w.annual, '2026-07-01T09:00', { existing: false });
    await expect(apply(aina, MON, MON)).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    expect(await accruals(aina)).toEqual(GIVEN);
  }, 60_000);
});

describe('the locks', () => {
  it('are asked of the transaction that writes: another employee, another transaction or a savepoint does not hold them', async () => {
    const badrul = await person('Fictional Badrul');
    const refusal = 'Leave dependency locks are not held by this transaction';
    const own = [aina.employmentId];
    for (const lock of [lockLeaveDependenciesWaitTx, lockLeaveDependenciesTx]) {
      await withTenant(w.ctx, async (tx) => {
        expect(() => assertLeaveDependenciesOwnedTx(tx, b.tenantId, own)).toThrow(refusal);
        await lockLeaveDependencyReadConfigurationTx(tx, b.tenantId);
        expect(() => assertLeaveDependenciesOwnedTx(tx, b.tenantId, own), 'the configuration alone').toThrow(refusal);
        await lock(tx, b.tenantId, own);
        assertLeaveDependenciesOwnedTx(tx, b.tenantId, own);
        expect(() => assertLeaveDependenciesOwnedTx(tx, b.tenantId, [])).toThrow(refusal);
        expect(() => assertLeaveDependenciesOwnedTx(tx, b.tenantId, [...own, badrul.employmentId])).toThrow(refusal);
        await tx.transaction(async (inner) => { expect(() => assertLeaveDependenciesOwnedTx(inner, b.tenantId, own)).toThrow(refusal); });
      });
    }
  }, 60_000);

  it('no other module can ask the engine to run without them', () => {
    const said = Object.keys(leave);
    expect(said).toContain('accrueEarnedLeave');
    for (const name of ['daysNotAddedTx', 'withinInterval', 'NO_DAYS_WAITING']) expect(said).not.toContain(name);
  });
});
