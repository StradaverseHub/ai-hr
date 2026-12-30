/**
 * Board 08baa4ba — Add Replacement Credit where HR enters the credited days, in a real engine at 1280 and 390 px wide: it reads as
 * the approved picture does, the notes under a date have their room from the start so that nothing moves while attendance is read,
 * the days look like a field and the times do not, and the whole form works from the keyboard. jsdom computes no layout and no
 * colour, so test/declared-credit-form-08baa4ba.dom.test.tsx cannot see any of this.
 *
 * What the two forms share is measured in add-replacement-credit-page-3f49a779.browser.test.tsx. Fictional people and dates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/leave-credit/new',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveCreditGrantForm, type LeaveCreditGrantActions } from '../components/leave/leave-credit-grant-form';
import type { CreditDateView, LeaveCreditGrantDayView } from '../lib/leave-credit-grant';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh };
type Locale = keyof typeof CATALOGUES;
type Width = 1280 | 390;
const WIDTHS: Width[] = [1280, 390];

/** The three dates of the approved picture, and one whose attendance cannot be read. */
const NONE = '2026-08-09';
const OVERTIME = '2026-08-08';
const PLAIN = '2026-08-05';
const FAILED = '2026-08-02';
const KINDS: Record<string, LeaveCreditGrantDayView['kind']> = { [NONE]: 'rest_day', [OVERTIME]: 'off_day', [PLAIN]: 'workday', [FAILED]: 'rest_day' };
const known = (workedDate: string, clockIn: string | null, clockOut: string | null, overtime: 'none' | 'recorded' = 'none'): CreditDateView => ({ workedDate, read: true, clockIn, clockOut, overtime, overtimeClaimed: false });
const ATTENDANCE: Record<string, CreditDateView> = {
  [NONE]: known(NONE, null, null),
  [OVERTIME]: known(OVERTIME, '21:55:00', '06:05:00', 'recorded'),
  [PLAIN]: known(PLAIN, '08:54:00', '18:02:00'),
  [FAILED]: { workedDate: FAILED, read: false },
};
/** Held until released, so the page can be measured while a date is still being read. */
let held: Promise<void> | null = null;
const save = vi.fn<LeaveCreditGrantActions['save']>();
const unused = async (): Promise<never> => { throw new Error('not asked on this form'); };
const actions: LeaveCreditGrantActions = {
  save,
  context: async () => ({
    tiers: { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 },
    ordinaryDayAllowed: true, policyEnabled: true, firstSchedule: false, allowFirstSchedule: false, ownRecord: false,
  }),
  day: async (date) => {
    await held;
    return { kind: KINDS[date], shiftStart: null, shiftEnd: null, approvedOtPlan: null, scheduleName: null, shiftCode: null, shiftName: null, alreadyCredited: false };
  },
  dayFacts: unused,
  claimReview: unused,
  records: unused,
};

/** The page column as the shell gives it: its own scroller, and beside the 248 px menu from 1024 px on. */
async function mount(width: Width, { locale = 'en', dark = false }: { locale?: Locale; dark?: boolean } = {}) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', dark);
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale]}>
      <div data-app-content style={{ height: 900, width: width >= 1024 ? width - 248 : width, display: 'flex', flexDirection: 'column' }}>
        <main className="relative min-w-0 flex-1 overflow-y-auto pb-1" data-testid="main">
          <LeaveCreditGrantForm
            employees={[{ id: 'e1', name: 'Fictional Worker', code: 'FX-0001', company: 'Fictional Trading Sdn Bhd' }]}
            today="2026-09-17"
            replacementType={{ id: 'rl', name: 'Replacement Leave' }}
            daysByHr={{ datesAction: async (dates) => { await held; return dates.map((date) => ATTENDANCE[date]); } }}
            actions={actions}
          />
        </main>
      </div>
    </NextIntlClientProvider>,
  );
  await waitFor(() => expect(Object.keys(at('leave-credit-employee-picker').querySelector('button')!).some((key) => key.startsWith('__reactFiber'))).toBe(true));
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
const attendance = (row: number, state: string) => waitFor(() => expect(at('leave-credit-row-notes', row).dataset.attendance).toBe(state));
const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
async function pick() {
  await press(at('leave-credit-employee-picker').querySelector('button')!);
  await act(async () => void fireEvent.mouseDown(screen.getByRole('option', { name: 'FX-0001 — Fictional Worker' })));
  await waitFor(() => expect(at('leave-credit-date')).toBeEnabled());
}
async function enter(row: number, date: string, days: string) {
  if (row > 0) await press(at('leave-credit-add-row'));
  await set(at('leave-credit-date', row), date);
  await attendance(row, date === FAILED ? 'unavailable' : 'known');
  await set(at('leave-credit-days', row), days);
}
/** The approved picture: one day without attendance, a day and a half beside overtime, and half a working day. */
async function asPictured() {
  await pick();
  await enter(0, NONE, '1');
  await enter(1, OVERTIME, '1.5');
  await enter(2, PLAIN, '0.5');
  await set(document.querySelector('textarea[name="reason"]')!, 'Fictional stock take');
  await waitFor(() => expect(at('leave-credit-submit')).toBeEnabled());
}

