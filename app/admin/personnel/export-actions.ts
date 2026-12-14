'use server';

/**
 * Board 5b6320fd — queue Personnel › Export › "All Employee Details" as a background file for the caller.
 *
 * The listing's filters arrive as the query string the screen built (personnelQueryParams); only the kept params
 * (core/personnel-details-export.ts PERSONNEL_DETAILS_EXPORT_PARAMS) are queued, and the screen's own parser checks
 * them. The job's companies are the caller's selected Personnel scope, from the same Workforce gate the screen uses.
 * It returns the Prepared exports address instead of calling redirect() (see app/payroll/transaction-view/
 * workbook-export-form.tsx): the client navigates with router.push, so only that page renders.
 */
import { getLocale } from 'next-intl/server';
import { ZodError } from 'zod';
import { requireWorkforceAccess } from '@/lib/workforce-authz';
import { BULK_JOB_ALREADY_RUNNING, BULK_JOB_BEING_INSTALLED, BulkJobError } from '@/core/bulk-job';
import { BulkJobAuthorityLost } from '@/core/bulk-job-worker';
import { enqueuePersonnelDetailsExport, personnelDetailsExportParams } from '@/core/personnel-details-export';

// A 'use server' module exports async functions only; export-options.tsx names the same address.
const PERSONNEL_EXPORTS_HREF = '/admin/personnel/exports';

export async function startPersonnelDetailsExportAction(formData: FormData): Promise<string> {
  const { s, scopeIds } = await requireWorkforceAccess({ personnelList: true });
  const raw = formData.get('params');
  const params = personnelDetailsExportParams(new URLSearchParams(typeof raw === 'string' ? raw : ''));
  if (!params || !scopeIds.length) return `${PERSONNEL_EXPORTS_HREF}?unavailable=1`;
  try {
    const { row } = await enqueuePersonnelDetailsExport(s, { params, locale: await getLocale(), companyIds: scopeIds });
    return `${PERSONNEL_EXPORTS_HREF}?job=${row.id}`;
  } catch (error) {
    if (error instanceof BulkJobAuthorityLost) return `${PERSONNEL_EXPORTS_HREF}?unavailable=1`;
    if (error instanceof BulkJobError && error.message === BULK_JOB_ALREADY_RUNNING) return `${PERSONNEL_EXPORTS_HREF}?running=1`;
    if (error instanceof BulkJobError && error.message === BULK_JOB_BEING_INSTALLED) return `${PERSONNEL_EXPORTS_HREF}?installing=1`;
    if (error instanceof RangeError || error instanceof ZodError) return `${PERSONNEL_EXPORTS_HREF}?unavailable=1`;
    throw error;
  }
}
