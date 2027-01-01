/** Board acb42d8f — Leave Management › Leave History as it is drawn: the filter and what it puts in the address, the table, the
 *  panel whose address is its state, and every sentence the panel can say. The server parts are the real ones, in the real
 *  wording of all six languages; the data is written here. Fictional people. */
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const state = vi.hoisted(() => ({ push: vi.fn(), locale: 'en', messages: {} as Record<string, unknown> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push }) }));
// A sentence that is missing, or misses a value, fails the test instead of printing its key.
vi.mock('next-intl/server', () => ({
  getLocale: async () => state.locale,
  getTranslations: async (namespace?: string) => createTranslator({ locale: state.locale, messages: state.messages, namespace: namespace as never, onError: (error) => { throw error; } }),
}));

import type { ApplicationBalance, HistoryTabData } from '../app/admin/leave-config/leave-management/history-data';
import { LeaveHistoryFilter } from '../app/admin/leave-config/leave-management/history-client';
import { HistoryTab } from '../app/admin/leave-config/leave-management/history-tab';
import { locales, type Locale } from '../i18n/config';
import type { HistoryEntry, TakenNote } from '../lib/leave-history-view';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { parseKeysetPageQuery } from '../lib/pagination';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { LeaveHistoryLine, LeaveHistoryMember } from '../packs/leave/service';
import { resolveServerTree } from './helpers/server-tree';

// Imported, not read from the disk: in jsdom import.meta.url is not the address of a file.
const RAW: Record<Locale, Record<string, unknown>> = { en, ms, ta, th, vi: viMessages, zh };
const catalogues = Object.fromEntries(locales.map((locale) => [locale, fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale])])) as Record<Locale, Record<string, unknown>>;
const speak = (locale: Locale) => { state.locale = locale; state.messages = catalogues[locale]; };
beforeEach(() => { state.push.mockClear(); speak('en'); });
afterEach(cleanup);

const intl = (children: ReactNode) => <NextIntlClientProvider locale={state.locale} timeZone="Asia/Kuala_Lumpur" messages={state.messages as never} onError={(error) => { throw error; }}>{children}</NextIntlClientProvider>;
const ROUTE = '/admin/leave-config/leave-management', BASE = { route: ROUTE, params: { emp: 'e1', tab: 'history' } };
const LIST = `${ROUTE}?emp=e1&tab=history`;
const ANNUAL = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', HOURLY = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

// ─── The data ────────────────────────────────────────────────────────────────────────────────────────────────

const member = (over: Partial<LeaveHistoryMember> = {}): LeaveHistoryMember => ({ requestId: 'r1', leaveTypeId: ANNUAL, leaveType: 'Annual Leave', leaveCode: 'AL', startDate: '2026-08-10', endDate: '2026-08-12', days: 3, status: 'approved',
  unpaidDays: 0, charged: true, decidedAt: null, hasDocument: false, unit: 'day', durationType: 'full_day', hours: null, hasRemark: false, ...over });
const line = (over: Partial<LeaveHistoryLine> = {}): LeaveHistoryLine => {
  const members = over.members ?? [member()];
  return { requestId: members[0]!.requestId, reference: '#a1b2c3d4', leaveTypeId: members[0]!.leaveTypeId, leaveType: members[0]!.leaveType, leaveCode: members[0]!.leaveCode, startDate: '2026-08-10', endDate: '2026-08-12',
    applied: [{ unit: 'day', amount: 3 }], appliedOn: '2026-07-20', status: 'approved', grouped: members.length > 1, emergency: false, hasRemark: false, members, ...over };
};
const LINES: [LeaveHistoryLine, TakenNote][] = [
  [line({ hasRemark: true }), { kind: 'taken', amounts: [{ unit: 'day', amount: 3 }], year: null }],
  [line({ members: [member({ requestId: 'r2' }), member({ requestId: 'r2b', leaveType: 'Unpaid Leave' })], emergency: true, startDate: '2025-12-30', endDate: '2026-01-02', reference: 'LV/2026/0042' }), { kind: 'taken', amounts: [{ unit: 'day', amount: 1 }], year: 2026 }],
  [line({ members: [member({ requestId: 'r3', leaveTypeId: HOURLY, leaveType: 'Hourly Leave', unit: 'hour' })], startDate: '2026-09-01', endDate: '2026-09-01', applied: [{ unit: 'hour', amount: 4 }], status: 'pending' }), { kind: 'notCounted' }],
  [line({ members: [member({ requestId: 'r4' })], startDate: '2026-12-01', endDate: '2026-12-01', applied: [{ unit: 'day', amount: 1 }] }), { kind: 'notYetTaken' }],
  [line({ members: [member({ requestId: 'r5' })], status: 'partiallyCancelled' }), { kind: 'notWorkedOut' }],
];
type Open = NonNullable<NonNullable<HistoryTabData['open']>['details']>;
const entry = (over: Partial<HistoryEntry>): HistoryEntry => ({ kind: 'level', at: '2026-07-21T01:05:00.000Z', outcome: null, level: null, approverKind: null, who: null, automatic: false, actingMode: null, onBehalfOf: null, leaveType: null,
  remark: null, actingNote: null, rejectedDates: [], dates: [], decided: null, ...over });
