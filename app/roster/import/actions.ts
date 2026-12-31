'use server';

import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { analyzeRosterImport, type RosterImportResult } from '@/core/roster-import';
import { enqueueRosterImportJob, RosterBulkJobError } from '@/core/roster-bulk-job';
import { ROSTER_BULK_ALREADY_RUNNING, rosterReadableError, type RosterBulkJobView } from '@/lib/roster-bulk-job';
import { RosterReplacementConfirmationNeeded } from '@/core/roster-replacement-holidays';
import type { RosterReplacementQuestion } from '@/lib/roster-replacement';

/** Dry run: read the month grid, check every cell, return the preview. Writes nothing. */
export async function dryRunRosterImportAction(input: {
  csvText: string;
  month: string;
  companyId: string;
  fileName?: string;
}): Promise<RosterImportResult> {
  const s = await requireAdmin();
  return analyzeRosterImport(s, { ...input, dryRun: true });
}

/** Commit. Queues the upload as a background roster job: the worker RE-ANALYZES the same file server-side — the
 *  client preview is a display, never an input to the write — then writes the accepted cells in short
 *  transactions and files ONE `roster.bulk.uploaded` audit entry for the upload. The screen shows the job's
 *  progress and then the same result panel (core/roster-bulk-worker.ts). */
export async function commitRosterImportAction(input: {
  csvText: string;
  month: string;
  companyId: string;
  fileName?: string;
  operationKey?: string;
  confirmed?: string;
}): Promise<{ ok: true; job: RosterBulkJobView } | { ok: false; error: string; question?: undefined } | { ok: false; question: RosterReplacementQuestion }> {
  const s = await requireAdmin();
  const { confirmed, ...upload } = input;
  try {
    return { ok: true, job: await enqueueRosterImportJob(s, { ...upload, ...(confirmed ? { replacement: { confirmed } } : {}) }) };
  } catch (e) {
    // 274894d1 — the upload moves public holidays: nothing is queued until HR has confirmed the list of new dates.
    if (e instanceof RosterReplacementConfirmationNeeded) return { ok: false, question: e.question };
    if (e instanceof RosterBulkJobError && e.message === ROSTER_BULK_ALREADY_RUNNING) return { ok: false, error: (await getTranslations('bulkJobs.roster'))('otherRunning') };
    return { ok: false, error: rosterReadableError(e) };
  }
}
