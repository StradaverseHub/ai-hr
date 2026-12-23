/** Board cd72cebb — Auto Pre-Planned Overtime: the words and pure rules shared by the setting, the background job and the
 * screens. No database and no framework. */
import { plannedOvertimeMinutes } from './overtime-duration';

/** Plans are created for today and this many days ahead (owner decision D4). */
export const AUTO_PREPLANNED_HORIZON_DAYS = 14;

/** Why the job withdrew a plan nobody had acted on. Stored as the application's cancellation reason and translated where a
 *  reason is shown. A date is filed again only after one of these, or after a person withdrew an approved plan that was already
 *  out of date (AutoPlanRow.outdatedWhenWithdrawn): any other plan a person withdrew, cancelled or rejected stays that way. */
export const AUTO_PREPLANNED_WITHDRAWALS = ['timeChanged', 'shiftChanged', 'dayChanged', 'onLeave', 'notEmployed', 'settingChanged', 'companyChanged'] as const;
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
  /** The employer and the dated Overtime Setting (null: none yet, the older calculation) that an application filed now would
   *  be bound to. Null when they cannot be told, or were not asked for: then no plan is called out of date. */
  rules: AutoPlanRules | null;
};
export type AutoPlanRules = { companyId: string; revisionId: string | null };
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
  /** A person withdrew it when it was approved and already bound to an earlier Overtime Setting or employer. Recorded with the
   *  withdrawal from the plan's own contract, never read from the reason they typed. */
  outdatedWhenWithdrawn: boolean;
  /** What the application was bound to when it was filed (attendance_policy_request_contract, immutable). Null when the
   *  employer of the date could not be recorded; filing again would record nothing better. */
  filedUnder: AutoPlanRules | null;
};
/**
 * Two requests of one employee for one date may wait side by side only when one is an auto plan and the other asks for no
 * overtime (a clock correction, a clocking removal). The auto plan is not the employee's request, so it must not stop them
 * correcting their clocking; everything a person files keeps the rule of one waiting request per date, and so do two
 * requests for overtime. The two partial unique indexes of migration 10460 are the same rule in the database.
 */
export type WaitingRequest = { auto: boolean; overtime: boolean };
export const mayWaitSideBySide = (a: WaitingRequest, b: WaitingRequest) => (a.auto && !b.overtime) || (b.auto && !a.overtime);

/**
 * Whether a plan still belongs to the employer and the Overtime Setting it was filed under. Payroll refuses an approved plan
 * bound to another revision or employer, and a plan older than the first setting keeps its date on the older calculation
 * (packs/attendance/policy-plan-input.ts, policy-selection.ts), so a waiting plan is filed again as soon as this answers.
 */
export function autoPlanOutdated(day: Pick<AutoPlanDay, 'rules'>, row: Pick<AutoPlanRow, 'filedUnder'>): 'settingChanged' | 'companyChanged' | null {
  if (!day.rules || !row.filedUnder) return null;
  if (day.rules.companyId !== row.filedUnder.companyId) return 'companyChanged';
  return day.rules.revisionId !== row.filedUnder.revisionId ? 'settingChanged' : null;
}

type PlanTimes = { startTime: string; endTime: string; minutes: number };
export type AutoPlanAction =
  | { kind: 'none' }
  | { kind: 'withdraw'; id: string; cause: AutoPreplannedWithdrawal }
  /** Withdraw and file again in one transaction. When the new plan cannot be filed, the old one stays. */
  | ({ kind: 'replace'; id: string; cause: AutoPreplannedWithdrawal; shiftId: string } & PlanTimes)
  | ({ kind: 'create'; shiftId: string } & PlanTimes);

const NONE = { kind: 'none' } as const;
const timesOf = (startTime: string | null | undefined, endTime: string | null | undefined): PlanTimes | null => {
  const minutes = startTime && endTime ? plannedOvertimeMinutes(startTime, endTime) : null;
  return minutes ? { startTime: startTime!, endTime: endTime!, minutes } : null;
};
const liveAutoPlan = (rows: readonly AutoPlanRow[]) => rows.find((row) => row.autoShiftId !== null && row.status !== 'cancelled');

/**
 * The one decision, taken again after every write until it answers 'none'. `ahead` says whether a start time on the date is
 * still to come: once a plan's start has come it is history, and a new plan is never made for a time that has passed.
 */
