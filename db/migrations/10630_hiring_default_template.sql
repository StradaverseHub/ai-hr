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
--   employee_draft.hiring_template_id, hiring_template_name, hiring_template_unfilled
--                                    which template filled in the draft, its name on that day (kept if the template is
--                                    deleted), and the fields it could not fill in. NULL on every existing draft.
--
-- Who: an administrator of the company reads and writes its templates; every administrator of the tenant reads an
-- all-companies template; only a group administrator writes one. Never an agent. An employee or a manager reads nothing.
-- The caller's companies and authority are answered once per statement (InitPlans); no function takes a column of the row.
--
-- Writers of employee_draft reviewed: only core/employee-draft.ts createEmployeeDraftWithReservedCode writes the three new
-- columns; saveEmployeeDraft, the import assistant and Onboarding leave them alone, and the earlier web version ignores them.
--
-- Additive: one new table with forced row security, four rules and grants; three nullable columns, one foreign key and one
-- partial index on employee_draft. No backfill and no existing row changes. Applies as the restricted owner. lock_timeout
-- bounds the wait for employee_draft and for the tables the new foreign keys name. Carries no deployment authority.
--
-- Rollback: the previous web code ignores the table and the columns. To remove them, drop the three columns, then the table;
-- drafts and employees keep the values that were copied.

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
ALTER TABLE public.employee_draft ADD COLUMN hiring_template_id uuid, ADD COLUMN hiring_template_name text, ADD COLUMN hiring_template_unfilled text[];
--> statement-breakpoint
-- Deleting a template empties this one column; the draft and its values stay.
ALTER TABLE public.employee_draft ADD CONSTRAINT employee_draft_hiring_template_fk FOREIGN KEY (hiring_template_id, tenant_id)
  REFERENCES public.hiring_default_template (id, tenant_id) ON DELETE SET NULL (hiring_template_id);
--> statement-breakpoint
CREATE INDEX employee_draft_hiring_template_idx ON public.employee_draft (hiring_template_id, tenant_id) WHERE hiring_template_id IS NOT NULL;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
