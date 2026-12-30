-- OneHR year-end calibration: the only way a band is moved, reset, locked or unlocked.
-- The app role keeps SELECT only on the calibration tables. Every write goes through the functions below, which run as their owner, name the
-- tenant in every read and check for themselves who is asking: the seat, the people, the locks above, the remark. Nobody moves their own band,
-- the super admin included. What needs the calendar or a leader-role tick (the window, an ability, a late pass) is the server action's check.
ALTER TABLE public.onehr_ye_calib_adjustment
  ADD COLUMN original_band text,
  ADD COLUMN seen_band text,
  ADD COLUMN adjusted_by integer,
  ADD COLUMN adjusted_by_user uuid,
  ADD COLUMN adjusted_at text,
  ADD COLUMN pinned text,
  ADD COLUMN gp_prev text;--> statement-breakpoint
-- Is this person the one signed in? Works for an admin account too, which `onehr_ye_me()` does not name.
CREATE FUNCTION app.onehr_ye_calib_is_self(wanted_subject integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = wanted_subject
    AND (p.id = app.onehr_ye_me() OR (p.employment_id IS NOT NULL AND app.onehr_own_employment(p.employment_id))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_is_self(integer) FROM PUBLIC;--> statement-breakpoint
-- The calibration groups that hold each person: named in, else by department, else the group that takes the rest of the unit. The same three
-- tiers as `onehr_ye_seats_over`, which answers "a group of mine" and not which one.
CREATE FUNCTION app.onehr_ye_calib_groups_of(wanted_subjects integer[])
RETURNS TABLE(subject_id integer, group_id integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH s AS (
    SELECT p.id, p.business_group AS bg, p.company AS co, btrim(COALESCE(p.department, '')) AS dept
    FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = ANY(wanted_subjects)
  ), g AS (
    SELECT b.id, b.business_group AS bg, b.calibrator_id AS cal FROM public.onehr_ye_calib_bu_group b
    WHERE b.tenant_id = app.current_tenant_id() AND b.active = 1
  ), named AS (
    SELECT s.id, g.id AS gid FROM s JOIN public.onehr_ye_calib_bu_group_person n ON n.tenant_id = app.current_tenant_id() AND n.user_id = s.id
      AND n.business_group = s.bg JOIN g ON g.id = n.group_id WHERE g.cal IS DISTINCT FROM s.id
  ), held AS (
    SELECT s.id, g.id AS gid, g.cal IS NOT DISTINCT FROM s.id OR EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group_out o
      WHERE o.tenant_id = app.current_tenant_id() AND o.group_id = g.id AND o.user_id = s.id) AS skipped
    FROM s JOIN public.onehr_ye_calib_bu_group_unit n ON n.tenant_id = app.current_tenant_id() AND n.company = s.co AND n.department = s.dept
      JOIN g ON g.id = n.group_id AND g.bg = s.bg
  ), rest AS (
    SELECT s.id, g.id AS gid FROM s JOIN public.onehr_ye_calib_bu_group_left n ON n.tenant_id = app.current_tenant_id()
      AND n.business_group = s.bg AND n.company = s.co JOIN g ON g.id = n.group_id WHERE g.cal IS DISTINCT FROM s.id
  )
  SELECT n.id, n.gid FROM named n
  UNION SELECT h.id, h.gid FROM held h WHERE NOT h.skipped AND NOT EXISTS (SELECT 1 FROM named n WHERE n.id = h.id)
  UNION SELECT r.id, r.gid FROM rest r WHERE NOT EXISTS (SELECT 1 FROM named n WHERE n.id = r.id)
    AND NOT EXISTS (SELECT 1 FROM held h WHERE h.id = r.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_groups_of(integer[]) FROM PUBLIC;--> statement-breakpoint
-- May the signed-in user act for this scope on exactly these people? Raises when not; returns whether they are the super admin.
-- All or nothing: one person outside the scope refuses the whole ask. A super admin acts for any scope, and the people must still be in it.
CREATE FUNCTION app.onehr_ye_calib_check(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text, wanted_subjects integer[])
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id();
  super boolean; me integer; held integer; people integer[]; grp integer;
BEGIN
  IF own IS NULL OR app.current_user_id() IS NULL THEN RAISE EXCEPTION 'yearend: calibration needs a signed-in user' USING ERRCODE = '42501'; END IF;
  IF wanted_axis IS NULL OR wanted_axis NOT IN ('pm', 'pot') OR wanted_tier IS NULL OR wanted_tier NOT IN ('hod', 'buceo', 'bgceo', 'group')
    OR NULLIF(btrim(wanted_scope), '') IS NULL THEN RAISE EXCEPTION 'yearend: no such calibration scope' USING ERRCODE = '22023'; END IF;
  IF COALESCE(cardinality(wanted_subjects), 0) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'yearend: calibration takes 1 to 5000 people' USING ERRCODE = '22023'; END IF;
  SELECT array_agg(DISTINCT i ORDER BY i) INTO people FROM unnest(wanted_subjects) AS i;
  IF NOT EXISTS (SELECT 1 FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.id = wanted_cycle) THEN
    RAISE EXCEPTION 'yearend: no such cycle' USING ERRCODE = '22023'; END IF;
  super := COALESCE(app.onehr_ye_super(), false);
  me := app.onehr_ye_me();
  IF NOT super THEN
    IF me IS NULL THEN RAISE EXCEPTION 'yearend: not your calibration' USING ERRCODE = '42501'; END IF;
    IF wanted_cycle IS DISTINCT FROM (SELECT min(c.id) FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.is_active = 1) THEN
      RAISE EXCEPTION 'yearend: this cycle is closed' USING ERRCODE = '42501'; END IF;
  END IF;
  IF wanted_tier = 'group' OR (wanted_tier = 'buceo' AND wanted_scope LIKE 'grp:%') THEN
    grp := CASE WHEN regexp_replace(wanted_scope, '^grp:', '') ~ '^[0-9]{1,9}$' THEN regexp_replace(wanted_scope, '^grp:', '')::integer END;
    IF grp IS NULL THEN RAISE EXCEPTION 'yearend: no such calibration scope' USING ERRCODE = '22023'; END IF;
  END IF;
  SELECT count(*) INTO held FROM public.onehr_ye_person p LEFT JOIN app.onehr_ye_seats_over(me, people) o ON o.subject_id = p.id
  WHERE p.tenant_id = own AND p.id = ANY(people) AND p.role <> 'admin' AND p.left_at IS NULL AND CASE
    WHEN wanted_tier = 'hod' THEN p.hod_id::text = wanted_scope AND (super OR (me::text = wanted_scope AND COALESCE(o.hod, false)))
    WHEN wanted_tier = 'bgceo' THEN p.business_group = wanted_scope AND NULLIF(btrim(p.bgceo_bg), '') IS DISTINCT FROM p.business_group
      AND (super OR COALESCE(o.bgceo, false))
    -- a person is in one Group Chief's group: the newest
    WHEN wanted_tier = 'group' THEN grp = (SELECT max(k.group_id) FROM public.onehr_ye_pm_group_member k WHERE k.tenant_id = own AND k.subject_id = p.id)
      AND EXISTS (SELECT 1 FROM public.onehr_ye_pm_group c WHERE c.tenant_id = own AND c.id = grp AND (super OR c.calibrator_id = me))
    WHEN grp IS NOT NULL THEN EXISTS (SELECT 1 FROM app.onehr_ye_calib_groups_of(people) k WHERE k.subject_id = p.id AND k.group_id = grp)
      AND (super OR EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group b WHERE b.tenant_id = own AND b.id = grp AND b.active = 1 AND b.calibrator_id = me))
    -- the unit's own box: units calibrated together belong to the lead unit's seat, and each person's move stays on their own unit's session
    ELSE p.company = wanted_scope
      AND NOT EXISTS (SELECT 1 FROM app.onehr_ye_calib_groups_of(people) k WHERE k.subject_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = own AND b.user_id = p.id AND b.business_group = p.business_group AND b.company = p.company)
      AND (super OR (COALESCE(o.in_box, false) AND EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b
        LEFT JOIN public.onehr_ye_calib_unit_join j ON j.tenant_id = own AND j.cycle_id = wanted_cycle AND j.business_group = p.business_group AND j.company = p.company
        WHERE b.tenant_id = own AND b.user_id = me AND b.business_group = p.business_group AND b.company = COALESCE(j.lead, p.company)))) END;
  IF held IS DISTINCT FROM cardinality(people) THEN RAISE EXCEPTION 'yearend: not your calibration' USING ERRCODE = '42501'; END IF;
  -- a company name is unique inside a business group only, so one call never spans two
  IF wanted_tier = 'buceo' AND (SELECT count(DISTINCT p.business_group) FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.id = ANY(people)) > 1 THEN
    RAISE EXCEPTION 'yearend: one business group at a time' USING ERRCODE = '22023'; END IF;
  RETURN super;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_check(integer, text, text, text, integer[]) FROM PUBLIC;--> statement-breakpoint
-- What stands above these people's scope and closes them, per person: null = open. 'bg' = the BG CEO closed the unit (locked, or a second round
-- is open on it); 'unit' = the BU CEO or the calibrator locked, which closes the department review; 'released' = the result is out.
CREATE FUNCTION app.onehr_ye_calib_closed(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_subjects integer[])
RETURNS TABLE(subject_id integer, reason text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, CASE
    WHEN EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = p.tenant_id AND r.cycle_id = wanted_cycle AND r.subject_id = p.id
      AND r.kind = wanted_axis) THEN 'released'
    WHEN wanted_tier = 'hod' AND EXISTS (SELECT 1 FROM public.onehr_ye_calib_session c WHERE c.tenant_id = p.tenant_id AND c.cycle_id = wanted_cycle
      AND c.axis = wanted_axis AND c.tier = 'buceo' AND c.locked_at IS NOT NULL
      AND CASE WHEN EXISTS (SELECT 1 FROM app.onehr_ye_calib_groups_of(ARRAY[p.id])) THEN c.scope_key IN
          (SELECT 'grp:' || k.group_id FROM app.onehr_ye_calib_groups_of(ARRAY[p.id]) k) ELSE c.scope_key = p.company END) THEN 'unit'
    WHEN wanted_tier IN ('hod', 'buceo') AND EXISTS (SELECT 1 FROM public.onehr_ye_calib_session c WHERE c.tenant_id = p.tenant_id
      AND c.cycle_id = wanted_cycle AND c.axis = wanted_axis AND c.tier = 'bgceo' AND c.scope_key = p.business_group AND c.locked_at IS NOT NULL) THEN 'bg'
    WHEN wanted_tier IN ('hod', 'buceo', 'bgceo') AND EXISTS (SELECT 1 FROM public.onehr_ye_bu_lock l WHERE l.tenant_id = p.tenant_id
      AND (l.cycle_id = wanted_cycle OR l.period_id = wanted_cycle) AND l.business_group = p.business_group AND l.company = p.company) THEN 'bg'
    WHEN wanted_tier IN ('hod', 'buceo') AND EXISTS (SELECT 1 FROM public.onehr_ye_tb_round t WHERE t.tenant_id = p.tenant_id
      AND (t.cycle_id = wanted_cycle OR t.period_id = wanted_cycle) AND t.business_group = p.business_group AND t.company = p.company
      AND t.mode IS NOT NULL AND t.locked_at IS NULL) THEN 'bg'
    WHEN wanted_tier = 'group' AND EXISTS (SELECT 1 FROM public.onehr_ye_group_lock l WHERE l.tenant_id = p.tenant_id AND l.axis = wanted_axis
      AND l.cycle_id = wanted_cycle AND l.subject_id = p.id) THEN 'person' END
  FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = ANY(wanted_subjects)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_closed(integer, text, text, integer[]) FROM PUBLIC;--> statement-breakpoint
