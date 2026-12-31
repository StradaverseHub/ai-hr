-- People rated on paper in the release. They count in their unit as submitted, acknowledged and complete, and a unit with nobody else
-- needs no sign-off. Their bands are never copied: they are read from the result that stands.

-- Who was in the unit at its release, so a closed year answers by that unit and not by today's. A take-back removes the unit's rows.
CREATE TABLE public.onehr_gradeh_release_offline (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  PRIMARY KEY (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE INDEX onehr_gradeh_release_offline_unit ON public.onehr_gradeh_release_offline (tenant_id, cycle_id, company_id);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_release_offline ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_release_offline FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_release_offline FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_release_offline TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_release_offline_super ON public.onehr_gradeh_release_offline FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- The one reader of a paper result that stands: the unit they are in today and their final bands. A later change to those bands is
-- read here and nowhere else. Someone on the list follows the appraisal, unless the cut-off is holding them off it. `counts` is
-- whether they are in their unit's figures: still here, and at grade H. Internal: every caller answers for who may read.
CREATE FUNCTION app.onehr_gradeh_offline_standing(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid)
  RETURNS TABLE (employment_id uuid, company_id uuid, perf text, pot text, counts boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.id, e.company_id, o.perf_band, o.pot_band,
    (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AND upper(btrim(COALESCE(g.name, ''))) = 'H'
  FROM onehr_gradeh_offline_result o
  JOIN employment e ON e.tenant_id = o.tenant_id AND e.id = o.employment_id AND e.voided_at IS NULL
  LEFT JOIN job_grade g ON g.tenant_id = e.tenant_id AND g.id = e.grade_id
  WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle AND o.status = 'current'
    AND (wanted_company IS NULL OR e.company_id = wanted_company) AND (wanted_employment IS NULL OR e.id = wanted_employment)
    AND (NOT EXISTS (SELECT 1 FROM onehr_gradeh_person p WHERE p.tenant_id = o.tenant_id AND p.cycle_id = o.cycle_id AND p.employment_id = o.employment_id)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = o.tenant_id AND h.cycle_id = o.cycle_id AND h.employment_id = o.employment_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_standing(uuid, uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_offline(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, name text, department text, perf text, pot text, self boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.id, n.full_name::text, a.department, o.perf, o.pot, app.onehr_own_employment(e.id)
  FROM app.onehr_gradeh_offline_standing(wanted_cycle, wanted_company, NULL) o
  JOIN review_cycle c ON c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status IN ('open', 'calibration')
  JOIN employment e ON e.tenant_id = c.tenant_id AND e.id = o.employment_id
  JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id
  LEFT JOIN LATERAL (SELECT d.name::text AS department FROM assignment s LEFT JOIN department d ON d.tenant_id = s.tenant_id AND d.id = s.department_id
    WHERE s.tenant_id = e.tenant_id AND s.employment_id = e.id AND s.superseded_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY s.valid_from DESC LIMIT 1) a ON true
  WHERE o.counts AND wanted_company IN (SELECT u.company_id FROM app.onehr_gradeh_bu_units() u)
  ORDER BY lower(n.full_name), e.id
$$;--> statement-breakpoint
-- `offline` is how many of the people were rated on paper. When that is everyone, there is nothing for a BU CEO to sign off.
DROP FUNCTION app.onehr_gradeh_release_state(uuid);--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_release_state(wanted_cycle uuid)
  RETURNS TABLE (company_id uuid, name text, people integer, submitted integer, acknowledged integer, complete integer, changed integer, signed_at timestamptz, seated boolean, released_at timestamptz, offline integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.legal_name::text, u.people, u.submitted, u.acknowledged, u.complete, u.changed, s.signed_at,
    EXISTS (SELECT 1 FROM performance_leader_seat b WHERE b.tenant_id = c.tenant_id AND b.company_id = c.id AND b.seat_type::text = 'bu_ceo' AND b.ended_at IS NULL
      AND b.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (b.valid_to IS NULL OR b.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)), r.released_at, u.offline
  FROM (SELECT p.company_id, count(*)::integer AS people, count(*) FILTER (WHERE p.submitted)::integer AS submitted, count(*) FILTER (WHERE p.submitted AND (p.offline
        OR EXISTS (SELECT 1 FROM onehr_gradeh_ack_self k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = p.employment_id)
        OR EXISTS (SELECT 1 FROM onehr_gradeh_ack_in_person k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = p.employment_id)))::integer AS acknowledged,
      count(*) FILTER (WHERE p.bands = 2)::integer AS complete, count(*) FILTER (WHERE p.final)::integer AS changed, count(*) FILTER (WHERE p.offline)::integer AS offline
    FROM (SELECT t.employment_id, t.company_id, count(t.band) AS bands, bool_or(t.final) AS final, bool_and(t.submitted) AS submitted, false AS offline
      FROM app.onehr_gradeh_standing(wanted_cycle, NULL, NULL) t GROUP BY t.employment_id, t.company_id
      UNION ALL SELECT o.employment_id, o.company_id, 2, false, true, true FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, NULL) o WHERE o.counts) p GROUP BY p.company_id) u
  JOIN company c ON c.tenant_id = app.current_tenant_id() AND c.id = u.company_id
  LEFT JOIN onehr_gradeh_bu_signoff s ON s.tenant_id = c.tenant_id AND s.cycle_id = wanted_cycle AND s.company_id = c.id
  LEFT JOIN onehr_gradeh_release r ON r.tenant_id = c.tenant_id AND r.cycle_id = wanted_cycle AND r.company_id = c.id
  WHERE app.onehr_ye_super()
  ORDER BY c.legal_name
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_release_state(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_release_state(uuid) TO ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_release(wanted_cycle uuid, wanted_companies uuid[], expected integer)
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
    IF st.signed_at IS NULL AND st.offline < st.people THEN RAISE EXCEPTION '% can''t be released yet: not signed off by the BU CEO.', st.name; END IF;
    IF st.complete < st.people THEN RAISE EXCEPTION '% can''t be released yet: % of % have no final band yet.', st.name, st.people - st.complete, st.people; END IF;
    total := total + st.people;
  END LOOP;
  IF total IS DISTINCT FROM expected THEN RAISE EXCEPTION 'The units ready to release changed since the page was drawn: look again.'; END IF;
  INSERT INTO onehr_gradeh_release_band (tenant_id, cycle_id, employment_id, axis, band, company_id)
    SELECT t, wanted_cycle, s.employment_id, s.axis, s.band, s.company_id FROM app.onehr_gradeh_standing(wanted_cycle, NULL, NULL) s WHERE s.company_id = ANY (units)
    ON CONFLICT DO NOTHING;
  INSERT INTO onehr_gradeh_release_offline (tenant_id, cycle_id, employment_id, company_id)
    SELECT t, wanted_cycle, o.employment_id, o.company_id FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, NULL) o WHERE o.counts AND o.company_id = ANY (units)
    ON CONFLICT DO NOTHING;
  INSERT INTO onehr_gradeh_release (tenant_id, cycle_id, company_id, people, released_by)
    SELECT t, wanted_cycle, l.company_id, count(*)::integer, app.current_user_id() FROM (
      SELECT n.company_id FROM app.onehr_gradeh_lines(wanted_cycle) n WHERE n.company_id = ANY (units)
      UNION ALL SELECT o.company_id FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, NULL) o WHERE o.counts AND o.company_id = ANY (units)) l GROUP BY l.company_id;
  -- Only people on the list are told: someone rated on paper gets no email.
  RETURN QUERY SELECT r.id, r.company_id, r.people, ARRAY(SELECT l.employment_id FROM app.onehr_gradeh_lines(wanted_cycle) l
      JOIN employment e ON e.tenant_id = t AND e.id = l.employment_id AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      WHERE l.company_id = r.company_id AND NOT EXISTS (SELECT 1 FROM domain_event v JOIN notification_delivery d ON d.tenant_id = v.tenant_id AND d.source_event_id = v.id
        WHERE v.tenant_id = t AND v.subject_employment_id = l.employment_id AND v.event_type = 'onehr.gradeh-result-to-person' AND v.payload ->> 'cycleId' = wanted_cycle::text
          AND (d.status::text = 'sent' OR d.status::text = 'pending' AND d.started_at IS NOT NULL)) ORDER BY l.employment_id)
    FROM onehr_gradeh_release r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.company_id = ANY (units) ORDER BY r.company_id;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_revoke(wanted_cycle uuid, wanted_company uuid) RETURNS integer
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
  DELETE FROM onehr_gradeh_release_offline k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.company_id = wanted_company;
  RETURN was;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released(wanted_cycle uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status = 'closed')
    THEN EXISTS (SELECT 1 FROM onehr_gradeh_release_band k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_employment)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_release_offline f WHERE f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.employment_id = wanted_employment)
    ELSE EXISTS (SELECT 1 FROM employment e JOIN onehr_gradeh_release r ON r.tenant_id = e.tenant_id AND r.cycle_id = wanted_cycle AND r.company_id = e.company_id
      WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment) END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released_band(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(CASE
    WHEN NOT app.onehr_gradeh_released(wanted_cycle, wanted_employment) THEN NULL
    WHEN EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status = 'closed') THEN
      CASE WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_admin_ticked('gradeh.read', wanted_employment) THEN
        (SELECT jsonb_object_agg(k.axis, k.band) FROM app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k) END
    WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super() THEN
      (SELECT jsonb_object_agg(s.axis, COALESCE(k.band, s.band)) FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
        LEFT JOIN app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k ON k.employment_id = s.employment_id AND k.axis = s.axis) END,
    -- Rated on paper: their own, or the super admin's to read. No other admin sees a paper result.
    CASE WHEN app.onehr_gradeh_released(wanted_cycle, wanted_employment) AND (app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super()) THEN
      (SELECT jsonb_build_object('perf', o.perf, 'pot', o.pot) FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, wanted_employment) o) END)
$$;--> statement-breakpoint
-- Their own page when they were rated on paper: their final bands, and only once their unit is released. A closed year
-- answers only when it was released to them. NULL: not theirs to read, or not rated on paper.
CREATE FUNCTION app.onehr_gradeh_offline_self(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('final', app.onehr_gradeh_released_band(wanted_cycle, wanted_employment))
  FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, wanted_employment) o
  JOIN review_cycle c ON c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle
  WHERE app.onehr_own_employment(wanted_employment)
    AND (c.status IN ('open', 'calibration') OR c.status = 'closed' AND app.onehr_gradeh_released(wanted_cycle, wanted_employment))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_self(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_offline_self(uuid, uuid) TO ai_hr_app;
