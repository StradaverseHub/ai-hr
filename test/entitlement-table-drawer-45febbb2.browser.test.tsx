/**
 * Board 45febbb2 — THE DRAWER OF AN ENTITLEMENT TABLE, measured in a real engine (jsdom computes no layout) in the application's own
 * shell, at 1440, 1280, 768 and 390 pixels:
 *
 *   · a table with six service ranges, each with its own carry forward and maximum balance, fits the drawer in the six languages: nothing
 *     slides sideways, nothing stands over the edge of its part, no heading breaks inside a word, every figure is read whole in its box;
 *   · the drawer stands at the right, with the list in sight beside it on a desktop, and fills a tablet and a phone. Its title and its
 *     buttons stay where they are while it scrolls;
 *   · the figures of its employees arrive, and carry forward is set another way, and nothing moves;
 *   · the names, what a Save would change, and a new table with everything open fit as well;
 *   · from the keyboard: it opens, Escape asks about a change, Enter saves, a refusal leaves the buttons where they were, and the focus
 *     comes back to the link, where the page has not scrolled.
 *
 * In light and dark, in the three looks, with pictures. Each step of Employee Selection: test/entitlement-selection-panel-4a310717.browser.test.tsx.
 * What is sent and asked: test/entitlement-table-drawer-45febbb2.dom.test.tsx. The server is a stand-in and every name is invented.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, server as browser, userEvent } from 'vitest/browser';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn(), updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', async () => (await import('./helpers/entitlement-selection-answers')).selectionActions);

import '../app/globals.css';
import '../app/atelier.css';
import '../app/operational-layout.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import type { DrawerTable } from '../app/admin/leave-config/entitlement-tables/table-drawer';
import { checkNewEntitlementTableAction } from '../app/admin/leave/entitlements/templates/create-actions';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { brokenWords } from './helpers/broken-words';
import { createServer, type CreateAsk } from './helpers/entitlement-create-screens';
import { FILTERS, LIMITS, groupOf, selectionActions } from './helpers/entitlement-selection-answers';
import { OneLeaveType, OneSaveServer, STANDARD_TABLE, at, inWords, leaveLeaveType, openLeaveType, storedAnnual } from './helpers/leave-one-save-screen';
import { ApplicationShell, type UiTheme } from './helpers/leave-type-shell';

const RAW = { en, ms, zh, ta, th, vi: vi_ } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
type Mode = 'light' | 'dark';
const SIZES = [[1440, 900], [1280, 800], [768, 1024], [390, 844]] as const;
type Size = (typeof SIZES)[number];
const TODAY = '2027-01-01';

const TABLE = { lineageId: STANDARD_TABLE, name: 'Fictional Executives and Senior Management' };
const tier = (fromYears: number, toYears: number | null, days: number, carry: string, most: string) => ({ fromYears: String(fromYears), toYears: toYears === null ? '' : String(toYears), days: days.toFixed(2), carryForwardDays: carry, maxBalanceDays: most });
/** Six ranges, the last without an end, with figures as long as they get. */
const SIX = [tier(0, 1, 12, '5.50', '18.50'), tier(1, 2, 14, '6.50', '21.50'), tier(2, 5, 16.5, '7.50', '24.50'), tier(5, 10, 20, '10.50', '30.50'), tier(10, 15, 24.5, '12.50', '36.50'), tier(15, null, 28, '14.50', '120.50')];
const wide: DrawerTable = {
  ...TABLE, validFrom: '2026-01-01', isDefault: false, bands: SIX, selection: { mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, rules: 1 },
  carry: { method: 'fixed', days: 5, percent: null, expiryMode: 'months', expiryMonths: 3, expiryMonth: null, expiryDay: null },
};

type Look = { size?: Size; locale?: Locale; theme?: UiTheme; mode?: Mode; href?: string; tables?: DrawerTable[] };
async function mount({ size = SIZES[1], locale = 'en', theme = 'atelier', mode = 'light', href = at('tables'), tables }: Look = {}) {
  await page.viewport(...size);
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.documentElement.classList.toggle('dark', mode === 'dark');
  document.body.style.margin = '0';
  const messages = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as unknown as typeof en;
  const host = new OneSaveServer(messages, storedAnnual());
  host.drawer = { filterFields: FILTERS, limitFields: LIMITS, today: TODAY, ...(tables ? { tables } : {}) };
  const opened = openLeaveType(host, href);
  render(inWords(locale, messages, (
    <ApplicationShell theme={theme} width={size[0]}>
      <OneLeaveType server={host} {...opened} foot={null} />
    </ApplicationShell>
  )));
  await document.fonts.ready;
  await settle();
  return { host, messages };
}
afterEach(async () => {
  cleanup();
  leaveLeaveType();
  selectionActions.searchEntitlementSelectionAction.mockReset();
  vi.mocked(checkNewEntitlementTableAction).mockReset();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});
