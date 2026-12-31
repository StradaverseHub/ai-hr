-- OneHR: what a sender records on a queued email. A row is claimed with a token before it goes, so two runs never send
-- the same one, and ends as sent or failed. The dated kinds are queued once a person, kind and Malaysia day, whatever
-- became of the row: one that was cancelled is not queued again that day.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority: every kind's switch stays as it is.

ALTER TABLE public.onehr_email_queue
  ADD COLUMN claim_token uuid,
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN sent_at timestamptz;--> statement-breakpoint
ALTER TABLE public.onehr_email_queue DROP CONSTRAINT onehr_email_queue_status_check;--> statement-breakpoint
ALTER TABLE public.onehr_email_queue ADD CONSTRAINT onehr_email_queue_status_check
  CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled'));--> statement-breakpoint
ALTER TABLE public.onehr_email_queue ADD CONSTRAINT onehr_email_queue_claim_check
  CHECK (status <> 'sending' OR (claim_token IS NOT NULL AND claimed_at IS NOT NULL));--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_queue_daily_once ON public.onehr_email_queue
  (tenant_id, kind, recipient_user_id, ((created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
  WHERE kind IN ('reminder', 'late_pass_reminder', 'lp_bgceo', 'lp_buceo', 'lp_cg', 'lp_hod', 'lp_bgadmin');
