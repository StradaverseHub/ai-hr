-- A cancelled or failed reminder does not stop another the same day; the late pass reminder stays once a day whatever its status.
DROP INDEX public.onehr_email_queue_daily_once;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_queue_daily_once ON public.onehr_email_queue
  (tenant_id, kind, recipient_user_id, ((created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
  WHERE kind IN ('reminder', 'late_pass_reminder', 'lp_bgceo', 'lp_buceo', 'lp_cg', 'lp_hod', 'lp_bgadmin')
    AND NOT (kind = 'reminder' AND status IN ('cancelled', 'failed'));
