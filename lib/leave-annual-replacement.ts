/**
 * a57a182b — APPROVED SICK LEAVE TAKES ITS DATES OUT OF APPROVED ANNUAL LEAVE (migration 11220,
 * docs/adr/2027-01-02-approved-sick-leave-replaces-annual-leave.md).
 *
 * `leave_type.replaces_annual_leave` is the tick "Replace approved Annual Leave on the same dates" in Application Rules. Nobody
 * reads the column by itself: `leaveTypeReplacesAnnualLeave` is the one question, asked by the submission, the edit, the preview,
 * the approval and the screens. The dates move at the last approval and never before (core/leave.ts replaceAnnualLeaveTx).
 *
 * Dependency-free but for its neighbours, so the engine, the screens and the phone's readers ask the same question.
 */
import { leaveTypeHasNoBalance } from './leave-entitlement-type';
import { splitSpanForCancellation, type WeightedDate } from './leave-span-split';
import { leaveTypeIs } from './leave-type-role';

type ReplacingType = { role?: string | null; code?: string | null; entitlementType?: string | null };

/** Why a leave type cannot have the tick: Annual Leave would replace itself; Emergency Leave is split into other leave types, and
 *  each of them keeps its own tick; a No Balance type takes nothing from a balance that a day could be charged to instead. */
export type ReplacesAnnualLeaveRefusal = 'annual' | 'emergency' | 'noBalance';
export function replacesAnnualLeaveRefusedFor(type: ReplacingType): ReplacesAnnualLeaveRefusal | null {
  if (leaveTypeIs(type, 'annual')) return 'annual';
  if (leaveTypeIs(type, 'emergency')) return 'emergency';
  return leaveTypeHasNoBalance(type) ? 'noBalance' : null;
}

/** Does approving an application of this leave type take its dates out of approved Annual Leave? A tick stored on a type that
 *  cannot have it does nothing, so a type changed to No Balance stops replacing and starts again when it is changed back. Every
 *  column is required: a read without one of them would answer "no" for a type that has the tick. */
export function leaveTypeReplacesAnnualLeave(
  type: { role: string | null; code: string; entitlementType: string | null; replacesAnnualLeave: boolean | null } | null | undefined,
): boolean {
  return type?.replacesAnnualLeave === true && replacesAnnualLeaveRefusedFor(type) === null;
}

/** The codes of a leave type without a role that is one of the three: the country pack's own, which lib/leave-type-role.ts reads as
 *  roles, and MC, the code of a customer's Medical Leave. Whole codes only, never a part of one and never a name. */
const STARTS_TICKED_ROLES = ['sick', 'hospitalization', 'maternity'] as const;
const STARTS_TICKED_CODES: ReadonlySet<string> = new Set([...STARTS_TICKED_ROLES.map((role) => role.toUpperCase()), 'MC']);

/** Whether a leave type starts with the tick on (owner decision D1). The same rule as migration 11220 applied to the types that
 *  were there, so a new customer and a new type are set up like them. HR can change it afterwards. */
export function leaveTypeStartsReplacingAnnualLeave(type: ReplacingType): boolean {
  if (replacesAnnualLeaveRefusedFor(type) !== null) return false;
  if (type.role != null && type.role !== '') return (STARTS_TICKED_ROLES as readonly string[]).includes(type.role);
  return STARTS_TICKED_CODES.has((type.code ?? '').toUpperCase());
}

/** What an application takes of one date. A date inside a longer full-day application is 'full', also on a half-day shift: the
 *  employee is away for all of it. */
export type LeaveDayPart = 'full' | 'am' | 'pm' | 'hourly';

/** The part each date of an application takes: its own duration on a single date, and the half day of its first or last date. */
export function leaveDayPart(
  leave: { durationType: string; startDate: string; endDate: string; halfDayEdge?: string | null }, date: string,
): LeaveDayPart {
  if (leave.durationType === 'half_day_am') return 'am';
  if (leave.durationType === 'half_day_pm') return 'pm';
  if (leave.durationType === 'hourly') return 'hourly';
  if (date === leave.startDate && (leave.halfDayEdge === 'first' || leave.halfDayEdge === 'both')) return 'pm';
  if (date === leave.endDate && (leave.halfDayEdge === 'last' || leave.halfDayEdge === 'both')) return 'am';
  return 'full';
}

/** Can two applications not both hold this date? Only the two halves of a day can. */
export const leaveDayPartsClash = (a: LeaveDayPart, b: LeaveDayPart): boolean => !((a === 'am' && b === 'pm') || (a === 'pm' && b === 'am'));

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Owner decision D4 — THE UNPAID DAYS GO FIRST. Annual Leave of which `charged` days came off the balance keeps the parts in
 * `kept` (their days, in date order). What is left uses the days already charged before any of it is unpaid, from the earliest
 * part on. The rest of the charge goes back to the balance.
 */
export function chargeRemainingLeave(charged: number, kept: readonly number[]): { parts: { charged: number; unpaid: number }[]; returned: number } {
  let left = Math.max(0, charged);
  const parts = kept.map((days) => {
    const own = round2(Math.min(days, left));
    left = round2(left - own);
    return { charged: own, unpaid: round2(days - own) };
  });
  return { parts, returned: left };
}

/** An application with the dates it charges (lib/leave-span-split.ts WeightedDate), in date order. */
export type CountedLeave = { durationType: string; startDate: string; endDate: string; halfDayEdge?: string | null; counted: readonly WeightedDate[] };

