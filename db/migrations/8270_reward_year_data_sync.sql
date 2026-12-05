-- Boards 182c7136 (reward year and "Data as at 31 Dec") and 88e26a6f (Data Centre sync status line), 5 December 2026.
-- Owner decision 4 December 2026 ("Approve both"): the Rewards nightly employee-data sync is the second native worker
-- system job kind after the Contract kinds (6380). It runs at 02:00 Kuala Lumpur per tenant, reward year and day, one
-- review per unit, retries hourly up to attempt 4, and takes the 31 December final data in the first run after 31 December.
-- It never captures a human: no application grant, no synthetic person, no app-role HR transaction.
--  - Nightly runs touch only reviews still being prepared (unreleased drafts).
--  - The final run (and a later "Refresh 31 Dec data" correction by Group Rewards, one review in one transaction) updates
--    every review not yet approved for payroll the same way: the earlier data is kept, an opened review stays at its
--    step, the engine's budget snapshot is re-worked, and an approver must accept the update before approving. Reviews
--    approved for payroll or posted are never changed: their differences are listed for Group Rewards (applied=false).
--
-- 1. The year's data state, the runs, what each run did to each review, and each changed person (with the source the
--    update replaced). RLS on, no policy, no application grant (the 7630/8170 pattern): read through the definers below.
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
 mode text NOT NULL CHECK(mode IN('nightly','final','correction')),
 as_of date NOT NULL,
 kl_day date NOT NULL,
 attempt integer NOT NULL CHECK(attempt BETWEEN 1 AND 4),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN('queued','running','done','partial')),
 job_id uuid UNIQUE REFERENCES public.bulk_job(id) DEFERRABLE INITIALLY DEFERRED,
 actor_kind text NOT NULL DEFAULT 'system' CHECK(actor_kind IN('system','user')),
 actor_id uuid REFERENCES public.app_user(id),
 unit_id uuid,
 reason text CHECK(reason IS NULL OR length(btrim(reason)) BETWEEN 10 AND 4000),
 reviews integer NOT NULL DEFAULT 0 CHECK(reviews>=0),
 changed_reviews integer NOT NULL DEFAULT 0 CHECK(changed_reviews>=0),
 changed_records integer NOT NULL DEFAULT 0 CHECK(changed_records>=0),
 failed_reviews integer NOT NULL DEFAULT 0 CHECK(failed_reviews>=0),
 pending_reviews integer NOT NULL DEFAULT 0 CHECK(pending_reviews>=0),
 failure_noticed_at timestamp with time zone,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 started_at timestamp with time zone,
 finished_at timestamp with time zone,
 -- The system runs the nightly and final runs (its job is their provenance); a person runs only a correction.
 CHECK((actor_kind='system')=(mode IN('nightly','final'))),
 CHECK((actor_kind='system')=(job_id IS NOT NULL)),
 CHECK((actor_kind='user')=(actor_id IS NOT NULL AND unit_id IS NOT NULL AND reason IS NOT NULL)),
 CHECK(mode='nightly' OR as_of=make_date(year,12,31)),
 CHECK((state IN('done','partial'))=(finished_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX reward_data_sync_run_year ON public.reward_data_sync_run(tenant_id,year,created_at DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX reward_data_sync_run_system_day ON public.reward_data_sync_run(tenant_id,year,kl_day,attempt) WHERE actor_kind='system';
--> statement-breakpoint
-- The system runs whose failure has not been noticed yet (a failed job leaves its run queued or running).
CREATE INDEX reward_data_sync_run_unnoticed ON public.reward_data_sync_run(created_at) WHERE actor_kind='system' AND failure_noticed_at IS NULL AND state IN('queued','running');
--> statement-breakpoint
ALTER TABLE public.reward_data_sync_run ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_data_sync_run FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- One row per review a run changed, could not update (a data reason) or only compared (approved or posted reviews:
-- applied=false, listed for Group Rewards). Reviews with nothing to change get no row. Append-only, except that the
-- approver at the review's step stamps their acceptance of an update applied to a review in the approval route.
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
 needs_accept boolean NOT NULL DEFAULT false,
 accepted_by uuid REFERENCES public.app_user(id),
 accepted_at timestamp with time zone,
 revision_after integer,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 UNIQUE(run_id,unit_id),
 CHECK(applied=(revision_after IS NOT NULL)),
 CHECK((outcome='applied')=applied),
 CHECK((outcome='failed')=(reason IS NOT NULL)),
 CHECK(NOT needs_accept OR applied),
 CHECK(needs_accept OR accepted_at IS NULL),
 CHECK((accepted_at IS NULL)=(accepted_by IS NULL))
);
--> statement-breakpoint
CREATE INDEX reward_unit_data_update_unit ON public.reward_unit_data_update(tenant_id,unit_id,created_at DESC);
--> statement-breakpoint
ALTER TABLE public.reward_unit_data_update ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_unit_data_update FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Each person a run changed (applied) or found different on a review approved for payroll (pending), with the source the
-- review held before (null for someone who joined). Nothing is overwritten silently. Append-only.
CREATE TABLE public.reward_entry_source_prior(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 run_id uuid NOT NULL REFERENCES public.reward_data_sync_run(id),
 unit_id uuid NOT NULL,
 company_id uuid NOT NULL,
 entry_id uuid,
 employment_id uuid NOT NULL,
 person_id uuid,
 employee_code text NOT NULL DEFAULT '',
 person_name text NOT NULL DEFAULT '',
 prior_source jsonb CHECK(prior_source IS NULL OR jsonb_typeof(prior_source)='object'),
 categories text[] NOT NULL,
 applied boolean NOT NULL,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 UNIQUE(run_id,unit_id,employment_id),
 CHECK(NOT applied OR entry_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX reward_entry_source_prior_unit ON public.reward_entry_source_prior(tenant_id,unit_id,run_id);
--> statement-breakpoint
CREATE INDEX reward_entry_source_prior_run ON public.reward_entry_source_prior(tenant_id,run_id,company_id);
--> statement-breakpoint
ALTER TABLE public.reward_entry_source_prior ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_entry_source_prior FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Years whose first run after 31 December would already be more than a year back when this sync is installed are
-- "legacy": they keep the data they were reviewed with, no final run is taken for them, and Home shows their stored data
-- date. The year before the install year is not legacy: its final run (as at its 31 December) is still taken by the first
-- run after the install, so an install early in January never locks out the year just ended. No review moves here.
CREATE FUNCTION app.reward_year_data_legacy_before(p_at timestamptz) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT extract(year FROM (p_at AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer-1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_year_data_legacy_before(timestamptz) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
INSERT INTO public.reward_year_data(tenant_id,year,state)
SELECT y.tenant_id,y.year,'legacy' FROM public.reward_year_cycle y
WHERE y.year<app.reward_year_data_legacy_before(now())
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
-- The current person's own correction run of this transaction (app.reward_data_correction_begin, Group Rewards), or null.
CREATE FUNCTION app.reward_data_correction_held() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT r.id FROM public.reward_data_sync_run r WHERE r.tenant_id=app.current_tenant_id() AND app.current_user_id() IS NOT NULL
 AND r.id::text=nullif(current_setting('app.reward_data_correction',true),'') AND r.actor_kind='user' AND r.actor_id=app.current_user_id()
 AND r.mode='correction' AND r.state='running'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_correction_held() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Who writes a run's outcome: the held sync job or a person's own correction in its transaction.
CREATE FUNCTION app.reward_data_sync_writer() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.reward_data_sync_runner() OR app.reward_data_correction_held() IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_writer() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The person refreshing a review's data reads its roster (app.reward_source_roster) only for the review the roster
-- definer is reading, with the same Rewards capability the refresh needs (or their own late correction of it).
CREATE FUNCTION app.reward_source_roster_allowed(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $f$
 -- The refresh's own authority (service.ts planSourceRefreshTx: a Group Rewards seat on the review, its Refresh capability
 -- or the whole-group set-up delegate) or whole-group Group Rewards (Data Centre, the late correction's preview).
 SELECT app.current_user_id() IS NOT NULL AND (EXISTS(SELECT 1 FROM app.reward_roles(p_unit) seat WHERE seat::text='gr')
  OR coalesce(app.reward_capability(p_unit,'snapshot.refresh'),false) OR app.reward_full_config_delegate_unit() IS NOT DISTINCT FROM p_unit
  OR coalesce(app.reward_cycle_readiness_allowed(),false))
$f$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_source_roster_allowed(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.reward_source_roster_reading() RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE wanted text:=nullif(current_setting('app.reward_roster_unit',true),'');
BEGIN
 IF app.current_user_id() IS NULL OR wanted IS NULL OR wanted !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false;END IF;
 RETURN app.reward_source_roster_allowed(wanted::uuid)
  OR EXISTS(SELECT 1 FROM public.reward_data_sync_run r WHERE r.id=app.reward_data_correction_held() AND r.unit_id=wanted::uuid);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_source_roster_reading() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The forced tables the roster reads, for the held sync and the person refreshing that review only (the creator's
-- owner policies admit a human creator).
CREATE POLICY reward_data_sync_pay_change ON public.reward_snapshot_comp_movement FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND ((SELECT app.reward_data_sync_runner()) OR (SELECT app.reward_source_roster_reading())));
--> statement-breakpoint
CREATE POLICY reward_data_sync_architecture_position ON public.job_architecture_position_revision FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND ((SELECT app.reward_data_sync_runner()) OR (SELECT app.reward_source_roster_reading())));
--> statement-breakpoint
CREATE POLICY reward_data_sync_architecture_catalogue ON public.job_architecture_catalogue_revision FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND ((SELECT app.reward_data_sync_runner()) OR (SELECT app.reward_source_roster_reading())));
--> statement-breakpoint
-- The forced tables a run's writer reads (release state, upload, set-up) and re-works (the engine's budget snapshot and
-- payroll basis of an opened review), for the held sync and a person's own correction only.
CREATE POLICY reward_data_sync_governance_read ON public.reward_governance FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer()));
--> statement-breakpoint
CREATE POLICY reward_data_sync_upload_read ON public.reward_uploaded_review FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer()));
--> statement-breakpoint
CREATE POLICY reward_data_sync_setup_read ON public.reward_unit_setup FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer()));
--> statement-breakpoint
CREATE POLICY reward_data_sync_public_write ON public.reward_governance_public FOR ALL TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())) WITH CHECK(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer()));
--> statement-breakpoint
CREATE POLICY reward_data_sync_pat_basis_write ON public.reward_pat_basis FOR ALL TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())) WITH CHECK(tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer()));
--> statement-breakpoint
-- 4. Admission, called by the physical worker before its claim (core/bulk-job-worker.ts). One tenant/year per call,
--    never a tenant loop. From 02:00 Kuala Lumpur: the nightly run of an open year (KL day on or before 31 December),
--    or the final run (first KL day after 31 December, until a final run succeeds). A failed run (its job failed or was
--    cancelled) is admitted again one hour after it ended, up to attempt 4; after that, the next night. `p_at` is the
--    clock (the worker passes none, so now(); the owner-only DB tests pass a Kuala Lumpur night).
CREATE FUNCTION app.reward_data_sync_admit(p_at timestamptz DEFAULT now()) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE day date:=(p_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date;wanted record;failed record;run uuid:=gen_random_uuid();job uuid:=gen_random_uuid();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND (rolname='ai_hr_owner' OR rolsuper)) OR app.current_user_id() IS NOT NULL THEN RAISE EXCEPTION 'Physical worker required' USING ERRCODE='42501';END IF;
 -- 88e26a6f: one failure notice per tenant, year and night to Group Rewards and HR Admin (the first failed attempt of the
 -- night; later attempts of the same night are marked without another notice). One run per call, never a tenant loop.
 SELECT r.id,r.tenant_id,r.year,r.kl_day,r.attempt INTO failed FROM public.reward_data_sync_run r JOIN public.bulk_job j ON j.id=r.job_id
 WHERE r.actor_kind='system' AND r.failure_noticed_at IS NULL AND r.state IN('queued','running') AND j.state IN('failed','cancelled')
 ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED;
 IF failed.id IS NOT NULL THEN
  PERFORM set_config('app.tenant_id',failed.tenant_id::text,true);PERFORM set_config('app.user_id','',true);
  IF NOT EXISTS(SELECT 1 FROM public.reward_data_sync_run x WHERE x.tenant_id=failed.tenant_id AND x.year=failed.year AND x.kl_day=failed.kl_day AND x.actor_kind='system' AND x.failure_noticed_at IS NOT NULL) THEN
   INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
   VALUES(failed.tenant_id,'reward-data-sync',failed.id,'reward-data.sync-failed','system',NULL,jsonb_build_object('year',failed.year,'klDay',failed.kl_day,'attempt',failed.attempt,
    -- The previous night also failed (noticed, nothing synced that night): the notice says the sync is still failing.
    'stillFailing',EXISTS(SELECT 1 FROM public.reward_data_sync_run p WHERE p.tenant_id=failed.tenant_id AND p.year=failed.year AND p.kl_day=failed.kl_day-1
      AND p.actor_kind='system' AND p.failure_noticed_at IS NOT NULL)
     AND NOT EXISTS(SELECT 1 FROM public.reward_data_sync_run p WHERE p.tenant_id=failed.tenant_id AND p.year=failed.year AND p.kl_day=failed.kl_day-1
      AND p.actor_kind='system' AND p.state IN('done','partial'))));
  END IF;
  UPDATE public.reward_data_sync_run SET failure_noticed_at=now() WHERE id=failed.id;
 END IF;
 IF (p_at AT TIME ZONE 'Asia/Kuala_Lumpur')::time<'02:00'::time THEN RETURN NULL;END IF;
 SELECT y.tenant_id,y.year,y.cycle_id,coalesce(last.attempt,0)+1 AS attempt INTO wanted
 FROM public.reward_year_cycle y
 JOIN public.tenant tenant ON tenant.id=y.tenant_id AND tenant.status IN('active','trial')
 LEFT JOIN public.reward_year_data d ON d.tenant_id=y.tenant_id AND d.year=y.year
 LEFT JOIN LATERAL(SELECT r.attempt,r.state,j.state AS job_state,coalesce(j.finished_at,r.finished_at) AS ended FROM public.reward_data_sync_run r LEFT JOIN public.bulk_job j ON j.id=r.job_id
  WHERE r.tenant_id=y.tenant_id AND r.year=y.year AND r.kl_day=day AND r.actor_kind='system' ORDER BY r.attempt DESC LIMIT 1) last ON true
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
 ON CONFLICT(tenant_id,year,kl_day,attempt) WHERE actor_kind='system' DO NOTHING;
 IF NOT FOUND THEN RETURN NULL;END IF;
 INSERT INTO public.bulk_job(id,tenant_id,kind,created_by,context,operation_key,exclusive_key,input)
 VALUES(job,wanted.tenant_id,'reward_data_sync',NULL,'{}'::jsonb,run,'native',jsonb_build_object('runId',run));
 INSERT INTO app.bulk_job_seal(job_id,tenant_id,input_digest,plan_digest) VALUES(job,wanted.tenant_id,app.bulk_job_value_digest(jsonb_build_object('runId',run)),app.bulk_job_value_digest(NULL));
 RETURN job;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_admit(timestamptz) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 5. The run's reviews: live annual reviews of the year that are not uploaded awards, with their stage. A nightly run
