/**
 * The one answer to who may see or do what in OneHR. Every area asks this and never reads a role, a seat, a tick or a
 * switch itself. Pure: `access-store.ts` loads it. The database policies stay the last guard; nothing here widens them.
 *
 * Refusals are `string | null`: null = allowed, a string = the words to show.
 */
import {
  adminItemsFor, AREAS_OFF, hasItems, type AdminItem, type AdminScopeKind, type AreaSwitches,
} from './access-admin-items';
import { abilityRole, leaderRefusalOf, type AbilityRole, type LeaderAbility, type LeaderCycle } from './access-leader';
import { userRoleAllows, userRoleTakesPart, type UserRoleModule } from './access-user-role';
import { leaderSeesFinal, type LeaderRelation, type LeaderResultKind } from './core-permissions';
import type { PeopleLink } from './people-link';
import { scopeIsGroup } from './yearend-permissions';

/** Release 1 opens results to line managers, HODs and BU CEOs; release 2 to the person. */
export interface Release { toLeaders: boolean; toPerson: boolean }

export interface LeaderExtra {
  /** This caller moderates this KPI (`isModerator`, review-access.ts): a matrix manager is per KPI, not per person. */
  matrix?: boolean;
  /** The BU-tier scope being acted on, when there is one: a calibration group is not a BU CEO's seat. */
  tierScope?: unknown;
}

export interface Access {
  readonly link: PeopleLink;
  readonly isSuper: boolean;
  readonly adminItems: ReadonlySet<AdminItem>;
  /** The caller's own user role carries at least one part of the review. */
  readonly takesPart: boolean;
  relation(employmentId: string): 'self' | LeaderRelation | null;
  relations(employmentId: string): ReadonlySet<LeaderRelation>;
  admin(need: AdminItem | readonly AdminItem[]): boolean;
  adminFor(employmentId: string, need: AdminItem | readonly AdminItem[]): boolean;
  adminRefusal(need: AdminItem | readonly AdminItem[], employmentId?: string): string | null;
  /** The switch and the cycle only: which people it reaches is `leaderMay`. */
  leaderRefusal(ability: LeaderAbility, cycle: LeaderCycle): string | null;
  leaderMay(ability: LeaderAbility, employmentId: string, cycle: LeaderCycle, extra?: LeaderExtra): boolean;
  module(key: UserRoleModule): boolean;
  seesFinal(employmentId: string, kind: LeaderResultKind, release: Release): boolean;
}

export interface AccessInput {
  link: PeopleLink;
  isSuper: boolean;
  stored: { scopeKind: AdminScopeKind; items: readonly string[] } | null;
  abilitiesOff: ReadonlySet<string>;
  userRoleModules: ReadonlySet<string>;
  areas?: AreaSwitches;
}

/** The relation each kind of leader ability belongs to. A role with no relation on ai-hr yet reaches nobody. */
const ABILITY_RELATION: Readonly<Record<AbilityRole, LeaderRelation | null>> = {
  lm: 'lm', hod: 'hod', bu: 'buceo', bg: 'bgceo', gc: 'group', mx: null, cg: null, ec: null, csf: null, learn: null,
};
/** The read tick a final result needs from an admin who is not the super admin. */
const FINAL_ITEM: Readonly<Record<LeaderResultKind, AdminItem>> = { pm: 'pm.read', pot: 'f360.read', talent: 'calibration.read' };

export const ADMIN_REFUSAL = "Your admin role doesn't include this.";
export const ADMIN_SCOPE_REFUSAL = 'This person is outside your admin role.';

export function createAccess(p: AccessInput): Access {
  const { link, isSuper } = p;
  const grant = link.roles.includes('bg_admin') ? 'bg' : link.roles.includes('bu_admin') ? 'bu' : null;
  const adminItems = adminItemsFor({ isSuper, grant, stored: p.stored }, p.areas ?? AREAS_OFF);

  const admin: Access['admin'] = (need) => hasItems(isSuper, adminItems, need);
  /** Never themself, and never someone the session cannot name. A super admin with no staff record still reaches people. */
  const inScope = (id: string): boolean =>
    link.person(id) !== null && link.relationTo(id) !== 'self' && (isSuper || link.relationsTo(id).has('admin'));
  const leaderRefusal: Access['leaderRefusal'] = (ability, cycle) => leaderRefusalOf(ability, p.abilitiesOff, cycle);

  return {
    link, isSuper, adminItems,
    takesPart: userRoleTakesPart(p.userRoleModules),
    relation: (id) => link.relationTo(id),
    relations: (id) => link.relationsTo(id),
    admin,
    adminFor: (id, need) => admin(need) && inScope(id),
    adminRefusal: (need, id) => {
      if (!admin(need)) return ADMIN_REFUSAL;
      return id === undefined || inScope(id) ? null : ADMIN_SCOPE_REFUSAL;
    },
    leaderRefusal,
    leaderMay: (ability, id, cycle, extra = {}) => {
      if (leaderRefusal(ability, cycle) !== null || link.relationTo(id) === 'self') return false;
      const role = abilityRole(ability);
      if (role === 'mx') return extra.matrix === true;
      if (role === 'bu' && scopeIsGroup(extra.tierScope)) return false;
      const relation = ABILITY_RELATION[role];
      return relation !== null && link.relationsTo(id).has(relation);
    },
    module: (key) => userRoleAllows(p.userRoleModules, key),
    seesFinal: (id, kind, release) => {
      // The person never sees a talent status or a move, only their own final result once it is released to them.
      if (link.relationTo(id) === 'self') return kind !== 'talent' && release.toPerson;
      if (inScope(id) && admin(FINAL_ITEM[kind])) return true;
      return [...link.relationsTo(id)].some((r) => r !== 'admin' && leaderSeesFinal(r, kind, release.toLeaders));
    },
  };
}
