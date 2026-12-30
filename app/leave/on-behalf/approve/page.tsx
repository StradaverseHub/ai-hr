import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BulkSelectAllToggle, BulkSelectionProvider } from '@/app/approvals/bulk-selection';
import { DecideButtons, type NavParams } from '@/app/approvals/decide-buttons';
import { LeaveCancellationsTable, LeaveRequestDecision, LeaveRequestsTable, leaveTableTexts } from '@/app/approvals/leave-tables';
import { ApprovalsSortControl } from '@/app/approvals/sort-control';
import { Card, PageHeader, pageWideCls, SectionHeader } from '@/components/ui';
import type { BulkRow } from '@/lib/approvals-bulk';
import { parseApprovalSort, sortApprovalRows } from '@/lib/approvals-sort';
import { formatDmy } from '@/lib/date-display';
import { scopedSession } from '@/lib/scope';
import { leaveOnBehalfApprovals, leaveOnBehalfPurposesHeld, LEAVE_ON_BEHALF_NOTE_MAX } from '@/packs/leave/service';
import {
  bulkDecideLeaveOnBehalfAction, decideLeaveCancellationOnBehalfAction, decideLeaveDatesOnBehalfAction, decideLeaveOnBehalfAction,
} from '../actions';
import { LeaveOnBehalfBanner, LeaveOnBehalfPicker, parseAfter, parseQuery } from '../picker';
import { ActingNoteField, ActingNoteProvider } from './acting-note';

const PAGE = '/leave/on-behalf/approve';

/**
 * Board 60c7dca0 — Leave › HR › Approve on Behalf. Step one: choose the unavailable approver. Step two (board 8c6b510b): the
 * leave tables of that approver's own Approvals screen (app/approvals/leave-tables.tsx), with the requests and cancellations
 * whose OPEN step names them, in the companies where the caller holds `leave.approve_on_behalf`. Each is decided for the
 * approver through the approver's own decision path, one at a time, date by date or several at once, with the reason for
 * acting that is typed once above the tables. Left out, because they are the approver's own: other people's steps, steps that
 * wait for a role, and the AI recommendation.
 */
