-- The Executive Chairman's box: who holds the seat, what he does for his team, and the leaders added to his Talent Box.
-- Dated rows are ended, never deleted. Only the super admin reads or writes the tables; every other reader asks
-- app.onehr_chair_state(), which returns ids and switches only. Row security is not FORCEd here, as on the other tables
-- a definer function has to answer from for any signed-in request (17508).
CREATE TABLE public.performance_chair_seat (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  holder_employment_id uuid NOT NULL REFERENCES public.employment(id),
  valid_from date NOT NULL,
  valid_to date,
  created_by uuid NOT NULL REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES public.app_user(id),
  ended_at timestamptz,
  CONSTRAINT performance_chair_seat_dates CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT performance_chair_seat_end CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  -- One Chairman on any day.
  CONSTRAINT performance_chair_seat_one_holder EXCLUDE USING gist (tenant_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&)
);--> statement-breakpoint
CREATE INDEX performance_chair_seat_holder_idx ON public.performance_chair_seat (holder_employment_id);--> statement-breakpoint
-- What he does for his direct reports. No row = every switch off. They stay when the seat is emptied.
-- The delegate has no writer in the product: the column is read, and only a data step fills it.
CREATE TABLE public.performance_chair_team (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id),
  moderate boolean NOT NULL DEFAULT false,
  behalf boolean NOT NULL DEFAULT false,
  competency boolean NOT NULL DEFAULT false,
  plan boolean NOT NULL DEFAULT false,
  delegate_employment_id uuid REFERENCES public.employment(id),
  updated_by uuid REFERENCES public.app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE TABLE public.performance_chair_member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  kind text NOT NULL CHECK (kind IN ('gc', 'senior')),
  valid_from date NOT NULL,
  valid_to date,
  created_by uuid NOT NULL REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES public.app_user(id),
  ended_at timestamptz,
  CONSTRAINT performance_chair_member_dates CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT performance_chair_member_end CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CONSTRAINT performance_chair_member_once EXCLUDE USING gist (tenant_id WITH =, employment_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&)
);--> statement-breakpoint
CREATE INDEX performance_chair_member_employment_idx ON public.performance_chair_member (employment_id);--> statement-breakpoint
ALTER TABLE public.performance_chair_seat ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.performance_chair_team ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.performance_chair_member ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.performance_chair_seat, public.performance_chair_team, public.performance_chair_member FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.performance_chair_seat, public.performance_chair_member TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT (tenant_id, moderate, behalf, competency, plan, updated_by, updated_at), UPDATE (moderate, behalf, competency, plan, updated_by, updated_at)
  ON public.performance_chair_team TO ai_hr_app;--> statement-breakpoint
CREATE POLICY performance_chair_seat_super ON public.performance_chair_seat
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY performance_chair_team_super ON public.performance_chair_team
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY performance_chair_member_super ON public.performance_chair_member
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- A row starts today for an active employee of this tenant, and afterwards can only be ended.
CREATE FUNCTION app.onehr_chair_row_validate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; n jsonb := to_jsonb(NEW);
BEGIN
  IF TG_OP = 'UPDATE' THEN PERFORM app.onehr_dated_row_end_only(n, to_jsonb(OLD), '{}'::text[]); RETURN NEW; END IF;
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() OR NEW.created_by IS DISTINCT FROM app.current_user_id()
    OR NEW.ended_at IS NOT NULL OR NEW.valid_from <> today OR NEW.valid_to IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Executive Chairman row'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.employment e WHERE e.id = (n->>TG_ARGV[0])::uuid AND e.tenant_id = NEW.tenant_id
    AND (TG_ARGV[1] = 'any' OR e.terminated_on IS NULL OR e.terminated_on > today)) THEN
    RAISE EXCEPTION 'The person must be an active employee'; END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_row_validate() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE TRIGGER performance_chair_seat_validate BEFORE INSERT OR UPDATE ON public.performance_chair_seat
  FOR EACH ROW EXECUTE FUNCTION app.onehr_chair_row_validate('holder_employment_id', 'active');--> statement-breakpoint
-- 'any': someone who has left can still be moved to the other pill, which writes a new row.
CREATE TRIGGER performance_chair_member_validate BEFORE INSERT OR UPDATE ON public.performance_chair_member
  FOR EACH ROW EXECUTE FUNCTION app.onehr_chair_row_validate('employment_id', 'any');--> statement-breakpoint
DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['performance_chair_seat', 'performance_chair_team', 'performance_chair_member'] LOOP
    EXECUTE format('CREATE TRIGGER performance_provider_source_row_v1 BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.performance_provider_source_write_guard_v1()', relation_name);
    EXECUTE format('CREATE TRIGGER performance_provider_source_truncate_v1 BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION app.performance_provider_source_write_guard_v1()', relation_name);
  END LOOP;
END $$;--> statement-breakpoint
-- Someone who can hold the seat or stand in: still employed, and not an administrator account.
CREATE FUNCTION app.onehr_chair_seatable(wanted uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.employment e WHERE e.id = wanted AND e.tenant_id = app.current_tenant_id()
      AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
    AND NOT EXISTS(SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id()
      AND p.employment_id = wanted AND (p.role = 'admin' OR p.left_at IS NOT NULL))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_seatable(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The seat as it is now: a holder or delegate who has left reads as nobody; no delegate without a Chairman, and never himself.
CREATE FUNCTION app.onehr_chair_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH seat AS (
    SELECT s.holder_employment_id AS id FROM public.performance_chair_seat s
    WHERE s.tenant_id = app.current_tenant_id() AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      AND app.onehr_chair_seatable(s.holder_employment_id)
  ), team AS (SELECT * FROM public.performance_chair_team t WHERE t.tenant_id = app.current_tenant_id())
  SELECT jsonb_build_object(
    'chair', (SELECT id FROM seat),
    'delegate', (SELECT t.delegate_employment_id FROM team t, seat WHERE t.delegate_employment_id <> seat.id AND app.onehr_chair_seatable(t.delegate_employment_id)),
    'moderate', coalesce((SELECT moderate FROM team), false), 'behalf', coalesce((SELECT behalf FROM team), false),
    'competency', coalesce((SELECT competency FROM team), false), 'plan', coalesce((SELECT plan FROM team), false))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_state() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_state() TO ai_hr_app;
