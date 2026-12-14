-- Board 7595a9c5: Employee Status reads the recorded Confirmation Date only; blank means Probation (8 December 2026).
-- Allocated 8710 / idx 12110 / when 1795495008710 (docs/MIGRATION-ALLOCATION.md). Function bodies only: no table,
-- column, index, policy, grant change on an existing object, or data change. No Access-exclusive lock on any table.
--
-- Before: app.employment_status_on read app.employment_confirmation_date (final ?? confirmation ?? probation end ??
-- provisional end, R81). An employee with none of those dates derived Active, and a contract employee whose
-- provisional end is the contract end derived Probation until the contract ended.
-- After: Probation when the recorded confirmation (final ?? confirmation) is blank or still in the future; Active from
-- that day. Blacklist, resigned and serving notice keep their order and rules. The TS twin is deriveEmploymentStatus
-- (core/employment-status.ts); test/personnel-status-sync.test.ts pins the two equal.
--
-- The probation REVIEW module keeps its population: app.probation_reconciliation_population and
-- app.probation_reconciliation_schedule_tick are repointed to app.probation_review_status_on, which is the old ladder
-- byte for byte, so a blank confirmation date does not enrol long-serving staff into reviews. Each is guarded by the
-- SHA-256 of its installed prosrc (6600, read from staging on 8 December 2026) and an exact one-anchor count.
-- app.employment_confirmation_date is unchanged (letters, 0603 source guard).
CREATE FUNCTION app.employment_status_confirmation_date(final_date date,normal_date date) RETURNS date
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT coalesce(final_date,normal_date) $$;
REVOKE ALL ON FUNCTION app.employment_status_confirmation_date(date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.employment_status_confirmation_date(date,date) TO ai_hr_app;
--> statement-breakpoint
-- The probation review module's reading of "on probation": 0698's app.employment_status_on body, unchanged.
CREATE FUNCTION app.probation_review_status_on(p_blacklisted timestamptz,p_resignation date,p_last date,p_terminated date,p_final date,p_confirmation date,p_probation date,p_provisional date,p_day date) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN p_blacklisted IS NOT NULL THEN 'blacklisted'
 WHEN least(p_resignation,p_last,p_terminated) IS NOT NULL AND p_day>=least(p_resignation,p_last,p_terminated) THEN 'resigned'
 WHEN least(p_resignation,p_last,p_terminated) IS NOT NULL THEN 'active_serving_notice'
 WHEN app.employment_confirmation_date(p_final,p_confirmation,p_probation,p_provisional) IS NOT NULL AND p_day<app.employment_confirmation_date(p_final,p_confirmation,p_probation,p_provisional) THEN 'probation' ELSE 'active' END;
$$;
REVOKE ALL ON FUNCTION app.probation_review_status_on(timestamptz,date,date,date,date,date,date,date,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.probation_review_status_on(timestamptz,date,date,date,date,date,date,date,date) TO ai_hr_app;
--> statement-breakpoint
DO $probation_review_status$
DECLARE r jsonb;f regprocedure;src text;def text;
BEGIN
 FOR r IN SELECT * FROM jsonb_array_elements($fns$[
  {"fn":"app.probation_reconciliation_population(uuid,uuid)","sha":"062d46a05959f2af783b77f07f6106789447016ce925c1b24c1749855d27ab04"},
  {"fn":"app.probation_reconciliation_schedule_tick()","sha":"cecb3bda0cdb3407d1d03d9ab49b60bab47c10f8733f573c0a1dcd5238ee2ceb"}
 ]$fns$::jsonb) LOOP
  f:=to_regprocedure(r->>'fn');
  SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
  IF src IS NULL OR encode(sha256(convert_to(src,'UTF8')),'hex')<>r->>'sha' THEN
   RAISE EXCEPTION 'Expected the reviewed body of %',r->>'fn' USING ERRCODE='55000';
  END IF;
  def:=pg_catalog.pg_get_functiondef(f);
  IF (length(def)-length(replace(def,'app.employment_status_on(','')))/length('app.employment_status_on(')<>1 THEN
   RAISE EXCEPTION 'Expected one status anchor in %',r->>'fn' USING ERRCODE='55000';
  END IF;
  EXECUTE replace(def,'app.employment_status_on(','app.probation_review_status_on(');
  SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
  IF position('app.employment_status_on(' IN src)>0 OR position('app.probation_review_status_on(' IN src)=0 THEN
   RAISE EXCEPTION 'The review status of % did not install',r->>'fn' USING ERRCODE='55000';
  END IF;
 END LOOP;
END $probation_review_status$;
--> statement-breakpoint
DO $status_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc
     WHERE oid=to_regprocedure('app.employment_status_on(timestamptz,date,date,date,date,date,date,date,date)'))
   IS DISTINCT FROM 'ab650db3cbdc69539f7eb8a1491aa5703fad36513bc4ebde6add73fd58b5481a' THEN
  RAISE EXCEPTION 'Expected the 0698 body of app.employment_status_on' USING ERRCODE='55000';
 END IF;
END $status_guard$;
--> statement-breakpoint
-- Same signature, owner and grants (CREATE OR REPLACE keeps them). p_probation and p_provisional stay in the signature
-- for its callers and are no longer read.
CREATE OR REPLACE FUNCTION app.employment_status_on(p_blacklisted timestamptz,p_resignation date,p_last date,p_terminated date,p_final date,p_confirmation date,p_probation date,p_provisional date,p_day date) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN p_blacklisted IS NOT NULL THEN 'blacklisted'
 WHEN least(p_resignation,p_last,p_terminated) IS NOT NULL AND p_day>=least(p_resignation,p_last,p_terminated) THEN 'resigned'
 WHEN least(p_resignation,p_last,p_terminated) IS NOT NULL THEN 'active_serving_notice'
 WHEN app.employment_status_confirmation_date(p_final,p_confirmation) IS NULL OR p_day<app.employment_status_confirmation_date(p_final,p_confirmation) THEN 'probation' ELSE 'active' END;
$$;
