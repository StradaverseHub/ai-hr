/**
 * Board 559b2b0e — "WILL BE SUBMITTED AS" on Apply for Leave, RENDERED under the shipping catalogues (next-intl's onError is
 * collected, so a missing key fails here): with too little notice the form says what the application will be submitted as, and
 * the balance, the approvers, the reason and the submit button are that leave type's; nobody is asked; another start date takes
 * the message away. An Emergency Leave that is divided asks its two questions (D4). A leave type without the setting has the form
 * it had. That nothing moves is measured in test/leave-short-notice-559b2b0e.browser.test.tsx; the server decides by itself
 * (test/leave-short-notice-559b2b0e.test.ts). Names are examples only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(''), usePathname: () => '/leave' }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { LeavePreview, LeaveTypeOption } from '../components/leave-duration-fields';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import type { LeaveApprovalFlowQuestion } from '../lib/leave-approval-flow';
import type { ShortNoticeSetting, ShortNoticeSubmission } from '../lib/leave-short-notice';
import { EXAMPLES } from './helpers/leave-approval-flow-examples';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const OWN = 'dddddddd-1111-4111-8111-111111111111';
/** The first date with five days of notice; every earlier one has too little. */
const ENOUGH = '2027-01-11';
const LATE = '2027-01-05';

const EL: ShortNoticeSubmission = { id: 'emergency', label: 'Emergency Leave', splits: false, takesFrom: { id: 'annual', label: 'Annual Leave' }, reasonRule: { setting: 'required', reasonIds: ['r-emergency'] } };
const REASONS = [{ id: 'r-emergency', name: 'Family emergency' }, { id: 'r-holiday', name: 'Holiday' }];
const typesWith = (to: ShortNoticeSubmission | null, over: Partial<ShortNoticeSetting> = {}): LeaveTypeOption[] => [
  { id: 'annual', label: 'Annual Leave', code: 'ANNUAL', durations: ['full_day', 'half_day_am', 'hourly'], reasonRule: { setting: 'optional', reasonIds: [] }, shortNotice: { days: 5, workingDays: true, to, ...over } },
  { id: 'medical', label: 'Medical Leave', code: 'SICK', durations: null, reasonRule: { setting: 'optional', reasonIds: [] } },
];
const answerFor = (to: ShortNoticeSubmission | null) => (p: { leaveTypeId: string; startDate: string; endDate: string }): LeavePreview => {
  const days = 1 + (Date.parse(p.endDate) - Date.parse(p.startDate)) / 86_400_000;
  const converted = p.leaveTypeId === 'annual' && p.startDate < ENOUGH;
  return { days, balanceAvailable: 8, balanceAfter: 8 - days, hasHalfScheduleDate: false, isEmergencySplit: converted && !!to?.splits,
    ...(converted ? { overrides: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', consentToken: 'advance_notice_not_met:convert_to_emergency', needsConsent: false, fromTypeName: 'Annual Leave',
      toTypeName: to?.label ?? null, daysInAdvance: 2, minAdvanceDays: 5, minAdvanceDayType: 'working_days' }] } : {}) };
};
const BALANCE: Record<string, number> = { annual: 8, emergency: 12, medical: 14 };

const errors: string[] = [];
beforeEach(() => { errors.length = 0; });
afterEach(() => { cleanup(); expect(errors, 'every message has its words').toEqual([]); });

async function openForm(p: { to?: ShortNoticeSubmission | null; types?: LeaveTypeOption[]; locale?: Locale; start?: string; end?: string; preview?: (q: Parameters<ReturnType<typeof answerFor>>[0]) => Promise<LeavePreview | null> } = {}) {
  const to = p.to === undefined ? EL : p.to, locale = p.locale ?? 'en';
  const summary = vi.fn(async (q: { leaveTypeId: string }) => ({ pending: 1, taken: 0, balance: 20, available: BALANCE[q.leaveTypeId]! }));
  const flow = vi.fn(async (_question: LeaveApprovalFlowQuestion) => EXAMPLES.usual);
  const submit = vi.fn(async (_data: FormData) => ({ error: 'stop here' }));
  render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => errors.push(String(e.message ?? e))}>
      <RequestLeaveDialog types={p.types ?? typesWith(to)} startDefault={p.start ?? LATE} endDefault={p.end ?? p.start ?? LATE} ownEmploymentId={OWN} submitAction={submit as never} reasons={REASONS}
        previewAction={p.preview ?? (async (q) => answerFor(to)(q))} summaryAction={summary} approvalFlowAction={flow} />
    </NextIntlClientProvider>);
  await userEvent.click(screen.getByRole('button', { name: CATALOGUES[locale].leave.requestLeave }));
  await screen.findByRole('dialog');
  return { summary, flow, submit };
}
const area = () => screen.getByTestId('submitted-as');
const said = () => [...area().querySelectorAll('[data-part="message"] p')].map((line) => line.textContent);
const becomes = (state: string) => waitFor(() => { expect(area().dataset.state).toBe(state); expect(area().getAttribute('aria-busy')).toBe('false'); }, { timeout: 3000 });
/** The two cards: the title, the figure and the line that is shown under it. */
const figures = () => [...screen.getByTestId('submitted-as-figures').querySelectorAll('dl > div')].map((card) =>
  [...card.children].map((part) => part.querySelector('span span:not([aria-hidden])')?.textContent ?? part.textContent));