/** Once nothing runs any more: the drawer has come to where it stands. */
const settle = () => act(async () => {
  for (let i = 0; i < 80; i++) {
    await new Promise((done) => setTimeout(done, 40));
    if (document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity)) return;
  }
});

const byId = <T extends HTMLElement = HTMLElement>(id: string) => screen.getByTestId<T>(id);
const dialog = () => screen.getByRole('dialog');
const body = () => dialog().querySelector<HTMLElement>('[data-drawer-body]')!;
const foot = () => dialog().querySelector<HTMLElement>('[data-drawer-footer]')!;
const press = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const change = (el: Element, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });
const shown = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
const answered = () => waitFor(() => expect(byId('entitlement-selection-selected').className).not.toContain('opacity-50'));
const at4 = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };

/** Everything HR sees in the drawer but the words themselves, in the order it is drawn: its name and its numbers from the top of the page. */
function places() {
  body().scrollTop = 0;
  const seen: Record<string, number> = {};
  const out = new Map<string, readonly number[]>();
  for (const el of dialog().querySelectorAll('section, h2, h3, h4, th, td, label, input:not([type="hidden"]), select, button, [data-block], [data-testid]')) {
    // Counted whether it is in sight or not, so that what another choice hides does not give its number to the next.
    const called = `${el.tagName} ${el.getAttribute('data-testid') ?? el.getAttribute('data-block') ?? el.getAttribute('name') ?? el.getAttribute('aria-label') ?? ''}`;
    seen[called] = (seen[called] ?? 0) + 1;
    if (shown(el)) out.set(`${called} ${seen[called]}`, at4(el));
  }
  return out;
}
/** `but`: what belongs to another choice, which is out of sight then and keeps its place. */
const moved = (before: ReturnType<typeof places>, but: RegExp = /$^/) => {
  const after = places();
  return [...before].flatMap(([name, was]) => {
    const is = after.get(name);
    return (is ? is.every((n, i) => Math.abs(n - was[i]!) <= 0.5) : but.test(name)) ? [] : [`${name}: ${was.join(' ')} -> ${is?.join(' ') ?? 'gone'}`];
  });
};
/** Nothing slides sideways, nothing stands over the edge of the part it is in, and no heading breaks inside a word. */
function faults(): string[] {
  const page_ = body().getBoundingClientRect();
  const sliding = [body(), dialog(), ...body().querySelectorAll<HTMLElement>('*')]
    .filter((el) => shown(el) && !el.matches('.sr-only, .sr-only *') && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1)
    .map((el) => `slides sideways by ${el.scrollWidth - el.clientWidth}: ${el.outerHTML.slice(0, 120)}`);
  const over = [...body().querySelectorAll('section')].filter(shown).flatMap((part) => {
    const edge = part.getBoundingClientRect();
    return [...part.querySelectorAll('*:not(.sr-only)')].filter((el) => shown(el) && (el.getBoundingClientRect().right > edge.right + 0.5 || el.getBoundingClientRect().left < edge.left - 0.5)).map((el) => `over the edge of its part: ${el.outerHTML.slice(0, 120)}`);
  });
  const outside = [...body().querySelectorAll('*:not(.sr-only)')].filter((el) => shown(el) && el.getBoundingClientRect().right > page_.right + 0.5).map((el) => `over the edge of the drawer: ${el.outerHTML.slice(0, 120)}`);
  const broken = [...dialog().querySelectorAll('thead, h2, h3, button')].filter(shown).flatMap((el) => brokenWords(el).map((word) => `broken: ${word}`));
  const pen = document.createElement('canvas').getContext('2d')!;
  const figures = [...body().querySelectorAll<HTMLInputElement>('input[type="number"]')].filter((el) => shown(el) && el.value).flatMap((el) => {
    const { font, paddingLeft, paddingRight } = getComputedStyle(el);
    pen.font = font;
    const [needs, has] = [pen.measureText(el.value).width, el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)];
    return needs <= has ? [] : [`cut off: ${el.value} needs ${needs} and has ${has}`];
  });
  return [...sliding, ...over, ...outside, ...broken, ...figures, ...(dialog().getBoundingClientRect().right > window.innerWidth + 0.5 ? ['the drawer is over the edge of the window'] : [])];
}
const picture = async (name: string) => {
  if (browser.browser !== 'chromium') return;
  const image = await page.screenshot({ element: document.body, path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
  expect(image.base64.length).toBeGreaterThan(5_000);
  console.info('TABLE_DRAWER ' + JSON.stringify({ name, png: image.base64 }));
};
const scrollTo = async (id: string) => {
  body().scrollTop = 0;
  body().scrollTop = byId(id).getBoundingClientRect().top - body().getBoundingClientRect().top - 8;
  await settle();
};

/** The six languages in the usual look, English and Tamil in the dark, and the two other looks in the longest language. */
const CASES = SIZES.flatMap((size) => [
  ...LOCALES.map((locale) => [size[0], locale, 'atelier', 'light', size] as const),
  ...(['en', 'ta'] as const).map((locale) => [size[0], locale, 'atelier', 'dark', size] as const),
  ...(size[0] === 1280 || size[0] === 390 ? (['classic', 'monolith'] as const).map((theme) => [size[0], 'ta' as Locale, theme, 'light', size] as const) : []),
]);

describe('45febbb2 · one table in the drawer', () => {
  it.each(CASES)('at %i, %s, %s, %s: six ranges with their own carry forward fit, and nothing moves when the figures come', async (width, locale, theme, mode, size) => {
    const print = theme === 'atelier' && ((locale === 'en' && mode === 'light') || (locale === 'ta' && mode === 'dark'));
    const shot = (what: string) => (print ? picture(`table-drawer-${what}-${width}-${locale}-${mode}`) : undefined);
    const group = groupOf(TABLE, { size: 320, out: [3, 8] });
    let come!: () => void;
    group.hold = new Promise((done) => { come = done; });
    selectionActions.searchEntitlementSelectionAction.mockImplementation(group.answer);
    const { messages } = await mount({ size, locale, theme, mode, href: at('tables', { editTemplate: STANDARD_TABLE }), tables: [wide] });
    const words = messages.admin.entitlementSelection;

    // Where it stands: at the right with the list in sight beside it, or over the whole of a tablet and a phone.
    const [left, top, across, high] = at4(dialog());
    expect([left, top, across, high]).toEqual(width >= 1024 ? [width - 896, 0, 896, size[1]] : [0, 0, width, size[1]]);

    const before = places();
    expect(before.size, 'non-vacuous').toBeGreaterThan(80);
    expect(byId('entitlement-selection-selected').textContent).toBe(words.panel.off.checking);
    await act(async () => { come(); });
    await answered();
    await settle();
    expect(byId('entitlement-selection-selected').textContent).toContain('318');
    expect(moved(before), 'the figures').toEqual([]);

    // Carry forward by service range, at the width it has here, in every way it can be set.
    expect(within(byId('entitlement-form-carry')).getAllByRole('spinbutton').filter(shown).length, 'two figures for each of the six').toBeGreaterThanOrEqual(12);
    expect(faults(), 'as it is stored').toEqual([]);
    await shot('top');
    for (const [field, value] of [['method', 'percent'], ['method', 'none'], ['method', 'fixed'], ['expiry', 'date'], ['expiry', 'never'], ['expiry', 'months']] as const) {
      await change(byId(`table-carry-${field}`), value);
      expect(moved(before, /carry|^LABEL/), `${field}: ${value}`).toEqual([]);
      expect(faults(), `${field}: ${value}`).toEqual([]);
    }
    await scrollTo('entitlement-form-carry');
    await shot('carry');

    // The title and the buttons stay while it scrolls.
    const pinned = () => [dialog().querySelector('h2')!, foot(), byId('entitlement-drawer-cancel'), byId('entitlement-drawer-save')].map((el) => at4(el).join(' '));
    body().scrollTop = 0;
    const still = pinned();
    body().scrollTop = body().scrollHeight;
    expect(body().scrollTop, 'non-vacuous').toBeGreaterThan(100);
    expect(pinned()).toEqual(still);

    // The names, each with a box, in the drawer's one page.
    await press(byId('entitlement-selection-preview'));
    await waitFor(() => expect(within(byId('entitlement-selection-names')).getAllByRole('checkbox')).toHaveLength(50));
    await settle();
    expect(faults(), 'with the names').toEqual([]);
    await scrollTo('entitlement-form-employees');
    await shot('names');
    // One of them taken out, and the Save asks before it changes anything.
    await press(within(byId('entitlement-selection-names')).getAllByRole('checkbox')[0]!);
    await waitFor(() => expect(byId('entitlement-selection-selected').textContent).toContain('317'));
    await answered();
    await press(byId('entitlement-drawer-save'));
    await screen.findByTestId('entitlement-selection-confirm-step');
    await settle();
    expect([body().scrollTop, faults()], 'what it would change').toEqual([0, []]);
    await shot('question');
  }, 60_000);

  const NEW = SIZES.flatMap((size) => [[size[0], 'en', 'light', size], [size[0], 'ta', 'dark', size], [size[0], 'th', 'light', size]] as const);
  it.each(NEW)('at %i, %s, %s: a new table with everything open fits', async (width, locale, mode, size) => {
    selectionActions.searchEntitlementSelectionAction.mockImplementation(groupOf(TABLE, { size: 320 }).answer);
    const reply = createServer({ names: [] });
    vi.mocked(checkNewEntitlementTableAction).mockImplementation((async (ask: CreateAsk) => reply(ask)) as never);
    await mount({ size, locale, mode, href: at('tables', { newTable: '1' }) });
    expect(at4(dialog())[2]).toBe(width >= 1024 ? 896 : width);
    await press(byId('entitlement-tier-add'));
    const boxes = (n: number) => byId(`entitlement-tier-${n}`).querySelectorAll('input');
    await change(boxes(1)[1]!, '2');
    await change(boxes(1)[2]!, '14.50');
    await change(boxes(2)[0]!, '2');
    await change(boxes(2)[2]!, '18.50');
    await press(byId('entitlement-create-carry-open'));
    expect(shown(byId('entitlement-range-carry')) && shown(byId('entitlement-range-maximum')), 'both are open').toBe(true);
    await settle();
    expect(faults()).toEqual([]);
    if (locale !== 'th') {
      body().scrollTop = 0;
      await picture(`new-table-${width}-${locale}-${mode}`);
    }
  }, 60_000);

  it.each(SIZES.map((size) => [size[0], size] as const))('at %i, from the keyboard: opened, asked, refused, saved with Enter, and back on its link', async (_width, size) => {
    selectionActions.searchEntitlementSelectionAction.mockImplementation(groupOf({ lineageId: STANDARD_TABLE, name: 'Standard Table' }).answer);
    const { host, messages } = await mount({ size });
    const leave = messages.admin.leave;
    const link = () => screen.getByRole('link', { name: 'Edit Standard Table' });
    const main = byId('main');
    const scrolled = () => [main.scrollTop, main.scrollLeft, window.scrollY, ...[...main.querySelectorAll('[data-testid="leave-type-scroll-body"]')].map((el) => el.scrollTop)];
    link().focus();
    const was = scrolled();
    const listAt = at4(link());
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('dialog');
    await settle();
    expect(dialog().contains(document.activeElement), 'the keyboard is in the drawer').toBe(true);
    expect([at4(link()), scrolled()], 'the list is as it was behind it').toEqual([listAt, was]);
    await answered();

    // Escape with something typed asks, in the window, and staying gives the field back.
    const name = () => within(dialog()).getByRole<HTMLInputElement>('textbox', { name: /^Table name/i });
    name().focus();
    await userEvent.keyboard('{End} 2');
    expect(name().value).toBe('Standard Table 2');
    await userEvent.keyboard('{Escape}');
    const question = await screen.findByRole('alertdialog');
    await settle();
    const [qLeft, qTop, qWide, qHigh] = at4(question);
    expect([qLeft >= 0, qTop >= 0, qLeft + qWide <= size[0], qTop + qHigh <= size[1]], 'the question is whole on the screen').toEqual([true, true, true, true]);
    expect(question.textContent).toContain(leave.workspaceCloseTableTitle);
    await userEvent.click(within(question).getByRole('button', { name: leave.workspaceLeaveUnsavedStay }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(name()));

    // Refused: the reason is in the foot, and Save stands where it was.
    const save = () => byId('entitlement-drawer-save');
    const saveAt = at4(save());
    const reason = 'The day Effective from must be on or after the day this table started. Choose a later day, and save again.';
    host.answer = async () => ({ ok: false, errors: [{ index: 0, error: reason }] });
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(byId('entitlement-drawer-says').textContent).not.toBe(''));
    await settle();
    expect([at4(save()), name().value], 'refused').toEqual([saveAt, 'Standard Table 2']);
    expect(screen.getAllByText(reason, { exact: false }).filter(shown).length, 'the reason can be read').toBeGreaterThan(0);
    expect(faults()).toEqual([]);

    host.answer = null;
    act(() => name().focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
    expect(host.saves.at(-1)!.cards.map((card) => card.kind)).toEqual(['table']);
    const renamed = await screen.findByRole('link', { name: 'Edit Standard Table 2' });
    await waitFor(() => expect(document.activeElement).toBe(renamed));
    expect(scrolled(), 'the page is where it was').toEqual(was);

    // Opened once more, the browser's Back closes it.
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('dialog');
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
    expect(new URLSearchParams(window.location.search).get('editTemplate')).toBeNull();
  }, 60_000);
});
