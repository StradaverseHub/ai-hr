'use server';

/**
 * Board 0c726f32 — System Configuration > Holiday › Load Malaysia public holidays. The actions behind the panel
 * (app/admin/holidays/holiday-pack-load.tsx) and the running load (holiday-pack-job-progress.tsx):
 *  - previewHolidayPackAction: what a load of the chosen year would add, skip (already there) and list as clashes,
 *    and the Holiday Groups it may tick the holidays into. A read: no write, no lock.
 *  - startHolidayPackLoadAction: queues the load (bulk_job_kind 'holiday_pack_load', migration 10220). The Holidays
 *    page follows the job (components/bulk-job-watch.tsx) and shows its result.
 *  - stopHolidayPackLoadAction: asks the worker to stop the caller's own queued or working load (core/bulk-job.ts
 *    requestBulkJobCancel: creator only, this kind only). The worker stops before its next step; what it added stays.
 * Each answers with a value and the panel redraws the page below the frame (ADR 0181 rule 4): no revalidatePath,
 * no redirect. requireAdmin stays OUTSIDE the try: a caller with no admin role is refused, never painted a message.
 * The service (core/holiday-pack-load.ts) checks the rest: an administrator whose role covers a company of the country.
 */
import { requireAdmin } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { BULK_JOB_ALREADY_RUNNING, BulkJobError, requestBulkJobCancel } from '@/core/bulk-job';
import {
  HOLIDAY_PACK_LOAD_JOB,
  HolidayPackLoadRefused,
  previewHolidayPackLoad,
  startHolidayPackLoad,
  type HolidayPackPreview,
  type HolidayPackRefusal,
} from '@/core/holiday-pack-load';

/** The one pack this panel loads today (owner, 19 Dec 2026: every customer with Malaysian companies). */
const COUNTRY = 'MY';

export type HolidayPackActionError = { ok: false; code: HolidayPackRefusal | 'running' | null; error: string };
export type HolidayPackPreviewResult = { ok: true; preview: HolidayPackPreview } | HolidayPackActionError;
export type HolidayPackStartResult = { ok: true; jobId: string } | HolidayPackActionError;
/** tooLate: the load is finishing or has ended. unavailable: not the caller's own holiday load. */
export type HolidayPackStopResult = { ok: true } | { ok: false; code: 'tooLate' | 'unavailable' | null; error: string };

function failure(e: unknown): HolidayPackActionError {
  if (e instanceof HolidayPackLoadRefused) return { ok: false, code: e.code, error: '' };
  if (e instanceof BulkJobError && e.message === BULK_JOB_ALREADY_RUNNING) return { ok: false, code: 'running', error: '' };
  return { ok: false, code: null, error: publicErrorMessage(e) };
}

const yearOf = (raw: unknown) => {
  const year = Number(raw);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : NaN;
};

export async function previewHolidayPackAction(year: number): Promise<HolidayPackPreviewResult> {
  const s = await requireAdmin();
  try {
    return { ok: true, preview: await previewHolidayPackLoad(s, { country: COUNTRY, year: yearOf(year) }) };
  } catch (e) {
    return failure(e);
  }
}

export async function startHolidayPackLoadAction(year: number, groupIds: string[]): Promise<HolidayPackStartResult> {
  const s = await requireAdmin();
  try {
    const { jobId } = await startHolidayPackLoad(s, {
      country: COUNTRY,
      year: yearOf(year),
      alsoTickGroupIds: Array.isArray(groupIds) ? groupIds.map(String) : [],
    });
    return { ok: true, jobId };
  } catch (e) {
    return failure(e);
  }
}

export async function stopHolidayPackLoadAction(jobId: string): Promise<HolidayPackStopResult> {
  const s = await requireAdmin();
  try {
    await requestBulkJobCancel(s, String(jobId), HOLIDAY_PACK_LOAD_JOB);
    return { ok: true };
  } catch (e) {
    if (e instanceof BulkJobError && e.status === 409) return { ok: false, code: 'tooLate', error: '' };
    if (e instanceof BulkJobError && e.status === 404) return { ok: false, code: 'unavailable', error: '' };
    return { ok: false, code: null, error: publicErrorMessage(e) };
  }
}
