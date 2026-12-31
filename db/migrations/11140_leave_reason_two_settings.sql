-- 11140: the Reason field of a leave type is Required or Optional, and both offer the reasons HR ticked (board df384f3d, plan
-- revision 3). docs/adr/2026-12-29-leave-reasons-by-type.md, amendment of 31 December 2026.
--
-- Two things that 10930 kept decide nothing any more, or would start to decide something nobody chose:
--
-- 1. "Not shown" is gone. A leave type saved that way becomes Optional: reason_shown is set to true, and
--    employee_remark_required to false. The service always stored the two together; where something else left Required with
--    Not shown, Not shown won, so such a type does not become Required either. This build neither reads nor writes
--    reason_shown; the column stays for the build before and goes in a later clean-up.
-- 2. The reasons ticked for a leave type that is Optional or Not shown were kept and not read. From this build on an Optional
--    type offers its ticked reasons only, so a list of reasons left over from an earlier Required would come into force without
--    anybody choosing it. They are removed. Such a type goes on offering every active reason, as it does today, until HR ticks
--    some. The reasons themselves stay, and so do the ticks of every Required type.
--
-- Each leave type this touches gets one leave-type.updated event by the system, with the setting and the names of the ticked
-- reasons before and after, as a save of the setting writes them (core/leave-type-reasons.ts LeaveTypeReasonAudit). Every
-- customer, archived leave types included. Applications are not read or changed: each keeps the reason it recorded.
--
-- COUNT FIRST, on an installation that has 10930: scripts/count-leave-reason-settings-df384f3d.sql (read only, counts only).
--
-- DISCARD PLANS, before the first row is written, for the reason 10950 gives: the rule-version trigger rewrites each row with
-- jsonb_populate_record, which keeps the columns it saw first until the transaction ends, and an installation takes all its
-- waiting migrations in one transaction. It touches this session only.
--
-- THE BUILD BEFORE THIS ONE on these rows, during the installation and after a code rollback: a type that was Not shown has the
-- field and may be left empty; every other type is as it was, because the ticks removed here are ones it does not read. A
-- change from Required to Optional saved in the build before while this one starts keeps its ticks, and they then decide; the
-- setting shows them.
--
-- Applies as the restricted owner, which row security skips unless it is forced; forced, it would see no row, so the preflight
-- stops. Row locks on the rows it changes, until commit; lock_timeout bounds the wait. No table, column, constraint, index,
-- grant, policy or function changes. Run twice it changes nothing.
DO $preflight$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c
   WHERE c.oid IN ('public.leave_type'::regclass,'public.leave_type_reason'::regclass,'public.leave_reason'::regclass) AND c.relforcerowsecurity) THEN
  RAISE EXCEPTION '11140: row security is forced on a table of the leave reasons, so the owner would see no row' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DISCARD PLANS;
--> statement-breakpoint
DO $settle$
DECLARE shown bigint;cleared bigint;ticks bigint;
BEGIN
 WITH settled AS MATERIALIZED (
  SELECT t.id,t.tenant_id,t.reason_shown,
   (SELECT string_agg(r.name,', ' ORDER BY lower(r.name),r.name,r.id) FROM public.leave_type_reason k
     JOIN public.leave_reason r ON r.id=k.leave_reason_id WHERE k.leave_type_id=t.id) AS ticked
  FROM public.leave_type t
  WHERE NOT t.reason_shown
   OR (NOT t.employee_remark_required AND EXISTS(SELECT 1 FROM public.leave_type_reason k WHERE k.leave_type_id=t.id))
  FOR UPDATE OF t
 ), removed AS (
  DELETE FROM public.leave_type_reason k USING settled s WHERE k.leave_type_id=s.id RETURNING k.leave_type_id
 ), optional AS (
  UPDATE public.leave_type t SET reason_shown=true,employee_remark_required=false FROM settled s
  WHERE t.id=s.id AND NOT s.reason_shown RETURNING t.id
 ), recorded AS (
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  SELECT s.tenant_id,'leave-type',s.id,'leave-type.updated','system',NULL,
   jsonb_build_object(
    'before',jsonb_build_object('reasonField',CASE WHEN s.reason_shown THEN 'optional' ELSE 'hidden' END,'reasonsToChoose',s.ticked),
    'after',jsonb_build_object('reasonField','optional','reasonsToChoose',NULL),
    'board','df384f3d','migration','11140_leave_reason_two_settings')
  FROM settled s ORDER BY s.tenant_id,s.id
  RETURNING aggregate_id
 )
 SELECT (SELECT count(*) FROM optional),(SELECT count(DISTINCT leave_type_id) FROM removed),(SELECT count(*) FROM removed)
 INTO shown,cleared,ticks FROM (SELECT count(*) FROM recorded) AS written;
 RAISE NOTICE '11140: % leave type(s) were Not shown and are Optional; % unread tick(s) removed from % leave type(s)',shown,ticks,cleared;
END $settle$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
