-- Board 8c6b510b (30 December 2026): Leave › HR › Approve on Behalf also decides requests to cancel approved leave. Allocated
-- 11090 (journal index 14490, when 1795495011090) by the release coordinator (docs/MIGRATION-ALLOCATION.md).
--
-- How such a decision was taken becomes a stored fact, as 10140 made it for leave applications, so the history can name both
-- the person who decided and the approver they decided for:
--
--   leave_cancellation_step.acting_mode / on_behalf_of_employment_id / decided_by_user_id
--       the same three facts as on leave_approval_step, for one level of the cancellation's approval;
--   leave_cancellation_request.decided_acting_mode / decided_on_behalf_of_employment_id / decided_by_user_id
--       the same three facts as on leave_request, for the final decision.
--
-- NULL on every existing row and on every ordinary decision, which keep reading as they do today. The only writer is
-- decideLeaveCancellationOnBehalf (core/leave.ts), which writes 'on_behalf'; the CHECKs admit the four modes of 10140 so the two
-- pairs of tables speak one language.
--
-- Writers of both tables reviewed before the CHECKs: the cancellation insert and its copied steps (requestLeaveCancellation),
-- the decision updates (decideLeaveCancellationEffectTx, applyLeaveCancellationApprovalTx) and the closing of a pending
-- cancellation when HR cancels the leave or corrects its dates. Each writes the new columns with NULL or one of the four values,
-- or not at all. The CHECKs are on new nullable columns only, so adding them scans rows that are all NULL.
--
-- The tables keep their table-level grants and row security; no grant, policy or function changes. Applies as the restricted
-- owner. ADD COLUMN without a default rewrites nothing; lock_timeout bounds the catalogue locks. The previous build ignores the
-- columns.
--
-- Rollback: drop the columns (the application then stops writing them).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_cancellation_step
  ADD COLUMN acting_mode text,
  ADD COLUMN on_behalf_of_employment_id uuid REFERENCES public.employment(id),
  ADD COLUMN decided_by_user_id uuid REFERENCES public.app_user(id);
--> statement-breakpoint
ALTER TABLE public.leave_cancellation_step ADD CONSTRAINT leave_cancellation_step_acting_mode_check
  CHECK (acting_mode IS NULL OR acting_mode IN ('assigned', 'delegate', 'administrator', 'on_behalf'));
--> statement-breakpoint
ALTER TABLE public.leave_cancellation_request
  ADD COLUMN decided_acting_mode text,
  ADD COLUMN decided_on_behalf_of_employment_id uuid REFERENCES public.employment(id),
  ADD COLUMN decided_by_user_id uuid REFERENCES public.app_user(id);
--> statement-breakpoint
ALTER TABLE public.leave_cancellation_request ADD CONSTRAINT leave_cancellation_request_decided_acting_mode_check
  CHECK (decided_acting_mode IS NULL OR decided_acting_mode IN ('assigned', 'delegate', 'administrator', 'on_behalf'));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
