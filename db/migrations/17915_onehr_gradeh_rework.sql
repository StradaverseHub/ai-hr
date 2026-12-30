-- Grade H: when the super admin changes the bands or the points, submitted appraisals are worked out again until results are released.
-- The arithmetic is the page's own (gradehComputed); the functions here read what it needs and write what it found.

-- Whether a person's Grade H result is released. There are no release records yet: the release slice replaces this one function.
CREATE FUNCTION app.onehr_gradeh_released(wanted_cycle uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT false
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_released(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- How many people have started: anything submitted, entered, rated or answered.
CREATE FUNCTION app.onehr_gradeh_started(wanted_cycle uuid) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN app.onehr_ye_super() THEN (SELECT count(*)::int FROM (
    SELECT r.employment_id FROM onehr_gradeh_record r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle
      AND (r.staff_submitted_at IS NOT NULL OR r.lm_submitted_at IS NOT NULL)
    UNION SELECT k.employment_id FROM onehr_gradeh_kpi_entry k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle
    UNION SELECT g.employment_id FROM onehr_gradeh_rating g WHERE g.tenant_id = app.current_tenant_id() AND g.cycle_id = wanted_cycle
    UNION SELECT a.employment_id FROM onehr_gradeh_lp_answer a WHERE a.tenant_id = app.current_tenant_id() AND a.cycle_id = wanted_cycle
  ) x) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_started(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_started(uuid) TO ai_hr_app;--> statement-breakpoint
-- Every submitted appraisal whose result is not released, with what its bands are worked out from. A move by a head of department
-- or a BU CEO marks its axis as moved; a tick to agree does not.
CREATE FUNCTION app.onehr_gradeh_rework_list(wanted_cycle uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN app.onehr_ye_super() THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id', p.employment_id, 'route', p.route, 'version', r.version,
    'perfValue', r.perf_value, 'perfRating', r.perf_rating, 'perfBand', r.perf_band, 'potScore', r.pot_score, 'potBand', r.pot_band,
    'moved', (SELECT COALESCE(jsonb_agg(DISTINCT m.axis), '[]') FROM (
      SELECT h.axis FROM onehr_gradeh_hod_move h WHERE h.tenant_id = p.tenant_id AND h.cycle_id = p.cycle_id AND h.employment_id = p.employment_id
      UNION ALL SELECT b.axis FROM onehr_gradeh_bu_move b WHERE b.tenant_id = p.tenant_id AND b.cycle_id = p.cycle_id AND b.employment_id = p.employment_id) m),
    'lines', (SELECT COALESCE(jsonb_agg(jsonb_build_object('kpiName', l.kpi_name, 'weight', l.weight, 'groupScale', l.group_scale, 'multiple', l.multiple,
        'shared', l.bu_kpi_id IS NOT NULL, 'buPct', l.bu_pct, 'buRating', l.bu_rating, 'staffPct', k.staff_pct, 'lmPct', k.lm_pct, 'lmRating', k.lm_rating)
        ORDER BY l.sort_order, l.kpi_name), '[]')
      FROM onehr_gradeh_kpi_line l LEFT JOIN onehr_gradeh_kpi_entry k ON k.tenant_id = l.tenant_id AND k.line_id = l.id AND k.employment_id = l.employment_id
      WHERE l.tenant_id = p.tenant_id AND l.cycle_id = p.cycle_id AND l.employment_id = p.employment_id),
    'ratings', (SELECT COALESCE(jsonb_object_agg(g.attr_key, g.rating), '{}') FROM onehr_gradeh_rating g
      WHERE g.tenant_id = p.tenant_id AND g.cycle_id = p.cycle_id AND g.employment_id = p.employment_id),
    'answers', (SELECT COALESCE(jsonb_object_agg(a.lp || '.' || a.stmt, a.answer), '{}') FROM onehr_gradeh_lp_answer a
      WHERE a.tenant_id = p.tenant_id AND a.cycle_id = p.cycle_id AND a.employment_id = p.employment_id)
  ) ORDER BY p.employment_id)
  FROM onehr_gradeh_person p
  JOIN onehr_gradeh_record r ON r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id AND r.employment_id = p.employment_id
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND r.lm_submitted_at IS NOT NULL
    AND NOT app.onehr_gradeh_released(p.cycle_id, p.employment_id)), '[]') END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_rework_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_rework_list(uuid) TO ai_hr_app;--> statement-breakpoint
-- Writes the changes found, and returns how many people were written. A row that changed since it was read, a released one, or a band
-- on a moved axis is not written: the caller compares the count and undoes the whole save.
CREATE FUNCTION app.onehr_gradeh_rework(wanted_cycle uuid, changes jsonb) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE written integer;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Not found.'; END IF;
  UPDATE onehr_gradeh_record r SET
    perf_value = CASE WHEN c ? 'perfRating' THEN (c ->> 'perfValue')::numeric ELSE r.perf_value END,
    perf_rating = CASE WHEN c ? 'perfRating' THEN (c ->> 'perfRating')::numeric ELSE r.perf_rating END,
    perf_band = COALESCE(c ->> 'perfBand', r.perf_band),
    pot_score = COALESCE((c ->> 'potScore')::numeric, r.pot_score),
    pot_band = COALESCE(c ->> 'potBand', r.pot_band),
    version = r.version + 1, updated_at = now(), updated_by = app.current_user_id()
  FROM jsonb_array_elements(changes) c
  WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = (c ->> 'id')::uuid
    AND r.version = (c ->> 'version')::integer AND r.lm_submitted_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM review_cycle y WHERE y.tenant_id = r.tenant_id AND y.id = r.cycle_id AND y.status IN ('open', 'calibration'))
    AND NOT app.onehr_gradeh_released(r.cycle_id, r.employment_id)
    AND NOT EXISTS (SELECT 1 FROM (
        SELECT h.axis FROM onehr_gradeh_hod_move h WHERE h.tenant_id = r.tenant_id AND h.cycle_id = r.cycle_id AND h.employment_id = r.employment_id
        UNION ALL SELECT b.axis FROM onehr_gradeh_bu_move b WHERE b.tenant_id = r.tenant_id AND b.cycle_id = r.cycle_id AND b.employment_id = r.employment_id) m
      WHERE (m.axis = 'perf' AND c ? 'perfRating') OR (m.axis = 'pot' AND c ? 'potBand'));
  GET DIAGNOSTICS written = ROW_COUNT;
  RETURN written;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_rework(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_rework(uuid, jsonb) TO ai_hr_app;
