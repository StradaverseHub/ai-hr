-- Talent history serves the promotion check inside the database; the decision projection carries this cycle's
-- decisions only.
CREATE OR REPLACE FUNCTION app.assessment_talent_context(wanted_review uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('actions',coalesce(a.actions,'{}'::jsonb),'revision',coalesce(a.revision,0))
 FROM performance_onehr_review r JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
 LEFT JOIN performance_assessment_talent a ON a.review_id=r.review_id AND a.tenant_id=r.tenant_id
 WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND NOT app.is_self_person(e.person_id)
 AND (app.onehr_cycle_admin(r.cycle_id) OR EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce WHERE ce.review_id=r.review_id AND ce.tenant_id=r.tenant_id AND app.onehr_calibration_access(ce.session_id)))
$$;
--> statement-breakpoint
-- One yes or no for a locked BG, calibration group or final list: does a standing rule of this cycle put the person
-- forward? Every calendar year of the run must qualify, up to this year in Malaysia, with no promotion inside it.
CREATE FUNCTION app.assessment_promotion_standing(wanted_session uuid,wanted_review uuid,last_promotion date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(
  SELECT 1 FROM performance_onehr_calibration s
  JOIN performance_onehr_calibration_entry ce ON ce.session_id=s.id AND ce.tenant_id=s.tenant_id AND ce.review_id=wanted_review
  JOIN employment e ON e.id=ce.employment_id AND e.tenant_id=s.tenant_id
  JOIN performance_onehr_cycle oc ON oc.cycle_id=s.cycle_id AND oc.tenant_id=s.tenant_id
  CROSS JOIN LATERAL (SELECT extract(year FROM now() AT TIME ZONE 'Asia/Kuala_Lumpur')::integer AS this_year) t
  CROSS JOIN LATERAL jsonb_to_recordset(coalesce(oc.policy->'promotionRules',
   '[{"years":5,"minimum":"Solid Core"},{"years":3,"minimum":"Star"}]'::jsonb)) AS rule(years integer,minimum text)
  WHERE s.id=wanted_session AND s.tenant_id=app.current_tenant_id() AND s.tier IN ('bg','group','final') AND s.locked_at IS NOT NULL
   AND app.onehr_calibration_access(s.id) AND NOT app.is_self_person(e.person_id)
   AND (last_promotion IS NULL OR extract(year FROM last_promotion)<=t.this_year-rule.years)
   AND rule.years=(SELECT count(*) FROM performance_assessment_talent_history h
    WHERE h.tenant_id=s.tenant_id AND h.employment_id=ce.employment_id AND h.year>t.this_year-rule.years AND h.year<=t.this_year
     AND array_position(ARRAY['PIP/Improvement','Solid Core','Star','Super Star'],h.category)
      >=array_position(ARRAY['PIP/Improvement','Solid Core','Star','Super Star'],rule.minimum)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.assessment_promotion_standing(uuid,uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.assessment_promotion_standing(uuid,uuid,date) TO ai_hr_app;
--> statement-breakpoint
-- The mail worker has no tenant of its own. The reminder's details are read for the tenant of the admitted delivery,
-- and the caller's context is put back before returning.
CREATE OR REPLACE FUNCTION app.email_design_notification_data(p_id uuid,p_tenant uuid,p_user uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE details jsonb; prior_tenant text:=coalesce(current_setting('app.tenant_id',true),'');
BEGIN
 PERFORM set_config('app.tenant_id',coalesce(p_tenant::text,''),true);
 SELECT jsonb_build_object('count',jsonb_array_length(r.tasks)::text,'cycle',c.name,'things',CASE WHEN jsonb_array_length(r.tasks)=1 THEN 'thing is' ELSE 'things are' END)
  INTO details
  FROM public.notification_delivery d JOIN public.performance_assessment_reminder_recipient r ON r.source_event_id=d.source_event_id AND r.tenant_id=d.tenant_id AND r.user_id=p_user
  JOIN public.performance_assessment_reminder_run run ON run.id=r.run_id AND run.tenant_id=r.tenant_id
  JOIN public.review_cycle c ON c.id=run.cycle_id AND c.tenant_id=run.tenant_id
  WHERE d.id=p_id AND d.tenant_id=p_tenant LIMIT 1;
 PERFORM set_config('app.tenant_id',prior_tenant,true);
 RETURN app.email_design_recipient_data(p_tenant,p_user)||coalesce(details,'{}'::jsonb);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.email_design_notification_data(uuid,uuid,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The role that owns these tables works on the current tenant's rows inside owner-run functions.
-- Each rule is addressed to the table's owner alone, for the commands those functions use.
DO $owner_rules$
DECLARE r record; command text; table_owner name;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('performance_assessment_catalogue', '{SELECT}'),
  ('performance_assessment_reminder_recipient', '{SELECT}'),
  ('performance_assessment_reminder_run', '{SELECT}'),
  ('performance_assessment_reviewer_remark', '{SELECT}'),
  ('performance_assessment_summary', '{SELECT,INSERT,UPDATE}'),
  ('performance_assessment_talent_history', '{SELECT,INSERT,UPDATE}'),
  ('performance_kpi_library', '{SELECT}')
 ) AS v(table_name, commands)
 LOOP
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT table_owner FROM pg_catalog.pg_class c
   WHERE c.oid = pg_catalog.to_regclass('public.' || r.table_name);
  IF table_owner = 'ai_hr_app' THEN RAISE EXCEPTION 'Table % must not belong to the application role', r.table_name; END IF;
  FOREACH command IN ARRAY r.commands::text[]
  LOOP
   EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO %I %s',
    r.table_name || '_owner_' || lower(command), r.table_name, command, table_owner,
    CASE command WHEN 'INSERT' THEN 'WITH CHECK (tenant_id = app.current_tenant_id())'
     WHEN 'UPDATE' THEN 'USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())'
     ELSE 'USING (tenant_id = app.current_tenant_id())' END);
  END LOOP;
 END LOOP;
END $owner_rules$;
