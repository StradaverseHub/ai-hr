/**
 * d5444f97 · THE PAY ITEMS ON LEAVE POLICY HOLD STILL, measured in a real engine (jsdom computes no layout), at 1280 and 375
 * pixels, in six languages, with a long list and a long pay item name:
 *   · ticking a choice opens its settings under it: the choice and everything above it stay where they are, what is below moves
 *     down only, and unticked again everything is where it was;
 *   · opening a list and choosing from it move nothing; every list is on the screen, with its search box and its choices;
 *   · the message of a pay item that is missing, or was switched off since, is directly under its field, and choosing one afterwards
 *     moves nothing. Negative Leave, Leave Encashment and Overtaken Leave may stay empty (2bea4d8e), and no message asks for them;
 *   · a No Balance leave type shows Unpaid Leave alone, its line under the box, and the box moves nothing above the pay item;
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
import { LeavePolicyTab, NOTHING_SAVED, payItems } from './helpers/leave-pay-item-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1280, 375] as const;
const LONG = { id: '0ddddddd-0000-4000-8000-0000d5444f97', code: 'FICTIONAL_LONG_CODE_01', name: 'Fictional pay item with a name that is far too long for one line of a phone' };
/** Saved as Overtaken Leave, and switched off in Payroll since. */
const OLD = { id: '0fffffff-0000-4000-8000-0000d5444f97', code: 'OLD_OVR', name: 'Old overtaken leave', active: false };
const longList = (saved: Partial<LeaveTypePayItems['saved']> = {}): LeaveTypePayItems => {
  const items = payItems(saved);
  return { ...items, earnings: [LONG, ...items.earnings], deductions: [LONG, ...items.deductions] };
};

type Look = Partial<Parameters<typeof LeavePolicyTab>[0]>;
async function mount(width: (typeof WIDTHS)[number], locale: Locale, saveTab: SaveLeaveTypeTab, look: Look = {}) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1016, padding: width === 375 ? '0 16px' : '0 32px' }}>
        <LeavePolicyTab annual items={longList()} saveTab={saveTab} {...look} />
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
const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
type Places = Map<Element, [left: number, top: number, width: number, height: number]>;
/** Every heading, line of text, field and button outside an open list, from the top left corner of the page. */
function places(main: HTMLElement): Places {
  const from = main.getBoundingClientRect();
  return new Map([...main.querySelectorAll('h3,h4,label,p,input:not([type="hidden"]),button')]
    .filter((el) => seen(el) && !el.closest('[role="listbox"]') && el.getAttribute('role') !== 'combobox' && !el.closest('[data-testid="tab-save-bar"]') && !el.matches('[data-combobox-required]'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const [left, top, width, height] = [r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n * 2) / 2);
      return [el, [left!, top!, width!, height!]];
    }));
}
/** What stood above `line` and is somewhere else now, or has another size. What stood below it may have moved down, and nothing else.
 *  A section's heading gets its unsaved dot after its words: the words stay, so its width is not asked for. */
const moved = (before: Places, after: Places, line = Infinity) => {
  const said = [...before].flatMap(([el, at]) => {
    const now = after.get(el);
    if (!now) return [`${nameOf(el)} is gone`];
    const same = now.every((n, i) => Math.abs(n - at[i]!) <= 0.5 || (i === 2 && el.matches('h3,h4')) || (i === 1 && at[1] >= line - 0.5 && n > at[1]));
    return same ? [] : [`${nameOf(el)}: ${at.join(' ')} → ${now.join(' ')}`];
  });
  return line === Infinity && after.size !== before.size ? [...said, `${before.size} things on the page became ${after.size}`] : said;
};
const runsOver = (main: HTMLElement) =>
  [...main.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > main.getBoundingClientRect().right + 0.5).map(nameOf);
const trigger = (use: string) => screen.getByTestId(`pay-item-${use}`).querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;

const tick = (label: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: label });
const press = async (el: HTMLElement) => { act(() => { el.focus({ preventScroll: true }); el.click(); }); await settle(); };
/** The words of a choice, whole: a tick is as high as its label. */
const lineOf = (choice: HTMLElement, main: HTMLElement) => choice.closest('label')!.getBoundingClientRect().bottom - main.getBoundingClientRect().top;
/** Opens the list of a pay item, looks at how it is drawn, and chooses from it by code. */
async function choose(main: HTMLElement, width: number, use: string, code: string) {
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
}

