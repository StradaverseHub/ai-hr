/**
 * Board 80f9d462, revision 5: WHO GETS ONLY A PART OF THE YEAR'S LEAVE, the rule on its own (lib/leave-proration.ts). Every expected
 * figure is worked out by hand from the calculation HR reads: the days of a year, divided by 365, times the days employed in it.
 *
 *  1. The days: the approved examples, the edges of a year, a leap year.
 *  2. The part of the year: ticks × leave cycles, for a joiner, a leaver and somebody who is both.
 *  3. Which row counts: the one in force on the hire date, or when the last day was recorded. No row: today's calculation.
 *  4. Why a tick is grey, and that a grey tick decides nothing.
 *  5. When employees receive the leave (lib/leave-earning.ts), as the Earning Method card says it.
 * The engines are test/leave-proration-engines-80f9d462-db.test.ts. No database, and no figure depends on today.
 */
import { describe, expect, it } from 'vitest';
import {
  daysEmployedBetween, leaveYearShareRule, proratedDays, prorationBlocks, prorationMethodApplies, prorationRuleForJoiner, prorationRuleForLeaver, prorationRulesWithCycle,
  type LeaveProrationRule, type LeaveShareEmployee,
} from '../lib/leave-proration';
import { leaveReleaseOf } from '../lib/leave-earning';

const rule = (over: Partial<LeaveProrationRule> = {}): LeaveProrationRule =>
  ({ cycle: 'c2c', joiners: true, leavers: true, keepsFullDays: false, effectiveFrom: '2020-01-01', savedAt: '2020-01-01T00:00:00Z', ...over });
const person = (over: Partial<LeaveShareEmployee> = {}): LeaveShareEmployee =>
  ({ hiredOn: '2019-03-04', companyCycle: 'calendar', employmentEnd: null, endRecordedAt: null, ...over });
const joins = (hiredOn: string, over: Partial<LeaveShareEmployee> = {}) => person({ hiredOn, ...over });
const leaves = (employmentEnd: string, over: Partial<LeaveShareEmployee> = {}) => person({ employmentEnd, endRecordedAt: '2026-02-01T03:00:00Z', ...over });
const share = (employee: LeaveShareEmployee, rules: readonly LeaveProrationRule[] = [rule()], over: { year?: number; recalculatesOnA2c?: boolean; beforeRulesFrom?: 'hire' | 'year'; method?: string } = {}) =>
  leaveYearShareRule({ rules, employee, yearStart: `${over.year ?? 2026}-01-01`, recalculatesOnA2c: over.recalculatesOnA2c ?? false, beforeRulesFrom: over.beforeRulesFrom ?? 'year', method: over.method });
/** The days of the part, for a leave type that gives `days` a year; the whole year where no rule counts. */
const daysFor = (employee: LeaveShareEmployee, days = 12, rules?: readonly LeaveProrationRule[], year?: number) => {
  const part = share(employee, rules, { year });
  return part === null || !(part.joinerPart || part.leaverPart) ? days : proratedDays(days, daysEmployedBetween(part.from, part.to));
};

describe('§1 the days', () => {
  it('the examples of the approved plan', () => {
    expect(daysFor(joins('2026-10-01')), '92 days: 1 October to 31 December').toBe(3.02);
    expect(daysFor(leaves('2026-06-30')), '181 days: 1 January to 30 June').toBe(5.95);
    expect(daysFor(joins('2026-10-01'), 14)).toBe(3.53);
    expect(daysFor(joins('2026-10-01'), 3)).toBe(0.76);
  });

  it.each([
    ['2026-01-01', 12, 'the whole year'],
    ['2026-01-02', 11.97, '364 days'],
    ['2026-12-31', 0.03, 'one day'],
    ['2028-02-29', 10.09, '307 days of a leap year'],
    ['2028-01-02', 12, '365 days of a leap year'],
  ])('joins on %s: %d days (%s)', (hiredOn, days) => {
    expect(daysFor(joins(hiredOn), 12, undefined, Number(hiredOn.slice(0, 4)))).toBe(days);
  });

  it.each([
    ['2026-01-01', 0.03, 'one day'],
    ['2026-06-30', 5.95, '181 days'],
    ['2026-12-30', 11.97, '364 days'],
    ['2026-12-31', 12, 'the whole year'],
    ['2028-02-29', 1.97, '60 days'],
    ['2028-12-30', 12, '365 days of a leap year are never more than the year'],
  ])('the last day is %s: %d days (%s)', (end, days) => {
    expect(daysFor(leaves(end), 12, undefined, Number(end.slice(0, 4)))).toBe(days);
  });

  it('joins and leaves in the same year: only the days between', () => {
    expect(daysFor(leaves('2026-09-30', { hiredOn: '2026-04-01' })), '183 days').toBe(6.02);
    expect(daysFor(leaves('2026-04-01', { hiredOn: '2026-04-01' })), 'one day').toBe(0.03);
  });

  it('a year after the last day comes to nothing, and no figure is below zero', () => {
    const next = share(leaves('2026-06-30'), [rule()], { year: 2027 })!;
    expect(next).toMatchObject({ from: '2027-01-01', to: '2026-06-30', leaverPart: true });
    expect(daysEmployedBetween(next.from, next.to)).toBe(0);
    expect(proratedDays(12, 0)).toBe(0);
  });
});

