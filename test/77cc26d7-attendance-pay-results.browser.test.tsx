/**
 * Board 77cc26d7: ATTENDANCE PAYROLL RESULTS, drawn by a real engine (jsdom computes no layout), at 1280, 768 and 375 pixels:
 *   · the list, the dates of one employee and the warning stay inside the page: only a table scrolls sideways, inside its own box;
 *   · a date opens in the side panel and closes again, and nothing behind it moves in any frame on the way; focus returns to the date;
 *   · the question before closing a payroll opens with its warning in it: nothing behind it moves, and it keeps its size;
 *   · the numbers for each Attendance Status come after the page, and nothing below them moves when they or a sentence take their place;
 *   · no words come out of their box in six languages, and every word can be read, in every look, light and dark.
 * The pictures are printed once, for whoever compares them with the approved sketches. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/attendance/payroll-results',
  useSearchParams: () => new URLSearchParams(),
}));

const overtime = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('../app/payroll/process/overtime-not-sent-action', () => ({ checkOvertimeNotSent: overtime.check }));

import '../app/globals.css';
import '../app/action-feedback.css';
import '../app/atelier.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { AttendancePayDates } from '../app/attendance/payroll-results/[employmentId]/dates-table';
import { ConfirmSubmitAfterCheck } from '../app/payroll/[batchId]/confirm-submit-after-check';
import { AttendancePayRemarks, AttendancePayTable } from '../app/attendance/payroll-results/list-table';
import { AttendanceCloseCounts } from '../app/attendance/payroll-results/status-counts';
import { OvertimeNotSent } from '../components/overtime-not-sent';
import { attendancePayDates } from '../lib/attendance-pay-results';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { at, drawnOnce, movedIn, overruns, picture, spills, unreadable } from './helpers/drawn-screen';
import { FACTS, FULL, REFUSED, ROWS, UNDEDUCTED, closeState } from './helpers/attendance-pay-data';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 768, 375] as const;
type Width = (typeof WIDTHS)[number];
const MISSING = [{ companyId: 'c1', company: 'Contoh Foods Manufacturing Sdn Bhd', employees: 2, days: 3, href: '/attendance/payroll-results?show=unsent' }];

/** The room the application's frame leaves: beside the side menu on a desktop, the whole width on a tablet and a phone. */
async function open(width: Width, locale: Locale, children: React.ReactNode, look: UiTheme = 'atelier', dark = false) {
  await page.viewport(width, 800);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.classList.toggle('dark', dark);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <main className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 1280 ? width - 248 : width, padding: width === 375 ? '16px' : '16px 32px', background: 'var(--background)' }}>{children}</main>
      </NextIntlClientProvider>,
    );
  });
  await document.fonts.ready;
}
const Box = ({ children }: { children: React.ReactNode }) => <div data-box="" className="rounded-xl border border-border bg-card pt-4 text-card-foreground">{children}</div>;
const list = <Box><AttendancePayTable rows={ROWS} showCompany /></Box>;
const employee = (result = FULL) => <><AttendancePayRemarks result={result} /><Box><AttendancePayDates name="Nurul Aina binti Contoh" dates={attendancePayDates([result])} facts={FACTS} states={STATES} /></Box></>;
const STATES = new Map([['2026-05-04', closeState({ status: 'pending', days: 1, overtimeRequests: 1, missingClock: 1, waiting: 1 })], ['2026-05-05', closeState({ status: 'closed', days: 1, closed: 1, closedOn: '2026-06-01', leaveChanged: 1 })], ['2026-05-06', closeState({ status: 'unlocked', days: 1, unlocked: 1 })]]);
/** The four numbers below the filters, as the server answers them in the test. */
const numbers = (query = 'month=2026-05') => <div data-numbers=""><AttendanceCloseCounts query={query} hrefs={{ open: '/r?status=open', pending: '/r?status=pending', closed: '/r', unlocked: '/r?status=unlocked' }} status="closed" max={10_000} /><p data-below="">Below the numbers</p></div>;
const answerWith = (body: () => Promise<unknown>) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(await body())));
const answered = async () => { await waitFor(() => expect(document.querySelector('[data-close-counts]')!.getAttribute('data-close-counts')).not.toBe('loading')); };
const main = () => document.querySelector('main')!;
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const dateButton = (iso: string) => document.querySelector<HTMLButtonElement>(`[data-pay-date="${iso}"] button`)!;
/** Nothing but a table, in its own scrolling box, is wider than the page. */
const fits = (inside: Element, width: Width) => {
  expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
  expect([...overruns(inside), ...spills(inside)]).toEqual([]);
};
async function openDate(iso: string) {
  await act(async () => { dateButton(iso).focus(); dateButton(iso).click(); });
  await waitFor(() => expect(panel()).not.toBeNull());
  await act(async () => { await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => undefined))); });
}
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

