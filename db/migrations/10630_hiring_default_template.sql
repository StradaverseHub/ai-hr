-- 10630: Hiring Default Templates (board 85115f2d).
--
-- HR administrators prepare the employee information that is the same for a kind of hire. When a new employee is created
-- with a template, its values are COPIED into the Draft Employee once and nothing links them afterwards: saving a draft
-- never changes the template, and editing or deleting a template never changes a draft or an employee. Off by default:
-- the tenant setting people.hiring_templates_enabled (packs/catalog.ts, written by scripts/seed-catalogs.ts, not here).
--
--   hiring_default_template          company_id NULL = for all companies. `data` holds only what the template sets, in the
--                                    draft's own shape (lib/employee-draft-schema.ts), cleaned by lib/hiring-template-schema.ts
--                                    on save and again when it is used: a value that belongs to one person is never kept.
--   employee_draft_hiring_template   one row for a draft that a template filled in: which one, its name on that day (kept if
--                                    the template is deleted), and the fields it could not fill in. It goes with the draft.
--                                    A table of its own, like employee_draft_photo (7610): the assistant's discard custody
--                                    (0859) knows employee_draft by its exact columns and refuses every discard when one is
--                                    added, and a deleted template must be able to empty the link without writing a draft.
--
-- Who: an administrator of the company reads and writes its templates; every administrator of the tenant reads an
-- all-companies template; only a group administrator writes one. Never an agent. An employee or a manager reads nothing.
-- The caller's companies and authority are answered once per statement (InitPlans); no function takes a column of the row.
--
-- The draft's row is visible exactly where its draft is, is written once by Create (core/employee-draft.ts
-- createEmployeeDraftWithReservedCode), and only for a template the writer may read that is for the draft's company or for all.
-- The application may neither change nor delete it: the two foreign keys do that.
--
-- Additive: two new tables with forced row security, their rules and grants. employee_draft gets no column, rule or trigger of
-- ours. No backfill and no existing row changes. Applies as the restricted owner. lock_timeout bounds the wait for the tables
-- the new foreign keys name. Carries no deployment authority.
--
-- Rollback: the previous web code ignores both tables. To remove them, drop employee_draft_hiring_template, then
-- hiring_default_template; drafts and employees keep the values that were copied.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.hiring_default_template (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid,
  name text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hiring_default_template_id_tenant_uq UNIQUE (id, tenant_id),
  CONSTRAINT hiring_default_template_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT hiring_default_template_created_by_fk FOREIGN KEY (created_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT hiring_default_template_updated_by_fk FOREIGN KEY (updated_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT hiring_default_template_name_check CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name)),
  CONSTRAINT hiring_default_template_data_check CHECK (jsonb_typeof(data) = 'object' AND octet_length(data::text) <= 65536),
  CONSTRAINT hiring_default_template_version_check CHECK (version >= 1)
);
--> statement-breakpoint
-- One name per company, and one per tenant among the all-companies templates; capital letters do not make a new name.
CREATE UNIQUE INDEX hiring_default_template_name_uq ON public.hiring_default_template (tenant_id, company_id, lower(name)) NULLS NOT DISTINCT;
--> statement-breakpoint
REVOKE ALL ON public.hiring_default_template FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hiring_default_template TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.hiring_default_template ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.hiring_default_template FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY hiring_default_template_read ON public.hiring_default_template FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
    OR (company_id IS NULL AND (SELECT app.is_admin()))));
--> statement-breakpoint
CREATE POLICY hiring_default_template_insert ON public.hiring_default_template FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin()))));
--> statement-breakpoint
CREATE POLICY hiring_default_template_update ON public.hiring_default_template FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin()))))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin()))));
--> statement-breakpoint
CREATE POLICY hiring_default_template_delete ON public.hiring_default_template FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin()))));
--> statement-breakpoint
CREATE TABLE public.employee_draft_hiring_template (
  draft_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  hiring_template_id uuid,
  template_name text NOT NULL,
  unfilled text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_draft_hiring_template_draft_fk FOREIGN KEY (draft_id) REFERENCES public.employee_draft (id) ON DELETE CASCADE,
  -- Deleting a template empties this one column; the draft, its values and this row's name stay.
  CONSTRAINT employee_draft_hiring_template_template_fk FOREIGN KEY (hiring_template_id, tenant_id)
    REFERENCES public.hiring_default_template (id, tenant_id) ON DELETE SET NULL (hiring_template_id)
);
--> statement-breakpoint
CREATE INDEX employee_draft_hiring_template_template_idx ON public.employee_draft_hiring_template (hiring_template_id, tenant_id) WHERE hiring_template_id IS NOT NULL;
--> statement-breakpoint
REVOKE ALL ON public.employee_draft_hiring_template FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.employee_draft_hiring_template TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.employee_draft_hiring_template ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.employee_draft_hiring_template FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The EXISTS reads the draft, and below the template, under the caller's own row security.
CREATE POLICY employee_draft_hiring_template_read ON public.employee_draft_hiring_template FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.employee_draft d
    WHERE d.id = employee_draft_hiring_template.draft_id AND d.tenant_id = employee_draft_hiring_template.tenant_id));
--> statement-breakpoint
CREATE POLICY employee_draft_hiring_template_insert ON public.employee_draft_hiring_template FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND EXISTS (SELECT 1 FROM public.employee_draft d
      JOIN public.hiring_default_template t ON t.tenant_id = d.tenant_id AND (t.company_id IS NULL OR t.company_id = d.company_id)
      WHERE d.id = employee_draft_hiring_template.draft_id AND d.tenant_id = employee_draft_hiring_template.tenant_id
        AND t.id = employee_draft_hiring_template.hiring_template_id));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
