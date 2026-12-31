/**
 * Board 790f6fbc: GENERATE ENTITLEMENT UNTIL MONTH, on the real engines and a real database (16 November 2026).
 *
 * What must hold, because this run writes real leave balances:
 *  1. ONE CALCULATION: each month's figure is the shared formula's own for that month's last day (or today).
 *  2. NO MONTH = THE RUN AS IT WAS, and a month changes Annual Leave with Monthly Accrual only.
 *  3. NOTHING IS ADDED TWICE OR TAKEN AWAY, whatever months are generated in whatever order, and by the automatic run after them.
 *  4. A preview is the run; a month nobody can choose is refused with nothing written; one failed accrual leaves the other's days.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Fails the accrual of the dates named here. Why this function and not the accrual: see test/r301-generate-earned-accrual.test.ts. */
const accrualAt = vi.hoisted(() => ({ fails: [] as string[], asked: [] as string[] }));
vi.mock('../core/entitlement-template', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/entitlement-template')>();
  return {
    ...actual,
    leaveTypeIdsWithTemplatesAt: async (...args: Parameters<typeof actual.leaveTypeIdsWithTemplatesAt>) => {
      accrualAt.asked.push(args[1]);
      if (accrualAt.fails.includes(args[1])) throw new Error(`Injected failure for ${args[1]}`);
      return actual.leaveTypeIdsWithTemplatesAt(...args);
    },
  };
});

import { accrueEarnedLeave, earnedToDateFor, reprojectEntitlementForEmployment } from '../core/leave';
import { applyRounding } from '../core/leave-compute';
import { updateEntitlementTemplate } from '../core/entitlement-template';
import {
  leaveGenerationRunCsv, leaveGenerationRunResults, listLeaveGenerationRunsPage, previewLeaveGeneration, runLeaveGeneration,
} from '../core/leave-generation';
import * as schema from '../db/schema';
import { generationLineReason } from '../lib/leave-generation-results';
import { untilMonthAsOf } from '../lib/leave-generation-month';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { NOW, TODAY, agreed, everyone, lineOf, untilMonthWorld, type UntilMonthWorld } from './helpers/until-month-world';

let b: Base;
let w: UntilMonthWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = untilMonthWorld(b);
  accrualAt.fails = [];
  accrualAt.asked = [];
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

const preview = (untilMonth?: number, over = {}) => previewLeaveGeneration(w.ctx, everyone(untilMonth, over));
const run = (untilMonth?: number, over = {}) => runLeaveGeneration(w.ctx, everyone(untilMonth, over));
/** The timer's own run (scripts/accrue-earned.ts), today. */
const automatic = () => accrueEarnedLeave(w.ctx, { asOf: TODAY });
const months = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

