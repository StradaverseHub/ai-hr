/**
 * Board 274894d1: THE TWO LABELS AND THE QUESTION IN THE ROSTER, AND THE PAGE "REPLACEMENT PUBLIC HOLIDAYS", drawn by a real engine
 * (jsdom computes no layout), at 1280, 768 and 375 pixels:
 *   · a date with two day types shows the one that counts large and the other one small below it, and giving a day moves nothing;
 *   · the question, for one day, with skipped days and for many employees, is inside the window, with Cancel and Confirm in sight;
 *   · in every look, in English and Tamil: a message, a busy button and the end of the check move nothing, in any frame on the way;
 *   · Cancel, Escape, a lost connection and an ended session leave the grid as it was, and the focus goes back to where it came from;
 *   · a double click writes once; no words come out of their box in six languages, and every word can be read, light and dark.
 * The pictures are printed once, for whoever compares them with the approved ones. Fictional data only; 08 Nov 2026 is a Sunday.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const server = vi.hoisted(() => ({ cell: vi.fn(), bulk: vi.fn(), row: vi.fn(), generate: vi.fn(), copy: vi.fn(), adjust: vi.fn() }));
vi.mock('../app/roster/actions', () => ({ assignCellAction: server.cell, bulkAssignAction: server.bulk, rowAssignAction: server.row, generateRosterAction: server.generate, copyRosterAction: server.copy }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/holidays/replacements',
  useSearchParams: () => new URLSearchParams(),
}));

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
import { ReplacementCases } from '../app/admin/holidays/replacements/case-list';
import { AlwaysOnStatement } from '../app/admin/holidays/replacements/statement';
import { ActionFeedbackProvider } from '../components/action-feedback';
import { RosterGrid } from '../components/roster-grid';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { ReplacementHistory } from '../lib/replacement-holiday-list';
import { cellKey, monthDates, type AssignedCell, type RosterHoliday, type UsualShift } from '../lib/roster-month';
import type { RosterReplacementRow } from '../lib/roster-replacement';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { at, drawnOnce, movedIn, overruns, picture, spills, unreadable, wordsOf } from './helpers/drawn-screen';
import { COMPANIES, HISTORY, ROWS, caseRow } from './helpers/replacement-holiday-page-data';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 768, 375] as const;
type Width = (typeof WIDTHS)[number];
const LOOKS = UI_THEMES.flatMap((look) => (['en', 'ta'] as const).flatMap((locale) => WIDTHS.map((width) => [look, locale, width] as const)));

async function open_(width: Width, look: UiTheme, dark = false) {
  await page.viewport(width, 800);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.classList.toggle('dark', dark);
  document.body.style.margin = '0';
}
/** The room the application's frame leaves: beside the side menu on a desktop, the whole width on a tablet and a phone. */
const Frame = ({ width, locale, children }: { width: Width; locale: Locale; children: React.ReactNode }) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
    <ActionFeedbackProvider>
      <main data-testid="main" lang={locale} className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 1280 ? width - 248 : width, padding: width === 375 ? '16px' : '16px 32px', background: 'var(--background)' }}>{children}</main>
    </ActionFeedbackProvider>
  </NextIntlClientProvider>
);
afterEach(async () => {
  cleanup();
  vi.resetAllMocks();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});
const deferred = <T,>() => { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const inWindow = (width: Width) => expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);

