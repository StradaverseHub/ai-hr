/**
 * Board 3f49a779 — Add Replacement Credit and its View Attendance Records panel in a real engine, at 360, 768 and 1324 px, in
 * light and dark: nothing slides sideways, the fields hold still while attendance is read, the total stays in view, every text is
 * readable, everything is big enough to touch and has a name, and the whole form works from the keyboard. jsdom computes no
 * layout and no colour, so test/add-replacement-credit-page-3f49a779.dom.test.tsx cannot see any of this.
 *
 * The accessibility check is this file's own (`faults`): no checker is installed in this repository. It covers names, ids,
 * references, contrast, target size and visible focus, which are what this page could get wrong. Fictional people and dates.
 */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/leave-credit/new',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { LeaveCreditGrantForm, type LeaveCreditGrantActions } from '../components/leave/leave-credit-grant-form';
import type { LeaveCreditDayFacts } from '../components/leave/leave-credit-request-table';
import type { AttendanceRecordsView, LeaveCreditGrantDayView } from '../lib/leave-credit-grant';

const REST = '2026-08-09';
const NIGHT = '2026-08-08';
const WORKED = '2026-08-05';
const FAILED = '2026-08-02';
const DAYS: Record<string, LeaveCreditDayFacts> = {
  [REST]: { kind: 'rest_day', actualClockIn: '08:00:00', actualClockOut: '17:00:00', shiftStart: null, shiftEnd: null, measuredExtendedMinutes: 0, approvedOtPlan: null, overtimeMinutes: 0, alreadyCredited: false },
  [NIGHT]: { kind: 'off_day', actualClockIn: '21:55:00', actualClockOut: '06:05:00', shiftStart: null, shiftEnd: null, measuredExtendedMinutes: 0, approvedOtPlan: { start: '22:00', end: '06:00', minutes: 480 }, overtimeMinutes: 480, alreadyCredited: false },
  [WORKED]: { kind: 'workday', actualClockIn: '08:54:00', actualClockOut: null, shiftStart: '09:00:00', shiftEnd: '18:00:00', measuredExtendedMinutes: 0, approvedOtPlan: null, overtimeMinutes: 0, alreadyCredited: false },
  [FAILED]: { kind: 'rest_day', actualClockIn: null, actualClockOut: null, shiftStart: null, shiftEnd: null, measuredExtendedMinutes: 0, approvedOtPlan: null, overtimeMinutes: 0, alreadyCredited: false },
};
const scheduled = ({ kind, shiftStart, shiftEnd, approvedOtPlan }: LeaveCreditDayFacts): LeaveCreditGrantDayView => ({ kind, shiftStart, shiftEnd, approvedOtPlan, scheduleName: null, shiftCode: null, shiftName: null, alreadyCredited: false });
const recordsOf = (date: string): AttendanceRecordsView => {
  const { kind, actualClockIn, actualClockOut, shiftStart, shiftEnd, approvedOtPlan } = DAYS[date];
  const place = 'Fictional Distribution Centre, North Gate (Fictional Industrial Park)';
  return {
    employee: { name: 'Fictional Worker', code: 'FX-0001', companyName: 'Fictional Trading Sdn Bhd' },
    recordPresent: true, clockIn: actualClockIn, clockOut: actualClockOut, kind, shiftCode: null, shiftName: null, shiftStart, shiftEnd, approvedOtPlan,
    records: [
      ...(actualClockIn ? [{ at: actualClockIn, direction: 'in' as const, place, nextDay: false }] : []),
      ...(actualClockOut ? [{ at: actualClockOut, direction: 'out' as const, place, nextDay: actualClockOut < actualClockIn! }] : []),
    ],
  };
};
/** Held until released, so the page can be measured while a date is still being read. */
let held: Promise<void> | null = null;
const save = vi.fn<LeaveCreditGrantActions['save']>();
const actions: LeaveCreditGrantActions = {
  save,
  context: async () => ({
    tiers: { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 },
    ordinaryDayAllowed: true, policyEnabled: true, firstSchedule: true, allowFirstSchedule: true, ownRecord: false,
  }),
  day: async (date) => { await held; return scheduled(DAYS[date]); },
  dayFacts: async (date) => { await held; if (date === FAILED) throw new Error('network'); return DAYS[date]; },
  claimReview: async (date) => { if (date === FAILED) throw new Error('network'); return { basis: 'legacy' }; },
  records: async (date) => { if (date === FAILED) throw new Error('network'); return recordsOf(date); },
};

