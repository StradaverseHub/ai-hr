// One person's user role (OneHR `_user_role_give`, `admin_person_user_role`). The super admin's alone. Only the role given
// by hand is stored; Automatic is worked out from the confirmation date on their employment record, which Personnel owns.
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { automaticUserRole } from './access-user-role';
import { CONFIRMATION_DATE } from './person-user-role-sql';
import { audit, isSuperSession, NOT_YOURS, type RoleResult } from './role-admin-service';
import { moduleWords } from './user-role-admin-model';
import { ensureBuiltInRoles, lockRoles, readRoles, type UserRoleRow } from './user-role-admin-service';

export interface PersonUserRole {
  name: string;
  /** The role given by hand; null when Automatic. */
  givenRoleId: number | null;
  roleName: string;
  automaticName: string;
  confirmationDate: string | null;
  /** Full today by length of service, not by a confirmation date. */
  byService: boolean;
  options: { id: number; name: string; opens: string }[];
  stamp: string;
}

interface Row {
  id: number; full_name: string; employee_id: string | null; user_role_id: number | null;
  confirmation_date: string | null; years_of_service: number | null;
}

const NOT_LISTED = "This person isn't on OneHR's people list, so no user role can be given here. Nothing was saved.";
const CHOOSE = 'Choose a user role from the list.';

async function find(tx: Tx, who: { employmentId: string } | { onehrId: number }): Promise<Row | null> {
  const match = 'employmentId' in who ? sql`p.employment_id = ${who.employmentId}::uuid` : sql`p.id = ${who.onehrId}`;
  const rows = [...await tx.execute<Row & Record<string, unknown>>(sql`
    SELECT p.id, p.full_name, p.employee_id, p.user_role_id, ${CONFIRMATION_DATE} AS confirmation_date, p.years_of_service
    FROM public.onehr_ye_person p
    WHERE p.tenant_id = app.current_tenant_id() AND p.left_at IS NULL AND COALESCE(p.role, '') <> 'admin' AND ${match}
    LIMIT 2`)];
  return rows.length === 1 ? rows[0]! : null;
}

export const serviceCounts = async (tx: Tx): Promise<boolean> => [...await tx.execute(sql`SELECT 1 FROM public.onehr_ye_app_setting
  WHERE tenant_id = app.current_tenant_id() AND key = 'urole_service_counts' AND value = '1'`)].length > 0;

async function describe(tx: Tx, row: Row, roles: readonly UserRoleRow[]) {
  const service = await serviceCounts(tx);
  const today = todayInKualaLumpur();
  const automatic = automaticUserRole(
    { confirmationDate: row.confirmation_date, yearsOfService: row.years_of_service }, today, service);
  const byDate = automaticUserRole({ confirmationDate: row.confirmation_date, yearsOfService: null }, today, false);
  const given = row.user_role_id === null ? undefined : roles.find((r) => r.id === Number(row.user_role_id));
  const automaticRole = roles.find((r) => r.builtin === automatic);
  return {
    given, automaticName: automaticRole?.name ?? (automatic === 'full' ? 'Full' : 'Basic'),
    byService: automatic === 'full' && byDate !== 'full',
  };
}

const stampOf = (row: Row): string => JSON.stringify([row.user_role_id, row.confirmation_date]);

/** Null: not the super admin, or not a person OneHR gives roles to. */
export async function readPersonUserRole(session: SessionContext, employmentId: string): Promise<PersonUserRole | null> {
  if (!isSuperSession(session)) return null;
  return withTenant(session, async (tx) => {
    const row = await find(tx, { employmentId });
    if (!row) return null;
    await lockRoles(tx);
    await ensureBuiltInRoles(tx);
    const roles = await readRoles(tx);
    const { given, automaticName, byService } = await describe(tx, row, roles);
    return {
      name: row.full_name, givenRoleId: given?.id ?? null, roleName: given?.name ?? automaticName, automaticName,
      confirmationDate: row.confirmation_date?.slice(0, 10) ?? null, byService,
      options: roles.filter((r) => !r.retired).map((r) => ({ id: r.id, name: r.name, opens: moduleWords(r.modules) || 'nothing' })),
      stamp: stampOf(row),
    };
  });
}

/**
 * THE writer of a role given by hand, for this page and for any other action that gives one in its own transaction
 * (a newly seated BG CEO). `roleId` null: back to Automatic. The database lets only the super admin's session write.
 */
export async function giveUserRoleTx(
  tx: Tx, session: SessionContext, onehrId: number, roleId: number | null, reason: string,
): Promise<RoleResult> {
  if (!isSuperSession(session)) return { ok: false, message: NOT_YOURS };
  await lockRoles(tx);
  await ensureBuiltInRoles(tx);
  const row = await find(tx, { onehrId });
  if (!row) return { ok: false, message: NOT_LISTED };
  const roles = await readRoles(tx);
  const chosen = roleId === null ? null : roles.find((r) => r.id === roleId && !r.retired);
  if (chosen === undefined) return { ok: false, message: CHOOSE };
  const { given, automaticName } = await describe(tx, row, roles);
  if ((chosen?.id ?? null) === (given?.id ?? null)) return { ok: true, message: `${row.full_name}'s user role is unchanged.` };
  await tx.execute(sql`UPDATE public.onehr_ye_person SET user_role_id = ${chosen?.id ?? null}
    WHERE tenant_id = app.current_tenant_id() AND id = ${row.id}`);
  const before = `${given?.name ?? automaticName} (${given ? 'by hand' : 'automatic'})`;
  const after = `${chosen?.name ?? automaticName} (${chosen ? 'by hand' : 'automatic'})`;
  await audit(tx, session, 'user_role_set',
    `${row.full_name} (${row.employee_id ?? ''}): user role ${after}; was ${before}; reason: ${reason}`);
  return { ok: true, message: `${row.full_name}'s user role is now ${after}.` };
}

export async function setPersonUserRole(
  session: SessionContext, input: { employmentId: string; roleId: number | null; reason: string; stamp: string },
): Promise<RoleResult> {
  if (!isSuperSession(session)) return { ok: false, message: NOT_YOURS };
  const reason = input.reason.trim();
  if (!reason || reason.length > 300) return { ok: false, message: 'Say why (up to 300 characters). Nothing was saved.' };
  return withTenant(session, async (tx) => {
    await lockRoles(tx);
    const row = await find(tx, { employmentId: input.employmentId });
    if (!row) return { ok: false, message: NOT_LISTED };
    if (stampOf(row) !== input.stamp) {
      return { ok: false, message: `Someone changed ${row.full_name}'s role or confirmation date after you opened this page, so nothing was saved. Here is how it is now: make your change again.` };
    }
    return giveUserRoleTx(tx, session, Number(row.id), input.roleId, reason);
  });
}
