-- Grade H, the head of department's review: potential first, then performance.
-- The head of department reads and writes through the functions here and through nothing else. The tables of the line
-- manager's appraisal stay closed to them: a line manager's bands are given only once that appraisal is submitted.
-- Every move is kept; the latest one counts.
CREATE TABLE public.onehr_gradeh_hod_move (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  axis text NOT NULL CHECK (axis IN ('pot', 'perf')),
  from_band text,
  band text NOT NULL,
  remark text NOT NULL CHECK (char_length(btrim(remark)) BETWEEN 1 AND 5000),
  moved_by uuid NOT NULL REFERENCES public.app_user(id),
  moved_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_band IS DISTINCT FROM band),
  CHECK ((axis = 'perf' AND band IN ('UA', 'BE', 'ME', 'AE', 'OU')) OR (axis = 'pot' AND band IN ('Low', 'Mid', 'High'))),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE INDEX onehr_gradeh_hod_move_latest ON public.onehr_gradeh_hod_move (tenant_id, cycle_id, employment_id, axis, id DESC);--> statement-breakpoint
-- lm_band is the line manager's band the tick was given on: before the stage is signed, a later change makes the tick stale.
CREATE TABLE public.onehr_gradeh_hod_agree (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  axis text NOT NULL CHECK (axis IN ('pot', 'perf')),
  lm_band text,
  band text NOT NULL,
  agreed_by uuid NOT NULL REFERENCES public.app_user(id),
  agreed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, cycle_id, employment_id, axis, agreed_by),
  CHECK ((axis = 'perf' AND band IN ('UA', 'BE', 'ME', 'AE', 'OU')) OR (axis = 'pot' AND band IN ('Low', 'Mid', 'High'))),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE TABLE public.onehr_gradeh_hod_signoff (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  signed_by uuid NOT NULL REFERENCES public.app_user(id),
  stage text NOT NULL CHECK (stage IN ('pot', 'perf')),
  people integer NOT NULL CHECK (people > 0),
  signed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, cycle_id, signed_by, stage)
);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_hod_move ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_hod_move FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_hod_move FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_hod_move TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_hod_move_author ON public.onehr_gradeh_hod_move FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND moved_by = (SELECT app.current_user_id()));--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_hod_agree ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_hod_agree FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_hod_agree FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_hod_agree TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_hod_agree_author ON public.onehr_gradeh_hod_agree FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND agreed_by = (SELECT app.current_user_id()));--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_hod_signoff ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_hod_signoff FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_hod_signoff FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_hod_signoff TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_hod_signoff_author ON public.onehr_gradeh_hod_signoff FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND signed_by = (SELECT app.current_user_id()));--> statement-breakpoint
-- A current BU CEO or BG CEO seat, under any employment of the same person, takes the role away. A calibrator keeps it.
CREATE FUNCTION app.onehr_gradeh_hod_role() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app_user u JOIN tenant_module m ON m.tenant_id = u.tenant_id AND m.module_code = 'performance' AND m.company_id IS NULL
      AND m.status IN ('active', 'trial') AND m.activated_at <= now() AND (m.expires_at IS NULL OR m.expires_at > now())
    WHERE u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
      AND NOT EXISTS (SELECT 1 FROM role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id
        AND r.role::text IN ('super_admin', 'bg_admin', 'bu_admin'))
      AND NOT EXISTS (SELECT 1 FROM employment e JOIN performance_leader_seat s ON s.tenant_id = e.tenant_id AND s.holder_employment_id = e.id
        WHERE e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND s.seat_type::text IN ('bu_ceo', 'bg_ceo') AND s.ended_at IS NULL
          AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)))
    AND NOT COALESCE((app.onehr_my_access() -> 'abilitiesOff') ? 'hod.gradeh', false)
    AND jsonb_array_length(COALESCE(app.onehr_my_access() #> '{adminRole,items}', '[]'::jsonb)) = 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_role() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hod_role() TO ai_hr_app;--> statement-breakpoint
-- The one rule for whose Grade H people the signed-in head of department reviews. Never their own record.
CREATE FUNCTION app.onehr_gradeh_hod_mine(wanted_cycle uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT e.id FROM app_user u JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
    WHERE (SELECT app.onehr_gradeh_hod_role()) AND u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id()
      AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  )
  SELECT p.employment_id FROM onehr_gradeh_person p
  JOIN review_cycle c ON c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status IN ('open', 'calibration')
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
    AND COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id FROM performance_hod_assignment h
      WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.ended_at IS NULL
        AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      ORDER BY h.valid_from DESC LIMIT 1)) IN (SELECT me.id FROM me)
    AND NOT app.onehr_own_employment(p.employment_id)
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_mine(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_mine(uuid) FROM ai_hr_app;--> statement-breakpoint
-- One row per person and part: the submitted line manager's band, the head of department's own band, and how it came about.
-- A move counts first, then an agreed band (a tick given on another line manager's band is stale until the stage is signed).
CREATE FUNCTION app.onehr_gradeh_hod_bands(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, axis text, lm_band text, hod_band text, moved boolean, agreed boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.employment_id, x.axis, x.lm, COALESCE(v.band, g.band), v.band IS NOT NULL, v.band IS NULL AND g.band IS NOT NULL
  FROM app.onehr_gradeh_hod_mine(wanted_cycle) m
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = m.employment_id
    AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (VALUES ('pot', r.pot_band), ('perf', r.perf_band)) AS x(axis, lm)
  LEFT JOIN LATERAL (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
    AND h.employment_id = m.employment_id AND h.axis = x.axis AND h.moved_by = app.current_user_id() ORDER BY h.id DESC LIMIT 1) v ON true
  LEFT JOIN onehr_gradeh_hod_agree g ON g.tenant_id = app.current_tenant_id() AND g.cycle_id = wanted_cycle AND g.employment_id = m.employment_id
    AND g.axis = x.axis AND g.agreed_by = app.current_user_id()
    AND (g.lm_band IS NOT DISTINCT FROM x.lm OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = g.tenant_id
      AND s.cycle_id = g.cycle_id AND s.signed_by = g.agreed_by AND s.stage = g.axis))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_bands(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_bands(uuid) FROM ai_hr_app;--> statement-breakpoint
-- What the head of department's page and submit read. Null when they have nobody. The curve is that of the first person's
-- unit: its own profit figure first, else its business group's. Only which curve applies is given, never the figure.
CREATE FUNCTION app.onehr_gradeh_hod_review(wanted_cycle uuid) RETURNS jsonb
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
    'signed', (SELECT COALESCE(jsonb_object_agg(s.stage, s.signed_at), '{}'::jsonb) FROM onehr_gradeh_hod_signoff s
      WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.signed_by = app.current_user_id()),
    'unitCurve', COALESCE((SELECT CASE WHEN pct < 70 THEN 'negative' WHEN pct > 130 THEN 'positive' END FROM profit), 'normal'))
  WHERE EXISTS (SELECT 1 FROM people)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_review(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hod_review(uuid) TO ai_hr_app;--> statement-breakpoint
-- The writers take one lock per head of department and cycle, so two open pages cannot pass each other.
CREATE FUNCTION app.onehr_gradeh_hod_lock(wanted_cycle uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('onehr-gradeh-hod:' || wanted_cycle::text || ':' || app.current_user_id()::text, 0))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_lock(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hod_lock(uuid) TO ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_hod_writable(wanted_cycle uuid, wanted_stage text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF wanted_stage IS NULL OR wanted_stage NOT IN ('pot', 'perf') THEN RAISE EXCEPTION 'That is not a stage.'; END IF;
  PERFORM app.onehr_gradeh_hod_lock(wanted_cycle);
  IF EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
    AND s.signed_by = app.current_user_id() AND s.stage = wanted_stage) THEN
    RAISE EXCEPTION 'You have submitted %, so it can''t change now.', CASE wanted_stage WHEN 'pot' THEN 'potential' ELSE 'performance' END;
  END IF;
  IF wanted_stage = 'perf' AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = app.current_tenant_id()
    AND s.cycle_id = wanted_cycle AND s.signed_by = app.current_user_id() AND s.stage = 'pot') THEN
    RAISE EXCEPTION 'Submit Grade H potential first: performance opens after it.';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_writable(uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_writable(uuid, text) FROM ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_hod_move(wanted_cycle uuid, wanted_employment uuid, wanted_stage text, wanted_band text, wanted_remark text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE now_band record;
BEGIN
  PERFORM app.onehr_gradeh_hod_writable(wanted_cycle, wanted_stage);
  SELECT b.lm_band, b.hod_band INTO now_band FROM app.onehr_gradeh_hod_bands(wanted_cycle) b
    WHERE b.employment_id = wanted_employment AND b.axis = wanted_stage;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person isn''t in your department.'; END IF;
  IF COALESCE(now_band.hod_band, now_band.lm_band) IS NOT DISTINCT FROM wanted_band THEN
    RAISE EXCEPTION 'That is the band they already have, so there is nothing to change.';
  END IF;
  INSERT INTO onehr_gradeh_hod_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by)
  VALUES (app.current_tenant_id(), wanted_cycle, wanted_employment, wanted_stage, COALESCE(now_band.hod_band, now_band.lm_band), wanted_band,
    wanted_remark, app.current_user_id());
  RETURN COALESCE(now_band.hod_band, now_band.lm_band);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_move(uuid, uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hod_move(uuid, uuid, text, text, text) TO ai_hr_app;--> statement-breakpoint
-- A tick agrees the line manager's band, or the band shown by default when there is none. A moved person keeps the move.
CREATE FUNCTION app.onehr_gradeh_hod_agree(wanted_cycle uuid, wanted_employment uuid, wanted_stage text, wanted_on boolean) RETURNS text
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
  IF wanted_on IS NOT TRUE THEN RETURN NULL; END IF;
  agreed := COALESCE(now_band.lm_band, CASE wanted_stage WHEN 'pot' THEN 'Low' ELSE 'UA' END);
  INSERT INTO onehr_gradeh_hod_agree (tenant_id, cycle_id, employment_id, axis, lm_band, band, agreed_by)
  VALUES (app.current_tenant_id(), wanted_cycle, wanted_employment, wanted_stage, now_band.lm_band, agreed, app.current_user_id());
  RETURN agreed;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_agree(uuid, uuid, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hod_agree(uuid, uuid, text, boolean) TO ai_hr_app;--> statement-breakpoint
-- wanted_bands is the band of every person the caller has just checked against the curve. Anything else now is out of date.
-- People nobody touched are agreed at the line manager's band, and the stage is final from here.
CREATE FUNCTION app.onehr_gradeh_hod_sign(wanted_cycle uuid, wanted_stage text, wanted_bands jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE present jsonb; total integer;
BEGIN
  PERFORM app.onehr_gradeh_hod_writable(wanted_cycle, wanted_stage);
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_sign(uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hod_sign(uuid, text, jsonb) TO ai_hr_app;
