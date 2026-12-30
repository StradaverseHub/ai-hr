-- Grade H results are released a unit at a time, by the super admin only. A release keeps each person's final band on both axes as it
-- stood, so a setting changed later moves nothing. Taking it back removes the release and those kept bands; the super admin's own
-- changes stay. `id` names one release: a notice belongs to it and is worthless once it is taken back.
CREATE TABLE public.onehr_gradeh_release (
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  people integer NOT NULL CHECK (people > 0),
  released_by uuid NOT NULL REFERENCES public.app_user(id),
  released_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, cycle_id, company_id)
);--> statement-breakpoint
-- The unit is the one they were in at the release.
CREATE TABLE public.onehr_gradeh_release_band (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  axis text NOT NULL CHECK (axis IN ('pot', 'perf')),
  band text NOT NULL,
  company_id uuid NOT NULL REFERENCES public.company(id),
  PRIMARY KEY (tenant_id, cycle_id, employment_id, axis),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id),
  CHECK (CASE axis WHEN 'perf' THEN band IN ('UA', 'BE', 'ME', 'AE', 'OU') ELSE band IN ('Low', 'Mid', 'High') END)
);--> statement-breakpoint
CREATE INDEX onehr_gradeh_release_band_unit ON public.onehr_gradeh_release_band (tenant_id, cycle_id, company_id);--> statement-breakpoint
-- The super admin's final band. Every one is kept with its remark; the latest stands.
CREATE TABLE public.onehr_gradeh_final_move (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  axis text NOT NULL CHECK (axis IN ('pot', 'perf')),
  from_band text NOT NULL,
  band text NOT NULL,
  remark text NOT NULL CHECK (char_length(btrim(remark)) BETWEEN 1 AND 5000),
  moved_by uuid NOT NULL REFERENCES public.app_user(id),
  moved_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id),
  CHECK (from_band <> band),
  CHECK (CASE axis WHEN 'perf' THEN band IN ('UA', 'BE', 'ME', 'AE', 'OU') ELSE band IN ('Low', 'Mid', 'High') END)
);--> statement-breakpoint
CREATE INDEX onehr_gradeh_final_move_latest ON public.onehr_gradeh_final_move (tenant_id, cycle_id, employment_id, axis, id DESC);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_release ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_release FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_release FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_release TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_release_super ON public.onehr_gradeh_release FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_release_band ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_release_band FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_release_band FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_release_band TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_release_band_super ON public.onehr_gradeh_release_band FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_final_move ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_final_move FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_final_move FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_final_move TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_final_move_super ON public.onehr_gradeh_final_move FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- Released means the unit the person is in today has been released for this cycle.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released(wanted_cycle uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM employment e JOIN onehr_gradeh_release r ON r.tenant_id = e.tenant_id AND r.cycle_id = wanted_cycle AND r.company_id = e.company_id
    WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment)
