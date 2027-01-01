SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- The 360 answers stay with who may read them.
--   app.onehr_assessment_inputs: no one gets a rater's own score. A calibrator of the person, or someone the 360 reading rule
--     lets in, gets one combined score, and only once the cycle's minimum number of raters has answered. Anyone else gets none,
--     marked held. The freeze works out the per-principle figures itself.
--   app.assessment_working_result: adds up in float8 as model.potential does, so an open band and its frozen one agree at a
--     threshold; Below Expectations with a High potential is Solid Core, as the freeze has always stored it.
--   app.onehr_freeze_result: works out the bands, their sources, the talent and the feedback itself, refuses a caller who names
--     other ones, and repeats the finalizing checks.
--   app.onehr_leader_result: a line manager gets no potential worked out from the 360 before they may read the 360.
--   app.onehr_result_card: the person never gets the raters' overall remarks.
-- No table, row or grant changes. Read cost: the inputs do one calibration look-up more per review and one row per rater less.
-- Rollback: put the five functions back as 0667, 12140 and 12150 left them.
CREATE OR REPLACE FUNCTION app.assessment_working_result(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r performance_onehr_review; cfg jsonb; pm text; pot text; pm_source text:='manager'; pot_source text:='manager';
 leadership_pct float8; leadership_sum float8; n integer; minimum integer; tech_score float8; tech_max float8; pct float8; w float8; full_n integer;
 d record; found_pm boolean:=false; found_pot boolean:=false; report jsonb; legacy_feedback jsonb;
BEGIN
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id();
 IF r.review_id IS NULL THEN RETURN NULL; END IF;
 SELECT policy INTO cfg FROM performance_onehr_cycle WHERE cycle_id=r.cycle_id AND tenant_id=r.tenant_id;
 pm:=CASE WHEN coalesce((cfg->'modules'->>'pm')::boolean,false) AND cfg->>'kind'<>'quarterly' THEN r.manager_performance END;
 minimum:=CASE WHEN regexp_replace(r.grade,'^JG\s*','','i') ~ '^\d+$' THEN (cfg->>'minValid')::integer ELSE 1 END;
 -- float8 in the order model.potential adds and divides, so an open band and the band that is frozen never differ at a threshold.
 SELECT count(*),count(nullif(v.maximum,0)),sum(app.onehr_adjusted_score(a.request_id,v.score,v.maximum)::float8/nullif(v.maximum,0)::float8*100 ORDER BY a.request_id) INTO n,full_n,leadership_sum
 FROM performance_onehr_panel a CROSS JOIN LATERAL (
  SELECT sum(CASE WHEN a.answers->>(s->>'id')='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END) score,
   sum(CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END) maximum FROM jsonb_array_elements(r.statements) s
 ) v WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL;
 leadership_pct:=CASE WHEN n=full_n AND n>=greatest(1,minimum) THEN leadership_sum/n END;
 IF coalesce((cfg->'modules'->>'tm')::boolean,false) AND n>=minimum THEN
  SELECT sum(CASE WHEN coalesce(s->>'manager',s->>'self')='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END),
   sum(CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END) INTO tech_score,tech_max FROM jsonb_array_elements(CASE WHEN r.competency_status='reviewed' THEN r.competencies ELSE '[]'::jsonb END) s;
  w:=coalesce((cfg->'weights'->>regexp_replace(r.grade,'^JG\s*','','i'))::float8,10000);
  pct:=CASE WHEN tech_max>0 AND w<10000 THEN (leadership_pct*w+(tech_score/tech_max*100)*(10000-w))/10000 ELSE leadership_pct END;
  pot:=CASE WHEN pct IS NULL THEN NULL WHEN pct<=(cfg->>'lowMaxPct')::float8 THEN 'Low' WHEN pct<=(cfg->>'midMaxPct')::float8 THEN 'Mid' ELSE 'High' END;
 END IF;
 FOR d IN SELECT ce.*,cs.tier,cs.mode,cs.performance_locked_at session_pm_lock,cs.potential_locked_at session_pot_lock
  FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id AND cs.tenant_id=ce.tenant_id
  WHERE ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id
  ORDER BY CASE cs.tier WHEN 'final' THEN 5 WHEN 'group' THEN 4 WHEN 'bg' THEN 3 WHEN 'bu' THEN 2 ELSE 1 END DESC
 LOOP
  IF d.tier='group' AND d.mode='blend' THEN CONTINUE; END IF;
  IF NOT found_pm AND d.performance IS NOT NULL AND (app.assessment_calibration_axis_confirmed(d.tier,d.performance_locked_at,d.session_pm_lock) OR d.tier='final') THEN pm:=d.performance;pm_source:=d.tier;found_pm:=true; END IF;
  IF NOT found_pot AND d.potential IS NOT NULL AND (app.assessment_calibration_axis_confirmed(d.tier,d.potential_locked_at,d.session_pot_lock) OR d.tier='final') THEN pot:=d.potential;pot_source:=d.tier;found_pot:=true; END IF;
 END LOOP;
 -- Agreement percentages are unweighted. Weighting belongs only to the potential calculation.
 SELECT jsonb_build_object('principles',coalesce((SELECT jsonb_agg(jsonb_build_object('principle',q.principle,'agreementPct',q.pct) ORDER BY q.ord) FROM (
  SELECT s->>'principle' principle,min(ord) ord,app.assessment_source_round(100.0*count(*) FILTER(WHERE a.answers->>(s->>'id')='yes')/nullif(count(*) FILTER(WHERE a.answers->>(s->>'id') IN ('yes','no')),0)) pct
  FROM jsonb_array_elements(r.statements) WITH ORDINALITY st(s,ord) LEFT JOIN performance_onehr_panel a ON a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL GROUP BY s->>'principle'
 ) q),'[]'::jsonb),'statements',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s->>'id','principle',s->>'principle','text',s->>'text','future',(s->>'future')::boolean,'agreementPct',(
  SELECT app.assessment_source_round(100.0*count(*) FILTER(WHERE a.answers->>(s->>'id')='yes')/nullif(count(*) FILTER(WHERE a.answers->>(s->>'id') IN ('yes','no')),0)) FROM performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL)) ORDER BY ord) FROM jsonb_array_elements(r.statements) WITH ORDINALITY q(s,ord)),'[]'::jsonb),
  'remarks',coalesce((SELECT jsonb_agg(btrim(a.remark) ORDER BY btrim(a.remark) COLLATE "C") FROM performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND btrim(a.remark)<>''),'[]'::jsonb),
  'comments',coalesce((SELECT jsonb_agg(jsonb_build_object('principle',c.key,'text',btrim(c.value)) ORDER BY c.key COLLATE "C",btrim(c.value) COLLATE "C") FROM performance_onehr_panel a CROSS JOIN LATERAL jsonb_each_text(app.assessment_principle_comments(r.statements,a.principle_comments)) c WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND btrim(c.value)<>'' AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.statements) s WHERE s->>'principle'=c.key)),'[]'::jsonb)) INTO report;
 SELECT coalesce(jsonb_agg(jsonb_build_object('principle',v.principle,'band',CASE WHEN v.pct<=(cfg->>'lowMaxPct')::numeric THEN 'Low' WHEN v.pct<=(cfg->>'midMaxPct')::numeric THEN 'Mid' ELSE 'High' END) ORDER BY v.principle),'[]'::jsonb) INTO legacy_feedback
 FROM (SELECT s->>'principle' principle,100*sum(CASE WHEN a.answers->>(s->>'id')='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END)/nullif(sum(CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END),0) pct FROM performance_onehr_panel a CROSS JOIN LATERAL jsonb_array_elements(r.statements) s WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL GROUP BY s->>'principle') v;
 RETURN jsonb_build_object('performance',pm,'potential',pot,'performanceSource',pm_source,'potentialSource',pot_source,
  'talent',CASE WHEN pm IS NULL OR pot IS NULL THEN NULL WHEN pm='BE' AND pot='High' THEN 'Solid Core' WHEN pm IN ('UA','BE') THEN 'PIP/Improvement' WHEN pot='High' AND pm IN ('AE','OU') THEN 'Super Star' WHEN pot='High' AND pm='ME' OR pot='Mid' AND pm IN ('AE','OU') THEN 'Star' ELSE 'Solid Core' END,
  'anonymousFeedback',report,'feedback',legacy_feedback,
  'valid',leadership_pct IS NOT NULL,'potentialPct',pct,
  'leadership',CASE WHEN leadership_pct IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('score',leadership_sum,'max',100*n,'count',n)) END);
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.assessment_working_result(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_assessment_inputs(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT jsonb_build_object('reviewId',r.review_id,'employmentId',r.employment_id,'companyId',r.company_id,'department',coalesce((SELECT d.name FROM assignment a JOIN department d ON d.id=a.department_id AND d.tenant_id=a.tenant_id WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (a.valid_to IS NULL OR a.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC,a.id LIMIT 1),''),'businessGroupId',coalesce((SELECT c.parent_company_id::text FROM company c WHERE c.id=r.company_id AND c.tenant_id=r.tenant_id),''),'businessGroup',coalesce((SELECT g.legal_name FROM company c JOIN company g ON g.id=c.parent_company_id AND g.tenant_id=c.tenant_id WHERE c.id=r.company_id AND c.tenant_id=r.tenant_id),''),'grade',r.grade,'name',p.full_name,'performance',CASE WHEN pm.ok THEN r.manager_performance END,'managerScore',CASE WHEN pm.ok THEN r.manager_score END,'finalized',EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=r.review_id),'competencyStatus',r.competency_status,'competencyAssigned',jsonb_array_length(r.competencies)>0,'selfCompetencies',CASE WHEN r.competency_status IN ('submitted','reviewed') THEN r.competencies ELSE '[]'::jsonb END,'submittedKpis',CASE WHEN r.results_submitted_at IS NOT NULL AND pm.ok THEN r.kpis ELSE '[]'::jsonb END,'competencies',CASE WHEN r.competency_status='reviewed' THEN r.competencies ELSE '[]'::jsonb END,'principles','[]'::jsonb,'leadership',CASE WHEN seen.ok THEN coalesce((
  -- One combined entry in float8, added up as model.potential does, and only once enough raters have answered.
  SELECT jsonb_build_array(jsonb_build_object('score',v.total,'max',100*v.raters,'count',v.raters)) FROM (
   SELECT count(*)::integer AS raters,sum(one.score::float8/one.maximum::float8*100 ORDER BY one.request_id) AS total FROM (
    SELECT a.request_id,x.maximum,app.onehr_adjusted_score(a.request_id,x.score,x.maximum) AS score
    FROM performance_onehr_panel a CROSS JOIN LATERAL (
     SELECT sum(CASE WHEN a.answers->>(st->>'id')='yes' THEN CASE WHEN (st->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END) AS score,
      sum(CASE WHEN (st->>'future')::boolean THEN 1.5 ELSE 1 END) AS maximum FROM jsonb_array_elements(r.statements) st) x
    WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND x.maximum>0) one) v
  WHERE v.raters>=greatest(1,(SELECT CASE WHEN regexp_replace(r.grade,'^JG\s*','','i') ~ '^\d+$' THEN (k.policy->>'minValid')::integer ELSE 1 END
   FROM performance_onehr_cycle k WHERE k.cycle_id=r.cycle_id AND k.tenant_id=r.tenant_id))),'[]'::jsonb) ELSE '[]'::jsonb END,
  'leadershipHeld',NOT seen.ok)
 FROM performance_onehr_review r JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 CROSS JOIN LATERAL (SELECT (app.onehr_cycle_admin(r.cycle_id) OR app.onehr_manager(r.review_id) OR EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id WHERE ce.review_id=r.review_id AND app.onehr_calibration_access(cs.id) AND NOT app.is_self_person(p.id))) AS ok OFFSET 0) pm
 CROSS JOIN LATERAL (SELECT (EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id WHERE ce.review_id=r.review_id AND app.onehr_calibration_access(cs.id) AND NOT app.is_self_person(p.id)) OR coalesce(app.onehr_result_360_visible(r.review_id),false)) AS ok OFFSET 0) seen
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(p.id) AND (pm.ok OR app.onehr_effective_reviewer(r.review_id))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_assessment_inputs(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_assessment_inputs(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_freeze_result(wanted_review uuid, wanted_result jsonb)
 RETURNS TABLE(id uuid, digest text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE target record;stored jsonb;worked jsonb;rated boolean;talented boolean;key text;
BEGIN
 IF jsonb_typeof(wanted_result) IS DISTINCT FROM 'object' OR wanted_result ? 'anonymousFeedback' THEN
  RAISE EXCEPTION 'The result must be an object without its feedback part' USING ERRCODE='invalid_parameter_value';
 END IF;
 IF wanted_review IS NULL OR NOT EXISTS(SELECT 1 FROM app.onehr_panel_admin_reviews(ARRAY[wanted_review])) THEN
  RAISE EXCEPTION 'Review is not available to this admin' USING ERRCODE='insufficient_privilege';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(wanted_review::text,0));
 SELECT o.tenant_id,o.review_id,o.cycle_id,o.employment_id,cfg.policy,c.status,r.closed_at INTO target FROM public.performance_onehr_review o
  JOIN public.performance_review r ON r.id=o.review_id AND r.tenant_id=o.tenant_id
  JOIN public.review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
  JOIN public.performance_onehr_cycle cfg ON cfg.cycle_id=o.cycle_id AND cfg.tenant_id=o.tenant_id
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id();
 IF EXISTS(SELECT 1 FROM public.performance_onehr_result x WHERE x.review_id=wanted_review AND x.tenant_id=target.tenant_id) THEN
  RAISE EXCEPTION 'This review already has its frozen result' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF target.status IS NULL OR target.status NOT IN ('open','calibration') OR target.closed_at IS NOT NULL THEN
  RAISE EXCEPTION 'This review is closed' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 -- The database works out the bands, where they come from, the talent and the feedback. What the caller sends is only checked.
 worked:=app.assessment_working_result(wanted_review);
 rated:=coalesce((target.policy->'modules'->>'pm')::boolean,false) AND target.policy->>'kind' IS DISTINCT FROM 'quarterly';
 talented:=coalesce((target.policy->'modules'->>'tm')::boolean,false);
 IF EXISTS(WITH tiers AS (
   SELECT s.tier,s.mode,e.potential,array_position(ARRAY['hod','bu','bg','group','final'],s.tier) AS ord,
    app.assessment_calibration_axis_confirmed(s.tier,e.performance_locked_at,s.performance_locked_at) AS pm_locked,
    app.assessment_calibration_axis_confirmed(s.tier,e.potential_locked_at,s.potential_locked_at) AS pot_locked
   FROM public.performance_onehr_calibration_entry e JOIN public.performance_onehr_calibration s ON s.id=e.session_id AND s.tenant_id=e.tenant_id
   WHERE e.review_id=target.review_id AND e.tenant_id=target.tenant_id AND NOT (s.tier='group' AND s.mode='blend')
  ), marked AS (
   SELECT t.*,NOT (t.tier='bg' AND EXISTS(SELECT 1 FROM tiers g WHERE g.tier='group' AND g.mode='replace' AND g.pm_locked)) AS for_pm FROM tiers t)
  SELECT 1 FROM marked m WHERE m.tier<>'final' AND (
   rated AND m.for_pm AND NOT m.pm_locked AND NOT EXISTS(SELECT 1 FROM marked h WHERE h.ord>m.ord AND h.for_pm AND h.pm_locked)
   OR talented AND (m.tier<>'group' OR m.potential IS NOT NULL) AND NOT m.pot_locked AND NOT EXISTS(SELECT 1 FROM marked h WHERE h.ord>m.ord AND h.pot_locked))) THEN
  RAISE EXCEPTION 'Lock every assigned calibration scope or its superseding tier before finalizing.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF talented AND NOT (worked->>'valid')::boolean AND worked->>'potentialSource'='manager' THEN
  RAISE EXCEPTION 'Complete the required valid 360 submissions first.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF rated AND worked->>'performance' IS NULL OR talented AND worked->>'potential' IS NULL THEN
  RAISE EXCEPTION 'Complete every enabled assessment axis before finalizing.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 FOREACH key IN ARRAY ARRAY['performance','potential','performanceSource','potentialSource','talent'] LOOP
  IF wanted_result ? key AND wanted_result->key IS DISTINCT FROM worked->key THEN
   RAISE EXCEPTION 'The % given does not match the assessment.',key USING ERRCODE='invalid_parameter_value';
  END IF;
 END LOOP;
 stored:=wanted_result
  ||jsonb_build_object('performance',worked->'performance','potential',worked->'potential','performanceSource',worked->'performanceSource','potentialSource',worked->'potentialSource',
   'talent',worked->'talent','feedback',worked->'feedback','anonymousFeedback',worked->'anonymousFeedback','potentialPct',worked->'potentialPct',
   'provenance',CASE WHEN jsonb_typeof(wanted_result->'provenance')='object' THEN wanted_result->'provenance' ELSE '{}'::jsonb END||jsonb_build_object('leadership',worked->'leadership'));
 RETURN QUERY INSERT INTO public.performance_onehr_result(tenant_id,review_id,cycle_id,employment_id,result,digest,performance_released_at,potential_released_at,talent_released_at,feedback_released_at)
  SELECT target.tenant_id,target.review_id,target.cycle_id,target.employment_id,stored,
   encode(sha256(convert_to(jsonb_build_object('reviewId',target.review_id,'policy',target.policy,'result',stored)::text,'UTF8')),'hex'),
   rel.performance_released_at,rel.potential_released_at,rel.talent_released_at,rel.feedback_released_at
  FROM (SELECT 1) one LEFT JOIN public.performance_assessment_release rel ON rel.review_id=target.review_id AND rel.tenant_id=target.tenant_id
  RETURNING performance_onehr_result.id,performance_onehr_result.digest;
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_freeze_result(uuid,jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_freeze_result(uuid,jsonb) TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_leader_result(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE leader text; r performance_onehr_review; mid boolean; rel performance_assessment_release; f performance_onehr_result; snap jsonb; outcome jsonb;
 counted boolean; axis text; axes jsonb:='[]'::jsonb; upto text; fully boolean; hidden boolean; before text; steps jsonb; s record; st text; final_band text;
 released boolean; self_pot text; pct numeric; w numeric; talent_open boolean; all_full boolean:=true; seen360 boolean; held boolean;
BEGIN
 leader:=app.onehr_leader_role(wanted_review);
 IF leader IS NULL THEN RETURN NULL; END IF;
 -- A line manager reads a potential worked out from the 360 only when they may read the 360 itself.
 seen360:=leader<>'lm' OR coalesce(app.onehr_result_360_visible(wanted_review),false);
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id();
 SELECT coalesce(c.policy->>'kind','year_end')='mid_year' INTO mid FROM performance_onehr_cycle c WHERE c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id;
 SELECT * INTO rel FROM performance_assessment_release WHERE review_id=r.review_id AND tenant_id=r.tenant_id;
 SELECT * INTO f FROM performance_onehr_result WHERE review_id=r.review_id AND tenant_id=r.tenant_id;
 -- Participation without the caller-visibility arm (app.assessment_review_participates also asks whether the
 -- caller can see the person, which a seat holder need not): app.assessment_review_eligible, the same snapshot,
 -- terminated and override arms plus the unit rule (E1). A person taken out of the cycle, alone or with their unit,
 -- has no working result to read; a frozen result is read as before (D7).
 counted:=app.assessment_review_eligible(r.review_id);
 IF f.id IS NULL AND NOT counted THEN
  RETURN jsonb_build_object('role',leader,'midYear',mid,'frozen',false,'axes','[]'::jsonb,'talent',NULL);
 END IF;
 SELECT snapshot INTO snap FROM performance_assessment_rating_record WHERE review_id=r.review_id AND tenant_id=r.tenant_id;
 outcome:=CASE WHEN f.id IS NOT NULL THEN f.result ELSE app.assessment_working_result(r.review_id) END;
 -- Self potential, from the recorded 360 percentage and the person's own competency answers (model.potential).
 w:=coalesce((snap->'configuration'->>'weight360')::numeric,10000);
 IF seen360 AND coalesce((snap->>'valid')::boolean,false) AND snap->>'potential360Pct' IS NOT NULL AND snap->>'competencySelf' IS NOT NULL AND coalesce((snap->>'competencyMax')::numeric,0)>0 THEN
  pct:=CASE WHEN w<10000 THEN ((snap->>'potential360Pct')::numeric*w+100*(snap->>'competencySelf')::numeric/(snap->>'competencyMax')::numeric*(10000-w))/10000 ELSE (snap->>'potential360Pct')::numeric END;
  self_pot:=CASE WHEN pct<=(snap->'configuration'->>'lowMaxPct')::numeric THEN 'Low' WHEN pct<=(snap->'configuration'->>'midMaxPct')::numeric THEN 'Mid' ELSE 'High' END;
 END IF;
 upto:=CASE leader WHEN 'lm' THEN 'lm' WHEN 'hod' THEN 'hod' WHEN 'bu' THEN CASE WHEN mid THEN 'hod' ELSE 'bu' END END;
 FOREACH axis IN ARRAY ARRAY['performance','potential'] LOOP
  final_band:=outcome->>axis;
  held:=axis='potential' AND NOT seen360 AND coalesce(outcome->>'potentialSource','manager')='manager';
  released:=CASE axis WHEN 'performance' THEN rel.performance_leader_released_at IS NOT NULL ELSE rel.potential_leader_released_at IS NOT NULL END;
  fully:=leader IN ('bg','group') OR coalesce(released,false) OR final_band IS NULL;
  IF final_band IS NOT NULL AND NOT fully THEN all_full:=false; END IF;
  hidden:=false; before:=NULL; steps:='[]'::jsonb;
  FOR s IN
   SELECT q.tier,q.ord,q.band,q.why FROM (
    SELECT 'self'::text AS tier,1 AS ord,CASE axis WHEN 'performance' THEN snap->>'selfBand' ELSE self_pot END AS band,''::text AS why
    UNION ALL
    SELECT 'lm',2,CASE axis WHEN 'performance' THEN r.manager_performance
     ELSE CASE WHEN seen360 AND coalesce((snap->>'valid')::boolean,false) AND coalesce(snap->>'competencyStatus','reviewed')='reviewed' THEN snap->>'computedPotential' END END,''
    UNION ALL
    SELECT t.tier,t.ord,(SELECT CASE axis WHEN 'performance' THEN ce.performance ELSE ce.potential END
      FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id AND cs.tenant_id=ce.tenant_id
      WHERE ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id AND cs.tier=t.tier AND NOT (cs.tier='group' AND cs.mode='blend')
       AND (cs.tier='final' OR CASE axis WHEN 'performance' THEN app.assessment_calibration_axis_confirmed(cs.tier,ce.performance_locked_at,cs.performance_locked_at)
        ELSE app.assessment_calibration_axis_confirmed(cs.tier,ce.potential_locked_at,cs.potential_locked_at) END)
      ORDER BY ce.id LIMIT 1),
     coalesce((SELECT CASE axis WHEN 'performance' THEN ce.performance_note ELSE ce.potential_note END
      FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id AND cs.tenant_id=ce.tenant_id
      WHERE ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id AND cs.tier=t.tier AND NOT (cs.tier='group' AND cs.mode='blend')
      ORDER BY ce.id LIMIT 1),'')
    FROM (VALUES ('hod',3),('bu',4),('bg',5),('group',6),('final',7)) t(tier,ord)
   ) q ORDER BY q.ord
  LOOP
   IF mid AND s.tier IN ('bu','bg','group') THEN CONTINUE; END IF;
   IF s.tier IN ('group','final') AND (s.band IS NULL OR hidden) THEN CONTINUE; END IF;
   IF hidden THEN
    steps:=steps||jsonb_build_object('tier',s.tier,'band',NULL,'state','hidden','why','');
    CONTINUE;
   END IF;
   st:=CASE WHEN s.band IS NULL THEN 'none' WHEN before IS NULL THEN 'set' WHEN s.band=before THEN 'kept' ELSE 'moved' END;
   steps:=steps||jsonb_build_object('tier',s.tier,'band',s.band,'state',st,'why',CASE WHEN s.tier IN ('self','lm') OR s.band IS NULL THEN '' ELSE btrim(coalesce(s.why,'')) END);
   before:=coalesce(s.band,before);
   IF NOT fully AND upto=s.tier THEN hidden:=true; END IF;
  END LOOP;
  axes:=axes||jsonb_build_array(jsonb_build_object('axis',axis,'steps',steps,'final',CASE WHEN fully AND NOT held THEN final_band END,'full',fully AND NOT held,'hasResult',final_band IS NOT NULL));
 END LOOP;
 talent_open:=leader IN ('bg','group') OR rel.talent_leader_released_at IS NOT NULL OR all_full;
 RETURN jsonb_build_object('role',leader,'midYear',mid,'frozen',f.id IS NOT NULL,'axes',axes,'talent',CASE WHEN talent_open AND (seen360 OR coalesce(outcome->>'potentialSource','manager')<>'manager') THEN outcome->>'talent' END);
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_leader_result(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_leader_result(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_result_card(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
   'anonymousFeedback',CASE WHEN NOT panel THEN 'null'::jsonb WHEN own AND jsonb_typeof(value->'anonymousFeedback')='object' THEN value->'anonymousFeedback'||'{"remarks":[]}'::jsonb ELSE value->'anonymousFeedback' END,
   'feedback',CASE WHEN panel THEN coalesce(value->'feedback','[]'::jsonb) ELSE '[]'::jsonb END));
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_result_card(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_result_card(uuid) TO ai_hr_app;
