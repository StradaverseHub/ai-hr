/**
 * Board 29246f3d (revision 2, Point 3) — the credit is labelled as coming from the Replacement Credit rules, and one
 * line under the total states the rule. The line and the figures come from the same `tiers` object, so moving a
 * threshold must move both.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveCreditRequestTable } from '../components/leave/leave-credit-request-table';
import type { ExtendedHoursTiers } from '../lib/extended-hours';
import { hoursValues } from '../lib/replacement-credit-settings';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh };
const TIERS: ExtendedHoursTiers = { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 };
/** A rest day with 8 h 30 min on the clock. */
const facts = { kind: 'rest_day' as const, shiftStart: null, shiftEnd: null, actualClockIn: '08:00', actualClockOut: '16:30', measuredExtendedMinutes: 0, approvedOtPlan: null,
  claim: { state: 'ready' as const, claimStart: '08:00', claimEnd: '16:30', startFrom: 'clockIn' as const } };
function mount(tiers: ExtendedHoursTiers | null, locale: keyof typeof CATALOGUES = 'en') {
  return render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
      <LeaveCreditRequestTable replacementType={{ id: 'replacement', name: 'Replacement' }} submitAction={async () => {}} today="2026-10-16"
        dayFactsAction={async () => facts} claimReviewAction={async () => ({ basis: 'legacy' })} tiers={tiers} ordinaryDayAllowed />
    </NextIntlClientProvider>,
  );
}
async function claimWholeDay(container: HTMLElement) {
  fireEvent.change(container.querySelector('input[type="date"]')!, { target: { value: '2026-10-10' } });
  await waitFor(() => expect(screen.getByTestId('leave-credit-row')).toHaveTextContent(en.replacementRequest.dayKind.restDay));
}
afterEach(cleanup);

describe('the credit says where it comes from', () => {
  it('labels the column and the total, and puts the rule under the total', () => {
    mount(TIERS);
    expect(screen.getByRole('columnheader', { name: 'Credit (from Replacement Credit rules)' })).toBeTruthy();
    expect(screen.getByTestId('leave-credit-total-label')).toHaveTextContent('Total credit (from Replacement Credit rules)');
    const rule = screen.getByTestId('leave-credit-rule');
    expect(rule).toHaveTextContent('4 hours = 0.5 day, 8 hours = 1 day, at most 1 day per date; break 0 hours and grace 0 hours are taken off first.');
    expect(screen.getByTestId('leave-credit-total').compareDocumentPosition(rule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByTestId('leave-credit-rule')).toHaveLength(1);
  });

  it('a changed threshold moves the sentence and the credit together', async () => {
    const first = mount(TIERS);
    await claimWholeDay(first.container);
    await waitFor(() => expect(screen.getByTestId('leave-credit-total')).toHaveTextContent('1'));
    first.unmount();
    // 8 h 30 min less a 60 minute break and 15 minutes of grace is 7 h 15 min: under a 7 h 30 min full day, over a 5 h half.
    const second = mount({ extendedHalfDayMinutes: 300, extendedFullDayMinutes: 450, extendedBreakMinutes: 60, extendedGraceMinutes: 15 });
    expect(screen.getByTestId('leave-credit-rule')).toHaveTextContent('5 hours = 0.5 day, 7.5 hours = 1 day, at most 1 day per date; break 1 hour and grace 0.25 hours are taken off first.');
    await claimWholeDay(second.container);
    await waitFor(() => expect(screen.getByTestId('leave-credit-total')).toHaveTextContent('0.5'));
  });

  it('says nothing about a rule it was not given', () => {
    mount(null);
    expect(screen.queryByTestId('leave-credit-rule')).toBeNull();
  });

  it.each(Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[])('%s: every figure is in the sentence, in that language', (locale) => {
    mount({ extendedHalfDayMinutes: 300, extendedFullDayMinutes: 450, extendedBreakMinutes: 60, extendedGraceMinutes: 15 }, locale);
    const rule = screen.getByTestId('leave-credit-rule').textContent ?? '';
    const say = createTranslator({ locale, messages: CATALOGUES[locale] as typeof en, namespace: 'replacementRequest' });
    for (const [minutes, hours] of [[300, '5'], [450, '7.5'], [60, '1'], [15, '0.25']] as const) {
      expect(say('hours', hoursValues(minutes))).toContain(hours);
      expect(rule).toContain(say('hours', hoursValues(minutes)));
    }
    expect(rule).not.toMatch(/[{}]|MISSING/);
    if (locale !== 'en') expect(CATALOGUES[locale].replacementRequest.creditFromRules).not.toBe(en.replacementRequest.creditFromRules);
  });
});
