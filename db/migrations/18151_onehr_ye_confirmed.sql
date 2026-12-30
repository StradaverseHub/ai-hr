-- One home for the confirmation date: Personnel's record (the final date, else the extended one, else the first), as
-- app.onehr_my_access and the user role page already read it. onehr_ye_person.confirmation_date is no longer read by
-- anything; its old values stay where they are and count for nothing. Additive: one new function, two replaced bodies.
--
-- app.onehr_ye_confirmed: which people's date has come (on or before today in Malaysia; no date or no linked record =
-- not confirmed). Ids only, never the date. It answers for exactly the people whose onehr_ye_person row the caller can
-- already read: the policies onehr_ye_person_admin and onehr_ye_person_leader. wanted NULL = everyone the caller sees.
CREATE FUNCTION app.onehr_ye_confirmed(wanted integer[] DEFAULT NULL) RETURNS SETOF integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id FROM public.onehr_ye_person p
  JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
  WHERE p.tenant_id = (SELECT app.current_tenant_id()) AND (wanted IS NULL OR p.id = ANY(wanted))
    AND COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date)
      <= (statement_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (p.id = (SELECT app.onehr_ye_me()) OR (SELECT app.onehr_admin(NULL::uuid))
      OR p.id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_confirmed(integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_confirmed(integer[]) TO ai_hr_app;--> statement-breakpoint
-- The caller's own user role, now from the date above. Everything else is migration 12040 unchanged.
CREATE OR REPLACE FUNCTION app.onehr_ye_released_imported_talent(wanted_cycle integer, wanted_subjects integer[])
RETURNS TABLE (subject_id integer, category text, performance_band text, potential_band text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT p.id, p.user_role_id, EXISTS (SELECT 1 FROM app.onehr_ye_confirmed(ARRAY[p.id])) AS confirmed, p.years_of_service, NULLIF(btrim(p.bgceo_bg), '') AS bg
    FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = app.onehr_ye_me()
  ), cy AS MATERIALIZED ( -- a Mid-Year has no talent status
    SELECT c.id, c.year FROM public.onehr_ye_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.half = 2 AND c.year IS NOT NULL
  ), my_role AS MATERIALIZED ( -- `urole_of`: the role given by hand, else Full once confirmed (or by service, where that is switched on), else Basic
    SELECT r.id FROM me JOIN public.onehr_ye_user_role r ON r.tenant_id = app.current_tenant_id() AND CASE
      WHEN EXISTS (SELECT 1 FROM public.onehr_ye_user_role h WHERE h.tenant_id = app.current_tenant_id() AND h.id = me.user_role_id) THEN r.id = me.user_role_id
      WHEN me.confirmed
        OR (me.years_of_service > 1 AND EXISTS (SELECT 1 FROM public.onehr_ye_app_setting a
          WHERE a.tenant_id = app.current_tenant_id() AND a.key = 'urole_service_counts' AND a.value = '1')) THEN r.builtin = 'full'
      ELSE r.builtin = 'basic' END
  ), own AS MATERIALIZED (
    SELECT me.id, (SELECT CASE WHEN pg_input_is_valid(p.detail, 'jsonb') THEN p.detail::jsonb END FROM public.onehr_ye_result_pin p
        WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = cy.id AND p.subject_id = me.id AND p.kind = 'talent') AS pinned
    FROM me CROSS JOIN cy WHERE me.id = ANY (wanted_subjects)
      AND EXISTS (SELECT 1 FROM public.onehr_ye_talent_release r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = cy.id AND r.subject_id = me.id)
      AND EXISTS (SELECT 1 FROM my_role JOIN public.onehr_ye_user_role_module m ON m.tenant_id = app.current_tenant_id() AND m.role_id = my_role.id AND m.module = 'results')
  ), led AS MATERIALIZED ( -- never themselves, an admin account, a leaver or Grade H (`_led_tabs`)
    SELECT s.subject_id AS id, s.manager OR s.hod OR s.pm_group AS close, s.pm_group, s.bgceo,
      s.bu_seat AND NOT s.moved_unit AS bu_seat, s.bu_calibrator AND NOT s.moved_unit AS bu_calibrator, s.manager OR s.hod AS line
    FROM me CROSS JOIN LATERAL app.onehr_ye_seats_over(me.id, wanted_subjects) s
    JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = s.subject_id
    WHERE p.id <> me.id AND p.role <> 'admin' AND p.left_at IS NULL AND upper(btrim(COALESCE(p.job_grade, ''))) <> 'H'
  ), opened AS MATERIALIZED ( -- `anything_released_to_leader`, for each CEO seat
    SELECT COALESCE(bool_or(p.business_group = me.bg), false) AS bg,
      COALESCE(bool_or(EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = me.id
        AND b.business_group = p.business_group AND b.company = p.company)), false) AS bu
    FROM me JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id <> me.id AND p.role <> 'admin' AND p.left_at IS NULL
      AND upper(btrim(COALESCE(p.job_grade, ''))) <> 'H'
    WHERE EXISTS (SELECT 1 FROM led WHERE led.bgceo OR led.bu_seat)
      AND EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r JOIN public.onehr_ye_cycle c ON c.tenant_id = r.tenant_id AND c.id = r.cycle_id
        WHERE r.tenant_id = app.current_tenant_id() AND r.subject_id = p.id AND c.half = 2 AND c.year >= 2026)
  ), from_history AS (
    SELECT own.id FROM own WHERE jsonb_typeof(own.pinned) IS DISTINCT FROM 'object'
    UNION
    SELECT l.id FROM led l CROSS JOIN cy CROSS JOIN opened o
    WHERE (NOT (l.bgceo OR l.bu_seat) OR l.close OR (l.bgceo AND o.bg) OR (l.bu_seat AND o.bu))
      AND (l.bgceo OR l.pm_group OR ((l.line OR l.bu_seat OR l.bu_calibrator) AND EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r
        WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = cy.id AND r.subject_id = l.id AND r.kind = 'talent')))
  )
  SELECT own.id, own.pinned->>'name', own.pinned->>'perf', own.pinned->>'pot' FROM own
  WHERE jsonb_typeof(own.pinned) = 'object' AND own.pinned->'imported' = 'true'::jsonb
    AND own.pinned->>'name' IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
  UNION ALL
  SELECT f.id, h.category, CASE WHEN b.both THEN h.performance_band END, CASE WHEN b.both THEN h.potential_band END
  FROM from_history f CROSS JOIN cy
  JOIN public.onehr_ye_talent_history h ON h.tenant_id = app.current_tenant_id() AND h.subject_id = f.id AND h.year = cy.year
    AND h.source = 'import' AND h.ended_at IS NULL AND h.category IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
  CROSS JOIN LATERAL (SELECT h.performance_band IN ('UA', 'BE', 'ME', 'AE', 'OU') AND h.potential_band IN ('Low', 'Mid', 'High') AS both) b
  WHERE NOT EXISTS (SELECT 1 FROM public.onehr_ye_rating_record r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = cy.id AND r.subject_id = f.id)
