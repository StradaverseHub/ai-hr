-- OneHR: the bar above every page (planned-work notices and announcements). Kept in the notice table, not a second store.
-- A bar row is never published, so it never reaches the publish workflow or its messages. The app role cannot read or
-- write one directly; only the functions below can. Additive. Applies as the restricted owner. Carries no deployment authority.

ALTER TABLE public.notice
  ADD COLUMN bar text CHECK (bar IN ('work', 'announce')),
  ADD COLUMN bar_starts_at timestamptz,
  ADD COLUMN bar_ends_at timestamptz,
  ADD COLUMN bar_work_kind text CHECK (bar_work_kind IN ('upgrade', 'maintenance', 'data')),
  ADD COLUMN bar_closes boolean,
  ADD COLUMN bar_everyone boolean,
  ADD COLUMN bar_roles text[],
  ADD COLUMN bar_places text[],
  ADD COLUMN bar_ended_at timestamptz,
  ADD COLUMN bar_version integer NOT NULL DEFAULT 1;--> statement-breakpoint
ALTER TABLE public.notice ADD CONSTRAINT notice_bar_dates_check CHECK (bar IS NULL OR (
  published_at IS NULL AND archived_at IS NULL AND bar_starts_at IS NOT NULL AND bar_ends_at > bar_starts_at));--> statement-breakpoint
CREATE POLICY notice_bar_closed ON public.notice AS RESTRICTIVE FOR ALL TO ai_hr_app
  USING (bar IS NULL) WITH CHECK (bar IS NULL);--> statement-breakpoint

CREATE TABLE public.onehr_bar_hidden (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  app_user_id uuid NOT NULL REFERENCES public.app_user(id),
  notice_id uuid NOT NULL REFERENCES public.notice(id) ON DELETE CASCADE,
  hidden_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, app_user_id, notice_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_bar_hidden ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_bar_hidden FROM PUBLIC, ai_hr_app;--> statement-breakpoint

-- What a signed-in person's bar may draw from: running now or starting within the hour.
-- p_all is the super admin's list page: every bar row still to end.
CREATE FUNCTION app.onehr_bar(p_all boolean) RETURNS TABLE(
  id uuid, bar text, headline text, message text, starts_at timestamptz, ends_at timestamptz, work_kind text,
  closes boolean, everyone boolean, roles text[], places text[], version integer, hidden boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT n.id, n.bar, n.title, n.body, n.bar_starts_at, n.bar_ends_at, n.bar_work_kind, n.bar_closes, n.bar_everyone,
         n.bar_roles, n.bar_places, n.bar_version,
         EXISTS(SELECT 1 FROM public.onehr_bar_hidden h
                 WHERE h.tenant_id = n.tenant_id AND h.notice_id = n.id AND h.app_user_id = app.current_user_id())
    FROM public.notice n
   WHERE n.tenant_id = app.current_tenant_id() AND n.bar IS NOT NULL AND n.bar_ended_at IS NULL
     AND n.bar_ends_at > now() - interval '1 minute'
     AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id = app.current_user_id() AND u.tenant_id = n.tenant_id
                 AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
     AND CASE WHEN p_all THEN app.onehr_ye_super() ELSE n.bar_starts_at <= now() + interval '1 hour' END
   ORDER BY n.bar_starts_at, n.id
$$;--> statement-breakpoint

-- Super admin only. p_id null posts a new one; otherwise p_seen is the version the page showed.
CREATE FUNCTION app.onehr_bar_save(p_id uuid, p_seen integer, p_bar text, p_headline text, p_message text,
  p_starts timestamptz, p_ends timestamptz, p_work_kind text, p_closes boolean, p_everyone boolean, p_roles text[], p_places text[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE saved uuid;
BEGIN
  IF NOT app.onehr_ye_super() THEN RAISE EXCEPTION 'Not available' USING ERRCODE = '42501'; END IF;
  -- One posting at a time, so two planned-work notices cannot take the same time.
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr-bar:' || app.current_tenant_id()::text, 0));
  IF p_bar = 'work' AND EXISTS(SELECT 1 FROM public.notice n WHERE n.tenant_id = app.current_tenant_id() AND n.bar = 'work'
       AND n.bar_ended_at IS NULL AND n.id IS DISTINCT FROM p_id AND n.bar_starts_at < p_ends AND p_starts < n.bar_ends_at) THEN
    RAISE EXCEPTION 'onehr_bar.overlap' USING ERRCODE = '23P01';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.notice(tenant_id, title, body, start_on, end_on, created_by_user_id, bar, bar_starts_at, bar_ends_at,
      bar_work_kind, bar_closes, bar_everyone, bar_roles, bar_places)
    VALUES (app.current_tenant_id(), p_headline, p_message, (p_starts AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
      (p_ends AT TIME ZONE 'Asia/Kuala_Lumpur')::date, app.current_user_id(), p_bar, p_starts, p_ends,
      p_work_kind, p_closes, p_everyone, p_roles, p_places)
    RETURNING notice.id INTO saved;
  ELSE
    UPDATE public.notice n SET title = p_headline, body = p_message,
      start_on = (p_starts AT TIME ZONE 'Asia/Kuala_Lumpur')::date, end_on = (p_ends AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
      bar_starts_at = p_starts, bar_ends_at = p_ends, bar_work_kind = p_work_kind, bar_closes = p_closes,
      bar_everyone = p_everyone, bar_roles = p_roles, bar_places = p_places, bar_version = n.bar_version + 1
    WHERE n.id = p_id AND n.tenant_id = app.current_tenant_id() AND n.bar = p_bar AND n.bar_ended_at IS NULL
      AND n.bar_version = p_seen AND (p_bar = 'announce' OR n.bar_starts_at > now())
    RETURNING n.id INTO saved;
  END IF;
  RETURN saved;  -- null: the page was out of date
END $$;--> statement-breakpoint

CREATE FUNCTION app.onehr_bar_end(p_id uuid, p_seen integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT app.onehr_ye_super() THEN RAISE EXCEPTION 'Not available' USING ERRCODE = '42501'; END IF;
  UPDATE public.notice n SET bar_ended_at = now(), bar_version = n.bar_version + 1
   WHERE n.id = p_id AND n.tenant_id = app.current_tenant_id() AND n.bar IS NOT NULL AND n.bar_ended_at IS NULL
     AND n.bar_version = p_seen;
  RETURN FOUND;
END $$;--> statement-breakpoint

-- A person closes a planned-work notice for themselves, until the closing warning starts.
CREATE FUNCTION app.onehr_bar_hide(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.onehr_bar_hidden(tenant_id, app_user_id, notice_id)
  SELECT n.tenant_id, app.current_user_id(), n.id FROM public.notice n
   WHERE n.id = p_id AND n.tenant_id = app.current_tenant_id() AND n.bar = 'work'
     AND (NOT n.bar_closes OR now() < n.bar_starts_at - interval '10 minutes')
     AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id = app.current_user_id() AND u.tenant_id = n.tenant_id)
  ON CONFLICT DO NOTHING
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app.onehr_bar(boolean), app.onehr_bar_end(uuid, integer), app.onehr_bar_hide(uuid),
  app.onehr_bar_save(uuid, integer, text, text, text, timestamptz, timestamptz, text, boolean, boolean, text[], text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_bar(boolean), app.onehr_bar_end(uuid, integer), app.onehr_bar_hide(uuid),
  app.onehr_bar_save(uuid, integer, text, text, text, timestamptz, timestamptz, text, boolean, boolean, text[], text[]) TO ai_hr_app;
