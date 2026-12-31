/**
 * Board dea9ee30: THE AUTOMATIC ENTITLEMENT SCHEDULER with Allow proration (80f9d462), measured on Leave Policy in a real engine (jsdom computes no layout), in
 * the frame of a leave type's screen (10581fd1: the bar with the buttons at the top, only the cards scroll; on a phone the page
 * scrolls under the bar), at 1440, 768 and 375 pixels, in six languages, light and dark:
 *   · the form holds still: turning it on, the line about a missing group, opening the times and choosing one, ticking and unticking,
 *     another Earning Method beside it, and the whole time from pressing Save until it is saved move nothing on the page and scroll
 *     nothing;
 *   · nothing runs over the edge of the screen or out of its box, and nothing slides sideways, in any state the section has;
 *   · everything is reached and set from the keyboard;
 *   · every word can be read against its colour.
 * The pictures are printed once, for whoever compares them with the reporter's. What is said and sent is the DOM test of the same
 * name. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, server, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const edge = vi.hoisted(() => ({ locale: 'en' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => createTranslator({ locale: edge.locale, messages: words(edge.locale as Locale) as never, namespace: namespace as never }),
}));
/** The tables of Replacement Leave, a database read; null for every other leave type. */
vi.mock('../app/admin/leave-config/types/leave-type-identity', () => ({ replacementSetupOf: async () => null }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeScreenHeader } from '../app/admin/leave-config/types/leave-type-screen-header';
import { LeaveTypeStepBar, LeaveTypeStepLinks } from '../app/admin/leave-config/types/leave-type-steps';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import { LEAVE_TYPE_WORKSPACE_ATTR, WORKSPACE_CLS } from '../app/admin/leave-config/types/leave-type-workspace';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import type { LeaveTypeProrationView } from '../core/leave-type-proration';
import type { LeaveTypeScheduleView } from '../core/leave-type-schedule';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { SCHEDULED_TYPE, prorationView, scheduleOn, scheduleView } from './helpers/automatic-scheduler-screens';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';
import { payItems } from './helpers/leave-pay-item-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const words = (locale: Locale) => fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]);
const HEIGHT = { 1440: 900, 768: 1024, 375: 812 } as const;
type Width = keyof typeof HEIGHT;
const cases = LOCALES.flatMap((locale) => ([1440, 768, 375] as const).map((width) => [locale, width] as const));
const IDENTITY = {
  id: SCHEDULED_TYPE, name: 'Fictional Annual Leave', code: 'ANNUAL_FIC', icon: null, color: null, archivedAt: null, balanceSourceName: null, earningNotInUse: false, noBalance: false,
  completedSteps: { basic: true, policy: true, application: true, tables: true },
} as unknown as Parameters<typeof LeaveTypeScreenHeader>[0]['type'];
const STATES: Record<string, LeaveTypeScheduleView> = {
  'never saved': scheduleView({ monthlyRun: true }),
  on: scheduleOn(),
  'on, not heard from': scheduleOn({ last: null, next: null }),
  'turned off by the system': scheduleView({ existing: true, stopped: { reason: 'replacement_credit', at: '2026-12-28T06:35:00.000Z' }, last: { at: '2026-12-27T16:00:00.000Z', status: 'failed', added: null, failed: null } }),
  'no earning method': scheduleView({ block: 'no_method' }),
  // D5: the longest the section gets. The leave type is Annual Leave with Daily Accrual here, and Monthly Accrual in every other state.
  'daily accrual': scheduleOn(),
  // 80f9d462: a legal minimum shows both ticks of Allow proration off and grey.
  'legal minimum': scheduleView(),
};

const frames = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
const settled = async () => {
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
  await frames();
};
async function mount(width: Width, locale: Locale, schedule: LeaveTypeScheduleView, o: { dark?: boolean; save?: SaveLeaveTypeTab; height?: number; proration?: LeaveTypeProrationView; upFront?: boolean } = {}) {
  const daily = schedule === STATES['daily accrual'], unset = schedule === STATES['no earning method'];
  await page.viewport(width, o.height ?? HEIGHT[width]);
  edge.locale = locale;
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', !!o.dark);
  document.body.style.margin = '0';
  // The theme is there before anything is drawn, as in the app. WebKit draws what is added together with a change of theme in the old
  // colours; a page opened in dark, or switched to dark while it is open, has the right ones.
  await frames(); await frames();
  const at = { type: IDENTITY, current: 'leavePolicy' as const };
  const [header, stepBar, stepButtons] = [await LeaveTypeScreenHeader({ type: IDENTITY }), await LeaveTypeStepBar(at), await LeaveTypeStepLinks(at)];
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={words(locale) as never}>
      {/* app/layout.tsx: the shell, the side menu (an empty box here), the top row and <main>. */}
      <div className="h-dvh overflow-hidden" style={{ background: 'var(--background)' }}>
        <div data-app-shell className="flex h-full gap-3 max-sm:flex-col lg:gap-4">
          <div className="shrink-0" style={width < 640 ? { height: 44 } : { width: 64 }} />
          <div data-app-content className="flex min-w-0 flex-1 flex-col gap-3 max-sm:min-h-0 lg:gap-4">
            <header data-app-header className="h-16 shrink-0"><div /><div /></header>
            <main data-testid="main" className="relative min-w-0 flex-1 overflow-y-auto pb-1">
              <div {...{ [LEAVE_TYPE_WORKSPACE_ATTR]: '' }} className={WORKSPACE_CLS}>
                {header}
                <LeaveTypeTabs
                  stepButtons={stepButtons}
                  stepBar={stepBar}
                  type={replacementLeaveType({ id: SCHEDULED_TYPE, name: 'Fictional Annual Leave', code: 'ANNUAL_FIC', role: 'annual', yearCycleOverride: 'c2c', rules: { accrualMethod: unset ? null : daily ? 'earned_daily' : o.upFront ? 'grant_on_hire_prorated' : 'earned_monthly', accrualDay: 1, accrualUnconfigured: unset ? '2026-01-01T00:00:00.000Z' : null } })}
                  sweep={{ leaveTypeName: 'Fictional Annual Leave', annualLeave: true, earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
                  checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
                  view="policy"
                  payItems={payItems()}
                  schedule={schedule}
                  proration={o.proration ?? prorationView(schedule === STATES['legal minimum'] ? { joiners: false, leavers: false, keepsFullDays: true } : {})}
                  isAnnualLeave={daily}
                  updateTypeAction={() => {}}
                  setTypeRulesAction={() => {}}
                  saveTabAction={o.save ?? (async (input) => ({ ok: true, saved: input.cards.length }))}
                />
              </div>
            </main>
          </div>
        </div>
      </div>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  await settled();
  const said = RAW[locale].admin.leaveTypeSchedule;
  expect(!!screen.queryByTestId('automatic-scheduler-to-full')).toBe(daily);
  const card = screen.getByTestId('automatic-scheduler');
  const main = screen.getByTestId('main'), body = screen.getByTestId('leave-type-scroll-body');
  return {
    main, card, said,
    /** What scrolls: the cards, and on a phone the page. */
    scroller: width < 640 ? main : body,
    toggle: () => within(card).getByRole<HTMLInputElement>('switch'),
    time: () => within(card).getByLabelText<HTMLButtonElement>(said.time),
    /** The two employee groups. */
    boxes: () => within(within(card).getByRole('group', { name: said.groups })).getAllByRole<HTMLInputElement>('checkbox'),
    /** The two ticks of Allow proration (80f9d462). */
    ticks: () => within(screen.getByTestId('allow-proration')).getAllByRole<HTMLInputElement>('checkbox'),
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
/** Every box, heading, sentence, field and button of the page as it stands in the window, the four buttons of the bar too. A heading
 *  gets its unsaved dot after its words, so its width is not asked for. What the bar says comes and goes, in a place of its own, and
 *  so does the line about a missing group (`role="status"`), whose room is measured by itself. `kept`: with the fields and lines that
 *  another Earning Method leaves empty but keeps the room of, so they stand still too. */
function places(main: HTMLElement, kept = false) {
  return [...main.querySelectorAll('section,h1,h3,h4,legend,label,p,input:not([type="hidden"]),button,a')]
    .filter((el) => !el.closest(`.sr-only, [data-testid="tab-save-says"], [role="status"]${kept ? '' : ', [aria-hidden="true"]'}`) && !el.closest('[role="listbox"]') && !el.parentElement?.closest('div.absolute'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { what: nameOf(el), at: [r.left, r.top, /^H[34]$/.test(el.tagName) ? 0 : r.width, r.height].map(half) };
    });
}
type Place = ReturnType<typeof places>[number];
function moved(before: Place[], after: Place[]): string[] {
  if (before.length !== after.length) return [`${before.length} things on the page became ${after.length}`];
  return before.flatMap((p, i) => (p.at.some((n, k) => Math.abs(n - after[i]!.at[k]!) > 0.5) ? [`${p.what}: ${p.at.join(' ')} → ${after[i]!.at.join(' ')}`] : []));
}
/** The part of the window in which the cards are seen: below the bar, above the end of what scrolls. */
function band(scroller: HTMLElement) {
  const { top, bottom } = scroller.getBoundingClientRect();
  return { from: Math.max(top, screen.getByTestId('tab-save-bar').getBoundingClientRect().bottom) - 0.5, to: bottom + 0.5 };
}
/** By how much the window, the page and the cards can be slid sideways. */
const sideways = () => [document.documentElement, screen.getByTestId('main'), screen.getByTestId('leave-type-scroll-body')].map((el) => el.scrollWidth - el.clientWidth);
const overruns = (inside: HTMLElement) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > inside.getBoundingClientRect().right + 0.5).map(nameOf);
const spills = (inside: HTMLElement) => [...inside.querySelectorAll<HTMLElement>('p, dt, dd, button, a, h3, legend, label, span')]
  .filter((el) => !el.closest('.sr-only') && el.clientWidth > 1 && el.scrollWidth - el.clientWidth > 1).map((el) => `${nameOf(el)} by ${el.scrollWidth - el.clientWidth}`);

describe('the form holds still', () => {
  it.each(cases)('%s at %i pixels: turned on, set and saved, and nothing moves or scrolls', async (locale, width) => {
    let answer: () => void = () => undefined;
    const save = vi.fn<SaveLeaveTypeTab>(() => new Promise((resolve) => { answer = () => resolve({ ok: true, saved: 1 }); }));
    const { main, card, said, scroller, toggle, time, boxes, ticks, saveButton } = await mount(width, locale, scheduleView(), { save, upFront: true });
    boxes()[0]!.scrollIntoView({ block: 'center', behavior: 'instant' });
    await settled();
    const before = places(main), scrolled = scroller.scrollTop;
    expect(before.length, 'non-vacuous').toBeGreaterThan(20);
    // The line about a missing group: its room is there from the start, and it is seen only while it is needed.
    const line = [...card.querySelectorAll<HTMLElement>('p')].find((p) => p.textContent === said.noGroup)!;
    const room = () => { const r = line.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(half); };
    const kept = room();
    expect([getComputedStyle(line).visibility, kept[3]! > 10]).toEqual(['hidden', true]);
    const still = (when: string) => {
      expect(line.isConnected && room(), when).toEqual(kept);
      expect(scroller.scrollTop, when).toBe(scrolled);
      expect(moved(before, places(main)), when).toEqual([]);
      expect(overruns(main), when).toEqual([]);
      expect(sideways(), when).toEqual([0, 0, 0]);
    };

    // On without a group: the line about it appears in the room it has had from the start.
    await click(toggle());
    expect(within(card).getByRole('status')).toBe(line);
    expect(getComputedStyle(line).visibility).toBe('visible');
    still('turned on, no group');
    await click(time());
    expect(within(card).getAllByRole('option')).toHaveLength(24);
    // The list ends where the cards do: neither the bar nor the window's edge covers a part of it.
    const list = within(card).getByRole('listbox').parentElement!.getBoundingClientRect(), seen = band(scroller);
    expect([list.height > 100, list.top >= seen.from, list.bottom <= seen.to], `${list.top} to ${list.bottom} in ${seen.from} to ${seen.to}`).toEqual([true, true, true]);
    still('the times are open');
    await act(async () => { within(card).getByRole('option', { name: '6:00 AM' }).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    await settled();
    expect(time().textContent).toBe('6:00 AM');
    still('a time is chosen');
    for (const box of [...boxes(), ...ticks()]) await click(box);
    expect(boxes().map((box) => box.checked).concat(ticks().map((tick) => tick.checked))).toEqual([true, true, false, false]);
    still('both groups are ticked, and both ticks of Allow proration taken off');

    await click(saveButton());
    expect(save).toHaveBeenCalledOnce();
    expect(saveButton().getAttribute('aria-busy')).toBe('true');
    still('while it saves');
    await act(async () => { answer(); });
    await settled();
    expect(within(screen.getByTestId('tab-save-bar')).getByRole('status').textContent).toBe(RAW[locale].admin.leaveConfigTypes.saveBar.saved);
    still('saved');
  }, 30_000);

  it.each(cases)('%s at %i pixels: 80f9d462: another cycle or earning method changes what the box says and greys its ticks, and nothing moves', async (locale, width) => {
    const { main, scroller, ticks } = await mount(width, locale, scheduleView(), { upFront: true });
    const why = () => screen.getByTestId('allow-proration-why').dataset.why;
    const choose = async (field: string, value: string) => {
      const trigger = screen.getByTestId(field).querySelector<HTMLElement>('[role="combobox"]')!;
      // HR sees the list they open: opening it brings its options into view, which may scroll the page. What is measured is what
      // choosing one of them moves.
      trigger.scrollIntoView({ block: 'center', behavior: 'instant' });
      await settled();
      await act(async () => { trigger.click(); });
      await settled();
      const before = places(main, true), scrolled = scroller.scrollTop;
      const option = document.getElementById(trigger.getAttribute('aria-controls')!)!.querySelector<HTMLElement>(`[role="option"][data-value="${value}"]`)!;
      await act(async () => { option.click(); });
      await settled();
      expect(scroller.scrollTop, value).toBe(scrolled);
      expect(moved(before, places(main, true)), value).toEqual([]);
    };
    const seen: Record<string, unknown> = {};
    for (const [field, value] of [['leave-cycle-field', 'a2a'], ['leave-cycle-field', 'c2c'], ['earning-method-field', 'monthly'], ['earning-method-field', 'daily'], ['earning-method-field', 'yearly']] as const) {
      await choose(field, value);
      seen[value] = [why(), ...ticks().map((tick) => tick.disabled)];
    }
    expect(seen).toEqual({
      a2a: ['anniversary', true, true], c2c: [undefined, false, false],
      monthly: ['earned', true, true], daily: ['earned', true, true], yearly: [undefined, false, false],
    });
    expect(overruns(main)).toEqual([]);
    expect(sideways()).toEqual([0, 0, 0]);
  }, 30_000);
});

describe('every state', () => {
  it.each(cases)('%s at %i pixels: nothing runs over an edge', async (locale, width) => {
    for (const [state, schedule] of Object.entries(STATES)) {
      const { main, card } = await mount(width, locale, schedule);
      expect(card.getBoundingClientRect().height, `${state} is drawn`).toBeGreaterThan(120);
      expect(overruns(main), state).toEqual([]);
      expect(spills(card), state).toEqual([]);
      expect(sideways(), state).toEqual([0, 0, 0]);
      cleanup();
    }
  }, 30_000);

  it.each(['light', 'dark'] as const)('%s: every word can be read', async (mode) => {
    const unread: Record<string, string[]> = {};
    for (const [state, schedule] of Object.entries(STATES)) {
      const { card } = await mount(1440, 'en', schedule, { dark: mode === 'dark' });
      // What is greyed out is not to be read as text to act on, and has no such minimum (WCAG 1.4.3).
      const texts = [...card.querySelectorAll<HTMLElement>('*')].filter((x) => !x.children.length && x.textContent?.trim() && !x.closest('.sr-only, .opacity-60, .opacity-50, .invisible, option'));
      expect(texts.length, `${state}: non-vacuous`).toBeGreaterThan(2);
      const faint = texts.filter((el) => contrast(el) < 4.5).map((el) => `${nameOf(el)} ${contrast(el).toFixed(2)}, ${getComputedStyle(el).color} in a page of ${getComputedStyle(document.body).backgroundColor}`);
      if (faint.length) unread[state] = faint;
      cleanup();
    }
    expect(unread).toEqual({});
  });
});

it('from the keyboard: turned on, a time found by typing, a group ticked, and saved', async () => {
  const save = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 1 }));
  const { toggle, time, boxes, ticks, saveButton } = await mount(1440, 'en', scheduleView(), { save });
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
  // 80f9d462: Allow proration is next, and grey with Monthly Accrual, so the key passes it by.
  await userEvent.tab();
  expect(ticks()).not.toContain(document.activeElement);
  await settled();
  // Back up over the fields before it and the steps, to the bar's Save.
  for (let i = 0; i < 60 && document.activeElement !== saveButton(); i += 1) await userEvent.tab({ shift: true });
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
  const pictures = [
    ['on', 1440, 'light', 'en'], ['on', 1440, 'light', 'ta'], ['on', 375, 'light', 'en'], ['on', 375, 'light', 'ta'], ['on', 1440, 'dark', 'en'],
    ['never saved', 1440, 'light', 'en'], ['never saved', 375, 'light', 'ta'], ['no earning method', 375, 'dark', 'en'], ['legal minimum', 1440, 'light', 'en'], ['legal minimum', 375, 'dark', 'ta'],
    ['daily accrual', 1440, 'light', 'en'], ['daily accrual', 375, 'light', 'en'], ['daily accrual', 1440, 'light', 'ta'], ['daily accrual', 375, 'light', 'ta'],
  ] as const;
  it.each(pictures)('%s at %i px, %s, %s', async (state, width, mode, locale) => {
    const { card } = await mount(width, locale, STATES[state]!, { dark: mode === 'dark', height: 2_400 });
    // One browser prints them. On a phone the bar stays over the page, which is on the card here, so it is left out.
    if (server.browser !== 'chromium') return;
    screen.getByTestId('tab-save-bar').style.visibility = 'hidden';
    const name = `dea9ee30-${state.replace(/ /g, '-')}-${width}-${mode}-${locale}`;
    const image = await page.screenshot({ element: card, path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
      expect(image.base64.length).toBeGreaterThan(2_000);
    console.info('AUTOMATIC_SCHEDULER ' + JSON.stringify({ name, png: image.base64 }));
  });
});
