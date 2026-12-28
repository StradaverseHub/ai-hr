/**
 * 7ee0135e revision 3, stage 1 — EVERY WORKED FIGURE OF THE APPROVED PLAN, WRITTEN OUT.
 *
 * The employee of the plan: Job Grade JG1 gave 14 days a year, JG2 gives 18, and the move was on 01-Jul-2026. Every number
 * below was worked out by hand from the plan's text and is typed in; none is asked of the code under test. The figures come
 * from `projectExpectedEntitlement`, the kernel every correction uses, so the leave year, the length of service, the rounding
 * and the maximum balance are the real ones.
 *
 * Pure: no database, no clock. The same figures through the ledger are in test/leave-benefit-date-service-7ee0135e.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  A2C_OVERRIDE,
  YEARLY_ACCRUAL_METHOD,
  YEARLY_END_ACCRUAL_METHOD,
  displayEntitlementFor,
  displayEntitlementSplit,
  earnedByRuleAt,
  benefitDateSplit,
  legalMinimumFor,
  legalMinimumLeaveCode,
  projectExpectedEntitlement,
} from '../core/leave';
import { applyLeaveTypeRules, policyFromTemplateBand, type ServiceBand } from '../core/leave-compute';

type Method = string | null;
type Ask = {
  method?: Method;
  /** The current grade's table and the one the employee came from; `null` = that grade has no table for the type. */
  now?: number;
  kept?: number | null;
  benefitOn?: string;
  asOf?: string;
  hiredOn?: string;
  cycle?: 'calendar' | 'anniversary';
  override?: string | null;
  role?: string | null;
  code?: string;
  floor?: (code: string, years: number) => number;
  terminatedOn?: string | null;
  rules?: Record<string, unknown>;
  /** false = not ticked. */
  ticked?: boolean;
};
const band = (days: number): ServiceBand => ({ fromYears: 0, toYears: null, days });
const NO_FLOOR = () => 0;

function project(ask: Ask) {
  const {
    method = 'grant_on_hire_prorated', now = 18, kept = 14, benefitOn = '2026-10-01', asOf = '2026-12-31', hiredOn = '2025-01-01',
    cycle = 'calendar', override = null, role = 'annual', code = 'ANNUAL', floor = NO_FLOOR, terminatedOn = null, rules = {}, ticked = true,
  } = ask;
  const answer = projectExpectedEntitlement(
    { hiredOn, leaveCycle: cycle, gradeId: null, companyId: 'company', terminatedOn },
    code, floor, asOf, override,
    { accrualMethod: method, ...rules } as never,
    () => band(now),
    ticked ? { keptBandForYears: () => ({ benefitOn, band: kept === null ? null : band(kept) }), role } : undefined,
  );
  if (!answer) throw new Error('No figure resolved');
  return answer;
}
const days = (ask: Ask) => project(ask).expected;
/** The plan's "both ways": not ticked, then ticked. */
const both = (ask: Ask) => [days({ ...ask, ticked: false }), days(ask)];

