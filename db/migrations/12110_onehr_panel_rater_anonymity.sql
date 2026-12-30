-- 360 rater anonymity: who rated, beside what they wrote, answered or scored, is the super admin's alone.
--
-- The admin arm of both panel policies asks for the super_admin grant; every other admin goes through the definer
-- functions below:
--   app.onehr_panel_members      who is on a panel and whether they submitted: no content, and no real time
--                                (submitted_at is the epoch for anyone who is not a super admin)
--   app.onehr_super_company_ids  the companies the caller is super administrator of
--   app.onehr_admin_panel_lock / app.onehr_admin_panel_member   the admin's membership writes
-- The rater's own arm (app.onehr_feedback_card) and the own-subject exclusion are unchanged.

-- The signed-in person's own employments. A policy asks it once a statement, so no row repeats the question.
CREATE FUNCTION app.onehr_own_employment_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(e.id),'{}'::uuid[]) FROM public.employment e JOIN public.app_user u ON u.person_id=e.person_id AND u.tenant_id=e.tenant_id
 WHERE u.id=app.current_user_id() AND e.tenant_id=app.current_tenant_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_own_employment_ids() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_own_employment_ids() TO ai_hr_app;
--> statement-breakpoint
-- The companies the caller is super administrator of: all of them for a tenant-wide grant, else the granted company and
-- those below it. Worked out once per statement.
CREATE FUNCTION app.onehr_super_company_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(c.id),'{}'::uuid[]) FROM public.company c WHERE c.tenant_id=app.current_tenant_id()
  AND EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND (g.company_id IS NULL OR g.company_id=c.id OR app.is_company_descendant(c.id,g.company_id)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_super_company_ids() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The reviews whose panel the current user may administer. It mirrors what the panel policy required before:
-- cycle admin of the review's cycle, the review itself visible, and never the viewer's own review.
-- "Visible" is one of three, each worked out once for the statement and never per review (ADR 0181): the subject is in a
-- company the user administers for people or performance (app.employment_admin_maps, 7760: "a" and "r"), or is related to
-- the user (app.access_visible_employment_ids, 7240), or the user is the performance partner of both companies.
CREATE FUNCTION app.onehr_panel_admin_reviews(wanted_reviews uuid[],wanted_cycle uuid DEFAULT NULL)
RETURNS TABLE(review_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH reviews AS MATERIALIZED (
  -- One of the three runs, by what was asked: every review, the listed ones, or one cycle's.
  SELECT r.id,r.cycle_id,r.employment_id FROM public.performance_review r
  WHERE wanted_reviews IS NULL AND wanted_cycle IS NULL AND r.tenant_id=app.current_tenant_id()
  UNION ALL
  SELECT r.id,r.cycle_id,r.employment_id FROM public.performance_review r
  WHERE wanted_reviews IS NOT NULL AND r.id=ANY(wanted_reviews) AND r.tenant_id=app.current_tenant_id()
   AND (wanted_cycle IS NULL OR (r.cycle_id=wanted_cycle AND EXISTS(SELECT 1 FROM public.performance_onehr_review o WHERE o.review_id=r.id AND o.cycle_id=wanted_cycle AND o.tenant_id=r.tenant_id)))
  UNION ALL
  SELECT r.id,r.cycle_id,r.employment_id FROM public.performance_review r JOIN public.performance_onehr_review o ON o.review_id=r.id AND o.cycle_id=r.cycle_id AND o.tenant_id=r.tenant_id
  WHERE wanted_reviews IS NULL AND wanted_cycle IS NOT NULL AND r.cycle_id=wanted_cycle AND r.tenant_id=app.current_tenant_id()
 ), asked_cycles AS MATERIALIZED (
  -- Its own step: otherwise the planner asks the cycle question once per review, not once per cycle.
  SELECT DISTINCT cycle_id FROM reviews
 ), cycles AS MATERIALIZED (
  SELECT c.cycle_id FROM asked_cycles c WHERE app.onehr_cycle_admin(c.cycle_id)
 ), administered AS MATERIALIZED (
  SELECT m.maps->'a' AS people,m.maps->'r' AS performance
  FROM (SELECT app.employment_admin_maps(true) AS maps WHERE EXISTS(SELECT 1 FROM cycles)) m
 )
 SELECT r.id FROM reviews r JOIN cycles c ON c.cycle_id=r.cycle_id
 JOIN public.employment e ON e.id=r.employment_id AND e.tenant_id=app.current_tenant_id()
 CROSS JOIN administered m
 WHERE NOT (e.id=ANY((SELECT app.onehr_own_employment_ids())::uuid[]))
  AND (coalesce(m.people ? 'all' OR (m.people->'ids') ? e.company_id::text,false)
   OR coalesce(m.performance ? 'all' OR (m.performance->'ids') ? e.company_id::text,false)
   OR e.id=ANY((SELECT app.access_visible_employment_ids())::uuid[])
   OR (e.company_id=ANY((SELECT app.onehr_partner_company_ids())::uuid[]) AND EXISTS(SELECT 1 FROM public.performance_onehr_review o
     WHERE o.review_id=r.id AND o.employment_id=r.employment_id AND o.tenant_id=app.current_tenant_id()
      AND o.company_id=ANY((SELECT app.onehr_partner_company_ids())::uuid[]))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_panel_admin_reviews(uuid[],uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
ALTER POLICY onehr_panel_read ON performance_onehr_panel USING(tenant_id=app.current_tenant_id() AND NOT EXISTS(SELECT 1 FROM employment sub WHERE sub.id=subject_employment_id AND app.is_self_person(sub.person_id)) AND ((EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin') AND app.onehr_cycle_admin((SELECT cycle_id FROM performance_review WHERE id=review_id))) OR app.onehr_feedback_card(request_id) IS NOT NULL));
--> statement-breakpoint
ALTER POLICY onehr_panel_update ON performance_onehr_panel USING(tenant_id=app.current_tenant_id() AND NOT EXISTS(SELECT 1 FROM employment sub WHERE sub.id=subject_employment_id AND app.is_self_person(sub.person_id)) AND ((EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin') AND app.onehr_cycle_admin((SELECT cycle_id FROM performance_review WHERE id=review_id))) OR app.onehr_feedback_card(request_id) IS NOT NULL)) WITH CHECK(tenant_id=app.current_tenant_id() AND ((EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin') AND app.onehr_cycle_admin((SELECT cycle_id FROM performance_review WHERE id=review_id))) OR EXISTS(SELECT 1 FROM employment e JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=e.tenant_id WHERE e.id=peer_employment_id AND u.id=app.current_user_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))));
--> statement-breakpoint
CREATE FUNCTION app.onehr_panel_members(wanted_reviews uuid[] DEFAULT NULL,wanted_cycle uuid DEFAULT NULL)
RETURNS TABLE(request_id uuid,tenant_id uuid,review_id uuid,subject_employment_id uuid,peer_employment_id uuid,relationship text,submitted_at timestamptz,archived_at timestamptz,reset_at timestamptz,archive_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.request_id,a.tenant_id,a.review_id,a.subject_employment_id,a.peer_employment_id,a.relationship,
  CASE WHEN who.super THEN a.submitted_at WHEN a.submitted_at IS NOT NULL THEN to_timestamp(0) END,
  a.archived_at,a.reset_at,a.archive_reason
 FROM public.performance_onehr_panel a
 JOIN app.onehr_panel_admin_reviews(wanted_reviews,wanted_cycle) r ON r.review_id=a.review_id
 CROSS JOIN (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin') AS super) who
 WHERE a.tenant_id=app.current_tenant_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_panel_members(uuid[],uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_panel_members(uuid[],uuid) TO ai_hr_app;
--> statement-breakpoint
-- A raw SELECT ... FOR UPDATE would need the row under the UPDATE policy, so the admin locks through here.
CREATE FUNCTION app.onehr_admin_panel_lock(wanted_request uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.performance_onehr_panel a
  WHERE a.request_id=wanted_request AND a.tenant_id=app.current_tenant_id()
   AND EXISTS(SELECT 1 FROM app.onehr_panel_admin_reviews(ARRAY[a.review_id]))
  FOR UPDATE;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_panel_lock(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_admin_panel_lock(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The cycle admin's only panel writes. None of them reads or sets an answer, remark or comment.
CREATE FUNCTION app.onehr_admin_panel_member(wanted_request uuid,wanted_change text,wanted_relationship text DEFAULT NULL,wanted_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target uuid;
BEGIN
 IF wanted_change IS NULL OR wanted_change NOT IN ('relationship','assign','archive','restore','reset') THEN
  RAISE EXCEPTION 'Unknown panel change' USING ERRCODE='invalid_parameter_value';
 END IF;
 SELECT a.review_id INTO target FROM public.performance_onehr_panel a
  WHERE a.request_id=wanted_request AND a.tenant_id=app.current_tenant_id()
   AND EXISTS(SELECT 1 FROM app.onehr_panel_admin_reviews(ARRAY[a.review_id]));
 IF target IS NULL THEN RAISE EXCEPTION 'Panel member is not available to this admin' USING ERRCODE='insufficient_privilege'; END IF;
 -- The lock the freeze takes, so a panel cannot change under a result being written.
 PERFORM pg_advisory_xact_lock(hashtextextended(target::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.performance_onehr_review o
   JOIN public.performance_review r ON r.id=o.review_id AND r.tenant_id=o.tenant_id
   JOIN public.review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
   JOIN public.performance_onehr_cycle cfg ON cfg.cycle_id=o.cycle_id AND cfg.tenant_id=o.tenant_id
   WHERE o.review_id=target AND o.tenant_id=app.current_tenant_id() AND c.status IN ('open','calibration') AND r.closed_at IS NULL
    AND (cfg.policy->'modules'->>'tm')::boolean IS TRUE
    AND NOT EXISTS(SELECT 1 FROM public.performance_onehr_result x WHERE x.review_id=o.review_id AND x.tenant_id=o.tenant_id)) THEN
  RAISE EXCEPTION 'This 360 panel is closed' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 UPDATE public.performance_onehr_panel a SET
   relationship=CASE WHEN wanted_change IN ('relationship','assign') THEN coalesce(wanted_relationship,a.relationship) ELSE a.relationship END,
   archived_at=CASE WHEN wanted_change='archive' THEN now() WHEN wanted_change IN ('assign','restore') THEN NULL ELSE a.archived_at END,
   archive_reason=CASE WHEN wanted_change='archive' THEN coalesce(wanted_reason,a.archive_reason) WHEN wanted_change='restore' THEN NULL ELSE a.archive_reason END,
   submitted_at=CASE WHEN wanted_change='reset' THEN NULL ELSE a.submitted_at END,
   reset_at=CASE WHEN wanted_change='reset' THEN now() ELSE a.reset_at END
  WHERE a.request_id=wanted_request AND a.tenant_id=app.current_tenant_id()
   AND EXISTS(SELECT 1 FROM app.onehr_panel_admin_reviews(ARRAY[a.review_id]));
 IF NOT FOUND THEN RAISE EXCEPTION 'Panel member is not available to this admin' USING ERRCODE='insufficient_privilege'; END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_panel_member(uuid,text,text,text) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_admin_panel_member(uuid,text,text,text) TO ai_hr_app;
--> statement-breakpoint
-- Core peer feedback must refuse a 360 request whoever can or cannot see the panel row. A yes or no only.
CREATE FUNCTION app.onehr_panel_request(wanted_request uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.performance_onehr_panel a WHERE a.request_id=wanted_request AND a.tenant_id=app.current_tenant_id())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_panel_request(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_panel_request(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The line manager also learns only whether a rater submitted, never when.
CREATE OR REPLACE FUNCTION app.onehr_manager_panel(wanted_review uuid)
RETURNS TABLE(request_id uuid,peer_employment_id uuid,relationship text,submitted_at timestamptz,archived_at timestamptz,reset_at timestamptz,archive_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.request_id,a.peer_employment_id,a.relationship,CASE WHEN a.submitted_at IS NOT NULL THEN to_timestamp(0) END,a.archived_at,a.reset_at,CASE WHEN a.archived_at IS NULL THEN a.archive_reason END
 FROM public.performance_onehr_panel a WHERE a.review_id=wanted_review AND a.tenant_id=app.current_tenant_id() AND app.onehr_manager(a.review_id)
  AND NOT EXISTS(SELECT 1 FROM public.employment sub WHERE sub.id=a.subject_employment_id AND sub.tenant_id=a.tenant_id AND app.is_self_person(sub.person_id))
$$;
