/**
 * d5444f97 · PAYROLL IMPACT'S PAY ITEMS HOLD STILL, measured in a real engine (jsdom computes no layout), at 1280 and 375
 * pixels, in six languages, with a long list and a long pay item name:
 *   · opening a list, choosing from it and ticking Unpaid leave move nothing on the page;
 *   · the list of the last field on the page is on the screen, with its search box and its choices;
 *   · the message of a missing pay item is directly under its field, and choosing one afterwards moves nothing;
 *   · greyed out, "Negative balance" says why and shows the way to Leave Policy directly under its field;
 *   · nothing runs over the edge of the screen.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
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
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import type { LeaveTypePayItems } from '../core/leave-unpaid-pay-item';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { payItems, PayrollImpactTab } from './helpers/leave-pay-item-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 375] as const;
const LONG = { id: '0ddddddd-0000-4000-8000-0000d5444f97', code: 'FICTIONAL_LONG_CODE_01', name: 'Fictional pay item with a name that is far too long for one line of a phone' };
const longList = (): LeaveTypePayItems => {
  const items = payItems();
  return { ...items, earnings: [LONG, ...items.earnings], deductions: [LONG, ...items.deductions] };
};

async function mount(width: (typeof WIDTHS)[number], locale: Locale, saveTab: SaveLeaveTypeTab, negative = true) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1016, padding: width === 375 ? '0 16px' : '0 32px' }}>
        <PayrollImpactTab annual negative={negative} items={longList()} saveTab={saveTab} />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  return screen.getByTestId('main');
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 30)); });
const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.id ?? ''} ${el.textContent?.trim().slice(0, 30) ?? ''}`;
/** Every heading, line of text, field and button outside an open list, from the top left corner of the page. */
function places(main: HTMLElement) {
  const from = main.getBoundingClientRect();
  return [...main.querySelectorAll('h3,label,p,input:not([type="hidden"]),button')]
    .filter((el) => !el.closest('[role="listbox"]') && el.getAttribute('role') !== 'combobox' && !el.closest('[data-testid="tab-save-bar"]') && !el.matches('[data-combobox-required]'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { el, at: [r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(' ') };
    });
}
const moved = (before: ReturnType<typeof places>, after: ReturnType<typeof places>) =>
  before.length !== after.length
    ? [`${before.length} things on the page became ${after.length}`]
    : before.flatMap((b, i) => (b.at === after[i].at ? [] : [`${nameOf(b.el)}: ${b.at} → ${after[i].at}`]));
const runsOver = (main: HTMLElement) =>
  [...main.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > main.getBoundingClientRect().right + 0.5).map(nameOf);
const trigger = (use: string) => screen.getByTestId(`pay-item-${use}`).querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;

describe('the pay items hold still', () => {
  const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));
  it.each(cases)('%s at %i pixels: nothing moves while HR ticks, searches and chooses; a message is under its field', async (locale, width) => {
    const words = RAW[locale].admin.leaveConfigTypes.payrollItems;
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
    const main = await mount(width, locale, saveTab);
    expect(runsOver(main)).toEqual([]);
    const start = places(main);
    expect(start.length, 'non-vacuous').toBeGreaterThan(15);

    act(() => main.querySelector<HTMLInputElement>('input[name="unpaid"]')!.click());
    await settle();
    expect(moved(start, places(main)), 'Unpaid leave ticked').toEqual([]);

    const choose = async (use: string, code: string) => {
      const field = trigger(use);
      // As a person does: the field is in view before it is pressed, not under the save bar.
      field.scrollIntoView({ block: 'center', behavior: 'instant' });
      await settle();
      act(() => field.click());
      await settle();
      const search = within(screen.getByTestId(`pay-item-${use}`)).getByRole('combobox');
      const list = screen.getByRole('listbox');
      // On the screen, and neither cut off nor under the save bar: what is drawn at its top, middle and end is the list itself.
      for (const part of [search, list]) {
        const r = part.getBoundingClientRect();
        expect([r.left >= 0, r.top >= 0, r.right <= width, r.bottom <= window.innerHeight], `${use} list on the screen`).toEqual([true, true, true, true]);
        for (const y of [r.top + 4, r.top + r.height / 2, r.bottom - 4]) {
          expect(part.contains(document.elementFromPoint(r.left + r.width / 2, y)), `${use} list drawn over the page`).toBe(true);
        }
      }
      expect(runsOver(main), `${use} list open`).toEqual([]);
      act(() => { fireEvent.change(search, { target: { value: code } }); });
      act(() => { fireEvent.keyDown(search, { key: 'Enter' }); });
      await settle();
      expect(field.textContent).toContain(`(${code})`);
    };
    await choose('unpaid', LONG.code);
    await choose('encashment', LONG.code);
    expect(moved(start, places(main)), 'two chosen, with a long name').toEqual([]);
    expect(runsOver(main), 'a long name').toEqual([]);

    // Save with one missing: "Save changes?" first, because Unpaid leave was ticked.
    act(() => [...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!.click());
    const dialog = await screen.findByRole('alertdialog');
    act(() => within(dialog).getByRole('button', { name: RAW[locale].admin.leave.saveConfirmConfirm }).click());
    const message = await within(screen.getByTestId('pay-item-overtaken')).findByText(words.chooseFor.replace('{use}', words.use.overtaken));
    const gap = message.getBoundingClientRect().top - trigger('overtaken').getBoundingClientRect().bottom;
    expect(gap, 'directly under its field').toBeGreaterThanOrEqual(0);
    expect(gap, 'directly under its field').toBeLessThan(12);
    expect(screen.queryByText(words.chooseFor.replace('{use}', words.use.negative)), 'Negative Leave is optional').toBeNull();
    expect(saveTab).not.toHaveBeenCalled();
    expect(runsOver(main), 'with the messages').toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(trigger('overtaken')));

    const asked = places(main);
    await choose('overtaken', 'OVR_LV');
    await choose('negative', 'NEG_LV');
    expect(moved(asked, places(main)), 'the message answered').toEqual([]);
  });

  it.each(cases)('%s at %i pixels: a leave type that does not allow a negative balance has the choice greyed out, with the reason and the link under it', async (locale, width) => {
    const words = RAW[locale].admin.leaveConfigTypes.payrollItems;
    const main = await mount(width, locale, vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 0 })), false);
    expect(trigger('negative').disabled).toBe(true);
    expect(trigger('negative').textContent).toContain(words.notNeeded);
    const box = trigger('negative').getBoundingClientRect();
    const link = screen.getByRole('link', { name: words.openLeavePolicy });
    const reason = link.parentElement!;
    expect(reason.textContent).toBe(`${words.negativeNotAllowed} ${words.openLeavePolicy}`);
    const line = reason.getBoundingClientRect();
    expect(line.top - box.bottom, 'directly under the field').toBeGreaterThanOrEqual(0);
    expect(line.top - box.bottom, 'directly under the field').toBeLessThan(12);
    // As wide as the field, or narrower: the sentence and the link wrap inside it.
    expect(line.right).toBeLessThanOrEqual(box.right + 0.5);
    expect(link.getBoundingClientRect().height, 'there to be pressed').toBeGreaterThan(0);
    expect(runsOver(main)).toEqual([]);
  });
});
