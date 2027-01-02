/**
 * Board ef42c78b — THE ENTITLEMENT TABLE STEP'S CONTROLS IN SIX LANGUAGES, measured in a real engine (jsdom computes no
 * layout): the line above the list, the default table, the table list, and Employee Coverage in its drawer (45febbb2), at the width
 * they have in the app on a desktop of 1280 and on a phone of 390.
 *  - Nothing runs over the edge of the screen on a phone, and no word stands outside its cell on a desktop, where all ten
 *    columns of the table list fit, its actions included.
 *  - In Employee Coverage neither an employee ID nor a word of a Job Grade is split over two lines, and the heading of its list stays
 *    in view while it scrolls.
 *  - Every row of the table list starts level, from the arrow to Edit, and the heading's icon stands beside its last word.
 *  - Opening Employee Coverage moves nothing on the page behind it, and a slow answer and a filter move nothing in it outside the rows
 *    of the list, to half a pixel.
 *  - One employee in it fits, and hands the keyboard back to the row without a scroll.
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
import { CoverageLine } from '../app/admin/leave-config/entitlement-tables/coverage-line';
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
        <CoverageLine typeId={ANNUAL.id} figures={{ uncovered: 0, review: 1152, severalTables: 152 }} />
        <DefaultTableRow leaveTypeId={ANNUAL.id} returnFields={null} tables={TABLES} saved={null} />
        <EntitlementTableList
          leaveTypeId={ANNUAL.id}
          today={TODAY}
          overlapsOf={ANNUAL.name}
          ownTierRules={null}
          canAdd={false}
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
  return screen.getByTestId('main');
}
/** Employee Coverage, opened by the line above the list, once its drawer stands still. */
async function openCoverage() {
  act(() => screen.getByTestId('coverage-line-see').click());
  const dialog = await screen.findByRole('dialog');
  await atRest(dialog);
  return dialog;
}
const atRest = (dialog: HTMLElement) => act(async () => { await Promise.all(dialog.getAnimations().map((a) => a.finished)); });
const rowsAreThere = (n = page1.length) => waitFor(() => expect(screen.getAllByTestId('coverage-row')).toHaveLength(n));
const bodyOf = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-drawer-body]')!;
/** How far anything in the drawer could be slid sideways. */
const slides = (dialog: HTMLElement) => Math.max(...[dialog, bodyOf(dialog), screen.getByTestId('coverage-panel')].map((el) => el.scrollWidth - el.clientWidth));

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
/** Everything drawn in `root` but the rows of Employee Coverage. The words of the count change, so it is where they stand that counts;
 *  what holds the rows is as high as they are; a filter says what is chosen inside a button that keeps its size. */
const places = (root: HTMLElement): Place[] => {
  const panel = root.querySelector('[data-testid="coverage-panel"]');
  return [...root.querySelectorAll<HTMLElement>('*')]
    .filter((el) => el.getClientRects().length > 0 && (!panel?.contains(el) || el === panel) && !el.matches('[data-testid="coverage-filters"] button *'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const words = ['coverage-count', 'coverage-shown'].includes(el.dataset.testid ?? '');
      const holdsRows = panel !== null && el.contains(panel) && !el.matches('[data-drawer-body]');
      return { name: el.dataset.testid ?? el.tagName, at: [r.left, r.top, ...(words ? [] : holdsRows ? [r.width] : [r.width, r.height])] };
    });
};

