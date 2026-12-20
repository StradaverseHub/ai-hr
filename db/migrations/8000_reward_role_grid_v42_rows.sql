-- Board f156ce40 (Reward Desk v42 Access · Role permissions): the rows v42's grid has and the catalogue lacked, mirrored
-- from packs/rewards/access-policy-model.ts (rewardDefaultLevel / rewardLevelOptions / rewardCellLock), and Cycle
-- readiness narrowed by its new row. docs/adr/2026-11-30-reward-desk-limits-rules-access.md (decision 9).
--
-- New rows and their defaults (each default is v42's level for the role and the ceiling a saved cell may not exceed):
--   offcycle.view      Company CEO, BU CEO, Group Rewards Full; CTRO, EC, PBP team View only   (options Full / View / none)
--   budget.view        Group Rewards, CTRO, EC Full; PBP team View only                       (options Full / View / none)
--   activity.view      Group Rewards, CTRO, EC, PBP team, Payroll View only (Payroll: approvals only)
--   datacentre.view, readiness.manage, eligibility.manage   Group Rewards Full
--   approvalmatrix.view   Group Rewards View only
--   override.annual, override.midyear   CTRO, EC Full (on / off)
-- Every other role is none (no option). Existing rows, saved cells and versions are unchanged; a missing saved cell reads
-- its default, so no row is written here.
--
-- Owner-owned function replacements only (docs/SCALE-AND-RELEASE-RULES.md rule 9). Each body below is restated from its
-- latest definition on this base and changes only the marked lines:
--   app.reward_role_default_level      from 6100 (added the new rows' branches);
--   app.reward_role_level_options      from 6100 (offcycle.view and budget.view offer View only below Full);
--   app.reward_role_permission_locked  from 5520 (the new rows are editable rows);
--   app.reward_cycle_readiness_allowed from 7630 (also requires the Cycle readiness row at Full).
-- Nothing created or replaced by 7710 is touched. No table, policy, grant or row changes; CREATE OR REPLACE keeps each
-- function's owner and EXECUTE grants.
-- Rollback (manual, only if never relied upon): CREATE OR REPLACE the four bodies from 6100, 6100, 5520 and 7630.
CREATE OR REPLACE FUNCTION app.reward_role_default_level(wanted_role text,wanted_capability text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN r NOT IN('bu','bg','gr','ctro','ec','pbp','hr_admin','payroll') THEN 'none' ELSE CASE
  WHEN wanted_capability IN('access.manage','data.check','snapshot.refresh') THEN CASE WHEN r='gr' THEN 'full' ELSE 'none' END
  WHEN wanted_capability='plans.manage' THEN CASE WHEN r IN('gr','ctro','hr_admin') THEN 'full' WHEN r='ec' THEN 'view' ELSE 'none' END
  WHEN wanted_capability IN('salary.view','bonus.view','pat.manage') THEN CASE WHEN r IN('gr','ctro','hr_admin') THEN 'full' ELSE 'none' END
  WHEN wanted_capability IN('senior.manage','limits.view') THEN CASE r WHEN 'gr' THEN 'full' WHEN 'ctro' THEN 'view' WHEN 'ec' THEN 'view' ELSE 'none' END
  WHEN wanted_capability='restricted.view' THEN CASE WHEN r IN('gr','ctro','ec') THEN 'step' ELSE 'none' END
  WHEN wanted_capability='promotions.view' THEN CASE WHEN r='gr' THEN 'view' ELSE 'none' END
  WHEN wanted_capability IN('review.view','analytics.view','approvals.view','rules.view') THEN CASE WHEN r='hr_admin' THEN 'none' ELSE 'view' END
  WHEN wanted_capability='cases.decide' THEN CASE r WHEN 'bu' THEN 'step' WHEN 'gr' THEN 'full' ELSE 'none' END
  WHEN wanted_capability IN('figures.edit','notes.add','review.decide','review.batch') THEN CASE WHEN r='gr' THEN 'full' WHEN r IN('bu','bg','ctro','ec') THEN 'step' ELSE 'none' END
  WHEN wanted_capability='offcycle.raise' THEN CASE WHEN r='gr' THEN 'full' WHEN r IN('bu','bg') THEN 'step' ELSE 'none' END
  WHEN wanted_capability='offcycle.decide' THEN CASE WHEN r='gr' THEN 'full' WHEN r IN('bg','ctro','ec') THEN 'step' ELSE 'none' END
  -- 8000 (f156ce40): v42's remaining pages and the override switches.
  WHEN wanted_capability='offcycle.view' THEN CASE WHEN r IN('bu','bg','gr') THEN 'full' WHEN r IN('ctro','ec','pbp') THEN 'view' ELSE 'none' END
  WHEN wanted_capability='budget.view' THEN CASE WHEN r IN('gr','ctro','ec') THEN 'full' WHEN r='pbp' THEN 'view' ELSE 'none' END
  WHEN wanted_capability IN('datacentre.view','readiness.manage','eligibility.manage') THEN CASE WHEN r='gr' THEN 'full' ELSE 'none' END
  WHEN wanted_capability='activity.view' THEN CASE WHEN r IN('gr','ctro','ec','pbp','payroll') THEN 'view' ELSE 'none' END
  WHEN wanted_capability='approvalmatrix.view' THEN CASE WHEN r='gr' THEN 'view' ELSE 'none' END
  WHEN wanted_capability IN('override.annual','override.midyear') THEN CASE WHEN r IN('ctro','ec') THEN 'full' ELSE 'none' END
  ELSE 'none' END END
 FROM (SELECT CASE WHEN wanted_role='proxy_bg' THEN 'bg' ELSE wanted_role END AS r) x
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_role_level_options(wanted_role text,wanted_capability text) RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,app AS $$
 SELECT CASE WHEN d='none' THEN ARRAY['none']
  WHEN wanted_capability='restricted.view' THEN ARRAY['step','view']
  -- 8000 (f156ce40): offcycle.view and budget.view added.
  WHEN d='full' AND wanted_capability IN('salary.view','bonus.view','senior.manage','limits.view','plans.manage','offcycle.view','budget.view') THEN ARRAY['full','view','none']
  ELSE ARRAY[d,'none'] END
 FROM (SELECT app.reward_role_default_level(wanted_role,wanted_capability) AS d) x
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_role_permission_locked(wanted_role text,wanted_capability text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,app AS $$
 SELECT wanted_capability NOT IN('review.view','promotions.view','analytics.view','approvals.view','rules.view','plans.manage','salary.view','bonus.view','pat.manage','limits.view','access.manage',
   'figures.edit','cases.decide','notes.add','review.decide','review.batch','senior.manage','restricted.view','offcycle.raise','offcycle.decide','data.check','snapshot.refresh',
   -- 8000 (f156ce40): the new editable rows.
   'offcycle.view','budget.view','activity.view','datacentre.view','readiness.manage','eligibility.manage','approvalmatrix.view','override.annual','override.midyear')
  OR wanted_role NOT IN('bu','bg','proxy_bg','gr','ctro','ec','pbp','hr_admin','payroll')
  OR (wanted_role='gr' AND wanted_capability='access.manage')
  OR (wanted_capability='review.decide' AND wanted_role IN('bu','bg','gr','ctro','ec'))
  OR cardinality(app.reward_role_level_options(wanted_role,wanted_capability))<2
$$;
--> statement-breakpoint
-- Cycle readiness (7630) also follows its Role permissions row: Full keeps the page and its commands, anything narrower
-- removes them. The whole-group Group Rewards configuration authority stays the outer limit.
CREATE OR REPLACE FUNCTION app.reward_cycle_readiness_allowed() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL
  AND coalesce(app.reward_setup_allowed(NULL,'manage'),false) AND coalesce(app.reward_actor_holds_role('gr'),false)
  -- 8000 (f156ce40): the Cycle readiness row.
  AND coalesce(app.reward_level_rank(app.reward_actor_page_level('readiness.manage')),0)>=3
$$;
