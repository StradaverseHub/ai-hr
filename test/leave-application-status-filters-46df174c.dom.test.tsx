/** Board 46df174c — the head of the list on Leave > HR > Application Status: the Filters button and the line of filters it opens.
 *
 *  Closed every time the page opens; the number on the button is what the address narrows by, open or closed; what was chosen and
 *  not applied survives closing, another status and a page; Clear All and Clear More Filters; and what Apply puts in the address.
 *  In the real English wording. Fictional people and companies. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
import en from '../messages/en.json';
import { APPROVERS_ENDPOINT, ApplicationStatusFilters } from '../components/leave/application-status-filters';
import { APPLICATION_STATUS_MAX_CHOICES, parseApplicationStatusQuery } from '../lib/leave-application-status';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const PATH = '/leave/application-status';
const id = (n: number) => `0b1c2d3e-4f50-4a6b-8c7d-${String(n).padStart(12, '0')}`;
const RETAIL = id(1), LOGISTICS = id(2), FOODS = id(3), STORES = id(11), FLEET = id(12), SHARED = id(13), ANNUAL = id(21), MEDICAL = id(22), OLD = id(23), FARAH = id(31), JASON = id(32);
const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en);
type Props = React.ComponentProps<typeof ApplicationStatusFilters>;
/** As Next gives a page its address. */
const read = (address: string) => {
  const asked = new URLSearchParams(address);
  return parseApplicationStatusQuery(Object.fromEntries([...new Set(asked.keys())].map((key) => { const all = asked.getAll(key); return [key, all.length === 1 ? all[0]! : all]; })));
};
/** The head of the list for this address (its part after the question mark). */
const head = (address = '', over: Partial<Props> = {}) => (
  <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}>
    <ApplicationStatusFilters
      query={read(address)}
      companies={[{ id: RETAIL, name: 'Contoh Retail Sdn Bhd' }, { id: LOGISTICS, name: 'Contoh Logistics Sdn Bhd' }, { id: FOODS, name: 'Contoh Foods Sdn Bhd' }]}
      departments={[{ id: STORES, name: 'Stores', companyId: RETAIL, company: 'Contoh Retail Sdn Bhd' }, { id: FLEET, name: 'Fleet', companyId: LOGISTICS, company: 'Contoh Logistics Sdn Bhd' },
        { id: SHARED, name: 'Group Office', companyId: null, company: null }]}
      leaveTypes={[{ id: ANNUAL, name: 'Annual Leave' }, { id: MEDICAL, name: 'Medical Leave' }, { id: OLD, name: 'Old Leave (inactive)' }]}
      roles={[{ value: 'role:hr_admin', label: 'HR', description: 'Any approver of this type' }]}
      approver={null}
      range={<p>1 to 18 of 18, oldest first</p>}
      steps={<><span>Previous</span><span>Next</span></>}
      {...over}
    />
  </NextIntlClientProvider>
);
const button = (name: string | RegExp, options = {}) => screen.getByRole('button', { name, ...options });
const filters = () => screen.getByTestId('application-status-filters');
const row = () => screen.getByTestId('application-status-filter-row');
const press = (el: Element) => act(async () => void fireEvent.click(el));
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const date = (label: string) => screen.getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
const employee = () => screen.getByLabelText('Employee') as HTMLInputElement;
/** What a menu of the line says it holds. */
const holds = (name: string) => within(row()).getByRole('button', { name }).textContent;
/** Ticks these in a menu and closes it again. */
const choose = async (menu: string, ...options: (string | RegExp)[]) => {
  await press(within(row()).getByRole('button', { name: menu }));
  for (const name of options) await press(screen.getByRole('checkbox', { name }));
  fireEvent.mouseDown(document.body);
};
const openMore = async () => { await press(screen.getByTestId('application-status-more-filters')); return screen.getByTestId('application-status-more-panel'); };
const apply = () => fireEvent.click(button('Apply'));
const applied = () => { expect(push).toHaveBeenCalled(); const [href, options] = push.mock.lastCall as [string, unknown]; expect(options).toEqual({ scroll: false }); return href; };
/** Follows a link's own click without the router of a running app. */
const follow = (link: Element) => { link.addEventListener('click', (e) => e.preventDefault(), { once: true }); fireEvent.click(link); };
const answer = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

