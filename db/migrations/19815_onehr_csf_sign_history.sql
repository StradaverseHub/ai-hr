-- OneHR CSF port: the Signing history of a group's year (source: onehr_csf_commit reset_history). Every signature that was taken back, newest first, with
-- who signed, who took it back and why. The super admin's only: no row for anyone else. `unit` is null for the group's own signatures; `company` is the
-- co-signing company when it is not the unit itself.
CREATE FUNCTION app.onehr_csf_sign_history(grp uuid, year integer)
RETURNS TABLE (unit uuid, company text, role text, branch text, signer text, signed_at timestamptz, cleared_at timestamptz, cleared_by text, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH h AS (
    SELECT s.company_id, s.role, NULL::text AS branch, s.person_id, s.signed_at, s.cleared_at, s.cleared_by, s.clear_reason AS reason
    FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NOT NULL
    UNION ALL -- a group signature a Reset took off one unit
    SELECT o.company_id, o.role, NULL, o.person_id, o.signed_at, o.created_at, o.cleared_by, o.reason
    FROM public.onehr_csf_owed o JOIN public.onehr_csf_sign s ON s.tenant_id = o.tenant_id AND s.id = o.sign_id AND s.company_id IS NULL
    WHERE o.tenant_id = app.current_tenant_id() AND o.group_id = grp AND o.fy = year
    UNION ALL
    SELECT c.company_id, 'bm', c.branch, c.person_id, c.signed_at, c.cleared_at, c.cleared_by, c.clear_reason
    FROM public.onehr_csf_branch_commit c WHERE c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.fy = year AND c.cleared_at IS NOT NULL AND c.signed_at IS NOT NULL
  )
  SELECT p.unit, CASE WHEN p.unit <> h.company_id THEN co.legal_name END, h.role, coalesce(b.name, h.branch),
    (SELECT y.full_name FROM public.onehr_ye_person y WHERE y.tenant_id = app.current_tenant_id() AND y.id = h.person_id), h.signed_at, h.cleared_at,
    (SELECT n.full_name FROM public.app_user u JOIN public.person n ON n.tenant_id = u.tenant_id AND n.id = u.person_id
      WHERE u.tenant_id = app.current_tenant_id() AND u.id = h.cleared_by), h.reason
  FROM h
  CROSS JOIN LATERAL (SELECT CASE WHEN h.role = 'bu' THEN coalesce(app.onehr_csf_plan_unit(grp, h.company_id, year), h.company_id) ELSE h.company_id END AS unit) p
  LEFT JOIN public.company co ON co.tenant_id = app.current_tenant_id() AND co.id = h.company_id
  LEFT JOIN public.onehr_csf_branch b ON b.tenant_id = app.current_tenant_id() AND b.code = h.branch
  WHERE app.onehr_ye_super() AND app.onehr_csf_flag('onehr_csf')
  ORDER BY h.cleared_at DESC, h.signed_at DESC
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_sign_history(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_sign_history(uuid, integer) TO ai_hr_app;
