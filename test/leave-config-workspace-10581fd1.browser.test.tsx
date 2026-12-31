/**
 * Board 10581fd1 — THE FRAME OF A LEAVE TYPE'S SCREEN HOLDS STILL, measured in a real engine (jsdom computes no layout), in the
 * application's own shell, with the pieces the pages draw (the header, the bar with the three buttons, the steps, the cards):
 *
 *   · Back to Leave Settings (revision 4), Discard Changes, Save, the steps and the first card stand at the same place on every
 *     step, whatever is completed, in the three themes, from 1920 to 375 pixels, in English and Tamil; and with the three steps
 *     of Replacement Leave and of a No Balance leave type;
 *   · on a phone Back to Leave Settings shows its arrow alone and keeps its full name, in the six languages;
 *   · on each step that saves, they and the first field stay to half a pixel while HR changes something, is refused, saves, and
 *     discards; what HR typed is still there after a refusal;
 *   · a card that the server refuses is brought into view only when it is not on the screen already;
 *   · Discard Changes leaves the page scrolled to where it was;
 *   · nothing runs over the edge of the screen, whatever a list shows, in the six languages.
 *
 * The Entitlement Table step's own content is drawn by the server, so a card stands in for it here. The real pages are in
 * test/leave-config-workspace-10581fd1-rendered.test.ts. Fictional values only.
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, server } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const edge = vi.hoisted(() => ({ locale: 'en', replacement: null as null | { readonly follows: boolean; readonly tables: readonly unknown[] } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => createTranslator({ locale: edge.locale, messages: words(edge.locale as Locale) as never, namespace: namespace as never }),
}));
/** "Follow RL Credit" and the tables of Replacement Leave, a database read; null for every other leave type. */
vi.mock('../app/admin/leave-config/types/leave-type-identity', () => ({ replacementSetupOf: async () => edge.replacement }));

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
import { LeaveTypeScreenHeader } from '../app/admin/leave-config/types/leave-type-screen-header';
import { LeaveTypeStepBar } from '../app/admin/leave-config/types/leave-type-steps';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import { LEAVE_TYPE_WORKSPACE_ATTR, WORKSPACE_BODY_CLS, WORKSPACE_CLS } from '../app/admin/leave-config/types/leave-type-workspace';
import { NoSaveBar, type SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { Card } from '../components/ui';
import type { LeaveWorkspaceView } from '../lib/leave-configuration-tabs';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { LEAVE_SETTINGS_HREF } from '../packs/leave';
import { ENCASH, NEGATIVE, OVERTAKEN, UNPAID, payItems } from './helpers/leave-pay-item-screens';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, zh, ta, th, vi: vi_ } as const;
type Locale = keyof typeof RAW;
const words = (locale: Locale) => fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]);
const noop = () => {};
const saved = <T extends object>(item: T) => ({ ...item, active: true });

const STEPS = ['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables'] as const;
type Step = (typeof STEPS)[number];
const VIEW: Partial<Record<Step, LeaveWorkspaceView>> = { leaveTypes: 'type', leavePolicy: 'policy', leaveApplicationRules: 'application' };
const SAVING = STEPS.filter((step) => VIEW[step]);
const SIZES = [[1920, 1080], [1440, 900], [1280, 900], [768, 1024], [375, 812]] as const;
type Size = (typeof SIZES)[number];
type Completed = Parameters<typeof LeaveTypeStepBar>[0]['type']['completedSteps'];
const ALL: Completed = { basic: true, policy: true, application: true, tables: true };
/** Basic Information counts as completed from the start. */
const LEAST: Completed = { ...ALL, policy: false, application: false, tables: false };
const ID = '0aaaaaaa-0000-4000-8000-000010581fd1';
type Identity = Parameters<typeof LeaveTypeScreenHeader>[0]['type'];
const identity = (over: Partial<Identity> = {}) =>
  ({ id: ID, name: 'Annual Leave', code: 'ANNUAL_FIC', icon: null, color: null, archivedAt: null, balanceSourceName: null, earningNotInUse: false, noBalance: false, completedSteps: ALL, ...over }) as unknown as Identity;

