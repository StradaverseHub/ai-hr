-- Leave: a stand-in gives the final decision on a leave request, sees and decides the leave cancellations that wait for the
-- person they stand in for, and does both for a department head, a business unit head or a manager's manager too.
-- Owner decisions 22 December 2026 ("Yes, both"; heads' stand-ins: "Yes, add it");
-- docs/adr/2026-12-22-leave-stand-in-final-decision.md.
-- Reservation 10430 @ idx 13830 / when 1795495010430, given by the release coordinator. Needs 10420 (the decision window and its readers).
--
-- THE FAULT. An active stand-in of an employee's Direct Superior may decide their leave (0109, 0818) and reads the
-- request (7280), but not the employee, their balance or their ledger. A middle level needs none of that. The last level
-- does: the balance read as zero ("insufficient balance") and the ledger entry was refused. A cancellation was worse: the
-- stand-in was told about it and could not read it. The stand-in of a head or of a manager's manager had the authority
-- (0286) and could read nothing at all, so HR cleared the step.
--
-- WHAT CHANGES. No row-security policy, no shared visibility function, no table and no index.
--   1. app.leave_stand_in_targets (owner only): the requests, or cancellations, whose LOWEST pending step waits for somebody
--      the caller stands in for, and whose employee the caller cannot see. Whom a cover reaches is asked of the existing
--      rule (app.delegation_line_covers, 0818): period, module, task, company and unit, both employments and the login.
--   2. app.leave_request_turn_targets and app.leave_cancellation_turn_targets (owner only): the caller's own turns (10420)
--      and those they decide as a stand-in, each once. A request the caller reads already (7280) is not repeated.
--   3. The three readers of 10420 read those, with the same reduced fields.
--   4. app.open_leave_stand_in_decision opens the one-time window of 10420 for one such request.
--
-- READ COST (ADR 0181, docs/SCALE-AND-RELEASE-RULES.md). Somebody who stands in for nobody costs one short lookup of their
-- own delegation lines. Otherwise the cover is asked once for each company and unit of the people concerned, never once per
-- person or request. test/leave-stand-in-timing.test.ts holds the figures.
--
-- Applies as the restricted owner. Additive except for three guarded function bodies (10420), so the previous release keeps
-- working on this schema. Rollback: restore those three bodies, then drop the four new functions.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_waiting_outside(text)'::regprocedure) IS DISTINCT FROM 'a9cee78986cf3f98c50774247fad32f9' THEN
  RAISE EXCEPTION 'app.leave_waiting_outside is not the 10420 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_requests_waiting_outside(uuid,integer)'::regprocedure) IS DISTINCT FROM '711c46787baa547435bd8895e6d385e9' THEN
  RAISE EXCEPTION 'app.leave_requests_waiting_outside is not the 10420 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_cancellations_waiting_outside(uuid,integer)'::regprocedure) IS DISTINCT FROM 'f0d72d09706fa39de65503876245c32c' THEN
  RAISE EXCEPTION 'app.leave_cancellations_waiting_outside is not the 10420 body' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
