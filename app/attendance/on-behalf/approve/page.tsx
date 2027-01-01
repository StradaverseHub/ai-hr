import { Fragment, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { Card, EmployeeCode, PageHeader, btnGhost, pageWideCls, tableDateCls } from '@/components/ui';
import { Badge } from '@/components/ui/badge';
import { SameSpace } from '@/components/ui/same-space';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { attendanceOnBehalfPending, type OnBehalfApprover, type OnBehalfRequest } from '@/packs/attendance/service';
import { ON_BEHALF_APPROVE_PATH, OnBehalfQueryError, onBehalfHref, parseOnBehalfQuery, type OnBehalfHrefOver, type OnBehalfQuery } from '@/lib/attendance-on-behalf-query';
import { formatDmy } from '@/lib/date-display';
import { cn } from '@/lib/utils';
import { OnBehalfFilter, OnBehalfLink, OnBehalfWaiting } from './on-behalf-client';
import { OnBehalfReview } from './review';

/** Nine columns: on a small laptop the gaps between them are narrower, so the whole row fits beside the menu. */
const listCls = '@max-3xl:px-4 @3xl:@max-5xl:[&_:is(td,th):not(:first-child)]:pl-2! @3xl:@max-5xl:[&_:is(td,th):not(:last-child)]:pr-2!';
/** Review stays at the end of the list whatever the words before it need, as View Details does in Leave › Application History.
 *  Its cells have the background of their row, or the words that slide under them would show through. */
const lastCls = '@3xl:sticky @3xl:right-0 @3xl:z-[5]';
const lastHeadCls = cn(lastCls, '@3xl:bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))] @3xl:atelier:bg-sidebar @3xl:monolith:bg-card');
const reviewingCls = 'bg-[color-mix(in_srgb,var(--primary)_5%,var(--card))]';
const COLUMNS = ['employee', 'type', 'details', 'submittedBy', 'submitted', 'pendingSince', 'step', 'status'] as const;
const headingId = (approver: OnBehalfApprover) => `on-behalf-${approver.employmentId}`;

/**
 * Attendance > Approve On Behalf (96a54ed2; one page since 1d8bcf8e). It opens with every approver who has attendance requests
 * waiting that the signed-in person may decide for them, the longest wait first. An approver opens to the requests, and a
 * request opens to its details and the decision, all in the address, so a decision comes back to the same place.
 * Who may see and decide what is the owner's rule (core/attendance-on-behalf-pending.ts); this page adds none.
 */
export default async function ApproveOnBehalfPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule('attendance');
  const { s } = await scopedSession(), sp = await searchParams;
  const [t, o, h] = await Promise.all([getTranslations('attendanceApproveOnBehalf'), getTranslations('attendanceOnBehalf'), getTranslations('attendanceHistory')]);
  const header = <PageHeader title={o('approveTitle')} description={t('description')} />;
  let query: OnBehalfQuery;
  try { query = parseOnBehalfQuery(sp); }
  catch (error) {
    if (!(error instanceof OnBehalfQueryError)) throw error;
    return <div className={pageWideCls}>{header}<Card className="flex flex-wrap items-center justify-between gap-3 p-5"><p role="alert" className="text-sm">{t('invalid')}</p><Link href={ON_BEHALF_APPROVE_PATH} className={btnGhost}>{t('filter.clear')}</Link></Card></div>;
  }
  const read = await attendanceOnBehalfPending(s, query);
  if (!read) return <div className={pageWideCls}>{header}<Card className="p-5"><p className="text-sm text-muted-foreground">{o('noPermission')}</p></Card></div>;

  const { page, opened, shared } = read;
  const narrowed = Object.values(query.filters).some(value => value !== undefined);
  // A decision can move the opened approver to another page of the list; they stay in view, on top.
  const approvers = opened && !page.rows.some(row => row.employmentId === opened.approver.employmentId) ? [opened.approver, ...page.rows] : page.rows;
  return (
    <div className={pageWideCls}>
      {header}
      <Card className="p-4 sm:p-5"><OnBehalfFilter filters={query.filters} /></Card>
      <section className="space-y-3" aria-labelledby="on-behalf-waiting">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <OnBehalfWaiting id="on-behalf-waiting" className="font-semibold">{read.approvers ? t('waiting', { requests: read.requests, approvers: read.approvers }) : t(narrowed ? 'emptyFiltered' : 'empty')}</OnBehalfWaiting>
          {shared.requests > 0 && <p className="text-sm text-muted-foreground">{t(shared.most > 2 ? 'sharedMany' : 'sharedTwo', { count: shared.requests })}</p>}
        </div>
        {/* An address that names an approver with nothing left, or nothing these filters match. */}
        {query.open && !opened && <Card className="p-4"><p role="status" className="text-sm text-muted-foreground">{o('pendingEmpty')}</p></Card>}
        {approvers.map(approver => {
          const mine = opened?.approver.employmentId === approver.employmentId ? opened : null;
          return (
            <Card key={approver.employmentId} className="min-w-0 overflow-hidden" data-testid="on-behalf-approver">
              <h3>
                <OnBehalfLink
                  id={headingId(approver)}
                  href={onBehalfHref(query, { open: mine ? null : approver.employmentId })}
                  aria-expanded={mine !== null}
                  aria-controls={mine ? `${headingId(approver)}-requests` : undefined}
                  className="block outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                  bodyClassName="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm"
                >
                  <ChevronRight aria-hidden className={cn('size-4 shrink-0 text-muted-foreground', mine && 'rotate-90')} />
                  <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]"><span className="font-semibold">{approver.name}</span>{approver.employeeCode && <> <EmployeeCode code={approver.employeeCode} /></>}</span>
                  <span className="ml-7 text-muted-foreground tabular-nums sm:ml-0">{t('longest', { days: approver.waitedDays })}</span>
                  <Badge variant="warning" className="normal-case tabular-nums">{t('requests', { count: approver.requests })}</Badge>
                </OnBehalfLink>
              </h3>
              {mine && (
                <div id={`${headingId(approver)}-requests`} className="border-t border-border">
                  {query.review && !mine.rows.some(row => row.correctionId === query.review) && <p role="status" className="border-b border-border px-4 py-3 text-sm">{t('gone')}</p>}
                  <StackedTable label={t('tableLabel', { name: approver.name })} wrapHeadings tableClassName={listCls}>
                    <StackedHead>{COLUMNS.map(key => <StackedTh key={key}>{t(`col.${key}`)}</StackedTh>)}<StackedTh className={lastHeadCls}><span className="sr-only">{t('col.action')}</span></StackedTh></StackedHead>
                    <StackedBody>
                      {mine.rows.map(row => {
                        const reviewing = row.correctionId === query.review;
                        return (
                          <Fragment key={row.correctionId}>
                            <RequestRow row={row} href={onBehalfHref(query, { review: reviewing ? null : row.correctionId })} reviewing={reviewing} t={t} h={h} />
                            {reviewing && (
                              <StackedRow className={cn('border-t-0!', reviewingCls)} id={`review-${row.correctionId}`}>
                                <StackedTd label={t('review')} role="full" hideLabel colSpan={COLUMNS.length + 1} className="px-3 pb-3 pt-0">
                                  {/* Outside the table's sum of widths: a refusal would divide the columns again, and the rows above would grow. */}
                                  <div className="contain-inline-size"><OnBehalfReview s={s} query={query} approver={approver} request={row} focusId={headingId(approver)} /></div>
                                </StackedTd>
                              </StackedRow>
                            )}
                          </Fragment>
                        );
                      })}
                    </StackedBody>
                  </StackedTable>
                  <OtherPages at={mine} first={mine.rows[0]?.correctionId} last={mine.rows.at(-1)?.correctionId} href={requests => onBehalfHref(query, { requests })} words={{ label: t('morePages', { name: approver.name }), previous: o('previous'), next: o('next') }} className="border-t border-border px-4 py-3" />
                </div>
              )}
            </Card>
          );
        })}
        <OtherPages at={page} first={page.rows[0]?.employmentId} last={page.rows.at(-1)?.employmentId} href={approvers => onBehalfHref(query, { approvers, open: null })} words={{ label: t('approverPages'), previous: o('previous'), next: o('next') }} />
      </section>
    </div>
  );
}

