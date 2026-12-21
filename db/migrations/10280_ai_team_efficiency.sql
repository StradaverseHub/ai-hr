-- 10280 — AI Centre teams: the team efficiency page (ADR 2026-12-14 AI-native rebuild, phase 1, P1-7).
--
--   ai.workforce_insights   a new tenant-wide permission, "Workforce insights". Only its holders open a team's efficiency
--                           page or change its standard times. Initial holders: the System Administrator groups, as 2107
--                           did for probation.module. No other role holds it until an administrator grants it. As in
--                           10150, no configuration revision moves: the grants add a permission nobody could hold before.
--   ai_team_standard_time   the minutes a person takes for one item of a kind of work, set by a holder. The page shows
--                           people's time as these minutes times the items, labelled as an estimate: nobody's own
--                           working time is recorded anywhere (owner, 21 December 2026: "Standard time").
--   app.ai_team_efficiency  the counts for one team over a time range, read from records the loops, the change reviews
--                           and payroll already keep. Tenant-wide totals per kind of work only: it returns no person, no
--                           company and no employee.
--
-- The reader is SECURITY DEFINER because app.ai_change_review has no grant for ai_hr_app (9510). It refuses anyone who
-- does not hold the permission now, and an agent's step, before it reads. Each count is one aggregate over an index on
-- (tenant, loop or kind, time); nothing is read once per company or per row.
--
-- Additive: one permission row and its initial grants, one new table with forced row security, policies, grants and the
-- 9520 person-only guard, one function. No existing table, policy or function changes. Applies as the restricted owner.
-- Carries no deployment authority.
DO $workforce_insights_predecessor$
BEGIN
 IF EXISTS(SELECT 1 FROM public.access_capability c WHERE c.id='ai.workforce_insights') THEN
  RAISE EXCEPTION 'ai.workforce_insights already registered' USING ERRCODE='55000';
 END IF;
END;
$workforce_insights_predecessor$;
--> statement-breakpoint
INSERT INTO public.access_capability(id,scope,supported,bindings) VALUES
 ('ai.workforce_insights','tenant',true,
 '[{"owner":"app.ai_team_efficiency","operation":"read"},{"owner":"public.ai_team_standard_time","operation":"configure"},{"owner":"app/control-tower/teams/efficiency/page.tsx","operation":"page"}]');
--> statement-breakpoint
DO $workforce_insights_holders$
DECLARE t uuid;
BEGIN
 FOR t IN SELECT tenant_id FROM public.access_configuration ORDER BY tenant_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||t::text,0));
  INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
   SELECT t,g.id,'ai.workforce_insights' FROM public.access_group g WHERE g.tenant_id=t AND g.system_administrator AND g.retired_at IS NULL;
 END LOOP;
