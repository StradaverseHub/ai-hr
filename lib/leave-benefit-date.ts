/**
 * 7ee0135e revision 3 — what the Benefit Effective card (Profile > Leave) and its service say to each other. Types, codes and
 * the naming of a span of months, so a client component can read them: every figure is worked out by core/leave-benefit-date.ts
 * on the server, and the browser never calculates a day.
 */

/** Why the box cannot be used for this employee at all. */
export type LeaveBenefitDateUnavailable = 'noCurrentGrade' | 'noEarlierGrade' | 'earlierGradeNotRecorded' | 'employeeLeft';
/** What is wrong with the date itself. */
export type LeaveBenefitDateIssue = 'dateMissing' | 'dateBeforeGrade' | 'dateTooLate';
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

export type LeaveBenefitDatePreview = {
  /** The day the figures are for, from the HR date owner. */
  asOf: string;
  gradeName: string | null;
  gradeStartedOn: string | null;
  keptGradeName: string | null;
  /** The date in use now; null = the box is not ticked. */
  inUse: string | null;
  /** The date these figures compare with, as the service read it. */
  benefitOn: string | null;
  /** The last date that may be entered: the end of the next leave year. */
  latestOn: string;
  unavailable: LeaveBenefitDateUnavailable | null;
  issue: LeaveBenefitDateIssue | null;
  /** The leave year the two boxes describe; null = no leave type is given to this employee by year. */
  leaveYear: { from: string; to: string } | null;
  notTicked: LeaveBenefitDateFigure[];
  /** null = there is no date to compare with (`unavailable` or `issue` says why). */
  ticked: LeaveBenefitDateFigure[] | null;
  /** The leave types that give the same days either way. */
  same: { leaveTypeId: string; leaveType: string; days: number }[];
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
  gradeName: string | null;
  keptGradeName: string | null;
  setAt: string;
  setBy: string | null;
  reason: string | null;
  /** Carried on by the system when the start date of the Job Grade was corrected. */
  carriedOn: boolean;
  /** In use, and its date has not arrived yet. */
  toCome: boolean;
  endedAt: string | null;
  endedBy: string | null;
  endedKind: 'unticked' | 'replaced' | 'grade_changed' | 'grade_corrected' | null;
  endedReason: string | null;
};

/** The day a refusal of the date names: the start of the Job Grade, or the last date that may be entered. */
export const refusalDate = (code: LeaveBenefitDateRefusal, p: Pick<LeaveBenefitDatePreview, 'gradeStartedOn' | 'latestOn'>): string | null =>
  code === 'dateTooLate' ? p.latestOn : p.gradeStartedOn;

/** The day before: the last day of the earlier Job Grade's table. */
export function dayBefore(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10);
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
