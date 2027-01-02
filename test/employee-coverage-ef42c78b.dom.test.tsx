/**
 * Board ef42c78b — THE ENTITLEMENT TABLE STEP'S OWN CONTROLS, RENDERED: the line above the list of tables, Employee Coverage and one
 * employee in it, the look-up across leave types, the default table and the table list. What each asks the server, what it
 * writes in the address, what it says, and where the keyboard is afterwards.
 *
 * 45febbb2: one line stands where four figures did, and Employee Coverage is a drawer that is read when somebody opens it.
 *
 * The numbers and answers are the reader's own (test/entitlement-coverage-ef42c78b.test.ts); the real pages in a real browser,
 * and that nothing on them moves, are test/entitlement-tables-page-ef42c78b-rendered.test.ts. Names are examples only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
const ask = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), rules: vi.fn(), tables: vi.fn(), search: vi.fn(), saveDefault: vi.fn() }));
vi.mock('../app/admin/leave-config/entitlement-tables/coverage-actions', () => ({
  listEntitlementCoverageAction: ask.list,
  readEntitlementCoverageAction: ask.detail,
  explainEntitlementCoverageAction: ask.rules,
  readEmployeeTablesAction: ask.tables,
}));
vi.mock('../app/admin/leave-config/employee-picker-actions', () => ({ searchEmployeePicksAction: ask.search }));
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: ask.saveDefault }));
// 1472380d: the list hosts the Overlapped Tables panel, whose server actions are proven in test/entitlement-overlap-*.
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));

import en from '../messages/en.json';
import { coverageViewFrom } from '../app/admin/leave-config/entitlement-tables/coverage-address';
import { CoverageLine } from '../app/admin/leave-config/entitlement-tables/coverage-line';
import { EmployeeCoverage } from '../app/admin/leave-config/entitlement-tables/coverage-section';
import { DefaultTableRow } from '../app/admin/leave-config/entitlement-tables/default-table-row';
import { EntitlementTableList } from '../app/admin/leave-config/entitlement-tables/entitlement-table-list';
import { GoToLinkedPart } from '../app/admin/leave-config/entitlement-tables/go-to-linked-part';
import { EmployeeLookUp } from '../app/admin/leave-config/entitlement-tables/look-up';
import { OpenTableFromHash } from '../app/admin/leave-config/entitlement-tables/open-table-from-hash';
import { TabSaveBar, TabSavePanel, type SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { employeeCoverageHref, employeeEntitlementHref, entitlementTableHref, newEntitlementTableHref } from '../lib/leave-configuration-tabs';
import { addressNow as wholeAddress, openAddress, router } from './helpers/address-store';
import {
  ANNUAL, CLERKS, COMPANY, COVERAGE_PATH, COVERED, EVERYONE_ELSE, EXECUTIVES, GRADE, MISSING, NOBODY, SECTIONS, SEVERAL, TABLES, TODAY,
  detailOf, rowOf, serviceRange, tableRow, uuid,
} from './helpers/entitlement-coverage-screens';

const c = en.admin.entitlementCoverage;
const tt = en.admin.entitlementTemplates;
/** The address without the leave type and its step (10581fd1), which nothing here may leave; the look-up is on every leave type's page. */
function addressNow() {
  const { view, ...rest } = wholeAddress();
  expect(view, 'still on Entitlement Table').toBe(new URLSearchParams(window.location.search).has('leaveType') ? 'tables' : undefined);
  return rest;
}
const pageOf = (rows: unknown[], over: object = {}) => ({ ok: true, value: { rows, total: rows.length, totalIsCapped: false, nextCursor: null, ...over } });
const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>
      {node}
    </NextIntlClientProvider>,
  );
const FOLLOWING = { ids: [uuid(2)], href: '/admin/leave-config/leave-credit/rules' };
/** Employee Coverage, asked for. */
const LIST = `${COVERAGE_PATH}&coverage=1`;
const coverage = (over: Partial<Parameters<typeof EmployeeCoverage>[0]> = {}) => (
  <EmployeeCoverage leaveType={ANNUAL} tables={TABLES} sections={SECTIONS} today={TODAY} hasOwnEligibility={false} following={FOLLOWING} {...over} />
);
const lastAsked = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];
const rowButton = (name: string) => screen.getByRole('button', { name });
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((td) => td.querySelector(':scope > :last-child')!.textContent);

beforeEach(() => {
  for (const f of Object.values(ask)) f.mockReset();
  ask.list.mockResolvedValue(pageOf([COVERED, SEVERAL, MISSING, NOBODY]));
  ask.detail.mockResolvedValue({ ok: true, value: detailOf(COVERED) });
  ask.tables.mockResolvedValue({ ok: true, value: null });
  openAddress(COVERAGE_PATH);
});

