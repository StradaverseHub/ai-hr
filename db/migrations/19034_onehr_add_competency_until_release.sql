-- A competency is added, and the added one answered, until the potential or talent result is released or the
-- manager has reviewed. A result that is worked out but not released does not close the list.
CREATE FUNCTION app.onehr_competency_add_open(p_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.performance_onehr_review r
    JOIN public.performance_review p ON p.id = r.review_id AND p.tenant_id = r.tenant_id
    JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = r.tenant_id
    WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND p.closed_at IS NULL AND c.status IN ('open', 'calibration')
      AND r.competency_status <> 'reviewed'
      AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id = r.review_id AND f.tenant_id = r.tenant_id
        AND (f.potential_released_at IS NOT NULL OR f.talent_released_at IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM public.performance_assessment_release x WHERE x.review_id = r.review_id AND x.tenant_id = r.tenant_id
        AND (x.potential_released_at IS NOT NULL OR x.talent_released_at IS NOT NULL OR x.potential_leader_released_at IS NOT NULL OR x.talent_leader_released_at IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person y
        WHERE y.tenant_id = r.tenant_id AND y.employment_id = r.employment_id AND EXISTS (
          SELECT 1 FROM (SELECT k.id FROM public.onehr_ye_cycle k WHERE k.tenant_id = r.tenant_id AND k.is_active = 1 ORDER BY k.id LIMIT 1) a WHERE
            EXISTS (SELECT 1 FROM public.onehr_ye_result_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = a.id AND z.subject_id = y.id AND z.kind = 'pot')
            OR EXISTS (SELECT 1 FROM public.onehr_ye_leader_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = a.id AND z.subject_id = y.id AND z.kind IN ('pot', 'talent'))
            OR EXISTS (SELECT 1 FROM public.onehr_ye_talent_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = a.id AND z.subject_id = y.id))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_competency_add_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_competency_add_open(uuid) TO ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_competency_only_added(o jsonb, n jsonb) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT n->'profile_id' IS NOT DISTINCT FROM o->'profile_id' AND n->'profile_match' IS NOT DISTINCT FROM o->'profile_match'
    AND n->>'competency_status' = o->>'competency_status' AND n->>'competency_status' <> 'reviewed'
    AND jsonb_array_length(n->'competencies') > jsonb_array_length(o->'competencies')
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(o->'competencies') WITH ORDINALITY was(c, i)
      WHERE c - 'addedOpen' IS DISTINCT FROM (n->'competencies'->(i::int - 1)) - 'addedOpen')
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(n->'competencies') WITH ORDINALITY added(c, i)
      WHERE i > jsonb_array_length(o->'competencies')
        AND (c->>'self' IS NOT NULL OR c->>'manager' IS NOT NULL OR coalesce(c->>'selfRemark', '') <> '' OR coalesce(c->>'managerRemark', '') <> ''))
    AND (SELECT count(*) = count(DISTINCT c->>'id') FROM jsonb_array_elements(n->'competencies') c)
    AND app.onehr_admin((o->>'company_id')::uuid) AND app.onehr_competency_add_open((o->>'review_id')::uuid)
$$;--> statement-breakpoint
-- Once a result is worked out, a review takes only an added competency and its answer.
CREATE FUNCTION app.onehr_competency_late_change(o jsonb, n jsonb) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT n - ARRAY['competencies','revision'] = o - ARRAY['competencies','revision'] AND app.onehr_competency_add_open((o->>'review_id')::uuid)
    AND (app.onehr_competency_only_added(o, n) OR jsonb_array_length(n->'competencies') = jsonb_array_length(o->'competencies')
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(o->'competencies') WITH ORDINALITY was(c, i)
        WHERE c IS DISTINCT FROM (n->'competencies'->(i::int - 1)) AND (c->>'addedOpen' IS DISTINCT FROM 'true'
          OR c - ARRAY['self','selfRemark','addedOpen'] IS DISTINCT FROM (n->'competencies'->(i::int - 1)) - ARRAY['self','selfRemark','addedOpen'])))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_competency_late_change(jsonb, jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_validate_links() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r performance_review; s performance_onehr_calibration; n jsonb:=to_jsonb(NEW); o jsonb; rid uuid:=(n->>'review_id')::uuid; eid uuid:=(n->>'employment_id')::uuid; tid uuid:=(n->>'tenant_id')::uuid;
BEGIN
 IF TG_TABLE_NAME='performance_onehr_cycle' THEN
  IF NOT EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.tenant_id=tid) THEN RAISE EXCEPTION 'Invalid assessment cycle'; END IF;
 ELSIF TG_TABLE_NAME='performance_onehr_calibration' THEN
  IF EXISTS(SELECT 1 FROM performance_onehr_cycle c WHERE c.cycle_id=(n->>'cycle_id')::uuid AND c.tenant_id=tid AND c.policy->'modules'->>'calibration'='false') THEN RAISE EXCEPTION 'Calibration is disabled'; END IF;
  IF NOT EXISTS(SELECT 1 FROM performance_onehr_cycle c WHERE c.cycle_id=(n->>'cycle_id')::uuid AND c.tenant_id=tid) OR (n->>'company_id') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM company c WHERE c.id=(n->>'company_id')::uuid AND c.tenant_id=tid) OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(n->'reviewer_user_ids') uid WHERE NOT EXISTS(SELECT 1 FROM app_user u WHERE u.id=uid::uuid AND u.tenant_id=tid AND u.archived_at IS NULL)) THEN RAISE EXCEPTION 'Invalid assessment calibration scope or reviewer'; END IF;
 ELSE
  SELECT * INTO r FROM performance_review WHERE id=rid AND tenant_id=tid;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Invalid assessment review'; END IF;
  IF TG_TABLE_NAME='performance_onehr_calibration_entry' AND EXISTS(SELECT 1 FROM performance_onehr_cycle c WHERE c.cycle_id=r.cycle_id AND c.tenant_id=tid AND c.policy->'modules'->>'calibration'='false') THEN RAISE EXCEPTION 'Calibration is disabled'; END IF;
  IF TG_TABLE_NAME='performance_onehr_panel' THEN
   IF NOT EXISTS(SELECT 1 FROM peer_feedback_request f JOIN employment e ON e.id=f.peer_employment_id AND e.tenant_id=f.tenant_id JOIN employment sub ON sub.id=f.subject_employment_id AND sub.tenant_id=f.tenant_id WHERE f.id=(n->>'request_id')::uuid AND f.tenant_id=tid AND f.review_id=r.id AND f.subject_employment_id=(n->>'subject_employment_id')::uuid AND f.peer_employment_id=(n->>'peer_employment_id')::uuid AND e.person_id<>sub.person_id) OR (n->>'subject_employment_id')::uuid<>r.employment_id THEN RAISE EXCEPTION 'Invalid assessment panel'; END IF;
  ELSE
   IF eid<>r.employment_id THEN RAISE EXCEPTION 'Invalid assessment subject'; END IF;
   IF TG_TABLE_NAME IN ('performance_onehr_review','performance_onehr_result') AND (n->>'cycle_id')::uuid<>r.cycle_id THEN RAISE EXCEPTION 'Invalid assessment cycle reference'; END IF;
   IF TG_TABLE_NAME='performance_onehr_review' AND TG_OP='INSERT' AND NOT EXISTS(SELECT 1 FROM employment e WHERE e.id=eid AND e.tenant_id=tid AND e.company_id=(n->>'company_id')::uuid) THEN RAISE EXCEPTION 'Invalid assessment company'; END IF;
   IF TG_TABLE_NAME='performance_onehr_calibration_entry' THEN
    SELECT * INTO s FROM performance_onehr_calibration WHERE id=(n->>'session_id')::uuid AND tenant_id=tid;
    IF s.id IS NULL OR s.cycle_id<>r.cycle_id OR s.company_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM performance_onehr_review e WHERE e.review_id=r.id AND e.tenant_id=tid AND (e.company_id=s.company_id OR app.is_company_descendant(e.company_id,s.company_id))) THEN RAISE EXCEPTION 'Invalid assessment calibration cohort'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(r.id::text,0));
    IF EXISTS(SELECT 1 FROM performance_onehr_calibration_entry e JOIN performance_onehr_calibration c ON c.id=e.session_id WHERE e.review_id=rid AND c.tier=s.tier AND e.session_id<>s.id) THEN RAISE EXCEPTION 'A person may belong to one calibration scope at each tier'; END IF;
   END IF;
   IF TG_TABLE_NAME='performance_onehr_evidence' AND (n->>'supersedes_id') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM performance_onehr_evidence e WHERE e.id=(n->>'supersedes_id')::uuid AND e.tenant_id=tid AND e.employment_id=eid) THEN RAISE EXCEPTION 'Invalid assessment evidence correction'; END IF;
  END IF;
 END IF;
 IF TG_TABLE_NAME IN ('performance_onehr_panel','performance_onehr_calibration_entry') AND TG_OP='INSERT' AND EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=rid) THEN RAISE EXCEPTION 'Finalized assessment inputs are immutable'; END IF;
 IF TG_OP='UPDATE' THEN
  o:=to_jsonb(OLD);
  IF n->>'tenant_id' IS DISTINCT FROM o->>'tenant_id' OR n->>'review_id' IS DISTINCT FROM o->>'review_id' OR n->>'employment_id' IS DISTINCT FROM o->>'employment_id' OR n->>'cycle_id' IS DISTINCT FROM o->>'cycle_id' THEN RAISE EXCEPTION 'assessment record identity is immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_plan' AND n->>'status'='draft' AND o->>'status'<>'draft' THEN
   IF NOT app.onehr_cycle_admin(r.cycle_id) OR NOT EXISTS(SELECT 1 FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=tid AND app.onehr_admin(e.company_id) AND NOT app.is_self_person(e.person_id))
    OR n-ARRAY['status','revision','acknowledged_at'] IS DISTINCT FROM o-ARRAY['status','revision','acknowledged_at'] OR n->>'acknowledged_at' IS NOT NULL THEN RAISE EXCEPTION 'Only scoped HR may reopen an unchanged development plan'; END IF;
   RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND (n->'profile_id' IS DISTINCT FROM o->'profile_id' OR n->'profile_match' IS DISTINCT FROM o->'profile_match' OR
   (SELECT coalesce(jsonb_agg(c-ARRAY['self','selfRemark','manager','managerRemark','addedOpen'] ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(n->'competencies') WITH ORDINALITY q(c,i)) IS DISTINCT FROM
   (SELECT coalesce(jsonb_agg(c-ARRAY['self','selfRemark','manager','managerRemark','addedOpen'] ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(o->'competencies') WITH ORDINALITY q(c,i))) THEN
   -- Once answers exist an administrator may only add: every earlier item stays as it was, in its place, and the new ones come unanswered.
   IF NOT app.onehr_cycle_admin(r.cycle_id) OR app.assessment_competency_started(r.id) AND NOT app.onehr_competency_only_added(o,n) THEN RAISE EXCEPTION 'Only HR can replace an unstarted competency assignment'; END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND n->'kpis' IS DISTINCT FROM o->'kpis' THEN
   IF (SELECT count(DISTINCT k->>'title') FROM jsonb_array_elements(n->'kpis') k)<>jsonb_array_length(n->'kpis') THEN RAISE EXCEPTION 'A KPI title can appear only once on a scorecard'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(n->'kpis') k WHERE k->>'setting' IN ('proposed','approved') AND NOT app.assessment_scoring_ready(k->'scoring')) THEN RAISE EXCEPTION 'Complete the target numbers and threshold order before proposing or approving a KPI'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(n->'kpis') k WHERE k->>'moderatorEmploymentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM employment m JOIN employment sub ON sub.id=eid WHERE m.id=(k->>'moderatorEmploymentId')::uuid AND m.tenant_id=tid AND m.person_id<>sub.person_id)) THEN RAISE EXCEPTION 'Invalid KPI moderator'; END IF;
   IF NOT app.onehr_cycle_admin(r.cycle_id) AND EXISTS(
    SELECT 1 FROM jsonb_array_elements(n->'kpis') k LEFT JOIN LATERAL (SELECT prior FROM jsonb_array_elements(o->'kpis') prior WHERE prior->>'id'=k->>'id') old_k ON true
    WHERE (k->>'moderatorSource'='matrix' AND (k->>'moderatorSource' IS DISTINCT FROM old_k.prior->>'moderatorSource' OR k->>'moderatorEmploymentId' IS DISTINCT FROM old_k.prior->>'moderatorEmploymentId'))
     OR coalesce((k->>'hrOwned')::boolean,false) IS DISTINCT FROM coalesce((old_k.prior->>'hrOwned')::boolean,false)
   ) THEN RAISE EXCEPTION 'HR assigns matrix moderators and company-owned KPI results'; END IF;
   IF NOT app.onehr_cycle_admin(r.cycle_id) AND EXISTS(
    SELECT 1 FROM jsonb_array_elements(o->'kpis') old_k WHERE coalesce((old_k->>'hrOwned')::boolean,false)
     AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(n->'kpis') k WHERE k->>'id'=old_k->>'id' AND k=old_k)
   ) THEN RAISE EXCEPTION 'Company-owned KPI results are read-only'; END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND n->'submitted_proof' IS DISTINCT FROM o->'submitted_proof'
  AND NOT (n->'submitted_proof'='[]'::jsonb AND n->>'results_submitted_at' IS NULL AND o->>'results_submitted_at' IS NOT NULL) THEN
   IF o->>'results_submitted_at' IS NOT NULL AND (NOT n->'submitted_proof' @> (o->'submitted_proof') OR EXISTS(SELECT 1 FROM jsonb_array_elements(n->'submitted_proof') p WHERE NOT o->'submitted_proof' @> jsonb_build_array(p)
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(o->'kpis') k WHERE k->>'id'=p->>'kpiId' AND k->>'addedOpen'='true'))) THEN RAISE EXCEPTION 'Submitted KPI proof is immutable'; END IF;
   IF jsonb_typeof(n->'submitted_proof') IS DISTINCT FROM 'array' OR n->>'results_submitted_at' IS NULL THEN RAISE EXCEPTION 'Proof belongs to a confirmed result'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(n->'submitted_proof') proof WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(app.assessment_kpi_file_links((n->>'review_id')::uuid)) available WHERE available->>'attachmentId'=proof->>'attachmentId' AND available->>'kpiId'=proof->>'kpiId')) THEN RAISE EXCEPTION 'Only available KPI proof can be confirmed'; END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND (n->'company_id' IS DISTINCT FROM o->'company_id' OR n->'grade' IS DISTINCT FROM o->'grade') AND NOT app.onehr_profile_review_follows((o->>'review_id')::uuid,(n->>'company_id')::uuid,n->>'grade') THEN RAISE EXCEPTION 'assessment opening snapshot is immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND n->'statements' IS DISTINCT FROM o->'statements' AND (NOT app.is_group_admin() OR n->'statements' IS DISTINCT FROM (SELECT app.assessment_framework_statements(cfg.policy,n->>'grade') FROM performance_onehr_cycle cfg WHERE cfg.cycle_id=r.cycle_id AND cfg.tenant_id=tid)) THEN RAISE EXCEPTION 'Only the current cycle framework can update leadership questions'; END IF;
  IF TG_TABLE_NAME='performance_onehr_cycle' AND ((n->'policy'->'framework') IS DISTINCT FROM (o->'policy'->'framework') OR (n->'policy'->'leadershipPrinciples') IS DISTINCT FROM (o->'policy'->'leadershipPrinciples')) AND NOT app.is_group_admin() THEN RAISE EXCEPTION 'Only group HR may change the leadership framework'; END IF;
  IF TG_TABLE_NAME='performance_onehr_cycle' AND n->'participation_opened_on' IS DISTINCT FROM o->'participation_opened_on' AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status<>'draft') THEN RAISE EXCEPTION 'Participation opening date is immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_cycle' AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status<>'draft') AND ((n->'policy')-ARRAY['windows','modules','profiles','skills','careerRoutes','framework','leadershipPrinciples','panelTarget','raterCap'] IS DISTINCT FROM (o->'policy')-ARRAY['windows','modules','profiles','skills','careerRoutes','framework','leadershipPrinciples','panelTarget','raterCap'] OR EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status='closed')) THEN RAISE EXCEPTION 'An opened assessment policy is immutable; only active deadlines, module switches, frameworks and job catalogues can change'; END IF;
  -- Panel size and rater cap stay editable while a cycle is open, by the super admin alone. A policy saved
  -- without either key reads as the application default, so adding the default is not a change.
  IF TG_TABLE_NAME='performance_onehr_cycle' AND (coalesce(n->'policy'->'panelTarget','5'::jsonb) IS DISTINCT FROM coalesce(o->'policy'->'panelTarget','5'::jsonb)
    OR coalesce(n->'policy'->'raterCap','4'::jsonb) IS DISTINCT FROM coalesce(o->'policy'->'raterCap','4'::jsonb))
    AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status<>'draft') AND NOT app.onehr_ye_super() THEN RAISE EXCEPTION 'Only the super admin changes the 360 panel size and rater cap'; END IF;
  IF TG_TABLE_NAME='performance_onehr_plan' AND o->>'status'<>'draft' THEN
   IF (SELECT coalesce(jsonb_agg(g->'id' ORDER BY idx),'[]'::jsonb) FROM jsonb_array_elements(n->'goals') WITH ORDINALITY q(g,idx)) IS DISTINCT FROM (SELECT coalesce(jsonb_agg(g->'id' ORDER BY idx),'[]'::jsonb) FROM jsonb_array_elements(o->'goals') WITH ORDINALITY q(g,idx)) THEN RAISE EXCEPTION 'Shared goal identities are immutable'; END IF;
   IF o->>'status'='closed' AND ((SELECT coalesce(jsonb_agg(g-ARRAY['status','progressNote','progressAt','checkins'] ORDER BY idx),'[]'::jsonb) FROM jsonb_array_elements(n->'goals') WITH ORDINALITY q(g,idx)) IS DISTINCT FROM (SELECT coalesce(jsonb_agg(g-ARRAY['status','progressNote','progressAt','checkins'] ORDER BY idx),'[]'::jsonb) FROM jsonb_array_elements(o->'goals') WITH ORDINALITY q(g,idx)) OR n->'manager_comment' IS DISTINCT FROM o->'manager_comment') THEN RAISE EXCEPTION 'Closed plan definitions and remarks are immutable'; END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_plan' AND n->'plan_year' IS DISTINCT FROM o->'plan_year' THEN RAISE EXCEPTION 'The development plan year is immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_plan' AND o->>'status'<>'draft' AND (n->'career' IS DISTINCT FROM o->'career' OR n->>'status'='draft' OR o->>'status'='closed' AND n->>'status'<>'closed' OR ((SELECT coalesce(jsonb_agg(g-ARRAY['status','managerComment','progressNote','progressAt','checkins'] ORDER BY idx),'[]'::jsonb) FROM jsonb_array_elements(n->'goals') WITH ORDINALITY q(g,idx)) IS DISTINCT FROM (SELECT coalesce(jsonb_agg(g-ARRAY['status','managerComment','progressNote','progressAt','checkins'] ORDER BY idx),'[]'::jsonb) FROM jsonb_array_elements(o->'goals') WITH ORDINALITY q(g,idx)) AND NOT (o->>'status'='shared' AND app.assessment_plan_reviewer((n->>'id')::uuid)))) THEN RAISE EXCEPTION 'Shared development plan definitions are immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_calibration_entry' THEN
   IF o->>'performance' IS NOT NULL AND n->>'performance' IS NOT NULL AND NOT coalesce((o->>'performance_pinned')::boolean,false) AND n->'original_performance' IS DISTINCT FROM o->'original_performance'
    OR o->>'potential' IS NOT NULL AND n->>'potential' IS NOT NULL AND NOT coalesce((o->>'potential_pinned')::boolean,false) AND n->'original_potential' IS DISTINCT FROM o->'original_potential' THEN RAISE EXCEPTION 'The first calibration origin is immutable'; END IF;
   IF n->'pip' IS DISTINCT FROM o->'pip' OR n->'pip_reason' IS DISTINCT FROM o->'pip_reason' THEN
    IF s.locked_at IS NULL OR s.pip_locked_at IS NOT NULL OR s.tier NOT IN ('bg','group','final') THEN RAISE EXCEPTION 'PIP decisions require a locked calibration and an open PIP list'; END IF;
   END IF;
   IF n->'promotion' IS DISTINCT FROM o->'promotion' OR n->'promotion_reason' IS DISTINCT FROM o->'promotion_reason' THEN
    IF s.locked_at IS NULL OR s.promotion_locked_at IS NOT NULL OR s.tier NOT IN ('bg','group','final') THEN RAISE EXCEPTION 'Promotion decisions require a locked calibration and an open promotion list'; END IF;
   END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_result' AND n-ARRAY['performance_released_at','potential_released_at','talent_released_at','feedback_released_at'] IS DISTINCT FROM o-ARRAY['performance_released_at','potential_released_at','talent_released_at','feedback_released_at'] THEN RAISE EXCEPTION 'A frozen assessment result is immutable'; END IF;
  IF TG_TABLE_NAME IN ('performance_onehr_panel','performance_onehr_calibration_entry') AND EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=rid) AND n IS DISTINCT FROM o THEN RAISE EXCEPTION 'Finalized assessment inputs are immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_panel' THEN
   IF (o->>'submitted_at') IS NOT NULL AND n IS DISTINCT FROM o AND (
    NOT app.onehr_cycle_admin(r.cycle_id) OR EXISTS(SELECT 1 FROM employment e WHERE e.id=r.employment_id AND app.is_self_person(e.person_id))
    OR n-ARRAY['submitted_at','reset_at','archived_at','archive_reason','relationship'] IS DISTINCT FROM o-ARRAY['submitted_at','reset_at','archived_at','archive_reason','relationship']
    OR n->'submitted_at' IS DISTINCT FROM o->'submitted_at' AND (n->>'submitted_at' IS NOT NULL OR n->>'reset_at' IS NULL OR o->>'archived_at' IS NOT NULL)
   ) THEN RAISE EXCEPTION 'Submitted feedback is immutable except scoped HR relationship, archive, restore or reset-to-draft'; END IF;
   IF (n->'reset_at' IS DISTINCT FROM o->'reset_at' OR n->'archive_reason' IS DISTINCT FROM o->'archive_reason') AND (NOT app.onehr_cycle_admin(r.cycle_id) OR EXISTS(SELECT 1 FROM employment e WHERE e.id=r.employment_id AND app.is_self_person(e.person_id))) THEN RAISE EXCEPTION 'Only scoped HR may reset or archive feedback'; END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=r.cycle_id AND c.tenant_id=tid AND c.status='closed') THEN RAISE EXCEPTION 'An archived assessment is read-only'; END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=rid)
   AND NOT app.onehr_competency_late_change(o,n) THEN RAISE EXCEPTION 'A finalized assessment review is immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_evidence' THEN
   IF n->'author_user_id' IS DISTINCT FROM o->'author_user_id' THEN RAISE EXCEPTION 'Evidence authorship is immutable'; END IF;
   IF n->'responses' IS DISTINCT FROM o->'responses' AND (o->>'state'<>'shared' OR
    (SELECT count(*) FROM jsonb_array_elements(n->'responses') v WHERE v->>'userId'=app.current_user_id()::text)<>1 OR
    (SELECT coalesce(jsonb_agg(v ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(n->'responses') WITH ORDINALITY q(v,i) WHERE v->>'userId' IS DISTINCT FROM app.current_user_id()::text) IS DISTINCT FROM
    (SELECT coalesce(jsonb_agg(v ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(o->'responses') WITH ORDINALITY q(v,i) WHERE v->>'userId' IS DISTINCT FROM app.current_user_id()::text)) THEN RAISE EXCEPTION 'Change only your own standing evidence response'; END IF;
   IF n->'citations' IS DISTINCT FROM o->'citations' AND (o->>'state'<>'shared' OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(n->'citations') v WHERE v->>'userId'=app.current_user_id()::text AND v->>'decisionKind' NOT IN ('kpi_result','moderation','band_change')) OR
    (SELECT count(*) FROM jsonb_array_elements(n->'citations') v WHERE v->>'userId'=app.current_user_id()::text)<>(SELECT count(DISTINCT v->>'decisionKind') FROM jsonb_array_elements(n->'citations') v WHERE v->>'userId'=app.current_user_id()::text) OR
    (SELECT coalesce(jsonb_agg(v ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(n->'citations') WITH ORDINALITY q(v,i) WHERE v->>'userId' IS DISTINCT FROM app.current_user_id()::text) IS DISTINCT FROM
    (SELECT coalesce(jsonb_agg(v ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(o->'citations') WITH ORDINALITY q(v,i) WHERE v->>'userId' IS DISTINCT FROM app.current_user_id()::text)) THEN RAISE EXCEPTION 'Change only your own evidence citation'; END IF;
   IF n->'links' IS DISTINCT FROM o->'links' AND NOT EXISTS(SELECT 1 FROM employment e WHERE e.id=eid AND e.tenant_id=tid AND app.is_self_person(e.person_id)) THEN RAISE EXCEPTION 'Only the subject may change evidence links'; END IF;
   IF n->'state' IS DISTINCT FROM o->'state' AND n->>'author_user_id' IS DISTINCT FROM app.current_user_id()::text THEN RAISE EXCEPTION 'Only the author may share or retract evidence'; END IF;
   IF n-ARRAY['state','responses','links','citations','revision'] IS DISTINCT FROM o-ARRAY['state','responses','links','citations','revision'] AND n->>'author_user_id' IS DISTINCT FROM app.current_user_id()::text THEN RAISE EXCEPTION 'Only the author may edit evidence words'; END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_evidence' AND o->>'state'<>'draft' AND n-ARRAY['state','responses','links','citations','revision'] IS DISTINCT FROM o-ARRAY['state','responses','links','citations','revision'] THEN RAISE EXCEPTION 'Correct shared evidence with a new entry'; END IF;
 END IF;
 RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_competency_manager_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE old_self jsonb; new_self jsonb; old_calls jsonb; new_calls jsonb; self_touched boolean; calls_touched boolean; added_only boolean;
BEGIN
  IF (NEW.competencies, NEW.competency_status, NEW.competency_self_remark, NEW.competency_self_sections,
      NEW.competency_manager_remark, NEW.competency_manager_sections)
     IS NOT DISTINCT FROM (OLD.competencies, OLD.competency_status, OLD.competency_self_remark, OLD.competency_self_sections,
      OLD.competency_manager_remark, OLD.competency_manager_sections) THEN RETURN NEW; END IF;
  IF app.current_user_id() IS NULL THEN
    IF current_user = 'ai_hr_app' THEN RAISE EXCEPTION 'Sign in to change a competency review.' USING ERRCODE = '42501'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.competency_status = 'reviewed' THEN
    RAISE EXCEPTION 'The competency review is locked.' USING ERRCODE = '42501';
  END IF;

  -- Blank values are left out, so a list rebuilt before anyone has answered touches neither side.
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'self', coalesce(s->>'selfRemark','')))
    FILTER (WHERE s->>'self' IS NOT NULL OR coalesce(s->>'selfRemark','') <> ''), '{}'::jsonb)
    INTO old_self FROM jsonb_array_elements(OLD.competencies) s;
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'self', coalesce(s->>'selfRemark','')))
    FILTER (WHERE s->>'self' IS NOT NULL OR coalesce(s->>'selfRemark','') <> ''), '{}'::jsonb)
    INTO new_self FROM jsonb_array_elements(NEW.competencies) s;
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'manager', coalesce(s->>'managerRemark','')))
    FILTER (WHERE s->>'manager' IS NOT NULL OR coalesce(s->>'managerRemark','') <> ''), '{}'::jsonb)
    INTO old_calls FROM jsonb_array_elements(OLD.competencies) s;
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'manager', coalesce(s->>'managerRemark','')))
    FILTER (WHERE s->>'manager' IS NOT NULL OR coalesce(s->>'managerRemark','') <> ''), '{}'::jsonb)
    INTO new_calls FROM jsonb_array_elements(NEW.competencies) s;

  self_touched := new_self IS DISTINCT FROM old_self
    OR NEW.competency_self_remark IS DISTINCT FROM OLD.competency_self_remark
    OR NEW.competency_self_sections IS DISTINCT FROM OLD.competency_self_sections
    OR (OLD.competency_status = 'pending' AND NEW.competency_status = 'submitted');
  -- The employment row is read under the caller's own rules: whoever cannot see it is not the person.
  -- After submission they answer only what was added since; every earlier answer, the remark and the sections stay.
  -- An answered item leaves its mark only when the person submits it.
  self_touched := self_touched OR NEW.competency_status IN ('submitted', 'reviewed') AND EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.competencies) o
    WHERE o->>'addedOpen' = 'true' AND NOT NEW.competencies @> jsonb_build_array(jsonb_build_object('id', o->>'id', 'addedOpen', true)));
  added_only := OLD.competency_status = 'submitted' AND NEW.competency_status = 'submitted'
    AND NEW.competency_self_remark IS NOT DISTINCT FROM OLD.competency_self_remark
    AND NEW.competency_self_sections IS NOT DISTINCT FROM OLD.competency_self_sections
    AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(old_self || new_self) a WHERE new_self->a IS DISTINCT FROM old_self->a
      AND NOT OLD.competencies @> jsonb_build_array(jsonb_build_object('id', a, 'addedOpen', true)))
    AND app.onehr_competency_add_open(OLD.review_id);
  IF self_touched AND (NOT (OLD.competency_status = 'pending' OR added_only) OR NOT EXISTS (
       SELECT 1 FROM employment e WHERE e.id = OLD.employment_id AND e.tenant_id = OLD.tenant_id AND app.is_self_person(e.person_id))) THEN
    RAISE EXCEPTION 'Only this person can answer or submit their own competencies, and only until they submit.' USING ERRCODE = '42501';
  END IF;

  IF OLD.competency_status = 'submitted' AND NEW.competency_status = 'pending' THEN
    RAISE EXCEPTION 'A competency review only moves forward.' USING ERRCODE = '42501';
  END IF;

  calls_touched := new_calls IS DISTINCT FROM old_calls
    OR NEW.competency_manager_remark IS DISTINCT FROM OLD.competency_manager_remark
    OR NEW.competency_manager_sections IS DISTINCT FROM OLD.competency_manager_sections
    OR NEW.competency_status = 'reviewed';
  IF calls_touched AND (OLD.competency_status <> 'submitted' OR NOT coalesce(app.onehr_effective_reviewer(OLD.review_id), false)) THEN
    RAISE EXCEPTION 'Only this person''s manager can record competency calls, once they have submitted.' USING ERRCODE = '42501';
  END IF;
  IF OLD.competency_status = 'submitted' AND EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.competencies) s
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.competencies) o WHERE o->>'id' = s->>'id'))
    AND NOT (app.onehr_admin(OLD.company_id) AND app.onehr_cycle_admin(OLD.cycle_id) AND app.onehr_competency_add_open(OLD.review_id)) THEN
    RAISE EXCEPTION 'Only an administrator can add a competency once this person has submitted, and only before release.' USING ERRCODE = '42501';
  END IF;
  IF NOT (self_touched OR calls_touched) THEN RETURN NEW; END IF;

  IF NOT coalesce(app.assessment_review_participates(OLD.review_id), false) OR NOT EXISTS (
       SELECT 1 FROM performance_review p JOIN review_cycle c ON c.id = p.cycle_id AND c.tenant_id = p.tenant_id
         JOIN performance_onehr_cycle o ON o.cycle_id = c.id AND o.tenant_id = c.tenant_id
       WHERE p.id = OLD.review_id AND p.tenant_id = OLD.tenant_id AND p.closed_at IS NULL
         AND c.status IN ('open', 'calibration') AND coalesce((o.policy->'modules'->>'tm')::boolean, false)) THEN
    RAISE EXCEPTION 'This competency review is not open for changes.' USING ERRCODE = '42501';
  END IF;
  IF calls_touched AND NEW.competency_status <> 'reviewed' THEN
    RAISE EXCEPTION 'Competency calls are recorded when the review is locked.' USING ERRCODE = '42501';
  END IF;
  IF NEW.competency_status <> 'pending' AND (jsonb_array_length(NEW.competencies) = 0 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(NEW.competencies) s
       WHERE s->>'self' IS NULL OR (NEW.competency_status = 'reviewed' AND (s->>'manager' IS NULL OR s->>'addedOpen' = 'true')))) THEN
    RAISE EXCEPTION 'Every competency needs a rating first.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
