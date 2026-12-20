import {capacityAwareRead} from '@/lib/database-degraded';
import { sql } from 'drizzle-orm';
import {personnelPageAccessFrom,personnelPageAccessSql} from '@/core/workforce-access';
import { withPersonnelOverviewRead } from '@/core/personnel-read-bounds';
import {getSession} from '@/lib/session';
/**
 * Personnel employee-listing export (feedback 579255c3, points 9 & 10) — the currently filtered list as
 * an Excel workbook.
 *
 * Two promises, and both are kept by CONSTRUCTION rather than by care:
 *   • "the export should respect the selected filters" — the params are parsed by the SAME
 *     parsePersonnelListQuery the screen uses, and fed to the SAME listEmployeesPage. There is no second
 *     reading of the query string to drift out of step.
 *   • "the export should follow the same selected columns and order" — the column list arrives on the
 *     Export link the screen built from its own resolved columns (`cols=`), and each cell is produced by
 *     the shared employeeColumnText the table renders from. Two switch statements is how a file comes to
 *     print a different Position from the screen it was exported off.
 *
 * Effective Workforce-view gated and READ-ONLY: downloading a report mutates nothing, so no DomainEvent (the
 * app/leave/employee-records/export/route.ts precedent). Not registered in lib/permissions.ts — the
 * reverse-completeness scan reads page.tsx files only and a route handler has no screen column to
 * describe (the /admin/leave/entitlements/ledger-archive/export precedent).
 */
import { getTranslations } from 'next-intl/server';
import { getScopeIds } from '@/lib/scope';
import { isAdmin } from '@/lib/authz';
import { listWorkforcePersonnelPageTx, listWorkforcePersonnelPresentationPageTx, type EmployeeListRow } from '@/core/read';
import { employeeListColumnsFrom, LIST_PREFERENCES_SQL } from '@/core/employee-list-prefs';
import { listEmployeeDrafts } from '@/core/employee-draft';
import { deriveEmploymentStatus } from '@/core/employment-status';
import { columnsFromParam, employeeColumnText, EMPLOYEE_COLUMN_KEYS, type EmployeeColumnKey } from '@/lib/employee-columns';
import {
  PERSONNEL_EMPLOYMENT_TYPE_KEY, PERSONNEL_HEADER_KEY, personnelBaseCells, personnelDetailColumns, personnelSheetColumns,
  personnelSheetRow, type PersonnelSheetText,
} from '@/lib/personnel-export-sheet';
import { NO_PERSONNEL_EXPORT_LABELS, personnelLabelRequest, personnelLabelSources, type PersonnelExportLabels } from '@/lib/personnel-export-labels';
import { readPersonnelExportLabelsTx } from '@/core/personnel-export-labels';
import { toCsvReport, toXlsxReport, type ReportData } from '@/lib/report-export';
import { parsePageQuery } from '@/lib/pagination';
import { personnelFieldLabel } from '@/lib/personnel-field-label';
import { PersonnelExportSizeError, readPersonnelListExportDetails } from '@/core/personnel-list-export-details';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { draftListScope, draftMatchesQuery, parsePersonnelListQuery, type PersonnelSearchParams } from '../list-query';

/** An explicit cap rather than the screen's page size (25): the file is the whole filtered set, but one
 *  download must still be bounded. 10_000 is the same ceiling the leave-record export uses. */
const ROW_CAP = 10_000;