type Look = { locale?: Locale; theme?: 'atelier' | 'classic' | 'monolith'; type?: Identity; saveTab?: SaveLeaveTypeTab };
/** One step in the application's frame: the side menu, the top row, and the page. */
async function mount(step: Step, [width, height]: Size | readonly [number, number], { locale = 'en', theme = 'atelier', type = identity(), saveTab = async () => ({ ok: true, saved: 1 }) }: Look = {}) {
  await page.viewport(width, height);
  edge.locale = locale;
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  const at = { type, current: step };
  const [header, stepBar] = [await LeaveTypeScreenHeader({ type }), await LeaveTypeStepBar(at)];
  const view = VIEW[step];
  const screenOf: ReactNode = view ? (
    <LeaveTypeTabs
      stepBar={stepBar}
      type={replacementLeaveType({
        id: ID, name: type.name, code: type.code, role: 'annual', yearCycleOverride: 'c2c', offersEmergencyLeave: false,
        allowNegativeBalance: true, maxNegativeBalance: 5, rules: { accrualMethod: 'grant_on_hire_prorated' },
        // acf8325b — a list under a choice is there while the choice needs it.
        maxConsecutiveDays: 14, maxConsecutiveUnit: 'calendar_days', maxDaysPerLeaveYear: 20, maxDaysPeriod: 'leave_year',
      })}
      sweep={{
        leaveTypeName: type.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [],
        earnedMethods: ['earned_monthly', 'earned_daily', 'earned_quarterly', 'earned_yearly', 'earned_yearly_end'],
        refusal: null, needsConfirming: false, notInUse: false,
      }}
      checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
      payItems={payItems({ unpaid: saved(UNPAID), encashment: saved(ENCASH), overtaken: saved(OVERTAKEN), negative: saved(NEGATIVE) })}
      isAnnualLeave
      view={view}
      updateTypeAction={noop}
      setTypeRulesAction={noop}
      saveTabAction={saveTab}
    />
  ) : (
    <>
      <NoSaveBar says={RAW[locale].admin.entitlementCoverage.eachTableSaves} />
      {stepBar}
      <div data-testid="leave-type-scroll-body" className={WORKSPACE_BODY_CLS}>
        <Card>
          <div className="p-4"><input aria-label="Fictional table" /></div>
        </Card>
      </div>
    </>
  );
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={words(locale) as never}>
      {/* app/layout.tsx: the body, the shell, the menu (an empty box here; as icons, but Monolith's is always open), the top row
          and <main>. */}
      <div className={theme === 'atelier' ? 'h-dvh overflow-hidden' : 'h-dvh overflow-hidden bg-canvas p-3 lg:p-4 monolith:bg-background! monolith:p-0!'}>
        <div data-app-shell className="flex h-full gap-3 lg:gap-4 monolith:gap-0! max-sm:flex-col">
          <div className="shrink-0" style={width < 640 ? { height: 44 } : { width: theme === 'monolith' ? 232 : 64 }} />
          <div data-app-content className="flex min-w-0 max-sm:min-h-0 flex-1 flex-col gap-3 lg:gap-4 monolith:gap-5! monolith:px-4 monolith:pt-4 min-[900px]:monolith:pr-12 min-[900px]:monolith:pl-11 min-[900px]:monolith:pt-[22px]">
            <header data-app-header className="h-16 shrink-0"><div /><div /></header>
            <main data-testid="main" className="relative min-w-0 flex-1 overflow-y-auto pb-1">
              <div {...{ [LEAVE_TYPE_WORKSPACE_ATTR]: '' }} className={WORKSPACE_CLS}>
                {header}
                {screenOf}
              </div>
            </main>
          </div>
        </div>
      </div>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  await settle();
}
afterEach(async () => {
  cleanup();
  edge.replacement = null;
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

/** The page after what was pressed or typed, once no animation that ends still runs and nothing scrolls any more. */
const settle = () => act(async () => {
  await new Promise((done) => setTimeout(done, 40));
  let before = -1;
  for (let i = 0; i < 60; i++) {
    const now = (body()?.scrollTop ?? 0) * 10_000 + (screen.queryByTestId('main')?.scrollTop ?? 0);
    if (now === before && document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity)) return;
    before = now;
    await new Promise((done) => setTimeout(done, 50));
  }
});
const body = () => screen.queryByTestId('leave-type-scroll-body');
const half = (n: number) => Math.round(n * 2) / 2;
const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(half).join(' '); };
const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
const bar = () => screen.getByTestId('tab-save-bar');
const buttons = (locale: Locale = 'en') => {
  const own = within(bar());
  return { back: own.getByRole('link', { name: RAW[locale].leaveSettingsHub.back }), discard: own.getByRole('button', { name: RAW[locale].admin.leave.discardChanges }), save: [...bar().querySelectorAll('button')].at(-1)! };
};
const firstField = () => [...body()!.querySelectorAll<HTMLElement>('input:not([type="hidden"]),select,textarea,[role="combobox"]')].find(seen)!;
/** What HR must never see move, from the top left corner of the window. */
const frame = (locale: Locale = 'en') => {
  const steps = screen.getByTestId('step-progress');
  return {
    ...Object.fromEntries(Object.entries(buttons(locale)).map(([name, el]) => [name, at(el)])),
    says: at(screen.getByTestId('tab-save-says')),
    bar: at(bar()),
    steps: at(steps),
    step: [...steps.querySelectorAll('li')].map((li) => at(li.firstElementChild!)),
    name: at(screen.getByRole('heading', { level: 1 })),
  };
};
/** The part with the cards: where it begins, how wide it is, and on a wide screen where it ends. */
const cards = (width: number) => {
  const [left, top, wide, high] = at(body()!).split(' ');
  const card = at(body()!.querySelector('[data-ui-card]')!).split(' ');
  return { left, top, wide, high: width < 640 ? 'as long as its cards' : high, firstCard: card.slice(0, 3) };
};
const runsOver = () => {
  const main = screen.getByTestId('main');
  const right = main.getBoundingClientRect().right + 0.5;
  return [...[main, body()!].map((el) => (el.scrollWidth > el.clientWidth ? `${el.dataset.testid} is ${el.scrollWidth} wide in ${el.clientWidth}` : null)),
    ...[...main.querySelectorAll('*')].filter((el) => seen(el) && !el.closest('.sr-only') && el.getBoundingClientRect().right > right)
      .map((el) => `${el.tagName.toLowerCase()} ${el.textContent?.trim().slice(0, 40)}`)].filter(Boolean);
};

