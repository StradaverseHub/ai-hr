/**
 * 939767d3 — the Audit History panel and the two filters of HR > Replacement Credit, as they behave in a browser:
 *  · the panel starts with the employee chosen on the page, asks as a filter is set, and keeps every filter out of the address;
 *  · an older reply never replaces a newer one, in the lines and in the employee search;
 *  · a To before its From says so, keeps the lines and asks for nothing;
 *  · loading, nothing found, not loaded with Try again; closing puts the keyboard back on the button; there is no Reverse here;
 *  · the list's own filter: an address on Apply, and a name nobody picked is no filter.
 * The server's side of the same questions is in replacement-credit-screen-939767d3.test.ts. Fictional people and dates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const { router } = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/leave-credit', useSearchParams: () => new URLSearchParams() }));

import en from '../messages/en.json';
import { AuditHistoryButton } from '../app/admin/leave-config/leave-credit/audit-history';
import { CreditListFilter } from '../app/admin/leave-config/leave-credit/list-filter';
import { creditListFilters, creditListHref } from '../lib/replacement-credit-list';
import { LEAVE_CREDIT_MOVEMENTS, type CreditEmployee, type CreditHistoryQuestion, type LeaveCreditHistoryLine, type NumberedPage, type ReadCreditHistory, type ScreenAnswer, type SearchCreditEmployees } from '../lib/leave-credit-movements';

const AINA: CreditEmployee = { id: '11111111-1111-4111-8111-111111111111', name: 'Aina Rahman', employeeCode: 'F-0067' };
const DANIEL: CreditEmployee = { id: '22222222-2222-4222-8222-222222222222', name: 'Daniel Wong', employeeCode: 'F-0071' };
const line = (n: number, over: Partial<LeaveCreditHistoryLine> = {}): LeaveCreditHistoryLine => ({
  ledgerEntryId: `line-${n}`, employeeName: 'Aina Rahman', employeeCode: 'F-0067', effectiveOn: '2026-11-10', recordedAt: '2026-11-10T01:00:00.000Z',
  movement: 'added_hr', workedDate: '2026-11-08', workedDayKind: 'rest_day', balanceBefore: 0, days: 1, balanceAfter: 1, expiresOn: '2027-02-08',
  reason: `Fictional duty ${n}`, actorName: 'Farid Osman', actorIsSystem: false, status: 'available', ...over,
});
const page = (rows: LeaveCreditHistoryLine[], over: Partial<NumberedPage<LeaveCreditHistoryLine>> = {}): ScreenAnswer<NumberedPage<LeaveCreditHistoryLine>> => ({ ok: true, value: { rows, matched: rows.length, page: 1, ...over } });
/** Replies that arrive when the test says so, in any order. */
function held<T>() {
  const waiting: { asked: unknown; reply: (answer: T) => Promise<void> }[] = [];
  const ask = vi.fn((asked: unknown) => new Promise<T>((resolve) => waiting.push({ asked, reply: async (answer) => act(async () => resolve(answer)) })));
  return { ask, waiting };
}

const inEnglish = (children: React.ReactNode) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>{children}</NextIntlClientProvider>;
const nobody: SearchCreditEmployees = async () => ({ ok: true, value: { rows: [], more: false } });
const user = userEvent.setup();
const button = () => screen.getByTestId('replacement-credit-audit-history');
async function openPanel(read: ReadCreditHistory, opts: { employee?: CreditEmployee | null; search?: SearchCreditEmployees } = {}) {
  render(inEnglish(<AuditHistoryButton employee={opts.employee ?? null} read={read} search={opts.search ?? nobody} />));
  await user.click(button());
  return screen.getByRole('dialog', { name: 'Audit History' });
}
const NOTHING: CreditHistoryQuestion = { employee: '', movement: '', from: '', to: '', page: 1 };
const setDate = (label: string, value: string) => fireEvent.change(screen.getByLabelText(new RegExp(`^${label}(:|$)`)), { target: { value } });

const address = window.location.href;
beforeEach(() => Object.values(router).forEach((mock) => mock.mockClear()));
afterEach(() => {
  // Nothing in the panel or in a field being typed in is ever in the address: it can name an employee.
  expect(window.location.href).toBe(address);
  cleanup();
});

