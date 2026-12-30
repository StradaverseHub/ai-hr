-- A draft belongs to the person who writes it, and a shared or submitted answer is changed by nobody but its
-- reopen action: development plan, career answers and KPI answers. The checks sit on the tables, so they hold
-- for every screen, job and direct query of the application role. The table owner (migrations, imports run as
-- the owner, and the narrow owner functions below) is not held by the plan and KPI guards.
-- Competency answers share the review row with KPI answers. Nothing here reads or limits a competency column.

-- Two saved values that differ only in empty keys (null, "", [], {}, false) are the same answer.
CREATE FUNCTION app.onehr_json_normal(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE jsonb_typeof(value)
  WHEN 'object' THEN (SELECT coalesce(jsonb_object_agg(e.key,app.onehr_json_normal(e.value)),'{}'::jsonb) FROM jsonb_each(value) e WHERE e.value NOT IN ('null'::jsonb,'""'::jsonb,'[]'::jsonb,'{}'::jsonb,'false'::jsonb))
  WHEN 'array' THEN (SELECT coalesce(jsonb_agg(app.onehr_json_normal(a.value) ORDER BY a.ordinality),'[]'::jsonb) FROM jsonb_array_elements(value) WITH ORDINALITY a)
  ELSE value END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_json_normal(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_json_normal(jsonb) TO ai_hr_app;--> statement-breakpoint

-- The plan year a review writes into: a Year-End review plans the year after it.
CREATE FUNCTION app.onehr_plan_year(wanted_review uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT extract(year FROM c.period_end)::integer+CASE WHEN o.policy->>'kind'='year_end' THEN 1 ELSE 0 END
 FROM performance_onehr_review r JOIN review_cycle c ON c.id=r.cycle_id LEFT JOIN performance_onehr_cycle o ON o.cycle_id=c.id
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_plan_year(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_plan_year(uuid) TO ai_hr_app;--> statement-breakpoint

-- Career answers are shared when the plan of the same year is. It runs once per row read, so the year is worked out
-- here by the rule of app.onehr_plan_year above, in one statement: change both together.
CREATE FUNCTION app.onehr_career_shared(wanted_employment uuid,wanted_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_onehr_review r JOIN review_cycle c ON c.id=r.cycle_id LEFT JOIN performance_onehr_cycle o ON o.cycle_id=c.id
  JOIN performance_onehr_plan p ON p.employment_id=wanted_employment AND p.tenant_id=r.tenant_id AND p.status<>'draft'
   AND p.plan_year=extract(year FROM c.period_end)::integer+CASE WHEN o.policy->>'kind'='year_end' THEN 1 ELSE 0 END
  WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_career_shared(uuid,uuid) FROM PUBLIC;--> statement-breakpoint

-- The development plan: the person at any status; reviewer and scoped administrator once it is shared.
ALTER POLICY onehr_plan_access ON performance_onehr_plan
 USING(tenant_id=app.current_tenant_id() AND (
  EXISTS(SELECT 1 FROM app.onehr_employment e WHERE e.id=performance_onehr_plan.employment_id AND e.tenant_id=performance_onehr_plan.tenant_id AND (app.is_self_person(e.person_id)
   OR performance_onehr_plan.status<>'draft' AND app.onehr_admin(e.company_id) AND EXISTS(SELECT 1 FROM performance_onehr_review r WHERE r.review_id=performance_onehr_plan.review_id AND r.tenant_id=e.tenant_id AND app.onehr_cycle_admin(r.cycle_id))))
  OR status<>'draft' AND app.assessment_plan_reviewer(id)))
 WITH CHECK(tenant_id=app.current_tenant_id() AND (
  EXISTS(SELECT 1 FROM app.onehr_employment e WHERE e.id=performance_onehr_plan.employment_id AND e.tenant_id=performance_onehr_plan.tenant_id AND (app.is_self_person(e.person_id)
   OR performance_onehr_plan.status<>'draft' AND app.onehr_admin(e.company_id) AND EXISTS(SELECT 1 FROM performance_onehr_review r WHERE r.review_id=performance_onehr_plan.review_id AND r.tenant_id=e.tenant_id AND app.onehr_cycle_admin(r.cycle_id))))
  OR status<>'draft' AND app.assessment_plan_reviewer(id)));--> statement-breakpoint

CREATE FUNCTION app.onehr_plan_privacy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE own boolean; g jsonb; was jsonb; progress constant text[]:=ARRAY['status','progressNote','progressAt','checkins'];
BEGIN
 IF pg_has_role(current_user,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID),'MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END IF;
 IF app.current_user_id() IS NULL THEN RAISE EXCEPTION 'A signed-in user is required to change a development plan'; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'A development plan is never deleted'; END IF;
 own:=EXISTS(SELECT 1 FROM app.onehr_employment e WHERE e.id=NEW.employment_id AND e.tenant_id=NEW.tenant_id AND app.is_self_person(e.person_id));
 IF TG_OP='INSERT' THEN
  IF NOT own THEN RAISE EXCEPTION 'Only the employee may write their development plan'; END IF;
  IF NEW.status NOT IN ('draft','shared') OR NEW.manager_comment<>'' OR NEW.conversation<>'' OR NEW.conversation_held_on IS NOT NULL OR NEW.acknowledged_at IS NOT NULL
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.goals) n WHERE coalesce(n.value->>'managerComment','')<>'' OR coalesce(n.value->>'editedByName','')<>'')
  THEN RAISE EXCEPTION 'A new development plan holds the employee''s own words only'; END IF;
  IF NEW.status='shared' THEN PERFORM pg_advisory_xact_lock(hashtextextended('career:'||NEW.employment_id,0)); END IF;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.tenant_id,NEW.employment_id,NEW.review_id,NEW.plan_year,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.employment_id,OLD.review_id,OLD.plan_year,OLD.created_at)
 THEN RAISE EXCEPTION 'Development plan identity is immutable'; END IF;
 IF OLD.status='draft' THEN
  IF NOT own THEN RAISE EXCEPTION 'Only the employee may write their development plan'; END IF;
  IF NEW.status NOT IN ('draft','shared') OR (NEW.manager_comment,NEW.conversation,NEW.conversation_held_on,NEW.acknowledged_at) IS DISTINCT FROM (OLD.manager_comment,OLD.conversation,OLD.conversation_held_on,OLD.acknowledged_at)
  THEN RAISE EXCEPTION 'The employee may only save or share their own draft'; END IF;
  FOR g IN SELECT n.value FROM jsonb_array_elements(NEW.goals) n LOOP
   SELECT o.value INTO was FROM jsonb_array_elements(OLD.goals) o WHERE o.value->>'id'=g->>'id' LIMIT 1;
   IF coalesce(g->>'managerComment','') NOT IN ('',coalesce(was->>'managerComment','')) OR coalesce(g->>'editedByName','') NOT IN ('',coalesce(was->>'editedByName',''))
   THEN RAISE EXCEPTION 'Only the plan reviewer may write a goal comment'; END IF;
  END LOOP;
  -- Sharing and the career profile take turns, under the lock the service takes for both.
  IF NEW.status='shared' THEN PERFORM pg_advisory_xact_lock(hashtextextended('career:'||NEW.employment_id,0)); END IF;
  RETURN NEW;
 END IF;
 -- Shared or closed.
 IF NEW.status='draft' THEN RAISE EXCEPTION 'A shared plan returns to draft only through the reopen action'; END IF;
 IF NEW.career IS DISTINCT FROM OLD.career THEN RAISE EXCEPTION 'The shared career plan is locked'; END IF;
 IF jsonb_array_length(NEW.goals)<>jsonb_array_length(OLD.goals) THEN RAISE EXCEPTION 'Shared development goals cannot be added or removed'; END IF;
 IF own THEN
  IF (NEW.status,NEW.manager_comment,NEW.conversation,NEW.conversation_held_on) IS DISTINCT FROM (OLD.status,OLD.manager_comment,OLD.conversation,OLD.conversation_held_on)
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(OLD.goals) WITH ORDINALITY o JOIN jsonb_array_elements(NEW.goals) WITH ORDINALITY n USING(ordinality)
    WHERE app.onehr_json_normal(o.value-progress) IS DISTINCT FROM app.onehr_json_normal(n.value-progress))
  THEN RAISE EXCEPTION 'The employee may only record progress on a shared plan'; END IF;
  IF NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at AND (OLD.status<>'closed' OR NEW.acknowledged_at IS NULL) THEN RAISE EXCEPTION 'Only a closed plan can be acknowledged'; END IF;
 ELSIF app.assessment_plan_reviewer(OLD.id) THEN
  IF NEW.acknowledged_at IS NOT NULL AND NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at THEN RAISE EXCEPTION 'Only the employee may acknowledge their plan'; END IF;
  -- A closed plan stays closed as agreed. A later talk may still be recorded, and then needs a new acknowledgement.
  IF OLD.status='closed' AND ((NEW.status,NEW.manager_comment) IS DISTINCT FROM (OLD.status,OLD.manager_comment) OR app.onehr_json_normal(NEW.goals)<>app.onehr_json_normal(OLD.goals))
  THEN RAISE EXCEPTION 'A closed plan is final'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(OLD.goals) WITH ORDINALITY o JOIN jsonb_array_elements(NEW.goals) WITH ORDINALITY n USING(ordinality) CROSS JOIN unnest(progress) k
   WHERE app.onehr_json_normal(jsonb_build_object('v',o.value->k)) IS DISTINCT FROM app.onehr_json_normal(jsonb_build_object('v',n.value->k)))
  THEN RAISE EXCEPTION 'Only the employee may record progress on a goal'; END IF;
 ELSE RAISE EXCEPTION 'Only the employee or the plan reviewer may change a shared plan'; END IF;
 RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_plan_privacy_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_plan_privacy_guard BEFORE INSERT OR UPDATE OR DELETE ON performance_onehr_plan FOR EACH ROW EXECUTE FUNCTION app.onehr_plan_privacy_guard();--> statement-breakpoint

