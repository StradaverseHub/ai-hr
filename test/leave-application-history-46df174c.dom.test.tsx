/** Board 46df174c — ticking, deciding and reading the results on Leave > HR > Application History, in the real English wording.
 *
 *  Ticking asks the server nothing. The ticks belong to one address and to the step HR saw. One press sends one decision, however often
 *  the button is pressed. Afterwards the results stand above the list with the focus on them, the page is read once more and the badges
 *  of the menu once. More than twenty go out in parts of twenty, one after another: the window counts them, the browser warns before the
 *  page is closed while they are being decided, and when a part ends the selection early every request says what is known of it. View Details decides through the controls of Approvals and says when the answer is not known. Where everything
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
import { ActionFeedbackProvider } from '../components/action-feedback';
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
const Intl_ = ({ children }: { children: React.ReactNode }) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}>{children}</NextIntlClientProvider>;
/** The page as the server draws it: these can be ticked, r9 cannot. */
const list = ({ view = PATH, firstPage = PATH, rows = ROWS, shown = rows.length + 1, panel }: { view?: string; firstPage?: string; rows?: TickableApplication[]; shown?: number; panel?: React.ReactNode } = {}) => (
  <Intl_>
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
  </Intl_>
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
    expect(within(results()!).getByRole('alert').textContent).toBe('The result of 3 requests could not be confirmed. The list was read again. Check it before you try again.');
    expect(within(results()!).getAllByRole('listitem').map((li) => li.textContent)).toEqual([1, 2, 3].map((n) => `Fictional ${n} · Annual LeaveNot confirmed`));
    expect(router.replace, 'the list is read again').toHaveBeenCalledTimes(1);
  });
});