const ask = vi.fn<typeof fetch>();
beforeEach(() => {
  push.mockClear();
  ask.mockReset().mockResolvedValue(answer({ people: [{ id: FARAH, name: 'Farah Contoh', code: 'FIC-1' }, { id: JASON, name: 'Jason Contoh', code: null }], more: false }));
  vi.stubGlobal('fetch', ask);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the button', () => {
  it('the page opens with the filters closed, also when the address uses some, and the button says how many', async () => {
    const page = render(head());
    expect([filters().getAttribute('aria-expanded'), row().hidden]).toEqual(['false', true]);
    expect(button('Filters')).toBe(filters());
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    page.unmount();
    render(head(`company=${RETAIL}&company=${FOODS}&type=${ANNUAL}`));
    expect([filters().getAttribute('aria-expanded'), row().hidden]).toEqual(['false', true]);
    expect(button('Filters (2)')).toBe(filters());
  });

  it('opens and closes the line; closing keeps the filters in use and their number', async () => {
    render(head(`from=2026-12-01&to=2026-12-31&appliedFrom=2026-11-01&cancelling=1`));
    await press(filters());
    expect([filters().getAttribute('aria-expanded'), row().hidden, filters().getAttribute('aria-controls')]).toEqual(['true', false, row().id]);
    await press(filters());
    expect([filters().getAttribute('aria-expanded'), row().hidden]).toEqual(['false', true]);
    // Leave Date, Applied and the tick: two of them stand where nothing on the page shows them.
    expect(button('Filters (3)')).toBe(filters());
    expect(push).not.toHaveBeenCalled();
  });

  it('stays open after Apply, and counts what the address then uses, not what is only typed', async () => {
    const page = render(head());
    await press(filters());
    type(employee(), ' FIC-1 ');
    await choose('Leave Type', 'Annual Leave');
    expect(button('Filters')).toBe(filters());
    apply();
    expect(applied()).toBe(`${PATH}?q=FIC-1&type=${ANNUAL}`);
    page.rerender(head(`q=FIC-1&type=${ANNUAL}`));
    expect([row().hidden, employee().value, holds('Leave Type')]).toEqual([false, 'FIC-1', 'Annual Leave']);
    expect(button('Filters (2)')).toBe(filters());
  });
});

