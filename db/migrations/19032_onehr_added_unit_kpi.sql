-- A line linked to a unit KPI and given to someone after they submitted is Group People's to fill in.
-- The person's part stays done and no manager rates it; the overall rating waits until it is filled.
CREATE OR REPLACE FUNCTION app.onehr_added_item_stamp() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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
        -- Linked to a unit KPI: Group People's to fill in, so it opens to nobody and has no approver.
        WHEN after_results AND o IS NULL AND coalesce(n->>'buKpiId', '') <> '' THEN (n - 'addedOpen') || '{"hrOwned":true,"setting":"approved","moderatorEmploymentId":null,"moderatorSource":"line","approvalChain":[]}'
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
    -- An administrator may still give a line after submission; the row's first trigger marks it as the person's to answer,
    -- or as Group People's to fill in when it is linked to a unit KPI.
    IF submitting OR after_submit AND NOT (o IS NULL AND administrator AND (coalesce(n->>'addedOpen','')='true' OR coalesce(n->>'buKpiId','')<>'' AND coalesce(n->>'hrOwned','')='true') AND OLD.manager_performance IS NULL AND app.onehr_added_item_open(OLD.review_id))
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
$$;
