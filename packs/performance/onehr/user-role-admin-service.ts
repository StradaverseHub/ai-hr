// The user roles page's reads and writes (OneHR `_user_roles_post`, `_role_save`). The super admin's alone, one transaction each:
// one writer at a time, the page's stamp checked, then the change and its audit row together. It changes what a ROLE opens;
// giving a person a role is `person-user-role-service.ts`.
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../../db/client';
import { automaticUserRole, USER_ROLE_DEFAULTS, type BuiltInUserRole } from './access-user-role';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { cleanRoleName } from './role-admin-model';
import { audit, isSuperSession, NOT_YOURS, type RoleResult } from './role-admin-service';
import { CONFIRMATION_DATE } from './person-user-role-sql';
import { holderWords, moduleWords, planUserTicks, userRoleStamp } from './user-role-admin-model';

export interface UserRoleRow {
  id: number;
  builtin: BuiltInUserRole | null;
  name: string;
  retired: boolean;
  modules: string[];
  /** Active people, admins and demo accounts aside, by the role they hold today (by hand or automatically). */
  people: number;
  stamp: string;
}

const BUILTINS: readonly [BuiltInUserRole, string][] = [['full', 'Full'], ['basic', 'Basic']];
const GONE = 'That role is no longer here. Nothing was saved.';
const BAD_NAME = 'Give the role a name (up to 60 characters).';