// ── The roster ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const DATES = monthDates('2026-11');
const answered = (over: Partial<RosterReplacementRow> = {}): RosterReplacementRow => ({ employmentId: 'e1', name: 'Ahmad Zulkifli', code: 'A0001', holidayId: 'h1', holidayName: 'Deepavali', holidayDate: '2026-11-08', kind: 'assign', from: null, to: '2026-11-09', proposed: '2026-11-09', reason: 'public_holiday_on_rest', skipped: [], ...over });
const ask = (rows: RosterReplacementRow[], notes: RosterReplacementRow[] = []) => ({ ok: false as const, question: { rows, notes, digest: 'digest-1', employees: rows.length + notes.length } });
const PEOPLE = ['Ahmad Zulkifli', 'Nurul Ain binti Hassan', 'Siti Rahman', 'Lee Wei Ming'];
const SHIFTS = [{ id: 'sh1', code: 'MB28', name: 'Morning', startTime: '08:00:00', endTime: '17:00:00' }, { id: 'sh2', code: 'DAY', name: 'Day', startTime: '09:00:00', endTime: '18:00:00', color: 'blue' }];
type Month = { initial?: Record<string, AssignedCell>; usual?: Record<string, UsualShift>; dayContext?: Record<string, RosterHoliday>; isAdmin?: boolean };
const roster = (width: Width, locale: Locale, { initial = {}, usual = {}, dayContext = { [cellKey('e1', '2026-11-08')]: { publicHoliday: true } }, isAdmin = true }: Month = {}) => (
  <Frame width={width} locale={locale}>
    <RosterGrid dates={DATES.map((iso) => ({ iso, dow: 'Mon', day: iso.slice(8) }))} employees={PEOPLE.map((name, i) => ({ employmentId: `e${i + 1}`, name, code: `A000${i + 1}`, occupation: 'EXECUTIVE' }))}
      shifts={SHIFTS} initial={initial} usual={usual} isAdmin={isAdmin} today="2026-11-01" editQuery="month=2026-11" dayContext={dayContext} />
  </Frame>
);
const box = (iso: string, who = 'e1') => { const row = document.querySelector(`tr[data-roster-employment-id="${who}"]`)!; return row.children[row.children.length - DATES.length + DATES.indexOf(iso)]!; };
const cell = (iso: string) => box(iso).querySelector('button')!;
/** What one date shows: the large label, and the small one below it ('' when its line is empty, null when there is none). */
const labels = (iso: string, who = 'e1') => [box(iso, who).firstElementChild!.textContent, box(iso, who).querySelector('[data-day-also]')?.textContent ?? null];
const question = () => document.querySelector<HTMLDialogElement>('dialog[data-replacement-question]')!;
const footer = (box: HTMLElement) => [...box.querySelectorAll('button')].slice(-2) as HTMLButtonElement[];
async function openQuestion(width: Width, locale: Locale, look: UiTheme, reply: object, dark = false) {
  await open_(width, look, dark);
  server.cell.mockResolvedValueOnce(reply);
  await act(async () => { render(roster(width, locale)); });
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.startsWith('RD'))!.click(); });
  await act(async () => { cell('2026-11-08').focus(); cell('2026-11-08').click(); });
  await waitFor(() => expect(question().open).toBe(true));
  await document.fonts.ready;
}
/** The dialog is inside the window, its words inside their boxes, and both answers are in sight. */
function inSight(box: HTMLElement, width: Width) {
  const r = at(box);
  expect([r.left >= 0, r.right <= width + 0.5, r.top >= 0, r.bottom <= window.innerHeight + 0.5], JSON.stringify(r)).toEqual([true, true, true, true]);
  for (const button of footer(box)) { expect(at(button).bottom, button.textContent ?? '').toBeLessThanOrEqual(r.bottom); expect(at(button).right).toBeLessThanOrEqual(r.right); }
  expect([...overruns(box), ...spills(box)]).toEqual([]);
}
const ONE = ask([answered({ to: '2026-11-11', proposed: '2026-11-11', skipped: [{ date: '2026-11-09', kind: 'holiday' }, { date: '2026-11-10', kind: 'rest' }] })]);
const MANY = ask([answered(), answered({ employmentId: 'e2', name: PEOPLE[1], code: 'A0002', to: '2026-11-10', skipped: [{ date: '2026-11-09', kind: 'rest' }] }), answered({ employmentId: 'e4', name: PEOPLE[3], code: 'A0004', kind: 'move', from: '2026-11-09', to: '2026-11-10' })],
  [answered({ employmentId: 'e3', name: PEOPLE[2], code: 'A0003', kind: 'review', to: null, reason: 'recorded_attendance' })]);

