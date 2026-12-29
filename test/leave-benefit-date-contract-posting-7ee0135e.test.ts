/**
 * 7ee0135e revision 3, stage 1 — AN APPROVED CONTRACT POSTING, RUN BY SOMEBODY WHO IS NOT AN ADMINISTRATOR, FOR AN EMPLOYEE WHOSE
 * LEAVE FOLLOWS A LEAVE BENEFIT DATE.
 *
 * A renewal that starts before a promotion steps back over it and records it again (6421), so the employee is taken out of the
 * Job Grade and back in the approver's name. This is the real path: the fixture's released agreement, the approval by a member
 * of the posting group as the application's restricted database user (`ai_hr_app`), the job the worker applies on its own
 * connection, and the leave recalculation after it, as the approver again.
 *
 * The approver may not end a leave benefit date. The worker's connection may, so the date goes the way of every movement that
 * is recorded late (core/leave-benefit-date-keep.ts): ended by the step back, and carried on by a row with the same facts.
 *
 * "Today" is the real day, because the posting is checked against the database's clock. The tables give 12 and 24 days, so each
 * month of the year is one day on JG1 and two on JG2, and every figure here is a whole number whatever month it runs in.
 */
import { and, asc, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { createMovementEvent, movementHistory } from '../core/movement';
import { leaveBenefitDateHistoryFor, leaveBenefitDateInUse, previewLeaveBenefitDate } from '../core/leave-benefit-date';
import { openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { leaveBalancesTx, leaveEntitlementBreakdown } from '../core/read';
import { addCalendarMonths, todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso } from '../lib/roster-month';
import { approveContractSharedPosting, editContractSharedPosting, readContractSharedPosting } from '../packs/contracts/service';
import { closeAll, ledgerBalance, migrateTestDb, owner } from './harness';
import { approveAppliedContractPosting, contractPostingFixture, releaseContractPosting } from './helpers/contract-posting-fixture';
import { dateRows, dates, grade, ledger, recalculations, table, take, tick, type World } from './helpers/leave-benefit-date-fixture';

beforeAll(migrateTestDb);
afterAll(closeAll);

/** JG1 from ten days after they joined, JG2 five days after the renewed contract starts, leave on JG2 from the first of this month. */
async function renewal() {
  const today = todayInKualaLumpur();
  const benefitOn = `${today.slice(0, 7)}-01`;
  const renewedFrom = addCalendarMonths(benefitOn, -2);
  const promotedOn = addDaysIso(renewedFrom, 5);
  let w!: World;
  let jg3 = '';
  const f = await contractPostingFixture({
    endOn: addDaysIso(renewedFrom, -1),
    beforeAdopt: async ({ b, admin, employee, start }) => {
      w = { b, ctx: admin, company2: '', dept2: '', jg1: await grade({ b }, 'JG1'), jg2: await grade({ b }, 'JG2'), sick: '' };
      jg3 = await grade({ b }, 'JG3');
      await table(w, 'Fictional JG1 Standard', b.annualLeaveTypeId, 12, { gradeIds: [w.jg1] });
      await table(w, 'Fictional JG2 Standard', b.annualLeaveTypeId, 24, { gradeIds: [w.jg2] });
      await table(w, 'Fictional JG3 Standard', b.annualLeaveTypeId, 36, { gradeIds: [jg3] });
      const id = employee.employmentId;
      await createMovementEvent(admin, { employmentId: id, kind: 'promotion', effectiveDate: addDaysIso(start, 10), gradeId: w.jg1, remarks: 'Fictional first grade' });
      await openLeaveYear(admin, { year: Number(today.slice(0, 4)), employmentIds: [id] });
      await createMovementEvent(admin, { employmentId: id, kind: 'promotion', effectiveDate: promotedOn, gradeId: w.jg2, remarks: 'Fictional promotion' });
      await reprojectEntitlementForEmployment(admin, { employmentId: id, trigger: 'movement_recorded', gradeBefore: { gradeId: w.jg1 }, changeEffectiveOn: promotedOn });
      await take(w, id, 2, b.annualLeaveTypeId, today);
      await tick(w, id, benefitOn);
    },
  });
  expect(f.newStart).toBe(renewedFrom);
  const id = f.employee.employmentId;
  const annual = f.b.annualLeaveTypeId;
  /** One day for each month before this one, two for each month from it, less the two taken. */
  const month = Number(today.slice(5, 7));
  const left = month - 1 + 2 * (13 - month) - 2;

  const gradeEvents = async () => (await owner.db.select().from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, 'employment.grade.changed'))).orderBy(asc(schema.domainEvent.sequence)))
    .map((event) => { const p = event.payload as { before: string | null; after: string | null }; return [p.before, p.after, event.actorId]; });
  const employmentRow = async () => (await owner.db.select().from(schema.employment).where(eq(schema.employment.id, id)))[0];
  /** What this person is told about the Annual Leave of this employee. */
  const figures = async (as: SessionContext) => ({
    balance: (await withTenant(as, (tx) => leaveBalancesTx(tx, as, id, 'en'))).find((row) => row.leaveTypeId === annual),
    breakdown: await leaveEntitlementBreakdown(as, id, annual, today, 'en'),
  });
  /** The date's row, everything written about it, the balance entries, and what HR and the employee are told. */
  const everything = async () => ({
    rows: await dateRows(id),
    written: await owner.db.select().from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, id), like(schema.domainEvent.eventType, 'employment.leave_benefit_date%'))).orderBy(asc(schema.domainEvent.sequence)),
    ledger: await ledger(id),
    recalculations: await recalculations(id),
    hr: await figures(f.admin),
    own: await figures(f.employeeActor),
  });
  const card = async () => {
    const { inUse, gradeName, keptGradeName, gradeStartedOn } = await previewLeaveBenefitDate(f.admin, { employmentId: id });
    return { drawn: (await leaveBenefitDateInUse(f.admin, id))!.inUse, inUse, gradeName, keptGradeName, gradeStartedOn };
  };
  const inUse = { drawn: benefitOn, inUse: benefitOn, gradeName: 'JG2', keptGradeName: 'JG1', gradeStartedOn: promotedOn };
  return { f, w, id, annual, today, benefitOn, renewedFrom, promotedOn, jg3, left, gradeEvents, employmentRow, figures, everything, card, inUse };
}
type Renewal = Awaited<ReturnType<typeof renewal>>;