describe('what Apply puts in the address', () => {
  it('nothing for an empty form', async () => {
    render(head());
    await press(filters());
    apply();
    expect(applied()).toBe(PATH);
  });

  it('several of each, keeping the status and the rows per page, and starting from the first page', async () => {
    render(head(`status=rejected&size=50&page=2&after=${id(99)}&request=${id(98)}`));
    await press(filters());
    type(date('Leave Date, from'), '2026-12-01');
    type(date('Leave Date, to'), '2026-12-31');
    await choose('Company', 'Contoh Retail Sdn Bhd', 'Contoh Logistics Sdn Bhd');
    await choose('Department', 'Stores · Contoh Retail Sdn Bhd', 'Group Office');
    await choose('Leave Type', 'Medical Leave', 'Annual Leave');
    expect([holds('Company'), holds('Department'), holds('Leave Type')]).toEqual(['2 chosen', '2 chosen', '2 chosen']);
    apply();
    const asked = new URLSearchParams(applied().split('?')[1]);
    expect([asked.getAll('company'), asked.getAll('department'), asked.getAll('type').sort()]).toEqual([[RETAIL, LOGISTICS], [STORES, SHARED], [ANNUAL, MEDICAL]]);
    expect(Object.fromEntries(['from', 'to', 'status', 'size', 'page', 'after', 'request'].map((key) => [key, asked.get(key)])))
      .toEqual({ from: '2026-12-01', to: '2026-12-31', status: 'rejected', size: '50', page: null, after: null, request: null });
  });

  it('choosing every company or every leave type is no filter; two dates the wrong way round are put in order', async () => {
    render(head());
    await press(filters());
    await choose('Company', 'Contoh Retail Sdn Bhd', 'Contoh Logistics Sdn Bhd', 'Contoh Foods Sdn Bhd');
    await choose('Leave Type', 'Annual Leave', 'Medical Leave', 'Old Leave (inactive)');
    type(date('Leave Date, from'), '2026-12-31');
    type(date('Leave Date, to'), '2026-12-01');
    apply();
    expect(applied()).toBe(`${PATH}?from=2026-12-01&to=2026-12-31`);
    expect([holds('Company'), holds('Leave Type'), date('Leave Date, from').value, date('Leave Date, to').value]).toEqual(['All', 'All', '2026-12-01', '2026-12-31']);
  });

  it('Enter in Employee applies; Enter in the search box of a menu does not', async () => {
    render(head());
    await press(filters());
    const form = screen.getByTestId('application-status-filter') as HTMLFormElement;
    fireEvent.submit(form);
    expect(push).toHaveBeenCalledTimes(1);
    await press(within(row()).getByRole('button', { name: 'Company' }));
    // A key whose default is taken away does not send the form.
    expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search…' }), { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(employee(), { key: 'Enter' })).toBe(true);
  });

  it('never more ids than an address holds, and says so', async () => {
    const many = Array.from({ length: APPLICATION_STATUS_MAX_CHOICES + 5 }, (_, i) => ({ id: id(100 + i), name: `Unit ${String(i).padStart(2, '0')}`, companyId: RETAIL, company: 'Contoh Retail Sdn Bhd' }));
    render(head('', { departments: many }));
    await press(filters());
    await press(within(row()).getByRole('button', { name: 'Department' }));
    expect(screen.queryByText('Up to 30 can be chosen at a time.')).toBeNull();
    await press(button('Select all'));
    expect(holds('Department')).toBe('30 chosen');
    expect(screen.getByRole('status').textContent).toBe('Up to 30 can be chosen at a time.');
    apply();
    expect(new URLSearchParams(applied().split('?')[1]).getAll('department')).toEqual(many.slice(0, 30).map((d) => d.id));
    expect(() => read(applied().split('?')[1]!)).not.toThrow();
  });

  it('the companies chosen decide the departments offered, and let go of a department of another company', async () => {
    render(head(`department=${FLEET}&department=${SHARED}`));
    await press(filters());
    expect(holds('Department')).toBe('2 chosen');
    await choose('Company', 'Contoh Retail Sdn Bhd');
    // Fleet belongs to another company; the shared one stays.
    expect(holds('Department')).toBe('Group Office');
    await press(within(row()).getByRole('button', { name: 'Department' }));
    expect(screen.getAllByRole('checkbox').map((box) => box.closest('label')!.textContent)).toEqual(['Stores · Contoh Retail Sdn Bhd', 'Group Office']);
  });
});