describe('the line above the list of tables', () => {
  const figures = (over: Partial<NonNullable<Parameters<typeof CoverageLine>[0]['figures']>>) => ({ uncovered: 0, review: 0, severalTables: 0, ...over });

  it.each([
    ['nobody is without a table', figures({})],
    ['the only employees to check are in two tables, which the list says itself', figures({ review: 4, severalTables: 4 })],
  ])('is not there when %s', (_, none) => {
    const { container } = show(<CoverageLine typeId={ANNUAL.id} figures={none} />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ['receive no table', figures({ uncovered: 14 }), '14 employees receive no table. See names.', 'uncovered'],
    ['is one without a table', figures({ uncovered: 1 }), '1 employee receives no table. See names.', 'uncovered'],
    ['receive only the default table while a detail is missing, without those in two tables', figures({ review: 6, severalTables: 4 }),
      '2 employees receive only the default table, and a detail of their profiles is missing. See names.', 'review'],
  ] as const)('says how many employees %s, with the way to their names', (_, some, sentence, status) => {
    show(<CoverageLine typeId={ANNUAL.id} figures={some} />);
    expect(screen.getByTestId('coverage-line')).toHaveTextContent(sentence);
    expect(screen.getByRole('link', { name: 'See names.' }), 'a new tab opens the same list').toHaveAttribute('href', employeeCoverageHref(ANNUAL.id, { status }));
    expect(screen.queryByRole('dialog'), 'nothing opens by itself').toBeNull();
  });

  it('opens its own employees with the keyboard, without a server draw, drops every other filter, and Escape hands the keyboard back', async () => {
    const user = userEvent.setup();
    // A filter left in an old address, and a table that is not there any more.
    openAddress(`${COVERAGE_PATH}&q=tan&grade=${GRADE}&editTemplate=${uuid(77)}`);
    show(<><CoverageLine typeId={ANNUAL.id} figures={figures({ uncovered: 3 })} />{coverage()}</>);
    const see = screen.getByTestId('coverage-line-see');
    act(() => see.focus());
    await user.keyboard('{Enter}');
    expect(addressNow()).toEqual({ coverage: '1', status: 'uncovered' });
    expect(await screen.findByRole('dialog', { name: c.title })).toHaveTextContent(ANNUAL.name);
    await waitFor(() => expect(lastAsked(ask.list)).toMatchObject({ leaveTypeId: ANNUAL.id, cursor: null, filter: { q: '', statuses: ['uncovered'], gradeIds: [] } }));
    expect([router.refresh, router.push, router.replace].flatMap((f) => f.mock.calls)).toEqual([]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(addressNow()).toEqual({});
    expect(see).toHaveFocus();
  });

  it('that could not be read says so, offers another try, and leaves the rest of the page working', async () => {
    show(<CoverageLine typeId={ANNUAL.id} figures={null} />);
    expect(screen.getByTestId('coverage-unread')).toHaveTextContent(c.figuresFailed);
    await userEvent.setup().click(screen.getByRole('button', { name: c.tryAgain }));
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.refresh, 'the frame is not drawn again').not.toHaveBeenCalled();
  });
});

describe('a link to a part of the page', () => {
  /** jsdom has no layout: every part stands far below the window here. That the page really gets there is the rendered test's. */
  const goneTo: string[] = [];
  beforeEach(() => {
    goneTo.length = 0;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 5000, left: 0, top: 5000, right: 100, bottom: 5100, width: 100, height: 100, toJSON: () => null });
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      goneTo.push(this.id);
    });
    return () => vi.restoreAllMocks();
  });
  const parts = (
    <>
      <section id="table-carry-compare" />
      <section id="new-entitlement-table" />
      <div id={`table-${CLERKS.lineageId}`} tabIndex={-1} data-testid="clerks-row" />
      {coverage()}
      <OpenTableFromHash tables={[CLERKS.lineageId]} canCreate />
      <GoToLinkedPart />
    </>
  );

  it.each([
    ['the link of another page', employeeCoverageHref(ANNUAL.id, { status: 'uncovered' })],
    ['a saved link from when the list stood under the tables', `${employeeCoverageHref(ANNUAL.id, { status: 'uncovered' })}#employee-coverage`],
  ])('%s opens Employee Coverage on its employees, and the page behind it stays where it is', async (_, href) => {
    openAddress(href);
    show(parts);
    const dialog = await screen.findByRole('dialog', { name: c.title });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await screen.findAllByTestId('coverage-row');
    expect(lastAsked(ask.list)).toMatchObject({ filter: { statuses: ['uncovered'] } });
    expect(window.location.hash).toBe('');
    await userEvent.setup().click(screen.getByRole('button', { name: c.clearFilters }));
    await waitFor(() => expect(addressNow()).toEqual({ coverage: '1' }));
    expect(goneTo).toEqual([]);
  });

  it('the old place alone opens the whole list; for a leave type without a table it opens nothing', async () => {
    openAddress(`${COVERAGE_PATH}#employee-coverage`);
    const { unmount } = show(parts);
    expect(await screen.findByRole('dialog', { name: c.title })).toBeVisible();
    expect(addressNow()).toEqual({ coverage: '1' });
    unmount();
    openAddress(`${COVERAGE_PATH}#employee-coverage`);
    show(<OpenTableFromHash tables={[]} canCreate={false} />);
    expect([addressNow(), window.location.hash]).toEqual([{}, '']);
  });

  it('a table named in an employee\'s answer closes the drawer, and its row has the keyboard', async () => {
    openAddress(`${LIST}&employee=${COVERED.employmentId}`);
    show(parts);
    await screen.findByTestId('coverage-drawer-result');
    act(() => window.history.pushState(null, '', entitlementTableHref(ANNUAL.id, CLERKS.lineageId)));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Radix hands the focus back in a task of its own.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(goneTo).toEqual([`table-${CLERKS.lineageId}`]);
    expect(screen.getByTestId('clerks-row')).toHaveFocus();
  });

  it('a table and the carry forward comparison, also from a link on the page itself', () => {
    openAddress(entitlementTableHref(ANNUAL.id, CLERKS.lineageId));
    show(parts);
    expect(goneTo).toEqual([`table-${CLERKS.lineageId}`]);
    act(() => window.history.pushState(null, '', `${COVERAGE_PATH}&carryCompare=1#table-carry-compare`));
    expect(goneTo).toEqual([`table-${CLERKS.lineageId}`, 'table-carry-compare']);
  });

  it.each(['', '#new-entitlement-table', '#table-gone'])('leaves an address ending in "%s" alone', (ending) => {
    openAddress(`${COVERAGE_PATH}${ending}`);
    show(parts);
    expect(goneTo).toEqual([]);
  });
});

