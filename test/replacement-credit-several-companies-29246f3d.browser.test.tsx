/**
 * Board 29246f3d stage 2, plan point 5: THE PAGE FOR SEVERAL COMPANIES HOLDS STILL, measured in a real engine (jsdom computes no
 * layout) at desktop and phone width: opening the company list, ticking in it, changing a value, choosing a unit, a refusal and
 * a save move no box, list, heading or button by more than half a pixel. On a phone nothing is wider than the screen, in six
 * languages, and the open company list stays inside the window.
 * Pictures go to .vitest-attachments (the browser artifact). Names are examples only.
 */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/leave-credit/rules',
  useSearchParams: () => new URLSearchParams(),
}));
const actions = vi.hoisted(() => ({ saveReplacementCreditCompaniesAction: vi.fn(), setReplacementCreditInUseAction: vi.fn(), listReplacementCreditHistoryAction: vi.fn() }));
vi.mock('../app/admin/leave-config/leave-credit/rules/actions', () => actions);

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ReplacementCreditSeveralCompanies } from '../app/admin/leave-config/leave-credit/rules/several-companies';
import type { ReplacementCreditSettings } from '../lib/replacement-credit-settings';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const words = en.admin.replacementCreditConfig;
const SETTINGS: ReplacementCreditSettings = {
  accrualBasis: 'hours_worked', extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0,
  allowFirstScheduleEligible: false, expiryBasis: 'approval_date', expiryUnit: 'months', expiryDays: 90, expiryMonths: 3, expiryFixedDay: null, expiryFixedMonth: null, onExpiry: 'lapse',
  employeeRequestEnabled: true,
};
const COMPANIES = ([
  ['c1', 'Cendana Holdings Sdn Bhd', {}],
  ['c2', 'Meranti Retail Sdn Bhd', { extendedFullDayMinutes: 450, extendedBreakMinutes: 60, extendedHoursEnabled: false, expiryUnit: 'days', expiryDays: 60, onExpiry: 'convert_to_pay' }],
  ['c3', 'Seraya Engineering Sdn Bhd', { extendedHalfDayMinutes: 420, expiryUnit: 'fixed_date', expiryFixedDay: 31, expiryFixedMonth: 12, employeeRequestEnabled: false }],
] as [string, string, Partial<ReplacementCreditSettings>][]).map(([id, name, over]) => ({ id, name, version: 'v1', settings: { ...SETTINGS, ...over } }));
const OFF = [{ id: 'n1', name: 'Jati Foods Sdn Bhd', requestsOn: true }];

const tree = (locale: Locale, node: ReactNode) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
    {/* The app shell's own rule: the window never scrolls, the page area does. */}
    <main data-testid="main" className="h-dvh overflow-y-auto" style={{ boxSizing: 'border-box', padding: '16px' }}>{node}</main>
  </NextIntlClientProvider>
);
async function open(width: 375 | 1360, locale: Locale = 'en') {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(tree(locale, (
    <ReplacementCreditSeveralCompanies
      title="Replacement Credit Configuration" description="" map={null}
      companies={[...COMPANIES.map((c) => ({ id: c.id, name: c.name, inUse: true })), { id: 'n1', name: OFF[0].name, inUse: false }]} inUse={COMPANIES} notInUse={OFF}
    />
  )));
  // Every section open: everything HR can see is measured.
  for (const section of ['expiry', 'requests']) fireEvent.click(within(screen.getByTestId(`replacement-credit-section-${section}`)).getAllByRole('button')[0]);
  await settled();
  return screen.getByTestId('main');
}
async function settled() {
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
}
/** Part of a pinned strip (the page's header, the bar with Save): it stays with the window while the page scrolls under it. */
function pinned(el: HTMLElement, root: HTMLElement) {
  for (let at: HTMLElement | null = el; at; at = at.parentElement) {
    if (getComputedStyle(at).position === 'sticky') return true;
    if (at === root) return false;
  }
  return false;
}
/** Where everything HR can press or read as a heading is, against the top of the page's own content, or against the window for
 *  a pinned strip: a refusal scrolls to the box that is wrong. The place beside the expiry unit changes from a number to a date,
 *  so its boxes are measured as the place itself. */
