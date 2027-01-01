SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- One rule for how many raters a 360 needs, and a 360 report that waits for them.
--   app.onehr_360_minimum: a numbered grade, or none on file, needs the cycle's minimum; a lettered grade has one rater.
--   app.assessment_working_result, app.onehr_assessment_inputs, app.assessment_rating_record_capture and
--     app.assessment_potential_source all ask it.
--   app.assessment_release_needs_result: a 360 report is released once that many raters have submitted; a calibrated
--     potential lets the result itself close with fewer.
--   app.onehr_result_360_visible: a company's administrator reads a closed 360 only with that many raters in, and the others a
--     line manager needs are counted as people, not as job rows.
-- No table, row or grant changes. Read cost: one count over the review's own panel rows per release, and per closed review an administrator opens.
-- Rollback: put the six functions back as 0667, 12170, 12180 and 12200 left them, then drop app.onehr_360_minimum.
CREATE OR REPLACE FUNCTION app.onehr_360_minimum(grade text,policy jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT CASE WHEN btrim(regexp_replace(coalesce(grade,''),'^\s*JG\s*','','i')) ~ '^\d*$' THEN greatest(1,coalesce((policy->>'minValid')::integer,4)) ELSE 1 END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_minimum(text,jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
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
 minimum:=app.onehr_360_minimum(r.grade,cfg);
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
  WHERE v.raters>=(SELECT app.onehr_360_minimum(r.grade,k.policy)
   FROM performance_onehr_cycle k WHERE k.cycle_id=r.cycle_id AND k.tenant_id=r.tenant_id)),'[]'::jsonb) ELSE '[]'::jsonb END,
  'leadershipHeld',NOT seen.ok)
 FROM performance_onehr_review r JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 CROSS JOIN LATERAL (SELECT (app.onehr_cycle_admin(r.cycle_id) OR app.onehr_manager(r.review_id) OR EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id WHERE ce.review_id=r.review_id AND app.onehr_calibration_access(cs.id) AND NOT app.is_self_person(p.id))) AS ok OFFSET 0) pm
 CROSS JOIN LATERAL (SELECT (EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id WHERE ce.review_id=r.review_id AND app.onehr_calibration_access(cs.id) AND NOT app.is_self_person(p.id)) OR coalesce(app.onehr_result_360_visible(r.review_id),false)) AS ok OFFSET 0) seen
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(p.id) AND (pm.ok OR app.onehr_effective_reviewer(r.review_id))
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_rating_record_capture(wanted_review uuid, event text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r performance_onehr_review; cfg jsonb; snapshot jsonb; identity jsonb; effective jsonb; tiers jsonb;
 self_score numeric; covered numeric; total numeric; self_band text; mech text; minima jsonb; threshold record;
 submitted integer; maximum numeric; average_score numeric; tc_self numeric; tc_reviewed numeric; tc_max numeric;
 w numeric; pct360 numeric; pcttech numeric; pct numeric; combined_max numeric; combined_score numeric; computed_pot text; minimum integer; closed boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(wanted_review::text,0));
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id();
 IF r.review_id IS NULL OR NOT EXISTS(SELECT 1 FROM app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) OR EXISTS(SELECT 1 FROM performance_assessment_rating_record rr WHERE rr.review_id=r.review_id AND rr.frozen_at IS NOT NULL) THEN RETURN false; END IF;
 SELECT c.policy,rc.status='closed' INTO cfg,closed FROM performance_onehr_cycle c JOIN review_cycle rc ON rc.id=c.cycle_id AND rc.tenant_id=c.tenant_id WHERE c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id;
 SELECT jsonb_build_object('employeeId',coalesce(e.employee_code,e.id::text),'name',p.full_name,'businessGroup',coalesce(bg.legal_name,co.legal_name),'company',co.legal_name,'department',d.name,'grade',r.grade,'title',pos.title) INTO identity
 FROM employment e JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id JOIN company co ON co.id=e.company_id AND co.tenant_id=e.tenant_id LEFT JOIN company bg ON bg.id=co.parent_company_id AND bg.tenant_id=e.tenant_id
 LEFT JOIN LATERAL (SELECT a.* FROM assignment a WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (a.valid_to IS NULL OR a.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC,a.id LIMIT 1) a ON true
 LEFT JOIN department d ON d.id=a.department_id AND d.tenant_id=e.tenant_id LEFT JOIN position pos ON pos.id=a.position_id AND pos.tenant_id=e.tenant_id WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id;
 mech:=r.kpis->0->'scoring'->>'mechanism';
 SELECT sum((k->>'weightBp')::numeric),sum((k->>'weightBp')::numeric) FILTER(WHERE k->>'actual' IS NOT NULL),
 sum((k->>'weightBp')::numeric*app.assessment_kpi_score((k->>'actual')::numeric,k->'scoring'))/nullif(sum((k->>'weightBp')::numeric) FILTER(WHERE k->>'actual' IS NOT NULL),0)
 INTO total,covered,self_score FROM jsonb_array_elements(r.kpis) k;
 minima:=CASE WHEN mech='A' THEN cfg->'aBands' ELSE (SELECT b->'minima' FROM jsonb_array_elements(cfg->'bBands') b WHERE b->>'companyId'=r.company_id::text) END;
 IF self_score IS NOT NULL THEN
  FOR threshold IN SELECT v::numeric value,i FROM jsonb_array_elements_text(minima) WITH ORDINALITY q(v,i) LOOP
   IF self_score>=threshold.value THEN self_band:=(ARRAY['UA','BE','ME','AE','OU'])[threshold.i]; END IF;
  END LOOP;
 END IF;
 SELECT coalesce(sum(CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END),0) INTO maximum FROM jsonb_array_elements(r.statements) s;
 SELECT count(*),avg(app.onehr_adjusted_score(a.request_id,(SELECT sum(CASE WHEN a.answers->>(s->>'id')='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END) FROM jsonb_array_elements(r.statements) s),maximum))
 INTO submitted,average_score FROM performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL;
 SELECT sum(CASE WHEN s->>'self'='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END),
 sum(CASE WHEN coalesce(s->>'manager',s->>'self')='yes' THEN CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END),
 sum(CASE WHEN (s->>'future')::boolean THEN 1.5 ELSE 1 END) INTO tc_self,tc_reviewed,tc_max FROM jsonb_array_elements(r.competencies) s;
 IF r.competency_status<>'reviewed' THEN tc_reviewed:=NULL; END IF;
 w:=coalesce((cfg->'weights'->>r.grade)::numeric,10000);
 pct360:=100*average_score/nullif(maximum,0);pcttech:=100*tc_reviewed/nullif(tc_max,0);
 pct:=CASE WHEN pcttech IS NOT NULL AND w<10000 THEN (pct360*w+pcttech*(10000-w))/10000 ELSE pct360 END;
 combined_max:=CASE WHEN pcttech IS NOT NULL AND w<10000 THEN maximum+tc_max ELSE maximum END;
 combined_score:=pct*combined_max/100;
 computed_pot:=CASE WHEN pct IS NULL THEN NULL WHEN pct<=(cfg->>'lowMaxPct')::numeric THEN 'Low' WHEN pct<=(cfg->>'midMaxPct')::numeric THEN 'Mid' ELSE 'High' END;
 minimum:=app.onehr_360_minimum(r.grade,cfg);
 effective:=app.assessment_working_result(r.review_id);
 SELECT coalesce(jsonb_object_agg(q.tier,q.value),'{}'::jsonb) INTO tiers FROM (
  SELECT cs.tier,jsonb_build_object('performance',CASE WHEN app.assessment_calibration_axis_confirmed(cs.tier,ce.performance_locked_at,cs.performance_locked_at) OR cs.tier='final' THEN ce.performance END,
   'potential',CASE WHEN app.assessment_calibration_axis_confirmed(cs.tier,ce.potential_locked_at,cs.potential_locked_at) OR cs.tier='final' THEN ce.potential END) value
  FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id AND cs.tenant_id=ce.tenant_id WHERE ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id AND NOT(cs.tier='group' AND cs.mode='blend')
 ) q;
 snapshot:=identity||jsonb_build_object('mechanism',mech,'selfScore',self_score,'selfBand',self_band,'weightCovered',covered,'weightTotal',total,'managerScore',r.manager_score,'managerBand',r.manager_performance,
 'performance',effective->'performance','performanceSource',effective->'performanceSource','leadershipScore',average_score,'leadershipMax',nullif(maximum,0),'submitted',submitted,'valid',submitted>=minimum,
 'competencyStatus',CASE WHEN jsonb_array_length(r.competencies)>0 THEN r.competency_status END,'competencySelf',tc_self,'competencyReviewed',tc_reviewed,'competencyMax',tc_max,
 'potentialScore',combined_score,'potentialMax',nullif(combined_max,0),'potential360Pct',pct360,'potentialCompetencyPct',pcttech,'potentialBasis',CASE WHEN average_score IS NULL THEN 'none' WHEN pcttech IS NOT NULL AND w<10000 THEN 'combined' ELSE '360_only' END,
 'computedPotential',computed_pot,'potential',effective->'potential','potentialSource',effective->'potentialSource','tiers',tiers,
 'configuration',jsonb_build_object('lowMaxPct',cfg->'lowMaxPct','midMaxPct',cfg->'midMaxPct','weight360',w));
 INSERT INTO performance_assessment_rating_record(review_id,tenant_id,snapshot,last_event,recorded_by,frozen_at)
 VALUES(r.review_id,r.tenant_id,snapshot,event,app.current_user_id(),CASE WHEN closed THEN now() END)
 ON CONFLICT(review_id) DO UPDATE SET snapshot=excluded.snapshot,last_event=excluded.last_event,recorded_by=excluded.recorded_by,recorded_at=now(),frozen_at=excluded.frozen_at WHERE performance_assessment_rating_record.frozen_at IS NULL;
 RETURN FOUND;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_potential_source(wanted_review uuid, wanted_session uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH scope AS (
  SELECT r.*,c.policy,p.full_name,
   app.onehr_360_minimum(r.grade,c.policy) AS minimum
  FROM performance_onehr_review r JOIN performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(e.person_id)
   AND app.assessment_review_participates(r.review_id) AND coalesce((c.policy->'modules'->>'tm')::boolean,false)
   AND coalesce((c.policy->'modules'->>'calibration')::boolean,true)
   AND EXISTS(SELECT 1 FROM performance_onehr_calibration s JOIN performance_onehr_calibration_entry ce ON ce.session_id=s.id AND ce.tenant_id=s.tenant_id
    WHERE s.tenant_id=r.tenant_id AND s.cycle_id=r.cycle_id AND ce.review_id=r.review_id AND (wanted_session IS NULL OR s.id=wanted_session) AND app.onehr_calibration_access(s.id))
 ), panels AS (
  SELECT a.answers,app.assessment_principle_comments(r.statements,a.principle_comments) AS comments,a.remark
  FROM scope r JOIN performance_onehr_panel a ON a.review_id=r.review_id AND a.tenant_id=r.tenant_id WHERE a.submitted_at IS NOT NULL AND a.archived_at IS NULL
 ), counted AS (
  SELECT r.*,(SELECT count(*) FROM panels) AS raters,(SELECT count(*) FROM panels)>=r.minimum AND jsonb_array_length(r.statements)>0 AS valid FROM scope r
 ), principle_names AS (
  SELECT r.statements,st->>'principle' AS name,coalesce(st->>'principleDescription','') AS description,min(ord) AS position
  FROM counted r CROSS JOIN LATERAL jsonb_array_elements(r.statements) WITH ORDINALITY q(st,ord) WHERE r.valid GROUP BY r.statements,st->>'principle',coalesce(st->>'principleDescription','')
 ), principles AS (
  SELECT p.name,p.description,p.position,
   (SELECT count(*) FROM panels a CROSS JOIN LATERAL jsonb_array_elements(p.statements) q WHERE q->>'principle'=p.name AND a.answers->>(q->>'id')='yes') AS yes,
   (SELECT count(*) FROM panels a CROSS JOIN LATERAL jsonb_array_elements(p.statements) q WHERE q->>'principle'=p.name AND a.answers->>(q->>'id') IN ('yes','no')) AS total,
   coalesce((SELECT jsonb_agg(a.comments->>p.name ORDER BY lower(a.comments->>p.name) COLLATE "C",a.comments->>p.name COLLATE "C") FROM panels a WHERE btrim(coalesce(a.comments->>p.name,''))<>''),'[]'::jsonb) AS comments
  FROM principle_names p
 )
 SELECT jsonb_build_object('name',r.full_name,'valid',r.valid,'raters',r.raters,'minimum',r.minimum,
  'principles',coalesce((SELECT jsonb_agg(jsonb_build_object('name',name,'description',description,'yes',yes,'total',total,'comments',comments) ORDER BY position) FROM principles),'[]'::jsonb),
  'remarks',CASE WHEN r.valid THEN coalesce((SELECT jsonb_agg(remark ORDER BY lower(remark) COLLATE "C",remark COLLATE "C") FROM panels WHERE btrim(remark)<>''),'[]'::jsonb) ELSE '[]'::jsonb END,
  'competencyStatus',CASE WHEN r.valid AND jsonb_array_length(r.competencies)>0 THEN r.competency_status ELSE NULL END,
  'competencyRemark',CASE WHEN r.valid AND r.competency_status IN ('submitted','reviewed') THEN r.competency_self_remark ELSE '' END,
  'managerRemark',CASE WHEN r.valid AND r.competency_status='reviewed' THEN r.competency_manager_remark ELSE '' END,
  'managerSections',CASE WHEN r.valid AND r.competency_status='reviewed' THEN r.competency_manager_sections ELSE '{}'::jsonb END,
  'competencies',CASE WHEN r.valid AND r.competency_status='reviewed' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('text',s->>'text','skillTitle',coalesce(s->>'skillTitle',s->>'text'),'principle',s->>'principle','future',(s->>'future')::boolean,'self',s->'self','manager',s->'manager','managerRemark',coalesce(s->>'managerRemark','')) ORDER BY ord) FROM jsonb_array_elements(r.competencies) WITH ORDINALITY q(s,ord)),'[]'::jsonb) ELSE '[]'::jsonb END)
 FROM counted r
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_release_needs_result()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE answered integer; needed integer;
BEGIN
 IF NEW.feedback_released_at IS NULL OR TG_OP='UPDATE' AND NEW.feedback_released_at IS NOT DISTINCT FROM OLD.feedback_released_at
  AND NEW.review_id=OLD.review_id THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.performance_onehr_result r WHERE r.review_id=NEW.review_id AND r.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'Close this assessment before releasing its 360 report.' USING ERRCODE='check_violation';
 END IF;
 -- The same lock closing a result takes, so an answer cannot leave the panel between this count and the release.
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.review_id::text,0));
 SELECT app.onehr_360_minimum(r.grade,c.policy),(SELECT count(DISTINCT p.peer_employment_id) FROM public.performance_onehr_panel p
   WHERE p.review_id=r.review_id AND p.tenant_id=r.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL)
  INTO needed,answered FROM public.performance_onehr_review r JOIN public.performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
  WHERE r.review_id=NEW.review_id AND r.tenant_id=NEW.tenant_id;
 IF needed IS NULL OR answered<needed THEN
  RAISE EXCEPTION 'Only % of % raters have submitted. Ask for more before releasing.',coalesce(answered,0),coalesce(needed,1) USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_result_360_visible(wanted_review uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE r public.performance_onehr_review; subject public.employment; own uuid[]; supers uuid[]; closed boolean; shared boolean; others integer; answered integer;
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
  SELECT count(DISTINCT e.person_id) INTO others FROM public.performance_onehr_panel a JOIN public.employment e ON e.id=a.peer_employment_id AND e.tenant_id=a.tenant_id
  WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND e.id<>ALL(own) AND NOT app.is_self_person(e.person_id) AND e.person_id<>subject.person_id;
  RETURN shared AND others>=3;
 END IF;
 IF EXISTS(SELECT 1 FROM public.performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.peer_employment_id=ANY(own)) THEN RETURN false; END IF;
 IF NOT (app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id)) THEN RETURN false; END IF;
 SELECT count(DISTINCT a.peer_employment_id) INTO answered FROM public.performance_onehr_panel a
  WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL;
 RETURN answered>=(SELECT app.onehr_360_minimum(r.grade,c.policy) FROM public.performance_onehr_cycle c WHERE c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id);
END $function$;
