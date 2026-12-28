-- 10850 — Leave: a full day for a half-day shift, chosen per leave type (board c3d7050f, revision 1).
-- leave_type.half_shift_full_deduction: "Allow Full-Day Deduction for Half-Day Shifts" in the Allowed durations card. False
-- (every existing row) keeps today's figure: a half-day shift weighs 0.5 unless the company setting
-- (company.leave_half_day_full_deduction, unchanged) is on. Either of the two is enough (owner decision D2). Read for a leave
-- type that counts working days only; a calendar-day type already deducts 1 day for every date.
-- leave_request.half_shift_full_deduction: the rule the application was charged under (company setting OR the leave type's
-- choice), written by core/leave.ts insertLeaveRequest and by an edit that counts the days again, for a working-day type. A
-- cancellation, its split and the screens that weigh the dates again read it, so the days given back are the days charged.
-- NULL (every existing row, every calendar-day type, every imported record): the company setting is read, as before.
-- Additive: two columns, the first with a constant default and the second nullable, so neither table is rewritten and nothing
-- is filled in. No grant (both tables are granted to ai_hr_app as tables, with no column-level grants), policy, function,
-- trigger or index changes. The leave_type_rule_version trigger (10030) compares whole rows, so a change of the choice counts
-- as a new version of the leave type's rules without being named there.
-- Locks: a brief ACCESS EXCLUSIVE on each table while the catalog changes, held until the migration batch commits.
-- lock_timeout keeps a busy table from queueing behind it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN half_shift_full_deduction boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.leave_request ADD COLUMN half_shift_full_deduction boolean;
