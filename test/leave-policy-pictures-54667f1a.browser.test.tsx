/**
 * Board 54667f1a (owner-approved plan, mock-ups 1 and 2) — LEAVE POLICY AND APPLICATION RULES as a real engine draws them, at
 * 1280, 768 and 375 pixels, in six languages:
 *   · nothing runs over the edge of the screen or out of its card, with every folded rule open as well;
 *   · Application Limits comes first and as wide as the page, with the three limits side by side on a desktop and one under the
 *     other on a phone, and the table under them; Minimum Advance Notice holds the Emergency Leave box; Leave Duration Calculation
 *     holds the two half-day shift settings;
 *   · on Leave Policy the four cards of the mock-up stand two by two on a desktop and in one column on a phone;
 *   · the pictures of both steps are printed once (Chromium's), in English and Tamil, for whoever compares them with the mock-ups.
 * That nothing moves while a minimum is typed is in test/leave-policy-holds-still-4a310717.browser.test.tsx. Fictional only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, server } from 'vitest/browser';
import { cleanup, render, screen } from '@testing-library/react';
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
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { nothingChanges, workflowField } from './helpers/approval-workflow-field';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 768, 375] as const;
type Width = (typeof WIDTHS)[number];
type View = 'policy' | 'application';
const noop = () => {};

async function mount(width: Width, locale: Locale, view: View) {
  await page.viewport(width, 1000);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a tablet and a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 1280 ? 1032 : width, padding: width === 375 ? '16px' : '16px 32px', background: 'var(--background, #f5f6f8)' }}>
        <LeaveTypeTabs
          type={replacementLeaveType({
            id: '0aaaaaaa-0000-4000-8000-000054667f1a', name: 'Fictional Family Leave', code: 'FAMILY_FIC', role: null, yearCycleOverride: 'c2c',
            counting: 'working_days', minDaysPerApplication: 0.5, keptDurations: null, maxConsecutiveDays: 10, offersEmergencyLeave: true,
            minAdvanceDays: 5, minAdvanceDayType: 'working_days',
          })}
          sweep={{ leaveTypeName: 'Fictional Family Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          approvalWorkflow={workflowField()}
          checkWorkflowAction={nothingChanges}
          view={view}
          updateTypeAction={noop}
          setTypeRulesAction={noop}
          saveTabAction={async (input) => ({ ok: true, saved: input.cards.length })}
          halfDayCompanies={[{ id: 'c-1', name: 'Fictional Alpha Sdn Bhd', on: true }, { id: 'c-2', name: 'Fictional Beta Sdn Bhd', on: false }]}
          saveHalfDayCompaniesAction={async () => ({ ok: true })}
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  window.scrollTo(0, 0);
  return screen.getByTestId('main');
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 40) ?? ''}`;
const at = (el: Element) => el.getBoundingClientRect();
const overruns = (inside: Element) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && at(el).width > 0 && at(el).right > at(inside).right + 0.5).map(nameOf);
const card = (testId: string) => screen.getByTestId(testId);
/** Two cards on one line, or one under the other. */
const beside = (a: Element, b: Element) => Math.abs(at(a).top - at(b).top) <= 1 && at(a).right <= at(b).left;
const under = (a: Element, b: Element) => at(b).top >= at(a).bottom;

const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

