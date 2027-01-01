/** Board 73772a36 — the shared employee panel's opt-in controls (Position, Job Grade, Sort, chips, selection event)
 * and the Leave Management switch guard, rendered. */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { EmployeeScopePanel } from '../components/collapsible-employee-panel';
import { EMPLOYEE_PANEL_SELECT_EVENT, WORKSPACE_VIEW_PENDING_EVENT } from '../lib/employee-panel-events';
import type { EmployeeChoicePage } from '../lib/employee-choice';
import { WorkspaceSwitchGuard } from '../app/admin/leave-config/leave-management/workspace-client';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const C = '11111111-1111-4111-8111-111111111111';
const POS = '22222222-2222-4222-8222-222222222222';
const GRADE = '33333333-3333-4333-8333-333333333333';
const A = '44444444-4444-4444-8444-444444444444';
const B = '55555555-5555-4555-8555-555555555555';
const row = (id: string, name: string, code: string) => ({
  employmentId: id, name, employeeCode: code, company: 'Fictional Alpha Sdn Bhd', companyId: C, department: 'Finance', departmentId: null,
  businessUnit: null, businessUnitId: null, status: 'active' as const,
});
function page(filters: EmployeeChoicePage['filters'], extended: boolean): EmployeeChoicePage {
  return {
    contextId: 'ctx', rows: [row(A, 'Fictional Aisyah', 'EMP-1'), row(B, 'Fictional Bala', 'EMP-2')], selected: null, total: 2, offset: 0, limit: 25,
    filters, labelMode: 'names', companyOptions: [{ id: C, name: 'Fictional Alpha Sdn Bhd' }], businessUnitOptions: [], departmentOptions: [], allDepartmentOptions: [],
    ...(extended ? { positionOptions: [{ id: POS, name: 'Fictional Clerk' }], gradeOptions: [{ id: GRADE, name: 'Fictional G5' }] } : {}),
  };
}
const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  const filters: EmployeeChoicePage['filters'] = { query: body.query ?? '', companyId: body.companyId ?? '', businessUnitId: body.businessUnitId ?? '', departmentId: body.departmentId ?? '', status: body.status ?? '' };
  for (const key of ['positionId', 'gradeId', 'sort'] as const) if (body[key]) filters[key] = body[key];
  return new Response(JSON.stringify({ ...page(filters, body.extended === true), offset: body.offset }), { status: 200, headers: { 'Content-Type': 'application/json' } });
});