describe('the list, the dates and the warning', () => {
  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s, %i pixels: everything stays in the page', async (locale, width) => {
    for (const screen of [list, employee(), employee(REFUSED), employee(UNDEDUCTED), <OvertimeNotSent key="w" rows={MISSING} />, <OvertimeNotSent key="f" rows={null} />]) {
      await open(width, locale, screen);
      fits(main(), width);
      cleanup();
    }
  }, 60_000);

  it('on a desktop the whole list is in sight without scrolling sideways', async () => {
    await open(1280, 'en', list);
    const scroller = document.querySelector('[data-pay-table]')!.parentElement!;
    expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth + 1);
  });

  it.each(WIDTHS)('%i pixels: a date opens and closes in the side panel, and nothing behind it moves', async (width) => {
    for (const locale of ['en', 'ta'] as const) {
      await open(width, locale, employee());
      expect(await movedIn(main, () => openDate('2026-05-04'), 8)).toEqual([]);
      const r = at(panel());
      expect([r.left >= 0, r.right <= width + 0.5, r.bottom <= window.innerHeight + 0.5], JSON.stringify(r)).toEqual([true, true, true]);
      fits(panel(), width);
      // The four lines of the date, and the allowance of the month that counts it.
      expect(panel().querySelectorAll('[data-pay-line]')).toHaveLength(5);
      expect(await movedIn(main, async () => {
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(panel()).toBeNull());
      }, 8)).toEqual([]);
      expect(document.activeElement).toBe(dateButton('2026-05-04'));
      cleanup();
    }
  }, 60_000);

  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s, %i pixels: the numbers for each status, or the sentence in their place, move nothing', async (locale, width) => {
    for (const body of [{ counts: { open: 1234, pending: 56, closed: 10000, unlocked: 7 } }, { unknown: 'many' }, { unknown: 'slow' }]) {
      let answer!: (value: unknown) => void;
      answerWith(() => new Promise((resolve) => { answer = resolve; }));
      await open(width, locale, numbers());
      await drawnOnce();
      const places = () => [...document.querySelectorAll('[data-close-count], [data-below]')].map((one) => at(one).toJSON());
      const before = places();
      expect(before).toHaveLength(5);
      await act(async () => { answer(body); });
      await answered();
      await drawnOnce();
      expect(places()).toEqual(before);
      fits(main(), width);
      cleanup();
    }
  }, 60_000);

  it.each(WIDTHS)('%i pixels: Close asks with the warning in the question, and nothing behind it moves', async (width) => {
    const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    const close = () => document.querySelector<HTMLButtonElement>('[data-close] button')!;
    for (const locale of ['en', 'ta'] as const) {
      const words = RAW[locale].payroll.batch;
      overtime.check.mockImplementation(() => new Promise((answer) => { setTimeout(() => answer(MISSING), 200); }));
      await open(width, locale, <div data-close=""><p>Before the button</p><form><ConfirmSubmitAfterCheck overtimeOf={{ companyId: 'c1', payPeriod: '2026-05' }} title={words.closeBatch} description={words.closeBlockedRecalc} confirmLabel={words.closeConfirmYes} cancelLabel={words.closeConfirmNo}>{words.closeBatch}</ConfirmSubmitAfterCheck></form><p>After the button</p></div>);
      const size = { width: at(close()).width, height: at(close()).height };
      expect(await movedIn(main, async () => {
        await act(async () => { close().focus(); close().click(); });
        expect({ width: at(close()).width, height: at(close()).height }).toEqual(size);
        await waitFor(() => expect(question()).not.toBeNull());
      }, 2)).toEqual([]);
      await act(async () => { await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => undefined))); });
      const r = at(question());
      expect([r.left >= 0, r.right <= width + 0.5, r.top >= 0, r.bottom <= window.innerHeight + 0.5], JSON.stringify(r)).toEqual([true, true, true, true]);
      expect(question().querySelector('[data-overtime-not-sent="1"]')).not.toBeNull();
      fits(question(), width);
      await act(async () => { await new Promise((go) => { setTimeout(go, 300); }); });
      expect(at(question()).toJSON()).toEqual(r.toJSON());
      if (locale === 'en' && width !== 768) await picture('77cc26d7', `close-${width}`, question());
      cleanup();
    }
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => [false, true].map((dark) => [look, dark] as const)))('%s, dark %s: every word can be read', async (look, dark) => {
    answerWith(async () => ({ counts: { open: 1234, pending: 56, closed: 10000, unlocked: 7 } }));
    for (const screen of [list, employee(REFUSED), <OvertimeNotSent key="w" rows={MISSING} />, numbers()]) {
      await open(1280, 'en', screen, look, dark);
      await drawnOnce();
      expect(unreadable(main())).toEqual([]);
      cleanup();
    }
    await open(1280, 'en', employee(), look, dark);
    await openDate('2026-05-04');
    await drawnOnce();
    expect(unreadable(panel())).toEqual([]);
  }, 60_000);

  it('pictures, for whoever compares them with the approved ones', async () => {
    const framed = () => document.querySelector<HTMLElement>('[data-picture]')!;
    for (const [name, width, locale] of [['list', 1280, 'en'], ['list-375', 375, 'en'], ['list-ta', 768, 'ta']] as const) {
      answerWith(async () => ({ counts: { open: 1, pending: 1, closed: 1, unlocked: 1 } }));
      await open(width, locale, <div data-picture="" className="space-y-2">{numbers()}{list}</div>);
      await answered();
      await picture('77cc26d7', name, framed());
      cleanup();
    }
    for (const [name, width] of [['date', 1280], ['date-375', 375]] as const) {
      await open(width, 'en', <div data-picture="" className="space-y-6">{employee()}</div>);
      await picture('77cc26d7', name.replace('date', 'dates'), framed());
      await openDate('2026-05-04');
      await picture('77cc26d7', name, panel());
      cleanup();
    }
    await open(1280, 'en', <OvertimeNotSent rows={MISSING} />);
    await picture('77cc26d7', 'warning', document.querySelector<HTMLElement>('[data-overtime-not-sent]')!);
  }, 60_000);
});
