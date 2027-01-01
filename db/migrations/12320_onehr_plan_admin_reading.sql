-- An administrator reads development plans and career answers from the first draft, inside the same scope
-- as every other assessment record: the cycle and the company they administer. Reading only: these two
-- policies are FOR SELECT, so who may write, submit or move a plan stays with the rules of 12280, and a
-- manager still reads both only once the person has shared the plan.
SET LOCAL lock_timeout='5s';--> statement-breakpoint
CREATE POLICY onehr_plan_admin_read ON performance_onehr_plan FOR SELECT TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM app.onehr_employment e WHERE e.id=performance_onehr_plan.employment_id AND e.tenant_id=performance_onehr_plan.tenant_id
  AND app.onehr_admin(e.company_id) AND EXISTS(SELECT 1 FROM performance_onehr_review r WHERE r.review_id=performance_onehr_plan.review_id AND r.tenant_id=e.tenant_id AND app.onehr_cycle_admin(r.cycle_id))));--> statement-breakpoint
CREATE POLICY onehr_career_profile_admin_read ON performance_assessment_career_profile FOR SELECT TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM app.onehr_employment e WHERE e.id=performance_assessment_career_profile.employment_id AND e.tenant_id=performance_assessment_career_profile.tenant_id
  AND app.onehr_admin(e.company_id) AND EXISTS(SELECT 1 FROM performance_onehr_review r WHERE r.review_id=performance_assessment_career_profile.review_id AND r.tenant_id=e.tenant_id AND app.onehr_cycle_admin(r.cycle_id))));