describe('Employee Coverage', () => {
  beforeEach(() => openAddress(LIST));

  it('shows the nine columns of each employee, and why one is uncovered or needs a look', async () => {
    show(coverage());
    const rows = await screen.findAllByTestId('coverage-row');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(Object.values(c.column));
    expect(cells(rows[0])).toEqual(['FX-0001', 'Fictional Person 1', 'Fictional Trading Sdn Bhd', 'Fictional Executive', 'Full time', EXECUTIVES.name, '3 years', '18.00 days', c.status.covered]);
    expect(cells(rows[1]).at(-1)).toBe(`${c.status.review}Fits 2 tables`);
    expect(cells(rows[2])).toEqual(['FX-0003', 'Fictional Person 3', 'Fictional Trading Sdn Bhd', c.notRecorded, 'Full time', EVERYONE_ELSE.name, 'Under 1 year', '14.00 days', `${c.status.review}Missing employee profile information: Job Grade`]);
    expect(cells(rows[3])).toEqual([c.notRecorded, 'Fictional Person 4', 'Fictional Trading Sdn Bhd', 'Fictional Executive', c.notRecorded, c.noTable, '1 year', c.noTable, `${c.status.uncovered}${c.reason.noMatch}${c.notEligible}`]);
    for (const row of rows) expect(within(row).getAllByRole('cell').at(-1)!.querySelector('svg'), 'a word and an icon').not.toBeNull();
    expect(screen.getByTestId('coverage-count')).toHaveTextContent('4 employees');
    expect(screen.queryByTestId('coverage-own-eligibility')).toBeNull();
  });

  it('is read when somebody opens it and not before, once, and says when the leave type has a rule of its own', async () => {
    openAddress(COVERAGE_PATH);
    show(coverage({ hasOwnEligibility: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ask.list).not.toHaveBeenCalled();
    act(() => window.history.pushState(null, '', LIST));
    await screen.findAllByTestId('coverage-row');
    expect(ask.list).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('coverage-own-eligibility')).toHaveTextContent(c.ownEligibility);
  });

  it('closes with Back and with Escape, which leave nothing of it in the address, and is read anew when it is opened again', async () => {
    const user = userEvent.setup();
    openAddress(COVERAGE_PATH);
    show(coverage());
    act(() => window.history.pushState(null, '', `${LIST}&table=${CLERKS.lineageId}&status=review`));
    await screen.findAllByTestId('coverage-row');
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(addressNow()).toEqual({});
    act(() => window.history.pushState(null, '', `${LIST}&table=${CLERKS.lineageId}&status=review`));
    await screen.findAllByTestId('coverage-row');
    expect(ask.list).toHaveBeenCalledTimes(2);
    const steps = window.history.length;
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(addressNow(), 'a table in it would mark that table on the step').toEqual({});
    expect(window.history.length, 'closing is no step of its own').toBe(steps);
  });

  it('leaves its place to a table the address opens', () => {
    openAddress(`${LIST}&editTemplate=${CLERKS.lineageId}`);
    show(coverage());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ask.list).not.toHaveBeenCalled();
  });

  it('keeps the page a person is reading while the next is on its way, then goes there and back', async () => {
    const user = userEvent.setup();
    ask.list.mockResolvedValueOnce(pageOf([COVERED, SEVERAL], { total: 120, nextCursor: SEVERAL.employmentId }));
    show(coverage());
    await screen.findByText('Fictional Person 1');
    expect(screen.getByRole('button', { name: c.previousPage })).toBeDisabled();
    let answer!: (v: unknown) => void;
    ask.list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await user.click(screen.getByRole('button', { name: c.nextPage }));
    expect(addressNow()).toEqual({ coverage: '1', cursor: SEVERAL.employmentId });
    expect(lastAsked(ask.list)).toMatchObject({ cursor: SEVERAL.employmentId });
    expect(screen.getByText('Fictional Person 1'), 'still there').toBeVisible();
    expect(screen.getByTestId('coverage-panel')).toHaveAttribute('aria-busy', 'true');
    await act(async () => answer(pageOf([rowOf(51)], { total: 120 })));
    expect(screen.getByText('Fictional Person 51')).toBeVisible();
    expect(screen.queryByText('Fictional Person 1')).toBeNull();
    expect(screen.getByTestId('coverage-shown')).toHaveTextContent('Showing 1 of 120, 50 at a time');
    expect(screen.getByRole('button', { name: c.nextPage })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: c.previousPage }));
    expect(addressNow()).toEqual({ coverage: '1' });
  });

  it('narrows by the filters, each written in the address, and starts again from the first page', async () => {
    const user = userEvent.setup();
    openAddress(`${LIST}&cursor=${uuid(1002)}`);
    show(coverage());
    await screen.findAllByTestId('coverage-row');
    const clear = screen.getByRole('button', { name: c.clearFilters });
    expect(clear).toBeDisabled();
    const pick = async (filter: string, option: string) => {
      const trigger = within(screen.getByTestId('coverage-filters')).getByRole('button', { name: filter });
      await user.click(trigger);
      await user.click(screen.getByRole('checkbox', { name: option }));
      await user.keyboard('{Escape}');
      expect(trigger, 'the keyboard stays with the filter').toHaveFocus();
    };
    await pick(c.filter.grade, 'Fictional Executive');
    expect(addressNow()).toEqual({ coverage: '1', grade: GRADE });
    await pick('Company', 'Fictional Trading Sdn Bhd');
    await pick(c.filter.type, 'Part time');
    await pick(c.filter.table, CLERKS.name);
    await pick(c.filter.status, c.status.review);
    await waitFor(() =>
      expect(lastAsked(ask.list)).toEqual({
        leaveTypeId: ANNUAL.id, cursor: null,
        filter: { q: '', companyIds: [COMPANY], gradeIds: [GRADE], employmentTypes: ['part_time'], tableLineageIds: [CLERKS.lineageId], statuses: ['review'] },
      }),
    );
    await user.click(clear);
    expect(addressNow()).toEqual({ coverage: '1' });
    expect(clear).toBeDisabled();
  });

  // 1deea391: that the lists stand on top of the table is measured in test/coverage-filter-list-1deea391-rendered.test.ts.
  it('gives every filter list a scrollbar that is always drawn', async () => {
    const user = userEvent.setup();
    show(coverage());
    const triggers = within(screen.getByTestId('coverage-filters')).getAllByRole('button');
    expect(triggers).toHaveLength(5);
    for (const trigger of triggers) {
      await user.click(trigger);
      const options = screen.getAllByRole('checkbox')[0].closest('label')!.parentElement!;
      expect([...options.classList]).toEqual(['max-h-56', 'min-h-0', 'overflow-y-auto', 'report-scroll']);
      await user.click(trigger);
    }
  });

  it('searches as somebody types, once they pause, and adds no step to Back', async () => {
    const user = userEvent.setup();
    show(coverage());
    await screen.findAllByTestId('coverage-row');
    const steps = window.history.length;
    await user.type(screen.getByRole('searchbox', { name: c.search }), 'fx-00');
    expect(addressNow()).toEqual({ coverage: '1' });
    await waitFor(() => expect(addressNow()).toEqual({ coverage: '1', q: 'fx-00' }));
    await waitFor(() => expect(lastAsked(ask.list)).toMatchObject({ filter: { q: 'fx-00' } }));
    expect(ask.list, 'one question for the word, not one for each letter').toHaveBeenCalledTimes(2);
    expect(window.history.length).toBe(steps);
  });

  it('says in words that there is nobody to show, and which kind of nobody', async () => {
    ask.list.mockResolvedValue(pageOf([]));
    openAddress(`${LIST}&status=uncovered`);
    show(coverage());
    expect(await screen.findByTestId('coverage-empty')).toHaveTextContent('Every active employee in the companies you manage receives an entitlement table.');
    act(() => window.history.pushState(null, '', `${LIST}&status=uncovered&q=zz`));
    await waitFor(() => expect(screen.getByTestId('coverage-empty')).toHaveTextContent('matches these filters'));
  });

  it('a list that could not be read says why inside its own panel, and Try again asks the same question', async () => {
    const user = userEvent.setup();
    ask.list.mockResolvedValueOnce({ ok: false, error: 'The service is busy. Try again.' }).mockRejectedValueOnce(new Error('network'));
    show(coverage());
    const failed = await screen.findByRole('alert');
    expect(screen.getByTestId('coverage-panel')).toContainElement(failed);
    expect(failed).toHaveTextContent('The service is busy. Try again.');
    await user.click(within(failed).getByRole('button', { name: c.tryAgain }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(c.listFailed));
    await user.click(screen.getByRole('button', { name: c.tryAgain }));
    await screen.findAllByTestId('coverage-row');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(new Set(ask.list.mock.calls.map(([q]) => JSON.stringify(q))).size).toBe(1);
  });

  it('takes nothing from an address it does not know', () => {
    const view = coverageViewFrom(new URLSearchParams(`coverage=1&status=paid&status=review&company=x&grade=${GRADE}&type=<b>&cursor=nobody&employee=1`));
    expect(view).toEqual({ asked: true, cursor: null, employee: null, asOf: null, filter: { q: '', companyIds: [], gradeIds: [GRADE], employmentTypes: [], tableLineageIds: [], statuses: ['review'] } });
    // `table` on its own marks a table in the list of the step, as an older link means it.
    expect(coverageViewFrom(new URLSearchParams(`table=${CLERKS.lineageId}`))).toMatchObject({ asked: false, filter: {} });
  });
});

