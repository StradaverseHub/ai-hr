-- Board 6b85f06a (approved plan revision 1, 8 December 2026): Rewards access has one owner, Reward Desk › Access › Users.
-- docs/adr/2026-12-08-rewards-access-single-owner.md records the decision; it replaces decision 4 of
-- docs/adr/2026-12-02-rewards-full-config-rights.md and the df0567ea amendment of
-- docs/adr/2026-11-30-reward-desk-limits-rules-access.md ("Security Center HR Admins keep Rewards rights").
-- Allocated 8890 / idx 12290 / when 1795495008890 (renumbered from 8610 above the landed 8690, owner decision of
-- 8 December 2026; docs/MIGRATION-ALLOCATION.md).
--
-- Security Center roles (role_assignment hr_admin / super_admin, app.is_group_admin(), app.is_admin(), app.has_role_for)
-- stop giving any Rewards access. Every Rewards authority below reads Rewards-owned grants only:
--  * whole group: reward_group_role_grant (Group Rewards, CTRO, HR Admin (Rewards), Executive Chairman, Group ER contact);
--  * named companies: reward_scope_grant. Its role check gains 'hr_admin' (HR Admin (Rewards) for named companies). That row
--    is not tied to a cycle (cycle_id NULL, only for hr_admin) and the review-seat projection never reads it; its authority
--    reaches reviews through app.reward_admin(company). Written only by app.reward_hr_admin_grant_save (below).
--  * per review: reward_member seats, and old company-scoped reward_setup_grant rows (Rewards-owned, unchanged).
-- app.reward_admin(company) now means "HR Admin (Rewards) of the company": a current whole-group HR Admin (Rewards) grant,
-- or a current company-scoped one naming the company. Group Rewards and CTRO keep exactly what their roles gave before.
--
-- One-time carry-over (same transaction as the predicate swap, so access is never open and closed at different times):
-- every live login holding hr_admin or super_admin in role_assignment with no current reward_group_role_grant, no current
-- reward_member seat, no active reward_scope_grant and no current active reward_setup_grant gets one
-- reward_access_carryover row, state 'pending', with the role and scope it effectively had (super_admin or group-wide
-- hr_admin: HR Admin (Rewards), whole group; company hr_admin: HR Admin (Rewards) for the assigned companies and their
-- descendants). Pending rows give no access. Group Rewards keeps (app.reward_access_carryover_decide, which writes the grant
-- through the normal writer, so the normal Activity row and notice follow) or revokes each one with a reason. One system
-- Rewards change-log row per tenant (area access, action carried-over, the count).
--
-- First set-up: while a tenant has no current, eligible Group Rewards grant, a group administrator may grant Group Rewards
-- once (never themselves) through app.reward_group_grant_save; app.reward_access_bootstrap_allowed() is that door.
-- Quarterly review: reward_access_review and app.reward_access_review_mark (Group Rewards), with an Activity row.
-- Notices: app.reward_config_change_recipients also names the person a group_role / access change is about.
--
-- Kept on purpose: app.is_admin() / app.is_group_admin() where they only gate the notification dispatcher's own call
-- context (recipient readers), the company_in_use guards of HR company deletion, the reward_cycle_insert policy (no
-- application insert path: cycles are created by owner definers), and app.reward_access_policy_event (owned by the purpose
-- role ai_hr_reward_setup_reader, never replaced; its setup-authority branch is unreachable since 8120 revoked the
-- application's writes to reward_setup_grant).
--
-- Applies as the restricted ai_hr_owner: CREATE OR REPLACE of owner-owned functions only (owner, SECURITY DEFINER, pinned
-- search path and grants kept), two new tables with row security on, no policy and no application grant (the owner definers only, as 8410), one widened CHECK, one nullable
-- column. No policy text changes. Rollback (manual, only if never relied upon): restate the 0524, 0681, 0947, 2250, 5580,
-- 8050, 8070, 8100, 8110, 8120, 8170, 8270 and 8410 bodies named below (with the 8510 and 8670 edits), delete hr_admin reward_scope_grant rows, restore
-- NOT NULL on reward_scope_grant.cycle_id and its role CHECK, and drop the two new tables and the new functions.

-- 1. HR Admin (Rewards) for named companies, in the scope grant store.
ALTER TABLE public.reward_scope_grant ALTER COLUMN cycle_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE public.reward_scope_grant
 DROP CONSTRAINT reward_scope_grant_role_check,
 ADD CONSTRAINT reward_scope_grant_role_check CHECK (role IN ('pbp','payroll','bg','hr_admin')),
 ADD CONSTRAINT reward_scope_grant_hr_admin_shape CHECK ((role='hr_admin')=(cycle_id IS NULL)
  AND (role<>'hr_admin' OR (NOT whole_group AND cardinality(company_ids)>0 AND covers_user_id IS NULL)));
--> statement-breakpoint
CREATE UNIQUE INDEX reward_scope_grant_hr_admin_live ON public.reward_scope_grant(tenant_id,user_id) WHERE role='hr_admin' AND status<>'revoked';
--> statement-breakpoint

-- 2. The carry-over list.
CREATE TABLE public.reward_access_carryover(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 user_id uuid NOT NULL REFERENCES public.app_user(id),
 source_role text NOT NULL CHECK (source_role IN ('super_admin','hr_admin_group','hr_admin_company')),
 source_company_ids uuid[] NOT NULL DEFAULT '{}',
 proposed_role text NOT NULL DEFAULT 'hr_admin' CHECK (proposed_role='hr_admin'),
 proposed_whole_group boolean NOT NULL,
 proposed_company_ids uuid[] NOT NULL DEFAULT '{}',
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','kept','revoked')),
 decided_by uuid REFERENCES public.app_user(id),
 decided_at timestamptz,
 reason text CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 10 AND 2000),
 kept_whole_group boolean,
 kept_company_ids uuid[],
 kept_valid_from date,
 kept_valid_to date,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT reward_access_carryover_person UNIQUE (tenant_id,user_id),
 CONSTRAINT reward_access_carryover_scope CHECK (proposed_whole_group<>(cardinality(proposed_company_ids)>0)),
 CONSTRAINT reward_access_carryover_decided CHECK ((state='pending')=(decided_at IS NULL) AND (state='pending' OR (decided_by IS NOT NULL AND reason IS NOT NULL))),
 CONSTRAINT reward_access_carryover_kept CHECK ((state='kept')=(kept_whole_group IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE public.reward_access_carryover ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- No application grant and no policy: reached only through the owner's definers below (the 8410 reward_er_case pattern).
REVOKE ALL ON public.reward_access_carryover FROM PUBLIC,ai_hr_app;
--> statement-breakpoint

-- 3. The quarterly review of the access list.
CREATE TABLE public.reward_access_review(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 reviewed_on date NOT NULL,
 reviewed_by uuid NOT NULL REFERENCES public.app_user(id),
 note text CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX reward_access_review_latest ON public.reward_access_review(tenant_id,reviewed_on DESC,created_at DESC);
--> statement-breakpoint
ALTER TABLE public.reward_access_review ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_access_review FROM PUBLIC,ai_hr_app;
--> statement-breakpoint

-- 4. The carry-over itself: one set-based statement in an owner-only function (no application grant), run once below and
--    re-runnable (a person already listed is skipped, so a second run lists nobody and logs nothing). Several tables
--    force row security, which hides their rows from the restricted owner without a session tenant; the caller lifts it
--    for the call (the 8070 / 8120 / 8410 pattern) and restores it after.
CREATE FUNCTION app.reward_access_carryover_populate() RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE listed integer;
BEGIN
 WITH hr AS (SELECT timezone('Asia/Kuala_Lumpur',now())::date AS today),
  live AS (
   SELECT u.tenant_id,u.id AS user_id FROM public.app_user u
   WHERE u.archived_at IS NULL AND NOT app.login_blocked(u.id)
    AND EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.tenant_id=u.tenant_id AND r.app_user_id=u.id AND r.role::text IN ('hr_admin','super_admin'))
  ), only_security AS (
   SELECT l.* FROM live l CROSS JOIN hr
   WHERE NOT EXISTS(SELECT 1 FROM public.reward_group_role_grant g WHERE g.tenant_id=l.tenant_id AND g.user_id=l.user_id AND g.active
     AND (g.valid_from IS NULL OR g.valid_from<=hr.today) AND (g.valid_to IS NULL OR g.valid_to>=hr.today))
    AND NOT EXISTS(SELECT 1 FROM public.reward_member m JOIN public.reward_unit ru ON ru.id=m.unit_id AND ru.tenant_id=m.tenant_id AND ru.deleted_at IS NULL
     WHERE m.tenant_id=l.tenant_id AND m.user_id=l.user_id AND m.valid_from<=hr.today AND (m.valid_to IS NULL OR m.valid_to>=hr.today))
    AND NOT EXISTS(SELECT 1 FROM public.reward_scope_grant s WHERE s.tenant_id=l.tenant_id AND s.user_id=l.user_id AND s.status='active')
    AND NOT EXISTS(SELECT 1 FROM public.reward_setup_grant s WHERE s.tenant_id=l.tenant_id AND s.user_id=l.user_id AND s.active
     AND s.valid_from<=hr.today AND (s.valid_to IS NULL OR s.valid_to>=hr.today))
  ), source AS (
   SELECT o.tenant_id,o.user_id,
    bool_or(r.role::text='super_admin') AS super_admin,
    bool_or(r.role::text='hr_admin' AND r.company_id IS NULL) AS group_hr,
    coalesce(array_agg(DISTINCT r.company_id ORDER BY r.company_id) FILTER (WHERE r.role::text='hr_admin' AND r.company_id IS NOT NULL),'{}'::uuid[]) AS companies
   FROM only_security o JOIN public.role_assignment r ON r.tenant_id=o.tenant_id AND r.app_user_id=o.user_id AND r.role::text IN ('hr_admin','super_admin')
   GROUP BY o.tenant_id,o.user_id
  ), reach AS (
   -- A company HR Admin reached its companies and their descendants (app.reward_admin's 0524 rule); written out here.
   SELECT s.tenant_id,s.user_id,coalesce(array_agg(DISTINCT c.id ORDER BY c.id),'{}'::uuid[]) AS companies
   FROM source s JOIN public.company c ON c.tenant_id=s.tenant_id
   WHERE NOT s.super_admin AND NOT s.group_hr
    AND (c.id=ANY(s.companies) OR EXISTS(SELECT 1 FROM unnest(s.companies) a(id) WHERE app.company_org_descendant_for_tenant(s.tenant_id,c.id,a.id)))
   GROUP BY s.tenant_id,s.user_id
  ), inserted AS (
   INSERT INTO public.reward_access_carryover(tenant_id,user_id,source_role,source_company_ids,proposed_whole_group,proposed_company_ids)
   SELECT s.tenant_id,s.user_id,
    CASE WHEN s.super_admin THEN 'super_admin' WHEN s.group_hr THEN 'hr_admin_group' ELSE 'hr_admin_company' END,
    CASE WHEN s.super_admin OR s.group_hr THEN '{}'::uuid[] ELSE s.companies END,
    s.super_admin OR s.group_hr,
    CASE WHEN s.super_admin OR s.group_hr THEN '{}'::uuid[] ELSE r.companies END
   FROM source s LEFT JOIN reach r ON r.tenant_id=s.tenant_id AND r.user_id=s.user_id
   WHERE s.super_admin OR s.group_hr OR cardinality(coalesce(r.companies,'{}'))>0
   ON CONFLICT (tenant_id,user_id) DO NOTHING
   RETURNING tenant_id,user_id,source_role
  ), logged AS (
  INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,high_impact,changed_count,summary)
  SELECT i.tenant_id,'access','carried-over',NULL,'Rewards access carried over from Security Center','{}',NULL,'system',
   'Board 6b85f06a: Security Center roles no longer give Rewards access. Everyone who had Rewards access only through a Security Center role is listed as Pending confirmation, with no Rewards access until Group Rewards keeps or revokes it.',
   true,count(*)::integer,
   jsonb_build_object('area','access','itemLabel','Rewards access carried over from Security Center','changedCount',count(*),'affected','[]'::jsonb,
    'highImpact','["remove-access"]'::jsonb,
    'lines',jsonb_agg(jsonb_build_object('key','carryover:'||i.user_id,'label',i.user_id::text,
     'before',CASE i.source_role WHEN 'super_admin' THEN 'Security Center system administrator' WHEN 'hr_admin_group' THEN 'Security Center HR Admin (whole group)' ELSE 'Security Center HR Admin (companies)' END,
     'after','Pending confirmation · no Rewards access') ORDER BY i.user_id))
  FROM inserted i GROUP BY i.tenant_id
  RETURNING changed_count
 ) SELECT coalesce(sum(changed_count),0)::integer INTO listed FROM logged;
 RETURN listed;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_carryover_populate() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.reward_group_role_grant NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_setup_grant NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_config_change NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.company_organisation_mapping NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.company_organisation_run NO FORCE ROW LEVEL SECURITY;
SELECT app.reward_access_carryover_populate();
ALTER TABLE public.company_organisation_run FORCE ROW LEVEL SECURITY;
ALTER TABLE public.company_organisation_mapping FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_config_change FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_setup_grant FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_group_role_grant FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 5. The Rewards predicates, Security Center branches removed.
-- The principal checks every Rewards-owned grant read shares: a live, current principal, not in a View as session, an
-- eligible employee (People Management decides leavers).
CREATE FUNCTION app.reward_grant_principal_current() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.principal_snapshot_current(),false) AND coalesce(app.reward_not_viewing_as(),false)
  AND coalesce(app.reward_group_person_eligible(app.current_user_id()),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_grant_principal_current() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_grant_principal_current() TO ai_hr_app;
--> statement-breakpoint
-- The companies the viewer is HR Admin (Rewards) for through a current company-scoped grant (whole group not included).
CREATE FUNCTION app.reward_hr_admin_company_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(DISTINCT c.id ORDER BY c.id),'{}'::uuid[])
 FROM public.reward_scope_grant g CROSS JOIN LATERAL unnest(g.company_ids) c(id)
 CROSS JOIN (SELECT timezone('Asia/Kuala_Lumpur',now())::date AS today) d
 WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=app.current_user_id() AND g.role='hr_admin' AND g.status='active'
  AND g.valid_from<=d.today AND (g.valid_to IS NULL OR g.valid_to>=d.today)
  AND app.reward_grant_principal_current()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_hr_admin_company_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_hr_admin_company_ids() TO ai_hr_app;
--> statement-breakpoint
-- 0524 body replaced: HR Admin (Rewards) of the company (whole group, or a company-scoped grant naming it).
CREATE OR REPLACE FUNCTION app.reward_admin(requested_company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT requested_company IS NOT NULL AND (
  EXISTS(SELECT 1 FROM public.reward_group_role_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=app.current_user_id() AND g.role='hr_admin' AND g.active
   AND (g.valid_from IS NULL OR g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date) AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date))
  OR EXISTS(SELECT 1 FROM public.reward_scope_grant s WHERE s.tenant_id=app.current_tenant_id() AND s.user_id=app.current_user_id() AND s.role='hr_admin' AND s.status='active'
   AND requested_company=ANY(s.company_ids)
   AND s.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (s.valid_to IS NULL OR s.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)))
 AND app.reward_grant_principal_current()
$$;
--> statement-breakpoint
-- 8050 body without the group-administrator branch.
CREATE OR REPLACE FUNCTION app.reward_full_config_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false)
 AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id()
  AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
 AND EXISTS(SELECT 1 FROM app.reward_current_group_roles() r(role) WHERE r.role IN('gr','ctro','hr_admin'))
$$;
--> statement-breakpoint
-- The first set-up door: a group administrator, while the tenant has no current eligible Group Rewards grant.
CREATE FUNCTION app.reward_access_bootstrap_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.is_group_admin(),false) AND coalesce(app.principal_snapshot_current(),false)
  AND coalesce(app.reward_not_viewing_as(),false) AND NOT coalesce(app.reward_config_group_rewards_reachable(),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_bootstrap_allowed() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_access_bootstrap_allowed() TO ai_hr_app;
--> statement-breakpoint
-- 8410 body; HR Admin is held through a whole-group or company-scoped HR Admin (Rewards) grant, never role_assignment.
CREATE OR REPLACE FUNCTION app.reward_actor_holds_role(wanted_role text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND (
  wanted_role IN (SELECT app.reward_current_group_roles())
  OR wanted_role='er_contact' AND app.reward_er_contact_current()
  OR EXISTS(SELECT 1 FROM public.reward_setup_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=app.current_user_id() AND g.active AND g.role=wanted_role
   AND g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date))
  OR EXISTS(SELECT 1 FROM public.reward_member m WHERE m.tenant_id=app.current_tenant_id() AND m.user_id=app.current_user_id()
   AND (m.role=wanted_role OR wanted_role='proxy_bg' AND m.role='bg' AND m.covers_user_id IS NOT NULL)
   AND m.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (m.valid_to IS NULL OR m.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date))
  OR wanted_role='hr_admin' AND cardinality(app.reward_hr_admin_company_ids())>0);
$$;
--> statement-breakpoint
-- 8070 body; the company HR Admin branch reads HR Admin (Rewards) for named companies instead of role_assignment.
CREATE OR REPLACE FUNCTION app.reward_config_editor(wanted_company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false)
 AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
 AND (wanted_company IS NULL OR EXISTS(SELECT 1 FROM public.company c WHERE c.id=wanted_company AND c.tenant_id=app.current_tenant_id()))
 AND (coalesce(app.reward_full_config_admin(),false)
  OR coalesce(app.reward_setup_allowed(wanted_company,'manage'),false)
  OR 'ctro' IN (SELECT app.reward_current_group_roles())
  OR EXISTS(SELECT 1 FROM public.reward_setup_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=app.current_user_id() AND g.active AND g.role='ctro'
   AND g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
   AND (g.company_id IS NULL OR wanted_company IS NOT NULL AND g.company_id=wanted_company))
  OR wanted_company IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND u.company_id=wanted_company
   AND 'ctro'=ANY(ARRAY(SELECT app.reward_roles(u.id))))
  OR wanted_company IS NOT NULL AND wanted_company=ANY(app.reward_hr_admin_company_ids()))
