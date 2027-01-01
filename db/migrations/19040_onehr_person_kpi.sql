-- Group People adds one KPI line to a person, or takes one off, from the person's page.
-- The lines the person has entered something on, a saved draft included: yes or no a line, never what was entered.
CREATE FUNCTION app.onehr_kpis_entered(p_review uuid) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(k.item->>'id'), ARRAY[]::text[]) FROM public.performance_onehr_review r, jsonb_array_elements(r.kpis) k(item)
  WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND app.onehr_ye_super() AND app.onehr_admin(r.company_id)
    AND coalesce(k.item->>'hrOwned', 'false') <> 'true'
    AND (coalesce(k.item->>'actual', '') <> '' OR coalesce(k.item->>'note', '') <> '' OR coalesce(k.item->'checkIn', 'null'::jsonb) <> 'null'::jsonb
      OR EXISTS (SELECT 1 FROM public.performance_assessment_draft d
        JOIN public.app_user u ON u.id = d.actor_user_id JOIN public.employment e ON e.person_id = u.person_id AND e.id = r.employment_id,
        jsonb_array_elements(coalesce(d.payload->'lines', '[]'::jsonb)) l
        WHERE d.review_id = r.review_id AND d.tenant_id = r.tenant_id AND d.kind = 'results' AND l->>'id' = k.item->>'id'
          AND (coalesce(l->>'actual', '') <> '' OR coalesce(l->>'note', '') <> '')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_kpis_entered(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_kpis_entered(uuid) TO ai_hr_app;--> statement-breakpoint
CREATE POLICY assessment_draft_results_owner_read ON performance_assessment_draft FOR SELECT TO PUBLIC
 USING(current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.performance_assessment_draft'::regclass))
  AND tenant_id=app.current_tenant_id() AND kind='results');--> statement-breakpoint

-- As 19035, and a person's own line that nobody has moderated may come off once their results are in.
CREATE OR REPLACE FUNCTION app.onehr_kpi_answer_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE own boolean; administrator boolean; submitting boolean; after_submit boolean; filled boolean:=false; answered text[]:=ARRAY[]::text[]; all_locked boolean;
 l record; o jsonb; n jsonb; os jsonb; ns jsonb; step integer; i integer;
 answers constant text[]:=ARRAY['actual','note','approvedActual','moderationRemark','locked','approvalChain','checkIn','moderatorEmploymentId','moderatorSource'];
 unit_kpi constant text[]:=ARRAY['title','weightBp','unit','category','description','scoring','libraryId','buKpiId','buPrev'];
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
     AND NOT (n IS NULL AND administrator AND (coalesce(o->>'buKpiId','')<>'' AND app.onehr_kpi_unfilled(o) OR coalesce(o->>'buKpiId','')='' AND coalesce(o->>'hrOwned','false')<>'true') AND OLD.manager_performance IS NULL AND app.onehr_added_item_open(OLD.review_id))
    THEN RAISE EXCEPTION 'KPI lines cannot be added or removed once results are submitted'; END IF;
    IF n IS NULL THEN
     IF app.onehr_kpi_moderated(o) THEN RAISE EXCEPTION 'A moderated KPI cannot be removed'; END IF;
     -- The last line waiting for Group People came off: the rating may follow, as when it is filled.
     IF after_submit THEN filled:=true; END IF;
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

   -- The unit KPI may still move a line Group People have not filled in; the person's own part does not change.
   IF after_submit AND administrator AND coalesce(o->>'buKpiId','')||coalesce(n->>'buKpiId','')<>'' AND app.onehr_kpi_unfilled(o) AND app.onehr_kpi_unfilled(n)
    AND OLD.manager_performance IS NULL AND app.onehr_added_item_open(OLD.review_id)
    AND app.onehr_json_normal(o-unit_kpi)=app.onehr_json_normal(n-unit_kpi) THEN CONTINUE; END IF;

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

-- As 19036, for an added KPI too.
CREATE OR REPLACE FUNCTION app.onehr_redo_waiting(p_review uuid, p_ids text[]) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.item->>'id', 'title', c.title) ORDER BY c.part, c.i), '[]'::jsonb)
  FROM public.performance_onehr_review r
  CROSS JOIN LATERAL (
    SELECT 1 AS part, k.item, k.i, k.item->>'title' AS title, (r.results_submitted_at IS NULL OR k.item->>'addedOpen' = 'true')
        AND coalesce(k.item->>'hrOwned', 'false') <> 'true' AND coalesce(k.item->>'locked', 'false') <> 'true'
        AND coalesce(k.item->>'actual', '') = '' AND app.onehr_added_item_open(r.review_id) AS waits
      FROM jsonb_array_elements(r.kpis) WITH ORDINALITY k(item, i)
    UNION ALL
    SELECT 2, t.item, t.i, coalesce(t.item->>'skillTitle', t.item->>'text'), (r.competency_status = 'pending' OR t.item->>'addedOpen' = 'true') AND app.onehr_competency_add_open(r.review_id)
      FROM jsonb_array_elements(r.competencies) WITH ORDINALITY t(item, i)) c
  WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND app.onehr_cycle_admin(r.cycle_id)
    AND c.item->>'id' = ANY (p_ids) AND c.waits AND app.onehr_redo_recipient(r.review_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id = r.review_id AND f.tenant_id = r.tenant_id AND f.performance_released_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.performance_assessment_release x WHERE x.review_id = r.review_id AND x.tenant_id = r.tenant_id
      AND (x.performance_released_at IS NOT NULL OR x.performance_leader_released_at IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person y
      JOIN public.onehr_ye_cycle k ON k.tenant_id = y.tenant_id AND k.is_active = 1
      WHERE y.tenant_id = r.tenant_id AND y.employment_id = r.employment_id AND (
        EXISTS (SELECT 1 FROM public.onehr_ye_result_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = k.id AND z.subject_id = y.id AND z.kind = 'pm')
        OR EXISTS (SELECT 1 FROM public.onehr_ye_leader_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = k.id AND z.subject_id = y.id AND z.kind = 'pm')))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_redo_email_goes(p_kind text, p_cycle uuid, p_employment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_kind IN ('tc_add', 'kpi') AND EXISTS (SELECT 1 FROM public.performance_onehr_review r
    JOIN public.onehr_email_setting s ON s.tenant_id = r.tenant_id AND s.kind = 'redo_notice' AND s.is_on
    WHERE r.cycle_id = p_cycle AND r.employment_id = p_employment AND r.tenant_id = app.current_tenant_id()
      AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id) AND CASE p_kind WHEN 'kpi' THEN app.onehr_ye_super() AND (r.results_submitted_at IS NOT NULL OR cardinality(app.onehr_kpis_entered(r.review_id)) > 0)
        ELSE app.onehr_admin_ticked('competency.add', r.employment_id) AND app.assessment_competency_started(r.review_id) END AND app.onehr_redo_recipient(r.review_id) IS NOT NULL)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_queue_redo_email(p_kind text, p_cycle uuid, p_employment uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_review uuid; v_items jsonb;
BEGIN
  IF NOT app.onehr_redo_email_goes(p_kind, p_cycle, p_employment) THEN RETURN; END IF;
  SELECT r.review_id INTO v_review FROM public.performance_onehr_review r
    WHERE r.cycle_id = p_cycle AND r.employment_id = p_employment AND r.tenant_id = app.current_tenant_id() FOR UPDATE;
  SELECT app.onehr_redo_waiting(v_review, array_agg(a->>'id')) INTO v_items
    FROM public.domain_event d, jsonb_array_elements(d.payload->'added') a
    WHERE d.tenant_id = app.current_tenant_id() AND d.aggregate_type = 'onehr' AND d.aggregate_id = v_review
      AND d.event_type = CASE p_kind WHEN 'kpi' THEN 'onehr.kpi-added' ELSE 'onehr.competency-added' END AND d.actor_id = app.current_user_id() AND d.occurred_at = transaction_timestamp();
  IF coalesce(jsonb_array_length(v_items), 0) = 0 OR EXISTS (SELECT 1 FROM public.onehr_email_queue q
    WHERE q.tenant_id = app.current_tenant_id() AND q.kind = 'redo_notice' AND q.created_at = transaction_timestamp() AND q.detail->>'reviewId' = v_review::text) THEN RETURN; END IF;
  INSERT INTO public.onehr_email_queue (tenant_id, kind, recipient_user_id, subject, body_html, detail, batch, created_by)
  VALUES (app.current_tenant_id(), 'redo_notice', app.onehr_redo_recipient(v_review), '', '', jsonb_build_object('reviewId', v_review, 'event', p_kind, 'items', v_items),
    'redo_notice ' || to_char(transaction_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), app.current_user_id());
END $$;
