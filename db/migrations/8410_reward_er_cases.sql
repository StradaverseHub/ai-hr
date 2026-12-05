-- Boards 5932fc04 + 8144aa3b: IR / ER cases, recorded centrally in Data Centre and applied automatically in Team Review.
-- docs/adr/2026-11-30-reward-desk-data-centre-matrices.md (amended 5 December 2026) records the decision.
--
-- One owner: public.reward_er_case holds every IR / ER case (employment, reward year, case reference, the three
-- effects, Active / Closed). Only Group Rewards (whole group), HR Admin (whole group) and the new Group ER contact
-- (reward_group_role_grant role 'er_contact', saved on Access › Users) read or change it, through the definer functions
-- below (no direct table grant; RLS enabled without a policy, as 8170's tables). Every add, edit, close and upload writes
-- one Rewards change-log row (area 'er_case') that only those three see on Activity, and never a co-administrator notice.
--
-- Projection: reward_entry.case_effects (new, nullable, no default: a metadata-only change on the populated table) is the
-- engine's input. It holds {promotion,bonus,increment} for every entry of an open annual review (draft to Executive
-- Chairman) whose employment has a case for the review's reward year, written only here: on insert by a BEFORE INSERT
-- trigger, and by app.reward_er_case_project when a case changes (one set-based UPDATE per write). Posted reviews keep
-- the value they had (a review already approved is not reopened). NULL means no case on the list: the engine and the SQL
-- mirrors then read the earlier erCase / erDecision marks unchanged, so history before this migration reads as before.
-- case_effects is a separate column, not part of facts, so the review digest, the preparation invalidation trigger
-- (3701, owned by its purpose role and not replaced) and the approval digest are untouched: a case change recalculates
-- the figures and pools at read time without reopening a released form. Where a released form or a review in the route
-- is affected, the same transaction appends 'reward-unit.eligibility-changed' (payload: the count only) for the current
-- approver; the notice names no case.
--
-- Also: the 'er_contact' role (grant CHECK, writer, held-role predicate; never one of app.reward_current_group_roles, so
-- it reaches no review); the role grid row 'ercases.manage' (fixed Full for Group Rewards, HR Admin and the Group ER
-- contact); the change-log area 'er_case' and its visibility; Cycle readiness D04 as a live count (8290 body); the Data
-- check and its blocker mirror (8080 and 7970 bodies) reading the case list. One-off backfill: every erCase mark on an
-- annual review becomes a case (source data_check), with counts reported by NOTICE and one system change-log row per
-- tenant.

-- 1. The case list.
CREATE TABLE public.reward_er_case(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 employment_id uuid NOT NULL,
 company_id uuid NOT NULL,
 reward_year integer NOT NULL CHECK (reward_year BETWEEN 2000 AND 2200),
 case_ref text NOT NULL CHECK (char_length(btrim(case_ref)) BETWEEN 1 AND 80 AND case_ref=btrim(case_ref)),
 recorded_on date NOT NULL,
 revoke_promotion boolean NOT NULL DEFAULT true,
 revoke_bonus boolean NOT NULL DEFAULT true,
 revoke_increment boolean NOT NULL DEFAULT true,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
 closed_reason text CHECK (closed_reason IS NULL OR char_length(btrim(closed_reason)) BETWEEN 10 AND 2000),
 closed_at timestamptz, closed_by uuid REFERENCES public.app_user(id),
 source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','data_check','core','upload')),
 note text CHECK (note IS NULL OR char_length(note)<=2000),
 created_by uuid REFERENCES public.app_user(id), created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>=1),
 CONSTRAINT reward_er_case_ref_unique UNIQUE (tenant_id,employment_id,reward_year,case_ref),
 FOREIGN KEY(employment_id,tenant_id) REFERENCES public.employment(id,tenant_id),
 FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id),
 CONSTRAINT reward_er_case_closed CHECK ((status='closed')=(closed_at IS NOT NULL) AND (status='active' OR closed_reason IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX reward_er_case_year ON public.reward_er_case(tenant_id,reward_year,status);
--> statement-breakpoint
CREATE INDEX reward_er_case_employment ON public.reward_er_case(tenant_id,employment_id,reward_year) WHERE status='active';
--> statement-breakpoint
ALTER TABLE public.reward_er_case ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_er_case FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Company deletion's in-use check for IR / ER cases (core/company-refs.ts), the 8010 opening pattern: an
-- administrator of the company learns only whether a case row exists, never the case.
CREATE FUNCTION app.reward_er_case_company_in_use(wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT CASE WHEN app.principal_snapshot_current() AND app.is_admin() AND EXISTS (
    SELECT 1 FROM public.company c
    WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_company
      AND app.is_admin_for(coalesce(app.company_org_current_parent(c.id), c.id))
  ) THEN EXISTS (
    SELECT 1 FROM public.reward_er_case e
    WHERE e.tenant_id = app.current_tenant_id() AND e.company_id = wanted_company
  ) ELSE false END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.reward_entry ADD COLUMN case_effects jsonb;
--> statement-breakpoint
ALTER TABLE public.reward_entry ADD CONSTRAINT reward_entry_case_effects_shape CHECK (case_effects IS NULL OR (jsonb_typeof(case_effects)='object'
 AND jsonb_typeof(case_effects->'promotion')='boolean' AND jsonb_typeof(case_effects->'bonus')='boolean' AND jsonb_typeof(case_effects->'increment')='boolean'
 AND case_effects-ARRAY['promotion','bonus','increment']='{}'::jsonb));
--> statement-breakpoint

-- 2. The Group ER contact role: a whole-group grant that is not a review role.
ALTER TABLE public.reward_group_role_grant DROP CONSTRAINT reward_group_role_grant_role_check;
--> statement-breakpoint
ALTER TABLE public.reward_group_role_grant ADD CONSTRAINT reward_group_role_grant_role_check CHECK (role IN ('gr','ctro','ec','hr_admin','er_contact'));
--> statement-breakpoint
-- The change-log areas: the 5540 list, 8290's branch_rating and yer_branch, and er_case.
ALTER TABLE public.reward_config_change DROP CONSTRAINT reward_config_change_area_check;
--> statement-breakpoint
ALTER TABLE public.reward_config_change ADD CONSTRAINT reward_config_change_area_check
 CHECK(area IN('salary','bonus','pat','plan','shared','exemption','senior','upload','preparation','access','role_permission','group_role','limit','offcycle','branch_rating','yer_branch','er_case'));
--> statement-breakpoint
-- 8120 body; the Group ER contact grant is excluded: whole-group review roles only.
CREATE OR REPLACE FUNCTION app.reward_current_group_roles() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT g.role FROM public.reward_group_role_grant g
  CROSS JOIN (SELECT timezone('Asia/Kuala_Lumpur', now())::date AS today) d
  WHERE g.tenant_id = app.current_tenant_id() AND g.user_id = app.current_user_id() AND g.role <> 'er_contact'
    AND g.active AND (g.valid_from IS NULL OR g.valid_from <= d.today) AND (g.valid_to IS NULL OR g.valid_to >= d.today)
    AND app.principal_snapshot_current()
    AND app.reward_not_viewing_as() AND app.reward_group_person_eligible(g.user_id);
$$;
--> statement-breakpoint
CREATE FUNCTION app.reward_er_contact_current() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.reward_group_role_grant g
  CROSS JOIN (SELECT timezone('Asia/Kuala_Lumpur', now())::date AS today) d
  WHERE g.tenant_id = app.current_tenant_id() AND g.user_id = app.current_user_id() AND g.role = 'er_contact'
    AND g.active AND (g.valid_from IS NULL OR g.valid_from <= d.today) AND (g.valid_to IS NULL OR g.valid_to >= d.today)
    AND app.principal_snapshot_current() AND app.reward_not_viewing_as() AND app.reward_group_person_eligible(g.user_id));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_contact_current() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_contact_current() TO ai_hr_app;
--> statement-breakpoint
-- 5400 body; 'er_contact' is held through its own current grant.
CREATE OR REPLACE FUNCTION app.reward_actor_holds_role(wanted_role text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND (
  wanted_role IN (SELECT app.reward_current_group_roles())
  OR wanted_role='er_contact' AND app.reward_er_contact_current()
  OR EXISTS(SELECT 1 FROM public.reward_setup_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.user_id=app.current_user_id() AND g.active AND g.role=wanted_role
   AND g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date))
  OR EXISTS(SELECT 1 FROM public.reward_member m WHERE m.tenant_id=app.current_tenant_id() AND m.user_id=app.current_user_id()
   AND (m.role=wanted_role OR wanted_role='proxy_bg' AND m.role='bg' AND m.covers_user_id IS NOT NULL)
   AND m.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (m.valid_to IS NULL OR m.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date))
  OR wanted_role='hr_admin' AND EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.tenant_id=app.current_tenant_id() AND r.app_user_id=app.current_user_id() AND r.role::text='hr_admin'));
$$;
--> statement-breakpoint
-- Who may read and change the case list: whole-group Group Rewards, whole-group HR Admin (a whole-group grant or a
-- group-wide platform HR Admin) and a current Group ER contact. Never while viewing as someone else.
CREATE FUNCTION app.reward_er_case_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL
  AND coalesce(app.principal_snapshot_current(),false) AND coalesce(app.reward_not_viewing_as(),false) AND (
  EXISTS(SELECT 1 FROM app.reward_current_group_roles() AS g(role) WHERE g.role IN ('gr','hr_admin'))
  OR EXISTS(SELECT 1 FROM public.role_assignment r JOIN public.app_user u ON u.id=r.app_user_id AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL
   WHERE r.tenant_id=app.current_tenant_id() AND r.app_user_id=app.current_user_id() AND r.role::text='hr_admin' AND r.company_id IS NULL)
  OR app.reward_er_contact_current());
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_allowed() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_allowed() TO ai_hr_app;
--> statement-breakpoint
-- 5580 body; IR / ER case entries are seen only by the three case-list roles.
CREATE OR REPLACE FUNCTION app.reward_config_change_visible(wanted_area text,wanted_companies uuid[]) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT app.current_user_id() IS NOT NULL AND CASE WHEN wanted_area='er_case' THEN coalesce(app.reward_er_case_allowed(),false) ELSE (
  CASE WHEN cardinality(wanted_companies)=0 THEN app.reward_config_editor(NULL)
   ELSE NOT EXISTS(SELECT 1 FROM unnest(wanted_companies) c WHERE NOT app.reward_config_editor(c)) END
  OR wanted_area IN('salary','bonus') AND app.reward_config_library_viewer()) END;
$$;
--> statement-breakpoint
-- The companies whose Rewards configuration the principal edits, for the read rule below to ask once per statement.
-- Owner-defined; the policy's role only. The same company set as app.reward_config_editor(company) (8070 body) over the
-- tenant's companies, asked as one set-based statement (scale rule 2: no function call per company): the principal's
-- own questions once, then the grant, seat, role and company-tree tables joined once.
--  - Principal: a live login of this tenant that is not viewing as someone else (8070). A whole-group authority admits
--    every company: app.reward_full_config_admin() (8050), or a Group Rewards / CTRO group role (8070's CTRO branch
--    and app.reward_setup_allowed(company,'manage')'s Group Rewards branch, 2250).
--  - Setup grants: an active, dated-in Group Rewards ('manage', 2250) or CTRO (8070) reward_setup_grant, group-wide
--    or on the company.
--  - Review seats: app.reward_roles(unit) holding 'ctro' (8070) or 'gr' (2250) on a live review of the company. The
--    group-role half of app.reward_roles is the whole-group branch above; the seat half is the principal's own CTRO /
--    Group Rewards reward_member row, eligible as app.reward_member_state (2206) decides for those roles: a login not
--    blocked on today's Kuala Lumpur date, inside the seat's window, and not under resignation notice unless the seat
--    was restored with the current People fingerprint (asked only for a restored seat while under notice).
--  - HR Admin: an hr_admin session grant (app.has_role_for, 0603) and an hr_admin role_assignment (8070), each
--    group-wide or on the company or one of its ancestors. Ancestry is app.is_company_descendant (2126 / 2302) for every
--    company at once: each company's parent from the latest published mapping in effect today, else its own parent,
--    walked upwards over this tenant's companies until it leaves them or repeats.
CREATE FUNCTION app.reward_config_editor_companies() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH RECURSIVE principal AS MATERIALIZED(
  SELECT u.tenant_id,u.id AS user_id,d.today,
   coalesce(app.reward_full_config_admin(),false)
    OR EXISTS(SELECT 1 FROM app.reward_current_group_roles() g(role) WHERE g.role IN('gr','ctro')) AS whole_group,
   NOT app.login_blocked_on(u.id,d.today) AS seat_login,
   EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=u.tenant_id AND e.person_id=u.person_id AND e.tender_resignation_date<=d.today
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR d.today<=least(e.resignation_date,e.last_working_date,e.terminated_on))) AS on_notice
  FROM public.app_user u CROSS JOIN (SELECT timezone('Asia/Kuala_Lumpur',now())::date AS today) d
  WHERE app.current_user_id() IS NOT NULL AND u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id()
   AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND coalesce(app.reward_not_viewing_as(),false)
 ),
 tenant_company AS MATERIALIZED(SELECT c.id,c.parent_company_id FROM public.company c JOIN principal p ON c.tenant_id=p.tenant_id),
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
 hr_session AS MATERIALIZED(SELECT g.company_id FROM app.current_grants() g WHERE g.role='hr_admin'),
 hr_assigned AS MATERIALIZED(
  SELECT r.company_id FROM principal p JOIN public.role_assignment r ON r.tenant_id=p.tenant_id AND r.app_user_id=p.user_id
  WHERE r.role::text='hr_admin'
 ),
 parent AS MATERIALIZED(
  SELECT c.id,CASE WHEN latest.company_id IS NOT NULL THEN latest.parent_company_id ELSE c.parent_company_id END AS parent_id
  FROM tenant_company c LEFT JOIN(
   SELECT DISTINCT ON(m.company_id) m.company_id,m.parent_company_id
   FROM principal p JOIN public.company_organisation_mapping m ON m.tenant_id=p.tenant_id
   JOIN public.company_organisation_run r ON r.id=m.run_id AND r.tenant_id=m.tenant_id
   WHERE r.state='published' AND r.effective_on<=p.today
   ORDER BY m.company_id,r.effective_on DESC,r.published_at DESC,r.id DESC
  ) latest ON latest.company_id=c.id
  WHERE EXISTS(SELECT 1 FROM hr_session) AND EXISTS(SELECT 1 FROM hr_assigned)
 ),
 ancestry(company_id,ancestor_id,path) AS(
  SELECT p.id,p.id,ARRAY[p.id] FROM parent p
  UNION ALL
  SELECT a.company_id,up.id,a.path||up.id FROM ancestry a JOIN parent child ON child.id=a.ancestor_id JOIN parent up ON up.id=child.parent_id
  WHERE NOT(up.id=ANY(a.path))
 ),
 hr_company AS(
  SELECT a.company_id AS id FROM ancestry a JOIN hr_session s ON s.company_id IS NULL OR s.company_id=a.ancestor_id
  INTERSECT
  SELECT a.company_id FROM ancestry a JOIN hr_assigned r ON r.company_id IS NULL OR r.company_id=a.ancestor_id
 )
 SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}'::uuid[]) FROM tenant_company c
 WHERE (SELECT p.whole_group FROM principal p)
  OR c.id IN(SELECT id FROM grant_company UNION ALL SELECT id FROM seat_company UNION ALL SELECT id FROM hr_company);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_config_editor_companies() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_config_editor_companies() TO ai_hr_app;
