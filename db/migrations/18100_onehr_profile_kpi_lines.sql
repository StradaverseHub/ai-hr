-- KPI lines follow a change of unit, department or group, with the unit and department written on them.
ALTER TABLE public.onehr_ye_kpi_target ADD COLUMN IF NOT EXISTS department text;--> statement-breakpoint

-- Write: a move inside the group. The active cycle's lines carry the new unit and department, not those still waiting on another group's framework. Returns how many.
CREATE FUNCTION app.onehr_profile_move_unit(p_employment uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
  cyc integer := (SELECT c.id FROM public.onehr_ye_cycle c WHERE c.tenant_id = t AND c.is_active = 1 ORDER BY c.id LIMIT 1);
  n integer;
BEGIN
  UPDATE public.onehr_ye_kpi_target k SET company = f.new_facts->>'company', department = f.new_facts->>'department'
    WHERE k.tenant_id = t AND k.cycle_id = cyc AND k.subject_id = f.person_id AND k.bg_pending = 0
      AND (coalesce(k.company, '') <> coalesce(f.new_facts->>'company', '') OR coalesce(k.department, '') <> coalesce(f.new_facts->>'department', ''));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_move_unit(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_move_unit(uuid) TO ai_hr_app;--> statement-breakpoint

-- The group move of 17700, now with the unit and department on the lines that follow or come back.
CREATE OR REPLACE FUNCTION app.onehr_profile_move_group(p_employment uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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
    UPDATE public.onehr_ye_kpi_target k SET business_group = new_bg, company = f.new_facts->>'company', department = f.new_facts->>'department'
      WHERE k.tenant_id = t AND k.cycle_id = cyc AND k.subject_id = f.person_id;
  ELSE
    UPDATE public.onehr_ye_kpi_target k SET bg_pending = 1 WHERE k.tenant_id = t AND k.cycle_id = cyc AND k.subject_id = f.person_id
      AND k.rating_line = 0 AND k.bg_pending = 0 AND k.business_group <> new_bg;
    GET DIAGNOSTICS held = ROW_COUNT;
  END IF;
  UPDATE public.onehr_ye_kpi_target k SET business_group = new_bg, company = f.new_facts->>'company', department = f.new_facts->>'department', bg_pending = 0 WHERE k.tenant_id = t AND k.cycle_id = cyc AND k.subject_id = f.person_id AND k.bg_pending = 1
    AND (k.business_group = new_bg OR frame = (SELECT c.mechanism || ':' || coalesce(c.variant, 'base') FROM public.onehr_ye_pm_bg_config c WHERE c.tenant_id = t AND c.business_group = k.business_group));
  GET DIAGNOSTICS back = ROW_COUNT;
  RETURN jsonb_build_object('picks', picks, 'held', held, 'back', back);
END $$;
