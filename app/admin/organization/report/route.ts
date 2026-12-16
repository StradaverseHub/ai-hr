import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { recordOrganizationReportExport } from '@/core/organization-report';
import { capacityAwareRead, capacityAwareRoute } from '@/lib/database-degraded';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { isSameOriginBrowserRequest } from '@/lib/request-origin';
import {
  PREVIEW_ROWS, XLS_MAX_DATA_ROWS, firstReportRows, parseReportFields, reportColumnHeader, reportColumnWidths,
  reportColumns, reportFilename, reportRowCount, reportRows, type OrganizationReportPreview, type ReportFieldKey,
  type ReportSource, type ReportText,
} from '@/lib/organization-report';
import { XLS_CONTENT_TYPE, textSheetXls } from '@/lib/report-xls';
import { listingFiltersFrom, organizationReportSource, type OrganizationListingFilters } from './report-data';
import { parseCompanySort, parseCompanyStatus } from '../listing-rows';

const STATUTORY_FILTERS = ['complete', 'missing', 'not_required'] as const;

/**
 * Board c8fceddc — the Organisation report.
 *
 *   GET  ?fields=…&q=…&status=…&statutory=…&sort=…  → the preview (JSON): headers, the first 100 rows, the totals.
 *   POST { fields, q, status, statutory, sort }      → the Excel 97-2003 (.xls) file, and one audit record.
 *
 * WHO. Exactly who can open the company Edit pages: a signed-in HR Admin or Super Admin (the `scopedAdmin` gate of
 * app/admin/organization/[companyId]/page.tsx), over exactly the companies the database says they administer (the
 * same `listCompanies(…, { adminOnly: true })` the Edit page refuses an out-of-scope id with). Anyone else gets 403
 * and nothing is read. WHAT. The companies the Organization screen lists under the same search, Status and Statutory
 * filters, across all its pages, in its order (./report-data.ts); the columns are a CLOSED catalogue
 * (lib/organization-report.ts) — an unknown key is a 400, not a silently dropped column. The preview and the file
 * come from the same row builder, so the preview is the file's first rows.
 *
 * The file is refused, with a message the dialog shows, when it would be empty (422) or would not fit one Excel
 * 97-2003 sheet (413: more than 65,535 rows) — the preview already says so before anyone presses Download.
 * The POST is a browser-only, same-origin request (the head-choices route's check), so another site cannot make an
 * administrator's browser fetch a file or write an audit record.
 */
export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const refuse = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE });

