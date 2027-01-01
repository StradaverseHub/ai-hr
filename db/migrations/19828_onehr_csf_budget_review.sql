-- OneHR CSF: who reads a Budget, the Finance PDF kept as the source of the figures only, and times taken when the writer's turn comes.
-- Source: OneHR, source_module_commit (plan_company_of, budget_agreed), source_module_admin (admin_csf_commit_budget). Functions and one default only.
-- A co-signing company with a plan of its own that year signs its own plan, so it reads its own Budget and not the other plan unit's.
CREATE OR REPLACE FUNCTION app.onehr_csf_budget_reads(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_csf_flag('onehr_csf') AND (app.onehr_ye_super()
    OR EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = app.onehr_csf_plan_unit(grp, unit, year) AND p.id = ANY (app.onehr_csf_signer_plans()))
    OR app.onehr_csf_flag('onehr_csf_seats') AND app.onehr_csf_signer() IS NOT NULL
      AND CASE WHEN unit IS NULL THEN EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year)) ELSE app.onehr_csf_plan_unit(grp, unit, year) IS NOT NULL END
      AND (coalesce(app.onehr_csf_signer() = app.onehr_csf_approver(), false) OR app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bg_ceo', grp))
        -- the plan unit's own BU CEO and every co-signing company's
        OR EXISTS (SELECT 1 FROM (SELECT app.onehr_csf_plan_unit(grp, unit, year) AS id
            UNION SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp
              AND s.plan_company_id = app.onehr_csf_plan_unit(grp, unit, year) AND app.onehr_csf_plan_unit(grp, s.member_company_id, year) = s.plan_company_id) c
          WHERE c.id IS NOT NULL AND app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bu_ceo', c.id)))))
$$;--> statement-breakpoint
-- The PDF is kept as the source of the figures; the signers read the one-page Budget made from them.
DROP FUNCTION app.onehr_csf_budget_open(text);--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_budget_page(year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH grps AS MATERIALIZED (SELECT DISTINCT coalesce(c.parent_company_id, c.id) AS id FROM public.onehr_csf_plan p
    JOIN public.company c ON c.tenant_id = p.tenant_id AND c.id = p.company_id WHERE p.tenant_id = app.current_tenant_id() AND p.fy = year),
  slots AS (SELECT g.id AS grp, NULL::uuid AS unit, false AS member FROM grps g
    UNION SELECT g.id, p.company_id, false FROM grps g CROSS JOIN LATERAL app.onehr_csf_group_plans(g.id, year) p
    UNION SELECT g.id, s.member_company_id, true FROM grps g JOIN public.onehr_csf_cosigner s ON s.tenant_id = app.current_tenant_id() AND s.group_id = g.id
      WHERE app.onehr_csf_plan_unit(g.id, s.member_company_id, year) = s.plan_company_id AND s.member_company_id <> s.plan_company_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('groupId', s.grp, 'companyId', s.unit, 'member', s.member, 'group', g.legal_name, 'unit', u.legal_name,
      'agreed', app.onehr_csf_budget_agreed(s.grp, s.unit, year),
      'file', CASE WHEN b.id IS NULL THEN NULL ELSE jsonb_build_object('seen', b.stored_name, 'name', b.original_name, 'size', b.size, 'pages', b.pages,
        'on', to_char(b.uploaded_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'), 'by', w.full_name, 'note', b.figures_note) END)
    ORDER BY g.legal_name, s.unit IS NOT NULL, u.legal_name), '[]'::jsonb)
  FROM slots s JOIN public.company g ON g.tenant_id = app.current_tenant_id() AND g.id = s.grp
  LEFT JOIN public.company u ON u.tenant_id = g.tenant_id AND u.id = s.unit
  LEFT JOIN public.onehr_csf_budget_book b ON b.tenant_id = g.tenant_id AND b.group_id = s.grp AND b.company_id IS NOT DISTINCT FROM s.unit AND b.fy = year
  LEFT JOIN public.onehr_ye_person w ON w.tenant_id = b.tenant_id AND w.id = b.uploaded_by
  WHERE app.onehr_csf_budget_uploads(s.grp, s.unit, year)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_budget_slot(grp uuid, unit uuid, year integer, own_page boolean) RETURNS uuid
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
    RAISE EXCEPTION 'This Budget has already been agreed in the commitment signing, so it can''t be uploaded or replaced now. The super admin''s Reset clears it.' USING ERRCODE = '42501';
  END IF;
  RETURN slot;
END
$$;--> statement-breakpoint
-- An upload and a signature that waited for each other are told apart by when each had its turn, not by when it started.
ALTER TABLE public.onehr_csf_budget_book ALTER COLUMN uploaded_at SET DEFAULT clock_timestamp();--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_budget_put(grp uuid, unit uuid, year integer, own_page boolean, seen text, file_name text, page_count integer, data bytea, rev numeric, pat numeric, note text)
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
    NEW.agreed_at := clock_timestamp();
    IF EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id AND t.company_id IS NOT DISTINCT FROM NEW.company_id
      AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL AND t.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'You have already agreed the CSF plan; an agree is final.' USING ERRCODE = '42501';
    END IF;
    -- the seat changed hands: the earlier holder's agree no longer counts, and stays on record
    UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = 'The seat changed hands.'
      WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id AND t.company_id IS NOT DISTINCT FROM NEW.company_id AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL;
  ELSE
    NEW.signed_at := clock_timestamp(); NEW.user_id := app.current_user_id();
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
$$;--> statement-breakpoint
-- A freeze is never older than the signature that caused it (onehr_csf_frozen_by); updated_at still says which transaction froze the plan.
CREATE OR REPLACE FUNCTION app.onehr_csf_settle(grp uuid, year integer, actor integer, stamp_role text DEFAULT NULL, stamp_unit uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p record;
  ec record;
  no_bg boolean := app.onehr_csf_bg_skipped(grp, year);
  no_bu boolean;
  want text;
  dated integer;
  said text := CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END;
  own uuid := CASE stamp_role WHEN 'bu' THEN app.onehr_csf_plan_unit(grp, stamp_unit, year) END;
  mine boolean;
  approver uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), grp, year), 0));
  SELECT s.person_id INTO ec FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.company_id IS NULL AND s.fy = year AND s.role = 'ec' AND s.cleared_at IS NULL;
  FOR p IN SELECT g.id, g.company_id, g.status FROM app.onehr_csf_group_plans(grp, year) g WHERE g.status <> 'frozen' ORDER BY g.company_id LOOP
    -- a signature stamps its own unit, or every unit still open in its group; another unit moves only once the approver has signed
    mine := coalesce(CASE stamp_role WHEN 'bu' THEN p.company_id = own ELSE stamp_role IS NOT NULL AND (stamp_unit IS NULL OR p.company_id = stamp_unit) END, false);
    CONTINUE WHEN NOT mine AND ec.person_id IS NULL;
    -- a line being changed finishes first, so what is signed is what is frozen
    PERFORM 1 FROM public.onehr_csf_plan x WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id FOR UPDATE;
    -- a co-signed plan takes its BU CEO stamp from the last co-signer, not before
    IF mine AND (stamp_role <> 'bu' OR app.onehr_csf_bu_done(grp, p.company_id, year)) THEN
      UPDATE public.onehr_csf_plan x SET
        signed_bu_by = CASE stamp_role WHEN 'bu' THEN actor ELSE x.signed_bu_by END, signed_bu_at = CASE stamp_role WHEN 'bu' THEN now() ELSE x.signed_bu_at END,
        signed_gceo_by = CASE stamp_role WHEN 'gceo' THEN actor ELSE x.signed_gceo_by END, signed_gceo_at = CASE stamp_role WHEN 'gceo' THEN now() ELSE x.signed_gceo_at END,
        signed_ec_by = CASE stamp_role WHEN 'ec' THEN actor ELSE x.signed_ec_by END, signed_ec_at = CASE stamp_role WHEN 'ec' THEN now() ELSE x.signed_ec_at END,
        updated_at = now()
      WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
    END IF;
    no_bu := NOT app.onehr_csf_bu_step(grp, p.company_id, year);
    want := app.onehr_csf_restate(grp, year, p.id, actor);
    -- the approver's signature that counts for this unit: none while they owe it again
    approver := (SELECT c.user_id FROM app.onehr_csf_sign_counts(grp, p.company_id, year, 'ec') c);
    -- the approver's signature alone, with no CEO below to sign, freezes nothing; a unit with branches waits for theirs
    CONTINUE WHEN want <> 'signed' OR approver IS NULL OR (no_bg AND no_bu) OR NOT app.onehr_csf_branch_done(grp, p.company_id, year);
    UPDATE public.onehr_csf_action a SET original_start_on = a.start_on, original_end_on = a.end_on WHERE a.tenant_id = app.current_tenant_id() AND a.plan_id = p.id;
    GET DIAGNOSTICS dated = ROW_COUNT;
    UPDATE public.onehr_csf_kpi k SET target_signed = CASE WHEN k.target IS NULL THEN 0 ELSE 1 END WHERE k.tenant_id = app.current_tenant_id() AND k.plan_id = p.id;
    UPDATE public.onehr_csf_plan x SET status = 'frozen', frozen_by = approver, frozen_at = clock_timestamp(), frozen_gaps = NULL, updated_at = now() WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      VALUES (app.current_tenant_id(), actor, 'csf_plan_status', app.onehr_csf_plan_tag(p.id) || format(' · status: signed -> frozen · frozen by the commitment signing; %s action plan(s): start and end dates kept as their original dates', dated) || said);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_just_frozen() RETURNS TABLE (id integer, data jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, jsonb_build_object(
    'plan', jsonb_build_object('id', p.id, 'businessGroup', g.legal_name, 'company', c.legal_name, 'fy', p.fy, 'status', p.status,
      'signedBuAt', p.signed_bu_at, 'signedGceoAt', p.signed_gceo_at, 'signedEcAt', p.signed_ec_at),
    'facs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'number', f.number, 'name', f.name, 'weight', f.weight, 'groupStdFy', f.group_std_fy)
      ORDER BY f.sort, f.number), '[]') FROM public.onehr_csf_factor f WHERE f.tenant_id = p.tenant_id AND f.plan_id = p.id AND f.archived_at IS NULL),
    'kpis', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'factorId', k.factor_id, 'number', k.number, 'name', k.name, 'direction', k.direction, 'isGate', k.is_gate,
      'threshold', k.threshold, 'target', k.target, 'stretch', k.stretch, 'weight', k.weight, 'ownerUserId', k.owner_person_id, 'unit', k.unit, 'baseline', k.baseline,
      'definition', k.definition, 'sourceSystem', k.source_system, 'groupStdOrd', k.group_std_ord, 'baselineCheckedAt', k.baseline_checked_at,
      'groupUnitWeight', k.group_unit_weight, 'groupUnitOwn', k.group_unit_own::integer, 'ownerRoleText', k.owner_role_text)
      ORDER BY k.sort, k.number COLLATE "C"), '[]') FROM public.onehr_csf_kpi k
      WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.parent_kpi_id IS NULL AND k.archived_at IS NULL),
    'aps', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'factorId', a.factor_id, 'number', a.number, 'name', a.name, 'ownerUserId', a.owner_person_id,
      'startOn', a.start_on, 'endOn', a.end_on, 'kpiId', a.kpi_id, 'weight', a.weight) ORDER BY a.sort, a.id), '[]') FROM public.onehr_csf_action a
      WHERE a.tenant_id = p.tenant_id AND a.plan_id = p.id AND a.archived_at IS NULL),
    'inds', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'ownerUserId', i.owner_person_id, 'escalateToUserId', i.escalate_person_id)
      ORDER BY i.sort, i.id), '[]') FROM public.onehr_csf_indicator i WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id AND i.archived_at IS NULL),
    -- a KPI made of parts also carries the months of the parts that count
    'phased', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_array(coalesce(k.parent_kpi_id, k.id), m.month)), '[]') FROM public.onehr_csf_kpi k
      JOIN public.onehr_csf_kpi_month m ON m.tenant_id = k.tenant_id AND m.kpi_id = k.id AND m.plan_month IS NOT NULL
      WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.archived_at IS NULL AND (k.parent_kpi_id IS NULL OR k.part_role IN ('scored', 'total'))),
    'active', (SELECT coalesce(jsonb_agg(o.id), '[]') FROM public.onehr_ye_person o WHERE o.tenant_id = p.tenant_id AND o.left_at IS NULL AND (
      EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.archived_at IS NULL AND k.owner_person_id = o.id)
      OR EXISTS (SELECT 1 FROM public.onehr_csf_action a WHERE a.tenant_id = p.tenant_id AND a.plan_id = p.id AND a.archived_at IS NULL AND a.owner_person_id = o.id)
      OR EXISTS (SELECT 1 FROM public.onehr_csf_indicator i WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id AND i.archived_at IS NULL AND i.owner_person_id = o.id))))
  FROM public.onehr_csf_plan p JOIN public.company c ON c.tenant_id = p.tenant_id AND c.id = p.company_id
  JOIN public.company g ON g.tenant_id = c.tenant_id AND g.id = coalesce(c.parent_company_id, c.id)
  WHERE p.tenant_id = app.current_tenant_id() AND p.status = 'frozen' AND p.frozen_at >= now() AND p.updated_at = now() AND p.frozen_gaps IS NULL
  ORDER BY p.id
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_keep_gaps(plan integer, gaps jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  n integer;
  kept constant text := 'start and end dates kept as their original dates';
BEGIN
  IF gaps IS NULL OR jsonb_typeof(gaps) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(gaps) g
    WHERE CASE WHEN jsonb_typeof(g) = 'array' THEN jsonb_array_length(g) <> 2 OR jsonb_typeof(g -> 0) <> 'string' OR jsonb_typeof(g -> 1) <> 'string' ELSE true END) THEN
    RAISE EXCEPTION 'A frozen plan keeps its open gaps as pairs of code and line.' USING ERRCODE = '22023';
  END IF;
  n := jsonb_array_length(gaps);
  UPDATE public.onehr_csf_plan x SET frozen_gaps = gaps WHERE x.tenant_id = t AND x.id = plan AND x.status = 'frozen' AND x.frozen_at >= now() AND x.updated_at = now() AND x.frozen_gaps IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a plan frozen just now takes its open gaps, and only once.' USING ERRCODE = '42501'; END IF;
  IF n = 0 THEN RETURN; END IF;
  UPDATE public.onehr_ye_activity_log l SET detail = replace(l.detail, kept, kept || format('; frozen with %s open gap%s, listed on the signed copy', n, CASE WHEN n = 1 THEN '' ELSE 's' END))
    WHERE l.tenant_id = t AND l.id = (SELECT max(r.id) FROM public.onehr_ye_activity_log r WHERE r.tenant_id = t AND r.action = 'csf_plan_status'
      AND starts_with(r.detail, app.onehr_csf_plan_tag(plan) || ' · status: signed -> frozen'));
  IF NOT FOUND THEN RAISE EXCEPTION 'The freeze has no audit row to note its open gaps on.'; END IF;
END
$$;
