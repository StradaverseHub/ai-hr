-- Board c0d8f827: Cycle readiness live checks cover the whole reward year, state what they counted, use the window
-- opening date and the performance year. docs/adr/2026-11-30-reward-desk-cycle-readiness.md (amended 4 December 2026)
-- records the decision. Built on 7960 (cycle settings), 8010 (per-company readiness), 8060 (Review Plans day) and 8170
-- (board 3ce28eef: one cycle per reward year, app.reward_year_cycle_of; one company list per reward year,
-- app.reward_year_companies). 8170 replaces none of the functions restated here; each is its 7960/8010 body with the
-- marked c0d8f827 changes.
--
-- Functions only: one new internal helper and four replaced functions (CREATE OR REPLACE keeps owners, signatures and
-- EXECUTE grants). No table, column, row, policy or grant changes; no backfill.
--  1. app.reward_cycle_setting_valid (7960; the reward_cycle_setting CHECK): an optional windowOpens date. Absent (every
--     saved row today) stays valid; present, it must be a date before the cycle's Company CEO due date. Existing rows
--     are not rechecked and stay valid.
--  2. app.reward_readiness_cycles (internal, new): the picker, one entry per reward year (the Review Plans years and the
--     years with an annual review, as Organisation & route lists them), each the year's cycle as 8170 owns it
--     (app.reward_year_cycle_of), and the chosen year's cycle. Cycle readiness, Eligibility & dates and Organisation &
--     route therefore open the same cycle of a year, with its settings, seats and sign-offs.
--  3. app.reward_cycle_company_facts (8010): rows for every live annual review of the reward year (until a year's older
--     cycles are merged, app.reward_year_cycle_merge, a review may still sit in another cycle of that year, as
--     app.reward_year_companies also reads it), plus (whole-year reads only, p_units NULL) one row with a NULL review for
--     each company of the year's list (app.reward_year_companies on the Review Plans day, left_out NULL) without one: PAT
--     and the Review Plans choices from their year owners, the three named people from the cycle's Organisation & route
--     seats (reward_org_seat). Data checks and approval roles are NULL there (they need a review).
--  4. app.reward_cycle_readiness (8010 body): the year's companies and reviews, every count with what it counted (its
--     denominator), the window opening date from the cycle settings (the retired Review Set-up expectedRelease is no
--     longer read), route dates for companies without their own calendar from the cycle settings, Company CEO dates
--     before the window counted (c01Early), and the performance year.
--  5. app.reward_cycle_companies (8010 body): rows for listed companies without a review (no unit, not openable here);
--     a review still held in another cycle of the year is listed but opened from its own cycle until the merge.
-- Every read stays one set-based statement for the whole year: no per-company loop, no lock. The year's list is read
-- once per statement (the facts reader is MATERIALIZED where the Checklist reuses it).
CREATE OR REPLACE FUNCTION app.reward_cycle_setting_valid(s jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_typeof(s)='object' AND jsonb_typeof(s->'due')='object'
  AND (SELECT bool_and(coalesce(s->>k ~ '^\d{4}-\d{2}-\d{2}$',false)) FROM unnest(ARRAY['joinedBefore','confirmedBy','confirmationPayChangeFrom','blockedFrom','blockedTo',
   'offcycleBlockedFrom','offcycleBlockedTo','performanceYearFrom','performanceYearTo','snapshotDate','caseDecisionBy']) k)
  AND (SELECT bool_and(coalesce(s->'due'->>k ~ '^\d{4}-\d{2}-\d{2}$',false)) FROM unnest(ARRAY['bu','bg','gr','ctro','ec','payroll']) k)
  AND (s->'due'->'returned' IS NULL OR jsonb_typeof(s->'due'->'returned')='null' OR coalesce(s->'due'->>'returned' ~ '^\d{4}-\d{2}-\d{2}$',false))
  AND s->>'blockedFrom'<=s->>'blockedTo' AND s->>'offcycleBlockedFrom'<=s->>'offcycleBlockedTo' AND s->>'performanceYearFrom'<=s->>'performanceYearTo'
  AND s->'due'->>'bu'<s->'due'->>'bg' AND s->'due'->>'bg'<s->'due'->>'gr' AND s->'due'->>'gr'<s->'due'->>'ctro'
  AND s->'due'->>'ctro'<s->'due'->>'ec' AND s->'due'->>'ec'<s->'due'->>'payroll'
  AND (s->'due'->>'returned' IS NULL OR s->'due'->>'returned'>s->'due'->>'bu')
  AND s->>'caseDecisionBy'<s->'due'->>'bu'
  AND coalesce(s->>'offcycleEcGrade' ~ '^\d{1,2}$',false)
  -- c0d8f827: the window opening date, optional; when set, a date before the Company CEO due date.
  AND (s->'windowOpens' IS NULL OR jsonb_typeof(s->'windowOpens')='null'
   OR (coalesce(s->>'windowOpens' ~ '^\d{4}-\d{2}-\d{2}$',false) AND s->>'windowOpens'<s->'due'->>'bu'))
$$;
--> statement-breakpoint
CREATE FUNCTION app.reward_readiness_cycles(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH y AS (SELECT p.year FROM public.reward_plan_year p WHERE p.tenant_id=app.current_tenant_id()
   UNION SELECT c.year FROM public.reward_cycle c WHERE c.tenant_id=app.current_tenant_id()
    AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=c.tenant_id AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)),
 -- The year's cycle is 8170's (app.reward_year_cycle_of), never re-derived here; at most 50 years.
 l AS (SELECT c.id,c.name,y.year FROM y CROSS JOIN LATERAL (SELECT app.reward_year_cycle_of(y.year) AS id) k
   JOIN public.reward_cycle c ON c.tenant_id=app.current_tenant_id() AND c.id=k.id ORDER BY y.year DESC LIMIT 50)
 SELECT jsonb_build_object(
  'cycles',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'year',l.year) ORDER BY l.year DESC) FROM l),'[]'::jsonb),
  'chosen',coalesce((SELECT l.id FROM l JOIN public.reward_cycle p ON p.id=p_cycle AND p.tenant_id=app.current_tenant_id() AND p.year=l.year),
   (SELECT l.id FROM l ORDER BY l.year DESC LIMIT 1)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_readiness_cycles(uuid) FROM PUBLIC;
--> statement-breakpoint
-- 3. 8010 body with the marked c0d8f827 changes.
CREATE OR REPLACE FUNCTION app.reward_cycle_company_facts(p_cycle uuid,p_today date,p_units uuid[],p_data boolean)
RETURNS TABLE(unit_id uuid,company_id uuid,business_unit_id uuid,status text,snapshot_date date,uploaded boolean,preparation_required boolean,
 released boolean,released_at timestamp with time zone,released_by_person uuid,plan_type text,pat boolean,salary_structure boolean,bonus_matrix boolean,
 company_ceo boolean,bu_ceo boolean,pbp boolean,missing_roles text[],data_blockers integer,data_certified boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH cy AS (SELECT c.id,c.year,c.tenant_id FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=app.current_tenant_id()),
 -- c0d8f827: every live annual review of the reward year (one cycle per year since 8170; until the merge, whichever
 -- cycle of the year still holds it, as app.reward_year_companies reads it).
 u AS (SELECT r.id,r.company_id,r.business_unit_id,r.status,r.snapshot_date,r.preparation_required,cy.year,cy.tenant_id AS t
   FROM cy JOIN public.reward_cycle yc ON yc.tenant_id=cy.tenant_id AND yc.year=cy.year
   JOIN public.reward_unit r ON r.tenant_id=cy.tenant_id AND r.cycle_id=yc.id
   WHERE r.kind='annual' AND r.deleted_at IS NULL AND r.status NOT IN('withdrawn','rejected') AND (p_units IS NULL OR r.id=ANY(p_units))),
 -- c0d8f827: the year's listed companies without a live review (whole-year reads only): 8170's one list per reward
 -- year on the Review Plans day, read as app.reward_org_readiness_facts reads it (callers apply their own authority).
 nr AS MATERIALIZED (SELECT DISTINCT ON (l.company_id) l.company_id,l.business_unit_id
   FROM cy CROSS JOIN LATERAL app.reward_year_companies(cy.year,app.reward_review_plan_day(cy.year,NULL)) l
   WHERE p_units IS NULL AND l.left_out IS NULL AND NOT EXISTS(SELECT 1 FROM u WHERE u.company_id=l.company_id) ORDER BY l.company_id),
 cand AS (SELECT m.user_id FROM public.reward_member m JOIN u ON u.id=m.unit_id AND m.tenant_id=u.t
   UNION SELECT gg.user_id FROM cy JOIN public.reward_group_role_grant gg ON gg.tenant_id=cy.tenant_id AND gg.active
   UNION SELECT sg.user_id FROM cy JOIN public.reward_setup_grant sg ON sg.tenant_id=cy.tenant_id AND sg.active),
 actu AS (SELECT cand.user_id FROM cand CROSS JOIN cy JOIN public.app_user au ON au.id=cand.user_id AND au.tenant_id=cy.tenant_id
   WHERE au.archived_at IS NULL AND au.person_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=cy.tenant_id AND e.person_id=au.person_id
    AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))),
 seat AS (SELECT DISTINCT m.unit_id,m.role::text AS role FROM public.reward_member m JOIN u ON u.id=m.unit_id AND m.tenant_id=u.t JOIN actu ON actu.user_id=m.user_id
   WHERE m.valid_from<=p_today AND (m.valid_to IS NULL OR m.valid_to>=p_today)),
 -- c0d8f827: Organisation & route's named people of the cycle (held by an active employment), for companies without a review.
 os AS (SELECT DISTINCT s.seat,s.scope_id FROM cy JOIN public.reward_org_seat s ON s.tenant_id=cy.tenant_id AND s.cycle_id=cy.id
   JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=cy.tenant_id
   WHERE EXISTS(SELECT 1 FROM nr) AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))),
 grp AS (SELECT r.role FROM cy CROSS JOIN unnest(ARRAY['gr','ctro','ec']) r(role)
   WHERE EXISTS(SELECT 1 FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=cy.tenant_id AND gg.active AND gg.role::text=r.role)
    OR EXISTS(SELECT 1 FROM public.reward_setup_grant sg JOIN actu ON actu.user_id=sg.user_id WHERE sg.tenant_id=cy.tenant_id AND sg.active AND sg.role::text=r.role
     AND sg.valid_from<=p_today AND (sg.valid_to IS NULL OR sg.valid_to>=p_today))),
 pat AS (SELECT DISTINCT ON (v.company_id) v.company_id,v.inputs FROM cy JOIN public.reward_pat_version v ON v.tenant_id=cy.tenant_id AND v.year=cy.year AND v.state='confirmed'
   WHERE v.company_id IN(SELECT u.company_id FROM u UNION SELECT nr.company_id FROM nr) ORDER BY v.company_id,v.revision DESC),
 plan AS (SELECT p.company_id,p.plan_type,p.salary_version_id,p.salary_reviewed,p.bonus_version_id,p.bonus_reviewed
   FROM cy JOIN public.reward_plan_year_company p ON p.tenant_id=cy.tenant_id AND p.year=cy.year WHERE p.company_id IN(SELECT u.company_id FROM u UNION SELECT nr.company_id FROM nr)),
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
 UNION ALL
 -- c0d8f827: a listed company without a review: no unit, status, snapshot, data checks or approval roles.
 SELECT NULL::uuid,nr.company_id,nr.business_unit_id,NULL::text,NULL::date,false,false,false,NULL::timestamptz,NULL::uuid,
  coalesce(plan.plan_type,'standard'),
  coalesce(pat.inputs->>'targetCents' IS NOT NULL AND (pat.inputs->>'actualCents' IS NOT NULL OR pat.inputs->>'forecastCents' IS NOT NULL),false),
  CASE WHEN plan.plan_type IN('uploaded','no_awards') THEN true ELSE coalesce(plan.salary_version_id IS NOT NULL AND plan.salary_reviewed,false) END,
  CASE WHEN plan.plan_type IN('uploaded','no_awards') THEN true ELSE coalesce(plan.bonus_version_id IS NOT NULL AND plan.bonus_reviewed,false) END,
  EXISTS(SELECT 1 FROM os WHERE os.seat='bu' AND os.scope_id=nr.company_id),
  nr.business_unit_id IS NOT NULL AND EXISTS(SELECT 1 FROM os WHERE os.seat='bg' AND os.scope_id=nr.business_unit_id),
  EXISTS(SELECT 1 FROM os WHERE os.seat='pbp' AND os.scope_id=nr.company_id),
  NULL::text[],NULL::integer,NULL::boolean
 FROM nr LEFT JOIN pat ON pat.company_id=nr.company_id LEFT JOIN plan ON plan.company_id=nr.company_id
