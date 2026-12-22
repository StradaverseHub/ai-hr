-- Leave: a named approver outside the reporting line may see and decide the ONE request that waits for them.
-- Owner decision 22 December 2026 ("Approve all"); docs/adr/2026-12-22-leave-approver-turn-access.md.
-- Reservation 10420 @ idx 13820 / when 1795495010420, given by the release coordinator.
--
-- THE LIMIT. leave_request, leave_approval_step, leave_request_date, leave_cancellation_request and
-- leave_cancellation_step are readable to the employee, their reporting line, HR and (for some) a stand-in. An approval
-- template can route a step to somebody else: a Selected Employee, the head of the department or business unit, or a
-- superior in another group company. That person passed the decision rule and could not read the row, so HR had to
-- clear the step.
--
-- WHAT CHANGES. No row-security policy, no shared visibility function and no existing screen's query changes.
--   1. app.leave_request_outside_targets / app.leave_cancellation_outside_targets (owner only): the requests whose
--      LOWEST pending step waits for the caller AND whose employee the caller cannot see in the ordinary way. Driven
--      from the caller (the steps that name them, the units they head, their reports in another company), never by
--      testing each pending request. Payroll and HR steps are deliberately not here, and being somebody's stand-in is
--      neither a way in nor a bar: "the ordinary way" is app.visible_employment_ids() (an administrator of the company,
--      or the caller's own relationships). A stand-in reads some leave rows without seeing the employee, which is not
--      enough to give a final decision, so an approver who is also a stand-in still gets their own turn here.
--   2. Three readers for the application role return them, with the approved fields and nothing else: name, Employee ID,
--      company, dates, days, leave type, reason, whether a document is attached, and which step this is. No document,
--      balance, unpaid split, maternity detail, other leave or reject reason.
--   3. app.open_leave_decision opens a one-time window for one such request's employee inside the deciding
--      transaction, so the unchanged decision code (balance, calendar, payroll follow-up, credits) works for this
--      approver exactly as for a manager. app.close_leave_decision ends it. The window is a row in an owner-only table
--      bound to the transaction, the user and the tenant. A session setting alone opens nothing.
--   4. Approval History keeps the caller's own decision, reduced to the employee's name, the leave dates and the
--      outcome.
--
-- THE WINDOW reuses the hook 5143/5144 added for Attendance's final decision: app.can_see_employment and
-- app.visible_employment_ids (through app.access_visible_employment_ids) ask app.attendance_effect_window_employment()
-- only when the setting app.attendance_final_window is not empty. That function now also answers for a leave window.
-- The two visibility functions are untouched: 8040 pins the exact text of the second.
--
-- READ COST (ADR 0181, docs/SCALE-AND-RELEASE-RULES.md). The Home task read asks 1. twice per page for every employee.
-- Someone no step names, who heads nothing and has no report in another company costs a few index probes and no scan.
-- Otherwise the work is bounded by the caller's own steps and units. Ordinary access is two sets read once, and only
-- when something waits: the companies the caller administers (app.employment_admin_maps, 7760, the set form of
-- app.is_admin_for) and the employments they are related to (app.access_visible_employment_ids, 7240). No access
-- function runs per employee.
-- test/leave-outside-approver-timing.test.ts holds the figures.
--
-- Applies as the restricted owner. Additive except for two guarded function bodies (5144, 7290), so the previous
-- release keeps working on this schema. Rollback: restore those two bodies, then drop the new functions and the table.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.attendance_effect_window_employment()'::regprocedure) IS DISTINCT FROM '04cfb605a7d9c47d3b0b1c49c2125aba' THEN
  RAISE EXCEPTION 'app.attendance_effect_window_employment is not the 5144 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.approval_history_events(timestamptz,timestamptz,text[],text,uuid,uuid,boolean,integer)'::regprocedure) IS DISTINCT FROM 'efefd038977a7cc4c9bf59e2ac649b1b' THEN
  RAISE EXCEPTION 'app.approval_history_events is not the 7290 body' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
