/**
 * Board 4ba2e127 — Approval Flow on the leave form, RENDERED under the shipping catalogues (next-intl's onError is collected,
 * so a missing key fails here): what each answer says, what the form asks and when, and that an answer which comes late, or
 * not at all, changes neither what is shown nor what is submitted. Where things stand, and that they stay there, is measured
 * in test/leave-approval-flow-4ba2e127.browser.test.tsx; who the approvers are is test/leave-approval-flow-4ba2e127-db.test.ts.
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
import { ApprovalFlow } from '../components/leave/approval-flow';
import { EditLeaveDialog } from '../components/leave/edit-leave-dialog';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import type { LeaveApprovalFlow, LeaveApprovalFlowQuestion } from '../lib/leave-approval-flow';
import { EXAMPLES } from './helpers/leave-approval-flow-examples';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const OWN = 'dddddddd-1111-4111-8111-111111111111';
const TYPES: LeaveTypeOption[] = [
  { id: 'annual', label: 'Annual Leave', code: 'ANNUAL', durations: ['full_day', 'half_day_am', 'hourly'] },
  { id: 'study', label: 'Study Leave', code: 'STD', durations: null },
  { id: 'emergency', label: 'Emergency Leave', code: 'EMERGENCY', durations: null },
];
const PREVIEW: LeavePreview = { days: 1, balanceAvailable: 8, balanceAfter: 7, hasHalfScheduleDate: false, isEmergencySplit: false };
const QUESTION: LeaveApprovalFlowQuestion = { employmentId: OWN, leaveTypeId: 'annual', days: 1, durationType: 'full_day' };

const errors: string[] = [];
const said = (locale: Locale, node: React.ReactNode) => (
  <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => errors.push(String(e.message ?? e))}>{node}</NextIntlClientProvider>
);
beforeEach(() => { errors.length = 0; });
afterEach(() => { cleanup(); expect(errors, 'every message has its words').toEqual([]); });

const section = () => screen.getByTestId('approval-flow');
const text = () => section().textContent!;
const settled = () => waitFor(() => expect(section().querySelector('[aria-live]')!.getAttribute('aria-busy')).toBe('false'));
const draw = async (answer: LeaveApprovalFlow | null, locale: Locale = 'en') => {
  render(said(locale, <ApprovalFlow action={async () => answer} question={QUESTION} waiting={false} />));
  await settled();
};
const levels = () => within(section()).getAllByRole('listitem').map((item) => [...item.querySelectorAll('p')].map((p) => p.textContent));

type Asked = { question: LeaveApprovalFlowQuestion; answer: (flow: LeaveApprovalFlow | null) => Promise<void>; fail: () => Promise<void> };
/** An action whose answers come when the test says so. */
const held = () => {
  const asked: Asked[] = [];
  const action = (question: LeaveApprovalFlowQuestion) => new Promise<LeaveApprovalFlow | null>((resolve, reject) => {
    asked.push({ question, answer: (flow) => act(async () => { resolve(flow); }), fail: () => act(async () => { reject(new Error('no connection')); }) });
  });
  return { action, asked };
};
const openForm = async (over: Partial<React.ComponentProps<typeof RequestLeaveDialog>> = {}) => {
  const submit = vi.fn(async (_data: FormData) => ({ error: 'stop here' }));
  render(said('en', <RequestLeaveDialog types={TYPES} startDefault="2026-12-28" endDefault="2026-12-28" ownEmploymentId={OWN} submitAction={submit as never}
    previewAction={async (p) => ({ ...PREVIEW, days: 1 + (Date.parse(p.endDate) - Date.parse(p.startDate)) / 86_400_000 })} summaryAction={async () => ({ pending: 0, taken: 0, balance: 2, available: 2 })} {...over} />));
  await userEvent.click(screen.getByRole('button', { name: en.leave.requestLeave }));
  await screen.findByRole('dialog');
  return submit;
};
const chooseType = async (name: string) => {
  await userEvent.selectOptions(document.querySelector('select[name="leaveTypeId"]')!, name);
};
const setDate = (name: 'startDate' | 'endDate', value: string) => act(async () => { fireEvent.change(document.querySelector(`input[name="${name}"]`)!, { target: { value } }); });
const submitForm = () => act(async () => { fireEvent.submit(document.querySelector('form')!); });
const count = async (asked: unknown[], n: number) => { await waitFor(() => expect(asked).toHaveLength(n), { timeout: 3000 }); };
/** Longer than both waits of the form together, for "nothing was asked". */
const quiet = () => act(async () => { await new Promise((done) => setTimeout(done, 700)); });

