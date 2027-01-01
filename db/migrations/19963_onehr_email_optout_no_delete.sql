-- An opt-out is ended, never removed: the app role keeps no way to delete the row.
REVOKE DELETE, TRUNCATE ON public.onehr_email_optout FROM ai_hr_app;
