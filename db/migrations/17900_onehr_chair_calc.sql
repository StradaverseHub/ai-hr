-- Whose direct reports nobody reviews for competencies (OneHR `_chair_norev_id`): the Executive Chairman's Year-End person
-- while his Competency switch is off, else nobody. A function, because the calculation login may not read the employment
-- link or the seat itself.
CREATE FUNCTION app.onehr_ye_chair_unreviewed() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id FROM (SELECT app.onehr_chair_state() AS s) c JOIN public.onehr_ye_person p
    ON p.tenant_id = app.current_tenant_id() AND p.employment_id = (c.s->>'chair')::uuid
  WHERE NOT (c.s->>'competency')::boolean
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_unreviewed() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_unreviewed() TO ai_hr_app;--> statement-breakpoint
-- 12830's definition, plus that one function. Rerun deploy/runner-control/yearend-calc-role.sql after this migration.
CREATE OR REPLACE FUNCTION app.onehr_ye_calc_attach() RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t record; attached integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_ye_calc') THEN
    RAISE EXCEPTION 'Role ai_hr_ye_calc is missing: run deploy/runner-control/yearend-calc-role.sql as the DBA';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_ye_calc' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'Role ai_hr_ye_calc must have no superuser, BYPASSRLS, CREATEROLE, CREATEDB or REPLICATION attribute';
  END IF;
  -- Start from nothing, so a second run also takes back a grant this function no longer gives.
  FOR t IN SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname LIKE 'onehr\_ye\_%' LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM ai_hr_ye_calc', t.relname);
  END LOOP;
  -- ── ai_hr_ye_calc: what the re-pin reads, and the two things it writes. Everything it isn't granted here is refused. ──
  GRANT USAGE ON SCHEMA public, app TO ai_hr_ye_calc;
  -- The tables' own policies (no TO clause) are checked for this role too, and call these two; with no user id both answer false.
  GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_user_id(), app.onehr_admin(uuid), app.onehr_ye_super() TO ai_hr_ye_calc;
  -- One person id, or nobody: never the employment link.
  GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_unreviewed() TO ai_hr_ye_calc;
  -- Without a name list for app_setting: the import brings only the Year-End rules' own keys.
  GRANT SELECT ON
  public.onehr_ye_app_setting, public.onehr_ye_assignment, public.onehr_ye_band_rule, public.onehr_ye_band_rule_dept, public.onehr_ye_bu_lock, public.onehr_ye_buceo_seat,
  public.onehr_ye_calib_bu_group, public.onehr_ye_calib_bu_group_left, public.onehr_ye_calib_bu_group_out, public.onehr_ye_calib_bu_group_person,
  public.onehr_ye_calib_bu_group_unit, public.onehr_ye_calib_bu_panel, public.onehr_ye_calib_bu_panel_weight, public.onehr_ye_calib_session, public.onehr_ye_chair_lock,
  public.onehr_ye_cycle, public.onehr_ye_cycle_band, public.onehr_ye_cycle_band_rule, public.onehr_ye_cycle_band_rule_dept, public.onehr_ye_cycle_band_rule_person,
  public.onehr_ye_cycle_statement, public.onehr_ye_group_lock, public.onehr_ye_kpi_approval, public.onehr_ye_kpi_nr, public.onehr_ye_kpi_result, public.onehr_ye_kpi_target,
  public.onehr_ye_kpi_target_approver, public.onehr_ye_late_band_pin, public.onehr_ye_pm_bg_config, public.onehr_ye_pm_group, public.onehr_ye_pm_group_member,
  public.onehr_ye_rating_band, public.onehr_ye_rating_record, public.onehr_ye_repin_queue, public.onehr_ye_response, public.onehr_ye_result_pin, public.onehr_ye_result_release,
  public.onehr_ye_split_year, public.onehr_ye_talent_history, public.onehr_ye_talent_release, public.onehr_ye_tc_assessment, public.onehr_ye_tc_assignment,
  public.onehr_ye_tc_band_weight, public.onehr_ye_tc_score
  TO ai_hr_ye_calc;
  -- A person's org and job only: no email, Employee ID, employment link, confirmation date or service.
  GRANT SELECT (tenant_id, id, role, full_name, business_group, company, department, job_title, job_grade, manager_id, hod_id, left_at, is_demo,
  bgceo_bg, buceo_company) ON public.onehr_ye_person TO ai_hr_ye_calc;
  -- A calibrator's move without the reason they typed.
  GRANT SELECT (tenant_id, axis, id, session_id, subject_id, adjusted_band, gp_set) ON public.onehr_ye_calib_adjustment TO ai_hr_ye_calc;
  -- Which people a leader may see released. Never when, or by whom.
  GRANT SELECT (tenant_id, cycle_id, subject_id, kind) ON public.onehr_ye_leader_release TO ai_hr_ye_calc;
  -- A re-pin corrects a pin. It never makes one (that is the release), moves one to another person, or removes one.
  GRANT UPDATE (band, stage, detail) ON public.onehr_ye_result_pin TO ai_hr_ye_calc;
  GRANT UPDATE (attempts, next_attempt_at, last_error), DELETE ON public.onehr_ye_repin_queue TO ai_hr_ye_calc;
  -- One tenant-bound policy for each granted table: read everywhere, plus the writes above.
  FOR t IN SELECT c.relname, c.oid FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname LIKE 'onehr\_ye\_%' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.relname || '_calc', t.relname);
    IF has_any_column_privilege('ai_hr_ye_calc', t.oid, 'SELECT') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO ai_hr_ye_calc USING (tenant_id = (SELECT app.current_tenant_id()))', t.relname || '_calc', t.relname);
      attached := attached + 1;
    END IF;
  END LOOP;
  DROP POLICY IF EXISTS onehr_ye_result_pin_repin ON public.onehr_ye_result_pin;
  CREATE POLICY onehr_ye_result_pin_repin ON public.onehr_ye_result_pin FOR UPDATE TO ai_hr_ye_calc
    USING (tenant_id = (SELECT app.current_tenant_id())) WITH CHECK (tenant_id = (SELECT app.current_tenant_id()));
  DROP POLICY IF EXISTS onehr_ye_repin_queue_retry ON public.onehr_ye_repin_queue;
  CREATE POLICY onehr_ye_repin_queue_retry ON public.onehr_ye_repin_queue FOR UPDATE TO ai_hr_ye_calc
    USING (tenant_id = (SELECT app.current_tenant_id())) WITH CHECK (tenant_id = (SELECT app.current_tenant_id()));
  DROP POLICY IF EXISTS onehr_ye_repin_queue_done ON public.onehr_ye_repin_queue;
  CREATE POLICY onehr_ye_repin_queue_done ON public.onehr_ye_repin_queue FOR DELETE TO ai_hr_ye_calc
    USING (tenant_id = (SELECT app.current_tenant_id()));
  RETURN attached;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calc_attach() FROM PUBLIC;
