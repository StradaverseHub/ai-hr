/** Board e69ea031 — the Details section under the Leave Entitlement Overview, rendered: its title and Back to
 * Overview, the four sections (configuration, summary with credits, balance movement with records, current
 * balance), "Not recorded" never 0.00, empty lists, the records error with Retry, the pooled borrower's note, the
 * highlighted row, and the details guard (switching leave type hides the previous type's details, not the
 * overview). Display fixtures with independent literal values; the DB test proves where they come from. */
import type { MouseEvent, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import messages from '../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: ReactNode; onClick?: (e: MouseEvent) => void }) => (
    <a href={href} {...rest} onClick={(e) => { e.preventDefault(); onClick?.(e); }}>{children}</a>
  ),
}));
vi.mock('../components/leave/EntitlementBreakdown', () => ({
  EntitlementBreakdown: (p: { triggerLabel: string }) => <button type="button" data-testid="explain">{p.triggerLabel}</button>,
}));

import { EntitlementDetails } from '../app/admin/leave-config/leave-management/entitlement-details';
import { EntitlementOverview } from '../app/admin/leave-config/leave-management/entitlement-overview';
import { WorkspaceSwitchGuard } from '../app/admin/leave-config/leave-management/workspace-client';
import type { LeaveEntitlementDetails, LeaveEntitlementOverview, LeaveEntitlementOverviewRow } from '../app/admin/leave-config/leave-management/overview-data';
import type { LeaveManagementDetailRecords } from '../core/leave-management';

const EMP = '44444444-4444-4444-8444-444444444444';
const AL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ML = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const REQ = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const d = messages.admin.leaveManagement.details;

const derivation = {
  entitlement: { tableName: 'Fictional Executive Table', via: 'scheme', schemeName: 'Fictional Executive Scheme', winReason: null, hiredOn: '2021-03-01', serviceYears: 4, band: { fromYears: 3, toYears: 5 }, days: 18 },
  earned: { method: 'earned_monthly', leaveYear: 'calendar', leaveYearOverride: null, cycleEnd: '2026-12-31', rounding: 'none', joinYear: null,
    credits: [{ effectiveOn: '2026-01-31', days: 1.5, kind: 'grant' }, { effectiveOn: '2026-04-01', days: 0.5, kind: 'profile_recalc' }] },
  carry: { rule: 'on', maxDays: 5, percent: null },
  adjustments: { manual: [{ effectiveOn: '2026-02-01', days: 2, reason: 'Fictional festive grant' }, { effectiveOn: '2026-03-01', days: 1, reason: 'Fictional correction' }],
    system: [{ effectiveOn: '2026-05-01', days: -0.5, kind: 'a2c_recalc' }] },
  taken: { leaveDays: 2, other: [] },
  pending: [{ startDate: '2026-07-01', endDate: '2026-07-01', days: 1 }],
  forfeited: [{ effectiveOn: '2026-01-01', days: 1, kind: 'carry_cap' }, { effectiveOn: '2026-03-31', days: 2, kind: 'carry_expiry' }],
};
const breakdown = {
  leaveTypeId: AL, leaveType: 'Fictional Annual', asOf: '2026-06-15', cycleStart: '2026-01-01', eligibleDays: 18,
  entitlement: { annualEntitlementDays: 18, prorated: false, eligibleCalendarDays: null, daysInLeaveYear: null, unroundedEntitlementDays: 18, displayEntitlementDays: 18, roundingApplied: false },
  currentYearEntitlement: 7.5, carriedForward: 3, carryForwardRemaining: 1, carryForwardExpiryDate: '2026-03-31', broughtForward: 4, forfeited: 3, forfeitedThisCycle: 3,
  configAdjustmentItems: [], derivation,
};
const row = (over: Partial<LeaveEntitlementOverviewRow> = {}): LeaveEntitlementOverviewRow => ({
  leaveTypeId: AL, leaveType: 'Fictional Annual', code: 'FAL', entitlementYear: '2026', cycleStart: '2026-01-01', cycleEnd: '2026-12-31',
  ytdEntitled: 7.5, fullEntitlement: 18, share: null, pendingShare: null, entitlementStatus: 'granted', entitlementTemplateName: 'Fictional Executive Table',
  entitlementFromPool: null, sharedBalance: null, broughtForward: 3, taken: 2, pending: 1, adjustment: 2.5, overutilized: 0.75, forfeitedBf: 3,
  balance: 9, breakdown: breakdown as never, available: -0.25, visual: { color: null, icon: null, code: 'FAL' },
  hrExplanation: { sharedBalance: null, entitlementFromPool: null }, asOf: '2026-06-15', ...over,
} as LeaveEntitlementOverviewRow);
const records = (over: Partial<LeaveManagementDetailRecords> = {}): LeaveManagementDetailRecords => ({
  adjustments: [
    { effectiveOn: '2026-02-01', days: 2, reason: 'Fictional festive grant', enteredAt: '2026-02-01 08:00:00+00', madeBy: 'Fictional Siti Admin', madeAt: '2026-02-01 08:00:00+00', reversedBy: null, reversedAt: null, fromAdjustment: true, batchId: '0badcafe-1111-4111-8111-111111111111' },
    { effectiveOn: '2026-03-01', days: 1, reason: 'Fictional correction', enteredAt: '2026-03-01 08:00:00+00', madeBy: 'Fictional Siti Admin', madeAt: '2026-03-01 08:00:00+00', reversedBy: 'Fictional Ravi Admin', reversedAt: '2026-03-02 03:00:00+00', fromAdjustment: true, batchId: null },
  ],
  adjustmentsMore: false,
  applications: [{ requestId: REQ, startDate: '2026-02-10', endDate: '2026-02-11', days: 2, debited: 2, status: 'approved', externalReference: null }],
  applicationsMore: false,
  tableEffectiveOn: '2025-07-01',
  ...over,
});
const open = (r = row(), rec: LeaveManagementDetailRecords | null = records()): Extract<LeaveEntitlementDetails, { open: true }> => ({ open: true, row: r, records: rec });
const RETRY = `/admin/leave-config/leave-management?emp=${EMP}&tab=entitlement&type=${AL}`;
const show = async (det = open()) => render(await EntitlementDetails({ details: det, employmentId: EMP, retryHref: RETRY }));
const section = (key: string) => screen.getByTestId(`leave-details-section-${key}`);
const fieldText = (key: string) => document.querySelector(`[data-field="${key}"] dd`)!.textContent;
const figure = (key: string) => document.querySelector(`[data-figure="${key}"]`)!.textContent;

