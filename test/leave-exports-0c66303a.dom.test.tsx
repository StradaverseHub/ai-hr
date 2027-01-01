/** Board 0c66303a — the two files HR takes: Export on Leave > HR > Application History and Export Balances on Leave Management, and the
 *  reason for Cancel Leave. What the buttons ask the server for, and what stands on the screen when there is no file. What is IN the
 *  files is test/leave-files-0c66303a-db.test.ts. In the real English wording. Fictional people and companies. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const notices = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: notices }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }));
import { ExportBalances } from '../app/admin/leave-config/leave-management/export-balances';
import { CancelReason } from '../components/leave/application-status-decision';
import { ApplicationStatusExport } from '../components/leave/application-status-export';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import en from '../messages/en.json';

const id = (n: number) => `0b1c2d3e-4f50-4a6b-8c7d-${String(n).padStart(12, '0')}`;
const STORES = id(11), FLEET = id(12), ANNUAL = id(21), MEDICAL = id(22), OPEN = id(31), AFTER = id(32);
const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en);
const intl = (children: React.ReactNode) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}>{children}</NextIntlClientProvider>;

/** What was asked of the server, and the answer that is still to come. */
let asked: URL[], answer: (response: Response) => void, saved: string[];
/** The leave types Export Balances can be narrowed by: how often they were asked for, and the answer, at once unless a case holds it. */
let typesAsked: number, typesAnswer: () => Response | Promise<Response>;
const TYPES = { leaveTypes: [{ id: ANNUAL, name: 'Annual Leave' }, { id: MEDICAL, name: 'Medical Leave' }] };
beforeEach(() => {
  asked = []; saved = []; typesAsked = 0; typesAnswer = () => Response.json(TYPES);
  vi.stubGlobal('fetch', vi.fn((url: URL | string) => {
    if (url === '/api/leave/inquiry/leave-types') { typesAsked += 1; return Promise.resolve(typesAnswer()); }
    asked.push(new URL(url)); return new Promise<Response>((done) => { answer = done; });
  }));
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:leave'; static revokeObjectURL = () => {}; });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });
/** As a browser does it: the button that is pressed has the focus. */
const press = (el: Element) => act(async () => { (el as HTMLElement).focus(); fireEvent.click(el); });
const reply = (response: Response) => act(async () => answer(response));
const file = (name: string) => new Response('a,b', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` } });
const refusal = (words: string) => new Response(words, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
const at = (url: URL) => [url.pathname, [...url.searchParams].map(([key, value]) => `${key}=${value}`)];

describe('Export on Application History', () => {
  const query = parseApplicationStatusQuery({ status: 'approved', q: 'Nurul & Co', department: [STORES, FLEET], type: [ANNUAL, MEDICAL], from: '2026-01-01', to: '2026-01-31', size: '50', page: '2', after: AFTER, request: OPEN });
  const FILTERS = ['q=Nurul & Co', `department=${STORES}`, `department=${FLEET}`, `type=${ANNUAL}`, `type=${MEDICAL}`, 'from=2026-01-01', 'to=2026-01-31'];
  const button = () => screen.getByTestId('application-status-export');
  const box = () => screen.queryByTestId('application-status-export-panel');
  const inBox = (role: string, name: string) => within(box()!).getByRole(role, { name });
  /** Its word is there twice, once for while the file is made. */
  const format = (name: string) => within(box()!).getAllByText(name)[0]!.closest('button')!;

  it('offers the status shown and all statuses, and says that the filters count', async () => {
    render(intl(<ApplicationStatusExport query={query} />));
    expect(box()).toBeNull();
    expect(button()).toHaveAttribute('aria-expanded', 'false');
    await press(button());
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    expect(box()).toHaveTextContent('The filters in use also apply to the file.');
    expect(inBox('radio', 'Approved only')).toBeChecked();
    expect(inBox('radio', 'All statuses')).not.toBeChecked();
    expect(within(box()!).getAllByRole('button')).toEqual([inBox('button', 'CSV'), inBox('button', 'Excel')]);
  });

  it.each([['pending', 'Pending only'], ['approved', 'Approved only'], ['rejected', 'Rejected only'], ['cancelled', 'Cancelled only']])('names the status %s', async (status, words) => {
    render(intl(<ApplicationStatusExport query={parseApplicationStatusQuery({ status })} />));
    await press(button());
    expect(inBox('radio', words)).toBeChecked();
  });

  it('asks for the filters in the address, every one of them, and not for the page or the open application', async () => {
    render(intl(<ApplicationStatusExport query={query} />));
    await press(button());
    await press(format('CSV'));
    await reply(file('leave-records-approved.csv'));
    await waitFor(() => expect(saved).toEqual(['leave-records-approved.csv']));
    // The box closes on the file, and the keyboard is back on the button.
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(button());

    await press(button());
    await press(inBox('radio', 'All statuses'));
    await press(format('Excel'));
    await reply(file('leave-records-all-statuses.xls'));
    await waitFor(() => expect(saved).toHaveLength(2));
    const [approved, all] = asked.map(at);
    expect(approved![0]).toBe('/leave/application-status/export');
    expect([...(approved![1] as string[])].sort()).toEqual([...FILTERS, 'status=approved', 'format=csv'].sort());
    expect([...(all![1] as string[])].sort()).toEqual([...FILTERS, 'status=approved', 'statuses=all', 'format=xlsx'].sort());
  });

  it('sends one request however often it is pressed, and says why there is no file with the choice still there', async () => {
    render(intl(<ApplicationStatusExport query={query} />));
    await press(button());
    await press(inBox('radio', 'All statuses'));
    await press(format('CSV'));
    await press(format('Excel'));
    await press(format('CSV'));
    expect(asked).toHaveLength(1);
    expect(format('CSV')).toHaveAttribute('aria-busy', 'true');
    await reply(refusal('More than 10,000 rows. Use the filters.'));
    await waitFor(() => expect(notices.error).toHaveBeenCalledExactlyOnceWith('More than 10,000 rows. Use the filters.'));
    expect(saved).toEqual([]);
    expect(inBox('radio', 'All statuses')).toBeChecked();
    // A page that is no file (a session that ended) is never saved.
    await press(format('CSV'));
    await reply(new Response('<html>Sign in</html>'));
    await waitFor(() => expect(notices.error).toHaveBeenLastCalledWith('The download failed. Try again.'));
    expect(saved).toEqual([]);
  });

  it('closes on Escape and on a press beside it', async () => {
    render(intl(<><ApplicationStatusExport query={query} /><p>The list</p></>));
    await press(button());
    act(() => format('CSV').focus());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(button());
    await press(button());
    fireEvent.mouseDown(screen.getByText('The list'));
    expect(box()).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('Export Balances on Leave Management', () => {
  const view = (over: Partial<React.ComponentProps<typeof ExportBalances>> = {}) => intl(<ExportBalances companies={['Cendana Holdings', 'Cendana Retail']}
    departments={[{ id: STORES, name: 'Stores' }, { id: FLEET, name: 'Fleet' }]} today="2026-12-28" {...over} />);
  const button = () => screen.getByTestId('leave-balances-export');
  const box = () => screen.getByTestId('leave-balances-export-dialog');
  const inBox = (role: string, name: string | RegExp) => within(box()).getByRole(role, { name });
  /** The button of a file; while it works it says so, and keeps its own word for its width. */
  const format = (name: string) => within(box()).getAllByText(name)[0]!.closest('button')!;
  const date = () => within(box()).getByLabelText(/^As At Date/) as HTMLInputElement;
  const choose = async (menu: string, ...names: string[]) => {
    await press(inBox('button', menu));
    for (const name of names) await press(await within(box()).findByRole('checkbox', { name }));
    fireEvent.mouseDown(screen.getByRole('heading', { name: 'Export Balances' }));
  };

  it('says whose balances the file holds, as at today, for all departments and leave types', async () => {
    render(view());
    await press(button());
    expect(box()).toHaveAccessibleName('Export Balances');
    expect(screen.getByTestId('leave-balances-export-companies')).toHaveTextContent('All employees of Cendana Holdings and Cendana Retail.');
    expect([date().value, date().required]).toEqual(['2026-12-28', true]);
    expect([inBox('button', 'Department').textContent, inBox('button', 'Leave Type').textContent]).toEqual(['All', 'All']);
    await press(format('CSV'));
    expect(at(asked[0]!)).toEqual(['/admin/leave-config/leave-management/export', ['asOf=2026-12-28', 'format=csv']]);
    await reply(file('leave-balances.csv'));
    await waitFor(() => expect(saved).toEqual(['leave-balances.csv']));
    expect(box()).not.toHaveAttribute('open');
  });

  it('asks for the chosen date, departments and leave types; all of them is the same as none chosen', async () => {
    render(view());
    await press(button());
    fireEvent.change(date(), { target: { value: '2026-06-30' } });
    await choose('Department', 'Stores', 'Fleet');
    await choose('Leave Type', 'Medical Leave');
    await press(format('Excel'));
    // Both departments: also an employee without a department belongs in the file.
    expect(at(asked[0]!)[1]).toEqual(['asOf=2026-06-30', `type=${MEDICAL}`, 'format=xlsx']);
    await reply(file('leave-balances.xls'));
    await waitFor(() => expect(saved).toHaveLength(1));

    await press(button());
    expect(date().value, 'what was chosen is still there').toBe('2026-06-30');
    await choose('Department', 'Stores');
    await press(format('CSV'));
    expect(at(asked[1]!)[1]).toEqual(['asOf=2026-06-30', `department=${STORES}`, `type=${MEDICAL}`, 'format=csv']);
  });

  it('reads the leave types once, when the box is opened, and gives the file without waiting for them', async () => {
    let arrive: (response: Response) => void;
    typesAnswer = () => new Promise((done) => { arrive = done; });
    render(view());
    expect(typesAsked, 'looking at the page reads nothing').toBe(0);
    await press(button());
    await press(inBox('button', 'Leave Type'));
    const list = document.getElementById(inBox('button', 'Leave Type').getAttribute('aria-controls')!)!;
    expect(within(list).getByRole('status').textContent).toBe('Loading…');
    expect(within(list).queryByText('Nothing matches')).toBeNull();
    expect(within(list).queryAllByRole('checkbox')).toEqual([]);
    expect(inBox('button', 'Leave Type')).toHaveTextContent('All');
    await press(format('CSV'));
    expect(at(asked[0]!)[1]).toEqual(['asOf=2026-12-28', 'format=csv']);
    await reply(refusal('Not now.'));
    await act(async () => arrive(Response.json(TYPES)));
    expect((await within(list).findAllByRole('checkbox')).map((box) => box.closest('label')!.textContent)).toEqual(['Annual Leave', 'Medical Leave']);
    expect(within(list).queryByRole('status')).toBeNull();
    fireEvent.mouseDown(screen.getByRole('heading', { name: 'Export Balances' }));
    await press(inBox('button', 'Close'));
    await press(button());
    await choose('Leave Type', 'Annual Leave');
    expect(typesAsked, 'kept for the next opening').toBe(1);
  });

  it('says when the leave types could not be read, and reads them again when asked or at the next opening', async () => {
    typesAnswer = () => new Response('{"error":"unavailable"}', { status: 503 });
    render(view());
    await press(button());
    await press(inBox('button', 'Leave Type'));
    const list = () => document.getElementById(inBox('button', 'Leave Type').getAttribute('aria-controls')!)!;
    const again = () => within(list()).getByText('Try again').closest('button')!;
    await waitFor(() => expect(within(list()).getByRole('status')).toHaveTextContent('The list could not be loaded.'));
    await press(again());
    expect([typesAsked, document.activeElement === again()], 'the button keeps the keyboard').toEqual([2, true]);
    await press(inBox('button', 'Close'));
    // The next opening asks by itself.
    await press(button());
    expect(typesAsked).toBe(3);
    await press(inBox('button', 'Leave Type'));
    let arrive: (response: Response) => void;
    typesAnswer = () => new Promise((done) => { arrive = done; });
    await press(again());
    expect(again()).toHaveAttribute('aria-busy', 'true');
    await press(again());
    expect(typesAsked, 'one request however often it is pressed').toBe(4);
    await act(async () => arrive(Response.json(TYPES)));
    expect(await within(list()).findAllByRole('checkbox')).toHaveLength(2);
    // The button is gone with its words; the keyboard stands on the search field of the same menu.
    expect(document.activeElement).toBe(within(list()).getByRole('textbox', { name: 'Search…' }));
  });

  it('without a date asks nothing and says so; a refusal stands beside the buttons and keeps what was chosen', async () => {
    render(view());
    await press(button());
    const refused = screen.getByTestId('leave-balances-export-refused');
    expect([refused.textContent, refused.getAttribute('role')]).toEqual(['', 'alert']);
    fireEvent.change(date(), { target: { value: '' } });
    await press(format('CSV'));
    expect([asked.length, refused.textContent]).toEqual([0, 'Choose a date.']);
    fireEvent.change(date(), { target: { value: '2026-12-31' } });
    expect(refused.textContent).toBe('');
    await press(format('CSV'));
    await press(format('Excel'));
    await press(inBox('button', 'Close'));
    expect([asked.length, box().hasAttribute('open')], 'one request, and it is not left alone').toEqual([1, true]);
    await reply(refusal('More than 10,000 rows. Use the filters.'));
    await waitFor(() => expect(refused.textContent).toBe('More than 10,000 rows. Use the filters.'));
    expect(date().value).toBe('2026-12-31');
    expect([saved, notices.error.mock.calls]).toEqual([[], []]);
    await press(inBox('button', 'Close'));
    expect(box()).not.toHaveAttribute('open');
  });

  it('counts many companies and lists their names on request', async () => {
    const companies = Array.from({ length: 76 }, (_, i) => `Fictional Company ${i + 1}`);
    render(view({ companies }));
    await press(button());
    expect(screen.getByTestId('leave-balances-export-companies')).toHaveTextContent('All employees of 76 companies.');
    const names = within(box()).getByText('Show the names').closest('details')!;
    expect(names.open).toBe(false);
    expect([...names.querySelectorAll('li')].map((li) => li.textContent)).toEqual(companies);
  });
});

it('the reason for Cancel Leave is still there when the form was sent and refused', () => {
  render(intl(<form><CancelReason label="Reason (optional)" placeholder="For example: asked by the employee" /></form>));
  const reason = screen.getByLabelText('Reason (optional)') as HTMLInputElement;
  fireEvent.change(reason, { target: { value: 'Asked by the employee' } });
  // React empties a form after its action; a field of the page's own would be blank now.
  reason.form!.reset();
  expect([reason.name, reason.value, reason.maxLength]).toEqual(['reason', 'Asked by the employee', 1000]);
});
