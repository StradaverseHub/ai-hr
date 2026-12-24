/**
 * 30c294cc, ae9af453 — Generate Entitlement step 2: how many employees the run covers, the filters, and what the rehearsal is
 * asked. Every figure here comes from the ONE dry run the screen asks for (`previewAction`).
 *
 * REWRITTEN FOR ae9af453. The Live count panel of 30c294cc is now the Employee count card, with four figures that add up
 * (matched, new entitlement, already granted, to review); the filters in use are tags above the groups; and the warning that
 * the run covers EVERY employee is worked out from the filters the form holds. Its rules are the ones 30c294cc pinned: a late
 * OLDER answer never replaces a newer one, the figures equal step 3's, 0 is 0, and Clear All Filters asks once and keeps the
 * year and the leave types.
 *
 * Fictional data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { GenerationQuestion } from '../components/leave/generate-validation';
import type { LeaveGenerationResult } from '../core/leave-generation';
import {
  FILTER, G, L, answerOf, box, choose, employeeCount, figures, generateButton, hidden, mixed, mountGenerate, openStep, pasteBox, person,
  pickMethod, posted, section, settled, stubServer, type StubServer,
} from './helpers/generate-form';

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
});

/** The step 2 of a fresh page, with its first rehearsal answered. */
async function openWho() {
  const view = mountGenerate(server);
  await openStep(view.user, 'employees');
  await settled();
  return view;
}
const card = () => screen.getByTestId('generate-employee-count');
const matchedList = () => screen.getByTestId('generate-matched');
const tags = () => within(screen.getByTestId('criteria-filter')).queryAllByRole('listitem').map((li) => li.textContent);
/** Said while no filter is in use. It keeps its place when it is not, hidden from everybody. */
const everyoneWarning = () => screen.getByTestId('criteria-everyone').getAttribute('aria-hidden') !== 'true';
const groupCount = (key: string) => screen.getByTestId('criteria-filter').querySelector(`[data-criteria-group="${key}"] h3 button > span`)?.textContent;

describe('ae9af453 · the four figures', () => {
  it('add up, and are the ones of step 3', async () => {
    const { user } = await openWho();
    // Independent of the component: 10 employees, 4 granted, 3 already granted, 2 not granted, 1 not included.
    expect(employeeCount()).toEqual({ matched: '10', granted: '4', already: '3', review: '3' });
    expect(4 + 3 + 3).toBe(mixed.employees.length);
    expect(card().textContent).toContain('employees matched');
    expect(card().textContent).toContain('Already granted for 2026');

    await openStep(user, 'validate');
    expect(figures(screen.getByTestId('generate-cards'))).toEqual({ all: '10', granted: '7', not_granted: '2', not_included: '1' });
  });

  it('0 employees reads 0, and the list says that nobody matches', async () => {
    server.answerWith(answerOf([]));
    await openWho();
    expect(employeeCount()).toEqual({ matched: '0', granted: '0', already: '0', review: '0' });
    expect(within(matchedList()).getByText(G.matched.nobody)).toBeTruthy();
  });

  it('while a new answer is worked out the last figures stay, and the card says so', async () => {
    const { user } = await openWho();
    let release: (result: LeaveGenerationResult) => void = () => {};
    server.answerWith(() => new Promise<LeaveGenerationResult>((resolve) => { release = resolve; }));
    await choose(user, 'Department', 'Finance');
    expect(card().getAttribute('aria-busy')).toBe('true');
    expect(within(card()).getByText(L.adjustmentsMatchedPending)).toBeTruthy();
    expect(employeeCount().matched).toBe('10');
    await waitFor(() => expect(server.last().criteria).toEqual({ departmentIds: ['d1'] }));
    release(answerOf([person(1, 'granted')]));
    await settled();
    expect(employeeCount()).toEqual({ matched: '1', granted: '1', already: '0', review: '0' });
    expect(within(card()).queryByText(L.adjustmentsMatchedPending)).toBeNull();
  });

  it('r287: a rehearsal that FAILS says so and shows no figure; Try again asks again', async () => {
    server.preview.mockRejectedValueOnce(new Error('invalid input syntax for type uuid'));
    const { user } = await openWho();
    expect(within(card()).getByText(L.generateMatchedUnknown)).toBeTruthy();
    expect(within(card()).queryByText(L.adjustmentsMatchedPending), 'a failure is not still working it out').toBeNull();
    expect(employeeCount()).toEqual({ matched: '—', granted: '—', already: '—', review: '—' });
    expect(within(matchedList()).queryAllByRole('listitem')).toHaveLength(0);

    await user.click(within(card()).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(employeeCount().matched).toBe('10'));
  });
});

