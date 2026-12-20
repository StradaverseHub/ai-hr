-- Boards 3d3b46d4 (Cycle readiness › Companies tab) and 7662ab33 (a review shown Released while its approval roles and
-- PAT were incomplete). Built on the Reward Desk v42 stages (7630, 7950-8000). docs/adr/2026-11-30-reward-desk-cycle-readiness.md
-- (amended 1 December 2026) records the decision.
--
-- One table, three internal helpers, two application definers and three replaced functions:
--  1. public.reward_company_opening: one row each time a company's annual review is opened to its Company CEO from
--     Cycle readiness › Companies (who, when, the reason and the checks that failed at that moment). RLS on, no policy,
--     no application privilege (the 7630 pattern); only app.reward_companies_open writes it.
--  2. app.reward_cycle_company_facts (internal): the ONE owner of per-company readiness. One row per live annual review
--     of a cycle with nine checks, set-based over the cycle (no per-company loop, no lock). The Checklist's B02, O02 and
--     C04 review-seat counts are now its counts (app.reward_cycle_readiness, restated below), so the two tabs agree.
--  3. app.reward_cycle_companies: the Companies tab read (one statement).
--  4. app.reward_companies_open: Open to Company CEO for chosen reviews. Group Rewards, HR Admin or CTRO with
--     configuration authority over every chosen company (app.reward_config_editor); the cycle must be open; a review
--     whose checks all pass opens without a reason, one with a failing check only with a reason of 10+ characters.
--  5. Legacy reviews (reward_unit.preparation_required false) no longer count as released in the Checklist or the
--     release gate (7630 lines 141-142 and 258-266): a draft legacy review is Not ready or Ready from its checks.
--  6. app.reward_preparation_check_guard (from 5400) admits the opening written by the owner definer above; every other
--     path keeps its six-step rule.
-- No existing table, row, policy or grant changes; no backfill. CREATE OR REPLACE keeps owners and EXECUTE grants.
CREATE TABLE public.reward_company_opening(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 unit_id uuid NOT NULL,
 company_id uuid NOT NULL,
 opened_by uuid NOT NULL REFERENCES public.app_user(id),
 opened_by_person_id uuid NOT NULL REFERENCES public.person(id),
 opened_at timestamp with time zone NOT NULL DEFAULT now(),
 reason text CHECK(reason IS NULL OR char_length(btrim(reason)) BETWEEN 10 AND 2000),
 failing text[] NOT NULL DEFAULT '{}' CHECK(failing <@ ARRAY['pat','salaryStructure','bonusMatrix','companyCeo','buCeo','pbp','approvalRoles','dataCertified','dataBlockers']),
 CONSTRAINT reward_company_opening_reason CHECK(cardinality(failing)=0 OR reason IS NOT NULL),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 FOREIGN KEY(tenant_id,unit_id) REFERENCES public.reward_unit(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id) REFERENCES public.company(tenant_id,id)
);
--> statement-breakpoint
CREATE INDEX reward_company_opening_cycle ON public.reward_company_opening(tenant_id,cycle_id,unit_id,opened_at DESC);
--> statement-breakpoint
ALTER TABLE public.reward_company_opening ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_company_opening FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Company deletion's in-use check for the opening record (core/company-refs.ts), the pattern of
-- app.expansion_reward_company_in_use: an administrator of the company learns only whether a row exists.
CREATE FUNCTION app.reward_company_opening_company_in_use(wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT CASE WHEN app.principal_snapshot_current() AND app.is_admin() AND EXISTS (
    SELECT 1 FROM public.company c
    WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_company
      AND app.is_admin_for(coalesce(app.company_org_current_parent(c.id), c.id))
  ) THEN EXISTS (
    SELECT 1 FROM public.reward_company_opening o
    WHERE o.tenant_id = app.current_tenant_id() AND o.company_id = wanted_company
  ) ELSE false END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_company_opening_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_company_opening_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 2a. The failing checks of one review, in display order. Pure.
CREATE FUNCTION app.reward_company_failing_checks(p_pat boolean,p_salary boolean,p_bonus boolean,p_ceo boolean,p_bu boolean,p_pbp boolean,
 p_missing text[],p_certified boolean,p_blockers integer) RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT array_remove(ARRAY[CASE WHEN NOT coalesce(p_pat,false) THEN 'pat' END,CASE WHEN NOT coalesce(p_salary,false) THEN 'salaryStructure' END,
  CASE WHEN NOT coalesce(p_bonus,false) THEN 'bonusMatrix' END,CASE WHEN NOT coalesce(p_ceo,false) THEN 'companyCeo' END,
  CASE WHEN NOT coalesce(p_bu,false) THEN 'buCeo' END,CASE WHEN NOT coalesce(p_pbp,false) THEN 'pbp' END,
  CASE WHEN coalesce(cardinality(p_missing),0)>0 THEN 'approvalRoles' END,CASE WHEN NOT coalesce(p_certified,false) THEN 'dataCertified' END,
  CASE WHEN coalesce(p_blockers,0)>0 THEN 'dataBlockers' END],NULL)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_company_failing_checks(boolean,boolean,boolean,boolean,boolean,boolean,text[],boolean,integer) FROM PUBLIC;
--> statement-breakpoint
-- 2b. Per-company readiness (internal; no application grant). One row per live annual review of the cycle (p_units
--     narrows to chosen reviews). Each check has one source, shared with the Checklist:
--      pat               confirmed reward_pat_version for the cycle year with a target and an actual or 9+3 forecast (B02)
--      salary_structure  Review Plans (reward_plan_year_company for the cycle year): a salary structure chosen and reviewed
--      bonus_matrix      Review Plans: a bonus matrix chosen and reviewed (uploaded / no-awards plans need neither)
--      company_ceo, bu_ceo, pbp  a reward_member bu / bg / pbp seat valid today held by an active login and employment (O02, C04)
--      missing_roles     of Group Rewards, CTRO, Executive Chairman and Payroll, the roles with no active seat on the review
--                        and (Group Rewards, CTRO, EC) no active whole-group grant or set-up grant (C04's rule, 5785648f)
--      data_blockers     app.reward_data_issues for the review (the Data check owner, D07); NULL unless p_data
--      data_certified    the cycle's latest certification is current (its digest equals the live one); NULL unless p_data
--     released is a checked preparation in the released state on a draft review; past draft is opened by definition.
CREATE FUNCTION app.reward_cycle_company_facts(p_cycle uuid,p_today date,p_units uuid[],p_data boolean)
RETURNS TABLE(unit_id uuid,company_id uuid,business_unit_id uuid,status text,snapshot_date date,uploaded boolean,preparation_required boolean,
 released boolean,released_at timestamp with time zone,released_by_person uuid,plan_type text,pat boolean,salary_structure boolean,bonus_matrix boolean,
 company_ceo boolean,bu_ceo boolean,pbp boolean,missing_roles text[],data_blockers integer,data_certified boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH cy AS (SELECT c.id,c.year,c.tenant_id FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=app.current_tenant_id()),
 u AS (SELECT r.id,r.company_id,r.business_unit_id,r.status,r.snapshot_date,r.preparation_required,cy.year,cy.tenant_id AS t
   FROM cy JOIN public.reward_unit r ON r.tenant_id=cy.tenant_id AND r.cycle_id=cy.id
   WHERE r.kind='annual' AND r.deleted_at IS NULL AND r.status NOT IN('withdrawn','rejected') AND (p_units IS NULL OR r.id=ANY(p_units))),
 cand AS (SELECT m.user_id FROM public.reward_member m JOIN u ON u.id=m.unit_id AND m.tenant_id=u.t
   UNION SELECT gg.user_id FROM cy JOIN public.reward_group_role_grant gg ON gg.tenant_id=cy.tenant_id AND gg.active
   UNION SELECT sg.user_id FROM cy JOIN public.reward_setup_grant sg ON sg.tenant_id=cy.tenant_id AND sg.active),
 actu AS (SELECT cand.user_id FROM cand CROSS JOIN cy JOIN public.app_user au ON au.id=cand.user_id AND au.tenant_id=cy.tenant_id
   WHERE au.archived_at IS NULL AND au.person_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=cy.tenant_id AND e.person_id=au.person_id
    AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))),
 seat AS (SELECT DISTINCT m.unit_id,m.role::text AS role FROM public.reward_member m JOIN u ON u.id=m.unit_id AND m.tenant_id=u.t JOIN actu ON actu.user_id=m.user_id
   WHERE m.valid_from<=p_today AND (m.valid_to IS NULL OR m.valid_to>=p_today)),
 grp AS (SELECT r.role FROM cy CROSS JOIN unnest(ARRAY['gr','ctro','ec']) r(role)
   WHERE EXISTS(SELECT 1 FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=cy.tenant_id AND gg.active AND gg.role::text=r.role)
    OR EXISTS(SELECT 1 FROM public.reward_setup_grant sg JOIN actu ON actu.user_id=sg.user_id WHERE sg.tenant_id=cy.tenant_id AND sg.active AND sg.role::text=r.role
     AND sg.valid_from<=p_today AND (sg.valid_to IS NULL OR sg.valid_to>=p_today))),
 pat AS (SELECT DISTINCT ON (v.company_id) v.company_id,v.inputs FROM cy JOIN public.reward_pat_version v ON v.tenant_id=cy.tenant_id AND v.year=cy.year AND v.state='confirmed'
   WHERE v.company_id IN(SELECT u.company_id FROM u) ORDER BY v.company_id,v.revision DESC),
 plan AS (SELECT p.company_id,p.plan_type,p.salary_version_id,p.salary_reviewed,p.bonus_version_id,p.bonus_reviewed
   FROM cy JOIN public.reward_plan_year_company p ON p.tenant_id=cy.tenant_id AND p.year=cy.year WHERE p.company_id IN(SELECT u.company_id FROM u)),
 gov AS (SELECT g.unit_id,g.state->'preparation' AS prep FROM public.reward_governance g JOIN u ON u.id=g.unit_id AND g.tenant_id=u.t),
 up AS (SELECT x.unit_id FROM public.reward_uploaded_review x JOIN u ON u.id=x.unit_id AND x.tenant_id=u.t),
 issues AS (SELECT i.unit_id,count(*)::integer AS n
   FROM app.reward_data_issues(CASE WHEN p_data THEN ARRAY(SELECT u.id FROM u WHERE u.id NOT IN(SELECT up.unit_id FROM up)) ELSE '{}'::uuid[] END) i GROUP BY i.unit_id),
 cert AS (SELECT CASE WHEN p_data THEN coalesce((SELECT l.cleared_at IS NULL AND l.data_digest=app.reward_data_digest(p_cycle)
    FROM cy JOIN public.reward_data_certification l ON l.tenant_id=cy.tenant_id AND l.cycle_id=cy.id ORDER BY l.certified_at DESC,l.id DESC LIMIT 1),false) END AS ok)
 SELECT u.id,u.company_id,u.business_unit_id,u.status,u.snapshot_date,
  EXISTS(SELECT 1 FROM up WHERE up.unit_id=u.id),u.preparation_required,
  u.status='draft' AND u.preparation_required AND coalesce(gov.prep->>'state','')='released',
  CASE WHEN gov.prep->>'state'='released' AND gov.prep->>'releasedAt' ~ '^\d{4}-\d{2}-\d{2}' THEN (gov.prep->>'releasedAt')::timestamptz END,
  CASE WHEN gov.prep->>'state'='released' AND gov.prep->>'releasedByPersonId' ~ '^[0-9a-fA-F-]{36}$' THEN (gov.prep->>'releasedByPersonId')::uuid END,
  CASE WHEN EXISTS(SELECT 1 FROM up WHERE up.unit_id=u.id) THEN 'uploaded' ELSE coalesce(plan.plan_type,'standard') END,
  coalesce(pat.inputs->>'targetCents' IS NOT NULL AND (pat.inputs->>'actualCents' IS NOT NULL OR pat.inputs->>'forecastCents' IS NOT NULL),false),
  CASE WHEN EXISTS(SELECT 1 FROM up WHERE up.unit_id=u.id) OR plan.plan_type IN('uploaded','no_awards') THEN true
   ELSE coalesce(plan.salary_version_id IS NOT NULL AND plan.salary_reviewed,false) END,
  CASE WHEN EXISTS(SELECT 1 FROM up WHERE up.unit_id=u.id) OR plan.plan_type IN('uploaded','no_awards') THEN true
   ELSE coalesce(plan.bonus_version_id IS NOT NULL AND plan.bonus_reviewed,false) END,
  EXISTS(SELECT 1 FROM seat WHERE seat.unit_id=u.id AND seat.role='bu'),
  EXISTS(SELECT 1 FROM seat WHERE seat.unit_id=u.id AND seat.role='bg'),
  EXISTS(SELECT 1 FROM seat WHERE seat.unit_id=u.id AND seat.role='pbp'),
  ARRAY(SELECT r.role FROM unnest(ARRAY['gr','ctro','ec','payroll']) WITH ORDINALITY r(role,n)
   WHERE NOT EXISTS(SELECT 1 FROM seat WHERE seat.unit_id=u.id AND seat.role=r.role) AND r.role NOT IN(SELECT grp.role FROM grp) ORDER BY r.n),
  CASE WHEN p_data THEN coalesce(issues.n,0) END,
  (SELECT cert.ok FROM cert)
 FROM u LEFT JOIN pat ON pat.company_id=u.company_id LEFT JOIN plan ON plan.company_id=u.company_id
  LEFT JOIN gov ON gov.unit_id=u.id LEFT JOIN issues ON issues.unit_id=u.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_company_facts(uuid,date,uuid[],boolean) FROM PUBLIC;
--> statement-breakpoint
-- 2c. Whether a cycle admits opening companies: opened in Cycle readiness, or already in flight (a review past draft or
--     a checked preparation already released). A legacy review no longer counts as released (internal; no grant).
CREATE FUNCTION app.reward_cycle_opening_admitted(p_cycle uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=app.current_tenant_id()
  AND (c.opened_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.reward_unit o LEFT JOIN public.reward_governance g ON g.unit_id=o.id AND g.tenant_id=o.tenant_id
   WHERE o.tenant_id=c.tenant_id AND o.cycle_id=c.id AND o.kind='annual' AND o.deleted_at IS NULL
    AND (o.status NOT IN('draft','withdrawn','rejected') OR (o.preparation_required AND g.state->'preparation'->>'state'='released')))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_opening_admitted(uuid) FROM PUBLIC;
--> statement-breakpoint
-- 5a. The Checklist read, restated from 7630 with B02, O02 and C04's review seats counted from 2b and without the
--     legacy-as-released rule in releasedReview.
CREATE OR REPLACE FUNCTION app.reward_cycle_readiness(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL); END IF;
 WITH cy AS (SELECT c.id,c.name,c.year,c.opened_at,c.open_reason,p.full_name AS opened_by_name
   FROM public.reward_cycle c LEFT JOIN public.app_user ou ON ou.id=c.opened_by AND ou.tenant_id=c.tenant_id LEFT JOIN public.person p ON p.id=ou.person_id AND p.tenant_id=c.tenant_id
   WHERE c.id=chosen AND c.tenant_id=t),
 u AS (SELECT u.id,u.company_id,u.status,u.policy,u.snapshot_date,u.preparation_required FROM public.reward_unit u
   WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')),
 g AS (SELECT u.id,u.company_id,u.status,u.preparation_required,u.policy,gv.state FROM u LEFT JOIN public.reward_governance gv ON gv.unit_id=u.id AND gv.tenant_id=t),
 -- 3d3b46d4: the per-company owner (below); B02, O02 and C04's review seats are its counts, so the Checklist and the
 -- Companies tab cannot disagree.
 cf AS (SELECT * FROM app.reward_cycle_company_facts(chosen,p_today,NULL,false)),
 co AS (SELECT DISTINCT u.company_id FROM u),
 cal AS (SELECT co.company_id,k.bu_due,k.payroll_due,k.case_due,
   coalesce(k.bu_due<k.bg_due AND k.bg_due<k.gr_due AND k.gr_due<k.ctro_due AND k.ctro_due<k.ec_due AND k.ec_due<k.payroll_due,false) AS ordered,
   coalesce(k.case_due<k.bu_due,false) AS case_before
   FROM co LEFT JOIN public.reward_calendar k ON k.tenant_id=t AND k.cycle_id=chosen AND k.company_id=co.company_id),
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
 ent AS (SELECT x.unit_id,x.employment_id,x.source,x.facts,x.recommendation,u.policy,u.snapshot_date FROM public.reward_entry x JOIN u ON u.id=x.unit_id WHERE x.tenant_id=t),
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
   LEFT JOIN public.person p ON p.id=s.signed_off_by_person_id AND p.tenant_id=s.tenant_id WHERE s.tenant_id=t AND s.cycle_id=chosen)
 SELECT jsonb_build_object(
  'cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year,'openedAt',cy.opened_at,'openedByName',cy.opened_by_name,'openReason',cy.open_reason,
    'releasedReview',EXISTS(SELECT 1 FROM g WHERE g.status<>'draft' OR (g.preparation_required AND g.state->'preparation'->>'state'='released'))) FROM cy),
  'companies',(SELECT count(*) FROM co),'reviews',(SELECT count(*) FROM u),
  'companyCeoDue',(SELECT min(cal.bu_due) FROM cal),
  'windowOpens',(SELECT min((g.state->'preparation'->>'expectedRelease')::date) FROM g WHERE g.state->'preparation'->>'expectedRelease' ~ '^\d{4}-\d{2}-\d{2}$'),
  'signoffs',(SELECT coalesce(jsonb_agg(jsonb_build_object('code',signed.item_code,'at',signed.signed_off_at,'byName',signed.full_name) ORDER BY signed.item_code),'[]'::jsonb) FROM signed),
  'facts',jsonb_build_object(
   'c01Bad',(SELECT count(*) FROM cal WHERE NOT cal.ordered),'c01Payroll',(SELECT max(cal.payroll_due) FROM cal WHERE cal.ordered),
   'c02Bad',(SELECT count(*) FROM cal WHERE NOT cal.case_before),'c02CaseDue',(SELECT max(cal.case_due) FROM cal WHERE cal.case_before),
   'c04Reviews',(SELECT count(*) FROM cf WHERE NOT cf.company_ceo OR NOT cf.bu_ceo),
   'c04MissingRoles',(SELECT coalesce(jsonb_agg(missing_roles.role ORDER BY missing_roles.n),'[]'::jsonb) FROM missing_roles),
   'c04Users',(SELECT count(DISTINCT x.user_id) FROM (SELECT seat.user_id FROM seat WHERE seat.active
     UNION SELECT gg.user_id FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=t AND gg.active) x),
   'o02',(SELECT count(DISTINCT cf.company_id) FROM cf WHERE NOT (cf.company_ceo AND cf.bu_ceo AND cf.pbp)),
   'o04Named',(SELECT count(DISTINCT senior.employment_id) FROM senior),'o04Inactive',(SELECT count(DISTINCT senior.employment_id) FROM senior WHERE senior.inactive),
   'd02',(SELECT count(DISTINCT placed.employment_id) FROM placed WHERE btrim(coalesce(placed.source->>'grade',''))='' OR coalesce((placed.source->>'basicCents')::numeric,0)<=0
     OR placed.source->>'hiredOn' IS NULL OR placed.source->>'confirmedOn' IS NULL OR placed.found IS NULL OR placed.cost_center_id IS NULL
     OR (nullif(btrim(coalesce(placed.org_branch,'')),'') IS NULL AND placed.location_id IS NULL)),
   'd03',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE coalesce(elig.facts->>'talent','')='' OR coalesce(elig.facts->>'performance','')=''),
   'd05',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch' AND btrim(coalesce(elig.facts->>'segment',''))=''),
   'd06',(SELECT count(*) FROM cur WHERE nullif(btrim(coalesce(cur.recommendation->>'promotionGrade','')),'') IS NOT NULL
     AND char_length(btrim(coalesce(cur.recommendation->>'reason','')))<30),
   'd07',(SELECT count(*) FROM cur WHERE NOT coalesce((cur.facts->>'reviewed')::boolean,false)
     OR cur.source->>'compensationId' IS NULL OR coalesce((cur.source->>'basicCents')::numeric,0)<=0 OR cur.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(cur.source->>'payMode','') NOT IN('monthly','custom_period')
     OR (coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'='pending')
     OR (coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'='pending')
     OR ((coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'<>'pending' OR coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'<>'pending')
      AND char_length(btrim(coalesce(cur.facts->>'caseReason','')))<10)),
   'm01',(SELECT count(DISTINCT btrim(cur.source->>'grade')) FROM cur WHERE btrim(coalesce(cur.source->>'grade',''))<>''
     AND coalesce(cur.facts->>'confidentiality','standard')<>'ec' AND NOT (coalesce(cur.policy->'ranges','{}'::jsonb) ? btrim(cur.source->>'grade'))),
   'm05',(SELECT count(DISTINCT btrim(cur.facts->>'branch')) FROM cur JOIN g ON g.id=cur.unit_id WHERE cur.policy->>'bonusStructure'='branch'
     AND btrim(coalesce(cur.facts->>'branch',''))<>''
     AND NOT (coalesce(CASE WHEN jsonb_typeof(g.state->'inputs')='object' THEN g.state->'inputs'->'branchRatings' END,cur.policy->'branchRatings','{}'::jsonb) ? (cur.facts->>'branch'))),
   'b02',(SELECT count(DISTINCT cf.company_id) FROM cf WHERE NOT cf.pat),
   'b06',(SELECT count(DISTINCT g.company_id) FROM g WHERE jsonb_typeof(g.state->'exemption')='object'
     AND (btrim(coalesce(g.state->'exemption'->>'reason',''))='' OR g.state->'exemption'->>'confirmedBy' IS NULL)),
   'e01',(SELECT count(*) FROM u WHERE NOT coalesce(left(u.policy->>'joinedBefore',4)=u.policy->>'year' AND left(u.policy->>'confirmedBy',4)=u.policy->>'year',false)),
   'e02',(SELECT count(*) FROM u WHERE NOT coalesce(u.policy->>'blockedFrom'<=u.policy->>'blockedTo'
     AND left(u.policy->>'blockedFrom',4)=u.policy->>'year' AND left(u.policy->>'blockedTo',4)=u.policy->>'year',false)),
   'g01',(SELECT count(DISTINCT g.company_id) FROM g LEFT JOIN public.reward_unit_setup s ON s.unit_id=g.id AND s.tenant_id=t
     WHERE g.preparation_required AND (jsonb_typeof(g.state->'inputs') IS DISTINCT FROM 'object'
      OR coalesce((g.state->'inputs'->>'targetCents')::numeric,0)<=0
      OR (g.state->'inputs'->>'actualCents' IS NULL AND g.state->'inputs'->>'forecastCents' IS NULL)
      OR coalesce(s.pool_recalculation_required,false))))) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
-- 5b. The release gate, restated from 7630 without the legacy-as-released rule.
CREATE OR REPLACE FUNCTION app.reward_cycle_release_admitted(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
  WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL
   AND (c.opened_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.reward_unit o LEFT JOIN public.reward_governance g ON g.unit_id=o.id AND g.tenant_id=o.tenant_id
    WHERE o.tenant_id=u.tenant_id AND o.cycle_id=u.cycle_id AND o.id<>u.id AND o.kind='annual' AND o.deleted_at IS NULL
     AND (o.status NOT IN('draft','withdrawn','rejected') OR (o.preparation_required AND g.state->'preparation'->>'state'='released')))))
