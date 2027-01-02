/**
 * Board 0c66303a — the file of leave balances: every employee of HR's companies, one row for each of their leave types, as at the date
 * HR chooses, as CSV or Excel. Leave Management › Export Balances asks for it (../export-balances.tsx) with a date, departments
 * and leave types; `emp`, `q`, `sort` and `dir` are still read, for the address it had on Employee Balances (feedback 20c699f8), which
 * serves this same function.
 *
 * HR administrators only, for the companies they have among those chosen at the top of the screen. Read-only. Rows come from the same
 * two reads and the same mapping as the Leave Entitlement tab (app/leave/balance-rows/rows.ts), so the file and the screen cannot disagree
 * about a figure. Every employee is read together: the number of statements is the same for one employee and for 10,000 rows.
 */
import { getLocale, getTranslations } from 'next-intl/server';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { adminCompanyContextForPage } from '@/lib/scope';
import { getSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz';
import type { ReportData } from '@/lib/report-export';
import { parseInquiryQuery, inquirySearchParams } from '@/lib/leave-inquiry-query';
import { leaveInquirySnapshot } from '@/packs/leave/service';
import { formatDays } from '@/lib/day-format';
import { pooledEntitlementCaption, isPoolBorrower, poolBadges } from '@/lib/shared-leave-balance';
import { ENTITLEMENT_STATUS_LABEL_KEY } from '@/lib/entitlement-status';
import { inquiryBalanceFile } from '@/app/leave/balance-rows/inquiry-data';
import { leaveFileRefusal, leaveFileResponse } from '@/app/leave/leave-file';

export async function GET(req: Request) {
  const session = await getSession();
  if (!isAdmin(session)) return new Response('Forbidden', { status: 403 });
  // The companies of the page: those this login is HR of, never one it only works at.
  const { scopeIds } = await adminCompanyContextForPage(session);

  const sp = new URL(req.url).searchParams;
  try {
  const query = parseInquiryQuery(inquirySearchParams(sp), 'balances');
  const { format, asOf } = query;

  const locale = await getLocale();
  const t = await getTranslations('leave');
  const tInq = await getTranslations('leave.inquiry');
  const tMe = await getTranslations('me.leaveBalanceTable');
  // 7da0a4e7 — this route's standing invariant is that the FILE exports the table that was on screen. A
  // column whose header said one thing here and another there would break it just as surely as a missing
  // column, so the two figures with standardised names resolve through lib/leave-figure-labels.ts, the
  // same dictionary the screen reads.
  const tf = await getTranslations(LEAVE_FIGURE_NS);

  const { rows, selected } = await leaveInquirySnapshot(session, scopeIds, query, async (tx, inquiry) => ({
    rows: await inquiryBalanceFile(session, inquiry, query, locale, tx), selected: inquiry.selected,
  }));

  // 4a1abc4a: the export prints the same digits as the screen it exports, through the same formatter. The
  // placeholder is the ONE difference and it is deliberate — a spreadsheet cell for a figure nobody
  // computed must be EMPTY, not an em dash (which is text a reader could not sum) and not "0.00" (which is
  // a claim). `pending` is non-nullable, so it takes the same call and simply never hits the placeholder.
  const cell = (v: number | null) => formatDays(v, { placeholder: '' });
  /**
   * 2a57a007 — WHERE A SHARED DAY WENT, OR CAME FROM, IN A FILE READ AWAY FROM THE SCREEN.
   *
   * Share and Pending Share are the only two columns in this file whose figure names no counterparty. On
   * screen the pool's row answers that with a badge per contributing leave type and the borrower's row with
   * the "Shares one balance with…" caption under its Leave Code; a spreadsheet has neither a badge nor a
   * sub-cell, so both become a column — which is this route's own header invariant applied to the thing the
   * item added ("the file exports the table that was on screen").
   *
   *   · the POOL's row lists each borrower that moved days in THIS column, as `CODE 1.00`, semicolon
   *     separated — the badges, flattened, with the figure their tooltip carries.
   *   · a BORROWER's row names the pool its days come from, which is what its on-screen caption says.
   *   · a leave type in no pool leaves the cell EMPTY, the same convention `cell()` above uses for a figure
   *     nobody computed: a spreadsheet cell must not assert something the screen does not.
   */
  const shareSource = (r: (typeof rows)[number], which: 'share' | 'pendingShare') => {
    if (!r.sharedBalance) return '';
    if (isPoolBorrower(r)) return r.sharedBalance.sourceLeaveTypeName;
    return poolBadges(r.sharedBalance, which)
      .map((c) => `${c.code ?? c.leaveType} ${formatDays(c[which])}`)
      .join('; ');
  };
  /**
   * 2a57a007 (r340) — THE POOLED SENTENCE, OR NULL SO THE CELL FALLS THROUGH TO THE SHARED STATUS MAP.
   *
   * One decision, taken in lib/shared-leave-balance.ts and read by the screen's caption and by this cell, so
   * the two cannot tell one row apart differently — this route's header states that invariant. Everything
   * that is not a pooled borrower still resolves `ENTITLEMENT_STATUS_LABEL_KEY` exactly as it did, in the
   * cell below, where 31e39d74's cross-surface guard can see it.
   */
  const pooledStatusCell = (r: (typeof rows)[number]) => {
    const pooled = pooledEntitlementCaption(r);
    return pooled ? tMe(pooled.labelKey, { pool: pooled.pool }) : null;
  };
  const data: ReportData = {
    filename: `leave-balances-${selected?.employeeCode ?? 'all-employees'}-${asOf}`,
    title: (await getTranslations('admin.leaveManagement.exportBalances'))('file'),
    columns: [
      t('filters.employeeId'),
      tInq('employee'),
      t('filters.company'),
      t('filters.department'),
      tInq('colLeaveCode'),
      t('colType'),
      tInq('colEntitlementYear'),
      // r279 — Full Entitlement, in the screen's own position (before Earned to Date). This route's header
      // states the invariant: the file exports the table that was on screen, so a column added to the screen
      // and not to the file is exactly the disagreement it forbids.
      tMe('colFullEntitlement'),
      tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled),
      tInq('colBroughtForward'),
      tMe('colTaken'),
      tInq('colPendingApproval'),
      tMe('colAdjustment'),
      // 39136455 — the two pooled-transfer columns, in the SAME position as on screen. This route's header
      // states the invariant they are here to satisfy: the file exports the table that was on screen.
      tMe('colShare'),
      // 2a57a007 — the counterparty each pooled figure moved with. See `shareSource` above for why a
      // spreadsheet needs a column where the screen has a badge and a caption.
      tMe('colShareSource'),
      tMe('colPendingShare'),
      tMe('colPendingShareSource'),
      tMe('colOverutilized'),
      tInq('colForfeitedBf'),
      tf(LEAVE_FIGURE_LABEL_KEY.balance),
      // r355 (4c63b37e) — AVAILABLE BALANCE, AFTER BALANCE, which on this side is NOT "before Date": the file
      // carries eighteen columns to the screen's sixteen, and colEntitlementStatus sits between Balance and
      // Date here. "Immediately after Balance" is the instruction the screen's order gives, and it is the one
      // followed — this route's header states the invariant it serves (the file exports the table that was on
      // screen). Same dictionary key as the screen's header, so the two cannot call one figure two things.
      tf(LEAVE_FIGURE_LABEL_KEY.available),
      // 31e39d74 — the screen captions an ungenerated 0.00 and the export must too, or the file and the
      // screen disagree about the one thing the reporter asked to be told (this route's own header states
      // that invariant). It is a COLUMN here rather than a note under a cell because a spreadsheet has no
      // sub-cell, and unlike the screen it costs no horizontal room. All four states print — a downloaded
      // report is read away from the screen, so "generated" is worth saying rather than leaving blank.
      tInq('colEntitlementStatus'),
      tInq('colDate'),
    ],
    rows: rows.map((r) => [
      r.employee.employeeCode ?? '',
      r.employee.name,
      r.employee.company,
      r.employee.department ?? '',
      r.code,
      r.leaveType,
      r.entitlementYear ?? '',
      cell(r.fullEntitlement),
      cell(r.ytdEntitled),
      cell(r.broughtForward),
      cell(r.taken),
      cell(r.pending),
      cell(r.adjustment),
      cell(r.share),
      shareSource(r, 'share'),
      cell(r.pendingShare),
      shareSource(r, 'pendingShare'),
      cell(r.overutilized),
      cell(r.forfeitedBf),
      cell(r.balance),
      // r355 — the SAME index as the header above. lib/report-export.ts does not check that a header array
      // and a row tuple are the same length, so a column added to one list only shifts every figure after it
      // under the wrong heading, silently, in a file HR forwards. Rounded at the source (core/read.ts) so the
      // cell cannot carry a float residue a spreadsheet would show at more than two decimals.
      cell(r.available),
      // 2a57a007 (r340) — THE SAME DECISION THE SCREEN'S CAPTION MAKES, through the same function. It matters
      // most in this column: `statusNotConfigured` and `statusNoEntitlementTable` are THE SAME SENTENCE
      // ("No entitlement table"), so a borrower row printed, in a file HR forwards, the one instruction that
      // would stop Emergency Leave drawing on the Annual pool. A pooled borrower reads "draws on the <pool>
      // pool" instead, which is what the screen says above its figure; every other row is unchanged.
      pooledStatusCell(r) ?? tMe(ENTITLEMENT_STATUS_LABEL_KEY[r.entitlementStatus]),
      asOf,
    ]),
  };

  return leaveFileResponse(data, format);
  } catch (error) {
    return leaveFileRefusal(error);
  }
}