const shown = (element: Element) => {
  const { width, height } = element.getBoundingClientRect();
  return width > 1 && height > 1 && getComputedStyle(element).visibility === 'visible';
};
/** Where every part of the form stands: the fields, texts and buttons of each date, and what comes after them. */
const PARTS = ['leave-credit-date', 'leave-credit-day-type', 'leave-credit-attendance-start', 'leave-credit-attendance-end', 'leave-credit-days', 'leave-credit-view-records', 'leave-credit-remove-row', 'leave-credit-row-notes', 'leave-credit-add-row', 'leave-credit-total', 'leave-credit-cancel', 'leave-credit-submit'];
const places = () => PARTS.flatMap((id) => screen.getAllByTestId(id).map((element, row) => {
  const { left, top, height } = element.getBoundingClientRect();
  return `${id} ${row}: ${[left, top, height].map(Math.round).join(' ')}`;
}));
/** Columns whose cells take their width from their text would move sideways too. */
const widths = () => ['leave-credit-date', 'leave-credit-days'].map((id) => Math.round(at(id).getBoundingClientRect().width));

/** What sticks out of `root` on either side. */
function overflowing(root: HTMLElement): string[] {
  const edge = root.getBoundingClientRect();
  const out = [...root.querySelectorAll('*')].filter(shown).filter((element) => {
    const box = element.getBoundingClientRect();
    return box.right > edge.right + 1 || box.left < edge.left - 1;
  });
  return [...out.map((element) => `outside: ${element.tagName} ${element.getAttribute('data-testid') ?? words(element).slice(0, 40)}`), ...(root.scrollWidth > root.clientWidth ? [`scrolls sideways: ${root.scrollWidth} in ${root.clientWidth}`] : [])];
}
const canvas = document.createElement('canvas');
canvas.width = canvas.height = 1;
const pixel = canvas.getContext('2d', { willReadFrequently: true })!;
/** Colours laid over each other, as the engine itself paints them, whatever notation they are written in. */
function painted(colors: string[]): number[] {
  pixel.fillStyle = '#fff';
  pixel.fillRect(0, 0, 1, 1);
  for (const color of colors) {
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
  }
  return [...pixel.getImageData(0, 0, 1, 1).data].slice(0, 3);
}
const luminance = (rgb: number[]) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const groundOf = (element: Element) => {
  const layers: string[] = [];
  for (let up: Element | null = element; up; up = up.parentElement) layers.unshift(getComputedStyle(up).backgroundColor);
  return layers;
};
function contrastOf(element: Element): number {
  const layers = groundOf(element);
  const [text, ground] = [luminance(painted([...layers, getComputedStyle(element).color])), luminance(painted(layers))];
  return (Math.max(text, ground) + 0.05) / (Math.min(text, ground) + 0.05);
}

/** One of the theme's own colours, as it is painted. */
const themed = (name: string) => painted([getComputedStyle(document.documentElement).getPropertyValue(name)]);
const borderOf = (element: Element) => painted([getComputedStyle(element).borderTopColor]);

