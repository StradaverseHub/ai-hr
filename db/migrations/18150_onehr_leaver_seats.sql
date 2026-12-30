-- The roster check reads who is leaving and still holds a seat. A definer because termination reasons are not
-- readable through the OneHR grants; it answers a super admin only. Leaving is the rule of app.onehr_leaver:
-- a termination reason (the date alone never), and no other live employment. Read only.
CREATE FUNCTION app.onehr_leaver_seats()
RETURNS TABLE(employment_id uuid, left_on date, seat text, company_id uuid, unit_name text, people integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH leaver AS (
    SELECT e.id, e.tenant_id, e.terminated_on FROM public.employment e
    WHERE e.tenant_id = app.current_tenant_id() AND app.onehr_ye_super()
      AND e.voided_at IS NULL AND e.terminated_on IS NOT NULL
      AND (coalesce(btrim(e.termination_reason_code), '') <> '' OR coalesce(btrim(e.termination_reason), '') <> '')
      AND NOT EXISTS (SELECT 1 FROM public.employment o WHERE o.tenant_id = e.tenant_id AND o.person_id = e.person_id
        AND o.id <> e.id AND o.voided_at IS NULL AND (o.terminated_on IS NULL OR o.terminated_on > e.terminated_on))
  )
  SELECT l.id, l.terminated_on, s.seat_type, s.company_id, NULL::text, NULL::integer
  FROM leaver l JOIN public.performance_leader_seat s ON s.tenant_id = l.tenant_id AND s.holder_employment_id = l.id
  WHERE s.ended_at IS NULL AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  UNION ALL
  SELECT l.id, l.terminated_on, 'hod', NULL::uuid, NULL::text, count(*)::integer
  FROM leaver l JOIN public.performance_hod_assignment d ON d.tenant_id = l.tenant_id AND d.hod_employment_id = l.id
  WHERE d.ended_at IS NULL AND (d.valid_to IS NULL OR d.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  GROUP BY l.id, l.terminated_on
  UNION ALL
  SELECT l.id, l.terminated_on, 'bu_ceo', NULL::uuid, b.business_group || ' / ' || b.company, NULL::integer
  FROM leaver l JOIN public.onehr_ye_person p ON p.tenant_id = l.tenant_id AND p.employment_id = l.id
  JOIN public.onehr_ye_buceo_seat b ON b.tenant_id = p.tenant_id AND b.user_id = p.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_leaver_seats() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_leaver_seats() TO ai_hr_app;
