-- OneHR CSF port: the super admin's writers for a branch's manager and a plan's co-signers. Source: OneHR, source_module_admin (branch manager add, move, remove)
-- and source_module_commit (cosigner_add). The app has no other way to write these two tables; every change is in the activity log, by Employee ID.
CREATE FUNCTION app.onehr_csf_role_audit(act text, said text, target integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail, target_user_id)
  VALUES (app.current_tenant_id(), app.onehr_ye_me(), act, said || CASE WHEN app.onehr_ye_me() IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END, target)
$$;--> statement-breakpoint
-- op is add, move or remove. True when something changed.
CREATE FUNCTION app.onehr_csf_branch_manager_set(op text, branch_code text, person integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  unit uuid;
  grp uuid;
  who record;
  had record;
  other record;
  named text;
  was text;
  y integer;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin names or removes a branch manager.' USING ERRCODE = '42501'; END IF;
  IF app.onehr_csf_flag('onehr_csf') IS NOT TRUE THEN RAISE EXCEPTION 'The CSF Scorecard is switched off here.' USING ERRCODE = '42501'; END IF;
  IF op IS NULL OR op NOT IN ('add', 'move', 'remove') THEN RAISE EXCEPTION 'Add or remove?' USING ERRCODE = '22023'; END IF;
  SELECT p.id, p.employee_id, p.left_at INTO who FROM public.onehr_ye_person p WHERE p.tenant_id = t AND p.id = person;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person isn''t in OneHR.' USING ERRCODE = '22023'; END IF;
  SELECT b.company_id, coalesce(c.parent_company_id, c.id) INTO unit, grp FROM public.onehr_csf_branch_unit b JOIN public.company c ON c.tenant_id = b.tenant_id AND c.id = b.company_id WHERE b.tenant_id = t;
  -- one change at a time, and none while an agree or a signature of the unit is being taken
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_branch:%s', t), 0));
  FOR y IN SELECT DISTINCT p.fy FROM public.onehr_csf_plan p WHERE p.tenant_id = t AND p.company_id = unit ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', t, grp, y), 0));
  END LOOP;
  SELECT m.branch, m.company_id INTO had FROM public.onehr_csf_branch_manager m WHERE m.tenant_id = t AND m.person_id = who.id;
  SELECT b.name INTO was FROM public.onehr_csf_branch b WHERE b.tenant_id = t AND b.code = had.branch;
  IF op = 'remove' THEN
    IF had.branch IS NULL THEN RETURN false; END IF;
    DELETE FROM public.onehr_csf_branch_manager m WHERE m.tenant_id = t AND m.person_id = who.id;
    PERFORM app.onehr_csf_role_audit('csf_role_remove', format('%s: no longer Branch manager of %s', who.employee_id, coalesce(was, had.branch)), who.id);
  ELSE
    SELECT b.name INTO named FROM public.onehr_csf_branch b WHERE b.tenant_id = t AND b.code = branch_code;
    IF named IS NULL OR unit IS NULL THEN RAISE EXCEPTION 'Pick the branch from the list.' USING ERRCODE = '22023'; END IF;
    IF app.onehr_csf_is_admin(who.id) THEN RAISE EXCEPTION '% is an admin account: admins see CSF through their admin role, not a CSF role.', who.employee_id USING ERRCODE = '22023'; END IF;
    IF who.left_at IS NOT NULL THEN RAISE EXCEPTION '% has left.', who.employee_id USING ERRCODE = '22023'; END IF;
    IF op = 'move' AND had.branch IS NULL THEN RAISE EXCEPTION '% isn''t a branch manager.', who.employee_id USING ERRCODE = '22023'; END IF;
    IF had.branch = branch_code THEN RETURN false; END IF;
    IF op = 'add' AND had.branch IS NOT NULL THEN RAISE EXCEPTION '% already manages %. Remove that first.', who.employee_id, coalesce(was, had.branch) USING ERRCODE = '22023'; END IF;
    IF op = 'move' AND EXISTS (SELECT 1 FROM public.onehr_csf_branch_commit c WHERE c.tenant_id = t AND c.company_id = had.company_id AND c.branch = had.branch AND c.person_id = who.id AND c.cleared_at IS NULL) THEN
      RAISE EXCEPTION '% has already signed for %, so their branch can''t change.', who.employee_id, coalesce(was, had.branch) USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = t AND p.company_id = unit) THEN RAISE EXCEPTION 'The unit has no CSF plan or people here yet.' USING ERRCODE = '22023'; END IF;
    IF who.id = ANY (app.onehr_csf_seated('bu_ceo', unit)) OR EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s
      WHERE s.tenant_id = t AND s.plan_company_id = unit AND who.id = ANY (app.onehr_csf_seated('bu_ceo', s.member_company_id))) THEN
      RAISE EXCEPTION '% holds this unit''s BU CEO seat, which signs as the BU CEO, not as a branch manager.', who.employee_id USING ERRCODE = '22023';
    END IF;
    SELECT p.employee_id, p.left_at INTO other FROM public.onehr_csf_branch_manager m JOIN public.onehr_ye_person p ON p.tenant_id = m.tenant_id AND p.id = m.person_id
      WHERE m.tenant_id = t AND m.company_id = unit AND m.branch = branch_code;
    IF FOUND AND other.left_at IS NULL THEN RAISE EXCEPTION '% already has a branch manager. Remove them first.', named USING ERRCODE = '22023'; END IF;
    -- a leaver's row makes way, and so does the person's own on a move
    DELETE FROM public.onehr_csf_branch_manager m WHERE m.tenant_id = t AND (m.company_id = unit AND m.branch = branch_code OR m.person_id = who.id);
    INSERT INTO public.onehr_csf_branch_manager (tenant_id, company_id, branch, person_id, added_by) VALUES (t, unit, branch_code, who.id, app.current_user_id());
    PERFORM app.onehr_csf_role_audit('csf_role_add', format('%s: named Branch manager of %s', who.employee_id, named)
      || CASE WHEN had.branch IS NULL THEN '' ELSE ', was ' || coalesce(was, had.branch) END, who.id);
    INSERT INTO public.onehr_csf_role_person (tenant_id, role, person_id, added_by) VALUES (t, 'owner', who.id, app.current_user_id()) ON CONFLICT DO NOTHING;
    IF FOUND THEN PERFORM app.onehr_csf_role_audit('csf_role_add', format('%s: CSF role Owner given (naming them Branch manager)', who.employee_id), who.id); END IF;
  END IF;
  -- a branch left with no signer may have been the last thing a plan waited for
  FOR y IN SELECT DISTINCT p.fy FROM public.onehr_csf_plan p WHERE p.tenant_id = t AND p.company_id = unit ORDER BY 1 LOOP
    PERFORM app.onehr_csf_settle(grp, y, app.onehr_ye_me());
  END LOOP;
  RETURN true;
