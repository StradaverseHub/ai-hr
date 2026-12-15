-- 9530 (provisional): the AI control context's company scope checks each navigation-visible employment once.
--
-- app._ai_control_context_policy_facts (4338) computes the companies whose AI policies govern the caller. Every model
-- call's admission reads it three or four times (app.ai_spend_task_issue for the turn, then
-- app.ai_spend_policy_context, app.ai_admit and app.ai_spend_record_admission), each under the tenant's exclusive
-- ai-control advisory lock. PostgreSQL keeps a plpgsql statement's plan per connection and, after five custom plans,
-- may keep one generic plan for every later caller on that connection. The planner sizes
-- unnest(app.visible_employment_ids()) from the caller who was planning: on a connection whose generic plan was built
-- for an administrator (about 1,000 visible employments on the 71-company scale fixture) the statement hashed every
-- employment of the tenant through app.can_see_employment, about 1.4 s for each later employee call and about 4.5 s
-- of lock hold per model call; DISCARD PLANS on that connection brought it back to milliseconds (throwaway branch
-- claude/ai-native-admission-probe, runs 49417853080 and 49426450107).
--
-- The one change: the check moves into the materialized set of navigation-visible employments, on that set's own id,
-- so it runs once per visible employment in every plan. The result is the same set of companies (the check is on the
-- same id the join matches); the administrator arm, the lazy evaluation behind it, the pause and switch reads, the
-- function's signature, volatility, invoker security, search_path, owner and privileges are unchanged. No table,
-- policy, grant or data change; no Access configuration lock. Applies as the restricted owner.
DO $preimage$
DECLARE observed pg_proc;
BEGIN
 SELECT * INTO observed FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app._ai_control_context_policy_facts(text,boolean,boolean)');
 IF observed.oid IS NULL OR observed.proowner<>current_user::regrole OR observed.prosecdef OR observed.provolatile<>'v'
  OR md5(observed.prosrc) IS DISTINCT FROM '45d741e359e91bceb65be88e8b2ad18e'
  OR has_function_privilege('ai_hr_app',observed.oid,'EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected AI control context company scope predecessor' USING ERRCODE='55000';END IF;
END $preimage$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app._ai_control_context_policy_facts(
 wanted_feature text, forced_pause boolean, pause_only boolean)
 RETURNS TABLE(company_ids uuid[], feature_paused boolean)
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=public,pg_temp AS $facts$
DECLARE switch_key text;switch_on jsonb;tid uuid:=app.current_tenant_id();
BEGIN
 feature_paused:=coalesce(forced_pause,false) OR EXISTS(SELECT 1 FROM public.teras_mandate_control c WHERE c.tenant_id=tid AND c.stopped);
 IF pause_only IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM ai_control_policy p WHERE p.tenant_id=tid AND p.kind='company' AND NOT p.enabled) THEN
 -- 9530: the visibility check runs inside the materialized set, once per navigation-visible employment, whatever plan
 -- this connection keeps. Checked on employment rows (4338), a generic plan built for an administrator with a large
 -- visible set applied it to every employment of the tenant on each later call.
 WITH navigation_visible AS MATERIALIZED(SELECT v.id FROM unnest(app.visible_employment_ids()) v(id) WHERE app.can_see_employment(v.id))
 SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}') INTO company_ids FROM company c WHERE c.tenant_id=tid
 AND(app.is_admin_for(c.id) OR EXISTS(SELECT 1 FROM employment e JOIN navigation_visible v ON v.id=e.id
 WHERE e.tenant_id=tid AND e.company_id=c.id));
 ELSE company_ids:='{}'::uuid[];END IF;
 -- One switch owner per feature: its setting when it has one, otherwise its `feature:` policy row.
 SELECT s.setting_key INTO switch_key FROM app.ai_feature_setting s WHERE s.feature_id=wanted_feature;
 IF switch_key IS NULL AND EXISTS(SELECT 1 FROM ai_control_policy p WHERE p.tenant_id=tid AND p.kind='feature' AND p.feature_id=wanted_feature AND NOT p.enabled) THEN feature_paused:=true;END IF;
 -- Re-read canonical switches at admission; a page/session snapshot can predate a pause.
 IF switch_key IS NOT NULL THEN
  SELECT coalesce(nullif(t.value,'null'::jsonb),d.default_value) INTO switch_on FROM setting_definition d
   LEFT JOIN tenant_setting t ON t.key=d.key AND t.tenant_id=tid AND(d.scope='tenant' OR t.source<>'customer') WHERE d.key=switch_key;
  IF switch_on IS DISTINCT FROM 'true'::jsonb THEN feature_paused:=true;END IF;
 END IF;
 RETURN NEXT;
END $facts$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_control_context_policy_facts(text,boolean,boolean) FROM PUBLIC,ai_hr_app;
