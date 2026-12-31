/**
 * Board bf9cab9e, stage 1 — THE APPROVAL LEVELS, DRAWN, in a real engine (jsdom computes no layout).
 *
 *  1. On a phone (375) and a desktop (1280), in all six languages: nothing runs out of the page, every button is tall enough
 *     to touch, and choosing a mode, an order, a superior level or an employee moves nothing that is being used.
 *  2. The same work with the keyboard alone, at both widths: a second-level superior and two employees are chosen, everyone is
 *     made to approve, and the page is saved. The focus always shows and is never lost.
 *  3. The pictures: the approved mock-up's levels, printed for whoever reviews the run.
 *
 * The server's answers are stand-ins (test/helpers/leave-approval-template-form-mount.tsx). All names are invented.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

import '../app/globals.css';
// The theme file holds the shell's margins and field rules; without it this is not the layout people see.
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { sanitizeApprovalLevels } from '../lib/leave-approval-kinds';
import { mountTemplateForm, postedLevels } from './helpers/leave-approval-template-form-mount';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const SCREENS = { phone: { width: 375, column: 375, side: 16 }, desktop: { width: 1280, column: 1032, side: 32 } } as const;
type Screen = keyof typeof SCREENS;
const SIZES = Object.keys(SCREENS) as Screen[];
const CASES = SIZES.flatMap((size) => (Object.keys(CATALOGUES) as Locale[]).map((locale) => [size, locale] as const));
const id = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
const EMPLOYEES = Array.from({ length: 45 }, (_, i) => ({ id: id(i + 1), name: `Fictional Person With A Long Name ${String(i + 1).padStart(2, '0')}`,
  employeeCode: `FIC-${String(i + 1).padStart(4, '0')}`, position: 'Fictional Assistant Operations Manager' }));

async function mount(size: Screen, locale: Locale, stored: unknown[], employees = EMPLOYEES) {
  const { width, column, side } = SCREENS[size];
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const mounted = mountTemplateForm({
    // A stored workflow: only such a one may hold a source of an older kind (HR, the second level below).
    templateId: 'tpl-1', initial: { name: 'Fictional template', levels: sanitizeApprovalLevels(stored) }, employees, language: { locale, messages: CATALOGUES[locale] as unknown as typeof en },
    frame: (form) => <main data-testid="main" style={{ boxSizing: 'border-box', width: column, padding: `0 ${side}px` }}>{form}</main>,
  });
  await document.fonts.ready;
  return mounted;
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const levels = () => document.getElementById('template-levels')!;
const describeControl = (element: Element) => `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.getAttribute('id') ?? element.textContent?.slice(0, 40)}`;
type Places = Map<string, readonly number[]>;
/** Where every heading, field, button and card of the levels stands on the page, in order; `until` leaves out what follows it. */
function places(until?: Element | null): Places {
  const out: Places = new Map();
  levels().querySelectorAll('h3, h4, li, input, select, button, [data-testid="employee-table"]').forEach((element, i) => {
    if (until && (element.contains(until) || (until.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING && !until.contains(element)))) return;
    if (element.closest('tbody')) return;
    const box = element.getBoundingClientRect();
    if (box.width > 0) out.set(`${i} ${describeControl(element)}`, [box.left, box.top + window.scrollY, box.width, box.height].map((n) => Math.round(n * 2) / 2));
  });
  return out;
}
/** What is not where it was, by its place in the order: a name may change with what is chosen. */
const moved = (before: Places, after: Places) => {
  const now = [...after.entries()];
  expect(now.length).toBe(before.size);
  return [...before.entries()].flatMap(([label, was], i) => (now[i]![1].every((n, x) => Math.abs(n - was[x]!) <= 0.5) ? [] : [`${label}: ${was.join(' ')} -> ${now[i]![1].join(' ')}`]));
};
/** What is drawn past the edge of the levels' own section. */
const outside = () => {
  const edge = levels().getBoundingClientRect();
  return [...levels().querySelectorAll('*')].filter((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && (box.right > edge.right + 1 || box.left < edge.left - 1);
  }).map(describeControl);
};
/** The lists whose box is narrower than their longest words: a closed list would cut them. A copy left to its own width tells. */
const cutLists = () => [...levels().querySelectorAll('select')].flatMap((select) => {
  const copy = select.cloneNode(true) as HTMLSelectElement;
  copy.style.cssText = 'position:absolute;width:max-content;min-width:0;visibility:hidden';
  select.after(copy);
  const needs = copy.getBoundingClientRect().width, has = select.getBoundingClientRect().width;
  copy.remove();
  return needs <= has + 0.5 ? [] : [`${describeControl(select)} needs ${Math.ceil(needs)} and has ${Math.floor(has)}`];
});
const radio = (mode: 0 | 1) => levels().querySelectorAll<HTMLInputElement>('input[type="radio"]')[mode]!;
/** The first level's Sequential Approval, whatever the language; the box above it is HR's (revision 3). */
const sequential = () => levels().querySelector<HTMLInputElement>('label input[type="checkbox"][aria-describedby*="-sequential"]')!;
const cards = () => [...levels().querySelectorAll<HTMLElement>('ol[aria-label] > li[tabindex="-1"]')];
const edit = (card: HTMLElement) => card.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
const superiorSelect = () => levels().querySelector<HTMLSelectElement>('select[id$="-superior"]')!;
const table = () => within(levels()).getByTestId('employee-table');
const ticks = () => [...table().querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]')];
const press = (element: HTMLElement) => act(async () => { element.click(); });

