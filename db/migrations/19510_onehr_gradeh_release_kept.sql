-- Someone released with one unit, moved, and released again with another has both releases on file, each with the bands kept at it. Their
-- result is the latest release that still stands, so taking the older one back leaves it alone, and taking the later one back leaves the
-- older. Before this only the first release's bands were kept, and taking that release back lost the person's result.
ALTER TABLE public.onehr_gradeh_release_band DROP CONSTRAINT onehr_gradeh_release_band_pkey,
  ADD PRIMARY KEY (tenant_id, cycle_id, employment_id, axis, company_id);--> statement-breakpoint
-- The bands kept at the latest release still standing: one person, or everyone when no one is named. Internal.
CREATE FUNCTION app.onehr_gradeh_kept(wanted_cycle uuid, wanted_employment uuid)
  RETURNS TABLE (employment_id uuid, axis text, band text, company_id uuid, released_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT ON (k.employment_id, k.axis) k.employment_id, k.axis, k.band, k.company_id, r.released_at
  FROM onehr_gradeh_release_band k
  JOIN onehr_gradeh_release r ON r.tenant_id = k.tenant_id AND r.cycle_id = k.cycle_id AND r.company_id = k.company_id
  WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND (wanted_employment IS NULL OR k.employment_id = wanted_employment)
  ORDER BY k.employment_id, k.axis, r.released_at DESC, k.company_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_kept(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_released_band(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN NOT app.onehr_gradeh_released(wanted_cycle, wanted_employment) THEN NULL
    WHEN EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status = 'closed') THEN
      CASE WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_admin_ticked('gradeh.read', wanted_employment) THEN
        (SELECT jsonb_object_agg(k.axis, k.band) FROM app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k) END
    WHEN app.onehr_own_employment(wanted_employment) OR app.onehr_ye_super() THEN
      (SELECT jsonb_object_agg(s.axis, COALESCE(k.band, s.band)) FROM app.onehr_gradeh_standing(wanted_cycle, NULL, wanted_employment) s
        LEFT JOIN app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k ON k.employment_id = s.employment_id AND k.axis = s.axis) END
$$;
