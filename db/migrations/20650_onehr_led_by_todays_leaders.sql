-- 20650: "What you led" follows today's leaders in past cycles too (Python: _led_tabs, _led_shut, _led_people).
-- 1. A closed cycle is read by whoever leads the person today: their line manager, HOD, BU CEO, BG CEO or Group Chief now, by the
--    unit the person works in now. A new leader reads cycles from before their time; a former one reads nothing here (20651 has theirs).
--    A running cycle is unchanged: its stored line manager, its own unit.
-- 2. In a closed cycle a CEO, Group Chief or calibrator holds no HOD role.
-- 3. The BU CEO's and BG CEO's tabs stay shut until something of that seat's people has been released to leaders for a Year-End.
-- 4. app.onehr_frozen_visible (the review page and the reports) keeps the rule it had: app.onehr_leader_role_as(review, true).
-- onehr_leader_role_as, onehr_led_tabs and onehr_result_as are 20027's onehr_leader_role, onehr_led_tabs and onehr_leader_result.
-- app.onehr_calibrator_on: whether a person held a CEO seat, a Group Chief group or a BU calibration group on a day.
CREATE FUNCTION app.onehr_calibrator_on(holder uuid, wanted_day date) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH them AS (SELECT e.id,e.tenant_id FROM employment e JOIN employment h ON h.person_id=e.person_id AND h.tenant_id=e.tenant_id WHERE h.id=holder AND h.tenant_id=app.current_tenant_id())
 SELECT EXISTS(SELECT 1 FROM performance_leader_seat st JOIN them ON them.id=st.holder_employment_id AND them.tenant_id=st.tenant_id
   WHERE st.seat_type IN ('bu_ceo','bg_ceo','group_chief') AND st.valid_from<=wanted_day AND (st.valid_to IS NULL OR st.valid_to>wanted_day))
  OR EXISTS(SELECT 1 FROM performance_onehr_bu_group g JOIN them ON them.id=g.calibrator_employment_id AND them.tenant_id=g.tenant_id
   WHERE (g.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date<=wanted_day AND (g.retired_at IS NULL OR (g.retired_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date>wanted_day))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_calibrator_on(uuid,date) FROM PUBLIC;--> statement-breakpoint
-- app.onehr_closed_subject_now: in a closed cycle, the employment the person holds today (a move between companies gives a new one).
-- No row in a running cycle, or for someone who has left.
CREATE FUNCTION app.onehr_closed_subject_now(wanted_review uuid) RETURNS TABLE(id uuid, company_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT e.id,e.company_id FROM performance_onehr_review o JOIN review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id AND c.status='closed'
 JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id
 JOIN employment e ON e.person_id=s.person_id AND e.tenant_id=s.tenant_id AND e.voided_at IS NULL
  AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
 WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id()
 ORDER BY (e.id=s.id) DESC,e.hired_on DESC,e.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_closed_subject_now(uuid) FROM PUBLIC;--> statement-breakpoint
-- Who led whom when a closed cycle's result was fixed: 20027's, with the line manager stored on the review, and no HOD role for a calibrator.
CREATE OR REPLACE FUNCTION app.onehr_led_then(wanted_review uuid, wanted_kind text, holder uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH r AS (SELECT o.review_id,o.tenant_id,o.employment_id,o.company_id,c.status,
   coalesce((SELECT (f.frozen_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date FROM performance_onehr_result f WHERE f.review_id=o.review_id AND f.tenant_id=o.tenant_id),c.period_end) AS d
  FROM performance_onehr_review o JOIN review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id()),
 -- the same person under any of their employments: a move between companies gives a new one
 them AS (SELECT e.id FROM employment e JOIN employment h ON h.person_id=e.person_id AND h.tenant_id=e.tenant_id JOIN r ON r.tenant_id=h.tenant_id WHERE h.id=holder)
 SELECT coalesce((SELECT CASE WHEN r.status<>'closed' THEN true
  WHEN wanted_kind='lm' THEN EXISTS(SELECT 1 FROM performance_review v WHERE v.id=r.review_id AND v.tenant_id=r.tenant_id AND v.reviewer_employment_id IN (SELECT id FROM them))
  WHEN wanted_kind='hod' THEN NOT app.onehr_calibrator_on(holder,r.d) AND EXISTS(SELECT 1 FROM performance_hod_assignment h WHERE h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.hod_employment_id IN (SELECT id FROM them) AND h.valid_from<=r.d AND (h.valid_to IS NULL OR h.valid_to>r.d))
  WHEN wanted_kind IN ('bu_ceo','bg_ceo') THEN EXISTS(SELECT 1 FROM performance_leader_seat st WHERE st.tenant_id=r.tenant_id AND st.seat_type=wanted_kind
   AND st.company_id=CASE wanted_kind WHEN 'bu_ceo' THEN r.company_id ELSE app.onehr_business_group_node(r.company_id) END
   AND st.holder_employment_id IN (SELECT id FROM them) AND st.valid_from<=r.d AND (st.valid_to IS NULL OR st.valid_to>r.d))
  WHEN wanted_kind='group_chief' THEN EXISTS(SELECT 1 FROM performance_calibration_group_member m
   JOIN performance_leader_seat st ON st.tenant_id=m.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=m.group_id
   WHERE m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id AND m.valid_from<=r.d AND (m.valid_to IS NULL OR m.valid_to>r.d)
   AND st.holder_employment_id IN (SELECT id FROM them) AND st.valid_from<=r.d AND (st.valid_to IS NULL OR st.valid_to>r.d))
  ELSE false END FROM r),false)
$$;--> statement-breakpoint
-- kept: 20027's rule in a closed cycle (today's seat, held then too, and the review's own line manager). Otherwise today's leader.
CREATE FUNCTION app.onehr_leader_role_as(wanted_review uuid, kept boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 me AS (SELECT u.id,u.person_id,u.tenant_id FROM app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)),
 mine AS (SELECT e.id FROM employment e JOIN me ON e.person_id=me.person_id AND e.tenant_id=me.tenant_id CROSS JOIN today
  WHERE e.terminated_on IS NULL OR e.terminated_on>today.d),
 r AS (SELECT o.review_id,coalesce(n.id,o.employment_id) AS employment_id,coalesce(n.company_id,o.company_id) AS company_id,o.tenant_id,o.cycle_id,n.id IS NOT NULL AS past FROM performance_onehr_review o
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id JOIN me ON me.tenant_id=o.tenant_id
  LEFT JOIN LATERAL app.onehr_closed_subject_now(o.review_id) n ON NOT kept
  WHERE o.review_id=wanted_review AND s.person_id<>me.person_id)
 SELECT CASE
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bg_ceo'
   AND st.company_id=app.onehr_business_group_node(r.company_id) AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'bg_ceo',st.holder_employment_id))) THEN 'bg'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_calibration_group_member m ON m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id
   AND m.valid_from<=today.d AND (m.valid_to IS NULL OR m.valid_to>today.d)
   JOIN performance_calibration_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=g.id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'group_chief',st.holder_employment_id))) THEN 'group'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bu_ceo'
   AND st.company_id=r.company_id AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'bu_ceo',st.holder_employment_id))) THEN 'bu'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d)
   WHERE h.hod_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,h.hod_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'hod',h.hod_employment_id)) AND NOT (r.past AND app.onehr_calibrator_on(h.hod_employment_id,today.d))) THEN 'hod'
  WHEN EXISTS(SELECT 1 FROM r WHERE CASE WHEN r.past THEN app.performance_current_admin_manager(r.tenant_id,r.employment_id) IN (SELECT id FROM mine) ELSE app.onehr_manager(wanted_review) END) THEN 'lm'
 END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_leader_role_as(uuid,boolean) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_leader_role(wanted_review uuid) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT app.onehr_leader_role_as(wanted_review,false) $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_frozen_visible(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH r AS (SELECT o.review_id,o.cycle_id,o.tenant_id,app.is_self_person(e.person_id) AS own FROM performance_onehr_review o
  JOIN employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id()),
 v AS (SELECT r.review_id,r.tenant_id,NOT r.own AND app.onehr_cycle_admin(r.cycle_id) AS admin,CASE WHEN r.own THEN NULL ELSE app.onehr_leader_role_as(r.review_id,true) END AS leader FROM r)
 SELECT jsonb_build_object(
  'performance',coalesce(v.admin OR v.leader IN ('bg','group') OR v.leader IS NOT NULL AND rel.performance_leader_released_at IS NOT NULL,false),
  'potential',coalesce(v.admin OR v.leader IN ('bg','group') OR v.leader IS NOT NULL AND rel.potential_leader_released_at IS NOT NULL,false),
  'talent',coalesce(v.admin OR v.leader IN ('bg','group') OR v.leader IS NOT NULL AND rel.talent_leader_released_at IS NOT NULL,false))
 FROM v LEFT JOIN performance_assessment_release rel ON rel.review_id=v.review_id AND rel.tenant_id=v.tenant_id
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_tabs(wanted_cycle uuid)
 RETURNS TABLE(review_id uuid, tabs text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 me AS (SELECT u.id,u.person_id,u.tenant_id FROM app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)),
 mine AS (SELECT e.id FROM employment e JOIN me ON e.person_id=me.person_id AND e.tenant_id=me.tenant_id CROSS JOIN today
  WHERE e.terminated_on IS NULL OR e.terminated_on>today.d),
 r AS (SELECT o.review_id,coalesce(n.id,o.employment_id) AS employment_id,coalesce(n.company_id,o.company_id) AS company_id,o.tenant_id,n.id IS NOT NULL AS past FROM performance_onehr_review o
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id JOIN me ON me.tenant_id=o.tenant_id CROSS JOIN today
  LEFT JOIN LATERAL app.onehr_closed_subject_now(o.review_id) n ON true
  WHERE o.cycle_id=wanted_cycle AND s.person_id<>me.person_id AND (n.id IS NOT NULL OR s.terminated_on IS NULL OR s.terminated_on>today.d)),
 tabbed AS (
  SELECT r.review_id,'direct'::text AS tab FROM r WHERE CASE WHEN r.past THEN app.performance_current_admin_manager(r.tenant_id,r.employment_id) IN (SELECT id FROM mine) ELSE app.onehr_manager(r.review_id) END
  UNION ALL
  SELECT r.review_id,'dept' FROM r CROSS JOIN today JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d) WHERE h.hod_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,h.hod_employment_id) AND NOT (r.past AND app.onehr_calibrator_on(h.hod_employment_id,today.d))
  UNION ALL
  SELECT r.review_id,'bu' FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bu_ceo' AND st.company_id=r.company_id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d) WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id)
  UNION ALL
  SELECT r.review_id,'group' FROM r CROSS JOIN today JOIN performance_calibration_group_member m ON m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id
   AND m.valid_from<=today.d AND (m.valid_to IS NULL OR m.valid_to>today.d)
   JOIN performance_calibration_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=g.id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d) WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id)
  UNION ALL
  SELECT r.review_id,'bg' FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bg_ceo'
   AND st.company_id=app.onehr_business_group_node(r.company_id) AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id))
 SELECT t.review_id,array_agg(DISTINCT t.tab ORDER BY t.tab) FROM tabbed t GROUP BY t.review_id
 HAVING EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=t.review_id AND f.tenant_id=app.current_tenant_id()) OR app.assessment_review_eligible(t.review_id)
