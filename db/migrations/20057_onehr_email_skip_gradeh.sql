-- OneHR: the three Grade H emails can be skipped for a day too.
--
-- Additive: it only widens a check. Applies as the restricted owner. Carries no deployment authority: no email switch changes.

ALTER TABLE public.onehr_email_skip DROP CONSTRAINT onehr_email_skip_email_check;--> statement-breakpoint
ALTER TABLE public.onehr_email_skip ADD CONSTRAINT onehr_email_skip_email_check
  CHECK (email IN ('gradeh', 'reminder', 'gh_lp_hod', 'gh_lp_buceo', 'lp', 'bga'));
