-- OneHR: the line manager's feedback on a submitted quarterly check-in.
--
-- One row per check-in and writer. A draft is read and written by its writer alone, while they are the person's current line
-- manager. Once submitted it is read only, and the person and their current line manager read it. One submitted row per
-- check-in. No admin grant reaches this table.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.performance_onehr_idp27_feedback (
  tenant_id uuid NOT NULL,
  checkin_id uuid NOT NULL,
  author_user_id uuid NOT NULL REFERENCES public.app_user(id),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 3000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  PRIMARY KEY (tenant_id, checkin_id, author_user_id),
  FOREIGN KEY (tenant_id, checkin_id)
    REFERENCES public.performance_onehr_idp27_checkin (tenant_id, id),
  CHECK ((status = 'submitted') = (submitted_at IS NOT NULL)),
  CHECK (status = 'draft' OR btrim(body) <> '')
);--> statement-breakpoint
CREATE UNIQUE INDEX performance_onehr_idp27_feedback_one_submitted
  ON public.performance_onehr_idp27_feedback (tenant_id, checkin_id) WHERE status = 'submitted';--> statement-breakpoint

ALTER TABLE public.performance_onehr_idp27_feedback ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_feedback_read ON public.performance_onehr_idp27_feedback FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_checkin c
    WHERE c.tenant_id = performance_onehr_idp27_feedback.tenant_id AND c.id = performance_onehr_idp27_feedback.checkin_id
      AND c.status = 'submitted'
      AND ((performance_onehr_idp27_feedback.status = 'submitted'
          AND (app.onehr_idp27_is_mine(c.employment_id) OR app.onehr_idp27_manages(c.employment_id)))
        OR (performance_onehr_idp27_feedback.author_user_id = app.current_user_id()
          AND app.onehr_idp27_manages(c.employment_id)))));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_feedback_start ON public.performance_onehr_idp27_feedback FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND author_user_id = app.current_user_id() AND status = 'draft'
    AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_checkin c
    WHERE c.tenant_id = performance_onehr_idp27_feedback.tenant_id AND c.id = performance_onehr_idp27_feedback.checkin_id
      AND c.status = 'submitted' AND app.onehr_idp27_manages(c.employment_id)
      AND NOT app.onehr_idp27_is_mine(c.employment_id)));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_feedback_change ON public.performance_onehr_idp27_feedback FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND status = 'draft' AND author_user_id = app.current_user_id()
    AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_checkin c
    WHERE c.tenant_id = performance_onehr_idp27_feedback.tenant_id AND c.id = performance_onehr_idp27_feedback.checkin_id
      AND app.onehr_idp27_manages(c.employment_id) AND NOT app.onehr_idp27_is_mine(c.employment_id)))
  WITH CHECK (tenant_id = app.current_tenant_id() AND author_user_id = app.current_user_id());--> statement-breakpoint

REVOKE ALL ON public.performance_onehr_idp27_feedback FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.performance_onehr_idp27_feedback TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (body, status, revision, updated_at, submitted_at) ON public.performance_onehr_idp27_feedback TO ai_hr_app;
