-- OneHR CSF: the signed copies of a unit's or a group's document: kept, opened by the signer each was made for, and retired by a Reset.
-- Source: OneHR, source_module_commit_mail (expected_copies, _insert_copy, stored_copy, pack_file_name), source_module_commit (_retire_copies, may_read_signed_pack),
-- source_module_commit_routes (_may_pack, _has_signed, csf_commit_pack).

-- One row a copy, never deleted. Only the functions below touch it: the app has no right on the table. `company_id` null = the group's document; a co-signer's
-- copy is under their own company and `plan_version` is the plan's it shows. `made_at` is when its drawing began, so a later signature reads as newer.
CREATE TABLE public.onehr_csf_signed_copy (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  group_id uuid NOT NULL REFERENCES public.company(id),
  company_id uuid REFERENCES public.company(id),
  fy integer NOT NULL,
  plan_version integer,
  recipient_id integer NOT NULL,
  role text NOT NULL CHECK (role IN ('bu', 'gceo', 'ec')),
  size integer NOT NULL,
  sha256 text NOT NULL,
  content bytea NOT NULL,
  made_at timestamptz NOT NULL,
  replaces_id integer,
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, recipient_id) REFERENCES public.onehr_ye_person (tenant_id, id),
  FOREIGN KEY (tenant_id, replaces_id) REFERENCES public.onehr_csf_signed_copy (tenant_id, id),
  CHECK ((role = 'bu') = (company_id IS NOT NULL)),
  CHECK (size = octet_length(content) AND sha256 = encode(sha256(content), 'hex') AND substring(content FROM 1 FOR 5) = '%PDF-'::bytea)
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_signed_copy_one ON public.onehr_csf_signed_copy (tenant_id, group_id, company_id, fy, recipient_id, role) NULLS NOT DISTINCT WHERE active;--> statement-breakpoint
ALTER TABLE public.onehr_csf_signed_copy ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_signed_copy FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_csf_copy_keep() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  was public.onehr_csf_signed_copy;
BEGIN
  -- the one change: a copy in use is retired
  IF TG_OP = 'UPDATE' AND OLD.active AND NOT NEW.active THEN
    was := NEW;
    was.active := true;
    IF was IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'A signed copy is final.' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
CREATE TRIGGER onehr_csf_copy_keep BEFORE UPDATE OR DELETE ON public.onehr_csf_signed_copy FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_copy_keep();--> statement-breakpoint

