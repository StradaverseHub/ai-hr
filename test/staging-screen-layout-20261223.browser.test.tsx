/**
 * Layout faults seen on staging on 23 December 2026, measured in a real engine (jsdom computes no layout):
 *  - 0fad018e Shared Leave Groups: opening a row moved every column and broke Edit and Delete onto two lines; on a phone
 *    two column names were printed over each other;
 *  - 07fa93d7 PCB (MTD): on a phone the whole page slid sideways, and beside the sidebar the last tax column was cut off.
 * Group and leave type names are examples only.
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/leave-config/shared-groups',
  useSearchParams: () => new URLSearchParams(),
}));
// Links imported from next/link stay real, as in the other browser tests: the runner hands a replaced CommonJS module
// over with one wrapper too many, and the component would get an object instead of a link.
vi.mock('../components/intent-link', async () => {
  const React = await import('react');
  return { default: ({ prefetch: _prefetch, ...props }: { prefetch?: unknown; children?: ReactNode }) => React.createElement('a', props, props.children) };
});
// The delete dialog stays closed here and has its own tests.
vi.mock('@radix-ui/react-alert-dialog', () => {
  const none = () => null;
  return { Root: none, Portal: none, Overlay: none, Content: none, Title: none, Description: none, Cancel: none, Action: none };
});
vi.mock('../app/payroll/configuration/actions', () => ({ archiveStatutoryComponentAction: vi.fn() }));

import '../app/globals.css';
// The theme file holds the one-line rules for headings and number cells that caused two of these faults.
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { PcbTaxYearFigures } from '../app/payroll/configuration/pcb/tax-year-figures';
import { LeaveSharedGroupConfig, type SharedGroupListPage } from '../components/leave-shared-group-config';
import { childReliefPrices } from '../localization/my/child-relief';
import { CHILD_RELIEF_CATEGORY_KEYS, DEFAULT_MY_STATUTORY, MY_STATUTORY_2027, type StatutoryRuleset } from '../localization/my/statutory-tables';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];

const PAGE: SharedGroupListPage = {
  rows: [{
    id: 'g-special', name: 'Special Leave', description: 'Combined leave used for approved special circumstances.',
    totalLimitDays: 10, maxDaysPerApplication: 3, essPlacement: 'primary',
    leaveTypes: ['Caregiver Leave', 'Compassionate Leave', 'Examination Leave', 'Graduation Leave', 'Marriage Leave', 'Natural Disaster Leave', 'Study Leave']
      .map((name) => ({ name, archived: false })),
  }],
  total: 1, from: 1, hasPrevious: false, hasNext: false,
};

/** The page column with the shell's own side margins (app/atelier.css, `main`): the whole screen on a phone, the room
 *  beside the 248 px sidebar on a 1360 px desktop. */
async function mount(width: 375 | 1360, node: ReactNode, locale: Locale = 'en') {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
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

const groups = <LeaveSharedGroupConfig page={PAGE} view={{ search: '', sort: 'name', descending: false }} savedName={null} removeAction={vi.fn()} />;

describe('Shared Leave Groups, the list', () => {
  it('on a desktop, opening a row moves no column and keeps the row as tall as it was', async () => {
    const main = await mount(1360, groups);
    const row = screen.getByTestId('shared-group-row');
    const boxes = () => [...main.querySelectorAll('thead th'), ...row.querySelectorAll('td')].map((cell) => {
      const r = cell.getBoundingClientRect();
      return [r.left, r.width, r.height].map((n) => Math.round(n * 10) / 10);
    });
    const closed = boxes();
    expect(closed).toHaveLength(14);
    act(() => row.querySelector('button')!.click());
    const details = screen.getByTestId('shared-group-details');
    expect(details.getBoundingClientRect().height, 'the row is open').toBeGreaterThan(40);
    expect(details.getBoundingClientRect().width, 'and its details use the room there is').toBeGreaterThan(900);
    expect(boxes()).toEqual(closed);
  });

  it.each(LOCALES)('%s: on a phone every column name stays inside its own half', async (locale) => {
    const main = await mount(375, groups, locale);
    const row = screen.getByTestId('shared-group-row');
    expect(getComputedStyle(row).display, 'the row is a block of labelled values').toBe('grid');
    // The cells that print a column name before their value; the arrow and the actions print none.
    const named = [...row.querySelectorAll('td')].filter((cell) => !cell.querySelector('button, a'));
    expect(named.length).toBeGreaterThanOrEqual(4);
    const tooWide = named.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => `${cell.dataset.label}: ${cell.scrollWidth} in ${cell.clientWidth}`);
    expect(tooWide).toEqual([]);
    expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  });

  it('on a phone the arrow fits its cell and stands at the right edge', async () => {
    await mount(375, groups);
    const row = screen.getByTestId('shared-group-row');
    const arrow = row.querySelector('button')!;
    expect(arrow.closest('td')!.scrollWidth).toBeLessThanOrEqual(arrow.closest('td')!.clientWidth + 1);
    expect(row.getBoundingClientRect().right - arrow.getBoundingClientRect().right, 'space right of the arrow').toBeLessThanOrEqual(24);
  });
});

describe('PCB (MTD), one tax year', () => {
  const figures = (taxYear: number, ruleset: StatutoryRuleset) => ({
    year: { taxYear, effectiveFrom: `${taxYear}-01-01`, until: null, ruleset, source: { key: 'pcb', authority: 'LHDN, Specification for MTD Calculations Using Computerised Calculation Method', url: 'https://example.test/pcb.pdf', verified: false, effectiveNote: '' } } as never,
    pcb: ruleset.pcb,
    childPrices: childReliefPrices(ruleset.pcb.reliefs),
  });
  const pcb = (locale: Locale) => {
    const t = createTranslator({ locale, messages: CATALOGUES[locale] as never, namespace: 'payroll.config' as never });
    return (
      <PcbTaxYearFigures
        current={figures(2027, MY_STATUTORY_2027)} previous={figures(2026, DEFAULT_MY_STATUTORY)} otherYear={2026}
        version={{ version: '2027.1', source: 'default' }} severalVersions={false} asOf="2027-01-15" childKeys={CHILD_RELIEF_CATEGORY_KEYS}
        t={t as unknown as (key: string, values?: Record<string, string | number>) => string}
      />
    );
  };

  it.each(LOCALES)('%s: on a phone the page is no wider than the screen', async (locale) => {
    const main = await mount(375, pcb(locale), locale);
    expect(main.querySelectorAll('table')).toHaveLength(3);
    expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  });

  it.each(LOCALES)('%s: beside the sidebar on a desktop, the whole tax table shows', async (locale) => {
    const main = await mount(1360, pcb(locale), locale);
    const table = main.querySelectorAll('table')[1];
    expect(table.rows).toHaveLength(12);
    expect(table.scrollWidth, 'the table against the room its card gives it').toBeLessThanOrEqual(table.parentElement!.clientWidth + 1);
  });

  it('a whole rate prints whole', async () => {
    const main = await mount(1360, pcb('en'));
    const rates = [...main.querySelectorAll('table')[1].tBodies[0].rows].map((r) => r.cells[2].textContent);
    expect(rates.join(' ')).toBe('0% 1% 3% 6% 11% 18% 24% 25% 26% 28% 30%');
  });
});
