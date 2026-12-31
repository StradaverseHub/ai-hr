/**
 * 54667f1a (owner-approved plan, D1 and D2) — MAY A LEAVE TYPE EARN ITS DAYS OVER THE YEAR, AND DOES IT?
 *
 * Until this item one question answered two things: "is this the Annual Leave" (`isEarnedAccrualType`, core/leave.ts) also
 * decided which leave types Monthly, Daily and year-end Accrual apply to (r299, 3de1453a). They are two questions now. Whether
 * a type IS the Annual Leave is still asked there, and still decides the one Annual Leave, the statutory minimum, carry
 * forward and leaver figures. Everything about earning over the year is asked here: the options on the screen, the save,
 * activation, the credit run, Generate Entitlement and its preview, the recalculation, the balances, the leave benefit date,
 * the explanations and the health checks. A caller that asked the old question would show one figure and grant another.
 *
 *  · `earningRefusedFor` — D1: the leave types whose days are not earned over a year.
 *  · `earnsOverYear`     — the type stores an earned method AND it is in use: days arrive through the credit run.
 *  · `earningNotInUse`   — it stores one that no run uses (below).
 *  · `creditRunCovers`   — the types Run Earned Accrual visits: Annual Leave, whatever its method, and every type that earns.
 *  · `earningNeedsConfirming` — D2: HR confirms a warning before these four kinds of leave earn over the year.
 *  · `leaveReleaseOf`      — when employees receive the days (80f9d462): one answer for the sentence HR reads on Leave Policy and
 *    the one an employee reads in Leave Details.
 *
 * A METHOD STORED BEFORE IT COULD BE USED. A type that is not the Annual Leave could keep Monthly Accrual from before r299:
 * reported, never credited. Nobody chose that it starts now, so it stays exactly so until HR chooses a method on the Earning
 * Method card. `leave_type.earning_changed_at` (migration 10940) is when HR last moved a type between days given up front
 * and days earned over the year; without it, an earned method on such a type is not in use. Annual Leave never needs it.
 *
 * Dependency-free, like lib/leave-type-role.ts. `LeaveEarningFacts` has no optional field on purpose: a row read without one
 * of the columns does not compile, instead of quietly answering "yes".
 */
import { leaveTypeHasNoBalance } from './leave-entitlement-type';
import { leaveTypeIs, type LeaveTypeRole } from './leave-type-role';

/** Lump-sum policies (the default) grant at hire + year-open; these earn through the year instead. core/leave.ts re-exports both
 *  names; 'earned_quarterly' and 'earned_yearly' are no longer offered and keep computing what they always computed. */
export const EARNED_METHODS = ['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly', 'earned_yearly_end'] as const;
/** An earning method in the words of the Earning Method step, as an `admin.leave` key. Any other method gives its leave up front,
 *  which HR knows as Yearly Accrual on the 1st day of the year. */
const EARNING_METHOD_KEYS = {
  earned_monthly: 'subStep.earningByMonth',
  earned_daily: 'subStep.earningDaily',
  earned_quarterly: 'earnedMethodQuarterly',
  earned_yearly: 'subStep.earningYearlyLegacy',
  earned_yearly_end: 'subStep.earningYearlyEndName',
} as const;
export const earningMethodKey = (method: string | null) => EARNING_METHOD_KEYS[method as keyof typeof EARNING_METHOD_KEYS] ?? 'subStep.earningYearlyStartName';

export function isEarnedMethod(m: unknown): m is (typeof EARNED_METHODS)[number] {
  return typeof m === 'string' && (EARNED_METHODS as readonly string[]).includes(m);
}

/** What the question reads off a leave type row. */
export type LeaveEarningFacts = {
  role: string | null;
  code: string | null;
  yearCycleOverride: string | null;
  entitlementType: string | null;
  followReplacementCredit: boolean;
  balanceSourceTypeId: string | null;
};
/** The same row with the method it stores and when HR last changed how its days arrive. */
export type LeaveEarningRow = LeaveEarningFacts & { accrualMethod: string | null; earningChangedAt: Date | null };

/** Why the days of a leave type are not earned over a year (owner decision D1). */
export type EarningRefusal =
  /** Event / Lifetime Quota: the days come per event. */
  | 'event'
  /** No Balance: no days are given. */
  | 'no_balance'
  /** Follow RL Credit: the days come from approved credits. */
  | 'replacement_credit'
  /** Balance Deduction Source: the days come from another leave type's balance. */
  | 'balance_source';