describe('one calculation', () => {
  it('each month from January to the current one gives what the shared formula gives for its last day, with every credit day and rounding rule', async () => {
    await w.monthlyAnnual(16);
    const people = { 'long service': [await w.hire('Fictional Long Service'), '2023-01-02'], 'joined in April': [await w.hire('Fictional Joiner', '2026-04-20'), '2026-04-20'] } as const;
    const bands = [{ from: 0, to: 0.49, result: 0 }, { from: 0.5, to: 1, result: 1 }];
    const settings = [
      { accrualDay: null, roundingMethod: null, roundingBands: null },
      { accrualDay: 10, roundingMethod: null, roundingBands: null },
      { accrualDay: 31, roundingMethod: null, roundingBands: null },
      { accrualDay: null, roundingMethod: 'up', roundingBands: null },
      { accrualDay: null, roundingMethod: 'down', roundingBands: null },
      { accrualDay: null, roundingMethod: 'nearest_half', roundingBands: null },
      { accrualDay: null, roundingMethod: 'custom', roundingBands: bands },
    ] as const;
    let compared = 0;
    for (const s of settings) {
      await w.setType(w.annual, s);
      for (const m of months) {
        const asOf = untilMonthAsOf(2026, m, TODAY);
        const r = await preview(m);
        for (const [who, [id, hiredOn]] of Object.entries(people)) {
          const where = `${who}, month ${m}, ${JSON.stringify(s)}`;
          if (hiredOn > asOf) {
            expect(lineOf(r, id, w.annual)?.summary?.earnedToDate ?? null, where).toBeNull();
            continue;
          }
          const raw = earnedToDateFor({ method: 'earned_monthly', accrualDay: s.accrualDay, annualDays: 16, cycleStart: '2026-01-01', hiredOn, leaveCycle: 'calendar', asOf });
          const figure = applyRounding(raw, s.roundingMethod, null, s.roundingBands);
          expect(lineOf(r, id, w.annual).summary, where).toMatchObject({ earningMethod: 'earned_monthly', untilMonth: m, earnedToDate: figure, existing: 0, additional: figure });
          expect(lineOf(r, id, w.annual).summary!.working, where).toMatchObject({ annualDays: 16, totalPeriods: 12, beforeLimits: raw });
          compared += 1;
        }
      }
    }
    // 11 months for one, and April to November for the other.
    expect(compared).toBe(settings.length * (11 + 8));
    // Written out by hand: 16 days a year, 9 months; with the 31st as credit day November is not earned on the 16th.
    await w.setType(w.annual, { accrualDay: null, roundingMethod: null, roundingBands: null });
    expect(lineOf(await preview(9), people['long service'][0], w.annual).summary).toMatchObject({ earnedToDate: 12, working: { periods: 9 } });
    expect(lineOf(await preview(9), people['joined in April'][0], w.annual).summary).toMatchObject({ earnedToDate: 8, working: { periods: 6 } });
    await w.setType(w.annual, { accrualDay: 31 });
    expect(lineOf(await preview(11), people['long service'][0], w.annual).summary).toMatchObject({ earnedToDate: 13.33, working: { periods: 10 } });
  }, 240_000);

  it('the table of the approved picture: 10.67 held, 12.00 earned by September, 1.33 added', async () => {
    await w.monthlyAnnual(16);
    const medical = await w.upFront('FICT_MED', 'Medical Leave', 14);
    const aina = await w.hire('Fictional Aina');
    await run(8);
    expect(await w.rows(aina)).toEqual(['10.67 on 2026-08-31 accrual']);
    const r = await preview(9);
    expect(lineOf(r, aina, w.annual).summary).toEqual({
      earningMethod: 'earned_monthly', untilMonth: 9, earnedToDate: 12, existing: 10.67, additional: 1.33,
      working: { method: 'earned_monthly', firstYearAtOnce: false, annualDays: 16, totalPeriods: 12, periods: 9, beforeLimits: 12 },
    });
    expect(lineOf(r, aina, medical).summary).toEqual({ earningMethod: 'grant_on_hire_prorated', untilMonth: null, earnedToDate: 14, existing: 14, additional: 0, working: null });
    expect(r.employees).toMatchObject([{ employmentId: aina, status: 'granted', days: 1.33 }]);
  });
});

describe('no month is the run as it was', () => {
  it('nothing in the answer, the rows or the event knows a month, and the current month gives the same days', async () => {
    await w.monthlyAnnual();
    const sick = await w.upFront('FICT_SICK', 'Sick Leave', 14);
    const aina = await w.hire('Fictional Aina'), chen = await w.hire('Fictional Chen', '2026-05-04');
    const plain = await preview(), november = await preview(11);
    expect(plain).not.toHaveProperty('untilMonth');
    expect(plain.accrual).not.toHaveProperty('month');
    expect(plain.accrual).not.toHaveProperty('failedLeaveTypes');
    expect(plain.lines.some((l) => 'joinedAfterMonth' in l)).toBe(false);
    // The same days on the same date, for everyone; only the month itself is new.
    const { month, ...sameAccrual } = november.accrual!;
    expect(month).toEqual({ untilMonth: 11, asOf: TODAY, leaveTypeIds: [w.annual] });
    expect({ ...agreed(november), accrual: sameAccrual, untilMonth: undefined }).toEqual(agreed(plain));

    const done = await run();
    expect(agreed(done)).toEqual(agreed(plain));
    expect([await w.rows(aina), await w.rows(chen), await w.rows(aina, sick)]).toEqual([['11 on 2026-11-16 accrual'], ['7 on 2026-11-16 accrual'], ['14 on 2026-01-01 accrual']]);
    const [stored] = await owner.db.select().from(schema.leaveGenerationRun);
    expect(stored).toMatchObject({ leaveYear: 2026, untilMonth: null });
    const [event] = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'leave-generation.run'));
    expect(event.payload).not.toHaveProperty('untilMonth');
    // Asked again until the current month: nothing is left to add.
    expect((await run(11)).accrual).toMatchObject({ posted: 0, upToDate: 2, days: 0 });
  });

  it('a past year without a month, and until its December, give the same', async () => {
    await w.monthlyAnnual();
    const aina = await w.hire('Fictional Aina');
    const plain = await preview(undefined, { year: 2025 }), december = await preview(12, { year: 2025 });
    const { month, ...sameAccrual } = december.accrual!;
    expect(month).toMatchObject({ untilMonth: 12, asOf: '2025-12-31' });
    expect({ ...agreed(december), accrual: sameAccrual, untilMonth: undefined }).toEqual(agreed(plain));
    await run(12, { year: 2025 });
    expect(await w.rows(aina)).toEqual(['12 on 2025-12-31 accrual']);
  });
});

