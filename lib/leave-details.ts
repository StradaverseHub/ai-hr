/**
 * 6c8fb705 · Mine > Leave Details: what the page says about a balance besides the balance itself. Pure: no read, and no
 * leave rule. Every figure that goes in is one the calculation already gave; here it is put in words an employee can follow.
 */
import { formatDmy } from './date-display';
import type { CreditRegisterStatus } from './leave-credit-register';

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

// ── The period a leave type's figures are for ────────────────────────────────────────────────────────────

export type LeaveCyclePeriod =
  | { kind: 'range'; start: string; end: string }
  | { kind: 'event'; perEvent: number; maxEvents: number | null; maxTotalDays: number | null };

/** The quota of a leave type given per event (marriage, birth of a child), or null when it is given per leave year. */
export type EventLeave = { perEvent: number; maxEvents: number | null; maxTotalDays: number | null } | null;

/**
 * The leave year as dates. In the year someone joins it starts on the day they joined, not before it.
 * Leave given per event has no leave year: the dates the calculation holds for it are the company's, so they are not shown.
 */
export function leaveCyclePeriod(p: { cycleStart: string | null; cycleEnd: string | null; hiredOn: string | null; event: EventLeave }): LeaveCyclePeriod | null {
  if (p.event) return { kind: 'event', ...p.event };
  if (!p.cycleStart || !p.cycleEnd) return null;
  const joined = p.hiredOn && p.hiredOn > p.cycleStart && p.hiredOn <= p.cycleEnd ? p.hiredOn : p.cycleStart;
  return { kind: 'range', start: joined, end: p.cycleEnd };
}

/** A date as this screen writes it: `23 Dec 2026`. */
export const spacedDate = (iso: string): string => formatDmy(iso).replace(/-/g, ' ');

/** `01 Jan 2026 – 31 Dec 2026`, or one date when the two are the same. */
export const spacedRange = (from: string, to: string): string => (from === to ? spacedDate(from) : `${spacedDate(from)} – ${spacedDate(to)}`);

// ── How the figures add up to Available ──────────────────────────────────────────────────────────────────

export const BALANCE_TERM_KEYS = [
  'earned', 'adjustment', 'rounding', 'broughtForward', 'forfeited', 'taken', 'share', 'unpaid', 'withoutBalance', 'earlierYears',
  'approved', 'used', 'expired', 'paidOut', 'reversed', 'pending', 'pendingShare', 'other',
] as const;
export type BalanceTermKey = (typeof BALANCE_TERM_KEYS)[number];
/** One part of the sum, signed: what it adds, or takes away. */
export type BalanceTerm = { key: BalanceTermKey; days: number };
export type BalanceLine = {
  /** The first part always, then every part that is not zero. Together they are exactly `available`. */
  terms: BalanceTerm[];
  available: number;
  /** What none of the named parts explains. It is shown as Other changes, never hidden, and worth looking into. */
  unexplained: number;
};

function closed(first: BalanceTerm, rest: BalanceTerm[], available: number, other = 0): BalanceLine {
  const named = [first, ...rest].map((t) => ({ ...t, days: round2(t.days) }));
  const unexplained = round2(available - other - named.reduce((n, t) => n + t.days, 0));
  const last: BalanceTerm = { key: 'other', days: round2(other + unexplained) };
  return { terms: [named[0], ...[...named.slice(1), last].filter((t) => t.days !== 0)], available, unexplained };
}

export type LeaveBalanceFigures = {
  ytdEntitled: number; broughtForward: number; adjustment: number; taken: number; share: number;
  pending: number; pendingShare: number; available: number;
  /** Of the breakdown behind the row: the exact figures the rounded and capped ones above were made from. */
  exact: { broughtForward: number; currentYearEntitlement: number; takenThisCycle: number; forfeitedThisCycle: number };
  /** Days in Taken or Share that were unpaid, so never came off the balance. */
  unpaidDays: number;
  /** d5444f97 — days in Taken or Share that were paid and asked no balance (a No Balance leave type). */
  withoutBalanceDays: number;
};

/**
 * Earned + Brought Forward + Adjustment − Taken − Pending = Available, on the row's own figures.
 *
 * Taken on this page is every day taken up to the date, unpaid ones and earlier leave years included, while Brought Forward
 * already has the earlier years' leave taken off. So those two are added back under their own names, and only when there are any.
 */
