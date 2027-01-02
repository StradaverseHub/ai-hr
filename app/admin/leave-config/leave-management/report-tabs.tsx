import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { EntitlementRecalcHistory } from '@/components/leave/entitlement-recalc-history';
import { Card, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { formatDays } from '@/lib/day-format';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { REPORTING_PRESETS, formatReportingPeriod, reportingPeriodParams, type ReportingPeriod, type ReportingPreset } from '@/lib/reporting-period';
import { fold } from './folded-rows';
import type { AdjustmentsTabData, PeriodRefused } from './tab-data';

/**
 * a8ccc5ab — ADJUSTMENT HISTORY, the last tab of Leave Management, and its period selector. (Leave History has a year instead:
 * acb42d8f, ./history-tab.tsx.) Server components; every control is a plain GET form or link, so the address is the state
 * (Refresh and Back keep the period and the filter) and everything works without script.
 *
 * The period selector sits at the top with the chosen dates always written out. Applying a period keeps the tab's filter;
 * Reset filters returns to This Year with no filter. Nothing here calculates: every figure arrives from
 * core/leave-management.ts.
 *
 * 0c66303a — under the list, the entitlement recalculations of the employee (they stood on Employee Balances): all of them, whatever the
 * period, as there.
 */

/** A tab's address before its own filters: the employee, the tab and the employee list's search. */
export type Base = { route: string; params: Record<string, string> };
export const hrefWith = (base: Base, extra: Record<string, string | string[] | undefined>) => {
  const qs = new URLSearchParams(base.params);
  for (const [k, v] of Object.entries(extra)) {
    if (v == null) continue;
    for (const one of Array.isArray(v) ? v : [v]) if (one !== '') qs.append(k, one);
  }
  return `${base.route}?${qs.toString()}`;
};
const Hidden = ({ values }: { values: Record<string, string | string[]> }) => (
  <>
    {Object.entries(values).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((one, i) => <input key={`${k}-${i}`} type="hidden" name={k} value={one} />))}
  </>
);
/** A timestamp as Postgres prints it ("2026-03-02 03:00:00+00") → the calendar day in Malaysia (the HR date owner). */
const klDay = (ts: string | null) => {
  if (!ts) return null;
  const at = new Date(ts.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(at.getTime()) ? ts.slice(0, 10) : todayInKualaLumpur(at);
};
/** On a wide screen a heading may take two lines: ten of them, in Tamil, would not fit beside the employee list (1e25a432). */
const th = 'whitespace-nowrap px-3 py-2 font-medium lg:whitespace-normal';
const thNum = `${th} text-right`;
const td = `px-3 py-2 align-top ${fold.cell}`;
const tdNum = `whitespace-nowrap px-3 py-2 text-right align-top tabular-nums ${fold.cell}`;
const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground';
const labelCls = 'text-xs text-muted-foreground';

// ─── The period selector ─────────────────────────────────────────────────────────────────────────────────────

export async function PeriodBar({
  base,
  keep,
  period,
  refused,
}: {
  /** The workspace address without the period and the tab's filters (employee, tab, panel search). */
  base: Base;
  /** The tab's other filters, kept when the period changes (never the page: a new period starts on page 1). */
  keep: Record<string, string | string[]>;
  period: ReportingPeriod | null;
  refused: PeriodRefused['result'] | null;
}) {
  const t = await getTranslations('admin.leaveManagement.period');
  const locale = await getLocale();
  const preset: ReportingPreset = refused?.preset ?? period?.preset ?? 'thisYear';
  const from = refused ? refused.from : period?.from ?? '';
  const to = refused ? refused.to : period?.to ?? '';
  return (
    <Card className="space-y-2 p-4" data-testid="leave-report-period">
      <form method="GET" action={base.route} className="flex flex-wrap items-end gap-2">
        <Hidden values={{ ...base.params, ...keep }} />
        <div className="flex flex-col gap-1">
          <label htmlFor="leave-report-period" className={labelCls}>{t('label')}</label>
          <select id="leave-report-period" name="period" defaultValue={preset} className={selectCls}>
            {REPORTING_PRESETS.map((p) => <option key={p} value={p}>{t(p)}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="leave-report-from" className={labelCls}>{t('from')}</label>
          <input id="leave-report-from" type="date" name="from" defaultValue={from} className={`${inputCls} w-40`} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="leave-report-to" className={labelCls}>{t('to')}</label>
          <input id="leave-report-to" type="date" name="to" defaultValue={to} className={`${inputCls} w-40`} />
        </div>
        <button type="submit" className={btnPrimary}>{t('apply')}</button>
        <Link href={hrefWith(base, {})} className={btnGhost} data-testid="leave-report-reset">{t('reset')}</Link>
      </form>
      <p className={labelCls}>{t('customHint')}</p>
      {period && (
        <p className="text-sm font-medium text-foreground" data-testid="leave-report-period-label" data-from={period.from} data-to={period.to}>
          {t('showing', { range: formatReportingPeriod(period, locale) })}
        </p>
      )}
      {refused && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="leave-report-period-refused" data-reason={refused.reason}>
          {t(`refused_${refused.reason}`)}
        </p>
      )}
    </Card>
  );
}

// ─── Adjustment History ──────────────────────────────────────────────────────────────────────────────────────

export async function AdjustmentsTab({ data, base }: { data: AdjustmentsTabData; base: Base }) {
  const t = await getTranslations('admin.leaveManagement.adjustments');
  const { rows, filters, period } = data;
  const keep: Record<string, string | string[]> = filters.typeIds.length ? { type: filters.typeIds } : {};
  const periodBase: Base = { ...base, params: { ...base.params, ...reportingPeriodParams(period) } };
  /** What a cell is, and its column's name for where a row is a block. */
  const cell = (key: 'colReference' | 'colLeaveType' | 'colEffective' | 'colCreated' | 'colType' | 'colDays' | 'colReason' | 'colCreatedBy' | 'colReversed') => ({ role: 'cell', 'data-label': t(key) });
  const openHref = (id: string | null) => `${hrefWith(periodBase, { ...keep, ...(id ? { open: id } : {}) })}#leave-adjustment-${id ?? 'list'}`;
  return (
    <div className="space-y-3" data-testid="leave-adjustments-tab">
      <PeriodBar base={base} keep={keep} period={period} refused={null} />
      <Card className="space-y-2 p-4">
        <form method="GET" action={base.route} className="flex flex-wrap items-end gap-3">
          <Hidden values={{ ...base.params, ...reportingPeriodParams(period) }} />
          <div className="flex flex-col gap-1">
            <label htmlFor="leave-adjustments-type" className={labelCls}>{t('filterType')}</label>
            <select id="leave-adjustments-type" name="type" defaultValue={filters.typeIds[0] ?? ''} className={selectCls}>
              <option value="">{t('allTypes')}</option>
              {data.types.map((ty) => <option key={ty.leaveTypeId} value={ty.leaveTypeId}>{ty.leaveType}</option>)}
            </select>
          </div>
          <button type="submit" className={btnPrimary}>{t('apply')}</button>
        </form>
        <p className={labelCls}>{t('basisNote')}</p>
      </Card>
      {data.more && <p role="status" className="text-sm text-muted-foreground">{t('more')}</p>}
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground" data-testid="leave-adjustments-empty">{t('empty')}</p>
        ) : (
          // 1e25a432: on a wide screen with little room for it (the employee list is open) every row is a block.
          <div className="@container">
          <div className={`overflow-x-auto ${fold.box}`} role="region" aria-label={t('title')} tabIndex={0}>
            <table role="table" className={`w-full text-sm ${fold.table}`} data-wrap-headings data-testid="leave-adjustments-table">
              <thead role="rowgroup" className={`bg-muted/50 text-left text-xs uppercase text-muted-foreground ${fold.head}`}>
                <tr role="row">
                  {(['colReference', 'colLeaveType', 'colEffective', 'colCreated', 'colType', 'colDays', 'colReason', 'colCreatedBy', 'colReversed', 'colDetails'] as const)
                    .map((key) => <th key={key} scope="col" role="columnheader" className={key === 'colDays' ? thNum : th}>{t(key)}</th>)}
                </tr>
              </thead>
              <tbody role="rowgroup" className={`divide-y divide-border ${fold.body}`}>
                {rows.map((r) => {
                  const isOpen = data.open?.ledgerId === r.ledgerId;
                  return [
                    <tr key={r.ledgerId} role="row" id={`leave-adjustment-${r.ledgerId}`} data-testid="leave-adjustment-row" data-ledger-id={r.ledgerId} className={`${fold.row} ${isOpen ? 'bg-primary/10' : ''}`}>
                      <td {...cell('colReference')} className={`${td} whitespace-nowrap font-mono text-xs`}>{r.reference}</td>
                      <td {...cell('colLeaveType')} className={td}>{r.leaveType}</td>
                      <td {...cell('colEffective')} className={`${td} whitespace-nowrap tabular-nums`}>{r.effectiveOn}</td>
                      <td {...cell('colCreated')} className={`${td} whitespace-nowrap tabular-nums`}>{r.createdOn}</td>
                      <td {...cell('colType')} className={td}>{r.days >= 0 ? t('credit') : t('debit')}</td>
                      <td {...cell('colDays')} className={tdNum}>{formatDays(Math.abs(r.days))}</td>
                      <td {...cell('colReason')} className={`${td} ${fold.wide}`}><div>{r.reason ?? '—'}</div><div className="text-xs text-muted-foreground">{t(`source_${r.source}`)}</div></td>
                      <td {...cell('colCreatedBy')} className={td}>{r.createdBy ?? t('notRecorded')}</td>
                      <td {...cell('colReversed')} className={`${td} ${fold.wide}`}>{r.reversedAt ? t('reversedLine', { name: r.reversedBy ?? t('notRecorded'), date: klDay(r.reversedAt) ?? '' }) : '—'}</td>
                      <td role="cell" className={`px-3 py-2 align-top ${fold.action}`}>
                        <Link href={openHref(isOpen ? null : r.ledgerId)} scroll={false} aria-expanded={isOpen} className="whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium hover:bg-muted lg:@max-[56rem]:inline-block lg:@max-[56rem]:whitespace-normal" data-testid="leave-adjustment-details-link">
                          {isOpen ? t('hideDetails') : t('viewDetails')}
                        </Link>
                      </td>
                    </tr>,
                    isOpen ? (
                      <tr key={`${r.ledgerId}-details`} role="row" data-testid="leave-adjustment-details" className={fold.whole}>
                        <td role="cell" colSpan={10} className={`bg-muted/30 px-4 py-3 ${fold.whole} lg:@max-[56rem]:h-auto!`}>
                          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[14rem_1fr]">
                            <dt className="text-muted-foreground">{t('balanceBefore')}</dt><dd data-figure="before">{data.open!.balance ? formatDays(data.open!.balance.before) : t('notRecorded')}</dd>
                            <dt className="text-muted-foreground">{t('quantity')}</dt><dd>{formatDays(r.days)}</dd>
                            <dt className="text-muted-foreground">{t('balanceAfter')}</dt><dd data-figure="after">{data.open!.balance ? formatDays(data.open!.balance.after) : t('notRecorded')}</dd>
                            <dt className="text-muted-foreground">{t('reason')}</dt><dd>{r.reason ?? '—'}</dd>
                            <dt className="text-muted-foreground">{t('createdLine')}</dt><dd>{r.createdBy ?? t('notRecorded')} · {r.createdOn}</dd>
                            <dt className="text-muted-foreground">{t('approval')}</dt><dd>{t('notUsedApproval')}</dd>
                            <dt className="text-muted-foreground">{t('documents')}</dt><dd>{t('notUsedDocuments')}</dd>
                            <dt className="text-muted-foreground">{t('transaction')}</dt><dd className="font-mono text-xs">{r.ledgerId}</dd>
                            {r.batch && (<><dt className="text-muted-foreground">{t('batch')}</dt><dd>{t('batchLine', { targeted: r.batch.targetedCount, written: r.batch.writtenCount })}{r.batch.criteria ? <code className="ml-2 break-all text-xs">{JSON.stringify(r.batch.criteria)}</code> : null}</dd></>)}
                          </dl>
                          {data.open!.balance && data.open!.balance.sameDay > 0 && <p className="mt-2 text-xs text-muted-foreground">{t('sameDayNote', { count: data.open!.balance.sameDay })}</p>}
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
          </div>
        )}
      </Card>
      <EntitlementRecalcHistory rows={data.recalculations} />
    </div>
  );
}
