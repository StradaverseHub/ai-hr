/**
 * Leave Type configuration workspace (feedback c979aa8b): the Entitlements tab's stacked collapsible
 * leave-type rows became a two-pane workspace —
 *   - an INTERNAL LEFT PANEL listing every leave type (colour dot / icon + name, selected one highlighted
 *     via aria-current + the sidebar's accent pattern) with the Add Leave button at the bottom, collapsing
 *     to a dropdown on mobile;
 *   - a RIGHT workspace showing the SELECTED type's configuration as a horizontal STEP FLOW (1 General
 *     Setting … 4 Custom Settings after b8fcae73 dropped the Eligibility step — see
 *     leave-type-config-active-section.test.ts for the active-step treatment), one section visible at a
 *     time, switched client-side (no reload, no nested tabs).
 *
 * Deep-links keep working: the Leave Types tab's Edit links (#type-<id>, feedback 097de541) and the
 * stay-on-save redirect's anchor (app/admin/actions.ts) select the targeted type in the workspace.
 *
 * 8cc268c4 (Add Leave Type pop-up): the Add Leave button no longer swaps the right pane to the create form
 * (the old ADD-sentinel selection) — it opens a Radix Dialog over the current view, whose body is the same
 * server-rendered create form. Save's redirect carries #type-<new id> so the workspace selects the new type and
 * closes the dialog; Cancel closes without saving.
 *
 * 030d6d8d (leave type categories): the rail is grouped by category, each group with its own "+ Add New Leave",
 * and the pop-up moved to components/leave-type-add-dialog.tsx, titled "Add New Leave - <category>". Its
 * behaviour is pinned in test/leave-category-rail.dom.test.tsx; this file keeps the c979aa8b / 8cc268c4 /
 * 1bd9a911 source contracts, re-pointed where the code moved.
 *
 * Static source guard (repo convention for this DOM-runner-less feature area; see
 * leave-type-config-categories.test.ts). Browser verification covers the interactive behaviour.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const workspaceSrc = readFileSync(resolve(here, '../components/leave-type-workspace.tsx'), 'utf8');
const dialogSrc = readFileSync(resolve(here, '../components/leave-type-add-dialog.tsx'), 'utf8');
/**
 * a6fe37fc ROUND 5 (cutover) — RE-POINTED, NOT DELETED. `components/leave-type-panel.tsx` (3,367 lines)
 * was DELETED with the page that mounted it: the four steps and six sub-steps it carried are the FIVE
 * TABS of `/admin/leave-config/types` (IA §2), which is what this whole item was raised about. The panel
 * became three files, so what this guard scans is their concatenation — the property it pins is about the
 * leave TYPE screen, not about one filename, and pinning it to a file that no longer exists would have
 * taken the guard out rather than moved it.
 */
const LEAVE_TYPE_SCREEN = [
  'app/admin/leave-config/types/page.tsx',
  'app/admin/leave-config/types/leave-type-tabs.tsx',
  'app/admin/leave-config/types/leave-type-sub-forms.tsx',
];
const panelSrc = LEAVE_TYPE_SCREEN.map((f) => readFileSync(resolve(here, '..', f), 'utf8')).join('\n');
const pageSrc = readFileSync(resolve(here, '../app/admin/leave-config/types/page.tsx'), 'utf8');
const actionsSrc = readFileSync(resolve(here, '../app/admin/actions.ts'), 'utf8');

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;

