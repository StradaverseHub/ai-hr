-- OneHR: the BG admin progress email is once a day for each person, business group and address (compared in lower case).
-- Every other kind keeps its own key.
--
-- Applies as the restricted owner. Carries no deployment authority.

DROP INDEX public.onehr_email_queue_daily_once;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_queue_daily_once ON public.onehr_email_queue
  (tenant_id, kind, recipient_user_id, ((created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
  WHERE kind IN ('reminder', 'late_pass_reminder', 'lp_bgceo', 'lp_buceo', 'lp_cg', 'lp_hod')
    AND NOT (kind = 'reminder' AND status IN ('cancelled', 'failed'));--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_queue_bg_admin_once ON public.onehr_email_queue
  (tenant_id, recipient_user_id, (detail->>'groupId'), lower(to_address), ((created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
  WHERE kind = 'lp_bgadmin';
