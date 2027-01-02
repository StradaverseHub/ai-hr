/**
 * Boards 1472380d, 45febbb2 — THE DRAWER THAT CREATES AN ENTITLEMENT TABLE HOLDS STILL, and its words and headings fit, measured in a
 * real engine (jsdom computes no layout).
 *
 *  - HR types a tier with a fault and puts it right, chooses employees, meets an overlap, a refusal, a failed read and employees who
 *    would lose their table, settles the overlap and is refused by the creation: every figure and sentence changes inside a place that
 *    is there from the start. Every block, box and button is measured before and after each step, in all six languages at 1280 and 390
 *    wide, and in all three looks. Only what HR asks for moves anything: another tier, or the closed section opened;
 *  - nothing is wider than the drawer, and no word of a table heading or a button is broken;
 *  - the review, in the place of the form: nothing wider than it, Create Table does not move while it creates, its table headings keep
 *    whole words;
 *  - from the keyboard: the boxes, the tiers, the buttons and the closed section are reached in the order they are read.
 * The last case takes a reserved height away and expects the measurement to say so. The server actions are stand-ins. Names are
 * invented. Employee Selection itself, with its preview: test/entitlement-selection-panel-4a310717.browser.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const actions = vi.hoisted(() => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => actions);
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', async () => (await import('./helpers/entitlement-selection-answers')).selectionActions);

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
import { TableDrawer } from '../app/admin/leave-config/entitlement-tables/table-drawer';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { openAddress } from './helpers/address-store';
import { brokenWords } from './helpers/broken-words';
import { drawerProps, createServer, type CreateAsk } from './helpers/entitlement-create-screens';
import { ALL_STAFF, LEAVE_TYPE } from './helpers/entitlement-overlap-screens';
import { selectionActions, selectionCheck, selectionPage } from './helpers/entitlement-selection-answers';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const SCREENS = { 1280: 900, 390: 844 } as const;
type Width = keyof typeof SCREENS;
/** Every language in the usual look, and the two other looks in the shortest and the longest one. */
const CASES = ([1280, 390] as const).flatMap((width) => [
  ...LOCALES.map((locale) => [width, locale, 'atelier'] as const),
  ...UI_THEMES.filter((look) => look !== 'atelier').flatMap((look) => (['en', 'ta'] as const).map((locale) => [width, locale, look] as const)),
]);

const LONG = { ...ALL_STAFF, name: 'Fictional Integrated Manufacturing and Logistics (Peninsular) Annual Leave for All Staff', employees: 23456 };
const NAMES = Array.from({ length: 40 }, (_, i) => `Fictional Person ${i}`);
const overlapping = createServer({ matching: 12345, names: NAMES, other: LONG, check: { byEarlierGrade: 46 } });
type Answer = ReturnType<typeof overlapping>;
/** What the next reads answer. */
let answer: (ask: CreateAsk) => Answer | { ok: false; error: string };
const refusedAs = (refusal: 'emptied' | 'out_of_scope', refusedTables = [ALL_STAFF.name]) => createServer({ matching: 12345, names: [], other: LONG, check: { refusal, refusedTables } });
const THREE_LONG = [LONG.name, `${LONG.name}, second`, `${LONG.name}, third`];