describe('Annual Leave given at the start of the year', () => {
  it('ticked from 01-Oct-2026 gives 15.00 instead of 18.00: 10.50 for nine months and 4.50 for three', () => {
    expect(both({})).toEqual([18, 15]);
    expect(project({}).split?.parts).toEqual([
      { table: 'kept', from: '2026-01-01', to: '2026-09-30', annualDays: 14, days: 10.5 },
      { table: 'current', from: '2026-10-01', to: '2026-12-31', annualDays: 18, days: 4.5 },
    ]);
  });

  it('the whole year is known from its first day, before and after the date', () => {
    for (const asOf of ['2026-01-01', '2026-09-30', '2026-10-01', '2026-12-31']) expect(both({ asOf })).toEqual([18, 15]);
  });

  it('ticked from the grade\'s own start date, 01-Jul-2026, gives 16.00', () => {
    expect(days({ benefitOn: '2026-07-01' })).toBe(16);
  });

  it('ticked from 01-Jan-2027 gives 14.00 for 2026 and 18.00 for 2027', () => {
    expect(days({ benefitOn: '2027-01-01', asOf: '2026-12-31' })).toBe(14);
    expect(days({ benefitOn: '2027-01-01', asOf: '2027-01-01' })).toBe(18);
  });

  it('ticked from 01-Apr-2027 gives 14.00 for 2026 and 17.00 for 2027', () => {
    expect(days({ benefitOn: '2027-04-01', asOf: '2026-12-31' })).toBe(14);
    expect(days({ benefitOn: '2027-04-01', asOf: '2027-01-01' })).toBe(17);
  });

  it('a date in the middle of a month: the month of the date is on the new table', () => {
    expect(days({ benefitOn: '2026-10-15' })).toBe(15);
    expect(days({ benefitOn: '2026-10-31' })).toBe(15);
    expect(days({ benefitOn: '2026-11-01' })).toBe(14.67);
  });

  it('a move to a lower table gives more, not less: 18 to 14 from 01-Oct-2026 is 17.00 ticked, 14.00 not ticked', () => {
    expect(both({ now: 14, kept: 18 })).toEqual([14, 17]);
  });

  it('a joiner in the same year: months are counted from the joining month', () => {
    // Joined 10-Mar-2026: 18 / 12 x 10 = 15.00 not ticked. Seven kept months (March to September) at 14, three at 18.
    expect(both({ hiredOn: '2026-03-10' })).toEqual([15, 12.67]);
    expect(project({ hiredOn: '2026-03-10' }).split?.parts).toEqual([
      { table: 'kept', from: '2026-03-01', to: '2026-09-30', annualDays: 14, days: 8.17 },
      { table: 'current', from: '2026-10-01', to: '2026-12-31', annualDays: 18, days: 4.5 },
    ]);
  });

  it('a leave type coded AL is Annual Leave by its role, and splits by the month', () => {
    expect(both({ code: 'AL' })).toEqual([18, 15]);
    // A type coded AL gives a joiner the full year today, ticked or not; the split takes the same seven months off it.
    expect(both({ code: 'AL', hiredOn: '2026-03-10' })).toEqual([18, 15.67]);
  });

  it('the rounding rule of the leave type is applied once, on the sum', () => {
    const up = { entitlementRoundingMethod: 'up' };
    const down = { entitlementRoundingMethod: 'down' };
    // 14.6667: two parts rounded one by one would give 12 + 3 = 15 up and 11 + 3 = 14 down.
    expect(days({ benefitOn: '2026-11-01', rules: up })).toBe(15);
    expect(days({ benefitOn: '2026-11-01', rules: down })).toBe(14);
    expect(days({ hiredOn: '2026-03-10', rules: down })).toBe(12);
  });

  it('the maximum balance of the current table still holds', () => {
    expect(days({ rules: { maxBalanceDays: '14.50' } })).toBe(14.5);
  });
});