type Words = Awaited<ReturnType<typeof getTranslations<'attendanceApproveOnBehalf'>>>;
type HistoryWords = Awaited<ReturnType<typeof getTranslations<'attendanceHistory'>>>;

function RequestRow({ row, href, reviewing, t, h }: { row: OnBehalfRequest; href: string; reviewing: boolean; t: Words; h: HistoryWords }) {
  const note = (words: ReactNode) => <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{words}</span>;
  const what = row.requestedOtMinutes == null ? h(`subtypes.${row.requestKind ?? 'unknown'}`) : t('duration', { hours: Math.floor(row.requestedOtMinutes / 60), minutes: row.requestedOtMinutes % 60 });
  const date = formatDmy(row.attendanceDate);
  return (
    <StackedRow className={reviewing ? reviewingCls : undefined}>
      <StackedTd label={t('col.employee')} role="title" hideLabel>{row.employee}{row.employeeCode && <EmployeeCode code={row.employeeCode} className="block" />}</StackedTd>
      <StackedTd label={t('col.type')}>{h(`types.${row.applicationType}`)}</StackedTd>
      <StackedTd label={t('col.details')}>
        {t.rich('detail', { date: () => <span className={tableDateCls}>{date}</span>, what })}
        {row.applicationDates !== null && row.applicationDates > 1 && note(t('applicationDates', { count: row.applicationDates }))}
        {row.alsoWaitingFor.length > 0 && note(t('alsoWaiting', { names: row.alsoWaitingFor.join(', ') }))}
      </StackedTd>
      <StackedTd label={t('col.submittedBy')}>{row.submittedByName ?? row.employee}{row.submittedByName !== null && note(t('onBehalf'))}</StackedTd>
      <StackedTd label={t('col.submitted')}><span className={tableDateCls}>{formatDmy(row.submittedAt)}</span></StackedTd>
      <StackedTd label={t('col.pendingSince')}>{row.pendingSince ? <span className={tableDateCls}>{formatDmy(row.pendingSince)}</span> : h('notRecorded')}</StackedTd>
      <StackedTd label={t('col.step')}><span className="whitespace-nowrap tabular-nums">{t('step', { step: row.stageIndex + 1, steps: row.steps })}</span></StackedTd>
      <StackedTd label={t('col.status')} role="aside" hideLabel><Badge variant="warning">{h('statuses.pending')}</Badge></StackedTd>
      <StackedTd label={t('col.action')} role="full" hideLabel className={cn(lastCls, '@3xl:text-right', reviewing ? reviewingCls : '@3xl:bg-card @3xl:in-[tr:is(:hover,:focus-within)]:atelier:bg-sidebar')}>
        <OnBehalfLink href={href} aria-expanded={reviewing} aria-controls={reviewing ? `review-${row.correctionId}` : undefined} aria-label={t(reviewing ? 'closeLabel' : 'reviewLabel', { name: row.employee, date })}
          data-testid="on-behalf-review-link" className="inline-flex min-h-11 items-center whitespace-nowrap font-medium text-primary underline underline-offset-4 @3xl:min-h-0">
          <SameSpace show={reviewing ? 'close' : 'review'} options={[{ key: 'review', text: t('review') }, { key: 'close', text: t('close') }]} />
        </OnBehalfLink>
      </StackedTd>
    </StackedRow>
  );
}

/** Previous and Next, by the first and last row shown; nothing when the list fits on one page. */
function OtherPages({ at, first, last, href, words, className }: {
  at: { hasPrev: boolean; hasNext: boolean }; first?: string; last?: string; href: (position: NonNullable<OnBehalfHrefOver['approvers']>) => string;
  words: { label: string; previous: string; next: string }; className?: string;
}) {
  if (!at.hasPrev && !at.hasNext) return null;
  const step = (word: string, to: string | null) => to
    ? <OnBehalfLink href={to} className={btnGhost}>{word}</OnBehalfLink>
    : <span aria-disabled className={cn(btnGhost, 'pointer-events-none opacity-50')}>{word}</span>;
  return (
    <nav aria-label={words.label} className={cn('flex justify-end gap-2', className)}>
      {step(words.previous, at.hasPrev && first ? href({ before: first }) : null)}
      {step(words.next, at.hasNext && last ? href({ after: last }) : null)}
    </nav>
  );
}
