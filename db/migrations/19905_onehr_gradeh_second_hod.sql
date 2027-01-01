-- Grade H, a second head of department: both review the whole person, and the split is the weight of each one's call.
-- hod_split is the first head's share, 10 to 90 in tens; the second has the rest.
ALTER TABLE public.onehr_gradeh_person ADD COLUMN hod2_employment_id uuid REFERENCES public.employment(id);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_person ADD COLUMN hod_split smallint;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_person ADD CONSTRAINT onehr_gradeh_person_hod2 CHECK (
  (hod2_employment_id IS NULL) = (hod_split IS NULL) AND hod_split IN (10, 20, 30, 40, 50, 60, 70, 80, 90)
  AND hod2_employment_id IS DISTINCT FROM employment_id AND hod2_employment_id IS DISTINCT FROM hod_employment_id
  OR hod2_employment_id IS NULL AND hod_split IS NULL);--> statement-breakpoint
-- The pair is set by its own writer only, never while adding someone to the list.
ALTER POLICY onehr_gradeh_person_add ON public.onehr_gradeh_person
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND added_by = (SELECT app.current_user_id())
    AND hod2_employment_id IS NULL AND hod_split IS NULL
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.people', false))));--> statement-breakpoint
-- THE switch: a second head of department can be set only once the BU CEO, reopen, release and results read both calls.
CREATE FUNCTION app.onehr_gradeh_two_hods_ready() RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT false $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_two_hods_ready() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- THE rule for who reviews a person as head of department, and with what share. A head counts when they are still employed, are not
-- the person, hold no BU CEO or BG CEO seat and have a member's account. Two count: the split and the rest. One counts: 100. None: no row.
CREATE FUNCTION app.onehr_gradeh_hods(wanted_cycle uuid)
  RETURNS TABLE (employment_id uuid, slot integer, hod_employment_id uuid, hod_person_id uuid, hod_name text, share integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH pick AS (
    SELECT p.employment_id, p.tenant_id, p.hod2_employment_id AS second, p.hod_split, COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id
      FROM performance_hod_assignment h WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.ended_at IS NULL
        AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      ORDER BY h.valid_from DESC LIMIT 1)) AS first
    FROM onehr_gradeh_person p WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
  ), live AS (
    SELECT DISTINCT ON (i.employment_id, k.person_id) i.employment_id, x.slot, k.id, k.person_id, n.full_name::text AS name,
      CASE x.slot WHEN 1 THEN COALESCE(i.hod_split, 100) ELSE 100 - i.hod_split END AS share
    FROM pick i CROSS JOIN LATERAL (VALUES (1, i.first), (2, i.second)) AS x(slot, hod)
    JOIN employment e ON e.tenant_id = i.tenant_id AND e.id = i.employment_id
    JOIN employment k ON k.tenant_id = i.tenant_id AND k.id = x.hod AND k.person_id <> e.person_id AND k.voided_at IS NULL
      AND (k.terminated_on IS NULL OR k.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id
    WHERE NOT EXISTS (SELECT 1 FROM employment j JOIN performance_leader_seat s ON s.tenant_id = j.tenant_id AND s.holder_employment_id = j.id
        WHERE j.tenant_id = k.tenant_id AND j.person_id = k.person_id AND s.seat_type::text IN ('bu_ceo', 'bg_ceo') AND s.ended_at IS NULL
          AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
      AND EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = k.tenant_id AND u.person_id = k.person_id AND u.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id
          AND r.role::text IN ('super_admin', 'bg_admin', 'bu_admin')))
    ORDER BY i.employment_id, k.person_id, x.slot
  )
  SELECT l.employment_id, l.slot, l.id, l.person_id, l.name,
    CASE WHEN count(*) OVER (PARTITION BY l.employment_id) = 1 THEN 100 ELSE l.share END FROM live l
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hods(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Whose Grade H people the signed-in head of department reviews: as the first or the second head, the whole person either way.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_mine(wanted_cycle uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT e.id FROM app_user u JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
    WHERE (SELECT app.onehr_gradeh_hod_role()) AND u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id()
      AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  )
  SELECT DISTINCT k.employment_id FROM app.onehr_gradeh_hods(wanted_cycle) k
  JOIN review_cycle c ON c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status IN ('open', 'calibration')
  WHERE k.hod_employment_id IN (SELECT me.id FROM me) AND NOT app.onehr_own_employment(k.employment_id)
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = c.tenant_id AND x.cycle_id = c.id AND x.employment_id = k.employment_id)
$$;--> statement-breakpoint
-- With one head of department the latest move counts whoever made it, as before. With a second one set, each head reads their own call.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_bands(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, axis text, lm_band text, hod_band text, moved boolean, agreed boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.employment_id, x.axis, x.lm, COALESCE(v.band, g.band), v.band IS NOT NULL, v.band IS NULL AND g.band IS NOT NULL
  FROM app.onehr_gradeh_hod_mine(wanted_cycle) m
  JOIN onehr_gradeh_person p ON p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = m.employment_id
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = m.employment_id
    AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (VALUES ('pot', r.pot_band), ('perf', r.perf_band)) AS x(axis, lm)
  LEFT JOIN LATERAL (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
    AND h.employment_id = m.employment_id AND h.axis = x.axis AND (p.hod2_employment_id IS NULL OR h.moved_by = app.current_user_id())
    ORDER BY h.id DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT k.band FROM onehr_gradeh_hod_agree k WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle
    AND k.employment_id = m.employment_id AND k.axis = x.axis AND (p.hod2_employment_id IS NULL OR k.agreed_by = app.current_user_id())
    AND ((k.agreed_by = app.current_user_id() AND k.lm_band IS NOT DISTINCT FROM x.lm)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = k.tenant_id AND s.cycle_id = k.cycle_id
        AND s.signed_by = k.agreed_by AND s.stage = k.axis))
    ORDER BY (k.agreed_by = app.current_user_id()) DESC, k.agreed_at DESC LIMIT 1) g ON true
