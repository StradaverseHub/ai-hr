/**
 * Board c3d7050f: the checkbox inside Leave Duration Calculation (54667f1a, D7: it stood in Allowed Durations, which is gone),
 * MEASURED in a real engine (jsdom computes no layout), at 1360 and 375 pixels, in six languages:
 *   · it stands under the Count choice and its heading, in line with both, its help line and (a708233b) the company line below;
 *   · ticking it, unticking it, saving and having saved move nothing on the page;
 *   · nothing runs over the edge of the screen or out of the card, however long the words are;
 *   · a leave type that counts calendar days shows the box greyed out in the same place, with the reason, and choosing how days
 *     are counted moves nothing;
 *   · the pictures are printed once, for whoever reviews the run.
 * The rest of the tab is held still by test/leave-policy-holds-still-4a310717.browser.test.tsx. Fictional values only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1360, 375] as const;
const noop = () => {};

type Card = { counting: 'working_days' | 'calendar_days'; ticked?: boolean; companies?: number };
async function mount(width: (typeof WIDTHS)[number], locale: Locale, { counting, ticked = false, companies = 12 }: Card,
  saveTab: SaveLeaveTypeTab = async (input) => ({ ok: true, saved: input.cards.length })) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1096, padding: width === 375 ? '0 16px' : '0 32px' }}>
        <LeaveTypeTabs
          type={replacementLeaveType({
            id: '0aaaaaaa-0000-4000-8000-0000c3d7050f', name: 'Fictional Study Leave', code: 'STUDY_FIC', role: null, yearCycleOverride: 'c2c',
            counting, halfShiftFullDeduction: ticked,
          })}
          sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          view="application"
          updateTypeAction={noop}
          setTypeRulesAction={noop}
          saveTabAction={saveTab}
          halfDayCompanies={Array.from({ length: 12 }, (_, i) => ({ id: `c-${i}`, name: `Fictional Company ${i} Sdn Bhd`, on: i < companies }))}
          saveHalfDayCompaniesAction={async () => ({ ok: true })}
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  const card = screen.getByTestId('step1-duration-calculation');
  expect(card.closest('details'), 'open, not a fold').toBeNull();
  const block = screen.getByTestId('half-shift-deduction');
  return { main: screen.getByTestId('main'), card, block, box: block.querySelector<HTMLInputElement>('input[type="checkbox"]')! };
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 30) ?? ''}`;
/** Where everything in the card stands, from the top left corner of the page. */
function places(main: HTMLElement, card: HTMLElement) {
  window.scrollTo(0, 0);
  const from = main.getBoundingClientRect();
  return [...card.querySelectorAll('label,input:not([type="hidden"]),select,p,a,button,form')].map((el) => {
    const r = el.getBoundingClientRect();
    return `${nameOf(el)}: ${[r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(' ')}`;
  });
}
/** The places alone: what a line of the card says may change, where it stands may not. */
const whereabouts = (list: string[]) => list.map((line) => line.slice(line.lastIndexOf(': ') + 2));
const overruns = (inside: HTMLElement) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > inside.getBoundingClientRect().right + 0.5).map(nameOf);

const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

