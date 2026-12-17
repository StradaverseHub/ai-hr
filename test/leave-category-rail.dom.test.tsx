/**
 * Board 030d6d8d (r4) — the Leave types rail grouped by category, rendered.
 *
 * The plan's promises about the left panel and the Add New Leave pop-up, pinned on the real components
 * (components/leave-type-workspace.tsx, components/leave-type-add-dialog.tsx) with the shipping catalogues:
 *
 *  §A four groups in the fixed order — Statutory, Operational, Special / Event-Based, Extended — all expanded when
 *     the screen opens, each headed by its name and its count of active types, each listing its types in the order
 *     the server sent. A category with no type yet is still listed, with (0) and its Add button. No Active /
 *     Archived / All filter and no single top Add button remain.
 *  §B a heading folds and unfolds its own group, and only its own.
 *  §C each group's "+ Add New Leave" opens the pop-up titled "Add New Leave - <category>", whose form carries that
 *     category in its hidden `category` field; Cancel closes it. After a save the redirect's #type-<id> selects the
 *     new type in its group and closes the pop-up.
 *  §D the phone: the dropdown has one <optgroup> per category with types (then Archived), and its single Add asks
 *     which category first; the form, with the hidden field, appears only once one is chosen.
 *  §E the right-hand panel shows no category: step 1 keeps Icon and Colour theme and has no category control.
 *  §F all six locales.
 *
 * The Archived group's own findability (a3411394) is pinned in test/r281-archived-filter.dom.test.tsx.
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
import { AddLeaveTypeCancel, AddLeaveTypeCategoryField } from '../components/leave-type-add-dialog';
import { LEAVE_CATEGORIES, LEAVE_CATEGORY_LABEL_KEYS, type LeaveCategory } from '../lib/leave-category';

/** Off `process.cwd()`: the jsdom project rewrites `import.meta.url` to an http URL. */
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

const CATALOGUES = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const leaveStrings = (loc: Locale) =>
  (CATALOGUES[loc] as unknown as { admin: { leave: Record<string, string> } }).admin.leave;
const EN = leaveStrings('en');
const label = (c: LeaveCategory, loc: Locale = 'en') => leaveStrings(loc)[LEAVE_CATEGORY_LABEL_KEYS[c]];
const heading = (groupName: string, count: number, loc: Locale = 'en') =>
  leaveStrings(loc).workspaceGroupHeading.replace('{group}', groupName).replace('{count}', String(count));

/** The server's order: active by category then A–Z, then archived. Special / Event-Based has no type. */
const ACTIVE: readonly (readonly [string, LeaveCategory])[] = [
  ['Annual Leave', 'statutory'],
  ['Maternity Leave', 'statutory'],
  ['Sick Leave', 'statutory'],
  ['Emergency Leave', 'operational'],
  ['Unpaid Leave', 'operational'],
  ['Study Leave', 'extended'],
];
const ARCHIVED: readonly (readonly [string, LeaveCategory])[] = [['Old Exam Leave', 'special_event']];
const idOf = (name: string) => `lt-${name.toLowerCase().replace(/\s+/g, '-')}`;
const row = ([name, category]: readonly [string, LeaveCategory], archived: boolean): LeaveTypeWorkspaceItem => ({
  id: idOf(name),
  name,
  code: name.slice(0, 3).toUpperCase(),
  archived,
  category,
  color: null,
  icon: null,
});
const ITEMS = [...ACTIVE.map((r) => row(r, false)), ...ARCHIVED.map((r) => row(r, true))];
const namesIn = (c: LeaveCategory) => ACTIVE.filter(([, cat]) => cat === c).map(([n]) => n);

/** The page's create form, as far as this component sees it: a form holding the hidden category field and the
 *  Cancel button, exactly where page.tsx puts them. */
const ADD_FORM = (
  <form aria-label="create leave type">
    <AddLeaveTypeCategoryField />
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
const group = (name: string, loc: Locale = 'en') => within(rail(loc)).getByRole('group', { name });
const toggleOf = (g: HTMLElement) => {
  const t = g.querySelector<HTMLButtonElement>('h3 > button[aria-expanded]');
  if (!t) throw new Error('group without a heading toggle');
  return t;
};
const rowNames = (g: HTMLElement) =>
  [...g.querySelectorAll('li button')].map((b) => b.querySelector('span.truncate')?.textContent ?? '');
const hiddenCategory = () =>
  (screen.getByRole('form', { name: 'create leave type' }) as HTMLFormElement).querySelector<HTMLInputElement>(
    'input[type="hidden"][name="category"]',
  )?.value;

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/leave-config/types');
});

