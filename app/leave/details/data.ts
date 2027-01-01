/**
 * r404 (42e55e2b) · MY LEAVE › LEAVE DETAILS — the ONE read behind the page and its Excel file.
 *
 * ── WHOSE ROWS ───────────────────────────────────────────────────────────────────────────────────────────
 * The signed-in person's, and nobody else's, decided HERE and only here: `myEmployment(session)`. This
 * function takes no employment id, no person id and no employee code, and reads nothing off the address but
 * the As-at date and the leave-code search. That is the whole of the security design, and it has to be,
 * because RLS does NOT confine an HR administrator or a manager to their own rows — `employeeBalanceRows`
 * called with a colleague's id under an HR session returns the colleague's balances. A page that took
 * `?emp=` would hand any HR user anyone's figures under a strip reading "your own record".
 * test/r404-leave-details.test.ts drives this loader and the export route with `?emp=`, `?employmentId=`
 * and friends under an employee, a manager and an HR session, and asserts the session's own rows come back.
 *
 * ── WHICH FIGURES ─────────────────────────────────────────────────────────────────────────────────────────
 * HR's Employee Balances rows (app/leave/balance-rows/rows.ts) with `audience: 'self'` — the same
 * builder, the same two reads, the same date — so for one employee and one As-at date this page and HR's
 * screen print the same numbers. The self audience only narrows (hidden / ineligible / all-zero types out)
 * and blanks what the leave type's Employee Leave View hides; see `selfView` there.
 *
 * ── THE FILE AND THE SCREEN ───────────────────────────────────────────────────────────────────────────────
 * The file keeps the sixteen columns it always had (`LEAVE_DETAILS_COLUMNS`), HR's own. The table on screen shows seven
 * (`LEAVE_DETAILS_SCREEN_COLUMNS`, 21d5254a), and every column that is not in it is in the panel View Details opens. Both
 * print the same rows.
 *
 * Read-only, no DomainEvent: viewing or downloading one's own balance mutates nothing.
 */
import type { SessionContext } from '@/db/client';
import { withTenant } from '@/db/client';
import { offeredLeaveYears } from '@/core/my-leave';
import {
  ownLeaveBookedAfterTx, ownLeaveRecordsTx, ownLeaveTypeFactsTx, ownReplacementDetailsTx,
  type OwnLeaveRecords, type OwnLeaveTypeFacts, type OwnReplacementDetails,
} from '@/core/own-leave-details';
import { myEmployment } from '@/core/read';
import { formatDays } from '@/lib/day-format';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { leaveBalanceLine, leaveCyclePeriod, leaveRecordsShown, replacementBalanceLine, type BalanceLine, type LeaveCyclePeriod } from '@/lib/leave-details';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { isPoolBorrower } from '@/lib/shared-leave-balance';
import { employeeBalanceRows, type SelfBalanceRow } from '../balance-rows/rows';

/**
 * THE SIXTEEN COLUMNS OF THE FILE, in the order of HR's own file (app/admin/leave-config/leave-management/export/route.ts is the reference). Each names the
 * catalogue key HR's own screen reads for that heading, so the employee's heading and HR's cannot drift apart. `align` is
 * the column's alignment.
 */
