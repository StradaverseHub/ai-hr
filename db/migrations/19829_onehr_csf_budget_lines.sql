-- OneHR CSF port: the one-page figures of a Budget (source: source_module_admin, admin_csf_commit_budget_figures; source_module_docedit, budget_save, in_signing).
-- Additive: new functions only. Two ways in, as the source has them: a figures file, by whoever uploads that Budget, until it is agreed; and the super admin's
-- edit of a unit's figures once the plan is in the signing, with a reason, signatures kept. The app parses the file and adds up the subtotals; the database
-- checks again who, which place, the lock, the page's freshness and the shape, and writes the figures, the history row and the audit row together.

-- The shape the app's parser gives (version 3): named rows of one kind each with two figures or none, a heading and notes.
CREATE FUNCTION app.onehr_csf_budget_lines_ok(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(CASE WHEN jsonb_typeof(d) <> 'object' THEN false
    WHEN d -> 'v' <> '3'::jsonb OR jsonb_typeof(d -> 'basis') <> 'string' OR jsonb_typeof(d -> 'notes') <> 'array' OR jsonb_typeof(d -> 'rows') <> 'array' THEN false
    WHEN octet_length(d::text) > 40000 OR jsonb_array_length(d -> 'rows') NOT BETWEEN 1 AND 60 THEN false
    ELSE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d -> 'rows') r WHERE CASE WHEN jsonb_typeof(r) <> 'object' THEN true
        WHEN jsonb_typeof(r -> 'label') IS DISTINCT FROM 'string' OR btrim(r ->> 'label') = '' OR coalesce(r ->> 'kind', '') NOT IN ('item', 'total', 'block')
          OR jsonb_typeof(r -> 'values') IS DISTINCT FROM 'array' THEN true
        ELSE jsonb_array_length(r -> 'values') <> 2 OR EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'values') v WHERE jsonb_typeof(v) NOT IN ('number', 'null')) END)
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d -> 'notes') n WHERE jsonb_typeof(n) <> 'string') END, false)
$$;--> statement-breakpoint

-- True once a unit's plan is in the signing (source: in_signing): an agree or a signature that counts for the unit, a co-signer of it or the whole group.
CREATE FUNCTION app.onehr_csf_in_signing(grp uuid, plan_unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH cos AS MATERIALIZED (SELECT plan_unit AS id UNION SELECT s.member_company_id FROM public.onehr_csf_cosigner s
    WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.plan_company_id = plan_unit)
  SELECT EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = app.current_tenant_id() AND t.group_id = grp AND t.fy = year AND t.cleared_at IS NULL
      AND (t.company_id IS NULL OR t.company_id IN (SELECT cos.id FROM cos)))
    OR EXISTS (SELECT 1 FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL
      AND (s.company_id IS NULL OR s.company_id IN (SELECT cos.id FROM cos)))
$$;--> statement-breakpoint

