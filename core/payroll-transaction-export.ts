import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CLOSE_STATUSES } from '../lib/attendance-close';
import { isCalendarDate } from '../lib/calendar-date';
import { type SessionContext, type Tx } from '../db/client';
import { withPayrollTenant as withTenant } from './module-gate';
import { transactionXlsxStream, type TransactionCell } from '../lib/transaction-xlsx-stream';
import { bulkJobTx, BulkJobError, enqueueBulkJobTx } from './bulk-job';
import { bulkJobActive, type BulkJobState } from '../lib/bulk-job';
import { BulkJobAuthorityLost, type BulkJobHandler } from './bulk-job-worker';
import {
  INDIVIDUAL_TXN_STATUS_FILTERS, listPayComponents, listPayrollCyclesForCompanies, readProcessedPayslipsForExport, readTransactionExport, TXN_KINDS,
  type FixedTransactionViewRow, type IndividualTxnViewRow, type TransactionExportQuery,
} from '../packs/payroll/service';
import { packFor } from '../localization/registry';
import { toOpenXmlReport, XLSX_CONTENT_TYPE } from '../lib/report-xlsx';
// The History sheet's pure, i18n-free builder (no React, no DB). It lives beside the screen it mirrors so the screen,
// the panel and this file share one column rule; the worker only calls it.
import { buildHistoryExport } from '../app/payroll/transaction-view/history-export';
import { attendancePayWorkbook } from './attendance-pay-export';
import { adminCompaniesTx } from './read';

export const TRANSACTION_EXPORT_KIND = 'payroll_transaction_export';
const partBytes = 256 * 1024;
const fixedHeaders = [
  'Employee ID', 'Employee', 'Company', 'Pay Item Code', 'Pay Item', 'Amount',
  'Pay Cycle Code', 'Pay Cycle', 'Start Date', 'End Date', 'Status', 'Remarks',
];
const individualHeaders = [
  'Employee ID', 'Employee', 'Company', 'Pay Period', 'Transaction Date', 'Pay Item Code', 'Pay Item',
  'Classification', 'Amount', 'Quantity', 'Unit', 'Pay Cycle Code', 'Pay Cycle', 'Status', 'Source',
  'Created By', 'Created Date', 'Notes',
];
const guid = z.guid();
const calendarDate = z.string().refine(isCalendarDate);
const scope = z.object({ companyIds: z.array(guid).min(1), employmentId: guid.optional() });
const caption = (max: number) => z.string().max(max);
/**
 * Production 2026-11-23 — Transaction View › History "Export to Excel". Both choices ("This view" and "All processed
 * payroll") run here instead of in the web request, because "All processed payroll" reads every processed payslip
 * the caller may see: in production that passed the 5,000 retained-document ceiling and every download failed.
 * The captions are translated by the page when the job is queued, so the worker stays i18n-free like the builder.
 */