$function$;--> statement-breakpoint
-- app.onehr_360_result_out: 20023's three conditions on the 360 itself; onehr_360_result_ready adds who asks.
CREATE FUNCTION app.onehr_360_result_out(wanted_review uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 SELECT app.onehr_360_closed(wanted_review)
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
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_result_out(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_360_result_ready(wanted_review uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- The line manager reads the 360 score and band only when the 360 is closed, enough different people answered, and it has been released.
 SELECT (app.onehr_manager(wanted_review) OR app.onehr_effective_reviewer(wanted_review)) AND app.onehr_360_result_out(wanted_review)
$function$;--> statement-breakpoint
-- app.onehr_result_as: the chain as one leader role reads it. For functions that checked the caller.
CREATE FUNCTION app.onehr_result_as(wanted_review uuid, leader text, seen360 boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r performance_onehr_review; mid boolean; rel performance_assessment_release; f performance_onehr_result; snap jsonb; outcome jsonb;
 counted boolean; axis text; axes jsonb:='[]'::jsonb; upto text; fully boolean; hidden boolean; before text; steps jsonb; s record; st text; final_band text;
 released boolean; self_pot text; pct numeric; w numeric; talent_open boolean; all_full boolean:=true; held boolean; past boolean;
BEGIN
 IF leader IS NULL THEN RETURN NULL; END IF;
 -- An Early Year is KPI setting only: there is no result to read.
 IF EXISTS(SELECT 1 FROM performance_onehr_review rv JOIN performance_onehr_cycle oc ON oc.cycle_id=rv.cycle_id AND oc.tenant_id=rv.tenant_id
  WHERE rv.review_id=wanted_review AND rv.tenant_id=app.current_tenant_id() AND app.onehr_is_early_year(oc.policy)) THEN RETURN NULL; END IF;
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
 past:=app.onehr_talent_past(r.cycle_id);
 talent_open:=leader IN ('bg','group') OR rel.talent_leader_released_at IS NOT NULL OR all_full;
 RETURN jsonb_build_object('role',leader,'midYear',mid,'frozen',f.id IS NOT NULL,'axes',axes,'talentPast',past,'talent',CASE WHEN NOT past AND talent_open AND (seen360 OR coalesce(outcome->>'potentialSource','manager')<>'manager') THEN outcome->>'talent' END);
END $function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_result_as(uuid,text,boolean) FROM PUBLIC;--> statement-breakpoint
-- A line manager reads a potential worked out from the 360 only once the 360 is closed with enough raters in and it has been released.
CREATE OR REPLACE FUNCTION app.onehr_leader_result(wanted_review uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.onehr_result_as(wanted_review,l.leader,l.leader<>'lm' OR coalesce(app.onehr_360_result_out(wanted_review),false)) FROM (SELECT app.onehr_leader_role(wanted_review) AS leader) l
$$;--> statement-breakpoint
-- app.onehr_led_shut: the caller's CEO tabs that show nothing yet. A Mid-Year release opens nothing.
CREATE FUNCTION app.onehr_led_shut() RETURNS text[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH released AS (SELECT DISTINCT unnest(t.tabs) AS tab FROM review_cycle c JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
  CROSS JOIN LATERAL app.onehr_led_tabs(c.id) t JOIN performance_assessment_release x ON x.review_id=t.review_id AND x.tenant_id=c.tenant_id
  WHERE c.tenant_id=app.current_tenant_id() AND c.status<>'draft' AND coalesce(oc.policy->>'kind','year_end')='year_end' AND NOT app.onehr_is_early_year(oc.policy)
   AND c.period_end>=DATE '2026-01-01' AND coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at) IS NOT NULL)
 SELECT ARRAY(SELECT k FROM unnest(ARRAY['bu','bg']) k WHERE k NOT IN (SELECT tab FROM released))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_shut() FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION app.onehr_led_open_tabs(wanted_cycle uuid) RETURNS TABLE(review_id uuid, open_tabs text[])
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH shut AS MATERIALIZED (SELECT app.onehr_led_shut() AS tabs)
 SELECT q.review_id,q.open_tabs FROM (SELECT t.review_id,ARRAY(SELECT x FROM unnest(t.tabs) x WHERE x<>ALL(shut.tabs)) AS open_tabs FROM app.onehr_led_tabs(wanted_cycle) t CROSS JOIN shut) q
 WHERE cardinality(q.open_tabs)>0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_open_tabs(uuid) FROM PUBLIC;--> statement-breakpoint
-- 0665's, over the open tabs.
CREATE OR REPLACE FUNCTION app.onehr_led_people(wanted_cycle uuid)
 RETURNS TABLE(review_id uuid, tabs text[], full_name text, employee_code text, department text, grade text, company text, leaders_at timestamp with time zone, released_at timestamp with time zone, chain jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT o.review_id,t.open_tabs,p.full_name,e.employee_code,
  (SELECT d.name FROM assignment a JOIN department d ON d.id=a.department_id AND d.tenant_id=a.tenant_id
   WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (a.valid_to IS NULL OR a.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   ORDER BY a.valid_from DESC,a.id LIMIT 1),
  o.grade,c.legal_name,
  LEAST(rel.performance_leader_released_at,rel.potential_leader_released_at,rel.talent_leader_released_at),
  LEAST(rel.performance_released_at,rel.potential_released_at,rel.talent_released_at),
  app.onehr_leader_result(o.review_id)
 FROM app.onehr_led_open_tabs(wanted_cycle) t JOIN performance_onehr_review o ON o.review_id=t.review_id AND o.tenant_id=app.current_tenant_id()
 JOIN employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 LEFT JOIN company c ON c.id=o.company_id AND c.tenant_id=o.tenant_id
 LEFT JOIN performance_assessment_release rel ON rel.review_id=o.review_id AND rel.tenant_id=o.tenant_id
 WHERE app.onehr_leader_role(o.review_id) IS NOT NULL
 ORDER BY p.full_name,o.review_id
$function$;--> statement-breakpoint
-- The cycles "What you led" lists: app.onehr_led_cycles over the open tabs, and whether anything in them is out to leaders or to the
-- person, which decides the cycle the page opens on.
CREATE FUNCTION app.onehr_led_open_cycles() RETURNS TABLE(cycle_id uuid, name text, period_end date, status text, people integer, released boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH shut AS MATERIALIZED (SELECT app.onehr_led_shut() AS tabs)
 SELECT c.cycle_id,c.name,c.period_end,c.status,q.people,q.released FROM app.onehr_led_cycles() c CROSS JOIN shut
 CROSS JOIN LATERAL (SELECT count(*)::integer AS people,coalesce(bool_or(coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at,
   x.performance_released_at,x.potential_released_at,x.talent_released_at) IS NOT NULL),false) AS released
  FROM app.onehr_led_tabs(c.cycle_id) t LEFT JOIN performance_assessment_release x ON x.review_id=t.review_id AND x.tenant_id=app.current_tenant_id()
  WHERE NOT t.tabs<@shut.tabs) q
 WHERE c.people>0 AND q.people>0 ORDER BY c.period_end DESC,c.cycle_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_open_cycles() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_led_open_cycles() TO ai_hr_app;--> statement-breakpoint
-- One person, for the same page: whether the caller reads them through an open tab.
CREATE FUNCTION app.onehr_led_person_open(wanted_review uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_onehr_review o CROSS JOIN LATERAL app.onehr_led_open_tabs(o.cycle_id) t
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id() AND t.review_id=o.review_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_person_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_led_person_open(uuid) TO ai_hr_app;