$$;
--> statement-breakpoint
-- 5580 body; HR Admin (Rewards) for any named company instead of role_assignment.
CREATE OR REPLACE FUNCTION app.reward_config_editor_anywhere() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.reward_config_editor(NULL) OR app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false)
 AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
 AND (EXISTS(SELECT 1 FROM public.reward_setup_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=app.current_user_id() AND g.active AND g.role IN('gr','ctro')
   AND g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date))
  OR EXISTS(SELECT 1 FROM public.reward_member m JOIN public.reward_unit u ON u.id=m.unit_id AND u.tenant_id=m.tenant_id AND u.deleted_at IS NULL
   WHERE m.tenant_id=app.current_tenant_id() AND m.user_id=app.current_user_id() AND m.role IN('gr','ctro')
    AND m.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (m.valid_to IS NULL OR m.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date))
  OR cardinality(app.reward_hr_admin_company_ids())>0)
$$;
--> statement-breakpoint
-- 8410 body as 8510 left it (voided employments filtered); the HR Admin companies are the named companies of a current
-- HR Admin (Rewards) grant (one statement).
CREATE OR REPLACE FUNCTION app.reward_config_editor_companies() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH principal AS MATERIALIZED(
  SELECT u.tenant_id,u.id AS user_id,d.today,
   coalesce(app.reward_full_config_admin(),false)
    OR EXISTS(SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role IN('gr','ctro')) AS whole_group,
   NOT app.login_blocked_on(u.id,d.today) AS seat_login,
   EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=u.tenant_id AND e.person_id=u.person_id AND e.voided_at IS NULL AND e.tender_resignation_date<=d.today
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR d.today<=least(e.resignation_date,e.last_working_date,e.terminated_on))) AS on_notice
  FROM public.app_user u CROSS JOIN (SELECT timezone('Asia/Kuala_Lumpur',now())::date AS today) d
  WHERE app.current_user_id() IS NOT NULL AND u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id()
   AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND coalesce(app.reward_not_viewing_as(),false)
 ),
 tenant_company AS MATERIALIZED(SELECT c.id FROM public.company c JOIN principal p ON c.tenant_id=p.tenant_id),
 grant_company AS(
  SELECT c.id FROM principal p
  JOIN public.reward_setup_grant g ON g.tenant_id=p.tenant_id AND g.user_id=p.user_id AND g.active AND g.role IN('gr','ctro')
   AND g.valid_from<=p.today AND (g.valid_to IS NULL OR g.valid_to>=p.today)
  JOIN tenant_company c ON g.company_id IS NULL OR g.company_id=c.id
 ),
 seat_company AS(
  SELECT u.company_id AS id FROM principal p
  JOIN public.reward_member m ON m.tenant_id=p.tenant_id AND m.user_id=p.user_id AND m.role IN('gr','ctro')
  JOIN public.reward_unit u ON u.id=m.unit_id AND u.tenant_id=m.tenant_id AND u.deleted_at IS NULL
  WHERE p.seat_login AND (m.valid_from>p.today) IS NOT TRUE AND (m.valid_to<p.today) IS NOT TRUE
   AND CASE WHEN NOT p.on_notice THEN true WHEN m.restored_fingerprint IS NULL THEN false
    ELSE coalesce(m.restored_fingerprint=app.reward_member_people_fingerprint(m.user_id,m.unit_id),false) END
 ),
 hr_company AS(SELECT x.id FROM principal p CROSS JOIN LATERAL unnest(app.reward_hr_admin_company_ids()) x(id) JOIN tenant_company c ON c.id=x.id)
 SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}'::uuid[]) FROM tenant_company c
 WHERE (SELECT p.whole_group FROM principal p)
  OR c.id IN(SELECT id FROM grant_company UNION ALL SELECT id FROM seat_company UNION ALL SELECT id FROM hr_company);
