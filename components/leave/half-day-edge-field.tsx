'use client';

import { useTranslations } from 'next-intl';
import { Segmented } from '@/components/ui/segmented';

/**
 * b19e17cd — the two half-day choices of a multi-day full-day leave, one under each date: the start date is Full Day
 * or Second Half (PM), the end date is Full Day or First Half (AM), and both can be halves on one application (owner
 * decisions D1 and D4, 21 and 22 Dec 2026: the sides are fixed). Shared by the apply form (own and on behalf,
 * components/leave-duration-fields.tsx) and the pending-leave Edit dialog, so both offer exactly the same choices.
 * The service (core/leave.ts requestLeave / editLeaveRequest) is the real guard; this only hides what it would refuse.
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

/** One end's choice, placed under its own date in the two-column date grid. It is there whenever the leave type allows
 *  that half and greyed out until the end date is later, so clicking a date or a session moves nothing (revision 3). */
export function HalfDayEndField({
  side,
  allowed,
  offered,
  chosen,
  onChange,
}: {
  side: 'start' | 'end';
  allowed: HalfDayEnds;
  offered: HalfDayEnds;
  chosen: HalfDayEnds;
  onChange: (next: HalfDayEnds) => void;
}) {
  const t = useTranslations('leave');
  const half = effectiveHalfDayEnds(offered, chosen)[side];
  const start = side === 'start';
  // Always posted, so an edit that closes the choice (single date, another type) clears the half day explicitly.
  const posted = <input type="hidden" name={start ? 'startHalf' : 'endHalf'} value={half ? (start ? 'pm' : 'am') : ''} />;
  if (!allowed[side]) return posted;
  const hint = !offered[side] ? 'needsLaterEnd' : !half ? 'wholeDayHint' : start ? 'startPmHint' : 'endAmHint';
  const label = t(start ? 'halfDayEdge.startLabel' : 'halfDayEdge.endLabel');
  return (
    <div className={start ? 'col-start-1 flex flex-col gap-1.5' : 'col-start-2 flex flex-col gap-1.5'} data-half-day-end={side}>
      {posted}
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Segmented
        label={label}
        oneRow
        disabled={!offered[side]}
        value={half ? 'half' : 'full'}
        options={[
          { value: 'full', label: t('halfDayEdge.fullDay') },
          { value: 'half', label: t(start ? 'halfDayEdge.startPm' : 'halfDayEdge.endAm') },
        ]}
        onChange={(next) => onChange({ ...chosen, [side]: next === 'half' })}
      />
      {/* Every wording shares one place, so the line is as tall as the longest of them in this language. */}
      <p className="grid text-xs text-muted-foreground">
        {(['needsLaterEnd', 'wholeDayHint', start ? 'startPmHint' : 'endAmHint'] as const).map((key) => (
          <span key={key} aria-hidden={key !== hint} className={key === hint ? '[grid-area:1/1]' : 'invisible [grid-area:1/1]'}>
            {t(`halfDayEdge.${key}`)}
          </span>
        ))}
      </p>
    </div>
  );
}