// `exportScope` and `sheet` ride INSIDE `filters`: the job kind's database-declared input shape (migration 6980,
// checked by app.bulk_job_enqueue) admits only the top-level keys kind, filters and asOf.
const historyWorkbook = z.object({
  kind: z.literal('history'),
  filters: scope.extend({
    year: z.number().int().min(2000).max(2100).optional(), month: z.number().int().min(1).max(12).optional(),
    cycle: z.enum(['regular', 'off_cycle', 'bonus', 'adjustment']).optional(), payrollCycleId: guid.optional(),
    exportScope: z.enum(['current', 'all']),
    sheet: z.object({
      title: caption(120).min(1), filename: z.string().regex(/^[a-z0-9-]{1,80}$/),
      filterCaption: caption(600), filterDescription: caption(1200), detailNote: caption(2000),
      cycleLabels: z.object({
        regular: caption(120), off_cycle: caption(120), bonus: caption(120), adjustment: caption(120),
      }).strict(),
      statusLabels: z.object({ draft: caption(120), processed: caption(120), closed: caption(120) }).strict(),
    }).strict(),
  }).strict(),
}).strict();
export type HistoryWorkbookQuery = z.infer<typeof historyWorkbook>;
/** Board 77cc26d7 — Attendance Payroll Results, with the page's own filters (core/attendance-pay-export.ts writes it). */
const attendanceWorkbook = z.object({
  kind: z.literal('attendance'),
  filters: scope.extend({
    payMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), from: calendarDate.optional(), to: calendarDate.optional(),
    departmentId: guid.optional(), q: caption(100).optional(), unsentOnly: z.boolean().optional(), status: z.enum(CLOSE_STATUSES).optional(), locale: z.string().min(2).max(16),
  }).omit({ employmentId: true }).strict(),
}).strict();
export type AttendanceWorkbookQuery = z.infer<typeof attendanceWorkbook>;
export type TransactionWorkbookQuery = TransactionExportQuery | HistoryWorkbookQuery | AttendanceWorkbookQuery;
/** The one employee a workbook was asked for; Attendance Payroll Results is always for a list. */
const employmentOf = (query: TransactionWorkbookQuery) => query.kind === 'attendance' ? undefined : query.filters.employmentId;
const exportQuery = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('fixed'), asOf: calendarDate,
    filters: scope.extend({ componentId: guid.optional(), status: z.enum(['active', 'ended']).optional() }).strict(),
  }).strict(),
  z.object({
    kind: z.literal('individual'),
    filters: scope.extend({
      year: z.number().int().min(2000).max(2100).optional(), month: z.number().int().min(1).max(12).optional(),
      kind: z.enum(TXN_KINDS).optional(), batchStatus: z.enum(INDIVIDUAL_TXN_STATUS_FILTERS).optional(),
      departmentId: guid.optional(), createdBy: guid.optional(),
      createdFrom: calendarDate.optional(), createdTo: calendarDate.optional(),
    }).strict(),
  }).strict(),
  historyWorkbook,
  attendanceWorkbook,
]);

function exportJobQuery(job: {input: unknown; company_ids: string[]}): TransactionWorkbookQuery {
  const query = exportQuery.parse(job.input);
  const allowed = new Set(job.company_ids);
  if (allowed.size !== new Set(query.filters.companyIds).size ||
      query.filters.companyIds.some((id) => !allowed.has(id))) throw new BulkJobAuthorityLost();
  return query;
}

const dateCell = (date: string | null) => date ? { date } : null;

type TransactionWorkbookReceipt = {
  kind: TransactionWorkbookQuery['kind'];
  employmentId?: string;
  rows: number;
  bytes: number;
  fileSha256: string;
  parts: number;
  /** History and Attendance only: the builder's filename stem. */
  filename?: string;
  /** History and Attendance only. a74c4ba8: 'xlsx' for a genuine Open XML workbook. Absent on every History workbook written
   *  before it, whose stored bytes are the SpreadsheetML `.xls` and must still download as that. */
  format?: 'xlsx';
};

function fixedCells(row: FixedTransactionViewRow, asOf: string): TransactionCell[] {
  return [
    row.employeeCode, row.employeeName, row.company, row.code, row.name, Number(row.amount),
    row.payrollCycleCode ?? null, row.payrollCycleName ?? row.runType, dateCell(row.validFrom), dateCell(row.validTo),
    row.validTo && row.validTo < asOf ? 'Ended' : 'Active', row.remarks,
  ];
}

function individualCells(row: IndividualTxnViewRow): TransactionCell[] {
  return [
    row.employeeCode, row.employeeName, row.company, row.payPeriod, dateCell(row.txnDate),
    row.componentCode, row.componentName, row.kind, Number(row.amount), row.quantity == null ? null : Number(row.quantity),
    row.unit, row.batchCycleCode ?? row.intendedCycleCode ?? null,
    row.batchCycleName ?? row.intendedCycleName ?? row.runType,
    row.reprocessRequired ? 'Pending reprocessing' : row.batchStatus ?? 'Unattached',
    row.source ?? 'manual', row.createdBy, dateCell(row.createdOn), row.notes,
  ];
}

async function assertCompanyAccess(tx: Tx, companyIds: readonly string[], employmentId?: string) {
  if (!companyIds.length) throw new BulkJobAuthorityLost();
  const [row] = await tx.execute<{ allowed: boolean }>(sql`
    select not exists (
      select from jsonb_array_elements_text(${JSON.stringify(companyIds)}::jsonb) company(id)
      where not coalesce(app.can_admin_payroll_for(company.id::uuid), false)
    ) and (${employmentId ?? null}::uuid is null or exists (
      select from public.employment e
      where e.id=${employmentId ?? null}::uuid and app.can_admin_payroll_for(e.company_id)
    )) as allowed
  `);
  if (!row?.allowed) throw new BulkJobAuthorityLost();
}