describe('c3d7050f · the checkbox in Leave Duration Calculation', () => {
  it.each(cases)('%s at %i pixels: in line with the Count choice, and nothing moves when it is ticked or saved', async (locale, width) => {
    let finish = noop;
    const saveTab = vi.fn<SaveLeaveTypeTab>((input) => new Promise((done) => { finish = () => done({ ok: true, saved: input.cards.length }); }));
    const { main, card, block, box } = await mount(width, locale, { counting: 'working_days' }, saveTab);
    const dayTypes = [...card.querySelectorAll<HTMLInputElement>('input[name^="dayType_"]')];
    expect(dayTypes.length).toBeGreaterThan(2);
    const count = card.querySelector<HTMLSelectElement>('select[name="countingValue"]')!;
    const heading = block.previousElementSibling!;
    expect(heading.textContent).toBe(RAW[locale].admin.leave.halfShiftHeading);
    const at = (el: Element) => el.getBoundingClientRect();
    for (const above of [count, heading]) expect(Math.abs(at(above).left - at(box).left), 'one left edge').toBeLessThanOrEqual(1);
    expect(at(count).bottom).toBeLessThan(at(heading).top);
    expect(at(heading).bottom).toBeLessThanOrEqual(at(block).top);
    for (const other of dayTypes) expect([at(box).width, at(box).height], 'the size of the other ticks').toEqual([at(other).width, at(other).height]);
    const companyLine = screen.getByTestId('half-day-companies');
    const help = document.getElementById(box.getAttribute('aria-describedby')!)!;
    expect(at(help).top).toBeGreaterThanOrEqual(at(box.closest('label')!).bottom);
    expect(at(companyLine).top).toBeGreaterThanOrEqual(at(help).bottom);
    expect(overruns(main)).toEqual([]);
    expect(overruns(card)).toEqual([]);

    const before = places(main, card);
    const click = async (el: HTMLElement) => act(async () => { el.click(); await new Promise((done) => setTimeout(done, 5)); });
    await click(box);
    expect(box.checked).toBe(true);
    expect(places(main, card), 'ticked').toEqual(before);
    await click(box);
    expect(places(main, card), 'unticked').toEqual(before);
    // 54667f1a: the choice that greys it out is in the same card now. The help line gives the reason instead, and nothing moves.
    for (const choice of ['calendar_days', 'working_days']) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(count, choice);
        count.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((done) => setTimeout(done, 5));
      });
      expect(box.disabled, choice).toBe(choice === 'calendar_days');
      expect(whereabouts(places(main, card)), choice).toEqual(whereabouts(before));
    }
    expect(places(main, card), 'the first choice again').toEqual(before);
    await click(box);
    const save = [...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!;
    await waitFor(() => expect(save.disabled).toBe(false));
    await click(save);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(places(main, card), 'saving').toEqual(before);
    await act(async () => { finish(); await new Promise((done) => setTimeout(done, 20)); });
    await waitFor(() => expect(save.getAttribute('aria-busy')).toBe('false'));
    expect(places(main, card), 'saved').toEqual(before);
  });

  it.each(cases)('%s at %i pixels: a calendar-day leave type shows it greyed out in the same place', async (locale, width) => {
    const working = await mount(width, locale, { counting: 'working_days' });
    const from = working.main.getBoundingClientRect();
    const place = (el: HTMLElement, base: DOMRect) => [el.getBoundingClientRect().left - base.left, el.getBoundingClientRect().top - base.top].map((n) => Math.round(n * 2) / 2);
    window.scrollTo(0, 0);
    const left = place(working.box, from)[0];
    const inCard = working.box.getBoundingClientRect().top - working.card.getBoundingClientRect().top;
    const live = getComputedStyle(working.box.closest('label')!).color;
    cleanup();
    const { main, card, box } = await mount(width, locale, { counting: 'calendar_days' });
    expect(box.disabled).toBe(true);
    expect(place(box, main.getBoundingClientRect())[0]).toBe(left);
    expect(Math.abs(box.getBoundingClientRect().top - card.getBoundingClientRect().top - inCard)).toBeLessThanOrEqual(0.5);
    expect(getComputedStyle(box.closest('label')!).color, 'greyed').not.toBe(live);
    const reason = [...card.querySelectorAll<HTMLElement>('[data-testid="half-shift-deduction"] p span span')].filter((el) => getComputedStyle(el).visibility === 'visible');
    expect(reason.map((el) => el.textContent)).toEqual([RAW[locale].admin.leave.halfShiftNotNeeded]);
    expect(screen.getByTestId('half-day-companies'), 'the company setting is not about this leave type').toBeTruthy();
    expect(overruns(main)).toEqual([]);
    expect(overruns(card)).toEqual([]);
  });
});

/** The pictures, as the real engine draws them: how it looks at first, after HR ticks it, and for a leave type that
 *  counts calendar days. */
describe('the pictures', () => {
  it.each([[1360, 'en'], [375, 'en'], [1360, 'ta'], [375, 'ta']] as const)('at %i px, %s', async (width, locale) => {
    for (const [name, state] of [
      ['at-first', { counting: 'working_days', companies: 1 }],
      ['ticked', { counting: 'working_days', companies: 1, ticked: true }],
      ['calendar-days', { counting: 'calendar_days', companies: 1 }],
    ] as const satisfies readonly (readonly [string, Card])[]) {
      const { main, card } = await mount(width, locale, state);
      // The window as tall as the card, so that the picture is drawn at its real size. On a phone the tab's Save bar stays at
      // the top of the window, which is on the card here, so it is left out of the picture.
      main.querySelector<HTMLElement>('[data-testid="tab-save-bar"]')!.style.visibility = 'hidden';
      await page.viewport(width, Math.ceil(card.getBoundingClientRect().height) + 8);
      card.scrollIntoView({ block: 'start' });
      const file = `c3d7050f-${name}-${width}-${locale}`;
      const image = await page.screenshot({ element: card, path: `../.vitest-attachments/${file}.png`, animations: 'disabled', scale: 'css', base64: true });
      console.info('HALF_SHIFT_CARD ' + JSON.stringify({ name: file, png: image.base64 }));
      cleanup();
    }
  });
});
