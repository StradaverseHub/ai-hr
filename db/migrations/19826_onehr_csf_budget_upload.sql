-- OneHR CSF: uploading, replacing and opening the Budget PDF of a unit or a group.
-- Source: OneHR, source_module_admin (admin_csf_commit_budget, _budget_slot_company, _commit_scope_unit, _commit_scope_group), source_module_commit_routes (_may_read_doc).

-- The PDF of a Budget on file, one each. Only the functions below touch it: the app has no right on the table, and a replaced file is not kept.
CREATE TABLE public.onehr_csf_budget_file (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  book_id integer NOT NULL,
  stored_name text NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880),
  PRIMARY KEY (tenant_id, book_id),
  FOREIGN KEY (tenant_id, book_id) REFERENCES public.onehr_csf_budget_book (tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
ALTER TABLE public.onehr_csf_budget_file ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_budget_file FROM PUBLIC, ai_hr_app;--> statement-breakpoint

-- Who uploads (source: csf.plan and the CSF scope): the super admin, or an admin whose role holds the plans, for the plan units in their scope;
-- the group's own Budget needs the whole group in it. A co-signing company goes by the unit that holds the plan.
CREATE FUNCTION app.onehr_csf_budget_uploads(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_csf_flag('onehr_csf')
    AND (app.onehr_ye_super() OR coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'csf.plan', false))
    AND EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year))
    AND coalesce(CASE WHEN unit IS NULL THEN grp ELSE app.onehr_csf_plan_unit(grp, unit, year) END = ANY (app.onehr_csf_admin_units()), false)
$$;--> statement-breakpoint

