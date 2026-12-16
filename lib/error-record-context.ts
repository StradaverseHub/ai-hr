/**
 * Board a8305c22 — what an error record needs to know about the request that failed: its route shape, the server action
 * it ran, and the signed-in account. Installed once by instrumentation.ts on Node's HTTP diagnostics channel (the same
 * hook as lib/request-timing.ts), so no page, action or route handler is wrapped. getSession() and getMobileSession()
 * note the account when they resolve it; the recorder (core/error-record.ts) reads it when something fails.
 *
 * Closed values only: route shapes (ids, tokens and dates replaced, no query string) and action names from the build's
 * manifest. The store lives on globalThis so the instrumentation bundle and the application bundle share it.
 */
import {AsyncLocalStorage} from 'node:async_hooks';
import diagnosticsChannel from 'node:diagnostics_channel';
import type {IncomingMessage} from 'node:http';
import type {SessionContext} from '../db/client';
import {classifyRequest, createActionNamer, normalizeRoute, type RequestKind} from './request-timing';

export type ErrorRequestContext = {
  kind: RequestKind;
  route: string;
  action?: string;
  subject?: SessionContext;
  /** Overrides for work outside an HTTP request (background jobs). */
  source?: 'job';
  /** True once the caller has hung up before its request body was read to the end: Node destroyed the request mid-upload,
   *  or (behind a buffering proxy such as nginx) after the whole body arrived but while the handler was still checking
   *  sign-in. Never recorded; core/error-record-request.ts uses it to tell a closed tab from a dropped database connection. */
  callerGone?: () => boolean;
};

type ContextGlobal = typeof globalThis & {
  __aihrErrorContext?: AsyncLocalStorage<ErrorRequestContext | undefined>;
  __aihrErrorContextInstalled?: boolean;
};

function storage(): AsyncLocalStorage<ErrorRequestContext | undefined> {
  const g = globalThis as ContextGlobal;
  return (g.__aihrErrorContext ??= new AsyncLocalStorage<ErrorRequestContext | undefined>());
}

/** The current request's context, or undefined outside a request (scripts, tests, workers without runWithErrorContext). */
export function currentErrorContext(): ErrorRequestContext | undefined {
  try {return storage().getStore();} catch {return undefined;}
}

/** Called by the session resolvers: the account the current request runs as. Never throws. */
export function noteErrorSubject(session: SessionContext): void {
  try {
    const store = storage().getStore();
    if (store && !store.subject) store.subject = session;
  } catch {/* Observation must never change a response. */}
}

/** Runs background work (a bulk job unit) with its own context, so a failure inside it is recorded for its creator. */
export function runWithErrorContext<T>(context: ErrorRequestContext, fn: () => T): T {
  return storage().run(context, fn);
}

/** Start tracking this process's HTTP requests. Idempotent. */
export function installErrorRecordContext(): void {
  const g = globalThis as ContextGlobal;
  if (g.__aihrErrorContextInstalled) return;
  g.__aihrErrorContextInstalled = true;
  const als = storage();
  const actionName = createActionNamer();
  diagnosticsChannel.subscribe('http.server.request.start', (message: unknown) => {
    try {
      const {request} = message as {request: IncomingMessage};
      const kind = classifyRequest(request.method, request.url, request.headers);
      if (!kind) {als.enterWith(undefined); return;}
      const header = request.headers['next-action'];
      const actionId = kind === 'action' ? (Array.isArray(header) ? header[0] : header) : undefined;
      // Published synchronously just before the server's 'request' event, so the handler runs inside this store.
      als.enterWith({kind, route: normalizeRoute(request.url ?? '/'), ...(actionId ? {action: actionName(actionId)} : {}),
        callerGone: () => request.destroyed && !request.readableEnded});
    } catch {/* ignore */}
  });
}