const details = (over: Partial<Open> = {}): Open => ({
  line: LINES[0]![0], reason: 'A cousin\'s wedding', remark: null, parts: [], events: [], cancellations: [], documents: [],
  days: { taken: { amounts: [{ unit: 'day', amount: 2 }], dates: ['2026-08-10', '2026-08-11'] }, notYetTaken: null, cancelled: null, deductedFrom: [{ leaveType: 'Annual Leave', unit: 'day', amount: 2 }], notSplit: false, imported: false },
  history: { entries: [entry({ kind: 'submitted', at: '2026-07-20T03:30:00.000Z', who: 'Aina Rahman' })], imported: false },
  balance: { leaveType: 'Annual Leave', unit: 'day', kind: 'none' }, ...over,
});
const data = (over: Partial<HistoryTabData> = {}, page: Partial<HistoryTabData['page']> = {}): HistoryTabData => {
  const lines = page.lines ?? LINES.map(([l]) => l);
  return { kind: 'history', year: 2026, years: [2026, 2025, 2024], currentYear: 2026, typeId: null, keyset: parseKeysetPageQuery({}), taken: new Map(LINES.map(([l, note]) => [l.requestId, note])), open: null,
    page: { lines, total: { count: lines.length, capped: false }, applications: lines.length, hasPrev: false, hasNext: false, anchorFound: true, rowIds: lines.map((l) => l.requestId),
      types: [{ leaveTypeId: ANNUAL, leaveType: 'Annual Leave' }, { leaveTypeId: HOURLY, leaveType: 'Hourly Leave' }], ...page }, ...over };
};
const tab = async (d = data()) => intl(await resolveServerTree(<HistoryTab data={d} base={BASE} employee={{ name: 'Aina Rahman', code: 'FIC-0067' }} />));
const show = async (d = data()) => render(await tab(d));
const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

// ─── The filter ──────────────────────────────────────────────────────────────────────────────────────────────

const filter = (over: Partial<ComponentProps<typeof LeaveHistoryFilter>> = {}) => intl(<LeaveHistoryFilter action={ROUTE} hidden={BASE.params} year={2026} years={[2026, 2025, 2024]} currentYear={2026} typeId=""
  types={[{ value: ANNUAL, label: 'Annual Leave' }, { value: HOURLY, label: 'Hourly Leave' }]} resetHref={LIST} {...over} />);
const form = () => screen.getByTestId('leave-history-filters') as HTMLFormElement;
const year = () => screen.getByLabelText('Year') as HTMLSelectElement;
const chosenType = () => (form().elements.namedItem('type') as HTMLInputElement).value;
const chooseType = async (name: string) => {
  await act(async () => void fireEvent.click(within(form()).getByRole('button', { name: /^Leave Type/ })));
  await act(async () => void fireEvent.mouseDown(await screen.findByRole('option', { name })));
};