describe('Annual Leave earned through the year: the same split, as the year goes on', () => {
  const on = (method: string, extra: Ask = {}) => (['2026-09-30', '2026-10-01', '2026-12-31'] as const).map((asOf) => both({ method, asOf, ...extra }));

  it('monthly: 13.50, 15.00, 18.00 not ticked and 10.50, 12.00, 15.00 ticked', () => {
    expect(on('earned_monthly')).toEqual([[13.5, 10.5], [15, 12], [18, 15]]);
  });

  it('daily: 13.46, 13.51, 18.00 not ticked and 10.47, 10.52, 15.01 ticked', () => {
    expect(on('earned_daily')).toEqual([[13.46, 10.47], [13.51, 10.52], [18, 15.01]]);
  });

  it('quarterly counts the quarter of the date on the new table', () => {
    expect(on('earned_quarterly')).toEqual([[13.5, 10.5], [18, 15], [18, 15]]);
    expect(on('earned_quarterly', { benefitOn: '2026-11-15' })).toEqual([[13.5, 10.5], [18, 15], [18, 15]]);
  });

  it('yearly on the last day of the year: nothing before it, then the split of the year', () => {
    expect(on(YEARLY_END_ACCRUAL_METHOD)).toEqual([[0, 0], [0, 0], [18, 15]]);
  });

  it('yearly on the joining anniversary: the table in force on the anniversary', () => {
    // Joined 01-Aug-2024: the 2026 anniversary is before 01-Oct-2026, so the kept table gives that year.
    const joined = { method: YEARLY_ACCRUAL_METHOD, hiredOn: '2024-08-01' };
    expect(both({ ...joined, asOf: '2026-07-31' })).toEqual([0, 0]);
    expect(both({ ...joined, asOf: '2026-08-01' })).toEqual([18, 14]);
    expect(both({ ...joined, asOf: '2026-12-31' })).toEqual([18, 14]);
    // Joined 01-Nov-2024: the anniversary comes after the date, so today's table gives it.
    expect(both({ method: YEARLY_ACCRUAL_METHOD, hiredOn: '2024-11-01', asOf: '2026-12-31' })).toEqual([18, 18]);
    expect(both({ ...joined, benefitOn: '2026-08-01', asOf: '2026-12-31' })).toEqual([18, 18]);
  });

  it('a date in the middle of a month: monthly counts the whole month on the new table, daily the exact day', () => {
    const mid = { benefitOn: '2026-10-15' };
    expect(days({ method: 'earned_monthly', asOf: '2026-10-01', ...mid })).toBe(12);
    expect(days({ method: 'earned_monthly', asOf: '2026-12-31', ...mid })).toBe(15);
    // 287 days to 14-Oct: 14 / 365 x 287 = 11.01 on the kept table and 14.15 on today's.
    expect(days({ method: 'earned_daily', asOf: '2026-10-14', ...mid })).toBe(11.01);
    expect(days({ method: 'earned_daily', asOf: '2026-12-31', ...mid })).toBe(14.86);
  });

  it('a joiner in the same year', () => {
    const joined = { hiredOn: '2026-03-10', asOf: '2026-12-31' };
    expect(both({ method: 'earned_monthly', ...joined })).toEqual([15, 12.67]);
    // 297 days from 10-Mar to 31-Dec at 18 is 14.65; the 205 days to 30-Sep are 10.11 at 18 and 7.86 at 14.
    expect(both({ method: 'earned_daily', ...joined })).toEqual([14.65, 12.4]);
  });

  it('a move to a lower table gives more', () => {
    expect(on('earned_monthly', { now: 14, kept: 18 })).toEqual([[10.5, 13.5], [11.67, 14.67], [14, 17]]);
  });

  it('an anniversary leave year is split in its own months', () => {
    // Joined 15-May-2024: the leave year runs 01-May-2026 to 30-Apr-2027, five of its months before 01-Oct-2026.
    const year = { method: 'earned_monthly', cycle: 'anniversary' as const, hiredOn: '2024-05-15' };
    expect(both({ ...year, asOf: '2026-09-30' })).toEqual([7.5, 5.83]);
    expect(both({ ...year, asOf: '2027-04-30' })).toEqual([18, 16.33]);
    expect(project({ ...year, asOf: '2027-04-30' }).split?.parts.map((part) => [part.table, part.from, part.to, part.days])).toEqual([
      ['kept', '2026-05-01', '2026-09-30', 5.83],
      ['current', '2026-10-01', '2027-04-30', 10.5],
    ]);
  });

  it('a leap year has 366 days, and 29 February is a day like any other', () => {
    const leap = { method: 'earned_daily', asOf: '2028-12-31' };
    // To 30-Sep-2028 there are 274 days: 13.48 at 18 and 10.48 at 14.
    expect(both({ ...leap, benefitOn: '2028-10-01' })).toEqual([18, 15]);
    // To 28-Feb-2028 there are 59 days: 2.90 at 18 and 2.26 at 14.
    expect(both({ ...leap, benefitOn: '2028-02-29' })).toEqual([18, 17.36]);
    expect(days({ method: 'grant_on_hire_prorated', asOf: '2028-12-31', benefitOn: '2028-02-29' })).toBe(17.67);
  });
});