$$;
--> statement-breakpoint
-- 8410 body without the platform group-wide HR Admin branch.
CREATE OR REPLACE FUNCTION app.reward_er_case_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL
  AND coalesce(app.principal_snapshot_current(),false) AND coalesce(app.reward_not_viewing_as(),false) AND (
  EXISTS(SELECT 1 FROM app.reward_current_group_roles() AS g(role) WHERE g.role IN ('gr','hr_admin'))
  OR app.reward_er_contact_current());
$$;
--> statement-breakpoint
-- 8070 body without the group-administrator branch.
CREATE OR REPLACE FUNCTION app.reward_role_permission_immediate() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false) AND (coalesce(app.reward_setup_allowed(NULL,'manage'),false)
  OR EXISTS(SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role='ctro')
  OR coalesce(app.reward_full_config_admin(),false))
$$;
--> statement-breakpoint
-- 8120 trigger function without the platform HR Admin UNION: only Rewards grants are holders.
CREATE OR REPLACE FUNCTION app.reward_full_config_last_holder_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE today date:=timezone('Asia/Kuala_Lumpur',now())::date;
BEGIN
 IF OLD.role IN('gr','ctro','hr_admin') AND OLD.active
  AND (OLD.valid_from IS NULL OR OLD.valid_from<=today) AND (OLD.valid_to IS NULL OR OLD.valid_to>=today)
  AND NOT (NEW.active AND NEW.role=OLD.role AND NEW.user_id=OLD.user_id
   AND (NEW.valid_from IS NULL OR NEW.valid_from<=today) AND (NEW.valid_to IS NULL OR NEW.valid_to>=today))
  -- A holder whose login has already ended is no loss.
  AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=OLD.user_id AND u.tenant_id=OLD.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
  AND NOT EXISTS(
   SELECT 1 FROM public.reward_group_role_grant g JOIN public.app_user u ON u.id=g.user_id AND u.tenant_id=g.tenant_id
   WHERE g.tenant_id=OLD.tenant_id AND g.role=OLD.role AND g.user_id<>OLD.user_id AND g.active
    AND (g.valid_from IS NULL OR g.valid_from<=today) AND (g.valid_to IS NULL OR g.valid_to>=today)
    AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN
  RAISE EXCEPTION 'reward-last-full-config-holder: %',OLD.role USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- 8120 Users read; the 'security' rows are gone (pending carry-over rows have their own read below). Audience: full
-- set-up rights, an eligible per-review Group Rewards seat, or the first set-up door.
CREATE OR REPLACE FUNCTION app.reward_access_group_holders()
RETURNS TABLE(user_id uuid, name text, email text, role text, active boolean, eligible boolean, revision integer, changed_on date,
  valid_from date, valid_to date, reason text, source text, setup_id uuid, company_id uuid, company_name text, is_current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH today AS (SELECT timezone('Asia/Kuala_Lumpur', now())::date AS today), audience AS (
    SELECT coalesce(app.principal_snapshot_current(), false) AND coalesce(app.reward_not_viewing_as(), false)
      AND (coalesce(app.reward_full_config_admin(), false) OR coalesce(app.reward_access_bootstrap_allowed(), false)
           OR EXISTS (SELECT 1 FROM public.reward_member m
                      JOIN public.reward_unit r ON r.id = m.unit_id AND r.tenant_id = m.tenant_id AND r.deleted_at IS NULL
                      WHERE m.tenant_id = app.current_tenant_id() AND m.user_id = app.current_user_id() AND m.role = 'gr'
                        AND app.reward_member_eligible_internal(m.id))) AS allowed
  ), holders AS (
    SELECT g.user_id, p.full_name AS name, p.primary_email AS email, g.role, g.active,
           app.reward_group_person_eligible(g.user_id) AS eligible, g.revision,
           (SELECT max(d.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date FROM public.domain_event d
             WHERE d.tenant_id = g.tenant_id AND d.aggregate_type = 'reward-access' AND d.aggregate_id = g.user_id
               AND d.event_type = 'reward-access.whole-group-role.changed' AND d.payload->>'role' = g.role) AS changed_on,
           g.valid_from, g.valid_to, g.reason, 'grant'::text AS source, NULL::uuid AS setup_id, NULL::uuid AS company_id, NULL::text AS company_name,
           g.active AND (g.valid_from IS NULL OR g.valid_from <= hr.today) AND (g.valid_to IS NULL OR g.valid_to >= hr.today) AS is_current
    FROM public.reward_group_role_grant g
    CROSS JOIN today hr
    JOIN public.app_user u ON u.id = g.user_id AND u.tenant_id = g.tenant_id
    JOIN public.person p ON p.id = u.person_id AND p.tenant_id = g.tenant_id
    WHERE g.tenant_id = app.current_tenant_id()
    UNION ALL
    SELECT s.user_id, p.full_name, p.primary_email, s.role, s.active, app.reward_group_person_eligible(s.user_id), s.revision,
           s.updated_at::date, s.valid_from, s.valid_to, s.reason, 'setup', s.id, s.company_id, c.legal_name,
           s.valid_from <= hr.today AND (s.valid_to IS NULL OR s.valid_to >= hr.today)
    FROM public.reward_setup_grant s
    CROSS JOIN today hr
    JOIN public.company c ON c.id = s.company_id AND c.tenant_id = s.tenant_id
    JOIN public.app_user u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
    JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
    WHERE s.tenant_id = app.current_tenant_id() AND s.company_id IS NOT NULL AND s.active
  )
  SELECT h.* FROM holders h, audience a WHERE a.allowed
  ORDER BY h.role, h.name, h.user_id, h.source, h.company_name;
$$;
--> statement-breakpoint
-- 8410 writer; Executive Chairman by full set-up rights (no longer the group administrator); the first set-up door lets a
-- group administrator grant Group Rewards while the tenant has no current eligible Group Rewards grant. Never oneself.
CREATE OR REPLACE FUNCTION app.reward_group_grant_save(p_user uuid, p_role text, p_active boolean, p_expected integer,
 p_valid_from date, p_valid_to date, p_reason text, p_legacy uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); today date:=timezone('Asia/Kuala_Lumpur',now())::date;
 why text:=btrim(p_reason); prior public.reward_group_role_grant; saved public.reward_group_role_grant; legacy public.reward_setup_grant;
 action text; holder text; role_label text; before_line text; after_line text; change_id uuid; next_from date; bootstrap boolean:=false;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(),false) OR NOT coalesce(app.reward_not_viewing_as(),false) THEN
  RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL OR p_role IS NULL OR p_role NOT IN('gr','ctro','hr_admin','ec','er_contact') OR p_active IS NULL OR p_expected IS NULL OR p_expected<0
  OR why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 OR (p_valid_to IS NOT NULL AND p_valid_from IS NOT NULL AND p_valid_to<p_valid_from)
  OR (p_legacy IS NOT NULL AND NOT p_active) THEN
  RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 -- 6b85f06a: every role by a holder of full set-up rights (Group Rewards, HR Admin (Rewards) or CTRO for the whole group).
 -- The first set-up door: Group Rewards granted by a group administrator while no current eligible Group Rewards exists.
 IF NOT coalesce(app.reward_full_config_admin(),false) THEN
  bootstrap:=p_role='gr' AND p_active AND p_legacy IS NULL AND coalesce(app.reward_access_bootstrap_allowed(),false);
  IF NOT bootstrap THEN RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 END IF;
 -- Never oneself: the same login or another login of the same person.
 IF p_user=actor OR EXISTS(SELECT 1 FROM public.app_user a JOIN public.app_user b ON b.person_id=a.person_id AND b.tenant_id=a.tenant_id
   WHERE a.id=actor AND a.tenant_id=t AND a.person_id IS NOT NULL AND b.id=p_user) THEN
  RAISE EXCEPTION 'You cannot add or widen your own Rewards access' USING ERRCODE='42501'; END IF;
 -- The first set-up door is one grant: serialise it per tenant and re-check after the lock.
 IF bootstrap THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(t::text || ':reward-bootstrap', 2250));
  IF coalesce(app.reward_config_group_rewards_reachable(),false) THEN RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text || ':' || p_user::text || ':' || p_role, 2250));
 SELECT * INTO prior FROM public.reward_group_role_grant WHERE tenant_id=t AND user_id=p_user AND role=p_role FOR UPDATE;
 IF coalesce(prior.revision,0)<>p_expected THEN RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF p_active AND NOT app.reward_group_person_eligible(p_user) THEN RAISE EXCEPTION 'Select an eligible employee in this group' USING ERRCODE='22023'; END IF;
 -- A start date is kept when not given (a grant from before dated validity stays open from the start).
 next_from:=CASE WHEN p_valid_from IS NOT NULL THEN p_valid_from WHEN prior.user_id IS NOT NULL THEN prior.valid_from ELSE today END;
 IF p_valid_to IS NOT NULL AND next_from IS NOT NULL AND p_valid_to<next_from THEN RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 -- The first set-up grant must be current today, so the door it closes is the one it used.
 IF bootstrap AND (next_from>today OR (p_valid_to IS NOT NULL AND p_valid_to<today)) THEN RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 IF p_legacy IS NOT NULL THEN
  SELECT * INTO legacy FROM public.reward_setup_grant s WHERE s.id=p_legacy AND s.tenant_id=t AND s.user_id=p_user AND s.role=p_role
   AND s.company_id IS NOT NULL AND s.active FOR UPDATE;
  IF legacy.id IS NULL THEN RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 END IF;
 -- Nothing to change: the same state and dates, or revoking a grant that never existed.
 IF prior.user_id IS NULL AND NOT p_active AND legacy.id IS NULL
  OR prior.user_id IS NOT NULL AND prior.active=p_active AND prior.valid_from IS NOT DISTINCT FROM next_from AND prior.valid_to IS NOT DISTINCT FROM p_valid_to AND legacy.id IS NULL THEN
  RETURN jsonb_build_object('revision',coalesce(prior.revision,0),'changed',false);
 END IF;
 INSERT INTO public.reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,valid_to,reason,created_by)
 VALUES(t,p_user,p_role,p_active,p_expected+1,next_from,p_valid_to,why,actor)
 ON CONFLICT(tenant_id,user_id,role) DO UPDATE SET active=excluded.active,revision=excluded.revision,valid_from=excluded.valid_from,
  valid_to=excluded.valid_to,reason=excluded.reason,created_by=coalesce(public.reward_group_role_grant.created_by,excluded.created_by)
 RETURNING * INTO saved;
 IF legacy.id IS NOT NULL THEN
  UPDATE public.reward_setup_grant SET active=false,revision=revision+1,updated_at=now() WHERE id=legacy.id AND tenant_id=t;
 END IF;
 action:=CASE WHEN prior.user_id IS NULL OR (NOT prior.active AND saved.active) THEN 'granted' WHEN prior.active AND NOT saved.active THEN 'revoked' ELSE 'edited' END;
 role_label:=CASE p_role WHEN 'gr' THEN 'Group Rewards' WHEN 'ctro' THEN 'CTRO' WHEN 'hr_admin' THEN 'HR Admin (Rewards)' WHEN 'er_contact' THEN 'Group ER contact' ELSE 'Executive Chairman' END;
 SELECT p.full_name INTO holder FROM public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id WHERE u.id=p_user AND u.tenant_id=t;
 before_line:=CASE WHEN legacy.id IS NOT NULL THEN 'Old set-up · company ' || coalesce((SELECT c.legal_name FROM public.company c WHERE c.id=legacy.company_id AND c.tenant_id=t),'') || ' · '
   || legacy.valid_from || ' – ' || coalesce(legacy.valid_to::text,'open') || '; ' ELSE '' END
  || CASE WHEN prior.user_id IS NULL THEN 'none' ELSE CASE WHEN prior.active THEN 'Active' ELSE 'Revoked' END || ' · Whole group · '
   || coalesce(prior.valid_from::text,'start') || ' – ' || coalesce(prior.valid_to::text,'open') END;
 after_line:=CASE WHEN saved.active THEN 'Active' ELSE 'Revoked' END || ' · Whole group · ' || coalesce(saved.valid_from::text,'start') || ' – ' || coalesce(saved.valid_to::text,'open')
  || CASE WHEN bootstrap THEN ' · first set-up by a group administrator' ELSE '' END;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'group_role',CASE WHEN bootstrap THEN 'bootstrap-granted' ELSE action END,p_user,left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),
  CASE WHEN legacy.id IS NULL THEN '{}'::uuid[] ELSE ARRAY[legacy.company_id] END,saved.revision::text,'user',actor,
  (SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),why,action='revoked',1,
  jsonb_build_object('area','group_role','itemLabel',left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),'changedCount',1,
   'affected','[]'::jsonb,'highImpact',CASE WHEN action='revoked' THEN '["remove-access"]'::jsonb ELSE '[]'::jsonb END,
   'lines',jsonb_build_array(jsonb_build_object('key',p_role,'label',role_label,'before',before_line,'after',after_line))),
  NULL,'{}',NULL) RETURNING id INTO change_id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',p_user,'reward-access.whole-group-role.changed','user',actor,
  jsonb_build_object('role',p_role,'before',prior.active,'after',saved.active,'revision',saved.revision,'reason',why,
   'validFrom',saved.valid_from,'validTo',saved.valid_to,'beforeValidFrom',prior.valid_from,'beforeValidTo',prior.valid_to,'retiredSetupGrant',legacy.id,'bootstrap',bootstrap));
 RETURN jsonb_build_object('revision',saved.revision,'changed',true,'changeId',change_id,'action',action,
  'label',left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),'highImpact',action='revoked');
