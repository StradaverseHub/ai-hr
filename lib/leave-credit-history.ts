/**
 * r389 bc3e203d · c507f512 · REPLACEMENT CREDIT REQUEST — the employee's own replacement credit requests, what each
 * one asked for and what happened to it, together with the credits that were added without a request.
 *
 * PURE: no database, no clock, no translator. The page (app/leave/credit/page.tsx), its export
 * (app/leave/credit/export/route.ts) and the client island (components/leave/leave-credit-history.tsx) all
 * read the SAME join, filter, sort and count functions from here, so "the file downloads what you are looking at"
 * is a property of one function rather than a promise between three files.
 *
 * ── ONE ROW PER DATE WORKED, NOT PER REQUEST ─────────────────────────────────────────────────────────────
 * A Leave Credit request may carry several dates worked, and each date mints its OWN credit on approval
 * (core/replacement-request.ts decideReplacementLeaveRequest: one `toil_accrual` per line). The credit's
 * status, expiry and usage therefore belong to the LINE, while the approval status belongs to the request.
 * So the table is one row per line, and a row's Approval Status is its request's. Cancel withdraws the whole
 * request (the approval is per request), which the confirmation says in words, naming every date.
 *
 * ── NOTHING HERE IS RECALCULATED ─────────────────────────────────────────────────────────────────────────
 * Credit days, the expiry date and the credit status are the stored facts (the line's `days`, the credit's
 * `expires_on` and `status`). "Used" is the sum of the `toil.consumed` events for the credit less the
 * `toil.restored` events; "Remaining" is what is left of the credit while it is Available and zero once it
 * has expired, been paid out or been reversed. A paid-out credit is shown in DAYS: no money figure is read
 * by the core read that feeds this module, so none can reach the page.
 *
 * The credit's used and remaining days are read for the Assistant's own-credit answer (packs/leave/tools.ts) only:
 * `creditRequestRows` below leaves them out, so the screen, its panel and its export never hold them.
 */
import { isCalendarDate } from './calendar-date';

/** The five names the HR Leave Credit screen uses, in its order (core/toil.ts `LeaveCreditStatus`). */
export type LeaveCreditStatusKey = 'available' | 'used' | 'expired' | 'paid_out' | 'reversed';

/**
 * `toil_accrual_status` → the name on screen. The SAME mapping core/toil.ts `listLeaveCreditMovements` uses
 * for HR (`statusOf`); test/r389-leave-credit-history.test.ts drives every enum value through it, so a sixth
 * register status cannot arrive without a name.
 */
export const CREDIT_STATUS_OF_ACCRUAL = {
  active: 'available',
  taken: 'used',
  lapsed: 'expired',
  converted_to_pay: 'paid_out',
  reversed: 'reversed',
} as const satisfies Record<string, LeaveCreditStatusKey>;
export type AccrualStatus = keyof typeof CREDIT_STATUS_OF_ACCRUAL;

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_TABS = ['all', ...APPROVAL_STATUSES] as const;
export type ApprovalTab = (typeof APPROVAL_TABS)[number];

/** Day Type options, in the order the request screen's reporter listed them on this item. */
export const CREDIT_DAY_TYPES = ['workday', 'rest_day', 'off_day', 'holiday'] as const;
export type CreditDayType = (typeof CREDIT_DAY_TYPES)[number];
/** The label key under `replacementRequest.dayKind` — the request and approver screens' own names. */
export const DAY_TYPE_LABEL_KEY: Record<CreditDayType, string> = {
  workday: 'dayKind.workday',
  rest_day: 'dayKind.restDay',
  off_day: 'dayKind.offDay',
  holiday: 'dayKind.holiday',
};

/** Rows per page, as the reporter described them. The first is the default. */
export const CREDIT_REQUEST_PAGE_SIZES = [10, 20, 50] as const;
export type CreditRequestPageSize = (typeof CREDIT_REQUEST_PAGE_SIZES)[number];

/** One leave application that drew on a credit: named by its dates and leave type, never by a reference. */
export type CreditUsage = {
  leaveRequestId: string;
  startDate: string;
  endDate: string;
  leaveTypeId: string;
  /** consumed − restored for this application on this credit; only applications with something left are listed. */
  days: number;
};

