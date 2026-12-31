/**
 * Board ef42c78b — THE ENTITLEMENT TABLE STEP'S CONTROLS IN SIX LANGUAGES, measured in a real engine (jsdom computes no
 * layout): the four figures, the default table, the table list and Employee Coverage, at the width they have in the app on a
 * desktop of 1280 and on a phone of 390.
 *  - Nothing runs over the edge of the screen on a phone, and no word stands outside its cell on a desktop, where all ten
 *    columns of the table list fit, its actions included.
 *  - In Employee Coverage neither an employee ID nor a word of a Job Grade is split over two lines.
 *  - Every row of the table list starts level, from the arrow to Edit, and the heading's icon stands beside its last word.
 *  - A figure, and a slow answer, move nothing outside the rows of the list, to half a pixel.
 *  - One employee's panel fits, and hands the keyboard back to the row without a scroll.
 *  - The form's carry forward fields fit their section, and another method or expiry moves none of them.
 * The whole journey on the real pages is test/entitlement-tables-page-ef42c78b-rendered.test.ts. Names are examples only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
const ask = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), rules: vi.fn(), tables: vi.fn() }));
vi.mock('../app/admin/leave-config/entitlement-tables/coverage-actions', () => ({
  listEntitlementCoverageAction: ask.list, readEntitlementCoverageAction: ask.detail, explainEntitlementCoverageAction: ask.rules, readEmployeeTablesAction: ask.tables,
}));
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn() }));
// 1472380d: the list hosts the Overlapped Tables panel (test/entitlement-overlap-panel-1472380d.browser.test.tsx).
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { CoverageCards } from '../app/admin/leave-config/entitlement-tables/coverage-cards';
import { EmployeeCoverage } from '../app/admin/leave-config/entitlement-tables/coverage-section';
import { DefaultTableRow } from '../app/admin/leave-config/entitlement-tables/default-table-row';
import { EntitlementTableList } from '../app/admin/leave-config/entitlement-tables/entitlement-table-list';
import { TableCarryFields } from '../components/leave/table-carry-fields';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { openAddress } from './helpers/address-store';
import { ANNUAL, CLERKS, COVERAGE_PATH, COVERED, EVERYONE_ELSE, MISSING, NOBODY, SEVERAL, TABLES, TODAY, detailOf, rowOf, sectionsIn, serviceRange, tableRow } from './helpers/entitlement-coverage-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
/** The app's own frame at these windows: its menu and margins on a desktop, margins alone on a phone. */
const FRAME = { 390: { width: 390, padding: '0 16px' }, 1280: { width: 1032, padding: '0 32px' } } as const;
const carry = (over: object) => ({ method: 'fixed', percent: null, days: null, expiryMode: 'months', expiryMonths: 3, expiryMonth: null, expiryDay: null, ...over }) as never;
/** A Job Grade written the way HR writes one, with a long word in capitals, and employee IDs of eight and nine wide characters. */
const CAPITALS = rowOf(5, { gradeName: 'GRADE 15 (PERMANENT)', employeeCode: 'MMWW0088' });
const NINE = rowOf(6, { employeeCode: 'WMHQM-088' });
const page1 = [COVERED, SEVERAL, MISSING, NOBODY, CAPITALS, NINE, ...Array.from({ length: 40 }, (_, i) => rowOf(100 + i))];

