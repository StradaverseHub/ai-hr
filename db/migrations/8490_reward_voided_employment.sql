-- Rewards never takes a VOIDED employment into a review or an IR / ER case (8 December 2026). Function bodies and one
-- policy predicate: no table, column, view, grant, owner, signature or data change. Allocated 8490 / idx 11890 / when 1795495008490
-- (docs/MIGRATION-ALLOCATION.md).
--
-- A voided employment (ADR-0157, migration 0676) was created in error by an employee import and reverted. It leaves
-- every ordinary read through employment_rls, but RLS on public.employment is not forced and this definer runs as the
-- table owner, so it saw voided rows. app.reward_source_roster (8270), the roster of the nightly sync, the per-review
-- refresh and the 31 December correction, chose its candidates with no void filter. A voided row keeps hired_on, its
-- company, a live assignment and live compensation (terminated_on stays NULL), so every voided employment of a reviewed
-- company and Business Unit would join that review with its pay, in eligible payroll and both pools. Staging on
-- 7 December 2026 held 1,985 voided employments in two companies, none yet in a review (read-only count).
--
-- app.reward_source_roster (8270): the three public.employment references (candidates, the confidentiality floor's
-- manager and subject) add voided_at IS NULL. The void routines refuse a void while a review entry references the
-- employment; should one be voided anyway, it is no longer in the roster, so the existing "left" computation reports it
-- and the update marks it left (no dates: leftOn = the data date). Every other term, branch and order is 8270's, byte
-- for byte. Guarded by the exact 8270 body.
DO $roster_voided_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc WHERE oid='app.reward_source_roster(uuid,date)'::regprocedure AND prosecdef AND provolatile='v')
   IS DISTINCT FROM '7ecb6acf901b892f1977d2f8af6b75be024e4f5ea7f99462854ddd12b1f30d45' THEN
  RAISE EXCEPTION 'Expected the 8270 app.reward_source_roster body' USING ERRCODE='55000';
 END IF;
