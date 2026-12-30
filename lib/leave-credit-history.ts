/**
 * r389 bc3e203d · c507f512 · 2af612d5 · REPLACEMENT CREDIT REQUEST — the employee's own replacement credit requests,
 * what each one asked for and what happened to it, together with every adjustment HR made and the credits the roster
 * or attendance produced.
 *
 * PURE: no database, no clock, no translator. The page (app/leave/credit/page.tsx), its export
 * (app/leave/credit/export/route.ts) and the client island (components/leave/leave-credit-history.tsx) all
 * read the SAME join, filter, sort and count functions from here, so "the file downloads what you are looking at"
 * is a property of one function rather than a promise between three files.
 *
 * ── A REQUEST IS ONE ROW PER DATE WORKED ─────────────────────────────────────────────────────────────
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

/** The five names the HR Leave Credit screen uses, in its order (lib/leave-credit-movements.ts `LeaveCreditStatus`). */
export type LeaveCreditStatusKey = 'available' | 'used' | 'expired' | 'paid_out' | 'reversed';

/**
 * `toil_accrual_status` → the name on screen. The SAME mapping core/leave-credit-movements.ts uses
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

// ── c507f512 · 2af612d5 · THE REPLACEMENT CREDIT REQUEST SCREEN ──────────────────────────────────────────────

/** How a credit nobody requested arrived. `other` is a legacy row that does not record it, and names nothing. */
export type CreditSource = 'hr' | 'roster' | 'attendance' | 'other';
/** The Source column: the employee asked, HR adjusted, or the roster or attendance produced it. */
export type CreditRowSource = 'request' | CreditSource;

/** One credit of the signed-in person, as core/own-leave-screens.ts `ownCreditGrantsTx` reads it: the grant and its
 *  reversal, and never how much of it was used or is left. */
export type OwnCreditGrant = {
  accrualId: string;
  workedDate: string;
  dayType: CreditDayType | null;
  source: CreditSource;
  hours: number | null;
  /** The credit's own days: any positive figure, shown as stored. */
  approvedDays: number;
  /** Kuala Lumpur day and time the credit was granted. */
  approvedOn: string;
  approvedTime: string;
  /** The HR administrator who added it by hand; null for a credit the roster or attendance produced. */
  grantedByName: string | null;
  expiresOn: string;
  /** HR took the whole credit back: when (Kuala Lumpur), why, and who. Null while it stands. */
  reversal: { on: string; time: string; reason: string | null; byName: string | null } | null;
  reason: string | null;
  remarks: string | null;
};

/** A change HR made to the Replacement Leave balance by hand, with no credit behind it: Leave Adjustments before the
 *  credit register, or a brought-forward import. It has no date worked. */
export type OwnCreditAdjustment = {
  ledgerId: string;
  /** Signed: positive added days, negative took them away. */
  days: number;
  effectiveOn: string;
  createdOn: string;
  createdTime: string;
  reason: string | null;
};

/** What an approved request asked for when it was sent, read from its submission events. */
export type OwnCreditSubmission = {
  requestId: string;
  totalDays: number | null;
  /** The extended-hours dates, each with the days it asked for. */
  extended: { workedDate: string; days: number | null }[];
  /** The times attendance gave each date when the request was sent. Empty for a request whose times were typed. */
  windows: { workedDate: string; from: string | null; to: string | null }[];
};

/** Everything the screen joins to the request lines (core/own-leave-screens.ts `ownCreditScreenFacts`). */
export type OwnCreditScreenFacts = {
  grants: readonly OwnCreditGrant[];
  adjustments: readonly OwnCreditAdjustment[];
  submissions: readonly OwnCreditSubmission[];
};

/**
 * One row of the screen, of its panel and of its export. Plain data: it crosses to the client island as is, which
 * is why it carries NO used, remaining or usage figure (the owner's instruction on this item): a value that is not
 * here cannot be printed, exported or read out of the page's data.
 *
 *  - `request`   one date worked of an employee's request, with that request's approval status;
 *  - `credit`    days added without a request: by HR, the roster or attendance;
 *  - `deduction` days HR took back: the reversal of a credit, or an older negative adjustment.
 *
 * Only a request goes through approval, so only a request has a `status`.
 */