$$;--> statement-breakpoint
-- For the BU CEO: one row per person and part. With two heads of department the stage is in once both have submitted it.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_hod(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, axis text, hod_name text, needed boolean, submitted boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.employment_id, x.axis, string_agg(k.hod_name, ' and ' ORDER BY k.slot), count(k.slot) > 0,
    count(k.slot) > 0 AND bool_and(EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s JOIN app_user u ON u.tenant_id = s.tenant_id AND u.id = s.signed_by
      WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.stage = x.axis AND u.person_id = k.hod_person_id))
  FROM app.onehr_gradeh_bu_mine(wanted_cycle, wanted_company) m
  LEFT JOIN app.onehr_gradeh_hods(wanted_cycle) k ON k.employment_id = m.employment_id
  CROSS JOIN (VALUES ('pot'), ('perf')) AS x(axis)
  GROUP BY m.employment_id, x.axis
$$;--> statement-breakpoint
-- Back to one head of department: the ticks of the one who leaves go with them. Moves stay on the record.
CREATE FUNCTION app.onehr_gradeh_hod2_leaves(wanted_cycle uuid, wanted_employment uuid, leaving uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM onehr_gradeh_hod_agree g USING employment k, app_user u
  WHERE g.tenant_id = app.current_tenant_id() AND g.cycle_id = wanted_cycle AND g.employment_id = wanted_employment
    AND k.tenant_id = g.tenant_id AND k.id = leaving AND u.tenant_id = g.tenant_id AND u.person_id = k.person_id AND g.agreed_by = u.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod2_leaves(uuid, uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The list import: a HOD who was the person's second one becomes their only one.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_list_set(wanted_cycle uuid, wanted_employment uuid, wanted_route text, wanted_appraiser uuid, wanted_hod uuid)
  RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id();
BEGIN
  IF t IS NULL OR app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin imports the Grade H list.'; END IF;
  PERFORM 1 FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end' FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  IF wanted_route IS NULL OR wanted_route NOT IN ('A', 'B') THEN RAISE EXCEPTION 'Choose the route: KPI or Line manager.'; END IF;
  IF wanted_appraiser = wanted_employment OR wanted_hod = wanted_employment THEN RAISE EXCEPTION 'Nobody appraises themselves.'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[wanted_appraiser, wanted_hod]) w(id) WHERE w.id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM employment e WHERE e.tenant_id = t AND e.id = w.id)) THEN
    RAISE EXCEPTION 'That appraiser or HOD is not in OneHR.';
  END IF;
  UPDATE onehr_gradeh_person SET route = wanted_route, appraiser_employment_id = wanted_appraiser, hod_employment_id = wanted_hod,
      hod2_employment_id = CASE WHEN hod2_employment_id IS DISTINCT FROM wanted_hod THEN hod2_employment_id END,
      hod_split = CASE WHEN hod2_employment_id IS DISTINCT FROM wanted_hod THEN hod_split END
    WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on the Grade H list.'; END IF;