-- Once any result of a review is with the employee, nothing of that review is reopened.
CREATE FUNCTION app.onehr_review_released(wanted_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_onehr_result x WHERE x.review_id=wanted_review)
  OR EXISTS(SELECT 1 FROM performance_assessment_release x WHERE x.review_id=wanted_review AND (x.performance_released_at IS NOT NULL OR x.potential_released_at IS NOT NULL OR x.talent_released_at IS NOT NULL OR x.feedback_released_at IS NOT NULL
   OR x.performance_leader_released_at IS NOT NULL OR x.potential_leader_released_at IS NOT NULL OR x.talent_leader_released_at IS NOT NULL))
  OR EXISTS(SELECT 1 FROM performance_assessment_rating_record x WHERE x.review_id=wanted_review AND x.frozen_at IS NOT NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_review_released(uuid) FROM PUBLIC;--> statement-breakpoint

-- The one way back to draft: a reason, a cycle still running, nothing released. It writes its own record, because
-- the administrator cannot read the draft it makes.
CREATE FUNCTION app.onehr_reopen_plan(wanted_plan uuid,expected_revision integer,reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p performance_onehr_plan; e record; cycle uuid; words text:=btrim(regexp_replace(coalesce(reason,''),'\s+',' ','g'));
BEGIN
 IF app.current_user_id() IS NULL OR app.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'A signed-in administrator is required to reopen a plan'; END IF;
 SELECT * INTO p FROM performance_onehr_plan WHERE id=wanted_plan AND tenant_id=app.current_tenant_id() FOR UPDATE;
 SELECT m.company_id,m.person_id INTO e FROM employment m WHERE m.id=p.employment_id AND m.tenant_id=p.tenant_id;
 SELECT r.cycle_id INTO cycle FROM performance_onehr_review r WHERE r.review_id=p.review_id AND r.tenant_id=p.tenant_id;
 IF p.id IS NULL OR app.onehr_admin(e.company_id) IS NOT TRUE OR app.onehr_cycle_admin(cycle) IS NOT TRUE THEN RAISE EXCEPTION 'Only a scoped Performance administrator may reopen a development plan'; END IF;
 IF app.is_self_person(e.person_id) THEN RAISE EXCEPTION 'Ask another administrator to reopen your plan.'; END IF;
 IF words='' OR length(words)>500 THEN RAISE EXCEPTION 'Give a reason of up to 500 characters.'; END IF;
 IF p.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'This plan changed. Refresh and try again.'; END IF;
 IF coalesce((SELECT c.status::text FROM review_cycle c WHERE c.id=cycle),'') NOT IN ('open','calibration') THEN RAISE EXCEPTION 'A development plan reopens only while its cycle is running.'; END IF;
 IF app.onehr_review_released(p.review_id) THEN RAISE EXCEPTION 'Results are already released, so the plan cannot be reopened.'; END IF;
 IF p.status='draft' THEN RAISE EXCEPTION 'This plan is already a draft'; END IF;
 UPDATE performance_onehr_plan SET status='draft',acknowledged_at=NULL,revision=revision+1 WHERE id=p.id;
 INSERT INTO domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,subject_employment_id,payload)
 VALUES(p.tenant_id,'onehr',p.id,'onehr.plan-reopened','user',app.current_user_id(),p.employment_id,jsonb_build_object('previousStatus',p.status,'planYear',p.plan_year,'reason',words));
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_reopen_plan(uuid,integer,text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_reopen_plan(uuid,integer,text) TO ai_hr_app;--> statement-breakpoint

-- What a scoped administrator may know of a draft: that it exists, its year and its state. Never a word of it.
CREATE FUNCTION app.onehr_plan_status_for_admin(wanted_employment uuid) RETURNS TABLE(id uuid,plan_year integer,status text,revision integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT p.id,p.plan_year,p.status,p.revision FROM performance_onehr_plan p JOIN employment e ON e.id=p.employment_id AND e.tenant_id=p.tenant_id
 JOIN performance_onehr_review r ON r.review_id=p.review_id AND r.tenant_id=p.tenant_id
 WHERE p.employment_id=wanted_employment AND p.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(e.person_id) AND app.onehr_admin(e.company_id) AND app.onehr_cycle_admin(r.cycle_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_plan_status_for_admin(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_plan_status_for_admin(uuid) TO ai_hr_app;--> statement-breakpoint

-- Career answers: the person always; the other readers once the plan is shared.
-- In plpgsql because it runs for each row read: its plans, and those of the functions it calls, are kept between rows.
CREATE FUNCTION app.assessment_career_access(wanted_employment uuid,wanted_review uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM employment e WHERE e.id=wanted_employment AND e.tenant_id=app.current_tenant_id() AND app.is_self_person(e.person_id)) THEN RETURN true; END IF;
 RETURN app.onehr_career_shared(wanted_employment,wanted_review) AND app.assessment_career_access(wanted_employment);
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.assessment_career_access(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.assessment_career_access(uuid,uuid) TO ai_hr_app;--> statement-breakpoint
ALTER POLICY assessment_career_profile_access ON performance_assessment_career_profile
 USING(tenant_id=app.current_tenant_id() AND app.assessment_career_access(employment_id,review_id))
 WITH CHECK(tenant_id=app.current_tenant_id() AND app.assessment_career_access(employment_id,review_id));--> statement-breakpoint
REVOKE DELETE ON performance_assessment_career_profile FROM ai_hr_app;--> statement-breakpoint

-- Restates app.assessment_career_validate (latest: 0667:515). The person writes their own row while it is open; a
-- manager comments once the plan is shared; nobody else writes it.
CREATE OR REPLACE FUNCTION app.assessment_career_validate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r performance_onehr_review; c review_cycle; own boolean; reviewer boolean; manager_placeholder boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('career:'||NEW.employment_id,0));
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=NEW.review_id AND tenant_id=NEW.tenant_id AND employment_id=NEW.employment_id;
 IF r.review_id IS NULL THEN RAISE EXCEPTION 'Invalid career profile reference'; END IF;
 IF TG_OP='UPDATE' AND (NEW.employment_id<>OLD.employment_id OR NEW.tenant_id<>OLD.tenant_id) THEN RAISE EXCEPTION 'Career profile identity is immutable'; END IF;
 SELECT * INTO c FROM review_cycle WHERE id=r.cycle_id;
 own:=EXISTS(SELECT 1 FROM employment e WHERE e.id=NEW.employment_id AND app.is_self_person(e.person_id));
 reviewer:=NOT own AND (app.onehr_effective_reviewer(r.review_id) OR app.onehr_moderator(r.review_id));
 manager_placeholder:=TG_OP='INSERT' AND reviewer AND NEW.career=jsonb_build_object('aspiration','','mobility',NULL,'mobilityNote','','targetProfileId',NULL,'selfProfileId',NULL);
 IF c.status NOT IN ('open','calibration') THEN RAISE EXCEPTION 'This career period is read-only'; END IF;
 IF (TG_OP='INSERT' OR NEW.career IS DISTINCT FROM OLD.career) AND NOT manager_placeholder THEN
  IF NOT own THEN RAISE EXCEPTION 'Only the employee may change their career aspirations'; END IF;
  IF TG_OP='UPDATE' AND nullif(btrim(OLD.career->>'mobility'),'') IS NOT NULL AND
   (nullif(btrim(OLD.career->>'aspiration'),'') IS NOT NULL OR nullif(btrim(OLD.career->>'aspirationNow'),'') IS NOT NULL OR nullif(btrim(OLD.career->>'aspirationLong'),'') IS NOT NULL)
   AND app.onehr_career_shared(NEW.employment_id,NEW.review_id) THEN RAISE EXCEPTION 'The shared career plan is locked'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND NEW.review_id<>OLD.review_id AND app.onehr_plan_year(NEW.review_id)<app.onehr_plan_year(OLD.review_id)
 THEN RAISE EXCEPTION 'A career profile cannot move to an earlier plan'; END IF;
 IF NOT own AND NOT reviewer THEN RAISE EXCEPTION 'Only the employee or the assigned manager may change a career profile'; END IF;
 IF reviewer AND NOT app.onehr_career_shared(NEW.employment_id,NEW.review_id) THEN RAISE EXCEPTION 'The employee must share the plan first'; END IF;
 IF TG_OP='UPDATE' AND (NEW.manager_comment IS DISTINCT FROM OLD.manager_comment OR NEW.manager_user_id IS DISTINCT FROM OLD.manager_user_id OR NEW.manager_comment_at IS DISTINCT FROM OLD.manager_comment_at) OR TG_OP='INSERT' AND (NEW.manager_comment<>'' OR NEW.manager_user_id IS NOT NULL OR NEW.manager_comment_at IS NOT NULL) THEN
  IF own OR NOT reviewer OR NEW.manager_user_id IS DISTINCT FROM app.current_user_id() THEN RAISE EXCEPTION 'Only the assigned manager may comment on a career profile'; END IF;
 END IF;
 RETURN NEW;
END $$;--> statement-breakpoint

-- Setting up a review needs one fact of the career answers, the person's own job profile, and no other word.
CREATE POLICY assessment_career_profile_owner_read ON performance_assessment_career_profile FOR SELECT TO PUBLIC
 USING(current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.performance_assessment_career_profile'::regclass)) AND tenant_id=app.current_tenant_id());--> statement-breakpoint
CREATE FUNCTION app.onehr_career_self_profile(wanted_employment uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT nullif(p.career->>'selfProfileId','') FROM performance_assessment_career_profile p JOIN employment e ON e.id=p.employment_id AND e.tenant_id=p.tenant_id
 WHERE p.employment_id=wanted_employment AND p.tenant_id=app.current_tenant_id() AND (app.is_self_person(e.person_id) OR app.onehr_admin(e.company_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_career_self_profile(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_career_self_profile(uuid) TO ai_hr_app;--> statement-breakpoint

-- KPI answers. How many approval steps of a line have been taken.
CREATE FUNCTION app.onehr_kpi_steps(line jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN jsonb_typeof(line->'approvalChain')='array' AND line->'approvalChain'<>'[]'::jsonb THEN line->'approvalChain'
  WHEN line->>'moderatorEmploymentId' IS NOT NULL THEN jsonb_build_array(jsonb_build_object('employmentId',line->>'moderatorEmploymentId')) ELSE '[]'::jsonb END
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_kpi_moderated(line jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(line->>'approvedActual','')<>'' OR coalesce(line->>'moderationRemark','')<>'' OR coalesce(line->>'locked','false')<>'false'
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(app.onehr_kpi_steps(line)) s WHERE coalesce(s.value->>'at','')<>'' OR coalesce(s.value->>'actual','')<>'' OR coalesce(s.value->>'remark','')<>'')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_kpi_steps(jsonb),app.onehr_kpi_moderated(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_kpi_steps(jsonb),app.onehr_kpi_moderated(jsonb) TO ai_hr_app;--> statement-breakpoint

CREATE FUNCTION app.onehr_kpi_answer_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE own boolean; administrator boolean; submitting boolean; after_submit boolean; filled boolean:=false; all_locked boolean;
 l record; o jsonb; n jsonb; os jsonb; ns jsonb; step integer; i integer;
 answers constant text[]:=ARRAY['actual','note','approvedActual','moderationRemark','locked','approvalChain','checkIn','moderatorEmploymentId','moderatorSource'];
 setting constant text[]:=ARRAY['setting','settingApprovals','settingRemark'];
BEGIN
 IF pg_has_role(current_user,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID),'MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.results_submitted_at IS NOT NULL OR coalesce(NEW.self_remark,'')<>'' OR NEW.submitted_proof<>'[]'::jsonb OR NEW.manager_performance IS NOT NULL OR NEW.manager_score IS NOT NULL
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.kpis) k WHERE coalesce(k.value->>'actual','')<>'' OR coalesce(k.value->>'note','')<>'' OR app.onehr_kpi_moderated(k.value)
     OR coalesce(k.value->'checkIn','null'::jsonb)<>'null'::jsonb OR coalesce(k.value->>'hrOwned','false')='true')
  THEN RAISE EXCEPTION 'A new review holds no KPI answers'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.kpis,NEW.results_submitted_at,NEW.self_remark,NEW.submitted_proof,NEW.manager_performance,NEW.manager_score) IS NOT DISTINCT FROM (OLD.kpis,OLD.results_submitted_at,OLD.self_remark,OLD.submitted_proof,OLD.manager_performance,OLD.manager_score) THEN RETURN NEW; END IF;
 IF app.current_user_id() IS NULL THEN RAISE EXCEPTION 'A signed-in user is required to change KPI results'; END IF;
 own:=EXISTS(SELECT 1 FROM app.onehr_employment e WHERE e.id=OLD.employment_id AND e.tenant_id=OLD.tenant_id AND app.is_self_person(e.person_id));
 administrator:=NOT own AND app.onehr_admin(OLD.company_id) AND app.onehr_cycle_admin(OLD.cycle_id);
 after_submit:=OLD.results_submitted_at IS NOT NULL;
 submitting:=NOT after_submit AND NEW.results_submitted_at IS NOT NULL;
 IF after_submit AND NEW.results_submitted_at IS DISTINCT FROM OLD.results_submitted_at THEN RAISE EXCEPTION 'Submitted KPI results return to the employee only through the reopen action'; END IF;
 IF submitting AND NOT own THEN RAISE EXCEPTION 'Only the employee may submit their KPI results'; END IF;
 IF (NEW.self_remark,NEW.submitted_proof) IS DISTINCT FROM (OLD.self_remark,OLD.submitted_proof) AND NOT submitting THEN RAISE EXCEPTION 'The employee''s remark and evidence are filed only with their submission'; END IF;

 IF NEW.kpis IS DISTINCT FROM OLD.kpis THEN
  IF (SELECT count(*)<>count(DISTINCT k.value->>'id') FROM jsonb_array_elements(NEW.kpis) k) THEN RAISE EXCEPTION 'KPI lines need their own IDs'; END IF;
  FOR l IN SELECT a.value AS was,b.value AS now FROM jsonb_array_elements(OLD.kpis) a FULL JOIN jsonb_array_elements(NEW.kpis) b ON a.value->>'id'=b.value->>'id' LOOP
   o:=l.was; n:=l.now;
   IF o IS NULL OR n IS NULL THEN
    IF after_submit OR submitting THEN RAISE EXCEPTION 'KPI lines cannot be added or removed once results are submitted'; END IF;
    IF n IS NULL THEN
     IF app.onehr_kpi_moderated(o) THEN RAISE EXCEPTION 'A moderated KPI cannot be removed'; END IF;
    ELSIF coalesce(n->>'actual','')<>'' OR coalesce(n->>'note','')<>'' OR n->'checkIn' IS NOT NULL AND n->'checkIn'<>'null'::jsonb OR app.onehr_kpi_moderated(n) THEN RAISE EXCEPTION 'A new KPI holds no answer'; END IF;
    CONTINUE;
   END IF;
   CONTINUE WHEN app.onehr_json_normal(o)=app.onehr_json_normal(n);
   os:=app.onehr_kpi_steps(o); ns:=app.onehr_kpi_steps(n);

   -- Group People fill a company-owned KPI in one step: figure, note and lock together.
   IF administrator AND NOT app.onehr_kpi_moderated(o) AND coalesce(n->>'hrOwned','false')='true' AND coalesce(n->>'locked','false')='true' AND coalesce(n->>'actual','')<>'' THEN
    IF coalesce(o->>'hrOwned','false')<>'true' AND coalesce(o->>'actual','')||coalesce(o->>'note','')<>'' THEN RAISE EXCEPTION 'An employee''s own KPI answer cannot be replaced'; END IF;
    IF n->'actual' IS DISTINCT FROM n->'approvedActual' OR n->>'setting' IS DISTINCT FROM 'approved' OR app.onehr_json_normal(os)<>app.onehr_json_normal(ns) OR n->'checkIn' IS DISTINCT FROM o->'checkIn'
     OR app.onehr_json_normal(o-answers-setting-'hrOwned'::text)<>app.onehr_json_normal(n-answers-setting-'hrOwned'::text) THEN RAISE EXCEPTION 'A company-owned KPI is filled with its figure and note only'; END IF;
    filled:=true; CONTINUE;
   END IF;

   IF coalesce(o->>'locked','false')='true' THEN RAISE EXCEPTION 'A locked KPI result is final'; END IF;
   IF n->'checkIn' IS DISTINCT FROM o->'checkIn' AND NOT own THEN RAISE EXCEPTION 'Only the employee may write their KPI check-in'; END IF;
   IF (coalesce(o->>'actual',''),coalesce(o->>'note','')) IS DISTINCT FROM (coalesce(n->>'actual',''),coalesce(n->>'note','')) THEN
    IF NOT own OR coalesce(o->>'hrOwned','false')='true' OR coalesce(n->>'hrOwned','false')='true' THEN RAISE EXCEPTION 'Only the employee may answer their KPIs'; END IF;
    IF NOT submitting AND (after_submit OR coalesce(n->>'actual','')||coalesce(n->>'note','')<>'') THEN RAISE EXCEPTION 'KPI answers are filed with the submission and then final'; END IF;
   END IF;
   IF (after_submit OR submitting) AND app.onehr_json_normal(o-answers)<>app.onehr_json_normal(n-answers) THEN RAISE EXCEPTION 'A submitted KPI cannot be redefined'; END IF;

   IF app.onehr_kpi_moderated(o) IS DISTINCT FROM app.onehr_kpi_moderated(n) OR app.onehr_kpi_moderated(o)
    AND (o->'approvedActual',o->'moderationRemark',o->'locked',app.onehr_json_normal(os)) IS DISTINCT FROM (n->'approvedActual',n->'moderationRemark',n->'locked',app.onehr_json_normal(ns)) THEN
    -- One approver takes the one step that is theirs now; earlier steps stay as they are.
    IF NOT after_submit THEN RAISE EXCEPTION 'A KPI is moderated only after its results are submitted'; END IF;
    IF own OR app.onehr_moderator(OLD.review_id,(o->>'id')::uuid) IS NOT TRUE THEN RAISE EXCEPTION 'Only the KPI''s current approver may moderate it'; END IF;
    IF jsonb_array_length(os)<>jsonb_array_length(ns) OR (o->>'moderatorEmploymentId',o->>'moderatorSource') IS DISTINCT FROM (n->>'moderatorEmploymentId',n->>'moderatorSource') THEN RAISE EXCEPTION 'KPI approvers cannot change during moderation'; END IF;
    step:=NULL;
    FOR i IN 0..jsonb_array_length(os)-1 LOOP
     IF step IS NULL AND coalesce(os->i->>'at','')='' THEN
      step:=i;
      IF os->i->>'employmentId' IS DISTINCT FROM ns->i->>'employmentId' OR coalesce(ns->i->>'at','')='' THEN RAISE EXCEPTION 'KPI approval steps are taken in order'; END IF;
     ELSIF app.onehr_json_normal(os->i)<>app.onehr_json_normal(ns->i) THEN RAISE EXCEPTION 'KPI approval steps are taken in order'; END IF;
    END LOOP;
    IF step IS NULL OR app.onehr_json_normal(jsonb_build_object('v',n->'approvedActual')) IS DISTINCT FROM app.onehr_json_normal(jsonb_build_object('v',ns->step->'actual'))
     OR coalesce(n->>'locked','false')::boolean IS DISTINCT FROM (step=jsonb_array_length(ns)-1) THEN RAISE EXCEPTION 'A KPI result follows its latest approval step'; END IF;
   ELSIF after_submit OR submitting THEN
    IF (app.onehr_json_normal(os),o->>'moderatorEmploymentId',o->>'moderatorSource') IS DISTINCT FROM (app.onehr_json_normal(ns),n->>'moderatorEmploymentId',n->>'moderatorSource')
     AND (NOT administrator OR app.onehr_kpi_moderated(o)) THEN RAISE EXCEPTION 'Only an administrator may assign KPI approvers after submission'; END IF;
   END IF;
  END LOOP;
 END IF;

 IF (NEW.manager_performance,NEW.manager_score) IS DISTINCT FROM (OLD.manager_performance,OLD.manager_score) THEN
  IF OLD.manager_performance IS NOT NULL OR OLD.manager_score IS NOT NULL THEN RAISE EXCEPTION 'A confirmed performance rating is final'; END IF;
  SELECT coalesce(bool_and(coalesce(k.value->>'locked','false')='true'),false) INTO all_locked FROM jsonb_array_elements(NEW.kpis) k;
  IF NOT all_locked OR NEW.results_submitted_at IS NULL THEN RAISE EXCEPTION 'A performance rating follows the last KPI approval'; END IF;
  IF NOT (submitting AND own OR after_submit AND NOT own AND (app.onehr_manager(OLD.review_id) OR app.onehr_effective_reviewer(OLD.review_id) OR app.onehr_moderator(OLD.review_id) OR filled))
  THEN RAISE EXCEPTION 'Only the assigned approvers may confirm a performance rating'; END IF;
 END IF;
 RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_kpi_answer_guard() FROM PUBLIC;--> statement-breakpoint
-- Named to run after every older guard, so an archived or submitted review keeps its own refusal and this one checks the final row.
CREATE TRIGGER zz_onehr_kpi_answer_guard BEFORE INSERT OR UPDATE ON performance_onehr_review FOR EACH ROW EXECUTE FUNCTION app.onehr_kpi_answer_guard();--> statement-breakpoint

-- The reopen action hands words back into their writers' private drafts; only the table owner may do that.
CREATE POLICY assessment_draft_reopen_seed ON performance_assessment_draft FOR INSERT TO PUBLIC
 WITH CHECK(current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.performance_assessment_draft'::regclass))
  AND tenant_id=app.current_tenant_id() AND kind IN ('results','moderation') AND context_id=review_id);--> statement-breakpoint

-- 0540's link check, with one step more: the submitted file list may empty when the submission itself is taken back.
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
   (SELECT coalesce(jsonb_agg(c-ARRAY['self','selfRemark','manager','managerRemark'] ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(n->'competencies') WITH ORDINALITY q(c,i)) IS DISTINCT FROM
   (SELECT coalesce(jsonb_agg(c-ARRAY['self','selfRemark','manager','managerRemark'] ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(o->'competencies') WITH ORDINALITY q(c,i))) THEN
   IF NOT app.onehr_cycle_admin(r.cycle_id) OR app.assessment_competency_started(r.id) THEN RAISE EXCEPTION 'Only HR can replace an unstarted competency assignment'; END IF;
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
   IF o->>'results_submitted_at' IS NOT NULL THEN RAISE EXCEPTION 'Submitted KPI proof is immutable'; END IF;
   IF jsonb_typeof(n->'submitted_proof') IS DISTINCT FROM 'array' OR n->>'results_submitted_at' IS NULL THEN RAISE EXCEPTION 'Proof belongs to a confirmed result'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(n->'submitted_proof') proof WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(app.assessment_kpi_file_links((n->>'review_id')::uuid)) available WHERE available->>'attachmentId'=proof->>'attachmentId' AND available->>'kpiId'=proof->>'kpiId')) THEN RAISE EXCEPTION 'Only available KPI proof can be confirmed'; END IF;
  END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND (n->'company_id' IS DISTINCT FROM o->'company_id' OR n->'grade' IS DISTINCT FROM o->'grade') THEN RAISE EXCEPTION 'assessment opening snapshot is immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_review' AND n->'statements' IS DISTINCT FROM o->'statements' AND (NOT app.is_group_admin() OR n->'statements' IS DISTINCT FROM (SELECT app.assessment_framework_statements(cfg.policy,n->>'grade') FROM performance_onehr_cycle cfg WHERE cfg.cycle_id=r.cycle_id AND cfg.tenant_id=tid)) THEN RAISE EXCEPTION 'Only the current cycle framework can update leadership questions'; END IF;
  IF TG_TABLE_NAME='performance_onehr_cycle' AND ((n->'policy'->'framework') IS DISTINCT FROM (o->'policy'->'framework') OR (n->'policy'->'leadershipPrinciples') IS DISTINCT FROM (o->'policy'->'leadershipPrinciples')) AND NOT app.is_group_admin() THEN RAISE EXCEPTION 'Only group HR may change the leadership framework'; END IF;
  IF TG_TABLE_NAME='performance_onehr_cycle' AND n->'participation_opened_on' IS DISTINCT FROM o->'participation_opened_on' AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status<>'draft') THEN RAISE EXCEPTION 'Participation opening date is immutable'; END IF;
  IF TG_TABLE_NAME='performance_onehr_cycle' AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status<>'draft') AND ((n->'policy')-ARRAY['windows','modules','profiles','skills','careerRoutes','framework','leadershipPrinciples'] IS DISTINCT FROM (o->'policy')-ARRAY['windows','modules','profiles','skills','careerRoutes','framework','leadershipPrinciples'] OR EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status='closed')) THEN RAISE EXCEPTION 'An opened assessment policy is immutable; only active deadlines, module switches, frameworks and job catalogues can change'; END IF;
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
  IF TG_TABLE_NAME='performance_onehr_review' AND EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=rid) THEN RAISE EXCEPTION 'A finalized assessment review is immutable'; END IF;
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
END $$;--> statement-breakpoint

-- The one way back for submitted KPI results: open cycle, a reason, nothing released. The person's answers go to
-- their private draft, each approver's decisions to theirs. Company-owned KPIs, evidence files and
-- their links stay; the submitted file list goes to the draft too, and the next submission lists it afresh.
CREATE FUNCTION app.onehr_reopen_kpi_results(wanted_review uuid,expected_revision integer,reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r performance_onehr_review; person uuid; holder uuid; words text:=btrim(regexp_replace(coalesce(reason,''),'\s+',' ','g')); lines jsonb; s record; kept integer:=0;
BEGIN
 IF app.current_user_id() IS NULL OR app.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'A signed-in administrator is required to reopen KPI results'; END IF;
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF r.review_id IS NULL OR app.onehr_admin(r.company_id) IS NOT TRUE OR app.onehr_cycle_admin(r.cycle_id) IS NOT TRUE THEN RAISE EXCEPTION 'Only a scoped Performance administrator may reopen KPI results'; END IF;
 SELECT e.person_id INTO person FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id;
 IF app.is_self_person(person) THEN RAISE EXCEPTION 'Ask another administrator to reopen your KPI results.'; END IF;
 IF words='' OR length(words)>500 THEN RAISE EXCEPTION 'Give a reason of up to 500 characters.'; END IF;
 IF (SELECT c.status FROM review_cycle c WHERE c.id=r.cycle_id) IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'KPI results reopen only in an open cycle.'; END IF;
 IF r.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'This review changed. Refresh and try again.'; END IF;
 IF r.results_submitted_at IS NULL THEN RAISE EXCEPTION 'These KPI results are not submitted.'; END IF;
 IF app.onehr_review_released(r.review_id) THEN RAISE EXCEPTION 'Results are already released, so they cannot be reopened.'; END IF;
 SELECT u.id INTO holder FROM app_user u WHERE u.person_id=person AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL ORDER BY u.id LIMIT 1;
 IF holder IS NULL THEN RAISE EXCEPTION 'This person has no active account to return the results to.'; END IF;

 SELECT coalesce(jsonb_agg(jsonb_build_object('id',k.value->>'id','actual',k.value->'actual','note',coalesce(k.value->>'note','')) ORDER BY k.ordinality),'[]'::jsonb) INTO lines
 FROM jsonb_array_elements(r.kpis) WITH ORDINALITY k WHERE coalesce(k.value->>'hrOwned','false')<>'true';
 INSERT INTO performance_assessment_draft(tenant_id,review_id,actor_user_id,kind,context_id,payload,review_revision)
 VALUES(r.tenant_id,r.review_id,holder,'results',r.review_id,jsonb_build_object('kind','results','lines',lines,'remark',coalesce(r.self_remark,''))
  ||CASE WHEN r.submitted_proof<>'[]'::jsonb THEN jsonb_build_object('proof',r.submitted_proof) ELSE '{}'::jsonb END,r.revision+1)
 ON CONFLICT DO NOTHING;
 -- An older unsent draft in the way must never swallow the submitted answers.
 IF NOT FOUND THEN RAISE EXCEPTION 'An older unsent draft of these KPI results is still saved, so they cannot be reopened.'; END IF;
 FOR s IN SELECT u.id AS approver,jsonb_agg(jsonb_build_object('id',k.value->>'id','actual',c.value->'actual','note',coalesce(c.value->>'remark','')) ORDER BY k.ordinality) AS decided
  FROM jsonb_array_elements(r.kpis) WITH ORDINALITY k CROSS JOIN LATERAL jsonb_array_elements(app.onehr_kpi_steps(k.value)) c
  JOIN employment e ON e.id=(c.value->>'employmentId')::uuid AND e.tenant_id=r.tenant_id JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL
  WHERE coalesce(k.value->>'hrOwned','false')<>'true' AND coalesce(c.value->>'at','')<>'' GROUP BY u.id LOOP
  INSERT INTO performance_assessment_draft(tenant_id,review_id,actor_user_id,kind,context_id,payload,review_revision)
  VALUES(r.tenant_id,r.review_id,s.approver,'moderation',r.review_id,jsonb_build_object('kind','moderation','lines',s.decided,'remark',''),r.revision+1) ON CONFLICT DO NOTHING;
  -- An approver's own later draft stays; the event counts the decisions not returned to one.
  IF NOT FOUND THEN kept:=kept+1; END IF;
 END LOOP;

 UPDATE performance_onehr_review SET results_submitted_at=NULL,self_remark='',submitted_proof='[]'::jsonb,manager_performance=NULL,manager_score=NULL,revision=revision+1,
  kpis=coalesce((SELECT jsonb_agg(CASE WHEN coalesce(k.value->>'hrOwned','false')='true' THEN k.value ELSE k.value||jsonb_build_object('actual',NULL,'note','','approvedActual',NULL,'moderationRemark','','locked',false)
   ||CASE WHEN jsonb_typeof(k.value->'approvalChain')='array' THEN jsonb_build_object('approvalChain',(SELECT coalesce(jsonb_agg(c.value||jsonb_build_object('actual',NULL,'remark','','at',NULL) ORDER BY c.ordinality),'[]'::jsonb)
    FROM jsonb_array_elements(k.value->'approvalChain') WITH ORDINALITY c)) ELSE '{}'::jsonb END END ORDER BY k.ordinality) FROM jsonb_array_elements(r.kpis) WITH ORDINALITY k),'[]'::jsonb)
 WHERE review_id=r.review_id;
 INSERT INTO domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,subject_employment_id,payload)
 VALUES(r.tenant_id,'onehr',r.review_id,'onehr.results-reopened','user',app.current_user_id(),r.employment_id,jsonb_build_object('reason',words,'submittedAt',r.results_submitted_at,'approverDraftsKept',kept));
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_reopen_kpi_results(uuid,integer,text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_reopen_kpi_results(uuid,integer,text) TO ai_hr_app;
