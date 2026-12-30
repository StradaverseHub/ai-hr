-- OneHR people link, review of 11050 (part A): the same function, closed in two more cases. It answers nobody while the
-- Performance module is off for the tenant (A1), and a holder whose own employment is still an unreleased import, or
-- whose person record is voided, is left out exactly as a covered person is (A4). Who a seat covers does not change.
CREATE OR REPLACE FUNCTION app.onehr_seat_people()
RETURNS TABLE(employment_id uuid, person_id uuid, employee_code text, full_name text, company_id uuid,
  department_id uuid, department_name text, grade_name text, hod_viewer_ids uuid[], chief_group_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today),
 me AS (
  SELECT e.id FROM d, public.employment e
   JOIN public.app_user u ON u.person_id = e.person_id AND u.tenant_id = e.tenant_id
   JOIN public.person hp ON hp.id = e.person_id AND hp.tenant_id = e.tenant_id AND hp.voided_at IS NULL
  WHERE e.tenant_id = app.current_tenant_id() AND u.id = app.current_user_id() AND u.archived_at IS NULL
   AND NOT app.login_blocked(u.id) AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > d.today)
   AND NOT (e.id = ANY (app.import_pending_employment_ids()))
   AND EXISTS (SELECT 1 FROM public.tenant_module m JOIN public.tenant t ON t.id = m.tenant_id
    WHERE m.tenant_id = app.current_tenant_id() AND m.module_code = 'performance' AND m.company_id IS NULL
     AND m.status IN ('active', 'trial') AND m.activated_at <= now() AND (m.expires_at IS NULL OR m.expires_at > now())
     AND t.status IN ('active', 'trial'))
 ),
 seats AS (
  SELECT s.holder_employment_id, s.seat_type, s.company_id, s.calibration_group_id FROM d, public.performance_leader_seat s
  WHERE s.tenant_id = app.current_tenant_id() AND s.holder_employment_id IN (SELECT id FROM me)
   AND s.ended_at IS NULL AND s.valid_from <= d.today AND (s.valid_to IS NULL OR s.valid_to > d.today)
 ),
 by_hod AS (
  SELECT h.subject_employment_id AS id, h.hod_employment_id AS head FROM d, public.performance_hod_assignment h
  WHERE h.tenant_id = app.current_tenant_id() AND h.hod_employment_id IN (SELECT id FROM me)
   -- OneHR `hod_has_role` is about the person: a seat under any of their employments takes the HOD role away.
   AND NOT EXISTS (SELECT 1 FROM seats)
   AND h.ended_at IS NULL AND h.valid_from <= d.today AND (h.valid_to IS NULL OR h.valid_to > d.today)
 ),
 by_group AS (
  SELECT m.employment_id AS id, m.group_id FROM d, public.performance_calibration_group_member m
   JOIN public.performance_calibration_group g ON g.id = m.group_id AND g.tenant_id = m.tenant_id AND g.retired_at IS NULL
  WHERE m.tenant_id = app.current_tenant_id()
   AND m.group_id IN (SELECT s.calibration_group_id FROM seats s WHERE s.seat_type = 'group_chief')
   AND m.ended_at IS NULL AND m.valid_from <= d.today AND (m.valid_to IS NULL OR m.valid_to > d.today)
 ),
 by_company AS (
  SELECT e.id FROM public.employment e
   JOIN public.company c ON c.id = e.company_id AND c.tenant_id = e.tenant_id
  WHERE e.tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM seats s
   WHERE (s.seat_type = 'bu_ceo' AND s.company_id = c.id)
      OR (s.seat_type = 'bg_ceo' AND s.company_id = coalesce(c.parent_company_id, c.id)))
 ),
 covered AS (SELECT id FROM by_hod UNION SELECT id FROM by_group UNION SELECT id FROM by_company)
 SELECT e.id, e.person_id, e.employee_code::text, p.full_name::text, e.company_id, a.department_id, a.department_name,
  g.name::text,
  ARRAY(SELECT h.head FROM by_hod h WHERE h.id = e.id),
  ARRAY(SELECT m.group_id FROM by_group m WHERE m.id = e.id)
 FROM d CROSS JOIN covered c
  JOIN public.employment e ON e.id = c.id AND e.tenant_id = app.current_tenant_id()
  JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id AND p.voided_at IS NULL
  LEFT JOIN LATERAL (
   SELECT s.department_id, dep.name::text AS department_name FROM public.assignment s
    LEFT JOIN public.department dep ON dep.id = s.department_id AND dep.tenant_id = s.tenant_id
   WHERE s.employment_id = e.id AND s.tenant_id = e.tenant_id AND s.superseded_at IS NULL
    AND s.valid_from <= d.today AND (s.valid_to IS NULL OR s.valid_to > d.today)
   ORDER BY s.valid_from DESC LIMIT 1) a ON true
  LEFT JOIN public.job_grade g ON g.id = e.grade_id AND g.tenant_id = e.tenant_id
 WHERE e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > d.today)
  AND NOT (e.id = ANY (app.import_pending_employment_ids()))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_seat_people() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_seat_people() TO ai_hr_app;