describe('10581fd1 · the same place on every step', () => {
  const cases = SIZES.flatMap((size) => (['en', 'ta'] as const).flatMap((locale) => (['atelier', 'classic', 'monolith'] as const).map((theme) => [size[0], locale, theme, size] as const)));
  it.each(cases)('at %i pixels, %s, %s: the three buttons, the steps and the first card', async (width, locale, theme, size) => {
    let first: unknown = null;
    for (const step of STEPS) {
      for (const completedSteps of [ALL, LEAST]) {
        await mount(step, size, { locale, theme, type: identity({ completedSteps }) });
        const said = `${step}, ${completedSteps === ALL ? 'all' : 'the least'} completed`;
        expect(runsOver(), said).toEqual([]);
        const places = { ...frame(locale), cards: cards(width) };
        first ??= places;
        expect(places, said).toEqual(first);

        const { back, discard, save } = buttons(locale);
        const steps = screen.getByTestId('step-progress').getBoundingClientRect();
        // As the approved picture has them: the way back at the left end of the bar, the two that save at its right end, the steps
        // under the bar and the cards under the steps.
        expect(Math.abs(back.getBoundingClientRect().left - steps.left), said).toBeLessThanOrEqual(1);
        expect(Math.abs(save.getBoundingClientRect().right - steps.right), said).toBeLessThanOrEqual(1);
        expect(discard.getBoundingClientRect().left, `${said}: on one row`).toBeGreaterThan(back.getBoundingClientRect().right);
        const middle = (el: Element) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
        expect(Math.abs(middle(back) - middle(discard)), `${said}: on one row`).toBeLessThanOrEqual(1);
        expect(save.getBoundingClientRect().left, said).toBeGreaterThan(discard.getBoundingClientRect().right);
        expect(steps.top, said).toBeGreaterThanOrEqual(bar().getBoundingClientRect().bottom);
        // The bar has the page's own colour, so it is no box of its own.
        let behind: Element | null = bar().parentElement;
        while (behind && getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)') behind = behind.parentElement;
        if (behind) expect(getComputedStyle(bar()).backgroundColor, `${said}: the bar's colour`).toBe(getComputedStyle(behind).backgroundColor);
        // On a phone Atelier's bar paints over the room above it, where the page scrolls away: nothing of the name is under that.
        const above = Number(/ -(\d+)px /.exec(getComputedStyle(bar()).boxShadow)?.[1] ?? 0);
        expect(above, said).toBe(width < 640 && theme === 'atelier' ? 16 : 0);
        expect(bar().getBoundingClientRect().top - above, `${said}: the name can be read`).toBeGreaterThanOrEqual(screen.getByRole('heading', { level: 1 }).getBoundingClientRect().bottom);
        expect(body()!.getBoundingClientRect().top, said).toBeGreaterThanOrEqual(steps.bottom);
        // Monolith draws its Save as a pill and the other two as underlined words, each at its own height.
        if (theme !== 'monolith') expect(new Set([back, discard, save].map((el) => half(el.getBoundingClientRect().height))).size, `${said}: as high as each other`).toBe(1);
        // The way back leads to Leave Settings from every step; nothing is changed, so nothing can be saved.
        expect(back.getAttribute('href'), said).toBe(LEAVE_SETTINGS_HREF);
        expect([discard, save].map((el) => (el as HTMLButtonElement).disabled), said).toEqual([true, true]);
        expect(screen.getByTestId('tab-save-says').textContent, said).toBe(step === 'entitlementTables' ? RAW[locale].admin.entitlementCoverage.eachTableSaves : '');
        cleanup();
      }
    }
  }, 120_000);

  it.each(SIZES)('at %i by %i pixels: with four steps and with three', async (width, height) => {
    /** The bar with the buttons and where the steps begin. The steps themselves are wider with three, so their names may
     *  need fewer lines: from there on, a leave type is compared with itself. */
    const upToTheSteps = ({ step: _step, steps, ...rest }: ReturnType<typeof frame>) => ({ ...rest, steps: steps.split(' ').slice(0, 3) });
    await mount('leaveTypes', [width, height]);
    const four = frame();
    expect(four.step).toHaveLength(4);
    cleanup();
    for (const [steps, type, replacement] of [
      [STEPS.filter((s) => s !== 'entitlementTables'), identity(), { follows: false, tables: [] }],
      [STEPS.filter((s) => s !== 'entitlementTables'), identity({ noBalance: true }), null],
    ] as const) {
      edge.replacement = replacement;
      let first: unknown = null;
      for (const step of steps) {
        await mount(step, [width, height], { type });
        const now = frame(), places = { ...now, cards: cards(width) };
        expect(now.step, step).toHaveLength(steps.length);
        first ??= places;
        expect(places, `${steps.length} steps, ${step}`).toEqual(first);
        expect(upToTheSteps(now), `${steps.length} steps, ${step}`).toEqual(upToTheSteps(four));
        cleanup();
      }
      edge.replacement = null;
    }
  }, 60_000);
});