describe('never twice, never taken away', () => {
  it('September, September again, October, September, then the automatic run', async () => {
    await w.monthlyAnnual();
    const aina = await w.hire('Fictional Aina');
    const added = async (month: number) => {
      const rehearsed = await preview(month);
      const done = await run(month);
      expect(agreed(done), `until month ${month}: the preview is the run`).toEqual(agreed(rehearsed));
      return [done.accrual!.posted, done.accrual!.days];
    };
    expect(await added(9)).toEqual([1, 9]);
    expect(await added(9)).toEqual([0, 0]);
    expect(await added(10)).toEqual([1, 1]);
    // An earlier month after a later one: nothing added, nothing removed. The preview says what is held and what the month alone earns.
    expect(lineOf(await preview(9), aina, w.annual).summary).toMatchObject({ earnedToDate: 9, existing: 10, additional: 0 });
    expect(await added(9)).toEqual([0, 0]);
    expect(await added(1)).toEqual([0, 0]);
    expect(await w.rows(aina)).toEqual(['9 on 2026-09-30 accrual', '1 on 2026-10-31 accrual']);
    // The timer adds November alone, and then nothing.
    expect((await automatic()).granted).toBe(1);
    expect((await automatic()).granted).toBe(0);
    expect(await w.rows(aina)).toEqual(['9 on 2026-09-30 accrual', '1 on 2026-10-31 accrual', '1 on 2026-11-16 accrual']);
  });

  it('the automatic run first, then any month: nothing', async () => {
    await w.monthlyAnnual();
    const aina = await w.hire('Fictional Aina');
    await automatic();
    for (const month of [11, 9, 3]) expect((await run(month)).accrual, `month ${month}`).toMatchObject({ posted: 0, upToDate: 1, days: 0 });
    expect(await w.rows(aina)).toEqual(['11 on 2026-11-16 accrual']);
  });

  it('a profile change and a table change after a run for the current month post no adjustment', async () => {
    const table = await w.monthlyAnnual();
    const aina = await w.hire('Fictional Aina');
    await run(11);
    const change = (trigger: string) => reprojectEntitlementForEmployment(w.ctx, { employmentId: aina, trigger });
    expect(await change('test profile change')).toEqual({ affected: 0, totalDelta: 0 });
    // A longer-service row is added to the table; it does not reach this employee.
    await updateEntitlementTemplate(w.ctx, { lineageId: table.lineageId, serviceBands: [{ fromYears: 0, toYears: 10, days: 12 }, { fromYears: 10, toYears: null, days: 18 }], validFrom: '2026-01-01' });
    expect(await change('test table change')).toEqual({ affected: 0, totalDelta: 0 });
    expect(await w.rows(aina)).toEqual(['11 on 2026-11-16 accrual']);
  });

  /** The recalculation compares with today, as it does after any run. So after an EARLIER month a change to the employee adds the
   *  months in between; it takes nothing back, and no later run gives them again. */
  it('and after an earlier month it brings the balance to today, once', async () => {
    await w.monthlyAnnual();
    const aina = await w.hire('Fictional Aina');
    await run(9);
    expect(await reprojectEntitlementForEmployment(w.ctx, { employmentId: aina, trigger: 'test profile change' })).toEqual({ affected: 1, totalDelta: 2 });
    expect(await w.rows(aina)).toEqual(['9 on 2026-09-30 accrual', '2 on 2026-11-16 adjustment']);
    expect((await run(11)).accrual).toMatchObject({ posted: 0, days: 0 });
    expect((await run(9)).accrual).toMatchObject({ posted: 0, days: 0 });
    expect((await automatic()).granted).toBe(0);
  });
});

