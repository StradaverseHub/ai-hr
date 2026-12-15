-- 9460 (provisional): AI payroll admission checks payroll administration once per employer company, not once per payslip.
--
-- app._ai_spend_task_source_allowed (0651, restated by 0667) decides whether the caller may spend AI budget on a native
-- source. Its payroll_hypotheses arm admits a payroll batch only when the caller payroll-administers the batch's company
-- and every payslip of the batch, through app.can_admin_payroll_employment(s.employment_id) per payslip (5129: one
-- employment lookup, then app.can_admin_payroll_for(employer)). Spend admission reads it on every model call
-- (app.ai_spend_task_issue and the admission functions of 0651 and 0687), so a batch of a few thousand payslips paid
-- that check a few thousand times per call: about 130 us each for a company-scoped administrator (access-primitive
-- sweep ADR, Phase 0 measurement).
--
-- The one change: the payslips' employers are read once into a materialized set of distinct
-- (employment missing, employer company) pairs, and app.can_admin_payroll_for runs once per pair. The answer is the
-- same: a payslip whose employment is absent from the current tenant (a missing or another tenant's employment) is
-- refused, as app.can_admin_payroll_employment returned false for it, and every other payslip is refused exactly when
-- can_admin_payroll_for(its employer) is not true. The employment read keeps the predecessor's rights: both run as this
-- function's owner, which also owns app.can_admin_payroll_employment. Every other arm, the signature, volatility,
-- SECURITY DEFINER, search_path, owner and privileges (owner only) are unchanged. No table, policy, grant or data
-- change; no Access configuration lock. Applies as the restricted owner.
DO $preimage$
DECLARE observed pg_proc;
BEGIN
 SELECT * INTO observed FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app._ai_spend_task_source_allowed(text,text,uuid,text)');
 IF observed.oid IS NULL OR observed.proowner<>current_user::regrole OR NOT observed.prosecdef OR observed.provolatile<>'s'
  OR observed.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='sql')
  OR observed.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp']
  OR md5(observed.prosrc) IS DISTINCT FROM '7e36c2419d4d9c2051a23e6d080114d2'
  OR has_function_privilege('ai_hr_app',observed.oid,'EXECUTE')
  OR EXISTS(SELECT 1 FROM aclexplode(coalesce(observed.proacl,acldefault('f',observed.proowner))) a WHERE a.grantee=0)
 THEN RAISE EXCEPTION 'Unexpected AI spend task source predecessor' USING ERRCODE='55000';END IF;
 -- The employment read moves from app.can_admin_payroll_employment into this function: both must run as one owner.
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('app.can_admin_payroll_employment(uuid)')
  AND p.proowner=observed.proowner AND p.prosecdef) THEN
  RAISE EXCEPTION 'Unexpected payroll employment check owner' USING ERRCODE='55000';END IF;
END $preimage$;
--> statement-breakpoint
-- 9460: the payroll_hypotheses arm reads the payslips' employers once and checks each employer company once.
CREATE OR REPLACE FUNCTION app._ai_spend_task_source_allowed(feature text,kind text,native_id uuid,operation text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND app.principal_snapshot_current()
 AND EXISTS(SELECT 1 FROM app_user u JOIN tenant t ON t.id=u.tenant_id WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND t.status IN('active','trial'))
 AND CASE
 WHEN feature='hr_assistant' AND kind='assistant_question' AND operation='question' THEN EXISTS(SELECT 1 FROM assistant_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.app_user_id=app.current_user_id() AND g.revoked_at IS NULL)
 WHEN feature='claims_triage' AND kind='claim_request' AND operation='triage' THEN EXISTS(SELECT 1 FROM claim_request q WHERE q.id=native_id AND q.tenant_id=app.current_tenant_id() AND q.status='pending' AND q.employment_id=ANY(app.visible_employment_ids()))
 WHEN feature='payroll_hypotheses' AND kind='payroll_batch' AND operation='hypotheses' THEN EXISTS(SELECT 1 FROM payroll_batch b WHERE b.id=native_id AND b.tenant_id=app.current_tenant_id() AND app.can_admin_payroll_for(b.company_id)
  AND NOT EXISTS(WITH employers AS MATERIALIZED(SELECT DISTINCT e.id IS NULL AS missing,e.company_id FROM payslip s
   LEFT JOIN employment e ON e.id=s.employment_id AND e.tenant_id=app.current_tenant_id() WHERE s.batch_id=b.id AND s.tenant_id=b.tenant_id)
  SELECT 1 FROM employers x WHERE x.missing OR app.can_admin_payroll_for(x.company_id) IS NOT TRUE))
 WHEN feature='performance_assistant' AND kind='performance_review_message' AND operation~'^([a-f0-9-]{36}:)?(setting|results|moderation|competency|career|evidence):[a-f0-9-]{36}$' THEN EXISTS(SELECT 1 FROM performance_onehr_review r WHERE r.review_id=native_id AND r.tenant_id=app.current_tenant_id()
  AND(app.onehr_manager(r.review_id) OR app.onehr_moderator(r.review_id) OR app.onehr_effective_reviewer(r.review_id) AND operation~'(^|:)(competency|career):' OR EXISTS(SELECT 1 FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id AND app.is_self_person(e.person_id))))
 WHEN feature='performance_assistant' AND kind='performance_feedback_message' AND operation~'^([a-f0-9-]{36}:)?feedback:[a-f0-9-]{36}$' THEN app.onehr_feedback_card(native_id) IS NOT NULL
 WHEN feature='performance_review' AND kind='performance_guide_request' AND operation='guide' THEN EXISTS(SELECT 1 FROM performance_assessment_guide_use g WHERE g.id=native_id AND g.tenant_id=app.current_tenant_id() AND g.actor_user_id=app.current_user_id() AND g.status='reserved')
 WHEN feature='readiness_reminders' AND kind='readiness_template' AND native_id=app.current_tenant_id() AND operation~'^(no_compensation|no_bank_account|no_identity|no_tax_number|no_epf_number|no_socso_number):(employee|hr)$' THEN app.is_admin()
 ELSE false END
$$;
--> statement-breakpoint
DO $postimage$
DECLARE observed pg_proc;
BEGIN
 SELECT * INTO observed FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app._ai_spend_task_source_allowed(text,text,uuid,text)');
 IF observed.proowner<>current_user::regrole OR NOT observed.prosecdef OR observed.provolatile<>'s'
  OR observed.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp']
  OR has_function_privilege('ai_hr_app',observed.oid,'EXECUTE')
  OR EXISTS(SELECT 1 FROM aclexplode(coalesce(observed.proacl,acldefault('f',observed.proowner))) a WHERE a.grantee=0)
 THEN RAISE EXCEPTION 'AI spend task source changed more than its payroll arm' USING ERRCODE='55000';END IF;
END $postimage$;
