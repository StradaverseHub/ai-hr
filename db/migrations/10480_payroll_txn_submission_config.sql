-- 10480 — Payroll > Transaction Submission: named configurations, Master Persons, payroll cycle and review by every
-- payroll administrator (board 6e7d2d2f, plan revision 2, stage 1). Appends to 10180 and 10210 (applied; never edited).
--
-- A. Configurations. payroll_txn_submission_config is a named set of permitted Pay Items (…_config_pay_item) and Master
--    Persons (…_config_master); its submitters and their ticked companies stay in payroll_txn_submitter_grant, which
--    gains config_id and is unique per configuration, login and company. What a submitter may key is a set of
--    (company, Pay Item) PAIRS worked out inside each configuration and then joined (app.payroll_txn_submit_items):
--    COMM for company A in one configuration and BONUS for company B in another never gives BONUS for company A.
--    A grant counts only while it AND its configuration are active.
-- B. Backfill. Existing grants of one company with the same Pay Items become one configuration with a neutral name (no
--    person's name). Every grant keeps its row, company and active flag, so each login has exactly the same
--    (company, Pay Item) pairs before and after. payroll_txn_submitter_pay_item is copied and then no longer read or
--    written; a later release drops it.
-- C. Who may change a configuration. A payroll administrator sees a configuration that holds one of their companies,
--    and may change it only when they administer EVERY company in it (app.payroll_txn_config_facts). For the others they
--    see a count, never a company or a person.
-- D. payroll_txn_submission_config_use records, when a submission is sent, which configurations gave its Pay Items,
--    with the configuration's name, Master Persons and permitted Pay Items at that moment. It is what a Master Person's
--    list reads, and it keeps a used configuration from being deleted (ON DELETE RESTRICT). Written only by the status
--    guard, at the moment of sending (app.payroll_txn_submission_record_use), so no code path can send without it.
--    Submissions sent before this migration are recorded once here, under the configuration their submitter's grant became.
-- E. Master Persons read named header columns through app.payroll_txn_master_submissions (reference, submitter, company,
--    month, cycle, status, sent date, number of rows). No row security is widened: the header row carries free text and
--    the rows carry amounts.
-- F. Payroll cycle. payroll_txn_submission.payroll_cycle_id (NULL = the regular payroll, as every earlier row).
--    app.payroll_txn_submission_cycles gives the service a company's active cycles and the status of the month's runs, for
--    a submitter ticked for the company or its payroll administrator; which run applies is decided by the one rule the
--    Individual Transaction writer uses (lib/payroll-collecting-run.ts), not here.
-- G. Review (owner, 22 Dec 2026): every payroll administrator of the company reviews; app.payroll_txn_review_company_ids()
--    now answers app.payroll_admin_company_ids(). payroll_txn_submission_reviewer rows only decide who is notified; with
--    none who can be told and review it, the company's payroll administrators are notified.
-- H. Separation of duties, in the guard whatever the application sends: a submitter takes no review action on their own
--    submission, and nobody reviews one that contains their own pay. Both are matched by person, whichever login or
--    employment is used.
--
-- Existing payroll tables are read, never changed (payroll_cycle gains only an incoming foreign key). Writers reviewed:
-- core/payroll-txn-submission.ts, core/payroll-txn-submission-config.ts, core/payroll-txn-submission-transfer.ts and
-- core/payroll-txn-submission-retention.ts. Applies as the restricted owner.

-- ── A. Configurations ──
CREATE TABLE public.payroll_txn_submission_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 120),
  description text CHECK (description IS NULL OR length(description) <= 500),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_config_identity_uq UNIQUE (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX payroll_txn_submission_config_name_uq ON public.payroll_txn_submission_config (tenant_id, lower(name));
--> statement-breakpoint
CREATE TABLE public.payroll_txn_submission_config_pay_item (
  config_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  component_id uuid NOT NULL REFERENCES public.pay_component(id),
  created_by uuid REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (config_id, component_id),
  CONSTRAINT payroll_txn_submission_config_pay_item_config_fk FOREIGN KEY (config_id, tenant_id)
    REFERENCES public.payroll_txn_submission_config (id, tenant_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE public.payroll_txn_submission_config_master (
  config_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  app_user_id uuid NOT NULL REFERENCES public.app_user(id),
  created_by uuid REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (config_id, app_user_id),
  CONSTRAINT payroll_txn_submission_config_master_config_fk FOREIGN KEY (config_id, tenant_id)
    REFERENCES public.payroll_txn_submission_config (id, tenant_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_config_master_user_idx ON public.payroll_txn_submission_config_master (tenant_id, app_user_id);
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submitter_grant ADD COLUMN config_id uuid;
--> statement-breakpoint

-- ── B. Backfill: one configuration per company and set of Pay Items. The id is derived from the group, so the three
-- statements name the same one. ──
INSERT INTO public.payroll_txn_submission_config (id, tenant_id, name, active, created_by, created_at, updated_by, updated_at)
SELECT g.config_id, g.tenant_id,
  btrim('Submission access ' || row_number() OVER (PARTITION BY g.tenant_id ORDER BY c.legal_name, g.company_id, g.config_id) || ' - ' || left(c.legal_name, 80)),
  true, g.created_by, g.created_at, g.created_by, g.created_at
FROM (
  SELECT md5('payroll-txn-submission-config:' || s.company_id::text || ':' || s.items)::uuid AS config_id, s.tenant_id, s.company_id,
    (array_agg(s.created_by ORDER BY s.created_at, s.id))[1] AS created_by, min(s.created_at) AS created_at
  FROM (SELECT x.id, x.tenant_id, x.company_id, x.created_by, x.created_at,
      coalesce((SELECT string_agg(i.component_id::text, ',' ORDER BY i.component_id) FROM public.payroll_txn_submitter_pay_item i WHERE i.grant_id = x.id), '') AS items
    FROM public.payroll_txn_submitter_grant x) s
  GROUP BY s.tenant_id, s.company_id, s.items
) g JOIN public.company c ON c.id = g.company_id;
--> statement-breakpoint
UPDATE public.payroll_txn_submitter_grant g SET config_id = md5('payroll-txn-submission-config:' || g.company_id::text || ':'
  || coalesce((SELECT string_agg(i.component_id::text, ',' ORDER BY i.component_id) FROM public.payroll_txn_submitter_pay_item i WHERE i.grant_id = g.id), ''))::uuid;
--> statement-breakpoint
INSERT INTO public.payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id, created_by, created_at)
SELECT DISTINCT ON (g.config_id, i.component_id) g.config_id, g.tenant_id, i.component_id, i.created_by, i.created_at
FROM public.payroll_txn_submitter_grant g JOIN public.payroll_txn_submitter_pay_item i ON i.grant_id = g.id
ORDER BY g.config_id, i.component_id, i.created_at, i.grant_id;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submitter_grant ALTER COLUMN config_id SET NOT NULL;
--> statement-breakpoint
-- NO ACTION: a configuration is deleted only after its grants, each of which needs its own company's administrator.
ALTER TABLE public.payroll_txn_submitter_grant ADD CONSTRAINT payroll_txn_submitter_grant_config_fk FOREIGN KEY (config_id, tenant_id)
  REFERENCES public.payroll_txn_submission_config (id, tenant_id);
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submitter_grant DROP CONSTRAINT payroll_txn_submitter_grant_uq;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submitter_grant ADD CONSTRAINT payroll_txn_submitter_grant_uq UNIQUE (tenant_id, config_id, app_user_id, company_id);
--> statement-breakpoint
-- The caller's own access (every definer below reads it by login).
CREATE INDEX payroll_txn_submitter_grant_user_idx ON public.payroll_txn_submitter_grant (tenant_id, app_user_id, company_id);
--> statement-breakpoint

-- ── D. The configurations a submission was sent under ──
CREATE TABLE public.payroll_txn_submission_config_use (
  submission_id uuid NOT NULL,
  round integer NOT NULL CHECK (round > 0),
  config_id uuid NOT NULL REFERENCES public.payroll_txn_submission_config(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  submitter_user_id uuid NOT NULL,
  config_name text NOT NULL,
  -- [{"userId","name"}] and [{"id","code","name"}] as they stood when it was sent; names are blanked by the retention pass.
  masters jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(masters) = 'array'),
  pay_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(pay_items) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (submission_id, round, config_id),
  CONSTRAINT payroll_txn_submission_config_use_submission_fk FOREIGN KEY (submission_id, tenant_id, company_id, submitter_user_id)
    REFERENCES public.payroll_txn_submission (id, tenant_id, company_id, submitted_by)
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_config_use_config_idx ON public.payroll_txn_submission_config_use (config_id, submission_id);
--> statement-breakpoint
-- What was sent before this migration: until now a login had one grant per company, so the configuration that grant became
-- is the one it was sent under. Recorded for its latest round, so a configuration with earlier submissions counts as used.
-- No Master Person existed. The Pay Items permitted at the time were not kept, so the list stays empty rather than showing
-- today's. A submission whose grant was removed since has no configuration to name.
INSERT INTO public.payroll_txn_submission_config_use (submission_id, round, config_id, tenant_id, company_id, submitter_user_id, config_name, created_at)
SELECT x.id, x.round, c.id, x.tenant_id, x.company_id, x.submitted_by, c.name, coalesce(x.submitted_at, x.created_at)
FROM public.payroll_txn_submission x
JOIN public.payroll_txn_submitter_grant g ON g.tenant_id = x.tenant_id AND g.app_user_id = x.submitted_by AND g.company_id = x.company_id
JOIN public.payroll_txn_submission_config c ON c.id = g.config_id
WHERE x.round > 0;
--> statement-breakpoint

-- ── F. The payroll cycle ──
ALTER TABLE public.payroll_txn_submission ADD COLUMN payroll_cycle_id uuid REFERENCES public.payroll_cycle(id);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_cycle_idx ON public.payroll_txn_submission (payroll_cycle_id) WHERE payroll_cycle_id IS NOT NULL;
--> statement-breakpoint

-- ── The caller's own access, active only while its configuration is ──
CREATE OR REPLACE FUNCTION app.payroll_txn_submit_company_ids() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT coalesce(array_agg(DISTINCT g.company_id ORDER BY g.company_id), '{}'::uuid[])
 FROM public.payroll_txn_submitter_grant g
 JOIN public.payroll_txn_submission_config c ON c.id = g.config_id AND c.tenant_id = g.tenant_id AND c.active
 WHERE g.tenant_id = app.current_tenant_id() AND g.app_user_id = app.current_user_id() AND g.active
$$;
--> statement-breakpoint
-- The (company, Pay Item) pairs the caller may submit on one company: worked out inside each configuration, then joined.
CREATE FUNCTION app.payroll_txn_submit_items(p_company uuid) RETURNS TABLE(component_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT DISTINCT i.component_id
 FROM public.payroll_txn_submitter_grant g
 JOIN public.payroll_txn_submission_config c ON c.id = g.config_id AND c.tenant_id = g.tenant_id AND c.active
 JOIN public.payroll_txn_submission_config_pay_item i ON i.config_id = c.id AND i.tenant_id = c.tenant_id
 WHERE g.tenant_id = app.current_tenant_id() AND g.app_user_id = app.current_user_id() AND g.active AND g.company_id = p_company
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submit_items(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submit_items(uuid) TO ai_hr_app;
--> statement-breakpoint
-- G. Every payroll administrator of a company reviews its submissions.
CREATE OR REPLACE FUNCTION app.payroll_txn_review_company_ids() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT app.payroll_admin_company_ids()
$$;
--> statement-breakpoint
-- 10180's employee lookup, unchanged but for who may ask: a login ticked for the company in an active configuration.
CREATE OR REPLACE FUNCTION app.payroll_txn_submitter_employees(p_company uuid, p_period text, p_term text, p_codes text[], p_ids uuid[], p_limit integer)
 RETURNS TABLE(employment_id uuid, employee_code text, display_name text, employed_in_period boolean, person_id uuid, period_end text,
   period_order text, period_start text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH caller AS (
   SELECT p_company AS company_id WHERE p_company = ANY (app.payroll_txn_submit_company_ids())
 ), month AS (
   SELECT to_date(p_period || '-01', 'YYYY-MM-DD') AS first_day,
          (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date AS last_day
   WHERE p_period ~ '^\d{4}-(0[1-9]|1[0-2])$'
 ), term AS (
   SELECT '%' || replace(replace(replace(btrim(p_term), '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pattern
   WHERE p_ids IS NULL AND p_codes IS NULL AND length(btrim(coalesce(p_term, ''))) BETWEEN 2 AND 100
 )
 SELECT e.id, e.employee_code, p.full_name,
        coalesce(m.first_day IS NOT NULL AND e.hired_on <= m.last_day AND (e.terminated_on IS NULL OR e.terminated_on >= m.first_day), false),
        e.person_id, (least(e.resignation_date, e.last_working_date, e.terminated_on))::text,
        to_char(e.created_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS'), e.hired_on::text
 FROM caller c
 JOIN public.employment e ON e.tenant_id = app.current_tenant_id() AND e.company_id = c.company_id
 JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
 LEFT JOIN month m ON true
 LEFT JOIN term t ON true
 WHERE (e.import_pending_attempt_id IS NULL OR app.import_marker_visible(e.import_pending_attempt_id))
   AND ((p_ids IS NOT NULL AND e.id = ANY (p_ids))
     OR (p_ids IS NULL AND p_codes IS NOT NULL AND e.employee_code = ANY (p_codes))
     OR (t.pattern IS NOT NULL AND (e.employee_code ILIKE t.pattern OR p.full_name ILIKE t.pattern)))
 ORDER BY e.employee_code COLLATE "C", e.id
 LIMIT CASE WHEN p_ids IS NULL AND p_codes IS NULL THEN least(greatest(coalesce(p_limit, 30), 1), 30)
            ELSE least(greatest(coalesce(p_limit, 2000), 1), 2000) END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_next_seq(p_year integer) RETURNS integer
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_tenant uuid := app.current_tenant_id();
BEGIN
 IF v_tenant IS NULL OR p_year IS NULL OR p_year < 2000 OR p_year > 2999 THEN RETURN NULL; END IF;
 IF cardinality(app.payroll_txn_submit_company_ids()) = 0 THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('payroll-txn-submission-ref:' || v_tenant::text || ':' || p_year::text, 0));
 RETURN (SELECT coalesce(max(s.ref_seq), 0) + 1 FROM public.payroll_txn_submission s WHERE s.tenant_id = v_tenant AND s.ref_year = p_year);
END $$;
--> statement-breakpoint

-- F. One company's active cycles and the month's runs (status, type and cycle only, oldest first), for a submitter ticked
-- for the company or its payroll administrator; no row for anyone else. No run id, name or total leaves this function,
-- and the screens are given only the resulting state.
CREATE FUNCTION app.payroll_txn_submission_cycles(p_company uuid, p_period text) RETURNS TABLE(cycles jsonb, runs jsonb)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'runType', c.run_type::text) ORDER BY c.sort_order, c.name, c.id)
     FROM public.payroll_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.company_id = p_company AND c.archived_at IS NULL), '[]'::jsonb),
   coalesce((SELECT jsonb_agg(jsonb_build_object('status', b.status::text, 'runType', b.run_type::text, 'payrollCycleId', b.payroll_cycle_id) ORDER BY b.created_at, b.id)
     FROM public.payroll_batch b WHERE b.tenant_id = app.current_tenant_id() AND b.company_id = p_company AND b.pay_period = p_period), '[]'::jsonb)
 WHERE p_company = ANY (app.payroll_txn_submit_company_ids()) OR p_company = ANY (app.payroll_admin_company_ids())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_cycles(uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_cycles(uuid, text) TO ai_hr_app;
--> statement-breakpoint
-- The names of payroll cycles a caller's lists show: those of the companies they administer payroll for, and those their own
-- submissions name (kept readable after their access ends). An id and a name; anything else asked for returns no row.
CREATE FUNCTION app.payroll_txn_submission_cycle_names(p_ids uuid[]) RETURNS TABLE(id uuid, name text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT c.id, c.name::text FROM public.payroll_cycle c
 WHERE c.tenant_id = app.current_tenant_id() AND c.id = ANY (p_ids)
   AND (c.company_id = ANY (app.payroll_admin_company_ids())
     OR EXISTS (SELECT 1 FROM public.payroll_txn_submission x WHERE x.payroll_cycle_id = c.id AND x.submitted_by = app.current_user_id()))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_cycle_names(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_cycle_names(uuid[]) TO ai_hr_app;
--> statement-breakpoint

-- ── C. What a payroll administrator may see and change ──
-- The configurations that hold a company the caller administers, with how many of their companies the caller does NOT
-- administer (a count only), whether the caller may change them (none outside) and whether a submission was sent under
-- them. A configuration that holds no company gives no access; it is shown to whoever created or last saved it and to an
-- administrator of every company, so it is never lost and never shown to another company's administrator.
CREATE FUNCTION app.payroll_txn_config_facts() RETURNS TABLE(config_id uuid, outside_companies integer, manageable boolean, used boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH me AS MATERIALIZED (
   SELECT app.current_tenant_id() AS tenant_id, app.current_user_id() AS user_id, app.payroll_admin_company_ids() AS ids
 ), wide AS MATERIALIZED (
   SELECT NOT EXISTS (SELECT 1 FROM public.company co WHERE co.tenant_id = me.tenant_id AND NOT (co.id = ANY (me.ids))) AS every FROM me
 ), held AS MATERIALIZED (
   SELECT g.config_id, (count(DISTINCT g.company_id) FILTER (WHERE NOT (g.company_id = ANY (me.ids))))::integer AS outside,
     bool_or(g.company_id = ANY (me.ids)) AS inside
   FROM public.payroll_txn_submitter_grant g JOIN me ON g.tenant_id = me.tenant_id GROUP BY g.config_id
 )
 SELECT c.id, coalesce(h.outside, 0), coalesce(h.outside, 0) = 0,
   EXISTS (SELECT 1 FROM public.payroll_txn_submission_config_use u WHERE u.config_id = c.id)
 FROM public.payroll_txn_submission_config c JOIN me ON c.tenant_id = me.tenant_id CROSS JOIN wide LEFT JOIN held h ON h.config_id = c.id
 WHERE cardinality(me.ids) > 0
   AND (h.inside OR (h.config_id IS NULL AND (wide.every OR c.created_by = me.user_id OR c.updated_by = me.user_id)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_config_facts() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_config_facts() TO ai_hr_app;
--> statement-breakpoint
-- The same answer as a set, for the row-security rules (asked once per statement; the argument is a constant).
CREATE FUNCTION app.payroll_txn_config_ids(p_manage boolean) RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT coalesce(array_agg(f.config_id), '{}'::uuid[]) FROM app.payroll_txn_config_facts() f WHERE f.manageable OR NOT p_manage
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_config_ids(boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_config_ids(boolean) TO ai_hr_app;
--> statement-breakpoint

-- ── D. Recording what a submission was sent under ──
-- Called only by the status guard below while the submitter sends (it writes nothing outside a trigger): one row for each
-- active configuration that ticks them for the company and permits a Pay Item the submission uses, for the round being sent.
-- Returns how many were written; none refuses the send. The guard holds the submission's row lock, and the row still reads
-- as it was before the change.
CREATE FUNCTION app.payroll_txn_submission_record_use(p_submission uuid) RETURNS integer
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.payroll_txn_submission; v_written integer;
BEGIN
 IF pg_trigger_depth() = 0 THEN RETURN 0; END IF;
 SELECT * INTO v_row FROM public.payroll_txn_submission x WHERE x.id = p_submission AND x.tenant_id = app.current_tenant_id()
   AND x.submitted_by = app.current_user_id() AND x.status IN ('draft','returned');
 IF NOT FOUND THEN RETURN 0; END IF;
 INSERT INTO public.payroll_txn_submission_config_use (submission_id, round, config_id, tenant_id, company_id, submitter_user_id, config_name, masters, pay_items)
 SELECT v_row.id, v_row.round + 1, c.id, v_row.tenant_id, v_row.company_id, v_row.submitted_by, c.name,
   coalesce((SELECT jsonb_agg(jsonb_build_object('userId', m.app_user_id, 'name', p.full_name) ORDER BY p.full_name, m.app_user_id)
     FROM public.payroll_txn_submission_config_master m JOIN public.app_user u ON u.id = m.app_user_id LEFT JOIN public.person p ON p.id = u.person_id
     WHERE m.config_id = c.id), '[]'::jsonb),
   coalesce((SELECT jsonb_agg(jsonb_build_object('id', pc.id, 'code', pc.code, 'name', pc.name) ORDER BY pc.code, pc.id)
     FROM public.payroll_txn_submission_config_pay_item i JOIN public.pay_component pc ON pc.id = i.component_id WHERE i.config_id = c.id), '[]'::jsonb)
 FROM public.payroll_txn_submitter_grant g
 JOIN public.payroll_txn_submission_config c ON c.id = g.config_id AND c.tenant_id = g.tenant_id AND c.active
 WHERE g.tenant_id = v_row.tenant_id AND g.app_user_id = v_row.submitted_by AND g.company_id = v_row.company_id AND g.active
   AND EXISTS (SELECT 1 FROM public.payroll_txn_submission_config_pay_item i WHERE i.config_id = c.id
     AND i.component_id IN (SELECT l.component_id FROM public.payroll_txn_submission_line l WHERE l.submission_id = v_row.id));
 GET DIAGNOSTICS v_written = ROW_COUNT;
 RETURN v_written;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_record_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_record_use(uuid) TO ai_hr_app;
--> statement-breakpoint

-- ── E. Master Persons ──
CREATE FUNCTION app.payroll_txn_coordinates() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.payroll_txn_submission_config_master m WHERE m.tenant_id = app.current_tenant_id() AND m.app_user_id = app.current_user_id())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_coordinates() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_coordinates() TO ai_hr_app;
--> statement-breakpoint
-- Whether Payroll > My Payroll Transaction Submission has anything for the caller: access to submit, a configuration they
-- coordinate, or submissions of their own (kept readable after their access ends). Asked by the navigation and the page.
CREATE FUNCTION app.payroll_txn_my_page_available() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT cardinality(app.payroll_txn_submit_company_ids()) > 0 OR app.payroll_txn_coordinates()
   OR EXISTS (SELECT 1 FROM public.payroll_txn_submission x WHERE x.tenant_id = app.current_tenant_id() AND x.submitted_by = app.current_user_id())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_my_page_available() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_my_page_available() TO ai_hr_app;
--> statement-breakpoint
-- The submissions sent under a configuration the caller is a Master Person of: these named columns and nothing else (no
-- description, reason, employee, Pay Item, amount or file). One keyset page, newest first (p_backwards: the page before
-- the cursor, oldest first), with the matching count capped at 2,001. A draft never appears: it was not sent.
CREATE FUNCTION app.payroll_txn_master_submissions(p_submission uuid, p_company uuid, p_period text, p_term text, p_statuses text[], p_cursor uuid,
   p_backwards boolean, p_limit integer)
 RETURNS TABLE(id uuid, reference text, submitter_name text, company_id uuid, company_name text, pay_period text, cycle_name text, status text,
   submitted_at timestamptz, row_count integer, created_at timestamptz, matched integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH sent AS (
   SELECT DISTINCT u.submission_id FROM public.payroll_txn_submission_config_master m
   JOIN public.payroll_txn_submission_config_use u ON u.config_id = m.config_id AND u.tenant_id = m.tenant_id
   JOIN public.payroll_txn_submission y ON y.id = u.submission_id AND y.round >= u.round
   WHERE m.tenant_id = app.current_tenant_id() AND m.app_user_id = app.current_user_id() AND (p_submission IS NULL OR u.submission_id = p_submission)
 ), population AS MATERIALIZED (
   SELECT x.id, x.created_at FROM sent JOIN public.payroll_txn_submission x ON x.id = sent.submission_id AND x.tenant_id = app.current_tenant_id()
   WHERE (p_company IS NULL OR x.company_id = p_company) AND (p_period IS NULL OR x.pay_period = p_period)
     AND (p_statuses IS NULL OR x.status = ANY (p_statuses))
     AND (p_term IS NULL OR x.reference ILIKE '%' || replace(replace(replace(p_term, '\', '\\'), '%', '\%'), '_', '\_') || '%')
 ), anchor AS (
   SELECT p.created_at, p.id FROM population p WHERE p.id = p_cursor
 ), page AS (
   SELECT p.id, p.created_at FROM population p LEFT JOIN anchor a ON true
   WHERE p_cursor IS NULL OR (CASE WHEN p_backwards THEN (p.created_at, p.id) > (a.created_at, a.id) ELSE (p.created_at, p.id) < (a.created_at, a.id) END)
   ORDER BY CASE WHEN p_backwards THEN p.created_at END, CASE WHEN p_backwards THEN p.id END, p.created_at DESC, p.id DESC
   LIMIT least(greatest(coalesce(p_limit, 25), 1), 2001)
 )
 SELECT x.id, x.reference, x.submitter_name, x.company_id, c.legal_name, x.pay_period, y.name, x.status, x.submitted_at,
   (SELECT count(*)::integer FROM public.payroll_txn_submission_line l WHERE l.submission_id = x.id), x.created_at,
   (SELECT count(*)::integer FROM (SELECT 1 FROM population LIMIT 2001) bounded)
 FROM page JOIN public.payroll_txn_submission x ON x.id = page.id JOIN public.company c ON c.id = x.company_id
 LEFT JOIN public.payroll_cycle y ON y.id = x.payroll_cycle_id
 ORDER BY CASE WHEN p_backwards THEN page.created_at END, CASE WHEN p_backwards THEN page.id END, page.created_at DESC, page.id DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_master_submissions(uuid, uuid, text, text, text[], uuid, boolean, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_master_submissions(uuid, uuid, text, text, text[], uuid, boolean, integer) TO ai_hr_app;
--> statement-breakpoint

-- ── G. Who is told ──
-- The caller's own logins: this one, and any other of the same person. Someone with two logins is one person, so what
-- they may not do under one they may not do under the other. A login without a person has only itself.
CREATE FUNCTION app.payroll_txn_own_logins() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT coalesce(array_agg(u.id), '{}'::uuid[]) FROM public.app_user u
 WHERE u.tenant_id = app.current_tenant_id() AND (u.id = app.current_user_id() OR u.person_id = (SELECT mine.person_id FROM public.app_user mine
   WHERE mine.id = app.current_user_id() AND mine.tenant_id = app.current_tenant_id()))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_own_logins() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_own_logins() TO ai_hr_app;
--> statement-breakpoint
-- The logins that administer payroll for a company, from the stored role grants a session's own grants are read from
-- (app.principal): HR administrator, system administrator or payroll partner of the company, of a company above it, or of
-- the whole group. Called only by the definers below; the application role may not execute it.
CREATE FUNCTION app.payroll_txn_payroll_admin_users(p_tenant uuid, p_company uuid) RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT DISTINCT u.id FROM public.role_assignment r JOIN public.app_user u ON u.id = r.app_user_id AND u.tenant_id = r.tenant_id
 WHERE r.tenant_id = p_tenant AND r.role::text IN ('hr_admin','super_admin','payroll_partner')
   AND (r.company_id IS NULL OR r.company_id = p_company OR app.is_company_descendant(p_company, r.company_id))
   AND NOT app.login_blocked(u.id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_payroll_admin_users(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
-- For the settings page: the people of one company who can be chosen for its notices (only they can open what they are
-- told about), to a payroll administrator of that company.
CREATE FUNCTION app.payroll_txn_company_payroll_admins(p_company uuid) RETURNS TABLE(app_user_id uuid, full_name text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT u.id, p.full_name::text FROM app.payroll_txn_payroll_admin_users(app.current_tenant_id(), p_company) a(id)
 JOIN public.app_user u ON u.id = a.id JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id AND p.voided_at IS NULL
 WHERE p_company = ANY (app.payroll_admin_company_ids()) ORDER BY p.full_name, u.id LIMIT 200
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_company_payroll_admins(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_company_payroll_admins(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 10180's notice recipients. Submitted and Resubmitted go to the payroll administrators chosen for the company's notices
-- (never the submitter, by login or as a person); when none of the chosen can be told and review it, to every payroll
-- administrator of the company, so a submission never waits unseen. Someone whose own pay is in it cannot review it.
-- Returned, Rejected and a transfer that changed the status go to the submitter and the Master Persons of the
-- configurations it was sent under. One statement per event.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_notice_recipients(p_event uuid) RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH ev AS MATERIALIZED (
   SELECT e.event_type, x.id AS submission_id, x.tenant_id, x.company_id, x.submitted_by,
     e.event_type IN ('payroll.txn-submission.submitted', 'payroll.txn-submission.resubmitted') AS sent,
     e.event_type IN ('payroll.txn-submission.returned', 'payroll.txn-submission.rejected')
       OR (e.event_type IN ('payroll.txn-submission.transferred', 'payroll.txn-submission.partly-transferred') AND (e.payload ->> 'notify') = 'true') AS decided
   FROM public.domain_event e JOIN public.payroll_txn_submission x ON x.id = e.aggregate_id AND x.tenant_id = e.tenant_id
   WHERE e.id = p_event AND e.tenant_id = app.current_tenant_id() AND e.aggregate_type = 'payroll-txn-submission'
 ), who AS (
   SELECT a.id AS user_id, EXISTS (SELECT 1 FROM public.payroll_txn_submission_reviewer r
       WHERE r.tenant_id = ev.tenant_id AND r.company_id = ev.company_id AND r.app_user_id = a.id) AS chosen, true AS reviewing
   FROM ev CROSS JOIN LATERAL app.payroll_txn_payroll_admin_users(ev.tenant_id, ev.company_id) a(id) WHERE ev.sent AND a.id <> ev.submitted_by
     AND NOT EXISTS (SELECT 1 FROM public.app_user other JOIN public.app_user sender ON sender.person_id = other.person_id
       WHERE other.id = a.id AND sender.id = ev.submitted_by)
   UNION ALL
   SELECT ev.submitted_by, true, false FROM ev WHERE ev.decided
   UNION ALL
   SELECT m.app_user_id, true, false FROM ev JOIN public.payroll_txn_submission_config_use u ON u.submission_id = ev.submission_id
     JOIN public.payroll_txn_submission_config_master m ON m.config_id = u.config_id AND m.tenant_id = ev.tenant_id WHERE ev.decided
 ), reached AS MATERIALIZED (
   SELECT w.chosen, w.reviewing AND NOT EXISTS (SELECT 1 FROM ev JOIN public.payroll_txn_submission_line l ON l.submission_id = ev.submission_id
       JOIN public.employment own ON own.id = l.employment_id WHERE own.person_id = u.person_id) AS can_review, target.id AS employment_id FROM who w
   JOIN public.app_user u ON u.id = w.user_id AND u.tenant_id = app.current_tenant_id() AND u.person_id IS NOT NULL
   CROSS JOIN LATERAL (SELECT e.id FROM public.employment e WHERE e.person_id = u.person_id AND e.tenant_id = u.tenant_id
     AND e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL
    ORDER BY (e.terminated_on IS NULL) DESC, e.hired_on DESC, e.id LIMIT 1) target
   WHERE NOT app.login_blocked(u.id)
 )
 SELECT DISTINCT r.employment_id FROM reached r
 WHERE r.chosen OR NOT EXISTS (SELECT 1 FROM reached c WHERE c.chosen AND c.can_review)
$$;
--> statement-breakpoint

-- ── H. Separation of duties ──
-- Whether a submission of a company the caller administers holds a row for the caller's own person, whichever employment
-- it names. False for anyone else, who could not review it either.
CREATE FUNCTION app.payroll_txn_submission_own_pay(p_submission uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.app_user u JOIN public.employment e ON e.person_id = u.person_id AND e.tenant_id = u.tenant_id
   JOIN public.payroll_txn_submission_line l ON l.employment_id = e.id AND l.submission_id = p_submission AND l.tenant_id = u.tenant_id
   WHERE u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id() AND l.company_id = ANY (app.payroll_admin_company_ids()))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_own_pay(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_own_pay(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The 10210 status machine, plus: the payroll month and cycle change only by the submitter while the submission is a draft
-- or returned; it is sent only under configurations that permit every Pay Item in it now (recorded in …_config_use); the
-- submitter, under whichever login, takes no review action on it; and none is taken by someone whose own pay is in it.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid := app.current_user_id(); v_ok boolean := false;
BEGIN
 IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.company_id <> OLD.company_id OR NEW.submitted_by <> OLD.submitted_by
    OR NEW.reference <> OLD.reference OR NEW.ref_year <> OLD.ref_year OR NEW.ref_seq <> OLD.ref_seq OR NEW.created_at <> OLD.created_at THEN
   RAISE EXCEPTION 'A submission''s identity cannot change.' USING ERRCODE = '42501';
 END IF;
 IF (NEW.pay_period <> OLD.pay_period OR NEW.payroll_cycle_id IS DISTINCT FROM OLD.payroll_cycle_id)
    AND NOT coalesce(v_user = OLD.submitted_by AND OLD.status IN ('draft','returned') AND NEW.status = OLD.status, false) THEN
   RAISE EXCEPTION 'The payroll month and cycle cannot be changed now.' USING ERRCODE = '42501';
 END IF;
 IF v_user IS NULL AND OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND NEW.status = OLD.status
    AND pg_catalog.pg_has_role(session_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE')
    AND pg_catalog.pg_has_role(current_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE') THEN
   RETURN NEW;
 END IF;
 IF OLD.purged_at IS NOT NULL OR NEW.purged_at IS NOT NULL THEN
   RAISE EXCEPTION 'This submission was removed under the retention rule.' USING ERRCODE = '42501';
 END IF;
 IF NEW.version <> OLD.version + 1 THEN
   RAISE EXCEPTION 'This submission changed since it was opened.' USING ERRCODE = '40001';
 END IF;
 IF v_user = OLD.submitted_by THEN
   v_ok := (OLD.status, NEW.status) IN (('draft','draft'),('draft','submitted'),('draft','withdrawn'),('returned','returned'),
     ('returned','resubmitted'),('submitted','withdrawn'),('resubmitted','withdrawn'));
   IF v_ok AND (OLD.status, NEW.status) IN (('draft','submitted'),('returned','resubmitted')) THEN
     IF NEW.round <> OLD.round + 1 OR app.payroll_txn_submission_record_use(OLD.id) = 0
        OR EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
          AND l.component_id NOT IN (SELECT i.component_id FROM app.payroll_txn_submit_items(OLD.company_id) i)) THEN
       RAISE EXCEPTION 'This submission holds a Pay Item that is not permitted for the company.' USING ERRCODE = '42501';
     END IF;
   ELSIF NEW.late IS DISTINCT FROM OLD.late OR NEW.cutoff_on IS DISTINCT FROM OLD.cutoff_on THEN
     v_ok := false;
   END IF;
 ELSIF OLD.company_id = ANY (app.payroll_txn_review_company_ids()) THEN
   v_ok := (OLD.status, NEW.status) IN (('submitted','in_review'),('resubmitted','in_review'),('in_review','returned'),
     ('in_review','rejected'),('in_review','confirmed'),('confirmed','confirmed'),('confirmed','transferred'),
     ('confirmed','partly_transferred'),('partly_transferred','partly_transferred'),('partly_transferred','transferred'))
     AND NEW.late IS NOT DISTINCT FROM OLD.late AND NEW.cutoff_on IS NOT DISTINCT FROM OLD.cutoff_on;
   IF v_ok AND OLD.submitted_by = ANY (app.payroll_txn_own_logins()) THEN
     RAISE EXCEPTION 'You sent this submission yourself.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND app.payroll_txn_submission_own_pay(OLD.id) THEN
     RAISE EXCEPTION 'This submission contains your own pay.' USING ERRCODE = '42501';
   END IF;
 END IF;
 IF NOT coalesce(v_ok, false) THEN
   RAISE EXCEPTION 'This change to the submission is not allowed.' USING ERRCODE = '42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- 10210's row guard, plus: a row never moves to another submission, and the submitter, under whichever login, never stamps
-- a transfer.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_line_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.payroll_txn_submission_line; v_status text; v_user uuid := app.current_user_id();
BEGIN
 IF TG_OP = 'DELETE' AND v_user IS NULL
    AND pg_catalog.pg_has_role(session_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission_line'::regclass), 'USAGE')
    AND pg_catalog.pg_has_role(current_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission_line'::regclass), 'USAGE') THEN
   RETURN OLD;
 END IF;
 IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
 IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.submission_id <> OLD.submission_id) THEN
   RAISE EXCEPTION 'A transaction row stays in its submission.' USING ERRCODE = '42501';
 END IF;
 SELECT s.status INTO v_status FROM public.payroll_txn_submission s WHERE s.id = v_row.submission_id FOR SHARE;
 IF TG_OP = 'UPDATE' AND v_status IN ('confirmed','partly_transferred') AND v_row.company_id = ANY (app.payroll_txn_review_company_ids())
    AND v_row.submitter_user_id <> ALL (app.payroll_txn_own_logins())
    AND (NEW.id, NEW.tenant_id, NEW.submission_id, NEW.company_id, NEW.submitter_user_id, NEW.line_no, NEW.employment_id, NEW.employee_code, NEW.employee_name, NEW.component_id,
         NEW.txn_date, NEW.unit, NEW.quantity, NEW.amount, NEW.remarks, NEW.source, NEW.import_row, NEW.created_at,
         NEW.duplicate_of_submission_id, NEW.duplicate_of_reference, NEW.duplicate_of_txn_id)
        IS NOT DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.submission_id, OLD.company_id, OLD.submitter_user_id, OLD.line_no, OLD.employment_id, OLD.employee_code, OLD.employee_name, OLD.component_id,
         OLD.txn_date, OLD.unit, OLD.quantity, OLD.amount, OLD.remarks, OLD.source, OLD.import_row, OLD.created_at,
         OLD.duplicate_of_submission_id, OLD.duplicate_of_reference, OLD.duplicate_of_txn_id)
    AND OLD.txn_id IS NULL THEN
   RETURN NEW;
 END IF;
 IF v_user = v_row.submitter_user_id AND v_status IN ('draft','returned')
    AND (TG_OP <> 'UPDATE' OR (NEW.txn_id IS NULL AND NEW.transferred_at IS NULL AND NEW.transfer_error IS NULL)) THEN
   IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'These transaction rows cannot be changed now.' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint

-- ── Grants and row security ──
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payroll_txn_submission_config TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.payroll_txn_submission_config_pay_item TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.payroll_txn_submission_config_master TO ai_hr_app;
--> statement-breakpoint
-- Written only while a submission is sent (app.payroll_txn_submission_record_use), never by the application.
GRANT SELECT ON public.payroll_txn_submission_config_use TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_config ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_read ON public.payroll_txn_submission_config FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(false))::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_insert ON public.payroll_txn_submission_config FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND created_by = (SELECT app.current_user_id())
   AND cardinality((SELECT app.payroll_admin_company_ids())::uuid[]) > 0);
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_update ON public.payroll_txn_submission_config FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_delete ON public.payroll_txn_submission_config FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_config_pay_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_pay_item_read ON public.payroll_txn_submission_config_pay_item FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(false))::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_pay_item_insert ON public.payroll_txn_submission_config_pay_item FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_pay_item_delete ON public.payroll_txn_submission_config_pay_item FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_config_master ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_master_read ON public.payroll_txn_submission_config_master FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(false))::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_master_insert ON public.payroll_txn_submission_config_master FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_master_delete ON public.payroll_txn_submission_config_master FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_config_use ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_config_use_read ON public.payroll_txn_submission_config_use FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint
-- A grant is written only into a configuration the caller may change, for a company the caller administers.
ALTER POLICY payroll_txn_submitter_grant_insert ON public.payroll_txn_submitter_grant
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
   AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
ALTER POLICY payroll_txn_submitter_grant_update ON public.payroll_txn_submitter_grant
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
   AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
   AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
ALTER POLICY payroll_txn_submitter_grant_delete ON public.payroll_txn_submitter_grant
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
   AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[]));
--> statement-breakpoint
-- A submission starts as a draft whatever the application sends (the guard above covers every later change).
ALTER POLICY payroll_txn_submission_insert ON public.payroll_txn_submission
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND submitted_by = (SELECT app.current_user_id())
   AND company_id = ANY ((SELECT app.payroll_txn_submit_company_ids())::uuid[]) AND status = 'draft' AND round = 0);
