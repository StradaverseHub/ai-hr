/**
 * Board 9f7e15ef, stage 2 — the form for several dates while it is being filled in: what starts ticked, whose times a date
 * takes, what is sent, and what a refused Submit shows. Where things stand on the screen is measured in a real browser
 * (test/overtime-application-form-9f7e15ef.browser.test.tsx); jsdom has no layout.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import en from '../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../components/shell-approval-facts', () => ({ useShellApprovalFacts: () => ({ refresh: vi.fn(async () => {}) }) }));
vi.mock('../components/ui/toast-trigger', () => ({ useActionFeedbackToast: () => vi.fn() }));

import type { AttendanceSubmissionAction } from '../components/attendance-submission-form';
import { FROM, OvertimeApplicationFormPage, PREFIX, TO, createServer, rowOf, rowsOf, type Server } from './helpers/overtime-application-form';

const none: AttendanceSubmissionAction = async () => {};
const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const row = (date: string) => document.querySelector<HTMLElement>(`[data-date-row="${date}"]`)!;
const box = (date: string) => row(date).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const note = (date: string) => row(date).querySelector('[data-date-note]')!.textContent;
const time = (date: string) => row(date).querySelector('[data-date-time]')!.textContent;
const sent = (): { date: string; start: string; end: string; seen: string }[] => JSON.parse(field('dates').value);
const submit = () => act(async () => { fireEvent.submit(field('reason').form!); });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(400); });
let server: Server;
const mount = (action: AttendanceSubmissionAction = none, over: { server?: Partial<Server>; from?: string; to?: string; onBehalf?: boolean } = {}) => {
  server = createServer(over.server);
  return render(<OvertimeApplicationFormPage server={server} action={action} messages={en} from={over.from} to={over.to} onBehalf={over.onBehalf} />);
};
beforeEach(() => { vi.useFakeTimers(); router.replace.mockImplementation((href: string) => server.open(href)); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('the table', () => {
  it('ticks the working days that pass; shows a rest day, an off day, a holiday and leave unticked; greys what cannot be applied for and says why', () => {
    mount();
    const state = Object.fromEntries(rowsOf(FROM, TO).map(({ date }) => [date, [box(date).checked, box(date).disabled, note(date)]]));
    const work = en.me.otRangeTickIfWork;
    expect(state).toMatchObject({
      '2027-01-19': [true, false, ''], '2027-01-20': [true, false, en.me.otRangeFollowsShift],
      '2027-01-21': [false, false, work], '2027-01-23': [false, false, work], '2027-01-24': [false, false, work], '2027-01-25': [false, false, work],
      '2027-01-22': [false, true, en.me.otRangeHasOvertime], '2027-01-26': [false, true, en.me.otRangeHasCreditRequest], '2027-01-27': [false, true, en.me.otRangeHasCredit],
      '2027-01-28': [false, true, expect.stringContaining('29-Jan-2027')],
      '2027-01-29': [true, false, ''], '2027-01-30': [true, false, ''], '2027-01-31': [true, false, ''], '2027-02-01': [true, false, ''],
    });
    expect(within(row('2027-01-20')).getByText(/10:30 – 19:30/)).toBeTruthy();
    expect(row('2027-01-19').textContent).toContain('Tue, 19-Jan-2027');
    expect(screen.getByRole('button', { name: 'Submit 6 dates' })).toBeEnabled();
    expect(sent().map((d) => d.date)).toEqual(['2027-01-19', '2027-01-20', '2027-01-29', '2027-01-30', '2027-01-31', '2027-02-01']);
  });

  it('a blocked date is never sent, and nothing is sent when no date is ticked', () => {
    mount(none, { from: '2027-01-26', to: '2027-01-28' });
    for (const date of ['2027-01-26', '2027-01-27', '2027-01-28']) { fireEvent.click(box(date)); expect(box(date).checked).toBe(false); }
    expect(sent()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Submit 0 dates' })).toBeDisabled();
  });

  it('Start Time follows each date\'s own shift end and the hours stay the same; a typed start is used for every date until it follows the shifts again', () => {
    mount();
    type('plannedEnd', '19:30');
    expect(field('plannedStart').value).toBe('17:30');
    expect([time('2027-01-19'), time('2027-01-20')]).toEqual([expect.stringContaining('17:30 – 19:30'), expect.stringContaining('19:30 – 21:30')]);
    type('plannedStart', '18:00');
    expect(sent().slice(0, 2)).toMatchObject([{ start: '18:00', end: '19:30' }, { start: '18:00', end: '19:30' }]);
    fireEvent.click(screen.getByRole('button', { name: en.me.otRangeFollowShifts }));
    expect(sent().slice(0, 2)).toMatchObject([{ start: '17:30', end: '19:30' }, { start: '19:30', end: '21:30' }]);
  });

  it('one date can have times of its own; an earlier end is the next day, and running into the next day\'s shift or plan is said', () => {
    mount();
    type('plannedEnd', '19:30');
    fireEvent.click(within(row('2027-01-29')).getByRole('button', { name: 'Edit the times for 29-Jan-2027' }));
    const [, end] = row('2027-01-29').querySelectorAll<HTMLInputElement>('input[type="time"]');
    fireEvent.change(end, { target: { value: '01:30' } });
    expect(row('2027-01-29').textContent).toContain(en.me.otRangeNextDay);
    expect(note('2027-01-29')).toBe('');
    fireEvent.change(end, { target: { value: '09:00' } });
    expect(note('2027-01-29')).toBe(en.me.otRangeIntoShift);
    // The day after it is ticked with an earlier start: the two applications of this form overlap.
    fireEvent.click(within(row('2027-01-30')).getByRole('button', { name: 'Edit the times for 30-Jan-2027' }));
    const [start] = row('2027-01-30').querySelectorAll<HTMLInputElement>('input[type="time"]');
    fireEvent.change(start, { target: { value: '01:00' } });
    fireEvent.change(end, { target: { value: '02:00' } });
    expect(note('2027-01-29')).toBe(en.me.otRangeIntoPlan);
    fireEvent.click(box('2027-01-30'));
    expect(note('2027-01-29')).toBe('');
    expect(sent().find((d) => d.date === '2027-01-29')).toMatchObject({ start: '17:30', end: '02:00' });
    fireEvent.click(within(row('2027-01-29')).getByRole('button', { name: en.me.otRangeResetTimes }));
    expect(sent().find((d) => d.date === '2027-01-29')).toMatchObject({ start: '17:30', end: '19:30' });
  });

  it('counts the dates and the total, and judges the monthly limit for the dates of each month together', () => {
    mount(none, { server: { recorded: 6000 } });
    type('plannedEnd', '19:30');
    // January: five dates of two hours, over with the 100 hours already recorded. February: one date, not over.
    const status = document.querySelector('[data-time-note]')!;
    expect(status.textContent).toContain('January 2027');expect(status.textContent).toContain('600');
    expect(status.textContent).not.toContain('February 2027');
    expect(document.querySelector('[data-apply-count]')!.textContent).toContain('12h');
    // A warning only: Submit stays on.
    expect(screen.getByRole('button', { name: 'Submit 6 dates' })).toBeEnabled();
    for (const date of ['2027-01-19', '2027-01-20', '2027-01-29']) fireEvent.click(box(date));
    expect(status.textContent).not.toContain('January 2027');
  });
});

/** Board b0cdd1da — what the form says when OT Claimable Condition refuses a date; that it moves nothing is measured in the browser. */
describe('OT Claimable Condition', () => {
  const blocked = (reason: 'notClaimable' | 'leaveOnly', only?: string) => ({ rows: (from: string, to: string) => rowsOf(from, to).map((r) => (only && r.date !== only ? r : rowOf(r.date, { check: { state: 'blocked', reason } }))) });
  const said = () => document.querySelector('[data-apply-message]')!.textContent;
  it('a refused date says so on its line and cannot be sent; the others still can', () => {
    mount(none, { server: blocked('notClaimable', '2027-01-20') });
    expect(note('2027-01-20')).toBe(en.me.otRangeNotClaimable);
    expect(row('2027-01-20').querySelector('[data-date-pill]')!.textContent).toBe(en.me.otRangeNotClaimablePill);
    fireEvent.click(box('2027-01-20'));
    expect(sent().map((d) => d.date)).toEqual(['2027-01-19', '2027-01-29', '2027-01-30', '2027-01-31', '2027-02-01']);
    expect(said()).not.toContain(en.overtimeClaim.apply.none);
  });
  it('no date left: the sentence above Submit says why and Submit is off; for somebody else it speaks of the employee and gives no link', () => {
    mount(none, { server: blocked('notClaimable') });
    expect(said()).toBe(en.overtimeClaim.apply.none);
    expect(sent()).toEqual([]);expect(screen.getByRole('button', { name: 'Submit 0 dates' })).toBeDisabled();
    cleanup();mount(none, { server: blocked('notClaimable'), onBehalf: true });
    expect(said()).toBe(en.overtimeClaim.apply.noneBehalf);expect(note('2027-01-20')).toBe(en.me.otRangeNotClaimableBehalf);
    cleanup();mount(none, { server: blocked('leaveOnly') });
    expect(said()).toBe(`${en.overtimeClaim.apply.leaveOnlyRange} ${en.overtimeClaim.apply.openMyLeave}`);
    expect(screen.getByRole('link', { name: en.overtimeClaim.apply.openMyLeave }).getAttribute('href')).toBe('/leave/credit');
    cleanup();mount(none, { server: blocked('leaveOnly'), onBehalf: true });
    expect(said()).toBe(en.overtimeClaim.apply.leaveOnlyRangeBehalf);expect(note('2027-01-20')).toBe(en.me.otRangeLeaveOnlyBehalf);
  });
});