describe('Anniversary to Calendar, the first year: counted in days', () => {
  it('up to the day before the date on the kept table, the rest on today\'s', () => {
    const first = { override: A2C_OVERRIDE, hiredOn: '2026-03-10' };
    // 297 days at 18 = 14.65; the 205 days to 30-Sep are 10.11 at 18 and 7.86 at 14.
    for (const method of ['grant_on_hire_prorated', 'earned_monthly', 'earned_daily']) {
      expect(both({ ...first, method, asOf: '2026-12-31' }), method).toEqual([14.65, 12.4]);
      expect(both({ ...first, method, asOf: '2026-09-30' }), method).toEqual([14.65, 12.4]);
    }
    expect(both({ ...first, method: YEARLY_END_ACCRUAL_METHOD, asOf: '2026-12-31' })).toEqual([14.65, 12.4]);
  });

  it('someone who left before the date has no day on today\'s table', () => {
    // 10-Mar to 31-Aug is 175 days: 8.63 at 18 and 6.71 at 14.
    expect(both({ override: A2C_OVERRIDE, hiredOn: '2026-03-10', terminatedOn: '2026-08-31', asOf: '2026-08-31' })).toEqual([8.63, 6.71]);
  });

  it('from the second year on it is an ordinary calendar year', () => {
    expect(both({ override: A2C_OVERRIDE, hiredOn: '2025-03-10' })).toEqual([18, 15]);
  });
});

describe('Leave given in full, such as Medical Leave', () => {
  const medical = { code: 'SICK', role: 'sick' };
  it('14 days until 30-Sep-2026, then the full 18 from 01-Oct-2026', () => {
    expect(both({ ...medical, asOf: '2026-09-30' })).toEqual([18, 14]);
    expect(both({ ...medical, asOf: '2026-10-01' })).toEqual([18, 18]);
    expect(project({ ...medical, asOf: '2026-10-01' }).split?.parts).toEqual([
      { table: 'current', from: '2026-10-01', to: '2026-12-31', annualDays: 18, days: 18 },
    ]);
  });

  it('a joiner in the same year is given the same full figure', () => {
    expect(both({ ...medical, hiredOn: '2026-03-10', asOf: '2026-09-30' })).toEqual([18, 14]);
  });

  it('a leave type of the company\'s own is treated the same way', () => {
    expect(both({ code: 'BDAY', role: null, now: 2, kept: 1, asOf: '2026-09-30' })).toEqual([2, 1]);
  });
});

describe('the legal minimum: Annual, Medical and Hospitalisation Leave, by role and by code', () => {
  const law = legalMinimumFor('MY');

  it('the country pack\'s own figures for a new employee', () => {
    expect([law('ANNUAL', 0), law('SICK', 0), law('HOSPITALIZATION', 0)]).toEqual([8, 14, 60]);
  });

  it('the role decides whatever the code, and the seeded code where there is no role', () => {
    expect(legalMinimumLeaveCode({ role: 'annual', code: 'AL' })).toBe('ANNUAL');
    expect(legalMinimumLeaveCode({ role: 'sick', code: 'ML' })).toBe('SICK');
    expect(legalMinimumLeaveCode({ role: 'hospitalization', code: 'HL' })).toBe('HOSPITALIZATION');
    expect(['ANNUAL', 'SICK', 'HOSPITALIZATION'].map((code) => legalMinimumLeaveCode({ role: null, code }))).toEqual(['ANNUAL', 'SICK', 'HOSPITALIZATION']);
    expect(legalMinimumLeaveCode({ role: null, code: 'BDAY' })).toBeNull();
    expect(legalMinimumLeaveCode({ role: 'marriage', code: 'ANNUAL_TRIP' })).toBeNull();
  });

  const cases = [
    ['Annual Leave', { role: 'annual', code: 'AL' }, { role: null, code: 'ANNUAL' }, 6, 18, 8],
    ['Medical Leave', { role: 'sick', code: 'ML' }, { role: null, code: 'SICK' }, 10, 18, 14],
    ['Hospitalisation Leave', { role: 'hospitalization', code: 'HL' }, { role: null, code: 'HOSPITALIZATION' }, 40, 65, 60],
  ] as const;
  it.each(cases)('%s: the kept table says less than the law, so the ticked figure stops at the minimum', (_name, byRole, byCode, kept, now, minimum) => {
    // The whole of 2026 comes before the date, so without the law the figure would be the kept table's own.
    for (const type of [byRole, byCode]) {
      const ask = { ...type, kept, now, benefitOn: '2027-01-01', hiredOn: '2025-06-01', asOf: '2026-06-30' };
      expect(both({ ...ask, floor: NO_FLOOR })).toEqual([now, kept]);
      const answer = project({ ...ask, floor: law });
      expect(answer.expected).toBe(minimum);
      expect(answer.split?.legalMinimumUsed).toBe(true);
    }
  });

  it('an unticked figure already below the law is not lifted: ticking never adds days', () => {
    const below = { kept: 5, now: 7, benefitOn: '2027-01-01', floor: law };
    expect(both(below)).toEqual([7, 7]);
    expect(both({ ...below, code: 'SICK', role: 'sick', kept: 10, now: 12, asOf: '2026-06-30' })).toEqual([12, 12]);
  });

  it('Annual Leave earned through the year is held at the minimum earned so far', () => {
    // Six months of 18, of 6 and of the legal 8: 9.00, 3.00 and 4.00.
    const ask = { method: 'earned_monthly', kept: 6, benefitOn: '2026-10-01', asOf: '2026-06-30' };
    expect(both({ ...ask, floor: NO_FLOOR })).toEqual([9, 3]);
    expect(both({ ...ask, floor: law })).toEqual([9, 4]);
    // By the year end the split itself is above the minimum: 9 months at 6 and 3 at 18 is 9.00.
    expect(both({ ...ask, asOf: '2026-12-31', floor: law })).toEqual([18, 9]);
  });

  it('longer service raises the minimum: 16 days of Annual Leave after five years', () => {
    expect(both({ role: 'annual', code: 'AL', hiredOn: '2018-01-01', floor: law })).toEqual([18, 16]);
  });
});

