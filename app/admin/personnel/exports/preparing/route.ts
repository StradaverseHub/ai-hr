import { personnelDetailsExportsPreparing } from '@/core/personnel-details-export';
import { requireWorkforceAccess } from '@/lib/workforce-authz';

export const runtime = 'nodejs';

/** Prepared exports' poll while a file is being prepared: one small read of the viewer's own exports, the same rows the
 * page shows, instead of re-rendering the page and app shell every few seconds. A read only. */
export async function GET() {
  const { s, companyIds } = await requireWorkforceAccess({ personnelList: true });
  const preparing = await personnelDetailsExportsPreparing(s, companyIds);
  return Response.json({ preparing }, { headers: { 'Cache-Control': 'private, no-store' } });
}
