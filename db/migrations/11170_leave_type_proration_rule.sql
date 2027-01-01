-- 11170: who gets only a part of the year's leave (board 80f9d462, revision 5).
-- docs/adr/2026-12-31-leave-proration-ticks.md. Reservation 11170 @ idx 14570 / when 1795495011170, given by the release
-- coordinator, PROVISIONAL.
--
-- 1. leave_type_proration_rule: append only. For each leave type, from which day which rule counts.
--      cycle              the Leave Cycle stored on the leave type then (NULL: the company's own).
--      prorate_joiners    the tick New Joiners: the part of the year from the joining date to 31 December.
--      prorate_leavers    the tick Resignees: the part of the year up to the last day.
--      keeps_full_days    the system treats these days as a legal minimum that everybody gets in full; the ticks do nothing.
--      effective_from     a new joiner follows the row in force on the hire date (core/leave.ts leaveYearShare).
--      saved_at           a leaver follows the row in force when the last day was recorded.
--    A person who joined before the first row has no row, and keeps today's calculation to the last digit.
-- 2. app.leave_type_keeps_full_days(role, name, code): the first value of keeps_full_days (owner decision D1). True for Medical,
--    Hospitalization, Maternity and Paternity Leave by their role, and for a leave type that 10030's placement rule calls
--    statutory by its name, unless it is, or is called, Annual Leave. Asked once, when a leave type gets its first row. It is a
--    stored fact afterwards: no engine asks the name, the role or the category.
-- 3. leave_type_proration_rule_write on leave_type: a new leave type gets its first row, and a change of the Leave Cycle writes one
--    that keeps the ticks. A trigger, because leave types are created by six writers, the previous build among them, and the
--    background job that moves Annual Leave to Anniversary to Calendar changes the cycle when it releases, not when HR saves.
--    A change of a tick is written by the service (core/leave-type-proration.ts), as a row of its own.
-- 4. employment.end_recorded_at: when the last day of an employment was last recorded, changed or taken back. The last day is
--    payroll's (core/payroll-employment-eligibility.ts): the earlier of the termination date and the Resignation Date, and the
--    Last Working Day where both are empty. Two triggers keep it, so every writer of the three dates is covered, the import too.
--    NULL on every employment that exists now, whatever its dates: a last day recorded before this release goes on as before.
--    now(), not clock_timestamp(): the undo of a movement import replays a row it rehearsed and compares the two, and its release
--    gives every time of the rehearsal its own now() (core/movement-import-revert-job.ts).
-- 5. The capture triggers of 5079 on leave_ledger and leave_entitlement_recalc_audit: taking back a last day corrects the leave with
--    it, so that undo replays these rows with the others instead of falling back to one long transaction. As there: a WHEN
--    condition, so no other writer calls the function.
--
-- THE ROWS WRITTEN HERE: one for each leave type, archived ones included, from the day AFTER this migration, with both ticks on
-- (owner decision D2) and keeps_full_days by step 2. Nobody's balance changes: no ledger row is read or written.
--
-- WITHIN ONE TENANT. Both keys name the tenant. The key to leave_type is ON DELETE CASCADE, as leave_type_schedule: a rule means
-- nothing without its leave type, and one with any record cannot be deleted (core/leave-type-refs.ts).
--
-- ACCESS. Row security on, not forced, as leave_type: the tenant reads, because an employee's own leave page works the days out;
-- only an administrator adds a row, by hand or through the trigger, which runs as whoever changes the leave type. There is no
-- UPDATE and no DELETE grant or policy.
--
-- Additive. The previous build ignores the table and the column, and its triggers go on writing both. Under it a joiner and a
-- leaver get what they got before. Applies as the restricted owner; lock_timeout bounds the wait for leave_type, employment,
-- leave_ledger and leave_entitlement_recalc_audit.
-- Rollback: drop the six triggers and the functions of steps 2 to 4, the table, and the column.
DO $preflight$
BEGIN
 IF (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.leave_type'::regclass) THEN
  RAISE EXCEPTION '11170: row security is forced on leave_type, so the owner would see no leave type' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.leave_type_proration_rule (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  leave_type_id uuid NOT NULL,
  cycle text,
  prorate_joiners boolean NOT NULL,
  prorate_leavers boolean NOT NULL,
  keeps_full_days boolean NOT NULL,
  effective_from date NOT NULL,
  saved_by uuid,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT leave_type_proration_rule_pkey PRIMARY KEY (id),
  CONSTRAINT leave_type_proration_rule_leave_type_fk FOREIGN KEY (leave_type_id, tenant_id)
    REFERENCES public.leave_type (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT leave_type_proration_rule_saved_by_fk FOREIGN KEY (saved_by, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT leave_type_proration_rule_cycle_ck CHECK (cycle IS NULL OR cycle IN ('a2a', 'a2c', 'c2c', 'event'))
);
--> statement-breakpoint
CREATE INDEX leave_type_proration_rule_type_idx ON public.leave_type_proration_rule (leave_type_id, effective_from, saved_at);
--> statement-breakpoint
REVOKE ALL ON public.leave_type_proration_rule FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.leave_type_proration_rule TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.leave_type_proration_rule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY leave_type_proration_rule_read ON public.leave_type_proration_rule FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY leave_type_proration_rule_insert ON public.leave_type_proration_rule FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE FUNCTION app.leave_type_keeps_full_days(p_role text, p_name text, p_code text) RETURNS boolean
 LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE
  WHEN p_role IN ('sick','hospitalization','maternity','paternity') THEN true
  WHEN p_role = 'annual' OR (p_role IS NULL AND p_code = 'ANNUAL') THEN false
  WHEN strpos(translate(coalesce(p_name,''),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'annual') > 0 THEN false
  ELSE (app.leave_type_category_rule(p_role, p_name)).category = 'statutory'
 END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_type_keeps_full_days(text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_type_keeps_full_days(text,text,text) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.leave_type_proration_rule_write() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE before public.leave_type_proration_rule%ROWTYPE;
BEGIN
 IF TG_OP = 'UPDATE' THEN
  SELECT r.* INTO before FROM public.leave_type_proration_rule r
   WHERE r.leave_type_id = NEW.id AND r.tenant_id = NEW.tenant_id ORDER BY r.effective_from DESC, r.saved_at DESC LIMIT 1;
 END IF;
 INSERT INTO public.leave_type_proration_rule (tenant_id, leave_type_id, cycle, prorate_joiners, prorate_leavers, keeps_full_days, effective_from, saved_by)
 VALUES (NEW.tenant_id, NEW.id, NEW.year_cycle_override, coalesce(before.prorate_joiners, true), coalesce(before.prorate_leavers, true),
  coalesce(before.keeps_full_days, app.leave_type_keeps_full_days(NEW.role, NEW.name, NEW.code)),
  greatest((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date, before.effective_from),
  (SELECT u.id FROM public.app_user u WHERE u.id = app.current_user_id() AND u.tenant_id = NEW.tenant_id));
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_type_proration_rule_write() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER leave_type_proration_rule_created AFTER INSERT ON public.leave_type
 FOR EACH ROW EXECUTE FUNCTION app.leave_type_proration_rule_write();
--> statement-breakpoint
CREATE TRIGGER leave_type_proration_rule_cycle AFTER UPDATE OF year_cycle_override ON public.leave_type
 FOR EACH ROW WHEN (OLD.year_cycle_override IS DISTINCT FROM NEW.year_cycle_override) EXECUTE FUNCTION app.leave_type_proration_rule_write();
--> statement-breakpoint
INSERT INTO public.leave_type_proration_rule (tenant_id, leave_type_id, cycle, prorate_joiners, prorate_leavers, keeps_full_days, effective_from)
SELECT t.tenant_id, t.id, t.year_cycle_override, true, true, app.leave_type_keeps_full_days(t.role, t.name, t.code),
 (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 1
FROM public.leave_type t;
--> statement-breakpoint
ALTER TABLE public.employment ADD COLUMN end_recorded_at timestamptz;
--> statement-breakpoint
CREATE FUNCTION app.employment_end_recorded() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 NEW.end_recorded_at := now();
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.employment_end_recorded() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER employment_end_recorded_insert BEFORE INSERT ON public.employment FOR EACH ROW
 WHEN (coalesce(least(NEW.terminated_on, NEW.resignation_date), NEW.last_working_date) IS NOT NULL)
 EXECUTE FUNCTION app.employment_end_recorded();
--> statement-breakpoint
CREATE TRIGGER employment_end_recorded_update BEFORE UPDATE OF terminated_on, resignation_date, last_working_date ON public.employment FOR EACH ROW
 WHEN (coalesce(least(OLD.terminated_on, OLD.resignation_date), OLD.last_working_date)
  IS DISTINCT FROM coalesce(least(NEW.terminated_on, NEW.resignation_date), NEW.last_working_date))
 EXECUTE FUNCTION app.employment_end_recorded();
--> statement-breakpoint
CREATE TRIGGER zz_movement_revert_capture AFTER INSERT OR UPDATE OR DELETE ON public.leave_ledger FOR EACH ROW
 WHEN (current_setting('app.movement_revert_capture',true)='on') EXECUTE FUNCTION app.movement_revert_capture_row();
--> statement-breakpoint
CREATE TRIGGER zz_movement_revert_capture AFTER INSERT OR UPDATE OR DELETE ON public.leave_entitlement_recalc_audit FOR EACH ROW
 WHEN (current_setting('app.movement_revert_capture',true)='on') EXECUTE FUNCTION app.movement_revert_capture_row();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
