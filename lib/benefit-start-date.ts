/**
 * 7ee0135e r2 — the rules "Edit start date" on Profile > Leave > Benefit Effective checks itself, so the grade periods
 * always stay in order. Pure: the pop-up shows them while HR types, and the service (core/benefit-start-date.ts) applies
 * the same function again on save against dates it re-read. Everything else (Group Join Date, another event on the same
 * date, closed payroll) belongs to the Employment History correction.
 */
import { isCalendarDate } from './calendar-date';
import { addCalendarDays } from './hr-date-calendar';

/** Why a period's start date cannot be corrected from the card. `firstPeriod`: it is the Group Join Date.
 *  `laterEvent`: a later Employment History event exists. `otherSource`: no Employment History event that can be
 *  corrected in place opened it (a legacy change, an information correction, a contract posting). */
export type BenefitStartDateLock = 'firstPeriod' | 'laterEvent' | 'otherSource';

/** What else the event behind a start date changed besides the Job Grade: its salary record, or any other detail
 *  (company, department, position, superior and so on). Kinds only, never a value. */
export type BenefitStartDateAlsoChange = 'salary' | 'otherDetails';

export type BenefitStartDateIssue = 'invalidDate' | 'notAfterPrevious' | 'afterToday' | 'sameDate';

export type BenefitStartDateBounds = {
  /** The current period's start: the Effective Date of the event that opened it. */
  currentStart: string;
  /** The start of the period before it. */
  previousStart: string;
  /** Today from the HR date owner. */
  today: string;
};

/** The first rule the proposed date breaks, or null. previousStart < date <= today, and not the date it already has. */
export function benefitStartDateIssue(date: string, bounds: BenefitStartDateBounds): BenefitStartDateIssue | null {
  if (!isCalendarDate(date)) return 'invalidDate';
  if (date <= bounds.previousStart) return 'notAfterPrevious';
  if (date > bounds.today) return 'afterToday';
  if (date === bounds.currentStart) return 'sameDate';
  return null;
}

/** The previous row's End Date once the current one starts on `date`: the day before, as the card derives it. */
export const previousPeriodEnd = (date: string): string => addCalendarDays(date, -1);