export type CreditRequestRow = {
  rowId: string;
  kind: 'request' | 'credit' | 'deduction';
  source: CreditRowSource;
  /** The request the row belongs to; null for an adjustment. Cancel withdraws the whole request. */
  requestId: string | null;
  requestRef: string | null;
  /** The day of the request, or the day of the adjustment. */
  date: string;
  /** Null for an older adjustment, which has no date worked. */
  workedDate: string | null;
  dayType: CreditDayType | null;
  /** The days asked for when the request was sent. Null when there was no request, or the figure is not recorded. */
  requestedDays: number | null;
  /** Signed days credited (+) or deducted (−). Null while a request has credited nothing. */
  creditedDays: number | null;
  expiresOn: string | null;
  status: ApprovalStatus | null;
  /** HR reversed the credit after it was given: its days can no longer be used. */
  reversedOn: string | null;
  fromTime: string | null;
  toTime: string | null;
  hours: number | null;
  reason: string | null;
  /** The approver's note on a request, or HR's remarks on a credit. */
  remarks: string | null;
  shiftEnd: string | null;
  actualClockOut: string | null;
  eligibleMinutes: number | null;
  /** Who decided the request or made the adjustment, and when. */
  actedOn: string | null;
  actedTime: string | null;
  actedByName: string | null;
  /** On a reversal: the credit it took back. */
  reverses: { days: number; on: string } | null;
};

const roundDays = (n: number) => Math.round(n * 100) / 100;

/**
 * THE DAYS A LINE ASKED FOR, never what approval made of them.
 *
 * Approval reads attendance again and overwrites the line's own days, so an approved line that came from attendance
 * (it has counted minutes) no longer says what was asked. Its submission does: per date for extended hours, and as the
 * request's total for the rest. One other date is therefore that total less the extended ones. With several, the lines
 * still hold what was asked only when nothing about them moved; otherwise the figure is not recorded, and the screen
 * shows a dash rather than the approved figure as the requested one.
 */
export function requestedDaysOf(line: CreditHistoryLine, requestLines: readonly CreditHistoryLine[], sent: OwnCreditSubmission | undefined): number | null {
  if (line.approvalStatus !== 'approved' || line.eligibleMinutes == null) return line.days;
  if (!sent) return null;
  const extended = sent.extended.find((e) => e.workedDate === line.workedDate);
  if (extended) return extended.days;
  if (sent.totalDays == null || sent.extended.some((e) => e.days == null)) return null;
  const rest = roundDays(sent.totalDays - sent.extended.reduce((sum, e) => sum + e.days!, 0));
  const others = requestLines.filter((l) => !sent.extended.some((e) => e.workedDate === l.workedDate));
  if (others.length === 1) return rest;
  const unmoved = others.every((l) => {
    const window = sent.windows.find((w) => w.workedDate === l.workedDate);
    return window != null && hhmm(window.from) === hhmm(l.fromTime) && hhmm(window.to) === hhmm(l.toTime);
  });
  return unmoved && roundDays(others.reduce((sum, l) => sum + (l.days ?? 0), 0)) === rest ? line.days : null;
}

/** Newest first by the day of the request or adjustment. On one day a deduction stands above the credit it took back,
 *  then the later date worked first, then the row's own id, so the order never depends on how the rows were read. */
export function compareCreditRequestRows(a: CreditRequestRow, b: CreditRequestRow): number {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  const [x, y] = [a.kind === 'deduction' ? 0 : 1, b.kind === 'deduction' ? 0 : 1];
  if (x !== y) return x - y;
  if (a.workedDate !== b.workedDate) return (b.workedDate ?? '').localeCompare(a.workedDate ?? '');
  return a.rowId.localeCompare(b.rowId);
}

/**
 * THE ONE JOIN: every request line, every credit no line points to, and every deduction HR made, newest first.
 *
 * The lines and the credits overlap on the credit's id: a request that was approved has a line AND the credit it
 * minted, and must appear once, as the request. The line carries that id only when its request is approved and the
 * credit exists, so what is left over is exactly the credits HR added and the ones the roster or attendance produced.
 *
 * A reversed credit is two transactions, so it is two rows: the credit keeps its row and its amount, and the reversal
 * has its own, whichever way the credit had arrived.
 *
 * Credited is the CREDIT's own days, never the line's: a line holds what was projected when the employee asked, and an
 * approver may have granted fewer.
 */
