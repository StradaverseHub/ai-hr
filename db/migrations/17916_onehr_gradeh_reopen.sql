-- Grade H: an admin sends back a submitted appraisal, a head of department's stage, or a BU CEO's sign-off.
-- One function writes all three and one function says what each would undo, so the box and the write can't differ.
-- What a fresh start removes is copied here first. The super admin alone reads the copy.
CREATE TABLE public.onehr_gradeh_reopen_copy (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  kind text NOT NULL CHECK (kind IN ('lm', 'hod', 'bu')),
  part text CHECK (part IN ('pot', 'perf', 'both')),
  target uuid NOT NULL,
  saved_by uuid REFERENCES public.app_user(id),
  reopened_by uuid NOT NULL REFERENCES public.app_user(id),
  saved jsonb NOT NULL,
  made_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'hod') = (part IS NOT NULL))
);--> statement-breakpoint
CREATE INDEX onehr_gradeh_reopen_copy_target ON public.onehr_gradeh_reopen_copy (tenant_id, cycle_id, kind, target);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_reopen_copy ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_reopen_copy FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_reopen_copy FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_reopen_copy TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_reopen_copy_super ON public.onehr_gradeh_reopen_copy FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- Everyone taking part, with their unit, their head of department's employment and that head's account.
CREATE FUNCTION app.onehr_gradeh_lines(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, company_id uuid, hod_employment_id uuid, hod_user uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.employment_id, l.company_id, l.hod, u.id
  FROM (SELECT p.employment_id, e.company_id, e.person_id, p.tenant_id, COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id
        FROM performance_hod_assignment h WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.ended_at IS NULL
          AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
        ORDER BY h.valid_from DESC LIMIT 1)) AS hod
      FROM onehr_gradeh_person p JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
      WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
        AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)) l
  LEFT JOIN employment he ON he.tenant_id = l.tenant_id AND he.id = l.hod AND he.person_id <> l.person_id
  LEFT JOIN app_user u ON u.tenant_id = he.tenant_id AND u.person_id = he.person_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_lines(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- A whole unit is the admin's when somebody in it takes part and every one of them is in the admin's scope.
CREATE FUNCTION app.onehr_gradeh_reopen_unit(wanted_cycle uuid, wanted_company uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT app.onehr_ye_super() OR COALESCE((SELECT bool_and(app.onehr_admin_ticked('gradeh.reopen', l.employment_id))
    FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = wanted_company), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_reopen_unit(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- What a reopen would undo, for the confirm box and for the write. Null when the target is not this admin's to reopen.
-- target: the person's employment (lm), the head of department's account (hod), the unit (bu).
CREATE FUNCTION app.onehr_gradeh_reopen_state(wanted_cycle uuid, wanted_kind text, wanted_target uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); out jsonb; units uuid[]; mine uuid[];
BEGIN
  IF wanted_kind = 'lm' THEN
    IF NOT EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.employment_id = wanted_target)
      OR NOT app.onehr_admin_ticked('gradeh.reopen', wanted_target) THEN RETURN NULL; END IF;
    SELECT jsonb_build_object('released', app.onehr_gradeh_released(wanted_cycle, wanted_target),
      'submittedAt', r.lm_submitted_at, 'version', r.version,
      'signerEmploymentId', (SELECT e.id FROM app_user u JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
        WHERE u.tenant_id = t AND u.id = r.lm_submitted_by ORDER BY e.voided_at NULLS FIRST, e.terminated_on DESC NULLS FIRST LIMIT 1),
      'acknowledged', EXISTS (SELECT 1 FROM onehr_gradeh_ack_self a WHERE a.tenant_id = t AND a.cycle_id = wanted_cycle AND a.employment_id = wanted_target)
        OR EXISTS (SELECT 1 FROM onehr_gradeh_ack_in_person a WHERE a.tenant_id = t AND a.cycle_id = wanted_cycle AND a.employment_id = wanted_target),
      'agreed', (SELECT count(*) FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle AND g.employment_id = wanted_target
        AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = g.agreed_by AND s.stage = g.axis)))
    INTO out FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target;
    RETURN COALESCE(out, jsonb_build_object('released', app.onehr_gradeh_released(wanted_cycle, wanted_target), 'submittedAt', NULL));
  ELSIF wanted_kind = 'hod' THEN
    SELECT array_agg(l.employment_id), array_agg(DISTINCT l.company_id) INTO mine, units
      FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.hod_user = wanted_target;
    IF NOT app.onehr_ye_super() AND (mine IS NULL OR EXISTS (SELECT 1 FROM unnest(mine) m WHERE NOT app.onehr_admin_ticked('gradeh.reopen', m))
      OR EXISTS (SELECT 1 FROM unnest(units) c WHERE NOT app.onehr_gradeh_reopen_unit(wanted_cycle, c))) THEN RETURN NULL; END IF;
    RETURN jsonb_build_object(
      'released', EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = ANY (units) AND app.onehr_gradeh_released(wanted_cycle, l.employment_id)),
      'signed', (SELECT COALESCE(jsonb_object_agg(s.stage, s.signed_at), '{}'::jsonb) FROM onehr_gradeh_hod_signoff s
        WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = wanted_target),
      'people', COALESCE(cardinality(mine), 0),
      'units', (SELECT COALESCE(jsonb_agg(jsonb_build_object('companyId', c.id, 'name', c.legal_name, 'signedAt', s.signed_at) ORDER BY c.legal_name), '[]'::jsonb)
        FROM onehr_gradeh_bu_signoff s JOIN company c ON c.tenant_id = s.tenant_id AND c.id = s.company_id
        WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.company_id = ANY (units)),
      'own', (SELECT jsonb_build_object('pot', jsonb_build_array(count(*) FILTER (WHERE axis = 'pot'), max(at) FILTER (WHERE axis = 'pot')),
          'perf', jsonb_build_array(count(*) FILTER (WHERE axis = 'perf'), max(at) FILTER (WHERE axis = 'perf')))
        FROM (SELECT axis, moved_at AS at FROM onehr_gradeh_hod_move WHERE tenant_id = t AND cycle_id = wanted_cycle AND moved_by = wanted_target AND employment_id = ANY (mine)
          UNION ALL SELECT axis, agreed_at FROM onehr_gradeh_hod_agree WHERE tenant_id = t AND cycle_id = wanted_cycle AND agreed_by = wanted_target AND employment_id = ANY (mine)) x));
  ELSIF wanted_kind = 'bu' THEN
    IF NOT EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = wanted_target)
      OR NOT app.onehr_gradeh_reopen_unit(wanted_cycle, wanted_target) THEN RETURN NULL; END IF;
    SELECT jsonb_build_object(
      'released', EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = wanted_target AND app.onehr_gradeh_released(wanted_cycle, l.employment_id)),
      'name', (SELECT c.legal_name FROM company c WHERE c.tenant_id = t AND c.id = wanted_target),
      'moves', (SELECT count(*) FROM onehr_gradeh_bu_move m JOIN app.onehr_gradeh_lines(wanted_cycle) l ON l.employment_id = m.employment_id AND l.company_id = wanted_target
        WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle),
      'signedAt', s.signed_at, 'signerEmploymentId', s.employment_id)
      INTO out FROM (SELECT 1) one LEFT JOIN (SELECT b.signed_at, (SELECT e.id FROM app_user u JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
          WHERE u.tenant_id = t AND u.id = b.signed_by ORDER BY e.voided_at NULLS FIRST, e.terminated_on DESC NULLS FIRST LIMIT 1) AS employment_id
        FROM onehr_gradeh_bu_signoff b WHERE b.tenant_id = t AND b.cycle_id = wanted_cycle AND b.company_id = wanted_target) s ON true;
    RETURN out;
  END IF;
  RAISE EXCEPTION 'That is not something to reopen.';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_reopen_state(uuid, text, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_reopen_state(uuid, text, uuid) TO ai_hr_app;--> statement-breakpoint
-- One person's page: their appraisal, each head of department of theirs who has submitted, and their unit's sign-off.
CREATE FUNCTION app.onehr_gradeh_reopen_levels(wanted_cycle uuid, wanted_employment uuid) RETURNS TABLE (kind text, target uuid, holder uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT 'lm', wanted_employment, NULL::uuid FROM onehr_gradeh_record r
    WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment AND r.lm_submitted_at IS NOT NULL
      AND app.onehr_admin_ticked('gradeh.reopen', wanted_employment)
  UNION ALL
  SELECT 'hod', l.hod_user, l.hod_employment_id FROM app.onehr_gradeh_lines(wanted_cycle) l
    WHERE l.employment_id = wanted_employment AND app.onehr_admin_ticked('gradeh.reopen', wanted_employment)
      AND EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.signed_by = l.hod_user)
  UNION ALL
  SELECT 'bu', l.company_id, NULL::uuid FROM app.onehr_gradeh_lines(wanted_cycle) l
    JOIN onehr_gradeh_bu_signoff s ON s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.company_id = l.company_id
    WHERE l.employment_id = wanted_employment AND app.onehr_admin_ticked('gradeh.reopen', wanted_employment)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_reopen_levels(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_reopen_levels(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- Who holds a unit's BU CEO seat today: whom a late pass goes to. Only for a unit the admin may reopen.
CREATE FUNCTION app.onehr_gradeh_reopen_ceos(wanted_cycle uuid, wanted_company uuid) RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.holder_employment_id FROM performance_leader_seat s
  WHERE s.tenant_id = app.current_tenant_id() AND s.company_id = wanted_company AND s.seat_type::text = 'bu_ceo' AND s.ended_at IS NULL
    AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AND app.onehr_gradeh_reopen_unit(wanted_cycle, wanted_company)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_reopen_ceos(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_reopen_ceos(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- The one writer. `seen` is the state the box showed: anything different now is refused. Returns that state.
CREATE FUNCTION app.onehr_gradeh_reopen(wanted_cycle uuid, wanted_kind text, wanted_target uuid, wanted_part text, seen jsonb, fresh boolean) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); me uuid := app.current_user_id(); now_state jsonb; stages text[]; units uuid[]; mine uuid[]; c uuid; saved jsonb;
BEGIN
  IF t IS NULL OR me IS NULL OR fresh IS NULL OR wanted_kind IS NULL OR wanted_kind NOT IN ('lm', 'hod', 'bu') THEN RAISE EXCEPTION 'That is not something to reopen.'; END IF;
  IF wanted_kind = 'hod' AND (wanted_part IS NULL OR wanted_part NOT IN ('pot', 'perf', 'both')) THEN
    RAISE EXCEPTION 'Say which part to reopen: Potential, Performance or both.';
  END IF;
  PERFORM 1 FROM review_cycle r WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  -- The same locks the leaders' own writers take, always in this order.
  IF wanted_kind = 'lm' THEN
    PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target FOR UPDATE;
  ELSIF wanted_kind = 'hod' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('onehr-gradeh-hod:' || wanted_cycle::text || ':' || wanted_target::text, 0));
    SELECT array_agg(DISTINCT l.company_id ORDER BY l.company_id), array_agg(l.employment_id) INTO units, mine
      FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.hod_user = wanted_target;
    FOREACH c IN ARRAY COALESCE(units, '{}') LOOP PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, c); END LOOP;
  ELSE
    PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, wanted_target);
  END IF;
  now_state := app.onehr_gradeh_reopen_state(wanted_cycle, wanted_kind, wanted_target);
  IF now_state IS NULL THEN
    IF wanted_kind = 'lm' THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
    RAISE EXCEPTION 'That sign-off reaches people outside your group or units, so you can''t reopen it.';
  END IF;
  IF (now_state ->> 'released')::boolean THEN RAISE EXCEPTION 'The results are out, so nothing in this cycle can be reopened.'; END IF;
  stages := CASE WHEN wanted_part = 'perf' THEN ARRAY['perf'] ELSE ARRAY['pot', 'perf'] END;
  IF wanted_kind IN ('lm', 'bu') AND now_state ->> 'submittedAt' IS NULL AND now_state ->> 'signedAt' IS NULL
    OR wanted_kind = 'hod' AND NOT (now_state -> 'signed') ?| stages THEN RAISE EXCEPTION 'Nothing to reopen: it has not been submitted.'; END IF;
  IF now_state IS DISTINCT FROM seen THEN RAISE EXCEPTION 'This page is out of date. Open it again.'; END IF;

  IF wanted_kind = 'lm' THEN
    IF fresh THEN
      SELECT jsonb_build_object('record', to_jsonb(r),
        'kpi', (SELECT COALESCE(jsonb_agg(to_jsonb(k)), '[]') FROM onehr_gradeh_kpi_entry k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_target),
        'ratings', (SELECT COALESCE(jsonb_agg(to_jsonb(k)), '[]') FROM onehr_gradeh_rating k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_target),
        'answers', (SELECT COALESCE(jsonb_agg(to_jsonb(k)), '[]') FROM onehr_gradeh_lp_answer k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_target))
        INTO saved FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target;
      INSERT INTO onehr_gradeh_reopen_copy (tenant_id, cycle_id, kind, target, saved_by, reopened_by, saved)
        SELECT t, wanted_cycle, 'lm', wanted_target, r.lm_submitted_by, me, saved FROM onehr_gradeh_record r
        WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target;
      UPDATE onehr_gradeh_kpi_entry SET lm_pct = NULL, lm_reason = NULL, lm_rating = NULL, lm_at = NULL
        WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
      DELETE FROM onehr_gradeh_rating WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
      DELETE FROM onehr_gradeh_lp_answer WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    END IF;
    DELETE FROM onehr_gradeh_ack_self WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    DELETE FROM onehr_gradeh_ack_in_person WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    UPDATE onehr_gradeh_record SET lm_submitted_at = NULL, lm_submitted_by = NULL, version = version + 1, updated_at = now(), updated_by = me,
        b_achievements = CASE WHEN NOT fresh THEN b_achievements END, b_strengths = CASE WHEN NOT fresh THEN b_strengths END,
        b_development = CASE WHEN NOT fresh THEN b_development END, promo_nominate = CASE WHEN NOT fresh THEN promo_nominate END,
        promo_reason = CASE WHEN NOT fresh THEN promo_reason END, conversation_held = conversation_held AND NOT fresh,
        perf_value = CASE WHEN NOT fresh THEN perf_value END, perf_rating = CASE WHEN NOT fresh THEN perf_rating END,
        perf_band = CASE WHEN NOT fresh THEN perf_band END, pot_score = CASE WHEN NOT fresh THEN pot_score END,
        pot_band = CASE WHEN NOT fresh THEN pot_band END
      WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    -- A tick was given on the old band. A head of department who has submitted that stage keeps theirs.
    DELETE FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle AND g.employment_id = wanted_target
      AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = g.agreed_by AND s.stage = g.axis);
    RETURN now_state;
  END IF;

  IF wanted_kind = 'bu' THEN
    units := ARRAY[wanted_target];
    SELECT array_agg(l.employment_id) INTO mine FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = wanted_target;
  END IF;
  IF fresh THEN
    IF wanted_kind = 'hod' THEN
      SELECT jsonb_build_object(
        'moves', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM onehr_gradeh_hod_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle
          AND m.moved_by = wanted_target AND m.axis = ANY (stages) AND m.employment_id = ANY (mine)),
        'agreed', (SELECT jsonb_agg(to_jsonb(g)) FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle
          AND g.agreed_by = wanted_target AND g.axis = ANY (stages) AND g.employment_id = ANY (mine))) INTO saved;
      DELETE FROM onehr_gradeh_hod_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle AND m.moved_by = wanted_target AND m.axis = ANY (stages) AND m.employment_id = ANY (mine);
      DELETE FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle AND g.agreed_by = wanted_target AND g.axis = ANY (stages) AND g.employment_id = ANY (mine);
    ELSE
      SELECT jsonb_build_object(
        'moves', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM onehr_gradeh_bu_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle AND m.employment_id = ANY (mine)),
        'agreed', (SELECT jsonb_agg(to_jsonb(b)) FROM onehr_gradeh_bu_band b WHERE b.tenant_id = t AND b.cycle_id = wanted_cycle AND b.company_id = wanted_target)) INTO saved;
      DELETE FROM onehr_gradeh_bu_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle AND m.employment_id = ANY (mine);
    END IF;
    -- Nothing removed, nothing to copy.
    IF jsonb_strip_nulls(saved) <> '{}'::jsonb THEN
      INSERT INTO onehr_gradeh_reopen_copy (tenant_id, cycle_id, kind, part, target, saved_by, reopened_by, saved)
        VALUES (t, wanted_cycle, wanted_kind, CASE WHEN wanted_kind = 'hod' THEN wanted_part END, wanted_target,
          CASE WHEN wanted_kind = 'hod' THEN wanted_target
            ELSE (SELECT s.signed_by FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.company_id = wanted_target) END, me, saved);
    END IF;
  END IF;
  IF wanted_kind = 'hod' THEN
    DELETE FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = wanted_target AND s.stage = ANY (stages);
  END IF;
  -- The agreed bands stand only while the unit is signed off; signing again writes them anew.
  DELETE FROM onehr_gradeh_bu_band b WHERE b.tenant_id = t AND b.cycle_id = wanted_cycle AND b.company_id = ANY (units);
  DELETE FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.company_id = ANY (units);
  RETURN now_state;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_reopen(uuid, text, uuid, text, jsonb, boolean) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_reopen(uuid, text, uuid, text, jsonb, boolean) TO ai_hr_app;