END $roster_voided_guard$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_source_roster(p_unit uuid,p_as_of date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();u public.reward_unit%ROWTYPE;yr integer;cands jsonb;roster jsonb;gone jsonb;held boolean:=app.reward_data_sync_runner();
BEGIN
 IF held THEN
  -- The data date is the held run's own (admitted on or before its Kuala Lumpur day), never a caller's choice.
  IF p_as_of IS NULL OR NOT EXISTS(SELECT 1 FROM public.reward_data_sync_run r WHERE r.tenant_id=t AND r.job_id::text=current_setting('app.bulk_job',true) AND r.as_of=p_as_of AND r.state='running')
  THEN RAISE EXCEPTION 'The data date is not the run''s' USING ERRCODE='42501';END IF;
 ELSIF EXISTS(SELECT 1 FROM public.reward_data_sync_run r WHERE r.id=app.reward_data_correction_held() AND r.unit_id=p_unit AND r.as_of=p_as_of) THEN
  -- A late correction (app.reward_data_correction_begin authorized the person): its review, as at 31 December.
  PERFORM set_config('app.reward_roster_unit',p_unit::text,true);
 ELSE
  IF NOT app.reward_source_roster_allowed(p_unit) THEN RAISE EXCEPTION 'Your Rewards role does not permit this action.' USING ERRCODE='42501';END IF;
  -- Never a future date, except a year's final 31 December once that data is taken (the late correction's preview).
  IF p_as_of IS NULL OR (p_as_of>timezone('Asia/Kuala_Lumpur',now())::date
   AND NOT EXISTS(SELECT 1 FROM public.reward_year_data y WHERE y.tenant_id=t AND y.state='final' AND y.final_as_of=p_as_of))
  THEN RAISE EXCEPTION 'The snapshot date cannot be in the future.' USING ERRCODE='22023';END IF;
  PERFORM set_config('app.reward_roster_unit',p_unit::text,true);
 END IF;
 SELECT * INTO u FROM public.reward_unit WHERE tenant_id=t AND id=p_unit AND deleted_at IS NULL AND kind='annual';
 IF u.id IS NULL THEN RETURN jsonb_build_object('blocked','review_changed');END IF;
 yr:=(u.policy->>'year')::integer;
 -- Every employment whose dated company could be this review's (its employer, an assignment's company, or a corrected
 -- earlier company), then the exact dated tags once per employment; kept only when the dated company is the review's.
 SELECT coalesce(jsonb_object_agg(x.id::text,x.tags),'{}'::jsonb) INTO cands FROM(
  SELECT e.id,app.reward_data_sync_org_tags(e.id,p_as_of) AS tags FROM public.employment e
  JOIN public.person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL
  WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.voided_at IS NULL AND e.hired_on<=p_as_of AND (e.terminated_on IS NULL OR e.terminated_on>p_as_of)
  AND (e.company_id=u.company_id OR EXISTS(SELECT 1 FROM public.assignment a WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.company_id=u.company_id)
   OR EXISTS(SELECT 1 FROM public.domain_event ev WHERE ev.tenant_id=e.tenant_id AND ev.subject_employment_id=e.id AND ev.event_type='employment.information.corrected'))) x
 WHERE x.tags->>'companyId'=u.company_id::text;
 IF EXISTS(SELECT 1 FROM jsonb_each(cands) c WHERE coalesce(c.value->>'status','pending') NOT IN('legacy','ready')) THEN
  -- Named, never an invisible omission: up to 50 of the people whose Group structure tag is not confirmed.
  RETURN jsonb_build_object('blocked','structure_pending','people',(SELECT coalesce(jsonb_agg(jsonb_build_object('employeeCode',coalesce(e.employee_code,e.id::text),'name',pe.full_name,'reason',coalesce(c.value->>'reason','pending')) ORDER BY e.employee_code,e.id),'[]'::jsonb)
   FROM (SELECT * FROM jsonb_each(cands) WHERE coalesce(value->>'status','pending') NOT IN('legacy','ready') ORDER BY key LIMIT 50) c JOIN public.employment e ON e.id=c.key::uuid AND e.tenant_id=t JOIN public.person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id));
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(cands) c JOIN public.assignment a ON a.employment_id=c.key::uuid AND a.tenant_id=t
  WHERE (CASE WHEN c.value->>'status'='legacy' THEN a.business_unit_id ELSE nullif(c.value->>'businessUnitId','')::uuid END)=u.business_unit_id
  AND a.valid_from<=p_as_of AND (a.valid_to IS NULL OR a.valid_to>p_as_of) AND a.superseded_at IS NULL GROUP BY c.key HAVING count(*)>1)
 THEN RETURN jsonb_build_object('blocked','overlapping_assignment');END IF;
 WITH base AS MATERIALIZED(
  SELECT e.*,a.id AS assignment_id,a.position_id AS assignment_position_id,j.code AS grade_code,pe.full_name,comp.id AS compensation_id,comp.basic_salary,comp.currency AS comp_currency,comp.pay_mode,comp.valid_from AS pay_from,pr.id AS review_id,pr.overall_rating
  FROM jsonb_each(cands) c JOIN public.employment e ON e.id=c.key::uuid AND e.tenant_id=t
  JOIN public.person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id
  JOIN public.assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id
  LEFT JOIN public.job_grade j ON j.id=e.grade_id AND j.tenant_id=e.tenant_id
  LEFT JOIN LATERAL(SELECT * FROM public.compensation x WHERE x.employment_id=e.id AND x.tenant_id=e.tenant_id AND x.valid_from<=p_as_of AND (x.valid_to IS NULL OR x.valid_to>p_as_of) AND x.superseded_at IS NULL ORDER BY x.valid_from DESC,x.id DESC LIMIT 1) comp ON true
  LEFT JOIN LATERAL(SELECT r.id,r.overall_rating FROM public.performance_review r JOIN public.review_cycle rc ON rc.id=r.cycle_id AND rc.tenant_id=r.tenant_id WHERE r.employment_id=e.id AND r.tenant_id=e.tenant_id AND r.closed_at IS NOT NULL AND rc.period_start<=make_date(yr,12,31) AND rc.period_end>=make_date(yr,1,1) ORDER BY r.closed_at DESC,r.id DESC LIMIT 1) pr ON true
  WHERE (CASE WHEN c.value->>'status'='legacy' THEN a.business_unit_id ELSE nullif(c.value->>'businessUnitId','')::uuid END)=u.business_unit_id
  AND a.valid_from<=p_as_of AND (a.valid_to IS NULL OR a.valid_to>p_as_of) AND a.superseded_at IS NULL),
 floors AS(
  SELECT DISTINCT ON (line.subordinate_employment_id) line.subordinate_employment_id AS employment_id,m.role AS level,line.manager_employment_id
  FROM public.reward_member m JOIN public.app_user au ON au.id=m.user_id AND au.tenant_id=m.tenant_id
  JOIN public.employment manager ON manager.person_id=au.person_id AND manager.tenant_id=au.tenant_id AND manager.import_pending_attempt_id IS NULL AND manager.voided_at IS NULL AND manager.hired_on<=p_as_of AND (manager.terminated_on IS NULL OR p_as_of<manager.terminated_on)
  JOIN public.reporting_line line ON line.manager_employment_id=manager.id AND line.tenant_id=manager.tenant_id AND line.line_type='administrative' AND line.superseded_at IS NULL AND line.valid_from<=p_as_of AND (line.valid_to IS NULL OR p_as_of<line.valid_to)
  JOIN public.employment subject ON subject.id=line.subordinate_employment_id AND subject.tenant_id=m.tenant_id AND subject.company_id=u.company_id AND subject.import_pending_attempt_id IS NULL AND subject.voided_at IS NULL
  WHERE m.unit_id=u.id AND m.tenant_id=t AND m.role IN('bg','ec') AND line.subordinate_employment_id IN(SELECT id FROM base)
  ORDER BY line.subordinate_employment_id,CASE m.role WHEN 'ec' THEN 0 ELSE 1 END,line.manager_employment_id)
 SELECT coalesce(jsonb_object_agg(b.id::text,
  jsonb_build_object('employmentId',b.id,'assignmentId',b.assignment_id,'positionId',b.assignment_position_id,'personId',b.person_id,'compensationId',b.compensation_id,
   'employeeCode',coalesce(b.employee_code,b.id::text),'name',b.full_name,'grade',regexp_replace(coalesce(b.grade_code,''),'^JG[[:space:]]*','','i'),'gradeId',b.grade_id,
   'basicCents',coalesce(round(b.basic_salary*100),0),'currency',coalesce(b.comp_currency,'MYR'),'payMode',coalesce(b.pay_mode,'monthly'),'hiredOn',b.hired_on,'confirmedOn',b.confirmation_date,
   'notice',(b.tender_resignation_date IS NOT NULL AND b.tender_resignation_date<=p_as_of) OR (b.resignation_date IS NOT NULL AND b.resignation_date<=p_as_of),
   'lastPayChange',CASE WHEN b.pay_from>b.hired_on THEN b.pay_from ELSE NULL END,'confirmationPayChange',coalesce(b.pay_from=b.confirmation_date AND b.pay_from>b.hired_on,false),
   'performanceReviewId',b.review_id,'performanceRating',b.overall_rating,
   'payChanges',coalesce((SELECT jsonb_agg(jsonb_build_object('on',x.valid_from,'basicCents',round(x.basic_salary*100),'kind',app.reward_config_snapshot_pay_change_kind(x.id)) ORDER BY x.valid_from,x.id)
    FROM(SELECT cx.*,lag(cx.basic_salary) OVER (ORDER BY cx.valid_from,cx.id) AS prior_basic FROM public.compensation cx WHERE cx.employment_id=b.id AND cx.tenant_id=t AND cx.superseded_at IS NULL) x
    WHERE x.prior_basic IS NOT NULL AND x.basic_salary<>x.prior_basic AND x.valid_from>b.hired_on AND x.valid_from BETWEEN make_date(yr,1,1) AND make_date(yr+1,12,31)),'[]'::jsonb),
   'onehr',(SELECT jsonb_build_object('id',f.id,'reviewId',f.review_id,'cycleId',f.cycle_id,'digest',f.digest,'frozenAt',f.frozen_at,'performance',f.result->'performance','potential',f.result->'potential','talent',f.result->'talent','pip',f.result->'pip','promotion',f.result->'promotion','specialReward',f.result->'specialReward','policyDigest',f.result->'policyDigest','confirmedGrade',f.result->'confirmedGrade','confirmedTitle',f.result->'confirmedTitle','pipReason',f.result->'pipReason','promotionReason',f.result->'promotionReason','specialRewardReason',f.result->'specialRewardReason')
    FROM public.performance_onehr_result f JOIN public.review_cycle oc ON oc.id=f.cycle_id AND oc.tenant_id=f.tenant_id
    WHERE f.tenant_id=t AND f.employment_id=b.id AND (f.result->>'performance' IS NOT NULL OR f.result->>'potential' IS NOT NULL OR f.result->>'pip'='true' OR f.result->>'promotion'='true' OR f.result->>'specialReward'='true') AND extract(year FROM oc.period_end)::integer=yr
    ORDER BY oc.period_end DESC,CASE WHEN (SELECT policy->>'kind' FROM public.performance_onehr_cycle k WHERE k.cycle_id=f.cycle_id)='year_end' THEN 0 ELSE 1 END,f.frozen_at DESC,f.id DESC LIMIT 1),
   'architecture',CASE WHEN b.assignment_position_id IS NULL THEN NULL ELSE app.reward_data_sync_architecture(u.company_id,b.assignment_position_id,p_as_of) END)
  ||coalesce((SELECT jsonb_build_object('confidentialityFloor',fl.level,'confidentialityReason',jsonb_build_object('seat',fl.level,'managerEmploymentId',fl.manager_employment_id)) FROM floors fl WHERE fl.employment_id=b.id),'{}'::jsonb)),'{}'::jsonb)
 INTO roster FROM base b;
 -- The review's people no longer in it: terminated on or before p_as_of, else moved out of the business unit.
 SELECT coalesce(jsonb_object_agg(en.employment_id::text,jsonb_build_object(
  'terminatedOn',CASE WHEN e.terminated_on<=p_as_of THEN e.terminated_on END,
  'movedOn',(SELECT max(a.valid_to) FROM public.assignment a WHERE a.employment_id=en.employment_id AND a.tenant_id=t AND a.business_unit_id=u.business_unit_id AND a.superseded_at IS NULL AND a.valid_to<=p_as_of))),'{}'::jsonb)
 INTO gone FROM public.reward_entry en JOIN public.employment e ON e.id=en.employment_id AND e.tenant_id=en.tenant_id
 WHERE en.unit_id=u.id AND en.tenant_id=t AND NOT roster ? en.employment_id::text AND en.source->>'leftOn' IS NULL;
 IF NOT held THEN PERFORM set_config('app.reward_roster_unit','',true);END IF;
 RETURN jsonb_build_object('roster',roster,'left',gone);
