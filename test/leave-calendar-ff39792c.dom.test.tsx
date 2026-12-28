/** Board ff39792c — the parts of Leave > Leave Calendar as the page draws them, in the real English wording: the month as a table that can be read
 *  without seeing it, the panels, and the filters, whose only effect is another address. Fictional people. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
// What the router's link does with a plain press: it asks onNavigate, which here always takes the navigation over.
vi.mock('next/link', () => ({ default: ({ href, onNavigate, children, scroll: _scroll, prefetch: _prefetch, ...rest }: { href: string; onNavigate?: (e: { preventDefault: () => void }) => void; children?: React.ReactNode; scroll?: boolean; prefetch?: boolean }) =>
  <a href={href} {...rest} onClick={(e) => { e.preventDefault(); onNavigate?.({ preventDefault: () => {} }); }}>{children}</a> }));
import en from '../messages/en.json';
import { CalendarList } from '../app/leave/calendar/list';
import { CalendarMonth } from '../app/leave/calendar/month';
import { DayPanel, LeaveDetails } from '../app/leave/calendar/panels';
import type { CalendarWords, TypeById } from '../app/leave/calendar/text';
import { CalendarDates, CalendarFilters, CalendarLink, CalendarRegion, LEAVE_CALENDAR_PEOPLE_ENDPOINT, LeaveCalendarDrawer, LeaveCalendarShell, type CalendarFiltersProps } from '../components/leave/leave-calendar-client';
import { LEAVE_CALENDAR_MAX_PEOPLE, addIsoDays, parseLeaveCalendarQuery, type CalendarDay, type DayLeave } from '../lib/leave-calendar';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { LeaveCalendarDetails, LeaveCalendarListRow, LeaveCalendarOrganisation, LeaveCalendarPerson } from '../packs/leave/service';

const PATH = '/leave/calendar', TODAY = '2027-01-13';
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const ANNUAL = id(1), MEDICAL = id(2);
const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en);
const translator = (namespace: string) => createTranslator({ locale: 'en', messages, namespace } as never) as unknown as CalendarWords['t'];
const words: CalendarWords = { t: translator('leaveCalendar'), tLeave: translator('leave'), locale: 'en' };
const typeOf: TypeById = (type) => (type === ANNUAL ? { code: 'AL', name: 'Annual Leave', color: 'blue' } : { code: 'ML', name: 'Medical Leave', color: 'red' });
const query = (sp: Record<string, string> = {}) => parseLeaveCalendarQuery(sp, TODAY);
const shell = (children: React.ReactNode) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}><LeaveCalendarShell>{children}</LeaveCalendarShell></NextIntlClientProvider>;

const leave = (over: Partial<DayLeave> = {}): DayLeave => ({ requestId: id(7), leaveTypeId: ANNUAL, part: 'full', hours: null, from: '2027-01-11', to: '2027-01-13', ...over });
const person = (n: number, name: string, ...leaves: DayLeave[]) => ({ personId: id(n), name, leaves });
/** Aina away 11 to 13 January with the last morning only, Ben on the 11th for two hours, and nine more people on the 11th. */
const days: CalendarDay[] = Array.from({ length: 35 }, (_, i) => {
  const day = addIsoDays('2026-12-28', i);
  if (day === '2027-01-11') return { day, total: 11, shown: [person(3, 'Aina Contoh', leave()), person(4, 'Ben Contoh', leave({ requestId: id(8), leaveTypeId: MEDICAL, part: 'hours', hours: 2, from: day, to: day }))] };
  if (day === '2027-01-12') return { day, total: 1, shown: [person(3, 'Aina Contoh', leave())] };
  if (day === '2027-01-13') return { day, total: 1, shown: [person(3, 'Aina Contoh', leave({ part: 'am' }))] };
  return { day, total: 0, shown: [] };
});
const month = (named = true) => shell(<CalendarRegion><CalendarMonth days={days} query={query()} month="2027-01" words={words} typeOf={typeOf} named={named} label="Approved leave, January 2027" /></CalendarRegion>);