--> statement-breakpoint
-- Whether the principal may read the 'salary' / 'bonus' change-log rows (a Grade Ladder library viewer), for the read
-- rule below to ask once per statement. Owner-defined; the policy's role only. It answers exactly
-- app.reward_config_library_viewer() (5580 body, unchanged), asked here as the owner, so the read rule depends on this
-- function rather than on app.reward_config_library_viewer(): that predicate stays an application call only, executable
-- by ai_hr_app and in no policy (5620; test/rewards-config-grants-lock.test.ts), and no role that reaches the rule
-- needs EXECUTE on it.
CREATE FUNCTION app.reward_config_change_library_reader() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(app.reward_config_library_viewer(),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_config_change_library_reader() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_config_change_library_reader() TO ai_hr_app;
--> statement-breakpoint
-- 5400 read rule in the ADR 0181 per-statement form. An 'er_case' row asks the case-list question once per statement.
-- Every other area asks app.reward_config_change_visible()'s questions once per statement too, not once per row
-- (gate-fix, focused run 47515754748: that function cost about 4 ms a row for a principal who edits nothing, a Group ER
-- contact, an employee or a company administrator reading other companies' rows): app.reward_config_editor(NULL),
-- the library viewer (app.reward_config_change_library_reader(), which answers app.reward_config_library_viewer()) and
-- the companies app.reward_config_editor admits are InitPlans, and each row only compares its company list with them. Same population as app.reward_config_change_visible(area,company_ids): an empty
-- list needs the group editor; otherwise every listed company must be one the principal edits (a NULL entry, the group
-- editor); or a 'salary' / 'bonus' row and a library viewer. That function itself is unchanged.
ALTER POLICY reward_config_change_read ON public.reward_config_change USING(
 tenant_id=app.current_tenant_id()
 AND CASE WHEN area='er_case' THEN coalesce((SELECT app.reward_er_case_allowed()),false)
  ELSE app.current_user_id() IS NOT NULL AND (
   CASE WHEN cardinality(company_ids)=0 THEN coalesce((SELECT app.reward_config_editor(NULL)),false)
    ELSE array_remove(company_ids,NULL)<@coalesce((SELECT app.reward_config_editor_companies()),'{}'::uuid[])
     AND (array_position(company_ids,NULL) IS NULL OR coalesce((SELECT app.reward_config_editor(NULL)),false)) END
   OR area IN('salary','bonus') AND coalesce((SELECT app.reward_config_change_library_reader()),false)) END
 AND (subject_unit_id IS NULL OR NOT EXISTS(SELECT 1 FROM unnest(subject_entry_ids) e WHERE NOT app.reward_private_entry_visible(subject_unit_id,e))));
--> statement-breakpoint

-- 3. The projection. One open annual review of the case's reward year per company; effects are the OR of the person's
--    active cases (a closed case leaves all three false).
CREATE FUNCTION app.reward_er_case_effects(p_tenant uuid,p_employment uuid,p_year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN count(*)=0 THEN NULL ELSE jsonb_build_object(
  'promotion',coalesce(bool_or(c.revoke_promotion) FILTER (WHERE c.status='active'),false),
  'bonus',coalesce(bool_or(c.revoke_bonus) FILTER (WHERE c.status='active'),false),
  'increment',coalesce(bool_or(c.revoke_increment) FILTER (WHERE c.status='active'),false)) END
 FROM public.reward_er_case c WHERE c.tenant_id=p_tenant AND c.employment_id=p_employment AND c.reward_year=p_year;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_effects(uuid,uuid,integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.reward_entry_case_effects_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE yr integer;
BEGIN
 SELECT c.year INTO yr FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
  WHERE u.id=NEW.unit_id AND u.tenant_id=NEW.tenant_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status IN ('draft','bg','gr','ctro','ec');
 NEW.case_effects:=CASE WHEN yr IS NULL THEN NULL ELSE app.reward_er_case_effects(NEW.tenant_id,NEW.employment_id,yr) END;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_entry_case_effects_stamp() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER reward_entry_case_effects BEFORE INSERT ON public.reward_entry FOR EACH ROW EXECUTE FUNCTION app.reward_entry_case_effects_stamp();
--> statement-breakpoint
-- Re-project the given people's open reviews of one reward year (one statement), then append the eligibility notice for
-- each affected review whose form has opened. Returns the affected reviews.
CREATE FUNCTION app.reward_er_case_project(p_tenant uuid,p_actor uuid,p_employments uuid[],p_year integer)
RETURNS TABLE(unit_id uuid,people integer,opened boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN QUERY WITH target AS (
   SELECT x.id,x.unit_id,app.reward_er_case_effects(p_tenant,x.employment_id,p_year) AS effects
   FROM public.reward_entry x JOIN public.reward_unit u ON u.id=x.unit_id AND u.tenant_id=x.tenant_id
   JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
   WHERE x.tenant_id=p_tenant AND x.employment_id=ANY(p_employments) AND c.year=p_year
    AND u.kind='annual' AND u.deleted_at IS NULL AND u.status IN ('draft','bg','gr','ctro','ec')),
  changed AS (UPDATE public.reward_entry x SET case_effects=target.effects FROM target
   WHERE x.id=target.id AND x.tenant_id=p_tenant AND x.case_effects IS DISTINCT FROM target.effects RETURNING x.unit_id),
  units AS (SELECT changed.unit_id,count(*)::integer AS people FROM changed GROUP BY changed.unit_id),
  shaped AS (SELECT units.unit_id,units.people,(NOT u.preparation_required OR u.status<>'draft' OR coalesce(gv.state->'preparation'->>'state'='released',false)) AS opened
   FROM units JOIN public.reward_unit u ON u.id=units.unit_id AND u.tenant_id=p_tenant
   LEFT JOIN public.reward_governance gv ON gv.unit_id=u.id AND gv.tenant_id=p_tenant),
  noticed AS (INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
   SELECT p_tenant,'reward-unit',shaped.unit_id,'reward-unit.eligibility-changed',(CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END)::public.actor_type,p_actor,
    jsonb_build_object('count',shaped.people) FROM shaped WHERE shaped.opened RETURNING 1)
  SELECT shaped.unit_id,shaped.people,shaped.opened FROM shaped WHERE (SELECT count(*) FROM noticed)>=0;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_project(uuid,uuid,uuid[],integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint

-- 4. Reads and commands (Data Centre › IR / ER cases). Each read is one statement; each command writes the case, the
--    projection, the notices and one change-log row in the caller's transaction.
CREATE FUNCTION app.reward_er_case_list(p_year integer,p_status text,p_company uuid,p_business_unit uuid,p_query text,p_offset integer,p_limit integer,p_today date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); yr integer; lim integer:=least(greatest(coalesce(p_limit,50),1),200); off integer:=least(greatest(coalesce(p_offset,0),0),1000000);
 q text:=nullif(lower(btrim(coalesce(p_query,''))),''); st text:=CASE WHEN p_status IN ('active','closed') THEN p_status ELSE 'all' END; result jsonb;
BEGIN
 IF NOT coalesce(app.reward_er_case_allowed(),false) THEN RETURN NULL; END IF;
 yr:=coalesce(p_year,extract(year FROM coalesce(p_today,timezone('Asia/Kuala_Lumpur',now())::date))::integer);
 WITH base AS (SELECT c.*,e.employee_code,p.full_name AS name,co.legal_name AS company,
   (SELECT ru.business_unit_id FROM public.reward_unit ru JOIN public.reward_cycle rc ON rc.id=ru.cycle_id AND rc.tenant_id=ru.tenant_id
     WHERE ru.tenant_id=t AND ru.company_id=c.company_id AND ru.kind='annual' AND ru.deleted_at IS NULL AND rc.year=c.reward_year ORDER BY ru.created_at DESC LIMIT 1) AS business_unit_id,
   cp.full_name AS created_by_name
   FROM public.reward_er_case c JOIN public.employment e ON e.id=c.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t JOIN public.company co ON co.id=c.company_id AND co.tenant_id=t
   LEFT JOIN public.app_user cu ON cu.id=c.created_by AND cu.tenant_id=t LEFT JOIN public.person cp ON cp.id=cu.person_id AND cp.tenant_id=t
   WHERE c.tenant_id=t AND c.reward_year=yr),
 named AS (SELECT base.*,coalesce(nullif(btrim(b.label),''),b.name,b.code) AS business_unit FROM base LEFT JOIN public.business_unit b ON b.id=base.business_unit_id AND b.tenant_id=t),
 picked AS (SELECT * FROM named WHERE (st='all' OR named.status=st) AND (p_company IS NULL OR named.company_id=p_company)
   AND (p_business_unit IS NULL OR named.business_unit_id=p_business_unit)
   AND (q IS NULL OR position(q IN lower(coalesce(named.name,'')||' '||coalesce(named.employee_code,'')||' '||named.case_ref))>0))
 SELECT jsonb_build_object('year',yr,
  'years',(SELECT coalesce(jsonb_agg(y ORDER BY y DESC),'[]'::jsonb) FROM (SELECT DISTINCT c.reward_year AS y FROM public.reward_er_case c WHERE c.tenant_id=t
    UNION SELECT yr UNION SELECT DISTINCT rc.year FROM public.reward_cycle rc WHERE rc.tenant_id=t) ys),
  'summary',(SELECT jsonb_build_object('active',count(DISTINCT employment_id) FILTER (WHERE status='active'),'cases',count(*),
    'closed',count(*) FILTER (WHERE status='closed'),
    'recent',count(*) FILTER (WHERE status='active' AND created_at>=now()-interval '7 days')) FROM named),
  'caseDue',(SELECT max(CASE WHEN s.settings->>'caseDecisionBy' ~ '^\d{4}-\d{2}-\d{2}$' THEN (s.settings->>'caseDecisionBy')::date END)
    FROM public.reward_cycle_setting s JOIN public.reward_cycle rc ON rc.id=s.cycle_id AND rc.tenant_id=s.tenant_id WHERE s.tenant_id=t AND rc.year=yr),
  'companies',(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id',named.company_id,'name',named.company)),'[]'::jsonb) FROM named),
  'businessUnits',(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id',named.business_unit_id,'name',named.business_unit)),'[]'::jsonb) FROM named WHERE named.business_unit_id IS NOT NULL),
  'total',(SELECT count(*) FROM picked),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'revision',x.revision,'employmentId',x.employment_id,'employeeCode',coalesce(x.employee_code,''),'name',x.name,
    'companyId',x.company_id,'company',x.company,'businessUnit',x.business_unit,'caseRef',x.case_ref,'recordedOn',x.recorded_on,'rewardYear',x.reward_year,
    'promotion',x.revoke_promotion,'bonus',x.revoke_bonus,'increment',x.revoke_increment,'status',x.status,'source',x.source,'note',x.note,
    'closedReason',x.closed_reason,'closedAt',x.closed_at,'createdByName',x.created_by_name,'createdAt',x.created_at,
    -- "New": added or changed in the last 7 days (there is no per-user visit marker; ADR amendment of 5 December 2026).
    'isNew',greatest(x.created_at,x.updated_at)>=now()-interval '7 days') ORDER BY x.status,x.name,x.case_ref,x.id),'[]'::jsonb)
    FROM (SELECT * FROM picked ORDER BY status,name,case_ref,id OFFSET off LIMIT lim) x)) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_list(integer,text,uuid,uuid,text,integer,integer,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_list(integer,text,uuid,uuid,text,integer,integer,date) TO ai_hr_app;
--> statement-breakpoint
-- The Add form's employee picker: current employees only, by name or employee ID, at most 20.
CREATE FUNCTION app.reward_er_case_employees(p_query text,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); q text:=nullif(lower(btrim(coalesce(p_query,''))),''); result jsonb;
BEGIN
 IF NOT coalesce(app.reward_er_case_allowed(),false) THEN RETURN NULL; END IF;
 IF q IS NULL OR char_length(q)<2 THEN RETURN '[]'::jsonb; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.id,'employeeCode',x.employee_code,'name',x.full_name,'company',x.legal_name) ORDER BY x.full_name,x.employee_code),'[]'::jsonb) INTO result
 FROM (SELECT e.id,coalesce(e.employee_code,'') AS employee_code,p.full_name,co.legal_name FROM public.employment e
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t JOIN public.company co ON co.id=e.company_id AND co.tenant_id=t
   WHERE e.tenant_id=t AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))
    AND position(q IN lower(coalesce(p.full_name,'')||' '||coalesce(e.employee_code,'')))>0
   ORDER BY p.full_name,e.employee_code LIMIT 20) x;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_employees(text,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_employees(text,date) TO ai_hr_app;
--> statement-breakpoint
-- One change-log row (area 'er_case'): who, when, the reason and before / after lines. No co-administrator notice.
CREATE FUNCTION app.reward_er_case_log(p_tenant uuid,p_actor uuid,p_action text,p_item uuid,p_label text,p_companies uuid[],p_reason text,p_lines jsonb,p_count integer)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(p_tenant,'er_case',p_action,p_item,left(p_label,300),coalesce(p_companies,'{}'),NULL,CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END,p_actor,
  (SELECT a.person_id FROM public.app_user a WHERE a.id=p_actor AND a.tenant_id=p_tenant),p_reason,false,greatest(p_count,1),
  jsonb_build_object('area','er_case','itemLabel',left(p_label,300),'changedCount',greatest(p_count,1),'affected','[]'::jsonb,'highImpact','[]'::jsonb,'lines',coalesce(p_lines,'[]'::jsonb)),
  NULL,'{}',NULL) RETURNING id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_log(uuid,uuid,text,uuid,text,uuid[],text,jsonb,integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.reward_er_case_effect_text(p boolean,b boolean,i boolean) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(nullif(concat_ws(', ',CASE WHEN p THEN 'Promotion' END,CASE WHEN b THEN 'Bonus' END,CASE WHEN i THEN 'Increment' END),''),'No effect')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_effect_text(boolean,boolean,boolean) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Add (p_id NULL) or edit one case. Edit keeps the employment; a closed case is reopened only by an edit that says so.
CREATE FUNCTION app.reward_er_case_save(p_id uuid,p_expected integer,p_employment uuid,p_year integer,p_case_ref text,p_recorded_on date,
 p_promotion boolean,p_bonus boolean,p_increment boolean,p_note text,p_reason text,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); prior public.reward_er_case; saved public.reward_er_case; emp public.employment;
 who text; why text:=nullif(btrim(coalesce(p_reason,'')),''); ref text:=btrim(coalesce(p_case_ref,'')); units jsonb;
BEGIN
 IF NOT coalesce(app.reward_er_case_allowed(),false) THEN RAISE EXCEPTION 'IR / ER case authority required' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR ref='' OR char_length(ref)>80 OR p_recorded_on IS NULL OR p_recorded_on>p_today
  OR p_promotion IS NULL OR p_bonus IS NULL OR p_increment IS NULL OR NOT (p_promotion OR p_bonus OR p_increment)
  OR char_length(coalesce(p_note,''))>2000 OR (why IS NOT NULL AND char_length(why) NOT BETWEEN 10 AND 2000) THEN
  RAISE EXCEPTION 'Complete the case' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL THEN
  SELECT * INTO emp FROM public.employment e WHERE e.id=p_employment AND e.tenant_id=t AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
   AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on));
  IF emp.id IS NULL THEN RAISE EXCEPTION 'Choose a current employee' USING ERRCODE='22023'; END IF;
  INSERT INTO public.reward_er_case(tenant_id,employment_id,company_id,reward_year,case_ref,recorded_on,revoke_promotion,revoke_bonus,revoke_increment,source,note,created_by,updated_by)
  VALUES(t,emp.id,emp.company_id,p_year,ref,p_recorded_on,p_promotion,p_bonus,p_increment,'manual',nullif(btrim(coalesce(p_note,'')),''),actor,actor)
  ON CONFLICT ON CONSTRAINT reward_er_case_ref_unique DO NOTHING RETURNING * INTO saved;
  IF saved.id IS NULL THEN RAISE EXCEPTION 'This employee already has a case with that reference for the year' USING ERRCODE='23505'; END IF;
 ELSE
  IF why IS NULL THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE='22023'; END IF;
  SELECT * INTO prior FROM public.reward_er_case c WHERE c.id=p_id AND c.tenant_id=t FOR UPDATE;
  IF prior.id IS NULL THEN RAISE EXCEPTION 'Case not found' USING ERRCODE='22023'; END IF;
  IF prior.revision<>p_expected THEN RAISE EXCEPTION 'This case changed. Reload before saving.' USING ERRCODE='40001'; END IF;
  BEGIN
   UPDATE public.reward_er_case SET reward_year=p_year,case_ref=ref,recorded_on=p_recorded_on,revoke_promotion=p_promotion,revoke_bonus=p_bonus,revoke_increment=p_increment,
    note=nullif(btrim(coalesce(p_note,'')),''),updated_by=actor,updated_at=now(),revision=revision+1
   WHERE id=prior.id AND tenant_id=t RETURNING * INTO saved;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'This employee already has a case with that reference for the year' USING ERRCODE='23505';
  END;
 END IF;
 SELECT p.full_name INTO who FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t WHERE e.id=saved.employment_id AND e.tenant_id=t;
 PERFORM app.reward_er_case_log(t,actor,CASE WHEN prior.id IS NULL THEN 'saved' ELSE 'changed' END,saved.id,
  coalesce(who,'Employee')||' · IR / ER case '||saved.case_ref||' · '||saved.reward_year,ARRAY[saved.company_id],
  coalesce(why,'IR / ER case added.'),jsonb_build_array(
   jsonb_build_object('key','effect','label','Effect','before',CASE WHEN prior.id IS NULL THEN NULL ELSE app.reward_er_case_effect_text(prior.revoke_promotion,prior.revoke_bonus,prior.revoke_increment) END,
    'after',app.reward_er_case_effect_text(saved.revoke_promotion,saved.revoke_bonus,saved.revoke_increment)),
   jsonb_build_object('key','case','label','Case','before',CASE WHEN prior.id IS NULL THEN NULL ELSE prior.case_ref||' · '||prior.reward_year||' · '||prior.recorded_on END,
    'after',saved.case_ref||' · '||saved.reward_year||' · '||saved.recorded_on)),1);
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.unit_id,'people',x.people,'opened',x.opened)),'[]'::jsonb) INTO units
  FROM app.reward_er_case_project(t,actor,ARRAY[saved.employment_id],saved.reward_year) x;
 IF prior.id IS NOT NULL AND prior.reward_year<>saved.reward_year THEN
  units:=units||(SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.unit_id,'people',x.people,'opened',x.opened)),'[]'::jsonb)
   FROM app.reward_er_case_project(t,actor,ARRAY[prior.employment_id],prior.reward_year) x);
 END IF;
 RETURN jsonb_build_object('id',saved.id,'revision',saved.revision,'units',units);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_save(uuid,integer,uuid,integer,text,date,boolean,boolean,boolean,text,text,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_save(uuid,integer,uuid,integer,text,date,boolean,boolean,boolean,text,text,date) TO ai_hr_app;
--> statement-breakpoint
-- Close one case (a reason of 10 characters or more). Eligibility returns from that point; nothing approved reopens.
CREATE FUNCTION app.reward_er_case_close(p_id uuid,p_expected integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); prior public.reward_er_case; saved public.reward_er_case; who text;
 why text:=nullif(btrim(coalesce(p_reason,'')),''); units jsonb;
BEGIN
 IF NOT coalesce(app.reward_er_case_allowed(),false) THEN RAISE EXCEPTION 'IR / ER case authority required' USING ERRCODE='42501'; END IF;
 IF why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO prior FROM public.reward_er_case c WHERE c.id=p_id AND c.tenant_id=t FOR UPDATE;
 IF prior.id IS NULL THEN RAISE EXCEPTION 'Case not found' USING ERRCODE='22023'; END IF;
 IF prior.revision<>p_expected OR prior.status<>'active' THEN RAISE EXCEPTION 'This case changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 UPDATE public.reward_er_case SET status='closed',closed_reason=why,closed_at=now(),closed_by=actor,updated_by=actor,updated_at=now(),revision=revision+1
  WHERE id=prior.id AND tenant_id=t RETURNING * INTO saved;
 SELECT p.full_name INTO who FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t WHERE e.id=saved.employment_id AND e.tenant_id=t;
 PERFORM app.reward_er_case_log(t,actor,'closed',saved.id,coalesce(who,'Employee')||' · IR / ER case '||saved.case_ref||' · '||saved.reward_year,ARRAY[saved.company_id],why,
  jsonb_build_array(jsonb_build_object('key','status','label','Status','before','Active','after','Closed')),1);
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.unit_id,'people',x.people,'opened',x.opened)),'[]'::jsonb) INTO units
  FROM app.reward_er_case_project(t,actor,ARRAY[saved.employment_id],saved.reward_year) x;
 RETURN jsonb_build_object('id',saved.id,'revision',saved.revision,'units',units);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_close(uuid,integer,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_close(uuid,integer,text) TO ai_hr_app;
--> statement-breakpoint
-- Upload: the parsed file rows (at most 2,000) checked in one statement. Each row is add, update, unchanged or
-- rejected with its reason (employee, ambiguous, year, reference, date, effects, status, duplicate, closeReason).
CREATE FUNCTION app.reward_er_case_upload_check(p_rows jsonb,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); result jsonb;
BEGIN
 IF NOT coalesce(app.reward_er_case_allowed(),false) THEN RETURN NULL; END IF;
 IF jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows)>2000 THEN RAISE EXCEPTION 'Upload at most 2,000 rows' USING ERRCODE='22023'; END IF;
 WITH r AS (SELECT (x->>'line')::integer AS line,btrim(coalesce(x->>'employeeCode','')) AS code,btrim(coalesce(x->>'caseRef','')) AS ref,
   CASE WHEN x->>'recordedOn' ~ '^\d{4}-\d{2}-\d{2}$' THEN (x->>'recordedOn')::date END AS recorded_on,
   CASE WHEN x->>'rewardYear' ~ '^\d{4}$' THEN (x->>'rewardYear')::integer END AS yr,
   (x->>'promotion')::boolean AS p,(x->>'bonus')::boolean AS b,(x->>'increment')::boolean AS i,
   CASE WHEN x->>'status' IN ('active','closed') THEN x->>'status' END AS status,nullif(btrim(coalesce(x->>'note','')),'') AS note
   FROM jsonb_array_elements(p_rows) x),
 emp AS (SELECT r.line,count(e.id) AS n,(array_agg(e.id ORDER BY e.id))[1] AS employment_id,(array_agg(e.company_id ORDER BY e.id))[1] AS company_id,
   (array_agg(p.full_name ORDER BY e.id))[1] AS name
   FROM r LEFT JOIN public.employment e ON e.tenant_id=t AND r.code<>'' AND lower(e.employee_code)=lower(r.code) AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))
   LEFT JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t GROUP BY r.line),
 j AS (SELECT r.*,emp.n,emp.employment_id,emp.company_id,emp.name,
   -- the first row for a case is judged; a later row for the same employee, year and reference is the duplicate.
   row_number() OVER (PARTITION BY emp.employment_id,r.yr,lower(r.ref) ORDER BY r.line) AS dup,
   c.id AS case_id,c.revision AS case_revision,c.status AS case_status,c.recorded_on AS c_recorded,c.revoke_promotion AS cp,c.revoke_bonus AS cb,c.revoke_increment AS ci,c.note AS c_note
   FROM r JOIN emp ON emp.line=r.line
   LEFT JOIN public.reward_er_case c ON c.tenant_id=t AND c.employment_id=emp.employment_id AND c.reward_year=r.yr AND c.case_ref=r.ref),
 judged AS (SELECT j.*,CASE WHEN j.code='' OR j.n=0 THEN 'employee' WHEN j.n>1 THEN 'ambiguous' WHEN j.yr IS NULL OR j.yr NOT BETWEEN 2000 AND 2200 THEN 'year'
   WHEN j.ref='' OR char_length(j.ref)>80 THEN 'reference' WHEN j.recorded_on IS NULL OR j.recorded_on>p_today THEN 'date'
   WHEN j.p IS NULL OR j.b IS NULL OR j.i IS NULL OR NOT (j.p OR j.b OR j.i) THEN 'effects' WHEN j.status IS NULL THEN 'status'
   WHEN char_length(coalesce(j.note,''))>2000 THEN 'note' WHEN j.dup>1 THEN 'duplicate'
   WHEN j.status='closed' AND j.case_id IS NULL THEN 'closeUnknown' END AS reason FROM j)
 SELECT jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object('line',line,'employeeCode',code,'name',name,'employmentId',employment_id,'companyId',company_id,
   'caseRef',ref,'recordedOn',recorded_on,'rewardYear',yr,'promotion',p,'bonus',b,'increment',i,'status',status,'note',note,'caseId',case_id,'revision',case_revision,
   'outcome',CASE WHEN reason IS NOT NULL THEN 'rejected' WHEN case_id IS NULL THEN 'add'
    WHEN case_status=status AND c_recorded=recorded_on AND cp=p AND cb=b AND ci=i AND c_note IS NOT DISTINCT FROM note THEN 'unchanged'
    WHEN case_status='closed' AND status='active' THEN 'rejected' ELSE 'update' END,
   'reason',CASE WHEN reason IS NOT NULL THEN reason WHEN case_status='closed' AND status='active' THEN 'reopen' END) ORDER BY line),'[]'::jsonb)) INTO result FROM judged;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_upload_check(jsonb,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_upload_check(jsonb,date) TO ai_hr_app;
--> statement-breakpoint
-- Apply one chunk of an upload (the bulk-job kernel's step, packs/rewards/er-case-upload-job.ts): the same check, then
-- the accepted rows of this chunk only (adds and updates; a closing row closes with the upload reason), the projection
-- and the notices, in the step's own short transaction. Set-based; no per-row loop. Rows that changed since the preview
-- are rejected again here and counted. The upload's one change-log row is written when the job finishes.
CREATE FUNCTION app.reward_er_case_upload_apply(p_rows jsonb,p_reason text,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); why text:=nullif(btrim(coalesce(p_reason,'')),''); checked jsonb;
 added integer:=0; updated integer:=0; rejected integer:=0; wanted integer; companies uuid[];
BEGIN
 IF NOT coalesce(app.reward_er_case_allowed(),false) THEN RAISE EXCEPTION 'IR / ER case authority required' USING ERRCODE='42501'; END IF;
 IF why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows)>200 THEN RAISE EXCEPTION 'Apply at most 200 rows at a time' USING ERRCODE='22023'; END IF;
 checked:=coalesce(app.reward_er_case_upload_check(p_rows,p_today)->'rows','[]'::jsonb);
 SELECT count(*) INTO rejected FROM jsonb_array_elements(checked) x WHERE x->>'outcome' NOT IN ('add','update');
 WITH u AS (SELECT (x->>'employmentId')::uuid AS employment_id,(x->>'companyId')::uuid AS company_id,x->>'caseRef' AS ref,(x->>'recordedOn')::date AS recorded_on,
   (x->>'rewardYear')::integer AS yr,(x->>'promotion')::boolean AS p,(x->>'bonus')::boolean AS b,(x->>'increment')::boolean AS i,x->>'note' AS note
   FROM jsonb_array_elements(checked) x WHERE x->>'outcome'='add'),
 ins AS (INSERT INTO public.reward_er_case(tenant_id,employment_id,company_id,reward_year,case_ref,recorded_on,revoke_promotion,revoke_bonus,revoke_increment,source,note,created_by,updated_by)
   SELECT t,u.employment_id,u.company_id,u.yr,u.ref,u.recorded_on,u.p,u.b,u.i,'upload',u.note,actor,actor FROM u
   ON CONFLICT ON CONSTRAINT reward_er_case_ref_unique DO NOTHING RETURNING 1) SELECT count(*) INTO added FROM ins;
 WITH u AS (SELECT (x->>'caseId')::uuid AS case_id,(x->>'recordedOn')::date AS recorded_on,(x->>'promotion')::boolean AS p,(x->>'bonus')::boolean AS b,
   (x->>'increment')::boolean AS i,x->>'status' AS status,x->>'note' AS note FROM jsonb_array_elements(checked) x WHERE x->>'outcome'='update'),
 upd AS (UPDATE public.reward_er_case c SET recorded_on=u.recorded_on,revoke_promotion=u.p,revoke_bonus=u.b,revoke_increment=u.i,note=u.note,status=u.status,
   closed_reason=CASE WHEN u.status='closed' THEN coalesce(c.closed_reason,why) END,closed_at=CASE WHEN u.status='closed' THEN coalesce(c.closed_at,now()) END,
   closed_by=CASE WHEN u.status='closed' THEN coalesce(c.closed_by,actor) END,updated_by=actor,updated_at=now(),revision=c.revision+1
   FROM u WHERE c.id=u.case_id AND c.tenant_id=t RETURNING 1) SELECT count(*) INTO updated FROM upd;
 SELECT coalesce(array_agg(DISTINCT (x->>'companyId')::uuid),'{}'::uuid[]) INTO companies FROM jsonb_array_elements(checked) x WHERE x->>'outcome' IN ('add','update');
 -- One projection per reward year in the chunk (a file covers one or two years in practice).
 FOR wanted IN SELECT DISTINCT (x->>'rewardYear')::integer FROM jsonb_array_elements(checked) x WHERE x->>'outcome' IN ('add','update') LOOP
  PERFORM 1 FROM app.reward_er_case_project(t,actor,(SELECT array_agg(DISTINCT (y->>'employmentId')::uuid) FROM jsonb_array_elements(checked) y
    WHERE y->>'outcome' IN ('add','update') AND (y->>'rewardYear')::integer=wanted),wanted);
 END LOOP;
 RETURN jsonb_build_object('added',added,'updated',updated,'rejected',rejected,'companies',to_jsonb(companies));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_upload_apply(jsonb,text,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_upload_apply(jsonb,text,date) TO ai_hr_app;
--> statement-breakpoint
-- The finished upload's one change-log row (the job's finalize). Idempotent per job: the job id is the row's item, so a
-- repeated finalize writes nothing. Only the job's creator, holding the case-list authority, can write it.
CREATE FUNCTION app.reward_er_case_upload_logged(p_job uuid,p_reason text,p_file text,p_added integer,p_updated integer,p_rejected integer,p_companies uuid[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); why text:=nullif(btrim(coalesce(p_reason,'')),'');
BEGIN
 IF NOT coalesce(app.reward_er_case_allowed(),false) THEN RAISE EXCEPTION 'IR / ER case authority required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.bulk_job j WHERE j.id=p_job AND j.tenant_id=t AND j.created_by=actor AND j.kind='reward_er_case_upload') THEN
  RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='42501'; END IF;
 IF why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE='22023'; END IF;
 IF coalesce(p_added,0)+coalesce(p_updated,0)<=0
  OR EXISTS(SELECT 1 FROM public.reward_config_change k WHERE k.tenant_id=t AND k.area='er_case' AND k.action='uploaded' AND k.item_id=p_job) THEN RETURN false; END IF;
 PERFORM app.reward_er_case_log(t,actor,'uploaded',p_job,'IR / ER cases upload · '||coalesce(nullif(btrim(coalesce(p_file,'')),''),'file'),coalesce(p_companies,'{}'::uuid[]),why,
  jsonb_build_array(jsonb_build_object('key','added','label','Cases added','before',NULL,'after',greatest(p_added,0)::text),
   jsonb_build_object('key','updated','label','Cases updated','before',NULL,'after',greatest(p_updated,0)::text),
   jsonb_build_object('key','rejected','label','Rows rejected','before',NULL,'after',greatest(coalesce(p_rejected,0),0)::text)),greatest(p_added,0)+greatest(p_updated,0));
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_upload_logged(uuid,text,text,integer,integer,integer,uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_er_case_upload_logged(uuid,text,text,integer,integer,integer,uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- The upload's background job (bulk-job kernel, default lane): the file is the job's source, the preview token and the
-- reason its input. One upload per tenant at a time.
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES('reward_er_case_upload',NULL,'tenant','{"token":"string","reason":"string","fileName":"string"}'::jsonb,8192,false);
--> statement-breakpoint
-- 5. Access. 8120 body of the whole-group grant writer; the Group ER contact is saved like Group Rewards, CTRO and HR
--    Admin (a holder of full set-up rights or a group administrator; never oneself; reason and dates; one change-log row).
CREATE OR REPLACE FUNCTION app.reward_group_grant_save(p_user uuid, p_role text, p_active boolean, p_expected integer,
 p_valid_from date, p_valid_to date, p_reason text, p_legacy uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); today date:=timezone('Asia/Kuala_Lumpur',now())::date;
 why text:=btrim(p_reason); prior public.reward_group_role_grant; saved public.reward_group_role_grant; legacy public.reward_setup_grant;
 action text; holder text; role_label text; before_line text; after_line text; change_id uuid; next_from date;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(),false) OR NOT coalesce(app.reward_not_viewing_as(),false) THEN
  RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL OR p_role IS NULL OR p_role NOT IN('gr','ctro','hr_admin','ec','er_contact') OR p_active IS NULL OR p_expected IS NULL OR p_expected<0
  OR why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 OR (p_valid_to IS NOT NULL AND p_valid_from IS NOT NULL AND p_valid_to<p_valid_from)
  OR (p_legacy IS NOT NULL AND NOT p_active) THEN
  RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 -- Group Rewards, CTRO and HR Admin: a holder of any of the three or a group administrator. Executive Chairman: a
 -- group administrator, as before.
 IF NOT (CASE WHEN p_role='ec' THEN coalesce(app.is_group_admin(),false) ELSE coalesce(app.reward_full_config_admin(),false) END) THEN
  RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 -- Never oneself: the same login or another login of the same person.
 IF p_user=actor OR EXISTS(SELECT 1 FROM public.app_user a JOIN public.app_user b ON b.person_id=a.person_id AND b.tenant_id=a.tenant_id
   WHERE a.id=actor AND a.tenant_id=t AND a.person_id IS NOT NULL AND b.id=p_user) THEN
  RAISE EXCEPTION 'You cannot add or widen your own Rewards access' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text || ':' || p_user::text || ':' || p_role, 2250));
 SELECT * INTO prior FROM public.reward_group_role_grant WHERE tenant_id=t AND user_id=p_user AND role=p_role FOR UPDATE;
 IF coalesce(prior.revision,0)<>p_expected THEN RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF p_active AND NOT app.reward_group_person_eligible(p_user) THEN RAISE EXCEPTION 'Select an eligible employee in this group' USING ERRCODE='22023'; END IF;
 -- A start date is kept when not given (a grant from before dated validity stays open from the start).
 next_from:=CASE WHEN p_valid_from IS NOT NULL THEN p_valid_from WHEN prior.user_id IS NOT NULL THEN prior.valid_from ELSE today END;
 IF p_valid_to IS NOT NULL AND next_from IS NOT NULL AND p_valid_to<next_from THEN RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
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
 role_label:=CASE p_role WHEN 'gr' THEN 'Group Rewards' WHEN 'ctro' THEN 'CTRO' WHEN 'hr_admin' THEN 'HR Admin' WHEN 'er_contact' THEN 'Group ER contact' ELSE 'Executive Chairman' END;
 SELECT p.full_name INTO holder FROM public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id WHERE u.id=p_user AND u.tenant_id=t;
 before_line:=CASE WHEN legacy.id IS NOT NULL THEN 'Old set-up · company ' || coalesce((SELECT c.legal_name FROM public.company c WHERE c.id=legacy.company_id AND c.tenant_id=t),'') || ' · '
   || legacy.valid_from || ' – ' || coalesce(legacy.valid_to::text,'open') || '; ' ELSE '' END
  || CASE WHEN prior.user_id IS NULL THEN 'none' ELSE CASE WHEN prior.active THEN 'Active' ELSE 'Revoked' END || ' · Whole group · '
   || coalesce(prior.valid_from::text,'start') || ' – ' || coalesce(prior.valid_to::text,'open') END;
 after_line:=CASE WHEN saved.active THEN 'Active' ELSE 'Revoked' END || ' · Whole group · ' || coalesce(saved.valid_from::text,'start') || ' – ' || coalesce(saved.valid_to::text,'open');
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'group_role',action,p_user,left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),
  CASE WHEN legacy.id IS NULL THEN '{}'::uuid[] ELSE ARRAY[legacy.company_id] END,saved.revision::text,'user',actor,
  (SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),why,action='revoked',1,
  jsonb_build_object('area','group_role','itemLabel',left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),'changedCount',1,
   'affected','[]'::jsonb,'highImpact',CASE WHEN action='revoked' THEN '["remove-access"]'::jsonb ELSE '[]'::jsonb END,
   'lines',jsonb_build_array(jsonb_build_object('key',p_role,'label',role_label,'before',before_line,'after',after_line))),
  NULL,'{}',NULL) RETURNING id INTO change_id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',p_user,'reward-access.whole-group-role.changed','user',actor,
  jsonb_build_object('role',p_role,'before',prior.active,'after',saved.active,'revision',saved.revision,'reason',why,
   'validFrom',saved.valid_from,'validTo',saved.valid_to,'beforeValidFrom',prior.valid_from,'beforeValidTo',prior.valid_to,'retiredSetupGrant',legacy.id));
 RETURN jsonb_build_object('revision',saved.revision,'changed',true,'changeId',change_id,'action',action,
  'label',left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),'highImpact',action='revoked');
