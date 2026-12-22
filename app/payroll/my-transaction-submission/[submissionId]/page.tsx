import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { getSubmission, masterSubmission, submitterPayItems } from '@/packs/payroll/service';
import { isEditableBySubmitter, isOpenSubmission, isTransferable } from '@/lib/payroll-txn-submission-model';
import { formatDmyTime } from '@/lib/date-display';
import { Badge, Card, PageHeader, pageWideCls } from '@/components/ui';
import { HeaderEditor, SubmissionEditor, WithdrawButton } from '../../transaction-submission/submission-client';
import { SubmissionBadges, SubmissionNotices, SubmissionRecord, SubmissionRows } from '../../transaction-submission/submission-view';

/**
 * Board 6e7d2d2f (plan revision 2) — one submission on its submitter's own page: the rows, files and history, with the
 * editor while it is a draft or returned and the submitter still has access. When it cannot be sent, the page says why. A
 * Master Person of the configuration it was sent under sees its header only (masterSubmission: named columns, no amount,
 * employee, description, reason or file). A payroll administrator who only reviews it is taken to the HR page.
 *
 * READS: the submission with one page of its rows (getSubmission), and for the editor the caller's permitted Pay Items (one
 * statement). For anyone but its submitter, the header read of a Master Person (one statement); a refusal is a 404.
 */
const BASE = '/payroll/my-transaction-submission';

export default async function MyTransactionSubmissionDetailPage({ params, searchParams }: {
  params: Promise<{ submissionId: string }>; searchParams: Promise<{ from?: string; edit?: string }>;
}) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const { submissionId } = await params;
  const sp = await searchParams;
  const from = Number(sp.from);
  const x = await getSubmission(s, submissionId, { lineFrom: Number.isInteger(from) && from > 0 ? from : 1 });
  if (x && !x.mine) redirect(`/payroll/transaction-submission/${x.id}`);
  if (!x) {
    const m = await masterSubmission(s, submissionId);
    if (!m) notFound();
    const fields = [['submittedBy', m.submittedBy], ['company', m.company], ['payMonth', m.payPeriod], ['payCycle', m.cycle ?? t('regularPayroll')],
      ['submittedOn', m.submittedAt ? formatDmyTime(m.submittedAt) : '—'], ['rows', String(m.rows)]] as const;
    return (
      <div className={pageWideCls}>
        <PageHeader title={m.reference} description={t('coordinateHelp')} back={{ href: `${BASE}?view=coordinate`, label: t('coordinated') }} actions={<Badge>{t(`status.${m.status}` as never)}</Badge>} />
        <Card className="p-4">
          <dl className="grid gap-3 text-sm md:grid-cols-3" data-master-submission>
            {fields.map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{t(key)}</dt><dd>{value}</dd></div>)}
          </dl>
        </Card>
      </div>
    );
  }
  const importing = x.importJob?.running === true;
  const correcting = isEditableBySubmitter(x.status) && !x.purged;
  const editable = correcting && x.submitterHasAccess;
  const accepts = x.periodState === 'open' || x.periodState === 'processed';
  const payItems = editable ? await submitterPayItems(s, x.companyId) : [];
  const editing = editable ? x.lines.find((l) => l.id === sp.edit) ?? null : null;
  const viewHref = `${BASE}/${x.id}${x.lineFrom > 1 ? `?from=${x.lineFrom}` : ''}`;

  return (
    <div className={pageWideCls}>
      <PageHeader title={`${x.reference} · ${x.company}`} description={t('detailDescription', { month: x.payPeriod, cycle: x.cycle ?? t('regularPayroll'), submitter: x.submittedBy })}
        back={{ href: BASE, label: t('mySubmissions') }} actions={<SubmissionBadges x={x} />} />
      <SubmissionNotices x={x} />
      {correcting && !x.submitterHasAccess && <Card role="alert" className="border-amber-300 p-4 text-sm" data-access-ended>{t('accessEnded')}</Card>}
      {editable && x.blockedPayItems.length > 0 && <Card role="alert" className="border-amber-300 p-4 text-sm" data-blocked-pay-items>{t('blockedPayItems', { items: x.blockedPayItems.join(', ') })}</Card>}
      {x.reviewer && isOpenSubmission(x.status) && !correcting && <Card className="p-4 text-sm" data-own-submission>{t('ownSubmissionHint')}</Card>}
      {editable && (
        <Card className="p-4">
          <HeaderEditor id={x.id} version={x.version} company={x.company} companyId={x.companyId} payPeriod={x.payPeriod} cycleId={x.cycleId} description={x.description}
            choices={x.choices} importing={importing} />
        </Card>
      )}
      <SubmissionRows x={x} basePath={BASE} editable={editable} editing={editing?.id ?? null} />
      {editable && (
        <Card className="p-4">
          <SubmissionEditor id={x.id} version={x.version} companyId={x.companyId} payPeriod={x.payPeriod} payItems={payItems} hasRows={x.lines.length > 0}
            canRemoveAttachments={x.status === 'draft' && x.round === 0} importing={importing} importErrors={!importing && x.importJob ? x.importJob.errors : []}
            attachments={x.attachments.map((a) => ({ id: a.id, fileName: a.fileName }))} viewHref={viewHref} canSubmit={accepts && !x.blockedPayItems.length}
            editing={editing && { id: editing.id, lineNo: editing.lineNo, employmentId: editing.employmentId, employeeCode: editing.employeeCode, employeeName: editing.employeeName,
              componentId: editing.componentId, txnDate: editing.txnDate, unit: editing.unit, quantity: editing.quantity, amount: editing.amount, remarks: editing.remarks }} />
        </Card>
      )}
      {x.submitterHasAccess && !importing && !x.purged && ['draft', 'submitted', 'resubmitted'].includes(x.status) && <WithdrawButton id={x.id} version={x.version} draft={x.status === 'draft'} />}
      {isTransferable(x.status) && !x.reviewer && <p className="text-sm text-muted-foreground">{t('confirmedHint')}</p>}
      <SubmissionRecord x={x} />
    </div>
  );
}
