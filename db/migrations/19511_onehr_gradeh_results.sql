-- Grade H results, one row a person: what each level set, what was kept at the release, the sign-off, the acknowledgement and the changes.
-- Two readers, one home. The list and its file (no one named) hold everyone for the super admin, and the people of released units in scope
-- for an admin whose role holds the item. One person's page (someone named) needs the read item for that person, released or not.
-- A closed year holds released results only.
CREATE FUNCTION app.onehr_gradeh_results(wanted_cycle uuid, wanted_item text, wanted_employment uuid)
  RETURNS TABLE (employment_id uuid, facts jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH c AS (SELECT app.current_tenant_id() AS t, app.onehr_ye_super() AS super,
      (SELECT x.status = 'closed' FROM review_cycle x WHERE x.tenant_id = app.current_tenant_id() AND x.id = wanted_cycle) AS closed),
  kept AS (SELECT k.employment_id, jsonb_object_agg(k.axis, k.band) AS bands, (array_agg(k.company_id ORDER BY k.axis))[1] AS company_id,
      max(k.released_at) AS released_at FROM app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k GROUP BY k.employment_id),
  who AS (SELECT l.employment_id, COALESCE(CASE WHEN c.closed THEN k.company_id END, l.company_id) AS company_id, k.bands,
      CASE WHEN c.closed THEN k.released_at ELSE r.released_at END AS released_at
    FROM c CROSS JOIN app.onehr_gradeh_lines(wanted_cycle) l
    LEFT JOIN kept k ON k.employment_id = l.employment_id
    LEFT JOIN onehr_gradeh_release r ON r.tenant_id = c.t AND r.cycle_id = wanted_cycle AND r.company_id = l.company_id
    WHERE (wanted_employment IS NULL OR l.employment_id = wanted_employment)),
  mine AS (SELECT w.* FROM who w, c
    WHERE wanted_item IN ('gradeh.read', 'gradeh.download') AND (wanted_employment IS NULL OR wanted_item = 'gradeh.read')
      AND (w.released_at IS NOT NULL OR (NOT c.closed AND (c.super OR wanted_employment IS NOT NULL)))
      AND (c.super OR app.onehr_admin_ticked(wanted_item, w.employment_id)))
  SELECT m.employment_id, jsonb_build_object(
    'released', m.released_at, 'signed', b.signed_at, 'submitted', d.lm_submitted_at,
    'kept', CASE WHEN m.released_at IS NOT NULL THEN m.bands END,
    'lm', jsonb_build_object('perf', d.perf_band, 'pot', d.pot_band),
    'hod', (SELECT jsonb_object_agg(q.axis, COALESCE(
      (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = c.t AND h.cycle_id = wanted_cycle AND h.employment_id = m.employment_id AND h.axis = q.axis ORDER BY h.id DESC LIMIT 1),
      (SELECT g.band FROM onehr_gradeh_hod_agree g JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = g.tenant_id AND s.cycle_id = g.cycle_id AND s.signed_by = g.agreed_by AND s.stage = g.axis
        WHERE g.tenant_id = c.t AND g.cycle_id = wanted_cycle AND g.employment_id = m.employment_id AND g.axis = q.axis ORDER BY g.agreed_at DESC LIMIT 1)))
      FROM (VALUES ('perf'), ('pot')) q (axis)),
    'bu', (SELECT jsonb_object_agg(q.axis, COALESCE(
      (SELECT w.band FROM onehr_gradeh_bu_move w WHERE w.tenant_id = c.t AND w.cycle_id = wanted_cycle AND w.employment_id = m.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1),
      (SELECT f.band FROM onehr_gradeh_bu_band f WHERE f.tenant_id = c.t AND f.cycle_id = wanted_cycle AND f.company_id = m.company_id AND f.employment_id = m.employment_id AND f.axis = q.axis)))
      FROM (VALUES ('perf'), ('pot')) q (axis)),
    'final', (SELECT jsonb_object_agg(q.axis, (SELECT z.band FROM onehr_gradeh_final_move z WHERE z.tenant_id = c.t AND z.cycle_id = wanted_cycle
        AND z.employment_id = m.employment_id AND z.axis = q.axis ORDER BY z.id DESC LIMIT 1)) FROM (VALUES ('perf'), ('pot')) q (axis)),
    'perfRating', d.perf_rating, 'potScore', d.pot_score, 'achievements', d.b_achievements, 'strengths', d.b_strengths, 'development', d.b_development,
    'promo', d.promo_nominate, 'promoReason', d.promo_reason,
    'ackSelf', (SELECT a.acknowledged_at FROM onehr_gradeh_ack_self a WHERE a.tenant_id = c.t AND a.cycle_id = wanted_cycle AND a.employment_id = m.employment_id),
    'ackPerson', (SELECT a.talked_on FROM onehr_gradeh_ack_in_person a WHERE a.tenant_id = c.t AND a.cycle_id = wanted_cycle AND a.employment_id = m.employment_id),
    'title', (SELECT p.title FROM app.onehr_assignment a JOIN "position" p ON p.tenant_id = a.tenant_id AND p.id = a.position_id
      WHERE a.tenant_id = c.t AND a.employment_id = m.employment_id AND a.superseded_at IS NULL AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
        AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC, a.id LIMIT 1),
    'moves', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', v.stage, 'axis', v.axis, 'from', v.from_band, 'to', v.band, 'remark', v.remark, 'by',
        (SELECT n.full_name FROM app_user u JOIN person n ON n.tenant_id = u.tenant_id AND n.id = u.person_id WHERE u.tenant_id = c.t AND u.id = v.moved_by))
        ORDER BY v.moved_at, v.rank, v.id)
      FROM (SELECT 1 AS rank, 'hod' AS stage, x.id, x.axis, x.from_band, x.band, x.remark, x.moved_by, x.moved_at FROM onehr_gradeh_hod_move x WHERE x.tenant_id = c.t AND x.cycle_id = wanted_cycle AND x.employment_id = m.employment_id
        UNION ALL SELECT 2, 'bu', x.id, x.axis, x.from_band, x.band, x.remark, x.moved_by, x.moved_at FROM onehr_gradeh_bu_move x WHERE x.tenant_id = c.t AND x.cycle_id = wanted_cycle AND x.employment_id = m.employment_id
        UNION ALL SELECT 3, 'final', x.id, x.axis, x.from_band, x.band, x.remark, x.moved_by, x.moved_at FROM onehr_gradeh_final_move x WHERE x.tenant_id = c.t AND x.cycle_id = wanted_cycle AND x.employment_id = m.employment_id) v), '[]'::jsonb))
  FROM mine m CROSS JOIN c
  LEFT JOIN onehr_gradeh_record d ON d.tenant_id = c.t AND d.cycle_id = wanted_cycle AND d.employment_id = m.employment_id AND d.lm_submitted_at IS NOT NULL
  LEFT JOIN onehr_gradeh_bu_signoff b ON b.tenant_id = c.t AND b.cycle_id = wanted_cycle AND b.company_id = m.company_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_results(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_results(uuid, text, uuid) TO ai_hr_app;
