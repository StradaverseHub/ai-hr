/**
 * 7ee0135e revision 3, stage 1 — THE LEAVE BENEFIT DATE THROUGH THE SERVICE, against a real database.
 *
 * Pinned, with every figure written out from the approved plan:
 *   · the comparison both ways, and one correction of -3.00 for the plan's Aina (12.00 left, 9.00 after);
 *   · the save does exactly what the comparison showed, for every earning method, or it is refused with the new figures;
 *   · saving again, an accrual run, a year opening and a recalculation afterwards post nothing that takes it back;
 *   · ticking and unticking returns the balance; earlier years, leave taken, payroll and a frozen balance are untouched;
 *   · every refusal, and who may ask at all: the services themselves, whatever a screen would offer;
 *   · no date is ever chosen for HR, and what the card says as the page opens (52307561 revision 2).
 * Fictional people only. "Today" is 01-Dec-2026 for the whole file (test/helpers/leave-benefit-date-fixture.ts).
 */
import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ today: '2026-12-01', asked: 0 }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => { if (at) return real.todayInKualaLumpur(at); clock.asked += 1; return clock.today; } };
});

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import '../core/movement';
import { benefitEffectivePeriodsFor } from '../core/benefit-effective';
import { accrueEarnedLeave, openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { LeaveBenefitDateError, clearLeaveBenefitDate, leaveBenefitDateHistoryFor, leaveBenefitDateInUse, previewLeaveBenefitDate, setLeaveBenefitDate } from '../core/leave-benefit-date';
import { leaveEntitlementBreakdown } from '../core/read';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase } from './harness';
import {
  BENEFIT_ON, FIXTURE_TODAY, PROMOTED, REASON, aina, dates, entries, events, grade, hire, ledger, promote, promoted, recalculations, seedWorld, table, take, tick, type World,
} from './helpers/leave-benefit-date-fixture';

let w: World;
let annual: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  clock.today = FIXTURE_TODAY;
  clock.asked = 0;
  w = await seedWorld();
  annual = w.b.annualLeaveTypeId;
});
afterAll(closeAll);

const method = (accrualMethod: string | null) => owner.db.update(schema.leaveType).set({ accrualMethod }).where(eq(schema.leaveType.id, annual));
const total = async (id: string, leaveTypeId = annual) => Math.round((await entries(id, leaveTypeId)).reduce((sum, [, days]) => sum + days, 0) * 100) / 100;
/** Everything a refusal, or somebody who may not ask, must leave alone. */
const everything = async (id: string) => ({ ledger: await ledger(id), dates: await dates(id), events: await events(id), recalculations: await recalculations(id) });
/** The service refuses with this code and writes nothing. Answers the figures it refused with. */
async function refused(id: string, code: string, work: Promise<unknown>) {
  const error = await work.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(LeaveBenefitDateError);
  expect((error as LeaveBenefitDateError).code).toBe(code);
  return (error as LeaveBenefitDateError).preview;
}
const untick = async (id: string, reason = 'Fictional: back to the ordinary rule') => {
  const { clear } = await previewLeaveBenefitDate(w.ctx, { employmentId: id });
  return clearLeaveBenefitDate(w.ctx, { employmentId: id, reason, fingerprint: clear!.fingerprint, confirmBelowZero: clear!.belowZero });
};