export type CreditFacts = {
  accrualId: string;
  status: LeaveCreditStatusKey;
  expiresOn: string;
  daysCredited: number;
  /** Σ toil.consumed − Σ toil.restored for this credit. */
  used: number;
  /** What is left while Available; 0 once used up, expired, paid out or reversed. */
  remaining: number;
  /** The expiry sweep's settlement: days only, never an amount. */
  settled: { kind: 'expired' | 'paid_out'; days: number; on: string } | null;
  /** Kuala Lumpur calendar day of an HR reversal. */
  reversedOn: string | null;
  usage: CreditUsage[];
};

/** One date worked, as core/leave-credit-history.ts reads it for the Assistant. The screen shows `CreditRequestRow`s. */
export type CreditHistoryLine = {
  lineId: string;
  requestId: string;
  /** The request's short reference — the first eight characters of its id, upper-cased. */
  requestRef: string;
  workedDate: string;
  dayType: CreditDayType | null;
  fromTime: string | null;
  toTime: string | null;
  hours: number | null;
  /** The line's credit days as stored (projected at submission; re-derived and stored again at approval). */
  days: number | null;
  submittedOn: string;
  approvalStatus: ApprovalStatus;
  /** Kuala Lumpur day and time of the decision, or of the employee's cancellation. */
  decidedOn: string | null;
  decidedTime: string | null;
  /**
   * r389 (migration 0512) — the display name of whoever approved or rejected the request, read through
   * `app.own_replacement_request_deciders` because an employee cannot read that person's row through RLS.
   * Null while undecided, for a cancelled request, or when the decider's login has no person.
   */
  decidedByName: string | null;
  decisionNote: string | null;
  reason: string | null;
  /** The attendance snapshot stored with the line (ordinary-day lines only). */
  shiftEnd: string | null;
  actualClockOut: string | null;
  eligibleMinutes: number | null;
  /** Present only on an approved line whose credit was minted. */
  credit: CreditFacts | null;
};

// ── c507f512 · THE REPLACEMENT CREDIT REQUEST SCREEN ─────────────────────────────────────────────────────────

/** How a credit nobody requested arrived. `other` is a legacy row that does not record it, and names nothing. */
export type CreditSource = 'hr' | 'roster' | 'attendance' | 'other';

/** One credit of the signed-in person, as core/own-leave-screens.ts `listOwnCreditGrants` reads it: the grant, and
 *  never how much of it was used or is left. */
export type OwnCreditGrant = {
  accrualId: string;
  workedDate: string;
  dayType: CreditDayType | null;
  source: CreditSource;
  hours: number | null;
  approvedDays: number;
  /** Kuala Lumpur day and time the credit was granted. */
  approvedOn: string;
  approvedTime: string;
  /** The HR administrator who added it by hand; null for a credit the roster or attendance produced. */
  grantedByName: string | null;
  expiresOn: string;
  /** Kuala Lumpur day HR reversed it, or null. */
  reversedOn: string | null;
  reason: string | null;
  remarks: string | null;
};

/**
 * One row of the screen, of its panel and of its export. Plain data: it crosses to the client island as is, which
 * is why it carries NO used, remaining or usage figure (the owner's instruction on this item): a value that is not
 * here cannot be printed, exported or read out of the page's data.
 */
export type CreditRequestRow = {
  rowId: string;
  /** The request the row belongs to; null for a credit that never had one. Cancel withdraws the whole request. */
  requestId: string | null;
  requestRef: string | null;
  workedDate: string;
  /** When the employee asked; null for a credit without a request, whose `source` stands in its place. */
  submittedOn: string | null;
  source: CreditSource | null;
  /** The three approval facts. All null until the request is approved. */
  approvedOn: string | null;
  approvedDays: number | null;
  expiresOn: string | null;
  status: ApprovalStatus;
  /** HR reversed the credit after it was approved: its days can no longer be used. */
  reversedOn: string | null;
  dayType: CreditDayType | null;
  fromTime: string | null;
  toTime: string | null;
  hours: number | null;
  reason: string | null;
  shiftEnd: string | null;
  actualClockOut: string | null;
  eligibleMinutes: number | null;
  decidedOn: string | null;
  decidedTime: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
};

