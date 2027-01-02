/**
 * r301 (e5018593) — THE ONE MESSAGE A GENERATE ENTITLEMENT RUN ENDS WITH.
 *
 * The run now does two things — the year-open grant and, for earned leave, the accrual — and the
 * reporter was promised one message covering both. This composes it from the RESULT alone: every figure is
 * one the engines returned (core/leave-generation.ts), nothing is re-derived, and the wording picks between
 * sentences only on facts the result states outright.
 *
 * TWO CHANNELS, ON PURPOSE. `toast` is what happened; `error` is set only when the earned half FAILED. The
 * generation before it is committed and stays committed, so the run is not a failure and must not read as
 * one — but an earned part that did not run is not a success either, and a green toast would bury it. The
 * action posts `error` through the page's existing `?error=` channel beside the toast.
 *
 * WHAT IT COUNTS (fed8129b): EMPLOYEES, by the run's own counts, the ones the result on the page and the record show; since 470dbc9d
 * it also says how many failed. It used to say the
 * records of the year-open, one for each employee and leave type, which nobody reads as a number of people. The earned figures are
 * employees too while only Annual Leave earned; 54667f1a: with another leave type among them they are records, and the sentence
 * says "earned leave record(s)" (the keys that end in `Any`).
 *
 * 790f6fbc — a run until a month also says which month. Its earned part is up to two accruals, so one can fail while the other's
 * days are in: both are said, and the failed leave types are named with what adds their days.
 *
 * Pure and framework-free (a translator is passed in), so the node suite can drive it through the real
 * catalogues in all six locales without a request context.
 */
import type { LeaveGenerationResult } from '../core/leave-generation';
import { generationMonthKey } from './leave-generation-month';

export type GenerationTranslate = (key: string, values?: Record<string, string | number>) => string;

export function leaveGenerationMessages(
  t: GenerationTranslate,
  res: Pick<LeaveGenerationResult, 'year' | 'forfeits' | 'accrual' | 'untilMonth' | 'people' | 'results'>,
  /** 'YYYY-MM' in the reader's words, for a run until a month. */
  monthName: (yearMonth: string) => string = (yearMonth) => yearMonth,
): { toast: string; error: string | null } {
  const year = res.year;
  const any = res.accrual?.otherTypes ? 'Any' : '';
  const { ready, needsReview, total } = res.people;
  // Nobody was selected by the time the run started, as when a table was changed in between: nothing was made, and it is said.
  if (total === 0) return { toast: t('generateToastNobody', { year }), error: null };
  const parts = [t(ready > 0 ? 'generateToast' : 'generateToastNone', { year, count: ready })];
  const failedPeople = res.results?.failed ?? 0;
  if (failedPeople > 0) parts.push(t('generateToastFailed', { count: failedPeople }));
  else if (!res.results && needsReview > 0) parts.push(t('generateToastReview', { count: needsReview }));
  if (res.forfeits > 0) parts.push(t('generateToastForfeits', { count: res.forfeits }));
  if (res.untilMonth !== undefined) parts.push(t('generateToastMonth', { month: monthName(generationMonthKey(year, res.untilMonth)) }));
  let error: string | null = null;
  const acc = res.accrual;
  if (acc) {
    if (acc.annualLeaveLines > 0) {
      if (acc.skippedFutureYear) {
        parts.push(t(`generateToastAccrualFuture${any}`, { year }));
      } else if (acc.error !== null && acc.posted + acc.upToDate === 0) {
        error = failed(t, year, acc);
      } else if (acc.posted + acc.upToDate > 0) {
        if (acc.error !== null) error = failed(t, year, acc);
        parts.push(t(`generateToastAccrualAdded${any}`, { posted: acc.posted, days: acc.days, upToDate: acc.upToDate }));
      } else {
        parts.push(t(`generateToastAccrualNothing${any}`, { date: acc.asOf ?? '' }));
      }
    }
    if (acc.heldBackNextYearStarted > 0) {
      parts.push(
        acc.month
          ? t('generateToastAccrualHeldBackMonth', { count: acc.heldBackNextYearStarted, year })
          : t('generateToastAccrualHeldBack', { count: acc.heldBackNextYearStarted, year, nextYear: year + 1 }),
      );
    }
    if (acc.notAnnualLeaveLines > 0) {
      parts.push(t('generateToastAccrualNotAnnualLeave', { count: acc.notAnnualLeaveLines }));
    }
  }
  return { toast: parts.join(' '), error };
}

/** What was not added, and what adds it: Generate Entitlement again, until the same month where one was chosen. */
const failed = (t: GenerationTranslate, year: number, acc: NonNullable<LeaveGenerationResult['accrual']>): string =>
  acc.failedLeaveTypes
    ? t('generateToastAccrualFailedMonth', { year, types: acc.failedLeaveTypes.join(', '), reason: acc.error ?? '' })
    : t(`generateToastAccrualFailed${acc.otherTypes ? 'Any' : ''}`, { year, reason: acc.error ?? '' });
