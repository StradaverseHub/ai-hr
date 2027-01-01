SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- The 360 card-event rule and the Talent Box evidence, stated once more after the plan stream (12280 to 12350), so a
-- database ends the same whichever stream reached it first.
--
-- 1. onehr_feedback_event_read (12130). With app.verify_audit_chain() (12350) reading the chain, the rule is the super
--    administrator of the whole tenant and nobody else. It is written here whole, so the end is the same in either order.
--    Without 12350 it is left as 12130 wrote it, and 12350 then rewrites it.
-- 2. The Audit Trail pin (app.audit_filter_pins_hold()) moves from 12350's own digest to the one with this rule, only
--    when the policies are the reviewed ones.
-- 3. app.assessment_talent_source is restated by 12230 (360 counts only once the 360 may be shown) and by 12290 (the
--    career profile of the plan's own year). Where app.onehr_plan_year (12280) is there, this writes both rules.
--
-- Applied again it changes nothing. Rollback: none needed; it restates what 12130, 12230, 12290 and 12350 say together.
DO $onehr_feedback_event_12360_rule$
BEGIN
 IF to_regprocedure('app.verify_audit_chain()') IS NULL THEN
  RAISE NOTICE '12360: the audit chain is still read as the caller; the 360 card-event rule stays as 12130 wrote it';
  RETURN;
 END IF;
 DROP POLICY IF EXISTS onehr_feedback_event_read ON public.domain_event;
 CREATE POLICY onehr_feedback_event_read ON public.domain_event AS RESTRICTIVE FOR SELECT TO ai_hr_app USING(event_type NOT IN ('onehr.feedback-submitted','onehr.feedback-declined')
  OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL)));
END;
$onehr_feedback_event_12360_rule$;
--> statement-breakpoint
DO $onehr_feedback_event_12360_pin$
DECLARE was constant text:='65134cf3d4fda301cf0087e3c5444b7a';reviewed constant text:='ea17f80c53cbf093b344cb79c4a7f8b2';found text:=app.audit_filter_policy_digest();src text;
BEGIN
 IF to_regprocedure('app.verify_audit_chain()') IS NULL THEN RETURN; END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE WARNING 'domain_event policies after 12360 (digest %) differ from the reviewed ones: the Audit Trail anchors keep serving legacy',found;
  RETURN;
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,reviewed)>0 THEN RETURN; END IF;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,reviewed));
 RAISE NOTICE '12360: Audit Trail anchors pinned to domain_event policy digest %',reviewed;
END;
$onehr_feedback_event_12360_pin$;
--> statement-breakpoint
DO $onehr_talent_source_12360$
BEGIN
 IF to_regprocedure('app.onehr_plan_year(uuid)') IS NULL THEN RETURN; END IF;
 EXECUTE $ddl$CREATE OR REPLACE FUNCTION app.assessment_talent_source(wanted_review uuid, wanted_session uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH authorized AS (
 SELECT r.*,c.policy,extract(year from rc.period_end)::integer+CASE WHEN c.policy->>'kind'='year_end' THEN 1 ELSE 0 END AS plan_year,(app.onehr_360_closed(r.review_id) OR coalesce(app.onehr_result_360_visible(r.review_id),false)) AS shown
 FROM performance_onehr_review r JOIN performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
 JOIN review_cycle rc ON rc.id=r.cycle_id AND rc.tenant_id=r.tenant_id
 JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
 JOIN performance_onehr_calibration s ON s.id=wanted_session AND s.cycle_id=r.cycle_id AND s.tenant_id=r.tenant_id
 JOIN performance_onehr_calibration_entry ce ON ce.session_id=s.id AND ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND s.tier='bg'
 AND NOT app.is_self_person(e.person_id) AND app.assessment_review_participates(r.review_id) AND app.onehr_calibration_access(s.id)
 AND coalesce((c.policy->'modules'->>'calibration')::boolean,true) AND coalesce((c.policy->'modules'->>'pm')::boolean,false)
 AND coalesce((c.policy->'modules'->>'tm')::boolean,false) AND c.policy->>'kind'<>'quarterly'
 ), evidence AS (
 SELECT a.*,app.assessment_potential_source(wanted_review,wanted_session) AS pot FROM authorized a OFFSET 0
 )
 SELECT jsonb_build_object('pm',app.assessment_insight_source(wanted_review,wanted_session),'pot',a.pot,
 'written',app.assessment_written_source(wanted_review,wanted_session,'pot'),
 'leadership',CASE WHEN coalesce((a.pot->>'valid')::boolean,false) THEN coalesce((SELECT jsonb_agg(jsonb_build_object('name',st->>'principle','description',coalesce(st->>'principleDescription',''),'future',coalesce((st->>'future')::boolean,false),
 'yes',(SELECT count(*) FROM performance_onehr_panel p WHERE p.review_id=a.review_id AND p.tenant_id=a.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL AND p.answers->>(st->>'id')='yes' AND a.shown),
 'total',(SELECT count(*) FROM performance_onehr_panel p WHERE p.review_id=a.review_id AND p.tenant_id=a.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL AND p.answers->>(st->>'id') IN ('yes','no') AND a.shown)) ORDER BY ord) FROM jsonb_array_elements(a.statements) WITH ORDINALITY q(st,ord)),'[]'::jsonb) ELSE '[]'::jsonb END,
 'plan',CASE WHEN plan.id IS NOT NULL THEN jsonb_build_object('status',plan.status,'managerRemark',plan.manager_comment,'goals',coalesce((SELECT jsonb_agg(g-ARRAY['managerComment','editedByName','editedAt'] ORDER BY ord) FROM jsonb_array_elements(plan.goals) WITH ORDINALITY q(g,ord)),'[]'::jsonb),'career',coalesce(profile.career,plan.career)) ELSE NULL END)
 FROM evidence a LEFT JOIN performance_onehr_plan plan ON plan.tenant_id=a.tenant_id AND plan.employment_id=a.employment_id AND plan.plan_year=a.plan_year AND plan.status IN ('shared','closed') AND coalesce((a.policy->'modules'->>'idp')::boolean,false)
 LEFT JOIN performance_assessment_career_profile profile ON profile.tenant_id=a.tenant_id AND profile.employment_id=a.employment_id
  AND app.onehr_plan_year(profile.review_id)=a.plan_year
$function$
$ddl$;
END;
$onehr_talent_source_12360$;
