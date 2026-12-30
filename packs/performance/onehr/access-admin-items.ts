/** What an admin role can tick, as OneHR's `ADMIN_ITEMS` (app.py). A role holds items; a page or a write asks for items.
 * Access is set per role, never per admin. Pure: no database. */

export type AdminItemKind = 'read' | 'edit' | 'add' | 'delete';

const r = 'read', e = 'edit', a = 'add', d = 'delete';
export const ADMIN_ITEMS = {
  'cycle.read': r, 'cycle.participants': e, 'cycle.confirm': e, 'cycle.quick_start': e, 'cycle.late_pass': e,
  'cycle.reminders_view': r, 'cycle.team_reopen': e,
  'pm.read': r, 'pm.files': r, 'pm.kpi_edit': e, 'pm.kpi_reorder': e, 'pm.bu_kpi': e, 'pm.moderators': e, 'pm.reopen': e,
  'pm.library': e, 'pm.kpi_add': a, 'pm.kpi_delete': d,
  'f360.read': r, 'f360.rel': e, 'f360.reopen': e, 'f360.add': a, 'f360.remove': d,
  'competency.read': r, 'competency.job': e, 'competency.reopen': e, 'competency.add': a, 'competency.remove': d,
  'tc.library': e,
  'calibration.read': r, 'calibration.pat': e,
  'idp.read': r, 'idp.profile': e, 'idp.reopen': e, 'idp.suggest': e, 'idp.routes': e, 'idp.export': r,
  'gradeh.read': r, 'gradeh.resolve': e, 'gradeh.people': e, 'gradeh.reopen': e, 'gradeh.download': r,
  'people.read': r, 'people.ai_insight': r, 'people.remarks_files': r, 'people.details': e, 'people.lm': e, 'people.hod': e,
  'people.calib_unit': e, 'people.email': e, 'people.password': e, 'people.joiners': e, 'people.add': a, 'people.close': d,
  'leaders.read': r, 'leaders.hod': e, 'leaders.hod_remove': d, 'leaders.seat': a, 'leaders.unseat': d, 'leaders.calib_groups': e,
  'org.read': r,
  'reports.read': r, 'reports.feedback': r, 'reports.libraries': r,
  'ticketing.read': r, 'ticketing.act': e,
  'csf.read': r, 'csf.plan': e, 'csf.freeze': e, 'csf.chase': e, 'csf.group': e, 'csf.amend': e, 'csf.plan_kpi': e,
  'csf.plan_ap': e, 'csf.unit_links': e, 'csf.checkin_audit': r, 'csf.docs': r,
  'learning.early': r, 'learning.people': r, 'learning.confirm': e, 'learning.approval': e, 'learning.mark': e,
  'learning.setup': r, 'learning.trainers': r,
} as const satisfies Record<string, AdminItemKind>;

export type AdminItem = keyof typeof ADMIN_ITEMS;
export const ALL_ADMIN_ITEMS = Object.keys(ADMIN_ITEMS) as AdminItem[];
export const isAdminItem = (v: string): v is AdminItem => Object.prototype.hasOwnProperty.call(ADMIN_ITEMS, v);
export const itemModule = (item: AdminItem): string => item.slice(0, item.indexOf('.'));

/** `ADMIN_ITEMS_EXPLICIT`: in no preset, "Everything" included. Each is a tick the super admin makes on purpose. */
export const EXPLICIT_ITEMS: ReadonlySet<AdminItem> = new Set(ALL_ADMIN_ITEMS.filter((i) =>
  ['ticketing', 'learning', 'csf'].includes(itemModule(i))
  || ['leaders.calib_groups', 'people.ai_insight', 'people.calib_unit', 'people.remarks_files', 'pm.files', 'cycle.quick_start'].includes(i)));

