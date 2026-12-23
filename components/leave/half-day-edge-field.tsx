'use client';

import { useTranslations } from 'next-intl';
import { Segmented } from '@/components/ui/segmented';
import {
  NO_HALF_DAY_ENDS, effectiveHalfDayEnds, halfDayEdgeOf, halfDayEndsAllowed, halfDayEndsOf, halfDayEndsOffered,
  type HalfDayEdge, type HalfDayEnds,
} from '@/lib/half-day-ends';

/**
 * b19e17cd — the two half-day choices of a multi-day full-day leave, one under each date: the start date is Full Day
 * or Second Half (PM), the end date is Full Day or First Half (AM), and both can be halves on one application (owner
 * decisions D1 and D4, 21 and 22 Dec 2026: the sides are fixed). Shared by the apply form (own and on behalf,
 * components/leave-duration-fields.tsx) and the pending-leave Edit dialog, so both offer exactly the same choices.
 * The service (core/leave.ts requestLeave / editLeaveRequest) is the real guard; this only hides what it would refuse.
 * The rules live in lib/half-day-ends.ts, which a server action may also ask.
 */
export {
  NO_HALF_DAY_ENDS, effectiveHalfDayEnds, halfDayEdgeOf, halfDayEndsAllowed, halfDayEndsOf, halfDayEndsOffered,
  type HalfDayEdge, type HalfDayEnds,
};

/** One end's choice, placed under its own date in the two-column date grid. It is there whenever the leave type allows
 *  that half and greyed out until the end date is later, so clicking a date or a session moves nothing (revision 3). */
export function HalfDayEndField({
  side,
  allowed,
  offered,
  chosen,
  onChange,
  keepPlace = false,
}: {
  side: 'start' | 'end';
  allowed: HalfDayEnds;
  offered: HalfDayEnds;
  chosen: HalfDayEnds;
  onChange: (next: HalfDayEnds) => void;
  /** Stay, greyed out, where the leave type or its duration has no such choice, so a change of either moves nothing. */
  keepPlace?: boolean;
}) {
  const t = useTranslations('leave');
  const half = effectiveHalfDayEnds(offered, chosen)[side];
  const start = side === 'start';
  // Always posted, so an edit that closes the choice (single date, another type) clears the half day explicitly.
  const posted = <input type="hidden" name={start ? 'startHalf' : 'endHalf'} value={half ? (start ? 'pm' : 'am') : ''} />;
  if (!allowed[side] && !keepPlace) return posted;
  const hint = !allowed[side] ? 'notOffered' : !offered[side] ? 'needsLaterEnd' : !half ? 'wholeDayHint' : start ? 'startPmHint' : 'endAmHint';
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
        {([...(keepPlace ? (['notOffered'] as const) : []), 'needsLaterEnd', 'wholeDayHint', start ? 'startPmHint' : 'endAmHint'] as const).map((key) => (
          <span key={key} aria-hidden={key !== hint} className={key === hint ? '[grid-area:1/1]' : 'invisible [grid-area:1/1]'}>
            {t(`halfDayEdge.${key}`)}
          </span>
        ))}
      </p>
    </div>
  );
}
