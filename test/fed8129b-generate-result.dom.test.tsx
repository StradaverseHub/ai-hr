/**
 * Board fed8129b: WHAT A RUN CAME TO, on the screen: the card after a run, its line in the History Log, and View Results.
 * The three show the record's own counts, so they cannot differ. View Results reads the employees a page at a time, narrowed and
 * searched by the server. What the server answers is test/fed8129b-generation-db.test.ts; the look is
 * test/fed8129b-generate-people.browser.test.tsx. Fictional data only.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose: the card says processed, successful and failed, with whom the run failed for and why
 * (test/470dbc9d-generate-result.dom.test.tsx). The list and View Results keep the four statuses they were approved with.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  // Next.js keeps useSearchParams in step with window.history, which is how the panel opens without reading the page again.
  const listeners = new Set<() => void>();
  const real = window.history.pushState.bind(window.history);
  window.history.pushState = (...args: Parameters<History['pushState']>) => { real(...args); queueMicrotask(() => listeners.forEach((l) => l())); };
  const query = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => window.location.search, () => '');
  return { usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(query()), useRouter: () => ({ push: () => undefined }) };
});

import messages from '../messages/en.json';
import { GenerateRecords } from '../components/leave/generate-records';
import { GenerateRunCard } from '../components/leave/generate-run-card';
import { GenerateRunPanel } from '../components/leave/generate-run-panel';
import type { GenerationPersonRow } from '../lib/leave-generation-people';
import { GENERATION_RUN_PARAM } from '../lib/leave-generation-results';
import type { LeaveGenerationRunRecord } from '../packs/leave/service';
import { figures } from './helpers/generate-form';
import { generationResults, generationRun, noReads } from './helpers/generation-run';

const L = messages.admin.leave;
const G = messages.admin.leaveGenerate;
const PATH = '/admin/leave-config/generate';
const RUN = '7f4a1c2e-0000-4000-8000-000000000001';
const OLD = '3b9d22e1-0000-4000-8000-000000000002';
const run = generationRun({
  id: RUN, everyone: true, employeesSelected: 640, employeesPassed: 613, employeesFailed: 19, employeesNotIncluded: 8, granted: 42,
  people: { total: 640, ready: 42, granted: 571, notEligible: 19, needsReview: 8 }, results: { given: 42, already: 571, failed: 20, notApplicable: 7 },
});
const old = generationRun({ id: OLD, createdAt: '2026-01-02T01:00:00.000Z', employeesSelected: 598, employeesPassed: 590, employeesFailed: 8, employeesGiven: 571, granted: 571 });
const about = { leaveTypeId: 'lt-annual', leaveTypeName: 'Annual Leave' };
const people: GenerationPersonRow[] = [
  { employmentId: 'e-1', name: 'Fictional Aina', employeeCode: 'FP-1', position: 'Technician', status: 'ready', days: 14, why: [{ ...about, code: 'added', days: 14 }] },
  { employmentId: 'e-2', name: 'Fictional Badrul', employeeCode: 'FP-2', position: null, status: 'granted', days: null, why: [{ ...about, code: 'up_to_date', days: 14, on: '2026-01-02', parts: false }] },
  { employmentId: 'e-3', name: 'Fictional Chitra', employeeCode: 'FP-3', position: null, status: 'not_eligible', days: null, why: [{ ...about, code: 'no_entitlement' }] },
  { employmentId: 'e-4', name: 'Fictional Dayang', employeeCode: 'FP-4', position: null, status: 'needs_review', days: null,
    why: [{ leaveTypeId: null, leaveTypeName: null, code: 'information_correction_review', on: '2026-03-01', fields: ['gradeId'] }] },
];

type Props = Parameters<typeof GenerateRecords>[0];
const readPeople = vi.fn<Props['readPeople']>();
beforeEach(() => {
  window.history.replaceState(null, '', `${PATH}?job=${RUN}`);
  readPeople.mockReset();
  readPeople.mockImplementation(async ({ status, search }) => {
    const rows = people.filter((p) => (status === null || p.status === status) && p.name.toLowerCase().includes(search.trim().toLowerCase()));
    return { ok: true, value: { rows, next: null, total: { count: rows.length, capped: false } } };
  });
});
function mount(shown: LeaveGenerationRunRecord = run, results = generationResults(shown)) {
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">
      {/* fed8129b revision 2 — UPDATED ON PURPOSE: the card and the panel are Generate Entitlement's; the list is the History Log's. */}
      <GenerateRunCard run={shown} readFailed={noReads.readFailed} />
      <GenerateRunPanel rows={[shown]} {...noReads} readRun={async () => ({ ok: true, value: results })} readPeople={readPeople} />
    </NextIntlClientProvider>,
  );
  return user;
}
const card = () => screen.getByTestId('generate-run-card');
const cells = (id: string) => [...document.querySelectorAll<HTMLElement>(`tr[data-run="${id}"] > td`)].map((td) => td.textContent);
const COUNTS = { total: '640', ready: '42', granted: '571', not_eligible: '19', needs_review: '8' };
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(card()).getByRole('button', { name: L.generateRunsViewResults }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(dialog.querySelectorAll('tr[data-employee]').length).toBeGreaterThan(0));
  return dialog;
};
const names = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('tr[data-employee]')].map((tr) => tr.dataset.employee);

