/** Runs once when a Next.js server starts. The database check is Node-only: the Edge runtime has no socket. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    // Live timing of screens, actions and API calls (docs/PERFORMANCE-TIMING.md). Installed first so it sees every request.
    const {installRequestTimingFromEnv} = await import('./lib/request-timing');
    installRequestTimingFromEnv();
    // Board a8305c22: each request's route, action and account, for the Error ID record of anything that fails in it.
    const {installErrorRecordContext} = await import('./lib/error-record-context');
    installErrorRecordContext();
    const {warnIfFleetExceedsServer} = await import('./db/connection-budget-check');
    await warnIfFleetExceedsServer();
  }
}

/**
 * Board a8305c22 — an uncaught failure of a page, server action or route handler gets its Error ID and record
 * (core/error-record.ts); the error screen (components/degraded-state.tsx) asks for the same ID by the digest. The
 * write is detached and bounded, so this returns at once. Never reads the error's message or stack.
 */
export async function onRequestError(error: unknown, _request: unknown, context: {routeType?: string}): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const {recordRequestError} = await import('./core/error-record-request');
    recordRequestError(error, context?.routeType);
  } catch {/* Recording must never change the response. */}
}
