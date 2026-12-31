-- The signing rows name their columns, as the signing page reads them. A cleared signature's story is the super admin's page, through one function.
REVOKE SELECT ON public.onehr_csf_owed, public.onehr_csf_tick, public.onehr_csf_sign, public.onehr_csf_branch_commit FROM ai_hr_app;--> statement-breakpoint
GRANT SELECT (tenant_id, id, group_id, company_id, fy, role, closed_at) ON public.onehr_csf_owed TO ai_hr_app;--> statement-breakpoint
GRANT SELECT (tenant_id, id, group_id, company_id, fy, role, person_id, wording, agreed_at, cleared_at) ON public.onehr_csf_tick TO ai_hr_app;--> statement-breakpoint
GRANT SELECT (tenant_id, id, group_id, company_id, fy, role, person_id, signature_id, wording, signed_at, cleared_at) ON public.onehr_csf_sign TO ai_hr_app;--> statement-breakpoint
GRANT SELECT (tenant_id, id, group_id, company_id, fy, branch, person_id, wording, agreed_at, signature_id, signed_wording, signed_at, cleared_at) ON public.onehr_csf_branch_commit TO ai_hr_app;--> statement-breakpoint
-- What a group's year still owes and the reason given for it: the super admin's only, no row for anyone else.
CREATE FUNCTION app.onehr_csf_owed_reasons(grp uuid, year integer) RETURNS TABLE (unit uuid, role text, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT o.company_id, o.role, o.reason FROM public.onehr_csf_owed o
  WHERE app.onehr_ye_super() AND app.onehr_csf_flag('onehr_csf') AND o.tenant_id = app.current_tenant_id() AND o.group_id = grp AND o.fy = year AND o.closed_at IS NULL
  ORDER BY o.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_owed_reasons(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_owed_reasons(uuid, integer) TO ai_hr_app;
