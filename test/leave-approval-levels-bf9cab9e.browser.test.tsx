/**
 * Board bf9cab9e, stage 1 — THE APPROVAL LEVELS, DRAWN, in a real engine (jsdom computes no layout).
 *
 *  1. On a phone (375) and a desktop (1280), in all six languages: nothing runs out of the page, every button is tall enough
 *     to touch, and choosing a mode, an order, a superior level or an employee moves nothing that is being used.
 *  2. The same work with the keyboard alone, at both widths: a second-level superior and two employees are chosen, everyone is
 *     made to approve, and the page is saved. The focus always shows and is never lost.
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

async function mount(size: Screen, locale: Locale, stored: unknown[]) {
  const { width, column, side } = SCREENS[size];
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const mounted = mountTemplateForm({
    initial: { name: 'Fictional template', levels: sanitizeApprovalLevels(stored) }, employees: EMPLOYEES, language: { locale, messages: CATALOGUES[locale] as unknown as typeof en },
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
const radio = (mode: 0 | 1) => levels().querySelectorAll<HTMLInputElement>('input[type="radio"]')[mode]!;
/** The first level's own box. */
const sequential = () => [...levels().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((box) => !box.closest('table'))!;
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
    await press(sequential());
    expect(steps).toEqual({ 'Everyone Needs to Approve': [], 'Any One Approver': [], 'Sequential Approval': [] });

    // A superior level.
    await press(edit(cards()[1]!));
    expect(outside(), 'Direct Superior open').toEqual([]);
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
    const before = places(table()), box = table().getBoundingClientRect(), top = box.top + window.scrollY;
    for (const place of [2, 0, 1, 2, 4, 5, 6]) {
      await press(ticks()[place]!);
      expect(moved(before, places(table())), `tick ${place}`).toEqual([]);
      expect([table().getBoundingClientRect().top + window.scrollY, table().getBoundingClientRect().height]).toEqual([top, box.height]);
    }
    expect(ticks().filter((tick) => tick.checked)).toHaveLength(6);
    expect(outside(), 'with six chosen').toEqual([]);
    // Everyone in order: the chips take their arrows, and still fit.
    await press(radio(1));
    expect(moved(before, places(table()))).toEqual([]);
    expect(outside(), 'with the order').toEqual([]);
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
      await waitFor(() => expect(within(levels()).getByText(count)).toBeTruthy());
      expect(focused(), 'a tick keeps the focus').toBe(ticks()[place]);
    }
    await tabTo(() => radio(0), true);
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(radio(1).checked).toBe(true));
    const locked = sequential();
    expect([locked.checked, locked.disabled]).toEqual([true, true]);

    // The second employee is asked first.
    const up = () => within(levels()).getByRole('button', { name: /^Move .* 21 .* up$/ });
    await tabTo(up);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(focused()).toBe(within(levels()).getByRole('button', { name: /^Move .* 21 .* down$/ })));
    expect(save, 'Enter in the search or on a list never saves the page').not.toHaveBeenCalled();
    await tabTo(() => screen.getByRole('button', { name: en.leaveApprovalTemplates.form.saveButton }));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(postedLevels(save)).toEqual([{ kind: 'manager_manager', employmentId: null, source: 1, mode: 'all_required', sequentialSources: true, alternates: [
      // One card, one source; each person in it is asked on their own, in this order (test/leave-approval-level-modes-fda51b37.test.ts).
      { kind: 'specific_employee', employmentId: id(21), source: 2 }, { kind: 'specific_employee', employmentId: id(20), source: 2 }] }]);
  }, 60_000);
});
