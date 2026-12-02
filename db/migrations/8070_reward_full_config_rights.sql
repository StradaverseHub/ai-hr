-- Board 44c00a5d (approved plan rev 1): Group Rewards, CTRO and HR Admin for the WHOLE GROUP (and group
-- administrators) create, edit and delete every Rewards set-up area for every company, with no scope assignment.
-- docs/adr/2026-12-02-rewards-full-config-rights.md. The single authority is app.reward_full_config_admin() (8050);
-- this migration ORs it into the owner-owned authority functions and adds the grid lock, the last-holder guard and the
-- whole-group role change log. Company-scoped HR Admins and company-scoped setup grants keep today's bounded rights.
--
-- Owner-owned function replacements only (docs/SCALE-AND-RELEASE-RULES.md rule 9): app.reward_setup_allowed, the
-- maintenance delete and every other purpose-owned object are untouched. Each body below is restated from its latest
-- definition on this base (bbfa2c0a8f) and changes only the lines marked "44c00a5d":
--   app.reward_role_default_level       from 8000   app.reward_role_level_options    from 8000
--   app.reward_role_permission_locked   from 8000   app.reward_role_native_capability from 2206
--   app.reward_actor_page_level         from 5600   app.reward_config_editor          from 5580
--   app.reward_setup_page_allowed       from 5520   app.reward_cycle_readiness_allowed from 8000
--   app.reward_limit_controls_access    from 5560   app.reward_history_upload_authorized from 6101
--   app.reward_role_permission_immediate from 5520  app.reward_rules_page             from 7980
--   app.reward_save_group_role          from 2250   app.reward_config_change_recipients from 5580
-- CREATE OR REPLACE keeps each function's owner, SECURITY DEFINER flag, pinned search path and EXECUTE grants.
-- New: app.reward_full_config_rows() (the always-Full rows), app.reward_page_grant_writer(uuid), the last-holder guard
-- trigger on reward_group_role_grant, and one permissive once-per-statement policy on reward_page_grant (ADR 0181 form;
-- timing evidence test/rewards-full-config-rights-8070-policy-timing.test.ts).
-- Rollback (manual, only if never relied upon): CREATE OR REPLACE the bodies above from the named migrations, DROP the
-- new trigger, policy and functions. Saved grid cells removed in step 2 are listed in the system change-log row.

-- 1. The rows the three roles always hold at Full: configuration, data and access rows of the Role permissions grid.
--    Mirrors packs/rewards/access-policy-model.ts REWARD_FULL_CONFIG_ROWS.
CREATE FUNCTION app.reward_full_config_rows() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT ARRAY['plans.manage','pat.manage','salary.view','bonus.view','limits.view','access.manage','readiness.manage','eligibility.manage',
  'approvalmatrix.view','rules.view','datacentre.view','data.check','snapshot.refresh','senior.manage']