-- The scope's session, made when missing, and held for the rest of the transaction. One tenant's calibration writes run one at a time: imported
-- rows carry OneHR's own ids, so the next id is worked out here and not taken from the identity counter.
CREATE FUNCTION app.onehr_ye_calib_open(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); found_id integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr_ye_calib:' || own::text, 0));
  SELECT s.id INTO found_id FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.axis = wanted_axis AND s.cycle_id = wanted_cycle
    AND s.tier = wanted_tier AND s.scope_key = wanted_scope FOR UPDATE;
  IF found_id IS NULL THEN
    SELECT COALESCE(max(s.id), 0) + 1 INTO found_id FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own;
    INSERT INTO public.onehr_ye_calib_session (tenant_id, axis, id, cycle_id, tier, scope_key)
      VALUES (own, wanted_axis, found_id, wanted_cycle, wanted_tier, wanted_scope);
  END IF;
  RETURN found_id;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_open(integer, text, text, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION app.onehr_ye_calib_log(wanted_action text, wanted_detail text, wanted_subject integer)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail, target_user_id)
  VALUES (app.current_tenant_id(), app.onehr_ye_me(), wanted_action,
    wanted_detail || CASE WHEN app.onehr_ye_me() IS NULL THEN ' · by account ' || app.current_user_id()::text ELSE '' END, wanted_subject)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_log(text, text, integer) FROM PUBLIC;--> statement-breakpoint
