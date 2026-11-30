/** Who may open Reward Desk › Activity (board efe64e48 / f156ce40): any whole-group Rewards role, a Group Rewards, CTRO,
 * Executive Chairman, PBP or Payroll seat on a live review, or a Rewards configuration reader or editor. The Activity
 * page (packs/rewards/team-review.ts) and the menu facts (packs/rewards/access-policy.ts) both use this one predicate.
 * Kept free of other pack imports so the menu read does not pull the Team Review module. */
import {sql} from 'drizzle-orm';
export const REWARD_ACTIVITY_ACCESS_SQL=sql`(exists(select 1 from app.reward_current_group_roles())
 or exists(select 1 from reward_unit u where u.tenant_id=app.current_tenant_id() and u.deleted_at is null
  and array(select app.reward_roles(u.id))::text[]&&array['gr','ctro','ec','pbp','payroll'])
 or app.reward_config_library_viewer() or app.reward_config_editor_anywhere())`;
