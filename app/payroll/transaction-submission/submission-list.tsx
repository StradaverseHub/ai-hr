import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Badge, tableWrapCls, tbodyCls, theadCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import type { KeysetPageState } from '@/lib/pagination';
import { submissionTone } from '@/lib/payroll-txn-submission-model';
import type { SubmissionListRow } from '@/packs/payroll/service';

/** What its submitter does with it next. */
const todo = (status: SubmissionListRow['status']) => (status === 'draft' ? 'continueSubmission' : status === 'returned' ? 'correctSubmission' : 'viewSubmission');

/**
 * Boards 6e7d2d2f and aa66fa72 — the submissions tables (server-rendered, one page): `mine` on Payroll > Management
 * Transaction Submission > My Submissions, with the configuration and what can still be done with each, and `review` on Payroll >
 * Transaction Submission, which adds the payroll cycle HR chose, who submitted it and the keyed total.
 */
export async function SubmissionTable({ rows, state, basePath, params, view }: {
  rows: SubmissionListRow[]; state: KeysetPageState; basePath: string; params: Record<string, string>; view: 'mine' | 'review';
}) {
  const t = await getTranslations('payroll.transactionSubmission');
  const money = (v: string) => Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const review = view === 'review', locale = await getLocale();
  if (!rows.length) return <p className="text-sm text-muted-foreground">{t('empty')}</p>;
  return (
    <div className="space-y-3">
      <div className={tableWrapCls}>
        <table className="w-full text-sm" data-submission-table={view}>
          <thead className={theadCls}>
            <tr>
              <th className="px-3 py-2">{t('reference')}</th>
              {!review && <th className="px-3 py-2">{t('configuration')}</th>}
              <th className="px-3 py-2">{t('company')}</th>
              <th className="px-3 py-2">{t('payMonth')}</th>
              {review && <th className="px-3 py-2">{t('payCycle')}</th>}
              {review && <th className="px-3 py-2">{t('submittedBy')}</th>}
              {review && <th className="px-3 py-2">{t('submittedOn')}</th>}
              {review && <th className="px-3 py-2 text-right">{t('employees')}</th>}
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
                {!review && <td className="px-3 py-2">{r.configuration ?? '—'}</td>}
                <td className="px-3 py-2">{r.company}</td>
                <td className="px-3 py-2 tabular-nums">{review ? r.payPeriod : formatPayPeriodMonth(r.payPeriod, locale)}</td>
                {review && <td className="px-3 py-2">{r.cyclePending ? <Badge variant="warning" data-cycle-pending>{t('cycleNotChosen')}</Badge> : r.cycle ?? t('regularPayroll')}</td>}
                {review && <td className="px-3 py-2">{r.submittedBy}</td>}
                {review && <td className="px-3 py-2 tabular-nums">{r.submittedAt ? formatDmy(r.submittedAt) : '—'}</td>}
                {review && <td className="px-3 py-2 text-right tabular-nums">{r.employees}</td>}
                <td className="px-3 py-2 text-right tabular-nums">{r.rows}</td>
                {review
                  ? <td className="px-3 py-2 text-right tabular-nums">{money(r.keyedTotal)}{r.pricedRows > 0 && <div className="text-xs text-muted-foreground">{t('pricedRows', { count: r.pricedRows })}</div>}</td>
                  : <td className="px-3 py-2 tabular-nums">{r.submittedAt ? formatDmyTime(r.submittedAt) : '—'}</td>}
                <td className="px-3 py-2"><Badge variant={submissionTone(r.status, !review)}>{t(`status.${r.status}` as never)}</Badge>
                  {r.restClosed && <span data-rest-closed>{' '}<Badge>{t('restClosed')}</Badge></span>}
                  {r.late && <span data-submission-late title={r.cutoffOn ? t('lateHint', { date: formatDmy(r.cutoffOn) }) : undefined}>
                    {' '}<Badge variant="warning">{t('late')}</Badge></span>}
                  {r.duplicates > 0 && <div className="text-xs text-muted-foreground" data-submission-duplicates>{t('possibleDuplicate')} · {r.duplicates}</div>}
                  {r.failed > 0 && <div className="text-xs text-destructive">{t('failedRows', { count: r.failed })}</div>}</td>
                {!review && <td className="px-3 py-2"><Link className="text-primary hover:underline" href={`${basePath}/${r.id}`} aria-label={`${t(todo(r.status))} ${r.reference}`} data-submission-open={r.status}>
                  {t(todo(r.status))}</Link></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager basePath={basePath} params={params} state={state} />
    </div>
  );
}
