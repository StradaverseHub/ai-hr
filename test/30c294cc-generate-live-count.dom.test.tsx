/**
 * 30c294cc, ae9af453, 470dbc9d: Generate Entitlement step 2, WHO IS SELECTED: how many, the list of them, the filters, and what the
 * server is asked.
 *
 * REWRITTEN FOR 470dbc9d revision 2. The figures of a rehearsal are gone with the preview step, withdrawn at the reporter's request:
 * the block says who is selected and nothing about what the run will do for them. The rules 30c294cc and ae9af453 pinned stay: a late
 * OLDER answer never replaces a newer one, step 3 has the same number, 0 is 0, a failure is said and asks again, the warning that the
 * run covers EVERY employee follows the filters the form holds, and Clear All Filters asks once and keeps the year and the leave types.
 *
 * Fictional data only.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { GenerationQuestion } from '../components/leave/generate-selection';
import {
  FILTER, G, L, box, choices, choose, employee, generateButton, hidden, messages, mountGenerate, openStep, pasteBox, pickMethod, posted, selectedBlock,
  selectedCount, selectedRows, settled, staff, stubServer, type Selected, type StubServer,
} from './helpers/generate-form';

const PAGES = messages.pagination;
const COLUMNS = messages.admin.leave.adjustmentsCriteria;
let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
});

/** Step 2 of a fresh page, answered. */
async function openWho(method: 'tables' | 'criteria' | 'individual' = 'criteria') {
  const view = mountGenerate(server);
  await openStep(view.user, 'employees');
  if (method !== 'tables') await pickMethod(view.user, method);
  await settled();
  return view;
}
const head = () => selectedBlock().querySelector('p[role="status"]')!;
const names = () => selectedRows().map((tr) => tr.querySelector('td span')!.textContent);
const range = () => [...selectedBlock().querySelectorAll('p[role="status"]')].at(-1)!.textContent;
const tags = () => within(screen.getByTestId('criteria-filter')).queryAllByRole('listitem').map((li) => li.textContent);
/** Said while no filter is in use. It keeps its place when it is not, hidden from everybody. */
const everyoneWarning = () => screen.getByTestId('criteria-everyone').getAttribute('aria-hidden') !== 'true';
const groupCount = (key: string) => screen.getByTestId('criteria-filter').querySelector(`[data-criteria-group="${key}"] h3 button > span`)?.textContent;

describe('470dbc9d: the three ways to choose, one list', () => {
  it('starts with everybody in the entitlement tables, and says how many are in none, with the way to them', async () => {
    server.answerWith({ all: staff(48), outside: { employees: 7, leaveType: { id: '99999999-9999-4999-8999-999999999999', name: 'Annual Leave' } } });
    await openWho('tables');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: G.who.byTables }).checked).toBe(true);
    expect(server.last()).toEqual({ year: 2026, leaveTypeIds: [], targetMode: 'tables', criteria: {}, employmentIds: [] });
    expect(head().textContent).toBe('48 employees selected in the entitlement tables of these leave types');
    const outside = screen.getByTestId('generate-outside');
    expect(outside.textContent).toContain('7 employees are in no entitlement table of these leave types, so this run leaves them out.');
    const link = within(outside).getByRole('link', { name: 'Show who is in no Annual Leave table' });
    expect(link.getAttribute('href')).toContain('99999999-9999-4999-8999-999999999999');
    expect(link.getAttribute('href')).toContain('status=uncovered');
  });

  it('nobody outside the tables is said too, and the other two ways say nothing of the tables', async () => {
    const { user } = await openWho('tables');
    expect(screen.getByTestId('generate-outside').textContent).toBe(G.selected.outsideNone);
    await pickMethod(user, 'criteria');
    expect(screen.queryByTestId('generate-outside')).toBeNull();
    await pickMethod(user, 'individual');
    expect(screen.queryByTestId('generate-outside')).toBeNull();
  });

  it('each says how its employees were chosen', async () => {
    const { user } = await openWho();
    expect(head().textContent).toBe('10 employees selected with no filter chosen');
    await choose(user, 'Department', 'Finance');
    await settled();
    expect(head().textContent).toBe('10 employees selected by these filters');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await settled();
    expect(head().textContent).toBe('1 employee selected picked one by one');
  });

  it('the list has the name with the Employee ID, the company, the department and the position, and no word on success', async () => {
    server.answerWith({ all: [employee(1), employee(2, { employeeCode: null, department: null, position: null })] });
    await openWho();
    const table = within(selectedBlock()).getByRole('table', { name: G.selected.title });
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([L.generateIssuesEmployee, COLUMNS.company, COLUMNS.department, COLUMNS.position]);
    expect(selectedRows().map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))).toEqual([
      ['Fictional Person 0001FP-0001', 'Fictional Sdn Bhd', 'Finance', 'Technician'],
      ['Fictional Person 0002–', 'Fictional Sdn Bhd', '–', '–'],
    ]);
    expect(selectedBlock().textContent).not.toMatch(/success|fail|receive|eligib|review/i);
  });
});

