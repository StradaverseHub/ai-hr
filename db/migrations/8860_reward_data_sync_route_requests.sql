-- Board fc1ce5ce (Rewards › Team Review: Employee Core sync, Refresh data and the 31 Dec cut-off), 8 December 2026.
-- Widens the 182c7136 / 88e26a6f Rewards employee-data sync (migration 8270), the same native system kind and lane:
--  - the nightly run also updates reviews released to the Company CEO or with the BU CEO (draft or bg), keeping their
--    recommendations (facts kept and marked; at bg the BU CEO accepts the update before approving, as for the final run);
--    reviews with Group Rewards, the CTRO or the Executive Chairman and those approved for payroll are not touched;
--  - after the 31 December data is final, a nightly "catch-up" run (as at 31 December) keeps bringing back-dated
--    corrections into reviews still at draft or bg, and stops by itself when none is left;
--  - "Refresh data" on Team Review: anyone who can view an annual review asks for one update of it (one open request per
--    review, none within 10 minutes of the last check); the worker's admission takes one request per call and runs it
--    as the same system kind for that one review (never a tenant loop and never in the page request);
--  - the late correction (one review, with a reason, in the person's transaction) is also open to the CTRO and HR Admin
--    (Rewards) and before the final data (as at today, capped at 31 December);
--  - each reviewed review keeps its last check (when, how, roster and review headcount) for the Team Review sync line
--    and the cycle readiness D01 headcount check; each changed person keeps the source the update wrote;
--  - a deleted (voided) employment leaves the review.
-- Owner decisions (a), (b) and (c) of the plan govern its release (docs/adr/2026-11-30-reward-desk-data-centre-matrices.md).
-- Renumbered from 8560 (owner decision, 8 December 2026: gated reservations go above what has landed); built on main
-- after 8690. The roster (section 8) is restated from 8490's body (voided filters on candidates, manager and subject)
-- and guarded by its exact installed source.
--
-- 1. Runs: two more modes and who asked. The 8270 CHECKs naming the modes are replaced (found by their definition).
ALTER TABLE public.reward_data_sync_run ADD COLUMN requested_by uuid REFERENCES public.app_user(id);
--> statement-breakpoint
DO $$
DECLARE c record;
BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.reward_data_sync_run'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%nightly%' LOOP
  EXECUTE format('ALTER TABLE public.reward_data_sync_run DROP CONSTRAINT %I',c.conname);
 END LOOP;
 IF (SELECT count(*) FROM pg_constraint WHERE conrelid='public.reward_data_sync_run'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%nightly%')<>0 THEN RAISE EXCEPTION '8860: run mode checks not replaced';END IF;
END $$;
--> statement-breakpoint
ALTER TABLE public.reward_data_sync_run ADD CONSTRAINT reward_data_sync_run_mode CHECK(mode IN('nightly','final','correction','catchup','request'));
--> statement-breakpoint
-- The system runs the nightly, final, catch-up and requested runs (its job is their provenance); a person runs only a correction.
ALTER TABLE public.reward_data_sync_run ADD CONSTRAINT reward_data_sync_run_system_modes CHECK((actor_kind='system')=(mode IN('nightly','final','catchup','request')));
--> statement-breakpoint
-- Never after 31 December of the year; the final and catch-up runs are as at 31 December.
ALTER TABLE public.reward_data_sync_run ADD CONSTRAINT reward_data_sync_run_as_of CHECK(as_of<=make_date(year,12,31) AND (mode IN('nightly','request','correction') OR as_of=make_date(year,12,31)));
--> statement-breakpoint
ALTER TABLE public.reward_data_sync_run ADD CONSTRAINT reward_data_sync_run_request CHECK((mode='request')=(requested_by IS NOT NULL) AND (mode<>'request' OR unit_id IS NOT NULL));
--> statement-breakpoint
-- A requested run is not one of the night's attempts.
DROP INDEX public.reward_data_sync_run_system_day;
--> statement-breakpoint
CREATE UNIQUE INDEX reward_data_sync_run_system_day ON public.reward_data_sync_run(tenant_id,year,kl_day,attempt) WHERE actor_kind='system' AND mode<>'request';
--> statement-breakpoint
-- 2. "Refresh data" requests: one open request per review. RLS on, no policy, no application grant (the 8270 pattern):
--    written and read through the definers below. The request carries its cycle and year, so admission reads no review.
CREATE TABLE public.reward_data_sync_request(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 unit_id uuid NOT NULL,
 cycle_id uuid NOT NULL,
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 requested_by uuid NOT NULL REFERENCES public.app_user(id),
 requested_at timestamp with time zone NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','running','done','failed')),
 run_id uuid UNIQUE REFERENCES public.reward_data_sync_run(id),
 finished_at timestamp with time zone,
 CHECK((state='pending')=(run_id IS NULL) OR state='failed'),
 CHECK((state IN('done','failed'))=(finished_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX reward_data_sync_request_open ON public.reward_data_sync_request(tenant_id,unit_id) WHERE state IN('pending','running');
--> statement-breakpoint
CREATE INDEX reward_data_sync_request_pending ON public.reward_data_sync_request(requested_at) WHERE state='pending';
--> statement-breakpoint
CREATE INDEX reward_data_sync_request_unit ON public.reward_data_sync_request(tenant_id,unit_id,requested_at DESC);
--> statement-breakpoint
ALTER TABLE public.reward_data_sync_request ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_data_sync_request FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 3. Each review's last check by a run (one row per review, replaced by the next check): when, which run, the data
--    date, the people Employee Core lists for it (roster_count) and the people still on it (review_count).
CREATE TABLE public.reward_unit_data_check(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 unit_id uuid NOT NULL,
 company_id uuid NOT NULL,
 run_id uuid NOT NULL REFERENCES public.reward_data_sync_run(id),
 mode text NOT NULL CHECK(mode IN('nightly','final','correction','catchup','request')),
 as_of date NOT NULL,
 outcome text NOT NULL CHECK(outcome IN('applied','pending','unchanged')),
 changed_people integer NOT NULL DEFAULT 0 CHECK(changed_people>=0),
 roster_count integer CHECK(roster_count IS NULL OR roster_count>=0),
 review_count integer CHECK(review_count IS NULL OR review_count>=0),
 checked_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,unit_id)
);
--> statement-breakpoint
ALTER TABLE public.reward_unit_data_check ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_unit_data_check FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 4. The source each changed person got (nullable: earlier rows keep only the source they replaced; no backfill).
ALTER TABLE public.reward_entry_source_prior ADD COLUMN after_source jsonb CHECK(after_source IS NULL OR jsonb_typeof(after_source)='object');
--> statement-breakpoint
-- 5. Who may correct one review's data with a reason (plan decision (b)): whole-group Group Rewards (8270), the
--    Matrices maintainers (Group Rewards with the configuration page, HR Admin (Rewards) for the whole group), and the
--    review's own Group Rewards or CTRO seat.
CREATE FUNCTION app.reward_data_correction_allowed(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND (coalesce(app.reward_cycle_readiness_allowed(),false)
  OR coalesce(app.reward_merit_matrix_manage(),false)
  OR (p_unit IS NOT NULL AND EXISTS(SELECT 1 FROM app.reward_roles(p_unit) seat WHERE seat::text IN('gr','ctro'))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_correction_allowed(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_correction_allowed(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_source_roster_allowed(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $f$
 -- The refresh's own authority (service.ts planSourceRefreshTx: a Group Rewards seat on the review, its Refresh capability
 -- or the whole-group set-up delegate) or whole-group Group Rewards (Data Centre, the late correction's preview).
 SELECT app.current_user_id() IS NOT NULL AND (EXISTS(SELECT 1 FROM app.reward_roles(p_unit) seat WHERE seat::text='gr')
  OR coalesce(app.reward_capability(p_unit,'snapshot.refresh'),false) OR app.reward_full_config_delegate_unit() IS NOT DISTINCT FROM p_unit
  OR coalesce(app.reward_cycle_readiness_allowed(),false)
  -- fc1ce5ce: the correction's preview by the CTRO or HR Admin (Rewards).
  OR coalesce(app.reward_data_correction_allowed(p_unit),false))
$f$;
--> statement-breakpoint
-- 6. Admission (8270 section 4) with the requests first and the catch-up runs.
CREATE OR REPLACE FUNCTION app.reward_data_sync_admit(p_at timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE day date:=(p_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date;wanted record;failed record;req record;run uuid:=gen_random_uuid();job uuid:=gen_random_uuid();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND (rolname='ai_hr_owner' OR rolsuper)) OR app.current_user_id() IS NOT NULL THEN RAISE EXCEPTION 'Physical worker required' USING ERRCODE='42501';END IF;
 -- 88e26a6f: one failure notice per tenant, year and night to Group Rewards and HR Admin (the first failed attempt of the
 -- night; later attempts of the same night are marked without another notice). One run per call, never a tenant loop.
 SELECT r.id,r.tenant_id,r.year,r.kl_day,r.attempt,r.mode INTO failed FROM public.reward_data_sync_run r JOIN public.bulk_job j ON j.id=r.job_id
 WHERE r.actor_kind='system' AND r.failure_noticed_at IS NULL AND r.state IN('queued','running') AND j.state IN('failed','cancelled')
 ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED;
 IF failed.id IS NOT NULL THEN
  PERFORM set_config('app.tenant_id',failed.tenant_id::text,true);PERFORM set_config('app.user_id','',true);
  -- fc1ce5ce: a failed "Refresh data" request ends without a notice (the review shows it); the nightly runs go on.
  IF failed.mode='request' THEN
   UPDATE public.reward_data_sync_request SET state='failed',finished_at=now() WHERE run_id=failed.id AND tenant_id=failed.tenant_id AND state='running';
  ELSIF NOT EXISTS(SELECT 1 FROM public.reward_data_sync_run x WHERE x.tenant_id=failed.tenant_id AND x.year=failed.year AND x.kl_day=failed.kl_day AND x.actor_kind='system' AND x.mode<>'request' AND x.failure_noticed_at IS NOT NULL) THEN
   INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
   VALUES(failed.tenant_id,'reward-data-sync',failed.id,'reward-data.sync-failed','system',NULL,jsonb_build_object('year',failed.year,'klDay',failed.kl_day,'attempt',failed.attempt,
    -- The previous night also failed (noticed, nothing synced that night): the notice says the sync is still failing.
    'stillFailing',EXISTS(SELECT 1 FROM public.reward_data_sync_run p WHERE p.tenant_id=failed.tenant_id AND p.year=failed.year AND p.kl_day=failed.kl_day-1
      AND p.actor_kind='system' AND p.mode<>'request' AND p.failure_noticed_at IS NOT NULL)
     AND NOT EXISTS(SELECT 1 FROM public.reward_data_sync_run p WHERE p.tenant_id=failed.tenant_id AND p.year=failed.year AND p.kl_day=failed.kl_day-1
      AND p.actor_kind='system' AND p.mode<>'request' AND p.state IN('done','partial'))));
  END IF;
  UPDATE public.reward_data_sync_run SET failure_noticed_at=now() WHERE id=failed.id;
 END IF;
 -- fc1ce5ce: one pending "Refresh data" request per call, at any hour, oldest first, as the same system kind for that one
 -- review. The request carries its cycle and year; a year whose data is final is read as at 31 December.
 SELECT q.id,q.tenant_id,q.unit_id,q.cycle_id,q.year,q.requested_by,coalesce(d.state,'provisional') AS year_state INTO req
 FROM public.reward_data_sync_request q
 JOIN public.tenant tenant ON tenant.id=q.tenant_id AND tenant.status IN('active','trial')
 LEFT JOIN public.reward_year_data d ON d.tenant_id=q.tenant_id AND d.year=q.year
 WHERE q.state='pending'
 AND EXISTS(SELECT 1 FROM public.tenant_module module WHERE module.tenant_id=q.tenant_id AND module.module_code='rewards' AND module.status IN('active','trial') AND (module.expires_at IS NULL OR module.expires_at>now()))
 ORDER BY q.requested_at,q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
 IF req.id IS NOT NULL THEN
  PERFORM set_config('app.tenant_id',req.tenant_id::text,true);PERFORM set_config('app.user_id','',true);
  IF req.year_state='legacy' THEN
   UPDATE public.reward_data_sync_request SET state='failed',finished_at=now() WHERE id=req.id;
   RETURN NULL;
  END IF;
  INSERT INTO public.reward_data_sync_run(id,tenant_id,year,cycle_id,mode,as_of,kl_day,attempt,job_id,unit_id,requested_by)
  VALUES(run,req.tenant_id,req.year,req.cycle_id,'request',CASE WHEN req.year_state='final' THEN make_date(req.year,12,31) ELSE least(day,make_date(req.year,12,31)) END,day,1,job,req.unit_id,req.requested_by);
  INSERT INTO public.bulk_job(id,tenant_id,kind,created_by,context,operation_key,exclusive_key,input)
  VALUES(job,req.tenant_id,'reward_data_sync',NULL,'{}'::jsonb,run,'native',jsonb_build_object('runId',run));
  INSERT INTO app.bulk_job_seal(job_id,tenant_id,input_digest,plan_digest) VALUES(job,req.tenant_id,app.bulk_job_value_digest(jsonb_build_object('runId',run)),app.bulk_job_value_digest(NULL));
  UPDATE public.reward_data_sync_request SET state='running',run_id=run WHERE id=req.id;
  RETURN job;
 END IF;
 IF (p_at AT TIME ZONE 'Asia/Kuala_Lumpur')::time<'02:00'::time THEN RETURN NULL;END IF;
 SELECT y.tenant_id,y.year,y.cycle_id,coalesce(last.attempt,0)+1 AS attempt,coalesce(d.state,'provisional') AS year_state INTO wanted
 FROM public.reward_year_cycle y
 JOIN public.tenant tenant ON tenant.id=y.tenant_id AND tenant.status IN('active','trial')
 LEFT JOIN public.reward_year_data d ON d.tenant_id=y.tenant_id AND d.year=y.year
 LEFT JOIN LATERAL(SELECT r.attempt,r.state,j.state AS job_state,coalesce(j.finished_at,r.finished_at) AS ended FROM public.reward_data_sync_run r LEFT JOIN public.bulk_job j ON j.id=r.job_id
  WHERE r.tenant_id=y.tenant_id AND r.year=y.year AND r.kl_day=day AND r.actor_kind='system' AND r.mode<>'request' ORDER BY r.attempt DESC LIMIT 1) last ON true
 WHERE (coalesce(d.state,'provisional')='provisional'
  -- fc1ce5ce: after the final data, a catch-up run while a live annual review of the year is still at draft or bg.
  OR d.state='final' AND day>make_date(y.year,12,31) AND EXISTS(SELECT 1 FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
   WHERE u.tenant_id=y.tenant_id AND c.year=y.year AND u.kind='annual' AND u.deleted_at IS NULL AND u.status IN('draft','bg')
   AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id)))
 AND y.year>=extract(year FROM day)::integer-1
 AND EXISTS(SELECT 1 FROM public.tenant_module module WHERE module.tenant_id=y.tenant_id AND module.module_code='rewards' AND module.status IN('active','trial') AND (module.expires_at IS NULL OR module.expires_at>now()))
 AND (last.attempt IS NULL OR (last.job_state IN('failed','cancelled') AND last.attempt<4 AND last.ended<=p_at-interval '1 hour'))
 ORDER BY y.tenant_id,y.year LIMIT 1 FOR UPDATE OF y SKIP LOCKED;
 IF wanted.tenant_id IS NULL THEN RETURN NULL;END IF;
 PERFORM set_config('app.tenant_id',wanted.tenant_id::text,true);PERFORM set_config('app.user_id','',true);
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-data-sync:'||wanted.tenant_id::text||':'||wanted.year::text,0));
 INSERT INTO public.reward_data_sync_run(id,tenant_id,year,cycle_id,mode,as_of,kl_day,attempt,job_id)
 VALUES(run,wanted.tenant_id,wanted.year,wanted.cycle_id,CASE WHEN wanted.year_state='final' THEN 'catchup' WHEN day>make_date(wanted.year,12,31) THEN 'final' ELSE 'nightly' END,
  CASE WHEN day>make_date(wanted.year,12,31) THEN make_date(wanted.year,12,31) ELSE day END,day,wanted.attempt,job)
 ON CONFLICT(tenant_id,year,kl_day,attempt) WHERE actor_kind='system' AND mode<>'request' DO NOTHING;
 IF NOT FOUND THEN RETURN NULL;END IF;
 INSERT INTO public.bulk_job(id,tenant_id,kind,created_by,context,operation_key,exclusive_key,input)
 VALUES(job,wanted.tenant_id,'reward_data_sync',NULL,'{}'::jsonb,run,'native',jsonb_build_object('runId',run));
 INSERT INTO app.bulk_job_seal(job_id,tenant_id,input_digest,plan_digest) VALUES(job,wanted.tenant_id,app.bulk_job_value_digest(jsonb_build_object('runId',run)),app.bulk_job_value_digest(NULL));
 RETURN job;
END $$;
--> statement-breakpoint
-- 7. The run's reviews (8270 section 5): every run but the final one updates the reviews still at draft (being prepared
--    or with the Company CEO) or with the BU CEO; a requested run only its own review; the final run covers every one.
CREATE OR REPLACE FUNCTION app.reward_data_sync_begin(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r public.reward_data_sync_run%ROWTYPE;result jsonb;
BEGIN
 IF NOT app.reward_data_sync_runner() THEN RAISE EXCEPTION 'Rewards data sync runner required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND job_id::text=current_setting('app.bulk_job',true);
 IF r.id IS NULL THEN RAISE EXCEPTION 'Rewards data sync run not found' USING ERRCODE='42501';END IF;
 UPDATE public.reward_data_sync_run SET state='running',started_at=coalesce(started_at,now()) WHERE id=r.id AND state IN('queued','running');
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.id,'companyId',x.company_id,'apply',x.apply) ORDER BY x.id),'[]'::jsonb) INTO result FROM(
  SELECT u.id,u.company_id,u.status IN('draft','bg') AS apply
  FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
  WHERE u.tenant_id=t AND c.year=r.year AND u.kind='annual' AND u.deleted_at IS NULL AND (r.mode<>'request' OR u.id=r.unit_id)
  AND u.status IN('draft','bg','gr','ctro','ec','approved','posted')
  AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id)) x
 WHERE x.apply OR r.mode='final';
 RETURN jsonb_build_object('runId',r.id,'year',r.year,'mode',r.mode,'asOf',r.as_of,'units',result);
END $$;
--> statement-breakpoint
-- 8. The roster (8490's body) without deleted (voided) employment records; a deleted record on the review leaves it.
DO $roster_8490_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc WHERE oid='app.reward_source_roster(uuid,date)'::regprocedure AND prosecdef AND provolatile='v')
   IS DISTINCT FROM '2292bbd49a488235604e5c129bf8f6fd5bc73a13bab85de16b2f115c32f0da65' THEN
  RAISE EXCEPTION 'Expected the 8490 app.reward_source_roster body' USING ERRCODE='55000';
 END IF;
END $roster_8490_guard$;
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
 -- The review's people no longer in it: terminated on or before p_as_of, else moved out of the business unit, else
 -- (fc1ce5ce) their employment record was deleted (voided).
 SELECT coalesce(jsonb_object_agg(en.employment_id::text,jsonb_build_object(
  'terminatedOn',CASE WHEN e.terminated_on<=p_as_of THEN e.terminated_on END,
  'movedOn',(SELECT max(a.valid_to) FROM public.assignment a WHERE a.employment_id=en.employment_id AND a.tenant_id=t AND a.business_unit_id=u.business_unit_id AND a.superseded_at IS NULL AND a.valid_to<=p_as_of))
  ||CASE WHEN e.voided_at IS NOT NULL THEN jsonb_build_object('deletedOn',least(timezone('Asia/Kuala_Lumpur',e.voided_at)::date,p_as_of)) ELSE '{}'::jsonb END),'{}'::jsonb)
 INTO gone FROM public.reward_entry en JOIN public.employment e ON e.id=en.employment_id AND e.tenant_id=en.tenant_id
 WHERE en.unit_id=u.id AND en.tenant_id=t AND NOT roster ? en.employment_id::text AND en.source->>'leftOn' IS NULL;
 IF NOT held THEN PERFORM set_config('app.reward_roster_unit','',true);END IF;
 RETURN jsonb_build_object('roster',roster,'left',gone);
END $$;
--> statement-breakpoint
-- 9. A review's last check (internal: only the recorder below calls it).
CREATE FUNCTION app.reward_unit_data_check_put(p_run public.reward_data_sync_run,p_unit uuid,p_company uuid,p_outcome text,p_changed integer,p_roster integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO public.reward_unit_data_check(tenant_id,unit_id,company_id,run_id,mode,as_of,outcome,changed_people,roster_count,review_count,checked_at)
 VALUES(p_run.tenant_id,p_unit,p_company,p_run.id,p_run.mode,p_run.as_of,p_outcome,greatest(coalesce(p_changed,0),0),p_roster,
  (SELECT count(*)::integer FROM public.reward_entry e WHERE e.unit_id=p_unit AND e.tenant_id=p_run.tenant_id AND e.source->>'leftOn' IS NULL),now())
 ON CONFLICT(tenant_id,unit_id) DO UPDATE SET company_id=excluded.company_id,run_id=excluded.run_id,mode=excluded.mode,as_of=excluded.as_of,outcome=excluded.outcome,
  changed_people=excluded.changed_people,roster_count=excluded.roster_count,review_count=excluded.review_count,checked_at=excluded.checked_at
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_data_check_put(public.reward_data_sync_run,uuid,uuid,text,integer,integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 10. One review's outcome (8270 section 7): the run's scope rule above, the source each changed person got, and the
--     review's last check (the people Employee Core lists, "_roster", is taken out of the stored counts).
CREATE OR REPLACE FUNCTION app.reward_data_sync_record(p_run uuid,p_unit uuid,p_revision integer,p_stage text,p_reason text,p_changes jsonb,p_counts jsonb,p_projection jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r public.reward_data_sync_run%ROWTYPE;u public.reward_unit%ROWTYPE;people integer;n integer:=0;m integer:=0;
 actual text;released boolean;fp text;who_type public.actor_type;who uuid;cnt jsonb:=coalesce(p_counts,'{}'::jsonb)-'_roster';roster_n integer;
BEGIN
 IF app.reward_data_sync_runner() THEN
  SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND job_id::text=current_setting('app.bulk_job',true) AND state='running';
  who_type:='system';
 ELSIF app.reward_data_correction_held() IS NOT DISTINCT FROM p_run THEN
  SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND actor_kind='user' AND state='running' AND unit_id=p_unit;
  who_type:='user';who:=r.actor_id;
 END IF;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Rewards data sync run not found' USING ERRCODE='42501';END IF;
 IF p_stage IS NULL OR p_stage NOT IN('open','route','settled') OR jsonb_typeof(coalesce(p_changes,'[]'::jsonb))<>'array' OR jsonb_typeof(coalesce(p_counts,'{}'::jsonb))<>'object'
  OR (p_counts ? '_roster' AND (jsonb_typeof(p_counts->'_roster')<>'number' OR (p_counts->>'_roster')::numeric NOT BETWEEN 0 AND 1000000))
  OR (p_reason IS NOT NULL AND p_reason NOT IN('structure_pending','overlapping_assignment','review_changed','other'))
  OR (p_projection IS NOT NULL AND (p_stage<>'route' OR jsonb_typeof(p_projection->'snapshot')<>'object' OR coalesce(p_projection->'snapshot'->>'basis','') !~ '^[0-9a-f]{64}$'
   OR jsonb_typeof(p_projection->'standardPayrollCents')<>'number' OR jsonb_typeof(p_projection->'hPayrollCents')<>'number'
   OR (p_projection->>'standardPayrollCents')::numeric NOT BETWEEN 0 AND 9007199254740991 OR (p_projection->>'hPayrollCents')::numeric NOT BETWEEN 0 AND 9007199254740991))
 THEN RAISE EXCEPTION 'Invalid Rewards data sync outcome' USING ERRCODE='22023';END IF;
 roster_n:=(p_counts->>'_roster')::numeric::integer;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL AND kind='annual' FOR UPDATE NOWAIT;
 IF u.id IS NULL THEN RETURN 0;END IF;
 released:=coalesce((SELECT g.state->'preparation'->>'state' FROM public.reward_governance g WHERE g.unit_id=u.id AND g.tenant_id=t),'preparing')='released';
 actual:=CASE WHEN EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t) OR u.status NOT IN('draft','bg','gr','ctro','ec','approved','posted') THEN 'other'
  WHEN u.status IN('approved','posted') THEN 'settled' WHEN u.status='draft' AND u.preparation_required AND NOT released THEN 'open' ELSE 'route' END;
 -- fc1ce5ce: every run but the final one and a correction updates only reviews at draft or bg.
 IF actual<>p_stage OR u.revision<>p_revision OR (r.mode IN('nightly','catchup','request') AND u.status NOT IN('draft','bg')) THEN
  -- Opened, approved or edited since the planner read it: nothing is written; the next run reads it again.
  INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,reason,stage_at_apply,applied) VALUES(t,r.id,u.id,u.company_id,'failed','review_changed',u.status,false) ON CONFLICT(run_id,unit_id) DO NOTHING;
  RETURN 0;
 END IF;
 IF p_reason IS NOT NULL THEN
  INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,reason,stage_at_apply,applied) VALUES(t,r.id,u.id,u.company_id,'failed',p_reason,u.status,false) ON CONFLICT(run_id,unit_id) DO NOTHING;
  RETURN 0;
 END IF;
 people:=jsonb_array_length(coalesce(p_changes,'[]'::jsonb));
 IF people=0 THEN
  IF actual<>'settled' THEN UPDATE public.reward_unit SET snapshot_date=r.as_of WHERE id=u.id AND tenant_id=t AND snapshot_date IS DISTINCT FROM r.as_of AND (r.mode NOT IN('nightly','request','correction') OR snapshot_date<r.as_of);END IF;
  PERFORM app.reward_unit_data_check_put(r,u.id,u.company_id,'unchanged',0,roster_n);
  RETURN 0;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_changes) x(entry_id uuid,fresh boolean,employment_id uuid,source jsonb,facts jsonb,recommendation jsonb,categories jsonb)
  WHERE x.entry_id IS NULL OR x.fresh IS NULL OR x.employment_id IS NULL OR jsonb_typeof(x.source)<>'object' OR x.source->>'employmentId' IS DISTINCT FROM x.employment_id::text
   OR jsonb_typeof(x.categories)<>'array' OR (actual<>'settled' AND jsonb_typeof(x.facts)<>'object') OR (actual<>'settled' AND x.fresh AND jsonb_typeof(x.recommendation)<>'object'))
 OR (SELECT count(DISTINCT x.employment_id) FROM jsonb_to_recordset(p_changes) x(employment_id uuid))<>people
 THEN RAISE EXCEPTION 'Invalid Rewards data sync changes' USING ERRCODE='22023';END IF;
 -- The earlier source of each changed person (null for someone who joined), with their name and code for the list.
 INSERT INTO public.reward_entry_source_prior(tenant_id,run_id,unit_id,company_id,entry_id,employment_id,person_id,employee_code,person_name,prior_source,categories,applied,after_source)
 SELECT t,r.id,u.id,u.company_id,CASE WHEN e.id IS NOT NULL OR actual<>'settled' THEN x.entry_id END,x.employment_id,nullif(x.source->>'personId','')::uuid,
  left(coalesce(x.source->>'employeeCode',''),100),left(coalesce(x.source->>'name',''),300),e.source,ARRAY(SELECT jsonb_array_elements_text(x.categories)),actual<>'settled',x.source
 FROM jsonb_to_recordset(p_changes) x(entry_id uuid,fresh boolean,employment_id uuid,source jsonb,categories jsonb)
 LEFT JOIN public.reward_entry e ON NOT x.fresh AND e.id=x.entry_id AND e.unit_id=u.id AND e.tenant_id=t AND e.employment_id=x.employment_id;
 IF actual='settled' THEN
  INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,stage_at_apply,changed_people,counts,applied)
  VALUES(t,r.id,u.id,u.company_id,'pending',u.status,people,cnt,false) ON CONFLICT(run_id,unit_id) DO NOTHING;
  PERFORM app.reward_unit_data_check_put(r,u.id,u.company_id,'pending',people,roster_n);
  RETURN people;
 END IF;
 UPDATE public.reward_entry e SET source=x.source,facts=x.facts,updated_at=now()
 FROM jsonb_to_recordset(p_changes) x(entry_id uuid,fresh boolean,employment_id uuid,source jsonb,facts jsonb) WHERE NOT x.fresh AND e.id=x.entry_id AND e.unit_id=u.id AND e.tenant_id=t AND e.employment_id=x.employment_id;
 GET DIAGNOSTICS n=ROW_COUNT;
 INSERT INTO public.reward_entry(id,tenant_id,unit_id,employment_id,source,facts,recommendation)
 SELECT x.entry_id,t,u.id,x.employment_id,x.source,x.facts,x.recommendation FROM jsonb_to_recordset(p_changes) x(entry_id uuid,fresh boolean,employment_id uuid,source jsonb,facts jsonb,recommendation jsonb) WHERE x.fresh;
 GET DIAGNOSTICS m=ROW_COUNT;
 IF n+m<>people THEN RAISE EXCEPTION 'The review changed while it was being updated' USING ERRCODE='40001';END IF;
 UPDATE public.reward_unit SET snapshot_date=r.as_of,revision=revision+1,approved_digest=CASE WHEN actual='open' THEN NULL ELSE approved_digest END,updated_at=now() WHERE id=u.id AND tenant_id=t;
 IF p_projection IS NOT NULL THEN
  -- The engine's budget snapshot of the updated entries (no stale-basis block at an approver's step).
  UPDATE public.reward_governance_public SET snapshot=p_projection->'snapshot' WHERE unit_id=u.id AND tenant_id=t;
  IF EXISTS(SELECT 1 FROM public.reward_unit_setup s WHERE s.unit_id=u.id AND s.tenant_id=t) THEN
   fp:=app.reward_pat_basis_fingerprint(u.id);
   IF fp IS NOT NULL THEN
    INSERT INTO public.reward_pat_basis(unit_id,tenant_id,fingerprint,engine_basis,standard_payroll,h_payroll)
    VALUES(u.id,t,fp,p_projection->'snapshot'->>'basis',(p_projection->>'standardPayrollCents')::bigint,(p_projection->>'hPayrollCents')::bigint)
    ON CONFLICT(unit_id) DO UPDATE SET fingerprint=excluded.fingerprint,engine_basis=excluded.engine_basis,standard_payroll=excluded.standard_payroll,h_payroll=excluded.h_payroll,updated_at=now();
   END IF;
  END IF;
 END IF;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-unit',u.id,'reward-unit.sources-refreshed',who_type,who,jsonb_build_object('revision',u.revision+1,'from',u.snapshot_date,'asOf',r.as_of,'counts',cnt,'changed',people,'runId',r.id,'mode',r.mode));
 IF actual='route' THEN
  -- Everyone on the review's route is told (core/notification-registry.ts); counts only, no names or pay.
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  VALUES(t,'reward-unit',u.id,'reward-unit.data-updated',who_type,who,jsonb_build_object('runId',r.id,'mode',r.mode,'asOf',r.as_of,'changed',people,'stage',u.status,'acceptRequired',u.status IN('bg','gr','ctro','ec')));
 END IF;
 INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,stage_at_apply,changed_people,counts,applied,needs_accept,revision_after)
 VALUES(t,r.id,u.id,u.company_id,'applied',u.status,people,cnt,true,actual='route' AND u.status IN('bg','gr','ctro','ec'),u.revision+1) ON CONFLICT(run_id,unit_id) DO NOTHING;
 PERFORM app.reward_unit_data_check_put(r,u.id,u.company_id,'applied',people,roster_n);
 RETURN people;
END $$;
--> statement-breakpoint
-- 11. The run's end (8270 section 8): a requested run closes its request and is recorded under the person who asked;
--     the catch-up and requested runs are named in Activity.
CREATE OR REPLACE FUNCTION app.reward_data_sync_finish(p_run uuid,p_reviews integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r public.reward_data_sync_run%ROWTYPE;c record;cycle_name text;company_name text;lines jsonb;outcome_state text;person uuid;
BEGIN
 IF app.reward_data_sync_runner() THEN
  SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND job_id::text=current_setting('app.bulk_job',true) FOR UPDATE;
 ELSIF app.reward_data_correction_held() IS NOT DISTINCT FROM p_run THEN
  SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND actor_kind='user' FOR UPDATE;
 END IF;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Rewards data sync run not found' USING ERRCODE='42501';END IF;
 IF r.state IN('done','partial') THEN RETURN jsonb_build_object('state',r.state);END IF;
 SELECT count(*) FILTER(WHERE x.outcome='applied') AS changed,coalesce(sum(x.changed_people) FILTER(WHERE x.outcome='applied'),0) AS records,
  count(*) FILTER(WHERE x.outcome='failed') AS failed,count(*) FILTER(WHERE x.outcome='pending') AS pending INTO c
 FROM public.reward_unit_data_update x WHERE x.run_id=r.id AND x.tenant_id=t;
 outcome_state:=CASE WHEN c.failed>0 THEN 'partial' ELSE 'done' END;
 UPDATE public.reward_data_sync_run SET state=outcome_state,finished_at=now(),reviews=greatest(p_reviews,0),
  changed_reviews=c.changed,changed_records=c.records,failed_reviews=c.failed,pending_reviews=c.pending WHERE id=r.id;
 IF r.mode='final' THEN
  INSERT INTO public.reward_year_data(tenant_id,year,state,final_as_of,final_at,final_run_id) VALUES(t,r.year,'final',r.as_of,now(),r.id)
  ON CONFLICT(tenant_id,year) DO UPDATE SET state='final',final_as_of=excluded.final_as_of,final_at=excluded.final_at,final_run_id=excluded.final_run_id WHERE reward_year_data.state='provisional';
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  VALUES(t,'reward-data-sync',r.id,'reward-data.final-taken','system',NULL,jsonb_build_object('year',r.year,'asOf',r.as_of,'changedReviews',c.changed,'changedRecords',c.records,'pendingReviews',c.pending,'failedReviews',c.failed));
 END IF;
 SELECT name INTO cycle_name FROM public.reward_cycle WHERE id=r.cycle_id AND tenant_id=t;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',x.unit_id,'label',co.legal_name,'before','',
  'after',CASE x.outcome WHEN 'applied' THEN x.changed_people||' changed' WHEN 'pending' THEN x.changed_people||' differ (approved for payroll, not applied)' ELSE 'Not updated: '||x.reason END) ORDER BY co.legal_name,x.unit_id),'[]'::jsonb)
 INTO lines FROM (SELECT * FROM public.reward_unit_data_update WHERE run_id=r.id AND tenant_id=t ORDER BY unit_id LIMIT 200) x JOIN public.company co ON co.id=x.company_id AND co.tenant_id=t;
 IF r.actor_kind='user' THEN
  SELECT co.legal_name INTO company_name FROM public.reward_unit u JOIN public.company co ON co.id=u.company_id AND co.tenant_id=u.tenant_id WHERE u.id=r.unit_id AND u.tenant_id=t;
  SELECT a.person_id INTO person FROM public.app_user a WHERE a.id=r.actor_id AND a.tenant_id=t;
  PERFORM set_config('app.reward_data_correction','',true);
 ELSIF r.mode='request' THEN
  -- fc1ce5ce: "Refresh data" is recorded under the person who asked for it.
  SELECT co.legal_name INTO company_name FROM public.reward_unit u JOIN public.company co ON co.id=u.company_id AND co.tenant_id=u.tenant_id WHERE u.id=r.unit_id AND u.tenant_id=t;
  SELECT a.person_id INTO person FROM public.app_user a WHERE a.id=r.requested_by AND a.tenant_id=t;
  UPDATE public.reward_data_sync_request SET state=CASE WHEN outcome_state='done' THEN 'done' ELSE 'failed' END,finished_at=now() WHERE run_id=r.id AND tenant_id=t AND state='running';
 END IF;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id)
 VALUES(t,'preparation',CASE r.mode WHEN 'final' THEN 'data-final' WHEN 'correction' THEN 'data-refresh' WHEN 'request' THEN 'data-request' ELSE 'data-sync' END,r.cycle_id,
  left((CASE r.mode WHEN 'final' THEN '31 Dec data taken · ' WHEN 'correction' THEN (CASE WHEN r.as_of=make_date(r.year,12,31) THEN '31 Dec data refreshed · ' ELSE 'Employee data refreshed · ' END)||coalesce(company_name,'')||' · '
   WHEN 'request' THEN 'Employee data refreshed · '||coalesce(company_name,'')||' · ' WHEN 'catchup' THEN 'Back-dated corrections · ' ELSE 'Employee data sync · ' END)||coalesce(cycle_name,'Rewards '||r.year),300),
  coalesce((SELECT array_agg(DISTINCT x.company_id) FROM public.reward_unit_data_update x WHERE x.run_id=r.id AND x.tenant_id=t),'{}'),r.as_of::text,CASE WHEN r.mode='request' THEN 'user' ELSE r.actor_kind END,
  CASE WHEN r.actor_kind='user' THEN r.actor_id WHEN r.mode='request' THEN r.requested_by END,CASE WHEN r.actor_kind='user' OR r.mode='request' THEN person END,
  CASE r.mode WHEN 'final' THEN 'Employee data taken as at '||r.as_of||' from Employee Core (final data).' WHEN 'correction' THEN r.reason
   WHEN 'request' THEN 'Refresh data on Team Review: employee data from Employee Core as at '||r.as_of||'.'
   WHEN 'catchup' THEN 'Back-dated corrections from Employee Core after the final data, data as at '||r.as_of||'.'
   ELSE 'Nightly employee data sync from Employee Core, data as at '||r.as_of||'.' END,
  false,least(c.records,100000),jsonb_build_object('area','preparation','itemLabel',coalesce(cycle_name,'Rewards '||r.year),'changedCount',least(c.records,100000),'affected','[]'::jsonb,'highImpact','[]'::jsonb,
   'lines',lines,'reviews',greatest(p_reviews,0),'changedReviews',c.changed,'failedReviews',c.failed,'pendingReviews',c.pending,'runId',r.id,'mode',r.mode),
  CASE WHEN r.actor_kind='user' OR r.mode='request' THEN r.unit_id END);
 RETURN jsonb_build_object('state',outcome_state,'changedReviews',c.changed,'changedRecords',c.records,'failedReviews',c.failed,'pendingReviews',c.pending);
