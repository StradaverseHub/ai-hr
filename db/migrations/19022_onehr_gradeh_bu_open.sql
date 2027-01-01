-- Whose Grade H people a BU CEO reviews in a unit: everyone on its list. Their own record counts too, but they never move it.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_mine(wanted_cycle uuid, wanted_company uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.employment_id FROM onehr_gradeh_person p
  JOIN review_cycle c ON c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status IN ('open', 'calibration')
  JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.company_id = wanted_company AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
    AND wanted_company IN (SELECT u.company_id FROM app.onehr_gradeh_bu_units() u)
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)
$$;--> statement-breakpoint
-- A head of department's move counts from the moment it is made. Their tick counts once they have submitted that part.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_bands(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, axis text, lm_band text, hod_band text, bu_band text, moved boolean, remark text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT q.employment_id, q.axis, x.lm, COALESCE(v.band, g.band), COALESCE(b.band, f.band), b.id IS NOT NULL, b.remark
  FROM app.onehr_gradeh_bu_hod(wanted_cycle, wanted_company) q
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = q.employment_id
    AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE q.axis WHEN 'pot' THEN r.pot_band ELSE r.perf_band END AS lm) x
  LEFT JOIN LATERAL (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
    AND h.employment_id = q.employment_id AND h.axis = q.axis
    ORDER BY h.id DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT k.band FROM onehr_gradeh_hod_agree k JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = k.tenant_id
      AND s.cycle_id = k.cycle_id AND s.signed_by = k.agreed_by AND s.stage = k.axis
    WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = q.employment_id AND k.axis = q.axis
    ORDER BY k.agreed_at DESC LIMIT 1) g ON true
  LEFT JOIN LATERAL (SELECT w.id, w.band, w.remark FROM onehr_gradeh_bu_move w WHERE w.tenant_id = app.current_tenant_id() AND w.cycle_id = wanted_cycle
    AND w.employment_id = q.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1) b ON true
  LEFT JOIN onehr_gradeh_bu_band f ON f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.company_id = wanted_company
    AND f.employment_id = q.employment_id AND f.axis = q.axis
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_review(wanted_cycle uuid, wanted_company uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH units AS MATERIALIZED (
    SELECT u.company_id, u.seat_order, c.legal_name::text AS name, COALESCE(c.parent_company_id, c.id) AS group_id
    FROM app.onehr_gradeh_bu_units() u JOIN company c ON c.tenant_id = app.current_tenant_id() AND c.id = u.company_id
    WHERE EXISTS (SELECT 1 FROM app.onehr_gradeh_bu_mine(wanted_cycle, u.company_id))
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
    'people', (SELECT jsonb_agg(jsonb_build_object('employmentId', p.employment_id, 'name', p.name, 'department', p.department, 'route', p.route,
        'perfRating', p.perf_rating, 'potScore', p.pot_score,
        'self', app.onehr_own_employment(p.employment_id),
        'waiting', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = p.employment_id AND h.needed AND NOT h.submitted),
        'bands', (SELECT jsonb_object_agg(b.axis, jsonb_build_object('lm', b.lm_band, 'hod', b.hod_band, 'bu', b.bu_band, 'moved', b.moved, 'remark', b.remark,
            'hodOpen', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = b.employment_id AND h.axis = b.axis AND h.needed AND NOT h.submitted)))
          FROM bands b WHERE b.employment_id = p.employment_id)) ORDER BY p.name, p.employment_id) FROM people p),
    'unitCurve', COALESCE((SELECT CASE WHEN pct < 70 THEN 'negative' WHEN pct > 130 THEN 'positive' END FROM profit), 'normal'))
  FROM unit
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_move(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid, wanted_perf text, wanted_pot text, wanted_remark text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE before jsonb; made integer;
BEGIN
  PERFORM app.onehr_gradeh_bu_writable(wanted_cycle, wanted_company);
  SELECT jsonb_object_agg(b.axis, COALESCE(b.bu_band, b.hod_band, b.lm_band, CASE b.axis WHEN 'pot' THEN 'Low' ELSE 'UA' END)) INTO before
    FROM app.onehr_gradeh_bu_bands(wanted_cycle, wanted_company) b WHERE b.employment_id = wanted_employment;
  IF before IS NULL THEN RAISE EXCEPTION 'That person isn''t in your unit.'; END IF;
  IF app.onehr_own_employment(wanted_employment) THEN RAISE EXCEPTION 'You can''t calibrate your own band. Your BG CEO does that.'; END IF;
  INSERT INTO onehr_gradeh_bu_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by)
  SELECT app.current_tenant_id(), wanted_cycle, wanted_employment, x.axis, before ->> x.axis, x.band, wanted_remark, app.current_user_id()
    FROM (VALUES ('pot', wanted_pot), ('perf', wanted_perf)) AS x(axis, band) WHERE x.band IS DISTINCT FROM before ->> x.axis;
  GET DIAGNOSTICS made = ROW_COUNT;
  IF made = 0 THEN RAISE EXCEPTION 'Nothing changed: pick a different band.'; END IF;
  RETURN before;
