/**
 * Board 383bf151 — Attendance › Attendance Breakdown › Export to Excel.
 *
 * Two choices, one file layout (core/attendance-breakdown-sheet.ts): a "Daily" sheet (one row per employee per day) and a
 * "Period results" sheet (attendance allowance, absence deduction and Attendance Formula results).
 *   · Selected employee — built in the request (one employee, at most ATTENDANCE_RANGE_MAX_DAYS days) and downloaded at
 *     once (app/attendance/breakdown/export/route.ts).
 *   · All employees — a background job in the export lane, modelled on the payroll transaction and personnel exports:
 *     the population is everyone whose company is in the caller's selected scope and who was employed on at least one day
 *     of the range (Q4), listed once; each chunk of employees is read in its own short read-only transaction through the
 *     same Attendance range owner and the same projection the screen uses (core/attendance-breakdown-read.ts); the file
 *     streams to a private temporary file and is stored in 256 KiB parts through app.attendance_breakdown_export_store,
 *     at most PARTS_PER_TRANSACTION parts per short fenced transaction; it is readable only once the job completes.
 *
 * Who: the job reads under the requester's captured session, so row security is theirs. Every company of the job must
 * still be one the requester administers (the screen's own door: role-covered companies of an HR or super administrator,
 * read once through core/read.ts allowedCompanies) when it is queued, when it starts and when the file is stored; the
 * download route opens the same door (scopedAdmin) and refuses a file with a company outside it. Ringgit amounts: the
 * payroll set (app.payroll_admin_company_ids(), once per statement) is captured once before any figure is read, and a
 * chunk shows a company's amounts only where its live check AND that captured set agree; the receipt names exactly the
 * companies whose amounts the file carries, and the download refuses once any of them leaves the requester's payroll set
 * (migration 10170). Only the requester can download, for one day.
 */
import 'server-only';

import {createHash} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Transform, type Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {sql} from 'drizzle-orm';
import {createTranslator} from 'next-intl';
import {z} from 'zod';
import {withTenant, type SessionContext, type Tx} from '../db/client';
import {bulkJobActive, type BulkJobState} from '../lib/bulk-job';
import {isCalendarDate} from '../lib/calendar-date';
import {workbookXlsxStream, type TransactionCell} from '../lib/transaction-xlsx-stream';
import {defaultLocale, isLocale} from '../i18n/config';
import {messagesForLocale} from '../i18n/catalogs';
import {bulkJobTx, BulkJobError, enqueueBulkJobTx} from './bulk-job';
import {BulkJobAuthorityLost, type BulkJobHandler} from './bulk-job-worker';
import {withAttendanceTenant} from './module-gate';
import {allowedCompanies} from './read';
import {isRoleCovered} from './admin-company-scope';
import {ATTENDANCE_RANGE_MAX_DAYS, attendanceForEmploymentsRange, type AttendanceStatus} from '../packs/attendance/service';
import {assembleAttendanceBreakdown, readAttendanceBreakdownFactsTx, shownAmountCompanies, type BreakdownPeriod} from './attendance-breakdown-read';
import {breakdownDailyCells, breakdownDailyHeaders, breakdownPeriodCells, breakdownPeriodHeaders, type BreakdownText} from './attendance-breakdown-sheet';

export const ATTENDANCE_BREAKDOWN_EXPORT_KIND = 'attendance_breakdown_export';
export const ATTENDANCE_BREAKDOWN_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const partBytes = 256 * 1024;
/** Parts stored per short transaction (2 MiB). */
export const PARTS_PER_TRANSACTION = 8;
/** Excel's rows per sheet below the heading row; the Daily sheet must fit on one sheet. */
export const ATTENDANCE_BREAKDOWN_MAX_ROWS = 1_048_575;
/** Employee-days read per chunk (one short read-only transaction each), never more than 200 employees. */
const CHUNK_DAYS = 20_000;
const MAX_CHUNK_EMPLOYEES = 200;

const calendarDate = z.string().refine(isCalendarDate);
const exportInput = z.object({from: calendarDate, to: calendarDate, locale: z.string().min(2).max(16)}).strict();
export type AttendanceBreakdownExportInput = z.infer<typeof exportInput>;