function positions() {
  const root = screen.getByTestId('replacement-credit-configuration');
  const top = root.getBoundingClientRect().top;
  const out: Record<string, string> = {};
  for (const el of root.querySelectorAll<HTMLElement>('h1, h2, select, input, form button, [data-testid]')) {
    const name = el.getAttribute('name') ?? '';
    if (/^expiry(Days|Months|Fixed)/.test(name) || el.id.endsWith('-no-unit') || el.closest('[data-testid="replacement-credit-note"]')) continue;
    if (el.closest('[data-testid="replacement-credit-company"]') && !el.matches('[data-testid="replacement-credit-company"], [aria-expanded]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const key = `${el.tagName} ${name || el.dataset.testid || el.textContent?.slice(0, 30)}`;
    out[key] = [r.left, pinned(el, root) ? r.top : r.top - top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(',');
  }
  return out;
}
const moved = (before: Record<string, string>, after: Record<string, string>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => before[k] !== after[k]).map((k) => `${k}: ${before[k]} -> ${after[k]}`);
const box = (name: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>(`form [name="${name}"]`)!;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const list = () => within(screen.getByTestId('replacement-credit-company'));
const bar = () => within(screen.getByTestId('replacement-credit-bar'));

beforeEach(() => {
  actions.saveReplacementCreditCompaniesAction.mockImplementation(async (input: { versions: { companyId: string }[] }) => ({ ok: true, versions: input.versions.map(({ companyId }) => ({ companyId, version: 'v2' })), warning: null }));
});
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

describe.each([1360, 375] as const)('at %i pixels', (width) => {
  it('the company list, a changed value, another unit, a refusal and a save move nothing', async () => {
    await open(width);
    const before = positions();
    expect(Object.keys(before).length, 'non-vacuous').toBeGreaterThan(18);
    const still = async (what: string, act_: () => unknown) => {
      await act(async () => { await act_(); });
      await settled();
      expect(moved(before, positions()), what).toEqual([]);
    };

    await still('the list opens', () => fireEvent.click(list().getAllByRole('button')[0]));
    const panel = list().getByRole('button', { name: words.companyShow }).getBoundingClientRect();
    expect([panel.left >= 0, panel.right <= window.innerWidth, panel.bottom <= window.innerHeight]).toEqual([true, true, true]);
    await page.screenshot({ path: `../.vitest-attachments/replacement-credit-several-list-${width}.png` });
    await still('a tick', () => fireEvent.click(list().getByRole('checkbox', { name: /Meranti/ })));
    await still('the list closes', () => fireEvent.mouseDown(document.body));

    await page.screenshot({ path: `../.vitest-attachments/replacement-credit-several-${width}.png` });
    await still('a number', () => type('extendedBreakMinutes', '0.25'));
    await still('a switch', () => type('extendedHoursEnabled', 'on'));
    await still('a choice', () => type('onExpiry', 'lapse'));
    for (const unit of ['days', 'months', 'fixed_date', 'days']) await still(`the unit ${unit}`, () => type('expiryUnit', unit));
    // The number of days is not given, so Save is refused.
    await still('a refusal', () => fireEvent.click(bar().getByRole('button', { name: /^Save in/ })));
    expect(screen.getByTestId('replacement-credit-note').textContent).toBe(words.errorCheckBoxes);
    await still('the number of days', () => type('expiryDays', '30'));
    await still('the confirmation', () => fireEvent.click(bar().getByRole('button', { name: /^Save in/ })));
    const dialog = screen.getByRole('alertdialog');
    const d = dialog.getBoundingClientRect();
    expect([d.top >= 0, d.bottom <= window.innerHeight, dialog.scrollWidth <= dialog.clientWidth]).toEqual([true, true, true]);
    await page.screenshot({ path: `../.vitest-attachments/replacement-credit-several-confirm-${width}.png` });
    await still('the save', () => fireEvent.click(within(dialog).getByRole('button', { name: words.save })));
    expect(screen.getByTestId('replacement-credit-status').textContent).toBe(words.saved);
  });
});

it.each(LOCALES)('%s: on a phone nothing is wider than the screen, and "Different" does not cover the unit', async (locale) => {
  const main = await open(375, locale);
  expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  const root = screen.getByTestId('replacement-credit-configuration').getBoundingClientRect();
  const over = [...document.querySelectorAll('form *')].filter((el) => el.getBoundingClientRect().right > root.right + 0.5 && !el.closest('.truncate')).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`);
  expect(over).toEqual([]);
  const name = 'extendedFullDayMinutes';
  const [chip, unit] = ['different', 'unit'].map((part) => document.getElementById(`${box(name).id}-${part}`)!.getBoundingClientRect());
  expect(chip.width).toBeGreaterThan(20);
  expect(chip.right).toBeLessThanOrEqual(unit.left);
});

it.each(LOCALES)('%s: on a desktop, in four columns, "Different" does not cover the unit', async (locale) => {
  await open(1360, locale);
  for (const name of ['extendedHalfDayMinutes', 'extendedFullDayMinutes', 'extendedBreakMinutes']) {
    const [chip, unit] = ['different', 'unit'].map((part) => document.getElementById(`${box(name).id}-${part}`)!.getBoundingClientRect());
    expect(chip.right, name).toBeLessThanOrEqual(unit.left);
  }
});