describe('what was chosen and not applied', () => {
  it('stays when the line is closed, when another status is pressed and when the list turns a page', async () => {
    const page = render(head(`type=${ANNUAL}`));
    await press(filters());
    type(employee(), 'Nurul');
    type(date('Leave Date, from'), '2026-12-01');
    await choose('Company', 'Contoh Foods Sdn Bhd');
    const panel = await openMore();
    type(within(panel).getByLabelText(/^Applied to/), '2026-12-15');
    const kept = async () => {
      expect([employee().value, date('Leave Date, from').value, holds('Company'), holds('Leave Type')]).toEqual(['Nurul', '2026-12-01', 'Contoh Foods Sdn Bhd', 'Annual Leave']);
      if (!screen.queryByTestId('application-status-more-panel')) await openMore();
      expect(date('Applied to').value).toBe('2026-12-15');
      expect(button('Filters (1)')).toBe(filters());
    };
    await kept();
    await press(filters());
    await press(filters());
    await kept();
    for (const address of [`type=${ANNUAL}&status=approved`, `type=${ANNUAL}&status=approved&page=1&after=${id(90)}`, `type=${ANNUAL}&request=${id(91)}`]) {
      page.rerender(head(address));
      await kept();
    }
    expect(push).not.toHaveBeenCalled();
  });

  it('a field the new address says something else about follows it, and only that one', async () => {
    const page = render(head(`type=${ANNUAL}&q=farah`));
    await press(filters());
    await choose('Company', 'Contoh Foods Sdn Bhd');
    type(employee(), 'Nurul');
    page.rerender(head(`type=${MEDICAL}&q=farah`));
    expect([holds('Leave Type'), holds('Company'), employee().value]).toEqual(['Medical Leave', 'Contoh Foods Sdn Bhd', 'Nurul']);
  });

  it('typing on while the applied list is on its way is not undone by its arrival', async () => {
    const page = render(head());
    await press(filters());
    type(employee(), 'Nurul');
    apply();
    type(employee(), 'Nurul Aina');
    page.rerender(head('q=Nurul'));
    expect(employee().value).toBe('Nurul Aina');
  });
});

describe('Clear', () => {
  it('Clear All goes back to the opening view and empties what was never applied, wherever it stands', async () => {
    const page = render(head(`status=approved&cancelling=1&q=farah&size=50`));
    await press(filters());
    const link = () => screen.getByRole('link', { name: 'Clear All' });
    expect(link().getAttribute('href')).toBe(`${PATH}?size=50`);
    page.rerender(head('size=50'));
    // The address is already the opening view: the link alone would change nothing.
    await choose('Company', 'Contoh Retail Sdn Bhd');
    type(employee(), 'Nurul');
    await openMore();
    await press(screen.getByRole('checkbox', { name: 'Only leave waiting to be cancelled' }));
    follow(link());
    expect([employee().value, holds('Company'), screen.queryByTestId('application-status-more-panel')]).toEqual(['', 'All', null]);
    await openMore();
    expect((screen.getByRole('checkbox', { name: 'Only leave waiting to be cancelled' }) as HTMLInputElement).checked).toBe(false);
  });

  it('Clear More Filters empties those alone, and the list changes with Apply', async () => {
    render(head(`status=approved&cancelling=1&q=farah&appliedFrom=2026-12-01&approver=role:hr_admin`));
    await press(filters());
    const panel = await openMore();
    await press(within(panel).getByRole('button', { name: 'Clear More Filters' }));
    expect([date('Applied from').value, (within(panel).getByRole('checkbox') as HTMLInputElement).checked, within(panel).getByRole('button', { name: /^Current approver/ }).textContent, employee().value])
      .toEqual(['', false, expect.stringContaining('Anyone'), 'farah']);
    expect(push).not.toHaveBeenCalled();
    apply();
    expect(applied()).toBe(`${PATH}?q=farah&status=approved`);
  });
});

