/**
 * 52307561 — ANY BENEFIT EFFECTIVE DATE, FOR EVERY CURRENT EMPLOYEE, through the service and against a real database.
 *
 * The approved plan's own Aina: joined on 01-Mar-2022 on JG1 (14 days of Annual Leave), on JG2 (18 days) since 01-Jul-2026.
 * "Today" is 01-Dec-2026. Every figure is written out from the plan or by hand, never read back from the product. Pinned:
 *   · the table follows the date: from it today's Job Grade's, before it the grade held on the day before the date;
 *   · the date never changes years of service (D1), never brings back an old version of a table (D3), and gives no day to an
 *     earlier leave year;
 *   · a date without effect is saved, says why, posts nothing, and has a fingerprint of its own;
 *   · leaving a date that mattered, by another date or by unticking, returns the balance; saving twice posts nothing;
 *   · the years 0001 and 9999; a correction of Employment History keeps an early date; a new Job Grade ends every date.
 * That a date without effect reaches no reader is test/leave-benefit-date-no-effect-52307561.test.ts. Fictional people only.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ today: '2026-12-01' }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : clock.today) };
});

import * as schema from '../db/schema';
import { editMovementEvent, movementHistory } from '../core/movement';
import { accrueEarnedLeave, leaveCycleEnd, openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { LeaveBenefitDateError, clearLeaveBenefitDate, leaveBenefitDateHistoryFor, leaveBenefitDateInUse, previewLeaveBenefitDate, setLeaveBenefitDate } from '../core/leave-benefit-date';
import { leaveEntitlementBreakdown } from '../core/read';
import { dayBefore, waitsForDate, type LeaveBenefitDatePreview } from '../lib/leave-benefit-date';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import {
  BENEFIT_ON, FIXTURE_TODAY, PROMOTED, REASON, aina, dateRows, dates, entries, events, grade, hire, ledger, promote, promoted, recalculations, seedWorld, table, tick, type World,
} from './helpers/leave-benefit-date-fixture';

/** The plan's worked example, not ticked and by date: what the 2026 leave year gives. */
const JOINED_ON = '2022-03-01';
const PLAN = [
  ['2026-10-01', 15, 'JG1'],
  ['2026-07-01', 16, 'JG1'],
  ['2026-04-01', 17, 'JG1'],
  ['2026-01-01', 18, 'JG1'],
  ['2015-01-01', 18, null],
] as const;

let w: World;
let annual: string;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); clock.today = FIXTURE_TODAY; w = await seedWorld(); annual = w.b.annualLeaveTypeId; });
afterAll(closeAll);

const show = (employmentId: string, benefitOn?: string) => previewLeaveBenefitDate(w.ctx, { employmentId, benefitOn });
const inUse = async (id: string) => (await leaveBenefitDateInUse(w.ctx, id))!.inUse;
const total = async (id: string) => Math.round((await entries(id, annual)).reduce((sum, [, days]) => sum + days, 0) * 100) / 100;
/** What the ticked box gives for the whole year: its own figure, or the one that is the same either way. */
const tickedDays = (preview: LeaveBenefitDatePreview) => (preview.ticked!.find((row) => row.leaveTypeId === annual) ?? preview.same.find((row) => row.leaveTypeId === annual))?.days;
const untick = async (id: string) => {
  const { clear } = await show(id);
  await clearLeaveBenefitDate(w.ctx, { employmentId: id, reason: 'Fictional: back to the default', fingerprint: clear!.fingerprint, confirmBelowZero: clear!.belowZero });
};
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => {
  expect(error).toBeInstanceOf(LeaveBenefitDateError);
  return (error as LeaveBenefitDateError).code;
});
const recalculate = (id: string) => reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
const plansAina = (code = 'AINA') => aina(w, code, 6, JOINED_ON);

