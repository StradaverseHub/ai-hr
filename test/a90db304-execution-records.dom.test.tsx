/**
 * Board a90db304: THE LIST OF THE HISTORY LOG AND VIEW RESULTS, rendered, for manual and automatic runs: the status and its counts,
 * a run that stopped, a run that is still going, the filters in the address, and the parts of View Results.
 *
 * Which runs the server hands over is in test/a90db304-execution-records-db.test.ts. jsdom applies no CSS. Fictional data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/admin/leave-config/generate/history',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import messages from '../messages/en.json';
import { GenerateRecords } from '../components/leave/generate-records';
import type { LeaveGenerationRunRecord } from '../packs/leave/service';
import { failed, failedServer } from './helpers/generate-failed-data';
import { generationResults, generationRun, noReads } from './helpers/generation-run';

const R = messages.admin.leaveGenerate.records;
const F = messages.admin.leaveGenerate.failed;
// fed8129b revision 2 — UPDATED ON PURPOSE: the list has a page of its own.
const PATH = '/admin/leave-config/generate/history';
const ID = { night: '7f4a1c2e-0000-4000-8000-000000000001', going: '3b9d22e1-0000-4000-8000-000000000002', stopped: '5c1e77aa-0000-4000-8000-000000000003', manual: '9d0b13f4-0000-4000-8000-000000000004' };
const automatic = { executionType: 'scheduler', runBy: null, employeeGroup: 'existing', leaveTypes: ['Annual Leave', 'Medical Leave'], untilMonth: 12 } as const;
const none = { employeesProcessed: null, employeesPassed: null, employeesFailed: null, employeesErrored: null, granted: null, forfeits: null };
const night = generationRun({ id: ID.night, ...automatic, leaveTypes: [...automatic.leaveTypes], status: 'partial', employeesPassed: 1208, employeesFailed: 4, employeesErrored: 1 });
const going = generationRun({ id: ID.going, ...automatic, leaveTypes: [...automatic.leaveTypes], employeeGroup: 'new_joiner', status: 'running', ...none });
const halted = generationRun({ id: ID.stopped, status: 'failed', stopped: true, failureReason: 'engine_error', ...none });
const manual = generationRun({ id: ID.manual, people: { total: 9, ready: 1, granted: 2, notEligible: 5, needsReview: 1 }, employeesSelected: 9 });
/** An automatic run keeps the counts by status too (fed8129b). */
const later = generationRun({ ...night, id: ID.going, people: { total: 1213, ready: 6, granted: 1202, notEligible: 4, needsReview: 1 }, employeesSelected: 1213, employeesGiven: 6 });

type Props = Parameters<typeof GenerateRecords>[0];
const mount = (rows: readonly LeaveGenerationRunRecord[], over: Partial<Props> = {}) => {
  const view = (more: Partial<Props> = {}) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">
      <GenerateRecords rows={rows} size={10} from={1} total={{ count: rows.length, capped: false }} previousHref={null} nextHref={null} narrowed={{}} leaveType={null} {...noReads} {...over} {...more} />
    </NextIntlClientProvider>
  );
  return { ...render(view()), view };
};
const cells = (id: string) => [...document.querySelectorAll(`tr[data-run="${id}"] td`)].map((c) => c.textContent);
const openRun = (id: string) => window.history.replaceState(null, '', `${PATH}?results=${id}`);

beforeEach(() => { push.mockReset(); window.history.replaceState(null, '', PATH); });
afterEach(() => { vi.useRealTimers(); });

