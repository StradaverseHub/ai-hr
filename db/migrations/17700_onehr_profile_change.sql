-- 17700: a change to a person's group, unit, department, grade or title. OneHR's Year-End records follow it in the Personnel
-- writer's own transaction. Personnel stays the only writer of the facts: every function below reads the new facts from the stored
-- employment and assignment, so a caller names a person, never a value. app.onehr_profile_claim is the door: it opens only while
-- OneHR's copy differs from Personnel's facts, and each write asks for the row it left in the same transaction. A second run finds
-- no difference and does nothing. Definers, because whoever records the change need not be a OneHR administrator.
-- No released band, result pin or organisation at release is written. Additive: two tables, one column, functions; no backfill.
CREATE TABLE public.onehr_ye_profile_follow (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id bigint GENERATED ALWAYS AS IDENTITY,
  person_id integer NOT NULL,
  xact xid8 NOT NULL DEFAULT pg_current_xact_id(),
  old_facts jsonb NOT NULL,
  new_facts jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);--> statement-breakpoint
CREATE INDEX onehr_ye_profile_follow_person ON public.onehr_ye_profile_follow (tenant_id, person_id, id);--> statement-breakpoint
-- When a person last moved into a calibration scope, one row a level.
CREATE TABLE public.onehr_ye_scope_move (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  user_id integer NOT NULL,
  level text NOT NULL CHECK (level IN ('bg', 'unit', 'bu')),
  moved_at text NOT NULL DEFAULT to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  PRIMARY KEY (tenant_id, user_id, level)
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_profile_follow ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_profile_follow FROM PUBLIC, ai_hr_app;--> statement-breakpoint
ALTER TABLE public.onehr_ye_scope_move ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_scope_move FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_ye_scope_move TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_scope_move_admin ON public.onehr_ye_scope_move
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid)))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid)));--> statement-breakpoint
-- Why a 360 rating was archived, so only those a profile change archived come back.
ALTER TABLE public.onehr_ye_assignment ADD COLUMN archive_reason text;--> statement-breakpoint

