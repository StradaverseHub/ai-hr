/**
 * 7ee0135e revision 3 — what the Benefit Effective card (Profile > Leave) and its service say to each other. Types and codes
 * only, so a client component can read them: every figure is worked out by core/leave-benefit-date.ts on the server, and the
 * browser never calculates a day.
 */

/** Why the box cannot be used for this employee at all. */
export type LeaveBenefitDateUnavailable = 'noCurrentGrade' | 'noEarlierGrade' | 'earlierGradeNotRecorded' | 'employeeLeft';
/** What is wrong with the date itself. */
export type LeaveBenefitDateIssue = 'dateMissing' | 'dateBeforeGrade' | 'dateInFuture';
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

export type LeaveBenefitDatePreview = {
  /** The day the figures are for, from the HR date owner. */
  asOf: string;
  gradeName: string | null;
  gradeStartedOn: string | null;
  keptGradeName: string | null;
  /** The date in use now; null = the box is not ticked. */
  inUse: string | null;
  /** What these figures answer: the state of the box and the date, as the service read them. */
  asked: { ticked: boolean; benefitOn: string | null };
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
  /** What Save would do. null = nothing to save. */
  save: {
    kind: 'set' | 'clear';
    changes: LeaveBenefitDateChange[];
    /** A balance would be below zero, and HR must confirm it. */
    belowZero: boolean;
    /** The figures differ, and this leave year has not been given yet: nothing to correct, and it is given this way later. */
    notGivenYet: boolean;
    /** Sent back with the save, which works the figures out again and is refused when they differ. */
    fingerprint: string;
  } | null;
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
  endedAt: string | null;
  endedBy: string | null;
  endedKind: 'unticked' | 'replaced' | 'grade_changed' | 'grade_corrected' | null;
  endedReason: string | null;
};
