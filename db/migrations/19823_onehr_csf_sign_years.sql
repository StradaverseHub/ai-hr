-- The years that have a CSF plan the signing page would show this person: any plan of a group they sign for, or their own branch's unit. Years only;
-- the plans themselves are read as before (onehr_csf_sign_world, whose rule this repeats). Function only.
CREATE FUNCTION app.onehr_csf_sign_years() RETURNS integer[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH may AS (SELECT app.onehr_csf_sign_groups() AS whole, app.onehr_csf_branch_groups() AS branch)
  SELECT coalesce(array_agg(DISTINCT p.fy ORDER BY p.fy DESC), '{}') FROM may, public.onehr_csf_plan p
  JOIN public.company c ON c.tenant_id = p.tenant_id AND c.id = p.company_id
  WHERE p.tenant_id = app.current_tenant_id() AND (coalesce(c.parent_company_id, c.id) = ANY (may.whole)
    OR coalesce(c.parent_company_id, c.id) = ANY (may.branch)
      AND EXISTS (SELECT 1 FROM public.onehr_csf_branch_unit b WHERE b.tenant_id = p.tenant_id AND b.company_id = p.company_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_sign_years() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_sign_years() TO ai_hr_app;