-- What a page was made from: the last change of this Budget. Every write adds one, so a page that shows an older number is out of date.
CREATE FUNCTION app.onehr_csf_budget_version(grp uuid, unit uuid, year integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(max(h.id), 0) FROM public.onehr_csf_budget_history h
  WHERE h.tenant_id = app.current_tenant_id() AND h.group_id = grp AND h.company_id IS NOT DISTINCT FROM unit AND h.fy = year
$$;--> statement-breakpoint

-- The upload page with, for each Budget, whether its one-page figures are on file. Never a figure: uploading is not reading.
CREATE FUNCTION app.onehr_csf_budget_lines_page(year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(s.slot || jsonb_build_object('hasLines', coalesce(b.lines IS NOT NULL, false),
      'reads', app.onehr_csf_budget_reads((s.slot ->> 'groupId')::uuid, (s.slot ->> 'companyId')::uuid, year),
      'version', app.onehr_csf_budget_version((s.slot ->> 'groupId')::uuid, (s.slot ->> 'companyId')::uuid, year)) ORDER BY s.n), '[]'::jsonb)
  FROM jsonb_array_elements(app.onehr_csf_budget_page(year)) WITH ORDINALITY s(slot, n)
  LEFT JOIN public.onehr_csf_budget_book b ON b.tenant_id = app.current_tenant_id() AND b.group_id = (s.slot ->> 'groupId')::uuid
    AND b.company_id IS NOT DISTINCT FROM (s.slot ->> 'companyId')::uuid AND b.fy = year
$$;--> statement-breakpoint

-- One Budget's figures, for whoever reads that Budget; no row for anyone else. `locked` = why the super admin can't edit them here, null when they can,
-- 'reader' for everyone else. Only a unit's own Budget is edited; the group's and a co-signer's own page change by a new file.
CREATE FUNCTION app.onehr_csf_budget_lines(grp uuid, unit uuid, year integer) RETURNS TABLE (group_name text, unit_name text, lines jsonb, version integer, locked text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT g.legal_name, u.legal_name, b.lines, app.onehr_csf_budget_version(grp, unit, year),
    CASE WHEN NOT app.onehr_ye_super() THEN 'reader'
      WHEN unit IS NULL OR app.onehr_csf_plan_unit(grp, unit, year) IS DISTINCT FROM unit THEN 'file_only'
      WHEN NOT app.onehr_csf_in_signing(grp, unit, year) THEN 'not_in_signing' END
  FROM public.onehr_csf_budget_book b
  JOIN public.company g ON g.tenant_id = b.tenant_id AND g.id = b.group_id
  LEFT JOIN public.company u ON u.tenant_id = b.tenant_id AND u.id = b.company_id
  WHERE b.tenant_id = app.current_tenant_id() AND b.group_id = grp AND b.company_id IS NOT DISTINCT FROM unit AND b.fy = year AND app.onehr_csf_budget_reads(grp, unit, year)
$$;--> statement-breakpoint

-- Files the figures from a figures file, first ones or in place of those on file. The PDF comes first, and nothing changes once the Budget is agreed.
CREATE FUNCTION app.onehr_csf_budget_lines_put(grp uuid, unit uuid, year integer, own_page boolean, seen integer, figures jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  actor integer := app.onehr_csf_signer();
  slot uuid;
  was public.onehr_csf_budget_book;
  is_now public.onehr_csf_budget_book;
BEGIN
  -- one at a time with agreeing, signing, the Reset and the upload of this group and year
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', me, grp, year), 0));
  IF app.onehr_csf_budget_uploads(grp, unit, year) AND app.onehr_csf_budget_agreed(grp, CASE WHEN own_page THEN unit ELSE app.onehr_csf_plan_unit(grp, unit, year) END, year) THEN
    RAISE EXCEPTION 'This Budget has already been agreed in the commitment signing, so its figures can''t be changed now. The super admin''s Reset clears it.' USING ERRCODE = '42501';
  END IF;
  slot := app.onehr_csf_budget_slot(grp, unit, year, own_page);
  SELECT * INTO was FROM public.onehr_csf_budget_book b WHERE b.tenant_id = me AND b.group_id = grp AND b.company_id IS NOT DISTINCT FROM slot AND b.fy = year FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Upload Finance''s PDF for this one first; the figures file goes beside it.' USING ERRCODE = '42501';
  END IF;
  IF seen IS DISTINCT FROM app.onehr_csf_budget_version(grp, slot, year) THEN
    RAISE EXCEPTION 'This Budget changed since the page was opened. Reload it and try again.' USING ERRCODE = '42501';
  END IF;
  IF NOT app.onehr_csf_budget_lines_ok(figures) THEN
    RAISE EXCEPTION 'That is not a figures file.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.onehr_csf_budget_book b SET lines = figures WHERE b.tenant_id = me AND b.id = was.id RETURNING * INTO is_now;
  IF was.lines IS DISTINCT FROM figures THEN
    INSERT INTO public.onehr_csf_budget_history (tenant_id, group_id, company_id, fy, source, title, before, after, by_person, by_user)
      VALUES (me, grp, slot, year, 'budget_upload', 'One-page figures uploaded'
        || CASE WHEN slot IS DISTINCT FROM app.onehr_csf_plan_unit(grp, slot, year)
          THEN format(' (%s''s own page)', (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = me AND c.id = slot)) ELSE '' END,
        app.onehr_csf_budget_snapshot(was), app.onehr_csf_budget_snapshot(is_now), actor, app.current_user_id());
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, actor, 'csf_budget_lines_upload', app.onehr_csf_sign_subject(grp, slot, year)
      || format(' · one-page budget figures uploaded, %s line(s), %s extra', jsonb_array_length(figures -> 'rows'),
        (SELECT count(*) FROM jsonb_array_elements(figures -> 'rows') r WHERE coalesce(r ->> 'key', '') = ''))
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  RETURN was.lines IS NOT NULL;
END
$$;--> statement-breakpoint

-- The super admin's edit of a unit's figures in the signing. `what` is the change in words, kept in the history only: the audit row holds no figure.
CREATE FUNCTION app.onehr_csf_budget_lines_edit(grp uuid, unit uuid, year integer, seen integer, figures jsonb, what text, changed integer, reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  actor integer := app.onehr_csf_signer();
  why text := btrim(coalesce(reason, ''));
  was public.onehr_csf_budget_book;
  is_now public.onehr_csf_budget_book;
BEGIN
  IF NOT (app.onehr_csf_flag('onehr_csf') AND app.onehr_ye_super()) THEN
    RAISE EXCEPTION 'Only the super admin edits the Budget in the signing.' USING ERRCODE = '42501';
  END IF;
  IF why = '' THEN RAISE EXCEPTION 'The reason for the change is needed.' USING ERRCODE = '42501'; END IF;
  IF char_length(why) > 400 THEN RAISE EXCEPTION 'The reason is up to 400 characters.' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', me, grp, year), 0));
  IF unit IS NULL OR app.onehr_csf_plan_unit(grp, unit, year) IS DISTINCT FROM unit THEN
    RAISE EXCEPTION 'Only a unit''s own Budget is edited here. Upload a new figures file for this one.' USING ERRCODE = '42501';
  END IF;
  IF NOT app.onehr_csf_in_signing(grp, unit, year) THEN
    RAISE EXCEPTION 'This plan is not in the signing: upload a new figures file instead.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO was FROM public.onehr_csf_budget_book b WHERE b.tenant_id = me AND b.group_id = grp AND b.company_id = unit AND b.fy = year FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This unit has no Budget on file to edit: upload its Budget first.' USING ERRCODE = '42501';
  END IF;
  IF seen IS DISTINCT FROM app.onehr_csf_budget_version(grp, unit, year) THEN
    RAISE EXCEPTION 'This Budget changed since the page was opened. Reload it and try again.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(jsonb_typeof(was.lines -> 'columns') = 'array' AND jsonb_array_length(was.lines -> 'columns') > 0, false) THEN
    RAISE EXCEPTION 'This Budget is by company, so its figures are changed with a new figures file. Nothing was changed.' USING ERRCODE = '42501';
  END IF;
  IF NOT app.onehr_csf_budget_lines_ok(figures) OR btrim(coalesce(what, '')) = '' OR coalesce(changed, 0) < 1 THEN
    RAISE EXCEPTION 'Those are not Budget figures. Nothing was changed.' USING ERRCODE = '42501';
  END IF;
  IF was.lines IS NOT DISTINCT FROM figures THEN
    RAISE EXCEPTION 'Nothing changed: the figures are the same as on file.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.onehr_csf_budget_book b SET lines = figures WHERE b.tenant_id = me AND b.id = was.id RETURNING * INTO is_now;
  INSERT INTO public.onehr_csf_budget_history (tenant_id, group_id, company_id, fy, source, title, before, after, reason, by_person, by_user)
    VALUES (me, grp, unit, year, 'edit_page', left(what, 480), app.onehr_csf_budget_snapshot(was), app.onehr_csf_budget_snapshot(is_now), why, actor, app.current_user_id());
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, actor, 'csf_doc_version', app.onehr_csf_sign_subject(grp, unit, year) || format(' · Budget figures edited, %s line(s) changed · reason: %s', changed, why)
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_budget_lines_ok(jsonb), app.onehr_csf_in_signing(uuid, uuid, integer), app.onehr_csf_budget_version(uuid, uuid, integer),
  app.onehr_csf_budget_lines_page(integer), app.onehr_csf_budget_lines(uuid, uuid, integer), app.onehr_csf_budget_lines_put(uuid, uuid, integer, boolean, integer, jsonb),
  app.onehr_csf_budget_lines_edit(uuid, uuid, integer, integer, jsonb, text, integer, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_budget_lines_page(integer), app.onehr_csf_budget_lines(uuid, uuid, integer),
  app.onehr_csf_budget_lines_put(uuid, uuid, integer, boolean, integer, jsonb), app.onehr_csf_budget_lines_edit(uuid, uuid, integer, integer, jsonb, text, integer, text) TO ai_hr_app;
