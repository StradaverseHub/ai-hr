-- A unit whose Grade H people were all rated on paper is on its BU CEO's page too, to read: nobody there is moved or signed off here.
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
            'hodOpen', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = b.employment_id AND h.axis = b.axis AND h.needed AND NOT h.submitted)))
          FROM bands b WHERE b.employment_id = p.employment_id)) ORDER BY p.name, p.employment_id) FROM people p), '[]'::jsonb),
    'unitCurve', COALESCE((SELECT CASE WHEN pct < 70 THEN 'negative' WHEN pct > 130 THEN 'positive' END FROM profit), 'normal'))
  FROM unit
$$;
