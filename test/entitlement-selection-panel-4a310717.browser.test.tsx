/**
 * Boards 4a310717, 45febbb2 — EMPLOYEE SELECTION IN THE DRAWER OF A TABLE HOLDS STILL, measured in a real engine (jsdom computes no
 * layout).
 *
 * HR picks filters, switches between By group and By name, opens the preview, types, ticks, reads the names behind a figure, meets a
 * conflict, a failed read and a refused save. Words, figures and rows change inside places that are there from the start, before the
 * first answer has come: every block, box and button is measured before and after each step, in all six languages, at 1280 and 390
 * wide. Three things open because HR or the server asks for it, and what stands over them does not move: More filters, the preview, and
 * the reason of a refused save. The last case takes a reserved height away and expects the measurement to say so. The server is a
 * stand-in. All names are invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn(), updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', async () => (await import('./helpers/entitlement-selection-answers')).selectionActions);

import '../app/globals.css';
// The theme file holds the shell's margins and field rules; without it this is not the layout people see.
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { EntitlementSelectionPage, SelectionCheckRow } from '../packs/leave/service';
import { selectionActions, selectionCheck, selectionPage, selectionRow, tableLine } from './helpers/entitlement-selection-answers';
import { OneLeaveType, OneSaveServer, STANDARD_TABLE, at, inWords, leaveLeaveType, openLeaveType, storedAnnual } from './helpers/leave-one-save-screen';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const SCREENS = { 1280: 900, 390: 844 } as const;
type Width = keyof typeof SCREENS;
const WIDTHS: Width[] = [1280, 390];
const CASES = WIDTHS.flatMap((width) => (Object.keys(RAW) as Locale[]).map((locale) => [width, locale] as const));

const LONG = 'Fictional Integrated Manufacturing and Logistics (Peninsular) Sdn Bhd';
const options = (n: number, name: string) => Array.from({ length: n }, (_, i) => ({ value: `${name}-${i}`, label: `${name} ${i}` }));
const FILTERS = [
  { name: 'companyIds', label: 'Company', options: options(12, LONG) },
  { name: 'departmentIds', label: 'Department', options: options(5, 'Fictional Department') },
  { name: 'gradeIds', label: 'Job Grade', options: options(12, 'Grade') },
  { name: 'employmentTypes', label: 'Employment Type', options: options(3, 'Fictional type') },
  ...['Branch', 'Division', 'Job Level', 'Confirmation Status', 'Nationality', 'Position'].map((label, i) => ({ name: `more${i}`, label, options: options(4, label) })),
];
const LIMITS = [{ name: 'hiredFrom', label: 'Hired on or after', options: [] }, { name: 'minYearsOfService', label: 'Years of service — at least', options: [] }, { name: 'genders', label: 'Gender', options: [{ value: 'female', label: 'Female' }] }];
const table = (n: number, name = `Fictional Senior Management and Regional Directors ${n}`) => ({ lineageId: `00000000-0000-4000-8000-00000000000${n}`, name });
const OFFICE = { lineageId: STANDARD_TABLE, name: 'Fictional Office Staff' };

const row = (n: number, over: Partial<SelectionCheckRow> = {}) => selectionRow(n, {
  name: n % 3 ? `Fictional Person ${n}` : `Fictional Person With A Very Long Family Name And Several Given Names ${n}`, company: LONG, jobGrade: 'Grade 4', selected: n % 2 === 0, tableNow: OFFICE, tableAfter: OFFICE, inGroup: true, ...over,
});
const THREE = [2, 3, 4].map((n) => table(n));
const check = (over: Parameters<typeof selectionCheck>[0] = {}) => selectionCheck({ tables: [tableLine(OFFICE, { before: 12, after: 12 })], ...over });
const FIFTY = Array.from({ length: 50 }, (_, i) => i);
const ANSWERS = {
  plain: { rows: FIFTY.map((i) => row(i)), more: true, matching: 309, ticks: { selected: 12, selectable: 297 }, check: check() },
  nobody: { rows: [], matching: 0, check: check({ chosen: 0 }) },
  conflict: {
    rows: FIFTY.map((i) => row(i, { tableNow: THREE[i % 3], tableAfter: THREE[i % 3], other: THREE[i % 3] })), more: true, matching: 12345, ticks: { selected: 12345, selectable: 11111 },
    check: check({ chosen: 12345, inOther: { employees: 12345, tables: THREE.map((x) => ({ ...x, employees: 4115 })) }, joining: 12345, leaving: { employees: 2345, to: [...THREE, null].map((x) => ({ table: x, employees: 586 })) }, withoutTable: { before: 9, after: 23456, joining: 23450, leaving: 3 }, takenOut: { staying: 1234, puttingBack: 123 } }),
  },
  later: { rows: [row(1)], matching: 1, check: check({ startsLater: true, asOf: '2027-02-01', later: { ...table(5), startsOn: '2027-04-01', employees: 1234 } }) },
  'one company': { rows: [row(1)], matching: 1, check: check({ someCompaniesOnly: true, refusal: 'company_needed' }) },
  'out of scope': { rows: [row(1)], matching: 1, check: check({ someCompaniesOnly: true, refusal: 'out_of_scope' }) },
  moves: { rows: [row(1)], matching: 1, check: check({ joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 },
    tables: [tableLine(OFFICE, { before: 51, after: 40, joining: 4, leaving: 15 }), ...THREE.map((x) => tableLine(x, { before: 5, after: 5 }))] }) },
} satisfies Record<string, Partial<EntitlementSelectionPage>>;

/** Answers wait until the test lets them come. */
type Reading = Awaited<ReturnType<typeof selectionActions.searchEntitlementSelectionAction>>;
let waiting: ((value: Reading) => void)[] = [];
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** The read the last step asked for has been sent, and is answered now. */
async function come(value: Reading) {
  await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0), { timeout: 3000 });
  const all = waiting;
  waiting = [];
  await act(async () => { all.forEach((resolve) => resolve(value)); });
}
/** A slow browser sends a read of its own between two quick steps, and that one's answer is ignored. So until the last one has come. */
async function answer(name: keyof typeof ANSWERS) {
  do await come(selectionPage(ANSWERS[name]));
  while (byId('entitlement-selection-selected').className.includes('opacity-50') || dialog().querySelector('[data-block="list"][aria-busy="true"]'));
}

