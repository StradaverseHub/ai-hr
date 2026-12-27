/**
 * Board b3a88b4c — the "Follow RL Credit" card and the company list of Employee Assignment, measured in a real engine (jsdom
 * computes no layout), in six languages:
 *  - on a phone nothing on the card runs over its edge, and the page is no wider than the screen; the company table scrolls
 *    inside its own card;
 *  - ticking the box moves nothing: every line of the card is where it was, to half a pixel.
 * The whole journey on the real pages is test/follow-rl-credit-rendered-b3a88b4c.test.ts. Names are examples only.
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/policy',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../app/admin/leave-config/leave-credit/rules/actions', () => ({ listReplacementRequestEmployeesAction: vi.fn() }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ReplacementCreditAssignment } from '../app/admin/leave-config/entitlement-tables/replacement-credit-assignment';
import { FollowReplacementCreditCard, type ReplacementLeaveCardData } from '../app/admin/leave-config/types/follow-replacement-credit';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];

async function mount(width: 375 | 1360, node: ReactNode, locale: Locale) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1112, padding: width === 375 ? '0 16px' : '0 32px', overflowX: 'auto' }}>{node}</main>
    </NextIntlClientProvider>,
  );
  return screen.getByTestId('main');
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const data = (over: Partial<ReplacementLeaveCardData> = {}): ReplacementLeaveCardData => ({
  follows: true, inUse: 2, companies: 3, tables: [], configurationHref: '/rules', shows: { tables: false, earning: false, negativeBalance: false, balanceSource: false }, ...over,
});
const card = (over: Partial<ReplacementLeaveCardData> = {}) => (
  <FollowReplacementCreditCard id="rl" name="Replacement Leave" data={data(over)} action={() => {}} check={vi.fn()} />
);
const runsOver = (root: Element) =>
  [...root.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 0.5).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`);

describe('the card', () => {
  it.each(LOCALES)('%s: fits a phone, with the box free and with a table in the way', async (locale) => {
    for (const over of [{}, { follows: false, tables: [{ lineageId: 't', name: 'Replacement Leave Entitlement Table for Monthly Employees', href: '/t' }] }]) {
      const main = await mount(375, card(over), locale);
      expect(runsOver(screen.getByTestId('follow-replacement-credit'))).toEqual([]);
      expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
      cleanup();
    }
  });

  it.each(LOCALES)('%s: ticking the box moves nothing', async (locale) => {
    await mount(1360, card(), locale);
    const root = screen.getByTestId('follow-replacement-credit');
    const boxes = () => [...root.querySelectorAll('*')].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2); });
    const before = boxes();
    const box = screen.getByTestId<HTMLInputElement>('follow-rl-credit-box');
    act(() => box.click());
    expect(box.checked).toBe(false);
    expect(boxes()).toEqual(before);
    act(() => box.click());
    expect(box.checked).toBe(true);
    expect(boxes()).toEqual(before);
  });
});

describe('Employee Assignment', () => {
  it.each(LOCALES)('%s: on a phone the table scrolls inside its card and the page stays put; on a desktop all of it shows', async (locale) => {
    const rows = [
      { id: 'c1', name: 'Fictional Trading Sdn Bhd', inUse: true, requestsOn: false, selection: { source: 'saved', mode: 'named', criteria: {}, namedCount: 18, filtersAndNamed: false, otherCompanyOnly: false } as never, eligible: 0, active: 64, href: '/c1' },
      { id: 'c2', name: 'Fictional Holdings Sdn Bhd', inUse: false, requestsOn: false, selection: null, eligible: 0, active: 7, href: '/c2' },
    ];
    let main = await mount(375, <ReplacementCreditAssignment rows={rows} filterFields={[]} />, locale);
    expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
    cleanup();
    main = await mount(1360, <ReplacementCreditAssignment rows={rows} filterFields={[]} />, locale);
    const table = main.querySelector('table')!;
    expect(table.rows).toHaveLength(3);
    expect(table.scrollWidth).toBeLessThanOrEqual(table.parentElement!.clientWidth + 1);
  });
});
