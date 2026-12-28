import { EmployeeCode } from '@/components/ui';
import { CalendarButton } from '@/components/leave/leave-calendar-client';
import { calendarColor } from '@/components/leave/leave-calendar-colors';
import { leaveCalendarHref, type LeaveCalendarQuery } from '@/lib/leave-calendar';
import { durationLabel } from '@/lib/leave-duration';
import { cn } from '@/lib/utils';
import type { LeaveCalendarListRow } from '@/packs/leave/service';
import { dayText, spanText, type CalendarWords, type TypeById } from './text';

/** The colour of a leave type as a small square, always beside its name. */
export function ColorMark({ color, className }: { color: string | null; className?: string }) {
  return <span aria-hidden data-color={color ?? 'none'} className={cn('inline-block size-3 shrink-0 rounded-sm', calendarColor(color).mark, className)} />;
}

const cell = 'min-w-0 [overflow-wrap:anywhere]';

/** Board ff39792c — the List: each leave once, under the day it starts. Pressing one opens its details. */
export function CalendarList({ rows, query, words, typeOf, label }: { rows: LeaveCalendarListRow[]; query: LeaveCalendarQuery; words: CalendarWords; typeOf: TypeById; label: string }) {
  const { t, tLeave } = words, days = new Map<string, LeaveCalendarListRow[]>();
  for (const r of rows) days.set(r.from, [...(days.get(r.from) ?? []), r]);
  return (
    <div className="@container" role="group" aria-label={label} data-testid="leave-calendar-list">
      {[...days].map(([day, leaves]) => (
        <section key={day} aria-labelledby={`leave-day-${day}`} data-day={day}>
          <h3 id={`leave-day-${day}`} className="border-b border-border bg-muted/50 px-4 py-2 text-sm font-semibold">{dayText(words, day)}</h3>
          <ul>
            {leaves.map((r) => {
              const typeIds = [...new Set(r.leaves.map((l) => l.leaveTypeId))];
              const spans = [...new Set(r.leaves.map((l) => spanText(t, l.from, l.to)))];
              const durations = [...new Set(r.leaves.map((l) => durationLabel(tLeave, l.durationType, l.hours, l.halfDayEdge) ?? t('fullDay')))];
              return (
                <li key={r.id} className="border-b border-border last:border-b-0">
                  <CalendarButton id={`leave-row-${r.id}`} href={leaveCalendarHref(query, { leaveId: r.id })} data-leave-request={r.id} data-person={r.personId}
                    className="grid w-full grid-cols-1 gap-x-4 gap-y-1 px-4 py-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1.1fr)_minmax(0,1.7fr)_minmax(0,1.3fr)_minmax(0,1.3fr)] @3xl:items-center">
                    <span className={cell}><span className="font-medium">{r.name}</span> <EmployeeCode code={r.employeeCode} /></span>
                    <span className={cn(cell, 'text-muted-foreground @3xl:text-foreground')}>{r.department ?? '—'}</span>
                    <span className={cn(cell, 'flex flex-wrap items-center gap-x-3 gap-y-0.5')}>
                      {typeIds.map((id) => <span key={id} className="inline-flex min-w-0 items-center gap-2"><ColorMark color={typeOf(id).color} /><span className="min-w-0">{typeOf(id).name}</span></span>)}
                    </span>
                    <span className={cn(cell, 'tabular-nums')}>{spans.join(', ')}</span>
                    <span className={cell}>{durations.join(', ')}</span>
                  </CalendarButton>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
