import 'server-only';

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sql } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import { z } from 'zod';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { bulkJobActive, type BulkJobState } from '../lib/bulk-job';
import { EMPLOYEE_COLUMN_KEYS } from '../lib/employee-columns';
import { todayInKualaLumpur } from '../lib/hr-date';
import { personnelFieldLabel } from '../lib/personnel-field-label';
import {
  personnelBaseCells, personnelBaseHeaders, personnelDetailColumns, personnelSheetColumns, personnelSheetRow, type PersonnelSheetText,
} from '../lib/personnel-export-sheet';
import { NO_PERSONNEL_EXPORT_LABELS, personnelLabelRequest, personnelLabelSources } from '../lib/personnel-export-labels';
import { transactionXlsxStream, type TransactionCell } from '../lib/transaction-xlsx-stream';
import { defaultLocale, isLocale } from '../i18n/config';
import { messagesForLocale } from '../i18n/catalogs';
import { parsePersonnelListQuery, type PersonnelSearchParams } from '../app/admin/personnel/list-query';
import { bulkJobTx, BulkJobError, enqueueBulkJobTx } from './bulk-job';
import { BulkJobAuthorityLost, type BulkJobHandler } from './bulk-job-worker';
import type { EmploymentStatus } from './employment-status';
import { personnelPageAccessFrom, personnelPageAccessSql } from './workforce-access';
import { withPersonnelOverviewRead } from './personnel-read-bounds';
import { listWorkforcePersonnelPresentationPageTx, type EmployeeListRow } from './read';
import {
  planPersonnelExportDetailsTx, readPersonnelExportDetailSliceTx, type PersonnelExportDetailPlan,
} from './personnel-list-export-details';
import { readPersonnelExportLabelsTx } from './personnel-export-labels';

/**
 * Board 5b6320fd (8 December 2026) — Personnel Management › Export › "All Employee Details" for any headcount. The
 * synchronous download refused more than 10,000 employees or 500,000 detail cells, so a 4,765-employee scope with its
 * detail columns failed with "The download failed". This job prepares the SAME file (the columns, their order, the
 * cells and the .xlsx format of app/admin/personnel/export/route.ts, through the one cell owner
 * lib/personnel-export-sheet.ts) in the export lane, and the requester downloads it from Personnel › Prepared exports.
 *
 * Who and what: the job's companies are the requester's selected Personnel scope when it was queued; the worker reads
 * under the requester's captured session, so row security and the Workforce gate are theirs. Access is checked when
 * the job is queued, when it starts, before the file is stored and again on every download (the database read
 * function, migration 8930). Only the requester can download, for one day.
 *
 * How it stays bounded: the employees are listed in ONE read-only snapshot (pages of 10,000 within it, so the rows
 * and the total agree and each employee appears exactly once); the detail columns are decided once for the companies
 * those employees belong to; the detail cells are then read in short read-only transactions of DETAIL_SLICE employees
 * each, so the shared Access lock is never held for the whole file. The file streams to a private temporary file and
 * is stored in 256 KiB parts.
 *
 * Board 07593f98: the file's System Labels are read once, after the employees are listed, in one short read-only
 * transaction (core/personnel-export-labels.ts), and each System Labels column is followed by its Label column through
 * the same sheet owner as the synchronous download.
 */
export const PERSONNEL_DETAILS_EXPORT_KIND = 'personnel_details_export';
const partBytes = 256 * 1024;
const LIST_PAGE = 10_000;
const DETAIL_SLICE = 2_000;

/** The listing params the job keeps: the screen's filters and sort (list-query.ts), never `page`, `size`, `cols` or
 * the short-lived identity-search token (`search`; that export stays a synchronous download). */
export const PERSONNEL_DETAILS_EXPORT_PARAMS = [
  'q', 'company', 'companies', 'dept', 'status', 'type', 'bucket', 'bu', 'parent', 'group', 'grade', 'position',
  'quality', 'confirmation', 'joinedFrom', 'joinedTo', 'probationFrom', 'probationTo', 'hiredFrom', 'hiredTo',
  'confirmedFrom', 'confirmedTo', 'sort', 'direction',
] as const;
type ParamKey = (typeof PERSONNEL_DETAILS_EXPORT_PARAMS)[number];
const paramValue = z.string().min(1).max(40_000);
const exportInput = z.object({
  params: z.object(Object.fromEntries(PERSONNEL_DETAILS_EXPORT_PARAMS.map((key) => [key, paramValue.optional()])) as
    Record<ParamKey, z.ZodOptional<typeof paramValue>>).strict(),
  locale: z.string().min(2).max(16),
}).strict();
export type PersonnelDetailsExportInput = { params: Partial<Record<ParamKey, string>>; locale: string };