END $$;
--> statement-breakpoint
-- 12. The Data Centre status line (8270 section 9) follows the nightly runs, not one review's request.
CREATE OR REPLACE FUNCTION app.reward_data_sync_status(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH c AS(SELECT y.year FROM public.reward_cycle y WHERE y.tenant_id=app.current_tenant_id() AND y.id=p_cycle AND app.current_user_id() IS NOT NULL),
 latest AS(SELECT r.*,j.state AS job_state,coalesce(j.finished_at,r.finished_at) AS ended FROM c JOIN public.reward_data_sync_run r ON r.tenant_id=app.current_tenant_id() AND r.year=c.year AND r.actor_kind='system' AND r.mode<>'request'
  LEFT JOIN public.bulk_job j ON j.id=r.job_id ORDER BY r.created_at DESC,r.attempt DESC LIMIT 1),
 ok AS(SELECT r.* FROM c JOIN public.reward_data_sync_run r ON r.tenant_id=app.current_tenant_id() AND r.year=c.year AND r.actor_kind='system' AND r.mode<>'request' WHERE r.state IN('done','partial') ORDER BY r.finished_at DESC LIMIT 1),
 d AS(SELECT d.* FROM c JOIN public.reward_year_data d ON d.tenant_id=app.current_tenant_id() AND d.year=c.year)
 SELECT jsonb_build_object('year',c.year,
  'state',coalesce((SELECT d.state FROM d),'provisional'),
  'finalAt',(SELECT d.final_at FROM d),
  'canCorrect',coalesce((SELECT d.state FROM d),'provisional')='final' AND coalesce(app.reward_cycle_readiness_allowed(),false),
  'latest',(SELECT jsonb_build_object('mode',l.mode,'attempt',l.attempt,'klDay',l.kl_day,'asOf',l.as_of,'endedAt',l.ended,
   'state',CASE WHEN l.job_state IN('failed','cancelled') THEN 'failed' WHEN l.state IN('queued','running') THEN 'running' ELSE l.state END) FROM latest l),
  'lastSynced',(SELECT jsonb_build_object('at',o.finished_at,'asOf',o.as_of,'mode',o.mode,'state',o.state,'failedReviews',o.failed_reviews,'changedRecords',o.changed_records,
   'notSynced',CASE WHEN coalesce(app.reward_cycle_readiness_allowed(),false) THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('company',co.legal_name,'reason',x.reason) ORDER BY co.legal_name),'[]'::jsonb)
    FROM public.reward_unit_data_update x JOIN public.company co ON co.id=x.company_id AND co.tenant_id=x.tenant_id WHERE x.run_id=o.id AND x.tenant_id=o.tenant_id AND x.outcome='failed') ELSE '[]'::jsonb END) FROM ok o))
 FROM c
