-- 10930: which leave reasons employees can choose for a leave type (board df384f3d, plan revision 2).
--
-- 1. leave_type.reason_shown. The Reason setting of Application Rules has three answers: Required
--    (employee_remark_required, as before), Optional, and Not shown (reason_shown = false). NOT NULL DEFAULT true: every
--    leave type that exists keeps the Reason field it has today. No CHECK ties the two columns on purpose: the previous
--    build does not know reason_shown and must be able to save every leave type while a release is being installed. The one
--    reader of the pair is lib/leave-reason-choice.ts, where Not shown wins.
-- 2. leave_type_reason: the reasons an administrator ticked for a leave type. Read only while the type is Required; kept,
--    unused, while it is Optional or Not shown, so going back finds them. No row for a type means none ticked. NO BACKFILL:
--    a type that is already Required has none, and its applicants see every active reason until some are ticked.
--
-- WITHIN ONE TENANT. Both keys name the tenant, so a row can never join a leave type to another customer's reason, or a
-- reason to another customer's leave type, whatever wrote it. leave_reason has its (id, tenant_id) key since 10190;
-- leave_type gains one here. leave_type holds tens of rows per account and is indexed on id already.
--
-- Writers reviewed: updateLeaveType and duplicateLeaveType write rows, and nothing else touches the table. The key to
-- leave_type is ON DELETE CASCADE: a tick is setup that means nothing without its leave type, a leave type that has any
-- record cannot be deleted (core/leave-type-refs.ts), and the previous build, which does not know the table, can still
-- delete one. A row is added or removed, never changed, so the application has no UPDATE. A reason is never deleted, so its
-- key needs no cascade. That a Required type keeps an active
-- reason is the service's rule, under the leave configuration lock (core/leave-type-reasons.ts).
--
-- Row security on, not forced, as leave_type and leave_reason: every user of the tenant reads it (the application form offers
-- the reasons); only an administrator adds or removes a row. Each function runs once per statement (InitPlan). The primary
-- key serves one leave type's reasons; the second index serves "which leave types ticked this reason", asked when a reason is
-- switched off.
--
-- Locks: ACCESS EXCLUSIVE on leave_type until the migration batch commits (the unique key builds an index over a few rows; the
-- column has a constant default, so no row is rewritten). lock_timeout bounds the wait. leave_type_rule_version (10030)
-- compares whole rows: a change of reason_shown is a new version of the type's rules, a change of the ticks is not. Applies as
-- the restricted owner.
--
-- Previous build: ignores both; every type then offers every active reason, and Required asks for a remark again. Rollback:
-- drop the table, then the column, then the unique key.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN reason_shown boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE public.leave_type ADD CONSTRAINT leave_type_id_tenant_uq UNIQUE (id, tenant_id);
--> statement-breakpoint
CREATE TABLE public.leave_type_reason (
  leave_type_id uuid NOT NULL,
  leave_reason_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  CONSTRAINT leave_type_reason_pk PRIMARY KEY (leave_type_id, leave_reason_id),
  CONSTRAINT leave_type_reason_leave_type_fk FOREIGN KEY (leave_type_id, tenant_id)
    REFERENCES public.leave_type (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT leave_type_reason_leave_reason_fk FOREIGN KEY (leave_reason_id, tenant_id)
    REFERENCES public.leave_reason (id, tenant_id)
);
--> statement-breakpoint
CREATE INDEX leave_type_reason_reason_idx ON public.leave_type_reason (leave_reason_id);
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.leave_type_reason TO ai_hr_app;
--> statement-breakpoint
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.leave_type_reason FROM ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.leave_type_reason ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY leave_type_reason_read ON public.leave_type_reason FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY leave_type_reason_insert ON public.leave_type_reason FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_type_reason_delete ON public.leave_type_reason FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
