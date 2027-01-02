-- The line manager's Grade H appraisal has its own dates. A late pass for one person ends when that person's appraisal is
-- submitted; a pass for the whole team ends once everyone this manager appraises is submitted, someone who has left or whose
-- import is not released yet aside.
CREATE FUNCTION app.onehr_gradeh_lm_pass_used(wanted_cycle uuid, wanted_holder uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM employment e WHERE e.id = wanted_holder AND e.tenant_id = app.current_tenant_id() AND app.is_self_person(e.person_id)) THEN
    RAISE EXCEPTION 'This is not your step.';
  END IF;
  UPDATE performance_onehr_late_pass l SET closed_at = now(), closed_by = app.current_user_id(), close_kind = 'used'
    WHERE l.tenant_id = app.current_tenant_id() AND l.cycle_id = wanted_cycle AND l.holder_employment_id = wanted_holder
      AND l.part = 'gradeh_lm' AND l.closed_at IS NULL AND l.until_at > now()
      AND CASE WHEN l.subject_employment_id IS NOT NULL THEN EXISTS (SELECT 1 FROM onehr_gradeh_record r
          WHERE r.tenant_id = l.tenant_id AND r.cycle_id = l.cycle_id AND r.employment_id = l.subject_employment_id AND r.lm_submitted_at IS NOT NULL)
        ELSE NOT EXISTS (SELECT 1 FROM onehr_gradeh_person p
          JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
            AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
            AND NOT (e.id = ANY (app.import_pending_employment_ids()))
          WHERE p.tenant_id = l.tenant_id AND p.cycle_id = l.cycle_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id)
            AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = p.tenant_id AND h.cycle_id = p.cycle_id AND h.employment_id = p.employment_id)
            AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_record r WHERE r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id
              AND r.employment_id = p.employment_id AND r.lm_submitted_at IS NOT NULL)) END;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_lm_pass_used(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_lm_pass_used(uuid, uuid) TO ai_hr_app;
