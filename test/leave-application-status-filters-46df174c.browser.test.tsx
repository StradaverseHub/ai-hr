/**
 * Board 46df174c — THE LINE OF FILTERS ON LEAVE › HR › APPLICATION HISTORY, in six languages and three looks, measured in a real
 * engine (jsdom computes no layout) at the width the list's card has in the app: on a screen of 1280 beside the wide menu, and on
 * a phone of 390.
 *  - Closed it takes no height; open it is one line of fields and buttons as tall as one field with its name, with no word cut,
 *    empty and filled in. On a phone nothing stands outside the card.
 *  - The number that comes and goes on the Filters button moves nothing beside it.
 *  - More Filters lies over what is below the line and moves nothing, and closes with Escape.
 * The whole journey on the real page is test/leave-application-status-filters-46df174c-rendered.test.ts. Names are examples only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }) }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ApplicationStatusFilters } from '../components/leave/application-status-filters';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const LOOKS = ['atelier', 'classic', 'monolith'] as const;
/** The card of the list at these windows: beside the wide menu on a laptop, between the margins on a phone. */
const CARD = { 1280: 930, 390: 358 } as const;
const id = (n: number) => `0b1c2d3e-4f50-4a6b-8c7d-${String(n).padStart(12, '0')}`;
const FULL = { from: '2026-11-28', to: '2027-12-30', company: [id(1), id(2)], department: [id(11), id(12)], type: [id(21), id(22)], q: 'FIC-103', appliedFrom: '2026-11-28', approver: 'role:hr_admin' };

type Asked = Parameters<typeof parseApplicationStatusQuery>[0];
const head = (locale: Locale, card: number, asked: Asked) => {
  const catalogue = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as unknown as typeof en;
  return (
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={catalogue as never}>
      <main style={{ boxSizing: 'border-box', width: card, margin: 16 }}>
        <div data-testid="card" className="rounded-lg border border-border bg-card" style={{ boxSizing: 'border-box' }}>
          <ApplicationStatusFilters
            query={parseApplicationStatusQuery(asked)}
            companies={[1, 2, 3].map((n) => ({ id: id(n), name: `Contoh Company ${n} Sdn Bhd` }))}
            departments={[11, 12].map((n) => ({ id: id(n), name: `Regional Stores ${n}`, companyId: null, company: null }))}
            leaveTypes={[21, 22, 23].map((n) => ({ id: id(n), name: `Fictional Leave ${n}` }))}
            roles={[{ value: 'role:hr_admin', label: 'HR' }]}
            approver={null}
            range={<p data-testid="range" className="min-w-0 text-sm">1 – 18 / 18</p>}
            steps={<><button type="button" className="h-9 rounded-md border px-3 text-sm">{catalogue.leaveApplicationStatus.previous}</button><button type="button" className="h-9 rounded-md border px-3 text-sm">{catalogue.leaveApplicationStatus.next}</button></>}
          />
          <div data-testid="table" style={{ height: 480 }} />
        </div>
      </main>
    </NextIntlClientProvider>
  );
};
async function mount(window_: keyof typeof CARD, locale: Locale, look: (typeof LOOKS)[number], asked: Asked = {}) {
  await page.viewport(window_, 900);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.lang = locale;
  document.body.style.margin = '0';
  const drawn = render(head(locale, CARD[window_], asked));
  await document.fonts.ready;
  return { again: (more: Asked) => drawn.rerender(head(locale, CARD[window_], more)) };
}
const box = (testid: string) => screen.getByTestId(testid).getBoundingClientRect();
const frame = () => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
const press = async (testid: string) => { await act(async () => void fireEvent.click(screen.getByTestId(testid))); await frame(); };
/** The fields and the buttons of the line, in order. */
const items = () => {
  const grid = screen.getByTestId('application-status-filter').firstElementChild!;
  return [...[...grid.children].slice(0, 5), ...grid.lastElementChild!.querySelectorAll('[data-testid="application-status-more-filters"], button[type="submit"], a')];
};
/** How wide the words of an element are when nothing holds them in. */
const wants = (el: HTMLElement) => {
  const twin = el.cloneNode(true) as HTMLElement;
  twin.removeAttribute('id');
  twin.style.cssText = 'position:absolute;visibility:hidden;width:max-content;max-width:none;overflow:visible';
  el.parentElement!.append(twin);
  const needs = twin.getBoundingClientRect().width;
  twin.remove();
  return needs;
};
/** Every caption, chosen value and date of the line that has less room than its words need. The buttons are as wide as theirs. */
const cut = () => [...screen.getByTestId('application-status-filter').querySelectorAll<HTMLElement>('span:not(:has(*))')]
  .filter((el) => !el.closest('[data-testid="application-status-more-filters"]') && el.getBoundingClientRect().width > 1)
  .map((el) => [el.textContent, wants(el), el.getBoundingClientRect().width] as const).filter(([, needs, has]) => needs > has + 0.1).map(([words, needs, has]) => `${words}: ${needs.toFixed(1)} in ${has.toFixed(1)}`);

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.removeAttribute('lang');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