describe('one employee', () => {
  const open = async (detail: ReturnType<typeof detailOf>) => {
    ask.detail.mockResolvedValue({ ok: true, value: detail });
    openAddress(`${LIST}&status=${detail.status}&employee=${detail.employmentId}`);
    show(coverage());
    return screen.findByRole('dialog', { name: detail.employeeName });
  };
  const facts = (dialog: HTMLElement) => Object.fromEntries([...dialog.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]));

  it('takes the place of the list with the keyboard; Escape and Back to the list put the keyboard back on that row without a scroll', async () => {
    const user = userEvent.setup();
    openAddress(`${LIST}&q=person`);
    show(coverage());
    await screen.findAllByTestId('coverage-row');
    ask.detail.mockResolvedValue({ ok: true, value: detailOf(SEVERAL) });
    act(() => rowButton('Fictional Person 2').focus());
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Fictional Person 2' });
    expect(addressNow()).toEqual({ coverage: '1', q: 'person', employee: SEVERAL.employmentId });
    expect(dialog).toHaveTextContent('Employee ID FX-0002');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(lastAsked(ask.detail)).toEqual({ leaveTypeId: ANNUAL.id, employmentId: SEVERAL.employmentId });
    expect(screen.getAllByRole('dialog'), 'no drawer on a drawer').toHaveLength(1);
    expect(screen.getByTestId('employee-coverage'), 'the list waits behind it, out of sight').toHaveClass('hidden');
    const button = rowButton('Fictional Person 2');
    const back = async (leave: () => Promise<void>) => {
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      await leave();
      expect(screen.getByRole('dialog', { name: c.title })).toBeVisible();
      expect(addressNow(), 'the list keeps its place').toEqual({ coverage: '1', q: 'person' });
      expect(screen.getByTestId('employee-coverage')).not.toHaveClass('hidden');
      expect(button).toHaveFocus();
      const calls = focus.mock.calls.filter((_, i) => focus.mock.contexts[i] === button);
      expect(calls).toEqual([[{ preventScroll: true }]]);
      focus.mockRestore();
    };
    await back(() => user.keyboard('{Escape}'));
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog', { name: 'Fictional Person 2' });
    await back(() => user.click(screen.getByRole('button', { name: c.back })));
    expect(ask.list, 'the list was not read again').toHaveBeenCalledTimes(1);
  });

  it('opened by a link that names only the employee has no list behind it: Escape closes it, and the whole list is one press away', async () => {
    const user = userEvent.setup();
    ask.detail.mockResolvedValue({ ok: true, value: detailOf(COVERED) });
    const link = employeeEntitlementHref(COVERED.employmentId, { leaveTypeId: ANNUAL.id });
    openAddress(link);
    show(coverage());
    await screen.findByRole('dialog', { name: COVERED.employeeName });
    expect(ask.list, 'no list is read for it').not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(addressNow()).toEqual({});
    act(() => window.history.pushState(null, '', link));
    await user.click(await screen.findByRole('button', { name: c.back }));
    expect(addressNow()).toEqual({ coverage: '1' });
    expect(await screen.findAllByTestId('coverage-row')).toHaveLength(4);
  });

  it('covered by a selection: the table, the selection in words with its date and service limits, the range and why', async () => {
    const dialog = await open(
      detailOf(COVERED, { matches: [{ ruleId: uuid(41), lineageId: EXECUTIVES.lineageId, tableName: EXECUTIVES.name, named: false, criteria: { gradeIds: [GRADE], hiredFrom: '2020-01-01', minYearsOfService: 2 } }] }),
    );
    await within(dialog).findByTestId('coverage-drawer-result');
    expect(facts(dialog)).toEqual({
      Company: 'Fictional Trading Sdn Bhd', [c.column.jobGrade]: 'Fictional Executive', [c.column.employmentType]: 'Full time', [c.hireDate]: '15-Mar-2023',
      [c.column.applicableTable]: EXECUTIVES.name,
      [c.matchingCriteria]: 'Job Grade: Fictional Executive; Hired from: 01-Jan-2020; Minimum years of service: 2',
      [c.column.yearsOfService]: '3 years (range: 2 to less than 5 years)',
      [c.column.entitledDays]: '18.00 days for a full year',
    });
    expect(within(dialog).getByRole('link', { name: EXECUTIVES.name })).toHaveAttribute('href', entitlementTableHref(ANNUAL.id, EXECUTIVES.lineageId));
    expect(within(dialog).getByTestId('coverage-drawer-why')).toHaveTextContent(`${EXECUTIVES.name} is used because this employee matches its employee selection.`);
    expect(within(dialog).getByRole('link', { name: c.openProfile })).toHaveAttribute('href', `/admin/personnel/${COVERED.employmentId}`);
    // The list behind this view is out of sight, with a filter whose name has one of these words.
    expect(within(dialog).getByTestId('employee-coverage')).toHaveClass('hidden');
    expect(within(within(dialog).getByTestId('coverage-drawer')).queryByRole('button', { name: /save|assign/i }), 'nothing is assigned here').toBeNull();
  });

  it.each([
    ['sole', c.via.sole, c.why.sole],
    ['default', c.via.default, c.why.default],
  ] as const)('covered by the %s table', async (via, matching, why) => {
    const dialog = await open(detailOf(rowOf(5, { table: EVERYONE_ELSE }), { via, winReason: null, matches: [], defaultTable: 'in_force' }));
    expect(await within(dialog).findByTestId('coverage-drawer-why')).toHaveTextContent(why);
    expect(facts(dialog)[c.matchingCriteria]).toBe(matching);
  });

  it('matching several tables: which is used, the others with a link each once, and what to edit', async () => {
    const match = (n: number, table: typeof EXECUTIVES) => ({ ruleId: uuid(n), lineageId: table.lineageId, tableName: table.name, named: n === 43, criteria: { gradeIds: [GRADE] } });
    const dialog = await open(detailOf(SEVERAL, { winReason: 'more_specific', matches: [match(41, EXECUTIVES), match(42, EXECUTIVES), match(43, CLERKS), match(44, CLERKS)] }));
    const why = await within(dialog).findByTestId('coverage-drawer-why');
    for (const text of [c.why.several, `${EXECUTIVES.name} is used because its employee selection has narrower conditions.`, c.why.editOne]) expect(why).toHaveTextContent(text);
    expect(within(why).getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${CLERKS.name} also matches, by ${tt.coversNamed}.`]);
    expect(within(why).getByRole('link', { name: CLERKS.name })).toHaveAttribute('href', entitlementTableHref(ANNUAL.id, CLERKS.lineageId));
  });

  it('only the default table while a detail is missing', async () => {
    const dialog = await open(detailOf(MISSING, { via: 'default', winReason: null, matches: [], defaultTable: 'in_force' }));
    const why = await within(dialog).findByTestId('coverage-drawer-why');
    expect(why).toHaveTextContent(c.why.defaultUsed);
    expect(why).toHaveTextContent('Job Grade is not recorded, and at least one table selects by it.');
  });

  it.each([
    ['none', c.noDefault],
    ['stopped', c.defaultStopped],
  ] as const)('no table and a default table that is %s: says both, and that the leave type leaves this employee out', async (defaultTable, sentence) => {
    const dialog = await open(detailOf(NOBODY, { defaultTable }));
    const why = await within(dialog).findByTestId('coverage-drawer-why');
    for (const text of [c.why.none, c.why.noMatch, sentence]) expect(why).toHaveTextContent(text);
    expect(facts(dialog)).toMatchObject({ [c.column.applicableTable]: c.noTable, [c.column.entitledDays]: c.noTable });
    expect(dialog).toHaveTextContent('not eligible for this leave type');
  });

  it('answers for another day, and today again leaves the address', async () => {
    const dialog = await open(detailOf(COVERED));
    await within(dialog).findByTestId('coverage-drawer-result');
    const day = () => dialog.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(day()).toHaveValue(TODAY);
    fireEvent.change(day(), { target: { value: '0202-01-01' } });
    expect(addressNow(), 'a year still being typed is no question').not.toHaveProperty('asOf');
    ask.detail.mockResolvedValue({ ok: true, value: null });
    fireEvent.change(day(), { target: { value: '2027-06-01' } });
    expect(addressNow()).toMatchObject({ asOf: '2027-06-01', employee: COVERED.employmentId });
    expect(await within(dialog).findByTestId('coverage-drawer-nobody')).toHaveTextContent('was not employed on 01-Jun-2027');
    expect(lastAsked(ask.detail)).toMatchObject({ asOf: '2027-06-01' });
    ask.detail.mockResolvedValue({ ok: true, value: detailOf(COVERED) });
    fireEvent.change(day(), { target: { value: TODAY } });
    expect(addressNow()).not.toHaveProperty('asOf');
    expect(await within(dialog).findByTestId('coverage-drawer-result')).toBeVisible();
  });

  it('reads the other leave types and every table checked only when they are opened', async () => {
    const user = userEvent.setup();
    ask.tables.mockResolvedValue({
      ok: true,
      value: {
        employee: { id: COVERED.employmentId, name: COVERED.employeeName, employeeCode: COVERED.employeeCode },
        rows: [
          { leaveTypeId: ANNUAL.id, leaveTypeName: ANNUAL.name, eligible: true, tableName: EXECUTIVES.name, tableLineageId: EXECUTIVES.lineageId, via: 'rule', ruleName: 'Executives', hasTables: true },
          { leaveTypeId: uuid(3), leaveTypeName: 'Medical Leave', eligible: false, tableName: 'Medical Table', tableLineageId: uuid(34), via: 'rule', ruleName: 'Everyone in Trading', hasTables: true },
          { leaveTypeId: uuid(2), leaveTypeName: 'Replacement Leave', eligible: true, tableName: null, tableLineageId: null, via: null, ruleName: null, hasTables: false },
        ],
      },
    });
    ask.rules.mockResolvedValue({ ok: false, error: '' });
    const dialog = await open(detailOf(COVERED));
    await within(dialog).findByTestId('coverage-drawer-result');
    expect([ask.tables, ask.rules].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    const part = within(dialog).getByRole('button', { name: c.otherLeaveTypes });
    expect(part).toHaveAttribute('aria-expanded', 'false');
    await user.click(part);
    expect(part).toHaveAttribute('aria-expanded', 'true');
    const list = await within(dialog).findByTestId('employee-tables');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      `Medical Leave${c.notEligible}Medical TableBy Everyone in Trading`,
      `Replacement Leave${c.fromReplacementCredits}`,
    ]);
    expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([employeeEntitlementHref(COVERED.employmentId, { leaveTypeId: uuid(3) }), FOLLOWING.href]);
    await user.click(within(dialog).getByRole('button', { name: c.everyTableChecked }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(c.employeeFailed);
    expect(ask.rules).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('button', { name: c.everyTableChecked }), 'the keyboard is on a part that is open').toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('coverage-drawer'), 'and Escape still goes back to the list').toBeNull());
  });
});

describe('look up one employee, for every leave type', () => {
  const ALL = '/admin/leave-config/entitlement-tables';
  const answer = {
    employee: { id: COVERED.employmentId, name: COVERED.employeeName, employeeCode: COVERED.employeeCode },
    rows: [{ leaveTypeId: ANNUAL.id, leaveTypeName: ANNUAL.name, eligible: true, tableName: null, tableLineageId: null, via: null, ruleName: null, hasTables: true }],
  };
  beforeEach(() => {
    ask.search.mockResolvedValue({ ok: true, value: { rows: [{ id: COVERED.employmentId, name: COVERED.employeeName, employeeCode: 'FX-0001', position: 'Fictional Officer' }], next: null, total: { count: 1, capped: false } } });
    ask.tables.mockResolvedValue({ ok: true, value: answer });
    openAddress(ALL);
  });

  it('searches, answers, goes back to the search, and closes back to its button', async () => {
    const user = userEvent.setup();
    show(<EmployeeLookUp today={TODAY} following={FOLLOWING} />);
    expect(ask.search, 'nothing is read before it is opened').not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: c.lookUp });
    await user.click(button);
    expect(addressNow()).toEqual({ lookup: '1' });
    const dialog = await screen.findByRole('dialog', { name: c.lookUp });
    await user.type(within(dialog).getByRole('searchbox', { name: c.search }), 'person');
    await user.click(await within(dialog).findByRole('button', { name: /Fictional Person 1/ }));
    expect(addressNow()).toEqual({ lookup: '1', q: 'person', employee: COVERED.employmentId });
    expect(await within(dialog).findByTestId('employee-tables')).toHaveTextContent(`${ANNUAL.name}${c.noTableForEmployee}`);
    expect(within(dialog).getByRole('link', { name: ANNUAL.name })).toHaveAttribute('href', employeeEntitlementHref(COVERED.employmentId, { leaveTypeId: ANNUAL.id }));
    await user.click(within(dialog).getByRole('button', { name: c.anotherEmployee }));
    expect(addressNow()).toEqual({ lookup: '1', q: 'person' });
    expect(within(dialog).getByRole('searchbox', { name: c.search })).toHaveValue('person');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(addressNow()).toEqual({});
    expect(button).toHaveFocus();
  });

  it('a link that names an employee opens with the answer, on its day', async () => {
    openAddress(`${ALL}?employee=${COVERED.employmentId}&asOf=2026-01-01`);
    show(<EmployeeLookUp today={TODAY} following={FOLLOWING} />);
    expect(await screen.findByTestId('employee-tables')).toBeVisible();
    expect(ask.tables).toHaveBeenCalledWith({ employmentId: COVERED.employmentId, asOf: '2026-01-01' });
    expect(ask.search).not.toHaveBeenCalled();
  });

  it('somebody the administrator may not see is nobody', async () => {
    ask.tables.mockResolvedValue({ ok: true, value: null });
    openAddress(`${ALL}?employee=${uuid(9999)}`);
    show(<EmployeeLookUp today={TODAY} following={FOLLOWING} />);
    expect(await screen.findByTestId('look-up-nobody')).toHaveTextContent('is not in a company you manage');
  });
});

// 10581fd1 — a card of the leave type's one Save: it has no Save of its own.
describe('the default table', () => {
  const saveTab = vi.fn<SaveLeaveTypeTab>();
  beforeEach(() => void saveTab.mockReset().mockImplementation(async (input) => ({ ok: true, saved: input.cards.length })));
  const underTheBar = (node: ReactNode) => (
    <TabSavePanel leaveTypeId={ANNUAL.id} saveTab={saveTab} step="tables" steps={[{ view: 'tables', label: 'Entitlement Table' }]} onDiscard={() => {}} onSaved={() => {}}>
      <TabSaveBar />
      <div data-leave-step="tables">{node}</div>
    </TabSavePanel>
  );
  const row = (saved: Parameters<typeof DefaultTableRow>[0]['saved']) => underTheBar(<DefaultTableRow leaveTypeId={ANNUAL.id} returnFields={<input type="hidden" name="tablesLeaveTypeId" value={ANNUAL.id} />} tables={TABLES} saved={saved} />);
  const topSave = () => screen.getByRole('button', { name: en.admin.leave.save });
  it('waits for a change, then the one Save posts what the old form posted', async () => {
    const user = userEvent.setup();
    show(row({ ...EVERYONE_ELSE, inForce: true }));
    const select = screen.getByRole('combobox', { name: tt.defaultRow.title });
    expect(screen.getAllByRole('button', { name: /save/i }), 'the one Save').toEqual([topSave()]);
    expect(select).toHaveValue(EVERYONE_ELSE.lineageId);
    expect(topSave()).toBeDisabled();
    expect(screen.queryByTestId('default-table-note')).toBeNull();
    await user.selectOptions(select, EXECUTIVES.name);
    await waitFor(() => expect(topSave()).toBeEnabled());
    await user.click(topSave());
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(ask.saveDefault).not.toHaveBeenCalled();
    const [{ cards }] = saveTab.mock.calls[0];
    expect(cards.map((card) => card.kind)).toEqual(['defaultTable']);
    expect(cards[0].entries).toEqual([['tablesLeaveTypeId', ANNUAL.id], ['leaveTypeId', ANNUAL.id], ['defaultTemplateLineageId', EXECUTIVES.lineageId]]);
  });
  it('that is stopped stays chosen and says so; none says so', () => {
    const { unmount } = show(row({ lineageId: uuid(39), name: 'Old Table', inForce: false }));
    expect(screen.getByRole('combobox')).toHaveDisplayValue('Old Table (not in use today)');
    expect(topSave(), 'opening it is no change').toBeDisabled();
    expect(screen.getByTestId('default-table-note')).toHaveTextContent('Old Table is the default table, but it is not in use today.');
    unmount();
    show(row(null));
    expect(screen.getByRole('combobox')).toHaveDisplayValue(tt.defaultRow.none);
    expect(screen.getByTestId('default-table-note')).toHaveTextContent(tt.defaultRow.notConfigured);
  });
});

describe('the table list', () => {
  const months = { method: 'fixed', percent: null, days: 6, expiryMode: 'months', expiryMonths: 3, expiryMonth: null, expiryDay: null } as never;
  const list = (rows: ReturnType<typeof tableRow>[], earlier: ReturnType<typeof tableRow>[] = [], highlight?: string) => (
    <EntitlementTableList leaveTypeId={ANNUAL.id} today={TODAY} rows={rows} earlier={earlier} ownTierRules={null} highlight={highlight} canAdd />
  );
  const texts = (id: string) => within(screen.getByTestId(`entitlement-table-row-${id}`)).getAllByRole('cell').map((td) => td.textContent);

  it('one row a version: today\'s, a later one, and the settings in words', () => {
    show(
      list([
        tableRow({ isDefault: true, until: '2026-12-31' }),
        tableRow({ id: 'v2', status: 'upcoming', validFrom: '2027-01-01', carry: months, anchor: false, bands: [serviceRange(0, null, 20, { maxBalanceDays: 30 })] }),
        tableRow({ id: 'v3', lineageId: CLERKS.lineageId, name: CLERKS.name, employees: null, carry: { ...(months as object), method: 'none' } as never, bands: [serviceRange(0, 5, 14, { maxBalanceDays: 20 }), serviceRange(5, null, 14)] }),
      ]),
    );
    expect(texts('v1')).toEqual(['', `${EXECUTIVES.name}${tt.defaultTableBadge}`, '01-Jan-2026until 31-Dec-2026Current', 'Job Grade: Fictional Executive', '21', '14.00 to 22.00 days3 ranges', tt.list.typeSetting, tt.list.typeSetting, tt.bandNoLimit, 'Edit']);
    expect(texts('v2')).toEqual(['', EXECUTIVES.name, '01-Jan-2027Upcoming', 'Job Grade: Fictional Executive', 'From 01-Jan-2027', '20.00 days1 range', 'Fixed days, up to 6.00', '3 months after the year ends', '30.00 days', 'Edit']);
    expect(texts('v3').slice(4, 9)).toEqual(['—', '14.00 days2 ranges', tt.tableCarryMethodNone, '—', tt.list.perRange]);
    expect(screen.getAllByRole('columnheader', { hidden: false }).slice(0, 10)).toHaveLength(10);
  });

  it('opens a version\'s ranges with the keyboard, each with its own figures', async () => {
    const user = userEvent.setup();
    show(list([tableRow({ carry: months, note: 'It is used by 2 records.', bands: [serviceRange(0, 2, 14, { employees: 9 }), serviceRange(2, null, 18, { carryForwardDays: 8, maxBalanceDays: 10, employees: 12 })] })]));
    const toggle = screen.getByRole('button', { name: `Service ranges of ${EXECUTIVES.name}` });
    const ranges = screen.getByTestId('entitlement-table-ranges-v1');
    expect(ranges).not.toBeVisible();
    act(() => toggle.focus());
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveFocus();
    expect(ranges).toBeVisible();
    const body = within(screen.getByTestId('entitlement-tiers-v1')).getAllByRole('row').slice(1).map((tr) => within(tr).getAllByRole('cell').slice(1).map((td) => td.textContent));
    expect(body).toEqual([['14.00 days', '6.00 days', tt.bandNoLimit, '9'], ['18.00 days', '8.00 days', '10.00 days', '12']]);
    expect(ranges, 'a limit below the entitlement is said').toHaveTextContent(/Maximum/);
    expect(screen.getByTestId(`entitlement-table-note-${EXECUTIVES.lineageId}`)).toHaveTextContent('It is used by 2 records.');
    await user.keyboard('{Enter}');
    expect(ranges).not.toBeVisible();
  });

  it('Employees Covered lists exactly that table\'s employees', async () => {
    openAddress(`${COVERAGE_PATH}&status=review`);
    show(list([tableRow()]));
    const count = screen.getByTestId(`entitlement-table-employees-${EXECUTIVES.lineageId}`);
    expect(count).toHaveAccessibleName(`21 employees receive ${EXECUTIVES.name}. See them.`);
    expect(count).toHaveAttribute('href', employeeCoverageHref(ANNUAL.id, { table: EXECUTIVES.lineageId }));
    await userEvent.setup().click(count);
    expect(addressNow()).toEqual({ coverage: '1', table: EXECUTIVES.lineageId });
  });

  it('keeps earlier versions out of the way until they are asked for, or a link names one', async () => {
    const earlier = [tableRow({ id: 'old', lineageId: CLERKS.lineageId, name: CLERKS.name, status: 'historical', until: '2025-12-31' })];
    const { unmount } = show(list([tableRow()], earlier));
    const toggle = screen.getByTestId('entitlement-earlier-toggle');
    expect(toggle).toHaveTextContent('1 version, kept for reference');
    expect(screen.getByTestId('entitlement-table-row-old')).not.toBeVisible();
    await userEvent.setup().click(toggle);
    expect(screen.getByTestId('entitlement-table-row-old')).toBeVisible();
    unmount();
    show(list([tableRow()], earlier, CLERKS.lineageId));
    expect(screen.getByTestId('entitlement-table-row-old')).toBeVisible();
  });

  it('no table yet: says so, with a way to add one', () => {
    show(list([]));
    expect(screen.getByTestId('entitlement-tables-none')).toHaveTextContent(tt.list.none);
    expect(screen.getByRole('link', { name: tt.list.add })).toHaveAttribute('href', newEntitlementTableHref(ANNUAL.id));
  });
});
