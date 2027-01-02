/**
 * Board 4a310717 — SELECT ELIGIBLE EMPLOYEES HOLDS STILL, measured in a real engine (jsdom computes no layout).
 *
 * HR types, picks filters, switches between By group and By name, ticks, reads the names behind a figure, meets a conflict, a
 * failed read and a refused save. Words, figures and rows change inside places that are there from the start, before the first
 * answer has come: every block, box and button is measured before and after each step, in all six languages, at 1280 and 390 wide.
 * More filters is the one block that opens; what stands under it moves down together and what stands over it does not. The last
 * case takes a reserved height away and expects the measurement to say so. The server actions are stand-ins. All names are invented.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { router, actions } = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() },
  actions: { searchEntitlementSelectionAction: vi.fn(), saveEntitlementSelectionAction: vi.fn(), listEntitlementSelectionSourcesAction: vi.fn(), listEntitlementTableEmployeesAction: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/entitlement-tables', useSearchParams: () => new URLSearchParams() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => actions);

import '../app/globals.css';
// The theme file holds the shell's margins and field rules; without it this is not the layout people see.
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { EntitlementSelectionDrawer, type EntitlementSelectionDrawerProps } from '../app/admin/leave/entitlements/templates/entitlement-selection-drawer';
import type { EntitlementSelectionCheck, EntitlementSelectionPage, SelectionCheckRow } from '../packs/leave/service';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const SCREENS = { 1280: 900, 390: 844 } as const;
type Width = keyof typeof SCREENS;
const WIDTHS: Width[] = [1280, 390];
const CASES = WIDTHS.flatMap((width) => (Object.keys(CATALOGUES) as Locale[]).map((locale) => [width, locale] as const));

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
const OFFICE = table(1, 'Fictional Office Staff');

const NONE = { before: 0, after: 0, joining: 0, leaving: 0 };
const check = (over: Partial<EntitlementSelectionCheck> = {}): EntitlementSelectionCheck => ({
  asOf: '2026-12-26', startsLater: false, basis: 'b', chosen: 12, inOther: { employees: 0, tables: [] }, joining: 0, leaving: { employees: 0, to: [] }, withoutTable: { ...NONE, before: 9, after: 9 },
  tables: [{ ...OFFICE, ...NONE, before: 12, after: 12 }], later: null, refusal: null, someCompaniesOnly: false, ...over,
});
const row = (n: number, over: Partial<SelectionCheckRow> = {}): SelectionCheckRow => ({
  employmentId: `e${n}`, name: n % 3 ? `Fictional Person ${n}` : `Fictional Person With A Very Long Family Name And Several Given Names ${n}`, employeeCode: `FX-${n}`, company: LONG, jobGrade: 'Grade 4', selected: n % 2 === 0, tableNow: OFFICE, tableAfter: OFFICE, other: null, ...over,
});
const THREE = [2, 3, 4].map((n) => table(n));
const ANSWERS = {
  plain: { rows: Array.from({ length: 50 }, (_, i) => row(i)), more: true, matching: 309, check: check() },
  nobody: { rows: [], more: false, matching: 0, check: check({ chosen: 0 }) },
  conflict: {
    rows: Array.from({ length: 50 }, (_, i) => row(i, { tableNow: THREE[i % 3], tableAfter: THREE[i % 3], other: THREE[i % 3] })), more: true, matching: 12345,
    check: check({ chosen: 12345, inOther: { employees: 12345, tables: THREE.map((x) => ({ ...x, employees: 4115 })) }, joining: 12345, leaving: { employees: 2345, to: [...THREE, null].map((x) => ({ table: x, employees: 586 })) }, withoutTable: { before: 9, after: 23456, joining: 23450, leaving: 3 } }),
  },
  later: { rows: [row(1)], more: false, matching: 1, check: check({ startsLater: true, asOf: '2027-01-01', later: { ...table(5), startsOn: '2027-04-01', employees: 1234 } }) },
  'one company': { rows: [row(1)], more: false, matching: 1, check: check({ someCompaniesOnly: true, refusal: 'company_needed' }) },
  'out of scope': { rows: [row(1)], more: false, matching: 1, check: check({ someCompaniesOnly: true, refusal: 'out_of_scope' }) },
  moves: { rows: [row(1)], more: false, matching: 1, check: check({ joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 },
    tables: [{ ...OFFICE, before: 51, after: 40, joining: 4, leaving: 15 }, ...THREE.map((x) => ({ ...x, ...NONE, before: 5, after: 5 }))] }) },
} satisfies Record<string, EntitlementSelectionPage>;

/** Answers wait until the test lets them come. */
let waiting: ((value: unknown) => void)[] = [];
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** The read the last step asked for has been sent, and is answered now. */
async function come(value: unknown) {
  await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0), { timeout: 3000 });
  const all = waiting;
  waiting = [];
  await act(async () => { all.forEach((resolve) => resolve(value)); });
}
/** A slow browser sends a read of its own between two quick steps, and the panel ignores that one's answer. So until the last one has come. */
async function answer(name: keyof typeof ANSWERS) {
  do await come({ ok: true, value: ANSWERS[name] });
  while (dialog().querySelector('[data-block="list"][aria-busy="true"]'));
}

