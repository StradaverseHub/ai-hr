/**
 * Board 77cc26d7: ATTENDANCE PAYROLL RESULTS, drawn by a real engine (jsdom computes no layout), at 1280, 768 and 375 pixels:
 *   · the list, the dates of one employee and the warning stay inside the page: only a table scrolls sideways, inside its own box;
 *   · a date opens in the side panel and closes again, and nothing behind it moves in any frame on the way; focus returns to the date;
 *   · the question before closing a payroll opens with its warning in it: nothing behind it moves, and it keeps its size;
 *   · the numbers for each Attendance Status come after the page, and nothing below them moves when they or a sentence take their place;
 *   · the window of Close Attendance keeps one size, and its lines their place, from the check to the result; ticking employees moves nothing;
 *   · no words come out of their box in six languages, and every word can be read, in every look, light and dark.
 * The pictures are printed once, for whoever compares them with the approved sketches. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/attendance/payroll-results',
  useSearchParams: () => new URLSearchParams(),
}));

const overtime = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('../app/payroll/process/overtime-not-sent-action', () => ({ checkOvertimeNotSent: overtime.check }));
const closing = vi.hoisted(() => ({ startAttendanceCheckAction: vi.fn(), closeAttendanceAction: vi.fn(), stopAttendanceCloseAction: vi.fn(), unlockAttendanceAction: vi.fn() }));
vi.mock('../app/attendance/payroll-results/close-actions', () => closing);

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
import { CloseAttendanceButton, CloseTicksBar } from '../app/attendance/payroll-results/close-ticks';
import { AttendanceClosing } from '../app/attendance/payroll-results/closing';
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

/** The room the application's frame leaves: beside the side menu on a desktop and a tablet, the whole width on a phone. */
async function open(width: Width, locale: Locale, children: React.ReactNode, look: UiTheme = 'atelier', dark = false) {
  await page.viewport(width, 800);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.classList.toggle('dark', dark);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <main className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 768 ? width - 248 : width, padding: width === 375 ? '16px' : '16px 32px', background: 'var(--background)' }}>{children}</main>
      </NextIntlClientProvider>,
    );
  });
  await document.fonts.ready;
}
const Box = ({ children }: { children: React.ReactNode }) => <div data-box="" className="rounded-xl border border-border bg-card pt-4 text-card-foreground">{children}</div>;
const list = <Box><AttendancePayTable rows={ROWS} showCompany /></Box>;
const employee = (result = FULL) => <><AttendancePayRemarks result={result} /><Box><AttendancePayDates employmentId="e1" name="Nurul Aina binti Contoh" dates={attendancePayDates([result])} facts={FACTS} states={STATES} mayUnlock /></Box></>;
const STATES = new Map([['2026-05-04', closeState({ status: 'pending', days: 1, overtimeRequests: 1, missingClock: 1, waiting: 1 })], ['2026-05-05', closeState({ status: 'closed', days: 1, closed: 1, closedOn: '2026-06-01', leaveChanged: 1 })], ['2026-05-06', closeState({ status: 'unlocked', days: 1, unlocked: 1 })]]);
/** The four numbers below the filters, as the server answers them in the test. */
const numbers = (query = 'month=2026-05') => <div data-numbers=""><AttendanceCloseCounts query={query} hrefs={{ open: '/r?status=open', pending: '/r?status=pending', closed: '/r', unlocked: '/r?status=unlocked' }} status="closed" max={10_000} /><p data-below="">Below the numbers</p></div>;
const answerWith = (body: () => Promise<unknown>) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(await body())));
const answered = async () => { await waitFor(() => expect(document.querySelector('[data-close-counts]')!.getAttribute('data-close-counts')).not.toBe('loading')); };
/** The list for who may close and unlock: boxes, the line above the table and the main button. */
const ticked = <Box><AttendanceClosing scope={{ search: { month: '2026-05' }, total: { count: 44, capped: false }, period: { from: '2026-04-26', to: '2026-05-25' }, mayClose: true, mayUnlock: true, notIncluded: ['Contoh Foods Manufacturing Sdn Bhd'] }}>
  <div className="flex justify-end px-4 pb-2"><CloseAttendanceButton /></div><CloseTicksBar /><AttendancePayTable rows={ROWS.map((row) => ({ ...row, tick: true }))} showCompany ticks /></AttendanceClosing></Box>;
