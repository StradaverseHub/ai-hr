/**
 * 5bd47b9c stage 1 (owner-approved plan) — the leave type screen's frame, rendered.
 *
 *   · the rail's search filters types by name or code (case- and accent-insensitive); removed types that match are
 *     listed while searching; "no match" says so; clearing the box brings everything back, the removed list closed
 *     again (a32e894e: the rail is one A–Z list, no category groups);
 *   · a type whose tabs hold unsaved changes carries a dot in the rail;
 *   · choosing another type while the open one holds unsaved changes asks "Leave without saving?": Stay keeps the
 *     type and its edits, Leave opens the other type; with nothing unsaved there is no question;
 *   · a link off the page asks the same question; closing or reloading gets the browser's own warning;
 *   · strings in all six catalogues.
 *
 * The step markers and the Discard confirmation are pinned on the real tabs in
 * test/3ac01b97-leave-type-tab-save-bar.dom.test.tsx. Fictional data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeWorkspace, type LeaveTypeWorkspaceItem } from '../components/leave-type-workspace';
import { useReportLeaveTypeUnsaved } from '../components/leave-type-unsaved';
import { foldForSearch, matchesLeaveTypeSearch } from '../lib/leave-type-search';

const CATALOGUES = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const L = (loc: Locale) => (CATALOGUES[loc] as unknown as { admin: { leave: Record<string, string> } }).admin.leave;
const EN = L('en');

const item = (id: string, name: string, code: string, archived = false): LeaveTypeWorkspaceItem => ({
  id,
  name,
  code,
  archived,
  color: null,
  icon: null,
});
const ITEMS: LeaveTypeWorkspaceItem[] = [
  item('al', 'Annual Leave', 'AL'),
  item('sl', 'Sick Leave', 'SL'),
  item('el', 'Emergency Leave', 'EL'),
  item('ct', 'Cutí Khas', 'CK'),
  item('st', 'Study Leave', 'STUDY'),
  item('old', 'Old Exam Leave', 'OEX', true),
];

/** A stand-in for a type's tabs: one field whose edit is reported as one unsaved card, as LeaveTypeTabs reports. */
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
const search = () => within(rail()).getByTestId('leave-type-search') as HTMLInputElement;
const shownNames = () =>
  [...rail().querySelectorAll('li button')].map((b) => b.querySelector('span.truncate')?.textContent ?? '');
/** a32e894e — whether the removed types' list is drawn (its toggle stays while a removed type matches). */
const removedShown = () => within(rail()).queryByTestId('leave-type-removed-list') !== null;
const rowOf = (name: string) => within(rail()).getByText(name).closest('button') as HTMLButtonElement;

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/leave-config/types');
});
afterEach(() => cleanup());

describe('5bd47b9c · the search rule', () => {
  it('matches name or code, ignoring case and accents; blank matches everything', () => {
    expect(matchesLeaveTypeSearch({ name: 'Annual Leave', code: 'AL' }, 'annual')).toBe(true);
    expect(matchesLeaveTypeSearch({ name: 'Annual Leave', code: 'AL' }, 'al')).toBe(true);
    expect(matchesLeaveTypeSearch({ name: 'Study Leave', code: 'STUDY' }, 'stu')).toBe(true);
    expect(matchesLeaveTypeSearch({ name: 'Cutí Khas', code: 'CK' }, 'cuti')).toBe(true);
    expect(matchesLeaveTypeSearch({ name: 'Sick Leave', code: 'SL' }, 'maternity')).toBe(false);
    expect(matchesLeaveTypeSearch({ name: 'Sick Leave', code: 'SL' }, '   ')).toBe(true);
    expect(foldForSearch('  ÉCOLE ')).toBe('ecole');
  });
});

describe('5bd47b9c · the rail search', () => {
  it('filters by name, and clearing brings back the list with the removed types closed as they were', async () => {
    const user = userEvent.setup();
    mount();
    expect(shownNames()).not.toContain('Old Exam Leave'); // the removed list starts closed
    await user.type(search(), 'sick');
    expect(shownNames()).toEqual(['Sick Leave']);
    expect(within(rail()).queryByTestId('leave-type-removed-toggle')).toBeNull(); // no removed type matches
    await user.clear(search());
    expect(removedShown()).toBe(false);
    expect(shownNames()).not.toContain('Old Exam Leave'); // still closed after the search
    expect(shownNames()).toContain('Annual Leave');
  });

  it('filters by code, and finds removed types while searching', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(search(), 'oex');
    expect(shownNames()).toEqual(['Old Exam Leave']);
    expect(removedShown()).toBe(true);
  });

  it('is accent-insensitive', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(search(), 'cuti');
    expect(shownNames()).toEqual(['Cutí Khas']);
  });

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(search(), 'zzz-no-such-leave');
    expect(shownNames()).toEqual([]);
    expect(within(rail()).getByRole('status')).toHaveTextContent(EN.workspaceSearchNoMatch);
  });
});