describe('§2 the part of the year', () => {
  it('somebody employed all year, or who joined in an earlier one, has no part: the engine works as it did', () => {
    expect(share(person())).toBeNull();
    expect(share(joins('2025-10-01')), 'last year’s joiner gets the full year').toBeNull();
    expect(share(joins('2027-02-01')), 'not here yet').toBeNull();
    expect(share(leaves('2026-12-31')), 'employed to the end of the year').toBeNull();
    expect(share(leaves('2027-03-31')), 'leaves next year').toBeNull();
  });

  it.each([
    // cycle, the company's own, prorated
    ['a2c', 'calendar', true], ['c2c', 'calendar', true], [null, 'calendar', true], [null, null, true],
    ['a2c', 'anniversary', true], ['c2c', 'anniversary', true],
    ['a2a', 'calendar', false], ['event', 'calendar', false], [null, 'anniversary', false],
  ] as const)('leave cycle %s in a company with %s: prorated is %s, for joiners and leavers', (cycle, companyCycle, prorated) => {
    const rules = [rule({ cycle })];
    expect(share(joins('2026-10-01', { companyCycle }), rules)).toMatchObject({ joinerPart: prorated, leaverPart: false, from: prorated ? '2026-10-01' : '2026-01-01', to: '2026-12-31' });
    expect(share(leaves('2026-06-30', { companyCycle }), rules)).toMatchObject({ joinerPart: false, leaverPart: prorated, from: '2026-01-01', to: prorated ? '2026-06-30' : '2026-12-31' });
  });

  it.each([[true, true], [true, false], [false, true], [false, false]])('ticks New Joiners %s and Resignees %s: each decides its own side alone', (joiners, leavers) => {
    expect(share(leaves('2026-09-30', { hiredOn: '2026-04-01' }), [rule({ joiners, leavers })])).toMatchObject({
      joinerPart: joiners, leaverPart: leavers, from: joiners ? '2026-04-01' : '2026-01-01', to: leavers ? '2026-09-30' : '2026-12-31', joinedBeforeRules: false,
    });
  });

  it('days treated as a legal minimum are given in full, whatever the ticks say (D1)', () => {
    expect(share(leaves('2026-09-30', { hiredOn: '2026-04-01' }), [rule({ keepsFullDays: true })])).toMatchObject({ joinerPart: false, leaverPart: false });
    expect(daysFor(joins('2026-10-01'), 14, [rule({ keepsFullDays: true })])).toBe(14);
  });
});

