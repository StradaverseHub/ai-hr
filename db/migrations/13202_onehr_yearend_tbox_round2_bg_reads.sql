-- Talent Box Round 2 as a BG CEO reads it. The round tables stay closed to the app login: this one call returns one
-- business group's rows, to that group's BG CEO or the super admin, and to nobody else.
CREATE FUNCTION app.onehr_ye_tb_round_bg(wanted_bg text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE own constant uuid := app.current_tenant_id(); out jsonb;
BEGIN
  IF own IS NULL OR app.current_user_id() IS NULL OR NULLIF(btrim(wanted_bg), '') IS NULL
    OR NOT (COALESCE(app.onehr_ye_super(), false) OR EXISTS (SELECT 1 FROM public.onehr_ye_person p
      WHERE p.tenant_id = own AND p.id = app.onehr_ye_me() AND p.bgceo_bg = wanted_bg)) THEN
    RAISE EXCEPTION 'yearend: only the BG CEO of this business group reads it' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object(
    'rounds', (SELECT COALESCE(jsonb_agg(to_jsonb(r) - 'tenant_id' ORDER BY r.company), '[]') FROM public.onehr_ye_tb_round r
      WHERE r.tenant_id = own AND r.business_group = wanted_bg),
    'marks', (SELECT COALESCE(jsonb_agg(to_jsonb(m) - 'tenant_id'), '[]') FROM public.onehr_ye_tb_round1_mark m
      JOIN public.onehr_ye_tb_round r ON r.tenant_id = m.tenant_id AND r.id = m.round_id
      WHERE m.tenant_id = own AND r.business_group = wanted_bg),
    'joins', (SELECT COALESCE(jsonb_agg(to_jsonb(j) - 'tenant_id'), '[]') FROM public.onehr_ye_calib_unit_join j
      WHERE j.tenant_id = own AND j.business_group = wanted_bg),
    'locks', (SELECT COALESCE(jsonb_agg(jsonb_build_object('period_id', l.period_id, 'company', l.company)), '[]')
      FROM public.onehr_ye_bu_lock l WHERE l.tenant_id = own AND l.business_group = wanted_bg),
    'locked', (SELECT COALESCE(jsonb_agg(jsonb_build_object('axis', s.axis, 'cycle_id', s.cycle_id)), '[]')
      FROM public.onehr_ye_calib_session s
      WHERE s.tenant_id = own AND s.tier = 'bgceo' AND s.scope_key = wanted_bg AND s.locked_at IS NOT NULL),
    'releases', (SELECT COALESCE(jsonb_agg(jsonb_build_object('cycle_id', x.cycle_id, 'company', COALESCE(p.company, ''))), '[]')
      FROM (SELECT cycle_id, subject_id FROM public.onehr_ye_result_release WHERE tenant_id = own
        UNION SELECT cycle_id, subject_id FROM public.onehr_ye_leader_release WHERE tenant_id = own
        UNION SELECT cycle_id, subject_id FROM public.onehr_ye_talent_release WHERE tenant_id = own) x
      JOIN public.onehr_ye_person p ON p.tenant_id = own AND p.id = x.subject_id AND p.business_group = wanted_bg)
  ) INTO out;
  RETURN out;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tb_round_bg(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tb_round_bg(text) TO ai_hr_app;
