-- The BU CEO and the super admin move the bands of someone rated on paper. The recorded result is never changed: each move is kept
-- beside it and the latest one counts, the super admin's final band over the BU CEO's.
CREATE TABLE public.onehr_gradeh_offline_move (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  result_id uuid NOT NULL,
  stage text NOT NULL CHECK (stage IN ('bu', 'final')),
  axis text NOT NULL CHECK (axis IN ('pot', 'perf')),
  from_band text NOT NULL,
  band text NOT NULL,
  remark text CHECK (char_length(btrim(remark)) BETWEEN 1 AND 5000),
  moved_by uuid NOT NULL REFERENCES public.app_user(id),
  moved_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, result_id) REFERENCES public.onehr_gradeh_offline_result (tenant_id, id),
  CHECK (from_band <> band),
  CHECK (stage = 'bu' OR remark IS NOT NULL),
  CHECK (CASE axis WHEN 'perf' THEN band IN ('UA', 'BE', 'ME', 'AE', 'OU') ELSE band IN ('Low', 'Mid', 'High') END)
);--> statement-breakpoint
CREATE INDEX onehr_gradeh_offline_move_latest ON public.onehr_gradeh_offline_move (tenant_id, cycle_id, employment_id, stage, axis, id DESC);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_offline_move ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_offline_move FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_offline_move FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_offline_move TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_offline_move_super ON public.onehr_gradeh_offline_move FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- The moves that count: made on the result that stands, or on one it replaced. A result taken back ends its moves, so a later result
-- starts from its own bands. Internal: every caller answers for who may read.
CREATE FUNCTION app.onehr_gradeh_offline_moves(wanted_cycle uuid, wanted_employment uuid)
  RETURNS TABLE (id bigint, employment_id uuid, stage text, axis text, from_band text, band text, remark text, moved_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE chain AS (
    SELECT DISTINCT m.result_id AS first, o.id, o.status, o.replaced_by
    FROM onehr_gradeh_offline_move m JOIN onehr_gradeh_offline_result o ON o.tenant_id = m.tenant_id AND o.id = m.result_id
    WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND (wanted_employment IS NULL OR m.employment_id = wanted_employment)
    UNION
    SELECT c.first, o.id, o.status, o.replaced_by
    FROM chain c JOIN onehr_gradeh_offline_result o ON o.tenant_id = app.current_tenant_id() AND o.id = c.replaced_by
  )
  SELECT m.id, m.employment_id, m.stage, m.axis, m.from_band, m.band, m.remark, m.moved_at
  FROM chain c JOIN onehr_gradeh_offline_move m ON m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND m.result_id = c.first
  WHERE c.status = 'current' AND (wanted_employment IS NULL OR m.employment_id = wanted_employment)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_moves(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_offline_standing(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid)
  RETURNS TABLE (employment_id uuid, company_id uuid, perf text, pot text, counts boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH moved AS MATERIALIZED (
    SELECT DISTINCT ON (m.employment_id, m.axis) m.employment_id, m.axis, m.band FROM app.onehr_gradeh_offline_moves(wanted_cycle, wanted_employment) m
    ORDER BY m.employment_id, m.axis, (m.stage = 'final') DESC, m.id DESC
  )
  SELECT e.id, e.company_id, COALESCE(vf.band, o.perf_band), COALESCE(vt.band, o.pot_band),
    (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AND upper(btrim(COALESCE(g.name, ''))) = 'H'
  FROM onehr_gradeh_offline_result o
  JOIN employment e ON e.tenant_id = o.tenant_id AND e.id = o.employment_id AND e.voided_at IS NULL
  LEFT JOIN job_grade g ON g.tenant_id = e.tenant_id AND g.id = e.grade_id
  LEFT JOIN moved vf ON vf.employment_id = o.employment_id AND vf.axis = 'perf'
  LEFT JOIN moved vt ON vt.employment_id = o.employment_id AND vt.axis = 'pot'
  WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle AND o.status = 'current'
    AND (wanted_company IS NULL OR e.company_id = wanted_company) AND (wanted_employment IS NULL OR e.id = wanted_employment)
    AND (NOT EXISTS (SELECT 1 FROM onehr_gradeh_person p WHERE p.tenant_id = o.tenant_id AND p.cycle_id = o.cycle_id AND p.employment_id = o.employment_id)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = o.tenant_id AND h.cycle_id = o.cycle_id AND h.employment_id = o.employment_id))
$$;--> statement-breakpoint
-- `moved`: the parts whose band is not the recorded one. `final`: the super admin has set a band, so the BU CEO no longer moves them.
DROP FUNCTION app.onehr_gradeh_bu_offline(uuid, uuid);--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_bu_offline(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, name text, department text, perf text, pot text, self boolean, moved text[], final boolean, remarks jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH moves AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_offline_moves(wanted_cycle, NULL))
  SELECT e.id, n.full_name::text, a.department, o.perf, o.pot, app.onehr_own_employment(e.id),
    ARRAY(SELECT x.axis FROM (VALUES ('perf', o.perf, r.perf_band), ('pot', o.pot, r.pot_band)) x (axis, band, recorded) WHERE x.band <> x.recorded),
    EXISTS (SELECT 1 FROM moves m WHERE m.employment_id = e.id AND m.stage = 'final'),
    COALESCE((SELECT jsonb_object_agg(l.axis, l.remark) FROM (SELECT DISTINCT ON (m.axis) m.axis, m.remark FROM moves m
      WHERE m.employment_id = e.id AND m.stage = 'bu' ORDER BY m.axis, m.id DESC) l), '{}'::jsonb)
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
-- The one place a move is written. Internal: the caller has checked who may move, under the unit's lock.
CREATE FUNCTION app.onehr_gradeh_offline_move_add(wanted_cycle uuid, wanted_employment uuid, wanted_stage text, before jsonb, after jsonb, wanted_remark text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO onehr_gradeh_offline_move (tenant_id, cycle_id, employment_id, result_id, stage, axis, from_band, band, remark, moved_by)
    SELECT o.tenant_id, o.cycle_id, o.employment_id, o.id, wanted_stage, a.axis, before ->> a.axis, after ->> a.axis, NULLIF(btrim(wanted_remark), ''), app.current_user_id()
    FROM onehr_gradeh_offline_result o CROSS JOIN (VALUES ('pot'), ('perf')) a (axis)
    WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle AND o.employment_id = wanted_employment AND o.status = 'current'
      AND after ->> a.axis IS DISTINCT FROM before ->> a.axis;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nothing changed: pick a different band.'; END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_move_add(uuid, uuid, text, jsonb, jsonb, text) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The BU CEO's move, by the same rules as anyone else's in the unit. A unit with nobody on the list is the super admin's to move.
CREATE FUNCTION app.onehr_gradeh_bu_offline_move(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid, wanted_perf text, wanted_pot text, wanted_remark text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p record; before jsonb;
BEGIN
  PERFORM app.onehr_gradeh_bu_writable(wanted_cycle, wanted_company);
  PERFORM app.onehr_gradeh_offline_lock(wanted_cycle, wanted_employment);
  SELECT * INTO p FROM app.onehr_gradeh_bu_offline(wanted_cycle, wanted_company) o WHERE o.employment_id = wanted_employment;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person isn''t in your unit.'; END IF;
  IF p.self THEN RAISE EXCEPTION 'You can''t calibrate your own band. Your BG CEO does that.'; END IF;
  IF app.onehr_gradeh_released(wanted_cycle, wanted_employment) IS NOT FALSE THEN RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.'; END IF;
  IF p.final THEN RAISE EXCEPTION 'Group People set this person''s final band, so it can''t be moved here.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.onehr_gradeh_bu_mine(wanted_cycle, wanted_company)) THEN
    RAISE EXCEPTION 'Everyone in this unit was rated offline by Group People, so Group People moves them.';
  END IF;
  IF wanted_perf IS NULL OR wanted_pot IS NULL OR wanted_perf NOT IN ('UA', 'BE', 'ME', 'AE', 'OU') OR wanted_pot NOT IN ('Low', 'Mid', 'High') THEN
    RAISE EXCEPTION 'That is not a band.';
  END IF;
  before := jsonb_build_object('perf', p.perf, 'pot', p.pot);
  PERFORM app.onehr_gradeh_offline_move_add(wanted_cycle, wanted_employment, 'bu', before, jsonb_build_object('perf', wanted_perf, 'pot', wanted_pot), wanted_remark);
  RETURN before;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_offline_move(uuid, uuid, uuid, text, text, text) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_offline_move(uuid, uuid, uuid, text, text, text) TO ai_hr_app;--> statement-breakpoint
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
      'own', app.is_self_person(e.person_id), 'bands', jsonb_build_object('perf', o.perf, 'pot', o.pot),
      'moves', (SELECT COALESCE(jsonb_agg(jsonb_build_object('axis', m.axis, 'from', m.from_band, 'to', m.band, 'remark', m.remark, 'at', m.moved_at) ORDER BY m.id DESC), '[]')
        FROM app.onehr_gradeh_offline_moves(wanted_cycle, wanted_employment) m WHERE m.stage = 'final'))
      FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, wanted_employment) o
      JOIN employment e ON e.tenant_id = app.current_tenant_id() AND e.id = o.employment_id WHERE o.counts) END)
  FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
$$;--> statement-breakpoint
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
  -- An appraisal sent back at the same moment, then the unit: the locks a reopening and a sign-off take.
  PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment FOR UPDATE;
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, unit);
  PERFORM app.onehr_gradeh_offline_lock(wanted_cycle, wanted_employment);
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
