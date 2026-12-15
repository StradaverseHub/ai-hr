-- 9440 (provisional): Attendance task headers call the per-correction readers only for corrections that can pass them.
--
-- app.attendance_pending_visible_headers(wanted) (2503, 2507) lists the pending Attendance corrections a caller may
-- act on, for Home and Today, the Approvals inbox and the assigned-approval focus. A correction of a visible employment
-- is listed directly. Every other pending correction of the tenant ran four definer readers, each on its own:
-- app.attendance_workflow_delegate_request, app.attendance_workflow_v2_read, app.attendance_workflow_v3_read (which
-- walks every level and participant of the request) and app.unrouted_attendance_delegate. Employees with no workflow
-- role never get here (app.may_have_attendance_task_metadata, 2103), but a line manager, a past approver or a
-- company-scoped HR administrator did: all four readers for every pending correction outside their visible set, on
-- every Home load.
--
-- The change: the caller's own facts are read once per call, and each reader runs only when a fact it requires holds.
-- Each gate is a necessary condition of its reader returning true, so the listed rows are the same:
--  * delegate_request (version 1 and 2 requests) and unrouted_attendance_delegate (no request) both require
--    app.can_decide_via_delegation(the correction's employment), which is membership of
--    app.delegated_subject_ids('attendance','attendance.correction') (0818, the same predicate as a set). That set is
--    read once, and only when the caller holds a current delegate reporting line at all.
--  * v2_read (version 2) is true only through app.attendance_workflow_v2_assigned_allowed, which requires the
--    caller's current, unarchived, unblocked login in the tenant and then one of: an HR administrator or super
--    administrator role covering the request's company; the caller's login and person frozen on a stage or a later
--    reassignment of the request; or, acting as a delegate (app.can_decide_via_delegation_from), a participant frozen
--    with the person of an employment whose current delegate line the caller holds.
--  * v3_read (versions 3 and 4) is true when app.can_see_employment(the request's employment), which is membership of
--    app.visible_employment_ids() (5144, 7240 keep the two in step; test/r395-visibility-equivalence.test.ts), or
--    through app.attendance_workflow_v3_assigned_allowed, which requires the same login with a person, then one of
--    the same three facts (the HR slot needs the covering role; an assigned participant is the frozen login or, while
--    pending activation, the frozen person; a delegate acts for a participant frozen with a delegator's person).
-- The frozen login and person are matched with app.attendance_frozen_actor_identity_keys and its three GIN indexes
-- (2103), as app.may_have_attendance_task_metadata already does. A malformed frozen identity yields no key: such a
-- request is now left out instead of failing the whole read for callers it never named.
-- Every reader keeps its own full check, unchanged. The signature, plpgsql language, STABLE volatility, SECURITY
-- DEFINER, search_path, owner, privileges and the column-privilege check are unchanged. No table, rule, grant or data
-- change; no Access configuration lock. Applies as the restricted owner.
CREATE TEMP TABLE attendance_headers_9440_acl ON COMMIT DROP AS
 SELECT p.oid,p.proacl::text AS acl FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('app.attendance_pending_visible_headers(uuid)');
--> statement-breakpoint
DO $preimage$
DECLARE observed pg_proc;
BEGIN
 SELECT * INTO observed FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app.attendance_pending_visible_headers(uuid)');
 IF observed.oid IS NULL OR observed.proowner<>current_user::regrole OR NOT observed.prosecdef OR observed.provolatile<>'s'
  OR observed.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
  OR observed.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp']
  OR md5(observed.prosrc) IS DISTINCT FROM '83bf76cd6275143c996fc969f36e483c'
 THEN RAISE EXCEPTION 'Unexpected Attendance header reader predecessor' USING ERRCODE='55000';END IF;
END $preimage$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.attendance_pending_visible_headers(wanted uuid)
RETURNS TABLE(id uuid, employment_id uuid, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $headers$
DECLARE caller_id uuid; caller_person uuid; caller_keys uuid[]; delegators uuid[]:='{}'; caller_hr boolean:=false; delegate_line boolean:=false;
BEGIN
 -- The original invoker query requires only these columns. Preserve that
 -- narrow grant and refuse when any of the five privileges is revoked.
 IF EXISTS (
  SELECT 1 FROM unnest(ARRAY['id','tenant_id','employment_id','status','created_at']) AS required(column_name)
  WHERE NOT pg_catalog.has_column_privilege(
   'ai_hr_app','public.attendance_correction',required.column_name,'SELECT'
  )
 ) THEN
  RAISE EXCEPTION 'Attendance correction read privilege is unavailable' USING ERRCODE='42501';
 END IF;
 -- 9440: the caller's own facts, once per call; none depends on a correction. They stay unset when the actor
 -- below is empty, and the query then returns nothing, as before.
 IF app.current_user_id() IS NOT NULL AND app.principal_snapshot_current() IS TRUE THEN
  SELECT u.id,u.person_id INTO caller_id,caller_person FROM public.app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id);
  IF caller_id IS NOT NULL THEN
   caller_hr:=EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.app_user_id=caller_id AND r.tenant_id=app.current_tenant_id()
    AND r.role::text IN ('hr_admin','super_admin'));
   -- The people whose current delegate lines the caller holds (app.delegation_line_covers' line and dates).
   IF caller_person IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT s.person_id),'{}'::uuid[]) INTO delegators FROM public.employment e
    JOIN public.reporting_line d ON d.manager_employment_id=e.id AND d.tenant_id=e.tenant_id
    JOIN public.employment s ON s.id=d.subordinate_employment_id AND s.tenant_id=d.tenant_id
    WHERE e.tenant_id=app.current_tenant_id() AND e.person_id=caller_person AND d.line_type::text='delegate'
     AND d.superseded_at IS NULL AND d.valid_from<=current_date AND (d.valid_to IS NULL OR d.valid_to>current_date);
   END IF;
   delegate_line:=cardinality(delegators)>0;
   -- A participant the caller may act for is frozen with the caller's login or person, or, acting as their
   -- delegate, with a delegator's person.
   caller_keys:=array_remove(ARRAY[caller_id,caller_person],NULL)||delegators;
  END IF;
 END IF;
 RETURN QUERY
 WITH actor AS MATERIALIZED (
  SELECT app.current_tenant_id() AS tenant_id
  WHERE app.current_user_id() IS NOT NULL AND app.principal_snapshot_current()
 ), visibility AS MATERIALIZED (
  SELECT tenant_id,app.visible_employment_ids() AS ids FROM actor
 ), pending AS MATERIALIZED (
  SELECT q.id,q.employment_id,q.created_at,q.employment_id=ANY(v.ids) AS visible
  FROM public.attendance_correction q JOIN visibility v ON q.tenant_id=v.tenant_id
  WHERE q.status='pending' AND (wanted IS NULL OR q.id=wanted)
 ), outside AS MATERIALIZED (
  -- At most one request per correction (attendance_workflow_request_correction is unique).
  SELECT p.id,p.employment_id,p.created_at,w.id AS request_id,w.routing_version,w.company_id,
   CASE WHEN w.routing_version IN (3,4) THEN w.employment_id=ANY(v.ids) ELSE false END AS request_visible
  FROM pending p CROSS JOIN visibility v
  LEFT JOIN public.attendance_workflow_request w ON w.correction_id=p.id AND w.tenant_id=v.tenant_id
  WHERE p.visible IS NOT TRUE
 ), delegated AS MATERIALIZED (
  SELECT CASE WHEN delegate_line THEN app.delegated_subject_ids('attendance','attendance.correction') ELSE '{}'::uuid[] END AS ids
 ), administered AS MATERIALIZED (
  -- Once per company of the outside requests, never per correction.
  SELECT coalesce(array_agg(c.company_id),'{}'::uuid[]) AS ids
  FROM (SELECT DISTINCT o.company_id FROM outside o WHERE o.routing_version IN (2,3,4)) c
  WHERE caller_hr AND EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.app_user_id=caller_id AND r.tenant_id=app.current_tenant_id()
   AND r.role::text IN ('hr_admin','super_admin')
   AND (r.company_id IS NULL OR r.company_id=c.company_id OR app.is_company_descendant(c.company_id,r.company_id)))
 ), named AS MATERIALIZED (
  -- Requests whose frozen participants, or later reassignments, name one of the caller's keys.
  SELECT coalesce(array_agg(DISTINCT x.request_id),'{}'::uuid[]) AS ids FROM (
   SELECT w.id AS request_id FROM public.attendance_workflow_request w
   WHERE w.tenant_id=app.current_tenant_id() AND w.routing_version IN (2,3,4)
    AND app.attendance_frozen_actor_identity_keys(w.stages,'stages') && caller_keys
   UNION ALL
   SELECT r.request_id FROM public.attendance_workflow_reassignment r
   WHERE r.tenant_id=app.current_tenant_id() AND app.attendance_frozen_actor_identity_keys(r.approvers,'actors') && caller_keys
   UNION ALL
   SELECT r.request_id FROM public.attendance_workflow_participant_reassignment r
   WHERE r.tenant_id=app.current_tenant_id() AND app.attendance_frozen_actor_identity_keys(r.assigned,'actor') && caller_keys
  ) x
 )
 SELECT p.id,p.employment_id,p.created_at FROM pending p WHERE p.visible
 UNION ALL
 SELECT o.id,o.employment_id,o.created_at FROM outside o
 -- Each ::uuid[] keeps "= ANY ((SELECT ...))" an array test of a once-evaluated InitPlan, not a row subquery.
 WHERE CASE WHEN o.routing_version IN (1,2) AND delegate_line AND o.employment_id=ANY((SELECT d.ids FROM delegated d)::uuid[])
   THEN app.attendance_workflow_delegate_request(o.id) ELSE false END
  OR CASE WHEN o.routing_version=2 AND caller_id IS NOT NULL AND (o.request_id=ANY((SELECT n.ids FROM named n)::uuid[])
    OR (caller_hr AND o.company_id=ANY((SELECT a.ids FROM administered a)::uuid[])))
   THEN app.attendance_workflow_v2_read(o.id) ELSE false END
  OR CASE WHEN o.routing_version IN (3,4) AND (o.request_visible OR (caller_person IS NOT NULL AND (o.request_id=ANY((SELECT n.ids FROM named n)::uuid[])
    OR (caller_hr AND o.company_id=ANY((SELECT a.ids FROM administered a)::uuid[])))))
   THEN app.attendance_workflow_v3_read(o.id) ELSE false END
  OR CASE WHEN o.request_id IS NULL AND delegate_line AND o.employment_id=ANY((SELECT d.ids FROM delegated d)::uuid[])
   THEN app.unrouted_attendance_delegate(o.id) ELSE false END;
END;
$headers$;
--> statement-breakpoint
DO $postimage$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM attendance_headers_9440_acl a JOIN pg_catalog.pg_proc p ON p.oid=a.oid
   WHERE p.proacl::text IS NOT DISTINCT FROM a.acl AND p.proowner=current_user::regrole AND p.prosecdef AND p.provolatile='s'
    AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp'])
 THEN RAISE EXCEPTION 'Attendance header reader changed more than its body' USING ERRCODE='55000';END IF;
END $postimage$;
--> statement-breakpoint
DROP TABLE pg_temp.attendance_headers_9440_acl;
