/**
 * a3411394 (r281) — THE ARCHIVED LIST, RENDERED. Re-pointed by 030d6d8d (leave type categories).
 *
 * ⚠️ THE REPORT WAS RIGHT AND THE DIAGNOSIS IN IT WAS NOT, which is why this file renders rather than
 * greps. "The archived record is not appearing in the archived list" reads like a query defect, and it is
 * not one: `app/admin/leave-config/types/page.tsx` has always passed `includeArchived: true`, sorted the
 * archived rows last and handed `archived: boolean` down per row, and the workspace has always drawn them
 * with `opacity-60`. The row was on the screen. What did not exist was the LIST — no section, no count, and
 * the word "Archived" nowhere on the page — so with nineteen leave types the only archived one sat below the
 * fold of a scroll panel, marked by nothing but being a little fainter.
 *
 * a3411394 answered with an Active / Archived / All filter. 030d6d8d (r4) groups the rail by category, and the
 * owner's plan removes the filter: archived types are gathered in ONE trailing "Archived" group, folded by
 * default, with its count. What a3411394 fixed must still hold, and this file is where it is held:
 *
 *  §A THE ARCHIVED GROUP IS ON THE SCREEN, at the foot of the rail, named in words and counted, whenever there
 *    is an archived type — folded, so the opening view is the active catalogue (a3411394's default, kept).
 *  §B unfolding it lists every archived type and no active one, in the order the server sent.
 *  §E the word on the row. The dimming stays as a secondary cue; the badge is what a reader can look for.
 *  §F THE TRAP THE PLAN NAMED: the Unarchive button lives INSIDE the type's own panel, so the archived type
 *    has to be selectable for it to be on screen. §J checks the real panel really carries it.
 *  §G THE DEEP LINK. `#type-<id>` is a standing contract (097de541) and every stay-on-save redirect carries
 *    one — including for an archived type. The Archived group must open on it, or the selected row is hidden.
 *  §H THE PHONE: a native <option> can carry neither a badge nor `opacity-60`, so the dropdown's Archived
 *    <optgroup> and the word in the option TEXT are all a phone has.
 *  §I all six locales, because a group heading that paints `MISSING_MESSAGE` is not a heading.
 *
 * The category groups themselves are pinned in test/leave-category-rail.dom.test.tsx.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

// The SHIPPING catalogues, not fixtures: a key missing from one of these six files is exactly the defect
// §I exists to catch.
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeWorkspace, type LeaveTypeWorkspaceItem } from '../components/leave-type-workspace';
import type { LeaveCategory } from '../lib/leave-category';

/** Off `process.cwd()`, not `import.meta.url`: the jsdom project rewrites `import.meta.url` to an http URL,
 *  so the usual `new URL('..', import.meta.url)` resolves to nothing a file read can use. */
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

const CATALOGUES = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
/** `admin.leave` holds nested objects as well as strings (subStep, dayTypeInclusion, …), so the cast goes
 *  through `unknown`: every key this file reads IS a string, and §I asserts that rather than assuming it. */
const leaveStrings = (loc: Locale) =>
  (CATALOGUES[loc] as unknown as { admin: { leave: Record<string, string> } }).admin.leave;
const EN = leaveStrings('en');

/**
 * The fixture mirrors what the SERVER sends: active types by category then A–Z, then archived types A–Z
 * (page.tsx's sort). The component does not re-sort — §K — so the order inside a group is this order.
 */
const ACTIVE: readonly (readonly [string, LeaveCategory])[] = [
  ['Annual Leave', 'statutory'],
  ['Hospitalisation Leave', 'statutory'],
  ['Sick Leave', 'statutory'],
];
const ARCHIVED: readonly (readonly [string, LeaveCategory])[] = [
  ['Replacement Leave', 'operational'],
  ['Study Leave', 'extended'],
];
const ACTIVE_NAMES = ACTIVE.map(([n]) => n);
const ARCHIVED_NAMES = ARCHIVED.map(([n]) => n);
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
const ITEMS: LeaveTypeWorkspaceItem[] = [...ACTIVE.map((r) => row(r, false)), ...ARCHIVED.map((r) => row(r, true))];

/**
 * A stand-in for the server-rendered `<LeaveTypeTabs>` slot: the only property this component has over
 * `panels` is that it mounts the SELECTED id's node, and the archived ones carry the same Unarchive
 * control the real panel does (leave-type-tabs.tsx — asserted for real in §J).
 */
const UNARCHIVE = EN.unarchive;
const panelsFor = (items: LeaveTypeWorkspaceItem[]) =>
  Object.fromEntries(
    items.map((i) => [
      i.id,
      <div key={i.id}>
        <span>{`Configuring ${i.name}`}</span>
        {i.archived ? <button type="button">{UNARCHIVE}</button> : null}
      </div>,
    ]),
  );

function mount(loc: Locale = 'en', items: LeaveTypeWorkspaceItem[] = ITEMS, onError?: (e: unknown) => void) {
  return render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={onError ?? (() => {})}>
      <LeaveTypeWorkspace items={items} panels={panelsFor(items)} addForm={<div>add form</div>} />
    </NextIntlClientProvider>,
  );
}

