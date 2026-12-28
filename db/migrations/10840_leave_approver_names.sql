-- Leave > HR > Application Status (board 40efe4ea): name the people a leave request waits for, or was decided by, when they
-- work in another company of the group. Reservation 10840 @ idx 14240 / when 1795495010840, given by the release coordinator.
-- Needs 10830: app.leave_superiors, the one walk up the reporting line. Without it this migration stops.
--
-- THE LIMIT. Since 10360 an HR administrator of one company cannot read the person or employment row of someone employed only
-- in another company. A request can wait for exactly such a person: a Selected Employee, the head of a department, or a
-- superior in another group company. HR reads the request and its approval steps, and the step names an employment they cannot
-- resolve, so the screen would show no name. test/leave-application-status-names-40efe4ea.test.ts proves it.
--
-- WHAT IS ADDED. One function, no table, policy, index or data change. For leave requests of employees in a company the caller
-- administers as HR (app.employment_admin_maps, 7760, the set form of app.is_admin_for: the same companies whose requests HR
-- reads), app.leave_request_approver_names returns the display name and Employee ID of the people on that request's approval:
--   - the waiting levels of a pending request, and of a pending cancellation of it: the Selected Employee and the other people
--     who may approve that level, the employee's superior, the second to the fifth person above them, or the unit head, each
--     ONLY when a waiting level asks for that kind (a request with no level waits for the superior, as the decision rule has it).
--     The people between the employee and that superior are not named;
--   - who decided a level or the request, and the approver a decision was taken for.
-- Nothing else: no email, IC, company, department, position or status, and no other person of the other company. The approver
-- rules are those of core/leave-on-behalf.ts leaveStepApproversSql and of 0472, the employee's own reader: any current
-- administrative superior at the first level, and app.leave_superiors (10830) above it.
--
-- WHO GETS NOTHING. Anybody without an HR administrator or Super Admin role for the employee's company: an employee, a manager,
-- a payroll partner, HR of another company, another tenant, a blocked, archived or stale login. An id the caller may not read
-- returns no row, exactly as an unknown id does. A voided person stays unnamed, as 10360 hides them from everyone.
--
-- READ COST (ADR 0181, docs/SCALE-AND-RELEASE-RULES.md). One set-based statement for one page of requests, called once. The
-- companies come from one read of the caller's grants; no access function runs per row. The employees whose waiting levels ask
-- beyond the first superior are walked once, together. More than 2,000 ids is refused.
--
-- Applies as the restricted owner. Additive: the previous release never calls it. Rollback: drop the function.
DO $source_guard$
BEGIN
 IF to_regprocedure('app.leave_superiors(uuid[])') IS NULL OR to_regprocedure('app.leave_superior_kinds()') IS NULL THEN
  RAISE EXCEPTION '10840 needs app.leave_superiors and app.leave_superior_kinds (10830)' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
