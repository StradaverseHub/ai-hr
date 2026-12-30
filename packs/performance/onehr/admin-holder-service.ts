// Who holds an admin role and where they act (OneHR `admin_admins`, `admin_admin_role`, `_admin_scope_apply`). The super admin's alone.
// The role is one `onehr_admin_role_holder` row. Where they act is ai-hr's own company grants (`role_assignment`): a business group
// is a root company, a unit is a company under it, and this page gives and removes the `performance_comp_partner` ones.
// An HR admin company grant made on Users counts as scope too (`adminGrantsOf`), so a choice it would widen is refused.
import { sql } from 'drizzle-orm';
import { assignRoleTx, revokeRoleTx } from '../../../core/admin';
import { lockAccessConfigurationWriteTx } from '../../../core/access-configuration-lock';
import { withTenant, type SessionContext, type Tx } from '../../../db/client';
import type { AdminScopeKind } from './access-admin-items';
import { audit, isSuperSession, superWrite, type RoleResult } from './role-admin-service';

const SCOPE_GRANT = 'performance_comp_partner';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PICK_PERSON = 'Choose the person from the list: an active staff member.';
const PICK_ROLE = 'Choose their role.';
const PICK_GROUP = 'Choose a business group from the list.';
const PICK_UNIT = 'Tick at least one business unit.';
const IS_SUPER = "That's the super admin: they always have everything.";
const OWN = "You can't give yourself a role or take your own away.";
const SHOWN_PEOPLE = 50;

export interface UnitOption { id: string; name: string }
export interface GroupOption { id: string; name: string; units: UnitOption[] }
export interface RoleOption { id: string; name: string; scope: AdminScopeKind }
export interface PersonRow {
  userId: string;
  name: string;
  code: string;
  roleId: string | null;
  roleName: string | null;
  groupId: string;
  unitIds: string[];
  where: string;
  stamp: string;
}
export interface AdminHolders { admins: PersonRow[]; people: PersonRow[]; more: boolean; roles: RoleOption[]; groups: GroupOption[] }

interface Company { id: string; name: string; parentId: string | null }
interface Grant { id: string; userId: string; role: string; companyId: string | null }
interface Person { userId: string; personId: string; name: string; code: string; roleId: string | null; roleName: string | null }

async function companies(tx: Tx): Promise<Company[]> {
  return [...await tx.execute<{ id: string; name: string; parentId: string | null }>(sql`
    SELECT id, legal_name AS name, parent_company_id AS "parentId" FROM public.company
    WHERE tenant_id = app.current_tenant_id() ORDER BY lower(legal_name), id`)];
}

function rootOf(all: readonly Company[], id: string): Company | null {
  const byId = new Map(all.map((c) => [c.id, c]));
  let at = byId.get(id) ?? null;
  for (let step = 0; at?.parentId && step < all.length; step++) at = byId.get(at.parentId) ?? null;
  return at;
}

const groupsOf = (all: readonly Company[]): GroupOption[] => all.filter((c) => !c.parentId).map((g) => ({
  id: g.id, name: g.name, units: all.filter((c) => c.parentId && rootOf(all, c.id)?.id === g.id).map(({ id, name }) => ({ id, name })),
}));

/** Active staff with a login (or just the one asked for), with the role each holds. */
async function people(tx: Tx, only: string | null): Promise<Person[]> {
  return [...await tx.execute<{ userId: string; personId: string; name: string; code: string; roleId: string | null; roleName: string | null }>(sql`
    SELECT u.id AS "userId", u.person_id AS "personId", p.full_name AS name, coalesce(min(e.employee_code), '') AS code,
      r.id AS "roleId", r.name AS "roleName"
    FROM public.app_user u
      JOIN public.person p ON p.tenant_id = u.tenant_id AND p.id = u.person_id
      JOIN public.employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.voided_at IS NULL
        AND (e.terminated_on IS NULL OR e.terminated_on >= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      LEFT JOIN public.onehr_admin_role_holder h ON h.tenant_id = u.tenant_id AND h.app_user_id = u.id
      LEFT JOIN public.onehr_admin_role r ON r.tenant_id = h.tenant_id AND r.id = h.role_id
    WHERE u.tenant_id = app.current_tenant_id() AND u.archived_at IS NULL AND (${only}::uuid IS NULL OR u.id = ${only}::uuid)
    GROUP BY u.id, p.full_name, r.id, r.name
    ORDER BY lower(p.full_name), u.id`)];
}

