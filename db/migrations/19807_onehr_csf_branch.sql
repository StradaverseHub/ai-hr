-- CSF signing: branch managers and co-signed units (OneHR csf_branch_managers, csf_branch_commits, csf_plan_cosigners).
-- Tables, who reads them, and what may never change. Nobody writes them yet: the write grants come with the guards.

-- The one unit whose branches sign, and its branches. A data step loads both; empty means no branch signs.
CREATE TABLE public.onehr_csf_branch_unit (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id),
  company_id uuid NOT NULL REFERENCES public.company(id)
);--> statement-breakpoint
CREATE TABLE public.onehr_csf_branch (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  code text NOT NULL CHECK (btrim(code) <> '' AND length(code) <= 20),
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 120),
  sort integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, code)
);--> statement-breakpoint
-- One manager a branch, one branch a person.
CREATE TABLE public.onehr_csf_branch_manager (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  branch text NOT NULL,
  person_id integer NOT NULL,
  added_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, company_id, branch),
  UNIQUE (tenant_id, person_id),
  FOREIGN KEY (tenant_id, branch) REFERENCES public.onehr_csf_branch (tenant_id, code),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person (tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
-- A branch's agree, then its signature, on one row. It stays with the branch when the manager changes.
CREATE TABLE public.onehr_csf_branch_commit (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  group_id uuid NOT NULL REFERENCES public.company(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  fy integer NOT NULL,
  branch text NOT NULL,
  person_id integer NOT NULL,
  wording text NOT NULL CHECK (btrim(wording) <> '' AND length(wording) <= 400),
  agreed_at timestamptz NOT NULL DEFAULT now(),
  signature_id integer,
  signed_wording text CHECK (btrim(signed_wording) <> '' AND length(signed_wording) <= 400),
  signed_at timestamptz,
  cleared_at timestamptz,
  cleared_by uuid REFERENCES public.app_user(id),
  clear_reason text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, branch) REFERENCES public.onehr_csf_branch (tenant_id, code),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person (tenant_id, id),
  FOREIGN KEY (tenant_id, signature_id) REFERENCES public.onehr_csf_signature (tenant_id, id),
  CHECK (num_nonnulls(signature_id, signed_wording, signed_at) IN (0, 3)),
  CHECK (cleared_at IS NULL OR btrim(coalesce(clear_reason, '')) <> '')
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_branch_commit_active ON public.onehr_csf_branch_commit (tenant_id, group_id, company_id, fy, branch) WHERE cleared_at IS NULL;--> statement-breakpoint
CREATE INDEX onehr_csf_branch_commit_signature_idx ON public.onehr_csf_branch_commit (tenant_id, signature_id);--> statement-breakpoint
-- A unit with no plan of its own whose BU CEO signs another unit's plan. A unit co-signs one plan.
CREATE TABLE public.onehr_csf_cosigner (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  group_id uuid NOT NULL REFERENCES public.company(id),
  plan_company_id uuid NOT NULL REFERENCES public.company(id),
  member_company_id uuid NOT NULL REFERENCES public.company(id),
  sort integer NOT NULL DEFAULT 0,
  added_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, plan_company_id, member_company_id),
  UNIQUE (tenant_id, member_company_id),
  CHECK (plan_company_id <> member_company_id)
);--> statement-breakpoint

-- A branch's row is never deleted. It changes twice at most: signed once, and cleared with a reason, all else kept.
CREATE FUNCTION app.onehr_csf_branch_commit_keep() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  signing text[] := '{signature_id,signed_wording,signed_at}';
  clearing text[] := '{cleared_at,cleared_by,clear_reason}';
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.cleared_at IS NULL THEN
    IF NEW.cleared_at IS NOT NULL AND to_jsonb(NEW) - clearing = to_jsonb(OLD) - clearing THEN RETURN NEW; END IF;
    IF OLD.signature_id IS NULL AND NEW.signature_id IS NOT NULL AND to_jsonb(NEW) - signing = to_jsonb(OLD) - signing THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'A signature is final.' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_branch_commit_keep() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_csf_branch_commit_keep BEFORE UPDATE OR DELETE ON public.onehr_csf_branch_commit FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_branch_commit_keep();--> statement-breakpoint

ALTER TABLE public.onehr_csf_branch_unit ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_branch ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_branch_manager ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_branch_commit ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_cosigner ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_branch_unit, public.onehr_csf_branch, public.onehr_csf_branch_manager, public.onehr_csf_branch_commit, public.onehr_csf_cosigner FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_branch_unit, public.onehr_csf_branch, public.onehr_csf_branch_manager, public.onehr_csf_branch_commit, public.onehr_csf_cosigner TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_branch_unit_read ON public.onehr_csf_branch_unit FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_ye_super()) OR (SELECT app.onehr_csf_door())));--> statement-breakpoint
CREATE POLICY onehr_csf_branch_read ON public.onehr_csf_branch FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_ye_super()) OR (SELECT app.onehr_csf_door())));--> statement-breakpoint
CREATE POLICY onehr_csf_branch_manager_read ON public.onehr_csf_branch_manager FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_ye_super()) OR person_id = (SELECT app.onehr_ye_me())));--> statement-breakpoint
CREATE POLICY onehr_csf_branch_commit_read ON public.onehr_csf_branch_commit FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND group_id = ANY ((SELECT app.onehr_csf_sign_groups())::uuid[]));--> statement-breakpoint
CREATE POLICY onehr_csf_cosigner_read ON public.onehr_csf_cosigner FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND group_id = ANY ((SELECT app.onehr_csf_sign_groups())::uuid[]));
