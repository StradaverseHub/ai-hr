-- An earlier holder's agree is cleared when the next holder agrees. They may have signed it, so the reason says only that the seat changed hands.
-- Otherwise as 19812.
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  why text;
  seat text;
  -- a BG CEO's or approver's row for one unit is a signature given again: their agree and their right to sign are the group's
  again boolean := TG_TABLE_NAME = 'onehr_csf_sign' AND NEW.role <> 'bu' AND NEW.company_id IS NOT NULL;
  scope uuid := CASE WHEN NOT again THEN NEW.company_id END;
BEGIN
  IF NEW.company_id IS NOT NULL THEN
    SELECT coalesce(c.parent_company_id, c.id) INTO NEW.group_id FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = NEW.company_id;
  ELSIF NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = NEW.group_id AND c.parent_company_id IS NULL) THEN
    RAISE EXCEPTION 'You are not the BG CEO of this group or the Group approver.' USING ERRCODE = '42501';
  END IF;
  -- one agree or signature in a group's year at a time
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), NEW.group_id, NEW.fy), 0));
  why := app.onehr_csf_sign_refusal(NEW.group_id, scope, NEW.fy, NEW.role);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why USING ERRCODE = '42501'; END IF;
  NEW.tenant_id := app.current_tenant_id(); NEW.person_id := app.onehr_csf_signer();
  NEW.cleared_at := NULL; NEW.cleared_by := NULL; NEW.clear_reason := NULL;
  seat := CASE NEW.role WHEN 'bu' THEN 'BU CEO' WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END;
  IF TG_TABLE_NAME = 'onehr_csf_tick' THEN
    NEW.agreed_at := now();
    IF EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id AND t.company_id IS NOT DISTINCT FROM NEW.company_id
      AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL AND t.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'You have already agreed the CSF plan; an agree is final.' USING ERRCODE = '42501';
    END IF;
    -- the seat changed hands: the earlier holder's agree no longer counts, and stays on record
    UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = 'The seat changed hands.'
      WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id AND t.company_id IS NOT DISTINCT FROM NEW.company_id AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL;
  ELSE
    NEW.signed_at := now(); NEW.user_id := app.current_user_id();
    IF NEW.role <> 'ec' AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id
      AND t.company_id IS NOT DISTINCT FROM scope AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL AND t.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'Agree the CSF plan before signing.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_signature g WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.signature_id AND g.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'Pick your own saved signature.' USING ERRCODE = '42501';
    END IF;
    IF again THEN
      UPDATE public.onehr_csf_owed o SET closed_at = now(), closed_how = 'signed' WHERE o.tenant_id = NEW.tenant_id AND o.group_id = NEW.group_id
        AND o.company_id = NEW.company_id AND o.fy = NEW.fy AND o.role = NEW.role AND o.closed_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'A signature is final.' USING ERRCODE = '42501'; END IF;
    ELSIF NEW.role <> 'bu' AND app.onehr_csf_signed_group(NEW.group_id, NEW.fy, NEW.role) THEN
      RAISE EXCEPTION 'A signature is final.' USING ERRCODE = '42501';
    END IF;
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (NEW.tenant_id, NEW.person_id, CASE TG_TABLE_NAME WHEN 'onehr_csf_tick' THEN 'csf_commit_tick' ELSE 'csf_commit_sign' END,
      app.onehr_csf_sign_subject(NEW.group_id, NEW.company_id, NEW.fy) || ' · ' || seat
      || CASE TG_TABLE_NAME WHEN 'onehr_csf_tick' THEN ' · the CSF plan agree: not agreed -> agreed' ELSE CASE WHEN again THEN ' · signature: reset -> signed again' ELSE ' · signature: not signed -> signed' END END);
  RETURN NEW;
END
$$;
