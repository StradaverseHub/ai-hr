/**
 * Board a32e894e Stage 1 (owner-approved plan) — the Leave types rail WITHOUT category groups, rendered.
 *
 * Board 030d6d8d (r4) grouped this rail by category; a32e894e removes the grouping from the screen (the stored
 * category stays in the database, filled by its trigger). This file pinned 030d6d8d's groups and now pins their
 * replacement, on the real components (components/leave-type-workspace.tsx, components/leave-type-add-dialog.tsx) with
 * the shipping catalogues:
 *
 *  §A one A–Z list of the active types (the server's order, never re-sorted here) — no category headings, no
 *     group toggles — under ONE "+ Add New Leave".
 *  §B the removed (archived) types sit under "Removed leave types (n)" at the foot, closed until opened; a deep link
 *     to a removed type opens it.
 *  §C "+ Add New Leave" opens the pop-up titled "Add New Leave" with the form straight away — no category chooser and
 *     no hidden `category` field; Cancel closes it. After a save the redirect's #type-<id> selects the new type and
 *     closes the pop-up.
 *  §D the phone: the dropdown lists the active types A–Z, then the removed ones in their own <optgroup>, and its
 *     single Add opens the same form.
 *  §E the right-hand panel shows no category.
 *  §F all six locales.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeWorkspace, type LeaveTypeWorkspaceItem } from '../components/leave-type-workspace';
import { AddLeaveTypeCancel } from '../components/leave-type-add-dialog';
import { LEAVE_CATEGORIES, LEAVE_CATEGORY_LABEL_KEYS } from '../lib/leave-category';

/** Off `process.cwd()`: the jsdom project rewrites `import.meta.url` to an http URL. */
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

const CATALOGUES = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const leaveStrings = (loc: Locale) =>
  (CATALOGUES[loc] as unknown as { admin: { leave: Record<string, string> } }).admin.leave;
const EN = leaveStrings('en');
const removedLink = (n: number, loc: Locale = 'en') => leaveStrings(loc).workspaceRemovedLink.replace('{count}', String(n));

/** The server's order: active A–Z, then removed A–Z. */
const ACTIVE = ['Annual Leave', 'Emergency Leave', 'Maternity Leave', 'Sick Leave', 'Study Leave', 'Unpaid Leave'];
const REMOVED = ['Old Exam Leave'];
const idOf = (name: string) => `lt-${name.toLowerCase().replace(/\s+/g, '-')}`;
const row = (name: string, archived: boolean): LeaveTypeWorkspaceItem => ({
  id: idOf(name),
  name,
  code: name.slice(0, 3).toUpperCase(),
  archived,
  color: null,
  icon: null,
});
const ITEMS = [...ACTIVE.map((n) => row(n, false)), ...REMOVED.map((n) => row(n, true))];

/** The page's create form, as far as this component sees it: a form holding the Cancel button, as page.tsx has it. */
const ADD_FORM = (
  <form aria-label="create leave type">
    <input name="code" aria-label="code" />
    <AddLeaveTypeCancel>{EN.cancel}</AddLeaveTypeCancel>
  </form>
);

function mount(loc: Locale = 'en', items: LeaveTypeWorkspaceItem[] = ITEMS, onError?: (e: unknown) => void) {
  return render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={onError ?? (() => {})}>
      <LeaveTypeWorkspace
        items={items}
        panels={Object.fromEntries(items.map((i) => [i.id, <p key={i.id}>{`Configuring ${i.name}`}</p>]))}
        addForm={ADD_FORM}
      />
    </NextIntlClientProvider>,
  );
}

const rail = (loc: Locale = 'en') => screen.getByRole('navigation', { name: leaveStrings(loc).workspaceTypeListLabel });
const activeList = () => screen.getByTestId('leave-type-list');
const rowNames = (el: HTMLElement) =>
  [...el.querySelectorAll('li button')].map((b) => b.querySelector('span.truncate')?.textContent ?? '');
const removedToggle = () => screen.getByTestId('leave-type-removed-toggle');

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/leave-config/types');
});

