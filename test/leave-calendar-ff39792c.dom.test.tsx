/** Board ff39792c — the parts of Leave > Leave Calendar as the page draws them, in the real English wording: the month as a table that can be read
 *  without seeing it, the panels, and the filters, whose only effect is another address. Fictional people. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
import en from '../messages/en.json';
import { CalendarList } from '../app/leave/calendar/list';
import { CalendarMonth } from '../app/leave/calendar/month';
import { DayPanel, LeaveDetails } from '../app/leave/calendar/panels';
import type { CalendarWords, TypeById } from '../app/leave/calendar/text';
import { CalendarDates, CalendarRegion, LeaveCalendarDrawer, LeaveCalendarShell, LeaveTypeFilter } from '../components/leave/leave-calendar-client';
import { addIsoDays, parseLeaveCalendarQuery, type CalendarDay, type DayLeave } from '../lib/leave-calendar';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { LeaveCalendarDetails, LeaveCalendarListRow } from '../packs/leave/service';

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
afterEach(() => { cleanup(); vi.useRealTimers(); });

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

  it('a leave type opens at once; one that is not offered is not printed as its id', async () => {
    const types = [{ id: ANNUAL, name: 'Annual Leave', active: true }, { id: MEDICAL, name: 'Medical Leave', active: false }];
    const { rerender } = render(shell(<LeaveTypeFilter query={query()} types={types} />));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Leave type/ })));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('All leave types'), 'Annual Leave', 'Medical Leave (inactive)']);
    // The words are searched, never the id behind them.
    const typed = (value: string) => { fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value } }); return screen.queryAllByRole('option').map((o) => o.textContent); };
    expect([typed('8000'), typed('medic'), typed('annual')]).toEqual([[], ['Medical Leave (inactive)'], ['Annual Leave']]);
    await act(async () => void fireEvent.mouseDown(screen.getByRole('option', { name: /^Annual/ })));
    expect(push).toHaveBeenLastCalledWith(`${PATH}?type=${ANNUAL}`, { scroll: false });
    rerender(shell(<LeaveTypeFilter query={query({ type: id(5) })} types={types} />));
    expect(document.body.textContent).not.toContain(id(5));
  });
});
