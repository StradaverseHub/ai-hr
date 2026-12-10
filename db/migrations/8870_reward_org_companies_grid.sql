-- Board 27025296: Reward Desk › Organisation & route › Companies becomes one editable grid of every active company on the
-- Organization page (docs/adr/2026-12-08-reward-org-companies-grid.md). Applies as the restricted ai_hr_owner.
-- New: one table (RLS on, no policy, no application grant: definers only, the 7630 pattern), two functions. Restated with
-- CREATE OR REPLACE, each with only its marked changes (signatures, SECURITY, search paths and grants kept):
-- app.reward_org_employee_search (7960 + 8510), app.reward_org_route, app.reward_org_seat_set (8170 + 8510),
-- app.reward_org_readiness_facts, app.reward_org_delete_company (8170), app.reward_config_create_planned_unit (8430 + 8490),
-- app.reward_cycle_company_facts (8190 + 8510), app.reward_branch_ratings(integer,date) (8590) and
-- app.reward_cycle_readiness (8590). Each is main's current body (renumbered from 8570 on 10 December 2026 and
-- regenerated on main 897b778ff8): every 8490 / 8510 voided-employment filter and the 8590 branch headcount reads are
-- kept; 8590's one-argument app.reward_branch_ratings(integer) is not restated (it still answers with the two-argument
-- read). Purpose-owned functions are not replaced.
-- No existing row changes and no backfill: a company without a bonus structure row is on the Standard matrix (or, with a
-- review, its review's own structure, which the grid refuses to contradict).
--
-- Review Plans is deliberately unchanged: app.reward_year_companies keeps its left-out reasons, so Review Plans keeps
-- leaving out a company without a Business Unit (its year creation must cover every member and refuses a member without
-- one). Organisation & route lists those companies as well, through app.reward_org_listed.
--
-- 1. A company's bonus structure for a reward year (Organisation & route owns it). Absent = Standard matrix.
CREATE TABLE public.reward_company_bonus_structure(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 company_id uuid NOT NULL,
 structure text NOT NULL CHECK(structure IN('standard','branch')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_by uuid NOT NULL REFERENCES public.app_user(id),
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,year,company_id),
 FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id)
);
--> statement-breakpoint
ALTER TABLE public.reward_company_bonus_structure ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_company_bonus_structure FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 2. Organisation & route lists every company of the year's list that is not left out for a static reason (archived,
--    currency, grouping, test, a Group Rewards disposition): a company whose Business Unit is not yet set on the
--    Organization page is listed under "Not assigned". Internal.
CREATE FUNCTION app.reward_org_listed(p_left_out text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT p_left_out IS NULL OR p_left_out IN('structure_not_published','no_business_unit','parent_unavailable','structure_cycle','structure')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_listed(text) FROM PUBLIC;
--> statement-breakpoint
-- 3. The pickers: 7960 body (with 8510's voided filter) with the position each person holds today (27025296). Matching by name or employee code
--    is unchanged.
CREATE OR REPLACE FUNCTION app.reward_org_employee_search(p_query text,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); q text:=lower(btrim(coalesce(p_query,''))); result jsonb;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF char_length(q) NOT BETWEEN 2 AND 80 OR p_today IS NULL THEN RETURN '[]'::jsonb; END IF;
 q:=replace(replace(replace(q,'\','\\'),'%','\%'),'_','\_');
 SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.id,'name',x.full_name,'code',x.employee_code,'grade',x.grade,'company',x.company,'position',x.position) ORDER BY x.full_name,x.id),'[]'::jsonb) INTO result
 FROM (SELECT e.id,p.full_name,e.employee_code,g.code AS grade,c.legal_name AS company,
   -- 27025296: the position held today, shown under the name.
   (SELECT po.title FROM public.assignment a JOIN public.position po ON po.id=a.position_id AND po.tenant_id=t WHERE a.tenant_id=t AND a.employment_id=e.id AND a.superseded_at IS NULL
     AND a.valid_from<=p_today AND (a.valid_to IS NULL OR a.valid_to>p_today) ORDER BY a.valid_from DESC,a.id LIMIT 1) AS position FROM public.person p
   JOIN public.employment e ON e.person_id=p.id AND e.tenant_id=t LEFT JOIN public.job_grade g ON g.id=e.grade_id AND g.tenant_id=t
   LEFT JOIN public.company c ON c.id=e.company_id AND c.tenant_id=t
   WHERE p.tenant_id=t AND (lower(p.full_name COLLATE "C") LIKE '%'||q||'%' OR lower(coalesce(e.employee_code,'')) LIKE q||'%')
    AND e.voided_at IS NULL AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))
   ORDER BY p.full_name,e.id LIMIT 20) x;
 RETURN result;