export const LEAVE_DETAILS_COLUMNS = [
  { id: 'leaveCode', ns: 'leave.inquiry', key: 'colLeaveCode', align: 'left' },
  { id: 'entitlementYear', ns: 'leave.inquiry', key: 'colEntitlementYear', align: 'left' },
  { id: 'fullEntitlement', ns: 'me.leaveBalanceTable', key: 'colFullEntitlement', align: 'right' },
  { id: 'ytdEntitled', ns: LEAVE_FIGURE_NS, key: LEAVE_FIGURE_LABEL_KEY.ytdEntitled, align: 'right' },
  { id: 'broughtForward', ns: 'leave.inquiry', key: 'colBroughtForward', align: 'right' },
  { id: 'taken', ns: 'me.leaveBalanceTable', key: 'colTaken', align: 'right' },
  { id: 'pending', ns: 'leave.inquiry', key: 'colPendingApproval', align: 'right' },
  { id: 'adjustment', ns: 'me.leaveBalanceTable', key: 'colAdjustment', align: 'right' },
  { id: 'share', ns: 'me.leaveBalanceTable', key: 'colShare', align: 'right' },
  { id: 'pendingShare', ns: 'me.leaveBalanceTable', key: 'colPendingShare', align: 'right' },
  { id: 'overutilized', ns: 'me.leaveBalanceTable', key: 'colOverutilized', align: 'right' },
  { id: 'forfeitedBf', ns: 'leave.inquiry', key: 'colForfeitedBf', align: 'right' },
  { id: 'balance', ns: 'me.leaveBalanceTable', key: 'colBalance', align: 'right' },
  { id: 'available', ns: LEAVE_FIGURE_NS, key: LEAVE_FIGURE_LABEL_KEY.available, align: 'right' },
  { id: 'date', ns: 'leave.inquiry', key: 'colDate', align: 'left' },
  { id: 'explanation', ns: 'leave.inquiry', key: 'colExplanation', align: 'left' },
] as const;

export type LeaveDetailsColumnId = (typeof LEAVE_DETAILS_COLUMNS)[number]['id'];

/** 21d5254a — THE SEVEN COLUMNS ON SCREEN. A heading the file has as well uses the file's words, but for Pending. */
export const LEAVE_DETAILS_SCREEN_COLUMNS = [
  { id: 'leaveType', ns: 'leaveDetails', key: 'col.leaveType', align: 'left' },
  { id: 'leaveCycle', ns: 'leaveDetails', key: 'col.leaveCycle', align: 'left' },
  { id: 'fullEntitlement', ns: 'me.leaveBalanceTable', key: 'colFullEntitlement', align: 'right' },
  { id: 'taken', ns: 'me.leaveBalanceTable', key: 'colTaken', align: 'right' },
  { id: 'pending', ns: 'leaveDetails', key: 'col.pending', align: 'right' },
  { id: 'available', ns: LEAVE_FIGURE_NS, key: LEAVE_FIGURE_LABEL_KEY.available, align: 'right' },
  { id: 'action', ns: 'leave', key: 'colAction', align: 'left' },
] as const;

/**
 * The four figures of a row on screen. HR's table and the file report the days of a leave type that uses another type's
 * balance under Share, beside a Taken of 0.00. This table has no Share column, so here Taken and Pending ARE those days:
 * a day that was taken never reads 0.00. A figure hidden from employees stays null.
 */
export function leaveDetailsScreenFigures(row: SelfBalanceRow) {
  const borrower = isPoolBorrower(row);
  return {
    fullEntitlement: row.fullEntitlement,
    taken: borrower ? row.share : row.taken,
    pending: borrower ? row.pendingShare : row.pending,
    available: row.available,
  };
}

/** The columns of the file that the table does not have and no line of the working prints: always under Other figures. */
const OTHER_FIGURES = ['balance', 'overutilized', 'share', 'pendingShare'] as const;
/** The columns that are lines of the working. */
const WORKED_FIGURES = ['ytdEntitled', 'broughtForward', 'adjustment', 'forfeitedBf'] as const;
export type OtherFigure = (typeof OTHER_FIGURES)[number] | (typeof WORKED_FIGURES)[number];

/**
 * View Details, Other figures: every figure of the file that is not on screen somewhere else, so that each of the sixteen
 * columns always has a place. Without the working that is its four lines as well. With it, a line that prints another number
 * than the column is still listed: the lines give Brought Forward and Forfeited exactly as the balance holds them, the columns
 * what is left of them after the limit on carrying forward. (Earned to Date says under its line what it is rounded to.)
 */
