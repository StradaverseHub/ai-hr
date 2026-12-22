import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { getSubmission, masterSubmission } from '@/packs/payroll/service';
import { isTransferable } from '@/lib/payroll-txn-submission-model';
import { BulkJobWatch } from '@/components/bulk-job-watch';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { ReviewPanel, TransferPanel } from '../submission-client';
import { SubmissionBadges, SubmissionNotices, SubmissionRecord, SubmissionRows, stillOpen } from '../submission-view';

/**
 * Board 6e7d2d2f (plan revision 2) — one submission as HR reviews it: every row, the files and the history, and the review
 * buttons for a payroll administrator of the company; once confirmed, Check before transfer, what it found, and the transfer
 * itself. The buttons are not there on a submission the reader sent or that
 * holds their own pay; the page says another payroll administrator must review it.
 *
 * Its submitter, and a Master Person of the configuration it was sent under, are taken to their own page: links and
 * notices from before revision 2 all point here. Anyone else gets a 404.
 *
 * READS: the submission with one page of its rows (getSubmission, bounded statements in one read-only transaction); for
 * someone who does not administer its payroll, the header read of a Master Person (one statement).
 */
const BASE = '/payroll/transaction-submission';

export default async function TransactionSubmissionDetailPage({ params, searchParams }: {
  params: Promise<{ submissionId: string }>; searchParams: Promise<{ from?: string }>;
}) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const { submissionId } = await params;
  const from = Number((await searchParams).from);
  const x = await getSubmission(s, submissionId, { lineFrom: Number.isInteger(from) && from > 0 ? from : 1 });
  if (!x && !(await masterSubmission(s, submissionId))) notFound();
  if (!x || x.mine) redirect(`/payroll/my-transaction-submission/${submissionId}`);
  // With HR; one returned for correction is with its submitter, and can only be rejected here.
  const open = stillOpen(x) && x.status !== 'returned', returned = stillOpen(x) && x.status === 'returned';
  const accepts = x.periodState === 'open' || x.periodState === 'processed';

  return (
    <div className={pageWideCls}>
      <PageHeader title={`${x.reference} · ${x.company}`} description={t('detailDescription', { month: x.payPeriod, cycle: x.cycle ?? t('regularPayroll'), submitter: x.submittedBy })}
        back={{ href: BASE, label: t('title') }} actions={<SubmissionBadges x={x} />} />
      <SubmissionNotices x={x} />
      {open && !x.submitterHasAccess && <Card className="border-amber-300 p-4 text-sm" data-access-ended>{t('submitterAccessEnded')}</Card>}
      {open && x.submitterHasAccess && x.blockedPayItems.length > 0 && <Card className="border-amber-300 p-4 text-sm" data-blocked-pay-items>{t('submitterBlockedPayItems', { items: x.blockedPayItems.join(', ') })}</Card>}
      <SubmissionRows x={x} basePath={BASE} />
      {open && (x.canReview
        ? <Card className="p-4">
            <BulkJobWatch running={x.checkRunning || x.transferRunning} />
            {isTransferable(x.status)
              ? <TransferPanel id={x.id} version={x.version} periodOpen={accepts} company={x.company} payMonth={x.payPeriod} cycle={x.cycle} check={x.check}
                  checkRunning={x.checkRunning} transferRunning={x.transferRunning} openRows={x.openRows} transferredRows={x.transferredRows} />
              : <ReviewPanel id={x.id} version={x.version} status={x.status} periodOpen={accepts} />}
          </Card>
        : <Card className="p-4 text-sm" data-review-refused>{t(x.ownSubmission ? 'ownSubmissionHint' : 'ownPayHint')}</Card>)}
      {returned && x.canReview && <Card className="p-4"><ReviewPanel id={x.id} version={x.version} status={x.status} periodOpen={accepts} /></Card>}
      <SubmissionRecord x={x} />
    </div>
  );
}