describe('the number and the list', () => {
  it('are the ones of step 3', async () => {
    const { user } = await openWho();
    expect(selectedCount()).toBe('10');
    expect(names()).toEqual(staff(10).map((r) => r.name));
    await openStep(user, 'process');
    expect(choices().employees).toContain('10 employees');
  });

  it('0 employees reads 0, and the list says that nobody matches', async () => {
    server.answerWith({ all: [] });
    const { user } = await openWho();
    expect(selectedCount()).toBe('0');
    expect(within(selectedBlock()).getByText(G.selected.nobodyFilters)).toBeTruthy();
    await pickMethod(user, 'tables');
    await settled();
    expect(within(selectedBlock()).getByText(G.selected.nobodyTables)).toBeTruthy();
  });

  it('while a new answer is read the last page stays, dimmed, and the block says that it is busy', async () => {
    const { user } = await openWho();
    let release: (selected: Selected) => void = () => {};
    server.answerWith(() => new Promise<Selected>((resolve) => { release = resolve; }));
    await choose(user, 'Department', 'Finance');
    expect(selectedBlock().getAttribute('aria-busy')).toBe('true');
    expect(selectedCount(), 'the last answer, not an empty block').toBe('10');
    expect(selectedRows()).toHaveLength(10);
    expect(selectedBlock().querySelector('tbody')!.className).toContain('opacity-60');
    await waitFor(() => expect(server.last().criteria).toEqual({ departmentIds: ['d1'] }));
    release({ all: staff(1) });
    await settled();
    expect(selectedCount()).toBe('1');
    expect(selectedBlock().querySelector('tbody')!.className).not.toContain('opacity-60');
  });

  it('r287: an answer that FAILS is said, with no number and nobody listed; Try again asks again', async () => {
    server.select.mockRejectedValueOnce(new Error('invalid input syntax for type uuid'));
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await settled();
    expect(within(selectedBlock()).getByText(L.generateMatchedUnknown, { exact: false })).toBeTruthy();
    expect(within(selectedBlock()).queryByText(L.adjustmentsMatchedPending), 'a failure is not still working it out').toBeNull();
    expect(selectedCount()).toBeNull();
    expect(selectedRows()).toHaveLength(0);
    await user.click(within(head() as HTMLElement).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(selectedCount()).toBe('10'));
  });

  it('a page of 25, the next one from the server, and the search finds one by name or Employee ID', async () => {
    server.answerWith({ all: staff(60) });
    const { user } = await openWho();
    const list = within(selectedBlock());
    expect(names()).toHaveLength(25);
    expect(range()).toBe('1 to 25 of 60');
    // The filters decide the list, so nobody can be removed from it here.
    expect(list.queryAllByRole('checkbox')).toHaveLength(0);
    await user.click(list.getByRole('button', { name: PAGES.nextPage }));
    await waitFor(() => expect(range()).toBe('26 to 50 of 60'));
    await user.click(list.getByRole('button', { name: PAGES.nextPage }));
    await waitFor(() => expect(range()).toBe('51 to 60 of 60'));
    expect(names()).toHaveLength(10);
    expect(server.select.mock.calls.map(([p]) => p.after).filter(Boolean)).toEqual(['e-25', 'e-50']);
    expect(selectedCount(), 'the number is of everybody, whatever page is shown').toBe('60');

    await user.type(list.getByRole('searchbox', { name: G.search }), 'fp0037');
    await waitFor(() => expect(names()).toEqual(['Fictional Person 0037']));
    expect(selectedCount(), 'a search changes the list and not who is selected').toBe('60');
    await user.type(list.getByRole('searchbox', { name: G.search }), 'x');
    await waitFor(() => expect(list.getByText('No employee matches “fp0037x”.')).toBeTruthy());
  });

  it('598a34e2: the list is one named box that Tab reaches; other employees start at the first, the same ones stay where HR was', async () => {
    server.answerWith({ all: staff(60) });
    const { user } = await openWho();
    const list = within(selectedBlock());
    const place = list.getByRole('region', { name: G.selected.title });
    expect(place.tabIndex).toBe(0);
    expect(within(place).getByRole('table', { name: G.selected.title })).toBeTruthy();
    expect(within(place).queryByRole('button'), 'the page buttons stand outside it').toBeNull();

    place.scrollTop = 120;
    await choose(user, 'Department', 'Finance');
    await settled();
    expect(names()[0], 'read again, the same employees').toBe('Fictional Person 0001');
    expect(place.scrollTop, 'the same employees').toBe(120);

    await user.click(list.getByRole('button', { name: PAGES.nextPage }));
    await waitFor(() => expect(range()).toBe('26 to 50 of 60'));
    expect(place.scrollTop, 'another page').toBe(0);

    place.scrollTop = 120;
    await user.type(list.getByRole('searchbox', { name: G.search }), 'fp0037');
    await waitFor(() => expect(names()).toEqual(['Fictional Person 0037']));
    expect(place.scrollTop, 'another search').toBe(0);

    await user.clear(list.getByRole('searchbox', { name: G.search }));
    await waitFor(() => expect(names()).toHaveLength(25));
    place.scrollTop = 120;
    await pickMethod(user, 'tables');
    await settled();
    expect(place.scrollTop, 'another way of choosing').toBe(0);
  });

  it('nothing is asked before step 2 is open, and nothing in the block is a field of the form', async () => {
    const { user } = mountGenerate(server);
    await new Promise((r) => setTimeout(r, 350));
    expect(server.select).not.toHaveBeenCalled();
    await openStep(user, 'employees');
    await settled();
    expect(server.select).toHaveBeenCalledTimes(1);
    expect(selectedBlock().querySelectorAll('[name]')).toHaveLength(0);
  });
});

