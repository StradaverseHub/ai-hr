-- OneHR AI readings worked out ahead: one small list of due jobs for the server's timer.
-- Ids, a kind, a state, attempts and times only. The application login cannot read or write it.
CREATE TABLE public.onehr_read_ahead_job (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind ~ '^[a-z_]{2,40}$'),
 review_id uuid NOT NULL,
 context_id uuid NOT NULL,
 reader_user_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed','skipped')),
 attempts integer NOT NULL DEFAULT 0,
 again boolean NOT NULL DEFAULT false,
 calls integer NOT NULL DEFAULT 0,
 calls_on date,
 queued_at timestamptz NOT NULL DEFAULT now(),
 due_at timestamptz NOT NULL DEFAULT now(),
 claimed_at timestamptz,
 claim uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tenant_id, kind, review_id, reader_user_id, context_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_read_ahead_job ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_read_ahead_job FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_read_ahead_job FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_read_ahead_job_tenant ON public.onehr_read_ahead_job
 USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id());--> statement-breakpoint

-- Runs inside the save's own transaction, and only where the server switched read-ahead on for it
-- (db/client.ts sets the marker). Its own block takes any failure, so the save is never lost to it. A held job row
-- is waited for only briefly, inside this function alone, so the save's own time limit is not reached here.
-- The readers are the people who moderate a KPI line, as each is now; the timer checks them again.
CREATE FUNCTION app.onehr_read_ahead_noted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='200ms' AS $$
DECLARE wanted uuid;
BEGIN
 IF current_setting('app.onehr_read_ahead', true) IS DISTINCT FROM '1' THEN RETURN NULL; END IF;
 BEGIN
  IF TG_OP = 'DELETE' THEN wanted := OLD.review_id; ELSE wanted := NEW.review_id; END IF;
  INSERT INTO onehr_read_ahead_job AS j (tenant_id, kind, review_id, context_id, reader_user_id)
  SELECT DISTINCT r.tenant_id, 'pm_lm', r.review_id, r.review_id, u.id
    FROM performance_onehr_review r
    JOIN employment s ON s.id = r.employment_id AND s.tenant_id = r.tenant_id
    CROSS JOIN LATERAL jsonb_array_elements(r.kpis) k
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_array_length(coalesce(k->'approvalChain','[]'::jsonb)) > 0
      THEN k->'approvalChain' ELSE jsonb_build_array(jsonb_build_object('employmentId', k->>'moderatorEmploymentId')) END) step
    JOIN employment m ON m.id = (step->>'employmentId')::uuid AND m.tenant_id = r.tenant_id AND m.person_id <> s.person_id
    JOIN app_user u ON u.person_id = m.person_id AND u.tenant_id = r.tenant_id AND u.archived_at IS NULL
   WHERE r.review_id = wanted AND r.tenant_id = app.current_tenant_id() AND r.results_submitted_at IS NOT NULL
  ON CONFLICT (tenant_id, kind, review_id, reader_user_id, context_id) DO UPDATE SET
   state = CASE WHEN j.state = 'running' THEN 'running' ELSE 'queued' END,
   again = (j.state = 'running'), attempts = 0, queued_at = now(), due_at = now(), updated_at = now();
 EXCEPTION WHEN OTHERS THEN NULL;
 END;
 RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_noted() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_review AFTER UPDATE OF kpis, results_submitted_at ON public.performance_onehr_review
 FOR EACH ROW WHEN (OLD.kpis IS DISTINCT FROM NEW.kpis OR OLD.results_submitted_at IS DISTINCT FROM NEW.results_submitted_at)
 EXECUTE FUNCTION app.onehr_read_ahead_noted();--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_file AFTER INSERT OR UPDATE OR DELETE ON public.performance_attachment
 FOR EACH ROW EXECUTE FUNCTION app.onehr_read_ahead_noted();
