-- The line manager's remark written with Done in the one-way KPI setting round. Row rules are those of the review.
ALTER TABLE "performance_onehr_review" ADD COLUMN IF NOT EXISTS "setting_remark" text NOT NULL DEFAULT '';
--> statement-breakpoint
-- When Done was pressed; empty for lines that came in already final.
ALTER TABLE "performance_onehr_review" ADD COLUMN IF NOT EXISTS "setting_done_at" timestamp with time zone;