/** One day of leave on another date: the end date first, because a start date after it is no period. */
const setDate = (value: string) => act(async () => { for (const name of ['endDate', 'startDate']) fireEvent.change(document.querySelector(`input[name="${name}"]`)!, { target: { value } }); });
const buttons = () => within(screen.getByRole('dialog')).getAllByRole('button').map((b) => b.textContent);
const submitButton = (name: string) => screen.queryByRole('button', { name });
const field = (name: string) => document.querySelector<HTMLInputElement>(`form [name="${name}"]`);
const offered = () => [...document.querySelector<HTMLSelectElement>('select[name="leaveReasonId"]')!.options].map((o) => o.text).filter((text) => /emergency|Holiday/.test(text));

describe('too little notice', () => {
  it('the form is Emergency Leave’s, says why, and asks nothing', async () => {
    const { summary, flow, submit } = await openForm({ end: '2027-01-06' });
    await becomes('converted');
    expect(said()).toEqual(['Will be submitted as', 'Emergency Leave', 'The minimum advance notice requirement is not met. Your application will be submitted as Emergency Leave.', 'Annual Leave needs 5 working days of notice. You have given 2.']);
    await waitFor(() => expect(figures()).toEqual([
      ['This application', '2.00 Days', 'Emergency Leave'], ['Available Balance', '12.00 Days', 'Emergency Leave takes its days from Annual Leave'],
    ]), { timeout: 3000 });
    expect(summary.mock.calls.at(-1)![0]).toMatchObject({ leaveTypeId: 'emergency' });
    expect(within(screen.getByTestId('approval-flow')).getByRole('heading', { name: 'Approval flow for Emergency Leave' })).toBeTruthy();
    // The server works the approvers out from the leave type that was chosen and the dates.
    await waitFor(() => expect(flow.mock.calls.at(-1)![0]).toMatchObject({ leaveTypeId: 'annual', startDate: LATE }), { timeout: 3000 });
    expect(submitButton('Submit as Emergency Leave')).toBeTruthy();
    expect(submitButton('Submit request')).toBeNull();
    expect(document.querySelectorAll('[name="overrideConsent"], [name="unpaidConsent"], form input[type="checkbox"]'), 'no tick').toHaveLength(0);
    // The reasons are Emergency Leave's, and one is needed.
    expect(offered()).toEqual(['Family emergency']);
    expect(document.querySelector<HTMLSelectElement>('select[name="leaveReasonId"]')!.required).toBe(true);
    await userEvent.selectOptions(document.querySelector('select[name="leaveReasonId"]')!, 'r-emergency');
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    // What was chosen is posted; what it becomes is not, because the server decides it.
    const post = Object.fromEntries((submit.mock.calls[0]![0] as FormData).entries());
    expect(post).toMatchObject({ leaveTypeId: 'annual', leaveReasonId: 'r-emergency' });
    expect(JSON.stringify(post)).not.toMatch(/convert|submittedAs/i);
  });

  it('a start date with enough notice takes the message away, and everything is Annual Leave’s again', async () => {
    const { summary } = await openForm();
    await becomes('converted');
    await setDate(ENOUGH);
    await becomes('chosen');
    expect(said()).toEqual(['Will be submitted as', 'Annual Leave', 'Annual Leave needs 5 working days of notice. With less, it is submitted as Emergency Leave.']);
    await waitFor(() => expect(figures()).toEqual([['This application', '1.00 Days', 'Annual Leave'], ['Available Balance', '8.00 Days', 'Pending approval: 1.00 Days']]), { timeout: 3000 });
    expect(summary.mock.calls.at(-1)![0]).toMatchObject({ leaveTypeId: 'annual' });
    expect(within(screen.getByTestId('approval-flow')).getByRole('heading', { name: 'Approval Flow' })).toBeTruthy();
    expect(submitButton('Submit request')).toBeTruthy();
    expect(submitButton('Submit as Emergency Leave')).toBeNull();
    expect(offered()).toEqual(['Family emergency', 'Holiday']);
  });

  it('a date that has passed has given no notice, never a negative number', async () => {
    await openForm({ preview: async (q) => { const a = answerFor(EL)(q); return { ...a, overrides: a.overrides!.map((o) => ({ ...o, daysInAdvance: -3, minAdvanceDayType: 'calendar_days' as const })) }; } });
    await becomes('converted');
    expect(said()[3]).toBe('Annual Leave needs 5 days of notice. You have given 0.');
  });

  it('while the days are counted again the last answer stays, marked as being checked; a figure of the other leave type is never shown', async () => {
    const waiting: (() => void)[] = [];
    await openForm({ preview: (q) => new Promise((resolve) => { waiting.push(() => resolve(answerFor(EL)(q))); }) });
    await waitFor(() => expect(waiting).toHaveLength(1), { timeout: 3000 });
    expect([area().dataset.state, said()[1]]).toEqual(['unknown', '—']);
    await act(async () => { waiting[0]!(); });
    await becomes('converted');
    await waitFor(() => expect(figures()[1]![1]).toBe('12.00 Days'), { timeout: 3000 });
    await setDate(ENOUGH);
    await waitFor(() => expect(waiting).toHaveLength(2), { timeout: 3000 });
    expect([area().dataset.state, area().getAttribute('aria-busy')]).toEqual(['converted', 'true']);
    expect(submitButton('Submit as Emergency Leave')).toBeTruthy();
    await act(async () => { waiting[1]!(); });
    expect(area().dataset.state).toBe('chosen');
    const reading = () => screen.getByTestId('submitted-as-figures').getAttribute('aria-busy');
    expect([figures()[1]![1], reading()], 'until the balance of Annual Leave is read').toEqual(['—', 'true']);
    await waitFor(() => expect([figures()[1]![1], reading()]).toEqual(['8.00 Days', 'false']), { timeout: 3000 });
  });

  it('no active Emergency Leave: says that it cannot be submitted, and names the setting', async () => {
    const { flow } = await openForm({ to: null });
    await becomes('unavailable');
    const approvers = screen.getByTestId('approval-flow');
    expect(approvers.textContent, 'and not that it can still be submitted').toBe('Approval FlowCannot be submitted');
    expect(flow, 'nobody is asked who would approve it').not.toHaveBeenCalled();
    expect(said()[1]).toBe('Cannot be submitted');
    expect(said()[2]).toContain(`“${en.admin.leave.offerEmergencyLabel}”`);
    expect(said()[3]).toBe('Annual Leave needs 5 working days of notice. You have given 2.');
    expect(submitButton('Submit request')).toBeTruthy();
    await setDate(ENOUGH);
    await becomes('chosen');
    await waitFor(() => expect(approvers.querySelectorAll('li').length).toBeGreaterThan(0), { timeout: 3000 });
    expect(approvers.textContent).not.toContain('Cannot be submitted');
  });

  it('half a day that would become a divided Emergency Leave: the approvers’ place says that it is not for this duration', async () => {
    await openForm({ to: { ...EL, splits: true } });
    await becomes('converted');
    const approvers = screen.getByTestId('approval-flow');
    await waitFor(() => expect(approvers.querySelectorAll('li').length).toBeGreaterThan(0), { timeout: 3000 });
    await userEvent.selectOptions(document.querySelector('select[name="durationType"]')!, 'half_day_am');
    await becomes('converted');
    expect(approvers.querySelector('[aria-live]')!.textContent).toBe('Emergency Leave cannot be taken for this duration. Choose another duration.');
  });

  it('HR ticked the box after the page was opened: the server’s answer is still what is shown', async () => {
    await openForm({ types: typesWith(EL).map(({ shortNotice: _shortNotice, ...type }) => type) });
    await becomes('converted');
    expect(said().slice(0, 2)).toEqual(['Will be submitted as', 'Emergency Leave']);
    expect(submitButton('Submit as Emergency Leave')).toBeTruthy();
  });

  it('hourly leave is asked about as well, once both times are there', async () => {
    const asked = vi.fn(async (q: Parameters<ReturnType<typeof answerFor>>[0]) => ({ ...answerFor(EL)(q), days: 0.25 }));
    await openForm({ preview: asked });
    await becomes('converted');
    await userEvent.selectOptions(document.querySelector('select[name="durationType"]')!, 'hourly');
    await waitFor(() => expect(area().dataset.state).toBe('unknown'));
    const before = asked.mock.calls.length;
    for (const [name, value] of [['fromTime', '09:00'], ['toTime', '11:00']] as const) await act(async () => { fireEvent.change(field(name)!, { target: { value } }); });
    await becomes('converted');
    expect(asked.mock.calls.length).toBeGreaterThan(before);
    expect(asked.mock.calls.at(-1)![0]).toMatchObject({ durationType: 'hourly', fromTime: '09:00', toTime: '11:00' });
  });
});

