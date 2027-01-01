-- A final band set by Group People holds: the BU CEO's page shows and counts it, and their move of that person is refused, as it is for
-- someone rated on paper.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_move(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid, wanted_perf text, wanted_pot text, wanted_remark text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE before jsonb; made integer;
BEGIN
  PERFORM app.onehr_gradeh_bu_writable(wanted_cycle, wanted_company);
  SELECT jsonb_object_agg(b.axis, COALESCE(b.bu_band, b.hod_band, b.lm_band, CASE b.axis WHEN 'pot' THEN 'Low' ELSE 'UA' END)) INTO before
    FROM app.onehr_gradeh_bu_bands(wanted_cycle, wanted_company) b WHERE b.employment_id = wanted_employment;
  IF before IS NULL THEN RAISE EXCEPTION 'That person isn''t in your unit.'; END IF;
  IF app.onehr_own_employment(wanted_employment) THEN RAISE EXCEPTION 'You can''t calibrate your own band. Your BG CEO does that.'; END IF;
  IF app.onehr_gradeh_released(wanted_cycle, wanted_employment) IS NOT FALSE THEN RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.'; END IF;
  -- Either part set by the super admin fixes both.
  IF EXISTS (SELECT 1 FROM onehr_gradeh_final_move m WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND m.employment_id = wanted_employment) THEN
    RAISE EXCEPTION 'Group People set this person''s final band, so it can''t be moved here.';
  END IF;
  INSERT INTO onehr_gradeh_bu_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by)
  SELECT app.current_tenant_id(), wanted_cycle, wanted_employment, x.axis, before ->> x.axis, x.band, wanted_remark, app.current_user_id()
    FROM (VALUES ('pot', wanted_pot), ('perf', wanted_perf)) AS x(axis, band) WHERE x.band IS DISTINCT FROM before ->> x.axis;
  GET DIAGNOSTICS made = ROW_COUNT;
  IF made = 0 THEN RAISE EXCEPTION 'Nothing changed: pick a different band.'; END IF;
  RETURN before;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_review(wanted_cycle uuid, wanted_company uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH units AS MATERIALIZED (
    SELECT u.company_id, u.seat_order, c.legal_name::text AS name, COALESCE(c.parent_company_id, c.id) AS group_id
    FROM app.onehr_gradeh_bu_units() u JOIN company c ON c.tenant_id = app.current_tenant_id() AND c.id = u.company_id
    WHERE EXISTS (SELECT 1 FROM app.onehr_gradeh_bu_mine(wanted_cycle, u.company_id))
      OR (EXISTS (SELECT 1 FROM app.onehr_gradeh_offline_standing(wanted_cycle, u.company_id, NULL) o WHERE o.counts)
        AND EXISTS (SELECT 1 FROM review_cycle r WHERE r.tenant_id = app.current_tenant_id() AND r.id = wanted_cycle AND r.status IN ('open', 'calibration')))
  ), unit AS MATERIALIZED (SELECT * FROM units WHERE wanted_company IS NULL OR units.company_id = wanted_company ORDER BY seat_order LIMIT 1),
  bands AS MATERIALIZED (SELECT b.* FROM unit, app.onehr_gradeh_bu_bands(wanted_cycle, unit.company_id) b),
  hods AS MATERIALIZED (SELECT q.* FROM unit, app.onehr_gradeh_bu_hod(wanted_cycle, unit.company_id) q),
  people AS (
    SELECT p.employment_id, p.route, n.full_name::text AS name, a.department, r.perf_rating, r.pot_score
    FROM (SELECT DISTINCT b.employment_id FROM bands b) m
    JOIN onehr_gradeh_person p ON p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = m.employment_id
    JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
    JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id
    LEFT JOIN onehr_gradeh_record r ON r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id AND r.employment_id = p.employment_id AND r.lm_submitted_at IS NOT NULL
    LEFT JOIN LATERAL (SELECT d.name::text AS department FROM assignment s LEFT JOIN department d ON d.tenant_id = s.tenant_id AND d.id = s.department_id
      WHERE s.tenant_id = e.tenant_id AND s.employment_id = e.id AND s.superseded_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
        AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY s.valid_from DESC LIMIT 1) a ON true
  ), profit AS (SELECT f.achievement_pct AS pct FROM unit JOIN performance_assessment_profit_achievement f ON f.tenant_id = app.current_tenant_id()
      AND f.cycle_id = wanted_cycle AND f.company_id IN (unit.company_id, unit.group_id) AND f.achievement_pct IS NOT NULL
    ORDER BY (f.company_id = unit.company_id) DESC LIMIT 1)
  SELECT jsonb_build_object(
    'units', (SELECT jsonb_agg(jsonb_build_object('companyId', u.company_id, 'name', u.name) ORDER BY u.seat_order) FROM units u),
    'companyId', unit.company_id, 'groupId', unit.group_id, 'name', unit.name,
    'signedAt', (SELECT s.signed_at FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.company_id = unit.company_id),
    'openHods', COALESCE((SELECT jsonb_agg(DISTINCT h.hod_name) FROM hods h WHERE h.needed AND NOT h.submitted), '[]'::jsonb),
    'people', COALESCE((SELECT jsonb_agg(jsonb_build_object('employmentId', p.employment_id, 'name', p.name, 'department', p.department, 'route', p.route,
        'perfRating', p.perf_rating, 'potScore', p.pot_score,
        'self', app.onehr_own_employment(p.employment_id),
        'waiting', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = p.employment_id AND h.needed AND NOT h.submitted),
        'bands', (SELECT jsonb_object_agg(b.axis, jsonb_build_object('lm', b.lm_band, 'hod', b.hod_band, 'bu', b.bu_band, 'moved', b.moved, 'remark', b.remark,
            'final', (SELECT z.band FROM onehr_gradeh_final_move z WHERE z.tenant_id = app.current_tenant_id() AND z.cycle_id = wanted_cycle
              AND z.employment_id = b.employment_id AND z.axis = b.axis ORDER BY z.id DESC LIMIT 1),
            'hodOpen', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = b.employment_id AND h.axis = b.axis AND h.needed AND NOT h.submitted)))
          FROM bands b WHERE b.employment_id = p.employment_id)) ORDER BY p.name, p.employment_id) FROM people p), '[]'::jsonb),
    'unitCurve', COALESCE((SELECT CASE WHEN pct < 70 THEN 'negative' WHEN pct > 130 THEN 'positive' END FROM profit), 'normal'))
  FROM unit
