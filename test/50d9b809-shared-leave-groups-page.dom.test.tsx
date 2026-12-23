/**
 * 50d9b809, 0fad018e — SHARED LEAVE GROUPS, THE LIST PAGE, RENDERED.
 *
 * 50d9b809 moved the group editor from a pop-up to a page of its own, with Create, Edit and the list on one screen.
 * 0fad018e split that screen: this page is the list only, and a group is created and edited on a full page beside it
 * (test/0fad018e-shared-group-form.dom.test.tsx). This file renders the list island and looks:
 *
 *  §A every group's name, shared allowance, number of leave types, maximum per application ("No limit" when there is
 *     none) and where employees see it, and no form or dialog;
 *  §B the arrow opens a row's leave types (an archived one marked) and its description;
 *  §C a column heading sorts and turns round, the search asks the server once typing pauses, and Previous / Next appear
 *     only when there is more than one page;
 *  §D Delete asks first; a refusal takes the question's place with nothing left to confirm; a deletion says so;
 *  §E the composition the component cannot see: the page, its guard and its actions, and the Entitlements screen, which
 *     no longer renders any of it;
 *  §F all six locales render the page's own words rather than message keys.
 *
 * No database: what the server answers is in test/0fad018e-shared-leave-group-service.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveSharedGroupConfig, type SharedGroupListPage } from '../components/leave-shared-group-config';
import type { DeleteSharedGroupResult } from '../app/admin/leave-config/shared-groups/actions';
import type { SharedGroupsView } from '../app/admin/leave-config/shared-groups/navigation';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const root = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** Fictional groups and leave types: names are examples only. */
const PAGE: SharedGroupListPage = {
  rows: [
    {
      id: 'g-family',
      name: 'Family Care',
      description: null,
      totalLimitDays: 7.5,
      maxDaysPerApplication: null,
      essPlacement: 'hidden',
      leaveTypes: [
        { name: 'Child Sick Leave', archived: false },
        { name: 'Parent Care Leave', archived: true },
      ],
    },
    {
      id: 'g-special',
      name: 'Special Leave',
      description: 'Combined leave used for approved special circumstances.',
      totalLimitDays: 10,
      maxDaysPerApplication: 3,
      essPlacement: 'primary',
      leaveTypes: [
        { name: 'Compassionate Leave', archived: false },
        { name: 'Marriage Leave', archived: false },
        { name: 'Paternity Leave', archived: false },
      ],
    },
  ],
  total: 2,
  from: 1,
  hasPrevious: false,
  hasNext: false,
};
const VIEW: SharedGroupsView = { search: '', sort: 'name', descending: false };
const LIST = '/admin/leave-config/shared-groups';

type Options = { locale?: Locale; page?: SharedGroupListPage; view?: SharedGroupsView; savedName?: string | null };
function mount({ locale = 'en', page = PAGE, view = VIEW, savedName = null }: Options = {}) {
  const removeAction = vi.fn<(fd: FormData) => Promise<DeleteSharedGroupResult>>();
  const node = (over: Options = {}) => (
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
      <LeaveSharedGroupConfig page={over.page ?? page} view={over.view ?? view} savedName={over.savedName ?? savedName} removeAction={removeAction} />
    </NextIntlClientProvider>
  );
  const shown = render(node());
  return { removeAction, rerender: (over: Options) => shown.rerender(node(over)) };
}

const g = en.admin.leave.sharedGroup;
const rows = () => screen.getAllByTestId('shared-group-row');
const rowFor = (name: string) => rows().find((r) => within(r).queryByText(name) !== null)!;
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent);

beforeEach(() => {
  Object.values(router).forEach((fn) => fn.mockReset());
  window.history.replaceState(null, '', LIST);
});