describe('an Emergency Leave that is divided into paid and unpaid days', () => {
  const SPLIT: ShortNoticeSubmission = { ...EL, splits: true };
  it('asks its two questions under Annual Leave too, and keeps the document and the remark', async () => {
    const { submit, summary } = await openForm({ to: SPLIT });
    await becomes('converted');
    const asked = await screen.findByTestId('divided-emergency');
    expect(within(asked).getByRole('checkbox').getAttribute('name')).toBe('unpaidConsent');
    expect([field('document') !== null, field('employeeRemark') !== null]).toEqual([true, true]);
    // The first of its days come from Annual Leave, so that is the balance beside them.
    await waitFor(() => expect(figures()[1]).toEqual(['Available Balance', '8.00 Days', en.leave.emergency.formHint]), { timeout: 3000 });
    expect(summary.mock.calls.at(-1)![0]).toMatchObject({ leaveTypeId: 'annual' });
    await userEvent.click(within(asked).getByRole('checkbox'));
    await userEvent.selectOptions(document.querySelector('select[name="leaveReasonId"]')!, 'r-emergency');
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries((submit.mock.calls[0]![0] as FormData).entries())).toMatchObject({ leaveTypeId: 'annual', unpaidConsent: 'on', reasonCategory: 'personal' });
    await setDate(ENOUGH);
    await becomes('chosen');
    expect(screen.queryByTestId('divided-emergency')).toBeNull();
  });
});

