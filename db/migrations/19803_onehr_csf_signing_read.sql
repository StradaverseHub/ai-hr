-- OneHR CSF port: what the signing rules (csf-signing.ts) read of one business group's year, in one call. A CEO sees only their own
-- plan row, but whether a signature is still needed depends on the group, so this gives states and seats: no plan line, no name but
-- the units' and the group's.
CREATE FUNCTION app.onehr_csf_sign_world(grp uuid, year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'group', g.legal_name,
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name, 'holders', to_jsonb(app.onehr_csf_seated('bu_ceo', c.id)))), '[]') FROM public.company c
      WHERE c.tenant_id = g.tenant_id AND coalesce(c.parent_company_id, c.id) = g.id),
    'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'unit', p.company_id, 'version', p.version, 'status', p.status,
      'bu', p.signed_bu_at, 'gceo', p.signed_gceo_at, 'ec', p.signed_ec_at)), '[]') FROM app.onehr_csf_group_plans(g.id, year) p),
    'ticks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'unit', t.company_id, 'role', t.role, 'person', t.person_id, 'wording', t.wording)), '[]') FROM public.onehr_csf_tick t
      WHERE t.tenant_id = g.tenant_id AND t.group_id = g.id AND t.fy = year AND t.cleared_at IS NULL),
    'signs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'unit', s.company_id, 'role', s.role, 'person', s.person_id, 'signature', s.signature_id, 'wording', s.wording)), '[]') FROM public.onehr_csf_sign s
      WHERE s.tenant_id = g.tenant_id AND s.group_id = g.id AND s.fy = year AND s.cleared_at IS NULL),
    'window', (SELECT jsonb_build_array(w.opens_on, w.closes_on) FROM public.onehr_csf_sign_window w WHERE w.tenant_id = g.tenant_id AND w.fy = year),
    'open', (SELECT coalesce(jsonb_object_agg(o.role, o.open), '{}') FROM public.onehr_csf_sign_open o WHERE o.tenant_id = g.tenant_id AND o.fy = year),
    'gceo', to_jsonb(app.onehr_csf_seated('bg_ceo', g.id)),
    'approver', app.onehr_csf_approver(),
    'seatsOn', app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_seats'),
    'off', (SELECT coalesce(jsonb_agg(a), '[]') FROM unnest(ARRAY['csf.commit_bu', 'csf.commit_bg', 'ec.commit_sign']) a WHERE app.onehr_leader_switch_off(a)),
    'me', app.onehr_ye_me(),
    'signatures', (SELECT coalesce(jsonb_agg(x.id), '[]') FROM public.onehr_csf_signature x WHERE x.tenant_id = g.tenant_id AND x.person_id = app.onehr_ye_me()),
    'today', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  FROM public.company g
  WHERE g.tenant_id = app.current_tenant_id() AND g.id = grp AND g.parent_company_id IS NULL AND g.id = ANY (app.onehr_csf_sign_groups())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_sign_world(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_sign_world(uuid, integer) TO ai_hr_app;