describe('the plan\'s Aina: JG1 14 days, JG2 18 days since 01-Jul-2026', () => {
  it('the comparison shows both ways side by side, and writes nothing', async () => {
    await table(w, 'Fictional JG1 Medical', w.sick, 14, { gradeIds: [w.jg1] });
    await table(w, 'Fictional JG2 Medical', w.sick, 18, { gradeIds: [w.jg2] });
    const id = await aina(w);
    const before = await everything(id);
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect(preview).toMatchObject({
      asOf: '2026-12-01', gradeName: 'JG2', keptGradeName: 'JG1', gradeStartedOn: '2026-07-01', inUse: null, benefitOn: '2026-10-01', unavailable: null, issue: null,
      leaveYear: { from: '2026-01-01', to: '2026-12-31' }, notSplit: [], frozen: [], clear: null,
      same: [{ leaveTypeId: w.sick, leaveType: 'Medical Leave', days: 18 }],
    });
    expect(preview.notTicked).toEqual([{
      leaveTypeId: annual, leaveType: 'Annual Leave', days: 18, byToday: null, difference: 0, legalMinimumUsed: false, balance: 12,
      parts: [{ grade: 'current', from: '2026-01-01', to: '2026-12-31', tableDays: 18, days: 18 }],
    }]);
    expect(preview.ticked).toEqual([{
      leaveTypeId: annual, leaveType: 'Annual Leave', days: 15, byToday: null, difference: -3, legalMinimumUsed: false, balance: 9,
      parts: [
        { grade: 'kept', from: '2026-01-01', to: '2026-09-30', tableDays: 14, days: 10.5 },
        { grade: 'current', from: '2026-10-01', to: '2026-12-31', tableDays: 18, days: 4.5 },
      ],
    }]);
    expect(preview.set).toMatchObject({
      changes: [{ leaveTypeId: annual, leaveType: 'Annual Leave', year: 2026, ahead: false, days: -3, before: 12, after: 9 }], belowZero: false, notGivenYet: false,
    });
    expect(await everything(id)).toEqual(before);
    expect(clock.asked).toBeGreaterThan(0);
  });

  // 52307561 revision 2: it used to compare with the day the Job Grade started.
  it('without a date and without one in use there is nothing to compare; the day the grade started is a date like any other', async () => {
    const id = await aina(w);
    const before = await everything(id);
    expect(await previewLeaveBenefitDate(w.ctx, { employmentId: id })).toMatchObject({
      gradeName: 'JG2', gradeStartedOn: '2026-07-01', keptGradeName: null, inUse: null, benefitOn: null, unavailable: null, issue: 'dateMissing',
      notTicked: [], ticked: null, noDifference: null, notSplit: [], set: null, clear: null,
    });
    const save = setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: undefined as never, reason: REASON, fingerprint: 'none' });
    expect((await refused(id, 'dateMissing', save)).benefitOn).toBeNull();
    expect(await everything(id)).toEqual(before);
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: PROMOTED });
    expect([preview.benefitOn, preview.ticked![0].days, preview.set!.changes[0].days]).toEqual(['2026-07-01', 16, -2]);
  });

  it('saving posts one correction of -3.00: 12.00 becomes 9.00, and nothing already there is touched', async () => {
    const id = await aina(w);
    const before = await everything(id);
    expect(await entries(id, annual)).toEqual([['accrual', 14, '2026-01-01'], ['adjustment', 4, '2026-12-01'], ['debit', -6, '2026-08-10']]);
    await tick(w, id);

    const after = await everything(id);
    const added = after.ledger.filter((row) => !before.ledger.some((old) => old.id === row.id));
    expect(after.ledger.filter((row) => before.ledger.some((old) => old.id === row.id))).toEqual(before.ledger);
    expect(added.map((row) => [row.leaveTypeId, row.entryType, row.days, row.effectiveOn, row.reason])).toEqual([[annual, 'adjustment', '-3.00', '2026-12-01', `sys:profile_recalc:${id}`]]);
    expect(await total(id)).toBe(9);
    expect(after.recalculations.slice(before.recalculations.length).map((row) => [row.reason, row.previousEntitlement, row.newEntitlement, row.delta, row.effectiveOn, row.changeEffectiveOn]))
      .toEqual([['benefit_date_set', '18.00', '15.00', '-3.00', '2026-12-01', '2026-10-01']]);
    expect(after.dates).toEqual([['2026-10-01', null]]);

    const [set] = after.events.filter((event) => event.eventType === 'employment.leave_benefit_date.set');
    expect(set.payload).toEqual({
      leaveBenefitDateId: expect.any(String), benefitOn: '2026-10-01', gradeId: w.jg2, keptGradeId: w.jg1, gradeStartedOn: '2026-07-01', reason: REASON,
      days: [{ leaveTypeId: annual, before: 18, after: 15 }],
    });
    expect(set.subjectEmploymentId).toBe(id);
    // The reason is on the event only: the row is readable wherever the employee's own leave is worked out.
    const [row] = await owner.db.select().from(schema.employmentLeaveBenefitDate).where(eq(schema.employmentLeaveBenefitDate.employmentId, id));
    expect(JSON.stringify(row)).not.toContain(REASON);
    expect((await leaveBenefitDateInUse(w.ctx, id))!.inUse).toBe('2026-10-01');
  });

  it('nothing takes it back: a second save, a recalculation, a year opening and an accrual run post nothing', async () => {
    const id = await aina(w);
    await tick(w, id);
    const before = await ledger(id);
    const again = await previewLeaveBenefitDate(w.ctx, { employmentId: id });
    expect([again.inUse, again.benefitOn, again.set, again.notTicked[0].balance, again.ticked![0].balance]).toEqual(['2026-10-01', '2026-10-01', null, 12, 9]);
    await refused(id, 'nothingChanged', setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON, reason: REASON, fingerprint: again.clear!.fingerprint }));
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await accrueEarnedLeave(w.ctx, { asOf: '2026-12-31', employmentIds: [id] });
    expect(await ledger(id)).toEqual(before);
    expect(await dates(id)).toEqual([['2026-10-01', null]]);
  });

  it('unticking gives the 3.00 days back and the balance is what it was', async () => {
    const id = await aina(w);
    await tick(w, id);
    const open = await previewLeaveBenefitDate(w.ctx, { employmentId: id });
    expect(open.clear).toMatchObject({ changes: [{ leaveTypeId: annual, days: 3, before: 9, after: 12 }], belowZero: false });
    await untick(id, 'Fictional: entered for the wrong person');
    expect(await total(id)).toBe(12);
    expect(await dates(id)).toEqual([['2026-10-01', 'unticked']]);
    expect((await recalculations(id)).at(-1)).toMatchObject({ reason: 'benefit_date_cleared', previousEntitlement: '15.00', newEntitlement: '18.00', delta: '3.00' });
    expect((await events(id)).filter((event) => event.eventType === 'employment.leave_benefit_date.ended').map((event) => event.payload)).toEqual([
      expect.objectContaining({ kind: 'unticked', benefitOn: '2026-10-01', reason: 'Fictional: entered for the wrong person', days: [{ leaveTypeId: annual, before: 15, after: 18 }] }),
    ]);
    expect((await leaveBenefitDateInUse(w.ctx, id))!.inUse).toBeNull();
    const before = await ledger(id);
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
    expect(await ledger(id)).toEqual(before);
  });

  it('another date ends the old one and corrects only the difference', async () => {
    const id = await aina(w);
    await tick(w, id);
    // 10 months at 14 and 2 at 18 is 14.67.
    await tick(w, id, '2026-11-01', { reason: 'Fictional: the letter was corrected' });
    expect(await dates(id)).toEqual([['2026-10-01', 'replaced'], ['2026-11-01', null]]);
    expect((await entries(id, annual)).filter(([kind]) => kind === 'adjustment').map(([, days]) => days)).toEqual([4, -3, -0.33]);
    expect(await total(id)).toBe(8.67);
    const history = (await leaveBenefitDateHistoryFor(w.ctx, id))!;
    expect(history.map((row) => [row.benefitOn, row.keptGradeName, row.gradeName, row.reason, row.endedKind, row.endedAt === null, row.carriedOn])).toEqual([
      ['2026-11-01', 'JG1', 'JG2', 'Fictional: the letter was corrected', null, true, false],
      ['2026-10-01', 'JG1', 'JG2', REASON, 'replaced', false, false],
    ]);
  });

  it('after a move to a lower table ticking gives more: 14.00 becomes 17.00', async () => {
    const id = await hire(w, 'LOWER', { gradeId: w.jg2 });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id, { gradeId: w.jg1, kind: 'demotion' });
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'movement_recorded' });
    expect(await total(id)).toBe(14);
    await tick(w, id);
    expect(await total(id)).toBe(17);
  });

  it('what HR reads as the entitlement and its working is the split, and the ordinary figure again once unticked', async () => {
    const id = await aina(w);
    const read = async () => (await leaveEntitlementBreakdown(w.ctx, id, annual, FIXTURE_TODAY, 'en', { derivation: true }))!;
    const plain = await read();
    expect([plain.entitlement.displayEntitlementDays, plain.eligibleDays]).toEqual([18, 18]);
    await tick(w, id);
    const split = await read();
    expect([split.entitlement.displayEntitlementDays, split.eligibleDays]).toEqual([15, 18]);
    await untick(id);
    expect((await read()).entitlement).toEqual(plain.entitlement);
  });
});

