import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { getSubmission, submitterPayItems } from '@/packs/payroll/service';
import { SUBMISSION_LINES_PAGE, isEditableBySubmitter } from '@/lib/payroll-txn-submission-model';
import { BulkJobWatch } from '@/components/bulk-job-watch';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { Badge, Card, PageHeader, pageWideCls } from '@/components/ui';
import { ReviewPanel, SubmissionEditor, WithdrawButton } from '../submission-client';

/**
 * Board 6e7d2d2f — one Payroll Transaction Submission: its rows, attachments, history and earlier versions, with the
 * submitter's editor while it is a draft or returned, and the reviewer's decisions. Row security decides who reads it
 * (the submitter, the company's reviewers and its payroll administrators); a refusal is a 404.
 *
 * READS: the submission with one page of its rows (SUBMISSION_LINES_PAGE, from line number `from`; a submission holds up
 * to 20,000), the row count, attachment names, history, version list and its background import's job row (bounded
 * statements in one read-only transaction), and for the submitter's editor the granted Pay Items (one statement). While
 * a background import runs, the page is drawn again every few seconds (BulkJobWatch) until it finishes.
 */
export default async function TransactionSubmissionDetailPage({ params, searchParams }: {
  params: Promise<{ submissionId: string }>; searchParams: Promise<{ from?: string }>;
}) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const { submissionId } = await params;
  const from = Number((await searchParams).from);
  const x = await getSubmission(s, submissionId, { lineFrom: Number.isInteger(from) && from > 0 ? from : 1 });
  if (!x) notFound();
  const job = x.importJob;
  const importing = job?.running === true;
  const editable = x.mine && isEditableBySubmitter(x.status) && !x.purged;
  const lineHref = (n: number) => `/payroll/transaction-submission/${x.id}${n > 1 ? `?from=${n}` : ''}`;
  const firstShown = x.lines[0]?.lineNo ?? 0, lastShown = x.lines[x.lines.length - 1]?.lineNo ?? 0;
  const payItems = editable ? await submitterPayItems(s, x.companyId) : [];
  const money = (v: string | null) => (v == null ? t('pricedByPayItemShort') : Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const back = x.mine || !x.reviewer
    ? { href: '/payroll/transaction-submission', label: t('mySubmissions') }
    : { href: '/payroll/transaction-submission/review', label: t('reviewTitle') };

  return (
    <div className={pageWideCls}>
      <PageHeader title={`${x.reference} · ${x.company}`} description={t('detailDescription', { month: x.payPeriod, submitter: x.submittedBy })} back={back}
        actions={<span className="inline-flex items-center gap-2"><Badge>{t(`status.${x.status}` as never)}</Badge>
          {x.late && <Badge variant="warning" data-submission-late>{t('late')}</Badge>}</span>} />
      {x.late && x.cutoffOn && <p className="text-sm text-muted-foreground">{t('lateHint', { date: formatDmy(x.cutoffOn) })}</p>}
      {x.duplicates > 0 && <Card className="p-3 text-sm" data-submission-duplicates>{t('duplicatesFound', { count: x.duplicates })}</Card>}
      {job && (
        <Card className="space-y-2 p-4 text-sm" data-submission-import-job={job.state}>
          <BulkJobWatch running={importing} />
          {importing
            ? <p role="status">{job.stepsTotal > 0 ? t('importProgress', { done: job.stepsDone, total: job.stepsTotal }) : t('importPreparing')}</p>
            : job.state === 'completed'
              ? <p role="status">{t('importFinished', { added: Number(job.counters.added ?? 0), refused: Number(job.counters.refused ?? 0) + Number(job.counters.refusedLater ?? 0) })}</p>
              : <p role="status" className="text-destructive">{t('importStopped')}</p>}
          {!importing && job.errorsTotal > job.errors.length && <p className="text-xs text-muted-foreground">{t('importErrorsKept', { kept: job.errors.length, total: job.errorsTotal })}</p>}
        </Card>
      )}
      {x.decisionReason && (x.status === 'returned' || x.status === 'rejected') && (
        <Card className="border-amber-300 p-4 text-sm"><strong>{t(x.status === 'returned' ? 'returnedReason' : 'rejectedReason')}</strong> {x.decisionReason}</Card>
      )}
      {x.description && <p className="text-sm">{x.description}</p>}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('rowsTitle', { count: x.lineCount })}</h2>
        <div className="ui-table-wrap overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm" data-submission-lines>
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                {editable && <th className="px-2 py-2"><span className="sr-only">{t('select')}</span></th>}
                <th className="px-2 py-2">#</th>
                <th className="px-2 py-2">{t('employeeId')}</th>
                <th className="px-2 py-2">{t('employee')}</th>
                <th className="px-2 py-2">{t('payItem')}</th>
                <th className="px-2 py-2">{t('effectiveDate')}</th>
                <th className="px-2 py-2 text-right">{t('quantity')}</th>
                <th className="px-2 py-2 text-right">{t('amount')}</th>
                <th className="px-2 py-2">{t('remarks')}</th>
                <th className="px-2 py-2">{t('transfer')}</th>
                <th className="px-2 py-2">{t('duplicatesColumn')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {x.lines.map((l) => (
                <tr key={l.id} data-line-id={l.id}>
                  {editable && <td className="px-2 py-1"><input type="checkbox" data-line-select value={l.id} aria-label={t('select')} /></td>}
                  <td className="px-2 py-1 tabular-nums">{l.lineNo}</td>
                  <td className="px-2 py-1">{l.employeeCode ?? '—'}</td>
                  <td className="px-2 py-1">{l.employeeName}</td>
                  <td className="px-2 py-1">{l.payItemCode} · {l.payItemName}</td>
                  <td className="px-2 py-1 tabular-nums">{formatDmy(l.txnDate)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{l.quantity ?? '—'}{l.unit && l.quantity ? ` ${t(`unit.${l.unit}` as never)}` : ''}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{money(l.amount)}</td>
                  <td className="px-2 py-1">{l.remarks ?? '—'}</td>
                  <td className="px-2 py-1">{l.txnId ? t('lineTransferred') : l.transferError ? <span className="text-destructive">{t(`transferError.${l.transferError}` as never)}</span> : '—'}</td>
                  <td className="px-2 py-1" data-line-duplicate={l.duplicateOf ? 'yes' : undefined}>
                    {!l.duplicateOf ? '—' : 'reference' in l.duplicateOf
                      ? <span title={t('duplicateOfSubmission', { reference: l.duplicateOf.reference })}><Badge variant="warning">{t('possibleDuplicate')}</Badge>{' '}
                          <a className="text-primary hover:underline" href={`/payroll/transaction-submission/${l.duplicateOf.submissionId}`}>{l.duplicateOf.reference}</a></span>
                      : <span title={t('duplicateOfTxn')}><Badge variant="warning">{t('possibleDuplicate')}</Badge></span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!x.lines.length && <p className="text-sm text-muted-foreground">{t('noRows')}</p>}
        {x.lineCount > SUBMISSION_LINES_PAGE && (
          <nav className="flex flex-wrap items-center gap-3 text-sm" data-submission-rows-pager>
            <span className="text-muted-foreground">{t('rowsPage', { from: firstShown, to: lastShown, total: x.lineCount })}</span>
            {x.prevLineFrom != null && <a className="text-primary hover:underline" href={lineHref(x.prevLineFrom)}>{t('previousRows')}</a>}
            {x.nextLineFrom != null && <a className="text-primary hover:underline" href={lineHref(x.nextLineFrom)}>{t('nextRows')}</a>}
          </nav>
        )}
      </section>

      {editable && <Card className="p-4"><SubmissionEditor id={x.id} version={x.version} companyId={x.companyId} payPeriod={x.payPeriod} payItems={payItems}
        lineIds={x.lines.map((l) => l.id)} canRemoveAttachments={x.status === 'draft' && x.round === 0} importing={importing}
        importErrors={!importing && job ? job.errors : []}
        attachments={x.attachments.map((a) => ({ id: a.id, fileName: a.fileName }))} /></Card>}
      {x.mine && !importing && !x.purged && ['draft', 'submitted', 'resubmitted'].includes(x.status) && <WithdrawButton id={x.id} version={x.version} />}
      {x.reviewer && <Card className="p-4"><ReviewPanel id={x.id} version={x.version} status={x.status} canConfirm={!x.mine} canTransfer={x.payrollAdmin} /></Card>}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('attachments')}</h2>
        {x.attachments.length ? (
          <ul className="space-y-1 text-sm">
            {x.attachments.map((a) => <li key={a.id}><a className="text-primary hover:underline" href={`/payroll/transaction-submission/attachments/${a.id}`}>{a.fileName}</a>
              <span className="text-muted-foreground"> · {Math.ceil(a.sizeBytes / 1024)} KB · {formatDmyTime(a.uploadedAt)}</span></li>)}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t('noAttachments')}</p>}
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('history')}</h2>
        <ul className="space-y-1 text-sm" data-submission-history>
          {x.history.map((h, i) => <li key={i}>{formatDmyTime(h.at)} · {t(`action.${h.action}` as never)} · {h.actor}{h.reason ? ` — ${h.reason}` : ''}</li>)}
        </ul>
        {x.versions.length > 0 && <p className="text-xs text-muted-foreground">{t('versions', { list: x.versions.map((v) => t('versionItem', { round: v.round, rows: v.rows })).join(', ') })}</p>}
      </section>
    </div>
  );
}
