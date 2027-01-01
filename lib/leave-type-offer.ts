/**
 * c507f512 revision 5 — WHAT STANDS BESIDE A LEAVE TYPE IN THE LEAVE TYPE LIST, and which Replacement Credits stand
 * behind Replacement Leave.
 *
 * Pure. Nothing here reads a balance or decides an application: the figure arrives from `leaveTypeApplySummaries`
 * (core/leave.ts), the figure the submission refuses by, and this file only says which of the plan's sentences it is.
 * The order of the questions is the submission's own (core/leave.ts requestLeave, the balance checks), so the list never
 * promises what sending the application would refuse:
 *
 *   1. A No Balance type (ea12f4c1, d5444f97)   → `paid` or `unpaid`, as its Allow Unpaid Leave says: no balance is asked, days left
 *                                                from an earlier setting included. Asked before the next one: it says no figure.
 *      HR hides the available days             → `hidden`: the name only. The figure is not in the answer at all.
 *   2. Emergency Leave with no balance source  → `other_leave`: it is taken from other leave types.
 *   3. days left (or left of an event quota)   → `days`.
 *   4. none left, and an override rule         → `none` when it blocks, `unpaid` when it splits.
 *   5. none left, Allow Unpaid Leave           → `unpaid`.
 *   6. none left of an event quota             → `none`: a quota never goes below zero.
 *   7. none left, below zero allowed           → `advance` with the days the floor still leaves. A type with no floor is
 *                                                `none`: the approval refuses below zero without one.
 *   8. otherwise                               → `none`.
 *
 * WHAT IT DOES NOT COVER, because each is its own check with its own message on the form: a shared leave group's yearly
 * ceiling, the longest one application may be, a yearly application limit, advance notice.
 *
 * The browser gets `LeaveTypeOffer` and nothing else of this file's inputs.
 */
import { leaveTypeHasNoBalance } from './leave-entitlement-type';
import { leaveDaysFromBalance } from './leave-recorded-days';

/** What the list says beside a leave type. `days` of `none` is the figure as it stands: zero, or below it. */
export type LeaveTypeOffer =
  | { kind: 'days'; days: number }
  | { kind: 'hidden' }
  | { kind: 'other_leave' }
  /** `paid`: a paid type whose days without a balance become unpaid; false for a type that is unpaid altogether. */
  | { kind: 'unpaid'; paid: boolean }
  /** d5444f97 — a No Balance type with Allow Unpaid Leave not ticked: every day is paid, and no balance is asked. */
  | { kind: 'paid' }
  | { kind: 'advance'; days: number }
  | { kind: 'none'; days: number };

/** A leave type's settings and the employee's position in it: everything the answer needs, read once on the server. */
export type LeaveTypeOfferFacts = {
  /** The type whose balance is spent: its own id, or its Balance Deduction Source. */
  sourceTypeId: string;
  /** Emergency Leave with no balance source: taken from other leave types when it is sent. */
  emergencySplit: boolean;
  /** ea12f4c1 — a No Balance type: no balance is asked, whatever figure or setting it kept from before. `paid` says the rest. */
  noBalance: boolean;
  paid: boolean;
  allowNegativeBalance: boolean;
  maxNegativeBalance: number | null;
  allowUnpaidLeave: boolean;
  /** The enabled "balance does not cover it" rule, if HR has one. */
  balanceRule: 'block' | 'split_unpaid' | null;
  eventQuota: boolean;
  /** Null when HR hides the available days: the figure stops here and is never handed on. */
  available: number | null;
};