describe('the filter', () => {
  it('has a year and a leave type, and puts them in the address when Apply is pressed, not before', async () => {
    render(filter());
    expect([...year().options].map((o) => o.textContent)).toEqual(['2026', '2025', '2024']);
    expect([year().value, chosenType()]).toEqual(['2026', '']);
    expect(text(form())).toContain('All Leave Types');
    fireEvent.change(year(), { target: { value: '2025' } });
    await chooseType('Hourly Leave');
    expect(state.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(state.push).toHaveBeenCalledExactlyOnceWith(`${LIST}&year=2025&type=${HOURLY}`, { scroll: false });
  });

  it('is a plain GET form without a script, and leaves every leave type out of the address', () => {
    render(filter({ year: 2025 }));
    expect([form().getAttribute('method'), form().getAttribute('action'), [...new FormData(form())]]).toEqual(['GET', ROUTE, [['emp', 'e1'], ['tab', 'history'], ['year', '2025'], ['type', '']]]);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(state.push).toHaveBeenLastCalledWith(`${LIST}&year=2025`, { scroll: false });
  });

  it('Reset opens the current year and all leave types, and forgets what was never applied', async () => {
    render(filter());
    fireEvent.change(year(), { target: { value: '2024' } });
    await chooseType('Annual Leave');
    const reset = screen.getByRole('link', { name: 'Reset' });
    expect(reset.getAttribute('href')).toBe(LIST);
    reset.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(reset);
    await waitFor(() => expect([year().value, chosenType()]).toEqual(['2026', '']));
  });

  it('follows the address without losing the focus or its fields', async () => {
    const page = render(filter());
    const field = year();
    field.focus();
    fireEvent.change(field, { target: { value: '2025' } });
    page.rerender(filter({ year: 2025, typeId: ANNUAL }));
    expect([year() === field, document.activeElement === field, field.value, chosenType()]).toEqual([true, true, '2025', ANNUAL]);
    // Back to the view before: the fields say what the list shows.
    page.rerender(filter());
    expect([field.value, chosenType()]).toEqual(['2026', '']);
  });
});

// ─── The table ───────────────────────────────────────────────────────────────────────────────────────────────

describe('the table', () => {
  it('has one line for each application, with what was really taken under its duration', async () => {
    await show();
    const table = screen.getByRole('table', { name: 'Leave applications' });
    expect(within(table).getAllByRole('columnheader').map(text)).toEqual(['Leave Type', 'Leave Period', 'Duration', 'Application Date', 'Application Reference', 'Status', 'Approval Remarks', 'Action']);
    const under = screen.getAllByTestId('leave-history-taken');
    expect(under.map((n) => [n.dataset.taken, text(n)])).toEqual([['taken', 'Taken: 3.00'], ['taken', 'Taken: 1.00 in 2026'], ['notCounted', 'Not counted as taken'], ['notYetTaken', 'Not yet taken'], ['notWorkedOut', 'Not worked out']]);
    expect(screen.getAllByTestId('leave-history-duration').map(text)).toEqual(['3.00 days', '3.00 days', '4.00 hours', '1.00 day', '3.00 days']);
    expect([...table.querySelectorAll('[data-status]')].map(text)).toEqual(['Approved', 'Approved', 'Pending', 'Approved', 'Partially cancelled']);
    expect(text(table)).toContain('10 Aug 2026 to 12 Aug 2026');
    expect(text(table)).toContain('Emergency Leave application: Annual Leave + Unpaid Leave');
    // A remark is offered only where there is one; both links open the same application.
    expect(screen.getAllByTestId('leave-history-remark-link').map((a) => [a.getAttribute('href'), a.getAttribute('aria-label')])).toEqual([[`${LIST}&year=2026&open=r1`, 'View remark: Annual Leave, 10 Aug 2026 to 12 Aug 2026']]);
    expect(screen.getAllByTestId('leave-history-details-link').map((a) => a.getAttribute('href'))).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'].map((r) => `${LIST}&year=2026&open=${r}`));
    expect(new Set(screen.getAllByTestId('leave-history-details-link').map((a) => a.getAttribute('aria-label'))).size).toBeGreaterThan(3);
  });

  // a57a182b: it stays Approved; the label says that approved Sick Leave took some of its dates.
  it('says Adjusted beside the status of an application that lost dates, in the list and in the panel', async () => {
    const adjusted = line({ adjusted: true });
    await show(data({ open: { requestId: 'r1', details: details({ line: adjusted }) } }, { lines: [[adjusted, LINES[0]![1]], LINES[3]!] }));
    await screen.findByRole('dialog', { name: 'Leave Details' });
    expect(screen.getAllByTestId('leave-adjusted').map((label) => [text(label), label.closest('[data-fact]') !== null])).toEqual([['Adjusted', false], ['Adjusted', true]]);
    expect(fact('status')).toBe('ApprovedAdjusted');
  });

  it('has no figure boxes, no total and no comparison with Leave Entitlement', async () => {
    const page = await show();
    expect(text(page.container)).not.toMatch(/total|deducted|leave entitlement|by leave type/i);
  });

  it('counts the applications and steps through the pages within the same year and leave type', async () => {
    const page = await show(data({ typeId: ANNUAL }, { hasNext: true, applications: 31 }));
    const nav = () => screen.getByRole('navigation', { name: 'Pages of leave applications' });
    expect([text(screen.getByTestId('leave-history-count')), text(nav())]).toEqual(['31 applications', 'Previous1Next']);
    expect(within(nav()).queryByRole('link', { name: 'Previous' })).toBeNull();
    expect(within(nav()).getByRole('link', { name: 'Next' }).getAttribute('href')).toBe(`${LIST}&year=2026&type=${ANNUAL}&page=1&after=r5`);
    const after = '2b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
    page.rerender(await tab(data({ keyset: parseKeysetPageQuery({ page: '1', after }) }, { hasPrev: true, applications: 1, lines: [LINES[0]![0]] })));
    expect([text(screen.getByTestId('leave-history-count')), text(nav())]).toEqual(['1 application', 'Previous2Next']);
    expect(within(nav()).getByRole('link', { name: 'Previous' }).getAttribute('href')).toBe(`${LIST}&year=2026`);
    // Opening an application keeps the page.
    expect(screen.getByTestId('leave-history-details-link').getAttribute('href')).toBe(`${LIST}&year=2026&page=1&after=${after}&open=r1`);
  });

  it('says in one sentence that there is nothing', async () => {
    await show(data({}, { lines: [], types: [] }));
    expect(text(screen.getByRole('status'))).toBe('No leave records found for the selected year and leave type.');
    expect([screen.queryByRole('table'), screen.queryByTestId('leave-history-count')]).toEqual([null, null]);
    expect(year().value).toBe('2026');
  });
});

// ─── The panel ───────────────────────────────────────────────────────────────────────────────────────────────

const panel = async (over: Partial<Open> = {}) => {
  cleanup();
  await show(data({ open: { requestId: 'r1', details: details(over) } }));
  return screen.findByRole('dialog', { name: 'Leave Details' });
};
const fact = (name: string) => text(document.querySelector(`[data-fact="${name}"]`));
const section = (name: string) => screen.getByTestId(`leave-history-${name}`);
const timeline = () => [...screen.getByTestId('leave-history-timeline').children].map((li) => [...li.querySelectorAll('[data-part]')].map((part) => text(part)));

describe('the panel', () => {
  it('opens from the address, closes to the list’s own address, and gives the focus back to the row', async () => {
    const page = await show();
    expect(screen.queryByRole('dialog')).toBeNull();
    page.rerender(await tab(data({ open: { requestId: 'r1', details: details() } })));
    const dialog = await screen.findByRole('dialog', { name: 'Leave Details' });
    expect(text(dialog)).toContain('Aina Rahman · FIC-0067');
    // Nothing on it but Close: it shows, and changes nothing.
    expect(within(dialog).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Close details']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close details' }));
    expect(state.push).toHaveBeenCalledExactlyOnceWith(`${LIST}&year=2026`, { scroll: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByTestId('leave-history-details-link')[0]));
  });

  it('stays shut for an application that is not this employee’s', async () => {
    await show(data({ open: { requestId: 'r9', details: null } }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByTestId('leave-history-details-link')).toHaveLength(5);
  });

  it('has its sections in order, and the facts of the application', async () => {
    const dialog = await panel({ remark: 'Back on Thursday', documents: [{ requestId: 'r1', fileName: 'invitation.pdf' }] });
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map(text)).toEqual(['Leave Information', 'Days Taken and Deducted', 'Balance', 'Approval History', 'Application Details']);
    expect(['type', 'reference', 'appliedOn', 'period', 'duration', 'status'].map(fact)).toEqual(['Annual Leave', '#a1b2c3d4', '20 Jul 2026', '10 Aug 2026 to 12 Aug 2026', '3.00 days', 'Approved']);
    expect(['taken', 'notYetTaken', 'cancelled', 'deductedFrom', 'reason', 'remark'].map(fact)).toEqual(['2.00 days: 10 Aug, 11 Aug', null, null, 'Annual Leave, 2.00 days', 'A cousin\'s wedding', 'Back on Thursday']);
    // The file opens through the download that was there before.
    expect(within(dialog).getByRole('link', { name: 'invitation.pdf' }).getAttribute('href')).toBe('/me/leave/attachment/r1?inline=1');
    await panel({ reason: null });
    expect(['reason', 'remark', 'documents'].map(fact)).toEqual(['—', '—', '—']);
  });

  it('says of the days what was taken, is still to come and was cancelled', async () => {
    const days = details().days;
    await panel({ days: { ...days, taken: { amounts: [{ unit: 'day', amount: 1 }], dates: ['2026-08-10'] }, notYetTaken: { amounts: [{ unit: 'day', amount: 1 }], dates: ['2026-08-11'] }, cancelled: { amounts: [{ unit: 'day', amount: 1 }], periods: [{ from: '2026-08-12', to: '2026-08-12' }] } } });
    expect(['taken', 'notYetTaken', 'cancelled'].map(fact)).toEqual(['1.00 day: 10 Aug', '1.00 day: 11 Aug', '1.00 day: 12 Aug']);
    await panel({ line: line({ startDate: '2025-12-30', endDate: '2026-01-02' }), days: { ...days, taken: { amounts: [{ unit: 'day', amount: 3 }], dates: ['2025-12-30', '2025-12-31', '2026-01-02'] } } });
    expect(fact('taken'), 'over the end of a year the dates say theirs').toBe('3.00 days: 30 Dec 2025, 31 Dec 2025, 02 Jan 2026');
    await panel({ days: { ...days, taken: 'notCounted', deductedFrom: [] } });
    expect([fact('taken'), fact('deductedFrom')]).toEqual(['Not counted as taken', 'Not deducted']);
    await panel({ days: { ...days, taken: 'notWorkedOut', deductedFrom: [] } });
    expect([fact('taken'), fact('deductedFrom')]).toEqual(['Not worked out', 'Not worked out']);
    await panel({ days: { ...days, taken: { amounts: [{ unit: 'day', amount: 5 }], dates: null }, notSplit: true, imported: true } });
    expect(text(section('days'))).toMatch(/5\.00 days.*Not split: working days have changed since this was applied.*Imported from a previous system/);
    await panel({ line: line({ members: [member({ durationType: 'half_day_am', days: 0.5 })], applied: [{ unit: 'day', amount: 0.5 }] }) });
    expect(fact('duration')).toBe('0.50 days · Half day (AM)');
  });
});

