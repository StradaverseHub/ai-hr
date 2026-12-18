import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { getSubmission, submitterPayItems } from '@/packs/payroll/service';
import { isEditableBySubmitter } from '@/lib/payroll-txn-submission-model';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { Badge, Card, PageHeader, pageWideCls } from '@/components/ui';
import { ReviewPanel, SubmissionEditor, WithdrawButton } from '../submission-client';

/**
 * Board 6e7d2d2f — one Payroll Transaction Submission: its rows, attachments, history and earlier versions, with the
 * submitter's editor while it is a draft or returned, and the reviewer's decisions. Row security decides who reads it
 * (the submitter, the company's reviewers and its payroll administrators); a refusal is a 404.
 *
 * READS: the submission with its rows (at most 2,000), attachment names, history and version list (five bounded
 * statements in one read-only transaction), and for the submitter's editor the granted Pay Items (one statement).
 */
export default async function TransactionSubmissionDetailPage({ params }: { params: Promise<{ submissionId: string }> }) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const { submissionId } = await params;
  const x = await getSubmission(s, submissionId);
  if (!x) notFound();
  const editable = x.mine && isEditableBySubmitter(x.status);
  const payItems = editable ? await submitterPayItems(s, x.companyId) : [];
  const money = (v: string | null) => (v == null ? t('pricedByPayItemShort') : Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const back = x.mine || !x.reviewer
    ? { href: '/payroll/transaction-submission', label: t('mySubmissions') }
    : { href: '/payroll/transaction-submission/review', label: t('reviewTitle') };

  return (
    <div className={pageWideCls}>
      <PageHeader title={`${x.reference} · ${x.company}`} description={t('detailDescription', { month: x.payPeriod, submitter: x.submittedBy })} back={back}
        actions={<Badge>{t(`status.${x.status}` as never)}</Badge>} />
      {x.decisionReason && (x.status === 'returned' || x.status === 'rejected') && (
        <Card className="border-amber-300 p-4 text-sm"><strong>{t(x.status === 'returned' ? 'returnedReason' : 'rejectedReason')}</strong> {x.decisionReason}</Card>
      )}
      {x.description && <p className="text-sm">{x.description}</p>}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('rowsTitle', { count: x.lines.length })}</h2>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!x.lines.length && <p className="text-sm text-muted-foreground">{t('noRows')}</p>}
      </section>

      {editable && <Card className="p-4"><SubmissionEditor id={x.id} version={x.version} companyId={x.companyId} payPeriod={x.payPeriod} payItems={payItems}
        lineIds={x.lines.map((l) => l.id)} canRemoveAttachments={x.status === 'draft' && x.round === 0}
        attachments={x.attachments.map((a) => ({ id: a.id, fileName: a.fileName }))} /></Card>}
      {x.mine && ['draft', 'submitted', 'resubmitted'].includes(x.status) && <WithdrawButton id={x.id} version={x.version} />}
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