async function mount(window_: keyof typeof FRAME, locale: Locale) {
  await page.viewport(window_, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const catalogue = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as unknown as typeof en;
  const f = catalogue.admin.entitlementCoverage.filter;
  const crit = catalogue.admin.entitlementTemplates;
  const actions = (
    <div className="flex flex-col items-start gap-1">
      <a href="#edit" className="text-sm underline" data-testid="edit">{crit.edit}</a>
      <button type="button" className="h-auto! px-0 text-sm underline" data-testid="stop">{crit.stop}</button>
    </div>
  );
  const row = (over: Parameters<typeof tableRow>[0]) => tableRow({ actions, eligibility: `${f.grade}: Fictional Executive · Fictional Senior Executive`, ...over });
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={catalogue as never}>
      <main data-testid="main" className="space-y-4" style={{ boxSizing: 'border-box', ...FRAME[window_], overflowX: 'clip' }}>
        <CoverageCards typeId={ANNUAL.id} figures={{ covered: 4812, uncovered: 36, review: 152, tables: 3 }} />
        <DefaultTableRow leaveTypeId={ANNUAL.id} returnFields={null} tables={TABLES} saved={null} />
        <EntitlementTableList
          leaveTypeId={ANNUAL.id}
          today={TODAY}
          overlapsOf={ANNUAL.name}
          ownTierRules={null}
          addHref={null}
          earlier={[]}
          rows={[
            row({ isDefault: true, until: '2026-12-31', employees: 4812, carry: carry({ method: 'percent', percent: 50, days: 10 }) }),
            row({ id: 'v2', status: 'upcoming', validFrom: '2027-01-01', anchor: false, carry: carry({}), bands: [serviceRange(0, 2, 14, { maxBalanceDays: 20 }), serviceRange(2, null, 22.5, { maxBalanceDays: 30.5 })] }),
            row({ id: 'v3', lineageId: CLERKS.lineageId, name: CLERKS.name, overlap: { employees: 152, asOf: TODAY }, carry: carry({ days: 6, expiryMode: 'date', expiryMonth: 3, expiryDay: 31 }) }),
          ]}
        />
        <EmployeeCoverage
          leaveType={ANNUAL}
          tables={TABLES}
          sections={sectionsIn({ company: f.company, grade: f.grade, type: f.type, hiredFrom: 'Hired from', service: 'Years', types: catalogue.people.wizard.employmentType as unknown as Record<string, string> })}
          today={TODAY}
          hasOwnEligibility
          following={{ ids: [], href: '/' }}
        />
      </main>
    </NextIntlClientProvider>,
  );
  // The list is read when it comes near the screen.
  screen.getByTestId('employee-coverage').scrollIntoView();
  await waitFor(() => expect(screen.getAllByTestId('coverage-row')).toHaveLength(page1.length));
  window.scrollTo(0, 0);
  return screen.getByTestId('main');
}

beforeEach(() => {
  ask.list.mockResolvedValue({ ok: true, value: { rows: page1, total: 5000, totalIsCapped: false, nextCursor: page1.at(-1)!.employmentId } });
  ask.detail.mockResolvedValue({ ok: true, value: detailOf(MISSING, { via: 'default', winReason: null, matches: [], defaultTable: 'in_force', table: EVERYONE_ELSE }) });
  openAddress(COVERAGE_PATH);
});
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

/** What stands over the right edge of the page, a table that scrolls inside its own card aside. */
const runsOver = (main: HTMLElement) => {
  const edge = main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight);
  const scrollers = [...main.querySelectorAll<HTMLElement>('*')].filter((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX));
  return [...main.querySelectorAll('*:not(.sr-only)')]
    .filter((el) => !scrollers.some((s) => s !== el && s.contains(el)) && el.getBoundingClientRect().right > edge + 0.5)
    .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`);
};
const outsideTheirCell = (table: HTMLElement) =>
  [...table.querySelectorAll('td, th')]
    .filter((cell) => cell.getBoundingClientRect().width > 0)
    .flatMap((cell) => [...cell.querySelectorAll('*:not(.sr-only)')].filter((el) => el.getBoundingClientRect().right > cell.getBoundingClientRect().right + 1).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`));
