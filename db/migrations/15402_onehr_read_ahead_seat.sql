-- OneHR AI readings worked out ahead: whose turn it is among the calibrators. Nothing queues or reads here yet.
-- A seat's job keeps its calibration session in context_id, as its reading does, and its seat in the new column.
-- The line managers' jobs leave it empty and come first.
ALTER TABLE public.onehr_read_ahead_job
 ADD COLUMN seat text CONSTRAINT onehr_read_ahead_job_seat CHECK (seat IN ('hod','bu','bg')),
 ADD COLUMN seat_rank smallint NOT NULL GENERATED ALWAYS AS (CASE seat WHEN 'hod' THEN 1 WHEN 'bu' THEN 2 WHEN 'bg' THEN 3 ELSE 0 END) STORED,
 ADD CONSTRAINT onehr_read_ahead_job_session CHECK (seat IS NULL OR context_id <> review_id);--> statement-breakpoint

-- The rule's own functions set app.onehr_seat_rule while they run. These two tables are read by administrators only;
-- the rule asks them as the storage owner, for itself alone. The application login is never the storage owner.
CREATE POLICY onehr_seat_rule_read ON public.performance_assessment_participation FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND current_setting('app.onehr_seat_rule', true) = 'on' AND app.acting_as_owner());--> statement-breakpoint
CREATE POLICY onehr_seat_rule_read ON public.performance_assessment_release FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND current_setting('app.onehr_seat_rule', true) = 'on' AND app.acting_as_owner());--> statement-breakpoint

-- Sets who the rule's own functions read as, and says what was set before; given that back, puts it back. They call it at
-- their start and end. An error undoes it with the rest of the save.
CREATE FUNCTION app.onehr_read_ahead_scope(prior text[]) RETURNS text[] LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE was text[]:=ARRAY[coalesce(current_setting('app.user_id',true),''),coalesce(current_setting('app.roles',true),''),
 coalesce(current_setting('app.grants',true),''),coalesce(current_setting('app.onehr_seat_rule',true),'')];
 wanted text[]:=coalesce(prior,ARRAY['','hr_admin','[{"role":"hr_admin","companyId":null}]','on']);
BEGIN
 PERFORM set_config('app.user_id',wanted[1],true),set_config('app.roles',wanted[2],true),set_config('app.grants',wanted[3],true),
  set_config('app.onehr_seat_rule',wanted[4],true);
 RETURN was;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_scope(text[]) FROM PUBLIC;--> statement-breakpoint

-- Whether an HOD still reviews a department (no HOD: no): not while the same person holds a leader's seat or calibrates a group,
-- a unit's own calibration group included.
CREATE FUNCTION app.onehr_read_ahead_hod_role(wanted_hod uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=public,pg_temp AS $$
DECLARE keep text[]:=app.onehr_read_ahead_scope(NULL); answer boolean;
BEGIN
 answer:=(
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 own AS (SELECT o.id FROM employment h JOIN employment o ON o.person_id=h.person_id AND o.tenant_id=h.tenant_id WHERE h.id=wanted_hod AND h.tenant_id=app.current_tenant_id())
 SELECT EXISTS(SELECT 1 FROM own)
  AND NOT EXISTS(SELECT 1 FROM performance_leader_seat st CROSS JOIN today WHERE st.tenant_id=app.current_tenant_id() AND st.holder_employment_id IN (SELECT id FROM own)
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d))
  AND NOT EXISTS(SELECT 1 FROM performance_onehr_bu_group g WHERE g.tenant_id=app.current_tenant_id() AND g.calibrator_employment_id IN (SELECT id FROM own) AND g.retired_at IS NULL));
 PERFORM app.onehr_read_ahead_scope(keep);
 RETURN answer;
END $$;--> statement-breakpoint

