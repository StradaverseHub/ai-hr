-- OneHR CSF port: signed copies are made after a signature and drawn on demand when none is stored.
-- Who may open one stays in one place (onehr_csf_copy_may), taken from 19830 word for word; a stored copy and a drawn one ask the same rule.

CREATE FUNCTION app.onehr_csf_copy_may(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS MATERIALIZED (SELECT app.onehr_csf_signer() AS id),
  signed AS MATERIALIZED (SELECT s.company_id FROM public.onehr_csf_sign s JOIN me ON s.person_id = me.id
    WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL)
  SELECT EXISTS (SELECT 1 FROM me WHERE app.onehr_csf_flag('onehr_csf') AND CASE WHEN unit IS NULL THEN EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year)) ELSE app.onehr_csf_plan_unit(grp, unit, year) IS NOT NULL END
    AND (app.onehr_ye_super()
      OR (app.onehr_csf_flag('onehr_csf_seats') AND (coalesce(me.id = app.onehr_csf_approver(), false) OR me.id = ANY (app.onehr_csf_seated('bg_ceo', grp))
            OR unit IS NOT NULL AND (me.id = ANY (app.onehr_csf_seated('bu_ceo', unit))
              OR EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.plan_company_id = unit
                AND app.onehr_csf_plan_unit(grp, s.member_company_id, year) = unit AND me.id = ANY (app.onehr_csf_seated('bu_ceo', s.member_company_id)))))
          OR EXISTS (SELECT 1 FROM public.onehr_csf_branch_unit b JOIN public.onehr_csf_branch_manager g ON g.tenant_id = b.tenant_id AND g.company_id = b.company_id AND g.person_id = me.id
            WHERE b.tenant_id = app.current_tenant_id() AND b.company_id = unit) AND NOT app.onehr_csf_is_admin(me.id))
        -- the BG CEO's and the approver's are the group's; a BU CEO's is the unit's or one of its co-signers'
        AND EXISTS (SELECT 1 FROM signed WHERE signed.company_id IS NULL OR signed.company_id = unit
          OR signed.company_id IN (SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.plan_company_id = unit))))
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.onehr_csf_copy_for(grp uuid, unit uuid, year integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT max(c.id) FROM public.onehr_csf_signed_copy c
  WHERE app.onehr_csf_copy_may(grp, unit, year) AND c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.company_id IS NOT DISTINCT FROM unit AND c.fy = year AND c.active
    AND c.recipient_id = app.onehr_csf_signer()
$$;--> statement-breakpoint

-- A download with no stored copy: the name and day for its file, on record; no row when this person may not open one.
CREATE FUNCTION app.onehr_csf_copy_asked(grp uuid, unit uuid, year integer) RETURNS TABLE (name text, signed_on text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  pu uuid := app.onehr_csf_plan_unit(grp, unit, year);
BEGIN
  IF NOT coalesce(app.onehr_csf_copy_may(grp, unit, year), false) THEN RETURN; END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, app.onehr_csf_signer(), 'csf_commit_pack', app.onehr_csf_sign_subject(grp, unit, year) || ' · drawn on demand');
  RETURN QUERY SELECT n.legal_name::text, to_char((SELECT max(s.signed_at) FROM public.onehr_csf_sign s
      WHERE s.tenant_id = me AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL AND (unit IS NULL OR s.company_id IS NULL OR s.company_id IN (pu, unit))) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')
    FROM public.company n WHERE n.tenant_id = me AND n.id = coalesce(pu, grp);
END
$$;--> statement-breakpoint

-- The copies still owed: due, with none stored for that signer since the newest signature it carries.
CREATE FUNCTION app.onehr_csf_copies_missing(grp uuid, year integer) RETURNS TABLE (company_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.company_id, d.role FROM app.onehr_csf_copies_due(grp, year) d
  WHERE app.onehr_csf_flag('onehr_csf') AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_signed_copy c
    WHERE c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.fy = year AND c.company_id IS NOT DISTINCT FROM d.company_id
      AND c.recipient_id = d.recipient_id AND c.role = d.role AND c.active
      AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_sign s WHERE s.tenant_id = c.tenant_id AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL AND s.signed_at > c.made_at
        AND (d.company_id IS NULL OR s.company_id IS NULL OR s.company_id = d.company_id
          OR s.company_id = app.onehr_csf_plan_unit(grp, d.company_id, year))))
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app.onehr_csf_copy_may(uuid, uuid, integer), app.onehr_csf_copy_asked(uuid, uuid, integer), app.onehr_csf_copies_missing(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_copy_asked(uuid, uuid, integer), app.onehr_csf_copies_missing(uuid, integer),
  app.onehr_csf_copy_put(uuid, uuid, integer, text, timestamptz, bytea) TO ai_hr_app;