type Width = 360 | 768 | 1324;
const WIDTHS: Width[] = [360, 768, 1324];
const LOOKS = WIDTHS.flatMap((width) => [false, true].map((dark) => ({ width, dark, name: `${width} px, ${dark ? 'dark' : 'light'}` })));

/** The page column as the shell gives it: its own scroller, and beside the 248 px sidebar from 1024 px on. */
async function mount(width: Width, dark = false, locale: 'en' | 'ta' = 'en') {
  await page.viewport(width, 800);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', dark);
  const shell = (children: ReactNode) => (
    <div data-app-content style={{ height: 800, width: width >= 1024 ? width - 248 : width, display: 'flex', flexDirection: 'column' }}>
      <main className="relative min-w-0 flex-1 overflow-y-auto pb-1" data-testid="main">{children}</main>
    </div>
  );
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={locale === 'en' ? en : ta}>
      {shell(
        <LeaveCreditGrantForm
          employees={[{ id: 'e1', name: 'Fictional Worker', code: 'FX-0001', company: 'Fictional Trading Sdn Bhd' }, { id: 'e2', name: 'Another Fictional Worker', code: 'FX-0002', company: 'Fictional Retail Sdn Bhd' }]}
          today="2026-09-17"
          replacementType={{ id: 'rl', name: 'Replacement Leave' }}
          actions={actions}
        />,
      )}
    </NextIntlClientProvider>,
  );
}

const still = document.createElement('style');
still.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; } body { margin: 0; }';
beforeEach(() => {
  document.head.append(still);
  held = null;
  save.mockReset();
  save.mockResolvedValue({ error: 'This credit was refused for a fictional reason.' });
});
afterEach(async () => {
  cleanup();
  still.remove();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  await page.viewport(1280, 720);
});

const at = <T extends HTMLElement = HTMLElement>(testId: string, row = 0) => screen.getAllByTestId(testId)[row] as T;
const set = (element: Element, value: string) => act(async () => void fireEvent.change(element, { target: { value } }));
const press = (element: Element) => act(async () => void fireEvent.click(element));
const known = (row: number, state = 'known') => waitFor(() => expect(at('leave-credit-attendance', row).dataset.state).toBe(state));
async function pick() {
  await press(at('leave-credit-employee-picker').querySelector('button')!);
  await act(async () => void fireEvent.mouseDown(screen.getByRole('option', { name: 'FX-0001 — Fictional Worker' })));
  await waitFor(() => expect(at('leave-credit-date')).toBeEnabled());
}
async function enter(row: number, date: string, start: string, end: string, state = 'known') {
  if (row > 0) await press(at('leave-credit-add-row'));
  await set(at('leave-credit-date', row), date);
  await known(row, state);
  await set(at('leave-credit-claim-start', row), start);
  await set(at('leave-credit-claim-end', row), end);
}
/** Everything the page can show at once: plain, past midnight, a missing clock-out, a failed read, the agreement and a refusal. */
async function fillEverything() {
  await pick();
  await enter(0, REST, '08:00', '17:00');
  await enter(1, NIGHT, '22:00', '06:00');
  await enter(2, WORKED, '18:00', '22:15');
  await enter(3, FAILED, '08:00', '17:00', 'unavailable');
  await set(document.querySelector('textarea[name="reason"]')!, 'Fictional stock take');
  await press(document.querySelector('input[name="firstScheduleConsent"]')!);
  await waitFor(() => expect(at('leave-credit-submit')).toBeEnabled());
}

// ── The accessibility check ───────────────────────────────────────────────────────────────────────────────────────────