export function creditRequestRows(lines: readonly CreditHistoryLine[], facts: OwnCreditScreenFacts): CreditRequestRow[] {
  const requested = new Set(lines.flatMap((l) => (l.credit ? [l.credit.accrualId] : [])));
  const linesOf = new Map<string, CreditHistoryLine[]>();
  for (const l of lines) {
    const same = linesOf.get(l.requestId);
    if (same) same.push(l);
    else linesOf.set(l.requestId, [l]);
  }
  const sentOf = new Map(facts.submissions.map((s) => [s.requestId, s]));
  const none = {
    requestId: null, requestRef: null, requestedDays: null, expiresOn: null, status: null, reversedOn: null,
    fromTime: null, toTime: null, hours: null, remarks: null, shiftEnd: null, actualClockOut: null, eligibleMinutes: null, actedByName: null, reverses: null,
  } as const;

  const rows: CreditRequestRow[] = lines.map((l) => {
    const credit = l.approvalStatus === 'approved' ? l.credit : null;
    return {
      rowId: l.lineId,
      kind: 'request',
      source: 'request',
      requestId: l.requestId,
      requestRef: l.requestRef,
      date: l.submittedOn,
      workedDate: l.workedDate,
      dayType: l.dayType,
      requestedDays: requestedDaysOf(l, linesOf.get(l.requestId)!, sentOf.get(l.requestId)),
      creditedDays: credit?.daysCredited ?? null,
      expiresOn: credit?.expiresOn ?? null,
      status: l.approvalStatus,
      reversedOn: credit?.reversedOn ?? null,
      fromTime: l.fromTime,
      toTime: l.toTime,
      hours: l.hours,
      reason: l.reason,
      remarks: l.decisionNote,
      shiftEnd: l.shiftEnd,
      actualClockOut: l.actualClockOut,
      eligibleMinutes: l.eligibleMinutes,
      actedOn: l.decidedOn,
      actedTime: l.decidedTime,
      actedByName: l.decidedByName,
      reverses: null,
    };
  });
  for (const g of facts.grants) {
    if (!requested.has(g.accrualId))
      rows.push({
        ...none,
        rowId: g.accrualId,
        kind: 'credit',
        source: g.source,
        date: g.approvedOn,
        workedDate: g.workedDate,
        dayType: g.dayType,
        creditedDays: g.approvedDays,
        expiresOn: g.expiresOn,
        reversedOn: g.reversal?.on ?? null,
        hours: g.hours,
        reason: g.reason,
        remarks: g.remarks,
        actedOn: g.approvedOn,
        actedTime: g.approvedTime,
        actedByName: g.grantedByName,
      });
    if (g.reversal)
      rows.push({
        ...none,
        rowId: `${g.accrualId}:reversal`,
        kind: 'deduction',
        source: 'hr',
        date: g.reversal.on,
        workedDate: g.workedDate,
        dayType: g.dayType,
        creditedDays: -g.approvedDays,
        reason: g.reversal.reason,
        actedOn: g.reversal.on,
        actedTime: g.reversal.time,
        actedByName: g.reversal.byName,
        reverses: { days: g.approvedDays, on: g.approvedOn },
      });
  }
  for (const a of facts.adjustments)
    rows.push({
      ...none,
      rowId: a.ledgerId,
      kind: a.days < 0 ? 'deduction' : 'credit',
      source: 'hr',
      date: a.effectiveOn,
      workedDate: null,
      dayType: null,
      creditedDays: a.days,
      reason: a.reason,
      actedOn: a.createdOn,
      actedTime: a.createdTime,
    });
  return rows.sort(compareCreditRequestRows);
}