/** The plain reasons a prepared file can fail with, stored on the job in English. */
export const ATTENDANCE_BREAKDOWN_EXPORT_FAILURE = {
  empty: 'No employees were employed in these companies during the chosen dates.',
  tooLarge: 'The file would have more rows than Excel allows. Choose fewer days.',
  range: 'Choose a valid date range of at most ' + ATTENDANCE_RANGE_MAX_DAYS + ' days.',
} as const;
export class AttendanceBreakdownExportRefused extends Error {}

/** Inclusive calendar days in [from, to], or 0 when the range is not a valid one the screen would accept. */
export function rangeDays(from: string, to: string): number {
  if (!isCalendarDate(from) || !isCalendarDate(to) || from > to) return 0;
  const days = Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000) + 1;
  return days > ATTENDANCE_RANGE_MAX_DAYS ? 0 : days;
}

/**
 * Every company of the job must still be one the requester administers: the Attendance Breakdown screen's own door
 * (an HR or super administrator, over the role-covered companies of lib/scope.ts adminCompanyContextForPage). On a
 * request path the companies ARE that door's scope (the action and the download route take them from scopedAdmin), so
 * only the role and the live principal are checked here; the worker, which has no request, passes `covered`, read
 * once per step by adminCompanies below. Never a per-company call.
 */
async function assertCompanyAccess(tx: Tx, ctx: SessionContext, companyIds: readonly string[], covered?: ReadonlySet<string>) {
  if (!companyIds.length) throw new BulkJobAuthorityLost();
  const admin = (ctx.grants ?? (ctx.roles ?? []).map((role) => ({role, companyId: null as string | null})))
    .some((grant) => grant.role === 'hr_admin' || grant.role === 'super_admin');
  if (!admin) throw new BulkJobAuthorityLost();
  const [current] = await tx.execute<{ok: boolean}>(sql`select app.principal_snapshot_current() as ok`);
  if (current?.ok !== true) throw new BulkJobAuthorityLost();
  if (covered && companyIds.some((id) => !covered.has(id))) throw new BulkJobAuthorityLost();
}
/** The requester's role-covered companies (core/read.ts allowedCompanies: one set-based read in its own transaction). */
async function adminCompanies(ctx: SessionContext): Promise<ReadonlySet<string>> {
  return new Set((await allowedCompanies(ctx)).filter(isRoleCovered).map((company) => company.id));
}

/**
 * Q4: everyone whose company is one of `companyIds` and who was employed on at least one day of [from, to], leavers
 * included, in Employee ID order. One read under the caller's row security.
 */
export async function attendanceBreakdownPopulationTx(tx: Tx, companyIds: readonly string[], from: string, to: string) {
  if (!companyIds.length) return [] as {id: string; companyId: string}[];
  const rows = await tx.execute<{id: string; company_id: string}>(sql`
    select e.id, e.company_id from employment e
    where e.company_id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify([...new Set(companyIds)])}::jsonb))
      and e.hired_on <= ${to}::date and (e.terminated_on is null or e.terminated_on >= ${from}::date)
    order by e.employee_code nulls last, e.id`);
  return rows.map((row) => ({id: row.id, companyId: row.company_id}));
}

export function enqueueAttendanceBreakdownExport(ctx: SessionContext, request: {from: string; to: string; locale: string; companyIds: readonly string[]}) {
  const input = exportInput.parse({from: request.from, to: request.to, locale: isLocale(request.locale) ? request.locale : defaultLocale});
  const days = rangeDays(input.from, input.to);
  if (!days) throw new AttendanceBreakdownExportRefused(ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.range);
  const companyIds = [...new Set(request.companyIds)];
  return withTenant(ctx, async (tx) => {
    await assertCompanyAccess(tx, ctx, companyIds);
    const population = await attendanceBreakdownPopulationTx(tx, companyIds, input.from, input.to);
    if (!population.length) throw new AttendanceBreakdownExportRefused(ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.empty);
    if (population.length * days > ATTENDANCE_BREAKDOWN_MAX_ROWS) throw new AttendanceBreakdownExportRefused(ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.tooLarge);
    return enqueueBulkJobTx(tx, ctx, {kind: ATTENDANCE_BREAKDOWN_EXPORT_KIND, companyIds, input});
  });
}

