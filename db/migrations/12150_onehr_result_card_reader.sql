SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- The result card and who reads its 360 part.
--   app.onehr_result_360_visible: the ONE rule for reading the 360 part of a result (remarks, comments, statement
--     percentages, principle bands). Internal: the card and the frozen-result reader ask it.
--       the person               their closed result, once its feedback is released to them
--       super admin              of the review's own two companies: the working result too
--       line manager             a closed result released to the person, with three or more other colleagues submitted
--       cycle administrator      a closed result, when they hold no other part in the review
--       a rater of this review   never
--     "Closed" is closed by an earlier transaction (frozen_at before now()).
--   app.onehr_result_card: restated on that rule (latest 0540:672). For an administrator who is not the super admin,
--     potential and talent that rest on the 360 answers alone show once the result is closed.
--   app.onehr_result_resolves: for the release step, whether each part has a result, never what it is.
CREATE FUNCTION app.onehr_result_360_visible(wanted_review uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.performance_onehr_review; subject public.employment; own uuid[]; supers uuid[]; closed boolean; shared boolean; others integer;
BEGIN
 SELECT * INTO r FROM public.performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id();
 IF r.review_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN RETURN false; END IF;
 SELECT * INTO subject FROM public.employment WHERE id=r.employment_id AND tenant_id=r.tenant_id;
 closed:=EXISTS(SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id=r.review_id AND f.tenant_id=r.tenant_id AND f.frozen_at<now());
 shared:=EXISTS(SELECT 1 FROM public.performance_assessment_release a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.feedback_released_at IS NOT NULL);
 IF app.is_self_person(subject.person_id) THEN RETURN closed AND shared; END IF;
 supers:=app.onehr_super_company_ids();
 IF r.company_id=ANY(supers) AND subject.company_id=ANY(supers) AND app.onehr_cycle_admin(r.cycle_id) THEN RETURN true; END IF;
 -- To loosen the administrator's reading later, this line is the one to change.
 IF NOT closed THEN RETURN false; END IF;
 own:=app.onehr_own_employment_ids();
 IF app.onehr_manager(r.review_id) OR EXISTS(SELECT 1 FROM public.performance_review k WHERE k.id=r.review_id AND k.tenant_id=r.tenant_id AND k.reviewer_employment_id=ANY(own)) THEN
  SELECT count(*) INTO others FROM public.performance_onehr_panel a JOIN public.employment e ON e.id=a.peer_employment_id AND e.tenant_id=a.tenant_id
  WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND e.id<>ALL(own) AND e.person_id<>subject.person_id;
  RETURN shared AND others>=3;
 END IF;
 IF EXISTS(SELECT 1 FROM public.performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.peer_employment_id=ANY(own)) THEN RETURN false; END IF;
 RETURN app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_result_360_visible(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_result_card(wanted_review uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r performance_onehr_review; f performance_onehr_result; rel performance_assessment_release; value jsonb; own boolean; administrator boolean; supers uuid[]; everything boolean; panel boolean; hold boolean;
BEGIN
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id();
 IF r.review_id IS NULL OR NOT EXISTS(SELECT 1 FROM app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN RETURN NULL; END IF;
 SELECT app.is_self_person(e.person_id) INTO own FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id;
 administrator:=NOT own AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id);
 IF NOT own AND NOT administrator THEN RETURN NULL; END IF;
 SELECT * INTO f FROM performance_onehr_result WHERE review_id=r.review_id AND tenant_id=r.tenant_id;
 SELECT * INTO rel FROM performance_assessment_release WHERE review_id=r.review_id AND tenant_id=r.tenant_id;
 IF f.id IS NULL AND NOT app.assessment_review_participates(r.review_id) THEN RETURN NULL; END IF;
 value:=CASE WHEN f.id IS NOT NULL THEN f.result ELSE app.assessment_working_result(r.review_id) END;
 panel:=app.onehr_result_360_visible(r.review_id);
 supers:=app.onehr_super_company_ids();
 everything:=administrator AND r.company_id=ANY(supers) AND EXISTS(SELECT 1 FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id AND e.company_id=ANY(supers));
 -- Potential resting on the 360 answers alone waits for the closed result.
 hold:=administrator AND NOT everything AND NOT coalesce(f.frozen_at<now(),false) AND coalesce(value->>'potentialSource','')='manager';
 RETURN jsonb_build_object('id',coalesce(f.id,r.review_id),'digest',f.digest,'frozen',f.id IS NOT NULL,
  'performanceReleasedAt',rel.performance_released_at,'potentialReleasedAt',rel.potential_released_at,'talentReleasedAt',rel.talent_released_at,'feedbackReleasedAt',rel.feedback_released_at,
  'result',jsonb_build_object('performance',CASE WHEN administrator OR rel.performance_released_at IS NOT NULL THEN value->'performance' ELSE 'null'::jsonb END,
   'potential',CASE WHEN NOT hold AND (administrator OR rel.potential_released_at IS NOT NULL) THEN value->'potential' ELSE 'null'::jsonb END,
   'talent',CASE WHEN NOT hold AND (administrator OR rel.talent_released_at IS NOT NULL) THEN value->'talent' ELSE 'null'::jsonb END,
   'performanceSource',CASE WHEN administrator OR rel.performance_released_at IS NOT NULL THEN value->'performanceSource' ELSE 'null'::jsonb END,
   'potentialSource',CASE WHEN NOT hold AND (administrator OR rel.potential_released_at IS NOT NULL) THEN value->'potentialSource' ELSE 'null'::jsonb END,
   'anonymousFeedback',CASE WHEN panel THEN value->'anonymousFeedback' ELSE 'null'::jsonb END,
   'feedback',CASE WHEN panel THEN coalesce(value->'feedback','[]'::jsonb) ELSE '[]'::jsonb END));
END $$;
--> statement-breakpoint
CREATE FUNCTION app.onehr_result_resolves(wanted_review uuid)
RETURNS TABLE(performance boolean,potential boolean,talent boolean,closed boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.performance_onehr_review; f public.performance_onehr_result; value jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM app.onehr_panel_admin_reviews(ARRAY[wanted_review]) a WHERE a.review_id=wanted_review) THEN RETURN; END IF;
 SELECT * INTO r FROM public.performance_onehr_review o WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id();
 SELECT * INTO f FROM public.performance_onehr_result x WHERE x.review_id=r.review_id AND x.tenant_id=r.tenant_id;
 IF r.review_id IS NULL OR (f.id IS NULL AND NOT app.assessment_review_participates(r.review_id)) THEN RETURN; END IF;
 value:=CASE WHEN f.id IS NOT NULL THEN f.result ELSE app.assessment_working_result(r.review_id) END;
 RETURN QUERY SELECT coalesce(value->>'performance','')<>'',coalesce(value->>'potential','')<>'',coalesce(value->>'talent','')<>'',f.id IS NOT NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_result_resolves(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_result_resolves(uuid) TO ai_hr_app;
