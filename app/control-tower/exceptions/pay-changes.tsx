import type { getFormatter, getLocale } from 'next-intl/server';
import Link from '@/components/intent-link';
import { ActionButton } from '@/components/ui/action-button';
import { Fold } from '@/components/ai-centre/fold';
import { ErrorBanner, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import type { SessionContext } from '@/db/client';
import { openPayChangeMonths, salaryLoopPage, type SalaryLoopPage, type SwingFlagView } from '@/core/loops/payroll-cycle-views';
import { swingFlagGroups } from '@/core/loops/grouped-dispositions';
import { swingFlagEvidence, type Evidence } from '@/core/payroll-learning/evidence';
import { acknowledgeCheckAction, disposeSwingGroupAction, recordSwingDispositionAction } from '../loops/payroll-cycle/actions';
import type { Words } from '../teams/team-parts';
import { PAY_CHANGES_ID, isPayMonth, payChangesHref } from './pay-changes-href';

/** Exceptions › Unusual changes in net pay (owner, 27 December 2026; the former Salary payroll page's one decision).
 *
 * The Salary loop flags a person whose net pay moved more than their company's limit against last month. Payroll HR says
 * whether each change was expected or is a real problem: a group moved by the same thing in one press, having seen the
 * people in it, or one person at a time. One month at a time, the newest with a change to decide first; a person's usual
 * range is shown where learning is on (core/payroll-learning/evidence.ts). Read only for companies whose payroll the viewer
 * administers (core/loops/payroll-cycle-views.ts), under their row-level security. A decision records what the person said
 * and changes no pay; an exception for the same person is still decided on its own, in the list below (owner decision 28).
 * With nothing to decide and no month asked for, nothing is read beyond the months and the section is not shown.
 * `t`: aiCentre.exceptions.payChanges; `tc`: aiCentre.payrollCycle; `tn`: aiCentre.payrollLearning. */
const ERRORS = ['invalid', 'refused', 'changed', 'already', 'failed', 'own'] as const;
const SAVED = ['disposition', 'grouped', 'acknowledged'] as const;
const DECISIONS = ['expected', 'problem'] as const;
const TARGET = 'pointer-coarse:min-h-11';
/** Groups open by themselves while there are few enough groups and people to read at a glance. */
const OPEN_GROUPS = 2, OPEN_PEOPLE = 5;

export type PayChangesQuery = Readonly<{ payMonth?: string; payError?: string; paySaved?: string }>;
export type PayChangesView = Readonly<{ months: Awaited<ReturnType<typeof openPayChangeMonths>>; page: SalaryLoopPage; evidence: ReadonlyMap<string, Evidence> }>;

/** The section's reads, or null when there is nothing to show. */
export async function readPayChanges(s: SessionContext, query: PayChangesQuery): Promise<PayChangesView | null> {
  const months = await openPayChangeMonths(s), period = isPayMonth(query.payMonth) ? query.payMonth : months[0]?.period;
  if (!period) return null;
  const page = await salaryLoopPage(s, { period });
  // A learning read that fails leaves the changes without a usual range; it never stops the page.
  const evidence = await swingFlagEvidence(s, { period, flags: page.flags.map(flag => ({ companyId: flag.companyId, employmentId: flag.employmentId })) })
    .catch(() => new Map<string, Evidence>());
  return Object.freeze({ months, page, evidence });
}

type Shown = Readonly<{ t: Words; tc: Words; tn: Words; f: Awaited<ReturnType<typeof getFormatter>>; locale: Awaited<ReturnType<typeof getLocale>> }>;
export function PayChanges({ view, query, t, tc, tn, f, locale }: Shown & Readonly<{ view: PayChangesView; query: PayChangesQuery }>) {
  const { page, months, evidence } = view, groups = swingFlagGroups(page.flags), flags = new Map(page.flags.map(flag => [flag.caseId, flag]));
  const waiting = groups.reduce((sum, group) => sum + group.members.length, 0);
  const decided = page.flags.filter(flag => flag.disposition), others = months.filter(item => item.period !== page.period);
  const error = ERRORS.find(code => code === query.payError), saved = SAVED.find(code => code === query.paySaved);
  const month = (period: string) => formatPayPeriodMonth(period, locale);
  const percent = (bp: number) => f.number(bp / 10_000, { style: 'percent', maximumFractionDigits: 1 });
  const money = (value: number) => f.number(value / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // A pay item is named as the catalogue names it now.
  const pattern = (value: string) => value.startsWith('cause:') ? tc(`causes.${value.slice(6)}`)
    : page.patternNames[value] ? tc('patternItem', { item: page.patternNames[value] }) : tc('patternUnknown');
  const who = (flag: SwingFlagView) => flag.personName ?? tc('flags.unnamed');
  const change = (flag: SwingFlagView) => tc(flag.direction === 'down' ? 'flags.down' : 'flags.up', { swing: percent(flag.swingBp) });
  const stay = <><input type="hidden" name="back" value="salary" /><input type="hidden" name="period" value={page.period} /></>;
  return (
    <section id={PAY_CHANGES_ID} aria-labelledby="pay-changes-heading" data-exceptions-group="pay-changes" data-pay-month={page.period} className="scroll-mt-4 space-y-3">
      <h2 id="pay-changes-heading" className="text-base font-semibold">{t('title')} <span className="font-normal text-muted-foreground">· {month(page.period)}</span></h2>
      <ErrorBanner message={error ? tc(`errors.${error}`) : undefined} />
      {saved && <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">{tc(`saved.${saved}`)}</p>}
      <p className="text-sm text-muted-foreground">{groups.length ? t('help') : t('none', { month: month(page.period) })}
        {others.length > 0 && <span data-pay-other-months className="block">{t('otherMonths')}{' '}
          {others.map((item, index) => <span key={item.period}>{index > 0 && ' · '}<Link href={payChangesHref(item.period)} className="text-primary hover:underline">{month(item.period)} ({item.open})</Link></span>)}</span>}</p>

      {groups.map(group => (
        <Fold key={`${group.companyId}:${group.pattern}`} data-swing-group={group.pattern} open={groups.length <= OPEN_GROUPS && waiting <= OPEN_PEOPLE}
          heading={tc('groups.heading', { pattern: pattern(group.pattern), count: group.members.length })} note={group.companyName}>
          <ul data-group-evidence className="m-0 list-none divide-y divide-border p-0">
            {group.members.map(member => {
              const flag = flags.get(member.caseId)!, usual = flag.employmentId ? evidence.get(flag.employmentId) : undefined;
              return (
                <li key={member.caseId} data-swing-flag={member.caseId} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">{who(flag)} <span className="font-normal tabular-nums">· {change(flag)}</span></p>
                    {flag.causes.length > 0 && <p className="text-xs text-muted-foreground">{flag.causes.map(kind => tc(`causes.${kind}`)).join(', ')}</p>}
                    {usual && <p data-learning-evidence={usual.judgement} className="text-xs text-muted-foreground">{tn(`evidence.${usual.judgement}`, { count: usual.runs })}. {tn('range', { low: money(usual.low), high: money(usual.high) })}</p>}
                    {flag.employmentId && (
                      <details data-acknowledge-flag className="mt-1 text-xs">
                        <summary className="cursor-pointer text-primary pointer-coarse:min-h-11">{tc('acknowledge.person')}</summary>
                        <form action={acknowledgeCheckAction} className="mt-2 flex flex-wrap items-end gap-2">
                          {stay}<input type="hidden" name="target" value={flag.companyId} /><input type="hidden" name="check" value="swing:net_swing" />
                          <input type="hidden" name="scope" value="person" /><input type="hidden" name="employment" value={flag.employmentId} />
                          <label className="flex min-w-40 flex-1 flex-col gap-1"><span className="text-muted-foreground">{tc('acknowledge.reason')}</span>
                            <input name="reason" required maxLength={500} className={cn(inputCls, TARGET)} /></label>
                          <label className="flex flex-col gap-1"><span className="text-muted-foreground">{tc('acknowledge.reviewOn')}</span>
                            <input type="date" name="reviewOn" className={cn(inputCls, TARGET)} /></label>
                          <ActionButton type="submit" className={cn(btnGhost, TARGET)} aria-label={`${t('remember')} · ${who(flag)}`}>{t('remember')}</ActionButton>
                        </form>
                      </details>
                    )}
                  </div>
                  {group.members.length > 1 && <div className="flex flex-wrap gap-2">
                    {DECISIONS.map(value => (
                      <form key={value} action={recordSwingDispositionAction}>
                        <input type="hidden" name="case" value={flag.caseId} /><input type="hidden" name="disposition" value={value} /><input type="hidden" name="period" value={page.period} />
                        <ActionButton type="submit" className={cn(btnGhost, TARGET)} aria-label={`${tc(`flags.mark.${value}`)} · ${who(flag)}`}>{tc(`flags.mark.${value}`)}</ActionButton>
                      </form>
                    ))}
                  </div>}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
            {DECISIONS.map(value => {
              const label = group.members.length > 1 ? tc(`groups.mark.${value}`, { count: group.members.length }) : tc(`flags.mark.${value}`);
              return (
                <form key={value} action={disposeSwingGroupAction}>
                  {stay}<input type="hidden" name="target" value={group.companyId} /><input type="hidden" name="pattern" value={group.pattern} /><input type="hidden" name="disposition" value={value} />
                  <ActionButton type="submit" className={cn(value === 'expected' ? btnPrimary : btnGhost, TARGET)} aria-label={`${label} · ${pattern(group.pattern)}${group.companyName ? ` · ${group.companyName}` : ''}`}>{label}</ActionButton>
                </form>
              );
            })}
          </div>
        </Fold>
      ))}

      {decided.length > 0 && (
        <Fold data-pay-decided heading={t('decided', { count: decided.length })}>
          <ul className="m-0 list-none divide-y divide-border p-0">
            {decided.map(flag => (
              <li key={flag.caseId} data-swing-flag={flag.caseId} data-disposition={flag.disposition!.value} className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-2 text-sm">
                <span>{who(flag)} <span className="tabular-nums">· {change(flag)}</span>{flag.companyName && <span className="block text-xs text-muted-foreground">{flag.companyName}</span>}</span>
                <span className="text-muted-foreground">{tc(`flags.disposition.${flag.disposition!.value}`)}{flag.disposition!.by && <> · {tc('flags.by', { name: flag.disposition!.by })}</>}</span>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </section>
  );
}
