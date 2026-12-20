'use client';

/**
 * Board 0c726f32 — the signed-in administrator's own Malaysia holiday load while it is queued or working: what it is
 * doing, and Stop.
 *
 *  - Before its steps exist (queued, preparing) it never shows "step 0 of 0".
 *  - A job whose last attempt was refused because the system was busy (bulk_job.transient_retries above 0; the worker
 *    sets it back to 0 as soon as a step succeeds) is shown as waiting, not as progressing.
 *  - Stop asks the worker to stop (stopHolidayPackLoadAction): it does so before its next step, so "stop requested"
 *    stays on screen until the job ends. Holidays already added stay. A finishing job can no longer be stopped, even
 *    when a stop was requested just before.
 * The page follows the job (components/bulk-job-watch.tsx) and passes serialisable values only.
 */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ErrorBanner, btnGhost } from '@/components/ui';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { BulkJobActiveState } from '@/lib/bulk-job';
import { stopHolidayPackLoadAction } from './pack-load-actions';

export type HolidayPackJobView = {
  id: string;
  state: BulkJobActiveState;
  stepsDone: number;
  stepsTotal: number;
  /** The last attempt was refused as busy; the worker tries again by itself. */
  waiting: boolean;
  stopRequested: boolean;
};

export function HolidayPackJobProgress({ job }: { job: HolidayPackJobView }) {
  const t = useTranslations('admin.holidays.packLoad');
  const router = useRouter();
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();

  const stoppable = job.state === 'queued' || job.state === 'preparing' || job.state === 'running';
  const stopping = stoppable && job.stopRequested;
  const hasSteps = job.state === 'running' && job.stepsTotal > 0;

  const status = () => {
    if (stopping) return t('jobStopRequested');
    if (job.waiting) return t('jobWaiting');
    if (!stoppable) return t('jobFinishing');
    if (hasSteps) return t('jobRunning', { done: job.stepsDone, total: job.stepsTotal });
    return job.state === 'queued' ? t('jobQueued') : t('jobPreparing');
  };
  const stop = () => {
    setError(undefined);
    startTransition(async () => {
      const r = await stopHolidayPackLoadAction(job.id);
      if (!r.ok) setError(r.code === 'tooLate' ? t('stopTooLate') : r.code === 'unavailable' ? t('stopUnavailable') : r.error);
      redrawPageKeepingFrame(router);
    });
  };

  return (
    <div className="space-y-2" data-testid="holiday-pack-progress">
      <p className="text-sm font-medium" role="status">{status()}</p>
      {job.waiting && !stopping && hasSteps && (
        <p className="text-sm text-muted-foreground">{t('jobStepsDone', { done: job.stepsDone, total: job.stepsTotal })}</p>
      )}
      <ErrorBanner message={error} />
      {stoppable && (
        <div className="flex flex-wrap items-center gap-3">
          {!stopping && (
            <button type="button" className={btnGhost} onClick={stop} disabled={pending}>
              {pending ? t('stopping') : t('stop')}
            </button>
          )}
          <span className="text-sm text-muted-foreground">{t('stopHint')}</span>
        </div>
      )}
    </div>
  );
}
