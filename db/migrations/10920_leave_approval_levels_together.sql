-- Leave approval: a level that needs everyone can ask all its people at the same time (board bf9cab9e, stage 2).
-- Approved plan, revision 2; docs/adr/2026-12-09-leave-approval-templates-cc.md (addendum of 29 December 2026).
-- Reservation 10920 @ idx 14320 / when 1795495010920, given by the release coordinator. Needs 10420, 10430, 10580 and 10830.
--
-- WHAT WAS THERE. A request asked one step at a time: whose turn it was meant "the pending step with the lowest number", and
-- every reader found that step in its own words. "Everyone Needs to Approve" therefore asked its people one after another.
--
-- WHAT CHANGES.
--   1. leave_approval_step and leave_cancellation_step gain level_index and open_together. Both are NULL on every existing row
--      and for the previous release, and such a request is asked one step at a time, exactly as before.
--   2. app.leave_open_steps and app.leave_cancellation_open_steps: THE definition of whose turn it is, for the database
--      functions below and for the service's own queries.
--   3. The functions that found the lowest step now ask those two: which requests outside the ordinary reach wait for the
--      caller (10420), and which wait for somebody they stand in for (10830). A person sees a request only while one of its
--      open steps waits for them. Once they have decided, or while a later level is not open yet, it does not, and the
--      one-time window of 10420 does not open.
--   4. Three readers return the new fields: the employee's own approvals (10830) and the two waiting lists of 10420.
--   5. The assistant's check of a recorded decision (0622) accepts a level whose steps are decided in any order.
--
-- No policy, grant on a table, index, backfill or data script. A new column is covered by the table's row security and grants.
--
-- READ COST (ADR 0181, docs/SCALE-AND-RELEASE-RULES.md). Reading the open steps of one request is one probe of the index that
-- found the lowest one; a request has at most 20 steps. The two target functions still return one row for each request.
-- test/leave-outside-approver-timing.test.ts, test/leave-stand-in-timing.test.ts and
-- test/leave-approval-levels-10830-timing.test.ts hold the figures.
--
-- Applies as the restricted owner. ADD COLUMN without a default rewrites nothing; lock_timeout bounds the catalogue locks.
-- THE PREVIOUS RELEASE keeps working on this schema. It never names the columns. A level that is asked at once has one row for
-- each person, numbered in order, so the previous release asks those people one after another; it approves a request only when
-- no pending step is left, so it can never approve one that still waits for somebody.
-- Rollback: restore the seven bodies (10420 twice, 10830 twice, 10580, 10430, 0622), then drop the two new functions and the
-- four columns.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_request_outside_targets(uuid)'::regprocedure) IS DISTINCT FROM 'ae8e5abb257c81e46b32ddde4d7388e6' THEN
  RAISE EXCEPTION 'app.leave_request_outside_targets is not the 10420 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_cancellation_outside_targets(uuid)'::regprocedure) IS DISTINCT FROM 'e00d7e14d18400411c6261545a6b9c02' THEN
  RAISE EXCEPTION 'app.leave_cancellation_outside_targets is not the 10420 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_stand_in_targets(text,uuid)'::regprocedure) IS DISTINCT FROM 'b28fb8359c3317f2d65539a21aa777e9' THEN
  RAISE EXCEPTION 'app.leave_stand_in_targets is not the 10830 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.own_leave_request_approvals(uuid[])'::regprocedure) IS DISTINCT FROM '30f62686572ecd51d0e7cf5a69e2aaed' THEN
  RAISE EXCEPTION 'app.own_leave_request_approvals is not the 10830 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_requests_waiting_outside(uuid,integer)'::regprocedure) IS DISTINCT FROM '702e42690729239ead2a5c7c791a5d5f' THEN
  RAISE EXCEPTION 'app.leave_requests_waiting_outside is not the 10580 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_cancellations_waiting_outside(uuid,integer)'::regprocedure) IS DISTINCT FROM '383545aebd905e26d06bb53a6f6cf6d4' THEN
  RAISE EXCEPTION 'app.leave_cancellations_waiting_outside is not the 10430 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.assistant_leave_decision_review_complete(uuid,text,uuid)'::regprocedure) IS DISTINCT FROM 'a6d08d4f4eb0ea9f257ae16746a14779' THEN
  RAISE EXCEPTION 'app.assistant_leave_decision_review_complete is not the 0622 body' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
