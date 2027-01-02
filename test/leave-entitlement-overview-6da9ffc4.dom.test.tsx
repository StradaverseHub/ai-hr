/** Board 6da9ffc4 — the Leave Entitlement Overview's display decisions, pure (lib/leave-entitlement-overview.ts):
 *  - why a figure reads zero: one fixture per status, "Fully used", the pooled borrower (muted, outranks the status),
 *    and no label on a generated row;
 *  - shared balances grouped (pool first, borrowers under it), the same row objects, nothing re-ordered otherwise;
 *  - the search and quick filters (they decide visibility only);
 *  - Transaction History: every credit, carry forward, expiry, adjustment and leave taken, oldest first, with the
 *    references the system holds ("—" otherwise), and each kind's sum equal to its Balance Movement line.
 * Lives in the dom project because it needs no database. All names and figures are invented and literal. */
import { describe, expect, it } from 'vitest';
import {
  entitlementTransactionHistory,
  groupOverviewRows,
  historyTotal,
  overviewFilterFacts,
  overviewRowVisible,
  zeroBalanceReason,
  type HistoryBreakdown,
  type HistoryRecords,
  type OverviewRowFacts,
} from '../lib/leave-entitlement-overview';
import type { EntitlementStatus } from '../lib/entitlement-status';

const AL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ML = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SL = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const pool = { sourceLeaveTypeId: AL, sourceLeaveTypeName: 'Fictional Annual', contributingLeaveTypes: ['Fictional Annual', 'Fictional Emergency'] };
const row = (over: Partial<OverviewRowFacts> = {}): OverviewRowFacts => ({
  leaveTypeId: AL, leaveType: 'Fictional Annual', code: 'FAL', entitlementStatus: 'granted', entitlementFromPool: null,
  sharedBalance: null, available: 5, taken: 2, ...over,
});

describe('6da9ffc4 why a figure reads zero', () => {
  const cases: [EntitlementStatus, string, 'warn' | 'muted'][] = [
    // 639fc85c: such a leave type is listed only for the days recorded on it, so there is nothing to put right.
    ['no_entitlement_table', 'statusNoEntitlementTable', 'muted'],
    ['no_eligibility_match', 'statusNoEligibilityMatch', 'muted'],
    ['zero_entitlement', 'statusZeroEntitlement', 'muted'],
    ['not_generated', 'statusNotGenerated', 'warn'],
    ['earning_method_missing', 'statusEarningMethodMissing', 'warn'],
    ['capped_by_max_balance', 'statusCappedByMaxBalance', 'warn'],
    ['earned_accrual', 'statusEarnedAccrual', 'muted'],
    ['earned_method_not_annual_leave', 'statusEarnedMethodNotAnnualLeave', 'warn'],
  ];
  it.each(cases)('%s reads %s in the %s voice', (status, labelKey, tone) => {
    const z = zeroBalanceReason(row({ entitlementStatus: status, available: 0, taken: 0 }));
    expect(z).toMatchObject({ kind: 'status', labelKey, tone });
  });

  it('says "Fully used" only when the entitlement was generated, nothing is left and days were taken', () => {
    expect(zeroBalanceReason(row({ available: 0, taken: 3 }))).toEqual({ kind: 'fully_used', tone: 'muted' });
    expect(zeroBalanceReason(row({ available: 0, taken: 0 }))).toBeNull();
    expect(zeroBalanceReason(row({ available: 0.5, taken: 3 }))).toBeNull();
    expect(zeroBalanceReason(row({ available: 0, taken: null }))).toBeNull();
  });

  it('counts the leave of this leave year for it, also of the leave types sharing the balance, and more leave before it than there was', () => {
    const nothingThisYear = { available: 0, taken: 0, share: 0, everTaken: true };
    expect(zeroBalanceReason(row({ ...nothingThisYear, breakdown: { broughtForward: 0 } }))).toBeNull();
    expect(zeroBalanceReason(row({ ...nothingThisYear, share: 2 }))).toEqual({ kind: 'fully_used', tone: 'muted' });
    expect(zeroBalanceReason(row({ ...nothingThisYear, breakdown: { broughtForward: -14 } }))).toEqual({ kind: 'fully_used', tone: 'muted' });
    // Below 0 without any leave: HR took the days back.
    expect(zeroBalanceReason(row({ ...nothingThisYear, everTaken: false, breakdown: { broughtForward: -14 } }))).toBeNull();
  });

  it('gives a generated row with a balance no label, and a row with no breakdown none either', () => {
    expect(zeroBalanceReason(row())).toBeNull();
    expect(zeroBalanceReason(row({ entitlementStatus: 'not_configured', available: 0, taken: 0 }))).toBeNull();
  });

  it('lets the pooled borrower outrank the status, muted, naming the pool', () => {
    const z = zeroBalanceReason(row({ leaveTypeId: EL, entitlementStatus: 'no_entitlement_table', entitlementFromPool: 'Fictional Annual', sharedBalance: pool }));
    expect(z).toEqual({ kind: 'pooled', labelKey: 'statusPooledEntitlement', pool: 'Fictional Annual', tone: 'muted' });
  });
});