-- Personnel's facts today and OneHR's copy of them; NULL for someone who is not in OneHR. `companies` is the unit and everything above
-- it: the caller names the group with the core intake's own rule. A fact Personnel does not hold keeps OneHR's.
CREATE FUNCTION app.onehr_profile_facts(p_employment uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE up(id, name, parent, seen) AS (
    SELECT c.id, c.legal_name, c.parent_company_id, ARRAY[c.id] FROM public.employment e
      JOIN public.company c ON c.id = e.company_id AND c.tenant_id = e.tenant_id
      WHERE e.id = p_employment AND e.tenant_id = app.current_tenant_id()
    UNION ALL
    SELECT c.id, c.legal_name, c.parent_company_id, up.seen || c.id FROM up
      JOIN public.company c ON c.id = up.parent AND c.tenant_id = app.current_tenant_id() WHERE c.id <> ALL (up.seen)
  )
  SELECT jsonb_build_object('personId', p.id, 'companyId', e.company_id,
    'companies', (SELECT jsonb_agg(jsonb_build_object('id', up.id, 'name', up.name, 'parentId', up.parent)) FROM up),
    'old', jsonb_build_object('businessGroup', p.business_group, 'company', p.company, 'department', p.department, 'jobTitle', p.job_title, 'jobGrade', p.job_grade),
    'new', jsonb_build_object('department', coalesce(nullif(btrim(d.name), ''), p.department), 'jobTitle', coalesce(nullif(btrim(s.title), ''), p.job_title),
      'jobGrade', coalesce(nullif(regexp_replace(btrim(g.name), '^JG\s*(?=\d+$)', '', 'i'), ''), p.job_grade)))
  FROM public.employment e
  JOIN public.onehr_ye_person p ON p.tenant_id = e.tenant_id AND p.employment_id = e.id AND p.left_at IS NULL AND p.role <> 'admin'
  LEFT JOIN LATERAL (SELECT a.department_id, a.position_id FROM public.assignment a WHERE a.tenant_id = e.tenant_id AND a.employment_id = e.id
    AND a.superseded_at IS NULL AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC LIMIT 1) a ON true
  LEFT JOIN public.department d ON d.id = a.department_id AND d.tenant_id = e.tenant_id
  LEFT JOIN public.position s ON s.id = a.position_id AND s.tenant_id = e.tenant_id
  LEFT JOIN public.job_grade g ON g.id = e.grade_id AND g.tenant_id = e.tenant_id
  WHERE e.id = p_employment AND e.tenant_id = app.current_tenant_id() AND e.voided_at IS NULL
  ORDER BY p.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_facts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_facts(uuid) TO ai_hr_app;--> statement-breakpoint

-- The names given that are not exactly one company in ai-hr. A name OneHR does not hold yet is no gap.
CREATE FUNCTION app.onehr_profile_missing_units(p_names text[]) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT n ORDER BY n), '{}') FROM unnest(p_names) n
  WHERE coalesce(btrim(n), '') <> '' AND (SELECT count(*) FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.legal_name = n) <> 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_missing_units(text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_missing_units(text[]) TO ai_hr_app;--> statement-breakpoint

-- Who calibrates them at BU level (OneHR's `_profile_scope_keys`). Internal.
CREATE FUNCTION app.onehr_profile_scope(p_person integer, p_bg text, p_co text, p_dept text, p_drop integer[]) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  hit text[];
BEGIN
  SELECT array_agg('grp:' || g.id ORDER BY g.id) INTO hit FROM public.onehr_ye_calib_bu_group g
    JOIN public.onehr_ye_calib_bu_group_person x ON x.tenant_id = t AND x.group_id = g.id AND x.user_id = p_person AND x.business_group = p_bg
    WHERE g.tenant_id = t AND g.active = 1 AND g.calibrator_id <> p_person AND g.id <> ALL (p_drop);
  IF hit IS NOT NULL THEN RETURN hit; END IF;
  IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group g JOIN public.onehr_ye_calib_bu_group_unit u ON u.tenant_id = t AND u.group_id = g.id
      WHERE g.tenant_id = t AND g.active = 1 AND g.business_group = p_bg AND u.company = p_co AND u.department = btrim(coalesce(p_dept, ''))) THEN
    SELECT array_agg('grp:' || g.id ORDER BY g.id) INTO hit FROM public.onehr_ye_calib_bu_group g
      JOIN public.onehr_ye_calib_bu_group_unit u ON u.tenant_id = t AND u.group_id = g.id AND u.company = p_co AND u.department = btrim(coalesce(p_dept, ''))
      WHERE g.tenant_id = t AND g.active = 1 AND g.business_group = p_bg AND g.calibrator_id <> p_person
        AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group_out o WHERE o.tenant_id = t AND o.group_id = g.id AND o.user_id = p_person);
    RETURN coalesce(hit, ARRAY[p_co]);
  END IF;
  SELECT array_agg('grp:' || g.id ORDER BY g.id) INTO hit FROM public.onehr_ye_calib_bu_group g
    JOIN public.onehr_ye_calib_bu_group_left l ON l.tenant_id = t AND l.group_id = g.id AND l.company = p_co
    WHERE g.tenant_id = t AND g.active = 1 AND g.business_group = p_bg AND g.calibrator_id <> p_person;
  RETURN coalesce(hit, ARRAY[p_co]);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_scope(integer, text, text, text, integer[]) FROM PUBLIC;--> statement-breakpoint

