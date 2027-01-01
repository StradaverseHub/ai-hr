-- A Grade H result that was rated on paper, for a person who is not on the cycle's Grade H list. One current result a
-- person and cycle; a replaced one stays, marked replaced. Only the super admin reads or records it.
CREATE TABLE public.onehr_gradeh_offline_result (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'replaced')),
  perf_band text NOT NULL CHECK (perf_band IN ('UA', 'BE', 'ME', 'AE', 'OU')),
  pot_band text NOT NULL CHECK (pot_band IN ('Low', 'Mid', 'High')),
  rated_by_employment_id uuid REFERENCES public.employment(id),
  rated_on date,
  remark text CHECK (char_length(btrim(remark)) BETWEEN 1 AND 5000),
  how text NOT NULL CHECK (how IN ('import', 'admin')),
  reason text CHECK (char_length(btrim(reason)) BETWEEN 1 AND 5000),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid,
  ended_at timestamptz,
  ended_why text,
  replaced_by uuid,
  PRIMARY KEY (tenant_id, id),
  CHECK (how <> 'admin' OR reason IS NOT NULL),
  CHECK ((status = 'replaced') = (ended_at IS NOT NULL AND ended_by IS NOT NULL AND ended_why IS NOT NULL AND replaced_by IS NOT NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_gradeh_offline_current ON public.onehr_gradeh_offline_result (tenant_id, cycle_id, employment_id) WHERE status = 'current';--> statement-breakpoint
CREATE INDEX onehr_gradeh_offline_person ON public.onehr_gradeh_offline_result (tenant_id, employment_id);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_offline_result ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_offline_result FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_offline_result FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_offline_result TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_offline_read ON public.onehr_gradeh_offline_result FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- One person at a time: a result being recorded and the same person being put on the list cannot pass each other.
CREATE FUNCTION app.onehr_gradeh_offline_lock(wanted_cycle uuid, wanted_employment uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('onehr-gradeh-offline:' || wanted_cycle::text || ':' || wanted_employment::text, 0))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_lock(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The one write. Null when the result is the same as the stored one: nothing is written then.
CREATE FUNCTION app.onehr_gradeh_offline_set(wanted_cycle uuid, wanted_employment uuid, wanted_perf text, wanted_pot text,
    wanted_rater uuid, wanted_on date, wanted_remark text, wanted_how text, wanted_reason text, seen uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  who record; old onehr_gradeh_offline_result; fresh uuid := gen_random_uuid();
  words text := NULLIF(btrim(COALESCE(wanted_remark, '')), ''); why text := NULLIF(btrim(COALESCE(wanted_reason, '')), '');
BEGIN
  IF t IS NULL OR app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin records an offline result.'; END IF;
  PERFORM 1 FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end' FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  SELECT e.company_id, e.person_id, e.terminated_on, g.name AS grade INTO who FROM employment e
    LEFT JOIN job_grade g ON g.tenant_id = e.tenant_id AND g.id = e.grade_id
    WHERE e.tenant_id = t AND e.id = wanted_employment AND e.voided_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not in OneHR.'; END IF;
  IF app.is_self_person(who.person_id) IS NOT FALSE THEN RAISE EXCEPTION 'You can''t record your own result.'; END IF;
  IF who.terminated_on <= today THEN RAISE EXCEPTION 'That person is marked as left.'; END IF;
  IF upper(btrim(COALESCE(who.grade, ''))) <> 'H' THEN RAISE EXCEPTION 'That person is not at grade H.'; END IF;
  -- The unit first, as a release does, then the person.
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, who.company_id);
  PERFORM app.onehr_gradeh_offline_lock(wanted_cycle, wanted_employment);
  IF app.onehr_gradeh_released(wanted_cycle, wanted_employment) IS NOT FALSE THEN RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.'; END IF;
  IF EXISTS (SELECT 1 FROM onehr_gradeh_person p WHERE p.tenant_id = t AND p.cycle_id = wanted_cycle AND p.employment_id = wanted_employment)
     AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = t AND h.cycle_id = wanted_cycle AND h.employment_id = wanted_employment) THEN
    RAISE EXCEPTION 'That person is on the Grade H list.';
  END IF;
  IF wanted_perf IS NULL OR wanted_pot IS NULL OR wanted_perf NOT IN ('UA', 'BE', 'ME', 'AE', 'OU') OR wanted_pot NOT IN ('Low', 'Mid', 'High') THEN
    RAISE EXCEPTION 'That is not a band.';
  END IF;
  IF wanted_rater IS NOT NULL AND NOT EXISTS (SELECT 1 FROM employment r WHERE r.tenant_id = t AND r.id = wanted_rater AND r.voided_at IS NULL
      AND (r.terminated_on IS NULL OR r.terminated_on > today)) THEN RAISE EXCEPTION 'Rated by is not an active person.'; END IF;
  IF wanted_on > today THEN RAISE EXCEPTION 'The rating date is in the future.'; END IF;
  SELECT * INTO old FROM onehr_gradeh_offline_result o
    WHERE o.tenant_id = t AND o.cycle_id = wanted_cycle AND o.employment_id = wanted_employment AND o.status = 'current' FOR UPDATE;
  IF old.id IS DISTINCT FROM seen THEN RAISE EXCEPTION 'Their offline result changed just now: look again.'; END IF;
  IF wanted_how IS NULL OR wanted_how NOT IN ('import', 'admin') THEN RAISE EXCEPTION 'That is not a way to record a result.'; END IF;
  IF wanted_how = 'admin' AND old.id IS NULL THEN RAISE EXCEPTION 'There is no offline result to change.'; END IF;
  IF wanted_how = 'admin' AND why IS NULL THEN RAISE EXCEPTION 'Write the remark first.'; END IF;
  IF old.id IS NOT NULL AND (old.perf_band, old.pot_band, old.rated_by_employment_id, old.rated_on, old.remark)
      IS NOT DISTINCT FROM (wanted_perf, wanted_pot, wanted_rater, wanted_on, words) THEN RETURN NULL; END IF;
  IF old.id IS NOT NULL THEN
    UPDATE onehr_gradeh_offline_result o SET status = 'replaced', ended_by = app.current_user_id(), ended_at = now(), replaced_by = fresh,
      ended_why = CASE wanted_how WHEN 'import' THEN 'replaced by the offline results import' ELSE 'replaced by a change by Group People' END
      WHERE o.tenant_id = t AND o.id = old.id;
  END IF;
  INSERT INTO onehr_gradeh_offline_result (tenant_id, id, cycle_id, employment_id, perf_band, pot_band, rated_by_employment_id, rated_on, remark, how, reason, recorded_by)
    VALUES (t, fresh, wanted_cycle, wanted_employment, wanted_perf, wanted_pot, wanted_rater, wanted_on, words, wanted_how, why, app.current_user_id());
  RETURN jsonb_build_object('id', fresh, 'replaced', old.id);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_set(uuid, uuid, text, text, uuid, date, text, text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_offline_set(uuid, uuid, text, text, uuid, date, text, text, text, uuid) TO ai_hr_app;--> statement-breakpoint
-- A person with an offline result stays off the list, whoever adds them: they would be rated twice for one year.
CREATE FUNCTION app.onehr_gradeh_offline_off_list() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM app.onehr_gradeh_offline_lock(NEW.cycle_id, NEW.employment_id);
  IF EXISTS (SELECT 1 FROM onehr_gradeh_offline_result o
      WHERE o.tenant_id = NEW.tenant_id AND o.cycle_id = NEW.cycle_id AND o.employment_id = NEW.employment_id AND o.status = 'current') THEN
    RAISE EXCEPTION 'That person''s result for this cycle is already recorded, so they stay off the Grade H list.';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_off_list() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE TRIGGER onehr_gradeh_offline_off_list BEFORE INSERT ON public.onehr_gradeh_person
  FOR EACH ROW EXECUTE FUNCTION app.onehr_gradeh_offline_off_list();
