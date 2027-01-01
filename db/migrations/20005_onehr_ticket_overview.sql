-- OneHR's ticket overview and its Excel file read the same rows: the tickets app.onehr_ticket_ids(false) lets the
-- signed-in person see (a CSF scorecard ticket is the super administrator's there), with the writer's name, staff code
-- and business group as they stand now, the active headcount of each business group, and the active cycle's start.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.onehr_ticket_report() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 me_tenant uuid := app.current_tenant_id();
 today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
 result jsonb;
BEGIN
 IF NOT app.onehr_ticket_desk(false) THEN RAISE EXCEPTION 'The ticket desk is not open to you' USING ERRCODE='42501'; END IF;
 WITH seen AS MATERIALIZED (SELECT unnest(app.onehr_ticket_ids(false)) AS id),
 rows AS (
  SELECT t.ticket_no, t.status, t.subject, coalesce(t.submitted_at,t.created_at) AS raised_at,
   CASE WHEN t.status='closed' THEN t.closed_at END AS closed_at, t.onehr_done, t.resolution_summary,
   p.full_name AS writer, sent.employee_code, grp.id AS group_id, grp.legal_name AS group_name,
   (SELECT cp.full_name FROM public.app_user cu JOIN public.person cp ON cp.id=cu.person_id WHERE cu.id=t.closed_by) AS closer
  FROM seen JOIN public.support_ticket t ON t.id=seen.id AND t.tenant_id=me_tenant
  LEFT JOIN public.employment sent ON sent.id=t.reporter_employment_id AND sent.tenant_id=me_tenant
  LEFT JOIN public.person p ON p.id=sent.person_id
  LEFT JOIN public.company grp ON grp.tenant_id=me_tenant
   AND grp.id=app.onehr_business_group_node(app.onehr_ticket_writer_company(me_tenant,t.reporter_employment_id))
 ), heads AS (
  SELECT app.onehr_business_group_node(e.company_id) AS group_id, count(DISTINCT e.person_id)::int AS people
  FROM public.employment e
  WHERE e.tenant_id=me_tenant AND e.voided_at IS NULL AND e.hired_on<=today AND (e.terminated_on IS NULL OR e.terminated_on>=today)
  GROUP BY 1
 )
 SELECT jsonb_build_object(
  'tickets', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.raised_at DESC, r.ticket_no DESC) FROM rows r),'[]'::jsonb),
  'heads', coalesce((SELECT jsonb_object_agg(h.group_id,h.people) FROM heads h
    WHERE h.group_id IN (SELECT r.group_id FROM rows r)),'{}'::jsonb),
  'cycleStart', (SELECT coalesce(o.participation_opened_on,c.period_start) FROM public.performance_onehr_cycle o
    JOIN public.review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
    WHERE o.tenant_id=me_tenant AND c.status::text IN ('open','calibration')
    ORDER BY c.period_end DESC, c.created_at DESC, c.id DESC LIMIT 1)
 ) INTO result;
 RETURN result;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_report() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ticket_report() TO ai_hr_app;