describe('§3 which row counts', () => {
  const on = rule({ effectiveFrom: '2026-03-01', savedAt: '2026-02-28T16:00:00Z' });
  const off = rule({ joiners: false, leavers: false, effectiveFrom: '2026-07-01', savedAt: '2026-07-01T02:00:00Z' });

  it('a joiner: the row in force on the hire date; a later change of a tick moves nobody’s days', () => {
    expect(prorationRuleForJoiner([on, off], '2026-02-28'), 'joined before the first row').toBeNull();
    expect(prorationRuleForJoiner([off, on], '2026-06-30')).toBe(on);
    expect(prorationRuleForJoiner([on, off], '2026-07-01')).toBe(off);
    expect(share(joins('2026-06-30'), [on, off])!.joinerPart).toBe(true);
    expect(share(joins('2026-07-01'), [on, off])!.joinerPart).toBe(false);
  });

  it('two changes on one day: the later save counts', () => {
    const again = { ...off, joiners: true, savedAt: '2026-07-01T02:00:01Z' };
    expect(prorationRuleForJoiner([again, off, on], '2026-08-01')).toBe(again);
  });

  it('a leaver: the row in force when the last day was recorded, whatever that day is', () => {
    expect(prorationRuleForLeaver([on, off], '2026-02-28T15:59:59Z')).toBeNull();
    expect(prorationRuleForLeaver([on, off], '2026-06-01T00:00:00Z')).toBe(on);
    expect(prorationRuleForLeaver([on, off], new Date('2026-07-01T02:00:00Z'))).toBe(off);
    expect(share(leaves('2026-08-31', { endRecordedAt: '2026-06-01T00:00:00Z' }), [on, off])!.leaverPart, 'resigned before the change').toBe(true);
    expect(share(leaves('2026-08-31', { endRecordedAt: '2026-07-02T00:00:00Z' }), [on, off])!.leaverPart, 'resigned after it').toBe(false);
  });

  it('a last day recorded before the release, or before the first row, cuts nothing', () => {
    expect(share(leaves('2026-06-30', { endRecordedAt: null }))).toBeNull();
    expect(share(leaves('2026-06-30', { endRecordedAt: '2019-12-31T00:00:00Z' }))).toBeNull();
  });

  it('joined this year before the first row and leaves after it: the first year as it was given, up to the last day', () => {
    const early = leaves('2026-09-30', { hiredOn: '2026-02-02', endRecordedAt: '2026-06-01T00:00:00Z' });
    expect(share(early, [on])).toEqual({ from: '2026-01-01', to: '2026-09-30', yearStart: '2026-01-01', yearEnd: '2026-12-31', joinerPart: false, leaverPart: true, joinedBeforeRules: true });
    expect(share(early, [on], { beforeRulesFrom: 'hire' })).toMatchObject({ from: '2026-02-02', to: '2026-09-30', joinerPart: true, joinedBeforeRules: true });
  });

  it('Annual Leave that becomes Anniversary to Calendar works this year’s joiners out again, under the rule of that change (D6)', () => {
    const before = rule({ joiners: false, cycle: 'c2c' });
    const a2c = rule({ joiners: true, cycle: 'a2c', effectiveFrom: '2026-08-01', savedAt: '2026-08-01T02:00:00Z' });
    expect(share(joins('2026-04-01'), [before, a2c], { recalculatesOnA2c: true })).toMatchObject({ joinerPart: true, from: '2026-04-01' });
    expect(share(joins('2026-04-01'), [before, a2c]), 'every other leave type keeps what it gave').toMatchObject({ joinerPart: false });
    // Left again later: the rule of the hire date holds.
    const back = rule({ joiners: true, cycle: 'c2c', effectiveFrom: '2026-09-01', savedAt: '2026-09-01T02:00:00Z' });
    expect(share(joins('2026-04-01'), [before, a2c, back], { recalculatesOnA2c: true })).toMatchObject({ joinerPart: false });
  });

  it('the rules as they will be after a change of the Leave Cycle keep the ticks', () => {
    const next = prorationRulesWithCycle([rule({ leavers: false })], 'a2c', '2026-08-01');
    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ cycle: 'a2c', joiners: true, leavers: false, effectiveFrom: '2026-08-01' });
    expect(Date.parse(next[1]!.savedAt)).toBeGreaterThan(Date.parse(next[0]!.savedAt));
    const same = [rule()];
    expect(prorationRulesWithCycle(same, 'c2c', '2026-08-01'), 'the same cycle is no change').toBe(same);
    expect(prorationRulesWithCycle([], 'a2c', '2026-08-01')).toEqual([]);
    expect(prorationRulesWithCycle([rule({ effectiveFrom: '2026-09-01' })], 'a2c', '2026-08-01')[1]!.effectiveFrom, 'never before the last row').toBe('2026-09-01');
  });
});