CREATE FUNCTION app.leave_request_approver_names(p_leave_request_ids uuid[])
RETURNS TABLE(leave_request_id uuid,employment_id uuid,full_name text,employee_code text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();v_admin jsonb;
BEGIN
 IF coalesce(cardinality(p_leave_request_ids),0)>2000 THEN
  RAISE EXCEPTION 'Too many leave requests to name approvers for at once' USING ERRCODE='54000';
 END IF;
 IF v_tenant IS NULL OR app.current_user_id() IS NULL OR coalesce(cardinality(p_leave_request_ids),0)=0 THEN RETURN; END IF;
 v_admin:=app.employment_admin_maps(true)->'a';
 IF v_admin IS NULL OR v_admin ? 'none' OR app.principal_snapshot_current() IS NOT TRUE THEN RETURN; END IF;
 RETURN QUERY
 WITH readable AS MATERIALIZED (
  SELECT q.id,q.employment_id AS subject,q.status::text AS status,q.decided_by_employment_id AS decider,q.decided_on_behalf_of_employment_id AS decided_for
   FROM public.leave_request q
   JOIN public.employment e ON e.id=q.employment_id AND e.tenant_id=v_tenant AND e.voided_at IS NULL
    AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   WHERE q.id=ANY(p_leave_request_ids) AND q.tenant_id=v_tenant
    AND coalesce((v_admin ? 'all') OR (v_admin->'ids') ? e.company_id::text,false)
 ), cancelling AS MATERIALIZED (
  SELECT c.id,r.id AS request,r.subject FROM readable r JOIN public.leave_cancellation_request c ON c.leave_request_id=r.id
   WHERE c.tenant_id=v_tenant AND c.status='pending'
 ), steps AS MATERIALIZED (
  SELECT r.id AS request,r.subject,s.status='pending' AND r.status='pending' AS waiting,s.approver_kind AS kind,s.approver_employment_id AS named,
    s.approver_alternates AS others,s.decided_by_employment_id AS decider,s.on_behalf_of_employment_id AS decided_for
   FROM readable r JOIN public.leave_approval_step s ON s.leave_request_id=r.id AND s.tenant_id=v_tenant
  UNION ALL
  SELECT c.request,c.subject,s.status='pending',s.approver_kind,s.approver_employment_id,s.approver_alternates,s.decided_by_employment_id,NULL::uuid
   FROM cancelling c JOIN public.leave_cancellation_step s ON s.cancellation_request_id=c.id AND s.tenant_id=v_tenant
 ), waiting AS MATERIALIZED (
  SELECT s.request,s.subject,s.kind,s.named FROM steps s WHERE s.waiting
  UNION
  SELECT s.request,s.subject,CASE WHEN jsonb_typeof(o.entry)='string' THEN o.entry#>>'{}' ELSE o.entry->>'kind' END,
    CASE WHEN jsonb_typeof(o.entry)='object' AND (o.entry->>'employmentId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     THEN (o.entry->>'employmentId')::uuid END
   FROM steps s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.others)='array' THEN s.others ELSE '[]'::jsonb END) AS o(entry)
   WHERE s.waiting
  UNION
  SELECT r.id,r.subject,'direct_manager',NULL::uuid FROM readable r
   WHERE r.status='pending' AND NOT EXISTS(SELECT 1 FROM public.leave_approval_step s WHERE s.leave_request_id=r.id)
  UNION
  SELECT c.request,c.subject,'direct_manager',NULL::uuid FROM cancelling c
   WHERE NOT EXISTS(SELECT 1 FROM public.leave_cancellation_step s WHERE s.cancellation_request_id=c.id)
 ), superior AS MATERIALIZED (
  SELECT DISTINCT l.subordinate_employment_id AS subject,l.manager_employment_id AS manager FROM public.reporting_line l
   WHERE l.subordinate_employment_id IN (SELECT w.subject FROM waiting w WHERE w.kind='direct_manager')
    AND l.tenant_id=v_tenant AND l.line_type::text='administrative' AND l.superseded_at IS NULL
    AND l.valid_from<=current_date AND (l.valid_to IS NULL OR l.valid_to>current_date)
 ), higher AS MATERIALIZED (
  -- The second to the fifth person above the employees whose waiting level asks for one (10830).
  SELECT s.employment_id AS subject,(app.leave_superior_kinds())[s.depth] AS kind,s.superior_employment_id AS superior
   FROM app.leave_superiors(ARRAY(SELECT DISTINCT w.subject FROM waiting w WHERE array_position(app.leave_superior_kinds(),w.kind)>1)) s WHERE s.depth>1
 ), people AS (
  SELECT w.request,w.named AS person FROM waiting w WHERE w.kind='specific_employee'
  UNION
  SELECT w.request,s.manager FROM waiting w JOIN superior s ON s.subject=w.subject WHERE w.kind='direct_manager'
  UNION
  SELECT w.request,h.superior FROM waiting w JOIN higher h ON h.subject=w.subject AND h.kind=w.kind
  UNION
  SELECT w.request,app.subject_head(w.subject,w.kind) FROM waiting w WHERE w.kind IN ('department_head','business_unit_head')
  UNION
  SELECT s.request,s.decider FROM steps s
  UNION
  SELECT s.request,s.decided_for FROM steps s
  UNION
  SELECT r.id,r.decider FROM readable r
  UNION
  SELECT r.id,r.decided_for FROM readable r
 )
 SELECT x.request,e.id,p.full_name::text,e.employee_code::text FROM people x
  JOIN public.employment e ON e.id=x.person AND e.tenant_id=v_tenant
  JOIN public.person p ON p.id=e.person_id AND p.tenant_id=v_tenant AND p.voided_at IS NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_request_approver_names(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_request_approver_names(uuid[]) TO ai_hr_app;