/** The columns of a leave type the answer reads. Every reader of leave types already selects them. */
export type LeaveTypeOfferSettings = {
  id: string;
  paid: boolean;
  allowNegativeBalance: boolean;
  maxNegativeBalance: string | number | null;
  allowUnpaidLeave: boolean;
  balanceSourceTypeId: string | null;
  entitlementType: string | null;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function leaveTypeOfferFacts(
  type: LeaveTypeOfferSettings,
  position: { available: number; eventQuota?: unknown },
  /** Asked of the leave services by the caller: is it Emergency Leave, which override rule is on, and may the employee see
   *  its available days? */
  known: { emergency: boolean; balanceRule: LeaveTypeOfferFacts['balanceRule']; availableVisible: boolean },
): LeaveTypeOfferFacts {
  return {
    sourceTypeId: type.balanceSourceTypeId ?? type.id,
    emergencySplit: known.emergency && type.balanceSourceTypeId == null,
    noBalance: leaveTypeHasNoBalance(type),
    paid: type.paid,
    allowNegativeBalance: type.allowNegativeBalance,
    maxNegativeBalance: type.maxNegativeBalance == null ? null : Number(type.maxNegativeBalance),
    allowUnpaidLeave: type.allowUnpaidLeave,
    balanceRule: known.balanceRule,
    eventQuota: position.eventQuota != null,
    available: known.availableVisible ? position.available : null,
  };
}

function offerFor(facts: LeaveTypeOfferFacts, available: number): LeaveTypeOffer {
  if (available > 0) return { kind: 'days', days: available };
  if (facts.balanceRule === 'block') return { kind: 'none', days: available };
  if (facts.balanceRule === 'split_unpaid' || facts.allowUnpaidLeave) return { kind: 'unpaid', paid: facts.paid };
  if (facts.eventQuota) return { kind: 'none', days: available };
  if (facts.allowNegativeBalance && facts.maxNegativeBalance != null && facts.maxNegativeBalance > 0) {
    const room = round2(facts.maxNegativeBalance + available);
    if (room > 0) return { kind: 'advance', days: room };
  }
  return { kind: 'none', days: available };
}

/** d5444f97 — a No Balance type is paid or unpaid for every day, and that is not a figure HR can hide. */
const noBalanceOffer = (facts: LeaveTypeOfferFacts): LeaveTypeOffer => (facts.paid ? { kind: 'paid' } : { kind: 'unpaid', paid: false });

/** Beside a leave type on Apply for Leave and Edit & Resubmit: a new application. */
export function leaveTypeOffer(facts: LeaveTypeOfferFacts): LeaveTypeOffer {
  if (facts.noBalance) return noBalanceOffer(facts);
  if (facts.available == null) return { kind: 'hidden' };
  if (facts.emergencySplit) return { kind: 'other_leave' };
  return offerFor(facts, facts.available);
}

/**
 * Beside a leave type on Edit, for an application that is still waiting. The service checks an edit against the days left
 * without the application being edited, so its own waiting days (the paid part of a split one) are given back to every type
 * that spends the same balance. It asks no override rule on an edit. An event-quota type has no figure here: what is left
 * depends on the event's date, which this form does not ask for.
 */
export function leaveTypeEditOffer(facts: LeaveTypeOfferFacts, own: { sourceTypeId: string; days: string | number; unpaidDays: string | number | null }): LeaveTypeOffer | null {
  if (facts.noBalance) return noBalanceOffer(facts);
  if (facts.available == null) return { kind: 'hidden' };
  if (facts.eventQuota || facts.emergencySplit) return null;
  const waiting = leaveDaysFromBalance(own.days, own.unpaidDays);
  const available = facts.sourceTypeId === own.sourceTypeId ? round2(facts.available + waiting) : facts.available;
  return offerFor({ ...facts, balanceRule: null }, available);
}

/** Days first (a hidden figure stands with them, so its place says nothing), then no balance needed, then none left. */
const RANK: Record<LeaveTypeOffer['kind'], number> = { days: 0, hidden: 0, other_leave: 1, unpaid: 1, paid: 1, advance: 1, none: 2 };

/**
 * The list's order, fixed when the page is read: by what stands beside each type, then by name. A shared leave group stays
 * together under its heading, in the place of the best of its members. A type with nothing beside it (on Edit: an event quota,
 * the application's own type after HR made it inactive) stands in the middle: nothing says it has days, or that it has none.
 */
export function orderLeaveTypesByOffer<T extends { label: string; groupName?: string | null; offer?: LeaveTypeOffer | null }>(types: readonly T[], locale: string): T[] {
  const byName = (a: string, b: string) => a.localeCompare(b, locale, { sensitivity: 'base' });
  const rank = (type: T) => (type.offer ? RANK[type.offer.kind] : 1);
  const groupRank = new Map<string, number>();
  for (const type of types) {
    if (type.groupName) groupRank.set(type.groupName, Math.min(rank(type), groupRank.get(type.groupName) ?? Infinity));
  }
  const place = (type: T) => (type.groupName ? { rank: groupRank.get(type.groupName)!, name: type.groupName } : { rank: rank(type), name: type.label });
  return [...types].sort((a, b) => {
    const [pa, pb] = [place(a), place(b)];
    if (pa.rank !== pb.rank) return pa.rank - pb.rank;
    // One group's members stand together even where a type or another group carries the same name.
    if (a.groupName && a.groupName === b.groupName) return rank(a) - rank(b) || byName(a.label, b.label);
    return byName(pa.name, pb.name) || Number(Boolean(a.groupName)) - Number(Boolean(b.groupName)) || (a.groupName ?? '').localeCompare(b.groupName ?? '');
  });
}

/**
 * The credits behind the Replacement Leave days, as the form lists them. The lines add up to the figure beside the type:
 *
 *   credits + other days − days in leave waiting for approval = Available
 */
export type ReplacementCreditLines = {
  /** The leave type the credits are banked in. */
  leaveTypeId: string;
  /** The one that expires first is first, the order an approval uses them in. */
  credits: { workedDate: string; remaining: number; expiresOn: string }[];
  /** Days of Replacement Leave no listed credit stands for (an opening balance, an adjustment). Can be below zero. */
  otherDays: number;
  /** Credit asked for and not decided yet: in no figure here. */
  waitingDays: number;
};

export function replacementCreditLines(p: {
  leaveTypeId: string;
  /** Rows of `replacementLeaveLedger` (core/read.ts), soonest expiry first. */
  rows: readonly { workedDate: string; expiresOn: string; status: string; remaining: number }[];
  /** The balance before leave waiting for approval is taken off (`leaveTypeApplySummaries`). */
  balance: number;
  waitingDays: number;
  today: string;
}): ReplacementCreditLines {
  // A credit past its date is not listed, whether or not the nightly run has taken its days back yet.
  const credits = p.rows
    .filter((row) => row.status === 'active' && row.remaining > 0 && row.expiresOn >= p.today)
    .map(({ workedDate, remaining, expiresOn }) => ({ workedDate, remaining, expiresOn }));
  const listed = round2(credits.reduce((sum, credit) => sum + credit.remaining, 0));
  return { leaveTypeId: p.leaveTypeId, credits, otherDays: round2(p.balance - listed), waitingDays: round2(p.waitingDays) };
}