--    covers only reviews still being prepared (an unreleased draft, the cycle refresh's predicate without its seat
--    clause); the final run covers every one (the step decides, under the review's lock, whether it is updated or only
--    compared).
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
-- 6. A review's roster as at p_as_of, in one statement, for both writers of a review's data: the held sync (the run's own
--    date) and a person refreshing one review (service.ts planSourceRefreshTx: the per-review refresh and the 31 Dec
--    correction; the review's Refresh capability, any date up to today in Kuala Lumpur). It is the
--    creator's source (8170 app.reward_config_create_planned_unit) plus its completion's OneHR result, job architecture
--    and confidentiality floor (7710), each without the human creator checks. {"blocked":code} when the review cannot
--    be updated for a data reason (it keeps its data); otherwise {"roster":{employmentId:source},"left":{employmentId:
--    {terminatedOn,movedOn}}} for the review's entries no longer in it. Never writes.
CREATE FUNCTION app.reward_source_roster(p_unit uuid,p_as_of date) RETURNS jsonb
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
  WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.hired_on<=p_as_of AND (e.terminated_on IS NULL OR e.terminated_on>p_as_of)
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
 IF NOT held THEN PERFORM set_config('app.reward_roster_unit','',true);END IF;
 RETURN jsonb_build_object('roster',roster,'left',gone);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_source_roster(uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_source_roster(uuid,date) TO ai_hr_app;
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
-- 7. One review's outcome, in the step's own short transaction (the held sync), or in the person's correction
--    transaction. The planner (packs/rewards/data-update.ts, shared by both) read the review at p_revision in stage
--    p_stage: 'open' (an unreleased draft still being prepared), 'route' (released, or with an approver) or 'settled'
--    (approved for payroll or posted). Under the review's lock the stage and revision must still be those, else nothing
--    is written ('failed', review_changed; the next run reads it again).
--     - open: the entries take the new sources with verification cleared (the manual refresh's rule).
--     - route: the entries take the new sources and keep their facts, marked "Changed in 31 Dec data"; the review stays
--       at its step, its approval pin is kept and an approver at bg..ec must accept the update before approving
--       (app.reward_data_update_accept); the engine's budget snapshot and payroll basis (p_projection, computed by the
--       engine in TypeScript) replace the stale ones; the route is told ('reward-unit.data-updated').
--     - settled: nothing changes; each difference is listed for Group Rewards (applied=false).
--    Every changed person's earlier source is kept (reward_entry_source_prior). With no change, an open or route
--    review's data date still moves to the run's date (no new revision). Returns the number of people.
CREATE FUNCTION app.reward_data_sync_record(p_run uuid,p_unit uuid,p_revision integer,p_stage text,p_reason text,p_changes jsonb,p_counts jsonb,p_projection jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r public.reward_data_sync_run%ROWTYPE;u public.reward_unit%ROWTYPE;people integer;n integer:=0;m integer:=0;
 actual text;released boolean;fp text;who_type public.actor_type;who uuid;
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
  OR (p_reason IS NOT NULL AND p_reason NOT IN('structure_pending','overlapping_assignment','review_changed','other'))
  OR (p_projection IS NOT NULL AND (p_stage<>'route' OR jsonb_typeof(p_projection->'snapshot')<>'object' OR coalesce(p_projection->'snapshot'->>'basis','') !~ '^[0-9a-f]{64}$'
   OR jsonb_typeof(p_projection->'standardPayrollCents')<>'number' OR jsonb_typeof(p_projection->'hPayrollCents')<>'number'
   OR (p_projection->>'standardPayrollCents')::numeric NOT BETWEEN 0 AND 9007199254740991 OR (p_projection->>'hPayrollCents')::numeric NOT BETWEEN 0 AND 9007199254740991))
 THEN RAISE EXCEPTION 'Invalid Rewards data sync outcome' USING ERRCODE='22023';END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL AND kind='annual' FOR UPDATE NOWAIT;
 IF u.id IS NULL THEN RETURN 0;END IF;
 released:=coalesce((SELECT g.state->'preparation'->>'state' FROM public.reward_governance g WHERE g.unit_id=u.id AND g.tenant_id=t),'preparing')='released';
 actual:=CASE WHEN EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t) OR u.status NOT IN('draft','bg','gr','ctro','ec','approved','posted') THEN 'other'
  WHEN u.status IN('approved','posted') THEN 'settled' WHEN u.status='draft' AND u.preparation_required AND NOT released THEN 'open' ELSE 'route' END;
 IF actual<>p_stage OR u.revision<>p_revision OR (r.mode='nightly' AND actual<>'open') THEN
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
  IF actual<>'settled' THEN UPDATE public.reward_unit SET snapshot_date=r.as_of WHERE id=u.id AND tenant_id=t AND snapshot_date IS DISTINCT FROM r.as_of AND (r.mode<>'nightly' OR snapshot_date<r.as_of);END IF;
  RETURN 0;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_changes) x(entry_id uuid,fresh boolean,employment_id uuid,source jsonb,facts jsonb,recommendation jsonb,categories jsonb)
  WHERE x.entry_id IS NULL OR x.fresh IS NULL OR x.employment_id IS NULL OR jsonb_typeof(x.source)<>'object' OR x.source->>'employmentId' IS DISTINCT FROM x.employment_id::text
   OR jsonb_typeof(x.categories)<>'array' OR (actual<>'settled' AND jsonb_typeof(x.facts)<>'object') OR (actual<>'settled' AND x.fresh AND jsonb_typeof(x.recommendation)<>'object'))
 OR (SELECT count(DISTINCT x.employment_id) FROM jsonb_to_recordset(p_changes) x(employment_id uuid))<>people
 THEN RAISE EXCEPTION 'Invalid Rewards data sync changes' USING ERRCODE='22023';END IF;
 -- The earlier source of each changed person (null for someone who joined), with their name and code for the list.
 INSERT INTO public.reward_entry_source_prior(tenant_id,run_id,unit_id,company_id,entry_id,employment_id,person_id,employee_code,person_name,prior_source,categories,applied)
 SELECT t,r.id,u.id,u.company_id,CASE WHEN e.id IS NOT NULL OR actual<>'settled' THEN x.entry_id END,x.employment_id,nullif(x.source->>'personId','')::uuid,
  left(coalesce(x.source->>'employeeCode',''),100),left(coalesce(x.source->>'name',''),300),e.source,ARRAY(SELECT jsonb_array_elements_text(x.categories)),actual<>'settled'
 FROM jsonb_to_recordset(p_changes) x(entry_id uuid,fresh boolean,employment_id uuid,source jsonb,categories jsonb)
 LEFT JOIN public.reward_entry e ON NOT x.fresh AND e.id=x.entry_id AND e.unit_id=u.id AND e.tenant_id=t AND e.employment_id=x.employment_id;
 IF actual='settled' THEN
  INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,stage_at_apply,changed_people,counts,applied)
  VALUES(t,r.id,u.id,u.company_id,'pending',u.status,people,coalesce(p_counts,'{}'::jsonb),false) ON CONFLICT(run_id,unit_id) DO NOTHING;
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
 VALUES(t,'reward-unit',u.id,'reward-unit.sources-refreshed',who_type,who,jsonb_build_object('revision',u.revision+1,'from',u.snapshot_date,'asOf',r.as_of,'counts',coalesce(p_counts,'{}'::jsonb),'changed',people,'runId',r.id,'mode',r.mode));
 IF actual='route' THEN
  -- Everyone on the review's route is told (core/notification-registry.ts); counts only, no names or pay.
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  VALUES(t,'reward-unit',u.id,'reward-unit.data-updated',who_type,who,jsonb_build_object('runId',r.id,'mode',r.mode,'asOf',r.as_of,'changed',people,'stage',u.status,'acceptRequired',u.status IN('bg','gr','ctro','ec')));
 END IF;
 INSERT INTO public.reward_unit_data_update(tenant_id,run_id,unit_id,company_id,outcome,stage_at_apply,changed_people,counts,applied,needs_accept,revision_after)
 VALUES(t,r.id,u.id,u.company_id,'applied',u.status,people,coalesce(p_counts,'{}'::jsonb),true,actual='route' AND u.status IN('bg','gr','ctro','ec'),u.revision+1) ON CONFLICT(run_id,unit_id) DO NOTHING;
 RETURN people;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_record(uuid,uuid,integer,text,text,jsonb,jsonb,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_sync_record(uuid,uuid,integer,text,text,jsonb,jsonb,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- 8. The run's end: counts from its review rows, done or partial (some reviews kept their data for a data reason),
--    the final data recorded for the year, one Activity row (Configuration change log) by the system or, for a late
--    correction, by the person with their reason, and one summary notice to Group Rewards for the final data.
CREATE FUNCTION app.reward_data_sync_finish(p_run uuid,p_reviews integer) RETURNS jsonb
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
 END IF;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id)
 VALUES(t,'preparation',CASE r.mode WHEN 'final' THEN 'data-final' WHEN 'correction' THEN 'data-refresh' ELSE 'data-sync' END,r.cycle_id,
  left((CASE r.mode WHEN 'final' THEN '31 Dec data taken · ' WHEN 'correction' THEN '31 Dec data refreshed · '||coalesce(company_name,'')||' · ' ELSE 'Employee data sync · ' END)||coalesce(cycle_name,'Rewards '||r.year),300),
  coalesce((SELECT array_agg(DISTINCT x.company_id) FROM public.reward_unit_data_update x WHERE x.run_id=r.id AND x.tenant_id=t),'{}'),r.as_of::text,r.actor_kind,
  CASE WHEN r.actor_kind='user' THEN r.actor_id END,CASE WHEN r.actor_kind='user' THEN person END,
  CASE r.mode WHEN 'final' THEN 'Employee data taken as at '||r.as_of||' from Employee Core (final data).' WHEN 'correction' THEN r.reason ELSE 'Nightly employee data sync from Employee Core, data as at '||r.as_of||'.' END,
  false,least(c.records,100000),jsonb_build_object('area','preparation','itemLabel',coalesce(cycle_name,'Rewards '||r.year),'changedCount',least(c.records,100000),'affected','[]'::jsonb,'highImpact','[]'::jsonb,
   'lines',lines,'reviews',greatest(p_reviews,0),'changedReviews',c.changed,'failedReviews',c.failed,'pendingReviews',c.pending,'runId',r.id,'mode',r.mode),
  CASE WHEN r.actor_kind='user' THEN r.unit_id END);
 RETURN jsonb_build_object('state',outcome_state,'changedReviews',c.changed,'changedRecords',c.records,'failedReviews',c.failed,'pendingReviews',c.pending);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_finish(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_sync_finish(uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- 9. Readers. The status line of a cycle's year (Data Centre, both tabs, in the Data check's own statement, so the
--    page reads no more statements): the year's state, the latest system run (a failed job is a failed run) and the
--    latest completed one. Company names of reviews not updated, and the late-correction link, only for whole-group
--    Group Rewards. No pay value.
CREATE FUNCTION app.reward_data_sync_status(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH c AS(SELECT y.year FROM public.reward_cycle y WHERE y.tenant_id=app.current_tenant_id() AND y.id=p_cycle AND app.current_user_id() IS NOT NULL),
 latest AS(SELECT r.*,j.state AS job_state,coalesce(j.finished_at,r.finished_at) AS ended FROM c JOIN public.reward_data_sync_run r ON r.tenant_id=app.current_tenant_id() AND r.year=c.year AND r.actor_kind='system'
  LEFT JOIN public.bulk_job j ON j.id=r.job_id ORDER BY r.created_at DESC,r.attempt DESC LIMIT 1),
 ok AS(SELECT r.* FROM c JOIN public.reward_data_sync_run r ON r.tenant_id=app.current_tenant_id() AND r.year=c.year AND r.actor_kind='system' WHERE r.state IN('done','partial') ORDER BY r.finished_at DESC LIMIT 1),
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
--> statement-breakpoint
-- 10. The "Updated to 31 Dec data" flag of reviews the viewer can see (Home, Approvals: in Home's existing second
--     statement): the latest update the final data or a late correction applied to each, the number of people it changed
--     and whether an approver must still accept it. Counts and dates only.
CREATE FUNCTION app.reward_data_update_flags(p_units uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_object_agg(x.unit_id::text,jsonb_build_object('runId',x.run_id,'mode',x.mode,'asOf',x.as_of,'at',x.created_at,'changed',x.changed_people,
  'pendingAccept',x.pending,'acceptedAt',x.accepted_at)),'{}'::jsonb)
 FROM(SELECT DISTINCT ON (d.unit_id) d.unit_id,d.run_id,r.mode,r.as_of,d.created_at,d.changed_people,d.accepted_at,
   (d.needs_accept AND d.accepted_at IS NULL AND u.status=d.stage_at_apply AND u.revision=d.revision_after
    AND NOT EXISTS(SELECT 1 FROM public.reward_decision dc WHERE dc.unit_id=u.id AND dc.tenant_id=u.tenant_id AND dc.created_at>d.created_at)) AS pending
  FROM public.reward_unit_data_update d JOIN public.reward_data_sync_run r ON r.id=d.run_id AND r.tenant_id=d.tenant_id
  JOIN public.reward_unit u ON u.id=d.unit_id AND u.tenant_id=d.tenant_id AND u.deleted_at IS NULL
  WHERE d.tenant_id=app.current_tenant_id() AND app.current_user_id() IS NOT NULL AND d.unit_id=ANY(p_units[1:500]) AND d.outcome='applied' AND r.mode IN('final','correction')
   AND app.reward_capability(d.unit_id,'review.view')
  ORDER BY d.unit_id,d.created_at DESC) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_update_flags(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_update_flags(uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- Whether an approver must still accept a 31 Dec update before approving (service.ts decideRewardUnitTx, in its
-- preparation statement): the update applied at the review's current step and revision, with no decision since.
CREATE FUNCTION app.reward_data_update_pending(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_unit u JOIN public.reward_unit_data_update d ON d.unit_id=u.id AND d.tenant_id=u.tenant_id
  WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND app.current_user_id() IS NOT NULL AND d.needs_accept AND d.accepted_at IS NULL
   AND d.stage_at_apply=u.status AND d.revision_after=u.revision
   AND NOT EXISTS(SELECT 1 FROM public.reward_decision dc WHERE dc.unit_id=u.id AND dc.tenant_id=u.tenant_id AND dc.created_at>d.created_at))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_update_pending(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_update_pending(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The review's latest 31 Dec update with each changed person's earlier source, for the before/after panel on the
-- review (the service shows only people the viewer may see, model.ts visibleEntry, and works out figures with the
-- engine). Null when the final data changed nothing on it.
CREATE FUNCTION app.reward_data_update_view(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('runId',d.run_id,'mode',r.mode,'asOf',r.as_of,'at',d.created_at,'changed',d.changed_people,'counts',d.counts,'stage',d.stage_at_apply,
  'needsAccept',d.needs_accept,'acceptedAt',d.accepted_at,'acceptedBy',(SELECT p.full_name FROM public.app_user a JOIN public.person p ON p.id=a.person_id AND p.tenant_id=a.tenant_id WHERE a.id=d.accepted_by),
  'pendingAccept',d.needs_accept AND d.accepted_at IS NULL AND u.status=d.stage_at_apply AND u.revision=d.revision_after
   AND NOT EXISTS(SELECT 1 FROM public.reward_decision dc WHERE dc.unit_id=u.id AND dc.tenant_id=u.tenant_id AND dc.created_at>d.created_at),
  'people',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',p.employment_id,'entryId',p.entry_id,'categories',to_jsonb(p.categories),'prior',p.prior_source) ORDER BY p.employee_code,p.employment_id),'[]'::jsonb)
   FROM public.reward_entry_source_prior p WHERE p.run_id=d.run_id AND p.unit_id=d.unit_id AND p.tenant_id=d.tenant_id AND p.applied))
 FROM public.reward_unit u
 JOIN LATERAL(SELECT x.* FROM public.reward_unit_data_update x JOIN public.reward_data_sync_run y ON y.id=x.run_id AND y.tenant_id=x.tenant_id
  WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id AND x.outcome='applied' AND y.mode IN('final','correction') ORDER BY x.created_at DESC LIMIT 1) d ON true
 JOIN public.reward_data_sync_run r ON r.id=d.run_id AND r.tenant_id=d.tenant_id
 WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND app.current_user_id() IS NOT NULL AND app.reward_capability(u.id,'review.view')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_update_view(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_update_view(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The approver at the review's current step accepts the update applied to it (authorize first: their own seat at
-- that step with the decide capability, not viewing as someone else). The service then pins the updated inputs for
-- approval in the same transaction and records the acceptance on the review's Activity.
CREATE FUNCTION app.reward_data_update_accept(p_unit uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u public.reward_unit%ROWTYPE;d public.reward_unit_data_update%ROWTYPE;
BEGIN
 IF app.current_user_id() IS NULL OR NOT app.reward_not_viewing_as() OR NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Your Rewards role does not permit this action.' USING ERRCODE='42501';END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL AND kind='annual' FOR UPDATE;
 IF u.id IS NULL OR u.status NOT IN('bg','gr','ctro','ec') OR NOT u.status IN(SELECT app.reward_roles(u.id)) OR NOT coalesce(app.reward_capability(u.id,'review.decide'),false)
 THEN RAISE EXCEPTION 'Only the approver at this step can accept the 31 Dec update.' USING ERRCODE='42501';END IF;
 SELECT x.* INTO d FROM public.reward_unit_data_update x WHERE x.unit_id=u.id AND x.tenant_id=t AND x.needs_accept AND x.accepted_at IS NULL AND x.stage_at_apply=u.status
  AND NOT EXISTS(SELECT 1 FROM public.reward_decision dc WHERE dc.unit_id=u.id AND dc.tenant_id=u.tenant_id AND dc.created_at>x.created_at)
 ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE;
 IF d.id IS NULL THEN RAISE EXCEPTION 'There is no 31 Dec update to accept on this review.' USING ERRCODE='22023';END IF;
 IF d.revision_after<>u.revision THEN RAISE EXCEPTION 'The review changed after the 31 Dec update. Return it to draft to check it again.' USING ERRCODE='22023';END IF;
 UPDATE public.reward_unit_data_update SET accepted_by=app.current_user_id(),accepted_at=now() WHERE id=d.id;
 RETURN jsonb_build_object('runId',d.run_id,'changed',d.changed_people,'stage',d.stage_at_apply);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_update_accept(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_update_accept(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 11. Data Centre's "what changed" list for whole-group Group Rewards: by company (each review a run updated,
--     compared or could not update) or by person (each changed person, applied or only listed for a review approved
--     for payroll), for the cycle's year, optionally one run and one outcome, newest first. Keyset pages of at most 100
--     rows (p_after: the last row's key, review or employment and run ids, so no name travels in an address) with a total capped at 1,001 ("1,000+"). Never the viewer's own
--     record; restricted (EC) people only with the restricted row. No pay.
CREATE FUNCTION app.reward_data_changes(p_cycle uuid,p_by text,p_outcome text,p_run uuid,p_after text,p_size integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH c AS(SELECT y.year FROM public.reward_cycle y WHERE y.tenant_id=app.current_tenant_id() AND y.id=p_cycle AND coalesce(app.reward_cycle_readiness_allowed(),false)
   AND p_by IN('company','person') AND coalesce(p_outcome,'all') IN('all','applied','pending','failed')
   AND (p_after IS NULL OR p_after ~ '^[0-9a-f-]{36}:[0-9a-f-]{36}$')),
 me AS(SELECT a.person_id FROM public.app_user a WHERE a.id=app.current_user_id() AND a.tenant_id=app.current_tenant_id()),
 runs AS(SELECT r.* FROM c JOIN public.reward_data_sync_run r ON r.tenant_id=app.current_tenant_id() AND r.year=c.year AND r.state IN('done','partial')
  AND (r.changed_reviews+r.pending_reviews+r.failed_reviews)>0),
 lim AS(SELECT least(greatest(coalesce(p_size,50),1),100) AS n),
 companies AS(SELECT d.*,r.mode,r.as_of,r.finished_at,co.legal_name,co.legal_name AS sort_name,d.unit_id::text||':'||d.run_id::text AS sort_key FROM runs r JOIN public.reward_unit_data_update d ON d.run_id=r.id AND d.tenant_id=r.tenant_id
  JOIN public.company co ON co.id=d.company_id AND co.tenant_id=d.tenant_id
  WHERE p_by='company' AND (p_run IS NULL OR r.id=p_run) AND coalesce(p_outcome,'all') IN('all',d.outcome)),
 units AS(SELECT u.unit_id,app.reward_level_rank(app.reward_unit_level(u.unit_id,'restricted.view'))>=1 AS restricted
  FROM (SELECT DISTINCT p.unit_id FROM runs r JOIN public.reward_entry_source_prior p ON p.run_id=r.id AND p.tenant_id=r.tenant_id WHERE p_by='person' AND (p_run IS NULL OR r.id=p_run)) u),
 people AS(SELECT p.*,r.mode,r.as_of,r.finished_at,co.legal_name,co.legal_name||' '||p.employee_code AS sort_name,p.employment_id::text||':'||p.run_id::text AS sort_key
  FROM runs r JOIN public.reward_entry_source_prior p ON p.run_id=r.id AND p.tenant_id=r.tenant_id
  JOIN public.company co ON co.id=p.company_id AND co.tenant_id=p.tenant_id JOIN units un ON un.unit_id=p.unit_id
  LEFT JOIN public.reward_entry e ON e.id=p.entry_id AND e.tenant_id=p.tenant_id
  WHERE p_by='person' AND (p_run IS NULL OR r.id=p_run) AND coalesce(p_outcome,'all')<>'failed' AND (coalesce(p_outcome,'all')='all' OR (p_outcome='applied')=p.applied)
   AND p.person_id IS DISTINCT FROM (SELECT person_id FROM me)
   AND (un.restricted OR (coalesce(p.prior_source->>'confidentialityFloor','')<>'ec' AND coalesce(e.facts->>'confidentiality','')<>'ec'))),
 -- The page after the cursor: newest first, then by name and key.
 company_page AS(SELECT x.* FROM companies x LEFT JOIN (SELECT finished_at,sort_name,sort_key FROM companies WHERE sort_key=p_after) k ON true
  WHERE k.sort_key IS NULL OR x.finished_at<k.finished_at OR (x.finished_at=k.finished_at AND (x.sort_name,x.sort_key)>(k.sort_name,k.sort_key))
  ORDER BY x.finished_at DESC,x.sort_name,x.sort_key LIMIT (SELECT n FROM lim)+1),
 people_page AS(SELECT x.* FROM people x LEFT JOIN (SELECT finished_at,sort_name,sort_key FROM people WHERE sort_key=p_after) k ON true
  WHERE k.sort_key IS NULL OR x.finished_at<k.finished_at OR (x.finished_at=k.finished_at AND (x.sort_name,x.sort_key)>(k.sort_name,k.sort_key))
  ORDER BY x.finished_at DESC,x.sort_name,x.sort_key LIMIT (SELECT n FROM lim)+1)
 SELECT jsonb_build_object('year',c.year,'by',p_by,'size',(SELECT n FROM lim),
  'runs',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'mode',r.mode,'asOf',r.as_of,'at',r.finished_at,'actorKind',r.actor_kind,'changedRecords',r.changed_records,'pendingReviews',r.pending_reviews,'failedReviews',r.failed_reviews) ORDER BY r.finished_at DESC),'[]'::jsonb)
   FROM (SELECT * FROM runs ORDER BY finished_at DESC LIMIT 60) r),
  'total',CASE p_by WHEN 'company' THEN (SELECT count(*) FROM (SELECT 1 FROM companies LIMIT 1001) z) ELSE (SELECT count(*) FROM (SELECT 1 FROM people LIMIT 1001) z) END,
  'more',CASE p_by WHEN 'company' THEN (SELECT count(*) FROM company_page)>(SELECT n FROM lim) ELSE (SELECT count(*) FROM people_page)>(SELECT n FROM lim) END,
  'rows',CASE p_by WHEN 'company' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.unit_id,'company',x.legal_name,'runId',x.run_id,'mode',x.mode,'asOf',x.as_of,'at',x.finished_at,
    'outcome',x.outcome,'reason',x.reason,'stage',x.stage_at_apply,'changed',x.changed_people,'counts',x.counts,'needsAccept',x.needs_accept,'acceptedAt',x.accepted_at,
    'key',x.sort_key) ORDER BY x.finished_at DESC,x.sort_name,x.sort_key),'[]'::jsonb)
    FROM (SELECT * FROM company_page ORDER BY finished_at DESC,sort_name,sort_key LIMIT (SELECT n FROM lim)) x)
   ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.unit_id,'company',x.legal_name,'runId',x.run_id,'mode',x.mode,'asOf',x.as_of,'at',x.finished_at,
    'employeeCode',x.employee_code,'name',x.person_name,'categories',to_jsonb(x.categories),'applied',x.applied,
    'key',x.sort_key) ORDER BY x.finished_at DESC,x.sort_name,x.sort_key),'[]'::jsonb)
    FROM (SELECT * FROM people_page ORDER BY finished_at DESC,sort_name,sort_key LIMIT (SELECT n FROM lim)) x) END)
 FROM c
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_changes(uuid,text,text,uuid,text,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_changes(uuid,text,text,uuid,text,integer) TO ai_hr_app;
--> statement-breakpoint
-- 12. A late correction after the final data: whole-group Group Rewards refreshes one review's 31 December data with a
--     reason ("Refresh 31 Dec data", Data Centre). Authorize first; then the run (the person, the review, the reason)
--     is opened for this transaction only, and the same roster, record and finish apply it with the same rules as the
--     final run, in the person's one transaction (packs/rewards/data-update.ts applyRewardDataCorrection).
CREATE FUNCTION app.reward_data_correction_begin(p_unit uuid,p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u public.reward_unit%ROWTYPE;yr integer;run uuid:=gen_random_uuid();
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT app.principal_snapshot_current() OR NOT app.reward_not_viewing_as() OR NOT coalesce(app.reward_cycle_readiness_allowed(),false)
 THEN RAISE EXCEPTION 'Only Group Rewards for the whole group can refresh the 31 Dec data.' USING ERRCODE='42501';END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 4000 THEN RAISE EXCEPTION 'Give a reason of at least 10 characters.' USING ERRCODE='22023';END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL AND kind='annual';
 IF u.id IS NULL OR EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t) THEN RAISE EXCEPTION 'This review cannot be refreshed from Employee Core.' USING ERRCODE='22023';END IF;
 yr:=(u.policy->>'year')::integer;
 IF NOT EXISTS(SELECT 1 FROM public.reward_year_data d WHERE d.tenant_id=t AND d.year=yr AND d.state='final') THEN RAISE EXCEPTION 'The 31 Dec data is not final yet; the nightly sync still updates this review.' USING ERRCODE='22023';END IF;
 IF nullif(current_setting('app.reward_data_correction',true),'') IS NOT NULL THEN RAISE EXCEPTION 'One correction per transaction' USING ERRCODE='22023';END IF;
 INSERT INTO public.reward_data_sync_run(id,tenant_id,year,cycle_id,mode,as_of,kl_day,attempt,state,actor_kind,actor_id,unit_id,reason,started_at)
 VALUES(run,t,yr,u.cycle_id,'correction',make_date(yr,12,31),timezone('Asia/Kuala_Lumpur',now())::date,1,'running','user',app.current_user_id(),u.id,btrim(p_reason),now());
 PERFORM set_config('app.reward_data_correction',run::text,true);
 RETURN run;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_correction_begin(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_correction_begin(uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- 13. Notice audiences (employment ids, as every Rewards recipient reader): whole-group Group Rewards for a run's
--     summary, plus HR Admin (the Rewards whole-group grant and the tenant's HR Admin role) for a failed night.
CREATE FUNCTION app.reward_data_sync_recipients(p_run uuid,p_hr_admin boolean) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH run AS(SELECT r.tenant_id FROM public.reward_data_sync_run r WHERE r.id=p_run AND r.tenant_id=app.current_tenant_id() AND r.actor_kind='system'),
 holder AS(
  SELECT g.user_id FROM public.reward_group_role_grant g JOIN run ON run.tenant_id=g.tenant_id
   WHERE g.active AND (g.role='gr' OR (p_hr_admin AND g.role='hr_admin')) AND app.reward_group_person_eligible(g.user_id)
  UNION
  SELECT r.app_user_id FROM public.role_assignment r JOIN run ON run.tenant_id=r.tenant_id WHERE p_hr_admin AND r.role::text='hr_admin')
 SELECT DISTINCT e.id FROM holder h JOIN run ON true
  JOIN public.app_user a ON a.id=h.user_id AND a.tenant_id=run.tenant_id
  JOIN public.employment e ON e.person_id=a.person_id AND e.tenant_id=a.tenant_id
 WHERE a.archived_at IS NULL AND a.person_id IS NOT NULL AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND e.terminated_on IS NULL
  AND app.is_admin() AND (app.current_user_id() IS NULL OR app.is_group_admin())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sync_recipients(uuid,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_sync_recipients(uuid,boolean) TO ai_hr_app;
--> statement-breakpoint
-- 14. Board 182c7136 (Eligibility & dates): the review snapshot date is fixed at 31 December of the cycle's reward year.
--   a. Saved cycle settings with another snapshot date get one appended revision with the fixed date (revision + 1, the
--      last editor kept as updated_by), each recorded in the Rewards change log as a system change (before and after).
--      One set-based statement; reward_config_change is FORCE ROW LEVEL SECURITY, lifted for this insert only (8120).
--   b. app.reward_cycle_setting_valid (8190 body; the reward_cycle_setting CHECK): snapshotDate must be a 31 December.
--      Existing rows are not rechecked; after (a) every saved row passes.
--   c. app.reward_cycle_setting_year_fixed (owner-only BEFORE INSERT/UPDATE trigger): that 31 December must be the
--      cycle's own reward year. The only writer is app.reward_cycle_setting_save (7960), one row per save, which maps
--      the refusal (23514) to "a date check failed; nothing was saved"; the trigger reads that one cycle row by its key.
ALTER TABLE public.reward_config_change NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
WITH old AS (SELECT s.tenant_id,s.cycle_id,s.settings->>'snapshotDate' AS before,c.year,c.name FROM public.reward_cycle_setting s
  JOIN public.reward_cycle c ON c.tenant_id=s.tenant_id AND c.id=s.cycle_id
  WHERE s.settings->>'snapshotDate' IS DISTINCT FROM c.year::text||'-12-31'),
fixed AS (UPDATE public.reward_cycle_setting s SET settings=jsonb_set(s.settings,'{snapshotDate}',to_jsonb(old.year::text||'-12-31')),revision=s.revision+1,updated_at=now()
  FROM old WHERE s.tenant_id=old.tenant_id AND s.cycle_id=old.cycle_id
  RETURNING s.tenant_id,s.cycle_id,s.revision,old.before,old.year,old.name)
INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,changed_count,summary)
SELECT f.tenant_id,'preparation','saved',f.cycle_id,left('Eligibility & dates · '||coalesce(f.name,'Rewards '||f.year),300),'{}',f.revision::text,'system',
 'Review snapshot date fixed at 31 December of the reward year (board 182c7136).',1,
 jsonb_build_object('area','preparation','itemLabel',left('Eligibility & dates · '||coalesce(f.name,'Rewards '||f.year),300),'changedCount',1,'affected','[]'::jsonb,'highImpact','[]'::jsonb,
  'lines',jsonb_build_array(jsonb_build_object('key','snapshotDate','label','Review snapshot date','before',f.before,'after',f.year::text||'-12-31')))
FROM fixed f;
--> statement-breakpoint
ALTER TABLE public.reward_config_change FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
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
  -- 182c7136: the review snapshot date is fixed at 31 December (of the cycle's year: app.reward_cycle_setting_year_fixed).
  AND coalesce(s->>'snapshotDate' ~ '^\d{4}-12-31$',false)
$$;
--> statement-breakpoint
CREATE FUNCTION app.reward_cycle_setting_year_fixed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.settings->>'snapshotDate' IS DISTINCT FROM (SELECT c.year::text||'-12-31' FROM public.reward_cycle c WHERE c.tenant_id=NEW.tenant_id AND c.id=NEW.cycle_id) THEN
  RAISE EXCEPTION 'invalid-settings: snapshotDate is 31 December of the reward year' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_setting_year_fixed() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER reward_cycle_setting_year_fixed BEFORE INSERT OR UPDATE OF settings,cycle_id ON public.reward_cycle_setting
 FOR EACH ROW EXECUTE FUNCTION app.reward_cycle_setting_year_fixed();
