/** Board 46df174c — ticking, deciding and reading the results on Leave > HR > Application History, in the real English wording.
 *
 *  Ticking asks the server nothing. The ticks belong to one address and to the step HR saw. One press sends one decision, however often
 *  the button is pressed. Afterwards the results stand above the list with the focus on them, the page is read once more and the badges
 *  of the menu once. View Details decides through the controls of Approvals and says when the answer is not known. Where everything
 *  stands on the screen is test/leave-application-history-46df174c.browser.test.tsx. Fictional people. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
const says = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const action = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/leave/application-status', useSearchParams: () => new URLSearchParams(),
  unstable_rethrow: (error: { digest?: string }) => { if (error?.digest?.startsWith('NEXT_')) throw error; } }));
vi.mock('sonner', () => ({ toast: says }));
vi.mock('../app/leave/application-status/actions', () => ({ decideLeaveApplicationsAction: action }));
// The controls of Approvals fall back to its own actions; this screen always gives its own.
vi.mock('../app/approvals/actions', () => ({ approveLeaveAction: vi.fn(), decideLeaveDatesAction: vi.fn() }));
import en from '../messages/en.json';
import { LeaveDecideControls } from '../app/approvals/leave-decide-controls';
import { ShellApprovalFactsProvider, type ShellApprovalResult } from '../components/shell-approval-facts';
import { ApplicationDecision } from '../components/leave/application-status-decision';
import { ApplicationSelection, DecisionResults, SelectionBar, TickApplication, TickPage, type TickableApplication } from '../components/leave/application-status-selection';
import type { ApplicationSelectionAnswer } from '../lib/leave-application-status';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const PATH = '/leave/application-status';
const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en);
const superior = { kind: 'direct_manager', label: 'Direct Superior' };
const row = (n: number, over: Partial<TickableApplication> = {}): TickableApplication => ({ id: `r${n}`, stepIndex: 0, name: `Fictional ${n}`, type: 'Annual Leave', dates: `0${n}-Feb-2027`, insteadOf: null, ...over });
const ROWS = [row(1, { insteadOf: superior }), row(2), row(3, { stepIndex: null, insteadOf: superior })];
const badges = vi.fn<() => Promise<ShellApprovalResult>>();
const facts = Promise.resolve({ state: 'unavailable' } as ShellApprovalResult);
/** The page as the server draws it: these can be ticked, r9 cannot. */
const list = ({ view = PATH, firstPage = PATH, rows = ROWS, shown = rows.length + 1, panel }: { view?: string; firstPage?: string; rows?: TickableApplication[]; shown?: number; panel?: React.ReactNode } = {}) => (
  <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}>
    <ShellApprovalFactsProvider source={facts} canOpenApprovalsWithoutAssignment={false} refreshAction={badges}>
      <ApplicationSelection view={view} firstPage={firstPage} shown={shown} rows={rows}>
        <DecisionResults />
        <SelectionBar />
        <TickPage />
        {rows.map((r) => <TickApplication key={r.id} id={r.id} label={`Select: ${r.name}`} />)}
        <TickApplication id="r9" label="Select: Fictional 9" why="why-r9" />
        <span id="why-r9">Your own leave</span>
        {panel}
      </ApplicationSelection>
    </ShellApprovalFactsProvider>
  </NextIntlClientProvider>
);
const box = (n: number) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Select: Fictional ${n}` });
const all = () => screen.getAllByRole<HTMLInputElement>('checkbox', { name: 'Select all on this page' });
/** What a sighted reader sees of the number: the other text only holds the room. */
const count = () => [...screen.getByTestId('application-selection-count').querySelectorAll('span')].filter((el) => el.children.length === 0 && el.getAttribute('aria-hidden') !== 'true').map((el) => el.textContent).join('');
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const tick = (...which: number[]) => { for (const n of which) fireEvent.click(box(n)); };
const press = (el: Element) => act(async () => void fireEvent.click(el));
const window_ = () => screen.getByRole('dialog');
const results = () => screen.queryByTestId('application-decision-results');
/** An answer that is given when the test says so. */
const later = () => { let give!: (answer: ApplicationSelectionAnswer) => void, fail!: (error: unknown) => void; const promise = new Promise<ApplicationSelectionAnswer>((resolve, reject) => { give = resolve; fail = reject; }); return { promise, give, fail }; };

beforeEach(() => {
  vi.clearAllMocks();
  badges.mockResolvedValue({ state: 'unavailable' });
  window.history.replaceState(null, '', PATH);
  // jsdom has no scrolling.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe('ticking', () => {
  it('counts, turns the buttons on, and asks the server nothing', () => {
    const ask = vi.spyOn(globalThis, 'fetch');
    render(list());
    expect([count(), button('Approve Selected').disabled, button('Reject Selected').disabled]).toEqual(['0 selected', true, true]);
    tick(1, 3);
    expect([count(), button('Approve Selected').disabled, button('Reject Selected').disabled, box(1).checked, box(2).checked]).toEqual(['2 selected', false, false, true, false]);
    expect(all().map((one) => [one.checked, one.indeterminate])).toEqual([[false, true], [false, true]]);
    fireEvent.click(all()[0]!);
    expect([count(), all()[1]!.checked, all()[1]!.indeterminate]).toEqual(['3 selected', true, false]);
    fireEvent.click(all()[1]!);
    expect([count(), box(1).checked]).toEqual(['0 selected', false]);
    expect([action, router.push, router.replace, router.refresh, badges, ask].map((fn) => fn.mock.calls.length)).toEqual([0, 0, 0, 0, 0, 0]);
    ask.mockRestore();
  });

  it('a request that cannot be ticked is grey, says why, and is left out of "all"', () => {
    render(list());
    expect([box(9).disabled, document.getElementById(box(9).getAttribute('aria-describedby')!)!.textContent]).toEqual([true, 'Your own leave']);
    fireEvent.click(all()[0]!);
    expect([count(), box(9).checked]).toEqual(['3 selected', false]);
    cleanup();
    render(list({ rows: [] }));
    expect(all().every((one) => one.disabled)).toBe(true);
  });

  it('the ticks end with another page, status or filter, and with a request that is gone or waits for another step', () => {
    const page = render(list());
    tick(1, 2, 3);
    page.rerender(list({ rows: [row(1, { stepIndex: 1 }), row(3, { stepIndex: null })] }));
    expect([count(), box(1).checked, box(3).checked]).toEqual(['1 selected', false, true]);
    page.rerender(list({ view: `${PATH}?q=contoh` }));
    expect(count()).toBe('0 selected');
    tick(2);
    page.rerender(list());
    expect(count(), 'back on the first address, nothing comes back').toBe('0 selected');
  });
});

describe('the window', () => {
  it('names the requests and the ones HR decides for somebody else, and Cancel sends nothing', async () => {
    render(list());
    tick(1, 2);
    await press(button('Approve Selected'));
    expect(window_().textContent).toContain('Approve 2 requests?');
    expect(within(window_()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Fictional 1 · Annual Leave, 01-Feb-2027', 'Fictional 2 · Annual Leave, 02-Feb-2027']);
    expect(screen.getByTestId('application-selection-instead').textContent).toBe('1 of these waits for its Direct Superior. It is recorded that HR decided for that person.');
    expect(window_().textContent).toContain('Each request is checked on its own. This approves the current level only.');
    await press(within(window_()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect([action.mock.calls.length, count()]).toEqual([0, '2 selected']);
    await waitFor(() => expect(document.activeElement).toBe(button('Approve Selected')));
  });

  it('a rejection without a reason is not sent; with one, every request carries it', async () => {
    action.mockResolvedValue({ lines: [{ id: 'r1', status: 'rejected' }, { id: 'r3', status: 'rejected' }] });
    render(list());
    tick(1, 3);
    await press(button('Reject Selected'));
    const reason = within(window_()).getByRole<HTMLTextAreaElement>('textbox', { name: /^Reason for rejection/ });
    expect([window_().textContent!.includes('Reject 2 requests?'), document.getElementById(reason.getAttribute('aria-describedby')!)!.textContent]).toEqual([true, expect.stringContaining('Every employee listed here sees this reason.')]);
    for (const blank of ['', '   ']) {
      fireEvent.change(reason, { target: { value: blank } });
      await press(within(window_()).getByRole('button', { name: 'Reject' }));
      expect([action.mock.calls.length, document.activeElement === reason, reason.getAttribute('aria-invalid')]).toEqual([0, true, 'true']);
    }
    fireEvent.change(reason, { target: { value: ' Stock count that week ' } });
    await press(within(window_()).getByRole('button', { name: 'Reject' }));
    expect(action).toHaveBeenCalledExactlyOnceWith({ items: [{ id: 'r1', stepIndex: 0 }, { id: 'r3', stepIndex: null }], decision: 'rejected', reason: 'Stock count that week' });
  });

  it('a double press sends one decision, and the window cannot be left while it runs', async () => {
    const answer = later();
    action.mockReturnValue(answer.promise);
    render(list());
    tick(2);
    await press(button('Approve Selected'));
    const approve = within(window_()).getByRole('button', { name: 'Approve' }), form = approve.closest('form')!;
    await act(async () => { fireEvent.click(approve); fireEvent.click(approve); fireEvent.submit(form); });
    await act(async () => { fireEvent.submit(form); fireEvent.keyDown(window_(), { key: 'Escape' }); });
    expect([action.mock.calls.length, within(window_()).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled]).toEqual([1, true]);
    await act(async () => answer.give({ lines: [{ id: 'r2', status: 'approved' }] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(action).toHaveBeenCalledTimes(1);
  });
});

describe('afterwards', () => {
  const decided = async (answer: ApplicationSelectionAnswer | Error, props: Parameters<typeof list>[0] = {}) => {
    if (answer instanceof Error) action.mockRejectedValue(answer); else action.mockResolvedValue(answer);
    const page = render(list(props));
    fireEvent.click(all()[0]!);
    await press(button('Approve Selected'));
    await press(within(window_()).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    return page;
  };

  it('a line for each request, the focus on the results, no tick left, and the page and the badges read once', async () => {
    window.history.replaceState(null, '', `${PATH}?q=fictional&page=2`);
    const page = await decided({ lines: [{ id: 'r1', status: 'pending', next: 'HR' }, { id: 'r2', status: 'approved' }, { id: 'r3', status: 'failed', reason: 'The leave balance is not enough.' }] });
    expect(within(results()!).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Fictional 1 · Annual LeaveNext approver: HR', 'Fictional 2 · Annual LeaveApproved', 'Fictional 3 · Annual LeaveThe leave balance is not enough.Not decided']);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Decision Results' })));
    expect(count()).toBe('0 selected');
    // The address stays, with its filters and its page.
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(`${PATH}?q=fictional&page=2`, { scroll: false });
    expect([router.push.mock.calls.length, router.refresh.mock.calls.length, badges.mock.calls.length]).toEqual([0, 0, 1]);
    // The list without the decided request arrives; the results stay until they are closed.
    page.rerender(list({ rows: [ROWS[0]!, ROWS[2]!] }));
    expect(results()).not.toBeNull();
    await press(within(results()!).getByRole('button', { name: 'Close' }));
    expect(results()).toBeNull();
  });

  it('two requests of one person for one leave type are told apart by their dates', async () => {
    const rows = [row(1, { name: 'Nurul' }), row(2, { name: 'Nurul' }), row(3)];
    await decided({ lines: rows.map(({ id }) => ({ id, status: 'approved' as const })) }, { rows });
    expect(within(results()!).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Nurul · Annual Leave, 01-Feb-2027Approved', 'Nurul · Annual Leave, 02-Feb-2027Approved', 'Fictional 3 · Annual LeaveApproved']);
  });

  it('a later page whose every request is decided opens the list from its start', async () => {
    await decided({ lines: ROWS.map(({ id }) => ({ id, status: 'approved' as const })) }, { view: `${PATH}?after=x`, firstPage: PATH, shown: 3 });
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(PATH, { scroll: false });
  });

  it('a list that was refused says why; an answer that never came says that the result is not known', async () => {
    await decided({ refused: 'Select between 1 and 200 requests.' });
    expect(within(results()!).getByRole('alert').textContent).toBe('Select between 1 and 200 requests.');
    cleanup();
    vi.clearAllMocks();
    await decided(new Error('network'));
    expect(within(results()!).getByRole('alert').textContent).toBe('The result could not be confirmed. The list was read again. Check it before you try again.');
    expect(router.replace, 'the list is read again').toHaveBeenCalledTimes(1);
  });
});

describe('View Details', () => {
  const labels = { approve: 'Approve', reject: 'Reject', rejectReason: 'Reason' };
  const decide = vi.fn();
  const open = (view = `${PATH}?q=${'x'.repeat(3000)}`) => render(list({ view, panel: <div data-testid="panel"><ApplicationDecision><LeaveDecideControls id="r1" labels={labels} nav={{ category: '', sort: '' }} action={decide} fields={{ expectedStep: '4' }} /></ApplicationDecision></div> }));
  const panel = () => within(screen.getByTestId('panel'));
  beforeEach(() => { decide.mockReset(); });

  it('decided: it says so, closes to the address of the list however long that is, and reads the badges once', async () => {
    decide.mockResolvedValue({ navigate: `${PATH}?toast=Leave+approved.&approvalSeal=1`, refreshShellApprovals: true });
    open();
    tick(2);
    await act(async () => { fireEvent.click(panel().getByRole('button', { name: 'Approve' })); });
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(Object.fromEntries(decide.mock.calls[0]![0] as FormData)).toMatchObject({ id: 'r1', decision: 'approved', expectedStep: '4' });
    expect(router.push).toHaveBeenCalledExactlyOnceWith(`${PATH}?q=${'x'.repeat(3000)}`, { scroll: false });
    expect([router.replace.mock.calls.length, badges.mock.calls.length, says.success.mock.calls.length, says.error.mock.calls.length, count()]).toEqual([0, 1, 1, 0, '1 selected']);
  });

  it('refused, or without an answer: the panel stays, says why and is read again', async () => {
    decide.mockResolvedValueOnce({ navigate: `${PATH}?error=This+request+has+moved+on` }).mockRejectedValueOnce(new Error('network'));
    open();
    await act(async () => { fireEvent.click(panel().getByRole('button', { name: 'Approve' })); });
    await waitFor(() => expect(says.error).toHaveBeenLastCalledWith('This request has moved on'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(1));
    // It can be tried again.
    await act(async () => { fireEvent.click(panel().getByRole('button', { name: 'Approve' })); });
    await waitFor(() => expect(says.error).toHaveBeenLastCalledWith('The result could not be confirmed. The list was read again. Check it before you try again.'));
    expect([decide.mock.calls.length, router.push.mock.calls.length, badges.mock.calls.length]).toEqual([2, 0, 0]);
  });

  it('a double press sends one decision', async () => {
    let give!: (value: unknown) => void;
    decide.mockReturnValue(new Promise((resolve) => { give = resolve; }));
    open();
    const approve = panel().getByRole('button', { name: 'Approve' });
    await act(async () => { fireEvent.click(approve); fireEvent.click(approve); });
    await act(async () => { fireEvent.click(approve); fireEvent.click(panel().getByRole('button', { name: 'Reject' })); });
    expect(decide).toHaveBeenCalledTimes(1);
    await act(async () => give({ navigate: `${PATH}?toast=Leave+approved.`, refreshShellApprovals: true }));
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
    expect(decide).toHaveBeenCalledTimes(1);
  });
});
