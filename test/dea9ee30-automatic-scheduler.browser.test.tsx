/**
 * Board dea9ee30: THE AUTOMATIC ENTITLEMENT SCHEDULER, measured on Basic Information in a real engine (jsdom computes no layout), at
 * 1280, 768 and 390 pixels, in six languages, light and dark:
 *   · the form holds still: turning it on, opening the times and choosing one, ticking and unticking, the sentence that asks for a
 *     group, and the whole time from pressing Save until it is saved move nothing on the page;
 *   · nothing runs over the edge of the screen or out of its box, in any state the section has;
 *   · everything is reached and set from the keyboard;
 *   · every word can be read against its colour.
 * The pictures are printed once, for whoever compares them with the reporter's. What is said and sent is the DOM test of the same
 * name. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import type { LeaveTypeScheduleView } from '../core/leave-type-schedule';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { SCHEDULED_TYPE, scheduleOn, scheduleView } from './helpers/automatic-scheduler-screens';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 768, 390] as const;
type Width = (typeof WIDTHS)[number];
const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));
const STATES: Record<string, LeaveTypeScheduleView> = {
  'never saved': scheduleView({ monthlyRun: true }),
  on: scheduleOn(),
  'on, not heard from': scheduleOn({ last: null, next: null }),
  'turned off by the system': scheduleView({ existing: true, stopped: { reason: 'replacement_credit', at: '2026-12-28T06:35:00.000Z' }, last: { at: '2026-12-27T16:00:00.000Z', status: 'failed', added: null, failed: null } }),
  'no earning method': scheduleView({ block: 'no_method' }),
};

const frames = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
const settled = async () => {
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
  await frames();
};
async function mount(width: Width, locale: Locale, schedule: LeaveTypeScheduleView, o: { dark?: boolean; save?: SaveLeaveTypeTab } = {}) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', !!o.dark);
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width below it. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 1280 ? 1016 : width, padding: width < 768 ? '0 16px' : '0 32px', background: 'var(--background)' }}>
        <LeaveTypeTabs
          type={replacementLeaveType({ id: SCHEDULED_TYPE, name: 'Fictional Annual Leave', code: 'ANNUAL_FIC', role: 'annual', rules: { accrualMethod: 'earned_monthly', accrualDay: 1 } })}
          sweep={{ leaveTypeName: 'Fictional Annual Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          schedule={schedule}
          updateTypeAction={() => {}}
          setTypeRulesAction={() => {}}
          saveTabAction={o.save ?? (async (input) => ({ ok: true, saved: input.cards.length }))}
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  await settled();
  const words = RAW[locale].admin.leaveTypeSchedule;
  const card = screen.getByTestId('automatic-scheduler');
  return {
    main: screen.getByTestId('main'), card, words,
    toggle: () => within(card).getByRole<HTMLInputElement>('switch'),
    time: () => within(card).getByLabelText<HTMLButtonElement>(words.time),
    boxes: () => within(card).getAllByRole<HTMLInputElement>('checkbox'),
    saveButton: () => within(screen.getByTestId('tab-save-bar')).getAllByRole('button').at(-1)! as HTMLButtonElement,
  };
}
afterEach(async () => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});
const click = async (el: HTMLElement) => { await act(async () => { el.focus({ preventScroll: true }); el.click(); }); await settled(); };

const half = (n: number) => Math.round(n * 2) / 2;
const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 40) ?? ''}`;
/** Every box, heading, sentence, field and button of the page, from its top left corner. A heading gets its unsaved dot after its
 *  words, so its width is not asked for. The Save bar floats over the bottom and has its own test. */
function places(main: HTMLElement) {
  const from = main.getBoundingClientRect();
  return [...main.querySelectorAll('section,h3,legend,label,p,input:not([type="hidden"]),button,a')]
    .filter((el) => !el.closest('.sr-only, [data-testid="tab-save-bar"]') && !el.closest('[role="listbox"]') && !el.parentElement?.closest('div.absolute'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { what: nameOf(el), at: [r.left - from.left, r.top - from.top, /^H3$/.test(el.tagName) ? 0 : r.width, r.height].map(half) };
    });
}
type Place = ReturnType<typeof places>[number];
function moved(before: Place[], after: Place[]): string[] {
  if (before.length !== after.length) return [`${before.length} things on the page became ${after.length}`];
  return before.flatMap((p, i) => (p.at.some((n, k) => Math.abs(n - after[i]!.at[k]!) > 0.5) ? [`${p.what}: ${p.at.join(' ')} → ${after[i]!.at.join(' ')}`] : []));
}
const overruns = (inside: HTMLElement) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > inside.getBoundingClientRect().right + 0.5).map(nameOf);
const spills = (inside: HTMLElement) => [...inside.querySelectorAll<HTMLElement>('p, dt, dd, button, a, h3, legend, label, span')]
  .filter((el) => !el.closest('.sr-only') && el.clientWidth > 1 && el.scrollWidth - el.clientWidth > 1).map((el) => `${nameOf(el)} by ${el.scrollWidth - el.clientWidth}`);

