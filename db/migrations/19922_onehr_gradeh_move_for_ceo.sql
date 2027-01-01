-- The super admin moves someone at the BU CEO's level for them, on the list or rated on paper. The move says so and names the BU CEO it
-- was made for; their page marks the band as set by Group People.
ALTER TABLE public.onehr_gradeh_bu_move ADD COLUMN on_behalf boolean NOT NULL DEFAULT false, ADD COLUMN for_user uuid REFERENCES public.app_user(id),
  ADD CONSTRAINT onehr_gradeh_bu_move_behalf CHECK (CASE WHEN on_behalf THEN remark IS NOT NULL ELSE for_user IS NULL END);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_offline_move ADD COLUMN on_behalf boolean NOT NULL DEFAULT false, ADD COLUMN for_user uuid REFERENCES public.app_user(id),
  ADD CONSTRAINT onehr_gradeh_offline_move_behalf CHECK (CASE WHEN on_behalf THEN remark IS NOT NULL AND stage = 'bu' ELSE for_user IS NULL END);--> statement-breakpoint
-- The super admin reaches every unit's list here; the BU CEO's own page still asks for their seat.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_mine(wanted_cycle uuid, wanted_company uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.employment_id FROM onehr_gradeh_person p
  JOIN review_cycle c ON c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status IN ('open', 'calibration')
  JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.company_id = wanted_company AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
    AND (wanted_company IN (SELECT u.company_id FROM app.onehr_gradeh_bu_units() u) OR app.onehr_ye_super())
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)
$$;--> statement-breakpoint
DROP FUNCTION app.onehr_gradeh_bu_bands(uuid, uuid);--> statement-breakpoint
-- `by_group`: the latest move was made by the super admin. Its remark is not given here.
CREATE FUNCTION app.onehr_gradeh_bu_bands(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, axis text, lm_band text, hod_band text, bu_band text, moved boolean, remark text, by_group boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT q.employment_id, q.axis, x.lm, v.band, COALESCE(b.band, f.band), b.id IS NOT NULL, CASE WHEN NOT b.on_behalf THEN b.remark END,
    COALESCE(b.on_behalf, false)
  FROM app.onehr_gradeh_bu_hod(wanted_cycle, wanted_company) q
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = q.employment_id
    AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE q.axis WHEN 'pot' THEN r.pot_band ELSE r.perf_band END AS lm) x
  LEFT JOIN app.onehr_gradeh_hod_level(wanted_cycle, NULL) v ON v.employment_id = q.employment_id AND v.axis = q.axis
  LEFT JOIN LATERAL (SELECT w.id, w.band, w.remark, w.on_behalf FROM onehr_gradeh_bu_move w WHERE w.tenant_id = app.current_tenant_id() AND w.cycle_id = wanted_cycle
    AND w.employment_id = q.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1) b ON true
  LEFT JOIN onehr_gradeh_bu_band f ON f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.company_id = wanted_company
    AND f.employment_id = q.employment_id AND f.axis = q.axis
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_bands(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The profit curve a unit is read against: its own figure, else its group's. Internal.
CREATE FUNCTION app.onehr_gradeh_unit_curve(wanted_cycle uuid, wanted_company uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE((SELECT CASE WHEN p.pct < 70 THEN 'negative' WHEN p.pct > 130 THEN 'positive' END
    FROM (SELECT f.achievement_pct AS pct FROM company c JOIN performance_assessment_profit_achievement f ON f.tenant_id = c.tenant_id
        AND f.cycle_id = wanted_cycle AND f.company_id IN (c.id, COALESCE(c.parent_company_id, c.id)) AND f.achievement_pct IS NOT NULL
      WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_company
      ORDER BY (f.company_id = c.id) DESC LIMIT 1) p), 'normal')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_unit_curve(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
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
  )
  SELECT jsonb_build_object(
    'units', (SELECT jsonb_agg(jsonb_build_object('companyId', u.company_id, 'name', u.name) ORDER BY u.seat_order) FROM units u),
    'companyId', unit.company_id, 'groupId', unit.group_id, 'name', unit.name,
    'signedAt', (SELECT s.signed_at FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.company_id = unit.company_id),
    'openHods', COALESCE((SELECT jsonb_agg(DISTINCT h.hod_name) FROM hods h WHERE h.needed AND NOT h.submitted), '[]'::jsonb),
    'people', COALESCE((SELECT jsonb_agg(jsonb_build_object('employmentId', p.employment_id, 'name', p.name, 'department', p.department, 'route', p.route,
        'perfRating', p.perf_rating, 'potScore', p.pot_score,
        'self', app.onehr_own_employment(p.employment_id),
        'waiting', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = p.employment_id AND h.needed AND NOT h.submitted),
        'bands', (SELECT jsonb_object_agg(b.axis, jsonb_build_object('lm', b.lm_band, 'hod', b.hod_band, 'bu', b.bu_band, 'moved', b.moved, 'remark', b.remark, 'byGroup', b.by_group,
            'final', (SELECT z.band FROM onehr_gradeh_final_move z WHERE z.tenant_id = app.current_tenant_id() AND z.cycle_id = wanted_cycle
              AND z.employment_id = b.employment_id AND z.axis = b.axis ORDER BY z.id DESC LIMIT 1),
            'hodOpen', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = b.employment_id AND h.axis = b.axis AND h.needed AND NOT h.submitted)))
          FROM bands b WHERE b.employment_id = p.employment_id)) ORDER BY p.name, p.employment_id) FROM people p), '[]'::jsonb),
    'unitCurve', app.onehr_gradeh_unit_curve(wanted_cycle, unit.company_id))
  FROM unit
