/** Board 40efe4ea — the panel of Leave > HR > Application Status, whose address is its state. In the real English wording.
 *  Fictional people. The filters are test/leave-application-status-filters-46df174c.dom.test.tsx. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
import en from '../messages/en.json';
import { ApplicationStatusDrawer, ViewApplicationLink } from '../components/leave/application-status-client';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const PATH = '/leave/application-status';
const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en);
const intl = (children: React.ReactNode) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages as never}>{children}</NextIntlClientProvider>;
beforeEach(() => { push.mockClear(); });
afterEach(cleanup);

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