$$;
--> statement-breakpoint
-- 3. The Companies tab read: one statement for the whole cycle. NULL for anyone who is neither whole-group Group Rewards
--    (Cycle readiness) nor a Rewards configuration editor somewhere (Group Rewards, CTRO, HR Admin); rows are the
--    companies the viewer configures (all of them for whole-group Group Rewards). Uploaded reviews open through Uploaded
--    awards and are not listed. A review past draft is Opened; its date and name come from the opening record (or the
--    checked release), else they were not recorded. No salary, award or person-level pay value leaves the function.
CREATE FUNCTION app.reward_cycle_companies(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); whole boolean; chosen uuid; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL THEN RETURN NULL; END IF;
 whole:=coalesce(app.reward_cycle_readiness_allowed(),false);
 IF NOT whole AND NOT coalesce(app.reward_config_editor_anywhere(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL,'checklist',whole,'rows','[]'::jsonb); END IF;
 WITH f AS (SELECT x.* FROM app.reward_cycle_company_facts(chosen,p_today,NULL,true) x
   WHERE NOT x.uploaded AND (whole OR coalesce(app.reward_config_editor(x.company_id),false))),
 op AS (SELECT DISTINCT ON (o.unit_id) o.unit_id,o.opened_at,o.reason,p.full_name FROM public.reward_company_opening o
   LEFT JOIN public.person p ON p.id=o.opened_by_person_id AND p.tenant_id=o.tenant_id
   WHERE o.tenant_id=t AND o.cycle_id=chosen ORDER BY o.unit_id,o.opened_at DESC,o.id DESC),
 r AS (SELECT f.*,(f.status<>'draft' OR f.released) AS opened,co.legal_name,b.code AS bu_code,b.name AS bu_name,op.opened_at AS op_at,op.reason AS op_reason,
   op.full_name AS op_name,rp.full_name AS released_name,
   app.reward_company_failing_checks(f.pat,f.salary_structure,f.bonus_matrix,f.company_ceo,f.bu_ceo,f.pbp,f.missing_roles,f.data_certified,f.data_blockers) AS failing
   FROM f JOIN public.company co ON co.id=f.company_id AND co.tenant_id=t LEFT JOIN public.business_unit b ON b.id=f.business_unit_id AND b.tenant_id=t
   LEFT JOIN op ON op.unit_id=f.unit_id LEFT JOIN public.person rp ON rp.id=f.released_by_person AND rp.tenant_id=t)
 SELECT jsonb_build_object('cycles',cycles,'checklist',whole,
  'cycle',(SELECT jsonb_build_object('id',c.id,'name',c.name,'year',c.year,'open',app.reward_cycle_opening_admitted(c.id)) FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'unitId',r.unit_id,'companyId',r.company_id,'company',r.legal_name,'businessUnitCode',r.bu_code,'businessUnitName',r.bu_name,
    'planType',r.plan_type,'snapshotDate',r.snapshot_date,'opened',r.opened,
    'openedAt',CASE WHEN r.opened THEN coalesce(r.op_at,r.released_at) END,
    'openedByName',CASE WHEN r.opened THEN CASE WHEN r.op_at IS NOT NULL THEN r.op_name ELSE r.released_name END END,
    'openReason',CASE WHEN r.opened THEN r.op_reason END,
    'failing',to_jsonb(r.failing),'missingRoles',to_jsonb(r.missing_roles),'dataBlockers',coalesce(r.data_blockers,0),
    'canOpen',NOT r.opened AND coalesce(app.reward_config_editor(r.company_id),false))
   ORDER BY r.legal_name,r.unit_id),'[]'::jsonb) FROM r)) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_companies(uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_companies(uuid,date) TO ai_hr_app;
--> statement-breakpoint
-- 6. The preparation guard, restated from 5400 with one added branch: an opening written by the owner definer
--    app.reward_companies_open (app.acting_as_owner(), so never ai_hr_app directly) by the current login and its person,
--    with the steps left as they were. The checks it replaces are the live per-company checks in that definer.
CREATE OR REPLACE FUNCTION app.reward_preparation_check_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,app AS $$
DECLARE before_state jsonb; before_p jsonb; after_p jsonb:=NEW.state->'preparation'; step text; proof jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN before_state:=OLD.state;
 ELSE SELECT state INTO before_state FROM public.reward_governance WHERE unit_id=NEW.unit_id AND tenant_id=NEW.tenant_id FOR UPDATE; END IF;
 before_p:=before_state->'preparation';
 IF after_p IS NOT DISTINCT FROM before_p THEN
  IF before_p->>'state'='released' AND (NEW.state-'preparation') IS DISTINCT FROM (before_state-'preparation') THEN
   RAISE EXCEPTION 'Request a controlled change before editing released unit set-up';
  END IF;
  RETURN NEW;
 END IF;
 IF after_p IS NULL OR after_p->>'version' IS DISTINCT FROM '1' OR after_p->>'state' IS NULL OR after_p->>'state' NOT IN('preparing','released') THEN
  RAISE EXCEPTION 'A valid preparation state is required';
 END IF;
 IF after_p->>'state'='released' AND after_p->>'openedVia'='company-readiness' THEN
  IF NOT app.acting_as_owner() OR before_p->>'state' IS NOT DISTINCT FROM 'released'
   OR coalesce(after_p->'steps','{}'::jsonb) IS DISTINCT FROM coalesce(before_p->'steps','{}'::jsonb)
   OR after_p->>'releasedBy' IS DISTINCT FROM app.current_user_id()::text OR after_p->>'releasedAt' IS NULL
   OR after_p->>'releasedByPersonId' IS NULL OR after_p->>'releasedByPersonId' IS DISTINCT FROM
    (SELECT u.person_id::text FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=NEW.tenant_id) THEN
   RAISE EXCEPTION 'Open companies from Cycle readiness';
  END IF;
  RETURN NEW;
 END IF;
 IF after_p->>'state'='released' THEN
  IF before_p->>'state' IS DISTINCT FROM 'preparing' OR after_p->'steps' IS DISTINCT FROM before_p->'steps'
   OR after_p->>'releasedBy' IS DISTINCT FROM app.current_user_id()::text
   OR after_p->>'releasedByPersonId' IS NULL OR after_p->>'releasedByPersonId' IS DISTINCT FROM (app.reward_preparation_view(NEW.unit_id)->>'personId')
   OR NOT coalesce((app.reward_preparation_view(NEW.unit_id)->>'namedDoer')::boolean,false)
   OR after_p->>'expectedRelease' IS NULL OR after_p->>'releaseBasis' IS NULL OR after_p->>'releaseBasis' !~ '^[0-9a-f]{64}$'
   OR after_p->>'releasedAt' IS NULL THEN RAISE EXCEPTION 'Current preparation release required'; END IF;
  FOREACH step IN ARRAY ARRAY['snapshot','data','excluded','senior','budget','applied'] LOOP
   proof:=after_p->'steps'->step;
   IF proof IS NULL OR proof->>'basis' IS DISTINCT FROM after_p->>'releaseBasis' OR proof->>'actorId' IS NULL THEN
    RAISE EXCEPTION 'Every current preparation step must be confirmed before release';
   END IF;
  END LOOP;
 ELSIF before_p->>'state'='released' AND length(trim(coalesce(after_p->>'changeReason','')))<10 THEN
  RAISE EXCEPTION 'A reason is required to reopen released preparation';
 END IF;
 FOREACH step IN ARRAY ARRAY['snapshot','data','excluded','senior','budget','applied'] LOOP
  proof:=after_p->'steps'->step;
  IF proof IS NOT NULL AND proof IS DISTINCT FROM before_p->'steps'->step
   AND (proof->>'actorId' IS DISTINCT FROM app.current_user_id()::text
    OR proof->>'actorPersonId' IS NULL OR proof->>'actorPersonId' IS DISTINCT FROM (app.reward_preparation_view(NEW.unit_id)->>'personId') OR proof->>'basis' IS NULL OR proof->>'basis' !~ '^[0-9a-f]{64}$') THEN
   RAISE EXCEPTION 'The current doer must confirm the preparation evidence';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- 4. Open to Company CEO. One transaction per request: the cycle row is locked (serialising openings of a cycle), then
--    the chosen reviews in id order. The whole request is refused only for authority (any chosen review not a live
--    annual review of this cycle, or its company outside the caller's configuration authority) or an unopened cycle;
--    otherwise each review gets an outcome: opened, reason-required (a check fails and no reason was given),
--    already-open or uploaded. Opening sets the review's checked preparation to released (the gate every Company CEO
--    reader already uses, app.reward_preparation_released), marks a legacy review as tracked, bumps its revision and
--    appends one reward_company_opening row with the reason and the failing checks. The caller appends the
--    reward-unit.preparation-released events and one Activity row (reward_config_change) in the same transaction.
CREATE FUNCTION app.reward_companies_open(p_cycle uuid,p_units uuid[],p_reason text,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=nullif(btrim(coalesce(p_reason,'')),''); result jsonb;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) THEN RAISE EXCEPTION 'reward-companies-open-forbidden' USING ERRCODE='42501'; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 IF p_units IS NULL OR cardinality(p_units) NOT BETWEEN 1 AND 500 OR array_position(p_units,NULL) IS NOT NULL THEN RAISE EXCEPTION 'reward-companies-open-invalid' USING ERRCODE='22023'; END IF;
 IF why IS NOT NULL AND char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'reward-companies-open-reason' USING ERRCODE='23514'; END IF;
 SELECT au.person_id INTO actor_person FROM public.app_user au WHERE au.id=actor AND au.tenant_id=t AND au.archived_at IS NULL;
 IF actor_person IS NULL THEN RAISE EXCEPTION 'reward-companies-open-forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'reward-companies-open-forbidden' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM (SELECT DISTINCT x FROM unnest(p_units) x) w LEFT JOIN public.reward_unit u ON u.id=w.x AND u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
   WHERE u.id IS NULL OR NOT coalesce(app.reward_config_editor(u.company_id),false)) THEN
  RAISE EXCEPTION 'reward-companies-open-forbidden' USING ERRCODE='42501'; END IF;
 IF NOT app.reward_cycle_opening_admitted(p_cycle) THEN RAISE EXCEPTION 'reward-companies-open-cycle' USING ERRCODE='55000'; END IF;
 PERFORM 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.id=ANY(p_units) ORDER BY u.id FOR UPDATE;
 WITH f AS MATERIALIZED (SELECT x.*,app.reward_company_failing_checks(x.pat,x.salary_structure,x.bonus_matrix,x.company_ceo,x.bu_ceo,x.pbp,x.missing_roles,x.data_certified,x.data_blockers) AS failing
   FROM app.reward_cycle_company_facts(p_cycle,p_today,p_units,true) x),
 o AS MATERIALIZED (SELECT f.unit_id,f.company_id,f.failing,f.missing_roles,f.data_blockers,
   CASE WHEN f.uploaded THEN 'uploaded' WHEN f.status<>'draft' OR f.released THEN 'already-open'
    WHEN cardinality(f.failing)>0 AND why IS NULL THEN 'reason-required' ELSE 'opened' END AS outcome FROM f),
 gw AS (INSERT INTO public.reward_governance AS g(tenant_id,unit_id,state)
   SELECT t,o.unit_id,
    coalesce(cur.state,'{"version":1,"inputs":null,"selection":null,"exemption":null,"awards":{},"previousPools":null}'::jsonb)
    ||jsonb_build_object('preparation',coalesce(cur.state->'preparation','{"version":1,"state":"preparing","expectedRelease":null,"steps":{},"releasedBy":null,"releasedByPersonId":null,"releasedAt":null,"releaseBasis":null,"changeReason":null}'::jsonb)
     ||jsonb_build_object('state','released','releasedBy',actor,'releasedByPersonId',actor_person,'releasedAt',to_jsonb(now()),
      'openedVia','company-readiness','openReason',why,'openFailing',to_jsonb(o.failing)))
   FROM o LEFT JOIN public.reward_governance cur ON cur.unit_id=o.unit_id AND cur.tenant_id=t WHERE o.outcome='opened'
   ON CONFLICT (unit_id) DO UPDATE SET state=EXCLUDED.state,updated_at=now() RETURNING g.unit_id,g.state),
 uu AS (UPDATE public.reward_unit u SET preparation_required=true,
    policy=jsonb_set(u.policy,'{unitGovernanceDigest}',to_jsonb(encode(sha256(convert_to(gw.state::text,'UTF8')),'hex'))),revision=u.revision+1,updated_at=now()
   FROM gw WHERE u.id=gw.unit_id AND u.tenant_id=t RETURNING u.id),
 rec AS (INSERT INTO public.reward_company_opening(tenant_id,cycle_id,unit_id,company_id,opened_by,opened_by_person_id,reason,failing)
   SELECT t,p_cycle,o.unit_id,o.company_id,actor,actor_person,why,o.failing FROM o WHERE o.outcome='opened' RETURNING unit_id)
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',o.unit_id,'companyId',o.company_id,'outcome',o.outcome,'failing',to_jsonb(o.failing),
   'missingRoles',to_jsonb(o.missing_roles),'dataBlockers',coalesce(o.data_blockers,0),
   'written',EXISTS(SELECT 1 FROM uu WHERE uu.id=o.unit_id) AND EXISTS(SELECT 1 FROM rec WHERE rec.unit_id=o.unit_id)) ORDER BY o.unit_id),'[]'::jsonb) INTO result FROM o;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_companies_open(uuid,uuid[],text,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_companies_open(uuid,uuid[],text,date) TO ai_hr_app;