-- Lookups by approver and by unit head. Small tables are indexed here; a table over 8 MB is indexed by the post-migration
-- step with CREATE INDEX CONCURRENTLY (2103), and the readers give the same answer, more slowly, until then.
SELECT online_migration.index_or_defer('public.leave_approval_step','leave_approval_step_pending_approver_idx',
 $d$ON public.leave_approval_step (approver_employment_id) WHERE status='pending' AND approver_employment_id IS NOT NULL$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.leave_approval_step','leave_approval_step_pending_alternates_idx',
 $d$ON public.leave_approval_step USING gin (approver_alternates jsonb_path_ops) WHERE status='pending' AND approver_alternates IS NOT NULL$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.leave_cancellation_step','leave_cancellation_step_pending_approver_idx',
 $d$ON public.leave_cancellation_step (approver_employment_id) WHERE status='pending' AND approver_employment_id IS NOT NULL$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.leave_cancellation_step','leave_cancellation_step_pending_alternates_idx',
 $d$ON public.leave_cancellation_step USING gin (approver_alternates jsonb_path_ops) WHERE status='pending' AND approver_alternates IS NOT NULL$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.leave_request','leave_request_pending_employment_idx',
 $d$ON public.leave_request (employment_id) WHERE status='pending'$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.leave_cancellation_request','leave_cancellation_request_pending_employment_idx',
 $d$ON public.leave_cancellation_request (employment_id) WHERE status='pending'$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.department','department_head_idx',
 $d$ON public.department (head_employment_id) WHERE head_employment_id IS NOT NULL$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.department','department_business_unit_idx',
 $d$ON public.department (business_unit_id) WHERE business_unit_id IS NOT NULL$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.business_unit','business_unit_head_idx',
 $d$ON public.business_unit (head_employment_id) WHERE head_employment_id IS NOT NULL$d$);
--> statement-breakpoint
-- What a leave step can match about the caller, in one read: their active employments, those employments as a step's
-- alternates store them, and the employees they answer for through a relationship rather than by name:
--   department_head / business_unit_head: every current assignment of the employee is in a unit the caller heads;
--   direct_manager: the caller is the employee's administrative manager and works in ANOTHER company;
--   manager_manager: the caller manages that manager, with a change of company on the way.
-- A superior in the same company already sees the employee through the reporting line, so that line is not read here.
CREATE FUNCTION app.leave_turn_caller(OUT caller_person uuid,OUT caller_own uuid[],OUT caller_named jsonb[],OUT reach_employment uuid[],OUT reach_kind text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_tenant uuid:=app.current_tenant_id();v_today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;v_departments uuid[];v_unit_departments uuid[];
BEGIN
 caller_own:='{}';caller_named:='{}';reach_employment:='{}';reach_kind:='{}';
 -- An AI agent working under a person's login is not that person's turn: these requests are for people to decide.
 IF v_tenant IS NULL OR app.current_user_id() IS NULL OR app.ai_agent_acting_present() THEN RETURN; END IF;
 SELECT u.person_id INTO caller_person FROM public.app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=v_tenant AND u.archived_at IS NULL;
 IF caller_person IS NULL THEN RETURN; END IF;
 caller_own:=ARRAY(SELECT e.id FROM public.employment e
  WHERE e.tenant_id=v_tenant AND e.person_id=caller_person AND e.voided_at IS NULL
   AND (e.terminated_on IS NULL OR e.terminated_on>=v_today)
   AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids())));
 IF cardinality(caller_own)=0 THEN RETURN; END IF;
 caller_named:=ARRAY(SELECT jsonb_build_array(jsonb_build_object('kind','specific_employee','employmentId',o.id::text)) FROM unnest(caller_own) AS o(id));
 v_departments:=ARRAY(SELECT d.id FROM public.department d WHERE d.tenant_id=v_tenant AND d.head_employment_id=ANY(caller_own));
 v_unit_departments:=ARRAY(SELECT d.id FROM public.business_unit b JOIN public.department d ON d.business_unit_id=b.id AND d.tenant_id=b.tenant_id
  WHERE b.tenant_id=v_tenant AND b.head_employment_id=ANY(caller_own));
 SELECT coalesce(array_agg(r.employment_id),'{}'),coalesce(array_agg(r.kind),'{}') INTO reach_employment,reach_kind FROM (
  SELECT a.employment_id,h.kind FROM (VALUES('department_head',v_departments),('business_unit_head',v_unit_departments)) AS h(kind,departments)
   JOIN public.assignment a ON a.department_id=ANY(h.departments) AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL
   WHERE cardinality(h.departments)>0
    AND NOT EXISTS(SELECT 1 FROM public.assignment other WHERE other.employment_id=a.employment_id AND other.valid_to IS NULL
     AND other.superseded_at IS NULL AND (other.department_id=ANY(h.departments)) IS NOT TRUE)
  UNION
  SELECT line.subordinate_employment_id,'direct_manager' FROM public.reporting_line line
   JOIN public.employment me ON me.id=line.manager_employment_id
   JOIN public.employment subject ON subject.id=line.subordinate_employment_id AND subject.tenant_id=v_tenant
   WHERE line.manager_employment_id=ANY(caller_own) AND line.tenant_id=v_tenant AND line.line_type::text='administrative'
    AND line.superseded_at IS NULL AND line.valid_from<=current_date AND (line.valid_to IS NULL OR line.valid_to>current_date)
    AND subject.company_id<>me.company_id
  UNION
  SELECT low.subordinate_employment_id,'manager_manager' FROM public.reporting_line high
   JOIN public.employment me ON me.id=high.manager_employment_id
   JOIN public.employment middle ON middle.id=high.subordinate_employment_id AND middle.tenant_id=v_tenant AND middle.person_id<>caller_person
   JOIN public.reporting_line low ON low.manager_employment_id=middle.id AND low.tenant_id=v_tenant AND low.line_type::text='administrative'
    AND low.superseded_at IS NULL AND low.valid_from<=current_date AND (low.valid_to IS NULL OR low.valid_to>current_date)
   JOIN public.employment subject ON subject.id=low.subordinate_employment_id AND subject.tenant_id=v_tenant
   WHERE high.manager_employment_id=ANY(caller_own) AND high.tenant_id=v_tenant AND high.line_type::text='administrative'
    AND high.superseded_at IS NULL AND high.valid_from<=current_date AND (high.valid_to IS NULL OR high.valid_to>current_date)
    AND (middle.company_id<>me.company_id OR subject.company_id<>middle.company_id)
 ) r;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_turn_caller() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Whether one step waits for the caller described above. A step's alternates are a JSON array of kinds or of