describe.each(WIDTHS)('%s px wide', (width) => {
  it('is the approved picture', async () => {
    await mount(width);
    await asPictured();
    const main = screen.getByTestId('main');
    const wide = width === 1280;
    expect(getComputedStyle(at('leave-credit-row')).display).toBe(wide ? 'table-row' : 'grid');
    if (wide) {
      const headings = [...at('leave-credit-table').querySelectorAll('th')];
      expect(headings.map(words)).toEqual(['Date Worked*', 'Day Type', 'Start TimeFrom attendance', 'End TimeFrom attendance', 'Credited Days*You enter this', 'Remove']);
      expect(headings.filter((th) => th.scrollWidth > th.clientWidth + 1).map(words), 'every heading is whole').toEqual([]);
      // Left to right in that order, each cell under its heading.
      const cells = ['leave-credit-date', 'leave-credit-day-type', 'leave-credit-attendance-start', 'leave-credit-attendance-end', 'leave-credit-days', 'leave-credit-remove-row'].map((id) => at(id).getBoundingClientRect());
      cells.forEach((cell, i) => {
        const { left, right } = headings[i].getBoundingClientRect();
        expect([cell.left >= left - 1, cell.right <= right + 1], `column ${i + 1}`).toEqual([true, true]);
      });
    } else {
      for (const label of ['Date Worked*', 'Day Type', 'Start Time (From attendance)', 'End Time (From attendance)', 'Credited Days* (You enter this)'])
        expect([...at('leave-credit-row').querySelectorAll('span')].filter((span) => shown(span) && words(span) === label), label).toHaveLength(1);
    }
    expect(words(at('leave-credit-no-attendance'))).toBe('No attendance records found for this date. You can manually enter the credited days.');
    // Both sentences stand in one yellow box, and only under the date they are about.
    expect(screen.getAllByTestId('leave-credit-row-check').map(words)).toEqual([
      'More than 1 day for one date. Check that 1.5 is what you mean. Overtime is recorded for this date; this credit takes the place of that overtime pay.',
    ]);
    expect(at('leave-credit-row-notes', 1).contains(at('leave-credit-row-check'))).toBe(true);
    const [blue, yellow] = [at('leave-credit-no-attendance'), at('leave-credit-row-check')].map((note) => painted(groundOf(note)));
    expect(blue[2], 'blue').toBeGreaterThan(blue[0]);
    expect(yellow[0], 'yellow').toBeGreaterThan(yellow[2]);
    expect([words(at('leave-credit-total-label')), words(at('leave-credit-total'))]).toEqual(['Total credited days', '3.0 days for 3 dates']);
    expect([words(at('leave-credit-add-row')), words(at('leave-credit-cancel')), words(at('leave-credit-submit'))]).toEqual(['+ Add Date', 'Cancel', 'Add Credit']);
    expect(overflowing(main)).toEqual([]);
    main.scrollTop = 0;
    await page.screenshot({ path: `../.vitest-attachments/08baa4ba-page-${width}.png`, animations: 'disabled', scale: 'css' });
    main.scrollTop = main.scrollHeight;
    const bar = at('leave-credit-bar').getBoundingClientRect();
    expect(bar.bottom).toBeLessThanOrEqual(901);
    await page.screenshot({ path: `../.vitest-attachments/08baa4ba-page-${width}-end.png`, animations: 'disabled', scale: 'css' });
  });

  it('the days are a field and the times are text', async () => {
    await mount(width);
    await asPictured();
    const [days, start] = [at('leave-credit-days'), at('leave-credit-attendance-start')];
    expect(days.matches('input:enabled')).toBe(true);
    expect(getComputedStyle(days).borderTopWidth).toBe('1px');
    expect(borderOf(days), 'the box HR fills in stands out').toEqual(themed('--primary'));
    expect(borderOf(at('leave-credit-date'))).not.toEqual(themed('--primary'));
    const remove = getComputedStyle(at('leave-credit-remove-row'));
    expect([painted([remove.color]), remove.textDecorationLine]).toEqual([themed('--primary'), 'underline']);
    // The three sections look like three sections: the theme takes the border off a card with a table in it.
    expect(borderOf(at('leave-credit-table').closest('[data-section-card]')!)).toEqual(borderOf(at('leave-credit-employee-picker').closest('[data-section-card]')!));
    expect(contrastOf(at('leave-credit-attendance-start', 2)), 'the times can still be read').toBeGreaterThanOrEqual(4.5);
    expect(getComputedStyle(start).borderTopWidth).toBe('0px');
    expect(start.querySelector('input, button')).toBeNull();
    // Room for the longest number, and for the clock time of the next day.
    expect(days.scrollWidth).toBeLessThanOrEqual(days.clientWidth);
    expect(at('leave-credit-attendance-end', 1).scrollWidth).toBeLessThanOrEqual(at('leave-credit-attendance-end', 1).clientWidth + 1);
    if (width === 390)
      for (const id of ['leave-credit-date', 'leave-credit-days', 'leave-credit-view-records', 'leave-credit-remove-row', 'leave-credit-add-row', 'leave-credit-cancel', 'leave-credit-submit'])
        expect(at(id).getBoundingClientRect().height, `${id} is big enough to touch`).toBeGreaterThanOrEqual(43.5);
  });

  it.each([NONE, OVERTIME, PLAIN, FAILED])('⚠️ nothing moves while %s is read, when its answer comes, or when a day and a half is typed', async (date) => {
    await mount(width);
    await pick();
    // A date below it: what grows in the first would push the second.
    await press(at('leave-credit-add-row'));
    const [before, wideBefore] = [places(), widths()];
    let release!: () => void;
    held = new Promise((done) => { release = done; });
    await set(at('leave-credit-date'), date);
    await attendance(0, 'checking');
    expect(places(), 'while it is read').toEqual(before);
    await act(async () => release());
    await attendance(0, date === FAILED ? 'unavailable' : 'known');
    await waitFor(() => expect(at('leave-credit-day-type').querySelector('[aria-busy="true"]')).toBeNull());
    expect(places(), 'once it is known').toEqual(before);
    for (const typed of ['1.5', '0.3', '1']) {
      await set(at('leave-credit-days'), typed);
      await act(async () => void fireEvent.blur(at('leave-credit-days')));
      expect(places(), `with ${typed} typed`).toEqual(before);
    }
    if (date === FAILED) {
      held = new Promise((done) => { release = done; });
      await press(at('leave-credit-attendance-retry'));
      expect(places(), 'while it is read again').toEqual(before);
      await act(async () => release());
    }
    expect(widths()).toEqual(wideBefore);
  });

  it.each(Object.keys(CATALOGUES) as Locale[])('%s: whole, readable, and still while attendance is read', async (locale) => {
    await mount(width, { locale });
    await pick();
    await press(at('leave-credit-add-row'));
    const before = places();
    for (const date of [NONE, OVERTIME, FAILED]) {
      await set(at('leave-credit-date'), date);
      await attendance(0, date === FAILED ? 'unavailable' : 'known');
      expect.soft(places(), date).toEqual(before);
    }
    expect.soft(overflowing(screen.getByTestId('main'))).toEqual([]);
    expect.soft([...at('leave-credit-table').querySelectorAll('th')].filter((th) => th.scrollWidth > th.clientWidth + 1).map(words)).toEqual([]);
    for (const text of screen.getByTestId('main').querySelectorAll('button')) if (shown(text)) expect.soft(text.scrollWidth, words(text)).toBeLessThanOrEqual(text.clientWidth + 1);
  });

  it.each([false, true])('dark: %s, every note can be read', async (dark) => {
    await mount(width, { dark });
    await pick();
    await enter(0, NONE, '1');
    await enter(1, OVERTIME, '0.3');
    await act(async () => void fireEvent.blur(at('leave-credit-days', 1)));
    await enter(2, FAILED, '1.5');
    expect(borderOf(at('leave-credit-days', 1)), 'days that cannot be used').toEqual(themed('--destructive'));
    for (const id of ['leave-credit-no-attendance', 'leave-credit-row-check', 'leave-credit-row-error', 'leave-credit-attendance-retry', 'leave-credit-attendance-start', 'leave-credit-total', 'leave-credit-why'])
      for (const element of screen.getAllByTestId(id)) if (words(element)) expect.soft(contrastOf(element), `${id}: ${words(element).slice(0, 40)}`).toBeGreaterThanOrEqual(4.5);
  });

  it('works from the keyboard alone, and the focus always shows', async () => {
    await mount(width);
    const next = async (): Promise<HTMLElement> => {
      const from = document.activeElement;
      // A date field is several stops of its own, and Firefox stops at the scrolling page itself.
      for (let presses = 0; presses < 8; presses++) {
        await userEvent.tab();
        if (document.activeElement !== from && document.activeElement !== screen.getByTestId('main')) break;
      }
      const reached = document.activeElement as HTMLElement;
      const { outlineStyle, boxShadow } = getComputedStyle(reached);
      expect(outlineStyle !== 'none' || boxShadow !== 'none', `the focus shows on ${reached.outerHTML.slice(0, 120)}`).toBe(true);
      return reached;
    };
    const what = (element: HTMLElement) => element.dataset.testid ?? element.getAttribute('name') ?? '';
    await next();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getAllByRole('option', { name: /Fictional Worker/ })).toHaveLength(1));
    await userEvent.keyboard('0001');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(at('leave-credit-date')).toBeEnabled());
    const date = await next();
    await userEvent.fill(date, PLAIN);
    await attendance(0, 'known');
    const order = [what(date), what(await next()), what(await next())];
    expect(order).toEqual(['leave-credit-date', 'leave-credit-view-records', 'leave-credit-days']);
    await userEvent.keyboard('1.5');
    // The only date cannot be removed, so its button is no stop.
    expect(what(await next())).toBe('leave-credit-add-row');
    expect(what(await next())).toBe('reason');
    await userEvent.keyboard('Fictional stock take');
    expect(what(await next())).toBe('leave-credit-cancel');
    await waitFor(() => expect(at('leave-credit-submit')).toBeEnabled());
    expect(what(await next())).toBe('leave-credit-submit');
    await userEvent.keyboard('{Enter}');
    const refused = await screen.findByTestId('leave-credit-refused');
    await waitFor(() => expect(refused).toHaveFocus());
    expect(Object.fromEntries(save.mock.calls[0][0])).toEqual({ employmentId: 'e1', workedDate: PLAIN, dayType: 'workday', creditedDays: '1.5', reason: 'Fictional stock take' });
    expect(at<HTMLInputElement>('leave-credit-days').value).toBe('1.5');
  });
});
