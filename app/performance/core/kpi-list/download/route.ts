import { adminKpiListDownload } from '@/packs/performance/onehr/core-read-service';
import { coreDownloadRoute } from '../../load';

export const runtime = 'nodejs';

/** Performance Core slice D — the Excel download of the admin KPI list (admin_kpis.download; OneHR /admin/export/pm-status.xlsx app.py:157800). Only through slice C's `adminKpiListDownload`. */
export async function GET(): Promise<Response> {
  return coreDownloadRoute(adminKpiListDownload, 'kpi-lines');
}