describe('§A 030d6d8d · four category groups, in order, expanded, counted', () => {
  it('lists the four categories in the fixed order, then Archived, each heading counting its active types', () => {
    mount();
    const groups = within(rail()).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      ...LEAVE_CATEGORIES.map((c) => label(c)),
      EN.workspaceArchivedGroup,
    ]);
    for (const c of LEAVE_CATEGORIES) {
      const g = group(label(c));
      expect(toggleOf(g)).toHaveTextContent(heading(label(c), namesIn(c).length));
      expect(toggleOf(g)).toHaveAttribute('aria-expanded', 'true');
      // The rows, in the server's order.
      expect(rowNames(g)).toEqual(namesIn(c));
      // Every category ends with its own Add New Leave — the empty one too.
      const buttons = within(g).getAllByRole('button');
      expect(buttons.at(-1)).toHaveTextContent(EN.addNewLeave);
    }
    // The empty category says (0) rather than disappearing.
    expect(toggleOf(group(label('special_event')))).toHaveTextContent(heading(label('special_event'), 0));
    // The selected type is the first one the server sent.
    expect(within(rail()).getByText('Annual Leave').closest('button')).toHaveAttribute('aria-current', 'true');
  });

  it('has no Active / Archived / All filter and no single Add button above or below the groups', () => {
    mount();
    expect(within(rail()).queryByRole('button', { pressed: true })).toBeNull();
    expect(within(rail()).queryByRole('button', { pressed: false })).toBeNull();
    // Exactly one Add New Leave per category, all inside the groups.
    const adds = within(rail()).getAllByRole('button', { name: EN.addNewLeave });
    expect(adds).toHaveLength(LEAVE_CATEGORIES.length);
    for (const add of adds) expect(add.closest('[role="group"]')).not.toBeNull();
    // The retired filter's strings are gone from the catalogue, so nothing can draw them.
    for (const key of ['workspaceFilterLabel', 'workspaceFilterActive', 'workspaceFilterAll', 'addType', 'addTypeDialogTitle'])
      expect(EN[key], key).toBeUndefined();
  });
});

describe('§B 030d6d8d · a heading folds and unfolds its own group', () => {
  it('folding Statutory hides its rows and its Add, and leaves the other groups open', async () => {
    const user = userEvent.setup();
    mount();
    const statutory = group(label('statutory'));
    await user.click(toggleOf(statutory));
    expect(toggleOf(statutory)).toHaveAttribute('aria-expanded', 'false');
    expect(rowNames(statutory)).toEqual([]);
    expect(within(statutory).queryByRole('button', { name: EN.addNewLeave })).toBeNull();
    // The heading and its count stay, so the folded group still says what it holds.
    expect(toggleOf(statutory)).toHaveTextContent(heading(label('statutory'), namesIn('statutory').length));
    expect(rowNames(group(label('operational')))).toEqual(namesIn('operational'));
    await user.click(toggleOf(statutory));
    expect(rowNames(statutory)).toEqual(namesIn('statutory'));
  });
});

