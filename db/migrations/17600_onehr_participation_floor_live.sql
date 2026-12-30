-- Who takes part: the cycle's lowest job grade (NULL = every grade, so existing cycles are unchanged until set),
-- Grade H outside, and the confirmation date read as it stands while the cycle is open. A closed cycle and a
-- finalised review keep the opening decision. Bodies restated from 0667 with only the participation line changed.
ALTER TABLE performance_onehr_cycle ADD COLUMN min_job_grade integer CHECK (min_job_grade BETWEEN 1 AND 40);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_review_participates(wanted_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_review r JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
  JOIN performance_assessment_participation p ON p.cycle_id=r.cycle_id AND p.employment_id=r.employment_id AND p.tenant_id=r.tenant_id
  WHERE r.id=wanted_review AND r.tenant_id=app.current_tenant_id()
   AND (c.status='closed' OR e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND (NOT (EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion x WHERE x.tenant_id=r.tenant_id AND x.cycle_id=r.cycle_id AND x.ended_at IS NULL) OR EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion_pin xp WHERE xp.tenant_id=r.tenant_id AND xp.cycle_id=r.cycle_id))
    OR NOT app.assessment_unit_excluded(r.cycle_id,r.employment_id) OR EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=r.id AND f.tenant_id=r.tenant_id))
   AND CASE WHEN c.status NOT IN ('open','calibration') OR EXISTS(SELECT 1 FROM performance_onehr_result fz WHERE fz.review_id=r.id AND fz.tenant_id=r.tenant_id)
    THEN CASE WHEN p.override='add' THEN true WHEN p.override='remove' THEN false ELSE p.eligible_at_open END
    ELSE NOT EXISTS(SELECT 1 FROM job_grade g WHERE g.id=e.grade_id AND g.tenant_id=e.tenant_id AND upper(regexp_replace(btrim(g.code),'^JG\s*','','i'))='H')
     AND NOT EXISTS(SELECT 1 FROM performance_onehr_cycle oc WHERE oc.cycle_id=r.cycle_id AND oc.tenant_id=r.tenant_id AND oc.min_job_grade IS NOT NULL
      AND NOT coalesce((SELECT CASE WHEN regexp_replace(btrim(g.code),'^JG\s*','','i')~'^[0-9]+$' THEN regexp_replace(btrim(g.code),'^JG\s*','','i')::numeric>=oc.min_job_grade ELSE false END FROM job_grade g WHERE g.id=e.grade_id AND g.tenant_id=e.tenant_id),false))
     AND CASE WHEN p.override='add' THEN true WHEN p.override='remove' THEN false WHEN p.reason IN ('native_rule','existing_review') THEN p.eligible_at_open
      ELSE coalesce(e.confirmation_date<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date,false) OR e.hired_on+interval '1 year'<(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date END
    END
   AND (app.assessment_dispatcher_scope() OR app.can_see_employment(e.id) OR app.onehr_cycle_admin(r.cycle_id) OR app.onehr_manager(r.id)
    OR (EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion x WHERE x.tenant_id=r.tenant_id AND x.cycle_id=r.cycle_id AND x.ended_at IS NULL) OR EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion_pin xp WHERE xp.tenant_id=r.tenant_id AND xp.cycle_id=r.cycle_id)) AND app.onehr_effective_reviewer(r.id)
    OR app.onehr_moderator(r.id)
    OR EXISTS(SELECT 1 FROM performance_onehr_panel panel JOIN employment peer ON peer.id=panel.peer_employment_id AND peer.tenant_id=panel.tenant_id JOIN app_user actor ON actor.person_id=peer.person_id AND actor.tenant_id=peer.tenant_id WHERE panel.review_id=r.id AND panel.tenant_id=r.tenant_id AND panel.archived_at IS NULL AND actor.id=app.current_user_id() AND actor.archived_at IS NULL AND NOT app.login_blocked(actor.id) AND (peer.terminated_on IS NULL OR peer.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
    OR EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce WHERE ce.review_id=r.id AND ce.tenant_id=r.tenant_id AND app.onehr_calibration_access(ce.session_id))))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_review_eligible(wanted_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_review r JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
  JOIN performance_assessment_participation p ON p.cycle_id=r.cycle_id AND p.employment_id=r.employment_id AND p.tenant_id=r.tenant_id
  WHERE r.id=wanted_review AND r.tenant_id=app.current_tenant_id()
   AND (c.status='closed' OR e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND (NOT app.assessment_unit_excluded(r.cycle_id,r.employment_id) OR EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=r.id AND f.tenant_id=r.tenant_id))
   AND CASE WHEN c.status NOT IN ('open','calibration') OR EXISTS(SELECT 1 FROM performance_onehr_result fz WHERE fz.review_id=r.id AND fz.tenant_id=r.tenant_id)
    THEN CASE WHEN p.override='add' THEN true WHEN p.override='remove' THEN false ELSE p.eligible_at_open END
    ELSE NOT EXISTS(SELECT 1 FROM job_grade g WHERE g.id=e.grade_id AND g.tenant_id=e.tenant_id AND upper(regexp_replace(btrim(g.code),'^JG\s*','','i'))='H')
     AND NOT EXISTS(SELECT 1 FROM performance_onehr_cycle oc WHERE oc.cycle_id=r.cycle_id AND oc.tenant_id=r.tenant_id AND oc.min_job_grade IS NOT NULL
      AND NOT coalesce((SELECT CASE WHEN regexp_replace(btrim(g.code),'^JG\s*','','i')~'^[0-9]+$' THEN regexp_replace(btrim(g.code),'^JG\s*','','i')::numeric>=oc.min_job_grade ELSE false END FROM job_grade g WHERE g.id=e.grade_id AND g.tenant_id=e.tenant_id),false))
     AND CASE WHEN p.override='add' THEN true WHEN p.override='remove' THEN false WHEN p.reason IN ('native_rule','existing_review') THEN p.eligible_at_open
      ELSE coalesce(e.confirmation_date<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date,false) OR e.hired_on+interval '1 year'<(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date END
    END)
$$;
