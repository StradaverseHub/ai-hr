/**
 * Board ff39792c — Leave > Leave Calendar: what the address asks for, the period it shows, and how the days of one week
 * become the bars on the screen.
 *
 * A CLIENT-SAFE LEAF (no db, no core imports). The reader, and who may see whom, is core/leave-calendar.ts; the page is
 * app/leave/calendar. Not lib/leave-calendar-range.ts's dashboard calendar (Team Leave Tracker), from which only the date
 * arithmetic is shared.
 *
 * The address is the view, so a link can be shared. It never carries authority: what it names is looked up inside the
 * opener's own scope. A malformed value is refused, never ignored: a filter that is dropped shows more than was asked for.
 */
import { formatDmy } from './date-display';
import { InquiryQueryError, inquiryDate, type InquiryParams } from './leave-inquiry-query';
import { mondayOfIso, shiftMonthIso } from './leave-calendar-range';
import { parseKeysetPageQuery, type KeysetHrefOver, type KeysetPageQuery } from './pagination';

export const LEAVE_CALENDAR_PATH = '/leave/calendar';
export const LEAVE_CALENDAR_VIEWS = ['month', 'week', 'list'] as const;
export type LeaveCalendarView = (typeof LEAVE_CALENDAR_VIEWS)[number];
/** People drawn on one day of Month and Week before "+X more". */
export const LEAVE_CALENDAR_DAY_SHOWN = 3;
/** The longest range the List reads: one year, a leap year included. */
export const LEAVE_CALENDAR_LIST_DAYS = 366;
/** The longest page of the List. "All rows" is not offered. */
export const LEAVE_CALENDAR_MAX_PAGE = 200;
/** People in one page of the day panel. */
export const LEAVE_CALENDAR_DAY_PAGE = 50;
/** The most employees chosen together. The address has to hold them. */
export const LEAVE_CALENDAR_MAX_PEOPLE = 20;
/** The longest text of the employee search. */
export const LEAVE_CALENDAR_SEARCH_MAX = 100;
/** Employees one search answers. */
export const LEAVE_CALENDAR_SEARCH_ROWS = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addIsoDays = (iso: string, days: number): string => new Date(ms(iso) + days * DAY_MS).toISOString().slice(0, 10);
export const isoDaysBetween = (from: string, to: string): number => Math.round((ms(to) - ms(from)) / DAY_MS);
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const monthEnd = (iso: string) => addIsoDays(shiftMonthIso(iso, 1), -1);

/** What narrows the calendar. Company, department and team are HR's; a choice outside the opener's own ones lists nothing. */
export type LeaveCalendarFilters = {
  /** Employments, in the order they were chosen. None: everybody the person may see. */
  people: readonly string[];
  companyId?: string;
  departmentId?: string;
  /** A team has no record of its own: it is the text on the employee's assignment details. */
  team?: string;
  leaveTypeId?: string;
};
export type LeaveCalendarQuery = LeaveCalendarFilters & {
  view: LeaveCalendarView;
  /** Opened on a phone: the List is the view an address without one opens. */
  phone: boolean;
  /** The day the period is built around. */
  date: string;
  /** Today, on the HR calendar: the address leaves a period out when it is today's. */
  today: string;
  /** From and To, when they were chosen. Only the List has them. */
  range: { from: string; to: string } | null;
  page: KeysetPageQuery;
  /** The day whose panel is open, and the page of it. */
  day?: string;
  dayPage: KeysetPageQuery;
  /** The leave whose details are open: one of its requests. */
  leaveId?: string;
};

