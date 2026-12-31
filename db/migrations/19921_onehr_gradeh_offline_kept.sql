-- The bands someone rated on paper was released at are kept with the release, as for people on the list, so they stay the same when the
-- person moves to another unit afterwards. A release made before this has none kept and reads the result that stands.
ALTER TABLE public.onehr_gradeh_release_offline ADD COLUMN perf_band text, ADD COLUMN pot_band text,
  ADD CONSTRAINT onehr_gradeh_release_offline_perf CHECK (perf_band IN ('UA', 'BE', 'ME', 'AE', 'OU')),
  ADD CONSTRAINT onehr_gradeh_release_offline_pot CHECK (pot_band IN ('Low', 'Mid', 'High')),
  ADD CONSTRAINT onehr_gradeh_release_offline_both CHECK ((perf_band IS NULL) = (pot_band IS NULL));--> statement-breakpoint
-- The latest release still in force, as onehr_gradeh_kept picks it.
CREATE FUNCTION app.onehr_gradeh_offline_kept(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('perf', k.perf_band, 'pot', k.pot_band)
  FROM onehr_gradeh_release_offline k
  JOIN onehr_gradeh_release r ON r.tenant_id = k.tenant_id AND r.cycle_id = k.cycle_id AND r.company_id = k.company_id
  WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_employment AND k.perf_band IS NOT NULL
  ORDER BY r.released_at DESC, k.company_id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_kept(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_release(wanted_cycle uuid, wanted_companies uuid[], expected integer)
  RETURNS TABLE (release_id uuid, company_id uuid, people integer, tell uuid[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE t uuid := app.current_tenant_id(); units uuid[]; c uuid; st record; total integer := 0;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin releases results.'; END IF;
  PERFORM 1 FROM review_cycle r WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO units FROM unnest(wanted_companies) x WHERE x IS NOT NULL;
  IF units IS NULL THEN RAISE EXCEPTION 'Pick a unit to release.'; END IF;
  FOREACH c IN ARRAY units LOOP PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, c); END LOOP;
  FOREACH c IN ARRAY units LOOP
    SELECT s.* INTO st FROM app.onehr_gradeh_release_state(wanted_cycle) s WHERE s.company_id = c;
    IF NOT FOUND THEN RAISE EXCEPTION 'That is not a unit with Grade H people.'; END IF;
    IF st.released_at IS NOT NULL THEN RAISE EXCEPTION '% is already released.', st.name; END IF;
    IF st.signed_at IS NULL AND st.offline < st.people THEN RAISE EXCEPTION '% can''t be released yet: not signed off by the BU CEO.', st.name; END IF;
    IF st.complete < st.people THEN RAISE EXCEPTION '% can''t be released yet: % of % have no final band yet.', st.name, st.people - st.complete, st.people; END IF;
    total := total + st.people;
  END LOOP;
  IF total IS DISTINCT FROM expected THEN RAISE EXCEPTION 'The units ready to release changed since the page was drawn: look again.'; END IF;
  INSERT INTO onehr_gradeh_release_band (tenant_id, cycle_id, employment_id, axis, band, company_id)
    SELECT t, wanted_cycle, s.employment_id, s.axis, s.band, s.company_id FROM app.onehr_gradeh_standing(wanted_cycle, NULL, NULL) s WHERE s.company_id = ANY (units)
    ON CONFLICT DO NOTHING;
  INSERT INTO onehr_gradeh_release_offline (tenant_id, cycle_id, employment_id, company_id, perf_band, pot_band)
    SELECT t, wanted_cycle, o.employment_id, o.company_id, o.perf, o.pot FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, NULL) o WHERE o.counts AND o.company_id = ANY (units)
    ON CONFLICT DO NOTHING;
  INSERT INTO onehr_gradeh_release (tenant_id, cycle_id, company_id, people, released_by)
    SELECT t, wanted_cycle, l.company_id, count(*)::integer, app.current_user_id() FROM (
      SELECT n.company_id FROM app.onehr_gradeh_lines(wanted_cycle) n WHERE n.company_id = ANY (units)
      UNION ALL SELECT o.company_id FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, NULL) o WHERE o.counts AND o.company_id = ANY (units)) l GROUP BY l.company_id;
  -- Only people on the list are told: someone rated on paper gets no email.
  RETURN QUERY SELECT r.id, r.company_id, r.people, ARRAY(SELECT l.employment_id FROM app.onehr_gradeh_lines(wanted_cycle) l
      JOIN employment e ON e.tenant_id = t AND e.id = l.employment_id AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      WHERE l.company_id = r.company_id AND NOT EXISTS (SELECT 1 FROM domain_event v JOIN notification_delivery d ON d.tenant_id = v.tenant_id AND d.source_event_id = v.id
        WHERE v.tenant_id = t AND v.subject_employment_id = l.employment_id AND v.event_type = 'onehr.gradeh-result-to-person' AND v.payload ->> 'cycleId' = wanted_cycle::text
          AND (d.status::text = 'sent' OR d.status::text = 'pending' AND d.started_at IS NOT NULL)) ORDER BY l.employment_id)
    FROM onehr_gradeh_release r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.company_id = ANY (units) ORDER BY r.company_id;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released_band(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(CASE
    WHEN NOT app.onehr_gradeh_released(wanted_cycle, wanted_employment) THEN NULL
    WHEN EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status = 'closed') THEN
      CASE WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_admin_ticked('gradeh.read', wanted_employment) THEN
        (SELECT jsonb_object_agg(k.axis, k.band) FROM app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k) END
    WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super() THEN
      (SELECT jsonb_object_agg(s.axis, COALESCE(k.band, s.band)) FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
        LEFT JOIN app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k ON k.employment_id = s.employment_id AND k.axis = s.axis) END,
    -- Rated on paper: their own, or the super admin's to read. No other admin sees a paper result.
    CASE WHEN app.onehr_gradeh_released(wanted_cycle, wanted_employment) AND (app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super()) THEN
      (SELECT COALESCE(app.onehr_gradeh_offline_kept(wanted_cycle, wanted_employment), jsonb_build_object('perf', o.perf, 'pot', o.pot))
        FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, wanted_employment) o) END)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_final_state(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(CASE WHEN app.onehr_ye_super() AND count(*) > 0 THEN jsonb_build_object('submitted', bool_and(s.submitted),
    'released', app.onehr_gradeh_released(wanted_cycle, wanted_employment),
    'own', (SELECT app.is_self_person(e.person_id) FROM employment e WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment),
    'bands', COALESCE(app.onehr_gradeh_released_band(wanted_cycle, wanted_employment), jsonb_object_agg(s.axis, s.band)),
    'moves', (SELECT COALESCE(jsonb_agg(jsonb_build_object('axis', m.axis, 'from', m.from_band, 'to', m.band, 'remark', m.remark, 'at', m.moved_at) ORDER BY m.id DESC), '[]')
      FROM onehr_gradeh_final_move m WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND m.employment_id = wanted_employment)) END,
    -- Rated on paper: nothing to submit, and the changes made to the result that stands.
    CASE WHEN app.onehr_ye_super() THEN (SELECT jsonb_build_object('offline', true, 'submitted', true, 'released', app.onehr_gradeh_released(wanted_cycle, wanted_employment),
      'own', app.is_self_person(e.person_id), 'bands', COALESCE(app.onehr_gradeh_released_band(wanted_cycle, wanted_employment), jsonb_build_object('perf', o.perf, 'pot', o.pot)),
      'moves', (SELECT COALESCE(jsonb_agg(jsonb_build_object('axis', m.axis, 'from', m.from_band, 'to', m.band, 'remark', m.remark, 'at', m.moved_at) ORDER BY m.id DESC), '[]')
        FROM app.onehr_gradeh_offline_moves(wanted_cycle, wanted_employment) m WHERE m.stage = 'final'))
      FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, wanted_employment) o
      JOIN employment e ON e.tenant_id = app.current_tenant_id() AND e.id = o.employment_id WHERE o.counts) END)
  FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_offline_people(wanted_cycle uuid)
  RETURNS TABLE (employment_id uuid, perf text, pot text, title text, remark text, rater uuid, rater_name text, rated_on date, here boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.employment_id, COALESCE(k.bands ->> 'perf', s.perf), COALESCE(k.bands ->> 'pot', s.pot),
    (SELECT p.title FROM app.onehr_assignment a JOIN "position" p ON p.tenant_id = a.tenant_id AND p.id = a.position_id
      WHERE a.tenant_id = e.tenant_id AND a.employment_id = e.id AND a.superseded_at IS NULL AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
        AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC, a.id LIMIT 1)::text,
    o.remark, o.rated_by_employment_id, n.full_name::text, o.rated_on,
    e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, NULL) s
  JOIN onehr_gradeh_offline_result o ON o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle
    AND o.employment_id = s.employment_id AND o.status = 'current'
  JOIN employment e ON e.tenant_id = o.tenant_id AND e.id = o.employment_id
  LEFT JOIN employment b ON b.tenant_id = o.tenant_id AND b.id = o.rated_by_employment_id
  LEFT JOIN person n ON n.tenant_id = b.tenant_id AND n.id = b.person_id
  CROSS JOIN LATERAL (SELECT app.onehr_gradeh_released_band(wanted_cycle, s.employment_id) AS bands) k
  WHERE app.onehr_ye_super()
$$;