describe('every earning method: the save does what the comparison showed', () => {
  // [method, whole year not ticked and ticked, by 01-Dec-2026 not ticked and ticked, the correction]
  const cases = [
    [null, [18, 15], null, -3],
    ['grant_on_hire_prorated', [18, 15], null, -3],
    ['earned_monthly', [18, 15], [18, 15], -3],
    ['earned_quarterly', [18, 15], [18, 15], -3],
    // 335 days to 01-Dec: 16.52 at 18 a year; 273 of them at 14 is 10.47 instead of 13.46.
    ['earned_daily', [18, 15.01], [16.52, 13.53], -2.99],
    // Joined on 01-Jan: the anniversary of 2026 is before the date, so the kept table gives that year.
    ['earned_yearly', [18, 14], [18, 14], -4],
  ] as const;
  it.each(cases)('%s', async (accrualMethod, year, byToday, correction) => {
    await method(accrualMethod);
    const id = await promoted(w, `METHOD-${String(accrualMethod).replaceAll('_', '-')}`);
    if (byToday) await accrueEarnedLeave(w.ctx, { asOf: FIXTURE_TODAY, employmentIds: [id] });
    else await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    const given = byToday ? byToday[0] : year[0];
    expect(await total(id)).toBe(given);
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect([preview.notTicked[0].days, preview.ticked![0].days]).toEqual(year);
    expect([preview.notTicked[0].byToday, preview.ticked![0].byToday]).toEqual(byToday ?? [null, null]);
    expect(preview.set!.changes.map((change) => change.days)).toEqual([correction]);
    await tick(w, id);
    expect(await total(id)).toBe(Math.round((given + correction) * 100) / 100);
    const saved = await ledger(id);
    await accrueEarnedLeave(w.ctx, { asOf: FIXTURE_TODAY, employmentIds: [id] });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
    expect(await ledger(id)).toEqual(saved);
    await untick(id);
    expect(await total(id)).toBe(given);
  });

  // The rows change places in the table and in every index, and no figure changes: a new version of each is written, the later
  // type first, and their codes swap order too. Save must not answer that the figures changed.
  it('the order the database keeps the leave types in decides nothing: the same comparison, and Save goes through', async () => {
    const type = async (code: string, name: string) =>
      (await owner.db.insert(schema.leaveType).values({ tenantId: w.b.tenantId, code, name, paid: true }).returning({ id: schema.leaveType.id }))[0].id;
    const first = await type('FIC_B', 'Fictional Garden Leave');
    const second = await type('FIC_C', 'Fictional Harvest Leave');
    for (const [name, leaveTypeId] of [['Garden', first], ['Harvest', second]] as const) {
      await table(w, `Fictional JG1 ${name}`, leaveTypeId, 14, { gradeIds: [w.jg1] });
      await table(w, `Fictional JG2 ${name}`, leaveTypeId, 18, { gradeIds: [w.jg2] });
    }
    const id = await aina(w);
    const before = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect(before.same.map((figure) => figure.leaveTypeId)).toEqual([first, second]);
    for (const [leaveTypeId, code] of [[second, 'FIC_A'], [first, 'FIC_D']] as const) {
      await owner.db.update(schema.leaveType).set({ code }).where(eq(schema.leaveType.id, leaveTypeId));
    }
    expect(await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON })).toEqual(before);
    await setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON, reason: REASON, fingerprint: before.set!.fingerprint, confirmBelowZero: false });
    expect(await total(id)).toBe(9);
  });

  it('leave credited at the year end: nothing to correct today, and the last day credits 15.00', async () => {
    await method('earned_yearly_end');
    const id = await promoted(w, 'METHOD-YEAR-END');
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect([preview.notTicked[0].days, preview.ticked![0].days, preview.notTicked[0].byToday, preview.set!.changes]).toEqual([18, 15, 0, []]);
    await tick(w, id);
    expect(await ledger(id)).toEqual([]);
    await accrueEarnedLeave(w.ctx, { asOf: '2026-12-31', employmentIds: [id] });
    expect(await entries(id, annual)).toEqual([['accrual', 15, '2026-12-31']]);
  });

  it.each([
    ['earned_monthly', [10.5, 12, 15]],
    ['earned_daily', [10.47, 10.52, 15.01]],
  ] as const)('%s: the accrual run gives the plan\'s figures on 30-Sep, 01-Oct and 31-Dec', async (accrualMethod, figures) => {
    await method(accrualMethod);
    const id = await promoted(w, `RUN-${accrualMethod.replaceAll('_', '-')}`);
    await tick(w, id);
    const seen: number[] = [];
    for (const asOf of ['2026-09-30', '2026-10-01', '2026-12-31']) {
      await accrueEarnedLeave(w.ctx, { asOf, employmentIds: [id] });
      seen.push(await total(id));
    }
    expect(seen).toEqual(figures);
  });

  it('a leave year that has not been opened: nothing to correct, and opening it gives 15.00', async () => {
    await table(w, 'Fictional JG1 Medical', w.sick, 14, { gradeIds: [w.jg1] });
    await table(w, 'Fictional JG2 Medical', w.sick, 18, { gradeIds: [w.jg2] });
    const id = await promoted(w, 'NOT-OPENED');
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect(preview.set).toMatchObject({ changes: [], notGivenYet: true, belowZero: false });
    await tick(w, id);
    expect(await ledger(id)).toEqual([]);
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    expect([await total(id), await total(id, w.sick)]).toEqual([15, 18]);
    // The next recalculation agrees with the opening.
    const opened = await ledger(id);
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
    expect(await ledger(id)).toEqual(opened);
    // The next leave year is wholly on today's table.
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [id] });
    expect((await entries(id, annual)).filter(([kind, , on]) => kind === 'accrual' && on === '2027-01-01').map(([, days]) => days)).toEqual([18]);
  });
});