describe('the range', () => {
  it('asks the page for both dates together, keeps what was entered, and keeps a tick only while the day is the same', async () => {
    mount();
    type('plannedEnd', '19:30');type('reason', 'Stock count');
    fireEvent.click(box('2027-01-19'));fireEvent.click(box('2027-01-24'));
    type('dateTo', '2027-01-25');
    await settle();
    expect(server.asked).toEqual([`${PREFIX}${FROM}&dateTo=2027-01-25`]);
    expect(document.querySelectorAll('[data-date-row]')).toHaveLength(7);
    expect([box('2027-01-19').checked, box('2027-01-24').checked, field('reason').value, field('plannedEnd').value]).toEqual([false, true, 'Stock count', '19:30']);
  });
  it('From past To takes To along; one date alone asks for no second date', async () => {
    mount();
    type('date', '2027-02-10');
    expect(field('dateTo').value).toBe('2027-02-10');
    await settle();
    expect(server.asked).toEqual([`${PREFIX}2027-02-10`]);
    expect(screen.getByRole('button', { name: en.me.otSubmitPlan })).toBeEnabled();
    // From one date, the first date alone moves and stays one date.
    type('date', '2027-02-12');
    expect(field('dateTo').value).toBe('2027-02-12');
  });
  it('15 dates, or a last date before the first, is said on the field and asks for nothing', async () => {
    mount();
    type('reason', 'Stock count');type('plannedEnd', '19:30');
    for (const [to, want] of [['2027-02-02', 'up to 14 dates'], ['2027-01-18', en.me.otRangeToBefore]] as const) {
      type('dateTo', to);
      await settle();
      expect(field('dateTo').validationMessage).toContain(want);
      expect(document.querySelector('[data-time-note]')!.textContent).toContain(want);
      expect(field('reason').form!.checkValidity()).toBe(false);
    }
    expect(server.asked).toEqual([]);
    type('dateTo', TO);
    expect(field('reason').form!.checkValidity()).toBe(true);
  });
});

