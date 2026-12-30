/** dea9ee30 — the Automatic Entitlement Scheduler's pass for the resident process (scripts/scheduled-jobs.ts), job key
 * `leave-entitlement`. Each pass looks which leave types are due at this hour and runs them (core/leave-entitlement-scheduler.ts).
 *
 * It has no command line of its own on purpose: the job key gives one starter at a time, and the run records are the claims. The
 * process starts it only when the service's arguments name it (`--job leave-entitlement=every-minute`); releasing this code
 * starts nothing. Imported on demand, so a process without the job never loads the leave module. */
import type { createDb } from '../db/client';

type Owner = ReturnType<typeof createDb>;
const loadModules = () => Promise.all([import('../core/leave-entitlement-scheduler'), import('../core/job-run'), import('../lib/db-error')]);
let loaded: ReturnType<typeof loadModules> | undefined;
/** Every module a pass uses, loaded once, before the first run: a later pass never reads a half-copied release. */
export function loadLeaveScheduleModules() {
  return (loaded ??= loadModules());
}

/** One look at the schedules: 1 when a run failed as a whole or could not be made, 0 otherwise. An employee who fails is in the
 *  run's record for HR to see, and is no reason to alert an operator. */
export async function runLeaveSchedulePass(owner: Owner, now?: Date): Promise<number> {
  const [{ runDueLeaveSchedules }, { recordJobRun }, { pgSqlState }] = await loadLeaveScheduleModules();
  const startedAt = Date.now();
  const summary = await runDueLeaveSchedules(owner.db, { now });
  if (summary.runs.length === 0 && summary.errors.length === 0) return 0;
  // Ids and counts only. An error's own text may hold a name, so it is logged by its kind.
  for (const run of summary.runs) console.log(JSON.stringify({ leaveSchedule: run }));
  for (const { tenantId, error } of summary.errors) console.error(`leave-entitlement: tenant ${tenantId} could not run (${pgSqlState(error) ?? (error instanceof Error ? error.name : 'unknown')}).`);
  const stopped = new Set([...summary.errors.map((e) => e.tenantId), ...summary.runs.filter((r) => r.status === 'failed').map((r) => r.tenantId)]);
  try {
    await recordJobRun(owner.db, {
      jobKey: 'leave.schedule',
      startedAt,
      tenantsProcessed: new Set([...summary.runs.map((r) => r.tenantId), ...stopped]).size,
      tenantsFailed: stopped.size,
      tenantsSkipped: summary.skipped,
      result: { scheduledRuns: summary.runs.length, employeesAdded: summary.runs.reduce((n, r) => n + r.added, 0), employeesErrored: summary.runs.reduce((n, r) => n + r.failed, 0) },
    });
  } catch (error) {
    // The runs did their work; a missing line in the run log must not report them as failed.
    console.error(`leave-entitlement: the run log could not be written (${pgSqlState(error) ?? 'unknown'}).`);
  }
  return stopped.size > 0 ? 1 : 0;
}