$$;
--> statement-breakpoint
-- 13. The review's latest applied update (8270 section 10) from any run (fc1ce5ce: the nightly and requested runs too).
CREATE OR REPLACE FUNCTION app.reward_data_update_view(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('runId',d.run_id,'mode',r.mode,'asOf',r.as_of,'at',d.created_at,'changed',d.changed_people,'counts',d.counts,'stage',d.stage_at_apply,
  'needsAccept',d.needs_accept,'acceptedAt',d.accepted_at,'acceptedBy',(SELECT p.full_name FROM public.app_user a JOIN public.person p ON p.id=a.person_id AND p.tenant_id=a.tenant_id WHERE a.id=d.accepted_by),
  'pendingAccept',d.needs_accept AND d.accepted_at IS NULL AND u.status=d.stage_at_apply AND u.revision=d.revision_after
   AND NOT EXISTS(SELECT 1 FROM public.reward_decision dc WHERE dc.unit_id=u.id AND dc.tenant_id=u.tenant_id AND dc.created_at>d.created_at),
  'people',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',p.employment_id,'entryId',p.entry_id,'categories',to_jsonb(p.categories),'prior',p.prior_source,'leftDeleted',p.after_source->>'leftReason'='deleted') ORDER BY p.employee_code,p.employment_id),'[]'::jsonb)
   FROM public.reward_entry_source_prior p WHERE p.run_id=d.run_id AND p.unit_id=d.unit_id AND p.tenant_id=d.tenant_id AND p.applied))
 FROM public.reward_unit u
 JOIN LATERAL(SELECT x.* FROM public.reward_unit_data_update x JOIN public.reward_data_sync_run y ON y.id=x.run_id AND y.tenant_id=x.tenant_id
  WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id AND x.outcome='applied' ORDER BY x.created_at DESC LIMIT 1) d ON true
 JOIN public.reward_data_sync_run r ON r.id=d.run_id AND r.tenant_id=d.tenant_id
 WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND app.current_user_id() IS NOT NULL AND app.reward_capability(u.id,'review.view')