$$;
REVOKE ALL ON FUNCTION app.reward_full_config_rows() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_full_config_rows() TO PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_role_default_level(wanted_role text,wanted_capability text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN r NOT IN('bu','bg','gr','ctro','ec','pbp','hr_admin','payroll') THEN 'none' ELSE CASE
  -- 44c00a5d: Group Rewards, CTRO and HR Admin always hold Full on every configuration, data and access row.
  WHEN r IN('gr','ctro','hr_admin') AND wanted_capability IN('plans.manage','pat.manage','salary.view','bonus.view','limits.view','access.manage','readiness.manage','eligibility.manage',
   'approvalmatrix.view','rules.view','datacentre.view','data.check','snapshot.refresh','senior.manage') THEN 'full'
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
  -- 44c00a5d: the always-Full cells offer Full only (locked; tooltip "This role always has full rights").
  WHEN wanted_role IN('gr','ctro','hr_admin') AND wanted_capability=ANY(app.reward_full_config_rows()) THEN ARRAY['full']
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
  -- 44c00a5d: the always-Full cells (also caught by the single option below; named for the reader).
  OR (wanted_role IN('gr','ctro','hr_admin') AND wanted_capability=ANY(app.reward_full_config_rows()))
  OR cardinality(app.reward_role_level_options(wanted_role,wanted_capability))<2
$$;
--> statement-breakpoint
-- The unit capabilities keep their boolean meaning (default <> none exactly where the native capability is on): CTRO
-- seats gain the data check and the snapshot refresh on the reviews they hold; HR Admin is never a review seat, so its
-- native switches only keep the catalogue parity.
CREATE OR REPLACE FUNCTION app.reward_role_native_capability(wanted_role text,wanted_capability text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE
 -- 44c00a5d: data check and snapshot refresh for CTRO (and HR Admin), as the grid's always-Full cells.
 WHEN wanted_capability IN('data.check','snapshot.refresh') THEN wanted_role IN('gr','ctro','hr_admin')
 WHEN wanted_capability IN('cycles.view','plans.manage','pat.manage','access.manage','senior.manage','data.check','snapshot.refresh') THEN wanted_role='gr'
 WHEN wanted_capability IN('salary.view','bonus.view') THEN wanted_role IN('gr','ctro')
 WHEN wanted_capability='restricted.view' THEN wanted_role IN('gr','ctro','ec')
 -- 44c00a5d: Rules for HR Admin (always Full on the grid).
 WHEN wanted_capability='rules.view' THEN wanted_role IN('bu','bg','gr','ctro','ec','pbp','payroll','hr_admin')
 WHEN wanted_capability IN('review.view','analytics.view','approvals.view','rules.view') THEN wanted_role IN('bu','bg','gr','ctro','ec','pbp','payroll')
 WHEN wanted_capability='cases.decide' THEN wanted_role IN('bu','gr')
 WHEN wanted_capability IN('figures.edit','notes.add','review.decide','review.batch') THEN wanted_role IN('bu','bg','gr','ctro','ec')
 WHEN wanted_capability='offcycle.decide' THEN wanted_role IN('bg','gr','ctro','ec')
 WHEN wanted_capability='offcycle.raise' THEN wanted_role IN('bu','bg','gr')
 ELSE false END
$$;
--> statement-breakpoint

-- 2. Saved cells that narrowed an always-Full cell are removed (a saved level only narrows, and these cells now have no
--    narrower option). One system change-log row per affected tenant lists the removed cells; no grid version is
--    written because a version needs a saving user. Tenants without such cells get no row.
ALTER TABLE public.reward_role_permission NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_config_change NO FORCE ROW LEVEL SECURITY;
WITH removed AS (
 DELETE FROM public.reward_role_permission p
 WHERE p.role IN('gr','ctro','hr_admin') AND p.capability=ANY(app.reward_full_config_rows())
 RETURNING p.tenant_id,p.role,p.capability,p.level
)
INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,high_impact,changed_count,summary)
SELECT r.tenant_id,'role_permission','locked-full',NULL,'Role permissions','{}',NULL,'system',
 'Group Rewards, CTRO and HR Admin always hold Full on configuration, data and access rows (board 44c00a5d).',true,count(*)::integer,
 jsonb_build_object('lines',jsonb_agg(jsonb_build_object('key',r.role||':'||r.capability,'label',r.role||' · '||r.capability,'before',r.level,'after','full') ORDER BY r.role,r.capability))
FROM removed r GROUP BY r.tenant_id;
ALTER TABLE public.reward_config_change FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_role_permission FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 3. Authority. Each predicate ORs in the whole-group full set-up authority; company-scoped holders keep their bounds.
CREATE OR REPLACE FUNCTION app.reward_actor_page_level(wanted_capability text) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT CASE WHEN held.level='full' THEN 'full'
  -- 44c00a5d: the whole-group full set-up authority is Full on every always-Full row, whatever seats it holds (asked
  -- only when the held roles do not already give Full, so the common case adds no call).
  WHEN wanted_capability=ANY(app.reward_full_config_rows()) AND coalesce(app.reward_full_config_admin(),false) THEN 'full'
  ELSE held.level END
 FROM (SELECT coalesce((SELECT l FROM (SELECT app.reward_role_level(r,wanted_capability) AS l FROM unnest(ARRAY['gr','ctro','ec','hr_admin']) r WHERE app.reward_actor_holds_role(r)) x
  ORDER BY app.reward_level_rank(l) DESC LIMIT 1),'none') AS level) held
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_config_editor(wanted_company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false)
 AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
 AND (wanted_company IS NULL OR EXISTS(SELECT 1 FROM public.company c WHERE c.id=wanted_company AND c.tenant_id=app.current_tenant_id()))
 -- 44c00a5d: the whole-group full set-up authority edits every company and the group.
 AND (coalesce(app.reward_full_config_admin(),false)
  OR coalesce(app.reward_setup_allowed(wanted_company,'manage'),false)
  OR 'ctro' IN (SELECT app.reward_current_group_roles())
  OR EXISTS(SELECT 1 FROM public.reward_setup_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=app.current_user_id() AND g.active AND g.role='ctro'
   AND g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
   AND (g.company_id IS NULL OR wanted_company IS NOT NULL AND g.company_id=wanted_company))
  OR wanted_company IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND u.company_id=wanted_company
   AND 'ctro'=ANY(ARRAY(SELECT app.reward_roles(u.id))))
  OR EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.tenant_id=app.current_tenant_id() AND r.app_user_id=app.current_user_id() AND r.role::text='hr_admin'
   AND app.has_role_for('hr_admin',wanted_company)
   AND (r.company_id IS NULL OR wanted_company IS NOT NULL AND (r.company_id=wanted_company OR app.is_company_descendant(wanted_company,r.company_id)))))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_setup_page_allowed(wanted_company uuid,wanted_page text,wanted_operation text) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 -- 44c00a5d: or the whole-group full set-up authority (for a company of this tenant).
 SELECT (coalesce(app.reward_setup_allowed(wanted_company,wanted_operation),false)
   OR wanted_operation IN('library_view','manage') AND coalesce(app.reward_full_config_admin(),false)
    AND (wanted_company IS NULL OR EXISTS(SELECT 1 FROM public.company c WHERE c.id=wanted_company AND c.tenant_id=app.current_tenant_id())))
  AND app.reward_level_rank(app.reward_actor_page_level(wanted_page))>=CASE WHEN wanted_operation='manage' THEN 3 ELSE 1 END
