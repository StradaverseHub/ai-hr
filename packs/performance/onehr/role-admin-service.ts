// The admin roles page's reads and writes (OneHR `admin_roles`, `_role_save`). Every call is the super admin's alone and runs in one
// transaction: the role's row is locked, the page's stamp is checked, then the ticks and their audit row are written together.
// It changes what a ROLE may do; who holds a role is not written here.
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../../db/client';
import { onehrYeActivityLog } from '../../../db/onehr-yearend-schema';
import { BUILT_IN_ROLES, isAdminItem, type AdminItem, type AdminScopeKind, type BuiltInAdminRole } from './access-admin-items';
import { sessionGrants } from './core-intake-store';
import {
  BUILT_IN_ORDER, cleanRoleName, isNewRoleScope, peopleWords, planTicks, presetTicks, roleStamp, SCOPE_WORDS,
} from './role-admin-model';

export interface AdminRoleRow {
  id: string;
  builtin: BuiltInAdminRole | null;
  name: string;
  scope: AdminScopeKind;
  retired: boolean;
  items: AdminItem[];
  holders: number;
  stamp: string;
}
export type RoleResult = { ok: boolean; message: string };

const NOT_YOURS = 'Only the super admin can do that.';
const GONE = 'That role is no longer here. Nothing was saved.';
const staleWords = (name: string) =>
  `Someone changed ${name} after you opened it, so nothing was saved. Here is how it is now: make your change again.`;

export const isSuperSession = (session: SessionContext): boolean =>
  sessionGrants(session).some((g) => g.role === 'super_admin' && g.companyId === null);

/** Holders are the people given the role by hand, plus, for BG and BU admin, those their grant puts on it (`app.onehr_my_access`). */
async function readRoles(tx: Tx, only?: string, lock = false): Promise<AdminRoleRow[]> {
  if (lock && only) {
    await tx.execute(sql`SELECT 1 FROM public.onehr_admin_role
      WHERE tenant_id = app.current_tenant_id() AND id = ${only}::uuid FOR UPDATE`);
  }
  const rows = await tx.execute<{
    id: string; builtin: BuiltInAdminRole | null; name: string; scope_kind: AdminScopeKind; retired: boolean;
    items: string[] | null; holders: number;
  }>(sql`
    SELECT r.id, r.builtin, r.name, r.scope_kind, r.retired_at IS NOT NULL AS retired,
      (SELECT jsonb_agg(i.item ORDER BY i.item) FROM public.onehr_admin_role_item i
        WHERE i.tenant_id = r.tenant_id AND i.role_id = r.id) AS items,
      (SELECT count(*)::int FROM (
        SELECT h.app_user_id FROM public.onehr_admin_role_holder h
          JOIN public.app_user u ON u.tenant_id = h.tenant_id AND u.id = h.app_user_id AND u.archived_at IS NULL
          WHERE h.tenant_id = r.tenant_id AND h.role_id = r.id
        UNION
        SELECT a.app_user_id FROM public.role_assignment a
          JOIN public.app_user u ON u.tenant_id = a.tenant_id AND u.id = a.app_user_id AND u.archived_at IS NULL
          WHERE a.tenant_id = r.tenant_id AND a.company_id IS NOT NULL
            AND ((r.builtin = 'bg' AND a.role::text = 'bg_admin') OR (r.builtin = 'bu' AND a.role::text = 'bu_admin'))
            AND NOT EXISTS (SELECT 1 FROM public.onehr_admin_role_holder o
              WHERE o.tenant_id = a.tenant_id AND o.app_user_id = a.app_user_id)
      ) x) AS holders
    FROM public.onehr_admin_role r
    WHERE r.tenant_id = app.current_tenant_id() AND (${only ?? null}::uuid IS NULL OR r.id = ${only ?? null}::uuid)
    ORDER BY r.created_at, lower(r.name)`);
  return [...rows].map((r) => {
    const items = (r.items ?? []).filter(isAdminItem);
    return {
      id: r.id, builtin: r.builtin, name: r.name, scope: r.scope_kind, retired: r.retired, items, holders: Number(r.holders),
      stamp: roleStamp(r.name, r.retired, items),
    };
  });
}

