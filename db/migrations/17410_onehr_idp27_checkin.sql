-- OneHR: the quarterly check-in on the 70-20-10. One per person, cycle and quarter, with one answer per plan item.
--
-- The person writes their own while it is a draft. Once submitted it is read only, and only then does their current line
-- manager read it. No admin grant reaches these tables. A submitted check-in carries its own copy of the items it asked.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.performance_onehr_idp27_checkin (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  quarter integer NOT NULL CHECK (quarter BETWEEN 1 AND 4),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.app_user(id),
  submitted_at timestamptz,
  plan_snapshot jsonb,
  FOREIGN KEY (tenant_id, cycle_id, employment_id)
    REFERENCES public.performance_onehr_idp27_plan (tenant_id, cycle_id, employment_id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, cycle_id, employment_id, quarter),
  CHECK ((status = 'submitted') = (submitted_at IS NOT NULL)),
  CHECK ((status = 'submitted') = (plan_snapshot IS NOT NULL))
);--> statement-breakpoint
CREATE TABLE public.performance_onehr_idp27_checkin_item (
  tenant_id uuid NOT NULL,
  checkin_id uuid NOT NULL,
  item_id uuid NOT NULL,
  status text CHECK (status IN ('behind', 'in_progress', 'done')),
  remark text NOT NULL DEFAULT '' CHECK (char_length(remark) <= 3000),
  measure text NOT NULL DEFAULT '' CHECK (char_length(measure) <= 120),
  PRIMARY KEY (tenant_id, checkin_id, item_id),
  FOREIGN KEY (tenant_id, checkin_id)
    REFERENCES public.performance_onehr_idp27_checkin (tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint

ALTER TABLE public.performance_onehr_idp27_checkin ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.performance_onehr_idp27_checkin_item ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_checkin_read ON public.performance_onehr_idp27_checkin FOR SELECT
  USING (tenant_id = app.current_tenant_id()
    AND (app.onehr_idp27_is_mine(employment_id) OR (status = 'submitted' AND app.onehr_idp27_manages(employment_id))));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_checkin_start ON public.performance_onehr_idp27_checkin FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.onehr_idp27_is_mine(employment_id)
    AND status = 'draft' AND updated_by = app.current_user_id()
    AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_plan p
    WHERE p.tenant_id = performance_onehr_idp27_checkin.tenant_id AND p.cycle_id = performance_onehr_idp27_checkin.cycle_id
      AND p.employment_id = performance_onehr_idp27_checkin.employment_id AND p.saved_at IS NOT NULL));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_checkin_change ON public.performance_onehr_idp27_checkin FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND status = 'draft' AND app.onehr_idp27_is_mine(employment_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.onehr_idp27_is_mine(employment_id)
    AND updated_by = app.current_user_id());--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_checkin_item_read ON public.performance_onehr_idp27_checkin_item FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_checkin c
    WHERE c.tenant_id = performance_onehr_idp27_checkin_item.tenant_id
      AND c.id = performance_onehr_idp27_checkin_item.checkin_id));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_checkin_item_add ON public.performance_onehr_idp27_checkin_item FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_checkin c
    WHERE c.tenant_id = performance_onehr_idp27_checkin_item.tenant_id
      AND c.id = performance_onehr_idp27_checkin_item.checkin_id
      AND c.status = 'draft' AND app.onehr_idp27_is_mine(c.employment_id)));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_checkin_item_change ON public.performance_onehr_idp27_checkin_item FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_checkin c
    WHERE c.tenant_id = performance_onehr_idp27_checkin_item.tenant_id
      AND c.id = performance_onehr_idp27_checkin_item.checkin_id
      AND c.status = 'draft' AND app.onehr_idp27_is_mine(c.employment_id)));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_checkin_item_remove ON public.performance_onehr_idp27_checkin_item FOR DELETE
  USING (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_checkin c
    WHERE c.tenant_id = performance_onehr_idp27_checkin_item.tenant_id
      AND c.id = performance_onehr_idp27_checkin_item.checkin_id
      AND c.status = 'draft' AND app.onehr_idp27_is_mine(c.employment_id)));--> statement-breakpoint

REVOKE ALL ON public.performance_onehr_idp27_checkin, public.performance_onehr_idp27_checkin_item FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.performance_onehr_idp27_checkin TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (status, revision, updated_at, updated_by, submitted_at, plan_snapshot) ON public.performance_onehr_idp27_checkin TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.performance_onehr_idp27_checkin_item TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (status, remark, measure) ON public.performance_onehr_idp27_checkin_item TO ai_hr_app;
