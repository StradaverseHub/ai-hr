/**
 * cc6006e7 stage 2 (plan point 9) — the four conversion tables in a real engine, with the product's own style sheets, because jsdom
 * computes no layout: on a phone in all six languages every word and every box stays inside its own cell and the page does not
 * slide sideways, and typing, copying, adding a first row and removing one move nothing else.
 */
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/leave-credit/rules',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../components/intent-link', async () => {
  const React = await import('react');
  return { default: ({ prefetch: _prefetch, ...props }: { prefetch?: unknown; children?: ReactNode }) => React.createElement('a', props, props.children) };
});

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ConversionTablesEditor } from '../app/admin/leave-config/leave-credit/rules/conversion-tables';
import { CONVERSION_DAY_TYPES, firstConversionTables, type ConversionDayType } from '../lib/replacement-credit-conversion';
import { conversionDraft } from '../lib/replacement-credit-conversion-draft';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const TODAY = '2026-12-23';
const CURRENT = firstConversionTables();
/** One row of a table, in pixels (h-13). */
const ROW = 52;

function Editor() {
  const [draft, setDraft] = useState(() => conversionDraft([{ id: 'first', startsOn: null, tables: CURRENT }], TODAY));
  return <ConversionTablesEditor draft={draft} current={CURRENT} earliest={TODAY} dateProblem={null} dateNeeded onChange={setDraft} />;
}

/** The page column with its own margins and the card around the section: 311 px on a phone, 1006 px beside the sidebar. */
async function mount(width: 375 | 1360, locale: Locale = 'en') {
  await page.viewport(width, 1000);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1112, padding: width === 375 ? '0 16px' : '0 32px', overflowX: 'auto' }}>
        <div style={{ boxSizing: 'border-box', border: '1px solid', padding: width === 375 ? 15 : 20 }}>
          <Editor />
        </div>
      </main>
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

const section = (day: ConversionDayType) => screen.getByTestId(`conversion-table-${day}`);
const box = (day: ConversionDayType, name: 'hours' | 'minutes' | 'days', row = 0) => section(day).querySelectorAll<HTMLInputElement>(`input[name="conversion-${day}-${name}"]`)[row];
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const round = (n: number) => Math.round(n * 10) / 10;

/** Every word and every box that leaves its own cell sideways, or the row it is on: two cells printed over each other show up here. */
function outsideItsCell(root: HTMLElement): string[] {
  const out: string[] = [];
  let read = 0;
  for (const cell of root.querySelectorAll<HTMLElement>('table th, table td')) {
    const c = cell.getBoundingClientRect();
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const boxes: [string, DOMRect][] = [...cell.querySelectorAll<HTMLElement>('input, button')].map((el) => [el.getAttribute('aria-label') ?? el.tagName, el.getBoundingClientRect()]);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim() || node.parentElement!.closest('.sr-only')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) boxes.push([node.textContent, r]);
    }
    for (const [name, r] of boxes) {
      if (r.width === 0) continue;
      read++;
      if (r.left < c.left - 0.5 || r.right > c.right + 0.5 || r.top < c.top - 1 || r.bottom > c.bottom + 1) out.push(`${name}: ${round(r.left)}–${round(r.right)} × ${round(r.top)}–${round(r.bottom)} in ${round(c.left)}–${round(c.right)} × ${round(c.top)}–${round(c.bottom)}`);
    }
  }
  expect(read, 'the cells were read').toBeGreaterThan(40);
  return out;
}

/** What makes the page scroll sideways, by name: the innermost elements without which it is less wide. */
function widerThanThePage(main: HTMLElement): string[] {
  const full = main.scrollWidth;
  if (full <= main.clientWidth) return [];
  const guilty = [...main.querySelectorAll<HTMLElement>('*')].filter((el) => {
    const was = el.style.display;
    el.style.display = 'none';
    const narrower = main.scrollWidth < full;
    el.style.display = was;
    return narrower;
  });
  const innermost = guilty.filter((el) => !guilty.some((other) => other !== el && el.contains(other)));
  return [`${full} px in ${main.clientWidth}`, ...innermost.map((el) => `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent}`)];
}

