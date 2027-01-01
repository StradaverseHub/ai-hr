-- Taking back a Grade H result rated on paper: the row stays in the record, marked taken back, with who, when and why.
-- The two status checks were made without names, so they are found by what they say.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.onehr_gradeh_offline_result'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%replaced%' LOOP
    EXECUTE format('ALTER TABLE public.onehr_gradeh_offline_result DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_offline_result
  ADD CONSTRAINT onehr_gradeh_offline_status CHECK (status IN ('current', 'replaced', 'taken_back')),
  ADD CONSTRAINT onehr_gradeh_offline_ended CHECK (CASE WHEN status = 'current'
    THEN ended_at IS NULL AND ended_by IS NULL AND ended_why IS NULL AND replaced_by IS NULL
    ELSE ended_at IS NOT NULL AND ended_by IS NOT NULL AND ended_why IS NOT NULL AND (replaced_by IS NOT NULL) = (status = 'replaced') END);--> statement-breakpoint
-- The one take back. The same locks, in the same order, as recording a result and releasing a unit.
CREATE FUNCTION app.onehr_gradeh_offline_take_back(wanted_cycle uuid, wanted_employment uuid, seen uuid, wanted_reason text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  who record; done uuid; why text := NULLIF(btrim(COALESCE(wanted_reason, '')), '');
BEGIN
  IF t IS NULL OR app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin can take back an offline result.'; END IF;
  IF why IS NULL THEN RAISE EXCEPTION 'Write the remark first.'; END IF;
  PERFORM 1 FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end' FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  SELECT e.company_id, e.person_id INTO who FROM employment e WHERE e.tenant_id = t AND e.id = wanted_employment AND e.voided_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not in OneHR.'; END IF;
  IF app.is_self_person(who.person_id) IS NOT FALSE THEN RAISE EXCEPTION 'You can''t take back your own result.'; END IF;
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, who.company_id);
  PERFORM app.onehr_gradeh_offline_lock(wanted_cycle, wanted_employment);
  IF app.onehr_gradeh_released(wanted_cycle, wanted_employment) IS NOT FALSE THEN
    RAISE EXCEPTION 'Their unit''s Grade H results are released, so this offline rating stays as it is. Nothing was changed.';
  END IF;
  UPDATE onehr_gradeh_offline_result o SET status = 'taken_back', ended_by = app.current_user_id(), ended_at = now(), ended_why = why
    WHERE o.tenant_id = t AND o.cycle_id = wanted_cycle AND o.employment_id = wanted_employment AND o.id = seen AND o.status = 'current'
    RETURNING o.id INTO done;
  IF done IS NULL THEN RAISE EXCEPTION 'That offline result isn''t current any more: look again.'; END IF;
  RETURN done;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_take_back(uuid, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_offline_take_back(uuid, uuid, uuid, text) TO ai_hr_app;
