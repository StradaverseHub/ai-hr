/**
 * Board 29246f3d (revision 2, Point 1) — one number box and a unit choice, on the same absolute-set form.
 * What matters is what leaves the form: both counts, every time, with the count that is not on screen exactly as stored.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReplacementCreditExpiryField } from '../components/leave/replacement-credit-expiry-field';

const labels = { unit: 'Unit', unitDays: 'Days', unitMonths: 'Months', days: 'Number of days', months: 'Number of months' };
type Stored = { unit: 'days' | 'months'; days: number; months: number };
const stored: Stored = { unit: 'days', days: 90, months: 3 };
const form = (value: Stored, action?: (fd: FormData) => Promise<void>) => (
  <form action={action} data-testid="form">
    <ReplacementCreditExpiryField {...value} labels={labels} />
    <button type="submit">Save</button>
  </form>
);
const count = () => screen.getByTestId<HTMLInputElement>('leave-credit-expiry-count');
const unit = () => screen.getByTestId<HTMLSelectElement>('leave-credit-expiry-unit');
const posted = () => Object.fromEntries(new FormData(screen.getByTestId<HTMLFormElement>('form')));
afterEach(cleanup);

describe('one box, named by its unit', () => {
  it('shows one number box, first, with the label and range of the chosen unit', () => {
    render(form(stored));
    expect(screen.getAllByRole('spinbutton')).toHaveLength(1);
    expect(screen.getByLabelText('Number of days')).toBe(count());
    expect([count().value, count().min, count().max]).toEqual(['90', '1', '730']);
    expect(count().compareDocumentPosition(unit()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(unit(), { target: { value: 'months' } });
    expect(screen.getAllByRole('spinbutton')).toHaveLength(1);
    expect(screen.getByLabelText('Number of months')).toBe(count());
    expect([count().value, count().min, count().max]).toEqual(['3', '1', '24']);
  });

  it('posts both counts whichever unit is in use, the hidden one as stored', () => {
    render(form(stored));
    expect(posted()).toEqual({ expiryUnit: 'days', expiryDays: '90', expiryMonths: '3' });
    fireEvent.change(count(), { target: { value: '60' } });
    expect(posted()).toEqual({ expiryUnit: 'days', expiryDays: '60', expiryMonths: '3' });
    fireEvent.change(unit(), { target: { value: 'months' } });
    // Saving Months must not carry a day count nobody saved: the stored one goes back unchanged.
    expect(posted()).toEqual({ expiryUnit: 'months', expiryDays: '90', expiryMonths: '3' });
    fireEvent.change(count(), { target: { value: '6' } });
    expect(posted()).toEqual({ expiryUnit: 'months', expiryDays: '90', expiryMonths: '6' });
    // Switching back shows what was typed before; nothing on screen is lost either.
    fireEvent.change(unit(), { target: { value: 'days' } });
    expect(posted()).toEqual({ expiryUnit: 'days', expiryDays: '60', expiryMonths: '3' });
  });
});

describe('after a save', () => {
  it('a refused save returns to the stored unit, count and name together, as the rest of the form does', async () => {
    const action = vi.fn(async () => undefined);
    render(form(stored, action));
    fireEvent.change(unit(), { target: { value: 'months' } });
    fireEvent.change(count(), { target: { value: '6' } });
    await act(async () => { fireEvent.click(screen.getByText('Save')); });
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    // React has reset the form. Without the native listener the select would read Days over a box still named expiryMonths.
    await waitFor(() => expect(unit().value).toBe('days'));
    expect(screen.getByLabelText('Number of days')).toBe(count());
    expect(posted()).toEqual({ expiryUnit: 'days', expiryDays: '90', expiryMonths: '3' });
  });

  it('an accepted save shows and posts the values now stored', async () => {
    function Page() {
      const [value, setValue] = React.useState(stored);
      return form(value, async (fd) => {
        setValue({ unit: fd.get('expiryUnit') as 'days' | 'months', days: Number(fd.get('expiryDays')), months: Number(fd.get('expiryMonths')) });
      });
    }
    render(<Page />);
    fireEvent.change(unit(), { target: { value: 'months' } });
    fireEvent.change(count(), { target: { value: '6' } });
    await act(async () => { fireEvent.click(screen.getByText('Save')); });
    await waitFor(() => expect(count().value).toBe('6'));
    expect(unit().value).toBe('months');
    expect(posted()).toEqual({ expiryUnit: 'months', expiryDays: '90', expiryMonths: '6' });
  });
});
