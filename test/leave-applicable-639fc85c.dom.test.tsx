/** Board 639fc85c — which leave types the Leave Entitlement tab lists, and how it says what it leaves out (display fixtures;
 * the figures and the statuses themselves are proven against the database in leave-applicable-639fc85c.test.ts).
 *  - `applicableOverview`, pure: every way in, every way out, and a shared balance that is never cut in half.
 *  - The grey line with its link, also under an empty list, in all six languages; nothing at all when nothing is left out.
 *  - Per event and "days are recorded" in grey, a borrower's dash instead of the balance's own two figures.
 *  - While a search hides rows the columns keep their width, and the count keeps its place. All names are invented. */
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

const LOCALES = { en, ms, zh, ta, th, vi: vi_ } as const;
type Locale = keyof typeof LOCALES;
const at = vi.hoisted(() => ({ locale: 'en' as string }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace?: string) => createTranslator({ locale: at.locale, messages: LOCALES[at.locale as Locale] as typeof en, namespace: namespace as never }),
}));

import { EntitlementOverview } from '../app/admin/leave-config/leave-management/entitlement-overview';
import type { LeaveEntitlementOverview, LeaveEntitlementOverviewRow } from '../app/admin/leave-config/leave-management/overview-data';
import { applicableOverview, zeroBalanceReason, type OverviewRowFacts } from '../lib/leave-entitlement-overview';

const EMP = '44444444-4444-4444-8444-444444444444';
const facts = (leaveTypeId: string, over: Partial<OverviewRowFacts> = {}): OverviewRowFacts => ({
  leaveTypeId, leaveType: `Fictional ${leaveTypeId}`, code: leaveTypeId, entitlementStatus: 'granted', entitlementFromPool: null, sharedBalance: null, available: 0, taken: 0, ...over,
});
const uses = (pool: string) => ({ sourceLeaveTypeId: pool, sourceLeaveTypeName: `Fictional ${pool}`, contributingLeaveTypes: [] });
const MISSED = { entitlementStatus: 'no_eligibility_match' } as const, NONE = { entitlementStatus: 'no_entitlement_table' } as const;

describe('639fc85c which leave types are the employee\'s own', () => {
  const own = (...rows: OverviewRowFacts[]) => { const { rows: kept, notCovered } = applicableOverview(rows); return [kept.map((r) => r.leaveTypeId).join(' '), notCovered]; };

  it('keeps every leave type a table covers, whatever its figures, and the ones that come from Replacement Credits', () => {
    const statuses = ['granted', 'zero_entitlement', 'not_generated', 'earning_method_missing', 'capped_by_max_balance', 'earned_accrual', 'earned_method_not_annual_leave', 'from_credits'] as const;
    expect(own(...statuses.map((entitlementStatus) => facts(entitlementStatus, { entitlementStatus })))).toEqual([statuses.join(' '), 0]);
  });

  it('leaves out what no table gives, and counts only the types whose tables all miss this employee', () => {
    expect(own(facts('A'), facts('B', MISSED), facts('C', NONE), facts('D', { entitlementStatus: 'not_configured' }), facts('E', MISSED))).toEqual(['A', 2]);
  });

  it('keeps one given per event and one with days recorded, which is then not counted', () => {
    expect(own(facts('A', { ...NONE, perEvent: true }), facts('B', { ...MISSED, perEvent: true }), facts('C', { ...NONE, recorded: true }), facts('D', { ...MISSED, recorded: true }), facts('E', { entitlementStatus: 'not_configured', recorded: true })))
      .toEqual(['A B C D E', 0]);
  });

  it('never cuts a shared balance in half: a borrower follows the balance it uses, wherever it stands in the list', () => {
    // The borrower prints the balance's status. It arrives first here and is still listed with it.
    expect(own(facts('B', { sharedBalance: uses('P') }), facts('P', { sharedBalance: uses('P') }))).toEqual(['B P', 0]);
    // The balance is listed only because days are recorded on it: so is the borrower.
    expect(own(facts('B', { ...MISSED, sharedBalance: uses('P') }), facts('P', { ...MISSED, sharedBalance: uses('P'), recorded: true }))).toEqual(['B P', 0]);
    // The balance is not listed: neither is the borrower, and the table that misses them is counted once.
    expect(own(facts('B', { ...MISSED, sharedBalance: uses('P') }), facts('P', { ...MISSED, sharedBalance: uses('P') }))).toEqual(['', 1]);
    // Days of its own keep it on screen by itself.
    expect(own(facts('B', { ...MISSED, sharedBalance: uses('P'), recorded: true }))).toEqual(['B', 0]);
  });

  it('changes no row and keeps their order', () => {
    const rows = [facts('C', { recorded: true, ...NONE }), facts('A'), facts('B', MISSED)];
    const kept = applicableOverview(rows).rows;
    expect(kept[0]).toBe(rows[0]);
    expect(kept[1]).toBe(rows[1]);
  });

  it('gives the reasons in grey', () => {
    expect(zeroBalanceReason(facts('A', { ...NONE, perEvent: true, recorded: true }))).toEqual({ kind: 'per_event', tone: 'muted' });
    expect(zeroBalanceReason(facts('A', { ...MISSED, recorded: true }))).toEqual({ kind: 'recorded_only', tone: 'muted' });
    // A table covers it all the same: its own state is said, not "per event".
    expect(zeroBalanceReason(facts('A', { entitlementStatus: 'not_generated', perEvent: true }))).toMatchObject({ kind: 'status', tone: 'warn' });
    // The balance it uses is said first.
    expect(zeroBalanceReason(facts('A', { ...NONE, recorded: true, sharedBalance: uses('P'), entitlementFromPool: 'Fictional P' }))).toMatchObject({ kind: 'pooled', tone: 'muted' });
  });
});