const canvas = document.createElement('canvas');
canvas.width = canvas.height = 1;
const pixel = canvas.getContext('2d', { willReadFrequently: true })!;
/** Colours laid over each other, as the engine itself paints them, whatever notation they are written in. */
function painted(colors: string[]): [number, number, number] {
  pixel.globalAlpha = 1;
  pixel.fillStyle = '#fff';
  pixel.fillRect(0, 0, 1, 1);
  for (const color of colors) {
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}
const luminance = (rgb: number[]) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
function contrastOf(element: Element): number {
  const layers: string[] = [];
  for (let up: Element | null = element; up; up = up.parentElement) layers.unshift(getComputedStyle(up).backgroundColor);
  const [text, ground] = [luminance(painted([...layers, getComputedStyle(element).color])), luminance(painted(layers))];
  return (Math.max(text, ground) + 0.05) / (Math.min(text, ground) + 0.05);
}
const shown = (element: Element) => {
  const { width, height } = element.getBoundingClientRect();
  return width > 1 && height > 1 && getComputedStyle(element).visibility === 'visible';
};
const CONTROLS = 'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"]';
const words = (element: Element | null | undefined) => element?.textContent?.trim() ?? '';
function nameOf(control: Element): string {
  const by = control.getAttribute('aria-labelledby');
  if (by) return by.split(/\s+/).map((id) => words(document.getElementById(id))).join(' ').trim();
  return control.getAttribute('aria-label')?.trim() || [...((control as HTMLInputElement).labels ?? [])].map(words).join(' ') || (control.matches('input, textarea') ? '' : words(control));
}
/** Everything wrong with what is on screen inside `root`, in words; [] is a pass. */
function faults(root: HTMLElement, minimumTarget: number): string[] {
  const found: string[] = [];
  const called = (element: Element) => `<${element.tagName.toLowerCase()}> ${element.getAttribute('data-testid') ?? words(element).slice(0, 40)}`;
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const read = new Set<Element>();
  while (texts.nextNode()) if (words(texts.currentNode as unknown as Element)) read.add(texts.currentNode.parentElement!);
  for (const field of root.querySelectorAll<HTMLInputElement>('input, textarea')) if (field.value && !['checkbox', 'hidden'].includes(field.type)) read.add(field);
  for (const element of read) {
    // A control that is switched off is exempt; so is what only a screen reader is given.
    if (!shown(element) || element.closest(':disabled, [aria-hidden="true"] svg')) continue;
    const { fontSize, fontWeight } = getComputedStyle(element);
    const large = parseFloat(fontSize) >= 24 || (parseFloat(fontSize) >= 18.66 && Number(fontWeight) >= 700);
    const ratio = contrastOf(element);
    if (ratio < (large ? 3 : 4.5)) found.push(`contrast ${ratio.toFixed(2)}: ${called(element)}`);
  }
  for (const control of root.querySelectorAll(CONTROLS)) {
    if (!shown(control)) continue;
    if (!nameOf(control)) found.push(`no name: ${called(control)}`);
    const target = control.matches('[type="checkbox"]') ? control.closest('label') ?? control : control;
    // The shared drawer's own close button is the same everywhere in the application.
    if (target.getBoundingClientRect().height < minimumTarget - 0.5 && nameOf(control) !== en.components.drawer.close) found.push(`${Math.round(target.getBoundingClientRect().height)} px high: ${called(control)}`);
  }
  const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) found.push(`id used twice: ${id}`);
  for (const attribute of ['aria-describedby', 'aria-labelledby', 'aria-controls'])
    for (const element of root.querySelectorAll(`[${attribute}]`))
      for (const id of element.getAttribute(attribute)!.split(/\s+/)) if (!document.getElementById(id)) found.push(`${attribute} points nowhere (${id}): ${called(element)}`);
  for (const table of root.querySelectorAll('table')) if (table.querySelectorAll('th').length === 0) found.push('a table without headings');
  return found;
}
/** What sticks out of `root` on either side, or hides text inside itself. */
function overflowing(root: HTMLElement): string[] {
  const edge = root.getBoundingClientRect();
  const out = [...root.querySelectorAll('*')].filter(shown).filter((element) => {
    const box = element.getBoundingClientRect();
    return box.right > edge.right + 1 || box.left < edge.left - 1;
  });
  return [...out.map((element) => `outside: ${element.tagName} ${element.getAttribute('data-testid') ?? words(element).slice(0, 40)}`), ...(root.scrollWidth > root.clientWidth ? [`scrolls sideways: ${root.scrollWidth} in ${root.clientWidth}`] : [])];
}
/** What is printed over something else: two texts or fields that share more than a hair, neither inside the other. The bar lies over
 *  the page on purpose. */
