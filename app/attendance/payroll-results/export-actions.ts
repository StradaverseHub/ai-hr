'use server';

/** Board 77cc26d7 — prepares the Attendance Payroll Results file for the page's filters. It is a payroll workbook: the service
 * refuses anybody who is not an HR administrator of every company in it, and the file appears in the workbook list. */
import {getLocale} from 'next-intl/server';
import {BULK_JOB_ALREADY_RUNNING, BulkJobError} from '@/core/bulk-job';
import {BulkJobAuthorityLost} from '@/core/bulk-job-worker';
import {enqueueTransactionExport} from '@/core/payroll-transaction-export';
import {requireAdmin, requireModule} from '@/lib/authz';
import {attendancePayFilterOf, type AttendancePaySearch} from './filters';
import {attendancePayScope} from './scope';

const WORKBOOKS = '/payroll/transaction-view/workbooks?tab=attendance';
export async function startAttendancePayExportAction(formData: FormData): Promise<string> {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const {scopeIds} = await attendancePayScope(s);
  const value = (key: keyof AttendancePaySearch) => {const raw = formData.get(key); return typeof raw === 'string' && raw ? raw : undefined;};
  const {filter, inverted} = attendancePayFilterOf({month: value('month'), company: value('company'), department: value('department'), q: value('q'), from: value('from'), to: value('to'), show: value('show'), status: value('status')}, scopeIds);
  if (!filter.companyIds.length || inverted) return `${WORKBOOKS}&unavailable=1`;
  try {
    const {row} = await enqueueTransactionExport(s, {kind: 'attendance', filters: {...filter, locale: await getLocale()}});
    return `${WORKBOOKS}&job=${row.id}`;
  } catch (error) {
    if (error instanceof BulkJobAuthorityLost) return `${WORKBOOKS}&unavailable=1`;
    if (error instanceof BulkJobError && error.message === BULK_JOB_ALREADY_RUNNING) return WORKBOOKS;
    throw error;
  }
}