describe('a leave type without the setting', () => {
  it('has the form it had: no area, the two figures in their table, and the button’s own words', async () => {
    await openForm({ types: typesWith(EL).map(({ shortNotice: _shortNotice, ...type }) => type), start: ENOUGH });
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Pending approval' })).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('submitted-as')).toBeNull();
    expect(screen.queryByTestId('submitted-as-figures')).toBeNull();
    const button = submitButton('Submit request')!;
    expect([button.textContent, button.children.length], 'nothing kept inside the button').toEqual(['Submit request', 0]);
    expect(buttons().some((text) => text?.includes('Submit as'))).toBe(false);
  });

  it('chosen beside one that has it: the area is gone with the choice', async () => {
    await openForm();
    await becomes('converted');
    await userEvent.selectOptions(document.querySelector('select[name="leaveTypeId"]')!, 'medical');
    expect(screen.queryByTestId('submitted-as')).toBeNull();
    expect(submitButton('Submit request')).toBeTruthy();
  });
});

describe('a leave type whose Reason field is not the one of Emergency Leave', () => {
  it('Optional for Emergency Leave, Required for the one that was chosen: the list and the need for one follow the submission', async () => {
    const to: ShortNoticeSubmission = { ...EL, reasonRule: { setting: 'optional', reasonIds: ['r-emergency'] } };
    const [annual, ...others] = typesWith(to);
    const { submit } = await openForm({ to, types: [{ ...annual!, reasonRule: { setting: 'required', reasonIds: ['r-holiday'] } }, ...others] });
    const needed = () => document.querySelector<HTMLSelectElement>('select[name="leaveReasonId"]')!.required;
    await becomes('converted');
    expect([offered(), needed()]).toEqual([['Family emergency'], false]);
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect((submit.mock.calls[0]![0] as FormData).get('leaveReasonId'), 'no reason was chosen, and none is made up').toBe('');
    await setDate(ENOUGH);
    await becomes('chosen');
    expect([offered(), needed()]).toEqual([['Holiday'], true]);
  });
});

describe.each(LOCALES)('in %s', (locale) => {
  it.each([['one application', EL], ['divided', { ...EL, splits: true }], ['no active Emergency Leave', null]] as const)('every sentence has its words: %s', async (_name, to) => {
    await openForm({ locale, to });
    await becomes(to ? 'converted' : 'unavailable');
    expect(said().join(' ')).not.toMatch(/submittedAs\.|errors\.|override\.|\{/);
    expect(said().join(' ')).toContain('Annual Leave');
    await setDate(ENOUGH);
    await becomes('chosen');
    expect(said()[1]).toBe('Annual Leave');
  });
});