END $$;--> statement-breakpoint
-- Has this head of department submitted a Grade H stage this cycle?
CREATE FUNCTION app.onehr_gradeh_hod_submitted(wanted_cycle uuid, wanted_hod uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM employment k JOIN app_user u ON u.tenant_id = k.tenant_id AND u.person_id = k.person_id
    JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = u.tenant_id AND s.signed_by = u.id
    WHERE k.tenant_id = app.current_tenant_id() AND k.id = wanted_hod AND s.cycle_id = wanted_cycle)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_submitted(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- THE writer of a person's two heads of department and the split. The super admin, or a role that manages Grade H people, inside its
-- own groups or units, for the person and for each pick. A blank first or second pick leaves it as it is; clear_second takes the
-- second away. seen is what the page showed. The caller writes the audit row from the answer, in the same transaction.
CREATE FUNCTION app.onehr_gradeh_hods_set(wanted_cycle uuid, wanted_employment uuid, wanted_first uuid, wanted_second uuid, wanted_split integer,
    clear_second boolean, seen jsonb) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); p record; subject record; cur1 uuid; new1 uuid; new2 uuid; share integer; pick record; who record; live integer;
BEGIN
  IF t IS NULL OR app.onehr_admin_ticked('gradeh.people', wanted_employment) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only the super admin, or an admin whose role includes Grade H people, sets a Grade H HOD.';
  END IF;
  PERFORM 1 FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end'
      AND o.policy #>> '{modules,gradeh}' = 'true' FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  SELECT * INTO p FROM onehr_gradeh_person x WHERE x.tenant_id = t AND x.cycle_id = wanted_cycle AND x.employment_id = wanted_employment FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
  SELECT e.person_id, n.full_name::text AS name INTO subject FROM employment e JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id
    WHERE e.tenant_id = t AND e.id = wanted_employment;
  cur1 := COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id FROM performance_hod_assignment h
    WHERE h.tenant_id = t AND h.subject_employment_id = wanted_employment AND h.ended_at IS NULL AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY h.valid_from DESC LIMIT 1));
  IF seen IS DISTINCT FROM jsonb_build_object('hod', cur1, 'hod2', p.hod2_employment_id, 'split', p.hod_split) THEN
    RAISE EXCEPTION 'This page is out of date. Open it again.';
  END IF;
  -- Every head of department involved is held still first, then the unit: the order their own submit takes.
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr-gradeh-hod:' || wanted_cycle::text || ':' || a.id::text, 0))
    FROM (SELECT DISTINCT u.id FROM employment k JOIN app_user u ON u.tenant_id = k.tenant_id AND u.person_id = k.person_id
      WHERE k.tenant_id = t AND k.id IN (cur1, p.hod2_employment_id, wanted_first, wanted_second) ORDER BY u.id) a;
  PERFORM app.onehr_gradeh_unit_open(wanted_cycle, wanted_employment);
  IF app.onehr_gradeh_released(wanted_cycle, wanted_employment) THEN
    RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.';
  END IF;
  IF wanted_second IS NOT NULL AND clear_second THEN RAISE EXCEPTION 'Pick a second HOD or take it away, not both.'; END IF;
  new1 := COALESCE(wanted_first, cur1);
  new2 := CASE WHEN clear_second THEN NULL ELSE COALESCE(wanted_second, p.hod2_employment_id) END;
  FOR pick IN SELECT * FROM (VALUES (1, 'HOD', wanted_first, cur1), (2, 'second HOD', wanted_second, p.hod2_employment_id)) AS v(slot, word, id, was)
      WHERE v.id IS NOT NULL ORDER BY v.slot LOOP
    IF app.onehr_admin_ticked('gradeh.people', pick.id) IS NOT TRUE THEN
      RAISE EXCEPTION 'Pick the % from the people in the group and units you manage: someone outside them is the super admin''s pick.', pick.word;
    END IF;
    SELECT k.person_id, n.full_name::text AS name INTO who FROM employment k JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id
      WHERE k.tenant_id = t AND k.id = pick.id AND k.voided_at IS NULL AND (k.terminated_on IS NULL OR k.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
        AND EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = t AND u.person_id = k.person_id AND u.archived_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM app_user u JOIN role_assignment r ON r.tenant_id = u.tenant_id AND r.app_user_id = u.id
          WHERE u.tenant_id = t AND u.person_id = k.person_id AND r.role::text IN ('super_admin', 'bg_admin', 'bu_admin'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Pick the % from the list: that person isn''t an active member of OneHR.', pick.word; END IF;
    IF who.person_id = subject.person_id THEN RAISE EXCEPTION 'Nobody is their own HOD: pick someone else.'; END IF;
    IF (pick.slot = 1 OR pick.id IS DISTINCT FROM pick.was) AND app.onehr_gradeh_hod_submitted(wanted_cycle, pick.id) THEN
      RAISE EXCEPTION '% has already submitted a Grade H stage, so they cannot take on another person now.', who.name;
    END IF;
    IF pick.id IS DISTINCT FROM pick.was AND app.onehr_gradeh_hod_submitted(wanted_cycle, pick.was) THEN
      IF pick.slot = 1 THEN RAISE EXCEPTION '%''s HOD has already submitted a Grade H stage, so the HOD cannot change now.', subject.name; END IF;
      RAISE EXCEPTION '%''s second HOD has already submitted a Grade H stage, so they cannot be taken off now.', subject.name;
    END IF;
  END LOOP;
  IF clear_second THEN
    IF p.hod2_employment_id IS NULL THEN RAISE EXCEPTION '% has no second Grade H HOD to take away.', subject.name; END IF;
    IF app.onehr_gradeh_hod_submitted(wanted_cycle, p.hod2_employment_id) THEN
      RAISE EXCEPTION '%''s second HOD has already submitted a Grade H stage, so they cannot be taken off now.', subject.name;
    END IF;
  END IF;
  IF new2 IS NOT NULL AND EXISTS (SELECT 1 FROM employment x JOIN employment y ON y.tenant_id = x.tenant_id AND y.person_id = x.person_id
      WHERE x.tenant_id = t AND x.id = new1 AND y.id = new2) THEN
    RAISE EXCEPTION 'The second HOD is the same person as the HOD: pick someone else.';
  END IF;
  IF wanted_split IS NOT NULL THEN
    IF wanted_split NOT BETWEEN 10 AND 90 OR wanted_split % 10 <> 0 THEN
      RAISE EXCEPTION 'The split is the first HOD''s share: 10 to 90, in steps of 10.';
    END IF;
    IF new2 IS NULL THEN RAISE EXCEPTION 'A split needs a second HOD: pick one, or leave the split out.'; END IF;
  END IF;
  share := CASE WHEN new2 IS NULL THEN NULL WHEN wanted_split IS NOT NULL THEN wanted_split
    WHEN new2 = p.hod2_employment_id THEN p.hod_split ELSE 50 END;
  IF new2 IS NOT NULL AND new1 IS NULL THEN
    RAISE EXCEPTION 'Set the person''s HOD first: a second HOD shares the work of one.';
  END IF;
  IF new2 IS NOT NULL AND NOT app.onehr_gradeh_two_hods_ready() THEN RAISE EXCEPTION 'A second HOD can''t be set in Grade H yet.'; END IF;
  IF wanted_first IS NULL AND new2 IS NOT DISTINCT FROM p.hod2_employment_id AND share IS NOT DISTINCT FROM p.hod_split THEN
    RAISE EXCEPTION 'Nothing to change.';
  END IF;
  UPDATE onehr_gradeh_person x SET hod_employment_id = COALESCE(wanted_first, x.hod_employment_id), hod2_employment_id = new2, hod_split = share
    WHERE x.tenant_id = t AND x.cycle_id = wanted_cycle AND x.employment_id = wanted_employment;
  IF p.hod2_employment_id IS NOT NULL AND new2 IS DISTINCT FROM p.hod2_employment_id AND new1 IS DISTINCT FROM p.hod2_employment_id THEN
    PERFORM app.onehr_gradeh_hod2_leaves(wanted_cycle, wanted_employment, p.hod2_employment_id);
  END IF;
  SELECT count(*) INTO live FROM app.onehr_gradeh_hods(wanted_cycle) k WHERE k.employment_id = wanted_employment;
  RETURN jsonb_build_object('id', p.id, 'name', subject.name, 'live', live,
    'before', jsonb_build_object('hod', cur1, 'hod2', p.hod2_employment_id, 'split', p.hod_split),
    'after', jsonb_build_object('hod', new1, 'hod2', new2, 'split', share),
    'hodName', (SELECT n.full_name FROM employment k JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id WHERE k.tenant_id = t AND k.id = new1),
    'hod2Name', (SELECT n.full_name FROM employment k JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id WHERE k.tenant_id = t AND k.id = new2),
    'soleName', (SELECT k.hod_name FROM app.onehr_gradeh_hods(wanted_cycle) k WHERE k.employment_id = wanted_employment AND live = 1));
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hods_set(uuid, uuid, uuid, uuid, integer, boolean, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hods_set(uuid, uuid, uuid, uuid, integer, boolean, jsonb) TO ai_hr_app;