END
$$;--> statement-breakpoint
-- Names a company as a co-signer of a unit's plan. Returns its place in the order.
CREATE FUNCTION app.onehr_csf_cosigner_add(plan_unit uuid, member uuid, year integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  a record;
  b record;
  held record;
  place integer;
BEGIN
  IF app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin names a co-signer.' USING ERRCODE = '42501'; END IF;
  IF app.onehr_csf_flag('onehr_csf') IS NOT TRUE THEN RAISE EXCEPTION 'The CSF Scorecard is switched off here.' USING ERRCODE = '42501'; END IF;
  SELECT c.legal_name, coalesce(c.parent_company_id, c.id) AS grp INTO a FROM public.company c WHERE c.tenant_id = t AND c.id = plan_unit;
  SELECT c.legal_name, coalesce(c.parent_company_id, c.id) AS grp INTO b FROM public.company c WHERE c.tenant_id = t AND c.id = member;
  IF a.grp IS NULL OR b.grp IS NULL OR year IS NULL OR a.grp <> b.grp THEN RAISE EXCEPTION 'Name the business group, the plan unit and the member company.' USING ERRCODE = '22023'; END IF;
  IF plan_unit = member THEN RAISE EXCEPTION '% is the plan unit itself: its own BU CEO makes no step, so it cannot also be a co-signer of its plan.', b.legal_name USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_branch:%s', t), 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', t, a.grp, year), 0));
  IF NOT EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(a.grp, year) p WHERE p.company_id = plan_unit) THEN RAISE EXCEPTION '% has no FY% plan to co-sign.', a.legal_name, year USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(a.grp, year) p WHERE p.company_id = member) THEN
    RAISE EXCEPTION '% has its own FY% plan, so it signs that plan and cannot co-sign %''s. Remove or merge its own plan first.', b.legal_name, year, a.legal_name USING ERRCODE = '22023';
  END IF;
  SELECT s.plan_company_id, s.sort, c.legal_name INTO held FROM public.onehr_csf_cosigner s JOIN public.company c ON c.tenant_id = s.tenant_id AND c.id = s.plan_company_id
    WHERE s.tenant_id = t AND s.member_company_id = member;
  IF held.plan_company_id = plan_unit THEN RETURN held.sort; END IF;
  IF held.plan_company_id IS NOT NULL THEN RAISE EXCEPTION '% already co-signs %''s plan, so it cannot co-sign %''s.', b.legal_name, held.legal_name, a.legal_name USING ERRCODE = '22023'; END IF;
  SELECT coalesce(max(s.sort), -1) + 1 INTO place FROM public.onehr_csf_cosigner s WHERE s.tenant_id = t AND s.plan_company_id = plan_unit;
  INSERT INTO public.onehr_csf_cosigner (tenant_id, group_id, plan_company_id, member_company_id, sort, added_by) VALUES (t, a.grp, plan_unit, member, place, app.current_user_id());
  PERFORM app.onehr_csf_role_audit('csf_cosigner_add', format('%s · co-signer added: %s', app.onehr_csf_sign_subject(a.grp, plan_unit, year), b.legal_name), NULL);
  RETURN place;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_role_audit(text, text, integer), app.onehr_csf_branch_manager_set(text, text, integer), app.onehr_csf_cosigner_add(uuid, uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_branch_manager_set(text, text, integer), app.onehr_csf_cosigner_add(uuid, uuid, integer) TO ai_hr_app;
