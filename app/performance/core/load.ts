/**
 * Performance Core slice D — the pages' and routes' one way into a tenant transaction with the Core runtime.
 * Access is decided inside slice C's service; this only opens the transaction and builds the runtime.
 */
import type { SessionContext } from '@/db/client';
import { withPerformanceTenant } from '@/core/module-gate';
import { AuthRequiredError } from '@/lib/auth-errors';
import { requireModule } from '@/lib/authz';
import { coreViewsRuntime, readOrRefusal, type CoreViewsRuntime } from '@/packs/performance/onehr/core-views-runtime';
import type { CoreViewer } from '@/packs/performance/onehr/core-read-service';
import { coreDownloadResponse, CORE_DOWNLOAD_HEADERS, type CoreDownloadFn } from '@/packs/performance/onehr/core-views-download';

export async function loadCoreView<T>(s: SessionContext, read: (rt: CoreViewsRuntime & { viewer: CoreViewer }) => Promise<T>) {
  return withPerformanceTenant(s, async (tx) => readOrRefusal(await coreViewsRuntime(tx, s), read));
}

/** A download route: the performance module, the session, then the service's own download in one transaction. */
export async function coreDownloadRoute(fn: CoreDownloadFn): Promise<Response> {
  let s: SessionContext;
  try {
    s = await requireModule('performance');
  } catch (e) {
    if (e instanceof AuthRequiredError) return new Response('Sign in to download.', { status: 401, headers: CORE_DOWNLOAD_HEADERS });
    throw e;
  }
  return withPerformanceTenant(s, async (tx) => coreDownloadResponse(fn, await coreViewsRuntime(tx, s)));
}
