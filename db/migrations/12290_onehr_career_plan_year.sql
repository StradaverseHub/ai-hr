-- One career row is kept per person and follows their latest plan. A summary of a review reads that row
-- only when it belongs to the plan year of the review; otherwise it reads the words kept with that
-- year's own plan. Both functions are otherwise as 0667 and 0540 left them.
CREATE OR REPLACE FUNCTION app.assessment_idp_source(wanted_review uuid,wanted_session uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH scope AS (
 SELECT r.*,c.policy,pr.reviewer_employment_id,p.full_name,
  (wanted_session IS NULL AND app.assessment_plan_remark_writer(r.review_id)) AS mine,app.onehr_effective_reviewer(r.review_id) AS manager,
  extract(year from rc.period_end)::integer+CASE WHEN c.policy->>'kind'='year_end' THEN 1 ELSE 0 END AS plan_year
 FROM performance_onehr_review r JOIN performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
 JOIN review_cycle rc ON rc.id=r.cycle_id AND rc.tenant_id=r.tenant_id JOIN performance_review pr ON pr.id=r.review_id AND pr.tenant_id=r.tenant_id
 JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(e.person_id)
 AND CASE WHEN wanted_session IS NULL THEN app.onehr_effective_reviewer(r.review_id) OR app.onehr_moderator(r.review_id) ELSE coalesce((c.policy->'modules'->>'calibration')::boolean,true) AND EXISTS(SELECT 1 FROM performance_onehr_calibration s JOIN performance_onehr_calibration_entry ce ON ce.session_id=s.id AND ce.tenant_id=s.tenant_id WHERE s.id=wanted_session AND s.cycle_id=r.cycle_id AND s.tenant_id=r.tenant_id AND s.tier='bg' AND ce.review_id=r.review_id AND app.onehr_calibration_access(s.id)) END AND app.assessment_review_participates(r.review_id) AND coalesce((c.policy->'modules'->>'idp')::boolean,false))
 SELECT jsonb_build_object('name',r.full_name,'status',coalesce(plan.status,'none'),'mine',r.mine,'companyId',r.company_id,
  'goals',coalesce((SELECT jsonb_agg(g-ARRAY['managerComment','editedByName','editedAt'] ORDER BY ord) FROM jsonb_array_elements(plan.goals) WITH ORDINALITY a(g,ord)),'[]'::jsonb),
  'career',CASE WHEN plan.id IS NOT NULL THEN coalesce(profile.career,plan.career) ELSE NULL END,
  'bands',jsonb_build_object('aBands',r.policy->'aBands','bBands',r.policy->'bBands','lowMaxPct',r.policy->'lowMaxPct','midMaxPct',r.policy->'midMaxPct'),
  'hasFramework',jsonb_array_length(r.statements)>0,'hasKpis',coalesce((r.policy->'modules'->>'pm')::boolean,false) AND jsonb_array_length(r.kpis)>0,
  'kpis',CASE WHEN plan.id IS NOT NULL AND r.results_submitted_at IS NOT NULL AND coalesce((r.policy->'modules'->>'pm')::boolean,false) THEN coalesce((SELECT jsonb_agg(k ORDER BY ord) FROM jsonb_array_elements(r.kpis) WITH ORDINALITY a(k,ord)
   WHERE coalesce((k->>'hrOwned')::boolean,false) OR EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_array_length(coalesce(k->'approvalChain','[]'::jsonb))>0 THEN k->'approvalChain' ELSE jsonb_build_array(jsonb_build_object('employmentId',k->>'moderatorEmploymentId')) END) step
    WHERE CASE WHEN r.mine THEN (step->>'employmentId')::uuid IN (SELECT own.id FROM employment own WHERE own.tenant_id=app.current_tenant_id() AND app.is_self_person(own.person_id) AND own.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (own.terminated_on IS NULL OR own.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)) ELSE step->>'employmentId'=r.reviewer_employment_id::text END)),'[]'::jsonb) ELSE '[]'::jsonb END,
  'editableKpiIds',CASE WHEN r.mine AND plan.id IS NOT NULL THEN coalesce((SELECT jsonb_agg(k->>'id') FROM jsonb_array_elements(r.kpis) k WHERE NOT coalesce((k->>'locked')::boolean,false) AND NOT coalesce((k->>'hrOwned')::boolean,false) AND
    CASE WHEN jsonb_array_length(coalesce(k->'approvalChain','[]'::jsonb))>0 THEN (SELECT (step->>'employmentId')::uuid FROM jsonb_array_elements(k->'approvalChain') WITH ORDINALITY a(step,ord) WHERE step->>'at' IS NULL ORDER BY ord LIMIT 1) ELSE (k->>'moderatorEmploymentId')::uuid END IN (SELECT own.id FROM employment own WHERE own.tenant_id=app.current_tenant_id() AND app.is_self_person(own.person_id) AND own.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (own.terminated_on IS NULL OR own.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))),'[]'::jsonb) ELSE '[]'::jsonb END,
  'competencyStatus',r.competency_status,
  'competencies',CASE WHEN plan.id IS NOT NULL AND coalesce((r.policy->'modules'->>'tm')::boolean,false) AND (r.competency_status='reviewed' OR r.mine AND r.manager AND r.competency_status='submitted') THEN r.competencies ELSE '[]'::jsonb END,
  'competencyRemark',CASE WHEN plan.id IS NOT NULL AND coalesce((r.policy->'modules'->>'tm')::boolean,false) AND (r.competency_status='reviewed' OR r.mine AND r.manager AND r.competency_status='submitted') THEN r.competency_self_remark ELSE '' END,
  'drafts',CASE WHEN plan.id IS NOT NULL AND r.mine THEN coalesce((SELECT jsonb_agg(d.payload ORDER BY d.kind) FROM performance_assessment_draft d WHERE d.review_id=r.review_id AND d.context_id=r.review_id AND d.tenant_id=r.tenant_id AND d.actor_user_id=app.current_user_id() AND (d.kind='moderation' OR d.kind='competency_manager' AND r.manager AND r.competency_status='submitted') AND app.assessment_private_access(r.review_id,d.kind,d.context_id)),'[]'::jsonb) ELSE '[]'::jsonb END)
 FROM scope r LEFT JOIN performance_onehr_plan plan ON plan.tenant_id=r.tenant_id AND plan.employment_id=r.employment_id AND plan.plan_year=r.plan_year AND plan.status IN ('shared','closed')
 LEFT JOIN performance_assessment_career_profile profile ON profile.employment_id=r.employment_id AND profile.tenant_id=r.tenant_id AND app.onehr_plan_year(profile.review_id)=r.plan_year
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_talent_source(wanted_review uuid,wanted_session uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH authorized AS (
 SELECT r.*,c.policy,extract(year from rc.period_end)::integer+CASE WHEN c.policy->>'kind'='year_end' THEN 1 ELSE 0 END AS plan_year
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
 SELECT a.*,app.assessment_potential_source(wanted_review,wanted_session) AS pot FROM authorized a
 )
 SELECT jsonb_build_object('pm',app.assessment_insight_source(wanted_review,wanted_session),'pot',a.pot,
 'written',app.assessment_written_source(wanted_review,wanted_session,'pot'),
 'leadership',CASE WHEN coalesce((a.pot->>'valid')::boolean,false) THEN coalesce((SELECT jsonb_agg(jsonb_build_object('name',st->>'principle','description',coalesce(st->>'principleDescription',''),'future',coalesce((st->>'future')::boolean,false),
 'yes',(SELECT count(*) FROM performance_onehr_panel p WHERE p.review_id=a.review_id AND p.tenant_id=a.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL AND p.answers->>(st->>'id')='yes'),
 'total',(SELECT count(*) FROM performance_onehr_panel p WHERE p.review_id=a.review_id AND p.tenant_id=a.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL AND p.answers->>(st->>'id') IN ('yes','no'))) ORDER BY ord) FROM jsonb_array_elements(a.statements) WITH ORDINALITY q(st,ord)),'[]'::jsonb) ELSE '[]'::jsonb END,
 'plan',CASE WHEN plan.id IS NOT NULL THEN jsonb_build_object('status',plan.status,'managerRemark',plan.manager_comment,'goals',coalesce((SELECT jsonb_agg(g-ARRAY['managerComment','editedByName','editedAt'] ORDER BY ord) FROM jsonb_array_elements(plan.goals) WITH ORDINALITY q(g,ord)),'[]'::jsonb),'career',coalesce(profile.career,plan.career)) ELSE NULL END)
 FROM evidence a LEFT JOIN performance_onehr_plan plan ON plan.tenant_id=a.tenant_id AND plan.employment_id=a.employment_id AND plan.plan_year=a.plan_year AND plan.status IN ('shared','closed') AND coalesce((a.policy->'modules'->>'idp')::boolean,false)
 LEFT JOIN performance_assessment_career_profile profile ON profile.tenant_id=a.tenant_id AND profile.employment_id=a.employment_id AND app.onehr_plan_year(profile.review_id)=a.plan_year
$$;
--> statement-breakpoint
-- Stored summaries of these three kinds are a copy rebuilt on demand from the source above. Clear them
-- once, so each is rebuilt for its own year.
ALTER TABLE performance_assessment_summary NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DELETE FROM performance_assessment_summary WHERE kind IN ('idp','talent','talent_idp');
--> statement-breakpoint
ALTER TABLE performance_assessment_summary FORCE ROW LEVEL SECURITY;
