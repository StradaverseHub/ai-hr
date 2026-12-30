'use client';

/**
 * WHAT THE RUN JUST MADE CAME TO (board fed8129b), above the four steps once it has ended: how many employees got new entitlement,
 * who was skipped and who still needs review. Read from the run's record, so it says what happened, also where the check in step 3
 * said something else. The record stays in Recent Generation Records; this card goes with the address.
 */
import { usePathname, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { ExportDownloadLink } from '@/components/export-download-link';
import { RunStatus } from '@/components/leave/generate-run-words';
import { useStatusWords } from '@/components/leave/generate-people';
import { Button, Card } from '@/components/ui';
import { GENERATION_RUN_PARAM } from '@/lib/leave-generation-results';
import { cn } from '@/lib/utils';
import type { LeaveGenerationRunRecord } from '@/packs/leave/service';

export function GenerateRunCard({ run }: { run: LeaveGenerationRunRecord }) {
  const t = useTranslations('admin.leave');
  const tResult = useTranslations('admin.leaveGenerate.result');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const format = useFormatter();
  const label = useStatusWords(true);
  const pathname = usePathname();
  const params = useSearchParams();
  const { people } = run;
  if (!people) return null;
  /** The same panel, and the same address, as View Results of the run's line in the records. */
  const view = () => {
    const next = new URLSearchParams(params.toString());
    next.set(GENERATION_RUN_PARAM, run.id);
    window.history.pushState(null, '', `${pathname}?${next.toString()}`);
  };
  const rows = [
    { key: 'total', label: tResult('selected'), value: people.total, strong: true },
    { key: 'ready', label: label('ready'), value: people.ready, strong: true },
    { key: 'granted', label: tResult('granted'), value: people.granted },
    { key: 'not_eligible', label: label('not_eligible'), value: people.notEligible },
    { key: 'needs_review', label: tResult('needsReview'), value: people.needsReview },
  ];
  return (
    <Card className="space-y-4 p-4 sm:p-5" data-testid="generate-run-card">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="text-base font-semibold">{people.ready > 0 ? tResult('done', { count: people.ready }) : tResult('nothingNew')}</h2>
          {people.needsReview > 0 ? <p className="mt-1 text-sm text-muted-foreground">{t('generateToastReview', { count: people.needsReview })}</p> : null}
          {run.failureReason ? <p className="mt-1 text-sm text-destructive">{tRecords(`stoppedReason_${run.failureReason}`)}</p> : null}
        </div>
        <RunStatus run={run} />
      </div>
      <dl className="max-w-xl divide-y divide-border rounded-lg border border-border text-sm">
        {rows.map((row) => (
          <div key={row.key} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
            <dt className="min-w-0 [overflow-wrap:anywhere]">{row.label}</dt>
            <dd data-figure={row.key} className={cn('shrink-0 tabular-nums', row.strong && 'font-semibold')}>{format.number(row.value)}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="outline" onClick={view}>{t('generateRunsViewResults')}</Button>
        <Button asChild variant="outline"><ExportDownloadLink href={`/admin/leave/generate/export?run=${run.id}`}>{t('generateRunsDownload')}</ExportDownloadLink></Button>
      </div>
    </Card>
  );
}
