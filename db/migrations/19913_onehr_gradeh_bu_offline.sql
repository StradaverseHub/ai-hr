-- The unit's Grade H people whose result was rated on paper, for its BU CEO's review: they count in the curve and the ratio.
-- They are never in the review's own people, so no move, sign-off or submitted count can take them for one.
CREATE FUNCTION app.onehr_gradeh_bu_offline(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, name text, department text, perf text, pot text, self boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.id, n.full_name::text, a.department, o.perf_band, o.pot_band, app.onehr_own_employment(e.id)
  FROM onehr_gradeh_offline_result o
  JOIN review_cycle c ON c.tenant_id = o.tenant_id AND c.id = o.cycle_id AND c.status IN ('open', 'calibration')
  JOIN employment e ON e.tenant_id = o.tenant_id AND e.id = o.employment_id AND e.company_id = wanted_company AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id
  LEFT JOIN LATERAL (SELECT d.name::text AS department FROM assignment s LEFT JOIN department d ON d.tenant_id = s.tenant_id AND d.id = s.department_id
    WHERE s.tenant_id = e.tenant_id AND s.employment_id = e.id AND s.superseded_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY s.valid_from DESC LIMIT 1) a ON true
  WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle AND o.status = 'current'
    AND wanted_company IN (SELECT u.company_id FROM app.onehr_gradeh_bu_units() u)
    -- Someone on the list follows the appraisal, unless the cut-off is holding them off it.
    AND (NOT EXISTS (SELECT 1 FROM onehr_gradeh_person p WHERE p.tenant_id = o.tenant_id AND p.cycle_id = o.cycle_id AND p.employment_id = o.employment_id)
      OR EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = o.tenant_id AND h.cycle_id = o.cycle_id AND h.employment_id = o.employment_id))
  ORDER BY lower(n.full_name), e.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_offline(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_offline(uuid, uuid) TO ai_hr_app;
