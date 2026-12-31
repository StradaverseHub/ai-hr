-- As in OneHR: someone who has left, or whom the cut-off holds out, is off a closed year-end's list too. Nothing is deleted.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_lines(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, company_id uuid, hod_employment_id uuid, hod_user uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.employment_id, l.company_id, l.hod, u.id
  FROM (SELECT p.employment_id, e.company_id, e.person_id, p.tenant_id, COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id
        FROM performance_hod_assignment h WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.ended_at IS NULL
          AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
        ORDER BY h.valid_from DESC LIMIT 1)) AS hod
      FROM onehr_gradeh_person p JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
      WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
        AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
        AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)) l
  LEFT JOIN employment he ON he.tenant_id = l.tenant_id AND he.id = l.hod AND he.person_id <> l.person_id
  LEFT JOIN app_user u ON u.tenant_id = he.tenant_id AND u.person_id = he.person_id
$$;--> statement-breakpoint
-- Listed or rated on paper is decided here, for a running and a closed cycle alike: a paper result that stands is the one read, before
-- any band kept from when they were on the list.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released_band(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN NOT app.onehr_gradeh_released(wanted_cycle, wanted_employment) THEN NULL
    -- Rated on paper: their own, or the super admin's to read. No other admin sees a paper result.
    WHEN EXISTS (SELECT 1 FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, wanted_employment)) THEN
      CASE WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super() THEN
        (SELECT COALESCE(app.onehr_gradeh_offline_kept(wanted_cycle, wanted_employment), jsonb_build_object('perf', o.perf, 'pot', o.pot))
          FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, wanted_employment) o) END
    WHEN EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status = 'closed') THEN
      CASE WHEN (app.onehr_own_employment(wanted_employment) OR app.onehr_admin_ticked('gradeh.read', wanted_employment))
          AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle AND h.employment_id = wanted_employment) THEN
        (SELECT jsonb_object_agg(k.axis, k.band) FROM app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k) END
    WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super() THEN
      (SELECT jsonb_object_agg(s.axis, COALESCE(k.band, s.band)) FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
        LEFT JOIN app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k ON k.employment_id = s.employment_id AND k.axis = s.axis) END
$$;--> statement-breakpoint
-- The HOD held on the row is what is returned, so the audit row says what changed and no more. The name is of an HOD who counts.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hods_set(wanted_cycle uuid, wanted_employment uuid, wanted_first uuid, wanted_second uuid, wanted_split integer,
    clear_second boolean, seen jsonb) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); p record; subject record; cur1 uuid; held1 uuid; new1 uuid; new2 uuid; share integer; pick record; who record; live integer;
BEGIN
  IF t IS NULL OR app.onehr_admin_ticked('gradeh.people', wanted_employment) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only the super admin, or an admin whose role includes Grade H people, sets a Grade H HOD.';
  END IF;
  PERFORM 1 FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end'
      AND o.policy #>> '{modules,gradeh}' = 'true' FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  SELECT * INTO p FROM onehr_gradeh_person x WHERE x.tenant_id = t AND x.cycle_id = wanted_cycle AND x.employment_id = wanted_employment
    AND EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.employment_id = wanted_employment) FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
  SELECT e.person_id, n.full_name::text AS name INTO subject FROM employment e JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id
    WHERE e.tenant_id = t AND e.id = wanted_employment;
  cur1 := COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id FROM performance_hod_assignment h
    WHERE h.tenant_id = t AND h.subject_employment_id = wanted_employment AND h.ended_at IS NULL AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY h.valid_from DESC LIMIT 1));
  IF seen IS DISTINCT FROM jsonb_build_object('hod', cur1, 'hod2', p.hod2_employment_id, 'split', p.hod_split) THEN
    RAISE EXCEPTION 'This page is out of date. Open it again.';
  END IF;
  held1 := cur1;
  -- A first HOD who has left, or is the person, counts as none: their earlier submission holds nothing up, and a second HOD needs a new first one.
  IF NOT EXISTS (SELECT 1 FROM employment k WHERE k.tenant_id = t AND k.id = cur1 AND k.person_id <> subject.person_id AND k.voided_at IS NULL
      AND (k.terminated_on IS NULL OR k.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)) THEN
    cur1 := NULL;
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
    'before', seen,
    'after', jsonb_build_object('hod', COALESCE(wanted_first, held1), 'hod2', new2, 'split', share),
    'hodName', (SELECT n.full_name FROM employment k JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id WHERE k.tenant_id = t AND k.id = new1),
    'hod2Name', (SELECT n.full_name FROM employment k JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id WHERE k.tenant_id = t AND k.id = new2),
    'soleName', (SELECT k.hod_name FROM app.onehr_gradeh_hods(wanted_cycle) k WHERE k.employment_id = wanted_employment AND live = 1));
END $$;