/** The DESKTOP rail. jsdom applies no CSS, so `md:hidden` hides nothing here and the mobile dropdown is in
 *  the same document — every rail query is scoped to the <nav> for that reason. */
const rail = (loc: Locale = 'en') =>
  screen.getByRole('navigation', { name: leaveStrings(loc).workspaceTypeListLabel });
/** The Archived group's heading toggle: "Archived (n)". */
const archivedHeading = (loc: Locale = 'en') => {
  const L = leaveStrings(loc);
  const group = within(rail(loc)).getByRole('group', { name: L.workspaceArchivedGroup });
  const toggle = group.querySelector<HTMLButtonElement>('h3 > button[aria-expanded]');
  if (!toggle) throw new Error('the Archived group has no heading toggle');
  return toggle;
};
const headingText = (loc: Locale, count: number) =>
  leaveStrings(loc).workspaceGroupHeading.replace('{group}', leaveStrings(loc).workspaceArchivedGroup).replace('{count}', String(count));
const railNames = () =>
  within(rail())
    .getAllByRole('button')
    .map((b) => b.textContent ?? '')
    .filter((txt) => [...ACTIVE_NAMES, ...ARCHIVED_NAMES].some((n) => txt.startsWith(n)))
    .map((txt) => [...ACTIVE_NAMES, ...ARCHIVED_NAMES].find((n) => txt.startsWith(n)) as string);

beforeEach(() => {
  // A hash left behind by §G would silently re-select — and re-open — in every later case.
  window.history.replaceState(null, '', '/admin/leave-config/types');
});

describe('§A a3411394 / 030d6d8d · the Archived group is on the screen, counted and folded', () => {
  it('heads the foot of the rail as "Archived (n)", folded, so the opening view lists the active types only', () => {
    mount();
    const heading = archivedHeading();
    expect(heading).toHaveTextContent(headingText('en', ARCHIVED_NAMES.length));
    expect(heading).toHaveAttribute('aria-expanded', 'false');
    for (const name of ACTIVE_NAMES) expect(within(rail()).getByText(name)).toBeInTheDocument();
    for (const name of ARCHIVED_NAMES) expect(within(rail()).queryByText(name)).toBeNull();
    expect(railNames()).toEqual(ACTIVE_NAMES);
    // It is the LAST group of the rail.
    const groups = within(rail()).getAllByRole('group');
    expect(groups.at(-1)).toHaveAccessibleName(EN.workspaceArchivedGroup);
  });

  it('a catalogue with nothing archived shows no empty Archived group', () => {
    mount('en', ACTIVE.map((r) => row(r, false)));
    expect(within(rail()).queryByRole('group', { name: EN.workspaceArchivedGroup })).toBeNull();
  });
});

describe('§B a3411394 · unfolding Archived lists the archived types — the list the reporter could not find', () => {
  it('lists every archived type, in the order the server sent, under the active ones', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(archivedHeading());
    expect(archivedHeading()).toHaveAttribute('aria-expanded', 'true');
    const group = within(rail()).getByRole('group', { name: EN.workspaceArchivedGroup });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent ?? '')
        .filter((txt) => ARCHIVED_NAMES.some((n) => txt.startsWith(n)))
        .map((txt) => ARCHIVED_NAMES.find((n) => txt.startsWith(n))),
    ).toEqual(ARCHIVED_NAMES);
    expect(railNames()).toEqual([...ACTIVE_NAMES, ...ARCHIVED_NAMES]);
    // …and the group offers no Add: a leave type is added to a category, never to the archive.
    expect(within(group).queryByRole('button', { name: EN.addNewLeave })).toBeNull();
    // Folding it again hides them.
    await user.click(archivedHeading());
    for (const name of ARCHIVED_NAMES) expect(within(rail()).queryByText(name)).toBeNull();
  });
});

describe('§E a3411394 · the row says the word, it does not only look faded', () => {
  it('every archived row carries the badge and no active row does', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(archivedHeading());
    for (const name of ARCHIVED_NAMES) {
      const button = within(rail()).getByText(name).closest('button');
      expect(button).not.toBeNull();
      expect(button as HTMLElement).toHaveTextContent(EN.archivedBadge);
      // The dimming STAYS — it is a useful secondary cue, and removing it was explicitly not the job.
      expect((button as HTMLElement).className).toContain('opacity-60');
    }
    for (const name of ACTIVE_NAMES) {
      const button = within(rail()).getByText(name).closest('button') as HTMLElement;
      expect(button).not.toHaveTextContent(EN.archivedBadge);
      expect(button.className).not.toContain('opacity-60');
    }
  });
});

