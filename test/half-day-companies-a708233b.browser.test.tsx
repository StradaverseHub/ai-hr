/**
 * Board a708233b: the company line of Leave Duration Calculation (54667f1a: it stood in Allowed Durations), its Change dialog
 * and Leave Settings, MEASURED in a real engine (jsdom computes no layout) at 1360 and 375 pixels:
 *   · the line stands under the box of the leave type, inside the card, in every language;
 *   · with many companies the dialog fits the screen and its list scrolls by itself; on a desktop Save and Cancel are in view;
 *   · nothing in the dialog moves while companies are ticked, searched for or cleared, or while it saves, and nothing runs over
 *     an edge;
 *   · saving from the dialog moves nothing in the card;
 *   · Leave Settings has ten cards, and neither Company Rules nor Special Setting is one of them;
 *   · the pictures are printed once, to be compared with the approved ones.
 * What is sent and stored is in test/half-day-companies-a708233b.dom.test.tsx and test/half-day-companies-scope-a708233b.test.ts.
 * Fictional values only.
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const server = vi.hoisted(() => ({ locale: 'en', messages: null as unknown }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
  redirect: () => { throw new Error('redirect'); },
  notFound: () => { throw new Error('not found'); },
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => server.locale,
  getTranslations: async (namespace?: string) => createTranslator({ locale: server.locale, messages: server.messages, namespace } as never),
}));
// Leave Settings: who may open each card is decided by the real lists in test/leave-settings-hub.test.ts. Here the page is
// drawn for an administrator who may open them all.
vi.mock('../lib/authz', () => ({ requireAdmin: async () => ({ tenantId: 'fixture', userId: 'fixture', roles: ['hr_admin'] }) }));
vi.mock('../lib/permissions', () => ({ SCREENS: [{ guard: 'requireAdmin', routes: { includes: () => true } }], rolesForGuard: () => new Set(['hr_admin']) }));
vi.mock('../lib/nav-entitlements', () => ({ visibleModuleCodes: () => null }));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import LeaveSettingsPage from '../app/admin/leave-config/settings/page';
import type { HalfDayCompany, SaveHalfDayCompanies } from '../app/admin/leave-config/types/half-day-companies';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1360, 375] as const;
type Width = (typeof WIDTHS)[number];
/** A desktop, and a small phone held upright. */
const HEIGHT = { 1360: 900, 375: 667 } as const;
const noop = () => {};

const TRADES = ['Trading', 'Logistics', 'Foods', 'Retail', 'Holdings', 'Engineering'];
/** Sixty companies, A to Z, one of them with a name longer than a phone is wide. */
const MANY = Array.from({ length: 60 }, (_, i) =>
  `Fictional ${String.fromCharCode(65 + Math.floor(i / 6))}${'aeiouy'[i % 6]}ra ${TRADES[i % 6]} ${i === 3 ? 'and Household Appliances Distribution (Northern Region) ' : ''}Sdn Bhd`);
const companies = (on: number): HalfDayCompany[] => MANY.map((name, i) => ({ id: `c-${i}`, name, on: i < on }));

function Shell({ width, locale, children }: { width: Width; locale: Locale; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1096, padding: width === 375 ? '16px' : '24px 32px' }}>{children}</main>
    </NextIntlClientProvider>
  );
}
async function stage(width: Width) {
  await page.viewport(width, HEIGHT[width]);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
}
const settle = (ms = 20) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
/** Nothing is still turning or fading: the arrow of a fold turns for a moment after it opens. */
const still = (inside: Element) => act(async () => { await Promise.allSettled(inside.getAnimations({ subtree: true }).map((a) => a.finished)); });

