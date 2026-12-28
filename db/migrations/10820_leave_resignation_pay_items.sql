-- 10820: the pay items for leave when an employee resigns (board d5444f97, plan revision 1).
--
-- Three nullable columns on leave_type, beside unpaid_pay_item_id (10370) and with the same foreign key rule: which pay item
-- HR uses for Leave Encashment (unused days), Overtaken Leave (days taken beyond what was earned) and Negative Leave (a
-- balance below zero). They are names HR chose, never a rule: "Leavers this period" on a draft payroll shows the encashment or
-- the negative item beside the days and the suggested amount it already shows, and HR adds the line. No engine reads them, so
-- no balance, payslip or total can change. Overtaken Leave is stored and not used yet.
--
-- NO BACKFILL. Every row that exists when this runs reads NULL, "not set".
--
-- Writers of leave_type reviewed: only core/leave-unpaid-pay-item.ts names the new columns (Annual Leave only, each an active,
-- non-statutory item of the right kind of the same tenant). duplicateLeaveType (core/admin.ts) leaves them out of a copy, which
-- is never Annual Leave. No CHECK: a NOT VALID check still fires on every later update of the table; the service validates.
-- The rule-version trigger (0925, as replaced by 9500 and 10030) moves leave_type.rule_version when one changes, as for
-- unpaid_pay_item_id. ON DELETE SET NULL returns the choice to "not set" rather than refusing the pay item's delete.
--
-- leave_type holds a few rows per account, so the keys are validated here. lock_timeout bounds the wait for the tables. No
-- grant changes (new columns inherit the table grant); no policy, function, trigger or index. Applies as the restricted owner.
--
-- Rollback: the previous web code ignores the columns. To remove them, drop the three constraints and then the columns.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_type
 ADD COLUMN encashment_pay_item_id uuid,
 ADD COLUMN overtaken_pay_item_id uuid,
 ADD COLUMN negative_pay_item_id uuid;
--> statement-breakpoint
ALTER TABLE public.leave_type
 ADD CONSTRAINT leave_type_encashment_pay_item_id_pay_component_id_fk
  FOREIGN KEY (encashment_pay_item_id) REFERENCES public.pay_component(id) ON DELETE SET NULL NOT VALID,
 ADD CONSTRAINT leave_type_overtaken_pay_item_id_pay_component_id_fk
  FOREIGN KEY (overtaken_pay_item_id) REFERENCES public.pay_component(id) ON DELETE SET NULL NOT VALID,
 ADD CONSTRAINT leave_type_negative_pay_item_id_pay_component_id_fk
  FOREIGN KEY (negative_pay_item_id) REFERENCES public.pay_component(id) ON DELETE SET NULL NOT VALID;
--> statement-breakpoint
ALTER TABLE public.leave_type VALIDATE CONSTRAINT leave_type_encashment_pay_item_id_pay_component_id_fk;
--> statement-breakpoint
ALTER TABLE public.leave_type VALIDATE CONSTRAINT leave_type_overtaken_pay_item_id_pay_component_id_fk;
--> statement-breakpoint
ALTER TABLE public.leave_type VALIDATE CONSTRAINT leave_type_negative_pay_item_id_pay_component_id_fk;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
