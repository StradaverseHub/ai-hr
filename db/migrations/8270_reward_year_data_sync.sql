-- Boards 182c7136 (reward year and "Data as at 31 Dec") and 88e26a6f (Data Centre sync status line), 5 December 2026.
-- Owner decision 4 December 2026 ("Approve both"): the Rewards nightly employee-data sync is the second native worker
-- system job kind after the Contract kinds (6380). It runs at 02:00 Kuala Lumpur per tenant, reward year and day, one
-- review per unit, retries hourly up to attempt 4, and takes the 31 December final data in the first run after 31 December.
-- It never captures a human: no application grant, no synthetic person, no app-role HR transaction. Nightly runs touch
-- only reviews still being prepared (unreleased drafts); a review already opened to its Company CEO keeps its data and
-- the final run lists its differences for Group Rewards (applied=false) instead of overwriting it.
--
-- 1. The year's data state, the runs, what each run did to each review, and the prior source of every changed entry.
--    RLS on, no policy, no application grant (the 7630/8170 pattern): read through the definers below only.
CREATE TABLE public.reward_year_data(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 state text NOT NULL CHECK(state IN('provisional','final','legacy')),
 final_as_of date,
 final_at timestamp with time zone,
 final_run_id uuid,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,year),
 CHECK((state='final')=(final_at IS NOT NULL)),
 CHECK(state<>'final' OR final_as_of=make_date(year,12,31))
);
--> statement-breakpoint
ALTER TABLE public.reward_year_data ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_year_data FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TABLE public.reward_data_sync_run(
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 cycle_id uuid NOT NULL,
 mode text NOT NULL CHECK(mode IN('nightly','final')),
 as_of date NOT NULL,
 kl_day date NOT NULL,
 attempt integer NOT NULL CHECK(attempt BETWEEN 1 AND 4),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN('queued','running','done','partial')),
 job_id uuid NOT NULL UNIQUE REFERENCES public.bulk_job(id) DEFERRABLE INITIALLY DEFERRED,
 actor_kind text NOT NULL DEFAULT 'system' CHECK(actor_kind='system'),
 reviews integer NOT NULL DEFAULT 0 CHECK(reviews>=0),
 changed_reviews integer NOT NULL DEFAULT 0 CHECK(changed_reviews>=0),
 changed_records integer NOT NULL DEFAULT 0 CHECK(changed_records>=0),
 failed_reviews integer NOT NULL DEFAULT 0 CHECK(failed_reviews>=0),
 pending_reviews integer NOT NULL DEFAULT 0 CHECK(pending_reviews>=0),
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 started_at timestamp with time zone,
 finished_at timestamp with time zone,
 UNIQUE(tenant_id,year,kl_day,attempt),
 CHECK(mode<>'final' OR as_of=make_date(year,12,31)),
 CHECK((state IN('done','partial'))=(finished_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX reward_data_sync_run_year ON public.reward_data_sync_run(tenant_id,year,created_at DESC);
--> statement-breakpoint
ALTER TABLE public.reward_data_sync_run ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_data_sync_run FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- One row per review a run changed, could not update (a data reason) or only compared (opened or approved reviews:
-- applied=false, listed for Group Rewards). Reviews with nothing to change get no row. Append-only.
CREATE TABLE public.reward_unit_data_update(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 run_id uuid NOT NULL REFERENCES public.reward_data_sync_run(id),
 unit_id uuid NOT NULL,
 company_id uuid NOT NULL,
 outcome text NOT NULL CHECK(outcome IN('applied','pending','failed')),
 reason text CHECK(reason IS NULL OR reason IN('structure_pending','overlapping_assignment','review_changed','other')),
 stage_at_apply text NOT NULL,
 changed_people integer NOT NULL DEFAULT 0 CHECK(changed_people>=0),
 counts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(counts)='object'),
 applied boolean NOT NULL,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 UNIQUE(run_id,unit_id),
 CHECK((outcome='applied')=applied),
 CHECK((outcome='failed')=(reason IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX reward_unit_data_update_unit ON public.reward_unit_data_update(tenant_id,unit_id,created_at DESC);
--> statement-breakpoint
ALTER TABLE public.reward_unit_data_update ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_unit_data_update FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The source an applied run replaced (nothing is overwritten silently). Append-only; no application reader yet.
CREATE TABLE public.reward_entry_source_prior(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 run_id uuid NOT NULL REFERENCES public.reward_data_sync_run(id),
 unit_id uuid NOT NULL,
 entry_id uuid NOT NULL,
 employment_id uuid NOT NULL,
 prior_source jsonb NOT NULL CHECK(jsonb_typeof(prior_source)='object'),
 categories text[] NOT NULL,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 UNIQUE(run_id,entry_id)
);
--> statement-breakpoint
CREATE INDEX reward_entry_source_prior_unit ON public.reward_entry_source_prior(tenant_id,unit_id,run_id);
--> statement-breakpoint
ALTER TABLE public.reward_entry_source_prior ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_entry_source_prior FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Years that ended before this sync existed are "legacy": they keep the data they were reviewed with, no final run is
-- taken for them, and Home shows their stored data date. No review moves; no Access-exclusive lock.
INSERT INTO public.reward_year_data(tenant_id,year,state)
SELECT y.tenant_id,y.year,'legacy' FROM public.reward_year_cycle y
WHERE y.year<extract(year FROM timezone('Asia/Kuala_Lumpur',now()))::integer
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- 2. The second native system kind. Its provenance is its run row (created with the job by the private admission
--    below); the 6380 Contract branch is unchanged.
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,finalize_owner) VALUES
 ('reward_data_sync',NULL,'tenant_queue','{"runId":"string"}'::jsonb,true);
--> statement-breakpoint
ALTER TABLE public.bulk_job DROP CONSTRAINT bulk_job_contract_system_principal;
--> statement-breakpoint
ALTER TABLE public.bulk_job ADD CONSTRAINT bulk_job_contract_system_principal CHECK((created_by IS NULL)=(kind IN('contract_schedule','contract_scheduled_automation','reward_data_sync'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.bulk_job VALIDATE CONSTRAINT bulk_job_contract_system_principal;
--> statement-breakpoint
-- The 6380 body with the marked Rewards branch.
CREATE OR REPLACE FUNCTION app.bulk_job_admit() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE mode text;
BEGIN
 IF NEW.created_by IS NULL THEN
  IF app.current_user_id() IS NOT NULL OR NEW.tenant_id IS DISTINCT FROM app.current_tenant_id()
   OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND (rolname='ai_hr_owner' OR rolsuper))
   OR NEW.kind NOT IN('contract_schedule','contract_scheduled_automation','reward_data_sync')
   OR (NEW.kind IN('contract_schedule','contract_scheduled_automation') AND NOT EXISTS(SELECT 1 FROM app.contract_system_job_source source WHERE source.job_id=NEW.id AND source.tenant_id=NEW.tenant_id AND source.kind=NEW.kind AND source.input_digest=app.bulk_job_value_digest(NEW.input)))
   -- 182c7136: the Rewards sync's provenance is its system run row, created first by app.reward_data_sync_admit.
   OR (NEW.kind='reward_data_sync' AND NOT EXISTS(SELECT 1 FROM public.reward_data_sync_run run WHERE run.job_id=NEW.id AND run.tenant_id=NEW.tenant_id AND run.actor_kind='system' AND run.state='queued' AND NEW.input=jsonb_build_object('runId',run.id) AND NEW.operation_key=run.id))
   THEN RAISE EXCEPTION 'Private native system provenance required' USING ERRCODE='42501';END IF;
  NEW.context:=jsonb_build_object('tenantId',NEW.tenant_id,'roles','[]'::jsonb);
  NEW.exclusive_key:='job:'||NEW.id::text;NEW.state:='queued';NEW.outcome:=NULL;NEW.lease_token:=NULL;NEW.lease_expires_at:=NULL;NEW.notice_event_id:=NULL;NEW.notified_at:=NULL;
  NEW.created_at:=now();NEW.updated_at:=now();NEW.finished_at:=NULL;NEW.watched_at:=NULL;RETURN NEW;
 END IF;
 IF NEW.kind IN('contract_schedule','contract_scheduled_automation','reward_data_sync') THEN RAISE EXCEPTION 'System kinds cannot capture a human principal' USING ERRCODE='42501';END IF;
 IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() OR NEW.created_by IS DISTINCT FROM app.current_user_id()
 OR NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Bulk job access denied' USING ERRCODE='42501';END IF;
 SELECT k.exclusive INTO mode FROM public.bulk_job_kind k WHERE k.kind=NEW.kind;
 IF mode IS NULL THEN RAISE EXCEPTION 'Unknown bulk job kind' USING ERRCODE='22023';END IF;
 NEW.context:=jsonb_build_object('tenantId',app.current_tenant_id(),'userId',app.current_user_id(),
  'roles',to_jsonb(app.current_roles()),'grants',coalesce(nullif(current_setting('app.grants',true),'')::jsonb,'[]'::jsonb));
 IF NEW.id IS NULL THEN NEW.id:=gen_random_uuid(); END IF;
 -- A queued kind's key is the job's own id, so bulk_job_one_active never refuses it; the worker serialises instead.
 -- 'none' keeps its own-id key too and is never serialised.
 NEW.exclusive_key:=CASE mode WHEN 'tenant' THEN 'tenant' WHEN 'creator' THEN NEW.created_by::text
  WHEN 'tenant_queue' THEN 'queue:'||NEW.id::text ELSE 'job:'||NEW.id::text END;
 NEW.state:='queued';NEW.outcome:=NULL;NEW.lease_token:=NULL;NEW.lease_expires_at:=NULL;NEW.notice_event_id:=NULL;NEW.notified_at:=NULL;
 NEW.created_at:=now();NEW.updated_at:=now();NEW.finished_at:=NULL;NEW.watched_at:=NULL;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- 3. The held proof: the physical worker, inside a kernel owner transaction holding this sync job's live lease
--    capability, for a system run of an active tenant with Rewards on. Every sync definer below requires it.
CREATE FUNCTION app.reward_data_sync_job_held(p_job uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p_job IS NOT NULL AND app.current_user_id() IS NULL
 AND EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND (rolname='ai_hr_owner' OR rolsuper))
 AND app.bulk_job_capability_held(p_job) AND EXISTS(
 SELECT 1 FROM public.bulk_job j JOIN public.bulk_job_kind k ON k.kind=j.kind AND k.finalize_owner
 JOIN public.reward_data_sync_run run ON run.job_id=j.id AND run.tenant_id=j.tenant_id AND run.actor_kind='system'
 JOIN public.tenant tenant ON tenant.id=j.tenant_id AND tenant.status IN('active','trial')
 WHERE j.id=p_job AND j.tenant_id=app.current_tenant_id() AND j.created_by IS NULL AND j.kind='reward_data_sync'
 AND j.state IN('queued','preparing','finalizing') AND j.lease_expires_at>clock_timestamp() AND j.cancel_requested_at IS NULL
 AND j.context=jsonb_build_object('tenantId',j.tenant_id,'roles','[]'::jsonb) AND j.input=jsonb_build_object('runId',run.id)
 AND EXISTS(SELECT 1 FROM public.tenant_module module WHERE module.tenant_id=j.tenant_id AND module.module_code='rewards' AND module.status IN('active','trial') AND (module.expires_at IS NULL OR module.expires_at>now())))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_job_held(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.reward_data_sync_runner() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(app.reward_data_sync_job_held(nullif(current_setting('app.bulk_job',true),'')::uuid),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_runner() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The forced tables the roster reads, for the held sync only (the creator's owner policies admit a human creator).
CREATE POLICY reward_data_sync_pay_change ON public.reward_snapshot_comp_movement FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_runner()));
--> statement-breakpoint
CREATE POLICY reward_data_sync_architecture_position ON public.job_architecture_position_revision FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_runner()));
--> statement-breakpoint
CREATE POLICY reward_data_sync_architecture_catalogue ON public.job_architecture_catalogue_revision FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_runner()));
--> statement-breakpoint
-- 4. Admission, called by the physical worker before its claim (core/bulk-job-worker.ts). One tenant/year per call,
--    never a tenant loop. From 02:00 Kuala Lumpur: the nightly run of an open year (KL day on or before 31 December),
--    or the final run (first KL day after 31 December, until a final run succeeds). A failed run (its job failed or was
--    cancelled) is admitted again one hour after it ended, up to attempt 4; after that, the next night. `p_at` is the
--    clock (the worker passes none, so now(); the owner-only DB tests pass a Kuala Lumpur night).
CREATE FUNCTION app.reward_data_sync_admit(p_at timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE day date:=(p_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date;wanted record;run uuid:=gen_random_uuid();job uuid:=gen_random_uuid();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND (rolname='ai_hr_owner' OR rolsuper)) OR app.current_user_id() IS NOT NULL THEN RAISE EXCEPTION 'Physical worker required' USING ERRCODE='42501';END IF;
 IF (p_at AT TIME ZONE 'Asia/Kuala_Lumpur')::time<'02:00'::time THEN RETURN NULL;END IF;
 SELECT y.tenant_id,y.year,y.cycle_id,coalesce(last.attempt,0)+1 AS attempt INTO wanted
 FROM public.reward_year_cycle y
 JOIN public.tenant tenant ON tenant.id=y.tenant_id AND tenant.status IN('active','trial')
 LEFT JOIN public.reward_year_data d ON d.tenant_id=y.tenant_id AND d.year=y.year
 LEFT JOIN LATERAL(SELECT r.attempt,r.state,j.state AS job_state,coalesce(j.finished_at,r.finished_at) AS ended FROM public.reward_data_sync_run r LEFT JOIN public.bulk_job j ON j.id=r.job_id
  WHERE r.tenant_id=y.tenant_id AND r.year=y.year AND r.kl_day=day ORDER BY r.attempt DESC LIMIT 1) last ON true
 WHERE coalesce(d.state,'provisional')='provisional' AND y.year>=extract(year FROM day)::integer-1
 AND EXISTS(SELECT 1 FROM public.tenant_module module WHERE module.tenant_id=y.tenant_id AND module.module_code='rewards' AND module.status IN('active','trial') AND (module.expires_at IS NULL OR module.expires_at>now()))
 AND (last.attempt IS NULL OR (last.job_state IN('failed','cancelled') AND last.attempt<4 AND last.ended<=p_at-interval '1 hour'))
 ORDER BY y.tenant_id,y.year LIMIT 1 FOR UPDATE OF y SKIP LOCKED;
 IF wanted.tenant_id IS NULL THEN RETURN NULL;END IF;
 PERFORM set_config('app.tenant_id',wanted.tenant_id::text,true);PERFORM set_config('app.user_id','',true);
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-data-sync:'||wanted.tenant_id::text||':'||wanted.year::text,0));
 INSERT INTO public.reward_data_sync_run(id,tenant_id,year,cycle_id,mode,as_of,kl_day,attempt,job_id)
 VALUES(run,wanted.tenant_id,wanted.year,wanted.cycle_id,CASE WHEN day>make_date(wanted.year,12,31) THEN 'final' ELSE 'nightly' END,
  CASE WHEN day>make_date(wanted.year,12,31) THEN make_date(wanted.year,12,31) ELSE day END,day,wanted.attempt,job)
 ON CONFLICT(tenant_id,year,kl_day,attempt) DO NOTHING;
 IF NOT FOUND THEN RETURN NULL;END IF;
 INSERT INTO public.bulk_job(id,tenant_id,kind,created_by,context,operation_key,exclusive_key,input)
 VALUES(job,wanted.tenant_id,'reward_data_sync',NULL,'{}'::jsonb,run,'native',jsonb_build_object('runId',run));
 INSERT INTO app.bulk_job_seal(job_id,tenant_id,input_digest,plan_digest) VALUES(job,wanted.tenant_id,app.bulk_job_value_digest(jsonb_build_object('runId',run)),app.bulk_job_value_digest(NULL));
 RETURN job;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_admit(timestamptz) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 5. The run's reviews: live annual reviews of the year that are not uploaded awards. `apply` is a review still being
--    prepared (an unreleased draft, the cycle refresh's predicate without its seat clause); a nightly run covers only
--    those, the final run also compares every other one (opened, with approvers, approved or posted).
CREATE FUNCTION app.reward_data_sync_begin(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r public.reward_data_sync_run%ROWTYPE;result jsonb;
BEGIN
 IF NOT app.reward_data_sync_runner() THEN RAISE EXCEPTION 'Rewards data sync runner required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND job_id::text=current_setting('app.bulk_job',true);
 IF r.id IS NULL THEN RAISE EXCEPTION 'Rewards data sync run not found' USING ERRCODE='42501';END IF;
 UPDATE public.reward_data_sync_run SET state='running',started_at=coalesce(started_at,now()) WHERE id=r.id AND state IN('queued','running');
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.id,'companyId',x.company_id,'apply',x.apply) ORDER BY x.id),'[]'::jsonb) INTO result FROM(
  SELECT u.id,u.company_id,(u.status='draft' AND u.preparation_required AND coalesce(g.state->'preparation'->>'state','preparing')<>'released') AS apply
  FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
  LEFT JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id
  WHERE u.tenant_id=t AND c.year=r.year AND u.kind='annual' AND u.deleted_at IS NULL
  AND u.status IN('draft','bg','gr','ctro','ec','approved','posted')
  AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id)) x
 WHERE x.apply OR r.mode='final';
 RETURN jsonb_build_object('runId',r.id,'year',r.year,'mode',r.mode,'asOf',r.as_of,'units',result);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_begin(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The dated organisation tags without the human set-up check (app.reward_config_source_org_tags' system twin). Internal:
-- no application grant; only the held roster below calls it (once per candidate, so it does not repeat the held proof).
CREATE FUNCTION app.reward_data_sync_org_tags(p_employment uuid,p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE co uuid;tags jsonb;
BEGIN
 co:=app.company_org_employment_company(p_employment,p_day);
 IF co IS NULL THEN RETURN NULL;END IF;
 tags:=app.company_org_employment_unchecked(p_employment,p_day);
 RETURN coalesce(tags,jsonb_build_object('status','pending','reason','Organisation grouping unavailable'))||jsonb_build_object('companyId',co);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_org_tags(uuid,date) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 6. A review's roster as at p_as_of, in one statement: the creator's source (8170 app.reward_config_create_planned_unit)
--    plus its completion's OneHR result, job architecture and confidentiality floor (7710), each without the human
--    creator checks. {"blocked":code} when the review cannot be updated for a data reason (it keeps its data);
--    otherwise {"roster":{employmentId:source},"left":{employmentId:{terminatedOn,movedOn}}} for the review's entries
--    no longer in it. Never writes.
CREATE FUNCTION app.reward_data_sync_roster(p_unit uuid,p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();u public.reward_unit%ROWTYPE;yr integer;cands jsonb;roster jsonb;gone jsonb;
BEGIN
 IF NOT app.reward_data_sync_runner() THEN RAISE EXCEPTION 'Rewards data sync runner required' USING ERRCODE='42501';END IF;
 SELECT * INTO u FROM public.reward_unit WHERE tenant_id=t AND id=p_unit AND deleted_at IS NULL AND kind='annual';
 IF u.id IS NULL THEN RETURN jsonb_build_object('blocked','review_changed');END IF;
 -- The data date is the held run's own (admitted on or before its Kuala Lumpur day), never a caller's choice.
 IF p_as_of IS NULL OR NOT EXISTS(SELECT 1 FROM public.reward_data_sync_run r WHERE r.tenant_id=t AND r.job_id::text=current_setting('app.bulk_job',true) AND r.as_of=p_as_of AND r.state='running')
 THEN RAISE EXCEPTION 'The data date is not the run''s' USING ERRCODE='42501';END IF;
 yr:=(u.policy->>'year')::integer;
 -- Every employment whose dated company could be this review's (its employer, an assignment's company, or a corrected
 -- earlier company), then the exact dated tags once per employment; kept only when the dated company is the review's.
 SELECT coalesce(jsonb_object_agg(x.id::text,x.tags),'{}'::jsonb) INTO cands FROM(
  SELECT e.id,app.reward_data_sync_org_tags(e.id,p_as_of) AS tags FROM public.employment e
  JOIN public.person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL
  WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.hired_on<=p_as_of AND (e.terminated_on IS NULL OR e.terminated_on>p_as_of)
  AND (e.company_id=u.company_id OR EXISTS(SELECT 1 FROM public.assignment a WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.company_id=u.company_id)
   OR EXISTS(SELECT 1 FROM public.domain_event ev WHERE ev.tenant_id=e.tenant_id AND ev.subject_employment_id=e.id AND ev.event_type='employment.information.corrected'))) x
 WHERE x.tags->>'companyId'=u.company_id::text;
 IF EXISTS(SELECT 1 FROM jsonb_each(cands) c WHERE coalesce(c.value->>'status','pending') NOT IN('legacy','ready')) THEN RETURN jsonb_build_object('blocked','structure_pending');END IF;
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
  JOIN public.employment manager ON manager.person_id=au.person_id AND manager.tenant_id=au.tenant_id AND manager.import_pending_attempt_id IS NULL AND manager.hired_on<=p_as_of AND (manager.terminated_on IS NULL OR p_as_of<manager.terminated_on)
  JOIN public.reporting_line line ON line.manager_employment_id=manager.id AND line.tenant_id=manager.tenant_id AND line.line_type='administrative' AND line.superseded_at IS NULL AND line.valid_from<=p_as_of AND (line.valid_to IS NULL OR p_as_of<line.valid_to)
  JOIN public.employment subject ON subject.id=line.subordinate_employment_id AND subject.tenant_id=m.tenant_id AND subject.company_id=u.company_id AND subject.import_pending_attempt_id IS NULL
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
 RETURN jsonb_build_object('roster',roster,'left',gone);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_roster(uuid,date) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The creator's job architecture reader (7710 app.reward_config_architecture_for_source) for the held sync: the
-- position's latest approved mapping created by the end of p_day in Kuala Lumpur, with its catalogue path. Internal, as
-- the tags helper: only the held roster calls it.
CREATE FUNCTION app.reward_data_sync_architecture(p_company uuid,p_position uuid,p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE r job_architecture_position_revision%ROWTYPE;catalogue jsonb;job_unit jsonb;
BEGIN
 SELECT * INTO r FROM job_architecture_position_revision x WHERE x.tenant_id=app.current_tenant_id() AND x.company_id=p_company AND x.position_id=p_position AND x.created_at<((p_day+1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') ORDER BY x.revision DESC LIMIT 1;
 IF r.id IS NULL THEN RETURN NULL;END IF;
 SELECT c.catalogue INTO catalogue FROM job_architecture_catalogue_revision c WHERE c.tenant_id=r.tenant_id AND c.revision=r.catalogue_revision;
 SELECT value INTO job_unit FROM jsonb_array_elements(catalogue->'nodes') WHERE value->>'id'=r.mapping->>'jobUnitId';
 RETURN jsonb_build_object('positionId',p_position,'mappingRevision',r.revision,'catalogueRevision',r.catalogue_revision,'gradeId',r.mapping->>'gradeId','gradeCode',r.mapping->>'grade','jobUnitId',job_unit->>'id','jobUnitTitle',job_unit->>'title','classification',(WITH RECURSIVE path AS(SELECT job_unit AS node,0 AS depth UNION ALL SELECT parent.value,path.depth+1 FROM path CROSS JOIN LATERAL jsonb_array_elements(catalogue->'nodes')parent(value) WHERE parent.value->>'id'=path.node->>'parentId' AND path.depth<5)SELECT coalesce(jsonb_agg(node->>'title' ORDER BY depth DESC)FILTER(WHERE depth>0),'[]'::jsonb)FROM path));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_architecture(uuid,uuid,date) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 7. One review's outcome, in the step's own short transaction. 'applied': the prior sources are kept, the entries
--    changed as the planner computed (packs/rewards/source-changes.ts, the manual refresh's categorisation), the data
--    date moves to the run's date, the revision moves on and Activity on the review shows the system. 'pending': an
--    opened review, compared only. 'failed': a data reason; the review keeps its data. 'unchanged': nothing to change;
--    an unreleased review's data date still moves to the run's date (no new revision).
CREATE FUNCTION app.reward_data_sync_record(p_run uuid,p_unit uuid,p_revision integer,p_outcome text,p_reason text,p_changes jsonb,p_counts jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r public.reward_data_sync_run%ROWTYPE;u public.reward_unit%ROWTYPE;people integer:=0;n integer:=0;m integer;open boolean;
BEGIN
 IF NOT app.reward_data_sync_runner() THEN RAISE EXCEPTION 'Rewards data sync runner required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND job_id::text=current_setting('app.bulk_job',true) AND state='running';
 IF r.id IS NULL THEN RAISE EXCEPTION 'Rewards data sync run not found' USING ERRCODE='42501';END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL AND kind='annual' FOR UPDATE NOWAIT;
 IF u.id IS NULL THEN RETURN 0;END IF;
 IF p_outcome NOT IN('applied','pending','failed','unchanged') OR (p_outcome='failed')<>(p_reason IS NOT NULL) OR jsonb_typeof(coalesce(p_changes,'[]'::jsonb))<>'array' OR jsonb_typeof(coalesce(p_counts,'{}'::jsonb))<>'object' THEN RAISE EXCEPTION 'Invalid Rewards data sync outcome';END IF;
 people:=jsonb_array_length(coalesce(p_changes,'[]'::jsonb));
 open:=u.status='draft' AND u.preparation_required AND coalesce((SELECT g.state->'preparation'->>'state' FROM public.reward_governance g WHERE g.unit_id=u.id AND g.tenant_id=t),'preparing')<>'released'
  AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t);
 IF p_outcome IN('applied','unchanged') AND (NOT open OR u.revision<>p_revision) THEN
  -- Opened or edited since the planner read it: nothing is written; the next run reads it again.
  INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,reason,stage_at_apply,applied) VALUES(t,r.id,u.id,u.company_id,'failed','review_changed',u.status,false) ON CONFLICT(run_id,unit_id) DO NOTHING;
  RETURN 0;
 END IF;
 IF p_outcome='unchanged' THEN
  UPDATE public.reward_unit SET snapshot_date=r.as_of WHERE id=u.id AND tenant_id=t AND snapshot_date IS DISTINCT FROM r.as_of AND (r.mode='final' OR snapshot_date<r.as_of);
  RETURN 0;
 END IF;
 IF p_outcome='applied' THEN
  IF people=0 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_changes) x(entry_id uuid,employment_id uuid,source jsonb,facts jsonb,recommendation jsonb,categories jsonb)
   WHERE x.employment_id IS NULL OR jsonb_typeof(x.source)<>'object' OR jsonb_typeof(x.facts)<>'object' OR x.source->>'employmentId' IS DISTINCT FROM x.employment_id::text
    OR jsonb_typeof(x.categories)<>'array' OR (x.entry_id IS NULL AND jsonb_typeof(x.recommendation)<>'object')) THEN RAISE EXCEPTION 'Invalid Rewards data sync changes';END IF;
  INSERT INTO public.reward_entry_source_prior(tenant_id,run_id,unit_id,entry_id,employment_id,prior_source,categories)
  SELECT t,r.id,u.id,e.id,e.employment_id,e.source,ARRAY(SELECT jsonb_array_elements_text(x.categories))
  FROM jsonb_to_recordset(p_changes) x(entry_id uuid,employment_id uuid,categories jsonb) JOIN public.reward_entry e ON e.id=x.entry_id AND e.unit_id=u.id AND e.tenant_id=t AND e.employment_id=x.employment_id;
  UPDATE public.reward_entry e SET source=x.source,facts=x.facts,updated_at=now()
  FROM jsonb_to_recordset(p_changes) x(entry_id uuid,employment_id uuid,source jsonb,facts jsonb) WHERE e.id=x.entry_id AND e.unit_id=u.id AND e.tenant_id=t AND e.employment_id=x.employment_id;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO public.reward_entry(tenant_id,unit_id,employment_id,source,facts,recommendation)
  SELECT t,u.id,x.employment_id,x.source,x.facts,x.recommendation FROM jsonb_to_recordset(p_changes) x(entry_id uuid,employment_id uuid,source jsonb,facts jsonb,recommendation jsonb) WHERE x.entry_id IS NULL;
  GET DIAGNOSTICS m=ROW_COUNT;
  IF n+m<>people THEN RAISE EXCEPTION 'The review changed while it was being updated' USING ERRCODE='40001';END IF;
  UPDATE public.reward_unit SET snapshot_date=r.as_of,revision=revision+1,approved_digest=NULL,updated_at=now() WHERE id=u.id AND tenant_id=t;
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  VALUES(t,'reward-unit',u.id,'reward-unit.sources-refreshed','system',NULL,jsonb_build_object('revision',u.revision+1,'from',u.snapshot_date,'asOf',r.as_of,'counts',coalesce(p_counts,'{}'::jsonb),'changed',people,'runId',r.id,'mode',r.mode));
 END IF;
 INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,reason,stage_at_apply,changed_people,counts,applied)
 VALUES(t,r.id,u.id,u.company_id,p_outcome,p_reason,u.status,people,coalesce(p_counts,'{}'::jsonb),p_outcome='applied') ON CONFLICT(run_id,unit_id) DO NOTHING;
 RETURN people;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_record(uuid,uuid,integer,text,text,jsonb,jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 8. The run's end: counts from its review rows, done or partial (some reviews kept their data for a data reason),
--    the final data recorded for the year, and one Activity row (Configuration change log) by the system.
CREATE FUNCTION app.reward_data_sync_finish(p_run uuid,p_reviews integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r public.reward_data_sync_run%ROWTYPE;c record;cycle_name text;lines jsonb;
BEGIN
 IF NOT app.reward_data_sync_runner() THEN RAISE EXCEPTION 'Rewards data sync runner required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.reward_data_sync_run WHERE id=p_run AND tenant_id=t AND job_id::text=current_setting('app.bulk_job',true) FOR UPDATE;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Rewards data sync run not found' USING ERRCODE='42501';END IF;
 IF r.state IN('done','partial') THEN RETURN jsonb_build_object('state',r.state);END IF;
 SELECT count(*) FILTER(WHERE x.outcome='applied') AS changed,coalesce(sum(x.changed_people) FILTER(WHERE x.outcome='applied'),0) AS records,
  count(*) FILTER(WHERE x.outcome='failed') AS failed,count(*) FILTER(WHERE x.outcome='pending') AS pending INTO c
 FROM public.reward_unit_data_update x WHERE x.run_id=r.id AND x.tenant_id=t;
 UPDATE public.reward_data_sync_run SET state=CASE WHEN c.failed>0 THEN 'partial' ELSE 'done' END,finished_at=now(),reviews=greatest(p_reviews,0),
  changed_reviews=c.changed,changed_records=c.records,failed_reviews=c.failed,pending_reviews=c.pending WHERE id=r.id;
 IF r.mode='final' THEN
  INSERT INTO public.reward_year_data(tenant_id,year,state,final_as_of,final_at,final_run_id) VALUES(t,r.year,'final',r.as_of,now(),r.id)
  ON CONFLICT(tenant_id,year) DO UPDATE SET state='final',final_as_of=excluded.final_as_of,final_at=excluded.final_at,final_run_id=excluded.final_run_id WHERE reward_year_data.state='provisional';
 END IF;
 SELECT name INTO cycle_name FROM public.reward_cycle WHERE id=r.cycle_id AND tenant_id=t;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',x.unit_id,'label',co.legal_name,'before','',
  'after',CASE x.outcome WHEN 'applied' THEN x.changed_people||' changed' WHEN 'pending' THEN x.changed_people||' differ (opened review, not applied)' ELSE 'Not updated: '||x.reason END) ORDER BY co.legal_name,x.unit_id),'[]'::jsonb)
 INTO lines FROM (SELECT * FROM public.reward_unit_data_update WHERE run_id=r.id AND tenant_id=t ORDER BY unit_id LIMIT 200) x JOIN public.company co ON co.id=x.company_id AND co.tenant_id=t;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,high_impact,changed_count,summary)
 VALUES(t,'preparation',CASE r.mode WHEN 'final' THEN 'data-final' ELSE 'data-sync' END,r.cycle_id,
  left((CASE r.mode WHEN 'final' THEN '31 Dec data taken · ' ELSE 'Employee data sync · ' END)||coalesce(cycle_name,'Rewards '||r.year),300),
  coalesce((SELECT array_agg(DISTINCT x.company_id) FROM public.reward_unit_data_update x WHERE x.run_id=r.id AND x.tenant_id=t),'{}'),r.as_of::text,'system',
  CASE r.mode WHEN 'final' THEN 'Employee data taken as at '||r.as_of||' from Employee Core (final data).' ELSE 'Nightly employee data sync from Employee Core, data as at '||r.as_of||'.' END,
  false,least(c.records,100000),jsonb_build_object('area','preparation','itemLabel',coalesce(cycle_name,'Rewards '||r.year),'changedCount',least(c.records,100000),'affected','[]'::jsonb,'highImpact','[]'::jsonb,
   'lines',lines,'reviews',greatest(p_reviews,0),'changedReviews',c.changed,'failedReviews',c.failed,'pendingReviews',c.pending,'runId',r.id,'mode',r.mode));
 RETURN jsonb_build_object('state',CASE WHEN c.failed>0 THEN 'partial' ELSE 'done' END,'changedReviews',c.changed,'changedRecords',c.records,'failedReviews',c.failed,'pendingReviews',c.pending);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_finish(uuid,integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 9. Readers. The status line of a cycle's year (Data Centre, both tabs, in the Data check's own statement, so the
--    page reads no more statements): the year's state, the latest run (a failed job is a failed run) and the latest
--    completed one. Company names of reviews not updated only for whole-group Group Rewards. No pay value.
CREATE FUNCTION app.reward_data_sync_status(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH c AS(SELECT y.year FROM public.reward_cycle y WHERE y.tenant_id=app.current_tenant_id() AND y.id=p_cycle AND app.current_user_id() IS NOT NULL),
 latest AS(SELECT r.*,j.state AS job_state,coalesce(j.finished_at,r.finished_at) AS ended FROM c JOIN public.reward_data_sync_run r ON r.tenant_id=app.current_tenant_id() AND r.year=c.year
  LEFT JOIN public.bulk_job j ON j.id=r.job_id ORDER BY r.created_at DESC,r.attempt DESC LIMIT 1),
 ok AS(SELECT r.* FROM c JOIN public.reward_data_sync_run r ON r.tenant_id=app.current_tenant_id() AND r.year=c.year WHERE r.state IN('done','partial') ORDER BY r.finished_at DESC LIMIT 1)
 SELECT jsonb_build_object('year',c.year,
  'state',coalesce((SELECT d.state FROM public.reward_year_data d WHERE d.tenant_id=app.current_tenant_id() AND d.year=c.year),'provisional'),
  'finalAt',(SELECT d.final_at FROM public.reward_year_data d WHERE d.tenant_id=app.current_tenant_id() AND d.year=c.year),
  'latest',(SELECT jsonb_build_object('mode',l.mode,'attempt',l.attempt,'klDay',l.kl_day,'asOf',l.as_of,'endedAt',l.ended,
   'state',CASE WHEN l.job_state IN('failed','cancelled') THEN 'failed' WHEN l.state IN('queued','running') THEN 'running' ELSE l.state END) FROM latest l),
  'lastSynced',(SELECT jsonb_build_object('at',o.finished_at,'asOf',o.as_of,'mode',o.mode,'state',o.state,'failedReviews',o.failed_reviews,'changedRecords',o.changed_records,
   'notSynced',CASE WHEN coalesce(app.reward_cycle_readiness_allowed(),false) THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('company',co.legal_name,'reason',x.reason) ORDER BY co.legal_name),'[]'::jsonb)
    FROM public.reward_unit_data_update x JOIN public.company co ON co.id=x.company_id AND co.tenant_id=x.tenant_id WHERE x.run_id=o.id AND x.tenant_id=o.tenant_id AND x.outcome='failed') ELSE '[]'::jsonb END) FROM ok o))
 FROM c
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_status(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_sync_status(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Each reward year's data state for Home and Approvals (in their existing statements): provisional, final (with when
-- it was taken) or legacy. Years without a row are provisional. No business value beyond the dates.
CREATE FUNCTION app.reward_year_data_states() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_object_agg(d.year::text,jsonb_build_object('state',d.state,'finalAt',d.final_at)),'{}'::jsonb)
 FROM public.reward_year_data d WHERE d.tenant_id=app.current_tenant_id() AND app.current_user_id() IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_year_data_states() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_year_data_states() TO ai_hr_app;