export function parseLeaveCalendarQuery(sp: InquiryParams, today: string, phone = false): LeaveCalendarQuery {
  const one = (key: string) => {
    const value = sp[key];
    if (Array.isArray(value)) throw new InquiryQueryError(`Repeated ${key}`);
    return value?.trim() || undefined;
  };
  const id = (key: string) => {
    const value = one(key);
    if (value !== undefined && !UUID.test(value)) throw new InquiryQueryError(`Invalid ${key}`);
    return value?.toLowerCase();
  };
  const day = (key: string) => {
    const value = one(key);
    // Four digits of a real year: the arithmetic below, and the database, need no more.
    if (value !== undefined && (!inquiryDate(value) || value < '1900-01-01' || value > '2999-12-31')) throw new InquiryQueryError(`Invalid ${key}`);
    return value;
  };
  const from = day('from'), to = day('to');
  if ((from === undefined) !== (to === undefined)) throw new InquiryQueryError('Invalid date range');
  const range = from !== undefined && to !== undefined ? { from, to } : null;
  // Choosing dates opens the List: Month always shows one whole month, and Week one whole week.
  const view = one('view') ?? (range || phone ? 'list' : 'month');
  if (!(LEAVE_CALENDAR_VIEWS as readonly string[]).includes(view) || (range && view !== 'list')) throw new InquiryQueryError('Invalid view');
  const size = one('size'), people = [...new Set((one('people') ?? '').toLowerCase().split(',').filter(Boolean))], team = one('team');
  if (people.some((employment) => !UUID.test(employment)) || people.length > LEAVE_CALENDAR_MAX_PEOPLE) throw new InquiryQueryError('Invalid people');
  if (team !== undefined && team.length > 200) throw new InquiryQueryError('Invalid team');
  return {
    view: view as LeaveCalendarView,
    phone,
    date: range?.from ?? day('date') ?? today,
    today,
    range,
    people,
    companyId: id('company'),
    departmentId: id('department'),
    team,
    leaveTypeId: id('type'),
    page: parseKeysetPageQuery({ page: one('page'), size: size === 'all' ? undefined : size, after: id('after'), before: id('before'), last: one('last') }),
    day: day('day'),
    dayPage: { ...parseKeysetPageQuery({ page: one('dayPage'), after: id('dayAfter'), before: id('dayBefore') }), size: LEAVE_CALENDAR_DAY_PAGE, limit: LEAVE_CALENDAR_DAY_PAGE },
    leaveId: id('leave'),
  };
}

/** The From and To that cannot be listed: the wrong way round, or longer than one year. The fields stay, so they can be put right. */
export function rangeProblem(query: Pick<LeaveCalendarQuery, 'range'>): 'order' | 'long' | null {
  if (!query.range) return null;
  const { from, to } = query.range;
  return from > to ? 'order' : isoDaysBetween(from, to) >= LEAVE_CALENDAR_LIST_DAYS ? 'long' : null;
}

/** `from`..`to` is the period in the heading. Month reads whole weeks (`readFrom`..`readTo`), so its first and last week are full. */
export type LeaveCalendarPeriod = { from: string; to: string; readFrom: string; readTo: string };
export function calendarPeriod({ view, date, range }: Pick<LeaveCalendarQuery, 'view' | 'date' | 'range'>): LeaveCalendarPeriod {
  const { from, to } = range ?? (view === 'week' ? { from: mondayOfIso(date), to: addIsoDays(mondayOfIso(date), 6) } : { from: monthStart(date), to: monthEnd(date) });
  return view === 'month' ? { from, to, readFrom: mondayOfIso(from), readTo: addIsoDays(mondayOfIso(to), 6) } : { from, to, readFrom: from, readTo: to };
}

const isWholeMonths = (from: string, to: string) => from === monthStart(from) && to === monthEnd(to);
/** The period before or after this one, of the same length. A range of whole months steps by whole months. */
export function steppedPeriod(query: Pick<LeaveCalendarQuery, 'view' | 'date' | 'range'>, by: -1 | 1): Pick<LeaveCalendarQuery, 'date' | 'range'> {
  if (!query.range) return { date: query.view === 'week' ? addIsoDays(mondayOfIso(query.date), by * 7) : shiftMonthIso(query.date, by), range: null };
  const { from, to } = query.range;
  if (isWholeMonths(from, to)) {
    const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    const next = shiftMonthIso(from, by * months);
    return { date: next, range: { from: next, to: monthEnd(shiftMonthIso(next, months - 1)) } };
  }
  const days = isoDaysBetween(from, to) + 1;
  return { date: addIsoDays(from, by * days), range: { from: addIsoDays(from, by * days), to: addIsoDays(to, by * days) } };
}

