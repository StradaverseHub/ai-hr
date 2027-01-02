/**
 * 6da9ffc4 — THE LEAVE ENTITLEMENT OVERVIEW AND DRAWER, AS PURE DISPLAY DECISIONS.
 *
 * Every function here ARRANGES figures the overview row already carries (Employee Balances' row, its breakdown and
 * the breakdown's derivation, plus the bounded records read behind the Details drawer). None of them computes a
 * balance, an entitlement or a day count: a grouping, a label choice, a filter fact and a date-ordered merge of
 * records that already exist. That is what keeps this item "presentation only" (plan: no calculation change), and
 * it is why each function is pure and unit-tested on its own (test/leave-entitlement-drawer-6da9ffc4.test.ts).
 */
import { ENTITLEMENT_STATUS_LABEL_KEY, ENTITLEMENT_STATUS_TIP_KEY, entitlementStatusNeedsNotice, type EntitlementStatus } from './entitlement-status';
import { requestRefOf } from './leave-credit-history';
import { isPoolBorrower, type SharedLeaveBalanceInfo } from './shared-leave-balance';
import type { LeaveSummaryDerivation } from './leave-summary-explain';

/** The row facts these decisions read: a structural subset of the overview row. */
export type OverviewRowFacts = {
  leaveTypeId: string;
  leaveType: string;
  code: string;
  entitlementStatus: EntitlementStatus;
  entitlementFromPool: string | null;
  sharedBalance: SharedLeaveBalanceInfo | null;
  available: number;
  /** The leave of the leave year shown, and that of the leave types sharing the balance. */
  taken: number | null;
  share?: number | null;
  /** Leave was taken from this balance, in whatever leave year. */
  everTaken?: boolean;
  /** What the leave year opened with: below 0, more was taken before it than there was, and that is off this year's days already. */
  breakdown?: { broughtForward: number } | null;
  /** 639fc85c — the leave is given per event (Marriage Leave): its days never come from an entitlement table. */
  perEvent?: boolean;
  /** 639fc85c — days are recorded for this employee under this leave type: a balance, an adjustment, leave taken or pending. */
  recorded?: boolean;
};

/** The id of a row's Details button: where focus returns when the Details drawer closes. */
export const detailsButtonId = (leaveTypeId: string) => `leave-entitlement-details-button-${leaveTypeId}`;

// ── Which leave types are the employee's own (639fc85c) ────────────────────────────────────────────────────────

/** Tables exist and none covers this employee, or there is no table for anybody. */
const NO_TABLE: ReadonlySet<EntitlementStatus> = new Set<EntitlementStatus>(['no_eligibility_match', 'no_entitlement_table']);
const covered = (row: OverviewRowFacts) => !NO_TABLE.has(row.entitlementStatus) && row.entitlementStatus !== 'not_configured';

/**
 * THE EMPLOYEE'S OWN LEAVE TYPES, out of every active one. A row stays when an entitlement table covers the employee (one
 * that gives 0 days still counts) or its days come from Replacement Credits, when the leave is given per event, or when days
 * are recorded for it: hiding those would hide real days. Whether a table covers the employee is the status the system
 * already works out; nothing is resolved a second time here.
 *
 * A leave type that uses another one's balance prints that balance's status, so it is asked something else: is the leave
 * type it uses listed, or does it hold days of its own? So a shared balance is never cut in half.
 *
 * `notCovered` counts the types left out although they have tables: none of them reaches this employee. That is either as it
 * should be or a table set up wrongly, and nothing on this screen can tell the two apart, so a line under the table says how
 * many. A type without a table for anybody says nothing about this employee and is not counted; nor is a type that uses
 * another one's balance, whose table is counted once already.
 *
 * ⚠️ FOR THE SCREEN ONLY. The reader itself keeps every row: a comparison with the leave really taken (reconcileLeaveTaken,
 * core/leave-management.ts) needs them all, and a leave type missing there would hide the very difference it is asked for.
 */