const STORED = [{ kind: 'direct_manager', alternates: ['third_level_manager', { kind: 'specific_employee', employmentId: id(3) }] }, 'hr_admin'];

describe('the approval levels on a phone and a desktop', () => {
  it.each(CASES)('%s, %s: everything fits, can be touched, and holds still', async (size, locale) => {
    await mount(size, locale, STORED);
    expect(cards()).toHaveLength(4);
    expect(outside(), 'closed').toEqual([]);
    const short = [...levels().querySelectorAll('button, select')].filter((control) => control.getBoundingClientRect().height < 43.5).map(describeControl);
    expect(short, 'every button and list can be touched').toEqual([]);

    // A mode, and an order: nothing moves, nothing appears and nothing goes.
    const closed = places(), steps: Record<string, string[]> = {};
    await press(radio(1)); steps['Everyone Needs to Approve'] = moved(closed, places());
    await press(radio(0)); steps['Any One Approver'] = moved(closed, places());
    await press(sequential()); steps['Sequential Approval'] = moved(closed, places());
    await press(radio(1)); steps['and Everyone Needs to Approve'] = moved(closed, places());
    await press(sequential()); steps['Sequential Approval off'] = moved(closed, places());
    expect([radio(1).checked, sequential().checked, sequential().disabled]).toEqual([true, false, false]);
    await press(radio(0));
    expect(steps).toEqual({ 'Everyone Needs to Approve': [], 'Any One Approver': [], 'Sequential Approval': [], 'and Everyone Needs to Approve': [], 'Sequential Approval off': [] });

    // Edit becomes Done, and the buttons beside it stay under the finger.
    const buttons = (card: HTMLElement) => [edit(card), edit(card).nextElementSibling!].map((button) => {
      const { left, top, width } = button.getBoundingClientRect(), row = size === 'desktop' && locale === 'en' ? top - card.getBoundingClientRect().top : 0;
      return [left, width, row].map(Math.round);
    });
    const beforeEdit = [cards()[0]!, cards()[2]!].map(buttons), main = levels().querySelector('button[class~="bg-primary"]')!, colour = getComputedStyle(main).backgroundColor;

    // A superior level.
    await press(edit(cards()[1]!));
    expect(outside(), 'Direct Superior open').toEqual([]);
    expect(buttons(cards()[0]!)).toEqual(beforeEdit[0]);
    expect(cutLists(), 'no list cuts its words').toEqual([]);
    const open = places(), chosen: Record<string, string[]> = {};
    for (const kind of ['manager_manager', 'fourth_level_manager', 'fifth_level_manager', 'third_level_manager']) {
      await act(async () => { fireEvent.change(superiorSelect(), { target: { value: kind } }); });
      expect(superiorSelect().value).toBe(kind);
      chosen[kind] = moved(open, places());
    }
    expect(Object.values(chosen).flat()).toEqual([]);

    // Employees: the list being ticked, and everything above it, stay where they are, with nobody chosen as with six.
    await press(edit(cards()[2]!));
    await waitFor(() => expect(ticks()).toHaveLength(20));
    expect(outside(), 'Selected Employees open').toEqual([]);
    expect(buttons(cards()[2]!)).toEqual(beforeEdit[1]);
    expect(cutLists(), 'no list cuts its words').toEqual([]);
    expect(getComputedStyle(main).backgroundColor, 'a table on the screen changes no button').toBe(colour);
    const before = places(table()), box = table().getBoundingClientRect(), top = box.top + window.scrollY;
    for (const place of [2, 0, 1, 2, 4, 5, 6]) {
      await press(ticks()[place]!);
      expect(moved(before, places(table())), `tick ${place}`).toEqual([]);
      expect([table().getBoundingClientRect().top + window.scrollY, table().getBoundingClientRect().height]).toEqual([top, box.height]);
    }
    expect(ticks().filter((tick) => tick.checked)).toHaveLength(6);
    expect(outside(), 'with six chosen').toEqual([]);
    // Everyone: the chips take their arrows, and still fit. They stay when the box is ticked, so a tick moves nothing at all.
    await press(radio(1));
    expect(moved(before, places(table()))).toEqual([]);
    expect(outside(), 'with the order').toEqual([]);
    const everyone = places();
    await press(sequential());
    expect(moved(everyone, places()), 'ticked').toEqual([]);
    await press(sequential());
    expect(moved(everyone, places()), 'and unticked').toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(SCREENS[size].width);
  }, 60_000);
});