describe('6da9ffc4 shared balances grouped', () => {
  it('puts the pool first and its borrowers under it, keeps every other row in place, and changes no row', () => {
    const emergency = row({ leaveTypeId: EL, leaveType: 'Fictional Emergency', code: 'FEL', sharedBalance: pool, entitlementFromPool: 'Fictional Annual' });
    const annual = row({ sharedBalance: pool });
    const medical = row({ leaveTypeId: ML, leaveType: 'Fictional Medical', code: 'FML' });
    const study = row({ leaveTypeId: SL, leaveType: 'Fictional Study', code: 'FSL' });
    // The overview's own order is A→Z by code: the borrower (FEL) arrives before its pool (FAL… here after Medical).
    const groups = groupOverviewRows([emergency, medical, annual, study]);
    expect(groups.map((g) => [g.pool?.sourceLeaveTypeId ?? null, g.rows.map((r) => r.leaveTypeId)])).toEqual([
      [AL, [AL, EL]],
      [null, [ML]],
      [null, [SL]],
    ]);
    expect(groups[0].rows[0]).toBe(annual);
    expect(groups[0].rows[1]).toBe(emergency);
  });
});

describe('6da9ffc4 search and quick filters', () => {
  const facts = (over: Partial<OverviewRowFacts>) => overviewFilterFacts(row(over));
  it('searches name or code, case-insensitive', () => {
    expect(overviewRowVisible(facts({}), 'all', 'annu')).toBe(true);
    expect(overviewRowVisible(facts({}), 'all', 'fal')).toBe(true);
    expect(overviewRowVisible(facts({}), 'all', '  FAL ')).toBe(true);
    expect(overviewRowVisible(facts({}), 'all', 'medical')).toBe(false);
  });
  it('filters by balance and by sharing, and never changes a figure', () => {
    const withDays = facts({ available: 2 });
    const zero = facts({ available: 0 });
    const overdrawn = facts({ available: -1 });
    const shared = facts({ sharedBalance: pool });
    expect([withDays, zero, overdrawn].map((f) => overviewRowVisible(f, 'with_balance', ''))).toEqual([true, false, false]);
    expect([withDays, zero, overdrawn].map((f) => overviewRowVisible(f, 'zero_balance', ''))).toEqual([false, true, true]);
    expect([withDays, shared].map((f) => overviewRowVisible(f, 'shared', ''))).toEqual([false, true]);
    expect([withDays, zero, overdrawn, shared].every((f) => overviewRowVisible(f, 'all', ''))).toBe(true);
    expect(zero).toEqual({ search: 'fictional annual fal', balance: 'zero', shared: false });
  });
});