END $$;
--> statement-breakpoint
-- 4. The page read: still one statement. 8170 body with the marked 27025296 changes: every company not left out for a
--    static reason is listed (a company without a Business Unit closes the list), each with its recorded bonus structure
--    and revision, and each named person's employee code, position and seat revision; "Not listed" keeps only the
--    currency and Group Rewards disposition reasons (archived, grouping and test records are not shown).
CREATE OR REPLACE FUNCTION app.reward_org_route(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; chosen_year integer; plan_day date; cycles jsonb; result jsonb; can_edit boolean;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_org_view_allowed(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 can_edit:=coalesce(app.reward_org_edit_allowed(),false);
 -- 3ce28eef: one cycle per reward year (the Review Plans years and the years with annual reviews).
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,y.year FROM (SELECT p.year FROM public.reward_plan_year p WHERE p.tenant_id=t
   UNION SELECT c.year FROM public.reward_cycle c WHERE c.tenant_id=t AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)) y
  CROSS JOIN LATERAL (SELECT app.reward_year_cycle_of(y.year) AS id) k JOIN public.reward_cycle c ON c.tenant_id=t AND c.id=k.id
  ORDER BY y.year DESC LIMIT 50) x;
 IF p_cycle IS NOT NULL THEN SELECT c.year INTO chosen_year FROM public.reward_cycle c WHERE c.tenant_id=t AND c.id=p_cycle; END IF;
 SELECT (e->>'id')::uuid,(e->>'year')::integer INTO chosen,chosen_year FROM jsonb_array_elements(cycles) e
  ORDER BY (e->>'year')::integer IS NOT DISTINCT FROM chosen_year DESC,(e->>'year')::integer DESC LIMIT 1;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL,'canEdit',can_edit,'patVisible',true); END IF;
 plan_day:=app.reward_review_plan_day(chosen_year,NULL);
 WITH cy AS (SELECT c.id,c.name,c.year FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
 list AS MATERIALIZED (SELECT * FROM app.reward_year_companies(chosen_year,plan_day)),
 -- 27025296: every company not left out for a static reason, with or without a Business Unit.
 listed AS MATERIALIZED (SELECT l.* FROM list l WHERE app.reward_org_listed(l.left_out)),
 u AS MATERIALIZED (SELECT u.id,u.company_id,u.business_unit_id,u.status,u.policy,u.snapshot_date FROM listed l JOIN public.reward_unit u ON u.tenant_id=t AND u.id=l.unit_id),
 -- 27025296: the bonus structure Organisation & route records for the year.
 bs AS (SELECT b.company_id,b.structure,b.revision FROM public.reward_company_bonus_structure b JOIN listed l ON l.company_id=b.company_id WHERE b.tenant_id=t AND b.year=chosen_year),
 -- 27025296: the named person's employee code, today's position and the seat's revision (the grid's optimistic check).
 seat AS (SELECT s.seat,s.scope_id,s.employment_id,p.full_name AS name,g.code AS grade,c.legal_name AS company,e.employee_code AS code,
   (SELECT po.title FROM public.assignment a JOIN public.position po ON po.id=a.position_id AND po.tenant_id=t WHERE a.tenant_id=t AND a.employment_id=s.employment_id AND a.superseded_at IS NULL
     AND a.valid_from<=p_today AND (a.valid_to IS NULL OR a.valid_to>p_today) ORDER BY a.valid_from DESC,a.id LIMIT 1) AS position,
   (extract(epoch FROM s.updated_at)*1000000)::bigint::text AS revision,
   (e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))) AS active,
   EXISTS(SELECT 1 FROM public.assignment a WHERE a.tenant_id=t AND a.employment_id=s.employment_id AND a.superseded_at IS NULL
    AND a.valid_from>timezone('Asia/Kuala_Lumpur',s.updated_at)::date AND a.valid_from<=p_today) AS moved
   FROM public.reward_org_seat s JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t LEFT JOIN public.job_grade g ON g.id=e.grade_id AND g.tenant_id=t
   LEFT JOIN public.company c ON c.id=e.company_id AND c.tenant_id=t WHERE s.tenant_id=t AND s.cycle_id=chosen),
 m AS (SELECT mm.unit_id,mm.role,p.full_name AS name FROM public.reward_member mm JOIN u ON u.id=mm.unit_id
   JOIN public.app_user au ON au.id=mm.user_id AND au.tenant_id=t AND au.archived_at IS NULL LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=t
   WHERE mm.tenant_id=t AND mm.role IN('bu','bg') AND mm.valid_from<=p_today AND (mm.valid_to IS NULL OR mm.valid_to>=p_today)),
 pat AS (SELECT DISTINCT ON (v.company_id) v.company_id,v.revision,v.inputs FROM public.reward_pat_version v JOIN listed l ON l.company_id=v.company_id
   WHERE v.tenant_id=t AND v.year=chosen_year AND v.state='confirmed' ORDER BY v.company_id,v.revision DESC),
 patlast AS (SELECT v.company_id,max(v.revision) AS revision FROM public.reward_pat_version v JOIN listed l ON l.company_id=v.company_id
   WHERE v.tenant_id=t AND v.year=chosen_year GROUP BY v.company_id),
 cal AS (SELECT k.* FROM public.reward_calendar k JOIN listed l ON l.company_id=k.company_id WHERE k.tenant_id=t AND k.cycle_id=chosen),
 st AS (SELECT s.settings,s.revision,s.updated_at,p.full_name AS updated_by_name FROM public.reward_cycle_setting s
   LEFT JOIN public.app_user au ON au.id=s.updated_by AND au.tenant_id=s.tenant_id LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=s.tenant_id
   WHERE s.tenant_id=t AND s.cycle_id=chosen),
 senior AS (SELECT DISTINCT ON (x.employment_id) x.employment_id,p.full_name AS name,x.source->>'grade' AS grade,c.legal_name AS company
   FROM public.reward_entry x JOIN u ON u.id=x.unit_id JOIN public.employment e ON e.id=x.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t LEFT JOIN public.company c ON c.id=u.company_id AND c.tenant_id=t
   WHERE x.tenant_id=t AND coalesce((x.facts->>'seniorPlan')::boolean,false) ORDER BY x.employment_id),
 ch AS MATERIALIZED (SELECT x.*,coalesce(l.company_name,x.after->>'company',x.before->>'company') AS company_name FROM public.reward_org_change x LEFT JOIN list l ON l.company_id=x.company_id
   WHERE x.tenant_id=t AND x.year=chosen_year AND (x.reviewed_at IS NULL OR (x.unit_follow='after_release' AND x.decision IS NULL)))
 SELECT jsonb_build_object(
  'cycles',cycles,'canEdit',can_edit,'patVisible',true,'year',chosen_year,'day',plan_day,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year) FROM cy),
  'setting',(SELECT jsonb_build_object('settings',st.settings,'revision',st.revision,'updatedAt',st.updated_at,'updatedByName',st.updated_by_name) FROM st),
  'derived',jsonb_build_object(
   'joinedBefore',(SELECT min(u.policy->>'joinedBefore') FROM u),'confirmedBy',(SELECT min(u.policy->>'confirmedBy') FROM u),
   'confirmationPayChangeFrom',(SELECT min(coalesce(u.policy->>'confirmationPayChangeFrom',u.policy->>'blockedFrom')) FROM u),
   'blockedFrom',(SELECT min(u.policy->>'blockedFrom') FROM u),'blockedTo',(SELECT min(u.policy->>'blockedTo') FROM u),
   'performanceYearFrom',(SELECT min(coalesce(u.policy->>'performanceYearFrom',(u.policy->>'year')||'-01-01')) FROM u),
   'performanceYearTo',(SELECT min(coalesce(u.policy->>'performanceYearTo',(u.policy->>'year')||'-12-31')) FROM u),
   'snapshotDate',(SELECT min(u.snapshot_date) FROM u),'caseDecisionBy',(SELECT min(cal.case_due) FROM cal),
   'due',jsonb_build_object('bu',(SELECT min(cal.bu_due) FROM cal),'returned',(SELECT min(cal.returned_due) FROM cal),'bg',(SELECT min(cal.bg_due) FROM cal),
    'gr',(SELECT min(cal.gr_due) FROM cal),'ctro',(SELECT min(cal.ctro_due) FROM cal),'ec',(SELECT min(cal.ec_due) FROM cal),'payroll',(SELECT min(cal.payroll_due) FROM cal))),
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'companyId',l.company_id,'company',l.company_name,'unitId',u.id,'status',u.status,'businessUnitId',l.business_unit_id,'businessUnit',l.business_unit_name,
    'reviewBusinessUnitId',u.business_unit_id,
    'coreStatus',l.structure_status,'coreBusinessUnitId',l.structure_business_unit_id,'coreBusinessUnit',l.structure_business_unit_name,
    'next',CASE WHEN l.next_business_unit_id IS NOT NULL THEN jsonb_build_object('businessUnitId',l.next_business_unit_id,'businessUnit',nbu.name,'effectiveOn',l.next_effective_on) END,
    'bonusStructure',coalesce((SELECT bs.structure FROM bs WHERE bs.company_id=l.company_id),u.policy->>'bonusStructure','standard'),
    'reviewStructure',u.policy->>'bonusStructure','structureRevision',coalesce((SELECT bs.revision FROM bs WHERE bs.company_id=l.company_id),0),
    'seats',jsonb_build_object(
     'bu',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active,'moved',s.moved,'code',s.code,'position',s.position,'revision',s.revision) FROM seat s WHERE s.seat='bu' AND s.scope_id=l.company_id),
     'bg',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active,'moved',s.moved,'code',s.code,'position',s.position,'revision',s.revision) FROM seat s WHERE s.seat='bg' AND s.scope_id=l.business_unit_id),
     'pbp',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active,'moved',s.moved,'code',s.code,'position',s.position,'revision',s.revision) FROM seat s WHERE s.seat='pbp' AND s.scope_id=l.company_id)),
    'access',jsonb_build_object(
     'bu',(SELECT coalesce(jsonb_agg(DISTINCT m.name),'[]'::jsonb) FROM m WHERE m.unit_id=u.id AND m.role='bu' AND m.name IS NOT NULL),
     'bg',(SELECT coalesce(jsonb_agg(DISTINCT m.name),'[]'::jsonb) FROM m JOIN u u2 ON u2.id=m.unit_id WHERE u2.business_unit_id=l.business_unit_id AND m.role='bg' AND m.name IS NOT NULL)),
    'pat',(SELECT jsonb_build_object('revision',pat.revision,'inputs',pat.inputs) FROM pat WHERE pat.company_id=l.company_id),
    'patRevision',coalesce((SELECT patlast.revision FROM patlast WHERE patlast.company_id=l.company_id),0),
    'calendar',(SELECT jsonb_build_object('bu',cal.bu_due,'returned',cal.returned_due,'bg',cal.bg_due,'gr',cal.gr_due,'ctro',cal.ctro_due,'ec',cal.ec_due,'payroll',cal.payroll_due,'caseDue',cal.case_due,'revision',cal.revision)
     FROM cal WHERE cal.company_id=l.company_id),
    'flags',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'before',x.before,'after',x.after,'effectiveOn',x.effective_on,'detectedAt',x.detected_at,
      'unitFollow',x.unit_follow,'reviewed',x.reviewed_at IS NOT NULL,'pending',x.unit_follow='after_release' AND x.decision IS NULL) ORDER BY x.detected_at,x.id),'[]'::jsonb) FROM ch x WHERE x.company_id=l.company_id))
    ORDER BY l.business_unit_name NULLS LAST,l.company_name,l.company_id),'[]'::jsonb)
   FROM listed l LEFT JOIN u ON u.company_id=l.company_id LEFT JOIN public.business_unit nbu ON nbu.id=l.next_business_unit_id AND nbu.tenant_id=t),
  'notListed',(SELECT coalesce(jsonb_agg(jsonb_build_object('companyId',z.company_id,'company',z.company_name,'reason',z.left_out,'since',z.since) ORDER BY z.company_name,z.company_id),'[]'::jsonb)
   FROM (SELECT l.company_id,l.company_name,l.left_out,coalesce((SELECT max(x.effective_on) FROM public.reward_org_change x WHERE x.tenant_id=t AND x.year=chosen_year AND x.company_id=l.company_id AND x.kind='not_listed'),
     timezone('Asia/Kuala_Lumpur',l.archived_at)::date) AS since FROM list l WHERE NOT app.reward_org_listed(l.left_out) AND l.left_out NOT IN('archived','grouping','test') ORDER BY l.company_name,l.company_id LIMIT 200) z),
  'changes',jsonb_build_object(
   'since',(SELECT min(x.detected_at) FROM ch x WHERE x.reviewed_at IS NULL),
   'total',(SELECT count(*) FROM ch x WHERE x.reviewed_at IS NULL),
   'counts',(SELECT coalesce(jsonb_object_agg(g.kind,g.n),'{}'::jsonb) FROM (SELECT x.kind,count(*) AS n FROM ch x WHERE x.reviewed_at IS NULL GROUP BY x.kind) g),
   'pending',(SELECT count(*) FROM ch x WHERE x.unit_follow='after_release' AND x.decision IS NULL),
   'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',z.id,'companyId',z.company_id,'company',z.company_name,'kind',z.kind,'before',z.before,'after',z.after,
     'effectiveOn',z.effective_on,'detectedAt',z.detected_at,'source',z.source,'unitFollow',z.unit_follow,'reviewed',z.reviewed_at IS NOT NULL,'pending',z.unit_follow='after_release' AND z.decision IS NULL)
     ORDER BY z.detected_at,z.id),'[]'::jsonb) FROM (SELECT x.* FROM ch x ORDER BY x.detected_at,x.id LIMIT 200) z)),
  'senior',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.employment_id,'name',x.name,'grade',x.grade,'company',x.company) ORDER BY x.name,x.employment_id),'[]'::jsonb)
   FROM (SELECT * FROM senior ORDER BY name,employment_id LIMIT 200) x),
  'facts',app.reward_org_readiness_facts(chosen,p_today)) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