function overlapping(root: HTMLElement): string[] {
  const bar = screen.queryByTestId('leave-credit-bar');
  const pieces = [...root.querySelectorAll<HTMLElement>('*')].flatMap((element) => {
    if (!shown(element) || bar?.contains(element)) return [];
    if (element.matches(CONTROLS)) return [{ element, box: element.getBoundingClientRect() }];
    if (![...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())) return [];
    const text = document.createRange();
    text.selectNodeContents(element);
    return [{ element, box: text.getBoundingClientRect() }];
  });
  const called = (element: HTMLElement) => element.dataset.testid ?? element.getAttribute('aria-label') ?? words(element).slice(0, 40);
  return pieces.flatMap((a, i) => pieces.slice(i + 1).filter((b) =>
    !a.element.contains(b.element) && !b.element.contains(a.element)
    && Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 2 && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 2,
  ).map((b) => `${called(a.element)} and ${called(b.element)}`));
}

describe.each(LOOKS)('$name', ({ width, dark }) => {
  const minimumTarget = width === 360 ? 44 : 24;

  it('the page: nothing sideways, the total in view, readable, named and big enough', async () => {
    await mount(width, dark);
    const main = screen.getByTestId('main');
    expect(faults(main, minimumTarget), 'before an employee is picked').toEqual([]);
    await fillEverything();
    await press(at('leave-credit-submit'));
    await screen.findByTestId('leave-credit-refused');
    // The section's own width decides: one line per date with column headings, or a card per date.
    expect(getComputedStyle(at('leave-credit-row')).display).toBe(width === 1324 ? 'table-row' : 'grid');
    expect(at('leave-credit-table').querySelector('thead')!.getBoundingClientRect().height > 0).toBe(width === 1324);
    for (const place of [0, main.scrollHeight / 2, main.scrollHeight]) {
      main.scrollTop = place;
      const bar = at('leave-credit-bar').getBoundingClientRect();
      expect(bar.bottom, `the bar, scrolled to ${place}`).toBeLessThanOrEqual(801);
      expect(bar.height, 'and it leaves room for the form').toBeLessThan(480);
    }
    expect(overflowing(main)).toEqual([]);
    expect(overlapping(main)).toEqual([]);
    // Room for a time and the browser's own clock button.
    for (const field of [...screen.getAllByTestId('leave-credit-claim-start'), ...screen.getAllByTestId('leave-credit-claim-end')]) expect(field.clientWidth).toBeGreaterThanOrEqual(104);
    expect(faults(main, minimumTarget)).toEqual([]);
    main.scrollTop = 0;
    await page.screenshot({ path: `../.vitest-attachments/3f49a779-page-${width}-${dark ? 'dark' : 'light'}.png`, animations: 'disabled', scale: 'css' });
  });

  it('View Attendance Records: the same, on every kind of day', async () => {
    await mount(width, dark);
    await fillEverything();
    await press(at('leave-credit-view-records', 1));
    const panel = await screen.findByRole('dialog');
    await waitFor(() => expect(within(panel).getAllByTestId('attendance-records-line')).toHaveLength(1));
    const room = panel.getBoundingClientRect();
    expect([Math.round(room.right), room.left >= 0, room.height <= 800]).toEqual([width, true, true]);
    if (width < 1024) expect(Math.round(room.width), 'a phone or a tablet gives it the whole screen').toBe(width);
    for (const [index, test] of [[1, 'attendance-records-line'], [2, 'attendance-records-line'], [3, 'attendance-records-failed'], [0, 'attendance-records-line']] as const) {
      await press(within(panel).getAllByTestId('attendance-records-date')[index]);
      await waitFor(() => expect(within(panel).getByTestId('attendance-records-day').querySelector(`[data-testid="${test}"]`)).not.toBeNull());
      expect(overflowing(panel), `date ${index + 1}`).toEqual([]);
      expect(overlapping(within(panel).getByTestId('attendance-records-day').parentElement!), `date ${index + 1}`).toEqual([]);
      expect(faults(panel, minimumTarget), `date ${index + 1}`).toEqual([]);
    }
    // The bars end inside their own track.
    for (const bar of panel.querySelectorAll<HTMLElement>('[data-testid="attendance-records-bars"] .absolute.rounded-sm')) {
      const [inner, track] = [bar.getBoundingClientRect(), bar.parentElement!.getBoundingClientRect()];
      expect([inner.left >= track.left - 1, inner.right <= track.right + 2]).toEqual([true, true]);
    }
    await page.screenshot({ path: `../.vitest-attachments/3f49a779-panel-${width}-${dark ? 'dark' : 'light'}.png`, animations: 'disabled', scale: 'css' });
  });
});

