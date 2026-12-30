-- A unit name is unique inside a business group only: a unit's BU-level session, its lock and what it closes match on
-- business group AND unit. '' = not split (calibration groups, other tiers, and rows made before this).
ALTER TABLE public.onehr_ye_calib_session ADD COLUMN business_group text NOT NULL DEFAULT '';
--> statement-breakpoint
DO $$ BEGIN
  EXECUTE (SELECT format('ALTER TABLE public.onehr_ye_calib_session DROP CONSTRAINT %I', c.conname) FROM pg_constraint c
    WHERE c.conrelid = 'public.onehr_ye_calib_session'::regclass AND c.contype = 'u');
END $$;
--> statement-breakpoint
ALTER TABLE public.onehr_ye_calib_session ADD CONSTRAINT onehr_ye_calib_session_scope_key UNIQUE (tenant_id, axis, cycle_id, tier, scope_key, business_group);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ye_calib_check(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text, wanted_subjects integer[])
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
  -- the unit's session is one per business group: kept for app.onehr_ye_calib_open, for this transaction
  PERFORM set_config('app.ye_unit_bg', CASE WHEN wanted_tier = 'buceo' AND wanted_scope NOT LIKE 'grp:%'
    THEN COALESCE((SELECT min(p.business_group) FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.id = ANY(people)), '') ELSE '' END, true);
  RETURN super;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ye_calib_open(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); found_id integer;
  unit_bg constant text := CASE WHEN wanted_tier = 'buceo' AND wanted_scope NOT LIKE 'grp:%' THEN COALESCE(current_setting('app.ye_unit_bg', true), '') ELSE '' END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr_ye_calib:' || own::text, 0));
  SELECT s.id INTO found_id FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.axis = wanted_axis AND s.cycle_id = wanted_cycle
    AND s.tier = wanted_tier AND s.scope_key = wanted_scope
    AND s.business_group IN ('', unit_bg) ORDER BY (s.business_group = unit_bg) DESC, s.id LIMIT 1 FOR UPDATE;
  IF found_id IS NULL THEN
    SELECT COALESCE(max(s.id), 0) + 1 INTO found_id FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own;
    INSERT INTO public.onehr_ye_calib_session (tenant_id, axis, id, cycle_id, tier, scope_key, business_group)
      VALUES (own, wanted_axis, found_id, wanted_cycle, wanted_tier, wanted_scope, unit_bg);
  END IF;
  RETURN found_id;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ye_calib_closed(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_subjects integer[])