describe('what never changes', () => {
  it('an earlier leave year, the leave application, payslips and payroll', async () => {
    const id = await hire(w, 'CLOSED');
    await openLeaveYear(w.ctx, { year: 2025, employmentIds: [id] });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id);
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'movement_recorded' });
    await take(w, id, 6);
    const [month] = await owner.db.insert(schema.payPeriod).values({ tenantId: w.b.tenantId, companyId: w.b.companyId, period: '2026-10', status: 'closed' }).returning({ id: schema.payPeriod.id });
    const [batch] = await owner.db.insert(schema.payrollBatch).values({ tenantId: w.b.tenantId, companyId: w.b.companyId, payPeriodId: month.id, payPeriod: '2026-10', batchDate: '2026-10-25', status: 'closed' }).returning({ id: schema.payrollBatch.id });
    await owner.db.insert(schema.payslip).values({ tenantId: w.b.tenantId, batchId: batch.id, employmentId: id, basicSalary: '3000.00', grossPay: '3000.00', statutory: {}, totalDeductions: '0.00', netPay: '3000.00', employerCost: '3000.00' });
    const paid = async () => ({
      periods: await owner.db.select().from(schema.payPeriod).orderBy(asc(schema.payPeriod.id)),
      batches: await owner.db.select().from(schema.payrollBatch).orderBy(asc(schema.payrollBatch.id)),
      slips: await owner.db.select().from(schema.payslip).orderBy(asc(schema.payslip.id)),
      requests: await owner.db.select().from(schema.leaveRequest).orderBy(asc(schema.leaveRequest.id)),
    });
    const before = { rows: await ledger(id), paid: await paid() };
    expect(before.rows.filter((row) => row.effectiveOn < '2026-01-01').length).toBeGreaterThan(0);
    await tick(w, id);
    const after = await ledger(id);
    expect(after.filter((row) => before.rows.some((old) => old.id === row.id))).toEqual(before.rows);
    expect(after.filter((row) => !before.rows.some((old) => old.id === row.id)).map((row) => [row.days, row.effectiveOn])).toEqual([['-3.00', '2026-12-01']]);
    expect(await paid()).toEqual(before.paid);
  });

  it('a balance frozen for leave encashment is skipped and named', async () => {
    const id = await aina(w);
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, id));
    const [resignation] = await owner.db.insert(schema.resignationRequest).values({ tenantId: w.b.tenantId, employmentId: id, personId, lastWorkingDay: '2027-01-31', status: 'accepted' }).returning({ id: schema.resignationRequest.id });
    await owner.db.insert(schema.leaveEncashmentSnapshot).values({
      tenantId: w.b.tenantId, employmentId: id, resignationRequestId: resignation.id, leaveTypeId: annual, balanceDays: '12.00', encashableDays: '12.00', calculatedAsOf: FIXTURE_TODAY, status: 'frozen',
    });
    const before = await ledger(id);
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect([preview.frozen, preview.set!.changes, preview.notTicked]).toEqual([['Annual Leave'], [], []]);
    await tick(w, id);
    expect(await ledger(id)).toEqual(before);
  });

  it('a leave year opened ahead is brought to the table in force on its first day', async () => {
    const id = await hire(w, 'AHEAD');
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [id] });
    await promote(w, id);
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'movement_recorded' });
    // 2027 was given 14 on the old grade and nobody has corrected it: the comparison says what the save will do about it.
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect(preview.set!.changes.map((change) => [change.year, change.ahead, change.days])).toEqual([[2026, false, -3], [2027, true, 4]]);
    const before = await ledger(id);
    await tick(w, id);
    expect((await ledger(id)).filter((row) => !before.some((old) => old.id === row.id)).map((row) => [row.days, row.effectiveOn]).sort()).toEqual([['-3.00', '2026-12-01'], ['4.00', '2027-01-01']]);
  });
});