export type CreditRequestFilters = {
  /** The tab. Requests only: an adjustment has no approval status, so it is listed under All and nowhere else. */
  status: ApprovalTab;
  dayType: CreditDayType | null;
  /** Date Worked: a year, a first day and a last day, both included. Every one that is set applies. */
  year: string | null;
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

/** The Date Worked part of an address. `year=all`, and anything that is not a real calendar day or year, is no bound. */
export function creditRequestDates(sp: Search): Pick<CreditRequestFilters, 'year' | 'from' | 'to'> {
  const day = (raw: string | undefined) => (raw && isCalendarDate(raw) ? raw : null);
  const year = one(sp.year);
  return { year: year && isCalendarDate(`${year}-01-01`) ? year : null, from: day(one(sp.from)), to: day(one(sp.to)) };
}

/**
 * Read the address. Every value is NARROWED, never passed through: an unknown status is All, an unknown day type or a
 * malformed date is no bound. The screen opens on every status and every date.
 *
 * Addresses saved before still open: `tab` was the status's older name, and the Credit Status filter (`credit`) is
 * gone, so its value is ignored.
 */
export function parseCreditRequestQuery(sp: Search): CreditRequestQuery {
  const statusRaw = one(sp.status) ?? one(sp.tab);
  const dayRaw = one(sp.day);
  const sizeRaw = Number(one(sp.size));
  const pageRaw = Number(one(sp.page));
  return {
    filters: {
      status: (APPROVAL_TABS as readonly (string | undefined)[]).includes(statusRaw) ? (statusRaw as ApprovalTab) : 'all',
      dayType: (CREDIT_DAY_TYPES as readonly (string | undefined)[]).includes(dayRaw) ? (dayRaw as CreditDayType) : null,
      ...creditRequestDates(sp),
    },
    page: Number.isSafeInteger(pageRaw) && pageRaw > 0 ? pageRaw : 0,
    size: (CREDIT_REQUEST_PAGE_SIZES as readonly number[]).includes(sizeRaw) ? (sizeRaw as CreditRequestPageSize) : CREDIT_REQUEST_PAGE_SIZES[0],
  };
}

/** The years to choose from, newest first: every year with a date worked, this year, and the one the address names. */
export function creditRequestYears(rows: readonly CreditRequestRow[], today: string, chosen: string | null): string[] {
  const years = new Set([today.slice(0, 4), ...rows.flatMap((r) => (r.workedDate ? [r.workedDate.slice(0, 4)] : [])), ...(chosen ? [chosen] : [])]);
  return [...years].sort((a, b) => b.localeCompare(a));
}

/** The From date is after the To date: the screen says so and lists nothing, rather than guessing which was meant. */
export function creditDatesReversed(f: Pick<CreditRequestFilters, 'from' | 'to'>): boolean {
  return f.from != null && f.to != null && f.from > f.to;
}

export type CreditRequestResult = {
  /** The chosen tab's rows, newest first. */
  rows: CreditRequestRow[];
  /** One count per tab under the other filters, whichever tab is chosen. All counts every row; the four statuses count
   *  requests, so they do not add up to All when there are adjustments. */
  counts: Record<ApprovalTab, number>;
};

/** Filter and count. The screen, its counts and its export all call this one function. A row with no date worked (an
 *  older adjustment) matches no year, date or day type, so it is listed only while none is chosen. */
export function applyCreditRequestFilters(all: readonly CreditRequestRow[], f: CreditRequestFilters): CreditRequestResult {
  const matching = all.filter(
    (r) =>
      (!f.dayType || r.dayType === f.dayType) &&
      (!f.year || (r.workedDate != null && r.workedDate.slice(0, 4) === f.year)) &&
      (!f.from || (r.workedDate != null && r.workedDate >= f.from)) &&
      (!f.to || (r.workedDate != null && r.workedDate <= f.to)),
  );
  const counts: Record<ApprovalTab, number> = { all: matching.length, pending: 0, approved: 0, rejected: 0, cancelled: 0 };
  for (const r of matching) if (r.status) counts[r.status] += 1;
  return { rows: f.status === 'all' ? matching : matching.filter((r) => r.status === f.status), counts };
}

/** Is anything narrowing the list? */
export function isCreditRequestFiltered(f: CreditRequestFilters): boolean {
  return f.status !== 'all' || f.dayType != null || f.year != null || f.from != null || f.to != null;
}

/** The query string for this view, with overrides. Only non-default values are written. */
export function creditRequestParams(
  q: { filters: CreditRequestFilters; page?: number; size?: CreditRequestPageSize },
  over: { page?: number; size?: CreditRequestPageSize; status?: ApprovalTab } = {},
): URLSearchParams {
  const { dayType, year, from, to } = q.filters;
  const status = over.status ?? q.filters.status;
  const size = over.size ?? q.size ?? CREDIT_REQUEST_PAGE_SIZES[0];
  const page = over.page ?? q.page ?? 0;
  const out = new URLSearchParams();
  if (dayType) out.set('day', dayType);
  if (year) out.set('year', year);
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
