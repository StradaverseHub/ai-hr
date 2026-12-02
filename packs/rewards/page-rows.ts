/** Board ab2ec873 (Reward Desk v42 menu): five Reward Desk pages follow their own Role permissions row in Access.
 *
 *  Off-Cycle (offcycle.view), Activity (activity.view), Data Centre (datacentre.view), Eligibility & dates
 *  (eligibility.manage) and Budget (budget.view) were added to the grid by f156ce40 (migration 7730) without a reader.
 *  This fragment is that reader. It is used by the menu facts (packs/rewards/access-policy.ts) and inside each page's
 *  own authority statement, so a row switched off hides the menu line and the page refuses a typed link through the
 *  same predicate, in the statement the page already runs (no extra read).
 *
 *  The row governs the Rewards roles it gives a level to (its default is not "—"; the other roles have no option in the
 *  grid). For a viewer who holds at least one of those roles, the widest level among them must be View only or Full,
 *  as app.reward_actor_page_level reads the configuration rows. A viewer who holds none of them keeps the page's own
 *  access path unchanged (for example a PBP on Data Centre, whose Data check access is the PBP seat predicate inside
 *  app.reward_data_check, or a configuration editor without a seat on Activity). Constant cost: one
 *  app.reward_actor_holds_role call per governed role, never a call per review. */
import {sql,type SQL} from 'drizzle-orm';
import {rewardAccessRoles,rewardDefaultLevel} from './access-policy-model';

export type RewardPageRow='offcycle.view'|'budget.view'|'activity.view'|'datacentre.view'|'eligibility.manage';

/** The roles whose cell in the row can open the page (a default other than "—"). */
export function rewardPageRowRoles(row:RewardPageRow):string[]{
 return rewardAccessRoles.filter(role=>rewardDefaultLevel(role,row)!=='none');
}

/** SQL boolean: the viewer's saved level in the row allows the page (see the module note). */
export function rewardPageRowSql(row:RewardPageRow):SQL{
 const roles=rewardPageRowRoles(row).join(',');
 return sql`coalesce((select bool_or(app.reward_level_rank(app.reward_role_level(r.role,${row}::text))>=1)
  from unnest(string_to_array(${roles}::text,',')) as r(role) where app.reward_actor_holds_role(r.role)),true)`;
}