-- The copies a finished signing owes: none before the approver has signed; then a unit's for each BU CEO who signed a frozen plan, and the group's for the
-- BG CEO (if one signed) and the approver once every plan is frozen.
CREATE FUNCTION app.onehr_csf_copies_due(grp uuid, year integer) RETURNS TABLE (company_id uuid, role text, recipient_id integer, plan_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH plans AS MATERIALIZED (SELECT p.company_id, p.status, p.version FROM app.onehr_csf_group_plans(grp, year) p),
  top AS MATERIALIZED (SELECT s.role, s.person_id FROM public.onehr_csf_sign s
    WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.company_id IS NULL AND s.role IN ('gceo', 'ec') AND s.cleared_at IS NULL)
  SELECT m.id, 'bu', b.person_id, p.version FROM plans p CROSS JOIN LATERAL unnest(app.onehr_csf_bu_signers(grp, p.company_id, year)) m(id)
    CROSS JOIN LATERAL app.onehr_csf_sign_counts(grp, m.id, year, 'bu') b
    WHERE p.status = 'frozen' AND app.onehr_csf_plan_unit(grp, m.id, year) = p.company_id AND EXISTS (SELECT 1 FROM top WHERE top.role = 'ec')
  UNION ALL
  SELECT NULL, top.role, top.person_id, NULL FROM top
    WHERE EXISTS (SELECT 1 FROM top t WHERE t.role = 'ec') AND EXISTS (SELECT 1 FROM plans) AND NOT EXISTS (SELECT 1 FROM plans WHERE plans.status <> 'frozen')
$$;--> statement-breakpoint

-- Keeps one copy, for the signer it is due to, in place of their earlier one. The app can't call it yet: the drawing will.
CREATE FUNCTION app.onehr_csf_copy_put(grp uuid, unit uuid, year integer, as_role text, began timestamptz, data bytea) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  due record;
  before integer;
  made integer;
BEGIN
  -- one at a time with agreeing, signing and the Reset of this group and year
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', me, grp, year), 0));
  SELECT d.* INTO due FROM app.onehr_csf_copies_due(grp, year) d WHERE d.role = as_role AND d.company_id IS NOT DISTINCT FROM unit;
  IF NOT FOUND THEN RAISE EXCEPTION 'No signed copy is due here.' USING ERRCODE = '42501'; END IF;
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

-- The copy this person opens for a unit (null = the group's document), or null. Theirs, in use, and only while they still read the signed document (the super
-- admin; the unit's BU CEO or a co-signer's; its branch manager; the BG CEO; the approver) and a signature of their own in it stands.
CREATE FUNCTION app.onehr_csf_copy_for(grp uuid, unit uuid, year integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS MATERIALIZED (SELECT app.onehr_csf_signer() AS id),
  signed AS MATERIALIZED (SELECT s.company_id FROM public.onehr_csf_sign s JOIN me ON s.person_id = me.id
    WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL)
  SELECT max(c.id) FROM public.onehr_csf_signed_copy c JOIN me ON c.recipient_id = me.id
  WHERE app.onehr_csf_flag('onehr_csf') AND c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.company_id IS NOT DISTINCT FROM unit AND c.fy = year AND c.active
    AND CASE WHEN unit IS NULL THEN EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year)) ELSE app.onehr_csf_plan_unit(grp, unit, year) IS NOT NULL END
    AND (app.onehr_ye_super()
      OR (app.onehr_csf_flag('onehr_csf_seats') AND (coalesce(me.id = app.onehr_csf_approver(), false) OR me.id = ANY (app.onehr_csf_seated('bg_ceo', grp))
            OR unit IS NOT NULL AND (me.id = ANY (app.onehr_csf_seated('bu_ceo', unit))
              OR EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s WHERE s.tenant_id = c.tenant_id AND s.group_id = grp AND s.plan_company_id = unit
                AND app.onehr_csf_plan_unit(grp, s.member_company_id, year) = unit AND me.id = ANY (app.onehr_csf_seated('bu_ceo', s.member_company_id)))))
          OR EXISTS (SELECT 1 FROM public.onehr_csf_branch_unit b JOIN public.onehr_csf_branch_manager g ON g.tenant_id = b.tenant_id AND g.company_id = b.company_id AND g.person_id = me.id
            WHERE b.tenant_id = c.tenant_id AND b.company_id = unit) AND NOT app.onehr_csf_is_admin(me.id))
        -- the BG CEO's and the approver's are the group's; a BU CEO's is the unit's or one of its co-signers'
        AND EXISTS (SELECT 1 FROM signed WHERE signed.company_id IS NULL OR signed.company_id = unit
          OR signed.company_id IN (SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = c.tenant_id AND s.group_id = grp AND s.plan_company_id = unit)))
$$;--> statement-breakpoint