-- 5. Naming one seat: 8170 body (with 8510's voided filter); 27025296: any listed company (a BU CEO still needs a Business Unit).
CREATE OR REPLACE FUNCTION app.reward_org_seat_set(p_cycle uuid,p_seat text,p_scope uuid,p_employment uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); before_id uuid; before_name text; after_name text; label text; companies uuid[]; changed integer:=0;
 units uuid[]; held uuid[]; lost uuid; cycle_year integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_seat IS NULL OR p_seat NOT IN('bu','bg','pbp') OR p_scope IS NULL OR p_today IS NULL THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 SELECT c.year INTO cycle_year FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 -- 3ce28eef: the year's cycle only, and any company on the year's list (or every listed company of the Business Unit),
 -- with or without a review.
 IF p_cycle IS DISTINCT FROM app.reward_year_cycle_of(cycle_year) THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT l.company_id ORDER BY l.company_id) INTO companies FROM app.reward_year_companies(cycle_year,app.reward_review_plan_day(cycle_year,NULL)) l
  WHERE app.reward_org_listed(l.left_out) AND CASE WHEN p_seat='bg' THEN l.business_unit_id=p_scope ELSE l.company_id=p_scope END;
 IF companies IS NULL THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 label:=CASE WHEN p_seat='bg' THEN (SELECT b.name FROM public.business_unit b WHERE b.id=p_scope AND b.tenant_id=t) ELSE (SELECT c.legal_name FROM public.company c WHERE c.id=p_scope AND c.tenant_id=t) END;
 IF p_employment IS NOT NULL THEN
  SELECT p.full_name INTO after_name FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t
   WHERE e.id=p_employment AND e.tenant_id=t AND e.voided_at IS NULL AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on));
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive-employee' USING ERRCODE='22023'; END IF;
  -- b47378d2: a Company CEO or BU CEO named here becomes that person's Reward Desk access (projection below), so nobody
  -- names themselves (the Access self rule).
  IF p_seat IN('bu','bg') AND EXISTS(SELECT 1 FROM public.employment e JOIN public.app_user a ON a.person_id=e.person_id AND a.tenant_id=t
   WHERE e.id=p_employment AND e.tenant_id=t AND a.id=actor) THEN RAISE EXCEPTION 'self-seat' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT s.employment_id,p.full_name INTO before_id,before_name FROM public.reward_org_seat s JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t
  JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t WHERE s.tenant_id=t AND s.cycle_id=p_cycle AND s.seat=p_seat AND s.scope_id=p_scope;
 IF before_id IS NOT DISTINCT FROM p_employment THEN
  RETURN jsonb_build_object('changed',false,'label',label,'companies',to_jsonb(companies),'before',before_name,'after',after_name);
 END IF;
 -- b47378d2: the open reviews of this scope that hold an eligible person in this role before the change.
 IF p_seat IN('bu','bg') THEN
  units:=ARRAY(SELECT u.id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
   AND u.status IN('draft','bg','gr','ctro','ec') AND CASE WHEN p_seat='bg' THEN u.business_unit_id=p_scope ELSE u.company_id=p_scope END);
  held:=ARRAY(SELECT DISTINCT m.unit_id FROM public.reward_member m WHERE m.tenant_id=t AND m.unit_id=ANY(units) AND m.role=p_seat
   AND app.reward_member_eligible_internal(m.id));
 END IF;
 IF p_employment IS NULL THEN
  DELETE FROM public.reward_org_seat WHERE tenant_id=t AND cycle_id=p_cycle AND seat=p_seat AND scope_id=p_scope;
 ELSE
  INSERT INTO public.reward_org_seat(tenant_id,cycle_id,seat,scope_id,employment_id,updated_by) VALUES(t,p_cycle,p_seat,p_scope,p_employment,actor)
  ON CONFLICT(tenant_id,cycle_id,seat,scope_id) DO UPDATE SET employment_id=EXCLUDED.employment_id,updated_by=EXCLUDED.updated_by,updated_at=now();
 END IF;
 GET DIAGNOSTICS changed=ROW_COUNT;
 -- b47378d2: Organisation & route owns who the Company CEO and BU CEO are; their Reward Desk access is projected onto the
 -- cycle's open reviews of this scope in the same transaction.
 IF changed>0 AND p_seat IN('bu','bg') THEN
  PERFORM app.reward_access_project(t,p_cycle,ARRAY(SELECT u.id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle
   AND u.kind='annual' AND u.deleted_at IS NULL AND CASE WHEN p_seat='bg' THEN u.business_unit_id=p_scope ELSE u.company_id=p_scope END));
  -- b47378d2: an open review that had a Company CEO / BU CEO keeps one ("Add a replacement first"), as scope grants do.
  SELECT h INTO lost FROM unnest(held) h WHERE NOT EXISTS(SELECT 1 FROM public.reward_member m WHERE m.unit_id=h AND m.tenant_id=t AND m.role=p_seat
   AND app.reward_member_eligible_internal(m.id)) LIMIT 1;
  IF lost IS NOT NULL THEN RAISE EXCEPTION 'last-holder: %',p_seat USING ERRCODE='23514'; END IF;
 END IF;
 RETURN jsonb_build_object('changed',changed>0,'label',label,'companies',to_jsonb(companies),'before',before_name,'after',after_name);