/** Where the first line of a cell stands: the middle of its first words, or of the arrow where it has no words. */
const firstLine = (cell: Element) => {
  const words = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let first: DOMRect = cell.querySelector('svg')?.getBoundingClientRect() ?? cell.getBoundingClientRect();
  while (words.nextNode()) {
    if (!words.currentNode.textContent!.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(words.currentNode);
    first = range.getClientRects()[0];
    break;
  }
  return first.top + first.height / 2;
};
/** Words of a cell that stand on more than one line. */
const brokenWords = (cell: Element) => {
  const text = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  while (text.nextNode()) {
    const node = text.currentNode as Text;
    for (const word of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) out.push(word[0]);
    }
  }
  return out;
};
/** One thing drawn: its name, then its numbers. */
type Place = { name: string; at: number[] };
/** What stands elsewhere, or has another size, by more than half a pixel. Real distances: a rounded number can jump by half a
 *  pixel when the page only scrolled. */
const moved = (before: Place[], after: Place[]) =>
  before.length !== after.length
    ? [`${before.length} things, then ${after.length}`]
    : after.flatMap((now, i) =>
        now.name === before[i].name && now.at.length === before[i].at.length && now.at.every((n, k) => Math.abs(n - before[i].at[k]) <= 0.5)
          ? []
          : [`${before[i].name} ${before[i].at.join(' ')} -> ${now.name} ${now.at.join(' ')}`],
      );
/** Everything drawn but the rows of the list. The words of the count change, so it is where they stand that counts; a filter says
 *  what is chosen inside a button that keeps its size. */
const places = (main: HTMLElement): Place[] => {
  const panel = screen.getByTestId('coverage-panel');
  const top = main.getBoundingClientRect().top;
  return [...main.querySelectorAll<HTMLElement>('*')]
    .filter((el) => el.getClientRects().length > 0 && (!panel.contains(el) || el === panel) && !el.matches('[data-testid="coverage-filters"] button *'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const words = ['coverage-count', 'coverage-shown'].includes(el.dataset.testid ?? '');
      return { name: el.dataset.testid ?? el.tagName, at: [r.left, r.top - top, ...(words ? [] : [r.width, r.height])] };
    });
};

