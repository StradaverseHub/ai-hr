-- Performance Year-End: what a leader who is not an admin may read. One rule for every seat: line manager, HOD, BU CEO, calibrator,
-- BG CEO and Group Chief read the rows of the people their seat covers, and the set-up of those people's units. Nothing else.
-- The seats are `app.onehr_ye_seats_over`'s (12030), so a seat is worked out in one place.
-- No table that holds a band, a score or a remark gets a rule here: moves (`calib_adjustment`), pins, records, 360 answers, competency
-- scores and past talent stay with admins and the calculation login, and a screen shows a band only through `releasedBands`.
-- A leader is never one of their own people: the only row about themselves is their person row.
-- Every rule is for the app login only (TO ai_hr_app), so the calculation login needs no right on these functions.
-- The people the signed-in leader's seat covers, never the leader. 'any' = every seat; 'review' = every seat but the line manager's;
-- 'bgceo' and 'chief' = that seat alone. Nobody for an admin (they have their own rule), a leaver or an account with no Year-End record.
CREATE FUNCTION app.onehr_ye_reach(wanted_seat text) RETURNS integer[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH who AS (SELECT app.onehr_ye_me() AS me),
  near AS ( -- everyone a seat could touch, so the seat rule runs on these and not on the whole tenant
    SELECT p.id FROM who w JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id <> w.me AND p.role <> 'admin'
    WHERE p.manager_id = w.me OR p.hod_id = w.me
      OR p.business_group = (SELECT NULLIF(btrim(m.bgceo_bg), '') FROM public.onehr_ye_person m WHERE m.tenant_id = app.current_tenant_id() AND m.id = w.me)
      OR p.business_group IN (SELECT b.business_group FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = w.me)
      OR p.business_group IN (SELECT g.business_group FROM public.onehr_ye_calib_bu_group g WHERE g.tenant_id = app.current_tenant_id() AND g.active = 1 AND g.calibrator_id = w.me)
      OR p.id IN (SELECT k.subject_id FROM public.onehr_ye_pm_group_member k JOIN public.onehr_ye_pm_group c ON c.tenant_id = k.tenant_id AND c.id = k.group_id
        WHERE k.tenant_id = app.current_tenant_id() AND c.calibrator_id = w.me)
  ), seat AS (
    SELECT o.subject_id, o.manager, o.hod, o.bgceo, o.pm_group AS chief,
      -- Someone calibrated in another unit than HR's is not read through a unit seat (`moved_unit`).
      NOT o.moved_unit AND (o.bu_calibrator OR (o.in_box AND (o.bu_seat OR EXISTS ( -- units calibrated together: the lead unit's CEO
        SELECT 1 FROM public.onehr_ye_person p
          JOIN public.onehr_ye_calib_unit_join j ON j.tenant_id = p.tenant_id AND j.business_group = p.business_group AND j.company = p.company
          JOIN public.onehr_ye_cycle c ON c.tenant_id = j.tenant_id AND c.id = j.cycle_id AND c.is_active = 1
          JOIN public.onehr_ye_buceo_seat b ON b.tenant_id = j.tenant_id AND b.business_group = j.business_group AND b.company = j.lead
        WHERE p.tenant_id = app.current_tenant_id() AND p.id = o.subject_id AND b.user_id = (SELECT w.me FROM who w))))) AS unit
    FROM app.onehr_ye_seats_over((SELECT w.me FROM who w), ARRAY(SELECT n.id FROM near n)) o
  )
  SELECT COALESCE(array_agg(s.subject_id ORDER BY s.subject_id), '{}') FROM seat s
  WHERE CASE wanted_seat WHEN 'any' THEN s.manager OR s.hod OR s.unit OR s.bgceo OR s.chief
    WHEN 'review' THEN s.hod OR s.unit OR s.bgceo OR s.chief
    WHEN 'bgceo' THEN s.bgceo WHEN 'chief' THEN s.chief ELSE false END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_reach(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_reach(text) TO ai_hr_app;--> statement-breakpoint
-- The units of the people a reviewing seat covers, as business group and unit together: two groups may use one unit name.
CREATE FUNCTION app.onehr_ye_reach_units() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(array_agg(DISTINCT p.business_group || chr(31) || p.company), '{}') FROM public.onehr_ye_person p
  WHERE p.tenant_id = app.current_tenant_id() AND p.id = ANY(app.onehr_ye_reach('review'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_reach_units() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_reach_units() TO ai_hr_app;--> statement-breakpoint
-- The calibration groups a leader calibrates or that hold part of a unit they review.
CREATE FUNCTION app.onehr_ye_reach_groups() RETURNS integer[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH u AS (SELECT unnest(app.onehr_ye_reach_units()) AS unit)
  SELECT COALESCE(array_agg(g.id ORDER BY g.id), '{}') FROM public.onehr_ye_calib_bu_group g
  WHERE g.tenant_id = app.current_tenant_id() AND (g.calibrator_id = app.onehr_ye_me()
    OR g.business_group || chr(31) || g.company IN (SELECT u.unit FROM u)
    OR EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group_unit n WHERE n.tenant_id = g.tenant_id AND n.group_id = g.id
      AND n.business_group || chr(31) || n.company IN (SELECT u.unit FROM u))
    OR EXISTS (SELECT 1 FROM public.onehr_ye_calib_bu_group_left n WHERE n.tenant_id = g.tenant_id AND n.group_id = g.id
      AND n.business_group || chr(31) || n.company IN (SELECT u.unit FROM u)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_reach_groups() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_reach_groups() TO ai_hr_app;--> statement-breakpoint
-- Who was added on confirmation, and their starting potential (12710), by the same rule: an admin reads everyone, a leader the
-- people their seat covers, and a person that they were added, with the potential once theirs is released.
CREATE OR REPLACE FUNCTION app.onehr_ye_newly_confirmed(p_cycle integer) RETURNS TABLE (subject_id integer, conf_potential text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH who AS MATERIALIZED (SELECT app.onehr_ye_me() AS me, app.onehr_ye_super() OR app.onehr_admin(NULL::uuid) AS admin, app.onehr_ye_reach('any') AS people)
  SELECT c.subject_id, CASE WHEN w.admin OR c.subject_id = ANY(w.people) OR EXISTS (SELECT 1 FROM public.onehr_ye_result_release r
      WHERE r.tenant_id = c.tenant_id AND r.cycle_id = c.cycle_id AND r.subject_id = c.subject_id AND r.kind = 'pot') THEN c.conf_potential END
  FROM who w JOIN public.onehr_ye_cycle_participant c ON w.admin OR c.subject_id = ANY(w.people) OR c.subject_id = w.me
  WHERE c.tenant_id = (SELECT app.current_tenant_id()) AND c.cycle_id = p_cycle
    AND c.mode = 'add' AND c.via IN ('confirmation', 'confirmation_kept')
$$;--> statement-breakpoint
-- The caller's own Year-End person id, for their own person row.
GRANT EXECUTE ON FUNCTION app.onehr_ye_me() TO ai_hr_app;--> statement-breakpoint
-- ── The person rows: the people covered, and the leader's own. ──
CREATE POLICY onehr_ye_person_leader ON public.onehr_ye_person FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]) OR id = (SELECT app.onehr_ye_me())));--> statement-breakpoint
-- ── Rows about one person, no band in any of them. ──
CREATE POLICY onehr_ye_cycle_participant_leader ON public.onehr_ye_cycle_participant FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND subject_id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_offline_result_leader ON public.onehr_ye_offline_result FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND subject_id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_kpi_target_leader ON public.onehr_ye_kpi_target FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND subject_id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_pm_group_member_leader ON public.onehr_ye_pm_group_member FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND subject_id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_result_release_leader ON public.onehr_ye_result_release FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND subject_id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_talent_release_leader ON public.onehr_ye_talent_release FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND subject_id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_calib_bu_group_person_leader ON public.onehr_ye_calib_bu_group_person FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND user_id = ANY((SELECT app.onehr_ye_reach('review'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_calib_bu_group_out_leader ON public.onehr_ye_calib_bu_group_out FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND user_id = ANY((SELECT app.onehr_ye_reach('review'))::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_group_lock_leader ON public.onehr_ye_group_lock FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND subject_id = ANY((SELECT app.onehr_ye_reach('chief'))::integer[]));--> statement-breakpoint
-- ── The set-up of the units and groups a reviewing seat covers. ──
CREATE POLICY onehr_ye_buceo_seat_leader ON public.onehr_ye_buceo_seat FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (user_id = (SELECT app.onehr_ye_me()) OR business_group || chr(31) || company = ANY((SELECT app.onehr_ye_reach_units())::text[])));--> statement-breakpoint
CREATE POLICY onehr_ye_pm_group_leader ON public.onehr_ye_pm_group FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (calibrator_id = (SELECT app.onehr_ye_me()) OR id IN (SELECT k.group_id FROM public.onehr_ye_pm_group_member k
    WHERE k.subject_id = ANY((SELECT app.onehr_ye_reach('any'))::integer[]))));--> statement-breakpoint
CREATE POLICY onehr_ye_calib_bu_group_leader ON public.onehr_ye_calib_bu_group FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND id = ANY((SELECT app.onehr_ye_reach_groups())::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_calib_bu_group_unit_leader ON public.onehr_ye_calib_bu_group_unit FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND group_id = ANY((SELECT app.onehr_ye_reach_groups())::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_calib_bu_group_left_leader ON public.onehr_ye_calib_bu_group_left FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND group_id = ANY((SELECT app.onehr_ye_reach_groups())::integer[]));--> statement-breakpoint
CREATE POLICY onehr_ye_calib_bu_panel_leader ON public.onehr_ye_calib_bu_panel FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND business_group || chr(31) || company = ANY((SELECT app.onehr_ye_reach_units())::text[]));--> statement-breakpoint
CREATE POLICY onehr_ye_calib_unit_join_leader ON public.onehr_ye_calib_unit_join FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND business_group || chr(31) || company = ANY((SELECT app.onehr_ye_reach_units())::text[]));--> statement-breakpoint
CREATE POLICY onehr_ye_bu_lock_leader ON public.onehr_ye_bu_lock FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND business_group || chr(31) || company = ANY((SELECT app.onehr_ye_reach_units())::text[]));--> statement-breakpoint
CREATE POLICY onehr_ye_pbt_achievement_leader ON public.onehr_ye_pbt_achievement FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND business_group || chr(31) || company = ANY((SELECT app.onehr_ye_reach_units())::text[]));--> statement-breakpoint
CREATE POLICY onehr_ye_cycle_exclusion_leader ON public.onehr_ye_cycle_exclusion FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND business_group || chr(31) || company = ANY((SELECT app.onehr_ye_reach_units())::text[]));--> statement-breakpoint
-- Whether a step is locked, never what was moved. A unit's lock is its business group AND its name; '' is a row made
-- before the split.
CREATE POLICY onehr_ye_calib_session_leader ON public.onehr_ye_calib_session FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND CASE tier
    WHEN 'hod' THEN scope_key = (SELECT app.onehr_ye_me())::text OR scope_key IN (SELECT p.hod_id::text FROM public.onehr_ye_person p WHERE p.id = ANY((SELECT app.onehr_ye_reach('review'))::integer[]))
    WHEN 'buceo' THEN EXISTS (SELECT 1 FROM unnest(app.onehr_ye_reach_units()) AS u WHERE split_part(u, chr(31), 2) = scope_key
        AND business_group IN ('', split_part(u, chr(31), 1)))
      OR scope_key IN (SELECT 'grp:' || g FROM unnest(app.onehr_ye_reach_groups()) AS g)
    WHEN 'bgceo' THEN scope_key IN (SELECT split_part(u, chr(31), 1) FROM unnest(app.onehr_ye_reach_units()) AS u)
    WHEN 'group' THEN scope_key IN (SELECT c.id::text FROM public.onehr_ye_pm_group c WHERE c.calibrator_id = (SELECT app.onehr_ye_me()))
    ELSE false END);--> statement-breakpoint
-- ── Plain set-up with no person in it, for anyone who holds a seat over somebody. ──
CREATE POLICY onehr_ye_cycle_leader ON public.onehr_ye_cycle FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT cardinality(app.onehr_ye_reach('any'))) > 0);--> statement-breakpoint
CREATE POLICY onehr_ye_cycle_module_leader ON public.onehr_ye_cycle_module FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT cardinality(app.onehr_ye_reach('any'))) > 0);--> statement-breakpoint
CREATE POLICY onehr_ye_app_setting_leader ON public.onehr_ye_app_setting FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT cardinality(app.onehr_ye_reach('any'))) > 0);--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_leader ON public.onehr_ye_user_role FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT cardinality(app.onehr_ye_reach('any'))) > 0);--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_module_leader ON public.onehr_ye_user_role_module FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT cardinality(app.onehr_ye_reach('any'))) > 0);