describe('two tables that say the same, and one that says nothing', () => {
  it('two grades with the same days: ticking is allowed, and nothing differs', async () => {
    const jg3 = await grade(w, 'JG3');
    await table(w, 'Fictional JG3 Standard', annual, 14, { gradeIds: [jg3] });
    const id = await hire(w, 'EQUAL');
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id, { gradeId: jg3 });
    const before = await ledger(id);
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect([preview.notTicked, preview.ticked, preview.same.map((row) => [row.leaveType, row.days]), preview.set!.changes]).toEqual([[], [], [['Annual Leave', 14]], []]);
    await tick(w, id);
    expect(await ledger(id)).toEqual(before);
    expect(await dates(id)).toEqual([['2026-10-01', null]]);
  });

  it('a type the earlier grade had no table for stays as today, and the comparison says so', async () => {
    await table(w, 'Fictional JG2 Medical', w.sick, 18, { gradeIds: [w.jg2] });
    const id = await aina(w);
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    const before = await entries(id, w.sick);
    expect(before.reduce((sum, [, days]) => sum + days, 0)).toBe(18);
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect([preview.notSplit, preview.ticked!.map((row) => row.leaveType)]).toEqual([['Medical Leave'], ['Annual Leave']]);
    await tick(w, id);
    expect(await entries(id, w.sick)).toEqual(before);
  });

  it('a type coded AL is Annual Leave by its role: split by the month and never below the legal minimum', async () => {
    const [al] = await owner.db.insert(schema.leaveType).values({ tenantId: w.b.tenantId, code: 'AL', role: 'annual', name: 'Annual Leave (AL)', paid: true }).returning({ id: schema.leaveType.id });
    await table(w, 'Fictional JG1 AL', al.id, 2, { gradeIds: [w.jg1] });
    await table(w, 'Fictional JG2 AL', al.id, 18, { gradeIds: [w.jg2] });
    const id = await promoted(w, 'CODED-AL');
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id], leaveTypeIds: [al.id] });
    expect(await total(id, al.id)).toBe(18);
    // Nine months at 2 and three at 18 is 6.00; the law gives 8 days in the first two years of service.
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    const figure = preview.ticked!.find((row) => row.leaveTypeId === al.id)!;
    expect([figure.days, figure.legalMinimumUsed, figure.difference]).toEqual([8, true, -10]);
    await tick(w, id);
    expect(await total(id, al.id)).toBe(8);
  });
});

