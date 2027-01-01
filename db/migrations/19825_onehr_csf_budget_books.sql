-- OneHR CSF: the Budget on file for a unit or a group, and what a Reset of the signing does to its figures.
-- Source: OneHR, source_module (csf_budget_docs, tick_companies), source_module_admin (budget_agreed), source_module_commit (budget_figures_clear, reopen, reset_signing),
-- source_module_docedit (budget_snapshot, budget_version), source_module_commit_routes (_may_read_doc).

-- One Budget a unit and year; no company = the group's own. The file is kept outside the database under stored_name; `lines` are the one-page figures.
CREATE TABLE public.onehr_csf_budget_book (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  group_id uuid NOT NULL REFERENCES public.company(id),
  company_id uuid REFERENCES public.company(id),
  fy integer NOT NULL,
  stored_name text NOT NULL CHECK (btrim(stored_name) <> ''),
  original_name text,
  size integer,
  pages integer,
  sha256 text,
  uploaded_by integer,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  rev_m numeric,
  pat_m numeric,
  figures_note text,
  lines jsonb,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, uploaded_by) REFERENCES public.onehr_ye_person (tenant_id, id)
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_budget_book_one ON public.onehr_csf_budget_book (tenant_id, group_id, company_id, fy) NULLS NOT DISTINCT;--> statement-breakpoint
-- Every change to a Budget, old and new. A row is only ever added; it names the unit, not the book, so it outlives the file.
CREATE TABLE public.onehr_csf_budget_history (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  group_id uuid NOT NULL REFERENCES public.company(id),
  company_id uuid REFERENCES public.company(id),
  fy integer NOT NULL,
  source text NOT NULL CHECK (btrim(source) <> ''),
  title text NOT NULL,
  before jsonb,
  after jsonb,
  reason text,
  by_person integer,
  by_user uuid REFERENCES public.app_user(id),
  made_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, by_person) REFERENCES public.onehr_ye_person (tenant_id, id),
  CHECK (source <> 'budget_reopen' OR btrim(coalesce(reason, '')) <> '')
);--> statement-breakpoint
CREATE INDEX onehr_csf_budget_history_unit ON public.onehr_csf_budget_history (tenant_id, group_id, company_id, fy);--> statement-breakpoint
ALTER TABLE public.onehr_csf_budget_book ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_budget_history ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_budget_book, public.onehr_csf_budget_history FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_csf_budget_history_keep() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'The history of a Budget is final.' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
CREATE TRIGGER onehr_csf_budget_history_keep BEFORE UPDATE OR DELETE ON public.onehr_csf_budget_history FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_budget_history_keep();--> statement-breakpoint

