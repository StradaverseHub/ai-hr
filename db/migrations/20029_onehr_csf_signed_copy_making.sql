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

-- A download with no stored copy: the name and day for its file; no row when this person may not open one.
CREATE FUNCTION app.onehr_csf_copy_asked(grp uuid, unit uuid, year integer) RETURNS TABLE (name text, signed_on text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  pu uuid := app.onehr_csf_plan_unit(grp, unit, year);
BEGIN
  IF NOT coalesce(app.onehr_csf_copy_may(grp, unit, year), false) THEN RETURN; END IF;
  RETURN QUERY SELECT n.legal_name::text, to_char((SELECT max(s.signed_at) FROM public.onehr_csf_sign s
      WHERE s.tenant_id = me AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL AND (unit IS NULL OR s.company_id IS NULL OR s.company_id IN (pu, unit))) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')
    FROM public.company n WHERE n.tenant_id = me AND n.id = coalesce(pu, grp);
END
$$;--> statement-breakpoint

-- Put on record once that document has been drawn; false when this person may not open it.
CREATE FUNCTION app.onehr_csf_copy_drawn(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce(app.onehr_csf_copy_may(grp, unit, year), false) THEN RETURN false; END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (app.current_tenant_id(), app.onehr_csf_signer(), 'csf_commit_pack', app.onehr_csf_sign_subject(grp, unit, year) || ' · drawn on demand');
  RETURN true;
END
$$;--> statement-breakpoint

-- The copies still owed: due, with none stored for that signer since the newest signature it carries. They follow a signature, so only a signer of
-- this group and year, or the super admin, is told of them: every one, for whoever signs last makes the copies of those who signed before.
CREATE FUNCTION app.onehr_csf_copies_missing(grp uuid, year integer) RETURNS TABLE (company_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.company_id, d.role FROM app.onehr_csf_copies_due(grp, year) d
  WHERE app.onehr_csf_flag('onehr_csf') AND (app.onehr_ye_super() OR EXISTS (SELECT 1 FROM public.onehr_csf_sign s
      WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL AND s.person_id = app.onehr_csf_signer()))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_signed_copy c
    WHERE c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.fy = year AND c.company_id IS NOT DISTINCT FROM d.company_id
      AND c.recipient_id = d.recipient_id AND c.role = d.role AND c.active
      AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_sign s WHERE s.tenant_id = c.tenant_id AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL AND s.signed_at > c.made_at
        AND (d.company_id IS NULL OR s.company_id IS NULL OR s.company_id = d.company_id
          OR s.company_id = app.onehr_csf_plan_unit(grp, d.company_id, year))))
$$;--> statement-breakpoint

-- Storing a signed copy: 19830's rule, for a copy still owed and nothing else, so a good one is never replaced by a second call.
CREATE OR REPLACE FUNCTION app.onehr_csf_copy_put(grp uuid, unit uuid, year integer, as_role text, began timestamptz, data bytea) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  due record;
  before integer;
  made integer;
BEGIN
  -- one at a time with agreeing, signing and the Reset of this group and year
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', me, grp, year), 0));
  -- who may make one is asked there
  SELECT d.* INTO due FROM app.onehr_csf_copies_missing(grp, year) m JOIN app.onehr_csf_copies_due(grp, year) d ON d.role = m.role AND d.company_id IS NOT DISTINCT FROM m.company_id
    WHERE m.role = as_role AND m.company_id IS NOT DISTINCT FROM unit;
  IF NOT FOUND THEN RAISE EXCEPTION 'No signed copy is owed here, or it is not yours to make.' USING ERRCODE = '42501'; END IF;
  IF began IS NULL OR began > clock_timestamp() THEN RAISE EXCEPTION 'A signed copy needs the time its drawing began.' USING ERRCODE = '42501'; END IF;
  IF data IS NULL OR substring(data FROM 1 FOR 5) <> '%PDF-'::bytea THEN RAISE EXCEPTION 'A signed copy must be a PDF file.' USING ERRCODE = '42501'; END IF;
  -- their latest, in use or retired by a Reset
  before := (SELECT max(c.id) FROM public.onehr_csf_signed_copy c WHERE c.tenant_id = me AND c.group_id = grp AND c.company_id IS NOT DISTINCT FROM unit AND c.fy = year
    AND c.recipient_id = due.recipient_id AND c.role = as_role);
  UPDATE public.onehr_csf_signed_copy c SET active = false WHERE c.tenant_id = me AND c.id = before AND c.active;
  INSERT INTO public.onehr_csf_signed_copy (tenant_id, group_id, company_id, fy, plan_version, recipient_id, role, size, sha256, content, made_at, replaces_id)
    VALUES (me, grp, unit, year, due.plan_version, due.recipient_id, as_role, octet_length(data), encode(sha256(data), 'hex'), data, began, before) RETURNING id INTO made;
  RETURN made;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app.onehr_csf_copy_may(uuid, uuid, integer), app.onehr_csf_copy_asked(uuid, uuid, integer), app.onehr_csf_copy_drawn(uuid, uuid, integer), app.onehr_csf_copies_missing(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_copy_asked(uuid, uuid, integer), app.onehr_csf_copy_drawn(uuid, uuid, integer), app.onehr_csf_copies_missing(uuid, integer),
  app.onehr_csf_copy_put(uuid, uuid, integer, text, timestamptz, bytea) TO ai_hr_app;
