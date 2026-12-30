/**
 * Loads the one access answer for a request. Two reads whatever the size of the group: `peopleLink`, and the caller's own
 * settings from `app.onehr_my_access()` (12510), which answers only for the signed-in person. Empty settings tables mean
 * the code's defaults: BG and BU admins View only, every leader ability on, Full or Basic by the confirmation date.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { createAccess, type Access } from './access';
import { LEADER_ABILITIES } from './access-leader';
import { adminItemsFor, AREAS_OFF, type AdminItem, type AdminScopeKind, type AreaSwitches } from './access-admin-items';
import { automaticUserRole, USER_ROLE_DEFAULTS } from './access-user-role';
import { ADMIN_GRANT_ROLES } from './core-intake';
import { sessionGrants } from './core-intake-store';
import { peopleLink } from './people-link';

type MyAccess = {
  adminRole: { scopeKind: AdminScopeKind; items: string[] } | null;
  abilitiesOff: string[];
  userRole: { confirmationDate: string | null; yearsOfService: number | null; modules: string[] | null } | null;
  serviceCounts: boolean;
};

async function readMine(tx: Tx): Promise<MyAccess | null> {
  const rows = await tx.execute<{ mine: MyAccess | null }>(sql`SELECT app.onehr_my_access() AS mine`);
  return [...rows][0]?.mine ?? null;
}
const superOf = (session: SessionContext): boolean =>
  sessionGrants(session).some((g) => g.role === 'super_admin' && g.companyId === null);

/** The caller's admin ticks alone, for a large admin list that must not load the whole people snapshot. */
export async function loadAdminItems(tx: Tx, session: SessionContext, areas: AreaSwitches = AREAS_OFF): Promise<ReadonlySet<AdminItem>> {
  const mine = await readMine(tx);
  if (!mine) return new Set();
  const scoped = sessionGrants(session).some((g) => g.companyId !== null && ADMIN_GRANT_ROLES.has(g.role));
  const grant = scoped.has('bg_admin') ? 'bg' : scoped.has('bu_admin') ? 'bu' : null;
  return adminItemsFor({ isSuper: superOf(session), grant, stored: mine.adminRole }, areas);
}

export async function loadAccess(tx: Tx, session: SessionContext, areas: AreaSwitches = AREAS_OFF): Promise<Access> {
  const link = await peopleLink(tx, session);
  const mine = await readMine(tx);
  // No answer (a blocked sign-in, or OneHR switched off for the tenant): nobody, whatever the session says.
  if (!mine) {
    return createAccess({
      link, isSuper: false, stored: { scopeKind: 'learning', items: [] },
      abilitiesOff: new Set(Object.keys(LEADER_ABILITIES)), userRoleModules: new Set(), areas,
    });
  }
  const person = mine.userRole;
  const automatic = automaticUserRole(
    { confirmationDate: person?.confirmationDate ?? null, yearsOfService: person?.yearsOfService ?? null },
    todayInKualaLumpur(), mine.serviceCounts,
  );
  return createAccess({
    link,
    isSuper: superOf(session),
    stored: mine.adminRole,
    abilitiesOff: new Set(mine.abilitiesOff),
    userRoleModules: person?.modules ? new Set(person.modules) : USER_ROLE_DEFAULTS[automatic],
    areas,
  });
}
