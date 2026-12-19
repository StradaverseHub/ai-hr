import type { SessionContext, Tx } from '@/db/client';
import { parseInquiryQuery, type InquiryQuery } from '@/lib/leave-inquiry-query';
import { parseKeysetPageQuery, type KeysetPageQuery } from '@/lib/pagination';
import { parseReportingPeriod, wholeCalendarYear, type ReportingPeriod, type ReportingPeriodResult } from '@/lib/reporting-period';
import {
  leaveManagementAdjustmentBalanceTx,
  leaveManagementAdjustmentsTx,
  leaveManagementHistoryDetailsTx,
  leaveManagementHistoryTx,
  leaveManagementTakenTx,
  reconcileLeaveTaken,
  summariseLeaveTaken,
  LEAVE_TAKEN_REQUEST_LIMIT,
  type LeaveAdjustmentHistoryRow,
  type LeaveHistoryDetails,
  type LeaveHistoryPage,
  type LeaveInquiryContext,
  type LeaveTakenReconciliation,
  type LeaveTakenSummary,
} from '@/packs/leave/service';
import { leaveEntitlementOverviewTx } from './overview-data';

type SearchParams = Record<string, string | string[] | undefined>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (sp: SearchParams, key: string) => (typeof sp[key] === 'string' && sp[key] ? (sp[key] as string).trim() || undefined : undefined);
const ids = (sp: SearchParams, key: string) => {
  const raw = sp[key];
  return (raw == null ? [] : Array.isArray(raw) ? raw : [raw]).filter((v) => uuid.test(v));
};

/** The history tab's date basis: Application date (the default) or Leave date. Only one applies at a time. */
export type HistoryBasis = 'applied' | 'leave';

export type HistoryTabData = {
  kind: 'history';
  period: ReportingPeriod;
  basis: HistoryBasis;
  records: InquiryQuery;
  keyset: KeysetPageQuery;
  page: LeaveHistoryPage;
  open: { requestId: string; details: LeaveHistoryDetails | null } | null;
};
export type TakenTabData = {
  kind: 'taken';
  period: ReportingPeriod;
  filters: { typeIds: string[]; balanceTypeIds: string[]; q: string | undefined };
  summary: LeaveTakenSummary;
  more: boolean;
  limit: number;
  /** Only when the period is exactly one calendar year: why Leave Entitlement's Leave Taken differs, by leave type. */
  reconciliation: { year: number; rows: LeaveTakenReconciliation[] } | null;
};
export type AdjustmentsTabData = {
  kind: 'adjustments';
  period: ReportingPeriod;
  filters: { typeIds: string[] };
  rows: LeaveAdjustmentHistoryRow[];
  types: { leaveTypeId: string; leaveType: string }[];
  more: boolean;
  open: { ledgerId: string; balance: Awaited<ReturnType<typeof leaveManagementAdjustmentBalanceTx>> } | null;
};
export type PeriodRefused = { kind: 'refused'; result: Extract<ReportingPeriodResult, { ok: false }> };
export type ReportTabData = HistoryTabData | TakenTabData | AdjustmentsTabData | PeriodRefused;

/**
 * a8ccc5ab — what the open report tab (Leave Taken, Leave History or Adjustment History) needs, read inside the page's
 * one Leave Inquiry snapshot for the admitted employee, and only for the open tab. The period comes first: a refused
 * period (an incomplete or reversed Custom range) reads nothing and shows no figure. Malformed filters refuse with the
 * inquiry contract's own error (InquiryQueryError), never broaden.
 */
export async function readReportTabTx(
  tx: Tx,
  session: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  opts: { tab: 'taken' | 'history' | 'adjustments'; sp: SearchParams; today: string; locale: string },
): Promise<ReportTabData> {
  const { tab, sp, today, locale } = opts;
  const parsed = parseReportingPeriod({ period: sp.period, from: sp.from, to: sp.to }, today);
  if (!parsed.ok) return { kind: 'refused', result: parsed };
  const period = parsed.period;
  const employmentId = query.emp!;

  if (tab === 'history') {
    const basis: HistoryBasis = one(sp, 'basis') === 'leave' ? 'leave' : 'applied';
    const records = parseInquiryQuery({
      emp: employmentId, from: period.from, to: period.to, dateMode: basis === 'applied' ? 'applied' : 'leave',
      type: sp.type, status: sp.status, q: sp.q, sort: 'applied', dir: 'desc', size: one(sp, 'size') ?? '50',
    }, 'records');
    const keyset = parseKeysetPageQuery({ page: one(sp, 'page'), size: one(sp, 'size'), after: one(sp, 'after'), before: one(sp, 'before'), last: one(sp, 'last'), count: one(sp, 'count') });
    const page = await leaveManagementHistoryTx(tx, session, scope, query, { records, page: keyset });
    const openId = one(sp, 'open');
    const open = openId && uuid.test(openId)
      ? { requestId: openId, details: await leaveManagementHistoryDetailsTx(tx, session, scope, query, openId) }
      : null;
    return { kind: 'history', period, basis, records, keyset, page, open };
  }

  if (tab === 'taken') {
    const filters = { typeIds: ids(sp, 'type'), balanceTypeIds: ids(sp, 'from_balance'), q: one(sp, 'q')?.slice(0, 200) };
    const { sources, more } = await leaveManagementTakenTx(tx, session, scope, query, period);
    const summary = summariseLeaveTaken(sources, { from: period.from, to: period.to, today, ...filters });
    let reconciliation: TakenTabData['reconciliation'] = null;
    const year = wholeCalendarYear(period);
    if (year != null && !more && year <= Number(today.slice(0, 4))) {
      const overview = await leaveEntitlementOverviewTx(tx, session, scope, query, { today, rawYear: String(year), locale });
      if (overview.selectedYear === year) {
        const figures = overview.rows
          .filter((r) => r.sharedBalance == null && r.taken != null && r.cycleStart != null)
          .map((r) => ({ leaveTypeId: r.leaveTypeId, leaveType: r.leaveType, taken: Number(r.taken), cycleStart: r.cycleStart!, asOf: r.asOf }));
        const rows = reconcileLeaveTaken(sources, year, today, figures)
          .filter((r) => !filters.typeIds.length || filters.typeIds.includes(r.leaveTypeId));
        reconciliation = { year, rows };
      }
    }
    return { kind: 'taken', period, filters, summary, more, limit: LEAVE_TAKEN_REQUEST_LIMIT, reconciliation };
  }

  const filters = { typeIds: ids(sp, 'type') };
  const read = await leaveManagementAdjustmentsTx(tx, session, scope, query, period);
  const types = [...new Map(read.rows.map((r) => [r.leaveTypeId, { leaveTypeId: r.leaveTypeId, leaveType: r.leaveType }])).values()]
    .sort((a, b) => a.leaveType.localeCompare(b.leaveType));
  const rows = read.rows.filter((r) => !filters.typeIds.length || filters.typeIds.includes(r.leaveTypeId));
  const openId = one(sp, 'open');
  const open = openId && uuid.test(openId) && rows.some((r) => r.ledgerId === openId)
    ? { ledgerId: openId, balance: await leaveManagementAdjustmentBalanceTx(tx, session, scope, query, openId, locale) }
    : null;
  return { kind: 'adjustments', period, filters, rows, types, more: read.more, open };
}