describe('the panel', () => {
  it('reads nothing until it is opened; then every line, with all 11 columns, and no Reverse', async () => {
    const read = vi.fn<ReadCreditHistory>(async () => page([line(1), line(2, { movement: 'used', days: -0.5, balanceBefore: 1, balanceAfter: 0.5, workedDate: null, workedDayKind: null, expiresOn: null, reason: null, actorName: null, actorIsSystem: true, status: 'used' })]));
    render(inEnglish(<AuditHistoryButton employee={null} read={read} search={nobody} />));
    expect(read).not.toHaveBeenCalled();
    await user.click(button());
    const panel = screen.getByRole('dialog', { name: 'Audit History' });
    expect(panel).toHaveTextContent('Every movement of Replacement Credit, newest first. For looking only.');
    const [head, added, used] = within(await within(panel).findByRole('table')).getAllByRole('row');
    expect(within(head).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Date', 'Employee', 'Movement', 'Date worked', 'Before', 'Amount', 'After', 'Expires', 'Reason', 'By', 'Status']);
    const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent!.trim());
    expect(cells(added)).toEqual(['10-Nov-2026', 'F-0067Aina Rahman', 'Added by HR', '08-Nov-2026Rest day', '0.00', '+1.00', '1.00', '08-Feb-2027', 'Fictional duty 1', 'Farid Osman10-Nov-2026 09:00', 'Available']);
    expect(cells(used)).toEqual(['10-Nov-2026', 'F-0067Aina Rahman', 'Used — Replacement Leave', '—', '1.00', '−0.50', '0.50', '—', '—', 'System10-Nov-2026 09:00', 'Used']);
    expect(read.mock.calls).toEqual([[NOTHING]]);
    expect(within(panel).queryByText('Reverse')).toBeNull();
    expect(panel).toHaveTextContent('Before and After are the employee');
  });

  it('starts with the employee chosen on the page, and Clear shows everybody', async () => {
    const read = vi.fn<ReadCreditHistory>(async () => page([line(1)]));
    const panel = await openPanel(read, { employee: AINA });
    expect(within(panel).getByRole('combobox', { name: 'Employee' })).toHaveValue('F-0067 · Aina Rahman');
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ ...NOTHING, employee: AINA.id }));
    await user.click(within(panel).getByRole('button', { name: 'Clear' }));
    expect(within(panel).getByRole('combobox', { name: 'Employee' })).toHaveValue('');
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(NOTHING));
    expect(router.push).not.toHaveBeenCalled();
  });

  it('asks as each filter is set, from the first page again, with the 11 movements to choose from', async () => {
    const read = vi.fn<ReadCreditHistory>(async (asked) => page([line(1)], { matched: 120, page: asked.page }));
    const panel = await openPanel(read);
    const movement = within(panel).getByLabelText('Movement');
    expect(within(movement).getAllByRole('option')).toHaveLength(1 + LEAVE_CREDIT_MOVEMENTS.length);
    await user.click(await within(panel).findByRole('button', { name: 'Page 3' }));
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ ...NOTHING, page: 3 }));
    expect(await within(panel).findByText('101 to 120 of 120')).toBeInTheDocument();
    await user.selectOptions(movement, 'Paid out on expiry');
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ ...NOTHING, movement: 'paid_out' }));
    setDate('From', '2026-01-01');
    setDate('To', '2026-06-30');
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ ...NOTHING, movement: 'paid_out', from: '2026-01-01', to: '2026-06-30' }));
  });

  it('a To before its From says so, keeps the lines and asks for nothing; a year being typed asks for nothing either', async () => {
    const read = vi.fn<ReadCreditHistory>(async () => page([line(1)]));
    const panel = await openPanel(read);
    await within(panel).findByText('Fictional duty 1');
    setDate('From', '2026-05-01');
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    setDate('To', '0202-04-30');
    setDate('To', '2026-04-30');
    expect(within(panel).getByRole('alert')).toHaveTextContent('To must be on or after From.');
    expect(within(panel).getByText('Fictional duty 1')).toBeInTheDocument();
    setDate('To', '2026-05-01');
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ ...NOTHING, from: '2026-05-01', to: '2026-05-01' }));
    expect(read).toHaveBeenCalledTimes(3);
    expect(within(panel).getByRole('alert')).toBeEmptyDOMElement();
  });

  it('an older reply never replaces a newer one, and the last lines stay while the next are on their way', async () => {
    const { ask, waiting } = held<ScreenAnswer<NumberedPage<LeaveCreditHistoryLine>>>();
    const panel = await openPanel(ask as ReadCreditHistory);
    expect(within(panel).getByText('Loading…')).toBeInTheDocument();
    await waiting[0].reply(page([line(1)]));
    const movement = within(panel).getByLabelText('Movement');
    await user.selectOptions(movement, 'Expired');
    await user.selectOptions(movement, 'Reversed');
    expect(waiting.map(({ asked }) => (asked as CreditHistoryQuestion).movement)).toEqual(['', 'expired', 'reversed']);
    expect(within(panel).getByText('Fictional duty 1')).toBeInTheDocument();
    expect(panel.querySelector('[aria-busy="true"]')).not.toBeNull();
    await waiting[2].reply(page([line(3)]));
    expect(within(panel).getByText('Fictional duty 3')).toBeInTheDocument();
    await waiting[1].reply(page([line(2)]));
    expect(within(panel).queryByText('Fictional duty 2')).toBeNull();
    expect(within(panel).getByText('Fictional duty 3')).toBeInTheDocument();
    expect(panel.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('nothing found, not loaded, and Try again', async () => {
    const read = vi.fn<ReadCreditHistory>();
    read.mockResolvedValueOnce(page([])).mockResolvedValueOnce({ ok: false, error: 'The system was busy.' }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(page([line(4)]));
    const panel = await openPanel(read);
    expect(await within(panel).findByText('No Replacement Credit movements match these filters.')).toBeInTheDocument();
    await user.selectOptions(within(panel).getByLabelText('Movement'), 'Used — Replacement Leave');
    const failed = await within(panel).findByTestId('audit-history-failed');
    expect(failed).toHaveTextContent('The list could not be loaded. The system was busy.');
    await user.click(within(failed).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(panel).getByTestId('audit-history-failed')).not.toHaveTextContent('busy'));
    await user.click(within(panel).getByRole('button', { name: 'Try again' }));
    expect(await within(panel).findByText('Fictional duty 4')).toBeInTheDocument();
    expect(read.mock.calls.slice(1).every(([asked]) => asked.movement === 'used'), 'the same question again').toBe(true);
  });

  it('closing puts the keyboard back on the button; the next opening starts afresh and reads again', async () => {
    const read = vi.fn<ReadCreditHistory>(async () => page([line(1)]));
    const panel = await openPanel(read, { employee: AINA });
    await user.selectOptions(within(panel).getByLabelText('Movement'), 'Expired');
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(button()).toHaveFocus());
    await user.keyboard('{Enter}');
    const again = screen.getByRole('dialog', { name: 'Audit History' });
    expect(within(again).getByLabelText('Movement')).toHaveValue('');
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ ...NOTHING, employee: AINA.id }));
    await user.click(within(again).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(button()).toHaveFocus());
  });
});

