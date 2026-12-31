import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { ApplicationStatusDrawer, ViewApplicationLink } from '@/components/leave/application-status-client';
import { ApplicationStatusFilters } from '@/components/leave/application-status-filters';
import { ApplicationSelection, DecisionResults, SelectionBar, TickApplication, TickPage, type TickableApplication } from '@/components/leave/application-status-selection';
import { Pager } from '@/components/pager';
import { Card, EmployeeCode, PageHeader, btnGhost, tableDateCls } from '@/components/ui';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { formatDmy } from '@/lib/date-display';
import {
  APPLICATION_STATUSES, APPLICATION_STATUS_MAX_PAGE, APPLICATION_STATUS_PATH, APPLICATION_STATUS_RANGE_ID, APPROVER_ROLES,
  applicationFiltersInUse, applicationStatusHref, approverKindText, approverText, durationText, leaveDatesText, oldestFirst, parseApplicationStatusQuery,
  type StatusTextDeps,
} from '@/lib/leave-application-status';
import { InquiryQueryError } from '@/lib/leave-inquiry-query';
import { keysetPageState, keysetPagerHrefs, type ListTotal } from '@/lib/pagination';
import { scopedAdmin } from '@/lib/scope';
import { cn } from '@/lib/utils';
import { leaveApplicationStatus, type ApplicationStatusScreen } from '@/packs/leave/service';
import { ApplicationDetails, ApplicationStatusWord } from './details';

/** Nine columns, and under Pending the tick boxes before them. On a small laptop the gaps between them are narrower, as in the entitlement table list, and a little narrower
 *  again in Tamil, whose words are the longest: every language then fits at 1280. */
const listCls = cn(
  '@max-3xl:px-4 @max-3xl:[overflow-wrap:anywhere]',
  '@3xl:@max-5xl:[&_:is(td,th):not(:first-child)]:pl-2! @3xl:@max-5xl:[&_:is(td,th):not(:last-child)]:pr-2!',
  '@3xl:@max-5xl:[&:lang(ta)_:is(td,th):not(:first-child)]:pl-1.5! @3xl:@max-5xl:[&:lang(ta)_:is(td,th):not(:last-child)]:pr-1.5!',
);
/** View Details stays at the end of the list whatever the words before it need, so it is never out of sight. Its cells have the
 *  background of their row, or the words that slide under them would show through. */
const lastCls = '@3xl:sticky @3xl:right-0 @3xl:z-[5]';
const detailsCls = cn(lastCls, 'min-w-32 @3xl:bg-card @3xl:in-[tr:is(:hover,:focus-within)]:atelier:bg-sidebar @3xl:in-[tr:has(td:first-child_:checked)]:bg-[color-mix(in_srgb,var(--primary)_6%,var(--card))]!');
/** A ticked row, in every look. */
const tickedCls = 'has-[td:first-child_:checked]:bg-[color-mix(in_srgb,var(--primary)_6%,var(--card))]!';
/** The box stands before the name: in a column of its own, or in the title line of the card on a phone. */
const tickCls = 'w-10 @3xl:pr-0! @max-3xl:col-start-1 @max-3xl:row-start-1 @max-3xl:w-5 @max-3xl:leading-none';
const detailsHeadCls = cn(lastCls, '@3xl:bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))] @3xl:atelier:bg-sidebar @3xl:monolith:bg-card');

/**
 * Board 40efe4ea — LEAVE › HR › APPLICATION HISTORY (`/leave/application-status`): every leave application in the companies
 * this HR administrator may see, where each one stands and whose approval it waits for.
 *
 * Not Leave › Mine › Approval Status (/leave/approval-status), the signed-in person's own applications.
 *
 * HR DECIDES HERE (46df174c, revision 3): under Pending the ticked requests of the page together, and in View Details one
 * application, its dates, or a request to cancel approved leave. Every one goes through the services of Approvals
 * (core/leave-application-decisions.ts); a level is approved, not the application. Cancelling other approved leave stays on
 * Employee Leave Record, with the export.
 *
 * THE ADDRESS IS THE VIEW: the status, the filters, the page and the open application. The whole screen is one read-only
 * snapshot (core/leave-application-status.ts), so the totals, the list and the panel agree.
 *
 * Board 46df174c — FOUR STATUSES, four boxes, and the filters in one line that opens from the head of the list and is closed
 * every time the page opens. A box keeps the filters; only "Only leave waiting to be cancelled", which is a choice within
 * Approved, goes with it.
 */