describe('Submit', () => {
  it('sends the ticked dates only, each with its times and what was seen of it', async () => {
    const posted: FormData[] = [];
    mount(async (data) => { posted.push(data); }, { from: '2027-01-19', to: '2027-01-23' });
    type('plannedEnd', '19:30');type('reason', 'Stock count');
    fireEvent.click(box('2027-01-23'));
    await submit();
    expect(JSON.parse(String(posted[0].get('dates')))).toEqual([
      { date: '2027-01-19', start: '17:30', end: '19:30', seen: rowOf('2027-01-19').seen },
      { date: '2027-01-20', start: '19:30', end: '21:30', seen: rowOf('2027-01-20').seen },
      { date: '2027-01-23', start: '17:30', end: '19:30', seen: rowOf('2027-01-23').seen },
    ]);
    expect([posted[0].get('date'), posted[0].get('dateTo')]).toEqual(['2027-01-19', '2027-01-23']);
  });

  it('a date without times stops it on the box that is missing', () => {
    mount();
    type('reason', 'Stock count');
    expect(field('reason').form!.checkValidity()).toBe(false);
    expect(field('plannedEnd').validationMessage).toBe('Enter a start time and a different end time for 19-Jan-2027.');
    type('plannedEnd', '19:30');
    expect(field('reason').form!.checkValidity()).toBe(true);
    fireEvent.click(within(row('2027-01-20')).getByRole('button', { name: 'Edit the times for 20-Jan-2027' }));
    const [start, end] = row('2027-01-20').querySelectorAll<HTMLInputElement>('input[type="time"]');
    fireEvent.change(end, { target: { value: start.value } });
    expect(end.validationMessage).toContain('20-Jan-2027');
    expect(field('reason').form!.checkValidity()).toBe(false);
  });

  it('a refused Submit keeps everything entered, shows the range as it stands now and marks the date that changed', async () => {
    const now = rowsOf('2027-01-19', '2027-01-21').map((r) => (r.date === '2027-01-20' ? rowOf(r.date, { kind: 'rest_day', shiftCode: null, shiftName: null, shiftStart: null, shiftEnd: null, check: { state: 'optional', reason: 'restDay' } }) : r));
    mount(async () => ({ error: 'Nothing was saved. This date changed: 20-Jan-2027.', dates: { changed: ['2027-01-20'], rows: now } }), { from: '2027-01-19', to: '2027-01-21' });
    type('plannedEnd', '19:30');type('reason', 'Stock count');
    fireEvent.click(box('2027-01-21'));
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing was saved. This date changed: 20-Jan-2027.');
    expect(document.querySelector('[data-apply-message] [role="alert"]')).toBeTruthy();
    expect(row('2027-01-20').dataset.check).toBe('changed');
    expect(note('2027-01-20')).toBe(en.me.otRangeDayChanged);
    // The tick belonged to a working day; the rest day starts unticked again. The other dates keep theirs.
    expect([box('2027-01-19').checked, box('2027-01-20').checked, box('2027-01-21').checked]).toEqual([true, false, true]);
    expect([field('plannedEnd').value, field('reason').value]).toEqual(['19:30', 'Stock count']);
    // Ticked again with what is shown now, it is sent as it is now.
    fireEvent.click(box('2027-01-20'));
    expect(sent().find((d) => d.date === '2027-01-20')!.seen).toBe(now[1].seen);
    // Another range is another page: the mark goes.
    type('dateTo', '2027-01-20');
    await settle();
    expect(row('2027-01-20').dataset.check).not.toBe('changed');
  });

  it('without JavaScript the table is read only: no field carries the dates, so the server never takes a range for one date', () => {
    const html = renderToStaticMarkup(<OvertimeApplicationFormPage server={createServer()} action={none} messages={en} />);
    expect(html).toContain('data-date-row="2027-01-19"');
    expect(html).toContain('name="dateTo"');
    expect(html).not.toContain('name="dates"');
  });
});

describe('the stand-in is the page', () => {
  it('every class around the form\'s components is the panel\'s own', () => {
    const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
    const panel = read('app/attendance/plan-ot/apply/apply-panel.tsx');
    const classes = [...read('test/helpers/overtime-application-form.tsx').matchAll(/className="([^"]+)"/g)].map((m) => m[1]);
    expect(classes.length).toBeGreaterThanOrEqual(7);
    for (const c of classes) expect(panel, c).toContain(`className="${c}"`);
    for (const piece of ['<PlanOtFields dateField={<ApplyDateField />} dateToField={<ApplyDateToField />} />', '<OvertimeDatesTable onBehalf={', '<ApplyClaimMessage onBehalf={', '<AttendanceSubmissionError>']) expect(panel).toContain(piece);
  });
});
