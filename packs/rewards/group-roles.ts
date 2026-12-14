import 'server-only';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { companyTree } from '../../core/read';
import { rewardCompanyBusinessGroup } from './company-picker';
import { withRewardsTenant } from '../../core/module-gate';
import type { SessionContext } from '../../db/client';

export const wholeGroupRewardRoles = ['gr', 'ctro', 'ec'] as const;
export type WholeGroupRewardRole = (typeof wholeGroupRewardRoles)[number];

export function rewardGroupRoleDirectory(session: SessionContext) {
  return withRewardsTenant(session, tx => tx.execute<{
    userId: string;
    name: string;
    role: WholeGroupRewardRole;
    active: boolean;
    eligible: boolean;
    revision: number;
  }>(sql`
    select user_id as "userId", name, role, active, eligible, revision
    from app.reward_group_role_directory()
  `));
}

export function saveRewardGroupRole(session: SessionContext, raw: unknown) {
  const grant = z.object({
    userId: z.uuid(),
    role: z.enum(wholeGroupRewardRoles),
    active: z.boolean(),
    revision: z.number().int().nonnegative(),
    reason: z.string().trim().min(10).max(2000),
  }).strict().parse(raw);

  return withRewardsTenant(session, tx => tx.execute(sql`
    select app.reward_save_group_role(
      ${grant.userId}::uuid, ${grant.role}, ${grant.active}, ${grant.revision}, ${grant.reason}
    )
  `));
}

export function rewardWholeGroupPlans(session: SessionContext) {
  return withRewardsTenant(session, tx => tx.execute<{
    id: string;
    cycle: string;
    year: number;
    snapshot: string;
    state: 'draft' | 'pending' | 'approved';
    companies: string[];
  }>(sql`
    select plan_id as id, cycle_name as cycle, year, snapshot_date::text as snapshot, state, companies
    from app.reward_whole_group_plan_catalogue()
  `));
}

export async function rewardReviewCompanyGroups(session: SessionContext, companyIds: readonly string[]): Promise<Record<string, { groupId: string; groupName: string }>> {
  if (!companyIds.length) return {};
  const tree = await companyTree(session);
  return Object.fromEntries(companyIds.flatMap(companyId => {
    const group = rewardCompanyBusinessGroup(companyId, tree);
    return group ? [[companyId, group] as const] : [];
  }));
}

/** Board 6b85f06a: the companies whose Rewards configuration the viewer edits, from Rewards grants only (one statement:
 *  app.reward_config_editor_companies, the same answer the change-log read rule uses). Replaces the Security Center
 *  administrator's companies as the fallback of pages such as Earlier plans. */
export function rewardConfigEditorCompanies(session: SessionContext) {
  return withRewardsTenant(session, tx => tx.execute<{ id: string; name: string }>(sql`
    select c.id, c.legal_name as name from company c
    where c.tenant_id=app.current_tenant_id() and c.id = any(app.reward_config_editor_companies())
    order by c.legal_name, c.id
  `));
}

export function rewardWholeGroupSetupCompanies(session: SessionContext) {
  return withRewardsTenant(session, tx => tx.execute<{ id: string; name: string }>(sql`
    select c.id, c.legal_name as name from company c
    where c.tenant_id=app.current_tenant_id()
      and app.reward_setup_allowed(NULL, 'manage')
    order by c.legal_name, c.id
  `));
}

/** Board df0567ea: the people the Access Users form offers for Group Rewards, HR Admin (Rewards), CTRO and Executive
 *  Chairman, and whether the viewer may grant them. Two bounded statements: the database answers only for a holder of full
 *  set-up rights (Group Rewards, HR Admin (Rewards) or CTRO for the whole group), or (board 6b85f06a) a group administrator
 *  through the first set-up door while the company group has no current Group Rewards; everyone else gets no people. */
export function rewardGroupGrantEntry(session: SessionContext) {
  return withRewardsTenant(session, async tx => {
    const [gate] = await tx.execute<{ full: boolean; bootstrap: boolean }>(sql`
      select coalesce(app.reward_full_config_admin(), false) as full, coalesce(app.reward_access_bootstrap_allowed(), false) as bootstrap`);
    const people = gate?.full || gate?.bootstrap
      ? await tx.execute<{ id: string; name: string; email: string | null }>(sql`select user_id as id, name, email from app.reward_group_grant_people()`)
      : [];
    return { full: !!gate?.full, bootstrap: !!gate?.bootstrap, people: [...people] };
  });
}
