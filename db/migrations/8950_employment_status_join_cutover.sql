-- Board 7595a9c5 cut-over: "a blank Confirmation Date means Probation" (8920) applies only to employments whose Group Join
-- Date (hired_on) is on or after 1 January 2027 (14 December 2026). Allocated 8950 / idx 12350 / when 1795495008950
-- (docs/MIGRATION-ALLOCATION.md). Function bodies, two new pure functions, one more column on the Personnel typed
-- facts and a wrapper over the narrow Personnel overview relation that adds the Group Join Date: no table, column, index, policy, grant change on an existing object, or data change. No Access-exclusive lock
-- on any table.
--
-- Owner decision, 14 December 2026, after the staging impact report showed 950 existing employments reading Probation
-- instead of Active under 8920: "Should not change old data", then "Use 1 Jan 2027". An employment that joined the group
-- before 2027 keeps R81's ladder for every date (final ?? confirmation ?? probation end ?? provisional end; none of them
-- = Active), so its status, filters and past reports read as they did before 8920. One that joins on or after 1 January
-- 2027 reads the recorded Confirmation Date only (blank = Probation). hired_on, not join_date: it is NOT NULL and fixed
-- for the employment, while join_date moves on an internal company transfer and would move long-serving staff onto the
-- new rule. The TS twin is statusOnProbation (lib/employment-confirmation.ts); test/personnel-status-sync.test.ts pins
-- the two equal on both sides of the cut-over.
--
-- The probation review module is untouched: it reads app.probation_review_status_on (8920), the R81 ladder for everyone.

-- Rule 5 of the status ladder, alone: is the employment within its probation on p_day? Shared by the ladder below and
-- the Leave Adjustments "Confirmation Status" axis (onProbationSql), so the badge and the axis cannot disagree.
CREATE FUNCTION app.employment_status_probation_on(p_final date,p_confirmation date,p_probation date,p_provisional date,p_hired date,p_day date) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN p_hired IS NULL OR p_hired<DATE '2027-01-01'
  THEN coalesce(p_day<app.employment_confirmation_date(p_final,p_confirmation,p_probation,p_provisional),false)
  ELSE coalesce(p_day<app.employment_status_confirmation_date(p_final,p_confirmation),true) END;
