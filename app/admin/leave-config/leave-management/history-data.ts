import type { SessionContext, Tx } from '@/db/client';
import { employeeBalanceRows, type EmployeeBalanceRow } from '@/app/leave/employee-balances/rows';
import { leaveYearCycleBack } from '@/core/my-leave';
import {
  applicationDays, approvalHistory, offeredHistoryYears, selectedHistoryYear, takenNote,
  type ApplicationDays, type ApprovalHistory, type TakenInYear, type TakenNote,
} from '@/lib/leave-history-view';
import { parseInquiryQuery, type InquiryQuery } from '@/lib/leave-inquiry-query';
import { parseKeysetPageQuery, type KeysetPageQuery } from '@/lib/pagination';
import {
  leaveManagementApplicationBalanceTx,
  leaveManagementHistoryDetailsTx,
  leaveManagementHistoryTx,
  leaveManagementLeaveYearsTx,
  leaveManagementTakenTx,
  reconcileLeaveTaken,
  summariseLeaveTaken,
  type LeaveHistoryDetails,
  type LeaveHistoryLine,
  type LeaveHistoryPage,
  type LeaveInquiryContext,
  type LeaveTakenSource,
} from '@/packs/leave/service';

type SearchParams = Record<string, string | string[] | undefined>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (sp: SearchParams, key: string) => (typeof sp[key] === 'string' ? (sp[key] as string).trim() || undefined : undefined);

/** Which date a balance is read at: a leave year, and today or that year's last day. */
export type BalancePeriod = { cycleStart: string; cycleEnd: string; asOf: string; ended: boolean };
export type ApplicationBalance = { leaveType: string; unit: 'day' | 'hour' } & (
  /** The read failed: this section offers Retry, the rest of the panel stays. */
  | { kind: 'failed' }
  /** The leave type keeps no balance. */
  | { kind: 'none' }
  /** The leave is in a leave year that has not started. */
  | { kind: 'notStarted'; period: Pick<BalancePeriod, 'cycleStart' | 'cycleEnd'> }
  /** The leave is in a leave year that ended before the employee joined. */
  | { kind: 'beforeJoining' }
  /** The leave type uses another one's balance: whose, and what is available there. */
  | { kind: 'shared'; pool: string; available: number; period: BalancePeriod }
  /** Employee Balances' own row, as Leave Entitlement prints it. */
  | { kind: 'row'; row: EmployeeBalanceRow; period: BalancePeriod;
      /** Approved days after today that Leave Taken already counts. Null when that is not known for this leave year. */
      notYetTaken: number | null }
);

export type HistoryTabData = {
  kind: 'history';
  year: number;
  /** The Year filter's choices, latest first. */
  years: number[];
  currentYear: number;
  /** The one leave type filtered by. Null: all of them. */
  typeId: string | null;
  keyset: KeysetPageQuery;
  page: LeaveHistoryPage;
  /** What was really taken of each line, by its application id. */
  taken: ReadonlyMap<string, TakenNote>;
  /** The application the address names. Null details: it is not this employee's, or it does not exist. */
  open: { requestId: string; details: (LeaveHistoryDetails & { days: ApplicationDays; history: ApprovalHistory; balance: ApplicationBalance }) | null } | null;
};

/**
 * Board acb42d8f — LEAVE HISTORY: one tab for what an employee applied for, what was approved and what was really taken, one
 * calendar year at a time by the date of the leave (D1). Read inside the page's one Leave Inquiry snapshot for the admitted
 * employee, each read after its own selection check:
 *
 *  - the years with leave (one statement), then the list of the chosen year with Employee Leave Record's own reader;
 *  - one Leave Taken read for that year. What each line says was taken is that read's figure (summariseLeaveTaken), never a
 *    second calculation;
 *  - only when an application is open: its record, its days (the same figures over its own dates) and one balance. When an
 *    approved part of it has no day in the chosen year, that read is asked once more, for the application's own dates.
 *
 * So the number of statements does not grow with the lines, and no balance is read while the panel is closed.
 *
 * THE ADDRESS: `year`, `type`, the page and `open`. A year that is not offered, or not a year, is the current one. A link
 * from before (`period`, `from`, `to`) opens the year its period starts in; its date basis, status and search are ignored (D2).
 * The Leave Type box holds one leave type or all of them, and so does the list: several in an address are all of them.
 */
