'use client';

/**
 * WHAT THE RUN JUST MADE CAME TO (boards fed8129b and 470dbc9d), above the steps once it has ended: how many employees it processed,
 * how many have their leave now, and each one it failed for with why and what to do. Read from the run's record. The record stays in
 * the History Log; this card goes with the address.
 */
import { useTranslations } from 'next-intl';
import { ExportDownloadLink } from '@/components/export-download-link';
import { FailedEmployees, ResultFigures, type ReadFailed } from '@/components/leave/generate-result';
import { openGenerationRun } from '@/components/leave/generate-run-panel';
import { RunStatus } from '@/components/leave/generate-run-words';
import { Button, Card } from '@/components/ui';
import { resultsTotal } from '@/lib/leave-generation-status';
import type { LeaveGenerationRunRecord } from '@/packs/leave/service';

export function GenerateRunCard({ run, readFailed }: { run: LeaveGenerationRunRecord; readFailed: ReadFailed }) {
  const t = useTranslations('admin.leave');
  const tResult = useTranslations('admin.leaveGenerate.result');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const { results } = run;
  if (!results) return null;
  return (
    <Card className="space-y-4 p-4 sm:p-5" data-testid="generate-run-card">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="text-base font-semibold">
            {resultsTotal(results) === 0 ? tResult('nobody') : results.given > 0 ? tResult('done', { count: results.given }) : tResult('nothingNew')}
          </h2>
          {run.failureReason ? <p className="mt-1 text-sm text-destructive">{tRecords(`stoppedReason_${run.failureReason}`)}</p> : null}
        </div>
        <RunStatus run={run} />
      </div>
      <ResultFigures results={results} />
      {results.failed > 0 ? <FailedEmployees runId={run.id} employees={results.failed} read={readFailed} /> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="outline" onClick={() => openGenerationRun(run.id)}>{t('generateRunsViewResults')}</Button>
        <Button asChild variant="outline"><ExportDownloadLink href={`/admin/leave/generate/export?run=${run.id}`}>{t('generateRunsDownload')}</ExportDownloadLink></Button>
      </div>
    </Card>
  );
}