/** Newest date worked first; within one date the newer submission first (a credit without a request by its grant). */
export function compareCreditRequestRows(a: CreditRequestRow, b: CreditRequestRow): number {
  if (a.workedDate !== b.workedDate) return b.workedDate.localeCompare(a.workedDate);
  const [x, y] = [a.submittedOn ?? a.approvedOn ?? '', b.submittedOn ?? b.approvedOn ?? ''];
  if (x !== y) return y.localeCompare(x);
  return a.rowId.localeCompare(b.rowId);
}

/**
 * THE ONE JOIN: every request line, plus every credit no line points to, newest date worked first.
 *
 * The two reads overlap on the credit's id: a request that was approved has a line AND the credit it minted, and
 * must appear once, as the request. The line carries that id only when its request is approved and the credit
 * exists, so what is left over is exactly the credits HR added and the ones the roster or attendance produced.
 *
 * Approved Credit is the CREDIT's own days, never the line's: a line holds what was projected when the employee
 * asked, and an approver may have granted fewer.
 */
export function creditRequestRows(lines: readonly CreditHistoryLine[], grants: readonly OwnCreditGrant[]): CreditRequestRow[] {
  const requested = new Set(lines.flatMap((l) => (l.credit ? [l.credit.accrualId] : [])));
  const rows: CreditRequestRow[] = lines.map((l) => {
    const approved = l.approvalStatus === 'approved';
    return {
      rowId: l.lineId,
      requestId: l.requestId,
      requestRef: l.requestRef,
      workedDate: l.workedDate,
      submittedOn: l.submittedOn,
      source: null,
      approvedOn: approved ? l.decidedOn : null,
      approvedDays: approved ? (l.credit?.daysCredited ?? null) : null,
      expiresOn: approved ? (l.credit?.expiresOn ?? null) : null,
      status: l.approvalStatus,
      reversedOn: l.credit?.reversedOn ?? null,
      dayType: l.dayType,
      fromTime: l.fromTime,
      toTime: l.toTime,
      hours: l.hours,
      reason: l.reason,
      shiftEnd: l.shiftEnd,
      actualClockOut: l.actualClockOut,
      eligibleMinutes: l.eligibleMinutes,
      decidedOn: l.decidedOn,
      decidedTime: l.decidedTime,
      decidedByName: l.decidedByName,
      decisionNote: l.decisionNote,
    };
  });
  for (const g of grants) {
    if (requested.has(g.accrualId)) continue;
    rows.push({
      rowId: g.accrualId,
      requestId: null,
      requestRef: null,
      workedDate: g.workedDate,
      submittedOn: null,
      source: g.source,
      approvedOn: g.approvedOn,
      approvedDays: g.approvedDays,
      expiresOn: g.expiresOn,
      status: 'approved',
      reversedOn: g.reversedOn,
      dayType: g.dayType,
      fromTime: null,
      toTime: null,
      hours: g.hours,
      reason: g.reason,
      shiftEnd: null,
      actualClockOut: null,
      eligibleMinutes: null,
      decidedOn: g.approvedOn,
      decidedTime: g.approvedTime,
      decidedByName: g.grantedByName,
      decisionNote: g.remarks,
    });
  }
  return rows.sort(compareCreditRequestRows);
}

export type CreditRequestFilters = {
  status: ApprovalTab;
  /** Date Worked, both ends included. */
  from: string | null;
  to: string | null;
};

export type CreditRequestQuery = {
  filters: CreditRequestFilters;
  page: number;
  size: CreditRequestPageSize;
};

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** The Date Worked bounds an address asks for. An older link's `year=2025` is that whole year; its `year=all`, and
 *  anything that is not a real calendar day, is no bound. */
export function creditRequestDates(sp: Search): Pick<CreditRequestFilters, 'from' | 'to'> {
  const day = (raw: string | undefined) => (raw && isCalendarDate(raw) ? raw : null);
  const from = day(one(sp.from));
  const to = day(one(sp.to));
  const year = one(sp.year);
  if (!from && !to && year && isCalendarDate(`${year}-01-01`)) return { from: `${year}-01-01`, to: `${year}-12-31` };
  return { from, to };
}

