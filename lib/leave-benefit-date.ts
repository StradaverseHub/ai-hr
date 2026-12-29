/**
 * 7ee0135e revision 3 — what the Benefit Effective card (Profile > Leave) and its service say to each other. Types, codes and
 * the naming of a span of months, so a client component can read them: every figure is worked out by core/leave-benefit-date.ts
 * on the server, and the browser never calculates a day.
 */

/** Why the box cannot be used for this employee at all. Every current employee can have it (52307561). */
export type LeaveBenefitDateUnavailable = 'employeeLeft';
/** What is wrong with the date itself. Any calendar date is accepted, however early or late (52307561). */
export type LeaveBenefitDateIssue = 'dateMissing';
/**
 * Why the date changes nothing in this leave year (52307561). It can be saved all the same, and the card says which it is:
 *  · `noGrade`, `oneGrade` — there is no Job Grade, or there has only been one: true for whatever date is entered;
 *  · `beforeLeaveYear`, `beforeJoining` — today's table already counts for the whole of the year, or from the first day;
 *  · `earlierGradeNotRecorded` — the Job Grade held just before the date is not known, so neither is its table;
 *  · `sameDays` — both tables give the same.
 */
export type LeaveBenefitDateNoDifference = 'noGrade' | 'oneGrade' | 'beforeLeaveYear' | 'beforeJoining' | 'earlierGradeNotRecorded' | 'sameDays';
/** What leave follows without a tick, in the words of the card. */
export type LeaveBenefitDateReference = 'noGrade' | 'oneGrade' | 'latestGrade' | 'latestGradeUndated';
/** Every reason a save is refused, apart from the right to maintain the employee. */
export type LeaveBenefitDateRefusal =
  | LeaveBenefitDateUnavailable
  | LeaveBenefitDateIssue
  | 'reasonRequired'
  | 'nothingChanged'
  | 'previewChanged'
  | 'belowZeroNotConfirmed';

/** One part of the leave year, on one Job Grade's table. */
export type LeaveBenefitDatePart = { grade: 'kept' | 'current'; from: string; to: string; tableDays: number; days: number };

/** What one leave type gives, one way. */
export type LeaveBenefitDateFigure = {
  leaveTypeId: string;
  leaveType: string;
  /** The whole leave year's days. */
  days: number;
  /** Leave earned through the year: the days given by today. null = the year's days are given at once. */
  byToday: number | null;
  /** This figure less the unticked one. 0 on the unticked side. */
  difference: number;
  parts: LeaveBenefitDatePart[];
  legalMinimumUsed: boolean;
  /** The balance this way: today's for the one in use, and today's with the correction for the other. */
  balance: number;
  /** Ticked, with a date still to come, for leave given in full: the figure is `days` from that date. `thisYear` = the date is in
   *  this leave year, so this year's own balance changes on it. */
  then?: { on: string; tableDays: number; days: number; thisYear: boolean };
  /** Ticked, with a date after this leave year, for Annual Leave: what the leave year holding the date will give. */
  nextYear?: { from: string; to: string; days: number };
};

/** One balance a save would correct. */
export type LeaveBenefitDateChange = {
  leaveTypeId: string;
  leaveType: string;
  /** The calendar year the leave year starts in; `ahead` = a later leave year that was already opened. */
  year: number;
  ahead: boolean;
  days: number;
  before: number;
  after: number;
};

/** What one save would do. */
export type LeaveBenefitDateSave = {
  changes: LeaveBenefitDateChange[];
  /** A balance would be below zero, and HR must confirm it. */
  belowZero: boolean;
  /** The figures differ, and this leave year has not been given yet: nothing to correct, and it is given this way later. */
  notGivenYet: boolean;
  /** Sent back with the save, which works the figures out again and is refused when they differ. */
  fingerprint: string;
};

/** A leave type that gives the same days either way. */
export type LeaveBenefitDateSameDays = {
  leaveTypeId: string;
  leaveType: string;
  days: number;
  /** Only where the date is on or before the first day of the leave year, and the employee was there on it: today's table counts
   *  for the whole year, so the card can name its yearly days, and the balance each way. */
  wholeYear?: { tableDays: number; balance: number; tickedBalance: number };
};

/** What the card says as the page opens, before any comparison is asked for. */
export type LeaveBenefitDateOnOpening = {
  /** The date in use; null = the box is not ticked. */
  inUse: string | null;
  /** As in the comparison: null = no Job Grade, or Employment History does not say since when. */
  gradeStartedOn: string | null;
  unavailable: LeaveBenefitDateUnavailable | null;
};