describe('the plan\'s Aina', () => {
  it('not ticked she has 18.00, and leave follows her latest Job Grade; no date is filled in for her', async () => {
    const id = await plansAina();
    const latest = { joinedOn: JOINED_ON, gradeName: 'JG2', gradeStartedOn: PROMOTED, reference: 'latestGrade', inUse: null, unavailable: null };
    expect(await show(id)).toMatchObject({ ...latest, benefitOn: null, issue: 'dateMissing', keptGradeName: null, ticked: null, set: null, same: [{ leaveTypeId: annual, days: 18 }] });
    expect(await show(id, PROMOTED)).toMatchObject({ ...latest, benefitOn: PROMOTED, issue: null, notTicked: [{ leaveTypeId: annual, days: 18, balance: 12 }] });
    expect(await total(id)).toBe(12);
  });

  it.each(PLAN)('%s gives %d days: shown, saved, and the same again from every engine', async (benefitOn, days, kept) => {
    const id = await plansAina();
    const before = await ledger(id);
    const preview = await show(id, benefitOn);
    expect([preview.issue, preview.keptGradeName, tickedDays(preview)]).toEqual([null, kept, days]);
    expect(preview.noDifference).toBe(days === 18 ? 'beforeLeaveYear' : null);
    expect(preview.set!.changes.map((change) => [change.days, change.before, change.after])).toEqual(days === 18 ? [] : [[days - 18, 12, days - 6]]);
    await tick(w, id, benefitOn);
    expect([await total(id), await inUse(id)]).toEqual([days - 6, benefitOn]);

    // One entry, of today, and none where nothing changes. Nothing the engines run afterwards adds to it.
    const saved = await ledger(id);
    expect(saved.filter((row) => !before.some((old) => old.id === row.id)).map((row) => [Number(row.days), row.effectiveOn])).toEqual(days === 18 ? [] : [[days - 18, FIXTURE_TODAY]]);
    await recalculate(id);
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    expect(await ledger(id)).toEqual(saved);
    expect((await leaveEntitlementBreakdown(w.ctx, id, annual, FIXTURE_TODAY, 'en', { derivation: true }))!.entitlement.displayEntitlementDays).toBe(days);
  });

  it('a date years ahead, 01-Jan-2030: 14.00 this year, and the JG2 table from 2030', async () => {
    const id = await plansAina();
    const preview = await show(id, '2030-01-01');
    expect(preview.ticked).toMatchObject([{ leaveTypeId: annual, days: 14, difference: -4, balance: 8, nextYear: { from: '2030-01-01', to: '2030-12-31', days: 18 } }]);
    expect(waitsForDate(preview)).toBe(true);
    await tick(w, id, '2030-01-01');
    expect(await total(id)).toBe(8);
    expect(await show(id)).toMatchObject({ inUse: '2030-01-01', keptGradeName: 'JG1', set: null, clear: { changes: [{ days: 4, before: 8, after: 12 }] } });
  });

  it('before the leave year both boxes name the one table and the balance each way, also while another date is in use', async () => {
    const id = await plansAina();
    expect((await show(id, '2015-01-01')).same).toEqual([{ leaveTypeId: annual, leaveType: 'Annual Leave', days: 18, wholeYear: { tableDays: 18, balance: 12, tickedBalance: 12 } }]);
    await tick(w, id);
    expect(await total(id)).toBe(9);
    // 9.00 now; without the tick, or from 01-Jan-2015, it is 12.00 again.
    const preview = await show(id, '2015-01-01');
    expect(preview.same[0].wholeYear).toEqual({ tableDays: 18, balance: 12, tickedBalance: 12 });
    expect(preview.set!.changes).toMatchObject([{ days: 3, before: 9, after: 12 }]);
  });
});