describe('every refusal, in the service', () => {
  const save = (id: string, p: Partial<Parameters<typeof setLeaveBenefitDate>[1]> = {}) =>
    setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON, reason: REASON, fingerprint: 'none', ...p });

  // 52307561: the only employee who cannot have a date. One Job Grade, none, and an earlier one that was not recorded are saved
  // (test/leave-benefit-date-any-date-52307561.test.ts).
  it('an employee who has left, also with a date in use', async () => {
    const left = await aina(w, 'LEFT');
    const ticked = await aina(w, 'LEFT-TICKED');
    await tick(w, ticked);
    for (const id of [left, ticked]) {
      await owner.db.update(schema.employment).set({ terminatedOn: '2026-11-30' }).where(eq(schema.employment.id, id));
      const before = await everything(id);
      const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
      expect([preview.unavailable, preview.ticked, preview.set, preview.clear]).toEqual(['employeeLeft', null, null, null]);
      await refused(id, 'employeeLeft', save(id));
      await refused(id, 'employeeLeft', clearLeaveBenefitDate(w.ctx, { employmentId: id, reason: REASON, fingerprint: 'none' }));
      expect(await everything(id)).toEqual(before);
    }
  });

  it('no date, or not a real one; every real one is accepted', async () => {
    const id = await aina(w);
    const before = await everything(id);
    for (const benefitOn of ['', '2026-02-30', '01/10/2026', '0000-01-01', '10000-01-01', '2026-10-01T00:00:00Z']) {
      const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn });
      expect([preview.issue, preview.ticked, preview.set, preview.noDifference], benefitOn).toEqual(['dateMissing', null, null, null]);
      await refused(id, 'dateMissing', save(id, { benefitOn }));
    }
    expect(await everything(id)).toEqual(before);
    // 52307561: no first day and no last one.
    for (const benefitOn of ['0001-01-01', '2015-01-01', '2026-06-30', PROMOTED, FIXTURE_TODAY, '2026-12-02', '2028-01-01', '9999-12-31']) {
      const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn });
      expect([preview.unavailable, preview.issue, preview.set === null], benefitOn).toEqual([null, null, false]);
    }
  });

  it('ticked without a date while one is in use: refused too, and the date in use stays', async () => {
    const id = await aina(w);
    await tick(w, id);
    const before = await everything(id);
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: '' });
    expect([preview.inUse, preview.benefitOn, preview.issue, preview.ticked, preview.set]).toEqual(['2026-10-01', null, 'dateMissing', null, null]);
    await refused(id, 'dateMissing', save(id, { benefitOn: '' }));
    await refused(id, 'dateMissing', save(id, { benefitOn: undefined }));
    expect(await everything(id)).toEqual(before);
  });

  it('no reason, nothing to save, and a balance below zero that was not confirmed', async () => {
    const id = await aina(w, 'LOW', 17);
    const before = await everything(id);
    const { set } = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    expect(set).toMatchObject({ changes: [{ days: -3, before: 1, after: -2 }], belowZero: true });
    await refused(id, 'reasonRequired', save(id, { reason: '  ', fingerprint: set!.fingerprint }));
    await refused(id, 'nothingChanged', clearLeaveBenefitDate(w.ctx, { employmentId: id, reason: REASON, fingerprint: set!.fingerprint }));
    await refused(id, 'belowZeroNotConfirmed', save(id, { fingerprint: set!.fingerprint }));
    expect(await everything(id)).toEqual(before);
    await save(id, { fingerprint: set!.fingerprint, confirmBelowZero: true });
    expect(await total(id)).toBe(-2);
  });

  it('figures that changed since the comparison: refused, with the new ones', async () => {
    const id = await aina(w);
    const { set } = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    await take(w, id, 1, annual, '2026-11-20');
    const before = await everything(id);
    const now = await refused(id, 'previewChanged', save(id, { fingerprint: set!.fingerprint }));
    expect(now.set!.changes).toMatchObject([{ days: -3, before: 11, after: 8 }]);
    // The fingerprint of one date, or of unticking, is no good for another.
    const other = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: PROMOTED });
    await refused(id, 'previewChanged', save(id, { fingerprint: other.set!.fingerprint }));
    expect(await everything(id)).toEqual(before);
    await save(id, { fingerprint: now.set!.fingerprint });
    expect(await total(id)).toBe(8);
  });

  it('two people saving the same comparison: one of them is refused and one correction is posted', async () => {
    const id = await aina(w);
    const { set } = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    const answers = await Promise.allSettled([save(id, { fingerprint: set!.fingerprint }), save(id, { fingerprint: set!.fingerprint })]);
    expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((answers.find((answer) => answer.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'nothingChanged' });
    expect([await total(id), await dates(id)]).toEqual([9, [['2026-10-01', null]]]);
  });
});

