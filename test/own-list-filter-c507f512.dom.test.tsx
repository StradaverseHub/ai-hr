/** c507f512 — the filter row and the sort choice of Approval Status and Replacement Credit Request: the address they
 *  open, what they keep, and that nothing on the row moves or disappears while it is filled in. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import { OwnListFilter, OwnListSort, filterFormQuery, type OwnListFilterField } from '../components/leave/own-list-filter';

const STATUSES = [{ value: 'all', label: 'All (4)' }, { value: '', label: 'Pending (0)' }, { value: 'approved', label: 'Approved (2)' }, { value: 'rejected', label: 'Rejected (1)' }];
const fields = (over: Partial<Record<'from' | 'to' | 'status', string>> = {}): OwnListFilterField[] => [
  { kind: 'date', name: 'hFrom', label: 'From Date', value: over.from ?? null },
  { kind: 'date', name: 'hTo', label: 'To Date', value: over.to ?? null },
  { kind: 'select', name: 'hStatus', label: 'Status', value: over.status ?? '', options: STATUSES },
];
const filter = (over: Parameters<typeof fields>[0] = {}, hidden: [string, string][] = [['leaveYear', '2025']]) => (
  <OwnListFilter action="/leave" fields={fields(over)} hidden={hidden} clearHref="/leave?leaveYear=2025" applyLabel="Apply Filter" clearLabel="Clear Filter" testId="f" />
);
const form = () => screen.getByTestId('f') as HTMLFormElement;
const input = (name: string) => form().elements.namedItem(name) as HTMLInputElement;

beforeEach(() => push.mockClear());
afterEach(cleanup);

describe('the filter row', () => {
  it('opens the address of what was chosen, with the page’s own state, and never an empty field', () => {
    render(filter());
    fireEvent.change(input('hFrom'), { target: { value: '2026-01-30' } });
    fireEvent.change(input('hStatus'), { target: { value: 'approved' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Filter' }));
    expect(push).toHaveBeenCalledExactlyOnceWith('/leave?leaveYear=2025&hFrom=2026-01-30&hStatus=approved', { scroll: false });
  });

  it('with nothing chosen and nothing to keep, opens the bare address', () => {
    render(filter({}, []));
    fireEvent.submit(form());
    expect(push).toHaveBeenCalledExactlyOnceWith('/leave', { scroll: false });
  });

  it('works as a plain form too: GET, to the same address, with the same names', () => {
    render(filter());
    expect(form().getAttribute('method')).toBe('GET');
    expect(form().getAttribute('action')).toBe('/leave');
    expect(new FormData(form()).get('leaveYear')).toBe('2025');
  });

  it('shows the count beside every status, a zero included, and starts on the one the address names', () => {
    render(filter({ status: 'rejected' }));
    expect(within(form()).getAllByRole('option').map((o) => o.textContent)).toEqual(['All (4)', 'Pending (0)', 'Approved (2)', 'Rejected (1)']);
    expect(input('hStatus').value).toBe('rejected');
  });

  it('shows dates as DD-MMM-YYYY and sends them as they were', () => {
    render(filter({ from: '2026-01-30' }));
    expect(form().textContent).toContain('30-Jan-2026');
    expect(input('hFrom').value).toBe('2026-01-30');
  });

  it('Clear opens the opening view, and empties a date typed but never applied', async () => {
    render(filter());
    fireEvent.change(input('hTo'), { target: { value: '2026-02-01' } });
    const clear = screen.getByRole('link', { name: 'Clear Filter' });
    expect(clear.getAttribute('href')).toBe('/leave?leaveYear=2025');
    clear.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(clear);
    await waitFor(() => expect(input('hTo').value).toBe(''));
  });

  it('starts again from the address when it changes', () => {
    const view = render(filter({ from: '2026-01-30', status: 'approved' }));
    view.rerender(filter());
    expect(input('hFrom').value).toBe('');
    expect(input('hStatus').value).toBe('');
  });

  it('holds still: every field has the same fixed width, whatever is in it, and none comes or goes', () => {
    render(filter());
    const labels = () => [...form().querySelectorAll('label')].map((l) => l.className);
    const before = labels();
    expect(new Set(before)).toEqual(new Set(['block w-full sm:w-52']));
    fireEvent.change(input('hFrom'), { target: { value: '2026-01-30' } });
    fireEvent.change(input('hStatus'), { target: { value: 'all' } });
    expect(labels()).toEqual(before);
    expect(within(form()).getByRole('button', { name: 'Apply Filter' })).toBeTruthy();
    expect(within(form()).getByRole('link', { name: 'Clear Filter' })).toBeTruthy();
  });
});

describe('the two buttons (2af612d5)', () => {
  it('are both outlined and look the same: the filled button of the screen is another one', () => {
    render(filter());
    const [apply, clear] = [screen.getByRole('button', { name: 'Apply Filter' }), screen.getByRole('link', { name: 'Clear Filter' })];
    expect(apply.className).toBe(clear.className);
    for (const el of [apply, clear]) expect(el.className.split(' ')).toEqual(expect.arrayContaining(['border', 'border-input']));
    expect(form().querySelectorAll('.bg-primary')).toHaveLength(0);
  });

  it('say Apply Filter and Clear Filter on both screens, in the same words in every language', () => {
    expect([en.leaveCreditHistory.filters.apply, en.leaveCreditHistory.filters.clear]).toEqual(['Apply Filter', 'Clear Filter']);
    for (const [locale, m] of Object.entries({ en, ms, ta, th, vi: viMessages, zh })) {
      const { apply, clear } = m.leaveCreditHistory.filters;
      expect([m.leave.applications.apply, m.leave.applications.clear], locale).toEqual([apply, clear]);
      if (locale !== 'en') for (const words of [apply, clear]) expect(['Apply Filter', 'Clear Filter'], locale).not.toContain(words);
    }
  });
});

describe('the sort choice', () => {
  it('opens the chosen order’s address', () => {
    render(<OwnListSort label="Sort" value="latest" testId="s" options={[{ value: 'latest', label: 'Latest first', href: '/leave' }, { value: 'oldest', label: 'Oldest first', href: '/leave?hSort=oldest' }]} />);
    const select = screen.getByTestId('s') as HTMLSelectElement;
    expect(select.value).toBe('latest');
    fireEvent.change(select, { target: { value: 'oldest' } });
    expect(push).toHaveBeenCalledExactlyOnceWith('/leave?hSort=oldest', { scroll: false });
  });
});

it('filterFormQuery keeps order and repeats, and drops blanks and files', () => {
  expect(filterFormQuery([['a', '1'], ['b', ''], ['c', '  '], ['a', '2'], ['f', new File([], 'x')]])).toBe('a=1&a=2');
});