/** One role writer at a time per tenant, so two cannot seed, add or rename over each other. */
const lockRoles = (tx: Tx) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('onehr_admin_role:' || app.current_tenant_id()::text, 0))`);

/** The built-in roles as rows, made once. Ticks go only on a row made just now, so a later untick is never put back.
 *  BG and BU admin start View only; L&D and CSF start with nothing. No holder is written. */
async function ensureBuiltInRoles(tx: Tx): Promise<void> {
  for (const key of BUILT_IN_ORDER) {
    const role = BUILT_IN_ROLES[key];
    const made = [...await tx.execute<{ id: string }>(sql`
      INSERT INTO public.onehr_admin_role (tenant_id, builtin, name, scope_kind)
      VALUES (app.current_tenant_id(), ${key}, ${role.label}, ${role.scope})
      ON CONFLICT DO NOTHING RETURNING id`)];
    if (!made.length || !role.preset) continue;
    for (const item of presetTicks(role.preset, role.scope)) {
      await tx.execute(sql`INSERT INTO public.onehr_admin_role_item (tenant_id, role_id, item)
        VALUES (app.current_tenant_id(), ${made[0]!.id}::uuid, ${item})`);
    }
  }
}

/** Built-ins first in OneHR's order, then the rest as made. Retired roles are left out. Null: not the super admin. */
export async function listAdminRoles(session: SessionContext): Promise<AdminRoleRow[] | null> {
  if (!isSuperSession(session)) return null;
  return withTenant(session, async (tx) => {
    await lockRoles(tx);
    await ensureBuiltInRoles(tx);
    const rank = (r: AdminRoleRow) => (r.builtin ? BUILT_IN_ORDER.indexOf(r.builtin) : BUILT_IN_ORDER.length);
    return (await readRoles(tx)).filter((r) => !r.retired).sort((a, b) => rank(a) - rank(b));
  });
}

/** Who did it: their OneHR person row when the login has exactly one, else the login named in the words. */
async function audit(tx: Tx, session: SessionContext, action: string, detail: string): Promise<void> {
  const rows = [...await tx.execute<{ id: number }>(sql`
    SELECT p.id FROM public.app_user u
      JOIN public.employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.voided_at IS NULL
      JOIN public.onehr_ye_person p ON p.tenant_id = e.tenant_id AND p.employment_id = e.id
    WHERE u.tenant_id = app.current_tenant_id() AND u.id = app.current_user_id() LIMIT 2`)];
  const userId = rows.length === 1 ? rows[0]!.id : null;
  await tx.insert(onehrYeActivityLog).values({
    tenantId: session.tenantId, userId, action, detail: userId === null ? `${detail} · by login ${session.userId}` : detail,
  });
}

const words = (items: readonly AdminItem[]) => (items.length ? items.join(', ') : 'nothing');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The locked role as it is now, refused when it is gone or the page that sent the change is out of date. */
async function current(tx: Tx, roleId: string, stamp: string): Promise<AdminRoleRow | RoleResult> {
  if (!UUID.test(roleId)) return { ok: false, message: GONE };
  const role = (await readRoles(tx, roleId, true))[0];
  if (!role || role.retired) return { ok: false, message: GONE };
  if (role.stamp !== stamp) return { ok: false, message: staleWords(role.name) };
  return role;
}

async function superWrite(session: SessionContext, fn: (tx: Tx) => Promise<RoleResult>): Promise<RoleResult> {
  if (!isSuperSession(session)) return { ok: false, message: NOT_YOURS };
  return withTenant(session, async (tx) => {
    await lockRoles(tx);
    await ensureBuiltInRoles(tx);
    return fn(tx);
  });
}

export async function saveRoleTicks(
  session: SessionContext, input: { roleId: string; stamp: string; shown: readonly string[]; ticked: readonly string[] },
): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const role = await current(tx, input.roleId, input.stamp);
    if ('ok' in role) return role;
    const plan = planTicks(role.scope, role.items, input.shown, input.ticked);
    if (!plan.ok) return plan;
    if (!plan.add.length && !plan.remove.length) return { ok: true, message: 'Nothing changed.' };
    for (const item of plan.remove) {
      await tx.execute(sql`DELETE FROM public.onehr_admin_role_item
        WHERE tenant_id = app.current_tenant_id() AND role_id = ${role.id}::uuid AND item = ${item}`);
    }
    for (const item of plan.add) {
      await tx.execute(sql`INSERT INTO public.onehr_admin_role_item (tenant_id, role_id, item)
        VALUES (app.current_tenant_id(), ${role.id}::uuid, ${item})`);
    }
    await audit(tx, session, 'admin_role_access',
      `${role.name} (${peopleWords(role.holders)}): ${words(plan.before)}; now ${words(plan.after)}`);
    return { ok: true, message: `Saved ${role.name}. It applies from their next click.` };
  });
}

const BAD_NAME = 'Give the role a name (up to 60 characters).';
async function nameTaken(tx: Tx, name: string, butId: string | null): Promise<boolean> {
  const rows = [...await tx.execute(sql`SELECT 1 FROM public.onehr_admin_role
    WHERE tenant_id = app.current_tenant_id() AND lower(name) = lower(${name})
      AND (${butId}::uuid IS NULL OR id <> ${butId}::uuid) LIMIT 1`)];
  return rows.length > 0;
}

/** A new role starts View only; nobody holds it. */
export async function addAdminRole(session: SessionContext, input: { name: string; scope: string }): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const name = cleanRoleName(input.name);
    if (!name || name.length > 60) return { ok: false, message: BAD_NAME };
    const scope = input.scope;
    if (!isNewRoleScope(scope)) return { ok: false, message: 'Choose where its admins act.' };
    if (await nameTaken(tx, name, null)) return { ok: false, message: `There's a role called ${name} already.` };
    const made = [...await tx.execute<{ id: string }>(sql`
      INSERT INTO public.onehr_admin_role (tenant_id, name, scope_kind) VALUES (app.current_tenant_id(), ${name}, ${scope})
      RETURNING id`)];
    for (const item of presetTicks('view', scope)) {
      await tx.execute(sql`INSERT INTO public.onehr_admin_role_item (tenant_id, role_id, item)
        VALUES (app.current_tenant_id(), ${made[0]!.id}::uuid, ${item})`);
    }
    await audit(tx, session, 'admin_role_add', `${name}: a new admin role, ${SCOPE_WORDS[scope]}, View only`);
    return { ok: true, message: `Added ${name}. It starts View only: tick what it may do, then give it to an admin on Admins.` };
  });
}