END $$;
--> statement-breakpoint
-- 8120 people list as 8510 left it (voided employments filtered); the same audience that may save (full set-up rights,
-- or the first set-up door).
CREATE OR REPLACE FUNCTION app.reward_group_grant_people() RETURNS TABLE(user_id uuid, name text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH gate AS (SELECT (coalesce(app.reward_full_config_admin(),false) OR coalesce(app.reward_access_bootstrap_allowed(),false)) AND coalesce(app.reward_not_viewing_as(),false) AS ok,
   timezone('Asia/Kuala_Lumpur',now())::date AS today)
 SELECT u.id, p.full_name, p.primary_email
 FROM gate g CROSS JOIN public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id
 WHERE g.ok AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=u.tenant_id AND e.person_id=u.person_id AND e.voided_at IS NULL AND e.hired_on<=g.today AND e.blacklisted_at IS NULL
   AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR g.today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))
 ORDER BY p.full_name, u.id LIMIT 5000
$$;
--> statement-breakpoint
-- 8100 body without the group-administrator branch.
CREATE OR REPLACE FUNCTION app.reward_scope_grant_allowed(p_cycle uuid,p_whole_group boolean,p_companies uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false) AND coalesce(app.principal_snapshot_current(),false)
  AND (coalesce(app.reward_full_config_admin(),false)
   OR (NOT coalesce(p_whole_group,false) AND cardinality(coalesce(p_companies,'{}'))>0 AND NOT EXISTS(
    SELECT 1 FROM unnest(p_companies) c(id) WHERE NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=app.current_tenant_id()
     AND u.cycle_id=p_cycle AND u.company_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL AND app.reward_access_manage(u.id)))))