export function leaveDetailsOtherFigures(row: SelfBalanceRow, worked: boolean): { key: OtherFigure; days: number | null }[] {
  const lines = row.breakdown && worked
    ? { ytdEntitled: row.ytdEntitled, broughtForward: row.breakdown.broughtForward, adjustment: row.breakdown.adjustments, forfeitedBf: row.breakdown.forfeitedThisCycle }
    : null;
  return [...OTHER_FIGURES, ...WORKED_FIGURES.filter((key) => !lines || formatDays(lines[key]) !== formatDays(row[key]))].map((key) => ({ key, days: row[key] }));
}

/** The figure columns, in order — the cells a row prints through `formatDays`. */
export const LEAVE_DETAILS_FIGURES = [
  'fullEntitlement',
  'ytdEntitled',
  'broughtForward',
  'taken',
  'pending',
  'adjustment',
  'share',
  'pendingShare',
  'overutilized',
  'forfeitedBf',
  'balance',
  'available',
] as const satisfies readonly (LeaveDetailsColumnId & keyof SelfBalanceRow)[];

const first = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : undefined;

/**
 * The As-at date: HR's rule (`YYYY-MM-DD`, else today on the Kuala Lumpur clock) made one step stricter — the
 * string must also be a real calendar day, so `2026-02-30` falls back to today instead of reaching Postgres.
 * Page and export call this one function, so a download link can never resolve to another date.
 */
export function leaveDetailsAsOf(raw: unknown, today: string = todayInKualaLumpur()): string {
  const v = first(raw);
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return today;
  const t = Date.parse(`${v}T00:00:00Z`);
  // Postgres has no year 0 and JS round-trips it, so bound the year to what a leave record can hold.
  const year = Number(v.slice(0, 4));
  return year >= 1900 && year <= 2999 && Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : today;
}

/** The leave-code search: trimmed, at most 40 characters, absent when empty. */
export function leaveDetailsQuery(raw: unknown): string | undefined {
  const v = first(raw)?.trim();
  return v ? v.slice(0, 40) : undefined;
}

export type LeaveDetailsMe = NonNullable<Awaited<ReturnType<typeof myEmployment>>>;

export type LeaveDetailsData = {
  /** The signed-in person's own active employment; null ⇒ this login is linked to no employee. */
  me: LeaveDetailsMe | null;
  asOf: string;
  q: string | undefined;
  rows: SelfBalanceRow[];
};

/**
 * Load the page (or the file). `input` is the address's query string as an object; ONLY `asOf` and `q` are
 * read from it. Any other key — `emp`, `employmentId`, `personId`, `code` — is ignored by construction, not
 * by a check that could be forgotten.
 */
export async function loadLeaveDetails(
  session: SessionContext,
  input: Record<string, unknown>,
  locale: string,
): Promise<LeaveDetailsData> {
  const asOf = leaveDetailsAsOf(input.asOf);
  const q = leaveDetailsQuery(input.q);
  const me = await myEmployment(session);
  if (!me) return { me: null, asOf, q, rows: [] };
  const rows = await employeeBalanceRows(session, me.employmentId, asOf, locale, { q }, { audience: 'self' });
  return { me, asOf, q, rows };
}

/** The download's address for the view on screen: the date and the search, and nothing that names a person. */
export function leaveDetailsExportHref(asOf: string, q: string | undefined): string {
  const p = new URLSearchParams({ asOf });
  if (q) p.set('q', q);
  return `/leave/details/export?${p.toString()}`;
}

/** This page's own address: the date (left out for today, so a saved link stays current), the search and the open panel. */
export function leaveDetailsHref(p: { asOf: string; today: string; q: string | undefined; type?: string; show?: number }): string {
  const params = new URLSearchParams();
  if (p.asOf !== p.today) params.set('asOf', p.asOf);
  if (p.q) params.set('q', p.q);
  if (p.type) params.set('type', p.type);
  if (p.show) params.set('show', String(p.show));
  const qs = params.toString();
  return qs ? `/leave/details?${qs}` : '/leave/details';
}