describe('54667f1a · Application Rules', () => {
  it.each(cases)('%s at %i pixels: the limits first, the table under them, and nothing runs over', async (locale, width) => {
    const main = await mount(width, locale, 'application');
    const limits = card('step1-application-limits'), notice = card('step1-minimum-notice'), duration = card('step1-duration-calculation');
    const table = limits.querySelector('table')!;
    const fields = ['minDaysPerApplication', 'maxConsecutiveDays', 'maxDaysPerLeaveYear'].map((name) => limits.querySelector(`input[name="${name}"]`)!);
    for (const field of fields) expect(at(field).bottom, 'the table is under the limits').toBeLessThanOrEqual(at(table).top);
    if (width === 1280) expect([beside(fields[0]!, fields[1]!), beside(fields[1]!, fields[2]!)], 'side by side').toEqual([true, true]);
    if (width === 375) expect([under(fields[0]!, fields[1]!), under(fields[1]!, fields[2]!)], 'one under the other').toEqual([true, true]);
    for (const later of [notice, duration]) expect(under(limits, later), 'the limits come first').toBe(true);
    // As wide as the two columns of cards together.
    expect(at(limits).left).toBeLessThanOrEqual(Math.min(at(notice).left, at(duration).left) + 0.5);
    if (width === 1280) expect(at(limits).width).toBeGreaterThan(at(notice).width * 1.5);
    // One marked row, of the figure in the field, and its words readable: no cell is cut off.
    const rows = [...table.querySelectorAll<HTMLElement>('[data-minimum-row]')];
    expect(rows.filter((row) => row.getAttribute('aria-current') === 'true').map((row) => row.dataset.minimumRow)).toEqual(['half']);
    // Every word has room in its own column: measured without the break inside a word, which is there for larger letters only.
    table.style.overflowWrap = 'normal';
    const tooWide = [...table.querySelectorAll<HTMLElement>('th,td')].map((cell) => [nameOf(cell), cell.scrollWidth - cell.clientWidth] as const).filter(([, by]) => by > 1);
    expect(tooWide).toEqual([]);
    table.style.overflowWrap = '';
    expect(notice.querySelector('input[type="checkbox"][name="offerEmergencyLeave"]')).toBeTruthy();
    for (const testId of ['half-shift-deduction', 'half-day-companies']) expect(duration.contains(card(testId)), testId).toBe(true);
    for (const inside of [main, limits, notice, duration]) expect(overruns(inside)).toEqual([]);
    for (const fold of main.querySelectorAll('details')) fold.open = true;
    expect(overruns(main), 'every rule open').toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
  });
});

describe('54667f1a · Leave Policy', () => {
  it.each(cases)('%s at %i pixels: the cards of the mock-up, and nothing runs over', async (locale, width) => {
    const main = await mount(width, locale, 'policy');
    const cycle = card('step1-leave-cycle'), negative = card('policy-negative-balance'), unpaid = card('policy-unpaid-leave');
    expect(screen.queryByTestId('policy-balance-source')).toBeNull();
    if (width === 1280) expect(beside(negative, unpaid)).toBe(true);
    if (width === 375) expect(under(negative, unpaid)).toBe(true);
    for (const later of [negative, unpaid]) expect(under(cycle, later)).toBe(true);
    for (const inside of [main, cycle, negative, unpaid]) expect(overruns(inside)).toEqual([]);
    for (const fold of main.querySelectorAll('details')) fold.open = true;
    expect(overruns(main), 'every rule open').toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
  });
});

/** The test window is drawn smaller when it is taller than the real one, so a long step is printed as screens of the real one's
 *  height, from the top: `-1`, `-2`, … */
const SCREEN = 720;
async function picture(name: string, width: Width, main: HTMLElement) {
  await page.viewport(width, SCREEN);
  window.scrollTo(0, 0);
  const clip = main.parentElement!, tall = Math.ceil(at(main).height), screens = Math.ceil(tall / SCREEN);
  Object.assign(clip.style, { width: `${at(main).width}px`, height: `${Math.min(tall, SCREEN)}px`, overflow: 'hidden' });
  for (let i = 0; i < screens; i++) {
    main.style.marginTop = `${-i * SCREEN}px`;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const file = screens > 1 ? `${name}-${i + 1}` : name;
    const image = await page.screenshot({ element: clip, path: `../.vitest-attachments/${file}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(1_000);
    console.info('LEAVE_POLICY_STEPS ' + JSON.stringify({ name: file, png: image.base64 }));
  }
}
/** Both steps as they open, without the Save bar: it belongs to the frame around them, which 10581fd1 draws and pictures. */
describe('the pictures', () => {
  it.each(WIDTHS.flatMap((width) => (['en', 'ta'] as const).flatMap((locale) => (['application', 'policy'] as const).map((view) => [width, locale, view] as const))))(
    'at %i px, %s, %s', async (width, locale, view) => {
      const main = await mount(width, locale, view);
      const bar = main.querySelector<HTMLElement>('[data-testid="tab-save-bar"]')!;
      expect(bar).toBeTruthy();
      if (server.browser !== 'chromium') return;
      bar.style.visibility = 'hidden';
      await picture(`54667f1a-${view}-${width}-${locale}`, width, main);
    });
});