async function mount(width: Width, locale: Locale, look: UiTheme) {
  await page.viewport(width, SCREENS[width]);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.body.style.margin = '0';
  const messages = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as unknown as typeof en;
  const reach = { kind: 'ends' as const, table: '', full: messages.admin.entitlementTemplates.createEndsSoleTableWarning.replace('{type}', LEAVE_TYPE.name) };
  openAddress(`/admin/leave-config/types?leaveType=${LEAVE_TYPE.id}&view=tables&newTable=1`);
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages as never}>
      <main>
        <TableDrawer {...drawerProps({ listed: [{ lineageId: LONG.lineageId, validFrom: '2026-01-01', until: null, eligibility: 'Company: Fictional Integrated Manufacturing and Logistics' }], create: { reach } })} />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  await vi.waitFor(() => expect(byId('entitlement-table-create')).toBeTruthy());
  // The drawer slides in; measured where it comes to stand.
  await act(async () => { await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
  return messages;
}
beforeEach(() => {
  answer = overlapping;
  actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => answer(ask));
  selectionActions.searchEntitlementSelectionAction.mockImplementation(async ({ selection }) => {
    const chosen = selection.mode === 'criteria' && Object.keys(selection.criteria).length ? 12345 : 0;
    return selectionPage({ matching: 12345, ticks: { selected: chosen, selectable: 12345 - chosen }, check: selectionCheck({ chosen }) });
  });
});
afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  selectionActions.searchEntitlementSelectionAction.mockReset();
  document.head.querySelectorAll('[data-test-style]').forEach((node) => node.remove());
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const byId = <T extends HTMLElement = HTMLElement>(id: string) => screen.getByTestId<T>(id);
const press = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const type = (el: Element, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });
const box = (tier: number, column: 0 | 1 | 2) => byId(`entitlement-tier-${tier}`).querySelectorAll('input')[column];
const nameBox = () => byId('entitlement-create-basic').querySelector<HTMLInputElement>('input[name="name"]')!;
const dialog = () => screen.getByRole('dialog');
/** The one part of the drawer that scrolls. */
const scrolls = () => dialog().querySelector<HTMLElement>('[data-drawer-body]')!;
/** The figures are the answer to what is on screen: how many are selected, and what the new table means for the others. */
const answered = (messages: typeof en) => vi.waitFor(() => {
  expect(byId('entitlement-selection-selected').className).not.toContain('opacity-50');
  expect(byId('entitlement-create-off').textContent).not.toContain(messages.admin.entitlementSelection.panel.off.checking);
}, { timeout: 3000 });
/** HR ticks one more value, or takes it off: another group every time. */
async function choose(axis: 0 | 1, option: string) {
  await press(byId('entitlement-selection-choice').querySelectorAll('[data-block="filters"] button[aria-labelledby]')[axis]!);
  await press(within(dialog()).getByRole('checkbox', { name: option }));
  await act(async () => { fireEvent.mouseDown(document.body); });
}

type Places = Map<string, readonly number[]>;
/** Every section, block, box and button of the form but a button the notice brings: left, top, width, height. */
function places(): Places {
  const out: Places = new Map();
  const form = byId('entitlement-table-create');
  scrolls().scrollTop = 0;
  const add = (name: string, el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width) out.set(name, [r.left, r.top, r.width, r.height]);
  };
  form.querySelectorAll('section, [data-block], [data-testid]').forEach((el, i) => {
    if (el.parentElement!.closest('[data-block="notice"]')) return;
    add(el.getAttribute('data-testid') ?? el.getAttribute('data-block') ?? `part ${i}`, el);
  });
  form.querySelectorAll('input, select, button').forEach((el, i) => {
    if (el.closest('[data-block="notice"]') || el.closest('[hidden]')) return;
    add(`control ${el.getAttribute('aria-label') ?? el.getAttribute('data-testid') ?? (el.getAttribute('name') ? `${el.getAttribute('name')} ${el.getAttribute('type') === 'radio' ? el.getAttribute('value') : ''}` : i)}`, el);
  });
  add('the form', form);
  for (const id of ['entitlement-create-off', 'entitlement-create-cancel', 'entitlement-create-review']) add(id, byId(id));
  return out;
}
const moved = (before: Places) => {
  const after = places();
  return [...before].flatMap(([name, was]) => (after.get(name)?.every((n, i) => Math.abs(n - was[i]) <= 0.5) ? [] : [`${name}: ${was.join(' ')} -> ${after.get(name)?.join(' ') ?? 'gone'}`]));
};
/** The sentences HR has to read are read whole, without a scroll in their place. */
const cutOff = () =>
  ['entitlement-create-notice', 'entitlement-create-off', 'entitlement-create-carry-line', 'entitlement-selection-selected', 'entitlement-create-review-message']
    .flatMap((id) => screen.queryAllByTestId(id))
    .filter((e) => e.scrollHeight > e.clientHeight + 1)
    .map((e) => `cut off: ${e.dataset.testid} ${e.scrollHeight} in ${e.clientHeight}`);
