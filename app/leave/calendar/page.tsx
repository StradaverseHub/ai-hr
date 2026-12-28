import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import Link from 'next/link';
import { CalendarDates, CalendarFilters, CalendarLink, CalendarRegion, LeaveCalendarDrawer, LeaveCalendarShell } from '@/components/leave/leave-calendar-client';
import { Pager } from '@/components/pager';
import { Card, PageHeader, btnGhost } from '@/components/ui';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { LEAVE_CALENDAR_MAX_PAGE, LEAVE_CALENDAR_PATH, LEAVE_CALENDAR_VIEWS, NO_LEAVE_CALENDAR_FILTERS, calendarPeriod, leaveCalendarHref, parseLeaveCalendarQuery, rangeProblem, steppedPeriod } from '@/lib/leave-calendar';
import { InquiryQueryError } from '@/lib/leave-inquiry-query';
import { isPhoneRequest } from '@/lib/phone-request';
import { keysetPageState, type KeysetHrefOver } from '@/lib/pagination';
import { companyContextForPage, scopedSession } from '@/lib/scope';
import { cn } from '@/lib/utils';
import { leaveCalendar, type LeaveCalendarScreen } from '@/packs/leave/service';
import { CalendarList, ColorMark } from './list';
import { CalendarMonth, CodeChip } from './month';
import { BackToDay, DayPanel, LeaveDetails } from './panels';
import { dayText, periodText, type CalendarWords, type TypeById } from './text';

/**
 * Board ff39792c — LEAVE › LEAVE CALENDAR (`/leave/calendar`): who is on approved leave, and when.
 *
 * For everybody who is signed in. An employee sees their own leave, a manager their reporting line as well, a department head
 * the people of the department, HR every employee of the companies they look after: core/leave-calendar.ts decides, for
 * everything on the page and everything that can be typed into its address.
 *
 * VIEW ONLY. No form on it posts, and no control changes a record. The reason and the document of a leave are not read at all.
 *
 * THE ADDRESS IS THE VIEW: the view, the period, the filters and the open panel. The whole screen is one read-only snapshot, so the
 * entries of a day, its "+X more" and its panel agree. Not the "Leave Calendar" inside Team Leave Tracker (/leave/tracker).
 */
