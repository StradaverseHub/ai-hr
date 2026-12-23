import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, tableWrapCls, tbodyCls, theadCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { formatDmy } from '@/lib/date-display';
import type { KeysetPageState } from '@/lib/pagination';
import { isEditableBySubmitter } from '@/lib/payroll-txn-submission-model';
import type { MasterSubmissionRow, SubmissionListRow } from '@/packs/payroll/service';

/**
 * Board 6e7d2d2f — the submissions tables (server-rendered, one page): `mine` on Payroll > My Payroll Transaction
 * Submission and `review` on Payroll > Transaction Submission, which adds who submitted it and the keyed total.
 */
export async function SubmissionTable({ rows, state, basePath, params, view }: {
  rows: SubmissionListRow[]; state: KeysetPageState; basePath: string; params: Record<string, string>; view: 'mine' | 'review';
}) {
  const t = await getTranslations('payroll.transactionSubmission');
  const money = (v: string) => Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const review = view === 'review';
  if (!rows.length) return <p className="text-sm text-muted-foreground">{t('empty')}</p>;
  return (
    <div className="space-y-3">
      <div className={tableWrapCls}>
        <table className="w-full text-sm" data-submission-table={view}>
          <thead className={theadCls}>
            <tr>
              <th className="px-3 py-2">{t('reference')}</th>
              <th className="px-3 py-2">{t('company')}</th>
              <th className="px-3 py-2">{t('payMonth')}</th>
              <th className="px-3 py-2">{t('payCycle')}</th>
              {review && <th className="px-3 py-2">{t('submittedBy')}</th>}
              {review && <th className="px-3 py-2">{t('submittedOn')}</th>}
              <th className="px-3 py-2 text-right">{t('employees')}</th>
              <th className="px-3 py-2 text-right">{t('rows')}</th>
              {review ? <th className="px-3 py-2 text-right">{t('keyedTotal')}</th> : <th className="px-3 py-2">{t('submittedOn')}</th>}
              <th className="px-3 py-2">{t('statusLabel')}</th>
              {!review && <th className="px-3 py-2">{t('actionColumn')}</th>}
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((r) => (
              <tr key={r.id} data-submission-id={r.id}>
                <td className="px-3 py-2"><Link className="text-primary hover:underline" href={`${basePath}/${r.id}`}>{r.reference}</Link>
                  {r.description && <div className="text-xs text-muted-foreground">{r.description}</div>}</td>
                <td className="px-3 py-2">{r.company}</td>
                <td className="px-3 py-2 tabular-nums">{r.payPeriod}</td>
                <td className="px-3 py-2">{r.cycle ?? t('regularPayroll')}</td>
                {review && <td className="px-3 py-2">{r.submittedBy}</td>}
                {review && <td className="px-3 py-2 tabular-nums">{r.submittedAt ? formatDmy(r.submittedAt) : '—'}</td>}
                <td className="px-3 py-2 text-right tabular-nums">{r.employees}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.rows}</td>
                {review
                  ? <td className="px-3 py-2 text-right tabular-nums">{money(r.keyedTotal)}{r.pricedRows > 0 && <div className="text-xs text-muted-foreground">{t('pricedRows', { count: r.pricedRows })}</div>}</td>
                  : <td className="px-3 py-2 tabular-nums">{r.submittedAt ? formatDmy(r.submittedAt) : '—'}</td>}
                <td className="px-3 py-2"><Badge variant={r.status === 'transfer_failed' ? 'danger' : undefined}>{t(`status.${r.status}` as never)}</Badge>
                  {r.restClosed && <span data-rest-closed>{' '}<Badge>{t('restClosed')}</Badge></span>}
                  {r.late && <span data-submission-late title={r.cutoffOn ? t('lateHint', { date: formatDmy(r.cutoffOn) }) : undefined}>
                    {' '}<Badge variant="warning">{t('late')}</Badge></span>}
                  {r.duplicates > 0 && <div className="text-xs text-muted-foreground" data-submission-duplicates>{t('possibleDuplicate')} · {r.duplicates}</div>}
                  {r.failed > 0 && <div className="text-xs text-destructive">{t('failedRows', { count: r.failed })}</div>}</td>
                {!review && <td className="px-3 py-2"><Link className="text-primary hover:underline" href={`${basePath}/${r.id}`}>
                  {t(isEditableBySubmitter(r.status) ? 'editSubmission' : 'viewSubmission')}</Link></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager basePath={basePath} params={params} state={state} />
    </div>
  );
}

/** What a Master Person follows: header columns only. No amount, employee, description, reason or file is read for it. */
export async function MasterSubmissionTable({ rows, state, basePath, params }: {
  rows: MasterSubmissionRow[]; state: KeysetPageState; basePath: string; params: Record<string, string>;
}) {
  const t = await getTranslations('payroll.transactionSubmission');
  if (!rows.length) return <p className="text-sm text-muted-foreground">{t('empty')}</p>;
  return (
    <div className="space-y-3">
      <div className={tableWrapCls}>
        <table className="w-full text-sm" data-submission-table="coordinate">
          <thead className={theadCls}>
            <tr>
              <th className="px-3 py-2">{t('reference')}</th>
              <th className="px-3 py-2">{t('submittedBy')}</th>
              <th className="px-3 py-2">{t('company')}</th>
              <th className="px-3 py-2">{t('payMonth')}</th>
              <th className="px-3 py-2">{t('payCycle')}</th>
              <th className="px-3 py-2">{t('submittedOn')}</th>
              <th className="px-3 py-2 text-right">{t('rows')}</th>
              <th className="px-3 py-2">{t('statusLabel')}</th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((r) => (
              <tr key={r.id} data-submission-id={r.id}>
                <td className="px-3 py-2"><Link className="text-primary hover:underline" href={`${basePath}/${r.id}`}>{r.reference}</Link></td>
                <td className="px-3 py-2">{r.submittedBy}</td>
                <td className="px-3 py-2">{r.company}</td>
                <td className="px-3 py-2 tabular-nums">{r.payPeriod}</td>
                <td className="px-3 py-2">{r.cycle ?? t('regularPayroll')}</td>
                <td className="px-3 py-2 tabular-nums">{r.submittedAt ? formatDmy(r.submittedAt) : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.rows}</td>
                <td className="px-3 py-2"><Badge>{t(`status.${r.status}` as never)}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager basePath={basePath} params={params} state={state} />
    </div>
  );
}
