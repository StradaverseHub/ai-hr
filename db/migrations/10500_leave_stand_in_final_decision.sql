-- Leave: a stand-in gives the final decision on a leave request, and sees and decides the leave cancellations that wait
-- for the person they stand in for.
-- Owner decision 22 December 2026 ("Yes, both"); docs/adr/2026-12-22-leave-stand-in-final-decision.md.
-- PROVISIONAL reservation 10500 @ idx 13900 / when 1795495010500. Needs 10480 (the decision window and its readers).
--
-- THE FAULT. An active stand-in of an employee's Direct Superior may decide their leave (0109, 0818) and reads the
-- request (7280), but not the employee, their balance or their ledger. A middle level needs none of that. The last level
-- does: the balance read as zero ("insufficient balance") and the ledger entry was refused. A cancellation was worse: the
-- stand-in was told about it and could not read it. 0109 left this so because HR was then always the last approver.
--
-- WHAT CHANGES. No row-security policy, no shared visibility function, no table and no index.
--   1. app.leave_stand_in_decides (owner only): whether the caller, as somebody's stand-in, may decide a step of these
--      kinds. It asks the existing authority functions, exactly as core/leave.ts does, and adds no rule of its own.
--   2. app.leave_stand_in_targets (owner only): the requests, or cancellations, whose LOWEST pending step the caller
--      decides that way, although they cannot see the employee. The employees are those whose leave requests the caller
--      already reads as a stand-in (app.delegated_decision_employment_ids, 7280), so nobody new comes into view.
--   3. app.open_leave_stand_in_decision opens the one-time window of 10480 for one such request.
--   4. The two cancellation readers of 10480 also return what waits for a stand-in, once, with the same reduced fields.
--      A stand-in who is also the approver named on the step keeps their own turn (10480).
-- An application is not added to any list: a stand-in's own list already holds it.
--
-- NOT COVERED: the stand-in of a department head, a business unit head or a manager's manager, when they do not also cover
-- the employee's Direct Superior. They cannot read the request today, and showing it to them would be new access nobody has
-- approved.
--
-- READ COST (ADR 0181, docs/SCALE-AND-RELEASE-RULES.md). Somebody who stands in for nobody costs the one set read that
-- every leave read already makes. Otherwise the work is bounded by the cancellations waiting in the teams they cover.
-- test/leave-stand-in-timing.test.ts holds the figures.
--
-- Applies as the restricted owner. Additive except for two guarded function bodies (10480), so the previous release keeps
-- working on this schema. Rollback: restore those two bodies, then drop the four new functions.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_waiting_outside(text)'::regprocedure) IS DISTINCT FROM 'a9cee78986cf3f98c50774247fad32f9' THEN
  RAISE EXCEPTION 'app.leave_waiting_outside is not the 10480 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_cancellations_waiting_outside(uuid,integer)'::regprocedure) IS DISTINCT FROM 'f0d72d09706fa39de65503876245c32c' THEN
  RAISE EXCEPTION 'app.leave_cancellations_waiting_outside is not the 10480 body' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
-- The step's own kind and its alternates' kinds, each asked as core/leave.ts asks it (assertCanDecideAsApprover):
--   direct_manager: a stand-in of the employee's Direct Superior (p_direct, which the caller below has asked already);
--   manager_manager: a stand-in of that superior's own Direct Superior (never the superior themself);
--   department_head / business_unit_head: a stand-in of the head of the employee's unit (0286).
-- The authority functions check the period, the cover's module, task and company, and both people's employments. A
-- Selected Employee, Payroll and HR have no stand-in. An alternate is a kind or {kind, employmentId}, as 10480 reads it.
CREATE FUNCTION app.leave_stand_in_decides(p_subject uuid,p_kind text,p_alternates jsonb,p_task text,p_direct boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM (
   SELECT p_kind AS kind
   UNION
   SELECT CASE jsonb_typeof(a.entry) WHEN 'string' THEN a.entry#>>'{}' WHEN 'object' THEN a.entry->>'kind' END
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_alternates)='array' THEN p_alternates ELSE '[]'::jsonb END) AS a(entry)
  ) k
  WHERE CASE k.kind
   WHEN 'direct_manager' THEN p_direct
   WHEN 'manager_manager' THEN EXISTS(SELECT 1 FROM public.reporting_line line
     WHERE line.subordinate_employment_id=p_subject AND line.tenant_id=app.current_tenant_id() AND line.line_type::text='administrative'
      AND line.superseded_at IS NULL AND line.valid_from<=current_date AND (line.valid_to IS NULL OR line.valid_to>current_date)
      AND app.can_decide_via_delegation(line.manager_employment_id,'leave',p_task))
   WHEN 'department_head' THEN app.can_decide_via_delegation_from(app.subject_head(p_subject,'department_head'),p_subject,'leave',p_task)
   WHEN 'business_unit_head' THEN app.can_decide_via_delegation_from(app.subject_head(p_subject,'business_unit_head'),p_subject,'leave',p_task)
   ELSE false END)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_stand_in_decides(uuid,text,jsonb,text,boolean) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- What waits for the caller as somebody's stand-in, among the employees they cannot see (p_target narrows to one; NULL