/** The plain reasons a prepared export can fail with, stored on the job in English and shown translated by the list. */
export const PERSONNEL_DETAILS_EXPORT_FAILURE = {
  empty: 'No employees match these filters.',
  access: new BulkJobAuthorityLost().message,
  changed: 'The employee details you may see changed while the file was prepared. Start it again.',
} as const;
class PersonnelDetailsExportRefused extends Error {}

/** The kept params of a Personnel listing link (personnelQueryParams), or null when the export must stay synchronous. */
export function personnelDetailsExportParams(params: URLSearchParams): PersonnelDetailsExportInput['params'] | null {
  if (params.get('search')) return null;
  const kept: PersonnelDetailsExportInput['params'] = {};
  for (const key of PERSONNEL_DETAILS_EXPORT_PARAMS) {
    const value = params.getAll(key).map((item) => item.trim()).filter(Boolean).join(',');
    if (value) kept[key] = value;
  }
  return kept;
}

function jobInput(job: { input: unknown }): PersonnelDetailsExportInput {
  return exportInput.parse(job.input) as PersonnelDetailsExportInput;
}

/** Every company of the job must still be one the requester's Workforce view reaches. */
async function assertCompanyAccess(tx: Tx, companyIds: readonly string[]) {
  if (!companyIds.length) throw new BulkJobAuthorityLost();
  const [row] = await tx.execute<{ allowed: boolean }>(sql`
    select not exists (
      select from jsonb_array_elements_text(${JSON.stringify(companyIds)}::jsonb) company(id)
      where not coalesce(app.access_workforce_projection_company(company.id::uuid), false)
    ) as allowed
  `);
  if (!row?.allowed) throw new BulkJobAuthorityLost();
}

function assertSnapshotAccess(raw: unknown, companyIds: readonly string[]) {
  const allowed = personnelPageAccessFrom(raw);
  const reach = new Set(allowed.companyIds);
  if (!allowed.canOpen || !companyIds.length || companyIds.some((id) => !reach.has(id))) throw new BulkJobAuthorityLost();
}

export function enqueuePersonnelDetailsExport(
  ctx: SessionContext, request: { params: PersonnelDetailsExportInput['params']; locale: string; companyIds: readonly string[] },
) {
  const input = exportInput.parse({ params: request.params, locale: isLocale(request.locale) ? request.locale : defaultLocale });
  // Unknown params are refused by the schema; the parse below is the screen's own, so a value it rejects is refused here
  // rather than in the worker.
  parsePersonnelListQuery(input.params as PersonnelSearchParams);
  const companyIds = [...new Set(request.companyIds)];
  return withTenant(ctx, async (tx) => {
    await assertCompanyAccess(tx, companyIds);
    return enqueueBulkJobTx(tx, ctx, { kind: PERSONNEL_DETAILS_EXPORT_KIND, companyIds, input });
  });
}

/** The sheet's words in the requester's language, as the web request resolves them with next-intl. */
const translators = new Map<string, Promise<{ text: PersonnelSheetText; label: (key: string, fallback: string) => string }>>();
function sheetWords(locale: string) {
  const chosen = isLocale(locale) ? locale : defaultLocale;
  let found = translators.get(chosen);
  if (!found) {
    found = messagesForLocale(chosen).then((messages) => {
      const t = createTranslator({ locale: chosen, messages: messages as never }) as unknown as {
        (key: string, values?: Record<string, string>): string; has(key: string): boolean;
      };
      return {
        text: {
          list: (key: string) => t(`people.list.${key}`), status: (status: EmploymentStatus) => t(`people.employeeStatus.${status}`),
          labelColumn: (field: string) => t('people.list.exportLabelColumn', { field }),
        },
        label: (key: string, fallback: string) => (t.has(key) ? t(key) : fallback),
      };
    });
    translators.set(chosen, found);
    found.catch(() => translators.delete(chosen));
  }
  return found;
}

const accessExtra = sql`jsonb_build_object('access', ${personnelPageAccessSql})`;

