import { teamKpisDownload } from '@/packs/performance/onehr/core-read-service';
import { coreDownloadRoute } from '../../load';

export const runtime = 'nodejs';

/** Performance Core slice D — the Excel download of Team KPIs (team_kpis.download, reports). Only through slice C's `teamKpisDownload`. */
export async function GET(): Promise<Response> {
  return coreDownloadRoute(teamKpisDownload);
}
