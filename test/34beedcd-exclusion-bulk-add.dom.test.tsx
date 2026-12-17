/**
 * Board 34beedcd — Payroll Exclusion's "+ Add Employee" window, PROVED BY RENDERING (app/payroll/exclusion/
 * exclusion-bulk-add.tsx). The server actions are stubbed (they reach Postgres on import; their rules are proved against
 * a database in test/payroll-exclusion-bulk-34beedcd.test.ts). Real English messages. What it pins:
 *   - nothing is listed until a company is chosen; the results show Name, ID, Company, Department, Position;
 *   - ticking keeps a running count; "Select all results" adds every match; Clear selection empties it;
 *   - a selected employee the filters no longer match is marked, not dropped;
 *   - taking a company away drops its employees with a notice saying how many;
 *   - "+ Add filter" offers the profile's own fields and never religion, race, gender or marital status;
 *   - Review shows who is ready, who is not and why, and the heads-up totals; Exclude sends exactly the reviewed ready
 *     employees and navigates; a change since the Review shows the message and the refreshed Review instead.
 * All names are invented.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/payroll/exclusion',
  useSearchParams: () => new URLSearchParams(),
}));
const actions = vi.hoisted(() => ({
  payrollExclusionCandidatesAction: vi.fn(),
  payrollExclusionCandidateIdsAction: vi.fn(),
  payrollExclusionMatchingAction: vi.fn(),
  payrollExclusionFilterOptionsAction: vi.fn(),
  reviewPayrollExclusionBulkAction: vi.fn(),
  confirmPayrollExclusionBulkAction: vi.fn(),
  savePayrollExclusionAction: vi.fn(),
  removePayrollExclusionAction: vi.fn(),
  payrollExclusionFactsAction: vi.fn(),
}));
vi.mock('../app/payroll/exclusion/actions', () => actions);

import { BulkAdd } from '../app/payroll/exclusion/exclusion-bulk-add';
import type { ExclusionDialogLabels } from '../app/payroll/exclusion/exclusion-dialog';

const LABELS = new Proxy({} as Record<string, unknown>, {
  get: (_t, key) => key === 'discard' ? { title: 'discardTitle', keep: 'keepEditing', discard: 'discard' }
    : key === 'warnings' ? { loan: 'loan', claim: 'claim', cp38: 'cp38', zakat: 'zakat', fixedItem: 'fixedItem' }
      : String(key),
}) as unknown as ExclusionDialogLabels;

const HOLD = { id: '33333333-3333-4333-8333-333333333333', name: 'Fictional Holdings' };
const PORT = { id: '44444444-4444-4444-8444-444444444444', name: 'Fictional Port Services' };
const row = (n: number, company = HOLD) => ({
  employmentId: `00000000-0000-4000-8000-00000000000${n}`, employeeCode: `FX-00${n}`, name: `Fictional Person ${n}`,
  companyId: company.id, company: company.name, department: n === 1 ? 'Fictional Finance' : null, position: n === 1 ? 'Fictional Clerk' : null,
});
const EMPTY_OPTIONS = Object.fromEntries(['businessUnitIds', 'departmentIds', 'positionIds', 'gradeIds', 'employmentTypes', 'orgDivision', 'orgBranch',
  'orgRegion', 'orgLine', 'orgSection', 'orgTeam', 'orgBase', 'employmentCategory', 'nationalities'].map((k) => [k, []]));

function renderWindow(defaultCompanyIds: string[] = [HOLD.id]) {
  const onDone = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BulkAdd companies={[HOLD, PORT]} defaultCompanyIds={defaultCompanyIds} defaultFrom="2026-12-01" returnTo="/payroll/exclusion"
        labels={LABELS} dirty={{ current: () => false }} onCancel={vi.fn()} onDone={onDone} />
    </NextIntlClientProvider>,
  );
  return { onDone };
}
const selectedSummary = () => screen.getByText(/selected$/, { selector: 'summary' });

beforeEach(() => {
  vi.clearAllMocks();
  actions.payrollExclusionFilterOptionsAction.mockResolvedValue({ ok: true, value: { ...EMPTY_OPTIONS, departmentIds: [{ value: 'd1', label: 'Fictional Finance' }] } });
  actions.payrollExclusionCandidatesAction.mockImplementation(async (input: { companyIds: string[] }) => {
    const rows = [row(1), row(2), row(3, PORT)].filter((r) => input.companyIds.includes(r.companyId));
    return { ok: true, value: { rows, total: { count: rows.length, capped: false }, hasPrev: false, hasNext: false } };
  });
  actions.payrollExclusionMatchingAction.mockImplementation(async (input: { employmentIds: string[] }) => ({ ok: true, value: input.employmentIds }));
  actions.payrollExclusionCandidateIdsAction.mockResolvedValue({ ok: true, value: [row(1), row(2), row(4)] });
});

describe('34beedcd the Add Employee window', () => {
  it('lists nothing until a company is chosen, then shows the results with their columns', async () => {
    renderWindow([]);
    expect(screen.getByText('Choose at least one company to see its employees.')).toBeTruthy();
    expect(actions.payrollExclusionCandidatesAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'company' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fictional Holdings' }));
    const results = await screen.findByText('Fictional Person 1');
    const tr = results.closest('tr')!;
    for (const text of ['FX-001', 'Fictional Holdings', 'Fictional Finance', 'Fictional Clerk']) expect(within(tr).getByText(text)).toBeTruthy();
    expect(screen.getByText('2 employees match')).toBeTruthy();
  });

  it('keeps a running selection: tick, select all results, clear', async () => {
    renderWindow();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Fictional Person 1' }));
    expect(selectedSummary().textContent).toBe('1 employee selected');
    fireEvent.click(screen.getByRole('button', { name: 'Select all results' }));
    await waitFor(() => expect(selectedSummary().textContent).toBe('3 employees selected'));
    expect(actions.payrollExclusionCandidateIdsAction).toHaveBeenCalledWith({ companyIds: [HOLD.id], criteria: {}, q: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(selectedSummary().textContent).toBe('No employees selected');
  });

  it('marks a selected employee the filters no longer match, and drops a removed company\'s employees with a notice', async () => {
    renderWindow([HOLD.id, PORT.id]);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Fictional Person 1' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Fictional Person 3' }));
    actions.payrollExclusionMatchingAction.mockImplementation(async () => ({ ok: true, value: [row(3, PORT).employmentId] }));
    // Narrow by Department: Person 1 is no longer matched, but stays selected and is marked.
    fireEvent.change(screen.getByRole('combobox', { name: '+ Add filter' }), { target: { value: 'departmentIds' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Department' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Fictional Finance' }));
    const marked = await screen.findByText('No longer matches the filters');
    expect(marked.closest('li')!.getAttribute('data-exclusion-bulk-selected-row')).toBe(row(1).employmentId);
    expect(selectedSummary().textContent).toBe('2 employees selected');
    // Take Port Services away: its selected employee is dropped, with a notice.
    fireEvent.click(screen.getByRole('button', { name: 'company' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fictional Port Services' }));
    expect(screen.getByRole('status').textContent).toContain('1 selected employee was removed because their company is no longer chosen.');
    expect(selectedSummary().textContent).toBe('1 employee selected');
  });

  it('offers the profile\'s own fields as filters, never personal ones', async () => {
    renderWindow();
    const select = await screen.findByRole('combobox', { name: '+ Add filter' });
    const offered = within(select).getAllByRole('option').map((o) => o.textContent);
    for (const field of ['Department', 'Position', 'Job Grade', 'Employment Type', 'Division', 'Branch', 'Region', 'Line', 'Section', 'Team', 'Base', 'Category', 'Nationality']) {
      expect(offered).toContain(field);
    }
    for (const personal of ['Religion', 'Race', 'Gender', 'Marital Status', 'Marital status']) expect(offered).not.toContain(personal);
  });

  it('reviews, then excludes exactly the ready employees; a change since the Review shows the fresh Review', async () => {
    const { onDone } = renderWindow();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select everyone on this page' }));
    fireEvent.change(screen.getByPlaceholderText('reasonPlaceholder'), { target: { value: 'Fictional group secondment' } });
    actions.reviewPayrollExclusionBulkAction.mockResolvedValue({ ok: true, value: {
      readyIds: [row(1).employmentId],
      refused: [{ employmentId: row(2).employmentId, employeeCode: 'FX-002', name: 'Fictional Person 2', message: 'The employee is already excluded from 01/11/2026 to until removed.' }],
      warnings: { loan: 1, claim: 0, cp38: 0, zakat: 0, fixedItem: 2 },
    } });
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(await screen.findByText('1 employee is ready to exclude.')).toBeTruthy();
    expect(screen.getByText('1 employee cannot be excluded')).toBeTruthy();
    expect(screen.getByText('The employee is already excluded from 01/11/2026 to until removed.')).toBeTruthy();
    expect(screen.getByText('1 has an active loan; its instalments will not be deducted.')).toBeTruthy();
    expect(screen.getByText('2 have fixed pay items.')).toBeTruthy();
    expect(screen.queryByText(/approved claim/)).toBeNull();
    expect(actions.reviewPayrollExclusionBulkAction).toHaveBeenCalledWith({
      employmentIds: [row(1).employmentId, row(2).employmentId], from: '2026-12-01', to: '', reason: 'Fictional group secondment',
    });

    // Something changed since the Review: the message and the fresh Review, nothing navigates.
    actions.confirmPayrollExclusionBulkAction.mockResolvedValueOnce({ ok: false, message: 'changed since review', review: {
      readyIds: [], refused: [
        { employmentId: row(1).employmentId, employeeCode: 'FX-001', name: 'Fictional Person 1', message: 'now overlapping' },
        { employmentId: row(2).employmentId, employeeCode: 'FX-002', name: 'Fictional Person 2', message: 'still overlapping' },
      ], warnings: { loan: 0, claim: 0, cp38: 0, zakat: 0, fixedItem: 0 },
    } });
    fireEvent.click(screen.getByRole('button', { name: 'Exclude 1 employee' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'changed since review');
    expect(screen.getByText('No employee is ready to exclude.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exclude 0 employees' })).toHaveProperty('disabled', true);
    expect(push).not.toHaveBeenCalled();
    expect(actions.confirmPayrollExclusionBulkAction).toHaveBeenCalledWith(expect.objectContaining({
      employmentIds: [row(1).employmentId, row(2).employmentId], readyIds: [row(1).employmentId], returnTo: '/payroll/exclusion',
    }));

    // Back, Review again, Exclude: navigates with the server's address.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await screen.findByText('1 employee is ready to exclude.');
    actions.confirmPayrollExclusionBulkAction.mockResolvedValueOnce({ ok: true, navigate: '/payroll/exclusion?toast=done' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Exclude 1 employee' }));
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/payroll/exclusion?toast=done'));
    expect(onDone).toHaveBeenCalled();
  });
});