-- Move one person. `came_in` is the band the scope started from, worked out by the server's reader. Returns 'moved', or 'kept' when the band Group
-- People set is saved again as it is, which leaves their row and its mark alone.
CREATE FUNCTION app.onehr_ye_calib_move(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text, wanted_subject integer,
  new_band text, came_in text, remark text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id();
  super boolean; sid integer; was public.onehr_ye_calib_adjustment%ROWTYPE; had boolean; shut text; note text := NULLIF(btrim(remark), '');
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'); first_band text; person_name text;
BEGIN
  super := app.onehr_ye_calib_check(wanted_cycle, wanted_axis, wanted_tier, wanted_scope, ARRAY[wanted_subject]);
  IF app.onehr_ye_calib_is_self(wanted_subject) THEN RAISE EXCEPTION 'yearend: nobody moves their own band' USING ERRCODE = '42501'; END IF;
  IF new_band IS NULL OR NOT (CASE wanted_axis WHEN 'pot' THEN new_band IN ('High', 'Mid', 'Low')
    ELSE new_band IN ('UA', 'BE', 'ME', 'AE', 'OU')
      OR EXISTS (SELECT 1 FROM public.onehr_ye_cycle_band b WHERE b.tenant_id = own AND b.cycle_id = wanted_cycle AND b.label = new_band)
      OR EXISTS (SELECT 1 FROM public.onehr_ye_rating_band b WHERE b.tenant_id = own AND b.label = new_band) END) THEN
    RAISE EXCEPTION 'yearend: no such band' USING ERRCODE = '22023'; END IF;
  -- refused, never trimmed
  IF note IS NOT NULL AND (CASE WHEN wanted_tier = 'buceo' THEN char_length(note) > 1000
    ELSE cardinality(regexp_split_to_array(note, '\s+')) > 300 END) THEN
    RAISE EXCEPTION 'yearend: the remark is too long' USING ERRCODE = '22023'; END IF;
  IF super AND note IS NULL THEN RAISE EXCEPTION 'yearend: a super admin''s band change needs a remark' USING ERRCODE = '22023'; END IF;
  sid := app.onehr_ye_calib_open(wanted_cycle, wanted_axis, wanted_tier, wanted_scope);
  IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.axis = wanted_axis AND s.id = sid AND s.locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'yearend: this scope is locked' USING ERRCODE = '42501'; END IF;
  SELECT c.reason INTO shut FROM app.onehr_ye_calib_closed(wanted_cycle, wanted_axis, wanted_tier, ARRAY[wanted_subject]) c;
  IF shut IS NOT NULL THEN RAISE EXCEPTION 'yearend: closed above (%)', shut USING ERRCODE = '42501'; END IF;
  SELECT * INTO was FROM public.onehr_ye_calib_adjustment a WHERE a.tenant_id = own AND a.axis = wanted_axis AND a.session_id = sid
    AND a.subject_id = wanted_subject FOR UPDATE;
  had := FOUND;
  IF NOT super THEN
    IF had AND was.gp_set = 1 AND note IS NULL THEN
      IF was.adjusted_band = new_band THEN RETURN 'kept'; END IF;
      RAISE EXCEPTION 'yearend: Group People set this band, so changing it needs your own remark' USING ERRCODE = '22023';
    END IF;
    IF wanted_tier = 'hod' THEN
      IF had AND was.gp_set IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'yearend: this review is already saved' USING ERRCODE = '42501'; END IF;
      IF note IS NULL AND new_band IS DISTINCT FROM NULLIF(came_in, '') THEN
        RAISE EXCEPTION 'yearend: a changed band needs a remark' USING ERRCODE = '22023'; END IF;
    END IF;
  END IF;
  first_band := CASE WHEN had THEN COALESCE(was.original_band, came_in, '') ELSE COALESCE(came_in, '') END;
  IF had THEN
    UPDATE public.onehr_ye_calib_adjustment a SET adjusted_band = new_band, original_band = first_band, seen_band = COALESCE(came_in, ''),
      justification = COALESCE(note, CASE WHEN wanted_tier = 'hod' THEN was.justification END),
      adjusted_by = app.onehr_ye_me(), adjusted_by_user = app.current_user_id(), adjusted_at = stamp,
      gp_set = CASE WHEN super THEN 1 END,
      -- the owner's own row, kept so that taking Group People's band back can restore it
      gp_prev = CASE WHEN NOT super THEN NULL WHEN was.gp_set = 1 THEN was.gp_prev ELSE json_build_object('adjusted_band', was.adjusted_band,
        'justification', was.justification, 'adjusted_by', was.adjusted_by, 'adjusted_at', was.adjusted_at, 'pinned', was.pinned)::text END
    WHERE a.tenant_id = own AND a.axis = wanted_axis AND a.session_id = sid AND a.subject_id = wanted_subject;
  ELSE
    INSERT INTO public.onehr_ye_calib_adjustment (tenant_id, axis, id, session_id, subject_id, original_band, adjusted_band, seen_band, justification,
      adjusted_by, adjusted_by_user, adjusted_at, gp_set)
    SELECT own, wanted_axis, COALESCE(max(a.id), 0) + 1, sid, wanted_subject, first_band, new_band, COALESCE(came_in, ''), note,
      app.onehr_ye_me(), app.current_user_id(), stamp, CASE WHEN super THEN 1 END
    FROM public.onehr_ye_calib_adjustment a WHERE a.tenant_id = own;
  END IF;
  SELECT p.full_name INTO person_name FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.id = wanted_subject;
  PERFORM app.onehr_ye_calib_log(CASE wanted_axis WHEN 'pm' THEN 'pm_calibration_adjust' ELSE 'calibration_adjust' END,
    concat(person_name, ': ', first_band, ' -> ', new_band, ' (', wanted_tier, ' scope)',
      CASE WHEN super THEN ' · set by Group People (remark: ' || note || ')' END), wanted_subject);
  RETURN 'moved';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_move(integer, text, text, text, integer, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_move(integer, text, text, text, integer, text, text, text) TO ai_hr_app;--> statement-breakpoint
-- Clear a scope's moves. Kept: people the Group Chief locked, units the BG CEO locked, and Group People's bands unless the super admin asks.
-- `wanted_subjects` is the scope's whole population. Returns how many moves went.
CREATE FUNCTION app.onehr_ye_calib_reset(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text, wanted_subjects integer[])
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); super boolean; sid integer; gone integer;
BEGIN
  super := app.onehr_ye_calib_check(wanted_cycle, wanted_axis, wanted_tier, wanted_scope, wanted_subjects);
  sid := app.onehr_ye_calib_open(wanted_cycle, wanted_axis, wanted_tier, wanted_scope);
  IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.axis = wanted_axis AND s.id = sid AND s.locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'yearend: this scope is locked' USING ERRCODE = '42501'; END IF;
  IF wanted_tier = 'hod' AND EXISTS (SELECT 1 FROM public.onehr_ye_calib_adjustment a WHERE a.tenant_id = own AND a.axis = wanted_axis AND a.session_id = sid) THEN
    RAISE EXCEPTION 'yearend: a saved department review is not reset' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM app.onehr_ye_calib_closed(wanted_cycle, wanted_axis, wanted_tier, wanted_subjects) c
    WHERE c.reason = 'released' OR (c.reason IS NOT NULL AND wanted_tier IN ('hod', 'buceo'))) THEN
    RAISE EXCEPTION 'yearend: closed above' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.onehr_ye_calib_adjustment a WHERE a.tenant_id = own AND a.axis = wanted_axis AND a.session_id = sid
    AND a.subject_id = ANY(wanted_subjects) AND (super OR a.gp_set IS DISTINCT FROM 1)
    AND NOT EXISTS (SELECT 1 FROM app.onehr_ye_calib_closed(wanted_cycle, wanted_axis, wanted_tier, ARRAY[a.subject_id]) c WHERE c.reason IS NOT NULL);
  GET DIAGNOSTICS gone = ROW_COUNT;
  UPDATE public.onehr_ye_calib_adjustment a SET gp_prev = NULL WHERE a.tenant_id = own AND a.axis = wanted_axis AND a.session_id = sid
    AND a.gp_set = 1 AND a.gp_prev IS NOT NULL;
  PERFORM app.onehr_ye_calib_log(CASE wanted_axis WHEN 'pm' THEN 'pm_calibration_reset' ELSE 'calibration_reset' END,
    concat(wanted_tier, ' scope reset: ', wanted_scope), NULL);
  RETURN gone;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_reset(integer, text, text, text, integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_reset(integer, text, text, text, integer[]) TO ai_hr_app;--> statement-breakpoint
-- Submit a scope upward. A Group Chief's lock closes performance and potential together. `wanted_subjects` is the scope's whole population and
-- is queued for a re-pin in the same transaction. That the list is whole, that nobody in it still needs a band, the curve and the scopes below
-- are the server action's checks.
CREATE FUNCTION app.onehr_ye_calib_lock(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text, wanted_subjects integer[])
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); sid integer; one_axis text;
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
BEGIN
  PERFORM app.onehr_ye_calib_check(wanted_cycle, wanted_axis, wanted_tier, wanted_scope, wanted_subjects);
  IF wanted_tier = 'group' AND wanted_axis <> 'pm' THEN RAISE EXCEPTION 'yearend: a group locks both axes from performance' USING ERRCODE = '22023'; END IF;
  FOREACH one_axis IN ARRAY CASE wanted_tier WHEN 'group' THEN ARRAY['pm', 'pot'] ELSE ARRAY[wanted_axis] END LOOP
    sid := app.onehr_ye_calib_open(wanted_cycle, one_axis, wanted_tier, wanted_scope);
    IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.axis = one_axis AND s.id = sid AND s.locked_at IS NOT NULL) THEN
      IF one_axis = wanted_axis THEN RAISE EXCEPTION 'yearend: already locked' USING ERRCODE = '22023'; END IF;
      CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM app.onehr_ye_calib_closed(wanted_cycle, one_axis, wanted_tier, wanted_subjects) c
      WHERE c.reason = 'released' OR (c.reason IS NOT NULL AND wanted_tier IN ('hod', 'buceo'))) THEN
      RAISE EXCEPTION 'yearend: closed above' USING ERRCODE = '42501'; END IF;
    UPDATE public.onehr_ye_calib_session s SET locked_at = stamp, locked_by = app.onehr_ye_me() WHERE s.tenant_id = own AND s.axis = one_axis AND s.id = sid;
  END LOOP;
  PERFORM app.onehr_ye_repin_ask(wanted_cycle, wanted_subjects, wanted_axis || '_calib_lock_' || wanted_tier, NULL, NULL);
  PERFORM app.onehr_ye_calib_log(CASE wanted_axis WHEN 'pm' THEN 'pm_calibration_lock' ELSE 'calibration_lock' END,
    concat(wanted_tier, ' scope locked: ', wanted_scope), NULL);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_lock(integer, text, text, text, integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_lock(integer, text, text, text, integer[]) TO ai_hr_app;--> statement-breakpoint
-- Unlock a scope: the super admin alone, performance and potential together, with a remark. Moves stay. The Talent Box's unit locks, the late
-- pass and Start fresh are not here.
CREATE FUNCTION app.onehr_ye_calib_unlock(wanted_cycle integer, wanted_tier text, wanted_scope text, wanted_subjects integer[], remark text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); opened integer; note text := NULLIF(btrim(remark), '');
BEGIN
  IF NOT app.onehr_ye_calib_check(wanted_cycle, 'pm', wanted_tier, wanted_scope, wanted_subjects) THEN
    RAISE EXCEPTION 'yearend: only the super admin unlocks a calibration' USING ERRCODE = '42501'; END IF;
  IF note IS NULL OR cardinality(regexp_split_to_array(note, '\s+')) > 300 THEN
    RAISE EXCEPTION 'yearend: unlocking needs a remark of up to 300 words' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr_ye_calib:' || own::text, 0));
  UPDATE public.onehr_ye_calib_session s SET locked_at = NULL, locked_by = NULL WHERE s.tenant_id = own AND s.cycle_id = wanted_cycle
    AND s.tier = wanted_tier AND s.scope_key = wanted_scope AND s.locked_at IS NOT NULL;
  GET DIAGNOSTICS opened = ROW_COUNT;
  IF opened = 0 THEN RAISE EXCEPTION 'yearend: nothing here is locked' USING ERRCODE = '22023'; END IF;
  PERFORM app.onehr_ye_repin_ask(wanted_cycle, wanted_subjects,
    'calib_unlock_' || CASE WHEN wanted_tier = 'buceo' AND wanted_scope LIKE 'grp:%' THEN 'bugrp' ELSE wanted_tier END, NULL, NULL);
  PERFORM app.onehr_ye_calib_log('calibration_unlock', concat(wanted_tier, ' scope unlocked: ', wanted_scope, ' · ', note), NULL);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_unlock(integer, text, text, integer[], text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_unlock(integer, text, text, integer[], text) TO ai_hr_app;--> statement-breakpoint
-- The remarks a scope reads: its own, and the note of the tier below (the HOD's for a BU CEO or calibrator, the unit's for a BG CEO). Never the
-- caller's own person, so nobody reads what was written about them here. The calculation login has no remark column, so this is the one read.
CREATE FUNCTION app.onehr_ye_calib_remarks(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text, wanted_subjects integer[])
RETURNS TABLE(subject_id integer, tier text, adjusted_band text, remark text, gp_set boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id();
BEGIN
  PERFORM app.onehr_ye_calib_check(wanted_cycle, wanted_axis, wanted_tier, wanted_scope, wanted_subjects);
  RETURN QUERY SELECT a.subject_id, s.tier, a.adjusted_band, a.justification, COALESCE(a.gp_set = 1, false)
  FROM public.onehr_ye_calib_adjustment a
    JOIN public.onehr_ye_calib_session s ON s.tenant_id = own AND s.axis = a.axis AND s.id = a.session_id
    JOIN public.onehr_ye_person p ON p.tenant_id = own AND p.id = a.subject_id
  WHERE a.tenant_id = own AND a.axis = wanted_axis AND s.cycle_id = wanted_cycle AND a.subject_id = ANY(wanted_subjects)
    AND NOT app.onehr_ye_calib_is_self(a.subject_id)
    AND ((s.tier = wanted_tier AND s.scope_key = wanted_scope)
      OR (wanted_tier = 'buceo' AND s.tier = 'hod' AND s.scope_key = p.hod_id::text)
      OR (wanted_tier = 'bgceo' AND s.tier = 'buceo' AND CASE WHEN EXISTS (SELECT 1 FROM app.onehr_ye_calib_groups_of(ARRAY[p.id]))
        THEN s.scope_key IN (SELECT 'grp:' || k.group_id FROM app.onehr_ye_calib_groups_of(ARRAY[p.id]) k) ELSE s.scope_key = p.company END));
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_remarks(integer, text, text, text, integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_remarks(integer, text, text, text, integer[]) TO ai_hr_app;
