-- AI-native rebuild, slice S7: one Leave skill end to end, its database part (ADR 2026-12-14 AI-native rebuild,
-- "Addendum: S7 one Leave skill end to end", section 4 "Kernel wiring", with section 14 "Review revisions" items 2, 5
-- and 6, which hold where they differ). Provisional 9540, journal index 12940 (docs/MIGRATION-ALLOCATION.md), renumbered
-- from 9530 when PR 510 took 9530; renumbered above whatever has landed at integration, never at 9700 or above. Applies
-- as the restricted owner. Carries no deployment authority.
--
-- Shape:
--   public.bulk_job_kind     + 'ai_agent_run', the shape S4's test fixture installed (no exclusivity: the claim definer
--                            keeps two runners off one run).
--   app.ai_agent_run_goal    a run's structured goal: codes, dates and record ids, at most 1 KiB, never free text. Kept
--                            while the run is open, deleted in the same transaction when it ends or is erased. Row
--                            security enabled and forced, no grant to ai_hr_app or PUBLIC: reached only through
--                            app.ai_agent_run_goal_put (the grantor, in the admission transaction) and
--                            app.ai_agent_run_goal_read (the grantor of a running run).
--   app.ai_agent_run_today   the grantor's own runs for Today, open ones first (newest first), then those finished in the
--                            last 3 days (most recently finished first): one statement on two new partial indexes
--                            (ai_agent_run_grantor_open, ai_agent_run_grantor_finished), no row lock.
--   app.ai_agent_list        the tenant's agents (id, key, retired) for any signed-in person of the tenant with a current
--                            principal, so a first grant can name its agent: one statement on the key, no row lock.
--   Ended mandates           AFTER UPDATE triggers on public.teras_mandate (revoked) and app.ai_agent (retired) end the
--                            open runs that hold no live unit and wait on no ended card (proposed, or awaiting_human not
--                            yet woken) as refused mandate_ended and close their prepared cards refused mandate_ended with
--                            no decider, in the revoking transaction. A running run ends at its next step (9520's refusal
--                            check); a woken run (its card already ended: committed, declined, expired) is left to the
--                            resume tick, which ends it by its card (core/agent-run/runner.ts). app.ai_agent_run_close_ended,
--                            the resume tick's owner statement, does the same for an expired mandate, the agent job type
--                            switched off and the stop switch, which change no mandate row: driven from those causes (the
--                            expired mandates through a partial index, from a durable watermark,
--                            app.ai_agent_run_expiry_sweep; the tenants switched off or stopped), never from a scan of
--                            every open run, and returns what each ended run's outcome summary needs. Runs ended by the
--                            triggers get no summary (a known gap).
--   Waiting and stopping     app.ai_agent_run_finish and app.ai_agent_run_cancel, restated from 9520 (PR 515 review, round
--                            2). A run about to wait on its card re-checks its mandate and agent under their rows: when the
--                            mandate or the agent ended while its step ran (the triggers above saw it running and left it),
--                            it ends refused mandate_ended at once and its prepared card closes the same way. The card it
--                            would wait on is held while the finish reads it (round 3), so a decision on the card in flight
--                            answers busy rather than lose the run's wake. The grantor's stop of a run whose last card has
--                            already committed completes the run instead of cancelling it; either way no prepared card of
--                            the run is left open.
--   One active helper        per person per agent: older duplicates are revoked (the newest is kept), a partial unique
--                            index holds it, and app.ai_agent_mandate_grant (restated from 9520) revokes the grantor's
--                            previous mandate for the agent before it writes the new one.
--   agent_skill_planning     the planner's own AI feature key and its spend root: an app.ai_agent_run of the caller's
--                            tenant, in state running, whose grantor is the caller. Five functions are restated, each from
--                            its latest body with that one addition, keeping its owner, security, search path and grants.
--
-- Locks. Ending a mandate's runs locks their prepared cards first (a confirm holds its card, NOWAIT, then wakes its
-- run), then ends the runs (so the cards' wake trigger finds no waiting run), then closes the cards. Revocation and
-- retirement already hold the mandate or the agent row, so a step in flight (which holds both FOR SHARE) finishes
-- first. The finish holds the run row, then takes the agent row then the mandate row FOR SHARE (9520's order), then the
-- card it would wait on FOR SHARE NOWAIT and, to end the run, the run's prepared cards FOR UPDATE NOWAIT. A grant takes
-- the agent FOR SHARE (9520), then a lock per grantor and agent, then revokes the previous mandate. The resume tick's
-- statement moves the expiry watermark last. The readers take no row lock and nothing here takes the Access
-- configuration lock.
--
-- Errors: 42501 not yours, not admitted or not in that state; 22023 malformed.

-- ── The job kind ──
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner) VALUES('ai_agent_run',NULL,'none','{"runId":"string","companyId":"string"}'::jsonb,1024,false);
--> statement-breakpoint
-- ── The goal ──
CREATE TABLE app.ai_agent_run_goal (
 tenant_id uuid NOT NULL,
 run_id uuid NOT NULL,
 skill_key text NOT NULL CHECK(skill_key ~ '^[a-z][a-z0-9_]{0,39}\.[a-z][a-z0-9_]{0,39}$'),
 -- core/agent-run/planner-contract.ts StoredGoal: the intent, the grantor's employment, the leave type or request, the
 -- dates and the half-day code. Real record ids, server side only.
 goal jsonb NOT NULL CHECK(jsonb_typeof(goal)='object' AND octet_length(goal::text)<=1024),
 planner text NOT NULL CHECK(planner IN ('procedure','model')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,run_id),
 FOREIGN KEY(tenant_id,run_id) REFERENCES app.ai_agent_run(tenant_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE app.ai_agent_run_goal ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent_run_goal FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE app.ai_agent_run_goal FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The definers: the physical owner as current user (inside a SECURITY DEFINER function), the session's tenant only.
CREATE POLICY ai_agent_run_goal_definer ON app.ai_agent_run_goal FOR ALL TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_goal'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()))
 WITH CHECK (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_goal'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
-- The grantor's session at admission ("run now"): the run is theirs and still proposed, and it has no goal yet. The
-- shape: an object of at most 1 KiB whose values are all strings, with known keys only; apply names a leave type and
-- both dates and never a request; cancel names the request; dates are real and in order. The goal's employment is the
-- grantor's own in the run's company, and its leave type and request are the tenant's (the request that employment's).
CREATE FUNCTION app.ai_agent_run_goal_put(p_run uuid,p_goal jsonb,p_planner text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();r app.ai_agent_run%ROWTYPE;
 id_shape text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';day_shape text:='^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
 v_start date;v_end date;n integer;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE THEN RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='42501';END IF;
 IF p_run IS NULL OR p_goal IS NULL OR jsonb_typeof(p_goal)<>'object' OR octet_length(p_goal::text)>1024
  OR p_planner IS NULL OR p_planner NOT IN ('procedure','model') THEN
  RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(p_goal) e WHERE jsonb_typeof(e.value)<>'string'
   OR e.key NOT IN ('intent','employmentId','leaveTypeId','leaveRequestId','startDate','endDate','durationType'))
  OR coalesce(p_goal->>'intent','') NOT IN ('apply','cancel') OR coalesce(p_goal->>'employmentId','')!~*id_shape
  OR (p_goal ? 'leaveTypeId' AND (p_goal->>'leaveTypeId')!~*id_shape)
  OR (p_goal ? 'leaveRequestId' AND (p_goal->>'leaveRequestId')!~*id_shape)
  OR (p_goal ? 'startDate' AND (p_goal->>'startDate')!~day_shape) OR (p_goal ? 'endDate' AND (p_goal->>'endDate')!~day_shape)
  OR (p_goal ? 'durationType' AND (p_goal->>'durationType') NOT IN ('full_day','half_day_am','half_day_pm'))
  OR (p_goal->>'intent'='apply' AND (NOT (p_goal ?& ARRAY['leaveTypeId','startDate','endDate']) OR p_goal ? 'leaveRequestId'))
  OR (p_goal->>'intent'='cancel' AND NOT (p_goal ? 'leaveRequestId')) THEN
  RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='22023';END IF;
 BEGIN
  v_start:=(p_goal->>'startDate')::date;v_end:=(p_goal->>'endDate')::date;
 EXCEPTION WHEN others THEN RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='22023';
 END;
 IF v_start>v_end THEN RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run FOR SHARE;
 IF r.id IS NULL OR r.grantor_user_id<>u OR r.state<>'proposed'
  OR NOT EXISTS(SELECT 1 FROM public.employment e JOIN public.app_user a ON a.person_id=e.person_id AND a.tenant_id=e.tenant_id
   WHERE e.tenant_id=t AND e.id=(p_goal->>'employmentId')::uuid AND e.company_id=r.company_id AND a.id=u)
  OR (p_goal ? 'leaveTypeId' AND NOT EXISTS(SELECT 1 FROM public.leave_type lt WHERE lt.tenant_id=t AND lt.id=(p_goal->>'leaveTypeId')::uuid))
  OR (p_goal ? 'leaveRequestId' AND NOT EXISTS(SELECT 1 FROM public.leave_request q WHERE q.tenant_id=t
   AND q.id=(p_goal->>'leaveRequestId')::uuid AND q.employment_id=(p_goal->>'employmentId')::uuid)) THEN
  RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='42501';END IF;
 INSERT INTO app.ai_agent_run_goal(tenant_id,run_id,skill_key,goal,planner) VALUES(t,r.id,r.skill_key,p_goal,p_planner)
  ON CONFLICT(tenant_id,run_id) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='42501';END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_goal_put(uuid,jsonb,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_goal_put(uuid,jsonb,text) TO ai_hr_app;
--> statement-breakpoint
-- The runner's unit reads the goal of a running run as its grantor (the session narrowed to the run's company is fine):
-- {goal, planner}, or null when the run has none.
CREATE FUNCTION app.ai_agent_run_goal_read(p_run uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();r app.ai_agent_run%ROWTYPE;g app.ai_agent_run_goal%ROWTYPE;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.principal_snapshot_current() IS NOT TRUE THEN
  RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=p_run;
 IF r.id IS NULL OR r.grantor_user_id<>u OR r.state<>'running' THEN
  RAISE EXCEPTION 'AI agent run goal unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO g FROM app.ai_agent_run_goal WHERE tenant_id=t AND run_id=r.id;
 RETURN CASE WHEN g.run_id IS NULL THEN NULL ELSE jsonb_build_object('goal',g.goal,'planner',g.planner) END;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_goal_read(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_goal_read(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Retention: a run that ends (or is erased) loses its goal in the same transaction; Today shows codes only after that.
-- A run's state changes only with its tenant bound (9520's guard), so the tenant is the session's; a session without one
-- (an owner script) is bound to the run's tenant for the delete and restored.
CREATE FUNCTION app.ai_agent_run_goal_retention() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE bound text:=current_setting('app.tenant_id',true);t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NOT NULL AND t<>NEW.tenant_id THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF t IS NULL THEN PERFORM set_config('app.tenant_id',NEW.tenant_id::text,true);END IF;
 DELETE FROM app.ai_agent_run_goal WHERE tenant_id=NEW.tenant_id AND run_id=NEW.id;
 IF t IS NULL THEN PERFORM set_config('app.tenant_id',coalesce(bound,''),true);END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_goal_retention() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_agent_run_goal_retention AFTER UPDATE ON app.ai_agent_run FOR EACH ROW
 WHEN (NEW.state IN ('completed','refused','failed','cancelled','uncertain') OR NEW.erased_at IS NOT NULL)
 EXECUTE FUNCTION app.ai_agent_run_goal_retention();
--> statement-breakpoint
-- ── Today ──
-- A grantor's open runs (proposed, running, awaiting_human: finished_at is null, 9520's check), newest first, for
-- Today's open part.
CREATE INDEX ai_agent_run_grantor_open ON app.ai_agent_run(tenant_id,grantor_user_id,created_at DESC,id DESC) WHERE finished_at IS NULL;
--> statement-breakpoint
-- A grantor's finished runs, most recently finished first, for Today's finished part: the scan starts at the newest and
-- stops at the 3-day bound or the limit, however many older runs the grantor has.
CREATE INDEX ai_agent_run_grantor_finished ON app.ai_agent_run(tenant_id,grantor_user_id,finished_at DESC,id DESC) WHERE finished_at IS NOT NULL;
--> statement-breakpoint
-- The grantor's own runs, at most 10 (1 to 10): the open ones first, newest first (by created_at), then those finished
-- in the last 3 days (since the transaction began), most recently finished first (by finished_at), so a run waiting on a
-- card is never pushed off Today by newer finished runs (the page opens and confirms cards only for runs it shows).
-- Codes and ids, the waiting card's contract, expiry and state, and, for an open run, the goal's dates, half-day code and
-- leave type name. One statement: each part reads at most 10 rows in index order (open runs on
-- ai_agent_run_grantor_open, finished ones on ai_agent_run_grantor_finished, bounded by the 3 days), with the session
-- checks of app.ai_agent_run_mine; no row lock.
CREATE FUNCTION app.ai_agent_run_today(p_limit integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(x.v ORDER BY x.is_open DESC,x.sort_at DESC,x.id DESC),'[]'::jsonb) FROM (
  SELECT r.is_open,r.sort_at,r.id,jsonb_build_object('runId',r.id,'state',r.state,'reason',r.outcome_reason,'skillKey',r.skill_key,
   'companyId',r.company_id,'createdAt',r.created_at,'finishedAt',r.finished_at,'waitingReviewId',r.waiting_review_id,
   'card',(SELECT jsonb_build_object('contract',c.contract,'expiresAt',c.expires_at,'state',c.state) FROM app.ai_change_review c
    WHERE c.tenant_id=r.tenant_id AND c.id=r.waiting_review_id),
   'goal',CASE WHEN r.state IN ('proposed','running','awaiting_human') THEN (SELECT jsonb_build_object('intent',g.goal->>'intent',
    'startDate',g.goal->>'startDate','endDate',g.goal->>'endDate','durationType',g.goal->>'durationType',
    'leaveTypeName',(SELECT lt.name FROM public.leave_type lt WHERE lt.tenant_id=g.tenant_id AND lt.id=(g.goal->>'leaveTypeId')::uuid))
    FROM app.ai_agent_run_goal g WHERE g.tenant_id=r.tenant_id AND g.run_id=r.id) END) AS v
  FROM (
   (SELECT true AS is_open,o.created_at AS sort_at,o.* FROM app.ai_agent_run o
    WHERE o.tenant_id=(SELECT app.current_tenant_id()) AND o.grantor_user_id=(SELECT app.current_user_id())
     AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
     AND (SELECT app.ai_agent_acting_present()) IS FALSE
     AND o.finished_at IS NULL
    ORDER BY o.created_at DESC,o.id DESC LIMIT least(greatest(coalesce(p_limit,10),1),10))
   UNION ALL
   (SELECT false AS is_open,f.finished_at AS sort_at,f.* FROM app.ai_agent_run f
    WHERE f.tenant_id=(SELECT app.current_tenant_id()) AND f.grantor_user_id=(SELECT app.current_user_id())
     AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
     AND (SELECT app.ai_agent_acting_present()) IS FALSE
     AND f.finished_at IS NOT NULL AND f.finished_at>=now()-interval '3 days'
    ORDER BY f.finished_at DESC,f.id DESC LIMIT least(greatest(coalesce(p_limit,10),1),10))) r
  ORDER BY r.is_open DESC,r.sort_at DESC,r.id DESC LIMIT least(greatest(coalesce(p_limit,10),1),10)) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_today(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_run_today(integer) TO ai_hr_app;
--> statement-breakpoint
-- ── The tenant's agents ──
-- The agents of the session's tenant, for the Helpers page (S7 services' listAgents): [{agentId, agentKey, retired}],
-- active first, then by key, the newest first within a key; [] when there are none. An agent's id and key are what a
-- grant names, not a person's data, so any signed-in person of the tenant may read them; a session with no login, an
-- agent principal or an acting value, or whose principal is not current, is refused (42501). At most 100 rows: one
-- active agent per key (ai_agent_active_key) and a retired row only per retirement, so the bound is never reached in
-- practice and the active ones always come first. One statement on the table's key, no row lock.
CREATE FUNCTION app.ai_agent_list() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();answer jsonb;
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.ai_agent_acting_present()
  OR app.principal_snapshot_current() IS NOT TRUE THEN RAISE EXCEPTION 'AI agent unavailable' USING ERRCODE='42501';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('agentId',x.id,'agentKey',x.agent_key,'retired',x.retired)
   ORDER BY x.retired,x.agent_key,x.created_at DESC,x.id),'[]'::jsonb) INTO answer
 FROM (SELECT a.id,a.agent_key,a.retired_at IS NOT NULL AS retired,a.created_at FROM app.ai_agent a WHERE a.tenant_id=t
  ORDER BY a.retired_at IS NOT NULL,a.agent_key,a.created_at DESC,a.id LIMIT 100) x;
 RETURN answer;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_list() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_agent_list() TO ai_hr_app;
--> statement-breakpoint
-- ── Ended mandates ──
-- The open runs that wait on no ended card (proposed, or awaiting_human not yet woken: resume_after is null), by tenant
-- and mandate, oldest first: the ended-mandate triggers' and app.ai_agent_run_close_ended's lookups of one mandate's or
-- one tenant's runs. A woken run (resume_after set) is the resume tick's (9520's ai_agent_run_resume_due).
CREATE INDEX ai_agent_run_open ON app.ai_agent_run(tenant_id,mandate_id,created_at,id) WHERE state IN ('proposed','awaiting_human') AND resume_after IS NULL;
--> statement-breakpoint
-- The unrevoked agent-skill mandates by expiry, for app.ai_agent_run_close_ended's expired cause. An expired mandate is
-- never renewed and a valid one is never moved into the past (0924's guard), so an expired one stays in this index, at
-- the same place, until revoked, and every pass would find it again: the expired cause reads only the range after the
-- watermark below (valid_until > swept_until and <= now), so the old expired mandates are never read again.
CREATE INDEX teras_mandate_agent_skill_expiry ON public.teras_mandate(valid_until) WHERE revoked_at IS NULL AND job_type='agent_skill';
--> statement-breakpoint
-- How far app.ai_agent_run_close_ended has swept the expired agent-skill mandates (PR 515 review, round 2, item 2): no
-- unrevoked agent-skill mandate that expired at or before swept_until has an open run that waits on no ended card, and
-- none can get one, because a run is admitted, and starts to wait (app.ai_agent_run_finish below), only in a
-- transaction that has just found its mandate valid. The statement moves it only after a pass whose page held every due
-- run, and only to an hour before that pass, so a transaction that found a mandate valid just before it expired has
-- committed long before the mandate leaves the range. That assumes such a transaction commits within the hour, and
-- nothing enforces it: no role here sets a statement, idle-in-transaction or transaction timeout, so PostgreSQL's
-- default (none) applies (PR 515 review, round 3, item 5; the ADR records the values). A fixed window (expired in the
-- last few days) would not do: a proposed run whose job ended without its settle (the kernel stops retrying a settle)
-- and a waiting run whose card no retention pass has expired have no other way to end, so a tick that had not run for
-- that long would leave them open for good. The watermark is durable: after any pause the next pass resumes from the
-- last complete one. One row, from the start of time ('-infinity': the first pass reads every expired mandate once).
-- Forced row security and no grant: only the owner's own session (the resume tick) reads it and moves it.
CREATE TABLE app.ai_agent_run_expiry_sweep (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 swept_until timestamptz NOT NULL
);
--> statement-breakpoint
INSERT INTO app.ai_agent_run_expiry_sweep(id,swept_until) VALUES(true,'-infinity');
--> statement-breakpoint
ALTER TABLE app.ai_agent_run_expiry_sweep ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_agent_run_expiry_sweep FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE app.ai_agent_run_expiry_sweep FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE POLICY ai_agent_run_expiry_sweep_owner_read ON app.ai_agent_run_expiry_sweep FOR SELECT TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_expiry_sweep'::regclass)));
--> statement-breakpoint
CREATE POLICY ai_agent_run_expiry_sweep_owner_move ON app.ai_agent_run_expiry_sweep FOR UPDATE TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_expiry_sweep'::regclass)))
 WITH CHECK (id);
--> statement-breakpoint
-- The owner's own session (the worker's resume tick, no tenant) sees proposed runs too, read only, for
-- app.ai_agent_run_close_ended's scan; 9520's waiting-run rule already shows it the waiting ones. Codes and ids only.
CREATE POLICY ai_agent_run_proposed_owner_read ON app.ai_agent_run FOR SELECT TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass))
  AND state='proposed');