/** Annual Leave is never refused: the first three are already refused for it where they are set, and an Annual Leave that
 *  takes its days from another type keeps what it has today. */
export function earningRefusedFor(lt: LeaveEarningFacts): EarningRefusal | null {
  if (leaveTypeIs(lt, 'annual')) return null;
  if (lt.yearCycleOverride === 'event') return 'event';
  if (leaveTypeHasNoBalance(lt)) return 'no_balance';
  if (lt.followReplacementCredit) return 'replacement_credit';
  return lt.balanceSourceTypeId != null ? 'balance_source' : null;
}

/** Do this type's days arrive over the year, through the credit run? */
export function earnsOverYear(lt: LeaveEarningRow): boolean {
  if (!isEarnedMethod(lt.accrualMethod)) return false;
  return leaveTypeIs(lt, 'annual') || (earningRefusedFor(lt) === null && lt.earningChangedAt != null);
}

/** Does it store an earned method that no run uses? No days are added for it until HR changes something. */
export function earningNotInUse(lt: LeaveEarningRow): boolean {
  return isEarnedMethod(lt.accrualMethod) && !earnsOverYear(lt);
}

/** Does the credit run visit this type? Annual Leave always, so that a run that finds nothing can say what its Annual Leave is
 *  missing; any other type only once it earns, so that a tenant whose other types are given up front sees what it always saw.
 *  The leave year of the same types is counted in parts when a leave benefit date splits it (`splitEntitlement`). */
export function creditRunCovers(lt: LeaveEarningRow): boolean {
  return leaveTypeIs(lt, 'annual') || earnsOverYear(lt);
}

/** Owner decision D2: earning over the year gives fewer days early in the year than the law may ask for these. */
export const EARNING_CONFIRMED_ROLES = ['sick', 'hospitalization', 'maternity', 'paternity'] as const satisfies readonly LeaveTypeRole[];
export function earningNeedsConfirming(lt: { role: string | null; code: string | null }): boolean {
  return EARNING_CONFIRMED_ROLES.some((role) => leaveTypeIs(lt, role));
}

/**
 * When employees receive the days of a leave type, for one sentence. `joiners`: what a new joiner gets. `part` and `full` of the
 * year's days follow the tick New Joiners (lib/leave-proration.ts); `earns`: from the month, or the day, of joining.
 *
 * Leave given up front is opened on 1 January whatever the leave cycle is (core/leave.ts openLeaveYear), Anniversary Year too.
 */
export type LeaveRelease =
  | { on: 'year_start' | 'year_end'; joiners: 'part' | 'full' }
  | { on: 'month_start' | 'month_end' | 'day'; joiners: 'earns' }
  | { on: 'month_day'; day: number; joiners: 'earns' };

/**
 * `gives`: the leave type gives days of its own by this method: it has one, the method is in use, and the days do not come per event,
 * from credits or from another leave type. Null: there is no such time to name. So it is for the two methods no longer offered
 * ('earned_quarterly', and 'earned_yearly' on the joining anniversary), which the list of methods describes by itself.
 */
export function leaveReleaseOf(p: { method: string | null; accrualDay: number | null; gives: boolean; joinersPart: boolean }): LeaveRelease | null {
  if (!p.gives) return null;
  const joiners = p.joinersPart ? 'part' : 'full';
  if (p.method === 'earned_yearly_end') return { on: 'year_end', joiners };
  if (p.method === 'earned_daily') return { on: 'day', joiners: 'earns' };
  if (p.method === 'earned_monthly') {
    const day = p.accrualDay ?? 1;
    return day === 1 ? { on: 'month_start', joiners: 'earns' } : day === 31 ? { on: 'month_end', joiners: 'earns' } : { on: 'month_day', day, joiners: 'earns' };
  }
  return isEarnedMethod(p.method) ? null : { on: 'year_start', joiners };
}

/** A ledger row that gave entitlement (`entitlementGrantedRowCond`, core/leave.ts). */
export type GivenDays = { days: number; effectiveOn: string; createdAt: Date };

