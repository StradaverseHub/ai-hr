-- What was done is optional on closing an OneHR ticket, as in OneHR: the reply and who closed it stay required.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.support_ticket
 DROP CONSTRAINT support_ticket_onehr_closed,
 ADD CONSTRAINT support_ticket_onehr_closed CHECK (NOT onehr OR status <> 'closed' OR (resolution_summary IS NOT NULL
  AND resolution_summary ~ '\S' AND char_length(resolution_summary) <= 1000
  AND closed_by IS NOT NULL AND close_reason IS NOT NULL AND close_reason = 'desk'));