async function mountCard(width: Width, locale: Locale, on: number, save: SaveHalfDayCompanies = async () => ({ ok: true })) {
  await stage(width);
  render(
    <Shell width={width} locale={locale}>
      <LeaveTypeTabs
        type={replacementLeaveType({
          id: '0aaaaaaa-0000-4000-8000-0000a708233b', name: 'Fictional Study Leave', code: 'STUDY_FIC', role: null, yearCycleOverride: 'c2c',
          counting: 'working_days',
        })}
        sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        view="application"
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={async (input) => ({ ok: true, saved: input.cards.length })}
        halfDayCompanies={companies(on)}
        saveHalfDayCompaniesAction={save}
      />
    </Shell>,
  );
  await document.fonts.ready;
  const card = screen.getByTestId('step1-duration-calculation');
  expect(card.closest('details'), 'open, not a fold').toBeNull();
  await settle(5);
  await still(card);
  return { main: screen.getByTestId('main'), card };
}
async function openDialog() {
  await act(async () => { screen.getByTestId('half-day-companies-change').click(); });
  const dialog = await screen.findByTestId('half-day-companies-dialog');
  await settle();
  return dialog;
}

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('data-testid') ?? el.getAttribute('name') ?? el.textContent?.trim().slice(0, 30) ?? ''}`;
const half = (n: number) => Math.round(n * 2) / 2;
/** Where each of these stands and how large it is, from the corner of `inside`; a hidden input has no place. */
const places = (inside: Element, wanted: string) => {
  const from = inside.getBoundingClientRect();
  return [...inside.querySelectorAll(wanted)].filter((el) => el.getClientRects().length > 0).map((el) => {
    const r = el.getBoundingClientRect();
    return `${nameOf(el)}: ${[r.left - from.left, r.top - from.top, r.width, r.height].map(half).join(' ')}`;
  });
};
const overruns = (inside: HTMLElement) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > inside.getBoundingClientRect().right + 0.5).map(nameOf);
/** What must hold still in the dialog: everything but the rows of the list, which are what is searched. */
const FRAME = 'h2,input[type="search"],[data-testid="half-day-companies-list"],form>p,button';

const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

describe('a708233b · the line in Leave Duration Calculation', () => {
  it.each(cases)('%s at %i pixels: under the box, inside the card, with none on and with some on', async (locale, width) => {
    for (const on of [0, 12]) {
      const { main, card } = await mountCard(width, locale, on);
      const box = card.querySelector<HTMLInputElement>('input[name="halfShiftFullDeduction"]')!;
      const help = document.getElementById(box.getAttribute('aria-describedby')!)!;
      const line = screen.getByTestId('half-day-companies');
      const at = (el: Element) => el.getBoundingClientRect();
      expect(at(line).top).toBeGreaterThanOrEqual(at(help).bottom);
      expect(at(line).left).toBeGreaterThanOrEqual(at(card).left);
      expect(at(line).bottom).toBeLessThanOrEqual(at(card).bottom + 0.5);
      // The state under the name, the button on a line of its own under both, as approved.
      const words = screen.getByTestId('half-day-companies-state');
      const change = screen.getByTestId('half-day-companies-change');
      expect(at(change).top).toBeGreaterThanOrEqual(at(words).bottom);
      expect(Math.abs(at(change).left - at(words).left)).toBeLessThanOrEqual(1);
      expect(overruns(main)).toEqual([]);
      expect(overruns(card)).toEqual([]);
      cleanup();
    }
  });
});

describe('a708233b · the Change dialog with sixty companies', () => {
  it.each(cases)('%s at %i pixels: fits, scrolls inside its list, and holds still', async (locale, width) => {
    let finish = () => {};
    const { main, card } = await mountCard(width, locale, 12, () => new Promise((done) => { finish = () => done({ ok: true }); }));
    const cardBefore = places(main, '[data-testid="step1-duration-calculation"] *');
    expect(cardBefore.length).toBeGreaterThan(20);
    const dialog = await openDialog();
    const at = (el: Element) => el.getBoundingClientRect();
    expect(at(dialog).left).toBeGreaterThanOrEqual(0);
    expect(at(dialog).right).toBeLessThanOrEqual(width);
    expect(at(dialog).top).toBeGreaterThanOrEqual(0);
    expect(at(dialog).bottom).toBeLessThanOrEqual(HEIGHT[width]);
    expect(overruns(dialog)).toEqual([]);
    const list = screen.getByTestId('half-day-companies-list');
    expect(within(list).getAllByRole('checkbox')).toHaveLength(60);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight * 3);
    expect(list.scrollWidth, 'no sideways scrolling').toBe(list.clientWidth);
    // Save first, then Cancel, side by side at the left edge.
    const save = screen.getByTestId('half-day-companies-save');
    const cancel = within(dialog).getByRole('button', { name: RAW[locale].admin.leave.cancel });
    expect(at(save).left).toBeLessThan(at(cancel).left);
    expect(half(at(save).top)).toBe(half(at(cancel).top));
    expect(Math.abs(at(save).left - at(list).left)).toBeLessThanOrEqual(1);
    if (width === 1360) expect(at(save).bottom, 'in view without scrolling').toBeLessThanOrEqual(HEIGHT[width]);

    const before = places(dialog, FRAME);
    const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(5); };
    await click(within(list).getAllByRole('checkbox')[20]);
    expect(places(dialog, FRAME), 'one ticked').toEqual(before);
    const search = within(dialog).getByRole('searchbox') as HTMLInputElement;
    await userEvent.fill(search, 'foods');
    await waitFor(() => expect(within(list).getAllByRole('checkbox')).toHaveLength(10));
    expect(places(dialog, FRAME), 'searching').toEqual(before);
    await userEvent.fill(search, 'no such company');
    await waitFor(() => expect(within(list).queryAllByRole('checkbox')).toHaveLength(0));
    expect(places(dialog, FRAME), 'nothing found').toEqual(before);
    await userEvent.fill(search, '');
    await waitFor(() => expect(within(list).getAllByRole('checkbox')).toHaveLength(60));
    await click(within(dialog).getByRole('button', { name: RAW[locale].admin.leave.halfDayDeductionSelectAll }));
    expect(places(dialog, FRAME), 'all ticked').toEqual(before);

    await click(within(dialog).getByRole('button', { name: RAW[locale].admin.leave.halfDayDeductionClearAll }));
    expect(places(dialog, FRAME), 'all cleared').toEqual(before);
    for (const box of within(list).getAllByRole('checkbox').slice(0, 12)) await click(box);
    expect(places(dialog, FRAME), 'back where it began').toEqual(before);
    await click(save);
    await waitFor(() => expect(save.getAttribute('aria-busy')).toBe('true'));
    expect(places(dialog, FRAME), 'while it saves').toEqual(before);
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.queryByTestId('half-day-companies-dialog')).toBeNull());
    await settle();
    await still(card);
    expect(places(main, '[data-testid="step1-duration-calculation"] *'), 'the card').toEqual(cardBefore);
    expect(overruns(card)).toEqual([]);
  });
});

async function mountSettings(width: Width, locale: Locale) {
  await stage(width);
  server.locale = locale;
  server.messages = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]);
  const drawn = await LeaveSettingsPage();
  render(<Shell width={width} locale={locale}>{drawn}</Shell>);
  await document.fonts.ready;
  await settle();
  return screen.getByTestId('main');
}
const TEN = ['Leave Configuration', 'Shared Leave Groups', 'Leave Balance Health', 'Generate Entitlement', 'Run Earned Accrual', 'Approval Workflow', 'Leave Reasons',
  'Replacement Credit Configuration', 'Import Leave History', 'Import Carry Forward'];

describe('a708233b · Leave Settings', () => {
  it.each(cases)('%s at %i pixels: ten cards, neither of the two that are gone, and nothing over the edge', async (locale, width) => {
    const main = await mountSettings(width, locale);
    const titles = [...main.querySelectorAll('h2')].map((h) => h.textContent);
    expect(titles).toHaveLength(10);
    if (locale === 'en') expect(titles).toEqual(TEN);
    const links = [...main.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toHaveLength(10);
    expect(links.filter((href) => /company-rules|special-setting/.test(href ?? ''))).toEqual([]);
    expect(overruns(main)).toEqual([]);
  });
});

/** The pictures, as the real engine draws them. */
async function picture(name: string, element?: HTMLElement) {
  const image = await page.screenshot({ ...(element ? { element } : {}), path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
  console.info('HALF_DAY_COMPANIES ' + JSON.stringify({ name, png: image.base64 }));
}
describe('the pictures', () => {
  it.each([[1360, 'en'], [375, 'en'], [1360, 'ta'], [375, 'ta']] as const)('at %i px, %s', async (width, locale) => {
    for (const [name, on] of [['card-none-on', 0], ['card-some-on', 1]] as const) {
      const { main, card } = await mountCard(width, locale, on);
      // The window as tall as the card, so that the picture is drawn at its real size, without the Save bar at its foot.
      main.querySelector<HTMLElement>('[data-testid="tab-save-bar"]')!.style.visibility = 'hidden';
      await page.viewport(width, Math.ceil(card.getBoundingClientRect().height) + 8);
      card.scrollIntoView({ block: 'start' });
      await picture(`a708233b-${name}-${width}-${locale}`, card);
      cleanup();
    }
    await mountCard(width, locale, 12);
    // The dialog over the page, as the screen shows it.
    await openDialog();
    await picture(`a708233b-dialog-many-${width}-${locale}`);
    cleanup();
    // The whole page, at the size it is read: a window as tall as ten cards on a phone would be drawn far smaller.
    await mountSettings(width, locale);
    await picture(`a708233b-leave-settings-${width}-${locale}`);
  });
});