export type LeaveBenefitDatePreview = {
  /** The day the figures are for, from the HR date owner. */
  asOf: string;
  /** The Group Join Date: years of service count from it, whatever date is entered. */
  joinedOn: string;
  gradeName: string | null;
  /** null = no Job Grade, or Employment History does not say since when. */
  gradeStartedOn: string | null;
  /** The Job Grade whose tables count until the day before `benefitOn`; null = none is kept for it. */
  keptGradeName: string | null;
  /** What the unticked box follows. */
  reference: LeaveBenefitDateReference;
  /** The date in use now; null = the box is not ticked. */
  inUse: string | null;
  /** The date these figures compare with, as the service read it: the one asked about, or else the one in use. null = there is
   *  neither, and none is chosen for HR. */
  benefitOn: string | null;
  unavailable: LeaveBenefitDateUnavailable | null;
  issue: LeaveBenefitDateIssue | null;
  /** The leave year the two boxes describe; null = no leave type is given to this employee by year. */
  leaveYear: { from: string; to: string } | null;
  notTicked: LeaveBenefitDateFigure[];
  /** null = there is no date to compare with (`unavailable` or `issue` says why). */
  ticked: LeaveBenefitDateFigure[] | null;
  /** Why `benefitOn` changes nothing in this leave year; null = it does, or there is no date to compare with. */
  noDifference: LeaveBenefitDateNoDifference | null;
  /** The leave types that give the same days either way. */
  same: LeaveBenefitDateSameDays[];
  /** The earlier grade has no table for these: they stay as today. */
  notSplit: string[];
  /** Balances frozen for leave encashment: never corrected. */
  frozen: string[];
  /** What Save would do with the box ticked. null = it is this date already, or there is no date to save. */
  set: LeaveBenefitDateSave | null;
  /** What Save would do with the box not ticked. null = it is not ticked today. */
  clear: LeaveBenefitDateSave | null;
};

/** One benefit date in View history, newest first. */
export type LeaveBenefitDateRecord = {
  id: string;
  benefitOn: string;
  /** null = the employee had no Job Grade. */
  gradeId: string | null;
  gradeName: string | null;
  /** null = no earlier Job Grade's tables were kept, and the date changed no leave. */
  keptGradeId: string | null;
  keptGradeName: string | null;
  setAt: string;
  setBy: string | null;
  reason: string | null;
  /** Carried on by the system when the start date of the Job Grade was corrected. */
  carriedOn: boolean;
  /** In use, and the table of today's Job Grade starts to count on a day that has not arrived yet. */
  toCome: boolean;
  endedAt: string | null;
  endedBy: string | null;
  endedKind: 'unticked' | 'replaced' | 'grade_changed' | 'grade_corrected' | null;
  endedReason: string | null;
};

/** Something is still to happen on the date: it has not come, and there is an earlier table to step from. */
export const waitsForDate = (p: Pick<LeaveBenefitDatePreview, 'asOf' | 'benefitOn' | 'noDifference'>): boolean =>
  p.benefitOn !== null && p.benefitOn > p.asOf && (p.noDifference === null || p.noDifference === 'sameDays');

/** The day before: the last day of the earlier Job Grade's table. From the text of the date, because `Date.UTC` reads the years
 *  1 to 99 as 1901 to 1999. */
export function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** 1 and 9 for "January to September": a span of whole months within one calendar year. null = name its dates instead. */
export function wholeMonths(from: string, to: string): { from: number; to: number } | null {
  const [year, month] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))];
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (from.slice(0, 4) !== to.slice(0, 4) || !from.endsWith('-01') || Number(to.slice(8)) !== lastDay) return null;
  return { from: Number(from.slice(5, 7)), to: month };
}

/**
 * The year's entitlement for a screen that shows it beside Earned to Date and what is not earned yet (My Leave, Home, the
 * phone app, the Employee Master export). It is the table's full allowance, a joiner's too, as those have always shown it;
 * with part of the year on another table it is what the year gives, because the full allowance is never reached.
 */
export const yearEntitlementDays = (b: { eligibleDays: number; entitlement: { prorated: boolean; displayEntitlementDays: number } }): number =>
  b.entitlement.prorated ? b.eligibleDays : b.entitlement.displayEntitlementDays;