/** Where everything of the other tables, and the head and the foot of this one, stands. */
const places = (except?: ConversionDayType) =>
  CONVERSION_DAY_TYPES.flatMap((day) => {
    const s = section(day);
    const parts = day === except ? [s, s.querySelector('h3')!, s.querySelector('thead')!, ...s.querySelectorAll('button:not(td button), select')] : [s, ...s.querySelectorAll('h3, th, td, input, button, select, p')];
    return parts.map((el) => {
      const r = el.getBoundingClientRect();
      return [day, el.tagName, ...[r.left, r.top, r.width, r.height].map(round)].join(' ');
    });
  });

describe('the conversion tables on a phone', () => {
  it.each(LOCALES)('%s: every word and box stays in its own cell, and the page is no wider than the screen', async (locale) => {
    const main = await mount(375, locale);
    expect(main.querySelectorAll('table')).toHaveLength(4);
    expect(outsideItsCell(main)).toEqual([]);
    // The longest a row can say: an upper limit of two digits, and a start that is not settled.
    type(box('workday', 'hours', 0), '10');
    type(box('workday', 'minutes', 0), '45');
    type(box('workday', 'hours', 1), '23');
    type(box('workday', 'minutes', 1), '59');
    type(box('holiday', 'hours', 1), '99');
    type(box('off_day', 'days', 0), '0.125');
    expect(outsideItsCell(main)).toEqual([]);
    expect(widerThanThePage(main)).toEqual([]);
    for (const row of screen.getAllByTestId('conversion-row')) expect(round(row.getBoundingClientRect().height), 'every row is as tall as the others').toBe(ROW);
  });

  it('the check above sees two cells printed over each other', async () => {
    const main = await mount(375, 'ta');
    for (const col of main.querySelectorAll<HTMLElement>('col:first-child')) col.style.width = '60px';
    expect(outsideItsCell(main).length).toBeGreaterThan(0);
    expect(widerThanThePage(main)).toEqual([]);
    main.querySelector('p')!.style.minWidth = '420px';
    expect(widerThanThePage(main), 'and names what makes the page wider than the screen').toEqual([expect.stringContaining(' px in 375'), `P ${ta.admin.replacementCreditConfig.conversionUses}`]);
  });
});

describe.each([375, 1360] as const)('at %i px the tables hold still', (width) => {
  it.each(LOCALES)('%s: typing, a problem, a first new row, a copy and a removed row move nothing else', async (locale) => {
    await mount(width, locale);
    const opened = places('rest_day');
    const step = (name: string, act: () => void) => {
      act();
      expect(places('rest_day'), name).toEqual(opened);
    };
    step('typing another start', () => type(box('rest_day', 'hours', 0), '5'));
    step('a start that is not a time', () => type(box('rest_day', 'minutes', 0), '75'));
    step('and put right', () => type(box('rest_day', 'minutes', 0), '30'));
    step('a credit out of range', () => type(box('rest_day', 'days', 1), '7'));
    step('and put right', () => type(box('rest_day', 'days', 1), '0.75'));
    const table = within(section('rest_day'));
    step('the first new row', () => fireEvent.click(section('rest_day').querySelector('button:not(td button)')!));
    expect(table.getAllByTestId('conversion-row')).toHaveLength(3);
    step('a removed row', () => fireEvent.click(table.getAllByTestId('conversion-row')[0].querySelector('button')!));
    step('another', () => fireEvent.click(table.getAllByTestId('conversion-row')[0].querySelector('button')!));
    expect(table.getAllByTestId('conversion-row')).toHaveLength(1);
    step('a copy of another day', () => type(section('rest_day').querySelector('select')!, 'holiday'));
    expect(table.getAllByTestId('conversion-row')).toHaveLength(2);
  });

  it('a longer table grows downwards by whole rows and moves nothing above it', async () => {
    await mount(width);
    const above = () => ['workday', 'off_day'].map((day) => round(section(day as ConversionDayType).getBoundingClientRect().top));
    const tall = () => section('rest_day').getBoundingClientRect().height;
    const add = () => fireEvent.click(section('rest_day').querySelector('button:not(td button)')!);
    add();
    const [before, top] = [tall(), above()];
    add();
    expect(round(tall() - before)).toBe(ROW);
    add();
    expect(round(tall() - before)).toBe(2 * ROW);
    expect(above()).toEqual(top);
  });
});
