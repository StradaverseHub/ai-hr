'use client';

/**
 * Board 94b2edd0 — the Switch-over check of one company, in Schedule Group › Overtime.
 *
 * 1. Choose the date the company would switch and run the check. It is read-only and runs in the background
 *    (core/overtime-rules-comparison-job.ts); the page follows it (components/bulk-job-watch.tsx).
 * 2. The report: what each Schedule Group needs from its Overtime Patterns, then each employee's overtime minutes and amount
 *    of the last three closed months as paid and with the pattern's rules.
 * 3. Each difference is accepted with a reason, or put right in Overtime Patterns and checked again.
 * 4. Switch, from the check's start date. The server decides everything again (core/overtime-rules-switch.ts); what is
 *    disabled here only explains why.
 * Serialisable props only; every server call is an action in ./overtime-switch-actions.ts.
 */
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { BulkJobWatch } from '@/components/bulk-job-watch';
import { DateField } from '@/components/ui/date-field';
import { Card, ErrorBanner, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { formatMoney } from '@/lib/money';
import type { OvertimeDayUnavailable, OvertimeRulesPlanGroup } from '@/lib/overtime-rules-comparison';
import type { OvertimeRulesReportRow, OvertimeRulesSwitchView } from '@/packs/attendance/service';
import {
  acceptOvertimeRulesDifferencesAction,
  startOvertimeRulesCheckAction,
  switchOvertimeRulesAction,
  type OvertimeRulesActionResult,
} from './overtime-switch-actions';

const PATTERNS = '/admin/attendance/settings/overtime-patterns';
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function OvertimeRulesSwitch({ view, closeHref }: { view: OvertimeRulesSwitchView; closeHref: string }) {
  const t = useTranslations('overtimeRulesSwitch');
  const router = useRouter();
  const { company, report, job } = view;
  const [date, setDate] = useState(view.suggestedDate);
  const [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();
  const running = !!job?.active;

  // Literal keys only (test/i18n-coverage.test.ts): one entry per refusal the service can give.
  const errorText = (r: Extract<OvertimeRulesActionResult, { ok: false }>) => {
    switch (r.code) {
      case 'outside': return t('refused.outside');
      case 'alreadySwitched': return t('refused.alreadySwitched');
      case 'nothingToSwitch': return t('refused.nothingToSwitch');
      case 'futureDate': return t('refused.futureDate');
      case 'payroll': return t('refused.payroll');
      case 'notFinished': return t('refused.notFinished');
      case 'changed': return t('refused.changed');
      case 'differences': return t('refused.differences');
      case 'laterSetting': return t('refused.laterSetting');
      case 'reason': return t('refused.reason');
      case 'choice': return t('refused.choice');
      case 'running': return t('refused.running');
      default: return r.error;
    }
  };
  const unavailable = (value: OvertimeDayUnavailable) => {
    switch (value) {
      case 'noPattern': return t('unavailable.noPattern');
      case 'patternConflict': return t('unavailable.patternConflict');
      case 'rulesMissing': return t('unavailable.rulesMissing');
      case 'dayChanged': return t('unavailable.dayChanged');
      case 'notPriced': return t('unavailable.notPriced');
      default: return t('unavailable.notRecalculated');
    }
  };
  const run = (work: () => Promise<OvertimeRulesActionResult>, done?: () => void) => {
    setError(undefined);
    startTransition(async () => {
      const r = await work();
      if (!r.ok) setError(errorText(r));
      else done?.();
      // After a refusal too: the page then shows what changed since it was drawn.
      redrawPageKeepingFrame(router);
    });
  };
  const start = () => run(() => startOvertimeRulesCheckAction(company.id, date), () => { setChosen([]); setConfirming(false); });
  const accept = () => report && run(() => acceptOvertimeRulesDifferencesAction(company.id, report.id, chosen, reason), () => { setChosen([]); setReason(''); });
  const switchOver = () => report && run(() => switchOvertimeRulesAction(company.id, report.id), () => setConfirming(false));

  const months = report?.months.map((month) => formatDmy(`${month}-01`).slice(3)).join(', ') ?? '';
  const open = report ? report.rows.filter((row) => row.differs && row.accepted === null) : [];
  const ready = !!report && report.current && report.open === 0 && !running;
  const money = (minor: number) => formatMoney(minor / 10 ** view.minorScale, company.currency);

  const rules = (group: OvertimeRulesPlanGroup) => {
    const r = group.rules;
    const yes = (on: boolean) => (on ? t('on') : t('off'));
    const rounding = r.rounding.mode === 'none' ? t('roundNone') : r.rounding.mode === 'up' ? t('roundUp', { step: r.rounding.step ?? 0 })
      : r.rounding.mode === 'down' ? t('roundDown', { step: r.rounding.step ?? 0 }) : t('roundNearest', { step: r.rounding.step ?? 0 });
    return t('groupRules', { before: yes(r.beforeShift), after: yes(r.afterShift), midnight: yes(r.splitAtMidnight), offset: yes(r.offsetLateness),
      exception: yes(r.showLatenessExceptionAfterOffset), rounding });
  };
  const amountCell = (row: OvertimeRulesReportRow) => {
    if (row.amount === 'unavailable' || row.paidMinorUnits === null || row.proposedMinorUnits === null) return row.differs ? t('amountUnknown') : t('amountSame');
    if (row.amount === 'same') return t('amountSame');
    const change = row.proposedMinorUnits - row.paidMinorUnits;
    return change === 0 ? t('amountSplit') : t('amountChange', { paid: money(row.paidMinorUnits), proposed: money(row.proposedMinorUnits) });
  };

  return (
    <Card className="space-y-4 p-4" data-testid="overtime-rules-switch">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{t('title')}</h3>
          <p className="text-sm text-muted-foreground">{t('intro', { company: company.name })}</p>
        </div>
        <Link href={closeHref} className="text-sm text-primary hover:underline">{t('close')}</Link>
      </div>
      <ErrorBanner message={error} />

      {view.switchedFrom ? (
        <p className="text-sm" data-testid="overtime-rules-switched">{t('switched', { company: company.name, date: formatDmy(view.switchedFrom) })}</p>
      ) : view.groups === 0 ? (
        <p className="text-sm">{t('refused.nothingToSwitch')}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-medium">{t('dateLabel')}</span>
              <DateField label={t('dateLabel')} value={date} min={view.minimumDate} onChange={(e) => setDate(e.target.value)} className={inputCls} disabled={pending || running} />
            </label>
            <button type="button" className={report ? btnGhost : btnPrimary} onClick={start} disabled={pending || running || !date}>
              {report ? t('runAgain') : t('run')}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{t('dateHint')}</p>

          <BulkJobWatch running={running} />
          {job && (
            <p role={job.active ? 'status' : 'alert'} className="text-sm" data-testid="overtime-rules-job">
              {job.active
                ? job.stepsTotal > 0 ? t('jobRunning', { done: job.stepsDone, total: job.stepsTotal }) : t('jobQueued')
                : t('jobStopped', { reason: job.error ?? '' })}
            </p>
          )}

          {report && (
            <div className="space-y-4" data-testid="overtime-rules-report">
              <p className="text-sm">
                {report.months.length === 0
                  ? t('noMonths', { company: company.name })
                  : t('scope', { company: company.name, months, employees: report.employees, days: report.days })}
              </p>
              {!report.current && <p role="note" className="text-sm text-amber-800 dark:text-amber-200">{t('stale')}</p>}
              {report.plan.daysOutside > 0 && <p className="text-sm text-muted-foreground">{t('daysOutside', { days: report.plan.daysOutside })}</p>}

              {report.plan.groups.length > 0 && (
                <details className="rounded-md border border-border" open={report.plan.groups.some((g) => g.patterns.some((p) => p.state !== 'same' || p.copy))}>
                  <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{t('planTitle')}</summary>
                  <div className="space-y-3 border-t border-border p-3">
                    <p className="text-xs text-muted-foreground">{t('planHint')} <Link href={PATTERNS} className="text-primary hover:underline">{t('openPatterns')}</Link></p>
                    {report.plan.groups.map((group) => (
                      <div key={group.ruleId} className="space-y-1 text-sm">
                        <p className="font-medium">{group.name}</p>
                        <p className="text-xs text-muted-foreground">{rules(group)}</p>
                        <ul className="list-disc pl-5">
                          {group.patterns.map((p) => (
                            <li key={p.patternId}>
                              <Link href={`${PATTERNS}?pattern=${p.patternId}&version=${p.versionId}`} className="text-primary hover:underline">{p.name}</Link>{' '}
                              {p.copy ? t('patternCopy') : p.state === 'same' ? t('patternSame') : p.state === 'missing' ? t('patternMissing') : t('patternDifferent')}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {report.rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="pb-2 text-left text-sm font-medium">{t('tableTitle', { shown: report.rows.length, employees: report.employees, differing: report.differing })}</caption>
                    <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">{t('employee')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">{t('minutesPaid')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">{t('minutesProposed')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">{t('difference')}</th>
                        <th scope="col" className="px-3 py-2 font-medium">{t('amount')}</th>
                        <th scope="col" className="px-3 py-2 font-medium">{t('status')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {report.rows.map((row) => {
                        const change = row.proposedMinutes - row.paidMinutes;
                        const waiting = row.differs && row.accepted === null;
                        const label = row.name ?? row.code ?? t('unnamed');
                        return (
                          <tr key={row.employmentId} data-differs={row.differs ? '' : undefined}>
                            <td className="px-3 py-1.5 align-top">
                              <label className="flex items-start gap-2">
                                {waiting && report.current && (
                                  <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-primary" checked={chosen.includes(row.employmentId)} disabled={pending} aria-label={t('choose', { name: label })}
                                    onChange={(e) => setChosen((ids) => (e.target.checked ? [...ids, row.employmentId] : ids.filter((id) => id !== row.employmentId)))} />
                                )}
                                <span>{label}{row.name && row.code ? <span className="text-muted-foreground"> ({row.code})</span> : null}</span>
                              </label>
                              {row.days.length > 0 && (
                                <details className="mt-1 text-xs text-muted-foreground">
                                  <summary className="cursor-pointer">{t('daysTitle', { n: row.days.length })}</summary>
                                  <ul className="mt-1 space-y-0.5">
                                    {row.days.map((day) => (
                                      <li key={day.date}>
                                        {day.reason && day.proposedMinutes === null
                                          ? t('dayUnavailable', { date: formatDmy(day.date), paid: Math.round(day.paidMinutes), reason: unavailable(day.reason) })
                                          : t('dayLine', { date: formatDmy(day.date), paid: Math.round(day.paidMinutes), proposed: Math.round(day.proposedMinutes ?? 0) })}
                                        {day.reason && day.proposedMinutes !== null ? ` ${unavailable(day.reason)}` : ''}
                                      </li>
                                    ))}
                                  </ul>
                                </details>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-right align-top tabular-nums">{row.paidMinutes}</td>
                            <td className="px-3 py-1.5 text-right align-top tabular-nums">{row.proposedMinutes}</td>
                            <td className={`px-3 py-1.5 text-right align-top font-medium tabular-nums ${row.differs ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{signed(change)}</td>
                            <td className="px-3 py-1.5 align-top">{amountCell(row)}</td>
                            <td className="px-3 py-1.5 align-top">{!row.differs ? t('noDifference') : row.accepted === null ? t('reasonNeeded') : t('accepted', { reason: row.accepted })}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {open.length > 0 && report.current && (
                <div className="space-y-2 rounded-md border border-border p-3">
                  <button type="button" className="text-sm text-primary hover:underline" disabled={pending} onClick={() => setChosen(open.map((row) => row.employmentId))}>{t('chooseAll', { n: open.length })}</button>
                  <label className="grid gap-1 text-sm">
                    <span className="font-medium">{t('reasonLabel')}</span>
                    <textarea className={inputCls} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} disabled={pending} />
                  </label>
                  <button type="button" className={btnGhost} onClick={accept} disabled={pending || chosen.length === 0 || !reason.trim()}>{t('accept', { n: chosen.length })}</button>
                </div>
              )}

              <div className="space-y-2">
                {confirming && ready ? (
                  <div className="space-y-2 rounded-md border border-border p-3" role="group" aria-label={t('confirmTitle')}>
                    <p className="text-sm">{t('confirmText', { company: company.name, date: formatDmy(report.effectiveFrom) })}</p>
                    <div className="flex flex-wrap gap-3">
                      <button type="button" className={btnPrimary} onClick={switchOver} disabled={pending}>{t('confirm', { date: formatDmy(report.effectiveFrom) })}</button>
                      <button type="button" className={btnGhost} onClick={() => setConfirming(false)} disabled={pending}>{t('cancel')}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className={btnPrimary} onClick={() => setConfirming(true)} disabled={pending || !ready}>{t('switch', { date: formatDmy(report.effectiveFrom) })}</button>
                )}
                <p className="text-xs text-muted-foreground">{t('switchHint')}</p>
              </div>
            </div>
          )}
        </>
      )}
      <p className="border-l-2 border-border pl-3 text-sm">{t('nothingChanges')}</p>
    </Card>
  );
}