describe('with the keyboard alone', () => {
  const L = en.leaveApprovalTemplates.level, LA = en.leaveApproval;
  /** Tab until this has the focus; what has it always shows. */
  async function tabTo(target: () => Element | null | undefined, back = false) {
    for (let presses = 0; presses < 60; presses++) {
      await userEvent.tab({ shift: back });
      const reached = document.activeElement as HTMLElement;
      if (reached === target()) {
        const { outlineStyle, boxShadow } = getComputedStyle(reached);
        expect(outlineStyle !== 'none' || boxShadow !== 'none', `the focus shows on ${describeControl(reached)}`).toBe(true);
        return;
      }
    }
    throw new Error(`Tab never reached ${target() ? describeControl(target()!) : 'a control that is not there'}`);
  }
  const focused = () => document.activeElement as HTMLElement;

  it.each(SIZES)('%s: two superiors, two employees, everyone approves, and saved', async (size) => {
    const { save } = await mount(size, 'en', ['direct_manager']);
    await tabTo(() => edit(cards()[0]!));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(focused()).toBe(levels().querySelector('select')));
    await tabTo(superiorSelect);
    // The list itself is the browser's own, with the browser's own keys.
    await userEvent.selectOptions(superiorSelect(), LA.managerManager);
    await tabTo(() => within(levels()).getByRole('button', { name: `${L.addSourceTo.replace('{level}', '1')}` }));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() => expect(focused()).toBe(cards()[1]));
    const type = () => cards()[1]!.querySelector<HTMLSelectElement>('select')!;
    await tabTo(type);
    await userEvent.selectOptions(type(), LA.selectedEmployees);
    await waitFor(() => expect(focused(), 'the list keeps the focus when the table appears').toBe(type()));

    const search = () => within(levels()).getByRole('searchbox');
    await tabTo(search);
    await userEvent.keyboard('FIC-002');
    await waitFor(() => expect(ticks()).toHaveLength(10));
    await userEvent.keyboard('{Enter}');
    for (const [place, count] of [[0, '1 employee selected'], [1, '2 employees selected']] as const) {
      await tabTo(() => ticks()[place]);
      await userEvent.keyboard(' ');
      await waitFor(() => expect(within(levels()).getAllByText(count), 'under the title and under the list').toHaveLength(2));
      expect(focused(), 'a tick keeps the focus').toBe(ticks()[place]);
    }
    await tabTo(() => radio(0), true);
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(radio(1).checked).toBe(true));
    // The box is HR's own choice (stage 2). On the desktop it is ticked, on the phone it is left alone.
    expect([sequential().checked, sequential().disabled]).toEqual([false, false]);
    if (size === 'desktop') {
      await tabTo(sequential);
      await userEvent.keyboard(' ');
      await waitFor(() => expect(sequential().checked).toBe(true));
      expect(focused(), 'a tick keeps the focus').toBe(sequential());
      await tabTo(() => radio(1), true);
    }

    // The second employee is asked first.
    const up = () => within(levels()).getByRole('button', { name: /^Move .* 21 .* up$/ });
    await tabTo(up);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(focused()).toBe(within(levels()).getByRole('button', { name: /^Move .* 21 .* down$/ })));
    expect(save, 'Enter in the search or on a list never saves the page').not.toHaveBeenCalled();
    await tabTo(() => screen.getByRole('button', { name: en.leaveApprovalTemplates.form.saveButton }));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(postedLevels(save)).toEqual([{ kind: 'manager_manager', employmentId: null, source: 1, mode: 'all_required', sequentialSources: true, ...(size === 'phone' ? { askTogether: true } : {}), alternates: [
      // One card, one source; each person in it is asked on their own, in this order (test/leave-approval-level-modes-fda51b37.test.ts).
      { kind: 'specific_employee', employmentId: id(21), source: 2 }, { kind: 'specific_employee', employmentId: id(20), source: 2 }] }]);
  }, 60_000);
});