describe('§F a3411394 · the trap: Unarchive lives inside the panel, so the archived row has to open', () => {
  it('selecting an archived type puts its panel — with Unarchive — on screen', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.queryByRole('button', { name: UNARCHIVE })).toBeNull();
    await user.click(archivedHeading());
    await user.click(within(rail()).getByText(ARCHIVED_NAMES[1]));
    expect(screen.getByText(`Configuring ${ARCHIVED_NAMES[1]}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: UNARCHIVE })).toBeInTheDocument();
    expect(within(rail()).getByText(ARCHIVED_NAMES[1]).closest('button')).toHaveAttribute('aria-current', 'true');
  });

  it('once unarchived, the type is listed under the category it was created in again', () => {
    const { rerender } = mount();
    // The server's next render after Unarchive: the same row, archived false, its category unchanged.
    const after = ITEMS.map((i) => (i.name === ARCHIVED_NAMES[1] ? { ...i, archived: false } : i));
    rerender(
      <NextIntlClientProvider locale="en" messages={CATALOGUES.en} onError={() => {}}>
        <LeaveTypeWorkspace items={after} panels={panelsFor(after)} addForm={<div>add form</div>} />
      </NextIntlClientProvider>,
    );
    const extended = within(rail()).getByRole('group', { name: EN.leaveCategoryExtended });
    expect(within(extended).getByText(ARCHIVED_NAMES[1])).toBeInTheDocument();
    expect(archivedHeading()).toHaveTextContent(headingText('en', ARCHIVED_NAMES.length - 1));
  });
});

describe('§G a3411394 · a #type-<id> deep link to an ARCHIVED type lands on a visible row', () => {
  it('opens the Archived group so the selected row is in the rail beside its panel', () => {
    window.history.replaceState(null, '', `/admin/leave-config/types#type-${idOf(ARCHIVED_NAMES[1])}`);
    mount();
    expect(archivedHeading()).toHaveAttribute('aria-expanded', 'true');
    expect(within(rail()).getByText(ARCHIVED_NAMES[1]).closest('button')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: UNARCHIVE })).toBeInTheDocument();
  });

  it('a deep link to an ACTIVE type leaves the Archived group folded', () => {
    window.history.replaceState(null, '', `/admin/leave-config/types#type-${idOf(ACTIVE_NAMES[2])}`);
    mount();
    expect(archivedHeading()).toHaveAttribute('aria-expanded', 'false');
    expect(within(rail()).getByText(ACTIVE_NAMES[2]).closest('button')).toHaveAttribute('aria-current', 'true');
  });
});

describe('§H a3411394 · the phone: the dropdown has an Archived group, and the option says the word', () => {
  it('lists the archived types under their own <optgroup>, each marked in its TEXT', async () => {
    const user = userEvent.setup();
    mount();
    const select = screen.getByRole('combobox', { name: EN.workspaceTypeListLabel }) as HTMLSelectElement;
    const archived = [...select.querySelectorAll('optgroup')].find((g) => g.label === EN.workspaceArchivedGroup);
    expect(archived).toBeDefined();
    expect([...archived!.querySelectorAll('option')].map((o) => o.textContent)).toEqual(
      ARCHIVED_NAMES.map((n) => `${n} — ${EN.archivedBadge}`),
    );
    // It is the LAST group of the dropdown, as in the rail.
    expect([...select.querySelectorAll('optgroup')].at(-1)).toBe(archived);
    // Choosing one opens its panel, Unarchive included.
    await user.selectOptions(select, idOf(ARCHIVED_NAMES[0]));
    expect(screen.getByText(`Configuring ${ARCHIVED_NAMES[0]}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: UNARCHIVE })).toBeInTheDocument();
  });
});

describe('§I a3411394 · every locale can read the Archived group', () => {
  it.each(LOCALES)('%s renders the heading, its count and the badge with no unresolved key', async (loc) => {
    const errors: string[] = [];
    const user = userEvent.setup();
    mount(loc, ITEMS, (e) => errors.push(String(e)));
    const L = leaveStrings(loc);
    expect(L.workspaceArchivedGroup.trim().length).toBeGreaterThan(0);
    expect(archivedHeading(loc)).toHaveTextContent(headingText(loc, ARCHIVED_NAMES.length));
    await user.click(archivedHeading(loc));
    expect(within(rail(loc)).getByText(ARCHIVED_NAMES[0]).closest('button')).toHaveTextContent(L.archivedBadge);
    expect(errors.join('\n')).toBe('');
  });
});

describe('§J/§K a3411394 · the two facts a render cannot reach', () => {
  it('§J the REAL panel carries Unarchive, so §F is not a claim about the fixture', () => {
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    expect(tabs).toContain("t('unarchive')");
    expect(tabs).toContain('name="archived" value="false"');
  });

  it('§K no re-sort: the server decides the order, and the page still sends archived types', () => {
    const workspace = read('components/leave-type-workspace.tsx');
    // The server's ordering stays the SINGLE ordering (the component's own header says so).
    expect(workspace).not.toMatch(/\.sort\(/);
    // The groups and their counts come off the one `items` array the page sends.
    expect(workspace).toMatch(/items: LeaveTypeWorkspaceItem\[\];/);
    expect(workspace).toContain("const [folded, setFolded] = useState<ReadonlySet<RailGroup>>(() => new Set<RailGroup>(['archived']));");
    const page = read('app/admin/leave-config/types/page.tsx');
    expect(page).toContain('archived: !!lt.archivedAt');
    expect(page).toContain('includeArchived: true');
  });
});
