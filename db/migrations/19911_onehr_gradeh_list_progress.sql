-- Where each listed Grade H person stands, for the people list's file: one read, no bands or ratings, cut to the reader's own people.
CREATE FUNCTION app.onehr_gradeh_list_progress(wanted_cycle uuid)
  RETURNS TABLE (employment_id uuid, facts jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  -- Names are read here: a row's HOD, appraiser or BU CEO may sit outside the reader's own units.
  WITH c AS (SELECT app.current_tenant_id() AS t, app.onehr_ye_super() AS super, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today),
  who AS (SELECT p.tenant_id, p.employment_id, p.route, e.company_id, e.person_id, COALESCE(p.appraiser_employment_id,
        (SELECT l.manager_employment_id FROM reporting_line l WHERE l.tenant_id = p.tenant_id AND l.subordinate_employment_id = p.employment_id
          AND l.line_type = 'administrative' AND l.superseded_at IS NULL AND l.valid_from <= c.today AND (l.valid_to IS NULL OR l.valid_to > c.today)
          ORDER BY l.valid_from DESC LIMIT 1)) AS appraiser FROM c
      JOIN onehr_gradeh_person p ON p.tenant_id = c.t AND p.cycle_id = wanted_cycle
      JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
    WHERE c.super OR app.onehr_admin_ticked('gradeh.read', p.employment_id)),
  hods AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_hods(wanted_cycle)),
  label AS MATERIALIZED (SELECT e.id, n.full_name || COALESCE(' (' || NULLIF(e.employee_code, '') || ')', '') AS words FROM c
      JOIN employment e ON e.tenant_id = c.t JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id),
  signed AS MATERIALIZED (SELECT DISTINCT u.person_id, s.stage FROM c
      JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = c.t AND s.cycle_id = wanted_cycle
      JOIN app_user u ON u.tenant_id = s.tenant_id AND u.id = s.signed_by)
  SELECT w.employment_id, jsonb_build_object(
    'released', EXISTS (SELECT 1 FROM onehr_gradeh_release r WHERE r.tenant_id = w.tenant_id AND r.cycle_id = wanted_cycle AND r.company_id = w.company_id),
    'signed', EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff b WHERE b.tenant_id = w.tenant_id AND b.cycle_id = wanted_cycle AND b.company_id = w.company_id),
    'submitted', d.lm_submitted_at, 'staffAt', d.staff_submitted_at,
    'hods', COALESCE((SELECT jsonb_agg(jsonb_build_object('who', (SELECT b.words FROM label b WHERE b.id = h.hod_employment_id), 'share', h.share) ORDER BY h.slot)
      FROM hods h WHERE h.employment_id = w.employment_id), '[]'::jsonb),
    'hodSigned', NOT EXISTS (SELECT 1 FROM hods h CROSS JOIN (VALUES ('pot'), ('perf')) s (stage)
      WHERE h.employment_id = w.employment_id
        AND NOT EXISTS (SELECT 1 FROM signed x WHERE x.person_id = h.hod_person_id AND x.stage = s.stage)),
    'hodStarted', EXISTS (SELECT 1 FROM onehr_gradeh_hod_agree a WHERE a.tenant_id = w.tenant_id AND a.cycle_id = wanted_cycle AND a.employment_id = w.employment_id)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_move m WHERE m.tenant_id = w.tenant_id AND m.cycle_id = wanted_cycle AND m.employment_id = w.employment_id),
    'lines', k.n, 'weight', k.weight, 'keyed', k.keyed, 'checked', k.checked,
    'lmBegun', EXISTS (SELECT 1 FROM onehr_gradeh_rating r WHERE r.tenant_id = w.tenant_id AND r.cycle_id = wanted_cycle AND r.employment_id = w.employment_id)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_lp_answer l WHERE l.tenant_id = w.tenant_id AND l.cycle_id = wanted_cycle AND l.employment_id = w.employment_id)
      OR concat(btrim(d.b_achievements), btrim(d.b_strengths), btrim(d.b_development)) <> '',
    'ackSelf', (SELECT a.acknowledged_at FROM onehr_gradeh_ack_self a WHERE a.tenant_id = w.tenant_id AND a.cycle_id = wanted_cycle AND a.employment_id = w.employment_id),
    'ackPerson', (SELECT a.talked_on FROM onehr_gradeh_ack_in_person a WHERE a.tenant_id = w.tenant_id AND a.cycle_id = wanted_cycle AND a.employment_id = w.employment_id),
    'appraiser', (SELECT b.words FROM label b WHERE b.id = w.appraiser),
    'buCeo', (SELECT b.words FROM c, label b, performance_leader_seat s WHERE b.id = s.holder_employment_id AND s.tenant_id = w.tenant_id AND s.company_id = w.company_id
      AND s.seat_type::text = 'bu_ceo' AND s.ended_at IS NULL AND s.valid_from <= c.today AND (s.valid_to IS NULL OR s.valid_to > c.today)
      ORDER BY s.valid_from DESC LIMIT 1),
    'hasEmail', (SELECT position('@' IN COALESCE(n.primary_email, '')) > 0 FROM person n WHERE n.tenant_id = w.tenant_id AND n.id = w.person_id))
  FROM who w
  LEFT JOIN onehr_gradeh_record d ON d.tenant_id = w.tenant_id AND d.cycle_id = wanted_cycle AND d.employment_id = w.employment_id
  LEFT JOIN LATERAL (SELECT count(*)::integer AS n, COALESCE(sum(l.weight), 0) AS weight, count(y.staff_pct)::integer AS keyed, count(y.lm_at)::integer AS checked
    FROM onehr_gradeh_kpi_line l LEFT JOIN onehr_gradeh_kpi_entry y ON y.tenant_id = l.tenant_id AND y.line_id = l.id
    WHERE l.tenant_id = w.tenant_id AND l.cycle_id = wanted_cycle AND l.employment_id = w.employment_id) k ON true
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_list_progress(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_list_progress(uuid) TO ai_hr_app;
