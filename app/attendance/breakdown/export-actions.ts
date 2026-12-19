'use server';

/**
 * Board 383bf151 — queue Attendance Breakdown › Export › "All employees" as a background file for the caller.
 *
 * The companies are the caller's selected scope from the screen's own door (scopedAdmin), and the range goes through the
 * screen's one range owner, so the file covers exactly what the screen would. Population (Q4): everyone in those
 * companies employed on at least one day of the range. Returns the screen address to show the "Prepared files" list,
 * so the client navigates with router.push and only that page renders.
 */
import {getLocale} from 'next-intl/server';
import {ZodError} from 'zod';
import {scopedAdmin} from '@/lib/scope';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {ATTENDANCE_RANGE_MAX_DAYS} from '@/packs/attendance/service';
import {BULK_JOB_ALREADY_RUNNING, BULK_JOB_BEING_INSTALLED, BulkJobError} from '@/core/bulk-job';
import {BulkJobAuthorityLost} from '@/core/bulk-job-worker';
import {ATTENDANCE_BREAKDOWN_EXPORT_FAILURE, AttendanceBreakdownExportRefused, enqueueAttendanceBreakdownExport} from '@/core/attendance-breakdown-export';
import {resolveMyAttendanceRange} from '../my-records/range';

export async function startAttendanceBreakdownExportAction(formData: FormData): Promise<string> {
  const {s, scopeIds} = await scopedAdmin();
  const value = (key: string) => {
    const raw = formData.get(key);
    return typeof raw === 'string' && raw ? raw : undefined;
  };
  const emp = value('emp'), from = value('from'), to = value('to');
  const back = (flag: string) => {
    const q = new URLSearchParams();
    if (emp && /^[0-9a-f-]{36}$/i.test(emp)) q.set('emp', emp);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    q.set('export', flag);
    return `/attendance/breakdown?${q.toString()}`;
  };
  const range = resolveMyAttendanceRange({from, to}, todayInKualaLumpur(), ATTENDANCE_RANGE_MAX_DAYS);
  if (range.refusal || !scopeIds.length) return back('unavailable');
  try {
    await enqueueAttendanceBreakdownExport(s, {from: range.from, to: range.to, locale: await getLocale(), companyIds: scopeIds});
    return back('queued');
  } catch (error) {
    if (error instanceof AttendanceBreakdownExportRefused) {
      return back(error.message === ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.empty ? 'empty' : error.message === ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.tooLarge ? 'tooLarge' : 'unavailable');
    }
    if (error instanceof BulkJobAuthorityLost || error instanceof ZodError) return back('unavailable');
    if (error instanceof BulkJobError && error.message === BULK_JOB_ALREADY_RUNNING) return back('running');
    if (error instanceof BulkJobError && error.message === BULK_JOB_BEING_INSTALLED) return back('installing');
    throw error;
  }
}