describe('§A — the groups, and nothing to fill in', () => {
  it('shows each group with its allowance, number of leave types, maximum and employee display', () => {
    mount();
    const list = screen.getByTestId('shared-group-list');
    expect(within(list).getAllByRole('columnheader').map((h) => h.textContent?.replace(/[▲▼↕]/, '').trim())).toEqual([
      '', g.column.name, g.column.allowance, g.column.types, g.column.maximum, g.column.display, g.column.actions,
    ]);
    expect(rows()).toHaveLength(2);
    expect(cells(rowFor('Special Leave')).slice(1, 6)).toEqual(['Special Leave', '10', '3', '3', g.placementOption.primary]);
    // No maximum is said in words, not shown as an empty cell or a 0.
    expect(cells(rowFor('Family Care')).slice(1, 6)).toEqual(['Family Care', '7.5', '2', g.maxPerApplicationBlank, g.placementOption.hidden]);
    expect(screen.getByTestId('shared-group-count')).toHaveTextContent('2 groups');
    expect(screen.getByTestId('shared-group-range')).toHaveTextContent('1 to 2 of 2');

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // The list creates and edits nothing itself: the only box is the search.
    expect(document.querySelectorAll('input, select, textarea')).toHaveLength(1);
    expect(within(rowFor('Special Leave')).getByRole('link', { name: 'Edit Special Leave' })).toHaveAttribute('href', `${LIST}/g-special/edit`);
  });

  it('says so when there are no groups, and when a search finds none', () => {
    const none = { rows: [], total: 0, from: 0, hasPrevious: false, hasNext: false };
    const { rerender } = mount({ page: none });
    expect(screen.getByText(g.empty)).toBeInTheDocument();
    expect(screen.queryAllByTestId('shared-group-row')).toHaveLength(0);
    rerender({ view: { ...VIEW, search: 'nothing' } });
    expect(screen.queryByText(g.empty)).toBeNull();
    expect(screen.getByText(en.common.noSearchResults)).toBeInTheDocument();
  });

  it('says which group was saved', () => {
    mount({ savedName: 'Special Leave' });
    expect(screen.getByTestId('shared-group-status')).toHaveTextContent('Special Leave was saved.');
  });
});