/** Every fault a tier can have is read whole in the place it is said in, its boxes show their figures whole, and Remove is in line. */
const tierRoom = (problems: Record<string, string>) => {
  const place = byId('entitlement-tier-problem-1');
  const faults = Object.values(problems).flatMap((words) => {
    const probe = place.cloneNode() as HTMLElement;
    probe.textContent = words.replace('{years}', '10');
    place.replaceWith(probe);
    const fits = probe.scrollHeight <= probe.clientHeight + 1;
    probe.replaceWith(place);
    return fits ? [] : [`cut off: ${words}`];
  });
  const pen = document.createElement('canvas').getContext('2d')!;
  const boxes = (['10', '10', '99.50'] as const).flatMap((figure, column) => {
    const el = box(1, column as 0 | 1 | 2);
    const { font, paddingLeft, paddingRight } = getComputedStyle(el);
    pen.font = font;
    const [needs, has] = [pen.measureText(figure).width, el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)];
    // The arrows of a number box take room this cannot measure, so on a phone there are none.
    if (window.innerWidth < 640 && getComputedStyle(el).appearance !== 'textfield') return [`arrows in the box of ${figure}`];
    return needs <= has ? [] : [`cut off: ${figure} needs ${needs} and has ${has}`];
  });
  // Remove stands in the row of the boxes, or on a phone under them and beside the fault. "No upper limit" is read whole, or left out.
  const wide = window.innerWidth >= 640;
  const [row, remove, fault] = [box(1, 0), byId('entitlement-tier-1').querySelector('button')!, place].map((e) => e.getBoundingClientRect());
  const inLine = wide ? Math.abs((row.top + row.bottom) / 2 - (remove.top + remove.bottom) / 2) <= 1 : remove.top >= row.bottom - 0.5 && remove.left >= fault.right - 0.5;
  const open = [...byId('entitlement-tiers').querySelectorAll('input')].filter((e) => e.placeholder);
  const words = open.flatMap((el) => {
    const { font, paddingLeft, paddingRight } = getComputedStyle(el);
    if (!wide) return getComputedStyle(el, '::placeholder').color === 'rgba(0, 0, 0, 0)' ? [] : [`cut short: ${el.placeholder}`];
    pen.font = font;
    return pen.measureText(el.placeholder).width <= el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) ? [] : [`cut off: ${el.placeholder}`];
  });
  return [...faults, ...boxes, ...(inLine ? [] : [`Remove is out of line: ${[row.top, row.bottom, remove.top, remove.bottom, remove.left, fault.right]}`]), ...(open.length === 1 ? words : [`${open.length} last tiers`])];
};
/** What is wider than the part of the drawer it stands in. */
const tooWide = (root: HTMLElement) => {
  const area = root.getBoundingClientRect();
  return [...root.querySelectorAll<HTMLElement>('*:not(.sr-only)')]
    .filter((e) => e.getClientRects().length > 0 && (e.getBoundingClientRect().right > area.right + 0.5 || e.getBoundingClientRect().left < area.left - 0.5))
    .map((e) => `too wide: ${e.outerHTML.slice(0, 120)}`);
};

