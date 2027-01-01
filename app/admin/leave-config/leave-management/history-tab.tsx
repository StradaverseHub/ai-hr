import { getLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Card, btnGhost, tableDateCls } from '@/components/ui';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { formatDays } from '@/lib/day-format';
import { spacedDate } from '@/lib/leave-details';
import type { TakenNote } from '@/lib/leave-history-view';
import { keysetPageState, keysetPagerHrefs } from '@/lib/pagination';
import { cn } from '@/lib/utils';
import type { LeaveHistoryLine } from '@/packs/leave/service';
import { LeaveHistoryDrawer, LeaveHistoryFilter, LeaveHistoryLink } from './history-client';
import type { HistoryTabData } from './history-data';
import { HistoryDetails, LeaveHistoryStatusOf } from './history-details';
import { historyWords } from './history-words';
import { hrefWith, type Base } from './report-tabs';

/** Eight columns. Between the width where rows stop being blocks and a wide screen, the gaps are narrower, as on Application History.
 *  Tamil words need them on a laptop as well (1366 wide), or the list slides sideways there. */
const listCls = cn(
  '@max-3xl:px-4 @max-3xl:[overflow-wrap:anywhere]',
  '@3xl:@max-5xl:[&_:is(td,th):not(:first-child)]:pl-2! @3xl:@max-5xl:[&_:is(td,th):not(:last-child)]:pr-2!',
  '@3xl:@max-6xl:[&:lang(ta)_:is(td,th):not(:first-child)]:pl-1.5! @3xl:@max-6xl:[&:lang(ta)_:is(td,th):not(:last-child)]:pr-1.5!',
  // 1440 wide with the employee list open (1e25a432).
  '@3xl:@max-[53rem]:[&:lang(ta)_:is(td,th):not(:first-child)]:pl-1! @3xl:@max-[53rem]:[&:lang(ta)_:is(td,th):not(:last-child)]:pr-1!',
);
/** View Details stays at the end of the table whatever the words before it need. Its cells have the background of their row, or
 *  the words that slide under them would show through. */
const lastCls = '@3xl:sticky @3xl:right-0 @3xl:z-[5]';
const actionCls = cn(lastCls, 'min-w-32 @3xl:bg-card @3xl:in-[tr:is(:hover,:focus-within)]:atelier:bg-sidebar');
const actionHeadCls = cn(lastCls, '@3xl:bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))] @3xl:atelier:bg-sidebar @3xl:monolith:bg-card');

/**
 * Board acb42d8f — LEAVE HISTORY, the one place for an employee's leave: the filters (Year and Leave Type), then every application
 * whose leave is in that year, newest application first, with what was really taken of it, and a panel with its details.
 *
 * The filters stay when nothing matches. No total stands above the table: a total over different leave types means nothing, and
 * Leave Entitlement has the leave taken of each type (D3). Server components; the controls are ./history-client.tsx.
 */
