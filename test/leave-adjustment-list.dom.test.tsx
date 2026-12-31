/**
 * 864b2f2d: THE LEAVE ADJUSTMENTS LIST, rendered (components/leave/adjustment-list.tsx and adjustment-details.tsx): the
 * filters and the button that opens them (b7033bea), what a row says, the details opened from a row or from a link, and who
 * may press Reverse.
 *
 * Which adjustments and employees the server hands over is in test/leave-adjustment-reads-864b2f2d.test.ts. jsdom applies no
 * CSS, so nothing here is about positions or the drawer's width.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  // Next.js keeps useSearchParams in step with window.history, which is how the details open without reading the list again.
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  for (const method of ['pushState', 'replaceState'] as const) {
    const real = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History['pushState']>) => {
      real(...args);
      queueMicrotask(tell);
    };
  }
  window.addEventListener('popstate', tell);
  const query = () =>
    useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => window.location.search, () => '');
  return { useRouter: () => router, usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(query()) };
});

import messages from '../messages/en.json';
import { AdjustmentFilters, AdjustmentTable } from '../components/leave/adjustment-list';
import type { ReadAdjustmentDetails } from '../components/leave/adjustment-details';
import type { LeaveAdjustmentFilters } from '../lib/leave-adjustment-list';
import type { LeaveAdjustmentDetailsPage, LeaveAdjustmentRow } from '../packs/leave/service';

const M = messages.admin.leaveAdjustments;
const L = messages.admin.leave;
const LIST = '/admin/leave-config/adjustments';
const ANNUAL = '7f4a1c2e-0000-4000-8000-000000000001';
const MEDICAL = '3b9d22e1-0000-4000-8000-000000000002';

const annual: LeaveAdjustmentRow = {
  id: ANNUAL, adjustedOn: '2026-12-22', leaveTypes: ['Annual Leave', 'Study Leave'], reason: 'Goodwill day', days: 1,
  effectiveOn: '2026-12-31', employees: 2, adjustedBy: 'Fictional Officer', reversed: false, reversible: true,
};
const medical: LeaveAdjustmentRow = {
  id: MEDICAL, adjustedOn: '2026-11-03', leaveTypes: ['Medical Leave'], reason: 'Entered twice', days: -1.5,
  effectiveOn: '2026-11-01', employees: 1, adjustedBy: null, reversed: true, reversible: true,
};
const answer = (row: LeaveAdjustmentRow, over: Partial<NonNullable<LeaveAdjustmentDetailsPage['details']>> = {}): Awaited<ReturnType<ReadAdjustmentDetails>> => {
  const { reversed, ...facts } = row;
  return { ok: true, value: {
    details: { ...facts, reversal: reversed ? { on: '2026-11-04', by: 'Fictional Second Officer' } : null, skipped: 0, ...over },
    rows: [{ id: 'l1', name: 'Fictional Person One', employeeCode: 'EMP-1', leaveType: row.leaveTypes[0], previous: 12, days: row.days, next: 12 + row.days }],
    next: null, total: { count: 1, capped: false },
  } };
};
const readDetails = vi.fn<ReadAdjustmentDetails>();
const reverse = vi.fn();

beforeEach(() => {
  for (const fn of [router.push, router.replace, router.refresh, readDetails, reverse]) fn.mockReset();
  window.history.replaceState(null, '', `${LIST}?company=c1&page=2&after=x`);
  readDetails.mockImplementation(async ({ id }) => (id === ANNUAL ? answer(annual) : id === MEDICAL ? answer(medical)
    : { ok: true, value: { details: null, rows: [], next: null, total: { count: 0, capped: false } } }));
  reverse.mockResolvedValue({ navigate: `${LIST}?toast=done` });
});

const inApp = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>
);
const table = (rows: LeaveAdjustmentRow[] = [annual, medical], filtered = false) => {
  render(inApp(<AdjustmentTable rows={rows} filtered={filtered} readDetails={readDetails} reverse={reverse} />));
  return userEvent.setup();
};
const viewOf = (reference: string) => screen.getByRole('button', { name: M.list.viewDetailsOf.replace('{reference}', reference) });

describe('a row', () => {
  it('says what was changed, by how much, for how many, by whom, and whether it still stands', () => {
    table();
    const cells = (id: string) => [...document.querySelectorAll(`[data-adjustment="${id}"] td`)].slice(0, 9).map((c) => c.textContent);
    expect(cells(ANNUAL)).toEqual(['7F4A1C2E', '22-Dec-2026', 'Annual Leave, Study LeaveGoodwill day', 'Add', '+1.00', '31-Dec-2026', '2', 'Fictional Officer', 'Applied']);
    expect(cells(MEDICAL)).toEqual(['3B9D22E1', '03-Nov-2026', 'Medical LeaveEntered twice', 'Deduct', '−1.50', '01-Nov-2026', '1', '—', 'Reversed']);
  });

  it('an empty list says whether it is the filters', () => {
    table([]);
    expect(screen.getByText(M.list.none)).toBeTruthy();
  });
  it('… and with filters in use', () => {
    table([], true);
    expect(screen.getByText(M.list.noneMatch)).toBeTruthy();
  });
});

describe('Reverse', () => {
  it('asks first, then sends that adjustment and the address of the list it was pressed on', async () => {
    const user = table();
    const button = screen.getByRole('button', { name: M.list.reverseOf.replace('{reference}', '7F4A1C2E') });
    await user.click(button);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(L.adjustmentsReverseConfirm);
    expect(reverse).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: L.adjustmentsReverse }));
    await waitFor(() => expect(reverse).toHaveBeenCalledTimes(1));
    const sent = reverse.mock.calls[0][0] as FormData;
    // The last one is components/ui/action-navigate-form.tsx's own: this form reads where to go from the answer.
    expect([...sent.entries()]).toEqual([
      ['batchId', ANNUAL], ['returnTo', `${LIST}?company=c1&page=2&after=x`], ['__aihrNavigation', 'client'],
    ]);
  });

  it('is not offered for one already reversed', () => {
    table([medical]);
    expect(screen.queryByRole('button', { name: /^Reverse/ })).toBeNull();
  });

  it('says why it cannot, and sends nothing, when the adjustment covers employees outside this administrator’s access', async () => {
    const user = table([{ ...annual, reversible: false }]);
    const button = screen.getByRole('button', { name: M.list.reverseOf.replace('{reference}', '7F4A1C2E') });
    await user.click(button);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(M.list.notReversible);
    await user.click(within(dialog).getByRole('button', { name: M.list.close }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.activeElement).toBe(button);
    expect(reverse).not.toHaveBeenCalled();
  });
});

describe('the details', () => {
  it('open over the list, with the address naming the adjustment and the filters kept; Escape closes them', async () => {
    const user = table();
    await user.click(viewOf('7F4A1C2E'));
    const drawer = await screen.findByRole('dialog');
    expect(drawer.textContent).toContain('Adjustment 7F4A1C2E');
    expect(drawer.textContent).toContain('Annual Leave, Study Leave · +1.00 days · 2 employees');
    await within(drawer).findByText('Fictional Person One');
    expect(within(drawer).getByText('12.00')).toBeTruthy();
    expect(within(drawer).getByText('13.00')).toBeTruthy();
    expect(readDetails).toHaveBeenCalledWith({ id: ANNUAL, search: '', after: null });
    expect(window.location.search).toBe(`?company=c1&page=2&after=x&details=${ANNUAL}`);
    expect(document.querySelector(`[data-adjustment="${ANNUAL}"]`)?.hasAttribute('data-open')).toBe(true);
    // View only: Reverse stays on the row.
    expect(within(drawer).queryByRole('button', { name: /Reverse/ })).toBeNull();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe('?company=c1&page=2&after=x');
    await waitFor(() => expect(document.activeElement).toBe(viewOf('7F4A1C2E')));
    expect(router.push, 'the list is not read again').not.toHaveBeenCalled();
  });

  it('open from a link, for an adjustment that is not on this page too, and close without leaving the list', async () => {
    window.history.replaceState(null, '', `${LIST}?details=${MEDICAL}`);
    const user = table([annual]);
    const drawer = await screen.findByRole('dialog');
    await within(drawer).findByText('Adjustment 3B9D22E1');
    // Reversed: who did it, when, and that the figures are from before.
    expect(drawer.textContent).toContain('04-Nov-2026');
    expect(drawer.textContent).toContain('Fictional Second Officer');
    expect(drawer.textContent).toContain(M.details.reversedNote);
    await user.click(within(drawer).getByRole('button', { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname + window.location.search).toBe(LIST);
  });

  it('of an adjustment this administrator may not see, or that never was, say one thing', async () => {
    window.history.replaceState(null, '', `${LIST}?details=not-an-adjustment`);
    table();
    expect((await screen.findByTestId('adjustment-not-found')).textContent).toBe(M.details.notFound);
    expect(screen.queryByTestId('adjustment-details')).toBeNull();
  });

  it('say when others are covered whom this administrator cannot see, and when balances were skipped', async () => {
    readDetails.mockResolvedValueOnce(answer({ ...annual, reversible: false }, { skipped: null }));
    const user = table([{ ...annual, reversible: false }]);
    await user.click(viewOf('7F4A1C2E'));
    const drawer = await screen.findByRole('dialog');
    await within(drawer).findByText('Fictional Person One');
    expect(within(drawer).getByTestId('adjustment-partial').textContent).toBe(M.details.partialNote);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    readDetails.mockResolvedValueOnce(answer(annual, { skipped: 2 }));
    await user.click(viewOf('7F4A1C2E'));
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('2 balances were skipped because they are frozen for encashment.'));
    expect(screen.queryByTestId('adjustment-partial')).toBeNull();
  });

  it('search the employees on the server', async () => {
    const user = table();
    await user.click(viewOf('7F4A1C2E'));
    const box = await screen.findByRole('searchbox', { name: M.balances.search });
    await screen.findByText('Fictional Person One');
    readDetails.mockResolvedValue({ ok: true, value: { ...(answer(annual) as { value: LeaveAdjustmentDetailsPage }).value, rows: [], total: { count: 0, capped: false } } });
    await user.type(box, 'nobody');
    await waitFor(() => expect(readDetails).toHaveBeenLastCalledWith({ id: ANNUAL, search: 'nobody', after: null }));
    expect(await screen.findByText(M.balances.noMatch.replace('{query}', 'nobody'))).toBeTruthy();
  });

  it('say so when they cannot be read, and keep what the row already said', async () => {
    readDetails.mockRejectedValue(new Error('offline'));
    const user = table();
    await user.click(viewOf('7F4A1C2E'));
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText(messages.components.pagedSearch.failed, { exact: false })).toBeTruthy();
    expect(drawer.textContent).toContain('Goodwill day');
  });
});

describe('the filters', () => {
  const filters = (inUse: LeaveAdjustmentFilters = {}, size = '') => inApp(
    <AdjustmentFilters title={L.adjustmentsRecentTitle} base={LIST} size={size} filters={inUse}
      companies={[{ value: 'c1', label: 'Fictional Foods' }]} leaveTypes={[{ value: 't1', label: 'Annual Leave' }]} />,
  );
  const button = () => screen.getByTestId('adjustment-filters-button');
  const row = () => screen.getByTestId('adjustment-filter-row');
  /** What the button says and whether it says it is open, and whether the filters are there. */
  const state = () => [screen.getByRole('button', { name: /^Filters/ }).getAttribute('aria-expanded'), !row().hidden];
  const named = (name: string) => screen.queryByRole('button', { name }) === button();
  const employee = () => screen.getByRole<HTMLInputElement>('searchbox', { name: M.filters.employee });
  const type = () => screen.getByRole<HTMLSelectElement>('combobox', { name: M.filters.type });

  it('are closed when the page opens, also when the address uses some, and the button says how many are in use', () => {
    const page = render(filters());
    expect(screen.getByText(L.adjustmentsRecentTitle)).toBeTruthy();
    expect(state()).toEqual(['false', false]);
    expect(named('Filters')).toBe(true);
    expect(screen.queryByRole('search')).toBeNull();
    expect(screen.queryByRole('button', { name: M.filters.apply })).toBeNull();
    page.unmount();
    render(filters({ companyId: 'c1', leaveTypeId: 't1', direction: 'add', from: '2026-12-01', to: '2026-12-31', search: 'mei' }));
    expect(state()).toEqual(['false', false]);
    expect(named('Filters (5)'), 'From and To are one filter').toBe(true);
  });

  it.each([[{ from: '2026-12-01' }, 1], [{ to: '2026-12-31' }, 1], [{ from: '2026-12-01', to: '2026-12-31', search: 'mei' }, 2], [{ direction: 'deduct' }, 1]] as [LeaveAdjustmentFilters, number][])('%j is %i', (inUse, count) => {
    render(filters(inUse));
    expect(named(`Filters (${count})`)).toBe(true);
  });

  it('open and close with Enter and with Space, and closed they are no stop for Tab', async () => {
    const user = userEvent.setup();
    render(filters());
    await user.tab();
    expect(document.activeElement).toBe(button());
    await user.tab();
    expect(document.activeElement, 'nothing after the button').toBe(document.body);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(state()).toEqual(['true', true]);
    expect(button().getAttribute('aria-controls')).toBe(row().id);
    // Company, Leave Type, Adjustment Type, From, To, Employee, Clear All, Reset, Apply Filters.
    const stops: (string | null)[] = [];
    for (let i = 0; i < 9; i++) {
      await user.tab();
      stops.push(document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.getAttribute('placeholder') ?? document.activeElement!.textContent);
    }
    expect(stops).toEqual([M.filters.company, M.filters.leaveType, M.filters.type, `${M.filters.dateFrom}: ${M.filters.from}`, `${M.filters.dateTo}: ${M.filters.to}`,
      M.filters.employeePlaceholder, M.filters.clearAll, M.filters.reset, M.filters.apply]);
    button().focus();
    await user.keyboard(' ');
    expect(state()).toEqual(['false', false]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keep what was chosen and not applied when they are closed, and do not count it', async () => {
    const user = userEvent.setup();
    render(filters({ search: 'mei' }));
    await user.click(button());
    await user.selectOptions(type(), 'deduct');
    await user.type(employee(), ' wong');
    await user.click(button());
    expect(named('Filters (1)')).toBe(true);
    await user.click(button());
    expect([employee().value, type().value]).toEqual(['mei wong', 'deduct']);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('stay open when they are applied, and the button then counts them', async () => {
    const user = userEvent.setup();
    const { rerender } = render(filters());
    await user.click(button());
    await user.type(employee(), 'mei');
    await user.click(screen.getByRole('button', { name: M.filters.apply }));
    expect(named('Filters')).toBe(true);
    rerender(filters({ search: 'mei' }));
    expect(state()).toEqual(['true', true]);
    expect(named('Filters (1)')).toBe(true);
    expect(employee().value).toBe('mei');
  });

  it('change nothing until Apply Filters, which opens the first page with them', async () => {
    const user = userEvent.setup();
    render(filters({}, '50'));
    await user.click(button());
    await user.type(employee(), ' mei ');
    await user.selectOptions(type(), 'deduct');
    expect(router.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: M.filters.apply }));
    expect(router.push.mock.calls).toEqual([[`${LIST}?direction=deduct&q=mei&size=50`]]);
  });

  it('Enter in the employee box applies them too', async () => {
    const user = userEvent.setup();
    render(filters());
    await user.click(button());
    await user.type(employee(), 'EMP-1{Enter}');
    expect(router.push.mock.calls).toEqual([[`${LIST}?q=EMP-1`]]);
  });

  it('Reset puts the boxes back to the filters in use; Clear All removes every one', async () => {
    const user = userEvent.setup();
    render(filters({ search: 'mei', direction: 'add' }));
    await user.click(button());
    await user.clear(employee());
    await user.selectOptions(type(), 'deduct');
    await user.click(screen.getByRole('button', { name: M.filters.reset }));
    expect([employee().value, type().value]).toEqual(['mei', 'add']);
    expect(router.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: M.filters.clearAll }));
    expect([employee().value, type().value]).toEqual(['', '']);
    expect(router.push.mock.calls).toEqual([[LIST]]);
  });

  it('follow the address when Back changes the filters in use, and so does the number', async () => {
    const { rerender } = render(filters({ search: 'mei' }));
    await userEvent.setup().click(button());
    expect(employee().value).toBe('mei');
    rerender(filters({ search: 'arif', direction: 'deduct' }));
    expect([employee().value, type().value]).toEqual(['arif', 'deduct']);
    expect(named('Filters (2)')).toBe(true);
  });
});
