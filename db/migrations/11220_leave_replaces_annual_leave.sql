-- 11220: approved Sick Leave takes its dates out of approved Annual Leave (board a57a182b, plan decisions D1 to D5).
-- docs/adr/2027-01-02-approved-sick-leave-replaces-annual-leave.md. Reservation 11220 @ idx 14620 / when 1795495011220.
--
-- 1. leave_type.replaces_annual_leave: the tick "Replace approved Annual Leave on the same dates" in Application Rules. False for
--    every leave type, but for the three the owner named (D1: Medical, Hospitalization and Maternity Leave). NO NAME IS READ.
--    A leave type gets the tick when it keeps a balance and EITHER its role is sick, hospitalization or maternity, OR it has no
--    role and its code is exactly SICK, HOSPITALIZATION or MATERNITY (the country pack's own codes, which lib/leave-type-role.ts
--    reads as those roles) or MC (the code of the customers' Medical Leave, which 0387 left without a role because its name is not
--    the pack's). Archived types are ticked as well, so one made active again is like its neighbours. List what an installation
--    has and what it gets, before the release, with scripts/list-leave-types-a57a182b.sql (read only).
--    Each ticked type gets one leave-type.updated event by the system, as a save of the tick writes it.
--    The service refuses the tick on Annual Leave, Emergency Leave and a No Balance type, and lib/leave-annual-replacement.ts never
--    acts on one stored there, so no CHECK is added: the build before this one does not know the column and could not say why a
--    save of another setting was refused.
-- 2. leave_request.replaced_by_request_id: on the CANCELLED part of an Annual Leave application, the leave whose approval replaced
--    it. NULL on every existing row and on every other row.
--    * leave_request_replaced_by_fk is composite on (tenant_id, employment_id), as 10580's link is: it can never reach another
--      customer's or another employee's application, nor the same person's other employment. 10580 built the key it refers to.
--    * leave_request_replaced_by_cancelled: only a cancelled row carries it, and never its own id.
--    * leave_request_replaced_by_idx (partial): the replaced parts of one leave, for its history. Empty today.
-- 3. app.leave_replacement_waiting_outside(request): which approved Annual Leave would be replaced by the leave that waits for the
--    caller although they cannot see the employee (10420, 10430), for the message above their Approve button. The requests are
--    exactly those of app.leave_request_turn_targets, so it opens nothing for anybody else and answers every other id with an empty
--    list. It returns the dates of that Annual Leave, the days it took and how its days are counted, and no balance, reason,
--    document, hire date or other leave. A new function: no existing one and no row-security policy changes.
--
-- DISCARD PLANS, before the first row is written, for the reason 10950 gives: the rule-version trigger rewrites each leave type
-- with jsonb_populate_record, which keeps the columns it saw first until the transaction ends, and an installation takes all its
-- waiting migrations in one transaction. Without it the tick written here could be lost. It touches this session only.
--
-- THE BUILD BEFORE THIS ONE on this schema, during the installation and after a code rollback: it reads and writes neither column.
-- A leave type it creates is not ticked, and an approval it takes replaces nothing. A cancelled row that carries the link stays
-- cancelled for it: no path of either build makes a cancelled application active again.
--
-- No balance, application, entitlement or payroll row is read or changed. Old overlaps stay as they are. A new column is covered by
-- its table's row security and grants. ADD COLUMN takes ACCESS EXCLUSIVE on both tables until commit, without a rewrite (a constant
-- default and a null one); the checks on leave_request read a column that is null in every row; lock_timeout bounds the wait.
-- Applies as the restricted owner, which row security skips unless it is forced; forced, it would see no row, so the preflight stops.
-- Rollback: drop the function, the constraints, the index and the two columns.
DO $preflight$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c
   WHERE c.oid IN ('public.leave_type'::regclass,'public.leave_request'::regclass) AND c.relforcerowsecurity) THEN
  RAISE EXCEPTION '11220: row security is forced on a leave table, so the owner would see no row' USING ERRCODE='55000';
 END IF;
 IF to_regclass('public.leave_request_person_key_uq') IS NULL THEN
  RAISE EXCEPTION '11220: 10580 did not build the key of an application (leave_request_person_key_uq)' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN replaces_annual_leave boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.leave_request ADD COLUMN replaced_by_request_id uuid;
--> statement-breakpoint
ALTER TABLE public.leave_request
 ADD CONSTRAINT leave_request_replaced_by_fk FOREIGN KEY (tenant_id, employment_id, replaced_by_request_id)
  REFERENCES public.leave_request (tenant_id, employment_id, id),
 ADD CONSTRAINT leave_request_replaced_by_cancelled CHECK (replaced_by_request_id IS NULL OR (status = 'cancelled' AND replaced_by_request_id <> id));
