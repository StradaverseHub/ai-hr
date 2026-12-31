-- 11180: one replacement public holiday rule for every company, with a start date in the past, and what its first check needs (board
-- 274894d1). docs/adr/0120-employee-replacement-holidays.md, addendum of 31 December 2026. Reservation 11180 @ idx 14580 / when
-- 1795495011180, given by the release coordinator, PROVISIONAL. Must reach an installation after 11160; it needs none of its neighbours.
--
-- 1. replacement_holiday_policy.company_id may be NULL: that version is the organisation's own rule. The version of a company in force
--    on the holiday decides; without one, the organisation's. follows_organisation marks a version with which a company gives its own
--    rule up again. It is never "confirmed", so the previous build, which does not know the column, keeps what was assigned and
--    assigns nothing under it, exactly as under any version that is not confirmed.
--    UNIQUE(tenant_id, company_id, effective_from) (0547) does not compare NULLs: the organisation gets an index of its own.
-- 2. A version may start in the past, back to 1 January of last year in Kuala Lumpur. Stored versions stay immutable.
-- 3. A replacement may name the organisation's version. Nothing else in app.validate_replacement_holiday changes.
-- 4. An administrator of some companies reads the organisation's version too, because their own roster change applies it. Only an
--    administrator of every company can write it: the insert rule of 0547 asks app.is_admin_for(NULL).
-- 5. replacement_holiday_queue.reconciled_at: when the employee was last checked. A new version clears it, so that "checked since the
--    rule was saved" is a count. individual: the change concerned this employee only; the check serves it before the changes that queue
--    everybody. Both are filled in by app.enqueue_replacement_holidays and the minute runner. A company's own version queues the
--    employees who are, or were, in that company, and no longer everybody.
-- 6. Five read-only functions, set-based, for the employees the caller administers and nobody else:
--    app.attendance_payroll_protection_read(ids, from, to) gives the processed and closed runs of many employees, the rows of
--    app.attendance_payroll_protection (0602) without its locks, for a question on screen;
--    app.replacement_holiday_rows(ids) gives their stored cases;
--    app.replacement_holiday_leave(ids) gives the leave requests that were sent before their day became a replacement public holiday;
--    app.replacement_holiday_cases(...) gives one page of the list, by date and name, searched and filtered;
--    app.replacement_holiday_check_progress() counts how many employees the check has reached, and names those it could not finish.
--    The table asks its read rules in reverse order of their names, and the first one asks a function for every row. The functions run as
--    the owner, for whom zz_replacement_holiday_definer_read answers first. It gives ai_hr_app nothing: the functions decide who sees what.
-- 7. One bulk_job_kind row: the effect of a rule, worked out before it is saved. It only reads.
-- 8. replacement_holiday_revision_allocation_idx: the history of one case. The table had no index but its key, and the list reads when
--    and why each day of its page was given. Built here while the table is under 8 MB, otherwise after the migrations (2103).
--
-- No row is written or changed: no rule is saved, nobody is queued and nothing is assigned. The two new columns have constant defaults,
-- so no table is rewritten. The CHECK is added NOT VALID and then validated. The previous build ignores the organisation's versions (it
-- asks for the versions of named companies) and keeps every date that was assigned. Applies as the restricted owner.
-- Rollback: leave it. To remove it, no version may have an empty company, and none may start before the day it was saved.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.validate_replacement_holiday()'::regprocedure) IS DISTINCT FROM '6b7feb770d3c1fcd29ed0eec5c0b34c68cfc67bac724426081a133bb5d9cc792' THEN RAISE EXCEPTION 'Expected the 0547 replacement holiday validation source';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.enqueue_replacement_holidays()'::regprocedure) IS DISTINCT FROM '47533a563531d7e54c9a398a3f9e31d5a35ae0cef521d9e072f0e5d325995841' THEN RAISE EXCEPTION 'Expected the 7250 replacement holiday enqueue source';END IF;
 IF (SELECT o.rolname FROM pg_proc p JOIN pg_roles o ON o.oid=p.proowner WHERE p.oid='app.enqueue_replacement_holidays()'::regprocedure)<>current_user THEN RAISE EXCEPTION 'app.enqueue_replacement_holidays() must belong to the migration owner' USING ERRCODE='42501';END IF;
