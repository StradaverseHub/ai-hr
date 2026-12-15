/**
 * Board a8305c22 — the Error ID record of an uncaught page, server action or route-handler failure
 * (instrumentation.ts onRequestError). Classifies by closed properties only (the SQLSTATE, the error's class name and
 * the framework's digest); never reads the message, stack, cause or request body.
 */
import {isDatabaseCapacityDigest} from '../lib/database-capacity';
import {databaseErrorKind} from '../lib/public-error';
import {isDatabaseError, pgSqlState} from '../lib/db-error';
import {issueErrorId, type ErrorKind, type ErrorSource} from './error-record';

const IGNORED_NAMES = new Set(['AuthRequiredError']);

function nameOf(error: unknown): string | undefined {
  try {return error instanceof Error ? error.name : undefined;} catch {return undefined;}
}

function digestOf(error: unknown): string | undefined {
  try {
    const digest = typeof error === 'object' && error !== null && 'digest' in error ? String((error as {digest?: unknown}).digest ?? '') : '';
    return digest && digest.length <= 200 ? digest : undefined;
  } catch {return undefined;}
}

/** The closed kind of an uncaught request failure, or null for framework control flow and expected sign-in redirects. */
export function requestErrorKind(error: unknown): ErrorKind | null {
  const digest = digestOf(error);
  // redirect(), notFound(), forbidden() and the dynamic-rendering bail-outs are control flow, not faults.
  if (digest && /^(NEXT_|BAILOUT_TO_CLIENT_SIDE_RENDERING|DYNAMIC_SERVER_USAGE)/.test(digest)) return null;
  const name = nameOf(error);
  if (name && IGNORED_NAMES.has(name)) return null;
  if (isDatabaseCapacityDigest(digest)) return 'busy';
  if (name === 'AbortError' || name === 'TimeoutError') return 'timeout';
  if (isDatabaseError(error)) return databaseErrorKind(pgSqlState(error));
  return 'unexpected';
}

const SOURCE_OF: Record<string, ErrorSource> = {render: 'page', action: 'action', route: 'api', proxy: 'api'};

/** Records the failure; returns its Error ID (undefined when it is not a fault). Never throws. */
export function recordRequestError(error: unknown, routeType: string | undefined): string | undefined {
  try {
    const kind = requestErrorKind(error);
    if (!kind) return undefined;
    const digest = digestOf(error);
    const source = routeType ? SOURCE_OF[routeType] : undefined;
    return issueErrorId({kind, ...(source && source !== 'api' ? {source} : {}), ...(digest ? {digest} : {})}).errorId;
  } catch {return undefined;}
}