/** What a job prepares. Its question is erased when it ends, and from then on its result says it; a job that failed says nothing. */
const workbookKind = (job: { input?: unknown; result?: unknown }): unknown =>
  (job.result as { kind?: unknown } | null | undefined)?.kind ?? (job.input as { kind?: unknown } | null | undefined)?.kind;
/** Whether it is for Attendance Payroll Results, whose companies are not those of the other workbooks. */
export const isAttendanceWorkbook = (job: { input?: unknown; result?: unknown }) => workbookKind(job) === 'attendance';
/**
 * What a workbook asks of its reader in every one of its companies: payroll rights. Attendance Payroll Results asks for an HR
 * administrator role there, like its page (board 77cc26d7), which has payroll rights: a payroll partner gets neither.
 */
async function assertExportAccess(tx: Tx, job: { input?: unknown; result?: unknown }, companyIds: readonly string[], employmentId?: string) {
  if (!isAttendanceWorkbook(job)) return assertCompanyAccess(tx, companyIds, employmentId);
  const own = new Set((await adminCompaniesTx(tx)).map((row) => row.id));
  if (!companyIds.length || companyIds.some((id) => !own.has(id.toLowerCase()))) throw new BulkJobAuthorityLost();
}

export function enqueueTransactionExport(ctx: SessionContext, query: TransactionWorkbookQuery) {
  query = exportQuery.parse(query);
  return withTenant(ctx, async (tx) => {
    await assertExportAccess(tx, { input: query }, query.filters.companyIds, employmentOf(query));
    return enqueueBulkJobTx(tx, ctx, {
      kind: TRANSACTION_EXPORT_KIND,
      companyIds: query.filters.companyIds,
      input: query,
    });
  });
}

/**
 * Every processed payslip the query covers, through the period-sliced reader (never clipped, never refused for the
 * scope's size), folded by the same builder the History screen's columns follow. Written to a private temporary file;
 * the caller stores it in parts exactly like the Fixed and Individual workbooks.
 */
async function writeHistoryWorkbook(ctx: SessionContext, query: HistoryWorkbookQuery, path: string): Promise<TransactionWorkbookReceipt> {
  const f = query.filters;
  const rows = await readProcessedPayslipsForExport(ctx, {
    companyIds: f.companyIds, year: f.year, month: f.month, employmentId: f.employmentId,
    cycle: f.cycle, payrollCycleId: f.payrollCycleId,
  });
  const hrdfRegisteredCompanyIds = ((await packFor('MY')?.companyStatutory.list(ctx)) ?? [])
    .filter((row) => row.hrdfStatus !== 'not_registered').map((row) => row.companyId);
  // 417d4937 — the same catalogue read the screen does, archived items included, so a column is named as on screen.
  const payItemNames: Record<string, string> = Object.fromEntries(
    (await listPayComponents(ctx, { includeArchived: true })).map((c) => [c.code, c.name]),
  );
  // a74c4ba8 — the configured Payroll Cycle names, ONE read for the export's companies (never per row).
  const cycleNames: Record<string, string> = Object.fromEntries(
    (await listPayrollCyclesForCompanies(ctx, f.companyIds)).map((c) => [c.id, c.name]),
  );
  const sheet = f.sheet;
  const data = buildHistoryExport({
    rows, hrdfRegisteredCompanyIds, payItemNames, cycleNames,
    cycleLabels: sheet.cycleLabels, statusLabels: sheet.statusLabels,
    title: sheet.title, filename: sheet.filename,
    filterCaption: sheet.filterCaption, filterDescription: sheet.filterDescription,
    detailNote: sheet.detailNote,
  });
  const file = await toOpenXmlReport(data, data.format);
  await writeFile(path, file.bytes, { mode: 0o600 });
  const bytes = file.bytes.byteLength;
  return {
    kind: 'history', employmentId: f.employmentId, rows: rows.length, bytes,
    fileSha256: createHash('sha256').update(file.bytes).digest('hex'), parts: Math.ceil(bytes / partBytes),
    filename: data.filename, format: 'xlsx',
  };
}