$$;
--> statement-breakpoint
-- Cycle readiness (and through it Organisation & route, Eligibility & dates, the route dates, the Data Centre data
-- check and certification, which all call this predicate): whole-group Group Rewards configuration, or 44c00a5d the
-- whole-group full set-up authority; the Cycle readiness row still narrows it (always Full for the three roles).
CREATE OR REPLACE FUNCTION app.reward_cycle_readiness_allowed() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL
  AND (coalesce(app.reward_setup_allowed(NULL,'manage'),false) AND coalesce(app.reward_actor_holds_role('gr'),false)
   -- 44c00a5d: the whole-group full set-up authority.
   OR coalesce(app.reward_full_config_admin(),false))
  -- 8000 (f156ce40): the Cycle readiness row.
  AND coalesce(app.reward_level_rank(app.reward_actor_page_level('readiness.manage')),0)>=3
$$;
--> statement-breakpoint
-- Budgets & limits and Exemptions: the whole-group full set-up authority edits.
CREATE OR REPLACE FUNCTION app.reward_limit_controls_access() RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT CASE
  WHEN app.current_user_id() IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) THEN NULL
  -- 44c00a5d: or the whole-group full set-up authority.
  WHEN (app.reward_setup_allowed(NULL,'manage') OR coalesce(app.reward_full_config_admin(),false)) AND app.reward_level_rank(app.reward_actor_page_level('limits.view'))>=3 THEN 'edit'
  WHEN (app.reward_setup_allowed(NULL,'library_view') OR app.reward_actor_holds_role('ctro') OR app.reward_actor_holds_role('ec') OR app.reward_actor_holds_role('gr'))
   AND app.reward_level_rank(app.reward_actor_page_level('limits.view'))>=1 THEN 'view'
 END;
