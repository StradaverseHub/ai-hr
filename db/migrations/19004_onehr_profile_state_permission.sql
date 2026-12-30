-- 19002's body. It answers on the permission the Personnel and Rewards writes already check before they call it.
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
  -- Whoever may record a Personnel change for this person, or the Rewards seat whose posting has just changed their grade.
  IF NOT coalesce(app.access_workforce_employment(p_employment, 'workforce.maintain'), false)
     AND NOT (f->'old'->>'jobGrade' IS DISTINCT FROM f->'new'->>'jobGrade' AND coalesce(app.reward_admin((f->>'companyId')::uuid), false))
  THEN RETURN NULL; END IF;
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
    'bandTiers', (SELECT coalesce(jsonb_agg(DISTINCT b.tier), '[]') FROM (
      SELECT s.tier FROM public.onehr_ye_calib_adjustment a
      JOIN public.onehr_ye_calib_session s ON s.tenant_id = t AND s.axis = a.axis AND s.id = a.session_id
      WHERE a.tenant_id = t AND a.subject_id = p.id AND s.cycle_id = c.id AND a.adjusted_band <> ''
      UNION ALL
      SELECT CASE k.tier WHEN 'bu' THEN 'buceo' WHEN 'bg' THEN 'bgceo' WHEN 'final' THEN 'super' ELSE k.tier END
      FROM public.performance_onehr_calibration_entry x
      JOIN public.performance_onehr_calibration k ON k.tenant_id = t AND k.id = x.session_id
      JOIN public.review_cycle rc ON rc.tenant_id = t AND rc.id = k.cycle_id AND rc.status IN ('open', 'calibration')
      WHERE x.tenant_id = t AND x.employment_id = p_employment AND (x.performance IS NOT NULL OR x.potential IS NOT NULL)) b),
    'released', EXISTS (SELECT 1 FROM public.onehr_ye_result_release r WHERE r.tenant_id = t AND r.cycle_id = c.id AND r.subject_id = p.id)
      OR EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = t AND r.cycle_id = c.id AND r.subject_id = p.id)
      OR EXISTS (SELECT 1 FROM public.performance_review r JOIN public.review_cycle rc ON rc.tenant_id = t AND rc.id = r.cycle_id AND rc.status IN ('open', 'calibration')
        WHERE r.tenant_id = t AND r.employment_id = p_employment AND (r.closed_at IS NOT NULL
          OR EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.tenant_id = t AND f.review_id = r.id))),
    'buKpiOn', EXISTS (SELECT 1 FROM public.performance_onehr_review r WHERE r.tenant_id = t AND r.employment_id = p_employment AND app.onehr_profile_bu_open(r.cycle_id)),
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
