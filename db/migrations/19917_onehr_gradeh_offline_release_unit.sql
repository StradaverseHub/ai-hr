-- Someone released with one unit, moved, and released again with another is on both releases, as the bands kept at a release already
-- are (19510). Taking one back leaves the other.
ALTER TABLE public.onehr_gradeh_release_offline DROP CONSTRAINT onehr_gradeh_release_offline_pkey,
  ADD PRIMARY KEY (tenant_id, cycle_id, employment_id, company_id);