export function autoPlanAction(day: AutoPlanDay, rows: readonly AutoPlanRow[], ahead: (startTime: string) => boolean = () => true): AutoPlanAction {
  if (!day.proven) return NONE;
  const live = liveAutoPlan(rows);
  if (live) {
    // Approved and rejected plans are decisions: they stay whatever the setting or the roster says afterwards.
    if (live.status !== 'pending' || !live.startTime || !live.endTime || !ahead(live.startTime)) return NONE;
    const withdraw = (cause: AutoPreplannedWithdrawal): AutoPlanAction => ({ kind: 'withdraw', id: live.id, cause });
    if (!day.employed) return withdraw('notEmployed');
    if (day.onLeave) return withdraw('onLeave');
    if (!day.working) return withdraw('dayChanged');
    if (day.shiftId !== live.autoShiftId) return withdraw('shiftChanged');
    const outdated = autoPlanOutdated(day, live), on = day.setting?.enabled === true;
    const changed = on && (day.setting!.startTime !== live.startTime || day.setting!.endTime !== live.endTime);
    if (!changed && !outdated) return NONE;
    // Switched off (or not started by this date): the plans that exist stay (D5), so one that is out of date is filed again
    // with its own times.
    const times = on ? timesOf(day.setting!.startTime, day.setting!.endTime) : timesOf(live.startTime, live.endTime);
    // A change on the day itself never leaves the date without a plan: when the new start has passed, the old plan stays.
    if (!times || !ahead(times.startTime)) return NONE;
    return { kind: 'replace', id: live.id, cause: outdated ?? 'timeChanged', shiftId: day.shiftId!, ...times };
  }
  if (!day.employed || day.onLeave || !day.working || !day.shiftId) return NONE;
  // An approved plan that was out of date when a person withdrew it had to go before Payroll could use the day; taking it back
  // says nothing against the overtime. Switched off since, the date keeps the plan it had (D5): with that plan's own times.
  const last = rows.findLast((row) => row.autoShiftId !== null);
  const again = last?.status === 'cancelled' && last.outdatedWhenWithdrawn && last.autoShiftId === day.shiftId ? last : null;
  const times = day.setting?.enabled ? timesOf(day.setting.startTime, day.setting.endTime) : timesOf(again?.startTime, again?.endTime);
  if (!times || !ahead(times.startTime)) return NONE;
  // The employee's own Self Overtime plan for the date wins, whatever became of it except a withdrawal. So does any request
  // of theirs still waiting that asks for overtime. A waiting clock correction does not: the two wait side by side.
  if (rows.some((row) => row.autoShiftId === null && (row.overtimeOnly ? row.status !== 'cancelled' : row.overtime && row.status === 'pending'))) return NONE;
  // Any other auto plan a person withdrew or cancelled is never filed again for that date.
  if (rows.some((row) => row.autoShiftId !== null && row.status === 'cancelled' && !row.outdatedWhenWithdrawn && !autoPreplannedWithdrawalCause(row.cancellationReason))) return NONE;
  return { kind: 'create', shiftId: day.shiftId, ...times };
}

/** An auto plan the job must leave although it no longer matches the employer or the Overtime Setting: approved, or waiting on
 *  a date where nothing can be filed again. HR decides; the shift page lists it, for a date that has passed until the payroll
 *  month that pays its overtime is closed. */
export function outdatedPlanLeft(day: AutoPlanDay, rows: readonly AutoPlanRow[], ahead: (startTime: string) => boolean): (AutoPlanRow & { outdated: 'settingChanged' | 'companyChanged' }) | null {
  const live = liveAutoPlan(rows);
  if (!live || (live.status !== 'approved' && live.status !== 'pending')) return null;
  const outdated = autoPlanOutdated(day, live);
  return outdated && autoPlanAction(day, rows, ahead).kind === 'none' ? { ...live, outdated } : null;
}

/** What starts a run: a save of the shift's setting, the nightly sweep, or a save of a Schedule Group's Overtime Setting. */
export const AUTO_PREPLANNED_TRIGGERS = ['setting', 'nightly', 'rules'] as const;
export type AutoPreplannedTrigger = (typeof AUTO_PREPLANNED_TRIGGERS)[number];

/** What one run of the job did, as the shift page and the bulk-job record keep it. */
export type AutoPreplannedRunResult = {
  from: string; to: string; trigger: AutoPreplannedTrigger;
  employees: number; created: number; withdrawn: number;
  /** Plans the job would have withdrawn but someone had just acted on. */
  kept: number;
  /** Dates that already held a request, an approved plan or counted overtime. */
  skipped: number;
  /** Dates an ordinary submission would refuse too (closed payroll, no approval workflow): listed in `refusals`. */
  refused: number;
  /** Dates that could not be worked on (a long import held the employee): listed too; the next run tries again. */
  failed: number;
  refusals: { code: string | null; date: string; message: string }[];
  /** Plans filed under an earlier Overtime Setting or employer that the job leaves to HR (approved, or their time has come).
   *  All of them; `outdatedPlans` names the first, those whose date has passed before the others. */
  outdated: number;
  outdatedPlans: { id: string; code: string | null; date: string; cause: 'settingChanged' | 'companyChanged'; approved: boolean }[];
  /** This run found something for HR that the run before it had not: the administrator is told once, not every night. */
  news: boolean;
};
export function isAutoPreplannedRunResult(value: unknown): value is AutoPreplannedRunResult {
  const r = value as AutoPreplannedRunResult | null;
  return !!r && typeof r === 'object' && typeof r.created === 'number' && typeof r.from === 'string' && Array.isArray(r.refusals);
}

/** What makes two problems the same one from night to night: the subject and the words without anything that carries a digit
 *  (a date, a reference, an Error ID). The window moves one day every night, so a date alone is never news. */
export const autoPreplannedCause = (subject: string, message: string) =>
  `${subject}|${message.replace(/\b(?:Error ID|reference) \S+/gi, '').replace(/\S*\d\S*/g, '').replace(/\s+/g, ' ').trim()}`;
