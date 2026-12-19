/** cd72f915 — the one owner of the unit roles a review needs before it can be submitted or approved.
 *  Submission (decideRewardUnit), access maintenance (prepareAccess) and every coverage projection read it here. */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import { appUser, person, rewardMember, rewardUnit } from '../../db/schema';
import { rewardRoles, type RewardEntry, type RewardRole } from './model';
import { offcycleRoute, type OffcycleDetails, type RewardKind } from './offcycle';
import {ORGANISATION_NAME_DEFAULTS} from '../../lib/organisation-names';
/** Board 3c752416: the head of the business_unit level, as the default organisation names call it (BG CEO). */
const BG_CEO=ORGANISATION_NAME_DEFAULTS.en['role.businessGroupCeo'];
export const annualRewardRoute: readonly RewardRole[] = ['bu', 'bg', 'gr', 'ctro', 'ec'];
/** Server-message labels; the screens use the localized rewards.roles.* keys. */
export const rewardRoleLabels: Record<RewardRole, string> = { bu: 'Company CEO', bg: `${BG_CEO} / authorised proxy`, gr: 'Group Rewards', ctro: 'CTRO', ec: 'Executive Chairman', pbp: 'PBP', payroll: 'Payroll handoff' };
export type RewardCoverageUnit = { kind: RewardKind; offcycle?: OffcycleDetails | null };
/** Approval route plus the payroll handoff. Off-cycle EC depends on the entries (grade 22+, EC confidentiality);
 *  a caller that cannot read the roster passes none and gets the route its stored request details imply. */
export function rewardRequiredRoles(unit: RewardCoverageUnit, entries: RewardEntry[] = []): RewardRole[] {
    const route = unit.kind === 'annual' ? annualRewardRoute : offcycleRoute(unit.kind, unit.offcycle ?? { exceptionReason: '', bgOrigin: false }, entries);
    return [...route, 'payroll'];
}
/** A seat counts only while its login is neither archived nor blocked (suspended, past last working day). */
export const activeRewardLogin = () => and(isNull(appUser.archivedAt), sql `not app.login_blocked(${appUser.id})`);
export const missingRewardRoles = (required: readonly RewardRole[], active: readonly { role: string }[]) => required.filter(role => !active.some(m => m.role === role));
export function wholeGroupCoverageTx(tx: Tx, unitId: string) {
    return tx.execute<{ role: RewardRole }>(sql`select app.reward_group_coverage_roles(${unitId}::uuid) as role`);
}
/** wholeGroup: an active, eligible whole-group grant (Group Rewards, CTRO, Executive Chairman) covers this role for the
 *  unit (app.reward_group_coverage_roles; board 5785648f). Names come from the group-holder directory, not from here. */
export type RewardRoleCoverage = { role: RewardRole; required: boolean; wholeGroup: boolean; activeHolders: { userId: string; name: string | null; email: string | null }[] };
export type RewardUnitCoverage = { unitId: string; roles: RewardRoleCoverage[]; missing: RewardRole[] };
/** Per-unit coverage for units the caller can already read (RLS decides). No roster or pay fact is loaded. */
export async function rewardUnitCoverage(tx: Tx, unitIds: string[]): Promise<RewardUnitCoverage[]> {
    if (!unitIds.length) return [];
    const units = await tx.select({ id: sql<string>`${rewardUnit.id}`, kind: sql<typeof rewardUnit.$inferSelect.kind>`${rewardUnit.kind}`, offcycle: sql<typeof rewardUnit.$inferSelect.offcycle>`${rewardUnit.offcycle}` }).from(sql`app.reward_maintenance_units(NULL::uuid,false) as reward_unit`).where(inArray(rewardUnit.id, unitIds));
    const holders = await tx.select({ unitId: rewardMember.unitId, role: rewardMember.role, userId: rewardMember.userId, name: person.fullName, email: person.primaryEmail }).from(rewardMember).innerJoin(appUser, and(eq(appUser.id, rewardMember.userId), eq(appUser.tenantId, rewardMember.tenantId))).leftJoin(person, and(eq(person.id, appUser.personId), sql `app.access_workforce_person(${person.id}, 'workforce.view')`)).where(and(inArray(rewardMember.unitId, unitIds), sql`app.reward_member_eligible(${rewardMember.id})`)).orderBy(asc(person.fullName), asc(appUser.id));
    const coverage = await tx.execute<{ unitId: string; role: RewardRole }>(sql`
      select id as "unitId", app.reward_group_coverage_roles(id) as role
      from app.reward_maintenance_units(NULL::uuid,false) where id = any(array[${sql.join(units.map(u => sql`${u.id}::uuid`), sql`, `)}]::uuid[])
    `);
    const byId = new Map(units.map(u => [u.id, u]));
    return unitIds.filter(id => byId.has(id)).map(unitId => {
        const required = rewardRequiredRoles(byId.get(unitId)!), mine = holders.filter(h => h.unitId === unitId), group = coverage.filter(row => row.unitId === unitId);
        const roles = rewardRoles.map(role => ({ role, required: required.includes(role), wholeGroup: group.some(row => row.role === role), activeHolders: mine.filter(h => h.role === role).map(({ userId, name, email }) => ({ userId, name, email })) }));
        return { unitId, roles, missing: missingRewardRoles(required, [...mine, ...group]) };
    });
}
/** Board 5785648f: the whole-group Group Rewards, CTRO and Executive Chairman holders for the Access Users table, its
 *  count and its coverage names. One statement; the database returns rows only to people who administer Rewards access
 *  (full set-up rights, an eligible per-review Group Rewards seat, or the first set-up door) and none to anyone else.
 *  Board df0567ea (8120): also HR Admin (Rewards), each grant's dates and reason and old company-scoped set-up grants
 *  (source 'setup'). Board 6b85f06a (9010): Security Center roles are not listed (they give no Rewards access). */
export type RewardGroupRoleHolder = { userId: string; name: string; email: string | null; role: 'gr' | 'ctro' | 'ec' | 'hr_admin'; active: boolean; eligible: boolean;
  revision: number; changedOn: string | null; validFrom: string | null; validTo: string | null; reason: string | null; source: 'grant' | 'setup';
  setupId: string | null; companyId: string | null; companyName: string | null; current: boolean };
export function rewardGroupRoleHoldersTx(tx: Tx) {
    return tx.execute<RewardGroupRoleHolder>(sql`select user_id as "userId", name, email, role, active, eligible, revision, changed_on::text as "changedOn",
      valid_from::text as "validFrom", valid_to::text as "validTo", reason, source, setup_id as "setupId", company_id as "companyId", company_name as "companyName",
      is_current as "current" from app.reward_access_group_holders()`);
}
/** A whole-group holder counts (users count, coverage) only while the grant is current (active and within its dates) and
 *  the person is eligible. */
export const rewardGroupHolderActive = (h: Pick<RewardGroupRoleHolder, 'current' | 'eligible'>) => h.current && h.eligible;
