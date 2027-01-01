-- OneHR CSF set-up: the year, a unit's set-up dates, its coordinators and the given CSF roles, each with one writer.
-- Source: OneHR, onehr_csf.csf_role_set, onehr_csf_plan_edit.set_setup_open/close, onehr_csf_coord.admin_add_coordinators, admin_csf_calendar_setup.

-- A year that has been set up is running from its January, as OneHR's first month opens by date.
CREATE OR REPLACE FUNCTION app.onehr_csf_facts(wanted integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH plan AS (
    SELECT p.*, s.open_on, s.close_on, s.completed_at, y.fy IS NOT NULL AND (y.running OR (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date >= make_date(p.fy, 1, 1)) AS running,
      (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today,
      p.company_id = ANY (app.onehr_csf_units()) AS sees, p.company_id = ANY (app.onehr_csf_coord_units()) AS coord,
      p.status <> 'frozen' OR NOT EXISTS (SELECT 1 FROM public.onehr_csf_plan n WHERE n.tenant_id = p.tenant_id
        AND n.company_id = p.company_id AND n.fy = p.fy AND n.status = 'frozen' AND n.version > p.version) AS in_use,
      app.onehr_ye_super() AS super, coalesce(app.onehr_my_access() -> 'adminRole' -> 'items', '[]'::jsonb) AS items
    FROM public.onehr_csf_plan p
    LEFT JOIN public.onehr_csf_setup s ON s.tenant_id = p.tenant_id AND s.company_id = p.company_id AND s.fy = p.fy
    LEFT JOIN public.onehr_csf_year y ON y.tenant_id = p.tenant_id AND y.fy = p.fy
    WHERE p.tenant_id = app.current_tenant_id() AND p.id = wanted
      AND (p.company_id = ANY (app.onehr_csf_units() || app.onehr_csf_coord_units()) OR p.id = ANY (app.onehr_csf_my_plans()))
  )
  SELECT jsonb_build_object('status', status, 'inUse', in_use, 'super', super AND sees, 'coordinator', coord,
    'phase', CASE WHEN CASE WHEN close_on IS NOT NULL THEN today > close_on ELSE running END THEN 'checkin'
      WHEN open_on <= today THEN 'setup' WHEN running THEN 'checkin' ELSE 'signing' END,
    'me', app.onehr_ye_me(), 'ownerRole', app.onehr_csf_holds('owner'),
    'pageOpen', status = 'draft' AND completed_at IS NULL OR status = 'frozen' AND in_use,
    'pageAdmin', sees AND items ? CASE WHEN status = 'frozen' THEN 'csf.amend' ELSE 'csf.plan' END,
    'planKpiAdmin', sees AND (super OR items ? 'csf.plan_kpi'))
  FROM plan
$$;--> statement-breakpoint

CREATE FUNCTION app.onehr_csf_today() RETURNS date LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
$$;--> statement-breakpoint

-- The super admin, or an admin role with this page ticked.
CREATE FUNCTION app.onehr_csf_admin_has(item text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(app.onehr_ye_super(), false) OR coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? item, false)
$$;--> statement-breakpoint

-- Each writer checks everything and answers with what it does; it writes only when do_it is true.
CREATE FUNCTION app.onehr_csf_year_set(wanted integer, do_it boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_full')) THEN RAISE EXCEPTION 'That part of the CSF Scorecard is switched off here.' USING ERRCODE = '22023'; END IF;
  IF NOT app.onehr_csf_admin_has('csf.plan') THEN RAISE EXCEPTION 'Only the super admin or a CSF plan admin can do that.' USING ERRCODE = '42501'; END IF;
  IF wanted IS NULL OR wanted < 2020 OR wanted > 2040 THEN RAISE EXCEPTION 'Pick the financial year.' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.onehr_csf_year y WHERE y.tenant_id = app.current_tenant_id() AND y.fy = wanted) THEN
    RAISE EXCEPTION 'FY% already has its calendar.', wanted USING ERRCODE = '22023';
  END IF;
  IF do_it THEN
    INSERT INTO public.onehr_csf_year (tenant_id, fy) VALUES (app.current_tenant_id(), wanted);
    PERFORM app.onehr_csf_role_audit('csf_calendar_setup', format('FY%s: made its calendar', wanted), NULL);
  END IF;
  RETURN format('Make the calendar of FY%s.', wanted);
END $$;--> statement-breakpoint

-- which is open (the super admin) or close (a CSF plan admin of the unit too). A blank day clears it. seen is the day the page showed.
CREATE FUNCTION app.onehr_csf_setup_date_set(unit uuid, wanted integer, which text, day text, seen text, do_it boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  named text;
  had record;
  was date;
  other date;
  d date;
  said text;
BEGIN
  IF NOT (app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_full') AND app.onehr_csf_flag('onehr_csf_planedit')) THEN RAISE EXCEPTION 'Set-up dates are switched off here.' USING ERRCODE = '22023'; END IF;
  IF which IS NULL OR which NOT IN ('open', 'close') THEN RAISE EXCEPTION 'Pick a date.' USING ERRCODE = '22023'; END IF;
  IF which = 'open' AND NOT coalesce(app.onehr_ye_super(), false) THEN RAISE EXCEPTION 'Only the super admin can open set-up.' USING ERRCODE = '42501'; END IF;
  IF which = 'close' AND NOT coalesce(app.onehr_ye_super() OR app.onehr_csf_admin_has('csf.plan') AND unit = ANY (app.onehr_csf_admin_units()), false) THEN
    RAISE EXCEPTION 'Only the super admin or a CSF plan admin can do that.' USING ERRCODE = '42501';
  END IF;
  SELECT c.legal_name INTO named FROM public.company c WHERE c.tenant_id = t AND c.id = unit
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = t AND p.company_id = c.id AND p.fy = wanted);
  IF named IS NULL THEN RAISE EXCEPTION 'Pick a unit with a CSF plan for that year.' USING ERRCODE = '22023'; END IF;
  SELECT s.open_on, s.close_on INTO had FROM public.onehr_csf_setup s WHERE s.tenant_id = t AND s.company_id = unit AND s.fy = wanted FOR UPDATE;
  was := CASE which WHEN 'open' THEN had.open_on ELSE had.close_on END;
  other := CASE which WHEN 'open' THEN had.close_on ELSE had.open_on END;
  IF coalesce(was::text, '') <> coalesce(seen, '') THEN RAISE EXCEPTION 'The page is out of date: someone on it has changed. Reload and try again. Nothing was changed.' USING ERRCODE = '22023'; END IF;
  IF coalesce(btrim(day), '') <> '' THEN
    IF btrim(day) !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Pick a date.' USING ERRCODE = '22023'; END IF;
    BEGIN d := btrim(day)::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'Pick a date.' USING ERRCODE = '22023'; END;
  END IF;
  IF d IS NOT DISTINCT FROM was THEN RAISE EXCEPTION 'That is the date already set. Nothing was changed.' USING ERRCODE = '22023'; END IF;
  IF d IS NOT NULL THEN
    IF d < app.onehr_csf_today() OR d > make_date(wanted, 12, 31) THEN RAISE EXCEPTION 'Pick a date from today to the end of the plan''s financial year.' USING ERRCODE = '22023'; END IF;
    IF which = 'open' AND other IS NOT NULL AND d > other THEN RAISE EXCEPTION 'Set-up can''t open after its close date (%).', other USING ERRCODE = '22023'; END IF;
    IF which = 'close' AND other IS NOT NULL AND d < other THEN RAISE EXCEPTION 'The close date can''t be before the day set-up opens (%).', other USING ERRCODE = '22023'; END IF;
  END IF;
  said := CASE WHEN which = 'open' THEN CASE WHEN d IS NULL THEN 'Set-up open date cleared: back to the signing stage' ELSE format('Set-up opens on %s', d) END
    ELSE CASE WHEN d IS NULL THEN 'Set-up close date cleared' ELSE format('Set-up closes on %s', d) END END;
  IF do_it THEN
    INSERT INTO public.onehr_csf_setup (tenant_id, company_id, fy, open_on, close_on, set_by)
    VALUES (t, unit, wanted, CASE WHEN which = 'open' THEN d END, CASE WHEN which = 'close' THEN d END, app.current_user_id())
    ON CONFLICT (tenant_id, company_id, fy) DO UPDATE SET
      open_on = CASE WHEN which = 'open' THEN excluded.open_on ELSE onehr_csf_setup.open_on END,
      close_on = CASE WHEN which = 'close' THEN excluded.close_on ELSE onehr_csf_setup.close_on END, set_by = excluded.set_by, set_at = now();
    PERFORM app.onehr_csf_role_audit('csf_setup_' || which || '_date', format('%s FY%s: %s; set-up %s date %s > %s', named, wanted, said, which, coalesce(was::text, 'none'), coalesce(d::text, 'none')), NULL);
  END IF;
  RETURN format('%s, FY%s: %s.', named, wanted, said);
END $$;--> statement-breakpoint

-- seen is the unit's coordinators as the page showed them, lowest first.
CREATE FUNCTION app.onehr_csf_coordinator_set(op text, unit uuid, person_code text, seen integer[], do_it boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  named text;
  who record;
  now_ integer[];
BEGIN
  IF NOT (app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_full')) THEN RAISE EXCEPTION 'That part of the CSF Scorecard is switched off here.' USING ERRCODE = '22023'; END IF;
  IF NOT app.onehr_csf_admin_has('csf.plan') THEN RAISE EXCEPTION 'Only the super admin or a CSF plan admin can do that.' USING ERRCODE = '42501'; END IF;
  IF op IS NULL OR op NOT IN ('add', 'remove') THEN RAISE EXCEPTION 'Add or remove?' USING ERRCODE = '22023'; END IF;
  SELECT c.legal_name INTO named FROM public.company c WHERE c.tenant_id = t AND c.id = unit AND c.id = ANY (app.onehr_csf_admin_units())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = t AND p.company_id = c.id AND p.status = 'frozen') FOR NO KEY UPDATE;
  IF named IS NULL THEN RAISE EXCEPTION 'Pick a unit with a frozen plan that you look after.' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(array_agg(c.person_id ORDER BY c.person_id), '{}') INTO now_ FROM public.onehr_csf_unit_coordinator c WHERE c.tenant_id = t AND c.company_id = unit;
  IF now_ <> coalesce(seen, '{}') THEN RAISE EXCEPTION 'The page is out of date: someone on it has changed. Reload and try again. Nothing was changed.' USING ERRCODE = '22023'; END IF;
  SELECT p.id, p.employee_id, p.full_name, p.left_at INTO who FROM public.onehr_ye_person p WHERE p.tenant_id = t AND p.employee_id = btrim(person_code);
  IF who.id IS NULL THEN RAISE EXCEPTION 'Pick the CSF coordinator from the list. Nobody has that Employee ID.' USING ERRCODE = '22023'; END IF;
  IF op = 'add' THEN
    IF who.left_at IS NOT NULL OR app.onehr_csf_is_admin(who.id) THEN RAISE EXCEPTION 'Nobody active has that Employee ID.' USING ERRCODE = '22023'; END IF;
    IF who.id = ANY (now_) THEN RAISE EXCEPTION '% is already a CSF coordinator for %.', who.full_name, named USING ERRCODE = '22023'; END IF;
    IF who.id = ANY (app.onehr_csf_seated('bu_ceo', unit)) THEN
      RAISE EXCEPTION '% is the BU CEO of %, so can''t also be its CSF coordinator: the BU CEO reviews what the coordinator sends. Pick someone else, or move the BU CEO seat first.', who.full_name, named USING ERRCODE = '22023';
    END IF;
  ELSIF NOT who.id = ANY (now_) THEN RAISE EXCEPTION 'That person is not a CSF coordinator for %.', named USING ERRCODE = '22023';
  END IF;
  IF do_it THEN
    IF op = 'add' THEN INSERT INTO public.onehr_csf_unit_coordinator (tenant_id, company_id, person_id, set_by) VALUES (t, unit, who.id, app.current_user_id());
    ELSE DELETE FROM public.onehr_csf_unit_coordinator c WHERE c.tenant_id = t AND c.company_id = unit AND c.person_id = who.id;
    END IF;
    PERFORM app.onehr_csf_role_audit('csf_coord_' || op, format('%s: %s a CSF coordinator (Employee ID %s)', named, CASE op WHEN 'add' THEN 'added' ELSE 'took off' END, who.employee_id), who.id);
  END IF;
  RETURN format(CASE op WHEN 'add' THEN 'Make %s (%s) a CSF coordinator of %s.' ELSE 'Take %s (%s) off as a CSF coordinator of %s.' END, who.full_name, who.employee_id, named);
END $$;--> statement-breakpoint

-- The given roles, Coordinator and Owner: the super admin's alone. The leaders' roles follow their seats.
CREATE FUNCTION app.onehr_csf_given_role_set(op text, wanted_role text, person_code text, do_it boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  who record;
  held boolean;
  called text;
BEGIN
  IF NOT coalesce(app.onehr_ye_super(), false) THEN RAISE EXCEPTION 'Only the super admin gives or removes CSF roles.' USING ERRCODE = '42501'; END IF;
  IF NOT app.onehr_csf_flag('onehr_csf') THEN RAISE EXCEPTION 'The CSF Scorecard is switched off here.' USING ERRCODE = '22023'; END IF;
  IF wanted_role IS NULL OR wanted_role NOT IN ('coord', 'owner') THEN RAISE EXCEPTION 'There is no such CSF role.' USING ERRCODE = '22023'; END IF;
  IF op IS NULL OR op NOT IN ('add', 'remove') THEN RAISE EXCEPTION 'Add or remove?' USING ERRCODE = '22023'; END IF;
  called := CASE wanted_role WHEN 'coord' THEN 'Coordinator' ELSE 'Owner' END;
  SELECT p.id, p.employee_id, p.full_name, p.left_at INTO who FROM public.onehr_ye_person p WHERE p.tenant_id = t AND p.employee_id = btrim(person_code) FOR NO KEY UPDATE;
  IF who.id IS NULL THEN RAISE EXCEPTION 'That person isn''t in OneHR.' USING ERRCODE = '22023'; END IF;
  IF op = 'add' AND app.onehr_csf_is_admin(who.id) THEN RAISE EXCEPTION '% is an admin account: admins see CSF through their admin role, not a CSF role.', who.employee_id USING ERRCODE = '22023'; END IF;
  IF op = 'add' AND who.left_at IS NOT NULL THEN RAISE EXCEPTION '% has left.', who.employee_id USING ERRCODE = '22023'; END IF;
  held := EXISTS (SELECT 1 FROM public.onehr_csf_role_person r WHERE r.tenant_id = t AND r.role = wanted_role AND r.person_id = who.id);
  IF held = (op = 'add') THEN RAISE EXCEPTION 'The page is out of date: someone on it has changed. Reload and try again. Nothing was changed.' USING ERRCODE = '22023'; END IF;
  IF do_it THEN
    IF op = 'add' THEN INSERT INTO public.onehr_csf_role_person (tenant_id, role, person_id, added_by) VALUES (t, wanted_role, who.id, app.current_user_id());
    ELSE DELETE FROM public.onehr_csf_role_person r WHERE r.tenant_id = t AND r.role = wanted_role AND r.person_id = who.id;
    END IF;
    PERFORM app.onehr_csf_role_audit('csf_role_' || op, format('%s: CSF role %s %s (CSF set-up)', who.employee_id, called, CASE op WHEN 'add' THEN 'given' ELSE 'removed' END), who.id);
  END IF;
  RETURN format(CASE op WHEN 'add' THEN 'Give %s (%s) the CSF role %s.' ELSE 'Remove the CSF role of %s (%s): %s.' END, who.full_name, who.employee_id, called);
END $$;--> statement-breakpoint

-- What the set-up page shows the signed-in person for one year; each part is null when it is not theirs.
CREATE FUNCTION app.onehr_csf_setup_view(wanted integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  super boolean := coalesce(app.onehr_ye_super(), false);
  planner boolean := app.onehr_csf_admin_has('csf.plan');
  reader boolean := app.onehr_csf_admin_has('csf.read') OR app.onehr_csf_admin_has('csf.plan');
  whole boolean;
  dated boolean;
  units uuid[];
BEGIN
  IF NOT app.onehr_csf_flag('onehr_csf') OR NOT (super OR reader) THEN RETURN NULL; END IF;
  whole := app.onehr_csf_flag('onehr_csf_full');
  dated := whole AND app.onehr_csf_flag('onehr_csf_planedit') AND (super OR planner);
  units := app.onehr_csf_admin_units();
  RETURN jsonb_build_object(
    'year', CASE WHEN whole AND planner THEN jsonb_build_object('made', EXISTS (SELECT 1 FROM public.onehr_csf_year y WHERE y.tenant_id = t AND y.fy = wanted)) END,
    'dates', CASE WHEN dated THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name, 'open', coalesce(s.open_on::text, ''), 'close', coalesce(s.close_on::text, '')) ORDER BY c.legal_name), '[]')
      FROM public.company c LEFT JOIN public.onehr_csf_setup s ON s.tenant_id = c.tenant_id AND s.company_id = c.id AND s.fy = wanted
      WHERE c.tenant_id = t AND c.id = ANY (units) AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = t AND p.company_id = c.id AND p.fy = wanted)) END,
    'opens', super,
    'units', CASE WHEN whole AND reader THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name, 'people', (
        SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.employee_id, 'name', p.full_name) ORDER BY p.id), '[]') FROM public.onehr_csf_unit_coordinator k
        JOIN public.onehr_ye_person p ON p.tenant_id = k.tenant_id AND p.id = k.person_id WHERE k.tenant_id = t AND k.company_id = c.id)) ORDER BY c.legal_name), '[]')
      FROM public.company c WHERE c.tenant_id = t AND c.id = ANY (units) AND EXISTS (SELECT 1 FROM public.onehr_csf_plan f WHERE f.tenant_id = t AND f.company_id = c.id AND f.status = 'frozen')) END,
    'names', planner,
    'roles', CASE WHEN super THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('role', r.role, 'code', p.employee_id, 'name', p.full_name) ORDER BY r.role, p.employee_id), '[]')
      FROM public.onehr_csf_role_person r JOIN public.onehr_ye_person p ON p.tenant_id = r.tenant_id AND p.id = r.person_id WHERE r.tenant_id = t) END);
END $$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app.onehr_csf_today(), app.onehr_csf_admin_has(text), app.onehr_csf_year_set(integer, boolean), app.onehr_csf_setup_date_set(uuid, integer, text, text, text, boolean),
  app.onehr_csf_coordinator_set(text, uuid, text, integer[], boolean), app.onehr_csf_given_role_set(text, text, text, boolean), app.onehr_csf_setup_view(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_year_set(integer, boolean), app.onehr_csf_setup_date_set(uuid, integer, text, text, text, boolean),
  app.onehr_csf_coordinator_set(text, uuid, text, integer[], boolean), app.onehr_csf_given_role_set(text, text, text, boolean), app.onehr_csf_setup_view(integer) TO ai_hr_app;
