-- OneHR CSF: a branch's manager reads their own branch's agree and signature, as OneHR shows them (_bm_only, may_read_signature); a seat, the approver
-- and the super admin read the group's signing as before. The world says which of the two it is (own).
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_groups() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT coalesce(c.parent_company_id, c.id)), '{}') FROM public.company c
  WHERE c.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf')
    AND (app.onehr_ye_super() OR app.onehr_csf_signer() = app.onehr_csf_approver() OR c.id = ANY (app.onehr_csf_seat_units())
      OR app.onehr_csf_flag('onehr_csf_seats') AND (app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bu_ceo', c.id)) OR app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bg_ceo', coalesce(c.parent_company_id, c.id)))))
$$;--> statement-breakpoint
-- The group of the branch the signer manages.
CREATE FUNCTION app.onehr_csf_branch_groups() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT coalesce(c.parent_company_id, c.id)), '{}') FROM public.onehr_csf_branch_unit b
  JOIN public.onehr_csf_branch_manager m ON m.tenant_id = b.tenant_id AND m.company_id = b.company_id
  JOIN public.company c ON c.tenant_id = b.tenant_id AND c.id = b.company_id
  WHERE b.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf') AND m.person_id = app.onehr_csf_signer()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_branch_groups() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_branch_groups() TO ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_world(grp uuid, year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH mine AS (SELECT b.tenant_id, b.company_id FROM public.onehr_csf_branch_unit b JOIN public.company c ON c.tenant_id = b.tenant_id AND c.id = b.company_id
    WHERE b.tenant_id = app.current_tenant_id() AND coalesce(c.parent_company_id, c.id) = grp),
  whole AS (SELECT grp = ANY (app.onehr_csf_sign_groups()) AS yes)
  SELECT jsonb_build_object(
    'group', g.legal_name,
    'own', NOT whole.yes,
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name, 'holders', CASE WHEN whole.yes THEN to_jsonb(app.onehr_csf_seated('bu_ceo', c.id)) ELSE '[]' END)), '[]') FROM public.company c
      WHERE c.tenant_id = g.tenant_id AND coalesce(c.parent_company_id, c.id) = g.id AND (whole.yes OR c.id = (SELECT mine.company_id FROM mine))),
    'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'unit', p.company_id, 'version', p.version, 'status', p.status,
      'bu', p.signed_bu_at, 'gceo', p.signed_gceo_at, 'ec', p.signed_ec_at)), '[]') FROM app.onehr_csf_group_plans(g.id, year) p
      WHERE whole.yes OR p.company_id = (SELECT mine.company_id FROM mine)),
    'ticks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'unit', t.company_id, 'role', t.role, 'person', t.person_id, 'wording', t.wording)), '[]') FROM public.onehr_csf_tick t
      WHERE t.tenant_id = g.tenant_id AND t.group_id = g.id AND t.fy = year AND t.cleared_at IS NULL AND whole.yes),
    'signs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'unit', s.company_id, 'role', s.role, 'person', s.person_id, 'signature', s.signature_id, 'wording', s.wording)), '[]') FROM public.onehr_csf_sign s
      WHERE s.tenant_id = g.tenant_id AND s.group_id = g.id AND s.fy = year AND s.cleared_at IS NULL AND whole.yes),
    'window', (SELECT jsonb_build_array(w.opens_on, w.closes_on) FROM public.onehr_csf_sign_window w WHERE w.tenant_id = g.tenant_id AND w.fy = year),
    'open', (SELECT coalesce(jsonb_object_agg(o.role, o.open), '{}') FROM public.onehr_csf_sign_open o WHERE o.tenant_id = g.tenant_id AND o.fy = year),
    'gceo', CASE WHEN whole.yes THEN to_jsonb(app.onehr_csf_seated('bg_ceo', g.id)) ELSE '[]' END,
    'approver', CASE WHEN whole.yes THEN app.onehr_csf_approver() END,
    'seatsOn', app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_seats'),
    'off', (SELECT coalesce(jsonb_agg(a), '[]') FROM unnest(ARRAY['csf.commit_bu', 'csf.commit_bg', 'csf.commit_bm', 'ec.commit_sign']) a WHERE app.onehr_leader_switch_off(a)),
    'admins', (SELECT coalesce(jsonb_agg(p.id), '[]') FROM public.onehr_ye_person p WHERE p.tenant_id = g.tenant_id AND p.left_at IS NULL
      AND (whole.yes OR p.id = app.onehr_csf_signer()) AND (p.id = ANY (app.onehr_csf_seated('bg_ceo', g.id)) OR p.id = app.onehr_csf_signer()
        OR EXISTS (SELECT 1 FROM mine JOIN public.onehr_csf_branch_manager m ON m.tenant_id = mine.tenant_id AND m.company_id = mine.company_id AND m.person_id = p.id)) AND app.onehr_csf_is_admin(p.id)),
    'me', app.onehr_csf_signer(),
    'signatures', (SELECT coalesce(jsonb_agg(x.id), '[]') FROM public.onehr_csf_signature x WHERE x.tenant_id = g.tenant_id AND x.person_id = app.onehr_csf_signer()),
    'cosigners', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan', s.plan_company_id, 'member', s.member_company_id, 'sort', s.sort) ORDER BY s.plan_company_id, s.sort), '[]')
      FROM public.onehr_csf_cosigner s WHERE s.tenant_id = g.tenant_id AND s.group_id = g.id AND whole.yes),
    'branchUnit', (SELECT mine.company_id FROM mine),
    'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'name', b.name) ORDER BY b.sort, b.code), '[]') FROM mine JOIN public.onehr_csf_branch b ON b.tenant_id = mine.tenant_id
      WHERE whole.yes OR EXISTS (SELECT 1 FROM public.onehr_csf_branch_manager m WHERE m.tenant_id = b.tenant_id AND m.branch = b.code AND m.person_id = app.onehr_csf_signer())),
    'managers', (SELECT coalesce(jsonb_agg(jsonb_build_object('branch', m.branch, 'person', m.person_id, 'left', p.left_at IS NOT NULL,
        'owner', EXISTS (SELECT 1 FROM public.onehr_csf_role_person r WHERE r.tenant_id = m.tenant_id AND r.role = 'owner' AND r.person_id = m.person_id)) ORDER BY m.branch), '[]')
      FROM mine JOIN public.onehr_csf_branch_manager m ON m.tenant_id = mine.tenant_id AND m.company_id = mine.company_id JOIN public.onehr_ye_person p ON p.tenant_id = m.tenant_id AND p.id = m.person_id
      WHERE whole.yes OR m.person_id = app.onehr_csf_signer()),
    'branchCommits', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'unit', c.company_id, 'branch', c.branch, 'person', c.person_id, 'wording', c.wording, 'agreed', c.agreed_at,
        'signature', c.signature_id, 'signedWording', c.signed_wording, 'signed', c.signed_at) ORDER BY c.id), '[]') FROM public.onehr_csf_branch_commit c
      WHERE c.tenant_id = g.tenant_id AND c.group_id = g.id AND c.fy = year AND c.cleared_at IS NULL AND (whole.yes OR c.person_id = app.onehr_csf_signer())),
    'today', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  FROM public.company g CROSS JOIN whole
  WHERE g.tenant_id = app.current_tenant_id() AND g.id = grp AND g.parent_company_id IS NULL AND (whole.yes OR g.id = ANY (app.onehr_csf_branch_groups()))
$$;--> statement-breakpoint
ALTER POLICY onehr_csf_branch_commit_read ON public.onehr_csf_branch_commit
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (group_id = ANY ((SELECT app.onehr_csf_sign_groups())::uuid[]) OR person_id = (SELECT app.onehr_csf_signer())));--> statement-breakpoint
ALTER POLICY onehr_csf_signature_add ON public.onehr_csf_signature WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_csf_signer())
  AND (cardinality((SELECT app.onehr_csf_sign_groups())) > 0 OR cardinality((SELECT app.onehr_csf_branch_groups())) > 0));