-- The level a step belongs to, counted from 0 as step_index is, and whether everybody in that level is asked at once. A
-- request submitted before this migration, or by the previous release, has neither.
ALTER TABLE public.leave_approval_step ADD COLUMN level_index integer, ADD COLUMN open_together boolean;
--> statement-breakpoint
ALTER TABLE public.leave_cancellation_step ADD COLUMN level_index integer, ADD COLUMN open_together boolean;
--> statement-breakpoint
-- THE OPEN STEPS of a request: whose turn it is. The first pending step, and with it, when its level is asked at once, every
-- other pending step of that level. The caller looks at a request that is itself still pending. The application has the same
-- rule in lib/leave-open-steps.ts; test/leave-approval-together-bf9cab9e-db.test.ts puts the same cases to both.
-- It runs with the caller's own row security and is written so that PostgreSQL folds it into the query that asks.
CREATE FUNCTION app.leave_open_steps(p_request uuid)
RETURNS TABLE(id uuid,step_index integer,level_index integer,open_together boolean,approver_kind text,approver_employment_id uuid,approver_alternates jsonb)
LANGUAGE sql STABLE AS $$
 SELECT s.id,s.step_index,s.level_index,s.open_together,s.approver_kind,s.approver_employment_id,s.approver_alternates FROM (
  SELECT p.*,row_number() OVER first_up AS place,first_value(CASE WHEN p.open_together THEN p.level_index END) OVER first_up AS open_level
   FROM public.leave_approval_step p WHERE p.leave_request_id=p_request AND p.status='pending' WINDOW first_up AS (ORDER BY p.step_index,p.id)) s
  WHERE s.place=1 OR (s.open_together AND s.level_index=s.open_level)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_open_steps(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_open_steps(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The same for a cancellation of approved leave, which has its own copy of the steps.
CREATE FUNCTION app.leave_cancellation_open_steps(p_request uuid)
RETURNS TABLE(id uuid,step_index integer,level_index integer,open_together boolean,approver_kind text,approver_employment_id uuid,approver_alternates jsonb)
LANGUAGE sql STABLE AS $$
 SELECT s.id,s.step_index,s.level_index,s.open_together,s.approver_kind,s.approver_employment_id,s.approver_alternates FROM (
  SELECT p.*,row_number() OVER first_up AS place,first_value(CASE WHEN p.open_together THEN p.level_index END) OVER first_up AS open_level
   FROM public.leave_cancellation_step p WHERE p.cancellation_request_id=p_request AND p.status='pending' WINDOW first_up AS (ORDER BY p.step_index,p.id)) s
  WHERE s.place=1 OR (s.open_together AND s.level_index=s.open_level)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_cancellation_open_steps(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_cancellation_open_steps(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Replaces 10420's body: the open steps instead of the lowest one. Everything else is its text. CREATE OR REPLACE keeps the
-- grants of this and of the next two.
CREATE OR REPLACE FUNCTION app.leave_request_outside_targets(p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();caller record;candidates uuid[];
BEGIN
 SELECT c.* INTO caller FROM app.leave_turn_caller() c;
 IF caller.caller_person IS NULL OR cardinality(caller.caller_own)=0 THEN RETURN; END IF;
 candidates:=ARRAY(
  SELECT s.leave_request_id FROM public.leave_approval_step s
   WHERE s.status='pending' AND s.approver_employment_id=ANY(caller.caller_own) AND s.tenant_id=v_tenant
  UNION
  SELECT s.leave_request_id FROM unnest(caller.caller_named) AS n(entry) JOIN public.leave_approval_step s ON s.approver_alternates @> n.entry
   WHERE s.status='pending' AND s.approver_alternates IS NOT NULL AND s.tenant_id=v_tenant
  UNION
  SELECT q.id FROM unnest(caller.reach_employment) AS r(employment_id) JOIN public.leave_request q ON q.employment_id=r.employment_id
   WHERE q.status='pending' AND q.tenant_id=v_tenant);
 IF p_target IS NOT NULL THEN candidates:=ARRAY(SELECT c.id FROM unnest(candidates) AS c(id) WHERE c.id=p_target); END IF;
 -- The login itself is proved only for the few callers something waits for: archived, blocked or stale grants see nothing.
 IF cardinality(candidates)=0 OR app.principal_snapshot_current() IS NOT TRUE THEN RETURN; END IF;
 RETURN QUERY
 WITH reach AS MATERIALIZED (
  SELECT r.employment_id,array_agg(r.kind) AS kinds FROM unnest(caller.reach_employment,caller.reach_kind) AS r(employment_id,kind) GROUP BY r.employment_id
 ), waiting AS MATERIALIZED (
  SELECT q.id,q.employment_id,subject.company_id,turn.step_id FROM public.leave_request q
   JOIN public.employment subject ON subject.id=q.employment_id AND subject.tenant_id=v_tenant AND subject.voided_at IS NULL
    AND subject.person_id<>caller.caller_person
    AND (subject.import_pending_attempt_id IS NULL OR subject.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   LEFT JOIN reach ON reach.employment_id=q.employment_id
   -- 10920: every open step is looked at. The first that waits for the caller stands for the request, which is returned once.
   CROSS JOIN LATERAL (SELECT count(*)>0 AS any_open,(array_agg(o.id ORDER BY o.step_index,o.id)
      FILTER (WHERE app.leave_step_waits_for(o.approver_kind,o.approver_employment_id,o.approver_alternates,
       caller.caller_own,caller.caller_named,coalesce(reach.kinds,'{}'))))[1] AS step_id FROM app.leave_open_steps(q.id) o) turn
   WHERE q.id=ANY(candidates) AND q.tenant_id=v_tenant AND q.status='pending'
    AND CASE WHEN turn.any_open THEN turn.step_id IS NOT NULL
      -- A plain Direct Superior level writes no step: the request waits for the administrative manager.
      ELSE coalesce('direct_manager'=ANY(reach.kinds),false) AND NOT EXISTS(SELECT 1 FROM public.leave_approval_step s WHERE s.leave_request_id=q.id) END
 ), administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part WHERE EXISTS(SELECT 1 FROM waiting)
 ), related AS MATERIALIZED (
  SELECT unnest(app.access_visible_employment_ids()) AS id WHERE EXISTS(SELECT 1 FROM waiting)
 )
 SELECT w.id,w.employment_id,w.step_id FROM waiting w CROSS JOIN administered a
  WHERE NOT coalesce((a.part ? 'all') OR (a.part->'ids') ? w.company_id::text,false)
   AND NOT EXISTS(SELECT 1 FROM related r WHERE r.id=w.employment_id);
END;
$$;
--> statement-breakpoint
-- Replaces 10420's body in the same way.
CREATE OR REPLACE FUNCTION app.leave_cancellation_outside_targets(p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();caller record;candidates uuid[];
BEGIN
 SELECT c.* INTO caller FROM app.leave_turn_caller() c;
 IF caller.caller_person IS NULL OR cardinality(caller.caller_own)=0 THEN RETURN; END IF;
 candidates:=ARRAY(
  SELECT s.cancellation_request_id FROM public.leave_cancellation_step s
   WHERE s.status='pending' AND s.approver_employment_id=ANY(caller.caller_own) AND s.tenant_id=v_tenant
  UNION
  SELECT s.cancellation_request_id FROM unnest(caller.caller_named) AS n(entry) JOIN public.leave_cancellation_step s ON s.approver_alternates @> n.entry
   WHERE s.status='pending' AND s.approver_alternates IS NOT NULL AND s.tenant_id=v_tenant
  UNION
  SELECT q.id FROM unnest(caller.reach_employment) AS r(employment_id) JOIN public.leave_cancellation_request q ON q.employment_id=r.employment_id
   WHERE q.status='pending' AND q.tenant_id=v_tenant);
 IF p_target IS NOT NULL THEN candidates:=ARRAY(SELECT c.id FROM unnest(candidates) AS c(id) WHERE c.id=p_target); END IF;
 -- The login itself is proved only for the few callers something waits for: archived, blocked or stale grants see nothing.
 IF cardinality(candidates)=0 OR app.principal_snapshot_current() IS NOT TRUE THEN RETURN; END IF;
 RETURN QUERY
 WITH reach AS MATERIALIZED (
  SELECT r.employment_id,array_agg(r.kind) AS kinds FROM unnest(caller.reach_employment,caller.reach_kind) AS r(employment_id,kind) GROUP BY r.employment_id
 ), waiting AS MATERIALIZED (
  SELECT q.id,q.employment_id,subject.company_id,turn.step_id FROM public.leave_cancellation_request q
   JOIN public.employment subject ON subject.id=q.employment_id AND subject.tenant_id=v_tenant AND subject.voided_at IS NULL
    AND subject.person_id<>caller.caller_person
    AND (subject.import_pending_attempt_id IS NULL OR subject.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   LEFT JOIN reach ON reach.employment_id=q.employment_id
   -- 10920: every open step is looked at. The first that waits for the caller stands for the request, which is returned once.
   CROSS JOIN LATERAL (SELECT count(*)>0 AS any_open,(array_agg(o.id ORDER BY o.step_index,o.id)
      FILTER (WHERE app.leave_step_waits_for(o.approver_kind,o.approver_employment_id,o.approver_alternates,
       caller.caller_own,caller.caller_named,coalesce(reach.kinds,'{}'))))[1] AS step_id FROM app.leave_cancellation_open_steps(q.id) o) turn
   WHERE q.id=ANY(candidates) AND q.tenant_id=v_tenant AND q.status='pending'
    AND CASE WHEN turn.any_open THEN turn.step_id IS NOT NULL
      -- A plain Direct Superior level writes no step: the request waits for the administrative manager.
      ELSE coalesce('direct_manager'=ANY(reach.kinds),false) AND NOT EXISTS(SELECT 1 FROM public.leave_cancellation_step s WHERE s.cancellation_request_id=q.id) END
 ), administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part WHERE EXISTS(SELECT 1 FROM waiting)
 ), related AS MATERIALIZED (
  SELECT unnest(app.access_visible_employment_ids()) AS id WHERE EXISTS(SELECT 1 FROM waiting)
 )
 SELECT w.id,w.employment_id,w.step_id FROM waiting w CROSS JOIN administered a
  WHERE NOT coalesce((a.part ? 'all') OR (a.part->'ids') ? w.company_id::text,false)
   AND NOT EXISTS(SELECT 1 FROM related r WHERE r.id=w.employment_id);
END;
$$;
--> statement-breakpoint
-- Replaces 10830's body in the same way.
CREATE OR REPLACE FUNCTION app.leave_stand_in_targets(p_task text,p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid,is_report boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();v_person uuid;v_lines uuid[];v_subject uuid;
BEGIN
 IF p_task IS NULL OR p_task NOT IN ('leave.application','leave.cancellation') THEN RAISE EXCEPTION 'Unknown leave decision' USING ERRCODE='22023'; END IF;
 -- An AI agent working under a person's login is not that person's turn (10420).
 IF v_tenant IS NULL OR app.current_user_id() IS NULL OR app.ai_agent_acting_present() THEN RETURN; END IF;
 SELECT u.person_id INTO v_person FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=v_tenant AND u.archived_at IS NULL;
 IF v_person IS NULL THEN RETURN; END IF;
 v_lines:=ARRAY(SELECT d.id FROM public.employment me JOIN public.reporting_line d ON d.manager_employment_id=me.id AND d.tenant_id=me.tenant_id
  WHERE me.person_id=v_person AND me.tenant_id=v_tenant AND d.line_type::text='delegate' AND d.superseded_at IS NULL
   AND d.valid_from<=current_date AND (d.valid_to IS NULL OR d.valid_to>current_date));
 IF cardinality(v_lines)=0 THEN RETURN; END IF;
 IF p_target IS NOT NULL THEN
  IF p_task='leave.application' THEN SELECT q.employment_id INTO v_subject FROM public.leave_request q WHERE q.id=p_target AND q.tenant_id=v_tenant AND q.status='pending';
  ELSE SELECT q.employment_id INTO v_subject FROM public.leave_cancellation_request q WHERE q.id=p_target AND q.tenant_id=v_tenant AND q.status='pending'; END IF;
  IF v_subject IS NULL THEN RETURN; END IF;
 END IF;
 RETURN QUERY
 WITH cover AS MATERIALIZED (
  SELECT d.id AS line_id,d.subordinate_employment_id AS covered,e.person_id AS covered_person
   FROM public.reporting_line d JOIN public.employment e ON e.id=d.subordinate_employment_id AND e.tenant_id=v_tenant WHERE d.id=ANY(v_lines)
 ), answers AS MATERIALIZED (
  -- Whom each covered person answers for, and how. middles: the superiors between them and the employee, if any.
  SELECT c.line_id,low.subordinate_employment_id AS subject,'direct_manager'::text AS kind,NULL::uuid[] AS middles
   FROM cover c JOIN public.reporting_line low ON low.manager_employment_id=c.covered
   WHERE (v_subject IS NULL OR low.subordinate_employment_id=v_subject) AND low.tenant_id=v_tenant AND low.line_type::text='administrative' AND low.superseded_at IS NULL
    AND low.valid_from<=current_date AND (low.valid_to IS NULL OR low.valid_to>current_date)
  UNION
  SELECT c.line_id,up.employment_id,(app.leave_superior_kinds())[up.depth],up.between_employment_ids
   FROM app.leave_superior_reach(ARRAY(SELECT held.covered FROM cover held),v_subject) up JOIN cover c ON c.covered=up.superior_employment_id
  UNION
  SELECT c.line_id,a.employment_id,'department_head',NULL
   FROM cover c JOIN public.department unit ON unit.head_employment_id=c.covered AND unit.tenant_id=v_tenant
   JOIN public.assignment a ON a.department_id=unit.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL
   WHERE (v_subject IS NULL OR a.employment_id=v_subject)
    AND NOT EXISTS(SELECT 1 FROM public.assignment other LEFT JOIN public.department place ON place.id=other.department_id
     WHERE other.employment_id=a.employment_id AND other.valid_to IS NULL AND other.superseded_at IS NULL
      AND place.head_employment_id IS DISTINCT FROM c.covered)
  UNION
  SELECT c.line_id,a.employment_id,'business_unit_head',NULL
   FROM cover c JOIN public.business_unit bu ON bu.head_employment_id=c.covered AND bu.tenant_id=v_tenant
   JOIN public.department unit ON unit.business_unit_id=bu.id AND unit.tenant_id=v_tenant
   JOIN public.assignment a ON a.department_id=unit.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL
   WHERE (v_subject IS NULL OR a.employment_id=v_subject)
    AND NOT EXISTS(SELECT 1 FROM public.assignment other LEFT JOIN public.department place ON place.id=other.department_id
     LEFT JOIN public.business_unit above ON above.id=place.business_unit_id
     WHERE other.employment_id=a.employment_id AND other.valid_to IS NULL AND other.superseded_at IS NULL
      AND above.head_employment_id IS DISTINCT FROM c.covered)
 ), asked AS MATERIALIZED (
  -- One row for each person a cover must reach where something waits: the employee, and every superior between. Everything is
  -- read by key, so the cost follows the people concerned. `units` is everything the cover rule reads of a person beside
  -- their company. Never the caller, never the person covered (a head is their own unit's head, and chose this stand-in),
  -- not even through a second employment as the superior between (10420).
  SELECT r.line_id,r.kind,r.subject,r.middles,w.id,e.company_id,
    coalesce(e.person_id<>v_person AND e.person_id<>c.covered_person AND (w.id<>r.subject OR (e.voided_at IS NULL
     AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids())))),false) AS fit,
    (SELECT string_agg(DISTINCT row(a.department_id,coalesce(a.business_unit_id,place.business_unit_id))::text,';')
     FROM public.assignment a LEFT JOIN public.department place ON place.id=a.department_id AND place.tenant_id=a.tenant_id
     WHERE a.employment_id=w.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL) AS units
   FROM answers r JOIN cover c ON c.line_id=r.line_id
   CROSS JOIN LATERAL (SELECT r.subject AS id UNION ALL SELECT unnest(r.middles)) w
   LEFT JOIN public.employment e ON e.id=w.id AND e.tenant_id=v_tenant
   WHERE (p_task='leave.application' AND EXISTS(SELECT 1 FROM public.leave_request q
      WHERE q.employment_id=r.subject AND q.tenant_id=v_tenant AND q.status='pending' AND (p_target IS NULL OR q.id=p_target)))
    OR (p_task='leave.cancellation' AND EXISTS(SELECT 1 FROM public.leave_cancellation_request q
      WHERE q.employment_id=r.subject AND q.tenant_id=v_tenant AND q.status='pending' AND (p_target IS NULL OR q.id=p_target)))
 ), judged AS MATERIALIZED (
  -- The cover rule, asked for one person of each company and set of units: the others get the same answer. The rule refuses
  -- the caller's own person, who therefore never stands for a group. No join, so a large unit costs a sort.
  SELECT x.line_id,x.kind,x.subject,x.middles,x.fit AND coalesce(bool_or(x.answer) OVER (PARTITION BY x.line_id,x.company_id,x.units),false) AS yes FROM (
   SELECT g.*,CASE WHEN g.fit AND row_number() OVER (PARTITION BY g.line_id,g.company_id,g.units ORDER BY g.fit DESC)=1
     THEN app.delegation_line_covers(g.line_id,g.id,'leave',p_task) END AS answer FROM asked g) x
 ), reach AS MATERIALIZED (
  -- One cover must give both the relationship and the reach, to the employee and to every superior between.
  SELECT ok.subject,array_agg(DISTINCT ok.kind) AS kinds FROM (
   SELECT j.line_id,j.kind,j.subject,j.middles FROM judged j GROUP BY j.line_id,j.kind,j.subject,j.middles HAVING bool_and(j.yes)) ok GROUP BY ok.subject
 ), waiting AS MATERIALIZED (
  SELECT q.id,reach.subject AS employment_id,e.company_id,turn.step_id,'direct_manager'=ANY(reach.kinds) AS report
   FROM reach JOIN public.employment e ON e.id=reach.subject
   CROSS JOIN LATERAL (
    SELECT r.id FROM public.leave_request r WHERE p_task='leave.application' AND r.employment_id=reach.subject
     AND r.tenant_id=v_tenant AND r.status='pending' AND (p_target IS NULL OR r.id=p_target)
    UNION ALL
    SELECT r.id FROM public.leave_cancellation_request r WHERE p_task='leave.cancellation' AND r.employment_id=reach.subject
     AND r.tenant_id=v_tenant AND r.status='pending' AND (p_target IS NULL OR r.id=p_target)) q
   -- 10920: every open step is looked at. The first that waits for somebody covered stands for the request, returned once.
   CROSS JOIN LATERAL (SELECT count(*)>0 AS any_open,(array_agg(o.id ORDER BY o.step_index,o.id)
      FILTER (WHERE app.leave_step_waits_for(o.approver_kind,NULL,o.approver_alternates,'{}'::uuid[],'{}'::jsonb[],reach.kinds)))[1] AS step_id FROM (
     SELECT a.id,a.step_index,a.approver_kind,a.approver_alternates FROM app.leave_open_steps(q.id) a WHERE p_task='leave.application'
     UNION ALL
     SELECT c.id,c.step_index,c.approver_kind,c.approver_alternates FROM app.leave_cancellation_open_steps(q.id) c WHERE p_task='leave.cancellation') o) turn
   WHERE CASE WHEN turn.any_open THEN turn.step_id IS NOT NULL
     -- One with no step at all waits for the Direct Superior; one whose steps are all decided waits for nobody.
     ELSE 'direct_manager'=ANY(reach.kinds)
      AND NOT EXISTS(SELECT 1 FROM public.leave_approval_step s WHERE p_task='leave.application' AND s.leave_request_id=q.id)
      AND NOT EXISTS(SELECT 1 FROM public.leave_cancellation_step s WHERE p_task='leave.cancellation' AND s.cancellation_request_id=q.id) END
 ), proved AS MATERIALIZED (
  -- The login itself is proved only for the few callers something waits for: archived, blocked or stale grants see nothing.
  SELECT app.principal_snapshot_current() AS yes WHERE EXISTS(SELECT 1 FROM waiting)
 ), administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part WHERE EXISTS(SELECT 1 FROM waiting)
 ), related AS MATERIALIZED (
  SELECT unnest(app.access_visible_employment_ids()) AS id WHERE EXISTS(SELECT 1 FROM waiting)
 )
 SELECT w.id,w.employment_id,w.step_id,w.report FROM waiting w CROSS JOIN proved p CROSS JOIN administered a
  WHERE p.yes AND NOT coalesce((a.part ? 'all') OR (a.part->'ids') ? w.company_id::text,false)
   AND NOT EXISTS(SELECT 1 FROM related r WHERE r.id=w.employment_id);
END;
$$;
--> statement-breakpoint
-- Replaces 10830's function: two more fields, so that the employee's own page shows a level that is asked at once as one
-- level. A returned column cannot be added in place, so this and the next two are dropped and created again here with the
-- same rule, order, limit and grants. The previous release names the columns it reads.
DROP FUNCTION app.own_leave_request_approvals(uuid[]);
--> statement-breakpoint
CREATE FUNCTION app.own_leave_request_approvals(p_leave_request_ids uuid[])
  RETURNS TABLE(
    leave_request_id uuid,
    step_index integer,
    approver_kind text,
    approver_name text,
    alternate_names text[],
    status text,
    decided_by_name text,
    decided_at timestamptz,
    level_index integer,
    open_together boolean
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH owned AS (
    SELECT lr.id, lr.employment_id, lr.status::text AS status, lr.decided_by_employment_id, lr.decided_at
    FROM public.leave_request lr
    JOIN public.employment e ON e.id = lr.employment_id AND e.tenant_id = lr.tenant_id
    WHERE lr.id = ANY(p_leave_request_ids)
      AND lr.tenant_id = app.current_tenant_id()
      AND EXISTS (
        SELECT 1 FROM public.app_user u
        WHERE u.id = app.current_user_id() AND u.tenant_id = lr.tenant_id AND u.person_id = e.person_id
      )
  ),
  steps AS (
    SELECT s.id, s.leave_request_id, s.subject_employment_id, s.step_index, s.approver_kind,
           s.approver_employment_id, s.approver_alternates, s.status::text AS status,
           s.decided_by_employment_id, s.decided_at, s.level_index, s.open_together, o.status AS request_status
    FROM public.leave_approval_step s
    JOIN owned o ON o.id = s.leave_request_id
    WHERE s.tenant_id = app.current_tenant_id()
  ),
  -- Every approver of a still-pending step: the primary (ord 0) and each any-one alternate (ord 1..n), in the
  -- vocabulary the template stores (a bare kind string, or {kind, employmentId} for a named person).
  approvers AS (
    SELECT st.id AS step_id, 0::bigint AS ord, st.approver_kind AS kind, st.approver_employment_id AS emp_id,
           st.subject_employment_id AS subject
    FROM steps st
    WHERE st.status = 'pending' AND st.request_status = 'pending'
    UNION ALL
    SELECT st.id, a.ord,
           CASE WHEN jsonb_typeof(a.el) = 'string' THEN a.el #>> '{}' ELSE a.el ->> 'kind' END,
           CASE WHEN jsonb_typeof(a.el) = 'object'
                 AND (a.el ->> 'employmentId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN (a.el ->> 'employmentId')::uuid END,
           st.subject_employment_id
    FROM steps st
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(st.approver_alternates) = 'array' THEN st.approver_alternates ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS a(el, ord)
    WHERE st.status = 'pending' AND st.request_status = 'pending'
  ),
  -- 10830: the superiors above level 1 of the employees such a level waits for, walked once.
  superiors AS MATERIALIZED (
    SELECT s.employment_id, s.depth, s.superior_employment_id
    FROM app.leave_superiors(ARRAY(
      SELECT DISTINCT ap.subject FROM approvers ap WHERE array_position(app.leave_superior_kinds(), ap.kind) > 1)) s
  ),
  resolved AS (
    SELECT ap.step_id, ap.ord,
      (SELECT p.full_name
         FROM public.employment ae
         JOIN public.person p ON p.id = ae.person_id AND p.tenant_id = ae.tenant_id
        WHERE ae.tenant_id = app.current_tenant_id()
          AND ae.id = CASE ap.kind
            WHEN 'specific_employee' THEN ap.emp_id
            WHEN 'direct_manager' THEN (
              SELECT rl.manager_employment_id FROM public.reporting_line rl
              WHERE rl.subordinate_employment_id = ap.subject AND rl.line_type = 'administrative'
                AND rl.tenant_id = app.current_tenant_id()
                AND rl.valid_from <= current_date AND (rl.valid_to IS NULL OR rl.valid_to > current_date)
                AND rl.superseded_at IS NULL
              ORDER BY rl.valid_from DESC LIMIT 1)
            WHEN 'department_head' THEN app.subject_head(ap.subject, 'department_head')
            WHEN 'business_unit_head' THEN app.subject_head(ap.subject, 'business_unit_head')
            ELSE (
              SELECT s.superior_employment_id FROM superiors s
              WHERE s.employment_id = ap.subject AND s.depth = array_position(app.leave_superior_kinds(), ap.kind))
          END
        LIMIT 1) AS name
    FROM approvers ap
  )
  -- The request's own row: its final decision, and the direct manager of a pending single-level request.
  SELECT o.id, NULL::integer, NULL::text,
         CASE WHEN o.status = 'pending' AND NOT EXISTS (SELECT 1 FROM steps st WHERE st.leave_request_id = o.id)
           THEN (SELECT p.full_name
                   FROM public.reporting_line rl
                   JOIN public.employment me ON me.id = rl.manager_employment_id AND me.tenant_id = rl.tenant_id
                   JOIN public.person p ON p.id = me.person_id AND p.tenant_id = me.tenant_id
                  WHERE rl.subordinate_employment_id = o.employment_id AND rl.line_type = 'administrative'
                    AND rl.tenant_id = app.current_tenant_id()
                    AND rl.valid_from <= current_date AND (rl.valid_to IS NULL OR rl.valid_to > current_date)
                    AND rl.superseded_at IS NULL
                  ORDER BY rl.valid_from DESC LIMIT 1)
         END,
         NULL::text[],
         o.status,
         (SELECT p.full_name FROM public.employment de JOIN public.person p ON p.id = de.person_id AND p.tenant_id = de.tenant_id
           WHERE de.id = o.decided_by_employment_id AND de.tenant_id = app.current_tenant_id()),
         o.decided_at, NULL::integer, NULL::boolean
  FROM owned o
  UNION ALL
  SELECT st.leave_request_id, st.step_index, st.approver_kind,
         (SELECT r.name FROM resolved r WHERE r.step_id = st.id AND r.ord = 0),
         (SELECT array_agg(r.name ORDER BY r.ord) FROM resolved r WHERE r.step_id = st.id AND r.ord > 0 AND r.name IS NOT NULL),
         st.status,
         (SELECT p.full_name FROM public.employment de JOIN public.person p ON p.id = de.person_id AND p.tenant_id = de.tenant_id
           WHERE de.id = st.decided_by_employment_id AND de.tenant_id = app.current_tenant_id()),
         st.decided_at, st.level_index, st.open_together
  FROM steps st;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.own_leave_request_approvals(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.own_leave_request_approvals(uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- Replaces 10580's function: how many people the open level has and how many of them have approved, for an approver who
-- decides during their own turn. They already read which step it is and how many there are.
DROP FUNCTION app.leave_requests_waiting_outside(uuid,integer);
--> statement-breakpoint
CREATE FUNCTION app.leave_requests_waiting_outside(p_request uuid,p_limit integer)
RETURNS TABLE(id uuid,employment_id uuid,person_id uuid,employee text,employee_code text,company_id uuid,company text,created_at timestamptz,
 leave_type text,leave_type_i18n jsonb,type_code text,start_date date,end_date date,days numeric,duration_type text,half_day_edge text,hours numeric,
 from_time time,to_time time,reason text,employee_remark text,has_document boolean,step_index integer,step_kind text,step_count integer,dates jsonb,
 resubmitted_from text,level_total integer,level_approved integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY SELECT q.id,q.employment_id,e.person_id,p.full_name::text,e.employee_code::text,e.company_id,c.legal_name::text,q.created_at,
   lt.name::text,lt.i18n,lt.code::text,q.start_date,q.end_date,q.days,q.duration_type::text,q.half_day_edge::text,q.hours,
   q.from_time,q.to_time,q.reason::text,q.employee_remark::text,
   EXISTS(SELECT 1 FROM public.leave_request_attachment f WHERE f.leave_request_id=q.id),
   s.step_index,s.approver_kind::text,(SELECT count(*)::integer FROM public.leave_approval_step n WHERE n.leave_request_id=q.id),
   (SELECT jsonb_agg(jsonb_build_object('leaveDate',d.leave_date,'days',d.days::text,'status',d.status) ORDER BY d.leave_date)
    FROM public.leave_request_date d WHERE d.leave_request_id=q.id),
   upper(left(q.resubmitted_from_id::text,8)),level.total,level.approved
  FROM app.leave_request_turn_targets(p_request) t JOIN public.leave_request q ON q.id=t.target_id
  JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  JOIN public.company c ON c.id=e.company_id JOIN public.leave_type lt ON lt.id=q.leave_type_id
  LEFT JOIN public.leave_approval_step s ON s.id=t.step_id
  -- 10920: the level whose people are all asked at once; both NULL for a step that is asked alone.
  LEFT JOIN LATERAL (SELECT count(*)::integer AS total,(count(*) FILTER (WHERE n.status='approved'))::integer AS approved
   FROM public.leave_approval_step n WHERE n.leave_request_id=q.id AND n.open_together AND n.level_index=s.level_index) level ON s.open_together
  ORDER BY q.created_at DESC,q.id LIMIT least(greatest(coalesce(p_limit,200),1),1000);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_requests_waiting_outside(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_requests_waiting_outside(uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- Replaces 10430's function in the same way.
DROP FUNCTION app.leave_cancellations_waiting_outside(uuid,integer);
--> statement-breakpoint
CREATE FUNCTION app.leave_cancellations_waiting_outside(p_request uuid,p_limit integer)
RETURNS TABLE(id uuid,leave_request_id uuid,employment_id uuid,person_id uuid,employee text,employee_code text,company_id uuid,company text,
 created_at timestamptz,leave_type text,leave_type_i18n jsonb,type_code text,original_start date,original_end date,cancel_dates jsonb,
 requested_days numeric,reason text,step_index integer,step_kind text,step_count integer,level_total integer,level_approved integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY SELECT q.id,q.leave_request_id,q.employment_id,e.person_id,p.full_name::text,e.employee_code::text,e.company_id,c.legal_name::text,
   q.created_at,lt.name::text,lt.i18n,lt.code::text,l.start_date,l.end_date,q.cancel_dates,q.requested_days,q.reason::text,
   s.step_index,s.approver_kind::text,(SELECT count(*)::integer FROM public.leave_cancellation_step n WHERE n.cancellation_request_id=q.id),level.total,level.approved
  FROM app.leave_cancellation_turn_targets(p_request) t JOIN public.leave_cancellation_request q ON q.id=t.target_id
  JOIN public.leave_request l ON l.id=q.leave_request_id
  JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  JOIN public.company c ON c.id=e.company_id JOIN public.leave_type lt ON lt.id=l.leave_type_id
  LEFT JOIN public.leave_cancellation_step s ON s.id=t.step_id
  -- 10920: the level whose people are all asked at once; both NULL for a step that is asked alone.
  LEFT JOIN LATERAL (SELECT count(*)::integer AS total,(count(*) FILTER (WHERE n.status='approved'))::integer AS approved
   FROM public.leave_cancellation_step n WHERE n.cancellation_request_id=q.id AND n.open_together AND n.level_index=s.level_index) level ON s.open_together
  ORDER BY q.created_at DESC,q.id LIMIT least(greatest(coalesce(p_limit,200),1),1000);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_cancellations_waiting_outside(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_cancellations_waiting_outside(uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- Replaces 0622's body: the check that a decision taken through the assistant is recorded as it was made. In a level that is
-- asked at once, another person's pending step may have a lower number, and an approved one a higher number. For every other
-- request the check is the same.
CREATE OR REPLACE FUNCTION app.assistant_leave_decision_review_complete(p_id uuid,p_reviewed_digest text,p_event uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r app.assistant_own_leave_review%ROWTYPE;t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();
BEGIN
 PERFORM app._assistant_leave_decision_login();
 SELECT * INTO r FROM app.assistant_own_leave_review WHERE id=p_id AND tenant_id=t AND user_id=u AND action_kind='approvals.leave.decide' FOR UPDATE NOWAIT;
 IF NOT FOUND OR p_event IS NULL THEN RAISE EXCEPTION 'Leave decision review unavailable' USING ERRCODE='42501';END IF;
 PERFORM app._assistant_leave_decision_binding(r.person_id,r.employment_id,r.company_id,r.decision_subject_person_id,r.decision_request_id,r.decision_step_id);
 IF r.state='completed' THEN
  IF r.decision_event_id IS DISTINCT FROM p_event THEN RAISE EXCEPTION 'Leave decision review unavailable' USING ERRCODE='42501';END IF;
 ELSIF r.state='awaiting_confirmation' AND clock_timestamp()<r.expires_at THEN
  IF r.reviewed_digest IS DISTINCT FROM p_reviewed_digest THEN RAISE EXCEPTION 'Leave decision review unavailable' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.leave_request q JOIN public.domain_event d ON d.aggregate_id=q.id AND d.tenant_id=q.tenant_id
   LEFT JOIN public.leave_approval_step z ON z.id=r.decision_step_id AND z.leave_request_id=q.id AND z.tenant_id=q.tenant_id
   WHERE q.id=r.decision_request_id AND q.tenant_id=t AND q.employment_id=r.employment_id AND d.id=p_event
   AND d.aggregate_type='leave-request' AND d.actor_type='user' AND d.actor_id=u AND d.subject_employment_id=q.employment_id
   AND d.event_type IN ('leave-request.approved','leave-request.rejected','leave-request.step.approved')
   AND d.xmin=pg_current_xact_id()::xid AND d.occurred_at=coalesce(z.decided_at,q.decided_at)
   AND (r.decision_step_id IS NULL OR z.xmin=pg_current_xact_id()::xid)
   AND (z.id IS NULL OR z.status=CASE WHEN d.event_type='leave-request.rejected' THEN 'rejected'::public.leave_request_status ELSE 'approved'::public.leave_request_status END)
   AND (d.event_type NOT IN ('leave-request.step.approved','leave-request.rejected') OR z.id IS NULL OR (d.payload->>'step')::integer=z.step_index)
   AND ((d.event_type='leave-request.step.approved' AND q.status='pending' AND EXISTS(SELECT 1 FROM public.leave_approval_step later WHERE later.leave_request_id=q.id AND later.status='pending'
     AND (later.step_index>z.step_index OR (z.open_together AND later.open_together AND later.level_index=z.level_index))))
    OR (d.event_type IN ('leave-request.approved','leave-request.rejected') AND q.xmin=pg_current_xact_id()::xid AND q.status=CASE WHEN d.event_type='leave-request.rejected' THEN 'rejected'::public.leave_request_status ELSE 'approved'::public.leave_request_status END))
   AND (d.event_type<>'leave-request.approved' OR EXISTS(SELECT 1 FROM public.leave_ledger l WHERE l.source_request_id=q.id AND l.tenant_id=t AND l.employment_id=q.employment_id AND l.entry_type='debit' AND l.xmin=pg_current_xact_id()::xid))
   AND (d.event_type<>'leave-request.approved' OR z.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.leave_approval_step later WHERE later.leave_request_id=q.id
    AND (later.status='pending' OR (later.step_index>z.step_index AND (z.open_together AND later.open_together AND later.level_index=z.level_index) IS NOT TRUE))))) THEN RAISE EXCEPTION 'Leave decision review unavailable' USING ERRCODE='42501';END IF;
  -- Intermediate approval deliberately leaves the existing request header untouched. The native
  -- finalizer owns request/ledger/Payroll effects atomically; xmin is NOT canonical provenance alone.
  UPDATE app.assistant_own_leave_review SET state='completed',intent_digest=NULL,reviewed_digest=NULL,decision_event_id=p_event WHERE id=r.id;
  DELETE FROM app.assistant_own_leave_review_content WHERE action_id=r.id;
 ELSE RAISE EXCEPTION 'Leave decision review unavailable' USING ERRCODE='42501';END IF;
 RETURN app._assistant_leave_decision_review_json(r.id);
END $$;
