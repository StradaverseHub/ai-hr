-- Boards ae15b9d4 and 08405a0f: Reward Desk › Configuration › Organisation & route and Eligibility & dates (v42 stage 2).
-- Additive only: two new tables and new functions. No existing table, row, column, policy, function or grant changes;
-- no backfill (a cycle without settings reads its current values from the existing owners, see 3 below).
--
-- 1. Named organisation seats per reward cycle. v42's Company CEO and PBP are named per company, the BU CEO per
--    business unit ("applies to all of [business unit]"), each picked from an active employment in Employee Core. A seat
--    names a person; it never creates, links or changes a sign-in account or a Reward Desk access seat (reward_member,
--    owned by Access). scope_id is the company (bu, pbp) or the reviews' business unit (bg).
CREATE TABLE public.reward_org_seat(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 seat text NOT NULL CHECK(seat IN('bu','bg','pbp')),
 scope_id uuid NOT NULL,
 employment_id uuid NOT NULL,
 updated_by uuid NOT NULL REFERENCES public.app_user(id),
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,cycle_id,seat,scope_id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 FOREIGN KEY(employment_id,tenant_id) REFERENCES public.employment(id,tenant_id)
);
--> statement-breakpoint
CREATE INDEX reward_org_seat_employment ON public.reward_org_seat(tenant_id,employment_id);
--> statement-breakpoint
-- 2. The cycle's eligibility and date settings (one row per cycle, revisioned). The owner of the cycle-level values:
--    cut-offs, the salary increase exclusion window, the off-cycle blocked window, the performance year, the review
--    snapshot date, the PIP / ER decision date, the cycle default of the six route due dates (plus the resubmission date)
--    and the off-cycle Executive Chairman threshold grade. Per-company due dates stay owned by reward_calendar; each
--    review's applied dates stay in its policy (re-projected by app.reward_cycle_setting_save into open reviews only).
CREATE FUNCTION app.reward_cycle_setting_valid(s jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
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
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_setting_valid(jsonb) FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE public.reward_cycle_setting(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 settings jsonb NOT NULL CHECK(app.reward_cycle_setting_valid(settings) AND octet_length(settings::text)<=8192),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_by uuid NOT NULL REFERENCES public.app_user(id),
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,cycle_id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id)
);
--> statement-breakpoint
-- Row security on with no application policy and no application privilege (the 7630 pattern): ai_hr_app reaches both
-- tables only through the definers below, each of which proves the tenant and the authority. No CREATE POLICY here, so
-- no access-rule text changes.
ALTER TABLE public.reward_org_seat ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reward_cycle_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_org_seat FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
REVOKE ALL ON public.reward_cycle_setting FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 3. Authority. Viewing: whole-group Group Rewards configuration (app.reward_cycle_readiness_allowed, migration 7630) or
--    the CTRO or Executive Chairman role (app.reward_actor_holds_role: a whole-group grant, a setup grant or a seat).
--    Editing: Group Rewards configuration only, never while viewing as someone else. PAT figures are part of the view,
--    so they reach Group Rewards, CTRO and the Executive Chairman only.
CREATE FUNCTION app.reward_org_view_allowed() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND (coalesce(app.reward_cycle_readiness_allowed(),false)
  OR coalesce(app.reward_actor_holds_role('ctro'),false) OR coalesce(app.reward_actor_holds_role('ec'),false))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_view_allowed() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_view_allowed() TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.reward_org_edit_allowed() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(app.reward_cycle_readiness_allowed(),false) AND coalesce(app.reward_not_viewing_as(),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_edit_allowed() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_edit_allowed() TO ai_hr_app;
--> statement-breakpoint
-- 4. Readiness facts these settings own (for Cycle readiness; counts only, set-wise over the cycle's live annual
--    reviews, one per company). o01: companies whose review's business unit differs from Employee Core's dated Group
--    structure, or that are not in it (NULL when the tenant has no published Group structure: a manual check). o02:
--    companies without all three named people (Company CEO, BU CEO of its business unit, PBP) or whose named person does
--    not hold the matching Reward Desk seat through an active sign-in. e02: reviews whose off-cycle window or performance
--    year is missing or reversed. No authority check of its own: callers are the definers below and the readiness read.
CREATE FUNCTION app.reward_org_readiness_facts(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS (SELECT app.current_tenant_id() AS id),
 u AS (SELECT DISTINCT ON (u.company_id) u.id,u.company_id,u.business_unit_id,u.policy FROM t JOIN public.reward_unit u ON u.tenant_id=t.id
   WHERE u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   ORDER BY u.company_id,u.created_at DESC,u.id),
 core AS (SELECT u.id,u.business_unit_id,app.company_org_tags_unchecked(u.company_id,p_today) AS tags FROM u),
 seat AS (SELECT s.seat,s.scope_id,e.person_id FROM t JOIN public.reward_org_seat s ON s.tenant_id=t.id AND s.cycle_id=p_cycle
   JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t.id),
 m AS (SELECT mm.unit_id,mm.role,au.person_id FROM t JOIN public.reward_member mm ON mm.tenant_id=t.id JOIN u ON u.id=mm.unit_id
   JOIN public.app_user au ON au.id=mm.user_id AND au.tenant_id=t.id AND au.archived_at IS NULL
   WHERE mm.role IN('bu','bg','pbp') AND mm.valid_from<=p_today AND (mm.valid_to IS NULL OR mm.valid_to>=p_today)),
 named AS (SELECT u.id,
   (SELECT s.person_id FROM seat s WHERE s.seat='bu' AND s.scope_id=u.company_id) AS bu,
   (SELECT s.person_id FROM seat s WHERE s.seat='bg' AND s.scope_id=u.business_unit_id) AS bg,
   (SELECT s.person_id FROM seat s WHERE s.seat='pbp' AND s.scope_id=u.company_id) AS pbp FROM u)
 SELECT jsonb_build_object(
  'o01',CASE WHEN NOT EXISTS(SELECT 1 FROM core WHERE core.tags->>'status' IS DISTINCT FROM 'legacy') THEN NULL
   ELSE (SELECT count(*) FROM core WHERE core.tags->>'status' IS DISTINCT FROM 'ready' OR nullif(core.tags->>'businessUnitId','')::uuid IS DISTINCT FROM core.business_unit_id) END,
  'o02',(SELECT count(*) FROM named n WHERE n.bu IS NULL OR n.bg IS NULL OR n.pbp IS NULL
   OR NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='bu' AND m.person_id=n.bu)
   OR NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='bg' AND m.person_id=n.bg)
   OR NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='pbp' AND m.person_id=n.pbp)),
  'e02',(SELECT count(*) FROM u LEFT JOIN public.reward_cycle_setting cs ON cs.tenant_id=(SELECT id FROM t) AND cs.cycle_id=p_cycle
   WHERE NOT coalesce(u.policy->>'blockedFrom'<=u.policy->>'blockedTo'
    AND coalesce(u.policy->>'performanceYearFrom',(u.policy->>'year')||'-01-01')<=coalesce(u.policy->>'performanceYearTo',(u.policy->>'year')||'-12-31')
    AND coalesce(cs.settings->>'offcycleBlockedFrom'<=cs.settings->>'offcycleBlockedTo',true),false)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_readiness_facts(uuid,date) FROM PUBLIC;
--> statement-breakpoint
-- 5. The page read for both pages: one statement for the whole cycle, whatever the number of companies. NULL without
--    the view authority. The chosen cycle (p_cycle when it has an annual review, else the latest year's); its saved
--    settings and the current values derived from the existing owners for a cycle not yet saved (the earliest value
--    across companies: unit policies, snapshot dates and reward_calendar); one row per company with its review, business
--    unit, Employee Core's business unit, named seats, the Access names holding the matching seats today, bonus
--    structure (the review policy), calendar and, for Group Rewards, CTRO and the Executive Chairman only, PAT; the
--    named senior leadership plan members; and the readiness facts above. p_today is the Kuala Lumpur date from the HR
--    date owner (lib/hr-date.ts).
CREATE FUNCTION app.reward_org_route(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; cycles jsonb; result jsonb; can_edit boolean;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_org_view_allowed(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 can_edit:=coalesce(app.reward_org_edit_allowed(),false);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL,'canEdit',can_edit,'patVisible',true); END IF;
 WITH cy AS (SELECT c.id,c.name,c.year FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
 u AS (SELECT DISTINCT ON (u.company_id) u.id,u.company_id,u.business_unit_id,u.status,u.policy,u.snapshot_date FROM public.reward_unit u
   WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   ORDER BY u.company_id,u.created_at DESC,u.id),
 core AS (SELECT u.id,app.company_org_tags_unchecked(u.company_id,p_today) AS tags FROM u),
 seat AS (SELECT s.seat,s.scope_id,s.employment_id,p.full_name AS name,g.code AS grade,c.legal_name AS company,
   (e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))) AS active
   FROM public.reward_org_seat s JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t LEFT JOIN public.job_grade g ON g.id=e.grade_id AND g.tenant_id=t
   LEFT JOIN public.company c ON c.id=e.company_id AND c.tenant_id=t WHERE s.tenant_id=t AND s.cycle_id=chosen),
 m AS (SELECT mm.unit_id,mm.role,p.full_name AS name FROM public.reward_member mm JOIN u ON u.id=mm.unit_id
   JOIN public.app_user au ON au.id=mm.user_id AND au.tenant_id=t AND au.archived_at IS NULL LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=t
   WHERE mm.tenant_id=t AND mm.role IN('bu','bg') AND mm.valid_from<=p_today AND (mm.valid_to IS NULL OR mm.valid_to>=p_today)),
 pat AS (SELECT DISTINCT ON (v.company_id) v.company_id,v.revision,v.inputs FROM public.reward_pat_version v JOIN u ON u.company_id=v.company_id
   WHERE v.tenant_id=t AND v.year=(SELECT year FROM cy) AND v.state='confirmed' ORDER BY v.company_id,v.revision DESC),
 patlast AS (SELECT v.company_id,max(v.revision) AS revision FROM public.reward_pat_version v JOIN u ON u.company_id=v.company_id
   WHERE v.tenant_id=t AND v.year=(SELECT year FROM cy) GROUP BY v.company_id),
 cal AS (SELECT k.* FROM public.reward_calendar k JOIN u ON u.company_id=k.company_id WHERE k.tenant_id=t AND k.cycle_id=chosen),
 st AS (SELECT s.settings,s.revision,s.updated_at,p.full_name AS updated_by_name FROM public.reward_cycle_setting s
   LEFT JOIN public.app_user au ON au.id=s.updated_by AND au.tenant_id=s.tenant_id LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=s.tenant_id
   WHERE s.tenant_id=t AND s.cycle_id=chosen),
 senior AS (SELECT DISTINCT ON (x.employment_id) x.employment_id,p.full_name AS name,x.source->>'grade' AS grade,c.legal_name AS company
   FROM public.reward_entry x JOIN u ON u.id=x.unit_id JOIN public.employment e ON e.id=x.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t LEFT JOIN public.company c ON c.id=u.company_id AND c.tenant_id=t
   WHERE x.tenant_id=t AND coalesce((x.facts->>'seniorPlan')::boolean,false) ORDER BY x.employment_id)
 SELECT jsonb_build_object(
  'cycles',cycles,'canEdit',can_edit,'patVisible',true,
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
    'companyId',u.company_id,'company',c.legal_name,'unitId',u.id,'status',u.status,'businessUnitId',u.business_unit_id,'businessUnit',bu.name,
    'coreStatus',core.tags->>'status','coreBusinessUnitId',nullif(core.tags->>'businessUnitId',''),'coreBusinessUnit',cbu.name,
    'bonusStructure',u.policy->>'bonusStructure',
    'seats',jsonb_build_object(
     'bu',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active) FROM seat s WHERE s.seat='bu' AND s.scope_id=u.company_id),
     'bg',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active) FROM seat s WHERE s.seat='bg' AND s.scope_id=u.business_unit_id),
     'pbp',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active) FROM seat s WHERE s.seat='pbp' AND s.scope_id=u.company_id)),
    'access',jsonb_build_object(
     'bu',(SELECT coalesce(jsonb_agg(DISTINCT m.name),'[]'::jsonb) FROM m WHERE m.unit_id=u.id AND m.role='bu' AND m.name IS NOT NULL),
     'bg',(SELECT coalesce(jsonb_agg(DISTINCT m.name),'[]'::jsonb) FROM m JOIN u u2 ON u2.id=m.unit_id WHERE u2.business_unit_id=u.business_unit_id AND m.role='bg' AND m.name IS NOT NULL)),
    'pat',(SELECT jsonb_build_object('revision',pat.revision,'inputs',pat.inputs) FROM pat WHERE pat.company_id=u.company_id),
    'patRevision',coalesce((SELECT patlast.revision FROM patlast WHERE patlast.company_id=u.company_id),0),
    'calendar',(SELECT jsonb_build_object('bu',cal.bu_due,'returned',cal.returned_due,'bg',cal.bg_due,'gr',cal.gr_due,'ctro',cal.ctro_due,'ec',cal.ec_due,'payroll',cal.payroll_due,'caseDue',cal.case_due,'revision',cal.revision)
     FROM cal WHERE cal.company_id=u.company_id))
    ORDER BY bu.name,c.legal_name,u.company_id),'[]'::jsonb)
   FROM u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=t LEFT JOIN public.business_unit bu ON bu.id=u.business_unit_id AND bu.tenant_id=t
   LEFT JOIN core ON core.id=u.id LEFT JOIN public.business_unit cbu ON cbu.id=nullif(core.tags->>'businessUnitId','')::uuid AND cbu.tenant_id=t),
  'senior',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.employment_id,'name',x.name,'grade',x.grade,'company',x.company) ORDER BY x.name,x.employment_id),'[]'::jsonb)
   FROM (SELECT * FROM senior ORDER BY name,employment_id LIMIT 200) x),
  'facts',app.reward_org_readiness_facts(chosen,p_today)) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_route(uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_route(uuid,date) TO ai_hr_app;
--> statement-breakpoint
-- 6. Active employees for the seat and senior plan pickers: at most 20 active employments whose person name or employee
--    code matches (the person name trigram index of 7320). Name, employee code, grade and company only. Editors only.
CREATE FUNCTION app.reward_org_employee_search(p_query text,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); q text:=lower(btrim(coalesce(p_query,''))); result jsonb;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF char_length(q) NOT BETWEEN 2 AND 80 OR p_today IS NULL THEN RETURN '[]'::jsonb; END IF;
 q:=replace(replace(replace(q,'\','\\'),'%','\%'),'_','\_');
 SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.id,'name',x.full_name,'code',x.employee_code,'grade',x.grade,'company',x.company) ORDER BY x.full_name,x.id),'[]'::jsonb) INTO result
 FROM (SELECT e.id,p.full_name,e.employee_code,g.code AS grade,c.legal_name AS company FROM public.person p
   JOIN public.employment e ON e.person_id=p.id AND e.tenant_id=t LEFT JOIN public.job_grade g ON g.id=e.grade_id AND g.tenant_id=t
   LEFT JOIN public.company c ON c.id=e.company_id AND c.tenant_id=t
   WHERE p.tenant_id=t AND (lower(p.full_name COLLATE "C") LIKE '%'||q||'%' OR lower(coalesce(e.employee_code,'')) LIKE q||'%')
    AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))
   ORDER BY p.full_name,e.id LIMIT 20) x;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_employee_search(text,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_employee_search(text,date) TO ai_hr_app;
--> statement-breakpoint
-- 7. Name or clear one seat. Serialised per cycle (the cycle row lock). The scope must be a company (bu, pbp) or business
--    unit (bg) of a live annual review of the cycle; the person an active employment of the tenant. Returns whether it
--    changed, the names before and after and the scope label for the change log (the caller records it in the same
--    transaction). Never touches reward_member, app_user or any grant.
CREATE FUNCTION app.reward_org_seat_set(p_cycle uuid,p_seat text,p_scope uuid,p_employment uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); before_id uuid; before_name text; after_name text; label text; companies uuid[]; changed integer:=0;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_seat IS NULL OR p_seat NOT IN('bu','bg','pbp') OR p_scope IS NULL OR p_today IS NULL THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT array_agg(DISTINCT u.company_id ORDER BY u.company_id) INTO companies FROM public.reward_unit u
  WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND CASE WHEN p_seat='bg' THEN u.business_unit_id=p_scope ELSE u.company_id=p_scope END;
 IF companies IS NULL THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 label:=CASE WHEN p_seat='bg' THEN (SELECT b.name FROM public.business_unit b WHERE b.id=p_scope AND b.tenant_id=t) ELSE (SELECT c.legal_name FROM public.company c WHERE c.id=p_scope AND c.tenant_id=t) END;
 IF p_employment IS NOT NULL THEN
  SELECT p.full_name INTO after_name FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t
   WHERE e.id=p_employment AND e.tenant_id=t AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on));
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive-employee' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT s.employment_id,p.full_name INTO before_id,before_name FROM public.reward_org_seat s JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t
  JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t WHERE s.tenant_id=t AND s.cycle_id=p_cycle AND s.seat=p_seat AND s.scope_id=p_scope;
 IF before_id IS NOT DISTINCT FROM p_employment THEN
  RETURN jsonb_build_object('changed',false,'label',label,'companies',to_jsonb(companies),'before',before_name,'after',after_name);
 END IF;
 IF p_employment IS NULL THEN
  DELETE FROM public.reward_org_seat WHERE tenant_id=t AND cycle_id=p_cycle AND seat=p_seat AND scope_id=p_scope;
 ELSE
  INSERT INTO public.reward_org_seat(tenant_id,cycle_id,seat,scope_id,employment_id,updated_by) VALUES(t,p_cycle,p_seat,p_scope,p_employment,actor)
  ON CONFLICT(tenant_id,cycle_id,seat,scope_id) DO UPDATE SET employment_id=EXCLUDED.employment_id,updated_by=EXCLUDED.updated_by,updated_at=now();
 END IF;
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN jsonb_build_object('changed',changed>0,'label',label,'companies',to_jsonb(companies),'before',before_name,'after',after_name);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_seat_set(uuid,text,uuid,uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_seat_set(uuid,text,uuid,uuid,date) TO ai_hr_app;
--> statement-breakpoint
-- 8. Save the cycle's settings (both pages). Serialised per cycle; p_expected is the revision the editor saw (0 for a
--    cycle not yet saved), a stale save is refused. Checked again here (app.reward_cycle_setting_valid) besides the
--    service. Then, in the same transaction:
--    a. reward_calendar: every company of a live annual review gets the cycle's route dates and PIP / ER date. The
--       first save sets every company; later saves move only the dates still equal to the previous cycle value, so a
--       date changed for one company is kept. Every company's dates must stay ordered with the PIP / ER date before the
--       Company CEO date, else nothing is saved.
--    b. Re-projection: the cut-offs, exclusion window, confirmation-with-pay-change date and performance year are
--       written into the policy of every review not yet finally approved (draft, BU CEO, Group Rewards, CTRO, Executive
--       Chairman) whose dates differ; its revision moves on, so the engine works its figures out again and a submitted
--       review must return to draft before it moves on, as for any input change. Approved, posted, withdrawn and
--       rejected reviews keep the dates they were approved with. A key the engine reads with today's default is written
--       only when it differs from that default or is already present, so default settings leave every policy unchanged.
--    Returns the new revision, the previous settings and the reviews it re-projected, for the change log.
CREATE FUNCTION app.reward_cycle_setting_save(p_cycle uuid,p_expected integer,p_settings jsonb,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); cur_rev integer; prev jsonb; is_first boolean; s jsonb:=p_settings; d jsonb; od jsonb; units jsonb; calendars integer:=0; n integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_settings IS NULL OR NOT coalesce(app.reward_cycle_setting_valid(p_settings),false) THEN RAISE EXCEPTION 'invalid-settings' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT x.revision,x.settings INTO cur_rev,prev FROM public.reward_cycle_setting x WHERE x.tenant_id=t AND x.cycle_id=p_cycle FOR UPDATE;
 IF coalesce(cur_rev,0)<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 is_first:=prev IS NULL; d:=s->'due'; od:=coalesce(prev->'due','{}'::jsonb);
 INSERT INTO public.reward_calendar(tenant_id,cycle_id,company_id,bu_due,returned_due,bg_due,gr_due,ctro_due,ec_due,payroll_due,case_due,updated_by)
 SELECT DISTINCT t,p_cycle,u.company_id,(d->>'bu')::date,(d->>'returned')::date,(d->>'bg')::date,(d->>'gr')::date,(d->>'ctro')::date,(d->>'ec')::date,(d->>'payroll')::date,(s->>'caseDecisionBy')::date,actor
 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
  AND NOT EXISTS(SELECT 1 FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle AND k.company_id=u.company_id);
 GET DIAGNOSTICS n=ROW_COUNT; calendars:=n;
 WITH nv AS (SELECT k.id,
   CASE WHEN is_first OR k.bu_due IS NULL OR k.bu_due=(od->>'bu')::date THEN (d->>'bu')::date ELSE k.bu_due END AS bu,
   CASE WHEN is_first OR k.returned_due IS NULL OR k.returned_due=(od->>'returned')::date THEN (d->>'returned')::date ELSE k.returned_due END AS returned,
   CASE WHEN is_first OR k.bg_due IS NULL OR k.bg_due=(od->>'bg')::date THEN (d->>'bg')::date ELSE k.bg_due END AS bg,
   CASE WHEN is_first OR k.gr_due IS NULL OR k.gr_due=(od->>'gr')::date THEN (d->>'gr')::date ELSE k.gr_due END AS gr,
   CASE WHEN is_first OR k.ctro_due IS NULL OR k.ctro_due=(od->>'ctro')::date THEN (d->>'ctro')::date ELSE k.ctro_due END AS ctro,
   CASE WHEN is_first OR k.ec_due IS NULL OR k.ec_due=(od->>'ec')::date THEN (d->>'ec')::date ELSE k.ec_due END AS ec,
   CASE WHEN is_first OR k.payroll_due IS NULL OR k.payroll_due=(od->>'payroll')::date THEN (d->>'payroll')::date ELSE k.payroll_due END AS payroll,
   CASE WHEN is_first OR k.case_due IS NULL OR k.case_due=(prev->>'caseDecisionBy')::date THEN (s->>'caseDecisionBy')::date ELSE k.case_due END AS case_due
   FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle
    AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=k.company_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')))
 UPDATE public.reward_calendar k SET bu_due=nv.bu,returned_due=nv.returned,bg_due=nv.bg,gr_due=nv.gr,ctro_due=nv.ctro,ec_due=nv.ec,payroll_due=nv.payroll,case_due=nv.case_due,
  revision=k.revision+1,updated_by=actor,updated_at=now()
 FROM nv WHERE k.id=nv.id AND (k.bu_due,k.returned_due,k.bg_due,k.gr_due,k.ctro_due,k.ec_due,k.payroll_due,k.case_due) IS DISTINCT FROM (nv.bu,nv.returned,nv.bg,nv.gr,nv.ctro,nv.ec,nv.payroll,nv.case_due);
 GET DIAGNOSTICS n=ROW_COUNT; calendars:=calendars+n;
 IF EXISTS(SELECT 1 FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle
   AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=k.company_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'))
   AND NOT coalesce(k.bu_due<k.bg_due AND k.bg_due<k.gr_due AND k.gr_due<k.ctro_due AND k.ctro_due<k.ec_due AND k.ec_due<k.payroll_due
    AND (k.returned_due IS NULL OR k.returned_due>k.bu_due),false)) THEN
  RAISE EXCEPTION 'company-route-order' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=p_cycle AND k.case_due IS NOT NULL AND k.bu_due IS NOT NULL AND k.case_due>=k.bu_due
   AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=k.company_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'))) THEN
  RAISE EXCEPTION 'company-case-after-bu' USING ERRCODE='23514'; END IF;
 WITH np AS (SELECT u.id,u.company_id,u.status,u.policy AS before,
   u.policy||jsonb_build_object('joinedBefore',s->>'joinedBefore','confirmedBy',s->>'confirmedBy','blockedFrom',s->>'blockedFrom','blockedTo',s->>'blockedTo')
    ||CASE WHEN u.policy ? 'confirmationPayChangeFrom' OR s->>'confirmationPayChangeFrom'<>s->>'blockedFrom' THEN jsonb_build_object('confirmationPayChangeFrom',s->>'confirmationPayChangeFrom') ELSE '{}'::jsonb END
    ||CASE WHEN u.policy ? 'performanceYearFrom' OR u.policy ? 'performanceYearTo' OR s->>'performanceYearFrom'<>(u.policy->>'year')||'-01-01' OR s->>'performanceYearTo'<>(u.policy->>'year')||'-12-31'
     THEN jsonb_build_object('performanceYearFrom',s->>'performanceYearFrom','performanceYearTo',s->>'performanceYearTo') ELSE '{}'::jsonb END AS after
   FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status IN('draft','bg','gr','ctro','ec') FOR UPDATE OF u),
 changed AS (UPDATE public.reward_unit u SET policy=np.after,revision=u.revision+1,updated_at=now() FROM np WHERE u.id=np.id AND np.after IS DISTINCT FROM np.before
   RETURNING u.id,u.company_id,u.status)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',changed.id,'companyId',changed.company_id,'company',c.legal_name,'stage',changed.status) ORDER BY c.legal_name,changed.id),'[]'::jsonb) INTO units
 FROM changed LEFT JOIN public.company c ON c.id=changed.company_id AND c.tenant_id=t;
 INSERT INTO public.reward_cycle_setting(tenant_id,cycle_id,settings,revision,updated_by) VALUES(t,p_cycle,s,1,actor)
 ON CONFLICT(tenant_id,cycle_id) DO UPDATE SET settings=EXCLUDED.settings,revision=public.reward_cycle_setting.revision+1,updated_by=EXCLUDED.updated_by,updated_at=now();
 RETURN jsonb_build_object('revision',coalesce(cur_rev,0)+1,'previous',prev,'units',units,'calendars',calendars);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_setting_save(uuid,integer,jsonb,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_setting_save(uuid,integer,jsonb,date) TO ai_hr_app;
--> statement-breakpoint
-- 9. One company's route dates (Organisation & route, a single company picked on the timeline). The company must have a
--    live annual review of the cycle; p_expected is its calendar revision (0 when none). Its dates must stay ordered
--    and after its PIP / ER date. The cycle default is unchanged, so this company's dates now differ from it and later
--    cycle changes keep them. Returns the dates before and after.
CREATE FUNCTION app.reward_route_company_due_save(p_cycle uuid,p_company uuid,p_expected integer,p_due jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); k public.reward_calendar%ROWTYPE; label text; saved public.reward_calendar%ROWTYPE;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_due)<>'object' OR NOT (SELECT bool_and(coalesce(p_due->>x ~ '^\d{4}-\d{2}-\d{2}$',false)) FROM unnest(ARRAY['bu','bg','gr','ctro','ec','payroll']) x)
  OR NOT (p_due->>'bu'<p_due->>'bg' AND p_due->>'bg'<p_due->>'gr' AND p_due->>'gr'<p_due->>'ctro' AND p_due->>'ctro'<p_due->>'ec' AND p_due->>'ec'<p_due->>'payroll') THEN
  RAISE EXCEPTION 'route-order' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT c.legal_name INTO label FROM public.company c WHERE c.id=p_company AND c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'));
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid-company' USING ERRCODE='22023'; END IF;
 SELECT * INTO k FROM public.reward_calendar x WHERE x.tenant_id=t AND x.cycle_id=p_cycle AND x.company_id=p_company FOR UPDATE;
 IF coalesce(k.revision,0)<>coalesce(p_expected,-1) THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 IF (k.returned_due IS NOT NULL AND k.returned_due<=(p_due->>'bu')::date) OR (k.case_due IS NOT NULL AND k.case_due>=(p_due->>'bu')::date) THEN
  RAISE EXCEPTION 'company-case-after-bu' USING ERRCODE='23514'; END IF;
 IF k.id IS NULL THEN
  INSERT INTO public.reward_calendar(tenant_id,cycle_id,company_id,bu_due,bg_due,gr_due,ctro_due,ec_due,payroll_due,updated_by)
  VALUES(t,p_cycle,p_company,(p_due->>'bu')::date,(p_due->>'bg')::date,(p_due->>'gr')::date,(p_due->>'ctro')::date,(p_due->>'ec')::date,(p_due->>'payroll')::date,actor) RETURNING * INTO saved;
 ELSE
  UPDATE public.reward_calendar x SET bu_due=(p_due->>'bu')::date,bg_due=(p_due->>'bg')::date,gr_due=(p_due->>'gr')::date,ctro_due=(p_due->>'ctro')::date,
   ec_due=(p_due->>'ec')::date,payroll_due=(p_due->>'payroll')::date,revision=x.revision+1,updated_by=actor,updated_at=now() WHERE x.id=k.id RETURNING * INTO saved;
 END IF;
 RETURN jsonb_build_object('label',label,'revision',saved.revision,
  'before',CASE WHEN k.id IS NULL THEN NULL ELSE jsonb_build_object('bu',k.bu_due,'bg',k.bg_due,'gr',k.gr_due,'ctro',k.ctro_due,'ec',k.ec_due,'payroll',k.payroll_due) END,
  'after',jsonb_build_object('bu',saved.bu_due,'bg',saved.bg_due,'gr',saved.gr_due,'ctro',saved.ctro_due,'ec',saved.ec_due,'payroll',saved.payroll_due));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_route_company_due_save(uuid,uuid,integer,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_route_company_due_save(uuid,uuid,integer,jsonb) TO ai_hr_app;