describe.each(LOCALES)('%s', (locale) => {
  it('on a phone: nothing over the edge, every employee as labelled lines, and the panel fits', async () => {
    const main = await mount(390, locale);
    expect(runsOver(main)).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    const panel = screen.getByTestId('coverage-panel');
    expect(panel.scrollWidth, 'the list itself needs no sideways scroll').toBeLessThanOrEqual(panel.clientWidth);
    const shown = screen.getByTestId('coverage-shown');
    expect(shown.textContent).toMatch(/5,?000/);
    expect(shown.scrollWidth, 'how many rows are shown is read whole').toBeLessThanOrEqual(shown.clientWidth);
    act(() => screen.getByRole('button', { name: MISSING.employeeName }).click());
    await screen.findByTestId('coverage-drawer-result');
    const dialog = screen.getByRole('dialog');
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
  });

  it('on a desktop: ten columns with Edit and Stop in view, and every word inside its cell', async () => {
    const main = await mount(1280, locale);
    expect(runsOver(main)).toEqual([]);
    const table = screen.getByRole('table', { name: RAW[locale].admin.entitlementTemplates.list.title });
    expect(table.querySelectorAll(':scope > thead th')).toHaveLength(10);
    expect(table.parentElement!.scrollWidth, 'no sideways scroll').toBeLessThanOrEqual(table.parentElement!.clientWidth + 1);
    for (const name of ['edit', 'stop']) for (const el of screen.getAllByTestId(name)) expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(table.parentElement!.getBoundingClientRect().right);
    expect(outsideTheirCell(table)).toEqual([]);
    const rows = [...table.querySelectorAll('tr[data-testid^="entitlement-table-row-"]')];
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const lines = [...row.children].map(firstLine);
      expect(Math.max(...lines) - Math.min(...lines), `${row.getAttribute('data-testid')}: first lines at ${lines.join(', ')}`).toBeLessThanOrEqual(2);
      expect(lines[0] - row.getBoundingClientRect().top, 'at the top of the row').toBeLessThanOrEqual(25);
    }
    const heading = screen.getByTestId('entitlement-list-employees');
    const said = heading.querySelector('span')!.firstChild as Text;
    const lastWord = document.createRange();
    lastWord.setStart(said, said.data.lastIndexOf(' ') + 1);
    lastWord.setEnd(said, said.length);
    const wordLines = [...lastWord.getClientRects()].filter((r) => r.width > 0);
    if (said.data.includes(' ')) expect(new Set(wordLines.map((r) => Math.round(r.top))).size, 'the last word is whole').toBe(1);
    const word = wordLines.at(-1)!;
    const icon = heading.querySelector('svg')!.getBoundingClientRect();
    expect(icon.left, 'the icon is after the last word').toBeGreaterThanOrEqual(word.right);
    expect(Math.abs(icon.top + icon.height / 2 - (word.top + word.height / 2)), 'and on its line').toBeLessThanOrEqual(4);
    const list = screen.getByTestId('coverage-table');
    expect(getComputedStyle(list.querySelector('tr')!).display).toBe('table-row');
    expect(outsideTheirCell(list)).toEqual([]);
    const grade = screen.getByText(CAPITALS.gradeName!);
    expect(brokenWords(grade), 'a Job Grade is not split inside a word').toEqual([]);
    expect(grade.getClientRects().length, 'it takes two lines, so a word could have been split').toBeGreaterThan(1);
    for (const { employeeCode } of [CAPITALS, NINE]) expect(brokenWords(screen.getByText(employeeCode!)), `the employee ID ${employeeCode} is on one line`).toEqual([]);
  });

  it.each([1280, 390] as const)('at %d, a figure and a slow answer move nothing outside the rows', async (window_) => {
    const main = await mount(window_, locale);
    const before = places(main);
    expect(before.length).toBeGreaterThan(100);
    let answer!: (v: unknown) => void;
    ask.list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    act(() => screen.getByTestId('coverage-card-uncovered').click());
    expect(moved(before, places(main)), 'while it is read').toEqual([]);
    await act(async () => answer({ ok: true, value: { rows: [NOBODY], total: 1, totalIsCapped: false, nextCursor: null } }));
    await waitFor(() => expect(screen.getAllByTestId('coverage-row')).toHaveLength(1));
    expect(moved(before, places(main)), 'when it is there').toEqual([]);
  });

  // The width of section 4 at 1280, two sections beside each other, and on a phone.
  it.each([425, 290])('%d wide: the carry forward fields fit, and no choice moves one of them', async (width) => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <div data-testid="section" style={{ width }}><TableCarryFields initial={carry({ days: 5 })} usedFromYear={null} /></div>
      </NextIntlClientProvider>,
    );
    const section = screen.getByTestId('section');
    const all = (): Place[] =>
      [...section.querySelectorAll('*:not(option, [type="hidden"])')].map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.tagName, at: [r.left, r.top, r.width, r.height] };
      });
    const before = all();
    expect(before.length).toBeGreaterThan(10);
    expect([...section.querySelectorAll('*:not(.sr-only)')].filter((el) => el.getBoundingClientRect().right > section.getBoundingClientRect().right + 0.5).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`)).toEqual([]);
    for (const [field, value] of [['method', 'percent'], ['method', 'none'], ['method', 'fixed'], ['expiry', 'date'], ['expiry', 'never'], ['expiry', 'months']] as const) {
      fireEvent.change(screen.getByTestId(`table-carry-${field}`), { target: { value } });
      expect(moved(before, all()), `${field}: ${value}`).toEqual([]);
    }
  });
});

it('Escape hands the keyboard back to the row, and neither the page nor the list has scrolled', async () => {
  await mount(1280, 'en');
  const button = screen.getByRole('button', { name: 'Fictional Person 120' });
  const panel = screen.getByTestId('coverage-panel');
  button.scrollIntoView({ block: 'center' });
  button.focus();
  const at = [window.scrollY, panel.scrollTop];
  expect(at[1], 'non-vacuous').toBeGreaterThan(0);
  await userEvent.keyboard('{Enter}');
  await screen.findByTestId('coverage-drawer-result');
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(button);
  expect([window.scrollY, panel.scrollTop]).toEqual(at);
});