describe('the card after a run', () => {
  it('says how many got entitlement, and its counts add up to everybody it processed', () => {
    mount();
    expect(within(card()).getAllByRole('heading')[0].textContent).toBe('Entitlement generated for 42 employees');
    expect(card().textContent).toContain(G.records.status_completed);
    expect(figures(card())).toMatchObject({ total: '640', successful: '613', how: '42 given now, 571 already had it', failed: '20' });
    expect(figures(card()).not_applicable).toContain('Not applicable: 7 employees.');
    expect(42 + 571 + 20 + 7).toBe(640);
    expect([...card().querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([G.result.processed, G.result.successful, G.result.failed]);
    expect(within(card()).getByRole('link', { name: L.generateRunsDownload }).getAttribute('href')).toBe(`/admin/leave/generate/export?run=${RUN}`);
  });

  it('when everybody had it already: nothing was needed, successful, and not an error', () => {
    mount({ ...run, people: { total: 640, ready: 0, granted: 640, notEligible: 0, needsReview: 0 }, results: { given: 0, already: 640, failed: 0, notApplicable: 0 }, employeesGiven: 0, granted: 0 });
    expect(within(card()).getByRole('heading').textContent).toBe(G.result.nothingNew);
    expect(card().textContent).toContain(G.records.status_completed);
    expect(card().querySelector('.text-destructive')).toBeNull();
    expect(figures(card())).toEqual({ total: '640', successful: '640', how: '0 given now, 640 already had it', failed: '0' });
    expect(within(card()).queryByTestId('generate-failed'), 'nobody failed, so there is no list').toBeNull();
  });

  it('when nobody was selected by the time it started, it says so', () => {
    mount({ ...run, people: { total: 0, ready: 0, granted: 0, notEligible: 0, needsReview: 0 }, results: { given: 0, already: 0, failed: 0, notApplicable: 0 }, employeesGiven: 0, granted: 0 });
    expect(within(card()).getByRole('heading').textContent).toBe(G.result.nobody);
    expect(figures(card()).total).toBe('0');
  });

  it('is not drawn for a run without the counts', () => {
    render(<NextIntlClientProvider locale="en" messages={messages}><GenerateRunCard run={old} readFailed={noReads.readFailed} /></NextIntlClientProvider>);
    expect(screen.queryByTestId('generate-run-card')).toBeNull();
  });
});

describe('the History Log', () => {
  it('shows the same five counts, and says "Not recorded" for a run made before they were kept', () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">
        <GenerateRecords rows={[run, old]} size={10} from={1} total={{ count: 2, capped: false }} previousHref={null} nextHref={null} narrowed={{}} leaveType={null} {...noReads} />
      </NextIntlClientProvider>,
    );
    expect(cells(RUN).slice(3, 9)).toEqual([G.records.everyone, '640', '42', '571', '19', '8']);
    expect(cells(OLD).slice(3, 7)).toEqual([L.adjustmentsByCriteria, '598', '571', G.records.notRecorded]);
    expect(document.querySelectorAll('thead th')).toHaveLength(15);
    // Every line fills the fifteen columns.
    for (const id of [RUN, OLD]) {
      expect([...document.querySelectorAll<HTMLTableCellElement>(`tr[data-run="${id}"] > td`)].reduce((n, td) => n + td.colSpan, 0), id).toBe(15);
    }
  });
});