export default async function LeaveApplicationStatusPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { s: session, scopeIds, allowedCompanyIds } = await scopedAdmin();
  const [t, tLeave, tScope, locale, sp] = await Promise.all([getTranslations('leaveApplicationStatus'), getTranslations('leave'), getTranslations('topbar'), getLocale(), searchParams]);

  let query: ReturnType<typeof parseApplicationStatusQuery>;
  let screen: ApplicationStatusScreen;
  try {
    query = parseApplicationStatusQuery(sp);
    screen = await leaveApplicationStatus(session, scopeIds, query, locale);
  } catch (error) {
    if (!(error instanceof InquiryQueryError)) throw error;
    return (
      <div className="w-full space-y-4">
        <PageHeader title={t('title')} description={t('description')} />
        <Card className="space-y-3 p-6">
          <p role="alert" className="text-sm">{t('invalidQuery')}</p>
          <Link href={APPLICATION_STATUS_PATH} className={btnGhost}>{t('clearFilters')}</Link>
        </Card>
      </div>
    );
  }

  const { rows, totals, read, details } = screen;
  const { filters, status } = query;
  const text: StatusTextDeps = { t: (key, values) => t(key, values), tLeave: (key, values) => tLeave(key, values), either: (names) => new Intl.ListFormat(locale, { type: 'disjunction' }).format(names),
    every: (names) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names) };
  const total = (n: ListTotal) => t('total', { count: n.count, capped: n.capped ? 'yes' : 'no' });
  const pageState = keysetPageState(query.page, read, rows.map((r) => r.id));
  const pageHref = (over: Parameters<Parameters<typeof keysetPagerHrefs>[1]>[0]) => applicationStatusHref(query, { page: over, requestId: null });
  const steps = keysetPagerHrefs(pageState, pageHref);
  const narrowed = applicationFiltersInUse(filters).all > 0;
  /** The companies chosen at the top of the screen narrow this list too, and are none of its filters: the head of the list names them. */
  const [company, ...others] = screen.companies;
  const chosenAbove = scopeIds.length < (allowedCompanyIds?.length ?? 0) ? (company && others.length === 0 ? company.name : tScope('companyCount', { count: screen.companies.length })) : null;
  const companyName = new Map(screen.companies.map((c) => [c.id, c.name]));
  const view = applicationStatusHref(query, { requestId: null });
  /** What stands between HR and each request: a reason in words, or nothing and it can be ticked. */
  const barred = (r: (typeof rows)[number]) => r.turn?.barred ?? (r.turn?.byDate ? 'byDate' as const : null);
  const datesOf = (r: (typeof rows)[number]) => leaveDatesText(text.t, r.startDate, r.endDate);
  const ticks = status === 'pending' && rows.length > 0;
  const tickable: TickableApplication[] = ticks ? rows.flatMap((r) => (r.turn && !barred(r) ? [{
    id: r.id, stepIndex: r.turn.stepIndex, name: r.employee, type: r.leaveType, dates: datesOf(r),
    insteadOf: r.turn.insteadOf ? { kind: r.turn.insteadOf, label: approverKindText(text.t, r.turn.insteadOf) } : null,
  }] : [])) : [];
  const step = (label: string, href: string | null) => href
    ? <Link href={href} scroll={false} prefetch={false} className={btnGhost}>{label}</Link>
    : <span aria-disabled className={cn(btnGhost, 'pointer-events-none opacity-50')}>{label}</span>;

  return (
    <ApplicationSelection view={view} firstPage={applicationStatusHref(query, { page: null, requestId: null })} shown={rows.length} rows={tickable}>
      <PageHeader title={t('title')} description={t('description')} />

      <nav aria-label={t('totals')} className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="application-status-totals">
        {APPLICATION_STATUSES.map((box) => (
          <Link
            key={box}
            href={applicationStatusHref(query, { status: box, page: null, requestId: null })}
            scroll={false}
            prefetch={false}
            aria-current={status === box ? 'true' : undefined}
            data-testid={`application-status-total-${box}`}
            className={cn(
              'block min-w-0 rounded-lg border px-4 py-3 [overflow-wrap:anywhere] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40',
              status === box ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-accent',
            )}
          >
            <span className="block text-2xl font-semibold tabular-nums">{total(totals[box])}</span>
            <span className="block text-sm font-medium">{tLeave(`status.${box}`)}</span>
          </Link>
        ))}
      </nav>

      <DecisionResults />

      <Card className="min-w-0">
        <ApplicationStatusFilters
          query={query}
          companies={screen.companies}
          departments={screen.departments.map((d) => ({ ...d, company: d.companyId === null ? null : companyName.get(d.companyId) ?? null }))}
          leaveTypes={[...screen.leaveTypes].sort((a, b) => Number(b.active) - Number(a.active))
            .map((lt) => ({ id: lt.id, name: lt.active ? lt.name : t('filter.inactiveType', { name: lt.name }) }))}
          roles={APPROVER_ROLES.map((role) => ({ value: `role:${role}`, label: approverKindText(text.t, role), description: t('filter.role') }))}
          approver={filters.approver && 'employmentId' in filters.approver
            ? { value: filters.approver.employmentId, label: screen.approverName ?? t('filter.selectedPerson') } : null}
          range={(
            <p id={APPLICATION_STATUS_RANGE_ID} tabIndex={-1} className="min-w-0 text-sm text-muted-foreground" data-testid="application-status-range">
              {rows.length > 0
                ? t(oldestFirst(query) ? 'orderOldest' : 'orderNewest', { from: pageState.from, to: pageState.to, total: total(read.total) })
                : t(status === 'pending' && !narrowed ? 'emptyWaiting' : 'empty')}
              {chosenAbove && <span data-testid="application-status-scope"> · {chosenAbove}</span>}
            </p>
          )}
          steps={<>{step(t('previous'), steps.prev)}{step(t('next'), steps.next)}</>}
        />
        {ticks && <SelectionBar />}
        {rows.length > 0 && (
          <StackedTable label={t('title')} wrapHeadings tableClassName={listCls}>
            <StackedHead>
              {ticks && <StackedTh className="w-10 @3xl:pr-0! @max-3xl:hidden"><TickPage /></StackedTh>}
              {(['employee', 'department', 'leaveType', 'leaveDate', 'duration', 'applied', 'approver', 'status'] as const).map((key) => (
                <StackedTh key={key}>{t(`col.${key}`)}</StackedTh>
              ))}
              <StackedTh className={detailsHeadCls}><span className="sr-only">{t('col.details')}</span></StackedTh>
            </StackedHead>
            <StackedBody>
              {rows.map((r) => {
                const waitsFor = r.approvers.length > 0 ? approverText(r.approvers, text, r.everyone) : null;
                const why = ticks ? barred(r) : null, whyId = `application-status-why-${r.id}`;
                const which = { name: r.employee, type: r.leaveType, dates: datesOf(r) };
                return (
                  <StackedRow key={r.id} className={tickedCls}>
                    {ticks && <StackedTd label={t('decide.selectPage')} hideLabel className={tickCls}><TickApplication id={r.id} label={t('decide.selectOne', which)} why={why ? whyId : undefined} /></StackedTd>}
                    <StackedTd label={t('col.employee')} role="title" hideLabel className={ticks ? '@max-3xl:pl-8' : undefined}>
                      <span className="block font-medium">{r.employee}</span>
                      <EmployeeCode code={r.employeeCode} />
                      {why && <span id={whyId} className="block text-xs font-normal text-muted-foreground" data-testid="application-status-why">{t(`decide.barred.${why}`)}</span>}
                    </StackedTd>
                    <StackedTd label={t('col.department')}>{r.department ?? '—'}</StackedTd>
                    <StackedTd label={t('col.leaveType')}>
                      {r.leaveType}
                      {r.emergencyPart && <span className="block text-xs text-muted-foreground">{tLeave('emergency.groupLabel')}</span>}
                    </StackedTd>
                    <StackedTd label={t('col.leaveDate')}>
                      {r.startDate === r.endDate ? <span className={tableDateCls}>{formatDmy(r.startDate)}</span> : t.rich('dateRangeCell', {
                        from: formatDmy(r.startDate), to: formatDmy(r.endDate), d: (chunks) => <span className={tableDateCls}>{chunks}</span>,
                      })}
                    </StackedTd>
                    <StackedTd label={t('col.duration')}>{durationText(text.t, r)}</StackedTd>
                    <StackedTd label={t('col.applied')}><span className={tableDateCls}>{formatDmy(r.appliedAt)}</span></StackedTd>
                    <StackedTd label={t('col.approver')}>
                      {waitsFor ? <><span className="block font-medium">{waitsFor.who}</span>{waitsFor.note && <span className="block text-xs text-muted-foreground">{waitsFor.note}</span>}</> : '—'}
                    </StackedTd>
                    <StackedTd label={t('col.status')} role="aside" hideLabel><ApplicationStatusWord row={r} /></StackedTd>
                    <StackedTd label={t('col.details')} role="full" hideLabel className={detailsCls}>
                      <ViewApplicationLink
                        requestId={r.id}
                        href={applicationStatusHref(query, { requestId: r.id })}
                        label={t('viewDetailsOf', which)}
                      >
                        {t('viewDetails')}
                      </ViewApplicationLink>
                    </StackedTd>
                  </StackedRow>
                );
              })}
            </StackedBody>
          </StackedTable>
        )}
        <div className="border-t border-border">
          <Pager state={pageState} hrefFor={pageHref} maxPageSize={APPLICATION_STATUS_MAX_PAGE} />
        </div>
      </Card>

      <ApplicationStatusDrawer
        requestId={query.requestId ?? null}
        title={details?.row.employee ?? t('title')}
        context={details ? [details.row.employeeCode, details.row.department, details.row.company].filter(Boolean).join(' · ') : null}
        closeHref={view}
        closeLabel={t('panel.close')}
      >
        {query.requestId ? (details ? <ApplicationDetails details={details} text={text} /> : <p className="text-sm text-muted-foreground" data-testid="application-status-unavailable">{t('panel.unavailable')}</p>) : null}
      </ApplicationStatusDrawer>
    </ApplicationSelection>
  );
}