$$;--> statement-breakpoint
-- Same body as 19915, with the locks in the order a sign-off takes them.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_final_change(wanted_cycle uuid, wanted_employment uuid, wanted_perf text, wanted_pot text, wanted_remark text, seen jsonb) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); unit uuid; st jsonb; after jsonb;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin changes a final band.'; END IF;
  PERFORM 1 FROM review_cycle r WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  IF char_length(btrim(COALESCE(wanted_remark, ''))) NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'Write the remark first.'; END IF;
  SELECT e.company_id INTO unit FROM employment e WHERE e.tenant_id = t AND e.id = wanted_employment;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
  -- The unit first, then the person: the order a sign-off takes, so the two never wait on each other.
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, unit);
  PERFORM app.onehr_gradeh_offline_lock(wanted_cycle, wanted_employment);
  PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment FOR UPDATE;
  -- Moved to another unit while this waited: the lock held is the old unit's.
  IF NOT EXISTS (SELECT 1 FROM employment e WHERE e.tenant_id = t AND e.id = wanted_employment AND e.company_id = unit) THEN
    RAISE EXCEPTION 'This page is out of date. Open it again.';
  END IF;
  st := app.onehr_gradeh_final_state(wanted_cycle, wanted_employment);
  IF st IS NULL THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
  IF wanted_perf IS NOT NULL AND wanted_perf NOT IN ('UA', 'BE', 'ME', 'AE', 'OU') OR wanted_pot IS NOT NULL AND wanted_pot NOT IN ('Low', 'Mid', 'High') THEN
    RAISE EXCEPTION 'That is not a band.';
  END IF;
  IF (st ->> 'own')::boolean THEN RAISE EXCEPTION 'You can''t change your own band.'; END IF;
  IF (st ->> 'released')::boolean THEN RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.'; END IF;
  IF NOT (st ->> 'submitted')::boolean THEN RAISE EXCEPTION 'The line manager hasn''t submitted yet, so there is no band to change.'; END IF;
  IF st -> 'bands' IS DISTINCT FROM seen THEN RAISE EXCEPTION 'This page is out of date. Open it again.'; END IF;
  after := (st -> 'bands') || jsonb_strip_nulls(jsonb_build_object('perf', wanted_perf, 'pot', wanted_pot));
  IF after = st -> 'bands' THEN RAISE EXCEPTION 'Nothing changed: pick a different band.'; END IF;
  IF (st ->> 'offline')::boolean THEN
    PERFORM app.onehr_gradeh_offline_move_add(wanted_cycle, wanted_employment, 'final', st -> 'bands', after, wanted_remark);
    RETURN jsonb_build_object('before', st -> 'bands', 'after', after, 'offline', true);
  END IF;
  INSERT INTO onehr_gradeh_final_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by)
    SELECT t, wanted_cycle, wanted_employment, a.axis, st -> 'bands' ->> a.axis, after ->> a.axis, btrim(wanted_remark), app.current_user_id()
    FROM (VALUES ('perf'), ('pot')) a (axis) WHERE after ->> a.axis IS DISTINCT FROM st -> 'bands' ->> a.axis;
  RETURN jsonb_build_object('before', st -> 'bands', 'after', after);
END $$;