describe('10581fd1 revision 4 · Back to Leave Settings on a phone', () => {
  const cases = SIZES.flatMap((size) => (['atelier', 'classic', 'monolith'] as const).map((theme) => [size[0], theme, size] as const));
  it.each(cases)('at %i pixels, %s: its words where there is room for them, its arrow alone on a phone, its name always, in the six languages', async (width, theme, size) => {
    for (const locale of Object.keys(RAW) as Locale[]) {
      await mount('leavePolicy', size, { locale, theme });
      const { back, discard } = buttons(locale);
      const [arrow, name] = [...back.children] as HTMLElement[];
      expect(arrow!.textContent).toBe('←');
      expect(arrow!.getAttribute('aria-hidden')).toBe('true');
      expect(name!.textContent, locale).toBe(RAW[locale].leaveSettingsHub.back);
      const arrowBox = arrow!.getBoundingClientRect(), nameBox = name!.getBoundingClientRect(), box = back.getBoundingClientRect();
      expect(arrowBox.width, `${locale}: the arrow is drawn`).toBeGreaterThan(5);
      if (width < 640) {
        expect(nameBox.width, `${locale}: the arrow alone`).toBeLessThanOrEqual(1);
        expect([box.width, box.height].map(half), `${locale}: room for a finger`).toEqual([44, 44]);
        expect(Math.abs((arrowBox.left + arrowBox.right) / 2 - (box.left + box.right) / 2), `${locale}: in the middle`).toBeLessThanOrEqual(1);
      } else if (width >= 1280 || theme !== 'monolith') {
        // Monolith's side menu stays open, so its page is narrower at 768 pixels.
        expect(nameBox.width, `${locale}: with its words`).toBeGreaterThan(40);
        expect(nameBox.right, `${locale}: inside the button`).toBeLessThanOrEqual(box.right + 0.5);
      }
      expect(box.right, locale).toBeLessThan(discard.getBoundingClientRect().left);
      expect(runsOver(), locale).toEqual([]);
      cleanup();
    }
  }, 60_000);
});

