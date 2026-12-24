import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { getSubmission } from '@/packs/payroll/service';
import { isEditableBySubmitter, isLateSubmission } from '@/lib/payroll-txn-submission-model';
import { formatPayPeriodMonth, todayInKualaLumpur } from '@/lib/hr-date';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { HeaderEditor, RemoveSelectedButton, WithdrawButton } from '../../transaction-submission/submission-client';
import { SubmissionBadges, SubmissionNotices, SubmissionRecord, SubmissionRows, SubmissionViewOnly, stillOpen } from '../../transaction-submission/submission-view';
import { SubmissionWorkspace } from '../submission-workspace';

/**
 * Boards 6e7d2d2f and aa66fa72 — one submission on its submitter's own page: the rows, files and history. While it is a draft
 * or returned and the submitter still has access, its rows are entered here as on Enter Transactions, for this submission;
 * once it is with HR it can only be viewed (the service, row security and the status guard refuse a change as well). When it cannot be sent, the page says why: its
 * configuration takes no more, holds one of its Pay Items or employees no longer, or none is chosen yet. A payroll
 * administrator who only reviews it is taken to the HR page; for anyone else it does not exist.
 *
 * READS: the submission with one page of its rows and, while it can be changed, the Pay Items and the
 * first employees of its configuration (getSubmission).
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
  // The cut-off day holds back a first submission only: one HR returned can always be corrected and sent again.
  const today = todayInKualaLumpur(), first = x.status === 'draft';
  const tooLate = first && x.config?.afterCutoff === 'refuse' && isLateSubmission(today, x.submitBy);
  const editing = editable ? x.lines.find((l) => l.id === sp.edit) ?? null : null;
  const viewHref = `${BASE}/${x.id}${x.lineFrom > 1 ? `?from=${x.lineFrom}` : ''}`;

  const month = formatPayPeriodMonth(x.payPeriod, await getLocale());
  return (
    <div className={pageWideCls}>
      <PageHeader title={x.configuration ? `${x.reference} · ${x.configuration}` : x.reference} description={t('ownDescription', { company: x.company, month, cycle: x.cycle ?? t('regularPayroll') })}
        back={{ href: `${BASE}?tab=submissions`, label: t('mySubmissions') }} actions={<SubmissionBadges x={x} own />} />
      {!correcting && <SubmissionViewOnly x={x} />}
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
      {editable && x.config && (
        <SubmissionWorkspace scope={{ configId: x.config.id, companyId: x.companyId, company: x.company, currency: x.currency, payPeriod: x.payPeriod, payItems: x.payItems }} target={{ id: x.id }}
          employees={x.entryEmployees} attachments={x.attachments.map((a) => ({ id: a.id, fileName: a.fileName }))} viewHref={viewHref} canAdd canRemoveFiles={first && x.round === 0}
          state={{ id: x.id, reference: x.reference, version: x.version, rows: x.lineCount, employees: x.employees, total: x.keyedTotal, pricedRows: x.pricedRows, employmentId: null, lineCount: 0, lines: [] }}
          canSubmit={accepts && !tooLate && !x.blockedPayItems.length && !x.blockedEmployees.length} importing={importing} importErrors={!importing && x.importJob ? x.importJob.errors : []}
          edit={editing && { line: { id: editing.id, lineNo: editing.lineNo, componentId: editing.componentId, payItemCode: editing.payItemCode, payItemName: editing.payItemName, txnDate: editing.txnDate,
            unit: editing.unit, quantity: editing.quantity, amount: editing.amount, remarks: editing.remarks },
          employee: { employmentId: editing.employmentId, employeeCode: editing.employeeCode, name: editing.employeeName, employedInPeriod: true, rows: 1, self: false } }} />
      )}
      <SubmissionRows x={x} basePath={BASE} own editable={editable} editing={editing?.id ?? null} />
      <div className="flex flex-wrap gap-3">
        {editable && x.lines.length > 0 && !importing && <RemoveSelectedButton id={x.id} version={x.version} />}
        {x.submitterHasAccess && !importing && !x.purged && ['draft', 'submitted', 'resubmitted'].includes(x.status) && <WithdrawButton id={x.id} version={x.version} draft={first} />}
      </div>
      <SubmissionRecord x={x} files={!(editable && x.config)} />
    </div>
  );
}
