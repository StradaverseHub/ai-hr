import {notFound} from 'next/navigation';
import Link from 'next/link';
import {getFormatter, getTranslations} from 'next-intl/server';
import {scopedAdmin} from '@/lib/scope';
import {readIndividualImportJob, readIndividualImportSummary} from '@/packs/payroll/service';
import {PageHeader, pageWideCls} from '@/components/ui';
import {Badge} from '@/components/ui/badge';
import {StatCells} from '@/components/ui/stat-cells';
import {individualImportPageSize, individualImportPercent, individualImportRowFilter, individualImportStateKey, INDIVIDUAL_IMPORT_STOPPABLE} from '@/lib/individual-import-job';
import {IndividualImportRows} from '../../[attemptId]/result-rows';
import {IndividualImportRevert} from '../../[attemptId]/revert-control';
import {ImportBatchControls} from './batch-controls';
import {ImportStopControl} from './stop-control';
import {formatImportActor, formatImportBatch} from '@/lib/import-reference';

const log = '/payroll/transactions/individual/imports';
const tone = {completed: 'success', reverted: 'default', failed: 'danger', stopped: 'warning', cancelled: 'warning', ready: 'warning'} as const;
/** Milliseconds between two stage times, or from one until now (board 3da1419c: queue wait and stage durations). */
const between = (from: Date | string, to?: Date | string | null) => Math.max(0, (to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime());

/** 0ec0ee00 — one batch of the Import Log: progress of a running import or revert, its counts, and one page of rows. */
export default async function ImportBatchPage({params, searchParams}: {params: Promise<{jobId: string}>; searchParams?: Promise<{page?: string; size?: string; filter?: string}>}) {
  const {s, scopeIds} = await scopedAdmin();
  const {jobId} = await params;
  const query = await searchParams;
  const page = Math.max(0, Number(query?.page ?? 0) || 0);
  const job = await readIndividualImportJob(s, jobId, scopeIds).catch(() => undefined);
  if (!job) notFound();
  const t = await getTranslations('payroll.individualImport');
  const f = await getFormatter();
  const labels = await getTranslations('importLog');
  const item = job.attempt_id ? await readIndividualImportSummary(s, job.attempt_id, scopeIds) : null;
  const running = ['pending', 'validating', 'confirmed', 'importing', 'reverting'].includes(job.state);
  const reverting = job.state === 'reverting';
  const total = item?.total ?? job.total;
  const written = item?.written ?? job.written;
  // 3da1419c — a stopped batch counts every row once: imported, failed (refused or failed when written) or not imported.
  const stopped = job.state === 'stopped';
  const notImported = stopped ? item?.notImported ?? Math.max(0, total - job.processed) : 0;
  const failed = stopped && item ? Math.max(0, total - written - notImported) : item?.failed ?? job.failed_rows;
  const processed = Math.max(job.processed, item?.processed ?? 0);
  const imported = ['confirmed', 'importing', 'completed', 'stopped', 'reverting', 'reverted'].includes(job.state);
  const stateKey = individualImportStateKey(job);
  const cancelled = stateKey === 'cancelled';
  // Confirmed (or uploaded) but not yet picked up by the import worker: say so, with how long it has waited.
  const waiting = job.state === 'confirmed' || job.state === 'pending';
  const status = job.state === 'completed' && failed ? t('completedWithErrors') : waiting ? t('waitingToStart') : t(`batchState.${stateKey}`);
  const timestamp = (value: Date | string) => f.dateTime(new Date(value), {dateStyle: 'medium', timeStyle: 'short'});
  const number = (value: number) => f.number(value);
  const duration = (ms: number) => {
    const seconds = Math.round(ms / 1000), hours = Math.floor(seconds / 3600), minutes = Math.floor((seconds % 3600) / 60);
    return hours ? t('durationHours', {hours, minutes}) : minutes ? t('durationMinutes', {minutes, seconds: seconds % 60}) : t('durationSeconds', {seconds});
  };
  const revertedCount = item?.revertedCount ?? job.reverted_rows;
  const done = reverting ? revertedCount : processed;
  const of = reverting ? written : total;
  const percent = individualImportPercent(done, of, !reverting && job.state === 'completed');
  const canRevert = item && (item.state === 'completed' || item.state === 'stopped') && written - revertedCount > 0;
  return <div className={pageWideCls}>
    <PageHeader title={job.source_name} back={{href: log, label: t('log')}}/>
    <section className="space-y-4 rounded-xl border border-border p-5">
      <p className="font-medium">{formatImportBatch(labels, job.id)}</p>
      <p role="status"><Badge variant={tone[stateKey as keyof typeof tone] ?? 'info'}>{status}</Badge></p>
      {waiting && <p className="text-sm text-muted-foreground" data-import-queue-wait>{t('queueWait', {wait: duration(between(job.confirmed_at ?? job.created_at))})}</p>}
      {imported && of > 0 && (running || job.state === 'completed') && <div className="space-y-1">
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div className="h-full rounded-full bg-primary" style={{width: `${percent}%`}}/>
        </div>
        <p className="text-sm text-muted-foreground">{t(reverting ? 'rowsReverted' : 'rowsDone', {percent, done: number(done), total: number(of)})}</p>
      </div>}
      {imported && total > 0 && <StatCells cells={[
        {label: t('totalRows'), value: number(total)},
        {label: t('importedRows'), value: number(written)},
        {label: t('failedRows'), value: number(failed), warn: failed > 0},
        stopped
          ? {label: t('notImportedRows'), value: number(notImported)}
          : {label: t('remainingRows'), value: number(Math.max(0, total - processed))},
      ]}/>}
      <p>{t('user')}: {formatImportActor(labels, job.created_by_actor)}</p>
      <p>{t('time')}: {timestamp(job.created_at)}</p>
      {job.started_at && <p>{t('startedAt')}: {timestamp(job.started_at)}</p>}
      {job.confirmed_at && <p>{t('confirmedAt')}: {timestamp(job.confirmed_at)}</p>}
      {job.import_started_at && <p>{t('importStartedAt')}: {timestamp(job.import_started_at)}{job.confirmed_at && <> · {t('waited', {wait: duration(between(job.confirmed_at, job.import_started_at))})}</>}</p>}
      {job.cancel_requested_at && <p>{t('stopRequestedAt')}: {timestamp(job.cancel_requested_at)}</p>}
      {job.cancelled_at && <p>{t('cancelledAt')}: {timestamp(job.cancelled_at)}</p>}
      {job.finished_at && <p>{t('finishedAt')}: {timestamp(job.finished_at)}{job.import_started_at && <> · {t('took', {time: duration(between(job.import_started_at, job.finished_at))})}</>}</p>}
      {item && item.periods.length > 0 && <p>{t('month')}: {item.periods.join(', ')}</p>}
      {item && item.cycles.length > 0 && <p>{t('cycle')}: {item.cycles.join(', ')}</p>}
      {item && !imported && <p>{t('previewCounts', {total, valid: item.valid, invalid: item.invalid})}</p>}
      {stopped && <p role="alert" className="text-amber-700 dark:text-amber-400">{t(cancelled ? 'cancelledNotice' : 'stoppedNotice', {written: number(written - revertedCount)})}</p>}
      {revertedCount > 0 && job.state !== 'reverted' && !reverting && <p>{t('revertPartial', {reverted: number(revertedCount), written: number(written)})}</p>}
      {job.error && job.state !== 'stopped' && <p role="alert" className="text-destructive">{t.has(job.error) ? t(job.error as never) : t('importFailed')}</p>}
      {job.error && job.state === 'stopped' && job.error !== 'importStopped' && !cancelled && <p className="text-sm text-muted-foreground">{t.has(job.error) ? t(job.error as never) : t('importFailed')}</p>}
      {running && <p className="text-sm text-muted-foreground">{t(reverting ? 'leavePageRevert' : 'leavePage')}</p>}
      <div className="flex flex-wrap gap-4">
        <a className="text-primary underline" href={`${log}/batches/${job.id}/workbook`}>{t('downloadWorkbook')}</a>
        {item && <Link className="text-primary underline" href={`${log}/${item.id}`}>{t('details')}</Link>}
        {item?.hasErrors && <a className="text-primary underline" href={`${log}/${item.id}/errors`}>{t('downloadErrors')}</a>}
      </div>
    </section>
    {item && <IndividualImportRows attemptId={item.id} page={page} size={individualImportPageSize(query?.size)} filter={individualImportRowFilter(query?.filter)} basePath={`${log}/batches/${job.id}`}/>}
    {INDIVIDUAL_IMPORT_STOPPABLE.includes(job.state) && s.userId === job.created_by && <ImportStopControl id={job.id} requested={Boolean(job.cancel_requested_at)}/>}
    <ImportBatchControls id={job.id} running={running} canConfirm={job.state === 'ready' && s.userId === job.created_by}/>
    {canRevert && <IndividualImportRevert id={item.id} batch={formatImportBatch(labels, job.id)} file={job.source_name} count={written - revertedCount}/>}
  </div>;
}