export const lockRoles = (tx: Tx) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('onehr_user_role:' || app.current_tenant_id()::text, 0))`);

const nextId = sql`(SELECT COALESCE(max(id), 0) + 1 FROM public.onehr_ye_user_role WHERE tenant_id = app.current_tenant_id())`;

async function putModules(tx: Tx, roleId: number, modules: Iterable<string>): Promise<void> {
  for (const module of modules) {
    await tx.execute(sql`INSERT INTO public.onehr_ye_user_role_module (tenant_id, role_id, module)
      VALUES (app.current_tenant_id(), ${roleId}, ${module}) ON CONFLICT DO NOTHING`);
  }
}

/** For a company made after the seeding migration. Ticks go only on a row made just now, so a later untick stays. */
export async function ensureBuiltInRoles(tx: Tx): Promise<void> {
  for (const [key, label] of BUILTINS) {
    const made = [...await tx.execute<{ id: number }>(sql`
      INSERT INTO public.onehr_ye_user_role (tenant_id, id, builtin, name)
      SELECT app.current_tenant_id(), ${nextId}, ${key}, ${label}
      WHERE NOT EXISTS (SELECT 1 FROM public.onehr_ye_user_role
        WHERE tenant_id = app.current_tenant_id() AND builtin = ${key})
      RETURNING id`)];
    if (made.length) await putModules(tx, Number(made[0]!.id), USER_ROLE_DEFAULTS[key]);
  }
}

export interface RoleHolder { name: string; employeeId: string; how: 'hand' | 'automatic' }

/** Who holds each role today. The count and the list are this one answer. */
export async function holdersByRole(
  tx: Tx, roles: readonly { id: number; builtin: BuiltInUserRole | null }[],
): Promise<Map<number, RoleHolder[]>> {
  const people = await tx.execute<{
    full_name: string; employee_id: string | null; user_role_id: number | null;
    confirmation_date: string | null; years_of_service: number | null;
  }>(sql`
    SELECT p.full_name, p.employee_id, p.user_role_id, ${CONFIRMATION_DATE} AS confirmation_date, p.years_of_service
    FROM public.onehr_ye_person p
    WHERE p.tenant_id = app.current_tenant_id() AND p.left_at IS NULL
      AND COALESCE(p.role, '') <> 'admin' AND COALESCE(p.is_demo::int, 0) = 0
    ORDER BY p.full_name, p.employee_id`);
  const service = [...await tx.execute(sql`SELECT 1 FROM public.onehr_ye_app_setting
    WHERE tenant_id = app.current_tenant_id() AND key = 'urole_service_counts' AND value = '1'`)].length > 0;
  const known = new Set(roles.map((r) => r.id));
  const builtin = new Map(roles.filter((r) => r.builtin).map((r) => [r.builtin!, r.id]));
  const today = todayInKualaLumpur();
  const holders = new Map<number, RoleHolder[]>();
  for (const p of people) {
    const given = p.user_role_id === null ? null : Number(p.user_role_id);
    const id = given !== null && known.has(given) ? given : builtin.get(automaticUserRole(
      { confirmationDate: p.confirmation_date, yearsOfService: p.years_of_service }, today, service));
    if (id === undefined) continue;
    const row: RoleHolder = { name: p.full_name, employeeId: p.employee_id ?? '', how: given === id ? 'hand' : 'automatic' };
    const list = holders.get(id);
    if (list) list.push(row); else holders.set(id, [row]);
  }
  return holders;
}

/** Every role, retired ones too, so a person still pointing at one is counted against it. */
export async function readRoles(tx: Tx): Promise<UserRoleRow[]> {
  const rows = [...await tx.execute<{
    id: number; builtin: BuiltInUserRole | null; name: string | null; retired: boolean; modules: string[] | null;
  }>(sql`
    SELECT r.id, r.builtin, r.name, r.retired_at IS NOT NULL AS retired,
      (SELECT jsonb_agg(m.module ORDER BY m.module) FROM public.onehr_ye_user_role_module m
        WHERE m.tenant_id = r.tenant_id AND m.role_id = r.id) AS modules
    FROM public.onehr_ye_user_role r
    WHERE r.tenant_id = app.current_tenant_id()
    ORDER BY CASE r.builtin WHEN 'full' THEN 0 WHEN 'basic' THEN 1 ELSE 2 END, r.id`)];
  const holders = await holdersByRole(tx, rows.map((r) => ({ id: Number(r.id), builtin: r.builtin })));
  return rows.map((r) => {
    const id = Number(r.id);
    const name = r.name ?? BUILTINS.find(([key]) => key === r.builtin)?.[1] ?? `Role ${id}`;
    const modules = r.modules ?? [];
    return {
      id, builtin: r.builtin, name, retired: r.retired, modules, people: holders.get(id)?.length ?? 0,
      stamp: userRoleStamp(name, r.retired, modules),
    };
  });
}

/** The people behind one role's count. Null: not the super admin. */
export async function listRoleHolders(session: SessionContext, roleId: number): Promise<RoleHolder[] | null> {
  if (!isSuperSession(session)) return null;
  return withTenant(session, async (tx) => {
    const roles = await readRoles(tx);
    return (await holdersByRole(tx, roles)).get(roleId) ?? [];
  });
}

/** Retired roles are left out. Null: not the super admin. */
export async function listUserRoles(session: SessionContext): Promise<UserRoleRow[] | null> {
  if (!isSuperSession(session)) return null;
  return withTenant(session, async (tx) => {
    await lockRoles(tx);
    await ensureBuiltInRoles(tx);
    return (await readRoles(tx)).filter((r) => !r.retired);
  });
}

async function superWrite(session: SessionContext, fn: (tx: Tx) => Promise<RoleResult>): Promise<RoleResult> {
  if (!isSuperSession(session)) return { ok: false, message: NOT_YOURS };
  return withTenant(session, async (tx) => {
    await lockRoles(tx);
    await ensureBuiltInRoles(tx);
    return fn(tx);
  });
}

/** The role as it is now, refused when it is gone or the page that sent the change is out of date. */
async function current(tx: Tx, roleId: number, stamp: string): Promise<UserRoleRow | RoleResult> {
  const role = (await readRoles(tx)).find((r) => r.id === roleId);
  if (!role || role.retired) return { ok: false, message: GONE };
  if (role.stamp !== stamp) {
    return { ok: false, message: `Someone changed ${role.name} after you opened it, so nothing was saved. Here is how it is now: make your change again.` };
  }
  return role;
}

export async function saveUserRoleTicks(
  session: SessionContext, input: { roleId: number; stamp: string; shown: readonly string[]; ticked: readonly string[] },
): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const role = await current(tx, input.roleId, input.stamp);
    if ('ok' in role) return role;
    const plan = planUserTicks(role.modules, input.shown, input.ticked);
    if (!plan.ok) return plan;
    if (!plan.add.length && !plan.remove.length) return { ok: true, message: 'Nothing changed.' };
    for (const module of plan.remove) {
      await tx.execute(sql`DELETE FROM public.onehr_ye_user_role_module
        WHERE tenant_id = app.current_tenant_id() AND role_id = ${role.id} AND module = ${module}`);
    }
    await putModules(tx, role.id, plan.add);
    await audit(tx, session, 'user_role_access',
      `${role.name} (${holderWords(role.people)}): ${moduleWords(plan.before)}; now ${moduleWords(plan.after)}`);
    return { ok: true, message: `Saved ${role.name}. It applies from their next click.` };
  });
}

async function nameTaken(tx: Tx, name: string, butId: number | null): Promise<boolean> {
  return (await readRoles(tx)).some((r) => r.id !== butId && r.name.toLowerCase() === name.toLowerCase());
}

/** A new role opens what Basic does today; nobody holds it. */
export async function addUserRole(session: SessionContext, input: { name: string }): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const name = cleanRoleName(input.name);
    if (!name || name.length > 60) return { ok: false, message: BAD_NAME };
    if (await nameTaken(tx, name, null)) return { ok: false, message: `There's a role called ${name} already.` };
    const basic = (await readRoles(tx)).find((r) => r.builtin === 'basic');
    const made = [...await tx.execute<{ id: number }>(sql`
      INSERT INTO public.onehr_ye_user_role (tenant_id, id, name)
      VALUES (app.current_tenant_id(), ${nextId}, ${name}) RETURNING id`)];
    await putModules(tx, Number(made[0]!.id), basic?.modules ?? []);
    await audit(tx, session, 'user_role_add', `${name}: a new user role, starting with ${moduleWords(basic?.modules ?? [])}`);
    return { ok: true, message: `Added ${name}. It opens what Basic does to start.` };
  });
}

