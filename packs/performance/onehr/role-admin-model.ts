// The admin roles page's rules (OneHR `_role_save`, `_role_groups`, `role_summary_words`). Pure: the service reads and writes, this
// decides. Access is per role, never per person. Who holds what is still answered by loadAccess; nothing here grants anything.
import {
  ADMIN_ITEMS, ALL_ADMIN_ITEMS, AREAS_OFF, isAdminItem, itemHidden, itemModule, presetItems,
  type AdminItem, type AdminPreset, type AdminScopeKind, type AreaSwitches, type BuiltInAdminRole,
} from './access-admin-items';
import { ROLE_MODULES } from './role-admin-words';

export const SCOPE_WORDS: Record<AdminScopeKind, string> = {
  group: 'One business group', units: "The units they're given", company: 'The whole company', learning: 'The whole company, AI+ Learning only',
};
/** A learning-only role is the built-in L&D one; a new role picks one of these three. */
export const NEW_ROLE_SCOPES = ['group', 'units', 'company'] as const;
export const isNewRoleScope = (v: unknown): v is (typeof NEW_ROLE_SCOPES)[number] => (NEW_ROLE_SCOPES as readonly unknown[]).includes(v);

export const PRESET_WORDS: ReadonlyArray<readonly [AdminPreset, string, string]> = [
  ['view', 'View only', 'Reads every page and downloads the reports.'],
  ['run', 'Run the cycle', 'Edits and adds in the cycle, Performance, 360, Competency, Career Plan and People; deletes nothing.'],
  ['full', 'Everything', 'Every change a role can be given, deleting included.'],
];
export const BUILT_IN_ORDER: readonly BuiltInAdminRole[] = ['bg', 'bu', 'lnd', 'csf'];

/** Read items that stand on their own (`ADMIN_ITEMS_ALONE`). */
const ALONE: ReadonlySet<AdminItem> = new Set<AdminItem>(['learning.early', 'learning.setup', 'learning.trainers']);
/** `ADMIN_READ_ITEM`: a module's first read item is its pages. */
const PAGES: ReadonlyMap<string, AdminItem> = (() => {
  const out = new Map<string, AdminItem>();
  for (const i of ALL_ADMIN_ITEMS) if (ADMIN_ITEMS[i] === 'read' && !out.has(itemModule(i))) out.set(itemModule(i), i);
  return out;
})();

/** The item this one needs, or null. */
export function parentOf(item: AdminItem): AdminItem | null {
  const p = PAGES.get(itemModule(item)) ?? null;
  return p === item || ALONE.has(item) ? null : p;
}

/** A module with a tick that needs its page gets the page tick too (`_role_save`), in the touched modules only. */
export function addParents(ticked: Iterable<AdminItem>, touched: ReadonlySet<string>): Set<AdminItem> {
  const out = new Set(ticked);
  for (const i of [...out]) {
    const parent = parentOf(i);
    if (parent && touched.has(itemModule(i))) out.add(parent);
  }
  return out;
}

/** What a role of this scope can be given here. The super admin's own lines are not items, so they are never in it. */
export function offeredItems(scope: AdminScopeKind, on: AreaSwitches = AREAS_OFF): AdminItem[] {
  return ALL_ADMIN_ITEMS.filter((i) => !itemHidden(i, on) && (scope !== 'learning' || itemModule(i) === 'learning'));
}
export function presetTicks(preset: AdminPreset, scope: AdminScopeKind, on: AreaSwitches = AREAS_OFF): AdminItem[] {
  const set = presetItems(preset, on);
  return offeredItems(scope, on).filter((i) => set.has(i));
}

export type TickPlan = { ok: false; message: string } | { ok: true; add: AdminItem[]; remove: AdminItem[]; before: AdminItem[]; after: AdminItem[] };
/** One save. `shown` is every item the page listed, `ticked` what it left on. Stored ticks the page does not offer stay as they are. */
export function planTicks(scope: AdminScopeKind, stored: readonly string[], shown: readonly string[], ticked: readonly string[],
  on: AreaSwitches = AREAS_OFF): TickPlan {
  const offered = offeredItems(scope, on);
  const can = new Set<string>(offered);
  if (ticked.some((t) => !can.has(t) || !isAdminItem(t))) return { ok: false, message: "That isn't something this role can be given. Nothing was saved." };
  const listed = new Set(shown);
  if (offered.some((i) => !listed.has(i))) return { ok: false, message: "Nothing was saved: the page didn't send everything it showed." };
  const want = new Set(ticked);
  const have = new Set(stored);
  const before = offered.filter((i) => have.has(i));
  const asked = offered.filter((i) => want.has(i));
  const changedModules = new Set([...asked.filter((i) => !have.has(i)), ...before.filter((i) => !want.has(i))].map(itemModule));
  const full = addParents(asked, changedModules);
  const after = offered.filter((i) => full.has(i));
  const add = after.filter((i) => !have.has(i));
  const remove = before.filter((i) => !full.has(i));
  return { ok: true, add, remove, before, after };
}

/** `role_summary_words`: what a role may do, in one line. */
export function summaryWords(items: readonly string[], on: AreaSwitches = AREAS_OFF): string {
  const held = new Set(items.filter(isAdminItem).filter((i) => !itemHidden(i, on)));
  if (!held.size) return 'Nothing yet';
  const base = [...PAGES.entries()].filter(([, i]) => !itemHidden(i, on) && presetItems('view', on).has(i));
  const reads = base.filter(([, i]) => held.has(i)).length;
  let out = reads === base.length ? 'View only' : `Reads ${reads} of ${base.length} modules`;
  const extra = [...new Set([...held].map(itemModule))].filter((m) => !base.some(([b]) => b === m));
  for (const m of extra) out += ` + ${ROLE_MODULES.find(([k]) => k === m)?.[1] ?? m}`;
  const changes = [...held].filter((i) => ADMIN_ITEMS[i] !== 'read').length;
  if (changes) out += ` + ${changes} change${changes === 1 ? '' : 's'}`;
  return out;
}

export const cleanRoleName = (v: unknown): string => String(v ?? '').split(/\s+/).filter(Boolean).join(' ');
/** The stale-page check: what a page showed of a role. */
export function roleStamp(name: string, retired: boolean, items: readonly string[]): string {
  return JSON.stringify([name, retired, [...items].sort()]);
}
export const peopleWords = (n: number): string => `${n} admin${n === 1 ? '' : 's'}`;