beforeEach(() => push.mockClear());
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Month', () => {
  it('is a table with the days of the week and the weeks as its headers, and each day says how many are away', () => {
    render(month());
    const table = screen.getByRole('table', { name: 'Approved leave, January 2027' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(within(table).getAllByRole('rowheader').map((h) => h.textContent)).toHaveLength(5);
    expect(within(table).getAllByRole('rowheader')[2]!.textContent).toBe('Week of 11-Jan-2027 to 17-Jan-2027');
    const cell = (day: string) => table.querySelector(`[data-day="${day}"]`)!.textContent;
    expect(cell('2027-01-11')).toContain('Mon, 11-Jan-2027: 11 people on leave');
    expect(cell('2027-01-12')).toContain('Tue, 12-Jan-2027: 1 person on leave');
    expect(cell('2027-01-13')).toContain('Wed, 13-Jan-2027, today: 1 person on leave');
    expect(cell('2027-01-01')).toContain('1 Jan');
  });

  it('each entry is a button that says the person, the type, the dates and the part of the day', () => {
    render(month());
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual([
      'Aina Contoh: Annual Leave, 11-Jan-2027 to 13-Jan-2027, Full day',
      'Ben Contoh: Medical Leave, 11-Jan-2027, 2 hours',
      '9 more people on leave on Mon, 11-Jan-2027. Show everyone.',
      'Aina Contoh: Annual Leave, 13-Jan-2027, Half day (AM)',
    ]);
    // The colour is never the only sign: the code is written in every bar.
    expect(screen.getAllByRole('button').filter((b) => b.dataset.leaveRequest).map((b) => b.textContent)).toEqual(['ALAina Contoh · Annual Leave', 'ML 2hBen Contoh', 'AL AMAina Contoh']);
    expect(screen.getAllByRole('button').filter((b) => b.dataset.leaveRequest).map((b) => b.dataset.span)).toEqual(['2', '1', '1']);
  });

  it('pressing an entry opens its leave and "+X more" opens the day, by the address', () => {
    render(month());
    fireEvent.click(screen.getByRole('button', { name: /^Ben Contoh/ }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?leave=${id(8)}`, { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: /9 more/ }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?day=2027-01-11`, { scroll: false });
  });

  it('somebody who sees only their own leave reads the leave type, not their own name', () => {
    render(month(false));
    expect(screen.getAllByRole('button').filter((b) => b.dataset.leaveRequest).map((b) => b.textContent)).toEqual(['ALAnnual Leave', 'ML 2hMedical Leave', 'AL AMAnnual Leave']);
    expect(document.body.textContent).not.toContain('Aina');
  });
});

describe('Week', () => {
  it('is one row of the same table, every day named with its month, and nobody is lost', () => {
    render(shell(<CalendarMonth days={days.slice(14, 21)} query={query({ view: 'week' })} month={null} words={words} typeOf={typeOf} named label="Approved leave, 11 to 17 January 2027" />));
    const table = screen.getByRole('table', { name: 'Approved leave, 11 to 17 January 2027' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    expect(within(table).getAllByRole('rowheader')).toHaveLength(1);
    expect([...table.querySelectorAll('[data-day] > span:first-child')].map((d) => d.textContent)).toEqual(['11 Jan', '12 Jan', '13 Jan', '14 Jan', '15 Jan', '16 Jan', '17 Jan']);
    fireEvent.click(screen.getByRole('button', { name: /9 more/ }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?view=week&day=2027-01-11`, { scroll: false });
  });
});

describe('the List', () => {
  const row = (over: Partial<LeaveCalendarListRow>): LeaveCalendarListRow => ({ id: id(7), personId: id(3), name: 'Aina Contoh', employeeCode: 'FIC-1', department: 'Stores', from: '2027-01-11', to: '2027-01-12',
    leaves: [{ leaveTypeId: ANNUAL, from: '2027-01-11', to: '2027-01-12', startDate: '2027-01-11', endDate: '2027-01-12', durationType: 'full_day', halfDayEdge: null, hours: null }], ...over });
  it('groups by the day the leave starts, and says person, ID, department, type, dates and length', () => {
    const emergency = [ANNUAL, MEDICAL].map((leaveTypeId) => ({ ...row({}).leaves[0]!, leaveTypeId, from: '2027-01-14', to: '2027-01-14' }));
    render(shell(<CalendarList rows={[row({}), row({ id: id(8), name: 'Ben Contoh', department: null, leaves: [{ ...row({}).leaves[0]!, to: '2027-01-11', durationType: 'half_day_am' }] }), row({ id: id(9), name: 'Cik Contoh', from: '2027-01-14', leaves: emergency })]}
      query={query({ view: 'list' })} words={words} typeOf={typeOf} label="Approved leave" />));
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Mon, 11-Jan-2027', 'Thu, 14-Jan-2027']);
    const text = screen.getAllByRole('button').map((b) => b.textContent);
    expect(text[0]).toMatch(/Aina Contoh.*FIC-1.*Stores.*Annual Leave.*11 to 12 Jan.*Full day/);
    expect(text[1]).toMatch(/Ben Contoh.*—.*11 JanHalf day \(AM\)$/);
    expect(text[2]).toMatch(/Annual Leave.*Medical Leave.*14 Jan/);
    fireEvent.click(screen.getByRole('button', { name: /Cik/ }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?view=list&leave=${id(9)}`, { scroll: false });
  });
});

describe('the panels', () => {
  it('the day panel lists each person once, with both types of a split leave, and pages when there are more', () => {
    const at = query({ day: '2027-01-11' });
    render(shell(<DayPanel query={at} words={words} typeOf={typeOf} panel={{ day: '2027-01-11', total: 60, read: { total: { count: 60, capped: false }, hasPrev: false, hasNext: true, anchorFound: true },
      rows: [{ personId: id(3), name: 'Aina Contoh', employeeCode: 'FIC-1', leaves: [leave(), leave({ requestId: id(6), leaveTypeId: MEDICAL, part: 'am' })] }, { personId: id(4), name: 'Ben Contoh', employeeCode: null, leaves: [leave({ requestId: id(8) })] }] }} />));
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Aina ContohFIC-1 · Annual LeaveMedical Leave · Half day (AM)', 'Ben ContohAnnual Leave']);
    fireEvent.click(screen.getByRole('button', { name: /^Aina/ }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?day=2027-01-11&leave=${id(7)}`, { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?day=2027-01-11&dayPage=1&dayAfter=${id(4)}`, { scroll: false });
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
  });

  const details = (over: Partial<LeaveCalendarDetails['leaves'][number]> = {}): LeaveCalendarDetails => ({ personId: id(3), name: 'Aina Contoh', employeeCode: 'FIC-1', position: 'Storekeeper',
    leaves: [{ requestId: id(7), leaveTypeId: ANNUAL, startDate: '2027-01-11', endDate: '2027-01-14', durationType: 'full_day', halfDayEdge: null, hours: null, runs: [{ from: '2027-01-11', to: '2027-01-14' }], days: 4, endsWithEmployment: null, partial: false, cancelling: false, ...over }] });
  const panel = (d: LeaveCalendarDetails, sp: Record<string, string> = {}) => { render(shell(<LeaveDetails details={d} query={query({ leave: id(7), ...sp })} words={words} typeOf={typeOf} />)); return screen.getByTestId('leave-calendar-details').textContent!; };

  it('the details say who, which leave, when, how long and that nothing can be changed', () => {
    const text = panel(details());
    for (const want of ['Aina Contoh', 'FIC-1 · Storekeeper', 'Leave typeAnnual Leave', 'Leave date11-Jan-2027 to 14-Jan-2027', 'Duration4 days, full day', 'StatusApproved', 'View only. Nothing can be changed from this calendar.']) expect(text).toContain(want);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
  it('they say when it is partly approved, waits to be cancelled, has a half day, or ends with the employment', () => {
    expect(panel(details({ partial: true, runs: [{ from: '2027-01-11', to: '2027-01-11' }, { from: '2027-01-13', to: '2027-01-14' }], days: 3 }))).toMatch(/11-Jan-202713-Jan-2027 to 14-Jan-2027.*Partially approved/);
    cleanup();
    expect(panel(details({ cancelling: true }))).toContain('has asked to cancel some or all of this leave');
    cleanup();
    expect(panel(details({ halfDayEdge: 'first', days: 3.5 }))).toMatch(/3\.5 days.*Start: Second Half \(PM\)/);
    cleanup();
    expect(panel(details({ durationType: 'hourly', hours: 2, days: 0.25 }))).toContain('Duration2 hours');
    cleanup();
    const cut = panel(details({ days: null, endsWithEmployment: '2027-01-12' }));
    expect(cut).toContain('Shown up to 12-Jan-2027, the last day of employment.');
    expect(cut).not.toContain('Duration');
  });
  it('opened from the day panel they lead back to the day', () => {
    panel(details(), { day: '2027-01-11' });
    fireEvent.click(screen.getByRole('button', { name: 'Back to Mon, 11-Jan-2027' }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?day=2027-01-11`, { scroll: false });
  });

  it('the drawer closes by the address', () => {
    render(shell(<LeaveCalendarDrawer panel="leave:x" day={null} leaveId={id(7)} title="Leave details" description={null} closeHref={PATH} closeLabel="Close"><p>Inside</p></LeaveCalendarDrawer>));
    expect(screen.getByRole('dialog', { name: 'Leave details' }).textContent).toContain('Inside');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(push).toHaveBeenLastCalledWith(PATH, { scroll: false });
  });
});

describe('what is pressed before the last one has arrived', () => {
  const controls = (q = query()) => shell(<>
    <CalendarFilters query={q} types={[{ id: ANNUAL, name: 'Annual Leave', active: true }]} people={null} organisation={null} />
    <CalendarDates query={q} from="2027-01-01" to="2027-01-31" />
    {(['previous', 'today', 'next', 'week', 'list'] as const).map((move) => <CalendarLink key={move} query={q} move={move} className="" testId={move}>{move}</CalendarLink>)}
  </>);
  const press = async (...moves: string[]) => { for (const move of moves) await act(async () => void fireEvent.click(screen.getByTestId(move))); };
  /** The server has not answered yet: the page on the screen is still the first one. */
  const waiting: (() => void)[] = [];
  const onItsWay = () => push.mockImplementation(() => new Promise<void>((done) => { waiting.push(done); }));
  const arrive = async () => { await act(async () => { for (const done of waiting.splice(0)) done(); }); };
  // One that never arrives would hold back the presses of the next test as well.
  afterEach(async () => { await arrive(); push.mockReset(); });

  it('is added to it: three presses of Next are three months, and a leave type and the dates stay together', async () => {
    onItsWay();
    render(controls());
    expect(screen.getByTestId('next').getAttribute('href')).toBe(`${PATH}?date=2027-02-01`);
    await press('next', 'next', 'next');
    expect(push.mock.calls.map(([href]) => href)).toEqual([`${PATH}?date=2027-02-01`, `${PATH}?date=2027-03-01`, `${PATH}?date=2027-04-01`]);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Leave type/ })));
    await act(async () => void fireEvent.mouseDown(screen.getByRole('option', { name: /^Annual/ })));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?date=2027-04-01&type=${ANNUAL}`, { scroll: false });
    await press('list', 'previous');
    expect(push).toHaveBeenLastCalledWith(`${PATH}?view=list&date=2027-03-01&type=${ANNUAL}`, { scroll: false });
    fireEvent.change(screen.getByLabelText(/^From\b/), { target: { value: '2027-01-11' } });
    await act(async () => void fireEvent.blur(screen.getByLabelText(/^From\b/)));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?view=list&from=2027-01-11&to=2027-01-31&type=${ANNUAL}`, { scroll: false });
    await press('today');
    expect(push).toHaveBeenLastCalledWith(`${PATH}?view=list&type=${ANNUAL}`, { scroll: false });
  });
  it('once it has arrived, the next press starts from the page on the screen', async () => {
    onItsWay();
    render(controls());
    await press('next', 'next');
    await arrive();
    await press('week');
    expect(push.mock.calls.map(([href]) => href)).toEqual([`${PATH}?date=2027-02-01`, `${PATH}?date=2027-03-01`, `${PATH}?view=week`]);
  });
});

describe('the filters', () => {
  const dates = (from = '2027-01-01', to = '2027-01-31') => shell(<CalendarDates query={query()} from={from} to={to} />);
  const box = (name: string) => screen.getByLabelText(new RegExp(`^${name}\\b`)) as HTMLInputElement;
  const soon = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); };

  it('From and To show the period on the screen, and a date opens the List once the typing stops', async () => {
    vi.useFakeTimers();
    const { rerender } = render(dates());
    expect([box('From').value, box('To').value]).toEqual(['2027-01-01', '2027-01-31']);
    // A year typed one key at a time passes through years that nobody means.
    for (const value of ['0002-01-11', '0020-01-11', '0202-01-11']) fireEvent.change(box('From'), { target: { value } });
    await soon();
    expect(push).not.toHaveBeenCalled();
    fireEvent.change(box('From'), { target: { value: '2027-01-11' } });
    expect(push).not.toHaveBeenCalled();
    await soon();
    expect(push).toHaveBeenCalledExactlyOnceWith(`${PATH}?view=list&from=2027-01-11&to=2027-01-31`, { scroll: false });
    // Another period from the server: the fields follow it.
    rerender(dates('2027-02-01', '2027-02-28'));
    expect([box('From').value, box('To').value]).toEqual(['2027-02-01', '2027-02-28']);
  });

  it('a From after the To takes the To with it, and leaving the field does not wait', () => {
    render(dates());
    fireEvent.change(box('From'), { target: { value: '2027-03-05' } });
    fireEvent.blur(box('From'));
    expect(push).toHaveBeenCalledExactlyOnceWith(`${PATH}?view=list&from=2027-03-05&to=2027-03-05`, { scroll: false });
  });

  const types = [{ id: ANNUAL, name: 'Annual Leave', active: true }, { id: MEDICAL, name: 'Medical Leave', active: false }];
  const filters = (over: Partial<CalendarFiltersProps> = {}) => shell(<CalendarFilters query={query()} types={types} people={null} organisation={null} {...over} />);
  const open = async (name: RegExp) => { await act(async () => void fireEvent.click(screen.getByRole('button', { name }))); };
  const options = () => screen.getAllByRole('option').map((o) => o.textContent);
  const choose = async (name: RegExp) => { await act(async () => void fireEvent.mouseDown(screen.getByRole('option', { name }))); };

  it('a leave type opens at once; one that is not offered is not printed as its id', async () => {
    const { rerender } = render(filters());
    await open(/^Leave type/);
    expect(options()).toEqual([expect.stringContaining('All leave types'), 'Annual Leave', 'Medical Leave (inactive)']);
    // The words are searched, never the id behind them.
    const typed = (value: string) => { fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value } }); return screen.queryAllByRole('option').map((o) => o.textContent); };
    expect([typed('8000'), typed('medic'), typed('annual')]).toEqual([[], ['Medical Leave (inactive)'], ['Annual Leave']]);
    await choose(/^Annual/);
    expect(push).toHaveBeenLastCalledWith(`${PATH}?type=${ANNUAL}`, { scroll: false });
    rerender(filters({ query: query({ type: id(5) }) }));
    expect(document.body.textContent).not.toContain(id(5));
  });

  it('somebody who sees only their own leave has no search and no company, department or team', () => {
    render(filters());
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.querySelectorAll('[data-testid^="leave-calendar-filter-"]')).toHaveLength(1);
    expect(screen.queryByTestId('leave-calendar-everyone')).toBeNull();
  });

  const organisation = (over: Partial<LeaveCalendarOrganisation> = {}): LeaveCalendarOrganisation => ({ companies: [{ id: id(1), name: 'First Contoh' }, { id: id(2), name: 'Second Contoh' }],
    departments: [{ id: id(3), name: 'Finance', companyId: id(1) }, { id: id(4), name: 'Finance', companyId: id(2) }, { id: id(5), name: 'Shared Services', companyId: null }], teams: ['Day', 'Night'], ...over });
  it('HR narrows by company, department and team; a department goes with its company', async () => {
    render(filters({ people: [], organisation: organisation() }));
    await open(/^Department/);
    // Two companies may each have a Finance: the company is said below the name.
    expect(options()).toEqual([expect.stringContaining('All departments'), 'FinanceFirst Contoh', 'FinanceSecond Contoh', 'Shared Services']);
    await choose(/Shared/);
    expect(push).toHaveBeenLastCalledWith(`${PATH}?department=${id(5)}`, { scroll: false });
    cleanup();
    render(filters({ people: [], organisation: organisation(), query: query({ company: id(1), department: id(3) }) }));
    await open(/^Department/);
    expect(options()).toEqual([expect.stringContaining('All departments'), expect.stringContaining('Finance'), 'Shared Services']);
    await open(/^Company/);
    await choose(/^Second/);
    expect(push).toHaveBeenLastCalledWith(`${PATH}?company=${id(2)}`, { scroll: false });
  });
  it('the Team filter is there once an employee has a team, and not before', async () => {
    render(filters({ people: [], organisation: organisation({ teams: [] }) }));
    expect(screen.queryByTestId('leave-calendar-filter-team')).toBeNull();
    cleanup();
    render(filters({ people: [], organisation: organisation() }));
    await open(/^Team/);
    await choose(/^Night/);
    expect(push).toHaveBeenLastCalledWith(`${PATH}?team=Night`, { scroll: false });
  });

  const PEOPLE: LeaveCalendarPerson[] = [{ id: id(3), name: 'Aina Contoh', employeeCode: 'FIC-1', position: 'Storekeeper' }, { id: id(4), name: 'Ben Contoh', employeeCode: 'FIC-2', position: null }];
  const answering = (people = PEOPLE, more = false) => { const fetcher = vi.fn(async (_url: string, _init: { body: string }) => ({ ok: true, json: async () => ({ people, more }) })); vi.stubGlobal('fetch', fetcher); return fetcher; };
  const input = () => screen.getByRole('combobox', { name: 'Employee' });

  it('the search asks once the typing stops, shows ID and position, and adds the person to the ones chosen', async () => {
    vi.useFakeTimers();
    const fetcher = answering(PEOPLE, true);
    render(filters({ people: [PEOPLE[1]!], query: query({ people: id(4) }) }));
    act(() => input().focus());
    for (const value of ['a', 'ai', 'ain']) fireEvent.change(input(), { target: { value } });
    await soon();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]![0]).toBe(LEAVE_CALENDAR_PEOPLE_ENDPOINT);
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({ search: 'ain' });
    // Ben is chosen already, so he is not offered again.
    expect(options()).toEqual(['Aina ContohFIC-1 · Storekeeper']);
    expect(screen.getByRole('status').textContent).toBe('There are more. Type more of the name or Employee ID.');
    expect(input().getAttribute('aria-activedescendant')).toBe(screen.getByRole('option').id);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(push).toHaveBeenLastCalledWith(`${PATH}?people=${encodeURIComponent(`${id(4)},${id(3)}`)}`, { scroll: false });
    expect([(input() as HTMLInputElement).value, screen.queryByRole('listbox')]).toEqual(['', null]);
  });

  it('it works by keyboard, says when nobody matches or the search failed, and asks nothing when enough are chosen', async () => {
    vi.useFakeTimers();
    answering();
    render(filters({ people: [] }));
    act(() => input().focus());
    await soon();
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    answering([]);
    fireEvent.change(input(), { target: { value: 'zz' } });
    await soon();
    expect(screen.getByRole('status').textContent).toBe('No employee matches');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    fireEvent.change(input(), { target: { value: 'zzz' } });
    await soon();
    expect(screen.getByRole('status').textContent).toBe('The search did not work. Type again.');
    cleanup();
    const fetcher = answering();
    const many = Array.from({ length: LEAVE_CALENDAR_MAX_PEOPLE }, (_, i) => ({ id: `${String(i + 10)}000000-0000-4000-8000-000000000000`, name: `Person ${i}`, employeeCode: null, position: null }));
    render(filters({ people: many, query: query({ people: many.map((p) => p.id).join(',') }) }));
    act(() => input().focus());
    await soon();
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('20 employees are chosen, which is the most.');
  });

  it('each chosen person can be removed, and "Show everyone" returns to all of them', () => {
    const { rerender } = render(filters({ people: PEOPLE, query: query({ people: `${id(3)},${id(4)}` }) }));
    expect(within(screen.getByRole('list', { name: 'Employees chosen' })).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Aina Contoh · FIC-1', 'Ben Contoh · FIC-2']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Aina Contoh · FIC-1' }));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?people=${id(4)}`, { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: 'Show everyone' }));
    expect(push).toHaveBeenLastCalledWith(PATH, { scroll: false });
    rerender(filters({ people: [] }));
    expect(screen.getByTestId('leave-calendar-everyone').textContent).toBe('Showing everyone you may see.');
  });
});
