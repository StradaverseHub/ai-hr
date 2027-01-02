/**
 * Board 10581fd1 (part 2) — ONE SAVE FOR ALL THE STEPS OF A LEAVE TYPE, measured in a real engine (jsdom computes no layout and submits no
 * form as a browser does), in the application's own shell:
 *
 *   · HR changes a setting on each of the four steps, is refused, and saves: the three buttons, the message's place, the steps and their
 *     names stay to half a pixel, whatever the bar says and however many dots it carries, in the three looks, from 1280 to 375 pixels,
 *     in English and Tamil. Each dot is seen, beside the name of its step;
 *   · a step that is not shown is not on the screen, and no key reaches it; a problem on it opens it and shows the field;
 *   · Enter in a field saves, once, on every step, and in the drawer of a table, where a required field left empty is shown as well;
 *   · the reminder: its words and its three buttons fit the window in the six languages, the page behind it does not move, and Escape is
 *     Stay, with the focus back where it was;
 *   · the browser's Back off the leave type asks before the router hears of it.
 *
 * What is sent and kept: test/leave-one-save-10581fd1.dom.test.tsx. The bar on one step: test/leave-config-workspace-10581fd1.browser.test.tsx.
 * The real pages: test/leave-one-save-10581fd1-rendered.test.ts. Fictional values only.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, server as browser, userEvent } from 'vitest/browser';

const edge = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn(), updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', async () => (await import('./helpers/entitlement-selection-answers')).selectionActions);
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => createTranslator({ locale: edge.locale, messages: words(edge.locale as Locale) as never, namespace: namespace as never }),
}));
vi.mock('../app/admin/leave-config/types/leave-type-identity', () => ({ replacementSetupOf: async () => null }));
vi.mock('../app/admin/leave-config/types/session-state', () => ({ sessionState: async () => 'alive' }));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/operational-layout.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeScreenHeader } from '../app/admin/leave-config/types/leave-type-screen-header';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import type { LeaveTypeScreenView } from '../lib/leave-configuration-tabs';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { LEAVE_ID, NAME, OneLeaveType, OneSaveServer, STANDARD_TABLE, at as addressOf, inWords, leaveLeaveType, openLeaveType, shownStep, stepBox, storedAnnual } from './helpers/leave-one-save-screen';
import { ApplicationShell, LOOKS, type UiTheme } from './helpers/leave-type-shell';

const RAW = { en, ms, zh, ta, th, vi: vi_ } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const words = (locale: Locale) => fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]);
const STEPS: [LeaveTypeScreenView, 'leaveTypes' | 'leavePolicy' | 'leaveApplicationRules' | 'entitlementTables'][] = [['type', 'leaveTypes'], ['policy', 'leavePolicy'], ['application', 'leaveApplicationRules'], ['tables', 'entitlementTables']];
const nameOf = (view: LeaveTypeScreenView, locale: Locale = 'en') => words(locale).admin.leaveConfigMap.item[STEPS.find(([v]) => v === view)![1]];
const BAR = en.admin.leaveConfigTypes.saveBar;
const SIZES = [[1280, 900], [768, 1024], [375, 812]] as const;

type Look = { size?: readonly [number, number]; locale?: Locale; theme?: UiTheme; href?: string; answer?: (host: OneSaveServer) => SaveLeaveTypeTab };
async function mount({ size = SIZES[0], locale = 'en', theme = 'atelier', href = addressOf('type'), answer }: Look = {}) {
  await page.viewport(...size);
  edge.locale = locale;
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  const host = new OneSaveServer(words(locale), storedAnnual());
  host.answer = answer?.(host) ?? null;
  const header = await LeaveTypeScreenHeader({ type: { id: LEAVE_ID, name: NAME, code: 'ANNUAL_FIC', icon: null, color: null, archivedAt: null, balanceSourceName: null, earningNotInUse: false, noBalance: false } as unknown as Parameters<typeof LeaveTypeScreenHeader>[0]['type'] });
  const opened = openLeaveType(host, href);
  render(inWords(locale, words(locale), (
    <ApplicationShell theme={theme} width={size[0]}>
      <OneLeaveType server={host} {...opened} header={header} foot={null} />
    </ApplicationShell>
  )));
  await document.fonts.ready;
  await settle();
  return host;
}
afterEach(async () => {
  cleanup();
  leaveLeaveType();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const main = () => screen.getByTestId('main');
const body = () => stepBox(shownStep()[0]!)!;
/** The page once nothing runs or scrolls any more. */
const settle = () => act(async () => {
  await new Promise((done) => setTimeout(done, 40));
  let before = '';
  for (let i = 0; i < 60; i++) {
    const now = `${body().scrollTop} ${main().scrollTop}`;
    if (now === before && document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity)) return;
    before = now;
    await new Promise((done) => setTimeout(done, 50));
  }
});
const half = (n: number) => Math.round(n * 2) / 2;
const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(half).join(' '); };
const inside = (inner: Element, outer: Element | DOMRect) => {
  const [a, b] = [inner.getBoundingClientRect(), outer instanceof Element ? outer.getBoundingClientRect() : outer];
  return a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
};
const bar = () => screen.getByTestId('tab-save-bar');
const says = () => screen.getByTestId('tab-save-says');
const saveButton = () => [...bar().querySelectorAll('button')].at(-1)!;
const steps = () => screen.getByTestId('step-progress');
const stepBoxes = () => [...steps().querySelectorAll('li')].map((li) => li.firstElementChild as HTMLElement);
const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
/** The dot of each step that has one on the screen, by its colour's name. */
const dots = () => Object.fromEntries(stepBoxes().flatMap((box, i) => [...box.querySelectorAll('.rounded-full.size-2')].filter(seen).map((dot) => {
  expect(inside(dot, box), 'the dot is in the box of its step').toBe(true);
  expect(half(dot.getBoundingClientRect().width)).toBe(8);
  return [STEPS[i]![0], dot.classList.contains('bg-destructive') ? 'red' : 'amber'];
})));
/** What must stay where it is: the bar with everything in it, the steps with their names, the name of the leave type and the cards' place. */
const frame = () => ({
  bar: at(bar()), says: at(says()), back: at(screen.getByTestId('leave-settings-back')), buttons: [...bar().querySelectorAll('button')].map(at),
  steps: at(steps()), step: stepBoxes().map(at), names: stepBoxes().flatMap((box) => [...box.querySelectorAll('[aria-hidden] > span')].filter(seen).map(at)),
  name: at(screen.getByRole('heading', { level: 1, hidden: true })), cards: at(body()).split(' ').slice(0, 3).join(' '),
});
/** Below the bar, and above the end of the page. */
const onScreen = (el: Element) => {
  const { top, bottom } = el.getBoundingClientRect();
  return [top >= bar().getBoundingClientRect().bottom - 0.5, bottom <= main().getBoundingClientRect().bottom + 0.5];
};
const press = async (el: Element) => { act(() => (el as HTMLElement).click()); await settle(); };
async function go(view: LeaveTypeScreenView) {
  await press(steps().querySelectorAll('li')[STEPS.findIndex(([v]) => v === view)]!.querySelector('a')!);
  await waitFor(() => expect(shownStep()).toEqual([view]));
  await settle();
}
const inStep = <T extends HTMLElement>(view: LeaveTypeScreenView, selector: string) => stepBox(view)!.querySelector<T>(selector)!;
const nameField = () => inStep<HTMLInputElement>('type', 'input[name="name"]:not([type="hidden"])');
const negativeBox = () => inStep<HTMLInputElement>('policy', '[data-testid="policy-negative-balance"] input[type="checkbox"]');
const negativeMax = () => inStep<HTMLInputElement>('policy', 'input[name="maxNegativeBalance"]:not([type="hidden"])');
const noticeField = () => inStep<HTMLInputElement>('application', 'input[name="minAdvanceDays"]');
const defaultTable = () => screen.getByTestId<HTMLSelectElement>('default-table-select');
const drawer = () => screen.getByRole('dialog');
const tableName = () => within(drawer()).getByRole<HTMLInputElement>('textbox', { name: /^Table name/ });
/** Types as HR does, without the page scrolling to the field. */
async function type(el: HTMLInputElement | HTMLSelectElement, value: string) {
  act(() => { el.focus({ preventScroll: true }); fireEvent.change(el, { target: { value } }); });
  await settle();
}
async function save(locale: Locale = 'en') {
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  await press(saveButton());
  const confirm = screen.queryByRole('alertdialog');
  if (confirm) await press(within(confirm).getByRole('button', { name: words(locale).admin.leave.saveConfirmConfirm }));
}
const picture = async (name: string) => {
  if (browser.browser !== 'chromium') return;
  const image = await page.screenshot({ element: document.body, path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
  expect(image.base64.length).toBeGreaterThan(5_000);
  console.info('LEAVE_ONE_SAVE ' + JSON.stringify({ name, png: image.base64 }));
};

describe('10581fd1 · four steps, one Save, and nothing moves', () => {
  const cases = SIZES.flatMap((size) => (['en', 'ta'] as const).flatMap((locale) => LOOKS.map((theme) => [size[0], locale, theme, size] as const)));
  it.each(cases)('at %i pixels, %s, %s: changed on every step, refused, saved', async (width, locale, theme, size) => {
    let answer: SaveLeaveTypeTab = async () => ({ ok: false, errors: [] });
    let finish: (() => void) | null = null;
    const host = await mount({ size, locale, theme, answer: () => (input) => new Promise((done) => { finish = () => void answer(input).then(done); }) });
    const print = (theme === 'atelier' && locale === 'en') || (theme === 'monolith' && width === 768);
    const still = frame();
    const NOT_SAVED = words(locale).admin.leaveConfigTypes.saveBar.notSaved;
    const named = (...views: LeaveTypeScreenView[]) => NOT_SAVED.replace('{steps}', views.map((view) => nameOf(view, locale)).join(', '));

    await type(nameField(), 'Fictional Renamed Leave');
    expect([says().textContent, dots(), frame()]).toEqual([named('type'), { type: 'amber' }, still]);
    await go('policy');
    expect(frame(), 'another step').toEqual(still);
    await press(negativeBox());
    await type(negativeMax(), '5');
    expect([says().textContent, dots(), frame()]).toEqual([named('type', 'policy'), { type: 'amber', policy: 'amber' }, still]);
    await go('application');
    await type(noticeField(), '7');
    if (print) await picture(`one-save-changed-${width}-${locale}-${theme}`);
    await go('tables');
    await type(defaultTable(), STANDARD_TABLE);
    const all = { type: 'amber', policy: 'amber', application: 'amber', tables: 'amber' };
    expect([says().textContent, dots(), frame()]).toEqual([named('type', 'policy', 'application', 'tables'), all, still]);
    expect(says().scrollWidth, 'four names, and no word is wider than its place').toBeLessThanOrEqual(says().clientWidth);
    for (const el of [main(), body()]) expect(el.scrollWidth, 'nothing slides sideways').toBeLessThanOrEqual(el.clientWidth);
    if (print) await picture(`one-save-tables-${width}-${locale}-${theme}`);

    // Refused for a card of Leave Policy and one of Application Rules: Leave Policy opens, with the card on the screen.
    answer = async (input) => ({ ok: false, errors: input.cards.flatMap((card, index) => (card.kind === 'negativeBalance' || card.entries.some(([field]) => field === 'minAdvance') ? [{ index, error: 'Fictional refusal of this card.' }] : [])) });
    await save(locale);
    await waitFor(() => expect(finish).not.toBeNull());
    expect(saveButton().getAttribute('aria-busy')).toBe('true');
    expect(frame(), 'saving').toEqual(still);
    await act(async () => { finish!(); });
    await waitFor(() => expect(shownStep()).toEqual(['policy']));
    await settle();
    expect(dots()).toEqual({ ...all, policy: 'red', application: 'red' });
    expect(within(says()).getByRole('alert')).toHaveTextContent(words(locale).admin.leaveConfigTypes.saveBar.failed.replace('{steps}', [nameOf('policy', locale), nameOf('application', locale)].join(', ')));
    const refused = within(negativeMax().closest('form')!).getByRole('alert');
    // Safari starts to scroll a moment later than the others.
    await waitFor(() => expect(onScreen(refused), 'the message of the card is on the screen').toEqual([true, true]));
    await settle();
    // On a phone the page itself scrolls to the card; the bar stays at its top.
    if (width >= 640) expect(frame(), 'refused').toEqual(still);
    else expect(bar().getBoundingClientRect().top).toBeGreaterThanOrEqual(main().getBoundingClientRect().top - 0.5);
    if (print) await picture(`one-save-refused-${width}-${locale}-${theme}`);
    expect([nameField().value, negativeMax().value, noticeField().value, defaultTable().value], 'and everything HR typed is still there').toEqual(['Fictional Renamed Leave', '5.00', '7', STANDARD_TABLE]);

    // Saved: from the top of the page again, as at the start of the step.
    answer = (input) => host.commit(input);
    finish = null;
    main().scrollTop = 0;
    body().scrollTop = 0;
    await save(locale);
    await waitFor(() => expect(finish).not.toBeNull());
    await act(async () => { finish!(); });
    await waitFor(() => expect(says()).toHaveTextContent(words(locale).admin.leaveConfigTypes.saveBar.saved));
    await settle();
    main().scrollTop = 0;
    await settle();
    expect([dots(), frame()], 'saved').toEqual([{}, still]);
    expect(host.stored).toMatchObject({ type: { name: 'Fictional Renamed Leave', maxNegativeBalance: 5, minAdvanceDays: 7 }, defaultTable: STANDARD_TABLE });
    await go('type');
    expect([dots(), frame()], 'and the first step as at the start').toEqual([{}, still]);
  }, 120_000);
});

describe('10581fd1 · a choice on one step greys what it leaves without use on another', () => {
  const cases = SIZES.flatMap((size, i) => (['en', 'ta'] as const).map((locale, j) => [size[0], locale, LOOKS[(i + j) % LOOKS.length]!, size] as const));
  it.each(cases)('at %i pixels, %s, %s: No Balance, not saved yet, greys the cycle, the earning method, the scheduler and Allow proration, and nothing there moves', async (width, locale, theme, size) => {
    await mount({ size, locale, theme, href: addressOf('policy') });
    const T = words(locale).admin.leaveConfigTypes.entitlementType;
    const parts = () => ['step1-leave-cycle', 'policy-earning', 'automatic-scheduler', 'allow-proration'].map((id) => inStep('policy', `[data-testid="${id}"]`));
    const forms = () => [...new Set(parts().flatMap((part) => [part.closest('form') ?? part.querySelector('form')!]))];
    const places = () => parts().flatMap((part) => [part, ...part.querySelectorAll('h3, legend, label, p, button, input:not([type="hidden"])')].filter(seen).map(at));
    // Read from the top of the step: another step was on the screen in between.
    const top = async () => { main().scrollTop = 0; body().scrollTop = 0; await settle(); };
    await top();
    const [before, still] = [places(), frame()];
    expect([forms().length, before.length > 30]).toEqual([4, true]);
    const grey = () => forms().map((form) => [form.inert, getComputedStyle(form).opacity]);
    expect(grey()).toEqual(forms().map(() => [false, '1']));
    await go('type');
    await press(within(stepBox('type')!).getByRole('radio', { name: T.none }));
    await go('policy');
    await top();
    expect(grey()).toEqual(forms().map(() => [true, '0.5']));
    expect([places(), dots(), frame()]).toEqual([before, { type: 'amber' }, still]);
    if (theme === 'atelier') await picture(`one-save-no-balance-${width}-${locale}-${theme}`);
    await go('type');
    await press(within(stepBox('type')!).getByRole('radio', { name: T.balance }));
    await go('policy');
    await top();
    expect([grey(), places(), dots()]).toEqual([forms().map(() => [false, '1']), before, {}]);
  }, 60_000);
});

describe('10581fd1 · a step that is not shown', () => {
  it('is not on the screen, and Tab never reaches it', async () => {
    await mount();
    for (const view of ['policy', 'application', 'tables', 'type'] as const) await go(view);
    const hidden = (['policy', 'application', 'tables'] as const).map((view) => stepBox(view)!);
    expect(hidden.map((el) => [el.hidden, el.inert, el.checkVisibility(), el.offsetHeight])).toEqual(hidden.map(() => [true, true, false, 0]));
    // From the way back through the whole page and out of it.
    screen.getByTestId('leave-settings-back').focus();
    const reached = new Set<Element>();
    for (let i = 0; i < 120; i++) {
      await userEvent.keyboard('{Tab}');
      const el = document.activeElement;
      if (!el || el === document.body || reached.has(el)) break;
      reached.add(el);
    }
    expect([...reached].filter((el) => stepBox('type')!.contains(el)).length, 'the fields of the step on the screen').toBeGreaterThan(0);
    expect([...reached].filter((el) => hidden.some((box) => box.contains(el))).map((el) => el.outerHTML.slice(0, 80))).toEqual([]);
  }, 60_000);

  it.each(SIZES)('at %i by %i pixels: a required field left empty there opens the step and is on the screen, with the focus', async (width, height) => {
    const host = await mount({ size: [width, height], href: addressOf('policy') });
    await press(negativeBox());
    await go('type');
    await save();
    await waitFor(() => expect(shownStep()).toEqual(['policy']));
    await settle();
    expect(host.saves).toEqual([]);
    expect(document.activeElement).toBe(negativeMax());
    expect(says().textContent).toBe('Nothing was saved. Correct 1 field on Leave Policy.');
    await waitFor(() => expect(onScreen(negativeMax()), `${at(negativeMax())} in ${at(main())} under ${at(bar())}, scrolled ${main().scrollTop} of ${main().scrollHeight}, step ${body().scrollTop} of ${body().scrollHeight}`).toEqual([true, true]));
  }, 60_000);

  // 45febbb2: a table is changed in its drawer, over the steps, and saved there.
  it.each(SIZES)('at %i by %i pixels: a required field left empty in the drawer of a table comes into view there, with the focus', async (width, height) => {
    const host = await mount({ size: [width, height], href: addressOf('tables', { editTemplate: STANDARD_TABLE }) });
    const area = drawer().querySelector<HTMLElement>('[data-drawer-body]')!;
    await type(tableName(), '');
    area.scrollTop = area.scrollHeight;
    await settle();
    expect(inside(tableName(), area), 'scrolled away').toBe(false);
    await press(screen.getByTestId('entitlement-drawer-save'));
    expect(host.saves).toEqual([]);
    expect(document.activeElement).toBe(tableName());
    await waitFor(() => expect(inside(tableName(), area), `${at(tableName())} in ${at(area)}`).toBe(true));
  }, 60_000);
});

describe('10581fd1 · Enter saves', () => {
  it.each<[string, string, () => HTMLInputElement, string, boolean]>([
    ['the name on Basic Information, after "Save changes?"', addressOf('type'), nameField, 'Fictional Renamed Leave', true],
    ['a number on Application Rules', addressOf('application'), noticeField, '7', false],
  ])('%s: once, as the button does', async (_, href, field, value, asks) => {
    const host = await mount({ href });
    await userEvent.fill(field(), value);
    await settle();
    field().focus();
    await userEvent.keyboard('{Enter}');
    await settle();
    if (asks) await press(within(screen.getByRole('alertdialog')).getByRole('button', { name: en.admin.leave.saveConfirmConfirm }));
    await waitFor(() => expect(says()).toHaveTextContent(BAR.saved));
    expect(host.saves.map((sent) => sent.cards.length)).toEqual([1]);
    expect(field().value).toBe(value);
    expect(window.location.pathname + window.location.search, 'and the browser sent no form of its own').toBe(href);
  });

  it('the name of a table in its drawer: once, and the drawer closes', async () => {
    const host = await mount({ href: addressOf('tables', { editTemplate: STANDARD_TABLE }) });
    await userEvent.fill(tableName(), 'Fictional Table');
    await settle();
    tableName().focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
    expect(host.saves.map((sent) => sent.cards.map((card) => card.kind))).toEqual([['table']]);
    expect(host.stored.tables[STANDARD_TABLE]!.name).toBe('Fictional Table');
    expect(window.location.pathname + window.location.search, 'and the browser sent no form of its own').toBe(addressOf('tables'));
  });

  it('with changes on two steps, all of them; with none, nothing', async () => {
    const host = await mount({ href: addressOf('policy') });
    negativeBox().focus();
    await userEvent.keyboard('{Enter}');
    await settle();
    expect([host.saves.length, negativeBox().checked], 'a tick box is not ticked by it').toEqual([0, false]);
    await press(negativeBox());
    await userEvent.fill(negativeMax(), '5');
    await go('application');
    await userEvent.fill(noticeField(), '7');
    noticeField().focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(says()).toHaveTextContent(BAR.saved));
    expect(host.saves.map((sent) => sent.cards.map((card) => card.kind))).toEqual([['negativeBalance', 'type']]);
  });
});

describe('10581fd1 · the browser\'s Back', () => {
  it('off a leave type with unsaved changes: HR is asked before the router hears of it, and goes where it leads only when leaving', async () => {
    const LIST = '/admin/leave-config/types';
    window.history.pushState(null, '', LIST);
    window.history.pushState(null, '', addressOf('policy'));
    // As the router does, it listens before the screen is there, and not in the capture phase.
    const router = vi.fn();
    window.addEventListener('popstate', router);
    await mount({ href: addressOf('policy') });
    await press(negativeBox());
    await userEvent.fill(negativeMax(), '5');
    for (const answer of [en.admin.leave.workspaceLeaveUnsavedStay, en.admin.leave.workspaceLeaveUnsavedLeave]) {
      window.history.back();
      const dialog = await screen.findByRole('alertdialog');
      await settle();
      expect([router.mock.calls.length, window.location.pathname + window.location.search, Number(negativeMax().value)]).toEqual([0, addressOf('policy'), 5]);
      await press(within(dialog).getByRole('button', { name: answer }));
    }
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe(LIST));
    expect(router).toHaveBeenCalledTimes(1);
    window.removeEventListener('popstate', router);
  });
});

