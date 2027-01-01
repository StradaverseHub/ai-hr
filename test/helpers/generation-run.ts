/** A generation run as the server hands it to the screen (core/leave-generation.ts), for the tests that draw one. Fictional data. */
import type { LeaveGenerationRunRecord, LeaveGenerationRunResults } from '../../packs/leave/service';

/** A finished manual run. `employeesProcessed` follows the three counts unless it is given. */
export function generationRun(over: Partial<LeaveGenerationRunRecord> & { id: string }): LeaveGenerationRunRecord {
  const run: LeaveGenerationRunRecord = {
    createdAt: '2026-12-22T06:05:00.000Z', executionType: 'manual', employeeGroup: null, status: 'completed', failureReason: null, stopped: false,
    runBy: 'Fictional Officer', leaveYear: 2026, untilMonth: null, leaveTypes: ['Annual Leave'], targetMode: 'criteria', everyone: false,
    employeesSelected: 3, employeesProcessed: 3, employeesPassed: 3, employeesFailed: 0, employeesErrored: 0, employeesNotIncluded: 0, granted: 3, forfeits: 0,
    people: null, employeesGiven: null, results: null,
    ...over,
  };
  if (over.employeesGiven === undefined && run.people) run.employeesGiven = run.people.ready;
  if (over.employeesProcessed === undefined && run.employeesPassed !== null) {
    run.employeesProcessed = run.employeesPassed + (run.employeesFailed ?? 0) + (run.employeesErrored ?? 0);
  }
  return run;
}

export function generationResults(run: LeaveGenerationRunRecord, over: Partial<LeaveGenerationRunResults> = {}): LeaveGenerationRunResults {
  return { ...run, startedAt: null, finishedAt: null, reference: null, failures: [], totals: null, employees: [], truncated: false, ...over };
}

/** The reads the records make, answering nothing. */
export const noReads = {
  readRun: async () => ({ ok: true as const, value: null }),
  readAdded: async () => ({ ok: true as const, value: { rows: [], next: null, total: { count: 0, capped: false } } }),
  readPeople: async () => ({ ok: true as const, value: null }),
  readFailed: async () => ({ ok: true as const, value: null }),
  readRuns: async () => ({ ok: true as const, value: [] }),
};