export default async function LeaveCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { s: session, scopeIds } = await scopedSession();
  const [{ allowed }, t, tLeave, locale, sp, asked] = await Promise.all([companyContextForPage(session), getTranslations('leaveCalendar'), getTranslations('leave'), getLocale(), searchParams, headers()]);

  let query: ReturnType<typeof parseLeaveCalendarQuery>;
  let screen: LeaveCalendarScreen;
  try {
    query = parseLeaveCalendarQuery(sp, todayInKualaLumpur(), isPhoneRequest(asked));
    screen = await leaveCalendar(session, { allowedIds: allowed.map((c) => c.id), scopeIds }, query, locale);
  } catch (error) {
    if (!(error instanceof InquiryQueryError)) throw error;
    return (
      <div className="w-full space-y-4">
        <PageHeader title={t('title')} />
        <Card className="space-y-3 p-6">
          <p role="alert" className="text-sm">{t('invalidQuery')}</p>
          <Link href={LEAVE_CALENDAR_PATH} className={btnGhost}>{t('clearFilters')}</Link>
        </Card>
      </div>
    );
  }

  const words: CalendarWords = { t: (key, values) => t(key, values), tLeave: (key, values) => tLeave(key, values), locale };
  const types = new Map(screen.leaveTypes.map((type) => [type.id, type]));
  const typeOf: TypeById = (id) => types.get(id) ?? { code: '—', name: '—', color: null };
  const { view, range } = query, period = calendarPeriod(query), problem = rangeProblem(query);
  const heading = problem ? t('range', { from: dayText(words, period.from), to: dayText(words, period.to) }) : periodText(words, period.from, period.to);
  const label = t('gridLabel', { period: heading });
  const step = (by: -1 | 1) => leaveCalendarHref(query, { period: steppedPeriod(query, by) });
  const stepCls = cn(btnGhost, 'size-9 shrink-0 px-0 text-base');
  const list = screen.list, pageState = list ? keysetPageState(query.page, list.read, list.rows.map((r) => r.id)) : null;
  const { dayPanel, details } = screen;
  const notice = screen.unavailable ? t('unavailable') : problem ? t(`problem.${problem}`) : null;

  return (
    <LeaveCalendarShell>
      <div className="w-full space-y-4">
        <PageHeader title={t('title')} />

        <Card className="p-4">
          <CalendarFilters query={query} people={screen.seesOthers ? screen.people : null} organisation={screen.organisation}
            types={[...screen.leaveTypes].sort((a, b) => Number(b.active) - Number(a.active)).map(({ id, name, active }) => ({ id, name, active }))} />
        </Card>

        <CalendarDates query={query} from={period.from} to={period.to} />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="leave-calendar-controls">
          <nav aria-label={t('nav.label')} className="flex shrink-0 items-center gap-2">
            <CalendarLink href={step(-1)} label={t(range ? 'nav.previousPeriod' : view === 'week' ? 'nav.previousWeek' : 'nav.previousMonth')} className={stepCls} testId="leave-calendar-previous"><span aria-hidden>‹</span></CalendarLink>
            <CalendarLink href={leaveCalendarHref(query, { period: { date: query.today, range: null } })} className={btnGhost} testId="leave-calendar-today">{t('nav.today')}</CalendarLink>
            <CalendarLink href={step(1)} label={t(range ? 'nav.nextPeriod' : view === 'week' ? 'nav.nextWeek' : 'nav.nextMonth')} className={stepCls} testId="leave-calendar-next"><span aria-hidden>›</span></CalendarLink>
          </nav>
          {/* Always two lines tall, so a longer period moves nothing below it. It has a row of its own until there is room beside the buttons. */}
          <h2 id="leave-calendar-period" tabIndex={-1} aria-live="polite" className="order-last flex min-h-12 w-full min-w-0 items-center text-lg font-semibold leading-6 outline-none lg:order-none lg:w-auto lg:flex-1">{heading}</h2>
          <nav aria-label={t('view.label')} className="ml-auto flex shrink-0 divide-x divide-input overflow-hidden rounded-md border border-input">
            {LEAVE_CALENDAR_VIEWS.map((choice) => (
              <CalendarLink key={choice} href={leaveCalendarHref(query, { view: choice })} current={view === choice} testId={`leave-calendar-view-${choice}`}
                className={cn('inline-flex h-11 items-center px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:h-9 sm:px-4',
                  view === choice ? 'bg-foreground text-background' : 'bg-card hover:bg-accent')}>
                {t(`view.${choice}`)}
              </CalendarLink>
            ))}
          </nav>
        </div>

        <CalendarRegion>
          {notice ? (
            <Card className="space-y-3 p-6" data-testid="leave-calendar-notice">
              <p role="alert" className="text-sm">{notice}</p>
              {screen.unavailable && <Link href={leaveCalendarHref(query, NO_LEAVE_CALENDAR_FILTERS)} className={btnGhost}>{t('clearFilters')}</Link>}
            </Card>
          ) : screen.days ? (
            <div className="space-y-3">
              <CalendarMonth days={screen.days} query={query} month={view === 'week' ? null : period.from.slice(0, 7)} words={words} typeOf={typeOf} named={screen.seesOthers} label={label} />
              <ul aria-label={t('key.label')} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground" data-testid="leave-calendar-key">
                {screen.leaveTypes.filter((type) => type.active).map((type) => (
                  <li key={type.id} className="inline-flex max-w-full items-center gap-1.5"><ColorMark color={type.color} /><span className="font-medium text-foreground">{type.code}</span><span className="min-w-0 truncate">{type.name}</span></li>
                ))}
                <li className="inline-flex items-center gap-1.5"><CodeChip>AM</CodeChip>{t('key.morning')}</li>
                <li className="inline-flex items-center gap-1.5"><CodeChip>PM</CodeChip>{t('key.afternoon')}</li>
                <li>{t('key.approvedOnly')}</li>
              </ul>
            </div>
          ) : (
            <Card className="min-w-0 overflow-hidden">
              {list!.rows.length > 0
                ? <CalendarList rows={list!.rows} query={query} words={words} typeOf={typeOf} label={label} />
                : <p className="p-6 text-sm text-muted-foreground" data-testid="leave-calendar-empty">{t('empty')}</p>}
              <div className="border-t border-border"><Pager state={pageState!} hrefFor={(over: KeysetHrefOver) => leaveCalendarHref(query, { page: over })} maxPageSize={LEAVE_CALENDAR_MAX_PAGE} /></div>
            </Card>
          )}
        </CalendarRegion>
      </div>

      <LeaveCalendarDrawer
        panel={query.leaveId ? `leave:${query.leaveId}` : query.day ? `day:${query.day}:${query.dayPage.after ?? query.dayPage.before ?? ''}` : null}
        day={query.day ?? null}
        leaveId={query.leaveId ?? null}
        title={query.leaveId ? t('panel.title') : query.day ? dayText(words, query.day) : ''}
        description={query.leaveId || !dayPanel ? null : t('panel.people', { count: dayPanel.total })}
        closeHref={leaveCalendarHref(query, { day: null, leaveId: null })}
        closeLabel={t('panel.close')}
      >
        {query.leaveId ? (details ? <LeaveDetails details={details} query={query} words={words} typeOf={typeOf} />
          : <div className="space-y-4"><p className="text-sm text-muted-foreground" data-testid="leave-calendar-unavailable">{t('panel.unavailable')}</p><BackToDay query={query} words={words} /></div>)
          : query.day ? (dayPanel ? <DayPanel panel={dayPanel} query={query} words={words} typeOf={typeOf} /> : <p className="text-sm text-muted-foreground">{t('unavailable')}</p>) : null}
      </LeaveCalendarDrawer>
    </LeaveCalendarShell>
  );
}
