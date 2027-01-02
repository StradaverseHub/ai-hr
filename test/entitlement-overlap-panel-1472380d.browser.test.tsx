/**
 * Board 1472380d — THE OVERLAPPED TABLES PANEL HOLDS STILL, and its label and headings fit, measured in a real engine (jsdom
 * computes no layout).
 *
 *  - HR opens it, chooses a table, ticks one and everybody, searches, meets a refusal of every kind, a failed read and a save
 *    that did not get its turn: words, figures and rows change inside places that stand from the first answer on. Every block, box
 *    and button is measured before and after each step, in all six languages at 1280 and 390 wide, and in all three looks. What is
 *    there before the first answer, the title and the buttons, stands where it stood;
 *  - two tables are read whole without a scroll of their own, and the list takes the height that is left: five employees fit;
 *  - nothing is wider than the panel, the confirmation included, and a long list scrolls in its own box with its bar in sight;
 *  - the list of tables: its headings keep whole words at 1440 in every language and look, the label too, and Edit stays in view;
 *  - Tab goes from the tables to the ticks and the button, and the list is scrolled from the keyboard.
 * One case takes a reserved height away and expects the measurement to say so. The server actions are stand-ins. Names are
 * invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const { router, actions } = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  actions: { searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/entitlement-tables', useSearchParams: () => new URLSearchParams() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => actions);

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
import { EntitlementTableList } from '../app/admin/leave-config/entitlement-tables/entitlement-table-list';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { brokenWords } from './helpers/broken-words';
import { tableRow } from './helpers/entitlement-coverage-screens';
import { ALL_STAFF, CHOSEN, JG1, LEAVE_TYPE, OVERLAP_TODAY, overlapServer, type OverlapAsk } from './helpers/entitlement-overlap-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const SCREENS = { 1440: 900, 1280: 900, 390: 844 } as const;
type Width = keyof typeof SCREENS;
/** Every language in the usual look, and the two other looks in the shortest and the longest one. */
const CASES = ([1280, 390] as const).flatMap((width) => [
  ...LOCALES.map((locale) => [width, locale, 'atelier'] as const),
  ...UI_THEMES.filter((look) => look !== 'atelier').flatMap((look) => (['en', 'ta'] as const).map((locale) => [width, locale, look] as const)),
]);

const LONG = { ...ALL_STAFF, name: 'Fictional Integrated Manufacturing and Logistics (Peninsular) Annual Leave for All Staff', overlapping: 12345, employees: 23456 };
const TABLES = [JG1, LONG, CHOSEN];
const NAMES = Array.from({ length: 60 }, (_, i) => (i % 3 ? `Fictional Person ${i}` : `Fictional Person With A Very Long Family Name And Several Given Names ${i}`));
const many = (ask: OverlapAsk) => {
  const answer = overlapServer({ tables: TABLES, names: NAMES })(ask);
  const { overview } = answer.value;
  if (overview) Object.assign(overview, { employees: 12345, matching: ask.search ? overview.matching : 12345, matchingSelected: overview.matchingSelected === 60 ? 12345 : overview.matchingSelected });
  return answer;
};

/** Reads wait until the test lets them come. */
let waiting: { ask: OverlapAsk; resolve: (value: unknown) => void }[] = [];
async function come(value: (ask: OverlapAsk) => unknown = many) {
  await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0), { timeout: 3000 });
  const all = waiting;
  waiting = [];
  await act(async () => { all.forEach((w) => w.resolve(value(w.ask))); });
}

