/**
 * "GENERATE ENTITLEMENT UNTIL MONTH" (board 790f6fbc): THE ONE RULE for which months can be chosen, and for the day a chosen
 * month stands for. The form, the server's check, the job's admission and the calculation all ask this file, so a month the
 * screen offers is a month the run accepts, worked out on the day the preview used.
 *
 * `today` is always a Malaysian calendar day (lib/hr-date.ts). Safe in the browser: it reads nothing.
 */
import { dateTimeFormatter } from './date-time-formatter';
import { formatPayPeriodMonth, todayInKualaLumpur } from './hr-date';

/** January to December, as numbers. */
export const GENERATION_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/** The last month of `year` that has started: 12 for a year that is over, 0 for one that has not started. */
export function lastStartedMonth(year: number, today: string): number {
  const current = Number(today.slice(0, 4));
  if (year < current) return 12;
  return year > current ? 0 : Number(today.slice(5, 7));
}

/** Can leave be generated until this month? Nothing is earned for a month that has not started. */
export function canGenerateUntilMonth(year: number, month: number, today: string): boolean {
  return Number.isInteger(month) && month >= 1 && month <= lastStartedMonth(year, today);
}

/** The month chosen until HR chooses another: the current one, or December of a year that is over, which is what a run without
 *  a month gives. Null for a year that has not started. */
export function defaultUntilMonth(year: number, today: string): number | null {
  return lastStartedMonth(year, today) || null;
}

/** The day leave is worked out for: the last day of the month, or today when the month is not over. */
export function untilMonthAsOf(year: number, month: number, today: string): string {
  const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return last < today ? last : today;
}

/** 'YYYY-MM', which `formatPayPeriodMonth` prints as "September 2026" in the reader's language. */
export const generationMonthKey = (year: number, month: number): string => `${year}-${String(month).padStart(2, '0')}`;

/** "September", in the reader's language. */
export const generationMonthName = (month: number, locale: string): string =>
  dateTimeFormatter(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, 1)));

/** Refuses a month nobody can choose. Asked when a run is queued and again when it is planned, whatever the screen offered. */
export function assertGenerationMonth(p: { year: number; untilMonth?: number }, today: string = todayInKualaLumpur()): void {
  const { untilMonth } = p;
  if (untilMonth === undefined || canGenerateUntilMonth(Number(p.year), untilMonth, today)) return;
  if (!Number.isInteger(untilMonth) || untilMonth < 1 || untilMonth > 12) throw new Error('Choose a month from January to December.');
  throw new Error(`${formatPayPeriodMonth(generationMonthKey(Number(p.year), untilMonth), 'en')} has not started, so leave cannot be generated until it. Choose a month that has started.`);
}