describe('more than twenty', () => {
  const MANY = Array.from({ length: 45 }, (_, i) => row(i + 1, { id: `m${i + 1}`, name: `Many ${i + 1}`, stepIndex: i % 2 }));
  let parts: ReturnType<typeof later>[];
  beforeEach(() => { parts = []; action.mockImplementation(() => { const part = later(); parts.push(part); return part.promise; }); });
  const lines = (from: number, to: number, status: 'approved' | 'rejected' = 'approved') => MANY.slice(from, to).map(({ id }) => ({ id, status }));
  const sent = () => action.mock.calls.map(([p]) => (p as { items: { id: string }[] }).items.map(({ id }) => id));
  /** What a sighted reader sees of the count in the window. */
  const progress = () => [...screen.getByTestId('application-selection-progress').querySelectorAll('span')].filter((el) => el.children.length === 0 && el.getAttribute('aria-hidden') !== 'true').map((el) => el.textContent).join('');
  /** Whether the browser would ask before it closes or reloads the page. */
  const warns = () => { const leaving = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(leaving); return leaving.defaultPrevented; };
  const answer = (n: number, of: ApplicationSelectionAnswer) => act(async () => parts[n]!.give(of));
  const start = async (rows = MANY) => {
    const page = render(list({ rows }));
    fireEvent.click(all()[0]!);
    await press(button('Approve Selected'));
    return page;
  };
  const approve = () => press(within(window_()).getByRole('button', { name: 'Approve' }));
  const said = () => within(results()!).getAllByRole('listitem').map((li) => li.getAttribute('data-result'));
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  it('45 go out as 20, 20 and 5 in the order of the list, each after the one before, and the window counts them', async () => {
    await start();
    expect(progress()).toBe('');
    const go = within(window_()).getByRole('button', { name: 'Approve' }), form = go.closest('form')!;
    await act(async () => { fireEvent.click(go); fireEvent.click(go); fireEvent.submit(form); });
    expect([sent(), progress()]).toEqual([[MANY.slice(0, 20).map(({ id }) => id)], 'Deciding: 0 of 45']);
    expect((action.mock.calls[0]![0] as { items: unknown[] }).items.slice(0, 2)).toEqual([{ id: 'm1', stepIndex: 0 }, { id: 'm2', stepIndex: 1 }]);
    expect(screen.getByTestId('application-selection-progress').getAttribute('role')).toBe('status');
    // Neither a second press nor Escape does anything meanwhile.
    await act(async () => { fireEvent.submit(form); fireEvent.keyDown(window_(), { key: 'Escape' }); });
    expect(action).toHaveBeenCalledTimes(1);
    await answer(0, { lines: lines(0, 20) });
    expect([sent().length, progress(), router.replace.mock.calls.length, results()]).toEqual([2, 'Deciding: 20 of 45', 0, null]);
    await act(async () => { fireEvent.submit(form); fireEvent.keyDown(window_(), { key: 'Escape' }); });
    await answer(1, { lines: lines(20, 40) });
    expect([sent().length, progress()]).toEqual([3, 'Deciding: 40 of 45']);
    await answer(2, { lines: lines(40, 45) });
    await closed();
    expect(sent()).toEqual([MANY.slice(0, 20), MANY.slice(20, 40), MANY.slice(40)].map((part) => part.map(({ id }) => id)));
    expect([said(), within(results()!).queryByRole('alert')]).toEqual([MANY.map(() => 'approved'), null]);
    expect([router.replace.mock.calls.length, badges.mock.calls.length], 'the page and the badges are read once').toEqual([1, 1]);
  });

  it('the browser asks before the page is closed or loaded again, as long as requests are being decided and no longer', async () => {
    render(<Intl_><ActionFeedbackProvider>{list({ rows: MANY })}</ActionFeedbackProvider></Intl_>);
    fireEvent.click(all()[0]!);
    await press(button('Approve Selected'));
    expect(warns()).toBe(false);
    await approve();
    expect(warns()).toBe(true);
    await answer(0, { lines: lines(0, 20) });
    expect([sent().length, warns()]).toEqual([2, true]);
    await act(async () => parts[1]!.fail(new Error('network')));
    await closed();
    expect([sent().length, warns()]).toEqual([2, false]);
  });

  it('twenty are one part: nothing to count', async () => {
    await start(MANY.slice(0, 20));
    expect(screen.queryByTestId('application-selection-progress')).toBeNull();
    await approve();
    expect(sent().map((part) => part.length)).toEqual([20]);
    await answer(0, { lines: lines(0, 20) });
    await closed();
    expect(said()).toHaveLength(20);
  });

  it('a part without an answer: what is known stays, its requests are not confirmed, and the later ones are not sent', async () => {
    await start();
    await approve();
    await answer(0, { lines: [...lines(0, 19), { id: 'm20', status: 'failed', reason: 'The leave balance is not enough.' }] });
    await act(async () => parts[1]!.fail(new Error('network')));
    await closed();
    expect(said()).toEqual([...Array(19).fill('approved'), 'failed', ...Array(20).fill('unconfirmed'), ...Array(5).fill('unsent')]);
    const items = within(results()!).getAllByRole('listitem').map((li) => li.textContent);
    expect([items[19], items[20], items[44]]).toEqual(['Many 20 · Annual LeaveThe leave balance is not enough.Not decided', 'Many 21 · Annual LeaveNot confirmed', 'Many 45 · Annual LeaveNot sent']);
    expect([...within(results()!).getByRole('alert').children].map((p) => p.textContent)).toEqual([
      'The result of 20 requests could not be confirmed. The list was read again. Check it before you try again.', '5 requests were not sent. Nothing was decided for them.',
    ]);
    expect([action.mock.calls.length, router.replace.mock.calls.length, badges.mock.calls.length, count()]).toEqual([2, 1, 1, '0 selected']);
  });

  it('a part that is refused whole keeps the lines before it, and says why for its own', async () => {
    await start();
    await approve();
    await answer(0, { lines: lines(0, 20) });
    await answer(1, { refused: 'Check the details and try again.' });
    await closed();
    expect(said()).toEqual([...Array(20).fill('approved'), ...Array(20).fill('failed'), ...Array(5).fill('unsent')]);
    expect(within(results()!).getAllByRole('listitem')[20]!.textContent).toBe('Many 21 · Annual LeaveCheck the details and try again.Not decided');
    expect(within(results()!).getByRole('alert').textContent).toBe('5 requests were not sent. Nothing was decided for them.');
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('access that ended in a part ends the selection', async () => {
    const reason = en.leaveApplicationStatus.decide.errors.accessChanged;
    await start();
    await approve();
    await answer(0, { lines: [...lines(0, 5), ...MANY.slice(5, 20).map(({ id }) => ({ id, status: 'failed' as const, reason }))] });
    await closed();
    expect(said()).toEqual([...Array(5).fill('approved'), ...Array(15).fill('failed'), ...Array(25).fill('unsent')]);
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('a session that ended goes to the sign-in page, as before, and nothing more is sent', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const caught: unknown[] = [];
    class Router extends React.Component<{ children: React.ReactNode }> {
      state = { gone: false };
      static getDerivedStateFromError() { return { gone: true }; }
      componentDidCatch(error: unknown) { caught.push(error); }
      render() { return this.state.gone ? <p>Sign in</p> : this.props.children; }
    }
    render(<Router>{list({ rows: MANY })}</Router>);
    fireEvent.click(all()[0]!);
    await press(button('Approve Selected'));
    await approve();
    await answer(0, { lines: lines(0, 20) });
    const signIn = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/login;307;' });
    await act(async () => parts[1]!.fail(signIn));
    await waitFor(() => expect(screen.getByText('Sign in')).toBeTruthy());
    expect([caught, action.mock.calls.length]).toEqual([[signIn], 2]);
    quiet.mockRestore();
  });

  it('another page opened on the way: the part that is on its way is the last one, and nobody is sent back', async () => {
    const page = await start();
    await approve();
    page.unmount();
    await answer(0, { lines: lines(0, 20) });
    expect([action.mock.calls.length, router.replace.mock.calls.length, router.push.mock.calls.length, badges.mock.calls.length]).toEqual([1, 0, 0, 1]);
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