$$;
--> statement-breakpoint
-- Reward history upload: the whole-group full set-up authority for any company of this tenant.
CREATE OR REPLACE FUNCTION app.reward_history_upload_authorized(wanted_company uuid) RETURNS boolean
 LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT app.principal_snapshot_current() AND app.reward_not_viewing_as() AND (
  app.reward_actor_holds_role('gr') AND app.reward_setup_allowed(NULL,'manage') AND app.reward_setup_allowed(wanted_company,'manage')
  -- 44c00a5d: or the whole-group full set-up authority.
  OR coalesce(app.reward_full_config_admin(),false) AND EXISTS(SELECT 1 FROM public.company c WHERE c.id=wanted_company AND c.tenant_id=app.current_tenant_id()))
$$;
--> statement-breakpoint
-- Role permissions: the whole-group full set-up authority saves immediately (Group Rewards, CTRO, HR Admin).
CREATE OR REPLACE FUNCTION app.reward_role_permission_immediate() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false) AND (coalesce(app.reward_setup_allowed(NULL,'manage'),false)
  OR coalesce(app.is_group_admin(),false) OR EXISTS(SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role='ctro')
  -- 44c00a5d: the whole-group full set-up authority.
  OR coalesce(app.reward_full_config_admin(),false))
$$;
--> statement-breakpoint
-- Extra page access (personal page grants): writers are the company's Group Rewards setup authority or the whole-group
-- full set-up authority. The command (packs/rewards/access-policy.ts) and the policy below read it.
CREATE FUNCTION app.reward_page_grant_writer(wanted_company uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT wanted_company IS NOT NULL AND (coalesce(app.reward_setup_allowed(wanted_company,'manage'),false)
  OR coalesce(app.reward_full_config_admin(),false) AND EXISTS(SELECT 1 FROM public.company c WHERE c.id=wanted_company AND c.tenant_id=app.current_tenant_id()))
$$;
REVOKE ALL ON FUNCTION app.reward_page_grant_writer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_page_grant_writer(uuid) TO ai_hr_app;
-- Once per statement (ADR 0181 form). The 2206 policies stay for company Group Rewards; the shape trigger keeps rows in
-- their tenant and the View-as defences still apply.
CREATE POLICY reward_page_grant_full_config ON public.reward_page_grant FOR ALL TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_full_config_admin()))
 WITH CHECK(tenant_id=app.current_tenant_id() AND (SELECT app.reward_full_config_admin()));