END $$;
--> statement-breakpoint
-- 8070 bodies of the role grid: the 'ercases.manage' row and the 'er_contact' column (locked: app.reward_role_permission_locked
-- already locks every cell of a role or row outside its lists). The page level reads the Group ER contact's grant.
CREATE OR REPLACE FUNCTION app.reward_role_default_level(wanted_role text,wanted_capability text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN r NOT IN('bu','bg','gr','ctro','ec','pbp','hr_admin','payroll','er_contact') THEN 'none' ELSE CASE
  -- 5932fc04: Data Centre › IR / ER cases, fixed Full for Group Rewards, HR Admin and the Group ER contact, who holds nothing else.
  WHEN wanted_capability='ercases.manage' THEN CASE WHEN r IN('gr','hr_admin','er_contact') THEN 'full' ELSE 'none' END
  WHEN r='er_contact' THEN 'none'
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
  -- 5932fc04: the IR / ER cases row is fixed (its one level).
  WHEN wanted_capability='ercases.manage' THEN ARRAY[d]
  -- 44c00a5d: the always-Full cells offer Full only (locked; tooltip "This role always has full rights").
  WHEN wanted_role IN('gr','ctro','hr_admin') AND wanted_capability=ANY(app.reward_full_config_rows()) THEN ARRAY['full']
  WHEN wanted_capability='restricted.view' THEN ARRAY['step','view']
  -- 8000 (f156ce40): offcycle.view and budget.view added.
  WHEN d='full' AND wanted_capability IN('salary.view','bonus.view','senior.manage','limits.view','plans.manage','offcycle.view','budget.view') THEN ARRAY['full','view','none']
  ELSE ARRAY[d,'none'] END
 FROM (SELECT app.reward_role_default_level(wanted_role,wanted_capability) AS d) x
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_actor_page_level(wanted_capability text) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT CASE WHEN held.level='full' THEN 'full'
  -- 44c00a5d: the whole-group full set-up authority is Full on every always-Full row, whatever seats it holds (asked
  -- only when the held roles do not already give Full, so the common case adds no call).
  WHEN wanted_capability=ANY(app.reward_full_config_rows()) AND coalesce(app.reward_full_config_admin(),false) THEN 'full'
  ELSE held.level END
 FROM (SELECT coalesce((SELECT l FROM (SELECT app.reward_role_level(r,wanted_capability) AS l FROM unnest(ARRAY['gr','ctro','ec','hr_admin','er_contact']) r WHERE app.reward_actor_holds_role(r)) x
  ORDER BY app.reward_level_rank(l) DESC LIMIT 1),'none') AS level) held
$$;
--> statement-breakpoint
-- 6. Data check (5932fc04). 7970 body of the blocker mirror and 8080 body of the Data check: an IR / ER case on the case
--    list is a reason ('irErCase', the engine's 'IR / ER case') and a flag, never a decision; the earlier ER mark is read
--    only where the list does not govern. Its details never leave the case list.
CREATE OR REPLACE FUNCTION app.reward_data_issues(p_units uuid[]) RETURNS TABLE(unit_id uuid,entry_id uuid,employment_id uuid,code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH u AS (SELECT u.id,u.company_id,u.cycle_id,u.snapshot_date FROM public.reward_unit u
   WHERE u.tenant_id=app.current_tenant_id() AND u.id=ANY(p_units) AND u.deleted_at IS NULL),
 cur AS (SELECT x.id,x.unit_id,x.employment_id,x.source,x.facts,x.case_effects,u.company_id,u.cycle_id,u.snapshot_date FROM public.reward_entry x JOIN u ON u.id=x.unit_id
   WHERE x.tenant_id=app.current_tenant_id() AND x.source->>'leftOn' IS NULL),
 placed AS (SELECT cur.*,e.org_branch,e.probation_end_date,e.person_id AS e_person,coalesce(e.company_id,cur.company_id) AS label_company,a.found,a.department_id,a.cost_center_id,a.location_id,
   g.id AS grade_row,g.archived_at AS grade_archived,g.scope_company_ids AS grade_scope,
   d.id AS dept_row,d.archived_at AS dept_archived,d.is_global AS dept_global,d.company_id AS dept_company,
   cc.id AS cc_row,cc.archived_at AS cc_archived,cc.is_global AS cc_global,cc.company_id AS cc_company
   FROM cur LEFT JOIN public.employment e ON e.id=cur.employment_id AND e.tenant_id=app.current_tenant_id()
   LEFT JOIN LATERAL (SELECT true AS found,a.department_id,a.cost_center_id,a.location_id FROM public.assignment a
    WHERE a.tenant_id=app.current_tenant_id() AND a.employment_id=cur.employment_id AND a.superseded_at IS NULL
     AND a.valid_from<=cur.snapshot_date AND (a.valid_to IS NULL OR a.valid_to>cur.snapshot_date) ORDER BY a.valid_from DESC LIMIT 1) a ON true
   LEFT JOIN LATERAL (SELECT g.id,g.archived_at,g.scope_company_ids FROM public.job_grade g WHERE g.tenant_id=app.current_tenant_id()
    AND CASE WHEN cur.source->>'gradeId' ~ '^[0-9a-fA-F-]{36}$' THEN g.id=(cur.source->>'gradeId')::uuid
     ELSE g.archived_at IS NULL AND upper(regexp_replace(g.code,'^JG\s*','','i'))=upper(btrim(coalesce(cur.source->>'grade',''))) END
    ORDER BY g.archived_at NULLS FIRST LIMIT 1) g ON true
   LEFT JOIN public.department d ON d.id=a.department_id AND d.tenant_id=app.current_tenant_id()
   LEFT JOIN public.cost_center cc ON cc.id=a.cost_center_id AND cc.tenant_id=app.current_tenant_id()),
 checked AS (SELECT p.unit_id,p.id,p.employment_id,c.code FROM placed p CROSS JOIN LATERAL (VALUES
   ('grade',btrim(coalesce(p.source->>'grade',''))=''),
   ('basic',p.source->>'compensationId' IS NULL OR coalesce((p.source->>'basicCents')::numeric,0)<=0 OR p.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(p.source->>'payMode','') NOT IN('monthly','custom_period')),
   ('hire',coalesce(p.source->>'hiredOn','')=''),
   ('confirmation',coalesce(p.source->>'confirmedOn','')='' AND NOT coalesce(p.probation_end_date>=p.snapshot_date,false)),
   ('department',p.found IS NULL OR p.department_id IS NULL),
   ('branch',nullif(btrim(coalesce(p.org_branch,'')),'') IS NULL AND p.location_id IS NULL),
   ('costCentre',p.found IS NULL OR p.cost_center_id IS NULL),
   ('gradeCode',btrim(coalesce(p.source->>'grade',''))<>'' AND (p.grade_row IS NULL OR p.grade_archived IS NOT NULL
     OR (p.grade_scope IS NOT NULL AND cardinality(p.grade_scope)>0 AND NOT p.label_company=ANY(p.grade_scope)))),
   ('departmentCode',p.dept_row IS NOT NULL AND (p.dept_archived IS NOT NULL OR (NOT p.dept_global AND p.dept_company<>p.label_company
     AND NOT EXISTS(SELECT 1 FROM public.label_company_assignment l WHERE l.tenant_id=app.current_tenant_id() AND l.label_kind='department' AND l.label_id=p.dept_row AND l.company_id=p.label_company)))),
   ('costCentreCode',p.cc_row IS NOT NULL AND (p.cc_archived IS NOT NULL OR (NOT p.cc_global AND p.cc_company<>p.label_company
     AND NOT EXISTS(SELECT 1 FROM public.label_company_assignment l WHERE l.tenant_id=app.current_tenant_id() AND l.label_kind='cost_center' AND l.label_id=p.cc_row AND l.company_id=p.label_company)))),
   ('branchCode',nullif(btrim(coalesce(p.org_branch,'')),'') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.profile_option o WHERE o.tenant_id=app.current_tenant_id()
     AND o.category='branch' AND o.value=p.org_branch AND o.is_active AND (o.scope_company_ids IS NULL OR cardinality(o.scope_company_ids)=0 OR p.label_company=ANY(o.scope_company_ids)))),
   -- 5932fc04: the earlier ER mark needs a decision only where the case list does not govern (case_effects NULL).
   ('case',(p.case_effects IS NULL AND coalesce((p.facts->>'erCase')::boolean,false) AND coalesce(p.facts->>'erDecision','pending')='pending')
     OR (coalesce((p.facts->>'pipCase')::boolean,false) AND coalesce(p.facts->>'pipDecision','pending')='pending')
     OR ((p.case_effects IS NULL AND coalesce((p.facts->>'erCase')::boolean,false) OR coalesce((p.facts->>'pipCase')::boolean,false)) AND char_length(btrim(coalesce(p.facts->>'caseReason','')))<10))
  ) c(code,bad) WHERE c.bad),
 -- Duplicates are compared across every live review of the same cycles, so a person counted in two companies is found.
 peers AS (SELECT x.id,x.unit_id,x.employment_id,ru.cycle_id,coalesce(e.person_id,(x.source->>'personId')::uuid) AS person_id,
   lower(regexp_replace(coalesce(pp.full_name,x.source->>'name',''),'[^[:alnum:]]','','g')) AS name_key,pp.date_of_birth
   FROM public.reward_entry x JOIN public.reward_unit ru ON ru.id=x.unit_id AND ru.tenant_id=x.tenant_id
   LEFT JOIN public.employment e ON e.id=x.employment_id AND e.tenant_id=x.tenant_id
   LEFT JOIN public.person pp ON pp.id=e.person_id AND pp.tenant_id=x.tenant_id
   WHERE x.tenant_id=app.current_tenant_id() AND ru.deleted_at IS NULL AND ru.kind='annual' AND ru.status NOT IN('withdrawn','rejected')
    AND ru.cycle_id IN(SELECT u.cycle_id FROM u) AND x.source->>'leftOn' IS NULL),
 dup AS (SELECT z.unit_id,z.id,z.employment_id FROM (SELECT peers.*,count(*) OVER (PARTITION BY peers.cycle_id,peers.person_id) AS by_person,
    CASE WHEN peers.date_of_birth IS NOT NULL AND peers.name_key<>'' THEN count(*) OVER (PARTITION BY peers.cycle_id,peers.name_key,peers.date_of_birth) END AS by_name
   FROM peers) z WHERE (z.by_person>1 OR z.by_name>1) AND z.unit_id=ANY(p_units))
 SELECT checked.unit_id,checked.id,checked.employment_id,checked.code FROM checked
 UNION ALL SELECT dup.unit_id,dup.id,dup.employment_id,'duplicate' FROM dup
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_data_check(p_cycle uuid,p_business_unit uuid,p_company uuid,p_filter text,p_query text,p_offset integer,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); me uuid:=app.current_user_id(); my_person uuid; chosen uuid; cycles jsonb; result jsonb; can_act boolean;
 vis_units uuid[]; gr_units uuid[]; cycle_units uuid[]; scope_units uuid[]; full_admin boolean:=coalesce(app.reward_full_config_admin(),false);
 lim integer:=least(greatest(coalesce(p_limit,50),1),200); off integer:=least(greatest(coalesce(p_offset,0),0),1000000);
 q text:=nullif(lower(btrim(coalesce(p_query,''))),''); f text:=CASE WHEN p_filter IN('out','tag','blockers','cases') THEN p_filter ELSE 'all' END;
BEGIN
 IF t IS NULL OR me IS NULL THEN RETURN NULL; END IF;
 SELECT au.person_id INTO my_person FROM public.app_user au WHERE au.id=me AND au.tenant_id=t;
 can_act:=coalesce(app.reward_cycle_readiness_allowed(),false);
 SELECT array_agg(v.id),array_agg(v.id) FILTER(WHERE v.gr) INTO vis_units,gr_units FROM (
  -- 44c00a5d: the whole-group full set-up authority sees every review as Group Rewards does (no seat needed).
  SELECT u.id,(full_admin OR 'gr'=ANY(r.roles) AND app.reward_capability(u.id,'data.check')) AS gr,'pbp'=ANY(r.roles) AS pbp
  FROM public.reward_unit u CROSS JOIN LATERAL (SELECT array(SELECT app.reward_roles(u.id)) AS roles) r
  WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t)) v
 WHERE (v.gr OR v.pbp) AND (full_admin OR app.reward_capability(v.id,'review.view'));
 IF vis_units IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT DISTINCT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c JOIN public.reward_unit u ON u.cycle_id=c.id AND u.tenant_id=c.tenant_id
  WHERE c.tenant_id=t AND u.id=ANY(vis_units) ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(cycles) c WHERE c->>'id'=p_cycle::text) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 SELECT array_agg(u.id) INTO cycle_units FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.id=ANY(vis_units);
 SELECT array_agg(u.id) INTO scope_units FROM public.reward_unit u WHERE u.tenant_id=t AND u.id=ANY(cycle_units)
  AND (p_business_unit IS NULL OR u.business_unit_id=p_business_unit) AND (p_company IS NULL OR u.company_id=p_company);
 WITH cu AS (SELECT u.id,u.company_id,u.business_unit_id,u.revision,u.status,u.policy,u.snapshot_date,u.id=ANY(coalesce(gr_units,'{}')) AS gr,
   (NOT u.preparation_required OR u.status<>'draft' OR coalesce(gv.state->'preparation'->>'state'='released',false)) AS opened,
   c.legal_name AS company,coalesce(nullif(btrim(b.label),''),b.name,b.code) AS business_unit
   FROM public.reward_unit u LEFT JOIN public.reward_governance gv ON gv.unit_id=u.id AND gv.tenant_id=u.tenant_id
   JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
   JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id WHERE u.tenant_id=t AND u.id=ANY(cycle_units)),
 ecdr AS (SELECT cu.id AS unit_id,d AS employment_id FROM cu CROSS JOIN LATERAL app.reward_group_ec_direct_reports(cu.id) d WHERE NOT cu.gr),
 ent AS (SELECT x.id,x.unit_id,x.employment_id,x.source,x.facts,x.case_effects,cu.company_id,cu.business_unit_id,cu.company,cu.business_unit,cu.revision,cu.policy,cu.gr,cu.opened
   FROM public.reward_entry x JOIN cu ON cu.id=x.unit_id WHERE x.tenant_id=t
    AND (x.source->>'personId') IS DISTINCT FROM my_person::text
    AND (cu.gr OR (coalesce(x.facts->>'confidentiality','')='standard' AND x.facts->>'reviewed'='true'
     AND NOT EXISTS(SELECT 1 FROM ecdr WHERE ecdr.unit_id=x.unit_id AND ecdr.employment_id=x.employment_id)))),
 iss AS (SELECT i.entry_id,array_agg(DISTINCT i.code ORDER BY i.code) AS codes FROM app.reward_data_issues(cycle_units) i GROUP BY i.entry_id),
 tagged AS (SELECT ent.*,
   coalesce((ent.facts->>'seniorPlan')::boolean,false) OR (coalesce(ent.policy->>'seniorMembershipMode','')<>'named-members'
    AND coalesce(ent.policy->'seniorGrades','[]'::jsonb) ? coalesce(ent.source->>'grade','')) AS senior,
   ent.source->>'leftOn' IS NOT NULL AND (ent.policy->>'activeAsOf' IS NULL OR ent.source->>'leftOn'<=ent.policy->>'activeAsOf') AS left_review,
   coalesce(ent.policy->'payWindowKeep','{}'::jsonb) ? ent.employment_id::text AS kept,
   CASE WHEN jsonb_typeof(ent.source->'payChanges')='array' THEN EXISTS(SELECT 1 FROM jsonb_array_elements(ent.source->'payChanges') pc
     WHERE pc->>'on'>=ent.policy->>'blockedFrom' AND pc->>'on'<=ent.policy->>'blockedTo')
    ELSE coalesce(ent.source->>'lastPayChange'>=ent.policy->>'blockedFrom' AND ent.source->>'lastPayChange'<=ent.policy->>'blockedTo',false) END AS window_change,
   -- 5932fc04: `ir` an active IR / ER case on the case list; `er` the earlier mark, only where the list does not govern.
   ent.case_effects IS NULL AND coalesce((ent.facts->>'erCase')::boolean,false) AS er,coalesce((ent.facts->>'pipCase')::boolean,false) AS pip,
   coalesce((ent.case_effects->>'promotion')::boolean OR (ent.case_effects->>'bonus')::boolean OR (ent.case_effects->>'increment')::boolean,false) AS ir,
   coalesce((ent.case_effects->>'increment')::boolean,false) AS ir_increment,coalesce((ent.case_effects->>'bonus')::boolean,false) AS ir_bonus,
   coalesce((ent.source->>'notice')::boolean,false) AS notice,
   coalesce(iss.codes,'{}') AS blockers
   FROM ent LEFT JOIN iss ON iss.entry_id=ent.id),
 reasoned AS (SELECT tagged.*,
   CASE WHEN left_review THEN 'left' WHEN senior THEN 'senior' WHEN notice THEN 'notice'
    WHEN source->>'hiredOn'>=policy->>'joinedBefore' THEN 'joined'
    WHEN source->>'confirmedOn' IS NULL OR source->>'confirmedOn'>policy->>'confirmedBy' THEN 'confirmed'
    WHEN NOT kept AND coalesce((source->>'confirmationPayChange')::boolean,false) AND source->>'confirmedOn'>=policy->>'blockedFrom' THEN 'confirmationPay'
    WHEN NOT kept AND window_change THEN 'payWindow'
    WHEN coalesce(facts->>'talent','')='' THEN 'noTalent'
    WHEN ir_increment THEN 'irErCase'
    WHEN er AND coalesce(facts->>'erDecision','pending')<>'in' THEN 'erCase'
    WHEN pip AND coalesce(facts->>'pipDecision','pending')<>'lift' THEN 'pipCase'
    WHEN facts->>'talent' IN('IMPRO','PIP') THEN 'nil' END AS increment_reason,
   CASE WHEN left_review THEN 'left' WHEN senior THEN 'senior'
    WHEN notice AND coalesce((policy->>'excludeNotice')::boolean,true) THEN 'notice'
    WHEN ir_bonus THEN 'irErCase'
    WHEN er AND coalesce((policy->>'excludeErCase')::boolean,true) THEN 'erCase'
    WHEN source->>'confirmedOn' IS NULL OR source->>'confirmedOn'>policy->>'confirmedBy' THEN 'confirmed'
    WHEN coalesce(facts->>'performance','')='' THEN 'noPerformance'
    WHEN policy->>'minimumBonusRating' IS NOT NULL AND coalesce(array_position(ARRAY['UA','BE','ME','AE','OU'],facts->>'performance'),0)<array_position(ARRAY['UA','BE','ME','AE','OU'],policy->>'minimumBonusRating') THEN 'belowMinimum' END AS bonus_reason,
   (er AND coalesce(facts->>'erDecision','pending')='pending') OR (pip AND coalesce(facts->>'pipDecision','pending')='pending') AS undecided,
   pip OR er OR ir OR notice OR senior OR coalesce(facts->>'confidentiality','')IN('bg','ec') OR coalesce(source->>'confidentialityFloor','') IN('bg','ec') AS flagged
   FROM tagged),
 scoped AS (SELECT * FROM reasoned WHERE unit_id=ANY(coalesce(scope_units,'{}'))),
 picked AS (SELECT * FROM scoped WHERE (f='all' OR f='out' AND (increment_reason IS NOT NULL OR bonus_reason IS NOT NULL) OR f='tag' AND flagged
   OR f='blockers' AND cardinality(blockers)>0 OR f='cases' AND (pip OR er))
   AND (q IS NULL OR position(q IN lower(coalesce(source->>'name','')||' '||coalesce(source->>'employeeCode','')))>0)),
 deciders AS (SELECT au.id,p.full_name FROM public.app_user au JOIN public.person p ON p.id=au.person_id AND p.tenant_id=au.tenant_id
   WHERE au.tenant_id=t AND au.id IN(SELECT (facts->>'caseDecidedBy')::uuid FROM scoped WHERE facts->>'caseDecidedBy' ~ '^[0-9a-fA-F-]{36}$')),
 pbps AS (SELECT DISTINCT m.unit_id,m.user_id,p.full_name FROM public.reward_member m JOIN public.app_user au ON au.id=m.user_id AND au.tenant_id=m.tenant_id
   LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=m.tenant_id
   WHERE m.tenant_id=t AND m.unit_id=ANY(coalesce(scope_units,'{}')) AND m.role='pbp' AND (m.valid_to IS NULL OR m.valid_to>=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
 SELECT jsonb_build_object(
  'cycles',cycles,'cycleId',chosen,'canAct',can_act,'erCases',coalesce(app.reward_er_case_allowed(),false),
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',cu.id,'companyId',cu.company_id,'company',cu.company,'businessUnitId',cu.business_unit_id,
    'businessUnit',cu.business_unit,'opened',cu.opened,'revision',cu.revision,
    'headcount',(SELECT count(*) FROM reasoned r WHERE r.unit_id=cu.id AND NOT r.left_review),
    'blockers',(SELECT count(DISTINCT r.id) FROM reasoned r WHERE r.unit_id=cu.id AND cardinality(r.blockers)>0),
    'pbps',(SELECT coalesce(jsonb_agg(jsonb_build_object('userId',pbps.user_id,'name',pbps.full_name) ORDER BY pbps.full_name,pbps.user_id),'[]'::jsonb) FROM pbps WHERE pbps.unit_id=cu.id))
    ORDER BY cu.business_unit,cu.company,cu.id),'[]'::jsonb) FROM cu),
  'tiles',(SELECT jsonb_build_object(
    'incrementEligible',count(*) FILTER(WHERE increment_reason IS NULL AND NOT left_review),
    'incrementNil',count(*) FILTER(WHERE increment_reason='nil' OR increment_reason='pipCase' AND facts->>'pipDecision'='confirm'),
    'notInIncrement',count(*) FILTER(WHERE increment_reason IS NOT NULL AND increment_reason<>'nil' AND NOT (increment_reason='pipCase' AND facts->>'pipDecision'='confirm') AND NOT undecided),
    'bonusEligible',count(*) FILTER(WHERE bonus_reason IS NULL AND NOT left_review),'bonusOut',count(*) FILTER(WHERE bonus_reason IS NOT NULL),
    'flagged',count(*) FILTER(WHERE flagged),'pip',count(*) FILTER(WHERE pip),'er',count(*) FILTER(WHERE er OR ir),'senior',count(*) FILTER(WHERE senior),
    'blockerPeople',count(*) FILTER(WHERE cardinality(blockers)>0),'blockers',coalesce(sum(cardinality(blockers)),0),
    'people',count(*) FILTER(WHERE NOT left_review)) FROM scoped),
  'cases',(SELECT jsonb_build_object('total',count(*) FILTER(WHERE pip OR er),
    'decided',count(*) FILTER(WHERE (pip OR er) AND NOT undecided AND char_length(btrim(coalesce(facts->>'caseReason','')))>=10),
    'due',(SELECT min(k.case_due) FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=chosen AND k.company_id IN(SELECT s.company_id FROM scoped s))) FROM scoped),
  'filters',(SELECT jsonb_build_object('all',count(*),'out',count(*) FILTER(WHERE increment_reason IS NOT NULL OR bonus_reason IS NOT NULL),
    'tag',count(*) FILTER(WHERE flagged),'blockers',count(*) FILTER(WHERE cardinality(blockers)>0),'cases',count(*) FILTER(WHERE pip OR er)) FROM scoped),
  'total',(SELECT count(*) FROM picked),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('entryId',p.id,'unitId',p.unit_id,'revision',p.revision,'companyId',p.company_id,'company',p.company,
    'employeeCode',coalesce(p.source->>'employeeCode',''),'name',coalesce(p.source->>'name',''),'grade',coalesce(p.source->>'grade',''),
    'talent',p.facts->>'talent','performance',p.facts->>'performance','incrementReason',p.increment_reason,'bonusReason',p.bonus_reason,
    'joinedBefore',p.policy->>'joinedBefore','confirmedBy',p.policy->>'confirmedBy','left',p.left_review,'opened',p.opened,
    'flags',jsonb_build_object('pip',p.pip,'er',p.er,'irEr',p.ir,'notice',p.notice,'senior',p.senior,
     'bgDirect',coalesce(p.facts->>'confidentiality','')='bg' OR coalesce(p.source->>'confidentialityFloor','')='bg',
     'ecDirect',coalesce(p.facts->>'confidentiality','')='ec' OR coalesce(p.source->>'confidentialityFloor','')='ec'),
    'case',jsonb_build_object('er',p.er,'pip',p.pip,'erDecision',coalesce(p.facts->>'erDecision','pending'),'pipDecision',coalesce(p.facts->>'pipDecision','pending'),
     'reason',CASE WHEN p.pip OR p.er THEN p.facts->>'caseReason' END,'decidedAt',p.facts->>'caseDecidedAt',
     'decidedByName',(SELECT d.full_name FROM deciders d WHERE d.id::text=p.facts->>'caseDecidedBy'),'agreedWith',p.facts->>'caseAgreedWithName'),
    'blockers',to_jsonb(p.blockers)) ORDER BY p.business_unit,p.company,coalesce(p.source->>'employeeCode',''),p.id),'[]'::jsonb)
    FROM (SELECT * FROM picked ORDER BY business_unit,company,coalesce(source->>'employeeCode',''),id OFFSET off LIMIT lim) p),
  'blockers',(SELECT coalesce(jsonb_agg(jsonb_build_object('entryId',b.id,'unitId',b.unit_id,'company',b.company,'employeeCode',b.code_no,'name',b.name,'code',b.code,'employmentId',b.employment_id)
    ORDER BY b.company,b.name,b.code),'[]'::jsonb)
    FROM (SELECT s.id,s.unit_id,s.company,coalesce(s.source->>'employeeCode','') AS code_no,coalesce(s.source->>'name','') AS name,s.employment_id,c.code
     FROM scoped s CROSS JOIN LATERAL unnest(s.blockers) c(code) ORDER BY s.company,coalesce(s.source->>'name',''),s.id,c.code LIMIT 200) b),
  'sets',(SELECT jsonb_build_object('people',count(*) FILTER(WHERE NOT left_review),'companies',count(DISTINCT company_id),'businessUnits',count(DISTINCT business_unit_id),
    'rated',count(*) FILTER(WHERE NOT left_review AND coalesce(facts->>'talent','')<>'' AND coalesce(facts->>'performance','')<>''),
    'snapshot',(SELECT max(cu.snapshot_date) FROM cu)) FROM reasoned),
  'digest',CASE WHEN can_act THEN app.reward_data_digest(chosen) END,
  'certification',CASE WHEN can_act THEN app.reward_data_certification_state(chosen) END
 ) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
