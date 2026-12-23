-- Board 29246f3d stage 2 (21 December 2026): Replacement Credit "Expiry Date Basis". PROVISIONAL number 10310 (journal
-- index 13710, when 1795495010310), to be confirmed by the release coordinator (docs/MIGRATION-ALLOCATION.md).
--
-- One new enum type and one new column on toil_policy: the date a company's Replacement Credit expiry period is counted
-- from. 'approval_date' is today's rule (00307068: counted from the line manager's approval) and the column default, so
-- every existing policy row means exactly what it meant before (owner decision D3, 21 December 2026). 'worked_date'
-- counts from the day worked; 'applied_date' from the day the employee applied (toil_accrual.requested_on, which is the
-- day worked where nobody applied).
--
-- Nothing is recomputed: no UPDATE, no backfill, and toil_accrual is not touched. expires_on is frozen onto each credit
-- at grant (core/toil.ts bankToilCreditTx) and is never re-derived, so switching the basis moves no credit already held.
--
-- Writers of toil_policy reviewed: core/toil.ts setToilPolicy (insert and update set; it preserves a stored basis when
-- the caller omits it) and core/module-activation.ts seedToilPolicy (inserts tenant and company only, so it takes the
-- default). No constraint, policy, trigger or grant changes: the column inherits toil_policy's row security
-- (toil_policy_rls, 0076) and the table-level SELECT, INSERT, UPDATE, DELETE grant to ai_hr_app (0076), which covers a
-- new column; toil_policy has no column-level grants. The type is created by the migration owner, which owns it.
--
-- Locks: ADD COLUMN with a constant default is a catalogue change on PostgreSQL 11+ (no table rewrite), but it takes
-- toil_policy's ACCESS EXCLUSIVE lock until commit; toil_policy holds one row per company. lock_timeout bounds the wait
-- so a busy table fails the release fast. Applies as the restricted owner. Carries no deployment authority.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE TYPE public.toil_expiry_basis AS ENUM ('approval_date', 'worked_date', 'applied_date');
--> statement-breakpoint
ALTER TABLE public.toil_policy ADD COLUMN expiry_basis public.toil_expiry_basis DEFAULT 'approval_date' NOT NULL;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