let server: OneSaveServer;
type Criteria = Record<string, unknown>;
async function mount(width: Width, locale: Locale, criteria: Criteria = { gradeIds: ['Grade-1'] }) {
  await page.viewport(width, SCREENS[width]);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const messages = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as unknown as typeof en;
  const stored = storedAnnual();
  server = new OneSaveServer(messages, { ...stored, tables: { [STANDARD_TABLE]: { name: OFFICE.name, days: '18.00', validFrom: '2026-01-01', selection: { mode: 'criteria', criteria, rules: 1 } } } });
  server.drawer = { filterFields: FILTERS, limitFields: LIMITS, today: '2027-01-01' };
  render(inWords(locale, messages, <OneLeaveType server={server} {...openLeaveType(server, at('tables', { editTemplate: STANDARD_TABLE }))} />));
  await document.fonts.ready;
  await vi.waitFor(() => expect(byId('entitlement-selection-choice')).toBeTruthy());
  // The drawer slides in; measured where it comes to stand.
  await act(async () => { await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
  return messages.admin.entitlementSelection;
}
beforeEach(() => {
  waiting = [];
  selectionActions.searchEntitlementSelectionAction.mockImplementation(() => new Promise((resolve) => { waiting.push(resolve); }));
});
afterEach(async () => {
  leaveLeaveType();
  cleanup();
  selectionActions.searchEntitlementSelectionAction.mockReset();
  document.head.querySelectorAll('[data-test-style]').forEach((node) => node.remove());
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const dialog = () => screen.getByRole('dialog');
const scrolls = () => dialog().querySelector<HTMLElement>('[data-drawer-body]')!;
const block = (name: string) => dialog().querySelector<HTMLElement>(`[data-block="${name}"]`)!;
/** The buttons of the three filters, not those inside a list that is open. */
const triggers = () => block('filters').querySelectorAll('button[aria-labelledby]');
const byId = (id: string) => screen.getByTestId(id);
const press = (element: Element) => act(async () => { (element as HTMLElement).click(); });
const closeLists = () => act(async () => { fireEvent.mouseDown(document.body); });
const search = () => block('list-heading').querySelector('input')!;

type Places = Map<string, readonly number[]>;
/** Every block, and every control outside the rows of the list: left, top on the drawer's page, width, height. The list ends where its
 *  rows end, so its height is its own. */
function places(): Places {
  const out: Places = new Map();
  // Scrolled to its top, so the bar that stays in view stands in its own place.
  scrolls().scrollTop = 0;
  const add = (label: string, element: Element) => {
    const box = element.getBoundingClientRect();
    if (box.width > 0 || box.height > 0) out.set(label, [box.left, box.top, box.width, ...(label === 'list' ? [] : [box.height])].map((n) => Math.round(n * 2) / 2));
  };
  dialog().querySelectorAll('[data-block]').forEach((b) => add(b.getAttribute('data-block')!, b));
  block('mode').querySelectorAll('label, [data-testid]').forEach((e, i) => add(`mode control ${i + 1}`, e));
  triggers().forEach((e, i) => add(`filter ${i + 1}`, e));
  block('everyone').querySelectorAll('button, input').forEach((e, i) => add(`everyone control ${i + 1}`, e));
  block('selected').querySelectorAll('p, button').forEach((e, i) => add(`selected control ${i + 1}`, e));
  block('figures')?.querySelectorAll('button').forEach((e, i) => add(`figure ${i + 1}`, e));
  block('list-heading')?.querySelectorAll('p, input').forEach((e, i) => add(`list control ${i + 1}`, e));
  for (const id of ['entitlement-drawer-says', 'entitlement-drawer-cancel', 'entitlement-drawer-save']) add(id, byId(id));
  return out;
}
const moved = (before: Places, but: readonly string[] = []) => {
  const after = places();
  return [...before].flatMap(([label, was]) => {
    const is = after.get(label);
    return but.includes(label) || is?.every((n, i) => Math.abs(n - was[i]!) <= 0.5) ? [] : [`${label}: ${was.join(' ')} -> ${is?.join(' ') ?? 'gone'}`];
  });
};
/** Nothing is wider than the drawer, and the drawer is not wider than the screen. */
const tooWide = () => {
  const panel = dialog().getBoundingClientRect();
  return [...dialog().querySelectorAll<HTMLElement>('[data-block], [data-block] *:not(.sr-only), [data-testid]')]
    .filter((e) => e.getClientRects().length > 0 && (e.getBoundingClientRect().right > panel.right + 0.5 || e.getBoundingClientRect().left < panel.left - 0.5))
    .map((e) => e.outerHTML.slice(0, 120))
    .concat(panel.right > window.innerWidth + 0.5 || panel.left < -0.5 ? ['the drawer itself'] : []);
};
/** What a refused save moves: what stands under its reason on the card, with the preview open all there is below it, and the line in the
 *  drawer's foot, which grows upwards. The buttons beside it, and the choice itself, stay. */
const AFTER_REFUSAL = ['entitlement-drawer-says'];
const UNDER = ['selected', 'selected control 1', 'selected control 2', 'selected control 3', 'selected control 4', 'figures', 'figure 1', 'figure 2', 'figure 3', 'figure 4', 'figure 5', 'list-heading', 'list control 1', 'list control 2', 'list-note', 'list'];

describe('the drawer holds still', () => {
  it.each(CASES)('%i wide, %s: filters, the preview, typing, both ways of choosing, a conflict, a failure and a save move nothing', async (width, locale) => {
    const words = await mount(width, locale);
    let start = places();
    const steps: Record<string, string[]> = {};
    const step = (name: string, but?: readonly string[]) => { steps[name] = [...moved(start, but), ...tooWide().map((e) => `too wide: ${e}`)]; };
    expect([...start.keys()], 'measured before the first answer').toEqual(expect.arrayContaining(['mode', 'filters', 'filter 3', 'everyone', 'sentence', 'counts-from', 'message', 'selected', 'selected control 4', 'entitlement-drawer-save']));
    expect(start.has('list'), 'no place for names before HR asks for them').toBe(false);
    await answer('plain');
    step('the first answer');
    await press(byId('entitlement-selection-preview'));
    step('the preview asked for');
    start = new Map([...start, ...places()]);
    expect([...start.keys()]).toEqual(expect.arrayContaining(['figures', 'figure 5', 'list-heading', 'list control 2', 'list-note', 'list']));
    await answer('plain');
    step('the names');

    for (const typed of ['f', 'fi', 'fictional person']) {
      fireEvent.change(search(), { target: { value: typed } });
      step(`typing ${typed}`);
    }
    await answer('nobody');
    step('nobody matches');

    const filters = [...triggers()];
    for (const i of [0, 1]) {
      await press(filters[i]!);
      step(`filter ${i + 1} open`);
      const boxes = [...block('filters').querySelectorAll('input[type="checkbox"]')];
      expect(boxes.length).toBeGreaterThan(9);
      for (const box of boxes.slice(0, 9)) await press(box);
      await closeLists();
      step(`nine values in filter ${i + 1}, not answered yet`);
    }
    await answer('conflict');
    expect(byId('entitlement-selection-message').textContent).toContain(THREE[2]!.name);
    step('three other tables, and employees taken out');
    for (const name of ['inOther', 'joining', 'leaving', 'noTable', 'chosen']) {
      await press(byId(`selection-figure-${name}`));
      step(`${name} asked for`);
      await answer('conflict');
      step(`${name} listed`);
    }
    await press(block('everyone').querySelector('input')!);
    step('all active employees');
    await come({ ok: false, error: `${words.panel.readFailed} ${words.panel.readFailed}` });
    expect(screen.getByRole('alert').textContent).toContain(words.panel.tryAgain);
    step('the read failed');
    await press(screen.getByRole('alert').querySelector('button')!);
    step('reading again');
    for (const name of ['later', 'one company', 'out of scope'] as const) {
      await answer(name);
      step(name);
      fireEvent.change(search(), { target: { value: name } });
    }
    await answer('plain');

    await press(block('list').querySelectorAll('input')[0]!);
    step('a tick in the group');
    await answer('plain');
    await press(block('mode').querySelectorAll('input')[1]!);
    step('by name');
    await answer('plain');
    await press(block('list').querySelectorAll('input')[1]!);
    step('a tick');
    await answer('conflict');
    step('a tick answered');
    await press(byId('entitlement-selection-select-all'));
    step('Select All');
    await answer('plain');

    const saves: ((value: unknown) => void)[] = [];
    server.answer = () => new Promise((resolve) => { saves.push(resolve as (value: unknown) => void); });
    await press(byId('entitlement-drawer-save'));
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    step('saving');
    // 0daeb440: the longest thing a refused save says. It stands on the card, over what is under it, which goes down together.
    await act(async () => { saves[0]!({ ok: false, errors: [{ index: 0, error: words.errorStale.replace('{leaveType}', 'Fictional Annual Leave'), code: 'stale' }] }); });
    step('refused', [...UNDER, ...AFTER_REFUSAL]);
    const down = new Set(UNDER.map((name) => places().get(name)![1]! - start.get(name)![1]!));
    expect(Math.max(...down) - Math.min(...down), 'together').toBeLessThanOrEqual(0.5);
    await answer('plain');
    step('refused, read again', [...UNDER, ...AFTER_REFUSAL]);
    await press(block('mode').querySelectorAll('input')[0]!);
    await answer('plain');
    // The reason stays on the card until the next save.
    step('by group again', [...UNDER, ...AFTER_REFUSAL]);
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((name) => [name, []])));
  }, 90_000);

  it.each(CASES)('%i wide, %s: a group with limits of its own, and taking them off', async (width, locale) => {
    await mount(width, locale);
    const start = places();
    leaveLeaveType();
    cleanup();
    await mount(width, locale, { gradeIds: ['Grade-1'], hiredFrom: '2020-01-01', minYearsOfService: 2, genders: ['female'] });
    const steps: Record<string, string[]> = { opened: moved(start) };
    for (let left = 3; left > 0; left--) {
      const remove = byId('entitlement-selection-kept').querySelectorAll('button');
      expect(remove).toHaveLength(left);
      await press(remove[0]!);
      steps[`${left - 1} left`] = moved(start);
    }
    expect(screen.queryByTestId('entitlement-selection-kept')).toBeNull();
    expect(steps).toEqual({ opened: [], '2 left': [], '1 left': [], '0 left': [] });
  });

  it.each(CASES)('%i wide, %s: More filters opens downwards, the preview has no scroll area of its own, and the question before the save fits', async (width, locale) => {
    await mount(width, locale);
    await answer('moves');
    const start = places();
    const above = ['mode', 'filters', 'filter 1', 'filter 3', 'everyone', 'everyone control 1', 'entitlement-drawer-says', 'entitlement-drawer-cancel', 'entitlement-drawer-save'];
    const below = ['sentence', 'counts-from', 'message', 'selected'];
    await press(block('everyone').querySelector('button')!);
    expect(block('more-filters').querySelectorAll('button')).toHaveLength(7);
    const open = places();
    for (const name of above) expect(open.get(name), name).toEqual(start.get(name));
    const down = new Set(below.map((name) => open.get(name)![1]! - start.get(name)![1]!));
    expect([...down].every((n) => n > 0), 'everything under it moves down').toBe(true);
    expect(Math.max(...down) - Math.min(...down), 'together').toBeLessThanOrEqual(0.5);
    expect(tooWide()).toEqual([]);
    await press(block('everyone').querySelector('button')!);
    expect(moved(start)).toEqual([]);

    await press(byId('entitlement-selection-preview'));
    await answer('plain');
    const names = byId('entitlement-selection-names');
    expect([...names.querySelectorAll<HTMLElement>('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY)).map((e) => e.outerHTML.slice(0, 120))).toEqual([]);
    // Far down the names, how many are selected and the two buttons for everybody stay in view, at the top of the drawer's page.
    scrolls().scrollTop = scrolls().scrollHeight;
    await act(() => pause(50));
    const bar = byId('entitlement-selection-bar').getBoundingClientRect();
    const area = scrolls().getBoundingClientRect();
    expect([Math.abs(bar.top - area.top) <= 1, bar.bottom < area.bottom]).toEqual([true, true]);

    // One of them unticked: a change, so there is something to save.
    await press(block('list').querySelectorAll('input')[0]!);
    await answer('moves');
    await press(byId('entitlement-drawer-save'));
    await vi.waitFor(() => expect(byId('entitlement-selection-confirm-step').textContent).toContain(THREE[2]!.name));
    expect([scrolls().scrollTop, tooWide()]).toEqual([0, []]);
  });

  it('the measurement itself says so when a place follows its words', async () => {
    const style = document.createElement('style');
    style.dataset.testStyle = '';
    style.textContent = '[data-block="message"] { height: auto !important; }';
    document.head.append(style);
    await mount(390, 'en');
    await answer('plain');
    const before = places();
    await press(byId('entitlement-selection-preview'));
    await answer('conflict');
    expect(moved(before).join('\n')).toMatch(/^message: /m);
    expect(moved(before).join('\n')).toMatch(/^selected: /m);
    await act(() => pause(0));
  });
});
