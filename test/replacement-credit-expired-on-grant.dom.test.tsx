/**
 * Board 29246f3d stage 2 · owner option (a), 21 December 2026 — HR's "+ Add Replacement Credit" warns, per row, when the
 * credit would already be past its expiry on the day it is granted under the company's Expiry Date Basis, and the
 * warning follows the date as HR changes it. It never blocks the save and posts nothing of its own. Fictional values.
 * 3f49a779: the form is a page now, and the date reads DD-MMM-YYYY.
 */
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import en from '../messages/en.json';
import type { LeaveCreditGrantContextView } from '../components/leave/leave-credit-grant-form';
import { CONTEXT, dateInput, dayFacts, enterDate as type, mountGrantPage, pickEmployee, LOCALES, type Locale } from './helpers/replacement-credit-grant';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/admin/leave-config/leave-credit/new', useSearchParams: () => new URLSearchParams() }));

/** Today is 17 September 2026 on this form (test/helpers/replacement-credit-grant.tsx). */
const mount = (expiry: LeaveCreditGrantContextView['expiry'], locale: Locale = 'en') =>
  mountGrantPage({ locale, context: { ...CONTEXT, expiry }, facts: dayFacts('rest_day', '08:00:00', '17:00:00') });

const warning = () => screen.queryByTestId('leave-credit-row-expired');
const postedNames = () =>
  [...new FormData(screen.getByTestId('leave-credit-request-form') as HTMLFormElement).keys()].sort();

describe('HR Add Replacement Credit: the "already past its expiry" warning', () => {
  it('Overtime Date + 30 days: an old date warns with the expiry; a recent date does not; the warning follows the date', async () => {
    mount({ basis: 'worked_date', unit: 'days', days: 30, months: 3 });
    await pickEmployee();

    await type('2026-08-09'); // + 30 days = 08 Sep 2026, before 17 Sep
    await waitFor(() => expect(warning()).not.toBeNull());
    expect(warning()!.textContent).toBe(en.admin.leaveCredit.add.expiredOnGrant.replace('{date}', '08-Sep-2026'));
    const namesWarned = postedNames();

    await type('2026-08-18'); // + 30 = 17 Sep 2026: expires today, not yet past
    await waitFor(() => expect(warning()).toBeNull());
    await type('2026-09-10'); // + 30 = 10 Oct 2026
    expect(warning()).toBeNull();
    // The warning posts nothing: the form's fields are the same with and without it, and the save stays available.
    expect(postedNames()).toEqual(namesWarned);
    expect(screen.getByTestId('leave-credit-grant-form').textContent).not.toContain(en.admin.leaveCredit.add.expiredOnGrant.slice(0, 20));

    await type('2026-08-01'); // back to an old date: the warning returns
    await waitFor(() => expect(warning()).not.toBeNull());
  });

  it('Approval Date (every company on release) never warns', async () => {
    mount({ basis: 'approval_date', unit: 'days', days: 1, months: 3 });
    await pickEmployee();
    await type('2026-01-04');
    await waitFor(() => expect(dateInput()).toHaveValue('2026-01-04'));
    expect(warning()).toBeNull();
  });

  it('Applied Date counts from the day worked on HR\'s Add (nobody applied); months are calendar months', async () => {
    mount({ basis: 'applied_date', unit: 'months', days: 90, months: 1 });
    await pickEmployee();
    await type('2026-08-16'); // + 1 month = 16 Sep 2026, before today
    await waitFor(() => expect(warning()).not.toBeNull());
    expect(warning()!.textContent).toContain('16-Sep-2026');
    await type('2026-08-17'); // + 1 month = 17 Sep: today
    await waitFor(() => expect(warning()).toBeNull());
  });

  for (const locale of LOCALES.filter((l) => l !== 'en')) {
    it(`[${locale}] the warning is translated and carries the date`, async () => {
      mount({ basis: 'worked_date', unit: 'days', days: 30, months: 3 }, locale);
      await pickEmployee();
      await type('2026-08-09');
      await waitFor(() => expect(warning()).not.toBeNull());
      const text = warning()!.textContent ?? '';
      expect(text).not.toBe(en.admin.leaveCredit.add.expiredOnGrant.replace('{date}', '08-Sep-2026'));
      expect(text).not.toContain('{date}');
      // 3f49a779 — UPDATED: DD-MMM-YYYY like every date on the page, the same in every language. It was the locale's own long form.
      expect(text).toContain('08-Sep-2026');
    });
  }
});