export default async function LeaveApproveOnBehalfPage({ searchParams }: { searchParams: Promise<{ q?: string; after?: string; approver?: string; sort?: string | string[] }> }) {
  const { s } = await scopedSession(), sp = await searchParams;
  const t = await getTranslations('leaveOnBehalf');
  const notAllowed = () => <div className={pageWideCls}><PageHeader title={t('approveTitle')} description={t('approveHelp')} /><Card className="p-5"><p className="text-sm text-muted-foreground">{t('noPermission')}</p></Card></div>;
  if (!sp.approver) {
    if (!(await leaveOnBehalfPurposesHeld(s)).has('approve')) return notAllowed();
    return <div className={pageWideCls + ' space-y-5'}><PageHeader title={t('approveTitle')} description={t('approveHelp')} />
      <LeaveOnBehalfPicker s={s} purpose="approve" basePath={PAGE} query={parseQuery(sp.q)} after={parseAfter(sp.after)} chooseParam="approver" />
    </div>;
  }
  const waiting = await leaveOnBehalfApprovals(s, sp.approver);
  if (waiting === 'notAllowed') return notAllowed();
  // Not found, not visible or not somebody the caller may act for: one answer, and never the caller's own requests.
  if (!waiting) notFound();
  const { approver, dates, earlierApplications, unpaidTypeName } = waiting;
  const texts = await leaveTableTexts(), { t: tApprovals, tLeave } = texts;
  const sort = parseApprovalSort(sp.sort);
  const requests = sortApprovalRows(waiting.requests, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.appliedOn });
  const cancellations = sortApprovalRows(waiting.cancellations, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.createdAt });

  /** For whom a decision is, and the step it is for; the reason for acting joins them from the field above the tables. */
  const turnOf = new Map([...requests, ...cancellations].map((r) => [r.id, r.turn]));
  const fieldsOf = (id: string) => ({ approver: approver.employmentId, expectedStep: String(turnOf.get(id)?.stepIndex ?? '') });
  const nav: NavParams = { category: '', sort: sort === parseApprovalSort(undefined) ? '' : sort };
  /** Whoever applied for the employee does not also decide it. */
  const mayDecide = (r: { id: string }) => turnOf.get(r.id)?.submittedByCaller === false;
  const filedByCaller = <p className="ml-auto max-w-[14rem] text-right text-xs text-muted-foreground">{t('errors.submitter')}</p>;
  const byDate = (r: { id: string }) => (dates.get(r.id)?.length ?? 0) > 0;
  const tickable = (r: { id: string }) => mayDecide(r) && !byDate(r);
  const date = (iso: string) => <span className="whitespace-nowrap">{formatDmy(iso)}</span>;
  const named = (r: { id: string; employee: string; leaveType: string }, days: string) =>
    ({ id: r.id, label: [r.employee, r.leaveType, days].join(' · '), expectedStageIndex: turnOf.get(r.id)?.stepIndex ?? undefined });
  const period = (from: string, to: string) => (from === to ? formatDmy(from) : `${formatDmy(from)} → ${formatDmy(to)}`);
  const bulkRows: BulkRow[] = [
    ...requests.filter(tickable).map((r) => ({ ...named(r, period(r.startDate, r.endDate)), type: 'leave' as const, category: 'leave' as const })),
    ...cancellations.filter(mayDecide).map((c) => ({ ...named(c, c.cancelDates.map(formatDmy).join(', ')), type: 'leaveCancellation' as const, category: 'leaveCancellation' as const })),
  ];
  const newest = (shown: number, total: number) => total > shown && (
    <p className="border-b border-border px-4 py-1.5 text-xs text-muted-foreground">{t('newestOf', { shown, total })}</p>
  );

  return (
    <ActingNoteProvider key={approver.employmentId}>
      <BulkSelectionProvider rows={bulkRows} sort={nav.sort} onBehalf={{
        action: bulkDecideLeaveOnBehalfAction, fields: { approver: approver.employmentId },
        texts: { excluded: t('bulkExcluded'), refusedTitle: t('bulkRefusedTitle'), refusedBody: t('bulkRefusedBody'), close: tApprovals('closeDialog') },
      }}>
        <div className={`${pageWideCls} space-y-5${bulkRows.length > 0 ? ' pb-44 sm:pb-24' : ''}`}>
          <PageHeader title={t('approveTitle')} description={t('approveWaiting')} actions={
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:[&_label>span]:whitespace-normal">
              <BulkSelectAllToggle />
              <ApprovalsSortControl value={sort} labels={{
                sortBy: tApprovals('sortBy'), latest: tApprovals('sortLatest'), oldest: tApprovals('sortOldest'), name_asc: tApprovals('sortNameAsc'), name_desc: tApprovals('sortNameDesc'),
              }} />
            </div>
          } />
          <LeaveOnBehalfBanner name={approver.name} employeeCode={approver.employeeCode} company={approver.company} changeHref={PAGE} kind="approver" />
          <ActingNoteField label={t('noteLabel')} hint={t('noteHint')} missingText={t('errors.noteRequired')} maxLength={LEAVE_ON_BEHALF_NOTE_MAX} />
          <Card className="overflow-hidden" data-leave-on-behalf="requests">
            <SectionHeader title={tApprovals('leaveRequests')} count={waiting.requestTotal} />
            {newest(requests.length, waiting.requestTotal)}
            <LeaveRequestsTable
              rows={requests}
              texts={texts}
              unpaidTypeName={unpaidTypeName}
              earlierApplications={earlierApplications}
              selectable={tickable}
              date={date}
              daysNote={(r) => (byDate(r) ? t('byDate') : r.durationType === 'full_day' ? tLeave('duration.full_day') : null)}
              action={(r) => (mayDecide(r)
                ? <LeaveRequestDecision row={r} dates={dates.get(r.id)} texts={texts} nav={nav} on={{ whole: decideLeaveOnBehalfAction, dates: decideLeaveDatesOnBehalfAction, fields: fieldsOf(r.id) }} />
                : filedByCaller)}
            />
          </Card>
          <Card className="overflow-hidden" data-leave-on-behalf="cancellations">
            <SectionHeader title={tApprovals('leaveCancellationTitle')} count={waiting.cancellationTotal} />
            {newest(cancellations.length, waiting.cancellationTotal)}
            <LeaveCancellationsTable
              rows={cancellations}
              texts={texts}
              selectable={mayDecide}
              date={date}
              action={(c) => (mayDecide(c)
                ? <DecideButtons action={decideLeaveCancellationOnBehalfAction} id={c.id} fields={fieldsOf(c.id)} nav={nav}
                    labels={{ approve: tApprovals('approve'), reject: tApprovals('reject'), yourRequest: tApprovals('yourRequest') }} />
                : filedByCaller)}
            />
          </Card>
        </div>
      </BulkSelectionProvider>
    </ActingNoteProvider>
  );
}