describe('the month changes Monthly Accrual only', () => {
  it('with an upfront leave type, and with no leave type chosen: Annual Leave to September, the other as without a month', async () => {
    await w.monthlyAnnual();
    const sick = await w.upFront('FICT_SICK', 'Sick Leave', 14);
    const aina = await w.hire('Fictional Aina');
    const plain = await preview();
    for (const leaveTypeIds of [[w.annual, sick], []]) {
      const r = await preview(9, { leaveTypeIds });
      expect(r.untilMonth).toBe(9);
      expect(r.accrual).toMatchObject({ asOf: '2026-09-30', month: { untilMonth: 9, asOf: '2026-09-30', leaveTypeIds: [w.annual] }, posted: 1, days: 9 });
      const { summary: _a, ...sickLine } = lineOf(r, aina, sick), { summary: _b, ...plainSick } = lineOf(plain, aina, sick);
      expect(sickLine).toEqual(plainSick);
      expect(lineOf(r, aina, sick).summary).toMatchObject({ untilMonth: null, additional: 14 });
    }
    await run(9);
    expect([await w.rows(aina), await w.rows(aina, sick)]).toEqual([['9 on 2026-09-30 accrual'], ['14 on 2026-01-01 accrual']]);
  });

  it.each(['earned_daily', 'earned_quarterly', 'earned_yearly', 'earned_yearly_end', null])('%s: the same with and without a month, and none is recorded', async (accrualMethod) => {
    await w.monthlyAnnual(12, { accrualMethod: accrualMethod as never });
    await w.hire('Fictional Aina');
    await w.hire('Fictional Chen', '2026-05-04');
    const plain = await preview(), september = await preview(9);
    expect(september).toEqual(plain);
    const done = await run(9);
    expect(done).not.toHaveProperty('untilMonth');
    expect(agreed(done)).toEqual(agreed(plain));
    expect((await owner.db.select({ untilMonth: schema.leaveGenerationRun.untilMonth }).from(schema.leaveGenerationRun))).toEqual([{ untilMonth: null }]);
  });

  it('beside another earned leave type: two accruals, each to its own day', async () => {
    await w.monthlyAnnual();
    const daily = await w.otherAnnual('earned_daily', 36.5);
    const aina = await w.hire('Fictional Aina');
    const rehearsed = await preview(9);
    accrualAt.asked = [];
    const done = await run(9);
    expect(accrualAt.asked).toEqual([TODAY, '2026-09-30']);
    expect(agreed(done)).toEqual(agreed(rehearsed));
    // 36.5 days a year is a tenth of a day each day; 16 November is day 320.
    expect(await w.rows(aina, daily)).toEqual(['32 on 2026-11-16 accrual']);
    expect(await w.rows(aina)).toEqual(['9 on 2026-09-30 accrual']);
    expect(done.accrual).toMatchObject({ asOf: TODAY, month: { asOf: '2026-09-30' }, posted: 2, days: 41, error: null });
    expect(done.accrual!.byLeaveType.map((t) => [t.leaveTypeName, t.days])).toEqual([['Annual Leave', 9], ['Other Annual Leave', 32]]);
  });
});

