-- 11050: Auto Email Address Generator (board 59c30760).
-- Reservation 11050 @ idx 14450 / when 1795495011050, given by the release coordinator.
--
-- HR administrators keep templates that say how a company's work emails are formed. The new employee form, a draft and the
-- employee record can then fill in an address that nobody else has. OFF until a group administrator switches it on: no row in
-- work_email_setting means off, and an installation behaves exactly as before. An existing address never changes by itself.
--
--   work_email_template            the rule: how the name becomes a username, what to do when the address is taken, the domain.
--                                  For all companies, or for the companies named in the next table.
--   work_email_template_company    the companies of a template that is not for all companies. `active` is the template's own,
--                                  kept equal by the foreign key (ON UPDATE CASCADE), so that a unique index can hold the
--                                  rule "one active template for each company".
--   work_email_setting             the switch, one row for each tenant. A row of its own like People General, not a setting of
--                                  packs/catalog.ts.
--
-- Who: an administrator of a company reads the templates that name it, and every all-companies template. A template is changed
-- only by somebody who administers EVERY company it names; an all-companies template, and the switch, only by a group
-- administrator. Never an agent. An employee or a manager reads nothing. work_email_template_company is read by every
-- administrator of the tenant (which companies a template names, no more): the rule "every company it names" could not be
-- answered from a list with companies missing. app.work_email_shared_templates answers it once for a statement, and also keeps
-- the two tables' rules from asking each other.
--
--   app.work_emails_taken          which of these addresses somebody already has. A definer, because an administrator of one
--                                  company cannot read another company's people, and an address must be free in the whole
--                                  tenant. It checks that the caller may edit work emails, looks in the caller's tenant only,
--                                  and answers with the taken addresses themselves: never a name, a company or a count.
--                                  Somebody who has left still has their address; a voided import does not; an open draft does.
--
-- INDEXES. Two, on lower(btrim(address)), the comparison app.create_login_person (0676) and the imports already use. NOT unique:
-- people who share an address today keep it. Built here while the table is under 8 MB, otherwise CONCURRENTLY by
-- scripts/post-migrate-online.ts before the new version starts; the function gives the same answer, more slowly, until then.
--
-- Additive: three new tables with forced row security, their rules and grants, two functions and two indexes. person and
-- employee_draft get no column, rule or trigger (the assistant's discard custody, 0859, knows employee_draft by its exact
-- columns). No backfill, no existing row changes and nothing is switched on. Applies as the restricted owner. lock_timeout
-- bounds the wait for the tables the new foreign keys and indexes name. Carries no deployment authority.
--
-- Rollback: the previous web code ignores the tables and never calls the functions. To remove them, drop the two functions,
-- work_email_template_company, work_email_template, work_email_setting and the two indexes; addresses that were filled in stay.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.work_email_template (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  name text NOT NULL,
  all_companies boolean NOT NULL,
  username_rule text NOT NULL,
  when_taken text NOT NULL,
  domain text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_email_template_id_tenant_active_uq UNIQUE (id, tenant_id, active),
  CONSTRAINT work_email_template_created_by_fk FOREIGN KEY (created_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT work_email_template_updated_by_fk FOREIGN KEY (updated_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT work_email_template_name_check CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name)),
  CONSTRAINT work_email_template_username_rule_check CHECK (username_rule IN
    ('first', 'last', 'first_initial', 'last_initial', 'first_last', 'first_initial_last', 'first_last_initial', 'initials')),
  CONSTRAINT work_email_template_when_taken_check CHECK (when_taken IN ('number', 'random_number', 'random_username')),
  -- Lowercase labels of letters, digits and hyphens, at least two; with 64 characters before the @ an address stays within 254.
  CONSTRAINT work_email_template_domain_check CHECK (char_length(domain) <= 189
    AND domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$'),
  CONSTRAINT work_email_template_version_check CHECK (version >= 1)
);
--> statement-breakpoint
-- One active template for all companies in a tenant.
CREATE UNIQUE INDEX work_email_template_active_all_uq ON public.work_email_template (tenant_id) WHERE all_companies AND active;
--> statement-breakpoint
CREATE INDEX work_email_template_tenant_name_idx ON public.work_email_template (tenant_id, lower(name), id);
--> statement-breakpoint
CREATE TABLE public.work_email_template_company (
  template_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid NOT NULL,
  active boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_email_template_company_pk PRIMARY KEY (template_id, company_id),
  CONSTRAINT work_email_template_company_template_fk FOREIGN KEY (template_id, tenant_id, active)
    REFERENCES public.work_email_template (id, tenant_id, active) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT work_email_template_company_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id)
);
--> statement-breakpoint
-- One active template for each company.
CREATE UNIQUE INDEX work_email_template_company_active_uq ON public.work_email_template_company (tenant_id, company_id) WHERE active;
--> statement-breakpoint
CREATE INDEX work_email_template_company_company_idx ON public.work_email_template_company (company_id, tenant_id);
--> statement-breakpoint
CREATE TABLE public.work_email_setting (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id),
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_by_user_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_email_setting_updated_by_fk FOREIGN KEY (updated_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT work_email_setting_version_check CHECK (version >= 1)
);
--> statement-breakpoint
REVOKE ALL ON public.work_email_template, public.work_email_template_company, public.work_email_setting FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.work_email_template TO ai_hr_app;
--> statement-breakpoint
-- No UPDATE: the only column that changes is `active`, and the foreign key changes it.
GRANT SELECT, INSERT, DELETE ON public.work_email_template_company TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.work_email_setting TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.work_email_template ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.work_email_template FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.work_email_template_company ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.work_email_template_company FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.work_email_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.work_email_setting FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY work_email_template_company_read ON public.work_email_template_company FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
-- The templates that name a company outside this list. Runs as the caller, under the rule above; the rules below pass the
-- caller's own companies once for a statement.
CREATE FUNCTION app.work_email_shared_templates(p_companies uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT c.template_id), '{}'::uuid[]) FROM public.work_email_template_company c
  WHERE c.tenant_id = (SELECT app.current_tenant_id()) AND c.company_id <> ALL (coalesce(p_companies, '{}'::uuid[]))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.work_email_shared_templates(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.work_email_shared_templates(uuid[]) TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY work_email_template_company_insert ON public.work_email_template_company FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
    AND template_id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[]));