describe('5bd47b9c · unsaved changes and switching type', () => {
  it('marks the type with unsaved changes with a dot, and only that type', async () => {
    const user = userEvent.setup();
    mount();
    expect(within(rail()).queryAllByTestId('leave-type-unsaved-dot')).toHaveLength(0);
    await user.type(screen.getByLabelText('field of Annual Leave'), 'x');
    const dots = within(rail()).getAllByTestId('leave-type-unsaved-dot');
    expect(dots).toHaveLength(1);
    expect(rowOf('Annual Leave').contains(dots[0])).toBe(true);
  });

  it('switches at once when nothing is unsaved', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(rowOf('Sick Leave'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('Configuring Sick Leave')).toBeTruthy();
  });

  it('asks "Leave without saving?"; Stay keeps the type and its edits', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByLabelText('field of Annual Leave'), 'kept');
    await user.click(rowOf('Sick Leave'));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(EN.workspaceLeaveUnsavedTitle)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: EN.workspaceLeaveUnsavedStay }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect((screen.getByLabelText('field of Annual Leave') as HTMLInputElement).value).toBe('kept');
    expect(rowOf('Annual Leave')).toHaveAttribute('aria-current', 'true');
  });

  it('Leave opens the other type, and its edits are gone with the dot', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByLabelText('field of Annual Leave'), 'dropped');
    await user.click(rowOf('Sick Leave'));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: EN.workspaceLeaveUnsavedLeave }));
    expect(screen.getByText('Configuring Sick Leave')).toBeTruthy();
    expect(rowOf('Sick Leave')).toHaveAttribute('aria-current', 'true');
    expect(within(rail()).queryAllByTestId('leave-type-unsaved-dot')).toHaveLength(0);
  });

  it('a link off the page asks first, and the browser warns on close only while something is unsaved', async () => {
    const user = userEvent.setup();
    mount();
    const link = document.createElement('a');
    link.href = '/admin/leave-config/entitlement-tables';
    link.textContent = 'elsewhere';
    document.body.appendChild(link);
    try {
      const unload = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(unload(), 'nothing unsaved: no warning').toBe(false);
      await user.type(screen.getByLabelText('field of Annual Leave'), 'x');
      expect(unload(), 'unsaved: the browser warns').toBe(true);
      act(() => {
        fireEvent.click(link);
      });
      const dialog = await screen.findByRole('alertdialog');
      expect(within(dialog).getByText(EN.workspaceLeaveUnsavedDescription)).toBeTruthy();
      await user.click(within(dialog).getByRole('button', { name: EN.workspaceLeaveUnsavedStay }));
      expect((screen.getByLabelText('field of Annual Leave') as HTMLInputElement).value).toBe('x');
    } finally {
      link.remove();
    }
  });
});

describe('5bd47b9c · all six catalogues', () => {
  const KEYS = [
    'workspaceSearchLabel',
    'workspaceSearchPlaceholder',
    'workspaceSearchNoMatch',
    'workspaceUnsavedDot',
    'workspaceLeaveUnsavedTitle',
    'workspaceLeaveUnsavedDescription',
    'workspaceLeaveUnsavedLeave',
    'workspaceLeaveUnsavedStay',
    'bannerShowDetails',
    'bannerHideDetails',
    'followUpJobsBanner',
  ];
  it.each(LOCALES)('%s carries every new string and the rail renders without a missing message', (loc) => {
    for (const key of KEYS) expect(L(loc)[key]?.trim(), `${loc} admin.leave.${key}`).toBeTruthy();
    const errors: unknown[] = [];
    mount(loc, (e) => errors.push(e));
    expect(screen.getByPlaceholderText(L(loc).workspaceSearchPlaceholder)).toBeTruthy();
    expect(errors).toEqual([]);
  });
});