END $$;
--> statement-breakpoint
-- 6. The page's readiness facts: 8170 body with the marked 27025296 changes.
CREATE OR REPLACE FUNCTION app.reward_org_readiness_facts(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 -- 3ce28eef: over the year's listed companies; the review (when there is one) is the list's year review.
 WITH t AS (SELECT app.current_tenant_id() AS id),
 cy AS (SELECT c.year FROM t JOIN public.reward_cycle c ON c.tenant_id=t.id AND c.id=p_cycle),
 l AS MATERIALIZED (SELECT x.* FROM cy CROSS JOIN LATERAL app.reward_year_companies(cy.year,app.reward_review_plan_day(cy.year,NULL)) x WHERE app.reward_org_listed(x.left_out)),
 u AS MATERIALIZED (SELECT u.id,u.company_id,u.business_unit_id,u.policy FROM t JOIN l ON true JOIN public.reward_unit u ON u.tenant_id=t.id AND u.id=l.unit_id),
 seat AS (SELECT s.seat,s.scope_id,e.person_id FROM t JOIN public.reward_org_seat s ON s.tenant_id=t.id AND s.cycle_id=p_cycle
   JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t.id),
 m AS (SELECT mm.unit_id,mm.role,au.person_id FROM t JOIN public.reward_member mm ON mm.tenant_id=t.id JOIN u ON u.id=mm.unit_id
   JOIN public.app_user au ON au.id=mm.user_id AND au.tenant_id=t.id AND au.archived_at IS NULL
   WHERE mm.role IN('bu','bg','pbp') AND mm.valid_from<=p_today AND (mm.valid_to IS NULL OR mm.valid_to>=p_today)),
 named AS (SELECT l.company_id,l.unit_id AS id,
   (SELECT s.person_id FROM seat s WHERE s.seat='bu' AND s.scope_id=l.company_id) AS bu,
   (SELECT s.person_id FROM seat s WHERE s.seat='bg' AND s.scope_id=l.business_unit_id) AS bg,
   -- 27025296: the PBP column is gone; PBPs are given their companies in Access › Users (reward_scope_grant, 8100).
   (SELECT au.person_id FROM public.reward_scope_grant g JOIN public.app_user au ON au.id=g.user_id AND au.tenant_id=g.tenant_id AND au.archived_at IS NULL
     WHERE g.tenant_id=(SELECT id FROM t) AND g.cycle_id=p_cycle AND g.role='pbp' AND g.status='active' AND g.valid_from<=p_today AND (g.valid_to IS NULL OR g.valid_to>=p_today)
      AND (g.whole_group OR l.company_id=ANY(g.company_ids) OR l.business_unit_id=ANY(g.business_unit_ids)) ORDER BY au.person_id LIMIT 1) AS pbp FROM l)
 SELECT jsonb_build_object(
  'o01',CASE WHEN NOT EXISTS(SELECT 1 FROM l WHERE l.structure_status IS DISTINCT FROM 'legacy') THEN NULL
   ELSE (SELECT count(*) FROM l WHERE l.structure_status IS DISTINCT FROM 'ready' OR (l.unit_id IS NOT NULL AND l.structure_business_unit_id IS DISTINCT FROM l.unit_business_unit_id)) END,
  'o02',(SELECT count(*) FROM named n WHERE n.bu IS NULL OR n.bg IS NULL OR n.pbp IS NULL
   OR (n.id IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='bu' AND m.person_id=n.bu)
   OR NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='bg' AND m.person_id=n.bg)
   OR NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='pbp' AND m.person_id=n.pbp)))),
  'e02',(SELECT count(*) FROM u LEFT JOIN public.reward_cycle_setting cs ON cs.tenant_id=(SELECT id FROM t) AND cs.cycle_id=p_cycle
   WHERE NOT coalesce(u.policy->>'blockedFrom'<=u.policy->>'blockedTo'
    AND coalesce(u.policy->>'performanceYearFrom',(u.policy->>'year')||'-01-01')<=coalesce(u.policy->>'performanceYearTo',(u.policy->>'year')||'-12-31')
    AND coalesce(cs.settings->>'offcycleBlockedFrom'<=cs.settings->>'offcycleBlockedTo',true),false)))
$$;
--> statement-breakpoint
-- 7. Per-company readiness facts: 8190 body (with 8510's voided filters) with the marked 27025296 changes (every listed company; PBP from Access).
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
   WHERE p_units IS NULL AND app.reward_org_listed(l.left_out) AND NOT EXISTS(SELECT 1 FROM u WHERE u.company_id=l.company_id) ORDER BY l.company_id),
 cand AS (SELECT m.user_id FROM public.reward_member m JOIN u ON u.id=m.unit_id AND m.tenant_id=u.t
   UNION SELECT gg.user_id FROM cy JOIN public.reward_group_role_grant gg ON gg.tenant_id=cy.tenant_id AND gg.active
   UNION SELECT sg.user_id FROM cy JOIN public.reward_setup_grant sg ON sg.tenant_id=cy.tenant_id AND sg.active),
 actu AS (SELECT cand.user_id FROM cand CROSS JOIN cy JOIN public.app_user au ON au.id=cand.user_id AND au.tenant_id=cy.tenant_id
   WHERE au.archived_at IS NULL AND au.person_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=cy.tenant_id AND e.person_id=au.person_id
    AND e.voided_at IS NULL AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))),
 seat AS (SELECT DISTINCT m.unit_id,m.role::text AS role FROM public.reward_member m JOIN u ON u.id=m.unit_id AND m.tenant_id=u.t JOIN actu ON actu.user_id=m.user_id
   WHERE m.valid_from<=p_today AND (m.valid_to IS NULL OR m.valid_to>=p_today)),
 -- c0d8f827: Organisation & route's named people of the cycle (held by an active employment), for companies without a review.
 os AS (SELECT DISTINCT s.seat,s.scope_id FROM cy JOIN public.reward_org_seat s ON s.tenant_id=cy.tenant_id AND s.cycle_id=cy.id
   JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=cy.tenant_id
   WHERE EXISTS(SELECT 1 FROM nr) AND e.voided_at IS NULL AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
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
  -- 27025296: a PBP is given the company in Access › Users (an active scope grant of the cycle), not named on Organisation & route.
  EXISTS(SELECT 1 FROM cy JOIN public.reward_scope_grant g ON g.tenant_id=cy.tenant_id AND g.cycle_id=cy.id JOIN public.app_user au ON au.id=g.user_id AND au.tenant_id=g.tenant_id AND au.archived_at IS NULL
   WHERE g.role='pbp' AND g.status='active' AND g.valid_from<=p_today AND (g.valid_to IS NULL OR g.valid_to>=p_today)
    AND (g.whole_group OR nr.company_id=ANY(g.company_ids) OR nr.business_unit_id=ANY(g.business_unit_ids))),
  NULL::text[],NULL::integer,NULL::boolean
 FROM nr LEFT JOIN pat ON pat.company_id=nr.company_id LEFT JOIN plan ON plan.company_id=nr.company_id
$$;
--> statement-breakpoint
-- 8. Cycle readiness: 8590 body (8410, 8510's voided filter, the 6035dd7a branch headcount) with the marked 27025296 facts (PPCH companies, and those missing the YER Branch upload or
--    branch rating rows).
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
   WHERE au.archived_at IS NULL AND au.person_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t AND e.person_id=au.person_id AND e.voided_at IS NULL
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
 -- 27025296: companies set to the PPCH structure on Organisation & route this year.
 bsx AS (SELECT b.company_id FROM cy JOIN public.reward_company_bonus_structure b ON b.tenant_id=t AND b.year=cy.year AND b.structure='branch' JOIN co ON co.company_id=b.company_id),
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
 -- 6035dd7a: the year's people with their resolved YER Branch (Data Centre, else the employee record), as at the cycle
 -- day (31 December of the year at the latest); M05 counts a branch's people from it (one grouped read).
 bp AS MATERIALIZED (SELECT x.* FROM cy CROSS JOIN LATERAL app.reward_branch_people(cy.year,least(p_today,make_date(cy.year,12,31))) x),
 hc AS (SELECT bp.branch_id,count(*) AS n FROM bp WHERE bp.branch_id IS NOT NULL AND NOT bp.cross_company GROUP BY bp.branch_id),
 rated AS (SELECT br.id,br.rating,coalesce(hc.n,0) AS headcount
   FROM cy JOIN public.reward_branch_rating br ON br.tenant_id=t AND br.reward_year=cy.year AND br.archived_at IS NULL LEFT JOIN hc ON hc.branch_id=br.id)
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
   'd05',(SELECT count(DISTINCT elig.employment_id) FROM elig LEFT JOIN yer ON yer.employment_id=elig.employment_id LEFT JOIN bp ON bp.employment_id=elig.employment_id
     WHERE elig.policy->>'bonusStructure'='branch' AND (coalesce(yer.branch_id,bp.branch_id) IS NULL OR yer.segment IS NULL)),
   'd05Total',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch'),
   'branchCompanies',(SELECT count(*) FROM (SELECT u.company_id FROM u WHERE u.policy->>'bonusStructure'='branch' UNION SELECT bsx.company_id FROM bsx) z),
   -- 27025296: a PPCH company needs its YER Branch upload and branch rating rows for the year.
   'ppch',(SELECT count(*) FROM bsx),
   'ppchMissing',(SELECT count(*) FROM bsx WHERE NOT EXISTS(SELECT 1 FROM cy JOIN public.reward_branch_rating br ON br.tenant_id=t AND br.reward_year=cy.year AND br.company_id=bsx.company_id AND br.archived_at IS NULL AND br.rating IS NOT NULL)
     OR NOT EXISTS(SELECT 1 FROM cy JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.reward_year=cy.year JOIN public.employment e ON e.id=y.employment_id AND e.tenant_id=t AND e.voided_at IS NULL AND e.company_id=bsx.company_id)),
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
-- 9. The Matrices branch read: 8590 body (two arguments; 8590's one-argument read still answers with it) with the marked
--    27025296 changes.
CREATE OR REPLACE FUNCTION app.reward_branch_ratings(p_year integer,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); final_on date; ref date;
BEGIN
 IF t IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR p_today IS NULL OR NOT coalesce(app.reward_branch_rating_viewer(),false) THEN RETURN NULL; END IF;
 final_on:=make_date(p_year,12,31); ref:=least(p_today,final_on);
 RETURN (WITH hp AS MATERIALIZED (SELECT * FROM app.reward_branch_eligibility(p_year,ref)),
  -- 6035dd7a: per branch, the people of its own company whose YER Branch it is.
  hc AS (SELECT hp.branch_id,count(*)::integer AS headcount,count(*) FILTER (WHERE hp.eligible)::integer AS eligible
   FROM hp WHERE hp.branch_id IS NOT NULL AND NOT hp.cross_company GROUP BY hp.branch_id),
  rvco AS (SELECT DISTINCT u.company_id FROM public.reward_unit u WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch'),
  rows AS (SELECT br.*,c.legal_name AS company,o.value AS label_value,o.label AS label_name,sp.full_name AS supplied_name,
    CASE WHEN br.archived_at IS NULL THEN coalesce(hc.headcount,0) ELSE 0 END AS headcount,
    CASE WHEN br.archived_at IS NULL AND br.company_id IN (SELECT rvco.company_id FROM rvco) THEN coalesce(hc.eligible,0) END AS bonus_eligible
   FROM public.reward_branch_rating br JOIN public.company c ON c.id=br.company_id AND c.tenant_id=t
   LEFT JOIN public.profile_option o ON o.id=br.system_label_id AND o.tenant_id=t LEFT JOIN public.person sp ON sp.id=br.supplied_by_person_id AND sp.tenant_id=t
   LEFT JOIN hc ON hc.branch_id=br.id
   WHERE br.tenant_id=t AND br.reward_year=p_year ORDER BY br.archived_at IS NOT NULL,lower(br.code),br.id LIMIT 2000),
  used AS (SELECT DISTINCT y.branch_rating_id FROM public.reward_yer_branch y JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t
   WHERE y.tenant_id=t AND y.reward_year=p_year AND br.archived_at IS NOT NULL)
 SELECT jsonb_build_object('year',p_year,'canManage',coalesce(app.reward_merit_matrix_manage(),false),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'companyId',r.company_id,'company',r.company,
    'systemLabelId',r.system_label_id,'systemLabel',r.label_value,'rating',r.rating,'suppliedByPersonId',r.supplied_by_person_id,'suppliedByName',r.supplied_name,
    'suppliedOn',r.supplied_on,'note',r.note,'archived',r.archived_at IS NOT NULL,'revision',r.revision,'headcount',r.headcount,'bonusEligible',r.bonus_eligible)),'[]'::jsonb) FROM rows r),
  'checks',jsonb_build_object(
   'unrated',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.rating IS NULL),
   'unratedWithStaff',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.rating IS NULL AND r.headcount>0),
   'missing',(SELECT count(*) FROM used),
   'empty',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.headcount=0)),
  -- 6035dd7a: the count and its reconciliation (branch headcount + untagged = every active person of the branch-factor
  -- companies; a Data Centre value naming another company's branch is counted on neither side, so the two differ).
  'count',jsonb_build_object('refDate',ref,'finalOn',final_on,'provisional',p_today<final_on,
   'total',(SELECT count(*) FROM hp),'untagged',(SELECT count(*) FROM hp WHERE hp.branch_id IS NULL),
   'crossCompany',(SELECT count(*) FROM hp WHERE hp.branch_id IS NOT NULL AND hp.cross_company),
   'tagged',(SELECT coalesce(sum(hc.headcount),0) FROM hc),
   'fromRecord',(SELECT count(*) FROM hp WHERE hp.source='employee_record'),
   'companies',(SELECT count(DISTINCT hp.company_id) FROM hp)),
  'labels',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'value',o.value,'label',o.label) ORDER BY o.sort_order,o.label,o.id),'[]'::jsonb)
   FROM (SELECT * FROM public.profile_option o WHERE o.tenant_id=t AND o.category='branch' AND o.is_active ORDER BY o.sort_order,o.label,o.id LIMIT 500) o),
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name,'branchFactor',c.id IN(SELECT rvco.company_id FROM rvco)
     -- 27025296: or set to PPCH on Organisation & route.
     OR c.id IN(SELECT b.company_id FROM public.reward_company_bonus_structure b WHERE b.tenant_id=t AND b.year=p_year AND b.structure='branch')) ORDER BY c.legal_name,c.id),'[]'::jsonb)
   FROM public.company c WHERE c.tenant_id=t AND c.archived_at IS NULL),
  -- 27025296: the year's PBPs are those given companies in Access › Users (no PBP is named on Organisation & route).
  'pbps',(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('personId',p.id,'name',p.full_name)),'[]'::jsonb) FROM public.reward_scope_grant g
   JOIN public.reward_cycle cy ON cy.id=g.cycle_id AND cy.tenant_id=t AND cy.year=p_year JOIN public.app_user au ON au.id=g.user_id AND au.tenant_id=t AND au.archived_at IS NULL
   JOIN public.person p ON p.id=au.person_id AND p.tenant_id=t WHERE g.tenant_id=t AND g.role='pbp' AND g.status='active'),
  'previous',jsonb_build_object('year',p_year-1,
   'branches',(SELECT count(*) FROM public.reward_branch_rating x WHERE x.tenant_id=t AND x.reward_year=p_year-1 AND x.archived_at IS NULL),
   'reviewBranches',(SELECT count(DISTINCT (u.company_id,lower(btrim(e.facts->>'branch')))) FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=t
     WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'year'=(p_year-1)::text AND u.policy->>'bonusStructure'='branch'
      AND btrim(coalesce(e.facts->>'branch',''))<>''))));