$$;
REVOKE ALL ON FUNCTION app.employment_status_probation_on(date,date,date,date,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.employment_status_probation_on(date,date,date,date,date,date) TO ai_hr_app;
--> statement-breakpoint
-- The Employee Status ladder with the Group Join Date. Same order and buckets as 0698/8920.
CREATE FUNCTION app.employment_status_on(p_blacklisted timestamptz,p_resignation date,p_last date,p_terminated date,p_final date,p_confirmation date,p_probation date,p_provisional date,p_hired date,p_day date) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN p_blacklisted IS NOT NULL THEN 'blacklisted'
 WHEN least(p_resignation,p_last,p_terminated) IS NOT NULL AND p_day>=least(p_resignation,p_last,p_terminated) THEN 'resigned'
 WHEN least(p_resignation,p_last,p_terminated) IS NOT NULL THEN 'active_serving_notice'
 WHEN app.employment_status_probation_on(p_final,p_confirmation,p_probation,p_provisional,p_hired,p_day) THEN 'probation' ELSE 'active' END;
$$;
REVOKE ALL ON FUNCTION app.employment_status_on(timestamptz,date,date,date,date,date,date,date,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.employment_status_on(timestamptz,date,date,date,date,date,date,date,date,date) TO ai_hr_app;
--> statement-breakpoint
DO $status_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc
     WHERE oid=to_regprocedure('app.employment_status_on(timestamptz,date,date,date,date,date,date,date,date)'))
   IS DISTINCT FROM '56f3efb43741d1bc44e234591bc6d9dc8d249702962898bb9d77c6e761a9132f' THEN
  RAISE EXCEPTION 'Expected the 8920 body of app.employment_status_on' USING ERRCODE='55000';
 END IF;
END $status_guard$;
--> statement-breakpoint
-- The nine-argument ladder has no join date, so it reads as an employment from before the cut-over (the old rule). Same
-- signature, owner and grants (CREATE OR REPLACE keeps them). Every application reader passes hired_on to the ten-argument
-- ladder; the one database reader is repointed below.
CREATE OR REPLACE FUNCTION app.employment_status_on(p_blacklisted timestamptz,p_resignation date,p_last date,p_terminated date,p_final date,p_confirmation date,p_probation date,p_provisional date,p_day date) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
 SELECT app.employment_status_on(p_blacklisted,p_resignation,p_last,p_terminated,p_final,p_confirmation,p_probation,p_provisional,NULL::date,p_day);
$$;
--> statement-breakpoint
-- 0698's document metadata projection: the only database reader of the status ladder. Guarded by the SHA-256 of its
-- installed prosrc (read from staging on 14 December 2026) and an exact one-anchor count; owner, grants and security
-- definer are kept by CREATE OR REPLACE from pg_get_functiondef.
DO $document_status$
DECLARE f regprocedure:=to_regprocedure('app.information_document_metadata(uuid)');src text;def text;
 anchor constant text:='e.provisional_end_on,(now() at time zone';
BEGIN
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
 IF src IS NULL OR encode(sha256(convert_to(src,'UTF8')),'hex')<>'3436ab875f92827d4eb6c652d122a03b8d62ebf50bd17237eb5adf144041cdb6' THEN
  RAISE EXCEPTION 'Expected the reviewed body of app.information_document_metadata(uuid)' USING ERRCODE='55000';
 END IF;
 def:=pg_catalog.pg_get_functiondef(f);
 IF (length(def)-length(replace(def,anchor,'')))/length(anchor)<>1 THEN
  RAISE EXCEPTION 'Expected one status anchor in app.information_document_metadata(uuid)' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(def,anchor,'e.provisional_end_on,e.hired_on,(now() at time zone');
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
 IF position('e.provisional_end_on,e.hired_on,(now() at time zone' IN src)=0 THEN
  RAISE EXCEPTION 'The join-date status of app.information_document_metadata(uuid) did not install' USING ERRCODE='55000';
 END IF;
END $document_status$;
--> statement-breakpoint
-- The Personnel list's typed facts (2129/5010/5012) gain the Group Join Date as their last column, so the list derives
-- each row's status with the cut-over without reading employment a second time. A RETURNS TABLE change needs DROP and
-- CREATE; the body is the installed one (SHA-256 of its prosrc read from staging on 14 December 2026) plus e.hired_on,
-- with the same owner, security definer, search path and grants (application execute, no PUBLIC).
DO $facts_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app.access_workforce_list_facts()'))
   IS DISTINCT FROM '18af654b8bbff0b733929e348d59198933228e6fdfd098c80a201473db30487e' THEN
  RAISE EXCEPTION 'Expected the reviewed body of app.access_workforce_list_facts()' USING ERRCODE='55000';
 END IF;
END $facts_guard$;
--> statement-breakpoint
DROP FUNCTION app.access_workforce_list_facts();
--> statement-breakpoint
CREATE FUNCTION app.access_workforce_list_facts()
 RETURNS TABLE(employment_id uuid, name text, email text, employee_code text, company text, company_id uuid, department_id uuid, employment_type text, terminated_on date, final_confirmation_date date, confirmation_date date, probation_end_date date, provisional_end_on date, resignation_date date, last_working_date date, blacklisted_at date, hired_on date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 WITH permitted AS MATERIALIZED (
  SELECT c.id FROM public.company c WHERE c.tenant_id=app.current_tenant_id() AND app.access_workforce_projection_company(c.id)
 )
 SELECT e.id,p.full_name,p.primary_email,e.employee_code,co.legal_name,e.company_id,a.department_id,a.employment_type::text,
  e.terminated_on,e.final_confirmation_date,e.confirmation_date,e.probation_end_date,e.provisional_end_on,
  e.resignation_date,e.last_working_date,e.blacklisted_at,e.hired_on
 FROM public.employment e JOIN permitted allowed ON allowed.id=e.company_id
 JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 JOIN public.company co ON co.id=e.company_id AND co.tenant_id=e.tenant_id
 LEFT JOIN public.assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.valid_to IS NULL AND a.superseded_at IS NULL
 WHERE e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id);
$function$;
REVOKE ALL ON FUNCTION app.access_workforce_list_facts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.access_workforce_list_facts() TO ai_hr_app;
--> statement-breakpoint
-- The narrow Personnel overview relation (app.personnel_overview_filter_fields, 2701/7770/8160) has no Group Join Date,
-- and the status column the list computes on every page now needs it. Its return type is not changed: test oracles and
-- 7770/8160 replays re-create it with CREATE OR REPLACE, which cannot alter a result type. This wrapper returns exactly
-- the rows that relation authorises plus hired_on, with one key join on employment (the definer reads it without the
-- per-row employment policies, like the relation itself). It calls no access function; the relation keeps every check.
CREATE FUNCTION app.personnel_overview_filter_fields_hired(p_as_of date,p_scope uuid[]) RETURNS TABLE (
 "employmentId" uuid,name text,email text,"employeeCode" text,
 "finalConfirmationDate" date,"confirmationDate" date,"probationEndDate" date,"provisionalEndOn" date,
 "resignationDate" date,"lastWorkingDate" date,"terminatedOn" date,"blacklistedAt" date,
 "companyId" uuid,company text,"departmentId" uuid,"employmentType" text,
 "businessUnitId" uuid,"businessUnit" text,"positionId" uuid,"position" text,"hiredOn" date
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 SELECT f."employmentId",f.name,f.email,f."employeeCode",
   f."finalConfirmationDate",f."confirmationDate",f."probationEndDate",f."provisionalEndOn",
   f."resignationDate",f."lastWorkingDate",f."terminatedOn",f."blacklistedAt",
   f."companyId",f.company,f."departmentId",f."employmentType",
   f."businessUnitId",f."businessUnit",f."positionId",f."position",e.hired_on
 FROM app.personnel_overview_filter_fields(p_as_of,p_scope) f
 JOIN public.employment e ON e.id=f."employmentId" AND e.tenant_id=app.current_tenant_id()
$$;
REVOKE ALL ON FUNCTION app.personnel_overview_filter_fields_hired(date,uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.personnel_overview_filter_fields_hired(date,uuid[]) TO ai_hr_app;