-- Who opens a Budget (source: _may_read_doc): the super admin; a unit's by whoever signs or agrees to the plan it belongs to, and by the unit's own BU CEO;
-- the group's own by its BG CEO and the Group approver. Never by an admin role, a coordinator or a contributor.
CREATE FUNCTION app.onehr_csf_budget_reads(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_csf_flag('onehr_csf') AND (app.onehr_ye_super()
    OR EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = app.current_tenant_id() AND p.company_id = unit AND p.fy = year AND p.id = ANY (app.onehr_csf_signer_plans()))
    OR app.onehr_csf_flag('onehr_csf_seats') AND app.onehr_csf_signer() IS NOT NULL
      AND CASE WHEN unit IS NULL THEN EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year)) ELSE app.onehr_csf_plan_unit(grp, unit, year) IS NOT NULL END
      AND (coalesce(app.onehr_csf_signer() = app.onehr_csf_approver(), false) OR app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bg_ceo', grp))
        OR unit IS NOT NULL AND app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bu_ceo', unit))))
$$;--> statement-breakpoint
-- True once a Budget is locked (source: budget_agreed). A unit's: any agree on its plan, a co-signer's included; or, once a Budget is on file, a final plan.
-- The group's own: every plan final. Either: the BG CEO's group agree or the Group approver's signature, when made after that Budget was on file.
CREATE FUNCTION app.onehr_csf_budget_agreed(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH pc AS MATERIALIZED (SELECT coalesce(app.onehr_csf_plan_unit(grp, unit, year), unit) AS id WHERE unit IS NOT NULL),
  book AS MATERIALIZED (SELECT b.uploaded_at FROM public.onehr_csf_budget_book b
    WHERE b.tenant_id = app.current_tenant_id() AND b.group_id = grp AND b.company_id IS NOT DISTINCT FROM unit AND b.fy = year),
  plan AS MATERIALIZED (SELECT p.status FROM app.onehr_csf_group_plans(grp, year) p WHERE unit IS NULL OR p.company_id = (SELECT pc.id FROM pc))
  SELECT EXISTS (SELECT 1 FROM public.onehr_csf_tick t, pc WHERE t.tenant_id = app.current_tenant_id() AND t.group_id = grp AND t.fy = year AND t.cleared_at IS NULL
      AND (t.company_id = pc.id OR t.company_id IN (SELECT s.member_company_id FROM public.onehr_csf_cosigner s WHERE s.tenant_id = t.tenant_id AND s.group_id = grp AND s.plan_company_id = pc.id)))
    OR EXISTS (SELECT 1 FROM book) AND EXISTS (SELECT 1 FROM plan) AND NOT EXISTS (SELECT 1 FROM plan WHERE plan.status <> 'frozen')
    OR EXISTS (SELECT 1 FROM public.onehr_csf_tick t, book WHERE t.tenant_id = app.current_tenant_id() AND t.group_id = grp AND t.fy = year AND t.company_id IS NULL
      AND t.cleared_at IS NULL AND t.agreed_at >= book.uploaded_at)
    OR EXISTS (SELECT 1 FROM public.onehr_csf_sign s, book WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.company_id IS NULL
      AND s.role = 'ec' AND s.cleared_at IS NULL AND s.signed_at >= book.uploaded_at)
$$;--> statement-breakpoint
-- A Budget's fields as its history keeps them (source: budget_snapshot).
CREATE FUNCTION app.onehr_csf_budget_snapshot(b public.onehr_csf_budget_book) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('original_name', b.original_name, 'size', b.size, 'pages', b.pages, 'sha256', b.sha256, 'rev_m', b.rev_m, 'pat_m', b.pat_m,
    'figures_note', b.figures_note, 'figures', b.lines)
$$;--> statement-breakpoint
-- Clears the Revenue and PAT of these Budgets, with the old and new kept (source: budget_figures_clear). The file and its one-page lines stay; a Budget with
-- no figures is left as it is. Called by the Reset only.
CREATE FUNCTION app.onehr_csf_budget_clear(ids integer[], why text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  actor integer := app.onehr_csf_signer();
  was public.onehr_csf_budget_book;
  is_now public.onehr_csf_budget_book;
BEGIN
  FOR was IN SELECT * FROM public.onehr_csf_budget_book b WHERE b.tenant_id = me AND b.id = ANY (ids) AND (b.rev_m IS NOT NULL OR b.pat_m IS NOT NULL) ORDER BY b.id FOR UPDATE LOOP
    UPDATE public.onehr_csf_budget_book b SET rev_m = NULL, pat_m = NULL, figures_note = 'reopened' WHERE b.tenant_id = me AND b.id = was.id RETURNING * INTO is_now;
    INSERT INTO public.onehr_csf_budget_history (tenant_id, group_id, company_id, fy, source, title, before, after, reason, by_person, by_user)
      VALUES (me, was.group_id, was.company_id, was.fy, 'budget_reopen', 'Reopened: Revenue and PAT cleared', app.onehr_csf_budget_snapshot(was), app.onehr_csf_budget_snapshot(is_now), why, actor, app.current_user_id());
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      VALUES (me, actor, 'csf_doc_version', app.onehr_csf_sign_subject(was.group_id, was.company_id, was.fy) || ' · Budget reopened: Revenue and PAT cleared · reason: ' || why
        || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_budget_history_keep(), app.onehr_csf_budget_reads(uuid, uuid, integer), app.onehr_csf_budget_agreed(uuid, uuid, integer),
  app.onehr_csf_budget_snapshot(public.onehr_csf_budget_book), app.onehr_csf_budget_clear(integer[], text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_budget_reads(uuid, uuid, integer) TO ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_budget_book, public.onehr_csf_budget_history TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_budget_book_read ON public.onehr_csf_budget_book FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND app.onehr_csf_budget_reads(group_id, company_id, fy));--> statement-breakpoint
CREATE POLICY onehr_csf_budget_history_read ON public.onehr_csf_budget_history FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()) AND (SELECT app.onehr_csf_flag('onehr_csf')));--> statement-breakpoint

-- The Reset, as 19820 left it, and the Budgets it unlocks.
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
      who := who || (CASE k WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END || coalesce(' person:' || (before ->> k), ''));
    ELSIF pu IS NOT NULL AND k ~ '^bu:[0-9a-f-]{36}$' THEN
      co := substr(k, 4)::uuid;
      IF co <> pu AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s WHERE s.tenant_id = me AND s.plan_company_id = pu AND s.member_company_id = co) THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      agreed := EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id = co AND t.fy = year AND t.role = 'bu' AND t.cleared_at IS NULL);
      IF app.onehr_csf_signed(grp, co, year, 'bu') THEN PERFORM app.onehr_csf_reopen(grp, co, year, 'bu', why, actor);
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
-- What its rules read, as 19817 left it, and the Budgets on file.
CREATE OR REPLACE FUNCTION app.onehr_csf_reset_world(grp uuid, year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'agreed', (SELECT coalesce(jsonb_object_agg(t.id, t.agreed_at AT TIME ZONE 'UTC'), '{}') FROM public.onehr_csf_tick t WHERE t.tenant_id = app.current_tenant_id() AND t.group_id = grp AND t.fy = year AND t.cleared_at IS NULL),
    'signed', (SELECT coalesce(jsonb_object_agg(s.id, s.signed_at AT TIME ZONE 'UTC'), '{}') FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL),
    'plans', (SELECT coalesce(jsonb_object_agg(p.id, jsonb_build_object('at', p.frozen_at AT TIME ZONE 'UTC', 'rebaselined', p.rebaselined_at AT TIME ZONE 'UTC', 'has', to_jsonb(app.onehr_csf_checkin_has(p.id)),
      'by', (SELECT min(s.person_id) FROM public.onehr_csf_sign s WHERE s.tenant_id = p.tenant_id AND s.group_id = grp AND s.fy = year AND s.role = 'ec' AND s.cleared_at IS NULL AND s.user_id = p.frozen_by))), '{}')
      FROM app.onehr_csf_group_plans(grp, year) p),
    'books', (SELECT coalesce(jsonb_agg(jsonb_build_object('unit', b.company_id, 'uploaded', b.uploaded_at AT TIME ZONE 'UTC', 'figures', b.rev_m IS NOT NULL OR b.pat_m IS NOT NULL) ORDER BY b.id), '[]')
      FROM public.onehr_csf_budget_book b WHERE b.tenant_id = app.current_tenant_id() AND b.group_id = grp AND b.fy = year))
  WHERE app.onehr_ye_super() AND grp = ANY (app.onehr_csf_sign_groups())
$$;
