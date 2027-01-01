-- One Grade H list rule, as in OneHR: while the year-end runs, someone who has left is off every list, count and file.
-- Nothing is deleted, and a closed cycle keeps the people it was worked on.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_lines(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, company_id uuid, hod_employment_id uuid, hod_user uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.employment_id, l.company_id, l.hod, u.id
  FROM (SELECT p.employment_id, e.company_id, e.person_id, p.tenant_id, COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id
        FROM performance_hod_assignment h WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.ended_at IS NULL
          AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
        ORDER BY h.valid_from DESC LIMIT 1)) AS hod
      FROM onehr_gradeh_person p JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
      WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
        AND ((e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
          OR EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status = 'closed'))
        AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)) l
  LEFT JOIN employment he ON he.tenant_id = l.tenant_id AND he.id = l.hod AND he.person_id <> l.person_id
  LEFT JOIN app_user u ON u.tenant_id = he.tenant_id AND u.person_id = he.person_id
$$;--> statement-breakpoint
-- Who is on that list, for an admin's page or file: the ids only, inside the reader's own units.
CREATE FUNCTION app.onehr_gradeh_on_list(wanted_cycle uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.employment_id FROM app.onehr_gradeh_lines(wanted_cycle) l
  WHERE app.onehr_admin_ticked('gradeh.read', l.employment_id) OR app.onehr_admin_ticked('gradeh.download', l.employment_id)
    OR app.onehr_admin_ticked('gradeh.people', l.employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_on_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_on_list(uuid) TO ai_hr_app;--> statement-breakpoint
-- A released unit takes no change or sign-off from a head of department or the BU CEO, whether or not it was signed off.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_unit_open(wanted_cycle uuid, wanted_employment uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE unit uuid;
BEGIN
  SELECT e.company_id INTO unit FROM employment e WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment;
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, unit);
  IF EXISTS (SELECT 1 FROM onehr_gradeh_release r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.company_id = unit) THEN
    RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.';
  END IF;
  IF EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.company_id = unit) THEN
    RAISE EXCEPTION 'The BU CEO has signed off this unit, so nothing changes now.';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_writable(wanted_cycle uuid, wanted_company uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.onehr_gradeh_bu_units() u WHERE u.company_id = wanted_company) THEN RAISE EXCEPTION 'Not found.'; END IF;
  PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, wanted_company);
  IF EXISTS (SELECT 1 FROM onehr_gradeh_release r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.company_id = wanted_company) THEN
    RAISE EXCEPTION 'This unit''s results have been released, so nothing changes now.';
  END IF;
  IF EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
    AND s.company_id = wanted_company) THEN
    RAISE EXCEPTION 'This unit is signed off, so nothing changes now.';
  END IF;
END
$$;
