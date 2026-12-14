/**
 * Board a8305c22 — Security Center > Search Error ID: the tenant's group administrators read error records and add
 * investigation notes. Every read and write goes through the 9150 definers, which check group administration and the
 * tenant again; the original record never changes (only its status, and notes are append-only).
 */
import {sql} from 'drizzle-orm';
import {withTenant, type SessionContext} from '../db/client';
import {isGroupAdmin} from '../lib/authz-model';
import {cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery, type KeysetRead} from '../lib/pagination';
import {ERROR_KINDS, ERROR_STATUSES, digestFingerprint, digestHash, deriveErrorId, type ErrorKind, type ErrorSource, type ErrorStatus} from './error-record';

export class ErrorRecordAccessError extends Error {
  constructor() {super('forbidden'); this.name = 'ErrorRecordAccessError';}
}

/** Only a group administrator (the people who manage Password Policy) may open Search Error ID. */
export function canSearchErrorRecords(session: SessionContext): boolean {
  return Boolean(session.userId) && isGroupAdmin(session) && !session.agent;
}
function assertReader(session: SessionContext): void {
  if (!canSearchErrorRecords(session)) throw new ErrorRecordAccessError();
}

export type ErrorRecordFilters = {
  /** A normalised Error ID or legacy reference (lib/error-id.ts normalizeErrorSearch). */
  search?: string;
  from?: Date;
  /** Exclusive upper bound. */
  to?: Date;
  module?: string;
  route?: string;
  kind?: ErrorKind;
  status?: ErrorStatus;
  companyId?: string;
  user?: string;
  employee?: string;
  /** List order: newest first (default) or oldest first. */
  order?: 'newest' | 'oldest';
};

export type ErrorRecordRow = {
  id: string; errorId: string; legacyRef: string | null; occurredAt: Date; lastSeenAt: Date; occurrences: number; module: string;
  routeShape: string; actionName: string | null; source: ErrorSource; kind: ErrorKind; reasonCode: string | null; status: ErrorStatus;
  companyName: string | null; userName: string | null; userEmail: string | null; employeeName: string | null; employeeCode: string | null;
};
export type ErrorRecordDetail = ErrorRecordRow & {statusChangedAt: Date | null; statusChangedByName: string | null; roleSnapshot: string[]; appVersion: string | null};
export type ErrorRecordNote = {id: string; noteKind: 'note' | 'resolution' | 'status'; fromStatus: ErrorStatus | null; toStatus: ErrorStatus | null;
  body: string | null; actorName: string | null; actorEmail: string | null; at: Date};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: string | undefined, max: number) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : null;
};
/** Filters as the definer parameters. ILIKE wildcards in typed text match literally. */
// Dates go as ISO text: the driver does not serialise a Date parameter (run 49273161528 failed on the date filter).
function params(f: ErrorRecordFilters) {
  const literal = (value: string | null) => value?.replace(/[\\%_]/g, m => `\\${m}`) ?? null;
  return sql`${f.search ?? null}::text, ${f.from?.toISOString() ?? null}::timestamptz, ${f.to?.toISOString() ?? null}::timestamptz,
    ${f.module && /^[a-z][a-z0-9-]{0,39}$/.test(f.module) ? f.module : null}::text,
    ${literal(text(f.route, 200))}::text,
    ${f.kind && (ERROR_KINDS as readonly string[]).includes(f.kind) ? f.kind : null}::text,
    ${f.status && (ERROR_STATUSES as readonly string[]).includes(f.status) ? f.status : null}::text,
    ${f.companyId && UUID.test(f.companyId) ? f.companyId : null}::uuid,
    ${literal(text(f.user, 100))}::text, ${literal(text(f.employee, 100))}::text`;
}

type RawRow = Record<string, unknown>;
const toRow = (r: RawRow): ErrorRecordRow => ({
  id: String(r.id), errorId: String(r.error_id), legacyRef: (r.legacy_ref as string | null) ?? null, occurredAt: new Date(r.occurred_at as string),
  lastSeenAt: new Date(r.last_seen_at as string), occurrences: Number(r.occurrences), module: String(r.module), routeShape: String(r.route_shape),
  actionName: (r.action_name as string | null) ?? null, source: r.source as ErrorSource, kind: r.kind as ErrorKind,
  reasonCode: (r.reason_code as string | null) ?? null, status: r.status as ErrorStatus, companyName: (r.company_name as string | null) ?? null,
  userName: (r.user_name as string | null) ?? null, userEmail: (r.user_email as string | null) ?? null,
  employeeName: (r.employee_name as string | null) ?? null, employeeCode: (r.employee_code as string | null) ?? null,
});

