-- 11045 — Year-End KPI approvals: the AI agent guard every decision table carries.
--
-- onehr_ye_kpi_approval (11020) records who confirmed or adjusted a KPI rating, so it is a decision table, and it was made without the guard
-- 9520 puts on every decision table: never written by an AI agent's acting step. The application only reads this table today, so the guard
-- stops nothing now; it is here so that whatever writes an approval later is refused to an agent from its first day.
--
-- Additive: one trigger on a table 11020 made; no row and no other object changes. Applies as the restricted owner. Carries no deployment
-- authority.

CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.onehr_ye_kpi_approval
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