/** WebKit counts the words of a choice that is longer than its list as part of the page, which then slides sideways. */
describe('10581fd1 · no choice in a list makes the page wider', () => {
  const cases = ([[375, 812, 'atelier'], [768, 1024, 'atelier'], [1024, 768, 'monolith']] as const)
    .flatMap(([width, height, theme]) => (Object.keys(RAW) as Locale[]).map((locale) => [width, locale, theme, height] as const));
  it.each(cases)('at %i pixels, %s, %s: every choice of every list', async (width, locale, theme, height) => {
    let choices = 0;
    const wider: string[] = [];
    for (const step of SAVING) {
      await mount(step, [width, height], { locale, theme });
      for (const list of [...screen.getByTestId('main').querySelectorAll('select')].filter(seen)) {
        const shown = list.selectedIndex;
        for (let i = 0; i < list.options.length; i++) {
          list.selectedIndex = i;
          choices++;
          for (const el of [screen.getByTestId('main'), body()!, document.documentElement]) {
            const by = el.scrollWidth - el.clientWidth;
            if (by > 0) wider.push(`${step}, ${list.name || list.id}, "${list.options[i]!.text}": ${el.dataset.testid ?? 'the document'} by ${by}`);
          }
        }
        list.selectedIndex = shown;
      }
      cleanup();
    }
    expect(choices, 'lists were found').toBeGreaterThan(5);
    expect(wider).toEqual([]);
  }, 60_000);
});

const field = <T extends HTMLElement>(selector: string) => [...body()!.querySelectorAll<T>(selector)].find(seen)!;
/** The setting each step's test changes: what is stored, then two other values. */
const SETTING: Partial<Record<Step, { selector: string; values: [string, string, string] }>> = {
  leaveTypes: { selector: 'input[name="name"]:not([type="hidden"])', values: ['Annual Leave', 'Fictional Renamed Leave', 'Fictional Third Name'] },
  // d5444f97 — Allow Unpaid Leave: it opens its pay item under it.
  leavePolicy: { selector: '[data-testid="policy-unpaid-leave"] input[type="checkbox"]', values: ['off', 'on', 'off'] },
  leaveApplicationRules: { selector: 'input[name="minAdvanceDays"]', values: ['', '7', '9'] },
};
const shows = (step: Step) => {
  const el = field<HTMLInputElement>(SETTING[step]!.selector);
  return el.type === 'checkbox' ? (el.checked ? 'on' : 'off') : el.value;
};
/** Changes it as HR does, without the page scrolling to it. */
async function change(step: Step, value: string) {
  const el = field<HTMLInputElement>(SETTING[step]!.selector);
  act(() => {
    el.focus({ preventScroll: true });
    if (el.type === 'checkbox') el.click();
    else fireEvent.change(el, { target: { value } });
  });
  await settle();
  expect(shows(step)).toBe(value);
}
const press = async (el: Element) => { act(() => (el as HTMLElement).click()); await settle(); };
/** Save, and "Save changes?" where the change asks it. */
async function save() {
  await waitFor(() => expect((buttons().save as HTMLButtonElement).disabled).toBe(false));
  await press(buttons().save);
  const dialog = screen.queryByRole('alertdialog');
  if (dialog) await press(within(dialog).getByRole('button', { name: en.admin.leave.saveConfirmConfirm }));
}
const LONG = 'Fictional refusal: two of the settings on this tab do not go together, and the message that says so is so long that it cannot stand on two lines of the bar, whatever the width of the window, so it scrolls in its place.';

