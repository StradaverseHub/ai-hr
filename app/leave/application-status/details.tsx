import { Check, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { DecideButtons } from '@/app/approvals/decide-buttons';
import { DecisionButton, DecisionForm } from '@/app/approvals/decision-gate';
import { LeaveRequestDecision, leaveTableTexts } from '@/app/approvals/leave-tables';
import { AnnualReplacementBox } from '@/components/leave/annual-replacement-box';
import { ApplicationDecision, CancelReason } from '@/components/leave/application-status-decision';
import { Badge } from '@/components/ui';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { replacementNote } from '@/lib/leave-annual-replacement-words';
import { approverKindText, durationText, leaveDatesText, levelLines, type ProgressLine, type StatusTextDeps } from '@/lib/leave-application-status';
import { leaveDisplaySplit } from '@/lib/leave-split';
import { actingDeciderName } from '@/lib/my-leave-history';
import { cn } from '@/lib/utils';
import type { ApplicationStatusDetails, ApplicationStatusRow, ApplicationTurn } from '@/packs/leave/service';
import { cancelLeaveApplicationAction, decideLeaveApplicationAction, decideLeaveApplicationCancellationAction, decideLeaveApplicationDatesAction } from './actions';

const TONE = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'default' } as const;

/** The status in the words the employee sees, and beside it how far the approval has got (board 40efe4ea, D1 and D2). In the
 *  list an application nobody has approved yet reads "Not started" (46df174c); the panel (`inline`) gives the two numbers. */
export async function ApplicationStatusWord({ row, inline = false }: { row: ApplicationStatusRow; inline?: boolean }) {
  const t = await getTranslations('leaveApplicationStatus');
  const tStatus = await getTranslations('leave.status');
  const tReplaced = await getTranslations('leave.annualReplacement');
  const replaced = replacementNote(row.replacement, (key, values) => tReplaced(key, values));
  const note = row.status === 'pending' ? (!inline && row.approvedLevels === 0 ? t('notStarted') : t('approvedOf', { done: row.approvedLevels, total: row.levels }))
    : row.cancelling ? t('cancellationWaiting') : null;
  return (
    <span className={inline ? 'flex flex-wrap items-center gap-2' : 'block'}>
      <Badge variant={row.partial ? 'warning' : TONE[row.status]} className="normal-case">{row.partial ? t('partiallyApproved') : tStatus(row.status)}</Badge>
      {replaced?.adjusted && <Badge className={cn('normal-case', inline ? '' : 'ml-1.5')} data-testid="leave-adjusted">{replaced.adjusted}</Badge>}
      {note && <span className={cn('text-xs text-muted-foreground', inline ? '' : 'mt-1 block')}>{note}</span>}
      {/* a57a182b — what approved Sick Leave did, in the list; the panel says it with links to the other leave. */}
      {replaced && !inline && <span className="mt-1 block text-xs text-muted-foreground" data-testid="leave-replacement">{replaced.text}</span>}
    </span>
  );
}

const DOT: Record<ProgressLine['state'], string> = {
  done: 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-600',
  rejected: 'border-destructive bg-destructive text-white',
  current: 'border-primary bg-card text-primary',
  upcoming: 'border-border bg-card text-muted-foreground',
};