/** Pass 1: every matching employee, in the screen's order, from ONE snapshot. Idempotent (the read may be retried). */
export async function listPersonnelDetailsExportRows(
  ctx: SessionContext, companyIds: readonly string[], params: PersonnelDetailsExportInput['params'], today: string,
): Promise<EmployeeListRow[]> {
  const query = parsePersonnelListQuery(params as PersonnelSearchParams);
  const rows = await withPersonnelOverviewRead(ctx, async (tx, snapshot) => {
    assertSnapshotAccess((snapshot.extra as { access: unknown }).access, companyIds);
    // Draft-only is not an employment query (the screen and the synchronous file read no employee under it).
    if (query.draftOnly) return [];
    const found: EmployeeListRow[] = [];
    let total = 0;
    for (let offset = 0; ; offset += LIST_PAGE) {
      const page = await listWorkforcePersonnelPresentationPageTx(ctx, {
        companyIds: [...companyIds], ...query.filters, limit: LIST_PAGE, offset,
      }, today, tx, snapshot);
      total = page.total;
      found.push(...page.rows);
      if (page.rows.length < LIST_PAGE || found.length >= total) break;
    }
    if (found.length !== total) throw new Error('The employee list changed while it was read.');
    return found;
  }, { extra: accessExtra });
  if (new Set(rows.map((row) => row.employmentId)).size !== rows.length) throw new Error('The employee list repeated an employee.');
  return rows;
}

const readOnly = <T>(ctx: SessionContext, read: (tx: Tx) => Promise<T>) => withTenant(ctx, read, { readOnlySnapshot: true });

const samePlan = (a: PersonnelExportDetailPlan | null, b: PersonnelExportDetailPlan | null) =>
  (a?.fields.map((field) => field.id).join('\n') ?? '') === (b?.fields.map((field) => field.id).join('\n') ?? '');

type PersonnelDetailsExportReceipt = { rows: number; bytes: number; fileSha256: string; parts: number; filename: string };

/** Writes the whole file to `path`; the cells are the synchronous download's (lib/personnel-export-sheet.ts). */
export async function writePersonnelDetailsWorkbook(
  ctx: SessionContext, job: { company_ids: string[]; input: unknown }, path: string, today = todayInKualaLumpur(),
): Promise<PersonnelDetailsExportReceipt & { plan: PersonnelExportDetailPlan | null }> {
  const input = jobInput(job);
  const rows = await listPersonnelDetailsExportRows(ctx, job.company_ids, input.params, today);
  if (!rows.length) throw new PersonnelDetailsExportRefused(PERSONNEL_DETAILS_EXPORT_FAILURE.empty);
  const { text, label } = await sheetWords(input.locale);
  const columns = [...EMPLOYEE_COLUMN_KEYS];
  const companies = [...new Set(rows.map((row) => row.companyId))];
  const plan = await readOnly(ctx, (tx) => planPersonnelExportDetailsTx(ctx, companies, today, tx));
  const headers = personnelBaseHeaders(columns, text);
  const detailColumns = personnelDetailColumns(headers, plan?.fields ?? [], (field) => personnelFieldLabel(field, label));
  const layout = personnelSheetColumns(columns, headers, detailColumns, text.labelColumn);
  const labelRequest = personnelLabelRequest(personnelLabelSources(columns, plan?.fields ?? []), rows, today);
  const labels = labelRequest ? await readOnly(ctx, (tx) => readPersonnelExportLabelsTx(ctx, tx, labelRequest)) : NO_PERSONNEL_EXPORT_LABELS;

  async function* cells(): AsyncGenerator<TransactionCell[]> {
    for (let offset = 0; offset < rows.length; offset += DETAIL_SLICE) {
      const slice = rows.slice(offset, offset + DETAIL_SLICE);
      const details = plan
        ? await readOnly(ctx, (tx) => readPersonnelExportDetailSliceTx(ctx, plan, slice.map((row) => row.employmentId), tx))
        : null;
      for (const row of slice) {
        const extra = details?.get(row.employmentId);
        yield personnelSheetRow(layout, personnelBaseCells(row, columns, text, today), row, extra, labels);
      }
    }
  }

  const hash = createHash('sha256');
  let bytes = 0;
  const digest = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(
    transactionXlsxStream(layout.map((column) => column.header), cells(), rows.length, 'Personnel', {
      dateFormat: 'dd/mm/yyyy', numberSingleSheet: false,
    }),
    digest,
    createWriteStream(path, { mode: 0o600 }),
  );
  return {
    rows: rows.length, bytes, fileSha256: hash.digest('hex'), parts: Math.ceil(bytes / partBytes),
    filename: `employees-${today}`, plan,
  };
}

