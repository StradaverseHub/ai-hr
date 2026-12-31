/**
 * Board c3d7050f: the checkbox inside Leave Duration Calculation (54667f1a, D7: it stood in Allowed Durations, which is gone),
 * MEASURED in a real engine (jsdom computes no layout), at 1360, 390 and 375 pixels, in six languages:
 *   · it stands under the Count choice, on one line at the left with its heading, and it is as large as the other ticks;
 *   · ticking it, unticking it, saving and having saved move nothing on the page;
 *   · nothing runs over the edge of the screen or out of the card, however long the words are;
 *   · it is there only while working days count. Choosing calendar days, and working days again, moves nothing that stands above it
 *     or beside it, and brings it back in the same place; a leave type stored with calendar days opens without it;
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
const WIDTHS = [1360, 390, 375] as const;
const noop = () => {};

type Card = { counting: 'working_days' | 'calendar_days'; ticked?: boolean };
async function mount(width: (typeof WIDTHS)[number], locale: Locale, { counting, ticked = false }: Card,
  saveTab: SaveLeaveTypeTab = async (input) => ({ ok: true, saved: input.cards.length })) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 1360 ? 1096 : width, padding: width === 1360 ? '0 32px' : '0 16px' }}>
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
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  const card = screen.getByTestId('step1-duration-calculation');
  expect(card.closest('details'), 'open, not a fold').toBeNull();
  const block = screen.getByTestId('half-shift-deduction');
  return { main: screen.getByTestId('main'), card, block, group: block.closest('fieldset')!, box: block.querySelector<HTMLInputElement>('input[type="checkbox"]')! };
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
const overruns = (inside: HTMLElement) =>
  [...inside.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > inside.getBoundingClientRect().right + 0.5).map(nameOf);

const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

describe('c3d7050f · the checkbox in Leave Duration Calculation', () => {
  it.each(cases)('%s at %i pixels: in line with the Count choice, and nothing moves when it is ticked or saved', async (locale, width) => {
    let finish = noop;
    const saveTab = vi.fn<SaveLeaveTypeTab>((input) => new Promise((done) => { finish = () => done({ ok: true, saved: input.cards.length }); }));
    const { main, card, block, group, box } = await mount(width, locale, { counting: 'working_days' }, saveTab);
    const dayTypes = [...card.querySelectorAll<HTMLInputElement>('input[name^="dayType_"]')];
    expect(dayTypes.length).toBeGreaterThan(2);
    const count = card.querySelector<HTMLSelectElement>('select[name="countingValue"]')!;
    const heading = block.previousElementSibling!;
    expect(heading.textContent).toBe(RAW[locale].admin.leave.halfShiftHeading);
    const at = (el: Element) => el.getBoundingClientRect();
    expect(Math.abs(at(heading).left - at(box).left), 'one left edge').toBeLessThanOrEqual(1);
    expect(at(box).left - at(count).left, 'under the choice, behind its line').toBeLessThanOrEqual(20);
    expect(at(count).bottom).toBeLessThan(at(heading).top);
    expect(at(heading).bottom).toBeLessThanOrEqual(at(block).top);
    for (const other of dayTypes) expect([at(box).width, at(box).height], 'the size of the other ticks').toEqual([at(other).width, at(other).height]);
    expect(overruns(main)).toEqual([]);
    expect(overruns(card)).toEqual([]);

    const before = places(main, card);
    const click = async (el: HTMLElement) => act(async () => { el.click(); await new Promise((done) => setTimeout(done, 5)); });
    await click(box);
    expect(box.checked).toBe(true);
    expect(places(main, card), 'ticked').toEqual(before);
    await click(box);
    expect(places(main, card), 'unticked').toEqual(before);
    // 54667f1a: the choice that shows it is right above it. What stands above it and, on a desktop, beside it stays where it is.
    // The box itself is off the page meanwhile (its form has no place then), and is back where it was below.
    const others = () => { const from = main.getBoundingClientRect();
      return [count, ...(width === 1360 ? dayTypes : [])].map((el) => [at(el).left - from.left, at(el).top - from.top].map((n) => Math.round(n * 2) / 2).join(' ')); };
    const stood = others();
    for (const choice of ['calendar_days', 'working_days']) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(count, choice);
        count.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((done) => setTimeout(done, 5));
      });
      expect(at(group).height > 0, choice).toBe(choice === 'working_days');
      expect(others(), choice).toEqual(stood);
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

  it.each(cases)('%s at %i pixels: a leave type stored with calendar days opens without it, and leaves no hole', async (locale, width) => {
    const { main, card, group } = await mount(width, locale, { counting: 'calendar_days' });
    expect(group.getBoundingClientRect().height).toBe(0);
    expect(group.closest('form')!.getBoundingClientRect().height, 'no room is kept').toBe(0);
    const count = card.querySelector('select[name="countingValue"]')!, next = screen.getByTestId('inclusion-ticks');
    if (width !== 1360) expect(next.getBoundingClientRect().top - count.getBoundingClientRect().bottom, 'the next setting follows at once').toBeLessThanOrEqual(20);
    expect(overruns(main)).toEqual([]);
    expect(overruns(card)).toEqual([]);
  });
});

/** The pictures, as the real engine draws them: how it looks at first, after HR ticks it, and for a leave type that
 *  counts calendar days. */
describe('the pictures', () => {
  it.each([[1360, 'en'], [390, 'en'], [1360, 'ta'], [390, 'ta']] as const)('at %i px, %s', async (width, locale) => {
    for (const [name, state] of [
      ['at-first', { counting: 'working_days' }],
      ['ticked', { counting: 'working_days', ticked: true }],
      ['calendar-days', { counting: 'calendar_days' }],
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
