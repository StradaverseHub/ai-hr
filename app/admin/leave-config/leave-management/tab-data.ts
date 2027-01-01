import type { SessionContext, Tx } from '@/db/client';
import type { InquiryQuery } from '@/lib/leave-inquiry-query';
import { parseReportingPeriod, type ReportingPeriod, type ReportingPeriodResult } from '@/lib/reporting-period';
import {
  leaveManagementAdjustmentBalanceTx,
  leaveManagementAdjustmentsTx,
  listEntitlementRecalcAudit,
  verifiedInquirySelectionTx,
  type LeaveAdjustmentHistoryRow,
  type LeaveInquiryContext,
} from '@/packs/leave/service';
import { readHistoryTabTx, type HistoryTabData } from './history-data';

type SearchParams = Record<string, string | string[] | undefined>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (sp: SearchParams, key: string) => (typeof sp[key] === 'string' && sp[key] ? (sp[key] as string).trim() || undefined : undefined);
const ids = (sp: SearchParams, key: string) => {
  const raw = sp[key];
  return (raw == null ? [] : Array.isArray(raw) ? raw : [raw]).filter((v) => uuid.test(v));
};

export type AdjustmentsTabData = {
  kind: 'adjustments';
  period: ReportingPeriod;
  filters: { typeIds: string[] };
  rows: LeaveAdjustmentHistoryRow[];
  types: { leaveTypeId: string; leaveType: string }[];
  more: boolean;
  open: { ledgerId: string; balance: Awaited<ReturnType<typeof leaveManagementAdjustmentBalanceTx>> } | null;
  /** 0c66303a — when and why the entitlement was worked out again, of every year: the list that stood on Employee Balances. */
  recalculations: Awaited<ReturnType<typeof listEntitlementRecalcAudit>>;
};
export type PeriodRefused = { kind: 'refused'; result: Extract<ReportingPeriodResult, { ok: false }> };
export type ReportTabData = HistoryTabData | AdjustmentsTabData | PeriodRefused;

/**
 * a8ccc5ab — what the open report tab (Leave History or Adjustment History) needs, read inside the page's one Leave Inquiry
 * snapshot for the admitted employee, and only for the open tab. Leave History shows a year (acb42d8f, ./history-data.ts).
 * Adjustment History shows a period, which comes first: a refused one (an incomplete or reversed Custom range) reads nothing
 * and shows no figure.
 */
export async function readReportTabTx(
  tx: Tx,
  session: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  opts: { tab: 'history' | 'adjustments'; sp: SearchParams; today: string; locale: string },
): Promise<ReportTabData> {
  const { tab, sp, today, locale } = opts;
  if (tab === 'history') return readHistoryTabTx(tx, session, scope, query, { sp, today, locale });

  const parsed = parseReportingPeriod({ period: sp.period, from: sp.from, to: sp.to }, today);
  if (!parsed.ok) return { kind: 'refused', result: parsed };
  const period = parsed.period;
  const filters = { typeIds: ids(sp, 'type') };
  const read = await leaveManagementAdjustmentsTx(tx, session, scope, query, period);
  const types = [...new Map(read.rows.map((r) => [r.leaveTypeId, { leaveTypeId: r.leaveTypeId, leaveType: r.leaveType }])).values()]
    .sort((a, b) => a.leaveType.localeCompare(b.leaveType));
  const rows = read.rows.filter((r) => !filters.typeIds.length || filters.typeIds.includes(r.leaveTypeId));
  const openId = one(sp, 'open');
  const open = openId && uuid.test(openId) && rows.some((r) => r.ledgerId === openId)
    ? { ledgerId: openId, balance: await leaveManagementAdjustmentBalanceTx(tx, session, scope, query, openId, locale) }
    : null;
  const recalculations = await listEntitlementRecalcAudit(session, (await verifiedInquirySelectionTx(tx, session, scope, query)).employmentId, tx);
  return { kind: 'adjustments', period, filters, rows, types, more: read.more, open, recalculations };
}