/** The approver's own rights over this employee, asked of the database as their session. */
const rightsOf = async ({ f, id }: Renewal) => (await withTenant(f.approver, (tx) => tx.execute<{ role: string; maintain: boolean; companies: number; seesDate: number }>(sql`
  select current_user::text as role, app.access_workforce_employment(${id}::uuid, 'workforce.maintain') as maintain, cardinality(app.admin_company_ids())::int as companies,
    (select count(*)::int from employment_leave_benefit_date where employment_id = ${id}::uuid) as "seesDate"`)))[0];

/** Why the worker's connection may end the date: it owns the table, as it owns `employment`, and row security is not forced on it. */
const tableOwner = async () => (await owner.db.execute<{ sameOwner: boolean; forced: boolean }>(sql`
  select d.relowner = e.relowner as "sameOwner", d.relforcerowsecurity as forced from pg_class d, pg_class e
  where d.oid = 'public.employment_leave_benefit_date'::regclass and e.oid = 'public.employment'::regclass`))[0];

/** Approve as the posting group's member and let the worker apply it. */
async function post(r: Renewal, posting: Awaited<ReturnType<typeof releaseContractPosting>>) {
  const result = await approveAppliedContractPosting(r.f.approver, { id: posting.id, revision: posting.revision });
  expect(result).toMatchObject({ postingStatus: 'approved', applicationState: 'applied', alreadyApproved: false });
  const { contractStartDate, contractEndDate, contractNumber, gradeId } = await r.employmentRow();
  expect([contractStartDate, contractEndDate, contractNumber, gradeId]).toEqual([r.renewedFrom, r.f.newEnd, 5, r.w.jg2]);
}

describe('the Job Grade ends the same', () => {
  it.each([
    ['who cannot see the employee at all', false],
    ['who is the employee\'s direct manager, so the job recalculates the leave in their name', true],
  ])('approved by somebody %s: the same date is still in use, and no figure moves', async (_who, manager) => {
    const r = await renewal();
    const { f, id } = r;
    const posting = await releaseContractPosting(f);
    if (manager) {
      const [own] = await owner.db.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.personId, f.approver.personId!));
      const moved = await owner.db.update(schema.reportingLine).set({ managerEmploymentId: own.id }).where(eq(schema.reportingLine.subordinateEmploymentId, id)).returning({ id: schema.reportingLine.id });
      expect(moved).toHaveLength(1);
    }
    expect(f.approver.roles).toEqual(['employee']);
    expect(await rightsOf(r)).toEqual({ role: 'ai_hr_app', maintain: false, companies: 0, seesDate: manager ? 1 : 0 });
    expect(await tableOwner()).toEqual({ sameOwner: true, forced: false });

    const before = await r.everything();
    expect(before.rows).toMatchObject([{ gradeId: r.w.jg2, keptGradeId: r.w.jg1, gradeStartedOn: r.promotedOn, benefitOn: r.benefitOn, endedAt: null }]);
    expect(before.written.map((event) => event.eventType)).toEqual(['employment.leave_benefit_date.set']);
    expect(Number(before.hr.balance!.balance)).toBe(r.left);
    expect(before.own).toEqual(before.hr);
    expect(await r.card()).toEqual(r.inUse);
    const changedBefore = await r.gradeEvents();
    expect(changedBefore.map(([from, to]) => [from, to])).toEqual([[null, r.w.jg1], [r.w.jg1, r.w.jg2]]);

    await post(r, posting);

    // It did take the employee out of JG2 and back, in the approver's name.
    expect((await r.gradeEvents()).slice(changedBefore.length)).toEqual([[r.w.jg2, r.w.jg1, f.approver.userId], [r.w.jg1, r.w.jg2, f.approver.userId]]);
    // The balance entries, the recalculations, and what HR and the employee are told: not one of them moved.
    const after = await r.everything();
    expect({ ...after, rows: [], written: [] }).toEqual({ ...before, rows: [], written: [] });
    expect(await r.card()).toEqual(r.inUse);
    // Ended by the step back and carried on, with the same facts, under the approver's name.
    const [row] = before.rows;
    expect(after.rows).toEqual([
      { ...row, endedAt: expect.any(Date), endedBy: f.approver.userId, endedKind: 'grade_corrected' },
      { ...row, id: expect.any(String), setAt: expect.any(Date), setBy: f.approver.userId },
    ]);
    expect(after.written.slice(0, 1)).toEqual(before.written);
    expect(after.written.slice(1).map((event) => [event.eventType, event.actorId, event.payload])).toMatchObject([
      ['employment.leave_benefit_date.ended', f.approver.userId, { leaveBenefitDateId: row.id, kind: 'grade_corrected' }],
      ['employment.leave_benefit_date.set', f.approver.userId, { leaveBenefitDateId: after.rows[1].id, copyOf: row.id }],
    ]);
    // Nor does the next recalculation by an administrator find anything to put right.
    expect(await reprojectEntitlementForEmployment(f.admin, { employmentId: id, trigger: 'movement_recorded' })).toEqual({ affected: 0, totalDelta: 0 });
    expect(await ledgerBalance(id, r.annual)).toBe(r.left);
  }, 240_000);
});

