/**
 * c507f512 Stage 2 — what the Edit & Resubmit form opens with, worked out from the earlier application and today's
 * leave type and reasons. Pure, so the action that reads the figures and the form that shows them agree on the same
 * values. Nothing here decides whether the leave is allowed: the service does (core/leave-resubmission.ts).
 */
import { effectiveHalfDayEnds, halfDayEdgeOf, halfDayEndsOf, halfDayEndsOffered, type HalfDayEdge } from './half-day-ends';

export const LEAVE_DURATIONS = ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] as const;
export type LeaveDuration = (typeof LEAVE_DURATIONS)[number];

type EarlierLeave = { durationType: string; startDate: string; endDate: string; halfDayEdge: string | null };
type LeaveTypeToday = { durations: string[] | null; code?: string; borrowsBalance?: boolean };

/**
 * The earlier duration and half days as the form can show them. `type` is the chosen leave type, or null when the
 * earlier one can no longer be chosen; the earlier values then stay until the person picks a type.
 */
export function resubmissionDuration(earlier: EarlierLeave, type: LeaveTypeToday | null): {
  durationType: LeaveDuration;
  halfDayEdge: HalfDayEdge | null;
  /** The earlier duration is not offered for this type any more, so the form opens as Full Day. */
  durationLost: boolean;
  /** A half day on the first or last date is not offered for this type any more. */
  halfDayLost: boolean;
} {
  const known = LEAVE_DURATIONS.find((d) => d === earlier.durationType) ?? 'full_day';
  const ends = halfDayEndsOf(earlier.halfDayEdge);
  if (!type) return { durationType: known, halfDayEdge: halfDayEdgeOf(ends) ?? null, durationLost: false, halfDayLost: false };
  const durationType = known === 'full_day' || (type.durations ?? []).includes(known) ? known : 'full_day';
  const kept = effectiveHalfDayEnds(halfDayEndsOffered(type, durationType, earlier.startDate, earlier.endDate), ends);
  return {
    durationType,
    halfDayEdge: halfDayEdgeOf(kept) ?? null,
    durationLost: durationType !== known,
    halfDayLost: kept.start !== ends.start || kept.end !== ends.end,
  };
}

/**
 * The reason the form opens on. With a list of reasons, only a reason in it: the same one (even if it was renamed), or
 * one with the same wording; otherwise none, and `lost` is the wording that has to be replaced. Without a list, the
 * earlier wording in the typed box.
 */
export function resubmissionReason(
  earlier: { reason: string | null; leaveReasonId: string | null },
  reasons: readonly { id: string; name: string }[],
): { reason: string | null; lost: string | null } {
  const typed = earlier.reason?.trim() || null;
  if (reasons.length === 0) return { reason: typed, lost: null };
  const listed = reasons.find((r) => r.id === earlier.leaveReasonId) ?? reasons.find((r) => r.name === typed);
  return listed ? { reason: listed.name, lost: null } : { reason: null, lost: typed };
}
