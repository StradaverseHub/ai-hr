'use client';
import { useCallback, useMemo } from 'react';
import type { LeaveCreditClaimReview, LeaveCreditClaimReviewAction } from '@/lib/leave-credit-claim-review';
import type { LeaveCreditDayType } from '@/lib/leave-credit-day-type';
import {
  isLeaveCreditDayFactsUnavailable,
  type LeaveCreditDayFactsResult,
  type LeaveCreditDayFactsUnavailable,
} from '@/lib/leave-credit-day-facts-result';
import type { LeaveCreditGrantDayView } from '@/lib/leave-credit-grant';
import type { LeaveCreditDayFacts } from './leave-credit-request-table';
import { useAnswers, type Answer } from './use-answers';

/**
 * 3f49a779 · WHERE A DATE'S ATTENDANCE STANDS on HR's Add Replacement Credit page.
 *
 *  · `checking`: not answered yet. The credit waits, because a refusal may still come.
 *  · `refused`: the server ANSWERED that this day cannot be credited as it stands (its calculated overtime is out of date or
 *    incomplete, the day is reserved for cash, no permission, the module is off). It blocks, as it always did.
 *  · `unavailable`: a read FAILED. Nobody knows what attendance holds, and that never stops HR: the day type comes from the
 *    roster and the credit from the times entered. The save reads for itself and decides again.
 *  · `known`: read.
 */
export type GrantAttendance = 'checking' | 'refused' | 'unavailable' | 'known';

type GrantRow = { workedDate: string; claimStart: string; claimEnd: string };
type Refusal = Extract<LeaveCreditClaimReview, { basis: 'unavailable' }>;

/** With no calculated overtime to go by, a row earns what its own times earn (lib/extended-hours.ts). */
const ENTERED_TIMES: LeaveCreditClaimReview = { basis: 'legacy' };
/** A page that cannot ask must not promise a credit either. */
const NO_REVIEW: LeaveCreditClaimReview = { basis: 'unavailable', reason: 'unavailable' };
const NOTHING_KNOWN = { attendanceRecordPresent: undefined, actualClockIn: null, actualClockOut: null, measuredExtendedMinutes: 0 };

const windowKey = (row: GrantRow) => JSON.stringify([row.workedDate, row.claimStart, row.claimEnd]);

/**
 * The reads behind HR's rows: the day (its day type and shift, without attendance), its attendance, whether calculated overtime
 * stands behind it, and only then a review of the exact times. `employmentId` is '' on the employee's own form, and until HR
 * picks someone: nothing is asked.
 */