$$;--> statement-breakpoint
-- The band that stands on each axis, highest first: the super admin's, the BU CEO's (moved, or agreed at the sign-off), the head of
-- department's (moved, or agreed once submitted), the line manager's. NULL while nothing is decided. Internal.
CREATE FUNCTION app.onehr_gradeh_standing(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid)
  RETURNS TABLE (employment_id uuid, company_id uuid, axis text, band text, final boolean, submitted boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.employment_id, l.company_id, q.axis, COALESCE(z.band, b.band, f.band, v.band, g.band, x.lm), z.band IS NOT NULL, r.employment_id IS NOT NULL
  FROM app.onehr_gradeh_lines(wanted_cycle) l CROSS JOIN (VALUES ('perf'), ('pot')) q (axis)
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = l.employment_id AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE q.axis WHEN 'pot' THEN r.pot_band ELSE r.perf_band END AS lm) x
  LEFT JOIN LATERAL (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
    AND h.employment_id = l.employment_id AND h.axis = q.axis ORDER BY h.id DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT k.band FROM onehr_gradeh_hod_agree k JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = k.tenant_id AND s.cycle_id = k.cycle_id
      AND s.signed_by = k.agreed_by AND s.stage = k.axis
    WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = l.employment_id AND k.axis = q.axis ORDER BY k.agreed_at DESC LIMIT 1) g ON true
  LEFT JOIN LATERAL (SELECT w.band FROM onehr_gradeh_bu_move w WHERE w.tenant_id = app.current_tenant_id() AND w.cycle_id = wanted_cycle
    AND w.employment_id = l.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1) b ON true
  LEFT JOIN onehr_gradeh_bu_band f ON f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.company_id = l.company_id
    AND f.employment_id = l.employment_id AND f.axis = q.axis
  LEFT JOIN LATERAL (SELECT m.band FROM onehr_gradeh_final_move m WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle
    AND m.employment_id = l.employment_id AND m.axis = q.axis ORDER BY m.id DESC LIMIT 1) z ON true
  WHERE (wanted_company IS NULL OR l.company_id = wanted_company) AND (wanted_employment IS NULL OR l.employment_id = wanted_employment)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_standing(uuid, uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The one reader of a released band: the person's own, or the super admin's. Nothing before the release, nothing once it is taken back.
CREATE FUNCTION app.onehr_gradeh_released_band(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN (app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super()) AND app.onehr_gradeh_released(wanted_cycle, wanted_employment) THEN
    (SELECT jsonb_object_agg(s.axis, COALESCE(k.band, s.band)) FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
      LEFT JOIN onehr_gradeh_release_band k ON k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = s.employment_id AND k.axis = s.axis) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_released_band(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_released_band(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- One row a unit with Grade H people, for the super admin's release page.
CREATE FUNCTION app.onehr_gradeh_release_state(wanted_cycle uuid)
  RETURNS TABLE (company_id uuid, name text, people integer, submitted integer, acknowledged integer, complete integer, changed integer, signed_at timestamptz, seated boolean, released_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.legal_name::text, u.people, u.submitted, u.acknowledged, u.complete, u.changed, s.signed_at,
    EXISTS (SELECT 1 FROM performance_leader_seat b WHERE b.tenant_id = c.tenant_id AND b.company_id = c.id AND b.seat_type::text = 'bu_ceo' AND b.ended_at IS NULL
      AND b.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (b.valid_to IS NULL OR b.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)), r.released_at
  FROM (SELECT p.company_id, count(*)::integer AS people, count(*) FILTER (WHERE p.submitted)::integer AS submitted, count(*) FILTER (WHERE p.submitted AND (
        EXISTS (SELECT 1 FROM onehr_gradeh_ack_self k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = p.employment_id)
        OR EXISTS (SELECT 1 FROM onehr_gradeh_ack_in_person k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = p.employment_id)))::integer AS acknowledged,
      count(*) FILTER (WHERE p.bands = 2)::integer AS complete, count(*) FILTER (WHERE p.final)::integer AS changed
    FROM (SELECT t.employment_id, t.company_id, count(t.band) AS bands, bool_or(t.final) AS final, bool_and(t.submitted) AS submitted
      FROM app.onehr_gradeh_standing(wanted_cycle, NULL, NULL) t GROUP BY t.employment_id, t.company_id) p GROUP BY p.company_id) u
  JOIN company c ON c.tenant_id = app.current_tenant_id() AND c.id = u.company_id
  LEFT JOIN onehr_gradeh_bu_signoff s ON s.tenant_id = c.tenant_id AND s.cycle_id = wanted_cycle AND s.company_id = c.id
  LEFT JOIN onehr_gradeh_release r ON r.tenant_id = c.tenant_id AND r.cycle_id = wanted_cycle AND r.company_id = c.id
  WHERE app.onehr_ye_super()
  ORDER BY c.legal_name
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_release_state(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_release_state(uuid) TO ai_hr_app;--> statement-breakpoint
-- Releases every unit given, or none. `expected` is how many people the page said this reaches. Returns each release and whom it has
-- to tell: still employed, and not told by email of an earlier release this cycle.
CREATE FUNCTION app.onehr_gradeh_release(wanted_cycle uuid, wanted_companies uuid[], expected integer)
  RETURNS TABLE (release_id uuid, company_id uuid, people integer, tell uuid[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE t uuid := app.current_tenant_id(); units uuid[]; c uuid; st record; total integer := 0;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin releases results.'; END IF;
  PERFORM 1 FROM review_cycle r WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO units FROM unnest(wanted_companies) x WHERE x IS NOT NULL;
  IF units IS NULL THEN RAISE EXCEPTION 'Pick a unit to release.'; END IF;
  FOREACH c IN ARRAY units LOOP PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, c); END LOOP;
  FOREACH c IN ARRAY units LOOP
    SELECT s.* INTO st FROM app.onehr_gradeh_release_state(wanted_cycle) s WHERE s.company_id = c;
    IF NOT FOUND THEN RAISE EXCEPTION 'That is not a unit with Grade H people.'; END IF;
    IF st.released_at IS NOT NULL THEN RAISE EXCEPTION '% is already released.', st.name; END IF;
    IF st.signed_at IS NULL THEN RAISE EXCEPTION '% can''t be released yet: not signed off by the BU CEO.', st.name; END IF;
    IF st.complete < st.people THEN RAISE EXCEPTION '% can''t be released yet: % of % have no final band yet.', st.name, st.people - st.complete, st.people; END IF;
    total := total + st.people;
  END LOOP;
  IF total IS DISTINCT FROM expected THEN RAISE EXCEPTION 'The units ready to release changed since the page was drawn: look again.'; END IF;
  INSERT INTO onehr_gradeh_release_band (tenant_id, cycle_id, employment_id, axis, band, company_id)
    SELECT t, wanted_cycle, s.employment_id, s.axis, s.band, s.company_id FROM app.onehr_gradeh_standing(wanted_cycle, NULL, NULL) s WHERE s.company_id = ANY (units)
    ON CONFLICT DO NOTHING;
  INSERT INTO onehr_gradeh_release (tenant_id, cycle_id, company_id, people, released_by)
    SELECT t, wanted_cycle, l.company_id, count(*)::integer, app.current_user_id() FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = ANY (units) GROUP BY l.company_id;
  RETURN QUERY SELECT r.id, r.company_id, r.people, ARRAY(SELECT l.employment_id FROM app.onehr_gradeh_lines(wanted_cycle) l
      JOIN employment e ON e.tenant_id = t AND e.id = l.employment_id AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      WHERE l.company_id = r.company_id AND NOT EXISTS (SELECT 1 FROM domain_event v JOIN notification_delivery d ON d.tenant_id = v.tenant_id AND d.source_event_id = v.id
        WHERE v.tenant_id = t AND v.subject_employment_id = l.employment_id AND v.event_type = 'onehr.gradeh-result-to-person' AND v.payload ->> 'cycleId' = wanted_cycle::text
          AND (d.status::text = 'sent' OR d.status::text = 'pending' AND d.started_at IS NOT NULL)) ORDER BY l.employment_id)
    FROM onehr_gradeh_release r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.company_id = ANY (units) ORDER BY r.company_id;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_release(uuid, uuid[], integer) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_release(uuid, uuid[], integer) TO ai_hr_app;--> statement-breakpoint
-- Takes one unit's release back: its people stop seeing the result at once, and the unit can change again. Returns how many it was for.
CREATE FUNCTION app.onehr_gradeh_revoke(wanted_cycle uuid, wanted_company uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); was integer;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin takes a release back.'; END IF;
  PERFORM 1 FROM review_cycle r WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, wanted_company);
  DELETE FROM onehr_gradeh_release r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.company_id = wanted_company RETURNING r.people INTO was;
  IF was IS NULL THEN RAISE EXCEPTION 'That unit is not released.'; END IF;
  DELETE FROM onehr_gradeh_release_band k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.company_id = wanted_company;
  RETURN was;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_revoke(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_revoke(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- One person as the super admin's final change shows them: the bands that stand, and every final change made.
CREATE FUNCTION app.onehr_gradeh_final_state(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN app.onehr_ye_super() AND count(*) > 0 THEN jsonb_build_object('submitted', bool_and(s.submitted),
    'released', app.onehr_gradeh_released(wanted_cycle, wanted_employment),
    'own', (SELECT app.is_self_person(e.person_id) FROM employment e WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment),
    'bands', COALESCE(app.onehr_gradeh_released_band(wanted_cycle, wanted_employment), jsonb_object_agg(s.axis, s.band)),
    'moves', (SELECT COALESCE(jsonb_agg(jsonb_build_object('axis', m.axis, 'from', m.from_band, 'to', m.band, 'remark', m.remark, 'at', m.moved_at) ORDER BY m.id DESC), '[]')
      FROM onehr_gradeh_final_move m WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND m.employment_id = wanted_employment)) END
  FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_final_state(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_final_state(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- The super admin's final change, before the release only: either axis or both, one remark, all or nothing. `seen` is the pair of bands
-- the page showed. Returns the bands before and after.
CREATE FUNCTION app.onehr_gradeh_final_change(wanted_cycle uuid, wanted_employment uuid, wanted_perf text, wanted_pot text, wanted_remark text, seen jsonb) RETURNS jsonb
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
  INSERT INTO onehr_gradeh_final_move (tenant_id, cycle_id, employment_id, axis, from_band, band, remark, moved_by)
    SELECT t, wanted_cycle, wanted_employment, a.axis, st -> 'bands' ->> a.axis, after ->> a.axis, btrim(wanted_remark), app.current_user_id()
    FROM (VALUES ('perf'), ('pot')) a (axis) WHERE after ->> a.axis IS DISTINCT FROM st -> 'bands' ->> a.axis;
  RETURN jsonb_build_object('before', st -> 'bands', 'after', after);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_final_change(uuid, uuid, text, text, text, jsonb) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_final_change(uuid, uuid, text, text, text, jsonb) TO ai_hr_app;--> statement-breakpoint
-- The day each cycle's first unit was released, for the settings page: its point values are fixed from then on.
CREATE FUNCTION app.onehr_gradeh_first_released() RETURNS TABLE (cycle_id uuid, released_on text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.cycle_id, to_char(min(r.released_at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'FMDD Mon YYYY') FROM onehr_gradeh_release r
  WHERE r.tenant_id = app.current_tenant_id() AND app.onehr_ye_super() GROUP BY r.cycle_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_first_released() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_first_released() TO ai_hr_app;--> statement-breakpoint
-- Whether a notice still has something behind it: that very release stands and still covers the person.
CREATE FUNCTION app.onehr_gradeh_notice_stands(wanted_release uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM onehr_gradeh_release r WHERE r.tenant_id = app.current_tenant_id() AND r.id = wanted_release
    AND app.onehr_gradeh_released(r.cycle_id, wanted_employment))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_notice_stands(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_notice_stands(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- Nothing in a released unit changes, an appraisal of someone who joined it later included.
CREATE FUNCTION app.onehr_gradeh_record_released() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app.onehr_gradeh_released(NEW.cycle_id, NEW.employment_id) THEN
    RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_record_released() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE TRIGGER onehr_gradeh_record_released BEFORE INSERT OR UPDATE ON public.onehr_gradeh_record
  FOR EACH ROW EXECUTE FUNCTION app.onehr_gradeh_record_released();--> statement-breakpoint
-- A final change counts as a move: re-working the bands leaves that axis alone.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_rework_list(wanted_cycle uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN app.onehr_ye_super() THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id', p.employment_id, 'route', p.route, 'version', r.version,
    'perfValue', r.perf_value, 'perfRating', r.perf_rating, 'perfBand', r.perf_band, 'potScore', r.pot_score, 'potBand', r.pot_band,
    'moved', (SELECT COALESCE(jsonb_agg(DISTINCT m.axis), '[]') FROM (
      SELECT h.axis FROM onehr_gradeh_hod_move h WHERE h.tenant_id = p.tenant_id AND h.cycle_id = p.cycle_id AND h.employment_id = p.employment_id
      UNION ALL SELECT b.axis FROM onehr_gradeh_bu_move b WHERE b.tenant_id = p.tenant_id AND b.cycle_id = p.cycle_id AND b.employment_id = p.employment_id
      UNION ALL SELECT z.axis FROM onehr_gradeh_final_move z WHERE z.tenant_id = p.tenant_id AND z.cycle_id = p.cycle_id AND z.employment_id = p.employment_id) m),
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
CREATE OR REPLACE FUNCTION app.onehr_gradeh_rework(wanted_cycle uuid, changes jsonb) RETURNS integer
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
        UNION ALL SELECT b.axis FROM onehr_gradeh_bu_move b WHERE b.tenant_id = r.tenant_id AND b.cycle_id = r.cycle_id AND b.employment_id = r.employment_id
        UNION ALL SELECT z.axis FROM onehr_gradeh_final_move z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = r.cycle_id AND z.employment_id = r.employment_id) m
      WHERE (m.axis = 'perf' AND c ? 'perfRating') OR (m.axis = 'pot' AND c ? 'potBand'));
  GET DIAGNOSTICS written = ROW_COUNT;
  RETURN written;
END $$;--> statement-breakpoint
-- The staff member's own page, with their final result once it is released.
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
  FROM (SELECT app.onehr_gradeh_self_route(wanted_cycle, wanted_employment) AS route) mine
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment
  WHERE mine.route IS NOT NULL
$$;