describe('the balance', () => {
  const period = { cycleStart: '2026-01-01', cycleEnd: '2026-12-31', asOf: '2026-08-20', ended: false };
  const about = { leaveType: 'Annual Leave', unit: 'day' as const };
  const row = { fullEntitlement: 16, ytdEntitled: 10.5, broughtForward: 3, forfeitedBf: 0, adjustment: 1, taken: 5, pending: 1, overutilized: 0, available: 13, sharedBalance: null };
  const balance = (over: Record<string, unknown> = {}, notYetTaken: number | null = null) => ({ ...about, kind: 'row', period, notYetTaken, row: { ...row, ...over } }) as unknown as ApplicationBalance;
  const figures = () => Object.fromEntries([...section('balance').querySelectorAll<HTMLElement>('[data-figure]')].map((dd) => [text(dd.previousElementSibling), text(dd)]));

  it('has the figures and the names of Leave Entitlement, and always its date', async () => {
    await panel({ balance: balance() });
    expect(text(screen.getByTestId('leave-history-balance-caption'))).toBe('Annual Leave, leave year 2026, as of 20 Aug 2026');
    const names = (catalogues.en.leaveFigure as Record<string, string>);
    expect(figures()).toEqual({ 'Annual Entitlement': '16.00', [names.earnedToDate!]: '10.50', 'Brought Forward': '3.00', Adjustment: '1.00', 'Leave Taken': '5.00', 'Pending Duration': '1.00', [names.availableBalance!]: '13.00 days' });
  });

  it('adds a line only for a figure that is not zero, and names who else uses the balance', async () => {
    const sharedBalance = { sourceLeaveTypeId: ANNUAL, sourceLeaveTypeName: 'Annual Leave', contributingLeaveTypes: ['Annual Leave', 'Emergency Leave', 'Study Leave'],
      contributions: [{ leaveTypeId: 'el', leaveType: 'Emergency Leave', code: 'EL', share: 2, pendingShare: 0 }, { leaveTypeId: 'sl', leaveType: 'Study Leave', code: null, share: 0, pendingShare: 1 }] };
    await panel({ balance: balance({ forfeitedBf: 2, overutilized: 1, available: -1, sharedBalance }, 2) });
    const shown = figures();
    expect(shown).toMatchObject({ 'Expired Brought Forward': '2.00', Overutilized: '1.00', 'Leave TakenIncludes 2.00 approved but not yet taken': '5.00', 'Used by Emergency LeaveEmergency Leave shares this balance': '2.00' });
    expect(Object.keys(shown).filter((name) => name.startsWith('Used by'))).toHaveLength(1);
  });

  it.each([
    ['an earlier leave year', { ...balance(), period: { cycleStart: '2025-04-01', cycleEnd: '2026-03-31', asOf: '2026-03-31', ended: true } }, 'Annual Leave, leave year 01 Apr 2025 to 31 Mar 2026, as at 31 Mar 2026', null],
    ['a balance another leave type holds', { ...about, leaveType: 'Emergency Leave', kind: 'shared', pool: 'Annual Leave', available: 13, period }, 'Emergency Leave, leave year 2026, as of 20 Aug 2026', 'Uses the Annual Leave balance. Available Balance: 13.00 days.'],
    ['a leave type without one', { ...about, kind: 'none' }, 'Annual Leave', 'This leave type has no balance.'],
    ['a leave year to come', { ...about, kind: 'notStarted', period: { cycleStart: '2027-01-01', cycleEnd: '2027-12-31' } }, 'Annual Leave, leave year 2027', 'The 2027 leave year has not started, so there is no balance to show yet.'],
    ['leave from before joining', { ...about, kind: 'beforeJoining' }, 'Annual Leave', 'This leave is in a leave year before the employee joined, so there is no balance to show.'],
  ])('of %s says which it is', async (_, given, caption, sentence) => {
    await panel({ balance: given as unknown as ApplicationBalance });
    expect(text(screen.getByTestId('leave-history-balance-caption'))).toBe(caption);
    if (sentence) expect(text(section('balance'))).toBe(`Balance${caption}${sentence}`);
    expect(section('balance').querySelectorAll('[data-figure]').length).toBe(sentence ? 0 : 7);
  });

  it('that could not be read offers Retry and leaves the rest', async () => {
    const dialog = await panel({ balance: { ...about, kind: 'failed' } });
    expect(text(within(dialog).getByRole('alert'))).toBe('The balance could not be read.Retry');
    expect(within(dialog).getByRole('link', { name: 'Retry' }).getAttribute('href')).toBe(`${LIST}&year=2026&open=r1`);
    expect(fact('taken')).toBe('2.00 days: 10 Aug, 11 Aug');
    expect(timeline()).toHaveLength(1);
  });
});