describe('30c294cc: the sequence guard', () => {
  it('a late OLDER answer does not overwrite a newer one', async () => {
    const waiting: { question: GenerationQuestion; resolve: (r: Selected) => void }[] = [];
    server.answerWith((question) => new Promise<Selected>((resolve) => { waiting.push({ question, resolve }); }));
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await waitFor(() => expect(waiting).toHaveLength(1)); // everybody in the tables
    await pickMethod(user, 'criteria');
    await choose(user, 'Department', 'Finance');
    await waitFor(() => expect(waiting.at(-1)!.question.criteria).toEqual({ departmentIds: ['d1'] }));

    // The NEWER answer arrives first, then the OLDER, slower one, which must be dropped whole.
    waiting.at(-1)!.resolve({ all: staff(2) });
    await settled();
    waiting[0].resolve({ all: staff(5) });
    await new Promise((r) => setTimeout(r, 50));
    expect(selectedCount()).toBe('2');
    expect(selectedRows()).toHaveLength(2);

    await openStep(user, 'process');
    expect(choices().employees).toBe('2 employees Department: Finance. Change');
  });

  it('step 3 gives a number only for the choices it stands beside, and the button does not wait for it', async () => {
    const { user } = await openWho();
    server.answerWith(() => new Promise<Selected>(() => {}));
    await choose(user, 'Department', 'Finance');
    await openStep(user, 'process');
    expect(choices().employees, 'ten people were selected by other filters').toBe(`${L.adjustmentsMatchedPending} Department: Finance. Change`);
    expect(generateButton()!.disabled).toBe(false);
  });
});

