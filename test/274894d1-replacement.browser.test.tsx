/**
 * Board 274894d1: THE QUESTION IN THE ROSTER AND THE PAGE "REPLACEMENT PUBLIC HOLIDAYS", drawn by a real engine (jsdom computes no layout),
 * at 1280, 768 and 375 pixels:
 *   · the question, for one day, with skipped days and for many employees, is inside the window, with Cancel and Confirm in sight;
 *   · in every look, in English and Tamil: a message, a busy button and an effect that arrives move nothing, in any frame on the way;
 *   · Cancel, Escape, a lost connection and an ended session leave the grid as it was, and the focus goes back to where it came from;
 *   · a double click writes once; no words come out of their box in six languages, and every word can be read, light and dark.
 * The pictures are printed once, for whoever compares them with the approved ones. Fictional data only; 08 Nov 2026 is a Sunday.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const server = vi.hoisted(() => ({ cell: vi.fn(), bulk: vi.fn(), row: vi.fn(), generate: vi.fn(), copy: vi.fn(), adjust: vi.fn(), save: vi.fn() }));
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
import { ReplacementRulePanel } from '../app/admin/holidays/replacements/rule-panel';
import { ActionFeedbackProvider } from '../components/action-feedback';
import { RosterGrid } from '../components/roster-grid';
import type { ReplacementRuleView } from '../core/replacement-holiday-rule';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { ReplacementHistory } from '../lib/replacement-holiday-list';
import { cellKey, monthDates } from '../lib/roster-month';
import type { RosterReplacementRow } from '../lib/roster-replacement';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { at, drawnOnce, movedIn, overruns, picture, spills, unreadable, wordsOf } from './helpers/drawn-screen';
import { COMPANIES, HISTORY, ROWS, caseRow, effectOf, ruleView, stateOf, version } from './helpers/replacement-holiday-page-data';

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
      <main data-testid="main" className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 1280 ? width - 248 : width, padding: width === 375 ? '16px' : '16px 32px', background: 'var(--background)' }}>{children}</main>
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
const roster = (width: Width, locale: Locale) => (
  <Frame width={width} locale={locale}>
    <RosterGrid dates={DATES.map((iso) => ({ iso, dow: 'Mon', day: iso.slice(8) }))} employees={PEOPLE.map((name, i) => ({ employmentId: `e${i + 1}`, name, code: `A000${i + 1}`, occupation: 'EXECUTIVE' }))}
      shifts={[{ id: 'sh1', code: 'MB28', name: 'Morning', startTime: '08:00:00', endTime: '17:00:00' }]} initial={{}} usual={{}} isAdmin today="2026-11-01" editQuery="month=2026-11"
      dayContext={{ [cellKey('e1', '2026-11-08')]: { publicHoliday: true } }} />
  </Frame>
);
const cell = (iso: string) => document.querySelector(`tr[data-roster-employment-id="e1"]`)!.children[4 + DATES.indexOf(iso)]!.querySelector('button')!;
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

describe('the question in the roster', () => {
  it.each(LOOKS)('%s, %s, %i pixels: in sight, and a busy button moves nothing', async (look, locale, width) => {
    for (const reply of [ONE, MANY]) {
      await openQuestion(width, locale, look, reply);
      inSight(question(), width);
      expect(cell('2026-11-08').textContent, 'nothing is painted before the answer').toContain('—');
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
      expect(cell('2026-11-08').textContent).toContain('RD');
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
const CHOICE = { companyId: null, action: 'on' as const, effectiveFrom: '2026-01-01' };
const LEAVE = { requestId: 'c0000000-0000-4000-8000-000000000001', from: '2026-11-09', to: '2026-11-11' };
/** The approved rows, and one with everything a row can say. */
const LONG = [...ROWS, caseRow({ id: 'b1', name: 'Muhammad Hafizuddin bin Abdul Rahman Al-Hafiz', code: 'WAREHOUSE-000123', manual: true, reason: 'manual_adjustment', manualReason: 'The shop is closed on this day, and the employee agreed to another one.', movedTo: '2026-11-15', leave: [{ ...LEAVE, status: 'approved' }, { ...LEAVE, requestId: 'c0000000-0000-4000-8000-000000000002', status: 'pending' }] })];
const screenOf = (width: Width, locale: Locale, view: ReplacementRuleView, history: ReplacementHistory | null = null) => (
  <Frame width={width} locale={locale}>
    <div data-testid="rule"><ReplacementRulePanel view={view} companies={COMPANIES} save={server.save} /></div>
    <div data-testid="list"><ReplacementCases rows={LONG} filters={{}} companies={COMPANIES} years={['2027', '2026', '2025']} size="" history={history} adjust={server.adjust}><p className="p-4 text-sm">1-5</p></ReplacementCases></div>
  </Frame>
);
const rule = () => screen.getByTestId('rule');
const list = () => screen.getByTestId('list');
const status = () => rule().querySelector('[data-rule-status]')!.getAttribute('data-rule-status');
const adjusting = () => document.querySelector<HTMLDialogElement>('dialog[data-adjust-replacement]')!;
const OWN = { companyId: COMPANIES[1].value, name: COMPANIES[1].label, state: stateOf(version({ id: 'v2', companyId: COMPANIES[1].value, confirmed: false, effectiveFrom: '2026-03-01' })) };
const openAdjust = async (n: number) => { const button = list().querySelectorAll<HTMLElement>('tbody tr')[n].querySelector('button')!; await act(async () => { button.focus(); button.click(); }); await waitFor(() => expect(adjusting().open).toBe(true)); return button; };