describe('what the card says as the page opens (52307561 revision 2)', () => {
  const opening = (id: string) => leaveBenefitDateInUse(w.ctx, id);

  it('since when the employee is in their Job Grade, as the comparison and View history say it, and the date in use', async () => {
    const id = await aina(w);
    const before = await everything(id);
    expect(await opening(id)).toEqual({ inUse: null, gradeStartedOn: PROMOTED, unavailable: null });
    expect(await everything(id)).toEqual(before);
    expect((await previewLeaveBenefitDate(w.ctx, { employmentId: id })).gradeStartedOn).toBe(PROMOTED);
    expect((await benefitEffectivePeriodsFor(w.ctx, id, FIXTURE_TODAY))![0]).toMatchObject({ gradeName: 'JG2', startDate: PROMOTED });
    await tick(w, id);
    expect(await opening(id)).toEqual({ inUse: BENEFIT_ON, gradeStartedOn: PROMOTED, unavailable: null });
    // One Job Grade since joining.
    expect(await opening(await hire(w, 'ONE-GRADE'))).toEqual({ inUse: null, gradeStartedOn: '2025-01-01', unavailable: null });
  });

  it('no start where there is no Job Grade, or where Employment History does not agree with the record', async () => {
    expect(await opening(await hire(w, 'NO-GRADE', { gradeId: null }))).toEqual({ inUse: null, gradeStartedOn: null, unavailable: null });
    const id = await aina(w);
    await owner.db.update(schema.employment).set({ gradeId: await grade(w, 'JG3') }).where(eq(schema.employment.id, id));
    expect(await opening(id)).toEqual({ inUse: null, gradeStartedOn: null, unavailable: null });
    expect(await previewLeaveBenefitDate(w.ctx, { employmentId: id })).toMatchObject({ gradeName: 'JG3', gradeStartedOn: null, reference: 'latestGradeUndated' });
  });

  it('an employee who has left, from the day after their last one, also with a date in use', async () => {
    const id = await aina(w);
    await tick(w, id);
    const leave = (terminatedOn: string) => owner.db.update(schema.employment).set({ terminatedOn }).where(eq(schema.employment.id, id));
    await leave(FIXTURE_TODAY);
    expect((await opening(id))!.unavailable).toBeNull();
    await leave('2026-11-30');
    expect(await opening(id)).toEqual({ inUse: BENEFIT_ON, gradeStartedOn: PROMOTED, unavailable: 'employeeLeft' });
  });
});

