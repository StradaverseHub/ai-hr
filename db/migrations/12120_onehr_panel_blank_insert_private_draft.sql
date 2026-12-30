-- 360 panel, two access rules (follows 12110 and 0529; both stay as applied).
--
-- 1. A panel row starts blank, whoever inserts it: it holds nothing but who it is for. The people who may insert are
--    unchanged (0529), and so is the one insert in the application (assignOnehrPanelTx).
-- 2. A card is private to its rater until it is submitted. The super administrator reads submitted cards only, and only
--    the rater updates a row directly. Archive, restore, relationship and reset stay with app.onehr_admin_panel_member
--    and app.onehr_manager_panel_member, which never take or return an answer.
-- 3. Only a super administrator of the review's companies reads when a card was archived or reset, and the reason typed
--    with it. Every other administrator and the line manager read whether, not when (as 12110 does for submitted_at).
--
-- Read cost (ADR 0181): the read and update rules ask who the person is, and what a super administrator holds, once a
-- statement; app.onehr_feedback_card is asked only of rows where the person is the rater, which it requires anyway. test/onehr-panel-policy-timing.test.ts times them at staging scale.
-- Rollback: restore the 12110 text of the two policies and two functions, the 0529 text of the insert policy and
-- the 0540 text of app.onehr_feedback_card.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER POLICY onehr_panel_insert ON performance_onehr_panel WITH CHECK(tenant_id=app.current_tenant_id() AND answers IS NULL AND remark='' AND principle_comments='{}'::jsonb AND submitted_at IS NULL AND archived_at IS NULL AND reset_at IS NULL AND archive_reason IS NULL AND (app.onehr_manager(review_id) OR app.onehr_cycle_admin((SELECT cycle_id FROM performance_review WHERE id=review_id))));
--> statement-breakpoint
-- The reviews whose submitted cards the super administrator of their companies reads; nothing for anyone else. Asked once a statement.
CREATE FUNCTION app.onehr_super_panel_reviews()
RETURNS TABLE(review_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH supers AS MATERIALIZED (SELECT app.onehr_super_company_ids() AS ids)
 SELECT r.review_id FROM app.onehr_panel_admin_reviews(NULL) r
 JOIN public.performance_onehr_review o ON o.review_id=r.review_id AND o.tenant_id=app.current_tenant_id()
 JOIN public.employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id
 WHERE (SELECT cardinality(ids) FROM supers)>0
  AND o.company_id=ANY((SELECT ids FROM supers)::uuid[]) AND e.company_id=ANY((SELECT ids FROM supers)::uuid[])
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_super_panel_reviews() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_super_panel_reviews() TO ai_hr_app;
--> statement-breakpoint
-- True only for an unblocked super administrator of the whole tenant, who administers every review in it, so the read
-- rule need not list them. A super administrator of named companies gets false and the list above.
CREATE FUNCTION app.onehr_super_panel_all()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL) AND coalesce(app.onehr_admin_nonpartner(NULL),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_super_panel_all() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_super_panel_all() TO ai_hr_app;
--> statement-breakpoint
-- Restates app.onehr_feedback_card (latest: 0540); one call differs. app.assessment_review_participates is
-- app.assessment_review_eligible plus 'and the caller may see it', and a rater whose own open card this is always may:
-- that is one of its arms, on the very conditions the WHERE below already sets. So the answer is the same, without
-- working out the caller's administrator, manager and moderator reach for every card.
CREATE OR REPLACE FUNCTION app.onehr_feedback_card(wanted_request uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('requestId',f.id,'reviewId',r.review_id,'cycleId',r.cycle_id,'guidedReview',coalesce((cfg.policy->'modules'->>'review')::boolean,true),'closed',cyc.status='closed','subject',f.subject_name,'statements',r.statements,'answers',a.answers,'remark',a.remark,'comments',app.assessment_principle_comments(r.statements,a.principle_comments),'resetAt',a.reset_at,'submitted',a.submitted_at IS NOT NULL,'frozen',EXISTS(SELECT 1 FROM performance_onehr_result x WHERE x.review_id=r.review_id))
 FROM performance_onehr_panel a JOIN peer_feedback_request f ON f.id=a.request_id AND f.tenant_id=a.tenant_id JOIN performance_onehr_review r ON r.review_id=a.review_id AND r.tenant_id=a.tenant_id JOIN performance_onehr_cycle cfg ON cfg.cycle_id=r.cycle_id AND cfg.tenant_id=r.tenant_id JOIN review_cycle cyc ON cyc.id=r.cycle_id AND cyc.tenant_id=r.tenant_id JOIN employment e ON e.id=a.peer_employment_id AND e.tenant_id=a.tenant_id JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=e.tenant_id
 WHERE f.id=wanted_request AND a.tenant_id=app.current_tenant_id() AND u.id=app.current_user_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AND a.archived_at IS NULL AND (cfg.policy->'modules'->>'tm')::boolean=true AND app.assessment_review_eligible(r.review_id)
$$;
--> statement-breakpoint
ALTER POLICY onehr_panel_read ON performance_onehr_panel USING(tenant_id=app.current_tenant_id() AND NOT (subject_employment_id=ANY((SELECT app.onehr_own_employment_ids())::uuid[])) AND ((submitted_at IS NOT NULL AND ((SELECT app.onehr_super_panel_all()) OR review_id IN (SELECT s.review_id FROM app.onehr_super_panel_reviews() s))) OR (peer_employment_id=ANY((SELECT app.onehr_own_employment_ids())::uuid[]) AND app.onehr_feedback_card(request_id) IS NOT NULL)));
--> statement-breakpoint
ALTER POLICY onehr_panel_update ON performance_onehr_panel USING(tenant_id=app.current_tenant_id() AND NOT (subject_employment_id=ANY((SELECT app.onehr_own_employment_ids())::uuid[])) AND peer_employment_id=ANY((SELECT app.onehr_own_employment_ids())::uuid[]) AND app.onehr_feedback_card(request_id) IS NOT NULL) WITH CHECK(tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM employment e JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=e.tenant_id WHERE e.id=peer_employment_id AND u.id=app.current_user_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_panel_members(wanted_reviews uuid[] DEFAULT NULL,wanted_cycle uuid DEFAULT NULL)
RETURNS TABLE(request_id uuid,tenant_id uuid,review_id uuid,subject_employment_id uuid,peer_employment_id uuid,relationship text,submitted_at timestamptz,archived_at timestamptz,reset_at timestamptz,archive_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH supers AS MATERIALIZED (SELECT app.onehr_super_company_ids() AS ids)
 SELECT a.request_id,a.tenant_id,a.review_id,a.subject_employment_id,a.peer_employment_id,a.relationship,
  CASE WHEN who.super THEN a.submitted_at WHEN a.submitted_at IS NOT NULL THEN to_timestamp(0) END,
  CASE WHEN who.super THEN a.archived_at WHEN a.archived_at IS NOT NULL THEN to_timestamp(0) END,
  CASE WHEN who.super THEN a.reset_at WHEN a.reset_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN who.super THEN a.archive_reason END
 FROM public.performance_onehr_panel a
 JOIN app.onehr_panel_admin_reviews(wanted_reviews,wanted_cycle) r ON r.review_id=a.review_id
 LEFT JOIN public.performance_onehr_review o ON o.review_id=a.review_id AND o.tenant_id=a.tenant_id
 LEFT JOIN public.employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id
 CROSS JOIN LATERAL (SELECT coalesce(o.company_id=ANY((SELECT ids FROM supers)::uuid[]) AND e.company_id=ANY((SELECT ids FROM supers)::uuid[]),false) AS super) who
 WHERE a.tenant_id=app.current_tenant_id()
$$;
--> statement-breakpoint
-- The line manager also learns only whether a rater submitted, was archived or was reset, never when.
CREATE OR REPLACE FUNCTION app.onehr_manager_panel(wanted_review uuid)
RETURNS TABLE(request_id uuid,peer_employment_id uuid,relationship text,submitted_at timestamptz,archived_at timestamptz,reset_at timestamptz,archive_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.request_id,a.peer_employment_id,a.relationship,CASE WHEN a.submitted_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN a.archived_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN a.reset_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN a.archived_at IS NULL THEN a.archive_reason END
 FROM public.performance_onehr_panel a WHERE a.review_id=wanted_review AND a.tenant_id=app.current_tenant_id() AND app.onehr_manager(a.review_id)
  AND NOT EXISTS(SELECT 1 FROM public.employment sub WHERE sub.id=a.subject_employment_id AND sub.tenant_id=a.tenant_id AND app.is_self_person(sub.person_id))
$$;