describe('holding still', () => {
  it.each(WIDTHS)('%s px: no field, button or total moves while a date is read, nor when its answer comes', async (width) => {
    await mount(width);
    const places = () => ['leave-credit-date', 'leave-credit-claim-start', 'leave-credit-claim-end', 'leave-credit-row-credit', 'leave-credit-view-records', 'leave-credit-add-row', 'leave-credit-total', 'leave-credit-submit']
      .map((id) => { const { left, top, width: w, height } = at(id).getBoundingClientRect(); return `${id} ${[left, top, w, height].map(Math.round).join(' ')}`; });
    await pick();
    const before = places();
    let release!: () => void;
    held = new Promise((done) => { release = done; });
    await set(at('leave-credit-date'), REST);
    expect(at('leave-credit-attendance').dataset.state).toBe('checking');
    expect(places(), 'while it is read').toEqual(before);
    await act(async () => release());
    await known(0);
    expect(places(), 'once it is known').toEqual(before);
    await set(at('leave-credit-claim-start'), '08:00');
    await set(at('leave-credit-claim-end'), '17:00');
    // The button's own line ("Add each date…") empties without moving it.
    expect(places().filter((place) => !place.startsWith('leave-credit-row-credit') && !place.startsWith('leave-credit-total'))).toEqual(before.filter((place) => !place.startsWith('leave-credit-row-credit') && !place.startsWith('leave-credit-total')));
  });
});

describe('in the longest language', () => {
  it.each(WIDTHS)('%s px, Tamil: nothing sideways and nothing over anything else, on the page or in the panel', async (width) => {
    await mount(width, false, 'ta');
    await fillEverything();
    expect(overflowing(screen.getByTestId('main'))).toEqual([]);
    expect(overlapping(screen.getByTestId('main'))).toEqual([]);
    expect([...at('leave-credit-table').querySelectorAll('th')].filter((th) => th.scrollWidth > th.clientWidth + 1).map(words)).toEqual([]);
    await press(at('leave-credit-view-records', 1));
    const panel = await screen.findByRole('dialog');
    await waitFor(() => expect(within(panel).getAllByTestId('attendance-records-line')).toHaveLength(1));
    expect(overflowing(panel)).toEqual([]);
    expect(overlapping(within(panel).getByTestId('attendance-records-day').parentElement!)).toEqual([]);
  });
});