describe('the pay items hold still', () => {
  const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));
  it.each(cases)('%s at %i pixels: a choice stays put while its settings open and close under it', async (locale, width) => {
    const words = RAW[locale].admin.leaveConfigTypes.payrollItems;
    const main = await mount(width, locale, vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 0 })));
    expect(runsOver(main)).toEqual([]);
    const start = places(main);
    expect(start.size, 'non-vacuous').toBeGreaterThan(15);
    for (const [label, use] of [[RAW[locale].admin.leave.negativeBalanceHelp, 'negative'], [words.unpaidAllowLabel, 'unpaid']] as const) {
      const choice = tick(label), item = screen.getByTestId(`pay-item-${use}`), line = lineOf(choice, main);
      expect(seen(item), `${label}: not needed yet`).toBe(false);
      await press(choice);
      expect(seen(item), label).toBe(true);
      expect(item.getBoundingClientRect().top, `${label}: under the choice`).toBeGreaterThanOrEqual(choice.closest('label')!.getBoundingClientRect().bottom);
      expect(moved(start, places(main), line), `${label}, ticked`).toEqual([]);
      expect(document.activeElement, 'the focus stays on the choice').toBe(choice);
      expect(runsOver(main), label).toEqual([]);
      await press(choice);
      expect(seen(item), `${label}, unticked`).toBe(false);
      expect(moved(start, places(main)), `${label}, unticked: everything is where it was`).toEqual([]);
    }
  });

  it.each(cases)('%s at %i pixels: nothing moves while HR searches and chooses; a message is under its field', async (locale, width) => {
    const words = RAW[locale].admin.leaveConfigTypes.payrollItems;
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
    const main = await mount(width, locale, saveTab, { negative: true, items: longList({ ...NOTHING_SAVED, overtaken: OLD }) });
    const save = () => act(() => [...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!.click());
    const askedFor = (use: 'unpaid' | 'encashment' | 'overtaken' | 'negative') => words.chooseFor.replace('{use}', words.use[use]);
    await press(tick(words.unpaidAllowLabel));
    const start = places(main);
    await choose(main, width, 'encashment', LONG.code);
    expect(moved(start, places(main)), 'one chosen, with a long name').toEqual([]);
    expect(runsOver(main), 'a long name').toEqual([]);

    // Save with Unpaid Leave missing, and with an Overtaken Leave that is switched off.
    save();
    for (const [use, text] of [['unpaid', askedFor('unpaid')], ['overtaken', words.inactive.replace('{item}', `${OLD.name} (${OLD.code})`).replace('{use}', words.use.overtaken)]] as const) {
      const message = await within(screen.getByTestId(`pay-item-${use}`)).findByRole('alert');
      expect(message.textContent, use).toBe(text);
      const gap = message.getBoundingClientRect().top - trigger(use).getBoundingClientRect().bottom;
      expect(gap, `${use}: directly under its field`).toBeGreaterThanOrEqual(0);
      expect(gap, `${use}: directly under its field`).toBeLessThan(12);
    }
    expect(screen.queryByText(askedFor('negative')), 'Negative Leave is optional').toBeNull();
    expect(saveTab).not.toHaveBeenCalled();
    expect(runsOver(main), 'with the messages').toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(trigger('unpaid')));

    const asked = places(main);
    await choose(main, width, 'unpaid', LONG.code);
    expect(moved(asked, places(main)), 'the first message answered').toEqual([]);
    save();
    await waitFor(() => expect(document.activeElement).toBe(trigger('overtaken')));
    expect(saveTab).not.toHaveBeenCalled();
    // Taken away, and then another one in its place: the message goes, and its room stays.
    act(() => trigger('overtaken').click());
    await settle();
    act(() => { fireEvent.mouseDown(screen.getByRole('option', { name: words.choose })); });
    await settle();
    expect(trigger('overtaken').textContent).toBe(words.choose);
    expect(moved(asked, places(main)), 'the second message answered: taken away').toEqual([]);
    expect(within(screen.getByTestId('pay-item-overtaken')).queryByRole('alert'), 'Overtaken Leave is optional').toBeNull();
    await choose(main, width, 'overtaken', 'OVR_LV');
    await choose(main, width, 'negative', 'NEG_LV');
    expect(moved(asked, places(main)), 'another one chosen').toEqual([]);
  });

  it.each(cases)('%s at %i pixels: a No Balance leave type shows Unpaid Leave alone, and its box moves nothing but the pay item', async (locale, width) => {
    const words = RAW[locale].admin.leaveConfigTypes.payrollItems;
    const main = await mount(width, locale, vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 0 })), { annual: false, noBalance: true, paid: false, allowUnpaid: true });
    expect([...main.querySelectorAll('section[data-testid]')].map((el) => el.getAttribute('data-testid'))).toEqual(['policy-unpaid-leave']);
    const choice = tick(words.unpaidAllowLabel), help = screen.getByTestId('unpaid-help');
    expect([choice.checked, choice.disabled]).toEqual([true, false]);
    expect(help.textContent).toBe(words.unpaidHelp.none);
    expect(help.getBoundingClientRect().top - choice.closest('label')!.getBoundingClientRect().bottom, 'the line is under the box').toBeLessThan(12);
    const reminder = screen.getByText(words.chooseFor.replace('{use}', words.use.unpaid));
    const gap = reminder.getBoundingClientRect().top - trigger('unpaid').getBoundingClientRect().bottom;
    expect(gap, 'directly under its field').toBeGreaterThanOrEqual(0);
    expect(gap, 'directly under its field').toBeLessThan(12);
    expect(runsOver(main)).toEqual([]);
    const start = places(main);
    await press(choice);
    expect(seen(screen.getByTestId('pay-item-unpaid')), 'every day is paid: nothing to name').toBe(false);
    expect([help, choice].map((el) => places(main).get(el)), 'the box and its line stay').toEqual([help, choice].map((el) => start.get(el)));
    await press(choice);
    expect(moved(start, places(main)), 'ticked again: everything is where it was').toEqual([]);
  });
});