describe('who gets what, by when they joined and left', () => {
  it('joined after the month: nothing and the date is said; in it and before the year: earned to its end', async () => {
    await w.monthlyAnnual();
    const after = await w.hire('Fictional After', '2026-10-05'), inside = await w.hire('Fictional Inside', '2026-09-10'), before = await w.hire('Fictional Before', '2019-06-01');
    const r = await preview(9);
    const line = lineOf(r, after, w.annual);
    expect(line).toMatchObject({ outcome: 'earned_method', earnedAccrual: null, joinedAfterMonth: '2026-10-05' });
    expect(generationLineReason(line)).toEqual({ key: 'generateReason_joined_after_month', date: '2026-10-05', fix: null });
    expect(line.summary).toMatchObject({ untilMonth: 9, earnedToDate: null, existing: null, additional: 0 });
    expect(r.employees.find((e) => e.employmentId === after)).toMatchObject({ status: 'not_granted', days: 0 });
    expect(lineOf(r, inside, w.annual)).not.toHaveProperty('joinedAfterMonth');
    await run(9);
    expect([await w.rows(after), await w.rows(inside), await w.rows(before)]).toEqual([[], ['1 on 2026-09-30 accrual'], ['9 on 2026-09-30 accrual']]);
    // They are given their own months by a later one.
    await run(10);
    expect(await w.rows(after)).toEqual(['1 on 2026-10-31 accrual']);
  });

  it('left before, in and after the month, where an eligibility rule gives the table: only who was still there on its last day', async () => {
    await w.monthlyAnnual();
    const left = [await w.hire('Fictional June', '2023-01-02', '2026-06-30'), await w.hire('Fictional September', '2023-01-02', '2026-09-15'), await w.hire('Fictional October', '2023-01-02', '2026-10-31')];
    const rehearsed = await preview(9);
    expect(agreed(await run(9))).toEqual(agreed(rehearsed));
    expect(await Promise.all(left.map((id) => w.rows(id)))).toEqual([[], [], ['9 on 2026-09-30 accrual']]);
    // Until June, the June leaver is given what they earned to their last day.
    await run(6);
    expect(await w.rows(left[0])).toEqual(['6 on 2026-06-30 accrual']);
  });

  /** Recorded, not approved: with the leave type's only table the shared calculation does not stop at the last working day
   *  (test/790f6fbc-leaver-earning-db.test.ts). A month never gives a leaver more than the run without one does. */
  it('and where the leave type has one table and no rule, never more than the run without a month', async () => {
    await w.monthlyAnnual(12, {}, 'sole table');
    const june = await w.hire('Fictional June', '2023-01-02', '2026-06-30');
    const today = lineOf(await preview(), june, w.annual).summary!.earnedToDate!;
    expect(today).toBe(11);
    for (const [month, earned] of [[6, 6], [9, 9], [11, 11]]) {
      expect(lineOf(await preview(month), june, w.annual).summary!.earnedToDate, `month ${month}`).toBe(earned);
      expect(earned).toBeLessThanOrEqual(today);
    }
  });

  it('a balance frozen for encashment is left alone', async () => {
    await w.monthlyAnnual();
    const frozen = await w.hire('Fictional Frozen'), open = await w.hire('Fictional Open');
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, frozen));
    const [resignation] = await owner.db.insert(schema.resignationRequest).values({ tenantId: b.tenantId, employmentId: frozen, personId, lastWorkingDay: '2026-12-31', status: 'accepted' }).returning({ id: schema.resignationRequest.id });
    await owner.db.insert(schema.leaveEncashmentSnapshot).values({ tenantId: b.tenantId, employmentId: frozen, resignationRequestId: resignation.id, leaveTypeId: w.annual, balanceDays: '5.00', encashableDays: '5.00', calculatedAsOf: '2026-06-01', status: 'frozen' });
    const rehearsed = await preview(9);
    expect(lineOf(rehearsed, frozen, w.annual).summary?.additional ?? 0).toBe(0);
    expect(agreed(await run(9))).toEqual(agreed(rehearsed));
    expect([await w.rows(frozen), await w.rows(open)]).toEqual([[], ['9 on 2026-09-30 accrual']]);
  });

  it('the maximum balance still limits it, and the working says so', async () => {
    await w.monthlyAnnual(12, { maxBalanceDays: '8' });
    const aina = await w.hire('Fictional Aina');
    expect(lineOf(await preview(9), aina, w.annual).summary).toMatchObject({ earnedToDate: 8, existing: 0, additional: 8, working: { beforeLimits: 9 } });
    await run(9);
    expect((await run(10)).accrual).toMatchObject({ posted: 0, days: 0 });
    expect(await w.rows(aina)).toEqual(['8 on 2026-09-30 accrual']);
  });

  it('a first part year given at once is not cut to the month', async () => {
    await w.monthlyAnnual(12, { yearCycleOverride: 'a2c' });
    const joiner = await w.hire('Fictional Joiner', '2026-04-01');
    const plain = lineOf(await preview(), joiner, w.annual).summary!, september = lineOf(await preview(9), joiner, w.annual).summary!;
    // 1 April to 31 December is 275 days: 12 / 365 x 275.
    expect([plain.earnedToDate, september.earnedToDate]).toEqual([9.04, 9.04]);
    expect(september.working).toMatchObject({ firstYearAtOnce: true, periods: null });
    await run(9);
    await run(11);
    expect(await w.rows(joiner)).toEqual(['9.04 on 2026-09-30 accrual']);
  });
});

