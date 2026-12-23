import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { listRuns } from '@/core/api-builder/run';
import { apiBuilderPeople } from '@/core/api-builder/screens';
import { ApiBuilderFrame, formatWhen } from '../frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from '../gate';
import { apiBuilderReason } from '../labels';

/**
 * Board 4972accf — the Run history tab: every run and test the person may see, newest first, 50 a page (keyset: the
 * "Older" link carries the last row's time and id). Each row shows the time, the action, who started it, whether it
 * was a test, its state, records, batches accepted, the response code and our own explanation, including whether the
 * token step or the data step failed. Never employee data or the receiver's reply text. Reads: the reach, one page of
 * runs, the people named.
 */
const PAGE = 50;
function parseBefore(value: string | undefined): { createdAt: Date; id: string } | undefined {
  const match = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)~([0-9a-f-]{36})$/i.exec(value ?? '');
  if (!match) return undefined;
  const createdAt = new Date(match[1]);
  return Number.isFinite(createdAt.getTime()) ? { createdAt, id: match[2] } : undefined;
}

export default async function ApiRunsPage({ searchParams }: { searchParams: Promise<{ error?: string; before?: string }> }) {
  const { s } = await scopedSession();
  await apiBuilderGate(s);
  const t = await getTranslations('apiBuilder'), locale = await getLocale();
  const { error, before } = await searchParams;
  const runs = await listRuns(s, { before: parseBefore(before), limit: PAGE });
  const people = await apiBuilderPeople(s, runs.map(run => run.startedBy));
  const last = runs.at(-1);
  return (
    <ApiBuilderFrame tab="runs" error={error}>
      {runs.length === 0 ? <Card className="p-6 text-sm text-muted-foreground">{t('runs.empty')}</Card> : (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}><tr>
              <th className={thCls}>{t('runs.when')}</th><th className={thCls}>{t('runs.action')}</th><th className={thCls}>{t('runs.startedBy')}</th>
              <th className={thCls}>{t('runs.state.label')}</th><th className={thCls}>{t('runs.records')}</th><th className={thCls}>{t('runs.batches')}</th>
              <th className={thCls}>{t('runs.code')}</th><th className={thCls}>{t('runs.outcome')}</th>
            </tr></thead>
            <tbody className={tbodyCls}>
              {runs.map(run => {
                const reason = apiBuilderReason(run.reason, run.statusCode);
                return (
                  <tr key={run.id}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums"><Link href={`/admin/settings/api-builder/runs/${run.id}`} className="text-primary hover:underline">{formatWhen(locale, run.createdAt)}</Link></td>
                    <td className="px-3 py-2">{run.actionName}{run.kind === 'test' && <span className="ml-2 text-xs text-muted-foreground">{t('runs.kind.test')}</span>}</td>
                    <td className="px-3 py-2">{people[run.startedBy] ?? t('someone')}</td>
                    <td className="px-3 py-2">{t(`runs.state.${run.state}`)}</td>
                    <td className="px-3 py-2 tabular-nums">{run.records}</td>
                    <td className="px-3 py-2 tabular-nums">{run.acceptedBatches} / {run.batches}</td>
                    <td className="px-3 py-2 tabular-nums">{run.statusCode ?? '—'}</td>
                    <td className="px-3 py-2">{run.failedStep ? `${t(`runs.step.${run.failedStep}`)}: ` : ''}{run.reason ? t(`reasons.${reason.key}`, reason.values) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label={t('runs.pages')} className="flex gap-4 text-sm">
        {before && <Link href="/admin/settings/api-builder/runs" className="text-primary hover:underline">{t('runs.newest')}</Link>}
        {last && runs.length === PAGE && <Link href={`/admin/settings/api-builder/runs?before=${encodeURIComponent(`${last.createdAt.toISOString()}~${last.id}`)}`} className="text-primary hover:underline">{t('runs.older')}</Link>}
      </nav>
    </ApiBuilderFrame>
  );
}
