/**
 * Board 86f2a191 — THE ORDERED LIST AND ITS FORM, DRAWN, in a real engine (jsdom computes no layout and cannot drag).
 *
 *  1. On a phone (390), a tablet (768), a desktop (1280) and that desktop at 200% (640), in all six languages: nothing runs out of the
 *     page, the six dots are 44 by 44, and changing the order, saving it and searching move nothing. A button that works keeps its width.
 *  2. Dragging: with a mouse, with a finger, and with the keyboard alone, spoken at each step, with the focus kept on the row. A row
 *     follows up and down only, its number with it, and a cancelled drag puts it back.
 *  3. Light and dark: the dots, the bar and the notes can be read; faded, the dots stay in their place.
 *  4. The More menu and the lists of the form stay inside the window.
 *  5. The pictures, printed for whoever reviews the run.
 *
 * The server's answers are stand-ins (test/helpers/leave-workflow-list-view.tsx, leave-workflow-form-view.tsx). All names are invented.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import '../app/globals.css';
// The theme file holds the shell's margins and field rules; without it this is not the layout people see.
import '../app/atelier.css';
import '../app/action-feedback.css';
import type { WorkflowListActions, WorkflowRow } from '../app/admin/leave-config/approval-chains/workflow-list';
import { LEAVE_WORKFLOW_FIELDS } from '../lib/leave-workflow-order';
import { FOODS_CO, NAMES, RETAIL_CO, VALUES, mountWorkflowForm } from './helpers/leave-workflow-form-view';
import {
  AINA, BRANCH, CATALOGUES, FACTORY, LOCALES, MANAGEMENT, RETAIL, ROWS, STANDARD, W, bar, fill, handleOf, mountWorkflowList, orderShown, rowOf, workflowRow, type Locale,
} from './helpers/leave-workflow-list-view';

/** The window, the width of the page's own column in the shell, and its margin at each side. */
const SCREENS = { phone: { width: 390, column: 390, side: 16 }, zoomed: { width: 640, column: 640, side: 16 }, tablet: { width: 768, column: 768, side: 24 }, desktop: { width: 1280, column: 1032, side: 32 } } as const;
type Screen = keyof typeof SCREENS;
const SIZES = Object.keys(SCREENS) as Screen[];
const CASES = SIZES.flatMap((size) => LOCALES.map((locale) => [size, locale] as const));

/** On a phone each workflow is a block: this tall, all four of the short list are in the window, so no drag has to scroll. */
const TALL = 1400;
async function look(size: Screen, dark = false, height = 900) {
  await page.viewport(SCREENS[size].width, height);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', dark);
  document.body.style.margin = '0';
  // The page hears of its new size a little later, in Firefox after the first event of a drag, and a window that changes its size ends a drag.
  await settled();
}
const inPage = (size: Screen) => function framed(content: React.ReactNode) {
  return <main data-testid="main" style={{ boxSizing: 'border-box', width: SCREENS[size].column, padding: `16px ${SCREENS[size].side}px` }}>{content}</main>;
};
async function list(size: Screen, o: { locale?: Locale; rows?: WorkflowRow[]; actions?: Partial<WorkflowListActions>; dark?: boolean; height?: number } = {}) {
  await look(size, o.dark, o.height);
  const mounted = mountWorkflowList({ rows: o.rows, locale: o.locale, actions: o.actions, frame: inPage(size) });
  await document.fonts.ready;
  return mounted;
}
async function form(size: Screen, o: Parameters<typeof mountWorkflowForm>[0] & { dark?: boolean } = {}) {
  await look(size, o.dark);
  const mounted = mountWorkflowForm({ ...o, frame: inPage(size) });
  await document.fonts.ready;
  return mounted;
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  window.scrollTo(0, 0);
  await page.viewport(1280, 720);
});