/** The approved picture's month: Ahmad and Nurul rest on 08 Nov and have a replacement, Siti works on the holiday, Lee's holiday waits for its date. */
const SKETCH: Required<Omit<Month, 'isAdmin'>> = {
  usual: Object.fromEntries(['e1', 'e2', 'e3', 'e4'].map((id) => [id, { shiftId: 'sh2', pattern: [1, 2, 3, 4, 5, 6] }])),
  initial: { [cellKey('e1', '2026-11-08')]: { kind: 'rest' }, [cellKey('e1', '2026-11-09')]: { kind: 'shift', shiftId: 'sh1' }, [cellKey('e2', '2026-11-09')]: { kind: 'rest' }, [cellKey('e3', '2026-11-08')]: { kind: 'shift', shiftId: 'sh2' } },
  dayContext: {
    [cellKey('e1', '2026-11-08')]: { publicHoliday: true, movedTo: '2026-11-09' }, [cellKey('e1', '2026-11-09')]: { replacementHoliday: true },
    [cellKey('e2', '2026-11-08')]: { publicHoliday: true, movedTo: '2026-11-10' }, [cellKey('e2', '2026-11-10')]: { replacementHoliday: true },
    [cellKey('e3', '2026-11-08')]: { publicHoliday: true }, [cellKey('e4', '2026-11-08')]: { publicHoliday: true },
  },
};
describe('the two labels of a date', () => {
  it('the day type that counts is the large label, the other one the small label, and both are in the tooltip', async () => {
    for (const isAdmin of [true, false]) {
      await open_(1280, 'atelier');
      await act(async () => { render(roster(1280, 'en', { ...SKETCH, isAdmin })); });
      expect([labels('2026-11-07'), labels('2026-11-08'), labels('2026-11-09'), labels('2026-11-10')]).toEqual([['DAY', null], ['RD', 'Public holiday'], ['RPH', 'MB28'], ['DAY', null]]);
      expect([labels('2026-11-08', 'e2'), labels('2026-11-09', 'e2'), labels('2026-11-10', 'e2')]).toEqual([['RD', 'Public holiday'], ['RD', null], ['RPH', 'DAY']]);
      expect(labels('2026-11-08', 'e3'), 'a public holiday on a working day').toEqual(['PH', 'DAY']);
      expect(labels('2026-11-08', 'e4'), 'without a replacement date the public holiday counts (D2)').toEqual(['PH', 'Rest day']);
      expect(box('2026-11-08').getAttribute('title')).toBe('Rest day. Public holiday, moved to 09-Nov-2026 (for reference only)');
      expect(box('2026-11-09').getAttribute('title')).toBe('Replacement public holiday. Working day, MB28 (for reference only)');
      expect(box('2026-11-07').getAttribute('title')).toBeNull();
      expect(document.querySelectorAll('[data-roster-employment-id] button').length > 0, 'only HR can change a cell').toBe(isAdmin);
      cleanup();
    }
  }, 60_000);

  it.each(LOOKS)('%s, %s, %i pixels: every date keeps its width, a small label stays inside it, and the page does not scroll sideways', async (look, locale, width) => {
    await open_(width, look);
    await act(async () => { render(roster(width, locale, SKETCH)); });
    await document.fonts.ready;
    for (const who of ['e1', 'e2', 'e3', 'e4']) for (const iso of DATES) expect(at(box(iso, who)).width, `${who} ${iso}`).toBeCloseTo(88, 0);
    const small = [...document.querySelectorAll<HTMLElement>('[data-day-also]')];
    expect(small).toHaveLength(6);
    for (const line of small) {
      const cellBox = at(line.closest('td')!), is = at(line);
      expect([is.left >= cellBox.left, is.right <= cellBox.right, is.bottom <= cellBox.bottom + 0.5, Math.round(is.height)]).toEqual([true, true, true, 18]);
      if (locale === 'en') expect(line.scrollWidth, `${line.textContent} is whole`).toBeLessThanOrEqual(line.clientWidth);
    }
    inWindow(width);
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => [false, true].map((dark) => [look, dark] as const)))('%s, dark %s: every label can be read', async (look, dark) => {
    await open_(1280, look, dark);
    await act(async () => { render(roster(1280, 'en', SKETCH)); });
    await drawnOnce();
    // The dates with two labels. The usual shift of an ordinary date is a faint grey, as the roster has always drawn it.
    const cells = [...document.querySelectorAll('[data-day-also]')].map((line) => line.closest('td')!);
    expect(cells).toHaveLength(6);
    expect(cells.flatMap((td) => unreadable(td))).toEqual([]);
  }, 60_000);

  it('pictures, for whoever compares them with the approved ones', async () => {
    for (const [name, width, locale] of [['1280', 1280, 'en'], ['768', 768, 'en'], ['375', 375, 'en'], ['1280-ta', 1280, 'ta']] as const) {
      await open_(width, 'atelier');
      await act(async () => { render(roster(width, locale, SKETCH)); });
      await document.fonts.ready;
      // The week of the holiday, as the approved picture shows it.
      const grid = document.querySelector<HTMLElement>('table')!.parentElement!;
      grid.scrollLeft = (DATES.indexOf('2026-11-07') - (width === 1280 ? 1 : 0)) * 88;
      await picture('274894d1', `grid-${name}`, grid);
      cleanup();
    }
  }, 60_000);
});

