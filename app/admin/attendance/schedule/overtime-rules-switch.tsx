'use client';

/**
 * Board 94b2edd0 — the Switch-over check of one company, in Schedule Group › Overtime.
 *
 * 1. Choose the date the company would switch and run the check. It is read-only and runs in the background
 *    (core/overtime-rules-comparison-job.ts); the page follows it (components/bulk-job-watch.tsx).
 * 2. The report: what each Schedule Group needs from its Overtime Patterns, then each employee's overtime minutes and amount
 *    of the last three closed months as paid and with the pattern's rules.
 *    Days that were not compared are counted with their reason; they never read as "no difference".
 * 3. Each difference is accepted with a reason, or put right in Overtime Patterns and checked again. So is a Schedule Group
 *    whose patterns have other rules and of which no day was compared. A group without usable patterns has to be put right.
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
import { OVERTIME_DAY_UNAVAILABLE, type OvertimeDayUnavailable, type OvertimeRulesNotCompared, type OvertimeRulesPlanGroup } from '@/lib/overtime-rules-comparison';
import type { OvertimeRulesReportRow, OvertimeRulesSwitchView } from '@/packs/attendance/service';
import {
  acceptOvertimeRulesDifferencesAction,
  acceptOvertimeRulesGroupsAction,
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
  const [chosenGroups, setChosenGroups] = useState<string[]>([]);
  const [groupReason, setGroupReason] = useState('');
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
      case 'patternsMissing': return t('refused.patternsMissing');
      case 'groupReason': return t('refused.groupReason');
      case 'groupChoice': return t('refused.groupChoice');
      case 'tooManyPatterns': return t('refused.tooManyPatterns');
      case 'running': return t('refused.running');
      default: return r.error;
    }
  };
  const unavailable = (value: OvertimeDayUnavailable) => {
    switch (value) {
      case 'noSetting': return t('unavailable.noSetting');
      case 'manualThen': return t('unavailable.manualThen');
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
  const start = () => run(() => startOvertimeRulesCheckAction(company.id, date), () => { setChosen([]); setChosenGroups([]); setConfirming(false); });
  const accept = () => report && run(() => acceptOvertimeRulesDifferencesAction(company.id, report.id, chosen, reason), () => { setChosen([]); setReason(''); });
  const acceptGroups = () => report && run(() => acceptOvertimeRulesGroupsAction(company.id, report.id, chosenGroups, groupReason), () => { setChosenGroups([]); setGroupReason(''); });
  const switchOver = () => report && run(() => switchOvertimeRulesAction(company.id, report.id), () => setConfirming(false));

  const months = report?.months.map((month) => formatDmy(`${month}-01`).slice(3)).join(', ') ?? '';
  const open = report ? report.rows.filter((row) => row.differs && row.accepted === null) : [];
  const missing = report ? report.groups.filter((group) => group.state === 'missing') : [];
  const unproved = report ? report.groups.filter((group) => group.state === 'unproved' && group.accepted === null) : [];
  const clear = !!report && report.current && report.open === 0 && missing.length === 0 && unproved.length === 0;
  const ready = clear && !running;
  const money = (minor: number) => formatMoney(minor / 10 ** view.minorScale, company.currency);

  const rules = (group: OvertimeRulesPlanGroup) => {
    const r = group.rules;
    const yes = (on: boolean) => (on ? t('on') : t('off'));
    const rounding = r.rounding.mode === 'none' ? t('roundNone') : r.rounding.mode === 'up' ? t('roundUp', { step: r.rounding.step ?? 0 })
      : r.rounding.mode === 'down' ? t('roundDown', { step: r.rounding.step ?? 0 }) : t('roundNearest', { step: r.rounding.step ?? 0 });
    return t('groupRules', { before: yes(r.beforeShift), after: yes(r.afterShift), midnight: yes(r.splitAtMidnight), offset: yes(r.offsetLateness),
      exception: yes(r.showLatenessExceptionAfterOffset), rounding });
  };
  const daysLeft = (days: OvertimeRulesNotCompared) => Object.values(days).reduce((sum, n) => sum + n, 0);
  const leftList = (days: OvertimeRulesNotCompared) => (
    <ul className="mt-1 list-disc pl-5">
      {OVERTIME_DAY_UNAVAILABLE.flatMap((why) => (days[why] ? [<li key={why}>{t('notComparedLine', { days: days[why], reason: unavailable(why) })}</li>] : []))}
    </ul>
  );
  const quantity = ({ name, unit, paid, proposed }: OvertimeRulesReportRow['quantities'][number]) => {
    const item = name ?? t('quantityUnnamed');
    if (paid === null) {
      const values = { item, proposed };
      return unit === 'minutes' ? t('quantityMinutesUnpaid', values) : unit === 'hours' ? t('quantityHoursUnpaid', values) : t('quantityDaysUnpaid', values);
    }
    const values = { item, paid, proposed };
    return unit === 'minutes' ? t('quantityMinutes', values) : unit === 'hours' ? t('quantityHours', values) : t('quantityDays', values);
  };
  const statusCell = (row: OvertimeRulesReportRow) => {
    if (row.differs) return row.accepted === null ? t('reasonNeeded') : t('accepted', { reason: row.accepted });
    if (row.daysCompared === 0) return t('notCompared');
    return daysLeft(row.notCompared) > 0 ? t('noDifferenceCompared') : t('noDifference');
  };
  const amountCell = (row: OvertimeRulesReportRow) => {
    if (row.daysCompared === 0 && !row.differs) return t('notCompared');
    // One day without an amount leaves the total unknown, also beside days with a quantity. When only what was paid is not
    // known, the quantities with the pattern's rules are, and they are shown.
    if (row.amount === 'unavailable' && !row.quantities.some((item) => item.paid === null)) return t('amountUnknown');
    // Payroll prices a quantity when it runs, with that run's rates: there is no amount to show, and none is made up.
    if (row.quantities.length > 0) return (
      <>
        {row.quantities.map((item) => <p key={`${item.name}:${item.unit}`}>{quantity(item)}</p>)}
        <p className="text-xs text-muted-foreground">{t('pricedInPayroll')}</p>
      </>
    );
    if (row.paidMinorUnits === null || row.proposedMinorUnits === null) return row.differs ? t('amountUnknown') : t('amountSame');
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
                  : report.days === 0
                    ? t('nothingCompared', { company: company.name, months })
                    : t('scope', { company: company.name, months, employees: report.employees, days: report.days })}
                {report.days === 0 && clear ? ` ${t('nothingOpen')}` : ''}
              </p>
              {!report.current && <p role="note" className="text-sm text-amber-800 dark:text-amber-200">{t('stale')}</p>}
              {daysLeft(report.notCompared) > 0 && (
                <div className="text-sm text-muted-foreground" data-testid="overtime-rules-not-compared">
                  <p>{t('notComparedTitle', { days: daysLeft(report.notCompared) })}</p>
                  {leftList(report.notCompared)}
                </div>
              )}
              {missing.length > 0 && (
                <p role="alert" className="text-sm text-destructive">
                  {t('groupsMissing', { groups: missing.map((group) => group.name).join(', '), date: formatDmy(report.effectiveFrom) })}
                </p>
              )}

              {report.groups.length > 0 && (
                <details className="rounded-md border border-border" open={report.groups.some((g) => g.state !== 'ready' || g.patterns.some((p) => p.state !== 'same' || p.copy))}>
                  <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{t('planTitle')}</summary>
                  <div className="space-y-3 border-t border-border p-3">
                    <p className="text-xs text-muted-foreground">{t('planHint')} <Link href={PATTERNS} className="text-primary hover:underline">{t('openPatterns')}</Link></p>
                    {report.groups.map((group) => (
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
                        {group.patterns.length === 0 && <p>{t('groupNoPattern')}</p>}
                        {group.state === 'unproved' && <p>{group.accepted === null ? t('groupUnproved') : t('accepted', { reason: group.accepted })}</p>}
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {unproved.length > 0 && report.current && (
                <fieldset className="space-y-2 rounded-md border border-border p-3">
                  <legend className="px-1 text-sm font-medium">{t('groupsTitle')}</legend>
                  <p className="text-sm">{t('groupsHint')}</p>
                  {unproved.map((group) => (
                    <label key={group.ruleId} className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-primary" checked={chosenGroups.includes(group.ruleId)} disabled={pending}
                        onChange={(e) => setChosenGroups((ids) => (e.target.checked ? [...ids, group.ruleId] : ids.filter((id) => id !== group.ruleId)))} />
                      <span>{group.name}</span>
                    </label>
                  ))}
                  <label className="grid gap-1 text-sm">
                    <span className="font-medium">{t('groupReasonLabel')}</span>
                    <textarea className={inputCls} rows={2} maxLength={500} value={groupReason} onChange={(e) => setGroupReason(e.target.value)} disabled={pending} />
                  </label>
                  <button type="button" className={btnGhost} onClick={acceptGroups} disabled={pending || chosenGroups.length === 0 || !groupReason.trim()}>{t('acceptGroups', { n: chosenGroups.length })}</button>
                </fieldset>
              )}

              {report.rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="pb-2 text-left text-sm font-medium">{t('tableTitle', { shown: report.rows.length, listed: report.listed, employees: report.employees, differing: report.differing })}</caption>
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
                                        {day.minutesDeducted ? ` ${t('dayDeducted', { minutes: day.minutesDeducted })}` : ''}
                                        {day.reason && day.proposedMinutes !== null ? ` ${unavailable(day.reason)}` : ''}
                                      </li>
                                    ))}
                                  </ul>
                                </details>
                              )}
                              {daysLeft(row.notCompared) > 0 && (
                                <details className="mt-1 text-xs text-muted-foreground">
                                  <summary className="cursor-pointer">{t('notComparedDays', { days: daysLeft(row.notCompared) })}</summary>
                                  {leftList(row.notCompared)}
                                </details>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-right align-top tabular-nums">{row.paidMinutes}</td>
                            <td className="px-3 py-1.5 text-right align-top tabular-nums">{row.proposedMinutes}</td>
                            <td className={`px-3 py-1.5 text-right align-top font-medium tabular-nums ${row.differs ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{signed(change)}</td>
                            <td className="px-3 py-1.5 align-top">{amountCell(row)}</td>
                            <td className="px-3 py-1.5 align-top">{statusCell(row)}</td>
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