$$;
--> statement-breakpoint
-- 4. The Checklist read, 8010 body with the marked c0d8f827 changes.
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
   LEFT JOIN public.person p ON p.id=s.signed_off_by_person_id AND p.tenant_id=s.tenant_id WHERE s.tenant_id=t AND s.cycle_id=chosen),
 nom AS (SELECT cur.* FROM cur WHERE nullif(btrim(coalesce(cur.recommendation->>'promotionGrade','')),'') IS NOT NULL),
 graded AS (SELECT DISTINCT btrim(cur.source->>'grade') AS grade,cur.policy FROM cur WHERE btrim(coalesce(cur.source->>'grade',''))<>''
   AND coalesce(cur.facts->>'confidentiality','standard')<>'ec'),
 branch AS (SELECT DISTINCT btrim(cur.facts->>'branch') AS branch,cur.facts->>'branch' AS raw,cur.policy,g.state FROM cur JOIN g ON g.id=cur.unit_id
   WHERE cur.policy->>'bonusStructure'='branch' AND btrim(coalesce(cur.facts->>'branch',''))<>'')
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
   'd05',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch' AND btrim(coalesce(elig.facts->>'segment',''))=''),
   'd05Total',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch'),
   'branchCompanies',(SELECT count(DISTINCT u.company_id) FROM u WHERE u.policy->>'bonusStructure'='branch'),
   'd06',(SELECT count(*) FROM nom WHERE char_length(btrim(coalesce(nom.recommendation->>'reason','')))<30),'d06Total',(SELECT count(*) FROM nom),
   'd07',(SELECT count(*) FROM cur WHERE NOT coalesce((cur.facts->>'reviewed')::boolean,false)
     OR cur.source->>'compensationId' IS NULL OR coalesce((cur.source->>'basicCents')::numeric,0)<=0 OR cur.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(cur.source->>'payMode','') NOT IN('monthly','custom_period')
     OR (coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'='pending')
     OR (coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'='pending')
     OR ((coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'<>'pending' OR coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'<>'pending')
      AND char_length(btrim(coalesce(cur.facts->>'caseReason','')))<10)),
   'd07Total',(SELECT count(*) FROM cur),
   'm01',(SELECT count(DISTINCT graded.grade) FROM graded WHERE NOT (coalesce(graded.policy->'ranges','{}'::jsonb) ? graded.grade)),
   'm01Total',(SELECT count(DISTINCT graded.grade) FROM graded),
   'm05',(SELECT count(DISTINCT branch.branch) FROM branch
     WHERE NOT (coalesce(CASE WHEN jsonb_typeof(branch.state->'inputs')='object' THEN branch.state->'inputs'->'branchRatings' END,branch.policy->'branchRatings','{}'::jsonb) ? branch.raw)),
   'm05Total',(SELECT count(DISTINCT branch.branch) FROM branch),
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
-- 5. The Companies tab read, 8010 body with the marked c0d8f827 changes.
CREATE OR REPLACE FUNCTION app.reward_cycle_companies(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); whole boolean; chosen uuid; picked jsonb; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL THEN RETURN NULL; END IF;
 whole:=coalesce(app.reward_cycle_readiness_allowed(),false);
 IF NOT whole AND NOT coalesce(app.reward_config_editor_anywhere(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 -- c0d8f827: one entry per reward year, as the Checklist.
 picked:=app.reward_readiness_cycles(p_cycle); cycles:=picked->'cycles'; chosen:=(picked->>'chosen')::uuid;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL,'checklist',whole,'rows','[]'::jsonb); END IF;
 WITH f AS (SELECT x.* FROM app.reward_cycle_company_facts(chosen,p_today,NULL,true) x
   WHERE NOT x.uploaded AND (whole OR coalesce(app.reward_config_editor(x.company_id),false))),
 op AS (SELECT DISTINCT ON (o.unit_id) o.unit_id,o.opened_at,o.reason,p.full_name FROM public.reward_company_opening o
   LEFT JOIN public.person p ON p.id=o.opened_by_person_id AND p.tenant_id=o.tenant_id
   WHERE o.tenant_id=t AND o.unit_id IN(SELECT f.unit_id FROM f WHERE f.unit_id IS NOT NULL) ORDER BY o.unit_id,o.opened_at DESC,o.id DESC),
 r AS (SELECT f.*,f.unit_id IS NOT NULL AND (f.status<>'draft' OR f.released) AS opened,co.legal_name,b.code AS bu_code,b.name AS bu_name,op.opened_at AS op_at,op.reason AS op_reason,
   op.full_name AS op_name,rp.full_name AS released_name,ru.cycle_id AS review_cycle,
   CASE WHEN f.unit_id IS NULL THEN app.reward_company_failing_checks(f.pat,f.salary_structure,f.bonus_matrix,f.company_ceo,f.bu_ceo,f.pbp,'{}'::text[],true,0)
    ELSE app.reward_company_failing_checks(f.pat,f.salary_structure,f.bonus_matrix,f.company_ceo,f.bu_ceo,f.pbp,f.missing_roles,f.data_certified,f.data_blockers) END AS failing
   FROM f JOIN public.company co ON co.id=f.company_id AND co.tenant_id=t LEFT JOIN public.business_unit b ON b.id=f.business_unit_id AND b.tenant_id=t
   LEFT JOIN public.reward_unit ru ON ru.id=f.unit_id AND ru.tenant_id=t
   LEFT JOIN op ON op.unit_id=f.unit_id LEFT JOIN public.person rp ON rp.id=f.released_by_person AND rp.tenant_id=t)
 SELECT jsonb_build_object('cycles',cycles,'checklist',whole,
  'cycle',(SELECT jsonb_build_object('id',c.id,'name',c.name,'year',c.year,'open',app.reward_cycle_opening_admitted(c.id)) FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'unitId',r.unit_id,'companyId',r.company_id,'company',r.legal_name,'businessUnitCode',r.bu_code,'businessUnitName',r.bu_name,
    'planType',r.plan_type,'snapshotDate',r.snapshot_date,'opened',r.opened,
    'openedAt',CASE WHEN r.opened THEN coalesce(r.op_at,r.released_at) END,
    'openedByName',CASE WHEN r.opened THEN CASE WHEN r.op_at IS NOT NULL THEN r.op_name ELSE r.released_name END END,
    'openReason',CASE WHEN r.opened THEN r.op_reason END,
    'failing',to_jsonb(r.failing),'missingRoles',to_jsonb(coalesce(r.missing_roles,'{}'::text[])),'dataBlockers',coalesce(r.data_blockers,0),
    'canOpen',r.unit_id IS NOT NULL AND r.review_cycle=chosen AND NOT r.opened AND coalesce(app.reward_config_editor(r.company_id),false))
   ORDER BY r.legal_name,r.company_id,r.unit_id),'[]'::jsonb) FROM r)) INTO result;
 RETURN result;
END $$;
