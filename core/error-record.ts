/**
 * Board a8305c22 — ONE ERROR ID FOR EVERY UNEXPECTED FAILURE, and the record behind it (migration 9090, ADR 2026-12-14
 * error records, which extends ADR-0146 to the web app).
 *
 * issueErrorId() is synchronous and cheap: it derives the Error ID from what failed (source, kind, reason, route shape,
 * action, the account and, for a page error, the framework's digest) and the minute, writes one closed log line, and
 * schedules the record. The write is best-effort, detached from the request, in its own short tenant transaction
 * (app.error_record_capture): it never delays, fails or replaces the person's original error. It is bounded per
 * process (a few writes in flight, a per-tenant budget per minute) and a repeat of the same ID within a few seconds is
 * only counted, so a storm of identical failures writes one row. With the database down the ID is still shown and
 * logged; the record may be missing.
 *
 * Closed values only, never the error's message, stack, cause, SQL or parameters: those can carry passwords, tokens,
 * salaries, bank or identity numbers (ADR-0146 rejects recursive redaction). The message the person saw is rebuilt
 * from kind and reason through messages/*.json; explanations come from the reviewed catalogue
 * (lib/error-explanations.ts).
 *
 * Readers and the review command are for the tenant's group administrators only (Security Center > Search Error ID);
 * the database definers check it again.
 */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {SessionContext} from '../db/client';
import {formatErrorId} from '../lib/error-id';
import {currentErrorContext, type ErrorRequestContext} from '../lib/error-record-context';
import type {DatabaseErrorKind} from '../lib/database-error-token';

export const ERROR_SOURCES = ['page', 'action', 'api', 'job', 'mobile'] as const;
export type ErrorSource = (typeof ERROR_SOURCES)[number];
export const ERROR_KINDS = ['system', 'permission', 'duplicate', 'linked', 'invalidValue', 'rule', 'nricDuplicate', 'busy',
  'job_failed', 'timeout', 'unexpected'] as const satisfies readonly (DatabaseErrorKind | 'job_failed' | 'timeout' | 'unexpected')[];
export type ErrorKind = (typeof ERROR_KINDS)[number];
export const ERROR_STATUSES = ['new', 'investigating', 'resolved', 'not_fault'] as const;
export type ErrorStatus = (typeof ERROR_STATUSES)[number];

export type ErrorIssue = {
  kind: ErrorKind;
  /** Where it failed; defaults to the request's own kind (page, action, api) or mobile for /api/mobile. */
  source?: ErrorSource;
  /** The two-letter database reason code (lib/database-error-token.ts DATABASE_ERROR_REASONS), when known. */
  reason?: string;
  /** The framework's digest of a page error (instrumentation.ts), so the error screen can find its own ID. */
  digest?: string;
  /** A reference already shown in an older format (DB-…, or a mobile support UUID): searchable as well. A function
   *  builds it from this ID's legacy hex, so a database reference and its Error ID stay one pair. */
  legacyRef?: string | ((legacyHex: string) => string);
  /** Overrides for work outside an HTTP request. */
  context?: ErrorRequestContext;
  /** False when the caller writes its own log line carrying the Error ID (lib/public-error.ts). */
  log?: boolean;
};

const hex = (text: string) => createHash('sha256').update(text).digest('hex');
const MINUTE_MS = 60_000;