function Progress({ lines }: { lines: ProgressLine[] }) {
  return (
    <ol data-testid="application-status-progress">
      {lines.map((line, i) => (
        <li key={i} data-state={line.state} aria-current={line.state === 'current' ? 'step' : undefined} className="relative flex gap-3 pb-4 last:pb-0">
          {i < lines.length - 1 && <span aria-hidden className="absolute bottom-0 left-[0.8125rem] top-7 w-0.5 bg-border" />}
          <span aria-hidden className={cn('grid size-7 shrink-0 place-items-center rounded-full border-2 text-xs font-semibold tabular-nums', DOT[line.state])}>
            {line.state === 'done' ? <Check className="size-4" /> : line.state === 'rejected' ? <X className="size-4" /> : line.level}
          </span>
          <span className="min-w-0 pt-0.5">
            <span className="block break-words text-sm font-medium">{line.label}</span>
            {line.detail && <span className={cn('block text-xs', line.state === 'current' ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>{wholeDates(line.detail)}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A date is never broken over two lines at its hyphen ("03-" / "Feb-2027" on a phone). */
const wholeDates = (value: ReactNode) => typeof value !== 'string' ? value
  : value.split(/(\d{2}-[A-Z][a-z]{2}-\d{4})/).map((part, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,9rem)_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="m-0 whitespace-pre-line break-words font-medium">{wholeDates(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Board 40efe4ea — VIEW DETAILS: one application, whole, and every level of its approval: done, waiting now, still to come.
 * Rendered on the server from the page's own snapshot. At its foot HR decides what waits: a pending application, its dates, or a
 * request to cancel approved leave (46df174c), and cancels a pending or approved application for the employee (0c66303a).
 */
export async function ApplicationDetails({ details, text, hrefOf }: { details: ApplicationStatusDetails; text: StatusTextDeps;
  /** The address of this list with another application's panel open (a57a182b). */
  hrefOf: (requestId: string) => string }) {
  const t = await getTranslations('leaveApplicationStatus');
  const { row, rejection, perDateOutcome: outcome, cancellation, cancelled, decision } = details;
  const tReplaced = await getTranslations('leave.annualReplacement');
  const replaced = replacementNote(row.replacement, (key, values) => tReplaced(key, values));
  const now = new Date();
  const dates = (list: readonly string[]) => list.map(formatDmy).join(', ');
  const datesAndReasons = (list: readonly { date: string; reason: string | null }[]) => list.map((d) => (d.reason ? `${formatDmy(d.date)}: ${d.reason}` : formatDmy(d.date))).join('\n');
  // fef49b9a — leave the balance covered only in part: how many of its days are paid and how many are not.
  const split = leaveDisplaySplit({ leaveTypeName: row.leaveType, days: row.days, unpaidDays: details.unpaid?.days, unpaidTypeName: details.unpaid?.leaveType, unpaidFallbackLabel: text.tLeave('unpaidPortionLabel') });
  const facts: [string, ReactNode][] = [
    [t('col.leaveType'), row.emergencyPart ? `${row.leaveType}\n${text.tLeave('emergency.groupLabel')}` : row.leaveType],
    [t('col.leaveDate'), leaveDatesText(text.t, row.startDate, row.endDate)],
    [t('col.duration'), split.length > 1 ? `${durationText(text.t, row)}\n${split.map((part) => `${part.label} ${formatDays(part.days)}`).join(' · ')}` : durationText(text.t, row)],
    [t('panel.applied'), formatDmyTime(details.submittedAt ?? row.appliedAt)],
    [text.tLeave('filters.reference'), `#${row.id.slice(0, 8)}`],
    [t('panel.reason'), details.reason ?? '—'],
  ];
  if (details.remark) facts.push([t('panel.remark'), details.remark]);
  facts.push([t('panel.document'), details.documentName
    ? <a key="document" href={`/me/leave/attachment/${row.id}?inline=1`} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4">{details.documentName}</a>
    : '—']);
  if (rejection?.reason) facts.push([t('panel.rejectionReason'), rejection.reason]);
  if (rejection && rejection.dates.length > 0) facts.push([t('panel.rejectedDates'), datesAndReasons(rejection.dates)]);
  if (outcome) {
    if (outcome.approved.length > 0) facts.push([t('panel.approvedDates'), dates(outcome.approved)]);
    if (outcome.rejected.length > 0) facts.push([t('panel.rejectedDates'), datesAndReasons(outcome.rejected)]);
    if (outcome.cancelled?.length) facts.push([t('panel.cancelledDates'), dates(outcome.cancelled)]);
  }

  // ── The approval, from Submitted to the last level, then a cancellation that has already happened ─────────────────────
  const lines: ProgressLine[] = [];
  if (details.originKnown) {
    lines.push({ state: 'done', level: null, label: details.submittedByName ? t('submittedOnBehalf', { name: details.submittedByName }) : t('submitted'), detail: details.submittedAt ? formatDmyTime(details.submittedAt) : null });
    lines.push(...levelLines(details.approval, details.submittedAt, row.status === 'pending', now, text));
  }
  if (decision) {
    const rejected = row.status === 'rejected', who = decision.decidedByName ? actingDeciderName(text.tLeave, decision.decidedByName, decision.actingMode, decision.onBehalfOfName) : null;
    lines.push({ state: rejected ? 'rejected' : 'done', level: null, label: who ?? t('kind.other'), detail: decision.decidedAt ? t(rejected ? 'rejectedAt' : 'approvedAt', { time: formatDmyTime(decision.decidedAt) }) : null });
  }
  if (cancelled) {
    lines.push({
      state: 'done', level: null, detail: cancelled.at ? formatDmyTime(cancelled.at) : null,
      label: cancelled.automatic ? t('panel.cancelledAutomatically') : cancelled.byName ? t('panel.cancelledBy', { name: cancelled.byName }) : t('panel.cancelled'),
    });
  } else if (row.status === 'cancelled') lines.push({ state: 'done', level: null, label: t('panel.cancelled'), detail: null });

  const heading = 'text-sm font-semibold';
  return (
    <div className="space-y-5" data-testid="application-status-details" data-request-id={row.id}>
      <ApplicationStatusWord row={row} inline />
      {replaced && (
        <p className="text-sm text-muted-foreground" data-testid="leave-replacement">
          {wholeDates(replaced.text)}
          {replaced.others.map((other) => (
            <span key={other.id}>{' · '}<Link href={hrefOf(other.id)} scroll={false} prefetch={false} className="font-medium text-primary underline underline-offset-4"
              aria-label={tReplaced('viewLabel', { type: tReplaced(row.replacement?.replacedBy ? 'approvedLeave' : 'annualLeave'), period: other.period })}>{tReplaced('view')}</Link></span>
          ))}
        </p>
      )}
      <Facts rows={facts} />
      <section className="space-y-3">
        <h3 className={heading}>{t('panel.progress')}</h3>
        {!details.originKnown && <p className="text-sm text-muted-foreground">{t('panel.originUnknown')}</p>}
        <Progress lines={lines} />
      </section>
      {(cancellation || cancelled?.requestedAt) && (
        <section className="space-y-3" data-testid="application-status-cancellation">
          <h3 className={heading}>{t('panel.cancellation')}</h3>
          <Facts rows={[
            [t('panel.cancelRequested'), formatDmyTime(cancellation?.requestedAt ?? cancelled?.requestedAt)],
            ...(cancellation?.dates.length ? [[t('panel.cancelDates'), dates(cancellation.dates)] as [string, ReactNode]] : []),
            [t('panel.cancelReason'), cancellation?.reason ?? cancelled?.reason ?? '—'],
          ]} />
          {cancellation && <Progress lines={levelLines(cancellation.levels, cancellation.requestedAt, true, now, text)} />}
        </section>
      )}
      {/* Above the buttons, as the sketch: what an approval takes out of approved Annual Leave, or what stops it. */}
      <AnnualReplacementBox preview={details.annualReplacement} typeName={row.leaveType} audience={!row.turn?.barred ? 'approver' : row.turn.barred === 'own' ? 'own' : 'other'} last={row.approvedLevels + 1 >= row.levels} />
      {(row.turn || details.cancellable) && (
        // One after the other: while one of them is on its way no other is sent.
        <ApplicationDecision key={row.id}>
          <div className="space-y-5">
            {row.turn && <Decision details={details} turn={row.turn} text={text} />}
            {details.cancellable && <CancelLeave row={row} gives={details.cancellable} />}
          </div>
        </ApplicationDecision>
      )}
    </div>
  );
}

/** The page keeps its own address and order (components/leave/application-status-decision.tsx). */
const NO_NAV = { category: '', sort: '' };
/**
 * 46df174c — Approve and Reject for this one application, the ones of Approvals, or why this HR administrator does not decide it.
 * What stands here is an offer: the decision checks everything again (core/leave-application-decisions.ts).
 */
async function Decision({ details: { row, reason, remark, dates, cancellation }, turn, text }: { details: ApplicationStatusDetails; turn: ApplicationTurn; text: StatusTextDeps }) {
  const tDecide = await getTranslations('leaveApplicationStatus.decide');
  const fields = { expectedStep: turn.stepIndex === null ? '' : String(turn.stepIndex) };
  return (
    <section className="space-y-3 border-t border-border pt-4" data-testid="application-status-decide">
      {turn.barred ? <p className="text-sm text-muted-foreground">{tDecide(`panel.${turn.barred}`)}</p> : (
        <>
          {turn.insteadOf && <p className="text-sm text-amber-700 dark:text-amber-400">{tDecide('panel.insteadOf', { kind: approverKindText(text.t, turn.insteadOf) })}</p>}
          {cancellation ? (
            <DecideButtons action={decideLeaveApplicationCancellationAction} id={cancellation.id} nav={NO_NAV} fields={fields}
              labels={{ yourRequest: '', approve: tDecide('panel.approveCancellation'), reject: tDecide('panel.rejectCancellation') }} />
          ) : (
            <LeaveRequestDecision row={{ id: row.id, employeeRemark: remark, reason }} dates={dates} texts={await leaveTableTexts()} nav={NO_NAV}
              on={{ whole: decideLeaveApplicationAction, dates: decideLeaveApplicationDatesAction, fields }} />
          )}
        </>
      )}
    </section>
  );
}

/**
 * 0c66303a — CANCEL LEAVE: HR cancels this application for the employee, at once and without an approval. It says before the button which
 * days go back. Every rule is asked again when it is sent (core/leave.ts adminCancelLeave): closed payroll, for example, is only known there.
 */
async function CancelLeave({ row, gives: { days, leaveType } }: { row: ApplicationStatusRow; gives: NonNullable<ApplicationStatusDetails['cancellable']> }) {
  const tCancel = await getTranslations('leaveApplicationStatus.cancel');
  return (
    <section className="space-y-3 border-t border-border pt-4" data-testid="application-status-cancel">
      <h3 className="text-sm font-semibold">{tCancel('title')}</h3>
      <p className="text-sm">
        {days > 0 ? tCancel('back', { days, leaveType: leaveType ?? row.leaveType }) : tCancel('none')}
        {row.emergencyPart && ` ${tCancel('part')}`}
        {/* a57a182b, owner decision D3. */}
        {(row.replacement?.replaced.length ?? 0) > 0 && ` ${tCancel('annualLeave')}`}
      </p>
      <DecisionForm action={cancelLeaveApplicationAction} className="space-y-3">
        <input type="hidden" name="id" value={row.id} />
        <CancelReason label={tCancel('reason')} placeholder={tCancel('placeholder')} />
        {/* Beside Approve it is not the first thing to press. */}
        <DecisionButton variant={row.turn && !row.turn.barred ? 'outline' : 'default'} className="ml-auto flex">{tCancel('button')}</DecisionButton>
      </DecisionForm>
    </section>
  );
}
