-- Grade H, when a person's head of department changes in the cycle: the new one starts from the band the last one left.
-- The latest move counts whoever made it. An agreed band of an earlier head of department counts once that stage was submitted.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_bands(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, axis text, lm_band text, hod_band text, moved boolean, agreed boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.employment_id, x.axis, x.lm, COALESCE(v.band, g.band), v.band IS NOT NULL, v.band IS NULL AND g.band IS NOT NULL
  FROM app.onehr_gradeh_hod_mine(wanted_cycle) m
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = m.employment_id
    AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (VALUES ('pot', r.pot_band), ('perf', r.perf_band)) AS x(axis, lm)
  LEFT JOIN LATERAL (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
    AND h.employment_id = m.employment_id AND h.axis = x.axis ORDER BY h.id DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT k.band FROM onehr_gradeh_hod_agree k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle
    AND k.employment_id = m.employment_id AND k.axis = x.axis
    AND ((k.agreed_by = app.current_user_id() AND k.lm_band IS NOT DISTINCT FROM x.lm)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = k.tenant_id AND s.cycle_id = k.cycle_id
        AND s.signed_by = k.agreed_by AND s.stage = k.axis))
    ORDER BY (k.agreed_by = app.current_user_id()) DESC, k.agreed_at DESC LIMIT 1) g ON true
$$;--> statement-breakpoint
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
              AND h.employment_id = b.employment_id AND h.axis = b.axis ORDER BY h.id DESC LIMIT 1) END))
          FROM bands b WHERE b.employment_id = p.employment_id)) ORDER BY p.name, p.employment_id) FROM people p),
    'signed', (SELECT COALESCE(jsonb_object_agg(s.stage, s.signed_at), '{}'::jsonb) FROM onehr_gradeh_hod_signoff s
      WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.signed_by = app.current_user_id()),
    'unitCurve', COALESCE((SELECT CASE WHEN pct < 70 THEN 'negative' WHEN pct > 130 THEN 'positive' END FROM profit), 'normal'))
  WHERE EXISTS (SELECT 1 FROM people)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_agree(wanted_cycle uuid, wanted_employment uuid, wanted_stage text, wanted_on boolean) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE now_band record; agreed text;
BEGIN
  PERFORM app.onehr_gradeh_hod_writable(wanted_cycle, wanted_stage);
  SELECT b.lm_band, b.moved INTO now_band FROM app.onehr_gradeh_hod_bands(wanted_cycle) b
    WHERE b.employment_id = wanted_employment AND b.axis = wanted_stage;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person isn''t in your department.'; END IF;
  IF now_band.moved THEN RAISE EXCEPTION 'You have already moved this person.'; END IF;
  DELETE FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = app.current_tenant_id() AND g.cycle_id = wanted_cycle
    AND g.employment_id = wanted_employment AND g.axis = wanted_stage AND g.agreed_by = app.current_user_id();
  IF wanted_on IS NOT TRUE THEN
    IF EXISTS (SELECT 1 FROM app.onehr_gradeh_hod_bands(wanted_cycle) b WHERE b.employment_id = wanted_employment AND b.axis = wanted_stage AND b.agreed) THEN
      RAISE EXCEPTION 'The head of department before you submitted this band. Move the person to change it.';
    END IF;
    RETURN NULL;
  END IF;
  agreed := COALESCE(now_band.lm_band, CASE wanted_stage WHEN 'pot' THEN 'Low' ELSE 'UA' END);
  INSERT INTO onehr_gradeh_hod_agree (tenant_id, cycle_id, employment_id, axis, lm_band, band, agreed_by)
  VALUES (app.current_tenant_id(), wanted_cycle, wanted_employment, wanted_stage, now_band.lm_band, agreed, app.current_user_id());
  RETURN agreed;
END
$$;