describe('a leave year that is over', () => {
  it('is held back once the next one has leave, by the calendar', async () => {
    await w.monthlyAnnual();
    const started = await w.hire('Fictional Started'), fresh = await w.hire('Fictional Fresh');
    await run(9, { targetMode: 'individual', employmentIds: [started] });
    for (const month of [12, 6]) {
      const r = await preview(month, { year: 2025 });
      expect(r.accrual, `month ${month}`).toMatchObject({ heldBackNextYearStarted: 1, posted: 1, days: month });
      expect(lineOf(r, started, w.annual)).toMatchObject({ earnedAccrual: null, summary: { additional: 0 } });
    }
    await run(12, { year: 2025 });
    expect([await w.rows(started), await w.rows(fresh)]).toEqual([['9 on 2026-09-30 accrual'], ['12 on 2025-12-31 accrual']]);
  });

  it('is the employee’s own year when it starts on the joining date', async () => {
    await w.monthlyAnnual(12, { yearCycleOverride: 'a2a' });
    // Their years run from 1 July; for the other from 1 February.
    const july = await w.hire('Fictional July', '2023-07-01'), february = await w.hire('Fictional February', '2023-02-01');
    // June closes the July employee's year (12 months), and is the fifth month of the February one.
    expect([lineOf(await preview(6), july, w.annual).summary!.earnedToDate, lineOf(await preview(6), february, w.annual).summary!.earnedToDate]).toEqual([12, 5]);
    await run(9);
    expect([await w.rows(july), await w.rows(february)]).toEqual([['3 on 2026-09-30 accrual'], ['8 on 2026-09-30 accrual']]);
    // The July employee's next year has started; June would land in the one before it. The February employee's has not.
    const june = await preview(6);
    expect(june.accrual).toMatchObject({ heldBackNextYearStarted: 1, posted: 0, upToDate: 1 });
    await run(6);
    expect([await w.rows(july), await w.rows(february)]).toEqual([['3 on 2026-09-30 accrual'], ['8 on 2026-09-30 accrual']]);
  });
});

describe('a month nobody can choose is refused, and nothing is written', () => {
  it.each([
    ['December, which has not started', 12, 2026, 'December 2026 has not started, so leave cannot be generated until it. Choose a month that has started.'],
    ['any month of next year', 1, 2027, 'January 2027 has not started, so leave cannot be generated until it. Choose a month that has started.'],
    ['month 13', 13, 2026, 'Choose a month from January to December.'],
    ['month 0', 0, 2026, 'Choose a month from January to December.'],
    ['month 0 of a past year', 0, 2025, 'Choose a month from January to December.'],
    ['half a month', 1.5, 2026, 'Choose a month from January to December.'],
    ['not a number', Number.NaN, 2026, 'Choose a month from January to December.'],
  ])('%s', async (_what, untilMonth, year, message) => {
    await w.monthlyAnnual();
    await w.hire('Fictional Aina');
    const before = await w.stored();
    await expect(preview(untilMonth, { year })).rejects.toThrow(message);
    await expect(run(untilMonth, { year })).rejects.toThrow(message);
    expect(await w.stored()).toEqual(before);
  });
});

describe('one of two accruals fails', () => {
  it.each([
    ['the month’s own', '2026-09-30', ['Annual Leave'], 32, [[], ['32 on 2026-11-16 accrual']]],
    ['the other one', TODAY, ['Other Annual Leave'], 9, [['9 on 2026-09-30 accrual'], []]],
  ])('%s: the days of the other are kept, the failure is reported, and the same run again completes it', async (_which, fails, names, days, kept) => {
    await w.monthlyAnnual();
    const daily = await w.otherAnnual('earned_daily', 36.5);
    const sick = await w.upFront('FICT_SICK', 'Sick Leave', 14);
    const aina = await w.hire('Fictional Aina');
    accrualAt.fails = [fails];
    const rehearsed = await preview(9);
    const done = await run(9);
    expect(done.accrual).toMatchObject({ error: `Injected failure for ${fails}`, failedLeaveTypes: names, posted: 1, days });
    expect(agreed(done)).toEqual(agreed(rehearsed));
    expect([await w.rows(aina), await w.rows(aina, daily)]).toEqual(kept);
    expect(await w.rows(aina, sick)).toEqual(['14 on 2026-01-01 accrual']);
    accrualAt.fails = [];
    expect((await run(9)).accrual).toMatchObject({ error: null, posted: 1, upToDate: 1 });
    expect([await w.rows(aina), await w.rows(aina, daily)]).toEqual([['9 on 2026-09-30 accrual'], ['32 on 2026-11-16 accrual']]);
  });
});