async function mount(width: Width, locale: Locale, over: Partial<EntitlementSelectionDrawerProps> = {}) {
  await page.viewport(width, SCREENS[width]);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale] as never} timeZone="Asia/Kuala_Lumpur">
      <EntitlementSelectionDrawer templateLineageId={OFFICE.lineageId} tableName={OFFICE.name} leaveTypeName="Fictional Annual Leave" savedMode="criteria" savedCriteria={{ gradeIds: ['Grade-1'] }} filterFields={FILTERS} limitFields={LIMITS} legacyRuleCount={1} onClose={() => undefined} onSaved={() => undefined} {...over} />
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  // The drawer slides in; measured where it comes to stand.
  await act(async () => { await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
}
beforeEach(() => {
  waiting = [];
  const held = () => new Promise((resolve) => { waiting.push(resolve); });
  actions.searchEntitlementSelectionAction.mockImplementation(held);
  actions.saveEntitlementSelectionAction.mockImplementation(held);
});
afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  document.head.querySelectorAll('[data-test-style]').forEach((node) => node.remove());
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const dialog = () => screen.getByRole('dialog');
const block = (name: string) => dialog().querySelector<HTMLElement>(`[data-block="${name}"]`)!;
/** The buttons of the three filters, not those inside a list that is open. */
const triggers = () => block('filters').querySelectorAll('button[aria-labelledby]');
const byId = (id: string) => screen.getByTestId(id);
const press = (element: Element) => act(async () => { (element as HTMLElement).click(); });
const closeLists = () => act(async () => { fireEvent.mouseDown(document.body); });

type Places = Map<string, readonly number[]>;
/** Every block, and every control outside the rows of the list: left, top, width, height. */
function places(): Places {
  const out: Places = new Map();
  const add = (label: string, element: Element) => {
    const box = element.getBoundingClientRect();
    if (box.width > 0 || box.height > 0) out.set(label, [box.left, box.top, box.width, box.height].map((n) => Math.round(n * 2) / 2));
  };
  dialog().querySelectorAll('[data-block]').forEach((b) => add(b.getAttribute('data-block')!, b));
  block('mode').querySelectorAll('label, [data-testid]').forEach((e, i) => add(`mode control ${i + 1}`, e));
  triggers().forEach((e, i) => add(`filter ${i + 1}`, e));
  block('everyone').querySelectorAll('button, input').forEach((e, i) => add(`everyone control ${i + 1}`, e));
  block('figures').querySelectorAll('button').forEach((e, i) => add(`figure ${i + 1}`, e));
  block('list-heading').querySelectorAll('p, button, input').forEach((e, i) => add(`list control ${i + 1}`, e));
  const save = byId('entitlement-selection-save');
  add('reason', byId('entitlement-selection-off'));
  add('Cancel', save.previousElementSibling!);
  add('Save Selection', save);
  return out;
}
const moved = (before: Places) => {
  const after = places();
  return [...before].flatMap(([label, was]) => {
    const is = after.get(label);
    return is && is.every((n, i) => Math.abs(n - was[i]) <= 0.5) ? [] : [`${label}: ${was.join(' ')} -> ${is?.join(' ') ?? 'gone'}`];
  });
};
/** Nothing is wider than the panel, and the panel is not wider than the screen. */
const tooWide = () => {
  const panel = dialog().getBoundingClientRect();
  return [...dialog().querySelectorAll<HTMLElement>('[data-block], [data-block] *, [data-testid]')]
    .filter((e) => e.getClientRects().length > 0 && (e.getBoundingClientRect().right > panel.right + 0.5 || e.getBoundingClientRect().left < panel.left - 0.5))
    .map((e) => e.outerHTML.slice(0, 120))
    .concat(panel.right > window.innerWidth + 0.5 || panel.left < -0.5 ? ['the panel itself'] : []);
};

describe('the panel holds still', () => {
  it.each(CASES)('%i wide, %s: reading, typing, filters, both ways of choosing, a conflict, a failure and a save move nothing', async (width, locale) => {
    const words = CATALOGUES[locale].admin.entitlementSelection;
    await mount(width, locale);
    const start = places();
    const steps: Record<string, string[]> = {};
    const step = (name: string) => { steps[name] = [...moved(start), ...tooWide().map((e) => `too wide: ${e}`)]; };
    expect([...start.keys()], 'measured before the first answer').toEqual(expect.arrayContaining(['mode', 'filters', 'filter 3', 'everyone', 'sentence', 'figures', 'figure 5', 'message', 'list-heading', 'list control 4', 'list', 'Cancel', 'Save Selection']));
    await answer('plain');
    step('the first answer');

    for (const typed of ['f', 'fi', 'fictional person']) {
      fireEvent.change(block('list-heading').querySelector('input')!, { target: { value: typed } });
      step(`typing ${typed}`);
    }
    await answer('nobody');
    step('nobody matches');

    const filters = [...triggers()];
    for (const i of [0, 1]) {
      await press(filters[i]);
      step(`filter ${i + 1} open`);
      const boxes = [...block('filters').querySelectorAll('input[type="checkbox"]')];
      expect(boxes.length).toBeGreaterThan(9);
      for (const box of boxes.slice(0, 9)) await press(box);
      await closeLists();
      step(`nine values in filter ${i + 1}, not answered yet`);
    }
    await answer('conflict');
    expect(byId('entitlement-selection-message').textContent).toContain(THREE[2].name);
    step('three other tables');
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
      fireEvent.change(block('list-heading').querySelector('input')!, { target: { value: name } });
    }
    await answer('plain');

    await press(block('mode').querySelectorAll('input')[1]);
    step('by name');
    await answer('plain');
    await press(block('list').querySelectorAll('input')[1]);
    step('a tick');
    await answer('conflict');
    step('a tick answered');
    await press(block('list-heading').querySelectorAll('button')[0]);
    step('tick all matching');
    await answer('plain');
    await press(byId('entitlement-selection-save'));
    expect(actions.saveEntitlementSelectionAction).toHaveBeenCalledTimes(1);
    step('saving');
    // 0daeb440: the longest things a refused save says, each with the choice kept and read again.
    const refused = words.panel.refused;
    const refusals = {
      busy: [{ busy: { work: 'recalculating', done: 1046, total: 12345 } }, refused.notYet],
      'changed by somebody else': [{ error: words.errorStale.replace('{leaveType}', 'Fictional Annual Leave'), stale: true }, refused.notSaved],
    } as const;
    for (const [name, [refusal, lead]] of Object.entries(refusals)) {
      if (name !== 'busy') await press(byId('entitlement-selection-save'));
      await come({ ok: false, error: '', ...refusal });
      step(name);
      await answer('plain');
      expect(byId('entitlement-selection-message').textContent).toContain(lead);
      step(`${name}, read again`);
    }
    await press(block('mode').querySelectorAll('input')[0]);
    await answer('plain');
    step('by group again');
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((name) => [name, []])));
  }, 60_000);

  it.each(CASES)('%i wide, %s: a group with limits of its own, and taking them off', async (width, locale) => {
    await mount(width, locale);
    const start = places();
    cleanup();
    await mount(width, locale, { savedCriteria: { gradeIds: ['Grade-1'], hiredFrom: '2020-01-01', minYearsOfService: 2, genders: ['female'] } });
    const steps: Record<string, string[]> = { opened: moved(start) };
    for (let left = 3; left > 0; left--) {
      const remove = byId('entitlement-selection-kept').querySelectorAll('button');
      expect(remove).toHaveLength(left);
      await press(remove[0]);
      steps[`${left - 1} left`] = moved(start);
    }
    expect(screen.queryByTestId('entitlement-selection-kept')).toBeNull();
    expect(steps).toEqual({ opened: [], '2 left': [], '1 left': [], '0 left': [] });
  });

  it.each(CASES)('%i wide, %s: More filters opens downwards, and the step before the save fits', async (width, locale) => {
    await mount(width, locale);
    await answer('moves');
    const start = places();
    const above = ['mode', 'filters', 'filter 1', 'filter 3', 'everyone', 'everyone control 1', 'reason', 'Cancel', 'Save Selection'];
    const below = ['sentence', 'figures', 'message', 'list-heading', 'list'];
    await press(block('everyone').querySelector('button')!);
    expect(block('more-filters').querySelectorAll('button')).toHaveLength(7);
    const open = places();
    for (const name of above) expect(open.get(name), name).toEqual(start.get(name));
    const down = new Set(below.map((name) => open.get(name)![1] - start.get(name)![1]));
    expect([...down].every((n) => n > 0), 'everything under it moves down').toBe(true);
    expect(Math.max(...down) - Math.min(...down), 'together').toBeLessThanOrEqual(0.5);
    expect(tooWide()).toEqual([]);
    await press(block('everyone').querySelector('button')!);
    expect(moved(start)).toEqual([]);

    await press(byId('entitlement-selection-save'));
    expect(byId('entitlement-selection-confirm-step').textContent).toContain(THREE[2].name);
    expect(tooWide()).toEqual([]);
  });

  it('the measurement itself says so when a place follows its words', async () => {
    const style = document.createElement('style');
    style.dataset.testStyle = '';
    style.textContent = '[data-block="message"] { height: auto !important; }';
    document.head.append(style);
    await mount(390, 'en');
    await answer('plain');
    const before = places();
    fireEvent.change(block('list-heading').querySelector('input')!, { target: { value: 'f' } });
    await answer('conflict');
    expect(moved(before).join('\n')).toMatch(/^message: /m);
    expect(moved(before).join('\n')).toMatch(/^list: /m);
    await act(() => pause(0));
  });
});