describe('the drawer holds still', () => {
  it.each(CASES)('%i wide, %s, %s', async (width, locale, look) => {
    const messages = await mount(width, locale, look);
    const words = messages.admin.entitlementSelection.create;
    const form = byId('entitlement-table-create');
    // The rows HR adds are HR's own; from here on nothing else may move.
    await type(box(1, 2), '8');
    await type(box(1, 1), '2');
    await press(byId('entitlement-tier-add'));
    await type(box(2, 1), '5');
    await type(box(2, 2), '12');
    await press(byId('entitlement-tier-add'));
    await type(box(3, 2), '16');
    const start = places();
    expect(start.size, 'non-vacuous').toBeGreaterThan(30);
    const steps: Record<string, string[]> = {};
    const step = (name: string) => { steps[name] = [...moved(start), ...tooWide(form), ...cutOff()]; };
    /** Three tables with the longest names: the place of the sentence grows, and what stands above it stays. */
    const grown = (name: string) => {
      const bottom = start.get('entitlement-create-notice')![1]! + 1;
      const foot = ['entitlement-create-off', 'entitlement-create-cancel', 'entitlement-create-review'];
      const above = new Map([...start].filter(([place, [, top]]) => foot.includes(place) || (top! < bottom && !['the form', 'entitlement-create-employees', 'entitlement-selection-choice', 'entitlement-create-notice', 'notice'].includes(place))));
      expect(above.size, 'non-vacuous').toBeGreaterThan(20);
      steps[name] = [...moved(above), ...tooWide(form), ...cutOff()];
    };
    step('as it stands');
    steps['a tier'] = tierRoom(words.tierProblem);

    await type(box(2, 0), '1');
    expect(byId('entitlement-tier-problem-2').textContent).not.toBe('');
    step('a tier that starts too early');
    await type(box(2, 0), '3');
    step('a gap');
    await type(box(2, 1), '3');
    await type(box(3, 2), '-1');
    step('three faults');
    await type(box(2, 0), '2');
    await type(box(2, 1), '5');
    await type(box(3, 0), '5');
    await type(box(3, 2), '16');
    await type(nameBox(), LONG.name.slice(0, 80));
    expect(byId('entitlement-create-off').textContent).toBe('');
    step('put right');

    await choose(0, 'Cendana Office');
    step('employees chosen, not counted yet');
    await answered(messages);
    expect(byId('entitlement-create-notice').textContent).toContain(LONG.name);
    step('an overlap');
    const headings = brokenWords(form.querySelector('[data-testid="entitlement-tiers"] thead')!);
    expect(headings, 'the headings of the tiers').toEqual([]);
    for (const id of ['entitlement-selection-selected', 'entitlement-selection-select-all', 'entitlement-selection-deselect-all', 'entitlement-selection-preview', 'entitlement-create-resolve', 'entitlement-create-cancel', 'entitlement-create-review']) expect(brokenWords(byId(id)), id).toEqual([]);

    // Settled for all of them: the notice says who follows which table.
    await press(byId('entitlement-create-resolve'));
    const tables = () => screen.queryByTestId('entitlement-overlap-panel')?.querySelectorAll('input[type="radio"]') ?? [];
    await vi.waitFor(() => expect(tables().length).toBe(2), { timeout: 3000 });
    steps['the overlap'] = tooWide(dialog());
    await press(tables()[0]!);
    await vi.waitFor(() => expect(byId<HTMLInputElement>('entitlement-overlap-all').disabled).toBe(false), { timeout: 3000 });
    await press(byId('entitlement-overlap-all'));
    await vi.waitFor(() => expect(byId<HTMLButtonElement>('entitlement-overlap-follow').disabled).toBe(false), { timeout: 3000 });
    await press(byId('entitlement-overlap-follow'));
    await vi.waitFor(() => expect(screen.queryByTestId('entitlement-overlap-panel')).toBeNull(), { timeout: 3000 });
    await answered(messages);
    await vi.waitFor(() => expect(byId('entitlement-create-choose-again')).toBeTruthy(), { timeout: 3000 });
    step('settled');

    // Create, refused: first by somebody else's work, then because the figures are out of date.
    await vi.waitFor(() => expect(byId<HTMLButtonElement>('entitlement-create-review').disabled).toBe(false), { timeout: 3000 });
    let finish!: (value: unknown) => void;
    actions.createEntitlementTableAction.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await press(byId('entitlement-create-review'));
    const confirm = byId('entitlement-create-confirm');
    const buttons = () => ['entitlement-create-confirm', 'entitlement-create-back', 'entitlement-create-review-message'].map((id) => { const r = byId(id).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2); });
    const still = buttons();
    steps['the review'] = [...tooWide(dialog()), ...cutOff(), ...[...byId('entitlement-create-review-step').querySelectorAll('thead')].flatMap(brokenWords).map((w) => `broken: ${w}`)];
    for (const refusal of [{ ok: false, error: '', busy: { work: 'recalculating', done: 1046, total: 12345 } }, { ok: false, error: words.refused.stale, stale: true }]) {
      await press(confirm);
      steps[`${refusal.stale ? 'stale' : 'busy'}: creating`] = buttons().every((b, i) => b.every((n, j) => n === still[i][j])) ? [] : [`${JSON.stringify(still)} -> ${JSON.stringify(buttons())}`];
      await act(async () => { finish(refusal); });
      if (!refusal.stale) {
        await vi.waitFor(() => expect(byId<HTMLButtonElement>('entitlement-create-confirm').disabled).toBe(false), { timeout: 3000 });
        steps['busy: refused'] = [...(buttons().every((b, i) => b.every((n, j) => n === still[i][j])) ? [] : [`the review moved: ${JSON.stringify(still)} -> ${JSON.stringify(buttons())}`]), ...cutOff()];
      }
    }
    await vi.waitFor(() => expect(screen.queryByTestId('entitlement-create-review-step')).toBeNull(), { timeout: 3000 });
    await answered(messages);
    expect(byId('entitlement-create-off').textContent).toContain(words.refused.stale.slice(0, 20));
    step('refused, on the form');

    for (const [name, next] of [
      ['tables of other companies', refusedAs('out_of_scope')],
      ['a list of names left with nobody', refusedAs('emptied')],
      ['three long names, tables of other companies', refusedAs('out_of_scope', THREE_LONG)],
      ['three long names, nobody left', refusedAs('emptied', THREE_LONG)],
      ['employees who lose their table', createServer({ matching: 12345, names: [], check: { losing: 23456 } })],
      ['the read failed', () => ({ ok: false as const, error: `${messages.admin.entitlementSelection.panel.readFailed} ${words.refused.unknown}` })],
    ] as const) {
      const said = byId('entitlement-create-notice').textContent;
      answer = next;
      await choose(1, 'JG2');
      await answered(messages);
      await vi.waitFor(() => expect(['', said]).not.toContain(byId('entitlement-create-notice').textContent), { timeout: 3000 });
      (name.startsWith('three') ? grown : step)(name);
    }
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((name) => [name, []])));

    // The closed section opens under everything above it, and only the buttons below it make room.
    answer = createServer({ names: [] });
    const above = [...places()].filter(([name, [, top]]) => name !== 'the form' && top! < start.get('entitlement-create-carry-open')![1]! + 1);
    await press(byId('entitlement-create-carry-open'));
    const now = places();
    expect(above.length, 'non-vacuous').toBeGreaterThan(10);
    expect(above.filter(([name, was]) => !now.get(name)?.every((n, i) => Math.abs(n - was[i]) <= 0.5)).map(([name]) => name)).toEqual([]);
    expect(now.get('entitlement-create-carry-section')![3]).toBeGreaterThan(100);
    expect(tooWide(form)).toEqual([]);
    expect([scrolls().scrollWidth <= scrolls().clientWidth, dialog().getBoundingClientRect().right <= width], 'nothing scrolls sideways').toEqual([true, true]);
  }, 90_000);

  it('the measurement itself says so when a place follows its words', async () => {
    const style = document.createElement('style');
    style.dataset.testStyle = '';
    style.textContent = '[data-block="notice"] { min-height: 0 !important; }';
    document.head.append(style);
    const messages = await mount(390, 'en', 'atelier');
    const before = places();
    await choose(0, 'Cendana Office');
    await answered(messages);
    expect(moved(before).join('\n')).toMatch(/^entitlement-create-notice: /m);
    expect(moved(before).join('\n')).toMatch(/^entitlement-selection-selected: /m);
  });
});