async function grants(tx: Tx, only: string | null): Promise<Grant[]> {
  return [...await tx.execute<{ id: string; userId: string; role: string; companyId: string | null }>(sql`
    SELECT id, app_user_id AS "userId", role::text AS role, company_id AS "companyId" FROM public.role_assignment
    WHERE tenant_id = app.current_tenant_id() AND (${only}::uuid IS NULL OR app_user_id = ${only}::uuid)`)];
}

const scopeGrants = (mine: readonly Grant[]) =>
  mine.filter((g) => g.companyId !== null && (g.role === SCOPE_GRANT || g.role === 'hr_admin'));

/** 'All of <group>', '<group>: N business unit(s)', or that there is none. */
function whereWords(all: readonly Company[], ids: readonly string[]): string {
  const byRoot = new Map<string, { name: string; whole: boolean; units: number }>();
  for (const id of new Set(ids)) {
    const root = rootOf(all, id);
    if (!root) continue;
    const at = byRoot.get(root.id) ?? { name: root.name, whole: false, units: 0 };
    if (root.id === id) at.whole = true; else at.units += 1;
    byRoot.set(root.id, at);
  }
  const parts = [...byRoot.values()].map((g) =>
    (g.whole ? `All of ${g.name}` : `${g.name}: ${g.units} business unit${g.units === 1 ? '' : 's'}`));
  return parts.length ? parts.join(', ') : 'No business group';
}

function rowOf(all: readonly Company[], p: Person, mine: readonly Grant[]): PersonRow {
  const scope = scopeGrants(mine);
  const ids = scope.map((g) => g.companyId!);
  const groupId = ids.length ? rootOf(all, ids[0]!)?.id ?? '' : '';
  return {
    userId: p.userId, name: p.name, code: p.code, roleId: p.roleId, roleName: p.roleName, groupId,
    unitIds: ids.filter((id) => id !== groupId), where: whereWords(all, ids),
    stamp: `${p.roleId ?? '-'}|${scope.map((g) => `${g.role}:${g.companyId}`).sort().join(',')}`,
  };
}

/** The roles this page can give: a business group's or chosen units'. Learning and whole-company roles are not given here. */
async function givableRoles(tx: Tx): Promise<RoleOption[]> {
  return [...await tx.execute<{ id: string; name: string; scope: AdminScopeKind }>(sql`
    SELECT id, name, scope_kind AS scope FROM public.onehr_admin_role
    WHERE tenant_id = app.current_tenant_id() AND retired_at IS NULL AND scope_kind IN ('group', 'units')
    ORDER BY builtin IS NULL, created_at, lower(name)`)];
}

/** Each admin once, and, when searched, the people a role can be given to. Null: not the super admin. */
export async function listAdminHolders(session: SessionContext, search: string): Promise<AdminHolders | null> {
  if (!isSuperSession(session)) return null;
  const q = search.trim().toLowerCase();
  return withTenant(session, async (tx) => {
    const all = await companies(tx);
    const everyone = await people(tx, null);
    const byUser = new Map<string, Grant[]>();
    for (const g of await grants(tx, null)) byUser.set(g.userId, [...(byUser.get(g.userId) ?? []), g]);
    const supers = new Set([...byUser].filter(([, g]) => g.some((x) => x.role === 'super_admin')).map(([id]) => id));
    const self = everyone.find((p) => p.userId === session.userId)?.personId;
    const rows = everyone.map((p) => ({ p, row: rowOf(all, p, byUser.get(p.userId) ?? []) }));
    const found = (r: PersonRow) => !q || [r.name, r.code, r.roleName ?? '', r.where].join(' ').toLowerCase().includes(q);
    const pickable = q
      ? rows.filter(({ p, row }) => !row.roleId && !supers.has(p.userId) && p.userId !== session.userId && p.personId !== self && found(row))
      : [];
    return {
      admins: rows.filter(({ row }) => row.roleId && found(row)).map(({ row }) => row),
      people: pickable.slice(0, SHOWN_PEOPLE).map(({ row }) => row),
      more: pickable.length > SHOWN_PEOPLE,
      roles: await givableRoles(tx),
      groups: groupsOf(all),
    };
  });
}

