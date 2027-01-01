/**
 * The admin assistant's Year-End reads: the pages and files of a Year-End this reader can open, as index rows.
 * Each row is listed on the SAME check its page or download asks, and the page checks again when opened. No row
 * carries a figure, a result or a name.
 */
import type { SessionContext, Tx } from '../../../db/client';
import { loadAccess } from './access-store';
import { adminPageHref } from './admin-sections';
import type { PerformanceAdminIndexItem } from './admin-report-model';
import { loadKpiAdminAccess } from './kpi-admin-access';
import { latePassTicks } from './late-pass-screen';
import type { Policy } from './model';
import { reportReaderTx } from './report-access-service';
import { reportAllowed, reportKeys, reportRegistry } from './report-registry';

export async function yearendAdminItemsTx(tx: Tx, ctx: SessionContext, cycleId: string, policy: Policy, listed: ReadonlySet<string>): Promise<PerformanceAdminIndexItem[]> {
  if (policy.kind !== 'year_end') return [];
  const access = await loadAccess(tx, ctx), reader = await reportReaderTx(tx, ctx, cycleId), kpi = await loadKpiAdminAccess(tx, ctx, cycleId);
  const cycleAdmin = reader.ticks.has('cycle_admin'), calibration = policy.modules.calibration !== false && !!(policy.modules.pm || policy.modules.tm);
  const base = `/performance/${cycleId}`, items: PerformanceAdminIndexItem[] = [];
  const page = (open: boolean, label: string, href: string, description?: string) => {
    if (open) items.push({ kind: 'page', label, path: 'Performance › Year-End', href, description });
  };
  page(access.isSuper && calibration, 'Year-End release board', '/performance/yearend/release', 'Release or revoke Year-End results');
  page(access.isSuper && calibration, 'Year-End final bands', '/performance/yearend/final-band', 'Super admin final band');
  page(access.isSuper && calibration, 'Year-End Talent Box', '/performance/yearend/talent-box');
  page(access.isSuper && calibration, 'Who locks on the Talent Box', '/performance/yearend/talent-box/people');
  page(cycleAdmin && calibration && access.admin('calibration.read'), 'Calibration lock status', adminPageHref(cycleId, 'calibration', 'run', 'lockStatus'), 'Locked scopes and who locks them');
  page(cycleAdmin, 'Result release for this cycle', `${base}/release`);
  page(cycleAdmin && latePassTicks(access), 'Late passes and reopening', `${base}/late-passes`, 'Give a late pass or reopen a submitted part');
  page(cycleAdmin && access.isSuper, 'Grade H settings', `${base}/grade-h`);
  page(kpi.mayView && !!policy.modules.pm, 'KPI targets list', `${base}/kpi-targets`);
  page(kpi.mayView && !!policy.modules.pm, 'BU KPIs', `${base}/bu-kpis`);
  page(reportAllowed('leadership-principles', reader), 'Leadership Principle report', `${base}/leadership-principles`);
  page(cycleAdmin, 'Ratings record', `${base}/records`);
  page(cycleAdmin, 'Downloads', `${base}/downloads`);
  for (const key of reportKeys) {
    // The assistant's own report is rebuilt from its query, so it has no link of its own.
    if (key === 'built-by-agent' || !reportAllowed(key, reader)) continue;
    const row = reportRegistry[key], href = row.address(cycleId);
    if (!listed.has(href)) items.push({ kind: 'report', label: row.name, path: 'Performance › Reports › Downloads', href, description: row.holds });
  }
  return items;
}
