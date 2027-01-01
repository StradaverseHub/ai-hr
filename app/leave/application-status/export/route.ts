/**
 * Board 0c66303a — the file of leave records: every request the filters of Leave > HR > Application History leave, for the status shown or
 * for all of them (`statuses=all`), as CSV or Excel. Read with the page's own parser and the page's own reader
 * (core/leave-application-status.ts), so the file and the list cannot disagree. HR administrators only, for the companies they have.
 */
import { getLocale } from 'next-intl/server';
import { isAdmin } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { parseApplicationRecordsQuery } from '@/lib/leave-application-status';
import { inquirySearchParams } from '@/lib/leave-inquiry-query';
import { adminCompanyContextForPage } from '@/lib/scope';
import { getSession } from '@/lib/session';
import { leaveApplicationRecords } from '@/packs/leave/service';
import { leaveFileRefusal, leaveFileResponse, leaveRecordsFile } from '../../leave-file';

export async function GET(req: Request) {
  const session = await getSession();
  if (!isAdmin(session)) return new Response('Forbidden', { status: 403 });
  // The companies of the page: those this login is HR of, never one it only works at.
  const { scopeIds } = await adminCompanyContextForPage(session);
  try {
    const { query, every, format } = parseApplicationRecordsQuery(inquirySearchParams(new URL(req.url).searchParams));
    const rows = await leaveApplicationRecords(session, scopeIds, query, every, await getLocale());
    return leaveFileResponse(await leaveRecordsFile(rows, `leave-records-${every ? 'all-statuses' : query.status}-${todayInKualaLumpur()}`), format);
  } catch (error) {
    return leaveFileRefusal(error);
  }
}