--> statement-breakpoint
-- Rules (v42 Configuration › Rules). The whole-group full set-up authority reads every cycle of the tenant and is told
-- it may edit ('edit': the limit values on Budgets & limits, the dates on Eligibility & dates; the no-salary-reduction
-- rule and the approval order stay fixed). Everyone else is unchanged.
CREATE OR REPLACE FUNCTION app.reward_rules_page(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; cycles jsonb; result jsonb; full_admin boolean;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) THEN RETURN NULL; END IF;
 -- 44c00a5d: the whole-group full set-up authority.
 full_admin:=coalesce(app.reward_full_config_admin(),false);
 IF NOT (full_admin OR coalesce(app.reward_actor_holds_role('gr'),false) OR coalesce(app.reward_actor_holds_role('ctro'),false)
   OR coalesce(app.reward_actor_holds_role('ec'),false) OR coalesce(app.reward_actor_holds_role('pbp'),false)) THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL AND (full_admin OR app.reward_capability(u.id,'rules.view')))
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF jsonb_array_length(cycles)=0 THEN RETURN NULL; END IF;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(cycles) c WHERE c->>'id'=p_cycle::text) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 WITH cy AS (SELECT c.id,c.name,c.year FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
 pol AS (SELECT u.policy FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'))
 SELECT jsonb_build_object('cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year) FROM cy),
  'version',(SELECT jsonb_build_object('revision',v.revision,'values',v.limit_values) FROM public.reward_limit_version v,cy
   WHERE v.tenant_id=t AND v.year=cy.year ORDER BY v.revision DESC LIMIT 1),
  'dates',(SELECT jsonb_build_object('joinedBefore',min(pol.policy->>'joinedBefore'),'confirmedBy',min(pol.policy->>'confirmedBy'),
   'blockedFrom',min(pol.policy->>'blockedFrom'),'blockedTo',max(pol.policy->>'blockedTo')) FROM pol),
  -- 44c00a5d: the editable rows lead to their single owners (Budgets & limits, Eligibility & dates).
  'edit',full_admin)
 INTO result;
 RETURN result;
END $$;
--> statement-breakpoint

-- 4. Whole-group roles. A grant change is also written to the Rewards change log (area 'group_role') in the same
--    transaction, so Activity shows who, when, before/after and the reason.
CREATE OR REPLACE FUNCTION app.reward_save_group_role(
  wanted_user uuid, wanted_role text, wanted_active boolean, expected_revision integer, reason text
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  tenant uuid := app.current_tenant_id();
  actor uuid := app.current_user_id();
  previous public.reward_group_role_grant;
  new_revision integer;
  explanation text := btrim(reason);
  holder_name text;
BEGIN
  IF tenant IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(), false)
     OR NOT coalesce(app.is_group_admin(), false) OR NOT coalesce(app.reward_not_viewing_as(), false)
     OR wanted_user = actor THEN
    RAISE EXCEPTION 'An independent group administrator is required' USING ERRCODE = '42501';
  END IF;
  IF wanted_user IS NULL OR wanted_role IS NULL OR wanted_role NOT IN ('gr', 'ctro', 'ec')
     OR wanted_active IS NULL OR expected_revision IS NULL OR expected_revision < 0
     OR explanation IS NULL OR char_length(explanation) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text || ':' || wanted_user::text || ':' || wanted_role, 2250));
  SELECT * INTO previous FROM public.reward_group_role_grant
    WHERE tenant_id = tenant AND user_id = wanted_user AND role = wanted_role FOR UPDATE;

  IF coalesce(previous.revision, 0) <> expected_revision THEN
    RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE = '40001';
  END IF;
  IF wanted_active AND NOT app.reward_group_person_eligible(wanted_user) THEN
    RAISE EXCEPTION 'Select an eligible employee in this group' USING ERRCODE = '22023';
  END IF;
  IF coalesce(previous.active, false) = wanted_active THEN RETURN expected_revision; END IF;

  new_revision := expected_revision + 1;
  INSERT INTO public.reward_group_role_grant (tenant_id, user_id, role, active, revision)
    VALUES (tenant, wanted_user, wanted_role, wanted_active, new_revision)
    ON CONFLICT (tenant_id, user_id, role) DO UPDATE
      SET active = excluded.active, revision = excluded.revision;
  INSERT INTO public.domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, actor_id, payload)
    VALUES (tenant, 'reward-access', wanted_user, 'reward-access.whole-group-role.changed', 'user', actor,
      jsonb_build_object('role', wanted_role, 'before', previous.active, 'after', wanted_active,
                         'revision', new_revision, 'reason', explanation));
  -- 44c00a5d: the Rewards change log (Activity) records whole-group role changes too.
  SELECT p.full_name INTO holder_name FROM public.app_user u JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
    WHERE u.id = wanted_user AND u.tenant_id = tenant;
  PERFORM app.reward_config_change_record('group_role', CASE WHEN wanted_active THEN 'granted' ELSE 'revoked' END, wanted_user,
    left(coalesce(holder_name, 'Rewards user') || ' · ' || CASE wanted_role WHEN 'gr' THEN 'Group Rewards' WHEN 'ctro' THEN 'CTRO' ELSE 'Executive Chairman' END || ' (whole group)', 300),
    '{}'::uuid[], new_revision::text, explanation, true, 1,
    jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('key', wanted_role, 'label', wanted_role,
      'before', CASE WHEN coalesce(previous.active, false) THEN 'active' ELSE 'none' END,
      'after', CASE WHEN wanted_active THEN 'active' ELSE 'none' END))),
    NULL, NULL, NULL);
  RETURN new_revision;