--> statement-breakpoint
-- Ends the given runs of the session's tenant that are still open, hold no live unit and wait on no ended card (proposed,
-- or awaiting_human with resume_after null: a woken run is the resume tick's, which ends it by its card) as refused
-- mandate_ended, and closes their prepared cards refused mandate_ended: closed with no decider (nobody decided;
-- app.ai_change_review_close would record the caller), the sealed input deleted and the open approvers stale. Cards are
-- locked first, then the runs end, then the cards close (the header's order). Returns, for each run it ended (by run id),
-- what its outcome summary needs, as app.ai_agent_run_resume_unresolved returns it (9520), with the tenant: tenantId,
-- runId, state, reason, mandateId, companyId, skillKey, stepsDone, createdAt, finishedAt, agentIdentityId, principalId.
CREATE FUNCTION app._ai_agent_run_end_mandate_ended(p_runs uuid[]) RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();ended uuid[];answer jsonb;principal uuid;n integer;
BEGIN
 IF t IS NULL THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF coalesce(cardinality(p_runs),0)=0 THEN RETURN '[]'::jsonb;END IF;
 PERFORM 1 FROM app.ai_change_review c WHERE c.tenant_id=t AND c.run_kind='mandate' AND c.run_id=ANY(p_runs) AND c.state='prepared'
  ORDER BY c.id FOR UPDATE;
 SELECT p.id INTO principal FROM app.ai_agent_principal p WHERE p.tenant_id=t;
 WITH e AS (
  UPDATE app.ai_agent_run r SET state='refused',outcome_reason='mandate_ended',finished_at=clock_timestamp(),
   waiting_review_id=NULL,resume_after=NULL
  WHERE r.tenant_id=t AND r.id=ANY(p_runs) AND r.state IN ('proposed','awaiting_human') AND r.resume_after IS NULL
  RETURNING r.id,r.state,r.outcome_reason,r.mandate_id,r.company_id,r.skill_key,r.steps_done,r.created_at,r.finished_at)
 SELECT coalesce(array_agg(e.id ORDER BY e.id),'{}'::uuid[]),
  coalesce(jsonb_agg(jsonb_build_object('tenantId',t,'runId',e.id,'state',e.state,'reason',e.outcome_reason,'mandateId',e.mandate_id,
   'companyId',e.company_id,'skillKey',e.skill_key,'stepsDone',e.steps_done,'createdAt',e.created_at,'finishedAt',e.finished_at,
   'agentIdentityId',m.agent_identity_id,'principalId',principal) ORDER BY e.id),'[]'::jsonb)
 INTO ended,answer
 FROM e LEFT JOIN public.teras_mandate m ON m.tenant_id=t AND m.id=e.mandate_id;
 IF cardinality(ended)=0 THEN RETURN '[]'::jsonb;END IF;
 WITH closed AS (
  UPDATE app.ai_change_review c SET state='refused',closed_reason='mandate_ended',closed_at=clock_timestamp()
  WHERE c.tenant_id=t AND c.run_kind='mandate' AND c.run_id=ANY(ended) AND c.state='prepared'
  RETURNING c.id),
 sealed AS (
  DELETE FROM app.ai_change_review_pending p USING closed WHERE p.tenant_id=t AND p.review_id=closed.id RETURNING p.review_id),
 approvers AS (
  UPDATE app.ai_change_review_approver v SET state='stale' FROM closed WHERE v.tenant_id=t AND v.review_id=closed.id AND v.state='open'
  RETURNING v.review_id)
 SELECT count(*) INTO n FROM closed;
 RETURN answer;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_agent_run_end_mandate_ended(uuid[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- A revoked agent mandate (by its grantor, an administrator, the grantor's manager, a retirement or a newer grant) ends
-- its open runs that wait on no ended card in the revoking transaction (on ai_agent_run_open). A session without a
-- tenant (an owner script) is bound to the mandate's tenant for the change and restored; a session of another tenant is
-- refused.
CREATE FUNCTION app.ai_agent_run_end_on_mandate_revoked() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE bound text:=current_setting('app.tenant_id',true);t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NOT NULL AND t<>NEW.tenant_id THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF t IS NULL THEN PERFORM set_config('app.tenant_id',NEW.tenant_id::text,true);END IF;
 PERFORM app._ai_agent_run_end_mandate_ended(ARRAY(SELECT r.id FROM app.ai_agent_run r
  WHERE r.tenant_id=NEW.tenant_id AND r.mandate_id=NEW.id AND r.state IN ('proposed','awaiting_human') AND r.resume_after IS NULL
  ORDER BY r.id));
 IF t IS NULL THEN PERFORM set_config('app.tenant_id',coalesce(bound,''),true);END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_end_on_mandate_revoked() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_agent_run_end_on_mandate_revoked AFTER UPDATE OF revoked_at ON public.teras_mandate FOR EACH ROW
 WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.job_type='agent_skill')
 EXECUTE FUNCTION app.ai_agent_run_end_on_mandate_revoked();
--> statement-breakpoint
-- A retired agent ends every open run of it that waits on no ended card in the retiring transaction (its mandates are
-- revoked next, 9520): through the agent's mandates (teras_mandate_agent_idx), then each one's runs (ai_agent_run_open).
CREATE FUNCTION app.ai_agent_run_end_on_agent_retired() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE bound text:=current_setting('app.tenant_id',true);t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NOT NULL AND t<>NEW.tenant_id THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 IF t IS NULL THEN PERFORM set_config('app.tenant_id',NEW.tenant_id::text,true);END IF;
 PERFORM app._ai_agent_run_end_mandate_ended(ARRAY(SELECT r.id FROM app.ai_agent_run r
  JOIN public.teras_mandate m ON m.tenant_id=r.tenant_id AND m.id=r.mandate_id
  WHERE m.tenant_id=NEW.tenant_id AND m.agent_id=NEW.id AND r.tenant_id=NEW.tenant_id AND r.agent_id=NEW.id
   AND r.state IN ('proposed','awaiting_human') AND r.resume_after IS NULL ORDER BY r.id));
 IF t IS NULL THEN PERFORM set_config('app.tenant_id',coalesce(bound,''),true);END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_end_on_agent_retired() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_agent_run_end_on_agent_retired AFTER UPDATE OF retired_at ON app.ai_agent FOR EACH ROW
 WHEN (OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL)
 EXECUTE FUNCTION app.ai_agent_run_end_on_agent_retired();
--> statement-breakpoint
-- The resume tick's first statement, in the owner's own session (no tenant, no login): the open runs that wait on no
-- ended card (proposed, or awaiting_human not yet woken) whose mandate has ended without a change to its row, at most
-- p_limit (1 to 500), oldest first. Driven from the causes, never from a scan of every open run: the unrevoked
-- agent-skill mandates that expired after the sweep watermark (teras_mandate_agent_skill_expiry, valid_until after
-- app.ai_agent_run_expiry_sweep's swept_until and not after now), and the tenants whose agent job type is switched off
-- or whose stop switch is on (the enablement and control rows, one per tenant); each cause's runs are read on
-- ai_agent_run_open, at most p_limit per cause. Revocation and retirement end their runs in their own transaction (the
-- triggers above); a tenant with runs always has its enablement row (admission requires it, and the application never
-- deletes one). Each tenant's runs are then ended with that tenant bound, as 9520's run guard requires, re-checking the
-- cause, and their cards close the same way. A woken run is left to the resume tick, which ends it by its card. When the
-- page held fewer than p_limit runs (every due run of every cause was in it), the watermark moves to an hour before this
-- pass, written only when that is more than 5 minutes ahead of it (at most one write in 5 minutes). Returns a JSON array,
-- one object per run it ended, by tenant then run id: tenantId, runId, state ('refused'), reason ('mandate_ended'),
-- mandateId, companyId, skillKey, stepsDone, createdAt, finishedAt, agentIdentityId and principalId, what the tick needs
-- to write each run's outcome summary as its tenant's agent principal (the keys of app.ai_agent_run_resume_unresolved,
-- plus the tenant).
CREATE FUNCTION app.ai_agent_run_close_ended(p_limit integer) RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE bound text:=current_setting('app.tenant_id',true);lim integer:=least(greatest(coalesce(p_limit,100),1),500);
 at_time timestamptz:=clock_timestamp();swept timestamptz;seen integer:=0;page record;answer jsonb:='[]'::jsonb;
BEGIN
 IF app.current_tenant_id() IS NOT NULL OR app.current_user_id() IS NOT NULL OR app.current_agent_principal() IS NOT NULL
  OR app.ai_agent_acting_present() THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 -- Only the owner's own session sees the watermark (its rule): any other session is refused here.
 SELECT s.swept_until INTO swept FROM app.ai_agent_run_expiry_sweep s WHERE s.id;
 IF swept IS NULL THEN RAISE EXCEPTION 'AI agent run unavailable' USING ERRCODE='42501';END IF;
 FOR page IN
  SELECT d.tenant_id,array_agg(d.id ORDER BY d.id) AS runs FROM (
   SELECT u.tenant_id,u.id FROM (
    SELECT o.tenant_id,o.id,o.created_at FROM public.teras_mandate m
    CROSS JOIN LATERAL (SELECT r.tenant_id,r.id,r.created_at FROM app.ai_agent_run r
     WHERE r.tenant_id=m.tenant_id AND r.mandate_id=m.id AND r.state IN ('proposed','awaiting_human') AND r.resume_after IS NULL
     ORDER BY r.created_at,r.id LIMIT lim) o
    WHERE m.job_type='agent_skill' AND m.revoked_at IS NULL AND m.valid_until>swept AND m.valid_until<=at_time
    UNION
    SELECT o.tenant_id,o.id,o.created_at FROM (
     SELECT k.tenant_id FROM public.teras_mandate_job_type_enablement k WHERE k.job_type='agent_skill' AND NOT k.enabled
     UNION
     SELECT c.tenant_id FROM public.teras_mandate_control c WHERE c.stopped) e
    CROSS JOIN LATERAL (SELECT r.tenant_id,r.id,r.created_at FROM app.ai_agent_run r
     WHERE r.tenant_id=e.tenant_id AND r.state IN ('proposed','awaiting_human') AND r.resume_after IS NULL
     ORDER BY r.tenant_id,r.mandate_id,r.created_at,r.id LIMIT lim) o) u
   ORDER BY u.created_at,u.tenant_id,u.id LIMIT lim) d
  GROUP BY d.tenant_id ORDER BY d.tenant_id
 LOOP
  seen:=seen+cardinality(page.runs);
  PERFORM set_config('app.tenant_id',page.tenant_id::text,true);
  answer:=answer||app._ai_agent_run_end_mandate_ended(ARRAY(SELECT r.id FROM app.ai_agent_run r
   LEFT JOIN public.teras_mandate m ON m.tenant_id=r.tenant_id AND m.id=r.mandate_id
   LEFT JOIN app.ai_agent a ON a.tenant_id=r.tenant_id AND a.id=r.agent_id
   LEFT JOIN public.teras_mandate_job_type_enablement k ON k.tenant_id=r.tenant_id AND k.job_type='agent_skill'
   LEFT JOIN public.teras_mandate_control c ON c.tenant_id=r.tenant_id
   WHERE r.tenant_id=page.tenant_id AND r.id=ANY(page.runs) AND r.state IN ('proposed','awaiting_human') AND r.resume_after IS NULL
    AND (m.id IS NULL OR m.revoked_at IS NOT NULL OR clock_timestamp()>=m.valid_until OR a.id IS NULL OR a.retired_at IS NOT NULL
     OR k.tenant_id IS NULL OR NOT k.enabled OR coalesce(c.stopped,false))
   ORDER BY r.id));
 END LOOP;
 PERFORM set_config('app.tenant_id',coalesce(bound,''),true);
 -- Every due run was in this page, so every mandate that expired after the watermark has been swept.
 IF seen<lim THEN
  UPDATE app.ai_agent_run_expiry_sweep SET swept_until=at_time-interval '1 hour' WHERE id AND swept_until<at_time-interval '65 minutes';
 END IF;
 RETURN answer;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_agent_run_close_ended(integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- ── Waiting and stopping ──
-- 9520's finish, restated with its signature, body, owner, security and grants (the grantor's stop included), plus one
-- check (PR 515 review, round 2, item 1). Step begin holds the agent and mandate rows FOR SHARE, so a revocation or a
-- retirement during a step waits for the step to commit; its trigger then finds the run running and leaves it, and the
-- runner next leaves it waiting on the card the step prepared. An expiry, agent skills switched off and the stop switch
-- change no row a step holds. So a run about to wait takes the agent row, then the mandate row, FOR SHARE (9520's order: a
-- revocation or retirement in flight commits first) and re-checks the run (app._ai_agent_run_refusal). Refused, with the
-- card it would wait on still prepared, the run ends as the ended-mandate triggers and app.ai_agent_run_close_ended end a
-- waiting run, whatever the cause: refused mandate_ended, its prepared cards closed refused mandate_ended with no decider
-- (app._ai_agent_run_end_mandate_ended, the same code), and the answer is {state 'refused', reason 'mandate_ended',
-- changed true}, so the runner writes that summary. The run's prepared cards are taken NOWAIT first: a card being
-- confirmed answers busy (55P03) and the unit retries the finish. A card that has already ended wakes the run at once, as
-- before, and the resume tick ends it by that card. A retried unit whose claim is refused with the card still prepared
-- comes back here to wait on it (core/agent-run/runner.ts), so it ends the same way (PR 515 review, round 3, item 1).
-- The card it would wait on is taken FOR SHARE NOWAIT before anything reads it (round 3, item 2; 9520 read it unlocked):
-- a confirm, a decline or an approver's decision in flight holds the card, and the card's wake trigger finds this run
-- still running and wakes nothing, so a finish that read the card as still prepared would leave the run waiting with no
-- wake. Held, the finish answers busy (55P03) and the unit's retry reads the card as that decision left it; taken first,
-- the decision answers busy instead, and its wake then finds the run waiting.
CREATE OR REPLACE FUNCTION app.ai_agent_run_finish(p_run uuid,p_state text,p_reason text,p_review uuid) RETURNS jsonb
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
 IF p_state='awaiting_human' THEN
  PERFORM 1 FROM app.ai_agent WHERE tenant_id=t AND id=r.agent_id FOR SHARE;
  PERFORM 1 FROM public.teras_mandate WHERE tenant_id=t AND id=r.mandate_id FOR SHARE;
  PERFORM 1 FROM app.ai_change_review c WHERE c.tenant_id=t AND c.id=p_review FOR SHARE NOWAIT;
  IF app._ai_agent_run_refusal(r)<>'' THEN
   PERFORM 1 FROM app.ai_change_review c WHERE c.tenant_id=t AND c.run_id=r.id AND c.run_kind='mandate' AND c.state='prepared'
    ORDER BY c.id FOR UPDATE NOWAIT;
   IF EXISTS(SELECT 1 FROM app.ai_change_review c WHERE c.tenant_id=t AND c.id=p_review AND c.state='prepared') THEN
    -- Waiting on its card for this instant, then ended as a waiting run is.
    UPDATE app.ai_agent_run SET state='awaiting_human',waiting_review_id=p_review WHERE tenant_id=t AND id=r.id;
    PERFORM app._ai_agent_run_end_mandate_ended(ARRAY[r.id]);
    SELECT * INTO r FROM app.ai_agent_run WHERE tenant_id=t AND id=r.id;
    RETURN jsonb_build_object('state',r.state,'reason',r.outcome_reason,'changed',true);
   END IF;
  END IF;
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
-- 9520's cancel, restated with its signature, body, owner, security and grants, plus the phase 0 coordinator's ruling of
-- 15 December 2026 (PR 515 review, round 2): a run waiting on a card that has already committed (the change was really
-- made, for example the leave request sent) is not cancelled. The stop only ends any further step: the run completes at
-- once, as the resume tick would have ended it by that card, the card and its receipt kept, and Today shows it done. To
-- take the change back the person undoes it the normal way (for leave, by cancelling the request). The stop still wins
-- over a card still prepared, or when there is none: the run ends cancelled and the card is declined. The committed card
-- wins only while it is the run's last card: once a later step has prepared another card, the run waits on that one, and
-- a stop cancels the run and declines it (the coordinator's ruling as applied, PR 515 review, round 3, item 5; phase 0's
-- fixed planner prepares one card, so it never reaches that case). Either way every prepared card of the run is declined
-- as the grantor, so no open card is left (9520's rule; round 3, item 4). A confirm in flight holds its card and then
-- wakes the run, which this holds: the decline below then answers busy (55P03), as before.
CREATE OR REPLACE FUNCTION app.ai_agent_run_cancel(p_run uuid) RETURNS jsonb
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
 IF r.state='awaiting_human' AND EXISTS(SELECT 1 FROM app.ai_change_review c WHERE c.tenant_id=t AND c.id=r.waiting_review_id AND c.run_id=r.id
  AND c.state='committed') THEN
  UPDATE app.ai_agent_run SET state='completed',outcome_reason=NULL,cancel_requested_at=clock_timestamp(),waiting_review_id=NULL,
   resume_after=NULL,finished_at=clock_timestamp() WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 ELSE
  UPDATE app.ai_agent_run SET state='cancelled',outcome_reason='cancelled',cancel_requested_at=clock_timestamp(),waiting_review_id=NULL,
   resume_after=NULL,finished_at=clock_timestamp() WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 END IF;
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
-- ── One active helper per person per agent ──
-- Older duplicates are revoked, the newest unrevoked mandate of each grantor and agent kept, attributed to the grantor
-- as a newer grant now revokes the previous one (the guard requires a grantor's revocation to name the grantor); the
-- trigger above ends their open runs.
UPDATE public.teras_mandate m SET revoked_at=clock_timestamp(),revoked_by_user_id=m.grantor_user_id,revoked_by='grantor'
WHERE m.job_type='agent_skill' AND m.revoked_at IS NULL AND m.agent_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.teras_mandate n WHERE n.tenant_id=m.tenant_id AND n.grantor_user_id=m.grantor_user_id
  AND n.agent_id=m.agent_id AND n.job_type='agent_skill' AND n.revoked_at IS NULL AND (n.created_at,n.id)>(m.created_at,m.id));
--> statement-breakpoint
CREATE UNIQUE INDEX teras_mandate_agent_skill_one_active ON public.teras_mandate(tenant_id,grantor_user_id,agent_id)
 WHERE job_type='agent_skill' AND revoked_at IS NULL;
--> statement-breakpoint
-- 9520's grant, restated with its signature, body, owner, security and grants, plus the revocation of the grantor's
-- previous mandate for the agent before the insert.
CREATE OR REPLACE FUNCTION app.ai_agent_mandate_grant(p_agent uuid,p_skills text[],p_contracts text[],p_companies uuid[],p_roles text[],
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
 -- 9540: one active helper per person per agent. Grants by the same person for the same agent take turns; the grantor's
 -- previous unrevoked mandate for the agent is revoked, as revokeMandate records a grantor's own revocation, before the
 -- new one is written (teras_mandate_agent_skill_one_active); its open runs end in this transaction (its trigger).
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-agent-grant:'||t::text||':'||u::text||':'||p_agent::text,0));
 UPDATE public.teras_mandate SET revoked_at=at_time,revoked_by_user_id=u,revoked_by='grantor'
  WHERE tenant_id=t AND job_type='agent_skill' AND grantor_user_id=u AND agent_id=p_agent AND revoked_at IS NULL;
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
-- ── agent_skill_planning ──
-- The AI admission's closed feature list (latest body 4338), plus agent_skill_planning.
CREATE OR REPLACE FUNCTION app._ai_control_context_for_purpose(wanted_feature text,forced_pause boolean,pause_only boolean)
 RETURNS TABLE(company_ids uuid[],feature_paused boolean) LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=public,pg_temp AS $legacy$
DECLARE tid uuid:=app.current_tenant_id();uid uuid:=app.current_user_id();
BEGIN
 IF tid IS NULL OR wanted_feature IS NULL OR wanted_feature NOT IN ('hr_assistant','provider_evaluation','module_agent_evaluation','personnel_import_mapping','module_agent_planning','readiness_reminders','claims_triage','payroll_hypotheses','payroll_explanation','pay_rule_draft','report_insight','performance_360','performance_tc','performance_pm','performance_review','performance_idp','performance_calib','performance_assistant','feedback_planning','agent_skill_planning') THEN RAISE EXCEPTION 'Invalid AI feature';END IF;
 IF NOT EXISTS(SELECT 1 FROM tenant WHERE id=tid AND status IN ('active','trial')) THEN RAISE EXCEPTION 'AI unavailable';END IF;
 IF uid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app_user WHERE id=uid AND tenant_id=tid) THEN RAISE EXCEPTION 'Unknown actor';END IF;
 IF current_setting('transaction_isolation')='read committed' AND current_setting('transaction_read_only')='on' THEN
  PERFORM pg_advisory_xact_lock_shared(hashtext('ai-control'),hashtext(tid::text));
 ELSE PERFORM pg_advisory_xact_lock(hashtext('ai-control'),hashtext(tid::text)); END IF;
 RETURN QUERY SELECT f.company_ids,f.feature_paused
 FROM app._ai_control_context_policy_facts(wanted_feature,forced_pause,pause_only) f;
END $legacy$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_control_context_for_purpose(text,boolean,boolean) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The AI Centre switch: a feature policy row for agent_skill_planning (latest body 0812). It has no setting, so its
-- feature row is its switch. (Never granted or revoked: unchanged.)
CREATE OR REPLACE FUNCTION app.ai_control_policy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ai-control'),hashtext(NEW.tenant_id::text));
 IF NEW.kind='feature' AND NEW.feature_id='feedback_planning' THEN RAISE EXCEPTION 'Platform managed feature';END IF;
 IF NEW.kind='feature' AND EXISTS(SELECT 1 FROM app.ai_feature_setting s WHERE s.feature_id=NEW.feature_id) THEN RAISE EXCEPTION 'Setting-controlled AI feature';END IF;
 IF NEW.kind='company' AND NOT EXISTS(SELECT 1 FROM company WHERE id=NEW.subject_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Unknown company';END IF;
 IF NEW.kind='user' AND NOT EXISTS(SELECT 1 FROM app_user WHERE id=NEW.subject_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Unknown user';END IF;
 IF NEW.kind='group_company' AND NOT EXISTS(SELECT 1 FROM company WHERE id=NEW.subject_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Unknown company';END IF;
 IF NEW.kind='group_department' AND NOT EXISTS(SELECT 1 FROM department WHERE id=NEW.subject_id AND tenant_id=NEW.tenant_id AND archived_at IS NULL) THEN RAISE EXCEPTION 'Unknown department';END IF;
 IF NEW.kind='feature' AND NEW.feature_id NOT IN ('hr_assistant','provider_evaluation','module_agent_evaluation','personnel_import_mapping','module_agent_planning','payroll_explanation','pay_rule_draft','report_insight','performance_assistant','agent_skill_planning') THEN RAISE EXCEPTION 'Unknown AI feature';END IF;
 NEW.updated_by_user_id:=app.current_user_id();NEW.updated_at:=now();
 RETURN NEW;
END $$;
--> statement-breakpoint
-- The features whose admission needs an actual task root (latest body 0678), plus agent_skill_planning.
CREATE OR REPLACE FUNCTION app._ai_spend_policy_context(wanted_feature text,wanted_root uuid,wanted_kind text,admitted_run uuid)
 RETURNS TABLE(monetary_required boolean,company_ids uuid[]) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE tid uuid:=app.current_tenant_id();uid uuid:=app.current_user_id();controls record;p app.ai_spend_budget;
 saved_statement text:=current_setting('statement_timeout');saved_lock text:=current_setting('lock_timeout');
BEGIN
 PERFORM app._ai_spend_bounds();
 IF tid IS NULL OR uid IS NULL OR NOT app.principal_snapshot_current() OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
 OR NOT EXISTS(SELECT 1 FROM app_user u WHERE u.id=uid AND u.tenant_id=tid AND u.archived_at IS NULL AND NOT app.login_blocked(uid))
 OR (wanted_root IS NULL)<>(wanted_kind IS NULL) THEN RAISE EXCEPTION 'Current AI admission policy unavailable';END IF;
 -- Same physical control interval as ai_admit and ALL budget writers. Scope is canonical, not posted.
 SELECT * INTO STRICT controls FROM app._ai_control_context(wanted_feature,false);
 company_ids:=controls.company_ids;
 IF wanted_root IS NULL AND wanted_feature IN('provider_evaluation','module_agent_evaluation','module_agent_planning','hr_assistant','readiness_reminders','claims_triage','payroll_hypotheses','performance_assistant','agent_skill_planning') THEN RAISE EXCEPTION 'Actual AI task root required';END IF;
 IF wanted_root IS NOT NULL AND NOT app._ai_optional_root_allowed(wanted_root,wanted_feature,wanted_kind) THEN RAISE EXCEPTION 'Actual AI task root unavailable';END IF;
 SELECT EXISTS(SELECT 1 FROM app.ai_spend_budget b WHERE b.tenant_id=tid AND(b.kind='tenant' OR(b.kind='user' AND b.subject_id=uid) OR(b.kind='company' AND b.subject_id=ANY(controls.company_ids)) OR(b.kind='feature' AND b.feature_id=wanted_feature)) AND(b.monthly_nanos IS NOT NULL OR b.root_nanos IS NOT NULL)) INTO monetary_required;
 IF admitted_run IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.ai_model_run m WHERE m.id=admitted_run AND m.tenant_id=tid AND m.user_id=uid AND m.feature_id=wanted_feature AND m.state='pending' AND m.xmin=pg_current_xact_id()::xid) THEN RAISE EXCEPTION 'AI policy exclusion requires this admission';END IF;
 IF monetary_required AND wanted_root IS NULL THEN RAISE EXCEPTION 'This monetary limit requires a native AI task root';END IF;
 -- Clearing allocations never clears a confirmed breach: rooted/capped admissions remain paused.
 -- The pre-existing ordinary rootless/no-cap boundary is unchanged.
 IF (monetary_required OR wanted_root IS NOT NULL) AND EXISTS(SELECT 1 FROM app.ai_spend_reservation b WHERE b.tenant_id=tid AND b.state='breach') THEN RAISE EXCEPTION 'AI spend ceiling breach requires review';END IF;
 IF monetary_required THEN
  FOR p IN SELECT * FROM app.ai_spend_budget b WHERE b.tenant_id=tid AND(b.kind='tenant' OR(b.kind='user' AND b.subject_id=uid) OR(b.kind='company' AND b.subject_id=ANY(controls.company_ids)) OR(b.kind='feature' AND b.feature_id=wanted_feature)) ORDER BY b.scope_key LOOP
   -- Conservative cutover: absent authenticated monetary evidence remains UNKNOWN, including after
   -- process death/month rollover. No new prospective-period exception or zero-cost inference.
   IF p.monthly_nanos IS NOT NULL AND EXISTS(SELECT 1 FROM public.ai_model_run a WHERE a.tenant_id=tid AND a.operation<>'probe' AND a.state<>'blocked' AND a.id IS DISTINCT FROM admitted_run
    AND NOT EXISTS(SELECT 1 FROM app.ai_spend_reservation paid WHERE paid.run_id=a.id)
    AND(p.kind='tenant' OR(p.kind='user' AND a.user_id=uid) OR(p.kind='company' AND p.subject_id=ANY(a.company_ids)) OR(p.kind='feature' AND a.feature_id=p.feature_id))) THEN RAISE EXCEPTION 'Unpriced AI history requires monetary review';END IF;
   IF p.root_nanos IS NOT NULL AND(EXISTS(SELECT 1 FROM app.ai_spend_admission_scope a WHERE a.tenant_id=tid AND a.money_mode='uncapped' AND(a.root_id=wanted_root OR(a.root_id IS NULL AND
    (p.kind='tenant' OR(p.kind='user' AND a.user_id=uid) OR(p.kind='company' AND p.subject_id=ANY(a.company_ids)) OR(p.kind='feature' AND a.feature_id=p.feature_id)))))
    OR EXISTS(SELECT 1 FROM public.ai_model_run a WHERE a.tenant_id=tid AND a.operation<>'probe' AND a.state<>'blocked' AND a.id IS DISTINCT FROM admitted_run
     AND NOT EXISTS(SELECT 1 FROM app.ai_spend_reservation paid WHERE paid.run_id=a.id) AND NOT EXISTS(SELECT 1 FROM app.ai_spend_admission_scope owned WHERE owned.run_id=a.id)
     AND(p.kind='tenant' OR(p.kind='user' AND a.user_id=uid) OR(p.kind='company' AND p.subject_id=ANY(a.company_ids)) OR(p.kind='feature' AND a.feature_id=p.feature_id)))) THEN RAISE EXCEPTION 'Unpriced AI task history requires monetary review';END IF;
  END LOOP;
 END IF;
 RETURN NEXT;
 PERFORM set_config('statement_timeout',saved_statement,true),set_config('lock_timeout',saved_lock,true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_spend_policy_context(text,uuid,text,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The accepted task roots (latest body 0814), plus one: for agent_skill_planning, an agent run of the caller's tenant in
-- state running whose grantor is the caller (the run is the root itself, not an ai_spend_task row).
CREATE OR REPLACE FUNCTION app._ai_optional_root_allowed(wanted_root uuid,wanted_feature text,wanted_kind text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT wanted_root IS NOT NULL AND wanted_kind IN('agent','evaluation') AND(
 (wanted_feature='provider_evaluation' AND EXISTS(SELECT 1 FROM ai_provider_candidate x WHERE x.id=wanted_root AND x.tenant_id=app.current_tenant_id() AND app._ai_provider_evaluation_actor_valid())) OR
 (wanted_feature='provider_evaluation' AND wanted_kind='evaluation' AND EXISTS(SELECT 1 FROM ai_provider_baseline_run x WHERE x.id=wanted_root AND x.tenant_id=app.current_tenant_id()
  AND x.state='evaluating' AND x.started_by_user_id=app.current_user_id() AND app._ai_provider_evaluation_actor_valid())) OR
 (wanted_feature IN('module_agent_evaluation','module_agent_planning') AND EXISTS(SELECT 1 FROM ai_agent_candidate x WHERE x.id=wanted_root AND x.tenant_id=app.current_tenant_id() AND(x.owner_user_id=app.current_user_id() OR app.is_group_admin()))) OR
 (wanted_kind='agent' AND wanted_feature='agent_skill_planning' AND EXISTS(SELECT 1 FROM app.ai_agent_run x WHERE x.id=wanted_root AND x.tenant_id=app.current_tenant_id()
  AND x.state='running' AND x.grantor_user_id=app.current_user_id())) OR
 app._ai_spend_task_root_current(wanted_root,wanted_feature,wanted_kind))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_optional_root_allowed(uuid,text,text) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- A feature budget for agent_skill_planning (latest body 0654).
CREATE OR REPLACE FUNCTION app.ai_spend_budget_save(wanted_kind text,wanted_subject uuid,wanted_feature text,monthly bigint,root_limit bigint)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE tid uuid:=app.current_tenant_id();k text;
 saved_statement text:=current_setting('statement_timeout');saved_lock text:=current_setting('lock_timeout');
BEGIN
 PERFORM app._ai_spend_bounds();
 IF tid IS NULL OR NOT app._ai_provider_evaluation_actor_valid() OR wanted_kind IS NULL OR wanted_kind NOT IN('tenant','user','company','feature') OR monthly<0 OR root_limit<0 THEN RAISE EXCEPTION 'AI spend administration unavailable';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('ai-control'),hashtext(tid::text));
 IF wanted_kind='tenant' THEN IF wanted_subject IS NOT NULL OR wanted_feature IS NOT NULL THEN RAISE EXCEPTION 'Invalid spend scope';END IF;k:='tenant';
 ELSIF wanted_kind='feature' THEN IF wanted_subject IS NOT NULL OR wanted_feature IS NULL OR wanted_feature NOT IN('provider_evaluation','module_agent_evaluation','module_agent_planning','hr_assistant','readiness_reminders','claims_triage','payroll_hypotheses','performance_assistant','performance_review','agent_skill_planning') THEN RAISE EXCEPTION 'Invalid spend scope';END IF;k:='feature:'||wanted_feature;
 ELSE IF wanted_feature IS NOT NULL OR wanted_subject IS NULL OR(wanted_kind='user' AND NOT EXISTS(SELECT 1 FROM app_user WHERE id=wanted_subject AND tenant_id=tid)) OR(wanted_kind='company' AND NOT EXISTS(SELECT 1 FROM company WHERE id=wanted_subject AND tenant_id=tid)) THEN RAISE EXCEPTION 'Invalid spend scope';END IF;k:=wanted_kind||':'||wanted_subject::text;END IF;
 IF monthly IS NULL AND root_limit IS NULL THEN DELETE FROM app.ai_spend_budget WHERE tenant_id=tid AND scope_key=k;
 ELSE INSERT INTO app.ai_spend_budget(tenant_id,scope_key,kind,subject_id,feature_id,monthly_nanos,root_nanos,updated_by) VALUES(tid,k,wanted_kind,wanted_subject,wanted_feature,monthly,root_limit,app.current_user_id())
  ON CONFLICT(tenant_id,scope_key) DO UPDATE SET monthly_nanos=excluded.monthly_nanos,root_nanos=excluded.root_nanos,updated_by=excluded.updated_by,updated_at=now();END IF;
 PERFORM set_config('statement_timeout',saved_statement,true),set_config('lock_timeout',saved_lock,true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_spend_budget_save(text,uuid,text,bigint,bigint) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_spend_budget_save(text,uuid,text,bigint,bigint) TO ai_hr_app;
