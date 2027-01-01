-- OneHR: sign-in help requests. Anyone can send one from the sign-in page; the super admin alone reads and closes them.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.
SET LOCAL lock_timeout='5s';--> statement-breakpoint
CREATE SEQUENCE public.onehr_signin_request_ref;--> statement-breakpoint
CREATE TABLE public.onehr_signin_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  ref_no bigint NOT NULL,
  issue text NOT NULL CHECK (issue IN ('password','locked','first','id','email','code','other')),
  full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  employee_id text NOT NULL CHECK (char_length(employee_id) BETWEEN 1 AND 40),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 200),
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  done_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  did_note text CHECK (char_length(did_note) <= 1000),
  reply text CHECK (char_length(reply) <= 1000),
  emailed boolean NOT NULL DEFAULT false
);--> statement-breakpoint
CREATE INDEX onehr_signin_request_list ON public.onehr_signin_request (tenant_id, done_at, created_at);--> statement-breakpoint
ALTER TABLE public.onehr_signin_request ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_signin_request FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_signin_request FROM PUBLIC, ai_hr_app;--> statement-breakpoint
REVOKE ALL ON SEQUENCE public.onehr_signin_request_ref FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, UPDATE (done_at, done_by, did_note, reply, emailed) ON public.onehr_signin_request TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_signin_request_read ON public.onehr_signin_request FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_signin_request_close ON public.onehr_signin_request FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- The app role has no INSERT grant: a row arrives only through the function below.
CREATE POLICY onehr_signin_request_add ON public.onehr_signin_request FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()));--> statement-breakpoint

-- The signed-out page's one write. It looks up no account, so every request does the same work.
CREATE FUNCTION app.onehr_signin_request_add(p_tenant uuid, p_issue text, p_name text, p_employee_id text, p_email text,
  p_detail text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prior_tenant text := current_setting('app.tenant_id', true);
BEGIN
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  INSERT INTO public.onehr_signin_request (tenant_id, ref_no, issue, full_name, employee_id, email, detail)
    VALUES (p_tenant, nextval('public.onehr_signin_request_ref'), p_issue, p_name, p_employee_id, p_email, p_detail);
  PERFORM set_config('app.tenant_id', coalesce(prior_tenant, ''), true);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_signin_request_add(uuid, text, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_signin_request_add(uuid, text, text, text, text, text) TO ai_hr_app;
