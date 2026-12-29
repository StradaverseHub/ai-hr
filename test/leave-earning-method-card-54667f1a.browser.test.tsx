/**
 * Board 54667f1a, part 1 — THE EARNING METHOD CARD ON OTHER LEAVE TYPES, measured in a real engine (jsdom computes no layout), at
 * 1280, 768, 390 and 375 pixels, in six languages:
 *   · the form holds still: opening the list and choosing any method move nothing above the choice, and nothing anywhere but where
 *     the warning for Medical Leave comes in, last in its box; choosing again puts the page back to half a pixel;
 *   · the focus stays on the field;
 *   · nothing runs over the edge of the screen or out of the box, with the list open and with every note;
 *   · the pictures of the approved mock-up's state are printed once, for whoever reviews the run.
 * What is said and sent is test/leave-earning-method-card-54667f1a.dom.test.tsx. Fictional names only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/policy',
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
import type { EarnedSweepFacts, LeaveTypeRules } from '../app/admin/leave-config/types/leave-type-sub-forms';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import { EARNED_METHODS } from '../lib/leave-earning';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 768, 390, 375] as const;
type Width = (typeof WIDTHS)[number];
type Look = { sweep?: Partial<EarnedSweepFacts>; rules?: LeaveTypeRules; name?: string };
const MEDICAL: Look = { name: 'Fictional Medical Leave', sweep: { annualSwitch: 'other_role', needsConfirming: true } };

const frames = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
async function mount(width: Width, locale: Locale, { sweep, rules, name = 'Fictional Study Leave' }: Look = {}) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width below it. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 1280 ? 1016 : width, padding: width < 768 ? '0 16px' : '0 32px' }}>
        <LeaveTypeTabs
          type={replacementLeaveType({ id: '0aaaaaaa-0000-4000-8000-000054667f1a', name, code: 'STUDY_FIC', role: null, yearCycleOverride: 'c2c', rules: rules ?? { accrualMethod: 'grant_on_hire_prorated' } })}
          sweep={{ leaveTypeName: name, annualSwitch: 'off', otherAnnualLeaveTypeNames: ['Fictional Yearly Leave'], earnedMethods: [...EARNED_METHODS], refusal: null, needsConfirming: false, notInUse: false, ...sweep }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          view="policy"
          updateTypeAction={() => {}}
          setTypeRulesAction={() => {}}
          saveTabAction={async (input) => ({ ok: true, saved: input.cards.length })}
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  await frames();
  return { main: screen.getByTestId('main'), box: screen.getByTestId('earning-method-box') };
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const trigger = (testId = 'earning-method-field') => screen.getByTestId(testId).querySelector<HTMLButtonElement>('[role="combobox"]')!;
const click = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await frames(); };
const choose = async (value: string, testId?: string) => {
  await click(trigger(testId));
  await act(async () => { screen.getByRole('listbox').querySelector<HTMLElement>(`[data-value="${value}"]`)!.click(); });
  await frames();
};

const half = (n: number) => Math.round(n * 2) / 2;
const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 30) ?? ''}`;
/** Every box, heading, field and button of the page that is not the warning itself, from the top left corner of the page. A
 *  heading gets its unsaved dot after its words, so its width is not asked for. */
function places(main: HTMLElement) {
  window.scrollTo(0, 0);
  const from = main.getBoundingClientRect();
  return [...main.querySelectorAll('section,details,summary,h3,h4,input:not([type="hidden"]),select,textarea,[role="combobox"],[role="switch"],button')]
    .filter((el) => !el.closest('[data-testid="earning-warning"], [role="listbox"]'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { el, what: nameOf(el), at: [r.left - from.left, r.top - from.top, /^H[34]$/.test(el.tagName) ? 0 : r.width, r.height].map(half) };
    });
}
type Place = ReturnType<typeof places>[number];
function moved(before: Place[], after: Place[]): string[] {
  if (before.length !== after.length) return [`${before.length} things on the page became ${after.length}`];
  return before.flatMap((p, i) => (p.at.some((n, k) => Math.abs(n - after[i]!.at[k]!) > 0.5) ? [`${p.what}: ${p.at.join(' ')} → ${after[i]!.at.join(' ')}`] : []));
}
const overruns = (inside: HTMLElement) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > inside.getBoundingClientRect().right + 0.5).map(nameOf);
const METHODS = ['monthly', 'daily', 'yearly', 'full'] as const;
const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