-- What the upload page shows: the Budgets this person may upload for a year, with the facts of the file. Never its figures or its content:
-- uploading a Budget is not reading it.
CREATE FUNCTION app.onehr_csf_budget_page(year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH grps AS MATERIALIZED (SELECT DISTINCT coalesce(c.parent_company_id, c.id) AS id FROM public.onehr_csf_plan p
    JOIN public.company c ON c.tenant_id = p.tenant_id AND c.id = p.company_id WHERE p.tenant_id = app.current_tenant_id() AND p.fy = year),
  slots AS (SELECT g.id AS grp, NULL::uuid AS unit, false AS member FROM grps g
    UNION SELECT g.id, p.company_id, false FROM grps g CROSS JOIN LATERAL app.onehr_csf_group_plans(g.id, year) p
    UNION SELECT g.id, s.member_company_id, true FROM grps g JOIN public.onehr_csf_cosigner s ON s.tenant_id = app.current_tenant_id() AND s.group_id = g.id
      WHERE app.onehr_csf_plan_unit(g.id, s.member_company_id, year) = s.plan_company_id AND s.member_company_id <> s.plan_company_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('groupId', s.grp, 'companyId', s.unit, 'member', s.member, 'group', g.legal_name, 'unit', u.legal_name,
      'agreed', app.onehr_csf_budget_agreed(s.grp, s.unit, year), 'opens', app.onehr_csf_budget_reads(s.grp, s.unit, year),
      'file', CASE WHEN b.id IS NULL THEN NULL ELSE jsonb_build_object('seen', b.stored_name, 'name', b.original_name, 'size', b.size, 'pages', b.pages,
        'on', to_char(b.uploaded_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'), 'by', w.full_name, 'note', b.figures_note) END)
    ORDER BY g.legal_name, s.unit IS NOT NULL, u.legal_name), '[]'::jsonb)
  FROM slots s JOIN public.company g ON g.tenant_id = app.current_tenant_id() AND g.id = s.grp
  LEFT JOIN public.company u ON u.tenant_id = g.tenant_id AND u.id = s.unit
  LEFT JOIN public.onehr_csf_budget_book b ON b.tenant_id = g.tenant_id AND b.group_id = s.grp AND b.company_id IS NOT DISTINCT FROM s.unit AND b.fy = year
  LEFT JOIN public.onehr_ye_person w ON w.tenant_id = b.tenant_id AND w.id = b.uploaded_by
  WHERE app.onehr_csf_budget_uploads(s.grp, s.unit, year)
$$;--> statement-breakpoint

-- The one place a Budget is filed under: the plan unit's, or a co-signing company's own page when that was asked for. Refuses what the upload refuses
-- before the file is looked at.
CREATE FUNCTION app.onehr_csf_budget_slot(grp uuid, unit uuid, year integer, own_page boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  slot uuid := app.onehr_csf_plan_unit(grp, unit, year);
BEGIN
  IF NOT app.onehr_csf_budget_uploads(grp, unit, year) THEN
    RAISE EXCEPTION 'You can''t upload this Budget.' USING ERRCODE = '42501';
  END IF;
  IF unit IS NOT NULL AND own_page THEN
    IF slot = unit THEN
      RAISE EXCEPTION '% is not a co-signing member of another unit''s FY% plan, so it has no Budget page of its own in that plan''s documents.',
        (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = unit), year USING ERRCODE = '42501';
    END IF;
    slot := unit;
  END IF;
  IF app.onehr_csf_budget_agreed(grp, slot, year) THEN
    RAISE EXCEPTION 'This Budget has already been agreed in the commitment signing, so it can''t be uploaded or replaced now. The super admin''s Reopen clears it.' USING ERRCODE = '42501';
  END IF;
  RETURN slot;
END
$$;--> statement-breakpoint

-- Files the PDF: a first one, or in place of the one the page showed (`seen`; null = none). The figures are what the reader found, or none with why.
-- The one-page lines belong to the old file and go with it. Neither the figures nor the content is in the audit row.
CREATE FUNCTION app.onehr_csf_budget_put(grp uuid, unit uuid, year integer, own_page boolean, seen text, file_name text, page_count integer, data bytea, rev numeric, pat numeric, note text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  actor integer := app.onehr_csf_signer();
  slot uuid;
  sha text := encode(sha256(data), 'hex');
  was public.onehr_csf_budget_book;
  is_now public.onehr_csf_budget_book;
  replaced boolean;
BEGIN
  -- one at a time with agreeing, signing and the Reset of this group and year
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', me, grp, year), 0));
  slot := app.onehr_csf_budget_slot(grp, unit, year, own_page);
  IF data IS NULL OR octet_length(data) NOT BETWEEN 1 AND 5242880 OR substring(data FROM 1 FOR 5) <> '%PDF-'::bytea OR coalesce(page_count, 0) < 1 OR btrim(coalesce(file_name, '')) = '' THEN
    RAISE EXCEPTION 'The Budget must be a PDF file.' USING ERRCODE = '42501';
  END IF;
  IF (note IS NULL) = (rev IS NULL AND pat IS NULL) OR note IS NOT NULL AND (rev IS NOT NULL OR pat IS NOT NULL)
    OR note NOT IN ('no_text', 'no_cover', 'no_pl', 'no_row', 'no_figure', 'no_pl_row', 'no_tie', 'unreadable', 'too_big') THEN
    RAISE EXCEPTION 'Revenue and PAT are either read, or left out with the reason.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO was FROM public.onehr_csf_budget_book b WHERE b.tenant_id = me AND b.group_id = grp AND b.company_id IS NOT DISTINCT FROM slot AND b.fy = year FOR UPDATE;
  replaced := FOUND;
  IF was.stored_name IS DISTINCT FROM seen THEN
    RAISE EXCEPTION 'Another upload of this Budget finished at the same moment. Check the file on the page and upload again if needed.' USING ERRCODE = '42501';
  END IF;
  IF replaced THEN
    UPDATE public.onehr_csf_budget_book b SET stored_name = gen_random_uuid()::text, original_name = left(file_name, 200), size = octet_length(data), pages = page_count, sha256 = sha,
        uploaded_by = actor, uploaded_at = now(), rev_m = rev, pat_m = pat, figures_note = note, lines = NULL
      WHERE b.tenant_id = me AND b.id = was.id RETURNING * INTO is_now;
    DELETE FROM public.onehr_csf_budget_file f WHERE f.tenant_id = me AND f.book_id = was.id;
  ELSE
    INSERT INTO public.onehr_csf_budget_book (tenant_id, group_id, company_id, fy, stored_name, original_name, size, pages, sha256, uploaded_by, rev_m, pat_m, figures_note)
      VALUES (me, grp, slot, year, gen_random_uuid()::text, left(file_name, 200), octet_length(data), page_count, sha, actor, rev, pat, note) RETURNING * INTO is_now;
  END IF;
  INSERT INTO public.onehr_csf_budget_file (tenant_id, book_id, stored_name, content) VALUES (me, is_now.id, is_now.stored_name, data);
  INSERT INTO public.onehr_csf_budget_history (tenant_id, group_id, company_id, fy, source, title, before, after, by_person, by_user)
    VALUES (me, grp, slot, year, 'budget_upload', CASE WHEN replaced THEN 'Budget PDF replaced' ELSE 'Budget PDF uploaded' END
      || CASE WHEN slot IS DISTINCT FROM app.onehr_csf_plan_unit(grp, slot, year)
        THEN format(' (%s''s own page)', (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = me AND c.id = slot)) ELSE '' END,
      CASE WHEN replaced THEN app.onehr_csf_budget_snapshot(was) END, app.onehr_csf_budget_snapshot(is_now), actor, app.current_user_id());
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, actor, 'csf_budget_upload', app.onehr_csf_sign_subject(grp, slot, year) || format(' · Budget PDF %s, %s page(s), %s bytes, sha256 %s%s; Revenue and PAT %s',
      CASE WHEN replaced THEN 'replaced' ELSE 'uploaded' END, page_count, octet_length(data), left(sha, 12), CASE WHEN replaced THEN ', replacing the earlier file' ELSE '' END,
      CASE WHEN note IS NULL THEN 'read and tied' ELSE 'not read: ' || note END)
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  RETURN replaced;
END
$$;--> statement-breakpoint

-- The PDF, for whoever reads this Budget, asked each time; no row for anyone else.
CREATE FUNCTION app.onehr_csf_budget_open(file text) RETURNS TABLE (original_name text, content bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT b.original_name, f.content FROM public.onehr_csf_budget_book b JOIN public.onehr_csf_budget_file f ON f.tenant_id = b.tenant_id AND f.book_id = b.id AND f.stored_name = b.stored_name
  WHERE b.tenant_id = app.current_tenant_id() AND b.stored_name = file AND app.onehr_csf_budget_reads(b.group_id, b.company_id, b.fy)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_budget_uploads(uuid, uuid, integer), app.onehr_csf_budget_page(integer), app.onehr_csf_budget_slot(uuid, uuid, integer, boolean),
  app.onehr_csf_budget_put(uuid, uuid, integer, boolean, text, text, integer, bytea, numeric, numeric, text), app.onehr_csf_budget_open(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_budget_page(integer), app.onehr_csf_budget_slot(uuid, uuid, integer, boolean),
  app.onehr_csf_budget_put(uuid, uuid, integer, boolean, text, text, integer, bytea, numeric, numeric, text), app.onehr_csf_budget_open(text) TO ai_hr_app;