export async function renameUserRole(session: SessionContext, input: { roleId: number; stamp: string; name: string }): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const role = await current(tx, input.roleId, input.stamp);
    if ('ok' in role) return role;
    if (role.builtin) return { ok: false, message: 'A built-in role keeps its name.' };
    const name = cleanRoleName(input.name);
    if (!name || name.length > 60) return { ok: false, message: BAD_NAME };
    if (name === role.name) return { ok: true, message: 'Nothing changed.' };
    if (await nameTaken(tx, name, role.id)) return { ok: false, message: `There's a role called ${name} already.` };
    await tx.execute(sql`UPDATE public.onehr_ye_user_role SET name = ${name}
      WHERE tenant_id = app.current_tenant_id() AND id = ${role.id}`);
    await audit(tx, session, 'user_role_rename', `${role.name}: renamed ${name}`);
    return { ok: true, message: `Renamed ${role.name} to ${name}.` };
  });
}

/** Refused while anyone still with the company is given it, admins and demo accounts too. */
export async function retireUserRole(session: SessionContext, input: { roleId: number; stamp: string }): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    const role = await current(tx, input.roleId, input.stamp);
    if ('ok' in role) return role;
    if (role.builtin) return { ok: false, message: 'A built-in role stays.' };
    const [held] = [...await tx.execute<{ n: number; uncounted: number }>(sql`SELECT count(*)::int AS n,
      count(*) FILTER (WHERE COALESCE(role, '') = 'admin' OR COALESCE(is_demo::int, 0) <> 0)::int AS uncounted
      FROM public.onehr_ye_person
      WHERE tenant_id = app.current_tenant_id() AND user_role_id = ${role.id} AND left_at IS NULL`)];
    const n = Number(held?.n ?? 0);
    const uncounted = Number(held?.uncounted ?? 0);
    if (n > 0) {
      const beyond = uncounted === 0 ? '' : ` The number on this page leaves out admin and demo accounts, and ${
        uncounted === n ? (n === 1 ? 'this is one' : 'these are all such accounts') : `${uncounted} of these ${uncounted === 1 ? 'is one' : 'are such accounts'}`}.`;
      return { ok: false, message: `${holderWords(n)} still ${n === 1 ? 'has' : 'have'} ${role.name}: give them another role first.${beyond}` };
    }
    await tx.execute(sql`UPDATE public.onehr_ye_user_role SET retired_at = now()
      WHERE tenant_id = app.current_tenant_id() AND id = ${role.id}`);
    await audit(tx, session, 'user_role_retire', `${role.name}: retired (nobody held it)`);
    return { ok: true, message: `Retired ${role.name}.` };
  });
}