describe('10581fd1 · the reminder', () => {
  const cases = SIZES.flatMap((size) => LOCALES.map((locale) => [size[0], locale, size] as const));
  it.each(cases)('at %i pixels, %s: its words and its three buttons fit, nothing behind it moves, and Escape stays', async (width, locale, size) => {
    const theme = width === 768 ? 'monolith' : 'atelier';
    await mount({ size, locale, theme });
    for (const [view] of STEPS.slice(1)) await go(view);
    await type(defaultTable(), STANDARD_TABLE);
    await go('application');
    await type(noticeField(), '7');
    const still = frame();
    const back = screen.getByTestId('leave-settings-back');
    back.focus({ preventScroll: true });
    await press(back);
    const dialog = screen.getByRole('alertdialog');
    const t = words(locale).admin.leave;
    expect(dialog).toHaveTextContent(t.workspaceSaveFirstTitle.replace('{name}', NAME));
    expect(dialog).toHaveTextContent(t.workspaceSaveFirstDescription.replace('{steps}', [nameOf('application', locale), nameOf('tables', locale)].join(', ')));
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([t.workspaceLeaveUnsavedStay, t.workspaceLeaveUnsavedLeave, t.save]);
    expect(inside(dialog, new DOMRect(0, 0, ...size)), 'inside the window').toBe(true);
    for (const el of [...buttons, ...dialog.querySelectorAll('h2, p')]) {
      expect(inside(el, dialog), `${el.textContent}: inside the dialog`).toBe(true);
      expect(el.scrollWidth, `${el.textContent}: whole`).toBeLessThanOrEqual(el.clientWidth + 1);
    }
    if (locale === 'en' || (locale === 'ta' && width === 375)) await picture(`one-save-reminder-${width}-${locale}`);
    expect(frame(), 'the page behind it').toEqual(still);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await settle();
    expect(document.activeElement, 'the focus is back').toBe(back);
    expect([frame(), noticeField().value, defaultTable().value]).toEqual([still, '7', STANDARD_TABLE]);
  }, 60_000);
});