describe('More Filters', () => {
  it('leave waiting to be cancelled opens Approved, and another status lets go of the tick', async () => {
    const page = render(head('q=farah'));
    await press(filters());
    await openMore();
    await press(screen.getByRole('checkbox', { name: 'Only leave waiting to be cancelled' }));
    apply();
    expect(applied()).toBe(`${PATH}?q=farah&status=approved&cancelling=1`);
    page.rerender(head('q=farah&status=approved&cancelling=1'));
    expect(button('Filters (2)')).toBe(filters());
    // The address of the Pending box, which leaves the tick out.
    page.rerender(head('q=farah'));
    expect(button('Filters (1)')).toBe(filters());
    await openMore();
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });

  it('opens over the page from its button, and closes by Escape, by a click elsewhere and when the focus leaves it', async () => {
    render(head(`appliedFrom=2026-12-01&approver=role:hr_admin`));
    await press(filters());
    const more = screen.getByTestId('application-status-more-filters');
    // Its own number, beside the one on the Filters button.
    expect([more.getAttribute('aria-expanded'), more.textContent]).toEqual(['false', 'More Filters2']);
    const open = async () => { await press(more); expect(more.getAttribute('aria-expanded')).toBe('true'); return screen.getByTestId('application-status-more-panel'); };
    const closed = () => expect([more.getAttribute('aria-expanded'), screen.queryByTestId('application-status-more-panel')]).toEqual(['false', null]);
    const panel = await open();
    act(() => date('Applied from').focus());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    closed();
    expect(document.activeElement).toBe(more);
    expect(panel.isConnected).toBe(false);
    await open();
    fireEvent.mouseDown(date('Applied from'));
    expect(screen.queryByTestId('application-status-more-panel')).not.toBeNull();
    fireEvent.mouseDown(document.body);
    closed();
    await open();
    act(() => date('Applied from').focus());
    act(() => button('Apply').focus());
    closed();
    expect(document.activeElement).toBe(button('Apply'));
    // Closing it applies nothing.
    expect(push).not.toHaveBeenCalled();
  });

  it('Escape in the list of approvers closes the list alone', async () => {
    render(head());
    await press(filters());
    await openMore();
    const approver = button(/^Current approver/);
    act(() => approver.focus());
    await press(approver);
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(screen.getByTestId('application-status-more-panel')).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('application-status-more-panel')).toBeNull();
  });
});

describe('Current approver', () => {
  const approver = () => button(/^Current approver/);
  const openList = async () => { act(() => approver().focus()); await press(approver()); };
  const pick = async (name: RegExp) => { const option = await screen.findByRole('option', { name }); await act(async () => void fireEvent.mouseDown(option)); };

  it('asks for the names once, when the list is first used, offers a kind of approver before they come, and keeps the name', async () => {
    let come!: (r: Response) => void;
    ask.mockReturnValueOnce(new Promise((done) => { come = done; }));
    const page = render(head());
    await press(filters());
    await openMore();
    expect(ask).not.toHaveBeenCalled();
    await openList();
    expect(ask).toHaveBeenCalledExactlyOnceWith(APPROVERS_ENDPOINT, { cache: 'no-store' });
    expect(screen.getAllByRole('option').map((o) => o.textContent).join('|')).toMatch(/HR.*Loading names/);
    await act(async () => come(answer({ people: [{ id: FARAH, name: 'Farah Contoh', code: 'FIC-1' }], more: false })));
    await pick(/Farah Contoh/);
    apply();
    expect(applied()).toBe(`${PATH}?approver=${FARAH}`);
    // Applying closed More Filters; opened again it names her, before the page has named her itself.
    page.rerender(head(`approver=${FARAH}`));
    await openMore();
    expect(approver().textContent).toContain('Farah Contoh');
    await openList();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('says so when the names cannot be read, and reads them again on the next try', async () => {
    ask.mockResolvedValueOnce(answer({}, false));
    render(head());
    await press(filters());
    await openMore();
    await openList();
    expect(await screen.findByRole('option', { name: /could not be loaded/ })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    act(() => approver().focus());
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  });

  it('names the approver the address already holds, before anything is read', async () => {
    render(head(`approver=${JASON}`, { approver: { value: JASON, label: 'Jason Contoh' } }));
    await press(filters());
    await openMore();
    expect(approver().textContent).toContain('Jason Contoh');
    expect(ask).not.toHaveBeenCalled();
    apply();
    expect(applied()).toBe(`${PATH}?approver=${JASON}`);
  });
});
