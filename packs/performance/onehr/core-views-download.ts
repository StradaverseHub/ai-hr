/**
 * Performance Core slice D — the one response builder behind the three KPI download routes (own / team / admin).
 *
 * The file is produced ONLY by slice C's download functions (`myKpisDownload`, `teamKpisDownload`,
 * `adminKpiListDownload`); this module re-derives no access and builds no rows. Their gate is slice A's table, and their
 * cells are slice B's `safeCell` (OneHR CLAUDE.md "every download is Excel ... cells can't run as formulas"; OneHR's
 * admin downloads at cc994df2: `/admin/export/pm-status.xlsx` app.py:157800, `/admin/export/no-kpi-lines.xlsx`
 * app.py:157976). A refusal from the service is a 403 with the service's own words; anything else is a
 * plain 500, logged for the operator.
 */
import type { CoreReadOptions, CoreReadStore, CoreViewer, Download } from './core-read-service';
import { type CoreViewsRuntime, NO_EMPLOYMENT, refusalOf } from './core-views-runtime';

export type CoreDownloadFn = (store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions) => Promise<Download>;

export const CORE_DOWNLOAD_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } as const;
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const fail = (message: string, status: number) => new Response(message, { status, headers: { ...CORE_DOWNLOAD_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });

/** An ASCII filename for the header (the service's names are ASCII already; this keeps the header safe regardless). */
const headerName = (name: string) => name.replace(/[^A-Za-z0-9 ._-]/g, '_');

export async function coreDownloadResponse(fn: CoreDownloadFn, rt: CoreViewsRuntime): Promise<Response> {
  if (!rt.viewer) return fail(NO_EMPLOYMENT, 403);
  let file: Download;
  try {
    file = await fn(rt.store, rt.viewer, rt.options);
  } catch (e) {
    const refusal = refusalOf(e);
    if (refusal) return fail(refusal, 403);
    console.error('performance core download failed', e);
    return fail('The download is unavailable.', 500);
  }
  return new Response(new Uint8Array(file.body), {
    status: 200,
    headers: { ...CORE_DOWNLOAD_HEADERS, 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="${headerName(file.filename)}"` },
  });
}
