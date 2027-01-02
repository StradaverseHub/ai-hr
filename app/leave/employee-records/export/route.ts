/**
 * The address the file of leave records had on Employee Leave Record (feedback 953be4b0), until 0c66303a moved it to Leave > HR >
 * Application History (app/leave/application-status/export). It keeps serving the same file for the same filters: a page left open in a
 * browser downloads from it, and one employee (`emp`), several statuses at once and another order cannot be asked for at the new address.
 * Whether somebody outside opens it automatically is not known. Nothing in the application links to it any more.
 *
 * HR administrators only. The columns are those of the new file (app/leave/leave-file.ts).
 */
import { adminCompanyContextForPage } from '@/lib/scope';
import { getSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz';
import { parseInquiryQuery, inquirySearchParams } from '@/lib/leave-inquiry-query';
import { leaveInquirySnapshot, leaveInquiryRecordsKeysetPageTx, collectInquiryExport } from '@/packs/leave/service';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { leaveFileRefusal, leaveFileResponse, leaveRecordsFile } from '../../leave-file';

export async function GET(req: Request) {
  const session = await getSession();
  if (!isAdmin(session)) return new Response('Forbidden', { status: 403 });
  const { scopeIds } = await adminCompanyContextForPage(session);
  try {
    const query = parseInquiryQuery(inquirySearchParams(new URL(req.url).searchParams), 'records');
    const { rows, selected } = await leaveInquirySnapshot(session, scopeIds, query, async (tx, inquiry) => ({
      rows: await collectInquiryExport(page => leaveInquiryRecordsKeysetPageTx(tx, session, inquiry, query, page)), selected: inquiry.selected,
    }));
    return leaveFileResponse(await leaveRecordsFile(rows, `leave-records-${selected?.employeeCode ?? 'all-employees'}-${todayInKualaLumpur()}`), query.format);
  } catch (error) {
    return leaveFileRefusal(error);
  }
}