/** One entry of every kind, in every state it can have. */
const EVERY: HistoryEntry[] = [
  entry({ kind: 'submitted', at: '2026-07-20T03:30:00.000Z', who: 'Aina Rahman' }),
  entry({ level: 1, approverKind: 'direct_manager', outcome: 'approved', who: 'Daniel Wong' }),
  entry({ level: 2, approverKind: 'hr_admin', outcome: 'rejected', who: 'Mei Ling', remark: 'Year-end closing' }),
  entry({ level: 3, approverKind: 'a_kind_from_later', outcome: 'pending', at: null }),
  entry({ level: 4, approverKind: null, outcome: 'notReached', at: null }),
  entry({ level: 1, approverKind: 'direct_manager', outcome: 'approved' }),
  entry({ level: 1, approverKind: 'direct_manager', outcome: 'approved', automatic: true }),
  entry({ level: 1, approverKind: 'direct_manager', outcome: 'approved', who: 'Siti Aminah', actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong', leaveType: 'Unpaid Leave', remark: 'Daniel is travelling' }),
  entry({ level: 1, approverKind: 'direct_manager', outcome: 'rejected', who: 'Siti Aminah', actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong', remark: 'Stock count that week', actingNote: 'Daniel asked me by telephone' }),
  entry({ level: 1, approverKind: 'direct_manager', outcome: 'approved', who: 'Siti Aminah', actingMode: 'delegate', onBehalfOf: 'Daniel Wong', rejectedDates: [{ date: '2026-08-11', reason: 'Audit day' }, { date: '2026-08-12', reason: null }] }),
  entry({ kind: 'earlierLevel', level: 1, approverKind: 'direct_manager', outcome: 'approved', who: 'Daniel Wong' }),
  entry({ kind: 'decision', at: '2026-07-22', outcome: 'approved', who: 'Mei Ling' }),
  ...(['edited', 'document', 'withdrawn', 'cancelledByHr', 'datesCorrected', 'other'] as const).map((kind) => entry({ kind, who: 'Aina Rahman' })),
  entry({ kind: 'reminder', automatic: true }),
  entry({ kind: 'datesCancelled', who: 'Aina Rahman', dates: ['2026-08-12'] }),
  entry({ kind: 'cancellation', who: 'Aina Rahman', dates: ['2026-08-12'], remark: 'Trip shortened', decided: { outcome: 'approved', who: 'Daniel Wong', at: '2026-08-07T00:00:00.000Z', automatic: false } }),
  entry({ kind: 'cancellation', who: 'Aina Rahman', dates: ['2026-08-10', '2026-08-11', '2026-08-12'] }),
  entry({ kind: 'cancellation', who: 'Aina Rahman', dates: ['2026-08-12'], decided: { outcome: 'rejected', who: null, at: null, automatic: false } }),
  entry({ kind: 'cancellation', who: 'Aina Rahman', dates: ['2026-08-12'], decided: { outcome: 'closed', who: 'Mei Ling', at: '2026-08-07T00:00:00.000Z', automatic: false } }),
  // a57a182b: approved Sick Leave took dates of approved Annual Leave; each of the two leads to the other.
  entry({ kind: 'cancellation', who: 'Aina Rahman', dates: ['2026-08-12'], decided: { outcome: 'overtaken', who: null, at: '2026-08-07T00:00:00.000Z', automatic: true } }),
  entry({ kind: 'replaced', automatic: true, dates: ['2026-08-11', '2026-08-12'], replacement: { otherId: 'r8', otherType: 'Medical Leave', reasonCode: 'sick_leave_approved', dates: ['2026-08-11', '2026-08-12'], returnedDays: 2 } }),
  entry({ kind: 'replacedAnnual', automatic: true, dates: ['2026-08-10', '2026-08-11', '2026-08-12'], replacement: { otherId: 'r9', otherType: null, reasonCode: null, dates: ['2026-08-10', '2026-08-11', '2026-08-12'], returnedDays: 0 } }),
];

describe('the approval history', () => {
  it('says who did what and when, for every kind of entry, and never a stored name', async () => {
    await panel({ history: { entries: EVERY, imported: true } });
    const at = '21 Jul 2026, 09:05', aina = `Aina Rahman · ${at}`;
    expect(timeline()).toEqual([
      ['Submitted', 'Aina Rahman · 20 Jul 2026, 11:30'],
      ['Level 1, Direct Superior: Approved', `Daniel Wong · ${at}`, 'No remark recorded'],
      ['Level 2, HR: Rejected', `Mei Ling · ${at}`, 'Year-end closing'],
      ['Level 3, Approver: Waiting for approval'],
      ['Level 4, Approver: Not reached'],
      ['Level 1, Direct Superior: Approved', `Not recorded · ${at}`, 'No remark recorded'],
      ['Level 1, Direct Superior: Approved', `Automatic · ${at}`, 'No remark recorded'],
      ['Level 1, Direct Superior: Approved (Unpaid Leave)', `Siti Aminah, on behalf of Daniel Wong (Approve on Behalf) · ${at}`, 'Daniel is travelling'],
      // The reason and the note are two texts, and the note says which it is.
      ['Level 1, Direct Superior: Rejected', `Siti Aminah, on behalf of Daniel Wong (Approve on Behalf) · ${at}`, 'Stock count that week', 'Note (on behalf)Daniel asked me by telephone'],
      ['Level 1, Direct Superior: Approved', `Siti Aminah (stand-in for Daniel Wong) · ${at}`, 'Rejected dates11 Aug 2026: Audit day12 Aug 2026'],
      ['Level 1, Direct Superior: Approved, before the application was changed', `Daniel Wong · ${at}`, 'No remark recorded'],
      ['Approved', 'Mei Ling · 22 Jul 2026', 'No remark recorded'],
      ...['Changed while pending', 'Supporting document added', 'Withdrawn', 'Cancelled by HR', 'Dates corrected', 'Other change'].map((title) => [title, aina]),
      ['Reminder: still waiting for approval', `Automatic · ${at}`],
      ['12 Aug 2026 cancelled', aina],
      ['12 Aug 2026 cancelled', aina, 'Approved by Daniel Wong · 07 Aug 2026, 08:00', 'Trip shortened'],
      ['Request to cancel 10 Aug 2026 to 12 Aug 2026: waiting for approval', aina],
      ['Request to cancel 12 Aug 2026: rejected', aina, 'Rejected by Not recorded'],
      ['Request to cancel 12 Aug 2026: closed, because HR cancelled the leave', aina, 'Mei Ling · 07 Aug 2026, 08:00'],
      ['Request to cancel 12 Aug 2026: closed, because another approved leave replaced some of its dates', aina, 'Automatic · 07 Aug 2026, 08:00'],
      ['11 Aug 2026, 12 Aug 2026 replaced', `Automatic · ${at}`, 'Automatically replaced by approved Sick Leave2.00 days went back to Annual Leave.View'],
      ['Replaced Annual Leave on 10 Aug 2026 to 12 Aug 2026', `Automatic · ${at}`, 'View'],
    ]);
    expect([...document.querySelectorAll('[data-part="replacement"] a')].map((a) => [a.getAttribute('href'), a.getAttribute('aria-label')])).toEqual([
      [`${LIST}&year=2026&open=r8`, 'View Medical Leave, 11 Aug 2026, 12 Aug 2026'], [`${LIST}&year=2026&open=r9`, 'View Annual Leave, 10 Aug 2026 to 12 Aug 2026']]);
    expect(text(screen.getByTestId('leave-history-imported'))).toBe('Imported from a previous system, which passed on no approval history.');
    expect(text(section('approval'))).not.toMatch(/leave-request|a_kind_from_later/);
  });

  // 8c6b510b revision 2: Approve on Behalf asks for no note any more.
  it('a decision on behalf without a note names both people and when, and leaves no empty label', async () => {
    const behalf = { level: 1, approverKind: 'direct_manager', who: 'Siti Aminah', actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong' } as const;
    await panel({ history: { entries: [entry({ ...behalf, outcome: 'approved' }), entry({ ...behalf, outcome: 'rejected', remark: 'Stock count that week' }),
      entry({ kind: 'cancellation', who: 'Aina Rahman', dates: ['2026-08-12'], decided: { outcome: 'rejected', who: 'Siti Aminah', at: '2026-08-07T00:00:00.000Z', automatic: false, actingMode: 'on_behalf', onBehalfOf: 'Daniel Wong' } })], imported: false } });
    const both = 'Siti Aminah, on behalf of Daniel Wong (Approve on Behalf)', at = '21 Jul 2026, 09:05';
    expect(timeline()).toEqual([
      ['Level 1, Direct Superior: Approved', `${both} · ${at}`, 'No remark recorded'],
      ['Level 1, Direct Superior: Rejected', `${both} · ${at}`, 'Stock count that week'],
      ['Request to cancel 12 Aug 2026: rejected', `Aina Rahman · ${at}`, `Rejected by ${both} · 07 Aug 2026, 08:00`],
    ]);
    expect(document.querySelector('[data-part="acting-note"]')).toBeNull();
    expect(text(section('approval'))).not.toContain('Note (on behalf)');
  });

  it.each(locales.filter((locale) => locale !== 'en'))('and the whole tab are complete in %s', async (locale) => {
    const words = (d: HTMLElement) => text(d)!;
    const balance = { leaveType: 'Annual Leave', unit: 'day', kind: 'shared', pool: 'Annual Leave', available: 13, period: { cycleStart: '2026-01-01', cycleEnd: '2026-12-31', asOf: '2026-08-20', ended: false } } as const;
    const draw = async () => { cleanup(); await show(data({ open: { requestId: 'r1', details: details({ balance, history: { entries: EVERY, imported: true } }) } })); return words(document.body); };
    const english = await draw();
    speak(locale);
    const own = await draw();
    // Every sentence was found and had its values (a missing one throws); none still speaks English.
    for (const sentence of ['Waiting for approval', 'Not reached', 'No remark recorded', 'Note (on behalf)', 'Not recorded', 'Not yet taken', 'Not counted as taken', 'Not worked out', 'Available Balance', 'Approval History', 'Leave Details', 'View remark', 'Other change'])
      expect([english.includes(sentence), own.includes(sentence)], sentence).toEqual([true, false]);
    expect(own).not.toMatch(/admin\.leaveManagement|leaveApplicationStatus|\{[a-z]+\}/i);
    for (const written of ['Year-end closing', 'Daniel is travelling', 'Daniel asked me by telephone']) expect(own).toContain(written);
  });
});