describe('View Results', () => {
  it('has the result, the counts by status, and every employee with their status and why', async () => {
    const dialog = await open(mount());
    expect(figures(within(dialog).getByTestId('generate-results'))).toEqual({ total: '640', successful: '613', how: '42 given now, 571 already had it', failed: '20' });
    expect(figures(within(dialog).getByTestId('generate-figures'))).toEqual(COUNTS);
    expect([...dialog.querySelectorAll<HTMLElement>('tr[data-employee]')].map((tr) => [...tr.children].slice(1, 4).map((td) => td.textContent))).toEqual([
      [G.people.given, '14.00', '14.00 days of Annual Leave added'],
      [G.people.granted, '–', '14.00 days granted on 02-Jan-2026'],
      [G.people.not_eligible, '–', `No Annual Leave entitlement table covers this employee${L.generateResultFix}`],
      [G.people.needs_review, '–', `Job Grade was corrected from 01-Mar-2026. Check the days, then add them in Leave Adjustments.${L.generateResultFix}`],
    ]);
    expect([...dialog.querySelectorAll('button[data-filter]')].map((el) => el.textContent)).toEqual([
      `${G.people.all} 640`, `${G.people.given} 42`, `${G.people.granted} 571`, `${G.people.not_eligible} 19`, `${G.people.needs_review} 8`,
    ]);
  });

  it('asks the server for one status, and for a name', async () => {
    const user = mount();
    const dialog = await open(user);
    await user.click(dialog.querySelector<HTMLElement>('button[data-filter="needs_review"]')!);
    await waitFor(() => expect(names(dialog)).toEqual(['e-4']));
    expect(readPeople).toHaveBeenLastCalledWith({ runId: RUN, status: 'needs_review', search: '', after: null });
    await user.click(dialog.querySelector<HTMLElement>('button[data-filter="all"]')!);
    await user.type(within(within(dialog).getByTestId('generate-people')).getByRole('searchbox', { name: G.search }), 'badrul');
    await waitFor(() => expect(names(dialog)).toEqual(['e-2']));
    expect(readPeople).toHaveBeenLastCalledWith({ runId: RUN, status: null, search: 'badrul', after: null });
    expect(figures(within(dialog).getByTestId('generate-figures')), 'the counts are of the whole run').toEqual(COUNTS);
  });

  it.each([
    ['of other companies too: the counts are of their own employees', run, G.records.ownCompaniesCounts],
    ['made before the counts were kept for each company', { ...old, id: RUN, employeesProcessed: null, employeesPassed: null, employeesFailed: null, employeesErrored: null, employeesSelected: null, employeesGiven: null }, G.records.ownCompaniesOlder],
  ] as const)('tells an administrator of one company about a run %s', async (_which, shown, words) => {
    window.history.replaceState(null, '', `${PATH}?${GENERATION_RUN_PARAM}=${RUN}`);
    mount({ ...shown, granted: null, forfeits: null });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText(words)).toBeTruthy());
  });
});