/** RFC 5987 Content-Disposition: an ASCII-safe fallback plus a UTF-8 `filename*` (app/admin/audit/export/route.ts). */
function contentDisposition(full: string): string {
  const ascii = full.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(full).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

async function reportText(): Promise<ReportText> {
  const [org, maybank, alliance] = await Promise.all([
    getTranslations('admin.organization'), getTranslations('maybankPayment'), getTranslations('alliancePayment'),
  ]);
  const wrap = (fn: unknown) => fn as ReportText['org'];
  return { org: wrap(org), maybank: wrap(maybank), alliance: wrap(alliance) };
}

/** Authorize first: nothing is read for a caller who could not open the company Edit pages. */
async function authorized() {
  const s = await getSession();
  return isAdmin(s) ? s : null;
}

type Prepared =
  | { ok: false; refused: Response }
  | { ok: true; text: ReportText; fields: ReportFieldKey[]; source: ReportSource; rowCount: number };

async function prepare(s: Awaited<ReturnType<typeof getSession>>, rawFields: readonly string[], filters: OrganizationListingFilters): Promise<Prepared> {
  const text = await reportText();
  const parsed = parseReportFields(rawFields, { payrollOn: isModuleEnabledOrFalse(s, 'payroll') });
  if (!parsed.ok) return { ok: false, refused: refuse(400, text.org(`report.refused.${parsed.reason}`)) };
  const source = await organizationReportSource(s, filters, parsed.fields, text.org);
  return { ok: true, text, fields: parsed.fields, source, rowCount: reportRowCount(source, parsed.fields) };
}

export const GET = capacityAwareRead(async (request: Request) => {
  const s = await authorized();
  if (!s) return Response.json({ error: 'forbidden' }, { status: 403, headers: NO_STORE });
  const params = new URL(request.url).searchParams;
  const ready = await prepare(s, params.getAll('fields'), listingFiltersFrom(params));
  if (!ready.ok) return ready.refused;
  const { text, fields, source, rowCount } = ready;
  const columns = reportColumns(fields);
  const preview: OrganizationReportPreview = {
    headers: columns.map((c) => reportColumnHeader(c, text.org)),
    groups: columns.map((c) => c.group),
    rows: firstReportRows(source, fields, text, PREVIEW_ROWS),
    rowCount,
    companyCount: source.companies.length,
    columnCount: columns.length,
    rowLimit: XLS_MAX_DATA_ROWS,
    tooMany: rowCount > XLS_MAX_DATA_ROWS,
  };
  return Response.json(preview, { headers: NO_STORE });
});

type ExportBody = { fields: string[]; filters: OrganizationListingFilters };
/** The POST body: `{ fields: string[], q?, status?, statutory?, sort? }`, every value a string. Anything else is 400. */
function exportBody(value: unknown): ExportBody | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.fields) || !v.fields.every((f) => typeof f === 'string')) return null;
  const params = new URLSearchParams();
  for (const key of ['q', 'status', 'statutory', 'sort'] as const) {
    if (v[key] == null) continue;
    if (typeof v[key] !== 'string') return null;
    params.set(key, v[key] as string);
  }
  return { fields: v.fields as string[], filters: listingFiltersFrom(params) };
}

export const POST = capacityAwareRoute(async (request: Request) => {
  const site = request.headers.get('sec-fetch-site');
  if (!isSameOriginBrowserRequest(request) || (site !== null && site !== 'same-origin') || request.headers.has('authorization')) {
    return Response.json({ error: 'forbidden' }, { status: 403, headers: NO_STORE });
  }
  const s = await authorized();
  if (!s) return Response.json({ error: 'forbidden' }, { status: 403, headers: NO_STORE });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return refuse(415, 'unsupported');
  let body: ExportBody | null = null;
  try { body = exportBody(await request.json()); } catch { body = null; }
  if (!body) {
    const org = await getTranslations('admin.organization');
    return refuse(400, org('report.refused.unknown'));
  }
  const ready = await prepare(s, body.fields, body.filters);
  if (!ready.ok) return ready.refused;
  const { text, fields, source, rowCount } = ready;
  if (rowCount === 0) return refuse(422, text.org('report.empty'));
  if (rowCount > XLS_MAX_DATA_ROWS) return refuse(413, text.org('report.tooMany', { count: rowCount, limit: XLS_MAX_DATA_ROWS }));

  const columns = reportColumns(fields);
  const headers = columns.map((c) => reportColumnHeader(c, text.org));
  const bytes = textSheetXls({
    sheetName: text.org('report.sheetName'),
    header: headers,
    rows: reportRows(source, fields, text),
    widths: reportColumnWidths(headers, reportRows(source, fields, text)),
  });
  // The file is only handed over once its download is on the record (keys and counts, never values).
  await recordOrganizationReportExport(s, {
    fields,
    companyCount: source.companies.length,
    rowCount,
    columnCount: columns.length,
    // Closed values only: a filter the screen does not offer is recorded as no filter, and the search as a yes/no.
    filters: {
      search: Boolean(body.filters.q?.trim()),
      status: parseCompanyStatus(body.filters.status),
      statutory: STATUTORY_FILTERS.find((v) => v === body.filters.statutory) ?? null,
      sort: parseCompanySort(body.filters.sort),
    },
  });
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...NO_STORE,
      'Content-Type': XLS_CONTENT_TYPE,
      'Content-Disposition': contentDisposition(reportFilename(todayInKualaLumpur())),
    },
  });
});
