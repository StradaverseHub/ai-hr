-- 10270 — AI Centre teams: stored settings (ADR 2026-12-14 AI-native rebuild, phase 1, P1-6).
--
--   ai_team_setting   one row per team a group administrator has changed: its autonomy choice ("dial"). No row means
--                     Ask first. 'do_and_tell' is not a value here: agents may not make changes on their own yet, so
--                     allowing it needs its own migration and an owner decision.
--   ai_team_member    the people of a team and their duty there. Being a member grants nothing: every read and change
--                     still asks the person's own role.
--
-- team_key is the team's key in code (core/teams/definitions.ts); the service admits only teams that exist there, so a
-- later team needs no new table. Both are tenant-wide, as a team is.
--
-- Read: the setting by anyone in the tenant (the Teams page and the draft-run card ask it); members by an administrator
-- of some company's payroll. Names are not stored: they are read under the viewer's own row security.
-- Written by a current group administrator as themselves, never by an agent (the rule of teras_mandate_job_type_enablement,
-- 0924). Writer: core/teams/settings.ts, which appends the audit event in the same transaction.
--
-- An agent's step acts as its grantor, so row security alone would let one through: the 9520 person-only guard refuses it.
--
-- Additive: two new tables with forced row security, policies, grants and that guard's trigger. No existing object or row changes. Applies as the
-- restricted owner. Carries no deployment authority.
CREATE TABLE public.ai_team_setting (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  team_key text NOT NULL CHECK (team_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  dial text NOT NULL CHECK (dial IN ('off','suggest','ask_first')),
  changed_by_user_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, team_key),
  CONSTRAINT ai_team_setting_user_fk FOREIGN KEY (changed_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
CREATE TABLE public.ai_team_member (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  team_key text NOT NULL CHECK (team_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  app_user_id uuid NOT NULL,
  duty text NOT NULL CHECK (duty IN ('approves','exceptions')),
  added_by_user_id uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, team_key, app_user_id, duty),
  CONSTRAINT ai_team_member_user_fk FOREIGN KEY (app_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT ai_team_member_added_by_fk FOREIGN KEY (added_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
REVOKE ALL ON public.ai_team_setting, public.ai_team_member FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.ai_team_setting TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.ai_team_member TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.ai_team_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_team_member ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_team_setting FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_team_member FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_team_setting_read ON public.ai_team_setting FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY ai_team_setting_insert ON public.ai_team_setting FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())
   AND (SELECT app.principal_snapshot_current()) IS TRUE AND changed_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY ai_team_setting_update ON public.ai_team_setting FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())
   AND (SELECT app.principal_snapshot_current()) IS TRUE)
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND changed_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY ai_team_member_read ON public.ai_team_member FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND cardinality((SELECT app.payroll_admin_company_ids())) > 0);
--> statement-breakpoint
CREATE POLICY ai_team_member_insert ON public.ai_team_member FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())
   AND (SELECT app.principal_snapshot_current()) IS TRUE AND added_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY ai_team_member_delete ON public.ai_team_member FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())
   AND (SELECT app.principal_snapshot_current()) IS TRUE);
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.ai_team_setting
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.ai_team_member
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
