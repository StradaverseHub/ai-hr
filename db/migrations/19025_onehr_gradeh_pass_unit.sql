-- Submitting one unit uses up the late passes given for that unit. A pass for another unit, or for no unit, stays open.
CREATE FUNCTION app.onehr_unit_pass_used(wanted_cycle uuid, wanted_holder uuid, wanted_part text, wanted_unit uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM employment e WHERE e.id = wanted_holder AND e.tenant_id = app.current_tenant_id() AND app.is_self_person(e.person_id)) THEN
    RAISE EXCEPTION 'This is not your step.';
  END IF;
  UPDATE performance_onehr_late_pass SET closed_at = now(), closed_by = app.current_user_id(), close_kind = 'used'
    WHERE tenant_id = app.current_tenant_id() AND cycle_id = wanted_cycle AND holder_employment_id = wanted_holder AND closed_at IS NULL
      AND part = wanted_part AND scope_key = wanted_unit::text AND until_at > now();
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_unit_pass_used(uuid, uuid, text, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_unit_pass_used(uuid, uuid, text, uuid) TO ai_hr_app;
