/** Board 6da9ffc4 — the Leave Entitlement Overview and its Details drawer, rendered.
 *  Overview: Expired B/F and Overutilized as labels under the name only when not zero (Overutilized red WITH the
 *  word); the reason beside a zero (amber + warning sign + words only where HR must act, grey otherwise); shared
 *  balances under one heading; search and quick filters hide rows and never change a figure; sticky headings and no
 *  sideways scrolling from `lg` up; each Details button is a dialog opener focus can return to.
 *  Drawer: opens on `?type=` (a deep link) with the leave type, year, employee and the row's figures in its header;
 *  Previous, Next and the picker change the leave type without closing; Escape and Close navigate to the address
 *  without `?type=` and return focus to the row's Details button.
 *  Display fixtures with invented names and literal figures; the DB tests prove where the figures come from. */
import type { MouseEvent, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import messages from '../messages/en.json';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: ReactNode; scroll?: boolean; onClick?: (e: MouseEvent) => void }) => {
    const { scroll, ...attrs } = rest;
    return <a href={href} data-scroll={scroll === false ? 'false' : undefined} {...attrs} onClick={(e) => { e.preventDefault(); onClick?.(e); }}>{children}</a>;
  },
}));

import { EntitlementOverview } from '../app/admin/leave-config/leave-management/entitlement-overview';
import { EntitlementDrawer, type DrawerFigure } from '../app/admin/leave-config/leave-management/entitlement-drawer';
import type { LeaveEntitlementOverview, LeaveEntitlementOverviewRow } from '../app/admin/leave-config/leave-management/overview-data';
import { WORKSPACE_VIEW_PENDING_EVENT } from '../lib/employee-panel-events';

const EMP = '44444444-4444-4444-8444-444444444444';
const AL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ML = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SL = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const ROUTE = '/admin/leave-config/leave-management';
const pool = {
  sourceLeaveTypeId: AL, sourceLeaveTypeName: 'Fictional Annual', contributingLeaveTypes: ['Fictional Annual', 'Fictional Emergency'],
  contributions: [{ leaveTypeId: EL, leaveType: 'Fictional Emergency', code: 'FEL', share: 1, pendingShare: 0 }],
};
const row = (over: Partial<LeaveEntitlementOverviewRow>): LeaveEntitlementOverviewRow => ({
  leaveTypeId: AL, leaveType: 'Fictional Annual', code: 'FAL', entitlementYear: '2026', cycleStart: '2026-01-01', cycleEnd: '2026-12-31',
  ytdEntitled: 7, fullEntitlement: 14, share: null, pendingShare: null, entitlementStatus: 'granted', entitlementTemplateName: null,
  entitlementFromPool: null, sharedBalance: null, broughtForward: 2, taken: 3, pending: 1, adjustment: 0, overutilized: 0, forfeitedBf: 0,
  balance: 6, breakdown: { leaveTypeId: AL } as never, available: 5, visual: { color: null, icon: null, code: 'FAL' },
  hrExplanation: { sharedBalance: null, entitlementFromPool: null }, asOf: '2026-06-15',
  ...over,
} as LeaveEntitlementOverviewRow);
const rows = [
  row({ sharedBalance: pool as never, share: 1, available: 4 }),
  row({ leaveTypeId: EL, leaveType: 'Fictional Emergency', code: 'FEL', sharedBalance: pool as never, entitlementFromPool: 'Fictional Annual',
    entitlementStatus: 'no_entitlement_table', taken: 0, pending: 0, share: 1, available: 4, ytdEntitled: 0, fullEntitlement: 0 }),
  row({ leaveTypeId: ML, leaveType: 'Fictional Medical', code: 'FML', entitlementStatus: 'not_generated', available: 0, taken: 0, ytdEntitled: 0, fullEntitlement: 0, broughtForward: 0, pending: 0 }),
  row({ leaveTypeId: SL, leaveType: 'Fictional Study', code: 'FSL', available: -0.5, taken: 4.5, overutilized: 0.5, forfeitedBf: 1, pending: 0 }),
];
const overview: LeaveEntitlementOverview = {
  employmentId: EMP, currentYear: 2026, selectedYear: 2026, years: [2026], asOf: '2026-06-15', rows, ineligibleWithDays: 0, ineligibleNames: [],
};
const hidden = { emp: EMP, tab: 'entitlement' };
const intl = ({ children }: { children: ReactNode }) => <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{children}</NextIntlClientProvider>;
const render = (ui: ReactNode) => rtlRender(<>{ui}</>, { wrapper: intl });
const byType = (id: string) => document.getElementById(`leave-entitlement-row-${id}`) as HTMLTableRowElement;
const visibleIds = () => screen.getAllByTestId('leave-entitlement-overview-row').filter((r) => !(r as HTMLTableRowElement).hidden).map((r) => r.getAttribute('data-leave-type-id'));