describe('c979aa8b · entitlements page renders the two-pane workspace', () => {
  it('the page mounts LeaveTypeWorkspace and feeds it the type list, the per-type panels and the add form', () => {
    // 8cc268c4: the page also imports AddLeaveTypeCancel for the dialog form's footer; 030d6d8d: from the dialog's
    // own file, with the hidden category field.
    expect(pageSrc).toMatch(/import \{ LeaveTypeWorkspace \} from '@\/components\/leave-type-workspace'/);
    expect(pageSrc).toMatch(/import \{ AddLeaveTypeCancel, AddLeaveTypeCategoryField \} from '@\/components\/leave-type-add-dialog'/);
    expect(pageSrc).toContain('<LeaveTypeWorkspace');
    // Left-panel list entries carry the visual config (colour dot / icon) alongside identity.
    for (const field of ['color: lt.color ?? null', 'icon: lt.icon ?? null', 'archived: !!lt.archivedAt', 'category: categoryOf(lt)']) {
      expect(pageSrc).toContain(field);
    }
    // The panels slot map: every type's LeaveTypePanel, server actions bound as before.
    expect(pageSrc).toContain('panels={Object.fromEntries(');
    // a6fe37fc Round 5 — the slot's contents are `<LeaveTypeTabs>` now (`components/leave-type-panel.tsx`
    // was deleted with the old page). c979aa8b's property is the SHAPE, which is unchanged: the page
    // composes one server-rendered panel per type, server actions bound server-side, and hands the map to
    // the workspace — the left rail knowing nothing about actions is what makes it a client component.
    expect(pageSrc).toContain('<LeaveTypeTabs');
    // The Add Leave form is the EXISTING create form (a9c5870a's markup — its own layout tests still slice
    // it from this page), passed through untouched as the workspace's addForm slot.
    const addFormIdx = pageSrc.indexOf('addForm={');
    expect(addFormIdx).toBeGreaterThan(-1);
    expect(pageSrc.indexOf('action={createLeaveTypeAction}', addFormIdx)).toBeGreaterThan(addFormIdx);
  });
});

