'use client';

import { useTranslations } from 'next-intl';

/**
 * b19e17cd stage 1 — the "Half day" choice of a multi-day full-day leave: None, "First day: afternoon off" or
 * "Last day: morning off" (owner decision D1, 21 Dec 2026: the sides are fixed). Shared by the apply form (own and
 * on behalf, components/leave-duration-fields.tsx) and the pending-leave Edit dialog, so both offer exactly the same
 * choices. The service (core/leave.ts requestLeave / editLeaveRequest) is the real guard; this only hides what it
 * would refuse.
 */
export type HalfDayEdge = 'first' | 'last';
export type HalfDayEdgeChoice = '' | HalfDayEdge;

/** Which edges a leave type offers: 'first' (afternoon off) needs Second Half ticked, 'last' (morning off) needs
 *  First Half. None for Maternity Leave or the Emergency Leave decomposition, as the service refuses both. */
export function halfDayEdgeOptions(
  type: { durations?: readonly string[] | null; code?: string | null; borrowsBalance?: boolean | null } | null | undefined,
): HalfDayEdge[] {
  if (!type) return [];
  const code = (type.code ?? '').toUpperCase();
  if (code === 'MATERNITY' || (code === 'EMERGENCY' && !type.borrowsBalance)) return [];
  const durations = new Set(type.durations ?? []);
  const out: HalfDayEdge[] = [];
  if (durations.has('half_day_pm')) out.push('first');
  if (durations.has('half_day_am')) out.push('last');
  return out;
}

/** The edge the form actually posts: only on a full-day span over more than one date, and only an offered one. */
export function effectiveHalfDayEdge(
  type: Parameters<typeof halfDayEdgeOptions>[0],
  duration: string,
  start: string,
  end: string,
  value: HalfDayEdgeChoice,
): HalfDayEdgeChoice {
  if (duration !== 'full_day' || !start || !end || !(end > start) || value === '') return '';
  return halfDayEdgeOptions(type).includes(value) ? value : '';
}

export function HalfDayEdgeField({
  type,
  duration,
  start,
  end,
  value,
  onChange,
  className,
}: {
  type: Parameters<typeof halfDayEdgeOptions>[0];
  duration: string;
  start: string;
  end: string;
  value: HalfDayEdgeChoice;
  onChange: (next: HalfDayEdgeChoice) => void;
  className?: string;
}) {
  const t = useTranslations('leave');
  const options = halfDayEdgeOptions(type);
  const shown = duration === 'full_day' && !!start && !!end && end > start && options.length > 0;
  // Always posted, so an edit that hides the choice (single date, another type) clears the edge explicitly.
  if (!shown) return <input type="hidden" name="halfDayEdge" value="" />;
  const effective = effectiveHalfDayEdge(type, duration, start, end, value);
  const choices: HalfDayEdgeChoice[] = ['', ...options];
  return (
    <fieldset className={className}>
      <legend className="text-xs font-medium text-muted-foreground">{t('halfDayEdge.label')}</legend>
      <div role="radiogroup" className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
        {choices.map((choice) => (
          <label key={choice || 'none'} className="flex items-center gap-2">
            <input
              type="radio"
              name="halfDayEdge"
              value={choice}
              className="accent-primary"
              checked={effective === choice}
              onChange={() => onChange(choice)}
            />
            {t(choice === '' ? 'halfDayEdge.none' : `halfDayEdge.${choice}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