describe.each(LOOKS)('%s', (look) => {
  it.each(LOCALES)('%s: one line on a laptop beside the wide menu, empty and filled in', async (locale) => {
    const { again } = await mount(1280, locale, look);
    const closed = box('table').top;
    await press('application-status-filters');
    for (const asked of [{}, FULL]) {
      again(asked);
      await frame();
      const boxes = items().map((el) => el.getBoundingClientRect()), form = box('application-status-filter');
      expect(new Set(boxes.map((r) => Math.round(r.bottom))).size, 'one line').toBe(1);
      expect(form.height).toBeLessThanOrEqual(66);
      boxes.forEach((r, i) => { if (i > 0) expect(r.left - boxes[i - 1]!.right, `the gap before ${items()[i]!.textContent}`).toBeGreaterThanOrEqual(4); });
      expect(boxes.at(-1)!.right).toBeLessThanOrEqual(form.right + 0.5);
      expect(cut()).toEqual([]);
    }
    await press('application-status-filters');
    expect(box('table').top, 'closed, it takes no height').toBeCloseTo(closed, 0);
  });
});

it.each(LOCALES)('%s: on a phone every field stays inside the card, and so does More Filters', async (locale) => {
  await mount(390, locale, 'atelier', FULL);
  await press('application-status-filters');
  await press('application-status-more-filters');
  const card = box('card');
  for (const el of [...items(), screen.getByTestId('application-status-more-panel')]) {
    const r = el.getBoundingClientRect();
    expect([r.left >= card.left, r.right <= card.right], el.textContent!).toEqual([true, true]);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  expect(cut()).toEqual([]);
});

it.each(LOCALES)('%s: the number on the button moves nothing', async (locale) => {
  const { again } = await mount(1280, locale, 'atelier');
  const where = () => [...screen.getByTestId('card').firstElementChild!.querySelectorAll('p, button')].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
  const before = where();
  again(FULL);
  await frame();
  expect(where()).toEqual(before);
});

it('More Filters lies over the list, moves nothing and closes with Escape', async () => {
  await mount(1280, 'en', 'atelier');
  await press('application-status-filters');
  const table = box('table');
  await press('application-status-more-filters');
  const panel = box('application-status-more-panel'), last = screen.getByRole('button', { name: 'Clear More Filters' }).getBoundingClientRect();
  expect(box('table').top).toBe(table.top);
  expect([panel.top < table.bottom, panel.bottom > table.top, Math.round(panel.right) <= Math.round(box('card').right)]).toEqual([true, true, true]);
  // Its last line can be pressed: nothing of the list lies over it.
  expect(screen.getByTestId('application-status-more-panel').contains(document.elementFromPoint(last.left + 4, last.top + last.height / 2))).toBe(true);
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByTestId('application-status-more-panel')).toBeNull();
});
