/** Board ff39792c — Leave > Leave Calendar without a database: what its address means, which days a period reads, how the days
 * of a week become bars, how much of a day a stored request takes, and its words in the six languages. */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { barLabel, dayText, partText, periodText, spanText, type CalendarWords } from '../app/leave/calendar/text';
import { calendarColor } from '../components/leave/leave-calendar-colors';
import { locales } from '../i18n/config';
import { LEAVE_CALENDAR_DAY_PAGE, LEAVE_CALENDAR_MAX_PEOPLE, NO_LEAVE_CALENDAR_FILTERS, addIsoDays, calendarPeriod, calendarWeeks, dayCode, dayPartOf, isoDaysBetween, leaveCalendarHref, parseLeaveCalendarQuery, rangeProblem, shortDay, shortSpan, steppedPeriod,
  type CalendarDay, type DayLeave, type DayPerson, type StoredDuration } from '../lib/leave-calendar';
import { InquiryQueryError } from '../lib/leave-inquiry-query';
import { LEAVE_COLOR_TOKENS } from '../lib/leave-visual';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { isPhoneRequest } from '../lib/phone-request';

const TODAY = '2027-01-13';
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const parse = (sp: Record<string, string | string[]> = {}) => parseLeaveCalendarQuery(sp, TODAY);
const params = (href: string) => Object.fromEntries(new URL(href, 'http://x').searchParams.entries());

describe('the address', () => {
  it('opens on this month, as a month', () => {
    const q = parse();
    expect([q.view, q.date, q.range, q.leaveTypeId, q.day, q.leaveId, q.page.limit]).toEqual(['month', TODAY, null, undefined, undefined, undefined, 25]);
    expect(leaveCalendarHref(q)).toBe('/leave/calendar');
  });

  it('refuses what is malformed, and never drops it: a filter that is dropped shows more than was asked for', () => {
    for (const sp of [{ type: 'annual' }, { type: `${A}'` }, { leave: '1' }, { day: '2027-02-30' }, { day: '13-01-2027' }, { date: '0002-01-01' }, { date: '9999-12-31' }, { view: 'year' }, { from: '2027-01-01' }, { to: '2027-01-01' },
      { from: '2027-01-01', to: '2027-01-31', view: 'month' }, { type: [A, B] }, { day: ['2027-01-01', '2027-01-02'] }, { after: 'x' }, { dayAfter: 'x' },
      { people: `${A},x` }, { people: Array.from({ length: LEAVE_CALENDAR_MAX_PEOPLE + 1 }, (_, i) => A.slice(0, -2) + String(i + 10)).join(',') }, { company: 'x' }, { department: 'x' }, { team: 'x'.repeat(201) }, { from: '2027-01-01', to: '2027-01-31', view: 'week' }] as Record<string, string | string[]>[])
      expect(() => parse(sp), JSON.stringify(sp)).toThrow(InquiryQueryError);
  });

  it('From and To open the List (D3), and "all rows" is not a page', () => {
    expect(parse({ from: '2027-01-05', to: '2027-02-04' })).toMatchObject({ view: 'list', range: { from: '2027-01-05', to: '2027-02-04' }, date: '2027-01-05' });
    expect(parse({ view: 'list', size: 'all' }).page.limit).toBe(25);
    expect(parse({ day: '2027-01-11' }).dayPage.limit).toBe(LEAVE_CALENDAR_DAY_PAGE);
  });

  it('another period, view or type starts at the first row and closes the panel; a page keeps everything else', () => {
    const q = parse({ view: 'list', type: A, page: '2', after: B, day: '2027-01-11', leave: B });
    expect(params(leaveCalendarHref(q))).toEqual({ view: 'list', type: A, page: '2', after: B, day: '2027-01-11', leave: B });
    expect(params(leaveCalendarHref(q, { view: 'month' }))).toEqual({ type: A });
    expect(params(leaveCalendarHref(q, { leaveTypeId: null }))).toEqual({ view: 'list' });
    expect(params(leaveCalendarHref(q, { period: { date: '2027-03-09', range: null } }))).toEqual({ view: 'list', date: '2027-03-01', type: A });
    expect(params(leaveCalendarHref(q, { page: { page: 3, after: A } }))).toEqual({ view: 'list', type: A, page: '3', after: A, day: '2027-01-11' });
    expect(params(leaveCalendarHref(q, { day: null, leaveId: null }))).toEqual({ view: 'list', type: A, page: '2', after: B });
    expect(params(leaveCalendarHref(parse({ from: '2027-01-05', to: '2027-01-09' }), { view: 'month' }))).toEqual({});
  });

  it('a leave opened from the day panel keeps the day and its page behind it', () => {
    const q = parse({ day: '2027-01-11', dayPage: '1', dayAfter: A });
    expect(params(leaveCalendarHref(q, { day: q.day, dayPage: q.dayPage, leaveId: B }))).toEqual({ day: '2027-01-11', dayPage: '1', dayAfter: A, leave: B });
    expect(params(leaveCalendarHref(q, { day: '2027-01-12' }))).toEqual({ day: '2027-01-12' });
  });
});

