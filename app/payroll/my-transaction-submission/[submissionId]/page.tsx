import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { getSubmission, submitterPayItems } from '@/packs/payroll/service';
import { isEditableBySubmitter, isLateSubmission, isTransferable } from '@/lib/payroll-txn-submission-model';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { HeaderEditor, SubmissionEditor, WithdrawButton } from '../../transaction-submission/submission-client';
import { SubmissionBadges, SubmissionNotices, SubmissionRecord, SubmissionRows, stillOpen } from '../../transaction-submission/submission-view';

/**
 * Boards 6e7d2d2f and aa66fa72 — one submission on its submitter's own page: the rows, files and history, with the editor
 * while it is a draft or returned and the submitter still has access. When it cannot be sent, the page says why: its
 * configuration takes no more, holds one of its Pay Items or employees no longer, or none is chosen yet. A payroll
 * administrator who only reviews it is taken to the HR page; for anyone else it does not exist.
 *
 * READS: the submission with one page of its rows (getSubmission), and for the editor the Pay Items of its configuration (one
 * statement).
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
  if (!x) notFound();
  if (!x.mine) redirect(`/payroll/transaction-submission/${x.id}`);
  const importing = x.importJob?.running === true;
  const correcting = isEditableBySubmitter(x.status) && !x.purged;
  const editable = correcting && x.submitterHasAccess;
  const accepts = x.periodState === 'open' || x.periodState === 'processed';
  const payItems = editable && x.config ? await submitterPayItems(s, { configId: x.config.id, companyId: x.companyId }) : [];
  // The cut-off day holds back a first submission only: one HR returned can always be corrected and sent again.
  const today = todayInKualaLumpur(), first = x.status === 'draft';
  const tooLate = first && x.config?.afterCutoff === 'refuse' && isLateSubmission(today, x.submitBy);
  const editing = editable ? x.lines.find((l) => l.id === sp.edit) ?? null : null;
  const viewHref = `${BASE}/${x.id}${x.lineFrom > 1 ? `?from=${x.lineFrom}` : ''}`;

  return (
    <div className={pageWideCls}>
      <PageHeader title={`${x.reference} · ${x.company}`} description={t('detailDescription', { month: x.payPeriod, cycle: x.cycle ?? t('regularPayroll'), submitter: x.submittedBy })}
        back={{ href: BASE, label: t('mySubmissions') }} actions={<SubmissionBadges x={x} />} />
      <SubmissionNotices x={x} />
      {correcting && !x.submitterHasAccess && <Card role="alert" className="border-amber-300 p-4 text-sm" data-access-ended>{t('accessEnded')}</Card>}
      {editable && x.blockedPayItems.length > 0 && <Card role="alert" className="border-amber-300 p-4 text-sm" data-blocked-pay-items>{t('blockedPayItems', { items: x.blockedPayItems.join(', ') })}</Card>}
      {editable && !x.config && <Card role="alert" className="border-amber-300 p-4 text-sm" data-config-required>{t('error.configRequired')}</Card>}
      {editable && x.blockedEmployees.length > 0 && <Card role="alert" className="border-amber-300 p-4 text-sm" data-blocked-employees>
        {t('blockedEmployees', { employees: x.blockedEmployees.map((e) => [e.employeeCode, e.name].filter(Boolean).join(' ')).join(', ') })}</Card>}
      {x.reviewer && stillOpen(x) && !correcting && <Card className="p-4 text-sm" data-own-submission>{t('ownSubmissionHint')}</Card>}
      {editable && (
        <Card className="p-4">
          <HeaderEditor id={x.id} version={x.version} company={x.company} companyId={x.companyId} configs={x.configChoices} configId={x.config?.id ?? null} payPeriod={x.payPeriod}
            cycleId={x.cycleId} description={x.description} choices={x.choices} importing={importing} today={first ? today : null} />
        </Card>
      )}
      <SubmissionRows x={x} basePath={BASE} editable={editable} editing={editing?.id ?? null} />
      {editable && x.config && (
        <Card className="p-4">
          <SubmissionEditor id={x.id} version={x.version} configId={x.config.id} companyId={x.companyId} payPeriod={x.payPeriod} payItems={payItems} hasRows={x.lines.length > 0}
            canRemoveAttachments={x.status === 'draft' && x.round === 0} importing={importing} importErrors={!importing && x.importJob ? x.importJob.errors : []}
            attachments={x.attachments.map((a) => ({ id: a.id, fileName: a.fileName }))} viewHref={viewHref} canSubmit={accepts && !tooLate && !x.blockedPayItems.length && !x.blockedEmployees.length}
            editing={editing && { id: editing.id, lineNo: editing.lineNo, employmentId: editing.employmentId, employeeCode: editing.employeeCode, employeeName: editing.employeeName,
              componentId: editing.componentId, txnDate: editing.txnDate, unit: editing.unit, quantity: editing.quantity, amount: editing.amount, remarks: editing.remarks }} />
        </Card>
      )}
      {x.submitterHasAccess && !importing && !x.purged && ['draft', 'submitted', 'resubmitted'].includes(x.status) && <WithdrawButton id={x.id} version={x.version} draft={x.status === 'draft'} />}
      {isTransferable(x.status) && !x.restClosedAt && !x.reviewer && <p className="text-sm text-muted-foreground">{t('confirmedHint')}</p>}
      <SubmissionRecord x={x} />
    </div>
  );
}
