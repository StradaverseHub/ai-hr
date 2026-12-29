/**
 * a90db304 — HOW A GENERATE ENTITLEMENT RUN ENDED, for manual and automatic runs alike.
 *
 * Three facts live here and nowhere else: the status of a run, the reason codes a failure may carry, and the shape of the
 * summary a run stores for each leave type. Nothing here decides entitlement.
 *
 * DEPENDENCY-FREE, so the services, the screen and a plain unit test read the same rule.
 */

export type GenerationExecutionType = 'manual' | 'scheduler';
export type GenerationEmployeeGroup = 'existing' | 'new_joiner';

/** 'running' is an automatic run that has not finished. */
export const GENERATION_RUN_STATUSES = ['running', 'completed', 'partial', 'failed'] as const;
export type GenerationRunStatus = (typeof GENERATION_RUN_STATUSES)[number];

/**
 * Why an employee, or a whole run, failed. A CODE: the database takes nothing else in these columns (11070), so an error's own
 * text, which may hold database words or a name, cannot reach the record. The words are the screen's, in six languages.
 *   information_correction  a correction to the employee's record waits for HR's review (the engines' own guard).
 *   timeout                 the database stopped the statement, or the records kept changing while it ran.
 *   access_lost             the person who started a manual run may no longer make it.
 *   engine_error            anything else. The run's reference finds it in the server log.
 */
export const GENERATION_FAILURE_REASONS = ['information_correction', 'timeout', 'access_lost', 'engine_error'] as const;
export type GenerationFailureReason = (typeof GENERATION_FAILURE_REASONS)[number];

/** A stored code as this version knows it; one written by a later version reads as the general reason. */
export function generationFailureReason(stored: string | null | undefined): GenerationFailureReason | null {
  if (stored == null) return null;
  return (GENERATION_FAILURE_REASONS as readonly string[]).includes(stored) ? (stored as GenerationFailureReason) : 'engine_error';
}

/** The employees a run reached. The three never overlap, so together they are Employees Processed. */
export type GenerationEmployeeCounts = { successful: number; notGranted: number; failed: number };

export const employeesProcessed = (n: GenerationEmployeeCounts): number => n.successful + n.notGranted + n.failed;

/**
 * THE STATUS RULE (plan change 4). `processed`: at least one employee came through for one leave type. `error`: something went
 * wrong for an employee, or an error ended the run or a part of it.
 *   failed     an error, and nothing was processed: the run stopped before the first employee, or everybody failed for everything.
 *   partial    an error, and the rest was processed: the other employees, or the year was opened and the earned part failed.
 *   completed  no error. An employee who is not granted is not a failure (D1).
 */
export function generationRunStatus({ processed, error }: { processed: boolean; error: boolean }): Exclude<GenerationRunStatus, 'running'> {
  if (!error) return 'completed';
  return processed ? 'partial' : 'failed';
}

/** What one leave type came to in one run. Each employee the run reached for the type is in exactly one of the four counts. */
export type GenerationTypeTotals = {
  leaveTypeId: string;
  /** Employees who got days in this run, and the days. */
  added: number;
  days: number;
  upToDate: number;
  /** Employees by reason (`GenerationNotGrantedReason`). */
  notGranted: Record<string, number>;
  failed: number;
};
/** The `summary` a run stores (11070). `notGranted` here counts an employee ONCE, under one reason; the types count each pair. */
export type LeaveGenerationRunTotals = { v: 1; types: GenerationTypeTotals[]; notGranted: Record<string, number> };

/**
 * Why no entitlement is due. The generation engine's own verdicts, plus the zero it names under a `no_entitlement`: too late a
 * joiner ('prorated_to_zero'). Its other detail, 'no_band', is no table or no row of one for the employee, which is what
 * 'no_entitlement' says. In the order the one reason of an employee with several is chosen: what HR can act on first.
 */
export const GENERATION_NOT_GRANTED_REASONS = [
  'no_entitlement', 'prorated_to_zero', 'unconfigured_method', 'earned_method', 'frozen', 'pack_blocked', 'not_eligible',
  'follows_replacement_credit', 'no_balance',
] as const;
export type GenerationNotGrantedReason = (typeof GENERATION_NOT_GRANTED_REASONS)[number];

export function notGrantedReason(stored: string): GenerationNotGrantedReason {
  return (GENERATION_NOT_GRANTED_REASONS as readonly string[]).includes(stored) ? (stored as GenerationNotGrantedReason) : 'no_entitlement';
}

/** One employee and leave type, as a run left it. */
export type GenerationPairResult = {
  employmentId: string;
  leaveTypeId: string;
  result: 'added' | 'up_to_date' | 'not_granted' | 'failed';
  /** 'added' only. */
  days?: number;
  /** 'not_granted' only. */
  reason?: string;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;
const rank = (reason: string): number => (GENERATION_NOT_GRANTED_REASONS as readonly string[]).indexOf(notGrantedReason(reason));

/**
 * A run counted from its pairs, once: the employees (failed if any pair failed, else successful if any has its leave, else not
 * granted) and the leave types. Manual and automatic runs both come through here, so the list, View Results and the log agree.
 */
export function countGenerationPairs(pairs: Iterable<GenerationPairResult>): { counts: GenerationEmployeeCounts; totals: LeaveGenerationRunTotals; processed: boolean } {
  const employees = new Map<string, { failed: boolean; has: boolean; reason: string | null }>();
  const types = new Map<string, GenerationTypeTotals>();
  let processed = false;
  for (const p of pairs) {
    const e = employees.get(p.employmentId) ?? { failed: false, has: false, reason: null };
    const t = types.get(p.leaveTypeId) ?? { leaveTypeId: p.leaveTypeId, added: 0, days: 0, upToDate: 0, notGranted: {}, failed: 0 };
    employees.set(p.employmentId, e);
    types.set(p.leaveTypeId, t);
    if (p.result !== 'failed') processed = true;
    if (p.result === 'failed') {
      e.failed = true;
      t.failed += 1;
    } else if (p.result === 'not_granted') {
      const reason = notGrantedReason(p.reason ?? '');
      if (e.reason === null || rank(reason) < rank(e.reason)) e.reason = reason;
      t.notGranted[reason] = (t.notGranted[reason] ?? 0) + 1;
    } else {
      e.has = true;
      if (p.result === 'added') {
        t.added += 1;
        t.days = round2(t.days + (p.days ?? 0));
      } else t.upToDate += 1;
    }
  }
  const counts: GenerationEmployeeCounts = { successful: 0, notGranted: 0, failed: 0 };
  const notGranted: Record<string, number> = {};
  for (const e of employees.values()) {
    if (e.failed) counts.failed += 1;
    else if (e.has) counts.successful += 1;
    else {
      counts.notGranted += 1;
      const reason = e.reason ?? 'no_entitlement';
      notGranted[reason] = (notGranted[reason] ?? 0) + 1;
    }
  }
  return { counts, processed, totals: { v: 1, types: [...types.values()].sort((a, b) => a.leaveTypeId.localeCompare(b.leaveTypeId)), notGranted } };
}

/** The stored summary, or null: a run made before 11070, one that failed before any employee, or a shape this version cannot read. */
export function readGenerationTotals(stored: unknown): LeaveGenerationRunTotals | null {
  if (!stored || typeof stored !== 'object') return null;
  const s = stored as Partial<LeaveGenerationRunTotals>;
  if (s.v !== 1 || !Array.isArray(s.types)) return null;
  return { v: 1, types: s.types, notGranted: s.notGranted ?? {} };
}
