-- The nightly catch-up of OneHR's copy with Personnel's facts, and the one open line for each person it could not move.
-- The functions are the nightly run's alone (its own connection): nothing here is granted to the app role but the admin's read.
CREATE TABLE public.onehr_ye_profile_refusal (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id bigint GENERATED ALWAYS AS IDENTITY,
  person_id integer NOT NULL,
  words text NOT NULL CHECK (btrim(words) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_ye_profile_refusal_open ON public.onehr_ye_profile_refusal (tenant_id, person_id) WHERE cleared_at IS NULL;--> statement-breakpoint
ALTER TABLE public.onehr_ye_profile_refusal ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_profile_refusal FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_ye_profile_refusal TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_profile_refusal_admin ON public.onehr_ye_profile_refusal FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid)));--> statement-breakpoint

-- Everyone whose copy in OneHR differs from Personnel's facts today. A company tree without a top is left out.
CREATE FUNCTION app.onehr_profile_behind() RETURNS TABLE(employment_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.employment_id FROM (SELECT DISTINCT p.employment_id FROM public.onehr_ye_person p
      WHERE p.tenant_id = app.current_tenant_id() AND p.employment_id IS NOT NULL AND p.left_at IS NULL AND p.role <> 'admin') x
    CROSS JOIN LATERAL (SELECT app.onehr_profile_facts(x.employment_id) AS f OFFSET 0) f
    CROSS JOIN LATERAL (SELECT max(c->>'name') FILTER (WHERE c->>'id' = f.f->>'companyId') AS unit, max(c->>'name') FILTER (WHERE c->>'parentId' IS NULL) AS grp
      FROM jsonb_array_elements(f.f->'companies') c) n
  WHERE f.f IS NOT NULL AND n.grp IS NOT NULL
    AND f.f->'old' IS DISTINCT FROM (f.f->'new') || jsonb_build_object('businessGroup', n.grp, 'company', n.unit)
  ORDER BY x.employment_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_behind() FROM PUBLIC;--> statement-breakpoint

-- One open line a person: the same words again write nothing, other words replace it. TRUE when a line was written.
CREATE FUNCTION app.onehr_profile_note_refusal(p_employment uuid, p_words text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  who integer;
BEGIN
  SELECT p.id INTO who FROM public.onehr_ye_person p WHERE p.tenant_id = t AND p.employment_id = p_employment AND p.left_at IS NULL AND p.role <> 'admin'
    ORDER BY p.id LIMIT 1 FOR UPDATE;
  IF who IS NULL OR EXISTS (SELECT 1 FROM public.onehr_ye_profile_refusal r WHERE r.tenant_id = t AND r.person_id = who AND r.cleared_at IS NULL AND r.words = p_words) THEN
    RETURN false;
  END IF;
  UPDATE public.onehr_ye_profile_refusal SET cleared_at = now() WHERE tenant_id = t AND person_id = who AND cleared_at IS NULL;
  INSERT INTO public.onehr_ye_profile_refusal (tenant_id, person_id, words) VALUES (t, who, p_words);
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_note_refusal(uuid,text) FROM PUBLIC;--> statement-breakpoint

-- At the end of a full pass: every line but those of the people still refused or not reached tonight is cleared.
CREATE FUNCTION app.onehr_profile_settle_refusals(p_still uuid[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  n integer;
BEGIN
  UPDATE public.onehr_ye_profile_refusal r SET cleared_at = now() WHERE r.tenant_id = t AND r.cleared_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = t AND p.id = r.person_id AND p.employment_id = ANY (coalesce(p_still, '{}')));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_settle_refusals(uuid[]) FROM PUBLIC;--> statement-breakpoint

-- A change that goes through by day clears the person's line at once.
CREATE FUNCTION app.onehr_profile_refusal_done() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.onehr_ye_profile_refusal SET cleared_at = now() WHERE tenant_id = NEW.tenant_id AND person_id = NEW.person_id AND cleared_at IS NULL;
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_refusal_done() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_ye_profile_refusal_done AFTER INSERT ON public.onehr_ye_profile_follow FOR EACH ROW EXECUTE FUNCTION app.onehr_profile_refusal_done();