async function mount(width: Width, locale: Locale, look: UiTheme, open = true) {
  await page.viewport(width, SCREENS[width]);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.body.style.margin = '0';
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${open ? `#overlaps-${OVERLAP_TODAY}` : ''}`);
  const messages = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as unknown as typeof en;
  const words = messages.admin.entitlementTemplates;
  const edit = (
    <div className="flex flex-col items-start gap-1">
      <a href="#edit" className="text-sm underline" data-testid="edit">{words.edit}</a>
      <button type="button" className="h-auto! px-0 text-sm underline" data-testid="stop">{words.stop}</button>
    </div>
  );
  const overlap = { employees: 257, asOf: OVERLAP_TODAY };
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages as never}>
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 390 ? 390 : width - 248, padding: width === 390 ? '0 16px' : '0 32px', overflowX: 'clip' }}>
        <EntitlementTableList leaveTypeId={LEAVE_TYPE.id} today={OVERLAP_TODAY} ownTierRules={null} canAdd={false} earlier={[]} overlapsOf={LEAVE_TYPE.name}
          rows={[
            tableRow({ id: 'v1', lineageId: JG1.lineageId, name: JG1.name, eligibility: 'Company: Fictional Integrated Manufacturing and Logistics (Peninsular) Sdn Bhd', overlap, actions: edit }),
            tableRow({ id: 'v2', lineageId: LONG.lineageId, name: LONG.name, eligibility: 'Job Grade: JG1', overlap: { ...overlap, asOf: '2027-01-01' }, actions: edit }),
          ]} />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  if (!open) return messages;
  await screen.findByRole('dialog');
  // The drawer slides in; measured where it comes to stand.
  await act(async () => { await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
  return messages;
}
beforeEach(() => {
  waiting = [];
  actions.searchEntitlementOverlapAction.mockImplementation((ask: OverlapAsk) => new Promise((resolve) => { waiting.push({ ask, resolve }); }));
  actions.followEntitlementTableAction.mockImplementation((ask: OverlapAsk) => new Promise((resolve) => { waiting.push({ ask, resolve }); }));
});
afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  document.head.querySelectorAll('[data-test-style]').forEach((node) => node.remove());
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  await page.viewport(1280, 720);
});

const dialog = () => screen.getByRole('dialog');
const block = (name: string) => dialog().querySelector<HTMLElement>(`[data-block="${name}"]`)!;
const byId = (id: string) => screen.getByTestId(id);
const press = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const radios = () => [...block('tables').querySelectorAll('input')];

type Places = Map<string, readonly number[]>;
/** Every block, and every control outside the cards of the tables and the rows of the list: left, top, width, height. The list ends
 *  higher when the line under it needs more height, so of these two only what has to stand still is measured. */
function places(): Places {
  const out: Places = new Map();
  const free: Record<string, (r: DOMRect) => number[]> = { list: (r) => [r.left, r.top, r.width], message: (r) => [r.left, r.width] };
  const add = (name: string, el: Element) => {
    const r = el.getBoundingClientRect();
    out.set(name, free[name]?.(r) ?? [r.left, r.top, r.width, r.height]);
  };
  dialog().querySelectorAll('[data-block]').forEach((b) => add(b.getAttribute('data-block')!, b));
  add('the panel', dialog());
  if (dialog().querySelector('h3')) {
    add('the question', dialog().querySelector('h3')!);
    add('Select all', byId('entitlement-overlap-all'));
    add('the search', block('list-heading').querySelector('input:not([type="checkbox"])')!);
  }
  const follow = byId('entitlement-overlap-follow');
  add('Cancel', follow.previousElementSibling!);
  add('Follow This Table', follow);
  add('the reason and the count', byId('entitlement-overlap-off').parentElement!);
  return out;
}
const moved = (before: Places) => {
  const after = places();
  return [...before].flatMap(([name, was]) => (after.get(name)?.every((n, i) => Math.abs(n - was[i]) <= 0.5) ? [] : [`${name}: ${was.join(' ')} -> ${after.get(name)?.join(' ') ?? 'gone'}`]));
};
/** The line under the list and the words beside the buttons are read whole, without a scroll, and a list is left above them. */
const cutOff = () => {
  const body = dialog().querySelector<HTMLElement>('[data-drawer-body]')!;
  const words = byId('entitlement-overlap-off').parentElement!;
  return [
    ...(block('message').getBoundingClientRect().bottom > body.getBoundingClientRect().bottom + 0.5 ? ['the line under the list ends below the panel'] : []),
    ...(body.scrollHeight > body.clientHeight ? [`the panel scrolls: ${body.scrollHeight} in ${body.clientHeight}`] : []),
    ...(words.scrollHeight > words.clientHeight ? [`the words beside the buttons: ${words.scrollHeight} in ${words.clientHeight}`] : []),
    ...(block('list').clientHeight < 60 ? [`the list has ${block('list').clientHeight} left`] : []),
  ];
};
/** Nothing is wider than the panel, and the panel is not wider than the screen. */
const tooWide = () => {
  const box = dialog().getBoundingClientRect();
  return [...dialog().querySelectorAll<HTMLElement>('*:not(.sr-only)')]
    .filter((e) => e.getClientRects().length > 0 && (e.getBoundingClientRect().right > box.right + 0.5 || e.getBoundingClientRect().left < box.left - 0.5))
    .map((e) => e.outerHTML.slice(0, 120))
    .concat(box.right > window.innerWidth + 0.5 || box.left < -0.5 ? ['the panel itself'] : []);
};

describe('the panel holds still', () => {
  it.each(CASES)('%i wide, %s, %s', async (width, locale, look) => {
    const messages = await mount(width, locale, look);
    const words = messages.admin.entitlementSelection.overlap;
    const opening = places();
    expect([...opening.keys()]).toEqual(['the panel', 'Cancel', 'Follow This Table', 'the reason and the count']);
    await come();
    const steps: Record<string, string[]> = { 'the first answer': moved(opening) };
    const start = places();
    expect([...start.keys()]).toEqual(expect.arrayContaining(['tables', 'message', 'list-heading', 'list', 'the question', 'Select all', 'the search']));
    const step = (name: string) => { steps[name] = [...moved(start), ...tooWide().map((e) => `too wide: ${e}`), ...cutOff()]; };
    step('the panel drawn');
    expect(radios()).toHaveLength(3);

    await press(radios()[0]);
    step('a table chosen');
    await come();
    step('its employees');
    await press(block('list').querySelectorAll('input')[0]);
    step('a tick');
    await come();
    step('a tick answered');
    await press(byId('entitlement-overlap-all'));
    step('everybody');
    await come();
    step('everybody answered');
    expect(byId('entitlement-overlap-off').textContent).toBe('');
    const search = block('list-heading').querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
    fireEvent.change(search, { target: { value: 'nobody has this name' } });
    step('a search');
    await come();
    expect(block('list').querySelectorAll('tbody tr')).toHaveLength(0);
    step('nobody found');
    fireEvent.change(search, { target: { value: '' } });
    await come((ask) => {
      const answer = many(ask);
      answer.value.overview!.move!.refusal = { code: 'out_of_scope', tables: TABLES.map((x) => x.name) };
      return answer;
    });
    expect(byId('entitlement-overlap-message').textContent).toContain(LONG.name);
    step('tables of other companies');
    await press(radios()[1]);
    await come((ask) => {
      const answer = many(ask);
      answer.value.overview!.move!.refusal = { code: 'table_emptied', tables: TABLES.map((x) => x.name) };
      return answer;
    });
    step('a list of names left with nobody');
    await press(radios()[0]);
    await come(() => ({ ok: false, error: `${words.readFailed} ${words.readFailed} ${words.readFailed}` }));
    step('the read failed');
    await press(block('message').querySelector('button')!);
    step('reading again');
    await come();
    step('read again');

    for (const [name, refusal] of [
      ['busy', { ok: false, error: '', busy: { work: 'recalculating', done: 1046, total: 12345 } }],
      ['stale', { ok: false, error: words.errorStale.replace('{leaveType}', LEAVE_TYPE.name), stale: true }],
    ] as const) {
      await press(byId('entitlement-overlap-follow'));
      expect(byId('entitlement-overlap-confirm-step').textContent).toContain(LONG.name);
      const confirm = byId('entitlement-overlap-confirm');
      const at = confirm.getBoundingClientRect();
      await press(confirm);
      const saving = confirm.getBoundingClientRect();
      steps[`${name}: saving`] = [
        ...tooWide(),
        ...brokenWords(byId('entitlement-overlap-confirm-step').querySelector('thead')!).map((w) => `broken: ${w}`),
        ...([saving.left - at.left, saving.top - at.top, saving.width - at.width].some((n) => Math.abs(n) > 0.5) ? ['Confirm moved'] : []),
      ];
      await come(() => refusal);
      step(`${name}: refused`);
      await come();
      expect(byId('entitlement-overlap-message').textContent).not.toBe('');
      step(`${name}: read again`);
    }
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((name) => [name, []])));

    // The list scrolls in its own box, whose bar is there from the start.
    const list = block('list');
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    expect(getComputedStyle(list).overflowY).toBe('scroll');
    expect(brokenWords(list.querySelector('thead')!)).toEqual([]);
  }, 60_000);

  it('the measurement itself says so when a warning stands above the list and pushes it down', async () => {
    const style = document.createElement('style');
    style.dataset.testStyle = '';
    style.textContent = '[data-block="message"] { order: -1; }';
    document.head.append(style);
    const words = (await mount(390, 'en', 'atelier')).admin.entitlementSelection.overlap;
    await come();
    const before = places();
    await press(radios()[0]);
    await come(() => ({ ok: false, error: `${words.readFailed} ${words.readFailed} ${words.readFailed} ${words.readFailed} ${words.readFailed}` }));
    expect(moved(before).join('\n')).toMatch(/^list: /m);
    expect(moved(before).join('\n')).toMatch(/^Select all: /m);
  });

  it.each([[1280, 'en'], [1280, 'ta'], [390, 'en'], [390, 'ta']] as const)('%i wide, %s: two tables are read without a scroll of their own, and the list takes the height left', async (width, locale) => {
    await mount(width, locale, 'atelier');
    await come(overlapServer({ tables: [JG1, ALL_STAFF], names: NAMES.slice(0, 5) }));
    const tables = block('tables');
    expect(radios()).toHaveLength(2);
    expect(tables.scrollHeight, 'both tables whole').toBeLessThanOrEqual(tables.clientHeight);
    const body = dialog().querySelector<HTMLElement>('[data-drawer-body]')!;
    const free = body.getBoundingClientRect().bottom - parseFloat(getComputedStyle(body).paddingBottom) - block('message').getBoundingClientRect().bottom;
    expect(free, 'no empty height under the last line').toBeLessThanOrEqual(1);
    expect(block('list-heading').getBoundingClientRect().top - tables.getBoundingClientRect().bottom, 'none between the tables and "Select all"').toBeLessThanOrEqual(24);
    const list = block('list');
    if (width === 1280) {
      expect(list.scrollHeight, 'five employees fit').toBeLessThanOrEqual(list.clientHeight);
      expect(byId('entitlement-overlap-below').textContent).toBe('');
    } else expect(list.clientHeight).toBeGreaterThan(160);

    // The longest reasons: read whole, taken from the lower edge of the list, and nothing above moves.
    const words = RAW[locale].admin.entitlementSelection;
    const start = places();
    const high = list.clientHeight;
    const reasons: Record<string, string[]> = {};
    const look = (name: string, says: string) => {
      expect(byId('entitlement-overlap-message').textContent, name).toContain(says);
      reasons[name] = [...moved(start), ...tooWide(), ...cutOff()];
    };
    await press(radios()[0]);
    await press(byId('entitlement-overlap-all'));
    await come((ask) => {
      const answer = overlapServer({ tables: [JG1, ALL_STAFF], names: NAMES.slice(0, 5) })(ask);
      answer.value.overview!.move!.refusal = { code: 'table_emptied', tables: [LONG.name] };
      return answer;
    });
    look('nobody would be left', LONG.name);
    if (width === 390) expect(list.clientHeight, 'the list gives the height').toBeLessThan(high);
    await press(radios()[1]);
    await come(overlapServer({ tables: [JG1, ALL_STAFF], names: NAMES.slice(0, 5) }));
    await press(byId('entitlement-overlap-follow'));
    await press(byId('entitlement-overlap-confirm'));
    await come(() => ({ ok: false, error: '', busy: { work: 'recalculating', done: 1046, total: 12345 } }));
    await come(overlapServer({ tables: [JG1, ALL_STAFF], names: NAMES.slice(0, 5) }));
    look('busy', words.panel.refused.notYet);
    fireEvent.change(block('list-heading').querySelector('input:not([type="checkbox"])')!, { target: { value: 'Fictional' } });
    await come(() => ({ ok: false, error: words.overlap.readFailed }));
    look('not read', words.panel.tryAgain);
    expect(reasons).toEqual(Object.fromEntries(Object.keys(reasons).map((name) => [name, []])));
  });
});

describe('the list of tables', () => {
  it.each(UI_THEMES.flatMap((look) => LOCALES.map((locale) => [look, locale] as const)))('%s, %s: whole words at 1440, and Edit in view', async (look, locale) => {
    await mount(1440, locale, look, false);
    const table = screen.getByRole('table', { name: RAW[locale].admin.entitlementTemplates.list.title });
    const card = table.parentElement!;
    expect(card.scrollWidth, 'no sideways scroll').toBeLessThanOrEqual(card.clientWidth + 1);
    expect(brokenWords(table.querySelector('thead')!), 'the headings').toEqual([]);
    const marks = screen.getAllByTestId('entitlement-overlap-mark');
    expect(marks).toHaveLength(2);
    expect(marks.flatMap(brokenWords), 'the label').toEqual([]);
    for (const mark of marks) {
      expect(mark.getBoundingClientRect().right).toBeLessThanOrEqual(mark.closest('td')!.getBoundingClientRect().right);
      expect(mark.querySelector('svg')!.getBoundingClientRect().width, 'its sign is drawn').toBeGreaterThan(8);
    }
    for (const id of ['edit', 'stop']) for (const el of screen.getAllByTestId(id)) expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(card.getBoundingClientRect().right);
  });

  it.each(LOCALES)('%s: on a phone the list scrolls in its own card and nothing else does', async (locale) => {
    await mount(390, locale, 'atelier', false);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    const mark = screen.getAllByTestId('entitlement-overlap-mark')[0];
    expect(mark.getBoundingClientRect().right, 'the label is read without a scroll').toBeLessThanOrEqual(390);
  });
});

it('from the keyboard: the label, the tables, "Select all", the list and the button', async () => {
  actions.searchEntitlementOverlapAction.mockImplementation(async (ask: OverlapAsk) => many(ask));
  await mount(1280, 'en', 'atelier', false);
  const mark = screen.getAllByTestId('entitlement-overlap-mark')[0];
  mark.focus();
  await userEvent.keyboard('{Enter}');
  await screen.findByRole('dialog');
  await vi.waitFor(() => expect(radios()).toHaveLength(3));
  radios()[0].focus();
  await userEvent.keyboard(' ');
  await vi.waitFor(() => expect(radios()[0].checked).toBe(true));
  await userEvent.keyboard('{ArrowDown}');
  await vi.waitFor(() => expect(radios()[1].checked).toBe(true));
  await userEvent.keyboard('{Tab}');
  expect(document.activeElement).toBe(byId('entitlement-overlap-all'));
  await userEvent.keyboard(' ');
  await userEvent.keyboard('{Tab}{Tab}');
  const list = block('list');
  expect(document.activeElement, 'the list takes the keyboard, so it can be scrolled').toBe(list);
  await userEvent.keyboard('{End}');
  await vi.waitFor(() => expect(list.scrollTop).toBeGreaterThan(0));
  await vi.waitFor(() => expect(byId('entitlement-overlap-follow')).toHaveProperty('disabled', false));
  await userEvent.keyboard('{Escape}');
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await vi.waitFor(() => expect(document.activeElement, 'back where HR was').toBe(mark));
});