-- means all). Owner only.
CREATE FUNCTION app.leave_stand_in_targets(p_task text,p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();v_person uuid;v_covered uuid[];v_direct uuid[];candidates uuid[];
BEGIN
 -- An AI agent working under a person's login is not that person's turn (10480).
 IF v_tenant IS NULL OR app.current_user_id() IS NULL OR app.ai_agent_acting_present() THEN RETURN; END IF;
 v_covered:=app.delegated_decision_employment_ids();
 IF cardinality(v_covered)=0 THEN RETURN; END IF;
 IF p_task='leave.application' THEN
  candidates:=ARRAY(SELECT q.id FROM public.leave_request q WHERE q.employment_id=ANY(v_covered) AND q.status='pending' AND q.tenant_id=v_tenant
   AND (p_target IS NULL OR q.id=p_target));
 ELSIF p_task='leave.cancellation' THEN
  candidates:=ARRAY(SELECT q.id FROM public.leave_cancellation_request q WHERE q.employment_id=ANY(v_covered) AND q.status='pending' AND q.tenant_id=v_tenant
   AND (p_target IS NULL OR q.id=p_target));
 ELSE
  RAISE EXCEPTION 'Unknown leave decision' USING ERRCODE='22023';
 END IF;
 -- The login itself is proved only when something may wait: archived, blocked or stale grants see nothing.
 IF cardinality(candidates)=0 OR app.principal_snapshot_current() IS NOT TRUE THEN RETURN; END IF;
 SELECT u.person_id INTO v_person FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=v_tenant AND u.archived_at IS NULL;
 IF v_person IS NULL THEN RETURN; END IF;
 -- For a list, whose Direct Superior's stand-in the caller is, asked once for all of them (0818, the same rule as
 -- app.can_decide_via_delegation); asked per request it was the whole cost of this function.
 IF p_target IS NULL THEN v_direct:=app.delegated_subject_ids('leave',p_task); END IF;
 RETURN QUERY
 WITH pending AS MATERIALIZED (
  SELECT q.id,q.employment_id,s.id AS step_id,s.approver_kind,s.approver_alternates,
    EXISTS(SELECT 1 FROM public.leave_approval_step n WHERE n.leave_request_id=q.id) AS has_steps
   FROM public.leave_request q
   LEFT JOIN LATERAL (SELECT w.id,w.approver_kind,w.approver_alternates FROM public.leave_approval_step w
    WHERE w.leave_request_id=q.id AND w.status='pending' ORDER BY w.step_index,w.id LIMIT 1) s ON true
   WHERE p_task='leave.application' AND q.id=ANY(candidates)
  UNION ALL
  SELECT q.id,q.employment_id,s.id,s.approver_kind,s.approver_alternates,
    EXISTS(SELECT 1 FROM public.leave_cancellation_step n WHERE n.cancellation_request_id=q.id)
   FROM public.leave_cancellation_request q
   LEFT JOIN LATERAL (SELECT w.id,w.approver_kind,w.approver_alternates FROM public.leave_cancellation_step w
    WHERE w.cancellation_request_id=q.id AND w.status='pending' ORDER BY w.step_index,w.id LIMIT 1) s ON true
   WHERE p_task='leave.cancellation' AND q.id=ANY(candidates)
 ), administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part
 ), related AS MATERIALIZED (
  SELECT unnest(app.access_visible_employment_ids()) AS id
 ), unseen AS MATERIALIZED (
  SELECT w.id,w.employment_id,w.step_id,w.approver_kind,w.approver_alternates FROM pending w
   JOIN public.employment subject ON subject.id=w.employment_id AND subject.tenant_id=v_tenant AND subject.voided_at IS NULL
    AND subject.person_id<>v_person
    AND (subject.import_pending_attempt_id IS NULL OR subject.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   CROSS JOIN administered a
   -- A request whose steps are all decided waits for nobody; one with no step at all waits for the Direct Superior.
   WHERE (w.step_id IS NOT NULL OR NOT w.has_steps)
    AND NOT coalesce((a.part ? 'all') OR (a.part->'ids') ? subject.company_id::text,false)
    AND NOT EXISTS(SELECT 1 FROM related r WHERE r.id=w.employment_id)
 )
 SELECT u.id,u.employment_id,u.step_id FROM unseen u
  WHERE app.leave_stand_in_decides(u.employment_id,coalesce(u.approver_kind,'direct_manager'),u.approver_alternates,p_task,
   CASE WHEN p_target IS NULL THEN u.employment_id=ANY(v_direct) ELSE app.can_decide_via_delegation(u.employment_id,'leave',p_task) END);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_stand_in_targets(text,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The cancellations the two readers below return: the caller's own turns first, then those they decide as a stand-in.
CREATE FUNCTION app.leave_cancellation_turn_targets(p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH own AS MATERIALIZED (SELECT o.target_id,o.employment_id,o.step_id FROM app.leave_cancellation_outside_targets(p_target) o)
 SELECT o.target_id,o.employment_id,o.step_id FROM own o
 UNION ALL
 SELECT s.target_id,s.employment_id,s.step_id FROM app.leave_stand_in_targets('leave.cancellation',p_target) s
  WHERE NOT EXISTS(SELECT 1 FROM own o WHERE o.target_id=s.target_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_cancellation_turn_targets(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Replaces 10480: the cancellation arm reads app.leave_cancellation_turn_targets. CREATE OR REPLACE keeps the grants.
CREATE OR REPLACE FUNCTION app.leave_waiting_outside(p_task text)
RETURNS TABLE(id uuid,employment_id uuid,person_id uuid,employee text,company_id uuid,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 IF p_task='leave.application' THEN
  RETURN QUERY SELECT q.id,q.employment_id,e.person_id,p.full_name::text,e.company_id,q.created_at
   FROM app.leave_request_outside_targets(NULL) t JOIN public.leave_request q ON q.id=t.target_id
   JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id;
 ELSIF p_task='leave.cancellation' THEN
  RETURN QUERY SELECT q.id,q.employment_id,e.person_id,p.full_name::text,e.company_id,q.created_at
   FROM app.leave_cancellation_turn_targets(NULL) t JOIN public.leave_cancellation_request q ON q.id=t.target_id
   JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id;
 ELSE
  RAISE EXCEPTION 'Unknown leave decision' USING ERRCODE='22023';
 END IF;
END;
$$;
--> statement-breakpoint
-- Replaces 10480 in the same way; its fields, order and limit are unchanged.
CREATE OR REPLACE FUNCTION app.leave_cancellations_waiting_outside(p_request uuid,p_limit integer)
RETURNS TABLE(id uuid,leave_request_id uuid,employment_id uuid,person_id uuid,employee text,employee_code text,company_id uuid,company text,
 created_at timestamptz,leave_type text,leave_type_i18n jsonb,type_code text,original_start date,original_end date,cancel_dates jsonb,
 requested_days numeric,reason text,step_index integer,step_kind text,step_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY SELECT q.id,q.leave_request_id,q.employment_id,e.person_id,p.full_name::text,e.employee_code::text,e.company_id,c.legal_name::text,
   q.created_at,lt.name::text,lt.i18n,lt.code::text,l.start_date,l.end_date,q.cancel_dates,q.requested_days,q.reason::text,
   s.step_index,s.approver_kind::text,(SELECT count(*)::integer FROM public.leave_cancellation_step n WHERE n.cancellation_request_id=q.id)
  FROM app.leave_cancellation_turn_targets(p_request) t JOIN public.leave_cancellation_request q ON q.id=t.target_id
  JOIN public.leave_request l ON l.id=q.leave_request_id
  JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  JOIN public.company c ON c.id=e.company_id JOIN public.leave_type lt ON lt.id=l.leave_type_id
  LEFT JOIN public.leave_cancellation_step s ON s.id=t.step_id
  ORDER BY q.created_at DESC,q.id LIMIT least(greatest(coalesce(p_limit,200),1),1000);
END;
$$;
--> statement-breakpoint
-- Opens the window of 10480 for a request the caller decides as a stand-in. false (nothing opened) otherwise, whatever the
-- reason. One window per transaction: asked after app.open_leave_decision, it opens nothing when that one did.
-- app.close_leave_decision ends either.
CREATE FUNCTION app.open_leave_stand_in_decision(p_task text,p_target uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_subject uuid;
BEGIN
 IF p_target IS NULL OR coalesce(current_setting('app.attendance_final_window',true),'')<>'' THEN RETURN false; END IF;
 SELECT t.employment_id INTO v_subject FROM app.leave_stand_in_targets(p_task,p_target) t;
 IF v_subject IS NULL THEN RETURN false; END IF;
 INSERT INTO app.leave_decision_window(xact,tenant_id,user_id,task,target_id,subject_employment_id)
  VALUES(pg_current_xact_id(),app.current_tenant_id(),app.current_user_id(),p_task,p_target,v_subject) ON CONFLICT (xact) DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Old rows go a few at a time, as in 10480.
 DELETE FROM app.leave_decision_window w WHERE w.xact IN (SELECT d.xact FROM app.leave_decision_window d
  WHERE d.opened_at<now()-interval '1 day' ORDER BY d.opened_at LIMIT 50 FOR UPDATE SKIP LOCKED);
 PERFORM set_config('app.attendance_final_window','leave',true);
 RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.open_leave_stand_in_decision(text,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.open_leave_stand_in_decision(text,uuid) TO ai_hr_app;