describe('ae9af453: "this run covers EVERY employee" follows the filters the form holds', () => {
  it('is there with no filter, goes with the first one, and is back when the last one is removed by its tag', async () => {
    const { user } = await openWho();
    expect(everyoneWarning()).toBe(true);
    expect(screen.getByTestId('criteria-everyone').textContent).toBe(L.generateEveryoneWarning);

    await choose(user, 'Department', 'Finance', 'Warehouse');
    expect(everyoneWarning()).toBe(false);
    expect(tags()).toEqual(['Department: Finance', 'Department: Warehouse']);

    await user.click(screen.getByRole('button', { name: 'Remove Department: Finance' }));
    expect(everyoneWarning()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Remove Department: Warehouse' }));
    expect(everyoneWarning(), 'this is the case the old screen got wrong').toBe(true);
    expect(hidden('departmentIds')).toEqual([]);
    await settled();
    expect(server.last().criteria).toEqual({});
  });

  it('typing in the search box of a filter, or in Find a filter, is not a filter', async () => {
    const { user } = await openWho();
    const before = server.select.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Department' }));
    await user.type(screen.getByRole('searchbox', { name: FILTER.search }), 'fin');
    expect(everyoneWarning()).toBe(true);
    await user.keyboard('{Escape}');
    await user.type(screen.getByRole('searchbox', { name: FILTER.find }), 'hired');
    expect(everyoneWarning()).toBe(true);
    await new Promise((r) => setTimeout(r, 400));
    expect(server.select.mock.calls.length, 'and asks nothing').toBe(before);
  });

  it('a date typed and removed again brings it back', async () => {
    await openWho();
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-01-01' } });
    expect(everyoneWarning()).toBe(false);
    expect(tags()).toEqual(['Hired on or after: 01 Jan 2020']);
    fireEvent.change(box('hiredFrom'), { target: { value: '' } });
    expect(everyoneWarning()).toBe(true);
  });

  it('the filters survive a change to another way and back, with the warning still right', async () => {
    const { user } = await openWho();
    await choose(user, 'Department', 'Finance');
    fireEvent.change(box('minYearsOfService'), { target: { value: '3' } });
    await settled();
    for (const other of ['individual', 'tables'] as const) {
      await pickMethod(user, other);
      expect(screen.queryByRole('button', { name: 'Department' }), 'the filters are put away').toBeNull();
      if (other === 'tables') {
        await settled();
        expect(server.last()).toMatchObject({ targetMode: 'tables', criteria: {}, employmentIds: [] });
      }
      await pickMethod(user, 'criteria');
      expect(tags()).toEqual(['Department: Finance', 'Years of service, at least: 3']);
      expect(hidden('departmentIds')).toEqual(['d1']);
      expect(box('minYearsOfService').value).toBe('3');
      expect(everyoneWarning()).toBe(false);
      await settled();
      expect(server.last()).toMatchObject({ targetMode: 'criteria', criteria: { departmentIds: ['d1'], minYearsOfService: '3' }, employmentIds: [] });
    }
  });
});

describe('30c294cc: Clear All Filters and the group headings', () => {
  it('a group heading counts what is chosen in it, whether or not the group is open', async () => {
    const { user } = await openWho();
    expect(groupCount('company')).toBe(FILTER.noneChosen);
    expect(groupCount('service')).toBe(FILTER.noneChosen);
    // The service group starts CLOSED (only the first one opens).
    expect(screen.getByRole('button', { name: /Service Information/ }).getAttribute('aria-expanded')).toBe('false');
    await choose(user, 'Department', 'Finance', 'Warehouse');
    expect(groupCount('company')).toBe('1 chosen');
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-01-01' } });
    fireEvent.change(box('minYearsOfService'), { target: { value: '3' } });
    expect(groupCount('service')).toBe('2 chosen');
  });

  it('empties every filter, keeps the year and the leave types, and asks exactly once', async () => {
    const { user } = mountGenerate(server);
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await choose(user, G.types.label, 'Annual Leave');
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await choose(user, 'Department', 'Finance');
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-01-01' } });
    fireEvent.change(box('minYearsOfService'), { target: { value: '3' } });
    await settled();
    expect(server.last().criteria).toEqual({ departmentIds: ['d1'], hiredFrom: '2020-01-01', minYearsOfService: '3' });
    const before = server.select.mock.calls.length;

    await user.click(screen.getByRole('button', { name: L.generateClearAllFilters }));
    await settled();
    expect(server.last()).toEqual({ year: 2025, leaveTypeIds: ['lt-annual'], targetMode: 'criteria', criteria: {}, employmentIds: [] });
    await new Promise((r) => setTimeout(r, 400));
    expect(server.select.mock.calls.length).toBe(before + 1);

    expect(tags()).toEqual([]);
    expect(everyoneWarning()).toBe(true);
    expect(box('hiredFrom').value).toBe('');
    expect(box('minYearsOfService').value).toBe('');
    expect(hidden('leaveTypeIds')).toEqual(['lt-annual']);

    await openStep(user, 'process');
    await user.click(generateButton()!);
    await waitFor(() => expect(server.action).toHaveBeenCalledTimes(1));
    expect(posted(server.action.mock.calls[0][0])).toEqual([
      ['year', '2025'],
      ['leaveTypeIds', 'lt-annual'],
      ['targetMode', 'criteria'],
      ['targetModeRadio', 'on'],
      ['hiredFrom', ''],
      ['minYearsOfService', ''],
    ]);
  });
});

describe('ae9af453: Pick employees one by one', () => {
  it('counts the employees chosen, picked and pasted, once the server has answered for them', async () => {
    const { user } = await openWho('individual');
    expect(selectedCount()).toBe('0');
    expect(within(selectedBlock()).getByText(L.generateEmployeeNonePicked)).toBeTruthy();
    expect(server.asked.filter((q) => q.targetMode === 'individual'), 'nobody is picked, so nothing is asked').toEqual([]);

    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.type(pasteBox(), 'EMP-0008');
    await waitFor(() => expect(selectedCount()).toBe('2'), { timeout: 5000 });
    expect(names()).toEqual(['Irwin Tan', 'Nadia Rahim']);
  });

  it('the number of one way is never shown under another', async () => {
    const { user } = await openWho();
    expect(selectedCount()).toBe('10');
    server.answerWith(() => new Promise<Selected>(() => {}));
    await pickMethod(user, 'individual');
    expect(selectedCount(), '10 matched the filters; nobody has been picked').toBe('0');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    expect(selectedCount(), 'and nobody else is given as the one picked').toBeNull();
    expect(selectedRows()).toHaveLength(0);
  });
});
