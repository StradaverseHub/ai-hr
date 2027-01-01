-- OneHR CSF: a co-signing company's own Budget is part of its plan unit's document, so everyone who reads that document reads it; and a Budget is read
-- through the plans of the group it is filed under.
-- Source: OneHR, source_module_commit_pdf (unit_doc_parts, _member_budget_parts), source_module_commit_routes (_may_read_doc).
CREATE OR REPLACE FUNCTION app.onehr_csf_budget_reads(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_csf_flag('onehr_csf') AND (app.onehr_ye_super()
    OR EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = app.onehr_csf_plan_unit(grp, unit, year) AND p.id = ANY (app.onehr_csf_signer_plans()))
    OR app.onehr_csf_flag('onehr_csf_seats') AND app.onehr_csf_signer() IS NOT NULL
      AND CASE WHEN unit IS NULL THEN EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year)) ELSE app.onehr_csf_plan_unit(grp, unit, year) IS NOT NULL END
      AND (coalesce(app.onehr_csf_signer() = app.onehr_csf_approver(), false) OR app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bg_ceo', grp))
        -- the plan unit's own BU CEO and every co-signing company's
        OR EXISTS (SELECT 1 FROM (SELECT app.onehr_csf_plan_unit(grp, unit, year) AS id
            UNION SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp
              AND s.plan_company_id = app.onehr_csf_plan_unit(grp, unit, year)) c
          WHERE c.id IS NOT NULL AND app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bu_ceo', c.id)))))
$$;