/** The sheet's words in the requester's language (the worker has no request to resolve them from). */
const translators = new Map<string, Promise<{t: BreakdownText; status: (s: AttendanceStatus) => string}>>();
export function attendanceBreakdownWords(locale: string) {
  const chosen = isLocale(locale) ? locale : defaultLocale;
  let found = translators.get(chosen);
  if (!found) {
    found = messagesForLocale(chosen).then((messages) => {
      const tr = createTranslator({locale: chosen, messages: messages as never, namespace: 'attendance' as never}) as unknown as
        (key: string, values?: Record<string, string | number>) => string;
      return {t: (key: string, values?: Record<string, string | number>) => tr('breakdownReview.' + key, values), status: statusWords(tr)};
    });
    translators.set(chosen, found);
    found.catch(() => translators.delete(chosen));
  }
  return found;
}
/** The screen's own Status words (attendance.status*). */
export function statusWords(tr: (key: string) => string) {
  const words: Record<AttendanceStatus, string> = {
    present: tr('statusPresent'), absent: tr('statusAbsent'), exempt: tr('statusExempt'), rest: tr('statusRest'),
    off: tr('statusOff'), ph: tr('statusPh'), on_leave: tr('statusOnLeave'),
  };
  return (s: AttendanceStatus) => words[s];
}

export type AttendanceBreakdownWorkbook = {stream: Readable; done: Promise<{rows: number; employees: number; amountCompanyIds: string[]}>};

/**
 * One workbook for `employmentIds` over [from, to]. The Daily sheet streams chunk by chunk; the Period results sheet is
 * written after it from the periods those same chunks returned, so each employee's figures are read exactly once.
 * `amountCap` (the background export's captured payroll set) caps every chunk's live payroll check; `done` reports the
 * companies whose amounts actually appear in the file.
 */
export function attendanceBreakdownWorkbook(
  ctx: SessionContext, employmentIds: readonly string[], from: string, to: string,
  words: {t: BreakdownText; status: (s: AttendanceStatus) => string}, amountCap?: ReadonlySet<string>,
): AttendanceBreakdownWorkbook {
  const days = rangeDays(from, to);
  if (!days) throw new AttendanceBreakdownExportRefused(ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.range);
  if (employmentIds.length * days > ATTENDANCE_BREAKDOWN_MAX_ROWS) throw new AttendanceBreakdownExportRefused(ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.tooLarge);
  const chunk = Math.max(1, Math.min(MAX_CHUNK_EMPLOYEES, Math.floor(CHUNK_DAYS / days)));
  const periods: BreakdownPeriod[] = [];
  const shown = new Set<string>();
  let rows = 0, finish: (v: {rows: number; employees: number; amountCompanyIds: string[]}) => void = () => {}, fail: (e: unknown) => void = () => {};
  const done = new Promise<{rows: number; employees: number; amountCompanyIds: string[]}>((resolve, reject) => { finish = resolve; fail = reject; });
  // A failed read also fails the stream, which is what the caller awaits; this only keeps the rejection handled.
  done.catch(() => {});
  async function* daily(): AsyncGenerator<TransactionCell[]> {
    try {
      for (let offset = 0; offset < employmentIds.length; offset += chunk) {
        const slice = employmentIds.slice(offset, offset + chunk);
        const byEmployment = await attendanceForEmploymentsRange(ctx, [...slice], from, to);
        const facts = await withAttendanceTenant(ctx, (tx) => readAttendanceBreakdownFactsTx(tx, byEmployment, from, to, amountCap), {readOnlySnapshot: true});
        // Keep the population's order, not the map's.
        const ordered = new Map(slice.filter((id) => byEmployment.has(id)).map((id) => [id, byEmployment.get(id)!]));
        const projection = assembleAttendanceBreakdown(ordered, facts, from, to);
        for (const company of shownAmountCompanies(projection, facts.companyOf)) shown.add(company);
        periods.push(...projection.periods);
        for (const day of projection.days) {
          rows++;
          yield breakdownDailyCells(day, words.t, words.status(day.status));
        }
      }
    } catch (error) {
      fail(error);
      throw error;
    }
  }
  async function* periodRows(): AsyncGenerator<TransactionCell[]> {
    for (const p of periods) yield breakdownPeriodCells(p, words.t);
    finish({rows, employees: employmentIds.length, amountCompanyIds: [...shown].sort()});
  }
  const stream = workbookXlsxStream([
    {name: words.t('sheetDaily'), headers: breakdownDailyHeaders(words.t), rows: daily()},
    {name: words.t('sheetPeriods'), headers: breakdownPeriodHeaders(words.t), rows: periodRows()},
  ]);
  return {stream, done};
}