END $$;
--> statement-breakpoint
-- 10. Creating a planned review: 8430 body (8170 with the 6ea6a6fc cancelled-review takeover; 8490's voided filters) with one marked 27025296 check.
CREATE OR REPLACE FUNCTION app.reward_config_create_planned_unit(wanted_version uuid,wanted_company uuid,wanted_business_unit uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();p reward_plan_setup%ROWTYPE;b jsonb;s jsonb;v jsonb;pat reward_pat_version%ROWTYPE;policy jsonb;cycle uuid;existing_cycle_name text;unit uuid:=gen_random_uuid();source jsonb;row record;overlap boolean;pending_names text;company_tags jsonb;plan_year integer;seated boolean;
BEGIN
 -- The same lock order as setupTenant and the installed 4100 entry point, ahead of the plan and company locks.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('access-configuration:'||t::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':plans',2203));
 -- 9f987772: Group Rewards (set-up authority) or CTRO and HR Admin, as the configuration editor of the company with Full
 -- on the plan page (app.reward_config_page_allowed). 'seated' keeps its 7710 meaning for the lease and the own-pay rule;
 -- since 5785648f nobody is seated on the review.
 seated:=coalesce(app.reward_setup_allowed(wanted_company,'manage'),false);
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) OR NOT(seated OR coalesce(app.reward_config_page_allowed(wanted_company,'plans.manage','manage'),false)) THEN RAISE EXCEPTION 'Group Rewards plan creation authority required' USING ERRCODE='42501';END IF;
 -- 5620: the company-year key's plan year is read here, by this function under its own row security, and a plan it
 -- cannot see is refused before that lock (5580/5600 hashed a NULL year, so no lock was taken at all).
 SELECT year INTO plan_year FROM reward_plan_setup WHERE tenant_id=t AND version_id=wanted_version AND state='approved';
 IF plan_year IS NULL THEN RAISE EXCEPTION 'Current approved plan and available legal employer required';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':company-year:'||wanted_company::text||':'||plan_year::text,2203));
 -- The annual-admission guard (app.reward_policy_binding_guard) admits this owner writer only inside this call.
 PERFORM set_config('app.reward_config_creating',txid_current()::text,true);
 SELECT * INTO p FROM reward_plan_setup WHERE tenant_id=t AND version_id=wanted_version AND state='approved';
 IF p.version_id IS NULL OR p.year IS DISTINCT FROM plan_year OR NOT app.reward_config_company_eligible(wanted_company,p.year) OR p.snapshot_date>timezone('Asia/Kuala_Lumpur',now())::date THEN RAISE EXCEPTION 'Current approved plan and available legal employer required';END IF;
 -- 5785648f: Group Rewards is a whole-group role. Every review, whoever creates it, is finished and routed by Group Rewards
 -- reaching it through an active, eligible whole-group grant (app.reward_roles, 2250), so one must exist before any creation.
 IF NOT app.reward_config_group_rewards_reachable() THEN RAISE EXCEPTION 'No Group Rewards person can reach this review' USING ERRCODE='42501';END IF;
 -- The creation lease: this transaction, this actor, this company and plan group. The owner policies on
 -- reward_setup_cycle and reward_company_year_review and the completion definers admit only what it names.
 IF EXISTS(SELECT 1 FROM app.reward_config_creation_lease WHERE tenant_id=t AND xact_id=txid_current()) THEN RAISE EXCEPTION 'Finish the review being created first';END IF;
 INSERT INTO app.reward_config_creation_lease(tenant_id,xact_id,actor_id,company_id,group_id,unit_id,seated) VALUES(t,txid_current(),actor,wanted_company,p.group_id,unit,seated);
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':pat:'||wanted_company::text||':'||p.year::text,2203));
 company_tags:=app.reward_config_company_structure(wanted_company,p.snapshot_date);IF company_tags->>'status' IS DISTINCT FROM 'ready' OR nullif(company_tags->>'businessUnitId','')::uuid IS DISTINCT FROM wanted_business_unit THEN RAISE EXCEPTION 'Confirmed dated company Business unit required at the approved plan snapshot' USING ERRCODE='22023';END IF;
 SELECT value INTO b FROM jsonb_array_elements(p.bindings) WHERE value->>'companyId'=wanted_company::text AND value->>'businessUnitId'=wanted_business_unit::text;
 IF b IS NULL OR NOT EXISTS(SELECT 1 FROM reward_plan_company c WHERE c.tenant_id=t AND c.company_id=wanted_company AND c.year=p.year AND c.plan_version_id=wanted_version) THEN RAISE EXCEPTION 'Company is not assigned to this approved plan';END IF;
 -- 6ea6a6fc: a cancelled review (status withdrawn) no longer holds the company's year; every other status still does.
 IF EXISTS(SELECT 1 FROM reward_unit u JOIN reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id WHERE u.tenant_id=t AND u.company_id=wanted_company AND c.year=p.year AND u.kind='annual' AND u.deleted_at IS NULL AND u.status<>'withdrawn') OR EXISTS(SELECT 1 FROM reward_company_year_review r WHERE r.tenant_id=t AND r.company_id=wanted_company AND r.year=p.year AND NOT EXISTS(SELECT 1 FROM reward_unit x WHERE x.id=r.unit_id AND x.tenant_id=r.tenant_id AND x.status='withdrawn' AND x.deleted_at IS NULL)) THEN RAISE EXCEPTION 'Company already has a review for this reward year';END IF;
 SELECT rv.data INTO s FROM reward_library_version rv JOIN reward_library l ON l.id=rv.library_id AND l.tenant_id=rv.tenant_id WHERE rv.id=(b->>'salaryVersionId')::uuid AND rv.tenant_id=t AND rv.state='confirmed' AND l.kind='salary' AND l.year=p.year;
 SELECT rv.data INTO v FROM reward_library_version rv JOIN reward_library l ON l.id=rv.library_id AND l.tenant_id=rv.tenant_id WHERE rv.id=(b->>'bonusVersionId')::uuid AND rv.tenant_id=t AND rv.state='confirmed' AND l.kind='bonus' AND l.year=p.year;
 SELECT * INTO pat FROM reward_pat_version WHERE tenant_id=t AND company_id=wanted_company AND year=p.year AND state='confirmed' ORDER BY revision DESC LIMIT 1;
 IF s IS NULL OR v IS NULL OR pat.id IS NULL OR(pat.inputs->>'targetCents')::bigint<=0 OR coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NULL THEN RAISE EXCEPTION 'Confirmed libraries and PAT are required';END IF;
 -- 27025296: the review is priced on the structure Organisation & route records for the company (when recorded).
 IF EXISTS(SELECT 1 FROM public.reward_company_bonus_structure bs WHERE bs.tenant_id=t AND bs.year=p.year AND bs.company_id=wanted_company
  AND (bs.structure='branch') IS DISTINCT FROM coalesce(v->>'type'='branch',false)) THEN
  RAISE EXCEPTION 'The company''s bonus structure on Organisation & route does not match the plan''s bonus library' USING ERRCODE='22023';END IF;
 source:=app.reward_config_policy_source(wanted_version);policy:=source->'policy';
 policy:=app.reward_config_planned_policy_snapshot(policy,s,v,pat.inputs);
 -- 3ce28eef: every review of the year joins the year's cycle (app.reward_year_cycle_ensure: found or started under the
 -- year lock); the plan group's link is still recorded for its first review. The cycle name is the year's.
 cycle:=app.reward_year_cycle_ensure(p.year,actor,p.cycle_name);
 IF NOT EXISTS(SELECT 1 FROM reward_setup_cycle link WHERE link.tenant_id=t AND link.group_id=p.group_id AND link.year=p.year) THEN INSERT INTO reward_setup_cycle VALUES(t,p.group_id,p.year,wanted_version,cycle);END IF;
 INSERT INTO reward_unit(id,tenant_id,created_by,cycle_id,company_id,business_unit_id,policy,policy_group_version_id,snapshot_date) VALUES(unit,t,actor,cycle,wanted_company,wanted_business_unit,policy,wanted_version,p.snapshot_date);
 -- 6ea6a6fc: the year row of a cancelled review is taken over by this review (the creation lease's company only,
 -- reward_config_creation_year_repoint); otherwise the row is new.
 UPDATE reward_company_year_review SET unit_id=unit,kind='planned' WHERE tenant_id=t AND company_id=wanted_company AND year=p.year;
 IF NOT FOUND THEN INSERT INTO reward_company_year_review VALUES(t,wanted_company,p.year,unit,'planned');END IF;
 INSERT INTO reward_unit_setup(unit_id,tenant_id,plan_version_id,salary_version_id,bonus_version_id,pat_version_id) VALUES(unit,t,wanted_version,(b->>'salaryVersionId')::uuid,(b->>'bonusVersionId')::uuid,pat.id);
 -- 5785648f: no per-review Group Rewards seat for the creator (Group Rewards cannot be per-review). The creation lease
 -- admits the completion in this transaction; afterwards the creator reaches the review through their own grants.
 SELECT string_agg(coalesce(e.employee_code,e.id::text)||' · '||pe.full_name,'; ' ORDER BY e.employee_code,e.id) INTO pending_names FROM employment e JOIN person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.voided_at IS NULL AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND coalesce(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status','pending') NOT IN('legacy','ready');
 IF pending_names IS NOT NULL THEN RAISE EXCEPTION 'Group structure tagging is pending: %',pending_names;END IF;
 SELECT EXISTS(SELECT 1 FROM employment e JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.voided_at IS NULL AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND (CASE WHEN app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status'='legacy' THEN a.business_unit_id ELSE nullif(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'businessUnitId','')::uuid END)=wanted_business_unit AND a.valid_from<=p.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>p.snapshot_date) AND a.superseded_at IS NULL GROUP BY e.id HAVING count(*)>1) INTO overlap;
 IF overlap THEN RAISE EXCEPTION 'An employee has overlapping assignments; correct Personnel before creating reviews';END IF;
 FOR row IN SELECT e.*,a.id AS assignment_id,a.position_id AS assignment_position_id,j.code AS grade_code,pe.full_name,comp.id AS compensation_id,comp.basic_salary,comp.currency AS comp_currency,comp.pay_mode,comp.valid_from AS pay_from,pr.id AS review_id,pr.overall_rating
 FROM employment e JOIN person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id
 LEFT JOIN job_grade j ON j.id=e.grade_id AND j.tenant_id=e.tenant_id
 LEFT JOIN LATERAL(SELECT * FROM compensation c WHERE c.employment_id=e.id AND c.tenant_id=e.tenant_id AND c.valid_from<=p.snapshot_date AND(c.valid_to IS NULL OR c.valid_to>p.snapshot_date) AND c.superseded_at IS NULL ORDER BY c.valid_from DESC,c.id DESC LIMIT 1)comp ON true
 LEFT JOIN LATERAL(SELECT r.id,r.overall_rating FROM performance_review r JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id WHERE r.employment_id=e.id AND r.tenant_id=e.tenant_id AND r.closed_at IS NOT NULL AND c.period_start<=make_date(p.year,12,31) AND c.period_end>=make_date(p.year,1,1) ORDER BY r.closed_at DESC,r.id DESC LIMIT 1)pr ON true
 WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.voided_at IS NULL AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND (CASE WHEN app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status'='legacy' THEN a.business_unit_id ELSE nullif(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'businessUnitId','')::uuid END)=wanted_business_unit AND a.valid_from<=p.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>p.snapshot_date) AND a.superseded_at IS NULL
 LOOP
 INSERT INTO reward_entry(tenant_id,unit_id,employment_id,source,facts,recommendation) VALUES(t,unit,row.id,jsonb_build_object('employmentId',row.id,'assignmentId',row.assignment_id,'positionId',row.assignment_position_id,'personId',row.person_id,'compensationId',row.compensation_id,'employeeCode',coalesce(row.employee_code,row.id::text),'name',row.full_name,'grade',regexp_replace(coalesce(row.grade_code,''),'^JG[[:space:]]*','','i'),'gradeId',row.grade_id,'basicCents',coalesce(round(row.basic_salary*100),0),'currency',coalesce(row.comp_currency,'MYR'),'payMode',coalesce(row.pay_mode,'monthly'),'hiredOn',row.hired_on,'confirmedOn',row.confirmation_date,'notice',(row.tender_resignation_date IS NOT NULL AND row.tender_resignation_date<=p.snapshot_date) OR(row.resignation_date IS NOT NULL AND row.resignation_date<=p.snapshot_date),'lastPayChange',CASE WHEN row.pay_from>row.hired_on THEN row.pay_from ELSE NULL END,'confirmationPayChange',coalesce(row.pay_from=row.confirmation_date AND row.pay_from>row.hired_on,false),'performanceReviewId',row.review_id,'performanceRating',row.overall_rating,'architecture',app.reward_config_architecture_for_source(unit,row.id,row.assignment_position_id,p.snapshot_date),'payChanges',coalesce((SELECT jsonb_agg(jsonb_build_object('on',x.valid_from,'basicCents',round(x.basic_salary*100),'kind',app.reward_config_snapshot_pay_change_kind(x.id)) ORDER BY x.valid_from,x.id) FROM(SELECT c.*,lag(c.basic_salary)over(ORDER BY c.valid_from,c.id) AS prior_basic FROM compensation c WHERE c.employment_id=row.id AND c.tenant_id=t AND c.superseded_at IS NULL)x WHERE x.prior_basic IS NOT NULL AND x.basic_salary<>x.prior_basic AND x.valid_from>row.hired_on AND x.valid_from BETWEEN make_date(p.year,1,1) AND make_date(p.year+1,12,31)),'[]'::jsonb)),
 '{"talent":null,"performance":null,"confidentiality":"standard","seniorPlan":false,"erCase":false,"pipCase":false,"erDecision":"pending","pipDecision":"pending","caseReason":"","segment":"","branch":"","reviewed":false}'::jsonb,
 '{"meritBp":null,"promotionGrade":null,"promotionBp":null,"specialBp":null,"multiplierBp":null,"bonusCents":null,"lumpCents":null,"reason":"","currentRoleSummary":"","proposedRoleSummary":""}'::jsonb);
 END LOOP;
 -- 9f987772: a creator without a seat never creates the review that covers their own pay. The check is on the PERSON,
 -- so another login of the same person is refused too; the RAISE rolls back the whole company transaction.
 IF NOT seated AND EXISTS(SELECT 1 FROM reward_entry en JOIN employment e ON e.id=en.employment_id AND e.tenant_id=en.tenant_id
  JOIN app_user a ON a.person_id=e.person_id AND a.tenant_id=e.tenant_id WHERE en.unit_id=unit AND en.tenant_id=t AND a.id=actor) THEN
  RAISE EXCEPTION 'Includes your own pay - another administrator must create this review' USING ERRCODE='42501';
 END IF;
 INSERT INTO domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload) VALUES(t,'reward-unit',unit,'reward-unit.approved-plan-admitted','user',actor,jsonb_build_object('creatorSeated',seated,'planVersionId',wanted_version,'salaryVersionId',b->>'salaryVersionId','bonusVersionId',b->>'bonusVersionId','patVersionId',pat.id));
 PERFORM set_config('app.reward_config_creating','',true);
 RETURN unit;
END $$;
--> statement-breakpoint
-- 11. Company deletion: 8170 body; 27025296: the company's bonus structure rows go with it.
CREATE OR REPLACE FUNCTION app.reward_org_delete_company(p_company uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE removed integer:=0; n integer;
BEGIN
 IF p_company IS NULL OR app.current_tenant_id() IS NULL OR NOT app.is_admin_for(p_company) THEN
  RAISE EXCEPTION 'Deleting a company''s Rewards organisation records needs its administrator' USING ERRCODE='42501';
 END IF;
 DELETE FROM public.reward_org_change WHERE tenant_id=app.current_tenant_id() AND company_id=p_company;
 GET DIAGNOSTICS n=ROW_COUNT; removed:=removed+n;
 DELETE FROM public.reward_org_seen WHERE tenant_id=app.current_tenant_id() AND company_id=p_company;
 GET DIAGNOSTICS n=ROW_COUNT; removed:=removed+n;
 -- 27025296
 DELETE FROM public.reward_company_bonus_structure WHERE tenant_id=app.current_tenant_id() AND company_id=p_company;
 GET DIAGNOSTICS n=ROW_COUNT; removed:=removed+n;
 RETURN removed;
END $$;
--> statement-breakpoint
-- 12. The Companies grid's one save (27025296): Company CEO and BU CEO seats and bonus structures for the year's cycle,
--     set-wise over at most 500 cells in one transaction (PAT goes through the PAT Inputs owner in the caller's same
--     transaction). Authority: Group Rewards configuration, not viewing as someone else (app.reward_org_edit_allowed).
--     Serialised per cycle (the cycle row lock). A stale cell (seat revision or structure revision) refuses the whole
--     save ('changed'). A seat names an active, not voided employment of the tenant (never the editor's own person), for a listed
--     company (Company CEO) or a Business Unit of a listed company (BU CEO); Reward Desk access is projected once for the
--     cycle's open reviews of the changed scopes, and an open review that had a Company CEO / BU CEO keeps one. A
--     structure is refused when the company already has a live review priced on a different structure (its bound bonus
--     library decides; change that on Review Plans). Returns the change lines (old and new values) and the companies.
CREATE FUNCTION app.reward_org_grid_save(p_cycle uuid,p_changes jsonb,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); cycle_year integer; seats jsonb; structs jsonb; lst jsonb;
 units uuid[]; held jsonb; lost text; seat_lines jsonb; struct_lines jsonb; seat_n integer:=0; struct_n integer:=0; companies uuid[];
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 seats:=coalesce(p_changes->'seats','[]'::jsonb); structs:=coalesce(p_changes->'structures','[]'::jsonb);
 IF p_today IS NULL OR jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR jsonb_typeof(seats)<>'array' OR jsonb_typeof(structs)<>'array'
  OR jsonb_array_length(seats)+jsonb_array_length(structs)>500 THEN RAISE EXCEPTION 'invalid-grid' USING ERRCODE='22023'; END IF;
 SELECT c.year INTO cycle_year FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 IF p_cycle IS DISTINCT FROM app.reward_year_cycle_of(cycle_year) THEN RAISE EXCEPTION 'invalid-grid' USING ERRCODE='22023'; END IF;
 -- The year's listed companies, read once.
 SELECT coalesce(jsonb_agg(jsonb_build_object('c',l.company_id,'cn',l.company_name,'b',l.business_unit_id,'bn',l.business_unit_name)),'[]'::jsonb) INTO lst
 FROM app.reward_year_companies(cycle_year,app.reward_review_plan_day(cycle_year,NULL)) l WHERE app.reward_org_listed(l.left_out);
 -- Seats: shape, scope, duplicates, revision, person.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(seats) x WHERE jsonb_typeof(x)<>'object' OR coalesce(x->>'seat','') NOT IN('bu','bg') OR coalesce(x->>'scopeId','')!~'^[0-9a-fA-F-]{36}$'
   OR (x->>'employmentId' IS NOT NULL AND x->>'employmentId'!~'^[0-9a-fA-F-]{36}$'))
  OR (SELECT count(DISTINCT (x->>'seat',x->>'scopeId')) FROM jsonb_array_elements(seats) x)<>jsonb_array_length(seats) THEN RAISE EXCEPTION 'invalid-grid' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(seats) x WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(lst) l
   WHERE CASE WHEN x->>'seat'='bg' THEN l->>'b'=x->>'scopeId' ELSE l->>'c'=x->>'scopeId' END)) THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(seats) x LEFT JOIN public.reward_org_seat s ON s.tenant_id=t AND s.cycle_id=p_cycle AND s.seat=x->>'seat' AND s.scope_id=(x->>'scopeId')::uuid
   WHERE coalesce((extract(epoch FROM s.updated_at)*1000000)::bigint::text,'') IS DISTINCT FROM coalesce(x->>'expected','')) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(seats) x WHERE x->>'employmentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.employment e
   WHERE e.id=(x->>'employmentId')::uuid AND e.tenant_id=t AND e.voided_at IS NULL AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))) THEN
  RAISE EXCEPTION 'inactive-employee' USING ERRCODE='22023'; END IF;
 -- b47378d2: a named Company CEO or BU CEO becomes that person's Reward Desk access, so nobody names themselves.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(seats) x JOIN public.employment e ON e.id=(x->>'employmentId')::uuid AND e.tenant_id=t
   JOIN public.app_user a ON a.person_id=e.person_id AND a.tenant_id=t WHERE a.id=actor) THEN RAISE EXCEPTION 'self-seat' USING ERRCODE='22023'; END IF;
 -- Structures: shape, listed company, duplicates, revision, the live review's own structure.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(structs) x WHERE jsonb_typeof(x)<>'object' OR coalesce(x->>'structure','') NOT IN('standard','branch')
   OR coalesce(x->>'companyId','')!~'^[0-9a-fA-F-]{36}$' OR coalesce(x->>'expectedRevision','')!~'^\d{1,9}$')
  OR (SELECT count(DISTINCT x->>'companyId') FROM jsonb_array_elements(structs) x)<>jsonb_array_length(structs) THEN RAISE EXCEPTION 'invalid-grid' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(structs) x WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(lst) l WHERE l->>'c'=x->>'companyId')) THEN
  RAISE EXCEPTION 'invalid-company' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(structs) x LEFT JOIN public.reward_company_bonus_structure b ON b.tenant_id=t AND b.year=cycle_year AND b.company_id=(x->>'companyId')::uuid
   WHERE coalesce(b.revision,0)<>(x->>'expectedRevision')::integer) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(structs) x JOIN public.reward_unit u ON u.tenant_id=t AND u.company_id=(x->>'companyId')::uuid AND u.kind='annual' AND u.deleted_at IS NULL
   AND u.status NOT IN('withdrawn','rejected') JOIN public.reward_cycle c ON c.tenant_id=t AND c.id=u.cycle_id AND c.year=cycle_year
   WHERE coalesce(u.policy->>'bonusStructure','standard')<>x->>'structure') THEN RAISE EXCEPTION 'structure-library' USING ERRCODE='22023'; END IF;
 -- The seat changes that differ from today's seats, with names for the change log.
 WITH x AS (SELECT x->>'seat' AS seat,(x->>'scopeId')::uuid AS scope,(x->>'employmentId')::uuid AS emp FROM jsonb_array_elements(seats) x),
 d AS (SELECT x.*,s.employment_id AS before_emp FROM x LEFT JOIN public.reward_org_seat s ON s.tenant_id=t AND s.cycle_id=p_cycle AND s.seat=x.seat AND s.scope_id=x.scope
   WHERE s.employment_id IS DISTINCT FROM x.emp)
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',d.seat||':'||d.scope,'seat',d.seat,'scope',d.scope,'emp',d.emp,
   'label',CASE WHEN d.seat='bg' THEN 'BU CEO · '||coalesce(bu.name,'') ELSE 'Company CEO · '||coalesce(co.legal_name,'') END,
   'before',pb.full_name,'after',pa.full_name) ORDER BY d.seat,d.scope),'[]'::jsonb) INTO seat_lines
 FROM d LEFT JOIN public.business_unit bu ON d.seat='bg' AND bu.id=d.scope AND bu.tenant_id=t LEFT JOIN public.company co ON d.seat='bu' AND co.id=d.scope AND co.tenant_id=t
  LEFT JOIN public.employment eb ON eb.id=d.before_emp AND eb.tenant_id=t LEFT JOIN public.person pb ON pb.id=eb.person_id AND pb.tenant_id=t
  LEFT JOIN public.employment ea ON ea.id=d.emp AND ea.tenant_id=t LEFT JOIN public.person pa ON pa.id=ea.person_id AND pa.tenant_id=t;
 seat_n:=jsonb_array_length(seat_lines);
 IF seat_n>0 THEN
  -- b47378d2: the open reviews of the changed scopes that hold an eligible person in that role before the change.
  units:=ARRAY(SELECT u.id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
   AND u.status IN('draft','bg','gr','ctro','ec') AND EXISTS(SELECT 1 FROM jsonb_array_elements(seat_lines) z
    WHERE CASE WHEN z->>'seat'='bg' THEN u.business_unit_id=(z->>'scope')::uuid ELSE u.company_id=(z->>'scope')::uuid END));
  SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('unit',m.unit_id,'role',m.role)),'[]'::jsonb) INTO held FROM public.reward_member m
  WHERE m.tenant_id=t AND m.unit_id=ANY(units) AND m.role IN('bu','bg') AND app.reward_member_eligible_internal(m.id)
   AND EXISTS(SELECT 1 FROM public.reward_unit u JOIN jsonb_array_elements(seat_lines) z ON z->>'seat'=m.role
    AND CASE WHEN z->>'seat'='bg' THEN u.business_unit_id=(z->>'scope')::uuid ELSE u.company_id=(z->>'scope')::uuid END WHERE u.id=m.unit_id AND u.tenant_id=t);
  DELETE FROM public.reward_org_seat s USING jsonb_array_elements(seat_lines) z
  WHERE s.tenant_id=t AND s.cycle_id=p_cycle AND s.seat=z->>'seat' AND s.scope_id=(z->>'scope')::uuid AND z->>'emp' IS NULL;
  INSERT INTO public.reward_org_seat(tenant_id,cycle_id,seat,scope_id,employment_id,updated_by)
  SELECT t,p_cycle,z->>'seat',(z->>'scope')::uuid,(z->>'emp')::uuid,actor FROM jsonb_array_elements(seat_lines) z WHERE z->>'emp' IS NOT NULL
  ON CONFLICT(tenant_id,cycle_id,seat,scope_id) DO UPDATE SET employment_id=EXCLUDED.employment_id,updated_by=EXCLUDED.updated_by,updated_at=now();
  -- b47378d2: Reward Desk access of the cycle's open reviews of the changed scopes, projected once.
  PERFORM app.reward_access_project(t,p_cycle,ARRAY(SELECT u.id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(seat_lines) z WHERE CASE WHEN z->>'seat'='bg' THEN u.business_unit_id=(z->>'scope')::uuid ELSE u.company_id=(z->>'scope')::uuid END)));
  SELECT h->>'role' INTO lost FROM jsonb_array_elements(held) h WHERE NOT EXISTS(SELECT 1 FROM public.reward_member m WHERE m.tenant_id=t AND m.unit_id=(h->>'unit')::uuid
   AND m.role=h->>'role' AND app.reward_member_eligible_internal(m.id)) LIMIT 1;
  IF lost IS NOT NULL THEN RAISE EXCEPTION 'last-holder: %',lost USING ERRCODE='23514'; END IF;
 END IF;
 -- Structure changes that differ from the recorded (else Standard) structure.
 WITH x AS (SELECT (x->>'companyId')::uuid AS company,x->>'structure' AS structure FROM jsonb_array_elements(structs) x),
 d AS (SELECT x.*,coalesce(b.structure,'standard') AS before FROM x LEFT JOIN public.reward_company_bonus_structure b ON b.tenant_id=t AND b.year=cycle_year AND b.company_id=x.company
   WHERE coalesce(b.structure,'standard')<>x.structure),
 w AS (INSERT INTO public.reward_company_bonus_structure(tenant_id,year,company_id,structure,updated_by) SELECT t,cycle_year,d.company,d.structure,actor FROM d
   ON CONFLICT(tenant_id,year,company_id) DO UPDATE SET structure=EXCLUDED.structure,revision=public.reward_company_bonus_structure.revision+1,updated_by=EXCLUDED.updated_by,updated_at=now()
   RETURNING company_id)
 SELECT coalesce(jsonb_agg(jsonb_build_object('key','structure:'||d.company,'company',d.company,'label','Bonus structure · '||coalesce(co.legal_name,''),
   'before',CASE d.before WHEN 'branch' THEN 'PPCH structure' ELSE 'Standard matrix' END,'after',CASE d.structure WHEN 'branch' THEN 'PPCH structure' ELSE 'Standard matrix' END) ORDER BY co.legal_name,d.company),'[]'::jsonb)
 INTO struct_lines FROM d JOIN w ON w.company_id=d.company LEFT JOIN public.company co ON co.id=d.company AND co.tenant_id=t;
 struct_n:=jsonb_array_length(struct_lines);
 companies:=ARRAY(SELECT DISTINCT (l->>'c')::uuid FROM jsonb_array_elements(lst) l WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(seat_lines) z
   WHERE CASE WHEN z->>'seat'='bg' THEN l->>'b'=z->>'scope' ELSE l->>'c'=z->>'scope' END)
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(struct_lines) z WHERE l->>'c'=z->>'company') ORDER BY 1);
 RETURN jsonb_build_object('year',cycle_year,'seats',seat_n,'structures',struct_n,'companies',to_jsonb(companies),
  'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('key',z->>'key','label',z->>'label','before',z->>'before','after',z->>'after')),'[]'::jsonb)
   FROM (SELECT z FROM jsonb_array_elements(seat_lines) z UNION ALL SELECT z FROM jsonb_array_elements(struct_lines) z) q(z)));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_grid_save(uuid,jsonb,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_grid_save(uuid,jsonb,date) TO ai_hr_app;
