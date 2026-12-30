-- A saved unit KPI reaches the lines people have already answered: the line takes the unit's name, weight and figures, the
-- result, note and files stay, and the submission stays submitted. Where the figures moved, a moderated line goes back to
-- its moderators, each decision kept as that moderator's private starting point. A line Group People filled keeps its
-- figure and lock, and may take the unit and method too. The caller passes the line; only the unit's own fields are read.
CREATE FUNCTION app.onehr_retarget_unit_kpi(wanted_review uuid,expected_revision integer,wanted_kpi uuid,line jsonb,band text,score numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r performance_onehr_review; person uuid; o jsonb; n jsonb; filled boolean; waiting boolean; lifted boolean:=false; s record; lines jsonb; whole boolean;
 unit_kpi constant text[]:=ARRAY['title','weightBp','unit','category','description','scoring','libraryId','buKpiId','buPrev'];
BEGIN
 IF app.current_user_id() IS NULL OR app.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'A signed-in administrator is required to change a unit KPI'; END IF;
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF r.review_id IS NULL OR app.onehr_admin(r.company_id) IS NOT TRUE OR app.onehr_cycle_admin(r.cycle_id) IS NOT TRUE THEN RAISE EXCEPTION 'Only a scoped Performance administrator may change a unit KPI'; END IF;
 SELECT e.person_id INTO person FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id;
 IF app.is_self_person(person) THEN RAISE EXCEPTION 'Ask another administrator to change a unit KPI you have answered.'; END IF;
 IF r.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'This review changed. Refresh and try again.'; END IF;
 IF (SELECT c.status FROM review_cycle c WHERE c.id=r.cycle_id AND c.tenant_id=r.tenant_id) IS DISTINCT FROM 'open' OR app.onehr_added_item_open(r.review_id) IS NOT TRUE OR app.onehr_review_released(r.review_id)
 THEN RAISE EXCEPTION 'An answered unit KPI changes only in an open cycle, before results are released.'; END IF;

 SELECT k.value INTO o FROM jsonb_array_elements(r.kpis) k WHERE k.value->>'id'=wanted_kpi::text;
 IF o IS NULL THEN RAISE EXCEPTION 'That KPI is no longer on this scorecard.'; END IF;
 filled:=coalesce(o->>'hrOwned','false')='true' AND coalesce(o->>'locked','false')='true';
 waiting:=coalesce(o->>'addedOpen','')='true' AND coalesce(o->>'actual','')||coalesce(o->>'note','')='';
 IF r.results_submitted_at IS NULL AND NOT filled THEN RAISE EXCEPTION 'These KPI results are not submitted.'; END IF;
 n:=(o-unit_kpi)||coalesce((SELECT jsonb_object_agg(f.key,f.value) FROM jsonb_each(line) f WHERE f.key=ANY(unit_kpi)),'{}'::jsonb);
 -- The figures come from the unit's saved setting, never from the caller alone.
 IF NOT EXISTS(SELECT 1 FROM performance_onehr_bu_kpi b WHERE b.id::text=n->>'buKpiId' AND b.tenant_id=r.tenant_id AND b.cycle_id=r.cycle_id AND b.company_id=r.company_id AND b.taken_off_at IS NULL
  AND b.name=n->>'title' AND b.unit_of_measure=coalesce(n->>'unit','') AND jsonb_strip_nulls(b.scoring)=jsonb_strip_nulls(n->'scoring')) THEN RAISE EXCEPTION 'The line does not match the unit''s saved KPI.'; END IF;
 IF o->'weightBp' IS DISTINCT FROM n->'weightBp' AND coalesce((n->>'weightBp')::integer,0) NOT BETWEEN 1 AND 10000 THEN RAISE EXCEPTION 'A KPI weight is above 0 and at most 100%%.'; END IF;
 IF NOT filled AND NOT waiting AND o->'scoring'->>'method' IS DISTINCT FROM n->'scoring'->>'method' THEN RAISE EXCEPTION 'An answered KPI keeps its method.'; END IF;

 IF coalesce(o->>'hrOwned','false')<>'true' AND app.onehr_kpi_moderated(o) AND jsonb_strip_nulls(o->'scoring')<>jsonb_strip_nulls(n->'scoring') THEN
  lifted:=true;
  FOR s IN SELECT u.id AS approver,jsonb_build_object('id',o->>'id','actual',c.value->'actual','note',coalesce(c.value->>'remark','')) AS decided
   FROM jsonb_array_elements(app.onehr_kpi_steps(o)) c JOIN employment e ON e.id=(c.value->>'employmentId')::uuid AND e.tenant_id=r.tenant_id
   JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL WHERE coalesce(c.value->>'at','')<>'' LOOP
   -- Their other unsent lines stay as they are; this one is what they last decided.
   SELECT coalesce(jsonb_agg(x.value ORDER BY x.ordinality),'[]'::jsonb) INTO lines FROM performance_assessment_draft d CROSS JOIN LATERAL jsonb_array_elements(d.payload->'lines') WITH ORDINALITY x
    WHERE d.review_id=r.review_id AND d.actor_user_id=s.approver AND d.kind='moderation' AND d.context_id=r.review_id AND d.tenant_id=r.tenant_id AND x.value->>'id'<>o->>'id';
   INSERT INTO performance_assessment_draft AS d (tenant_id,review_id,actor_user_id,kind,context_id,payload,review_revision)
   VALUES(r.tenant_id,r.review_id,s.approver,'moderation',r.review_id,jsonb_build_object('kind','moderation','lines',lines||jsonb_build_array(s.decided),'remark',''),r.revision+1)
   ON CONFLICT (review_id,actor_user_id,kind,context_id) DO UPDATE SET payload=d.payload||jsonb_build_object('lines',excluded.payload->'lines'),review_revision=excluded.review_revision,revision=d.revision+1,updated_at=now();
  END LOOP;
  n:=n||jsonb_build_object('approvedActual',NULL,'moderationRemark','','locked',false)
   ||CASE WHEN jsonb_typeof(o->'approvalChain')='array' THEN jsonb_build_object('approvalChain',(SELECT coalesce(jsonb_agg(c.value||jsonb_build_object('actual',NULL,'remark','','at',NULL) ORDER BY c.ordinality),'[]'::jsonb)
    FROM jsonb_array_elements(o->'approvalChain') WITH ORDINALITY c)) ELSE '{}'::jsonb END;
 END IF;

 SELECT jsonb_agg(CASE WHEN k.value->>'id'=wanted_kpi::text THEN n ELSE k.value END ORDER BY k.ordinality) INTO lines FROM jsonb_array_elements(r.kpis) WITH ORDINALITY k;
 SELECT bool_and(coalesce(k.value->>'locked','false')='true') AND sum((k.value->>'weightBp')::integer)=10000 INTO whole FROM jsonb_array_elements(lines) k;
 -- A rating already set follows the new figures; with a line being moderated again it waits for that approval.
 UPDATE performance_onehr_review SET kpis=lines,revision=revision+1,
  manager_performance=CASE WHEN r.manager_performance IS NULL OR NOT whole OR score IS NULL THEN NULL ELSE band END,
  manager_score=CASE WHEN r.manager_performance IS NULL OR NOT whole OR band IS NULL THEN NULL ELSE score END
 WHERE review_id=r.review_id;
 RETURN jsonb_build_object('line',n,'remoderated',lifted);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_retarget_unit_kpi(uuid,integer,uuid,jsonb,text,numeric) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_retarget_unit_kpi(uuid,integer,uuid,jsonb,text,numeric) TO ai_hr_app;--> statement-breakpoint
-- Which of a unit's people have a result worked out or released, so the re-save leaves them as they are. Administrators only.
CREATE FUNCTION app.onehr_unit_kpi_released(wanted_cycle uuid,wanted_company uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce(array_agg(r.review_id),'{}'::uuid[]) FROM performance_onehr_review r
  WHERE r.tenant_id=app.current_tenant_id() AND r.cycle_id=wanted_cycle AND r.company_id=wanted_company
   AND app.onehr_admin(wanted_company) IS TRUE AND app.onehr_cycle_admin(wanted_cycle) IS TRUE AND app.onehr_review_released(r.review_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_unit_kpi_released(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_unit_kpi_released(uuid,uuid) TO ai_hr_app;--> statement-breakpoint
-- As the reopen seed: only the table owner, inside the function above, joins a decision to a moderator's unsent draft.
CREATE POLICY assessment_draft_moderation_seed_read ON performance_assessment_draft FOR SELECT TO PUBLIC
 USING(current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.performance_assessment_draft'::regclass))
  AND tenant_id=app.current_tenant_id() AND kind='moderation' AND context_id=review_id);--> statement-breakpoint
CREATE POLICY assessment_draft_moderation_seed_join ON performance_assessment_draft FOR UPDATE TO PUBLIC
 USING(current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.performance_assessment_draft'::regclass))
  AND tenant_id=app.current_tenant_id() AND kind='moderation' AND context_id=review_id)
 WITH CHECK(tenant_id=app.current_tenant_id() AND kind='moderation' AND context_id=review_id);
