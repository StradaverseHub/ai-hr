-- A KPI line or competency given to someone after they submitted is theirs to answer on its own.
-- `addedOpen` on the line marks it. The database sets and clears the mark, whoever writes the row.
CREATE FUNCTION app.onehr_added_item_open(p_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.performance_onehr_review r
    JOIN public.performance_review p ON p.id = r.review_id AND p.tenant_id = r.tenant_id
    JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = r.tenant_id
    WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND p.closed_at IS NULL AND c.status IN ('open', 'calibration')
      AND app.assessment_review_participates(r.review_id)
      AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id = r.review_id AND f.tenant_id = r.tenant_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_added_item_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_added_item_open(uuid) TO ai_hr_app;--> statement-breakpoint
-- The approver of a line added after submission: the person's line manager, unless that rules itself out.
CREATE FUNCTION app.onehr_added_line_approver(p_review uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.id FROM public.performance_review p
    JOIN public.employment sub ON sub.id = p.employment_id AND sub.tenant_id = p.tenant_id
    JOIN public.employment m ON m.id = p.reviewer_employment_id AND m.tenant_id = p.tenant_id
    CROSS JOIN LATERAL (SELECT app.onehr_chair_state() AS s) seat
  WHERE p.id = p_review AND p.tenant_id = app.current_tenant_id() AND m.person_id <> sub.person_id
    AND (m.terminated_on IS NULL OR m.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    AND (coalesce((seat.s->>'moderate')::boolean, false) OR m.id::text IS DISTINCT FROM seat.s->>'chair')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_added_line_approver(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION app.onehr_added_item_stamp() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE after_results boolean := false; after_competencies boolean := false; old_kpis jsonb := '[]'; old_competencies jsonb := '[]'; approver uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    after_results := OLD.results_submitted_at IS NOT NULL AND NEW.results_submitted_at IS NOT NULL;
    after_competencies := OLD.competency_status = 'submitted' AND NEW.competency_status = 'submitted';
    old_kpis := OLD.kpis; old_competencies := OLD.competencies;
  END IF;
  IF jsonb_array_length(NEW.kpis) > 0 AND (after_results OR NEW.kpis @> '[{"addedOpen":true}]' OR NEW.kpis @> '[{"addedOpen":false}]') THEN
    IF after_results AND EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.kpis) n WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(old_kpis) o WHERE o->>'id' = n->>'id')) THEN
      approver := app.onehr_added_line_approver(NEW.review_id);
    END IF;
    SELECT jsonb_agg(CASE
        WHEN NOT after_results OR coalesce(n->>'hrOwned', '') = 'true' OR coalesce(n->>'actual', '') <> '' THEN n - 'addedOpen'
        WHEN o IS NULL THEN n || jsonb_build_object('addedOpen', true, 'setting', 'approved', 'moderatorEmploymentId', approver, 'moderatorSource', 'line',
          'approvalChain', CASE WHEN approver IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('employmentId', approver, 'actual', NULL, 'remark', '', 'at', NULL)) END)
        WHEN o->>'addedOpen' = 'true' THEN n || '{"addedOpen":true}'
        ELSE n - 'addedOpen' END ORDER BY i)
      INTO NEW.kpis FROM jsonb_array_elements(NEW.kpis) WITH ORDINALITY lines(n, i)
      LEFT JOIN LATERAL (SELECT prior AS o FROM jsonb_array_elements(old_kpis) prior WHERE prior->>'id' = n->>'id' LIMIT 1) was ON true;
  END IF;
  IF jsonb_array_length(NEW.competencies) > 0 AND (after_competencies OR NEW.competencies @> '[{"addedOpen":true}]' OR NEW.competencies @> '[{"addedOpen":false}]')
    -- A lock over an open item is refused by the guard, so the mark stays for it to see.
    AND NOT (TG_OP = 'UPDATE' AND NEW.competency_status = 'reviewed') THEN
    SELECT jsonb_agg(CASE WHEN after_competencies AND (s->>'self' IS NULL AND o IS NULL OR o->>'addedOpen' = 'true' AND (s->>'self' IS NULL OR s->>'addedOpen' = 'true')) THEN s || '{"addedOpen":true}' ELSE s - 'addedOpen' END ORDER BY i)
      INTO NEW.competencies FROM jsonb_array_elements(NEW.competencies) WITH ORDINALITY list(s, i)
      LEFT JOIN LATERAL (SELECT prior AS o FROM jsonb_array_elements(old_competencies) prior WHERE prior->>'id' = s->>'id' LIMIT 1) was ON true;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_added_item_stamp() FROM PUBLIC;--> statement-breakpoint