describe('c979aa8b · internal left panel: list + highlight + Add Leave + mobile dropdown', () => {
  it('marks the selected type with aria-current and the accent highlight (sidebar pattern)', () => {
    expect(workspaceSrc).toMatch(/aria-current=\{active \? 'true' : undefined\}/);
    expect(workspaceSrc).toContain('bg-accent');
  });

  it('defaults to the first type and offers Add New Leave at the foot of every category group', () => {
    expect(workspaceSrc).toContain("useState<string>(items[0]?.id ?? '')");
    // 8cc268c4: an Add button opens the dialog instead of swapping the right pane. 030d6d8d: one per category
    // group, opening the dialog for that category.
    expect(workspaceSrc).toMatch(/onClick=\{\(\) => openAdd\(addTo\)\}/);
  });

  it('collapses to a dropdown on mobile (the chosen small-screen treatment)', () => {
    // The <select> lives in the md:hidden block; the list nav is hidden until md.
    expect(workspaceSrc).toMatch(/md:hidden[\s\S]*?<select/);
    expect(workspaceSrc).toMatch(/hidden w-56[^"]*md:flex/);
  });
});

describe('8cc268c4 · Add New Leave opens the pop-up (no right-pane swap)', () => {
  it('replaces the ADD sentinel swap with a Radix Dialog wrapping the addForm slot', () => {
    expect(dialogSrc).toContain("import * as Dialog from '@radix-ui/react-dialog'");
    // Controlled open state so EVERY trigger (each category group's + the phone's beside the dropdown) shares one
    // dialog, and the post-save hash effect can dismiss it.
    expect(workspaceSrc).toContain('const [addOpen, setAddOpen] = useState(false)');
    expect(dialogSrc).toMatch(/<Dialog\.Root open=\{open\} onOpenChange=\{onOpenChange\}>/);
    expect(workspaceSrc).toMatch(/<LeaveTypeAddDialog\s+open=\{addOpen\}\s+onOpenChange=\{setAddOpen\}/);
    // Title (030d6d8d: it names the category) + the untouched server-rendered form as the dialog body.
    expect(dialogSrc).toMatch(/<Dialog\.Title[^>]*>\s*\{category \? t\('addNewLeaveDialogTitle', \{ category: label\(category\) \}\)/);
    expect(dialogSrc).toMatch(/<div className="mt-4">\{form\}<\/div>/);
    expect(workspaceSrc).toContain('form={addForm}');
    // The sentinel path is GONE: no ADD constant, no conditional right-pane swap — the right workspace
    // always renders the selected type's panel.
    expect(workspaceSrc.includes("const ADD")).toBe(false);
    expect(workspaceSrc.includes('selected === ADD')).toBe(false);
    // …and the mobile dropdown lists ONLY types (its old Add option became the adjacent trigger button).
    expect(workspaceSrc).not.toMatch(/<option value=\{ADD\}/);
  });

  it('desktop and mobile both trigger the one dialog', () => {
    // 030d6d8d: each group's button names its category; the phone's names none, so the dialog asks first.
    expect(workspaceSrc.match(/onClick=\{\(\) => openAdd\(addTo\)\}/g) ?? []).toHaveLength(1);
    expect(workspaceSrc.match(/onClick=\{\(\) => openAdd\(null\)\}/g) ?? []).toHaveLength(1);
    expect(workspaceSrc).toMatch(/const openAdd = \(category: LeaveCategory \| null\) => \{\s*setAddCategory\(category\);\s*setAddOpen\(true\);/);
  });

  it('offers Cancel: the ✕ close plus the exported AddLeaveTypeCancel the form footer mounts', () => {
    // The dialog exports the Dialog.Close wrapper so the SERVER-rendered form can carry the standard
    // bottom-right Cancel/Save footer (Radix context resolves because the slot mounts inside the dialog).
    expect(dialogSrc).toMatch(/export function AddLeaveTypeCancel/);
    expect(dialogSrc).toMatch(/AddLeaveTypeCancel[\s\S]*?<Dialog\.Close asChild>/);
    // The page's create form ends with Cancel then Save, bottom-right.
    const formStart = pageSrc.indexOf('action={createLeaveTypeAction}');
    const formEnd = pageSrc.indexOf('</form>', formStart);
    const form = pageSrc.slice(formStart, formEnd);
    const footerIdx = form.indexOf('flex justify-end gap-2');
    expect(footerIdx).toBeGreaterThan(-1);
    const cancelIdx = form.indexOf('<AddLeaveTypeCancel>', footerIdx);
    const saveIdx = form.indexOf('btnPrimary', footerIdx);
    expect(cancelIdx).toBeGreaterThan(footerIdx);
    expect(saveIdx).toBeGreaterThan(cancelIdx);
  });

  it('save continues into the new type\'s set-up; the workspace still selects a type named by #type-<id>', () => {
    // createLeaveTypeAction captures the created row and (16282297 phase B) continues into that type's three-step
    // set-up, whose Complete lands back on the workspace carrying the 097de541 deep-link anchor…
    const actionIdx = actionsSrc.indexOf('export async function createLeaveTypeAction');
    expect(actionIdx).toBeGreaterThan(-1);
    const actionSlice = actionsSrc.slice(actionIdx, actionsSrc.indexOf('\n}\n', actionIdx));
    expect(actionSlice).toContain('created = await createLeaveType(');
    expect(actionSlice).toContain("redirect(leaveTypeSetupHref(created.id, 'basic'))");
    expect(actionSlice).toContain('fail(ENTITLEMENTS, e)');
    // …and the workspace's hash effect both selects the targeted type AND dismisses the add dialog.
    expect(workspaceSrc).toMatch(/setSelected\(m\[1\]\);\s*setAddOpen\(false\);/);
  });
});

describe('1bd9a911 · left-side type list: A–Z order + its own scrollbar', () => {
  it('the page sorts the workspace list active-first, by category, then A–Z (server-side, so desktop + mobile agree)', () => {
    // The sort lives on the page, on a display copy of `types`, and feeds the workspace's items prop.
    expect(pageSrc).toContain('const workspaceItems = [...types].sort(');
    expect(pageSrc).toContain('Number(!!a.archivedAt) - Number(!!b.archivedAt)');
    // 030d6d8d — the category order, between the two.
    expect(pageSrc).toContain('LEAVE_CATEGORIES.indexOf(categoryOf(a)) - LEAVE_CATEGORIES.indexOf(categoryOf(b))');
    expect(pageSrc).toContain("a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })");
    expect(pageSrc).toContain('items={workspaceItems.map((lt) => ({');
    // `panels` stays keyed by id off the unsorted list — order is irrelevant there, so it is untouched.
    expect(pageSrc).toContain('panels={Object.fromEntries(');
    // The client keeps its plain first-item default: items[0] is now the first ACTIVE type of the first category.
    expect(workspaceSrc).toContain("useState<string>(items[0]?.id ?? '')");
  });

  it('caps the desktop rail to the window with its own vertical scrollbar, and keeps it in view', () => {
    // 030d6d8d — the groups scroll together inside one area capped by the sticky rail's own height (the window),
    // rather than one capped list: a fixed 28rem cap under four headings would hide most of every group.
    const area = workspaceSrc.match(/<div ref=\{railRef\} className="[^"]*"/)?.[0] ?? '';
    expect(area).toContain('overflow-y-auto');
    const nav = workspaceSrc.match(/<nav[\s\S]*?className="([^"]*)"/)?.[1] ?? '';
    expect(nav).toContain('md:sticky');
    expect(nav).toMatch(/md:max-h-\[/);
    // Shared Leave Groups stays OUTSIDE the scrolling area, at the bottom of the nav.
    const areaEnd = workspaceSrc.indexOf('</div>', workspaceSrc.indexOf('})}', workspaceSrc.indexOf('{shownGroups.map(')));
    expect(areaEnd).toBeGreaterThan(workspaceSrc.indexOf('{shownGroups.map('));
    expect(workspaceSrc.indexOf('className="mt-auto', areaEnd)).toBeGreaterThan(areaEnd);
  });

  it('keeps the selected type visible inside the scroll panel', () => {
    expect(workspaceSrc).toMatch(/import \{[^}]*useRef[^}]*\} from 'react'/);
    expect(workspaceSrc).toContain('<div ref={railRef}');
    expect(workspaceSrc).toContain('railRef.current?.querySelector(\'[aria-current="true"]\')');
    expect(workspaceSrc).toContain("scrollIntoView({ block: 'nearest' })");
    // …re-run whenever the selection changes (hash deep-link, just-added type, click) or a group unfolds.
    expect(workspaceSrc).toMatch(/scrollIntoView[\s\S]{0,80}\}, \[selected, folded\]\);/);
  });
});

