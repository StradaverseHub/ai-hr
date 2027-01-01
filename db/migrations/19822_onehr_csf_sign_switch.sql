-- Who can sign, as OneHR's tier_hold and the signing page have it. The refusal as 19812 left it; only the switch's test differs. Function only.
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_refusal(grp uuid, unit uuid, year integer, as_role text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me integer := app.onehr_csf_signer();
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  win record;
  plan record;
  pu uuid := app.onehr_csf_plan_unit(grp, unit, year);
  orphans integer;
  own text;
BEGIN
  IF me IS NULL THEN RETURN 'Only the person in the seat agrees or signs, in their own session.'; END IF;
  IF as_role = 'bu' THEN
    IF NOT me = ANY (app.onehr_csf_seated('bu_ceo', unit)) THEN RETURN 'You do not hold the BU CEO seat of this unit.'; END IF;
    IF (CASE WHEN pu IS NULL THEN NOT app.onehr_csf_bu_step(grp, unit, year) ELSE NOT unit = ANY (app.onehr_csf_bu_signers(grp, pu, year)) END) THEN RETURN 'This unit has no BU CEO step: the BG CEO signs for it, for the group.'; END IF;
  ELSIF as_role = 'bm' THEN
    SELECT m.branch INTO own FROM public.onehr_csf_branch_unit b JOIN public.onehr_csf_branch_manager m ON m.tenant_id = b.tenant_id AND m.company_id = b.company_id
      WHERE b.tenant_id = app.current_tenant_id() AND b.company_id = unit AND m.person_id = me;
    IF own IS NULL OR pu IS DISTINCT FROM unit OR app.onehr_csf_is_admin(me) OR me = ANY (app.onehr_csf_seated('bu_ceo', unit)) THEN
      RETURN 'You do not hold the BU CEO seat of this unit.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_role_person r WHERE r.tenant_id = app.current_tenant_id() AND r.role = 'owner' AND r.person_id = me) THEN RETURN 'You don''t hold this CSF role.'; END IF;
  ELSIF as_role = 'gceo' AND NOT me = ANY (app.onehr_csf_seated('bg_ceo', grp)) OR as_role = 'ec' AND me IS DISTINCT FROM app.onehr_csf_approver() THEN
    RETURN 'You are not the BG CEO of this group or the Group approver.';
  END IF;
  -- the seat gives the CSF role while the switch is on; a branch's manager holds the Owner role instead
  IF NOT (app.onehr_csf_flag('onehr_csf') AND (as_role = 'bm' OR app.onehr_csf_flag('onehr_csf_seats'))) THEN RETURN 'You don''t hold this CSF role.'; END IF;
  IF NOT app.onehr_csf_is_admin(me) AND app.onehr_leader_switch_off(CASE as_role WHEN 'bu' THEN 'csf.commit_bu' WHEN 'gceo' THEN 'csf.commit_bg' WHEN 'bm' THEN 'csf.commit_bm' ELSE 'ec.commit_sign' END) THEN
    RETURN 'This is switched off for your role in OneHR.';
  END IF;
  SELECT w.opens_on, w.closes_on INTO win FROM public.onehr_csf_sign_window w WHERE w.tenant_id = app.current_tenant_id() AND w.fy = year;
  IF NOT FOUND THEN RETURN 'The signing window has not been set yet.'; END IF;
  IF today < win.opens_on THEN RETURN format('The signing window opens on %s. Agreeing and signing are not taken before then.', win.opens_on); END IF;
  IF today > win.closes_on THEN RETURN format('The signing window closed on %s. Agreeing and signing are closed now.', win.closes_on); END IF;
  -- as in OneHR (tier_hold), an admin who holds the seat signs before the role is let sign; the seat is checked above
  IF NOT app.onehr_csf_is_admin(me) AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_sign_open o WHERE o.tenant_id = app.current_tenant_id() AND o.fy = year AND o.role = as_role AND o.open) THEN
    RETURN 'Signing opens for you later.';
  END IF;
  IF as_role IN ('bu', 'bm') THEN
    SELECT p.status INTO plan FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = pu;
    IF NOT FOUND THEN RETURN format('This unit has no CSF plan for FY%s.', year); END IF;
    IF plan.status = 'frozen' THEN RETURN 'This unit''s plan is already frozen (signed off the earlier way); it cannot take a commitment signature.'; END IF;
  END IF;
  IF as_role = 'bm' AND EXISTS (SELECT 1 FROM public.onehr_csf_branch_commit c WHERE c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.company_id = unit
    AND c.fy = year AND c.branch = own AND c.cleared_at IS NULL AND c.signature_id IS NOT NULL) THEN RETURN 'A signature is final.'; END IF;
  IF app.onehr_csf_signed(grp, unit, year, as_role) THEN RETURN 'A signature is final.'; END IF;
  IF as_role = 'gceo' AND app.onehr_csf_bg_skipped(grp, year) THEN RETURN 'Every plan of the group is already final, so there is nothing left to sign.'; END IF;
  IF as_role = 'ec' AND cardinality(app.onehr_csf_seated('bg_ceo', grp)) = 0 AND NOT app.onehr_csf_signed_group(grp, year, 'gceo') THEN
    SELECT count(*) INTO orphans FROM app.onehr_csf_group_plans(grp, year) p WHERE p.status <> 'frozen' AND NOT app.onehr_csf_bu_step(grp, p.company_id, year);
    IF orphans > 0 THEN RETURN format('Seat a BG CEO first: %s unit(s) of this group have no BU CEO and no BG CEO to sign for them.', orphans); END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year)) THEN RETURN 'There is no CSF plan to agree to yet.'; END IF;
  RETURN NULL;
END
$$;