/** The person as they are now, under the Access lock, refused when a role is not theirs to hold or the page is out of date. */
async function target(tx: Tx, session: SessionContext, userId: string, stamp: string) {
  if (!UUID.test(userId)) return { ok: false as const, message: PICK_PERSON };
  await lockAccessConfigurationWriteTx(tx, session.tenantId);
  const person = (await people(tx, userId))[0];
  if (!person) return { ok: false as const, message: PICK_PERSON };
  const own = [...await tx.execute<{ personId: string | null }>(sql`SELECT person_id AS "personId" FROM public.app_user
    WHERE tenant_id = app.current_tenant_id() AND id = ${session.userId}::uuid`)][0]?.personId;
  if (userId === session.userId || person.personId === own) return { ok: false as const, message: OWN };
  const mine = await grants(tx, userId);
  if (mine.some((g) => g.role === 'super_admin')) return { ok: false as const, message: IS_SUPER };
  const all = await companies(tx);
  const now = rowOf(all, person, mine);
  if (now.stamp !== stamp) {
    return { ok: false as const, message: `Someone changed ${person.name} after you opened the page, so nothing was saved. Here is how it is now: make your change again.` };
  }
  return { ok: true as const, person, mine, all, now };
}

const said = (role: string | null, where: string) => (role ? `${role}, ${where}` : `no role, ${where}`);

/** Give a role, or change the one held and where they act. */
export async function giveAdminRole(
  session: SessionContext, input: { userId: string; stamp: string; roleId: string; groupId: string; unitIds: readonly string[] },
): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const t = await target(tx, session, input.userId, input.stamp);
    if (!t.ok) return t;
    const role = (await givableRoles(tx)).find((r) => r.id === input.roleId);
    if (!role) return { ok: false, message: PICK_ROLE };
    const group = groupsOf(t.all).find((g) => g.id === input.groupId);
    if (!group) return { ok: false, message: PICK_GROUP };
    let want = [group.id];
    if (role.scope === 'units') {
      want = [...new Set(input.unitIds)];
      if (!want.length || want.some((id) => !group.units.some((u) => u.id === id))) return { ok: false, message: PICK_UNIT };
    }
    const scope = scopeGrants(t.mine);
    if (scope.some((g) => g.role === 'hr_admin' && !want.includes(g.companyId!))) {
      return { ok: false, message: `${t.person.name} already acts somewhere else as HR admin, so this would not be their only scope. Change that on Users first.` };
    }
    const held = scope.filter((g) => g.role === SCOPE_GRANT);
    const same = t.now.roleId === role.id && held.length === want.length && want.every((id) => held.some((g) => g.companyId === id));
    if (same) return { ok: true, message: `${t.person.name}'s role is unchanged.` };
    for (const g of held.filter((x) => !want.includes(x.companyId!))) await revokeRoleTx(tx, session, { roleAssignmentId: g.id });
    for (const companyId of want.filter((id) => !held.some((g) => g.companyId === id))) {
      await assignRoleTx(tx, session, { appUserId: input.userId, role: SCOPE_GRANT, companyId });
    }
    await tx.execute(sql`INSERT INTO public.onehr_admin_role_holder (tenant_id, app_user_id, role_id)
      VALUES (app.current_tenant_id(), ${input.userId}::uuid, ${role.id}::uuid)
      ON CONFLICT (tenant_id, app_user_id) DO UPDATE SET role_id = EXCLUDED.role_id, given_at = now()`);
    const where = whereWords(t.all, want);
    const unitNames = role.scope === 'units' ? ` (${group.units.filter((u) => want.includes(u.id)).map((u) => u.name).join(', ')})` : '';
    await audit(tx, session, 'admin_admin_role',
      `${t.person.name}: ${said(t.now.roleName, t.now.where)}; now ${said(role.name, where)}${unitNames}`);
    return { ok: true, message: `${t.person.name} is now ${role.name}, ${where}.` };
  });
}

/** Take the role away: they hold nothing from their next click, and the company grants this page gave are removed. */
export async function takeAdminRole(session: SessionContext, input: { userId: string; stamp: string }): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const t = await target(tx, session, input.userId, input.stamp);
    if (!t.ok) return t;
    if (!t.now.roleId) return { ok: false, message: `${t.person.name} holds no role. Nothing was saved.` };
    await tx.execute(sql`DELETE FROM public.onehr_admin_role_holder
      WHERE tenant_id = app.current_tenant_id() AND app_user_id = ${input.userId}::uuid`);
    for (const g of t.mine.filter((x) => x.role === SCOPE_GRANT && x.companyId !== null)) {
      await revokeRoleTx(tx, session, { roleAssignmentId: g.id });
    }
    await audit(tx, session, 'admin_admin_role', `${t.person.name}: ${said(t.now.roleName, t.now.where)}; now no role`);
    return { ok: true, message: `Taken away: ${t.person.name} is no longer ${t.now.roleName}.` };
  });
}