export function applicableOverview<R extends OverviewRowFacts>(rows: readonly R[]): { rows: R[]; notCovered: number } {
  const own = new Set(rows.filter((r) => !isPoolBorrower(r) && (covered(r) || r.perEvent || r.recorded)).map((r) => r.leaveTypeId));
  const listed = (r: R) => (isPoolBorrower(r) ? own.has(r.sharedBalance!.sourceLeaveTypeId) || r.recorded === true : own.has(r.leaveTypeId));
  return {
    rows: rows.filter(listed),
    notCovered: rows.filter((r) => !listed(r) && !isPoolBorrower(r) && r.entitlementStatus === 'no_eligibility_match').length,
  };
}

// ── Why a balance reads zero ───────────────────────────────────────────────────────────────────────────

/**
 * The statuses that need HR to change a setting (or run the generation) before any day can arrive: amber, with a
 * warning sign. Every other announced status is a normal state of an ordinary configuration (days that arrive with
 * each Earned Accrual run, a table that deliberately grants 0 days at this length of service) and reads grey.
 * 639fc85c: a missing table is not among them. A leave type no table gives this employee is on the screen only because days
 * are recorded for it or because it is given per event, and there is nothing to put right in either.
 */
const NEEDS_HR: ReadonlySet<EntitlementStatus> = new Set<EntitlementStatus>([
  'not_generated',
  'earning_method_missing',
  'earned_method_not_annual_leave',
  'capped_by_max_balance',
]);

export type ZeroReason =
  /** The reason the system already works out (lib/entitlement-status.ts), under `me.leaveBalanceTable`. */
  | { kind: 'status'; labelKey: string; tipKey: string | null; tone: 'warn' | 'muted' }
  /** A pooled borrower: it has no balance of its own, by design (lib/shared-leave-balance.ts). Muted. */
  | { kind: 'pooled'; labelKey: 'statusPooledEntitlement'; pool: string; tone: 'muted' }
  /** 639fc85c — given per event, so no entitlement table is missing. */
  | { kind: 'per_event'; tone: 'muted' }
  /** 639fc85c — no table covers the employee; the leave type is listed because days are recorded for it. */
  | { kind: 'recorded_only'; tone: 'muted' }
  /** Days were credited and leave has used all of them. Muted: nothing is wrong. */
  | { kind: 'fully_used'; tone: 'muted' };

/**
 * THE SHORT REASON UNDER A LEAVE TYPE'S NAME, or null for none — in Employee Balances' own precedence:
 *   1. a pooled borrower's caption OUTRANKS the status (that status was resolved for the pool; r209's amber
 *      diagnostic must never fire for a borrower — `pooledEntitlementCaption`);
 *   2. no table covers the employee: "Per event" where the leave is given that way, otherwise that it is listed for the days
 *      recorded on it (639fc85c). Grey: neither is anything HR has to act on;
 *   3. any other announced status (`entitlementStatusNeedsNotice`), amber when HR must act, grey otherwise;
 *   4. "Fully used" when the entitlement was generated, nothing is left and leave used it: leave of this leave year, also of a leave type
 *      sharing the balance, or more leave before it than there were days. Days that HR took back are not used: no label.
 * A generated row with a balance gets no label: a zero is not automatically an error.
 */
export function zeroBalanceReason(row: OverviewRowFacts): ZeroReason | null {
  if (row.entitlementFromPool != null) {
    return { kind: 'pooled', labelKey: 'statusPooledEntitlement', pool: row.entitlementFromPool, tone: 'muted' };
  }
  if (row.perEvent && !covered(row)) return { kind: 'per_event', tone: 'muted' };
  if (row.recorded && NO_TABLE.has(row.entitlementStatus)) return { kind: 'recorded_only', tone: 'muted' };
  if (entitlementStatusNeedsNotice(row.entitlementStatus)) {
    return {
      kind: 'status',
      labelKey: ENTITLEMENT_STATUS_LABEL_KEY[row.entitlementStatus],
      tipKey: ENTITLEMENT_STATUS_TIP_KEY[row.entitlementStatus] ?? null,
      tone: NEEDS_HR.has(row.entitlementStatus) ? 'warn' : 'muted',
    };
  }
  const used = (row.taken ?? 0) > 0 || (row.share ?? 0) > 0 || (row.everTaken === true && (row.breakdown?.broughtForward ?? 0) < 0);
  if (row.entitlementStatus === 'granted' && row.available === 0 && used) return { kind: 'fully_used', tone: 'muted' };
  return null;
}

