/** Board 40efe4ea — the client parts of Leave > HR > Application Status: what the filter puts in the address, the names of the
 *  Current approver list, and the panel, whose address is its state. In the real English wording. Fictional people. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
import en from '../messages/en.json';
import { APPROVERS_ENDPOINT, ApplicationStatusDrawer, ApplicationStatusFilter, ViewApplicationLink } from '../components/leave/application-status-client';
import { APPLICATION_STATUSES } from '../lib/leave-application-status';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const PATH = '/leave/application-status';
const RETAIL = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', LOGISTICS = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', STORES = '2b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
  FLEET = '3b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', FARAH = '4b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', JASON = '5b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const EMPTY = { q: '', company: '', department: '', type: '', status: 'waiting', approver: '', appliedFrom: '', appliedTo: '', from: '', to: '' };
const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en);
const intl = (children: React.ReactNode) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}>{children}</NextIntlClientProvider>;
const filter = (values: Partial<typeof EMPTY> = {}, over: Partial<React.ComponentProps<typeof ApplicationStatusFilter>> = {}) => intl(
  <ApplicationStatusFilter path={PATH} values={{ ...EMPTY, ...values }} size={null} approver={null}
    companies={[{ id: RETAIL, name: 'Contoh Retail Sdn Bhd' }, { id: LOGISTICS, name: 'Contoh Logistics Sdn Bhd' }]}
    departments={[{ id: STORES, name: 'Stores', companyId: RETAIL, company: 'Contoh Retail Sdn Bhd' }, { id: FLEET, name: 'Fleet', companyId: LOGISTICS, company: 'Contoh Logistics Sdn Bhd' }]}
    leaveTypes={[{ value: 'annual', label: 'Annual Leave' }]}
    statuses={APPLICATION_STATUSES.map((value) => ({ value, label: value }))}
    roles={[{ value: 'role:hr_admin', label: 'HR', description: 'Any approver of this type' }]} {...over} />,
);
const form = () => screen.getByTestId('application-status-filter') as HTMLFormElement;
const field = (name: string) => form().elements.namedItem(name) as HTMLInputElement;
const picker = (name: string) => within(form()).getByRole('button', { name: new RegExp(`^${name}`) });
const choose = async (name: string, option: RegExp) => {
  await act(async () => void fireEvent.click(picker(name)));
  await act(async () => void fireEvent.mouseDown(await screen.findByRole('option', { name: option })));
};
const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
const answer = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

const ask = vi.fn<typeof fetch>();
beforeEach(() => {
  push.mockClear();
  ask.mockReset().mockResolvedValue(answer({ people: [{ id: FARAH, name: 'Farah Contoh', code: 'FIC-1' }, { id: JASON, name: 'Jason Contoh', code: null }], more: false }));
  vi.stubGlobal('fetch', ask);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the filter', () => {
  it('opens the address of what was chosen, and never an empty field or the status the screen opens on', async () => {
    render(filter());
    apply();
    expect(push).toHaveBeenLastCalledWith(PATH, { scroll: false });
    fireEvent.change(field('q'), { target: { value: 'FIC-1' } });
    fireEvent.change(field('status'), { target: { value: 'in_progress' } });
    fireEvent.change(field('appliedFrom'), { target: { value: '2026-12-01' } });
    await choose('Department', /Stores/);
    apply();
    expect(push).toHaveBeenLastCalledWith(`${PATH}?q=FIC-1&department=${STORES}&status=in_progress&appliedFrom=2026-12-01`, { scroll: false });
    expect(form().textContent).toContain('01-Dec-2026');
  });

  it('is a plain GET form without a script, and keeps the rows per page', () => {
    render(filter({}, { size: '50' }));
    expect([form().getAttribute('method'), form().getAttribute('action'), new FormData(form()).get('size')]).toEqual(['GET', PATH, '50']);
    expect(screen.getByRole('link', { name: 'Clear' }).getAttribute('href')).toBe(`${PATH}?size=50`);
  });

  it('a company offers its own departments, and lets go of a department of another one', async () => {
    render(filter({ department: FLEET }));
    await choose('Company', /Contoh Retail/);
    expect(field('department').value).toBe('');
    await act(async () => void fireEvent.click(picker('Department')));
    const offered = screen.getAllByRole('option').map((o) => o.textContent);
    expect(offered.some((o) => o?.includes('Stores'))).toBe(true);
    expect(offered.some((o) => o?.includes('Fleet'))).toBe(false);
  });

  it('asks for the approvers once, when the list is first used, and offers a kind of approver before the names come', async () => {
    let come!: (r: Response) => void;
    ask.mockReturnValueOnce(new Promise((done) => { come = done; }));
    render(filter());
    expect(ask).not.toHaveBeenCalled();
    act(() => picker('Current approver').focus());
    await act(async () => void fireEvent.click(picker('Current approver')));
    expect(ask).toHaveBeenCalledExactlyOnceWith(APPROVERS_ENDPOINT, { cache: 'no-store' });
    expect(screen.getAllByRole('option').map((o) => o.textContent).join('|')).toMatch(/HR.*Loading names/);
    await act(async () => come(answer({ people: [{ id: FARAH, name: 'Farah Contoh', code: 'FIC-1' }], more: false })));
    await act(async () => void fireEvent.mouseDown(await screen.findByRole('option', { name: /Farah Contoh/ })));
    apply();
    expect(push).toHaveBeenLastCalledWith(`${PATH}?approver=${FARAH}`, { scroll: false });
    act(() => { picker('Current approver').blur(); picker('Current approver').focus(); });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('says so when the names cannot be read, and reads them again on the next try', async () => {
    ask.mockResolvedValueOnce(answer({}, false));
    render(filter());
    act(() => picker('Current approver').focus());
    await act(async () => void fireEvent.click(picker('Current approver')));
    expect(await screen.findByRole('option', { name: /could not be loaded/ })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    act(() => picker('Current approver').focus());
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  });

  it('names the approver the address already holds, before anything is read', () => {
    render(filter({ approver: JASON }, { approver: { value: JASON, label: 'Jason Contoh' } }));
    expect(picker('Current approver').textContent).toContain('Jason Contoh');
    expect(field('approver').value).toBe(JASON);
    expect(ask).not.toHaveBeenCalled();
  });

  it('Clear also empties what was chosen and never applied', async () => {
    render(filter());
    await choose('Company', /Contoh Retail/);
    fireEvent.change(field('q'), { target: { value: 'Nurul' } });
    const clear = screen.getByRole('link', { name: 'Clear' });
    clear.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(clear);
    await waitFor(() => expect([field('q').value, field('company').value]).toEqual(['', '']));
  });
});

describe('the panel', () => {
  const drawer = (requestId: string | null) => intl(
    <>
      <ViewApplicationLink requestId="r1" href={`${PATH}?request=r1`} label="View Details: Nurul Aina">View Details</ViewApplicationLink>
      <ApplicationStatusDrawer requestId={requestId} title="Nurul Aina" context="FIC-100 · Stores" closeHref={`${PATH}?status=approved`} closeLabel="Close details">
        {requestId && <p>The facts</p>}
      </ApplicationStatusDrawer>
    </>,
  );
  it('opens from the address, closes to the list’s own address, and gives the focus back to the row', async () => {
    const page = render(drawer(null));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('application-status-view').getAttribute('href')).toBe(`${PATH}?request=r1`);
    page.rerender(drawer('r1'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/Nurul Aina.*FIC-100 · Stores.*The facts/);
    // Nothing on it but Close.
    expect(within(dialog).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Close details']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close details' }));
    expect(push).toHaveBeenCalledExactlyOnceWith(`${PATH}?status=approved`, { scroll: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('application-status-view')));
  });
});
