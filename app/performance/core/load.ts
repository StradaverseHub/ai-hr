/**
 * Performance Core slice D — the pages' and routes' one way into a tenant transaction with the Core runtime.
 * Access is decided inside slice C's service; this only opens the transaction and builds the runtime.
 */
import type { SessionContext } from '@/db/client';
import { withPerformanceTenant } from '@/core/module-gate';
import { AuthRequiredError } from '@/lib/auth-errors';
import { requireModule } from '@/lib/authz';
import { getTranslations } from 'next-intl/server';
import { coreListRuntime, coreViewsRuntime, readOrRefusal, type CoreListRuntime, type CoreViewsRuntime } from '@/packs/performance/onehr/core-views-runtime';
import type { CoreViewer } from '@/packs/performance/onehr/core-read-service';
import { coreDownloadResponse, CORE_DOWNLOAD_HEADERS, type CoreDownloadFn } from '@/packs/performance/onehr/core-views-download';
import { reportOpen } from '@/packs/performance/service';
import type { ReportKey } from '@/packs/performance/service';
import { refusalWords } from './refusal-words';

export async function loadCoreView<T>(s: SessionContext, read: (rt: CoreViewsRuntime & { viewer: CoreViewer }) => Promise<T>) {
  return withPerformanceTenant(s, async (tx) => readOrRefusal(await coreViewsRuntime(tx, s), read));
}

/** The KPI list page: the same way in, with the runtime that reads one page of people instead of the whole HR master. */
export async function loadCoreList<T>(s: SessionContext, read: (rt: CoreListRuntime & { viewer: CoreViewer }) => Promise<T>) {
  return withPerformanceTenant(s, async (tx) => readOrRefusal(await coreListRuntime(tx, s), read));
}

/** A download that was refused says so in the reader's language; the file itself keeps its fixed English headings. */
const inReadersLanguage = async (message: string) => refusalWords(await getTranslations('performanceCore'), message);

/** A download route: the performance module, the session, then the service's own download in one transaction. */
export async function coreDownloadRoute(fn: CoreDownloadFn, report?: ReportKey): Promise<Response> {
  let s: SessionContext;
  try {
    s = await requireModule('performance');
  } catch (e) {
    if (e instanceof AuthRequiredError) return new Response(await inReadersLanguage('Sign in to download.'), { status: 401, headers: { ...CORE_DOWNLOAD_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
    throw e;
  }
  if (report && !(await reportOpen(s, report))) return new Response('Not found', { status: 404, headers: CORE_DOWNLOAD_HEADERS });
  return withPerformanceTenant(s, async (tx) => coreDownloadResponse(fn, await coreViewsRuntime(tx, s), inReadersLanguage));
}