END;
$source_guard$;
--> statement-breakpoint
ALTER TABLE public.replacement_holiday_policy
  ALTER COLUMN company_id DROP NOT NULL,
  ADD COLUMN follows_organisation boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.replacement_holiday_policy
  ADD CONSTRAINT replacement_holiday_policy_follow_check CHECK (NOT follows_organisation OR (company_id IS NOT NULL AND NOT confirmed)) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.replacement_holiday_policy VALIDATE CONSTRAINT replacement_holiday_policy_follow_check;
--> statement-breakpoint
CREATE UNIQUE INDEX replacement_holiday_policy_organisation_uq ON public.replacement_holiday_policy (tenant_id, effective_from) WHERE company_id IS NULL;
--> statement-breakpoint
CREATE POLICY replacement_holiday_policy_organisation_read ON public.replacement_holiday_policy FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id IS NULL AND (SELECT NOT (app.employment_admin_maps(true)->'a' ? 'none')));
--> statement-breakpoint
CREATE POLICY zz_replacement_holiday_definer_read ON public.replacement_holiday FOR SELECT
 USING (current_user <> 'ai_hr_app' AND tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
ALTER TABLE public.replacement_holiday_queue
  ADD COLUMN reconciled_at timestamptz,
  ADD COLUMN individual boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.validate_replacement_holiday() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME IN ('replacement_holiday_policy','replacement_holiday_revision') AND TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Replacement holiday history is immutable';END IF;
 IF TG_TABLE_NAME='replacement_holiday_policy' THEN
  IF NEW.effective_from<(date_trunc('year',now() AT TIME ZONE 'Asia/Kuala_Lumpur')-interval '1 year')::date THEN RAISE EXCEPTION 'A replacement holiday rule cannot start before 1 January of last year';END IF;
  IF NEW.company_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM company WHERE id=NEW.company_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Company is unavailable in this tenant';END IF;
 ELSIF TG_TABLE_NAME='replacement_holiday_revision' THEN
  IF NOT EXISTS(SELECT 1 FROM replacement_holiday WHERE id=NEW.allocation_id AND tenant_id=NEW.tenant_id AND employment_id=NEW.employment_id AND company_id=NEW.company_id) THEN RAISE EXCEPTION 'Allocation provenance is unavailable';END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM employment WHERE id=NEW.employment_id AND tenant_id=NEW.tenant_id) OR NOT EXISTS(SELECT 1 FROM company WHERE id=NEW.company_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Employee or company is unavailable in this tenant';END IF;
  IF TG_OP='INSERT' AND NOT EXISTS(SELECT 1 FROM employment WHERE id=NEW.employment_id AND company_id=NEW.company_id)
   AND NOT EXISTS(SELECT 1 FROM assignment a WHERE a.employment_id=NEW.employment_id AND a.tenant_id=NEW.tenant_id AND a.company_id=NEW.company_id AND a.superseded_at IS NULL AND a.valid_from<=NEW.source_date AND (a.valid_to IS NULL OR a.valid_to>NEW.source_date)) THEN RAISE EXCEPTION 'Allocation company does not match dated employment';END IF;
  IF NOT EXISTS(SELECT 1 FROM holiday WHERE id=NEW.source_holiday_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Original holiday is unavailable in this tenant';END IF;
  IF NEW.status='allocated' AND NOT EXISTS(SELECT 1 FROM replacement_holiday_policy WHERE id=NEW.policy_id AND confirmed) THEN RAISE EXCEPTION 'An assigned replacement requires a confirmed policy';END IF;
  IF NEW.status='allocated' AND (NOT EXISTS(SELECT 1 FROM employment e WHERE e.id=NEW.employment_id AND e.tenant_id=NEW.tenant_id AND e.hired_on<=NEW.source_date AND e.hired_on<=NEW.replacement_date AND (e.terminated_on IS NULL OR (e.terminated_on>=NEW.source_date AND e.terminated_on>=NEW.replacement_date)))
   OR EXISTS(SELECT 1 FROM (VALUES(NEW.source_date),(NEW.replacement_date)) d(day) WHERE (SELECT count(*) FROM assignment a WHERE a.employment_id=NEW.employment_id AND a.tenant_id=NEW.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=d.day AND (a.valid_to IS NULL OR a.valid_to>d.day))<>1
    OR NOT EXISTS(SELECT 1 FROM assignment a WHERE a.employment_id=NEW.employment_id AND a.tenant_id=NEW.tenant_id AND a.superseded_at IS NULL AND a.company_id=NEW.company_id AND a.valid_from<=d.day AND (a.valid_to IS NULL OR a.valid_to>d.day)))) THEN RAISE EXCEPTION 'An assigned replacement requires proven dated company and tenure coverage';END IF;
  IF NEW.policy_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM replacement_holiday_policy WHERE id=NEW.policy_id AND tenant_id=NEW.tenant_id AND (company_id=NEW.company_id OR company_id IS NULL) AND (effective_from<=NEW.source_date OR NEW.manual)) THEN RAISE EXCEPTION 'Replacement policy does not apply to this company and source date';END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.enqueue_replacement_holidays()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE payload jsonb;tid uuid;eid uuid;cid uuid;
BEGIN
 payload:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 tid:=(payload->>'tenant_id')::uuid;
 IF TG_TABLE_NAME='employment' THEN eid:=(payload->>'id')::uuid;
  -- A voided employment is final and hidden from every reconciler: its queue row leaves in the void's transaction.
  IF TG_OP<>'DELETE' AND payload->>'voided_at' IS NOT NULL THEN
   DELETE FROM replacement_holiday_queue q WHERE q.tenant_id=tid AND q.employment_id=eid;
   RETURN NULL;
  END IF;
 ELSIF TG_TABLE_NAME='replacement_holiday_policy' THEN cid:=(payload->>'company_id')::uuid;
 ELSIF payload ? 'employment_id' THEN eid:=(payload->>'employment_id')::uuid;
 END IF;
 INSERT INTO replacement_holiday_queue(tenant_id,employment_id,individual)
 SELECT e.tenant_id,e.id,eid IS NOT NULL FROM employment e WHERE e.tenant_id=tid AND e.import_pending_attempt_id IS NULL AND e.voided_at IS NULL AND (eid IS NULL OR e.id=eid)
  AND (cid IS NULL OR e.company_id=cid
   OR EXISTS(SELECT 1 FROM assignment a WHERE a.tenant_id=tid AND a.employment_id=e.id AND a.company_id=cid AND a.superseded_at IS NULL)
   OR EXISTS(SELECT 1 FROM replacement_holiday r WHERE r.tenant_id=tid AND r.employment_id=e.id AND r.company_id=cid))
 ON CONFLICT(tenant_id,employment_id) DO UPDATE SET generation=replacement_holiday_queue.generation+1,requested_at=now(),claimed_at=NULL,claimed_generation=NULL,
  individual=replacement_holiday_queue.individual OR excluded.individual,
  reconciled_at=CASE WHEN TG_TABLE_NAME='replacement_holiday_policy' THEN NULL ELSE replacement_holiday_queue.reconciled_at END;
 RETURN NULL;
END $function$;
--> statement-breakpoint
CREATE FUNCTION app.attendance_payroll_protection_read(p_employments uuid[], p_from date, p_to date)
RETURNS TABLE (employment_id uuid, batch_id uuid, status text, pay_period text, policy_config jsonb, attendance_cutoff_day integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part
 ), subject AS MATERIALIZED (
  SELECT e.id,e.tenant_id,e.payroll_policy_id FROM public.employment e CROSS JOIN administered a
  WHERE e.id=ANY(p_employments) AND e.tenant_id=app.current_tenant_id()
   AND coalesce((a.part ? 'all') OR (a.part->'ids') ? e.company_id::text,false)
 ), slip AS MATERIALIZED (
  SELECT ps.id,s.id AS employment_id,s.tenant_id,s.payroll_policy_id,b.id AS batch_id,b.status::text AS status,b.pay_period::text AS pay_period,b.company_id
  FROM subject s JOIN public.payslip ps ON ps.employment_id=s.id AND ps.tenant_id=s.tenant_id
  JOIN public.payroll_batch b ON b.id=ps.batch_id AND b.tenant_id=s.tenant_id AND b.status IN ('processed','closed')
  WHERE b.pay_period>=to_char(p_from-interval '2 months','YYYY-MM') AND b.pay_period<=to_char(p_to+interval '2 months','YYYY-MM')
 ), effective AS MATERIALIZED (
  SELECT x.id FROM app.payroll_history_effective_ids(ARRAY(SELECT s.id FROM slip s)) AS x(id)
 )
 SELECT DISTINCT s.employment_id,s.batch_id,s.status,s.pay_period,
  CASE WHEN policy.status='active' THEN jsonb_build_object('cutOff',policy.config->'cutOff','frequency',policy.config->'frequency') END,
  cfg.attendance_cut_off_day
 FROM slip s JOIN effective x ON x.id=s.id
 LEFT JOIN public.company_payroll_config cfg ON cfg.company_id=s.company_id AND cfg.tenant_id=s.tenant_id
 LEFT JOIN public.payroll_policy assigned ON assigned.id=s.payroll_policy_id AND assigned.tenant_id=s.tenant_id AND assigned.company_id=s.company_id
 LEFT JOIN public.payroll_policy policy ON policy.id=coalesce(assigned.id,cfg.default_payroll_policy_id) AND policy.tenant_id=s.tenant_id AND policy.company_id=s.company_id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.attendance_payroll_protection_read(uuid[],date,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.attendance_payroll_protection_read(uuid[],date,date) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.replacement_holiday_rows(p_employments uuid[])
RETURNS SETOF public.replacement_holiday
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part
 ), subject AS MATERIALIZED (
  SELECT e.id FROM public.employment e CROSS JOIN administered a
  WHERE e.id=ANY(p_employments) AND e.tenant_id=app.current_tenant_id()
   AND coalesce((a.part ? 'all') OR (a.part->'ids') ? e.company_id::text,false)
 )
 SELECT r.* FROM subject s JOIN public.replacement_holiday r ON r.employment_id=s.id AND r.tenant_id=app.current_tenant_id();
$$;
--> statement-breakpoint
CREATE FUNCTION app.replacement_holiday_leave(p_ids uuid[])
RETURNS TABLE (allocation_id uuid, leave_request_id uuid, status text, start_date date, end_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part
 )
 SELECT r.id,q.id,q.status::text,q.start_date,q.end_date
 FROM administered a
 JOIN public.employment e ON e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL
  AND coalesce((a.part ? 'all') OR (a.part->'ids') ? e.company_id::text,false)
 JOIN public.replacement_holiday r ON r.employment_id=e.id AND r.tenant_id=e.tenant_id AND r.replacement_date IS NOT NULL
  AND (p_ids IS NULL OR r.id=ANY(p_ids))
 JOIN public.leave_request q ON q.employment_id=e.id AND q.tenant_id=e.tenant_id AND q.status IN ('pending','approved')
  AND r.replacement_date BETWEEN q.start_date AND q.end_date
 JOIN public.leave_type t ON t.id=q.leave_type_id AND t.counting='working_days' AND NOT coalesce((t.day_type_inclusion->>'publicHoliday')::boolean,false)
 -- The request counted the day only when it was sent before the day was given.
 WHERE q.created_at<(SELECT max(v.created_at) FROM public.replacement_holiday_revision v WHERE v.allocation_id=r.id AND v.tenant_id=r.tenant_id
  AND v.snapshot->'after'->>'replacementDate'=r.replacement_date::text
  AND v.snapshot->'before'->>'replacementDate' IS DISTINCT FROM r.replacement_date::text);
$$;
--> statement-breakpoint
CREATE FUNCTION app.replacement_holiday_cases(p_search text, p_companies uuid[], p_result text, p_from date, p_to date, p_anchor uuid, p_back boolean, p_limit integer)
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
   WHEN 'waiting' THEN r.status='review' AND r.replacement_date IS NULL AND r.reason IN ('policy_unconfirmed','source_unconfirmed')
   WHEN 'hr' THEN r.status='review' AND NOT (r.replacement_date IS NULL AND r.reason IN ('policy_unconfirmed','source_unconfirmed'))
   WHEN 'none' THEN r.status='not_required'
   WHEN 'leave' THEN r.id IN (SELECT l.allocation_id FROM app.replacement_holiday_leave(NULL) l)
   ELSE true END
  AND (p_anchor IS NULL OR EXISTS(SELECT 1 FROM anchor x WHERE CASE WHEN p_back THEN (r.source_date,p.full_name,r.id)<(x.source_date,x.full_name,x.id) ELSE (r.source_date,p.full_name,r.id)>(x.source_date,x.full_name,x.id) END))
 ORDER BY CASE WHEN p_back THEN r.source_date END DESC,CASE WHEN p_back THEN p.full_name END DESC,CASE WHEN p_back THEN r.id END DESC,r.source_date,p.full_name,r.id
 LIMIT p_limit;
$$;
--> statement-breakpoint
CREATE FUNCTION app.replacement_holiday_check_progress()
RETURNS TABLE (employees integer, checked integer, failed integer, unsettled integer, attention uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part
 ), queued AS MATERIALIZED (
  SELECT e.id,q.reconciled_at,q.last_error,q.calendar_conflicts<>'[]'::jsonb AS conflicts
  FROM administered a JOIN public.employment e ON e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL
   AND coalesce((a.part ? 'all') OR (a.part->'ids') ? e.company_id::text,false)
  JOIN public.replacement_holiday_queue q ON q.tenant_id=e.tenant_id AND q.employment_id=e.id
 )
 SELECT count(*)::integer,count(q.reconciled_at)::integer,(count(*) FILTER (WHERE q.last_error IS NOT NULL AND q.reconciled_at IS NULL))::integer,(count(*) FILTER (WHERE q.last_error IS NOT NULL OR q.conflicts))::integer,
  ARRAY(SELECT x.id FROM queued x WHERE x.last_error IS NOT NULL OR x.conflicts ORDER BY x.last_error IS NULL,x.id LIMIT 20)
 FROM queued q;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.replacement_holiday_rows(uuid[]),app.replacement_holiday_leave(uuid[]),
 app.replacement_holiday_cases(text,uuid[],text,date,date,uuid,boolean,integer),app.replacement_holiday_check_progress() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.replacement_holiday_rows(uuid[]),app.replacement_holiday_leave(uuid[]),
 app.replacement_holiday_cases(text,uuid[],text,date,date,uuid,boolean,integer),app.replacement_holiday_check_progress() TO ai_hr_app;
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.replacement_holiday_revision','replacement_holiday_revision_allocation_idx',
 $d$ON public.replacement_holiday_revision (allocation_id, created_at)$d$);
--> statement-breakpoint
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES ('replacement_holiday_effect',null,'tenant_queue','{"choices":"object"}',4096,false);
--> statement-breakpoint
COMMENT ON COLUMN public.replacement_holiday_policy.company_id IS 'The company whose own rule this is. NULL: the rule of the organisation, for every company without a rule of its own on the date.';
--> statement-breakpoint
COMMENT ON COLUMN public.replacement_holiday_policy.follows_organisation IS 'From this date the company has no rule of its own again and follows the organisation''s.';
--> statement-breakpoint
COMMENT ON COLUMN public.replacement_holiday_queue.reconciled_at IS 'When the employee was last checked. Cleared when a rule is saved; NULL means not checked since.';
--> statement-breakpoint
COMMENT ON COLUMN public.replacement_holiday_queue.individual IS 'A change of this employee alone waits. It is served before the changes that queued everybody.';
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
