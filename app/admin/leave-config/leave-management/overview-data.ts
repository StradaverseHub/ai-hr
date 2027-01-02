import type { SessionContext, Tx } from '@/db/client';
import { isReplacementLeaveType } from '@/core/ess-view';
import { readOwnLeaveInputsTx } from '@/core/own-leave-inputs';
import { leaveBalancesTx } from '@/core/read';
import { leaveYearCycleBack, offeredLeaveYears, resolveSelectedLeaveYear } from '@/core/my-leave';
import type { InquiryQuery } from '@/lib/leave-inquiry-query';
import { OvertimeClaimUnavailableError } from '@/lib/overtime-claim';
import { balanceStoryTypeId, isPoolBorrower } from '@/lib/shared-leave-balance';
import {
  leaveManagementDetailRecordsTx,
  leaveManagementYearInputsTx,
  replacementRequestAvailability,
  verifiedInquirySelectionTx,
  type LeaveInquiryContext,
  type LeaveManagementDetailRecords,
} from '@/packs/leave/service';
import { employeeBalanceRows, hasAnyFigure, type EmployeeBalanceRow } from '@/app/leave/balance-rows/rows';

/** One overview row: Employee Balances' own row, plus the date its figures stand at and (639fc85c) the two facts that decide,
 *  with its status, whether the leave type is this employee's own (`applicableOverview`, lib/leave-entitlement-overview.ts). */
export type LeaveEntitlementOverviewRow = EmployeeBalanceRow & {
  asOf: string;
  /** The leave year of the type, or of the one whose balance it uses, is "per event": no entitlement table gives its days. */
  perEvent: boolean;
  /** Anything but 0.00 is recorded under this leave type (`hasAnyFigure`, the rule of the employee's own Leave Details). */
  recorded: boolean;
};

/** A leave type that uses another one's balance prints that balance's brought forward, adjustment and availability; the days
 *  recorded under its own name are only those it used or asked for. */
const recordedFor = (r: EmployeeBalanceRow) =>
  hasAnyFigure(isPoolBorrower(r) ? { ...r, broughtForward: 0, adjustment: 0, overutilized: 0, forfeitedBf: 0, balance: 0, available: 0 } : r);

export type LeaveEntitlementOverview = {
  employmentId: string;
  currentYear: number;
  selectedYear: number;
  /** The Leave Year selector's choices: the current year, then earlier years with records. Never a future year. */
  years: number[];
  /** Today for the current year; otherwise the 31 December of the selected year (each type's own cycle end on its row). */
  asOf: string;
  rows: LeaveEntitlementOverviewRow[];
  /** Leave types this employee is not eligible for that still have days recorded: counted in a line, not listed. */
  ineligibleWithDays: number;
  /** 6da9ffc4 — the same leave types (that line names them), each with its balance (0c66303a), from the same balance read. */
  ineligibleTypes: { name: string; balance: number }[];
};

/** The leave-type list the year rule reads, from either read: a balance row or a full overview row. */
type TypeRow = Parameters<typeof balanceStoryTypeId>[0];

/**
 * faec69d3 — LEAVE ENTITLEMENT OVERVIEW: one leave year's figures for the selected employee, one row per leave type
 * that applies to them.
 *
 * NO NEW CALCULATION. Every figure is Employee Balances' row (`employeeBalanceRows`, the same builder its screen and
 * export use, which reads the calculation My Leave reads), asked for with HR's flags except one: `includeIneligible:
 * false`, so a type the employee is not eligible for gets no row. Hidden-from-self-service and archived types stay,
 * exactly as on Employee Balances. The ineligible types that still hold days are COUNTED from one more balance read
 * of the same employee and date, for the line under the table: nothing is hidden silently.
 *
 * THE YEAR is My Leave's: `offeredLeaveYears` (the current year plus earlier years with ledger rows, per type's own
 * cycle, never a future year), `resolveSelectedLeaveYear` (anything else is the current year) and
 * `leaveYearCycleBack` (N years back = N cycles back for each type). The current year reads as of today, as
 * Employee Balances does; a past year reads each type at the end of its own leave year — 31 December for a calendar
 * type, the day before the anniversary for an anniversary type. An employee has at most those TWO cycles (every
 * anniversary type runs on the same join date), so a past year is at most two reads, written out, never a loop.
 *
 * Inside the Leave Inquiry snapshot only (`tx`), after `verifiedInquirySelectionTx`: the same employee, companies
 * and refusal as the header and as Employee Balances.
 *
 * 0c66303a — THE EMPLOYEE'S LEAVE ROWS ARE READ ONCE, in one statement (core/own-leave-inputs.ts, as My Leave reads them), and
 * both balance reads, the year inputs and the years are answered from them, figure for figure what each read by itself. So is
 * `hasReplacementLeave`: whether the customer has an active Replacement Leave type at all.
 *
 * ⚠️ 639fc85c — EVERY ROW COMES BACK, also those of leave types no entitlement table gives this employee. The page lists only
 * the employee's own (`applicableOverview`) and counts the ones it leaves out.
 */
export async function leaveEntitlementOverviewTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  opts: { today: string; rawYear: string | undefined; locale: string },
): Promise<LeaveEntitlementOverview & { hasReplacementLeave: boolean }> {
  const { today, rawYear, locale } = opts;
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  const employmentId = selection.employmentId;
  const inputs = await readOwnLeaveInputsTx(tx, employmentId, today);
  const currentYear = Number(today.slice(0, 4));
  const hrRows = (asOf: string, requestedTypeIds?: string[]) =>
    employeeBalanceRows(ctx, employmentId, asOf, locale, {}, { tx, inputs, includeIneligible: false, ...(requestedTypeIds ? { requestedTypeIds } : {}) });

  // An absent, malformed or current-year choice IS the current year before anything is read (My Leave's
  // `leaveYearAsOfWithoutReading`), so the common case reads its rows once, as of today.
  const currentUnread = rawYear == null || !/^\d{4}$/.test(rawYear) || Number(rawYear) === currentYear;
  let todayRows: EmployeeBalanceRow[] | null = currentUnread ? await hrRows(today) : null;
  const typeRows: TypeRow[] = todayRows
    ?? (await leaveBalancesTx(tx, ctx, employmentId, locale, { includeHidden: true, includeArchived: true, includeIneligible: false, asOf: today }, inputs));

  const storyIds = [...new Set(typeRows.map((r) => balanceStoryTypeId(r)))];
  const { hiredOn, cycleByType, perEventTypeIds } = await leaveManagementYearInputsTx(tx, selection, storyIds, inputs);
  const years = hiredOn && storyIds.length > 0 ? await offeredLeaveYears(ctx, employmentId, today, hiredOn, cycleByType, tx, inputs) : [currentYear];
  const selectedYear = resolveSelectedLeaveYear(rawYear, years, currentYear);

  let rows: LeaveEntitlementOverviewRow[];
  let asOf: string;
  const dated = (r: EmployeeBalanceRow, at: string): LeaveEntitlementOverviewRow =>
    ({ ...r, asOf: at, perEvent: perEventTypeIds.has(balanceStoryTypeId(r)), recorded: recordedFor(r) });
  if (selectedYear === currentYear) {
    todayRows ??= await hrRows(today);
    asOf = today;
    rows = todayRows.map((r) => dated(r, today));
  } else {
    asOf = `${selectedYear}-12-31`;
    // Each type's own leave year for this choice; a leave year that ended before the employee joined is not theirs.
    const back = currentYear - selectedYear;
    const plans = typeRows.flatMap((r) => {
      const { cycleEnd } = leaveYearCycleBack(hiredOn!, today, cycleByType.get(balanceStoryTypeId(r)), back);
      return cycleEnd < hiredOn! ? [] : [{ leaveTypeId: r.leaveTypeId, cycleEnd }];
    });
    const calendarIds = plans.filter((p) => p.cycleEnd === asOf).map((p) => p.leaveTypeId);
    const anniversary = plans.filter((p) => p.cycleEnd !== asOf);
    const anniversaryEnd = anniversary[0]?.cycleEnd ?? null;
    const calendarRows = calendarIds.length > 0 ? await hrRows(asOf, calendarIds) : [];
    const anniversaryRows = anniversaryEnd ? await hrRows(anniversaryEnd, anniversary.map((p) => p.leaveTypeId)) : [];
    // Merged in Employee Balances' own default order (A→Z by leave code, else name), as the current year arrives.
    rows = [
      ...calendarRows.map((r) => dated(r, asOf)),
      ...anniversaryRows.map((r) => dated(r, anniversaryEnd!)),
    ].sort((a, b) => (a.code || a.leaveType).localeCompare(b.code || b.leaveType, locale, { sensitivity: 'base' }));
  }

  // The ineligible types: same employee, same date, every flag HR's screen uses — minus the ones listed above.
  const listed = new Set(typeRows.map((r) => r.leaveTypeId));
  const everyType = await leaveBalancesTx(tx, ctx, employmentId, locale, { includeHidden: true, includeArchived: true, includeIneligible: true, asOf }, inputs);
  const ineligible = everyType.filter(
    (b) => !listed.has(b.leaveTypeId) && [b.balance, b.taken, b.pending, b.accrued].some((v) => Number(v) !== 0),
  );
  const ineligibleWithDays = ineligible.length;
  const ineligibleTypes = ineligible.map((b) => ({ name: b.leaveType, balance: Number(b.balance) }));

  const hasReplacementLeave = inputs.types.some((type) => type.archivedAt === null && isReplacementLeaveType(type));
  return { employmentId, currentYear, selectedYear, years, asOf, rows, ineligibleWithDays, ineligibleTypes, hasReplacementLeave };
}

