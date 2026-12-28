import type { ReactNode } from 'react';
import { Badge, EmployeeCode, btnGhost } from '@/components/ui';
import { CalendarButton } from '@/components/leave/leave-calendar-client';
import { formatDmy } from '@/lib/date-display';
import { leaveCalendarHref, type LeaveCalendarQuery } from '@/lib/leave-calendar';
import { durationText } from '@/lib/leave-application-status';
import { durationLabel } from '@/lib/leave-duration';
import { keysetPageState, keysetPagerHrefs } from '@/lib/pagination';
import { cn, initials } from '@/lib/utils';
import type { LeaveCalendarDayPanel, LeaveCalendarDetails } from '@/packs/leave/service';
import { ColorMark } from './list';
import { dayText, dmySpanText, partText, type CalendarWords, type TypeById } from './text';

type PanelProps = { query: LeaveCalendarQuery; words: CalendarWords; typeOf: TypeById };

/** Everybody away on one day. The number in its heading is the entries of that day on the calendar and its "+X more" together. */
export function DayPanel({ panel, query, words, typeOf }: PanelProps & { panel: LeaveCalendarDayPanel }) {
  const { t } = words;
  const state = keysetPageState(query.dayPage, panel.read, panel.rows.map((r) => r.personId));
  const steps = keysetPagerHrefs(state, (over) => leaveCalendarHref(query, { dayPage: over, leaveId: null }));
  const step = (key: 'previous' | 'next', href: string | null) => href
    ? <CalendarButton id={`leave-day-${key}`} href={href} inPanel className={btnGhost}>{t(`panel.${key}`)}</CalendarButton>
    : <span aria-disabled className={cn(btnGhost, 'pointer-events-none opacity-50')}>{t(`panel.${key}`)}</span>;
  if (panel.total === 0) return <p className="text-sm text-muted-foreground" data-testid="leave-calendar-day-empty">{t('panel.nobody')}</p>;
  return (
    <div data-testid="leave-calendar-day" data-day={panel.day} data-total={panel.total} className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('panel.pressPerson')}</p>
      <ul className="divide-y divide-border border-y border-border">
        {panel.rows.map((r) => (
          <li key={r.personId}>
            <CalendarButton id={`leave-person-${r.personId}`} href={leaveCalendarHref(query, { day: query.day, dayPage: query.dayPage, leaveId: r.leaves[0]!.requestId })} inPanel data-person={r.personId}
              className="flex w-full items-center gap-3 py-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block font-medium">{r.name}</span>
                {r.leaves.map((l, i) => (
                  <span key={i} className="block text-xs text-muted-foreground">
                    {i === 0 && r.employeeCode && <><EmployeeCode code={r.employeeCode} /> · </>}{typeOf(l.leaveTypeId).name}{l.part !== 'full' && <> · {partText(t, l)}</>}
                  </span>
                ))}
              </span>
              <span className="flex shrink-0 gap-1">{r.leaves.map((l, i) => <ColorMark key={i} color={typeOf(l.leaveTypeId).color} />)}</span>
            </CalendarButton>
          </li>
        ))}
      </ul>
      {(steps.prev || steps.next) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground" data-testid="leave-calendar-day-range">{t('panel.shown', { from: state.from, to: state.to, total: panel.total })}</span>
          <span className="flex gap-2">{step('previous', steps.prev)}{step('next', steps.next)}</span>
        </div>
      )}
    </div>
  );
}

/** One leave. No reason and no document: the reader does not read them. */
export function LeaveDetails({ details, query, words, typeOf }: PanelProps & { details: LeaveCalendarDetails }) {
  const { t, tLeave } = words;
  const under = [details.employeeCode, details.position].filter(Boolean).join(' · ');
  return (
    <div data-testid="leave-calendar-details" data-person={details.personId} className="space-y-5">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold">{initials(details.name)}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="block font-semibold" data-testid="leave-calendar-details-name">{details.name}</span>
          {under && <span className="block text-sm text-muted-foreground">{under}</span>}
        </span>
      </div>
      {details.leaves.map((l) => {
        const type = typeOf(l.leaveTypeId), edges = l.durationType === 'full_day' ? durationLabel(tLeave, l.durationType, l.hours, l.halfDayEdge) : null;
        const length = l.durationType !== 'full_day' ? durationText(t, { days: l.days ?? 0, durationType: l.durationType, hours: l.hours }) : l.days === null ? null
          : edges ? t('days', { days: l.days }) : t('daysFull', { days: l.days });
        const facts: [string, ReactNode][] = [
          [t('panel.leaveType'), <span key="type" className="inline-flex items-center gap-2"><ColorMark color={type.color} />{type.name}</span>],
          [t('panel.leaveDate'), l.runs.map((r) => <span key={r.from} className="block">{wholeDates(dmySpanText(t, r.from, r.to))}</span>)],
          ...(length === null && edges === null ? [] : [[t('panel.duration'), <span key="length">{length && <span className="block">{length}</span>}{edges && <span className="block text-xs font-normal text-muted-foreground">{edges}</span>}</span>] as [string, ReactNode]]),
          [t('panel.status'), <Badge key="status" variant={l.partial ? 'warning' : 'success'} className="normal-case">{t(l.partial ? 'panel.partiallyApproved' : 'panel.approved')}</Badge>],
        ];
        return (
          <div key={l.requestId} data-leave={l.requestId} className="space-y-3 border-t border-border pt-4">
            <dl className="grid grid-cols-[minmax(7rem,9rem)_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm">
              {facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="m-0 break-words font-medium">{value}</dd></div>)}
            </dl>
            {l.endsWithEmployment && <p className="text-sm text-muted-foreground">{t('panel.lastDay', { date: formatDmy(l.endsWithEmployment) })}</p>}
            {l.cancelling && <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm" data-testid="leave-calendar-cancelling">{t('panel.cancelling')}</p>}
          </div>
        );
      })}
      <p className="border-t border-border pt-4 text-sm text-muted-foreground">{t('panel.viewOnly')}</p>
      <BackToDay query={query} words={words} />
    </div>
  );
}

/** From a leave that was opened in the day panel, back to it. */
export function BackToDay({ query, words }: Pick<PanelProps, 'query' | 'words'>) {
  if (!query.day) return null;
  return <CalendarButton id="leave-back-to-day" href={leaveCalendarHref(query, { leaveId: null })} inPanel className={btnGhost}>{words.t('panel.back', { date: dayText(words, query.day) })}</CalendarButton>;
}

/** A date is never broken over two lines at its hyphen. */
const wholeDates = (value: string) => value.split(/(\d{2}-[A-Z][a-z]{2}-\d{4})/).map((part, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));
