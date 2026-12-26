/**
 * Board 3f49a779 — HR's Add Replacement Credit got its own drawing; the employee's Request Replacement Credit, which is the same
 * component, must not have moved. test/fixtures/employee-replacement-credit-form.txt is what it rendered on main before that
 * change (fe5946c459), in the states below, written by `formInEveryState`; PR 711 (batch 34) then added `relative` to every table wrapper, and
 * 29246f3d (revision 3) wrote every length of time in hours. A later change that is MEANT for the employee's form
 * writes the fixture again the same way, and its difference is what the employee will see change.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it } from 'vitest';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { LeaveCreditRequestTable, type LeaveCreditDayFacts } from '../components/leave/leave-credit-request-table';
import { attendanceClaimWindow } from '../lib/extended-hours';
import type { LeaveCreditClaimReviewAction } from '../lib/leave-credit-claim-review';

const TIERS = { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 30, extendedGraceMinutes: 15 };
const day = (kind: LeaveCreditDayFacts['kind'], actualClockIn: string | null, actualClockOut: string | null, over: Partial<LeaveCreditDayFacts> = {}): LeaveCreditDayFacts => {
  const facts: LeaveCreditDayFacts = { kind, actualClockIn, actualClockOut, shiftStart: null, shiftEnd: null, measuredExtendedMinutes: 0, approvedOtPlan: null, ...over };
  return { ...facts, claim: attendanceClaimWindow(facts) } as LeaveCreditDayFacts;
};
const ANSWERS: Record<string, () => unknown> = {
  '2026-08-09': () => day('rest_day', '08:00:00', '17:00:00', { scheduleName: 'Fictional Group', approvedOtPlan: { start: '08:00', end: '17:00', minutes: 540 } }),
  '2026-08-05': () => day('workday', '08:52:00', '02:00:00', { shiftStart: '09:00:00', shiftEnd: '18:00:00', shiftName: 'Day', shiftCode: 'D1', measuredExtendedMinutes: 480 }),
  '2026-08-08': () => day('off_day', '08:00:00', null),
  '2026-08-31': () => day('holiday', '08:58:00', '10:00:00'),
  '2026-08-06': () => ({ state: 'unavailable', reason: 'cashConflict' }),
  '2026-08-07': () => null,
  '2026-08-04': () => { throw new Error('network'); },
};
const formula: LeaveCreditClaimReviewAction = async () => ({ basis: 'formula', status: 'ready', reason: null, claimedMinutes: 540, boundMinutes: 300, eligibleMinutes: 300, creditDays: 0.5, workedDayKind: 'rest_day' }) as unknown as Awaited<ReturnType<LeaveCreditClaimReviewAction>>;
const legacy: LeaveCreditClaimReviewAction = async () => ({ basis: 'legacy' });

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));
/** React numbers its ids by position in the tree; the order they first appear in says the same without the numbers. */
function steady(html: string) {
  const seen: string[] = [];
  return html
    .replace(/_r_[0-9a-z]+_/g, (id) => `id${(seen.includes(id) ? seen.indexOf(id) : seen.push(id) - 1) + 1}`)
    .replaceAll('><', '>\n<');
}

async function state(name: string, dates: string[], over: Partial<Parameters<typeof LeaveCreditRequestTable>[0]> = {}, locale: 'en' | 'ta' = 'en', then?: () => void) {
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ta}>
      <LeaveCreditRequestTable
        replacementType={{ id: 'lt-1', name: 'Replacement Leave' }}
        submitAction={() => {}}
        today="2026-09-24"
        dayFactsAction={async (date) => ANSWERS[date]() as LeaveCreditDayFacts | null}
        claimReviewAction={legacy}
        tiers={TIERS}
        ordinaryDayAllowed
        dialog
        {...over}
      />
    </NextIntlClientProvider>,
  );
  for (const [row, date] of dates.entries()) {
    if (row > 0) fireEvent.click(screen.getByTestId('leave-credit-add-row'));
    fireEvent.change(document.querySelectorAll('input[type="date"]')[row], { target: { value: date } });
    await settle();
  }
  if (then) {
    then();
    await settle();
  }
  const html = steady(document.body.innerHTML);
  cleanup();
  return `=== ${name}\n${html}\n`;
}

async function formInEveryState() {
  return [
    await state('nothing entered', []),
    await state('four dates, one past midnight, one without a clock-out, one too short', ['2026-08-09', '2026-08-05', '2026-08-08', '2026-08-31'], {}, 'en', () =>
      fireEvent.change(document.querySelector('textarea[name="reason"]')!, { target: { value: 'Fictional stock take' } })),
    await state('the attendance of a date, opened', ['2026-08-05'], {}, 'en', () => fireEvent.click(screen.getAllByTestId('leave-credit-details-toggle')[0])),
    await state('refused, not found, failed', ['2026-08-06', '2026-08-07', '2026-08-04']),
    await state('calculated overtime, the agreement, in Tamil', ['2026-08-09'], { claimReviewAction: formula, requiresFirstScheduleConsent: true }, 'ta'),
    await state('a working day at a company that credits none', ['2026-08-05'], { ordinaryDayAllowed: false, dialog: false, tiers: null }),
  ].join('');
}

it('the employee’s form renders what it rendered before HR’s page', async () => {
  const before = readFileSync(resolve(__dirname, 'fixtures/employee-replacement-credit-form.txt'), 'utf8');
  expect(before.match(/^=== /gm)).toHaveLength(6);
  expect(await formInEveryState()).toBe(before);
}, 30_000);
