import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui';
import { formatDays } from '@/lib/day-format';
import { approverKindText, durationText } from '@/lib/leave-application-status';
import { spacedDate } from '@/lib/leave-details';
import { ANNUAL_REPLACEMENT_REASONS } from '@/lib/leave-annual-replacement';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { spacedDateTime, type DatedAmount, type HistoryEntry } from '@/lib/leave-history-view';
import { actingDeciderName } from '@/lib/my-leave-history';
import { poolBadges } from '@/lib/shared-leave-balance';
import { cn } from '@/lib/utils';
import type { LeaveHistoryLine, LeaveHistoryStatus } from '@/packs/leave/service';
import type { ApplicationBalance, BalancePeriod, HistoryTabData } from './history-data';
import type { HistoryWords } from './history-words';

type Details = NonNullable<NonNullable<HistoryTabData['open']>['details']>;
const DASH = '—';
const TONE: Record<LeaveHistoryStatus, 'warning' | 'success' | 'danger' | 'default'> = {
  pending: 'warning', approved: 'success', rejected: 'danger', withdrawn: 'default', cancelled: 'default', partiallyCancelled: 'default',
};

/** An application's status in a pill: the same word and colour in the table and in the panel. */
export function LeaveHistoryStatusPill({ status, label }: { status: LeaveHistoryStatus; label: string }) {
  return <Badge variant={TONE[status]} className="normal-case" data-status={status}>{label}</Badge>;
}
/** The same, with "Adjusted" beside it on an approved application that approved Sick Leave took dates from (a57a182b). */
export function LeaveHistoryStatusOf({ line, label, adjusted }: { line: Pick<LeaveHistoryLine, 'status' | 'adjusted'>; label: string; adjusted: string }) {
  if (!line.adjusted) return <LeaveHistoryStatusPill status={line.status} label={label} />;
  return <span className="inline-flex flex-wrap items-center gap-1.5"><LeaveHistoryStatusPill status={line.status} label={label} /><Badge className="normal-case" data-testid="leave-adjusted">{adjusted}</Badge></span>;
}

function Section({ title, caption, testId, children }: { title: string; caption?: string; testId: string; children: ReactNode }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {caption && <p className="text-xs text-muted-foreground" data-testid={`${testId}-caption`}>{caption}</p>}
      </div>
      {children}
    </section>
  );
}