describe('c979aa8b · hash deep-link still selects the type', () => {
  it('selects #type-<id> on mount and on hashchange, and writes the hash back on selection', () => {
    // The effect replaces the old per-row expand effect that lived in leave-type-panel.tsx.
    expect(workspaceSrc).toMatch(/window\.location\.hash\.match\(\/\^#type-\(\.\+\)\$\/\)/);
    expect(workspaceSrc).toContain("window.addEventListener('hashchange', applyHash)");
    // replaceState keeps the current type in the URL so the stay-on-save redirect + reloads land back on it.
    expect(workspaceSrc).toContain('window.history.replaceState');
    // …and the panel no longer owns hash handling (single owner: the workspace).
    expect(panelSrc.includes('hashchange')).toBe(false);
  });
});

describe('c979aa8b · step bar: numbered 1–4, category labels, one section at a time', () => {
  it('renders the four steps in walk order with a numeric 1-based badge', () => {
    // ⚠️ a6fe37fc ROUND 5 — FOUR STEPS BECAME FIVE TABS, and this case is re-pointed rather than
    // deleted because what c979aa8b actually pinned is the NUMBERING CONTRACT: one map over one ordered
    // key list, so the badge a reader sees is the position in that list and the walk order cannot drift
    // from the labels. That is unchanged; only the list is new, and it is new because grouping by how the
    // code grew is the defect this whole item was raised about (IA §1.2).
    expect(panelSrc).toContain(
      "export const TAB_KEYS = ['identity', 'eligibility', 'entitlement', 'application', 'approvers'] as const",
    );
    // The visible number is the 1-based index of the map — tab 1 The leave type … tab 5 Who approves it.
    expect(panelSrc).toContain('{i + 1}');
    // Each label is the tab key's own message key, one namespace, so a new tab cannot ship unlabelled.
    expect(panelSrc).toContain('tTabs(`tab.${key}`)');
    // The four retired STEP keys survive ONLY in the hydration remap — never as a rendered label.
    expect(panelSrc.includes("general: 'categoryGeneral'")).toBe(false);
    expect(panelSrc.includes("eligibility: 'categoryEligibilityEntitlement'")).toBe(false);
  });
});

describe('c979aa8b · workspace strings exist in every locale', () => {
  it('has the type-list and step-bar labels in all six locales', () => {
    for (const loc of LOCALES) {
      const msgs = JSON.parse(readFileSync(resolve(here, `../messages/${loc}.json`), 'utf8'));
      const leave = msgs?.admin?.leave ?? {};
      for (const key of ['workspaceTypeListLabel', 'workspaceStepsLabel', 'addNewLeaveDialogTitle']) {
        expect(typeof leave[key], `${loc}.admin.leave.${key}`).toBe('string');
        expect((leave[key] as string).length, `${loc}.admin.leave.${key} non-empty`).toBeGreaterThan(0);
      }
    }
  });
});