describe('§A a32e894e · one A–Z list, no category headings, one Add', () => {
  it('lists the active types in the server order with no category groups or headings', () => {
    mount();
    expect(rowNames(activeList())).toEqual(ACTIVE);
    expect(within(rail()).queryAllByRole('group')).toHaveLength(0);
    expect(rail().querySelector('h3')).toBeNull();
    // No category name is drawn anywhere on the rail.
    for (const c of LEAVE_CATEGORIES) expect(within(rail()).queryByText(EN[LEAVE_CATEGORY_LABEL_KEYS[c]])).toBeNull();
    // The selected type is the first one the server sent.
    expect(within(rail()).getByText('Annual Leave').closest('button')).toHaveAttribute('aria-current', 'true');
  });

  it('has exactly one "+ Add New Leave" on the rail, outside any list', () => {
    mount();
    const adds = within(rail()).getAllByRole('button', { name: EN.addNewLeave });
    expect(adds).toHaveLength(1);
    expect(adds[0].closest('ul')).toBeNull();
  });

  it('the A–Z order is the server\'s, kept exactly (the component never re-sorts)', () => {
    const shuffled = [row('Zeta Leave', false), row('Alpha Leave', false)];
    mount('en', shuffled);
    expect(rowNames(activeList())).toEqual(['Zeta Leave', 'Alpha Leave']);
  });
});