describe('ae9af453 · matched employees', () => {
  it('lists exactly the employees the rehearsal found, with Employee ID and position, 25 at a time, and finds the last one', async () => {
    server.answerWith(answerOf(Array.from({ length: 60 }, (_, i) => person(i + 1, 'granted', { name: `Fictional ${String(i + 1).padStart(2, '0')}` }))));
    const { user } = await openWho();
    const list = within(matchedList());
    const names = () => list.queryAllByRole('listitem').map((li) => li.textContent);
    expect(list.getByRole('heading', { name: 'Matched employees (60)' })).toBeTruthy();
    expect(names()).toHaveLength(25);
    expect(names()[0]).toBe('Fictional 01EMP-9001 · Technician');
    expect(list.getByText('1 to 25 of 60')).toBeTruthy();
    // The filters decide the list, so nobody can be removed from it here.
    expect(list.queryAllByRole('checkbox')).toHaveLength(0);
    expect(list.getAllByRole('button').map((b) => b.textContent)).toEqual(['Previous', 'Next']);

    await user.click(list.getByRole('button', { name: 'Next' }));
    await user.click(list.getByRole('button', { name: 'Next' }));
    expect(list.getByText('51 to 60 of 60')).toBeTruthy();
    expect(names()).toHaveLength(10);

    await user.type(list.getByRole('searchbox', { name: G.search }), 'emp9037');
    expect(names()).toEqual(['Fictional 37EMP-9037 · Technician']);
    await user.type(list.getByRole('searchbox', { name: G.search }), 'x');
    expect(names()).toEqual(['No employee matches “emp9037x”.']);
  });
});

describe('30c294cc · the sequence guard', () => {
  it('a late OLDER answer does not overwrite a newer one', async () => {
    const waiting: { question: GenerationQuestion; resolve: (r: LeaveGenerationResult) => void }[] = [];
    server.answerWith((question) => new Promise<LeaveGenerationResult>((resolve) => { waiting.push({ question, resolve }); }));
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await waitFor(() => expect(waiting).toHaveLength(1)); // no filter
    await choose(user, 'Department', 'Finance');
    await waitFor(() => expect(waiting).toHaveLength(2));
    expect(waiting[1].question.criteria).toEqual({ departmentIds: ['d1'] });

    // The NEWER answer arrives first, then the OLDER, slower one, which must be dropped whole.
    waiting[1].resolve(answerOf([person(1, 'granted'), person(2, 'granted')]));
    await settled();
    waiting[0].resolve(answerOf([1, 2, 3, 4, 5].map((n) => person(n, 'granted'))));
    await new Promise((r) => setTimeout(r, 50));
    expect(employeeCount()).toEqual({ matched: '2', granted: '2', already: '0', review: '0' });

    await openStep(user, 'validate');
    expect(figures(screen.getByTestId('generate-cards')).all).toBe('2');
    expect(section('validate').textContent).toContain('Department: Finance');
  });
});

