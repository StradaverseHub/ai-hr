/**
 * ae9af453, fed8129b revision 2: THE LIST OF THE HISTORY LOG, rendered (components/leave/generate-records.tsx): what a run's row says,
 * the pages, the panel View Results opens from a row or from a link; and the same panel over the steps of Generate Entitlement, which
 * keep what HR has entered.
 *
 * Which runs and employees the server hands over is in test/ae9af453-generate-records.test.ts. jsdom applies no CSS, so nothing
 * here is about positions or the panel's width. Fictional data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  // Next.js keeps useSearchParams in step with window.history, which is how the panel opens without reading the page again.
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  for (const method of ['pushState', 'replaceState'] as const) {
    const real = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History['pushState']>) => {
      real(...args);
      queueMicrotask(tell);
    };
  }
  window.addEventListener('popstate', tell);
  const query = () =>
    useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => window.location.search, () => '');
  return { usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(query()), useRouter: () => ({ push: () => undefined }) };
});

import messages from '../messages/en.json';
import { GenerateForm } from '../components/leave/generate-form';
import { GenerateRecords } from '../components/leave/generate-records';
import { GenerateRunCard } from '../components/leave/generate-run-card';
import { GenerateRunPanel } from '../components/leave/generate-run-panel';
import type { LeaveGenerationRunRecord, LeaveGenerationRunResults } from '../packs/leave/service';
import { TODAY, choose, criteriaSections, figures, hidden, leaveTypes, stubServer } from './helpers/generate-form';
import { generationResults, generationRun, noReads } from './helpers/generation-run';

const L = messages.admin.leave as unknown as Record<string, string>;
const G = messages.admin.leaveGenerate;
const PAGE = messages.pagination;
// fed8129b revision 2 — UPDATED ON PURPOSE: the list has a page of its own.
const PATH = '/admin/leave-config/generate/history';
const STEPS_PATH = '/admin/leave-config/generate';
const DECEMBER = '7f4a1c2e-0000-4000-8000-000000000001';
const JANUARY = '3b9d22e1-0000-4000-8000-000000000002';

const december = generationRun({
  id: DECEMBER, leaveYear: 2027, leaveTypes: ['Annual Leave', 'Sick Leave'],
  employeesSelected: 128, employeesPassed: 120, employeesFailed: 5, employeesNotIncluded: 3, granted: 240, forfeits: 7, employeesGiven: 110,
});
const january = generationRun({
  id: JANUARY, createdAt: '2026-01-02T01:00:00.000Z', runBy: null, leaveTypes: null, targetMode: 'individual', employeesSelected: 1, employeesPassed: 1, granted: 4,
});
const notGranted = (count: number): LeaveGenerationRunResults['employees'] =>
  Array.from({ length: count }, (_, i) => ({
    employmentId: `n-${i}`, name: `Fictional Person ${String(i).padStart(2, '0')}`, employeeCode: `FP-${i}`,
    lines: [{ leaveTypeId: 'lt-sick', leaveTypeName: 'Sick Leave', outcome: 'not_eligible' as const, earnedMethodNotAnnualLeave: false }],
  }));
const resultsOf = (run: LeaveGenerationRunRecord, employees = notGranted(run.employeesFailed ?? 0)) => generationResults(run, { employees });

type Read = Parameters<typeof GenerateRecords>[0]['readRun'];
const readRun = vi.fn<Read>();
beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', `${PATH}?runsPage=1&runsAfter=x`);
  readRun.mockReset();
  readRun.mockImplementation(async ({ runId }) => ({ ok: true, value: runId === DECEMBER ? resultsOf(december) : runId === JANUARY ? resultsOf(january) : null }));
});

const inApp = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>
);
const records = (over: Partial<Parameters<typeof GenerateRecords>[0]> = {}) => (
  <GenerateRecords
    rows={[december, january]} size={10} from={11} total={{ count: 12, capped: false }}
    previousHref={`${PATH}?runsBefore=${DECEMBER}`} nextHref={null}
    narrowed={{}} leaveType={null} {...noReads} readRun={readRun} {...over}
  />
);
const mount = (over?: Partial<Parameters<typeof GenerateRecords>[0]>) => {
  const view = render(inApp(records(over)));
  return { user: userEvent.setup(), ...view };
};
const cellsOf = (id: string) => [...document.querySelectorAll(`tr[data-run="${id}"] td`)].map((c) => c.textContent);
const viewOf = (id: string) => within(document.querySelector<HTMLElement>(`tr[data-run="${id}"]`)!).getByRole('button', { name: new RegExp(`^${L.generateRunsViewResults}`) });
const panel = () => screen.findByRole('dialog');
const runParam = () => new URLSearchParams(window.location.search).get('results');

describe('a run’s row', () => {
  // a90db304 — UPDATED ON PURPOSE: how the run was started, its month, and the four counts of employees, which add up.
  // fed8129b — AND AGAIN: the year, the month and the leave types share a column, and the employees chosen are counted by status. These
  // two runs are from before that: what they kept is there as a number, and the rest is said not to be recorded.
  it('says when, how and by whom, for which year and leave types, how people were chosen, the counts it kept and how it ended', () => {
    mount();
    expect(cellsOf(DECEMBER).slice(1, 11)).toEqual([
      'ManualFictional Officer', '2027Annual Leave, Sick Leave', L.adjustmentsByCriteria, '128', '110', G.records.notRecorded, '125', '120', '5', '0',
    ]);
    expect(cellsOf(DECEMBER)[11]).toBe('Completed');
    expect(cellsOf(DECEMBER)[0]).toMatch(/^22-Dec-2026/);
    // Nobody can be named for a deleted login, and choosing no leave type meant every one of them.
    expect(cellsOf(JANUARY).slice(1, 6)).toEqual(['Manual—', `2026${L.generateReviewAllTypes}`, L.adjustmentsByIndividual, '1', G.records.notRecorded]);
  });

  it('each number has its column', () => {
    mount();
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual([
      G.records.executedAt, G.records.executionType, G.records.yearAndTypes, G.records.employeeGroup,
      G.records.selected, G.records.new, G.people.granted, G.people.not_eligible, G.people.needs_review,
      G.records.processed, G.records.successful, G.records.notGranted, G.records.failed, G.records.status, G.records.actions,
    ]);
  });

  it('Download Log is the address it always was', () => {
    mount();
    const link = within(document.querySelector<HTMLElement>(`tr[data-run="${DECEMBER}"]`)!).getByRole('link', { name: L.generateRunsDownload });
    expect(link.getAttribute('href')).toBe(`/admin/leave/generate/export?run=${DECEMBER}`);
  });
});

describe('the pages', () => {
  it('say which runs are shown, and lead to the others by an address', () => {
    mount();
    expect(screen.getByTestId('generate-records-range').textContent).toBe('11–12 of 12');
    expect(screen.getByRole('link', { name: PAGE.previous }).getAttribute('href')).toBe(`${PATH}?runsBefore=${DECEMBER}`);
    // The last page: Next is there to read, and is no link.
    expect(screen.queryByRole('link', { name: PAGE.next })).toBeNull();
    expect(screen.getByText(PAGE.next)).toBeTruthy();
  });

  it('no run yet: says so', () => {
    mount({ rows: [], from: 1, total: { count: 0, capped: false }, previousHref: null });
    expect(screen.getByText(L.generateRunsNone)).toBeTruthy();
    expect(screen.getByTestId('generate-records-range').textContent).toBe('0 of 0');
  });
});

describe('View Results', () => {
  it('opens that run in the panel, with its facts, its four figures and the employees it did not grant', async () => {
    const { user } = mount();
    await user.click(viewOf(DECEMBER));
    const dialog = await panel();
    expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe('Results');
    expect(dialog.textContent).toMatch(/Manual, 22-Dec-2026/);
    const facts = within(dialog).getByTestId('generate-run-facts').textContent;
    for (const fact of ['Run by Fictional Officer', 'Annual Leave, Sick Leave', 'By criteria', 'Leave year2027', 'Records granted240', 'Forfeits7', 'Not included3']) expect(facts).toContain(fact);
    await waitFor(() => expect(within(dialog).getByTestId('generate-people')).toBeTruthy());
    expect(figures(within(dialog).getByTestId('generate-run-results'))).toEqual({ processed: '125', successful: '120', not_granted: '5', failed: '0' });
    expect(dialog.querySelectorAll('tr[data-employee]')).toHaveLength(5);
    expect(dialog.textContent).toContain('3 employees were selected but not included in this run.');
    expect(within(dialog).getByRole('link', { name: L.generateRunsDownload }).getAttribute('href')).toBe(`/admin/leave/generate/export?run=${DECEMBER}`);
    expect(readRun.mock.calls).toEqual([[{ runId: DECEMBER }]]);
  });

  it('is in the address, beside the page of records, and Back closes it', async () => {
    const { user } = mount();
    await user.click(viewOf(DECEMBER));
    await panel();
    expect(window.location.search).toBe(`?runsPage=1&runsAfter=x&results=${DECEMBER}`);
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe('?runsPage=1&runsAfter=x');
  });

  it('closed with Escape or the close button, the address loses it and the button that opened it has focus', async () => {
    const { user } = mount();
    for (const close of ['escape', 'button'] as const) {
      await user.click(viewOf(DECEMBER));
      const dialog = await panel();
      if (close === 'escape') await user.keyboard('{Escape}');
      else await user.click(within(dialog).getByRole('button', { name: messages.components.drawer.close }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(runParam()).toBeNull();
      expect(document.activeElement).toBe(viewOf(DECEMBER));
    }
  });

  it('pressed twice at once, Escape goes one step back and not two', async () => {
    window.history.pushState(null, '', `${PATH}?runsPage=1`);
    const { user } = mount();
    await user.click(viewOf(DECEMBER));
    await panel();
    const back = vi.spyOn(window.history, 'back');
    await user.keyboard('{Escape}{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
    expect(window.location.pathname + window.location.search).toBe(`${PATH}?runsPage=1`);
  });

  it('a link opens it, also for a run that is not on this page of records', async () => {
    window.history.replaceState(null, '', `${PATH}?results=${JANUARY}`);
    const { user } = mount({ rows: [december] });
    const dialog = await panel();
    await waitFor(() => expect(within(dialog).getByText(L.generateRunsResultsNone)).toBeTruthy());
    expect(dialog.textContent).toMatch(/Manual, 02-Jan-2026/);
    // It was not opened here, so closing it must not leave the page: the address loses the run and nothing else.
    const length = window.history.length;
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname + window.location.search).toBe(PATH);
    expect(window.history.length).toBe(length);
  });

  it('an address that names no run of this tenant says so', async () => {
    window.history.replaceState(null, '', `${PATH}?results=not-a-run`);
    mount();
    expect(await screen.findByText(L.generateRunsResultsNotFound)).toBeTruthy();
    expect(screen.queryByTestId('generate-people')).toBeNull();
  });

  it('a read that fails says why, and Try again asks again', async () => {
    readRun.mockResolvedValueOnce({ ok: false, error: 'The list could not be read.' }).mockRejectedValueOnce(new Error('offline'));
    const { user } = mount();
    await user.click(viewOf(DECEMBER));
    const dialog = await panel();
    expect((await within(dialog).findByRole('alert')).textContent).toContain('The list could not be read.');
    // The facts on the row are still shown.
    expect(figures(within(dialog).getByTestId('generate-run-results')).processed).toBe('125');
    await user.click(within(dialog).getByRole('button', { name: messages.components.pagedSearch.retry }));
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain(messages.components.pagedSearch.failed));
    await user.click(within(dialog).getByRole('button', { name: messages.components.pagedSearch.retry }));
    await waitFor(() => expect(within(dialog).getByTestId('generate-people')).toBeTruthy());
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('every employee it lists is reachable by page and by search', async () => {
    readRun.mockResolvedValue({ ok: true, value: resultsOf(december, notGranted(45)) });
    const { user } = mount();
    await user.click(viewOf(DECEMBER));
    await panel();
    const list = within(await screen.findByTestId('generate-people'));
    await waitFor(() => expect(list.getByText('1 to 25 of 45')).toBeTruthy());
    await user.click(list.getByRole('button', { name: messages.components.pagedSearch.next }));
    expect(list.getByText('26 to 45 of 45')).toBeTruthy();
    await user.type(list.getByRole('searchbox'), 'fp7');
    expect(document.querySelectorAll('tr[data-employee]')).toHaveLength(1);
    expect(document.querySelector('tr[data-employee]')!.textContent).toContain('Fictional Person 07');
  });

  it('a slow answer for one run is never shown in the panel of another', async () => {
    let answerDecember!: (value: Awaited<ReturnType<Read>>) => void;
    readRun.mockImplementation(({ runId }) =>
      runId === DECEMBER ? new Promise((resolve) => { answerDecember = resolve; }) : Promise.resolve({ ok: true, value: resultsOf(january) }));
    const { user } = mount();
    await user.click(viewOf(DECEMBER));
    await panel();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(viewOf(JANUARY));
    const dialog = await panel();
    await waitFor(() => expect(within(dialog).getByText(L.generateRunsResultsNone)).toBeTruthy());
    answerDecember({ ok: true, value: resultsOf(december) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(figures(within(dialog).getByTestId('generate-run-results')).processed).toBe('1');
    expect(within(dialog).queryByTestId('generate-people')).toBeNull();
  });
});

describe('over the steps of Generate Entitlement (fed8129b revision 2)', () => {
  // UPDATED ON PURPOSE: the list stood below the steps. What opens over them now is the panel of the run that has just ended.
  it('keeps what HR has entered, the step they are on and who is selected while the results are opened and closed', async () => {
    const server = stubServer();
    const ended = { ...december, people: { total: 128, ready: 110, granted: 10, notEligible: 5, needsReview: 3 }, results: { given: 110, already: 10, failed: 3, notApplicable: 5 } };
    const page = (runs: LeaveGenerationRunRecord[]) => inApp(
      <>
        {runs.map((run) => <GenerateRunCard key={run.id} run={run} readFailed={noReads.readFailed} />)}
        <GenerateForm
          action={server.action} selectEmployees={server.select} searchEmployees={server.search} readPasted={server.readPasted}
          years={[2026, 2027]} defaultYear={2026} today={TODAY} leaveTypes={leaveTypes} criteriaSections={criteriaSections}
        />
        <GenerateRunPanel rows={runs} {...noReads} readRun={readRun} />
      </>,
    );
    window.history.replaceState(null, '', STEPS_PATH);
    const view = render(page([]));
    const user = userEvent.setup();
    await choose(user, G.types.label, 'Sick Leave');
    await user.click(screen.getByRole('button', { name: L.adjustmentsNext }));
    const form = screen.getByTestId('generate-form');
    await waitFor(() => expect(form.getAttribute('aria-busy')).toBe('false'));
    const asked = server.asked.length;

    // The run ends: the server draws the page again with its card.
    window.history.replaceState(null, '', `${STEPS_PATH}?job=${DECEMBER}`);
    view.rerender(page([ended]));
    const button = within(screen.getByTestId('generate-run-card')).getByRole('button', { name: L.generateRunsViewResults });
    await user.click(button);
    expect(window.location.search).toBe(`?job=${DECEMBER}&results=${DECEMBER}`);
    const dialog = await panel();
    expect(within(dialog).getByTestId('generate-run-facts').textContent, 'its own facts at once').toContain('Leave year2027');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe(`?job=${DECEMBER}`);
    expect(document.activeElement).toBe(button);

    expect(screen.getByTestId('generate-form')).toBe(form);
    expect(hidden('leaveTypeIds')).toEqual(['lt-sick']);
    expect(form.querySelector<HTMLElement>('[data-step][data-state="current"]')!.dataset.step).toBe('employees');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(server.asked).toHaveLength(asked);
    expect(server.action).not.toHaveBeenCalled();
    expect(screen.queryByTestId('generate-records'), 'the list is on its own page').toBeNull();
  });
});