$$;
--> statement-breakpoint
-- 8110 body without the group-administrator branch.
CREATE OR REPLACE FUNCTION app.reward_access_backfill_conflicts(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',k.kind,'seat',k.seat,'scopeId',k.scope_id,
   'scopeName',CASE WHEN k.seat='bg' THEN (SELECT coalesce(nullif(trim(b.name),''),b.code) FROM public.business_unit b WHERE b.id=k.scope_id AND b.tenant_id=k.tenant_id)
    ELSE (SELECT c.legal_name FROM public.company c WHERE c.id=k.scope_id AND c.tenant_id=k.tenant_id) END,'people',k.people) ORDER BY k.seq),'[]')
 FROM public.reward_access_backfill_conflict k
 WHERE k.tenant_id=app.current_tenant_id() AND k.cycle_id=p_cycle AND coalesce(app.reward_not_viewing_as(),false)
  AND (coalesce(app.reward_full_config_admin(),false)
   OR EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=k.tenant_id AND u.cycle_id=p_cycle AND u.deleted_at IS NULL AND app.reward_access_manage(u.id)))
$$;
--> statement-breakpoint
-- 8100 Users read: no group-administrator branch; HR Admin (Rewards) for named companies is listed for every cycle (and
-- with no cycle at all: p_cycle NULL returns only those rows).
CREATE OR REPLACE FUNCTION app.reward_access_scope_rows(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS (SELECT app.current_tenant_id() AS id,(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS day,
   app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false) AND coalesce(app.principal_snapshot_current(),false) AS live,
   coalesce(app.reward_full_config_admin(),false) AS full),
 units AS (SELECT u.id,u.company_id,u.business_unit_id,app.reward_access_manage(u.id) AS manage FROM public.reward_unit u,t
   WHERE u.tenant_id=t.id AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND t.live),
 managed AS (SELECT DISTINCT company_id FROM units,t WHERE t.full OR units.manage),
 login AS (SELECT a.person_id,count(*) AS logins,(array_agg(a.id))[1] AS user_id FROM public.app_user a,t
   WHERE a.tenant_id=t.id AND a.person_id IS NOT NULL AND a.archived_at IS NULL GROUP BY a.person_id),
 bu_name AS (SELECT b.id,coalesce(nullif(trim(b.name),''),b.code) AS name FROM public.business_unit b,t WHERE b.tenant_id=t.id AND b.id IN(SELECT business_unit_id FROM units)),
 grants AS (
  SELECT g.*,ARRAY(SELECT DISTINCT u.company_id FROM units u WHERE g.whole_group OR u.company_id=ANY(g.company_ids) OR u.business_unit_id=ANY(g.business_unit_ids)) AS reach
  FROM public.reward_scope_grant g,t WHERE g.tenant_id=t.id AND t.live
   AND (g.cycle_id=p_cycle OR g.role='hr_admin' AND t.full)),
 org AS (
  SELECT s.*,e.person_id,p.full_name,p.primary_email,
   e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR t.day<=least(e.resignation_date,e.last_working_date,e.terminated_on)) AS employed,
   ARRAY(SELECT DISTINCT u.company_id FROM units u WHERE (s.seat='bu' AND u.company_id=s.scope_id) OR (s.seat='bg' AND u.business_unit_id=s.scope_id)) AS reach
  FROM t CROSS JOIN public.reward_org_seat s
  JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t.id
  JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t.id
  WHERE s.tenant_id=t.id AND s.cycle_id=p_cycle AND s.seat IN('bu','bg') AND t.live)
 SELECT jsonb_build_object(
  'grants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'userId',g.user_id,'name',p.full_name,'email',p.primary_email,'role',g.role,
     'coversUserId',g.covers_user_id,'coversName',cp.full_name,'wholeGroup',g.whole_group,
     'companies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name) ORDER BY c.legal_name,c.id) FROM public.company c WHERE c.id=ANY(g.company_ids) AND c.tenant_id=g.tenant_id),'[]'),
     'units',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) ORDER BY b.name,b.id) FROM bu_name b WHERE b.id=ANY(g.business_unit_ids)),'[]'),
     'validFrom',g.valid_from,'validTo',g.valid_to,'status',g.status,'revision',g.revision,'reason',g.reason,
     'eligible',app.reward_group_person_eligible(g.user_id)) ORDER BY g.role,p.full_name,g.id)
    FROM grants g JOIN public.app_user a ON a.id=g.user_id AND a.tenant_id=g.tenant_id LEFT JOIN public.person p ON p.id=a.person_id AND p.tenant_id=g.tenant_id
     LEFT JOIN public.app_user ca ON ca.id=g.covers_user_id AND ca.tenant_id=g.tenant_id LEFT JOIN public.person cp ON cp.id=ca.person_id AND cp.tenant_id=g.tenant_id,t
    WHERE t.full OR g.reach && ARRAY(SELECT company_id FROM managed)),'[]'),
  'org',coalesce((SELECT jsonb_agg(jsonb_build_object('seat',o.seat,'scopeId',o.scope_id,
     'scopeName',CASE WHEN o.seat='bg' THEN (SELECT b.name FROM bu_name b WHERE b.id=o.scope_id) ELSE (SELECT c.legal_name FROM public.company c WHERE c.id=o.scope_id AND c.tenant_id=o.tenant_id) END,
     'name',o.full_name,'email',o.primary_email,'employed',o.employed,'since',(o.updated_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
     'userId',CASE WHEN l.logins=1 THEN l.user_id END,'logins',coalesce(l.logins,0),'employmentId',o.employment_id) ORDER BY o.seat DESC,o.full_name,o.scope_id)
    FROM org o LEFT JOIN login l ON l.person_id=o.person_id,t WHERE t.full OR o.reach && ARRAY(SELECT company_id FROM managed)),'[]'))
$$;
--> statement-breakpoint
-- 5580 body; a whole-group role change is recorded by a holder of full set-up rights (no longer the group administrator).
CREATE OR REPLACE FUNCTION app.reward_config_change_record(p_area text,p_action text,p_item uuid,p_label text,p_companies uuid[],p_version text,p_reason text,p_high_impact boolean,p_changed integer,p_summary jsonb,p_subject_unit uuid,p_subject_entries uuid[],p_restored_from text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();actor_person uuid;result uuid;companies uuid[]:=coalesce(p_companies,'{}');allowed boolean;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) THEN RAISE EXCEPTION 'Rewards configuration change log writer required' USING ERRCODE='42501'; END IF;
 -- The actor's PERSON is recorded when the login has one; an account without a person is still the actor.
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t AND archived_at IS NULL;
 IF EXISTS(SELECT 1 FROM unnest(companies) c WHERE NOT EXISTS(SELECT 1 FROM public.company x WHERE x.id=c AND x.tenant_id=t)) THEN RAISE EXCEPTION 'Rewards configuration companies must be in this tenant' USING ERRCODE='42501'; END IF;
 IF p_area='access' THEN
  -- An access row records the actor's own access request that was applied without a second approval.
  allowed:=EXISTS(SELECT 1 FROM public.reward_access_request q WHERE q.id=p_item AND q.tenant_id=t AND q.requested_by=actor AND q.status='applied_no_second_approval');
 ELSIF p_area='group_role' THEN allowed:=coalesce(app.reward_full_config_admin(),false);
 ELSIF p_area='role_permission' AND cardinality(companies)=0 AND to_regprocedure('app.reward_role_permission_immediate()') IS NOT NULL THEN
  -- The Role permissions grid (board db14e49c), when installed, names its own immediate authority.
  EXECUTE 'select app.reward_role_permission_immediate()' INTO allowed;
 ELSIF cardinality(companies)=0 THEN allowed:=app.reward_config_editor(NULL);
 ELSE allowed:=NOT EXISTS(SELECT 1 FROM unnest(companies) c WHERE NOT app.reward_config_editor(c));
 END IF;
 IF NOT coalesce(allowed,false) THEN RAISE EXCEPTION 'Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_subject_unit IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.id=p_subject_unit AND u.tenant_id=t) THEN RAISE EXCEPTION 'Rewards review not found' USING ERRCODE='42501'; END IF;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,p_area,p_action,p_item,btrim(p_label),companies,p_version,'user',actor,actor_person,btrim(p_reason),coalesce(p_high_impact,false),coalesce(p_changed,0),coalesce(p_summary,'{}'::jsonb),p_subject_unit,coalesce(p_subject_entries,'{}'),p_restored_from)
 RETURNING id INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
