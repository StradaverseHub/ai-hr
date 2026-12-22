/**
 * Board 6e7d2d2f — THE rule for which payroll run a company's month collects a transaction into, and whether that run
 * still takes one. It was written inside core/payroll-individual-txn.ts collectingRunForPeriodTx (124a979e) and moved here
 * unchanged so Payroll Transaction Submission can tell a submitter before HR transfers; the Individual Transaction writer
 * and the submission service both call it. Dependency-free: no database, no React.
 *
 * A row that names a cycle is collected by the runs opened under that cycle, or, for a cycle that maps to the regular run
 * type, by the month's regular runs. A row that names no cycle is collected by the regular runs. No such run, or one that
 * is still a draft, leaves the month open: a draft collects the row when it is generated. Otherwise the oldest run decides.
 */
export type PayrollRunFact = { status: string; runType: string; payrollCycleId: string | null };
export type PayrollCycleFact = { id: string; runType: string };

/** The run a row of this cycle joins, when that run is past draft; null while the month is open. `runs` are the
 *  company's runs of the month, oldest first (created_at, id). */
export function collectingRun<R extends PayrollRunFact>(runs: readonly R[], cycle: PayrollCycleFact | null): R | null {
  const matching = runs.filter((r) => (cycle
    ? r.payrollCycleId === cycle.id || (r.runType === 'regular' && cycle.runType === 'regular')
    : r.runType === 'regular'));
  if (matching.length === 0 || matching.some((r) => r.status === 'draft')) return null;
  return matching[0];
}

/** The run statuses in which a transaction may still be written (49e7e0a2: a processed run takes it and is marked for
 *  recalculation; a processing or closed run does not). */
export const WRITABLE_RUN_STATUSES = ['draft', 'processed'] as const;
export const isWritableRunStatus = (status: string): boolean => (WRITABLE_RUN_STATUSES as readonly string[]).includes(status);

/** What a screen says about a company's month and cycle. */
export type PayrollPeriodState = 'open' | 'processed' | 'processing' | 'closed';
export function payrollPeriodState(runs: readonly PayrollRunFact[], cycle: PayrollCycleFact | null): PayrollPeriodState {
  const run = collectingRun(runs, cycle);
  if (!run || run.status === 'draft') return 'open';
  if (run.status === 'processed' || run.status === 'processing') return run.status;
  // Closed, or a status this build does not know: neither takes a transaction (loadWritableBatch refuses both).
  return 'closed';
}
export const periodAcceptsTransactions = (state: PayrollPeriodState): boolean => state === 'open' || state === 'processed';