describe('10581fd1 · nothing moves while HR works on a step', () => {
  const cases = SIZES.flatMap((size) => SAVING.map((step) => [step, size[0], size] as const));
  it.each(cases)('%s at %i pixels: changed, refused, saved, discarded', async (step, _width, size) => {
    let answer: Awaited<ReturnType<SaveLeaveTypeTab>> = { ok: false, errors: [{ index: -1, error: LONG }] };
    let finish: (() => void) | null = null;
    const saveTab = vi.fn<SaveLeaveTypeTab>(() => new Promise((done) => { finish = () => done(answer); }));
    await mount(step, size, { saveTab });
    const said = screen.getByTestId('tab-save-says');
    const places = () => ({ ...frame(), field: at(firstField()), scrolled: [body()!.scrollTop, screen.getByTestId('main').scrollTop] });
    const start = places();

    const [stored, typed, third] = SETTING[step]!.values;
    expect(shows(step)).toBe(stored);
    await change(step, typed);
    expect(said.textContent).toContain('1 card changed');
    expect(places(), 'changed').toEqual(start);

    await save();
    await waitFor(() => expect(finish).not.toBeNull());
    expect(buttons().save.getAttribute('aria-busy')).toBe('true');
    expect(buttons().save.querySelector('.action-spinner')!.getBoundingClientRect().width, 'measured with its spinner').toBeGreaterThan(5);
    expect(places(), 'saving').toEqual(start);
    await act(async () => { finish!(); });
    await settle();
    expect(within(said).getByRole('alert')).toHaveTextContent(LONG);
    expect(places(), 'refused').toEqual(start);
    expect(shows(step), 'what HR entered is still there').toBe(typed);
    // The whole message can be read: it scrolls in its place.
    const message = within(said).getByRole('alert').getBoundingClientRect();
    if (message.height > said.clientHeight) expect(said.scrollHeight).toBeGreaterThan(said.clientHeight);

    answer = { ok: true, saved: 1 };
    finish = null;
    await save();
    await waitFor(() => expect(finish).not.toBeNull());
    await act(async () => { finish!(); });
    await settle();
    expect(within(said).getByRole('status')).toHaveTextContent(en.admin.leaveConfigTypes.saveBar.saved);
    expect(places(), 'saved').toEqual(start);
    expect(saveTab).toHaveBeenCalledTimes(2);

    // Discard Changes shows what is stored again, and the page stays scrolled to where it was.
    await change(step, third);
    const scroller = size[0] < 640 ? screen.getByTestId('main') : body()!;
    scroller.scrollTop = 40;
    await settle();
    const before = { ...places(), scrolledTo: scroller.scrollTop };
    if (size[0] < 640) expect(before.scrolledTo, 'a phone scrolls the page').toBe(40);
    await press(buttons().discard);
    await press(within(screen.getByRole('alertdialog')).getByRole('button', { name: en.admin.leave.discardChanges }));
    expect(shows(step), 'discarded').toBe(stored);
    expect({ ...places(), scrolledTo: (size[0] < 640 ? screen.getByTestId('main') : body()!).scrollTop }, 'discarded').toEqual(before);
    expect(screen.getByTestId('tab-save-says').textContent).toBe('');
    expect([buttons().discard, buttons().save].map((el) => (el as HTMLButtonElement).disabled)).toEqual([true, true]);
  }, 60_000);

  it.each([[768, 700], [375, 700]] as const)('at %i by %i pixels: a card the server refuses is brought into view only when it is out of it', async (width, height) => {
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: false, errors: input.cards.map((_, index) => ({ index, error: 'Fictional refusal of this card.' })) }));
    await mount('leavePolicy', [width, height], { saveTab });
    const scroller = width < 640 ? screen.getByTestId('main') : body()!;
    const setting = SETTING.leavePolicy!;
    const card = field(setting.selector).closest('form')!;
    /** From the bottom of the bar to the bottom of the part that scrolls. */
    const inView = () => {
      const { top, bottom } = card.getBoundingClientRect();
      const end = scroller.getBoundingClientRect().bottom;
      const from = Math.max(scroller.getBoundingClientRect().top, bar().getBoundingClientRect().bottom);
      return top >= from - 0.5 && bottom <= end + 0.5;
    };
    await change('leavePolicy', setting.values[1]);
    expect(inView(), 'the card is far down the page').toBe(false);
    expect(scroller.scrollTop).toBe(0);
    const still = frame();

    await save();
    await waitFor(() => expect(inView()).toBe(true));
    await settle();
    expect(inView()).toBe(true);
    const said = within(card).getByRole('alert');
    expect(said).toHaveTextContent('Fictional refusal of this card.');
    expect(said.getBoundingClientRect().bottom, 'its message is on the screen').toBeLessThanOrEqual(scroller.getBoundingClientRect().bottom + 0.5);
    if (width >= 640) expect(frame(), 'only the cards scrolled').toEqual(still);

    // A little further up or down, still on the screen: the next refusal leaves the page where HR has put it.
    const to = scroller.scrollTop - 24;
    expect(to, 'non-vacuous').toBeGreaterThan(0);
    scroller.scrollTop = to;
    await settle();
    expect(inView()).toBe(true);
    const here = scroller.scrollTop;
    await save();
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((done) => setTimeout(done, 400)); });
    expect(scroller.scrollTop).toBe(here);
    expect(shows('leavePolicy')).toBe(setting.values[1]);
  }, 60_000);
});