END;
$$;
--> statement-breakpoint
-- 5. Lock-out protection: at least one active person must keep Group Rewards, CTRO or whole-group HR Admin rights. A
--    whole-group grant may not be switched off when no other live holder would remain: another active grant of Group
--    Rewards, CTRO or (df0567ea) HR Admin whose login is live, or a group administrator (super_admin, or hr_admin with no
--    company scope) whose login is live. Deleting rows is not a product path and is not guarded (tenant removal).
CREATE FUNCTION app.reward_full_config_last_holder_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.active AND NOT NEW.active AND OLD.role IN('gr','ctro','hr_admin') AND NOT EXISTS(
   SELECT 1 FROM public.reward_group_role_grant g JOIN public.app_user u ON u.id=g.user_id AND u.tenant_id=g.tenant_id
   WHERE g.tenant_id=NEW.tenant_id AND g.active AND g.role IN('gr','ctro','hr_admin') AND NOT(g.user_id=NEW.user_id AND g.role=NEW.role)
    AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
   UNION ALL
   SELECT 1 FROM public.role_assignment r JOIN public.app_user u ON u.id=r.app_user_id AND u.tenant_id=r.tenant_id
   WHERE r.tenant_id=NEW.tenant_id AND (r.role::text='super_admin' OR r.role::text='hr_admin' AND r.company_id IS NULL)
    AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN
  RAISE EXCEPTION 'reward-last-full-config-holder: at least one active person must keep Group Rewards, CTRO or whole-group HR Admin rights'
   USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.reward_full_config_last_holder_guard() FROM PUBLIC;
CREATE TRIGGER reward_full_config_last_holder AFTER UPDATE OF active ON public.reward_group_role_grant
 FOR EACH ROW EXECUTE FUNCTION app.reward_full_config_last_holder_guard();
--> statement-breakpoint
-- 6. Notifications: a change by any of the three roles reaches the holders of the other two (whole-group Group Rewards
--    and CTRO grants, (df0567ea) whole-group HR Admin grants, the company's setup grants and seats, and HR Admins of the
--    group or of an affected company), never the actor. Only the grant-role list changes.
CREATE OR REPLACE FUNCTION app.reward_config_change_recipients(wanted_change uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH change AS (
  SELECT c.* FROM public.reward_config_change c WHERE c.id=wanted_change AND c.tenant_id=app.current_tenant_id() AND c.actor_kind='user'
 ), holder AS (
  -- 44c00a5d: also the Rewards-only whole-group HR Admin grant.
  SELECT g.user_id FROM public.reward_group_role_grant g JOIN change c ON c.tenant_id=g.tenant_id
   WHERE g.active AND g.role IN('gr','ctro','hr_admin') AND app.reward_group_person_eligible(g.user_id)
  UNION
  SELECT s.user_id FROM public.reward_setup_grant s JOIN change c ON c.tenant_id=s.tenant_id
   WHERE s.active AND s.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (s.valid_to IS NULL OR s.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
    AND (s.company_id IS NULL OR s.company_id=ANY(c.company_ids))
  UNION
  SELECT m.user_id FROM public.reward_member m JOIN public.reward_unit u ON u.id=m.unit_id AND u.tenant_id=m.tenant_id AND u.deleted_at IS NULL
   JOIN change c ON c.tenant_id=m.tenant_id AND u.company_id=ANY(c.company_ids)
   WHERE m.role IN('gr','ctro') AND m.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (m.valid_to IS NULL OR m.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
  UNION
  SELECT r.app_user_id FROM public.role_assignment r JOIN change c ON c.tenant_id=r.tenant_id
   WHERE r.role::text='hr_admin' AND (r.company_id IS NULL OR r.company_id=ANY(c.company_ids)
    OR EXISTS(SELECT 1 FROM unnest(c.company_ids) x WHERE app.is_company_descendant(x,r.company_id)))
 )
 SELECT DISTINCT e.id FROM holder h
  JOIN change c ON true
  JOIN public.app_user a ON a.id=h.user_id AND a.tenant_id=c.tenant_id
  JOIN public.employment e ON e.person_id=a.person_id AND e.tenant_id=a.tenant_id
 WHERE a.archived_at IS NULL AND a.person_id IS NOT NULL AND a.person_id IS DISTINCT FROM c.actor_person_id AND a.id IS DISTINCT FROM c.actor_id
  AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND e.terminated_on IS NULL
  AND app.is_admin() AND (app.current_user_id() IS NULL OR app.is_group_admin());
$$;
