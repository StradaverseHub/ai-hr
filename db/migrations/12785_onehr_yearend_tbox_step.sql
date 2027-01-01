-- Who locks on the Talent Box: the people the super admin names (a seated BU CEO or the calibrator of an active BU
-- calibration group), and the Save of each table part. Reads and writes go through these functions.
-- A unit name is unique inside a business group only, so a unit's lock and Save are kept by business group AND unit.
-- '' = not split (calibration groups, other tiers, and rows made before this).
ALTER TABLE public.onehr_ye_calib_session ADD COLUMN business_group text NOT NULL DEFAULT '';--> statement-breakpoint
CREATE TABLE public.onehr_ye_tbox_person (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  user_id integer NOT NULL,
  added_by integer,
  added_at text NOT NULL DEFAULT to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  PRIMARY KEY (tenant_id, user_id)
);--> statement-breakpoint
CREATE TABLE public.onehr_ye_tbox_saved (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id integer NOT NULL,
  scope_key text NOT NULL,
  business_group text NOT NULL DEFAULT '',
  axis text NOT NULL CHECK (axis IN ('pm', 'pot')),
  saved_by integer,
  saved_at text NOT NULL DEFAULT to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  PRIMARY KEY (tenant_id, cycle_id, scope_key, business_group, axis)
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_tbox_person ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_ye_tbox_saved ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_tbox_person, public.onehr_ye_tbox_saved FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_ye_tbox_person, public.onehr_ye_tbox_saved TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_tbox_person_admin ON public.onehr_ye_tbox_person
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_ye_tbox_saved_admin ON public.onehr_ye_tbox_saved
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- A person's BU-level scopes: each active calibration group they calibrate, then each BU CEO seat they hold. A unit
-- calibrated together with others this cycle is left out. Internal: the functions below call it.
CREATE FUNCTION app.onehr_ye_tbox_scopes(who integer)
RETURNS TABLE (scope_key text, label text, business_group text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 'grp:' || g.id::text, g.name, '' FROM public.onehr_ye_calib_bu_group g
  WHERE g.tenant_id = app.current_tenant_id() AND g.active = 1 AND g.calibrator_id = who
  UNION ALL
  SELECT b.company, b.company, b.business_group FROM public.onehr_ye_buceo_seat b
  WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = who AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_calib_unit_join j
    WHERE j.tenant_id = b.tenant_id AND j.business_group = b.business_group AND (j.company = b.company OR j.lead = b.company)
      AND j.cycle_id = (SELECT min(c.id) FROM public.onehr_ye_cycle c WHERE c.tenant_id = b.tenant_id AND c.is_active = 1))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_scopes(integer) FROM PUBLIC;--> statement-breakpoint
-- The signed-in person's step on one scope, in one read.
CREATE FUNCTION app.onehr_ye_tbox_state(wanted_cycle integer, wanted_scope text, wanted_bg text)
RETURNS TABLE (named boolean, mine boolean, pm_saved_at text, pot_saved_at text, pm_locked_at text, pot_locked_at text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS (SELECT app.onehr_ye_me() AS id),
  own AS (SELECT EXISTS (SELECT 1 FROM me, app.onehr_ye_tbox_scopes(me.id) s WHERE s.scope_key = wanted_scope AND s.business_group IN ('', wanted_bg)) AS mine,
    EXISTS (SELECT 1 FROM public.onehr_ye_tbox_person p, me WHERE p.tenant_id = app.current_tenant_id() AND p.user_id = me.id) AS named),
  part AS (SELECT a.axis,
    (SELECT v.saved_at FROM public.onehr_ye_tbox_saved v WHERE v.tenant_id = app.current_tenant_id() AND v.cycle_id = wanted_cycle
      AND v.scope_key = wanted_scope AND v.axis = a.axis AND v.business_group = CASE WHEN wanted_scope LIKE 'grp:%' THEN '' ELSE wanted_bg END) AS saved,
    (SELECT max(s.locked_at) FROM public.onehr_ye_calib_session s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
      AND s.scope_key = wanted_scope AND s.axis = a.axis AND s.tier = 'buceo' AND s.business_group IN ('', wanted_bg)) AS locked
    FROM (VALUES ('pm'), ('pot')) AS a(axis))
  SELECT own.named, own.mine,
    CASE WHEN own.mine THEN m.saved END, CASE WHEN own.mine THEN t.saved END,
    CASE WHEN own.mine THEN m.locked END, CASE WHEN own.mine THEN t.locked END
  FROM own, part m, part t WHERE m.axis = 'pm' AND t.axis = 'pot'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_state(integer, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tbox_state(integer, text, text) TO ai_hr_app;--> statement-breakpoint
-- The Save of one table part: the named person's own scope, written once. Curve and dates are the server action's checks.
CREATE FUNCTION app.onehr_ye_tbox_save(wanted_cycle integer, wanted_axis text, wanted_scope text, wanted_subjects integer[])
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE own constant uuid := app.current_tenant_id(); me integer;
BEGIN
  PERFORM app.onehr_ye_calib_check(wanted_cycle, wanted_axis, 'buceo', wanted_scope, wanted_subjects);
  me := app.onehr_ye_me();
  IF NOT EXISTS (SELECT 1 FROM public.onehr_ye_tbox_person p WHERE p.tenant_id = own AND p.user_id = me)
    OR NOT EXISTS (SELECT 1 FROM app.onehr_ye_tbox_scopes(me) s WHERE s.scope_key = wanted_scope
      AND s.business_group IN ('', COALESCE(current_setting('app.ye_unit_bg', true), ''))) THEN
    RAISE EXCEPTION 'yearend: not your calibration' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.onehr_ye_tbox_saved (tenant_id, cycle_id, scope_key, business_group, axis, saved_by)
  VALUES (own, wanted_cycle, wanted_scope, COALESCE(current_setting('app.ye_unit_bg', true), ''), wanted_axis, me) ON CONFLICT DO NOTHING;
  PERFORM app.onehr_ye_calib_log('calib_tbox_save', format('%s saved for the Talent Box step: %s',
    CASE WHEN wanted_axis = 'pm' THEN 'Performance' ELSE 'Potential' END, wanted_scope), NULL);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_save(integer, text, text, integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tbox_save(integer, text, text, integer[]) TO ai_hr_app;--> statement-breakpoint
-- The admin's list and pick list in one read: everyone named, and everyone who may be.
CREATE FUNCTION app.onehr_ye_tbox_people()
RETURNS TABLE (user_id integer, full_name text, employee_id text, calibrates text, named boolean, locked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, p.full_name, p.employee_id,
    (SELECT string_agg(s.label, ', ') FROM app.onehr_ye_tbox_scopes(p.id) s), t.user_id IS NOT NULL,
    EXISTS (SELECT 1 FROM app.onehr_ye_tbox_scopes(p.id) s JOIN public.onehr_ye_calib_session k ON k.tenant_id = p.tenant_id
      AND k.scope_key = s.scope_key AND k.business_group IN ('', s.business_group) AND k.tier = 'buceo' AND k.locked_at IS NOT NULL
      AND k.cycle_id = (SELECT min(c.id) FROM public.onehr_ye_cycle c WHERE c.tenant_id = p.tenant_id AND c.is_active = 1))
  FROM public.onehr_ye_person p LEFT JOIN public.onehr_ye_tbox_person t ON t.tenant_id = p.tenant_id AND t.user_id = p.id
  WHERE p.tenant_id = app.current_tenant_id() AND app.onehr_ye_super() AND (t.user_id IS NOT NULL OR (p.role <> 'admin' AND p.left_at IS NULL
    AND (EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = p.tenant_id AND b.user_id = p.id)
      OR EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group g WHERE g.tenant_id = p.tenant_id AND g.active = 1 AND g.calibrator_id = p.id))))
  ORDER BY p.full_name, p.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_people() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tbox_people() TO ai_hr_app;--> statement-breakpoint
-- Add and Remove answer null when done, else the refusal in OneHR's words. The super admin's alone.
CREATE FUNCTION app.onehr_ye_tbox_person_add(wanted integer)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE own constant uuid := app.current_tenant_id(); who record; cyc integer; part text; made integer;
BEGIN
  IF own IS NULL OR NOT COALESCE(app.onehr_ye_super(), false) THEN
    RAISE EXCEPTION 'yearend: only the super admin gives the Talent Box step' USING ERRCODE = '42501'; END IF;
  SELECT p.full_name, p.role, p.left_at INTO who FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.id = wanted;
  IF NOT FOUND OR who.role = 'admin' OR who.left_at IS NOT NULL THEN RETURN 'Pick a person from the list.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = own AND b.user_id = wanted)
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group g WHERE g.tenant_id = own AND g.active = 1 AND g.calibrator_id = wanted) THEN
    RETURN format('%s is neither a BU CEO nor a BU-level calibrator, so there is no Talent Box step to give.', who.full_name); END IF;
  IF EXISTS (SELECT 1 FROM public.onehr_ye_tbox_person t WHERE t.tenant_id = own AND t.user_id = wanted) THEN
    RETURN format('%s already has the Talent Box step.', who.full_name); END IF;
  SELECT min(c.id) INTO cyc FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.is_active = 1;
  SELECT s.label INTO part FROM app.onehr_ye_tbox_scopes(wanted) s WHERE (SELECT count(*) FROM public.onehr_ye_calib_session k
    WHERE k.tenant_id = own AND k.cycle_id = cyc AND k.tier = 'buceo' AND k.scope_key = s.scope_key AND k.business_group IN ('', s.business_group) AND k.locked_at IS NOT NULL) = 1 LIMIT 1;
  IF part IS NOT NULL THEN
    RETURN format('%s has locked only one part of %s this cycle, so the Talent Box step cannot be given until it is unlocked.', who.full_name, part); END IF;
  -- no scope left although they are eligible: every unit of theirs is calibrated together with others
  IF NOT EXISTS (SELECT 1 FROM app.onehr_ye_tbox_scopes(wanted)) THEN
    RETURN format('%s''s unit is calibrated together with other units this cycle, and the Talent Box step does not cover joined units yet.', who.full_name); END IF;
  INSERT INTO public.onehr_ye_tbox_person (tenant_id, user_id, added_by) VALUES (own, wanted, app.onehr_ye_me())
  ON CONFLICT DO NOTHING RETURNING user_id INTO made;
  IF made IS NULL THEN RETURN format('%s already has the Talent Box step.', who.full_name); END IF;
  PERFORM app.onehr_ye_calib_log('calib_tbox_name_add', format('Talent Box step given to %s', who.full_name), wanted);
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_person_add(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tbox_person_add(integer) TO ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_ye_tbox_person_remove(wanted integer)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE own constant uuid := app.current_tenant_id(); label text; since text;
BEGIN
  IF own IS NULL OR NOT COALESCE(app.onehr_ye_super(), false) THEN
    RAISE EXCEPTION 'yearend: only the super admin takes the Talent Box step away' USING ERRCODE = '42501'; END IF;
  SELECT p.full_name, t.added_at INTO label, since FROM public.onehr_ye_tbox_person t
    JOIN public.onehr_ye_person p ON p.tenant_id = t.tenant_id AND p.id = t.user_id
  WHERE t.tenant_id = own AND t.user_id = wanted FOR UPDATE OF t;
  IF NOT FOUND THEN RETURN 'That person does not have the Talent Box step.'; END IF;
  -- only a lock made after the naming holds the step
  IF EXISTS (SELECT 1 FROM app.onehr_ye_tbox_scopes(wanted) s JOIN public.onehr_ye_calib_session k ON k.tenant_id = own
    AND k.scope_key = s.scope_key AND k.business_group IN ('', s.business_group) AND k.tier = 'buceo' AND k.locked_at >= since
    AND k.cycle_id = (SELECT min(c.id) FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.is_active = 1)) THEN
    RETURN format('%s has already locked a calibration this cycle, so the Talent Box step stays with them until it is unlocked.', label); END IF;
  DELETE FROM public.onehr_ye_tbox_person t WHERE t.tenant_id = own AND t.user_id = wanted;
  PERFORM app.onehr_ye_calib_log('calib_tbox_name_remove', format('Talent Box step taken from %s', label), wanted);
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_person_remove(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tbox_person_remove(integer) TO ai_hr_app;