describe('what is not split', () => {
  it('the grade the employee came from has no table for the type: today\'s figure, and no split is reported', () => {
    const answer = project({ kept: null });
    expect(answer.expected).toBe(18);
    expect(answer.split).toBeUndefined();
  });

  it('a leave year that starts on or after the date is wholly on today\'s table', () => {
    expect(days({ benefitOn: '2026-01-01' })).toBe(18);
    expect(days({ benefitOn: '2025-08-01' })).toBe(18);
    // Within the first month of the year too: the month of the date is on the new table.
    expect(days({ benefitOn: '2026-01-20' })).toBe(18);
  });
});

const METHODS: Method[] = [null, 'none', 'grant_on_hire_prorated', 'earned_monthly', 'earned_quarterly', 'earned_daily', YEARLY_ACCRUAL_METHOD, YEARLY_END_ACCRUAL_METHOD];
const TYPES = [{ role: 'annual', code: 'ANNUAL' }, { role: 'annual', code: 'AL' }, { role: 'sick', code: 'SICK' }, { role: null, code: 'BDAY' }];
const PEOPLE: Pick<Ask, 'hiredOn' | 'cycle' | 'override'>[] = [
  { hiredOn: '2019-04-17' }, { hiredOn: '2026-03-10' }, { hiredOn: '2026-03-10', override: A2C_OVERRIDE },
  { hiredOn: '2024-05-15', cycle: 'anniversary' }, { hiredOn: '2024-05-15', cycle: 'anniversary', override: 'a2a' },
];
const ROUNDING: Record<string, unknown>[] = [{}, { roundingMethod: 'up', entitlementRoundingMethod: 'up' }, { roundingMethod: 'nearest_half', roundingThreshold: '0.250', entitlementRoundingMethod: 'down' }];
const DAYS = ['2026-03-31', '2026-07-01', '2026-10-14', '2026-10-15', '2026-12-31'];
const DATES = ['2026-03-10', '2026-07-01', '2026-10-15', '2026-12-31', '2027-02-01'];
/** Every method (8), type (4), employee (5), rounding rule (3), day (5) and date (5), once each: 12,000 figures. */
function everyCase(kept: number, now: number, check: (unticked: number, ticked: number, ask: Ask) => void): number {
  let compared = 0;
  for (const method of METHODS) for (const type of TYPES) for (const person of PEOPLE) for (const rules of ROUNDING) for (const asOf of DAYS) for (const benefitOn of DATES) {
    const ask: Ask = { method, ...type, ...person, rules, asOf, benefitOn, kept, now, floor: legalMinimumFor('MY') };
    check(days({ ...ask, ticked: false }), days(ask), ask);
    compared += 1;
  }
  return compared;
}