describe('with the keyboard alone', () => {
  /** Presses Tab until another control has the focus: a date field is several stops of its own, and Firefox stops at the scrolling
   *  page itself, so that arrow keys can scroll it. */
  async function next(): Promise<HTMLElement> {
    const from = document.activeElement;
    for (let presses = 0; presses < 8; presses++) {
      await userEvent.tab();
      if (document.activeElement !== from && document.activeElement !== screen.getByTestId('main')) break;
    }
    const reached = document.activeElement as HTMLElement;
    expect(reached, 'Tab reaches another control').not.toBe(from);
    const { outlineStyle, boxShadow } = getComputedStyle(reached);
    expect(outlineStyle !== 'none' || boxShadow !== 'none', `the focus shows on ${reached.outerHTML.slice(0, 120)}`).toBe(true);
    // Nothing reached is behind the bar that stays at the bottom.
    const bar = screen.queryByTestId('leave-credit-bar');
    if (bar && !bar.contains(reached) && !reached.closest('[role="dialog"], [role="alertdialog"]')) await waitFor(() => expect(reached.getBoundingClientRect().bottom, `${reached.outerHTML.slice(0, 120)} is clear of the bar`).toBeLessThanOrEqual(bar.getBoundingClientRect().top + 1));
    return reached;
  }
  const what = (element: HTMLElement) => element.dataset.testid ?? element.getAttribute('name') ?? element.getAttribute('aria-label') ?? '';

  it.each([360, 1324] as const)('%s px: pick, fill, look at the records, add, and leave', async (width) => {
    await mount(width);
    const trigger = at('leave-credit-employee-picker').querySelector('button')!;
    // It looks like the field it is: a box as wide as its place, before and after somebody is picked.
    const looksLikeAField = () => {
      expect(getComputedStyle(trigger).borderTopWidth).toBe('1px');
      expect(trigger.getBoundingClientRect().width).toBeCloseTo(at('leave-credit-employee-picker').getBoundingClientRect().width, 0);
    };
    looksLikeAField();
    expect(await next(), 'the employee is the first stop').toBe(trigger);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getAllByRole('option', { name: /Fictional Worker/ })).toHaveLength(2));
    await userEvent.keyboard('0001');
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(at('leave-credit-date')).toBeEnabled());
    await waitFor(() => expect(trigger).toHaveFocus());
    looksLikeAField();

    const date = await next();
    expect(what(date)).toBe('leave-credit-date');
    await userEvent.fill(date, REST);
    await known(0);
    const order = [what(date)];
    for (const value of ['08:00', '17:00']) {
      const field = await next();
      order.push(what(field));
      await userEvent.fill(field, value);
    }
    const view = await next();
    expect([...order, what(view)]).toEqual(['leave-credit-date', 'leave-credit-claim-start', 'leave-credit-claim-end', 'leave-credit-view-records']);

    await userEvent.keyboard('{Enter}');
    const panel = await screen.findByRole('dialog');
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    await waitFor(() => expect(within(panel).getAllByTestId('attendance-records-line')).toHaveLength(1));
    // Focus stays inside while it is open, whichever way it goes round.
    for (let stop = 0; stop < 5; stop++) {
      await userEvent.tab();
      expect(panel.contains(document.activeElement)).toBe(true);
    }
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(view).toHaveFocus());
    expect([at<HTMLInputElement>('leave-credit-date').value, at<HTMLInputElement>('leave-credit-claim-end').value]).toEqual([REST, '17:00']);

    expect(what(await next())).toBe('leave-credit-add-row');
    const reason = await next();
    expect(what(reason)).toBe('reason');
    await userEvent.keyboard('Fictional stock take');
    expect(what(await next())).toBe('firstScheduleConsent');
    await userEvent.keyboard(' ');
    expect(what(await next())).toBe('leave-credit-cancel');
    await waitFor(() => expect(at('leave-credit-submit')).toBeEnabled());
    expect(what(await next())).toBe('leave-credit-submit');
    await userEvent.keyboard('{Enter}');
    const refused = await screen.findByTestId('leave-credit-refused');
    await waitFor(() => expect(refused).toHaveFocus());
    expect(save).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(save.mock.calls[0][0])).toMatchObject({ workedDate: REST, claimStart: '08:00', claimEnd: '17:00', shownDays: '1', reason: 'Fictional stock take', firstScheduleConsent: 'on' });

    // Leaving asks, and Keep editing gives the focus back.
    expect(what(await next())).toBe('leave-credit-cancel');
    await userEvent.keyboard('{Enter}');
    const question = await screen.findByRole('alertdialog');
    expect(faults(question, 24)).toEqual([]);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(at('leave-credit-cancel')).toHaveFocus());
  });
});
