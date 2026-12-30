-- OneHR: an admin account's notification emails, opt-in and set by the super admin. No address means no email.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.onehr_admin_notify_email (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  app_user_id uuid NOT NULL REFERENCES public.app_user(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (char_length(email) <= 200),
  added_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, app_user_id, email)
);--> statement-breakpoint
ALTER TABLE public.onehr_admin_notify_email ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_admin_notify_email FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.onehr_admin_notify_email TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_admin_notify_email_super ON public.onehr_admin_notify_email
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint

-- Whether an account can still be mailed: open, able to sign in, and not a leaver.
CREATE FUNCTION app.onehr_admin_mailable(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_user u
    WHERE u.tenant_id = app.current_tenant_id() AND u.id = p_user AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
      AND (NOT EXISTS (SELECT 1 FROM public.employment e WHERE e.tenant_id = u.tenant_id AND e.person_id = u.person_id
          AND e.voided_at IS NULL)
        OR EXISTS (SELECT 1 FROM public.employment e WHERE e.tenant_id = u.tenant_id AND e.person_id = u.person_id
          AND e.voided_at IS NULL AND (e.terminated_on IS NULL
            OR e.terminated_on >= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_mailable(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_admin_mailable(uuid) TO ai_hr_app;