afterEach(cleanup);

describe('e69ea031 Leave Entitlement Details', () => {
  it('opens four sections, each opening and closing, in the reporter\'s order (6da9ffc4: the drawer\'s body)', async () => {
    await show();
    expect(['config', 'calculation', 'movement', 'history'].map((k) => section(k).tagName)).toEqual(['DETAILS', 'DETAILS', 'DETAILS', 'DETAILS']);
    expect(['config', 'calculation', 'movement', 'history'].map((k) => section(k).querySelector('summary')!.textContent))
      .toEqual(['Entitlement Configuration', 'Entitlement Calculation', 'Balance Movement', 'Transaction History']);
    expect(['config', 'calculation', 'movement', 'history'].every((k) => (section(k) as HTMLDetailsElement).open)).toBe(true);
  });

  it('shows the entitlement configuration, with the table version\'s effective date', async () => {
    await show();
    expect(fieldText('eligibility')).toBe('Eligible through the benefit scheme Fictional Executive Scheme');
    expect(fieldText('table')).toBe('Fictional Executive TableThrough the benefit scheme Fictional Executive Scheme');
    expect(fieldText('band')).toBe('3 to 5 years of service');
    expect(fieldText('annual')).toBe('18.00');
    expect(fieldText('effective')).toBe('2025-07-01');
    expect(fieldText('period')).toBe('2026-01-01 – 2026-12-31 (calendar year)');
    expect(fieldText('method')).toBe('Earned monthly');
    expect(fieldText('carry')).toBe('Up to 5.00 days');
  });

  it('says "Not recorded", never a guessed date or 0.00, for what the system does not hold', async () => {
    await show(open(row({ broughtForward: null, overutilized: null }), records({ tableEffectiveOn: null })));
    expect(fieldText('effective')).toBe(d.notRecorded);
    expect(figure('broughtForward')).toBe('Not recorded');
    expect(fieldText('overutilized')).toBe('Not recorded');
    expect(document.body.textContent).not.toContain('NaN');
  });

  it('summarises the entitlement with the overview row\'s figures and every credit', async () => {
    await show();
    expect(fieldText('fullEntitlement')).toBe('18.00');
    expect(fieldText('ytdEntitled')).toBe('7.50');
    expect(fieldText('calcMethod')).toBe('Earned monthly');
    expect(within(section('calculation')).getByTestId('explain').textContent).toBe('How this balance adds up');
    expect(screen.getByTestId('leave-details-proration').textContent).toBe('Not prorated: the full year applies.');
    const credits = within(screen.getByTestId('leave-details-credits')).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(credits).toEqual(['2026-01-31Entitlement grant1.50', '2026-04-01Recalculation (employee profile change)0.50']);
  });

  it('lists each movement\'s records: brought forward, forfeits by kind, adjustments with who and when, taken and pending', async () => {
    await show();
    expect(['ytdEntitled', 'broughtForward', 'forfeitedBf', 'adjustment', 'taken', 'pending'].map(figure)).toEqual(['7.50', '4.00', '3.00', '2.50', '2.00', '1.00']);
    // 4 days were left, of which the limit let 3 through: the day over it is among the expired ones, so the line starts with all 4.
    expect(screen.getByTestId('leave-details-movement-broughtForward').textContent).toContain('Balance from the leave year before');
    expect(screen.getByTestId('leave-details-bf').textContent).toContain('Within the limit3.00');
    expect(screen.getByTestId('leave-details-bf').textContent).toContain('Carried from the leave year ending 2025-12-31');
    expect(screen.getByTestId('leave-details-bf').textContent).toContain('2026-03-31');
    const forfeits = within(screen.getByTestId('leave-details-forfeits')).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(forfeits).toEqual(['2026-01-011.00Over the carry-forward limit', '2026-03-312.00Expired']);
    const adjustments = within(screen.getByTestId('leave-details-adjustments')).getAllByRole('row').slice(1);
    expect(adjustments.map((r) => r.getAttribute('data-adjustment'))).toEqual(['manual', 'manual', 'system']);
    expect(adjustments[0].querySelector('[data-col="madeBy"]')!.textContent).toBe('Fictional Siti Admin');
    expect(adjustments[0].querySelector('[data-col="madeAt"]')!.textContent).toBe('2026-02-01 08:00');
    expect(within(adjustments[1]).getByTestId('leave-details-reversed').textContent).toBe('Reversed by Fictional Ravi Admin on 2026-03-02 03:00');
    expect(adjustments[2].textContent).toContain('First-year correction');
    expect(adjustments[2].querySelector('[data-col="madeBy"]')!.textContent).toBe('Automatic');
    const taken = within(screen.getByTestId('leave-details-taken')).getAllByRole('row').slice(1);
    expect(taken.map((r) => r.textContent)).toEqual(['2026-02-10 – 2026-02-112.00Approved']);
    const link = new URL(within(taken[0]).getByRole('link').getAttribute('href')!, 'http://x');
    // 0c66303a: the employee's Leave History, for the leave type and the year of the leave.
    expect(link.pathname).toBe('/admin/leave-config/leave-management');
    expect(Object.fromEntries(link.searchParams)).toEqual({ emp: EMP, tab: 'history', type: AL, year: '2026' });
    expect(within(screen.getByTestId('leave-details-pending')).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['2026-07-011.00Pending']);
  });

  it('totals Balance Movement at the Available Balance (bold, red when negative), then Overutilized, red with the word', async () => {
    await show();
    const available = document.querySelector('[data-field="available"] dd')!;
    expect(available.textContent).toBe('-0.25');
    expect(available.className).toContain('font-semibold');
    expect(available.className).toContain('text-destructive');
    const over = document.querySelector('[data-field="overutilized"] dd')!;
    expect(over.getAttribute('data-over')).toBe('true');
    expect(over.textContent).toBe('0.75(overutilized)');
    expect(section('movement').contains(available)).toBe(true);
  });

  it('6da9ffc4: lists every transaction in one date-ordered Transaction History, with the references the system holds', async () => {
    await show();
    const rows = within(screen.getByTestId('leave-details-history')).getAllByRole('row').slice(1);
    expect(rows.map((r) => [r.getAttribute('data-kind'), r.children[0].textContent, r.querySelector('[data-col="reference"]')!.textContent, r.querySelector('[data-col="days"]')!.textContent])).toEqual([
      ['carry_forward', '2026-01-01', '—', '+4.00'],
      ['forfeit', '2026-01-01', '—', '-1.00'],
      ['credit', '2026-01-31', '—', '+1.50'],
      ['adjustment', '2026-02-01', '0BADCAFE', '+2.00'],
      ['taken', '2026-02-10', 'DDDDDDDD', '-2.00'],
      ['adjustment', '2026-03-01', '—', '+1.00'],
      ['forfeit', '2026-03-31', '—', '-2.00'],
      ['credit', '2026-04-01', '—', '+0.50'],
      ['system_adjustment', '2026-05-01', '—', '-0.50'],
    ]);
    expect(rows[4].children[1].textContent).toBe('Leave takenApproved');
    expect(within(rows[4]).getByRole('link').getAttribute('href')).toBe(`/admin/leave-config/leave-management?emp=${EMP}&tab=history&type=${AL}&year=2026`);
  });

  it('says so when a list is empty', async () => {
    const empty = { ...breakdown, carriedForward: 0, broughtForward: 0, forfeited: 0, forfeitedThisCycle: 0,
      derivation: { ...derivation, earned: { ...derivation.earned, credits: [] }, adjustments: { manual: [], system: [] }, pending: [], forfeited: [] } };
    await show(open(row({ breakdown: empty as never }), records({ adjustments: [], applications: [] })));
    expect(screen.getByTestId('leave-details-no-credits').textContent).toBe('No entitlement credits in this leave year');
    expect(screen.getByTestId('leave-details-no-adjustments').textContent).toBe('No adjustments in this leave year');
    expect(screen.getByTestId('leave-details-no-forfeits').textContent).toBe(d.noForfeits);
    expect(screen.getByTestId('leave-details-no-taken').textContent).toBe(d.noTaken);
    expect(screen.getByTestId('leave-details-no-pending').textContent).toBe(d.noPending);
    expect(screen.getByTestId('leave-details-no-bf').textContent).toBe(d.noBroughtForward);
    expect(screen.getByTestId('leave-details-no-history').textContent).toBe(d.noHistory);
  });

  it('keeps every figure when the records read failed, and offers Retry where records are missing', async () => {
    await show(open(row(), null));
    expect(['broughtForward', 'taken'].map(figure)).toEqual(['4.00', '2.00']);
    const errors = screen.getAllByTestId('leave-details-records-error');
    expect(errors.length).toBeGreaterThanOrEqual(2);
    for (const e of errors) expect(within(e).getByRole('link', { name: 'Retry' }).getAttribute('href')).toBe(RETRY);
  });

  it('tells a pooled borrower\'s reader where its days are counted', async () => {
    const pool = { sourceLeaveTypeId: ML, sourceLeaveTypeName: 'Fictional Medical Pool', contributingLeaveTypes: ['Fictional Medical Pool', 'Fictional Annual'], contributions: [] };
    await show(open(row({ sharedBalance: pool as never, taken: 0, pending: 0 })));
    expect(screen.getByTestId('leave-details-borrower-taken').textContent).toBe("These days are counted in Fictional Medical Pool's balance.");
    expect(screen.queryByTestId('leave-details-taken')).toBeNull();
    expect(document.querySelector('[data-field="available"] dd')!.textContent).toBe('Uses Fictional Medical Pool balance · -0.25');
    // Brought forward, expired and adjustment are the pool's, as on the overview: nothing of them stands here, nor the days another type took.
    expect(['broughtForward', 'forfeitedBf', 'adjustment'].map(figure)).toEqual(['—', '—', '—']);
    expect(['leave-details-bf', 'leave-details-forfeits', 'leave-details-adjustments'].map((id) => screen.queryByTestId(id))).toEqual([null, null, null]);
  });

  it('gives whatever keeps two figures of the screen from adding up a line of its own, and none when there is nothing to say', async () => {
    const extra = ['rounding', 'share', 'noLongerShared', 'withoutBalance', 'pendingShare'];
    await show();
    expect(extra.map((key) => screen.queryByTestId(`leave-details-movement-${key}`))).toEqual([null, null, null, null, null]);
    expect(screen.queryByTestId('leave-details-forfeit-counted')).toBeNull();
    cleanup();
    const contributions = [{ leaveTypeId: ML, leaveType: 'Fictional Medical', code: 'FML', share: 1.5, pendingShare: 0.5 }];
    const use = { withoutBalance: [{ filedTypeId: ML, balanceTypeId: null, on: '2026-04-02', days: 1 }, { filedTypeId: AL, balanceTypeId: null, on: '2026-03-10', days: 0.5 }],
      noLongerShared: [{ leaveTypeId: REQ, leaveType: 'Fictional Former', days: 2 }] };
    await show(open(row({
      ytdEntitled: 8, taken: 2.5, share: 1.5, pendingShare: 0.5, leaveYearUse: use, breakdown: { ...breakdown, forfeited: 4 } as never,
      sharedBalance: { sourceLeaveTypeId: AL, sourceLeaveTypeName: 'Fictional Annual', contributingLeaveTypes: ['Fictional Annual', 'Fictional Medical'], contributions },
      hrExplanation: { sharedBalance: null, entitlementFromPool: null, leaveYearUse: { withoutBalance: 1.5, noLongerShared: 2 } },
    })));
    expect(extra.map((key) => screen.getByTestId(`leave-details-movement-${key}`).firstElementChild!.textContent)).toEqual([
      '−minus Rounding0.50', '−minus Used by other leave types sharing this balance1.50', '−minus Used by leave types that no longer share this balance2.00',
      '+plus Taken without using this balance1.50', '−minus Pending in other leave types0.50',
    ]);
    const lines = (id: string) => [...screen.getByTestId(id).querySelectorAll('tbody tr')].map((r) => r.textContent);
    expect(lines('leave-details-shared-use')).toEqual(['Fictional Medical1.50']);
    expect(lines('leave-details-no-longer-shared')).toEqual(['Fictional Former2.00']);
    expect(lines('leave-details-without-balance')).toEqual(['2026-03-100.50', '2026-04-021.00']);
    expect(lines('leave-details-pending-shared')).toEqual(['Fictional Medical0.50']);
    // Under Leave Taken only the days of this leave type itself; the pool's 2 days that were deducted are in the list above them.
    expect(lines('leave-details-taken-without-balance')).toEqual(['2026-03-100.50']);
    expect(screen.getByTestId('leave-details-movement-rounding').textContent).toContain('The balance counts the exact 7.50.');
    expect(screen.getByTestId('leave-details-forfeit-counted').textContent).toBe('Another 1.00 are over the limit or expired, and still count in the balance.');
  });

  it('highlights the open row, and switching leave type hides the previous details but not the overview', async () => {
    const overview: LeaveEntitlementOverview = { employmentId: EMP, currentYear: 2026, selectedYear: 2026, years: [2026], asOf: '2026-06-15',
      rows: [row(), row({ leaveTypeId: ML, leaveType: 'Fictional Medical', code: 'FML' })], ineligibleWithDays: 0, ineligibleTypes: [] };
    const hidden = { emp: EMP, tab: 'entitlement', type: AL };
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">
      <WorkspaceSwitchGuard employeeId={EMP} viewKey="entitlement|2026" watchViews loadingLabel="Loading tab">
        {await EntitlementOverview({ overview, action: '/admin/leave-config/leave-management', hidden, selectedType: AL })}
        <WorkspaceSwitchGuard employeeId={EMP} viewKey={`2026|${AL}`} watchViews viewScope="details" loadingLabel="Loading details">
          {await EntitlementDetails({ details: open(), employmentId: EMP, retryHref: RETRY })}
        </WorkspaceSwitchGuard>
      </WorkspaceSwitchGuard>
      </NextIntlClientProvider>,
    );
    const [annual, medical] = screen.getAllByTestId('leave-entitlement-overview-row');
    expect(annual.getAttribute('data-selected')).toBe('true');
    expect(medical.getAttribute('data-selected')).toBeNull();
    expect(within(annual).getByTestId('view-details').getAttribute('aria-current')).toBe('true');
    expect(new URL(within(medical).getByTestId('view-details').getAttribute('href')!, 'http://x').searchParams.get('type')).toBe(ML);
    act(() => { fireEvent.click(within(medical).getByTestId('view-details')); });
    expect(screen.queryByTestId('leave-entitlement-details')).toBeNull();
    expect(screen.getAllByTestId('leave-management-switching')).toHaveLength(1);
    expect(screen.getByText('Loading details')).toBeTruthy();
    expect(screen.getAllByTestId('leave-entitlement-overview-row')).toHaveLength(2);
  });
});

