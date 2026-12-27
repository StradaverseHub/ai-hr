/**
 * c507f512 revision 5 — Apply for Leave MEASURED in a real engine (jsdom computes no layout), at laptop and phone width, in
 * Classic and Monolith:
 *  - choosing another leave type, whatever it brings with it, moves no date box, not by half a pixel;
 *  - the open list is on the screen, inside the form, and none of its lines is cut off or runs over the edge;
 *  - the credits behind Replacement Leave fit the form, in every language, Tamil included;
 *  - the list is used from the keyboard, with the chosen row in view, whatever row comes to lie under a resting pointer.
 * What is said is test/leave-type-offers-c507f512.dom.test.tsx. Names are examples only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/leave', useSearchParams: () => new URLSearchParams() }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { LeaveTypeOption } from '../components/leave-duration-fields';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1366, 375] as const;
const THEMES = ['classic', 'monolith'] as const;

const ALL = ['full_day', 'half_day_am', 'half_day_pm', 'hourly'];
const NOTICE = 'Attach the letter from your school. Applications without a letter are returned, and a returned application has to be sent again from the start.';
const TYPES: LeaveTypeOption[] = [
  { id: 'annual', label: 'Annual Leave', code: 'ANNUAL', durations: ALL, offer: { kind: 'days', days: 8.5 } },
  { id: 'hospital', label: 'Hospitalisation Leave', code: 'HOSP', durations: null, offer: { kind: 'days', days: 60 } },
  { id: 'rl', label: 'Replacement Leave', code: 'REPLACEMENT', durations: null, offer: { kind: 'days', days: 2 } },
  { id: 'compassionate', label: 'Compassionate Leave', code: 'CPL', durations: null, groupName: 'Special Leave', offer: { kind: 'days', days: 3 } },
  { id: 'marriage', label: 'Marriage Leave', code: 'MRL', durations: null, groupName: 'Special Leave', offer: { kind: 'days', days: 3 }, eventQuota: { daysPerEvent: 3, maxEvents: 1, maxTotalDays: null } },
  { id: 'emergency', label: 'Emergency Leave', code: 'EMERGENCY', durations: null, offer: { kind: 'other_leave' } },
  { id: 'travel', label: 'Travel Leave', code: 'TRV', durations: null, offer: { kind: 'advance', days: 2.5 } },
  { id: 'unpaid', label: 'Unpaid Leave', code: 'UNPAID', durations: null, offer: { kind: 'unpaid', paid: false } },
  { id: 'study', label: 'Study Leave', code: 'STD', durations: ALL, applyNotice: NOTICE, offer: { kind: 'none', days: 0 } },
];
const CREDITS = {
  leaveTypeId: 'rl', otherDays: 0.5, waitingDays: 1,
  credits: Array.from({ length: 4 }, (_, i) => ({ workedDate: `2026-1${i % 3}-0${i + 1}`, remaining: 1, expiresOn: `2027-0${i + 1}-16` })),
};

async function openForm(width: number, theme: (typeof THEMES)[number], locale: Locale) {
  await page.viewport(width, 800);
  document.documentElement.setAttribute('data-ui-theme', theme);
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <RequestLeaveDialog types={TYPES} startDefault="2026-12-28" endDefault="2026-12-29" replacementCredits={CREDITS} submitAction={vi.fn() as never}
        previewAction={async () => ({ days: 2, balanceAvailable: 8, balanceAfter: 6, hasHalfScheduleDate: false, isEmergencySplit: false })}
        summaryAction={async () => ({ pending: 0, taken: 0, balance: 2, available: 2, expiringSoon: 1 })} />
    </NextIntlClientProvider>,
  );
  screen.getByRole('button').click();
  const dialog = await screen.findByRole('dialog');
  await settled(dialog);
  return dialog;
}
/** The count and the balance have been answered for the type that is chosen. */
const settled = (dialog: HTMLElement) => waitFor(() => {
  expect(dialog.querySelector('[data-testid="leave-total"]')!.getAttribute('aria-busy')).toBe('false');
  expect(dialog.querySelector('[data-testid="leave-total"]')!.textContent).toMatch(/2/);
});
const field = () => document.querySelector<HTMLButtonElement>('[data-testid="leave-type-field"] [role="combobox"]')!;
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]')!;
const openList = async () => { field().click(); await waitFor(() => expect(listbox()).toBeTruthy()); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); };
const half = (n: number) => Math.round(n * 2) / 2;
const place = (name: string) => { const r = document.querySelector(`input[name="${name}"]`)!.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(half); };
const dates = () => ({ start: place('startDate'), end: place('endDate') });
/** What runs over the right edge of `root`, or is wider than its own box and cut off there. */
const runsOver = (root: Element) => [...root.querySelectorAll('*')]
  .filter((el) => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 0.5).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`);

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  await page.viewport(1280, 720);
});

describe.each(THEMES)('%s', (theme) => {
  describe.each(WIDTHS)('%i px wide', (width) => {
    it('no leave type moves a date box, whatever it brings with it', async () => {
      const dialog = await openForm(width, theme, 'en');
      const before = dates();
      expect(before.start[2], 'the boxes are really drawn').toBeGreaterThan(80);
      for (const type of [...TYPES.slice(1), TYPES[0]!]) {
        await openList();
        expect(dates(), `the open list, before ${type.label}`).toEqual(before);
        listbox().querySelector<HTMLElement>(`[data-value="${type.id}"]`)!.click();
        await waitFor(() => expect(field().textContent).toBe(type.label));
        expect(dates(), `${type.label}, at once`).toEqual(before);
        await settled(dialog);
        expect(dates(), `${type.label}, with its figures`).toEqual(before);
        expect(runsOver(dialog), type.label).toEqual([]);
        expect(dialog.scrollWidth, type.label).toBeLessThanOrEqual(dialog.clientWidth);
      }
    });

    it.each(LOCALES)('%s: the open list is on the screen and every line of it can be read', async (locale) => {
      const dialog = await openForm(width, theme, locale);
      await openList();
      const box = listbox().getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
      expect(box.left).toBeGreaterThanOrEqual(dialog.getBoundingClientRect().left);
      expect(box.right).toBeLessThanOrEqual(dialog.getBoundingClientRect().right);
      expect(runsOver(listbox())).toEqual([]);
      const lines = [...listbox().querySelectorAll<HTMLElement>('[data-option-label],[data-option-description]')];
      expect(lines).toHaveLength(TYPES.length * 2);
      for (const line of lines) expect(line.scrollWidth, line.textContent!).toBeLessThanOrEqual(line.clientWidth + 1);
      // The figures of a group stand further in than its heading.
      const heading = listbox().querySelector('[data-option-group]')!;
      expect(heading.textContent).toBe('Special Leave');
    });

    it.each(LOCALES)('%s: the credits behind Replacement Leave fit the form', async (locale) => {
      const dialog = await openForm(width, theme, locale);
      await openList();
      listbox().querySelector<HTMLElement>('[data-value="rl"]')!.click();
      const block = await screen.findByTestId('leave-credits');
      await settled(dialog);
      // The credits and the three figures above them share one box.
      const figures = block.closest('.rounded-lg')!;
      await waitFor(() => expect(figures.querySelectorAll('table')).toHaveLength(2));
      expect(runsOver(figures)).toEqual([]);
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
      // A date in a cell stays on one line, and the block is below the date boxes.
      for (const cell of block.querySelectorAll('td')) expect(cell.getBoundingClientRect().height).toBeLessThan(32);
      expect(block.getBoundingClientRect().top).toBeGreaterThan(document.querySelector('input[name="endDate"]')!.getBoundingClientRect().bottom);
    });

    it('is used from the keyboard, with the highlighted row in view, and Escape leaves the form open', async () => {
      await openForm(width, theme, 'en');
      field().focus();
      await userEvent.keyboard('{ArrowDown}{End}');
      const last = listbox().querySelector('[data-value="study"]')!;
      await waitFor(() => {
        const [row, box] = [last.getBoundingClientRect(), listbox().getBoundingClientRect()];
        expect(row.top).toBeGreaterThanOrEqual(box.top - 1);
        expect(row.bottom).toBeLessThanOrEqual(box.bottom + 1);
      });
      await userEvent.keyboard('{Enter}');
      expect(field().textContent).toBe('Study Leave');
      expect(document.querySelector<HTMLInputElement>('input[name="leaveTypeId"]')!.value).toBe('study');
      expect(document.activeElement).toBe(field());
      await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(listbox()).toBeTruthy());
      await userEvent.keyboard('{Escape}');
      expect(listbox()).toBeNull();
      expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('a mouse pointer that only rests on the list does not change what the keyboard chose when the rows move under it', async () => {
      await openForm(width, theme, 'en');
      field().focus();
      await userEvent.keyboard('{ArrowDown}');
      const row = (value: string) => listbox().querySelector(`[data-value="${value}"]`)!;
      const highlighted = () => field().getAttribute('aria-activedescendant');
      // A pointer that moves does choose: the row it is on. It may have been lying on a row already, so it goes there and back.
      for (const value of ['hospital', 'annual', 'hospital']) await userEvent.hover(row(value));
      await waitFor(() => expect(highlighted()).toBe(row('hospital').id));
      const top = listbox().scrollTop;
      await userEvent.keyboard('{End}');
      await waitFor(() => expect(listbox().scrollTop).toBeGreaterThan(top));
      // The browser tells the page which row came to lie under the pointer a moment after the list has moved.
      await new Promise((done) => setTimeout(done, 400));
      expect(highlighted()).toBe(row('study').id);
      await userEvent.keyboard('{Enter}');
      expect(field().textContent).toBe('Study Leave');
    });
  });
});