END
$$;--> statement-breakpoint
-- Sign-off waits for no head of department. The BU CEO's own record counts in the number and the check, and is given no band.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_sign(wanted_cycle uuid, wanted_company uuid, wanted_bands jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE present jsonb; total integer;
BEGIN
  PERFORM app.onehr_gradeh_bu_writable(wanted_cycle, wanted_company);
  PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle
    AND r.employment_id IN (SELECT m.employment_id FROM app.onehr_gradeh_bu_mine(wanted_cycle, wanted_company) m) ORDER BY r.employment_id FOR SHARE;
  SELECT jsonb_object_agg(q.employment_id::text, q.bands), count(*) INTO present, total FROM (
    SELECT b.employment_id, jsonb_object_agg(b.axis, COALESCE(b.bu_band, b.hod_band, b.lm_band, CASE b.axis WHEN 'pot' THEN 'Low' ELSE 'UA' END)) AS bands
    FROM app.onehr_gradeh_bu_bands(wanted_cycle, wanted_company) b GROUP BY b.employment_id) q;
  IF total = 0 THEN RAISE EXCEPTION 'Nobody is on the Grade H list for this unit, so there is nothing to sign off.'; END IF;
  IF present IS DISTINCT FROM wanted_bands THEN RAISE EXCEPTION 'This page is out of date. Open it again.'; END IF;
  INSERT INTO onehr_gradeh_bu_signoff (tenant_id, cycle_id, company_id, people, signed_by)
  VALUES (app.current_tenant_id(), wanted_cycle, wanted_company, total, app.current_user_id());
  INSERT INTO onehr_gradeh_bu_band (tenant_id, cycle_id, company_id, employment_id, axis, band, signed_by)
  SELECT app.current_tenant_id(), wanted_cycle, wanted_company, p.key::uuid, b.key, b.value, app.current_user_id()
    FROM jsonb_each(present) p CROSS JOIN LATERAL jsonb_each_text(p.value) b
    WHERE NOT app.onehr_own_employment(p.key::uuid);
  RETURN total;