$$;--> statement-breakpoint
DROP FUNCTION app.onehr_gradeh_offline_moves(uuid, uuid);--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_offline_moves(wanted_cycle uuid, wanted_employment uuid)
  RETURNS TABLE (id bigint, employment_id uuid, stage text, axis text, from_band text, band text, remark text, moved_at timestamptz, on_behalf boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE chain AS (
    SELECT DISTINCT m.result_id AS first, o.id, o.status, o.replaced_by
    FROM onehr_gradeh_offline_move m JOIN onehr_gradeh_offline_result o ON o.tenant_id = m.tenant_id AND o.id = m.result_id
    WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND (wanted_employment IS NULL OR m.employment_id = wanted_employment)
    UNION
    SELECT c.first, o.id, o.status, o.replaced_by
    FROM chain c JOIN onehr_gradeh_offline_result o ON o.tenant_id = app.current_tenant_id() AND o.id = c.replaced_by
  )
  SELECT m.id, m.employment_id, m.stage, m.axis, m.from_band, m.band, m.remark, m.moved_at, m.on_behalf
  FROM chain c JOIN onehr_gradeh_offline_move m ON m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND m.result_id = c.first
  WHERE c.status = 'current' AND (wanted_employment IS NULL OR m.employment_id = wanted_employment)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_moves(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
DROP FUNCTION app.onehr_gradeh_bu_offline(uuid, uuid);--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_bu_offline(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, name text, department text, perf text, pot text, self boolean, moved text[], final boolean, remarks jsonb, by_group text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH moves AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_offline_moves(wanted_cycle, NULL))
  SELECT e.id, n.full_name::text, a.department, o.perf, o.pot, app.onehr_own_employment(e.id),
    ARRAY(SELECT x.axis FROM (VALUES ('perf', o.perf, r.perf_band), ('pot', o.pot, r.pot_band)) x (axis, band, recorded) WHERE x.band <> x.recorded),
    EXISTS (SELECT 1 FROM moves m WHERE m.employment_id = e.id AND m.stage = 'final'),
    COALESCE((SELECT jsonb_object_agg(l.axis, l.remark) FROM (SELECT DISTINCT ON (m.axis) m.axis, CASE WHEN NOT m.on_behalf THEN m.remark END AS remark FROM moves m
      WHERE m.employment_id = e.id AND m.stage = 'bu' ORDER BY m.axis, m.id DESC) l), '{}'::jsonb),
    ARRAY(SELECT l.axis FROM (SELECT DISTINCT ON (m.axis) m.axis, m.on_behalf FROM moves m
      WHERE m.employment_id = e.id AND m.stage = 'bu' ORDER BY m.axis, m.id DESC) l WHERE l.on_behalf)
  FROM app.onehr_gradeh_offline_standing(wanted_cycle, wanted_company, NULL) o
  JOIN review_cycle c ON c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status IN ('open', 'calibration')
  JOIN onehr_gradeh_offline_result r ON r.tenant_id = c.tenant_id AND r.cycle_id = c.id AND r.employment_id = o.employment_id AND r.status = 'current'
  JOIN employment e ON e.tenant_id = c.tenant_id AND e.id = o.employment_id
  JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id
  LEFT JOIN LATERAL (SELECT d.name::text AS department FROM assignment s LEFT JOIN department d ON d.tenant_id = s.tenant_id AND d.id = s.department_id
    WHERE s.tenant_id = e.tenant_id AND s.employment_id = e.id AND s.superseded_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY s.valid_from DESC LIMIT 1) a ON true
  WHERE o.counts AND wanted_company IN (SELECT u.company_id FROM app.onehr_gradeh_bu_units() u)
  ORDER BY lower(n.full_name), e.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_offline(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_offline(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
DROP FUNCTION app.onehr_gradeh_offline_move_add(uuid, uuid, text, jsonb, jsonb, text);--> statement-breakpoint
-- Still the one place a move is written, now also for the BU CEO.
CREATE FUNCTION app.onehr_gradeh_offline_move_add(wanted_cycle uuid, wanted_employment uuid, wanted_stage text, before jsonb, after jsonb, wanted_remark text,
    for_ceo boolean DEFAULT false, ceo uuid DEFAULT NULL) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO onehr_gradeh_offline_move (tenant_id, cycle_id, employment_id, result_id, stage, axis, from_band, band, remark, moved_by, on_behalf, for_user)
    SELECT o.tenant_id, o.cycle_id, o.employment_id, o.id, wanted_stage, a.axis, before ->> a.axis, after ->> a.axis, NULLIF(btrim(wanted_remark), ''), app.current_user_id(), for_ceo, ceo
    FROM onehr_gradeh_offline_result o CROSS JOIN (VALUES ('pot'), ('perf')) a (axis)
    WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle AND o.employment_id = wanted_employment AND o.status = 'current'
      AND after ->> a.axis IS DISTINCT FROM before ->> a.axis;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nothing changed: pick a different band.'; END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_move_add(uuid, uuid, text, jsonb, jsonb, text, boolean, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- What the super admin sees before moving someone for the BU CEO: the bands at the BU CEO's level, and what the unit's talent boxes hold.
CREATE FUNCTION app.onehr_gradeh_for_ceo_state(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH who AS MATERIALIZED (
    SELECT e.id, e.company_id, c.legal_name::text AS unit, COALESCE(c.parent_company_id, c.id) AS group_id
    FROM employment e JOIN company c ON c.tenant_id = e.tenant_id AND c.id = e.company_id
    WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment AND app.onehr_ye_super()
      AND EXISTS (SELECT 1 FROM review_cycle r WHERE r.tenant_id = e.tenant_id AND r.id = wanted_cycle AND r.status IN ('open', 'calibration'))
  ), listed AS MATERIALIZED (
    SELECT b.employment_id, jsonb_object_agg(b.axis, COALESCE(b.bu_band, b.hod_band, b.lm_band, CASE b.axis WHEN 'pot' THEN 'Low' ELSE 'UA' END)) AS bands,
      COALESCE((SELECT jsonb_object_agg(z.axis, z.band) FROM (SELECT DISTINCT ON (f.axis) f.axis, f.band FROM onehr_gradeh_final_move f
        WHERE f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.employment_id = b.employment_id ORDER BY f.axis, f.id DESC) z), '{}'::jsonb) AS final
    FROM who, app.onehr_gradeh_bu_bands(wanted_cycle, who.company_id) b GROUP BY b.employment_id
  ), paper AS MATERIALIZED (
    SELECT o.employment_id, jsonb_build_object('perf', o.perf, 'pot', o.pot) AS bands
    FROM who, app.onehr_gradeh_offline_standing(wanted_cycle, who.company_id, NULL) o WHERE o.counts
  ), moves AS MATERIALIZED (SELECT m.* FROM who, app.onehr_gradeh_offline_moves(wanted_cycle, who.id) m),
  one AS (
    SELECT l.bands, false AS offline, l.final <> '{}'::jsonb AS final FROM listed l WHERE l.employment_id = wanted_employment
    UNION ALL
    SELECT p.bands, true, EXISTS (SELECT 1 FROM moves m WHERE m.stage = 'final') FROM paper p WHERE p.employment_id = wanted_employment
    ORDER BY 2 LIMIT 1
  )
  SELECT jsonb_build_object('own', app.onehr_own_employment(who.id), 'offline', one.offline, 'final', one.final, 'bands', one.bands,
    'companyId', who.company_id, 'groupId', who.group_id, 'unit', who.unit, 'curve', app.onehr_gradeh_unit_curve(wanted_cycle, who.company_id),
    'released', app.onehr_gradeh_released(wanted_cycle, who.id),
    'signed', EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.company_id = who.company_id),
    'pairs', (SELECT jsonb_agg(x.pair) FROM (SELECT l.bands || l.final AS pair FROM listed l UNION ALL SELECT p.bands FROM paper p) x),
    'moves', COALESCE((SELECT jsonb_agg(jsonb_build_object('axis', h.axis, 'from', h.from_band, 'to', h.band, 'remark', h.remark, 'at', h.moved_at) ORDER BY h.id DESC) FROM (
        SELECT w.id, w.axis, w.from_band, w.band, w.remark, w.moved_at FROM onehr_gradeh_bu_move w
          WHERE NOT one.offline AND w.on_behalf AND w.tenant_id = app.current_tenant_id() AND w.cycle_id = wanted_cycle AND w.employment_id = who.id
        UNION ALL
        SELECT m.id, m.axis, m.from_band, m.band, m.remark, m.moved_at FROM moves m WHERE one.offline AND m.on_behalf) h), '[]'::jsonb))
  FROM who CROSS JOIN one
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_for_ceo_state(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_for_ceo_state(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- The super admin moves someone at the BU CEO's level for them. Their seat and dates do not apply; the remark is required.
CREATE FUNCTION app.onehr_gradeh_for_ceo_move(wanted_cycle uuid, wanted_employment uuid, wanted_perf text, wanted_pot text, wanted_remark text, seen jsonb) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); unit uuid; ceo uuid; st jsonb; after jsonb;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin moves people for the BU CEO.'; END IF;
  PERFORM 1 FROM review_cycle r WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  IF char_length(btrim(COALESCE(wanted_remark, ''))) NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'Write the remark first.'; END IF;
  SELECT e.company_id INTO unit FROM employment e WHERE e.tenant_id = t AND e.id = wanted_employment;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
  -- The same locks in the same order as a change to the final band.
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, unit);
  PERFORM app.onehr_gradeh_offline_lock(wanted_cycle, wanted_employment);
  PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment FOR UPDATE;
  -- Moved to another unit while this waited: the lock held is the old unit's.
  IF NOT EXISTS (SELECT 1 FROM employment e WHERE e.tenant_id = t AND e.id = wanted_employment AND e.company_id = unit) THEN
    RAISE EXCEPTION 'This page is out of date. Open it again.';
  END IF;
  st := app.onehr_gradeh_for_ceo_state(wanted_cycle, wanted_employment);
  IF st IS NULL THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
  IF (st ->> 'own')::boolean THEN RAISE EXCEPTION 'You can''t calibrate your own band. Your BG CEO does that.'; END IF;
  IF (st ->> 'released')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.'; END IF;
  IF (st ->> 'signed')::boolean THEN RAISE EXCEPTION 'The BU CEO has signed off this unit, so nothing changes now.'; END IF;
  IF (st ->> 'final')::boolean THEN RAISE EXCEPTION 'Group People set this person''s final band, so it can''t be moved here.'; END IF;
  IF wanted_perf IS NOT NULL AND wanted_perf NOT IN ('UA', 'BE', 'ME', 'AE', 'OU') OR wanted_pot IS NOT NULL AND wanted_pot NOT IN ('Low', 'Mid', 'High') THEN
    RAISE EXCEPTION 'That is not a band this stage can set.';
  END IF;
  IF st -> 'bands' IS DISTINCT FROM seen THEN RAISE EXCEPTION 'This page is out of date. Open it again.'; END IF;
  after := (st -> 'bands') || jsonb_strip_nulls(jsonb_build_object('perf', wanted_perf, 'pot', wanted_pot));
  IF after = st -> 'bands' THEN RAISE EXCEPTION 'Nothing changed: pick a different band.'; END IF;
  -- Whose move it is: the unit's BU CEO today, or nobody while the seat is empty.
  SELECT u.id INTO ceo FROM performance_leader_seat s
    JOIN employment e ON e.tenant_id = s.tenant_id AND e.id = s.holder_employment_id AND e.voided_at IS NULL
      AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    JOIN app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id AND u.archived_at IS NULL
    WHERE s.tenant_id = t AND s.company_id = unit AND s.seat_type::text = 'bu_ceo' AND s.ended_at IS NULL
      AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    ORDER BY s.valid_from DESC, u.id LIMIT 1;
  IF (st ->> 'offline')::boolean THEN
    PERFORM app.onehr_gradeh_offline_move_add(wanted_cycle, wanted_employment, 'bu', st -> 'bands', after, wanted_remark, true, ceo);
  ELSE
    INSERT INTO onehr_gradeh_bu_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by, on_behalf, for_user)
      SELECT t, wanted_cycle, wanted_employment, a.axis, st -> 'bands' ->> a.axis, after ->> a.axis, btrim(wanted_remark), app.current_user_id(), true, ceo
      FROM (VALUES ('pot'), ('perf')) a (axis) WHERE after ->> a.axis IS DISTINCT FROM st -> 'bands' ->> a.axis;
  END IF;
  RETURN jsonb_build_object('before', st -> 'bands', 'after', after, 'forUser', ceo, 'offline', st -> 'offline');
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_for_ceo_move(uuid, uuid, text, text, text, jsonb) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_for_ceo_move(uuid, uuid, text, text, text, jsonb) TO ai_hr_app;
