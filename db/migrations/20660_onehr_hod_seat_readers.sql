-- A calibrator holds no HOD role: the department readers ask app.onehr_calibrator_on, the one rule.
-- Grade H keeps its own: only a BU CEO or BG CEO seat takes the HOD role away, and it is now asked in one place.
CREATE FUNCTION app.onehr_gradeh_ceo_on(wanted_person uuid, wanted_day date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT EXISTS(SELECT 1 FROM employment j JOIN performance_leader_seat s ON s.tenant_id=j.tenant_id AND s.holder_employment_id=j.id
  WHERE j.tenant_id=app.current_tenant_id() AND j.person_id=wanted_person AND s.seat_type::text IN ('bu_ceo','bg_ceo') AND s.ended_at IS NULL
   AND s.valid_from<=wanted_day AND (s.valid_to IS NULL OR s.valid_to>wanted_day))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_ceo_on(uuid,date) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hods(wanted_cycle uuid)
 RETURNS TABLE(employment_id uuid, slot integer, hod_employment_id uuid, hod_person_id uuid, hod_name text, share integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH pick AS (
    SELECT p.employment_id, p.tenant_id, p.hod2_employment_id AS second, p.hod_split, COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id
      FROM performance_hod_assignment h WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      ORDER BY h.valid_from DESC LIMIT 1)) AS first
    FROM onehr_gradeh_person p WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
  ), live AS (
    SELECT DISTINCT ON (i.employment_id, k.person_id) i.employment_id, x.slot, k.id, k.person_id, n.full_name::text AS name,
      CASE x.slot WHEN 1 THEN COALESCE(i.hod_split, 100) ELSE 100 - i.hod_split END AS share
    FROM pick i CROSS JOIN LATERAL (VALUES (1, i.first), (2, i.second)) AS x(slot, hod)
    JOIN employment e ON e.tenant_id = i.tenant_id AND e.id = i.employment_id
    JOIN employment k ON k.tenant_id = i.tenant_id AND k.id = x.hod AND k.person_id <> e.person_id AND k.voided_at IS NULL
      AND (k.terminated_on IS NULL OR k.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id
    WHERE NOT app.onehr_gradeh_ceo_on(k.person_id, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      AND EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = k.tenant_id AND u.person_id = k.person_id AND u.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id
          AND r.role::text IN ('super_admin', 'bg_admin', 'bu_admin')))
    ORDER BY i.employment_id, k.person_id, x.slot
  )
  SELECT l.employment_id, l.slot, l.id, l.person_id, l.name,
    CASE WHEN count(*) OVER (PARTITION BY l.employment_id) = 1 THEN 100 ELSE l.share END FROM live l
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_role()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM app_user u JOIN tenant_module m ON m.tenant_id = u.tenant_id AND m.module_code = 'performance' AND m.company_id IS NULL
      AND m.status IN ('active', 'trial') AND m.activated_at <= now() AND (m.expires_at IS NULL OR m.expires_at > now())
    WHERE u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
      AND NOT EXISTS (SELECT 1 FROM role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id
        AND r.role::text IN ('super_admin', 'bg_admin', 'bu_admin'))
      AND NOT app.onehr_gradeh_ceo_on(u.person_id, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
    AND NOT COALESCE((app.onehr_my_access() -> 'abilitiesOff') ? 'hod.gradeh', false)
    AND jsonb_array_length(COALESCE(app.onehr_my_access() #> '{adminRole,items}', '[]'::jsonb)) = 0
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_lines(wanted_cycle uuid)
 RETURNS TABLE(employment_id uuid, company_id uuid, hod_employment_id uuid, hod_user uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT l.employment_id, l.company_id, l.hod, u.id
  FROM (SELECT p.employment_id, e.company_id, e.person_id, p.tenant_id, COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id
        FROM performance_hod_assignment h WHERE h.tenant_id = p.tenant_id AND h.subject_employment_id = p.employment_id AND h.ended_at IS NULL
          AND h.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (h.valid_to IS NULL OR h.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
        ORDER BY h.valid_from DESC LIMIT 1)) AS hod
      FROM onehr_gradeh_person p JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
      WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
        AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
        AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)) l
  LEFT JOIN employment he ON he.tenant_id = l.tenant_id AND he.id = l.hod AND he.person_id <> l.person_id
  LEFT JOIN app_user u ON u.tenant_id = he.tenant_id AND u.person_id = he.person_id AND NOT app.onehr_gradeh_ceo_on(he.person_id, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_lines(wanted_cycle uuid)
 RETURNS TABLE(employment_id uuid, company_id uuid, hod_employment_id uuid, hod_user uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH l AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_lines(wanted_cycle))
  SELECT l.employment_id, l.company_id, l.hod_employment_id, l.hod_user FROM l
  UNION ALL
  SELECT l.employment_id, l.company_id, p.hod2_employment_id, u.id FROM l
  JOIN onehr_gradeh_person p ON p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = l.employment_id
  JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
  JOIN employment k ON k.tenant_id = p.tenant_id AND k.id = p.hod2_employment_id AND k.person_id <> e.person_id
  JOIN app_user u ON u.tenant_id = k.tenant_id AND u.person_id = k.person_id AND NOT app.onehr_gradeh_ceo_on(k.person_id, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  WHERE u.id IS DISTINCT FROM l.hod_user
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_department_view(wanted_cycle uuid)
 RETURNS TABLE(employment_id uuid, parent_employment_id uuid, full_name text, department_name text, job_title text, direct boolean, finalized boolean, overall_band text, overall_score numeric, mechanism text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 me AS MATERIALIZED (
  SELECT e.id FROM employment e JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=e.tenant_id CROSS JOIN today
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
   AND (e.terminated_on IS NULL OR e.terminated_on>today.d) AND NOT app.onehr_calibrator_on(e.id,today.d)
 ),
 pop AS MATERIALIZED (
  SELECT r.tenant_id,r.employment_id,e.person_id,h.hod_employment_id,r.manager_performance,r.manager_score,r.kpis
  FROM review_cycle c CROSS JOIN today
  JOIN performance_onehr_cycle cfg ON cfg.cycle_id=c.id AND cfg.tenant_id=c.tenant_id
  JOIN performance_onehr_review r ON r.cycle_id=c.id AND r.tenant_id=c.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
  JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d)
  JOIN employment he ON he.id=h.hod_employment_id AND he.tenant_id=h.tenant_id
  WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id() AND c.status IN ('open','calibration')
   AND h.hod_employment_id IN (SELECT id FROM me)
   
   AND coalesce((cfg.policy->'modules'->>'pm')::boolean,false) AND coalesce(cfg.policy->>'kind','')<>'quarterly'
   AND jsonb_array_length(r.kpis)>0
   AND NOT app.is_self_person(e.person_id)
   AND app.assessment_review_eligible(r.review_id)
   AND NOT app.assessment_unit_excluded(c.id,h.hod_employment_id)
 ),
 facts AS (
  SELECT p.*,
   NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p.kpis) k WHERE coalesce((k->>'locked')::boolean,false)=false) AND p.manager_performance IS NOT NULL AS done,
   (SELECT l.manager_employment_id FROM reporting_line l CROSS JOIN today
    WHERE l.tenant_id=p.tenant_id AND l.subordinate_employment_id=p.employment_id AND l.line_type='administrative' AND l.superseded_at IS NULL
     AND l.valid_from<=today.d AND (l.valid_to IS NULL OR l.valid_to>today.d)
    ORDER BY l.valid_from DESC,l.id LIMIT 1) AS line_manager
  FROM pop p
 )
 SELECT f.employment_id,
  CASE WHEN f.line_manager IN (SELECT pop.employment_id FROM pop) THEN f.line_manager END,
  person.full_name,
  a.department_name,
  a.job_title,
  coalesce(f.line_manager=f.hod_employment_id,false),
  f.done,
  CASE WHEN f.done THEN f.manager_performance END,
  CASE WHEN f.done THEN f.manager_score END,
  CASE WHEN f.done THEN f.kpis->0->'scoring'->>'mechanism' END
 FROM facts f
 JOIN person ON person.id=f.person_id AND person.tenant_id=f.tenant_id
 LEFT JOIN LATERAL (
  SELECT d.name AS department_name,pos.title AS job_title FROM assignment x CROSS JOIN today
  LEFT JOIN department d ON d.id=x.department_id AND d.tenant_id=x.tenant_id
  LEFT JOIN position pos ON pos.id=x.position_id AND pos.tenant_id=x.tenant_id
  WHERE x.employment_id=f.employment_id AND x.tenant_id=f.tenant_id AND x.superseded_at IS NULL
   AND x.valid_from<=today.d AND (x.valid_to IS NULL OR x.valid_to>today.d)
  ORDER BY x.valid_from DESC,x.id LIMIT 1
 ) a ON true
 ORDER BY person.full_name,f.employment_id
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_leader_status(wanted_cycle uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; viewer app_user; cyc review_cycle; mid boolean; running boolean;
 mine uuid[]; hod_as uuid[]; bg_nodes uuid[]; group_ids uuid[]; unit_ids uuid[]; lead_ids uuid[]; heads boolean; seat text; scope uuid[]; status_json jsonb;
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
 -- A calibrator holds no HOD role.
 SELECT coalesce(array_agg(x.id),'{}') INTO hod_as FROM unnest(mine) AS x(id) WHERE NOT app.onehr_calibrator_on(x.id,today);
 heads:=EXISTS(SELECT 1 FROM performance_hod_assignment h WHERE h.tenant_id=viewer.tenant_id AND h.hod_employment_id=ANY(hod_as)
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
   AND h.hod_employment_id=ANY(hod_as) AND h.valid_from<=today AND (h.valid_to IS NULL OR h.valid_to>today) AND NOT app.assessment_unit_excluded(cyc.id,h.hod_employment_id)) END;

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
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_leader_status_depts(wanted_cycle uuid, wanted_employments uuid[])
 RETURNS TABLE(hod uuid, name text, performance_on date, potential_on date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 h AS (SELECT DISTINCT a.hod_employment_id AS hod FROM performance_hod_assignment a CROSS JOIN today
  WHERE a.tenant_id=app.current_tenant_id() AND a.subject_employment_id=ANY(wanted_employments) AND a.valid_from<=today.d AND (a.valid_to IS NULL OR a.valid_to>today.d)),
 -- While the cycle runs, a calibrator's people have no department review to wait for.
 counted AS (SELECT h.hod FROM h CROSS JOIN today WHERE NOT (EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id() AND c.status IN ('open','calibration'))
  AND app.onehr_calibrator_on(h.hod,today.d)))
 SELECT h.hod,app.onehr_leader_status_department(h.hod),
  (coalesce(s.performance_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
  (coalesce(s.potential_locked_at,s.locked_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date
 FROM counted h LEFT JOIN LATERAL (SELECT c.performance_locked_at,c.potential_locked_at,c.locked_at FROM performance_onehr_calibration c
  WHERE c.tenant_id=app.current_tenant_id() AND c.cycle_id=wanted_cycle AND c.tier='hod' AND c.anchor_kind='hod' AND c.anchor_employment_id=h.hod
  ORDER BY c.created_at,c.id LIMIT 1) s ON true
$function$;
