import { myKpisDownload } from '@/packs/performance/onehr/core-read-service';
import { coreDownloadRoute } from '../../load';

export const runtime = 'nodejs';

/** Performance Core slice D — the Excel download of My KPIs (own_kpis.download, self). Only through slice C's `myKpisDownload`. */
export async function GET(): Promise<Response> {
  return coreDownloadRoute(myKpisDownload);
}
