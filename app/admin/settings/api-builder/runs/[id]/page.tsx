import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ApiBuilderError } from '@/core/api-builder/access';
import { readRun } from '@/core/api-builder/run';
import { apiBuilderPeople } from '@/core/api-builder/screens';
import { ApiBuilderFrame, formatWhen } from '../../frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from '../../gate';
import { apiBuilderReason } from '../../labels';

/**
 * Board 4972accf — ONE RUN: when, who started it, whether it was a test, its state and, per numbered batch, the
 * delivery id the receiver can use to recognise a repeat, the records, the response code and our explanation. When a
 * run stopped after some batches were accepted, the page says so: Run now sends everything again (stage 1 has no
 * "send the rest"). Never employee data or reply text. Reads: the reach, the run with its batches, the person named.
 */
export default async function ApiRunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { s } = await scopedSession();
  await apiBuilderGate(s);
  const { id } = await params, { error } = await searchParams;
  const t = await getTranslations('apiBuilder'), locale = await getLocale();
  const run = await readRun(s, id).catch(e => { if (e instanceof ApiBuilderError && e.code === 'not_found') notFound(); throw e; });
  const people = await apiBuilderPeople(s, [run.startedBy]);
  const reason = apiBuilderReason(run.reason, run.statusCode);
  const active = run.state === 'queued' || run.state === 'running';
  return (
    <ApiBuilderFrame tab="runs" title={t('runs.title', { action: run.actionName })} description={formatWhen(locale, run.createdAt)}
      back={{ href: '/admin/settings/api-builder/runs', label: t('backToRuns') }} error={error}>
      {run.kind === 'test' && <p role="status" className="text-sm text-muted-foreground">{t('runs.testNote')}</p>}
      {active && <p role="status" className="text-sm">{t('runs.activeNote')}</p>}
      {run.state === 'partial' || (run.state === 'failed' && run.acceptedBatches > 0) ? <p role="alert" className="text-sm text-amber-800 dark:text-amber-200">{t('runs.partialNote', { accepted: run.acceptedBatches, batches: run.batches })}</p> : null}
      <Card className="space-y-3 p-4">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
          <dt className="text-muted-foreground">{t('runs.action')}</dt><dd><Link href={`/admin/settings/api-builder/${run.actionId}`} className="text-primary hover:underline">{run.actionName}</Link></dd>
          <dt className="text-muted-foreground">{t('runs.startedBy')}</dt><dd>{people[run.startedBy] ?? t('someone')}</dd>
          <dt className="text-muted-foreground">{t('runs.state.label')}</dt><dd>{t(`runs.state.${run.state}`)}</dd>
          <dt className="text-muted-foreground">{t('runs.records')}</dt><dd className="tabular-nums">{run.records}</dd>
          <dt className="text-muted-foreground">{t('runs.batches')}</dt><dd className="tabular-nums">{run.acceptedBatches} / {run.batches}</dd>
          <dt className="text-muted-foreground">{t('runs.code')}</dt><dd className="tabular-nums">{run.statusCode ?? '—'}</dd>
          <dt className="text-muted-foreground">{t('runs.outcome')}</dt>
          <dd>{run.failedStep ? `${t(`runs.step.${run.failedStep}`)}: ` : ''}{run.reason ? t(`reasons.${reason.key}`, reason.values) : run.state === 'succeeded' ? t('runs.allAccepted') : '—'}</dd>
          <dt className="text-muted-foreground">{t('runs.finished')}</dt><dd>{formatWhen(locale, run.finishedAt)}</dd>
        </dl>
      </Card>
      {run.batchList.length > 0 && (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}><tr>
              <th className={thCls}>{t('runs.batch')}</th><th className={thCls}>{t('runs.deliveryId')}</th><th className={thCls}>{t('runs.records')}</th>
              <th className={thCls}>{t('runs.state.label')}</th><th className={thCls}>{t('runs.code')}</th><th className={thCls}>{t('runs.sentAt')}</th>
            </tr></thead>
            <tbody className={tbodyCls}>
              {run.batchList.map(batch => {
                const batchReason = apiBuilderReason(batch.reason, batch.statusCode);
                return (
                  <tr key={batch.batch}>
                    <td className="px-3 py-2 tabular-nums">{batch.batch}</td>
                    <td className="px-3 py-2 font-mono text-xs">{batch.deliveryId}</td>
                    <td className="px-3 py-2 tabular-nums">{batch.records}</td>
                    <td className="px-3 py-2">{t(`runs.batchState.${batch.state}`)}{batch.state === 'failed' && batch.reason ? ` — ${t(`reasons.${batchReason.key}`, batchReason.values)}` : ''}</td>
                    <td className="px-3 py-2 tabular-nums">{batch.statusCode ?? '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatWhen(locale, batch.sentAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </ApiBuilderFrame>
  );
}
