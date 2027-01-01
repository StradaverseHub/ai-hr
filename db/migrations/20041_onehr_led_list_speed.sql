-- 20041: "What you led" answers within a second for a unit of thousands. Same rows, same columns, same order, nothing kept between calls.
-- 20039 asked who the caller is to a person three times for every person. app.onehr_led_tabs has already worked that out for the whole
-- cycle in one pass, so the list now takes the role from the tabs: the same order as app.onehr_leader_role_as (BG CEO, Group Chief,
-- BU CEO, HOD, line manager), over every tab the caller holds, the ones still shut included.
CREATE FUNCTION app.onehr_led_role(tabs text[]) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN 'bg'=ANY(tabs) THEN 'bg' WHEN 'group'=ANY(tabs) THEN 'group' WHEN 'bu'=ANY(tabs) THEN 'bu' WHEN 'dept'=ANY(tabs) THEN 'hod' WHEN 'direct'=ANY(tabs) THEN 'lm' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_role(text[]) FROM PUBLIC;--> statement-breakpoint
-- The cycles What you led goes through: past draft, and not an Early Year.
CREATE FUNCTION app.onehr_led_cycle_counts(wanted_cycle uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM review_cycle c JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
  WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id() AND c.status<>'draft' AND NOT app.onehr_is_early_year(oc.policy))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_cycle_counts(uuid) FROM PUBLIC;--> statement-breakpoint
-- Everyone the caller leads in every cycle past draft, worked out once a cycle, with whether the row opens a CEO's tab: a first Year-End
-- result out to leaders. app.onehr_led_shut and app.onehr_led_open_cycles each went through every cycle again for this.
CREATE FUNCTION app.onehr_led_all() RETURNS TABLE(cycle_id uuid, review_id uuid, tabs text[], opens boolean, released boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT c.id,t.review_id,t.tabs,
  coalesce(oc.policy->>'kind','year_end')='year_end' AND c.period_end>=DATE '2026-01-01' AND coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at) IS NOT NULL,
  coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at,x.performance_released_at,x.potential_released_at,x.talent_released_at) IS NOT NULL
 FROM review_cycle c JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
 CROSS JOIN LATERAL app.onehr_led_tabs(c.id) t LEFT JOIN performance_assessment_release x ON x.review_id=t.review_id AND x.tenant_id=c.tenant_id
 WHERE c.tenant_id=app.current_tenant_id() AND app.onehr_led_cycle_counts(c.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_all() FROM PUBLIC;--> statement-breakpoint
-- The CEO tabs nothing has opened yet, given the tabs something has.
CREATE FUNCTION app.onehr_led_still_shut(opened text[]) RETURNS text[]
 LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT ARRAY(SELECT k FROM unnest(ARRAY['bu','bg']) k WHERE k<>ALL(coalesce(opened,'{}')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_still_shut(text[]) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_shut() RETURNS text[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.onehr_led_still_shut(ARRAY(SELECT DISTINCT k FROM app.onehr_led_all() a CROSS JOIN LATERAL unnest(a.tabs) k WHERE a.opens))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_open_cycles() RETURNS TABLE(cycle_id uuid, name text, period_end date, status text, people integer, released boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH every AS MATERIALIZED (SELECT * FROM app.onehr_led_all()),
 shut AS MATERIALIZED (SELECT app.onehr_led_still_shut(ARRAY(SELECT DISTINCT k FROM every a CROSS JOIN LATERAL unnest(a.tabs) k WHERE a.opens)) AS tabs)
 SELECT c.id,c.name,c.period_end,c.status::text,q.people,q.released FROM review_cycle c
 JOIN (SELECT a.cycle_id,count(*)::integer AS people,bool_or(a.released) AS released FROM every a CROSS JOIN shut WHERE NOT a.tabs<@shut.tabs GROUP BY a.cycle_id) q ON q.cycle_id=c.id
 WHERE c.tenant_id=app.current_tenant_id() ORDER BY c.period_end DESC,c.id
$$;--> statement-breakpoint
-- The open tabs of 20039 with that role beside them; app.onehr_led_open_tabs now reads them here.
CREATE FUNCTION app.onehr_led_open_rows(wanted_cycle uuid) RETURNS TABLE(review_id uuid, open_tabs text[], leader text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH every AS MATERIALIZED (SELECT * FROM app.onehr_led_all()),
 shut AS MATERIALIZED (SELECT app.onehr_led_still_shut(ARRAY(SELECT DISTINCT k FROM every a CROSS JOIN LATERAL unnest(a.tabs) k WHERE a.opens)) AS tabs),
 -- any other cycle is asked for on its own
 t AS (SELECT a.review_id,a.tabs FROM every a WHERE a.cycle_id=wanted_cycle
  UNION ALL SELECT x.review_id,x.tabs FROM app.onehr_led_tabs(wanted_cycle) x WHERE NOT (SELECT app.onehr_led_cycle_counts(wanted_cycle)))
 SELECT q.review_id,q.open_tabs,app.onehr_led_role(q.tabs) FROM (SELECT t.review_id,t.tabs,ARRAY(SELECT x FROM unnest(t.tabs) x WHERE x<>ALL(shut.tabs)) AS open_tabs FROM t CROSS JOIN shut) q
 WHERE cardinality(q.open_tabs)>0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_open_rows(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_open_tabs(wanted_cycle uuid) RETURNS TABLE(review_id uuid, open_tabs text[])
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT t.review_id,t.open_tabs FROM app.onehr_led_open_rows(wanted_cycle) t
$$;--> statement-breakpoint
-- The result of 20039 as one leader role reads it. `known`: the caller has already found that the person counts, as app.onehr_led_tabs does
-- for everyone it lists, so it is not asked again. A frozen result never needs it.
CREATE FUNCTION app.onehr_result_counted(wanted_review uuid, leader text, seen360 boolean, known boolean)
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
 counted:=f.id IS NOT NULL OR known OR app.assessment_review_eligible(r.review_id);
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
REVOKE ALL ON FUNCTION app.onehr_result_counted(uuid,text,boolean,boolean) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_result_as(wanted_review uuid, leader text, seen360 boolean) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.onehr_result_counted(wanted_review,leader,seen360,false)
$$;--> statement-breakpoint
-- A line manager reads a potential worked out from the 360 by the 360's own rule, as app.onehr_leader_result.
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
  app.onehr_result_counted(o.review_id,t.leader,t.leader<>'lm' OR coalesce(app.onehr_360_result_out(o.review_id),false),true)
 FROM app.onehr_led_open_rows(wanted_cycle) t JOIN performance_onehr_review o ON o.review_id=t.review_id AND o.tenant_id=app.current_tenant_id()
 JOIN employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 LEFT JOIN company c ON c.id=o.company_id AND c.tenant_id=o.tenant_id
 LEFT JOIN performance_assessment_release rel ON rel.review_id=o.review_id AND rel.tenant_id=o.tenant_id
 ORDER BY p.full_name,o.review_id
$function$;