const row = (leaveTypeId: string, over: Partial<LeaveEntitlementOverviewRow> = {}): LeaveEntitlementOverviewRow => ({
  ...facts(leaveTypeId), entitlementYear: '2026', cycleStart: '2026-01-01', cycleEnd: '2026-12-31', ytdEntitled: 7, fullEntitlement: 14, share: null, pendingShare: null,
  entitlementTemplateName: null, broughtForward: 2, pending: 1, adjustment: 1.5, overutilized: 0.5, forfeitedBf: 0.25, balance: 6, breakdown: { leaveTypeId } as never,
  visual: { color: null, icon: null, code: leaveTypeId }, hrExplanation: { sharedBalance: null, entitlementFromPool: null }, asOf: '2026-06-15', perEvent: false, recorded: true, ...over,
} as LeaveEntitlementOverviewRow);
const pool = { ...uses('P'), contributingLeaveTypes: ['Fictional P', 'Fictional B'], contributions: [{ leaveTypeId: 'B', leaveType: 'Fictional B', code: 'B', share: 0, pendingShare: 0 }] };
const show = async (rows: LeaveEntitlementOverviewRow[], notCovered: number | undefined, locale: Locale = 'en') => {
  at.locale = locale;
  const overview: LeaveEntitlementOverview = { employmentId: EMP, currentYear: 2026, selectedYear: 2026, years: [2026], asOf: '2026-06-15', rows, ineligibleWithDays: 0, ineligibleTypes: [] };
  const drawn = await EntitlementOverview({ overview, notCovered, action: '/admin/leave-config/leave-management', hidden: { emp: EMP, tab: 'entitlement' } });
  const intl = ({ children }: { children: ReactNode }) => <NextIntlClientProvider locale={locale} messages={LOCALES[locale]} timeZone="Asia/Kuala_Lumpur">{children}</NextIntlClientProvider>;
  return rtlRender(<div data-filter-room="">{drawn}</div>, { wrapper: intl });
};
const rowOf = (id: string) => document.getElementById(`leave-entitlement-row-${id}`)!;
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('639fc85c the overview says what it leaves out', () => {
  it.each(Object.keys(LOCALES) as Locale[])('in %s: how many leave types are not listed, with a link to this employee\'s tables', async (locale) => {
    const words = LOCALES[locale].admin.leaveManagement;
    await show([row('A')], 2, locale);
    const line = screen.getByTestId('leave-entitlement-overview-not-covered');
    expect(line.textContent).toContain('2');
    expect(line.textContent).not.toMatch(/[{}]|MISSING|notCovered/);
    const link = within(line).getByRole('link', { name: words.notCoveredLink });
    const url = new URL(link.getAttribute('href')!, 'http://x');
    expect([url.pathname, url.searchParams.get('employee'), url.searchParams.get('asOf')]).toEqual(['/admin/leave-config/entitlement-tables', EMP, '2026-06-15']);
  });

  it('counts one leave type in the singular, and says nothing when none is left out', async () => {
    const { unmount } = await show([row('A')], 1);
    expect(screen.getByTestId('leave-entitlement-overview-not-covered').textContent).toBe('1 leave type is not listed because no entitlement table covers this employee. Check this employee\'s tables');
    unmount();
    await show([row('A')], undefined);
    expect(screen.queryByTestId('leave-entitlement-overview-not-covered')).toBeNull();
  });

  it('keeps the line under an empty list', async () => {
    await show([], 3);
    expect(screen.getByTestId('leave-entitlement-overview-empty').textContent).toBe('No leave types apply to this employee for 2026');
    expect(screen.getByTestId('leave-entitlement-overview-not-covered').textContent).toContain('3 leave types are not listed');
  });

  it('says "Per event" and "days are recorded" in grey, without a warning sign', async () => {
    await show([row('A', { ...NONE, perEvent: true }), row('C', NONE)], 0);
    for (const [id, words] of [['A', 'Per event'], ['C', 'No entitlement table. Listed because days are recorded.']] as const) {
      const reason = within(rowOf(id)).getByTestId('leave-entitlement-reason');
      expect(reason.textContent).toBe(words);
      expect(reason.dataset.tone).toBe('muted');
      expect(reason.querySelector('svg')).toBeNull();
    }
  });

  it('prints the shared balance\'s brought forward, adjustment and labels once: a dash with the reason for the borrower', async () => {
    await show([row('P', { sharedBalance: pool as never }), row('B', { sharedBalance: pool as never, entitlementFromPool: 'Fictional P' })], 0);
    for (const [col, figure] of [['broughtForward', '2.00'], ['adjustment', '1.50']]) {
      expect(rowOf('P').querySelector(`[data-col="${col}"]`)!.textContent).toBe(figure);
      const dash = rowOf('B').querySelector<HTMLElement>(`[data-col="${col}"] [data-figure="pooled"]`)!;
      expect([dash.textContent, dash.title]).toEqual(['—', 'Uses Fictional P balance']);
    }
    expect(within(rowOf('P')).getByTestId('leave-entitlement-labels').textContent).toContain('0.25');
    expect(within(rowOf('B')).queryByTestId('leave-entitlement-labels')).toBeNull();
  });
});

