SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- 360 readers follow the reader's role and whether the 360 has closed.
--   app.onehr_360_calibrator: a named reviewer or a seat holder of the calibration. The company's HR role alone is not one.
--   app.onehr_360_closed: the result or cycle is closed, the 360 window has ended, or every current rater has answered.
--   app.onehr_360_bands: the potential bands kept with the rating record, in words.
--   app.onehr_360_manager_ready: closed, enough different people answered, and released. A line manager reads the score then.
--   app.onehr_assessment_inputs, assessment_potential_source, assessment_talent_source: read by those rules. Before the close
--     a calibrator reads the bands; the combined score and the counts come after it.
--   app.onehr_result_360_visible: counts people, not employments. app.onehr_leader_result: the line manager's rule above.
--   app.onehr_manager_panel, app.onehr_panel_members: rows come back in name order.
--   app.assessment_rating_record_capture: a grade kept as "JG 12" finds its weight, as in the app.
--   app.onehr_panel_own_card: applies to every role but the table's owner.
--   app.peer_feedback_not_360 on peer_feedback: a 360 request is answered in the 360 form only.
--   app.onehr_panel_answer_window on performance_onehr_panel: no answer after the 360's closing time.
--   Policy assessment_result_dispatch_read on performance_onehr_result is dropped; the reminder job does not read results.
-- No table or column changes. Read cost: per review one lookup each in the calibration entries, the panel and the release row.
-- Rollback: put the nine functions back as 12220 left them, drop the two triggers and the six new functions, restore the policy.
CREATE OR REPLACE FUNCTION app.onehr_360_calibrator(wanted_review uuid, wanted_session uuid DEFAULT NULL)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- True for a named reviewer or a seat holder of a calibration that holds this review. The company's HR role alone is not one.
 SELECT EXISTS(SELECT 1 FROM public.performance_onehr_calibration_entry ce
   JOIN public.performance_onehr_calibration cs ON cs.id=ce.session_id AND cs.tenant_id=ce.tenant_id
   JOIN public.employment e ON e.id=ce.employment_id AND e.tenant_id=ce.tenant_id
  WHERE ce.review_id=wanted_review AND ce.tenant_id=app.current_tenant_id()
   AND (wanted_session IS NULL OR cs.id=wanted_session)
   AND app.onehr_calibration_reviewer(cs.id,app.current_user_id()) AND NOT app.is_self_person(e.person_id))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_calibrator(uuid,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_360_closed(wanted_review uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- True once nobody can still answer: the result or the cycle is closed, the 360 window has ended, or every current rater has answered.
 SELECT EXISTS(SELECT 1 FROM public.performance_onehr_review r
   JOIN public.performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
   JOIN public.review_cycle rc ON rc.id=r.cycle_id AND rc.tenant_id=r.tenant_id
  WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id()
   AND (EXISTS(SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id=r.review_id AND f.tenant_id=r.tenant_id AND f.frozen_at<now())
    OR rc.status='closed' OR nullif(c.policy->'windows'->'f360'->>'closesAt','')::timestamptz<=now()
    OR (EXISTS(SELECT 1 FROM public.performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.archived_at IS NULL)
     AND NOT EXISTS(SELECT 1 FROM public.performance_onehr_panel a WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.archived_at IS NULL AND a.submitted_at IS NULL))))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_closed(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_360_bands(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- The two potential bands kept with the rating record, as words, without the score behind them.
 SELECT jsonb_build_object(
  'manager',max(CASE WHEN (x.s->>'valid')::boolean AND coalesce(x.s->>'competencyStatus','reviewed')='reviewed' THEN x.s->>'computedPotential' END),
  'self',max(CASE WHEN x.pct IS NULL THEN NULL WHEN x.pct<=(x.cfg->>'lowMaxPct')::numeric THEN 'Low' WHEN x.pct<=(x.cfg->>'midMaxPct')::numeric THEN 'Mid' ELSE 'High' END))
 FROM (SELECT v.s,v.cfg,CASE WHEN NOT coalesce((v.s->>'valid')::boolean,false) OR (v.s->>'potential360Pct') IS NULL OR (v.s->>'competencySelf') IS NULL
    OR NOT coalesce((v.s->>'competencyMax')::numeric>0,false) THEN NULL
   WHEN v.w<10000 THEN ((v.s->>'potential360Pct')::numeric*v.w+100*(v.s->>'competencySelf')::numeric/(v.s->>'competencyMax')::numeric*(10000-v.w))/10000
   ELSE (v.s->>'potential360Pct')::numeric END AS pct
  FROM (SELECT d.snapshot s,d.snapshot->'configuration' cfg,coalesce((d.snapshot->'configuration'->>'weight360')::numeric,10000) w
   FROM public.performance_assessment_rating_record d WHERE d.review_id=wanted_review AND d.tenant_id=app.current_tenant_id()) v) x
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_bands(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_360_manager_ready(wanted_review uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- The line manager reads the 360 score and band only when the 360 is closed, enough different people answered, and it has been released.
 SELECT (app.onehr_manager(wanted_review) OR app.onehr_effective_reviewer(wanted_review)) AND app.onehr_360_closed(wanted_review)
  AND EXISTS(SELECT 1 FROM public.performance_onehr_review r
   JOIN public.performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
   JOIN public.performance_review v ON v.id=r.review_id AND v.tenant_id=r.tenant_id
   JOIN public.employment s ON s.id=v.employment_id AND s.tenant_id=v.tenant_id
   JOIN public.performance_assessment_release x ON x.review_id=r.review_id AND x.tenant_id=r.tenant_id
    AND (x.feedback_released_at IS NOT NULL OR x.potential_leader_released_at IS NOT NULL)
   WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id()
    AND (SELECT count(DISTINCT e.person_id) FROM public.performance_onehr_panel a JOIN public.employment e ON e.id=a.peer_employment_id AND e.tenant_id=a.tenant_id
     WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND e.person_id<>s.person_id)
     >=app.onehr_360_minimum(r.grade,c.policy))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_manager_ready(uuid) FROM PUBLIC,ai_hr_app;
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
 SELECT count(DISTINCT e.person_id) INTO answered FROM public.performance_onehr_panel a JOIN public.employment e ON e.id=a.peer_employment_id AND e.tenant_id=a.tenant_id
  WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND e.person_id<>subject.person_id;
 RETURN answered>=(SELECT app.onehr_360_minimum(r.grade,c.policy) FROM public.performance_onehr_cycle c WHERE c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id);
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
   SELECT count(*)::integer AS raters,count(DISTINCT one.person_id) AS people,sum(one.score::float8/one.maximum::float8*100 ORDER BY one.request_id) AS total FROM (
    SELECT a.request_id,pe.person_id,x.maximum,app.onehr_adjusted_score(a.request_id,x.score,x.maximum) AS score
    FROM performance_onehr_panel a JOIN employment pe ON pe.id=a.peer_employment_id AND pe.tenant_id=a.tenant_id CROSS JOIN LATERAL (
     SELECT sum(CASE WHEN a.answers->>(st->>'id')='yes' THEN CASE WHEN (st->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END) AS score,
      sum(CASE WHEN (st->>'future')::boolean THEN 1.5 ELSE 1 END) AS maximum FROM jsonb_array_elements(r.statements) st) x
    WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND x.maximum>0) one) v
  WHERE v.people>=(SELECT app.onehr_360_minimum(r.grade,k.policy)
   FROM performance_onehr_cycle k WHERE k.cycle_id=r.cycle_id AND k.tenant_id=r.tenant_id)),'[]'::jsonb) ELSE '[]'::jsonb END,
  'leadershipHeld',NOT seen.ok,'leadershipBands',CASE WHEN cal.ok AND NOT seen.ok THEN app.onehr_360_bands(r.review_id) END)
 FROM performance_onehr_review r JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 CROSS JOIN LATERAL (SELECT (app.onehr_cycle_admin(r.cycle_id) OR app.onehr_manager(r.review_id) OR EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce JOIN performance_onehr_calibration cs ON cs.id=ce.session_id WHERE ce.review_id=r.review_id AND app.onehr_calibration_access(cs.id) AND NOT app.is_self_person(p.id))) AS ok OFFSET 0) pm
 CROSS JOIN LATERAL (SELECT app.onehr_360_calibrator(r.review_id) AS ok OFFSET 0) cal
 CROSS JOIN LATERAL (SELECT ((cal.ok AND app.onehr_360_closed(r.review_id)) OR coalesce(app.onehr_result_360_visible(r.review_id),false) OR coalesce(app.onehr_360_manager_ready(r.review_id),false)) AS ok OFFSET 0) seen
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(p.id) AND (pm.ok OR app.onehr_effective_reviewer(r.review_id))
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_potential_source(wanted_review uuid, wanted_session uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH scope AS (
  SELECT r.*,c.policy,p.full_name,
   app.onehr_360_minimum(r.grade,c.policy) AS minimum,(app.onehr_360_closed(r.review_id) OR coalesce(app.onehr_result_360_visible(r.review_id),false)) AS shown
  FROM performance_onehr_review r JOIN performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(e.person_id)
   AND app.assessment_review_participates(r.review_id) AND coalesce((c.policy->'modules'->>'tm')::boolean,false)
   AND coalesce((c.policy->'modules'->>'calibration')::boolean,true)
   AND EXISTS(SELECT 1 FROM performance_onehr_calibration s JOIN performance_onehr_calibration_entry ce ON ce.session_id=s.id AND ce.tenant_id=s.tenant_id
    WHERE s.tenant_id=r.tenant_id AND s.cycle_id=r.cycle_id AND ce.review_id=r.review_id AND (wanted_session IS NULL OR s.id=wanted_session) AND (app.onehr_360_calibrator(r.review_id,s.id) OR (app.onehr_calibration_access(s.id) AND coalesce(app.onehr_result_360_visible(r.review_id),false))))
 ), panels AS (
  SELECT a.answers,(SELECT pe.person_id FROM employment pe WHERE pe.id=a.peer_employment_id AND pe.tenant_id=a.tenant_id) AS person_id,app.assessment_principle_comments(r.statements,a.principle_comments) AS comments,a.remark
  FROM scope r JOIN performance_onehr_panel a ON a.review_id=r.review_id AND a.tenant_id=r.tenant_id WHERE a.submitted_at IS NOT NULL AND a.archived_at IS NULL
 ), counted AS (
  SELECT r.*,(SELECT count(*) FROM panels) AS raters,(SELECT count(DISTINCT person_id) FROM panels)>=r.minimum AND jsonb_array_length(r.statements)>0 AS valid FROM scope r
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
 SELECT jsonb_build_object('name',r.full_name,'valid',r.valid,'raters',CASE WHEN r.shown THEN r.raters ELSE least(r.raters,r.minimum) END,'minimum',r.minimum,
  'principles',coalesce((SELECT jsonb_agg(jsonb_build_object('name',name,'description',description,'yes',CASE WHEN r.shown THEN yes ELSE 0 END,'total',CASE WHEN r.shown THEN total ELSE 0 END,'comments',comments) ORDER BY position) FROM principles),'[]'::jsonb),
  'remarks',CASE WHEN r.valid THEN coalesce((SELECT jsonb_agg(remark ORDER BY lower(remark) COLLATE "C",remark COLLATE "C") FROM panels WHERE btrim(remark)<>''),'[]'::jsonb) ELSE '[]'::jsonb END,
  'competencyStatus',CASE WHEN r.valid AND jsonb_array_length(r.competencies)>0 THEN r.competency_status ELSE NULL END,
  'competencyRemark',CASE WHEN r.valid AND r.competency_status IN ('submitted','reviewed') THEN r.competency_self_remark ELSE '' END,
  'managerRemark',CASE WHEN r.valid AND r.competency_status='reviewed' THEN r.competency_manager_remark ELSE '' END,
  'managerSections',CASE WHEN r.valid AND r.competency_status='reviewed' THEN r.competency_manager_sections ELSE '{}'::jsonb END,
  'competencies',CASE WHEN r.valid AND r.competency_status='reviewed' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('text',s->>'text','skillTitle',coalesce(s->>'skillTitle',s->>'text'),'principle',s->>'principle','future',(s->>'future')::boolean,'self',s->'self','manager',s->'manager','managerRemark',coalesce(s->>'managerRemark','')) ORDER BY ord) FROM jsonb_array_elements(r.competencies) WITH ORDINALITY q(s,ord)),'[]'::jsonb) ELSE '[]'::jsonb END)
 FROM counted r
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_talent_source(wanted_review uuid, wanted_session uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH authorized AS (
 SELECT r.*,c.policy,extract(year from rc.period_end)::integer+CASE WHEN c.policy->>'kind'='year_end' THEN 1 ELSE 0 END AS plan_year,(app.onehr_360_closed(r.review_id) OR coalesce(app.onehr_result_360_visible(r.review_id),false)) AS shown
 FROM performance_onehr_review r JOIN performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
 JOIN review_cycle rc ON rc.id=r.cycle_id AND rc.tenant_id=r.tenant_id
 JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
 JOIN performance_onehr_calibration s ON s.id=wanted_session AND s.cycle_id=r.cycle_id AND s.tenant_id=r.tenant_id
 JOIN performance_onehr_calibration_entry ce ON ce.session_id=s.id AND ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND s.tier='bg'
 AND NOT app.is_self_person(e.person_id) AND app.assessment_review_participates(r.review_id) AND app.onehr_calibration_access(s.id)
 AND coalesce((c.policy->'modules'->>'calibration')::boolean,true) AND coalesce((c.policy->'modules'->>'pm')::boolean,false)
 AND coalesce((c.policy->'modules'->>'tm')::boolean,false) AND c.policy->>'kind'<>'quarterly'
 ), evidence AS (
 SELECT a.*,app.assessment_potential_source(wanted_review,wanted_session) AS pot FROM authorized a OFFSET 0
 )
 SELECT jsonb_build_object('pm',app.assessment_insight_source(wanted_review,wanted_session),'pot',a.pot,
 'written',app.assessment_written_source(wanted_review,wanted_session,'pot'),
 'leadership',CASE WHEN coalesce((a.pot->>'valid')::boolean,false) THEN coalesce((SELECT jsonb_agg(jsonb_build_object('name',st->>'principle','description',coalesce(st->>'principleDescription',''),'future',coalesce((st->>'future')::boolean,false),
 'yes',(SELECT count(*) FROM performance_onehr_panel p WHERE p.review_id=a.review_id AND p.tenant_id=a.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL AND p.answers->>(st->>'id')='yes' AND a.shown),
 'total',(SELECT count(*) FROM performance_onehr_panel p WHERE p.review_id=a.review_id AND p.tenant_id=a.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL AND p.answers->>(st->>'id') IN ('yes','no') AND a.shown)) ORDER BY ord) FROM jsonb_array_elements(a.statements) WITH ORDINALITY q(st,ord)),'[]'::jsonb) ELSE '[]'::jsonb END,
 'plan',CASE WHEN plan.id IS NOT NULL THEN jsonb_build_object('status',plan.status,'managerRemark',plan.manager_comment,'goals',coalesce((SELECT jsonb_agg(g-ARRAY['managerComment','editedByName','editedAt'] ORDER BY ord) FROM jsonb_array_elements(plan.goals) WITH ORDINALITY q(g,ord)),'[]'::jsonb),'career',coalesce(profile.career,plan.career)) ELSE NULL END)
 FROM evidence a LEFT JOIN performance_onehr_plan plan ON plan.tenant_id=a.tenant_id AND plan.employment_id=a.employment_id AND plan.plan_year=a.plan_year AND plan.status IN ('shared','closed') AND coalesce((a.policy->'modules'->>'idp')::boolean,false)
 LEFT JOIN performance_assessment_career_profile profile ON profile.tenant_id=a.tenant_id AND profile.employment_id=a.employment_id
$function$;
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
 -- A line manager reads a potential worked out from the 360 only once the 360 is closed with enough raters in and it has been released.
 seen360:=leader<>'lm' OR coalesce(app.onehr_360_manager_ready(wanted_review),false);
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
CREATE OR REPLACE FUNCTION app.onehr_manager_panel(wanted_review uuid)
 RETURNS TABLE(request_id uuid, peer_employment_id uuid, relationship text, submitted_at timestamp with time zone, archived_at timestamp with time zone, reset_at timestamp with time zone, archive_reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 SELECT a.request_id,a.peer_employment_id,a.relationship,CASE WHEN a.submitted_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN a.archived_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN a.reset_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN a.archived_at IS NULL THEN a.archive_reason END
 FROM public.performance_onehr_panel a
 LEFT JOIN public.employment n ON n.id=a.peer_employment_id AND n.tenant_id=a.tenant_id
 LEFT JOIN public.person p ON p.id=n.person_id AND p.tenant_id=n.tenant_id WHERE a.review_id=wanted_review AND a.tenant_id=app.current_tenant_id() AND app.onehr_manager(a.review_id)
  AND NOT EXISTS(SELECT 1 FROM public.employment sub WHERE sub.id=a.subject_employment_id AND sub.tenant_id=a.tenant_id AND app.is_self_person(sub.person_id))
 ORDER BY a.review_id,p.full_name,a.request_id
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_panel_members(wanted_reviews uuid[] DEFAULT NULL::uuid[], wanted_cycle uuid DEFAULT NULL::uuid)
 RETURNS TABLE(request_id uuid, tenant_id uuid, review_id uuid, subject_employment_id uuid, peer_employment_id uuid, relationship text, submitted_at timestamp with time zone, archived_at timestamp with time zone, reset_at timestamp with time zone, archive_reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 WITH supers AS MATERIALIZED (SELECT app.onehr_super_company_ids() AS ids)
 SELECT a.request_id,a.tenant_id,a.review_id,a.subject_employment_id,a.peer_employment_id,a.relationship,
  CASE WHEN who.super THEN a.submitted_at WHEN a.submitted_at IS NOT NULL THEN to_timestamp(0) END,
  CASE WHEN who.super THEN a.archived_at WHEN a.archived_at IS NOT NULL THEN to_timestamp(0) END,
  CASE WHEN who.super THEN a.reset_at WHEN a.reset_at IS NOT NULL THEN to_timestamp(0) END,CASE WHEN who.super THEN a.archive_reason END
 FROM public.performance_onehr_panel a
 JOIN app.onehr_panel_admin_reviews(wanted_reviews,wanted_cycle) r ON r.review_id=a.review_id
 LEFT JOIN public.performance_onehr_review o ON o.review_id=a.review_id AND o.tenant_id=a.tenant_id
 LEFT JOIN public.employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id
 LEFT JOIN public.employment n ON n.id=a.peer_employment_id AND n.tenant_id=a.tenant_id
 LEFT JOIN public.person p ON p.id=n.person_id AND p.tenant_id=n.tenant_id
 CROSS JOIN LATERAL (SELECT coalesce(o.company_id=ANY((SELECT ids FROM supers)::uuid[]) AND e.company_id=ANY((SELECT ids FROM supers)::uuid[]),false) AS super) who
 WHERE a.tenant_id=app.current_tenant_id()
 ORDER BY a.review_id,p.full_name,a.request_id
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
 w:=coalesce((cfg->'weights'->>regexp_replace(r.grade,'^JG\s*','','i'))::numeric,10000);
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
CREATE OR REPLACE FUNCTION app.onehr_panel_own_card()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
 IF current_user=(SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid=TG_RELID) OR NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
 IF OLD.archived_at IS NOT NULL THEN RAISE EXCEPTION 'This feedback card is no longer in use.' USING ERRCODE='check_violation'; END IF;
 IF NEW.archived_at IS NOT NULL THEN
  IF NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
   RAISE EXCEPTION 'Submit or decline this feedback, not both.' USING ERRCODE='check_violation';
  END IF;
  NEW.archived_at:=now();
 END IF;
 IF NEW.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN NEW.submitted_at:=now(); END IF;
 RETURN NEW;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.peer_feedback_not_360()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- A 360 request is answered in the 360 form only, never through general peer feedback.
BEGIN
 IF EXISTS(SELECT 1 FROM public.performance_onehr_panel a WHERE a.request_id=NEW.request_id AND a.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Answer this request in the 360 form.' USING ERRCODE='check_violation'; END IF;
 RETURN NEW;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.peer_feedback_not_360() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_panel_answer_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- No 360 answer goes in after its closing time. The review's lock makes a late answer wait for whoever is closing the result.
BEGIN
 IF NEW.submitted_at IS NULL OR (TG_OP='UPDATE' AND OLD.submitted_at IS NOT NULL) THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.review_id::text,0));
 IF EXISTS(SELECT 1 FROM public.performance_onehr_review r JOIN public.performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
   WHERE r.review_id=NEW.review_id AND r.tenant_id=NEW.tenant_id AND nullif(c.policy->'windows'->'f360'->>'closesAt','')::timestamptz<=clock_timestamp())
 THEN RAISE EXCEPTION 'This step is closed.' USING ERRCODE='check_violation'; END IF;
 RETURN NEW;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_panel_answer_window() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
DROP TRIGGER IF EXISTS peer_feedback_not_360 ON public.peer_feedback;
--> statement-breakpoint
CREATE TRIGGER peer_feedback_not_360 BEFORE INSERT OR UPDATE ON public.peer_feedback FOR EACH ROW EXECUTE FUNCTION app.peer_feedback_not_360();
--> statement-breakpoint
DROP TRIGGER IF EXISTS onehr_panel_answer_window ON public.performance_onehr_panel;
--> statement-breakpoint
CREATE TRIGGER onehr_panel_answer_window BEFORE INSERT OR UPDATE ON public.performance_onehr_panel FOR EACH ROW EXECUTE FUNCTION app.onehr_panel_answer_window();
--> statement-breakpoint
DROP POLICY IF EXISTS assessment_result_dispatch_read ON public.performance_onehr_result;
