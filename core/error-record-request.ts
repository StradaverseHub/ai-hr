/**
 * Board a8305c22 — the Error ID record of an uncaught page, server action or route-handler failure
 * (instrumentation.ts onRequestError). Classifies by closed properties only (the SQLSTATE, the error's class name, Node's
 * error code and syscall, the framework's digest, and whether the caller hung up); never reads the message, stack, cause
 * or request body.
 */
import {isDatabaseCapacityDigest} from '../lib/database-capacity';
import {databaseErrorKind} from '../lib/public-error';
import {isDatabaseError, pgSqlState} from '../lib/db-error';
import {currentErrorContext} from '../lib/error-record-context';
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

/**
 * Node's own reset for a request whose caller hung up before its body was read (a closed tab, a second click on Search):
 * ECONNRESET without a syscall, while the request itself is destroyed and its body unread. Behind nginx the whole body
 * has usually arrived by then (nginx buffers it), so "unread", not "incomplete", is the test. A reset from the database
 * or another service is a socket error and carries a syscall, so it is still a failure; so is any reset once the body
 * was read.
 */
function callerHungUp(error: unknown): boolean {
  try {
    if (!(error instanceof Error) || (error as {code?: unknown}).code !== 'ECONNRESET' || 'syscall' in error) return false;
    return currentErrorContext()?.callerGone?.() === true;
  } catch {return false;}
}

/** The closed kind of an uncaught request failure, or null for framework control flow, expected sign-in redirects and a
 *  caller that hung up (nobody is left to see an Error ID, and nothing failed). */
export function requestErrorKind(error: unknown): ErrorKind | null {
  const digest = digestOf(error);
  // redirect(), notFound(), forbidden() and the dynamic-rendering bail-outs are control flow, not faults.
  if (digest && /^(NEXT_|BAILOUT_TO_CLIENT_SIDE_RENDERING|DYNAMIC_SERVER_USAGE)/.test(digest)) return null;
  const name = nameOf(error);
  if (name && IGNORED_NAMES.has(name)) return null;
  if (callerHungUp(error)) return null;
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