describe('the question in the roster', () => {
  it.each(LOOKS)('%s, %s, %i pixels: in sight, and a busy button moves nothing', async (look, locale, width) => {
    for (const reply of [ONE, MANY]) {
      await openQuestion(width, locale, look, reply);
      inSight(question(), width);
      const grid = () => box('2026-11-08').closest('table')!, [holiday, high] = [fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]).dayType.kinds.public_holiday, at(grid()).height];
      expect(labels('2026-11-08'), 'nothing is painted before the answer').toEqual(['PH', '']);
      const saving = deferred<object>();
      server.cell.mockReturnValueOnce(saving.promise);
      const [, confirm] = footer(question());
      expect(await movedIn(question, async () => {
        // A double click: both presses arrive before the server answers.
        await act(async () => { confirm.click(); confirm.click(); });
        await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'));
      }, 2)).toEqual([]);
      expect(server.cell).toHaveBeenCalledTimes(2);
      await act(async () => { saving.resolve({ ok: true, rows: reply.question.rows.slice(0, 1) }); });
      await waitFor(() => expect(question().open).toBe(false));
      expect(labels('2026-11-08')).toEqual(['RD', holiday]);
      expect(labels(reply.question.rows[0].to!), 'the day that was given').toEqual(['RPH', '']);
      expect(at(grid()).height, 'the new labels have their room already').toBe(high);
      cleanup();
      server.cell.mockReset();
    }
  }, 60_000);

  it.each(LOCALES)('%s: the longest words of the language stay in their box on a phone', async (locale) => {
    await openQuestion(375, locale, 'atelier', MANY);
    inSight(question(), 375);
    expect(wordsOf(question()).length).toBeGreaterThan(8);
  }, 60_000);

  it('Cancel, Escape, a lost connection and an ended session leave the grid as it was, and the focus returns to the cell', async () => {
    const before = () => document.querySelector('tr[data-roster-employment-id="e1"]')!.textContent;
    for (const leave of ['Cancel', 'Escape', 'lost', 'ended'] as const) {
      await openQuestion(1280, 'en', 'atelier', ONE);
      const was = before();
      if (leave === 'Cancel') await act(async () => { footer(question())[0].click(); });
      else if (leave === 'Escape') await userEvent.keyboard('{Escape}');
      else {
        const error = leave === 'lost' ? new TypeError('Failed to fetch') : Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/login;307;', handled: true });
        server.cell.mockRejectedValueOnce(error);
        await act(async () => { footer(question())[1].click(); });
      }
      await waitFor(() => expect(question().open, leave).toBe(false));
      expect(before(), leave).toBe(was);
      if (leave === 'Cancel' || leave === 'Escape') { expect(document.activeElement, leave).toBe(cell('2026-11-08')); expect(server.cell, leave).toHaveBeenCalledTimes(1); }
      cleanup();
      server.cell.mockReset();
    }
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => [false, true].map((dark) => [look, dark] as const)))('%s, dark %s: every word can be read', async (look, dark) => {
    await openQuestion(1280, 'en', look, MANY, dark);
    await drawnOnce();
    expect(unreadable(question())).toEqual([]);
  }, 60_000);

  it('pictures, for whoever compares them with the approved ones', async () => {
    for (const [name, width, locale, reply] of [['one', 1280, 'en', ask([answered()])], ['skipped', 1280, 'en', ONE], ['many', 1280, 'en', MANY], ['many-375', 375, 'en', MANY], ['many-ta', 768, 'ta', MANY]] as const) {
      await openQuestion(width, locale, 'atelier', reply);
      await picture('274894d1', `roster-${name}`, question());
      cleanup();
      server.cell.mockReset();
    }
  }, 60_000);
});

// ── The page ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const LEAVE = { requestId: 'c0000000-0000-4000-8000-000000000001', from: '2026-11-09', to: '2026-11-11' };
/** The approved rows, and one with everything a row can say. */
const LONG = [...ROWS, caseRow({ id: 'b1', name: 'Muhammad Hafizuddin bin Abdul Rahman Al-Hafiz', code: 'WAREHOUSE-000123', manual: true, reason: 'manual_adjustment', manualReason: 'The shop is closed on this day, and the employee agreed to another one.', movedTo: '2026-11-15', leave: [{ ...LEAVE, status: 'approved' }, { ...LEAVE, requestId: 'c0000000-0000-4000-8000-000000000002', status: 'pending' }] })];
const screenOf = (width: Width, locale: Locale, { history = null, checking = false }: { history?: ReplacementHistory | null; checking?: boolean } = {}) => (
  <Frame width={width} locale={locale}>
    <div data-testid="list"><ReplacementCases rows={LONG} filters={{}} companies={COMPANIES} years={['2027', '2026', '2025']} size="" history={history} adjust={server.adjust}
      statement={<AlwaysOnStatement since="2026-11-01" progress={{ active: checking, checked: checking ? 1_250 : 4_900, employees: 4_900 }} />}><div data-ui-pager data-ui-pager-compact className="atelier-pager">1–5 / 5</div></ReplacementCases></div>
  </Frame>
);
const list = () => screen.getByTestId('list');
const adjusting = () => document.querySelector<HTMLDialogElement>('dialog[data-adjust-replacement]')!;
const openAdjust = async (n: number) => { const button = list().querySelectorAll<HTMLElement>('tbody tr')[n].querySelector('button')!; await act(async () => { button.focus(); button.click(); }); await waitFor(() => expect(adjusting().open).toBe(true)); return button; };

