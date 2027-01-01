-- Split year (OneHR's "Transferred" mark): who marked, why and when; the super admin's writes; and the columns the
-- Mid-Year job title and unit are read from as a mark is made. Additive only.
ALTER TABLE public.onehr_ye_split_year
  ADD COLUMN IF NOT EXISTS remark text,
  ADD COLUMN IF NOT EXISTS set_by integer,
  ADD COLUMN IF NOT EXISTS set_at text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  ADD COLUMN IF NOT EXISTS removed_by integer;--> statement-breakpoint
ALTER TABLE public.onehr_ye_split_year ADD CONSTRAINT onehr_ye_split_year_whole CHECK (weight_mid + weight_ye = 100) NOT VALID;--> statement-breakpoint
ALTER TABLE public.onehr_ye_rating_record
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS business_group text,
  ADD COLUMN IF NOT EXISTS company text;--> statement-breakpoint
ALTER TABLE public.onehr_ye_kpi_target ADD COLUMN IF NOT EXISTS company text;--> statement-breakpoint
GRANT INSERT, UPDATE (removed_by, removed_at) ON public.onehr_ye_split_year TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_split_year_super_insert ON public.onehr_ye_split_year
  AS RESTRICTIVE FOR INSERT TO ai_hr_app WITH CHECK (app.onehr_ye_super());--> statement-breakpoint
CREATE POLICY onehr_ye_split_year_super_update ON public.onehr_ye_split_year
  AS RESTRICTIVE FOR UPDATE TO ai_hr_app USING (app.onehr_ye_super()) WITH CHECK (app.onehr_ye_super());
