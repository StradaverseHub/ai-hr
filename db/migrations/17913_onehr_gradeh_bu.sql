-- Grade H, the BU CEO's review: one unit at a time, both parts signed off together.
-- The BU CEO reads and writes through the functions here and through nothing else. A line manager's band is given once that
-- appraisal is submitted, a head of department's band once that stage is submitted. Every move is kept; the latest one counts.
CREATE TABLE public.onehr_gradeh_bu_move (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  axis text NOT NULL CHECK (axis IN ('pot', 'perf')),
  from_band text NOT NULL,
  band text NOT NULL,
  remark text CHECK (char_length(btrim(remark)) BETWEEN 1 AND 5000),
  moved_by uuid NOT NULL REFERENCES public.app_user(id),
  moved_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_band <> band),
  CHECK ((axis = 'perf' AND band IN ('UA', 'BE', 'ME', 'AE', 'OU')) OR (axis = 'pot' AND band IN ('Low', 'Mid', 'High'))),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE INDEX onehr_gradeh_bu_move_latest ON public.onehr_gradeh_bu_move (tenant_id, cycle_id, employment_id, axis, id DESC);--> statement-breakpoint
CREATE TABLE public.onehr_gradeh_bu_signoff (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  people integer NOT NULL CHECK (people > 0),
  signed_by uuid NOT NULL REFERENCES public.app_user(id),
  signed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, cycle_id, company_id)
);--> statement-breakpoint
-- The band each person was signed off at. Nobody but the BU CEO who signed reads it before the results are released.
CREATE TABLE public.onehr_gradeh_bu_band (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  company_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  axis text NOT NULL CHECK (axis IN ('pot', 'perf')),
  band text NOT NULL,
  signed_by uuid NOT NULL REFERENCES public.app_user(id),
  PRIMARY KEY (tenant_id, cycle_id, company_id, employment_id, axis),
  CHECK ((axis = 'perf' AND band IN ('UA', 'BE', 'ME', 'AE', 'OU')) OR (axis = 'pot' AND band IN ('Low', 'Mid', 'High'))),
  FOREIGN KEY (tenant_id, cycle_id, company_id) REFERENCES public.onehr_gradeh_bu_signoff (tenant_id, cycle_id, company_id),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_bu_move ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_bu_move FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_bu_move FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_bu_move TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_bu_move_author ON public.onehr_gradeh_bu_move FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND moved_by = (SELECT app.current_user_id()));--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_bu_signoff ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_bu_signoff FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_bu_signoff FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_bu_signoff TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_bu_signoff_author ON public.onehr_gradeh_bu_signoff FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND signed_by = (SELECT app.current_user_id()));--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_bu_band ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_bu_band FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_bu_band FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_bu_band TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_bu_band_author ON public.onehr_gradeh_bu_band FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND signed_by = (SELECT app.current_user_id()));--> statement-breakpoint