-- Named to run before every other check on the row.
CREATE TRIGGER aa_onehr_added_item_stamp BEFORE INSERT OR UPDATE ON performance_onehr_review FOR EACH ROW EXECUTE FUNCTION app.onehr_added_item_stamp();--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_kpi_answer_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE own boolean; administrator boolean; submitting boolean; after_submit boolean; filled boolean:=false; answered text[]:=ARRAY[]::text[]; all_locked boolean;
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
 IF NOT submitting AND (NEW.self_remark IS DISTINCT FROM OLD.self_remark OR NEW.submitted_proof IS DISTINCT FROM OLD.submitted_proof AND NOT (after_submit AND own AND OLD.kpis @> '[{"addedOpen":true}]')) THEN RAISE EXCEPTION 'The employee''s remark and evidence are filed only with their submission'; END IF;

 IF NEW.kpis IS DISTINCT FROM OLD.kpis THEN
  IF (SELECT count(*)<>count(DISTINCT k.value->>'id') FROM jsonb_array_elements(NEW.kpis) k) THEN RAISE EXCEPTION 'KPI lines need their own IDs'; END IF;
  FOR l IN SELECT a.value AS was,b.value AS now FROM jsonb_array_elements(OLD.kpis) a FULL JOIN jsonb_array_elements(NEW.kpis) b ON a.value->>'id'=b.value->>'id' LOOP
   o:=l.was; n:=l.now;
   IF o IS NULL OR n IS NULL THEN
    -- An administrator may still give a line after submission; the row's first trigger marks it as the person's to answer.
    IF submitting OR after_submit AND NOT (o IS NULL AND administrator AND coalesce(n->>'addedOpen','')='true' AND OLD.manager_performance IS NULL AND app.onehr_added_item_open(OLD.review_id))
    THEN RAISE EXCEPTION 'KPI lines cannot be added or removed once results are submitted'; END IF;
    IF n IS NULL THEN
     IF app.onehr_kpi_moderated(o) THEN RAISE EXCEPTION 'A moderated KPI cannot be removed'; END IF;
    ELSIF coalesce(n->>'actual','')<>'' OR coalesce(n->>'note','')<>'' OR n->'checkIn' IS NOT NULL AND n->'checkIn'<>'null'::jsonb OR app.onehr_kpi_moderated(n) THEN RAISE EXCEPTION 'A new KPI holds no answer'; END IF;
    CONTINUE;
   END IF;
   CONTINUE WHEN app.onehr_json_normal(o)=app.onehr_json_normal(n);
   os:=app.onehr_kpi_steps(o); ns:=app.onehr_kpi_steps(n);

   -- After submission the person answers only a line added since, with its figure and note and nothing else.
   IF after_submit AND own AND coalesce(o->>'addedOpen','')='true' THEN
    IF coalesce(n->>'actual','')='' OR n ? 'addedOpen' OR OLD.manager_performance IS NOT NULL OR NOT app.onehr_added_item_open(OLD.review_id)
     OR app.onehr_json_normal(o-ARRAY['actual','note','addedOpen'])<>app.onehr_json_normal(n-ARRAY['actual','note','addedOpen']) THEN RAISE EXCEPTION 'Only a KPI added after submission can be answered, with its result and note'; END IF;
    answered:=answered||(o->>'id'); CONTINUE;
   END IF;

   -- Group People fill a company-owned KPI in one step: figure, note and lock together.
   IF administrator AND NOT app.onehr_kpi_moderated(o) AND coalesce(n->>'hrOwned','false')='true' AND coalesce(n->>'locked','false')='true' AND coalesce(n->>'actual','')<>'' THEN
    IF coalesce(o->>'hrOwned','false')<>'true' AND coalesce(o->>'actual','')||coalesce(o->>'note','')<>'' THEN RAISE EXCEPTION 'An employee''s own KPI answer cannot be replaced'; END IF;
    IF n->'actual' IS DISTINCT FROM n->'approvedActual' OR n->>'setting' IS DISTINCT FROM 'approved' OR app.onehr_json_normal(os)<>app.onehr_json_normal(ns) OR n->'checkIn' IS DISTINCT FROM o->'checkIn'
     OR app.onehr_json_normal(o-answers-setting-'hrOwned'::text-'addedOpen'::text)<>app.onehr_json_normal(n-answers-setting-'hrOwned'::text-'addedOpen'::text) THEN RAISE EXCEPTION 'A company-owned KPI is filled with its figure and note only'; END IF;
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
 IF cardinality(answered)>0 AND NEW.kpis @> '[{"addedOpen":true}]' THEN RAISE EXCEPTION 'Every KPI added after submission is answered together'; END IF;
 IF after_submit AND NEW.submitted_proof IS DISTINCT FROM OLD.submitted_proof AND (NOT NEW.submitted_proof @> OLD.submitted_proof
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.submitted_proof) p WHERE NOT OLD.submitted_proof @> jsonb_build_array(p.value) AND NOT coalesce(p.value->>'kpiId','')=ANY(answered)))
 THEN RAISE EXCEPTION 'Files filed with a submission are final'; END IF;

 IF (NEW.manager_performance,NEW.manager_score) IS DISTINCT FROM (OLD.manager_performance,OLD.manager_score) THEN
  IF OLD.manager_performance IS NOT NULL OR OLD.manager_score IS NOT NULL THEN RAISE EXCEPTION 'A confirmed performance rating is final'; END IF;
  SELECT coalesce(bool_and(coalesce(k.value->>'locked','false')='true'),false) INTO all_locked FROM jsonb_array_elements(NEW.kpis) k;
  IF NOT all_locked OR NEW.results_submitted_at IS NULL THEN RAISE EXCEPTION 'A performance rating follows the last KPI approval'; END IF;
  IF NOT (submitting AND own OR after_submit AND NOT own AND (app.onehr_manager(OLD.review_id) OR app.onehr_effective_reviewer(OLD.review_id) OR app.onehr_moderator(OLD.review_id) OR filled))
  THEN RAISE EXCEPTION 'Only the assigned approvers may confirm a performance rating'; END IF;
 END IF;
 RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_moderator(wanted_review uuid,wanted_kpi uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_onehr_review r JOIN performance_review pr ON pr.id=r.review_id JOIN employment sub ON sub.id=r.employment_id JOIN app_user u ON u.id=app.current_user_id() AND u.tenant_id=r.tenant_id CROSS JOIN LATERAL jsonb_array_elements(r.kpis) k CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_array_length(coalesce(k->'approvalChain','[]'::jsonb))>0 THEN k->'approvalChain' ELSE jsonb_build_array(jsonb_build_object('employmentId',k->>'moderatorEmploymentId','at',NULL)) END) WITH ORDINALITY step(v,idx) JOIN employment m ON m.id=(step.v->>'employmentId')::uuid AND m.tenant_id=r.tenant_id AND m.person_id=u.person_id
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND (wanted_kpi IS NULL OR k->>'id'=wanted_kpi::text AND coalesce(k->>'addedOpen','')<>'true' AND coalesce((k->>'locked')::boolean,false)=false AND step.v->>'at' IS NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(k->'approvalChain','[]'::jsonb)) WITH ORDINALITY earlier(v,idx) WHERE earlier.idx<step.idx AND earlier.v->>'at' IS NULL)) AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND sub.person_id<>m.person_id AND NOT app.assessment_unit_excluded(r.cycle_id,m.id) AND (m.terminated_on IS NULL OR m.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AND (k->>'moderatorSource'='matrix' OR m.id=pr.reviewer_employment_id OR EXISTS(SELECT 1 FROM reporting_line l WHERE l.subordinate_employment_id=sub.id AND l.manager_employment_id=m.id AND l.line_type IN ('functional','project','dotted') AND l.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (l.valid_to IS NULL OR l.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AND l.superseded_at IS NULL)))
$$;--> statement-breakpoint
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
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_file_lock_proof(wanted_review uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE wanted performance_onehr_review%ROWTYPE; proof jsonb;
BEGIN
 SELECT r.* INTO wanted FROM performance_onehr_review r JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id JOIN performance_onehr_cycle cfg ON cfg.cycle_id=r.cycle_id AND cfg.tenant_id=r.tenant_id JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND (r.results_submitted_at IS NULL OR r.kpis @> '[{"addedOpen":true}]') AND c.status IN ('open','calibration') AND coalesce((cfg.policy->'modules'->>'evidence')::boolean,false) AND app.is_self_person(e.person_id) AND app.onehr_review_header(r.review_id) IS NOT NULL AND app.assessment_review_participates(r.review_id) FOR UPDATE OF r;
 IF wanted.review_id IS NULL THEN RAISE EXCEPTION 'KPI proof is not assigned to you for confirmation'; END IF;
 proof:=app.assessment_kpi_file_links(wanted_review);
 PERFORM 1 FROM performance_attachment a WHERE a.tenant_id=wanted.tenant_id AND a.id IN(SELECT (p->>'attachmentId')::uuid FROM jsonb_array_elements(proof) p) ORDER BY a.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(proof) p WHERE NOT EXISTS(SELECT 1 FROM performance_attachment a WHERE a.id=(p->>'attachmentId')::uuid AND a.tenant_id=wanted.tenant_id AND a.removed_at IS NULL)) THEN RAISE EXCEPTION 'Supporting proof changed before confirmation; retry with the current files'; END IF;
 RETURN proof;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_file_removable(wanted_file uuid) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_attachment a JOIN performance_onehr_evidence e ON e.id=a.evidence_id AND e.tenant_id=a.tenant_id
 WHERE a.id=wanted_file AND a.tenant_id=app.current_tenant_id() AND a.removed_at IS NULL AND a.uploaded_by_user_id=app.current_user_id() AND e.author_user_id=app.current_user_id()
  AND (e.state='draft' OR e.state='shared' AND e.kind='recognition') AND app.assessment_file_write(a.review_id,a.evidence_id,a.uploaded_by_user_id)
  AND NOT EXISTS(SELECT 1 FROM performance_onehr_review target WHERE target.tenant_id=e.tenant_id AND target.employment_id=e.employment_id AND target.results_submitted_at IS NOT NULL AND target.submitted_proof @> jsonb_build_array(jsonb_build_object('attachmentId',a.id::text)))
  AND NOT EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.tenant_id=e.tenant_id AND f.employment_id=e.employment_id AND f.result->'provenance'->'attachments' @> jsonb_build_array(jsonb_build_object('id',a.id::text)))
  AND NOT EXISTS(SELECT 1 FROM performance_assessment_attachment_link l JOIN performance_onehr_review target ON target.review_id=l.review_id AND target.tenant_id=l.tenant_id WHERE l.attachment_id=a.id AND (target.results_submitted_at IS NOT NULL AND NOT target.kpis @> jsonb_build_array(jsonb_build_object('id',l.kpi_id::text,'addedOpen',true)) OR EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=target.review_id AND f.tenant_id=target.tenant_id)))
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(e.links) link JOIN performance_onehr_review target ON target.employment_id=e.employment_id AND target.tenant_id=e.tenant_id CROSS JOIN LATERAL jsonb_array_elements(target.kpis) k WHERE link->>'kind'='kpi' AND link->>'id'=k->>'id' AND (target.results_submitted_at IS NOT NULL AND coalesce(k->>'addedOpen','')<>'true' OR EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=target.review_id AND f.tenant_id=target.tenant_id))))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_review_task_facts(wanted_review uuid) RETURNS TABLE(cycle_id uuid,employment_id uuid,kpis jsonb,competencies_assigned boolean,competency_status text,results_submitted boolean,manager_rated boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT r.cycle_id,r.employment_id,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('addedOpen',coalesce(k->>'addedOpen','')='true','hrOwned',coalesce((k->>'hrOwned')::boolean,false),'setting',k->'setting','locked',k->'locked','moderatorEmploymentId',k->'moderatorEmploymentId',
    'checkIn',k->'checkIn' IS NOT NULL AND k->'checkIn'<>'null'::jsonb,
    'approvalChain',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',step->'employmentId','at',step->'at') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'approvalChain','[]'::jsonb)) WITH ORDINALITY q(step,i)),
    'settingApprovals',(SELECT coalesce(jsonb_agg(jsonb_build_object('action',step->'action') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'settingApprovals','[]'::jsonb)) WITH ORDINALITY q(step,i))) ORDER BY n),'[]'::jsonb)
   FROM jsonb_array_elements(r.kpis) WITH ORDINALITY lines(k,n)),
  jsonb_array_length(r.competencies)>0,r.competency_status,r.results_submitted_at IS NOT NULL,r.manager_performance IS NOT NULL
 FROM performance_onehr_review r
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id()
  AND (app.assessment_dispatcher_scope() OR app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_pending_work(wanted_cycle uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH cycle AS MATERIALIZED (
  SELECT c.*,cfg.policy FROM review_cycle c JOIN performance_onehr_cycle cfg ON cfg.cycle_id=c.id AND cfg.tenant_id=c.tenant_id
  WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id() AND c.status IN ('open','calibration')
   AND (app.assessment_dispatcher_scope() OR app.onehr_cycle_admin(c.id))
 ), reviews AS MATERIALIZED (
  SELECT r.*,p.reviewer_employment_id,p.closed_at,e.person_id,person.full_name,
   (SELECT coalesce(jsonb_agg(mc ORDER BY mc->>'id'),'[]'::jsonb) FROM jsonb_array_elements(app.onehr_moderator_choices(r.review_id)) mc WHERE NOT app.assessment_unit_excluded(r.cycle_id,(mc->>'id')::uuid)) AS moderators,
   CASE WHEN app.assessment_unit_excluded(r.cycle_id,p.reviewer_employment_id) THEN app.onehr_effective_reviewer_of(r.review_id) ELSE p.reviewer_employment_id END AS effective_reviewer_employment_id,
   EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=r.review_id AND f.tenant_id=r.tenant_id) AS frozen
  FROM cycle c JOIN performance_onehr_review r ON r.cycle_id=c.id AND r.tenant_id=c.tenant_id
  JOIN performance_review p ON p.id=r.review_id AND p.tenant_id=r.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id JOIN person ON person.id=e.person_id AND person.tenant_id=e.tenant_id
  WHERE app.assessment_review_participates(r.review_id) AND (app.assessment_dispatcher_scope() OR app.onehr_admin(r.company_id))
 ), plans AS MATERIALIZED (
  SELECT * FROM app.onehr_plan_reminder_status(wanted_cycle)
 ), panels AS MATERIALIZED (
  SELECT p.request_id,p.peer_employment_id,p.review_id FROM performance_onehr_panel p JOIN reviews r ON r.review_id=p.review_id AND r.tenant_id=p.tenant_id
  WHERE p.archived_at IS NULL AND p.submitted_at IS NULL AND NOT r.frozen AND r.closed_at IS NULL
 ), sessions AS MATERIALIZED (
  SELECT s.* FROM cycle c JOIN performance_onehr_calibration s ON s.cycle_id=c.id AND s.tenant_id=c.tenant_id
  WHERE app.assessment_dispatcher_scope() OR app.onehr_admin(s.company_id)
 ), candidates AS (
  SELECT employment_id AS id FROM reviews UNION SELECT effective_reviewer_employment_id FROM reviews
  UNION SELECT (m->>'id')::uuid FROM reviews r CROSS JOIN LATERAL jsonb_array_elements(r.moderators) m
  UNION SELECT peer_employment_id FROM panels
  UNION SELECT e.id FROM sessions s CROSS JOIN LATERAL unnest(s.reviewer_user_ids||app.onehr_calibration_seat_users(s.id)) uid
   JOIN app_user u ON u.id=uid AND u.tenant_id=s.tenant_id JOIN employment e ON e.person_id=u.person_id AND e.tenant_id=u.tenant_id
 ), actors AS MATERIALIZED (
  SELECT u.id,u.person_id,p.full_name,array_agg(e.id ORDER BY e.id) AS employment_ids,
   app.assessment_admin_for(u.id,(SELECT company_id FROM cycle)) AS cycle_admin
  FROM app_user u JOIN person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id JOIN employment e ON e.person_id=p.id AND e.tenant_id=p.tenant_id
  WHERE u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
   AND e.blacklisted_at IS NULL AND (LEAST(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date<=LEAST(e.resignation_date,e.last_working_date,e.terminated_on))
   AND EXISTS(SELECT 1 FROM candidates candidate WHERE candidate.id=e.id)
  GROUP BY u.id,u.person_id,p.full_name
 )
 SELECT jsonb_build_object(
  'cycle',jsonb_build_object('id',c.id,'companyId',c.company_id,'name',c.name,'periodEnd',c.period_end,'policy',jsonb_build_object('kind',c.policy->'kind','modules',c.policy->'modules','windows',c.policy->'windows','opensByDate',c.policy->'opensByDate')),
  'actors',coalesce((SELECT jsonb_agg(jsonb_build_object('userId',a.id,'personId',a.person_id,'name',a.full_name,'employmentIds',a.employment_ids,'cycleAdmin',a.cycle_admin) ORDER BY a.id) FROM actors a),'[]'::jsonb),
  'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.review_id,'companyId',r.company_id,'employmentId',r.employment_id,'personId',r.person_id,'name',r.full_name,'reviewerEmploymentId',r.effective_reviewer_employment_id,'moderatorIds',(SELECT coalesce(jsonb_agg(m->'id' ORDER BY m->>'id'),'[]'::jsonb) FROM jsonb_array_elements(r.moderators) m),'frozen',r.frozen OR r.closed_at IS NOT NULL,
   'facts',jsonb_build_object('competenciesAssigned',jsonb_array_length(r.competencies)>0,'competencyStatus',r.competency_status,'resultsSubmitted',r.results_submitted_at IS NOT NULL,'managerPerformance',r.manager_performance,
    'planStatus',(SELECT p.status FROM plans p WHERE p.employment_id=r.employment_id),
    'kpis',(SELECT coalesce(jsonb_agg(jsonb_build_object('addedOpen',coalesce(k->>'addedOpen','')='true','hrOwned',coalesce((k->>'hrOwned')::boolean,false),'setting',k->'setting','locked',k->'locked','moderatorEmploymentId',k->'moderatorEmploymentId','checkIn',k->'checkIn' IS NOT NULL AND k->'checkIn'<>'null'::jsonb,
     'approvalChain',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',step->'employmentId','at',step->'at') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'approvalChain','[]'::jsonb)) WITH ORDINALITY q(step,i)),
     'settingApprovals',(SELECT coalesce(jsonb_agg(jsonb_build_object('action',step->'action') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'settingApprovals','[]'::jsonb)) WITH ORDINALITY q(step,i))) ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(r.kpis) WITH ORDINALITY q(k,i)))) ORDER BY r.review_id) FROM reviews r),'[]'::jsonb),
  'panels',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.request_id,'employmentId',p.peer_employment_id,'reviewId',p.review_id) ORDER BY p.request_id) FROM panels p),'[]'::jsonb),
  'sessions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'companyId',s.company_id,'tier',s.tier,'reviewerUserIds',(SELECT coalesce(jsonb_agg(ru.uid ORDER BY ru.uid),'[]'::jsonb) FROM (SELECT DISTINCT uid FROM unnest(s.reviewer_user_ids||app.onehr_calibration_seat_users(s.id)) uid) ru WHERE app.onehr_calibration_reviewer(s.id,ru.uid)),'adminUserIds',(SELECT coalesce(jsonb_agg(a.id ORDER BY a.id),'[]'::jsonb) FROM actors a WHERE app.assessment_admin_for(a.id,s.company_id)),
   'lockedAt',s.locked_at,'performanceLockedAt',s.performance_locked_at,'potentialLockedAt',s.potential_locked_at,
   'entries',app.assessment_calibration_work(s.id)) ORDER BY s.id) FROM sessions s),'[]'::jsonb)) FROM cycle c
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
    AND app.onehr_added_item_open(OLD.review_id);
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
    AND NOT (app.onehr_admin(OLD.company_id) AND app.onehr_cycle_admin(OLD.cycle_id) AND app.onehr_added_item_open(OLD.review_id)) THEN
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