$$;--> statement-breakpoint
-- The person's role facts for a change of unit or grade, now from Personnel's date. Everything else is migration 17700 unchanged.
CREATE OR REPLACE FUNCTION app.onehr_profile_state(p_employment uuid, p_new jsonb) RETURNS jsonb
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
    'confirmationDate', (SELECT COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date)::text
      FROM public.employment e WHERE e.tenant_id = t AND e.id = p.employment_id AND e.voided_at IS NULL), 'yearsOfService', p.years_of_service,
    'handRoleModules', CASE WHEN p.user_role_id IS NOT NULL THEN (SELECT coalesce(jsonb_agg(m.module), '[]') FROM public.onehr_ye_user_role_module m WHERE m.tenant_id = t AND m.role_id = p.user_role_id) END,
    'fullModules', (SELECT coalesce(jsonb_agg(m.module), '[]') FROM public.onehr_ye_user_role r JOIN public.onehr_ye_user_role_module m ON m.tenant_id = t AND m.role_id = r.id WHERE r.tenant_id = t AND r.builtin = 'full'),
    'basicModules', (SELECT coalesce(jsonb_agg(m.module), '[]') FROM public.onehr_ye_user_role r JOIN public.onehr_ye_user_role_module m ON m.tenant_id = t AND m.role_id = r.id WHERE r.tenant_id = t AND r.builtin = 'basic'),
    'settings', (SELECT coalesce(jsonb_object_agg(s.key, s.value), '{}') FROM public.onehr_ye_app_setting s WHERE s.tenant_id = t AND s.key IN ('tiers', 'urole_service_counts')),
    'cycle', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id', c.id, 'name', c.name, 'minJobGrade', c.min_job_grade, 'tiersJson', c.tiers_json,
      'exclusions', (SELECT coalesce(jsonb_agg(jsonb_build_object('businessGroup', x.business_group, 'company', x.company, 'department', x.department)), '[]')
        FROM public.onehr_ye_cycle_exclusion x WHERE x.tenant_id = t AND x.cycle_id = c.id),
      'offline', EXISTS (SELECT 1 FROM public.onehr_ye_offline_result o WHERE o.tenant_id = t AND o.cycle_id = c.id AND o.subject_id = p.id AND o.scope = 'pmtm' AND o.status = 'current'),
      'override', (SELECT x.mode FROM public.onehr_ye_cycle_participant x WHERE x.tenant_id = t AND x.cycle_id = c.id AND x.subject_id = p.id)) END);
END $$;