async function writeAttendanceWorkbook(ctx: SessionContext, query: AttendanceWorkbookQuery, path: string): Promise<TransactionWorkbookReceipt> {
  const { locale, ...filters } = query.filters;
  const workbook = await attendancePayWorkbook(ctx, filters, locale);
  const { bytes, fileSha256 } = await writeStream(workbook.stream, path);
  return {
    kind: 'attendance', rows: (await workbook.done).rows, bytes, fileSha256, parts: Math.ceil(bytes / partBytes),
    filename: `attendance-payroll-results-${filters.payMonth}`, format: 'xlsx',
  };
}

/** Writes a workbook to the private temporary file and measures it on the way. */
async function writeStream(stream: Readable, path: string): Promise<{ bytes: number; fileSha256: string }> {
  const hash = createHash('sha256');
  let bytes = 0;
  const digest = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(stream, digest, createWriteStream(path, { mode: 0o600 }));
  return { bytes, fileSha256: hash.digest('hex') };
}

export const transactionExportJobHandler: BulkJobHandler = {
  kind: TRANSACTION_EXPORT_KIND,
  mode: 'per-step',
  async prepare(ctx, job) {
    const query = exportJobQuery(job);
    await withTenant(ctx, (tx) => assertExportAccess(tx, { input: query }, job.company_ids, employmentOf(query)));
    return { steps: [], phase: 'exporting' };
  },
  async applyStepTx() {
    throw new Error('The payroll workbook has no import steps.');
  },
  async finalize(ctx, job, unit) {
    const query = exportJobQuery(job);
    const directory = await mkdtemp(join(tmpdir(), 'aihr-transaction-export-'));
    const path = join(directory, 'transactions.xlsx');
    try {
      const receipt = query.kind === 'history' ? await writeHistoryWorkbook(ctx, query, path)
        : query.kind === 'attendance' ? await writeAttendanceWorkbook(ctx, query, path)
        : await readTransactionExport(ctx, query, async (total, rows) => {
        async function* cells() {
          for await (const row of rows) {
            yield query.kind === 'fixed'
              ? fixedCells(row as FixedTransactionViewRow, query.asOf)
              : individualCells(row as IndividualTxnViewRow);
          }
        }
        const { bytes, fileSha256 } = await writeStream(
          transactionXlsxStream(query.kind === 'fixed' ? fixedHeaders : individualHeaders, cells(), total), path);
        return {
          kind: query.kind, employmentId: query.filters.employmentId,
          rows: total, bytes, fileSha256, parts: Math.ceil(bytes / partBytes),
        } satisfies TransactionWorkbookReceipt;
      });
      await withTenant(ctx, async (tx) => {
        await unit.fenceTx(tx);
        await assertExportAccess(tx, { input: query }, job.company_ids, employmentOf(query));
        let part = 0;
        for await (const bytes of createReadStream(path, { highWaterMark: partBytes })) {
          await tx.execute(sql`select app.payroll_transaction_export_store(${job.id}::uuid, ${part++}, ${bytes as Buffer}::bytea)`);
        }
        if (part !== receipt.parts) throw new Error('The payroll workbook file is incomplete.');
      });
      return { result: receipt, counters: { rows: receipt.rows } };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
};

/** One row of the Workbooks list: which export, its state and its times. */
export type TransactionWorkbookItem = {
  id: string; state: BulkJobState; exportKind: string | null; createdAt: Date; finishedAt: Date | null;
};
/** The viewer's own most recent transaction workbooks (at most 25), newest first, keeping those whose every company is
 * in the selected scope. One indexed read of the list's columns only (listBulkJobSummariesTx). The Workbooks page and
 * its "still preparing" poll both read through here, so the poll answers for exactly the rows the page shows.
 * `attendanceScope`: the companies of a file of Attendance Payroll Results, which has its own (board 77cc26d7), asked only when there is one. */
export async function listTransactionWorkbooks(ctx: SessionContext, scopeIds: readonly string[], attendanceScope?: () => Promise<readonly string[]>): Promise<TransactionWorkbookItem[]> {
  // listBulkJobsTx's rows and order (the creator index bulk_job_creator) with only the list's columns: never the
  // captured session, plan, counters or row errors. Read under the viewer's row security like every job read.
  const rows = await withTenant(ctx, (tx) => tx.execute<{
    id: string; state: BulkJobState; company_ids: string[]; input: unknown; result: unknown; created_at: Date | string; finished_at: Date | string | null;
  }>(sql`select id, state, company_ids, input, result, created_at, finished_at from bulk_job
    where tenant_id = ${ctx.tenantId}::uuid and created_by = ${ctx.userId ?? null}::uuid and kind = ${TRANSACTION_EXPORT_KIND}
    order by created_at desc limit 25`));
  // One that failed no longer says what it was for; it is only named as failed, so the companies of either kind list it.
  const kinds = new Map(rows.map((row) => [row.id, workbookKind(row)]));
  const attendanceIds = attendanceScope && rows.some((row) => (kinds.get(row.id) ?? 'attendance') === 'attendance') ? await attendanceScope() : [];
  const listed = (kind: unknown, id: string) => (kind !== 'attendance' && scopeIds.includes(id)) || ((kind ?? 'attendance') === 'attendance' && attendanceIds.includes(id));
  return rows
    .filter((row) => row.company_ids.length > 0 && row.company_ids.every((id) => listed(kinds.get(row.id), id)))
    .map((row) => {
      const exportKind = kinds.get(row.id);
      return {
        id: row.id, state: row.state, exportKind: typeof exportKind === 'string' ? exportKind : null,
        createdAt: new Date(row.created_at), finishedAt: row.finished_at === null ? null : new Date(row.finished_at),
      };
    });
}
/** Whether any workbook the list shows is still being prepared (the page's poll; no page render). */
export async function transactionWorkbooksPreparing(ctx: SessionContext, scopeIds: readonly string[], attendanceScope?: () => Promise<readonly string[]>): Promise<boolean> {
  return (await listTransactionWorkbooks(ctx, scopeIds, attendanceScope)).some((item) => bulkJobActive(item.state));
}
export function readTransactionExportJob(ctx: SessionContext, id: string) {
  return withTenant(ctx, async (tx) => {
    const job = await bulkJobTx(tx, id, { kind: TRANSACTION_EXPORT_KIND });
    await assertExportAccess(tx, job, job.company_ids,
      job.state === 'completed' ? transactionWorkbookReceipt(job.result).employmentId : undefined);
    return job;
  });
}

export function transactionWorkbookReceipt(result: unknown): TransactionWorkbookReceipt {
  const receipt = result as TransactionWorkbookReceipt | null;
  if (!receipt || (receipt.kind !== 'fixed' && receipt.kind !== 'individual' && receipt.kind !== 'history' && receipt.kind !== 'attendance') ||
      ((receipt.kind === 'history' || receipt.kind === 'attendance') && !/^[a-z0-9-]{1,80}$/.test(receipt.filename ?? '')) ||
      (receipt.format !== undefined && receipt.format !== 'xlsx') ||
      !Number.isSafeInteger(receipt.bytes) || receipt.bytes < 1 || !Number.isSafeInteger(receipt.parts) ||
      receipt.parts !== Math.ceil(receipt.bytes / partBytes) || !/^[a-f0-9]{64}$/.test(receipt.fileSha256)) {
    throw new BulkJobError('Workbook unavailable.', 404);
  }
  return receipt;
}

/** The download's name and type. a74c4ba8: a History workbook is a genuine `.xlsx`; one written before that (no
 *  `format` on its receipt) is the SpreadsheetML `.xls` it was stored as, and keeps that name and type. */
export function transactionWorkbookFile(receipt: TransactionWorkbookReceipt): { name: string; contentType: string } {
  if (receipt.kind === 'history') {
    return receipt.format === 'xlsx'
      ? { name: `${receipt.filename}.xlsx`, contentType: XLSX_CONTENT_TYPE }
      : { name: `${receipt.filename}.xls`, contentType: 'application/vnd.ms-excel; charset=utf-8' };
  }
  if (receipt.kind === 'attendance') return { name: `${receipt.filename}.xlsx`, contentType: XLSX_CONTENT_TYPE };
  return { name: `${receipt.kind}-transactions.xlsx`, contentType: XLSX_CONTENT_TYPE };
}

export async function readTransactionWorkbookPart(ctx: SessionContext, id: string, part: number) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ content: Buffer | null }>(sql`
      select app.payroll_transaction_export_read(${id}::uuid, ${part}) as content
    `);
    if (!row?.content) throw new BulkJobError('Workbook unavailable.', 404);
    return row.content;
  });
}