describe('people, HR\'s filters and the phone', () => {
  it('several people, a company, a department and a team are kept by every link, and "Show everyone" and Clear drop them', () => {
    const sp = { view: 'week', date: '2027-01-14', people: `${A},${B}`, company: A, department: B, team: 'Day & Night', type: A }, q = parse(sp);
    expect([q.people, q.companyId, q.departmentId, q.team, q.leaveTypeId]).toEqual([[A, B], A, B, 'Day & Night', A]);
    // This week is today's, so it is left out.
    expect(params(leaveCalendarHref(q))).toEqual({ view: 'week', people: `${A},${B}`, company: A, department: B, team: 'Day & Night', type: A });
    expect(params(leaveCalendarHref(q, { period: steppedPeriod(q, 1) }))).toEqual({ ...params(leaveCalendarHref(q)), date: '2027-01-18' });
    expect(params(leaveCalendarHref(q, { people: q.people.filter((p) => p !== A) }))).toMatchObject({ people: B, team: 'Day & Night' });
    expect(params(leaveCalendarHref(q, { people: [] }))).not.toHaveProperty('people');
    expect(params(leaveCalendarHref(q, NO_LEAVE_CALENDAR_FILTERS))).toEqual({ view: 'week' });
    // The same person twice is once.
    expect(parse({ people: `${A},${A.toUpperCase()},${B}` }).people).toEqual([A, B]);
  });

  it('choosing somebody starts the List at its first row and closes the panel', () => {
    expect(params(leaveCalendarHref(parse({ view: 'list', page: '2', after: B, day: '2027-01-11' }), { people: [A] }))).toEqual({ view: 'list', people: A });
  });

  it('a phone opens on the List, and a link says its view, so it opens the same for whoever gets it', () => {
    const phone = parseLeaveCalendarQuery({}, TODAY, true);
    expect([phone.view, parseLeaveCalendarQuery({ view: 'month' }, TODAY, true).view]).toEqual(['list', 'month']);
    expect([params(leaveCalendarHref(phone)), params(leaveCalendarHref(phone, { view: 'month' }))]).toEqual([{ view: 'list' }, { view: 'month' }]);
  });

  it('a phone is known by what its browser says; a tablet and a small window on a computer are not one', () => {
    const asked = (h: Record<string, string>) => isPhoneRequest(new Headers(h));
    const agent = (name: string) => asked({ 'user-agent': name });
    expect([asked({ 'sec-ch-ua-mobile': '?1' }), asked({ 'sec-ch-ua-mobile': '?0', 'user-agent': 'Mozilla/5.0 (Linux; Android 15; Tablet) Mobile' }), asked({})]).toEqual([true, false, false]);
    expect([agent('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'), agent('Mozilla/5.0 (Android 16; Mobile; rv:148.0) Gecko/148.0 Firefox/148.0'), agent('Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36')]).toEqual([true, true, true]);
    expect([agent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15'), agent('Mozilla/5.0 (Linux; Android 16; SM-X910) AppleWebKit/537.36 Chrome/146.0.0.0 Safari/537.36')]).toEqual([false, false]);
  });
});

describe('the period', () => {
  it('Month shows one month and reads its whole weeks, Monday to Sunday', () => {
    expect(calendarPeriod(parse())).toEqual({ from: '2027-01-01', to: '2027-01-31', readFrom: '2026-12-28', readTo: '2027-01-31' });
    // Four weeks exactly, and six.
    expect(calendarPeriod(parse({ date: '2027-02-10' }))).toMatchObject({ readFrom: '2027-02-01', readTo: '2027-02-28' });
    const may = calendarPeriod(parse({ date: '2027-05-01' }));
    expect(isoDaysBetween(may.readFrom, may.readTo) + 1).toBe(42);
  });

  it('Week shows Monday to Sunday of the day asked for, across a month and a year, and steps by seven days', () => {
    expect(calendarPeriod(parse({ view: 'week' }))).toEqual({ from: '2027-01-11', to: '2027-01-17', readFrom: '2027-01-11', readTo: '2027-01-17' });
    expect(calendarPeriod(parse({ view: 'week', date: '2027-01-01' }))).toMatchObject({ from: '2026-12-28', to: '2027-01-03' });
    expect([steppedPeriod(parse({ view: 'week', date: '2027-01-17' }), 1), steppedPeriod(parse({ view: 'week', date: '2027-01-17' }), -1)]).toEqual([{ date: '2027-01-18', range: null }, { date: '2027-01-04', range: null }]);
  });

  it('steps by a month, by whole months of a range, and by the length of any other range', () => {
    expect(steppedPeriod(parse({ date: '2027-01-31' }), 1)).toMatchObject({ range: null });
    expect(calendarPeriod({ view: 'month', ...steppedPeriod(parse({ date: '2027-01-31' }), 1) }).from).toBe('2027-02-01');
    expect(calendarPeriod({ view: 'month', ...steppedPeriod(parse(), -1) }).from).toBe('2026-12-01');
    expect(steppedPeriod(parse({ from: '2027-01-01', to: '2027-02-28' }), 1).range).toEqual({ from: '2027-03-01', to: '2027-04-30' });
    expect(steppedPeriod(parse({ from: '2027-01-05', to: '2027-01-14' }), -1).range).toEqual({ from: '2026-12-26', to: '2027-01-04' });
  });

  it('a range the wrong way round, or longer than one year, is said to be so', () => {
    const problem = (from: string, to: string) => rangeProblem(parse({ from, to }));
    expect([problem('2027-02-01', '2027-01-01'), problem('2027-01-01', '2028-01-02'), problem('2027-01-01', '2028-01-01'), problem('2027-01-01', '2027-12-31'), problem('2027-01-01', '2027-01-01')]).toEqual(['order', 'long', null, null, null]);
    expect(rangeProblem(parse())).toBeNull();
  });
});

describe('the part of a day', () => {
  const stored = (over: Partial<StoredDuration>): StoredDuration => ({ startDate: '2027-01-11', endDate: '2027-01-13', durationType: 'full_day', halfDayEdge: null, hours: null, ...over });
  it('a half day at the start of a span is its afternoon, at the end its morning, and the days between are whole', () => {
    const parts = (halfDayEdge: string | null) => ['2027-01-11', '2027-01-12', '2027-01-13'].map((d) => dayPartOf(stored({ halfDayEdge }), d));
    expect([parts('first'), parts('last'), parts('both'), parts(null)]).toEqual([['pm', 'full', 'full'], ['full', 'full', 'am'], ['pm', 'full', 'am'], ['full', 'full', 'full']]);
  });
  it('a half day of its own, and hours', () => {
    expect([dayPartOf(stored({ durationType: 'half_day_am' }), '2027-01-11'), dayPartOf(stored({ durationType: 'half_day_pm' }), '2027-01-11'), dayPartOf(stored({ durationType: 'hourly', hours: 2.5 }), '2027-01-11')]).toEqual(['am', 'pm', 'hours']);
    expect([dayCode('AL', { part: 'full', hours: null }), dayCode('AL', { part: 'am', hours: null }), dayCode('AL', { part: 'pm', hours: null }), dayCode('AL', { part: 'hours', hours: 2.5 })]).toEqual(['AL', 'AL AM', 'AL PM', 'AL 2.5h']);
  });
});

describe('the bars of a week', () => {
  const leave = (over: Partial<DayLeave> = {}): DayLeave => ({ requestId: 'r', leaveTypeId: 't', part: 'full', hours: null, from: '2027-01-11', to: '2027-01-13', ...over });
  const person = (name: string, leaves = [leave({ requestId: name })]): DayPerson => ({ personId: name, name, leaves });
  const days = (...shown: DayPerson[][]): CalendarDay[] => Array.from({ length: 7 }, (_, i) => ({ day: addIsoDays('2027-01-11', i), total: (shown[i] ?? []).length, shown: shown[i] ?? [] }));
  const drawn = (list: CalendarDay[]) => calendarWeeks(list).flatMap((w) => w.bars.map((b) => [b.name, b.column, b.span, b.lane]));

  it('leave of several days is one bar, and each person keeps their row', () => {
    expect(drawn(days([person('Ana'), person('Ben')], [person('Ana'), person('Ben')], [person('Ben'), person('Cik')]))).toEqual([['Ana', 0, 2, 0], ['Ben', 0, 3, 1], ['Cik', 2, 1, 0]]);
  });
  it('a bar starts again in the next week', () => {
    const fortnight = Array.from({ length: 14 }, (_, i) => ({ day: addIsoDays('2027-01-11', i), total: i >= 5 && i <= 8 ? 1 : 0, shown: i >= 5 && i <= 8 ? [person('Ana')] : [] }));
    expect(drawn(fortnight)).toEqual([['Ana', 5, 2, 0], ['Ana', 0, 2, 0]]);
  });
  it('a half day is a bar of its own on the same row, so the code beside it is true', () => {
    const am = person('Ana', [leave({ requestId: 'Ana', part: 'am' })]);
    expect(drawn(days([person('Ana')], [person('Ana')], [am]))).toEqual([['Ana', 0, 2, 0], ['Ana', 2, 1, 0]]);
  });
  it('one person with two leave types is one bar', () => {
    const both = person('Ana', [leave({ requestId: 'a', leaveTypeId: 'annual' }), leave({ requestId: 'u', leaveTypeId: 'unpaid' })]);
    const [week] = calendarWeeks(days([both], [both]));
    expect(week!.bars.map((b) => [b.span, b.leaves.length])).toEqual([[2, 2]]);
  });
  it('says how many are not drawn, and never needs a fourth row', () => {
    const list = days([person('A'), person('B'), person('C')], [person('B'), person('C'), person('D')], [person('C'), person('D'), person('E')]).map((d, i) => ({ ...d, total: d.total + i }));
    const [week] = calendarWeeks(list);
    expect(week!.days.slice(0, 3).map((d) => d.more)).toEqual([0, 1, 2]);
    expect(Math.max(...week!.bars.map((b) => b.lane))).toBe(2);
    week!.days.forEach((_, column) => {
      const lanes = week!.bars.filter((b) => b.column <= column && column < b.column + b.span).map((b) => b.lane);
      expect(new Set(lanes).size).toBe(lanes.length);
    });
  });
});

describe('colours', () => {
  it('every colour HR can choose has its own look, and a type without one is not given any', () => {
    const looks = [...LEAVE_COLOR_TOKENS, null].map((c) => calendarColor(c));
    for (const key of ['entry', 'edge', 'mark'] as const) expect(new Set(looks.map((l) => l[key])).size, key).toBe(LEAVE_COLOR_TOKENS.length + 1);
    expect(calendarColor('magenta')).toBe(calendarColor(null));
  });
});

describe('the words, in every language', () => {
  const load = async (locale: string) => {
    const messages = fillOrganisationCatalog((await import(`../messages/${locale}.json`)).default, ORGANISATION_NAME_DEFAULTS[locale as keyof typeof ORGANISATION_NAME_DEFAULTS]);
    const make = (namespace: string) => createTranslator({ locale, messages, namespace, onError: (e: Error) => { throw e; } } as never) as unknown as (key: string, values?: Record<string, string | number>) => string;
    return { t: make('leaveCalendar'), tLeave: make('leave'), locale } satisfies CalendarWords;
  };
  const values = { count: 2, date: '11-Jan-2027', days: 4, from: 'F', to: 'T', fromDay: 11, toDay: 17, total: 12, hours: 2.5, leave: 'L', name: 'N', part: 'P', period: 'January', type: 'Y', dates: 'D', weekday: 'Mon', max: 20 };
  const keys = (node: unknown, path = ''): string[] => (typeof node === 'string' ? [path] : Object.entries(node as object).flatMap(([k, v]) => keys(v, path ? `${path}.${k}` : k)));

  it.each(locales)('%s says everything, and leaves no value out', async (locale) => {
    const words = await load(locale), en = (await import('../messages/en.json')).default.leaveCalendar;
    for (const key of keys(en)) {
      const said = words.t(key, values);
      expect(said, key).not.toMatch(/[{}]|leaveCalendar|undefined|\[\[/);
      expect(said.length, key).toBeGreaterThan(0);
    }
    // The part of the day is read out as well as drawn.
    expect(new Set([partText(words.t, { part: 'full', hours: null }), partText(words.t, { part: 'am', hours: null }), partText(words.t, { part: 'pm', hours: null }), partText(words.t, { part: 'hours', hours: 2 })]).size).toBe(4);
    // The year in words is the year of the dates beside it, in Thai too.
    expect(periodText(words, '2027-01-01', '2027-01-31')).toMatch(/2027/);
    expect(dayText(words, '2027-01-11')).toMatch(/11-Jan-2027/);
  });

  it('periods, days and spans in English', async () => {
    const words = await load('en');
    expect([periodText(words, '2027-01-01', '2027-01-31'), periodText(words, '2027-01-01', '2027-02-28'), periodText(words, '2027-01-11', '2027-01-17'), periodText(words, '2026-12-28', '2027-01-03'), periodText(words, '2027-01-11', '2027-01-11')])
      .toEqual(['January 2027', 'January 2027 to February 2027', '11 to 17 January 2027', '28 December 2026 to 3 January 2027', '11 January 2027']);
    expect([dayText(words, '2027-01-11'), shortDay('2027-01-01'), spanText(words.t, '2027-01-11', '2027-01-12'), spanText(words.t, '2027-01-30', '2027-02-02'), spanText(words.t, '2026-12-28', '2027-01-03'), spanText(words.t, '2027-01-11', '2027-01-11')])
      .toEqual(['Mon, 11-Jan-2027', '1 Jan', '11 to 12 Jan', '30 Jan to 2 Feb', '28 Dec 2026 to 3 Jan 2027', '11 Jan']);
    expect(shortSpan('2027-01-11', '2027-01-12')).toEqual({ from: '11', to: '12 Jan' });
  });

  it('a bar says the person, the type, the dates and the part of the day; without others to see, only the leave', async () => {
    const words = await load('en');
    const typeOf = (id: string) => ({ code: id, name: id === 'AL' ? 'Annual Leave' : 'Unpaid Leave', color: null });
    const bar = { personId: 'p', name: 'Aina Contoh', key: 'k', from: '2027-01-13', to: '2027-01-13', column: 2, span: 1, lane: 0, leaves: [{ requestId: 'r', leaveTypeId: 'AL', part: 'am' as const, hours: null, from: '2027-01-11', to: '2027-01-13' }] };
    expect(barLabel(words, bar, typeOf, true)).toBe('Aina Contoh: Annual Leave, 13-Jan-2027, Half day (AM)');
    expect(barLabel(words, { ...bar, leaves: [{ ...bar.leaves[0]!, part: 'full' }, { ...bar.leaves[0]!, part: 'full', leaveTypeId: 'UL' }] }, typeOf, false))
      .toBe('Annual Leave, 11-Jan-2027 to 13-Jan-2027, Full day; Unpaid Leave, 11-Jan-2027 to 13-Jan-2027, Full day');
  });
});