export async function renameAdminRole(session: SessionContext, input: { roleId: string; stamp: string; name: string }): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const role = await current(tx, input.roleId, input.stamp);
    if ('ok' in role) return role;
    if (role.builtin) return { ok: false, message: 'A built-in role keeps its name.' };
    const name = cleanRoleName(input.name);
    if (!name || name.length > 60) return { ok: false, message: BAD_NAME };
    if (name === role.name) return { ok: true, message: 'Nothing changed.' };
    if (await nameTaken(tx, name, role.id)) return { ok: false, message: `There's a role called ${name} already.` };
    await tx.execute(sql`UPDATE public.onehr_admin_role SET name = ${name}
      WHERE tenant_id = app.current_tenant_id() AND id = ${role.id}::uuid`);
    await audit(tx, session, 'admin_role_rename', `${role.name}: renamed ${name}`);
    return { ok: true, message: `Renamed ${role.name} to ${name}.` };
  });
}

/** Refused while anyone holds it. A retired role gives nothing and cannot be given again. */
export async function retireAdminRole(session: SessionContext, input: { roleId: string; stamp: string }): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const role = await current(tx, input.roleId, input.stamp);
    if ('ok' in role) return role;
    if (role.builtin) return { ok: false, message: 'A built-in role stays.' };
    if (role.holders > 0) {
      return { ok: false, message: `${peopleWords(role.holders)} still hold ${role.name}: give them another role first.` };
    }
    await tx.execute(sql`UPDATE public.onehr_admin_role SET retired_at = now()
      WHERE tenant_id = app.current_tenant_id() AND id = ${role.id}::uuid`);
    await audit(tx, session, 'admin_role_retire', `${role.name}: retired (no admin held it)`);
    return { ok: true, message: `Retired ${role.name}.` };
  });
}
