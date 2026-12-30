/**
 * Board acf8325b — WHAT MOVES WHEN APPLICATION RULES SHOWS OR HIDES A SETTING, measured in a real engine (jsdom computes no layout), in
 * the application's own shell, with the bar and the steps the page draws:
 *
 *   · when a choice shows or hides its settings, only what stands below the choice moves. The choice itself, everything above it, the
 *     table beside the limits, the bar, the steps and the scroll position stay to half a pixel;
 *   · at the end of the page too, where hiding settings makes the page shorter than where it stands; the room that keeps the choice in
 *     its place is gone once it is off the screen;
 *   · typing, a refusal, a save and Discard Changes move nothing;
 *   · every setting shown, at four widths, three themes and six languages: nothing runs over the edge, whatever a list shows (WebKit
 *     counts the words of a longer choice), and fields beside each other stand level, also when a name takes two lines.
 *
 * What is sent is test/application-rules-when-needed-acf8325b.dom.test.tsx, what is stored test/application-rules-save-acf8325b.test.ts.
 * Fictional values only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, server } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
vi.mock('../app/admin/leave-config/types/leave-type-identity', () => ({ replacementSetupOf: async () => null }));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/operational-layout.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeStepBar, LeaveTypeStepLinks } from '../app/admin/leave-config/types/leave-type-steps';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import { LEAVE_TYPE_WORKSPACE_ATTR, WORKSPACE_CLS } from '../app/admin/leave-config/types/leave-type-workspace';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { BASES, ID, REASONS } from './helpers/application-rules-posts-acf8325b';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, zh, ta, th, vi: vi_ } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
type Theme = 'atelier' | 'classic' | 'monolith';
const words = (locale: Locale) => fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]);
const noop = () => {};
const HEIGHT = { 1440: 900, 1024: 768, 768: 1024, 390: 844, 375: 812 } as const;
type Width = keyof typeof HEIGHT;

type Look = { locale?: Locale; theme?: Theme; over?: Partial<LeaveTypeTabsData>; saveTab?: SaveLeaveTypeTab };
/** Application Rules in the application's frame (the side menu, the top row and the page), with every rule unfolded. */
async function mount(width: Width, { locale = 'en', theme = 'atelier', over = {}, saveTab = async (input) => ({ ok: true, saved: input.cards.length }) }: Look = {}) {
  await page.viewport(width, HEIGHT[width]);
  edge.locale = locale;
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  const type = { id: ID, name: 'Fictional Family Leave', code: 'FAMILY_FIC', noBalance: false, completedSteps: { basic: true, policy: true, application: true, tables: false, payroll: true } };
  const at = { type, current: 'leaveApplicationRules' } as unknown as Parameters<typeof LeaveTypeStepBar>[0];
  const [stepBar, stepButtons] = [await LeaveTypeStepBar(at), await LeaveTypeStepLinks(at)];
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={words(locale) as never}>
      <div className={theme === 'atelier' ? 'h-dvh overflow-hidden' : 'h-dvh overflow-hidden bg-canvas p-3 lg:p-4 monolith:bg-background! monolith:p-0!'}>
        <div data-app-shell className="flex h-full gap-3 lg:gap-4 monolith:gap-0! max-sm:flex-col">
          <div className="shrink-0" style={width < 640 ? { height: 44 } : { width: theme === 'monolith' ? 232 : 64 }} />
          <div data-app-content className="flex min-w-0 max-sm:min-h-0 flex-1 flex-col gap-3 lg:gap-4 monolith:gap-5! monolith:px-4 monolith:pt-4 min-[900px]:monolith:pr-12 min-[900px]:monolith:pl-11 min-[900px]:monolith:pt-[22px]">
            <header data-app-header className="h-16 shrink-0"><div /><div /></header>
            <main data-testid="main" className="relative min-w-0 flex-1 overflow-y-auto pb-1">
              <div {...{ [LEAVE_TYPE_WORKSPACE_ATTR]: '' }} className={WORKSPACE_CLS}>
                <LeaveTypeTabs
                  stepButtons={stepButtons}
                  stepBar={stepBar}
                  type={replacementLeaveType({ id: ID, name: type.name, code: type.code, role: null, reasonShown: true, reasonOptions: REASONS, offersEmergencyLeave: true, ...over })}
                  sweep={{ leaveTypeName: type.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
                  checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
                  view="application"
                  leaveReasonsHref="/admin/leave-config/reasons"
                  halfDayCompanies={[{ id: 'c-1', name: 'Fictional Alpha Sdn Bhd', on: true }, { id: 'c-2', name: 'Fictional Beta Sdn Bhd', on: false }]}
                  saveHalfDayCompaniesAction={async () => ({ ok: true })}
                  updateTypeAction={noop}
                  setTypeRulesAction={noop}
                  saveTabAction={saveTab}
                />
              </div>
            </main>
          </div>
        </div>
      </div>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  await unfold();
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const body = () => screen.getByTestId('leave-type-scroll-body');
const unfold = async () => { act(() => { for (const fold of body().querySelectorAll('details')) fold.open = true; }); await settle(); };
const main = () => screen.getByTestId('main');
/** What scrolls: the part with the cards, and on a phone the page. */
const scroller = () => (window.innerWidth < 640 ? main() : body());
/** After what was pressed or typed, once nothing runs and nothing scrolls any more. What turns as long as a button works is not waited for. */
const settle = () => act(async () => {
  await new Promise((done) => setTimeout(done, 40));
  let before = -1;
  for (let i = 0; i < 60; i++) {
    const now = body().scrollTop * 10_000 + main().scrollTop;
    if (now === before && document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity)) return;
    before = now;
    await new Promise((done) => setTimeout(done, 50));
  }
});
const half = (n: number) => Math.round(n * 2) / 2;
const box = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(half) as [number, number, number, number]; };
const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 40) ?? ''}`;
const field = <T extends HTMLElement = HTMLInputElement>(name: string, value?: string) =>
  body().querySelector<T>(`:is(input:not([type="hidden"]),select,textarea)[name="${name}"]${value === undefined ? '' : `[value="${value}"]`}`)!;
/** The bar with its buttons, the steps, and how far the page is scrolled. */
const frame = () => ({
  bar: [screen.getByTestId('tab-save-bar'), ...screen.getByTestId('tab-save-bar').querySelectorAll('button,a')].map((el) => box(el).join(' ')),
  steps: [screen.getByTestId('step-progress'), ...screen.getByTestId('step-progress').querySelectorAll('li')].map((el) => box(el).join(' ')),
  scrolled: [body().scrollTop, main().scrollTop].map(half),
});
/** Everything on the page that a person sees as a thing of its own. */
const things = () => [...body().querySelectorAll('[data-ui-card],section,details,summary,h3,h4,label,legend,p,tr,th,td,input:not([type="hidden"]),select,textarea,button,a,[role="radiogroup"]')].filter((el) => !el.closest('.sr-only') && seen(el));
type Places = Map<Element, [number, number, number, number]>;
const places = (): Places => new Map(things().map((el) => [el, box(el)]));
/** What stood above `line` and is somewhere else now, or has another size; of what stood below it, only up and down is allowed.
 *  Boxes that hold the settings grow and shrink with them: of those the top left corner and the width are asked for. The title of the
 *  card gets the mark of unsaved changes after its words: of a title the top left corner and the height are asked for. */
function moved(before: Places, after: Places, line: number): string[] {
  const said: string[] = [];
  for (const [el, [left, top, width, height]] of before) {
    const now = after.get(el);
    if (!now) { if (top < line - 0.5 && !el.closest('[data-dependent-settings],[data-testid="attachment-optional"]')) said.push(`${nameOf(el)} is gone`); continue; }
    const [atLeft, atTop, atWidth, atHeight] = now;
    const above = top < line - 0.5, holds = el.matches('[data-ui-card],section,details');
    if (Math.abs(left - atLeft) > 0.5 || (!el.matches('h3') && Math.abs(width - atWidth) > 0.5) || (above && Math.abs(top - atTop) > 0.5) || (!holds && Math.abs(height - atHeight) > 0.5)) {
      said.push(`${nameOf(el)}: ${[left, top, width, height].join(' ')} → ${now.join(' ')}`);
    }
  }
  return said;
}
const runsOver = () => {
  const right = main().getBoundingClientRect().right + 0.5;
  return [...[main(), body(), document.documentElement].flatMap((el) => (el.scrollWidth > el.clientWidth ? [`${nameOf(el).slice(0, 40)} is ${el.scrollWidth} wide in ${el.clientWidth}`] : [])),
    ...[...main().querySelectorAll('*')].filter((el) => seen(el) && !el.closest('.sr-only') && el.getBoundingClientRect().right > right).map(nameOf)];
};
const press = async (el: Element) => { act(() => { (el as HTMLElement).focus({ preventScroll: true }); (el as HTMLElement).click(); }); await settle(); };
const type = async (el: Element, value: string) => { act(() => { (el as HTMLElement).focus({ preventScroll: true }); fireEvent.change(el, { target: { value } }); }); await settle(); };
/** Puts the choice in the middle of the part that scrolls, as far as the page allows. */
const toMiddle = async (el: Element) => {
  const [s, r] = [scroller(), el.getBoundingClientRect()];
  s.scrollTop += r.top - (s.getBoundingClientRect().top + s.clientHeight / 2);
  await settle();
};

const radio = (limit: 'consecutive' | 'year', value: string) => screen.getByTestId(`limit-${limit}`).querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
/** Every choice that shows settings: what HR uses to switch it on and off, and one of the settings. */
const CHOICES = {
  minimum: { on: () => field('minDaysPerApplication'), off: () => field('minDaysPerApplication'), value: ['', '2'], shows: 'customMessageMinDays' },
  consecutive: { on: () => radio('consecutive', 'limited'), off: () => radio('consecutive', 'unlimited'), value: null, shows: 'maxConsecutiveDays' },
  year: { on: () => radio('year', 'limited'), off: () => radio('year', 'unlimited'), value: null, shows: 'maxDaysPerLeaveYear' },
  attachment: { on: () => field('requiresDocumentValue', 'required'), off: () => field('requiresDocumentValue', 'optional'), value: null, shows: 'maxFileSizeMb' },
  apply: { on: () => field('enableApplyNotice'), off: () => field('enableApplyNotice'), value: null, shows: 'customMessageApplyNotice' },
  cancel: { on: () => field('employeeCancelApproved'), off: () => field('employeeCancelApproved'), value: null, shows: 'cancelNoticeDays' },
} as const;
type Choice = keyof typeof CHOICES;
const CHOICE_KEYS = Object.keys(CHOICES) as Choice[];
const turn = async (choice: Choice, to: 'on' | 'off') => {
  const { on, off, value } = CHOICES[choice];
  const control = to === 'on' ? on() : off();
  if (value) await type(control, value[to === 'on' ? 1 : 0]); else await press(control);
  return control;
};
const isShown = (choice: Choice) => { const el = field(CHOICES[choice].shows); return !!el && seen(el); };
/** The choice with its words: a radio or a tick is as high as its label. */
const lineOf = (control: Element) => (control.closest('label') ?? control).getBoundingClientRect().bottom;

describe('acf8325b · only what stands below a choice moves', () => {
  const cases = ([[1440, 'en', 'atelier'], [1440, 'ta', 'atelier'], [1440, 'en', 'classic'], [768, 'en', 'atelier'], [768, 'ta', 'monolith'], [390, 'en', 'atelier'], [390, 'ta', 'atelier']] as const);
  it.each(cases)('at %i pixels, %s, %s: each choice, on and off', async (width, locale, theme) => {
    await mount(width, { locale, theme });
    for (const choice of CHOICE_KEYS) {
      const control = CHOICES[choice].on();
      await toMiddle(control);
      expect(isShown(choice), choice).toBe(false);
      const [start, still] = [places(), frame()];
      expect(start.size, 'non-vacuous').toBeGreaterThan(40);

      await turn(choice, 'on');
      expect(isShown(choice), choice).toBe(true);
      const line = Math.min(lineOf(control), lineOf(CHOICES[choice].off()));
      expect(field(CHOICES[choice].shows).getBoundingClientRect().top, `${choice}: its settings are below it`).toBeGreaterThanOrEqual(line - 0.5);
      expect(moved(start, places(), line), `${choice}, on`).toEqual([]);
      expect(frame(), `${choice}, on`).toEqual(still);
      expect(document.activeElement, 'the focus stays on the choice').toBe(control);
      expect(runsOver(), choice).toEqual([]);

      await turn(choice, 'off');
      expect(isShown(choice), choice).toBe(false);
      expect(moved(start, places(), Infinity), `${choice}, off again: everything is where it was`).toEqual([]);
      expect(frame(), `${choice}, off`).toEqual(still);
    }
  }, 60_000);

  it('the table beside the limits stays where it is on a wide screen', async () => {
    await mount(1440);
    const table = screen.getByTestId('step1-application-limits').querySelector('table')!;
    const before = box(table);
    for (const choice of ['minimum', 'consecutive', 'year'] as const) {
      await turn(choice, 'on');
      expect(box(table), choice).toEqual(before);
    }
  });

  it.each([1440, 768, 390] as const)('at %i pixels, at the end of the page: the choice stays, and the room that keeps it there goes', async (width) => {
    await mount(width, { over: BASES.on });
    const s = scroller(), room = () => screen.getByTestId('application-rules-room').offsetHeight;
    s.scrollTop = s.scrollHeight;
    await settle();
    const control = CHOICES.cancel.off();
    const end = s.getBoundingClientRect().bottom;
    expect(lineOf(control), 'the choice is on the screen').toBeLessThan(end);
    expect(room()).toBe(0);
    const [start, still, line] = [places(), frame(), lineOf(control)];

    await turn('cancel', 'off');
    expect(moved(start, places(), line)).toEqual([]);
    expect(frame()).toEqual(still);
    expect(room(), 'non-vacuous: the page would have been too short').toBeGreaterThan(0);

    // Switched on again there, and off: still in its place.
    await turn('cancel', 'on');
    expect(frame()).toEqual(still);
    await turn('cancel', 'off');
    expect(moved(start, places(), line)).toEqual([]);
    expect(frame()).toEqual(still);

    // A little up: the page follows the finger exactly, and only the room off the screen is gone.
    const at = control.getBoundingClientRect().top, kept = room();
    s.scrollTop -= 30;
    await settle();
    // A browser scrolls by whole pixels of the screen.
    expect(Math.abs(control.getBoundingClientRect().top - (at + 30))).toBeLessThan(1);
    expect(room()).toBeLessThan(kept);
    s.scrollTop = 0;
    await settle();
    expect(room(), 'nothing is left of it').toBe(0);
    s.scrollTop = s.scrollHeight;
    await settle();
    expect(s.getBoundingClientRect().bottom - body().querySelector('[data-ui-card]')!.getBoundingClientRect().bottom, 'the page ends where its cards end').toBeLessThan(40);
  }, 60_000);
});

describe('acf8325b · nothing moves while HR works in the settings', () => {
  it.each([[1440, 'en'], [768, 'ta'], [390, 'en']] as const)('at %i pixels, %s: typed, refused, saved, discarded', async (width, locale) => {
    let answer: Awaited<ReturnType<SaveLeaveTypeTab>> = { ok: true, saved: 1 };
    let finish: (() => void) | null = null;
    const saveTab = vi.fn<SaveLeaveTypeTab>(() => new Promise((done) => { finish = () => done(answer); }));
    const admin = RAW[locale].admin.leave;
    await mount(width, { locale, over: BASES.on, saveTab });
    const button = (name: string) => within(screen.getByTestId('tab-save-bar')).getByRole('button', { name }) as HTMLButtonElement;
    const maximum = field('maxConsecutiveDays');
    await toMiddle(maximum);
    const [start, still] = [places(), frame()];
    const same = (when: string) => {
      expect(moved(start, places(), Infinity), when).toEqual([]);
      expect(frame(), when).toEqual(still);
    };
    const settings: [string, string][] = [['customMessageMinDays', 'Two days or more (fictional).'], ['maxConsecutiveDays', '9'], ['maxConsecutiveUnit', 'calendar_days'], ['maxDaysPerLeaveYear', '30'], ['maxDaysPeriod', 'employment'],
      ['mandatoryAfterDays', '5'], ['maxFileSizeMb', '4'], ['customMessageApplyNotice', 'Tell your team (fictional).'], ['cancelNoticeDays', '9'], ['cancelApproval', 'reapproval']];
    for (const [name, value] of settings) { await type(field(name), value); same(`${name} changed`); }

    // An empty maximum: the page asks for it in a place that was kept, and nothing is sent.
    await type(maximum, '');
    same('emptied');
    await waitFor(() => expect(button(admin.save).disabled).toBe(false));
    await press(button(admin.save));
    await waitFor(() => expect(maximum.getAttribute('aria-invalid')).toBe('true'));
    expect(seen(document.getElementById(maximum.getAttribute('aria-describedby')!)!), 'the message is there').toBe(true);
    expect(saveTab).not.toHaveBeenCalled();
    const besidesTheMessage = () => moved(start, new Map([...places()].filter(([el]) => el.getAttribute('role') !== 'alert')), Infinity);
    expect(besidesTheMessage(), 'refused').toEqual([]);
    expect(frame(), 'refused').toEqual(still);

    await type(maximum, '9');
    same('corrected');
    await press(button(admin.save));
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const working = screen.getByTestId('tab-save-bar').querySelector('button[aria-busy="true"]')!;
    expect(working.querySelector('.action-spinner')!.getBoundingClientRect().width, 'Save shows that it works').toBeGreaterThan(5);
    same('saving');
    await act(async () => { finish!(); });
    await settle();
    same('saved');

    // The server refuses two figures: its message is under the card, and what HR works with stays.
    answer = { ok: false, errors: [{ index: 0, error: 'Fictional refusal of the two figures.' }] };
    await type(maximum, '4');
    await press(button(admin.save));
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(2));
    await act(async () => { finish!(); });
    await waitFor(() => expect(within(maximum.closest('form')!).getByText('Fictional refusal of the two figures.')).toBeTruthy());
    await settle();
    // Where the card is longer than the screen, the page scrolls to bring it into view, as every refused card (10581fd1). Scrolled back,
    // nothing on it has moved.
    if (width !== 1440) {
      const [inside, outside] = still.scrolled as [number, number];
      Object.assign(body(), { scrollTop: inside });
      Object.assign(main(), { scrollTop: outside });
      await settle();
    }
    expect(moved(start, places(), maximum.closest('form')!.getBoundingClientRect().bottom - 60), 'refused by the server').toEqual([]);
    expect(frame(), 'refused by the server').toEqual(still);

    await press(button(admin.discardChanges));
    await press(within(screen.getByRole('alertdialog')).getByRole('button', { name: admin.discardChanges }));
    expect(field('maxConsecutiveDays').value).toBe('14.00');
    expect(frame(), 'discarded').toEqual(still);
    // The tab is drawn afresh, its rules folded, as before this change.
    await unfold();
    expect([...places().values()].map((b) => b.join(' ')), 'discarded: drawn again at the same places').toEqual([...start.values()].map((b) => b.join(' ')));
  }, 60_000);
});

describe('acf8325b · every setting shown', () => {
  const cases = ([[1440, 'atelier'], [1024, 'monolith'], [768, 'atelier'], [768, 'monolith'], [390, 'classic'], [375, 'atelier']] as const).flatMap(([width, theme]) => LOCALES.map((locale) => [width, locale, theme] as const));
  it.each(cases)('at %i pixels, %s, %s: inside the page whatever a list shows, and level beside each other', async (width, locale, theme) => {
    await mount(width, { locale, theme, over: BASES.on });
    for (const choice of CHOICE_KEYS) expect(isShown(choice), choice).toBe(true);
    expect(runsOver()).toEqual([]);

    const wider: string[] = [];
    let choices = 0;
    for (const list of [...body().querySelectorAll('select')].filter(seen)) {
      const shown = list.selectedIndex;
      for (let i = 0; i < list.options.length; i++) {
        list.selectedIndex = i;
        choices++;
        for (const el of [main(), body(), document.documentElement]) {
          const by = el.scrollWidth - el.clientWidth;
          if (by > 0) wider.push(`${list.name}, "${list.options[i]!.text}": ${el.dataset.testid ?? 'the document'} by ${by}`);
        }
      }
      list.selectedIndex = shown;
    }
    expect(choices, 'lists were found').toBeGreaterThan(8);
    expect(wider).toEqual([]);

    // Beside each other: as high and at the same height, whatever their names need.
    for (const [a, b] of [['maxConsecutiveDays', 'maxConsecutiveUnit'], ['maxDaysPerLeaveYear', 'maxDaysPeriod'], ['mandatoryAfterDays', 'maxFileSizeMb']] as const) {
      const [first, second] = [field(a).getBoundingClientRect(), field(b).getBoundingClientRect()];
      if (second.left < first.right) { expect(second.top, `${a}, ${b}: one below the other`).toBeGreaterThanOrEqual(first.bottom); continue; }
      expect([Math.abs(first.top - second.top) <= 1, Math.abs(first.bottom - second.bottom) <= 1], `${a}, ${b}: ${box(field(a))} and ${box(field(b))}`).toEqual([true, true]);
    }
    // Each field has its name above it, whole.
    for (const name of ['customMessageMinDays', 'maxConsecutiveDays', 'maxConsecutiveUnit', 'maxDaysPerLeaveYear', 'maxDaysPeriod', 'mandatoryAfterDays', 'maxFileSizeMb', 'customMessageApplyNotice', 'cancelApproval']) {
      const label = body().querySelector(`label[for="${field(name).id}"]`)!;
      expect(seen(label), name).toBe(true);
      expect(label.getBoundingClientRect().bottom, name).toBeLessThanOrEqual(field(name).getBoundingClientRect().top + 0.5);
      expect(label.scrollWidth - label.clientWidth, `${name}: no word is cut off`).toBeLessThanOrEqual(1);
    }
    if (width < 640) for (const el of [radio('year', 'limited'), field('requiresDocumentValue', 'optional')]) expect(el.closest('label')!.getBoundingClientRect().height, 'big enough for a finger').toBeGreaterThanOrEqual(43.5);
  });
});

/** The page as the build draws it, for whoever compares it with the approved pictures (1, Application Limits; 2, Application Fields and
 *  Cancel Approved Leave): nothing switched on, and everything, with the values of the pictures. */
describe('acf8325b · pictures', () => {
  const STATES: Record<'off' | 'on', Partial<LeaveTypeTabsData>> = {
    off: {},
    on: {
      minDaysPerApplication: 1, maxConsecutiveDays: 14, maxConsecutiveUnit: 'calendar_days', maxDaysPerLeaveYear: 20, maxDaysPeriod: 'leave_year', requiresDocument: true, mandatoryAfterDays: 2,
      allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'], customMessages: { applyNotice: 'Please hand over your work before your leave starts.' }, employeeCancelApproved: true, cancelNoticeDays: 3, cancelNotify: true,
    },
  };
  const LOOKS = [['en', 'atelier', false], ['en', 'atelier', true], ['ta', 'atelier', false], ['en', 'monolith', false], ['ta', 'monolith', false]] as const;
  const cases = (['off', 'on'] as const).flatMap((state) => ([1440, 768, 390] as const).flatMap((width) => LOOKS.map(([locale, theme, dark]) => [state, width, locale, theme, dark] as const)));
  it.each(cases)('%s, %i pixels, %s, %s, dark %s', async (state, width, locale, theme, dark) => {
    if (dark) document.documentElement.classList.add('dark');
    await mount(width, { locale, theme, over: STATES[state] });
    expect(runsOver()).toEqual([]);
    // One browser prints them.
    if (server.browser !== 'chromium') return;
    // A window as high as the page, so that one picture holds all of it. The runner draws a window that is larger than its own
    // smaller; not for a picture (as in test/approved-payroll-display.browser.test.tsx).
    await page.viewport(width, HEIGHT[width] + scroller().scrollHeight - scroller().clientHeight);
    await settle();
    expect(scroller().scrollHeight - scroller().clientHeight, 'the whole page is in the picture').toBeLessThanOrEqual(1);
    const name = `acf8325b-${state}-${width}-${locale}-${theme}${dark ? '-dark' : ''}`;
    const drawn = window.frameElement?.parentElement, [style, scale] = [drawn?.getAttribute('style'), drawn?.getAttribute('data-scale')];
    drawn?.style.setProperty('transform', 'none', 'important');
    drawn?.setAttribute('data-scale', '1');
    try {
      const image = await page.screenshot({
        element: main(), path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true,
        style: '#vitest-tester [data-scale], #tester-ui [data-scale] { transform: none !important; }',
      });
      const png = new DataView(Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0)).buffer);
      expect(png.getUint32(16), 'as wide as the page').toBe(Math.round(main().getBoundingClientRect().width));
      console.info('APPLICATION_RULES ' + JSON.stringify({ name, png: image.base64 }));
    } finally {
      for (const [attribute, value] of [['style', style], ['data-scale', scale]] as const) {
        if (value == null) drawn?.removeAttribute(attribute);
        else drawn?.setAttribute(attribute, value);
      }
    }
  }, 60_000);
});