// ── Shared balances, grouped ───────────────────────────────────────────────────────────────────────────

export type OverviewGroup<R extends OverviewRowFacts> = {
  /** The pool these rows share, or null for a leave type with a balance of its own. */
  pool: SharedLeaveBalanceInfo | null;
  rows: R[];
};

/**
 * ONE GROUP PER SHARED BALANCE, the pool's own row first and its borrowers under it; every other row is a group of
 * one. The groups keep the overview's order (where the group's first member appeared), and the rows are the same
 * objects, so no figure can change on the way through.
 */
export function groupOverviewRows<R extends OverviewRowFacts>(rows: readonly R[]): OverviewGroup<R>[] {
  const groups: OverviewGroup<R>[] = [];
  const byPool = new Map<string, OverviewGroup<R>>();
  for (const row of rows) {
    const pool = row.sharedBalance;
    if (!pool) {
      groups.push({ pool: null, rows: [row] });
      continue;
    }
    let group = byPool.get(pool.sourceLeaveTypeId);
    if (!group) {
      group = { pool, rows: [] };
      byPool.set(pool.sourceLeaveTypeId, group);
      groups.push(group);
    }
    group.rows.push(row);
  }
  for (const group of byPool.values()) {
    const sourceId = group.pool!.sourceLeaveTypeId;
    // Stable: the pool's own row first, the borrowers in the order they arrived.
    group.rows.sort((a, b) => Number(b.leaveTypeId === sourceId) - Number(a.leaveTypeId === sourceId));
  }
  return groups;
}

// ── The search and quick filters (they hide rows on screen and never change a figure) ──────────────────────

export const OVERVIEW_FILTERS = ['all', 'with_balance', 'zero_balance', 'shared'] as const;
export type OverviewFilter = (typeof OVERVIEW_FILTERS)[number];

/** What one row says about itself for the filters: carried on the row as data attributes. */
export type OverviewFilterFacts = { search: string; balance: 'positive' | 'zero' | 'negative'; shared: boolean };

export function overviewFilterFacts(row: OverviewRowFacts): OverviewFilterFacts {
  return {
    search: `${row.leaveType} ${row.code}`.trim().toLowerCase(),
    balance: row.available > 0 ? 'positive' : row.available < 0 ? 'negative' : 'zero',
    shared: row.sharedBalance != null,
  };
}

/**
 * Does a row stay on screen? Search matches the name or the code (case-insensitive, anywhere). "Zero balance"
 * counts an overdrawn row as well: neither has a day left to book.
 */
export function overviewRowVisible(facts: OverviewFilterFacts, filter: OverviewFilter, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (needle && !facts.search.includes(needle)) return false;
  if (filter === 'with_balance') return facts.balance === 'positive';
  if (filter === 'zero_balance') return facts.balance !== 'positive';
  if (filter === 'shared') return facts.shared;
  return true;
}

// ── Transaction History (drawer section D) ─────────────────────────────────────────────────────────────

/** The records read's fields this list reads (core/leave-management.ts `LeaveManagementDetailRecords`). */
export type HistoryRecords = {
  adjustments: { effectiveOn: string; days: number; reason: string | null; batchId: string | null }[];
  adjustmentsMore: boolean;
  applications: { requestId: string; startDate: string; endDate: string; debited: number; status: string; externalReference: string | null }[];
  applicationsMore: boolean;
};

/** The breakdown's fields this list reads (the overview row's own breakdown and derivation). */
export type HistoryBreakdown = {
  cycleStart: string;
  /** The balance the leave year opened with, before any of it is taken off as over the limit or expired. */
  broughtForward: number;
  derivation?: LeaveSummaryDerivation | null;
};

