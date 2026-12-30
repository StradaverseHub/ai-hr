-- app.onehr_kpi_targets(cycle): as 19851, and the super admin reads their own targets too, as before 19851. An administrator who
--   covers part of the group still never reads their own row here. Targets only: no result, remark, evidence or approval step. A voided record, or one still
--   waiting in an import, stays off the list, as before 19851.
CREATE OR REPLACE FUNCTION app.onehr_kpi_targets(wanted_cycle uuid)
RETURNS TABLE (review_id uuid, subject uuid, manager_id uuid, name text, code text, company text, manager text, kpis jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.review_id, e.id, pr.reviewer_employment_id, p.full_name, e.employee_code, c.legal_name, mp.full_name,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.line -> 'id', 'title', k.line -> 'title', 'description', k.line -> 'description',
        'weightBp', k.line -> 'weightBp', 'unit', k.line -> 'unit', 'scoring', k.line -> 'scoring',
        'moderatorEmploymentId', k.line -> 'moderatorEmploymentId') ORDER BY k.place), '[]'::jsonb)
      FROM jsonb_array_elements(r.kpis) WITH ORDINALITY k(line, place))
  FROM public.performance_onehr_review r
    JOIN public.performance_review pr ON pr.id = r.review_id AND pr.tenant_id = r.tenant_id
    JOIN public.employment e ON e.id = pr.employment_id AND e.tenant_id = r.tenant_id
    JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
    LEFT JOIN public.company c ON c.id = e.company_id AND c.tenant_id = r.tenant_id
    LEFT JOIN public.employment m ON m.id = pr.reviewer_employment_id AND m.tenant_id = r.tenant_id
    LEFT JOIN public.person mp ON mp.id = m.person_id AND mp.tenant_id = m.tenant_id
  WHERE r.cycle_id = wanted_cycle AND r.tenant_id = app.current_tenant_id()
    AND r.company_id IN (SELECT u.id FROM public.company u WHERE u.tenant_id = r.tenant_id AND app.onehr_scope_admin(u.id))
    AND app.onehr_admin_ticked('pm.read', e.id) AND (app.onehr_ye_super() OR NOT app.is_self_person(e.person_id))
    AND e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id)
    AND app.onehr_review_takes_part(r.review_id)
$$;
