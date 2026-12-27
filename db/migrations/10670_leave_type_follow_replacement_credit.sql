-- 10670: Replacement Leave follows Replacement Credit (board b3a88b4c, plan revision 1).
--
-- One switch on the leave type. While it is on, and the account has the Replacement Credit add-on, the days of this type
-- come only from approved replacement credits, and who sees the type follows each company's Replacement Credit assignment
-- (core/replacement-leave-link.ts is the one owner of both answers).
--
-- NO BACKFILL. Every row that exists when this runs reads false, so no leave type, balance or employee changes.
--
-- Writers of leave_type reviewed before the CHECK below. Only updateLeaveType (core/admin.ts) sets the column, and only on
-- the type the credits are added to (core/toil.ts findReplacementLeaveTypeIdTx); it refuses a new role or code that would
-- break the CHECK while the switch is on. createLeaveType, ensureReplacementLeaveType and the country pack seeds leave it at
-- the default. duplicateLeaveType names it among the columns a copy does not take. No other writer touches role or code.
--
-- IS NOT DISTINCT FROM, not "=": role is NULL on an unclassified row, and a CHECK that evaluates to NULL passes.
-- An account that holds a second Replacement Leave type keeps it: both rows read false.
--
-- leave_type holds a few rows per account, so the CHECK is validated here. lock_timeout bounds the wait for the table.
-- No grant changes (a new column inherits the table grant); no policy, function, trigger or index. Applies as the
-- restricted owner.
--
-- Rollback: the previous web code ignores the column. To remove it, drop the constraint and then the column.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN follow_replacement_credit boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.leave_type ADD CONSTRAINT leave_type_follow_replacement_credit_check CHECK (
  NOT follow_replacement_credit
  OR role IS NOT DISTINCT FROM 'replacement'
  OR (coalesce(role, '') = '' AND lower(code) = 'replacement')
);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