export type AddressOver = {
  view?: LeaveCalendarView;
  period?: Pick<LeaveCalendarQuery, 'date' | 'range'>;
  people?: readonly string[];
  companyId?: string | null;
  departmentId?: string | null;
  team?: string | null;
  leaveTypeId?: string | null;
  page?: Partial<KeysetHrefOver> | null;
  day?: string | null;
  dayPage?: Partial<KeysetHrefOver> | null;
  leaveId?: string | null;
};
/** Previous, Next, Today or a view, as a change of the view it is pressed in. */
export type CalendarMove = 'previous' | 'next' | 'today' | LeaveCalendarView;
export const calendarMove = (from: LeaveCalendarQuery, move: CalendarMove): AddressOver =>
  move === 'previous' || move === 'next' ? { period: steppedPeriod(from, move === 'next' ? 1 : -1) } : move === 'today' ? { period: { date: from.today, range: null } } : { view: move };
const FILTERS = ['people', 'companyId', 'departmentId', 'team', 'leaveTypeId'] as const;
/** Everybody and every leave type again. */
export const NO_LEAVE_CALENDAR_FILTERS = { people: [], companyId: null, departmentId: null, team: null, leaveTypeId: null } as const satisfies AddressOver;
/** This view's address with something changed. Another period, view or filter starts from its first row and closes the panel. */
export function leaveCalendarHref(query: LeaveCalendarQuery, over: AddressOver = {}): string {
  const fresh = over.view !== undefined || over.period !== undefined || FILTERS.some((key) => over[key] !== undefined);
  const view = over.view ?? query.view;
  const { date, range: chosen } = over.period ?? query;
  const range = view === 'list' ? chosen : null;
  const pick = <K extends 'page' | 'dayPage'>(key: K, reset: boolean): Partial<KeysetHrefOver> => {
    const next = over[key], now = query[key];
    if (next === null || (next === undefined && reset)) return {};
    return next ?? { page: now.page, after: now.after, before: now.before, last: now.last };
  };
  const at = pick('page', fresh), size = at.size ?? query.page.size;
  const day = over.day !== undefined ? over.day : fresh ? null : query.day;
  const dayAt = pick('dayPage', fresh || (over.day !== undefined && over.day !== query.day));
  const leaveId = over.leaveId !== undefined ? over.leaveId : fresh || over.day !== undefined || over.page !== undefined ? null : query.leaveId;
  const filter = <K extends 'companyId' | 'departmentId' | 'team' | 'leaveTypeId'>(key: K) => (over[key] === undefined ? query[key] : over[key]);
  const out = new URLSearchParams();
  const set = (key: string, value: string | number | undefined | null) => { if (value) out.set(key, String(value)); };
  // Only Month is left out, and not on a phone, where an address without a view opens the List.
  set('view', view === 'month' && !query.phone ? undefined : view);
  const start = view === 'week' ? mondayOfIso : monthStart;
  if (range) { set('from', range.from); set('to', range.to); }
  else if (start(date) !== start(query.today)) set('date', start(date));
  set('people', (over.people ?? query.people).join(','));
  set('company', filter('companyId')); set('department', filter('departmentId')); set('team', filter('team'));
  set('type', filter('leaveTypeId'));
  if (view === 'list') {
    set('size', size === 25 ? undefined : size);
    set('page', at.page); set('after', at.after); set('before', at.before); set('last', at.last ? '1' : undefined);
  }
  if (day) {
    set('day', day);
    set('dayPage', dayAt.page); set('dayAfter', dayAt.after); set('dayBefore', dayAt.before);
  }
  set('leave', leaveId);
  const qs = out.toString();
  return qs ? `${LEAVE_CALENDAR_PATH}?${qs}` : LEAVE_CALENDAR_PATH;
}

// ── One person's leave on one day ────────────────────────────────────────────────────────────────────────────────────

/** How much of the day it takes. */
export type DayPart = 'full' | 'am' | 'pm' | 'hours';
/** What a request says about its length, as it is stored. */
export type StoredDuration = { startDate: string; endDate: string; durationType: string; halfDayEdge: string | null; hours: number | null };