$$;
--> statement-breakpoint
-- 14. The Team Review sync line and the "Refresh data" status poll (one statement each, in the review read or alone):
--     the year's data state, the review's last check, its latest request and what the viewer may do. No pay, no names.
CREATE FUNCTION app.reward_unit_sync_state(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('year',c.year,'yearState',coalesce(d.state,'provisional'),'finalAt',d.final_at,'dataDate',u.snapshot_date,
  'checkedAt',k.checked_at,'checkedMode',k.mode,'checkedAsOf',k.as_of,'checkedOutcome',k.outcome,
  'request',(SELECT jsonb_build_object('state',q.state,'requestedAt',q.requested_at,'finishedAt',q.finished_at) FROM public.reward_data_sync_request q
   WHERE q.unit_id=u.id AND q.tenant_id=u.tenant_id ORDER BY q.requested_at DESC,q.id DESC LIMIT 1),
  'inScope',u.status IN('draft','bg') AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id),
  'canCorrect',u.status IN('draft','bg','gr','ctro','ec','approved','posted') AND coalesce(d.state,'provisional')<>'legacy' AND app.reward_not_viewing_as() AND coalesce(app.reward_data_correction_allowed(u.id),false)
   AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id))
 FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
 LEFT JOIN public.reward_year_data d ON d.tenant_id=u.tenant_id AND d.year=c.year
 LEFT JOIN public.reward_unit_data_check k ON k.tenant_id=u.tenant_id AND k.unit_id=u.id
 WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND u.kind='annual' AND app.current_user_id() IS NOT NULL
  AND coalesce(app.reward_capability(u.id,'review.view'),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_sync_state(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_unit_sync_state(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 15. "Refresh data": anyone who can view the annual review (not viewing as someone else) asks for one update of it.
--     Only reviews the sync updates (draft or bg, not uploaded, not a legacy year). One open request per review; within
--     10 minutes of its last check the review is already up to date. Returns the request's state; never runs the update.
CREATE FUNCTION app.reward_data_sync_request(p_unit uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u public.reward_unit%ROWTYPE;yr integer;cyc uuid;ystate text;checked timestamptz;q public.reward_data_sync_request%ROWTYPE;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT app.principal_snapshot_current() OR NOT app.reward_not_viewing_as() THEN RAISE EXCEPTION 'Your Rewards role does not permit this action.' USING ERRCODE='42501';END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL AND kind='annual';
 IF u.id IS NULL OR NOT coalesce(app.reward_capability(u.id,'review.view'),false) THEN RAISE EXCEPTION 'Your Rewards role does not permit this action.' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t) THEN RAISE EXCEPTION 'This review cannot be refreshed from Employee Core.' USING ERRCODE='22023';END IF;
 IF u.status NOT IN('draft','bg') THEN RAISE EXCEPTION 'This review is past the BU CEO. Its data changes only through a correction with a reason.' USING ERRCODE='22023';END IF;
 SELECT c.id,c.year INTO cyc,yr FROM public.reward_cycle c WHERE c.id=u.cycle_id AND c.tenant_id=t;
 SELECT coalesce((SELECT d.state FROM public.reward_year_data d WHERE d.tenant_id=t AND d.year=yr),'provisional') INTO ystate;
 IF ystate='legacy' THEN RAISE EXCEPTION 'This year''s data is kept as it was reviewed.' USING ERRCODE='22023';END IF;
 SELECT x.* INTO q FROM public.reward_data_sync_request x WHERE x.tenant_id=t AND x.unit_id=u.id AND x.state IN('pending','running');
 IF q.id IS NOT NULL THEN RETURN jsonb_build_object('state',q.state,'requestedAt',q.requested_at);END IF;
 SELECT k.checked_at INTO checked FROM public.reward_unit_data_check k WHERE k.tenant_id=t AND k.unit_id=u.id;
 IF checked>now()-interval '10 minutes' THEN RETURN jsonb_build_object('state','fresh','checkedAt',checked);END IF;
 INSERT INTO public.reward_data_sync_request(tenant_id,unit_id,cycle_id,year,requested_by) VALUES(t,u.id,cyc,yr,app.current_user_id())
 ON CONFLICT(tenant_id,unit_id) WHERE state IN('pending','running') DO NOTHING RETURNING * INTO q;
 IF q.id IS NULL THEN SELECT x.* INTO q FROM public.reward_data_sync_request x WHERE x.tenant_id=t AND x.unit_id=u.id AND x.state IN('pending','running');END IF;
 RETURN jsonb_build_object('state',coalesce(q.state,'pending'),'requestedAt',q.requested_at);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_request(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_sync_request(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 16. The correction (8270 section 12): also the CTRO and HR Admin (Rewards), and before the final data as at today
--     (never after 31 December of the year); a legacy year keeps its data.
CREATE OR REPLACE FUNCTION app.reward_data_correction_begin(p_unit uuid,p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u public.reward_unit%ROWTYPE;yr integer;run uuid:=gen_random_uuid();final boolean;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT app.principal_snapshot_current() OR NOT app.reward_not_viewing_as() OR NOT coalesce(app.reward_data_correction_allowed(p_unit),false)
 THEN RAISE EXCEPTION 'Only Group Rewards, the CTRO or HR Admin (Rewards) can correct this review''s data.' USING ERRCODE='42501';END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 4000 THEN RAISE EXCEPTION 'Give a reason of at least 10 characters.' USING ERRCODE='22023';END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL AND kind='annual';
 IF u.id IS NULL OR EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t) THEN RAISE EXCEPTION 'This review cannot be refreshed from Employee Core.' USING ERRCODE='22023';END IF;
 yr:=(u.policy->>'year')::integer;
 final:=EXISTS(SELECT 1 FROM public.reward_year_data d WHERE d.tenant_id=t AND d.year=yr AND d.state='final');
 IF EXISTS(SELECT 1 FROM public.reward_year_data d WHERE d.tenant_id=t AND d.year=yr AND d.state='legacy') THEN RAISE EXCEPTION 'This year''s data is kept as it was reviewed.' USING ERRCODE='22023';END IF;
 IF nullif(current_setting('app.reward_data_correction',true),'') IS NOT NULL THEN RAISE EXCEPTION 'One correction per transaction' USING ERRCODE='22023';END IF;
 INSERT INTO public.reward_data_sync_run(id,tenant_id,year,cycle_id,mode,as_of,kl_day,attempt,state,actor_kind,actor_id,unit_id,reason,started_at)
 VALUES(run,t,yr,u.cycle_id,'correction',CASE WHEN final THEN make_date(yr,12,31) ELSE least(timezone('Asia/Kuala_Lumpur',now())::date,make_date(yr,12,31)) END,
  timezone('Asia/Kuala_Lumpur',now())::date,1,'running','user',app.current_user_id(),u.id,btrim(p_reason),now());
 PERFORM set_config('app.reward_data_correction',run::text,true);
 RETURN run;
END $$;
--> statement-breakpoint
-- 17. Cycle readiness D01 "Reconcile headcount per company" (read in the readiness statement): the cycle's live annual
--     reviews whose last check found a different headcount from Employee Core, or that no run has checked yet.
CREATE FUNCTION app.reward_cycle_headcount_check(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('d01',count(*) FILTER(WHERE k.unit_id IS NULL OR k.roster_count IS NULL OR k.roster_count<>k.review_count),'d01Total',count(*))
 FROM public.reward_unit u
 LEFT JOIN public.reward_unit_data_check k ON k.tenant_id=u.tenant_id AND k.unit_id=u.id
 WHERE u.tenant_id=app.current_tenant_id() AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
  AND u.status IN('draft','bg','gr','ctro','ec','approved','posted') AND coalesce(app.reward_cycle_readiness_allowed(),false)
  AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_headcount_check(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_headcount_check(uuid) TO ai_hr_app;
