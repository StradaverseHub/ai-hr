-- Replacement Credit: the overtime-law check gives the same answer whoever grants or approves the credit.
-- Board cc6006e7, protection fix. docs/adr/2026-12-23-replacement-credit-protection-check.md.
-- Reservation 10550 @ idx 13950 / when 1795495010550, given by the release coordinator.
--
-- THE FAULT. A credit may replace overtime pay for an employee within the First Schedule only when the company allows it and
-- the employee has agreed. The check compared the salary with the wage ceiling, and read the salary under the CALLER's row
-- security. compensation_rls (0099) admits HR, payroll and the employee, never a line manager. An unreadable salary counted
-- as "above the ceiling", so a line manager's roster election or approval skipped the company setting, the agreement and
-- the forced conversion to pay. An employee with no salary on record was treated the same way for every caller.
--
-- WHAT THIS ADDS. One reader, app.first_schedule_standing. It answers with ONE WORD and never an amount:
--   'protected'      the current salary is at or below the ceiling;
--   'above_ceiling'  it is above the ceiling;
--   'unknown'        there is no current salary on record;
--   NULL             the caller may not ask. The same NULL for an unknown employment, another tenant's employment, an
--                    employee the caller has no authority over and a ceiling nobody published, so it proves nothing.
-- Nothing else changes: no table, policy, index or row. No existing credit is touched.
--
-- WHO MAY ASK. Whoever may already decide this employee's credit, or already reads the salary:
--   HR for the employee's company; the employee; the employee's current Direct Superior, as core/approvals.ts assertCanDecide
--   decides it; that person's active stand-in, if the cover includes credit requests or attendance corrections (0818); and
--   the approver of an attendance request, only inside the transaction of their final decision and only for that request's
--   date (app.attendance_workflow_effect_scope, 0592).
-- Row visibility is NOT enough: a manager's manager or a department head sees the employee and gets NULL. So does a stand-in
-- whose cover is for claims alone.
--
-- THE CEILING IS NOT DECIDED HERE. The country pack resolves the ceiling in force on the date (core/first-schedule-protection.ts)
-- and passes it in. A caller who could pass ANY figure could find the salary by halving, so a figure is accepted only when it
-- is a published overtime ceiling: one on an effective, unarchived tenant ruleset or overtime override, one in a signed
-- statutory pack, or the pack's built-in figure. test/first-schedule-standing.test.ts pins the built-in figure to the pack, so
-- a new law figure in code without a migration beside it fails the suite, and holds credits rather than granting them.
--
-- The salary row is the one every caller read before: open (no end date) and not superseded. The order only makes the pick
-- certain if two such rows ever exist.
--
-- Every relation is schema-qualified and pg_catalog precedes pg_temp, so a temporary table cannot stand in for one.
-- Additive: the previous release does not call it and keeps working. Applies as the restricted owner.
-- Rollback: DROP FUNCTION app.first_schedule_standing(uuid,numeric,date);
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.first_schedule_standing(p_employment uuid,p_ceiling numeric,p_as_of date) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN pay.wages IS NULL THEN 'unknown' WHEN pay.wages<=p_ceiling THEN 'protected' ELSE 'above_ceiling' END
 FROM public.employment e
 LEFT JOIN LATERAL (
  SELECT k.basic_salary+coalesce(k.monthly_allowance,0) AS wages FROM public.compensation k
  WHERE k.employment_id=e.id AND k.tenant_id=e.tenant_id AND k.valid_to IS NULL AND k.superseded_at IS NULL
  ORDER BY k.valid_from DESC,k.recorded_at DESC,k.id LIMIT 1
 ) pay ON true
 WHERE e.id=p_employment AND e.tenant_id=app.current_tenant_id() AND p_ceiling IS NOT NULL AND p_as_of IS NOT NULL
  AND (
   app.can_admin_employment(e.id)
   OR app.is_self_person(e.person_id)
   OR EXISTS(SELECT 1 FROM public.app_user u
     JOIN public.employment m ON m.person_id=u.person_id AND m.tenant_id=u.tenant_id
     JOIN public.reporting_line l ON l.manager_employment_id=m.id AND l.tenant_id=m.tenant_id
    WHERE u.id=app.current_user_id() AND u.tenant_id=e.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
     AND u.person_id<>e.person_id AND l.subordinate_employment_id=e.id AND l.line_type='administrative'
     AND l.superseded_at IS NULL AND l.valid_from<=current_date AND (l.valid_to IS NULL OR l.valid_to>current_date))
   OR app.can_decide_via_delegation(e.id,'leave','leave.replacement') OR app.can_decide_via_delegation(e.id,'attendance','attendance.correction')
   OR app.attendance_workflow_effect_scope(e.id,p_as_of)
  )
  AND (
   p_ceiling=4000
   OR EXISTS(SELECT 1 FROM public.statutory_component_override o WHERE o.tenant_id=e.tenant_id AND o.body='ot'
     AND o.archived_at IS NULL AND o.effective_from<=p_as_of AND o.data->'wageCeiling'=to_jsonb(p_ceiling))
   OR EXISTS(SELECT 1 FROM public.statutory_ruleset r WHERE r.tenant_id=e.tenant_id
     AND r.archived_at IS NULL AND r.effective_from<=p_as_of AND r.data->'ot'->'wageCeiling'=to_jsonb(p_ceiling))
   OR EXISTS(SELECT 1 FROM public.statutory_pack s WHERE s.effective_from<=p_as_of AND s.data->'ot'->'wageCeiling'=to_jsonb(p_ceiling))
  );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.first_schedule_standing(uuid,numeric,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.first_schedule_standing(uuid,numeric,date) TO ai_hr_app;