-- What waits for the caller as somebody's stand-in, among the employees they cannot see (p_target narrows to one; NULL
-- means all). A step waits for the person covered as core/leave.ts decides it (assertCanDecideAsApprover), its alternates
-- included, and only where the answer is certain:
--   direct_manager: they are the employee's Direct Superior; also for a request without steps;
--   manager_manager: they are that superior's own Direct Superior (another person), and the cover reaches the superior AND
--     the employee;
--   department_head / business_unit_head: they head the unit of EVERY current assignment of the employee (as in 10420).
-- A Selected Employee, Payroll and HR have no stand-in, and a cover never reaches the leave of the person it covers.
-- is_report: the caller covers the employee's Direct Superior here, so they read the employee's leave requests already
-- (7280) and find them in their ordinary list, whichever level waits. Owner only.
CREATE FUNCTION app.leave_stand_in_targets(p_task text,p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid,is_report boolean)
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
  -- Whom each covered person answers for, and how. middle: the superior between a manager's manager and the employee.
  SELECT c.line_id,low.subordinate_employment_id AS subject,'direct_manager'::text AS kind,NULL::uuid AS middle
   FROM cover c JOIN public.reporting_line low ON low.manager_employment_id=c.covered
   WHERE (v_subject IS NULL OR low.subordinate_employment_id=v_subject) AND low.tenant_id=v_tenant AND low.line_type::text='administrative' AND low.superseded_at IS NULL
    AND low.valid_from<=current_date AND (low.valid_to IS NULL OR low.valid_to>current_date)
  UNION
  SELECT c.line_id,low.subordinate_employment_id,'manager_manager',low.manager_employment_id
   FROM cover c JOIN public.reporting_line high ON high.manager_employment_id=c.covered
   JOIN public.reporting_line low ON low.manager_employment_id=high.subordinate_employment_id
   WHERE (v_subject IS NULL OR low.subordinate_employment_id=v_subject) AND high.tenant_id=v_tenant AND high.line_type::text='administrative' AND high.superseded_at IS NULL
    AND high.valid_from<=current_date AND (high.valid_to IS NULL OR high.valid_to>current_date)
    AND low.tenant_id=v_tenant AND low.line_type::text='administrative' AND low.superseded_at IS NULL
    AND low.valid_from<=current_date AND (low.valid_to IS NULL OR low.valid_to>current_date)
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
  -- One row for each person a cover must reach where something waits: the employee, and the superior between. Everything is
  -- read by key, so the cost follows the people concerned. `units` is everything the cover rule reads of a person beside
  -- their company. Never the caller, never the person covered (a head is their own unit's head, and chose this stand-in),
  -- not even through a second employment as the superior between (10420).
  SELECT r.line_id,r.kind,r.subject,r.middle,w.id,e.company_id,
    coalesce(e.person_id<>v_person AND e.person_id<>c.covered_person AND (w.id<>r.subject OR (e.voided_at IS NULL
     AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids())))),false) AS fit,
    (SELECT string_agg(DISTINCT row(a.department_id,coalesce(a.business_unit_id,place.business_unit_id))::text,';')
     FROM public.assignment a LEFT JOIN public.department place ON place.id=a.department_id AND place.tenant_id=a.tenant_id
     WHERE a.employment_id=w.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL) AS units
   FROM answers r JOIN cover c ON c.line_id=r.line_id
   CROSS JOIN LATERAL (SELECT r.subject AS id UNION ALL SELECT r.middle WHERE r.middle IS NOT NULL) w
   LEFT JOIN public.employment e ON e.id=w.id AND e.tenant_id=v_tenant
   WHERE (p_task='leave.application' AND EXISTS(SELECT 1 FROM public.leave_request q
      WHERE q.employment_id=r.subject AND q.tenant_id=v_tenant AND q.status='pending' AND (p_target IS NULL OR q.id=p_target)))
    OR (p_task='leave.cancellation' AND EXISTS(SELECT 1 FROM public.leave_cancellation_request q
      WHERE q.employment_id=r.subject AND q.tenant_id=v_tenant AND q.status='pending' AND (p_target IS NULL OR q.id=p_target)))
 ), judged AS MATERIALIZED (
  -- The cover rule, asked for one person of each company and set of units: the others get the same answer. The rule refuses
  -- the caller's own person, who therefore never stands for a group. No join, so a large unit costs a sort.
  SELECT x.line_id,x.kind,x.subject,x.middle,x.fit AND coalesce(bool_or(x.answer) OVER (PARTITION BY x.line_id,x.company_id,x.units),false) AS yes FROM (
   SELECT g.*,CASE WHEN g.fit AND row_number() OVER (PARTITION BY g.line_id,g.company_id,g.units ORDER BY g.fit DESC)=1
     THEN app.delegation_line_covers(g.line_id,g.id,'leave',p_task) END AS answer FROM asked g) x
 ), reach AS MATERIALIZED (
  -- One cover must give both the relationship and the reach, to the employee and to the superior between.
  SELECT ok.subject,array_agg(DISTINCT ok.kind) AS kinds FROM (
   SELECT j.line_id,j.kind,j.subject,j.middle FROM judged j GROUP BY j.line_id,j.kind,j.subject,j.middle HAVING bool_and(j.yes)) ok GROUP BY ok.subject
 ), waiting AS MATERIALIZED (
  SELECT q.id,reach.subject AS employment_id,e.company_id,current_step.id AS step_id,'direct_manager'=ANY(reach.kinds) AS report
   FROM reach JOIN public.employment e ON e.id=reach.subject
   CROSS JOIN LATERAL (
    SELECT r.id FROM public.leave_request r WHERE p_task='leave.application' AND r.employment_id=reach.subject
     AND r.tenant_id=v_tenant AND r.status='pending' AND (p_target IS NULL OR r.id=p_target)
    UNION ALL
    SELECT r.id FROM public.leave_cancellation_request r WHERE p_task='leave.cancellation' AND r.employment_id=reach.subject
     AND r.tenant_id=v_tenant AND r.status='pending' AND (p_target IS NULL OR r.id=p_target)) q
   LEFT JOIN LATERAL (
    (SELECT s.id,s.approver_kind,s.approver_alternates FROM public.leave_approval_step s
      WHERE p_task='leave.application' AND s.leave_request_id=q.id AND s.status='pending' ORDER BY s.step_index,s.id LIMIT 1)
    UNION ALL
    (SELECT s.id,s.approver_kind,s.approver_alternates FROM public.leave_cancellation_step s
      WHERE p_task='leave.cancellation' AND s.cancellation_request_id=q.id AND s.status='pending' ORDER BY s.step_index,s.id LIMIT 1)) current_step ON true
   WHERE CASE WHEN current_step.id IS NOT NULL
     THEN app.leave_step_waits_for(current_step.approver_kind,NULL,current_step.approver_alternates,'{}'::uuid[],'{}'::jsonb[],reach.kinds)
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
REVOKE ALL ON FUNCTION app.leave_stand_in_targets(text,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- What the three readers below return: the caller's own turns first, then those they decide as a stand-in. A leave request of
-- somebody whose Direct Superior they cover stays in their ordinary list only.
CREATE FUNCTION app.leave_request_turn_targets(p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH own AS MATERIALIZED (SELECT o.target_id,o.employment_id,o.step_id FROM app.leave_request_outside_targets(p_target) o)
 SELECT o.target_id,o.employment_id,o.step_id FROM own o
 UNION ALL
 SELECT s.target_id,s.employment_id,s.step_id FROM app.leave_stand_in_targets('leave.application',p_target) s
  WHERE NOT s.is_report AND NOT EXISTS(SELECT 1 FROM own o WHERE o.target_id=s.target_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_request_turn_targets(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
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
-- Replaces 10420: both arms read the turn targets above. CREATE OR REPLACE keeps the grants.
CREATE OR REPLACE FUNCTION app.leave_waiting_outside(p_task text)
RETURNS TABLE(id uuid,employment_id uuid,person_id uuid,employee text,company_id uuid,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 IF p_task='leave.application' THEN
  RETURN QUERY SELECT q.id,q.employment_id,e.person_id,p.full_name::text,e.company_id,q.created_at
   FROM app.leave_request_turn_targets(NULL) t JOIN public.leave_request q ON q.id=t.target_id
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
-- Replaces 10420 in the same way; its fields, order and limit are unchanged.
CREATE OR REPLACE FUNCTION app.leave_requests_waiting_outside(p_request uuid,p_limit integer)
RETURNS TABLE(id uuid,employment_id uuid,person_id uuid,employee text,employee_code text,company_id uuid,company text,created_at timestamptz,
 leave_type text,leave_type_i18n jsonb,type_code text,start_date date,end_date date,days numeric,duration_type text,half_day_edge text,hours numeric,
 from_time time,to_time time,reason text,employee_remark text,has_document boolean,step_index integer,step_kind text,step_count integer,dates jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY SELECT q.id,q.employment_id,e.person_id,p.full_name::text,e.employee_code::text,e.company_id,c.legal_name::text,q.created_at,
   lt.name::text,lt.i18n,lt.code::text,q.start_date,q.end_date,q.days,q.duration_type::text,q.half_day_edge::text,q.hours,
   q.from_time,q.to_time,q.reason::text,q.employee_remark::text,
   EXISTS(SELECT 1 FROM public.leave_request_attachment f WHERE f.leave_request_id=q.id),
   s.step_index,s.approver_kind::text,(SELECT count(*)::integer FROM public.leave_approval_step n WHERE n.leave_request_id=q.id),
   (SELECT jsonb_agg(jsonb_build_object('leaveDate',d.leave_date,'days',d.days::text,'status',d.status) ORDER BY d.leave_date)
    FROM public.leave_request_date d WHERE d.leave_request_id=q.id)
  FROM app.leave_request_turn_targets(p_request) t JOIN public.leave_request q ON q.id=t.target_id
  JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  JOIN public.company c ON c.id=e.company_id JOIN public.leave_type lt ON lt.id=q.leave_type_id
  LEFT JOIN public.leave_approval_step s ON s.id=t.step_id
  ORDER BY q.created_at DESC,q.id LIMIT least(greatest(coalesce(p_limit,200),1),1000);
END;
$$;
--> statement-breakpoint
-- Replaces 10420 in the same way; its fields, order and limit are unchanged.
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
-- Opens the window of 10420 for a request the caller decides as a stand-in. false (nothing opened) otherwise, whatever the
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
 -- Old rows go a few at a time, as in 10420.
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
