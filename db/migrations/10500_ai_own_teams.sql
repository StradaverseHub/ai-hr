-- 10500 — AI Centre: a customer's own teams (ADR 2026-12-14 AI-native rebuild, phase 4, P4-3).
--
--   ai_own_team   one row per team a group administrator built from the loops AI Centre already has: its name, its job,
--                 the loops it is made of, its people and their duty, and its autonomy choice. Archived, never deleted.
--
-- loops holds '<team>.<loop>' keys of the loops in code (core/teams/definitions.ts); the service admits only keys that
-- exist there, so a later loop needs no migration. A team has no stage, tool, contract, agent or grant of its own.
-- members holds [{"appUserId": ..., "duty": "approves" | "exceptions"}], at most 20; the service checks each against
-- the tenant's current logins. Being on a team grants nothing: every read and change still asks the person's own role.
-- Names are not stored: they are read under the viewer's own row security.
--
-- Read: a group administrator reads every team of the tenant; anyone else only the teams they are on.
-- Written by a current group administrator as themselves, never by an agent (the rule of ai_team_setting, 10270).
-- Writer: core/teams/own-teams.ts, which holds the Access configuration lock, rechecks the authority in the database,
-- refuses a 21st team and appends the audit event in the same transaction. Off by default: the server setting
-- AIHR_OWN_TEAMS_COMPANIES lists the companies it is shown for.
--
-- An agent's step acts as its grantor, so row security alone would let one through: the 9520 person-only guard refuses it.
--
-- Additive: one new table with forced row security, policies, grants, one partial unique index and that guard's trigger.
-- No existing object or row changes. Applies as the restricted owner. Carries no deployment authority.
CREATE TABLE public.ai_own_team (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80 AND name = btrim(name)),
  job text NOT NULL CHECK (char_length(job) BETWEEN 1 AND 200 AND job = btrim(job)),
  loops text[] NOT NULL CHECK (cardinality(loops) BETWEEN 1 AND 20 AND array_position(loops, NULL) IS NULL),
  members jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(members) = 'array' AND jsonb_array_length(members) <= 20
    AND NOT jsonb_path_exists(members, '$[*] ? (@.type() != "object" || !(@.duty == "approves" || @.duty == "exceptions")
      || @.appUserId.type() != "string" || !(@.appUserId like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"))')),
  dial text NOT NULL DEFAULT 'ask_first' CHECK (dial IN ('off','suggest','ask_first')),
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  changed_by_user_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  archived_by_user_id uuid,
  archived_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT ai_own_team_archived_check CHECK ((archived_at IS NULL) = (archived_by_user_id IS NULL)),
  CONSTRAINT ai_own_team_created_by_fk FOREIGN KEY (created_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT ai_own_team_changed_by_fk FOREIGN KEY (changed_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT ai_own_team_archived_by_fk FOREIGN KEY (archived_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX ai_own_team_active_name ON public.ai_own_team (tenant_id, lower(name)) WHERE archived_at IS NULL;
--> statement-breakpoint
REVOKE ALL ON public.ai_own_team FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.ai_own_team TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.ai_own_team ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_own_team FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_own_team_read ON public.ai_own_team FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin())
   OR members @> (SELECT jsonb_build_array(jsonb_build_object('appUserId', app.current_user_id()::text)))));
--> statement-breakpoint
CREATE POLICY ai_own_team_insert ON public.ai_own_team FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())
   AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by_user_id = (SELECT app.current_user_id())
   AND changed_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY ai_own_team_update ON public.ai_own_team FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())
   AND (SELECT app.principal_snapshot_current()) IS TRUE)
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND changed_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.ai_own_team
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
