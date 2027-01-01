-- A department review scope whose HOD is a calibrator today is idle: nobody is asked for it and no result waits for it.
-- It is kept as it is, and is worked again from the day the HOD holds the role again.
CREATE FUNCTION app.onehr_department_review_idle(wanted_session uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT EXISTS(SELECT 1 FROM performance_onehr_calibration s WHERE s.id=wanted_session AND s.tenant_id=app.current_tenant_id() AND s.tier='hod' AND s.anchor_kind='hod'
  AND app.onehr_calibrator_on(s.anchor_employment_id,(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_department_review_idle(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION app.onehr_department_review_shut(wanted_session uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT app.onehr_calibration_access(wanted_session) AND app.onehr_department_review_idle(wanted_session)
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_department_review_shut(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_department_review_shut(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.onehr_department_review_hods(wanted_cycle uuid)
 RETURNS TABLE(hod uuid, reviews boolean, across boolean, scope uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 led AS MATERIALIZED (SELECT h.hod_employment_id AS hod,app.onehr_business_group_node(he.company_id) AS node,o.review_id,o.company_id
  FROM performance_onehr_review o CROSS JOIN today
  JOIN performance_hod_assignment h ON h.tenant_id=o.tenant_id AND h.subject_employment_id=o.employment_id AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d)
  JOIN employment he ON he.id=h.hod_employment_id AND he.tenant_id=h.tenant_id
  WHERE o.cycle_id=wanted_cycle AND o.tenant_id=app.current_tenant_id() AND app.onehr_cycle_admin(wanted_cycle) AND app.onehr_admin(o.company_id)),
 heads AS MATERIALIZED (SELECT l.hod,bool_or(l.company_id<>l.node AND NOT app.is_company_descendant(l.company_id,l.node) AND app.assessment_review_participates(l.review_id)) AS across FROM led l GROUP BY l.hod)
 SELECT x.hod,NOT app.onehr_calibrator_on(x.hod,today.d),x.across,
  (SELECT s.id FROM performance_onehr_calibration s WHERE s.tenant_id=app.current_tenant_id() AND s.cycle_id=wanted_cycle AND s.anchor_kind='hod' AND s.anchor_employment_id=x.hod)
 FROM heads x CROSS JOIN today
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_department_review_hods(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_department_review_hods(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_calibration_seat_users(wanted_session uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 s AS (SELECT c.* FROM performance_onehr_calibration c WHERE c.id=wanted_session AND c.tenant_id=app.current_tenant_id() AND c.anchor_kind IS NOT NULL AND c.tier<>'final'),
 holder AS (
  SELECT s.anchor_employment_id AS employment_id FROM s CROSS JOIN today WHERE s.anchor_kind='hod' AND NOT app.onehr_calibrator_on(s.anchor_employment_id,today.d)
  UNION
  SELECT g.calibrator_employment_id FROM s JOIN performance_onehr_bu_group g ON g.id=s.bu_group_id AND g.tenant_id=s.tenant_id AND g.retired_at IS NULL WHERE s.anchor_kind='bu_group'
  UNION
  SELECT st.holder_employment_id FROM s CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=s.tenant_id AND st.seat_type=s.anchor_kind
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   AND (s.anchor_kind='group_chief' AND st.calibration_group_id=s.calibration_group_id OR s.anchor_kind IN ('bu_ceo','bg_ceo') AND st.company_id=s.company_id)
 )
 SELECT coalesce(array_agg(DISTINCT u.id ORDER BY u.id),'{}'::uuid[])
 FROM holder h CROSS JOIN today CROSS JOIN s
 JOIN employment e ON e.id=h.employment_id AND e.tenant_id=s.tenant_id
 JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=e.tenant_id
 WHERE u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND (e.terminated_on IS NULL OR e.terminated_on>today.d)
  AND NOT app.assessment_unit_excluded(s.cycle_id,e.id)
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_freeze_result(wanted_review uuid, wanted_result jsonb)
 RETURNS TABLE(id uuid, digest text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE target record;stored jsonb;kept jsonb;worked jsonb;rated boolean;talented boolean;key text;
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
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id() FOR UPDATE OF o,r;
 IF EXISTS(SELECT 1 FROM public.performance_onehr_result x WHERE x.review_id=wanted_review AND x.tenant_id=target.tenant_id) THEN
  RAISE EXCEPTION 'This review already has its frozen result' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF target.status IS NULL OR target.status NOT IN ('open','calibration') OR target.closed_at IS NOT NULL THEN
  RAISE EXCEPTION 'This review is closed' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 -- The database works out every value it stores. A band the caller sends is only checked, and anything else it sends is left out.
 worked:=app.assessment_working_result(wanted_review);
 rated:=coalesce((target.policy->'modules'->>'pm')::boolean,false) AND target.policy->>'kind' IS DISTINCT FROM 'quarterly';
 talented:=coalesce((target.policy->'modules'->>'tm')::boolean,false);
 IF EXISTS(WITH tiers AS (
   SELECT s.tier,s.mode,e.potential,array_position(ARRAY['hod','bu','bg','group','final'],s.tier) AS ord,
    app.assessment_calibration_axis_confirmed(s.tier,e.performance_locked_at,s.performance_locked_at) AS pm_locked,
    app.assessment_calibration_axis_confirmed(s.tier,e.potential_locked_at,s.potential_locked_at) AS pot_locked
   FROM public.performance_onehr_calibration_entry e JOIN public.performance_onehr_calibration s ON s.id=e.session_id AND s.tenant_id=e.tenant_id
   WHERE e.review_id=target.review_id AND e.tenant_id=target.tenant_id AND NOT (s.tier='group' AND s.mode='blend')
    AND NOT app.onehr_department_review_idle(s.id)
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
 kept:=app.onehr_frozen_record(wanted_review);
 stored:=kept
  ||jsonb_build_object('performance',worked->'performance','potential',worked->'potential','performanceSource',worked->'performanceSource','potentialSource',worked->'potentialSource',
   'talent',worked->'talent','feedback',worked->'feedback','anonymousFeedback',worked->'anonymousFeedback','potentialPct',worked->'potentialPct',
   'provenance',(kept->'provenance')||jsonb_build_object('leadership',worked->'leadership'));
 -- A 360 report is released only after its result closes: a date left from before is not carried into the result.
 UPDATE public.performance_assessment_release x SET feedback_released_at=NULL WHERE x.review_id=target.review_id AND x.tenant_id=target.tenant_id AND x.feedback_released_at IS NOT NULL;
 RETURN QUERY INSERT INTO public.performance_onehr_result(tenant_id,review_id,cycle_id,employment_id,result,digest,performance_released_at,potential_released_at,talent_released_at)
  SELECT target.tenant_id,target.review_id,target.cycle_id,target.employment_id,stored,
   encode(sha256(convert_to(jsonb_build_object('reviewId',target.review_id,'policy',target.policy,'result',stored)::text,'UTF8')),'hex'),
   rel.performance_released_at,rel.potential_released_at,rel.talent_released_at
  FROM (SELECT 1) one LEFT JOIN public.performance_assessment_release rel ON rel.review_id=target.review_id AND rel.tenant_id=target.tenant_id
  RETURNING performance_onehr_result.id,performance_onehr_result.digest;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_pending_work(wanted_cycle uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  WHERE (app.assessment_dispatcher_scope() OR app.onehr_admin(s.company_id)) AND NOT app.onehr_department_review_idle(s.id)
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
  'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.review_id,'companyId',r.company_id,'employmentId',r.employment_id,'personId',r.person_id,'name',r.full_name,'reviewerEmploymentId',r.effective_reviewer_employment_id,'moderatorIds',(SELECT coalesce(jsonb_agg(m->'id' ORDER BY m->>'id'),'[]'::jsonb) FROM jsonb_array_elements(r.moderators) m),'frozen',r.frozen OR r.closed_at IS NOT NULL,'competencyOpen',app.onehr_competency_add_open(r.review_id),
   'facts',jsonb_build_object('competenciesAssigned',jsonb_array_length(r.competencies)>0,'competencyStatus',r.competency_status,'competencyAdded',r.competency_status='submitted' AND r.competencies@>'[{"addedOpen":true}]'::jsonb,'resultsSubmitted',r.results_submitted_at IS NOT NULL,'managerPerformance',r.manager_performance,
    'planStatus',(SELECT p.status FROM plans p WHERE p.employment_id=r.employment_id),
    'kpis',(SELECT coalesce(jsonb_agg(jsonb_build_object('addedOpen',coalesce(k->>'addedOpen','')='true','hrOwned',coalesce((k->>'hrOwned')::boolean,false),'setting',k->'setting','locked',k->'locked','moderatorEmploymentId',k->'moderatorEmploymentId','checkIn',k->'checkIn' IS NOT NULL AND k->'checkIn'<>'null'::jsonb,
     'approvalChain',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',step->'employmentId','at',step->'at') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'approvalChain','[]'::jsonb)) WITH ORDINALITY q(step,i)),
     'settingApprovals',(SELECT coalesce(jsonb_agg(jsonb_build_object('action',step->'action') ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(coalesce(k->'settingApprovals','[]'::jsonb)) WITH ORDINALITY q(step,i))) ORDER BY i),'[]'::jsonb) FROM jsonb_array_elements(r.kpis) WITH ORDINALITY q(k,i)))) ORDER BY r.review_id) FROM reviews r),'[]'::jsonb),
  'panels',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.request_id,'employmentId',p.peer_employment_id,'reviewId',p.review_id) ORDER BY p.request_id) FROM panels p),'[]'::jsonb),
  'sessions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'companyId',s.company_id,'tier',s.tier,'reviewerUserIds',(SELECT coalesce(jsonb_agg(ru.uid ORDER BY ru.uid),'[]'::jsonb) FROM (SELECT DISTINCT uid FROM unnest(s.reviewer_user_ids||app.onehr_calibration_seat_users(s.id)) uid) ru WHERE app.onehr_calibration_reviewer(s.id,ru.uid)),'adminUserIds',(SELECT coalesce(jsonb_agg(a.id ORDER BY a.id),'[]'::jsonb) FROM actors a WHERE app.assessment_admin_for(a.id,s.company_id)),
   'lockedAt',s.locked_at,'performanceLockedAt',s.performance_locked_at,'potentialLockedAt',s.potential_locked_at,
   'entries',app.assessment_calibration_work(s.id)) ORDER BY s.id) FROM sessions s),'[]'::jsonb)) FROM cycle c
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_final_authority()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE s performance_onehr_calibration;
BEGIN
 IF TG_TABLE_NAME='performance_onehr_calibration' THEN
  IF TG_OP='UPDATE' AND (NEW.tier IS DISTINCT FROM OLD.tier OR NEW.company_id IS DISTINCT FROM OLD.company_id
    -- an HOD may come to lead people of another business group: an administrator of every company then lifts the
    -- department review out of the one company it began in, while the cycle is open and the review is not locked;
    -- it never moves to another, nor back
    AND NOT (OLD.tier='hod' AND OLD.anchor_kind='hod' AND NEW.company_id IS NULL AND app.onehr_admin(NULL)
     AND OLD.locked_at IS NULL AND OLD.performance_locked_at IS NULL AND OLD.potential_locked_at IS NULL
     AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=OLD.cycle_id AND c.tenant_id=OLD.tenant_id AND c.status IN ('open','calibration')))) THEN RAISE EXCEPTION 'Calibration scope identity is immutable'; END IF;
  IF NEW.tier<>'group' AND NEW.bg_weight<>50 THEN RAISE EXCEPTION 'Blend weights belong to Group calibration'; END IF;
  IF TG_OP='INSERT' OR NEW.mode IS DISTINCT FROM OLD.mode OR NEW.bg_weight IS DISTINCT FROM OLD.bg_weight OR NEW.tier='final' THEN
   IF NOT app.onehr_cycle_admin(NEW.cycle_id) THEN RAISE EXCEPTION 'Performance administrator access is required'; END IF;
  END IF;
 ELSE
  SELECT * INTO s FROM performance_onehr_calibration WHERE id=NEW.session_id AND tenant_id=NEW.tenant_id;
  IF s.tier='final' AND (NOT app.onehr_cycle_admin(s.cycle_id) OR TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM employment e WHERE e.id=NEW.employment_id AND e.tenant_id=NEW.tenant_id AND app.is_self_person(e.person_id))) THEN RAISE EXCEPTION 'Final bands require an independent performance administrator'; END IF;
 END IF;
 RETURN NEW;
END $function$;