END $$;
--> statement-breakpoint
-- The other definers that WRITE money rows from employment (audit of 8 December 2026: review entries and IR / ER
-- cases). Each gets voided_at IS NULL on the anchors below, inserted into its own installed definition, so owner, ACL,
-- signature, settings and every other byte are kept. Each is guarded by the exact installed body (two are accepted for
-- the creator: 8170's on main, and 8430's, PR 446, which restates the same creator and may apply first) and by the exact
-- anchor count, and the result is checked:
--  - app.reward_config_create_planned_unit (8170 / 8430): the review creator's candidates, its "tagging pending" names
--    and its roster (3 anchors). Its fourth employment reference starts from reward_entry and is unchanged.
--  - app.reward_er_case_save (8410): a new case for a voided employment is refused as not a current employee.
--  - app.reward_er_case_employees (8410): the case employee picker does not list voided people.
DO $voided_money_writers$
DECLARE r record;src text;def text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.reward_config_create_planned_unit(uuid,uuid,uuid)'::regprocedure,
   ARRAY['c4fae2ad9f81caf016580b1a5845cf2523914ef2f7f73fae89c0dbe1deaf4bfd','8205167de797a6cbfa057aaa5c59f39414a1d6bf8680368dcad2670c46ec2ba1'],
   'e.tenant_id=t AND e.import_pending_attempt_id IS NULL',3),
  ('app.reward_er_case_save(uuid,integer,uuid,integer,text,date,boolean,boolean,boolean,text,text,date)'::regprocedure,
   ARRAY['ecc5237792f422749b6187ac435e47d840459295a832791438eac9a087ec982b'],
   'WHERE e.id=p_employment AND e.tenant_id=t',1),
  ('app.reward_er_case_employees(text,date)'::regprocedure,
   ARRAY['73fbcc272ba6c345eb1b025a0aebefec3330c03938d55529f768e05884eeecd7'],
   'WHERE e.tenant_id=t AND e.hired_on<=p_today AND e.blacklisted_at IS NULL',1)
 ) v(fn,shas,anchor,times) LOOP
  SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=r.fn AND prosecdef;
  IF src IS NULL OR NOT encode(sha256(convert_to(src,'UTF8')),'hex')=ANY(r.shas) THEN
   RAISE EXCEPTION 'Expected the reviewed body of %',r.fn USING ERRCODE='55000';
  END IF;
  def:=pg_catalog.pg_get_functiondef(r.fn);
  IF (length(src)-length(replace(src,r.anchor,'')))/length(r.anchor)<>r.times
   OR (length(def)-length(replace(def,r.anchor,'')))/length(r.anchor)<>r.times THEN
   RAISE EXCEPTION 'Expected % voided anchor(s) in %',r.times,r.fn USING ERRCODE='55000';
  END IF;
  EXECUTE replace(def,r.anchor,r.anchor||' AND e.voided_at IS NULL');
  SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=r.fn AND prosecdef;
  IF (length(src)-length(replace(src,'e.voided_at IS NULL','')))/length('e.voided_at IS NULL')<>r.times THEN
   RAISE EXCEPTION 'The voided filter of % did not install',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
END $voided_money_writers$;
--> statement-breakpoint
-- The uploaded-awards roster (app.reward_uploaded_snapshot_roster, 2208) and the bound creator
-- (app.reward_create_planned_unit_bound, 4100) are owned by ai_hr_reward_setup_reader, which the migration owner may not
-- act as (5010), and read employment under this role's policy, which did not hide voided rows. The policy now does, so
-- both stop seeing them with no function change. Guarded by the exact 2205 expression.
DO $setup_reader_voided_guard$
BEGIN
 IF (SELECT pg_catalog.pg_get_expr(polqual,polrelid) FROM pg_catalog.pg_policy WHERE polrelid='public.employment'::regclass AND polname='reward_setup_employment_source')
   IS DISTINCT FROM '((tenant_id = app.current_tenant_id()) AND app.reward_source_employment_scope(id, company_id))' THEN
  RAISE EXCEPTION 'Expected the 2205 reward_setup_employment_source policy' USING ERRCODE='55000';
 END IF;
END $setup_reader_voided_guard$;
--> statement-breakpoint
ALTER POLICY reward_setup_employment_source ON employment USING(tenant_id=app.current_tenant_id() AND voided_at IS NULL AND app.reward_source_employment_scope(id,company_id));