describe('what it says', () => {
  it('each level in order, with the name, the Employee ID and the position, in a list of its own under a heading', async () => {
    await draw(EXAMPLES.usual);
    expect(levels()).toEqual([['Level 1', 'Farid Osman · CHCE0103', 'Operations Manager'], ['Level 2', 'HR administrators']]);
    expect(screen.getByRole('region', { name: 'Approval Flow' })).toBe(section());
    expect(within(section()).getByRole('heading', { level: 3, name: 'Approval Flow' })).toBeTruthy();
    expect(section().querySelectorAll('ol')).toHaveLength(1);
    // The number in the circle repeats "Level 1", so it is not read out twice; a change of the list is announced politely.
    expect([...section().querySelectorAll('li > span')].map((el) => [el.textContent, el.getAttribute('aria-hidden')])).toEqual([['1', 'true'], ['2', 'true']]);
    expect(section().querySelector('ol')!.closest('[aria-live]')!.getAttribute('aria-live')).toBe('polite');
    expect(section().querySelectorAll('button, a, input, select, textarea, [tabindex]'), 'for reading only').toHaveLength(0);
  });

  it.each([
    ['any one of several', EXAMPLES.anyOne, [['Level 1', 'Farid Osman · CHCE0103 or', 'Operations Manager', 'Nur Ainaa · CHCE0080', 'Finance Manager', 'Any one of them can approve'], ['Level 2', 'HR administrators']]],
    ['everyone in a level at once', EXAMPLES.everyone, [['Level 1', 'Farid Osman · CHCE0103 and', 'Operations Manager', 'Nur Ainaa · CHCE0080', 'Finance Manager', 'All of them are asked at once, and every one must approve'], ['Level 2', 'HR administrators']]],
    ['somebody who cannot act', EXAMPLES.unavailable, [['Level 1', 'Farid Osman · CHCE0103', 'Operations Manager'], ['Level 2', 'This approver is not available. Contact HR.']]],
    ['HR alone', EXAMPLES.hrDecides, [['Level 1', 'HR administrators']]],
  ] as [string, LeaveApprovalFlow, string[][]][])('%s', async (_name, answer, shown) => {
    await draw(answer);
    expect(levels()).toEqual(shown);
  });

  it('no position recorded: the name and the Employee ID; no Employee ID either: the name', async () => {
    await draw({ state: 'flow', parts: [{ heading: null, skipped: [], levels: [{ approvers: [{ type: 'person', name: 'Bella Second', employeeCode: 'CHCE0080', position: null }] }, { approvers: [{ type: 'person', name: 'Chan Third', employeeCode: null, position: null }] }] }] });
    expect(levels()).toEqual([['Level 1', 'Bella Second · CHCE0080'], ['Level 2', 'Chan Third']]);
  });

  it('a skipped level has a line of its own under the levels that count', async () => {
    await draw(EXAMPLES.skipped);
    expect(levels()).toEqual([['Level 1', 'HR administrators']]);
    expect(text()).toMatch(/Direct Superior is skipped\. None is recorded for this employee\.$/);
  });

  it('split Emergency Leave: a heading for each part, each with its own list from Level 1', async () => {
    await draw(EXAMPLES.split);
    expect(within(section()).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Annual Leave, 2 days', 'Unpaid Leave, 1 day']);
    expect([...section().querySelectorAll('ol')].map((list) => list.querySelectorAll('li').length)).toEqual([2, 2]);
    expect(levels().map(([at]) => at)).toEqual(['Level 1', 'Level 2', 'Level 1', 'Level 2']);
  });

  it('nothing chosen, dates to come, and an answer that could not be read', async () => {
    const action = vi.fn(async () => EXAMPLES.usual);
    render(said('en', <ApprovalFlow action={action} question={null} waiting={false} />));
    expect(text()).toBe('Approval FlowChoose a leave type to see the approvers.');
    await quiet();
    expect(action).not.toHaveBeenCalled();
    cleanup();
    await draw(EXAMPLES.datesNeeded);
    expect(text()).toBe('Approval FlowEnter the dates to see the approvers.');
    cleanup();
    await draw(null);
    expect(text()).toBe('Approval FlowThe approvers cannot be shown right now. You can still submit.');
  });

  it.each(LOCALES)('%s: every answer has its words, and none is left in English', async (locale) => {
    const words = CATALOGUES[locale].leave.approvalFlow;
    for (const answer of [EXAMPLES.long, EXAMPLES.split, EXAMPLES.datesNeeded, null]) {
      await draw(answer, locale);
      expect(text()).toContain(words.title);
      cleanup();
    }
    await draw(EXAMPLES.long, locale);
    expect(text()).toContain(words.anyOne);
    expect(text()).toContain(words.approverUnavailable);
    expect(section().querySelectorAll('ol + div p'), 'seven kinds can be skipped').toHaveLength(7);
    expect(text()).not.toMatch(/\{|leave\.approvalFlow|undefined/);
    if (locale !== 'en') for (const [key, value] of Object.entries(words)) expect([key, value]).not.toEqual([key, (en.leave.approvalFlow as Record<string, string>)[key]]);
  });
});

describe('what the form asks', () => {
  it('asks for the employee and the leave type on the form, and again when the number of days changes, not when only the dates do', async () => {
    const { action, asked } = held();
    await openForm({ approvalFlowAction: action });
    await count(asked, 1);
    expect(asked[0]!.question).toEqual({ employmentId: OWN, leaveTypeId: 'annual', days: 1, durationType: 'full_day' });
    await asked[0]!.answer(EXAMPLES.usual);
    await settled();
    await setDate('endDate', '2026-12-30');
    await count(asked, 2);
    expect(asked[1]!.question).toEqual({ employmentId: OWN, leaveTypeId: 'annual', days: 3, durationType: 'full_day' });
    // The answer it had stays, marked as being worked out again.
    expect(levels()).toHaveLength(2);
    expect(section().querySelector('[aria-live]')!.getAttribute('aria-busy')).toBe('true');
    await asked[1]!.answer(EXAMPLES.hrDecides);
    expect(levels()).toHaveLength(1);
    await setDate('startDate', '2026-12-29');
    await setDate('endDate', '2026-12-31');
    await quiet();
    expect(asked, 'three days as before').toHaveLength(2);
    expect(section().querySelector('[aria-live]')!.getAttribute('aria-busy')).toBe('false');
  });

  it('an employee chosen on the form is the one asked about, and nobody until one is chosen', async () => {
    const { action, asked } = held();
    await openForm({ approvalFlowAction: action, ownEmploymentId: undefined, employeeOptions: [{ id: 'emp-1', name: 'Aina One' }, { id: 'emp-2', name: 'Bakri Two' }] });
    await count(asked, 1);
    await asked[0]!.answer(EXAMPLES.usual);
    await act(async () => { fireEvent.change(document.querySelector('select[name="employmentId"]')!, { target: { value: 'emp-2' } }); });
    expect(text(), 'the first employee’s approvers are gone at once').not.toContain('Farid');
    await count(asked, 2);
    expect(asked.map(({ question }) => question.employmentId)).toEqual(['emp-1', 'emp-2']);
    await asked[1]!.answer(EXAMPLES.onBehalf);
    expect(text()).toContain('Siti Hajar');
    cleanup();
    const none = held();
    await openForm({ approvalFlowAction: none.action, ownEmploymentId: OWN, employeeOptions: [{ id: '', name: 'Select an employee' }, { id: 'emp-1', name: 'Aina One' }] });
    await quiet();
    expect(none.asked).toHaveLength(0);
  });

  it('a late answer for the leave type chosen before is never shown, whichever comes first', async () => {
    const { action, asked } = held();
    await openForm({ approvalFlowAction: action });
    await count(asked, 1);
    await chooseType('Study Leave');
    await count(asked, 2);
    expect(asked[1]!.question.leaveTypeId).toBe('study');
    await asked[0]!.answer(EXAMPLES.usual);
    expect(text(), 'the answer about Annual Leave').not.toContain('Farid');
    await asked[1]!.answer(EXAMPLES.onBehalf);
    expect(text()).toContain('Siti Hajar');
    // And back again: Study Leave's approvers do not stand under Annual Leave while that is asked.
    await chooseType('Annual Leave');
    expect(text()).not.toContain('Siti Hajar');
    await count(asked, 3);
    await asked[2]!.answer(EXAMPLES.usual);
    expect(text()).toContain('Farid Osman');
  });

  it('a split Emergency Leave: the dates and the reason are part of the question, and the reason is submitted as chosen', async () => {
    const { action, asked } = held();
    const submit = await openForm({ approvalFlowAction: action, defaultTypeId: 'emergency' });
    await count(asked, 1);
    expect(asked[0]!.question).toEqual({ employmentId: OWN, leaveTypeId: 'emergency', days: 1, durationType: 'full_day', startDate: '2026-12-28', endDate: '2026-12-28' });
    await asked[0]!.answer(EXAMPLES.split);
    const reason = document.querySelector<HTMLSelectElement>('select[name="reasonCategory"]')!;
    expect(reason.value).toBe('personal');
    await userEvent.selectOptions(reason, 'illness');
    await count(asked, 2);
    expect(asked[1]!.question).toMatchObject({ reasonCategory: 'illness' });
    await asked[1]!.answer(EXAMPLES.usual);
    await submitForm();
    expect((submit.mock.calls[0]![0] as FormData).get('reasonCategory')).toBe('illness');
    // Another leave type and back: the box starts again from its first value, as it always has.
    await chooseType('Study Leave');
    await chooseType('Emergency Leave');
    expect(document.querySelector<HTMLSelectElement>('select[name="reasonCategory"]')!.value).toBe('personal');
  });

  it('half a day and hours are asked as such', async () => {
    const { action, asked } = held();
    await openForm({ approvalFlowAction: action });
    await count(asked, 1);
    await act(async () => { fireEvent.change(document.querySelector('select[name="durationType"]')!, { target: { value: 'half_day_am' } }); });
    await count(asked, 2);
    expect(asked[1]!.question).toMatchObject({ durationType: 'half_day_am', days: null });
  });
});

describe('a read that fails', () => {
  it.each([['is refused', false], ['breaks off', true]])('that %s says so, and the form is submitted as before', async (_name, breaks) => {
    const { action, asked } = held();
    const submit = await openForm({ approvalFlowAction: action });
    await count(asked, 1);
    await (breaks ? asked[0]!.fail() : asked[0]!.answer(null));
    expect(text()).toContain('The approvers cannot be shown right now. You can still submit.');
    expect(screen.getByRole('button', { name: en.leave.submitRequest })).toBeEnabled();
    await submitForm();
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    // Asked again with the next change, not on its own.
    await quiet();
    expect(asked).toHaveLength(1);
    await setDate('endDate', '2026-12-29');
    await count(asked, 2);
  });

  it('an answer that never comes does not hold Submit, and nothing of the section is submitted', async () => {
    const posted = async (approvalFlowAction?: React.ComponentProps<typeof RequestLeaveDialog>['approvalFlowAction']) => {
      const submit = await openForm({ approvalFlowAction });
      await waitFor(() => expect(screen.getByTestId('leave-total').getAttribute('aria-busy')).toBe('false'));
      await quiet();
      expect(screen.getByRole('button', { name: en.leave.submitRequest })).toBeEnabled();
      await submitForm();
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
      const fields = [...(submit.mock.calls[0]![0] as FormData).entries()].map(([name, value]) => [name, typeof value === 'string' ? value : 'file']);
      cleanup();
      return fields;
    };
    const { action, asked } = held();
    const withSection = await posted(action);
    expect(asked).toHaveLength(1);
    expect(withSection).toEqual(await posted());
    expect(withSection.length).toBeGreaterThan(4);
  });
});

describe('the other leave forms', () => {
  it('Edit has no such section', async () => {
    render(said('en', <EditLeaveDialog leaveRequestId="req" types={TYPES} submitAction={vi.fn() as never}
      current={{ leaveTypeId: 'annual', startDate: '2026-12-28', endDate: '2026-12-28', durationType: 'full_day', reason: null, employeeRemark: null }} />));
    await userEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.queryByTestId('approval-flow')).toBeNull();
  });
});