export function leaveBalanceLine(f: LeaveBalanceFigures): BalanceLine {
  const carried = round2(f.exact.broughtForward - f.exact.forfeitedThisCycle - f.broughtForward);
  return closed({ key: 'earned', days: f.ytdEntitled + f.broughtForward }, [
    { key: 'adjustment', days: f.adjustment },
    { key: 'rounding', days: f.exact.currentYearEntitlement - f.ytdEntitled },
    { key: carried < 0 ? 'forfeited' : 'broughtForward', days: carried },
    { key: 'taken', days: -f.taken },
    { key: 'share', days: -f.share },
    { key: 'unpaid', days: f.unpaidDays },
    { key: 'withoutBalance', days: f.withoutBalanceDays },
    { key: 'earlierYears', days: f.taken + f.share - f.unpaidDays - f.withoutBalanceDays - f.exact.takenThisCycle },
    { key: 'pending', days: -f.pending },
    { key: 'pendingShare', days: -f.pendingShare },
  ], f.available);
}

/** Replacement Leave: every entry of its balance up to the date, in one of these and only one. Signed, as the balance holds them. */
export const REPLACEMENT_ENTRY_KINDS = ['approved', 'used', 'expired', 'paidOut', 'reversed', 'adjustment', 'other'] as const;
export type ReplacementEntryKind = (typeof REPLACEMENT_ENTRY_KINDS)[number];
export type ReplacementTotals = Record<ReplacementEntryKind, number>;

export function replacementBalanceLine(totals: ReplacementTotals, f: { pending: number; pendingShare: number; available: number }): BalanceLine {
  return closed({ key: 'approved', days: totals.approved }, [
    { key: 'used', days: totals.used },
    { key: 'expired', days: totals.expired },
    { key: 'paidOut', days: totals.paidOut },
    { key: 'reversed', days: totals.reversed },
    { key: 'adjustment', days: totals.adjustment },
    { key: 'pending', days: -f.pending },
    { key: 'pendingShare', days: -f.pendingShare },
  ], f.available, totals.other);
}

// ── Replacement credits ──────────────────────────────────────────────────────────────────────────────────

/** Label keys under `leave.breakdown.replacement`: the words the Replacement Leave card already uses. */
export const CREDIT_STATUS_LABEL_KEY: Record<CreditRegisterStatus, string> = {
  available: 'col.remaining',
  partially_used: 'statusPartlyUsed',
  fully_used: 'statusTaken',
  expired: 'statusExpired',
  reversed: 'statusReversed',
  paid_out: 'statusConverted',
};

type Sortable = { accrualId: string; workedDate: string; expiresOn: string; status: CreditRegisterStatus };
const usable = (c: Sortable) => c.status === 'available' || c.status === 'partially_used';
/** The credits that can still be used first, the one that expires soonest on top; then the others, newest first. */
export function byUsefulness(a: Sortable, b: Sortable): number {
  if (usable(a) !== usable(b)) return usable(a) ? -1 : 1;
  const order = usable(a) ? a.expiresOn.localeCompare(b.expiresOn) || a.workedDate.localeCompare(b.workedDate) : b.workedDate.localeCompare(a.workedDate);
  return order || a.accrualId.localeCompare(b.accrualId);
}

/** The id of a row's View Details button: the server draws it, and the panel gives the focus back to it. */
export const leaveDetailsButtonId = (leaveTypeId: string) => `leave-details-view-${leaveTypeId}`;

// ── The list lengths ─────────────────────────────────────────────────────────────────────────────────────

/** Records a list shows at first, and how many more each "Show more" adds. */
export const LEAVE_RECORDS_STEP = 50;
export const LEAVE_RECORDS_MAX = 1000;

/** `?show=`: a whole number of steps, between the first step and the most one panel may ask for. */
export function leaveRecordsShown(raw: unknown): number {
  const v = Array.isArray(raw) ? raw[0] : raw;
  const n = typeof v === 'string' && /^\d{1,4}$/.test(v) ? Number(v) : 0;
  return Math.min(LEAVE_RECORDS_MAX, Math.max(1, Math.ceil(n / LEAVE_RECORDS_STEP)) * LEAVE_RECORDS_STEP);
}