/** The part of `day` a request takes. A half day at the start of a span is its afternoon; at the end, its morning. */
export function dayPartOf(r: StoredDuration, day: string): DayPart {
  if (r.durationType === 'half_day_am') return 'am';
  if (r.durationType === 'half_day_pm') return 'pm';
  if (r.durationType === 'hourly') return 'hours';
  if (day === r.startDate && (r.halfDayEdge === 'first' || r.halfDayEdge === 'both')) return 'pm';
  if (day === r.endDate && (r.halfDayEdge === 'last' || r.halfDayEdge === 'both')) return 'am';
  return 'full';
}

/** One leave type of a person's day. `from`..`to` are the approved dates it belongs to. */
export type DayLeave = { requestId: string; leaveTypeId: string; part: DayPart; hours: number | null; from: string; to: string };
/** One person on one day: once, whatever number of leave types they have on it. */
export type DayPerson = { personId: string; name: string; leaves: DayLeave[] };
/** A day of the grid: the people drawn, in order, and how many are away in all. */
export type CalendarDay = { day: string; total: number; shown: DayPerson[] };

/** One bar: the same person with the same leave on days that follow each other in one week. */
export type WeekBar = DayPerson & { key: string; from: string; to: string; column: number; span: number; lane: number };
export type CalendarWeek = { days: { day: string; total: number; more: number }[]; bars: WeekBar[] };

/** The day in short, "AL" or "AL PM" or "AL 2h": a second sign beside the colour. */
export const dayCode = (code: string, leave: Pick<DayLeave, 'part' | 'hours'>): string =>
  leave.part === 'am' ? `${code} AM` : leave.part === 'pm' ? `${code} PM` : leave.part === 'hours' && leave.hours !== null ? `${code} ${leave.hours}h` : code;

const sameLeave = (a: DayPerson, b: DayPerson) => {
  const sign = (p: DayPerson) => p.leaves.map((l) => `${l.requestId}|${l.part}|${l.from}|${l.to}`).join(',');
  return a.personId === b.personId && sign(a) === sign(b);
};

/**
 * The days of the grid as weeks of bars. A person keeps their row from one day to the next, so a bar is straight. At most
 * LEAVE_CALENDAR_DAY_SHOWN people are drawn on a day, so a free row is always there for the ones who start on it.
 */
export function calendarWeeks(days: readonly CalendarDay[]): CalendarWeek[] {
  const weeks: CalendarWeek[] = [];
  for (let at = 0; at < days.length; at += 7) {
    const week = days.slice(at, at + 7), bars: WeekBar[] = [];
    let before = new Map<string, WeekBar>();
    week.forEach((d, column) => {
      const now = new Map<string, WeekBar>();
      const taken = new Set(d.shown.flatMap((p) => before.get(p.personId)?.lane ?? []));
      for (const person of d.shown) {
        const last = before.get(person.personId);
        if (last && sameLeave(last, person)) {
          last.to = d.day; last.span += 1;
          now.set(person.personId, last);
          continue;
        }
        let lane = last?.lane ?? 0;
        if (!last) { while (taken.has(lane)) lane += 1; taken.add(lane); }
        const bar: WeekBar = { ...person, key: `${person.personId}-${d.day}`, from: d.day, to: d.day, column, span: 1, lane };
        bars.push(bar);
        now.set(person.personId, bar);
      }
      before = now;
    });
    weeks.push({ days: week.map((d) => ({ day: d.day, total: d.total, more: d.total - d.shown.length })), bars });
  }
  return weeks;
}

// ── What the screen prints ───────────────────────────────────────────────────────────────────────────────────────────

/** "11 Jan": the start of formatDmy's own "11-Jan-2027", so a month is written one way on the page. */
export const shortDay = (iso: string): string => {
  const [day, month] = formatDmy(iso).split('-');
  return `${Number(day)} ${month}`;
};
/** The two ends of a span as short as they can be read: "11" and "12 Jan"; "30 Jan" and "2 Feb"; "28 Dec 2026" and "3 Jan 2027". */
export function shortSpan(from: string, to: string): { from: string; to: string } {
  if (from.slice(0, 4) !== to.slice(0, 4)) return { from: `${shortDay(from)} ${from.slice(0, 4)}`, to: `${shortDay(to)} ${to.slice(0, 4)}` };
  if (from.slice(0, 7) !== to.slice(0, 7)) return { from: shortDay(from), to: shortDay(to) };
  return { from: String(Number(from.slice(8))), to: shortDay(to) };
}