describe('the Job Grade for good', () => {
  it('a posting cannot change it; and the next change by an administrator ends the date, also back to the first grade', async () => {
    const r = await renewal();
    const { f, id } = r;
    const posting = await releaseContractPosting(f);
    const before = await r.everything();
    const withGrade = { ...posting.current, gradeId: r.jg3 };
    await expect((async () => editContractSharedPosting(f.approver, { id: posting.id, revision: posting.revision, eventType: posting.eventType, values: withGrade }))()).rejects.toMatchObject({ code: 'invalid' });
    await expect(approveContractSharedPosting(f.approver, { id: posting.id, revision: posting.revision, values: withGrade })).rejects.toThrow();
    expect(await readContractSharedPosting(f.approver, posting.id)).toMatchObject({ status: 'pending', revision: posting.revision });
    // Nor may this person change it any other way.
    await expect(createMovementEvent(f.approver, { employmentId: id, kind: 'promotion', effectiveDate: r.today, gradeId: r.jg3 })).rejects.toThrow();
    expect(await withTenant(f.approver, async (tx) => (await tx.execute(sql`update employment set grade_id = ${r.jg3}::uuid where id = ${id}::uuid returning id`)).length)).toBe(0);
    expect((await r.employmentRow()).gradeId).toBe(r.w.jg2);
    expect(await r.everything()).toEqual(before);

    const approved = await approveAppliedContractPosting(f.approver, { id: posting.id, revision: posting.revision });
    expect(approved).toMatchObject({ postingStatus: 'approved', applicationState: 'applied' });
    expect(await dates(id)).toEqual([[r.benefitOn, 'grade_corrected'], [r.benefitOn, null]]);
    expect(await r.card()).toEqual(r.inUse);

    await createMovementEvent(f.admin, { employmentId: id, kind: 'promotion', effectiveDate: addDaysIso(r.promotedOn, 10), gradeId: r.jg3, remarks: 'Fictional next grade' });
    expect(await dates(id)).toEqual([[r.benefitOn, 'grade_corrected'], [r.benefitOn, 'grade_changed']]);
    // Without a date none is chosen, so no earlier grade is named; a new date would keep the table of JG2.
    expect(await r.card()).toMatchObject({ drawn: null, inUse: null, gradeName: 'JG3', keptGradeName: null });
    expect((await previewLeaveBenefitDate(f.admin, { employmentId: id, benefitOn: r.today })).keptGradeName).toBe('JG2');
    await createMovementEvent(f.admin, { employmentId: id, kind: 'demotion', effectiveDate: r.today, gradeId: r.w.jg2, remarks: 'Fictional return' });
    expect((await r.employmentRow()).gradeId).toBe(r.w.jg2);
    expect(await dates(id)).toEqual([[r.benefitOn, 'grade_corrected'], [r.benefitOn, 'grade_changed']]);
    expect((await leaveBenefitDateInUse(f.admin, id))!.inUse).toBeNull();
    expect((await leaveBenefitDateHistoryFor(f.admin, id))!.map((row) => [row.benefitOn, row.endedKind])).toEqual([[r.benefitOn, 'grade_changed'], [r.benefitOn, 'grade_corrected']]);
    // JG2 for the whole year, less the two days taken; the employee is told the same.
    await reprojectEntitlementForEmployment(f.admin, { employmentId: id, trigger: 'movement_recorded' });
    expect(await ledgerBalance(id, r.annual)).toBe(22);
    expect(await r.figures(f.employeeActor)).toEqual(await r.figures(f.admin));
    expect((await movementHistory(f.admin, id)).some((row) => row.kind === 'contractRenewal' && row.effectiveDate === r.renewedFrom)).toBe(true);
  }, 240_000);
});
