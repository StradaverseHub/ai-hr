import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { Pager, type PagerHrefOver } from '@/components/pager';
import { formatDays } from '@/lib/day-format';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { keysetPageState } from '@/lib/pagination';
import { REPORTING_PRESETS, formatReportingPeriod, reportingPeriodParams, type ReportingPeriod, type ReportingPreset } from '@/lib/reporting-period';
import type { LeaveHistoryDetails, LeaveHistoryLine, LeaveHistoryStatus, LeaveTakenRecord } from '@/packs/leave/service';
import type { AdjustmentsTabData, HistoryTabData, PeriodRefused, TakenTabData } from './tab-data';

/**
 * a8ccc5ab — THE THREE REPORT TABS of Leave Management (Leave Taken, Leave History, Adjustment History) and the period
 * selector they share. Server components; every control is a plain GET form or link, so the address is the state
 * (Refresh and Back keep the period, the filters and the page) and everything works without script.
 *
 * The period selector sits at the top of each tab with the chosen dates always written out. Applying a period goes
 * back to the first page and keeps the tab's other filters; Reset filters returns to This Year with no filters.
 * Nothing here calculates: every figure arrives from core/leave-management.ts.
 */

type Base = { route: string; params: Record<string, string> };
const hrefWith = (base: Base, extra: Record<string, string | string[] | undefined>) => {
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
const range = (from: string, to: string) => (from === to ? from : `${from} – ${to}`);
const th = 'whitespace-nowrap px-3 py-2 font-medium';
const thNum = `${th} text-right`;
const td = 'px-3 py-2 align-top';
const tdNum = 'whitespace-nowrap px-3 py-2 text-right align-top tabular-nums';
const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground';
const labelCls = 'text-xs text-muted-foreground';
const linkCls = 'text-primary underline underline-offset-4';

/** Dates → compact runs ("2026-01-05 – 2026-01-07, 2026-01-09") for a record's dates in the period. */
function dateRuns(dates: string[]): string {
  const runs: [string, string][] = [];
  for (const d of dates) {
    const last = runs[runs.length - 1];
    const next = last ? new Date(Date.parse(`${last[1]}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : null;
    if (last && next === d) last[1] = d;
    else runs.push([d, d]);
  }
  return runs.map(([a, b]) => range(a, b)).join(', ');
}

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

// ─── Leave History ───────────────────────────────────────────────────────────────────────────────────────────

const HISTORY_STATUS_FILTERS = ['pending', 'approved', 'rejected', 'cancelled'] as const;

export async function HistoryTab({ data, base }: { data: HistoryTabData; base: Base }) {
  const t = await getTranslations('admin.leaveManagement.history');
  const locale = await getLocale();
  const { page, records, basis, period } = data;
  const filters: Record<string, string | string[]> = {
    basis, ...(records.typeIds.length ? { type: records.typeIds } : {}), ...(records.statuses.length ? { status: records.statuses } : {}),
    ...(records.q ? { q: records.q } : {}),
  };
  const periodBase: Base = { ...base, params: { ...base.params, ...reportingPeriodParams(period) } };
  const listParams = { ...filters, ...(data.keyset.size !== 50 ? { size: String(data.keyset.size) } : {}) };
  const cursor = { ...(data.keyset.after ? { after: data.keyset.after } : {}), ...(data.keyset.before ? { before: data.keyset.before } : {}),
    ...(data.keyset.last ? { last: '1' } : {}), ...(data.keyset.page ? { page: String(data.keyset.page) } : {}) };
  const openHref = (id: string | null) => `${hrefWith(periodBase, { ...listParams, ...cursor, ...(id ? { open: id } : {}) })}#leave-history-${id ?? 'list'}`;
  const pgState = keysetPageState(data.keyset, page, page.rowIds);
  const pagerHref = ({ page: n, size, after, before, last, count }: PagerHrefOver) =>
    hrefWith(periodBase, { ...filters, size: String(size ?? data.keyset.size), ...(n > 0 ? { page: String(n) } : {}), after, before, ...(last ? { last: '1' } : {}), count });
  const statusLabel = (s: LeaveHistoryStatus) => t(`status_${s}`);
  const range2 = formatReportingPeriod(period, locale);
  return (
    <div className="space-y-3" data-testid="leave-history-tab" data-basis={basis}>
      <PeriodBar base={base} keep={filters} period={period} refused={null} />
      <Card className="space-y-3 p-4">
        <form method="GET" action={base.route} className="flex flex-wrap items-end gap-3" data-testid="leave-history-filters">
          <Hidden values={{ ...base.params, ...reportingPeriodParams(period) }} />
          <fieldset className="flex flex-col gap-1">
            <legend className={labelCls}>{t('basisLabel')}</legend>
            <div className="flex h-9 items-center gap-3 text-sm">
              <label className="flex items-center gap-1"><input type="radio" name="basis" value="applied" defaultChecked={basis === 'applied'} />{t('basisApplied')}</label>
              <label className="flex items-center gap-1"><input type="radio" name="basis" value="leave" defaultChecked={basis === 'leave'} />{t('basisLeave')}</label>
            </div>
          </fieldset>
          <div className="flex flex-col gap-1">
            <label htmlFor="leave-history-type" className={labelCls}>{t('type')}</label>
            <select id="leave-history-type" name="type" defaultValue={records.typeIds[0] ?? ''} className={selectCls}>
              <option value="">{t('allTypes')}</option>
              {page.types.map((ty) => <option key={ty.leaveTypeId} value={ty.leaveTypeId}>{ty.leaveType}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="leave-history-status" className={labelCls}>{t('status')}</label>
            <select id="leave-history-status" name="status" defaultValue={records.statuses[0] ?? ''} className={selectCls}>
              <option value="">{t('allStatuses')}</option>
              {HISTORY_STATUS_FILTERS.map((s) => <option key={s} value={s}>{t(`filter_${s}`)}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="leave-history-q" className={labelCls}>{t('reference')}</label>
            <input id="leave-history-q" name="q" defaultValue={records.q ?? ''} placeholder={t('referencePlaceholder')} className={`${inputCls} w-48`} />
          </div>
          <button type="submit" className={btnPrimary}>{t('apply')}</button>
        </form>
        <p className="text-sm text-foreground" data-testid="leave-history-basis-note">
          {basis === 'applied' ? t('basisAppliedNote', { range: range2 }) : t('basisLeaveNote', { range: range2 })}
        </p>
      </Card>
      <Card className="overflow-hidden">
        <Pager hrefFor={pagerHref} state={pgState} />
        {page.lines.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground" data-testid="leave-history-empty">{t('empty')}</p>
        ) : (
          <div className="overflow-x-auto" role="region" aria-label={t('title')} tabIndex={0}>
            <table className="w-full text-sm" data-testid="leave-history-table">
              <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className={th}>{t('colReference')}</th><th className={th}>{t('colLeaveType')}</th><th className={th}>{t('colLeaveDates')}</th>
                  <th className={thNum}>{t('colDays')}</th><th className={th}>{t('colAppliedOn')}</th><th className={th}>{t('colStatus')}</th>
                  <th className={th}>{t('colDecidedOn')}</th><th className={th}>{t('colDetails')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {page.lines.map((line) => {
                  const isOpen = data.open?.requestId != null && line.members.some((m) => m.requestId === data.open!.requestId);
                  return [
                    <tr key={line.requestId} id={`leave-history-${line.requestId}`} data-testid="leave-history-row" data-request-id={line.requestId} data-status={line.status} className={isOpen ? 'bg-primary/10' : undefined}>
                      <td className={`${td} whitespace-nowrap font-mono text-xs`}>{line.reference}</td>
                      <td className={td}>
                        <div className="font-medium">{line.leaveType}</div>
                        {line.emergency && <div className="text-xs text-muted-foreground">{t('emergencyNote', { parts: line.members.map((m) => m.leaveType).join(' + ') })}</div>}
                      </td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{range(line.startDate, line.endDate)}</td>
                      <td className={tdNum}>{formatDays(line.days)}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{line.appliedOn}</td>
                      <td className={td}><span className="rounded-full border border-border px-2 py-0.5 text-xs">{statusLabel(line.status)}</span></td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{klDay(line.decidedAt) ?? '—'}</td>
                      <td className={td}>
                        <Link href={openHref(isOpen ? null : line.requestId)} scroll={false} className="whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium hover:bg-muted" data-testid="leave-history-details-link" aria-expanded={isOpen}>
                          {isOpen ? t('hideDetails') : t('viewDetails')}
                        </Link>
                      </td>
                    </tr>,
                    isOpen ? (
                      <tr key={`${line.requestId}-details`} data-testid="leave-history-details">
                        <td colSpan={8} className="bg-muted/30 px-4 py-3">
                          <HistoryDetails line={line} details={data.open!.details} base={base} />
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** The recorded leave events Details names in words; any other event shows its stored type. */
const HISTORY_EVENTS: Record<string, string> = {
  'leave-request.submitted': 'submitted', 'leave-request.emergency.submitted': 'emergencySubmitted', 'leave-request.edited': 'edited',
  'leave-request.document.attached': 'documentAttached', 'leave-request.step.approved': 'stepApproved', 'leave-request.approved': 'approved',
  'leave-request.rejected': 'rejected', 'leave-request.date.decided': 'dateDecided', 'leave-request.cancelled': 'cancelled', 'leave-request.split': 'split',
};

async function HistoryDetails({ line, details, base }: { line: LeaveHistoryLine; details: LeaveHistoryDetails | null; base: Base }) {
  const t = await getTranslations('admin.leaveManagement.history');
  if (!details) return <p role="alert" className="text-sm text-destructive">{t('detailsError')}</p>;
  const deducted = Math.max(0, -details.ledger.reduce((n, l) => n + l.days, 0));
  // Leave Taken over exactly this application's dates (and its reference, unless its parts carry their own).
  const takenHref = hrefWith({ route: base.route, params: { ...base.params, tab: 'taken' } },
    { period: 'custom', from: line.startDate, to: line.endDate, q: line.grouped ? undefined : line.reference });
  const dl = 'grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[12rem_1fr]';
  return (
    <div className="space-y-4" data-testid="leave-history-details-body">
      <section className="space-y-1">
        <h4 className="text-sm font-semibold">{t('detailsApplication')}</h4>
        <dl className={dl}>
          <dt className="text-muted-foreground">{t('reason')}</dt><dd>{details.reason ?? '—'}</dd>
          <dt className="text-muted-foreground">{t('remark')}</dt><dd>{details.remark ?? '—'}</dd>
          <dt className="text-muted-foreground">{t('documents')}</dt>
          <dd>
            {details.documents.length === 0 ? t('noDocuments') : (
              <ul>{details.documents.map((d, i) => <li key={`${d.requestId}-${i}`}><a href={`/me/leave/attachment/${d.requestId}?inline=1`} target="_blank" rel="noopener noreferrer" className={linkCls}>{d.fileName}</a></li>)}</ul>
            )}
          </dd>
        </dl>
      </section>
      {line.grouped && (
        <section className="space-y-1">
          <h4 className="text-sm font-semibold">{line.emergency ? t('partsEmergency') : t('partsSplit')}</h4>
          <ul className="space-y-0.5 text-sm" data-testid="leave-history-parts">
            {line.members.map((m) => (
              <li key={m.requestId} data-status={m.status}>
                {m.leaveType}: {range(m.startDate, m.endDate)} · {formatDays(m.days)} · {m.status === 'cancelled' ? t('partCancelled') : t(`status_${m.status === 'approved' ? 'approved' : m.status === 'pending' ? 'pending' : 'rejected'}`)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-1">
        <h4 className="text-sm font-semibold">{t('approval')}</h4>
        {details.steps.length === 0 ? <p className="text-sm text-muted-foreground">{t('noSteps')}</p> : (
          <ul className="space-y-0.5 text-sm">
            {details.steps.map((s) => (
              <li key={`${s.requestId}-${s.stepIndex}`}>
                {t('stepLine', { step: s.stepIndex + 1, approver: s.decidedBy ?? t('notRecorded'), status: t(`step_${s.status}`), date: klDay(s.decidedAt) ?? '—' })}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-1">
        <h4 className="text-sm font-semibold">{t('changes')}</h4>
        {details.events.length === 0 ? <p className="text-sm text-muted-foreground">{t('noEvents')}</p> : (
          <ul className="space-y-0.5 text-sm" data-testid="leave-history-events">
            {details.events.map((e, i) => (
              <li key={`${e.requestId}-${i}`}>
                {klDay(e.occurredAt)} · {HISTORY_EVENTS[e.eventType] ? t(`event_${HISTORY_EVENTS[e.eventType]}`) : e.eventType}
                {e.rejectReason ? ` · ${t('rejectReason')}: ${e.rejectReason}` : ''}{e.comment ? ` · ${t('comment')}: ${e.comment}` : ''}
              </li>
            ))}
          </ul>
        )}
        {details.cancellations.length > 0 && (
          <ul className="space-y-0.5 text-sm" data-testid="leave-history-cancellations">
            {details.cancellations.map((c, i) => (
              <li key={`${c.requestId}-${i}`}>{t('cancellationLine', { dates: dateRuns([...c.cancelDates].sort()), days: formatDays(c.requestedDays), status: ['pending', 'approved', 'rejected'].includes(c.status) ? t(`cancel_${c.status as 'pending' | 'approved' | 'rejected'}`) : c.status, date: klDay(c.decidedAt ?? c.createdAt) ?? '—' })}{c.reason ? ` · ${c.reason}` : ''}</li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-1">
        <h4 className="text-sm font-semibold">{t('balanceImpact')}</h4>
        {deducted > 0 ? (
          <p className="text-sm" data-testid="leave-history-deducted" data-days={deducted}>
            {t('deducted', { days: formatDays(deducted), balance: details.ledger.find((l) => l.days < 0)?.leaveType ?? '' })}{' '}
            {line.status !== 'withdrawn' && <Link href={takenHref} className={linkCls} data-testid="leave-history-view-taken">{t('viewInTaken')}</Link>}
          </p>
        ) : <p className="text-sm text-muted-foreground">{t('notDeducted')}</p>}
        {details.ledger.length > 0 && (
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {details.ledger.map((l) => <li key={l.id}>#{l.id.slice(0, 8)} · {l.effectiveOn} · {l.leaveType} · {l.days > 0 ? t('ledgerGiveBack', { days: formatDays(l.days) }) : t('ledgerDebit', { days: formatDays(-l.days) })}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}

// ─── Leave Taken ─────────────────────────────────────────────────────────────────────────────────────────────

export async function TakenTab({ data, base }: { data: TakenTabData; base: Base }) {
  const t = await getTranslations('admin.leaveManagement.taken');
  const { summary, filters, period } = data;
  const keep: Record<string, string | string[]> = {
    ...(filters.typeIds.length ? { type: filters.typeIds } : {}), ...(filters.balanceTypeIds.length ? { from_balance: filters.balanceTypeIds } : {}),
    ...(filters.q ? { q: filters.q } : {}),
  };
  const unit = (u: 'day' | 'hour') => t(u === 'hour' ? 'unitHour' : 'unitDay');
  const card = 'rounded-md border border-border bg-card p-3';
  const empty = summary.records.length === 0;
  // Totals per unit, never added across units: "3.00 days · 4.00 hours" when Hours types are present, else the day figure.
  const figure = (k: 'taken' | 'deducted' | 'future') => (summary.units.includes('hour')
    ? summary.units.map((u) => `${formatDays(summary.totals[u][k])} ${unit(u)}`).join(' · ')
    : formatDays(summary.totals.day[k]));
  const anyFuture = summary.totals.day.future > 0 || summary.totals.hour.future > 0;
  return (
    <div className="space-y-3" data-testid="leave-taken-tab">
      <PeriodBar base={base} keep={keep} period={period} refused={null} />
      <Card className="p-4">
        <form method="GET" action={base.route} className="flex flex-wrap items-end gap-3" data-testid="leave-taken-filters">
          <Hidden values={{ ...base.params, ...reportingPeriodParams(period) }} />
          <div className="flex flex-col gap-1">
            <label htmlFor="leave-taken-type" className={labelCls}>{t('filterType')}</label>
            <select id="leave-taken-type" name="type" defaultValue={filters.typeIds[0] ?? ''} className={selectCls}>
              <option value="">{t('allTypes')}</option>
              {summary.types.map((ty) => <option key={ty.leaveTypeId} value={ty.leaveTypeId}>{ty.leaveType}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="leave-taken-balance" className={labelCls}>{t('filterDeductedFrom')}</label>
            <select id="leave-taken-balance" name="from_balance" defaultValue={filters.balanceTypeIds[0] ?? ''} className={selectCls}>
              <option value="">{t('allBalances')}</option>
              {summary.balances.map((b) => <option key={b.leaveTypeId} value={b.leaveTypeId}>{b.leaveType}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="leave-taken-q" className={labelCls}>{t('filterReference')}</label>
            <input id="leave-taken-q" name="q" defaultValue={filters.q ?? ''} placeholder={t('referencePlaceholder')} className={`${inputCls} w-48`} />
          </div>
          <button type="submit" className={btnPrimary}>{t('apply')}</button>
        </form>
      </Card>
      {data.more && <p role="status" className="text-sm text-muted-foreground" data-testid="leave-taken-more">{t('more', { limit: data.limit })}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="leave-taken-summary">
        <div className={card}><div className={labelCls}>{t('summaryTaken')}</div><div className="text-lg font-semibold tabular-nums" data-figure="taken">{figure('taken')}</div></div>
        <div className={card}><div className={labelCls}>{t('summaryDeducted')}</div><div className="text-lg font-semibold tabular-nums" data-figure="deducted">{figure('deducted')}</div></div>
        <div className={card}><div className={labelCls}>{t('summaryFuture')}</div><div className="text-lg font-semibold tabular-nums text-muted-foreground" data-figure="future">{figure('future')}</div><div className="text-xs text-muted-foreground">{t('futureNote')}</div></div>
      </div>
      {empty ? (
        <Card className="p-6"><p className="text-center text-sm text-muted-foreground" data-testid="leave-taken-empty">{t('empty')}</p></Card>
      ) : (
        <>
          <Card className="space-y-2 p-4">
            <h3 className="text-sm font-semibold">{t('byTypeTitle')}</h3>
            <div className="overflow-x-auto" role="region" aria-label={t('byTypeTitle')} tabIndex={0}>
              <table className="w-full text-sm" data-testid="leave-taken-by-type">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr><th className={th}>{t('colLeaveType')}</th><th className={th}>{t('colCode')}</th><th className={thNum}>{t('colTaken')}</th><th className={thNum}>{t('colDeducted')}</th><th className={th}>{t('colUnit')}</th><th className={th}>{t('colDetails')}</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {summary.byType.map((row) => (
                    <tr key={row.leaveTypeId} data-testid="leave-taken-type-row" data-leave-type-id={row.leaveTypeId}>
                      <td className={td}>
                        <div className="font-medium">{row.leaveType}</div>
                        {row.deductedFrom.map((pool) => <div key={pool} className="text-xs text-muted-foreground">{t('deductedFromNote', { pool })}</div>)}
                      </td>
                      <td className={td}>{row.leaveCode}</td>
                      <td className={tdNum}>{formatDays(row.taken)}</td>
                      <td className={tdNum}>{formatDays(row.deducted)}</td>
                      <td className={td}>{unit(row.unit)}</td>
                      <td className={td}>
                        <details>
                          <summary className="cursor-pointer text-xs text-primary">{t('showRecords', { count: row.records.length })}</summary>
                          <ul className="mt-1 space-y-0.5 text-xs">
                            {row.records.map((r) => <li key={r.source.requestId}><a href={`#leave-taken-${r.source.requestId}`} className={linkCls}>{r.source.reference}</a> · {dateRuns(r.takenDays.map((d) => d.date)) || '—'} · {formatDays(r.taken)}</li>)}
                          </ul>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card className="space-y-2 p-4">
            <h3 className="text-sm font-semibold">{t('recordsTitle')}</h3>
            <div className="overflow-x-auto" role="region" aria-label={t('recordsTitle')} tabIndex={0}>
              <table className="w-full text-sm" data-testid="leave-taken-records">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr><th className={th}>{t('colLeaveType')}</th><th className={th}>{t('colDates')}</th><th className={thNum}>{t('colTaken')}</th><th className={thNum}>{t('colDeducted')}</th><th className={th}>{t('colDeductedFrom')}</th><th className={th}>{t('colReference')}</th><th className={th}>{t('colDetails')}</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {summary.records.map((r) => <TakenRecordRow key={r.source.requestId} r={r} />)}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
      {data.reconciliation && data.reconciliation.rows.length > 0 && (
        <Card className="space-y-1 p-4" data-testid="leave-taken-reconciliation">
          <h3 className="text-sm font-semibold">{t('reconcileTitle', { year: data.reconciliation.year })}</h3>
          {data.reconciliation.rows.map((r) => {
            const parts = [
              r.notYetTaken ? t('reconcileNotYetTaken', { days: formatDays(r.notYetTaken) }) : null,
              r.startedEarlier ? t('reconcileStartedEarlier', { days: formatDays(r.startedEarlier), year: data.reconciliation!.year - 1 }) : null,
              r.continuesLater ? t('reconcileContinuesLater', { days: formatDays(r.continuesLater), year: data.reconciliation!.year + 1 }) : null,
              r.notDeducted ? t('reconcileNotDeducted', { days: formatDays(r.notDeducted) }) : null,
              r.other ? t('reconcileOther', { days: formatDays(r.other) }) : null,
            ].filter(Boolean);
            return (
              <p key={r.leaveTypeId} className="text-sm" data-testid="leave-taken-reconciliation-line" data-leave-type-id={r.leaveTypeId}>
                {t('reconcileLine', { type: r.leaveType, entitlement: formatDays(r.entitlement), taken: formatDays(r.taken) })} {parts.join(' ')}
              </p>
            );
          })}
        </Card>
      )}
      {anyFuture && (
        <Card className="space-y-2 p-4" data-testid="leave-taken-future">
          <h3 className="text-sm font-semibold">{t('futureTitle')}</h3>
          <ul className="space-y-0.5 text-sm">
            {summary.records.filter((r) => r.future > 0).map((r) => (
              <li key={r.source.requestId}>{r.source.leaveType} · {dateRuns(r.futureDays.map((d) => d.date))} · {formatDays(r.future)} · {r.source.reference}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

async function TakenRecordRow({ r }: { r: LeaveTakenRecord }) {
  const t = await getTranslations('admin.leaveManagement.taken');
  const s = r.source;
  if (r.takenDays.length === 0) return null;
  const notes = [
    s.notSplit ? t('notSplit') : null,
    r.crossesPeriod ? t('crossesPeriod') : null,
    r.unpaidOnLastDates ? t('unpaidLast') : null,
    s.importedHistory ? t('imported') : null,
  ].filter((n): n is string => n != null);
  const portion = (d: { taken: number }) => (s.durationType === 'hourly' ? t('kindHours', { hours: s.hours ?? 0 }) : d.taken === 0.5 ? t('kindHalf') : t('kindFull'));
  return (
    <tr id={`leave-taken-${s.requestId}`} data-testid="leave-taken-record" data-request-id={s.requestId} data-taken={r.taken} data-deducted={r.deducted} data-not-split={s.notSplit ? 'true' : undefined}>
      <td className={td}><div className="font-medium">{s.leaveType}</div>{notes.map((n) => <div key={n} className="text-xs text-muted-foreground">{n}</div>)}</td>
      <td className={`${td} tabular-nums`}>{dateRuns(r.takenDays.map((d) => d.date))}</td>
      <td className={tdNum}>{formatDays(r.taken)}</td>
      <td className={tdNum}>{formatDays(r.deducted)}</td>
      <td className={td}>{s.balances.length ? s.balances.map((b) => b.leaveType).join(', ') : t('notDeducted')}</td>
      <td className={`${td} whitespace-nowrap font-mono text-xs`}>{s.reference}</td>
      <td className={td}>
        <details>
          <summary className="cursor-pointer text-xs text-primary">{t('viewDetails')}</summary>
          <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-[10rem_1fr]" data-testid="leave-taken-record-details">
            <dt className="text-muted-foreground">{t('detailApplied')}</dt><dd>{s.appliedOn}</dd>
            <dt className="text-muted-foreground">{t('detailDates')}</dt><dd>{range(s.startDate, s.endDate)} · {formatDays(s.days)}</dd>
            <dt className="text-muted-foreground">{t('detailApproved')}</dt><dd>{s.approver ?? t('notRecorded')} · {klDay(s.decidedAt) ?? '—'}</dd>
            <dt className="text-muted-foreground">{t('detailBreakdown')}</dt>
            <dd><ul>{r.takenDays.map((d) => <li key={d.date}>{d.date} · {portion(d)} · {t('detailDay', { taken: formatDays(d.taken), deducted: formatDays(d.deducted) })}</li>)}</ul></dd>
            {r.future > 0 && (<><dt className="text-muted-foreground">{t('detailRemaining')}</dt><dd>{formatDays(r.future)}</dd></>)}
            <dt className="text-muted-foreground">{t('detailDeduction')}</dt>
            <dd>
              {s.ledger.length === 0 ? t('notDeducted') : (
                <ul>{s.ledger.map((l) => <li key={l.id}>#{l.id.slice(0, 8)} · {l.effectiveOn} · {l.leaveType} · {l.days > 0 ? t('ledgerGiveBack', { days: formatDays(l.days) }) : t('ledgerDebit', { days: formatDays(-l.days) })}</li>)}</ul>
              )}
            </dd>
          </dl>
        </details>
      </td>
    </tr>
  );
}

// ─── Adjustment History ──────────────────────────────────────────────────────────────────────────────────────

export async function AdjustmentsTab({ data, base }: { data: AdjustmentsTabData; base: Base }) {
  const t = await getTranslations('admin.leaveManagement.adjustments');
  const { rows, filters, period } = data;
  const keep: Record<string, string | string[]> = filters.typeIds.length ? { type: filters.typeIds } : {};
  const periodBase: Base = { ...base, params: { ...base.params, ...reportingPeriodParams(period) } };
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
          <div className="overflow-x-auto" role="region" aria-label={t('title')} tabIndex={0}>
            <table className="w-full text-sm" data-testid="leave-adjustments-table">
              <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className={th}>{t('colReference')}</th><th className={th}>{t('colLeaveType')}</th><th className={th}>{t('colEffective')}</th>
                  <th className={th}>{t('colCreated')}</th><th className={th}>{t('colType')}</th><th className={thNum}>{t('colDays')}</th>
                  <th className={th}>{t('colReason')}</th><th className={th}>{t('colCreatedBy')}</th><th className={th}>{t('colReversed')}</th><th className={th}>{t('colDetails')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => {
                  const isOpen = data.open?.ledgerId === r.ledgerId;
                  return [
                    <tr key={r.ledgerId} id={`leave-adjustment-${r.ledgerId}`} data-testid="leave-adjustment-row" data-ledger-id={r.ledgerId} className={isOpen ? 'bg-primary/10' : undefined}>
                      <td className={`${td} whitespace-nowrap font-mono text-xs`}>{r.reference}</td>
                      <td className={td}>{r.leaveType}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{r.effectiveOn}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{r.createdOn}</td>
                      <td className={td}>{r.days >= 0 ? t('credit') : t('debit')}</td>
                      <td className={tdNum}>{formatDays(Math.abs(r.days))}</td>
                      <td className={td}><div>{r.reason ?? '—'}</div><div className="text-xs text-muted-foreground">{t(`source_${r.source}`)}</div></td>
                      <td className={td}>{r.createdBy ?? t('notRecorded')}</td>
                      <td className={td}>{r.reversedAt ? t('reversedLine', { name: r.reversedBy ?? t('notRecorded'), date: klDay(r.reversedAt) ?? '' }) : '—'}</td>
                      <td className={td}>
                        <Link href={openHref(isOpen ? null : r.ledgerId)} scroll={false} aria-expanded={isOpen} className="whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium hover:bg-muted" data-testid="leave-adjustment-details-link">
                          {isOpen ? t('hideDetails') : t('viewDetails')}
                        </Link>
                      </td>
                    </tr>,
                    isOpen ? (
                      <tr key={`${r.ledgerId}-details`} data-testid="leave-adjustment-details">
                        <td colSpan={10} className="bg-muted/30 px-4 py-3">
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
        )}
      </Card>
    </div>
  );
}