/**
 * 0c66303a — whether this employee may ask for Replacement Leave today, and why not: what the notice over the table says to HR (it stood on
 * Employee Balances). The answer is the one the employee's own screen gets, from the same service. It is for the employee whose
 * overview has just been read, whom that read admitted. In a savepoint: the database refuses to say which overtime
 * template applies to somebody it may not be asked about, and that answer is "could not be checked" and not a page that fails.
 */
export async function replacementAvailabilityTx(tx: Tx, ctx: SessionContext, { employmentId }: Pick<LeaveEntitlementOverview, 'employmentId'>, today: string): ReturnType<typeof replacementRequestAvailability> {
  try {
    return await tx.transaction((savepoint) => replacementRequestAvailability(ctx, employmentId, today, savepoint));
  } catch (error) {
    if (error instanceof OvertimeClaimUnavailableError) return { allowed: false, reason: 'not_claimable' };
    throw error;
  }
}

export type LeaveEntitlementDetails =
  /** `?type=` names a leave type that has no row this year (or none at all): the section closes, with a note. */
  | { open: false; closedNote: boolean }
  | {
      open: true;
      row: LeaveEntitlementOverviewRow;
      /** The records behind the figures; null when their read failed (that section shows an error with Retry). */
      records: LeaveManagementDetailRecords | null;
    };

/**
 * e69ea031 — THE DETAILS SECTION for one overview row (`?type=<leaveTypeId>`). Every figure is the overview row's own
 * (its breakdown, derivation and HR explanation: no second breakdown read); the one supporting read adds who and when
 * behind the adjustments, the applications behind Leave Taken and the entitlement table's effective date.
 *
 * The supporting read runs in a SAVEPOINT of the page's snapshot (leaveManagementDetailRecordsTx), so if it fails
 * only its sections say so (with Retry) while the overview and the figures stay on screen.
 *
 * A `?type=` that is not a row of this year's overview (another year's type, an ineligible type, a malformed value)
 * opens nothing: the section closes with a short note, never a figure for a type that does not apply.
 */
export async function leaveEntitlementDetailsTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  overview: LeaveEntitlementOverview,
  rawType: string | undefined,
): Promise<LeaveEntitlementDetails | null> {
  if (!rawType) return null;
  const row = overview.rows.find((r) => r.leaveTypeId === rawType && r.breakdown != null && r.cycleStart != null);
  if (!row) return { open: false, closedNote: true };
  const records = await leaveManagementDetailRecordsTx(tx, ctx, scope, query, {
    leaveTypeId: row.leaveTypeId,
    storyTypeId: row.breakdown!.leaveTypeId,
    cycleStart: row.cycleStart!,
    asOf: row.asOf,
    tableName: row.breakdown!.derivation?.entitlement.tableName ?? row.entitlementTemplateName,
  });
  return { open: true, row, records };
}
