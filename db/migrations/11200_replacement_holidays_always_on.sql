-- 11200 — Replacement public holidays are always on (board 274894d1, revision 2).
--
-- 1. replacement_holiday_policy: every organisation (tenant) gets the version that always applies: the organisation's own (no company),
--    confirmed, every rest day, half days count, 366 days, from 1 November 2026, or from 1 January of last year when that is later
--    (app.validate_replacement_holiday refuses an earlier start). It is added where the organisation's latest version on that date is
--    missing or switched off:
--      no version                                  added; every employee of the organisation is queued once (the trigger of 11180)
--      switched on, from that date or earlier      nothing is added, nobody is queued, no case changes
--      switched on, only from a later date         added; the later version stays as it is
--      switched off, on that date or earlier       added; the version that is switched off stays as history
--      a company's own rule                        stays as history; from 1 November 2026 the application reads the organisation's
--    An assigned day still needs a confirmed version: app.validate_replacement_holiday is not changed.
-- 2. The index that kept one organisation version for a date keeps one confirmed and one switched-off version for a date, so that the
--    version can be added on the very date somebody switched the rule off from.
-- 3. app.replacement_holiday_cases: a public holiday before the start is found under "Not required", no longer under "Waiting", because
--    no rule is left that somebody could switch on. Nothing else in the function changes. CREATE OR REPLACE keeps its owner and grants.
-- 4. The job that worked out the effect of a rule before it was saved is retired: its kind, and the finished calculations of that kind,
--    which read only and saved nothing. The release check wants a worker for every kind in this table.
--
-- No case, revision, attendance row, payroll row or leave row is written here. New organisations get the version from db/provision.ts.
-- The table has a handful of rows for each organisation; locks are short. Applies as the restricted owner. The policy table forces its row
-- rules on its owner too, and an insert asks for an administrator; the owner lifts that for the insert, in this transaction only.
-- Rollback: leave it. The previous build reads the version as an organisation rule that is switched on.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.replacement_holiday_cases(text,uuid[],text,date,date,uuid,boolean,integer)'::regprocedure) IS DISTINCT FROM '5ea891a7b27ce3bc0b4115160a48726a2b51b8239d21a6442a4a837c2710590d' THEN RAISE EXCEPTION 'Expected the 11180 source of app.replacement_holiday_cases' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
CREATE UNIQUE INDEX replacement_holiday_policy_organisation_version_uq ON public.replacement_holiday_policy (tenant_id, effective_from, confirmed) WHERE company_id IS NULL;
--> statement-breakpoint
DROP INDEX public.replacement_holiday_policy_organisation_uq;
--> statement-breakpoint
ALTER TABLE public.replacement_holiday_policy NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $always_on$
DECLARE
 organisation uuid;
 starts date := greatest(DATE '2026-11-01', (date_trunc('year', now() AT TIME ZONE 'Asia/Kuala_Lumpur') - interval '1 year')::date);
BEGIN
 FOR organisation IN SELECT t.id FROM public.tenant t ORDER BY t.id LOOP
  PERFORM set_config('app.tenant_id', organisation::text, true);
  INSERT INTO public.replacement_holiday_policy (tenant_id, company_id, effective_from, regime, confirmed, rest_mode, half_eligible, search_days, reason, created_by)
  SELECT organisation, NULL, starts, 'company_confirmed', true, 'scheduled_rest', true, 366, 'Always on, for every company. Every rest day counts.', 'system'
  WHERE NOT coalesce((
   SELECT p.confirmed FROM public.replacement_holiday_policy p
   WHERE p.tenant_id = organisation AND p.company_id IS NULL AND p.effective_from <= starts
   ORDER BY p.effective_from DESC, p.confirmed DESC LIMIT 1), false);
 END LOOP;
 PERFORM set_config('app.tenant_id', '', true);
END;
$always_on$;
--> statement-breakpoint
ALTER TABLE public.replacement_holiday_policy FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.replacement_holiday_cases(p_search text, p_companies uuid[], p_result text, p_from date, p_to date, p_anchor uuid, p_back boolean, p_limit integer)
RETURNS TABLE (id uuid, employment_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part
 ), anchor AS MATERIALIZED (
  SELECT x.source_date,ap.full_name,x.id FROM public.replacement_holiday x
  JOIN public.employment ae ON ae.id=x.employment_id AND ae.tenant_id=x.tenant_id JOIN public.person ap ON ap.id=ae.person_id AND ap.tenant_id=ae.tenant_id
  WHERE x.id=p_anchor AND x.tenant_id=app.current_tenant_id()
 )
 SELECT r.id,r.employment_id
 FROM administered a
 JOIN public.employment e ON e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL
  AND coalesce((a.part ? 'all') OR (a.part->'ids') ? e.company_id::text,false) AND (p_companies IS NULL OR e.company_id=ANY(p_companies))
 JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 JOIN public.replacement_holiday r ON r.employment_id=e.id AND r.tenant_id=e.tenant_id
 WHERE (p_from IS NULL OR r.source_date>=p_from) AND (p_to IS NULL OR r.source_date<=p_to)
  AND (coalesce(p_search,'')='' OR position(lower(p_search) IN lower(p.full_name))>0 OR position(lower(p_search) IN lower(coalesce(e.employee_code,'')))>0)
  AND CASE p_result
   WHEN 'assigned' THEN r.status='allocated'
   WHEN 'waiting' THEN r.status='review' AND r.replacement_date IS NULL AND r.reason='source_unconfirmed'
   WHEN 'hr' THEN r.status='review' AND NOT (r.replacement_date IS NULL AND r.reason IN ('policy_unconfirmed','source_unconfirmed'))
   -- 11200: a public holiday before the start gets no replacement and waits for nothing.
   WHEN 'none' THEN r.status='not_required' OR r.status='review' AND r.replacement_date IS NULL AND r.reason='policy_unconfirmed'
   WHEN 'leave' THEN r.id IN (SELECT l.allocation_id FROM app.replacement_holiday_leave(NULL) l)
   ELSE true END
  AND (p_anchor IS NULL OR EXISTS(SELECT 1 FROM anchor x WHERE CASE WHEN p_back THEN (r.source_date,p.full_name,r.id)<(x.source_date,x.full_name,x.id) ELSE (r.source_date,p.full_name,r.id)>(x.source_date,x.full_name,x.id) END))
 ORDER BY CASE WHEN p_back THEN r.source_date END DESC,CASE WHEN p_back THEN p.full_name END DESC,CASE WHEN p_back THEN r.id END DESC,r.source_date,p.full_name,r.id
 LIMIT p_limit;
$$;
--> statement-breakpoint
DELETE FROM public.bulk_job WHERE kind = 'replacement_holiday_effect';
--> statement-breakpoint
DELETE FROM public.bulk_job_kind WHERE kind = 'replacement_holiday_effect';
--> statement-breakpoint
COMMENT ON COLUMN public.replacement_holiday_policy.company_id IS 'NULL: the organisation''s own version. A company''s own version is history: it decides public holidays before 1 November 2026 only.';
--> statement-breakpoint
COMMENT ON COLUMN public.replacement_holiday_queue.requested_at IS 'When the employee is checked next: at once after a change, otherwise on the day an open case or the turn of the year needs it.';
