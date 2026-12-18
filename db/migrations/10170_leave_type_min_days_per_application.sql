-- Board 0a9934e0 stage 1 (Step 1 application rules): Minimum days per application. Number 10170 granted by the release
-- coordinator on 18 December 2026 (journal index 13570, when 1795495010170; docs/MIGRATION-ALLOCATION.md).
--
-- One nullable column on leave_type. NULL (no minimum) on every existing row: no default, no rewrite, no backfill.
-- The CHECK allows only NULL or a positive multiple of half a day (0.5, 1, 1.5, ...), the steps an application is
-- counted in. numeric(6,2) matches max_consecutive_days (0343), the per-application maximum it is compared with.
--
-- Writers of leave_type reviewed: core/admin.ts (createLeaveType insert, updateLeaveType, setLeaveTypeRules, the annual
-- switch, archive, Replacement Leave), core/toil.ts (TOIL type insert), localization/my/provision.ts (pack seed insert),
-- core/entitlement-template.ts (default template lineage), scripts/archive-duplicate-replacement-leave-type.ts. None
-- names the new column except updateLeaveType, which validates the same rule before writing it; every insert leaves it
-- NULL, which the CHECK allows. The rule-version trigger (9500, replaced by 10030) compares the whole row, so a change
-- to the minimum moves the type's rule_version like every other application rule. No grant, policy or company key
-- changes: the column inherits leave_type's existing row security and table privileges.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.leave_type
 ADD COLUMN min_days_per_application numeric(6,2)
 CONSTRAINT leave_type_min_days_per_application_check
 CHECK (min_days_per_application IS NULL OR (min_days_per_application >= 0.5 AND mod(min_days_per_application, 0.5) = 0));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