export async function HistoryTab({ data, base, employee }: { data: HistoryTabData; base: Base; employee: { name: string; code: string | null } }) {
  const t = await getTranslations('admin.leaveManagement.history');
  const ts = await getTranslations('leaveApplicationStatus');
  const tReplaced = await getTranslations('leave.annualReplacement');
  const words = historyWords({ t: (key, values) => t(key, values), ts: (key, values) => ts(key, values), locale: await getLocale() });
  const { page, year, keyset } = data;
  const view = { year: String(year), type: data.typeId ?? undefined };
  const at = { page: keyset.page ? String(keyset.page) : undefined, after: keyset.after, before: keyset.before };
  const hrefOf = (requestId?: string) => hrefWith(base, { ...view, ...at, open: requestId });
  const state = keysetPageState(keyset, page, page.rowIds);
  const steps = keysetPagerHrefs(state, (over) => hrefWith(base, { ...view, page: over.page ? String(over.page) : undefined, after: over.after, before: over.before }));
  const none = page.lines.length === 0 && !state.hasPrev && !state.hasNext;
  const step = (label: string, href: string | null) => href
    ? <Link href={href} scroll={false} prefetch={false} className={btnGhost}>{label}</Link>
    : <span aria-disabled className={cn(btnGhost, 'pointer-events-none opacity-50')}>{label}</span>;
  const takenText = (note: TakenNote): string => {
    if (note.kind !== 'taken') return t(`note_${note.kind}`);
    // The unit stands on the line above; only leave in both days and hours needs it again.
    const amount = note.amounts.length === 1 ? formatDays(note.amounts[0].amount) : words.amounts(note.amounts);
    return note.year === null ? t('note_taken', { amount }) : t('note_takenInYear', { amount, year: String(note.year) });
  };
  const typeOf = (line: LeaveHistoryLine) => (line.emergency && line.members.length > 1
    ? <><span className="block font-medium">{line.leaveType}</span><span className="block text-xs text-muted-foreground">{t('emergencyNote', { parts: [...new Set(line.members.map((m) => m.leaveType))].join(' + ') })}</span></>
    : <span className="font-medium">{line.leaveType}</span>);

  return (
    <div className="space-y-3" data-testid="leave-history-tab" data-year={year}>
      <Card className="p-4">
        <LeaveHistoryFilter
          action={base.route}
          hidden={base.params}
          year={year}
          years={data.years}
          currentYear={data.currentYear}
          typeId={page.types.some((type) => type.leaveTypeId === data.typeId) ? data.typeId! : ''}
          types={page.types.map((type) => ({ value: type.leaveTypeId, label: type.leaveType }))}
          resetHref={hrefWith(base, {})}
        />
      </Card>
      <Card className="min-w-0 overflow-hidden">
        {none ? (
          <p className="px-4 py-12 text-center text-sm font-semibold" role="status" data-testid="leave-history-empty">{t('empty')}</p>
        ) : (
          <>
            <StackedTable label={t('title')} wrapHeadings tableClassName={listCls}>
              <StackedHead>
                {(['colLeaveType', 'colPeriod', 'colDuration', 'colAppliedOn', 'colReference', 'colStatus', 'colRemarks'] as const).map((key) => <StackedTh key={key}>{t(key)}</StackedTh>)}
                <StackedTh className={actionHeadCls}>{t('colAction')}</StackedTh>
              </StackedHead>
              <StackedBody>
                {page.lines.map((line) => {
                  const about = { type: line.leaveType, dates: words.range(line.startDate, line.endDate) };
                  const note = data.taken.get(line.requestId);
                  return (
                    <StackedRow key={line.requestId}>
                      <StackedTd label={t('colLeaveType')} role="title" hideLabel>{typeOf(line)}</StackedTd>
                      <StackedTd label={t('colPeriod')}>
                        {line.startDate === line.endDate ? <span className={tableDateCls}>{spacedDate(line.startDate)}</span> : ts.rich('dateRangeCell', {
                          from: spacedDate(line.startDate), to: spacedDate(line.endDate), d: (chunks) => <span className={tableDateCls}>{chunks}</span>,
                        })}
                      </StackedTd>
                      <StackedTd label={t('colDuration')}>
                        <span className="block tabular-nums" data-testid="leave-history-duration">{words.amounts(line.applied)}</span>
                        {note && <span className="block text-xs tabular-nums text-muted-foreground" data-testid="leave-history-taken" data-taken={note.kind}>{takenText(note)}</span>}
                      </StackedTd>
                      <StackedTd label={t('colAppliedOn')}><span className={tableDateCls}>{spacedDate(line.appliedOn)}</span></StackedTd>
                      {/* Our own references stay on one line; a long one from an import may still break. */}
                      <StackedTd label={t('colReference')}><span className="inline-block min-w-[10ch] font-mono text-xs [overflow-wrap:anywhere]" data-testid="leave-history-reference">{line.reference}</span></StackedTd>
                      <StackedTd label={t('colStatus')} role="aside" hideLabel><LeaveHistoryStatusOf line={line} label={t(`status_${line.status}`)} adjusted={tReplaced('adjusted')} /></StackedTd>
                      <StackedTd label={t('colRemarks')}>
                        {line.hasRemark
                          ? <LeaveHistoryLink requestId={line.requestId} href={hrefOf(line.requestId)} label={t('viewRemarkOf', about)} testId="leave-history-remark-link">{t('viewRemark')}</LeaveHistoryLink>
                          : '—'}
                      </StackedTd>
                      <StackedTd label={t('colAction')} role="full" hideLabel className={actionCls}>
                        <LeaveHistoryLink requestId={line.requestId} main href={hrefOf(line.requestId)} label={t('viewDetailsOf', about)} testId="leave-history-details-link">{t('viewDetails')}</LeaveHistoryLink>
                      </StackedTd>
                    </StackedRow>
                  );
                })}
              </StackedBody>
            </StackedTable>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
              <p className="text-sm text-muted-foreground" data-testid="leave-history-count" data-count={page.applications}>{t('count', { count: page.applications })}</p>
              <nav aria-label={t('pages')} className="flex items-center gap-2 text-sm">
                {step(ts('previous'), steps.prev)}
                <span aria-current="page" className="min-w-8 text-center font-medium tabular-nums">{state.page + 1}</span>
                {step(ts('next'), steps.next)}
              </nav>
            </div>
          </>
        )}
      </Card>
      {/* An id that is not this employee's opens nothing. */}
      <LeaveHistoryDrawer
        requestId={data.open?.details ? data.open.requestId : null}
        title={t('panelTitle')}
        context={[employee.name, employee.code].filter(Boolean).join(' · ')}
        closeHref={hrefOf()}
        closeLabel={ts('panel.close')}
      >
        {data.open?.details && <HistoryDetails details={data.open.details} words={words} retryHref={hrefOf(data.open.requestId)} hrefOf={hrefOf} />}
      </LeaveHistoryDrawer>
    </div>
  );
}
