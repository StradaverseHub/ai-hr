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
import { SCOPE_ROLE } from './core-intake';
import { onehrGrants, sessionGrants } from './core-intake-store';
import { peopleLink } from './people-link';

type MyAccess = {
  adminRole: { scopeKind: AdminScopeKind; items: string[] } | null;
  abilitiesOff: string[];
  userRole: { confirmationDate: string | null; yearsOfService: number | null; modules: string[] | null } | null;
  builtinModules?: Partial<Record<'full' | 'basic', string[]>>;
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
  const scoped = (await onehrGrants(tx, session)).some((g) => g.role === SCOPE_ROLE);
  // `adminItemsFor` asks only whether there is a scope; the name follows the role's kind.
  const grant = !scoped ? null : mine.adminRole?.scopeKind === 'units' ? 'bu' : 'bg';
  return adminItemsFor({ isSuper: superOf(session), grant, stored: mine.adminRole }, areas);
}

/** Who is changing a leader seat: super or not, their ticks, their role's kind and the companies they manage. */
export async function loadSeatAuthority(tx: Tx, session: SessionContext): Promise<{
  isSuper: boolean; items: ReadonlySet<AdminItem>; scopeKind: AdminScopeKind | null; companyIds: ReadonlySet<string>;
}> {
  const mine = await readMine(tx);
  const companyIds = new Set((await onehrGrants(tx, session)).filter((g) => g.role === SCOPE_ROLE).map((g) => g.companyId as string));
  return { isSuper: superOf(session), items: await loadAdminItems(tx, session), scopeKind: mine?.adminRole?.scopeKind ?? null, companyIds };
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
    // No hand role: the built-in role's own ticks, the start-up set only where that role has no row yet.
    userRoleModules: person?.modules ? new Set(person.modules)
      : mine.builtinModules?.[automatic] ? new Set(mine.builtinModules[automatic]) : USER_ROLE_DEFAULTS[automatic],
    areas,
  });
}
