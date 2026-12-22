/** Board cd72cebb — Auto Pre-Planned Overtime: the words and pure rules shared by the setting, the background job and the
 * screens. No database and no framework. */
import { plannedOvertimeMinutes } from './overtime-duration';

/** Plans are created for today and this many days ahead (owner decision D4). */
export const AUTO_PREPLANNED_HORIZON_DAYS = 14;

/** Why the job withdrew a plan nobody had acted on. Stored as the application's cancellation reason and translated where a
 *  reason is shown. A date is filed again only after one of these: a plan a person withdrew, cancelled or rejected stays that
 *  way. */
export const AUTO_PREPLANNED_WITHDRAWALS = ['timeChanged', 'shiftChanged', 'dayChanged', 'onLeave', 'notEmployed'] as const;
export type AutoPreplannedWithdrawal = (typeof AUTO_PREPLANNED_WITHDRAWALS)[number];
const PREFIX = 'auto-preplanned:';
export const autoPreplannedWithdrawalReason = (cause: AutoPreplannedWithdrawal) => PREFIX + cause;
/** The job's own withdrawal cause in a stored cancellation reason, or null when a person wrote it. */
export function autoPreplannedWithdrawalCause(reason: string | null | undefined): AutoPreplannedWithdrawal | null {
  if (!reason?.startsWith(PREFIX)) return null;
  return AUTO_PREPLANNED_WITHDRAWALS.find((cause) => cause === reason.slice(PREFIX.length)) ?? null;
}

/** The stored reason of an auto plan. Fixed English, like every machine-written reason; screens show the translated Source. */
export const autoPreplannedReason = (shiftCode: string | null, shiftName: string) => `Auto pre-planned overtime (${shiftCode?.trim() || shiftName.trim()})`;

export type AutoOvertimeRevision = {
  revision: number;
  effectiveFrom: string;
  enabled: boolean;
  /** 'HH:MM', present and different when enabled. */
  startTime: string | null;
  endTime: string | null;
};
/** The setting in force on a date: the highest revision that has started by then. The last saved change therefore wins from
 *  its own start date onwards, and an earlier date keeps what applied then. */
export function autoOvertimeOn<R extends AutoOvertimeRevision>(revisions: readonly R[], date: string): R | null {
  let found: R | null = null;
  for (const row of revisions) if (row.effectiveFrom <= date && (!found || row.revision > found.revision)) found = row;
  return found;
}

/** What one employee's day asks of the job. Pure: the same answer decides the unlocked look and the locked one. */
export type AutoPlanDay = {
  /** The employer of the date is known. When it is missing or ambiguous (and not simply before joining or after leaving)
   *  the job leaves the day alone: it neither files nor withdraws on a guess. */
  proven: boolean;
  /** A working day on `shiftId` in the employee's own schedule, employed on that date. */
  working: boolean;
  employed: boolean;
  onLeave: boolean;
  shiftId: string | null;
  setting: AutoOvertimeRevision | null;
};
export type AutoPlanRow = {
  id: string;
  autoShiftId: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  /** An overtime-only application (no proposed clock times). */
  overtimeOnly: boolean;
  /** Any application that asks for overtime hours, with or without clock times. */
  overtime: boolean;
  startTime: string | null;
  endTime: string | null;
  cancellationReason: string | null;
};
/**
 * Two requests of one employee for one date may wait side by side only when one is an auto plan and the other asks for no
 * overtime (a clock correction, a clocking removal). The auto plan is not the employee's request, so it must not stop them
 * correcting their clocking; everything a person files keeps the rule of one waiting request per date, and so do two
 * requests for overtime. The two partial unique indexes of migration 10430 are the same rule in the database.
 */
export type WaitingRequest = { auto: boolean; overtime: boolean };
export const mayWaitSideBySide = (a: WaitingRequest, b: WaitingRequest) => (a.auto && !b.overtime) || (b.auto && !a.overtime);

export type AutoPlanAction =
  | { kind: 'none' }
  | { kind: 'withdraw'; id: string; cause: AutoPreplannedWithdrawal; startTime: string }
  | { kind: 'create'; shiftId: string; startTime: string; endTime: string; minutes: number };

/** The one decision, taken again after every write until it answers 'none'. */
export function autoPlanAction(day: AutoPlanDay, rows: readonly AutoPlanRow[]): AutoPlanAction {
  if (!day.proven) return { kind: 'none' };
  const live = rows.find((row) => row.autoShiftId !== null && row.status !== 'cancelled');
  if (live) {
    // Approved and rejected plans are decisions: they stay whatever the setting or the roster says afterwards.
    if (live.status !== 'pending' || !live.startTime || !live.endTime) return { kind: 'none' };
    const withdraw = (cause: AutoPreplannedWithdrawal): AutoPlanAction => ({ kind: 'withdraw', id: live.id, cause, startTime: live.startTime! });
    if (!day.employed) return withdraw('notEmployed');
    if (day.onLeave) return withdraw('onLeave');
    if (!day.working) return withdraw('dayChanged');
    if (day.shiftId !== live.autoShiftId) return withdraw('shiftChanged');
    // Switched off (or not started by this date): the plans that exist stay (D5).
    if (!day.setting?.enabled) return { kind: 'none' };
    if (day.setting.startTime !== live.startTime || day.setting.endTime !== live.endTime) return withdraw('timeChanged');
    return { kind: 'none' };
  }
  if (!day.employed || day.onLeave || !day.working || !day.shiftId || !day.setting?.enabled) return { kind: 'none' };
  const { startTime, endTime } = day.setting;
  const minutes = startTime && endTime ? plannedOvertimeMinutes(startTime, endTime) : null;
  if (!minutes) return { kind: 'none' };
  // The employee's own Self Overtime plan for the date wins, whatever became of it except a withdrawal. So does any request
  // of theirs still waiting that asks for overtime. A waiting clock correction does not: the two wait side by side.
  if (rows.some((row) => row.autoShiftId === null && (row.overtimeOnly ? row.status !== 'cancelled' : row.overtime && row.status === 'pending'))) return { kind: 'none' };
  // An auto plan a person withdrew or cancelled is never filed again for that date.
  if (rows.some((row) => row.autoShiftId !== null && row.status === 'cancelled' && !autoPreplannedWithdrawalCause(row.cancellationReason))) return { kind: 'none' };
  return { kind: 'create', shiftId: day.shiftId, startTime: startTime!, endTime: endTime!, minutes };
}

/** What one run of the job did, as the shift page and the bulk-job record keep it. */
export type AutoPreplannedRunResult = {
  from: string; to: string; trigger: 'setting' | 'nightly';
  employees: number; created: number; withdrawn: number;
  /** Plans the job would have withdrawn but someone had just acted on. */
  kept: number;
  /** Dates that already held a request, an approved plan or counted overtime. */
  skipped: number;
  /** Dates an ordinary submission would refuse too (closed payroll, no approval workflow): listed in `refusals`. */
  refused: number;
  /** Employees that could not be worked on; the next run tries again. */
  failed: number;
  refusals: { code: string | null; date: string; message: string }[];
};
export function isAutoPreplannedRunResult(value: unknown): value is AutoPreplannedRunResult {
  const r = value as AutoPreplannedRunResult | null;
  return !!r && typeof r === 'object' && typeof r.created === 'number' && typeof r.from === 'string' && Array.isArray(r.refusals);
}