/** `LeaveDetails_<EmployeeNo>_<AsAtDate>`, ASCII-safe: the code is the session's own, never a parameter. */
export function leaveDetailsFilename(employeeCode: string | null | undefined, asOf: string): string {
  const code = (employeeCode ?? '').replace(/[^A-Za-z0-9_-]/g, '') || 'employee';
  return `LeaveDetails_${code}_${asOf}`;
}

// ── 6c8fb705 · THE PAGE, WITH ITS LEAVE YEARS AND THE OPEN PANEL ─────────────────────────────────────────

/** A row of the page: HR's row, and what the page says around it. */
export type LeaveDetailsRow = SelfBalanceRow & {
  period: LeaveCyclePeriod | null;
  /** Approved leave of this type that starts after the date: days not in Taken and not off Available yet. */
  bookedAfter: number;
};

export type LeaveDetailsPanel = {
  row: LeaveDetailsRow;
  /** Null when a figure of this row is hidden from employees (or none was worked out): the records would tell it. */
  records: OwnLeaveRecords | null;
  /** Replacement Leave only. */
  replacement: OwnReplacementDetails | null;
  /** How the figures add up to Available. Null for leave given per event and for a type using another type's balance. */
  line: BalanceLine | null;
  /** Records listed at most, per list. */
  shown: number;
};

export type LeaveDetailsScreen = Omit<LeaveDetailsData, 'rows'> & {
  rows: LeaveDetailsRow[];
  today: string;
  /** The leave years the person can look back to, this year first. */
  years: number[];
  panel: LeaveDetailsPanel | null;
};

const FIGURES_OF_A_LEAVE_YEAR = ['fullEntitlement', 'ytdEntitled', 'broughtForward', 'balance'] as const;

/**
 * Leave given per event has no yearly allowance: the days are given when an event is approved and used by it, so it holds
 * 0.00, which reads as "none left", and an application waiting for approval reads as overdrawn. Those are shown as not
 * applicable. A type that does hold a balance shows every figure.
 */
function withoutEventZeros(row: SelfBalanceRow, facts: OwnLeaveTypeFacts | undefined): SelfBalanceRow {
  if (!facts?.event) return row;
  const shown = { ...row };
  if (row.balance === 0) shown.available = shown.overutilized = null;
  for (const key of FIGURES_OF_A_LEAVE_YEAR) if (row[key] === 0) shown[key] = null;
  return shown;
}

/**
 * Load the page. The figures are `loadLeaveDetails`'s own (the same row builder, reader and date, so the page, the file and
 * HR's screen agree), read here in one transaction with what the page says around them: the leave period of each type, the
 * leave booked after the date, the leave years to choose from, and the records behind the one row whose panel is open.
 *
 * `input` is the address. `asOf` and `q` as before; `type` opens a panel only when it is one of the rows just listed;
 * `show` is how many records its lists hold. Nothing else is read. A row with a figure hidden from employees opens too, but
 * with its own visible figures only: no working, no sum and no records, and none of them is read.
 */