/** What the server answers about a check and a closing, by the part of the address; the next answer can be given later. */
const CHECK = '11111111-1111-4111-8111-111111111111', CLOSE = '22222222-2222-4222-8222-222222222222', RANGE = { from: '2026-04-26', to: '2026-05-25' };
const job = (over: Record<string, unknown>) => ({ id: CHECK, kind: 'attendance_close_check', state: 'completed', phase: null, stepsDone: 0, stepsTotal: 0, counters: {}, result: null, error: null, errors: [], cancelRequested: false, ...over });
const FOUND = { job: job({ counters: { employees: 44, days: 1320, ready: 41, missingClock: 1, open: 2, waiting: 1, closed: 0 } }), range: RANGE, worker: 'ready' };
const PEOPLE = { clock: [{ employmentId: 'e2', companyId: 'c1', name: 'Muhammad Hafizuddin bin Abdul Rahman Contoh', employeeCode: 'FIC-0002', openItems: [{ kind: 'missing_clock', date: '2026-05-07', side: 'out' }, { kind: 'missing_clock', date: '2026-05-08', side: 'in' }] }],
  waiting: [{ employmentId: 'e1', companyId: 'c1', name: 'Nurul Aina binti Contoh', employeeCode: 'FIC-0001', openItems: [{ kind: 'request_waiting', date: '2026-05-06', overtime: true }, { kind: 'offline_waiting', date: '2026-05-12' }, { kind: 'no_figure', date: '2026-05-13', reason: 'leaveUnknown' }] }] } as const;
const done = { ...FOUND, behind: false, checkId: CHECK, names: [{ employmentId: 'e3', name: 'Letchumanan a/l Subramaniam Contoh', employeeCode: null }, { employmentId: 'e4', name: 'Siti Contoh', employeeCode: 'FIC-0004' }],
  job: job({ id: CLOSE, result: { checkId: CHECK, employees: 40, already: 1, days: 1200, allowances: 0, allowancesLeft: 2, open: 3, failed: 0, changed: [{ employmentId: 'e3', reason: 'attendance', dates: ['2026-05-04'] }, { employmentId: 'e4', reason: 'setting', dates: ['2026-05-04', '2026-05-05', '2026-05-06'] }] } }) };
const HISTORY = [{ kind: 'closed', at: '2026-05-26T02:00:00Z', by: 'Fictional HR', revision: 1, missingClock: 'out', remark: 'The gate was open and the terminal was being repaired', changes: null }, { kind: 'unlocked', at: '2026-05-27T02:00:00Z', by: 'Fictional Admin', revision: 1, reason: 'Overtime was approved late' },
  { kind: 'leave_changed', at: '2026-05-27T03:00:00Z', by: 'Fictional HR', revision: 1, action: 'approval', leave: { name: 'Annual Leave', i18n: null }, replacedBy: null }, { kind: 'closed', at: '2026-05-28T02:00:00Z', by: 'Fictional HR', revision: 2, missingClock: null, remark: null, changes: [{ kind: 'overtime', from: '2.00', to: '3.00' }] }];