describe('54667f1a · the form holds still', () => {
  it.each(cases)('%s at %i pixels: every method and every day of credit, on Study Leave, moves nothing', async (locale, width) => {
    const { main, box } = await mount(width, locale);
    const before = places(main);
    expect(before.length).toBeGreaterThan(8);
    expect(trigger().getBoundingClientRect().width, 'the field is really drawn').toBeGreaterThan(200);
    await click(trigger());
    // Of this list: the ordinary Yes/No fields of the page have options of their own.
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(4);
    expect(moved(before, places(main)), 'the list is open').toEqual([]);
    expect(overruns(main), 'the list is open').toEqual([]);
    await click(trigger());
    for (const method of METHODS) {
      await choose(method);
      expect(document.activeElement, `${method}: the focus stays`).toBe(trigger());
      expect(moved(before, places(main)), method).toEqual([]);
      const credit = method === 'monthly' ? 'credit-on-month' : method === 'yearly' ? 'credit-on-year' : null;
      if (credit) {
        await choose('end', credit);
        expect(document.activeElement).toBe(trigger(credit));
        expect(moved(before, places(main)), `${method}, last day`).toEqual([]);
      }
      expect(overruns(box), method).toEqual([]);
      expect(overruns(main), method).toEqual([]);
    }
  });

  it.each(cases)('%s at %i pixels: on Medical Leave the warning comes in last, and only what stands under it moves', async (locale, width) => {
    const { main, box } = await mount(width, locale, MEDICAL);
    const before = places(main);
    await choose('monthly');
    const warning = screen.getByTestId('earning-warning');
    expect(document.activeElement).toBe(trigger());
    const top = warning.getBoundingClientRect().top - main.getBoundingClientRect().top;
    const now = places(main);
    // What holds the box grows with it, and the Save bar stands at the foot of the window wherever the page is.
    const counts = (i: number) => !before[i]!.el.contains(box) && !before[i]!.el.closest('[data-testid="tab-save-bar"]');
    const above = (list: Place[]) => list.filter((_, i) => counts(i) && before[i]!.at[1]! < top);
    expect(above(before).length).toBeGreaterThan(4);
    expect(moved(above(before), above(now)), 'above the warning').toEqual([]);
    // Everything in the box stands above it.
    for (const p of now.filter((q) => box.contains(q.el) && q.el !== box)) expect(p.at[1]! + p.at[3]!, p.what).toBeLessThanOrEqual(top + 0.5);
    // The rounding box of the same form stands under it and moves down as one. Beside it, on a wide screen, nothing has to move.
    const form = box.closest('form')!;
    const drops = now.flatMap((p, i) => (counts(i) && before[i]!.at[1]! >= top ? [{ own: form.contains(p.el), by: p.at[1]! - before[i]!.at[1]! }] : []));
    const own = drops.filter((d) => d.own).map((d) => d.by);
    expect(own.length, 'the rounding box').toBeGreaterThan(0);
    expect(Math.min(...own)).toBeGreaterThan(20);
    expect(Math.max(...own) - Math.min(...own), 'as one').toBeLessThanOrEqual(1);
    for (const d of drops) expect([d.by >= -0.5, d.by <= Math.max(...own) + 0.5]).toEqual([true, true]);
    expect([overruns(box), overruns(main)]).toEqual([[], []]);
    // The tick and the other method change its words' place in nothing.
    await act(async () => { warning.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    await frames();
    expect(moved(now, places(main)), 'ticked').toEqual([]);
    await choose('daily');
    expect(moved(now, places(main)), 'another method').toEqual([]);
    await choose('full');
    expect(screen.queryByTestId('earning-warning')).toBeNull();
    expect(moved(before, places(main)), 'as it was').toEqual([]);
  });

  it.each(cases)('%s at %i pixels: a method that is not in use keeps its note’s place once HR has chosen', async (locale, width) => {
    const { main } = await mount(width, locale, { rules: { accrualMethod: 'earned_monthly', accrualDay: 1 }, sweep: { notInUse: true } });
    expect(screen.getByTestId('earning-stranded')).toBeVisible();
    const before = places(main);
    expect(overruns(main)).toEqual([]);
    for (const method of METHODS) {
      await choose(method);
      expect(moved(before, places(main)), method).toEqual([]);
    }
  });
});

/** The approved picture, as the real engine draws it, and the states that have no mock-up. */
describe('the pictures', () => {
  it.each((['en', 'ta'] as const).flatMap((locale) => ([1280, 768, 375] as const).map((width) => [width, locale] as const)))('at %i px, %s', async (width, locale) => {
    const pictures: [string, Look, () => Promise<unknown>][] = [
      ['choosing', {}, () => click(trigger())],
      ['monthly', {}, () => choose('monthly')],
      ['greyed-out', { sweep: { refusal: 'balance_source' } }, () => click(trigger())],
      ['warning', MEDICAL, () => choose('monthly')],
      ['not-in-use', { rules: { accrualMethod: 'earned_monthly', accrualDay: 1 }, sweep: { notInUse: true } }, async () => {}],
    ];
    for (const [name, look, then] of pictures) {
      const { main, box } = await mount(width, locale, look);
      main.querySelector<HTMLElement>('[data-testid="tab-save-bar"]')!.style.visibility = 'hidden';
      await then();
      const list = box.querySelector('[role="listbox"]')?.getBoundingClientRect();
      if (list) box.style.paddingBottom = `${Math.max(16, Math.ceil(list.bottom - box.getBoundingClientRect().bottom) + 28)}px`;
      await page.viewport(width, Math.max(500, Math.ceil(box.getBoundingClientRect().height) + 40));
      box.scrollIntoView({ block: 'start' });
      await frames();
      const file = `54667f1a-${name}-${width}-${locale}`;
      const image = await page.screenshot({ element: box, path: `../.vitest-attachments/${file}.png`, animations: 'disabled', scale: 'css', base64: true });
      console.info('LEAVE_EARNING_METHOD ' + JSON.stringify({ name: file, png: image.base64 }));
      cleanup();
    }
  });
});