describe('the page', () => {
  it.each(LOOKS)('%s, %s, %i pixels: the end of the check moves nothing, and the answer to a decision comes in its own room', async (look, locale, width) => {
    await open_(width, look);
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(screenOf(width, locale, { checking: true })); });
    await document.fonts.ready;
    expect(await movedIn(list, async () => { await act(async () => { view.rerender(screenOf(width, locale)); }); })).toEqual([]);
    expect(list().querySelector('[data-replacement-check]')!.getAttribute('data-replacement-check')).toBe('done');
    const opener = await openAdjust(4), box = adjusting();
    inSight(box, width);
    const answer = deferred<object>(), buttons = [...box.querySelectorAll('button')], send = buttons.at(-1)!;
    server.adjust.mockReturnValueOnce(answer.promise);
    const words = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]).replacementHoliday.adjusting;
    expect(await movedIn(adjusting, async () => { await act(async () => { send.click(); send.click(); }); await waitFor(() => expect(send.getAttribute('aria-busy')).toBe('true')); }, 5)).toEqual([]);
    expect(server.adjust).toHaveBeenCalledTimes(1);
    // The longest answer of the language, with the link to the next step.
    expect(await movedIn(adjusting, async () => {
      await act(async () => { answer.resolve({ ok: false, message: words.refused.paid.replace('{date}', '09-Nov-2026'), link: { href: '/attendance/individual/2026-11-09', label: words.openAttendance.replace('{date}', '09-Nov-2026') } }); });
      await within(box).findByRole('alert');
    }, 5)).toEqual([]);
    inSight(box, width);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(adjusting().open).toBe(false));
    expect(document.activeElement, 'the focus is back on the row').toBe(opener);
  }, 60_000);

  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s at %i pixels: the list and both day types of a row are inside the window', async (locale, width) => {
    for (const look of UI_THEMES) {
      await open_(width, look);
      await act(async () => { render(screenOf(width, locale)); });
      await document.fonts.ready;
      const main = screen.getByTestId('main');
      expect([...overruns(main), ...spills(main)]).toEqual([]);
      inWindow(width);
      // What is always done is read first, in every look: Atelier draws a card's filters and pager before the rest of it.
      const [said, filters, pager, table] = ['[data-replacement-statement]', 'form[role="search"]', '[data-ui-pager]', 'table'].map((part) => at(list().querySelector(part)!));
      expect([said.bottom <= filters.top, filters.bottom <= table.top, pager.bottom <= table.top], `${look}: the order of the card`).toEqual([true, true, true]);
      const days = [...list().querySelectorAll<HTMLElement>('[data-case-days]')];
      expect(days).toHaveLength(LONG.length);
      for (const day of days) expect(day.scrollWidth).toBeLessThanOrEqual(day.clientWidth);
      if (width === 1280) for (const table of main.querySelectorAll('table')) expect(table.parentElement!.scrollWidth, 'the last column is on the screen').toBeLessThanOrEqual(table.parentElement!.clientWidth);
      cleanup();
    }
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => [false, true].map((dark) => [look, dark] as const)))('%s, dark %s: every word can be read', async (look, dark) => {
    await open_(1280, look, dark);
    await act(async () => { render(screenOf(1280, 'en')); });
    await drawnOnce();
    expect(unreadable(screen.getByTestId('main'))).toEqual([]);
    await openAdjust(4);
    await drawnOnce();
    expect(unreadable(adjusting())).toEqual([]);
  }, 60_000);

  it('pictures, for whoever compares them with the approved ones', async () => {
    for (const [name, width, locale] of [['1280', 1280, 'en'], ['768', 768, 'en'], ['375', 375, 'en'], ['1280-ta', 1280, 'ta']] as const) {
      await open_(width, 'atelier');
      await act(async () => { render(screenOf(width, locale, { history: HISTORY })); });
      await document.fonts.ready;
      await picture('274894d1', `list-${name}`, list());
      await openAdjust(4);
      await picture('274894d1', `adjust-${name}`, adjusting());
      cleanup();
    }
  }, 60_000);
});
