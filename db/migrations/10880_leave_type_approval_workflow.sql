-- 10880: a leave type may choose its own approval workflow (board ba72bef2, approved plan revision 2).
--
-- leave_type.approval_template_id names the workflow its applications follow. It comes before the assignments of Settings >
-- Approval Workflow for every employee the workflow covers (core/leave-type-workflow.ts is the one owner of that answer).
-- NULL, which is every row that exists when this runs, keeps the leave type on the assignments, the organisation default and
-- the built-in steps, exactly as before.
--
-- NO BACKFILL and no data script. Nobody's approver changes until an administrator of every company chooses a workflow.
--
-- WITHIN ONE TENANT. The foreign key names the tenant with the workflow, so a row can never point at another customer's
-- workflow, whatever wrote it. It needs a unique key on (tenant_id, id) of leave_approval_template, which holds a few rows per
-- account and is indexed on id already. No cascade and no SET NULL: a workflow a leave type has chosen is not deleted
-- (deleteApprovalTemplate names the leave types that hold it; this key is what stops any other path).
--
-- Whether the chosen workflow is active and has levels is asked by the service under the leave configuration lock, when it is
-- chosen and when a workflow is made inactive. A workflow that is unavailable all the same is not followed: the assignments are.
--
-- leave_type and leave_approval_template hold tens of rows per account, so the key is validated here. No grant (both tables are
-- granted to ai_hr_app as tables), policy, function or trigger changes. The leave_type_rule_version trigger (10030) compares
-- whole rows, so a change of the choice is a new version of the leave type's rules. app.leave_submission_approvers (10870) reads
-- the column through to_jsonb and needs no change. Applies as the restricted owner.
--
-- Previous build: never names the column, and leave types it duplicates have no choice. Rollback: drop the constraint, then the
-- column; every leave type then follows the assignments.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_approval_template ADD CONSTRAINT leave_approval_template_tenant_id_uq UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN approval_template_id uuid;
--> statement-breakpoint
ALTER TABLE public.leave_type ADD CONSTRAINT leave_type_approval_template_tenant_fk
  FOREIGN KEY (tenant_id, approval_template_id) REFERENCES public.leave_approval_template (tenant_id, id);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