-- 7. Cycle readiness (5932fc04). 8290 body (8190 c0d8f827 with 36a2e10b + a40dcebd's D05 / M05) with the marked changes: D04 counts the year's active IR / ER cases
--    and those recorded after the cycle's PIP / ER decision date; D07 asks for a decision on the earlier ER mark only
--    where the case list does not govern. Still one set-based statement; no lock.
CREATE OR REPLACE FUNCTION app.reward_cycle_readiness(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; picked jsonb; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 -- c0d8f827: one entry per reward year; a cycle of a year opens that year's cycle (app.reward_year_cycle_of, 8170).
 picked:=app.reward_readiness_cycles(p_cycle); cycles:=picked->'cycles'; chosen:=(picked->>'chosen')::uuid;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL); END IF;
 WITH cy AS (SELECT c.id,c.name,c.year,c.opened_at,c.open_reason,p.full_name AS opened_by_name
   FROM public.reward_cycle c LEFT JOIN public.app_user ou ON ou.id=c.opened_by AND ou.tenant_id=c.tenant_id LEFT JOIN public.person p ON p.id=ou.person_id AND p.tenant_id=c.tenant_id
   WHERE c.id=chosen AND c.tenant_id=t),
 -- c0d8f827: the cycle's settings: the window opening date, the route date defaults and the performance year.
 st AS (SELECT s.settings FROM public.reward_cycle_setting s WHERE s.tenant_id=t AND s.cycle_id=chosen),
 win AS (SELECT (SELECT CASE WHEN st.settings->>'windowOpens' ~ '^\d{4}-\d{2}-\d{2}$' THEN (st.settings->>'windowOpens')::date END FROM st) AS d),
 -- c0d8f827: the reward year's live annual reviews (the year's cycle, or another cycle of the year until the merge).
 u AS (SELECT u.id,u.cycle_id,u.company_id,u.status,u.policy,u.snapshot_date,u.preparation_required FROM cy
   JOIN public.reward_cycle yc ON yc.tenant_id=t AND yc.year=cy.year JOIN public.reward_unit u ON u.tenant_id=t AND u.cycle_id=yc.id
   WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')),
 g AS (SELECT u.id,u.company_id,u.status,u.preparation_required,u.policy,gv.state FROM u LEFT JOIN public.reward_governance gv ON gv.unit_id=u.id AND gv.tenant_id=t),
 -- 3d3b46d4: the per-company owner; c0d8f827: every listed company of the year, a NULL unit for one without a review.
 cf AS MATERIALIZED (SELECT * FROM app.reward_cycle_company_facts(chosen,p_today,NULL,false)),
 co AS (SELECT DISTINCT cf.company_id FROM cf),
 -- c0d8f827: a company's own route dates (its review's cycle, else this cycle), else the cycle's saved defaults.
 kc AS (SELECT DISTINCT ON (k.company_id) k.company_id,k.bu_due,k.bg_due,k.gr_due,k.ctro_due,k.ec_due,k.payroll_due,k.case_due
   FROM public.reward_calendar k JOIN co ON co.company_id=k.company_id
   WHERE k.tenant_id=t AND (k.cycle_id=chosen OR k.cycle_id IN(SELECT u.cycle_id FROM u WHERE u.company_id=k.company_id))
   ORDER BY k.company_id,(k.cycle_id=chosen) DESC,k.updated_at DESC,k.id),
 sd AS (SELECT (st.settings->'due'->>'bu')::date AS bu,(st.settings->'due'->>'bg')::date AS bg,(st.settings->'due'->>'gr')::date AS gr,
   (st.settings->'due'->>'ctro')::date AS ctro,(st.settings->'due'->>'ec')::date AS ec,(st.settings->'due'->>'payroll')::date AS payroll,
   (st.settings->>'caseDecisionBy')::date AS case_due FROM st),
 k0 AS (SELECT co.company_id,
   CASE WHEN kc.company_id IS NULL THEN sd.bu ELSE kc.bu_due END AS bu_due,CASE WHEN kc.company_id IS NULL THEN sd.bg ELSE kc.bg_due END AS bg_due,
   CASE WHEN kc.company_id IS NULL THEN sd.gr ELSE kc.gr_due END AS gr_due,CASE WHEN kc.company_id IS NULL THEN sd.ctro ELSE kc.ctro_due END AS ctro_due,
   CASE WHEN kc.company_id IS NULL THEN sd.ec ELSE kc.ec_due END AS ec_due,CASE WHEN kc.company_id IS NULL THEN sd.payroll ELSE kc.payroll_due END AS payroll_due,
   CASE WHEN kc.company_id IS NULL THEN sd.case_due ELSE kc.case_due END AS case_due
   FROM co LEFT JOIN kc ON kc.company_id=co.company_id LEFT JOIN sd ON true),
 cal AS (SELECT k0.company_id,k0.bu_due,k0.payroll_due,k0.case_due,
   coalesce(k0.bu_due<k0.bg_due AND k0.bg_due<k0.gr_due AND k0.gr_due<k0.ctro_due AND k0.ctro_due<k0.ec_due AND k0.ec_due<k0.payroll_due,false) AS ordered,
   coalesce(k0.case_due<k0.bu_due,false) AS case_before,
   coalesce(k0.bu_due<=(SELECT win.d FROM win),false) AS early
   FROM k0),
 cand AS (SELECT m.user_id FROM public.reward_member m JOIN u ON u.id=m.unit_id WHERE m.tenant_id=t
   UNION SELECT gg.user_id FROM public.reward_group_role_grant gg WHERE gg.tenant_id=t AND gg.active
   UNION SELECT sg.user_id FROM public.reward_setup_grant sg WHERE sg.tenant_id=t AND sg.active),
 actu AS (SELECT cand.user_id FROM cand JOIN public.app_user au ON au.id=cand.user_id AND au.tenant_id=t
   WHERE au.archived_at IS NULL AND au.person_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t AND e.person_id=au.person_id
    AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))),
 seat AS (SELECT m.unit_id,m.role,m.user_id,EXISTS(SELECT 1 FROM actu WHERE actu.user_id=m.user_id) AS active
   FROM public.reward_member m JOIN u ON u.id=m.unit_id WHERE m.tenant_id=t AND m.valid_from<=p_today AND (m.valid_to IS NULL OR m.valid_to>=p_today)),
 missing_roles AS (SELECT r.role,r.n FROM unnest(ARRAY['gr','ctro','ec']) WITH ORDINALITY r(role,n)
   WHERE NOT EXISTS(SELECT 1 FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=t AND gg.active AND gg.role=r.role)
    AND NOT EXISTS(SELECT 1 FROM public.reward_setup_grant sg JOIN actu ON actu.user_id=sg.user_id WHERE sg.tenant_id=t AND sg.active AND sg.role=r.role
     AND sg.valid_from<=p_today AND (sg.valid_to IS NULL OR sg.valid_to>=p_today))
    AND NOT EXISTS(SELECT 1 FROM seat WHERE seat.role=r.role AND seat.active)),
 ent AS (SELECT x.unit_id,x.employment_id,x.source,x.facts,x.case_effects,x.recommendation,u.policy,u.snapshot_date FROM public.reward_entry x JOIN u ON u.id=x.unit_id WHERE x.tenant_id=t),
 cur AS (SELECT ent.* FROM ent WHERE ent.source->>'leftOn' IS NULL),
 -- Eligible before ratings: not serving notice, confirmed by the review's cut-off, not on the senior plan or EC plan.
 elig AS (SELECT cur.* FROM cur WHERE NOT coalesce((cur.source->>'notice')::boolean,false) AND cur.source->>'confirmedOn' IS NOT NULL
   AND cur.source->>'confirmedOn'<=cur.policy->>'confirmedBy' AND NOT coalesce((cur.facts->>'seniorPlan')::boolean,false)
   AND coalesce(cur.facts->>'confidentiality','standard')<>'ec'),
 placed AS (SELECT cur.employment_id,cur.source,e.org_branch,a.found,a.cost_center_id,a.location_id FROM cur
   LEFT JOIN public.employment e ON e.id=cur.employment_id AND e.tenant_id=t
   LEFT JOIN LATERAL (SELECT true AS found,a.cost_center_id,a.location_id FROM public.assignment a WHERE a.tenant_id=t AND a.employment_id=cur.employment_id
    AND a.superseded_at IS NULL AND a.valid_from<=cur.snapshot_date AND (a.valid_to IS NULL OR a.valid_to>cur.snapshot_date) ORDER BY a.valid_from DESC LIMIT 1) a ON true),
 senior AS (SELECT ent.employment_id,(ent.source->>'leftOn' IS NOT NULL OR coalesce((ent.source->>'notice')::boolean,false)
   OR coalesce(least(e.resignation_date,e.last_working_date,e.terminated_on)<=p_today,false)) AS inactive
   FROM ent LEFT JOIN public.employment e ON e.id=ent.employment_id AND e.tenant_id=t WHERE coalesce((ent.facts->>'seniorPlan')::boolean,false)),
 signed AS (SELECT s.item_code,s.signed_off_at,p.full_name FROM public.reward_cycle_readiness_signoff s
   LEFT JOIN public.person p ON p.id=s.signed_off_by_person_id AND p.tenant_id=s.tenant_id WHERE s.tenant_id=t AND s.cycle_id=chosen),
 -- 5932fc04: D04, the year's IR / ER cases (active), and those recorded after the PIP / ER decision date.
 erc AS (SELECT c.employment_id,c.recorded_on FROM public.reward_er_case c JOIN cy ON c.reward_year=cy.year WHERE c.tenant_id=t AND c.status='active'),
 nom AS (SELECT cur.* FROM cur WHERE nullif(btrim(coalesce(cur.recommendation->>'promotionGrade','')),'') IS NOT NULL),
 graded AS (SELECT DISTINCT btrim(cur.source->>'grade') AS grade,cur.policy FROM cur WHERE btrim(coalesce(cur.source->>'grade',''))<>''
   AND coalesce(cur.facts->>'confidentiality','standard')<>'ec'),
 -- 36a2e10b + a40dcebd: the year's YER Branch values (Data Centre, reward_yer_branch) and the Branch performance rating
 -- table (Matrices, reward_branch_rating) replace each review's own branch names, ratings and segments.
 yer AS (SELECT y.employment_id,y.segment,br.id AS branch_id FROM cy JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.reward_year=cy.year
   LEFT JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t AND br.archived_at IS NULL),
 rated AS (SELECT br.id,br.rating,(SELECT count(*) FROM public.reward_yer_branch y WHERE y.tenant_id=t AND y.branch_rating_id=br.id) AS headcount
   FROM cy JOIN public.reward_branch_rating br ON br.tenant_id=t AND br.reward_year=cy.year AND br.archived_at IS NULL)
 SELECT jsonb_build_object(
  'cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year,'openedAt',cy.opened_at,'openedByName',cy.opened_by_name,'openReason',cy.open_reason,
    'releasedReview',EXISTS(SELECT 1 FROM g WHERE g.status<>'draft' OR (g.preparation_required AND g.state->'preparation'->>'state'='released'))) FROM cy),
  'companies',(SELECT count(*) FROM co),'reviews',(SELECT count(*) FROM u),
  'reviewedCompanies',(SELECT count(DISTINCT u.company_id) FROM u),
  'companyCeoDue',(SELECT min(cal.bu_due) FROM cal),
  'windowOpens',(SELECT win.d FROM win),
  'performanceYearTo',coalesce((SELECT CASE WHEN st.settings->>'performanceYearTo' ~ '^\d{4}-\d{2}-\d{2}$' THEN st.settings->>'performanceYearTo' END FROM st),
   (SELECT min(coalesce(u.policy->>'performanceYearTo',(u.policy->>'year')||'-12-31')) FROM u)),
  'signoffs',(SELECT coalesce(jsonb_agg(jsonb_build_object('code',signed.item_code,'at',signed.signed_off_at,'byName',signed.full_name) ORDER BY signed.item_code),'[]'::jsonb) FROM signed),
  'facts',jsonb_build_object(
   'c01Bad',(SELECT count(*) FROM cal WHERE NOT cal.ordered),'c01Early',(SELECT count(*) FROM cal WHERE cal.ordered AND cal.early),
   'c01Total',(SELECT count(*) FROM cal),'c01Window',(SELECT win.d FROM win),'c01Payroll',(SELECT max(cal.payroll_due) FROM cal WHERE cal.ordered),
   'c02Bad',(SELECT count(*) FROM cal WHERE NOT cal.case_before),'c02Total',(SELECT count(*) FROM cal),'c02CaseDue',(SELECT max(cal.case_due) FROM cal WHERE cal.case_before),
   'c04Reviews',(SELECT count(*) FROM cf WHERE cf.unit_id IS NOT NULL AND (NOT cf.company_ceo OR NOT cf.bu_ceo)),'c04Total',(SELECT count(*) FROM cf WHERE cf.unit_id IS NOT NULL),
   'c04MissingRoles',(SELECT coalesce(jsonb_agg(missing_roles.role ORDER BY missing_roles.n),'[]'::jsonb) FROM missing_roles),
   'c04Users',(SELECT count(DISTINCT x.user_id) FROM (SELECT seat.user_id FROM seat WHERE seat.active
     UNION SELECT gg.user_id FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=t AND gg.active) x),
   'o02',(SELECT count(DISTINCT cf.company_id) FROM cf WHERE NOT (cf.company_ceo AND cf.bu_ceo AND cf.pbp)),'o02Total',(SELECT count(*) FROM co),
   'o04Named',(SELECT count(DISTINCT senior.employment_id) FROM senior),'o04Inactive',(SELECT count(DISTINCT senior.employment_id) FROM senior WHERE senior.inactive),
   'd02',(SELECT count(DISTINCT placed.employment_id) FROM placed WHERE btrim(coalesce(placed.source->>'grade',''))='' OR coalesce((placed.source->>'basicCents')::numeric,0)<=0
     OR placed.source->>'hiredOn' IS NULL OR placed.source->>'confirmedOn' IS NULL OR placed.found IS NULL OR placed.cost_center_id IS NULL
     OR (nullif(btrim(coalesce(placed.org_branch,'')),'') IS NULL AND placed.location_id IS NULL)),
   'd02Total',(SELECT count(DISTINCT placed.employment_id) FROM placed),
   'd03',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE coalesce(elig.facts->>'talent','')='' OR coalesce(elig.facts->>'performance','')=''),
   'd03Total',(SELECT count(DISTINCT elig.employment_id) FROM elig),
   'd05',(SELECT count(DISTINCT elig.employment_id) FROM elig LEFT JOIN yer ON yer.employment_id=elig.employment_id
     WHERE elig.policy->>'bonusStructure'='branch' AND (yer.branch_id IS NULL OR yer.segment IS NULL)),
   'd05Total',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch'),
   'branchCompanies',(SELECT count(DISTINCT u.company_id) FROM u WHERE u.policy->>'bonusStructure'='branch'),
   'd04',(SELECT count(DISTINCT erc.employment_id) FROM erc),
   'd04Late',(SELECT count(DISTINCT erc.employment_id) FROM erc WHERE erc.recorded_on>(SELECT sd.case_due FROM sd)),'d04Due',(SELECT sd.case_due FROM sd),
   'd06',(SELECT count(*) FROM nom WHERE char_length(btrim(coalesce(nom.recommendation->>'reason','')))<30),'d06Total',(SELECT count(*) FROM nom),
   'd07',(SELECT count(*) FROM cur WHERE NOT coalesce((cur.facts->>'reviewed')::boolean,false)
     OR cur.source->>'compensationId' IS NULL OR coalesce((cur.source->>'basicCents')::numeric,0)<=0 OR cur.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(cur.source->>'payMode','') NOT IN('monthly','custom_period')
     OR (cur.case_effects IS NULL AND coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'='pending')
     OR (coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'='pending')
     OR ((cur.case_effects IS NULL AND coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'<>'pending' OR coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'<>'pending')
      AND char_length(btrim(coalesce(cur.facts->>'caseReason','')))<10)),
   'd07Total',(SELECT count(*) FROM cur),
   'm01',(SELECT count(DISTINCT graded.grade) FROM graded WHERE NOT (coalesce(graded.policy->'ranges','{}'::jsonb) ? graded.grade)),
   'm01Total',(SELECT count(DISTINCT graded.grade) FROM graded),
   'm05',(SELECT count(*) FROM rated WHERE rated.headcount>0 AND rated.rating IS NULL),
   'm05Total',(SELECT count(*) FROM rated WHERE rated.headcount>0),
   'b02',(SELECT count(DISTINCT cf.company_id) FROM cf WHERE NOT cf.pat),'b02Total',(SELECT count(*) FROM co),
   'b06',(SELECT count(DISTINCT g.company_id) FROM g WHERE jsonb_typeof(g.state->'exemption')='object'
     AND (btrim(coalesce(g.state->'exemption'->>'reason',''))='' OR g.state->'exemption'->>'confirmedBy' IS NULL)),
   'b06Total',(SELECT count(DISTINCT g.company_id) FROM g WHERE jsonb_typeof(g.state->'exemption')='object'),
   'e01',(SELECT count(*) FROM u WHERE NOT coalesce(left(u.policy->>'joinedBefore',4)=u.policy->>'year' AND left(u.policy->>'confirmedBy',4)=u.policy->>'year',false)),
   'e01Total',(SELECT count(*) FROM u),
   'e02',(SELECT count(*) FROM u WHERE NOT coalesce(u.policy->>'blockedFrom'<=u.policy->>'blockedTo'
     AND left(u.policy->>'blockedFrom',4)=u.policy->>'year' AND left(u.policy->>'blockedTo',4)=u.policy->>'year',false)),
   'e02Total',(SELECT count(*) FROM u),
   'g01',(SELECT count(DISTINCT g.company_id) FROM g LEFT JOIN public.reward_unit_setup s ON s.unit_id=g.id AND s.tenant_id=t
     WHERE g.preparation_required AND (jsonb_typeof(g.state->'inputs') IS DISTINCT FROM 'object'
      OR coalesce((g.state->'inputs'->>'targetCents')::numeric,0)<=0
      OR (g.state->'inputs'->>'actualCents' IS NULL AND g.state->'inputs'->>'forecastCents' IS NULL)
      OR coalesce(s.pool_recalculation_required,false))),
   'g01Total',(SELECT count(DISTINCT g.company_id) FROM g WHERE g.preparation_required),
   'companies',(SELECT count(*) FROM co),'reviewedCompanies',(SELECT count(DISTINCT u.company_id) FROM u))) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
