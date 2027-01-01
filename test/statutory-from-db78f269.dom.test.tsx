/**
 * Board db78f269 — the From (RM) column of the EPF, SOCSO, SKBBK and EIS tables on Advanced edit: every table starts at
 * RM0.01, each later row one sen above the row before it, and From follows an edit at once. The real form with the built-in
 * tables, in all six languages. Expected figures are the published rows. The pages themselves, view and edit, are opened in
 * a real browser by statutory-from-db78f269-rendered.test.ts.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { typedCatalogues } from './helpers/message-catalogues';

vi.mock('../app/payroll/configuration/actions', () => ({ saveStatutoryAction: vi.fn(async () => undefined) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/payroll/configuration/epf' }));

import { StatutoryConfigForm, type ConfigFormSection } from '../components/statutory-config-form';
import { DEFAULT_MY_STATUTORY, MY_EPF_THIRD_SCHEDULE_PART_A, MY_EPF_THIRD_SCHEDULE_PART_E } from '../localization/my/statutory-tables';

const catalogues = typedCatalogues({ en, ms, ta, th, vi: vi_, zh });
const LOCALES = Object.keys(catalogues) as (keyof typeof catalogues)[];
const FALLBACK = { partA: MY_EPF_THIRD_SCHEDULE_PART_A, partE: MY_EPF_THIRD_SCHEDULE_PART_E };
afterEach(cleanup);

function open(section: ConfigFormSection, locale: keyof typeof catalogues = 'en') {
  render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={(e) => { throw e; }}>
    <StatutoryConfigForm ruleset={DEFAULT_MY_STATUTORY} defaultVersion="2026.3" epfScheduleFallback={FALLBACK} sections={[section]} />
  </NextIntlClientProvider>);
  return screen.getAllByRole('table');
}
const headers = (table: HTMLElement) => within(table).getAllByRole('columnheader').map((h) => h.textContent);
/** A row as a person reads it: From, then the boxes. */
const rows = (table: HTMLElement) => [...table.querySelectorAll('tbody tr')].map((tr) => {
  const from = tr.querySelector('td')!;
  return { from: from.textContent, typed: from.querySelector('input') !== null, boxes: [...tr.querySelectorAll('input')].map((i) => i.value) };
});

describe.each(LOCALES)('%s', (locale) => {
  const c = catalogues[locale].payroll.config;

  it('EPF Part A and Part E: From (RM), Wage to, Employee, Employer', () => {
    const tables = open('epf', locale);
    expect(tables).toHaveLength(2);
    for (const table of tables) expect(headers(table).slice(0, 4)).toEqual([c.colWageFrom, c.colEpfUpTo, c.colEpfEmployee, c.colEpfEmployer]);
    const [partA, partE] = tables.map(rows);
    expect(partA.slice(0, 4)).toEqual([
      { from: '0.01', typed: false, boxes: ['10', '0', '0'] }, { from: '10.01', typed: false, boxes: ['20', '3', '3'] },
      { from: '20.01', typed: false, boxes: ['40', '5', '6'] }, { from: '40.01', typed: false, boxes: ['60', '7', '8'] },
    ]);
    expect(partE.slice(0, 3)).toEqual([
      { from: '0.01', typed: false, boxes: ['10', '0', '0'] }, { from: '10.01', typed: false, boxes: ['20', '0', '1'] },
      { from: '20.01', typed: false, boxes: ['40', '0', '2'] },
    ]);
  });

  it('SOCSO with SKBBK, First and Second Category, and EIS', () => {
    const socso = open('socso', locale);
    expect(socso).toHaveLength(2);
    for (const table of socso) expect(headers(table).slice(0, 5)).toEqual([c.colWageFrom, c.colWageTo, c.colEmployerRm, c.colEmployeeRm, c.colSkbbkRm]);
    expect(rows(socso[0])).toHaveLength(64);
    expect(rows(socso[0]).slice(0, 2)).toEqual([
      { from: '0.01', typed: false, boxes: ['30', '0.4', '0.1', '0.2'] }, { from: '30.01', typed: false, boxes: ['50', '0.7', '0.2', '0.3'] },
    ]);
    expect(rows(socso[1])[0]).toEqual({ from: '0.01', typed: false, boxes: ['30', '0.3', '0', '0.2'] });
    expect(rows(socso[1])[63].from).toBe('5900.01');
    cleanup();
    const [eis] = open('eis', locale);
    expect(headers(eis).slice(0, 4)).toEqual([c.colWageFrom, c.colWageTo, c.colEmployerRm, c.colEmployeeRm]);
    expect(rows(eis).slice(0, 2)).toEqual([
      { from: '0.01', typed: false, boxes: ['30', '0.05', '0.05'] }, { from: '30.01', typed: false, boxes: ['50', '0.1', '0.1'] },
    ]);
  });
});

describe('From follows the table while it is edited', () => {
  it('a new upper limit moves the next row; an empty one leaves it open; removing the first row keeps RM0.01 on top', () => {
    const [partA] = open('epf');
    const upTo = partA.querySelector('tbody tr input') as HTMLInputElement;
    fireEvent.change(upTo, { target: { value: '12.5' } });
    expect(rows(partA).slice(0, 2).map((r) => r.from)).toEqual(['0.01', '12.51']);
    fireEvent.change(upTo, { target: { value: '' } });
    expect(rows(partA).slice(0, 2).map((r) => r.from)).toEqual(['0.01', '—']);
    fireEvent.click(within(partA).getAllByRole('button', { name: en.payroll.config.removeBand })[0]);
    expect(rows(partA).slice(0, 2)).toEqual([
      { from: '0.01', typed: false, boxes: ['20', '3', '3'] }, { from: '20.01', typed: false, boxes: ['40', '5', '6'] },
    ]);
  });

  it('the second page of the long EPF table carries on from the row before it', () => {
    const [partA] = open('epf');
    fireEvent.click(screen.getAllByRole('button', { name: en.payroll.config.pageNext })[0]);
    // Row 101: the schedule's RM10 row, then RM20 steps, so row 101 ends at RM2,000.
    expect(rows(partA)[0]).toEqual({ from: '1980.01', typed: false, boxes: ['2000', '220', '260'] });
  });
});