describe('the employee search', () => {
  const both: SearchCreditEmployees = async () => ({ ok: true, value: { rows: [AINA, DANIEL], more: true } });

  it('finds by what is typed, is worked by the keyboard, and Escape closes its list before the panel', async () => {
    const read = vi.fn<ReadCreditHistory>(async () => page([line(1)])), search = vi.fn(both);
    const panel = await openPanel(read, { search });
    const field = within(panel).getByRole('combobox', { name: 'Employee' });
    await user.type(field, 'a');
    expect(await within(panel).findByRole('option', { name: /Daniel Wong/ })).toBeInTheDocument();
    expect(panel).toHaveTextContent('More employees match. Type more of the name or Employee ID.');
    await user.keyboard('{Escape}');
    expect(within(panel).queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('dialog')).toBe(panel);
    expect(field).toHaveValue('');
    await user.type(field, 'dan');
    await within(panel).findByRole('option', { name: /Daniel Wong/ });
    await user.keyboard('{ArrowDown}{Enter}');
    expect(field).toHaveValue('F-0071 · Daniel Wong');
    await waitFor(() => expect(read).toHaveBeenLastCalledWith({ ...NOTHING, employee: DANIEL.id }));
    expect(search).toHaveBeenLastCalledWith('dan');
    await user.click(within(panel).getByRole('button', { name: 'Clear: Employee' }));
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(NOTHING));
    expect(field).toHaveFocus();
  });

  it('what is typed is no choice: leaving the field puts back who was chosen; an older reply is dropped; a failure can be tried again', async () => {
    const { ask, waiting } = held<Awaited<ReturnType<SearchCreditEmployees>>>();
    const read = vi.fn<ReadCreditHistory>(async () => page([line(1)]));
    const panel = await openPanel(read, { employee: AINA, search: ask as SearchCreditEmployees });
    const field = within(panel).getByRole('combobox', { name: 'Employee' });
    await user.type(field, ' x');
    await waitFor(() => expect(waiting).toHaveLength(1));
    await user.type(field, 'y');
    await waitFor(() => expect(waiting).toHaveLength(2));
    await waiting[1].reply({ ok: true, value: { rows: [], more: false } });
    expect(within(panel).getByText('No matching employee')).toBeInTheDocument();
    await waiting[0].reply({ ok: true, value: { rows: [DANIEL], more: false } });
    expect(within(panel).queryByRole('option', { name: /Daniel Wong/ })).toBeNull();
    await user.type(field, 'z');
    await waitFor(() => expect(waiting).toHaveLength(3));
    await waiting[2].reply({ ok: false, error: 'busy' });
    fireEvent.mouseDown(within(panel).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(waiting).toHaveLength(4));
    await user.click(within(panel).getByLabelText('Movement'));
    expect(field).toHaveValue('F-0067 · Aina Rahman');
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('the filter of the list', () => {
  const statuses = [{ value: 'available', label: 'Available' }, { value: 'expired', label: 'Expired' }] as const;
  const filter = (address: Parameters<typeof creditListFilters>[0] = {}, employee: CreditEmployee | null = null, search: SearchCreditEmployees = nobody) =>
    inEnglish(<CreditListFilter filters={creditListFilters(address)} employee={employee} statuses={statuses} search={search} />);

  it('Apply puts the fields into the address, from the first page; Clear empties it', async () => {
    render(filter({}, null, async () => ({ ok: true, value: { rows: [DANIEL], more: false } })));
    await user.type(screen.getByRole('combobox', { name: 'Employee' }), 'dan');
    await screen.findByRole('option', { name: /Daniel Wong/ });
    await user.keyboard('{Enter}');
    expect(router.push, 'Enter chooses, it does not send the form').not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText('Status'), 'Expired');
    setDate('Date Worked From', '2026-01-01');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(router.push).toHaveBeenLastCalledWith(`/admin/leave-config/leave-credit?employee=${DANIEL.id}&status=expired&from=2026-01-01`, { scroll: false });
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(router.push).toHaveBeenLastCalledWith('/admin/leave-config/leave-credit', { scroll: false });
    expect(screen.getByRole('combobox', { name: 'Employee' })).toHaveValue('');
  });

  it('Date Worked To before Date Worked From says so and the list stays; a name nobody picked is no filter', async () => {
    render(filter({ from: '2026-05-01' }));
    setDate('Date Worked To', '2026-04-30');
    expect(screen.getByRole('alert')).toHaveTextContent('Date Worked To must be on or after Date Worked From.');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(router.push).not.toHaveBeenCalled();
    setDate('Date Worked To', '2026-05-01');
    await user.type(screen.getByRole('combobox', { name: 'Employee' }), 'somebody{Enter}');
    expect(router.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(router.push).toHaveBeenLastCalledWith('/admin/leave-config/leave-credit?from=2026-05-01&to=2026-05-01', { scroll: false });
  });

  it('Back shows the filters of the list that is on the screen', () => {
    const { rerender } = render(filter({ employee: AINA.id, status: 'expired' }, AINA));
    expect(screen.getByRole('combobox', { name: 'Employee' })).toHaveValue('F-0067 · Aina Rahman');
    rerender(filter({ from: '2026-02-01' }));
    expect(screen.getByRole('combobox', { name: 'Employee' })).toHaveValue('');
    expect(screen.getByLabelText('Status')).toHaveValue('');
  });

  it('the address: what is no id, status or date is left out, and the page number only from the second', () => {
    expect(creditListFilters({ employee: 'Aina', status: 'gone', from: '2026-02-30', to: 'x' })).toEqual({ employee: undefined, status: undefined, from: undefined, to: undefined });
    expect(creditListHref({ status: 'expired' }, 1)).toBe('/admin/leave-config/leave-credit?status=expired');
    expect(creditListHref({ status: 'expired' }, 2)).toBe('/admin/leave-config/leave-credit?status=expired&page=2');
  });
});