-- The units whose BU CEO seat the signed-in person holds today, in seat order. An admin account has none.
CREATE FUNCTION app.onehr_gradeh_bu_units() RETURNS TABLE (company_id uuid, seat_order bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.company_id, row_number() OVER (ORDER BY min(s.valid_from), min(c.legal_name), s.company_id)
  FROM app_user u JOIN tenant_module m ON m.tenant_id = u.tenant_id AND m.module_code = 'performance' AND m.company_id IS NULL
    AND m.status IN ('active', 'trial') AND m.activated_at <= now() AND (m.expires_at IS NULL OR m.expires_at > now())
  JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  JOIN performance_leader_seat s ON s.tenant_id = e.tenant_id AND s.holder_employment_id = e.id AND s.seat_type::text = 'bu_ceo'
    AND s.ended_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  JOIN company c ON c.tenant_id = s.tenant_id AND c.id = s.company_id
  WHERE u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
    AND NOT EXISTS (SELECT 1 FROM role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id
      AND r.role::text IN ('super_admin', 'bg_admin', 'bu_admin'))
    AND NOT COALESCE((app.onehr_my_access() -> 'abilitiesOff') ? 'bu.gradeh', false)
    AND jsonb_array_length(COALESCE(app.onehr_my_access() #> '{adminRole,items}', '[]'::jsonb)) = 0
  GROUP BY s.company_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_units() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_units() FROM ai_hr_app;--> statement-breakpoint
-- The one rule for whose Grade H people the signed-in BU CEO reviews in a unit. Never their own record.
CREATE FUNCTION app.onehr_gradeh_bu_mine(wanted_cycle uuid, wanted_company uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.employment_id FROM onehr_gradeh_person p
  JOIN review_cycle c ON c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status IN ('open', 'calibration')
  JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.company_id = wanted_company AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
    AND wanted_company IN (SELECT u.company_id FROM app.onehr_gradeh_bu_units() u)
    AND NOT app.onehr_own_employment(p.employment_id)
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_mine(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_mine(uuid, uuid) FROM ai_hr_app;--> statement-breakpoint
-- For each person and part: is there a head of department to wait for, and have they submitted. There is none when nobody is
-- set, when it is the person, when they hold a BU CEO or BG CEO seat, or when they have no working account of their own.
CREATE FUNCTION app.onehr_gradeh_bu_hod(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, axis text, hod_name text, needed boolean, submitted boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.employment_id, x.axis, n.full_name::text, k.id IS NOT NULL, k.id IS NOT NULL AND EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s
      JOIN app_user u ON u.tenant_id = s.tenant_id AND u.id = s.signed_by
      WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.stage = x.axis AND u.person_id = k.person_id)
  FROM app.onehr_gradeh_bu_mine(wanted_cycle, wanted_company) m
  JOIN onehr_gradeh_person p ON p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = m.employment_id
  JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
  LEFT JOIN employment k ON k.tenant_id = p.tenant_id AND k.id = COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id FROM performance_hod_assignment h
      WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.ended_at IS NULL AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      ORDER BY h.valid_from DESC LIMIT 1))
    AND k.person_id <> e.person_id AND k.voided_at IS NULL AND (k.terminated_on IS NULL OR k.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    AND NOT EXISTS (SELECT 1 FROM employment j JOIN performance_leader_seat s ON s.tenant_id = j.tenant_id AND s.holder_employment_id = j.id
      WHERE j.tenant_id = k.tenant_id AND j.person_id = k.person_id AND s.seat_type::text IN ('bu_ceo', 'bg_ceo') AND s.ended_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
    AND EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = k.tenant_id AND u.person_id = k.person_id AND u.archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id
        AND r.role::text IN ('super_admin', 'bg_admin', 'bu_admin')))
  LEFT JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id
  CROSS JOIN (VALUES ('pot'), ('perf')) AS x(axis)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_hod(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_hod(uuid, uuid) FROM ai_hr_app;--> statement-breakpoint
-- One row per person and part. The BU CEO's move counts first, then the band signed off for the unit, then the head of
-- department's once that stage is submitted, then the submitted line manager's.
CREATE FUNCTION app.onehr_gradeh_bu_bands(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, axis text, lm_band text, hod_band text, bu_band text, moved boolean, remark text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT q.employment_id, q.axis, x.lm, COALESCE(v.band, g.band), COALESCE(b.band, f.band), b.id IS NOT NULL, b.remark
  FROM app.onehr_gradeh_bu_hod(wanted_cycle, wanted_company) q
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = q.employment_id
    AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE q.axis WHEN 'pot' THEN r.pot_band ELSE r.perf_band END AS lm) x
  LEFT JOIN LATERAL (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
    AND h.employment_id = q.employment_id AND h.axis = q.axis
    AND (q.submitted OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = h.tenant_id AND s.cycle_id = h.cycle_id
      AND s.signed_by = h.moved_by AND s.stage = h.axis)) ORDER BY h.id DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT k.band FROM onehr_gradeh_hod_agree k JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = k.tenant_id
      AND s.cycle_id = k.cycle_id AND s.signed_by = k.agreed_by AND s.stage = k.axis
    WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = q.employment_id AND k.axis = q.axis
    ORDER BY k.agreed_at DESC LIMIT 1) g ON true
  LEFT JOIN LATERAL (SELECT w.id, w.band, w.remark FROM onehr_gradeh_bu_move w WHERE w.tenant_id = app.current_tenant_id() AND w.cycle_id = wanted_cycle
    AND w.employment_id = q.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1) b ON true
  LEFT JOIN onehr_gradeh_bu_band f ON f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.company_id = wanted_company
    AND f.employment_id = q.employment_id AND f.axis = q.axis
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_bands(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_bands(uuid, uuid) FROM ai_hr_app;--> statement-breakpoint
-- What the BU CEO's page and sign-off read for one unit, or for their first unit when none is named. Null when it is not
-- their unit or has nobody. Only which curve applies is given, never the profit figure.
CREATE FUNCTION app.onehr_gradeh_bu_review(wanted_cycle uuid, wanted_company uuid) RETURNS jsonb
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
        'waiting', EXISTS (SELECT 1 FROM hods h WHERE h.employment_id = p.employment_id AND h.needed AND NOT h.submitted),
        'bands', (SELECT jsonb_object_agg(b.axis, jsonb_build_object('lm', b.lm_band, 'hod', b.hod_band, 'bu', b.bu_band, 'moved', b.moved, 'remark', b.remark))
          FROM bands b WHERE b.employment_id = p.employment_id)) ORDER BY p.name, p.employment_id) FROM people p),
    'unitCurve', COALESCE((SELECT CASE WHEN pct < 70 THEN 'negative' WHEN pct > 130 THEN 'positive' END FROM profit), 'normal'))
  FROM unit
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_review(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_review(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- One lock per unit and cycle: two open pages, or a BU CEO and a head of department, cannot pass each other.
CREATE FUNCTION app.onehr_gradeh_bu_lock(wanted_cycle uuid, wanted_company uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('onehr-gradeh-bu:' || wanted_cycle::text || ':' || wanted_company::text, 0))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_lock(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_lock(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_bu_writable(wanted_cycle uuid, wanted_company uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.onehr_gradeh_bu_units() u WHERE u.company_id = wanted_company) THEN RAISE EXCEPTION 'Not found.'; END IF;
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, wanted_company);
  IF EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
    AND s.company_id = wanted_company) THEN
    RAISE EXCEPTION 'This unit is signed off, so nothing changes now.';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_writable(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_writable(uuid, uuid) FROM ai_hr_app;--> statement-breakpoint
-- One person, both parts at once: a row for each part whose band changes. Returns the bands they had.
CREATE FUNCTION app.onehr_gradeh_bu_move(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid, wanted_perf text, wanted_pot text, wanted_remark text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE before jsonb; made integer;
BEGIN
  PERFORM app.onehr_gradeh_bu_writable(wanted_cycle, wanted_company);
  SELECT jsonb_object_agg(b.axis, COALESCE(b.bu_band, b.hod_band, b.lm_band, CASE b.axis WHEN 'pot' THEN 'Low' ELSE 'UA' END)) INTO before
    FROM app.onehr_gradeh_bu_bands(wanted_cycle, wanted_company) b WHERE b.employment_id = wanted_employment;
  IF before IS NULL THEN RAISE EXCEPTION 'That person isn''t in your unit.'; END IF;
  INSERT INTO onehr_gradeh_bu_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by)
  SELECT app.current_tenant_id(), wanted_cycle, wanted_employment, x.axis, before ->> x.axis, x.band, wanted_remark, app.current_user_id()
    FROM (VALUES ('pot', wanted_pot), ('perf', wanted_perf)) AS x(axis, band) WHERE x.band IS DISTINCT FROM before ->> x.axis;
  GET DIAGNOSTICS made = ROW_COUNT;
  IF made = 0 THEN RAISE EXCEPTION 'Nothing changed: pick a different band.'; END IF;
  RETURN before;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_move(uuid, uuid, uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_move(uuid, uuid, uuid, text, text, text) TO ai_hr_app;--> statement-breakpoint
-- wanted_bands is the pair of bands of every person the caller has just checked against the ratio. Anything else now is out of
-- date. Everyone's band is kept as it stands, the default where nobody gave one, and the unit is final from here.
CREATE FUNCTION app.onehr_gradeh_bu_sign(wanted_cycle uuid, wanted_company uuid, wanted_bands jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE present jsonb; total integer; waiting text;
BEGIN
  PERFORM app.onehr_gradeh_bu_writable(wanted_cycle, wanted_company);
  PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle
    AND r.employment_id IN (SELECT m.employment_id FROM app.onehr_gradeh_bu_mine(wanted_cycle, wanted_company) m) ORDER BY r.employment_id FOR SHARE;
  SELECT string_agg(DISTINCT h.hod_name, ', ') INTO waiting FROM app.onehr_gradeh_bu_hod(wanted_cycle, wanted_company) h WHERE h.needed AND NOT h.submitted;
  IF waiting IS NOT NULL THEN RAISE EXCEPTION 'Sign-off waits for the head of department''s review: %.', waiting; END IF;
  SELECT jsonb_object_agg(q.employment_id::text, q.bands), count(*) INTO present, total FROM (
    SELECT b.employment_id, jsonb_object_agg(b.axis, COALESCE(b.bu_band, b.hod_band, b.lm_band, CASE b.axis WHEN 'pot' THEN 'Low' ELSE 'UA' END)) AS bands
    FROM app.onehr_gradeh_bu_bands(wanted_cycle, wanted_company) b GROUP BY b.employment_id) q;
  IF total = 0 THEN RAISE EXCEPTION 'Nobody is on the Grade H list for this unit, so there is nothing to sign off.'; END IF;
  IF present IS DISTINCT FROM wanted_bands THEN RAISE EXCEPTION 'This page is out of date. Open it again.'; END IF;
  INSERT INTO onehr_gradeh_bu_signoff (tenant_id, cycle_id, company_id, people, signed_by)
  VALUES (app.current_tenant_id(), wanted_cycle, wanted_company, total, app.current_user_id());
  INSERT INTO onehr_gradeh_bu_band (tenant_id, cycle_id, company_id, employment_id, axis, band, signed_by)
  SELECT app.current_tenant_id(), wanted_cycle, wanted_company, p.key::uuid, b.key, b.value, app.current_user_id()
    FROM jsonb_each(present) p CROSS JOIN LATERAL jsonb_each_text(p.value) b;
  RETURN total;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_sign(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_sign(uuid, uuid, jsonb) TO ai_hr_app;--> statement-breakpoint
-- A signed-off unit is closed to the head of department too: no move and no tick for its people.
CREATE FUNCTION app.onehr_gradeh_unit_open(wanted_cycle uuid, wanted_employment uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE unit uuid;
BEGIN
  SELECT e.company_id INTO unit FROM employment e WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment;
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, unit);
  IF EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.company_id = unit) THEN
    RAISE EXCEPTION 'The BU CEO has signed off this unit, so nothing changes now.';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_unit_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_unit_open(uuid, uuid) FROM ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_move(wanted_cycle uuid, wanted_employment uuid, wanted_stage text, wanted_band text, wanted_remark text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE now_band record;
BEGIN
  PERFORM app.onehr_gradeh_hod_writable(wanted_cycle, wanted_stage);
  SELECT b.lm_band, b.hod_band INTO now_band FROM app.onehr_gradeh_hod_bands(wanted_cycle) b
    WHERE b.employment_id = wanted_employment AND b.axis = wanted_stage;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person isn''t in your department.'; END IF;
  PERFORM app.onehr_gradeh_unit_open(wanted_cycle, wanted_employment);
  IF COALESCE(now_band.hod_band, now_band.lm_band) IS NOT DISTINCT FROM wanted_band THEN
    RAISE EXCEPTION 'That is the band they already have, so there is nothing to change.';
  END IF;
  INSERT INTO onehr_gradeh_hod_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by)
  VALUES (app.current_tenant_id(), wanted_cycle, wanted_employment, wanted_stage, COALESCE(now_band.hod_band, now_band.lm_band), wanted_band,
    wanted_remark, app.current_user_id());
  RETURN COALESCE(now_band.hod_band, now_band.lm_band);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_agree(wanted_cycle uuid, wanted_employment uuid, wanted_stage text, wanted_on boolean) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE now_band record; agreed text;
BEGIN
  PERFORM app.onehr_gradeh_hod_writable(wanted_cycle, wanted_stage);
  SELECT b.lm_band, b.moved INTO now_band FROM app.onehr_gradeh_hod_bands(wanted_cycle) b
    WHERE b.employment_id = wanted_employment AND b.axis = wanted_stage;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person isn''t in your department.'; END IF;
  PERFORM app.onehr_gradeh_unit_open(wanted_cycle, wanted_employment);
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