describe('a date before the employee joined', () => {
  it('changes no year of service, no table version and no earlier leave year', async () => {
    // From five years of service JG2 gives 24. Aina has four, and would have eleven if service counted from 2015.
    await owner.db.update(schema.entitlementTemplate).set({ serviceBands: [{ fromYears: 0, toYears: 5, days: 18 }, { fromYears: 5, toYears: null, days: 24 }] })
      .where(eq(schema.entitlementTemplate.name, 'Fictional JG2 Standard'));
    // Both tables gave 30 days until the end of 2019.
    for (const name of ['Fictional JG1 Standard', 'Fictional JG2 Standard']) {
      const [now] = await owner.db.select().from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.name, name));
      const { id: _id, ...old } = now;
      await owner.db.insert(schema.entitlementTemplate).values({ ...old, serviceBands: [{ fromYears: 0, toYears: null, days: 30 }], validFrom: '2010-01-01', validTo: '2019-12-31' });
    }
    const id = await hire(w, 'EARLIER-YEARS', { hiredOn: JOINED_ON });
    await openLeaveYear(w.ctx, { year: 2025, employmentIds: [id] });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id);
    await recalculate(id);
    const before = await ledger(id);
    expect(before.some((row) => row.effectiveOn < '2026-01-01')).toBe(true);
    for (const benefitOn of ['2015-01-01', '2019-06-01', JOINED_ON]) {
      const preview = await show(id, benefitOn);
      expect([tickedDays(preview), preview.keptGradeName, preview.noDifference, preview.joinedOn], benefitOn).toEqual([18, null, 'beforeLeaveYear', JOINED_ON]);
      await tick(w, id, benefitOn);
      await recalculate(id);
      expect(await ledger(id), benefitOn).toEqual(before);
    }
    // The day after she joined: JG1 is known, and its table would count until the day before. It still gives no earlier year a day.
    expect((await show(id, '2022-03-02')).keptGradeName).toBe('JG1');
    await tick(w, id, '2022-03-02');
    expect(await ledger(id)).toEqual(before);
  });

  it('who joined and moved within this leave year: before the first day the reason is the day they joined', async () => {
    const id = await hire(w, 'THIS-YEAR', { hiredOn: '2026-03-01' });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id);
    await recalculate(id);
    const before = await ledger(id);
    for (const [benefitOn, why] of [['2026-02-01', 'beforeJoining'], ['2026-03-01', 'beforeJoining'], ['2026-01-01', 'beforeLeaveYear']] as const) {
      const preview = await show(id, benefitOn);
      expect([preview.keptGradeName, preview.noDifference, preview.set!.changes], benefitOn).toEqual([null, why, []]);
    }
    await tick(w, id, '2026-02-01');
    expect(await ledger(id)).toEqual(before);
  });
});

describe('every earning method, for a date three months before the Job Grade started', () => {
  // 01-Apr-2026: JG1 for January to March, JG2 for April to December. [method, the year both ways, by 01-Dec-2026, correction]
  const cases = [
    [null, [18, 17], null, -1],
    ['grant_on_hire_prorated', [18, 17], null, -1],
    ['earned_monthly', [18, 17], [18, 17], -1],
    ['earned_quarterly', [18, 17], [18, 17], -1],
    // 90 days at 14 a year is 3.45. 275 at 18 is 13.56 for the year, and 245 is 12.08 by 01-Dec.
    ['earned_daily', [18, 17.01], [16.52, 15.53], -0.99],
    // Joined on 01-Jan: the anniversary of 2026 is before the date, so the kept table gives that year.
    ['earned_yearly', [18, 14], [18, 14], -4],
    // Credited on the last day of the year: nothing to correct today.
    ['earned_yearly_end', [18, 17], [0, 0], null],
  ] as const;
  it.each(cases)('%s', async (accrualMethod, year, byToday, correction) => {
    await owner.db.update(schema.leaveType).set({ accrualMethod }).where(eq(schema.leaveType.id, annual));
    const id = await promoted(w, `METHOD-${String(accrualMethod).replaceAll('_', '-')}`);
    if (byToday) await accrueEarnedLeave(w.ctx, { asOf: FIXTURE_TODAY, employmentIds: [id] });
    else await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    const given = byToday ? byToday[0] : year[0];
    expect(await total(id)).toBe(given);
    const preview = await show(id, '2026-04-01');
    expect([preview.notTicked[0].days, preview.ticked![0].days, preview.notTicked[0].byToday, preview.ticked![0].byToday]).toEqual([...year, ...(byToday ?? [null, null])]);
    expect(preview.set!.changes.map((change) => change.days)).toEqual(correction === null ? [] : [correction]);
    await tick(w, id, '2026-04-01');
    expect(await total(id)).toBe(Math.round((given + (correction ?? 0)) * 100) / 100);
    const saved = await ledger(id);
    await accrueEarnedLeave(w.ctx, { asOf: FIXTURE_TODAY, employmentIds: [id] });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await recalculate(id);
    expect(await ledger(id)).toEqual(saved);
    await untick(id);
    expect(await total(id)).toBe(given);
  });
});

