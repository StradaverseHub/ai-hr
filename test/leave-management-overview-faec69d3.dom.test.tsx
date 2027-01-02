/** Board faec69d3 — the Leave Entitlement Overview tab, rendered: column order and names, "—" (never 0.00) for a
 * missing figure, a negative Available Balance in red with its minus sign, the pooled borrower's days shown once,
 * View details per row, the empty and ineligible states, and the Leave Year selector (keeps the employee and tab,
 * hides the previous year's figures until the new year arrives). Figures here are display fixtures; the DB test
 * (leave-management-overview-faec69d3.test.ts) proves they are Employee Balances' figures. All names invented.
 * 6da9ffc4 updated the column set (seven figures; Expired B/F and Overutilized became labels under the name, see
 * leave-entitlement-drawer-6da9ffc4.dom.test.tsx) and grouped shared balances under one heading. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import messages from '../messages/en.json';
import { WORKSPACE_VIEW_PENDING_EVENT } from '../lib/employee-panel-events';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }),
}));
// The side-sheet itself is Employee Balances' component (its own tests); here only what the row hands it matters.
vi.mock('../components/leave/EntitlementBreakdown', () => ({
  EntitlementBreakdown: (p: { triggerLabel: string; asOf: string; summary: { available: number } }) => (
    <button type="button" data-testid="view-details" data-as-of={p.asOf} data-available={p.summary.available}>{p.triggerLabel}</button>
  ),
}));

import { EntitlementOverview } from '../app/admin/leave-config/leave-management/entitlement-overview';
import { WorkspaceSwitchGuard } from '../app/admin/leave-config/leave-management/workspace-client';
import type { LeaveEntitlementOverview, LeaveEntitlementOverviewRow } from '../app/admin/leave-config/leave-management/overview-data';

const EMP = '44444444-4444-4444-8444-444444444444';
const AL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ML = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const lm = messages.admin.leaveManagement;
const pool = {
  sourceLeaveTypeId: AL, sourceLeaveTypeName: 'Fictional Annual', contributingLeaveTypes: ['Fictional Annual', 'Fictional Emergency'],
  contributions: [{ leaveTypeId: EL, leaveType: 'Fictional Emergency', code: 'FEL', share: 1, pendingShare: 0 }],
};
const row = (over: Partial<LeaveEntitlementOverviewRow>): LeaveEntitlementOverviewRow => ({
  leaveTypeId: AL, leaveType: 'Fictional Annual', code: 'FAL', entitlementYear: '2026', cycleStart: '2026-01-01', cycleEnd: '2026-12-31',
  ytdEntitled: 7, fullEntitlement: 14, share: null, pendingShare: null, entitlementStatus: 'granted', entitlementTemplateName: null,
  entitlementFromPool: null, sharedBalance: null, broughtForward: 2, taken: 3, pending: 1, adjustment: 0, overutilized: 0, forfeitedBf: 0.5,
  balance: 6, breakdown: { leaveTypeId: AL } as never, available: 5, visual: { color: null, icon: null, code: 'FAL' },
  hrExplanation: { sharedBalance: null, entitlementFromPool: null }, asOf: '2026-06-15',
  ...over,
} as LeaveEntitlementOverviewRow);
const overview = (over: Partial<LeaveEntitlementOverview> = {}): LeaveEntitlementOverview => ({
  employmentId: EMP, currentYear: 2026, selectedYear: 2026, years: [2026, 2025], asOf: '2026-06-15', rows: [row({})], ineligibleWithDays: 0, ineligibleTypes: [], ...over,
});
const hidden = { emp: EMP, tab: 'entitlement', pickerQ: 'fictional' };
const intl = ({ children }: { children: ReactNode }) => <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{children}</NextIntlClientProvider>;
const render = (ui: ReactNode) => rtlRender(<>{ui}</>, { wrapper: intl });
const show = async (o: LeaveEntitlementOverview) => render(await EntitlementOverview({ overview: o, action: '/admin/leave-config/leave-management', hidden }));
const cell = (tr: HTMLElement, col: string) => tr.querySelector(`[data-col="${col}"]`) as HTMLElement;

beforeEach(() => push.mockClear());
afterEach(cleanup);

describe('faec69d3 Leave Entitlement Overview', () => {
  it('shows the plan\'s columns, in order, under the system\'s figure names', async () => {
    await show(overview());
    const heads = within(screen.getByTestId('leave-entitlement-overview-table')).getAllByRole('columnheader').map((th) => th.textContent);
    expect(heads).toEqual([
      lm.colLeaveType, lm.colAnnualEntitlement, messages.leaveFigure.earnedToDate, messages.leave.inquiry.colBroughtForward,
      messages.me.leaveBalanceTable.colAdjustment, lm.colLeaveTaken, lm.colPendingDuration, messages.leaveFigure.availableBalance, lm.colDetails,
    ]);
    expect(heads).toEqual(['Leave Type', 'Annual Entitlement', 'Earned to Date', 'Brought Forward', 'Adjustment',
      'Leave Taken', 'Pending Duration', 'Available Balance', 'Details']);
    const [tr] = screen.getAllByTestId('leave-entitlement-overview-row');
    expect(['fullEntitlement', 'ytdEntitled', 'broughtForward', 'adjustment', 'taken', 'pending', 'available'].map((c) => cell(tr, c).textContent))
      .toEqual(['14.00', '7.00', '2.00', '0.00', '3.00', '1.00', '5.00']);
    // 6da9ffc4: Expired Brought Forward is not zero here, so it shows as a label under the name.
    expect(within(tr).getByTestId('leave-entitlement-labels').textContent).toBe('Expired B/F 0.50');
    expect(screen.getByText('Figures as of 2026-06-15')).toBeTruthy();
    // e69ea031: View details opens the Details section on this tab, keeping employee, tab and panel search.
    const view = within(tr).getByTestId('view-details');
    expect(view.textContent).toBe('View details');
    const href = new URL(view.getAttribute('href')!, 'http://x');
    expect(Object.fromEntries(href.searchParams)).toEqual({ emp: EMP, tab: 'entitlement', pickerQ: 'fictional', type: AL });
    expect(href.hash).toBe('');
  });

  it('prints a missing figure as an em dash with a hint, never as 0.00, and a real zero as 0.00', async () => {
    await show(overview({ rows: [row({ fullEntitlement: null, ytdEntitled: null, adjustment: 0, breakdown: null })] }));
    const [tr] = screen.getAllByTestId('leave-entitlement-overview-row');
    for (const col of ['fullEntitlement', 'ytdEntitled']) {
      expect(cell(tr, col).textContent).toBe('—');
      expect(cell(tr, col).querySelector('[data-figure="missing"]')?.getAttribute('title')).toBe('Not available for this leave type');
    }
    expect(cell(tr, 'adjustment').textContent).toBe('0.00');
    expect(within(tr).queryByTestId('view-details')).toBeNull();
  });

  it('shows a negative Available Balance in red with a minus sign, in the emphasised column', async () => {
    await show(overview({ rows: [row({ available: -1.5 }), row({ leaveTypeId: ML, leaveType: 'Fictional Medical', code: 'FML', available: 2 })] }));
    const [neg, pos] = screen.getAllByTestId('leave-entitlement-overview-row');
    expect(cell(neg, 'available').textContent).toBe('-1.50');
    expect(cell(neg, 'available').className).toContain('text-destructive');
    expect(cell(neg, 'available').className).toContain('font-semibold');
    expect(cell(pos, 'available').className).not.toContain('text-destructive');
    expect(neg.querySelector('th')!.className).toContain('sticky');
  });

  it('counts a pooled borrower\'s days once: the borrower names the pool, its Taken stays 0.00', async () => {
    await show(overview({ rows: [
      row({ sharedBalance: pool as never, share: 1, available: 4 }),
      row({ leaveTypeId: EL, leaveType: 'Fictional Emergency', code: 'FEL', sharedBalance: pool as never, entitlementFromPool: 'Fictional Annual', taken: 0, pending: 0, share: 1, available: 4 }),
    ] }));
    const [annual, emergency] = screen.getAllByTestId('leave-entitlement-overview-row');
    expect(cell(emergency, 'taken').textContent).toBe('0.00');
    expect(within(emergency).getByTestId('leave-entitlement-overview-caption').textContent).toContain("Used from Fictional Annual's balance: 1.00");
    expect(within(annual).getByTestId('leave-entitlement-overview-caption').textContent).toContain('Used as Fictional Emergency: 1.00');
    // 6da9ffc4: one heading names the pool and every type that uses it; the borrower's Available says whose it uses.
    expect(screen.getByTestId('leave-entitlement-pool-heading').textContent)
      .toBe('Shared balance: Fictional Annual, used by Fictional Annual, Fictional Emergency. One balance, counted once.');
    expect(cell(emergency, 'available').textContent).toBe('Uses Fictional Annual balance');
    expect(cell(annual, 'available').textContent).toBe('4.00');
  });

  it('says no leave types apply for the year instead of a table of zeros, and names the ineligible types with days', async () => {
    await show(overview({ rows: [], ineligibleWithDays: 2, ineligibleTypes: [{ name: 'Fictional Study', balance: 3 }, { name: 'Fictional Exam', balance: -0.5 }] }));
    expect(screen.queryByTestId('leave-entitlement-overview-table')).toBeNull();
    expect(screen.getByTestId('leave-entitlement-overview-empty').textContent).toBe('No leave types apply to this employee for 2026');
    const notice = screen.getByTestId('leave-entitlement-overview-ineligible');
    expect(notice.textContent).toContain('2 leave types this employee is not eligible for still have days recorded.');
    expect(within(notice).getByTestId('leave-entitlement-overview-ineligible-names').textContent).toBe('Not eligible: Fictional Study (balance 3.00), Fictional Exam (balance -0.50).');
    // 0c66303a: the days stand beside each name, so nothing has to be opened to see them.
    expect(within(notice).queryByRole('link')).toBeNull();
    cleanup();
    await show(overview());
    expect(screen.queryByTestId('leave-entitlement-overview-ineligible')).toBeNull();
  });

  it('labels a past year as at its year end and an anniversary type with its own leave year', async () => {
    await show(overview({ selectedYear: 2025, asOf: '2025-12-31', rows: [row({ cycleStart: '2025-04-01', cycleEnd: '2026-03-31', asOf: '2026-03-31' })] }));
    expect(screen.getByText('Figures as at the end of the 2025 leave year')).toBeTruthy();
    const [tr] = screen.getAllByTestId('leave-entitlement-overview-row');
    expect(within(tr).getByTestId('leave-entitlement-overview-caption').textContent).toBe('Leave year 2025-04-01 – 2026-03-31');
    expect(new URL(within(tr).getByTestId('view-details').getAttribute('href')!, 'http://x').searchParams.get('leaveYear')).toBe('2025');
  });

  it('offers only the given years and changes the year keeping the employee, tab and panel search', async () => {
    await show(overview());
    const select = screen.getByLabelText('Leave year') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['2026', '2025']);
    expect(select.value).toBe('2026');
    const heard: string[] = [];
    const listen = (e: Event) => heard.push((e as CustomEvent<{ key: string }>).detail.key);
    window.addEventListener(WORKSPACE_VIEW_PENDING_EVENT, listen);
    fireEvent.change(select, { target: { value: '2025' } });
    window.removeEventListener(WORKSPACE_VIEW_PENDING_EVENT, listen);
    expect(heard).toEqual(['entitlement|2025']);
    const url = new URL(push.mock.lastCall![0], 'http://x');
    expect(url.pathname).toBe('/admin/leave-config/leave-management');
    expect(Object.fromEntries(url.searchParams)).toEqual({ emp: EMP, tab: 'entitlement', pickerQ: 'fictional', leaveYear: '2025' });
    // Without script the same form submits the same fields.
    const form = screen.getByTestId('leave-management-year') as HTMLFormElement;
    expect(form.getAttribute('method')).toBe('GET');
    expect([...form.querySelectorAll('input[type="hidden"]')].map((i) => (i as HTMLInputElement).name).sort()).toEqual(['emp', 'pickerQ', 'tab']);
  });

  it('never shows the previous year\'s figures while the next year loads', async () => {
    const tree = async (o: LeaveEntitlementOverview) => (
      <WorkspaceSwitchGuard employeeId={EMP} viewKey={`entitlement|${o.selectedYear}`} watchViews loadingLabel="Loading">
        {await EntitlementOverview({ overview: o, action: '/admin/leave-config/leave-management', hidden })}
      </WorkspaceSwitchGuard>
    );
    const y2026 = overview({ rows: [row({ available: 5 })] });
    const y2025 = overview({ selectedYear: 2025, asOf: '2025-12-31', rows: [row({ available: 9, asOf: '2025-12-31' })] });
    const { rerender } = render(await tree(y2026));
    const rerenderIntl = async (o: LeaveEntitlementOverview) => rerender(<>{await tree(o)}</>);
    expect(cell(screen.getAllByTestId('leave-entitlement-overview-row')[0], 'available').textContent).toBe('5.00');
    act(() => { fireEvent.change(screen.getByLabelText('Leave year'), { target: { value: '2025' } }); });
    expect(screen.getByTestId('leave-management-switching')).toBeTruthy();
    expect(screen.queryByTestId('leave-entitlement-overview-row')).toBeNull();
    await rerenderIntl(y2025);
    expect(screen.queryByTestId('leave-management-switching')).toBeNull();
    expect(cell(screen.getAllByTestId('leave-entitlement-overview-row')[0], 'available').textContent).toBe('9.00');
  });
});