/**
 * a4c7243d stage 3 — Earned to Date explains itself in the drawer's Entitlement Calculation section, from the
 * breakdown read's `derivation.earned.byRule` node (the accrual kernel's own operands and result). Literal values.
 */
describe('a4c7243d stage 3 · Earned to Date explained by its earning method', () => {
  const withRule = (method: string, byRule: Record<string, unknown> | null, ytd = 3.33) =>
    open(row({ ytdEntitled: ytd, breakdown: { ...breakdown, derivation: { ...derivation, earned: { ...derivation.earned, method, byRule } } } as never }));
  const node = { asOf: '2026-06-30', annualDays: 20, raw: 4.99, figure: 4.99, nextChangeOn: '2026-07-01', maxBalanceDays: null,
    daily: { from: '2026-04-01', yearDays: 365, serviceDays: 91 }, periods: null };

  it('daily: prints "20.00 ÷ 365 × 91 days = 4.99", then earned by rule beside credited and the next credit', async () => {
    await show(withRule('earned_daily', node));
    const block = within(section('calculation')).getByTestId('leave-details-earned-rule');
    expect(block.getAttribute('data-working')).toBe('daily');
    expect(screen.getByTestId('leave-details-earned-working').textContent).toBe('20.00 ÷ 365 × 91 days = 4.99');
    expect(block.textContent).toContain('counted from 2026-04-01');
    const line = screen.getByTestId('leave-details-earned-vs-credited');
    expect(line.textContent).toBe('Earned by 2026-06-30: 4.99 · Credited so far: 3.33 · next credit on 2026-07-01');
    expect(line.getAttribute('data-differs')).toBe('true');
    expect(screen.queryByTestId('leave-details-earned-rounded')).toBeNull();
  });

  it('monthly gives its own rule, never the daily formula', async () => {
    await show(withRule('earned_monthly', { ...node, raw: 8.33, figure: 8.33, nextChangeOn: '2026-06-15', daily: null,
      periods: { from: '2026-01-01', total: 12, earned: 5, creditDay: 15 } }, 8.33));
    expect(screen.getByTestId('leave-details-earned-working').textContent).toBe('20.00 ÷ 12 × 5 months = 8.33');
    expect(screen.getByTestId('leave-details-earned-rule').textContent).toContain('day 15');
    expect(screen.getByTestId('leave-details-earned-rule').textContent).not.toContain('÷ 365');
    expect(screen.getByTestId('leave-details-earned-vs-credited').getAttribute('data-differs')).toBe('false');
  });

  it('year-end names the leave year’s last day; a full year says no further credit', async () => {
    await show(withRule('earned_yearly_end', { ...node, raw: 0, figure: 0, nextChangeOn: '2026-12-31', daily: null }, 0));
    expect(screen.getByTestId('leave-details-earned-working').textContent).toBe('The year’s 20.00 days are earned on the last day of the leave year (2026-12-31): 0.00');
    cleanup();
    await show(withRule('earned_daily', { ...node, raw: 20, figure: 20, nextChangeOn: null }, 20));
    expect(screen.getByTestId('leave-details-earned-vs-credited').textContent).toContain('no further credit this leave year');
  });

  it('a rounded rule says so; a Maximum Balance that holds the credit below the rule says so', async () => {
    await show(withRule('earned_daily', { ...node, figure: 5, maxBalanceDays: 4 }, 4));
    expect(screen.getByTestId('leave-details-earned-rounded').textContent).toBe('Rounded by the leave type’s rule to 5.00.');
    expect(screen.getByTestId('leave-details-earned-cap').textContent).toContain('4.00');
  });

  it('up front, and no node: no explanation block', async () => {
    await show(withRule('up_front', null));
    expect(screen.queryByTestId('leave-details-earned-rule')).toBeNull();
    cleanup();
    await show(withRule('earned_daily', null));
    expect(screen.queryByTestId('leave-details-earned-rule')).toBeNull();
  });
});
