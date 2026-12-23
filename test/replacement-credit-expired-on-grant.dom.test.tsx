/**
 * Board 29246f3d stage 2 · owner option (a), 21 December 2026 — HR's "+ Add Replacement Credit" warns, per row, when the
 * credit would already be past its expiry on the day it is granted under the company's Expiry Date Basis, and the
 * warning follows the date as HR changes it. It never blocks the save and posts nothing of its own. Fictional values.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveCreditGrantDialog, type LeaveCreditGrantContextView } from '../components/leave/leave-credit-grant-dialog';

const TODAY = '2026-09-17';
const BASE: LeaveCreditGrantContextView = {
  tiers: { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 },
  ordinaryDayAllowed: true,
  policyEnabled: true,
  firstSchedule: false,
  allowFirstSchedule: false,
  ownRecord: false,
};
const restDay = async () => ({
  kind: 'rest_day' as const, shiftStart: null, shiftEnd: null, actualClockIn: '08:00:00', actualClockOut: '17:00:00',
  measuredExtendedMinutes: 0, approvedOtPlan: null, overtimeMinutes: 0, alreadyCredited: false,
});

function mount(context: LeaveCreditGrantContextView, messages: typeof en = en, locale = 'en') {
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <LeaveCreditGrantDialog employees={[{ id: 'emp-1', label: 'EMP-0001 — Fictional Worker' }]} today={TODAY}
        replacementType={{ id: 'rl', name: 'Replacement Leave' }} submitAction={vi.fn()} contextAction={vi.fn(async () => context)}
        claimReviewAction={async () => ({ basis: 'legacy' })} dayFactsAction={vi.fn(restDay)} />
    </NextIntlClientProvider>,
  );
}

async function openAndPick(workedDateLabel: string) {
  fireEvent.click(screen.getByTestId('leave-credit-add'));
  const trigger = await waitFor(() => {
    const el = screen.getByRole('dialog').querySelector('button[aria-haspopup="listbox"]');
    if (!el) throw new Error('combobox trigger not rendered');
    return el as HTMLButtonElement;
  });
  fireEvent.click(trigger);
  fireEvent.mouseDown(await screen.findByRole('option', { name: 'EMP-0001 — Fictional Worker' }));
  return waitFor(() => {
    const el = screen.getAllByLabelText(workedDateLabel)[0] as HTMLInputElement;
    if (el.disabled) throw new Error('rows still closed');
    return el;
  });
}
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
};
const warning = () => screen.queryByTestId('leave-credit-row-expired');
const postedNames = () =>
  [...new FormData(screen.getByRole('dialog').querySelector('form') as HTMLFormElement).keys()].sort();

describe('HR Add Replacement Credit: the "already past its expiry" warning', () => {
  it('Overtime Date + 30 days: an old date warns with the expiry; a recent date does not; the warning follows the date', async () => {
    mount({ ...BASE, expiry: { basis: 'worked_date', unit: 'days', days: 30, months: 3 } });
    const date = await openAndPick(en.replacementRequest.workedDate);

    await type(date, '2026-08-09'); // + 30 days = 08 Sep 2026, before 17 Sep
    await waitFor(() => expect(warning()).not.toBeNull());
    expect(warning()!.textContent).toBe(en.admin.leaveCredit.add.expiredOnGrant.replace('{date}', 'Sep 08, 2026'));
    const namesWarned = postedNames();

    await type(date, '2026-08-18'); // + 30 = 17 Sep 2026: expires today, not yet past
    await waitFor(() => expect(warning()).toBeNull());
    await type(date, '2026-09-10'); // + 30 = 10 Oct 2026
    expect(warning()).toBeNull();
    // The warning posts nothing: the form's fields are the same with and without it, and the save stays available.
    expect(postedNames()).toEqual(namesWarned);
    expect(screen.getByRole('dialog').textContent).not.toContain(en.admin.leaveCredit.add.expiredOnGrant.slice(0, 20));

    await type(date, '2026-08-01'); // back to an old date: the warning returns
    await waitFor(() => expect(warning()).not.toBeNull());
  });

  it('Approval Date (every company on release) never warns', async () => {
    mount({ ...BASE, expiry: { basis: 'approval_date', unit: 'days', days: 1, months: 3 } });
    const date = await openAndPick(en.replacementRequest.workedDate);
    await type(date, '2026-01-04');
    await waitFor(() => expect(screen.getAllByLabelText(en.replacementRequest.workedDate)[0]).toHaveValue('2026-01-04'));
    expect(warning()).toBeNull();
  });

  it('Applied Date counts from the day worked on HR\'s Add (nobody applied); months are calendar months', async () => {
    mount({ ...BASE, expiry: { basis: 'applied_date', unit: 'months', days: 90, months: 1 } });
    const date = await openAndPick(en.replacementRequest.workedDate);
    await type(date, '2026-08-16'); // + 1 month = 16 Sep 2026, before today
    await waitFor(() => expect(warning()).not.toBeNull());
    expect(warning()!.textContent).toContain('Sep 16, 2026');
    await type(date, '2026-08-17'); // + 1 month = 17 Sep: today
    await waitFor(() => expect(warning()).toBeNull());
  });

  for (const [locale, messages] of Object.entries({ ms, ta, th, vi: vi_, zh })) {
    it(`[${locale}] the warning is translated and carries the date`, async () => {
      mount({ ...BASE, expiry: { basis: 'worked_date', unit: 'days', days: 30, months: 3 } }, messages as unknown as typeof en, locale);
      const date = await openAndPick((messages as unknown as typeof en).replacementRequest.workedDate);
      await type(date, '2026-08-09');
      await waitFor(() => expect(warning()).not.toBeNull());
      const text = warning()!.textContent ?? '';
      expect(text).not.toBe(en.admin.leaveCredit.add.expiredOnGrant.replace('{date}', 'Sep 08, 2026'));
      expect(text).not.toContain('{date}');
      // The year in the locale's own calendar: Thai shows the Buddhist era (2569).
      expect(text).toMatch(locale === 'th' ? /2569/ : /2026/);
    });
  }
});
