-- 10970 — Year-End re-pin queue: "look again at this person's released result". Declarations: db/onehr-yearend-schema.ts.
--
-- One new table, empty, and four functions. When someone locks a group or moves a band, OneHR re-reads the released result of everyone it
-- touched and corrects its pin. That reads 360 answers and unreleased results the person who clicked may not see. So their request only
-- adds rows here, in its own transaction, and a second login, ai_hr_ye_calc (no BYPASSRLS, tenant-bound), does the re-pin after the commit.
-- OFF BY DEFAULT: that login does not exist until the installation DBA creates it, and no page, route or job asks for a re-pin.
--
-- A row says "look again at this person", never what the band should be: the calculation works the band out from the source rows. A row is
-- still not harmless. It changes a result already released, and the event decides whether a pin that was left alone on purpose (the person
-- has moved unit since) is overwritten. So rows come only from app.onehr_ye_repin_ask, which checks the event, the cycle, the people and
-- the caller's seat over them. The app role holds no privilege on the table itself.
--
-- What the database can't check, and the calling service must:
--   * that the lock, unlock or band change really happened. Someone who holds the seat can ask without one, and ask again and again: the
--     cap is per call, and pending rows are not merged, because one being drained right now would swallow the newer ask.
--   * the lock abilities of a leader role (`cg.lock` and the like), and whether the window is open: neither is in the database here.
--   * `self_in` (a calibrator kept in their own group): the caller may name themself where they calibrate a group of their own business group.
--
-- Additive: no existing object or row changes, and no backfill. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.onehr_ye_repin_queue (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id bigint GENERATED ALWAYS AS IDENTITY,
  cycle_id integer NOT NULL,
  subject_id integer NOT NULL,
  event text NOT NULL CHECK (event ~ '^[a-z0-9_]{1,64}$'),
  -- OneHR's `repin_axes`: a caller that re-pins fewer axes than the event's own. NULL = the event's.
  axes text[] CHECK (axes IS NULL OR (cardinality(axes) BETWEEN 1 AND 2 AND axes <@ ARRAY['pm', 'pot'])),
  -- OneHR's `_config_cycle` when it was asked: the cycle an admin was viewing, else the active one. NULL = there was none.
  config_cycle_id integer,
  requested_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text CHECK (char_length(last_error) <= 200),
  PRIMARY KEY (tenant_id, id)
);--> statement-breakpoint
CREATE INDEX onehr_ye_repin_queue_due ON public.onehr_ye_repin_queue (tenant_id, next_attempt_at, id);--> statement-breakpoint
CREATE INDEX onehr_ye_repin_queue_subject ON public.onehr_ye_repin_queue (tenant_id, cycle_id, subject_id);--> statement-breakpoint
ALTER TABLE public.onehr_ye_repin_queue ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_repin_queue FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Who may ask. The app role cannot insert: `app.onehr_ye_repin_ask` checks the event, the cycle, the people and the caller's seat. The
-- functions below run as their owner and name the tenant in every read.
-- The session user as an imported OneHR person, through their employment. NULL for no one, a leaver, an admin account, or more than one match.
CREATE FUNCTION app.onehr_ye_me() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN count(*) = 1 THEN min(p.id) END FROM public.onehr_ye_person p
  WHERE p.tenant_id = app.current_tenant_id() AND p.left_at IS NULL AND p.role <> 'admin'
    AND p.employment_id IN (SELECT e.id FROM public.employment e JOIN public.app_user u ON u.person_id = e.person_id AND u.tenant_id = e.tenant_id
      WHERE u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id())
    AND app.onehr_own_employment(p.employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_me() FROM PUBLIC;--> statement-breakpoint
-- Which OneHR seats `me` holds over each person, as `leader_role_of` finds them but each on its own, on the HR unit (OneHR's
-- calibration-unit switch is off). `moved_unit`: the calibration unit differs from HR's, so a reader must not trust the two BU columns.
-- `pm_group` goes by the ONE group OneHR reads for a person in several, the highest numbered (`_calib_group_map`). Units calibrated together
-- are not looked at: OneHR's leader roles ignore a join, and only the BU CEO's lock follows it (`app.onehr_ye_repin_ask`).
-- `me` may be one of the people. Not told apart: the BU CEO column fallback (`buceo_bg` isn't imported, only seat rows count) and `self_in`.
CREATE FUNCTION app.onehr_ye_seats_over(me integer, wanted_subjects integer[])
RETURNS TABLE(subject_id integer, manager boolean, hod boolean, bu_seat boolean, bu_calibrator boolean, bgceo boolean, pm_group boolean, moved_unit boolean, in_box boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH mine AS (
    SELECT NULLIF(btrim(m.bgceo_bg), '') AS bg, NULLIF(btrim(m.buceo_company), '') AS bu FROM public.onehr_ye_person m
    WHERE m.tenant_id = app.current_tenant_id() AND m.id = me AND m.left_at IS NULL AND m.role <> 'admin'
  ), s AS (
    SELECT p.id, p.manager_id, p.hod_id, p.business_group AS bg, p.company AS co, btrim(COALESCE(p.department, '')) AS dept,
      (NULLIF(p.calib_business_group, '') IS NOT NULL AND p.calib_business_group IS DISTINCT FROM p.business_group)
        OR (NULLIF(p.calib_company, '') IS NOT NULL AND p.calib_company IS DISTINCT FROM p.company) AS moved
    FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = ANY(wanted_subjects)
  ), g AS (
    SELECT b.id, b.business_group AS bg, b.calibrator_id AS cal, b.panel_id AS panel FROM public.onehr_ye_calib_bu_group b WHERE b.tenant_id = app.current_tenant_id() AND b.active = 1
  ), leads AS ( -- `_hod_seat_kinds`: a calibrating seat of any kind means no HOD role
    SELECT m.bg IS NULL AND m.bu IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = me)
      AND NOT EXISTS (SELECT 1 FROM g WHERE g.cal = me)
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_pm_group k WHERE k.tenant_id = app.current_tenant_id() AND k.calibrator_id = me) AS hod
    FROM mine m
  ), named AS ( -- `_bu_groups_of_person`, first tier: named into a group, never the one they calibrate themselves
    SELECT s.id, g.cal FROM s JOIN public.onehr_ye_calib_bu_group_person n ON n.tenant_id = app.current_tenant_id() AND n.user_id = s.id AND n.business_group = s.bg
      JOIN g ON g.id = n.group_id WHERE g.cal IS DISTINCT FROM s.id
  ), held AS ( -- second tier: a group that holds their department ends the search, even when it then leaves them out
    SELECT s.id, g.cal, g.cal IS NOT DISTINCT FROM s.id OR EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group_out o
      WHERE o.tenant_id = app.current_tenant_id() AND o.group_id = g.id AND o.user_id = s.id) AS skipped
    FROM s JOIN public.onehr_ye_calib_bu_group_unit n ON n.tenant_id = app.current_tenant_id() AND n.company = s.co AND n.department = s.dept
      JOIN g ON g.id = n.group_id AND g.bg = s.bg
  ), rest AS ( -- third tier: the group that takes whoever is left of the unit
    SELECT s.id, g.cal FROM s JOIN public.onehr_ye_calib_bu_group_left n ON n.tenant_id = app.current_tenant_id() AND n.business_group = s.bg AND n.company = s.co
      JOIN g ON g.id = n.group_id WHERE g.cal IS DISTINCT FROM s.id
  ), chief AS (
    SELECT k.subject_id AS id, max(k.group_id) AS group_id FROM public.onehr_ye_pm_group_member k WHERE k.tenant_id = app.current_tenant_id() GROUP BY k.subject_id
  )
  SELECT s.id, COALESCE(s.manager_id = me, false), COALESCE(s.hod_id = me, false) AND l.hod,
    EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = me AND b.business_group = s.bg AND b.company = s.co),
    CASE WHEN EXISTS (SELECT 1 FROM named n WHERE n.id = s.id) THEN EXISTS (SELECT 1 FROM named n WHERE n.id = s.id AND n.cal = me)
      WHEN EXISTS (SELECT 1 FROM held h WHERE h.id = s.id) THEN EXISTS (SELECT 1 FROM held h WHERE h.id = s.id AND NOT h.skipped AND h.cal = me)
      ELSE EXISTS (SELECT 1 FROM rest r WHERE r.id = s.id AND r.cal = me) END,
    COALESCE(m.bg = s.bg, false),
    EXISTS (SELECT 1 FROM chief k JOIN public.onehr_ye_pm_group c ON c.tenant_id = app.current_tenant_id() AND c.id = k.group_id
      WHERE k.id = s.id AND c.calibrator_id = me),
    s.moved,
    -- `buceo_box_sql` and not `bu_grouped_sql`: the unit's CEO's own box. Out of it: whoever a calibration group has, a CEO of
    -- their own unit, and a BG CFO (the calibrator of a BGCFO panel's group in their business group).
    NOT (EXISTS (SELECT 1 FROM named n WHERE n.id = s.id)
      OR EXISTS (SELECT 1 FROM held h WHERE h.id = s.id AND NOT h.skipped)
      OR (EXISTS (SELECT 1 FROM rest r WHERE r.id = s.id) AND NOT EXISTS (SELECT 1 FROM held h WHERE h.id = s.id)))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = s.id AND b.business_group = s.bg AND b.company = s.co)
    AND NOT EXISTS (SELECT 1 FROM g JOIN public.onehr_ye_calib_bu_panel f ON f.tenant_id = app.current_tenant_id() AND f.id = g.panel
      WHERE g.cal = s.id AND g.bg = s.bg AND f.active = 1 AND f.tag = 'BGCFO')
  FROM s CROSS JOIN mine m CROSS JOIN leads l
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_seats_over(integer, integer[]) FROM PUBLIC;--> statement-breakpoint
-- Who may ask. The app role cannot insert: `app.onehr_ye_repin_ask` checks the event, the cycle, the people and the caller's seat. The
-- functions below run as their owner and name the tenant in every read.
-- Ask for a re-pin; returns how many people were queued. The tenant and the requester are the session's own. All or nothing: one person
-- outside the caller's seat refuses the whole ask, so a lock never goes through with some of its re-pins missing.
-- Which seat an event needs is the right its OneHR route asks for; the super admin may ask for any. `chair_lock` is the Executive Chairman's
-- there, and ai-hr can't tell who that is, so here it is the super admin's only.
CREATE FUNCTION app.onehr_ye_repin_ask(wanted_cycle integer, wanted_subjects integer[], wanted_event text, wanted_axes text[], wanted_config_cycle integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id();
  seat text; allowed text[]; super boolean; me integer; people integer[]; active_cycle integer; config integer; held integer;
BEGIN
  IF own IS NULL OR app.current_user_id() IS NULL THEN RAISE EXCEPTION 'yearend: a re-pin needs a signed-in user' USING ERRCODE = '42501'; END IF;
  seat := CASE wanted_event
    WHEN 'pm_super_override' THEN 'super' WHEN 'pm_super_override_clear' THEN 'super' WHEN 'pm_final_band' THEN 'super'
    WHEN 'pm_final_band_clear' THEN 'super' WHEN 'pot_final_band' THEN 'super' WHEN 'pm_group_reopen' THEN 'super' WHEN 'chair_lock' THEN 'super'
    WHEN 'calib_unlock_hod' THEN 'super' WHEN 'calib_unlock_buceo' THEN 'super' WHEN 'calib_unlock_bugrp' THEN 'super'
    WHEN 'calib_unlock_bgceo' THEN 'super' WHEN 'calib_unlock_group' THEN 'super'
    WHEN 'pm_calib_lock_hod' THEN 'hod' WHEN 'pot_calib_lock_hod' THEN 'hod'
    WHEN 'pm_calib_lock_buceo' THEN 'bu' WHEN 'pot_calib_lock_buceo' THEN 'bu' WHEN 'talent_box_lock_buceo' THEN 'bu'
    WHEN 'pm_calib_lock_bgceo' THEN 'bgceo' WHEN 'pot_calib_lock_bgceo' THEN 'bgceo' WHEN 'talent_box_lock_bgceo' THEN 'bgceo'
    WHEN 'talent_box_lock_bu' THEN 'bgceo' -- the BG CEO's lock of one unit
    WHEN 'pm_group_lock' THEN 'group' WHEN 'pm_calib_lock_group' THEN 'group' WHEN 'talent_box_lock_group' THEN 'group' END;
  IF seat IS NULL THEN RAISE EXCEPTION 'yearend: this event re-pins nothing' USING ERRCODE = '22023'; END IF;
  allowed := CASE WHEN wanted_event = 'pot_final_band' OR wanted_event LIKE 'pot\_calib\_lock\_%' THEN ARRAY['pot']
    WHEN wanted_event IN ('pm_super_override', 'pm_super_override_clear', 'pm_final_band')
      OR (wanted_event LIKE 'pm\_calib\_lock\_%' AND wanted_event <> 'pm_calib_lock_group') THEN ARRAY['pm']
    ELSE ARRAY['pm', 'pot'] END;
  IF wanted_axes IS NOT NULL AND (cardinality(wanted_axes) = 0 OR NOT wanted_axes <@ allowed) THEN
    RAISE EXCEPTION 'yearend: this event does not re-pin that axis' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(cardinality(wanted_subjects), 0) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'yearend: a re-pin takes 1 to 5000 people' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT i ORDER BY i) INTO people FROM unnest(wanted_subjects) AS i;
  IF (SELECT count(*) FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.id = ANY(people)) <> cardinality(people) THEN
    RAISE EXCEPTION 'yearend: no such person to re-pin' USING ERRCODE = '22023';
  END IF;
  super := app.onehr_ye_super();
  SELECT min(c.id) INTO active_cycle FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.is_active = 1;
  config := COALESCE(wanted_config_cycle, active_cycle);
  IF NOT EXISTS (SELECT 1 FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.id = wanted_cycle)
    OR (wanted_config_cycle IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.id = config)) THEN
    RAISE EXCEPTION 'yearend: no such cycle to re-pin' USING ERRCODE = '22023';
  END IF;
  IF NOT super THEN
    -- Outside an admin's page OneHR locks and works in the active cycle only.
    IF wanted_cycle IS DISTINCT FROM active_cycle OR config IS DISTINCT FROM active_cycle THEN
      RAISE EXCEPTION 'yearend: only the super admin re-pins another cycle' USING ERRCODE = '42501';
    END IF;
    me := app.onehr_ye_me();
    IF seat <> 'super' AND me IS NOT NULL THEN
      SELECT count(*) INTO held FROM app.onehr_ye_seats_over(me, people) o WHERE CASE seat
        WHEN 'hod' THEN o.hod WHEN 'bgceo' THEN o.bgceo
        -- A Group Chief locks everyone listed in their group, also someone whose results OneHR reads through another one.
        WHEN 'group' THEN EXISTS (SELECT 1 FROM public.onehr_ye_pm_group_member k JOIN public.onehr_ye_pm_group c ON c.tenant_id = k.tenant_id AND c.id = k.group_id
          WHERE k.tenant_id = own AND k.subject_id = o.subject_id AND c.calibrator_id = me)
        -- Units calibrated together in this cycle (`calib_join`) are locked as one, by the lead unit's CEO alone. The Talent Box lock stays one unit's.
        WHEN 'bu' THEN o.bu_calibrator
          -- A CEO locks their own box only (`in_box`).
          OR o.in_box AND CASE WHEN wanted_event = 'talent_box_lock_buceo' THEN o.bu_seat
            ELSE EXISTS (SELECT 1 FROM public.onehr_ye_person p
              LEFT JOIN public.onehr_ye_calib_unit_join j ON j.tenant_id = own AND j.cycle_id = wanted_cycle AND j.business_group = p.business_group AND j.company = p.company
              JOIN public.onehr_ye_buceo_seat b ON b.tenant_id = own AND b.user_id = me AND b.business_group = p.business_group AND b.company = COALESCE(j.lead, p.company)
              WHERE p.tenant_id = own AND p.id = o.subject_id) END
          -- A calibrator set to stay in their own group (`self_in`, not imported) is in the lock they make.
          OR (o.subject_id = me AND EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group g JOIN public.onehr_ye_person p ON p.tenant_id = g.tenant_id AND p.id = me
            WHERE g.tenant_id = own AND g.active = 1 AND g.calibrator_id = me AND g.business_group = p.business_group)) END;
    END IF;
    IF held IS DISTINCT FROM cardinality(people) THEN RAISE EXCEPTION 'yearend: not yours to re-pin' USING ERRCODE = '42501'; END IF;
  END IF;
  INSERT INTO public.onehr_ye_repin_queue (tenant_id, cycle_id, subject_id, event, axes, config_cycle_id, requested_by)
    SELECT own, wanted_cycle, i, wanted_event, wanted_axes, config, app.current_user_id() FROM unnest(people) AS i;
  RETURN cardinality(people);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_repin_ask(integer, integer[], text, text[], integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_repin_ask(integer, integer[], text, text[], integer) TO ai_hr_app;--> statement-breakpoint
-- ai_hr_ye_calc: what the re-pin reads, and the two things it writes. Everything it isn't granted here is refused. A migration cannot
-- create a login (the owner has no CREATEROLE) and must leave the same objects behind on every database, so these grants and policies wait
-- in a function: the installation DBA runs it with deploy/runner-control/yearend-calc-role.sql. Until then no login drains the queue.
-- Safe to run twice. It returns how many tables the login may read.
CREATE FUNCTION app.onehr_ye_calc_attach() RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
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
