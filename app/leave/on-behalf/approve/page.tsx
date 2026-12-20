import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { Button, Card, PageHeader, inputCls, pageWideCls } from '@/components/ui';
import { formatDays } from '@/lib/day-format';
import { leaveOnBehalfPurposesHeld, leaveOnBehalfQueue, LEAVE_ON_BEHALF_NOTE_MAX } from '@/packs/leave/service';
import { decideLeaveOnBehalfAction } from '../actions';
import { LeaveOnBehalfBanner, LeaveOnBehalfPicker, parseAfter, parseQuery } from '../picker';

/**
 * Board 60c7dca0 — Leave › HR › Approve on Behalf. Step one: choose the unavailable approver. Step two: the pending
 * applications whose CURRENT step waits for that approver, in the companies where the caller holds
 * `leave.approve_on_behalf` (one set-based read, keyset paging). Each is approved or rejected for the approver with a
 * required acting note (and, to reject, a reason), through the one decision path; only the current step is decided.
 */
export default async function LeaveApproveOnBehalfPage({ searchParams }: { searchParams: Promise<{ q?: string; after?: string; approver?: string }> }) {
  const { s } = await scopedSession(), sp = await searchParams;
  const t = await getTranslations('leaveOnBehalf');
  const header = <PageHeader title={t('approveTitle')} description={t('approveHelp')} />;
  const held = await leaveOnBehalfPurposesHeld(s);
  if (!held.has('approve')) return <div className={pageWideCls}>{header}<Card className="p-5"><p className="text-sm text-muted-foreground">{t('noPermission')}</p></Card></div>;
  if (!sp.approver) {
    return <div className={pageWideCls + ' space-y-5'}>{header}
      <LeaveOnBehalfPicker s={s} purpose="approve" basePath="/leave/on-behalf/approve" query={parseQuery(sp.q)} after={parseAfter(sp.after)} chooseParam="approver" />
    </div>;
  }
  const after = parseAfter(sp.after);
  const queue = await leaveOnBehalfQueue(s, sp.approver, after);
  if (!queue) notFound();
  const { approver, rows, more } = queue;
  const base = `/leave/on-behalf/approve?approver=${encodeURIComponent(approver.employmentId)}`;
  const nextHref = more && rows.length ? `${base}&after=${encodeURIComponent(rows[rows.length - 1].leaveRequestId)}` : null;
  return <div className={pageWideCls + ' space-y-5'}>{header}
    <LeaveOnBehalfBanner name={approver.name} employeeCode={approver.employeeCode} company={approver.company} changeHref="/leave/on-behalf/approve" kind="approver" />
    <Card className="space-y-4 p-5">
      <h2 className="font-semibold">{t('pendingTitle', { name: approver.name })}</h2>
      <p className="text-xs text-muted-foreground">{t('approveAudit')}</p>
      {rows.length ? (
        <ul className="divide-y divide-border" aria-label={t('pendingTitle', { name: approver.name })}>
          {rows.map((row) => (
            <li key={row.leaveRequestId} className="space-y-3 py-4 text-sm" data-leave-on-behalf-row={row.leaveRequestId}>
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <p className="font-medium">{[row.employeeName, row.employeeCode].filter(Boolean).join(' · ')}</p>
                  <p className="text-xs text-muted-foreground">{row.company}</p>
                </div>
                <div className="text-right">
                  <p>{row.leaveType} · {formatDays(Number(row.days))}</p>
                  <p className="text-xs text-muted-foreground">{row.startDate === row.endDate ? row.startDate : `${row.startDate} – ${row.endDate}`}</p>
                </div>
              </div>
              {row.reason && <p className="text-xs"><span className="text-muted-foreground">{t('reason')}: </span>{row.reason}</p>}
              {row.submittedByName && <p className="text-xs text-muted-foreground">{t('submittedOnBehalfBy', { name: row.submittedByName })}</p>}
              <form action={decideLeaveOnBehalfAction} className="grid gap-2 sm:grid-cols-2">
                <input type="hidden" name="approver" value={approver.employmentId} />
                <input type="hidden" name="leaveRequestId" value={row.leaveRequestId} />
                <input type="hidden" name="expectedStep" value={row.stepIndex == null ? '' : String(row.stepIndex)} />
                <label className="block text-xs">{t('noteLabel')}
                  <textarea name="note" required maxLength={LEAVE_ON_BEHALF_NOTE_MAX} rows={2} placeholder={t('notePlaceholder')} className={`${inputCls} mt-1 w-full`} />
                </label>
                <label className="block text-xs">{t('rejectReasonLabel')}
                  <textarea name="rejectReason" maxLength={1000} rows={2} placeholder={t('rejectReasonPlaceholder')} className={`${inputCls} mt-1 w-full`} />
                </label>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <Button type="submit" name="decision" value="approved" className="min-h-11">{t('approveOnBehalf')}</Button>
                  <Button type="submit" name="decision" value="rejected" variant="outline" className="min-h-11">{t('rejectOnBehalf')}</Button>
                </div>
              </form>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{t('pendingEmpty')}</p>}
      {(after || nextHref) && (
        <nav className="flex gap-3 text-sm" aria-label={t('pages')}>
          {after && <Link className="inline-flex min-h-11 items-center text-primary underline" href={base}>{t('first')}</Link>}
          {nextHref && <Link className="inline-flex min-h-11 items-center text-primary underline" href={nextHref}>{t('next')}</Link>}
        </nav>
      )}
    </Card>
  </div>;
}