/** What `expiredNotTaken` reads of the breakdown. */
export type ExpiryFacts = {
  balance: number; carriedForward: number; carryForwardExpiryDate: string | null;
  /** Over the limit and expired, by the rules; and the entries that really took days off. */
  forfeited: number; forfeitedThisCycle: number;
  transactions: readonly { effectiveOn: string; entryType: string; days: number }[];
  derivation?: LeaveSummaryDerivation | null;
};
/**
 * DAYS OVER THE LIMIT OR EXPIRED THAT STILL COUNT IN THE BALANCE, because no entry took them yet.
 *
 * An adjustment that HR dated on the expiry date, of just the amount that expires, stands for the entry by the rule of the yearly expiry
 * (`expireCarriedLeave`, core/leave.ts): only while that job took nothing for the leave year. Once it did, its own entries say what was
 * taken and it takes the rest, so the rest still counts until then, whatever HR's adjustment says.
 */
export function expiredNotTaken(b: ExpiryFacts): number {
  const r2 = (n: number) => Math.round(n * 100) / 100, date = b.carryForwardExpiryDate;
  const untaken = Math.max(0, r2(b.forfeited - b.forfeitedThisCycle));
  if (untaken === 0 || date == null || b.derivation?.forfeited.some((f) => f.kind === 'carry_expiry')) return untaken;
  const used = b.transactions.reduce((sum, row) => (row.entryType === 'debit' && row.effectiveOn <= date ? sum - row.days : sum), 0);
  const missing = Math.max(0, r2(b.carriedForward - used)), expires = Math.min(missing, Math.max(0, b.balance));
  const stands = b.transactions.some((row) => row.entryType === 'adjustment' && row.effectiveOn === date && (r2(row.days) === -expires || r2(row.days) === -missing));
  return stands ? Math.max(0, r2(untaken - expires)) : untaken;
}

export type HistoryKind = 'carry_forward' | 'forfeit' | 'credit' | 'adjustment' | 'system_adjustment' | 'taken' | 'other_deduction';
export type HistorySource = 'year_opening' | 'entitlement' | 'leave_adjustments' | 'automatic' | 'application' | 'import' | 'leave_credit';

export type HistoryEntry = {
  date: string;
  kind: HistoryKind;
  /** The finer kind the breakdown names (credit kind, forfeit kind, system kind, deduction kind), when it has one. */
  detail: string | null;
  /** The reference the system holds, or null — shown as "—", never an invented number. */
  reference: string | null;
  /** Free text the record carries (an adjustment's reason, an application's leave dates). */
  description: string | null;
  /** Signed: a credit is positive, a deduction negative. Exactly the record's own days. */
  days: number;
  source: HistorySource;
  /** The application behind a Leave Taken line, for its link to Employee Leave Record. */
  requestId?: string;
};

/** The order kinds take on one date: what the year opens with, then what is earned, then what is used. */
const KIND_ORDER: Record<HistoryKind, number> = {
  carry_forward: 0, forfeit: 1, credit: 2, adjustment: 3, system_adjustment: 4, taken: 5, other_deduction: 6,
};

const recordKey = (r: { effectiveOn: string; days: number; reason: string | null }) => `${r.effectiveOn}|${r.days.toFixed(2)}|${r.reason ?? ''}`;

export type TransactionHistory = {
  entries: HistoryEntry[];
  /** Applications or adjustments past the records read's limit: the list says so and links to the rest. */
  more: boolean;
  /** The records read failed: applications cannot be listed and adjustment references are unknown. */
  recordsFailed: boolean;
};