describe('6da9ffc4 Transaction History', () => {
  const BATCH = '12345678-9abc-4def-8123-456789abcdef';
  const REQ1 = 'abcdef01-2345-4678-89ab-cdef01234567';
  const REQ2 = 'fedcba98-7654-4321-8fed-cba987654321';
  const bd: HistoryBreakdown = {
    cycleStart: '2026-01-01',
    broughtForward: 4,
    derivation: {
      entitlement: { tableName: 'T', via: 'sole_table', schemeName: null, winReason: null, hiredOn: '2020-01-01', serviceYears: 6, band: null, days: 18 },
      earned: { method: 'earned_monthly', leaveYear: 'calendar', leaveYearOverride: null, cycleEnd: '2026-12-31', rounding: 'none', joinYear: null,
        credits: [{ effectiveOn: '2026-01-31', days: 1.5, kind: 'grant' }, { effectiveOn: '2026-02-28', days: 1.5, kind: 'grant' }, { effectiveOn: '2026-03-05', days: 1, kind: 'leave_credit' }] },
      carry: { rule: 'on', maxDays: 3, percent: null },
      adjustments: {
        manual: [{ effectiveOn: '2026-02-01', days: 2, reason: 'Fictional festive grant' }, { effectiveOn: '2026-03-01', days: -0.5, reason: 'Fictional correction' }],
        system: [{ effectiveOn: '2026-05-01', days: -0.25, kind: 'a2c_recalc' }],
      },
      taken: { leaveDays: 3, other: [{ effectiveOn: '2026-04-02', days: 0.5, kind: 'credit_expired', reason: null }] },
      pending: [{ startDate: '2026-07-01', endDate: '2026-07-01', days: 1 }],
      forfeited: [{ effectiveOn: '2026-01-01', days: 1, kind: 'carry_cap' }, { effectiveOn: '2026-03-31', days: 2, kind: 'carry_expiry' }],
    },
  };
  const records: HistoryRecords = {
    adjustments: [
      { effectiveOn: '2026-02-01', days: 2, reason: 'Fictional festive grant', batchId: BATCH },
      { effectiveOn: '2026-03-01', days: -0.5, reason: 'Fictional correction', batchId: null },
    ],
    adjustmentsMore: false,
    applications: [
      { requestId: REQ1, startDate: '2026-02-10', endDate: '2026-02-11', debited: 2, status: 'approved', externalReference: null },
      { requestId: REQ2, startDate: '2026-01-20', endDate: '2026-01-20', debited: 1, status: 'approved', externalReference: ' FIC-IMP-0042 ' },
    ],
    applicationsMore: false,
  };

  it('lists every transaction oldest first, the year\'s opening before what is earned on the same day', () => {
    const h = entitlementTransactionHistory(bd, records, { borrower: false });
    expect(h.entries.map((e) => `${e.date} ${e.kind} ${e.days}`)).toEqual([
      '2026-01-01 carry_forward 4',
      '2026-01-01 forfeit -1',
      '2026-01-20 taken -1',
      '2026-01-31 credit 1.5',
      '2026-02-01 adjustment 2',
      '2026-02-10 taken -2',
      '2026-02-28 credit 1.5',
      '2026-03-01 adjustment -0.5',
      '2026-03-05 credit 1',
      '2026-03-31 forfeit -2',
      '2026-04-02 other_deduction -0.5',
      '2026-05-01 system_adjustment -0.25',
    ]);
    expect(h.recordsFailed).toBe(false);
    expect(h.more).toBe(false);
  });

  it('shows the reference the system holds — the import\'s own, the application\'s, the adjustment action\'s — and none it does not', () => {
    const h = entitlementTransactionHistory(bd, records, { borrower: false });
    const ref = (kind: string, date: string) => h.entries.find((e) => e.kind === kind && e.date === date)!.reference;
    expect(ref('taken', '2026-01-20')).toBe('FIC-IMP-0042');
    expect(ref('taken', '2026-02-10')).toBe('ABCDEF01');
    expect(ref('adjustment', '2026-02-01')).toBe('12345678');
    expect(ref('adjustment', '2026-03-01')).toBeNull();
    expect(ref('credit', '2026-01-31')).toBeNull();
    expect(h.entries.find((e) => e.date === '2026-01-20')!.source).toBe('import');
    expect(h.entries.find((e) => e.date === '2026-02-10')!.source).toBe('application');
  });

  it('adds up, kind by kind, to the Balance Movement lines (credits, carry, expiry, adjustments, taken)', () => {
    const h = entitlementTransactionHistory(bd, records, { borrower: false });
    const credits = bd.derivation!.earned.credits.reduce((n, c) => n + c.days, 0);
    expect(historyTotal(h, ['credit'])).toBe(credits);
    expect(historyTotal(h, ['carry_forward'])).toBe(bd.broughtForward);
    expect(historyTotal(h, ['forfeit'])).toBe(-3);
    expect(historyTotal(h, ['adjustment', 'system_adjustment'])).toBe(1.25);
    expect(historyTotal(h, ['taken', 'other_deduction'])).toBe(-3.5);
  });

  it('lists only a pooled borrower\'s own applications (its balance\'s other transactions belong to the pool)', () => {
    const h = entitlementTransactionHistory(bd, records, { borrower: true });
    expect(h.entries.map((e) => e.kind)).toEqual(['taken', 'taken']);
  });

  it('keeps the derivation\'s transactions and flags the failure when the records read failed', () => {
    const h = entitlementTransactionHistory(bd, null, { borrower: false });
    expect(h.recordsFailed).toBe(true);
    expect(h.entries.some((e) => e.kind === 'taken')).toBe(false);
    expect(h.entries.filter((e) => e.kind === 'adjustment').map((e) => e.reference)).toEqual([null, null]);
    expect(historyTotal(h, ['credit'])).toBe(4);
  });

  it('says there are more when a records list reached its limit', () => {
    expect(entitlementTransactionHistory(bd, { ...records, applicationsMore: true }, { borrower: false }).more).toBe(true);
  });

  it('starts a year with the days taken too many the year before, and says nothing when it starts with none', () => {
    const at = (broughtForward: number) => entitlementTransactionHistory({ ...bd, broughtForward }, null, { borrower: false }).entries.filter((e) => e.kind === 'carry_forward').map((e) => e.days);
    expect([at(-1.5), at(0)]).toEqual([[-1.5], []]);
  });

  it('lists nothing for a year with no records', () => {
    const empty = entitlementTransactionHistory({ cycleStart: '2026-01-01', broughtForward: 0, derivation: null }, { adjustments: [], adjustmentsMore: false, applications: [], applicationsMore: false }, { borrower: false });
    expect(empty.entries).toEqual([]);
  });
});
