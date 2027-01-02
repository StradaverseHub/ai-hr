/** Board 77cc26d7 — THROWAWAY: pictures of step 2's windows at 1280 and 390 pixels, to put beside the approved sketch: the check, the closing with its
 * waiting, stopped and refused states, the unlock and the history. The setup is that of 77cc26d7-attendance-pay-results.browser.test.tsx. Never merged. */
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
const WIDTHS = [1280, 390] as const;
type Width = (typeof WIDTHS)[number] | 768;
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
        <main className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 768 ? width - 248 : width, padding: width === 390 ? '16px' : '16px 32px', background: 'var(--background)' }}>{children}</main>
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


import { UnlockAttendanceButton } from '../app/attendance/payroll-results/[employmentId]/unlock-button';

const reply = (answers: Record<string, unknown>) => vi.stubGlobal('fetch', vi.fn(async (url: string) => {
  const path = url.replace('/attendance/payroll-results/', ''), group = /group=(clock|waiting)/.exec(path)?.[1] as keyof typeof PEOPLE | undefined;
  return Response.json(path.startsWith('history') ? { entries: answers.history ?? HISTORY } : group ? { rows: PEOPLE[group], next: null } : path.startsWith('checks') ? answers.check ?? FOUND : answers.close ?? done);
}));
const shot = async (name: string, width: Width, of: HTMLElement) => { await drawnOnce(); await picture('77cc26d7', `${name}-${width}`, of); cleanup(); };
/** The window of Close Attendance at the view that is asked for. */
async function window_(width: Width, answers: Record<string, unknown>, view_: string, more?: () => Promise<void>, locale: Locale = 'en') {
  closing.startAttendanceCheckAction.mockResolvedValue(answers.start ?? { ok: true, jobId: CHECK });
  closing.closeAttendanceAction.mockResolvedValue(answers.closing ?? { ok: true, jobId: CLOSE });
  closing.stopAttendanceCloseAction.mockResolvedValue({ ok: true });
  reply(answers);
  await open(width, locale, ticked);
  await press(document.querySelector('main button[aria-haspopup="dialog"]')!);
  if (['checking', 'checked', 'refused'].includes(view_)) await until(view_);
  else { await until('checked'); await press(last('button')); await until(view_); }
  await more?.();
}
const people = (line: 'waiting' | 'clock') => async () => {
  await press(closeWindow().querySelector(`[data-close-line="${line}"] button`)!);
  await waitFor(() => expect(closeWindow().querySelector('[data-close-person]')).not.toBeNull());
  if (line === 'clock') for (const field of closeWindow().querySelectorAll('[data-close-person] input')) await act(async () => { fireEvent.change(field, { target: { value: 'The gate was open' } }); });
};
const ENDED = (state: string, ref?: string) => ({ ...done, names: [], job: job({ id: CLOSE, state, counters: { employees: 42, closed: 12 }, errors: ref ? [{ ref }] : [], error: ref ? 'fictional' : null }) });
const RUNNING_CHECK = { ...FOUND, job: job({ state: 'running', phase: 'checking', stepsDone: 2, stepsTotal: 4, counters: { employees: 44 } }) };
const WINDOWS: readonly (readonly [string, Record<string, unknown>, string, (() => Promise<void>)?])[] = [
  ['check-1-running', { check: RUNNING_CHECK }, 'checking'],
  ['check-2-result', {}, 'checked'],
  ['check-3-requests', {}, 'checked', people('waiting')],
  ['check-4-remarks', {}, 'checked', people('clock')],
  ['check-5-nobody', { check: { ...FOUND, job: job({ counters: { employees: 3, days: 90, ready: 0, missingClock: 0, open: 3, waiting: 3, closed: 0 } }) } }, 'checked'],
  ['check-6-refused', { start: { ok: false, code: 'permission', dates: [] } }, 'refused'],
  ['check-7-no-background-service', { check: { ...FOUND, worker: 'unavailable', job: job({ state: 'queued', counters: {} }) } }, 'checking', async () => { await waitFor(() => expect(closeWindow().querySelector('[role="alert"]')).not.toBeNull()); }],
  ['closing-1-behind-another', { close: { ...STORING, behind: true } }, 'closing'],
  ['closing-2-storing', { close: STORING }, 'closing'],
  ['closing-3-result', {}, 'ended'],
  ['closing-4-stopped', { close: ENDED('cancelled') }, 'ended'],
  ['closing-5-gave-up-waiting', { close: ENDED('failed', 'wait_ended') }, 'ended'],
];
describe('pictures of the windows', () => {
  it.each(WINDOWS.flatMap((one) => WIDTHS.map((width) => [one[0], width, one] as const)))('%s, %i pixels', async (name, width, [, answers, view_, more]) => {
    await window_(width, answers, view_, more);
    await shot(name, width, closeWindow());
  }, 60_000);

  it.each(['ta', 'ms'] as const)('%s: the result', async (locale) => {
    for (const width of WIDTHS) {
      await window_(width, {}, 'checked', undefined, locale);
      await shot(`check-2-result-${locale}`, width, closeWindow());
    }
  }, 60_000);

  it.each(['en', 'ta'] as const)('%s: the line of the ticks, before and after a tick', async (locale) => {
    for (const width of [768, 390] as const) for (const after of [false, true]) {
      reply({});
      await open(width, locale, ticked);
      if (after) await act(async () => { document.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.click(); });
      await shot(`ticks-${locale}-${after ? 'after' : 'before'}`, width, document.querySelector<HTMLElement>('[data-box]')!);
    }
  }, 60_000);

  it.each(WIDTHS)('%i pixels: unlock and history', async (width) => {
    const reason = async () => { const field = closeWindow().querySelector('textarea')!; await act(async () => { fireEvent.change(field, { target: { value: 'Clock out was recorded by the wrong device' } }); }); };
    reply({});
    await open(width, 'en', ticked);
    await act(async () => { document.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.click(); });
    await press(document.querySelector('[data-close-ticks] button[aria-haspopup="dialog"]')!);
    await reason();
    await shot('unlock-1-ticked', width, closeWindow());
    const one = <Box><UnlockAttendanceButton person={{ id: 'e1', name: 'Nurul Aina binti Contoh', code: 'FIC-0001' }} closed={['2026-05-04', '2026-05-05', '2026-05-06']} /></Box>;
    for (const [name, answer] of [['unlock-2-employee', null], ['unlock-3-done', { ok: true, employees: 1, days: 3, allowances: 0, nothingToUnlock: 0 }], ['unlock-4-payroll-closed', { ok: false, code: 'payroll_closed', dates: ['2026-05-04', '2026-05-05'] }]] as const) {
      closing.unlockAttendanceAction.mockResolvedValue(answer);
      await open(width, 'en', one);
      await press(document.querySelector('main button[aria-haspopup="dialog"]')!);
      await waitFor(() => expect(closeWindow()).not.toBeNull());
      await reason();
      if (answer) { await press(last('button')); await waitFor(() => expect(closeWindow().querySelector(`[data-unlock-form="${answer.ok ? 'done' : 'refused'}"]`)).not.toBeNull()); }
      await shot(name, width, closeWindow());
    }
    await open(width, 'en', employee());
    await openDate('2026-05-05');
    await waitFor(() => expect(panel().querySelector('[data-close-history="4"]')).not.toBeNull());
    await page.viewport(width, 1_000);
    await drawnOnce();
    panel().querySelector('[data-close-history]')!.scrollIntoView({ block: 'start' });
    await shot('history-panel', width, panel());
  }, 60_000);
});
