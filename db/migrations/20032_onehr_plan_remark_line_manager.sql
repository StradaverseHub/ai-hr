-- Restates app.assessment_plan_remark_writer (latest: 0667:499): the person's line manager writes the overall Career Plan remark (OneHR
-- `_idp_remark_owner`), whether or not they approve a KPI. An approver, or the reviewer one level up, writes it only when no line manager
-- reviews the plan: none stored, the person's own record, left, no login in use, or left out of the cycle by the unit rule. The trigger
-- assessment_plan_remark_guard asks the same function. A remark already stored is not touched.
CREATE OR REPLACE FUNCTION app.assessment_plan_remark_writer(wanted_review uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM performance_onehr_review r
    JOIN performance_review pr ON pr.id = r.review_id AND pr.tenant_id = r.tenant_id
    WHERE r.review_id = wanted_review AND r.tenant_id = app.current_tenant_id()
      AND CASE WHEN EXISTS (SELECT 1 FROM employment m
          JOIN employment s ON s.id = pr.employment_id AND s.tenant_id = pr.tenant_id
          JOIN app_user u ON u.person_id = m.person_id AND u.tenant_id = m.tenant_id
          WHERE m.id = pr.reviewer_employment_id AND m.tenant_id = pr.tenant_id AND m.person_id <> s.person_id
            AND (m.terminated_on IS NULL OR m.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
            AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
            AND NOT app.assessment_unit_excluded(r.cycle_id, m.id))
        THEN app.onehr_manager(r.review_id)
        ELSE app.onehr_moderator(r.review_id) OR app.onehr_effective_reviewer(r.review_id) END)
$$;
