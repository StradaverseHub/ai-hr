-- AI-native rebuild, slice S4: named agents, agent mandates, the multi-step runner's records and the acting session
-- (ADR 2026-12-14 AI-native rebuild, "Addendum: S4 runner and agent identity", with its "Build adjustments").
-- Provisional 9520, journal index 12920 (docs/MIGRATION-ALLOCATION.md); renumbered above whatever has landed at
-- integration, never at 9700 or above. Applies as the restricted owner. Carries no deployment authority.
--
-- Dormant twice. Nothing live calls core/agent-run, and the one-row release gate below (do_it_enabled=false, owner
-- only) makes the agent's commit refuse even if a run reached it. Turning the gate on needs its own migration and an
-- owner decision.
--
-- Shape:
--   app.ai_agent                 one named worker per tenant and key (closed registry: 'leave'); no names, no text.
--   public.teras_mandate         + agent_id, company_ids, contracts (frozen at grant, as name@revision) for the new
--                                job type 'agent_skill'. Rows of the other job types never carry them.
--   teras_mandate_job_type_enablement + the caps for steps per run and changes per day.
--   app.ai_agent_run             one run of an agent under a mandate, for one company: business state only (the bulk
--                                job owns execution). Codes and ids only.
--   app.ai_agent_run_step        one tool call of a run: codes, ids and digests only; no output, no model text.
--   app.ai_agent_release_gate    the owner-only switch for "do it".
-- Row security is enabled and forced on every new table; ai_hr_app and PUBLIC have no table grant. Every read and write
-- goes through the owner-only definers below, which bind the tenant and the login from the session.
--
-- The acting session. A step's write transaction calls app.ai_agent_step_begin, which checks the run, the step, the
-- lease, the narrowed grantor, the mandate, the agent, both keys, the switches and the limits, takes the share locks and
-- the per-mandate lock, writes began_xact on the step and sets the transaction-local app.ai_agent_acting value.
-- app.ai_agent_acting() re-checks that value cheaply wherever it is used: it names this transaction, this transaction
-- began the step, and the worker still holds the run's lease. A value left on a reused connection names an old
-- transaction and fails; the application role cannot write began_xact, so the value cannot be forged.
--
-- Person-only paths refuse an acting session (9510's person functions already do, folded in before 9510 was applied):
-- the legacy own-leave confirms (their one store), the outcome follow-up, learning signal and task memory writes
-- (RESTRICTIVE policies), and, by guard triggers: every decision table (any write, or, where the agent's own leave
-- changes write undecided rows, any write that decides, deletes a decided row or changes a decision: the leave request,
-- its per-date rows, its cancellation request, their steps and the personnel posting), the control tables, the
-- reporting line (delegate edges hand approval duty on), the leave approval policy, templates and priority rules with
-- their cutover (the routing itself), the notice and payroll check acknowledgements and the Rewards access list review.
-- test/agent-run-acting.test.ts scans the schema: a table that looks like a decision fails the build until it is
-- guarded here or listed there as not a decision, with the reason.
--
-- Events. a_ai_agent_event_attribution sorts before a_bulk_job_event_attribution (5014), a_teras_loop_event_attribution
-- (2004) and the hash chain. Inside a valid acting session an event becomes the agent principal's, with
-- payload.agentAttribution {v:1,kind:'mandate',...}. Outside one nothing changes, except that a payload already
-- claiming kind 'mandate' is refused as a forgery. A present-but-invalid acting value, or acting together with a loop
-- attribution, refuses the event.
--
-- Locks. A step holds, in order: Access (shared, or the owner's mode at commit), the run row, the agent row then the
-- mandate row FOR SHARE, the per-mandate advisory lock; then S3's record row NOWAIT and, last, the AI control lock.
-- Revocation and retirement update the mandate and agent rows, so they wait for a step in flight and every later step
-- refuses. One order for the agent and its mandates everywhere: the agent row first. Step begin takes both FOR SHARE in
-- that order, the grant takes the agent FOR SHARE before it writes its mandate, and retirement updates the agent and
-- then its mandates, so retirement never deadlocks with a step and never misses a mandate granted while it runs.
--
-- Errors: 42501 not yours or not admitted; 22023 malformed; 54000 admission bound; 55P03 busy; 0A000 "do it" while the
-- release gate is off. The step definers answer a refusal as a code ({refused:...}) and set nothing.

-- ── The release gate ──
CREATE TABLE app.ai_agent_release_gate (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 do_it_enabled boolean NOT NULL DEFAULT false,
 changed_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO app.ai_agent_release_gate(id,do_it_enabled) VALUES(true,false);
--> statement-breakpoint
ALTER TABLE app.ai_agent_release_gate ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent_release_gate FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE app.ai_agent_release_gate FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The owner reads it (its definers and its own session); only the owner's own session changes it.
CREATE POLICY ai_agent_release_gate_owner_read ON app.ai_agent_release_gate FOR SELECT TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_release_gate'::regclass)));
--> statement-breakpoint
CREATE POLICY ai_agent_release_gate_owner_write ON app.ai_agent_release_gate FOR UPDATE TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_release_gate'::regclass)))
 WITH CHECK (id);
--> statement-breakpoint
-- ── Agents ──
CREATE TABLE app.ai_agent (
 tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 agent_key text NOT NULL CHECK(agent_key IN ('leave')),
 version integer NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- Nominal: the agent outlives the login row as audit.
 created_by_user_id uuid NOT NULL,
 retired_at timestamptz,
 retired_by_user_id uuid,
 PRIMARY KEY(tenant_id,id),
 CHECK((retired_at IS NULL)=(retired_by_user_id IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX ai_agent_active_key ON app.ai_agent(tenant_id,agent_key) WHERE retired_at IS NULL;
--> statement-breakpoint
-- An agent is never deleted; only retirement changes it, once, and raises its version.
CREATE FUNCTION app.ai_agent_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'An agent is retired, never deleted' USING ERRCODE='42501';END IF;
 IF OLD.retired_at IS NOT NULL OR NEW.retired_at IS NULL
  OR (to_jsonb(NEW)-'version'-'retired_at'-'retired_by_user_id') IS DISTINCT FROM (to_jsonb(OLD)-'version'-'retired_at'-'retired_by_user_id') THEN
  RAISE EXCEPTION 'Only retirement changes an agent' USING ERRCODE='42501';END IF;
 NEW.version:=OLD.version+1;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_guard() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_agent_guard BEFORE UPDATE OR DELETE ON app.ai_agent FOR EACH ROW EXECUTE FUNCTION app.ai_agent_guard();
--> statement-breakpoint
-- ── Agent mandates (the one mandate owner, 0924) ──
ALTER TABLE public.teras_mandate ADD COLUMN agent_id uuid,ADD COLUMN company_ids uuid[],ADD COLUMN contracts text[];
--> statement-breakpoint
ALTER TABLE public.teras_mandate DROP CONSTRAINT teras_mandate_job_type_check;
--> statement-breakpoint
ALTER TABLE public.teras_mandate ADD CONSTRAINT teras_mandate_job_type_check
 CHECK (job_type IN ('team_absence_weekly_summary','daily_digest','agent_skill'));
--> statement-breakpoint
-- An agent mandate names its agent, 1 to 50 companies and 1 to 50 contracts frozen as name@revision; no other mandate
-- carries any of them.
ALTER TABLE public.teras_mandate ADD CONSTRAINT teras_mandate_agent_skill_check CHECK (CASE WHEN job_type='agent_skill' THEN
 agent_id IS NOT NULL AND coalesce(cardinality(company_ids),0) BETWEEN 1 AND 50 AND array_position(company_ids,NULL) IS NULL
 AND coalesce(cardinality(contracts),0) BETWEEN 1 AND 50 AND array_position(contracts,NULL) IS NULL
 AND array_to_string(contracts,',') ~ '^[a-z][a-z0-9_]{0,39}(\.[a-z][a-z0-9_]{0,39}){1,3}@[1-9][0-9]{0,6}(,[a-z][a-z0-9_]{0,39}(\.[a-z][a-z0-9_]{0,39}){1,3}@[1-9][0-9]{0,6})*$'
 ELSE agent_id IS NULL AND company_ids IS NULL AND contracts IS NULL END);
--> statement-breakpoint
ALTER TABLE public.teras_mandate ADD CONSTRAINT teras_mandate_agent_fk FOREIGN KEY(tenant_id,agent_id) REFERENCES app.ai_agent(tenant_id,id);
--> statement-breakpoint
CREATE INDEX teras_mandate_agent_idx ON public.teras_mandate(tenant_id,agent_id) WHERE agent_id IS NOT NULL;
--> statement-breakpoint
-- A person grants an agent mandate only through app.ai_agent_mandate_grant (which checks the agent, the companies and
-- the contracts); the application role's own grant policy never writes one.
CREATE POLICY teras_mandate_agent_skill_definer_only ON public.teras_mandate AS RESTRICTIVE FOR INSERT TO ai_hr_app
 WITH CHECK (job_type<>'agent_skill');
--> statement-breakpoint
ALTER TABLE public.teras_mandate_job_type_enablement DROP CONSTRAINT teras_mandate_job_type_enablement_job_type_check;
--> statement-breakpoint
ALTER TABLE public.teras_mandate_job_type_enablement ADD CONSTRAINT teras_mandate_job_type_enablement_job_type_check
 CHECK (job_type IN ('team_absence_weekly_summary','daily_digest','agent_skill'));
--> statement-breakpoint
ALTER TABLE public.teras_mandate_job_type_enablement
 ADD COLUMN max_steps_per_run integer NOT NULL DEFAULT 8 CHECK(max_steps_per_run BETWEEN 1 AND 12),
 ADD COLUMN max_changes_per_day integer NOT NULL DEFAULT 20 CHECK(max_changes_per_day BETWEEN 1 AND 50);
--> statement-breakpoint
-- ── Runs and steps ──
CREATE TABLE app.ai_agent_run (
 tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 -- Nominal ids: the run outlives these rows as audit.
 mandate_id uuid NOT NULL,
 mandate_version integer NOT NULL CHECK(mandate_version>=1),
 agent_id uuid NOT NULL,
 grantor_user_id uuid NOT NULL,
 company_id uuid NOT NULL,
 skill_key text NOT NULL CHECK(skill_key ~ '^[a-z][a-z0-9_]{0,39}\.[a-z][a-z0-9_]{0,39}$'),
 input_digest text CHECK(input_digest ~ '^[a-f0-9]{64}$'),
 trigger text NOT NULL CHECK(trigger IN ('now','schedule')),
 state text NOT NULL CHECK(state IN ('proposed','running','awaiting_human','completed','refused','failed','cancelled','uncertain')),
 outcome_reason text CHECK(outcome_reason ~ '^[a-z][a-z0-9_]{0,39}$'),
 steps_done integer NOT NULL DEFAULT 0 CHECK(steps_done BETWEEN 0 AND 12),
 changes_done integer NOT NULL DEFAULT 0 CHECK(changes_done BETWEEN 0 AND 5),
 ai_generation integer NOT NULL CHECK(ai_generation>=0),
 bulk_job_id uuid,
 waiting_review_id uuid,
 resume_after timestamptz,
 resume_seq integer NOT NULL DEFAULT 0 CHECK(resume_seq BETWEEN 0 AND 1000),
 -- Resume admissions of this wake that failed or found no session (app.ai_agent_run_resume_defer): each pushes the
 -- run's next try back (1, 2, 4 ... minutes, at most an hour), so a run that keeps failing never holds the tick.
 resume_failures integer NOT NULL DEFAULT 0 CHECK(resume_failures BETWEEN 0 AND 1000),
 -- The grantor asked to stop the run while it was running (app.ai_agent_run_cancel): its next step refuses.
 cancel_requested_at timestamptz,
 subject_employment_id uuid,
 operation_key uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 erased_at timestamptz,
 PRIMARY KEY(tenant_id,id),
 UNIQUE(tenant_id,operation_key),
 CHECK((state IN ('completed','refused','failed','cancelled','uncertain'))=(finished_at IS NOT NULL)),
 CHECK(state IN ('completed','proposed','running','awaiting_human') OR outcome_reason IS NOT NULL),
 CHECK(state='awaiting_human' OR (waiting_review_id IS NULL AND resume_after IS NULL)),
 CHECK(erased_at IS NULL OR (input_digest IS NULL AND subject_employment_id IS NULL))
);
--> statement-breakpoint
CREATE INDEX ai_agent_run_mandate ON app.ai_agent_run(tenant_id,mandate_id,created_at DESC);
--> statement-breakpoint
CREATE INDEX ai_agent_run_company ON app.ai_agent_run(tenant_id,company_id,created_at DESC,id DESC);
--> statement-breakpoint
-- The group administrator's page (newest first).
CREATE INDEX ai_agent_run_newest ON app.ai_agent_run(tenant_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX ai_agent_run_grantor ON app.ai_agent_run(tenant_id,grantor_user_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX ai_agent_run_subject ON app.ai_agent_run(tenant_id,subject_employment_id) WHERE subject_employment_id IS NOT NULL;
--> statement-breakpoint
-- The worker's resume scan, across tenants.
CREATE INDEX ai_agent_run_resume_due ON app.ai_agent_run(resume_after,tenant_id,id) WHERE state='awaiting_human' AND resume_after IS NOT NULL;
--> statement-breakpoint
CREATE TABLE app.ai_agent_run_step (
 tenant_id uuid NOT NULL,
 run_id uuid NOT NULL,
 seq integer NOT NULL CHECK(seq BETWEEN 1 AND 12),
 -- The run's mandate, for the per-mandate daily change count.
 mandate_id uuid NOT NULL,
 began_xact xid8,
 tool text NOT NULL CHECK(tool IN ('find','describe','read','preview','run','commit')),
 contract text CHECK(contract ~ '^[a-z][a-z0-9_]{0,39}(\.[a-z][a-z0-9_]{0,39}){1,3}$'),
 call_digest text CHECK(call_digest ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('planned','done','refused','failed')),
 answer text CHECK(answer IN ('do_it','ask_me','send_to_approver','refuse')),
 reason text CHECK(reason ~ '^[a-z][a-z0-9_]{0,39}$'),
 review_id uuid,
 receipt_kind text CHECK(receipt_kind ~ '^[a-z][a-z0-9_]{0,59}$'),
 receipt_target_id uuid,
 outside_text boolean NOT NULL DEFAULT true,
 tokens integer NOT NULL DEFAULT 0 CHECK(tokens>=0),
 cost_nanos bigint NOT NULL DEFAULT 0 CHECK(cost_nanos>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,run_id,seq),
 FOREIGN KEY(tenant_id,run_id) REFERENCES app.ai_agent_run(tenant_id,id),
 CHECK(state<>'planned' OR (answer IS NULL AND receipt_kind IS NULL)),
 CHECK(state IN ('planned','done') OR reason IS NOT NULL),
 CHECK((receipt_kind IS NULL)=(receipt_target_id IS NULL)),
 CHECK(tool NOT IN ('run','commit') OR contract IS NOT NULL),
 CHECK(tool<>'commit' OR review_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX ai_agent_run_step_mandate_changes ON app.ai_agent_run_step(tenant_id,mandate_id,created_at) WHERE tool='run' AND began_xact IS NOT NULL;
--> statement-breakpoint
-- A run's identity never changes. Once it ends it is final, except for person erasure. The retention runner's and the
-- worker's own sessions (no tenant) may only wake a waiting run or put its next try back (resume_after, resume_failures).
CREATE FUNCTION app.ai_agent_run_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE fixed text[]:=ARRAY['tenant_id','id','mandate_id','mandate_version','agent_id','grantor_user_id','company_id','skill_key','trigger',
 'ai_generation','operation_key','created_at'];
 wiping text[]:=ARRAY['input_digest','subject_employment_id','erased_at','state','outcome_reason','finished_at','updated_at',
  'waiting_review_id','resume_after'];
 j_old jsonb:=to_jsonb(OLD);j_new jsonb:=to_jsonb(NEW);
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'An agent run is audit' USING ERRCODE='42501';END IF;
 IF OLD.erased_at IS NOT NULL THEN RAISE EXCEPTION 'An agent run is final' USING ERRCODE='42501';END IF;
 IF NEW.erased_at IS NOT NULL THEN
  IF current_setting('app.ai_agent_run_erasing',true) IS DISTINCT FROM OLD.tenant_id::text OR j_new-wiping IS DISTINCT FROM j_old-wiping
   OR (OLD.state IN ('proposed','running','awaiting_human') AND (NEW.state<>'cancelled' OR NEW.outcome_reason IS DISTINCT FROM 'erased'))
   OR (OLD.state NOT IN ('proposed','running','awaiting_human') AND (NEW.state,NEW.outcome_reason,NEW.finished_at) IS DISTINCT FROM (OLD.state,OLD.outcome_reason,OLD.finished_at)) THEN
   RAISE EXCEPTION 'An agent run is final' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 IF OLD.state IN ('completed','refused','failed','cancelled','uncertain') THEN RAISE EXCEPTION 'An agent run is final' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM unnest(fixed) k WHERE j_new->k IS DISTINCT FROM j_old->k) THEN
  RAISE EXCEPTION 'An agent run''s identity never changes' USING ERRCODE='42501';END IF;
 IF app.current_tenant_id() IS NULL
  AND (j_new-'resume_after'-'resume_failures'-'updated_at' IS DISTINCT FROM j_old-'resume_after'-'resume_failures'-'updated_at') THEN
  RAISE EXCEPTION 'Only a resume changes a run outside its tenant' USING ERRCODE='42501';END IF;
 NEW.updated_at:=clock_timestamp();
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_guard() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_agent_run_guard BEFORE UPDATE OR DELETE ON app.ai_agent_run FOR EACH ROW EXECUTE FUNCTION app.ai_agent_run_guard();
--> statement-breakpoint
CREATE FUNCTION app.ai_agent_run_step_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE fixed text[]:=ARRAY['tenant_id','run_id','seq','mandate_id','tool','contract','created_at'];
 j_old jsonb:=to_jsonb(OLD);j_new jsonb:=to_jsonb(NEW);
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'An agent run step is audit' USING ERRCODE='42501';END IF;
 IF current_setting('app.ai_agent_run_erasing',true) IS NOT DISTINCT FROM OLD.tenant_id::text THEN
  IF j_new-'call_digest'-'updated_at' IS DISTINCT FROM j_old-'call_digest'-'updated_at' OR NEW.call_digest IS NOT NULL THEN
   RAISE EXCEPTION 'An agent run step is final' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 IF OLD.state<>'planned' OR EXISTS(SELECT 1 FROM unnest(fixed) k WHERE j_new->k IS DISTINCT FROM j_old->k)
  OR (OLD.call_digest IS NOT NULL AND NEW.call_digest IS DISTINCT FROM OLD.call_digest) THEN
  RAISE EXCEPTION 'An agent run step is final' USING ERRCODE='42501';END IF;
 NEW.updated_at:=clock_timestamp();
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_step_guard() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_agent_run_step_guard BEFORE UPDATE OR DELETE ON app.ai_agent_run_step FOR EACH ROW EXECUTE FUNCTION app.ai_agent_run_step_guard();
--> statement-breakpoint
ALTER TABLE app.ai_agent ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent_run ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent_run FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent_run_step ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent_run_step FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE app.ai_agent,app.ai_agent_run,app.ai_agent_run_step FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The definers: the physical owner as current user (inside a SECURITY DEFINER function), the session's tenant only.
CREATE POLICY ai_agent_definer ON app.ai_agent FOR ALL TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()))
 WITH CHECK (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY ai_agent_run_definer ON app.ai_agent_run FOR ALL TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()))
 WITH CHECK (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
-- The retention runner's and the worker's own owner sessions (no tenant): they see waiting runs only, and may only wake
-- one (the guard limits the change to resume_after). Expiry of a card closes it in that session, and its run must wake.
CREATE POLICY ai_agent_run_waiting_owner ON app.ai_agent_run FOR ALL TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass))
  AND state='awaiting_human')
 WITH CHECK (state='awaiting_human');
--> statement-breakpoint
CREATE POLICY ai_agent_run_step_definer ON app.ai_agent_run_step FOR ALL TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_step'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()))
 WITH CHECK (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_step'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
-- ── The acting value ──
-- Presence only, no lock and no table: setting it can only make a session refuse itself. For policies and triggers.
CREATE FUNCTION app.ai_agent_acting_present() RETURNS boolean
 LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT nullif(current_setting('app.ai_agent_acting',true),'') IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_acting_present() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_acting_present() TO ai_hr_app;
--> statement-breakpoint
-- The acting value of this transaction, checked: NULL when none is set; refused (42501) when one is set but does not
-- name this transaction, a step this transaction began, a running run of the session's login, or a lease the session
-- still holds. Returns the run's facts for attribution, all read from the run (the mandate version is the run's, which
-- step begin found equal to the mandate's), never from the value.
CREATE FUNCTION app.ai_agent_acting() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE raw text:=nullif(current_setting('app.ai_agent_acting',true),'');v jsonb;r app.ai_agent_run%ROWTYPE;
 s app.ai_agent_run_step%ROWTYPE;a app.ai_agent%ROWTYPE;p uuid;
BEGIN
 IF raw IS NULL THEN RETURN NULL;END IF;
 BEGIN v:=raw::jsonb;EXCEPTION WHEN others THEN RAISE EXCEPTION 'AI agent acting value invalid' USING ERRCODE='42501';END;
 IF jsonb_typeof(v)<>'object' OR v->>'v' IS DISTINCT FROM '1' OR coalesce(v->>'run','')!~'^[0-9a-f-]{36}$'
  OR coalesce(v->>'step','')!~'^[0-9]{1,2}$' OR v->>'xact' IS DISTINCT FROM pg_current_xact_id()::text THEN
  RAISE EXCEPTION 'AI agent acting value invalid' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=app.current_tenant_id() AND id=(v->>'run')::uuid;
 SELECT * INTO s FROM app.ai_agent_run_step WHERE tenant_id=r.tenant_id AND run_id=r.id AND seq=(v->>'step')::integer;
 IF r.id IS NULL OR s.run_id IS NULL OR s.began_xact IS DISTINCT FROM pg_current_xact_id() OR r.state<>'running'
  OR r.grantor_user_id IS DISTINCT FROM app.current_user_id() OR r.mandate_id::text IS DISTINCT FROM v->>'mandate'
  OR r.bulk_job_id IS NULL OR NOT app.bulk_job_capability_held(r.bulk_job_id) THEN
  RAISE EXCEPTION 'AI agent acting value invalid' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM app.ai_agent WHERE tenant_id=r.tenant_id AND id=r.agent_id;
 SELECT id INTO p FROM app.ai_agent_principal WHERE tenant_id=r.tenant_id;
 RETURN jsonb_build_object('v',1,'kind','mandate','agentId',r.agent_id,'agentKey',a.agent_key,'mandateId',r.mandate_id,
  'mandateVersion',r.mandate_version,'grantorUserId',r.grantor_user_id,'runId',r.id,'step',s.seq,'reviewId',s.review_id,
  'companyId',r.company_id,'principalId',p);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_acting() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The run's live checks, shared by planning and step begin (no lock): '' when the step may go, else the refusal code.
CREATE FUNCTION app._ai_agent_run_refusal(r app.ai_agent_run) RETURNS text
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m public.teras_mandate%ROWTYPE;a app.ai_agent%ROWTYPE;k public.teras_mandate_job_type_enablement%ROWTYPE;
 c public.teras_mandate_control%ROWTYPE;
BEGIN
 SELECT * INTO m FROM public.teras_mandate WHERE tenant_id=r.tenant_id AND id=r.mandate_id;
 SELECT * INTO a FROM app.ai_agent WHERE tenant_id=r.tenant_id AND id=r.agent_id;
 SELECT * INTO k FROM public.teras_mandate_job_type_enablement WHERE tenant_id=r.tenant_id AND job_type='agent_skill';
 SELECT * INTO c FROM public.teras_mandate_control WHERE tenant_id=r.tenant_id;
 IF r.cancel_requested_at IS NOT NULL THEN RETURN 'cancelled';END IF;
 IF m.id IS NULL OR m.job_type<>'agent_skill' OR m.revoked_at IS NOT NULL OR clock_timestamp()<m.valid_from OR clock_timestamp()>=m.valid_until
  OR m.version<>r.mandate_version OR m.grantor_user_id<>r.grantor_user_id OR m.agent_id IS DISTINCT FROM r.agent_id
  OR NOT (r.company_id=ANY(m.company_ids)) THEN RETURN 'mandate_ended';END IF;
 IF a.id IS NULL OR a.retired_at IS NOT NULL THEN RETURN 'agent_retired';END IF;
 IF k.tenant_id IS NULL OR NOT k.enabled THEN RETURN 'job_type_off';END IF;
 IF coalesce(c.stopped,false) OR coalesce(c.version,0)<>r.ai_generation THEN RETURN 'ai_stopped';END IF;
 RETURN '';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_agent_run_refusal(app.ai_agent_run) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The grantor's session narrowed to the run's company: every claimed grant is for that company and never super_admin,
-- every claimed role is a claimed grant's, and the login is current (archived, blocked or a lost grant fails here).
CREATE FUNCTION app._ai_agent_session_narrowed(r app.ai_agent_run) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT DISTINCT FROM r.grantor_user_id AND app.current_agent_principal() IS NULL
  AND app.principal_snapshot_current() IS TRUE
  AND EXISTS(SELECT 1 FROM app.current_grants())
  AND NOT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.company_id IS DISTINCT FROM r.company_id OR g.role='super_admin')
  AND NOT EXISTS(SELECT 1 FROM unnest(app.current_roles()) claimed(role) WHERE NOT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role=claimed.role))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_agent_session_narrowed(app.ai_agent_run) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The grantor's live grants narrowed to a company: a grant for the company or an ancestor, or a group-wide one, becomes
-- the same role at the company; other companies' grants and super_admin are dropped.
CREATE FUNCTION app._ai_agent_narrowed_grants(p_user uuid,p_company uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('role',g->>'role','companyId',p_company)),'[]'::jsonb)
 FROM app.principal(p_user) p CROSS JOIN LATERAL jsonb_array_elements(p.grants) g
 WHERE g->>'role'<>'super_admin' AND (nullif(g->>'companyId','') IS NULL OR nullif(g->>'companyId','')::uuid=p_company
  OR app.is_company_descendant(p_company,nullif(g->>'companyId','')::uuid))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_agent_narrowed_grants(uuid,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- ── Grant: agents and agent mandates ──
-- A group administrator creates the agent for a key (again: the same active agent) and the tenant's agent principal.
CREATE FUNCTION app.ai_agent_create(p_key text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();v_id uuid;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE OR app.is_group_admin() IS NOT TRUE THEN
  RAISE EXCEPTION 'AI agent unavailable' USING ERRCODE='42501';END IF;
 IF p_key IS NULL OR p_key NOT IN ('leave') THEN RAISE EXCEPTION 'AI agent unavailable' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-agent:'||t::text||':'||p_key,0));
 SELECT id INTO v_id FROM app.ai_agent WHERE tenant_id=t AND agent_key=p_key AND retired_at IS NULL;
 IF v_id IS NOT NULL THEN RETURN v_id;END IF;
 INSERT INTO app.ai_agent_principal(tenant_id) VALUES(t) ON CONFLICT(tenant_id) DO NOTHING;
 INSERT INTO app.ai_agent(tenant_id,agent_key,created_by_user_id) VALUES(t,p_key,u) RETURNING id INTO v_id;
 RETURN v_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_create(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_create(text) TO ai_hr_app;
--> statement-breakpoint
-- A group administrator retires an agent: final, and every mandate naming it is revoked in the same transaction. The agent
-- row is updated before its mandates (the header's lock order).
CREATE FUNCTION app.ai_agent_retire(p_agent uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();n integer;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE OR app.is_group_admin() IS NOT TRUE THEN
  RAISE EXCEPTION 'AI agent unavailable' USING ERRCODE='42501';END IF;
 UPDATE app.ai_agent SET retired_at=clock_timestamp(),retired_by_user_id=u WHERE tenant_id=t AND id=p_agent AND retired_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI agent unavailable' USING ERRCODE='42501';END IF;
 UPDATE public.teras_mandate SET revoked_at=clock_timestamp(),revoked_by_user_id=u,revoked_by='administrator'
  WHERE tenant_id=t AND agent_id=p_agent AND revoked_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_retire(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_retire(uuid) TO ai_hr_app;
--> statement-breakpoint
-- A person grants an agent mandate as themself (key 2; key 1 is the enablement). core/agent-run/grant.ts freezes the
-- contracts (the skills' contracts at their current revisions, within the agent's ceiling, never a decision, control or
-- always-a-person contract) and names the roles that may hold them. Here: both keys open and not stopped; the agent
-- active; each company in the tenant and covered by one of the person's own non-super_admin grants of those roles
-- (group-wide, on the company or on an ancestor); the limits within the enablement's caps; the window within its days.
CREATE FUNCTION app.ai_agent_mandate_grant(p_agent uuid,p_skills text[],p_contracts text[],p_companies uuid[],p_roles text[],
 p_limits jsonb,p_valid_until timestamptz,p_notify text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();v_person uuid;k public.teras_mandate_job_type_enablement%ROWTYPE;
 companies uuid[];v_id uuid;at_time timestamptz:=clock_timestamp();
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE THEN RAISE EXCEPTION 'AI agent mandate unavailable' USING ERRCODE='42501';END IF;
 SELECT person_id INTO v_person FROM public.app_user WHERE id=u AND tenant_id=t AND archived_at IS NULL;
 SELECT * INTO k FROM public.teras_mandate_job_type_enablement WHERE tenant_id=t AND job_type='agent_skill';
 -- The agent row first (the header's lock order): a retirement in flight finishes before this grant reads it.
 PERFORM 1 FROM app.ai_agent a WHERE a.tenant_id=t AND a.id=p_agent FOR SHARE;
 IF v_person IS NULL OR k.tenant_id IS NULL OR NOT k.enabled
  OR EXISTS(SELECT 1 FROM public.teras_mandate_control c WHERE c.tenant_id=t AND c.stopped)
  OR NOT EXISTS(SELECT 1 FROM app.ai_agent a WHERE a.tenant_id=t AND a.id=p_agent AND a.retired_at IS NULL) THEN
  RAISE EXCEPTION 'AI agent mandate unavailable' USING ERRCODE='42501';END IF;
 SELECT coalesce(array_agg(DISTINCT c ORDER BY c),'{}') INTO companies FROM unnest(p_companies) c;
 IF p_skills IS NULL OR coalesce(cardinality(p_skills),0) NOT BETWEEN 1 AND 20
  OR EXISTS(SELECT 1 FROM unnest(p_skills) s WHERE s IS NULL OR s!~'^[a-z][a-z0-9_]{0,39}\.[a-z][a-z0-9_]{0,39}$')
  OR p_roles IS NULL OR coalesce(cardinality(p_roles),0)<1 OR EXISTS(SELECT 1 FROM unnest(p_roles) r WHERE r IS NULL OR r NOT IN ('hr_admin','manager','employee'))
  OR coalesce(cardinality(companies),0) NOT BETWEEN 1 AND 50 OR array_position(companies,NULL) IS NOT NULL
  OR p_limits IS NULL OR jsonb_typeof(p_limits)<>'object'
  OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_limits) x) IS DISTINCT FROM ARRAY['changesPerDay','changesPerRun','runsPerDay','stepsPerRun']
  OR EXISTS(SELECT 1 FROM jsonb_each(p_limits) e WHERE jsonb_typeof(e.value)<>'number' OR (e.value#>>'{}')!~'^[1-9][0-9]?$')
  OR (p_limits->>'runsPerDay')::integer>k.max_runs_per_day OR (p_limits->>'stepsPerRun')::integer>k.max_steps_per_run
  OR (p_limits->>'changesPerDay')::integer>k.max_changes_per_day OR (p_limits->>'changesPerRun')::integer>5
  OR p_notify IS NULL OR p_notify NOT IN ('each_action','daily_summary')
  OR p_valid_until IS NULL OR p_valid_until<=at_time OR p_valid_until>at_time+make_interval(days=>k.max_validity_days) THEN
  RAISE EXCEPTION 'AI agent mandate unavailable' USING ERRCODE='22023';END IF;
 -- Every company of this tenant, and covered by one of the grantor's own grants of a named role. super_admin never counts.
 IF EXISTS(SELECT 1 FROM unnest(companies) c WHERE NOT EXISTS(SELECT 1 FROM public.company co WHERE co.id=c AND co.tenant_id=t)
   OR NOT EXISTS(SELECT 1 FROM app.principal(u) p CROSS JOIN LATERAL jsonb_array_elements(p.grants) g
    WHERE g->>'role'=ANY(p_roles) AND g->>'role'<>'super_admin'
     AND (nullif(g->>'companyId','') IS NULL OR nullif(g->>'companyId','')::uuid=c OR app.is_company_descendant(c,nullif(g->>'companyId','')::uuid)))) THEN
  RAISE EXCEPTION 'AI agent mandate unavailable' USING ERRCODE='42501';END IF;
 INSERT INTO public.teras_mandate(tenant_id,job_type,grantor_user_id,grantor_person_id,scope,limits,schedule,notify,valid_from,valid_until,
  agent_id,company_ids,contracts)
 VALUES(t,'agent_skill',u,v_person,jsonb_build_object('skills',to_jsonb(p_skills)),p_limits,'{}'::jsonb,p_notify,at_time,p_valid_until,
  p_agent,companies,p_contracts)
 RETURNING id INTO v_id;
 RETURN v_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_mandate_grant(uuid,text[],text[],uuid[],text[],jsonb,timestamptz,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_mandate_grant(uuid,text[],text[],uuid[],text[],jsonb,timestamptz,text) TO ai_hr_app;
--> statement-breakpoint
-- Whether an agent mandate covers a contract at its revision now: 'covers', 'outside' (not in its frozen list) or 'ended'
-- (revoked, out of its window, its agent retired, its job type off or the tenant stopped). Asked by a person of the
-- tenant (the grantor or an approver confirming one of its cards) or by a session acting under that mandate.
CREATE FUNCTION app.ai_agent_mandate_covers(p_mandate uuid,p_contract text,p_revision integer) RETURNS text
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();m public.teras_mandate%ROWTYPE;acting jsonb:=app.ai_agent_acting();
BEGIN
 IF t IS NULL OR app.current_agent_principal() IS NOT NULL OR u IS NULL OR app.principal_snapshot_current() IS NOT TRUE
  OR (acting IS NOT NULL AND acting->>'mandateId' IS DISTINCT FROM p_mandate::text) THEN RETURN 'ended';END IF;
 SELECT * INTO m FROM public.teras_mandate WHERE tenant_id=t AND id=p_mandate;
 -- Asked by the grantor, a session acting under the mandate, or an open approver of one of its prepared cards.
 IF acting IS NULL AND m.grantor_user_id IS DISTINCT FROM u AND NOT EXISTS(SELECT 1 FROM app.ai_change_review_approver v
   JOIN app.ai_change_review r ON r.tenant_id=v.tenant_id AND r.id=v.review_id
   WHERE v.tenant_id=t AND v.approver_user_id=u AND v.state='open' AND r.mandate_id=p_mandate AND r.state='prepared') THEN
  RETURN 'ended';END IF;
 IF m.id IS NULL OR m.job_type<>'agent_skill' OR m.revoked_at IS NOT NULL OR clock_timestamp()<m.valid_from OR clock_timestamp()>=m.valid_until
  OR NOT EXISTS(SELECT 1 FROM app.ai_agent a WHERE a.tenant_id=t AND a.id=m.agent_id AND a.retired_at IS NULL)
  OR NOT EXISTS(SELECT 1 FROM public.teras_mandate_job_type_enablement k WHERE k.tenant_id=t AND k.job_type='agent_skill' AND k.enabled)
  OR EXISTS(SELECT 1 FROM public.teras_mandate_control c WHERE c.tenant_id=t AND c.stopped) THEN RETURN 'ended';END IF;
 RETURN CASE WHEN p_contract||'@'||p_revision::text=ANY(m.contracts) THEN 'covers' ELSE 'outside' END;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_mandate_covers(uuid,text,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_mandate_covers(uuid,text,integer) TO ai_hr_app;
--> statement-breakpoint
-- ── Runs ──
-- Admission, by the grantor in their own session ("run now"; a scheduled run is admitted the same way by S7's tick under
-- the grantor's freshly resolved session): the mandate covers the skill and the company, the day's runs are within the
-- limit, and the AI is running. The run is 'proposed' until its bulk job claims it. A repeated operation key returns the
-- first run.
CREATE FUNCTION app.ai_agent_run_admit(p_mandate uuid,p_company uuid,p_skill text,p_trigger text,p_operation_key uuid,
 p_input_digest text,p_subject_employment uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();m public.teras_mandate%ROWTYPE;
 k public.teras_mandate_job_type_enablement%ROWTYPE;r app.ai_agent_run%ROWTYPE;g integer;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF p_operation_key IS NULL OR p_trigger IS NULL OR p_trigger NOT IN ('now','schedule') OR p_skill IS NULL
  OR (p_input_digest IS NOT NULL AND p_input_digest!~'^[a-f0-9]{64}$') THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND operation_key=p_operation_key;
 IF FOUND THEN
  IF r.grantor_user_id<>u OR r.mandate_id<>p_mandate THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('runId',r.id,'existing',true,'state',r.state);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-agent-mandate:'||t::text||':'||p_mandate::text,0));
 SELECT * INTO m FROM public.teras_mandate WHERE tenant_id=t AND id=p_mandate FOR SHARE;
 SELECT * INTO k FROM public.teras_mandate_job_type_enablement WHERE tenant_id=t AND job_type='agent_skill';
 g:=coalesce((SELECT c.version FROM public.teras_mandate_control c WHERE c.tenant_id=t),0);
 IF m.id IS NULL OR m.job_type<>'agent_skill' OR m.grantor_user_id<>u OR m.revoked_at IS NOT NULL
  OR clock_timestamp()<m.valid_from OR clock_timestamp()>=m.valid_until OR NOT (p_company=ANY(m.company_ids))
  OR NOT (m.scope->'skills' ? p_skill) OR k.tenant_id IS NULL OR NOT k.enabled
  OR EXISTS(SELECT 1 FROM public.teras_mandate_control c WHERE c.tenant_id=t AND c.stopped)
  OR NOT EXISTS(SELECT 1 FROM app.ai_agent a WHERE a.tenant_id=t AND a.id=m.agent_id AND a.retired_at IS NULL)
  OR (p_subject_employment IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.employment e WHERE e.id=p_subject_employment AND e.tenant_id=t)) THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF (SELECT count(*) FROM app.ai_agent_run x WHERE x.tenant_id=t AND x.mandate_id=m.id AND x.created_at>clock_timestamp()-interval '24 hours')
  >=least((m.limits->>'runsPerDay')::integer,k.max_runs_per_day) THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='54000';END IF;
 INSERT INTO app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,company_id,skill_key,input_digest,trigger,
  state,ai_generation,subject_employment_id,operation_key)
 VALUES(t,gen_random_uuid(),m.id,m.version,m.agent_id,u,p_company,p_skill,p_input_digest,p_trigger,'proposed',coalesce(g,0),
  p_subject_employment,p_operation_key)
 RETURNING * INTO r;
 RETURN jsonb_build_object('runId',r.id,'existing',false,'state',r.state);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_admit(uuid,uuid,text,text,uuid,text,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_admit(uuid,uuid,text,text,uuid,text,uuid) TO ai_hr_app;
--> statement-breakpoint
-- The worker's bulk job claims its run, in a fenced transaction of the grantor (the job's creator), whose input names the
-- run and company. A proposed run, a woken waiting run, or the same job's own run again (after a lease loss) is claimed;
-- a run another live job holds is busy (two runners never both run it). Returns the run, the narrowed grants for the
-- run's company, the tenant's agent principal, the recorded steps (codes only), the card of its last step and, for a
-- change step that began but was never recorded (a worker lost after prepare), the record its prepare wrote; or
-- {refused:...}.
CREATE FUNCTION app.ai_agent_run_claim(p_run uuid,p_job uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();r app.ai_agent_run%ROWTYPE;j public.bulk_job%ROWTYPE;
 other text;refusal text;p uuid;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR NOT app.bulk_job_capability_held(p_job) THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO j FROM public.bulk_job WHERE id=p_job AND tenant_id=t;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR UPDATE;
 IF j.id IS NULL OR r.id IS NULL OR j.kind<>'ai_agent_run' OR j.created_by<>u OR r.grantor_user_id<>u
  OR j.input->>'runId' IS DISTINCT FROM p_run::text OR j.input->>'companyId' IS DISTINCT FROM r.company_id::text THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF r.state IN ('completed','refused','failed','cancelled','uncertain') THEN RETURN jsonb_build_object('refused','final','state',r.state);END IF;
 IF r.state='awaiting_human' AND r.resume_after IS NULL THEN RETURN jsonb_build_object('refused','waiting','state',r.state);END IF;
 IF r.state='running' AND r.bulk_job_id IS DISTINCT FROM p_job THEN
  SELECT o.state INTO other FROM public.bulk_job o WHERE o.id=r.bulk_job_id;
  IF other IN ('queued','preparing','running','finalizing','discarding') THEN RETURN jsonb_build_object('refused','busy','state',r.state);END IF;
 END IF;
 IF r.state<>'running' OR r.bulk_job_id IS DISTINCT FROM p_job THEN
  -- Waking a waiting run counts the wake: the next wait's resume admission has a key of its own.
  UPDATE app.ai_agent_run SET state='running',bulk_job_id=p_job,waiting_review_id=NULL,resume_after=NULL,
   resume_seq=CASE WHEN r.state='awaiting_human' THEN least(r.resume_seq+1,1000) ELSE r.resume_seq END
  WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 END IF;
 refusal:=app._ai_agent_run_refusal(r);
 SELECT id INTO p FROM app.ai_agent_principal WHERE tenant_id=t;
 RETURN jsonb_build_object('runId',r.id,'state',r.state,'refusal',nullif(refusal,''),'mandateId',r.mandate_id,'mandateVersion',r.mandate_version,
  'agentId',r.agent_id,'companyId',r.company_id,'skillKey',r.skill_key,'aiGeneration',r.ai_generation,'stepsDone',r.steps_done,
  'changesDone',r.changes_done,'principalId',p,'grants',app._ai_agent_narrowed_grants(u,r.company_id),
  'limits',(SELECT m.limits FROM public.teras_mandate m WHERE m.tenant_id=t AND m.id=r.mandate_id),
  'agentKey',(SELECT a.agent_key FROM app.ai_agent a WHERE a.tenant_id=t AND a.id=r.agent_id),
  'agentIdentityId',(SELECT m.agent_identity_id FROM public.teras_mandate m WHERE m.tenant_id=t AND m.id=r.mandate_id),
  'contracts',(SELECT to_jsonb(m.contracts) FROM public.teras_mandate m WHERE m.tenant_id=t AND m.id=r.mandate_id),
  'personId',(SELECT v.person_id FROM public.app_user v WHERE v.id=u AND v.tenant_id=t),
  -- The card of the run's last step when that step prepared one ("ask me" or "send to approver"), as it stands (codes
  -- only): ended, it is how the card a woken run waited on ended; still open, the run waits on it again (a worker lost
  -- between recording the step and leaving the run waiting).
  'lastCard',(SELECT jsonb_build_object('reviewId',c.id,'state',c.state,'closedReason',c.closed_reason,'receiptKind',c.receipt_kind)
   FROM app.ai_agent_run_step s JOIN app.ai_change_review c ON c.tenant_id=s.tenant_id AND c.id=s.review_id
   WHERE s.tenant_id=t AND s.run_id=r.id AND s.tool='run' AND s.state='done' AND s.answer IN ('ask_me','send_to_approver')
    AND s.seq=(SELECT max(x.seq) FROM app.ai_agent_run_step x WHERE x.tenant_id=t AND x.run_id=r.id)),
  -- The record a began-but-unrecorded change step's prepare wrote (codes and its id), through the run's record index.
  'openRecord',(SELECT jsonb_build_object('seq',s.seq,'reviewId',c.id,'answer',c.answer,'reason',c.reason,'state',c.state)
   FROM app.ai_agent_run_step s JOIN app.ai_change_review c ON c.tenant_id=s.tenant_id AND c.run_id=s.run_id AND c.run_kind='mandate'
    AND c.run_step=s.seq
   WHERE s.tenant_id=t AND s.run_id=r.id AND s.state='planned' AND s.tool='run' AND s.began_xact IS NOT NULL
   ORDER BY s.seq DESC,c.created_at DESC LIMIT 1),
  'steps',coalesce((SELECT jsonb_agg(jsonb_build_object('seq',s.seq,'tool',s.tool,'contract',s.contract,'state',s.state,'answer',s.answer,
   'reason',s.reason,'reviewId',s.review_id,'began',s.began_xact IS NOT NULL,'callDigest',s.call_digest,'receiptKind',s.receipt_kind,
   'receiptTargetId',s.receipt_target_id) ORDER BY s.seq)
   FROM app.ai_agent_run_step s WHERE s.tenant_id=t AND s.run_id=r.id),'[]'::jsonb));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_claim(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_claim(uuid,uuid) TO ai_hr_app;
--> statement-breakpoint
-- The step the planner chose, written 'planned' before anything runs, in the narrowed grantor's fenced transaction. The
-- same seq again with the same call returns it (a retry); the next seq is steps_done+1 within the run's step limit.
-- Returns {planned:true} or {refused:code}; a refusal writes nothing.
CREATE FUNCTION app.ai_agent_step_plan(p_run uuid,p_seq integer,p_tool text,p_contract text,p_call_digest text,p_review uuid,p_outside_text boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r app.ai_agent_run%ROWTYPE;s app.ai_agent_run_step%ROWTYPE;
 k public.teras_mandate_job_type_enablement%ROWTYPE;refusal text;step_limit integer;
BEGIN
 IF t IS NULL OR app.ai_agent_acting_present() OR p_seq IS NULL OR p_tool IS NULL OR p_outside_text IS NULL THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR UPDATE;
 IF r.id IS NULL OR r.state<>'running' OR r.bulk_job_id IS NULL OR NOT app.bulk_job_capability_held(r.bulk_job_id)
  OR NOT app._ai_agent_session_narrowed(r) THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO s FROM app.ai_agent_run_step WHERE tenant_id=t AND run_id=r.id AND seq=p_seq;
 IF FOUND THEN
  IF s.tool<>p_tool OR s.contract IS DISTINCT FROM p_contract OR s.call_digest IS DISTINCT FROM p_call_digest OR s.review_id IS DISTINCT FROM p_review THEN
   RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('planned',s.state='planned','state',s.state);
 END IF;
 refusal:=app._ai_agent_run_refusal(r);
 IF refusal<>'' THEN RETURN jsonb_build_object('refused',refusal);END IF;
 SELECT * INTO k FROM public.teras_mandate_job_type_enablement WHERE tenant_id=t AND job_type='agent_skill';
 step_limit:=least(coalesce((SELECT (m.limits->>'stepsPerRun')::integer FROM public.teras_mandate m WHERE m.tenant_id=t AND m.id=r.mandate_id),8),k.max_steps_per_run,12);
 IF p_seq<>r.steps_done+1 THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='22023';END IF;
 IF p_seq>step_limit THEN RETURN jsonb_build_object('refused','step_limit');END IF;
 INSERT INTO app.ai_agent_run_step(tenant_id,run_id,seq,mandate_id,tool,contract,call_digest,state,review_id,outside_text)
 VALUES(t,r.id,p_seq,r.mandate_id,p_tool,p_contract,p_call_digest,'planned',p_review,p_outside_text);
 UPDATE app.ai_agent_run SET steps_done=p_seq WHERE tenant_id=t AND id=r.id;
 RETURN jsonb_build_object('planned',true,'state','planned');
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_step_plan(uuid,integer,text,text,text,uuid,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_step_plan(uuid,integer,text,text,text,uuid,boolean) TO ai_hr_app;
--> statement-breakpoint
-- Step begin: once at the start of a step's write transaction, after Access (see the header). Returns {acting:...} and
-- sets the acting value, or {refused:code} and sets nothing.
CREATE FUNCTION app.ai_agent_step_begin(p_run uuid,p_seq integer) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r app.ai_agent_run%ROWTYPE;s app.ai_agent_run_step%ROWTYPE;m public.teras_mandate%ROWTYPE;
 k public.teras_mandate_job_type_enablement%ROWTYPE;refusal text;v jsonb;today integer;
BEGIN
 IF t IS NULL OR app.ai_agent_acting_present() OR app.access_lock_mode_held(t) IS NULL
  OR nullif(current_setting('app.teras_loop_attribution',true),'') IS NOT NULL
  OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off' THEN
  RAISE EXCEPTION 'AI agent step unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR UPDATE;
 IF r.id IS NULL OR r.state<>'running' OR r.bulk_job_id IS NULL OR NOT app.bulk_job_capability_held(r.bulk_job_id) THEN
  RETURN jsonb_build_object('refused','lease_lost');END IF;
 IF NOT app._ai_agent_session_narrowed(r) THEN RETURN jsonb_build_object('refused','no_authority');END IF;
 SELECT * INTO s FROM app.ai_agent_run_step WHERE tenant_id=t AND run_id=r.id AND seq=p_seq;
 IF s.run_id IS NULL OR s.state<>'planned' OR s.tool NOT IN ('run','commit') THEN
  RAISE EXCEPTION 'AI agent step unavailable' USING ERRCODE='42501';END IF;
 -- Revocation, renewal and retirement update these rows: they wait for this step, and every later step sees them.
 -- The agent row before the mandate row, the one order of the header.
 PERFORM 1 FROM app.ai_agent WHERE tenant_id=t AND id=r.agent_id FOR SHARE;
 SELECT * INTO m FROM public.teras_mandate WHERE tenant_id=t AND id=r.mandate_id FOR SHARE;
 refusal:=app._ai_agent_run_refusal(r);
 IF refusal<>'' THEN RETURN jsonb_build_object('refused',refusal);END IF;
 -- Changes: per run, and per mandate in any 24 hours, counted under the per-mandate lock. A retried step counts once.
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-agent-mandate:'||t::text||':'||r.mandate_id::text,0));
 IF s.tool='run' AND s.began_xact IS NULL THEN
  SELECT * INTO k FROM public.teras_mandate_job_type_enablement WHERE tenant_id=t AND job_type='agent_skill';
  IF r.changes_done>=least(coalesce((m.limits->>'changesPerRun')::integer,3),5) THEN RETURN jsonb_build_object('refused','change_limit');END IF;
  SELECT count(*) INTO today FROM app.ai_agent_run_step x WHERE x.tenant_id=t AND x.mandate_id=r.mandate_id AND x.tool='run'
   AND x.began_xact IS NOT NULL AND x.created_at>clock_timestamp()-interval '24 hours';
  IF today>=least(coalesce((m.limits->>'changesPerDay')::integer,20),k.max_changes_per_day) THEN RETURN jsonb_build_object('refused','change_limit');END IF;
  UPDATE app.ai_agent_run SET changes_done=changes_done+1 WHERE tenant_id=t AND id=r.id;
 END IF;
 UPDATE app.ai_agent_run_step SET began_xact=pg_current_xact_id() WHERE tenant_id=t AND run_id=r.id AND seq=s.seq;
 v:=jsonb_build_object('v',1,'run',r.id,'step',s.seq,'mandate',r.mandate_id,'xact',pg_current_xact_id()::text);
 PERFORM set_config('app.ai_agent_acting',v::text,true);
 RETURN jsonb_build_object('acting',app.ai_agent_acting());
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_step_begin(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_step_begin(uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- A planned step's outcome: done, refused or failed, with codes and ids only. In the step's own acting transaction or
-- in the narrowed grantor's fenced transaction after a read. A step already recorded is returned unchanged.
CREATE FUNCTION app.ai_agent_step_record(p_run uuid,p_seq integer,p_state text,p_answer text,p_reason text,p_review uuid,
 p_receipt_kind text,p_receipt_target uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r app.ai_agent_run%ROWTYPE;s app.ai_agent_run_step%ROWTYPE;acting jsonb:=app.ai_agent_acting();
BEGIN
 IF t IS NULL OR p_state IS NULL OR p_state NOT IN ('done','refused','failed') THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR UPDATE;
 IF r.id IS NULL OR r.state<>'running' OR r.bulk_job_id IS NULL OR NOT app.bulk_job_capability_held(r.bulk_job_id)
  OR r.grantor_user_id IS DISTINCT FROM app.current_user_id()
  OR (acting IS NOT NULL AND (acting->>'runId' IS DISTINCT FROM p_run::text OR (acting->>'step')::integer IS DISTINCT FROM p_seq)) THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO s FROM app.ai_agent_run_step WHERE tenant_id=t AND run_id=r.id AND seq=p_seq;
 IF s.run_id IS NULL THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF s.state<>'planned' THEN RETURN jsonb_build_object('state',s.state,'changed',false);END IF;
 UPDATE app.ai_agent_run_step SET state=p_state,answer=p_answer,reason=p_reason,review_id=coalesce(review_id,p_review),
  receipt_kind=p_receipt_kind,receipt_target_id=p_receipt_target
 WHERE tenant_id=t AND run_id=r.id AND seq=p_seq;
 RETURN jsonb_build_object('state',p_state,'changed',true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_step_record(uuid,integer,text,text,text,uuid,text,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_step_record(uuid,integer,text,text,text,uuid,text,uuid) TO ai_hr_app;
--> statement-breakpoint
-- The run leaves the worker: it waits on a card (awaiting_human, naming the record) or ends. Fenced, by the grantor.
-- A run its grantor asked to stop never waits: it ends cancelled. And however a stopped run ends, every record of it
-- still prepared is declined as the grantor (S3's own close): the card it would have waited on, a "do it" not yet
-- carried out, and one left open by a claim that saw the stop first or by a retry after a busy close (55P03, which
-- rolls the whole finish back). So no card of a stopped run stays confirmable (S4 follow-up, item 2). Returns the
-- state and reason the run now has.
CREATE FUNCTION app.ai_agent_run_finish(p_run uuid,p_state text,p_reason text,p_review uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r app.ai_agent_run%ROWTYPE;
BEGIN
 IF t IS NULL OR app.ai_agent_acting_present() OR p_state IS NULL
  OR p_state NOT IN ('awaiting_human','completed','refused','failed','cancelled','uncertain')
  OR (p_state='awaiting_human')<>(p_review IS NOT NULL) OR (p_state NOT IN ('completed','awaiting_human') AND p_reason IS NULL) THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR UPDATE;
 IF r.id IS NULL OR r.grantor_user_id IS DISTINCT FROM app.current_user_id() OR r.bulk_job_id IS NULL
  OR NOT app.bulk_job_capability_held(r.bulk_job_id) THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF r.state<>'running' THEN RETURN jsonb_build_object('state',r.state,'reason',r.outcome_reason,'changed',false);END IF;
 -- A card the run waits on is the run's own and still open; one that has already ended wakes the run at once.
 IF p_state='awaiting_human' AND NOT EXISTS(SELECT 1 FROM app.ai_change_review c WHERE c.tenant_id=t AND c.id=p_review AND c.run_id=r.id) THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF r.cancel_requested_at IS NOT NULL THEN
  -- The run first, so a record's close wakes nothing; then the run's prepared records, through the run's record index
  -- (a run prepares at most its changes per run). Row locks NOWAIT: a record being confirmed answers busy, and the
  -- unit retries the whole finish.
  UPDATE app.ai_agent_run SET state=CASE WHEN p_state='awaiting_human' THEN 'cancelled' ELSE p_state END,
   outcome_reason=CASE WHEN p_state='awaiting_human' THEN 'cancelled' ELSE p_reason END,finished_at=clock_timestamp()
  WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
  PERFORM app.ai_change_review_close(c.id,'declined',NULL) FROM app.ai_change_review c
  WHERE c.tenant_id=t AND c.run_id=r.id AND c.run_kind='mandate' AND c.state='prepared' ORDER BY c.id;
  RETURN jsonb_build_object('state',r.state,'reason',r.outcome_reason,'changed',true);
 END IF;
 UPDATE app.ai_agent_run SET state=p_state,outcome_reason=p_reason,waiting_review_id=p_review,
  resume_after=CASE WHEN p_state='awaiting_human' AND EXISTS(SELECT 1 FROM app.ai_change_review c WHERE c.tenant_id=t AND c.id=p_review AND c.state<>'prepared')
   THEN clock_timestamp() END,
  finished_at=CASE WHEN p_state NOT IN ('awaiting_human') THEN clock_timestamp() END
 WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 RETURN jsonb_build_object('state',r.state,'reason',r.outcome_reason,'changed',true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_finish(uuid,text,text,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_finish(uuid,text,text,uuid) TO ai_hr_app;
--> statement-breakpoint
-- The kind's settle, on the worker's owner connection attributed to the job (5014) with the job's tenant bound, for every
-- job that ends (completed, failed or cancelled). A run its job left running (the job failed or was cancelled) ends
-- with the job. For a run that has ended it returns what its outcome records need (core/agent-run/handler.ts), so the
-- owner session reads no table itself: whether the run's summary is missing, and the cards and committed changes of its
-- steps whose own outcome record is missing (a worker lost between a write and its record). Idempotent; an erased run
-- asks for none.
CREATE FUNCTION app.ai_agent_run_settle(p_job uuid,p_state text,p_reason text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r app.ai_agent_run%ROWTYPE;changed boolean:=false;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NOT NULL OR p_job IS NULL OR NOT app.bulk_job_capability_held(p_job)
  OR p_state IS NULL OR p_state NOT IN ('completed','failed','cancelled') OR (p_state='completed')<>(p_reason IS NULL)
  OR (p_reason IS NOT NULL AND p_reason!~'^[a-z][a-z0-9_]{0,39}$') THEN
  RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 -- The job's input still names its run: the kernel clears inputs only after a successful settle.
 SELECT x.* INTO r FROM app.ai_agent_run x
 WHERE x.tenant_id=t AND x.id=(SELECT nullif(j.input->>'runId','')::uuid FROM public.bulk_job j WHERE j.id=p_job AND j.tenant_id=t) FOR UPDATE;
 IF r.id IS NULL THEN RETURN jsonb_build_object('changed',false,'ended',false);END IF;
 IF p_state<>'completed' AND (r.state='proposed' OR (r.state='running' AND r.bulk_job_id IS NOT DISTINCT FROM p_job)) THEN
  UPDATE app.ai_agent_run SET state=p_state,outcome_reason=p_reason,finished_at=clock_timestamp() WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
  changed:=true;
 END IF;
 IF r.state IN ('proposed','running','awaiting_human') THEN RETURN jsonb_build_object('runId',r.id,'state',r.state,'changed',false,'ended',false);END IF;
 RETURN jsonb_build_object('runId',r.id,'state',r.state,'reason',r.outcome_reason,'changed',changed,'ended',true,'mandateId',r.mandate_id,
  'companyId',r.company_id,'skillKey',r.skill_key,'stepsDone',r.steps_done,'createdAt',r.created_at,'finishedAt',r.finished_at,
  'agentIdentityId',(SELECT m.agent_identity_id FROM public.teras_mandate m WHERE m.tenant_id=t AND m.id=r.mandate_id),
  'principalId',(SELECT p.id FROM app.ai_agent_principal p WHERE p.tenant_id=t),
  'summaryMissing',r.erased_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.teras_outcome_record o WHERE o.tenant_id=t AND o.run_id=r.id),
  'missing',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',CASE WHEN s.tool='commit' THEN 'change' ELSE 'card' END,'reviewId',s.review_id,
    'contract',s.contract,'receiptKind',s.receipt_kind,'at',s.updated_at) ORDER BY s.seq)
   FROM app.ai_agent_run_step s WHERE r.erased_at IS NULL AND s.tenant_id=t AND s.run_id=r.id AND s.state='done' AND s.review_id IS NOT NULL
    AND ((s.tool='run' AND s.answer IN ('ask_me','send_to_approver')) OR s.tool='commit')
    AND NOT EXISTS(SELECT 1 FROM public.teras_outcome_record o WHERE o.tenant_id=t AND o.run_id=s.review_id)),'[]'::jsonb));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_settle(uuid,text,text) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- A waiting run whose card has ended wakes: the grantor admits its resume job. One wake, one key: the operation key is
-- the run, the card it waits on and its wake count (resume_seq, counted by the claim that wakes it), so admitting the
-- same wake again returns the same job. The run is not due again for ten minutes, so the tick does not admit it on
-- every pass; if the job of that key ended without waking the run, the next admission counts on and uses a new key.
-- Returns the operation key and the run's company, or {refused:code}.
CREATE FUNCTION app.ai_agent_run_resume_admit(p_run uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();r app.ai_agent_run%ROWTYPE;h text;k uuid;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR UPDATE;
 IF r.id IS NULL OR r.grantor_user_id<>u THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF r.state<>'awaiting_human' OR r.waiting_review_id IS NULL OR r.resume_after IS NULL OR r.resume_after>clock_timestamp() THEN
  RETURN jsonb_build_object('refused','not_due','state',r.state);END IF;
 h:=md5('ai-agent-resume:'||r.id::text||':'||r.waiting_review_id::text||':'||r.resume_seq::text);
 k:=(substr(h,1,8)||'-'||substr(h,9,4)||'-'||substr(h,13,4)||'-'||substr(h,17,4)||'-'||substr(h,21,12))::uuid;
 IF r.resume_seq<1000 AND EXISTS(SELECT 1 FROM public.bulk_job j WHERE j.tenant_id=t AND j.created_by=u AND j.operation_key=k
   AND j.state IN ('completed','failed','cancelled')) THEN
  r.resume_seq:=r.resume_seq+1;
  h:=md5('ai-agent-resume:'||r.id::text||':'||r.waiting_review_id::text||':'||r.resume_seq::text);
  k:=(substr(h,1,8)||'-'||substr(h,9,4)||'-'||substr(h,13,4)||'-'||substr(h,17,4)||'-'||substr(h,21,12))::uuid;
 END IF;
 UPDATE app.ai_agent_run SET resume_seq=r.resume_seq,resume_after=clock_timestamp()+interval '10 minutes',resume_failures=0
 WHERE tenant_id=t AND id=r.id;
 RETURN jsonb_build_object('runId',r.id,'companyId',r.company_id,'resumeSeq',r.resume_seq,'operationKey',k);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_resume_admit(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_resume_admit(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The grantor stops their own run (runner review of 15 December 2026, item 5). The bulk-job cancel is not used: a
-- running agent job sits in `finalizing`, which the kernel's cancel answers as final, and its semantics are shared. A
-- run not yet claimed, or waiting on a card, ends cancelled at once, and the card it waits on is declined as the grantor
-- (S3's own close: no open card is left; any other record of the run still prepared is declined with it). A running run
-- is marked; its next step refuses with 'cancelled' (planning, step begin or a later claim, app._ai_agent_run_refusal)
-- and the runner ends it cancelled, and its finish declines every record of the run still prepared. Until then a card of
-- a stopped run is not confirmed (app.ai_agent_run_stopped, asked by the confirm's mandate check). A run that has ended
-- is returned unchanged. 55P03 while the card is being confirmed. A run it ends at once has no unit left to write its
-- summary (a waiting run's last job has settled), so it returns what the summary needs, as the settle does, and
-- core/agent-run/admit.ts writes it.
CREATE FUNCTION app.ai_agent_run_cancel(p_run uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();r app.ai_agent_run%ROWTYPE;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR UPDATE;
 IF r.id IS NULL OR r.grantor_user_id<>u THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF r.state IN ('completed','refused','failed','cancelled','uncertain') THEN
  RETURN jsonb_build_object('state',r.state,'changed',false,'cancelRequested',r.cancel_requested_at IS NOT NULL);END IF;
 IF r.state='running' THEN
  UPDATE app.ai_agent_run SET cancel_requested_at=coalesce(cancel_requested_at,clock_timestamp()) WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
  RETURN jsonb_build_object('state',r.state,'changed',true,'cancelRequested',true);
 END IF;
 UPDATE app.ai_agent_run SET state='cancelled',outcome_reason='cancelled',cancel_requested_at=clock_timestamp(),waiting_review_id=NULL,
  resume_after=NULL,finished_at=clock_timestamp() WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 PERFORM app.ai_change_review_close(c.id,'declined',NULL) FROM app.ai_change_review c
 WHERE c.tenant_id=t AND c.run_id=r.id AND c.run_kind='mandate' AND c.state='prepared' ORDER BY c.id;
 RETURN jsonb_build_object('state',r.state,'changed',true,'cancelRequested',true,'ended',true,'runId',r.id,'reason',r.outcome_reason,
  'mandateId',r.mandate_id,'companyId',r.company_id,'skillKey',r.skill_key,'stepsDone',r.steps_done,'createdAt',r.created_at,
  'finishedAt',r.finished_at,'agentIdentityId',(SELECT m.agent_identity_id FROM public.teras_mandate m WHERE m.tenant_id=t AND m.id=r.mandate_id),
  'principalId',(SELECT p.id FROM app.ai_agent_principal p WHERE p.tenant_id=t));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_cancel(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_cancel(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The worker tick's resume scan, in the owner's own session across tenants: waiting runs whose card has ended, longest
-- due first, through the partial index. One statement per page of a tick. A run whose admission fails is put back
-- (app.ai_agent_run_resume_defer) and one whose grantor is gone ends (app.ai_agent_run_resume_unresolved), so neither
-- stays at the head of the scan.
CREATE FUNCTION app.ai_agent_run_resume_due(p_limit integer) RETURNS TABLE(tenant_id uuid,run_id uuid,grantor_user_id uuid,company_id uuid)
 LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT r.tenant_id,r.id,r.grantor_user_id,r.company_id FROM app.ai_agent_run r
 WHERE r.state='awaiting_human' AND r.resume_after IS NOT NULL AND r.resume_after<=clock_timestamp()
 ORDER BY r.resume_after,r.tenant_id,r.id LIMIT least(greatest(coalesce(p_limit,100),1),500)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_resume_due(integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The worker tick puts back the runs whose admission failed this page (the grantor's session read or the admission
-- threw), in the owner's own session across tenants, in one statement: each still due is next tried after a back-off
-- that doubles with its failures (1, 2, 4 ... minutes, at most an hour). The run's admission resets the count. Changes
-- nothing else (the run guard allows only resume_after and resume_failures outside a tenant). Returns how many.
CREATE FUNCTION app.ai_agent_run_resume_defer(p_tenants uuid[],p_runs uuid[]) RETURNS integer
 LANGUAGE sql SET search_path=pg_catalog,public,pg_temp AS $$
 WITH deferred AS (
  UPDATE app.ai_agent_run r SET resume_failures=least(r.resume_failures+1,1000),
   resume_after=clock_timestamp()+least(interval '1 hour',interval '1 minute'*power(2,least(r.resume_failures,6)))
  FROM unnest(p_tenants,p_runs) AS d(tenant_id,run_id)
  WHERE cardinality(p_runs)<=500 AND r.tenant_id=d.tenant_id AND r.id=d.run_id
   AND r.state='awaiting_human' AND r.resume_after IS NOT NULL AND r.resume_after<=clock_timestamp()
  RETURNING 1)
 SELECT count(*)::integer FROM deferred
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_resume_defer(uuid[],uuid[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The worker tick ends the due runs of one tenant whose grantor has no session any more (archived, disabled, no login:
-- S7's session resolver answers none), on the owner connection with that tenant bound: refused, reason
-- grantor_unavailable. Nobody can admit their wake, so waiting on would hold the scan for ever. The card they waited on
-- has ended (that is why they are due). Returns, for each run it ended, what its summary needs (as the settle does), so
-- the owner session reads no table itself.
CREATE FUNCTION app.ai_agent_run_resume_unresolved(p_runs uuid[]) RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();answer jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NOT NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR p_runs IS NULL OR cardinality(p_runs)>500 THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 WITH ended AS (
  UPDATE app.ai_agent_run r SET state='refused',outcome_reason='grantor_unavailable',waiting_review_id=NULL,resume_after=NULL,
   finished_at=clock_timestamp()
  WHERE r.tenant_id=t AND r.id=ANY(p_runs) AND r.state='awaiting_human' AND r.resume_after IS NOT NULL AND r.resume_after<=clock_timestamp()
  RETURNING r.*)
 SELECT coalesce(jsonb_agg(jsonb_build_object('runId',e.id,'state',e.state,'reason',e.outcome_reason,'mandateId',e.mandate_id,
   'companyId',e.company_id,'skillKey',e.skill_key,'stepsDone',e.steps_done,'createdAt',e.created_at,'finishedAt',e.finished_at,
   'agentIdentityId',(SELECT m.agent_identity_id FROM public.teras_mandate m WHERE m.tenant_id=t AND m.id=e.mandate_id),
   'principalId',(SELECT p.id FROM app.ai_agent_principal p WHERE p.tenant_id=t)) ORDER BY e.id),'[]'::jsonb) INTO answer
 FROM ended e;
 RETURN answer;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_resume_unresolved(uuid[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Whether a card's run was stopped (its grantor asked to stop it, or it ended cancelled), for the confirm's mandate check
-- (core/checkpoint): a stopped run's card is refused as mandate_ended, never confirmed, even in the moment before the
-- run's finish declines it. Asked by the run's grantor or an open approver of one of its prepared cards; anyone else,
-- or a run not found, is answered as stopped (fail closed).
CREATE FUNCTION app.ai_agent_run_stopped(p_run uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce((SELECT r.cancel_requested_at IS NOT NULL OR r.state='cancelled' FROM app.ai_agent_run r
  WHERE r.tenant_id=(SELECT app.current_tenant_id()) AND r.id=p_run AND (SELECT app.current_user_id()) IS NOT NULL
   AND (r.grantor_user_id=(SELECT app.current_user_id()) OR EXISTS(SELECT 1 FROM app.ai_change_review_approver v
    JOIN app.ai_change_review c ON c.tenant_id=v.tenant_id AND c.id=v.review_id
    WHERE v.tenant_id=r.tenant_id AND v.approver_user_id=(SELECT app.current_user_id()) AND v.state='open'
     AND c.run_id=r.id AND c.run_kind='mandate' AND c.state='prepared'))),true)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_stopped(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_stopped(uuid) TO ai_hr_app;
--> statement-breakpoint
-- A mandate run's card that ends (confirmed, declined, decided by its approver, expired, refused or erased) wakes the run
-- waiting on it, in the same transaction. Works in an application session (the tenant's definer policy) and in the
-- retention runner's own session (the waiting-run owner policy); changes nothing else.
CREATE FUNCTION app.ai_agent_run_wake_on_review() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE app.ai_agent_run SET resume_after=clock_timestamp()
 WHERE tenant_id=NEW.tenant_id AND id=NEW.run_id AND state='awaiting_human' AND resume_after IS NULL;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_wake_on_review() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_agent_run_wake_on_review AFTER UPDATE OF state ON app.ai_change_review
 FOR EACH ROW WHEN (OLD.state='prepared' AND NEW.state<>'prepared' AND NEW.run_kind='mandate')
 EXECUTE FUNCTION app.ai_agent_run_wake_on_review();
--> statement-breakpoint
-- The grantor reads their own runs (newest first, codes and ids only). One statement, keyset paged.
CREATE FUNCTION app.ai_agent_run_mine(p_before_created timestamptz,p_before_id uuid,p_limit integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(x.v ORDER BY x.created_at DESC,x.id DESC),'[]'::jsonb) FROM (
  SELECT r.created_at,r.id,to_jsonb(r)-ARRAY['input_digest','operation_key'] AS v FROM app.ai_agent_run r
  WHERE r.tenant_id=(SELECT app.current_tenant_id()) AND r.grantor_user_id=(SELECT app.current_user_id())
   AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
   AND (SELECT app.ai_agent_acting_present()) IS FALSE
   AND (p_before_created IS NULL OR (r.created_at,r.id)<(p_before_created,p_before_id))
  ORDER BY r.created_at DESC,r.id DESC LIMIT least(greatest(coalesce(p_limit,50),1),100)) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_mine(timestamptz,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_mine(timestamptz,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- Person erasure (core/pdpa.ts, inside the admitted erasure intent, as 9510's redact): runs about the person's
-- employments or granted by the person's logins drop their digests and subject; an open one is cancelled as erased; their
-- steps drop their call digests. The codes stay as audit.
CREATE FUNCTION app.ai_agent_run_redact(p_employment uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE i app.assistant_review_erasure_intent%ROWTYPE;n integer;
BEGIN
 SELECT * INTO i FROM app.assistant_review_erasure_intent WHERE xact_id=pg_current_xact_id() AND tenant_id=app.current_tenant_id()
  AND user_id=app.current_user_id() AND employment_id=p_employment;
 IF NOT FOUND OR app.principal_snapshot_current() IS NOT TRUE OR app.can_admin_employment(p_employment) IS NOT TRUE THEN
  RAISE EXCEPTION 'AI agent run erasure unavailable' USING ERRCODE='42501';END IF;
 PERFORM set_config('app.ai_agent_run_erasing',i.tenant_id::text,true);
 WITH erased AS (
  UPDATE app.ai_agent_run r SET input_digest=NULL,subject_employment_id=NULL,erased_at=clock_timestamp(),
   state=CASE WHEN r.state IN ('proposed','running','awaiting_human') THEN 'cancelled' ELSE r.state END,
   outcome_reason=CASE WHEN r.state IN ('proposed','running','awaiting_human') THEN 'erased' ELSE r.outcome_reason END,
   finished_at=CASE WHEN r.state IN ('proposed','running','awaiting_human') THEN clock_timestamp() ELSE r.finished_at END,
   waiting_review_id=CASE WHEN r.state IN ('proposed','running','awaiting_human') THEN NULL ELSE r.waiting_review_id END,
   resume_after=CASE WHEN r.state IN ('proposed','running','awaiting_human') THEN NULL ELSE r.resume_after END
  WHERE r.tenant_id=i.tenant_id AND r.erased_at IS NULL
   AND (r.subject_employment_id IN (SELECT e.id FROM public.employment e WHERE e.tenant_id=i.tenant_id AND e.person_id=i.person_id)
    OR r.grantor_user_id IN (SELECT v.id FROM public.app_user v WHERE v.tenant_id=i.tenant_id AND v.person_id=i.person_id))
  RETURNING r.tenant_id,r.id),
 steps AS (UPDATE app.ai_agent_run_step s SET call_digest=NULL FROM erased
  WHERE s.tenant_id=erased.tenant_id AND s.run_id=erased.id AND s.call_digest IS NOT NULL RETURNING 1)
 SELECT count(*)::integer INTO n FROM erased;
 PERFORM set_config('app.ai_agent_run_erasing','',true);
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_redact(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_redact(uuid) TO ai_hr_app;
--> statement-breakpoint
-- A company or group administrator's view of agent runs (codes and ids only), as 9510's administrator reader: the tenant
-- for a group administrator, workforce-scope companies otherwise. One statement, keyset paged.
CREATE FUNCTION app.ai_agent_run_admin(p_company uuid,p_before_created timestamptz,p_before_id uuid,p_limit integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(x.v ORDER BY x.created_at DESC,x.id DESC),'[]'::jsonb) FROM (
  SELECT r.created_at,r.id,to_jsonb(r)-ARRAY['input_digest','operation_key'] AS v FROM app.ai_agent_run r
  WHERE r.tenant_id=(SELECT app.current_tenant_id()) AND (SELECT app.current_user_id()) IS NOT NULL
   AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
   AND (SELECT app.ai_agent_acting_present()) IS FALSE
   AND ((SELECT app.is_group_admin()) OR r.company_id=ANY((SELECT app.access_workforce_companies('workforce.view'))::uuid[]))
   AND (p_company IS NULL OR r.company_id=p_company)
   AND (p_before_created IS NULL OR (r.created_at,r.id)<(p_before_created,p_before_id))
  ORDER BY r.created_at DESC,r.id DESC LIMIT least(greatest(coalesce(p_limit,50),1),100)) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_admin(uuid,timestamptz,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_admin(uuid,timestamptz,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- ── The acting record definers (9510's record; S3's person functions are left alone) ──
-- A mandate run's records: per run (the same change twice) and per mandate (admission).
CREATE INDEX ai_change_review_mandate_run ON app.ai_change_review(tenant_id,run_id) WHERE run_kind='mandate';
--> statement-breakpoint
CREATE INDEX ai_change_review_mandate ON app.ai_change_review(tenant_id,mandate_id,created_at DESC) WHERE run_kind='mandate';
--> statement-breakpoint
-- Records the checkpoint's answer for the step this transaction acts at (app.ai_agent_acting): all four answers. "Do it"
-- is prepared with its sealed input and reviewed digest for 15 minutes; "ask me" and "send to approver" wait 72 hours;
-- a refusal is closed at birth. The starter is the grantor and the agent identity the mandate's. The run state the
-- record claims must be the mandate's own answer now. Admission per mandate: 20 open, 60 in any ten minutes. The session
-- must still be the grantor narrowed to the run's company.
CREATE FUNCTION app.ai_change_review_prepare_acting(p_record jsonb,p_kid text,p_wrapped_dek text,p_ciphertext text,p_approvers jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();acting jsonb:=app.ai_agent_acting();
 x app.ai_agent_run%ROWTYPE;m public.teras_mandate%ROWTYPE;r app.ai_change_review%ROWTYPE;v_key text;at_time timestamptz;
 sealed boolean;approvers integer;covers text;
 keys text[]:=ARRAY['id','contract','contractRevision','ruleVersion','unusualVersion','runKind','runId','runStep','mandateId',
  'companyId','subjectKind','subjectId','subjectEmploymentId','undo','movesMoney','affects','regulated','unusual','outsideText',
  'alwaysAPerson','changesControls','decision','dial','holdsAuthority','otherDecider','runState','answer','reason',
  'intentDigest','reviewedDigest','aiGeneration','undoesReviewId'];
 flags text[]:=ARRAY['undo','movesMoney','regulated','outsideText','changesControls','decision','holdsAuthority','otherDecider'];
BEGIN
 IF t IS NULL OR u IS NULL OR acting IS NULL OR current_setting('transaction_isolation')<>'read committed'
  OR current_setting('transaction_read_only')<>'off' OR app.access_lock_mode_held(t) IS NULL THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 -- The session is still the grantor narrowed to the run's company (step begin checked it; this transaction could have
 -- set its grants again since).
 SELECT * INTO x FROM app.ai_agent_run WHERE tenant_id=t AND id=(acting->>'runId')::uuid;
 IF x.id IS NULL OR NOT app._ai_agent_session_narrowed(x) THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF p_record IS NULL OR jsonb_typeof(p_record)<>'object'
  OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_record) k) IS DISTINCT FROM (SELECT array_agg(k ORDER BY k) FROM unnest(keys) k)
  OR EXISTS(SELECT 1 FROM unnest(flags) k WHERE jsonb_typeof(p_record->k)<>'boolean')
  OR jsonb_typeof(p_record->'unusual') NOT IN ('boolean','null')
  OR jsonb_typeof(p_record->'contractRevision')<>'number' OR jsonb_typeof(p_record->'runStep')<>'number'
  OR jsonb_typeof(p_record->'aiGeneration')<>'number'
  OR EXISTS(SELECT 1 FROM unnest(keys) k WHERE k<>ALL(flags) AND k NOT IN ('unusual','contractRevision','runStep','aiGeneration')
   AND jsonb_typeof(p_record->k) NOT IN ('string','null'))
  OR p_record->>'intentDigest' IS NULL OR p_record->>'intentDigest' !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 -- Only the acting run, at the acting step, under the acting mandate.
 IF p_record->>'runKind' IS DISTINCT FROM 'mandate' OR p_record->>'runId' IS DISTINCT FROM acting->>'runId'
  OR p_record->>'runStep' IS DISTINCT FROM acting->>'step' OR p_record->>'mandateId' IS DISTINCT FROM acting->>'mandateId'
  OR u::text IS DISTINCT FROM acting->>'grantorUserId' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO m FROM public.teras_mandate WHERE tenant_id=t AND id=x.mandate_id;
 covers:=app.ai_agent_mandate_covers(x.mandate_id,p_record->>'contract',(p_record->>'contractRevision')::integer);
 IF x.id IS NULL OR m.id IS NULL
  -- The run's company only.
  OR (p_record->>'companyId' IS NOT NULL AND (p_record->>'companyId')::uuid IS DISTINCT FROM x.company_id)
  OR p_record->>'runState' IS DISTINCT FROM (CASE covers WHEN 'covers' THEN 'mandate_covers' WHEN 'outside' THEN 'mandate_outside' ELSE 'mandate_ended' END)
  OR EXISTS(SELECT 1 FROM app.assistant_review_erasure_intent i WHERE i.xact_id=pg_current_xact_id() AND i.tenant_id=t) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 v_key:=encode(sha256(convert_to(concat_ws(':',t::text,u::text,p_record->>'runId',p_record->>'runStep',p_record->>'intentDigest'),'UTF8')),'hex');
 -- step begin holds it already; taken again (re-entrant) so this definer never depends on that.
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-agent-mandate:'||t::text||':'||x.mandate_id::text,0));
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND prepare_key=v_key;
 IF FOUND THEN
  IF r.contract<>p_record->>'contract' OR r.run_kind<>'mandate' THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('record',to_jsonb(r),'replayed',true);
 END IF;
 -- The same change twice in one run: refused while an earlier step's record of it is open or committed.
 IF EXISTS(SELECT 1 FROM app.ai_change_review o WHERE o.tenant_id=t AND o.run_id=x.id AND o.run_kind='mandate'
   AND o.intent_digest=p_record->>'intentDigest' AND o.state IN ('prepared','committed')) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 sealed:=p_record->>'answer' IN ('ask_me','send_to_approver','do_it');
 IF sealed IS DISTINCT FROM (p_kid IS NOT NULL) OR sealed IS DISTINCT FROM (p_wrapped_dek IS NOT NULL)
  OR sealed IS DISTINCT FROM (p_ciphertext IS NOT NULL)
  OR (p_record->>'answer'='send_to_approver') IS DISTINCT FROM (p_approvers IS NOT NULL) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 at_time:=clock_timestamp();
 IF (SELECT count(*) FROM app.ai_change_review WHERE tenant_id=t AND mandate_id=x.mandate_id AND run_kind='mandate'
   AND created_at>at_time-interval '72 hours' AND state='prepared' AND expires_at>at_time)>=20
  OR (SELECT count(*) FROM app.ai_change_review WHERE tenant_id=t AND mandate_id=x.mandate_id AND run_kind='mandate'
   AND created_at>at_time-interval '10 minutes')>=60 THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='54000';END IF;
 IF (p_record->>'subjectEmploymentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.employment e
   WHERE e.id=(p_record->>'subjectEmploymentId')::uuid AND e.tenant_id=t))
  OR (p_record->>'undoesReviewId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app.ai_change_review o
   WHERE o.tenant_id=t AND o.id=(p_record->>'undoesReviewId')::uuid AND o.state='committed'
    AND (o.decided_as IS DISTINCT FROM 'agent' OR clock_timestamp()<o.decided_at+interval '7 days'))) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 INSERT INTO app.ai_change_review(id,tenant_id,company_id,contract,contract_revision,rule_version,unusual_version,run_kind,run_id,
  run_step,mandate_id,agent_identity_id,starter_user_id,subject_kind,subject_id,subject_employment_id,undo,moves_money,affects,
  regulated,unusual,outside_text,always_a_person,changes_controls,decision,dial,holds_authority,other_decider,run_state,answer,
  reason,state,intent_digest,reviewed_digest,prepare_key,ai_generation,created_at,expires_at,closed_at,undoes_review_id)
 VALUES((p_record->>'id')::uuid,t,(p_record->>'companyId')::uuid,p_record->>'contract',(p_record->>'contractRevision')::integer,
  p_record->>'ruleVersion',p_record->>'unusualVersion','mandate',x.id,(p_record->>'runStep')::integer,
  x.mandate_id,m.agent_identity_id,u,p_record->>'subjectKind',(p_record->>'subjectId')::uuid,
  (p_record->>'subjectEmploymentId')::uuid,(p_record->>'undo')::boolean,(p_record->>'movesMoney')::boolean,p_record->>'affects',
  (p_record->>'regulated')::boolean,(p_record->>'unusual')::boolean,(p_record->>'outsideText')::boolean,p_record->>'alwaysAPerson',
  (p_record->>'changesControls')::boolean,(p_record->>'decision')::boolean,p_record->>'dial',(p_record->>'holdsAuthority')::boolean,
  (p_record->>'otherDecider')::boolean,p_record->>'runState',p_record->>'answer',p_record->>'reason',
  CASE WHEN sealed THEN 'prepared' ELSE 'refused' END,p_record->>'intentDigest',p_record->>'reviewedDigest',v_key,
  (p_record->>'aiGeneration')::integer,at_time,
  at_time+CASE WHEN p_record->>'answer'='do_it' THEN interval '15 minutes' ELSE interval '72 hours' END,
  CASE WHEN sealed THEN NULL ELSE at_time END,(p_record->>'undoesReviewId')::uuid)
 RETURNING * INTO r;
 IF sealed THEN
  INSERT INTO app.ai_change_review_pending(tenant_id,review_id,expires_at,kid,wrapped_dek,ciphertext)
  VALUES(t,r.id,r.expires_at,p_kid,p_wrapped_dek,p_ciphertext);
 END IF;
 IF p_approvers IS NOT NULL THEN
  IF jsonb_typeof(p_approvers)<>'array' OR jsonb_array_length(p_approvers) NOT BETWEEN 1 AND 20
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_approvers) a WHERE jsonb_typeof(a)<>'object'
    OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(a) k) IS DISTINCT FROM ARRAY['source','stepId','userId']::text[]) THEN
   RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
  INSERT INTO app.ai_change_review_approver(tenant_id,review_id,approver_user_id,source,step_id,state,expires_at)
  SELECT t,r.id,(a->>'userId')::uuid,a->>'source',(a->>'stepId')::uuid,'open',r.expires_at FROM jsonb_array_elements(p_approvers) a;
  GET DIAGNOSTICS approvers=ROW_COUNT;
  IF approvers<>(SELECT count(*) FROM public.app_user v WHERE v.tenant_id=t AND v.id<>u
   AND v.id IN (SELECT (a->>'userId')::uuid FROM jsonb_array_elements(p_approvers) a)) THEN
   RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 END IF;
 RETURN jsonb_build_object('record',to_jsonb(r),'replayed',false);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_prepare_acting(jsonb,text,text,text,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_prepare_acting(jsonb,text,text,text,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- A mandate run's own record, for the run's fenced transaction (the run's lease and grantor; acting not required, and
-- when acting, the same run). While prepared, the sealed input. No lock. SERVER-ONLY custody result.
CREATE FUNCTION app._ai_change_review_run_record(p_id uuid) RETURNS app.ai_change_review
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();r app.ai_change_review%ROWTYPE;x app.ai_agent_run%ROWTYPE;
 acting jsonb:=app.ai_agent_acting();
BEGIN
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id;
 SELECT * INTO x FROM app.ai_agent_run WHERE tenant_id=t AND id=r.run_id;
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR r.id IS NULL OR r.run_kind<>'mandate' OR x.id IS NULL
  OR x.grantor_user_id<>u OR r.mandate_id IS DISTINCT FROM x.mandate_id OR x.bulk_job_id IS NULL
  OR NOT app.bulk_job_capability_held(x.bulk_job_id) OR (acting IS NOT NULL AND acting->>'runId' IS DISTINCT FROM x.id::text) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 RETURN r;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_change_review_run_record(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.ai_change_review_nominate_acting(p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r app.ai_change_review:=app._ai_change_review_run_record(p_id);p app.ai_change_review_pending%ROWTYPE;
BEGIN
 SELECT * INTO p FROM app.ai_change_review_pending WHERE tenant_id=r.tenant_id AND review_id=r.id AND r.state='prepared';
 RETURN jsonb_build_object('record',to_jsonb(r),
  'sealed',CASE WHEN p.review_id IS NULL THEN NULL ELSE jsonb_build_object('formatVersion',1,'kid',p.kid,'wrappedDek',p.wrapped_dek,'ciphertext',p.ciphertext) END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_nominate_acting(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_nominate_acting(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The run's record row FOR UPDATE NOWAIT, in a transaction acting for that run, after Access.
CREATE FUNCTION app.ai_change_review_lock_acting(p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();acting jsonb:=app.ai_agent_acting();r app.ai_change_review%ROWTYPE;
BEGIN
 IF acting IS NULL OR app.access_lock_mode_held(t) IS NULL THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id FOR UPDATE NOWAIT;
 IF NOT FOUND OR r.run_kind<>'mandate' OR r.run_id::text IS DISTINCT FROM acting->>'runId' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('record',to_jsonb(r),'expired',clock_timestamp()>=r.expires_at);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_lock_acting(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_lock_acting(uuid) TO ai_hr_app;
--> statement-breakpoint
-- "Do it" carried out: the owner's receipt, decided as the agent for the grantor under the mandate version the step acts
-- under (the run's). Refused (42501) unless the session is still the grantor narrowed to the run's company, then (0A000)
-- while the release gate is off. The same commit key again returns the committed record.
CREATE FUNCTION app.ai_change_review_commit_acting(p_id uuid,p_key uuid,p_reviewed_digest text,p_receipt jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();acting jsonb:=app.ai_agent_acting();r app.ai_change_review%ROWTYPE;
 x app.ai_agent_run%ROWTYPE;
BEGIN
 IF acting IS NULL OR app.access_lock_mode_held(t) IS NULL OR p_key IS NULL OR u::text IS DISTINCT FROM acting->>'grantorUserId' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 -- Still the grantor narrowed to the run's company, as at prepare.
 SELECT * INTO x FROM app.ai_agent_run WHERE tenant_id=t AND id=(acting->>'runId')::uuid;
 IF x.id IS NULL OR NOT app._ai_agent_session_narrowed(x) THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF NOT coalesce((SELECT g.do_it_enabled FROM app.ai_agent_release_gate g WHERE g.id),false) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='0A000';END IF;
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id FOR UPDATE NOWAIT;
 IF NOT FOUND OR r.run_kind<>'mandate' OR r.run_id::text IS DISTINCT FROM acting->>'runId' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF r.state='committed' AND r.confirm_key=p_key AND r.decided_as='agent' THEN RETURN jsonb_build_object('record',to_jsonb(r),'replayed',true);END IF;
 IF r.state<>'prepared' OR clock_timestamp()>=r.expires_at OR r.answer<>'do_it' OR r.reviewed_digest IS DISTINCT FROM p_reviewed_digest THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF p_receipt IS NULL OR jsonb_typeof(p_receipt)<>'object'
  OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_receipt) k) IS DISTINCT FROM
   ARRAY['eventId','kind','subjectEmploymentId','subjectId','subjectKind','targetId']::text[] THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 IF (r.subject_id IS NOT NULL AND (p_receipt->>'subjectId')::uuid IS DISTINCT FROM r.subject_id)
  OR (p_receipt->>'subjectEmploymentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.employment e
   WHERE e.id=(p_receipt->>'subjectEmploymentId')::uuid AND e.tenant_id=t)) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 UPDATE app.ai_change_review SET state='committed',closed_at=clock_timestamp(),decided_at=clock_timestamp(),decided_by_user_id=u,
  decided_as='agent',mandate_version=(acting->>'mandateVersion')::integer,confirm_key=p_key,receipt_kind=p_receipt->>'kind',
  receipt_target_id=(p_receipt->>'targetId')::uuid,receipt_event_id=(p_receipt->>'eventId')::uuid,
  subject_kind=coalesce(r.subject_kind,p_receipt->>'subjectKind'),subject_id=coalesce(r.subject_id,(p_receipt->>'subjectId')::uuid),
  subject_employment_id=coalesce(r.subject_employment_id,(p_receipt->>'subjectEmploymentId')::uuid)
 WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 DELETE FROM app.ai_change_review_pending WHERE tenant_id=t AND review_id=r.id;
 RETURN jsonb_build_object('record',to_jsonb(r),'replayed',false);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_commit_acting(uuid,uuid,text,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_commit_acting(uuid,uuid,text,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- The run closes its own prepared "do it" as refused (with its code) or expired, in its fenced transaction: closing only
-- ever makes a record refuse. Row lock NOWAIT only. A record no longer prepared is returned unchanged.
CREATE FUNCTION app.ai_change_review_close_acting(p_id uuid,p_state text,p_reason text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();r app.ai_change_review%ROWTYPE;
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('expired','refused') OR (p_state='refused')<>(p_reason IS NOT NULL)
  OR (p_reason IS NOT NULL AND p_reason NOT IN ('stale','access_changed','mandate_ended','ai_stopped','version_changed','owner_refused','answer_changed')) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 PERFORM app._ai_change_review_run_record(p_id);
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id FOR UPDATE NOWAIT;
 IF r.answer<>'do_it' THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF r.state<>'prepared' THEN RETURN jsonb_build_object('record',to_jsonb(r),'changed',false);END IF;
 IF p_state='expired' AND clock_timestamp()<r.expires_at THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 UPDATE app.ai_change_review SET state=p_state,closed_reason=p_reason,closed_at=clock_timestamp() WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 DELETE FROM app.ai_change_review_pending WHERE tenant_id=t AND review_id=r.id;
 RETURN jsonb_build_object('record',to_jsonb(r),'changed',true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_close_acting(uuid,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_close_acting(uuid,text,text) TO ai_hr_app;
--> statement-breakpoint
-- ── Events ──
CREATE FUNCTION app.ai_agent_event_attribution() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE acting jsonb;
BEGIN
 IF NOT app.ai_agent_acting_present() THEN
  -- Outside an acting session nothing changes, except that a mandate attribution would be a forgery.
  IF jsonb_typeof(NEW.payload)='object' AND jsonb_typeof(NEW.payload->'agentAttribution')='object'
   AND NEW.payload->'agentAttribution'->>'kind'='mandate' THEN
   RAISE EXCEPTION 'Only an agent''s own step records a mandate attribution' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 -- Present but invalid raises here: never written unattributed.
 acting:=app.ai_agent_acting();
 IF nullif(current_setting('app.teras_loop_attribution',true),'') IS NOT NULL THEN
  RAISE EXCEPTION 'An agent step is never also a loop' USING ERRCODE='42501';END IF;
 IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() OR acting->>'principalId' IS NULL THEN
  RAISE EXCEPTION 'An agent step writes events only in its own tenant' USING ERRCODE='42501';END IF;
 NEW.actor_type:='agent';NEW.actor_id:=(acting->>'principalId')::uuid;
 IF NEW.payload IS NULL OR jsonb_typeof(NEW.payload)='object' THEN
  NEW.payload:=coalesce(NEW.payload,'{}'::jsonb)||jsonb_build_object('agentAttribution',jsonb_build_object('v',1,'kind','mandate',
   'agentId',acting->'agentId','agentKey',acting->'agentKey','mandateId',acting->'mandateId','mandateVersion',acting->'mandateVersion',
   'grantorUserId',acting->'grantorUserId','runId',acting->'runId','step',acting->'step','reviewId',acting->'reviewId'));
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_event_attribution() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_event_attribution BEFORE INSERT ON public.domain_event
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_event_attribution();
--> statement-breakpoint
-- ── Person-only paths refuse an acting session ──
-- Every legacy Assistant confirm writes this one store.
CREATE FUNCTION app.ai_agent_person_only() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 -- The setting itself, not app.ai_agent_acting_present(): other roles write some of these tables.
 IF nullif(current_setting('app.ai_agent_acting',true),'') IS NOT NULL THEN
  RAISE EXCEPTION 'Only a person does this, never an agent''s step' USING ERRCODE='42501';END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_person_only() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE ON app.assistant_own_leave_review
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE POLICY teras_outcome_followup_not_acting ON public.teras_outcome_followup AS RESTRICTIVE FOR INSERT TO ai_hr_app
 WITH CHECK (NOT (SELECT app.ai_agent_acting_present()));
--> statement-breakpoint
CREATE POLICY teras_learning_signal_not_acting ON public.teras_learning_signal AS RESTRICTIVE FOR INSERT TO ai_hr_app
 WITH CHECK (NOT (SELECT app.ai_agent_acting_present()));
--> statement-breakpoint
CREATE POLICY teras_task_memory_not_acting ON public.teras_task_memory AS RESTRICTIVE FOR ALL TO ai_hr_app
 USING (NOT (SELECT app.ai_agent_acting_present())) WITH CHECK (NOT (SELECT app.ai_agent_acting_present()));
--> statement-breakpoint
-- Routed decisions: an acting session never decides. 'any': no write at all. 'decided': the rows the agent's own leave
-- changes write while they wait (an application, its per-date rows and approval steps, an edit's rebuilt chain, a
-- cancellation request and its steps): a write is refused when it leaves a row decided that was not, changes the
-- decision of a decided row (its status or a decider column, undeciding it included), or deletes a decided row; an
-- undecided row is written and deleted freely (an edit rebuilds its chain). A row is decided when its status is approved
-- or rejected, or a decider column is filled (runner database review of 15 December 2026, items 3 and 4). So a system
-- decision inside an agent's step is refused too (a cancellation its leave type approves at once; an edit of a request
-- one approver has already cleared): it fails closed (ADR build adjustment 27).
-- The check is in the trigger itself and calls no function of this file: the application role runs it while acting, and
-- executes no private helper (as in app.ai_agent_person_only).
CREATE FUNCTION app.ai_agent_no_decision() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE o jsonb;n jsonb;o_decided boolean;n_decided boolean;
 deciders CONSTANT text[]:=ARRAY['decided_by_employment_id','decided_by_user_id','decided_by','approved_by','approved_by_user_id','rejected_by'];
BEGIN
 IF nullif(current_setting('app.ai_agent_acting',true),'') IS NULL THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;END IF;
 IF TG_ARGV[0]='decided' THEN
  IF TG_OP<>'INSERT' THEN o:=to_jsonb(OLD);
   o_decided:=coalesce(o->>'status' IN ('approved','rejected'),false) OR EXISTS(SELECT 1 FROM unnest(deciders) c WHERE o->>c IS NOT NULL);END IF;
  IF TG_OP<>'DELETE' THEN n:=to_jsonb(NEW);
   n_decided:=coalesce(n->>'status' IN ('approved','rejected'),false) OR EXISTS(SELECT 1 FROM unnest(deciders) c WHERE n->>c IS NOT NULL);END IF;
  IF TG_OP='DELETE' THEN
   IF NOT o_decided THEN RETURN OLD;END IF;
  ELSIF TG_OP='INSERT' THEN
   IF NOT n_decided THEN RETURN NEW;END IF;
  ELSIF NOT o_decided AND NOT n_decided THEN RETURN NEW;
  -- A decided row may change only where its decision does not: the same status and the same deciders.
  ELSIF o_decided AND n->'status' IS NOT DISTINCT FROM o->'status'
   AND NOT EXISTS(SELECT 1 FROM unnest(deciders) c WHERE n->c IS DISTINCT FROM o->c) THEN RETURN NEW;
  END IF;
 END IF;
 RAISE EXCEPTION 'An agent never decides a routed approval' USING ERRCODE='42501';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_no_decision() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.leave_approval_step
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('decided');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.leave_cancellation_step
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('decided');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.leave_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('decided');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.leave_request_date
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('decided');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.leave_cancellation_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('decided');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.personnel_posting
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('decided');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_workflow_decision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_workflow_participant_decision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.letter_approval_decision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_approval_step
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_offer_approval
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_requisition_approval
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.contract_shared_approval
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_decision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_decision_override
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_cycle_readiness_signoff
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_check_rule_decision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_payroll_threshold_decision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_policy_approval
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_loop_action_undo
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON app.access_profile_value_approval
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
-- Decisions recorded on a request's own row, approvals of configuration and suggestions, and consents: no agent skill
-- writes these, so an acting session writes none of them (the schema scan in test/agent-run-acting.test.ts lists them).
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.agent_proposal
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_correction
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_policy_attested_effect
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.back_pay_run
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.claim_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.contract_configuration
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.employment_review
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.job_architecture_suggestion
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.job_document_revision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.letter_template_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.performance_goal
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.probation_activation
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.probation_cutover
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.probation_organisation_mapping
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.profile_change_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_agency_fee
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_agency_portal_submission
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_agency_submission
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_candidate_consent
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_offer
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_referral_reward
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.replacement_leave_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.resignation_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_access_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_advisor_suggestion
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_library_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_org_change
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_pat_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_plan_setup
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_role_permission_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_setup_cycle
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_eval_candidate
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_payroll_swing_disposition
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_policy_value_confirmation
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.test_catalogue_update
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.travel_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.contract_shared_preview
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.job_document_review
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.mobile_offline_claim_resolution
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_learning_signal_review
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_outcome_followup
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.tp1_relief
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
-- A contract template's approved version, and the document request and record intent that carry a contract decision
-- to its letter and to Personnel: 0950's definers write them, and none of them runs for an agent's step.
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.contract_template_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.contract_generation_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.contract_record_intent
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
-- The wider scan (S4 follow-up item 3: a reviewer, an approval status, an approved/decided/acknowledged/rejected/enacted
-- time, or a status that spells one) found these too: a performance review's acknowledgement and enactment, a probation
-- letter's Personnel proposal, a requisition's approval, a letter's approval and its recipient's acknowledgement or
-- signature, a recruitment outcome and the e-mail and survey it sends, an IT or lifecycle request's approval, a module
-- change's decision, a reviewed handover or intake, an approved policy or permission version, a reviewed sample, an
-- attendance result's review and approval, an overtime approval, an organisation run, a feedback decision and an Entra
-- provisioning state. No agent skill writes any of them, so an acting session writes none; outside one the trigger only
-- reads the setting and returns.
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_formula_result_event
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_overtime_calculation
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.company_organisation_run
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.document_form_action_intent
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.entra_workforce
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.feedback_plan_revision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.feedback_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.it_asset_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.it_requisition
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.job_architecture_proposal
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.lc_case
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.lc_v9_payroll_handover
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.letter_recipient_event
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.letter_record
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.module_change_request
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.performance_onehr_plan
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.performance_review
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.probation_date_adjustment
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.probation_intake_entry
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.probation_legacy_reconciliation
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.probation_letter_personnel_proposal
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_application_event
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_candidate_email
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_candidate_survey_response
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.recruitment_requisition
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_role_permission_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_unit
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_loop_sample_review
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.teras_policy_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
-- Decisions main added while this file was provisional (main sync, 15 December 2026): whether a person keeps Rewards
-- access after the single-owner change (9010), and a Business Unit's budget sharing approval, its transfers and their
-- history (9110). Each moves access or pay budget; each is written only through its owner's definers, which an acting
-- session could still call, so the trigger refuses it there.
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_access_carryover
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_budget_sharing
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_budget_transfer
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.reward_budget_transfer_event
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
-- Control writes: mandates, agents, enablement and control, AI Centre controls, spend budgets, roles and grants, and
-- delegates. An agent's step never changes what governs it.
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.teras_mandate
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.teras_mandate_job_type_enablement
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.teras_mandate_control
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON app.ai_agent
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.ai_control_policy
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON app.ai_centre_read_control
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON app.ai_spend_budget
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.role_assignment
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.probation_delegate
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
-- Who approves and who is told: the reporting line (its delegate edges hand an approver's duty to someone else), the
-- leave approval policies and templates, the leave type priority rules and the tenant's cutover to them (8990: after
-- the cutover they route instead of the policies), a person's own acknowledgements of a notice or a payroll check, and
-- an administrator's review of the Rewards access list (9010).
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.reporting_line
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.leave_approval_policy
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.leave_approval_template
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.leave_approval_rule
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.leave_approval_rule_cutover
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.notice_acknowledgement
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_check_acknowledgement
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.reward_access_review
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