END
$$;--> statement-breakpoint
-- A signed-off unit is closed to the head of department's submit as well.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_review(wanted_cycle uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH people AS MATERIALIZED (
    SELECT m.employment_id, p.route, n.full_name::text AS name, e.company_id, COALESCE(c.parent_company_id, c.id) AS group_id, a.department,
      r.lm_submitted_at, r.perf_value, r.perf_rating, r.pot_score,
      (SELECT s.acknowledged_at FROM onehr_gradeh_ack_self s WHERE s.tenant_id = p.tenant_id AND s.cycle_id = p.cycle_id AND s.employment_id = p.employment_id) AS acknowledged_at,
      (SELECT i.talked_on FROM onehr_gradeh_ack_in_person i WHERE i.tenant_id = p.tenant_id AND i.cycle_id = p.cycle_id AND i.employment_id = p.employment_id) AS talked_on
    FROM app.onehr_gradeh_hod_mine(wanted_cycle) m
    JOIN onehr_gradeh_person p ON p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = m.employment_id
    JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
    JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id
    JOIN company c ON c.tenant_id = e.tenant_id AND c.id = e.company_id
    LEFT JOIN onehr_gradeh_record r ON r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id AND r.employment_id = p.employment_id AND r.lm_submitted_at IS NOT NULL
    LEFT JOIN LATERAL (SELECT d.name::text AS department FROM assignment s LEFT JOIN department d ON d.tenant_id = s.tenant_id AND d.id = s.department_id
      WHERE s.tenant_id = e.tenant_id AND s.employment_id = e.id AND s.superseded_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
        AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY s.valid_from DESC LIMIT 1) a ON true
  ), bands AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_hod_bands(wanted_cycle)),
  unit AS (SELECT company_id, group_id FROM people ORDER BY name, employment_id LIMIT 1),
  profit AS (SELECT f.achievement_pct AS pct FROM unit JOIN performance_assessment_profit_achievement f ON f.tenant_id = app.current_tenant_id()
      AND f.cycle_id = wanted_cycle AND f.company_id IN (unit.company_id, unit.group_id) AND f.achievement_pct IS NOT NULL
    ORDER BY (f.company_id = unit.company_id) DESC LIMIT 1)
  SELECT jsonb_build_object(
    'people', (SELECT jsonb_agg(jsonb_build_object('employmentId', p.employment_id, 'name', p.name, 'department', p.department, 'route', p.route,
        'submittedAt', p.lm_submitted_at, 'perfValue', p.perf_value, 'perfRating', p.perf_rating, 'potScore', p.pot_score,
        'acknowledgedAt', p.acknowledged_at, 'talkedOn', p.talked_on,
        'bands', (SELECT jsonb_object_agg(b.axis, jsonb_build_object('lm', b.lm_band, 'hod', b.hod_band, 'moved', b.moved, 'agreed', b.agreed,
            'remark', CASE WHEN b.moved THEN (SELECT h.remark FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
              AND h.employment_id = b.employment_id AND h.axis = b.axis AND h.moved_by = app.current_user_id() ORDER BY h.id DESC LIMIT 1) END))
          FROM bands b WHERE b.employment_id = p.employment_id)) ORDER BY p.name, p.employment_id) FROM people p),
    'unitSigned', EXISTS (SELECT 1 FROM people p JOIN onehr_gradeh_bu_signoff s ON s.tenant_id = app.current_tenant_id()
      AND s.cycle_id = wanted_cycle AND s.company_id = p.company_id),
    'signed', (SELECT COALESCE(jsonb_object_agg(s.stage, s.signed_at), '{}'::jsonb) FROM onehr_gradeh_hod_signoff s
      WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.signed_by = app.current_user_id()),
    'unitCurve', COALESCE((SELECT CASE WHEN pct < 70 THEN 'negative' WHEN pct > 130 THEN 'positive' END FROM profit), 'normal'))
  WHERE EXISTS (SELECT 1 FROM people)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_sign(wanted_cycle uuid, wanted_stage text, wanted_bands jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE present jsonb; total integer;
BEGIN
  PERFORM app.onehr_gradeh_hod_writable(wanted_cycle, wanted_stage);
  PERFORM app.onehr_gradeh_unit_open(wanted_cycle, x.employment_id) FROM (SELECT DISTINCT ON (e.company_id) m.employment_id
    FROM app.onehr_gradeh_hod_mine(wanted_cycle) m JOIN employment e ON e.tenant_id = app.current_tenant_id() AND e.id = m.employment_id
    ORDER BY e.company_id, m.employment_id) x;
  PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle
    AND r.employment_id IN (SELECT m.employment_id FROM app.onehr_gradeh_hod_mine(wanted_cycle) m) ORDER BY r.employment_id FOR SHARE;
  SELECT jsonb_object_agg(b.employment_id::text, COALESCE(b.hod_band, b.lm_band)), count(*) INTO present, total
    FROM app.onehr_gradeh_hod_bands(wanted_cycle) b WHERE b.axis = wanted_stage;
  IF total = 0 THEN RAISE EXCEPTION 'You have no Grade H people to submit.'; END IF;
  IF present IS DISTINCT FROM wanted_bands THEN RAISE EXCEPTION 'This page is out of date. Open it again.'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(present) x WHERE x.value = 'null'::jsonb) THEN
    RAISE EXCEPTION 'Give a band first to everyone with no line manager rating.';
  END IF;
  INSERT INTO onehr_gradeh_hod_agree (tenant_id, cycle_id, employment_id, axis, lm_band, band, agreed_by)
  SELECT app.current_tenant_id(), wanted_cycle, b.employment_id, wanted_stage, b.lm_band, b.lm_band, app.current_user_id()
    FROM app.onehr_gradeh_hod_bands(wanted_cycle) b WHERE b.axis = wanted_stage AND b.hod_band IS NULL
  ON CONFLICT (tenant_id, cycle_id, employment_id, axis, agreed_by)
    DO UPDATE SET lm_band = EXCLUDED.lm_band, band = EXCLUDED.band, agreed_at = now();
  INSERT INTO onehr_gradeh_hod_signoff (tenant_id, cycle_id, signed_by, stage, people)
  VALUES (app.current_tenant_id(), wanted_cycle, app.current_user_id(), wanted_stage, total);
  RETURN total;
END
$$;