RETURNS TABLE(subject_id integer, reason text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, CASE
    WHEN EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = p.tenant_id AND r.cycle_id = wanted_cycle AND r.subject_id = p.id
      AND r.kind = wanted_axis) THEN 'released'
    WHEN wanted_tier = 'hod' AND EXISTS (SELECT 1 FROM public.onehr_ye_calib_session c WHERE c.tenant_id = p.tenant_id AND c.cycle_id = wanted_cycle
      AND c.axis = wanted_axis AND c.tier = 'buceo' AND c.locked_at IS NOT NULL AND c.business_group IN ('', p.business_group)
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
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ye_calib_unlock(wanted_cycle integer, wanted_tier text, wanted_scope text, wanted_subjects integer[], remark text)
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
    AND s.tier = wanted_tier AND s.scope_key = wanted_scope AND s.locked_at IS NOT NULL
    AND (wanted_tier <> 'buceo' OR s.business_group IN ('', COALESCE(current_setting('app.ye_unit_bg', true), '')));
  GET DIAGNOSTICS opened = ROW_COUNT;
  IF opened = 0 THEN RAISE EXCEPTION 'yearend: nothing here is locked' USING ERRCODE = '22023'; END IF;
  PERFORM app.onehr_ye_repin_ask(wanted_cycle, wanted_subjects,
    'calib_unlock_' || CASE WHEN wanted_tier = 'buceo' AND wanted_scope LIKE 'grp:%' THEN 'bugrp' ELSE wanted_tier END, NULL, NULL);
  PERFORM app.onehr_ye_calib_log('calibration_unlock', concat(wanted_tier, ' scope unlocked: ', wanted_scope, ' · ', note), NULL);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ye_calib_remarks(wanted_cycle integer, wanted_axis text, wanted_tier text, wanted_scope text, wanted_subjects integer[])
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
    AND ((s.tier = wanted_tier AND s.scope_key = wanted_scope AND (s.business_group = '' OR s.business_group = p.business_group))
      OR (wanted_tier = 'buceo' AND s.tier = 'hod' AND s.scope_key = p.hod_id::text)
      OR (wanted_tier = 'bgceo' AND s.tier = 'buceo' AND CASE WHEN EXISTS (SELECT 1 FROM app.onehr_ye_calib_groups_of(ARRAY[p.id]))
        THEN s.scope_key IN (SELECT 'grp:' || k.group_id FROM app.onehr_ye_calib_groups_of(ARRAY[p.id]) k) ELSE s.scope_key = p.company AND s.business_group IN ('', p.business_group) END));
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ye_tbox_scopes(who integer)
RETURNS TABLE (scope_key text, label text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 'grp:' || g.id::text, g.name FROM public.onehr_ye_calib_bu_group g
  WHERE g.tenant_id = app.current_tenant_id() AND g.active = 1 AND g.calibrator_id = who
  UNION ALL
  SELECT b.company, b.company FROM public.onehr_ye_buceo_seat b
  WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = who AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_calib_unit_join j
    WHERE j.tenant_id = b.tenant_id AND j.business_group = b.business_group AND j.company = b.company
      AND j.cycle_id = (SELECT min(c.id) FROM public.onehr_ye_cycle c WHERE c.tenant_id = b.tenant_id AND c.is_active = 1))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ye_tbox_state(wanted_cycle integer, wanted_scope text)
RETURNS TABLE (named boolean, mine boolean, pm_saved_at text, pot_saved_at text, pm_locked_at text, pot_locked_at text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS (SELECT app.onehr_ye_me() AS id),
  own AS (SELECT EXISTS (SELECT 1 FROM me, app.onehr_ye_tbox_scopes(me.id) s WHERE s.scope_key = wanted_scope) AS mine,
    EXISTS (SELECT 1 FROM public.onehr_ye_tbox_person p, me WHERE p.tenant_id = app.current_tenant_id() AND p.user_id = me.id) AS named),
  part AS (SELECT a.axis,
    (SELECT v.saved_at FROM public.onehr_ye_tbox_saved v WHERE v.tenant_id = app.current_tenant_id() AND v.cycle_id = wanted_cycle
      AND v.scope_key = wanted_scope AND v.axis = a.axis) AS saved,
    -- locked once every business group this person sits in under the name has its lock
    CASE WHEN NOT EXISTS (SELECT 1 FROM me, public.onehr_ye_buceo_seat b WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = me.id
        AND b.company = wanted_scope AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = b.tenant_id
          AND s.cycle_id = wanted_cycle AND s.scope_key = wanted_scope AND s.axis = a.axis AND s.tier = 'buceo' AND s.locked_at IS NOT NULL
          AND s.business_group IN ('', b.business_group)))
      THEN (SELECT max(s.locked_at) FROM public.onehr_ye_calib_session s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
        AND s.scope_key = wanted_scope AND s.axis = a.axis AND s.tier = 'buceo') END AS locked
    FROM (VALUES ('pm'), ('pot')) AS a(axis))
  SELECT own.named, own.mine,
    CASE WHEN own.mine THEN m.saved END, CASE WHEN own.mine THEN t.saved END,
    CASE WHEN own.mine THEN m.locked END, CASE WHEN own.mine THEN t.locked END
  FROM own, part m, part t WHERE m.axis = 'pm' AND t.axis = 'pot'
$$;
--> statement-breakpoint
-- Is this scope locked for these people: each one's own business group has its locked session.
CREATE FUNCTION app.onehr_ye_tbox_locked(wanted_cycle integer, wanted_axis text, wanted_scope text, wanted_subjects integer[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH l AS (SELECT s.business_group FROM public.onehr_ye_calib_session s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
    AND s.axis = wanted_axis AND s.tier = 'buceo' AND s.scope_key = wanted_scope AND s.locked_at IS NOT NULL)
  SELECT EXISTS (SELECT 1 FROM l) AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id()
    AND p.id = ANY(wanted_subjects) AND NOT EXISTS (SELECT 1 FROM l WHERE l.business_group IN ('', p.business_group)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_locked(integer, text, text, integer[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tbox_locked(integer, text, text, integer[]) TO ai_hr_app;
--> statement-breakpoint
-- One Lock covers every business group the unit name is held in, each on its own session.
CREATE OR REPLACE FUNCTION app.onehr_ye_tbox_lock(wanted_cycle integer, wanted_scope text, wanted_subjects integer[])
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE one_axis text; done integer := 0; part record;
BEGIN
  FOR part IN SELECT p.business_group AS bg, array_agg(p.id ORDER BY p.id) AS ids FROM public.onehr_ye_person p
    WHERE p.tenant_id = app.current_tenant_id() AND p.id = ANY(wanted_subjects) GROUP BY p.business_group ORDER BY p.business_group LOOP
    FOREACH one_axis IN ARRAY ARRAY['pm', 'pot'] LOOP
      PERFORM app.onehr_ye_calib_check(wanted_cycle, one_axis, 'buceo', wanted_scope, part.ids);
      IF app.onehr_ye_tbox_locked(wanted_cycle, one_axis, wanted_scope, part.ids) THEN CONTINUE; END IF;
      PERFORM app.onehr_ye_calib_lock(wanted_cycle, one_axis, 'buceo', wanted_scope, part.ids);
      done := done + 1;
    END LOOP;
  END LOOP;
  IF done = 0 THEN RAISE EXCEPTION 'yearend: already locked' USING ERRCODE = '22023'; END IF;
END $$;