-- 2250 body; the directory is for holders of full set-up rights (no longer the group administrator).
CREATE OR REPLACE FUNCTION app.reward_group_role_directory()
RETURNS TABLE(user_id uuid, name text, role text, active boolean, eligible boolean, revision integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT g.user_id, p.full_name, g.role, g.active,
         app.reward_group_person_eligible(g.user_id), g.revision
  FROM public.reward_group_role_grant g
  JOIN public.app_user u ON u.id = g.user_id AND u.tenant_id = g.tenant_id
  JOIN public.person p ON p.id = u.person_id AND p.tenant_id = g.tenant_id
  WHERE g.tenant_id = app.current_tenant_id()
    AND app.principal_snapshot_current() AND coalesce(app.reward_full_config_admin(),false) AND app.reward_not_viewing_as()
  ORDER BY p.full_name, g.user_id, g.role;
$$;
--> statement-breakpoint
-- 0947 body; the HR Admin exemption is HR Admin (Rewards) of the review's company.
CREATE OR REPLACE FUNCTION app.reward_access_exemption(wanted_unit uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM app.reward_roles(r.id) role WHERE role='gr') THEN 'gr'
 WHEN EXISTS(SELECT 1 FROM app.reward_roles(r.id) role WHERE role='ctro') THEN 'ctro'
 WHEN app.reward_admin(r.company_id) THEN 'hr_admin' END
 FROM public.reward_unit r WHERE r.id=wanted_unit AND r.tenant_id=app.current_tenant_id() AND r.deleted_at IS NULL AND app.reward_access_manage(r.id);
$$;
--> statement-breakpoint
-- 0947 body; the requester's authority fingerprint reads HR Admin (Rewards) grants instead of role_assignment.
CREATE OR REPLACE FUNCTION app.reward_access_requester_fingerprint(wanted_user uuid,wanted_unit uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH hr AS (
  SELECT g.tenant_id,g.user_id,to_jsonb(g) AS grant_row,'group:'||g.role AS k FROM public.reward_group_role_grant g
  WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=wanted_user AND g.role='hr_admin' AND g.active
   AND (g.valid_from IS NULL OR g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date) AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
  UNION ALL
  SELECT s.tenant_id,s.user_id,to_jsonb(s),'scope:'||s.id FROM public.reward_scope_grant s JOIN public.reward_unit r ON r.id=wanted_unit AND r.tenant_id=s.tenant_id
  WHERE s.tenant_id=app.current_tenant_id() AND s.user_id=wanted_user AND s.role='hr_admin' AND s.status='active' AND r.company_id=ANY(s.company_ids)
   AND s.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (s.valid_to IS NULL OR s.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
 )
 SELECT encode(sha256(convert_to(jsonb_build_object('people',app.reward_member_people_fingerprint(u.id,r.id),
 'grants',COALESCE((SELECT jsonb_agg(h.grant_row ORDER BY h.k) FROM hr h),'[]'::jsonb),
 'seats',COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.reward_member m WHERE m.tenant_id=u.tenant_id AND m.unit_id=r.id AND m.user_id=u.id AND m.role IN('gr','ctro','bu','bg','pbp') AND app.reward_member_eligible_internal(m.id)),'[]'::jsonb))::text,'UTF8')),'hex')
 FROM public.app_user u JOIN public.reward_unit r ON r.tenant_id=u.tenant_id WHERE u.id=wanted_user AND r.id=wanted_unit AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
 AND (EXISTS(SELECT 1 FROM hr)
 OR EXISTS(SELECT 1 FROM public.reward_member m WHERE m.tenant_id=u.tenant_id AND m.unit_id=r.id AND m.user_id=u.id AND m.role IN('gr','ctro','bu','bg','pbp') AND app.reward_member_eligible_internal(m.id)));
$$;
--> statement-breakpoint
-- 0681 body; counts the company's live HR Admins (Rewards), whole group or named, instead of platform administrators.
CREATE OR REPLACE FUNCTION app.reward_access_admin_count(wanted_company uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT count(DISTINCT u.id) FROM public.app_user u
 CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today) d
 WHERE u.tenant_id=app.current_tenant_id() AND app.reward_admin(wanted_company) AND u.archived_at IS NULL AND NOT app.login_blocked_on(u.id,d.today)
  AND app.reward_group_person_eligible(u.id)
  AND (EXISTS(SELECT 1 FROM public.reward_group_role_grant g WHERE g.tenant_id=u.tenant_id AND g.user_id=u.id AND g.role='hr_admin' AND g.active
    AND (g.valid_from IS NULL OR g.valid_from<=d.today) AND (g.valid_to IS NULL OR g.valid_to>=d.today))
   OR EXISTS(SELECT 1 FROM public.reward_scope_grant s WHERE s.tenant_id=u.tenant_id AND s.user_id=u.id AND s.role='hr_admin' AND s.status='active'
    AND wanted_company=ANY(s.company_ids) AND s.valid_from<=d.today AND (s.valid_to IS NULL OR s.valid_to>=d.today)));
$$;
--> statement-breakpoint
-- 8170 body; holders are Rewards grants only (the platform HR Admin UNION is gone, HR Admin (Rewards) for named companies
-- joins), and a group_role / access change also reaches the person it is about. The final line still only gates the
-- notification dispatcher's own call context. Keeps 8510 (voided employments filtered) and 8670 (still employed:
-- terminated_on empty or later than today in Kuala Lumpur; a blocked login is not addressed).
CREATE OR REPLACE FUNCTION app.reward_config_change_recipients(wanted_change uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH change AS (
  SELECT c.* FROM public.reward_config_change c WHERE c.id=wanted_change AND c.tenant_id=app.current_tenant_id()
   AND (c.actor_kind='user' OR (c.actor_kind='system' AND c.area='preparation' AND c.action='org-changes'))
 ), holder AS (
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
  SELECT s.user_id FROM public.reward_scope_grant s JOIN change c ON c.tenant_id=s.tenant_id
   WHERE s.role='hr_admin' AND s.status='active' AND s.company_ids && c.company_ids
    AND s.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (s.valid_to IS NULL OR s.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
  UNION
  -- 6b85f06a: the person a whole-group grant (item = the person) or a scope grant (item = the grant) is about.
  SELECT c.item_id FROM change c WHERE c.area='group_role' AND c.item_id IS NOT NULL
  UNION
  SELECT s.user_id FROM change c JOIN public.reward_scope_grant s ON s.id=c.item_id AND s.tenant_id=c.tenant_id WHERE c.area='access'
 )
 SELECT DISTINCT e.id FROM holder h
  JOIN change c ON true
  JOIN public.app_user a ON a.id=h.user_id AND a.tenant_id=c.tenant_id
  JOIN public.employment e ON e.person_id=a.person_id AND e.tenant_id=a.tenant_id AND e.voided_at IS NULL
 WHERE a.archived_at IS NULL AND a.person_id IS NOT NULL AND a.person_id IS DISTINCT FROM c.actor_person_id AND a.id IS DISTINCT FROM c.actor_id
  AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND (e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date) AND NOT app.login_blocked(a.id)
  AND app.is_admin() AND (app.current_user_id() IS NULL OR app.is_group_admin());
$$;
--> statement-breakpoint
-- 8270 body; holders are Rewards grants only (the platform HR Admin UNION is gone). The final line gates the dispatcher.
-- Keeps 8510 (voided employments filtered) and 8670 (the still-employed and blocked-login rules).
CREATE OR REPLACE FUNCTION app.reward_data_sync_recipients(p_run uuid,p_hr_admin boolean) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH run AS(SELECT r.tenant_id FROM public.reward_data_sync_run r WHERE r.id=p_run AND r.tenant_id=app.current_tenant_id() AND r.actor_kind='system'),
 holder AS(
  SELECT g.user_id FROM public.reward_group_role_grant g JOIN run ON run.tenant_id=g.tenant_id
   WHERE g.active AND (g.role='gr' OR (p_hr_admin AND g.role='hr_admin')) AND app.reward_group_person_eligible(g.user_id))
 SELECT DISTINCT e.id FROM holder h JOIN run ON true
  JOIN public.app_user a ON a.id=h.user_id AND a.tenant_id=run.tenant_id
  JOIN public.employment e ON e.person_id=a.person_id AND e.tenant_id=a.tenant_id AND e.voided_at IS NULL
 WHERE a.archived_at IS NULL AND a.person_id IS NOT NULL AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND (e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date) AND NOT app.login_blocked(a.id)
  AND app.is_admin() AND (app.current_user_id() IS NULL OR app.is_group_admin())
$$;
--> statement-breakpoint

-- 6. HR Admin (Rewards) for named companies: add, change or revoke (reward_scope_grant role 'hr_admin', no cycle). By a
--    holder of full set-up rights; never oneself; companies of this tenant; an eligible employee's live login when active;
--    one Rewards change-log row (area access) and one domain event; the caller sends the notice.
CREATE FUNCTION app.reward_hr_admin_grant_save(p_id uuid,p_expected integer,p_user uuid,p_companies uuid[],p_valid_from date,p_valid_to date,p_status text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); why text:=btrim(p_reason); prior public.reward_scope_grant; saved public.reward_scope_grant;
 companies uuid[]; label text; before_line text; after_line text; change_id uuid; names text;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(),false) OR NOT coalesce(app.reward_not_viewing_as(),false)
  OR NOT coalesce(app.reward_full_config_admin(),false) THEN
  RAISE EXCEPTION 'Rewards access authority required' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL OR p_status IS NULL OR p_status NOT IN('active','revoked') OR p_valid_from IS NULL OR (p_valid_to IS NOT NULL AND p_valid_to<p_valid_from)
  OR why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 OR p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'invalid-grant' USING ERRCODE='22023'; END IF;
 IF p_user=actor OR EXISTS(SELECT 1 FROM public.app_user a JOIN public.app_user b ON b.person_id=a.person_id AND b.tenant_id=a.tenant_id
   WHERE a.id=actor AND a.tenant_id=t AND a.person_id IS NOT NULL AND b.id=p_user) THEN
  RAISE EXCEPTION 'You cannot add or widen your own Rewards access' USING ERRCODE='42501'; END IF;
 companies:=ARRAY(SELECT DISTINCT c FROM unnest(coalesce(p_companies,'{}')) c ORDER BY 1);
 IF cardinality(companies)=0 OR cardinality(companies)>500
  OR EXISTS(SELECT 1 FROM unnest(companies) c(id) WHERE NOT EXISTS(SELECT 1 FROM public.company x WHERE x.id=c.id AND x.tenant_id=t)) THEN
  RAISE EXCEPTION 'invalid-scope' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text || ':' || p_user::text || ':hr_admin', 2250));
 IF p_id IS NULL THEN
  IF p_expected<>0 THEN RAISE EXCEPTION 'This access changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 ELSE
  SELECT * INTO prior FROM public.reward_scope_grant WHERE id=p_id AND tenant_id=t FOR UPDATE;
  IF prior.id IS NULL OR prior.revision<>p_expected THEN RAISE EXCEPTION 'This access changed. Reload before saving.' USING ERRCODE='40001'; END IF;
  IF prior.role<>'hr_admin' OR prior.user_id<>p_user OR prior.status='revoked' THEN RAISE EXCEPTION 'invalid-grant' USING ERRCODE='22023'; END IF;
 END IF;
 IF p_status='active' AND NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=p_user AND u.tenant_id=t AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
  THEN RAISE EXCEPTION 'Choose an active existing login account in this tenant' USING ERRCODE='22023'; END IF;
 IF p_status='active' AND NOT app.reward_group_person_eligible(p_user) THEN RAISE EXCEPTION 'Choose an active employee' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL THEN
  INSERT INTO public.reward_scope_grant(tenant_id,cycle_id,user_id,role,covers_user_id,whole_group,company_ids,business_unit_ids,valid_from,valid_to,status,revision,reason,updated_by)
  VALUES(t,NULL,p_user,'hr_admin',NULL,false,companies,'{}',p_valid_from,p_valid_to,p_status,1,why,actor) RETURNING * INTO saved;
 ELSE
  UPDATE public.reward_scope_grant SET company_ids=companies,valid_from=p_valid_from,valid_to=p_valid_to,status=p_status,revision=revision+1,reason=why,updated_by=actor,updated_at=now()
  WHERE id=p_id RETURNING * INTO saved;
 END IF;
 SELECT string_agg(c.legal_name,', ' ORDER BY c.legal_name) INTO names FROM public.company c WHERE c.tenant_id=t AND c.id=ANY(saved.company_ids);
 label:='Rewards access · '||coalesce((SELECT p.full_name FROM public.app_user a JOIN public.person p ON p.id=a.person_id AND p.tenant_id=a.tenant_id WHERE a.id=p_user AND a.tenant_id=t),'User')||' · HR Admin (Rewards)';
 before_line:=CASE WHEN prior.id IS NULL THEN 'none' ELSE initcap(prior.status)||' · '||coalesce((SELECT string_agg(c.legal_name,', ' ORDER BY c.legal_name) FROM public.company c WHERE c.tenant_id=t AND c.id=ANY(prior.company_ids)),'')
  ||' · '||prior.valid_from||' – '||coalesce(prior.valid_to::text,'open') END;
 after_line:=CASE WHEN saved.status='revoked' THEN 'Revoked' ELSE 'Active' END||' · '||coalesce(names,'')||' · '||saved.valid_from||' – '||coalesce(saved.valid_to::text,'open');
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'access',CASE WHEN prior.id IS NULL THEN 'scope-granted' WHEN saved.status='revoked' THEN 'scope-revoked' ELSE 'scope-changed' END,saved.id,left(label,300),
  ARRAY(SELECT DISTINCT x FROM unnest(saved.company_ids||coalesce(prior.company_ids,'{}')) x ORDER BY 1),saved.revision::text,'user',actor,
  (SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),why,saved.status='revoked',1,
  jsonb_build_object('area','access','itemLabel',left(label,300),'changedCount',1,'affected','[]'::jsonb,
   'highImpact',CASE WHEN saved.status='revoked' THEN '["remove-access"]'::jsonb ELSE '[]'::jsonb END,
   'lines',jsonb_build_array(jsonb_build_object('key','hr_admin:'||p_user,'label',left(label,300),'before',before_line,'after',after_line))),
  NULL,'{}',NULL) RETURNING id INTO change_id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',p_user,'reward-access.scope-grant.changed','user',actor,jsonb_build_object('grantId',saved.id,'cycleId',NULL,'role','hr_admin',
  'before',CASE WHEN prior.id IS NULL THEN NULL ELSE jsonb_build_object('status',prior.status,'companyIds',prior.company_ids,'validFrom',prior.valid_from,'validTo',prior.valid_to) END,
  'after',jsonb_build_object('status',saved.status,'companyIds',saved.company_ids,'validFrom',saved.valid_from,'validTo',saved.valid_to),
  'revision',saved.revision,'reason',why));
 RETURN jsonb_build_object('id',saved.id,'revision',saved.revision,'changeId',change_id,'label',left(label,300),'highImpact',saved.status='revoked',
  'companies',to_jsonb(saved.company_ids));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_hr_admin_grant_save(uuid,integer,uuid,uuid[],date,date,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_hr_admin_grant_save(uuid,integer,uuid,uuid[],date,date,text,text) TO ai_hr_app;
--> statement-breakpoint

-- 7. The carry-over decision: Group Rewards only; never one's own row; a reason. Keep writes the grant through the normal
--    writer (whole group: app.reward_group_grant_save; named companies: app.reward_hr_admin_grant_save), which writes the
--    normal Activity row; Revoke writes one Activity row and never touches role_assignment.
CREATE FUNCTION app.reward_access_carryover_decide(p_id uuid,p_expected integer,p_keep boolean,p_whole_group boolean,p_companies uuid[],
 p_valid_from date,p_valid_to date,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); today date:=timezone('Asia/Kuala_Lumpur',now())::date; why text:=btrim(p_reason);
 c public.reward_access_carryover; result jsonb; prior_rev integer; holder text; label text; change_id uuid; source_line text; companies uuid[];
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(),false) OR NOT coalesce(app.reward_not_viewing_as(),false)
  OR NOT EXISTS(SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role='gr') THEN
  RAISE EXCEPTION 'Group Rewards decides carried-over Rewards access' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR p_expected IS NULL OR p_keep IS NULL OR why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000
  OR (p_keep AND (p_valid_from IS NULL OR (p_valid_to IS NOT NULL AND p_valid_to<p_valid_from))) THEN
  RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM public.reward_access_carryover x WHERE x.id=p_id AND x.tenant_id=t FOR UPDATE;
 IF c.id IS NULL OR c.state<>'pending' OR c.revision<>p_expected THEN RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF c.user_id=actor OR EXISTS(SELECT 1 FROM public.app_user a JOIN public.app_user b ON b.person_id=a.person_id AND b.tenant_id=a.tenant_id
   WHERE a.id=actor AND a.tenant_id=t AND a.person_id IS NOT NULL AND b.id=c.user_id) THEN
  RAISE EXCEPTION 'You cannot add or widen your own Rewards access' USING ERRCODE='42501'; END IF;
 SELECT p.full_name INTO holder FROM public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id WHERE u.id=c.user_id AND u.tenant_id=t;
 source_line:='Pending confirmation · was '||CASE c.source_role WHEN 'super_admin' THEN 'Security Center system administrator' WHEN 'hr_admin_group' THEN 'Security Center HR Admin (whole group)'
  ELSE 'Security Center HR Admin for '||coalesce((SELECT string_agg(x.legal_name,', ' ORDER BY x.legal_name) FROM public.company x WHERE x.tenant_id=t AND x.id=ANY(c.source_company_ids)),'companies') END;
 IF p_keep THEN
  IF coalesce(p_whole_group,false) THEN
   SELECT coalesce((SELECT g.revision FROM public.reward_group_role_grant g WHERE g.tenant_id=t AND g.user_id=c.user_id AND g.role='hr_admin'),0) INTO prior_rev;
   result:=app.reward_group_grant_save(c.user_id,'hr_admin',true,prior_rev,p_valid_from,p_valid_to,why,NULL);
   companies:='{}';
  ELSE
   companies:=ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_companies,'{}')) x ORDER BY 1);
   result:=app.reward_hr_admin_grant_save(NULL,0,c.user_id,companies,p_valid_from,p_valid_to,'active',why);
  END IF;
  change_id:=(result->>'changeId')::uuid;
 ELSE
  label:=left(coalesce(holder,'Rewards user')||' · carried-over access',300);
  INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
  VALUES(t,'access','carryover-revoked',c.id,label,c.proposed_company_ids,(c.revision+1)::text,'user',actor,(SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),why,false,1,
   jsonb_build_object('area','access','itemLabel',label,'changedCount',1,'affected','[]'::jsonb,'highImpact','[]'::jsonb,
    'lines',jsonb_build_array(jsonb_build_object('key','carryover:'||c.user_id,'label',label,'before',source_line,'after','Revoked · no Rewards access; Security Center role unchanged'))),
   NULL,'{}',NULL) RETURNING id INTO change_id;
 END IF;
 UPDATE public.reward_access_carryover SET state=CASE WHEN p_keep THEN 'kept' ELSE 'revoked' END,decided_by=actor,decided_at=now(),reason=why,
  kept_whole_group=CASE WHEN p_keep THEN coalesce(p_whole_group,false) END,kept_company_ids=CASE WHEN p_keep THEN companies END,
  kept_valid_from=CASE WHEN p_keep THEN p_valid_from END,kept_valid_to=CASE WHEN p_keep THEN p_valid_to END,revision=revision+1
 WHERE id=c.id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',c.user_id,'reward-access.carryover.decided','user',actor,jsonb_build_object('carryoverId',c.id,'kept',p_keep,'sourceRole',c.source_role,
  'wholeGroup',CASE WHEN p_keep THEN coalesce(p_whole_group,false) END,'companyIds',to_jsonb(companies),'validFrom',p_valid_from,'validTo',p_valid_to,'reason',why,'changeId',change_id));
 RETURN jsonb_build_object('kept',p_keep,'changeId',change_id,'label',coalesce(result->>'label',label),'highImpact',false,'revision',c.revision+1,
  'area',CASE WHEN p_keep AND coalesce(p_whole_group,false) THEN 'group_role' ELSE 'access' END,'action',CASE WHEN p_keep THEN coalesce(result->>'action','scope-granted') ELSE 'carryover-revoked' END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_carryover_decide(uuid,integer,boolean,boolean,uuid[],date,date,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_access_carryover_decide(uuid,integer,boolean,boolean,uuid[],date,date,text) TO ai_hr_app;
--> statement-breakpoint

-- 8. Mark the access list as reviewed (Group Rewards), with an Activity row.
CREATE FUNCTION app.reward_access_review_mark(p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); today date:=timezone('Asia/Kuala_Lumpur',now())::date; note text:=nullif(btrim(coalesce(p_note,'')),'');
 review public.reward_access_review; change_id uuid;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(),false) OR NOT coalesce(app.reward_not_viewing_as(),false)
  OR NOT EXISTS(SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role='gr') THEN
  RAISE EXCEPTION 'Group Rewards reviews the Rewards access list' USING ERRCODE='42501'; END IF;
 IF note IS NOT NULL AND char_length(note)>2000 THEN RAISE EXCEPTION 'invalid-note' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reward_access_review(tenant_id,reviewed_on,reviewed_by,note) VALUES(t,today,actor,note) RETURNING * INTO review;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'access','list-reviewed',review.id,'Rewards access list','{}',today::text,'user',actor,(SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),
  CASE WHEN note IS NULL OR char_length(note)<10 THEN 'Quarterly review of the Rewards access list'||CASE WHEN note IS NULL THEN '' ELSE ': '||note END ELSE note END,false,0,
  jsonb_build_object('area','access','itemLabel','Rewards access list','changedCount',0,'affected','[]'::jsonb,'highImpact','[]'::jsonb,
   'lines',jsonb_build_array(jsonb_build_object('key','reviewed','label','Last reviewed','before',(SELECT max(r.reviewed_on)::text FROM public.reward_access_review r WHERE r.tenant_id=t AND r.id<>review.id),'after',today::text))),
  NULL,'{}',NULL) RETURNING id INTO change_id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',review.id,'reward-access.list-reviewed','user',actor,jsonb_build_object('reviewedOn',today,'note',note,'changeId',change_id));
 RETURN jsonb_build_object('reviewedOn',today,'changeId',change_id);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_review_mark(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_access_review_mark(text) TO ai_hr_app;
--> statement-breakpoint

-- 9. The page's one read of the carry-over list, the last review and the companies HR Admin (Rewards) may be given for. Audience: full set-up rights, an eligible Group
--    Rewards seat or the first set-up door (read only); canDecide / canReview: a current Group Rewards grant.
CREATE FUNCTION app.reward_access_owner_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH v AS (
  SELECT app.current_tenant_id() AS t,
   coalesce(app.principal_snapshot_current(),false) AND coalesce(app.reward_not_viewing_as(),false)
    AND (coalesce(app.reward_full_config_admin(),false) OR coalesce(app.reward_access_bootstrap_allowed(),false)
     OR EXISTS(SELECT 1 FROM public.reward_member m JOIN public.reward_unit r ON r.id=m.unit_id AND r.tenant_id=m.tenant_id AND r.deleted_at IS NULL
      WHERE m.tenant_id=app.current_tenant_id() AND m.user_id=app.current_user_id() AND m.role='gr' AND app.reward_member_eligible_internal(m.id))) AS allowed,
   EXISTS(SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role='gr') AS gr,
   coalesce(app.reward_full_config_admin(),false) AS full
 ), last AS (
  SELECT r.reviewed_on,p.full_name AS by_name FROM public.reward_access_review r CROSS JOIN v
  LEFT JOIN public.app_user a ON a.id=r.reviewed_by AND a.tenant_id=r.tenant_id LEFT JOIN public.person p ON p.id=a.person_id AND p.tenant_id=a.tenant_id
  WHERE r.tenant_id=v.t AND v.allowed ORDER BY r.reviewed_on DESC,r.created_at DESC LIMIT 1
 )
 SELECT jsonb_build_object(
  'allowed',v.allowed,'canDecide',v.allowed AND v.gr,'canReview',v.allowed AND v.gr,
  -- The companies HR Admin (Rewards) may be given for (every company of the tenant), for a holder of full set-up rights.
  'companies',CASE WHEN v.allowed AND v.full THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'name',x.legal_name) ORDER BY x.legal_name,x.id)
    FROM public.company x WHERE x.tenant_id=v.t),'[]') ELSE '[]' END,
  'lastReview',(SELECT jsonb_build_object('on',l.reviewed_on,'by',l.by_name) FROM last l),
  'carryover',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'userId',c.user_id,'name',p.full_name,'email',p.primary_email,'sourceRole',c.source_role,
    'sourceCompanies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'name',x.legal_name) ORDER BY x.legal_name,x.id) FROM public.company x WHERE x.tenant_id=c.tenant_id AND x.id=ANY(c.source_company_ids)),'[]'),
    'proposedWholeGroup',c.proposed_whole_group,
    'proposedCompanies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'name',x.legal_name) ORDER BY x.legal_name,x.id) FROM public.company x WHERE x.tenant_id=c.tenant_id AND x.id=ANY(c.proposed_company_ids)),'[]'),
    'revision',c.revision,'eligible',app.reward_group_person_eligible(c.user_id)) ORDER BY p.full_name,c.id)
   FROM public.reward_access_carryover c JOIN public.app_user a ON a.id=c.user_id AND a.tenant_id=c.tenant_id LEFT JOIN public.person p ON p.id=a.person_id AND p.tenant_id=a.tenant_id
   WHERE c.tenant_id=v.t AND v.allowed AND c.state='pending'),'[]'))
 FROM v
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_owner_state() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_access_owner_state() TO ai_hr_app;
--> statement-breakpoint
-- HR Admin (Rewards) is the administrator role the platform HR Admin used to supply, not a review stage: holding it alone
-- does not confine its holder to a stage's figures and decisions (the 2250 restrictions keep confining GR, CTRO and EC).
-- A kept carry-over therefore acts exactly as the platform HR Admin did before (no group role, no stage restriction).
DROP POLICY reward_entry_group_stage_update ON public.reward_entry;
--> statement-breakpoint
CREATE POLICY reward_entry_group_stage_update ON public.reward_entry AS RESTRICTIVE FOR UPDATE TO ai_hr_app
USING (NOT EXISTS (SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role<>'hr_admin') OR app.reward_group_figures_stage_allowed(unit_id))
WITH CHECK (NOT EXISTS (SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role<>'hr_admin') OR app.reward_group_figures_stage_allowed(unit_id));
--> statement-breakpoint
DROP POLICY reward_decision_group_stage_insert ON public.reward_decision;
--> statement-breakpoint
CREATE POLICY reward_decision_group_stage_insert ON public.reward_decision AS RESTRICTIVE FOR INSERT TO ai_hr_app
WITH CHECK (NOT EXISTS (SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role<>'hr_admin')
  OR app.reward_group_decision_stage_allowed(unit_id, from_stage));