describe('ae9af453 · "this run covers EVERY employee" follows the filters the form holds', () => {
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
    const before = server.preview.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Department' }));
    await user.type(screen.getByRole('searchbox', { name: FILTER.search }), 'fin');
    expect(everyoneWarning()).toBe(true);
    await user.keyboard('{Escape}');
    await user.type(screen.getByRole('searchbox', { name: FILTER.find }), 'hired');
    expect(everyoneWarning()).toBe(true);
    await new Promise((r) => setTimeout(r, 400));
    expect(server.preview.mock.calls.length, 'and asks no rehearsal').toBe(before);
  });

  it('a date typed and removed again brings it back', async () => {
    await openWho();
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-01-01' } });
    expect(everyoneWarning()).toBe(false);
    expect(tags()).toEqual(['Hired on or after: 01 Jan 2020']);
    fireEvent.change(box('hiredFrom'), { target: { value: '' } });
    expect(everyoneWarning()).toBe(true);
  });

  it('the filters survive a change to Pick individually and back, with the warning still right', async () => {
    const { user } = await openWho();
    await choose(user, 'Department', 'Finance');
    fireEvent.change(box('minYearsOfService'), { target: { value: '3' } });
    await settled();
    await pickMethod(user, 'individual');
    expect(screen.queryByRole('button', { name: 'Department' }), 'the filters are put away').toBeNull();
    await settled();
    expect(server.last()).toMatchObject({ targetMode: 'individual', criteria: {}, employmentIds: [] });

    await pickMethod(user, 'criteria');
    expect(tags()).toEqual(['Department: Finance', 'Years of service, at least: 3']);
    expect(hidden('departmentIds')).toEqual(['d1']);
    expect(box('minYearsOfService').value).toBe('3');
    expect(everyoneWarning()).toBe(false);
    await settled();
    expect(server.last()).toMatchObject({ targetMode: 'criteria', criteria: { departmentIds: ['d1'], minYearsOfService: '3' }, employmentIds: [] });
  });
});

describe('30c294cc · Clear All Filters and the group headings', () => {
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

  it('empties every filter, keeps the year and the leave types, and asks exactly one rehearsal', async () => {
    const { user } = mountGenerate(server);
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await choose(user, G.types.label, 'Annual Leave');
    await openStep(user, 'employees');
    await choose(user, 'Department', 'Finance');
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-01-01' } });
    fireEvent.change(box('minYearsOfService'), { target: { value: '3' } });
    await settled();
    expect(server.last().criteria).toEqual({ departmentIds: ['d1'], hiredFrom: '2020-01-01', minYearsOfService: '3' });
    const before = server.preview.mock.calls.length;

    await user.click(screen.getByRole('button', { name: L.generateClearAllFilters }));
    await settled();
    expect(server.last()).toEqual({ year: 2025, leaveTypeIds: ['lt-annual'], targetMode: 'criteria', criteria: {}, employmentIds: [] });
    await new Promise((r) => setTimeout(r, 400));
    expect(server.preview.mock.calls.length).toBe(before + 1);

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

describe('ae9af453 · Pick individually', () => {
  it('the card counts the employees chosen, picked and pasted, once the rehearsal of them has answered', async () => {
    server.answerWith((question) => answerOf(question.employmentIds.map((id, i) => person(i, 'granted', { employmentId: id }))));
    const { user } = await openWho();
    await pickMethod(user, 'individual');
    await settled();
    expect(employeeCount().matched).toBe('0');
    expect(card().textContent).toContain('employees selected');
    expect(screen.queryByTestId('generate-matched'), 'the picker lists who is selected').toBeNull();

    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.type(pasteBox(), 'EMP-0008');
    await waitFor(() => expect(employeeCount().matched).toBe('2'), { timeout: 5000 });
  });

  it('the count of one method is never shown under the other', async () => {
    const { user } = await openWho();
    expect(employeeCount().matched).toBe('10');
    const never = vi.fn(() => new Promise<LeaveGenerationResult>(() => {}));
    server.answerWith(never);
    await pickMethod(user, 'individual');
    expect(employeeCount().matched, '10 matched the filters; nobody has been picked').toBe('—');
  });
});
