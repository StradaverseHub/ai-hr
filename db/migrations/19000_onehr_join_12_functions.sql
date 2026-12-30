-- 19000: two functions that two branches each replaced. Each keeps both changes; nothing else is new.
-- app.onehr_validate_links: 13110's body, with 14104's rule that joined units calibrate under their lead unit.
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
    IF s.id IS NULL OR s.cycle_id<>r.cycle_id OR s.company_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM performance_onehr_review e WHERE e.review_id=r.id AND e.tenant_id=tid AND (e.company_id=s.company_id OR app.is_company_descendant(e.company_id,s.company_id) OR s.tier='bu' AND app.onehr_calibration_lead_company(s.cycle_id,e.company_id)=s.company_id)) THEN RAISE EXCEPTION 'Invalid assessment calibration cohort'; END IF;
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
END $$;
--> statement-breakpoint
-- app.onehr_leader_status: 14105's body, with 13041's stop for an Early Year.
CREATE OR REPLACE FUNCTION app.onehr_leader_status(wanted_cycle uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; viewer app_user; cyc review_cycle; mid boolean; running boolean;
 mine uuid[]; bg_nodes uuid[]; group_ids uuid[]; unit_ids uuid[]; lead_ids uuid[]; heads boolean; seat text; scope uuid[]; status_json jsonb;
 u record; n integer; unit_emps uuid[]; lock_pm date; lock_pot date; my_groups uuid[]; depts jsonb; n_depts integer; in_pm integer; in_pot integer; in_both integer; cards jsonb:='[]'::jsonb;
BEGIN
 SELECT * INTO viewer FROM app_user WHERE id=app.current_user_id() AND tenant_id=app.current_tenant_id() AND archived_at IS NULL AND NOT app.login_blocked(id);
 IF viewer.id IS NULL OR viewer.person_id IS NULL THEN RETURN NULL; END IF;
 SELECT c.* INTO cyc FROM review_cycle c WHERE c.id=wanted_cycle AND c.tenant_id=viewer.tenant_id AND c.status<>'draft'
  AND EXISTS(SELECT 1 FROM performance_onehr_cycle oc WHERE oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id);
 IF cyc.id IS NULL THEN RETURN NULL; END IF;
 -- An Early Year is KPI setting only: nothing moves towards a result.
 IF EXISTS(SELECT 1 FROM performance_onehr_cycle oc WHERE oc.cycle_id=cyc.id AND oc.tenant_id=cyc.tenant_id AND app.onehr_is_early_year(oc.policy)) THEN RETURN NULL; END IF;
 SELECT coalesce(oc.policy->>'kind','year_end')='mid_year' INTO mid FROM performance_onehr_cycle oc WHERE oc.cycle_id=cyc.id AND oc.tenant_id=cyc.tenant_id;
 running:=cyc.status IN ('open','calibration');

 -- The viewer's live employments and live seats, today. D-P1-22 leader-off (ADR-0150, E7/D9; 0667 runs before this):
 -- a seat or HOD assignment whose holder employment is out of this cycle by the unit rule gives no card and no tally.
 SELECT coalesce(array_agg(e.id),'{}') INTO mine FROM employment e
 WHERE e.person_id=viewer.person_id AND e.tenant_id=viewer.tenant_id AND (e.terminated_on IS NULL OR e.terminated_on>today);
 SELECT coalesce(array_agg(DISTINCT st.company_id) FILTER (WHERE st.seat_type='bg_ceo'),'{}'),
  coalesce(array_agg(DISTINCT st.calibration_group_id) FILTER (WHERE st.seat_type='group_chief' AND g.id IS NOT NULL),'{}'),
  coalesce(array_agg(DISTINCT st.company_id) FILTER (WHERE st.seat_type='bu_ceo'),'{}')
 INTO bg_nodes,group_ids,unit_ids
 FROM performance_leader_seat st LEFT JOIN performance_calibration_group g ON g.id=st.calibration_group_id AND g.tenant_id=st.tenant_id AND g.retired_at IS NULL
 WHERE st.tenant_id=viewer.tenant_id AND st.holder_employment_id=ANY(mine) AND st.valid_from<=today AND (st.valid_to IS NULL OR st.valid_to>today)
  AND NOT app.assessment_unit_excluded(cyc.id,st.holder_employment_id);
 heads:=EXISTS(SELECT 1 FROM performance_hod_assignment h WHERE h.tenant_id=viewer.tenant_id AND h.hod_employment_id=ANY(mine)
  AND h.valid_from<=today AND (h.valid_to IS NULL OR h.valid_to>today) AND NOT app.assessment_unit_excluded(cyc.id,h.hod_employment_id));
 -- The groups inside a unit that the viewer calibrates in place of its BU CEO. They count while the cycle runs only.
 SELECT coalesce(array_agg(g.id),'{}') INTO my_groups FROM performance_onehr_bu_group g
 WHERE g.tenant_id=viewer.tenant_id AND g.retired_at IS NULL AND g.calibrator_employment_id=ANY(mine) AND NOT app.assessment_unit_excluded(cyc.id,g.calibrator_employment_id);
 seat:=CASE WHEN cardinality(bg_nodes)>0 THEN 'bg' WHEN cardinality(group_ids)>0 THEN 'group' WHEN cardinality(unit_ids)>0 OR running AND cardinality(my_groups)>0 THEN 'bu' WHEN heads THEN 'hod' END;
 IF seat IS NULL OR running AND seat='hod' THEN RETURN NULL; END IF;
 -- Between cycles the source's "What you led" tallies only a BU CEO or HOD seat (BU CEO first), whatever else the
 -- viewer holds; a BG CEO or group chief with neither gets a record without a tally.
 IF NOT running AND (cardinality(unit_ids)>0 OR heads) THEN seat:=CASE WHEN cardinality(unit_ids)>0 THEN 'bu' ELSE 'hod' END; END IF;

 -- The seat's people in this cycle. While it runs, a BU CEO's units take in the units joined with them, and leave out
 -- the people a calibration group of the unit holds.
 SELECT coalesce(array_agg(DISTINCT app.onehr_calibration_lead_company(cyc.id,x.id)),'{}') INTO lead_ids FROM unnest(unit_ids) AS x(id);
 SELECT coalesce(array_agg(p.review_id ORDER BY p.review_id),'{}') INTO scope FROM app.onehr_leader_status_people(cyc.id) p
 WHERE CASE seat
  WHEN 'bg' THEN app.onehr_business_group_node(p.company_id)=ANY(bg_nodes)
  WHEN 'group' THEN EXISTS(SELECT 1 FROM performance_calibration_group_member m WHERE m.tenant_id=viewer.tenant_id AND m.employment_id=p.employment_id
   AND m.group_id=ANY(group_ids) AND m.valid_from<=today AND (m.valid_to IS NULL OR m.valid_to>today))
  WHEN 'bu' THEN CASE WHEN running THEN app.onehr_calibration_lead_company(cyc.id,p.company_id)=ANY(lead_ids)
    AND NOT EXISTS(SELECT 1 FROM performance_onehr_bu_group_member m JOIN performance_onehr_bu_group bg ON bg.id=m.group_id AND bg.tenant_id=m.tenant_id
     WHERE m.tenant_id=viewer.tenant_id AND m.employment_id=p.employment_id AND m.ended_at IS NULL AND bg.company_id=p.company_id)
   ELSE p.company_id=ANY(unit_ids) END
  ELSE EXISTS(SELECT 1 FROM performance_hod_assignment h WHERE h.tenant_id=viewer.tenant_id AND h.subject_employment_id=p.employment_id
   AND h.hod_employment_id=ANY(mine) AND h.valid_from<=today AND (h.valid_to IS NULL OR h.valid_to>today) AND NOT app.assessment_unit_excluded(cyc.id,h.hod_employment_id)) END;

 -- Between cycles, a BG CEO or group chief without a BU CEO or HOD seat: no tally, only how many they led.
 IF NOT running AND seat IN ('bg','group') THEN
  RETURN jsonb_build_object('seat',seat,'mode','record','cycleId',cyc.id,'midYear',mid,'gated',false,'people',cardinality(scope));
 END IF;

 -- Between cycles: the BU CEO's or HOD's tally. As the source's dash_led and _dash_band_tally: the release gate is
 -- off for people in the viewer's own business group (a BG CEO reads them at once), and a performance or potential
 -- band is also counted at once for a person the viewer calls as group chief. Everyone else counts only once
 -- released to leaders. Band counts are aggregates over the people counted as released only.
 IF NOT running THEN
  WITH p AS (SELECT x.review_id,x.employment_id,x.company_id,
    app.onehr_business_group_node(x.company_id)=ANY(bg_nodes) AS own_group,
    EXISTS(SELECT 1 FROM performance_calibration_group_member m WHERE m.tenant_id=viewer.tenant_id AND m.employment_id=x.employment_id
     AND m.group_id=ANY(group_ids) AND m.valid_from<=today AND (m.valid_to IS NULL OR m.valid_to>today)) AS called
   FROM app.onehr_leader_status_people(cyc.id) x WHERE x.review_id=ANY(scope)),
  r AS (SELECT p.employment_id,p.own_group,coalesce(f.result,app.assessment_working_result(p.review_id)) AS outcome,
    rel.performance_leader_released_at IS NOT NULL OR p.own_group OR p.called AS pm_open,
    rel.potential_leader_released_at IS NOT NULL OR p.own_group OR p.called AS pot_open,
    rel.talent_leader_released_at IS NOT NULL OR p.own_group AS talent_open
   FROM p LEFT JOIN performance_onehr_result f ON f.review_id=p.review_id AND f.tenant_id=viewer.tenant_id
   LEFT JOIN performance_assessment_release rel ON rel.review_id=p.review_id AND rel.tenant_id=viewer.tenant_id)
  SELECT jsonb_build_object('seat',seat,'mode','record','cycleId',cyc.id,'midYear',mid,'gated',NOT CASE WHEN seat='bu' THEN (SELECT bool_and(app.onehr_business_group_node(c.id)=ANY(bg_nodes)) FROM unnest(unit_ids) AS c(id))
    ELSE coalesce(bool_and(r.own_group),false) END,'people',count(*),
   'performance',jsonb_build_object('released',count(*) FILTER (WHERE r.outcome->>'performance' IS NOT NULL AND r.pm_open),'waiting',count(*) FILTER (WHERE r.outcome->>'performance' IS NOT NULL AND NOT r.pm_open),
    'bands',(SELECT jsonb_agg(jsonb_build_object('band',v.band,'n',(SELECT count(*) FROM r q WHERE q.pm_open AND q.outcome->>'performance'=v.band)) ORDER BY v.ord)
     FROM unnest(ARRAY['UA','BE','ME','AE','OU']) WITH ORDINALITY v(band,ord))),
   'potential',jsonb_build_object('released',count(*) FILTER (WHERE r.outcome->>'potential' IS NOT NULL AND r.pot_open),'waiting',count(*) FILTER (WHERE r.outcome->>'potential' IS NOT NULL AND NOT r.pot_open),
    'bands',CASE WHEN seat='bu' THEN (SELECT jsonb_agg(jsonb_build_object('band',v.band,'n',(SELECT count(*) FROM r q WHERE q.pot_open AND q.outcome->>'potential'=v.band)) ORDER BY v.ord)
     FROM unnest(ARRAY['Low','Mid','High']) WITH ORDINALITY v(band,ord)) END),
   'talent',jsonb_build_object('released',count(*) FILTER (WHERE r.outcome->>'talent' IS NOT NULL AND r.talent_open),'waiting',count(*) FILTER (WHERE r.outcome->>'talent' IS NOT NULL AND NOT r.talent_open),
    'bands',CASE WHEN seat='bu' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('band',t.band,'n',t.n) ORDER BY t.ord),'[]'::jsonb) FROM (
      SELECT v.band,v.ord,(SELECT count(*) FROM r q WHERE q.talent_open AND q.outcome->>'talent'=v.band) AS n
      FROM unnest(ARRAY['Super Star','Star','Solid Core','PIP/Improvement']) WITH ORDINALITY v(band,ord)) t WHERE t.n>0) END),
   'departmentReviews',CASE WHEN seat='bu' THEN (SELECT jsonb_build_object('in',count(*) FILTER (WHERE d.performance_on IS NOT NULL),'of',count(*))
    FROM app.onehr_leader_status_depts(cyc.id,(SELECT coalesce(array_agg(q.employment_id),'{}') FROM p q)) d) END)
  INTO status_json FROM r;
  RETURN status_json;
 END IF;

 -- While the cycle runs: the BU CEO's units, each with its axes and department list.
 IF seat='bu' THEN
  FOR u IN SELECT c.id,app.onehr_join_label(cyc.id,c.id) AS legal_name FROM company c WHERE c.id=ANY(lead_ids) AND c.tenant_id=viewer.tenant_id ORDER BY lower(app.onehr_join_label(cyc.id,c.id)),c.id LOOP
   SELECT count(*),coalesce(array_agg(x.employment_id),'{}') INTO n,unit_emps FROM app.onehr_leader_status_people(cyc.id) x WHERE x.review_id=ANY(scope) AND app.onehr_calibration_lead_company(cyc.id,x.company_id)=u.id;
   lock_pm:=NULL; lock_pot:=NULL;
   SELECT (coalesce(s.performance_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date,(coalesce(s.potential_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date
   INTO lock_pm,lock_pot FROM performance_onehr_calibration s
   WHERE s.tenant_id=viewer.tenant_id AND s.cycle_id=cyc.id AND s.tier='bu' AND s.company_id=u.id AND s.anchor_kind IS DISTINCT FROM 'bu_group' ORDER BY (s.anchor_kind IS NULL),s.created_at,s.id LIMIT 1;
   SELECT coalesce(jsonb_agg(jsonb_build_object('name',d.name,'performanceInOn',d.performance_on,'potentialInOn',d.potential_on)
     ORDER BY (d.performance_on IS NOT NULL)::int+(d.potential_on IS NOT NULL)::int,lower(coalesce(d.name,'')),d.hod),'[]'::jsonb),
    count(*),count(*) FILTER (WHERE d.performance_on IS NOT NULL),count(*) FILTER (WHERE d.potential_on IS NOT NULL),
    count(*) FILTER (WHERE d.performance_on IS NOT NULL AND d.potential_on IS NOT NULL)
   INTO depts,n_depts,in_pm,in_pot,in_both FROM app.onehr_leader_status_depts(cyc.id,unit_emps) d;
   cards:=cards||jsonb_build_array(jsonb_build_object('companyId',u.id,'label',u.legal_name,'people',n,'departments',n_depts,
    'state',CASE WHEN lock_pm IS NOT NULL AND lock_pot IS NOT NULL THEN 'locked' WHEN lock_pm IS NOT NULL OR lock_pot IS NOT NULL THEN 'part' ELSE 'open' END,
    'axes',CASE WHEN mid THEN jsonb_build_array(jsonb_build_object('axis','departmentReviews','state',CASE WHEN in_both=n_depts THEN 'ready' ELSE 'waiting' END,'lockedOn',NULL,'in',in_both,'of',n_depts))
     ELSE jsonb_build_array(
      jsonb_build_object('axis','performance','state',CASE WHEN lock_pm IS NOT NULL THEN 'locked' WHEN in_pm=n_depts THEN 'ready' ELSE 'waiting' END,'lockedOn',lock_pm,'in',in_pm,'of',n_depts),
      jsonb_build_object('axis','potential','state',CASE WHEN lock_pot IS NOT NULL THEN 'locked' WHEN in_pot=n_depts THEN 'ready' ELSE 'waiting' END,'lockedOn',lock_pot,'in',in_pot,'of',n_depts)) END,
    'depts',depts));
  END LOOP;
  -- Then the viewer's groups, each on its own people and its own lock.
  FOR u IN SELECT bg.id,bg.company_id,bg.name||' · '||c.legal_name AS legal_name FROM performance_onehr_bu_group bg JOIN company c ON c.id=bg.company_id AND c.tenant_id=bg.tenant_id
   WHERE bg.id=ANY(my_groups) ORDER BY lower(bg.name),lower(c.legal_name),bg.id LOOP
   SELECT count(*),coalesce(array_agg(x.employment_id),'{}') INTO n,unit_emps FROM app.onehr_leader_status_people(cyc.id) x WHERE x.company_id=u.company_id
    AND EXISTS(SELECT 1 FROM performance_onehr_bu_group_member m WHERE m.tenant_id=viewer.tenant_id AND m.group_id=u.id AND m.employment_id=x.employment_id AND m.ended_at IS NULL);
   lock_pm:=NULL; lock_pot:=NULL;
   SELECT (coalesce(s.performance_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date,(coalesce(s.potential_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date
   INTO lock_pm,lock_pot FROM performance_onehr_calibration s
   WHERE s.tenant_id=viewer.tenant_id AND s.cycle_id=cyc.id AND s.tier='bu' AND s.anchor_kind='bu_group' AND s.bu_group_id=u.id LIMIT 1;
   SELECT coalesce(jsonb_agg(jsonb_build_object('name',d.name,'performanceInOn',d.performance_on,'potentialInOn',d.potential_on)
     ORDER BY (d.performance_on IS NOT NULL)::int+(d.potential_on IS NOT NULL)::int,lower(coalesce(d.name,'')),d.hod),'[]'::jsonb),
    count(*),count(*) FILTER (WHERE d.performance_on IS NOT NULL),count(*) FILTER (WHERE d.potential_on IS NOT NULL),
    count(*) FILTER (WHERE d.performance_on IS NOT NULL AND d.potential_on IS NOT NULL)
   INTO depts,n_depts,in_pm,in_pot,in_both FROM app.onehr_leader_status_depts(cyc.id,unit_emps) d;
   cards:=cards||jsonb_build_array(jsonb_build_object('companyId',u.company_id,'groupId',u.id,'label',u.legal_name,'people',n,'departments',n_depts,
    'state',CASE WHEN lock_pm IS NOT NULL AND lock_pot IS NOT NULL THEN 'locked' WHEN lock_pm IS NOT NULL OR lock_pot IS NOT NULL THEN 'part' ELSE 'open' END,
    'axes',CASE WHEN mid THEN jsonb_build_array(jsonb_build_object('axis','departmentReviews','state',CASE WHEN in_both=n_depts THEN 'ready' ELSE 'waiting' END,'lockedOn',NULL,'in',in_both,'of',n_depts))
     ELSE jsonb_build_array(
      jsonb_build_object('axis','performance','state',CASE WHEN lock_pm IS NOT NULL THEN 'locked' WHEN in_pm=n_depts THEN 'ready' ELSE 'waiting' END,'lockedOn',lock_pm,'in',in_pm,'of',n_depts),
      jsonb_build_object('axis','potential','state',CASE WHEN lock_pot IS NOT NULL THEN 'locked' WHEN in_pot=n_depts THEN 'ready' ELSE 'waiting' END,'lockedOn',lock_pot,'in',in_pot,'of',n_depts)) END,
    'depts',depts));
  END LOOP;
  RETURN jsonb_build_object('seat','bu','mode','running','cycleId',cyc.id,'midYear',mid,'units',cards);
 END IF;

 -- The BG CEO's business units, or the group chief's batches: one row each, ready first, then calibrating, then locked.
 IF seat='bg' THEN
  WITH p AS (SELECT x.* FROM app.onehr_leader_status_people(cyc.id) x WHERE x.review_id=ANY(scope)),
  g AS (SELECT q.company_id,count(*)::integer AS people,array_agg(q.employment_id) AS member_emps
   FROM (SELECT app.onehr_calibration_lead_company(cyc.id,p.company_id) AS company_id,p.employment_id FROM p) q GROUP BY q.company_id),
  x AS (SELECT g.company_id,app.onehr_join_label(cyc.id,g.company_id) AS label,g.people,coalesce(tb.locked,false) AS tb_locked,tb.locked_on AS tb_on,bu.pm_on,bu.pot_on,dr.in_,dr.of_
   FROM g JOIN company c ON c.id=g.company_id AND c.tenant_id=viewer.tenant_id
   LEFT JOIN LATERAL (SELECT count(*)>0 AND bool_and(e.locked_at IS NOT NULL OR s.locked_at IS NOT NULL) AS locked,
     max((coalesce(e.locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AS locked_on
    FROM performance_onehr_calibration_entry e JOIN performance_onehr_calibration s ON s.id=e.session_id AND s.tenant_id=e.tenant_id
    JOIN performance_onehr_review o ON o.review_id=e.review_id AND o.tenant_id=e.tenant_id
    WHERE s.tenant_id=viewer.tenant_id AND s.cycle_id=cyc.id AND s.tier='bg' AND app.onehr_calibration_lead_company(cyc.id,o.company_id)=g.company_id AND e.review_id=ANY(scope)) tb ON true
   LEFT JOIN LATERAL (SELECT (coalesce(s.performance_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS pm_on,
     (coalesce(s.potential_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS pot_on
    FROM performance_onehr_calibration s WHERE s.tenant_id=viewer.tenant_id AND s.cycle_id=cyc.id AND s.tier='bu' AND s.company_id=g.company_id AND s.anchor_kind IS DISTINCT FROM 'bu_group'
    ORDER BY (s.anchor_kind IS NULL),s.created_at,s.id LIMIT 1) bu ON true
   LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE d.performance_on IS NOT NULL AND d.potential_on IS NOT NULL)::integer AS in_,count(*)::integer AS of_
    FROM app.onehr_leader_status_depts(cyc.id,g.member_emps) d) dr ON true),
  status_rows AS (SELECT x.company_id,x.label,x.people,x.in_,x.of_,
    CASE WHEN mid THEN CASE WHEN x.in_=x.of_ THEN 'ready' ELSE 'calibrating' END
     WHEN x.tb_locked THEN 'locked' WHEN x.pm_on IS NOT NULL AND x.pot_on IS NOT NULL THEN 'ready' ELSE 'calibrating' END AS state,
    CASE WHEN mid THEN NULL WHEN x.tb_locked THEN x.tb_on WHEN x.pm_on IS NOT NULL AND x.pot_on IS NOT NULL THEN greatest(x.pm_on,x.pot_on) END AS locked_on
   FROM x)
  SELECT jsonb_build_object('seat','bg','mode','running','cycleId',cyc.id,'midYear',mid,
   'ready',count(*) FILTER (WHERE r.state='ready'),'locked',count(*) FILTER (WHERE r.state='locked'),'total',count(*),
   'rows',coalesce(jsonb_agg(jsonb_build_object('companyId',r.company_id,'label',r.label,'people',r.people,'state',r.state,'lockedOn',r.locked_on,'in',r.in_,'of',r.of_)
    ORDER BY array_position(ARRAY['ready','calibrating','locked'],r.state),lower(r.label),r.company_id),'[]'::jsonb))
  INTO status_json FROM status_rows r;
  RETURN status_json;
 END IF;

 WITH p AS (SELECT x.* FROM app.onehr_leader_status_people(cyc.id) x WHERE x.review_id=ANY(scope)),
 m AS (SELECT p.employment_id,p.manager_performance,coalesce(nullif(btrim(gm.segment),''),app.onehr_leader_status_department(p.employment_id)) AS batch,lk.locked_on
  FROM p LEFT JOIN LATERAL (SELECT q.segment FROM performance_calibration_group_member q WHERE q.tenant_id=viewer.tenant_id AND q.employment_id=p.employment_id
    AND q.group_id=ANY(group_ids) AND q.valid_from<=today AND (q.valid_to IS NULL OR q.valid_to>today) ORDER BY q.valid_from DESC,q.id LIMIT 1) gm ON true
  LEFT JOIN LATERAL (SELECT max((coalesce(e.performance_locked_at,s.performance_locked_at,e.locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date) AS locked_on
    FROM performance_onehr_calibration_entry e JOIN performance_onehr_calibration s ON s.id=e.session_id AND s.tenant_id=e.tenant_id
    WHERE e.review_id=p.review_id AND e.tenant_id=viewer.tenant_id AND s.cycle_id=cyc.id AND s.tier='group'
     AND (e.performance_locked_at IS NOT NULL OR s.performance_locked_at IS NOT NULL OR e.locked_at IS NOT NULL OR s.locked_at IS NOT NULL)) lk ON true),
 b AS (SELECT m.batch,count(*)::integer AS people,count(*) FILTER (WHERE m.manager_performance IS NOT NULL)::integer AS confirmed,
   bool_and(m.locked_on IS NOT NULL) AS all_locked,max(m.locked_on) AS locked_on,array_agg(m.employment_id) AS member_emps FROM m GROUP BY m.batch),
 x AS (SELECT b.*,dr.in_,dr.of_ FROM b LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE d.performance_on IS NOT NULL AND d.potential_on IS NOT NULL)::integer AS in_,count(*)::integer AS of_
   FROM app.onehr_leader_status_depts(cyc.id,b.member_emps) d WHERE mid) dr ON true),
 status_rows AS (SELECT x.batch,x.people,
   CASE WHEN mid THEN x.in_ ELSE x.confirmed END AS in_,CASE WHEN mid THEN x.of_ ELSE x.people END AS of_,
   CASE WHEN mid THEN CASE WHEN x.in_=x.of_ THEN 'ready' ELSE 'calibrating' END
    WHEN x.all_locked THEN 'locked' WHEN x.confirmed=x.people THEN 'ready' ELSE 'calibrating' END AS state,
   CASE WHEN NOT mid AND x.all_locked THEN x.locked_on END AS locked_on FROM x)
 SELECT jsonb_build_object('seat','group','mode','running','cycleId',cyc.id,'midYear',mid,
  'ready',count(*) FILTER (WHERE r.state='ready'),'locked',count(*) FILTER (WHERE r.state='locked'),'total',count(*),
  'rows',coalesce(jsonb_agg(jsonb_build_object('label',r.batch,'people',r.people,'state',r.state,'lockedOn',r.locked_on,'in',r.in_,'of',r.of_)
   ORDER BY array_position(ARRAY['ready','calibrating','locked'],r.state),lower(coalesce(r.batch,'')),r.batch NULLS LAST),'[]'::jsonb))
 INTO status_json FROM status_rows r;
 RETURN status_json;
END $$;