-- 7b. 7710 body of the created-review source with one marked change: each entry carries its IR / ER case projection
--     (stamped on insert), so a review created from an approved plan computes its first figures with the case list.
CREATE OR REPLACE FUNCTION app.reward_config_created_unit_source(wanted_unit uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();result jsonb;
BEGIN
 IF NOT app.reward_config_created_unit(wanted_unit) THEN RAISE EXCEPTION 'Only the review created in this transaction can be completed' USING ERRCODE='42501';END IF;
 SELECT jsonb_build_object(
  'unit',jsonb_build_object('id',u.id,'cycleId',u.cycle_id,'companyId',u.company_id,'snapshotDate',u.snapshot_date,'policy',u.policy),
  'binding',(SELECT jsonb_build_object('planVersionId',s.plan_version_id,'salaryVersionId',s.salary_version_id,'bonusVersionId',s.bonus_version_id,'patVersionId',s.pat_version_id,'inputs',pat.inputs)
   FROM reward_unit_setup s JOIN reward_pat_version pat ON pat.tenant_id=s.tenant_id AND pat.id=s.pat_version_id AND pat.state='confirmed' WHERE s.tenant_id=t AND s.unit_id=u.id),
  'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'tenantId',e.tenant_id,'unitId',e.unit_id,'employmentId',e.employment_id,'source',e.source,'facts',e.facts,'recommendation',e.recommendation,'caseEffects',e.case_effects,
   'enactedCompensationId',e.enacted_compensation_id,'createdAt',e.created_at,'updatedAt',e.updated_at) ORDER BY e.id) FROM reward_entry e WHERE e.unit_id=u.id AND e.tenant_id=t),'[]'::jsonb),
  'floors',coalesce((SELECT jsonb_agg(jsonb_build_object('employmentId',f.employment_id,'level',f.level,'managerEmploymentId',f.manager_employment_id) ORDER BY f.employment_id) FROM(SELECT DISTINCT ON (line.subordinate_employment_id) line.subordinate_employment_id AS employment_id,m.role AS level,line.manager_employment_id
  FROM public.reward_unit r JOIN public.reward_member m ON m.unit_id=r.id AND m.tenant_id=r.tenant_id AND m.role IN('bg','ec')
  JOIN public.app_user u ON u.id=m.user_id AND u.tenant_id=m.tenant_id
  JOIN (SELECT * FROM public.employment WHERE import_pending_attempt_id IS NULL) manager ON manager.person_id=u.person_id AND manager.tenant_id=u.tenant_id AND manager.hired_on<=r.snapshot_date AND (manager.terminated_on IS NULL OR r.snapshot_date<manager.terminated_on)
  JOIN public.reporting_line line ON line.manager_employment_id=manager.id AND line.tenant_id=manager.tenant_id AND line.line_type='administrative' AND line.superseded_at IS NULL AND line.valid_from<=r.snapshot_date AND (line.valid_to IS NULL OR r.snapshot_date<line.valid_to)
  JOIN (SELECT * FROM public.employment WHERE import_pending_attempt_id IS NULL) subject ON subject.id=line.subordinate_employment_id AND subject.tenant_id=r.tenant_id AND subject.company_id=r.company_id
  WHERE r.id=wanted_unit AND r.tenant_id=app.current_tenant_id() AND r.deleted_at IS NULL AND line.subordinate_employment_id IN(SELECT employment_id FROM public.reward_entry WHERE unit_id=wanted_unit AND tenant_id=app.current_tenant_id())
  ORDER BY line.subordinate_employment_id,CASE m.role WHEN 'ec' THEN 0 ELSE 1 END,line.manager_employment_id)f),'[]'::jsonb),
  'onehr',coalesce((SELECT jsonb_object_agg(e.employment_id,x.value) FROM reward_entry e CROSS JOIN LATERAL(SELECT app.reward_config_onehr_source(u.id,e.employment_id,(u.policy->>'year')::integer) AS value)x WHERE e.unit_id=u.id AND e.tenant_id=t AND x.value IS NOT NULL),'{}'::jsonb),
  'architecture',coalesce((SELECT jsonb_object_agg(e.employment_id,x.value) FROM reward_entry e CROSS JOIN LATERAL(SELECT app.reward_config_architecture_for_source(u.id,e.employment_id,(e.source->>'positionId')::uuid,u.snapshot_date) AS value)x WHERE e.unit_id=u.id AND e.tenant_id=t AND e.source->>'positionId' IS NOT NULL AND x.value IS NOT NULL),'{}'::jsonb))
 INTO result FROM reward_unit u WHERE u.id=wanted_unit AND u.tenant_id=t;
 IF result->'binding' IS NULL OR jsonb_typeof(result->'binding')<>'object' THEN RAISE EXCEPTION 'The approved review could not be loaded.';END IF;
 RETURN result;