describe('what is kept of a run', () => {
  it('the record, View Results and the log hold the month; a run from before shows none', async () => {
    await w.monthlyAnnual();
    const sick = await w.upFront('FICT_SICK', 'Sick Leave', 14);
    const aina = await w.hire('Fictional Aina'), late = await w.hire('Fictional Late', '2026-10-05');
    const { runId } = await run(9);
    const items = await owner.db.select().from(schema.leaveGenerationRunItem).where(eq(schema.leaveGenerationRunItem.runId, runId!));
    const item = (employmentId: string, leaveTypeId: string) => items.find((i) => i.employmentId === employmentId && i.leaveTypeId === leaveTypeId)!;
    expect(item(aina, w.annual)).toMatchObject({ days: '0.00', earningMethod: 'earned_monthly', earnedDays: '9.00' });
    expect(item(late, w.annual)).toMatchObject({ earningMethod: 'earned_monthly', earnedDays: null });
    expect(item(aina, sick)).toMatchObject({ days: '14.00', earningMethod: 'grant_on_hire_prorated', earnedDays: null });

    // A run as the version before this one stored it.
    const [old] = await owner.db.insert(schema.leaveGenerationRun).values({ tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: 2026, targetMode: 'criteria', employeesSelected: 1, createdAt: new Date('2026-01-02T01:00:00Z') }).returning({ id: schema.leaveGenerationRun.id });
    await owner.db.insert(schema.leaveGenerationRunItem).values({ tenantId: b.tenantId, runId: old.id, employmentId: aina, leaveTypeId: w.annual, outcome: 'earned_method' });

    const page = await listLeaveGenerationRunsPage(w.ctx, {});
    expect(page.rows.map((r) => [r.id, r.leaveYear, r.untilMonth])).toEqual([[runId, 2026, 9], [old.id, 2026, null]]);
    expect(await leaveGenerationRunResults(w.ctx, { runId: runId! })).toMatchObject({ leaveYear: 2026, untilMonth: 9 });
    expect(await leaveGenerationRunResults(w.ctx, { runId: old.id })).toMatchObject({ untilMonth: null });

    const log = async (id: string) => (await leaveGenerationRunCsv(w.ctx, { runId: id })).content.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.slice(1, -1).split('","'));
    const [head, ...lines] = await log(runId!);
    // a90db304 adds columns after these eleven, which stay as they were (test/9e2b2778-generate-results.test.ts holds them all).
    expect(head.slice(0, 11)).toEqual(['Employee', 'Employment ID', 'Leave Type', 'Outcome', 'Days Granted', 'Carried Forward', 'Forfeited', 'Below Statutory Floor', 'Earning Method', 'Generated Until', 'Earned Days Added']);
    expect(lines.map((l) => [l[0], l[2], ...l.slice(8, 11)])).toEqual([
      ['Fictional Aina', 'Annual Leave', 'Monthly Accrual', 'September 2026', '9.00'],
      ['Fictional Aina', 'Sick Leave', 'Yearly Accrual on the 1st day of the year', '', ''],
      ['Fictional Late', 'Annual Leave', 'Monthly Accrual', 'September 2026', ''],
      ['Fictional Late', 'Sick Leave', 'Yearly Accrual on the 1st day of the year', '', ''],
    ]);
    expect((await log(old.id))[1].slice(8, 11)).toEqual(['', '', '']);
    const [event] = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.eventType, 'leave-generation.run'), eq(schema.domainEvent.tenantId, b.tenantId)));
    expect(event.payload).toMatchObject({ year: 2026, untilMonth: 9 });
  });
});
