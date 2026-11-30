-- Board 9f987772: CTRO and HR Admin create unit reviews from an active plan (docs/adr/2026-11-12-rewards-direct-configuration.md,
-- "Owner decisions of 13 and 30 November 2026"). Applies as the restricted ai_hr_owner and replaces only owner-owned
-- functions (5600 / 6100 bodies restated with only the marked changes); no purpose-owned object is touched.
-- The creation lease: one row per creating transaction, written by app.reward_config_create_planned_unit after its
-- authority and plan checks and removed by app.reward_config_created_unit_complete. Only owner definers read it.
CREATE TABLE app.reward_config_creation_lease(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),xact_id bigint NOT NULL,actor_id uuid NOT NULL REFERENCES public.app_user(id),
 company_id uuid NOT NULL,group_id uuid NOT NULL,unit_id uuid NOT NULL,seated boolean NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,xact_id)
);
REVOKE ALL ON app.reward_config_creation_lease FROM PUBLIC,ai_hr_app;
ALTER TABLE app.reward_config_creation_lease ENABLE ROW LEVEL SECURITY;ALTER TABLE app.reward_config_creation_lease FORCE ROW LEVEL SECURITY;
CREATE POLICY reward_config_creation_lease_owner ON app.reward_config_creation_lease TO ai_hr_owner USING(app.acting_as_owner()) WITH CHECK(app.acting_as_owner());
CREATE FUNCTION app.reward_config_creation_company() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT company_id FROM app.reward_config_creation_lease WHERE tenant_id=app.current_tenant_id() AND xact_id=txid_current() AND actor_id=app.current_user_id()
$$;
CREATE FUNCTION app.reward_config_creation_group() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT group_id FROM app.reward_config_creation_lease WHERE tenant_id=app.current_tenant_id() AND xact_id=txid_current() AND actor_id=app.current_user_id()
$$;
-- The review this transaction created, by this login, still a live draft annual review bound to an approved plan.
CREATE FUNCTION app.reward_config_created_unit(wanted_unit uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT EXISTS(SELECT 1 FROM app.reward_config_creation_lease l JOIN public.reward_unit u ON u.id=l.unit_id AND u.tenant_id=l.tenant_id
  WHERE l.tenant_id=app.current_tenant_id() AND l.xact_id=txid_current() AND l.actor_id=app.current_user_id() AND l.unit_id=wanted_unit
   AND u.created_by=l.actor_id AND u.company_id=l.company_id AND u.kind='annual' AND u.status='draft' AND u.deleted_at IS NULL)
$$;
-- Group Rewards finish the set-up of a review created without a seat; they reach it only through an active, eligible
-- whole-group Group Rewards grant (app.reward_roles, 2250).
CREATE FUNCTION app.reward_config_group_rewards_reachable() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_group_role_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.role='gr' AND g.active AND app.reward_group_person_eligible(g.user_id))
$$;
-- The current authority to create a company's review from its plan: Group Rewards (seated) or, without a seat, the
-- company's configuration editor with Full on the plan page. The worker rechecks it for every company.
CREATE FUNCTION app.reward_config_review_creation_allowed(wanted_company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 SELECT coalesce(app.reward_not_viewing_as(),false) AND (coalesce(app.reward_setup_allowed(wanted_company,'manage'),false) OR coalesce(app.reward_config_page_allowed(wanted_company,'plans.manage','manage'),false))
$$;
REVOKE ALL ON FUNCTION app.reward_config_creation_company(),app.reward_config_creation_group(),app.reward_config_created_unit(uuid),
 app.reward_config_group_rewards_reachable(),app.reward_config_review_creation_allowed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_review_creation_allowed(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The creator without a seat reads and writes only what the lease names. Once-per-statement answers (ADR 0181 form).
CREATE POLICY reward_config_creation_cycle_read ON reward_setup_cycle FOR SELECT TO ai_hr_owner USING(tenant_id=app.current_tenant_id() AND group_id=(SELECT app.reward_config_creation_group()));
CREATE POLICY reward_config_creation_cycle_insert ON reward_setup_cycle FOR INSERT TO ai_hr_owner WITH CHECK(tenant_id=app.current_tenant_id() AND group_id=(SELECT app.reward_config_creation_group()));
CREATE POLICY reward_config_creation_year_insert ON reward_company_year_review FOR INSERT TO ai_hr_owner WITH CHECK(tenant_id=app.current_tenant_id() AND company_id=(SELECT app.reward_config_creation_company()));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_config_architecture_for_source(wanted_unit uuid,wanted_employment uuid,wanted_position uuid,wanted_date date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE u reward_unit%ROWTYPE;r job_architecture_position_revision%ROWTYPE;catalogue jsonb;job_unit jsonb;job_class jsonb;at_day date;
BEGIN
 SELECT * INTO u FROM reward_unit WHERE tenant_id=app.current_tenant_id() AND id=wanted_unit AND deleted_at IS NULL;
 -- 9f987772: also the review this transaction's creation lease names (its creator may hold no seat).
 IF u.id IS NULL OR NOT(app.reward_config_created_unit(u.id) OR (app.reward_access(u.id) AND EXISTS(SELECT 1 FROM app.reward_roles(u.id) seat WHERE seat='gr') AND app.reward_setup_allowed(u.company_id,'manage'))) THEN RAISE EXCEPTION 'Rewards source metadata is outside your scope' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM employment e JOIN app_user actor ON actor.person_id=e.person_id AND actor.tenant_id=e.tenant_id WHERE e.id=wanted_employment AND e.tenant_id=u.tenant_id AND actor.id=app.current_user_id()) THEN RETURN NULL;END IF;
 at_day:=coalesce(wanted_date,u.snapshot_date);IF at_day>timezone('Asia/Kuala_Lumpur',now())::date THEN RAISE EXCEPTION 'Source metadata date cannot be in the future';END IF;
 IF NOT EXISTS(SELECT 1 FROM employment e JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id WHERE e.id=wanted_employment AND e.tenant_id=u.tenant_id AND app.reward_config_source_org_tags(e.id,at_day)->>'companyId'=u.company_id::text AND a.position_id=wanted_position AND(CASE WHEN app.reward_config_source_org_tags(e.id,at_day)->>'status'='legacy' THEN a.business_unit_id ELSE nullif(app.reward_config_source_org_tags(e.id,at_day)->>'businessUnitId','')::uuid END)=u.business_unit_id AND a.superseded_at IS NULL AND a.valid_from<=at_day AND(a.valid_to IS NULL OR a.valid_to>at_day)) THEN RETURN NULL;END IF;
 SELECT * INTO r FROM job_architecture_position_revision x WHERE x.tenant_id=u.tenant_id AND x.company_id=u.company_id AND x.position_id=wanted_position AND x.created_at<((at_day+1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') ORDER BY x.revision DESC LIMIT 1;
 IF r.id IS NULL THEN RETURN NULL;END IF;
 SELECT c.catalogue INTO catalogue FROM job_architecture_catalogue_revision c WHERE c.tenant_id=r.tenant_id AND c.revision=r.catalogue_revision;
 SELECT value INTO job_unit FROM jsonb_array_elements(catalogue->'nodes') WHERE value->>'id'=r.mapping->>'jobUnitId';
 SELECT value INTO job_class FROM jsonb_array_elements(catalogue->'nodes') WHERE value->>'id'=job_unit->>'parentId' AND value->>'kind'='class';
 RETURN jsonb_build_object('positionId',wanted_position,'mappingRevision',r.revision,'catalogueRevision',r.catalogue_revision,'gradeId',r.mapping->>'gradeId','gradeCode',r.mapping->>'grade','jobUnitId',job_unit->>'id','jobUnitTitle',job_unit->>'title','classification',(WITH RECURSIVE path AS(SELECT job_unit AS node,0 AS depth UNION ALL SELECT parent.value,path.depth+1 FROM path CROSS JOIN LATERAL jsonb_array_elements(catalogue->'nodes')parent(value) WHERE parent.value->>'id'=path.node->>'parentId' AND path.depth<5)SELECT coalesce(jsonb_agg(node->>'title' ORDER BY depth DESC)FILTER(WHERE depth>0),'[]'::jsonb)FROM path));
END $$;
REVOKE ALL ON FUNCTION app.reward_config_architecture_for_source(uuid,uuid,uuid,date) FROM PUBLIC;
--> statement-breakpoint
-- The 2205/5580/5600/5620/6100 creator with only the 9f987772 changes marked; lock order and every check unchanged.
CREATE OR REPLACE FUNCTION app.reward_config_create_planned_unit(wanted_version uuid,wanted_company uuid,wanted_business_unit uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();p reward_plan_setup%ROWTYPE;b jsonb;s jsonb;v jsonb;pat reward_pat_version%ROWTYPE;policy jsonb;cycle uuid;existing_cycle_name text;unit uuid:=gen_random_uuid();source jsonb;row record;overlap boolean;pending_names text;company_tags jsonb;plan_year integer;seated boolean;
BEGIN
 -- The same lock order as setupTenant and the installed 4100 entry point, ahead of the plan and company locks.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('access-configuration:'||t::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':plans',2203));
 -- 9f987772: Group Rewards creates as before and takes the review's Group Rewards seat. CTRO and HR Admin, as the
 -- configuration editor of the company with Full on the plan page (app.reward_config_page_allowed), create without a seat.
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
 -- 9f987772: a review created without a seat is finished by Group Rewards, who reach it only through a whole-group grant.
 IF NOT seated AND NOT app.reward_config_group_rewards_reachable() THEN RAISE EXCEPTION 'No Group Rewards person can reach this review' USING ERRCODE='42501';END IF;
 -- The creation lease: this transaction, this actor, this company and plan group. The owner policies on
 -- reward_setup_cycle and reward_company_year_review and the completion definers admit only what it names.
 IF EXISTS(SELECT 1 FROM app.reward_config_creation_lease WHERE tenant_id=t AND xact_id=txid_current()) THEN RAISE EXCEPTION 'Finish the review being created first';END IF;
 INSERT INTO app.reward_config_creation_lease(tenant_id,xact_id,actor_id,company_id,group_id,unit_id,seated) VALUES(t,txid_current(),actor,wanted_company,p.group_id,unit,seated);
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':pat:'||wanted_company::text||':'||p.year::text,2203));
 company_tags:=app.reward_config_company_structure(wanted_company,p.snapshot_date);IF company_tags->>'status' IS DISTINCT FROM 'ready' OR nullif(company_tags->>'businessUnitId','')::uuid IS DISTINCT FROM wanted_business_unit THEN RAISE EXCEPTION 'Confirmed dated company Business unit required at the approved plan snapshot' USING ERRCODE='22023';END IF;
 SELECT value INTO b FROM jsonb_array_elements(p.bindings) WHERE value->>'companyId'=wanted_company::text AND value->>'businessUnitId'=wanted_business_unit::text;
 IF b IS NULL OR NOT EXISTS(SELECT 1 FROM reward_plan_company c WHERE c.tenant_id=t AND c.company_id=wanted_company AND c.year=p.year AND c.plan_version_id=wanted_version) THEN RAISE EXCEPTION 'Company is not assigned to this approved plan';END IF;
 IF EXISTS(SELECT 1 FROM reward_unit u JOIN reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id WHERE u.tenant_id=t AND u.company_id=wanted_company AND c.year=p.year AND u.kind='annual' AND u.deleted_at IS NULL) OR EXISTS(SELECT 1 FROM reward_company_year_review WHERE tenant_id=t AND company_id=wanted_company AND year=p.year) THEN RAISE EXCEPTION 'Company already has a review for this reward year';END IF;
 SELECT rv.data INTO s FROM reward_library_version rv JOIN reward_library l ON l.id=rv.library_id AND l.tenant_id=rv.tenant_id WHERE rv.id=(b->>'salaryVersionId')::uuid AND rv.tenant_id=t AND rv.state='confirmed' AND l.kind='salary' AND l.year=p.year;
 SELECT rv.data INTO v FROM reward_library_version rv JOIN reward_library l ON l.id=rv.library_id AND l.tenant_id=rv.tenant_id WHERE rv.id=(b->>'bonusVersionId')::uuid AND rv.tenant_id=t AND rv.state='confirmed' AND l.kind='bonus' AND l.year=p.year;
 SELECT * INTO pat FROM reward_pat_version WHERE tenant_id=t AND company_id=wanted_company AND year=p.year AND state='confirmed' ORDER BY revision DESC LIMIT 1;
 IF s IS NULL OR v IS NULL OR pat.id IS NULL OR(pat.inputs->>'targetCents')::bigint<=0 OR coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NULL THEN RAISE EXCEPTION 'Confirmed libraries and PAT are required';END IF;
 source:=app.reward_config_policy_source(wanted_version);policy:=source->'policy';
 policy:=app.reward_config_planned_policy_snapshot(policy,s,v,pat.inputs);
 SELECT c.id,c.name INTO cycle,existing_cycle_name FROM reward_setup_cycle link JOIN reward_cycle c ON c.id=link.cycle_id AND c.tenant_id=link.tenant_id WHERE link.tenant_id=t AND link.group_id=p.group_id AND link.year=p.year;
 IF cycle IS NULL THEN INSERT INTO reward_cycle(tenant_id,name,year,created_by) VALUES(t,p.cycle_name,p.year,actor) RETURNING id INTO cycle;INSERT INTO reward_setup_cycle VALUES(t,p.group_id,p.year,wanted_version,cycle);ELSIF existing_cycle_name IS DISTINCT FROM p.cycle_name THEN RAISE EXCEPTION 'The cycle name is fixed after the first review is created';END IF;
 INSERT INTO reward_unit(id,tenant_id,created_by,cycle_id,company_id,business_unit_id,policy,policy_group_version_id,snapshot_date) VALUES(unit,t,actor,cycle,wanted_company,wanted_business_unit,policy,wanted_version,p.snapshot_date);
 INSERT INTO reward_company_year_review VALUES(t,wanted_company,p.year,unit,'planned');
 INSERT INTO reward_unit_setup(unit_id,tenant_id,plan_version_id,salary_version_id,bonus_version_id,pat_version_id) VALUES(unit,t,wanted_version,(b->>'salaryVersionId')::uuid,(b->>'bonusVersionId')::uuid,pat.id);
 IF seated THEN INSERT INTO reward_member(tenant_id,unit_id,user_id,role,valid_from) VALUES(t,unit,actor,'gr',timezone('Asia/Kuala_Lumpur',now())::date);END IF;
 SELECT string_agg(coalesce(e.employee_code,e.id::text)||' · '||pe.full_name,'; ' ORDER BY e.employee_code,e.id) INTO pending_names FROM employment e JOIN person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND coalesce(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status','pending') NOT IN('legacy','ready');
 IF pending_names IS NOT NULL THEN RAISE EXCEPTION 'Group structure tagging is pending: %',pending_names;END IF;
 SELECT EXISTS(SELECT 1 FROM employment e JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND (CASE WHEN app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status'='legacy' THEN a.business_unit_id ELSE nullif(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'businessUnitId','')::uuid END)=wanted_business_unit AND a.valid_from<=p.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>p.snapshot_date) AND a.superseded_at IS NULL GROUP BY e.id HAVING count(*)>1) INTO overlap;
 IF overlap THEN RAISE EXCEPTION 'An employee has overlapping assignments; correct Personnel before creating reviews';END IF;
 FOR row IN SELECT e.*,a.id AS assignment_id,a.position_id AS assignment_position_id,j.code AS grade_code,pe.full_name,comp.id AS compensation_id,comp.basic_salary,comp.currency AS comp_currency,comp.pay_mode,comp.valid_from AS pay_from,pr.id AS review_id,pr.overall_rating
 FROM employment e JOIN person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id
 LEFT JOIN job_grade j ON j.id=e.grade_id AND j.tenant_id=e.tenant_id
 LEFT JOIN LATERAL(SELECT * FROM compensation c WHERE c.employment_id=e.id AND c.tenant_id=e.tenant_id AND c.valid_from<=p.snapshot_date AND(c.valid_to IS NULL OR c.valid_to>p.snapshot_date) AND c.superseded_at IS NULL ORDER BY c.valid_from DESC,c.id DESC LIMIT 1)comp ON true
 LEFT JOIN LATERAL(SELECT r.id,r.overall_rating FROM performance_review r JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id WHERE r.employment_id=e.id AND r.tenant_id=e.tenant_id AND r.closed_at IS NOT NULL AND c.period_start<=make_date(p.year,12,31) AND c.period_end>=make_date(p.year,1,1) ORDER BY r.closed_at DESC,r.id DESC LIMIT 1)pr ON true
 WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND (CASE WHEN app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status'='legacy' THEN a.business_unit_id ELSE nullif(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'businessUnitId','')::uuid END)=wanted_business_unit AND a.valid_from<=p.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>p.snapshot_date) AND a.superseded_at IS NULL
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
-- 6100 body; only the annual admission of the owner creator now also names its lease's company.
CREATE OR REPLACE FUNCTION app.reward_policy_binding_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE binding jsonb; expected_policy jsonb; year_value integer; uploaded boolean:=false; admitted boolean:=false;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.policy_group_version_id IS DISTINCT FROM OLD.policy_group_version_id OR
   (OLD.policy_group_version_id IS NOT NULL AND (NEW.company_id IS DISTINCT FROM OLD.company_id
    OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id OR NEW.policy->'year' IS DISTINCT FROM OLD.policy->'year')) THEN
   -- Native digest/status publishers have purpose roles with no plan-table access.
   -- Separate PL/pgSQL branches are required: SQL AND does not fence ACL checks.
   -- Bind the real function owner (ai_hr_owner installed; the fixture's migration owner in CI).
   IF current_user=pg_catalog.pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid='app.reward_review_plan_rebind(integer,jsonb,text)'::regprocedure)) THEN
    IF app.reward_review_plan_writing() THEN
     IF NEW.tenant_id=OLD.tenant_id AND NEW.id=OLD.id AND NEW.company_id=OLD.company_id AND NEW.business_unit_id IS NOT DISTINCT FROM OLD.business_unit_id AND NEW.cycle_id=OLD.cycle_id AND NEW.kind=OLD.kind AND NEW.policy->'year'=OLD.policy->'year' AND NEW.status=OLD.status AND OLD.status NOT IN('approved','posted','withdrawn','rejected') AND EXISTS(SELECT 1 FROM reward_plan_company c WHERE c.tenant_id=NEW.tenant_id AND c.company_id=NEW.company_id AND c.year=(NEW.policy->>'year')::integer AND c.plan_version_id=NEW.policy_group_version_id) THEN RETURN NEW;END IF;
    END IF;
   END IF;
   RAISE EXCEPTION 'reward policy lineage is immutable' USING ERRCODE='23514'; END IF;
 ELSIF NEW.kind='annual' THEN
  IF COALESCE(NEW.policy->>'year','') !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$' THEN RAISE EXCEPTION 'reward policy year is invalid' USING ERRCODE='23514'; END IF;
  year_value:=(NEW.policy->>'year')::integer;
  IF (current_user='ai_hr_reward_setup_reader' OR app.reward_config_creating()) AND NEW.tenant_id=app.current_tenant_id() AND NEW.created_by=app.current_user_id() THEN
   IF app.reward_setup_allowed(NEW.company_id,'manage') THEN admitted:=true;
   -- 9f987772: inside the owner creator only, the company its creation lease names (CTRO or HR Admin with Full on
   -- the plan page, checked by the creator). Separate branches: the purpose role never evaluates the lease reader.
   ELSIF current_user<>'ai_hr_reward_setup_reader' AND app.reward_config_creating() THEN
    admitted:=coalesce(app.reward_config_creation_company()=NEW.company_id,false);
   END IF;
  END IF;
  IF admitted THEN
   IF NEW.policy_group_version_id IS NULL THEN
    IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.reward_company_exclusion'::regclass AND attname='award_type' AND NOT attisdropped) THEN
     EXECUTE 'select exists(select 1 from public.reward_company_exclusion where tenant_id=$1 and company_id=$2 and year=$3 and ended_at is null and award_type=''uploaded'')' INTO uploaded USING NEW.tenant_id,NEW.company_id,year_value;
    END IF;
    IF NOT uploaded THEN RAISE EXCEPTION 'Uploaded annual participation is not active' USING ERRCODE='42501';END IF;
   ELSE
    SELECT app.reward_config_planned_policy_snapshot(src.policy,salary.data,bonus.data,pat.inputs) INTO expected_policy
    FROM public.reward_plan_setup p
    JOIN public.reward_plan_company c ON c.tenant_id=p.tenant_id AND c.plan_version_id=p.version_id AND c.company_id=NEW.company_id AND c.year=p.year
    JOIN public.reward_policy_group_version src ON src.tenant_id=p.tenant_id AND src.id=p.version_id
    CROSS JOIN LATERAL jsonb_array_elements(p.bindings) b
    JOIN public.reward_library_version salary ON salary.tenant_id=p.tenant_id AND salary.id=(b->>'salaryVersionId')::uuid AND salary.state='confirmed'
    JOIN public.reward_library_version bonus ON bonus.tenant_id=p.tenant_id AND bonus.id=(b->>'bonusVersionId')::uuid AND bonus.state='confirmed'
    JOIN LATERAL(SELECT inputs FROM public.reward_pat_version pv WHERE pv.tenant_id=p.tenant_id AND pv.company_id=c.company_id AND pv.year=p.year AND pv.state='confirmed' ORDER BY pv.revision DESC LIMIT 1)pat ON true
    WHERE p.tenant_id=NEW.tenant_id AND p.version_id=NEW.policy_group_version_id AND p.state='approved' AND p.year=year_value AND p.snapshot_date=NEW.snapshot_date AND b->>'companyId'=NEW.company_id::text AND b->>'businessUnitId'=NEW.business_unit_id::text;
    IF expected_policy IS NULL OR NEW.policy IS DISTINCT FROM expected_policy THEN
     RAISE EXCEPTION 'Reward policy snapshot does not match approved plan and applied inputs' USING ERRCODE='23514';
    END IF;
   END IF;
  ELSIF current_user='ai_hr_app' THEN
   RAISE EXCEPTION 'Use approved Rewards annual admission' USING ERRCODE='42501';
  ELSE
   binding:=app.reward_policy_for_review(NEW.policy_group_version_id,NEW.company_id,NEW.business_unit_id,year_value);
   IF binding IS NOT NULL AND NEW.policy IS DISTINCT FROM binding->'policy' THEN RAISE EXCEPTION 'reward policy snapshot does not match selected version' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF NEW.policy_group_version_id IS NOT NULL THEN
  RAISE EXCEPTION 'shared policy binds only a future annual review' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
-- The completion of a review just created from a plan (packs/rewards/service.ts completePlannedRewardUnitTx), for every
-- creator, seated or not: the engine runs in TypeScript on what this reader returns, the writer stores its result.
CREATE FUNCTION app.reward_config_onehr_source(wanted_unit uuid,wanted_employment uuid,wanted_year integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 SELECT jsonb_build_object('id',f.id,'reviewId',f.review_id,'cycleId',f.cycle_id,'digest',f.digest,'frozenAt',f.frozen_at,'performance',f.result->'performance','potential',f.result->'potential','talent',f.result->'talent','pip',f.result->'pip','promotion',f.result->'promotion','specialReward',f.result->'specialReward','policyDigest',f.result->'policyDigest','confirmedGrade',f.result->'confirmedGrade','confirmedTitle',f.result->'confirmedTitle','pipReason',f.result->'pipReason','promotionReason',f.result->'promotionReason','specialRewardReason',f.result->'specialRewardReason')
 FROM performance_onehr_result f JOIN review_cycle c ON c.id=f.cycle_id AND c.tenant_id=f.tenant_id JOIN employment e ON e.id=f.employment_id AND e.tenant_id=f.tenant_id JOIN reward_unit u ON u.id=wanted_unit AND u.tenant_id=e.tenant_id AND u.company_id=e.company_id JOIN app_user a ON a.id=app.current_user_id() AND a.tenant_id=u.tenant_id
 WHERE f.tenant_id=app.current_tenant_id() AND f.employment_id=wanted_employment AND (f.result->>'performance' IS NOT NULL OR f.result->>'potential' IS NOT NULL OR f.result->>'pip'='true' OR f.result->>'promotion'='true' OR f.result->>'specialReward'='true') AND extract(year from c.period_end)::integer=wanted_year AND (u.policy->>'year')::integer=wanted_year AND a.archived_at IS NULL AND NOT app.login_blocked(a.id) AND NOT app.is_self_person(e.person_id) AND app.reward_config_created_unit(u.id) AND EXISTS(SELECT 1 FROM reward_entry re WHERE re.unit_id=u.id AND re.employment_id=e.id)
 ORDER BY c.period_end DESC,CASE WHEN (SELECT policy->>'kind' FROM performance_onehr_cycle oc WHERE oc.cycle_id=f.cycle_id)='year_end' THEN 0 ELSE 1 END,f.frozen_at DESC,f.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION app.reward_config_onehr_source(uuid,uuid,integer) FROM PUBLIC;
CREATE FUNCTION app.reward_config_created_unit_source(wanted_unit uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();result jsonb;
BEGIN
 IF NOT app.reward_config_created_unit(wanted_unit) THEN RAISE EXCEPTION 'Only the review created in this transaction can be completed' USING ERRCODE='42501';END IF;
 SELECT jsonb_build_object(
  'unit',jsonb_build_object('id',u.id,'cycleId',u.cycle_id,'companyId',u.company_id,'snapshotDate',u.snapshot_date,'policy',u.policy),
  'binding',(SELECT jsonb_build_object('planVersionId',s.plan_version_id,'salaryVersionId',s.salary_version_id,'bonusVersionId',s.bonus_version_id,'patVersionId',s.pat_version_id,'inputs',pat.inputs)
   FROM reward_unit_setup s JOIN reward_pat_version pat ON pat.tenant_id=s.tenant_id AND pat.id=s.pat_version_id AND pat.state='confirmed' WHERE s.tenant_id=t AND s.unit_id=u.id),
  'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'tenantId',e.tenant_id,'unitId',e.unit_id,'employmentId',e.employment_id,'source',e.source,'facts',e.facts,'recommendation',e.recommendation,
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
-- Stores the engine's result. It refuses anything but the enrichment of this review's own entries, a first governance
-- row whose PAT inputs are the bound version's, no Senior awards, and a basis the public snapshot carries; the PAT basis
-- fingerprint is computed here (the installed app.reward_record_pat_basis body, without its Group Rewards seat test).
CREATE FUNCTION app.reward_config_created_unit_complete(wanted_unit uuid,wanted_entries jsonb,wanted_state jsonb,wanted_digest text,wanted_snapshot jsonb,p_standard_payroll bigint,p_h_payroll bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();bound jsonb;actual text;k text;
BEGIN
 IF NOT app.reward_config_created_unit(wanted_unit) THEN RAISE EXCEPTION 'Only the review created in this transaction can be completed' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM reward_governance WHERE unit_id=wanted_unit AND tenant_id=t) THEN RAISE EXCEPTION 'This review is already set up.';END IF;
 IF jsonb_typeof(wanted_entries)<>'array' OR jsonb_typeof(wanted_state)<>'object' OR jsonb_typeof(wanted_snapshot)<>'object' OR coalesce(wanted_digest,'')!~'^[0-9a-f]{64}$'
  OR coalesce(wanted_snapshot->>'basis','')!~'^[0-9a-f]{64}$' OR p_standard_payroll IS NULL OR p_h_payroll IS NULL
  OR p_standard_payroll NOT BETWEEN 0 AND 9007199254740991 OR p_h_payroll NOT BETWEEN 0 AND 9007199254740991 THEN RAISE EXCEPTION 'Canonical Rewards completion values are required';END IF;
 IF coalesce(wanted_state->'awards','{}'::jsonb)<>'{}'::jsonb THEN RAISE EXCEPTION 'A new review has no Senior awards';END IF;
 SELECT pat.inputs INTO bound FROM reward_unit_setup s JOIN reward_pat_version pat ON pat.tenant_id=s.tenant_id AND pat.id=s.pat_version_id WHERE s.unit_id=wanted_unit AND s.tenant_id=t;
 IF bound IS NULL THEN RAISE EXCEPTION 'The approved review could not be loaded.';END IF;
 FOREACH k IN ARRAY ARRAY['targetCents','forecastCents','actualCents','targetMonthsBp'] LOOP
  IF wanted_state->'inputs'->k IS DISTINCT FROM bound->k THEN RAISE EXCEPTION 'Bound company PAT inputs are immutable in a review';END IF;
 END LOOP;
 IF (SELECT count(*) FROM jsonb_array_elements(wanted_entries))<>(SELECT count(*) FROM reward_entry WHERE unit_id=wanted_unit AND tenant_id=t)
  OR EXISTS(SELECT 1 FROM jsonb_to_recordset(wanted_entries) x(id uuid,source jsonb,facts jsonb) LEFT JOIN reward_entry e ON e.id=x.id AND e.unit_id=wanted_unit AND e.tenant_id=t
   WHERE e.id IS NULL OR jsonb_typeof(x.source)<>'object' OR jsonb_typeof(x.facts)<>'object'
    OR (x.source-ARRAY['onehr','architecture','confidentialityFloor','confidentialityReason']) IS DISTINCT FROM (e.source-ARRAY['onehr','architecture','confidentialityFloor','confidentialityReason'])
    OR (x.facts-'confidentiality') IS DISTINCT FROM (e.facts-'confidentiality') OR coalesce(x.facts->>'confidentiality','') NOT IN('standard','bg','ec'))
 THEN RAISE EXCEPTION 'The review entries changed while it was being created';END IF;
 UPDATE reward_entry e SET source=x.source,facts=x.facts FROM jsonb_to_recordset(wanted_entries) x(id uuid,source jsonb,facts jsonb) WHERE e.id=x.id AND e.unit_id=wanted_unit AND e.tenant_id=t;
 INSERT INTO reward_governance(tenant_id,unit_id,state) VALUES(t,wanted_unit,wanted_state);
 UPDATE reward_unit SET policy=policy||jsonb_build_object('unitGovernanceDigest',wanted_digest) WHERE id=wanted_unit AND tenant_id=t;
 INSERT INTO reward_governance_public(tenant_id,unit_id,snapshot) VALUES(t,wanted_unit,wanted_snapshot) ON CONFLICT(unit_id) DO UPDATE SET snapshot=excluded.snapshot;
 actual:=app.reward_pat_basis_fingerprint(wanted_unit);
 IF actual IS NULL THEN RAISE EXCEPTION 'Refresh the current unit budget basis';END IF;
 INSERT INTO reward_pat_basis(unit_id,tenant_id,fingerprint,engine_basis,standard_payroll,h_payroll) VALUES(wanted_unit,t,actual,wanted_snapshot->>'basis',p_standard_payroll,p_h_payroll)
  ON CONFLICT(unit_id) DO UPDATE SET fingerprint=excluded.fingerprint,engine_basis=excluded.engine_basis,standard_payroll=excluded.standard_payroll,h_payroll=excluded.h_payroll;
 DELETE FROM app.reward_config_creation_lease WHERE tenant_id=t AND xact_id=txid_current();
END $$;
REVOKE ALL ON FUNCTION app.reward_config_created_unit_source(uuid),app.reward_config_created_unit_complete(uuid,jsonb,jsonb,text,jsonb,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_created_unit_source(uuid),app.reward_config_created_unit_complete(uuid,jsonb,jsonb,text,jsonb,bigint,bigint) TO ai_hr_app;
--> statement-breakpoint
-- 6100 bodies; only the creator without a seat is admitted (activation, the grid's create step) and shown its refusals.
CREATE OR REPLACE FUNCTION app.reward_review_plan_activate(wanted_year integer,wanted_company uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE p reward_plan_year_company%ROWTYPE;actor uuid:=app.current_user_id();
BEGIN
 -- 9f987772: Full on the plan page for the company (Group Rewards, or CTRO and HR Admin as its configuration editor)
 -- makes a ready plan active as part of creating its reviews. The ready row below is the viewer's own: it is
 -- 'own-pay' or 'no-group-rewards', not 'ready', when a creator without a seat may not create that review.
 IF NOT coalesce(app.reward_config_page_allowed(wanted_company,'plans.manage','manage'),false) OR NOT coalesce(app.reward_not_viewing_as(),false) THEN RAISE EXCEPTION 'Current plan creation authority required' USING ERRCODE='42501';END IF;
 SELECT * INTO p FROM reward_plan_year_company WHERE tenant_id=app.current_tenant_id() AND year=wanted_year AND company_id=wanted_company FOR UPDATE;
 IF p.plan_version_id IS NULL OR NOT EXISTS(SELECT 1 FROM app.reward_review_plan_rows(wanted_year)r WHERE r."companyId"=wanted_company AND r.status='ready') THEN RAISE EXCEPTION 'Current ready plan required';END IF;
 UPDATE reward_plan_setup SET state='approved',approved_by=actor,approved_by_person_id=(SELECT person_id FROM app_user WHERE tenant_id=app.current_tenant_id() AND id=actor),approved_at=now(),revision=revision+1,updated_at=now()
 WHERE tenant_id=p.tenant_id AND version_id=p.plan_version_id AND state='draft';
 INSERT INTO reward_plan_company(tenant_id,company_id,year,plan_version_id,salary_version_id,bonus_version_id)VALUES(p.tenant_id,p.company_id,p.year,p.plan_version_id,p.salary_version_id,p.bonus_version_id)
 ON CONFLICT(tenant_id,company_id,year)DO UPDATE SET plan_version_id=excluded.plan_version_id,salary_version_id=excluded.salary_version_id,bonus_version_id=excluded.bonus_version_id;
END $$;
CREATE OR REPLACE FUNCTION app.reward_review_plan_metadata(wanted_year integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 SELECT jsonb_build_object('years',coalesce((SELECT jsonb_agg(year ORDER BY year DESC) FROM reward_plan_year WHERE tenant_id=app.current_tenant_id()),'[]'::jsonb),
 'settings',(SELECT settings FROM reward_plan_year WHERE tenant_id=app.current_tenant_id() AND year=wanted_year),
 'previous',(SELECT jsonb_build_object('year',year,'settings',settings) FROM reward_plan_year WHERE tenant_id=app.current_tenant_id() AND year<wanted_year ORDER BY year DESC LIMIT 1),
 'libraries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'libraryId',l.id,'kind',l.kind,'name',l.name,'version',v.revision,'type',CASE WHEN l.kind='bonus' THEN v.data->>'type' END,'bonusType',CASE WHEN l.kind='bonus' THEN v.data->>'type' END,'tags',l.tags,'groupDefault',l.group_default,'previousLibraryId',l.previous_library_id,'year',l.year) ORDER BY l.kind,l.name,v.revision DESC)
 FROM reward_library l JOIN reward_library_version v ON v.tenant_id=l.tenant_id AND v.library_id=l.id WHERE l.tenant_id=app.current_tenant_id() AND l.year=wanted_year AND v.state='confirmed'),'[]'::jsonb),
 'businessUnits',coalesce((SELECT jsonb_agg(jsonb_build_object('id',business_unit_id,'name',business_unit_name) ORDER BY business_unit_name,business_unit_id) FROM(SELECT DISTINCT business_unit_id,business_unit_name FROM app.reward_review_plan_population(wanted_year,timezone('Asia/Kuala_Lumpur',now())::date))b),'[]'::jsonb),
 'excludedCompanies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name,'reason',CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.currency<>'MYR' THEN 'currency' WHEN r.entity_kind<>'legal_entity' THEN 'grouping' WHEN r.is_test_entity THEN 'test' WHEN x.disposition<>'visible' THEN x.disposition ELSE 'structure' END) ORDER BY c.legal_name,c.id)
 FROM company c LEFT JOIN company_registration_classification r ON r.tenant_id=c.tenant_id AND r.company_id=c.id LEFT JOIN reward_company_classification x ON x.tenant_id=c.tenant_id AND x.company_id=c.id
 WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.id,'plans.manage','library_view')
 AND(c.archived_at IS NOT NULL OR c.currency<>'MYR' OR coalesce(r.entity_kind,'legal_entity')<>'legal_entity' OR coalesce(r.is_test_entity,false) OR coalesce(x.disposition,'visible')<>'visible')),'[]'::jsonb),
 'activePlanTypes',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',company_id,'planType',award_type,'reason',reason)) FROM reward_company_exclusion WHERE tenant_id=app.current_tenant_id() AND year=wanted_year AND ended_at IS NULL AND app.reward_config_page_allowed(company_id,'plans.manage','library_view')),'[]'::jsonb),
 'classificationCompanies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name) ORDER BY c.legal_name,c.id) FROM company c WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.id,'plans.manage','library_view') AND app.reward_admin(c.id)),'[]'::jsonb),
 'classifications',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',c.company_id,'disposition',c.disposition,'canonicalCompanyId',CASE WHEN app.reward_admin(c.canonical_company_id) THEN c.canonical_company_id END,'reason',c.reason,'updatedAt',c.updated_at) ORDER BY c.company_id) FROM reward_company_classification c WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.company_id,'plans.manage','library_view') AND app.reward_admin(c.company_id)),'[]'::jsonb),
 'canClassify',EXISTS(SELECT 1 FROM company c WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.id,'plans.manage','library_view') AND app.reward_admin(c.id)),
 'canCreateYear',app.reward_config_page_allowed(NULL,'plans.manage','manage'),'canEdit',app.reward_config_editor_anywhere() AND app.reward_level_rank(app.reward_actor_page_level('plans.manage'))>=3,
 'canCreateReviews',app.reward_setup_allowed(NULL,'manage') OR (app.reward_config_editor_anywhere() AND app.reward_level_rank(app.reward_actor_page_level('plans.manage'))>=3)) WHERE app.reward_config_page_allowed(NULL,'plans.manage','library_view')
$$;
CREATE OR REPLACE FUNCTION app.reward_review_plan_rows(wanted_year integer) RETURNS TABLE("companyId" uuid,company text,"businessUnitId" uuid,"businessUnit" text,revision integer,"planVersionId" uuid,"planType" text,reason text,"salaryVersionId" uuid,"bonusVersionId" uuid,"salarySuggestion" jsonb,"bonusSuggestion" jsonb,headcount integer,"patEntered" boolean,status text,"canEdit" boolean,"reviewUnitId" uuid,"branchAcknowledged" boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 WITH year_settings AS MATERIALIZED(SELECT settings FROM reward_plan_year WHERE tenant_id=app.current_tenant_id() AND year=wanted_year),
 pat AS MATERIALIZED(SELECT DISTINCT ON(company_id) company_id,inputs FROM reward_pat_version WHERE tenant_id=app.current_tenant_id() AND year=wanted_year AND state='confirmed' ORDER BY company_id,revision DESC),
 rows AS MATERIALIZED(
 SELECT p.company_id AS "companyId",p.company_name AS company,p.business_unit_id AS "businessUnitId",p.business_unit_name AS "businessUnit",coalesce(c.revision,0) AS revision,
 c.plan_version_id AS "planVersionId",coalesce(c.plan_type,exclusion.award_type,'standard') AS "planType",coalesce(c.reason,exclusion.reason,'') AS reason,c.salary_version_id AS "salaryVersionId",c.bonus_version_id AS "bonusVersionId",
 jsonb_build_object('versionId',c.salary_version_id,'source',coalesce(c.salary_source,'none'),'reviewed',coalesce(c.salary_reviewed,false)) AS "salarySuggestion",
 jsonb_build_object('versionId',c.bonus_version_id,'source',coalesce(c.bonus_source,'none'),'reviewed',coalesce(c.bonus_reviewed,false)) AS "bonusSuggestion",
 p.headcount,coalesce(((pat.inputs->>'targetCents')::numeric>0 AND coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NOT NULL),false) AS "patEntered",
 CASE WHEN review.unit_id IS NOT NULL THEN 'reviews-created' WHEN c.plan_type<>'no_awards' AND c.salary_version_id IS NOT NULL AND c.bonus_version_id IS NOT NULL AND c.salary_reviewed AND c.bonus_reviewed AND (pat.inputs->>'targetCents')::numeric>0 AND coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NOT NULL AND EXISTS(SELECT 1 FROM reward_library_version v JOIN reward_library l ON l.id=v.library_id AND l.tenant_id=v.tenant_id WHERE v.tenant_id=c.tenant_id AND v.id=c.salary_version_id AND v.state='confirmed' AND l.kind='salary' AND l.year=wanted_year) AND EXISTS(SELECT 1 FROM reward_library_version v JOIN reward_library l ON l.id=v.library_id AND l.tenant_id=v.tenant_id WHERE v.tenant_id=c.tenant_id AND v.id=c.bonus_version_id AND v.state='confirmed' AND l.kind='bonus' AND l.year=wanted_year AND(v.data->>'type'<>'branch' OR c.branch_acknowledged)) THEN 'ready' ELSE 'draft' END AS status,
 app.reward_config_page_allowed(p.company_id,'plans.manage','manage') AS "canEdit",review.unit_id AS "reviewUnitId",coalesce(c.branch_acknowledged,false) AS "branchAcknowledged"
 FROM app.reward_review_plan_population(wanted_year,coalesce((SELECT (settings->>'snapshotDate')::date FROM year_settings),timezone('Asia/Kuala_Lumpur',now())::date))p
 LEFT JOIN reward_plan_year_company c ON c.tenant_id=app.current_tenant_id() AND c.year=wanted_year AND c.company_id=p.company_id
 LEFT JOIN reward_company_exclusion exclusion ON exclusion.tenant_id=app.current_tenant_id() AND exclusion.company_id=p.company_id AND exclusion.year=wanted_year AND exclusion.ended_at IS NULL
 LEFT JOIN pat ON pat.company_id=p.company_id LEFT JOIN reward_company_year_review review ON review.tenant_id=app.current_tenant_id() AND review.year=wanted_year AND review.company_id=p.company_id
 ),
 -- 9f987772: a creator without a seat (CTRO or HR Admin) sees a ready row as 'own-pay' when the viewer's PERSON would be
 -- in that company's review roster at the snapshot (the creator's org-tag and Business unit rule, over the viewer's own
 -- employments only), as 'no-group-rewards' when no whole-group Group Rewards holder could finish its set-up, and an
 -- uploaded-awards row as 'uploaded-group-rewards' (Group Rewards create those reviews).
 snap AS MATERIALIZED(SELECT coalesce((SELECT (settings->>'snapshotDate')::date FROM year_settings),timezone('Asia/Kuala_Lumpur',now())::date) AS d),
 own_pay AS MATERIALIZED(
 SELECT DISTINCT nullif(x.tags->>'companyId','')::uuid AS company_id,CASE WHEN x.tags->>'status'='legacy' THEN x.business_unit_id ELSE nullif(x.tags->>'businessUnitId','')::uuid END AS business_unit_id
 FROM(SELECT a.business_unit_id,app.reward_config_source_org_tags(e.id,snap.d) AS tags FROM snap
  JOIN app_user viewer ON viewer.id=app.current_user_id() AND viewer.tenant_id=app.current_tenant_id() AND viewer.person_id IS NOT NULL
  JOIN employment e ON e.tenant_id=viewer.tenant_id AND e.person_id=viewer.person_id AND e.import_pending_attempt_id IS NULL AND e.hired_on<=snap.d AND(e.terminated_on IS NULL OR e.terminated_on>snap.d)
  JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=snap.d AND(a.valid_to IS NULL OR a.valid_to>snap.d))x
 WHERE coalesce(x.tags->>'status','pending') IN('legacy','ready')
 ),
 reach AS MATERIALIZED(SELECT app.reward_config_group_rewards_reachable() AS ok)
 SELECT r."companyId",r.company,r."businessUnitId",r."businessUnit",r.revision,r."planVersionId",r."planType",r.reason,r."salaryVersionId",r."bonusVersionId",r."salarySuggestion",r."bonusSuggestion",r.headcount,r."patEntered",
 CASE WHEN r.status='ready' AND r."canEdit" AND NOT coalesce(app.reward_setup_allowed(r."companyId",'manage'),false) THEN
  -- Uploaded awards keep their Group Rewards creator (app.reward_create_uploaded_unit is purpose-owned and seats them).
  CASE WHEN r."planType"='uploaded' THEN 'uploaded-group-rewards'
   WHEN r."planType"<>'standard' THEN r.status
   WHEN EXISTS(SELECT 1 FROM own_pay o WHERE o.company_id=r."companyId" AND o.business_unit_id IS NOT DISTINCT FROM r."businessUnitId") THEN 'own-pay'
   WHEN NOT(SELECT ok FROM reach) THEN 'no-group-rewards' ELSE 'ready' END
 ELSE r.status END,
 r."canEdit",r."reviewUnitId",r."branchAcknowledged"
 FROM rows r
$$;
--> statement-breakpoint
-- Review Set-up, view only, for the creator: the reviews any login of this PERSON created and whose company they still
-- edit. Unit-level set-up progress only: never entries, checks or budget inputs.
CREATE FUNCTION app.reward_config_creator_unit_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 SELECT coalesce(array_agg(u.id ORDER BY u.id),'{}'::uuid[]) FROM public.reward_unit u
 JOIN public.app_user creator ON creator.id=u.created_by AND creator.tenant_id=u.tenant_id
 JOIN public.app_user me ON me.id=app.current_user_id() AND me.tenant_id=u.tenant_id AND me.archived_at IS NULL
 WHERE u.tenant_id=app.current_tenant_id() AND u.kind='annual' AND u.deleted_at IS NULL AND coalesce(app.reward_not_viewing_as(),false)
  AND (u.created_by=me.id OR (me.person_id IS NOT NULL AND creator.person_id=me.person_id))
  AND EXISTS(SELECT 1 FROM public.reward_unit_setup s WHERE s.unit_id=u.id AND s.tenant_id=u.tenant_id)
  AND app.reward_config_editor(u.company_id)
$$;
CREATE POLICY reward_config_creator_governance_read ON reward_governance FOR SELECT TO ai_hr_owner USING(tenant_id=app.current_tenant_id() AND unit_id=ANY((SELECT app.reward_config_creator_unit_ids())::uuid[]));
CREATE POLICY reward_config_creator_history_read ON reward_governance_history FOR SELECT TO ai_hr_owner USING(tenant_id=app.current_tenant_id() AND unit_id=ANY((SELECT app.reward_config_creator_unit_ids())::uuid[]));
CREATE FUNCTION app.reward_config_creator_setup_rows() RETURNS TABLE(unit_id uuid,company_id uuid,company text,business_unit_id uuid,unit text,cycle_id uuid,cycle text,cycle_year integer,snapshot_date date,legacy boolean,year integer,blocked_from text,blocked_to text,view jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 WITH ids AS MATERIALIZED(SELECT unnest(app.reward_config_creator_unit_ids()) AS id),
 history AS MATERIALIZED(
  SELECT h.unit_id,jsonb_agg(jsonb_build_object('id',h.id,'kind',h.kind,'reason',h.reason,'actorName',p.full_name,'at',h.at) ORDER BY h.at DESC,h.id DESC) AS rows
  FROM(SELECT g.unit_id,g.id,g.kind,g.reason,g.actor_id,g.created_at AS at FROM public.reward_governance_history g JOIN ids ON ids.id=g.unit_id WHERE g.tenant_id=app.current_tenant_id() AND g.kind LIKE 'preparation-%'
   UNION ALL SELECT ev.aggregate_id,ev.id,'preparation-invalidated','source-changed',ev.actor_id,ev.occurred_at FROM public.domain_event ev JOIN ids ON ids.id=ev.aggregate_id
   WHERE ev.tenant_id=app.current_tenant_id() AND ev.aggregate_type='reward-unit' AND ev.event_type='reward-unit.preparation-invalidated')h
  LEFT JOIN public.app_user a ON a.id=h.actor_id AND a.tenant_id=app.current_tenant_id() LEFT JOIN public.person p ON p.id=a.person_id AND p.tenant_id=a.tenant_id
  GROUP BY h.unit_id
 )
 SELECT u.id,u.company_id,c.legal_name,u.business_unit_id,coalesce(nullif(trim(b.label),''),b.code),cy.id,cy.name,cy.year,u.snapshot_date,NOT u.preparation_required,(u.policy->>'year')::integer,u.policy->>'blockedFrom',u.policy->>'blockedTo',
  jsonb_build_object('unitId',u.id,'creatorView',true,'required',u.preparation_required,'uploaded',false,'canInspect',false,'setupVisible',false,'isGr',false,
   'released',NOT u.preparation_required OR g.state->'preparation'->>'state'='released','expectedRelease',g.state->'preparation'->'expectedRelease',
   'preparation',jsonb_build_object('state',g.state->'preparation'->'state','expectedRelease',g.state->'preparation'->'expectedRelease','releasedAt',g.state->'preparation'->'releasedAt',
    'steps',coalesce((SELECT jsonb_object_agg(s.key,jsonb_build_object('actorPersonId',s.value->'actorPersonId','at',s.value->'at')) FROM jsonb_each(coalesce(g.state->'preparation'->'steps','{}'::jsonb))s),'{}'::jsonb)),
   'actorNames',coalesce((SELECT jsonb_object_agg(p.id::text,p.full_name) FROM public.person p WHERE p.tenant_id=u.tenant_id AND p.id IN(SELECT (s.value->>'actorPersonId')::uuid FROM jsonb_each(coalesce(g.state->'preparation'->'steps','{}'::jsonb))s)),'{}'::jsonb),
   'history',coalesce(h.rows,'[]'::jsonb))
 FROM ids JOIN public.reward_unit u ON u.id=ids.id AND u.tenant_id=app.current_tenant_id()
 JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id
 JOIN public.reward_cycle cy ON cy.id=u.cycle_id AND cy.tenant_id=u.tenant_id
 LEFT JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id LEFT JOIN history h ON h.unit_id=u.id
$$;
REVOKE ALL ON FUNCTION app.reward_config_creator_unit_ids(),app.reward_config_creator_setup_rows() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_creator_unit_ids(),app.reward_config_creator_setup_rows() TO ai_hr_app;
