-- 20027: who led whom in a closed cycle, and an earlier cycle's talent status (Python: _led_people, the lead snapshot at Close).
-- 1. app.onehr_led_then: in a closed cycle a head of department, a BU or BG CEO and a Group Chief read only the people they
--    also led on the day the result was fixed (else the cycle's last day). A running cycle follows today's leaders, as before.
--    It only takes away: today's assignment is still needed. The line manager is the one stored on the review, as before.
-- 2. app.onehr_talent_past: a closed cycle with a later one that gives results. An Early Year gives none, so it does not count.
--    The leader's reader then leaves the talent status out and says so (talentPast).
-- onehr_leader_role and onehr_led_tabs are 0667's and onehr_leader_result is 20023's (it asks app.onehr_360_result_ready), with those calls added
-- and nothing else.
CREATE FUNCTION app.onehr_led_then(wanted_review uuid, wanted_kind text, holder uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH r AS (SELECT o.tenant_id,o.employment_id,o.company_id,c.status,
   coalesce((SELECT (f.frozen_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date FROM performance_onehr_result f WHERE f.review_id=o.review_id AND f.tenant_id=o.tenant_id),c.period_end) AS d
  FROM performance_onehr_review o JOIN review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id()),
 -- the same person under any of their employments: a move between companies gives a new one
 them AS (SELECT e.id FROM employment e JOIN employment h ON h.person_id=e.person_id AND h.tenant_id=e.tenant_id JOIN r ON r.tenant_id=h.tenant_id WHERE h.id=holder)
 SELECT coalesce((SELECT CASE WHEN r.status<>'closed' THEN true
  WHEN wanted_kind='hod' THEN EXISTS(SELECT 1 FROM performance_hod_assignment h WHERE h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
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
REVOKE ALL ON FUNCTION app.onehr_led_then(uuid,text,uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION app.onehr_talent_past(wanted_cycle uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM review_cycle c JOIN review_cycle n ON n.tenant_id=c.tenant_id AND n.id<>c.id AND n.period_end>c.period_end AND n.status<>'draft'
  JOIN performance_onehr_cycle oc ON oc.cycle_id=n.id AND oc.tenant_id=n.tenant_id
  WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id() AND c.status='closed' AND NOT app.onehr_is_early_year(oc.policy))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_past(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_leader_role(wanted_review uuid)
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
 r AS (SELECT o.review_id,o.employment_id,o.company_id,o.tenant_id,o.cycle_id FROM performance_onehr_review o
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id JOIN me ON me.tenant_id=o.tenant_id
  WHERE o.review_id=wanted_review AND s.person_id<>me.person_id)
 SELECT CASE
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bg_ceo'
   AND st.company_id=app.onehr_business_group_node(r.company_id) AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND app.onehr_led_then(r.review_id,'bg_ceo',st.holder_employment_id)) THEN 'bg'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_calibration_group_member m ON m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id
   AND m.valid_from<=today.d AND (m.valid_to IS NULL OR m.valid_to>today.d)
   JOIN performance_calibration_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=g.id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND app.onehr_led_then(r.review_id,'group_chief',st.holder_employment_id)) THEN 'group'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bu_ceo'
   AND st.company_id=r.company_id AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND app.onehr_led_then(r.review_id,'bu_ceo',st.holder_employment_id)) THEN 'bu'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d)
   WHERE h.hod_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,h.hod_employment_id) AND app.onehr_led_then(r.review_id,'hod',h.hod_employment_id)) THEN 'hod'
  WHEN EXISTS(SELECT 1 FROM r) AND app.onehr_manager(wanted_review) THEN 'lm'
 END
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
 r AS (SELECT o.review_id,o.employment_id,o.company_id,o.tenant_id FROM performance_onehr_review o
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id JOIN me ON me.tenant_id=o.tenant_id CROSS JOIN today
  WHERE o.cycle_id=wanted_cycle AND s.person_id<>me.person_id AND (s.terminated_on IS NULL OR s.terminated_on>today.d)),
 tabbed AS (
  SELECT r.review_id,'direct'::text AS tab FROM r WHERE app.onehr_manager(r.review_id)
  UNION ALL
  SELECT r.review_id,'dept' FROM r CROSS JOIN today JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d) WHERE h.hod_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,h.hod_employment_id) AND app.onehr_led_then(r.review_id,'hod',h.hod_employment_id)
  UNION ALL
  SELECT r.review_id,'bu' FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bu_ceo' AND st.company_id=r.company_id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d) WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id) AND app.onehr_led_then(r.review_id,'bu_ceo',st.holder_employment_id)
  UNION ALL
  SELECT r.review_id,'group' FROM r CROSS JOIN today JOIN performance_calibration_group_member m ON m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id
   AND m.valid_from<=today.d AND (m.valid_to IS NULL OR m.valid_to>today.d)
   JOIN performance_calibration_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=g.id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d) WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id) AND app.onehr_led_then(r.review_id,'group_chief',st.holder_employment_id)
  UNION ALL
  SELECT r.review_id,'bg' FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bg_ceo'
   AND st.company_id=app.onehr_business_group_node(r.company_id) AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id) AND app.onehr_led_then(r.review_id,'bg_ceo',st.holder_employment_id))
 SELECT t.review_id,array_agg(DISTINCT t.tab ORDER BY t.tab) FROM tabbed t GROUP BY t.review_id
 HAVING EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=t.review_id AND f.tenant_id=app.current_tenant_id()) OR app.assessment_review_eligible(t.review_id)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_leader_result(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE leader text; r performance_onehr_review; mid boolean; rel performance_assessment_release; f performance_onehr_result; snap jsonb; outcome jsonb;
 counted boolean; axis text; axes jsonb:='[]'::jsonb; upto text; fully boolean; hidden boolean; before text; steps jsonb; s record; st text; final_band text;
 released boolean; self_pot text; pct numeric; w numeric; talent_open boolean; all_full boolean:=true; seen360 boolean; held boolean; past boolean;
BEGIN
 leader:=app.onehr_leader_role(wanted_review);
 IF leader IS NULL THEN RETURN NULL; END IF;
 -- A line manager reads a potential worked out from the 360 only once the 360 is closed with enough raters in and it has been released.
 seen360:=leader<>'lm' OR coalesce(app.onehr_360_result_ready(wanted_review),false);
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
END $function$;
