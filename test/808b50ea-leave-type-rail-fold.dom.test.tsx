/**
 * 808b50ea (owner-approved plan) — the leave type list folds away, rendered.
 *
 *   · the button beside the search folds the list to a narrow strip naming the selected leave type; the strip, or its
 *     button, opens the list again; both buttons say what they do and which element they control;
 *   · the choice is remembered in this browser (localStorage), so it survives a reload (a fresh mount);
 *   · once open again, search, selection and Add New Leave work as before, and choosing another type while the open one
 *     holds unsaved changes still asks "Leave without saving?";
 *   · the phone's drop-down is unchanged (it is not part of the fold);
 *   · strings in all six catalogues.
 *
 * Fictional data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeWorkspace, RAIL_FOLDED_KEY, type LeaveTypeWorkspaceItem } from '../components/leave-type-workspace';
import { useReportLeaveTypeUnsaved } from '../components/leave-type-unsaved';

const CATALOGUES = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const L = (loc: Locale) => (CATALOGUES[loc] as unknown as { admin: { leave: Record<string, string> } }).admin.leave;
const EN = L('en');

const item = (id: string, name: string, code: string, category: LeaveTypeWorkspaceItem['category']): LeaveTypeWorkspaceItem => ({
  id,
  name,
  code,
  archived: false,
  category,
  color: null,
  icon: null,
});
const ITEMS: LeaveTypeWorkspaceItem[] = [
  item('al', 'Annual Leave (fictional)', 'AL_FIC', 'statutory'),
  item('sl', 'Sick Leave (fictional)', 'SL_FIC', 'statutory'),
  item('st', 'Study Leave (fictional)', 'STUDY_FIC', 'extended'),
];

function FakePanel({ id, name }: { id: string; name: string }) {
  const [value, setValue] = useState('');
  useReportLeaveTypeUnsaved(id, value === '' ? 0 : 1);
  return (
    <label>
      {`Configuring ${name}`}
      <input aria-label={`field of ${name}`} value={value} onChange={(e) => setValue(e.target.value)} />
    </label>
  );
}

function mount(loc: Locale = 'en', onError?: (e: unknown) => void) {
  return render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={onError ?? (() => {})}>
      <LeaveTypeWorkspace
        items={ITEMS}
        panels={Object.fromEntries(ITEMS.map((i) => [i.id, <FakePanel key={i.id} id={i.id} name={i.name} />]))}
        addForm={<form aria-label="create leave type" />}
      />
    </NextIntlClientProvider>,
  );
}

const rail = () => screen.getByRole('navigation', { name: EN.workspaceTypeListLabel });
const toggle = () => within(rail()).getByTestId('leave-type-rail-toggle');

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/leave-config/types');
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('808b50ea · the rail folds to a strip and opens again', () => {
  it('folds to a strip naming the selected type, and the strip opens it again', async () => {
    const user = userEvent.setup();
    mount();
    expect(within(rail()).getByTestId('leave-type-search')).toBeTruthy();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().getAttribute('aria-controls')).toBe(rail().id);
    expect(toggle().getAttribute('aria-label')).toBe(EN.workspaceRailCollapse);
    await user.click(toggle());
    // Folded: no search, no rows; the strip names the selected (first) type; the panel is still the selected type's.
    expect(screen.getByTestId('leave-type-rail-folded')).toBe(rail());
    expect(within(rail()).queryByTestId('leave-type-search')).toBeNull();
    expect(rail().querySelectorAll('li').length).toBe(0);
    expect(screen.getByTestId('leave-type-rail-strip').textContent).toBe('Annual Leave (fictional)');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().getAttribute('aria-label')).toBe(EN.workspaceRailExpand);
    expect(screen.getByText('Configuring Annual Leave (fictional)')).toBeTruthy();
    await user.click(screen.getByTestId('leave-type-rail-strip'));
    expect(within(rail()).getByTestId('leave-type-search')).toBeTruthy();
    expect(screen.queryByTestId('leave-type-rail-folded')).toBeNull();
  });

  it('the strip’s button opens it too', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(toggle());
    await user.click(toggle());
    expect(within(rail()).getByTestId('leave-type-search')).toBeTruthy();
  });

  it('remembers the choice in this browser, so a reload opens folded (and open again once reopened)', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.click(toggle());
    expect(window.localStorage.getItem(RAIL_FOLDED_KEY)).toBe('1');
    first.unmount();
    mount();
    expect(screen.getByTestId('leave-type-rail-folded')).toBeTruthy();
    await user.click(toggle());
    expect(window.localStorage.getItem(RAIL_FOLDED_KEY)).toBe('0');
    cleanup();
    mount();
    expect(screen.queryByTestId('leave-type-rail-folded')).toBeNull();
  });
});

describe('808b50ea · after opening again, the list works as before', () => {
  it('search, selection and Add New Leave work', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(toggle());
    await user.click(toggle());
    await user.type(within(rail()).getByTestId('leave-type-search'), 'study');
    const rows = [...rail().querySelectorAll('li button')].map((b) => b.textContent);
    expect(rows).toEqual(['Study Leave (fictional)']);
    await user.click(within(rail()).getByText('Study Leave (fictional)'));
    expect(screen.getByText('Configuring Study Leave (fictional)')).toBeTruthy();
    expect(window.location.hash).toBe('#type-st');
    await user.clear(within(rail()).getByTestId('leave-type-search'));
    await user.click(within(rail()).getAllByRole('button', { name: EN.addNewLeave })[0]);
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('choosing another type with unsaved changes still asks "Leave without saving?"', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByLabelText('field of Annual Leave (fictional)'), 'x');
    await user.click(toggle());
    await user.click(toggle());
    await user.click(within(rail()).getByText('Sick Leave (fictional)'));
    expect(await screen.findByText(EN.workspaceLeaveUnsavedTitle)).toBeTruthy();
    expect(screen.getByText('Configuring Annual Leave (fictional)')).toBeTruthy();
  });

  it('the phone drop-down is not part of the fold: it still lists every type while the rail is folded', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(toggle());
    const select = screen.getByRole('combobox', { name: EN.workspaceTypeListLabel }) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['al', 'sl', 'st']);
  });
});

describe('808b50ea · the fold’s labels ship in all six catalogues', () => {
  it.each(LOCALES)('%s', (loc) => {
    const errors: unknown[] = [];
    mount(loc, (e) => errors.push(e));
    for (const key of ['workspaceRailCollapse', 'workspaceRailExpand']) {
      expect(L(loc)[key]?.trim(), `${loc} · ${key}`).toBeTruthy();
    }
    expect(errors).toEqual([]);
  });
});
