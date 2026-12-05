/** Who may open Reward Desk › Activity (board efe64e48 / f156ce40): any whole-group Rewards role, a Group Rewards, CTRO,
 * Executive Chairman, PBP or Payroll seat on a live review, or a Rewards configuration reader or editor. The Activity
 * page (packs/rewards/team-review.ts) and the menu facts (packs/rewards/access-policy.ts) both use this one predicate.
 * Board ab2ec873: narrowed by the activity.view row in Access (packs/rewards/page-rows.ts), so switching the row off
 * for a role hides the menu line and the page refuses a typed link (including the old change-log address).
 * Kept free of other pack imports (page-rows reads only the pure grid catalogue) so the menu read does not pull the
 * Team Review module.
 * Boards 5932fc04 + 8144aa3b: the Group ER contact (and whole-group Group Rewards / HR Admin) also opens Activity, where
 * it sees the IR / ER case change log only (app.reward_config_change_visible, migration 8410). */
import {sql} from 'drizzle-orm';
import {rewardPageRowSql} from './page-rows';
export const REWARD_ACTIVITY_ACCESS_SQL=sql`((exists(select 1 from app.reward_current_group_roles())
 or exists(select 1 from reward_unit u where u.tenant_id=app.current_tenant_id() and u.deleted_at is null
  and array(select app.reward_roles(u.id))::text[]&&array['gr','ctro','ec','pbp','payroll'])
 or app.reward_config_library_viewer() or app.reward_config_editor_anywhere()
 or coalesce(app.reward_er_case_allowed(),false))
 and ${rewardPageRowSql('activity.view')})`;
