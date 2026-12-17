/**
 * 73772a36 — the shared employee panel's opt-in Position, Job Grade and Sort, PROVED BY RENDERING with the
 * real en.json (a missing key throws rather than painting MISSING_MESSAGE).
 *
 * Two halves. Without the three props the panel renders exactly the controls it always had, so the other
 * screens that mount it are unchanged. With them (the Leave Management workspace) the controls appear,
 * the request carries them, the chosen values show as removable chips, and Clear all empties them.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { EmployeeScopePanel } from '../components/collapsible-employee-panel';
import type { EmployeeChoice, EmployeeChoicePage } from '../lib/employee-choice';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const P1 = '11111111-1111-4111-8111-111111111111';
const G1 = '22222222-2222-4222-8222-222222222222';
const row = (n: number): EmployeeChoice => ({ employmentId: 'e' + n, name: 'Employee ' + n, employeeCode: 'CODE' + n, company: 'Company A', companyId: 'co-a',
  department: 'Operations', departmentId: 'dept-a', businessUnit: 'HQ', businessUnitId: 'bu-a', status: 'active' });
function page(over: Partial<EmployeeChoicePage['filters']> = {}, workforce = true): EmployeeChoicePage {
  return {
    contextId: 'ctx', rows: [row(1), row(2)], selected: null, total: 2, offset: 0, limit: 25, labelMode: 'names',
    filters: { query: '', companyId: '', businessUnitId: '', departmentId: '', status: '', ...(workforce ? { positionId: '', gradeId: '', sort: '' } : {}), ...over },
    companyOptions: [{ id: 'co-a', name: 'Company A' }], businessUnitOptions: [{ id: 'bu-a', name: 'HQ' }],
    departmentOptions: [{ id: 'dept-a', name: 'Operations' }], allDepartmentOptions: [{ id: 'dept-a', name: 'Operations' }],
    ...(workforce ? { positionOptions: [{ id: P1, name: 'Clerk' }], gradeOptions: [{ id: G1, name: 'Grade 1' }] } : {}),
  };
}
const mount = (opts: { on: boolean; initial?: EmployeeChoicePage }) => render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <EmployeeScopePanel remote={{ initial: opts.initial ?? page({}, opts.on), endpoint: '/api/leave/inquiry/employees' }} selectedId={null}
      basePath="/admin/leave-config/leave-management" selectParam="emp" preserve={{ tab: 'history' }} preservePicker
      {...(opts.on ? { showPositionFilter: true, showGradeFilter: true, showSort: true } : {})} />
  </NextIntlClientProvider>,
);
beforeEach(() => { push.mockClear(); window.history.replaceState(null, '', '/admin/leave-config/leave-management'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('switched OFF (every other screen): no Position, Job Grade, Sort or chips — the controls it always had', () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  mount({ on: false });
  expect(screen.queryByLabelText('Position')).toBeNull();
  expect(screen.queryByLabelText('Job Grade')).toBeNull();
  expect(screen.queryByLabelText('Sort by')).toBeNull();
  expect(screen.queryByRole('list', { name: 'Active filters' })).toBeNull();
  for (const label of ['Search employee', 'Business unit', 'Department', 'Status']) expect(screen.getByLabelText(label)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('switched ON: Position, Job Grade and Sort ride in the request, chips name the choices, Clear all empties them', async () => {
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return { ok: true, json: async () => ({ ...page({ positionId: body.positionId ?? '', gradeId: body.gradeId ?? '', sort: body.sort ?? '', status: body.status ?? '' }), rows: [row(7)], total: 1 }) };
  });
  vi.stubGlobal('fetch', fetcher);
  mount({ on: true });
  fireEvent.change(screen.getByLabelText('Position'), { target: { value: P1 } });
  fireEvent.change(screen.getByLabelText('Job Grade'), { target: { value: G1 } });
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'active' } });
  fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'code_desc' } });
  await screen.findByText('Employee 7');
  const body = JSON.parse(String(fetcher.mock.calls.at(-1)![1].body));
  expect(body).toMatchObject({ positionId: P1, gradeId: G1, status: 'active', sort: 'code_desc', facets: 'workforce' });
  expect(fetcher.mock.calls.at(-1)![0]).toBe('/api/leave/inquiry/employees');
  // The count includes the two new narrowers; sort is an order, not a filter.
  expect(screen.getByText('3 on')).toBeTruthy();
  const chips = screen.getByRole('list', { name: 'Active filters' });
  expect(within(chips).getByRole('button', { name: 'Remove filter Position: Clerk' })).toBeTruthy();
  expect(within(chips).getByRole('button', { name: 'Remove filter Job Grade: Grade 1' })).toBeTruthy();
  expect(within(chips).getByRole('button', { name: 'Remove filter Status: Active' })).toBeTruthy();
  // The URL keeps the picker context (so a bookmark and an employee switch reopen the same list).
  await waitFor(() => expect(new URL(window.location.href).searchParams.get('pickerPosition')).toBe(P1));
  expect(new URL(window.location.href).searchParams.get('pickerSort')).toBe('code_desc');
  // Choosing someone keeps the open tab and the context.
  fireEvent.click(screen.getByRole('button', { name: /Employee 7/ }));
  const url = new URL(push.mock.calls[0][0], 'https://fixture.invalid');
  expect(url.searchParams.get('emp')).toBe('e7');
  expect(url.searchParams.get('tab')).toBe('history');
  expect(url.searchParams.get('pickerGrade')).toBe(G1);
  // Removing one chip clears exactly that narrower.
  fireEvent.click(within(chips).getByRole('button', { name: 'Remove filter Position: Clerk' }));
  expect((screen.getByLabelText('Position') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('Job Grade') as HTMLSelectElement).value).toBe(G1);
  // Clear all empties every narrower and the chips go.
  fireEvent.click(within(screen.getByRole('list', { name: 'Active filters' })).getByRole('button', { name: 'Clear all' }));
  expect((screen.getByLabelText('Job Grade') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('');
  expect(screen.queryByRole('list', { name: 'Active filters' })).toBeNull();
});

it('a list that cannot load says so and offers Retry, which asks again', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({}) })
    .mockResolvedValue({ ok: true, json: async () => ({ ...page({ sort: 'name_desc' }), rows: [row(9)], total: 1 }) });
  vi.stubGlobal('fetch', fetcher);
  mount({ on: true });
  fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'name_desc' } });
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Employee 9');
  expect(fetcher).toHaveBeenCalledTimes(2);
});