describe('the form holds still', () => {
  it.each(cases)('%s at %i pixels: turned on, set and saved, and nothing moves', async (locale, width) => {
    let answer: () => void = () => undefined;
    const save = vi.fn<SaveLeaveTypeTab>(() => new Promise((resolve) => { answer = () => resolve({ ok: true, saved: 1 }); }));
    const { main, card, words, toggle, time, boxes, saveButton } = await mount(width, locale, scheduleView(), { save });
    window.scrollTo(0, 0);
    const before = places(main);
    expect(before.length, 'non-vacuous').toBeGreaterThan(15);
    const still = (when: string) => {
      window.scrollTo(0, 0);
      expect(moved(before, places(main)), when).toEqual([]);
      expect(overruns(main), when).toEqual([]);
    };

    await click(toggle());
    still('turned on');
    // Save without a group: the sentence appears in the room it has had from the start.
    await click(saveButton());
    expect(within(card).getByRole('alert').textContent).toBe(words.refused.group);
    await waitFor(() => expect(document.activeElement).toBe(boxes()[0]));
    still('asked for a group');
    await click(time());
    expect(within(card).getAllByRole('option')).toHaveLength(24);
    still('the times are open');
    await act(async () => { within(card).getByRole('option', { name: '6:00 AM' }).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    await settled();
    expect(time().textContent).toBe('6:00 AM');
    still('a time is chosen');
    for (const box of boxes()) await click(box);
    still('both groups are ticked');

    await click(saveButton());
    expect(save).toHaveBeenCalledOnce();
    expect(saveButton().getAttribute('aria-busy')).toBe('true');
    still('while it saves');
    await act(async () => { answer(); });
    await settled();
    expect(within(screen.getByTestId('tab-save-bar')).getByRole('status').textContent).toBe(RAW[locale].admin.leaveConfigTypes.saveBar.saved);
    still('saved');
  }, 30_000);
});

describe('every state', () => {
  it.each(cases)('%s at %i pixels: nothing runs over an edge', async (locale, width) => {
    for (const [state, schedule] of Object.entries(STATES)) {
      const { main, card } = await mount(width, locale, schedule);
      expect(card.getBoundingClientRect().height, `${state} is drawn`).toBeGreaterThan(120);
      expect(overruns(main), state).toEqual([]);
      expect(spills(card), state).toEqual([]);
      expect(document.documentElement.scrollWidth, state).toBeLessThanOrEqual(width);
      cleanup();
    }
  }, 30_000);

  it.each(['light', 'dark'] as const)('%s: every word can be read', async (mode) => {
    for (const [state, schedule] of Object.entries(STATES)) {
      const { card } = await mount(1280, 'en', schedule, { dark: mode === 'dark' });
      // What is greyed out is not to be read as text to act on, and has no such minimum (WCAG 1.4.3).
      const words = [...card.querySelectorAll<HTMLElement>('*')].filter((x) => !x.children.length && x.textContent?.trim() && !x.closest('.sr-only, .opacity-60, .opacity-50, .invisible, option'));
      expect(words.length, `${state}: non-vacuous`).toBeGreaterThan(2);
      expect(words.filter((el) => contrast(el) < 4.5).map((el) => `${nameOf(el)} ${contrast(el).toFixed(2)}`), state).toEqual([]);
      cleanup();
    }
  });
});

it('from the keyboard: turned on, a time found by typing, a group ticked, and saved', async () => {
  const save = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 1 }));
  const { toggle, time, boxes, saveButton } = await mount(1280, 'en', scheduleView(), { save });
  act(() => toggle().focus());
  await userEvent.keyboard(' ');
  await userEvent.tab();
  expect(document.activeElement).toBe(time());
  await userEvent.keyboard('{Enter}');
  await userEvent.keyboard('11:00 PM');
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(time().textContent).toBe('11:00 PM'));
  expect(document.activeElement, 'the focus is back on the field').toBe(time());
  await userEvent.tab();
  expect(document.activeElement).toBe(boxes()[0]);
  await userEvent.tab();
  expect(document.activeElement).toBe(boxes()[1]);
  await userEvent.keyboard(' ');
  await settled();
  // The rest of the tab lies between, then the tab's one Save.
  for (let i = 0; i < 60 && document.activeElement !== saveButton(); i += 1) await userEvent.tab();
  expect(document.activeElement).toBe(saveButton());
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(Object.fromEntries(save.mock.calls[0]![0].cards[0]!.entries)).toEqual({ id: SCHEDULED_TYPE, scheduleEnabled: '1', scheduleHour: '23', scheduleExisting: '0', scheduleNewJoiners: '1' });
});

/** A colour as drawn, over what is behind it. */
function contrast(el: HTMLElement): number {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const behind: string[] = [];
  for (let e: HTMLElement | null = el; e; e = e.parentElement) behind.unshift(getComputedStyle(e).backgroundColor);
  pen.fillStyle = document.documentElement.classList.contains('dark') ? '#000' : '#fff';
  pen.fillRect(0, 0, 1, 1);
  for (const colour of behind) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); }
  const light = () => {
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n / 255).map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ground = light();
  pen.fillStyle = getComputedStyle(el).color;
  pen.fillRect(0, 0, 1, 1);
  const ink = light();
  return (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
}

describe('the pictures', () => {
  it.each([['on', 1280, 'light', 'en'], ['on', 1280, 'dark', 'en'], ['on', 390, 'light', 'en'], ['on', 768, 'light', 'ta'], ['never saved', 1280, 'light', 'en'], ['no earning method', 390, 'dark', 'en']] as const)('%s at %i px, %s, %s', async (state, width, mode, locale) => {
    const { card } = await mount(width, locale, STATES[state]!, { dark: mode === 'dark' });
    await page.viewport(width, Math.ceil(card.getBoundingClientRect().height) + 160);
    const name = `dea9ee30-${state.replace(/ /g, '-')}-${width}-${mode}-${locale}`;
    const image = await page.screenshot({ element: card, path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(5_000);
    console.info('AUTOMATIC_SCHEDULER ' + JSON.stringify({ name, png: image.base64 }));
  });
});