/**
 * DAYS GIVEN BEFORE A TYPE STARTED TO EARN, AS ONE EMPLOYEE'S LEAVE YEAR SEES THEM. "Days already given in the current leave
 * year count towards the new method. They are neither taken back nor given again" (plan, change 2).
 *
 * Leave given up front is given by CALENDAR year. A leave year that starts on 1 January needs nothing from here: those days lie
 * inside it, so the run counts them like any other. One that starts later (Anniversary Year) does not hold the grant of
 * 1 January, so without this the months from its start to 31 December would be given twice, and the unused days of that grant
 * would be cut on the anniversary as last year's.
 *
 *  · `ahead`        — how many of the earlier days are for the part of this leave year up to 31 December: what the calendar
 *                     year has given beyond the months before this leave year. By 31 December an employee has had the larger of
 *                     what was given up front and one year's entitlement, never both.
 *  · `coveredUntil` — while they cover that whole part: nothing is earned on top of them before this day has passed.
 *  · `keepsEarlierDays` — the start of this leave year cuts nothing: it passed before the type started to earn, or the days
 *                     before it were given for a calendar year that is still running.
 */
export function daysGivenBeforeEarning(p: {
  changedAt: Date | null;
  /** The day of `changedAt` in Malaysia. */
  changedOn: string | null;
  cycleStart: string;
  given: readonly GivenDays[];
  /** One year's entitlement on the table that counts now. */
  wholeYear: number;
  /** What the method gives from the start of this leave year to 31 December, before rounding. */
  earnedByYearEnd: (december31: string) => number;
}): { ahead: number; coveredUntil: string | null; keepsEarlierDays: boolean } {
  const nothing = { ahead: 0, coveredUntil: null, keepsEarlierDays: false };
  const { changedAt, changedOn, cycleStart } = p;
  if (!changedAt || !changedOn) return nothing;
  const earlier = p.given.filter((row) => row.createdAt < changedAt);
  const year = cycleStart.slice(0, 4);
  const keepsEarlierDays = cycleStart <= changedOn || earlier.some((row) => row.effectiveOn >= cycleStart);
  if (cycleStart === `${year}-01-01`) return { ...nothing, keepsEarlierDays };
  const before = earlier.reduce((sum, row) => (row.effectiveOn >= `${year}-01-01` && row.effectiveOn < cycleStart ? sum + row.days : sum), 0);
  if (!(before > 0)) return { ...nothing, keepsEarlierDays };
  const rest = p.earnedByYearEnd(`${year}-12-31`);
  const ahead = Math.round(Math.max(0, Math.min(rest, before + rest - p.wholeYear)) * 100) / 100;
  if (ahead <= 0) return { ...nothing, keepsEarlierDays };
  return { ahead, coveredUntil: ahead >= rest ? `${year}-12-31` : null, keepsEarlierDays: true };
}

/** A save the rules above refuse, with a closed reason the screens translate. The message is the English fallback. */
export type EarningSaveRefusal = EarningRefusal | 'not_confirmed';
export class LeaveTypeEarningError extends Error {
  constructor(
    readonly reason: EarningSaveRefusal,
    /** 'method': an earned method was chosen. 'setting': the other setting was switched on for a type that already earns. */
    readonly direction: 'method' | 'setting',
    readonly leaveTypeName: string,
    message: string,
  ) {
    super(message);
    this.name = 'LeaveTypeEarningError';
  }
}

const SETTING: Record<EarningRefusal, string> = {
  event: 'it is given per event (Event / Lifetime Quota)',
  no_balance: 'it is No Balance',
  replacement_credit: 'it follows Replacement Credit',
  balance_source: 'it uses another leave type’s balance',
};
export function earningRefusedError(name: string, reason: EarningRefusal, direction: 'method' | 'setting'): LeaveTypeEarningError {
  return new LeaveTypeEarningError(
    reason,
    direction,
    name,
    direction === 'method'
      ? `${name} cannot earn its days over the year, because ${SETTING[reason]}. Choose “Yearly Accrual” on the 1st day of the year.`
      : `${name} earns its days over the year, so this cannot be saved: ${SETTING[reason]} after this change. Change its Earning Method to “Yearly Accrual” on the 1st day of the year first.`,
  );
}
export function earningNotConfirmedError(name: string): LeaveTypeEarningError {
  return new LeaveTypeEarningError(
    'not_confirmed',
    'method',
    name,
    `${name}: earning month by month gives fewer days early in the year. Read the warning under Earning Method and confirm it, then save again.`,
  );
}