describe('several Job Grades', () => {
  it('the date decides which earlier table counts: JG1 until March, JG2 until June, JG3 now', async () => {
    const jg3 = await grade(w, 'JG3');
    await table(w, 'Fictional JG3 Standard', annual, 22, { gradeIds: [jg3] });
    const id = await hire(w, 'THREE-GRADES', { hiredOn: JOINED_ON });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id, { on: '2026-04-01' });
    await promote(w, id, { on: '2026-07-01', gradeId: jg3 });
    await recalculate(id);
    expect(await total(id)).toBe(22);
    // [date, whose table counts before it, the year]
    for (const [benefitOn, kept, days] of [
      ['2026-10-01', 'JG2', 19], // 9 months at 18 is 13.50, 3 at 22 is 5.50
      ['2026-07-01', 'JG2', 20], // 9.00 and 11.00
      ['2026-05-01', 'JG2', 20.67], // 6.00 and 14.67: on 30-Apr she had JG2
      ['2026-04-01', 'JG1', 20], // 3.50 and 16.50: on 31-Mar she still had JG1
      ['2025-06-01', 'JG1', 22],
    ] as const) {
      const preview = await show(id, benefitOn);
      expect([preview.keptGradeName, tickedDays(preview)], benefitOn).toEqual([kept, days]);
      await tick(w, id, benefitOn);
      expect(await total(id), benefitOn).toBe(days);
      await recalculate(id);
      expect(await total(id), benefitOn).toBe(days);
    }
    await untick(id);
    expect(await total(id)).toBe(22);
  });

  it('away from a Job Grade and back: a date in its first period gives no difference', async () => {
    const id = await hire(w, 'BACK', { hiredOn: JOINED_ON, gradeId: w.jg2 });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id, { on: '2026-04-01', gradeId: w.jg1, kind: 'demotion' });
    await promote(w, id, { on: '2026-07-01' });
    await recalculate(id);
    const before = await ledger(id);
    const preview = await show(id, '2026-03-01');
    expect([preview.keptGradeName, preview.gradeName, preview.noDifference, preview.set!.changes]).toEqual(['JG2', 'JG2', 'sameDays', []]);
    await tick(w, id, '2026-03-01');
    await recalculate(id);
    expect(await ledger(id)).toEqual(before);
    // Within the time away it is JG1's table that counts until the date: 14 until May, 18 from June.
    const away = await show(id, '2026-06-01');
    expect([away.keptGradeName, tickedDays(away)]).toEqual(['JG1', 16.33]);
  });
});