/** A route shape that satisfies the stored check (no query, ids replaced, at most 200 characters). */
export function storedRoute(route: string | undefined): string {
  const clean = (route ?? '/').split(/[?#]/, 1)[0].replace(/[^A-Za-z0-9/_.\[\]-]/g, '').slice(0, 200);
  return clean.startsWith('/') ? clean : '/' + clean.slice(0, 199);
}

/** The module a route belongs to: the area under /admin, the mobile API, or the first path segment. */
export function moduleOfRoute(route: string): string {
  const segments = route.split('/').filter(segment => segment && !segment.startsWith('['));
  let name = segments[0] ?? 'home';
  if (name === 'admin' && segments[1]) name = segments[1];
  else if (name === 'api') name = segments[1] === 'mobile' ? 'mobile' : segments[1] ?? 'api';
  const lowered = name.toLowerCase();
  return /^[a-z][a-z0-9-]{0,39}$/.test(lowered) ? lowered : 'other';
}

/** An action name as stored (file#export from the build manifest), or undefined when it does not fit. */
export function storedAction(action: string | undefined): string | undefined {
  return action && /^[A-Za-z0-9/_.\[\]#:()-]{1,200}$/.test(action) ? action : undefined;
}

const sourceOf = (issue: ErrorIssue, context: ErrorRequestContext | undefined): ErrorSource => {
  if (issue.source) return issue.source;
  if (context?.source === 'job') return 'job';
  if (context?.route.startsWith('/api/mobile')) return 'mobile';
  if (context?.kind === 'action') return 'action';
  if (context?.kind === 'api') return 'api';
  return 'page';
};

/** What identifies one failure: the same value within one minute is the same record. 32 hex characters. */
export function errorFingerprint(parts: {tenantId?: string; userId?: string; source: ErrorSource; kind: ErrorKind; reason?: string;
  route: string; action?: string; digest?: string}): string {
  return hex(JSON.stringify([parts.tenantId ?? null, parts.userId ?? null, parts.source, parts.kind, parts.reason ?? null, parts.route,
    parts.action ?? null, parts.digest ?? null])).slice(0, 32);
}

/**
 * A page error's fingerprint is its account and the framework's digest only (the digest already names the failure), so
 * the error screen's endpoint can derive the same ID from the session alone, even when the record could not be saved.
 */
export function digestFingerprint(tenantId: string | undefined, userId: string | undefined, digest: string): string {
  return errorFingerprint({tenantId, userId, source: 'page', kind: 'unexpected', route: '/', digest});
}

/** The Error ID of a fingerprint in the minute `at` falls in. */
export function deriveErrorId(fingerprint: string, at = Date.now()): string {
  return formatErrorId(createHash('sha256').update(`${fingerprint}:${Math.floor(at / MINUTE_MS)}`).digest());
}

/** Six upper-case hex characters for a legacy DB- reference issued with this Error ID (the same for its repeats). */
export function legacyHexOf(errorId: string): string {
  return hex(`legacy:${errorId}`).slice(0, 6).toUpperCase();
}

/** The short hash of a framework digest stored with a page error (the digest itself is never stored). */
export function digestHash(digest: string): string {
  return hex(`digest:${digest}`).slice(0, 16);
}

let appVersionValue: string | null | undefined;
function appVersion(): string | null {
  if (appVersionValue !== undefined) return appVersionValue;
  let value: string | null = null;
  try {value = readFileSync(/*turbopackIgnore: true*/ join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim();} catch {value = null;}
  appVersionValue = value && /^[A-Za-z0-9._-]{1,64}$/.test(value) ? value : null;
  return appVersionValue;
}

// ---------------------------------------------------------------------------------------------------------------
// Bounded, detached writes.

const MAX_IN_FLIGHT = 4;
const TENANT_PER_MINUTE = 60;
const REPEAT_QUIET_MS = 5_000;
const MAX_TRACKED = 2_000;

type Pending = {writtenAt: number; pending: number};
type RecorderState = {inFlight: number; recent: Map<string, Pending>; tenantBudget: Map<string, {minute: number; used: number}>};
const recorder = ((globalThis as typeof globalThis & {__aihrErrorRecorder?: RecorderState}).__aihrErrorRecorder ??=
  {inFlight: 0, recent: new Map(), tenantBudget: new Map()});

export type CaptureRow = {errorId: string; legacyRef: string | null; source: ErrorSource; kind: ErrorKind; reason: string | null; module: string;
  route: string; action: string | null; digestHash: string | null; fingerprint: string; appVersion: string | null; roles: string[]};

/** The database write; replaceable in tests. */
export type CaptureWriter = (subject: SessionContext, row: CaptureRow, occurrences: number) => Promise<void>;
const defaultWriter: CaptureWriter = async (subject, row, occurrences) => {
  const [{withTenant}, {sql}] = await Promise.all([import('../db/client'), import('drizzle-orm')]);
  // Roles are closed names (checked when the row is built), so a plain array literal is safe; drizzle would expand a JS
  // array into a row of parameters.
  await withTenant(subject, tx => tx.execute(sql`select app.error_record_capture(${row.errorId}, ${row.legacyRef}, ${row.source}, ${row.kind},
    ${row.reason}, ${row.module}, ${row.route}, ${row.action}, ${row.digestHash}, ${row.fingerprint}, ${row.appVersion},
    ${`{${row.roles.join(',')}}`}::text[], ${occurrences}::integer)`));
};
let writer: CaptureWriter = defaultWriter;
/** Tests only: swap the database write (restore with no argument). */
export function __setErrorRecordWriterForTests(next?: CaptureWriter): void {writer = next ?? defaultWriter;}
/** Tests only: forget the per-process counters. */
export function __resetErrorRecorderForTests(): void {recorder.inFlight = 0; recorder.recent.clear(); recorder.tenantBudget.clear(); settled.clear();}

/** Resolves when every scheduled write has settled (tests and graceful shutdown). */
const settled = new Set<Promise<void>>();
export async function errorRecordWritesSettled(): Promise<void> {while (settled.size) await Promise.allSettled([...settled]);}

function admit(tenantId: string, errorId: string, now: number): number | null {
  const repeat = recorder.recent.get(errorId);
  if (repeat && now - repeat.writtenAt < REPEAT_QUIET_MS) {repeat.pending += 1; return null;}
  if (recorder.inFlight >= MAX_IN_FLIGHT) {if (repeat) repeat.pending += 1; return null;}
  const minute = Math.floor(now / MINUTE_MS);
  const budget = recorder.tenantBudget.get(tenantId);
  if (budget && budget.minute === minute && budget.used >= TENANT_PER_MINUTE) {if (repeat) repeat.pending += 1; return null;}
  if (!budget || budget.minute !== minute) recorder.tenantBudget.set(tenantId, {minute, used: 1});
  else budget.used += 1;
  if (recorder.recent.size >= MAX_TRACKED) {
    for (const [id, entry] of recorder.recent) if (now - entry.writtenAt >= MINUTE_MS) recorder.recent.delete(id);
    if (recorder.recent.size >= MAX_TRACKED) recorder.recent.clear();
  }
  const occurrences = 1 + (repeat?.pending ?? 0);
  recorder.recent.set(errorId, {writtenAt: now, pending: 0});
  return occurrences;
}

function schedule(subject: SessionContext, row: CaptureRow): void {
  const occurrences = admit(subject.tenantId, row.errorId, Date.now());
  if (occurrences === null) return;
  recorder.inFlight += 1;
  const write = new Promise<void>(resolve => setImmediate(resolve))
    .then(() => writer(subject, row, Math.min(occurrences, 10_000)))
    .catch(() => {
      try {console.warn(`[error-record ${row.errorId}] not saved`);} catch {/* ignore */}
    })
    .finally(() => {recorder.inFlight -= 1; settled.delete(write);});
  settled.add(write);
}

/**
 * The Error ID for an unexpected failure in the current request (or `issue.context`), logged and recorded. Never throws.
 * Without a signed-in account (sign-in page, scripts) the ID is logged only.
 */
export function issueErrorId(issue: ErrorIssue): {errorId: string; legacyRef: string | null} {
  const context = issue.context ?? currentErrorContext();
  const subject = context?.subject;
  const source = sourceOf(issue, context);
  const route = storedRoute(context?.route);
  const action = storedAction(context?.action);
  const reason = issue.reason && /^[A-Z]{2}$/.test(issue.reason) ? issue.reason : undefined;
  const fingerprint = issue.digest ? digestFingerprint(subject?.tenantId, subject?.userId, issue.digest)
    : errorFingerprint({tenantId: subject?.tenantId, userId: subject?.userId, source, kind: issue.kind, reason, route, action});
  const errorId = deriveErrorId(fingerprint);
  const legacyHex = legacyHexOf(errorId);
  const legacyRef = typeof issue.legacyRef === 'function' ? issue.legacyRef(legacyHex) : issue.legacyRef ?? null;
  if (issue.log !== false) try {
    console.error(`[error-record ${errorId}] ${JSON.stringify({source, kind: issue.kind, ...(reason ? {reason} : {}), route, ...(action ? {action} : {}),
      ...(issue.digest ? {digest: issue.digest} : {}), ...(legacyRef ? {ref: legacyRef} : {})})}`);
  } catch {/* ignore */}
  if (subject?.tenantId && !subject.agent) {
    try {
      schedule(subject, {errorId, legacyRef, source, kind: issue.kind, reason: reason ?? null, module: moduleOfRoute(route), route,
        action: action ?? null, digestHash: issue.digest ? digestHash(issue.digest) : null, fingerprint, appVersion: appVersion(),
        roles: (subject.roles ?? []).filter(role => /^[a-z][a-z0-9_:-]{0,39}$/.test(role)).slice(0, 20)});
    } catch {/* Recording must never change the person's error. */}
  }
  return {errorId, legacyRef};
}
