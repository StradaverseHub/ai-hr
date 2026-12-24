/** 864b2f2d / ae9af453: the employee picker (components/employee-picker.tsx) inside a form: what it posts, that the server
 *  answers the search, the pages and the pasted list, and that an old answer never replaces a newer one. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import messages from '../messages/en.json';
import { EmployeePicker, useEmployeePick, type ResolvePasted, type SearchEmployees } from '../components/employee-picker';
import type { EmployeePick } from '../packs/leave/service';

const person = (n: number): EmployeePick => ({ id: `id-${n}`, name: `Fictional Person ${String(n).padStart(2, '0')}`, employeeCode: `EMP-${n}`, position: 'Technician' });
const everyone = Array.from({ length: 45 }, (_, i) => person(i + 1));

const search = vi.fn<SearchEmployees>();
const resolve = vi.fn<ResolvePasted>();
const formChange = vi.fn();
const submit = vi.fn();
let last: ReturnType<typeof useEmployeePick>;

beforeEach(() => {
  formChange.mockReset();
  submit.mockReset();
  search.mockReset().mockImplementation(async (input) => {
    const found = everyone.filter((e) => e.name.includes(input.search));
    const from = input.after ? found.findIndex((e) => e.id === input.after!.id) + 1 : 0;
    const rows = input.all ? found : found.slice(from, from + 20);
    const end = rows[rows.length - 1];
    return { ok: true, value: { rows, next: !input.all && from + 20 < found.length ? { name: end.name, id: end.id } : null, total: { count: found.length, capped: false } } };
  });
  resolve.mockReset().mockImplementation(async ({ pasted }) => {
    const tokens = pasted.split(/[\s,]+/).filter(Boolean);
    const employees = everyone.filter((e) => tokens.includes(e.employeeCode!));
    return { ok: true, value: {
      ids: tokens.map((t) => employees.find((e) => e.employeeCode === t)?.id ?? t),
      unmatched: tokens.filter((t) => !employees.some((e) => e.employeeCode === t)), employees,
    } };
  });
});

function Screen() {
  const pick = useEmployeePick(resolve);
  const [active, setActive] = useState(true);
  last = pick;
  return (
    <form aria-label="flow" onChange={formChange} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <button type="button" onClick={() => setActive((a) => !a)}>Change method</button>
      <EmployeePicker pick={pick} search={search} active={active} />
      <button type="submit">Send</button>
    </form>
  );
}
const mount = async () => {
  render(<NextIntlClientProvider locale="en" messages={messages}><Screen /></NextIntlClientProvider>);
  await screen.findByText('1 to 20 of 45');
};
const list = () => within(screen.getByRole('region', { name: 'Choose employees' }));
const selected = () => within(screen.getByRole('region', { name: 'Selected employees' }));
const posted = () => [...new FormData(screen.getByRole<HTMLFormElement>('form', { name: 'flow' })).entries()].filter(([, v]) => v !== '');

describe('employee picker', () => {
  it('shows name, Employee ID and position, a page at a time', async () => {
    const user = userEvent.setup();
    await mount();
    expect(list().getAllByRole('checkbox')).toHaveLength(20);
    expect(list().getByRole('checkbox', { name: /Fictional Person 01/ }).closest('label')).toHaveTextContent('EMP-1 · Technician');
    expect(list().getByRole('button', { name: 'Previous' })).toBeDisabled();
    await user.click(list().getByRole('button', { name: 'Next' }));
    await list().findByText('21 to 40 of 45');
    expect(search).toHaveBeenLastCalledWith({ search: '', after: { name: 'Fictional Person 20', id: 'id-20' } });
    await user.click(list().getByRole('button', { name: 'Next' }));
    await list().findByText('41 to 45 of 45');
    expect(list().getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(list().getByRole('button', { name: 'Previous' }));
    await list().findByText('21 to 40 of 45');
    await user.click(list().getByRole('button', { name: 'Previous' }));
    await list().findByText('1 to 20 of 45');
    expect(list().getByRole('checkbox', { name: /Fictional Person 01/ })).toBeInTheDocument();
  });

  it('posts one employmentIds for each person picked, kept when the search moves on', async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(list().getByRole('checkbox', { name: /Fictional Person 03/ }));
    await user.type(list().getByRole('searchbox'), 'Person 45{Enter}');
    await list().findByText('1 to 1 of 1');
    await user.click(list().getByRole('checkbox', { name: /Fictional Person 45/ }));
    expect(posted()).toEqual([['employmentIds', 'id-3'], ['employmentIds', 'id-45']]);
    expect(last.ids).toEqual(['id-3', 'id-45']);
    await user.click(selected().getByRole('button', { name: 'Remove Fictional Person 03' }));
    expect(posted()).toEqual([['employmentIds', 'id-45']]);
    await user.click(list().getByRole('checkbox', { name: /Fictional Person 45/ }));
    expect(posted()).toEqual([]);
    expect(submit, 'Enter searches and never sends the form').not.toHaveBeenCalled();
    expect(formChange, 'the form hears nothing').not.toHaveBeenCalled();
  });

  it('Select all matching takes every match, not only the page on screen', async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(list().getByRole('button', { name: 'Select all matching' }));
    await waitFor(() => expect(last.ids).toHaveLength(45));
    expect(search).toHaveBeenLastCalledWith({ search: '', after: null, all: true });
    expect(screen.getByTestId('employee-picker-count')).toHaveTextContent('45 employees');
    await user.click(selected().getByRole('button', { name: 'Clear All' }));
    expect(last.ids).toEqual([]);
  });

  it('is not offered when more match than can be taken at once', async () => {
    search.mockResolvedValue({ ok: true, value: { rows: everyone.slice(0, 20), next: { name: 'x', id: 'id-20' }, total: { count: 1000, capped: true } } });
    render(<NextIntlClientProvider locale="en" messages={messages}><Screen /></NextIntlClientProvider>);
    await screen.findByText('1 to 20 of 1,000+');
    expect(list().getByRole('button', { name: 'Select all matching' })).toBeDisabled();
  });

  it('reads a pasted list on the server, names what it could not read, and posts the text as typed', async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(list().getByRole('checkbox', { name: /Fictional Person 03/ }));
    await user.type(screen.getByRole('textbox', { name: 'Or paste Employee IDs' }), 'EMP-3, EMP-7 EMP-999');
    expect(last.pending, 'not read yet').toBe(true);
    expect(last.ids).toEqual(['id-3']);
    await screen.findByText('Not recognised, so these will match nobody: EMP-999');
    expect(last.pending).toBe(false);
    expect(last.ids, 'one person picked and pasted is one person').toEqual(['id-3', 'id-7', 'EMP-999']);
    expect(selected().getByText('Fictional Person 07').closest('li')).toHaveTextContent('Pasted');
    expect(screen.getByTestId('employee-picker-count')).toHaveTextContent('2 employees');
    expect(posted()).toEqual([['employmentIds', 'id-3'], ['employmentIdsRaw', 'EMP-3, EMP-7 EMP-999']]);
    expect(formChange).not.toHaveBeenCalled();
  });

  it('says when the pasted list could not be read, and reads it again', async () => {
    const user = userEvent.setup();
    await mount();
    resolve.mockRejectedValueOnce(new Error('offline'));
    await user.type(screen.getByRole('textbox', { name: 'Or paste Employee IDs' }), 'EMP-7');
    await screen.findByText(/The pasted list could not be read\./);
    expect(last.error).toBe('');
    expect(last.ids).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(last.ids).toEqual(['id-7']));
  });

  it('drops an answer to a search HR has since changed', async () => {
    const user = userEvent.setup();
    await mount();
    let slow!: (v: Awaited<ReturnType<SearchEmployees>>) => void;
    search.mockImplementationOnce(() => new Promise((done) => { slow = done; }));
    await user.type(list().getByRole('searchbox'), 'Person 1{Enter}');
    await user.type(list().getByRole('searchbox'), '2{Enter}');
    await list().findByText('1 to 1 of 1');
    await act(async () => slow({ ok: true, value: { rows: [person(1)], next: null, total: { count: 99, capped: false } } }));
    expect(list().getByText('1 to 1 of 1')).toBeInTheDocument();
    expect(list().getAllByRole('checkbox')).toHaveLength(1);
    expect(list().getByRole('checkbox', { name: /Fictional Person 12/ })).toBeInTheDocument();
  });

  it('keeps the page and says why when the list cannot be loaded', async () => {
    const user = userEvent.setup();
    await mount();
    search.mockResolvedValueOnce({ ok: false, error: 'The service is busy.' });
    await user.click(list().getByRole('button', { name: 'Next' }));
    await list().findByText(/The service is busy\./);
    expect(list().getAllByRole('checkbox')).toHaveLength(20);
    await user.click(list().getByRole('button', { name: 'Try again' }));
    await list().findByText('1 to 20 of 45');
  });

  it('keeps the selection while the other method is chosen, and posts none of it', async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(list().getByRole('checkbox', { name: /Fictional Person 03/ }));
    await user.click(screen.getByRole('button', { name: 'Change method' }));
    expect(screen.getByTestId('employee-picker')).not.toBeVisible();
    expect(posted()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Change method' }));
    expect(posted()).toEqual([['employmentIds', 'id-3']]);
  });
});