export async function loadLeaveDetailsScreen(session: SessionContext, input: Record<string, unknown>, locale: string): Promise<LeaveDetailsScreen> {
  const today = todayInKualaLumpur();
  const asOf = leaveDetailsAsOf(input.asOf, today);
  const q = leaveDetailsQuery(input.q);
  const none = { me: null, asOf, q, today, rows: [], years: [Number(today.slice(0, 4))], panel: null };
  const me = await myEmployment(session);
  if (!me) return none;
  return withTenant(session, async (tx) => {
    let typeIds: string[] = [];
    const listed = await employeeBalanceRows(session, me.employmentId, asOf, locale, { q }, { audience: 'self', tx, onTypesRead: (ids) => { typeIds = ids; } });
    // The period of a type that uses another type's balance is that balance's: its figures are.
    const storyOf = (row: SelfBalanceRow) => (isPoolBorrower(row) ? row.sharedBalance!.sourceLeaveTypeId : row.leaveTypeId);
    const facts = await ownLeaveTypeFactsTx(tx, session, me.employmentId, [...typeIds, ...listed.map(storyOf)]);
    const years = await offeredLeaveYears(session, me.employmentId, today, me.hiredOn, new Map(typeIds.map((id) => [id, facts.get(id)?.cycle])), tx);
    // For an earlier date the look ahead stops at the end of that leave year: later years have rows of their own.
    const bookedUntil = (row: SelfBalanceRow) => (asOf < today ? row.cycleEnd : null);
    const booked = await ownLeaveBookedAfterTx(tx, session, me.employmentId, asOf, listed.filter((r) => r.taken != null).map((r) => ({ leaveTypeId: r.leaveTypeId, until: bookedUntil(r) })));
    const rows = listed.map((r): LeaveDetailsRow => ({
      ...withoutEventZeros(r, facts.get(storyOf(r))),
      period: leaveCyclePeriod({ cycleStart: r.cycleStart, cycleEnd: r.cycleEnd, hiredOn: me.hiredOn, event: facts.get(storyOf(r))?.event ?? null }),
      bookedAfter: booked.get(r.leaveTypeId) ?? 0,
    }));

    const wanted = first(input.type);
    const index = listed.findIndex((r) => r.leaveTypeId === wanted);
    if (index < 0) return { me, asOf, q, today, rows, years, panel: null };
    const figures = listed[index], borrower = isPoolBorrower(figures), shown = leaveRecordsShown(input.show);
    if (figures.breakdown == null) return { me, asOf, q, today, rows, years, panel: { row: rows[index], records: null, replacement: null, line: null, shown } };
    const sharedWith = borrower ? [] : (figures.sharedBalance?.contributions ?? []).map((c) => c.leaveTypeId).filter((id) => id !== figures.leaveTypeId);
    const records = await ownLeaveRecordsTx(tx, session, me.employmentId, { leaveTypeId: figures.leaveTypeId, sharedWith, asOf, bookedUntil: bookedUntil(figures), limit: shown });
    const isReplacement = !borrower && facts.get(figures.leaveTypeId)?.replacement === true;
    const replacement = isReplacement ? await ownReplacementDetailsTx(tx, session, me.employmentId, { leaveTypeId: figures.leaveTypeId, asOf, today }) : null;
    const line = borrower || rows[index].period?.kind === 'event' ? null : balanceLineOf(figures, records, replacement);
    if (line && line.unexplained !== 0) {
      console.error('leave details: a balance is not fully explained', { employmentId: me.employmentId, leaveTypeId: figures.leaveTypeId, asOf, unexplained: line.unexplained });
    }
    return { me, asOf, q, today, rows, years, panel: { row: rows[index], records, replacement, line, shown } };
  });
}

/** Every figure is on the row here: a type that hides one from employees has no breakdown (`selfView`) and never gets this far. */
function balanceLineOf(row: SelfBalanceRow, records: OwnLeaveRecords, replacement: OwnReplacementDetails | null): BalanceLine {
  const bd = row.breakdown!, n = (v: number | null) => v ?? 0;
  const rest = { pending: n(row.pending), pendingShare: n(row.pendingShare), available: n(row.available) };
  if (replacement) return replacementBalanceLine(replacement.totals, rest);
  return leaveBalanceLine({
    ytdEntitled: n(row.ytdEntitled), broughtForward: n(row.broughtForward), adjustment: n(row.adjustment), taken: n(row.taken), share: n(row.share), ...rest,
    unpaidDays: records.unpaidDays, withoutBalanceDays: records.withoutBalanceDays,
    exact: { broughtForward: bd.broughtForward, currentYearEntitlement: bd.currentYearEntitlement, takenThisCycle: bd.takenThisCycle, forfeitedThisCycle: bd.forfeitedThisCycle },
  });
}
