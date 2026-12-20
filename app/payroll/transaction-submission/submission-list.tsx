import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge } from '@/components/ui';
import { Pager } from '@/components/pager';
import { formatDmy } from '@/lib/date-display';
import type { KeysetPageState } from '@/lib/pagination';
import type { SubmissionListRow } from '@/packs/payroll/service';

/** Board 6e7d2d2f — the submissions table shared by My submissions and the review queue (server-rendered, one page). */
export async function SubmissionTable({ rows, state, basePath, params, showSubmitter }: {
  rows: SubmissionListRow[]; state: KeysetPageState; basePath: string; params: Record<string, string>; showSubmitter: boolean;
}) {
  const t = await getTranslations('payroll.transactionSubmission');
  const money = (v: string) => Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (!rows.length) return <p className="text-sm text-muted-foreground">{t('empty')}</p>;
  return (
    <div className="space-y-3">
      <div className="ui-table-wrap overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm" data-submission-table>
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">{t('reference')}</th>
              <th className="px-3 py-2">{t('company')}</th>
              <th className="px-3 py-2">{t('payMonth')}</th>
              {showSubmitter && <th className="px-3 py-2">{t('submittedBy')}</th>}
              <th className="px-3 py-2">{t('statusLabel')}</th>
              <th className="px-3 py-2 text-right">{t('employees')}</th>
              <th className="px-3 py-2 text-right">{t('rows')}</th>
              <th className="px-3 py-2 text-right">{t('keyedTotal')}</th>
              <th className="px-3 py-2">{t('submittedOn')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} data-submission-id={r.id}>
                <td className="px-3 py-2"><Link className="text-primary hover:underline" href={`/payroll/transaction-submission/${r.id}`}>{r.reference}</Link>
                  {r.description && <div className="text-xs text-muted-foreground">{r.description}</div>}</td>
                <td className="px-3 py-2">{r.company}</td>
                <td className="px-3 py-2 tabular-nums">{r.payPeriod}</td>
                {showSubmitter && <td className="px-3 py-2">{r.submittedBy}</td>}
                <td className="px-3 py-2"><Badge>{t(`status.${r.status}` as never)}</Badge>
                  {r.late && <span data-submission-late title={r.cutoffOn ? t('lateHint', { date: formatDmy(r.cutoffOn) }) : undefined}>
                    {' '}<Badge variant="warning">{t('late')}</Badge></span>}
                  {r.duplicates > 0 && <div className="text-xs text-muted-foreground" data-submission-duplicates>{t('possibleDuplicate')} · {r.duplicates}</div>}
                  {r.failed > 0 && <div className="text-xs text-destructive">{t('failedRows', { count: r.failed })}</div>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.employees}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.rows}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(r.keyedTotal)}{r.pricedRows > 0 && <div className="text-xs text-muted-foreground">{t('pricedRows', { count: r.pricedRows })}</div>}</td>
                <td className="px-3 py-2 tabular-nums">{r.submittedAt ? formatDmy(r.submittedAt) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager basePath={basePath} params={params} state={state} />
    </div>
  );
}