describe('the page', () => {
  it.each(LOOKS)('%s, %s, %i pixels: an effect that arrives, a busy button and a refusal move nothing', async (look, locale, width) => {
    await open_(width, look);
    // HR chose the date and asked for the effect; it is being worked out.
    const running = ruleView({ own: [OWN], effect: effectOf(CHOICE, { state: 'running', active: true, percent: 7, result: null, current: false }) });
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(screenOf(width, locale, running)); });
    await document.fonts.ready;
    expect(status()).toBe('running');
    const draw = (next: ReplacementRuleView) => async () => { await act(async () => { view.rerender(screenOf(width, locale, next)); }); };
    const ready = ruleView({ own: [OWN], effect: effectOf(CHOICE) });
    const moved: Record<string, string[]> = {};
    moved['more of it is done'] = await movedIn(rule, draw(ruleView({ own: [OWN], effect: effectOf(CHOICE, { state: 'running', active: true, percent: 93, result: null, current: false }) })));
    moved['the effect arrives'] = await movedIn(rule, draw(ready));
    expect(status()).toBe('ready');
    moved['the other rest days'] = await movedIn(rule, async () => { await act(async () => { within(rule()).getAllByRole<HTMLInputElement>('radio')[1].click(); }); });
    moved['the effect is out of date'] = await movedIn(rule, draw(ruleView({ own: [OWN], effect: effectOf(CHOICE, { current: false }) })));
    moved['and good again'] = await movedIn(rule, draw(ready));
    const saving = deferred<object>();
    server.save.mockReturnValueOnce(saving.promise);
    const words = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]).replacementHoliday.rule;
    const press = within(rule()).getAllByRole('button').find((el) => el.textContent?.includes(words.switchOnAll))!;
    moved['saving'] = await movedIn(rule, async () => { await act(async () => { press.click(); press.click(); }); await waitFor(() => expect(press.getAttribute('aria-busy')).toBe('true')); });
    expect(server.save).toHaveBeenCalledTimes(1);
    moved['refused'] = await movedIn(rule, async () => { await act(async () => { saving.resolve({ ok: false, message: words.refused.effect }); }); await waitFor(() => expect(press.getAttribute('aria-busy')).toBeNull()); });
    expect(moved).toEqual(Object.fromEntries(Object.keys(moved).map((key) => [key, []])));
    expect([...overruns(screen.getByTestId('main')), ...spills(screen.getByTestId('main'))]).toEqual([]);
    inWindow(width);
    if (width === 1280) for (const table of screen.getByTestId('main').querySelectorAll('table')) expect(table.parentElement!.scrollWidth, 'the last column is on the screen').toBeLessThanOrEqual(table.parentElement!.clientWidth);
  }, 60_000);

  it.each(LOOKS)('%s, %s, %i pixels: the answer to a decision comes in its own room', async (look, locale, width) => {
    await open_(width, look);
    await act(async () => { render(screenOf(width, locale, ruleView())); });
    await document.fonts.ready;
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

  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s at %i pixels: every state is inside the window', async (locale, width) => {
    await open_(width, 'atelier');
    const on = ruleView({ organisation: stateOf(version(), version({ id: 'v3', effectiveFrom: '2027-06-01', confirmed: false })), own: [OWN], lastSaved: { '': '2027-06-01', [COMPANIES[1].value]: '2026-03-01' } });
    for (const view of [ruleView(), on, ruleView({ effect: effectOf(CHOICE) }), { ...on, mayEditAll: false }]) {
      await act(async () => { render(screenOf(width, locale, view)); });
      const main = screen.getByTestId('main');
      expect([...overruns(main), ...spills(main)]).toEqual([]);
      inWindow(width);
      cleanup();
    }
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => [false, true].map((dark) => [look, dark] as const)))('%s, dark %s: every word can be read', async (look, dark) => {
    await open_(1280, look, dark);
    await act(async () => { render(screenOf(1280, 'en', ruleView({ own: [OWN], effect: effectOf(CHOICE) }))); });
    await drawnOnce();
    expect(unreadable(screen.getByTestId('main'))).toEqual([]);
    await openAdjust(4);
    await drawnOnce();
    expect(unreadable(adjusting())).toEqual([]);
  }, 60_000);

  it('pictures, for whoever compares them with the approved ones', async () => {
    for (const [name, width, locale] of [['1280', 1280, 'en'], ['768', 768, 'en'], ['375', 375, 'en'], ['1280-ta', 1280, 'ta']] as const) {
      await open_(width, 'atelier');
      await act(async () => { render(screenOf(width, locale, ruleView({ own: [OWN], effect: effectOf(CHOICE) }), HISTORY)); });
      await document.fonts.ready;
      await picture('274894d1', `rule-${name}`, rule());
      await page.viewport(width, 800);
      await picture('274894d1', `list-${name}`, list());
      await openAdjust(4);
      await picture('274894d1', `adjust-${name}`, adjusting());
      cleanup();
    }
  }, 60_000);
});
