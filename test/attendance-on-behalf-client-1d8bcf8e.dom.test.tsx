/** Board 1d8bcf8e — the client parts of Attendance > Approve On Behalf: what the filter puts in the address, and what the decision
 *  form posts, refuses and does with the answer. In the real English wording. Fictional people. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const seen = vi.hoisted(() => ({ push: vi.fn(), toast: vi.fn(() => true), refresh: vi.fn(async () => {}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: seen.push }) }));
vi.mock('../components/shell-approval-facts', () => ({ useShellApprovalFacts: () => ({ refresh: seen.refresh }) }));
vi.mock('../components/ui/toast-trigger', () => ({ useActionFeedbackToast: () => seen.toast }));
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { OnBehalfDecisionForm, OnBehalfFilter, OnBehalfWaiting } from '../app/attendance/on-behalf/approve/on-behalf-client';
import type { AttendanceSubmissionAction } from '../components/attendance-submission-form';
import { ON_BEHALF_APPROVE_PATH as PATH, type OnBehalfFilters } from '../lib/attendance-on-behalf-query';

const intl = (children: React.ReactNode) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>{children}</NextIntlClientProvider>;
const words = en.attendanceApproveOnBehalf;
beforeEach(() => { for (const mock of Object.values(seen)) mock.mockClear(); });
afterEach(cleanup);

describe('the filter', () => {
  const form = () => screen.getByTestId('on-behalf-filter') as HTMLFormElement;
  const field = (name: string) => form().elements.namedItem(name) as HTMLInputElement;
  const dates = () => screen.getByRole('button', { name: new RegExp(`^${words.filter.submitted}`) });
  const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  const show = (filters: OnBehalfFilters = {}) => render(intl(<OnBehalfFilter filters={filters} />));

  it('opens the address of what was chosen, without the empty fields', () => {
    show();
    apply();
    expect(seen.push).toHaveBeenLastCalledWith(PATH, { scroll: false });
    fireEvent.change(field('approver'), { target: { value: 'Ana' } });
    fireEvent.change(field('type'), { target: { value: 'irregularity' } });
    fireEvent.change(field('waiting'), { target: { value: '7' } });
    apply();
    expect(seen.push).toHaveBeenLastCalledWith(`${PATH}?approver=Ana&type=irregularity&waiting=7`, { scroll: false });
  });

  it('shows what is applied, and is a plain GET form without a script', () => {
    show({ approver: 'Ana', employee: 'EMP-1', type: 'self_overtime', from: '2026-12-01', to: '2026-12-31', waiting: 14 });
    expect(Object.fromEntries(new FormData(form()))).toEqual({ approver: 'Ana', employee: 'EMP-1', type: 'self_overtime', from: '2026-12-01', to: '2026-12-31', waiting: '14' });
    expect([form().getAttribute('method'), form().getAttribute('action')]).toEqual(['GET', PATH]);
    expect(dates().textContent).toContain('01-Dec-2026 to 31-Dec-2026');
    expect(screen.getByRole('link', { name: 'Clear All' }).getAttribute('href')).toBe(PATH);
  });

  it('one field holds both ends of the submission date; Escape and Done give the focus back', () => {
    show();
    expect(dates().textContent).toContain('Any date');
    fireEvent.click(dates());
    const panel = screen.getByRole('dialog');
    fireEvent.change(screen.getByLabelText(new RegExp(`^${words.filter.fromLabel}`)), { target: { value: '2026-12-01' } });
    expect(dates().textContent).toContain('From 01-Dec-2026');
    fireEvent.change(screen.getByLabelText(new RegExp(`^${words.filter.toLabel}`)), { target: { value: '2026-12-15' } });
    expect(screen.getByLabelText(new RegExp(`^${words.filter.fromLabel}`)).getAttribute('max')).toBe('2026-12-15');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(panel.isConnected).toBe(false);
    expect(document.activeElement).toBe(dates());
    apply();
    expect(seen.push).toHaveBeenLastCalledWith(`${PATH}?from=2026-12-01&to=2026-12-15`, { scroll: false });
    fireEvent.click(dates());
    fireEvent.click(screen.getByRole('button', { name: 'Clear dates' }));
    expect(dates().textContent).toContain('Any date');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(dates());
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Clear All also empties what was typed but never applied', () => {
    show();
    fireEvent.change(field('employee'), { target: { value: 'typed' } });
    fireEvent.click(screen.getByRole('link', { name: 'Clear All' }));
    expect(field('employee').value).toBe('');
  });
});

describe('the decision', () => {
  const FIELDS = { correctionId: 'request-1', workflowStage: '0', workflowParticipant: '0:1', onBehalfOf: 'approver-1', returnTo: `${PATH}?open=approver-1` };
  const show = (action: AttendanceSubmissionAction) => render(intl(<><a id="heading" href="#heading">Approver</a><OnBehalfDecisionForm action={action} fields={FIELDS} focusId="heading" /></>));
  const remarks = () => screen.getByLabelText<HTMLTextAreaElement>(words.remarks);
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  const press = (name: string) => act(async () => void fireEvent.click(button(name)));
  const posted = (action: ReturnType<typeof vi.fn>) => { const data = Object.fromEntries(action.mock.lastCall![0] as FormData); delete data.__aihrNavigation; return data; };

  it('approves without a remark, and rejects only with one', async () => {
    const action = vi.fn(async () => ({ error: 'Fictional refusal' }));
    show(action);
    await press('Reject On Behalf');
    expect(action, 'the browser asks for the remark first').not.toHaveBeenCalled();
    expect(remarks().validationMessage).toBe(words.remarksRequired);
    fireEvent.input(remarks(), { target: { value: '   ' } });
    await press('Reject On Behalf');
    expect(action, 'spaces are no remark').not.toHaveBeenCalled();
    await press('Approve On Behalf');
    expect(posted(action)).toEqual({ ...FIELDS, remarks: '   ', decision: 'approved' });
    fireEvent.input(remarks(), { target: { value: 'Wrong day' } });
    await waitFor(() => expect(button('Reject On Behalf')).toBeEnabled());
    await press('Reject On Behalf');
    expect(posted(action)).toEqual({ ...FIELDS, remarks: 'Wrong day', decision: 'rejected' });
  });

  it('a refusal stays on the form with what was typed; nothing is opened', async () => {
    show(async () => ({ error: 'Someone else decided this.' }));
    fireEvent.input(remarks(), { target: { value: 'Seen the shift plan' } });
    await press('Approve On Behalf');
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else decided this.');
    expect(remarks().value).toBe('Seen the shift plan');
    expect(seen.push).not.toHaveBeenCalled();
  });

  it('an accepted decision opens the same view, says so once, reads the badges again and keeps the keyboard on the page', async () => {
    show(async () => ({ navigate: `${PATH}?open=approver-1&toast=Recorded`, refreshShellApprovals: true }));
    await press('Approve On Behalf');
    await waitFor(() => expect(seen.push).toHaveBeenCalledExactlyOnceWith(`${PATH}?open=approver-1`, { scroll: false }));
    expect(String((seen.toast.mock.lastCall as unknown as [URLSearchParams])[0])).toBe('toast=Recorded');
    expect(seen.refresh).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(document.getElementById('heading'));
  });

  it('never follows an answer out of the application', async () => {
    show(async () => ({ navigate: 'https://example.invalid/' }));
    await press('Approve On Behalf');
    await waitFor(() => expect(button('Approve On Behalf')).toBeEnabled());
    expect(seen.push).not.toHaveBeenCalled();
  });

  it('while it is sent only the pressed button shows it, and neither can be pressed again', async () => {
    let finish!: (value: { error: string }) => void;
    const action = vi.fn(() => new Promise<{ error: string }>((done) => { finish = done; }));
    show(action);
    await press('Approve On Behalf');
    const [reject, approve] = screen.getAllByRole<HTMLButtonElement>('button');
    expect(approve).toHaveAttribute('aria-busy', 'true');
    expect(reject).not.toHaveAttribute('aria-busy', 'true');
    expect(reject.textContent).toBe('Reject On Behalf');
    expect([reject.disabled, approve.disabled]).toEqual([true, true]);
    await act(async () => finish({ error: 'Fictional refusal' }));
    await waitFor(() => expect([reject.disabled, approve.disabled]).toEqual([false, false]));
    expect([reject.type, approve.type]).toEqual(['submit', 'submit']);
    expect(action).toHaveBeenCalledOnce();
  });
});

it('the number of waiting requests takes the keyboard only when what had it has left the page', () => {
  const page = (card: boolean, count: number) => <><OnBehalfWaiting id="waiting">{count} waiting</OnBehalfWaiting>{card && <a href="#card">Ana</a>}<button>Other</button></>;
  const { rerender } = render(page(true, 2));
  expect(document.activeElement, 'not when the page opens').toBe(document.body);
  screen.getByRole('button').focus();
  rerender(page(true, 1));
  expect(document.activeElement).toBe(screen.getByRole('button'));
  screen.getByRole('link').focus();
  rerender(page(false, 0));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '0 waiting' }));
});

it.each(Object.entries({ ms, ta, th, vi: vi_, zh }))('the page has its own words in %s', (_locale, catalogue) => {
  const flat = (value: object, path = ''): [string, string][] => Object.entries(value).flatMap(([key, v]) => typeof v === 'string' ? [[`${path}${key}`, v] as [string, string]] : flat(v as object, `${path}${key}.`));
  const own = new Map(flat(catalogue.attendanceApproveOnBehalf)), english = flat(words);
  expect([...own.keys()].sort()).toEqual(english.map(([key]) => key).sort());
  const same = english.filter(([key, text]) => own.get(key) === text).map(([key]) => key);
  expect(same.filter((key) => !['detail', 'col.status'].includes(key)), 'left in English').toEqual([]);
});