/** A label and its value on one line, each line ruled off from the next. */
function Facts({ rows }: { rows: { key: string; label: string; value: ReactNode }[] }) {
  return (
    <dl className="divide-y divide-border border-y border-border text-sm">
      {rows.map((row) => (
        <div key={row.key} className="grid grid-cols-[minmax(7rem,11rem)_minmax(0,1fr)] gap-x-4 py-2">
          <dt className="text-muted-foreground [overflow-wrap:anywhere]">{row.label}</dt>
          <dd className="m-0 whitespace-pre-line font-medium [overflow-wrap:anywhere]" data-fact={row.key}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Board acb42d8f — VIEW DETAILS on Leave History: one application, whole. What it was, what was taken and what it was deducted
 * from, the balance of its leave type, every approval level with the approver's own remark, and what the employee wrote and
 * attached. Rendered on the server from the page's own snapshot; every figure arrives worked out. Nothing in it changes a record.
 */
export async function HistoryDetails({ details, words, retryHref, hrefOf }: {
  details: Details;
  words: HistoryWords;
  /** This address again: the balance section offers it when its read failed. */
  retryHref: string;
  /** The address of another application on this page (a57a182b). */
  hrefOf: (requestId: string) => string;
}) {
  const t = await getTranslations('admin.leaveManagement.history');
  const ts = await getTranslations('leaveApplicationStatus');
  const tReplaced = await getTranslations('leave.annualReplacement');
  const { line, days } = details;
  const types = [...new Set(line.members.map((m) => m.leaveType))];
  // Leave for a part of a day says which part, when the application is one part itself.
  const portion = line.members.length === 1 && line.members[0].durationType !== 'full_day' && line.members[0].unit === 'day' ? durationText((key, values) => ts(key, values), line.members[0]) : null;
  // The dates need their year only when the leave runs over the end of one.
  const crosses = line.startDate.slice(0, 4) !== line.endDate.slice(0, 4);
  const dated = (amount: DatedAmount) => (amount.dates?.length ? t('amountDates', { amount: words.amounts(amount.amounts), dates: words.dates(amount.dates, crosses) }) : words.amounts(amount.amounts));

  return (
    <div className="space-y-6" data-testid="leave-history-details" data-request-id={line.requestId}>
      <Section title={t('sectionLeave')} testId="leave-history-leave">
        <Facts rows={[
          { key: 'type', label: t('colLeaveType'), value: line.emergency && types.length > 1 ? t('emergencyNote', { parts: types.join(' + ') }) : line.leaveType },
          { key: 'reference', label: t('colReference'), value: <span className="font-mono text-xs">{line.reference}</span> },
          { key: 'appliedOn', label: t('colAppliedOn'), value: spacedDate(line.appliedOn) },
          { key: 'period', label: t('colPeriod'), value: words.range(line.startDate, line.endDate) },
          { key: 'duration', label: t('colDuration'), value: portion ? `${words.amounts(line.applied)} · ${portion}` : words.amounts(line.applied) },
          { key: 'status', label: t('colStatus'), value: <LeaveHistoryStatusOf line={line} label={t(`status_${line.status}`)} adjusted={tReplaced('adjusted')} /> },
        ]} />
      </Section>

      <Section title={t('sectionDays')} testId="leave-history-days">
        <Facts rows={[
          { key: 'taken', label: t('daysTaken'), value: typeof days.taken === 'string' ? t(`note_${days.taken}`) : dated(days.taken) },
          ...(days.notYetTaken ? [{ key: 'notYetTaken', label: t('note_notYetTaken'), value: dated(days.notYetTaken) }] : []),
          ...(days.cancelled ? [{ key: 'cancelled', label: t('status_cancelled'), value: t('amountDates', { amount: words.amounts(days.cancelled.amounts), dates: words.periods(days.cancelled.periods, crosses) }) }] : []),
          { key: 'deductedFrom', label: t('daysDeductedFrom'), value: days.deductedFrom.length === 0 ? t(days.taken === 'notWorkedOut' ? 'note_notWorkedOut' : 'notDeducted')
            : days.deductedFrom.map((d) => t('deductedLine', { type: d.leaveType, amount: words.amount(d) })).join('\n') },
        ]} />
        {days.notSplit && <p className="text-xs text-muted-foreground">{t('notSplit')}</p>}
        {days.imported && <p className="text-xs text-muted-foreground">{t('imported')}</p>}
      </Section>

      <BalanceSection balance={details.balance} words={words} retryHref={retryHref} />

      <Section title={t('sectionApproval')} testId="leave-history-approval">
        {details.history.imported && <p className="text-sm text-muted-foreground" data-testid="leave-history-imported">{t('importedHistory')}</p>}
        <Timeline entries={details.history.entries} words={words} hrefOf={hrefOf} />
      </Section>

      <Section title={t('sectionApplication')} testId="leave-history-application">
        <Facts rows={[
          { key: 'reason', label: t('reason'), value: details.reason ?? DASH },
          { key: 'remark', label: t('remark'), value: details.remark ?? DASH },
          { key: 'documents', label: t('documents'), value: details.documents.length === 0 ? DASH : (
            <ul className="space-y-1">
              {details.documents.map((d, i) => (
                <li key={`${d.requestId}-${i}`}><a href={`/me/leave/attachment/${d.requestId}?inline=1`} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4">{d.fileName}</a></li>
              ))}
            </ul>
          ) },
        ]} />
      </Section>
    </div>
  );
}

// ─── The balance ─────────────────────────────────────────────────────────────────────────────────────────────

/** The balance of the application's leave type, with Leave Entitlement's own names and figures, and always the date it stands at. */
async function BalanceSection({ balance, words, retryHref }: { balance: ApplicationBalance; words: HistoryWords; retryHref: string }) {
  const t = await getTranslations('admin.leaveManagement.history');
  const tw = await getTranslations('admin.leaveManagement');
  const tf = await getTranslations(LEAVE_FIGURE_NS);
  const tInq = await getTranslations('leave.inquiry');
  const tMe = await getTranslations('me.leaveBalanceTable');
  const yearOf = (p: Pick<BalancePeriod, 'cycleStart' | 'cycleEnd'>) => (p.cycleStart.endsWith('-01-01') ? p.cycleStart.slice(0, 4) : words.range(p.cycleStart, p.cycleEnd));
  const type = balance.leaveType;
  const caption = balance.kind === 'row' || balance.kind === 'shared'
    ? t(balance.period.ended ? 'balanceAsAt' : 'balanceAsOf', { type, year: yearOf(balance.period), date: spacedDate(balance.period.asOf) })
    : balance.kind === 'notStarted' ? t('balanceYear', { type, year: yearOf(balance.period) }) : type;

  const said = 'rounded-md bg-muted/60 px-3 py-2 text-sm';
  const body = () => {
    if (balance.kind === 'failed') return <div role="alert" className="flex flex-wrap items-center gap-x-3 text-sm"><span>{t('balanceFailed')}</span><Link href={retryHref} scroll={false} className="text-primary underline underline-offset-4">{tw('retry')}</Link></div>;
    if (balance.kind === 'none') return <p className={said}>{t('balanceNone')}</p>;
    if (balance.kind === 'notStarted') return <p className={said}>{t('balanceNotStarted', { year: yearOf(balance.period) })}</p>;
    if (balance.kind === 'beforeJoining') return <p className={said}>{t('balanceBeforeJoining')}</p>;
    if (balance.kind === 'shared') return <p className={said}>{t('balanceShared', { pool: balance.pool, available: words.amount({ unit: balance.unit, amount: balance.available }) })}</p>;
    const { row } = balance;
    const figures: { key: string; label: string; value: string; note?: string; strong?: boolean; alarm?: boolean }[] = [
      { key: 'fullEntitlement', label: tw('colAnnualEntitlement'), value: formatDays(row.fullEntitlement) },
      { key: 'ytdEntitled', label: tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled), value: formatDays(row.ytdEntitled) },
      { key: 'broughtForward', label: tInq('colBroughtForward'), value: formatDays(row.broughtForward) },
      ...(row.forfeitedBf ? [{ key: 'forfeitedBf', label: tw('colExpiredBf'), value: formatDays(row.forfeitedBf) }] : []),
      { key: 'adjustment', label: tMe('colAdjustment'), value: formatDays(row.adjustment) },
      { key: 'taken', label: tw('colLeaveTaken'), value: formatDays(row.taken), note: balance.notYetTaken === null ? undefined : t('balanceNotYetTaken', { v: formatDays(balance.notYetTaken) }) },
      ...poolBadges(row.sharedBalance, 'share').map((c) => ({ key: `share-${c.code || c.leaveType}`, label: t('balanceUsedBy', { type: c.leaveType }), value: formatDays(c.share), note: t('balanceShares', { type: c.leaveType }) })),
      { key: 'pending', label: tw('colPendingDuration'), value: formatDays(row.pending) },
      ...(row.overutilized ? [{ key: 'overutilized', label: tMe('colOverutilized'), value: formatDays(row.overutilized), alarm: true }] : []),
      { key: 'available', label: tf(LEAVE_FIGURE_LABEL_KEY.available), value: words.amount({ unit: balance.unit, amount: row.available }), strong: true, alarm: row.available < 0 },
    ];
    return (
      <dl className="divide-y divide-border border-y border-border text-sm">
        {figures.map((f) => (
          <div key={f.key} className={cn('grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-2 py-2', f.strong && 'bg-primary/10 font-semibold')}>
            <dt className={cn('min-w-0 [overflow-wrap:anywhere]', !f.strong && 'text-muted-foreground')}>
              {f.label}
              {f.note && <span className="block text-xs text-muted-foreground" data-note={f.key}>{f.note}</span>}
            </dt>
            <dd className={cn('m-0 whitespace-nowrap text-right tabular-nums', !f.strong && 'font-medium', f.alarm && 'text-destructive')} data-figure={f.key}>{f.value}</dd>
          </div>
        ))}
      </dl>
    );
  };
  return (
    <Section title={t('sectionBalance')} caption={caption} testId="leave-history-balance">
      <div data-kind={balance.kind}>{body()}</div>
    </Section>
  );
}

// ─── The approval history ────────────────────────────────────────────────────────────────────────────────────

const DOT: Record<'approved' | 'rejected' | 'pending' | 'none', string> = {
  approved: 'border-emerald-600 bg-emerald-600 dark:border-emerald-500 dark:bg-emerald-500',
  rejected: 'border-destructive bg-destructive',
  pending: 'border-amber-500 bg-card',
  none: 'border-muted-foreground/60 bg-muted-foreground/60',
};
const dotOf = (e: HistoryEntry) => (e.outcome === 'approved' || e.outcome === 'rejected' || e.outcome === 'pending' ? DOT[e.outcome] : e.outcome === 'notReached' ? 'border-border bg-card' : DOT.none);

/** Why the dates went, in the reader's language. A reason this build does not know still says what kind of event it was. */
const replacementReason = (t: (key: string) => string, code: string) =>
  t(`reason_${(ANNUAL_REPLACEMENT_REASONS as readonly string[]).includes(code) ? code : ANNUAL_REPLACEMENT_REASONS[0]}`);

async function Timeline({ entries, words, hrefOf }: { entries: readonly HistoryEntry[]; words: HistoryWords; hrefOf: (requestId: string) => string }) {
  const t = await getTranslations('admin.leaveManagement.history');
  const ts = await getTranslations('leaveApplicationStatus');
  const tLeave = await getTranslations('leave');
  const tReplaced = await getTranslations('leave.annualReplacement');

  const titleOf = (e: HistoryEntry): string => {
    const dates = words.dates(e.dates, true);
    switch (e.kind) {
      case 'level': case 'earlierLevel':
        return t(e.kind === 'level' ? 'entryLevel' : 'entryEarlierLevel', { level: e.level ?? 1, approver: approverKindText((key, values) => ts(key, values), e.approverKind ?? 'other'), outcome: t(`outcome_${e.outcome ?? 'pending'}`) });
      case 'decision': return t(`outcome_${e.outcome ?? 'pending'}`);
      case 'cancellation':
        return e.decided?.outcome === 'approved' ? t('entryDatesCancelled', { dates }) : t(`entryCancel_${e.decided?.outcome ?? 'pending'}`, { dates });
      case 'datesCancelled': return e.dates.length ? t('entryDatesCancelled', { dates }) : t('status_cancelled');
      case 'withdrawn': return t('status_withdrawn');
      case 'replaced': return t('entryReplaced', { dates });
      case 'replacedAnnual': return t('entryReplacedAnnual', { dates });
      default: return t(`entry_${e.kind}`);
    }
  };
  const personOf = (name: string | null, automatic: boolean) => name ?? t(automatic ? 'automatic' : 'notRecorded');
  const lineOf = (who: string, at: string | null) => (at ? `${who} · ${at.length === 10 ? spacedDate(at) : spacedDateTime(at)}` : who);

  return (
    <ol data-testid="leave-history-timeline">
      {entries.map((e, i) => {
        // Nobody has decided a level that is waiting or was never reached.
        const open = e.outcome === 'pending' || e.outcome === 'notReached';
        const decided = (e.kind === 'level' || e.kind === 'decision' || e.kind === 'earlierLevel') && !open;
        const note = e.remark ?? (decided && e.rejectedDates.length === 0 && e.actingNote === null ? t('noRemark') : null);
        return (
          <li key={i} data-entry={e.kind} data-outcome={e.outcome ?? undefined} data-level={e.level ?? undefined} className="relative flex gap-3 pb-4 last:pb-0">
            {i < entries.length - 1 && <span aria-hidden className="absolute bottom-0 left-[0.3125rem] top-4 w-0.5 bg-border" />}
            <span aria-hidden className={cn('mt-1 size-3 shrink-0 rounded-full border-2', dotOf(e))} />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-medium [overflow-wrap:anywhere]" data-part="title">{e.leaveType ? t('entryFor', { title: titleOf(e), type: e.leaveType }) : titleOf(e)}</p>
              {!open && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-part="who">{lineOf(actingDeciderName((key, values) => tLeave(key, values), personOf(e.who, e.automatic), e.actingMode, e.onBehalfOf), e.at)}</p>}
              {/* A cancellation the system approved at once has nobody to name: its own entry already says it is cancelled. */}
              {e.decided && !(e.decided.outcome === 'approved' && e.decided.automatic) && (
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-part="decided">
                  {lineOf(e.decided.outcome === 'closed' || e.decided.outcome === 'overtaken' ? personOf(e.decided.who, e.decided.automatic) : tLeave(e.decided.outcome === 'approved' ? 'myLeave.approvedBy' : 'myLeave.rejectedBy', { name: actingDeciderName((key, values) => tLeave(key, values), personOf(e.decided.who, e.decided.automatic), e.decided.actingMode, e.decided.onBehalfOf) }), e.decided.at)}
                </p>
              )}
              {e.replacement && (
                <div className="rounded-md bg-muted/60 px-3 py-2 text-sm [overflow-wrap:anywhere]" data-part="replacement">
                  {e.replacement.reasonCode && <p>{replacementReason(tReplaced, e.replacement.reasonCode)}</p>}
                  {e.replacement.returnedDays > 0 && <p>{t('replacedReturned', { amount: words.amount({ unit: 'day', amount: e.replacement.returnedDays }) })}</p>}
                  <Link href={hrefOf(e.replacement.otherId)} scroll={false} className="text-primary underline underline-offset-4"
                    aria-label={tReplaced('viewLabel', { type: e.replacement.otherType ?? tReplaced('annualLeave'), period: words.dates(e.dates, true) })}>{tReplaced('view')}</Link>
                </div>
              )}
              {note && <p className={cn('whitespace-pre-line rounded-md bg-muted/60 px-3 py-2 text-sm [overflow-wrap:anywhere]', !e.remark && 'text-muted-foreground')} data-part="remark" data-recorded={e.remark ? 'true' : 'false'}>{note}</p>}
              {e.rejectedDates.length > 0 && (
                <div className="rounded-md bg-muted/60 px-3 py-2 text-sm" data-part="rejected-dates">
                  <p className="text-xs text-muted-foreground">{t('rejectedDates')}</p>
                  <ul>{e.rejectedDates.map((d) => <li key={d.date} className="whitespace-pre-line [overflow-wrap:anywhere]">{d.reason ? t('rejectedDate', { date: spacedDate(d.date), reason: d.reason }) : spacedDate(d.date)}</li>)}</ul>
                </div>
              )}
              {e.actingNote && (
                <div className="rounded-md bg-muted/60 px-3 py-2 text-sm" data-part="acting-note">
                  <p className="text-xs text-muted-foreground">{t('actingNote')}</p>
                  <p className="whitespace-pre-line [overflow-wrap:anywhere]">{e.actingNote}</p>
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