beforeEach(() => push.mockClear());
afterEach(cleanup);

describe('6da9ffc4 Leave Entitlement Overview', () => {
  it('shows Expired B/F and Overutilized under the name only when not zero, Overutilized in red with the word', async () => {
    render(await EntitlementOverview({ overview, action: ROUTE, hidden }));
    expect(within(byType(AL)).queryByTestId('leave-entitlement-labels')).toBeNull();
    const labels = within(byType(SL)).getByTestId('leave-entitlement-labels');
    expect(labels.querySelector('[data-label="forfeitedBf"]')!.textContent).toBe('Expired B/F 1.00');
    const over = labels.querySelector('[data-label="overutilized"]')!;
    expect(over.textContent).toBe('Overutilized 0.50');
    expect(over.className).toContain('text-destructive');
  });

  it('explains a zero in its own voice: amber with a warning and words where HR must act, grey for a borrower', async () => {
    render(await EntitlementOverview({ overview, action: ROUTE, hidden }));
    const medical = within(byType(ML)).getByTestId('leave-entitlement-reason');
    expect(medical.getAttribute('data-tone')).toBe('warn');
    // 639fc85c: a leave type no table gives this employee is no longer listed; amber is for the ones that do apply.
    expect(medical.textContent).toBe(`Needs attention: ${messages.me.leaveBalanceTable.statusNotGenerated}`);
    expect(medical.querySelector('svg')).not.toBeNull();
    expect(medical.getAttribute('title')).toBe(messages.me.leaveBalanceTable.statusNotGeneratedTip);
    // The borrower's status is the pool's: the pooled caption outranks it, muted, no warning.
    const emergency = within(byType(EL)).getByTestId('leave-entitlement-reason');
    expect(emergency.getAttribute('data-tone')).toBe('muted');
    expect(emergency.textContent).toBe('No entitlement of its own — draws on the Fictional Annual pool');
    expect(emergency.querySelector('svg')).toBeNull();
    expect(within(byType(AL)).queryByTestId('leave-entitlement-reason')).toBeNull();
  });

  it('groups a shared balance under one heading, pool first, and shows the pool\'s Available once', async () => {
    render(await EntitlementOverview({ overview, action: ROUTE, hidden }));
    const body = screen.getByTestId('leave-entitlement-overview-table').querySelector('tbody')!;
    expect([...body.children].map((tr) => tr.getAttribute('data-testid') === 'leave-entitlement-pool-heading' ? 'heading' : tr.getAttribute('data-leave-type-id')))
      .toEqual(['heading', AL, EL, ML, SL]);
    expect(byType(AL).querySelector('[data-col="available"]')!.textContent).toBe('4.00');
    expect(byType(EL).querySelector('[data-col="available"]')!.textContent).toBe('Uses Fictional Annual balance');
    // 639fc85c: so are its brought forward and adjustment.
    for (const col of ['broughtForward', 'adjustment']) expect(byType(EL).querySelector(`[data-col="${col}"]`)!.textContent, col).toBe('—');
    expect(byType(AL).querySelector('[data-col="broughtForward"]')!.textContent).toBe('2.00');
    expect(byType(EL).getAttribute('data-group')).toBe(AL);
  });

  it('searches and filters rows on screen only; a pool heading hides with its last row', async () => {
    render(await EntitlementOverview({ overview, action: ROUTE, hidden }));
    const before = screen.getAllByTestId('leave-entitlement-overview-row').map((r) => r.innerHTML);
    expect(visibleIds()).toEqual([AL, EL, ML, SL]);
    act(() => { fireEvent.change(screen.getByTestId('leave-entitlement-search'), { target: { value: 'fml' } }); });
    expect(visibleIds()).toEqual([ML]);
    expect((screen.getByTestId('leave-entitlement-pool-heading') as HTMLTableRowElement).hidden).toBe(true);
    expect(screen.getByTestId('leave-entitlement-filter-count').textContent).toBe('Showing 1 of 4 leave types');
    act(() => { fireEvent.change(screen.getByTestId('leave-entitlement-search'), { target: { value: '' } }); });
    const chip = (f: string) => document.querySelector(`[data-filter="${f}"]`) as HTMLButtonElement;
    act(() => { fireEvent.click(chip('zero_balance')); });
    expect(chip('zero_balance').getAttribute('aria-pressed')).toBe('true');
    expect(visibleIds()).toEqual([ML, SL]);
    act(() => { fireEvent.click(chip('with_balance')); });
    expect(visibleIds()).toEqual([AL, EL]);
    act(() => { fireEvent.click(chip('shared')); });
    expect(visibleIds()).toEqual([AL, EL]);
    expect((screen.getByTestId('leave-entitlement-pool-heading') as HTMLTableRowElement).hidden).toBe(false);
    act(() => { fireEvent.change(screen.getByTestId('leave-entitlement-search'), { target: { value: 'nothing here' } }); });
    expect(visibleIds()).toEqual([]);
    expect(screen.getByTestId('leave-entitlement-filter-count').textContent).toBe(messages.admin.leaveManagement.filterNone);
    act(() => { fireEvent.click(chip('all')); fireEvent.change(screen.getByTestId('leave-entitlement-search'), { target: { value: '' } }); });
    expect(visibleIds()).toEqual([AL, EL, ML, SL]);
    // Not one figure moved.
    expect(screen.getAllByTestId('leave-entitlement-overview-row').map((r) => r.innerHTML)).toEqual(before);
  });

  // 1e25a432: on a wide screen with too little room (the employee list is open) the rows are blocks, and nothing scrolls sideways.
  it('keeps the headings in view and scrolls sideways only where its box is too narrow', async () => {
    render(await EntitlementOverview({ overview, action: ROUTE, hidden }));
    const table = screen.getByTestId('leave-entitlement-overview-table');
    for (const th of table.querySelectorAll('thead th')) expect(th.className).toContain('sticky top-0');
    expect(table.parentElement!.className).toBe('overflow-x-auto @min-[57.5rem]:[&:not(:lang(ta))]:overflow-visible lg:@max-[56rem]:overflow-visible');
    expect(table.parentElement!.parentElement!.className).toBe('@container');
    expect(table.hasAttribute('data-wrap-headings')).toBe(true);
    expect(table.querySelectorAll('thead th')).toHaveLength(9);
  });

  it('makes each Details button a dialog opener with its own id, label and address', async () => {
    render(await EntitlementOverview({ overview, action: ROUTE, hidden, selectedType: ML }));
    const button = within(byType(ML)).getByTestId('view-details');
    expect(button.id).toBe(`leave-entitlement-details-button-${ML}`);
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-label')).toBe('View details for Fictional Medical');
    expect(button.getAttribute('aria-current')).toBe('true');
    expect(button.getAttribute('data-scroll')).toBe('false');
    expect(byType(ML).getAttribute('data-selected')).toBe('true');
    const url = new URL(button.getAttribute('href')!, 'http://x');
    expect(Object.fromEntries(url.searchParams)).toEqual({ emp: EMP, tab: 'entitlement', type: ML });
    const heard: { key: string; scope?: string }[] = [];
    const listen = (e: Event) => heard.push((e as CustomEvent<{ key: string; scope?: string }>).detail);
    window.addEventListener(WORKSPACE_VIEW_PENDING_EVENT, listen);
    fireEvent.click(within(byType(SL)).getByTestId('view-details'));
    window.removeEventListener(WORKSPACE_VIEW_PENDING_EVENT, listen);
    expect(heard).toEqual([{ key: `2026|${SL}`, scope: 'details' }]);
  });
});

