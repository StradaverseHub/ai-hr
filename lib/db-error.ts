/**
 * r388 — WHAT COUNTS AS A DATABASE ERROR, IN ONE PLACE.
 *
 * Drizzle re-throws a failed statement as its own Error whose message is `Failed query: <the entire SQL>
 * params: <every bound value>`, with the driver's PostgresError on `.cause`. So `e.code` on the OUTER error is
 * undefined for every database refusal, and its message is SQL plus parameter values — record ids and, on a
 * personnel write, a person's name. That text reached `?error=` and the screen from ~180 call sites (f1bbc572,
 * 464b58e6 and the roster write path each patched one of them locally). This module only CLASSIFIES; what the
 * user is shown instead lives in lib/public-error.ts.
 *
 * Pure: no imports, safe for tests, scripts and core/.
 */

type Link = { code?: unknown; message?: unknown; name?: unknown };

/** The error and up to three causes beneath it, outermost first. */
export function pgErrorChain(e: unknown): { code?: string; message?: string; name?: string }[] {
  const out: { code?: string; message?: string; name?: string }[] = [];
  let cur = e as (Link & { cause?: unknown }) | null | undefined;
  for (let i = 0; cur && typeof cur === 'object' && i < 4; i++) {
    out.push({
      code: typeof cur.code === 'string' ? cur.code : undefined,
      message: typeof cur.message === 'string' ? cur.message : undefined,
      name: typeof cur.name === 'string' ? cur.name : undefined,
    });
    cur = cur.cause as (Link & { cause?: unknown }) | null | undefined;
  }
  return out;
}

/** The SQLSTATE of the database refusal behind `e`, or undefined when `e` did not come from Postgres.
 *  (A SQLSTATE is five characters of [0-9A-Z]; Node's own `code`s — ECONNREFUSED, ERR_… — are not.) */
export function pgSqlState(e: unknown): string | undefined {
  return pgErrorChain(e).find((l) => /^[0-9A-Z]{5}$/.test(l.code ?? ''))?.code;
}

/**
 * True only for a statement that reached statement_timeout. SQLSTATE 57014 is shared with an operator's cancel
 * (pg_cancel_backend) and only the server's sentence tells them apart, so any other sentence, including the same
 * one in another lc_messages language, is NOT a timeout: the caller must then treat it as a request to stop.
 */
export function isStatementTimeout(e: unknown): boolean {
  const detail = pgErrorDetail(e);
  return detail.sqlState === '57014' && detail.message === 'canceling statement due to statement timeout';
}

/**
 * 3f49a779 · did the database fail to READ, as opposed to refuse? Only these mean "attendance could not be read": broken or
 * undecodable data, no room or a limit reached, a system or internal fault, a lock wait or a statement that ran out of time.
 * Everything else (no permission, a rule, a missing table, a deadlock, a cancelled request, a lost connection, any error that is
 * not the database's) is not an answer about attendance, so the caller must let it through and the credit is refused.
 */
export function isStorageReadFailure(error: unknown): boolean {
  const state = pgSqlState(error);
  return state !== undefined && (/^(22|53|54|58|XX)/.test(state) || state === '55P03' || isStatementTimeout(error));
}

/** True when `e` is, or wraps, a database or driver failure: a SQLSTATE anywhere in the chain, drizzle's own
 *  wrapper (which is also what a dropped connection arrives as, with no SQLSTATE at all), or a Node network
 *  error such as ECONNREFUSED from a pool that never reached a query — whose message names the host and port. */
export function isDatabaseError(e: unknown): boolean {
  if (pgSqlState(e) !== undefined) return true;
  return pgErrorChain(e).some(
    (l) =>
      l.name === 'DrizzleQueryError' ||
      l.name === 'DatabaseAdmissionError' ||
      (l.message ?? '').startsWith('Failed query:') ||
      /^E(CONNREFUSED|CONNRESET|TIMEDOUT|NOTFOUND|HOSTUNREACH|NETUNREACH|PIPE|AI_AGAIN)$/.test(l.code ?? ''),
  );
}

/**
 * The NAMES Postgres attaches to a refusal — never its values. postgres.js copies the server's error fields
 * onto its PostgresError (`constraint_name`, `column_name`, `table_name`, `routine`), and drizzle keeps that
 * error on `.cause`. These are schema identifiers we wrote, so they are safe to classify on; `message` is the
 * driver's own sentence and is returned ONLY so lib/public-error.ts can match our trigger wording — it can
 * embed ids and must never be shown.
 */
export type PgErrorDetail = {
  sqlState?: string;
  constraint?: string;
  column?: string;
  table?: string;
  routine?: string;
  message?: string;
};

export function pgErrorDetail(e: unknown): PgErrorDetail {
  let cur = e as Record<string, unknown> | null | undefined;
  for (let i = 0; cur && typeof cur === 'object' && i < 4; i++) {
    if (typeof cur.code === 'string' && /^[0-9A-Z]{5}$/.test(cur.code)) {
      const str = (k: string) => (typeof cur![k] === 'string' && cur![k] ? (cur![k] as string) : undefined);
      return {
        sqlState: cur.code,
        constraint: str('constraint_name'),
        column: str('column_name'),
        table: str('table_name'),
        routine: str('routine'),
        message: str('message'),
      };
    }
    cur = cur.cause as Record<string, unknown> | null | undefined;
  }
  return {};
}