/**
 * THE PICTURES, as the real engine draws them: one line of JSON each, for whoever reviews the run. The levels and the invented
 * people are the approved mock-up's (r2-1).
 *
 * A browser draws the open list of a `select` in a window of its own, outside the page, so no picture of the page can hold it.
 * The picture shows the Superior level in use, and its line says what the list offers, in order.
 */
describe('the pictures', () => {
  const STAFF = ['Farah Contoh', 'Grace Contoh', 'Hafiz Contoh', 'Jason Contoh', 'Kumar Contoh', 'Lina Contoh', 'Mei Contoh', 'Nadia Contoh', 'Omar Contoh']
    .map((name, i) => ({ id: id(i + 1), name, employeeCode: `CB-00${21 + i}`, position: ['Sales Manager', 'Warehouse Manager', 'Operations Lead'][i % 3]! }));
  const MOCKUP = ['third_level_manager', { kind: 'fifth_level_manager', source: 1, sequentialSources: true,
    alternates: [{ kind: 'specific_employee', employmentId: id(1), source: 2 }, { kind: 'specific_employee', employmentId: id(2), source: 2 }] }];
  const EVERYONE = [{ kind: 'specific_employee', employmentId: id(1), source: 1, sequentialSources: true, mode: 'all_required',
    alternates: [{ kind: 'specific_employee', employmentId: id(4), source: 2 }, { kind: 'specific_employee', employmentId: id(2), source: 3 }] }];

  /** The page fits the window first, so its save bar stands under the levels; and the runner's own shrinking of the page is off. */
  const shot = async (name: string, more: Record<string, unknown> = {}) => {
    await page.viewport(window.innerWidth, document.documentElement.scrollHeight + 8);
    window.scrollTo(0, 0);
    const frame = window.frameElement!.parentElement!, style = frame.getAttribute('style'), scale = frame.getAttribute('data-scale');
    const put = (attribute: string, value: string | null) => (value === null ? frame.removeAttribute(attribute) : frame.setAttribute(attribute, value));
    frame.style.setProperty('transform', 'none', 'important');
    frame.setAttribute('data-scale', '1');
    try {
      const image = await page.screenshot({ element: levels(), path: `../.vitest-attachments/bf9cab9e-${name}.png`, animations: 'disabled', scale: 'css', base64: true,
        style: '#vitest-tester [data-scale], #tester-ui [data-scale] { transform: none !important; }' });
      const header = new DataView(Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0)).buffer), box = levels().getBoundingClientRect();
      expect(Math.abs(header.getUint32(16) - box.width), 'the picture is as wide as the levels').toBeLessThanOrEqual(2);
      expect(Math.abs(header.getUint32(20) - box.height), 'and as tall').toBeLessThanOrEqual(2);
      console.info('LEAVE_LEVELS_PREVIEW ' + JSON.stringify({ name: `bf9cab9e-${name}`, ...more, png: image.base64 }));
    } finally {
      put('style', style);
      put('data-scale', scale);
    }
  };

  it.each([['desktop', 'en'], ['phone', 'en'], ['phone', 'ta']] as const)('a Direct Superior open at its Superior level: %s, %s', async (size, locale) => {
    await mount(size, locale, MOCKUP, STAFF);
    await press(edit(cards()[0]!));
    act(() => superiorSelect().focus());
    const words = CATALOGUES[locale].leaveApproval, list = [...superiorSelect().options].map((option) => option.textContent);
    expect(list).toEqual([words.firstLevelManager, words.managerManager, words.thirdLevelManager, words.fourthLevelManager, words.fifthLevelManager]);
    expect(superiorSelect().selectedOptions[0]!.textContent).toBe(words.thirdLevelManager);
    await shot(`superior-level-${SCREENS[size].width}-${locale}`, { list });
  });

  it.each(SIZES)('Everyone Needs to Approve with three chosen people: %s', async (size) => {
    await mount(size, 'en', EVERYONE, STAFF);
    expect(cards()).toHaveLength(1);
    expect([radio(1).checked, sequential().checked, sequential().disabled], 'saved before stage 2: ticked, and HR may untick it').toEqual([true, true, false]);
    if (size === 'desktop') await shot('everyone-closed-1280-en');
    await press(edit(cards()[0]!));
    await waitFor(() => expect(ticks().filter((tick) => tick.checked)).toHaveLength(3));
    if (size === 'desktop') {
      const seen = table().querySelector('table')!.parentElement!.getBoundingClientRect().bottom;
      expect([...table().querySelectorAll('tbody tr')].filter((row) => row.getBoundingClientRect().bottom <= seen).length, 'five people show at once, as on the mock-up').toBeGreaterThanOrEqual(5);
    }
    await shot(`everyone-open-${SCREENS[size].width}-en`);
  });
});