END $workforce_insights_holders$;
--> statement-breakpoint
CREATE TABLE public.ai_team_standard_time (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  team_key text NOT NULL CHECK (team_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  work_kind text NOT NULL CHECK (work_kind ~ '^[a-z][a-z0-9_]{1,59}$'),
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 480),
  changed_by_user_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, team_key, work_kind),
  CONSTRAINT ai_team_standard_time_user_fk FOREIGN KEY (changed_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
REVOKE ALL ON public.ai_team_standard_time FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_team_standard_time TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.ai_team_standard_time ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_team_standard_time FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_team_standard_time_read ON public.ai_team_standard_time FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.access_capability_allowed('ai.workforce_insights',NULL)) IS TRUE);
--> statement-breakpoint
CREATE POLICY ai_team_standard_time_insert ON public.ai_team_standard_time FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
   AND (SELECT app.access_capability_allowed('ai.workforce_insights',NULL)) IS TRUE AND (SELECT app.principal_snapshot_current()) IS TRUE
   AND changed_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY ai_team_standard_time_update ON public.ai_team_standard_time FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
   AND (SELECT app.access_capability_allowed('ai.workforce_insights',NULL)) IS TRUE AND (SELECT app.principal_snapshot_current()) IS TRUE)
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND changed_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY ai_team_standard_time_delete ON public.ai_team_standard_time FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL
   AND (SELECT app.access_capability_allowed('ai.workforce_insights',NULL)) IS TRUE AND (SELECT app.principal_snapshot_current()) IS TRUE);
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.ai_team_standard_time
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
-- One row per kind of work: what agents did (items, measured seconds where a run records its start and end, items a
-- person later undid or changed) and what people did (items, items kept as an agent prepared them, items changed).
-- A count the records cannot give is NULL, never 0.
CREATE FUNCTION app.ai_team_efficiency(p_team text,p_from timestamptz,p_to timestamptz)
 RETURNS TABLE(work_kind text,agent_items bigint,agent_seconds numeric,agent_undone bigint,agent_changed bigint,
  person_items bigint,person_kept bigint,person_changed bigint)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid := app.current_tenant_id();
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR app.current_agent_principal() IS NOT NULL
  OR app.access_capability_allowed('ai.workforce_insights',NULL) IS NOT TRUE THEN
  RAISE EXCEPTION 'workforce insights refused' USING ERRCODE='42501';
 END IF;
 IF p_team IS DISTINCT FROM 'payroll' OR p_from IS NULL OR p_to IS NULL OR p_to<=p_from OR p_to-p_from>interval '370 days' THEN
  RAISE EXCEPTION 'workforce insights: invalid range' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
 WITH runs AS (
  SELECT r.worker_id,count(*) AS n,sum(extract(epoch FROM r.finished_at-r.started_at)) FILTER (WHERE r.finished_at>=r.started_at) AS seconds
  FROM public.teras_loop_run r
  WHERE r.tenant_id=t AND r.worker_id IN ('loop_payroll_inputs','loop_salary_payroll','loop_payroll_audit') AND r.status='ran'
   AND r.started_at>=p_from AND r.started_at<p_to
  GROUP BY r.worker_id
 ), cases AS (
  SELECT c.worker_id,count(*) AS n,count(*) FILTER (WHERE c.resolution='as_prepared') AS kept,count(*) FILTER (WHERE c.resolution='changed') AS changed
  FROM public.teras_loop_case c
  WHERE c.tenant_id=t AND c.worker_id IN ('loop_payroll_inputs','loop_salary_payroll','loop_missed_clock_outs') AND c.state='closed'
   AND c.close_reason='done' AND c.closed_at>=p_from AND c.closed_at<p_to
  GROUP BY c.worker_id
 ), actions AS (
  SELECT count(*) AS n,count(u.action_id) AS undone,count(*) FILTER (WHERE a.people_changed_at IS NOT NULL) AS changed
  FROM public.teras_loop_action a LEFT JOIN public.teras_loop_action_undo u ON u.action_id=a.id
  WHERE a.tenant_id=t AND a.worker_id='loop_missed_clock_outs' AND a.state='applied' AND a.applied_at>=p_from AND a.applied_at<p_to
 ), reviews AS (
  SELECT count(*) FILTER (WHERE v.state='committed') AS done,count(*) FILTER (WHERE v.state='declined') AS declined
  FROM app.ai_change_review v
  WHERE v.tenant_id=t AND v.contract='payroll.start_run' AND v.created_at>=p_from AND v.created_at<p_to
 ), closes AS (
  SELECT count(*) AS n FROM public.payroll_batch b WHERE b.tenant_id=t AND b.closed_at>=p_from AND b.closed_at<p_to
 )
 SELECT k.kind,k.agent_items,k.agent_seconds,k.agent_undone,k.agent_changed,k.person_items,k.person_kept,k.person_changed
 FROM (
  SELECT 'pre_salary_checks'::text AS kind,coalesce((SELECT n FROM runs WHERE worker_id='loop_payroll_inputs'),0) AS agent_items,
   coalesce((SELECT seconds FROM runs WHERE worker_id='loop_payroll_inputs'),0) AS agent_seconds,NULL::bigint AS agent_undone,NULL::bigint AS agent_changed,
   NULL::bigint AS person_items,NULL::bigint AS person_kept,NULL::bigint AS person_changed
  UNION ALL SELECT 'pre_salary_follow_up',NULL,NULL,NULL,NULL,coalesce((SELECT n FROM cases WHERE worker_id='loop_payroll_inputs'),0),
   coalesce((SELECT kept FROM cases WHERE worker_id='loop_payroll_inputs'),0),coalesce((SELECT changed FROM cases WHERE worker_id='loop_payroll_inputs'),0)
  UNION ALL SELECT 'clock_out_fixes',(SELECT n FROM actions),NULL,(SELECT undone FROM actions),(SELECT changed FROM actions),
   coalesce((SELECT n FROM cases WHERE worker_id='loop_missed_clock_outs'),0),coalesce((SELECT kept FROM cases WHERE worker_id='loop_missed_clock_outs'),0),
   coalesce((SELECT changed FROM cases WHERE worker_id='loop_missed_clock_outs'),0)
  UNION ALL SELECT 'draft_runs',(SELECT done FROM reviews),NULL,NULL,(SELECT declined FROM reviews),NULL,NULL,NULL
  UNION ALL SELECT 'salary_checks',coalesce((SELECT n FROM runs WHERE worker_id='loop_salary_payroll'),0),
   coalesce((SELECT seconds FROM runs WHERE worker_id='loop_salary_payroll'),0),NULL,NULL,NULL,NULL,NULL
  UNION ALL SELECT 'salary_follow_up',NULL,NULL,NULL,NULL,coalesce((SELECT n FROM cases WHERE worker_id='loop_salary_payroll'),0),
   coalesce((SELECT kept FROM cases WHERE worker_id='loop_salary_payroll'),0),coalesce((SELECT changed FROM cases WHERE worker_id='loop_salary_payroll'),0)
  UNION ALL SELECT 'payroll_close',NULL,NULL,NULL,NULL,(SELECT n FROM closes),NULL,NULL
  UNION ALL SELECT 'audit_checks',coalesce((SELECT n FROM runs WHERE worker_id='loop_payroll_audit'),0),
   coalesce((SELECT seconds FROM runs WHERE worker_id='loop_payroll_audit'),0),NULL,NULL,NULL,NULL,NULL
 ) k;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_team_efficiency(text,timestamptz,timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_team_efficiency(text,timestamptz,timestamptz) TO ai_hr_app;