--> statement-breakpoint
CREATE INDEX leave_request_replaced_by_idx ON public.leave_request (replaced_by_request_id) WHERE replaced_by_request_id IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION app.leave_replacement_waiting_outside(p_request uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('visible',false,
   'leave',jsonb_build_object('id',q.id,'employmentId',q.employment_id,'startDate',q.start_date,'endDate',q.end_date,'durationType',q.duration_type,
    'halfDayEdge',q.half_day_edge,'days',q.days::text,'halfShiftFullDeduction',q.half_shift_full_deduction,'counting',qt.counting,'dayTypeInclusion',qt.day_type_inclusion,
    'dates',(SELECT CASE WHEN count(*)>0 THEN coalesce(jsonb_agg(d.leave_date ORDER BY d.leave_date) FILTER (WHERE d.status IN ('pending','approved')),'[]'::jsonb) END
     FROM public.leave_request_date d WHERE d.leave_request_id=q.id)),
   'annual',jsonb_build_object('id',a.id,'employmentId',a.employment_id,'startDate',a.start_date,'endDate',a.end_date,'durationType',a.duration_type,
    'halfDayEdge',a.half_day_edge,'days',a.days::text,'halfShiftFullDeduction',a.half_shift_full_deduction,'counting',ant.counting,'dayTypeInclusion',ant.day_type_inclusion,
    'dates',(SELECT CASE WHEN count(*)>0 THEN coalesce(jsonb_agg(d.leave_date ORDER BY d.leave_date) FILTER (WHERE d.status='approved'),'[]'::jsonb) END
     FROM public.leave_request_date d WHERE d.leave_request_id=a.id),
    'unpaidDays',a.unpaid_days::text,
    'charged',(SELECT coalesce(-sum(l.days),0)::text FROM public.leave_ledger l WHERE l.source_request_id=a.id),
    -- Part of an Emergency Leave application: a group that no cancellation or replacement made.
    'grouped',a.parent_group_id IS NOT NULL AND (
     EXISTS(SELECT 1 FROM public.domain_event o WHERE o.tenant_id=a.tenant_id AND o.subject_employment_id=a.employment_id AND o.aggregate_type='leave-request'
      AND o.aggregate_id=a.parent_group_id AND o.event_type='leave-request.emergency.submitted')
     OR NOT EXISTS(SELECT 1 FROM public.leave_request s WHERE s.tenant_id=a.tenant_id AND s.employment_id=a.employment_id
      AND s.parent_group_id=a.parent_group_id AND s.status='cancelled')),
    'hiredOn',NULL,'leaveCycle',NULL,'yearCycleOverride',NULL)
   ) ORDER BY q.id,a.start_date,a.id),'[]'::jsonb)
 FROM app.leave_request_turn_targets(p_request) t
 JOIN public.leave_request q ON q.id=t.target_id AND q.status='pending'
 JOIN public.leave_type qt ON qt.id=q.leave_type_id AND qt.tenant_id=q.tenant_id AND qt.replaces_annual_leave AND qt.entitlement_type<>'none'
  AND NOT (coalesce(qt.role,'') IN ('annual','emergency') OR (coalesce(qt.role,'')='' AND upper(qt.code) IN ('ANNUAL','EMERGENCY')))
 JOIN public.leave_request a ON a.tenant_id=q.tenant_id AND a.employment_id=q.employment_id AND a.status='approved'
  AND a.start_date<=q.end_date AND a.end_date>=q.start_date
 JOIN public.leave_type ant ON ant.id=a.leave_type_id AND ant.tenant_id=a.tenant_id
  AND (ant.role='annual' OR (coalesce(ant.role,'')='' AND upper(ant.code)='ANNUAL'))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_replacement_waiting_outside(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_replacement_waiting_outside(uuid) TO ai_hr_app;
--> statement-breakpoint
DISCARD PLANS;
--> statement-breakpoint
DO $tick$
DECLARE ticked bigint;
BEGIN
 WITH changed AS (
  UPDATE public.leave_type t SET replaces_annual_leave=true
  WHERE NOT t.replaces_annual_leave AND t.entitlement_type<>'none' AND (
   t.role IN ('sick','hospitalization','maternity')
   OR (coalesce(t.role,'')='' AND upper(t.code) IN ('SICK','HOSPITALIZATION','MATERNITY','MC')))
  RETURNING t.id,t.tenant_id
 ), recorded AS (
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  SELECT c.tenant_id,'leave-type',c.id,'leave-type.updated','system',NULL,
   jsonb_build_object(
    'before',jsonb_build_object('replacesAnnualLeave',false),
    'after',jsonb_build_object('replacesAnnualLeave',true),
    'board','a57a182b','migration','11220_leave_replaces_annual_leave')
  FROM changed c ORDER BY c.tenant_id,c.id
  RETURNING aggregate_id
 )
 SELECT count(*) INTO ticked FROM recorded;
 RAISE NOTICE '11220: % leave type(s) replace approved Annual Leave on the same dates',ticked;
END $tick$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
