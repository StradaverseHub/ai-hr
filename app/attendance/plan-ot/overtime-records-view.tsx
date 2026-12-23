import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { formatDmy } from '@/lib/date-display';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import { keysetPageState, pageHref, parseKeysetPageQuery } from '@/lib/pagination';
import {
  OWN_OVERTIME_RECORD_STATUSES,
  ownOvertimeRecords,
  type OwnOvertimeRecord,
  type OwnOvertimeRecordStatus,
} from '@/packs/attendance/service';
import { Button, tableWrapCls, tbodyCls, theadCls, thCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { FormulaOvertimeDuration } from '@/components/formula-overtime-record';
import { AttendanceWorkflowProgress } from '@/components/attendance-workflow-progress';
import { attendanceStageLevelNumber } from '@/lib/attendance-workflow';
import { myWithdrawOvertimePlan } from '@/app/me/actions';
import { OvertimeSource, Pill } from '../request-ui';

/**
 * d1ac7134 (Part 1) — Self Overtime > OVERTIME RECORDS, the screen's default view: one row per date with overtime the
 * employee worked, planned or applied for, read by `ownOvertimeRecords` (keyset paged, counted in SQL, display only).
 *
 * What a row says comes from what attendance already recorded: the clock-in and clock-out, the clocked overtime on the
 * day's trace, and the payable figure recorded for payroll (hours and minutes; never an amount). Nothing is calculated
 * here. The application list this screen used to open on is the Applications view, unchanged, so every past
 * application (rejected and withdrawn included) can still be opened.
 *
 * Apply is offered only where a new application would pass the duplicate guards (the date's last application was
 * rejected or withdrawn), and "Too late to apply" replaces it past the group's backdate limit. A day counted without
 * an application gets no Apply: it is already paid, and an approved application would replace the automatic figure.
 * "Pending Submission Request" for groups that require an application is Part 2.
 */
export async function OvertimeRecordsView({
  session,
  employmentId,
  searchParams,
  period,
  basePath,
  viewParams,
  approverFallback,
}: {
  session: SessionContext;
  employmentId: string;
  searchParams: { status?: string; dir?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string };
  period: { from?: string; to?: string };
  basePath: string;
  /** The window params the rest of the screen already writes into the address. */
  viewParams: Record<string, string | undefined>;
  approverFallback: string;
}) {
  const t = await getTranslations('me');
  const attendanceLabels = await getTranslations('attendance');
  const historyT = await getTranslations('attendanceHistory');
  const weekday = new Intl.DateTimeFormat(await getLocale(), { weekday: 'short', timeZone: 'UTC' });
  const status: OwnOvertimeRecordStatus | undefined = OWN_OVERTIME_RECORD_STATUSES.includes(searchParams.status as never)
    ? (searchParams.status as OwnOvertimeRecordStatus)
    : undefined;
  const dir: 'asc' | 'desc' = searchParams.dir === 'asc' ? 'asc' : 'desc';
  const pq = parseKeysetPageQuery(searchParams);
  const { rows, counts, ...read } = await ownOvertimeRecords(session, employmentId, { ...period, status, dir, page: pq });
  const state = keysetPageState(pq, read, rows.map((r) => r.id));
  const params = { ...viewParams, status, dir: dir === 'asc' ? 'asc' : undefined, size: searchParams.size };
  const hrefFor = (over: Record<string, string | undefined>) => pageHref(basePath, params, over);
  const all = OWN_OVERTIME_RECORD_STATUSES.reduce((n, s) => n + counts[s], 0);

  const STATUS_LABEL: Record<OwnOvertimeRecordStatus, string> = {
    counted: t('otRecStatusCounted'),
    pending: t('otRecStatusPending'),
    planned: t('otRecStatusPlanned'),
    approved: t('otRecStatusApproved'),
    rejected: t('otRecStatusRejected'),
    withdrawn: t('otRecStatusWithdrawn'),
  };
  // Pill colours are the request palette: counted and planned read as settled (green), withdrawn as cancelled.
  const PILL: Record<OwnOvertimeRecordStatus, string> = {
    counted: 'approved', pending: 'pending', planned: 'approved', approved: 'approved', rejected: 'rejected', withdrawn: 'cancelled',
  };
  const TYPE_LABEL = { inAdvance: t('otRecTypeInAdvance'), afterWork: t('otRecTypeAfterWork'), notApplied: t('otRecTypeNotApplied') } as const;

  const payable = (r: OwnOvertimeRecord) => {
    if (!r.payableFinal) return <span className="text-muted-foreground">{t('otRecNotFinal')}</span>;
    if (r.formulaOvertime) return <FormulaOvertimeDuration record={r.formulaOvertime} showReference={false} />;
    return r.payableMinutes != null && r.payableMinutes > 0 ? formatMinutesToHM(r.payableMinutes) : '—';
  };

  return (
    <div data-overtime-records>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        {[undefined, ...OWN_OVERTIME_RECORD_STATUSES].map((s) => {
          const on = s === status;
          return (
            <Link
              key={s ?? 'all'}
              href={hrefFor({ status: s, dir: params.dir })}
              aria-current={on ? 'true' : undefined}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-accent'
              }`}
            >
              {s ? STATUS_LABEL[s] : t('maFilterAll')} <span className="tabular-nums opacity-80">{s ? counts[s] : all}</span>
            </Link>
          );
        })}
      </div>
      <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">{t('otRecPayableHelp')}</p>

      <Pager basePath={basePath} params={params} state={state} />
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">{status ? t('otRecEmptyStatus') : t('otRecEmptyAll')}</p>
      ) : (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr>
                <th className={thCls} aria-sort={dir === 'asc' ? 'ascending' : 'descending'}>
                  <Link
                    href={hrefFor({ status, dir: dir === 'asc' ? undefined : 'asc' })}
                    aria-label={t('otSortBy', { column: t('otRecColDate') })}
                    className="inline-flex items-center gap-1 hover:text-foreground"
                  >
                    {t('otRecColDate')}
                    <span aria-hidden="true">{dir === 'asc' ? '↑' : '↓'}</span>
                  </Link>
                </th>
                <th className={thCls}>{t('otRecColType')}</th>
                <th className={thCls}>{t('otRecColPlanned')}</th>
                <th className={thCls}>{t('otSourceColumn')}</th>
                <th className={thCls}>{t('otRecColActual')}</th>
                <th className={thCls}>{t('otRecColClocked')}</th>
                <th className={thCls}>{t('otRecColPayable')}</th>
                <th className={thCls}>{t('otRecColStatus')}</th>
                <th className={thCls} />
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {rows.map((r) => {
                const a = r.application;
                return (
                  <tr key={r.id} data-record-date={r.date} data-record-status={r.status}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{weekday.format(new Date(`${r.date}T00:00:00Z`))} {formatDmy(r.date)}</td>
                    <td className="whitespace-nowrap px-3 py-2">{TYPE_LABEL[r.type]}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">
                      {a?.plannedStart && a.plannedEnd ? `${a.plannedStart} – ${a.plannedEnd}` : '—'}
                    </td>
                    <td className="px-3 py-2">
                      {a ? <OvertimeSource autoPreplanned={a.autoPreplanned} submittedByName={a.workflow?.submittedByName} t={t} /> : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                      {r.clockIn ? `${r.clockIn} – ${r.clockOut ?? '…'}` : <span className="text-muted-foreground">{t('otRecNoClock')}</span>}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{r.clockedMinutes != null && r.clockIn ? formatMinutesToHM(r.clockedMinutes) : '—'}</td>
                    <td className="px-3 py-2 tabular-nums">{payable(r)}</td>
                    <td className="px-3 py-2">
                      <Pill status={PILL[r.status]} label={STATUS_LABEL[r.status]} />
                      {r.status === 'counted' && <div className="mt-0.5 text-[11px] text-muted-foreground">{t('otRecCountedHelp')}</div>}
                      {a?.status === 'pending' && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {t('otGoesToColumn')}: {a.assignedApproverNames == null ? approverFallback : a.assignedApproverNames.join(' / ') || t('otWorkflowGoesTo')}
                          {a.workflow && a.workflow.stages[a.workflow.currentStage] && (
                            <span className="block" data-approval-level-of>
                              {historyT('levelOfTotal', {
                                level: attendanceStageLevelNumber(a.workflow.stages[a.workflow.currentStage], a.workflow.currentStage),
                                total: attendanceStageLevelNumber(a.workflow.stages.at(-1), a.workflow.stages.length - 1),
                              })}
                            </span>
                          )}
                        </div>
                      )}
                      {a?.status === 'approved' && a.countedOn && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">{t('otCountedOnDay', { date: a.countedOn })}</div>
                      )}
                      {a?.autoWithdrawal && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">{historyT(`autoPlanWithdrawn.${a.autoWithdrawal}`)}</div>
                      )}
                      {a?.status === 'rejected' && (
                        <div className="mt-0.5 text-[11px] text-red-700 dark:text-red-300">
                          {attendanceLabels('rejectReasonLabel')}: {a.rejectReason ?? attendanceLabels('rejectNotRecorded')}
                        </div>
                      )}
                      {a?.decidedOn && a.status === 'rejected' && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">{t('decidedOn', { date: a.decidedOn })}</div>
                      )}
                      {a?.reason && (
                        <div className="mt-0.5 max-w-[20rem] truncate text-[11px] text-muted-foreground" title={[a.reason, a.remark].filter(Boolean).join('\n')}>
                          {t('reasonRequired')}: {a.reason}
                        </div>
                      )}
                      {a && a.count > 1 && (
                        <Link href={pageHref(basePath, { view: 'applications', from: r.date, to: r.date, preset: 'custom' }, {})} className="mt-0.5 block text-[11px] text-primary underline-offset-2 hover:underline">
                          {t('otRecOlderApplications', { count: a.count - 1 })}
                        </Link>
                      )}
                      {a?.workflow && (
                        <details className="mt-1 text-xs" data-approval-progress-details>
                          <summary className="min-h-11 cursor-pointer py-2 text-primary">{historyT('viewApprovalProgress')}</summary>
                          <div className="max-w-md text-foreground"><AttendanceWorkflowProgress workflow={a.workflow} status={a.status} /></div>
                        </details>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {a?.canWithdraw ? (
                        <form action={myWithdrawOvertimePlan}>
                          <input type="hidden" name="correctionId" value={a.id} />
                          <Button type="submit" size="sm" variant="outline" aria-label={`${t('otWithdraw')} · ${r.date}`}>
                            {t('otWithdraw')}
                          </Button>
                        </form>
                      ) : r.apply === 'available' ? (
                        <Button asChild size="sm">
                          <Link href={pageHref(basePath, { ...params, apply: 1, date: r.date })} aria-label={t('otRecApplyFor', { date: r.date })} data-record-apply>
                            {t('otRecApply')}
                          </Link>
                        </Button>
                      ) : r.apply === 'tooLate' ? (
                        <span className="text-[11px] text-muted-foreground" data-record-too-late>
                          {t('otRecTooLate')}
                          {read.backdate && <span className="block">{t('otRecTooLateHelp', { date: read.backdate.earliestDate })}</span>}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('otAutoPlanNote')}</p>
    </div>
  );
}