-- {kind, employmentId}; anything else is no alternate, as the decision rule reads them.
CREATE FUNCTION app.leave_step_waits_for(p_kind text,p_approver uuid,p_alternates jsonb,p_own uuid[],p_named jsonb[],p_reach text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(p_kind='specific_employee' AND p_approver=ANY(p_own),false)
  OR coalesce(p_kind=ANY(p_reach),false)
  OR (jsonb_typeof(p_alternates)='array' AND (coalesce(p_alternates @> ANY(p_named),false) OR coalesce(p_alternates ?| p_reach,false)
   OR EXISTS(SELECT 1 FROM unnest(p_reach) AS r(kind) WHERE p_alternates @> jsonb_build_array(jsonb_build_object('kind',r.kind)))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_step_waits_for(text,uuid,jsonb,uuid[],jsonb[],text[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Pending leave requests that wait for the caller and whose employee the caller cannot see in the ordinary way
-- (p_target narrows to one; NULL means all). Owner only.
CREATE FUNCTION app.leave_request_outside_targets(p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid)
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
  SELECT q.id,q.employment_id,subject.company_id,current_step.id AS step_id FROM public.leave_request q
   JOIN public.employment subject ON subject.id=q.employment_id AND subject.tenant_id=v_tenant AND subject.voided_at IS NULL
    AND subject.person_id<>caller.caller_person
    AND (subject.import_pending_attempt_id IS NULL OR subject.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   LEFT JOIN LATERAL (SELECT s.id,s.approver_kind,s.approver_employment_id,s.approver_alternates FROM public.leave_approval_step s
    WHERE s.leave_request_id=q.id AND s.status='pending' ORDER BY s.step_index,s.id LIMIT 1) current_step ON true
   LEFT JOIN reach ON reach.employment_id=q.employment_id
   WHERE q.id=ANY(candidates) AND q.tenant_id=v_tenant AND q.status='pending'
    AND CASE WHEN current_step.id IS NOT NULL
      THEN app.leave_step_waits_for(current_step.approver_kind,current_step.approver_employment_id,current_step.approver_alternates,
       caller.caller_own,caller.caller_named,coalesce(reach.kinds,'{}'))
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
REVOKE ALL ON FUNCTION app.leave_request_outside_targets(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The same for a cancellation of approved leave, which walks its own copy of the approval steps (0471). Owner only.
CREATE FUNCTION app.leave_cancellation_outside_targets(p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid)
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
  SELECT q.id,q.employment_id,subject.company_id,current_step.id AS step_id FROM public.leave_cancellation_request q
   JOIN public.employment subject ON subject.id=q.employment_id AND subject.tenant_id=v_tenant AND subject.voided_at IS NULL
    AND subject.person_id<>caller.caller_person
    AND (subject.import_pending_attempt_id IS NULL OR subject.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   LEFT JOIN LATERAL (SELECT s.id,s.approver_kind,s.approver_employment_id,s.approver_alternates FROM public.leave_cancellation_step s
    WHERE s.cancellation_request_id=q.id AND s.status='pending' ORDER BY s.step_index,s.id LIMIT 1) current_step ON true
   LEFT JOIN reach ON reach.employment_id=q.employment_id
   WHERE q.id=ANY(candidates) AND q.tenant_id=v_tenant AND q.status='pending'
    AND CASE WHEN current_step.id IS NOT NULL
      THEN app.leave_step_waits_for(current_step.approver_kind,current_step.approver_employment_id,current_step.approver_alternates,
       caller.caller_own,caller.caller_named,coalesce(reach.kinds,'{}'))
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
REVOKE ALL ON FUNCTION app.leave_cancellation_outside_targets(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The waiting list itself, for the task owners (Home, bell, phone, Approvals): who and when, nothing about the leave.
CREATE FUNCTION app.leave_waiting_outside(p_task text)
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
   FROM app.leave_cancellation_outside_targets(NULL) t JOIN public.leave_cancellation_request q ON q.id=t.target_id
   JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id;
 ELSE
  RAISE EXCEPTION 'Unknown leave decision' USING ERRCODE='22023';
 END IF;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_waiting_outside(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_waiting_outside(text) TO ai_hr_app;
--> statement-breakpoint
-- One request's (or all the waiting requests') approved fields, newest first. `dates` is the date-by-date list of a
-- request decided per date, without reject reasons; NULL for one decided whole.
CREATE FUNCTION app.leave_requests_waiting_outside(p_request uuid,p_limit integer)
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
  FROM app.leave_request_outside_targets(p_request) t JOIN public.leave_request q ON q.id=t.target_id
  JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  JOIN public.company c ON c.id=e.company_id JOIN public.leave_type lt ON lt.id=q.leave_type_id
  LEFT JOIN public.leave_approval_step s ON s.id=t.step_id
  ORDER BY q.created_at DESC,q.id LIMIT least(greatest(coalesce(p_limit,200),1),1000);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_requests_waiting_outside(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_requests_waiting_outside(uuid,integer) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.leave_cancellations_waiting_outside(p_request uuid,p_limit integer)
RETURNS TABLE(id uuid,leave_request_id uuid,employment_id uuid,person_id uuid,employee text,employee_code text,company_id uuid,company text,
 created_at timestamptz,leave_type text,leave_type_i18n jsonb,type_code text,original_start date,original_end date,cancel_dates jsonb,
 requested_days numeric,reason text,step_index integer,step_kind text,step_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY SELECT q.id,q.leave_request_id,q.employment_id,e.person_id,p.full_name::text,e.employee_code::text,e.company_id,c.legal_name::text,
   q.created_at,lt.name::text,lt.i18n,lt.code::text,l.start_date,l.end_date,q.cancel_dates,q.requested_days,q.reason::text,
   s.step_index,s.approver_kind::text,(SELECT count(*)::integer FROM public.leave_cancellation_step n WHERE n.cancellation_request_id=q.id)
  FROM app.leave_cancellation_outside_targets(p_request) t JOIN public.leave_cancellation_request q ON q.id=t.target_id
  JOIN public.leave_request l ON l.id=q.leave_request_id
  JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  JOIN public.company c ON c.id=e.company_id JOIN public.leave_type lt ON lt.id=l.leave_type_id
  LEFT JOIN public.leave_cancellation_step s ON s.id=t.step_id
  ORDER BY q.created_at DESC,q.id LIMIT least(greatest(coalesce(p_limit,200),1),1000);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_cancellations_waiting_outside(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_cancellations_waiting_outside(uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- The decision window: one row per deciding transaction, written only by the two functions below. opened_at is the
-- transaction's own start time and is compared with it, so a row restored into another cluster can never match.
CREATE TABLE app.leave_decision_window (
 xact xid8 PRIMARY KEY,
 tenant_id uuid NOT NULL,
 user_id uuid NOT NULL,
 task text NOT NULL CHECK(task IN ('leave.application','leave.cancellation')),
 target_id uuid NOT NULL,
 subject_employment_id uuid NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz
);
--> statement-breakpoint
CREATE INDEX leave_decision_window_opened_at ON app.leave_decision_window(opened_at);
--> statement-breakpoint
ALTER TABLE app.leave_decision_window ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.leave_decision_window FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 9520's guard, as on every decision table: an AI agent's acting session never writes a window. app.leave_turn_caller
-- already finds nothing for one, so no row is tried; this holds whatever opens a window later.
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON app.leave_decision_window
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
-- The employee of this transaction's open window, or NULL. Owner only: asked by the two visibility functions' hook.
CREATE FUNCTION app.leave_decision_window_employment() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT w.subject_employment_id FROM app.leave_decision_window w
 WHERE w.xact=pg_current_xact_id_if_assigned() AND w.opened_at=now() AND w.closed_at IS NULL
  AND w.user_id=app.current_user_id() AND w.tenant_id=app.current_tenant_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_decision_window_employment() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Replaces 5144: one new line for 'leave'; Attendance's token check is unchanged. CREATE OR REPLACE keeps the grants
-- (owner only).
CREATE OR REPLACE FUNCTION app.attendance_effect_window_employment() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE raw text:=coalesce(current_setting('app.attendance_final_window',true),''); part text[]; correction uuid; subject uuid;
BEGIN
 IF raw='' THEN RETURN NULL; END IF;
 IF raw='leave' THEN RETURN app.leave_decision_window_employment(); END IF;
 part:=string_to_array(raw,'/');
 IF cardinality(part)<>3 OR part[1] !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR part[2] !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
 correction:=part[1]::uuid; subject:=part[2]::uuid;
 IF part[3] IS DISTINCT FROM app.attendance_final_window_token(correction,subject)
  OR EXISTS(SELECT 1 FROM app.attendance_final_window_spent s WHERE s.xact=pg_current_xact_id_if_assigned()) THEN RETURN NULL; END IF;
 RETURN subject;
END $$;
--> statement-breakpoint
-- Opens the window when, and only when, this request waits for the caller outside ordinary access. false (nothing
-- opened) otherwise, whatever the reason, so a wrong id and a request that is not the caller's turn answer alike.
-- The decision code then takes its row locks and re-checks whose turn it is, exactly as for every approver.
CREATE FUNCTION app.open_leave_decision(p_task text,p_target uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_subject uuid;
BEGIN
 IF p_target IS NULL OR coalesce(current_setting('app.attendance_final_window',true),'')<>'' THEN RETURN false; END IF;
 IF p_task='leave.application' THEN SELECT t.employment_id INTO v_subject FROM app.leave_request_outside_targets(p_target) t;
 ELSIF p_task='leave.cancellation' THEN SELECT t.employment_id INTO v_subject FROM app.leave_cancellation_outside_targets(p_target) t;
 ELSE RAISE EXCEPTION 'Unknown leave decision' USING ERRCODE='22023'; END IF;
 IF v_subject IS NULL THEN RETURN false; END IF;
 -- Old rows go a few at a time, skipping any another decision is removing, so approvers never wait for each other here.
 DELETE FROM app.leave_decision_window w WHERE w.xact IN (SELECT d.xact FROM app.leave_decision_window d
  WHERE d.opened_at<now()-interval '1 day' ORDER BY d.opened_at LIMIT 50 FOR UPDATE SKIP LOCKED);
 INSERT INTO app.leave_decision_window(xact,tenant_id,user_id,task,target_id,subject_employment_id)
  VALUES(pg_current_xact_id(),app.current_tenant_id(),app.current_user_id(),p_task,p_target,v_subject) ON CONFLICT (xact) DO NOTHING;
 -- One window per transaction, whether or not it is closed already.
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM set_config('app.attendance_final_window','leave',true);
 RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.open_leave_decision(text,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.open_leave_decision(text,uuid) TO ai_hr_app;
--> statement-breakpoint
-- Ends it. The row stays, closed, so the same transaction cannot open another. true when an open window was closed.
CREATE FUNCTION app.close_leave_decision() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF coalesce(current_setting('app.attendance_final_window',true),'')='leave' THEN PERFORM set_config('app.attendance_final_window','',true); END IF;
 UPDATE app.leave_decision_window w SET closed_at=clock_timestamp()
  WHERE w.xact=pg_current_xact_id_if_assigned() AND w.opened_at=now() AND w.closed_at IS NULL;
 RETURN FOUND;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.close_leave_decision() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.close_leave_decision() TO ai_hr_app;
--> statement-breakpoint
-- Replaces 7290 (Approval History's page and count both read it). Its rows, filters, order and limit are unchanged; the
-- filters are written once, over both arms.
CREATE OR REPLACE FUNCTION app.approval_history_events(
  p_from timestamptz,
  p_to timestamptz,
  p_aggregate_types text[],
  p_action text,
  p_decider_employment_id uuid,
  p_anchor uuid,
  p_backwards boolean,
  p_limit int
)
  RETURNS TABLE (
    id uuid, aggregate_type text, aggregate_id uuid, event_type text, occurred_at timestamptz, sequence bigint,
    subject_employment_id uuid, actor_id uuid, payload jsonb, tenant_id uuid
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE caller_emp AS (
    SELECT e.id, e.company_id, e.terminated_on
    FROM employment e
    JOIN app_user u ON u.person_id = e.person_id
    WHERE u.id = app.current_user_id()
      AND e.tenant_id = app.current_tenant_id()
  ),
  down AS (
    SELECT rl.subordinate_employment_id AS emp, me.company_id AS root, 1 AS depth
    FROM reporting_line rl
    JOIN caller_emp me ON me.id = rl.manager_employment_id AND me.terminated_on IS NULL
    JOIN employment sub ON sub.id = rl.subordinate_employment_id
    WHERE rl.line_type = 'administrative'
      AND rl.superseded_at IS NULL
      AND rl.valid_from <= current_date AND (rl.valid_to IS NULL OR rl.valid_to > current_date)
      AND sub.terminated_on IS NULL
      AND app.is_company_descendant(sub.company_id, me.company_id)
    UNION
    SELECT rl.subordinate_employment_id, d.root, d.depth + 1
    FROM reporting_line rl
    JOIN down d ON d.emp = rl.manager_employment_id
    JOIN employment mid ON mid.id = rl.manager_employment_id AND mid.terminated_on IS NULL
    JOIN employment sub ON sub.id = rl.subordinate_employment_id AND sub.terminated_on IS NULL
    WHERE rl.line_type = 'administrative'
      AND rl.superseded_at IS NULL
      AND rl.valid_from <= current_date AND (rl.valid_to IS NULL OR rl.valid_to > current_date)
      AND d.depth < 64
      AND app.is_company_descendant(sub.company_id, d.root)
  ),
  admitted AS NOT MATERIALIZED (
    -- 7290's rows. The administrator-or-any-report condition is decided once per statement. The subject test at the end
    -- can hold for nobody else, so a caller with neither reads no event here.
    SELECT de.id, de.aggregate_type, de.aggregate_id, de.event_type, de.occurred_at, de.sequence,
           de.subject_employment_id, de.actor_id, de.payload, de.tenant_id
    FROM domain_event de
    WHERE de.tenant_id = app.current_tenant_id()
      AND (app.is_admin() OR EXISTS (SELECT 1 FROM down))
      AND de.event_type IN (
        'leave-request.approved', 'leave-request.rejected', 'leave-request.step.approved',
        'leave-request.date.decided', 'leave-cancellation.approved', 'leave-cancellation.rejected',
        'attendance-correction.approved', 'attendance-correction.rejected',
        'claim-request.approved', 'claim-request.rejected',
        'replacement-leave-request.approved', 'replacement-leave-request.rejected',
        'attendance-workflow.stage.decided',
        'travel-request.approved', 'travel-request.rejected',
        'resignation.accepted', 'resignation.rejected',
        'profile-change.approved', 'profile-change.rejected',
        'employment-review.decided'
      )
      AND (de.event_type NOT IN ('attendance-workflow.stage.decided') OR de.payload->>'resultingStatus'='pending')
      AND de.subject_employment_id IS NOT NULL
      AND de.subject_employment_id NOT IN (SELECT ce.id FROM caller_emp ce)
      AND (EXISTS(SELECT 1 FROM public.employment scoped_subject WHERE scoped_subject.id=de.subject_employment_id AND scoped_subject.tenant_id=de.tenant_id AND app.is_admin_for(scoped_subject.company_id)) OR de.subject_employment_id IN (SELECT d.emp FROM down d))
    UNION ALL
    -- 10420: the caller's OWN leave decisions taken as an approver outside the reporting line (the decision recorded
    -- that itself), while the employee is still not theirs to see. Reduced here to the decision and the leave dates:
    -- no leave type, reason, reject reason or payroll detail leaves the database. Read through domain_event_actor_idx.
    SELECT de.id, de.aggregate_type, de.aggregate_id, de.event_type, de.occurred_at, de.sequence,
           de.subject_employment_id, de.actor_id,
           jsonb_strip_nulls(jsonb_build_object('decision', de.payload->'decision', 'actingMode', 'assigned',
             'leaveDates', de.payload->'outsideReportingLine')),
           de.tenant_id
    FROM domain_event de
    WHERE de.tenant_id = app.current_tenant_id()
      AND de.actor_id = app.current_user_id()
      AND de.actor_type = 'user'
      AND de.event_type IN ('leave-request.approved', 'leave-request.rejected', 'leave-request.step.approved',
        'leave-request.date.decided', 'leave-cancellation.approved', 'leave-cancellation.rejected',
        'leave-cancellation.step.approved')
      AND jsonb_typeof(de.payload->'outsideReportingLine') = 'object'
      -- Some dates approved and some rejected: the date rows say which. The closing event would claim them all.
      AND NOT de.payload ? 'mixed'
      AND de.subject_employment_id IS NOT NULL
      AND de.subject_employment_id NOT IN (SELECT ce.id FROM caller_emp ce)
      AND NOT (EXISTS(SELECT 1 FROM public.employment scoped_subject WHERE scoped_subject.id=de.subject_employment_id AND scoped_subject.tenant_id=de.tenant_id AND app.is_admin_for(scoped_subject.company_id)) OR de.subject_employment_id IN (SELECT d.emp FROM down d))
  ),
  visible AS NOT MATERIALIZED (
    SELECT v.id, v.aggregate_type, v.aggregate_id, v.event_type, v.occurred_at, v.sequence,
           v.subject_employment_id, v.actor_id, v.payload, v.tenant_id
    FROM admitted v
    WHERE true
      AND (p_from IS NULL OR v.occurred_at >= p_from)
      AND (p_to IS NULL OR v.occurred_at < p_to)
      AND (p_aggregate_types IS NULL OR cardinality(p_aggregate_types) = 0
           OR v.aggregate_type = ANY (p_aggregate_types))
      AND (p_action IS NULL
        OR (p_action = 'approved' AND (
              (v.event_type LIKE '%.approved' OR v.event_type = 'resignation.accepted')
              OR (v.event_type IN ('leave-request.date.decided','attendance-workflow.stage.decided') AND v.payload->>'decision' = 'approved')))
        OR (p_action = 'rejected' AND (
              v.event_type LIKE '%.rejected'
              OR (v.event_type IN ('leave-request.date.decided','attendance-workflow.stage.decided') AND v.payload->>'decision' = 'rejected')))
        OR (p_action = 'other' AND v.event_type = 'employment-review.decided'))
      AND (p_decider_employment_id IS NULL OR v.actor_id IN (
            SELECT u2.id
            FROM employment de2
            JOIN app_user u2 ON u2.person_id = de2.person_id
            WHERE de2.id = p_decider_employment_id
          ))
  ),
  anchor AS MATERIALIZED (
    SELECT v.occurred_at, v.sequence FROM visible v WHERE v.id = p_anchor
  )
  SELECT v.id, v.aggregate_type, v.aggregate_id, v.event_type, v.occurred_at, v.sequence,
         v.subject_employment_id, v.actor_id, v.payload, v.tenant_id
  FROM visible v
  WHERE p_anchor IS NULL
     OR (NOT COALESCE(p_backwards, false) AND (v.occurred_at, v.sequence) < (SELECT a.occurred_at, a.sequence FROM anchor a))
     OR (COALESCE(p_backwards, false) AND (v.occurred_at, v.sequence) > (SELECT a.occurred_at, a.sequence FROM anchor a))
  ORDER BY
    CASE WHEN COALESCE(p_backwards, false) THEN v.occurred_at END ASC,
    CASE WHEN COALESCE(p_backwards, false) THEN v.sequence END ASC,
    CASE WHEN NOT COALESCE(p_backwards, false) THEN v.occurred_at END DESC,
    CASE WHEN NOT COALESCE(p_backwards, false) THEN v.sequence END DESC
  LIMIT GREATEST(COALESCE(p_limit, 50), 1)
$$;