describe('§B — the arrow opens a row', () => {
  it('shows the leave types and the description, and closes again', async () => {
    const user = userEvent.setup();
    mount();
    const arrow = within(rowFor('Special Leave')).getByRole('button', { name: g.rowToggle.replace('{name}', 'Special Leave') });
    const details = document.getElementById(arrow.getAttribute('aria-controls')!)!;
    expect(arrow).toHaveAttribute('aria-expanded', 'false');
    expect(details.hidden).toBe(true);

    await user.click(arrow);
    expect(arrow).toHaveAttribute('aria-expanded', 'true');
    expect(details.hidden).toBe(false);
    expect(within(details).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Compassionate Leave', 'Marriage Leave', 'Paternity Leave']);
    expect(within(details).getByText('Combined leave used for approved special circumstances.')).toBeInTheDocument();

    await user.click(arrow);
    expect(details.hidden).toBe(true);
  });

  it('marks a leave type that was archived after it joined', async () => {
    const user = userEvent.setup();
    mount();
    const arrow = within(rowFor('Family Care')).getByRole('button', { name: g.rowToggle.replace('{name}', 'Family Care') });
    await user.click(arrow);
    const details = document.getElementById(arrow.getAttribute('aria-controls')!)!;
    expect(within(details).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Child Sick Leave', `Parent Care Leave${g.inactive}`]);
  });
});

describe('§C — search, sort and pages are asked of the server', () => {
  it('a heading sorts by its column and turns the sorted one round, keeping the search', () => {
    mount({ view: { search: 'leave', sort: 'name', descending: false } });
    const heading = (label: string) => screen.getAllByRole('columnheader').find((h) => h.textContent?.includes(label))!;
    expect(heading(g.column.name)).toHaveAttribute('aria-sort', 'ascending');
    expect(heading(g.column.maximum)).toHaveAttribute('aria-sort', 'none');
    const query = (label: string) => Object.fromEntries(new URL(within(heading(label)).getByRole('link').getAttribute('href')!, 'http://x').searchParams);
    expect(query(g.column.name)).toEqual({ q: 'leave', dir: 'desc' });
    expect(query(g.column.maximum)).toEqual({ q: 'leave', sort: 'maximum' });
  });

  it('searches once typing pauses, and at once on Enter', () => {
    vi.useFakeTimers();
    try {
      mount();
      const box = screen.getByRole('searchbox', { name: g.searchPlaceholder });
      fireEvent.change(box, { target: { value: 'mar' } });
      fireEvent.change(box, { target: { value: 'marriage ' } });
      expect(router.replace).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(1000); });
      expect(router.replace.mock.calls).toEqual([[`${LIST}?q=marriage`, { scroll: false }]]);
      // What was typed stays in the box while the list catches up.
      expect(box).toHaveValue('marriage ');

      fireEvent.change(box, { target: { value: 'special' } });
      fireEvent.submit(box.closest('form')!);
      expect(router.replace).toHaveBeenLastCalledWith(`${LIST}?q=special`, { scroll: false });
      act(() => { vi.advanceTimersByTime(1000); });
      expect(router.replace).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers pages only when there is more than one', () => {
    const { rerender } = mount();
    expect(screen.queryByText(g.next)).toBeNull();
    rerender({ page: { ...PAGE, total: 45, from: 21, hasPrevious: true, hasNext: true } });
    expect(screen.getByTestId('shared-group-range')).toHaveTextContent('21 to 22 of 45');
    expect(screen.getByRole('link', { name: g.previous })).toHaveAttribute('href', `${LIST}?before=g-family`);
    expect(screen.getByRole('link', { name: g.next })).toHaveAttribute('href', `${LIST}?after=g-special`);
    rerender({ page: { ...PAGE, total: 45, from: 44, hasPrevious: true, hasNext: false } });
    // The step that leads nowhere keeps its place, as text.
    expect(screen.queryByRole('link', { name: g.next })).toBeNull();
    expect(screen.getByText(g.next)).toBeInTheDocument();
  });
});

describe('§D — Delete', () => {
  const ask = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(within(rowFor('Special Leave')).getByRole('button', { name: 'Delete Special Leave' }));
    return screen.findByRole('alertdialog');
  };

  it('asks first, and Cancel deletes nothing', async () => {
    const user = userEvent.setup();
    const { removeAction } = mount();
    const dialog = await ask(user);
    expect(within(dialog).getByText(g.deleteConfirmTitle.replace('{name}', 'Special Leave'))).toBeInTheDocument();
    expect(within(dialog).getByText(g.deleteConfirmDescription)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: g.cancel }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(removeAction).not.toHaveBeenCalled();
  });

  it('a refusal says how many applications count, and leaves nothing to confirm', async () => {
    const user = userEvent.setup();
    const { removeAction } = mount();
    const reason = '14 pending or approved leave applications count towards this group.';
    removeAction.mockResolvedValue({ ok: false, message: reason });
    const dialog = await ask(user);
    await user.click(within(dialog).getByRole('button', { name: g.deleteConfirm }));
    expect(await within(dialog).findByText(reason)).toBeInTheDocument();
    expect(removeAction.mock.calls[0][0].get('id')).toBe('g-special');
    expect(within(dialog).getByText(g.deleteRefusedTitle.replace('{name}', 'Special Leave'))).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: g.deleteConfirm })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: g.close }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('a request that fails says so', async () => {
    const user = userEvent.setup();
    const { removeAction } = mount();
    removeAction.mockRejectedValue(new Error('offline'));
    const dialog = await ask(user);
    await user.click(within(dialog).getByRole('button', { name: g.deleteConfirm }));
    expect(await within(dialog).findByText(g.deleteFailed)).toBeInTheDocument();
  });

  it('a deletion says so and draws the page again without the app frame', async () => {
    const user = userEvent.setup();
    const { removeAction, rerender } = mount();
    removeAction.mockResolvedValue({ ok: true, name: 'Special Leave' });
    const dialog = await ask(user);
    await user.click(within(dialog).getByRole('button', { name: g.deleteConfirm }));
    await waitFor(() => expect(screen.getByTestId('shared-group-status')).toHaveTextContent('Special Leave was deleted.'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
    // Said until the list is searched, sorted or paged again.
    rerender({ view: { ...VIEW, sort: 'types' } });
    expect(screen.queryByTestId('shared-group-status')).toBeNull();
  });
});

describe('§E — the page lists the groups; Entitlements does not', () => {
  it('the Shared Leave Groups page is guarded, reads one page of groups and links to Create', () => {
    const page = stripComments(read('app/admin/leave-config/shared-groups/page.tsx'));
    expect(page).toContain('await requireAdmin()');
    expect(page).toContain("leaveConfigPageHeader('sharedGroups')");
    expect(page).toContain('<LeaveConfigMap current="sharedGroups" />');
    expect(page).toContain('<ErrorBanner message={params.error} />');
    expect(page).toContain('<LeaveSharedGroupConfig');
    expect(page).toContain('leaveSharedGroupsPage(s,');
    expect(page).toContain('href={newSharedGroupHref}');
    expect(page).toContain('removeAction={deleteLeaveSharedGroupAction}');
  });

  it('the actions check the administrator first, and never draw the app frame again', () => {
    const actions = stripComments(read('app/admin/leave-config/shared-groups/actions.ts'));
    const bodies = actions.split('export async function ').slice(1);
    expect(bodies.map((body) => body.slice(0, body.indexOf('(')))).toEqual(['saveLeaveSharedGroupAction', 'deleteLeaveSharedGroupAction']);
    for (const body of bodies) expect(body.slice(body.indexOf('{\n') + 2).trimStart().startsWith('const s = await requireAdmin();')).toBe(true);
    expect(actions).not.toMatch(/revalidate|redirect\(|refresh\(/);
    // The three redirecting actions are gone from the shared file, so there is one way to save a group.
    expect(read('app/admin/actions.ts')).not.toContain('SharedGroup');
    expect(read('app/admin/_redirects.ts')).not.toContain('SHARED_GROUPS');
  });

  it('the Entitlements screen no longer renders the editor, its trigger or its data', () => {
    const types = stripComments(read('app/admin/leave-config/types/page.tsx'));
    expect(types).not.toContain('LeaveSharedGroupConfig');
    expect(types).not.toContain('listLeaveSharedGroups');
    expect(types).not.toContain('SharedGroupAction');
  });

});

describe('§F — every locale renders the page\'s own words', () => {
  it.each(Object.keys(CATALOGUES) as Locale[])('%s', async (locale) => {
    const user = userEvent.setup();
    mount({ locale, savedName: 'Family Care' });
    const sg = CATALOGUES[locale].admin.leave.sharedGroup;
    expect(screen.getByTestId('shared-group-status')).toHaveTextContent(sg.saved.replace('{name}', 'Family Care'));
    expect(screen.getByRole('searchbox', { name: sg.searchPlaceholder })).toBeInTheDocument();
    for (const label of Object.values(sg.column)) expect(screen.getAllByText((_, el) => el?.textContent?.includes(label) ?? false).length).toBeGreaterThan(0);
    await user.click(within(rowFor('Family Care')).getByRole('button', { name: sg.deleteLabel.replace('{name}', 'Family Care') }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(sg.deleteConfirmDescription)).toBeInTheDocument();
    // No raw message key anywhere on the screen.
    expect(document.body.textContent).not.toMatch(/admin\.leave\.sharedGroup|sharedGroup\.\w+/);
  });
});
