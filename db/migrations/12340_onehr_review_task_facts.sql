-- A review reminder needs a review's stage, never its words. One function answers the scheduled dispatcher for one
-- review with the facts the notice is worked out from: who is asked, which steps are done, whether a rating exists.
-- It takes the place of the policy assessment_review_dispatch_read (0540).
-- The table's row security is not forced, so the function's owner (and app.assessment_pending_work) reads as before.
DROP POLICY assessment_review_dispatch_read ON performance_onehr_review;--> statement-breakpoint
CREATE FUNCTION app.onehr_review_task_facts(wanted_review uuid) RETURNS TABLE(cycle_id uuid,employment_id uuid,kpis jsonb,competencies_assigned boolean,competency_status text,results_submitted boolean,manager_rated boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT r.cycle_id,r.employment_id,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('hrOwned',coalesce((k->>'hrOwned')::boolean,false),'setting',k->'setting','locked',k->'locked','moderatorEmploymentId',k->'moderatorEmploymentId',
    'checkIn',k->'checkIn' IS NOT NULL AND k->'checkIn'<>'null'::jsonb,
    'approvalChain',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',step->'employmentId','at',step->'at') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'approvalChain','[]'::jsonb)) WITH ORDINALITY q(step,i)),
    'settingApprovals',(SELECT coalesce(jsonb_agg(jsonb_build_object('action',step->'action') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'settingApprovals','[]'::jsonb)) WITH ORDINALITY q(step,i))) ORDER BY n),'[]'::jsonb)
   FROM jsonb_array_elements(r.kpis) WITH ORDINALITY lines(k,n)),
  jsonb_array_length(r.competencies)>0,r.competency_status,r.results_submitted_at IS NOT NULL,r.manager_performance IS NOT NULL
 FROM performance_onehr_review r
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id()
  AND (app.assessment_dispatcher_scope() OR app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_review_task_facts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_review_task_facts(uuid) TO ai_hr_app;