export const personnelDetailsExportJobHandler: BulkJobHandler = {
  kind: PERSONNEL_DETAILS_EXPORT_KIND,
  mode: 'per-step',
  async prepare(ctx, job) {
    jobInput(job);
    await withTenant(ctx, (tx) => assertCompanyAccess(tx, job.company_ids));
    return { steps: [], phase: 'exporting' };
  },
  async applyStepTx() {
    throw new Error('The personnel export has no import steps.');
  },
  async finalize(ctx, job, unit) {
    const directory = await mkdtemp(join(tmpdir(), 'aihr-personnel-export-'));
    const path = join(directory, 'personnel.xlsx');
    try {
      const today = todayInKualaLumpur();
      const { plan, ...receipt } = await writePersonnelDetailsWorkbook(ctx, job, path, today);
      if (plan) {
        // The detail columns are the reader's when the file is kept, not only when it started. A presentation read
        // needs its own read-only snapshot; the store below rechecks the companies in the same statement it writes.
        const now = await readOnly(ctx, (tx) => planPersonnelExportDetailsTx(ctx, plan.spec.companyIds, today, tx));
        if (!samePlan(plan, now)) throw new PersonnelDetailsExportRefused(PERSONNEL_DETAILS_EXPORT_FAILURE.changed);
      }
      await withTenant(ctx, async (tx) => {
        await unit.fenceTx(tx);
        await assertCompanyAccess(tx, job.company_ids);
        let part = 0;
        for await (const bytes of createReadStream(path, { highWaterMark: partBytes })) {
          await tx.execute(sql`select app.personnel_details_export_store(${job.id}::uuid, ${part++}, ${bytes as Buffer}::bytea)`);
        }
        if (part !== receipt.parts) throw new Error('The personnel export file is incomplete.');
      });
      return { result: receipt, counters: { rows: receipt.rows } };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
};

/** One row of Prepared exports. `reason` is the stored failure sentence (PERSONNEL_DETAILS_EXPORT_FAILURE or other). */
export type PersonnelDetailsExportItem = {
  id: string; state: BulkJobState; rows: number | null; reason: string | null; createdAt: Date; finishedAt: Date | null;
};
/** The viewer's own most recent personnel exports (at most 25), newest first, keeping those whose every company the
 * viewer's Workforce view still reaches. One indexed read of the list's columns only, under the viewer's row security. */
export async function listPersonnelDetailsExports(ctx: SessionContext, reach: readonly string[]): Promise<PersonnelDetailsExportItem[]> {
  const rows = await withTenant(ctx, (tx) => tx.execute<{
    id: string; state: BulkJobState; company_ids: string[]; result: unknown; error: string | null;
    created_at: Date | string; finished_at: Date | string | null;
  }>(sql`select id, state, company_ids, result, error, created_at, finished_at from bulk_job
    where tenant_id = ${ctx.tenantId}::uuid and created_by = ${ctx.userId ?? null}::uuid and kind = ${PERSONNEL_DETAILS_EXPORT_KIND}
    order by created_at desc limit 25`));
  const allowed = new Set(reach);
  return rows
    .filter((row) => row.company_ids.length > 0 && row.company_ids.every((id) => allowed.has(id)))
    .map((row) => {
      const count = (row.result as { rows?: unknown } | null)?.rows;
      return {
        id: row.id, state: row.state, rows: typeof count === 'number' ? count : null,
        reason: row.state === 'failed' ? row.error : null,
        createdAt: new Date(row.created_at), finishedAt: row.finished_at === null ? null : new Date(row.finished_at),
      };
    });
}
/** Whether any export the list shows is still being prepared (the page's poll; no page render). */
export async function personnelDetailsExportsPreparing(ctx: SessionContext, reach: readonly string[]): Promise<boolean> {
  return (await listPersonnelDetailsExports(ctx, reach)).some((item) => bulkJobActive(item.state));
}

export function readPersonnelDetailsExportJob(ctx: SessionContext, id: string) {
  return withTenant(ctx, async (tx) => {
    const job = await bulkJobTx(tx, id, { kind: PERSONNEL_DETAILS_EXPORT_KIND });
    if (job.created_by !== ctx.userId) throw new BulkJobError('Export unavailable.', 404);
    await assertCompanyAccess(tx, job.company_ids);
    return job;
  });
}

export function personnelDetailsExportReceipt(result: unknown): PersonnelDetailsExportReceipt {
  const receipt = result as PersonnelDetailsExportReceipt | null;
  if (!receipt || !/^employees-\d{4}-\d{2}-\d{2}$/.test(receipt.filename ?? '') ||
      !Number.isSafeInteger(receipt.rows) || receipt.rows < 1 ||
      !Number.isSafeInteger(receipt.bytes) || receipt.bytes < 1 || !Number.isSafeInteger(receipt.parts) ||
      receipt.parts !== Math.ceil(receipt.bytes / partBytes) || !/^[a-f0-9]{64}$/.test(receipt.fileSha256)) {
    throw new BulkJobError('Export unavailable.', 404);
  }
  return receipt;
}

export async function readPersonnelDetailsExportPart(ctx: SessionContext, id: string, part: number) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ content: Buffer | null }>(sql`
      select app.personnel_details_export_read(${id}::uuid, ${part}) as content
    `);
    if (!row?.content) throw new BulkJobError('Export unavailable.', 404);
    return row.content;
  });
}