/** One keyset page (newest first) with a capped count: two statements in one transaction. */
export async function searchErrorRecords(session: SessionContext, f: ErrorRecordFilters,
  q: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'>): Promise<{rows: ErrorRecordRow[]} & KeysetRead> {
  assertReader(session);
  if (!Number.isSafeInteger(q.limit) || q.limit < 1 || q.limit > 200) throw new RangeError('Invalid error record page');
  return withTenant(session, async tx => {
    const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
      // The definer reads newest first, or oldest first when "backwards"; an oldest-first list swaps the two, and
      // keysetSlice puts a Previous or Last read back in the list's order either way.
      const stepBack = cursor.before !== undefined || Boolean(cursor.last);
      const backwards = f.order === 'oldest' ? !stepBack : stepBack;
      const anchor = cursor.after ?? cursor.before ?? null;
      return Array.from(await tx.execute<RawRow>(sql`select * from app.error_record_page(${params(f)}, ${anchor}::uuid, ${backwards}, ${keysetReadLimit(q)}::integer)`));
    };
    const cursor = {after: q.after, before: q.before, last: q.last};
    let fetched = await read(cursor), anchorFound = true;
    if (fetched.length === 0 && (q.after || q.before)) {
      anchorFound = false;
      fetched = await read({last: false});
    }
    const page = keysetSlice(fetched.map(toRow), {...(anchorFound ? cursor : {last: false}), limit: q.limit}, anchorFound);
    const cap = listCountCap(q.size);
    const [{n}] = Array.from(await tx.execute<{n: number}>(sql`select app.error_record_count(${params(f)}, ${q.exactCount ? null : cap}::integer) as n`));
    return {rows: page.rows, total: cappedTotal(Number(n), cap, q.exactCount), hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound};
  }, {readOnlySnapshot: true});
}

/** The modules that have records (Module filter). */
export async function errorRecordModules(session: SessionContext): Promise<string[]> {
  assertReader(session);
  return withTenant(session, async tx => Array.from(await tx.execute<{module: string}>(sql`select module from app.error_record_modules()`)).map(r => r.module),
    {readOnlySnapshot: true});
}

/** One record by its row id or its Error ID / legacy reference, with its notes oldest first; null when not the tenant's. */
export async function readErrorRecord(session: SessionContext, key: {id?: string; search?: string}): Promise<{record: ErrorRecordDetail; notes: ErrorRecordNote[]} | null> {
  assertReader(session);
  const id = key.id && UUID.test(key.id) ? key.id : null;
  const search = key.search ?? null;
  if (!id && !search) return Promise.resolve(null);
  return withTenant(session, async tx => {
    const [r] = Array.from(await tx.execute<RawRow>(sql`select * from app.error_record_detail(${id}::uuid, ${search}::text)`));
    if (!r) return null;
    const record: ErrorRecordDetail = {...toRow(r), statusChangedAt: r.status_changed_at ? new Date(r.status_changed_at as string) : null,
      statusChangedByName: (r.status_changed_by_name as string | null) ?? null, roleSnapshot: (r.role_snapshot as string[] | null) ?? [],
      appVersion: (r.app_version as string | null) ?? null};
    const notes = Array.from(await tx.execute<RawRow>(sql`select * from app.error_record_notes(${record.id}::uuid)`)).map((n): ErrorRecordNote => ({
      id: String(n.id), noteKind: n.note_kind as ErrorRecordNote['noteKind'], fromStatus: (n.from_status as ErrorStatus | null) ?? null,
      toStatus: (n.to_status as ErrorStatus | null) ?? null, body: (n.body as string | null) ?? null, actorName: (n.actor_name as string | null) ?? null,
      actorEmail: (n.actor_email as string | null) ?? null, at: new Date(n.at as string)}));
    return {record, notes};
  }, {readOnlySnapshot: true});
}

export type ErrorReview = {id: string; status?: ErrorStatus; noteKind?: 'note' | 'resolution'; body?: string};
export class ErrorReviewInvalid extends Error {
  constructor() {super('invalid'); this.name = 'ErrorReviewInvalid';}
}

/** Adds a note or resolution remark and/or changes the status. False when the record is not the tenant's. */
export async function reviewErrorRecord(session: SessionContext, review: ErrorReview): Promise<boolean> {
  assertReader(session);
  const body = review.body?.trim() ? review.body.trim() : undefined;
  const status = review.status && (ERROR_STATUSES as readonly string[]).includes(review.status) ? review.status : undefined;
  if (!UUID.test(review.id) || (review.status && !status) || (body && body.length > 2000) || (!status && !body)) throw new ErrorReviewInvalid();
  const noteKind = body ? (review.noteKind === 'resolution' ? 'resolution' : 'note') : null;
  return withTenant(session, async tx => {
    const [row] = Array.from(await tx.execute<{ok: boolean}>(sql`select app.error_record_review(${review.id}::uuid, ${status ?? null}::text,
      ${noteKind}::text, ${body ?? null}::text) as ok`));
    return row?.ok === true;
  });
}

/**
 * The Error ID of the person's own page error, for the error screen: the stored record when it exists, otherwise the ID
 * derived the same way the server hook derived it (it may not have been saved). Never another account's record.
 */
export async function ownErrorIdForDigest(session: SessionContext | null, digest: string): Promise<string> {
  if (session?.userId && !session.agent) {
    try {
      const found = await withTenant(session, async tx => {
        const [row] = Array.from(await tx.execute<{id: string | null}>(sql`select app.error_record_own_id(${digestHash(digest)}::text) as id`));
        return row?.id ?? null;
      }, {readOnlySnapshot: true});
      if (found) return found;
    } catch {/* Fall back to the derived ID below. */}
  }
  return deriveErrorId(digestFingerprint(session?.tenantId, session?.userId, digest));
}