/**
 * EVERY CREDIT, CARRY FORWARD, EXPIRY, ADJUSTMENT AND LEAVE TAKEN for one leave type and leave year, oldest first.
 *
 * Merged from the two sources the drawer already holds, and nothing else:
 *   · the breakdown's derivation — the credits, forfeits, automatic adjustments and other deductions the ledger walk
 *     pushed beside each figure (lib/leave-summary-explain.ts), and the balance the year opened with, from which those forfeits come off;
 *   · the records read — each manual adjustment's Leave Adjustments action (its reference) and each leave application
 *     with the days this leave year debited (reference: the imported leave's own, else the application's).
 * Manual adjustments come from the derivation (which decides WHICH rows are adjustments) and take their reference
 * from the record matched by (date, days, reason), each record used once — the same match the drawer's Adjustment
 * line uses. Pending leave is not a transaction yet, so it is not here.
 *
 * A POOLED BORROWER holds no balance of its own: the derivation is the pool's, so only this type's own applications
 * are listed (they debit the pool's ledger) and the pool's other transactions stay on the pool's row.
 */
export function entitlementTransactionHistory(
  bd: HistoryBreakdown,
  records: HistoryRecords | null,
  opts: { borrower: boolean },
): TransactionHistory {
  const dv = bd.derivation ?? null;
  const entries: HistoryEntry[] = [];
  if (!opts.borrower) {
    if (bd.broughtForward !== 0) {
      entries.push({ date: bd.cycleStart, kind: 'carry_forward', detail: null, reference: null, description: null, days: bd.broughtForward, source: 'year_opening' });
    }
    for (const f of dv?.forfeited ?? []) {
      entries.push({ date: f.effectiveOn, kind: 'forfeit', detail: f.kind, reference: null, description: null, days: -f.days, source: f.kind === 'carry_cap' ? 'year_opening' : 'automatic' });
    }
    for (const c of dv?.earned.credits ?? []) {
      entries.push({ date: c.effectiveOn, kind: 'credit', detail: c.kind, reference: null, description: null, days: c.days, source: c.kind === 'leave_credit' ? 'leave_credit' : 'entitlement' });
    }
    const byKey = new Map<string, HistoryRecords['adjustments']>();
    for (const r of records?.adjustments ?? []) byKey.set(recordKey(r), [...(byKey.get(recordKey(r)) ?? []), r]);
    for (const m of dv?.adjustments.manual ?? []) {
      const found = byKey.get(recordKey(m))?.shift() ?? null;
      entries.push({
        date: m.effectiveOn, kind: 'adjustment', detail: null,
        reference: found?.batchId ? requestRefOf(found.batchId) : null,
        description: m.reason, days: m.days, source: 'leave_adjustments',
      });
    }
    for (const s of dv?.adjustments.system ?? []) {
      entries.push({ date: s.effectiveOn, kind: 'system_adjustment', detail: s.kind, reference: null, description: null, days: s.days, source: 'automatic' });
    }
    for (const o of dv?.taken.other ?? []) {
      entries.push({ date: o.effectiveOn, kind: 'other_deduction', detail: o.kind, reference: null, description: o.reason, days: -o.days, source: o.kind ? 'leave_credit' : 'automatic' });
    }
  }
  for (const a of records?.applications ?? []) {
    entries.push({
      date: a.startDate, kind: 'taken', detail: a.status,
      reference: a.externalReference?.trim() ? a.externalReference.trim() : requestRefOf(a.requestId),
      description: a.startDate === a.endDate ? a.startDate : `${a.startDate} – ${a.endDate}`,
      days: -a.debited, source: a.externalReference?.trim() ? 'import' : 'application', requestId: a.requestId,
    });
  }
  // Stable sort: by date, then by the order a day's kinds happen in; equal keys keep their source order.
  const ordered = entries
    .map((e, i) => ({ e, i }))
    .sort((x, y) => x.e.date.localeCompare(y.e.date) || KIND_ORDER[x.e.kind] - KIND_ORDER[y.e.kind] || x.i - y.i)
    .map(({ e }) => e);
  return {
    entries: ordered,
    more: (records?.adjustmentsMore ?? false) || (records?.applicationsMore ?? false),
    recordsFailed: records == null,
  };
}

/** The sum of one kind's days in a history (the tests reconcile each against its Balance Movement line). */
export function historyTotal(history: TransactionHistory, kinds: readonly HistoryKind[]): number {
  return Math.round(history.entries.filter((e) => kinds.includes(e.kind)).reduce((n, e) => n + e.days, 0) * 100) / 100;
}