const main = () => screen.getByTestId('main');
const box = () => document.querySelector<HTMLInputElement>('input[role="searchbox"]')!;
const table = () => document.querySelector<HTMLElement>('table')!;
/** Where the columns start. On a narrow page there are none. */
const columns = () => [...table().querySelectorAll('th')].map((heading) => Math.round(heading.getBoundingClientRect().left * 2) / 2);
/** How much of what the empty search box says does not fit into it. */
const placeholderCut = () => {
  const pen = document.createElement('canvas').getContext('2d')!, { fontStyle, fontWeight, fontSize, fontFamily, paddingLeft, paddingRight } = getComputedStyle(box());
  pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  return Math.max(0, Math.ceil(pen.measureText(box().placeholder).width - (box().clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight))));
};
const places = () => [...document.querySelectorAll('[data-testid="workflow-place"]')].map((one) => one.textContent);
const barShown = () => !bar().hasAttribute('inert') && getComputedStyle(bar()).visibility === 'visible';
const spoken = () => document.querySelector('[role="status"][aria-live="assertive"]')?.textContent;
const describeElement = (element: Element) => `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.id ?? ''} ${element.textContent?.slice(0, 40)}`;
/** Until nothing that was started is still sliding. */
const settled = async () => {
  await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  await act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
};
/** What is drawn past the sides of the page's own column. On a narrow page the headings are there for screen readers only. */
const outside = () => {
  const edge = main().getBoundingClientRect();
  return [...main().querySelectorAll('*')].filter((element) => {
    if (element.closest('thead') && SCREENS.desktop.width > window.innerWidth) return false;
    const r = element.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && (r.right > edge.right + 1 || r.left < edge.left - 1);
  }).map(describeElement);
};
const long = (n: number) => `${n % 3 ? 'Regional Distribution and Warehouse Operations Approval' : 'Head Office Approval'} ${String(n).padStart(2, '0')}`;
/** Workflows for some of the staff, so none of them leaves another unreached. */
const many = (count: number): WorkflowRow[] => Array.from({ length: count }, (_, i) => workflowRow({
  id: `0eeeeeee-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, code: `${i % 4 ? 'WF' : 'DISTRIBUTION-NORTH'}-${String(i + 1).padStart(3, '0')}`, name: long(i + 1), levels: 1 + (i % 4),
  companies: i % 5 ? { all: false, first: ['Cendana Retail and Wholesale Holdings', 'Cendana Foods'], more: 60 + i, others: false } : { all: true, first: [], more: 0, others: false },
  reach: { allCompanies: i % 5 === 0, companyIds: i % 5 ? ['0', '1'] : [], everyone: false } }));

describe('1. everything fits, can be touched, and holds still', () => {
  it.each(CASES)('%s, %s', async (size, locale) => {
    const w = CATALOGUES[locale].leaveApprovalTemplates.workflows;
    const waiting: { answer?: (value: { ok: true; version: number }) => void } = {};
    const rows = [...many(6), ...ROWS.slice(3), workflowRow({ id: MANAGEMENT, code: 'MG-01', name: 'Management Approval', mine: false, reach: null, companies: { all: false, first: ['Cendana Retail'], more: 2, others: true } })];
    const { errors } = await list(size, { locale, rows, actions: { saveOrder: () => new Promise((resolve) => { waiting.answer = resolve; }) } });
    expect(outside(), 'as read').toEqual([]);
    expect(placeholderCut(), box().placeholder).toBe(0);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(SCREENS[size].width);
    const wrapper = table().parentElement!;
    expect(wrapper.scrollWidth - wrapper.clientWidth, 'nor does the table').toBeLessThanOrEqual(1);
    const handles = orderShown().map((id) => handleOf(id!));
    expect(handles).toHaveLength(8);
    for (const handle of handles) {
      const { width, height } = handle.getBoundingClientRect();
      expect([width >= 43.5, height >= 43.5], describeElement(handle)).toEqual([true, true]);
      expect(getComputedStyle(handle).touchAction, 'a finger on the dots drags, and does not scroll').toBe('none');
      expect(handle.querySelector('svg')!.getBoundingClientRect().width).toBeGreaterThanOrEqual(16);
    }
    expect(getComputedStyle(rowOf(rows[0]!.id)).touchAction, 'a finger on the row scrolls').toBe('auto');

    // The order changed, being saved, and saved: the search box, the bar's place and the table stay where they are.
    const at = () => [box(), screen.getByTestId('workflow-order-place'), table()].map((element) => { const r = element.getBoundingClientRect(); return [r.left, r.top + window.scrollY, r.width].map((n) => Math.round(n * 2) / 2); });
    const starts = columns();
    const button = (name: string) => within(bar()).getByRole('button', { name }).getBoundingClientRect().width;
    const before = at();
    const first = handleOf(rows[0]!.id);
    first.focus({ preventScroll: true });
    await userEvent.keyboard(' ');
    await waitFor(() => expect(rowOf(rows[0]!.id).hasAttribute('data-dragging')).toBe(true));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(places()[0]).toBe('2'));
    await userEvent.keyboard(' ');
    await waitFor(() => expect(barShown()).toBe(true));
    await settled();
    expect(orderShown().slice(0, 2)).toEqual([rows[1]!.id, rows[0]!.id]);
    expect(at(), 'with a changed order').toEqual(before);
    expect(outside(), 'with a changed order').toEqual([]);
    expect(columns(), 'a note went, and the columns are where they were').toEqual(starts);
    expect(placeholderCut(), box().placeholder).toBe(0);
    const width = button(w.saveOrder);
    await act(async () => { within(bar()).getByRole('button', { name: w.saveOrder }).click(); });
    await waitFor(() => expect(within(bar()).getByRole('button', { name: w.saving })).toBeDisabled());
    expect([button(w.saving), at()], 'while it is saved').toEqual([width, before]);
    await act(async () => { waiting.answer!({ ok: true, version: 8 }); });
    await waitFor(() => expect(barShown()).toBe(false));
    expect(at(), 'saved').toEqual(before);

    // A search: the same places, the dots faded where they were.
    await act(async () => { fireEvent.change(box(), { target: { value: 'wa' } }); });
    await waitFor(() => expect(orderShown().length).toBeLessThan(8));
    const [boxAt, placeAt, tableAt] = at();
    expect([boxAt, placeAt, tableAt![1]], 'while searching').toEqual([before[0], before[1], before[2]![1]]);
    expect(getComputedStyle(handleOf(orderShown()[0]!)).opacity).toBe('0.4');
    expect(outside(), 'while searching').toEqual([]);
    expect(errors, errors.join('\n')).toEqual([]);
  }, 60_000);

  it.each(['phone', 'desktop'] as const)('%s: More and Restore keep their width while they work, and nothing beside them moves', async (size) => {
    let answer = () => {};
    const wait = <T,>(value: T) => () => new Promise<T>((resolve) => { answer = () => resolve(value); });
    await list(size, { actions: { checkArchive: wait({ ok: true as const, value: { uncovered: 0 } }), restore: wait({ ok: true as const, value: { name: 'Factory Approval' } }) } });
    const seen = () => [...main().querySelectorAll('th, button, a')].map((element) => { const r = element.getBoundingClientRect(); return [describeElement(element), ...[r.left, r.top + window.scrollY, r.width].map((n) => Math.round(n * 2) / 2)]; });
    const before = seen(), more = screen.getByRole('button', { name: `${W.more}: Standard Leave Approval` }), restore = screen.getByRole('button', { name: `${W.restore}: Factory Approval` });
    const working = async (button: HTMLElement) => {
      await waitFor(() => expect(button.querySelector('.action-spinner')).not.toBeNull());
      expect(seen()).toEqual(before);
      const [spinner, around] = [button.querySelector('.action-spinner')!, button].map((element) => element.getBoundingClientRect());
      expect([Math.abs(spinner!.left + spinner!.width / 2 - around!.left - around!.width / 2) < 3, spinner!.width > 8], 'the spinner is in the middle').toEqual([true, true]);
      await act(async () => { answer(); });
      await waitFor(() => expect(button.querySelector('.action-spinner')).toBeNull());
    };
    await act(async () => { restore.click(); });
    await working(restore);
    await act(async () => { more.click(); });
    await act(async () => { within(screen.getByRole('menu')).getAllByRole('menuitem')[2]!.click(); });
    await working(more);
  }, 60_000);

  it.each(['phone', 'desktop'] as const)('%s: fifty workflows with long names, the last one moved up', async (size) => {
    const rows = many(50), { actions } = await list(size, { rows });
    expect(outside()).toEqual([]);
    const last = rows[49]!.id;
    handleOf(last).focus();
    await userEvent.keyboard(' ');
    await waitFor(() => expect(rowOf(last).hasAttribute('data-dragging')).toBe(true));
    for (const place of ['49', '48', '47']) {
      await userEvent.keyboard('{ArrowUp}');
      await waitFor(() => expect(within(rowOf(last)).getByTestId('workflow-place').textContent).toBe(place));
    }
    await userEvent.keyboard(' ');
    await waitFor(() => expect(orderShown()[46]).toBe(last));
    await waitFor(() => expect(document.activeElement).toBe(handleOf(last)));
    await settled();
    const seen = rowOf(last).getBoundingClientRect();
    expect([seen.top < window.innerHeight, seen.bottom > 0], 'the moved row is in sight').toEqual([true, true]);
    await act(async () => { within(bar()).getByRole('button', { name: W.saveOrder }).click(); });
    await waitFor(() => expect(actions.saveOrder).toHaveBeenCalledTimes(1));
    expect(actions.saveOrder.mock.calls[0]![0].ids).toEqual([...rows.slice(0, 46).map((row) => row.id), last, ...rows.slice(46, 49).map((row) => row.id)]);
  }, 60_000);
});

/** The events a finger or a pen makes, one at a time, so the page can be looked at while the row is held. */
const point = (element: Element, type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', x: number, y: number) => act(async () => {
  element.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: 7, pointerType: 'touch',
    button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1, clientX: x, clientY: y }));
});
const middle = (element: Element) => { const r = element.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] as const; };
/** Takes the row by its dots and holds it over another one, a little to the side as a hand does. */
async function hold(moved: string, over: string) {
  const handle = handleOf(moved), [x, y] = middle(handle), way = middle(rowOf(over))[1] - middle(rowOf(moved))[1];
  await point(handle, 'pointerdown', x, y);
  for (let step = 1; step <= 10; step++) await point(handle, 'pointermove', x + 2 * step, y + (way * step) / 10);
  await waitFor(() => expect(rowOf(moved).hasAttribute('data-dragging')).toBe(true));
  return { handle, x: x + 20, y: y + way };
}

/** Takes the row with a real mouse, and lets go once the page shows each row's number as it is to be. */
async function dragTo(moved: string, over: string, numbers: string[]) {
  await commands.heldMouse({ do: 'take', from: page.elementLocator(handleOf(moved)).selector, over: page.elementLocator(handleOf(over)).selector });
  try { await waitFor(() => expect(places(), 'while the row is held').toEqual(numbers)); } finally { await commands.heldMouse({ do: 'letGo' }); }
}

describe('2. dragging', () => {
  it.each(['phone', 'tablet', 'desktop'] as const)('%s: with a mouse', async (size) => {
    const { actions } = await list(size, { height: TALL });
    await dragTo(STANDARD, RETAIL, ['2', '3', '1', '4']);
    await waitFor(() => expect(orderShown()).toEqual([STANDARD, RETAIL, MANAGEMENT, BRANCH]));
    await waitFor(() => expect(places()).toEqual(['1', '2', '3', '4']));
    expect(barShown()).toBe(true);
    expect(actions.saveOrder, 'nothing is saved by itself').not.toHaveBeenCalled();
    await settled();
    await dragTo(STANDARD, BRANCH, ['4', '1', '2', '3']);
    await waitFor(() => expect(orderShown()).toEqual([RETAIL, MANAGEMENT, BRANCH, STANDARD]));
    // dnd-kit drops every click in the 50 ms after a drag, so that letting go of a row presses nothing. Nobody is that fast.
    await new Promise((done) => setTimeout(done, 100));
    await userEvent.click(within(bar()).getByRole('button', { name: W.saveOrder }));
    await waitFor(() => expect(actions.saveOrder.mock.calls).toEqual([[{ version: 7, ids: [RETAIL, MANAGEMENT, BRANCH, STANDARD] }]]));
  }, 60_000);

  it.each(['phone', 'desktop'] as const)('%s: with a finger, seen while the row is held, and put back when the touch is broken off', async (size) => {
    await list(size, { height: TALL });
    const row = () => rowOf(STANDARD).getBoundingClientRect(), before = row(), cells = () => [...rowOf(STANDARD).children].map((cell) => Math.round(cell.getBoundingClientRect().width));
    const widths = cells(), rest = getComputedStyle(rowOf(STANDARD)).backgroundColor;
    const held = await hold(STANDARD, RETAIL);
    await waitFor(() => expect(places(), 'the numbers follow at once').toEqual(['2', '3', '1', '4']));
    expect(orderShown(), 'and the rows are still where they were read').toEqual([RETAIL, MANAGEMENT, STANDARD, BRANCH]);
    const { backgroundColor, boxShadow } = getComputedStyle(rowOf(STANDARD));
    expect([backgroundColor === rest, boxShadow === 'none'], 'it is marked and lifted').toEqual([false, false]);
    expect([Math.round(row().left), cells()], 'up and down only, at its own width').toEqual([Math.round(before.left), widths]);
    expect(row().top).toBeLessThan(before.top - 20);
    expect(spoken()).toBe('Standard Leave Approval, place 1 of 4.');
    await point(held.handle, 'pointercancel', held.x, held.y);
    await waitFor(() => expect(rowOf(STANDARD).hasAttribute('data-dragging')).toBe(false));
    expect([orderShown(), barShown()]).toEqual([[RETAIL, MANAGEMENT, STANDARD, BRANCH], false]);
    await settled();

    const again = await hold(STANDARD, RETAIL);
    await point(again.handle, 'pointerup', again.x, again.y);
    await waitFor(() => expect(orderShown()).toEqual([STANDARD, RETAIL, MANAGEMENT, BRANCH]));
    expect([places(), barShown()]).toEqual([['1', '2', '3', '4'], true]);
  }, 60_000);

  it('a row that is not this administrator\'s cannot be taken, and gives way to one that is', async () => {
    await list('desktop', { rows: ROWS.map((row) => (row.id === MANAGEMENT ? { ...row, mine: false, reach: null } : { ...row, reach: null })) });
    const handle = handleOf(MANAGEMENT), [x, y] = middle(handle);
    await point(handle, 'pointerdown', x, y);
    for (let step = 1; step <= 5; step++) await point(handle, 'pointermove', x, y - 20 * step);
    await point(handle, 'pointerup', x, y - 100);
    handle.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowUp}');
    await userEvent.keyboard(' ');
    expect([orderShown(), barShown()]).toEqual([[RETAIL, MANAGEMENT, STANDARD, BRANCH], false]);
    const held = await hold(STANDARD, RETAIL);
    await point(held.handle, 'pointerup', held.x, held.y);
    await waitFor(() => expect(orderShown()).toEqual([STANDARD, RETAIL, MANAGEMENT, BRANCH]));
  }, 60_000);

  /** Tab until this has the focus, which then shows. */
  async function tabTo(target: () => Element | null) {
    for (let presses = 0; presses < 60; presses++) {
      await userEvent.tab();
      if (document.activeElement !== target()) continue;
      const { outlineStyle, boxShadow } = getComputedStyle(document.activeElement!);
      expect(outlineStyle !== 'none' || boxShadow !== 'none', `the focus shows on ${describeElement(document.activeElement!)}`).toBe(true);
      return;
    }
    throw new Error('Tab never reached the control');
  }
  it.each(['phone', 'desktop'] as const)('%s: with the keyboard alone: picked up, moved, put back with Escape, moved again and saved', async (size) => {
    const { actions } = await list(size, { height: TALL });
    await tabTo(() => handleOf(STANDARD));
    await userEvent.keyboard(' ');
    await waitFor(() => expect(spoken()).toBe('Standard Leave Approval picked up, place 3 of 4.'));
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(spoken()).toBe('Standard Leave Approval, place 2 of 4.'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(spoken()).toBe('Standard Leave Approval put back at place 3.'));
    expect([orderShown(), barShown(), document.activeElement === handleOf(STANDARD)]).toEqual([[RETAIL, MANAGEMENT, STANDARD, BRANCH], false, true]);
    await settled();

    await userEvent.keyboard(' ');
    await waitFor(() => expect(spoken()).toBe('Standard Leave Approval picked up, place 3 of 4.'));
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(spoken()).toBe('Standard Leave Approval, place 2 of 4.'));
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(spoken()).toBe('Standard Leave Approval, place 1 of 4.'));
    await userEvent.keyboard(' ');
    await waitFor(() => expect(spoken()).toBe('Standard Leave Approval put down at place 1 of 4. Save Order to keep it.'));
    await waitFor(() => expect(document.activeElement, 'the focus stays on the row that moved').toBe(handleOf(STANDARD)));
    expect(orderShown()).toEqual([STANDARD, RETAIL, MANAGEMENT, BRANCH]);
    const save = within(bar()).getByRole('button', { name: W.saveOrder });
    for (let presses = 0; document.activeElement !== save; presses++) {
      expect(presses, 'Save Order is reached backwards from the row').toBeLessThan(10);
      await userEvent.tab({ shift: true });
    }
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(actions.saveOrder).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: W.listTitle })));
  }, 60_000);
});

// ── What can be read ─────────────────────────────────────────────────────────────────────────────────────────
const canvas = document.createElement('canvas');
canvas.width = canvas.height = 1;
const pixel = canvas.getContext('2d', { willReadFrequently: true })!;
/** Colours laid over each other as the engine paints them, whatever notation they are written in: how bright the result is. */
function brightness(colors: string[]): number {
  pixel.fillStyle = '#fff';
  pixel.fillRect(0, 0, 1, 1);
  for (const color of colors) { pixel.fillStyle = color; pixel.fillRect(0, 0, 1, 1); }
  return [...pixel.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
}
function contrast(element: Element): number {
  const ground: string[] = [];
  for (let up: Element | null = element; up; up = up.parentElement) ground.unshift(getComputedStyle(up).backgroundColor);
  const [ink, paper] = [brightness([...ground, getComputedStyle(element).color]), brightness(ground)];
  return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
}

describe('3. light and dark', () => {
  it.each([['light', 'desktop'], ['dark', 'desktop'], ['light', 'phone'], ['dark', 'phone']] as const)('%s, %s: the dots, the notes, the bar and the marked choices can be read', async (theme, size) => {
    const dark = theme === 'dark';
    await list(size, { dark, height: TALL });
    const hint = screen.getByText(W.orderHint);
    for (const id of orderShown()) expect(contrast(handleOf(id!)), 'the six dots').toBeGreaterThanOrEqual(3);
    expect(contrast(hint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(screen.getByTestId('workflow-note'))).toBeGreaterThanOrEqual(4.5);
    const held = await hold(STANDARD, MANAGEMENT);
    expect(contrast(handleOf(STANDARD)), 'the dots of the row that is held').toBeGreaterThanOrEqual(3);
    await point(held.handle, 'pointerup', held.x, held.y);
    await waitFor(() => expect(barShown()).toBe(true));
    await settled();
    expect(contrast(screen.getByText(W.orderChanged))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(within(bar()).getByRole('button', { name: W.cancel }))).toBeGreaterThanOrEqual(4.5);
    cleanup();

    await form(size, { dark, name: 'Retail Approval', checkFirst: true, reach: { companyIds: [RETAIL_CO], eligibility: { departmentIds: VALUES.departmentIds.map((one) => one.value) } } });
    await waitFor(() => expect(document.querySelectorAll('[data-stray]')).toHaveLength(1));
    expect(contrast(document.querySelector('[data-stray] > span')!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(screen.getByText(/^The marked choice/))).toBeGreaterThanOrEqual(4.5);
  }, 60_000);
});

const insideWindow = (element: Element) => {
  const r = element.getBoundingClientRect();
  return { left: r.left >= 0, right: r.right <= document.documentElement.clientWidth + 0.5, top: r.top >= 0, bottom: r.bottom <= window.innerHeight + 0.5 };
};
const WHOLE = { left: true, right: true, top: true, bottom: true };

describe('4. what opens stays inside the window', () => {
  it.each(CASES)('%s, %s: More on the first and the last row, and every list of the form', async (size, locale) => {
    const w = CATALOGUES[locale].leaveApprovalTemplates.workflows;
    await list(size, { locale });
    const height = table().getBoundingClientRect().height;
    for (const row of [ROWS[0]!, ROWS[3]!]) {
      const more = screen.getByRole('button', { name: `${w.more}: ${row.name}` });
      more.scrollIntoView({ block: 'nearest' });
      await act(async () => { more.click(); });
      const menu = await screen.findByRole('menu');
      expect(insideWindow(menu), row.name).toEqual(WHOLE);
      expect(within(menu).getAllByRole('menuitem').filter((item) => item.getBoundingClientRect().height < 43.5)).toEqual([]);
      expect(table().getBoundingClientRect().height, 'the table does not grow').toBe(height);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    }
    cleanup();

    const everything = Object.fromEntries(LEAVE_WORKFLOW_FIELDS.map((key) => [key, VALUES[key].map((one) => one.value)]));
    const { errors } = await form(size, { locale, name: 'Retail Approval', names: NAMES, checkFirst: true, reach: { companyIds: [RETAIL_CO], eligibility: { groups: [everything, {}] } } });
    await waitFor(() => expect(document.querySelectorAll('[data-stray]')).toHaveLength(14));
    const section = document.getElementById('template-who')!, edge = section.getBoundingClientRect();
    expect(document.documentElement.scrollWidth, 'the form').toBeLessThanOrEqual(SCREENS[size].width);
    expect([...section.querySelectorAll('*')].filter((element) => { const r = element.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.right > edge.right + 1; }).map(describeElement)).toEqual([]);
    // The fifteen boxes of the first group and the companies.
    const openers = [...section.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].slice(0, 15);
    for (const opener of openers) {
      opener.scrollIntoView({ block: 'center' });
      await act(async () => { opener.click(); });
      const panel = document.getElementById(opener.getAttribute('aria-controls')!)!, sides = insideWindow(panel);
      expect([sides.left, sides.right], opener.parentElement!.previousElementSibling!.textContent!).toEqual([true, true]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(SCREENS[size].width);
      await act(async () => { opener.click(); });
    }
    expect(errors, errors.join('\n')).toEqual([]);
  }, 60_000);
});

/** THE PICTURES, as the real engine draws them: one line of JSON each, to be laid beside the approved ones. */
describe('5. the pictures', () => {
  /** The window as tall as the page, and the runner's own shrinking of the page off. */
  const shot = async (name: string, element: HTMLElement) => {
    const frame = window.frameElement!.parentElement!, style = frame.getAttribute('style'), scale = frame.getAttribute('data-scale');
    const put = (attribute: string, value: string | null) => (value === null ? frame.removeAttribute(attribute) : frame.setAttribute(attribute, value));
    frame.style.setProperty('transform', 'none', 'important');
    frame.setAttribute('data-scale', '1');
    try {
      const image = await page.screenshot({ element, path: `../.vitest-attachments/86f2a191-${name}.png`, animations: 'disabled', scale: 'css', base64: true,
        style: '#vitest-tester [data-scale], #tester-ui [data-scale] { transform: none !important; }' });
      expect(image.base64.length, name).toBeGreaterThan(1000);
      console.info('LEAVE_WORKFLOW_PREVIEW ' + JSON.stringify({ name: `86f2a191-${name}`, png: image.base64 }));
    } finally {
      put('style', style);
      put('data-scale', scale);
    }
  };
  /** Before anything is held: a window that changes its size ends a drag. */
  const wholePage = async () => { await page.viewport(window.innerWidth, Math.max(900, document.documentElement.scrollHeight + 8)); window.scrollTo(0, 0); await settled(); };

  it.each([['desktop', 'light', 'en'], ['desktop', 'dark', 'en'], ['phone', 'light', 'en'], ['desktop', 'light', 'ta'], ['phone', 'light', 'ta']] as const)('the list: %s, %s, %s', async (size, theme, locale) => {
    await list(size, { locale, dark: theme === 'dark' });
    await wholePage();
    await shot(`list-${SCREENS[size].width}-${theme}-${locale}`, main());
  });

  it.each(['desktop', 'phone'] as const)('a row while it is held, after an order changed: %s', async (size) => {
    await list(size);
    await wholePage();
    const first = await hold(BRANCH, STANDARD);
    await point(first.handle, 'pointerup', first.x, first.y);
    await waitFor(() => expect(barShown()).toBe(true));
    await settled();
    const held = await hold(MANAGEMENT, RETAIL);
    await shot(`held-${SCREENS[size].width}`, main());
    await point(held.handle, 'pointerup', held.x, held.y);
  });

  it.each(['desktop', 'phone'] as const)('a search by Employee ID: %s', async (size) => {
    await list(size, { actions: { searchEmployees: async () => ({ ok: true, value: { tooMany: false, employees: [{ ...AINA, leaveTypes: [{ name: 'Annual Leave', workflowId: MANAGEMENT }] }] } }) } });
    await act(async () => { fireEvent.change(box(), { target: { value: 'CHCE0067' } }); });
    await waitFor(() => expect(orderShown()).toEqual([RETAIL, MANAGEMENT]));
    await wholePage();
    await shot(`search-${SCREENS[size].width}`, main());
  });

  it('nothing found, and the question before Archive', async () => {
    await list('desktop', { actions: { checkArchive: async () => ({ ok: true, value: { uncovered: 12 } }) } });
    await act(async () => { fireEvent.change(box(), { target: { value: 'CHCE9999' } }); });
    await waitFor(() => expect(screen.getByText(fill(W.noMatch, { search: 'CHCE9999' }))).toBeVisible());
    await shot('nothing-found-1280', main());
    await act(async () => { fireEvent.change(box(), { target: { value: '' } }); });
    await act(async () => { screen.getByRole('button', { name: `${W.more}: Standard Leave Approval` }).click(); });
    await act(async () => { within(screen.getByRole('menu')).getAllByRole('menuitem')[2]!.click(); });
    await shot('archive-1280', await screen.findByRole('alertdialog'));
  });

  it.each([['desktop', 'light'], ['phone', 'light'], ['desktop', 'dark']] as const)('who it applies to, with a company taken away: %s, %s', async (size, theme) => {
    await form(size, { dark: theme === 'dark', code: 'RT-01', name: 'Retail Approval', reach: { companyIds: [RETAIL_CO, FOODS_CO],
      eligibility: { groups: [{ departmentIds: VALUES.departmentIds.map((one) => one.value), employmentTypes: ['full_time'] }, { positionIds: [VALUES.positionIds[0].value] }] } } });
    await wholePage();
    await shot(`form-${SCREENS[size].width}-${theme}`, main());
    await act(async () => { screen.getByRole('button', { name: fill(W.who.remove, { name: 'Cendana Foods' }) }).click(); });
    await waitFor(() => expect(document.querySelectorAll('[data-stray]')).toHaveLength(1));
    await shot(`form-marked-${SCREENS[size].width}-${theme}`, document.getElementById('template-who')!);
  });

  it('an archived workflow is only in its own part', async () => {
    await list('desktop');
    expect(orderShown()).not.toContain(FACTORY);
    await shot('archived-1280', screen.getByRole('region', { name: fill(W.archivedTitle, { count: 1 }) }));
  });
});
