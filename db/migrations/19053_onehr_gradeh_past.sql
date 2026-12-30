-- Grade H results stay readable once their year-end is closed. A closed cycle's release is the bands kept at the release, never the unit
-- the person is in today: a later transfer neither hides a released result nor shows one that was not. Taking a release back deletes them.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released(wanted_cycle uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status = 'closed')
    THEN EXISTS (SELECT 1 FROM onehr_gradeh_release_band k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_employment)
    ELSE EXISTS (SELECT 1 FROM employment e JOIN onehr_gradeh_release r ON r.tenant_id = e.tenant_id AND r.cycle_id = wanted_cycle AND r.company_id = e.company_id
      WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment) END
$$;--> statement-breakpoint
-- Still the one reader of a released band. On a closed cycle it gives the kept bands alone, and also answers an admin whose role reads
-- Grade H, for the people in their own group or units.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released_band(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN NOT app.onehr_gradeh_released(wanted_cycle, wanted_employment) THEN NULL
    WHEN EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status = 'closed') THEN
      CASE WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_admin_ticked('gradeh.read', wanted_employment) THEN
        (SELECT jsonb_object_agg(k.axis, k.band) FROM onehr_gradeh_release_band k
          WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_employment) END
    WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super() THEN
      (SELECT jsonb_object_agg(s.axis, COALESCE(k.band, s.band)) FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
        LEFT JOIN onehr_gradeh_release_band k ON k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = s.employment_id AND k.axis = s.axis) END
$$;--> statement-breakpoint
-- The person's own page reads a closed cycle only once their result was released. What they may write still needs a running cycle.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_self(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'route', mine.route,
    'lines', CASE WHEN mine.route = 'A' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'kpiName', l.kpi_name, 'weight', l.weight, 'groupScale', l.group_scale, 'shared', l.bu_kpi_id IS NOT NULL,
        'buPct', l.bu_pct, 'buRating', l.bu_rating, 'targetText', l.target_text, 'multiple', l.multiple, 'staffPct', e.staff_pct)
        || CASE WHEN r.lm_submitted_at IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('lmPct', e.lm_pct, 'lmRating', e.lm_rating, 'lmReason', e.lm_reason) END
        ORDER BY l.sort_order, l.kpi_name)
      FROM onehr_gradeh_kpi_line l LEFT JOIN onehr_gradeh_kpi_entry e ON e.tenant_id = l.tenant_id AND e.line_id = l.id
      WHERE l.tenant_id = app.current_tenant_id() AND l.cycle_id = wanted_cycle AND l.employment_id = wanted_employment), '[]'::jsonb) ELSE '[]'::jsonb END,
    'note', r.staff_note, 'sentAt', r.staff_submitted_at, 'submittedAt', r.lm_submitted_at,
    'result', CASE WHEN r.lm_submitted_at IS NULL THEN NULL ELSE jsonb_build_object(
      'perfValue', r.perf_value, 'perfRating', r.perf_rating, 'perfBand', r.perf_band, 'potBand', r.pot_band,
      'yes', (SELECT count(*) FROM onehr_gradeh_lp_answer a WHERE a.tenant_id = r.tenant_id AND a.cycle_id = r.cycle_id
        AND a.employment_id = r.employment_id AND a.answer = 'yes'),
      'ratings', CASE WHEN mine.route = 'B' THEN COALESCE((SELECT jsonb_object_agg(g.attr_key, g.rating) FROM onehr_gradeh_rating g
        WHERE g.tenant_id = r.tenant_id AND g.cycle_id = r.cycle_id AND g.employment_id = r.employment_id), '{}'::jsonb) ELSE '{}'::jsonb END,
      'achievements', r.b_achievements, 'strengths', r.b_strengths, 'development', r.b_development) END,
    'final', app.onehr_gradeh_released_band(wanted_cycle, wanted_employment),
    'acknowledgedAt', (SELECT s.acknowledged_at FROM onehr_gradeh_ack_self s WHERE s.tenant_id = app.current_tenant_id()
      AND s.cycle_id = wanted_cycle AND s.employment_id = wanted_employment),
    'talkedOn', (SELECT i.talked_on FROM onehr_gradeh_ack_in_person i WHERE i.tenant_id = app.current_tenant_id()
      AND i.cycle_id = wanted_cycle AND i.employment_id = wanted_employment))
  FROM (SELECT COALESCE(app.onehr_gradeh_self_route(wanted_cycle, wanted_employment), (SELECT p.route FROM onehr_gradeh_person p
      JOIN review_cycle c ON c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status = 'closed'
    WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = wanted_employment
      AND app.onehr_own_employment(p.employment_id) AND app.onehr_gradeh_released(p.cycle_id, p.employment_id))) AS route) mine
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment
  WHERE mine.route IS NOT NULL
$$;