describe.each(LOCALES)('%s', (locale) => {
  it('on a phone: nothing over the edge, every employee as labelled lines, and one employee fits', async () => {
    const main = await mount(390, locale);
    expect(runsOver(main)).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    const dialog = await openCoverage();
    await rowsAreThere();
    expect(dialog.getBoundingClientRect().width, 'it fills the phone').toBe(390);
    expect(slides(dialog), 'it needs no sideways scroll').toBeLessThanOrEqual(0);
    const shown = screen.getByTestId('coverage-shown');
    expect(shown.textContent).toMatch(/5,?000/);
    expect(shown.scrollWidth, 'how many rows are shown is read whole').toBeLessThanOrEqual(shown.clientWidth);
    act(() => screen.getByRole('button', { name: MISSING.employeeName }).click());
    await screen.findByTestId('coverage-drawer-result');
    expect(screen.getByRole('dialog'), 'in the same drawer').toBe(dialog);
    expect(slides(dialog)).toBeLessThanOrEqual(0);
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
    const dialog = await openCoverage();
    await rowsAreThere();
    expect(dialog.getBoundingClientRect().left, 'the page stays in sight beside it').toBeGreaterThanOrEqual(64);
    expect(slides(dialog), 'nine columns without a sideways scroll').toBeLessThanOrEqual(0);
    const list = screen.getByTestId('coverage-table');
    expect(getComputedStyle(list.querySelector('tr')!).display).toBe('table-row');
    expect(outsideTheirCell(list)).toEqual([]);
    const grade = screen.getByText(CAPITALS.gradeName!);
    expect(brokenWords(grade), 'a Job Grade is not split inside a word').toEqual([]);
    expect(grade.getClientRects().length, 'it takes two lines, so a word could have been split').toBeGreaterThan(1);
    for (const { employeeCode } of [CAPITALS, NINE]) expect(brokenWords(screen.getByText(employeeCode!)), `the employee ID ${employeeCode} is on one line`).toEqual([]);
    const body = bodyOf(dialog);
    body.scrollTop = 900;
    expect(body.scrollTop, 'non-vacuous').toBe(900);
    const head = list.querySelector('th')!.getBoundingClientRect();
    expect(Math.abs(head.top - body.getBoundingClientRect().top), 'the heading stays at the top, and no row shows above it').toBeLessThanOrEqual(1);
    expect(list.querySelector('thead')!.contains(document.elementFromPoint(head.left + 12, head.top + head.height / 2)), 'over the rows').toBe(true);
  });

  it.each([1280, 390] as const)('at %d, opening Employee Coverage, a slow answer and a filter move nothing outside the rows', async (window_) => {
    const main = await mount(window_, locale);
    const behind = places(main);
    expect(behind.length).toBeGreaterThan(70);
    const slowly = () => {
      let answer!: (v: unknown) => void;
      ask.list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      return (rows: unknown[], total: number) => act(async () => answer({ ok: true, value: { rows, total, totalIsCapped: false, nextCursor: null } }));
    };
    const first = slowly();
    const dialog = await openCoverage();
    expect(moved(behind, places(main)), 'the page behind it').toEqual([]);
    const before = places(dialog);
    expect(before.length).toBeGreaterThan(30);
    await first(page1, 5000);
    await rowsAreThere();
    expect(moved(before, places(dialog)), 'when the list is there').toEqual([]);
    const second = slowly();
    act(() => screen.getByRole('button', { name: RAW[locale].admin.entitlementCoverage.clearFilters }).click());
    expect(moved(before, places(dialog)), 'while the next is read').toEqual([]);
    await second([NOBODY], 1);
    await rowsAreThere(1);
    expect(moved(before, places(dialog)), 'when it is there').toEqual([]);
  });

  // The width of the two parts beside each other in a table's drawer from 1024, and on a phone.
  it.each([385, 290])('%d wide: the carry forward fields fit, and no choice moves one of them', async (width) => {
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

it('Escape hands the keyboard back to the row, and then to the line that opened the list; neither the page nor the list has scrolled', async () => {
  await mount(1280, 'en');
  act(() => screen.getByTestId('coverage-line-see').focus());
  const body = bodyOf(await openCoverage());
  await rowsAreThere();
  const button = screen.getByRole('button', { name: 'Fictional Person 120' });
  button.scrollIntoView({ block: 'center' });
  button.focus();
  const at = [window.scrollY, body.scrollTop];
  expect(at[1], 'non-vacuous').toBeGreaterThan(0);
  await userEvent.keyboard('{Enter}');
  await screen.findByTestId('coverage-drawer-result');
  expect(body.scrollTop, 'an employee is read from the top').toBe(0);
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByTestId('coverage-drawer-result')).toBeNull());
  expect(document.activeElement).toBe(button);
  expect([window.scrollY, body.scrollTop]).toEqual(at);
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('coverage-line-see')));
  expect(window.scrollY).toBe(at[0]);
});