-- Is it this calibration session's turn for this person, read by this user? True or false, never null.
-- The caller sets the tenant; who is signed in makes no difference to the answer.
CREATE FUNCTION app.onehr_read_ahead_seat_turn(wanted_session uuid, wanted_review uuid, wanted_reader uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=public,pg_temp AS $$
DECLARE keep text[]:=app.onehr_read_ahead_scope(NULL); answer boolean;
BEGIN
 answer:=(
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 subject AS (
  SELECT s.id AS session_id,s.tier,s.anchor_kind,s.anchor_employment_id,s.company_id AS scope_company,s.bu_group_id,
   r.review_id,r.cycle_id,r.tenant_id,r.kpis,e.id AS employment_id,e.person_id,e.company_id,
   (SELECT a.hod_employment_id FROM performance_hod_assignment a CROSS JOIN today WHERE a.subject_employment_id=e.id AND a.tenant_id=r.tenant_id
     AND a.valid_from<=today.d AND (a.valid_to IS NULL OR a.valid_to>today.d) LIMIT 1) AS hod_id,
   c.policy->>'kind' AS kind
  FROM performance_onehr_calibration s
  JOIN performance_onehr_calibration_entry en ON en.session_id=s.id AND en.tenant_id=s.tenant_id AND en.review_id=wanted_review
  JOIN performance_onehr_review r ON r.review_id=en.review_id AND r.tenant_id=s.tenant_id AND r.cycle_id=s.cycle_id
  JOIN review_cycle rc ON rc.id=r.cycle_id AND rc.tenant_id=r.tenant_id AND rc.status IN ('open','calibration')
  JOIN performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
  WHERE s.id=wanted_session AND s.tenant_id=app.current_tenant_id()
   AND r.results_submitted_at IS NOT NULL
   -- Still taking part, which someone who has left is not.
   AND app.assessment_review_eligible(r.review_id)
 ),
 placed AS (
  SELECT ps.tier,
   -- Confirmed as the decisions page counts it: a department by its submit, the others person by person too.
   app.assessment_calibration_axis_confirmed(ps.tier,pe.performance_locked_at,ps.performance_locked_at) AS confirmed,
   coalesce(pe.performance_locked_at,pe.locked_at,ps.performance_locked_at,ps.locked_at) IS NOT NULL AS locked,
   -- A department review made for an HOD who has no HOD role is nobody's to confirm.
   ps.anchor_kind IS NOT DISTINCT FROM 'hod' AND NOT app.onehr_read_ahead_hod_role(ps.anchor_employment_id) AS idle
  FROM subject x JOIN performance_onehr_calibration_entry pe ON pe.review_id=x.review_id AND pe.tenant_id=x.tenant_id
  JOIN performance_onehr_calibration ps ON ps.id=pe.session_id AND ps.tenant_id=pe.tenant_id
 )
 SELECT coalesce((SELECT
  -- The reader holds this seat today, and is not the person.
  wanted_reader=ANY(app.onehr_calibration_seat_users(x.session_id))
  AND NOT EXISTS(SELECT 1 FROM app_user u WHERE u.id=wanted_reader AND u.person_id=x.person_id)
  -- The seat is this person's: their HOD, their unit's (or lead unit's) BU CEO or unit group, their business group.
  -- Any other session, a Group Chief's or one made by hand, is no seat here.
  AND CASE x.anchor_kind
   WHEN 'hod' THEN x.kind<>'quarterly' AND x.hod_id=x.anchor_employment_id AND app.onehr_read_ahead_hod_role(x.anchor_employment_id)
   WHEN 'bu_group' THEN x.kind='year_end' AND x.bu_group_id=g.id
   WHEN 'bu_ceo' THEN x.kind='year_end' AND g.id IS NULL AND x.scope_company=app.onehr_calibration_lead_company(x.cycle_id,x.company_id)
   WHEN 'bg_ceo' THEN x.kind='year_end' AND x.scope_company=app.onehr_business_group_node(x.company_id) END
  -- Every KPI locked by the line manager.
  AND jsonb_array_length(x.kpis)>0 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(x.kpis) k WHERE k->>'locked' IS DISTINCT FROM 'true')
  -- Every lower tier confirmed: none left open, and the tiers this person has are there.
  AND NOT EXISTS(SELECT 1 FROM placed p WHERE NOT p.confirmed AND NOT p.idle AND (x.tier IN ('bu','bg') AND p.tier='hod' OR x.tier='bg' AND p.tier='bu'))
  AND (x.tier='hod' OR NOT app.onehr_read_ahead_hod_role(x.hod_id) OR EXISTS(SELECT 1 FROM placed p WHERE p.tier='hod' AND p.confirmed))
  AND (x.tier<>'bg' OR EXISTS(SELECT 1 FROM placed p WHERE p.tier='bu' AND p.confirmed))
  -- This tier and those above still open.
  AND NOT EXISTS(SELECT 1 FROM placed p WHERE p.locked AND NOT (x.tier IN ('bu','bg') AND p.tier='hod' OR x.tier='bg' AND p.tier='bu'))
  -- No released result.
  AND NOT EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=x.review_id AND f.tenant_id=x.tenant_id)
  AND NOT EXISTS(SELECT 1 FROM performance_assessment_release l WHERE l.review_id=x.review_id AND l.tenant_id=x.tenant_id
   AND coalesce(l.performance_released_at,l.performance_leader_released_at) IS NOT NULL)
  FROM subject x LEFT JOIN LATERAL (SELECT bg.id FROM performance_onehr_bu_group_member m JOIN performance_onehr_bu_group bg ON bg.id=m.group_id AND bg.tenant_id=m.tenant_id
   WHERE m.employment_id=x.employment_id AND m.tenant_id=x.tenant_id AND m.ended_at IS NULL AND bg.retired_at IS NULL AND bg.company_id=x.company_id LIMIT 1) g ON true),false));
 PERFORM app.onehr_read_ahead_scope(keep);
 RETURN answer;
END $$;--> statement-breakpoint

-- The seats whose turn it is for one person now: what the timer queues. One row for each session and reader.
CREATE FUNCTION app.onehr_read_ahead_seats_due(wanted_review uuid) RETURNS TABLE(session_id uuid,seat text,reader_user_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=public,pg_temp AS $$
DECLARE keep text[]:=app.onehr_read_ahead_scope(NULL);
BEGIN
 RETURN QUERY
 SELECT s.id,s.tier,u.id FROM performance_onehr_calibration_entry en JOIN performance_onehr_calibration s ON s.id=en.session_id AND s.tenant_id=en.tenant_id
 CROSS JOIN LATERAL unnest(app.onehr_calibration_seat_users(s.id)) u(id)
 WHERE en.review_id=wanted_review AND en.tenant_id=app.current_tenant_id() AND app.onehr_read_ahead_seat_turn(s.id,en.review_id,u.id)
 ORDER BY array_position(ARRAY['hod','bu','bg'],s.tier),s.id,u.id;
 PERFORM app.onehr_read_ahead_scope(keep);
END $$;--> statement-breakpoint

-- The same rule inside the reader's own transaction, asked about the signed-in reader alone.
CREATE FUNCTION app.onehr_read_ahead_my_turn(wanted_session uuid, wanted_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.onehr_read_ahead_seat_turn(wanted_session,wanted_review,app.current_user_id())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_hod_role(uuid),app.onehr_read_ahead_seat_turn(uuid,uuid,uuid),app.onehr_read_ahead_seats_due(uuid),app.onehr_read_ahead_my_turn(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_read_ahead_my_turn(uuid,uuid) TO ai_hr_app;
