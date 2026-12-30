-- OneHR: the short feedback card asked when a person finishes their part of a cycle. One row per person, cycle and persona,
-- made when the card is shown and never deleted. A face is 1 to 5; a written line is at most 300 characters.
--
-- A person adds and changes their own row only. It is read by that person, by the tenant-wide super admin, and by a company or
-- unit admin whose role ticks reports.feedback, for people in the companies of their OneHR admin scope (app.onehr_my_scope). Nobody else.
-- app.onehr_feedback_where() hands every signed-in person the one setting that says where the card is asked, and nothing else
-- from the OneHR settings table.
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.onehr_journey_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  user_id uuid NOT NULL REFERENCES public.app_user(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  persona text NOT NULL CHECK (persona IN ('employee','lm','hod','buceo','bgceo','group','gh_employee','gh_lm','gh_hod','gh_buceo')),
  rating integer CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (char_length(comment) <= 300),
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked','rated','commented','closed')),
  asked_at timestamptz NOT NULL DEFAULT now(),
  rated_at timestamptz,
  commented_at timestamptz,
  UNIQUE (tenant_id, user_id, cycle_id, persona)
);--> statement-breakpoint
ALTER TABLE public.onehr_journey_feedback ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_journey_feedback FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_journey_feedback TO ai_hr_app;--> statement-breakpoint

CREATE FUNCTION app.onehr_feedback_admin_reads(wanted_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.app_user u
    JOIN public.employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
    WHERE u.tenant_id = app.current_tenant_id() AND u.id = wanted_user AND NOT app.is_self_person(e.person_id)
      AND coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'reports.feedback', false)
      AND e.company_id IN (SELECT c FROM app.onehr_my_scope() AS c))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_feedback_admin_reads(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_feedback_admin_reads(uuid) TO ai_hr_app;--> statement-breakpoint

CREATE POLICY onehr_journey_feedback_read ON public.onehr_journey_feedback FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (user_id = (SELECT app.current_user_id())
    OR (SELECT app.onehr_super_panel_all()) OR app.onehr_feedback_admin_reads(user_id)));--> statement-breakpoint
CREATE POLICY onehr_journey_feedback_insert ON public.onehr_journey_feedback FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND user_id = (SELECT app.current_user_id()));--> statement-breakpoint
CREATE POLICY onehr_journey_feedback_update ON public.onehr_journey_feedback FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND user_id = (SELECT app.current_user_id()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND user_id = (SELECT app.current_user_id()));--> statement-breakpoint

CREATE FUNCTION app.onehr_feedback_where() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.value FROM public.onehr_ye_app_setting s
  WHERE s.tenant_id = app.current_tenant_id() AND s.key = 'feedback_where' AND app.current_user_id() IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_feedback_where() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_feedback_where() TO ai_hr_app;
