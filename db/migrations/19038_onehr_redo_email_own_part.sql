-- An administrator here is an employee with their own check-in, so a part of it that opens again is emailed like anyone's.
-- Still an active account with an address, taking part.
CREATE OR REPLACE FUNCTION app.onehr_redo_recipient(p_review uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id FROM public.performance_onehr_review r
    JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
    JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
    JOIN public.app_user u ON u.person_id = p.id AND u.tenant_id = p.tenant_id AND u.archived_at IS NULL
    WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND btrim(coalesce(p.primary_email, '')) <> ''
      AND app.assessment_review_participates(r.review_id)
    ORDER BY u.created_at, u.id LIMIT 1
$$;