const wrap = (node: ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const p = messages.employeePanel;

beforeEach(() => {
  push.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('73772a36 — the shared panel, flags off (every existing consumer)', () => {
  it('renders none of the new controls and sends none of the new keys', async () => {
    window.history.replaceState(null, '', '/attendance/application-history?emp=' + A);
    const initial = page({ query: '', companyId: '', businessUnitId: '', departmentId: '', status: '' }, false);
    const view = render(wrap(<EmployeeScopePanel remote={{ initial, endpoint: '/api/leave/inquiry/employees' }} selectedId={A}
      basePath="/attendance/application-history" selectParam="emp" preservePicker allowAll />));
    expect(screen.queryByTestId('employee-panel-sort')).toBeNull();
    expect(screen.queryByTestId('employee-panel-position')).toBeNull();
    expect(screen.queryByTestId('employee-panel-grade')).toBeNull();
    expect(screen.queryByTestId('employee-panel-chips')).toBeNull();
    expect(screen.queryByText(p.filterPosition)).toBeNull();
    expect(screen.queryByText(p.sortLabel)).toBeNull();
    // A filter change still fetches exactly the original keys.
    fireEvent.change(screen.getByRole('combobox', { name: p.filterStatus }), { target: { value: 'active' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(Object.keys(body).sort()).toEqual(['companyId', 'businessUnitId', 'departmentId', 'labelMode', 'limit', 'offset', 'query', 'selectedId', 'status'].sort());
    expect(window.location.search).not.toMatch(/pickerSort|pickerPosition|pickerGrade/);
    // Selecting announces nothing (no workspace beside it).
    const heard = vi.fn();
    window.addEventListener(EMPLOYEE_PANEL_SELECT_EVENT, heard);
    fireEvent.click(await screen.findByText('Fictional Bala'));
    expect(heard).not.toHaveBeenCalled();
    window.removeEventListener(EMPLOYEE_PANEL_SELECT_EVENT, heard);
    view.unmount();
  });
});

describe('73772a36 — the shared panel, Leave Management flags on', () => {
  const mount = (search: string, initialFilters: EmployeeChoicePage['filters']) => {
    window.history.replaceState(null, '', '/admin/leave-config/leave-management' + search);
    return render(wrap(<EmployeeScopePanel remote={{ initial: page(initialFilters, true), endpoint: '/api/leave/inquiry/employees' }} selectedId={A}
      basePath="/admin/leave-config/leave-management" selectParam="emp" preserve={{ tab: 'history' }} preservePicker
      showPositionFilter showGradeFilter showSort showFilterChips announceSelection defaultSort="name_asc" />));
  };

  it('offers Position, Job Grade and the four sorts, and shows each chosen value as a removable chip', async () => {
    mount(`?emp=${A}&pickerCompany=${C}&pickerPosition=${POS}&pickerSort=name_asc`,
      { query: '', companyId: C, businessUnitId: '', departmentId: '', status: '', positionId: POS, sort: 'name_asc' });
    expect(fetchMock, 'the server page matches: no refetch on arrival').not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: p.filterPosition })).toHaveValue(POS);
    expect(screen.getByRole('combobox', { name: p.filterGrade })).toHaveValue('');
    const sort = screen.getByRole('combobox', { name: p.sortLabel });
    expect([...(sort as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([p.sortNameAsc, p.sortNameDesc, p.sortCodeAsc, p.sortCodeDesc]);
    // Count of active filters (company + position) and one chip per value, named from the option lists.
    expect(screen.getByText(p.moreFiltersActive.replace('{count}', '2'))).toBeInTheDocument();
    const chips = screen.getByTestId('employee-panel-chips');
    expect(chips).toHaveTextContent(`${p.filterCompany}: Fictional Alpha Sdn Bhd`);
    expect(chips).toHaveTextContent(`${p.filterPosition}: Fictional Clerk`);
    // Removing the Position chip refetches without it, keeping company, sort and the extended choices.
    fireEvent.click(screen.getByRole('button', { name: p.removeFilter.replace('{label}', `${p.filterPosition}: Fictional Clerk`) }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ companyId: C, sort: 'name_asc', extended: true });
    expect(body).not.toHaveProperty('positionId');
    await waitFor(() => expect(window.location.search).not.toContain('pickerPosition'));
    expect(window.location.search).toContain('pickerSort=name_asc');
    // Clear all resets every narrower.
    fireEvent.click(screen.getByRole('button', { name: p.clearAll }));
    await waitFor(() => expect(screen.queryByTestId('employee-panel-chips')).toBeNull());
    expect(window.location.search).not.toContain('pickerCompany');
  });

  it('a Job Grade and a sort combine with the search and travel to the server', async () => {
    mount(`?emp=${A}`, { query: '', companyId: '', businessUnitId: '', departmentId: '', status: '', sort: 'name_asc' });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fict' } });
    fireEvent.change(screen.getByRole('combobox', { name: p.filterGrade }), { target: { value: GRADE } });
    fireEvent.change(screen.getByRole('combobox', { name: p.sortLabel }), { target: { value: 'code_desc' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(fetchMock.mock.calls.at(-1)![1].body);
    expect(body).toMatchObject({ query: 'fict', gradeId: GRADE, sort: 'code_desc', extended: true });
    expect(screen.getByTestId('employee-panel-chips')).toHaveTextContent(`${p.filterGrade}: Fictional G5`);
  });

  it('choosing an employee announces the switch BEFORE navigating and keeps the tab and the list state', async () => {
    mount(`?emp=${A}&pickerSort=code_asc`, { query: '', companyId: '', businessUnitId: '', departmentId: '', status: '', sort: 'code_asc' });
    const order: string[] = [];
    const heard = vi.fn((event: Event) => { order.push('event:' + (event as CustomEvent<{ id: string }>).detail.id); });
    push.mockImplementation(() => { order.push('push'); });
    window.addEventListener(EMPLOYEE_PANEL_SELECT_EVENT, heard);
    fireEvent.click(screen.getByText('Fictional Bala'));
    window.removeEventListener(EMPLOYEE_PANEL_SELECT_EVENT, heard);
    expect(order).toEqual([`event:${B}`, 'push']);
    const url = new URL(push.mock.calls[0][0], window.location.origin);
    expect(url.pathname).toBe('/admin/leave-config/leave-management');
    expect(url.searchParams.get('emp')).toBe(B);
    expect(url.searchParams.get('tab')).toBe('history');
    expect(url.searchParams.get('pickerSort')).toBe('code_asc');
    push.mockReset();
  });
});

describe('73772a36 — the switch guard never shows two people at once', () => {
  const guard = (employeeId: string, viewKey: string, text: string, watchViews = true) =>
    wrap(<WorkspaceSwitchGuard employeeId={employeeId} viewKey={viewKey} watchViews={watchViews} loadingLabel="Loading the employee">
      <p>{text}</p>
    </WorkspaceSwitchGuard>);

  it('clears the outgoing employee the moment another is chosen, and shows the new one when it arrives', () => {
    const view = render(guard(A, 'entitlement', 'Header of Fictional Aisyah'));
    expect(screen.getByText('Header of Fictional Aisyah')).toBeInTheDocument();
    // A click on the person already shown changes nothing.
    act(() => { window.dispatchEvent(new CustomEvent(EMPLOYEE_PANEL_SELECT_EVENT, { detail: { id: A } })); });
    expect(screen.getByText('Header of Fictional Aisyah')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new CustomEvent(EMPLOYEE_PANEL_SELECT_EVENT, { detail: { id: B } })); });
    expect(screen.queryByText('Header of Fictional Aisyah')).toBeNull();
    expect(screen.getByTestId('leave-management-switching')).toHaveTextContent('Loading the employee');
    // The page for the new person arrives (same tab kept).
    view.rerender(guard(B, 'entitlement', 'Header of Fictional Bala'));
    expect(screen.getByText('Header of Fictional Bala')).toBeInTheDocument();
    expect(screen.queryByText('Header of Fictional Aisyah')).toBeNull();
    expect(screen.queryByTestId('leave-management-switching')).toBeNull();
  });

  it('tab content clears on a change of tab; the header (employee-only guard) does not', () => {
    render(<>{guard(A, '', 'The header', false)}{guard(A, 'entitlement', 'The entitlement tab')}</>);
    act(() => { window.dispatchEvent(new CustomEvent(WORKSPACE_VIEW_PENDING_EVENT, { detail: { key: 'history' } })); });
    expect(screen.getByText('The header')).toBeInTheDocument();
    expect(screen.queryByText('The entitlement tab')).toBeNull();
  });

  it('going back in history never leaves the guard stuck on its loading state', () => {
    render(guard(A, 'entitlement', 'Still Fictional Aisyah'));
    act(() => { window.dispatchEvent(new CustomEvent(EMPLOYEE_PANEL_SELECT_EVENT, { detail: { id: B } })); });
    expect(screen.queryByText('Still Fictional Aisyah')).toBeNull();
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByText('Still Fictional Aisyah')).toBeInTheDocument();
  });
});