describe('6da9ffc4 Details drawer', () => {
  const figures: DrawerFigure[] = [
    { key: 'fullEntitlement', label: 'Annual Entitlement', value: '14.00' },
    { key: 'ytdEntitled', label: 'Earned to Date', value: '7.00' },
    { key: 'broughtForward', label: 'Brought Forward', value: '2.00' },
    { key: 'adjustment', label: 'Adjustment', value: '0.00' },
    { key: 'taken', label: 'Leave Taken', value: '3.00' },
    { key: 'pending', label: 'Pending Duration', value: '1.00' },
    { key: 'available', label: 'Available Balance', value: '-0.50', negative: true },
  ];
  const href = (id: string) => `${ROUTE}?emp=${EMP}&tab=entitlement&type=${id}`;
  const options = [AL, EL, ML, SL].map((id, i) => ({ id, label: ['Fictional Annual (FAL)', 'Fictional Emergency (FEL)', 'Fictional Medical (FML)', 'Fictional Study (FSL)'][i], href: href(id) }));
  const CLOSE = `${ROUTE}?emp=${EMP}&tab=entitlement`;
  const drawer = (typeId: string | null) => (
    <>
      <button type="button" id={`leave-entitlement-details-button-${ML}`}>Details for Medical</button>
      <EntitlementDrawer open={typeId != null} typeId={typeId} viewYear={2026} title={`Fictional Medical · Leave Year 2026`}
        context="Fictional Nurul · Employee ID FIC-001 · Leave Year 2026" figures={figures} options={options} closeHref={CLOSE}>
        <div data-testid="drawer-body">Sections</div>
      </EntitlementDrawer>
    </>
  );

  it('opens on a deep link with the context and the row\'s figures, and switches type with Previous, Next and the picker', () => {
    render(drawer(ML));
    const dialog = screen.getByRole('dialog');
    // A right-side panel on a desktop, full screen below `lg` (phones and tablets): the shared drawer's widths.
    expect(dialog.className).toContain('right-0');
    expect(dialog.className).toContain('w-full');
    expect(dialog.className).toContain('lg:w-[clamp(36rem,40vw,48rem)]');
    expect(within(dialog).getByRole('heading').textContent).toBe('Fictional Medical · Leave Year 2026');
    expect(dialog.textContent).toContain('Fictional Nurul · Employee ID FIC-001 · Leave Year 2026');
    expect([...screen.getByTestId('leave-entitlement-drawer-figures').querySelectorAll('dd')].map((d) => d.textContent))
      .toEqual(['14.00', '7.00', '2.00', '0.00', '3.00', '1.00', '-0.50']);
    expect(screen.getByTestId('leave-entitlement-drawer-figures').querySelector('[data-figure-key="available"] dd')!.className).toContain('text-destructive');
    expect(screen.getByTestId('leave-details-previous').getAttribute('href')).toBe(href(EL));
    expect(screen.getByTestId('leave-details-next').getAttribute('href')).toBe(href(SL));
    const picker = screen.getByTestId('leave-details-picker') as HTMLSelectElement;
    expect(picker.value).toBe(ML);
    expect([...picker.options].map((o) => o.textContent)).toEqual(options.map((o) => o.label));
    fireEvent.change(picker, { target: { value: AL } });
    expect(push).toHaveBeenCalledWith(href(AL), { scroll: false });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByTestId('drawer-body').textContent).toBe('Sections');
  });

  it('has no Previous on the first type and no Next on the last', () => {
    render(drawer(AL));
    expect(screen.queryByTestId('leave-details-previous')).toBeNull();
    expect(screen.getByTestId('leave-details-next').getAttribute('href')).toBe(href(EL));
    cleanup();
    render(drawer(SL));
    expect(screen.queryByTestId('leave-details-next')).toBeNull();
  });

  it('Escape closes it at once, navigates to the address without the type and returns focus to the row\'s Details button', async () => {
    render(drawer(ML));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(push).toHaveBeenCalledWith(CLOSE, { scroll: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement?.id).toBe(`leave-entitlement-details-button-${ML}`));
  });

  it('the Close button does the same, and never scrolls the page to the row', async () => {
    render(drawer(ML));
    const focus = vi.spyOn(document.getElementById(`leave-entitlement-details-button-${ML}`)!, 'focus');
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }));
    expect(push).toHaveBeenCalledWith(CLOSE, { scroll: false });
    await waitFor(() => expect(document.activeElement?.id).toBe(`leave-entitlement-details-button-${ML}`));
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it('renders nothing while no leave type is open', () => {
    render(drawer(null));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