describe('the list', () => {
  // fed8129b — UPDATED ON PURPOSE: the year, the month and the leave types share a column, and the employees are counted by status
  // before the four counts this board added, which stay.
  it('an automatic run has its group, its month and four counts that add up; a manual one has who made it', () => {
    mount([night, later, manual]);
    const kept = ['Automatic Scheduler', '2026 · DecemberAnnual Leave, Medical Leave', 'Existing Employee'];
    expect(cells(ID.night).slice(1, 11)).toEqual([...kept, '3', R.notRecorded, '1,213', '1,208', '4', '1', 'Partially completed']);
    expect(cells(ID.going).slice(1, 14)).toEqual([...kept, '1,213', '6', '1,202', '4', '1', '1,213', '1,208', '4', '1', 'Partially completed']);
    expect(cells(ID.manual).slice(1, 14)).toEqual(['ManualFictional Officer', '2026Annual Leave', 'By criteria', '9', '1', '2', '5', '1', '3', '3', '0', '0', 'Completed']);
  });

  it('a run that stopped says so in place of the counts, and one that is going has none yet', () => {
    mount([halted, going]);
    const stopped = document.querySelector(`tr[data-run="${ID.stopped}"]`)!;
    expect(within(stopped as HTMLElement).getByText(R.stopped).closest('td')!.colSpan).toBe(9);
    expect(cells(ID.stopped).at(-2)).toBe('Failed');
    expect(cells(ID.going).slice(4, 14)).toEqual([...Array.from({ length: 9 }, () => '–'), 'Running']);
  });

  it('says what Successful, Not granted and Failed mean', () => {
    mount([manual]);
    const meaning = within(screen.getByTestId('generate-records-meaning'));
    for (const words of [R.successfulMeans, R.notGrantedMeans, R.failedMeans]) expect(meaning.getByText(words)).toBeTruthy();
  });

  it('a filter is an address: it keeps the others, opens the first page, and All takes it away', async () => {
    const leaveTypeId = '11111111-2222-4333-8444-555555555555';
    mount([night], { narrowed: { status: 'failed', leaveTypeId }, leaveType: 'Annual Leave' });
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText(R.executionType), 'scheduler');
    expect(push).toHaveBeenLastCalledWith(`${PATH}?runsExecution=scheduler&runsStatus=failed&runsLeaveType=${leaveTypeId}`, { scroll: false });
    await user.selectOptions(screen.getByLabelText(R.status), '');
    expect(push).toHaveBeenLastCalledWith(`${PATH}?runsLeaveType=${leaveTypeId}`, { scroll: false });
    expect(screen.getByText('Leave type: Annual Leave')).toBeTruthy();
    expect(screen.getByRole('link', { name: R.everyLeaveType }).getAttribute('href')).toBe(`${PATH}?runsStatus=failed`);
  });

  it('nothing matches the filters, which is not the same as no run yet', () => {
    mount([], { narrowed: { status: 'failed' } });
    expect(screen.getByText(R.noneNarrowed)).toBeTruthy();
    expect(screen.queryByText(messages.admin.leave.generateRunsNone)).toBeNull();
  });
});

describe('a run that is still going', () => {
  it('is asked for again until it ends, and only it; its row keeps its place', async () => {
    vi.useFakeTimers();
    const readRuns = vi.fn<Props['readRuns']>()
      .mockResolvedValueOnce({ ok: true, value: [going] })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ok: true, value: [{ ...going, status: 'completed', employeesProcessed: 12, employeesPassed: 12, employeesFailed: 0, employeesErrored: 0,
        employeesSelected: 12, employeesGiven: 2, people: { total: 12, ready: 2, granted: 10, notEligible: 0, needsReview: 0 } }] });
    mount([night, going], { readRuns });
    for (let i = 0; i < 4; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    // Three questions: still running, lost, ended. None after that.
    expect(readRuns.mock.calls).toEqual([[{ runIds: [ID.going] }], [{ runIds: [ID.going] }], [{ runIds: [ID.going] }]]);
    expect(cells(ID.going).slice(4, 14)).toEqual(['12', '2', '10', '0', '0', '12', '12', '0', '0', 'Completed']);
    expect([...document.querySelectorAll('tr[data-run]')].map((r) => r.getAttribute('data-run'))).toEqual([ID.night, ID.going]);
  });

  it('a page with none asks for nothing', async () => {
    vi.useFakeTimers();
    const readRuns = vi.fn<Props['readRuns']>();
    mount([night, manual], { readRuns });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(readRuns).not.toHaveBeenCalled();
  });
});