type AttendanceBreakdownReceipt = {
  rows: number; employees: number; bytes: number; fileSha256: string; parts: number; filename: string;
  /** Companies whose ringgit amounts the file carries; the download refuses once payroll rights to any of them end. */
  amountCompanyIds: string[];
};

function jobInput(job: {input: unknown}): AttendanceBreakdownExportInput {
  return exportInput.parse(job.input);
}

export const attendanceBreakdownExportJobHandler: BulkJobHandler = {
  kind: ATTENDANCE_BREAKDOWN_EXPORT_KIND,
  mode: 'per-step',
  async prepare(ctx, job) {
    jobInput(job);
    const covered = await adminCompanies(ctx);
    await withTenant(ctx, (tx) => assertCompanyAccess(tx, ctx, job.company_ids, covered));
    return {steps: [], phase: 'exporting'};
  },
  async applyStepTx() {
    throw new Error('The attendance breakdown export has no import steps.');
  },
  async finalize(ctx, job, unit) {
    const input = jobInput(job);
    const directory = await mkdtemp(join(tmpdir(), 'aihr-attendance-breakdown-'));
    const path = join(directory, 'attendance-breakdown.xlsx');
    try {
      const covered = await adminCompanies(ctx);
      // The payroll set captured once, before any figure is read: it caps every chunk (attendanceBreakdownWorkbook).
      const {population, amountCompanyIds: captured} = await withTenant(ctx, async (tx) => {
        await assertCompanyAccess(tx, ctx, job.company_ids, covered);
        const found = await attendanceBreakdownPopulationTx(tx, job.company_ids, input.from, input.to);
        const companies = [...new Set(found.map((e) => e.companyId))];
        const rights = companies.length ? await tx.execute<{id: string; visible: boolean}>(sql`
          select c.id::text as id, c.id::uuid = any((select app.payroll_admin_company_ids())::uuid[]) as visible
          from jsonb_array_elements_text(${JSON.stringify(companies)}::jsonb) c(id)`) : [];
        return {population: found, amountCompanyIds: rights.filter((r) => r.visible === true).map((r) => r.id).sort()};
      }, {readOnlySnapshot: true});
      if (!population.length) throw new AttendanceBreakdownExportRefused(ATTENDANCE_BREAKDOWN_EXPORT_FAILURE.empty);
      const words = await attendanceBreakdownWords(input.locale);
      const workbook = attendanceBreakdownWorkbook(ctx, population.map((e) => e.id), input.from, input.to, words, new Set(captured));
      const hash = createHash('sha256');
      let bytes = 0;
      const digest = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(workbook.stream, digest, createWriteStream(path, {mode: 0o600}));
      const counted = await workbook.done;
      const receipt: AttendanceBreakdownReceipt = {
        rows: counted.rows, employees: counted.employees, bytes, fileSha256: hash.digest('hex'), parts: Math.ceil(bytes / partBytes),
        // Exactly the companies whose amounts the file carries (always within the captured set).
        filename: `attendance-breakdown-${input.from}-${input.to}`, amountCompanyIds: counted.amountCompanyIds.filter((id) => captured.includes(id)),
      };
      // Stored in short transactions of at most PARTS_PER_TRANSACTION parts (2 MiB), each fenced on the job's lease and
      // re-checking the company gate (ADR 2026-11-10 bounded transactions). Part 0 clears any earlier attempt's parts.
      // The file stays unreadable until the kernel completes the job: the read definer serves only a completed job.
      const store = async (batch: Buffer[], first: number) => withTenant(ctx, async (tx) => {
        await unit.fenceTx(tx);
        await assertCompanyAccess(tx, ctx, job.company_ids, covered);
        for (const [i, bytes] of batch.entries()) {
          await tx.execute(sql`select app.attendance_breakdown_export_store(${job.id}::uuid, ${first + i}, ${bytes}::bytea)`);
        }
      });
      let part = 0, batch: Buffer[] = [];
      for await (const chunk of createReadStream(path, {highWaterMark: partBytes})) {
        batch.push(chunk as Buffer);
        if (batch.length === PARTS_PER_TRANSACTION) { await store(batch, part); part += batch.length; batch = []; }
      }
      if (batch.length) { await store(batch, part); part += batch.length; }
      if (part !== receipt.parts) throw new Error('The attendance breakdown file is incomplete.');
      return {result: receipt, counters: {rows: receipt.rows}};
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  },
};

/** One row of the screen's "Prepared files" list. */
export type AttendanceBreakdownExportItem = {
  id: string; state: BulkJobState; from: string | null; to: string | null; rows: number | null; reason: string | null; createdAt: Date; finishedAt: Date | null;
};
/** The viewer's own most recent breakdown files (at most 10), newest first, whose every company is still in the
 * selected scope. One indexed read of the list's columns only (the creator index), under the viewer's row security. */
export async function listAttendanceBreakdownExports(ctx: SessionContext, scopeIds: readonly string[]): Promise<AttendanceBreakdownExportItem[]> {
  const rows = await withTenant(ctx, (tx) => tx.execute<{
    id: string; state: BulkJobState; company_ids: string[]; input: unknown; result: unknown; error: string | null; created_at: Date | string; finished_at: Date | string | null;
  }>(sql`select id, state, company_ids, input, result, error, created_at, finished_at from bulk_job
    where tenant_id = ${ctx.tenantId}::uuid and created_by = ${ctx.userId ?? null}::uuid and kind = ${ATTENDANCE_BREAKDOWN_EXPORT_KIND}
    order by created_at desc limit 10`), {readOnlySnapshot: true});
  const allowed = new Set(scopeIds);
  return rows.filter((row) => row.company_ids.length > 0 && row.company_ids.every((id) => allowed.has(id))).map((row) => {
    const input = row.input as {from?: unknown; to?: unknown} | null;
    const count = (row.result as {rows?: unknown} | null)?.rows;
    return {
      id: row.id, state: row.state, from: typeof input?.from === 'string' ? input.from : null, to: typeof input?.to === 'string' ? input.to : null,
      rows: typeof count === 'number' ? count : null, reason: row.state === 'failed' ? row.error : null,
      createdAt: new Date(row.created_at), finishedAt: row.finished_at === null ? null : new Date(row.finished_at),
    };
  });
}
export const attendanceBreakdownExportsPreparing = (items: readonly AttendanceBreakdownExportItem[]) => items.some((item) => bulkJobActive(item.state));

export function readAttendanceBreakdownExportJob(ctx: SessionContext, id: string) {
  return withTenant(ctx, async (tx) => {
    const job = await bulkJobTx(tx, id, {kind: ATTENDANCE_BREAKDOWN_EXPORT_KIND});
    if (job.created_by !== ctx.userId) throw new BulkJobError('Export unavailable.', 404);
    await assertCompanyAccess(tx, ctx, job.company_ids);
    return job;
  });
}

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function attendanceBreakdownExportReceipt(result: unknown): AttendanceBreakdownReceipt {
  const r = result as AttendanceBreakdownReceipt | null;
  if (!r || !/^attendance-breakdown-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}$/.test(r.filename ?? '') ||
      !Number.isSafeInteger(r.rows) || r.rows < 1 || !Number.isSafeInteger(r.bytes) || r.bytes < 1 ||
      !Number.isSafeInteger(r.parts) || r.parts !== Math.ceil(r.bytes / partBytes) || !/^[a-f0-9]{64}$/.test(r.fileSha256) ||
      !Array.isArray(r.amountCompanyIds) || r.amountCompanyIds.some((id) => typeof id !== 'string' || !uuidRe.test(id))) {
    throw new BulkJobError('Export unavailable.', 404);
  }
  return r;
}

export async function readAttendanceBreakdownExportPart(ctx: SessionContext, id: string, part: number) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{content: Buffer | null}>(sql`select app.attendance_breakdown_export_read(${id}::uuid, ${part}) as content`);
    if (!row?.content) throw new BulkJobError('Export unavailable.', 404);
    return row.content;
  });
}