-- That copy's PDF, what it is called by (the unit whose plan it shows, or the group) and the day of the latest signature in it; each opening is on record.
-- No row for anyone else, and none when there is no copy: the two read the same.
CREATE FUNCTION app.onehr_csf_copy_open(grp uuid, unit uuid, year integer) RETURNS TABLE (name text, signed_on text, content bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  wanted integer := app.onehr_csf_copy_for(grp, unit, year);
  pu uuid := app.onehr_csf_plan_unit(grp, unit, year);
BEGIN
  IF wanted IS NULL THEN RETURN; END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, app.onehr_csf_signer(), 'csf_commit_pack', app.onehr_csf_sign_subject(grp, unit, year) || ' · signed copy ' || wanted);
  RETURN QUERY
    WITH cos AS MATERIALIZED (SELECT pu AS id UNION SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = me AND s.group_id = grp AND s.plan_company_id = pu),
    days AS (SELECT s.signed_at FROM public.onehr_csf_sign s WHERE s.tenant_id = me AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL
        AND (unit IS NULL OR s.company_id IS NULL OR s.company_id IN (SELECT cos.id FROM cos))
      UNION ALL SELECT b.signed_at FROM public.onehr_csf_branch_commit b WHERE b.tenant_id = me AND b.group_id = grp AND b.fy = year AND b.cleared_at IS NULL
        AND (unit IS NULL OR b.company_id IN (SELECT cos.id FROM cos)))
    SELECT n.legal_name::text, to_char((SELECT max(d.signed_at) FROM days d) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'), c.content
      FROM public.onehr_csf_signed_copy c JOIN public.company n ON n.tenant_id = c.tenant_id AND n.id = coalesce(pu, grp) WHERE c.tenant_id = me AND c.id = wanted;
END
$$;--> statement-breakpoint

-- A cleared signature retires the copies it is in: a unit's (every co-signer's with it) and the group's, or every copy of the group and year (`pu` null).
CREATE FUNCTION app.onehr_csf_copies_retire(grp uuid, pu uuid, year integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.onehr_csf_signed_copy c SET active = false
  WHERE c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.fy = year AND c.active
    AND (pu IS NULL OR c.company_id IS NULL OR c.company_id = pu
      OR c.company_id IN (SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = c.tenant_id AND s.group_id = grp AND s.plan_company_id = pu))
$$;--> statement-breakpoint

-- As 19825; a signature it clears also retires the signed copies.
CREATE OR REPLACE FUNCTION app.onehr_csf_reset(grp uuid, unit uuid, year integer, keys text[], reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  actor integer := app.onehr_csf_signer();
  why text := btrim(coalesce(reason, ''));
  pu uuid;
  k text;
  co uuid;
  agreed boolean;
  gone text := 'The page is out of date: someone on it has changed. Reload and try again. Nothing was changed.';
  who text[] := '{}';
  before jsonb;
  took integer;
  locked integer[];
BEGIN
  IF NOT app.onehr_ye_super() THEN RAISE EXCEPTION 'Only the super admin can reset the signing.' USING ERRCODE = '42501'; END IF;
  IF why = '' THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE = '42501'; END IF;
  IF char_length(why) > 500 THEN RAISE EXCEPTION 'A reason is % characters; the most is 500. Shorten it.', char_length(why) USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(grp = ANY (app.onehr_csf_sign_groups()), false) THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
  IF coalesce(cardinality(keys), 0) = 0 THEN RAISE EXCEPTION 'Choose who signs again.' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', me, grp, year), 0));
  IF unit IS NOT NULL THEN
    pu := app.onehr_csf_plan_unit(grp, unit, year);
    IF pu IS NULL THEN RAISE EXCEPTION 'This unit has no CSF plan for FY%.', year USING ERRCODE = '42501'; END IF;
  END IF;
  -- a line being changed finishes first
  PERFORM 1 FROM public.onehr_csf_plan x WHERE x.tenant_id = me AND x.id IN (SELECT g.id FROM app.onehr_csf_group_plans(grp, year) g WHERE pu IS NULL OR g.company_id = pu) ORDER BY x.id FOR UPDATE;
  -- the Budgets agreed before it starts, held until it ends (source: reset_signing, reopen: locked_before)
  PERFORM 1 FROM public.onehr_csf_budget_book b WHERE b.tenant_id = me AND b.group_id = grp AND b.fy = year ORDER BY b.id FOR UPDATE;
  locked := ARRAY(SELECT b.id FROM public.onehr_csf_budget_book b WHERE b.tenant_id = me AND b.group_id = grp AND b.fy = year AND app.onehr_csf_budget_agreed(grp, b.company_id, year));
  -- who held each signature before it goes, for the record
  SELECT coalesce(jsonb_object_agg(t.key, t.person_id), '{}') INTO before FROM app.onehr_csf_reset_held(grp, pu, year) t;
  FOREACH k IN ARRAY keys LOOP
    IF k IN ('gceo', 'ec') THEN
      IF pu IS NULL THEN PERFORM app.onehr_csf_reopen(grp, NULL, year, k, why, actor); ELSE PERFORM app.onehr_csf_owe(grp, pu, year, k, why, actor); END IF;
      PERFORM app.onehr_csf_copies_retire(grp, pu, year);
      who := who || (CASE k WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END || coalesce(' person:' || (before ->> k), ''));
    ELSIF pu IS NOT NULL AND k ~ '^bu:[0-9a-f-]{36}$' THEN
      co := substr(k, 4)::uuid;
      IF co <> pu AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s WHERE s.tenant_id = me AND s.plan_company_id = pu AND s.member_company_id = co) THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      agreed := EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id = co AND t.fy = year AND t.role = 'bu' AND t.cleared_at IS NULL);
      IF app.onehr_csf_signed(grp, co, year, 'bu') THEN PERFORM app.onehr_csf_reopen(grp, co, year, 'bu', why, actor); PERFORM app.onehr_csf_copies_retire(grp, pu, year);
      ELSIF agreed THEN
        UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
          WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id = co AND t.fy = year AND t.role = 'bu' AND t.cleared_at IS NULL;
      ELSE RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      who := who || ('BU CEO, ' || (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = me AND c.id = co) || coalesce(' person:' || (before ->> k), ''));
    ELSIF pu IS NOT NULL AND starts_with(k, 'bm:') THEN
      UPDATE public.onehr_csf_branch_commit c SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
        WHERE c.tenant_id = me AND c.group_id = grp AND c.company_id = pu AND c.fy = year AND c.branch = substr(k, 4) AND c.cleared_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      who := who || ('Branch manager, ' || substr(k, 4) || coalesce(' person:' || (before ->> k), ''));
    ELSE RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM unnest(keys) x WHERE starts_with(x, 'bm:')) AND EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = pu AND p.status = 'frozen') THEN
    RAISE EXCEPTION 'The plan is frozen with the branch managers'' signatures in it, so a branch manager can''t sign again on their own. Choose the BU CEO or the Group approver too, so the plan goes back to draft. Nothing was changed.' USING ERRCODE = '42501';
  END IF;
  -- a Budget this Reset unlocked loses its Revenue and PAT; one still agreed keeps them
  PERFORM app.onehr_csf_budget_clear(ARRAY(SELECT b.id FROM public.onehr_csf_budget_book b WHERE b.tenant_id = me AND b.id = ANY (locked) AND NOT app.onehr_csf_budget_agreed(grp, b.company_id, year) ORDER BY b.id), why);
  took := (SELECT count(*) FROM public.onehr_csf_sign s WHERE s.tenant_id = me AND s.group_id = grp AND s.fy = year AND s.cleared_at = now());
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, actor, CASE WHEN pu IS NULL THEN 'csf_commit_reopen' ELSE 'csf_commit_reset' END, app.onehr_csf_sign_subject(grp, pu, year)
      || CASE WHEN pu IS NULL THEN format(' · reopened %s · cleared %s signature(s)', array_to_string(who, '; '), took)
        ELSE format(' · reset %s of %s · signs again: %s', cardinality(who), (SELECT count(*) FROM jsonb_object_keys(before)), array_to_string(who, '; ')) END || ' · reason: ' || why
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_copy_keep(), app.onehr_csf_copies_due(uuid, integer), app.onehr_csf_copy_put(uuid, uuid, integer, text, timestamptz, bytea),
  app.onehr_csf_copy_for(uuid, uuid, integer), app.onehr_csf_copy_open(uuid, uuid, integer), app.onehr_csf_copies_retire(uuid, uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_copy_for(uuid, uuid, integer), app.onehr_csf_copy_open(uuid, uuid, integer) TO ai_hr_app;--> statement-breakpoint
-- Replacing a Budget PDF also names the last change its page showed, as the figures file does (the rest is 19828's body).
DROP FUNCTION app.onehr_csf_budget_put(uuid, uuid, integer, boolean, text, text, integer, bytea, numeric, numeric, text);--> statement-breakpoint
CREATE FUNCTION app.onehr_csf_budget_put(grp uuid, unit uuid, year integer, own_page boolean, seen text, seen_version integer, file_name text, page_count integer, data bytea, rev numeric, pat numeric, note text)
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
  -- the one-page figures filed since the page was opened would be cleared below without a word
  IF seen_version IS DISTINCT FROM app.onehr_csf_budget_version(grp, slot, year) THEN
    RAISE EXCEPTION 'This Budget changed since the page was opened. Reload it and try again.' USING ERRCODE = '42501';
  END IF;
  IF replaced THEN
    UPDATE public.onehr_csf_budget_book b SET stored_name = gen_random_uuid()::text, original_name = left(file_name, 200), size = octet_length(data), pages = page_count, sha256 = sha,
        uploaded_by = actor, uploaded_at = clock_timestamp(), rev_m = rev, pat_m = pat, figures_note = note, lines = NULL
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
REVOKE ALL ON FUNCTION app.onehr_csf_budget_put(uuid, uuid, integer, boolean, text, integer, text, integer, bytea, numeric, numeric, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_budget_put(uuid, uuid, integer, boolean, text, integer, text, integer, bytea, numeric, numeric, text) TO ai_hr_app;
