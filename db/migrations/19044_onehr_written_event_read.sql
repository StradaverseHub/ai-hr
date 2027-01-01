-- OneHR also writes events under record types of their own or of the older performance module. Those that can be told
-- apart for certain (a record type or an event name only OneHR writes) join 19043's rule. The older module's events
-- read as before. One home for which events are OneHR's: app.onehr_written_event.
--
-- A queued assessment reminder stays readable to the database's existing readers, because the reminder's own delivery
-- records are admitted by reading it. The Audit Trail leaves it out for everyone but the super administrator.
--
-- Rollback: restore 19043's policy, anchor arm and digest, then drop the function.
SELECT pg_catalog.set_config('app.onehr_event_19044_from',app.audit_filter_policy_digest(),true);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.onehr_written_event(kind text,name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
 SELECT kind IN ('onehr','performance-leader','assessment-reminder','assessment-reminder-run')
  OR (kind='review-cycle' AND name IN ('review-cycle.participation-changed','review-cycle.minimum-grade-changed',
   'review-cycle.unit-exclusion-set','review-cycle.unit-exclusion-ended'))
$$;
--> statement-breakpoint
ALTER POLICY onehr_audit_event_read ON public.domain_event USING(
 NOT app.onehr_written_event(aggregate_type,event_type)
 OR aggregate_type='assessment-reminder'
 OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL))
 OR (SELECT app.current_user_id() IS NULL AND coalesce(current_setting('app.agent_principal_id',true),'')='' AND app.is_group_admin())
 OR (event_type='onehr.plan-acknowledged' AND actor_id=(SELECT app.current_user_id())));
--> statement-breakpoint
DO $onehr_event_19044_anchor$
DECLARE def text:=pg_catalog.pg_get_functiondef('app.audit_filter_anchor_set()'::regprocedure);
 arm constant text:='AND e.aggregate_type<>''onehr'' ';
BEGIN
 IF (length(def)-length(replace(def,arm,'')))<>length(arm) THEN
  RAISE EXCEPTION 'app.audit_filter_anchor_set() is not the reviewed one; review before restating it' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(def,arm,'AND NOT app.onehr_written_event(e.aggregate_type,e.event_type) ');
END;
$onehr_event_19044_anchor$;
--> statement-breakpoint
DO $onehr_event_19044_pin$
DECLARE was text:=current_setting('app.onehr_event_19044_from',true);found text:=app.audit_filter_policy_digest();reviewed text;src text;
BEGIN
 reviewed:=CASE was WHEN '96d8d7366a87d1d60922c61c9c05f0c1' THEN '829cc0ffe702be45561e453b9bc2d1fe' WHEN '5855a9e20544eb889a8ef3eeb2dbf81b' THEN '7bd7e07c55ca49bf56fc7bfbaed752e8' END;
 IF reviewed IS NULL THEN
  RAISE WARNING 'domain_event policies differed from the reviewed ones before 19044: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE EXCEPTION 'domain_event policies after 19044 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,found));
 RAISE NOTICE '19044: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$onehr_event_19044_pin$;