it('from the keyboard: the boxes, the tiers and the buttons in the order they are read, and Back returns to the button', async () => {
  answer = createServer({ names: [] });
  await mount(1280, 'en', 'atelier');
  nameBox().focus();
  await userEvent.keyboard('Standard Annual Leave, JG1');
  box(1, 0).focus();
  await userEvent.keyboard('{Tab}{Tab}');
  expect(document.activeElement).toBe(box(1, 2));
  await userEvent.keyboard('8{Tab}');
  expect(document.activeElement, 'the last tier cannot be removed, so the next stop adds one').toBe(byId('entitlement-tier-add'));
  await userEvent.keyboard('{Tab}');
  expect(document.activeElement).toBe(byId('entitlement-create-carry-open'));
  await userEvent.keyboard('{Enter}');
  expect(byId('entitlement-create-carry-section').hidden).toBe(false);
  await userEvent.keyboard('{Enter}');
  await userEvent.keyboard('{Tab}');
  expect(byId('entitlement-create-employees').contains(document.activeElement), 'then Employee Selection').toBe(true);
  byId('entitlement-selection-preview').focus();
  await userEvent.keyboard('{Tab}{Tab}');
  expect(document.activeElement, 'past Cancel').toBe(byId('entitlement-create-review'));
  await userEvent.keyboard('{Enter}');
  await screen.findByTestId('entitlement-create-review-step');
  await userEvent.keyboard('{Escape}');
  await vi.waitFor(() => expect(screen.queryByTestId('entitlement-create-review-step')).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(byId('entitlement-create-review')));
});