export const GET = capacityAwareRead(async function GET(req: Request) {
  try {
    return await exportPersonnel(req);
  } catch (error) {
    if (error instanceof PersonnelExportSizeError) {
      return new Response('Too many details. Narrow the filters before exporting.', {
        status: 413, headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    throw error;
  }
});

async function exportPersonnel(req: Request) {
  const session=await getSession();
  const url = new URL(req.url);
  const sp = url.searchParams;
  const mode = sp.get('mode');
  const pagination = parsePageQuery({ page: sp.get('page') ?? undefined, size: sp.get('size') ?? undefined });
  const params: PersonnelSearchParams = {};
  // aa045103: the screen's multi Department/Type/Status and the column date ranges travel here too.
  for(const key of ['q','company','companies','dept','status','type','bucket','cols','bu','parent','group','grade','position','quality','confirmation','joinedFrom','joinedTo','probationFrom','probationTo','hiredFrom','hiredTo','confirmedFrom','confirmedTo','search','sort','direction'] as const){const values=sp.getAll(key).map(value=>value.trim()).filter(Boolean);if(values.length)Object.assign(params,{[key]:['companies','bu','parent','group','grade','position','quality','dept','type','bucket'].includes(key)&&values.length>1?values:values[0]});}
  const query = parsePersonnelListQuery(params);
  // xlsx is this item's default — the reporter asked for Excel by name. `format=csv` stays available
  // because the neutral report shape gets it for free and some downstream tools prefer it.
  const format = sp.get('format') === 'csv' ? 'csv' : 'xlsx';

  const t = await getTranslations('people.list');
  const tStatus = await getTranslations('people.employeeStatus');
  const today = todayInKualaLumpur();

  // One read-only snapshot for the Workforce gate, saved columns, rows (and details) and drafts; the
  // gate and the saved columns ride in the snapshot's bounds statement (see ../page-read.ts).
  const extra = sql`jsonb_build_object('access', ${personnelPageAccessSql}, 'columns', ${session.userId ? LIST_PREFERENCES_SQL : sql`null::jsonb`})`;
  const read = await withPersonnelOverviewRead(session, async (tx, snapshot) => {
    const {access: rawAccess, columns: savedColumns} = snapshot.extra as {access: unknown; columns: unknown};
    const allowed = personnelPageAccessFrom(rawAccess);
    if(!allowed.canOpen||allowed.companyIds.length===0)return null;
    const scopeIds=await getScopeIds(allowed.companyIds),allowedCount=allowed.companyIds.length;
    const columns = mode === 'all'
      ? [...EMPLOYEE_COLUMN_KEYS]
      : columnsFromParam(params.cols, employeeListColumnsFrom(savedColumns));
    // Draft-only is not an employment query at all — the same suppression the screen applies. Exporting
    // the drafts under it keeps "what is on screen" literally true for the one selection where the rows
    // come from a different table.
    const listInput = {
      companyIds: scopeIds,
      ...query.filters,
      limit: mode === 'page' ? pagination.limit : ROW_CAP,
      offset: mode === 'page' ? pagination.offset : 0,
    };
    const listed = query.draftOnly
      ? { rows: [], total: 0, details: null }
      : mode === 'all'
        ? await (async () => {
            const matching = await listWorkforcePersonnelPresentationPageTx(session, listInput, today, tx, snapshot);
            const details = matching.total > ROW_CAP ? null
              : await readPersonnelListExportDetails(session, matching.rows, today, tx);
            return { ...matching, details };
          })()
        : { ...await listWorkforcePersonnelPageTx(tx, session, listInput, snapshot), details: null };
    // b1b1879d — the SAME top-bar scope the employees above are read under, built by the same function the
    // screen uses. Without it a file exported while viewing one company carried every company's drafts.
    const includeDrafts = mode === 'page' ? pagination.offset === 0 : mode !== 'all' && query.draftOnly;
    const drafts = includeDrafts && isAdmin(session) && !(mode !== 'page' && listed.total > ROW_CAP)
      ? (await listEmployeeDrafts(session, draftListScope(scopeIds, allowedCount), undefined, tx)).filter((d) =>
          draftMatchesQuery(d, query),
        )
      : [];
    // 07593f98 — the System Labels the file prints, read once for the whole file in this same snapshot (two statements
    // at most, whatever the number of employees: core/personnel-export-labels.ts).
    const labelRequest = mode === 'page' || (mode === 'all' && listed.total <= ROW_CAP)
      ? personnelLabelRequest(personnelLabelSources(columns, listed.details?.fields ?? []), listed.rows, today) : null;
    const labels = labelRequest ? await readPersonnelExportLabelsTx(session, tx, labelRequest) : NO_PERSONNEL_EXPORT_LABELS;
    return { columns, ...listed, drafts, labels };
  }, { extra });
  if(!read)return new Response('Forbidden',{status:403});
  const { columns, rows, total, details, drafts, labels } = read;
  if(mode !== 'page' && total>ROW_CAP)return new Response('Too many matching employees. Narrow the filters before exporting.',{status:413,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});

  if(drafts.length>ROW_CAP)return new Response('Too many matching drafts. Narrow the filters before exporting.',{status:413,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});

  if ((mode === 'page' || mode === 'all') && rows.length + drafts.length === 0) {
    return new Response(t('exportEmpty'), { status: 422, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const cell = (v: string | null): string => v ?? '';
  const data: ReportData = {
    // ascii-safe base, dated in the TENANT's timezone: a bare toISOString().slice(0,10) reads as
    // yesterday between 00:00 and 08:00 MYT (r85's class of bug).
    filename: `employees-${today}`,
    title: t('exportTitle'),
    columns: columns.map((k) => t(PERSONNEL_HEADER_KEY[k])),
    rows: [
      // Drafts first, exactly as the screen pins them, and only when the Draft selection is on.
      ...drafts.map((d) =>
        columns.map((k) =>
          cell(
            k === 'code'
              ? d.reservedEmployeeCode
              : k === 'name'
                ? (d.label ?? t('draftUntitled'))
                : k === 'company'
                  ? mode === 'page' ? d.companyName ?? t('draftNoCompany') : d.companyName
                  : k === 'status'
                    ? t('statusDraft')
                    : null,
          ),
        ),
      ),
      ...rows.map((r) =>
        columns.map((k) =>
          cell(
            employeeColumnText(r, k, {
              status: tStatus(deriveEmploymentStatus(r, today)),
              employmentType: r.employmentType ? t(PERSONNEL_EMPLOYMENT_TYPE_KEY[r.employmentType] ?? 'employmentType') : null,
            }),
          ),
        ),
      ),
    ],
  };

  const file = mode === 'page' || mode === 'all'
    ? await personnelWorkbook(data, columns, rows, drafts, details, labels, {
        list: (key) => t(key), status: (status) => tStatus(status), labelColumn: (field) => t('exportLabelColumn', { field }),
      }, today)
    : format === 'csv' ? toCsvReport(data) : toXlsxReport(data);
  return new Response(Buffer.from(file.bytes), {
    headers: {
      'Cache-Control':'private, no-store','Vary':'Cookie','Referrer-Policy':'no-referrer',
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${data.filename}.${file.ext}"`,
    },
  });
}

/** The Excel file of "Current Page Information" (and of a small identity-search "All Employee Details"), built by the
 * SAME cell owner as the background file (lib/personnel-export-sheet.ts), so the two downloads cannot drift. 07593f98: a
 * Label column follows each System Labels column (in Current Page Information, only the chosen ones). */
async function personnelWorkbook(
  data: ReportData,
  columns: EmployeeColumnKey[],
  rows: EmployeeListRow[],
  drafts: readonly unknown[],
  details: Awaited<ReturnType<typeof readPersonnelListExportDetails>> | null,
  labels: PersonnelExportLabels,
  text: PersonnelSheetText,
  today: string,
) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const messages = details ? await getTranslations() : null;
  const detailColumns = personnelDetailColumns(data.columns, details?.fields ?? [],
    (field) => personnelFieldLabel(field, (key, fallback) => messages?.has(key) ? messages(key) : fallback));
  const layout = personnelSheetColumns(columns, data.columns, detailColumns, text.labelColumn);
  // A date is its whole-day Excel serial shown dd/mm/yyyy, the value the background file writes
  // (lib/transaction-xlsx-stream.ts). A JS Date here would be converted in the server's time zone: before 5b6320fd a
  // UTC-midnight date was stored as that day plus the server's offset (08:00 in Malaysia).
  const dates: [number, number][] = [];
  // A draft has listing cells only (no details, no organisation identity): its Label cells repeat its blank cells.
  const draftCells = data.rows.slice(0, drafts.length)
    .map((base) => personnelSheetRow(layout, base, { companyId: null }, undefined, labels));
  const cells = [
    ...draftCells,
    ...rows.map((row, r) => {
      const extra = details?.cells.get(row.employmentId);
      return personnelSheetRow(layout, personnelBaseCells(row, columns, text, today), row, extra, labels).map((value, c) => {
        if (value === null || typeof value !== 'object') return value;
        dates.push([draftCells.length + r + 1, c]);
        return (Date.parse(value.date + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86_400_000;
      });
    }),
  ];
  // AOA strings become text cells, including any value starting with =, +, - or @.
  const sheet = XLSX.utils.aoa_to_sheet([layout.map(column => column.header), ...cells]);
  for (const [r, c] of dates) {
    const cell = sheet[XLSX.utils.encode_cell({ r, c })] as { z?: string } | undefined;
    if (cell) cell.z = 'dd/mm/yyyy';
  }
  XLSX.utils.book_append_sheet(workbook, sheet, 'Personnel');
  return {
    bytes: new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true })),
    ext: 'xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}