/**
 * Read the address. Every value is NARROWED, never passed through: an unknown status is All, a malformed date is no
 * bound. The screen opens on every status and every date.
 *
 * Addresses saved before c507f512 still open: `tab` was the status's older name, `year` becomes its two dates, and
 * the Credit Status (`credit`) and Day Type (`day`) filters are gone, so their values are ignored.
 */
export function parseCreditRequestQuery(sp: Search): CreditRequestQuery {
  const statusRaw = one(sp.status) ?? one(sp.tab);
  const sizeRaw = Number(one(sp.size));
  const pageRaw = Number(one(sp.page));
  return {
    filters: {
      status: (APPROVAL_TABS as readonly (string | undefined)[]).includes(statusRaw) ? (statusRaw as ApprovalTab) : 'all',
      ...creditRequestDates(sp),
    },
    page: Number.isSafeInteger(pageRaw) && pageRaw > 0 ? pageRaw : 0,
    size: (CREDIT_REQUEST_PAGE_SIZES as readonly number[]).includes(sizeRaw) ? (sizeRaw as CreditRequestPageSize) : CREDIT_REQUEST_PAGE_SIZES[0],
  };
}

/** The From date is after the To date: the screen says so and lists nothing, rather than guessing which was meant. */
export function creditDatesReversed(f: Pick<CreditRequestFilters, 'from' | 'to'>): boolean {
  return f.from != null && f.to != null && f.from > f.to;
}

export type CreditRequestResult = {
  /** The chosen status's rows, newest date worked first. */
  rows: CreditRequestRow[];
  /** One count per status over the chosen dates, whatever status is chosen. */
  counts: Record<ApprovalTab, number>;
};

/** Filter and count. The screen, its counts and its export all call this one function. */
export function applyCreditRequestFilters(all: readonly CreditRequestRow[], f: CreditRequestFilters): CreditRequestResult {
  const dated = all.filter((r) => (!f.from || r.workedDate >= f.from) && (!f.to || r.workedDate <= f.to));
  const counts: Record<ApprovalTab, number> = { all: dated.length, pending: 0, approved: 0, rejected: 0, cancelled: 0 };
  for (const r of dated) counts[r.status] += 1;
  return { rows: f.status === 'all' ? dated : dated.filter((r) => r.status === f.status), counts };
}

/** Is anything narrowing the list? */
export function isCreditRequestFiltered(f: CreditRequestFilters): boolean {
  return f.status !== 'all' || f.from != null || f.to != null;
}

/** The query string for this view, with overrides. Only non-default values are written. */
export function creditRequestParams(
  q: { filters: CreditRequestFilters; page?: number; size?: CreditRequestPageSize },
  over: { page?: number; size?: CreditRequestPageSize } = {},
): URLSearchParams {
  const { status, from, to } = q.filters;
  const size = over.size ?? q.size ?? CREDIT_REQUEST_PAGE_SIZES[0];
  const page = over.page ?? q.page ?? 0;
  const out = new URLSearchParams();
  if (from) out.set('from', from);
  if (to) out.set('to', to);
  if (status !== 'all') out.set('status', status);
  if (size !== CREDIT_REQUEST_PAGE_SIZES[0]) out.set('size', String(size));
  if (page > 0) out.set('page', String(page));
  return out;
}

/** `18:30:00` → `18:30`. A time column comes back with seconds. */
export function hhmm(v: string | null | undefined): string {
  return v ? v.slice(0, 5) : '';
}

/** The short request reference other request screens show: the id's first eight characters, upper-cased. */
export function requestRefOf(id: string): string {
  return id.replace(/-/g, '').slice(0, 8).toUpperCase();
}

/** Hours to one decimal, as the extended-hours cell prints them ("4.0"). */
export function hoursLabel(h: number | null | undefined): string {
  return h == null || !Number.isFinite(h) ? '' : (Math.round(h * 10) / 10).toFixed(1);
}