export async function readHistoryTabTx(
  tx: Tx,
  session: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  opts: { sp: SearchParams; today: string; locale: string },
): Promise<HistoryTabData> {
  const { sp, today, locale } = opts;
  const currentYear = Number(today.slice(0, 4));
  const years = offeredHistoryYears(await leaveManagementLeaveYearsTx(tx, session, scope, query), currentYear);
  const year = selectedHistoryYear(sp, years, today);
  const period = { from: `${year}-01-01`, to: `${year}-12-31` };
  // A form sent without a choice has an empty value. A leave type that is not an id refuses, as everywhere in Leave Inquiry.
  const asked = parseInquiryQuery({ emp: query.emp, ...period, dateMode: 'leave', type: [sp.type].flat().filter((v): v is string => Boolean(v?.trim())), sort: 'applied', dir: 'desc' }, 'records');
  const typeId = asked.typeIds.length === 1 ? asked.typeIds[0] : null;
  const records: InquiryQuery = { ...asked, typeIds: typeId === null ? [] : [typeId] };
  const keyset = parseKeysetPageQuery({ page: one(sp, 'page'), after: one(sp, 'after'), before: one(sp, 'before') });
  const page = await leaveManagementHistoryTx(tx, session, scope, query, { records, page: keyset });

  const { sources, more } = await leaveManagementTakenTx(tx, session, scope, query, period);
  const inYear: TakenInYear = {
    records: new Map(summariseLeaveTaken(sources, { ...period, today }).records.map((r) => [r.source.requestId, r])),
    read: new Set(sources.map((s) => s.requestId)),
    more,
  };
  const taken = new Map(page.lines.map((line) => [line.requestId, takenNote(line.members, inYear, year)]));

  const openId = one(sp, 'open');
  let open: HistoryTabData['open'] = null;
  if (openId && uuid.test(openId)) {
    const details = await leaveManagementHistoryDetailsTx(tx, session, scope, query, openId);
    if (!details) open = { requestId: openId, details: null };
    else {
      const parts = new Set(details.parts.map((p) => p.requestId)), dates = { from: details.line.startDate, to: details.line.endDate };
      // A whole read of the year still lacks an approved part that has no day in it: leave over the end of a year with the days
      // between its parts cancelled, or an address that opens an application of another year. A read that was cut is not repeated.
      const elsewhere = !more && details.parts.some((p) => p.status === 'approved' && !inYear.read.has(p.requestId));
      const read = elsewhere ? await leaveManagementTakenTx(tx, session, scope, query, dates) : { sources, more };
      const own = summariseLeaveTaken(read.sources.filter((s) => parts.has(s.requestId)), { ...dates, today }).records;
      const days = applicationDays(details.parts, own, { read: new Set(read.sources.map((s) => s.requestId)), more: read.more });
      // Always the chosen year's read: the balance compares a whole leave year, not this one application.
      const balance = await applicationBalance(tx, session, scope, query, details.line, { today, locale, year, sources: more ? null : sources });
      open = { requestId: details.line.requestId, details: { ...details, days, history: approvalHistory(details), balance } };
    }
  }
  return { kind: 'history', year, years, currentYear, typeId, keyset, page, taken, open };
}

/**
 * The balance of the open application's leave type, for the leave year that holds its first date (D4): today's for the leave
 * year in force, the last day's for an earlier one, none for one that has not started (D7). The figures are Employee
 * Balances' row, the one Leave Entitlement prints; a leave type that uses another one's balance also reads that one's row,
 * and no more. The leave year is My Leave's and the overview's rule (leaveYearCycleBack), asked for the day the leave starts.
 * `sources`: the chosen year's whole Leave Taken read, or null when it was cut short.
 */
async function applicationBalance(
  tx: Tx,
  session: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  line: LeaveHistoryLine,
  opts: { today: string; locale: string; year: number; sources: readonly LeaveTakenSource[] | null },
): Promise<ApplicationBalance> {
  const { today, locale, year, sources } = opts;
  const { leaveTypeId, leaveType } = line, { unit } = line.members[0];
  const about = { leaveType, unit };
  const read = await leaveManagementApplicationBalanceTx(tx, session, scope, query, leaveTypeId, async (savepoint, inputs): Promise<ApplicationBalance> => {
    if (inputs.noBalance || inputs.hiredOn === null) return { ...about, kind: 'none' };
    const leaveYear = leaveYearCycleBack(inputs.hiredOn, line.startDate, inputs.cycle, 0);
    if (leaveYear.cycleStart > today) return { ...about, kind: 'notStarted', period: leaveYear };
    if (leaveYear.cycleEnd < inputs.hiredOn) return { ...about, kind: 'beforeJoining' };
    const ended = leaveYear.cycleEnd < today;
    const period: BalancePeriod = { ...leaveYear, ended, asOf: ended ? leaveYear.cycleEnd : today };
    const rows = await employeeBalanceRows(inputs.session, inputs.employmentId, period.asOf, locale, {}, {
      tx: savepoint, requestedTypeIds: [...new Set([leaveTypeId, inputs.sourceTypeId])], includeIneligible: true,
    });
    const own = rows.find((r) => r.leaveTypeId === leaveTypeId), pool = rows.find((r) => r.leaveTypeId === inputs.sourceTypeId);
    if (inputs.sourceTypeId !== leaveTypeId) return pool ? { ...about, kind: 'shared', pool: pool.leaveType, available: pool.available, period } : { ...about, kind: 'none' };
    if (!own) return { ...about, kind: 'none' };
    // Leave Taken counts approved leave before its dates have come. How much of it that is, is the Leave Taken rules' own figure.
    const compared = sources && own.taken !== null && own.cycleStart !== null && line.startDate <= `${year}-12-31` && line.endDate >= `${year}-01-01`
      ? reconcileLeaveTaken(sources, year, today, [{ leaveTypeId, leaveType, taken: own.taken, cycleStart: own.cycleStart, asOf: period.asOf }]) : [];
    return { ...about, kind: 'row', row: own, period, notYetTaken: compared[0]?.notYetTaken || null };
  });
  return read ?? { ...about, kind: 'failed' };
}