--> statement-breakpoint
CREATE POLICY work_email_template_company_delete ON public.work_email_template_company FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
    AND template_id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[]));
--> statement-breakpoint
CREATE POLICY work_email_template_read ON public.work_email_template FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin()) OR (all_companies AND (SELECT app.is_admin()))
    OR id = ANY (ARRAY(SELECT c.template_id FROM public.work_email_template_company c WHERE c.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))));
--> statement-breakpoint
-- A new template names its companies in the next statement of the same transaction; until then it applies to nobody.
CREATE POLICY work_email_template_insert ON public.work_email_template FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin()))));
--> statement-breakpoint
CREATE POLICY work_email_template_update ON public.work_email_template FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin())
      AND id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[]))))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin())
      AND id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[]))));
--> statement-breakpoint
CREATE POLICY work_email_template_delete ON public.work_email_template FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
    AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin())
      AND id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[]))));
--> statement-breakpoint
CREATE POLICY work_email_setting_read ON public.work_email_setting FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY work_email_setting_insert ON public.work_email_setting FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY work_email_setting_update ON public.work_email_setting FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()));
--> statement-breakpoint
-- The person arm and the draft arm are read as two sets, each through its own index, however many addresses are asked for.
CREATE FUNCTION app.work_emails_taken(p_emails text[], p_except_person uuid, p_except_draft uuid) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_tenant uuid := app.current_tenant_id(); v_admin jsonb := app.employment_admin_maps(true) -> 'a';
BEGIN
  IF v_tenant IS NULL OR app.principal_snapshot_current() IS NOT TRUE
    OR NOT coalesce((v_admin ? 'all') OR (v_admin -> 'ids') <> '{}'::jsonb, false) THEN
    RAISE EXCEPTION 'Only an administrator who may edit work emails can check them' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_emails), 0) > 1000 THEN
    RAISE EXCEPTION 'Too many addresses to check at once' USING ERRCODE = '54000';
  END IF;
  RETURN QUERY
  WITH asked AS MATERIALIZED (SELECT DISTINCT lower(btrim(x)) AS email FROM unnest(p_emails) AS x WHERE btrim(x) <> '')
  SELECT a.email FROM asked a WHERE EXISTS (SELECT 1 FROM public.person p
    WHERE p.tenant_id = v_tenant AND p.voided_at IS NULL AND lower(btrim(p.primary_email)) = a.email AND p.id IS DISTINCT FROM p_except_person)
  UNION
  SELECT a.email FROM asked a WHERE EXISTS (SELECT 1 FROM public.employee_draft d
    WHERE d.tenant_id = v_tenant AND lower(btrim(d.data -> 'profile' ->> 'primaryEmail')) = a.email AND d.id IS DISTINCT FROM p_except_draft);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.work_emails_taken(text[], uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.work_emails_taken(text[], uuid, uuid) TO ai_hr_app;
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.person', 'person_tenant_work_email_idx',
  $d$ON public.person (tenant_id, lower(btrim(primary_email))) WHERE voided_at IS NULL$d$, true);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.employee_draft', 'employee_draft_tenant_work_email_idx',
  $d$ON public.employee_draft (tenant_id, lower(btrim(data -> 'profile' ->> 'primaryEmail')))$d$, true);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