-- The BU calibration groups that name them but do not hold the unit they move to, inside one group. Internal.
CREATE FUNCTION app.onehr_profile_drops(p_person integer, p_old_bg text, p_old_co text, p_new_bg text, p_new_co text) RETURNS TABLE(id integer, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH g AS (
    SELECT g.id, g.name, g.company FROM public.onehr_ye_calib_bu_group_person x
    JOIN public.onehr_ye_calib_bu_group g ON g.tenant_id = x.tenant_id AND g.id = x.group_id AND g.active = 1
    WHERE x.tenant_id = app.current_tenant_id() AND x.user_id = p_person AND x.business_group = p_old_bg
      AND coalesce(p_old_bg, '') = coalesce(p_new_bg, '') AND coalesce(p_old_co, '') <> coalesce(p_new_co, '')
  ), held AS (
    SELECT u.group_id, u.company FROM public.onehr_ye_calib_bu_group_unit u WHERE u.tenant_id = app.current_tenant_id()
    UNION SELECT l.group_id, l.company FROM public.onehr_ye_calib_bu_group_left l WHERE l.tenant_id = app.current_tenant_id()
    UNION SELECT x.group_id, coalesce(nullif(o.calib_company, ''), o.company) FROM public.onehr_ye_calib_bu_group_person x
      JOIN public.onehr_ye_person o ON o.tenant_id = x.tenant_id AND o.id = x.user_id
        AND CASE WHEN nullif(o.calib_company, '') IS NULL THEN o.business_group ELSE coalesce(nullif(o.calib_business_group, ''), o.business_group) END = x.business_group
      WHERE x.tenant_id = app.current_tenant_id() AND x.user_id <> p_person AND coalesce(nullif(o.calib_company, ''), o.company) <> ''
  )
  SELECT g.id, g.name FROM g WHERE NOT EXISTS (SELECT 1 FROM held WHERE held.group_id = g.id AND held.company = p_new_co)
    AND (EXISTS (SELECT 1 FROM held WHERE held.group_id = g.id) OR g.company IS DISTINCT FROM p_new_co)
  ORDER BY g.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_drops(integer, text, text, text, text) FROM PUBLIC;--> statement-breakpoint

-- What the plan needs to know. Answers a OneHR administrator, or the writer whose change has just made the two sets of facts differ.
-- `p_new` is only what is being asked about: nothing here writes.
CREATE FUNCTION app.onehr_profile_state(p_employment uuid, p_new jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f jsonb := app.onehr_profile_facts(p_employment);
  p record;
  c record;
  old_bg text; old_co text; new_bg text; new_co text;
  drops jsonb;
  drop_ids integer[];
BEGIN
  IF f IS NULL THEN RETURN NULL; END IF;
  IF NOT coalesce(app.onehr_admin(NULL::uuid), false) AND (f->'old') - 'businessGroup' - 'company' = f->'new'
     AND f->'old'->>'company' IS NOT DISTINCT FROM (SELECT x->>'name' FROM jsonb_array_elements(f->'companies') x WHERE x->>'id' = f->>'companyId')
     AND f->'old'->>'businessGroup' IS NOT DISTINCT FROM (SELECT x->>'name' FROM jsonb_array_elements(f->'companies') x WHERE x->>'parentId' IS NULL LIMIT 1)
  THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.onehr_ye_person WHERE tenant_id = t AND id = (f->>'personId')::integer;
  SELECT * INTO c FROM public.onehr_ye_cycle WHERE tenant_id = t AND is_active = 1 ORDER BY id LIMIT 1;
  IF nullif(p.calib_company, '') IS NOT NULL THEN
    old_bg := coalesce(nullif(p.calib_business_group, ''), p.business_group); old_co := p.calib_company; new_bg := old_bg; new_co := old_co;
  ELSE
    old_bg := p.business_group; old_co := p.company; new_bg := p_new->>'businessGroup'; new_co := p_new->>'company';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name)), '[]'), coalesce(array_agg(d.id), '{}') INTO drops, drop_ids
    FROM app.onehr_profile_drops(p.id, old_bg, old_co, new_bg, new_co) d;
  RETURN jsonb_build_object(
    'buCeoSeatUnits', (SELECT coalesce(jsonb_agg(s.company ORDER BY s.business_group, s.company), '[]') FROM public.onehr_ye_buceo_seat s WHERE s.tenant_id = t AND s.user_id = p.id),
    'bgCeoOfGroup', p.bgceo_bg,
    'calibrationGroupNames', (SELECT coalesce(jsonb_agg(g.name ORDER BY g.name), '[]') FROM public.onehr_ye_calib_bu_group g WHERE g.tenant_id = t AND g.calibrator_id = p.id AND g.active = 1),
    'groupChiefCount', (SELECT count(*) FROM public.onehr_ye_pm_group g WHERE g.tenant_id = t AND g.calibrator_id = p.id),
    'hodOfCount', (SELECT count(*) FROM public.onehr_ye_person o WHERE o.tenant_id = t AND o.hod_id = p.id AND o.left_at IS NULL AND o.role <> 'admin'),
    'bandTiers', (SELECT coalesce(jsonb_agg(DISTINCT s.tier), '[]') FROM public.onehr_ye_calib_adjustment a
      JOIN public.onehr_ye_calib_session s ON s.tenant_id = t AND s.axis = a.axis AND s.id = a.session_id
      WHERE a.tenant_id = t AND a.subject_id = p.id AND s.cycle_id = c.id AND a.adjusted_band <> ''),
    'released', EXISTS (SELECT 1 FROM public.onehr_ye_result_release r WHERE r.tenant_id = t AND r.cycle_id = c.id AND r.subject_id = p.id)
      OR EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = t AND r.cycle_id = c.id AND r.subject_id = p.id),
    'buScopeChanges', app.onehr_profile_scope(p.id, old_bg, old_co, p.department, '{}') IS DISTINCT FROM app.onehr_profile_scope(p.id, new_bg, new_co, p_new->>'department', drop_ids),
    'drops', drops,
    'calibUnit', CASE WHEN nullif(p.calib_company, '') IS NOT NULL THEN jsonb_build_object('businessGroup', old_bg, 'company', old_co) END,
    'confirmationDate', p.confirmation_date, 'yearsOfService', p.years_of_service,
    'handRoleModules', CASE WHEN p.user_role_id IS NOT NULL THEN (SELECT coalesce(jsonb_agg(m.module), '[]') FROM public.onehr_ye_user_role_module m WHERE m.tenant_id = t AND m.role_id = p.user_role_id) END,
    'fullModules', (SELECT coalesce(jsonb_agg(m.module), '[]') FROM public.onehr_ye_user_role r JOIN public.onehr_ye_user_role_module m ON m.tenant_id = t AND m.role_id = r.id WHERE r.tenant_id = t AND r.builtin = 'full'),
    'basicModules', (SELECT coalesce(jsonb_agg(m.module), '[]') FROM public.onehr_ye_user_role r JOIN public.onehr_ye_user_role_module m ON m.tenant_id = t AND m.role_id = r.id WHERE r.tenant_id = t AND r.builtin = 'basic'),
    'settings', (SELECT coalesce(jsonb_object_agg(s.key, s.value), '{}') FROM public.onehr_ye_app_setting s WHERE s.tenant_id = t AND s.key IN ('tiers', 'urole_service_counts')),
    'cycle', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id', c.id, 'name', c.name, 'minJobGrade', c.min_job_grade, 'tiersJson', c.tiers_json,
      'exclusions', (SELECT coalesce(jsonb_agg(jsonb_build_object('businessGroup', x.business_group, 'company', x.company, 'department', x.department)), '[]')
        FROM public.onehr_ye_cycle_exclusion x WHERE x.tenant_id = t AND x.cycle_id = c.id),
      'offline', EXISTS (SELECT 1 FROM public.onehr_ye_offline_result o WHERE o.tenant_id = t AND o.cycle_id = c.id AND o.subject_id = p.id AND o.scope = 'pmtm' AND o.status = 'current'),
      'override', (SELECT x.mode FROM public.onehr_ye_cycle_participant x WHERE x.tenant_id = t AND x.cycle_id = c.id AND x.subject_id = p.id)) END);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_state(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_state(uuid, jsonb) TO ai_hr_app;--> statement-breakpoint

-- One activity row, by whoever is signed in. Internal.
CREATE FUNCTION app.onehr_profile_log(p_person integer, p_action text, p_detail text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
BEGIN
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (t, (SELECT x.id FROM public.onehr_ye_person x JOIN public.employment e ON e.id = x.employment_id AND e.tenant_id = t
      JOIN public.app_user u ON u.person_id = e.person_id AND u.tenant_id = t WHERE x.tenant_id = t AND u.id = app.current_user_id() ORDER BY x.id LIMIT 1), p_action, 'user:' || p_person || ': ' || p_detail);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_log(integer,text,text) FROM PUBLIC;--> statement-breakpoint

-- The change this transaction is following for the person; without one, no write below runs. Internal.
CREATE FUNCTION app.onehr_profile_followed(p_employment uuid) RETURNS public.onehr_ye_profile_follow LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow;
BEGIN
  SELECT x.* INTO f FROM public.onehr_ye_profile_follow x JOIN public.onehr_ye_person p ON p.tenant_id = t AND p.id = x.person_id AND p.employment_id = p_employment
    WHERE x.tenant_id = t AND x.xact = pg_current_xact_id() ORDER BY x.id DESC LIMIT 1;
  IF f.id IS NULL THEN RAISE EXCEPTION 'onehr_profile_change_not_claimed' USING ERRCODE = '42501'; END IF;
  RETURN f;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_followed(uuid) FROM PUBLIC;--> statement-breakpoint


-- Write 1, the door. Takes the change, moves OneHR's copy onto Personnel's facts and logs it. FALSE when there is nothing to follow.
-- `p_group` names the group's company: it must stand above the unit and have nothing above itself.
CREATE FUNCTION app.onehr_profile_claim(p_employment uuid, p_group uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f jsonb;
  p record;
  unit text;
  grp text;
  old_f jsonb;
  new_f jsonb;
  keep boolean;
  drops integer[];
BEGIN
  SELECT x.id INTO p FROM public.onehr_ye_person x WHERE x.tenant_id = t AND x.employment_id = p_employment ORDER BY x.id LIMIT 1 FOR UPDATE;
  f := app.onehr_profile_facts(p_employment);
  IF f IS NULL THEN RETURN false; END IF;
  SELECT * INTO p FROM public.onehr_ye_person x WHERE x.tenant_id = t AND x.id = (f->>'personId')::integer FOR UPDATE;
  SELECT x->>'name' INTO unit FROM jsonb_array_elements(f->'companies') x WHERE x->>'id' = f->>'companyId';
  SELECT x->>'name' INTO grp FROM jsonb_array_elements(f->'companies') x WHERE x->>'id' = p_group::text AND x->>'parentId' IS NULL;
  IF grp IS NULL THEN RAISE EXCEPTION 'onehr_profile_group_not_above_unit' USING ERRCODE = '22023'; END IF;
  IF cardinality(app.onehr_profile_missing_units(ARRAY[p.business_group, p.company, grp, unit])) > 0 THEN
    RAISE EXCEPTION 'onehr_profile_unit_not_matched' USING ERRCODE = '22023';
  END IF;
  old_f := f->'old';
  new_f := (f->'new') || jsonb_build_object('businessGroup', grp, 'company', unit);
  IF old_f = new_f THEN RETURN false; END IF;
  keep := nullif(p.calib_company, '') IS NOT NULL;
  old_f := old_f || jsonb_build_object('calibGroup', CASE WHEN keep THEN coalesce(nullif(p.calib_business_group, ''), p.business_group) ELSE p.business_group END,
    'calibUnit', CASE WHEN keep THEN p.calib_company ELSE p.company END);
  new_f := new_f || jsonb_build_object('calibGroup', CASE WHEN keep THEN old_f->>'calibGroup' ELSE grp END, 'calibUnit', CASE WHEN keep THEN p.calib_company ELSE unit END);
  SELECT coalesce(array_agg(d.id), '{}') INTO drops FROM app.onehr_profile_drops(p.id, old_f->>'calibGroup', old_f->>'calibUnit', new_f->>'calibGroup', new_f->>'calibUnit') d;
  new_f := new_f || jsonb_build_object('scopeMoved',
    app.onehr_profile_scope(p.id, old_f->>'calibGroup', old_f->>'calibUnit', old_f->>'department', '{}')
      IS DISTINCT FROM app.onehr_profile_scope(p.id, new_f->>'calibGroup', new_f->>'calibUnit', new_f->>'department', drops));
  INSERT INTO public.onehr_ye_profile_follow (tenant_id, person_id, old_facts, new_facts) VALUES (t, p.id, old_f, new_f);
  UPDATE public.onehr_ye_person SET business_group = grp, company = unit, department = new_f->>'department', job_title = new_f->>'jobTitle', job_grade = new_f->>'jobGrade'
    WHERE tenant_id = t AND id = p.id;
  PERFORM app.onehr_profile_log(p.id, 'profile_change', (SELECT string_agg(o.key, ', ' ORDER BY o.key) FROM jsonb_each_text(f->'old') o WHERE o.value IS DISTINCT FROM new_f->>o.key));
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_claim(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_claim(uuid,uuid) TO ai_hr_app;--> statement-breakpoint

-- Write 2: the Calibration BU setting, once it says the same as their unit.
CREATE FUNCTION app.onehr_profile_clear_calib(p_employment uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
BEGIN
  UPDATE public.onehr_ye_person p SET calib_business_group = NULL, calib_company = NULL WHERE p.tenant_id = t AND p.id = f.person_id
    AND nullif(p.calib_company, '') = p.company AND coalesce(nullif(p.calib_business_group, ''), p.business_group) = p.business_group;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM app.onehr_profile_log(f.person_id, 'calib_unit_cleared', 'same as unit on file');
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_clear_calib(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_clear_calib(uuid) TO ai_hr_app;--> statement-breakpoint

-- Write 3: a group move, for the active cycle's KPI lines and the old group's calibration picks. Returns how many of each moved.
CREATE FUNCTION app.onehr_profile_move_group(p_employment uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
  old_bg text := f.old_facts->>'businessGroup';
  new_bg text := f.new_facts->>'businessGroup';
  cyc integer := (SELECT c.id FROM public.onehr_ye_cycle c WHERE c.tenant_id = t AND c.is_active = 1 ORDER BY c.id LIMIT 1);
  picks integer := 0;
  held integer := 0;
  back integer := 0;
  frame text := (SELECT c.mechanism || ':' || coalesce(c.variant, 'base') FROM public.onehr_ye_pm_bg_config c WHERE c.tenant_id = t AND c.business_group = new_bg);
BEGIN
  IF coalesce(old_bg, '') = '' OR coalesce(new_bg, '') = '' OR old_bg = new_bg THEN RETURN jsonb_build_object('picks', 0, 'held', 0, 'back', 0); END IF;
  IF f.old_facts->>'calibGroup' IS DISTINCT FROM f.new_facts->>'calibGroup' THEN
    DELETE FROM public.onehr_ye_calib_bu_group_person x WHERE x.tenant_id = t AND x.user_id = f.person_id AND x.business_group = f.old_facts->>'calibGroup';
    GET DIAGNOSTICS picks = ROW_COUNT;
  END IF;
  IF frame = (SELECT c.mechanism || ':' || coalesce(c.variant, 'base') FROM public.onehr_ye_pm_bg_config c WHERE c.tenant_id = t AND c.business_group = old_bg) THEN
    UPDATE public.onehr_ye_kpi_target k SET business_group = new_bg WHERE k.tenant_id = t AND k.cycle_id = cyc AND k.subject_id = f.person_id AND k.bg_pending = 0;
  ELSE
    UPDATE public.onehr_ye_kpi_target k SET bg_pending = 1 WHERE k.tenant_id = t AND k.cycle_id = cyc AND k.subject_id = f.person_id
      AND k.rating_line = 0 AND k.bg_pending = 0 AND k.business_group <> new_bg;
    GET DIAGNOSTICS held = ROW_COUNT;
  END IF;
  UPDATE public.onehr_ye_kpi_target k SET business_group = new_bg, bg_pending = 0 WHERE k.tenant_id = t AND k.cycle_id = cyc AND k.subject_id = f.person_id AND k.bg_pending = 1
    AND (k.business_group = new_bg OR frame = (SELECT c.mechanism || ':' || coalesce(c.variant, 'base') FROM public.onehr_ye_pm_bg_config c WHERE c.tenant_id = t AND c.business_group = k.business_group));
  GET DIAGNOSTICS back = ROW_COUNT;
  RETURN jsonb_build_object('picks', picks, 'held', held, 'back', back);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_move_group(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_move_group(uuid) TO ai_hr_app;--> statement-breakpoint

-- Write 4: out of the calibration groups that name them but do not hold their new unit, worked out here again.
CREATE FUNCTION app.onehr_profile_drop_picks(p_employment uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
  n integer;
BEGIN
  DELETE FROM public.onehr_ye_calib_bu_group_person x WHERE x.tenant_id = t AND x.user_id = f.person_id AND x.business_group = f.old_facts->>'calibGroup'
    AND x.group_id IN (SELECT d.id FROM app.onehr_profile_drops(f.person_id, f.old_facts->>'calibGroup', f.old_facts->>'calibUnit', f.new_facts->>'calibGroup', f.new_facts->>'calibUnit') d);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_drop_picks(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_drop_picks(uuid) TO ai_hr_app;--> statement-breakpoint

-- Write 5: 360 ratings of them in the active cycle are put away when they stop taking part, and those come back when they take part
-- again. Nothing once their 360 result is released.
CREATE FUNCTION app.onehr_profile_sync_ratings(p_employment uuid, p_takes_part boolean) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
  cyc integer := (SELECT c.id FROM public.onehr_ye_cycle c WHERE c.tenant_id = t AND c.is_active = 1 ORDER BY c.id LIMIT 1);
  n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.onehr_ye_result_release r WHERE r.tenant_id = t AND r.cycle_id = cyc AND r.subject_id = f.person_id AND r.kind = 'pot') THEN RETURN 0; END IF;
  UPDATE public.onehr_ye_assignment a SET archived = CASE WHEN p_takes_part THEN 0 ELSE 1 END, archive_reason = CASE WHEN p_takes_part THEN NULL ELSE 'not_taking_part' END
    WHERE a.tenant_id = t AND a.cycle_id = cyc AND a.subject_id = f.person_id
      AND CASE WHEN p_takes_part THEN a.archived = 1 AND a.archive_reason = 'not_taking_part' ELSE a.archived = 0 END;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_sync_ratings(uuid,boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_sync_ratings(uuid,boolean) TO ai_hr_app;--> statement-breakpoint

-- Write 6: when they came into their new calibration scopes.
CREATE FUNCTION app.onehr_profile_stamp_scope(p_employment uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
BEGIN
  INSERT INTO public.onehr_ye_scope_move (tenant_id, user_id, level)
    SELECT t, f.person_id, l.level FROM (VALUES
      ('bg', f.old_facts->>'calibGroup' IS DISTINCT FROM f.new_facts->>'calibGroup'),
      ('unit', f.old_facts->>'calibGroup' IS DISTINCT FROM f.new_facts->>'calibGroup' OR f.old_facts->>'calibUnit' IS DISTINCT FROM f.new_facts->>'calibUnit'),
      ('bu', f.old_facts->>'calibGroup' IS DISTINCT FROM f.new_facts->>'calibGroup' OR f.old_facts->>'calibUnit' IS DISTINCT FROM f.new_facts->>'calibUnit'
        OR (f.new_facts->>'scopeMoved')::boolean)) l(level, moved) WHERE l.moved
  ON CONFLICT (tenant_id, user_id, level) DO UPDATE SET moved_at = excluded.moved_at;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_stamp_scope(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_stamp_scope(uuid) TO ai_hr_app;--> statement-breakpoint

-- Write 7: their pending 360 ratings take the statements of the tier their new grade falls in; a submitted one is never touched.
CREATE FUNCTION app.onehr_profile_retier(p_employment uuid, p_tier integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
  cyc integer := (SELECT c.id FROM public.onehr_ye_cycle c WHERE c.tenant_id = t AND c.is_active = 1 ORDER BY c.id LIMIT 1);
  ids integer[];
BEGIN
  IF f.old_facts->>'jobGrade' IS NOT DISTINCT FROM f.new_facts->>'jobGrade'
     OR NOT EXISTS (SELECT 1 FROM public.onehr_ye_cycle_statement s WHERE s.tenant_id = t AND s.cycle_id = cyc AND s.tier_n = p_tier) THEN RETURN 0; END IF;
  SELECT array_agg(a.id) INTO ids FROM public.onehr_ye_assignment a WHERE a.tenant_id = t AND a.cycle_id = cyc AND a.subject_id = f.person_id AND a.status = 'pending' AND a.archived = 0
    AND EXISTS (SELECT 1 FROM public.onehr_ye_response r WHERE r.tenant_id = t AND r.assignment_id = a.id);
  IF ids IS NULL THEN RETURN 0; END IF;
  DELETE FROM public.onehr_ye_response r WHERE r.tenant_id = t AND r.assignment_id = ANY (ids)
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_cycle_statement s WHERE s.tenant_id = t AND s.id = r.statement_id AND s.cycle_id = cyc AND s.tier_n = p_tier);
  INSERT INTO public.onehr_ye_response (tenant_id, assignment_id, statement_id)
    SELECT t, i, s.id FROM unnest(ids) i JOIN public.onehr_ye_cycle_statement s ON s.tenant_id = t AND s.cycle_id = cyc AND s.tier_n = p_tier
    ON CONFLICT DO NOTHING;
  RETURN cardinality(ids);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_retier(uuid,integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_retier(uuid,integer) TO ai_hr_app;--> statement-breakpoint

-- Write 8: a unit ai-hr and OneHR do not name alike. Nothing moves; the administrator reads which one in the activity log.
CREATE FUNCTION app.onehr_profile_note_unmapped(p_employment uuid, p_group uuid) RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f jsonb := app.onehr_profile_facts(p_employment);
  gaps text[];
BEGIN
  IF f IS NULL THEN RETURN '{}'; END IF;
  gaps := app.onehr_profile_missing_units(ARRAY[f->'old'->>'businessGroup', f->'old'->>'company']
    || ARRAY(SELECT x->>'name' FROM jsonb_array_elements(f->'companies') x WHERE x->>'id' IN (f->>'companyId', p_group::text)));
  IF cardinality(gaps) > 0 AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_activity_log l WHERE l.tenant_id = t AND l.action = 'profile_unit_not_matched'
      AND l.detail = 'user:' || (f->>'personId') || ': ' || array_to_string(gaps, ', ')) THEN
    PERFORM app.onehr_profile_log((f->>'personId')::integer, 'profile_unit_not_matched', array_to_string(gaps, ', '));
  END IF;
  RETURN gaps;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_note_unmapped(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_note_unmapped(uuid,uuid) TO ai_hr_app;