/** `ADMIN_ITEMS_EVERYTHING_ONLY`: ticked by "Everything" alone. */
export const EVERYTHING_ONLY_ITEMS: ReadonlySet<AdminItem> = new Set<AdminItem>([
  'gradeh.people', 'gradeh.download', 'gradeh.reopen', 'cycle.late_pass', 'cycle.reminders_view', 'cycle.team_reopen',
  'pm.library', 'tc.library', 'idp.suggest', 'idp.routes', 'idp.export', 'leaders.hod_remove', 'reports.feedback', 'reports.libraries',
]);

export type AdminPreset = 'view' | 'run' | 'full';
/** Areas switched off hide their items from every role (off means off). */
export interface AreaSwitches { gradeH: boolean; csf: boolean; learningAdmin: boolean }
export const AREAS_OFF: AreaSwitches = { gradeH: false, csf: false, learningAdmin: false };

export function itemHidden(item: AdminItem, on: AreaSwitches): boolean {
  const m = itemModule(item);
  return (m === 'gradeh' && !on.gradeH) || (m === 'csf' && !on.csf) || (m === 'learning' && !on.learningAdmin);
}

const RUN_CYCLE = new Set(['cycle', 'pm', 'f360', 'competency', 'idp', 'people']);

/** `role_preset_items`. */
export function presetItems(preset: AdminPreset, on: AreaSwitches = AREAS_OFF): Set<AdminItem> {
  return new Set(ALL_ADMIN_ITEMS.filter((i) => {
    if (EXPLICIT_ITEMS.has(i) || itemHidden(i, on)) return false;
    if (preset === 'full') return true;
    if (EVERYTHING_ONLY_ITEMS.has(i)) return false;
    const kind = ADMIN_ITEMS[i];
    return kind === 'read' || (preset === 'run' && (kind === 'edit' || kind === 'add') && RUN_CYCLE.has(itemModule(i)));
  }));
}

export type AdminScopeKind = 'group' | 'units' | 'company' | 'learning';
export type BuiltInAdminRole = 'bg' | 'bu' | 'lnd' | 'csf';
/** The built-in roles and what each holds before anyone sets it (`_seed_access_roles`): BG and BU admins are View only. */
export const BUILT_IN_ROLES: Record<BuiltInAdminRole, { label: string; scope: AdminScopeKind; preset: AdminPreset | null }> = {
  bg: { label: 'BG admin', scope: 'group', preset: 'view' },
  bu: { label: 'BU admin', scope: 'units', preset: 'view' },
  lnd: { label: 'L&D admin', scope: 'learning', preset: null },
  csf: { label: 'CSF admin', scope: 'company', preset: null },
};

/** The ticks a caller holds. `stored` null = no role row: only a BG or BU admin gets anything, and only View only. */
export function adminItemsFor(
  who: { isSuper: boolean; grant: 'bg' | 'bu' | null; stored: { scopeKind: AdminScopeKind; items: readonly string[] } | null },
  on: AreaSwitches = AREAS_OFF,
): Set<AdminItem> {
  if (who.isSuper) return new Set(ALL_ADMIN_ITEMS);
  if (who.stored) {
    const learningOnly = who.stored.scopeKind === 'learning';
    // A role reaches people through the caller's own grant; without one only a learning role can hold anything.
    if (!who.grant && !learningOnly) return new Set();
    return new Set(who.stored.items.filter(isAdminItem).filter((i) =>
      !itemHidden(i, on) && (!learningOnly || itemModule(i) === 'learning')));
  }
  return who.grant ? presetItems(BUILT_IN_ROLES[who.grant].preset!, on) : new Set();
}

/** A write names every item it needs and needs them ALL; naming none is a super-admin-only write (unclassified = super). */
export function hasItems(isSuper: boolean, held: ReadonlySet<AdminItem>, need: AdminItem | readonly AdminItem[]): boolean {
  if (isSuper) return true;
  const all = typeof need === 'string' ? [need] : need;
  return all.length > 0 && all.every((i) => held.has(i));
}