describe('§C 030d6d8d · each group adds into its own category', () => {
  it.each(LEAVE_CATEGORIES)('%s: its Add New Leave opens the titled pop-up, carrying the category', async (c) => {
    const user = userEvent.setup();
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(within(group(label(c))).getByRole('button', { name: EN.addNewLeave }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent(
      EN.addNewLeaveDialogTitle.replace('{category}', label(c)),
    );
    expect(hiddenCategory()).toBe(c);
    // The form's own Cancel (the footer one, not the ✕) closes without saving.
    await user.click(within(screen.getByRole('form', { name: 'create leave type' })).getByRole('button', { name: EN.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a save lands on the new type: the redirect hash selects it in its group and closes the pop-up', async () => {
    const user = userEvent.setup();
    const { rerender } = mount();
    await user.click(within(group(label('special_event'))).getByRole('button', { name: EN.addNewLeave }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // The server's next render: the created type, in the category it was created from, and the #type-<id> anchor.
    const created = row(['Marriage Leave', 'special_event'], false);
    const after = [...ITEMS.slice(0, ACTIVE.length), created, ...ITEMS.slice(ACTIVE.length)];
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
    const special = group(label('special_event'));
    expect(rowNames(special)).toEqual(['Marriage Leave']);
    expect(within(special).getByText('Marriage Leave').closest('button')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Configuring Marriage Leave')).toBeInTheDocument();
  });

  it('a deep link into a folded category unfolds it', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(toggleOf(group(label('extended'))));
    expect(rowNames(group(label('extended')))).toEqual([]);
    act(() => {
      window.history.replaceState(null, '', `/admin/leave-config/types#type-${idOf('Study Leave')}`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(toggleOf(group(label('extended')))).toHaveAttribute('aria-expanded', 'true');
    expect(within(rail()).getByText('Study Leave').closest('button')).toHaveAttribute('aria-current', 'true');
  });
});

describe('§D 030d6d8d · the phone', () => {
  it('groups the dropdown by category with <optgroup>, then Archived', () => {
    mount();
    const select = screen.getByRole('combobox', { name: EN.workspaceTypeListLabel });
    const groups = [...select.querySelectorAll('optgroup')];
    // Only categories that have a type; the empty Special / Event-Based has nothing to choose.
    expect(groups.map((g) => g.label)).toEqual([
      label('statutory'),
      label('operational'),
      label('extended'),
      EN.workspaceArchivedGroup,
    ]);
    for (const c of ['statutory', 'operational', 'extended'] as const) {
      const g = groups.find((x) => x.label === label(c))!;
      expect([...g.querySelectorAll('option')].map((o) => o.textContent)).toEqual(namesIn(c));
    }
  });

  it('its single Add asks for the category first, and only then shows the form carrying it', async () => {
    const user = userEvent.setup();
    mount();
    // The phone's button is the one outside the rail.
    const phoneAdd = screen
      .getAllByRole('button', { name: EN.addNewLeave })
      .find((b) => !rail().contains(b))!;
    await user.click(phoneAdd);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent(EN.addNewLeaveChooserTitle);
    expect(within(dialog).getByText(EN.addNewLeaveChooserHint)).toBeInTheDocument();
    // No form until a category is chosen, so nothing can post without one.
    expect(screen.queryByRole('form', { name: 'create leave type' })).toBeNull();
    const chooser = within(dialog).getByRole('group', { name: EN.addNewLeaveChooserTitle });
    expect(within(chooser).getAllByRole('button').map((b) => b.textContent)).toEqual(LEAVE_CATEGORIES.map((c) => label(c)));
    await user.click(within(chooser).getByRole('button', { name: label('operational') }));
    expect(within(dialog).getByRole('heading')).toHaveTextContent(
      EN.addNewLeaveDialogTitle.replace('{category}', label('operational')),
    );
    expect(hiddenCategory()).toBe('operational');
  });
});

describe('§E 030d6d8d · the right-hand panel shows no category', () => {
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
    // The page hands the panels no category: the per-type data object never names it.
    const page = read('app/admin/leave-config/types/page.tsx');
    const dataStart = page.indexOf('const data: LeaveTypeTabsData = {');
    expect(dataStart).toBeGreaterThan(-1);
    const data = page.slice(dataStart, page.indexOf('\n              };', dataStart));
    expect(data.length).toBeGreaterThan(200);
    expect(data).not.toMatch(/categor/i);
  });
});

describe('§F 030d6d8d · every locale', () => {
  it.each(LOCALES)('%s renders the four headings, the Add buttons and the pop-up title with no unresolved key', async (loc) => {
    const errors: string[] = [];
    const user = userEvent.setup();
    mount(loc, ITEMS, (e) => errors.push(String(e)));
    const L = leaveStrings(loc);
    for (const c of LEAVE_CATEGORIES) {
      expect(label(c, loc).trim().length, `${loc} ${c}`).toBeGreaterThan(0);
      expect(toggleOf(group(label(c, loc), loc))).toHaveTextContent(heading(label(c, loc), namesIn(c).length, loc));
    }
    // Four different names in every locale: one word for two categories would merge two groups on screen.
    expect(new Set(LEAVE_CATEGORIES.map((c) => label(c, loc))).size).toBe(4);
    await user.click(within(group(label('extended', loc), loc)).getByRole('button', { name: L.addNewLeave }));
    expect(within(screen.getByRole('dialog')).getByRole('heading')).toHaveTextContent(
      L.addNewLeaveDialogTitle.replace('{category}', label('extended', loc)),
    );
    for (const key of ['addNewLeaveChooserTitle', 'addNewLeaveChooserHint', 'workspaceArchivedGroup'])
      expect((L[key] ?? '').trim().length, `${loc}.admin.leave.${key}`).toBeGreaterThan(0);
    expect(errors.join('\n')).toBe('');
  });
});