describe('§B a32e894e · Removed leave types (n) at the foot', () => {
  it('is closed until opened, counts the removed types and lists them with "removed" in words', async () => {
    const user = userEvent.setup();
    mount();
    expect(removedToggle()).toHaveTextContent(removedLink(1));
    expect(removedToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('leave-type-removed-list')).toBeNull();
    expect(rowNames(activeList())).not.toContain('Old Exam Leave');
    await user.click(removedToggle());
    const list = screen.getByTestId('leave-type-removed-list');
    expect(rowNames(list)).toEqual(REMOVED);
    expect(within(list).getByText(EN.removedBadge)).toBeInTheDocument();
    await user.click(within(list).getByText('Old Exam Leave'));
    expect(screen.getByText('Configuring Old Exam Leave')).toBeInTheDocument();
  });

  it('is not drawn when no type has been removed', () => {
    mount('en', ACTIVE.map((n) => row(n, false)));
    expect(screen.queryByTestId('leave-type-removed-toggle')).toBeNull();
  });

  it('a deep link to a removed type opens the list and selects it', () => {
    mount();
    act(() => {
      window.history.replaceState(null, '', `/admin/leave-config/types#type-${idOf('Old Exam Leave')}`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(removedToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(within(screen.getByTestId('leave-type-removed-list')).getByText('Old Exam Leave').closest('button')).toHaveAttribute(
      'aria-current',
      'true',
    );
  });
});

describe('§C a32e894e · Add New Leave asks for no category', () => {
  it('opens the pop-up titled "Add New Leave" with the form at once, carrying no category; Cancel closes it', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(within(rail()).getByRole('button', { name: EN.addNewLeave }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent(EN.addNewLeaveChooserTitle);
    const form = screen.getByRole('form', { name: 'create leave type' }) as HTMLFormElement;
    expect(form.querySelector('[name="category"]')).toBeNull();
    expect(within(dialog).queryByText(EN.addNewLeaveChooserHint)).toBeNull();
    await user.click(within(form).getByRole('button', { name: EN.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a save lands on the new type: the redirect hash selects it and closes the pop-up', async () => {
    const user = userEvent.setup();
    const { rerender } = mount();
    await user.click(within(rail()).getByRole('button', { name: EN.addNewLeave }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const created = row('Marriage Leave', false);
    const after = [...ITEMS.slice(0, 3), created, ...ITEMS.slice(3)];
    window.history.replaceState(null, '', `/admin/leave-config/types#type-${created.id}`);
    rerender(
      <NextIntlClientProvider locale="en" messages={CATALOGUES.en} onError={() => {}}>
        <LeaveTypeWorkspace
          items={after}
          panels={Object.fromEntries(after.map((i) => [i.id, <p key={i.id}>{`Configuring ${i.name}`}</p>]))}
          addForm={ADD_FORM}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(activeList()).getByText('Marriage Leave').closest('button')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Configuring Marriage Leave')).toBeInTheDocument();
  });

  it('the create form on the page posts no category and no Description, and keeps a new type paid', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    const start = page.indexOf('<form action={createLeaveTypeAction}');
    expect(start).toBeGreaterThan(-1);
    const form = page.slice(start, page.indexOf('</form>', start));
    expect(form.length).toBeGreaterThan(300);
    expect(form).not.toMatch(/name="category"|AddLeaveTypeCategoryField/);
    expect(form).not.toContain('name="description"');
    expect(form).toContain('<input type="hidden" name="paid" value="on" />');
    expect(form).not.toMatch(/type="checkbox"[^>]*name="paid"/);
  });
});

describe('§D a32e894e · the phone', () => {
  it('lists the active types A–Z, then the removed ones in their own <optgroup>', () => {
    mount();
    const select = screen.getByRole('combobox', { name: EN.workspaceTypeListLabel });
    const topLevel = [...select.children].filter((c) => c.tagName === 'OPTION').map((o) => o.textContent);
    expect(topLevel).toEqual(ACTIVE);
    const groups = [...select.querySelectorAll('optgroup')];
    expect(groups.map((g) => g.label)).toEqual([removedLink(1)]);
    expect([...groups[0].querySelectorAll('option')].map((o) => o.textContent)).toEqual([`Old Exam Leave — ${EN.removedBadge}`]);
  });

  it('its single Add opens the same form at once', async () => {
    const user = userEvent.setup();
    mount();
    const phoneAdd = screen.getAllByRole('button', { name: EN.addNewLeave }).find((b) => !rail().contains(b))!;
    await user.click(phoneAdd);
    expect(screen.getByRole('form', { name: 'create leave type' })).toBeInTheDocument();
  });
});

describe('§E the right-hand panel shows no category', () => {
  it('step 1 keeps Icon and Colour theme, and no part of the type panel names or edits a category', () => {
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    const subForms = read('app/admin/leave-config/types/leave-type-sub-forms.tsx');
    const identityStart = tabs.indexOf('function LeaveTypeIdentityForm(');
    expect(identityStart).toBeGreaterThan(-1);
    const identity = tabs.slice(identityStart, tabs.indexOf('\nfunction ', identityStart + 1));
    expect(identity.length).toBeGreaterThan(500);
    expect(identity).toContain('<LeaveIconPicker');
    expect(identity).toContain('<LeaveColourPicker');
    expect(identity).not.toMatch(/categor/i);
    for (const src of [tabs, subForms]) {
      expect(src).not.toContain('leave-category');
      expect(src).not.toMatch(/name="category"|LEAVE_CATEGOR|leaveCategory/);
    }
    const page = read('app/admin/leave-config/types/page.tsx');
    const dataStart = page.indexOf('const data: LeaveTypeTabsData = {');
    expect(dataStart).toBeGreaterThan(-1);
    const data = page.slice(dataStart, page.indexOf('\n              };', dataStart));
    expect(data.length).toBeGreaterThan(200);
    expect(data).not.toMatch(/categor/i);
    // a32e894e — the rail and the dialog no longer import the category list at all.
    expect(read('components/leave-type-workspace.tsx')).not.toContain('lib/leave-category');
    expect(read('components/leave-type-add-dialog.tsx')).not.toContain('lib/leave-category');
  });
});

describe('§F a32e894e · every locale', () => {
  it.each(LOCALES)('%s renders the list, the Add button, the removed link and the pop-up with no unresolved key', async (loc) => {
    const errors: string[] = [];
    const user = userEvent.setup();
    mount(loc, ITEMS, (e) => errors.push(String(e)));
    const L = leaveStrings(loc);
    expect(removedToggle()).toHaveTextContent(removedLink(1, loc));
    await user.click(within(rail(loc)).getByRole('button', { name: L.addNewLeave }));
    expect(within(screen.getByRole('dialog')).getByRole('heading')).toHaveTextContent(L.addNewLeaveChooserTitle);
    for (const key of ['addNewLeaveChooserTitle', 'workspaceRemovedLink', 'removedBadge', 'restore'])
      expect((L[key] ?? '').trim().length, `${loc}.admin.leave.${key}`).toBeGreaterThan(0);
    expect(errors.join('\n')).toBe('');
  });
});