describe('from one date to another, and back', () => {
  it('a date without effect after one that mattered, and unticking, both return the balance', async () => {
    const id = await plansAina();
    const audits = async () => (await recalculations(id)).slice(audited).map((row) => [row.reason, Number(row.delta)]);
    const audited = (await recalculations(id)).length;
    await tick(w, id);
    expect(await total(id)).toBe(9);
    await tick(w, id, '2015-01-01');
    expect(await total(id)).toBe(12);
    await tick(w, id, '2026-04-01');
    expect(await total(id)).toBe(11);
    await untick(id);
    expect(await total(id)).toBe(12);
    expect(await audits()).toEqual([['benefit_date_set', -3], ['benefit_date_set', 3], ['benefit_date_set', -1], ['benefit_date_cleared', 1]]);
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'replaced'], ['2015-01-01', 'replaced'], ['2026-04-01', 'unticked']]);
    // The record of each: the days each save changed, and none for the one that kept nothing.
    expect((await leaveBenefitDateHistoryFor(w.ctx, id))!.map((row) => [row.benefitOn, row.keptGradeName, row.gradeName, row.endedKind])).toEqual([
      ['2026-04-01', 'JG1', 'JG2', 'unticked'], ['2015-01-01', null, 'JG2', 'replaced'], [BENEFIT_ON, 'JG1', 'JG2', 'replaced'],
    ]);
  });

  it('between two dates without effect, and out of one: only the record changes', async () => {
    const id = await plansAina();
    const before = [await ledger(id), await recalculations(id)];
    await tick(w, id, '2015-01-01');
    await tick(w, id, '2016-01-01');
    await untick(id);
    expect([await ledger(id), await recalculations(id)]).toEqual(before);
    expect(await dates(id)).toEqual([['2015-01-01', 'replaced'], ['2016-01-01', 'unticked']]);
    // Three saves, and each of them says that it changed no days.
    const written = (await events(id)).filter((event) => event.eventType.startsWith('employment.leave_benefit_date')).map((event) => event.payload as { days?: unknown; reason?: string });
    expect(written.filter((event) => event.reason).map((event) => event.days)).toEqual([[], [], []]);
  });

  it.each(['2015-01-01', '2026-04-01', '2030-01-01'])('%s saved twice: the second is refused and posts nothing', async (benefitOn) => {
    const id = await plansAina();
    const { set } = await show(id, benefitOn);
    await tick(w, id, benefitOn);
    const saved = [await ledger(id), await dateRows(id), await events(id)];
    expect(await show(id, benefitOn)).toMatchObject({ inUse: benefitOn, set: null });
    expect(await codeOf(setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn, reason: REASON, fingerprint: set!.fingerprint }))).toBe('nothingChanged');
    expect([await ledger(id), await dateRows(id), await events(id)]).toEqual(saved);
  });

  it('two dates never share a fingerprint, also when neither changes anything', async () => {
    const only = await hire(w, 'ONE-GRADE', { hiredOn: JOINED_ON });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [only] });
    for (const id of [await plansAina(), only]) {
      const [a, b] = [(await show(id, '2015-01-01')).set!, (await show(id, '2015-01-02')).set!];
      expect([a.changes, b.changes]).toEqual([[], []]);
      expect(a.fingerprint).not.toBe(b.fingerprint);
      // What HR saw for one date cannot save the other.
      expect(await codeOf(setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: '2015-01-02', reason: REASON, fingerprint: a.fingerprint }))).toBe('previewChanged');
      expect(await dates(id)).toEqual([]);
      await setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: '2015-01-02', reason: REASON, fingerprint: b.fingerprint });
      expect(await dates(id)).toEqual([['2015-01-02', null]]);
      // Taking it away has one of its own, and it does not depend on what is typed in the box meanwhile.
      const [open, typed] = [(await show(id)).clear!, (await show(id, '2017-05-05')).clear!];
      expect(open.fingerprint).toBe(typed.fingerprint);
      expect([a.fingerprint, b.fingerprint]).not.toContain(open.fingerprint);
    }
  });
});

describe('the first and the last year', () => {
  it.each([['0001-01-01', 18, null], ['0099-03-01', 18, null], ['9999-12-31', 14, 'JG1'], ['9999-01-01', 14, 'JG1']] as const)('%s: shown, saved, read back and taken away', async (benefitOn, days, kept) => {
    const id = await plansAina();
    const preview = await show(id, benefitOn);
    expect([preview.benefitOn, preview.keptGradeName, tickedDays(preview)]).toEqual([benefitOn, kept, days]);
    await tick(w, id, benefitOn);
    expect([await total(id), await inUse(id), (await dateRows(id))[0].benefitOn]).toEqual([days - 6, benefitOn, benefitOn]);
    expect((await leaveBenefitDateHistoryFor(w.ctx, id))![0]).toMatchObject({ benefitOn, toCome: kept !== null, keptGradeName: kept });
    const saved = await ledger(id);
    await recalculate(id);
    expect(await ledger(id)).toEqual(saved);
    // The next leave year too: 14 on JG1, 18 on JG2.
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [id] });
    expect((await entries(id, annual)).filter(([kind, , on]) => kind === 'accrual' && on === '2027-01-01').map(([, given]) => given)).toEqual([days]);
    await untick(id);
    expect(await inUse(id)).toBeNull();
  });

  it('the day before, and the end of a leave year', () => {
    expect(['0001-01-01', '0099-03-01', '0100-01-01', '2024-03-01', '9999-12-31'].map(dayBefore)).toEqual(['0000-12-31', '0099-02-28', '0099-12-31', '2024-02-29', '9999-12-30']);
    expect(['2026-01-01', '2026-03-01', '9998-01-01', '9999-01-01', '9999-03-01'].map(leaveCycleEnd)).toEqual(['2026-12-31', '2027-02-28', '9998-12-31', '9999-12-31', '9999-12-31']);
  });
});

