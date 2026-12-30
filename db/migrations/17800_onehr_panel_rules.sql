-- OneHR: the two 360 panel rules the super admin sets: how many raters a panel holds, and how many people one person rates in a
-- cycle. One row for the default (cycle_id NULL) and one for each cycle with its own answer.
-- 0 is the stored answer "No maximum"; NULL means no answer here (a cycle follows the default, the default follows the code's).
--
-- The tenant-wide super admin alone writes them (app.onehr_ye_super()). Everybody else reads them through
-- app.onehr_panel_rules(), which holds numbers only.
-- app.onehr_rater_loads() counts, over the whole cycle, the panels each rater is on now. With `hold` it first locks the raters'
-- person rows, so two adds of one rater wait for each other and the second one counts the first.
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.onehr_panel_rule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid REFERENCES public.review_cycle(id),
  panel_size integer CHECK (panel_size BETWEEN 0 AND 20),
  assessor_cap integer CHECK (assessor_cap BETWEEN 0 AND 20),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.app_user(id)
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_panel_rule_default_idx ON public.onehr_panel_rule (tenant_id) WHERE cycle_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_panel_rule_cycle_idx ON public.onehr_panel_rule (tenant_id, cycle_id) WHERE cycle_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.onehr_panel_rule ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_panel_rule FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_panel_rule TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_panel_rule_super ON public.onehr_panel_rule
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint

-- A cycle set up before this table holds its panel size in its policy, where 5 is what the code filled in. Any other number there
-- was chosen for that cycle, so it stays that cycle's own until a row here answers for it. Its rater cap reads the same way (4).
CREATE FUNCTION app.onehr_panel_rules(wanted_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'defaultSize', d.panel_size, 'defaultCap', d.assessor_cap,
    'cycleSize', CASE WHEN c.id IS NOT NULL THEN c.panel_size ELSE (
      SELECT CASE WHEN o.policy -> 'panelTarget' = 'null'::jsonb THEN 0 ELSE NULLIF((o.policy ->> 'panelTarget')::integer, 5) END FROM public.performance_onehr_cycle o
      WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle) END,
    'cycleCap', CASE WHEN c.id IS NOT NULL THEN c.assessor_cap ELSE (
      SELECT CASE WHEN o.policy -> 'raterCap' = 'null'::jsonb THEN 0 ELSE NULLIF((o.policy ->> 'raterCap')::integer, 4) END
      FROM public.performance_onehr_cycle o
      WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle) END)
  FROM (SELECT 1) one
  LEFT JOIN public.onehr_panel_rule d ON d.tenant_id = app.current_tenant_id() AND d.cycle_id IS NULL
  LEFT JOIN public.onehr_panel_rule c ON c.tenant_id = app.current_tenant_id() AND c.cycle_id = wanted_cycle
  WHERE app.current_user_id() IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_panel_rules(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_panel_rules(uuid) TO ai_hr_app;--> statement-breakpoint

-- For an administrator of the cycle, or the manager choosing the panel of wanted_review. on_panel: that person is already on
-- wanted_review's panel, so putting them there again adds nobody. Any relationship and any state counts; archived rows do not.
CREATE FUNCTION app.onehr_rater_loads(wanted_cycle uuid, wanted_review uuid, wanted_raters uuid[], hold boolean)
RETURNS TABLE (rater_employment_id uuid, rates integer, on_panel boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (app.onehr_cycle_admin(wanted_cycle) OR (wanted_review IS NOT NULL AND app.onehr_manager(wanted_review)
      AND EXISTS (SELECT 1 FROM public.performance_onehr_review r
        WHERE r.review_id = wanted_review AND r.cycle_id = wanted_cycle AND r.tenant_id = app.current_tenant_id()))) THEN
    RAISE EXCEPTION 'Rater counts are not available' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF hold THEN
    PERFORM 1 FROM public.person h WHERE h.tenant_id = app.current_tenant_id() AND h.id IN (
      SELECT e.person_id FROM public.employment e WHERE e.tenant_id = app.current_tenant_id() AND e.id = ANY (wanted_raters))
    ORDER BY h.id FOR NO KEY UPDATE;
  END IF;
  -- A new statement, so it sees what the last holder of these locks committed.
  RETURN QUERY
    WITH asked AS (
      SELECT e.id, e.person_id FROM public.employment e WHERE e.tenant_id = app.current_tenant_id() AND e.id = ANY (wanted_raters)
    ), active AS (
      SELECT pe.person_id, count(*)::integer AS n, bool_or(p.review_id = wanted_review) AS here
      FROM public.performance_onehr_panel p
      JOIN public.performance_onehr_review r ON r.review_id = p.review_id AND r.tenant_id = p.tenant_id
      JOIN public.employment pe ON pe.id = p.peer_employment_id AND pe.tenant_id = p.tenant_id
      WHERE p.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND p.archived_at IS NULL
        AND pe.person_id IN (SELECT a.person_id FROM asked a)
      GROUP BY pe.person_id
    )
    SELECT a.id, COALESCE(t.n, 0), COALESCE(t.here, false) FROM asked a LEFT JOIN active t ON t.person_id = a.person_id;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_rater_loads(uuid, uuid, uuid[], boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_rater_loads(uuid, uuid, uuid[], boolean) TO ai_hr_app;