END $$;
--> statement-breakpoint
-- 8. One-off backfill. Every erCase mark on a live annual review becomes one case per person and reward year (source
--    data_check, reference DATA-CHECK-<year>, the mark's reason as the note), with effects that keep today's figures:
--    held out or undecided: promotion and increment, and the bonus unless the review's plan keeps ER cases in the bonus
--    run (policy excludeErCase false); decided "goes ahead": the bonus only where the plan excludes ER cases from the
--    bonus run, otherwise recorded as closed. The marks themselves are left as they are (history). Then the people's open
--    reviews of those years get their projection. Counts are reported by NOTICE (including how many reviews already past
--    draft, in the approval route, are recalculated) and in one system change-log row per
--    tenant (area er_case, shown on Activity only to the three case-list roles).
ALTER TABLE public.reward_config_change NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The backfill is a function (owner only: no grant to the application role) so the tests run the same statement on
-- their own fixtures; the migration calls it once. It is idempotent: a mark already on the list is skipped.
CREATE FUNCTION app.reward_er_case_backfill() RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n_cases integer:=0; n_closed integer:=0; n_entries integer:=0; n_in_route integer:=0;
BEGIN
 WITH marks AS (
  SELECT DISTINCT ON (x.tenant_id,x.employment_id,c.year) x.tenant_id,x.employment_id,e.company_id,c.year,x.facts,x.updated_at,
   coalesce((u.policy->>'excludeErCase')::boolean,true) AS bonus_out
  FROM public.reward_entry x JOIN public.reward_unit u ON u.id=x.unit_id AND u.tenant_id=x.tenant_id
  JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
  JOIN public.employment e ON e.id=x.employment_id AND e.tenant_id=x.tenant_id
  WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected') AND coalesce((x.facts->>'erCase')::boolean,false)
  ORDER BY x.tenant_id,x.employment_id,c.year,(u.status IN('draft','bg','gr','ctro','ec')) DESC,x.updated_at DESC,x.id),
 shaped AS (SELECT m.*,coalesce(m.facts->>'erDecision','pending')='in' AS goes_ahead FROM marks m),
 ins AS (INSERT INTO public.reward_er_case(tenant_id,employment_id,company_id,reward_year,case_ref,recorded_on,revoke_promotion,revoke_bonus,revoke_increment,
   status,closed_reason,closed_at,source,note)
  SELECT s.tenant_id,s.employment_id,s.company_id,s.year,'DATA-CHECK-'||s.year,
   coalesce(CASE WHEN s.facts->>'caseDecidedAt' ~ '^\d{4}-\d{2}-\d{2}' THEN left(s.facts->>'caseDecidedAt',10)::date END,(s.updated_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date),
   NOT s.goes_ahead,s.bonus_out,NOT s.goes_ahead,
   CASE WHEN s.goes_ahead AND NOT s.bonus_out THEN 'closed' ELSE 'active' END,
   CASE WHEN s.goes_ahead AND NOT s.bonus_out THEN 'Decided "goes ahead" on the Data check before the IR / ER case list.' END,
   CASE WHEN s.goes_ahead AND NOT s.bonus_out THEN now() END,
   'data_check',nullif(left(btrim(coalesce(s.facts->>'caseReason','')),2000),'')
  FROM shaped s ON CONFLICT ON CONSTRAINT reward_er_case_ref_unique DO NOTHING RETURNING tenant_id,status)
 SELECT count(*),count(*) FILTER (WHERE ins.status='closed') INTO n_cases,n_closed FROM ins;
 -- Reported only: the reviews already in the approval route (past draft) whose figures this projection changes.
 SELECT count(DISTINCT u.id) INTO n_in_route
 FROM public.reward_entry x JOIN public.reward_unit u ON u.id=x.unit_id AND u.tenant_id=x.tenant_id
 JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
 WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.status IN('bg','gr','ctro','ec')
  AND EXISTS(SELECT 1 FROM public.reward_er_case k WHERE k.tenant_id=x.tenant_id AND k.employment_id=x.employment_id AND k.reward_year=c.year)
  AND x.case_effects IS DISTINCT FROM app.reward_er_case_effects(x.tenant_id,x.employment_id,c.year);
 UPDATE public.reward_entry x SET case_effects=app.reward_er_case_effects(x.tenant_id,x.employment_id,c.year)
 FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
 WHERE u.id=x.unit_id AND u.tenant_id=x.tenant_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status IN('draft','bg','gr','ctro','ec')
  AND EXISTS(SELECT 1 FROM public.reward_er_case k WHERE k.tenant_id=x.tenant_id AND k.employment_id=x.employment_id AND k.reward_year=c.year);
 GET DIAGNOSTICS n_entries=ROW_COUNT;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,high_impact,changed_count,summary)
 SELECT k.tenant_id,'er_case','imported',NULL,'IR / ER cases · brought in from the Data check','{}',NULL,'system',
  'IR / ER cases are recorded on the case list; ER cases marked on the Data check were brought in once (board 5932fc04).',false,count(*)::integer,
  jsonb_build_object('area','er_case','itemLabel','IR / ER cases · brought in from the Data check','changedCount',count(*),'affected','[]'::jsonb,'highImpact','[]'::jsonb,
   'lines',jsonb_build_array(jsonb_build_object('key','active','label','Active cases','before',NULL,'after',(count(*) FILTER (WHERE k.status='active'))::text),
    jsonb_build_object('key','closed','label','Closed ("goes ahead")','before',NULL,'after',(count(*) FILTER (WHERE k.status='closed'))::text)))
 FROM public.reward_er_case k WHERE k.source='data_check' AND k.created_at>=transaction_timestamp() GROUP BY k.tenant_id;
 RAISE NOTICE '5932fc04 backfill: % IR / ER cases created from Data check marks (% closed as "goes ahead"), % review entries projected, % reviews in the approval route (past draft) recalculated',n_cases,n_closed,n_entries,n_in_route;
 RETURN jsonb_build_object('cases',n_cases,'closed',n_closed,'entries',n_entries,'inRoute',n_in_route);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_er_case_backfill() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
SELECT app.reward_er_case_backfill();
--> statement-breakpoint
ALTER TABLE public.reward_config_change FORCE ROW LEVEL SECURITY;