/** The approved pictures (r1-1-workspace, r1-2-buttons) as the build draws them, for the person who compares them. */
describe('10581fd1 · pictures', () => {
  const pictures = [
    ...STEPS.map((step) => [step, 1280, 'en', false, 'atelier'] as const),
    ['leavePolicy', 1280, 'en', true, 'atelier'] as const,
    ['leaveTypes', 1280, 'ta', false, 'atelier'] as const,
    ['leaveTypes', 768, 'en', false, 'atelier'] as const,
    ['leaveTypes', 375, 'en', false, 'atelier'] as const,
    ['entitlementTables', 375, 'ta', false, 'atelier'] as const,
    ['leavePolicy', 768, 'ta', false, 'monolith'] as const,
    ['leaveTypes', 768, 'en', false, 'monolith'] as const,
  ];
  it.each(pictures)('%s at %i pixels, %s, dark %s, %s', async (step, width, locale, dark, theme) => {
    if (dark) document.documentElement.classList.add('dark');
    await mount(step, SIZES.find(([w]) => w === width)!, { locale, theme, type: identity({ completedSteps: { ...LEAST, policy: true } }) });
    expect(runsOver()).toEqual([]);
    // One browser prints them.
    if (server.browser !== 'chromium') return;
    if (VIEW[step] && locale === 'en' && !dark) await change(step, SETTING[step]!.values[1]);
    const file = `10581fd1-${step}-${width}-${locale}${dark ? '-dark' : ''}${theme === 'atelier' ? '' : `-${theme}`}`;
    const image = await page.screenshot({ element: screen.getByTestId('main'), path: `../.vitest-attachments/${file}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(5_000);
    console.info('LEAVE_CONFIG_WORKSPACE ' + JSON.stringify({ name: file, png: image.base64 }));
  });
});
