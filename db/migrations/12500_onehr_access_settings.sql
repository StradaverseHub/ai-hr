-- OneHR: where the admin roles and the leader switches are kept. All four tables start empty, and empty means the code's defaults:
-- a BG or BU admin is View only, every other admin role holds nothing, every leader ability is on.
--
-- Only the super admin reads them; everyone else gets their own answer from app.onehr_my_access() (12510). The app has no
-- write grant: the settings page brings its own writer, with its audit row. Additive. Applies as the restricted owner. Carries
-- no deployment authority.

CREATE TABLE public.onehr_admin_role (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  builtin text CHECK (builtin IN ('bg', 'bu', 'lnd', 'csf')),
  name text NOT NULL CHECK (btrim(name) <> ''),
  scope_kind text NOT NULL CHECK (scope_kind IN ('group', 'units', 'company', 'learning')),
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, builtin)
);--> statement-breakpoint
ALTER TABLE public.onehr_admin_role ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_admin_role FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_admin_role TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_admin_role_admin ON public.onehr_admin_role
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE TABLE public.onehr_admin_role_item (
  tenant_id uuid NOT NULL,
  role_id uuid NOT NULL,
  item text NOT NULL CHECK (btrim(item) <> ''),
  PRIMARY KEY (tenant_id, role_id, item),
  FOREIGN KEY (tenant_id, role_id) REFERENCES public.onehr_admin_role(tenant_id, id)
);--> statement-breakpoint
ALTER TABLE public.onehr_admin_role_item ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_admin_role_item FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_admin_role_item TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_admin_role_item_admin ON public.onehr_admin_role_item
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE TABLE public.onehr_admin_role_holder (
  tenant_id uuid NOT NULL,
  app_user_id uuid NOT NULL REFERENCES public.app_user(id),
  role_id uuid NOT NULL,
  given_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, app_user_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES public.onehr_admin_role(tenant_id, id)
);--> statement-breakpoint
ALTER TABLE public.onehr_admin_role_holder ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_admin_role_holder FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_admin_role_holder TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_admin_role_holder_admin ON public.onehr_admin_role_holder
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE TABLE public.onehr_leader_ability (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  ability text NOT NULL CHECK (btrim(ability) <> ''),
  allowed boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.app_user(id),
  PRIMARY KEY (tenant_id, ability)
);--> statement-breakpoint
ALTER TABLE public.onehr_leader_ability ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_leader_ability FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_leader_ability TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_leader_ability_admin ON public.onehr_leader_ability
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));