describe('View Results of an automatic run', () => {
  // 470dbc9d revision 2 — UPDATED ON PURPOSE: the failed employees are read from the server, by reason and twenty-five at a time, with
  // what to do beside each. The run's own answer still says how many there are.
  const failures = (count: number) => Array.from({ length: count }, (_, i) => ({
    employmentId: `f-${i}`, name: `Fictional Person ${String(i).padStart(2, '0')}`, employeeCode: `FP-${i}`, leaveTypeId: 'lt-annual', leaveTypeName: 'Annual Leave',
    reason: i === 0 ? ('information_correction' as const) : ('engine_error' as const) }));
  const added = { rows: [{ employmentId: 'a-1', name: 'Fictional Aina', employeeCode: 'FA-1', days: 2.35, leaveTypes: [{ name: 'Annual Leave', days: 1.35 }, { name: 'Medical Leave', days: 1 }] }], next: null, total: { count: 1, capped: false } };
  const results = generationResults(night, {
    startedAt: '2026-12-27T16:01:00.000Z', finishedAt: '2026-12-27T16:03:00.000Z', reference: '7F4A1C2E', failures: failures(23),
    totals: {
      types: [{ leaveTypeId: 'lt-annual', leaveTypeName: 'Annual Leave', added: 6, days: 8.1, upToDate: 202, notGranted: 4, failed: 1 }, { leaveTypeId: 'lt-medical', leaveTypeName: 'Medical Leave', added: 0, days: 0, upToDate: 1212, notGranted: 1, failed: 0 }],
      notGranted: [{ reason: 'no_entitlement', employees: 3 }, { reason: 'not_eligible', employees: 1 }],
    },
  });
  const part = (name: string) => document.querySelector<HTMLElement>(`[data-part="${name}"]`)!;

  it('the failed employees with their reasons and what to do, then each leave type, then why nothing was due, then who got leave', async () => {
    openRun(ID.night);
    const readAdded = vi.fn<Props['readAdded']>().mockResolvedValue({ ok: true, value: added });
    const rows = Array.from({ length: 28 }, (_, i) => failed(i + 1, i === 0 ? 'information_correction' : 'engine_error'));
    // The server gives nobody to generate again for an automatic run (test/470dbc9d-generation-results-db.test.ts).
    const readFailed: Props['readFailed'] = async (at) => {
      const answer = await failedServer(rows)(at);
      return answer.ok && answer.value ? { ok: true, value: { ...answer.value, again: 0 } } : answer;
    };
    mount([night], { readRun: async () => ({ ok: true, value: results }), readAdded, readFailed });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('Fictional Aina')).toBeTruthy());
    await waitFor(() => expect(dialog.querySelectorAll('tr[data-failed]')).toHaveLength(25));
    expect([...dialog.querySelectorAll('[data-part]')].map((el) => el.getAttribute('data-part'))).toEqual(['failures', 'types', 'reasons', 'added']);
    const facts = within(dialog).getByTestId('generate-run-facts').textContent!;
    for (const fact of ['Automatic Scheduler', 'Partially completed', 'Existing Employee', 'December', '28-Dec-2026 00:01', '28-Dec-2026 00:03']) expect(facts).toContain(fact);
    // The figures of a manual run only.
    expect(facts).not.toContain(R.forfeits);

    for (const words of [F.why_information_correction, F.do_information_correction, F.why_engine_error, F.do_engine_error, F.automatic]) expect(part('failures').textContent).toContain(words);
    expect(dialog.textContent).toContain('7F4A1C2E');
    // The next run adds what is missing, or HR generates for them at once.
    expect(within(dialog).getByRole('link', { name: 'Generate Entitlement' }).getAttribute('href')).toBe('/admin/leave-config/generate');
    expect(within(part('failures')).queryByRole('link', { name: /Generate Again/ })).toBeNull();
    await userEvent.setup().click(within(part('failures')).getByRole('button', { name: messages.components.pagedSearch.next }));
    await waitFor(() => expect(part('failures').querySelectorAll('tr[data-failed]')).toHaveLength(3));

    expect([...part('types').querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ['Annual Leave', '6 employees', '8.10', '202 employees', '4 employees', '1 employee'], ['Medical Leave', '–', '–', '1,212 employees', '1 employee', '–']]);
    expect([...part('reasons').querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent))).toEqual([[R.noDays_no_entitlement, '3'], [R.noDays_not_eligible, '1']]);
    expect(part('added').textContent).toContain('Annual Leave 1.35, Medical Leave 1.00');
    expect(readAdded).toHaveBeenCalledWith({ runId: ID.night, search: '', after: null });
  });

  it('a run that stopped says why, with the reference, and asks for nobody', async () => {
    openRun(ID.stopped);
    const readAdded = vi.fn<Props['readAdded']>();
    mount([halted], { readRun: async () => ({ ok: true, value: generationResults(halted, { reference: '5C1E77AA' }) }), readAdded });
    const said = await screen.findByTestId('generate-run-stopped');
    expect(said.textContent).toBe(`${R.stopped}${R.stoppedReason_engine_error}${R.reference.replace('{reference}', '5C1E77AA')}`);
    expect(document.querySelectorAll('[data-part]')).toHaveLength(0);
    expect(readAdded).not.toHaveBeenCalled();
  });

  it('an administrator of some companies is told that the totals are not theirs to see', async () => {
    openRun(ID.night);
    const theirs = { ...night, ...none };
    mount([theirs], { readRun: async () => ({ ok: true, value: generationResults(theirs, { failures: failures(1) }) }) });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText(R.ownCompaniesOnly)).toBeTruthy());
    expect([...dialog.querySelectorAll('[data-figure]')].map((f) => f.textContent)).toEqual(['–', '–', '–', '–']);
    expect(within(dialog).queryByText(R.stopped)).toBeNull();
  });
});