export function useGrantReads({
  employmentId,
  rows,
  dayAction,
  factsAction,
  reviewAction,
}: {
  employmentId: string;
  rows: readonly GrantRow[];
  dayAction?: (workedDate: string, employmentId: string) => Promise<LeaveCreditGrantDayView>;
  factsAction: (workedDate: string, employmentId?: string) => Promise<LeaveCreditDayFactsResult<LeaveCreditDayFacts>>;
  reviewAction?: LeaveCreditClaimReviewAction;
}) {
  const dates = employmentId === '' ? [] : [...new Set(rows.map((row) => row.workedDate).filter(Boolean))];

  // In this order, because they are answered in it: the day type first.
  const days = useAnswers(dates, useCallback(async (date: string) => {
    if (!dayAction) throw new Error('The day cannot be read here.');
    return dayAction(date, employmentId);
  }, [dayAction, employmentId]));
  const facts = useAnswers(dates, useCallback(async (date: string) => {
    const answer = await factsAction(date, employmentId);
    if (answer === null) throw new Error('No attendance answer for this date.');
    return answer;
  }, [factsAction, employmentId]));
  const review = useCallback(async (date: string, start: string, end: string) => {
    if (!reviewAction) return NO_REVIEW;
    return reviewAction(date, start, end, employmentId);
  }, [reviewAction, employmentId]);
  // Whether the credit follows the times entered or a calculation is a fact of the DATE, so typing a time asks nothing.
  const bases = useAnswers(dates, useCallback((date: string) => review(date, '', ''), [review]));
  const calculated = rows.filter((row) => bases.answers[row.workedDate]?.value?.basis === 'formula' && row.claimStart && row.claimEnd);
  const windows = useAnswers(
    [...new Set(calculated.map(windowKey))],
    useCallback((key: string) => {
      const [date, start, end] = JSON.parse(key) as [string, string, string];
      return review(date, start, end);
    }, [review]),
  );

  const refusals = useMemo(() => {
    const found: Record<string, LeaveCreditDayFactsUnavailable> = {};
    for (const [date, answer] of Object.entries(facts.answers)) if (isLeaveCreditDayFactsUnavailable(answer.value)) found[date] = answer.value;
    return found;
  }, [facts.answers]);

  /** Each date as the rows read it: with its attendance once that is known, and until then (or without it) from the roster. */
  const views = useMemo(() => {
    const known: Record<string, LeaveCreditDayFacts | null> = {};
    for (const [date, day] of Object.entries(days.answers)) if (!day.failed) known[date] = { ...NOTHING_KNOWN, ...day.value };
    for (const [date, { value }] of Object.entries(facts.answers)) {
      if (isLeaveCreditDayFactsUnavailable(value)) known[date] = null;
      else if (value) known[date] = value;
    }
    return known;
  }, [days.answers, facts.answers]);

  const reviewOf = (row: GrantRow): LeaveCreditClaimReview | undefined => {
    const basis = bases.answers[row.workedDate];
    if (!basis) return undefined;
    if (basis.failed) return ENTERED_TIMES;
    if (basis.value.basis !== 'formula' || !row.claimStart || !row.claimEnd) return basis.value;
    const exact = windows.answers[windowKey(row)];
    return exact?.failed ? ENTERED_TIMES : exact?.value;
  };

  /** The day type: the recorded one where attendance or its calculation holds one, else the roster's. */
  const kindOf = (date: string): LeaveCreditDayType | undefined => {
    const recorded = facts.answers[date]?.value;
    if (recorded && !isLeaveCreditDayFactsUnavailable(recorded)) return recorded.kind;
    const basis = bases.answers[date]?.value;
    return basis?.basis === 'formula' ? basis.workedDayKind : days.answers[date]?.value?.kind;
  };

  const answersFor = (row: GrantRow): (Answer<unknown> | undefined)[] => {
    const exact = calculated.includes(row) ? [windows.answers[windowKey(row)]] : [];
    return [facts.answers[row.workedDate], bases.answers[row.workedDate], ...exact];
  };
  const refusedIn = (answer: Answer<unknown> | undefined) =>
    isLeaveCreditDayFactsUnavailable(answer?.value) || (answer?.value as Refusal | undefined)?.basis === 'unavailable';

  const attendanceOf = (row: GrantRow): GrantAttendance => {
    const answers = answersFor(row);
    if (answers.some(refusedIn)) return 'refused';
    if (answers.some((answer) => answer === undefined)) return 'checking';
    return answers.some((answer) => answer?.failed) ? 'unavailable' : 'known';
  };
  const askingOf = (row: GrantRow) => [days.answers[row.workedDate], ...answersFor(row)].some((answer) => answer?.asking);

  /** Try again: whatever failed or was refused for this date is asked again. What HR typed is not touched. */
  const retry = (row: GrantRow) => {
    const settled = (answer: Answer<unknown> | undefined) => answer !== undefined && !answer.failed && !refusedIn(answer);
    const date = row.workedDate;
    if (!settled(days.answers[date])) days.askAgain([date]);
    if (!settled(facts.answers[date])) facts.askAgain([date]);
    if (!settled(bases.answers[date])) bases.askAgain([date]);
    if (calculated.includes(row) && !settled(windows.answers[windowKey(row)])) windows.askAgain([windowKey(row)]);
  };
  /** After a refused save: something changed since these dates were read, so all of them are read again. */
  const readAgain = () => {
    days.askAgain(dates);
    facts.askAgain(dates);
    bases.askAgain(dates);
    windows.askAgain(calculated.map(windowKey));
  };

  return { views, refusals, reviewOf, kindOf, attendanceOf, askingOf, retry, readAgain, dayFailed: (date: string) => days.answers[date]?.failed === true };
}