describe('Employment History after the date was saved', () => {
  const move = async (id: string, effectiveDate: string) => {
    const promotion = (await movementHistory(w.ctx, id)).find((row) => row.kind === 'promotion' && row.status === 'applied')!;
    return editMovementEvent(w.ctx, { employmentId: id, movementId: promotion.id, kind: 'promotion', effectiveDate, gradeId: w.jg2, reason: 'Fictional: the letter was corrected' });
  };

  it.each([
    // [date, the corrected start of JG2, the grade kept before and after, days of 2026]
    ['2015-01-01', '2026-08-01', null, null, 18],
    ['2026-04-01', '2026-08-01', 'jg1', 'jg1', 17],
    // The promotion moved to before the date: JG1 is now the period before today's.
    ['2026-04-01', '2026-02-01', 'jg1', 'jg1', 17],
  ] as const)('%s, and JG2 now since %s: the date stays', async (benefitOn, start, before, after, days) => {
    const id = await plansAina();
    await tick(w, id, benefitOn);
    expect((await dateRows(id))[0].keptGradeId).toBe(before && w[before]);
    expect((await move(id, start)).leaveBenefitDate).toBe('kept');
    expect(await dates(id)).toEqual([[benefitOn, 'grade_corrected'], [benefitOn, null]]);
    expect((await dateRows(id)).at(-1)).toMatchObject({ gradeId: w.jg2, keptGradeId: after && w[after], gradeStartedOn: start, benefitOn });
    await recalculate(id);
    expect([await total(id), await inUse(id)]).toEqual([days - 6, benefitOn]);
    expect((await leaveBenefitDateHistoryFor(w.ctx, id))!.map((row) => [row.carriedOn, row.endedKind])).toEqual([[true, null], [false, 'grade_corrected']]);
  });

  it('a new Job Grade ends every date, one that kept nothing too, and the new grade starts unticked', async () => {
    const jg3 = await grade(w, 'JG3');
    await table(w, 'Fictional JG3 Standard', annual, 22, { gradeIds: [jg3] });
    const early = await plansAina('EARLY');
    await tick(w, early, '2015-01-01');
    const only = await hire(w, 'ONE-GRADE', { hiredOn: JOINED_ON });
    const none = await hire(w, 'NO-GRADE', { hiredOn: JOINED_ON, gradeId: null });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [only, none] });
    for (const id of [only, none]) await tick(w, id, '2026-10-01');
    for (const id of [early, only, none]) {
      const benefitOn = id === early ? '2015-01-01' : '2026-10-01';
      expect(await inUse(id)).toBe(benefitOn);
      await promote(w, id, { on: '2026-11-15', gradeId: jg3 });
      expect(await dates(id)).toEqual([[benefitOn, 'grade_changed']]);
      expect([await inUse(id), (await show(id)).inUse]).toEqual([null, null]);
      await recalculate(id);
      // The employee without a Job Grade had no table to be given 2026 on. A recalculation gives no first entry; opening the year does.
      expect(await total(id)).toBe(id === early ? 16 : id === only ? 22 : 0);
      await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
      expect(await total(id)).toBe(id === early ? 16 : 22);
    }
  });
});