/** `check` and `close`: the first answer; the following ones are the finished job, as soon as `finish` was called. */
function server(check: unknown = FOUND, close: unknown = done) {
  let finish!: () => void;
  const finished = new Promise<void>((go) => { finish = go; });
  closing.startAttendanceCheckAction.mockResolvedValue({ ok: true, jobId: CHECK });
  closing.closeAttendanceAction.mockResolvedValue({ ok: true, jobId: CLOSE });
  closing.stopAttendanceCloseAction.mockResolvedValue({ ok: true });
  const seen = new Set<string>(), first = (path: string, value: unknown, last: unknown) => { if (seen.has(path)) return finished.then(() => last); seen.add(path); return Promise.resolve(value); };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = url.replace('/attendance/payroll-results/', ''), group = /group=(clock|waiting)/.exec(path)?.[1] as keyof typeof PEOPLE | undefined;
    return Response.json(path.startsWith('history') ? { entries: HISTORY } : group ? { rows: PEOPLE[group], next: null } : path.startsWith('checks') ? await first('check', check, FOUND) : await first('close', close, done));
  }));
  return finish;
}
const WAITING = { ...FOUND, job: job({ state: 'queued' }), range: null }, STORING = { ...done, job: job({ id: CLOSE, state: 'running', phase: 'storing', stepsDone: 3, stepsTotal: 9, counters: { employees: 42, closed: 12 } }) };
const closeWindow = () => document.querySelector<HTMLElement>('dialog[open]')!, view = () => closeWindow().querySelector('[data-close-window]')!.getAttribute('data-close-window');
const until = (wanted: string) => waitFor(() => expect(view()).toBe(wanted), { timeout: 10_000 });
const press = async (button: Element) => { await act(async () => { (button as HTMLElement).focus(); (button as HTMLElement).click(); }); };
const last = (selector: string) => [...closeWindow().querySelectorAll(selector)].at(-1)!;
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
    for (const screen of [list, ticked, employee(), employee(REFUSED), employee(UNDEDUCTED), <OvertimeNotSent key="w" rows={MISSING} />, <OvertimeNotSent key="f" rows={null} />]) {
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

  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s, %i pixels: the window of Close Attendance keeps its size and its lines from the check to the result', async (locale, width) => {
    const finish = server(WAITING, STORING);
    await open(width, locale, ticked);
    const button = document.querySelector('main button[aria-haspopup="dialog"]')!;
    expect(await movedIn(main, async () => { await press(button); await waitFor(() => expect(closeWindow()).not.toBeNull()); }, 2)).toEqual([]);
    await until('checking');
    const frame = () => at(closeWindow()).toJSON(), lines = () => [...closeWindow().querySelectorAll('[data-close-line]')].map((one) => at(one).toJSON());
    const size = frame(), five = lines();
    const r = at(closeWindow());
    expect([r.left >= 0, r.right <= width + 0.5, r.top >= 0, r.bottom <= window.innerHeight + 0.5], JSON.stringify(r)).toEqual([true, true, true, true]);
    expect(five).toHaveLength(5);
    const looks = async () => { await drawnOnce(); expect(frame()).toEqual(size); fits(closeWindow(), width); };
    await looks();
    await act(async () => { finish(); });
    await until('checked');
    await looks();
    expect(lines()).toEqual(five);
    // On a desktop the whole result is in sight, with its sentences. The text takes the Tab key, to be scrolled, and its frame stays inside it.
    const body = closeWindow().querySelector<HTMLElement>('[data-close-window] > [role="group"]')!;
    if (width === 1280) expect(at(body).bottom - at(body.lastElementChild!).bottom, 'room left below the result').toBeGreaterThanOrEqual(8);
    expect(getComputedStyle(body).outlineOffset).toBe('-2px');
    // A title that takes the focus so that it is read out shows no frame.
    const quiet = (tag: string) => { expect(document.activeElement?.tagName).toBe(tag); expect(closeWindow().contains(document.activeElement)).toBe(true); expect(getComputedStyle(document.activeElement!).outlineStyle).toBe('none'); };
    for (const line of ['waiting', 'clock']) {
      await press(closeWindow().querySelector(`[data-close-line="${line}"] button`)!);
      await waitFor(() => expect(closeWindow().querySelector('[data-close-person]')).not.toBeNull());
      await looks();
      quiet('H3');
      if (line === 'waiting') await press(closeWindow().querySelector('[data-close-group] button')!);
    }
    // Every missing clocking gets a remark: the button counts one more employee and the window stays as it is.
    for (const field of closeWindow().querySelectorAll('[data-close-person] input')) await act(async () => { fireEvent.change(field, { target: { value: 'The gate was open' } }); });
    await looks();
    await press(last('button'));
    await waitFor(() => expect(['closing', 'ended']).toContain(view()));
    await looks();
    expect(closing.closeAttendanceAction).toHaveBeenLastCalledWith(expect.objectContaining({ checkId: CHECK, accept: [expect.objectContaining({ date: '2026-05-07' }), expect.objectContaining({ date: '2026-05-08' })] }));
    await until('ended');
    await looks();
    quiet('H2');
  }, 60_000);

  it.each(WIDTHS)('%i pixels: Escape with a remark asks before it is lost, as often as it is pressed, and the focus comes back', async (width) => {
    const question = () => document.querySelector<HTMLDialogElement>('dialog[data-discard-remarks]')!, field = () => closeWindow().querySelector<HTMLInputElement>('[data-close-person] input')!;
    const escape = async () => { await userEvent.keyboard('{Escape}'); await drawnOnce(); };
    for (const locale of ['en', 'ta'] as const) {
      server();
      await open(width, locale, ticked);
      const button = document.querySelector('main button[aria-haspopup="dialog"]')!;
      await press(button);
      await until('checked');
      await press(closeWindow().querySelector('[data-close-line="clock"] button')!);
      await waitFor(() => expect(field()).not.toBeNull());
      await act(async () => { field().focus(); fireEvent.change(field(), { target: { value: 'The gate was open' } }); });
      for (let round = 0; round < 3; round++) {
        await escape();
        await waitFor(() => expect(question().open).toBe(true));
        expect(question().contains(document.activeElement)).toBe(true);
        expect(document.activeElement).toBe(question().querySelector('button'));
        fits(question(), width);
        await escape();
        await waitFor(() => expect(question().open).toBe(false));
        expect(view()).toBe('checked');
        expect(field().value).toBe('The gate was open');
        expect(closeWindow().contains(document.activeElement)).toBe(true);
      }
      await escape();
      await waitFor(() => expect(question().open).toBe(true));
      if (locale === 'en' && width !== 768) await picture('77cc26d7', `discard-remarks-${width}`, question());
      await press(question().querySelectorAll('button')[1]!);
      await waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull());
      expect(document.activeElement).toBe(button);
      cleanup();
    }
  }, 60_000);

  it.each(WIDTHS)('%i pixels: ticking employees and the window of Unlock Attendance move nothing behind them', async (width) => {
    for (const locale of LOCALES) {
      await open(width, locale, ticked);
      const boxes = () => [...document.querySelectorAll<HTMLInputElement>('main input[type="checkbox"]')], table = () => document.querySelector('[data-pay-table]')!;
      const before = at(table()).toJSON();
      await act(async () => { boxes()[0]!.click(); });
      expect(boxes().every((one) => one.checked)).toBe(true);
      await drawnOnce();
      expect(at(table()).toJSON()).toEqual(before);
      // Clear and Unlock Attendance go to the next line together.
      const [clear, unlock] = [...document.querySelectorAll('[data-close-ticks] button')].map((one) => at(one));
      expect(Math.abs(clear!.top + clear!.bottom - unlock!.top - unlock!.bottom) / 2, `${locale}: Clear and Unlock Attendance on one line`).toBeLessThanOrEqual(1);
      expect(clear!.right, locale).toBeLessThan(unlock!.left);
      fits(main(), width);
      expect(await movedIn(main, async () => { await press(document.querySelector('[data-close-ticks] button[aria-haspopup="dialog"]')!); await waitFor(() => expect(closeWindow()).not.toBeNull()); }, 2)).toEqual([]);
      const r = at(closeWindow());
      expect([r.left >= 0, r.right <= width + 0.5, r.top >= 0, r.bottom <= window.innerHeight + 0.5], JSON.stringify(r)).toEqual([true, true, true, true]);
      fits(closeWindow(), width);
      cleanup();
    }
  }, 60_000);

  it.each(WIDTHS)('%i pixels: the history of a date comes into the place kept for it', async (width) => {
    for (const locale of ['en', 'ta'] as const) {
      server();
      await open(width, locale, employee());
      await openDate('2026-05-05');
      await waitFor(() => expect(panel().querySelector('[data-close-history="4"]')).not.toBeNull());
      fits(panel(), width);
      expect(panel().querySelector('[data-close-unlock]')).not.toBeNull();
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
    for (const screen of [list, ticked, employee(REFUSED), <OvertimeNotSent key="w" rows={MISSING} />, numbers()]) {
      await open(1280, 'en', screen, look, dark);
      await drawnOnce();
      expect(unreadable(main())).toEqual([]);
      cleanup();
    }
    await open(1280, 'en', employee(), look, dark);
    await openDate('2026-05-04');
    await drawnOnce();
    expect(unreadable(panel())).toEqual([]);
    cleanup();
    server();
    await open(1280, 'en', ticked, look, dark);
    await press(document.querySelector('main button[aria-haspopup="dialog"]')!);
    await until('checked');
    await drawnOnce();
    expect(unreadable(closeWindow())).toEqual([]);
    await press(closeWindow().querySelector('[data-close-line="clock"] button')!);
    await waitFor(() => expect(closeWindow().querySelector('[data-close-person]')).not.toBeNull());
    await drawnOnce();
    expect(unreadable(closeWindow())).toEqual([]);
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
    // Step 2: the window of Close Attendance from the check to the result, Unlock Attendance, and the history of a date.
    for (const width of [1280, 375] as const) {
      const finish = server(WAITING, STORING), shot = async (name: string, of = closeWindow()) => { await drawnOnce(); await picture('77cc26d7', `${name}-${width}`, of); };
      await open(width, 'en', <div data-picture="">{ticked}</div>);
      await shot('ticks', framed());
      await press(document.querySelector('main button[aria-haspopup="dialog"]')!);
      await until('checking');
      await shot('close-1-checking');
      await act(async () => { finish(); });
      await until('checked');
      await shot('close-2-checked');
      await press(closeWindow().querySelector('[data-close-line="waiting"] button')!);
      await waitFor(() => expect(closeWindow().querySelector('[data-close-person]')).not.toBeNull());
      await shot('close-3-requests');
      await press(closeWindow().querySelector('[data-close-group] button')!);
      await press(closeWindow().querySelector('[data-close-line="clock"] button')!);
      await waitFor(() => expect(closeWindow().querySelector('[data-close-person]')).not.toBeNull());
      for (const field of closeWindow().querySelectorAll('[data-close-person] input')) await act(async () => { fireEvent.change(field, { target: { value: 'The gate was open' } }); });
      await shot('close-4-remarks');
      await press(last('button'));
      await until('ended');
      await shot('close-5-result');
      cleanup();
      await open(width, 'en', ticked);
      await act(async () => { document.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.click(); });
      await press(document.querySelector('[data-close-ticks] button[aria-haspopup="dialog"]')!);
      await shot('unlock');
      cleanup();
      server();
      await open(width, 'en', employee());
      await openDate('2026-05-05');
      await waitFor(() => expect(panel().querySelector('[data-close-history="4"]')).not.toBeNull());
      await shot('history', panel());
      cleanup();
    }
    await open(1280, 'en', <OvertimeNotSent rows={MISSING} />);
    await picture('77cc26d7', 'warning', document.querySelector<HTMLElement>('[data-overtime-not-sent]')!);
    // Two widths of eight pictures of step 2, and the closing waits for its next look at the job.
  }, 120_000);
});