describe('639fc85c searching moves nothing', () => {
  const search = (value: string) => act(() => { fireEvent.change(screen.getByTestId('leave-entitlement-search'), { target: { value } }); });
  const widths = () => [...document.querySelectorAll<HTMLElement>('thead th')].map((el) => el.style.width);

  it('keeps every column as wide and the page as tall as they are with all rows, measures again when the window changes, and lets go at the end', async () => {
    // As a browser lays it out: a column is as wide as its rows need, so it is narrower with fewer of them.
    let each = 100;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const rows = document.querySelectorAll('tr[data-filter-row]:not([hidden])').length;
      return { width: this.tagName === 'TH' ? each + rows : 0, height: 'filterRoom' in this.dataset ? rows * each : 0, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
    });
    await show([row('A'), row('B1'), row('C')], 0);
    const table = screen.getByTestId('leave-entitlement-overview-table'), count = screen.getByTestId('leave-entitlement-filter-count');
    const room = document.querySelector<HTMLElement>('[data-filter-room]')!;
    expect(widths()).toEqual(Array(9).fill(''));
    expect(count.textContent).toBe('Showing 3 of 3 leave types');
    search('b1');
    expect(widths(), 'measured with all three rows').toEqual(Array(9).fill('103px'));
    expect([table.style.width, room.style.minHeight]).toEqual(['927px', '300px']);
    expect(count.textContent).toBe('Showing 1 of 3 leave types');
    search('nothing here');
    expect(widths()).toEqual(Array(9).fill('103px'));
    each = 50;
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(widths()).toEqual(Array(9).fill('53px'));
    expect(room.style.minHeight).toBe('150px');
    expect(document.querySelectorAll('tr[data-filter-row]:not([hidden])')).toHaveLength(0);
    search('');
    expect(widths()).toEqual(Array(9).fill(''));
    expect([table.style.width, table.style.tableLayout, room.style.minHeight]).toEqual(['', '', '']);
    expect(document.querySelectorAll('tr[data-filter-row]:not([hidden])')).toHaveLength(3);
  });
});