describe('who may ask', () => {
  it('an administrator of this employee\'s company only, for the comparison as for the save', async () => {
    const id = await aina(w);
    const { set } = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: BENEFIT_ON });
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, id));
    const employee: SessionContext = { ...w.ctx, userId: await createAppUser(w.b.tenantId, personId, 'employee'), personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    const manager: SessionContext = { ...w.ctx, roles: ['manager'], grants: [{ role: 'manager', companyId: null }] };
    const otherCompany: SessionContext = { ...w.ctx, grants: [{ role: 'hr_admin', companyId: w.company2 }] };
    const otherTenant = adminCtx(await seedBase());
    const before = await everything(id);
    const input = { employmentId: id, reason: REASON, fingerprint: set!.fingerprint };
    for (const [who, as] of Object.entries({ employee, manager, otherCompany, otherTenant })) {
      const no = /Employee record or permission is unavailable\./;
      await expect(previewLeaveBenefitDate(as, { employmentId: id, benefitOn: BENEFIT_ON }), who).rejects.toThrow(no);
      await expect(setLeaveBenefitDate(as, { ...input, benefitOn: BENEFIT_ON }), who).rejects.toThrow(no);
      await expect(clearLeaveBenefitDate(as, input), who).rejects.toThrow(no);
      expect(await leaveBenefitDateInUse(as, id), who).toBeNull();
    }
    await expect(previewLeaveBenefitDate(w.ctx, { employmentId: randomUUID() })).rejects.toThrow(/unavailable/);
    expect(await leaveBenefitDateInUse(w.ctx, randomUUID())).toBeNull();
    expect(await everything(id)).toEqual(before);
    // The same request from an administrator of the employee's own company is carried out.
    await setLeaveBenefitDate({ ...w.ctx, grants: [{ role: 'hr_admin', companyId: w.b.companyId }] }, { ...input, benefitOn: BENEFIT_ON });
    expect(await total(id)).toBe(9);
    expect([await leaveBenefitDateHistoryFor(employee, id), await leaveBenefitDateHistoryFor(manager, id), await leaveBenefitDateHistoryFor(otherCompany, id)]).toEqual([null, null, []]);
  });
});