/**
 * What approving `leave` does to one approved Annual Leave application, worked out from the dates both of them charge. The approval
 * and both previews ask here, so what the employee and the approver are told is what happens.
 *
 * `charged` is what came off the balance; null where the reader may not see it, and then no figure is made up. `yearStart` is the
 * first day of the employee's leave year now: days go back to the year the Annual Leave started in, and one that is over may take
 * them away again under the carry forward rule (`closedYearDays`).
 */
export function annualLeavePlan(
  leave: CountedLeave, annual: CountedLeave & { charged: number | null; unpaid: number }, yearStart: string | null,
): { dates: string[]; halfDay: string[]; whole: boolean; days: number | null; unpaidDays: number; closedYearDays: number } {
  const charges = new Set(leave.counted.map((day) => day.date));
  const dates: string[] = [], halfDay: string[] = [];
  for (const { date } of annual.counted) {
    if (!charges.has(date)) continue;
    const part = leaveDayPart(leave, date);
    if (!leaveDayPartsClash(part, leaveDayPart(annual, date))) continue;
    // Owner decision D2: only a full day of Sick Leave replaces.
    (part === 'full' ? dates : halfDay).push(date);
  }
  // A half day or some hours of Annual Leave is one date: it goes as a whole.
  const whole = dates.length > 0 && dates.length === annual.counted.length;
  const { segments, cancelledSegmentIndexes } = splitSpanForCancellation(annual.counted, dates, { joinCancelled: true });
  const kept = segments.filter((_, i) => !cancelledSegmentIndexes.includes(i));
  const keptDays = kept.reduce((sum, part) => sum + part.days, 0);
  const unpaidDays = dates.length === 0 || annual.unpaid <= 0 ? 0 : round2(annual.unpaid - Math.max(0, keptDays - (annual.charged ?? 0)));
  if (dates.length === 0 || annual.charged === null) return { dates, halfDay, whole, days: dates.length === 0 ? 0 : null, unpaidDays: annual.charged === null ? 0 : unpaidDays, closedYearDays: 0 };
  const { parts, returned } = chargeRemainingLeave(annual.charged, kept.map((part) => part.days));
  // The charge of the whole leave is dated its first day, and each part that stays is charged on its own first day.
  const inClosedYear = yearStart === null || annual.startDate >= yearStart ? 0
    : annual.charged - parts.reduce((sum, part, i) => sum + (kept[i].from < yearStart ? part.charged : 0), 0);
  return { dates, halfDay, whole, days: returned, unpaidDays, closedYearDays: round2(Math.max(0, Math.min(returned, inClosedYear))) };
}

/** Why the leave cannot be approved (owner decisions D5, and D2 for the half day). A code, said in the reader's language. */
export const ANNUAL_REPLACEMENT_BLOCKS = ['emergency', 'closedPayroll', 'halfDay'] as const;
export type AnnualReplacementBlock = (typeof ANNUAL_REPLACEMENT_BLOCKS)[number];

/** A card of the AI Centre names one leave, and approving this one also replaces approved Annual Leave: the approver does that on
 *  Approvals, where they read which dates and how many days. Nothing was saved, and rejecting stays possible where they are. Both
 *  cards word it in the reader's language; this sentence is for everything else. */
export class LeaveApprovalNeedsApprovalsPageError extends Error {
  constructor() {
    super('Open Approvals to approve this leave, because it also replaces approved Annual Leave on the same dates.');
    this.name = 'LeaveApprovalNeedsApprovalsPageError';
  }
}

/** Why the replacement happened, as its events record it: a code, said in the reader's language. Maternity Leave is named and the
 *  other leave types are Sick Leave. Nothing about the illness is kept. */
export const ANNUAL_REPLACEMENT_REASONS = ['sick_leave_approved', 'maternity_leave_approved'] as const;
export type AnnualReplacementReason = (typeof ANNUAL_REPLACEMENT_REASONS)[number];
export const annualReplacementReasonOf = (type: ReplacingType): AnnualReplacementReason =>
  leaveTypeIs(type, 'maternity') ? 'maternity_leave_approved' : 'sick_leave_approved';

/** One approved Annual Leave application that an application of a ticked leave type meets, before the approval. An estimate: the
 *  approval works it out again under its locks. */
export type AnnualReplacementOverlap = {
  /** The period of the Annual Leave. With `inside`, only its part inside the application. */
  annualStart: string;
  annualEnd: string;
  /** The reader decides from outside the employee's line and is not told that the Annual Leave has other dates. */
  inside?: true;
  /** The dates that would be replaced, or that stop the approval (`block`), in order. Null: this reader is not told which, because
   *  the employee's working days are not theirs to read. */
  dates: string[] | null;
  /** The days that would go back to the balance. Null: worked out at the approval. */
  days: number | null;
  /** Of the dates replaced, the days that were unpaid and no longer are. */
  unpaidDays: number;
  /** Closed payroll is known only at the approval, so it is never said here. */
  block: Exclude<AnnualReplacementBlock, 'closedPayroll'> | null;
};
export type AnnualReplacementPreview = {
  overlaps: AnnualReplacementOverlap[];
  /** Of the days that would go back, those of a leave year that is over, and its last day. */
  closedYear: { days: number; endedOn: string } | null;
};

/** After the approval: what a stored application says about it. Null or empty where it has no part in one. */
export type AnnualReplacementMark = {
  /** Annual Leave whose dates went: the leave that took them, and why. */
  replacedBy: { id: string; reason: AnnualReplacementReason; startDate: string; endDate: string } | null;
  /** Approved Annual Leave that lost some of its dates: how many of its days, and the day the other leave was approved. */
  adjusted: { replaced: number; total: number; on: string | null } | null;
  /** The leave that took dates: the parts of Annual Leave it replaced, in date order. */
  replaced: { id: string; startDate: string; endDate: string }[];
};