describe('§4 why a tick is grey', () => {
  const blocks = (over: Partial<Parameters<typeof prorationBlocks>[0]> = {}) => {
    const { joiners, leavers } = prorationBlocks({ cycle: 'c2c', companyCycle: 'calendar', method: 'grant_on_hire_prorated', keepsFullDays: false, ...over });
    return [joiners, leavers];
  };
  it('neither, where a calendar leave year is given up front', () => {
    for (const cycle of ['c2c', 'a2c', null]) for (const method of ['grant_on_hire_prorated', 'none', null]) expect(blocks({ cycle, method }), `${cycle} ${method}`).toEqual([null, null]);
  });
  it('one reason at a time: an event type, the legal minimum, Anniversary Year, then the Earning Method', () => {
    expect(blocks({ cycle: 'a2a' })).toEqual(['anniversary', 'anniversary']);
    expect(blocks({ cycle: null, companyCycle: 'anniversary' })).toEqual(['anniversary', 'anniversary']);
    expect(blocks({ cycle: 'event', keepsFullDays: true, method: 'earned_daily' })).toEqual(['event', 'event']);
    expect(blocks({ cycle: 'a2a', keepsFullDays: true })).toEqual(['keeps_full_days', 'keeps_full_days']);
    for (const method of ['earned_monthly', 'earned_daily', 'earned_quarterly', 'earned_yearly']) expect(blocks({ method }), method).toEqual(['earned', 'earned']);
    expect(blocks({ method: 'earned_yearly_end' }), 'on the last day of the year only a joiner’s part is left to decide').toEqual([null, 'earned']);
  });
  it('a grey New Joiners tick decides nothing: the engines ask the same questions', () => {
    for (const cycle of ['a2a', 'a2c', 'c2c', 'event', null]) for (const companyCycle of ['calendar', 'anniversary']) for (const keepsFullDays of [true, false])
      for (const method of ['grant_on_hire_prorated', 'earned_monthly', 'earned_yearly_end']) {
        const grey = prorationBlocks({ cycle, companyCycle, method, keepsFullDays }).joiners !== null;
        const cuts = prorationMethodApplies(method) && share(joins('2026-10-01', { companyCycle }), [rule({ cycle, keepsFullDays })])!.joinerPart;
        expect(cuts, `${cycle} ${companyCycle} ${keepsFullDays} ${method}`).toBe(!grey);
      }
  });
  it('a grey Resignees tick decides nothing either, and leaves New Joiners as it is', () => {
    for (const cycle of ['a2a', 'a2c', 'c2c', 'event', null]) for (const companyCycle of ['calendar', 'anniversary']) for (const keepsFullDays of [true, false])
      for (const method of ['grant_on_hire_prorated', 'earned_monthly', 'earned_yearly_end']) {
        const grey = prorationBlocks({ cycle, companyCycle, method, keepsFullDays }).leavers !== null;
        const cuts = prorationMethodApplies(method) && (share(leaves('2026-06-30', { companyCycle }), [rule({ cycle, keepsFullDays })], { method })?.leaverPart ?? false);
        expect(cuts, `${cycle} ${companyCycle} ${keepsFullDays} ${method}`).toBe(!grey);
      }
    const both = person({ hiredOn: '2026-04-01', employmentEnd: '2026-09-30', endRecordedAt: '2026-05-10T03:00:00Z' });
    expect(share(both, [rule()], { method: 'earned_yearly_end' }), 'joined and leaves: the part from the joining date').toMatchObject({ from: '2026-04-01', to: '2026-12-31', joinerPart: true, leaverPart: false });
    expect(share(both, [rule()], { method: 'grant_on_hire_prorated' })).toMatchObject({ from: '2026-04-01', to: '2026-09-30', joinerPart: true, leaverPart: true });
  });
});

describe('§5 when employees receive the leave', () => {
  const release = (method: string | null, accrualDay: number | null = null, joinersPart = false, gives = true) => leaveReleaseOf({ method, accrualDay, gives, joinersPart });
  it('each method, with its day and what a new joiner receives', () => {
    expect(release('grant_on_hire_prorated')).toEqual({ on: 'year_start', joiners: 'full' });
    expect(release(null, null, true), 'a leave type that never named a method gives its days up front').toEqual({ on: 'year_start', joiners: 'part' });
    expect(release('earned_yearly_end', null, true)).toEqual({ on: 'year_end', joiners: 'part' });
    expect(release('earned_daily', null, true), 'a tick decides nothing where joiners earn').toEqual({ on: 'day', joiners: 'earns' });
    expect([release('earned_monthly'), release('earned_monthly', 1), release('earned_monthly', 31), release('earned_monthly', 15)]).toEqual([
      { on: 'month_start', joiners: 'earns' }, { on: 'month_start', joiners: 'earns' }, { on: 'month_end', joiners: 'earns' }, { on: 'month_day', day: 15, joiners: 'earns' },
    ]);
  });
  it('nothing is said where no days are given, or by a method this screen has no words for', () => {
    expect(release('earned_daily', null, true, false)).toBeNull();
    expect([release('earned_quarterly'), release('earned_yearly')]).toEqual([null, null]);
  });
});
