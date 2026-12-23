/**
 * b19e17cd — which ends of a multi-day full-day leave are half days: the rules behind the two choices
 * (components/leave/half-day-edge-field.tsx), without the control, so a server action can ask the same question as the
 * form (c507f512 Edit & Resubmit opens the form with an earlier application's half days). Pure.
 */
export type HalfDayEdge = 'first' | 'last' | 'both';
/** Which ends of the leave are half days. */
export type HalfDayEnds = { start: boolean; end: boolean };
export const NO_HALF_DAY_ENDS: HalfDayEnds = { start: false, end: false };

/** The two choices a stored half_day_edge stands for. */
export function halfDayEndsOf(edge: string | null | undefined): HalfDayEnds {
  return { start: edge === 'first' || edge === 'both', end: edge === 'last' || edge === 'both' };
}

/** The value the service takes for two choices; undefined when neither end is a half day. */
export function halfDayEdgeOf(ends: HalfDayEnds): HalfDayEdge | undefined {
  return ends.start ? (ends.end ? 'both' : 'first') : ends.end ? 'last' : undefined;
}

type HalfDayType = { durations?: readonly string[] | null; code?: string | null; borrowsBalance?: boolean | null } | null | undefined;

/** Which ends of a full-day leave this leave type allows a half day on: the start when it has Second Half ticked and
 *  the end when it has First Half. None for Maternity Leave or the Emergency Leave decomposition, as the service
 *  refuses both. The form shows a choice for each of these, whatever the dates are, so nothing moves with the dates. */
export function halfDayEndsAllowed(type: HalfDayType, duration: string): HalfDayEnds {
  if (!type || duration !== 'full_day') return NO_HALF_DAY_ENDS;
  const code = (type.code ?? '').toUpperCase();
  if (code === 'MATERNITY' || (code === 'EMERGENCY' && !type.borrowsBalance)) return NO_HALF_DAY_ENDS;
  const durations = new Set(type.durations ?? []);
  return { start: durations.has('half_day_pm'), end: durations.has('half_day_am') };
}

/** Which of those can be chosen for these dates: only when the leave runs over more than one date. */
export function halfDayEndsOffered(type: HalfDayType, duration: string, start: string, end: string): HalfDayEnds {
  return start && end && end > start ? halfDayEndsAllowed(type, duration) : NO_HALF_DAY_ENDS;
}

/** The half days the form actually posts: the chosen ends that are on offer. */
export function effectiveHalfDayEnds(offered: HalfDayEnds, chosen: HalfDayEnds): HalfDayEnds {
  return { start: offered.start && chosen.start, end: offered.end && chosen.end };
}