describe('for every earning method', () => {
  it('two tables with the same days: ticked equals unticked', () => {
    const compared = everyCase(18, 18, (unticked, ticked, ask) => expect(ticked, JSON.stringify(ask)).toBe(unticked));
    expect(compared).toBe(12_000);
  });

  it('after a promotion ticking never gives more, and after a move down it never gives less', () => {
    expect(everyCase(14, 18, (unticked, ticked, ask) => expect(ticked, JSON.stringify(ask)).toBeLessThanOrEqual(unticked))).toBe(12_000);
    expect(everyCase(18, 14, (unticked, ticked, ask) => expect(ticked, JSON.stringify(ask)).toBeGreaterThanOrEqual(unticked))).toBe(12_000);
  });
});

describe('the entitlement a screen shows for the year, and its working', () => {
  const show = (ask: { method?: Method; hiredOn?: string; asOf?: string; role?: string | null; code?: string; benefitOn?: string }) => {
    const { method = 'earned_monthly', hiredOn = '2025-01-01', asOf = '2026-06-30', role = 'annual', code = 'AL', benefitOn = '2026-10-01' } = ask;
    // Annual Leave, or a type given up front: no other column of the row is asked.
    const type = {
      role, code, accrualMethod: method, yearCycleOverride: null, entitlementType: 'balance', followReplacementCredit: false, balanceSourceTypeId: null, earningChangedAt: null,
    } as never;
    const policy = applyLeaveTypeRules(policyFromTemplateBand(band(18)), type)!;
    const view = displayEntitlementFor({ type: { role, code }, annualEntitlementDays: 18, hiredOn, cycleStart: '2026-01-01', asOf, method });
    const split = displayEntitlementSplit(view, {
      kept: { benefitOn, band: band(14) }, type, policy, floor: NO_FLOOR, years: 1, hiredOn,
      cycleStart: '2026-01-01', leaveCycle: 'calendar', asOf, yearCycleOverride: null, serviceEnd: null,
    });
    return split?.view.displayEntitlementDays ?? view.displayEntitlementDays;
  };

  it('Annual Leave: the whole year, on any day of it', () => {
    expect(['grant_on_hire_prorated', 'earned_monthly', 'earned_daily'].map((method) => show({ method }))).toEqual([15, 15, 15.01]);
  });

  it('a joiner sees the share of the year counted in days, as the column always counts it', () => {
    expect(show({ hiredOn: '2026-03-10' })).toBe(12.4);
  });

  it('Medical Leave steps on the date', () => {
    expect(show({ role: 'sick', code: 'SICK', method: 'grant_on_hire_prorated', asOf: '2026-09-30' })).toBe(14);
    expect(show({ role: 'sick', code: 'SICK', method: 'grant_on_hire_prorated', asOf: '2026-10-01' })).toBe(18);
  });

  it('earned by the rule so far, and the next day it grows, follow the split', () => {
    const input = { method: 'earned_monthly', annualDays: 18, cycleStart: '2026-01-01', hiredOn: '2025-01-01', leaveCycle: 'calendar', asOf: '2026-09-30' };
    const policy = applyLeaveTypeRules(policyFromTemplateBand(band(18)), { accrualMethod: 'earned_monthly' } as never)!;
    const answer = earnedByRuleAt(input, { method: null }, (untickedRaw, asOf) => benefitDateSplit({
      kept: { benefitOn: '2026-10-01', band: band(14) }, type: { role: 'annual', code: 'AL' }, overYear: true, rules: null, policy, floor: NO_FLOOR, years: 1,
      cycleStart: '2026-01-01', hiredOn: '2025-01-01', leaveCycle: 'calendar', asOf, untickedRaw, currentDays: 18,
    }));
    expect([answer.raw, answer.figure, answer.nextChangeOn]).toEqual([10.5, 10.5, '2026-10-01']);
    expect(earnedByRuleAt(input, { method: null })).toEqual({ raw: 13.5, figure: 13.5, nextChangeOn: '2026-10-01' });
  });
});
