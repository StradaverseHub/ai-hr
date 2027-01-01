/** Board 1e25a432 — the employee list of Leave Management stays as HR left it, and the other screens with that list keep theirs.
 *  jsdom applies no CSS: what a phone shows, where things stand and how they move is in
 *  test/leave-management-panel-1e25a432-rendered.test.ts. Here: what is open, hidden, remembered and kept. */
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { CollapsibleEmployeePanel, EmployeeScopePanel } from '../components/collapsible-employee-panel';
import { EMPLOYEE_PANEL_SELECT_EVENT } from '../lib/employee-panel-events';
import type { EmployeeChoicePage } from '../lib/employee-choice';
import { WorkspaceSwitchGuard } from '../app/admin/leave-config/leave-management/workspace-client';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), useSearchParams: () => new URLSearchParams(window.location.search) }));

const KEY = 'fictional-list', HIDE = 'Hide employee list', SHOW = 'Show employee list';
const id = (n: number) => `0000000${n % 10}-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const person = (n: number) => ({
  employmentId: id(n), name: `Fictional Person ${n}`, employeeCode: `EMP-${n}`, company: 'Fictional Sdn Bhd', companyId: id(90), department: 'Finance',
  departmentId: null, businessUnit: null, businessUnitId: null, status: 'active' as const,
});
/** Two to a page, so the second page holds persons 3 and 4. */
const page = (offset = 0, query = ''): EmployeeChoicePage => ({
  contextId: 'ctx', rows: [person(offset + 1), person(offset + 2)], selected: null, total: 50, offset, limit: 25,
  filters: { query, companyId: '', businessUnitId: '', departmentId: '', status: '', sort: 'name_asc' }, labelMode: 'names',
  companyOptions: [{ id: id(90), name: 'Fictional Sdn Bhd' }], businessUnitOptions: [], departmentOptions: [], allDepartmentOptions: [], positionOptions: [], gradeOptions: [],
});
const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  return new Response(JSON.stringify(page(body.offset, body.query ?? '')), { status: 200, headers: { 'Content-Type': 'application/json' } });
});
const wrap = (node: ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
/** The page's two halves, as app/admin/leave-config/leave-management/page.tsx puts them together. */
const workspace = (selected: number | null, defaultOpen = true) => wrap(
  <CollapsibleEmployeePanel
    defaultOpen={defaultOpen}
    cookieKey={KEY}
    workspace={{ selected: selected == null ? null : id(selected) }}
    detailHeader={<h2>{selected == null ? 'Nobody chosen' : `Details of ${selected}`}</h2>}
    panel={<EmployeeScopePanel remote={{ initial: page() }} selectedId={selected == null ? null : id(selected)} basePath="/fictional" selectParam="emp"
      preservePicker showPositionFilter showGradeFilter showSort showFilterChips announceSelection besideWorkspace />}
  >
    <p>{selected == null ? 'Choose somebody' : `Record of ${selected}`}</p>
  </CollapsibleEmployeePanel>,
);
/** The button above the list (phone) and the one in the header row (from `lg`). Both are in the page; CSS shows one of them. */
const buttons = () => {
  const [phone, wide] = [...document.querySelectorAll<HTMLButtonElement>('button[aria-controls]')];
  return { phone, wide };
};
const panel = () => document.getElementById(buttons().wide.getAttribute('aria-controls')!)!;
const cookie = () => document.cookie.split('; ').find((one) => one.startsWith(`${KEY}=`))?.slice(KEY.length + 1);
const forget = () => { document.cookie = `${KEY}=; path=/; max-age=0`; };
const choose = (n: number) => act(() => { window.dispatchEvent(new CustomEvent(EMPLOYEE_PANEL_SELECT_EVENT, { detail: { id: id(n) } })); });

beforeEach(() => {
  push.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState(null, '', '/fictional');
  forget();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('1e25a432 — the list stays as HR left it', () => {
  it('is open the first time and stays open from one employee to the next, which is not written down as a choice', () => {
    const view = render(workspace(null));
    expect(panel().hidden).toBe(false);
    for (const n of [1, 2]) {
      choose(n);
      view.rerender(workspace(n));
      expect(screen.getByText(`Record of ${n}`)).toBeInTheDocument();
      expect(panel().hidden).toBe(false);
      expect(panel()).not.toHaveAttribute('inert');
      expect(buttons().wide).toHaveAttribute('aria-expanded', 'true');
      expect(buttons().wide).toHaveAccessibleName(HIDE);
    }
    expect(cookie()).toBeUndefined();
  });

  it('stays hidden from one employee to the next once HR hides it, and writes that down', () => {
    const view = render(workspace(1));
    fireEvent.click(buttons().wide);
    expect(cookie()).toBe('0');
    expect(panel().hidden).toBe(true);
    expect(panel()).toHaveAttribute('inert');
    view.rerender(workspace(2));
    expect(screen.getByText('Record of 2')).toBeInTheDocument();
    expect(panel().hidden).toBe(true);
    expect(buttons().wide).toHaveAttribute('aria-expanded', 'false');
    expect(buttons().wide).toHaveAccessibleName(SHOW);
    fireEvent.click(buttons().wide);
    expect(cookie()).toBe('1');
    expect(panel().hidden).toBe(false);
    expect(panel()).not.toHaveAttribute('inert');
  });

  it('is the same button in both states, first in the header row, with its words, its tooltip and the focus', () => {
    render(workspace(1));
    const { wide } = buttons(), row = wide.parentElement!;
    expect(row.firstElementChild).toBe(wide);
    expect(within(row).getByText('Details of 1')).toBeInTheDocument();
    expect(wide).toHaveAttribute('title', HIDE);
    expect(wide.querySelector('svg.lucide-panel-left-close')).not.toBeNull();
    wide.focus();
    fireEvent.click(wide);
    expect(buttons().wide).toBe(wide);
    expect(row.firstElementChild).toBe(wide);
    expect(document.activeElement).toBe(wide);
    expect(wide).toHaveAttribute('title', SHOW);
    expect(wide.querySelector('svg.lucide-panel-left-open')).not.toBeNull();
  });

  it('keeps the page of the list, the search, the open filters and how far it is scrolled', async () => {
    render(workspace(1));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fictional' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: messages.employeePanel.nextPage }));
    await screen.findByText('Fictional Person 26');
    const folds = [...panel().querySelectorAll('details')];
    expect(folds).toHaveLength(1);
    act(() => { folds[0].open = true; folds[0].dispatchEvent(new Event('toggle')); });
    const names = panel().querySelector<HTMLElement>('.overflow-y-auto')!;
    names.scrollTop = 120;
    const asked = fetchMock.mock.calls.length;
    fireEvent.click(buttons().wide);
    names.scrollTop = 0; // some browsers forget it for a part that is not shown
    fireEvent.click(buttons().wide);
    expect(screen.getByRole('searchbox')).toHaveValue('fictional');
    expect(screen.getByText('Fictional Person 26')).toBeInTheDocument();
    expect(panel().querySelector('details')!.open).toBe(true);
    expect(panel().querySelector<HTMLElement>('.overflow-y-auto')).toBe(names);
    expect(names.scrollTop).toBe(120);
    expect(fetchMock, 'hiding and showing asks the server for nothing').toHaveBeenCalledTimes(asked);
  });

  it('on a phone closes after a choice without writing that down, and the button takes the focus the list had', () => {
    const view = render(workspace(1));
    const { phone, wide } = buttons();
    // Arrived with an employee: closed there, by CSS, while the list itself is open for a wide screen.
    expect(panel().className).toContain('max-lg:hidden');
    expect(phone).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(phone);
    expect(panel().className).not.toContain('max-lg:hidden');
    expect(phone).toHaveAttribute('aria-expanded', 'true');
    expect(cookie()).toBe('1');
    // jsdom lays nothing out: this is the phone, where that button is the one on the screen.
    Object.defineProperty(phone, 'offsetParent', { configurable: true, get: () => document.body });
    screen.getByText('Fictional Person 2').closest('button')!.focus();
    choose(2);
    expect(panel().className).toContain('max-lg:hidden');
    expect(phone).toHaveAttribute('aria-expanded', 'false');
    expect(phone).toHaveAccessibleName(SHOW);
    expect(document.activeElement).toBe(phone);
    view.rerender(workspace(2));
    expect(panel().className).toContain('max-lg:hidden');
    expect(cookie()).toBe('1');
    expect(wide, 'the list of a wide screen is as it was').toHaveAttribute('aria-expanded', 'true');
  });

  it('on a phone waits for the first employee before it closes', () => {
    const view = render(workspace(null));
    choose(1);
    expect(panel().className).not.toContain('max-lg:hidden');
    view.rerender(workspace(1));
    expect(panel().className).toContain('max-lg:hidden');
    view.rerender(workspace(null));
    expect(panel().className, 'nobody chosen: the list is what the page is for').not.toContain('max-lg:hidden');
  });
});

describe('1e25a432 — nothing of an open list is painted first', () => {
  it('is hidden in the server\'s own HTML when it was left hidden, and the browser takes that over as it is', async () => {
    document.cookie = `${KEY}=0; path=/`;
    const html = renderToString(workspace(1, false)), host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const before = host.querySelector<HTMLElement>('[inert]')!;
    expect(before.hidden).toBe(true);
    expect(before.querySelector('input[type="search"]'), 'the list is there, only not shown').not.toBeNull();
    const errors: unknown[] = [];
    const root = await act(async () => hydrateRoot(host, workspace(1, false), { onRecoverableError: (error) => errors.push(error) }));
    expect(errors).toEqual([]);
    expect(host.querySelector('[inert]')).toBe(before);
    expect(before.hidden).toBe(true);
    await act(async () => root.unmount());
    host.remove();
    expect(renderToString(workspace(1, true))).not.toContain('inert');
  });

  it('goes by the cookie when the browser brings back a page drawn before the last press', () => {
    document.cookie = `${KEY}=0; path=/`;
    render(workspace(1, true));
    expect(panel().hidden).toBe(true);
    cleanup();
    document.cookie = `${KEY}=1; path=/`;
    render(workspace(1, false));
    expect(panel().hidden).toBe(false);
  });
});

describe('1e25a432 — the other screens with this list', () => {
  const other = (selected: number | null, over: Partial<Parameters<typeof CollapsibleEmployeePanel>[0]> = {}) => wrap(
    <CollapsibleEmployeePanel defaultOpen cookieKey={KEY} title="Fictional screen" panel={<input type="search" aria-label="Find" />}
      detailHeader={selected == null ? undefined : <h2>{`Details of ${selected}`}</h2>} {...over}><p>Record</p></CollapsibleEmployeePanel>,
  );

  it('have the button after the heading, above the record and not printed, with the new icon and their old behaviour', () => {
    const view = render(other(1));
    const { phone, wide } = buttons();
    expect(wide.previousElementSibling).toHaveTextContent('Details of 1');
    expect(wide.parentElement!.lastElementChild).toBe(wide);
    for (const button of [phone, wide]) {
      expect(button.className).toContain('print:hidden');
      expect(button.querySelector('svg.lucide-panel-left-close')).not.toBeNull();
      expect(button.textContent).toBe(HIDE);
    }
    fireEvent.click(wide);
    expect(screen.queryByRole('searchbox'), 'the list is taken away, not kept').toBeNull();
    expect(wide.textContent).toBe(SHOW);
    expect(cookie()).toBe('0');
    view.unmount();
    // The cookie is for the server there: what it hands over is what is shown.
    render(other(1));
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('close after a choice where they asked for that, with their own words', () => {
    const view = render(other(null, { collapseOnSelection: null, hideLabel: 'Hide list', showLabel: 'Select employee' }));
    expect(buttons().wide.textContent).toBe('Hide list');
    view.rerender(other(1, { collapseOnSelection: id(1), hideLabel: 'Hide list', showLabel: 'Select employee' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(buttons().wide.textContent).toBe('Select employee');
    expect(cookie()).toBe('0');
    forget();
    document.cookie = `${KEY}-selected=; path=/; max-age=0`;
  });
});

describe('1e25a432 — the details while the next employee is on the way', () => {
  const guard = (n: number) => wrap(<WorkspaceSwitchGuard employeeId={id(n)} viewKey="" watchViews={false} loadingLabel="Loading"><p>{`Header of ${n}`}</p></WorkspaceSwitchGuard>);

  it('takes as much room as what it replaces, and shows the same person again when HR goes back to them at once', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(74);
    render(guard(1));
    choose(2);
    choose(3);
    expect(screen.getByTestId('leave-management-switching').style.minHeight).toBe('74px');
    expect(screen.queryByText('Header of 1')).toBeNull();
    choose(1);
    expect(screen.getByText('Header of 1')).toBeInTheDocument();
    expect(screen.queryByTestId('leave-management-switching')).toBeNull();
    vi.restoreAllMocks();
  });
});
