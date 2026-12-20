-- Board 6c833a14 — Payroll Exclusion: the employees a company keeps in Personnel but does not pay through payroll for an
-- effective period. One fact owner, keyed to the EMPLOYMENT and the company (never the person or the login). An
-- exclusion covering a whole pay month takes the employee out of that month's payroll population
-- (core/payroll-employment-eligibility.ts payrollEmploymentPredicate); one starting or ending inside a month narrows the
-- paid window and the existing proration applies (core/payroll.ts generatePayslipsTx). The table starts empty: no
-- existing table, row, policy, function or grant changes, and no backfill.
--
-- effective_to is the INCLUSIVE last excluded day; NULL means until further notice. Removal is soft (removed_at,
-- removed_by, remove_reason); there is no DELETE grant, so who added, changed and removed a row stays on it, and every
-- change is also a domain event (payroll-exclusion.created / .updated / .removed).
--
-- Two live rows of one employment and company may not share a day (the gist rule below; '[]' because effective_to is
-- inclusive, and the 9999-12-31 sentinel because '[]' cannot take an infinite bound, the 0426 lesson). The service
-- also refuses a row that runs straight on from another (adjacent ranges), so a month is never covered by two
-- touching rows and "covers the whole month" stays a single-row EXISTS.
--
-- Row security (ADR 0181 decision 1): read and write only for a payroll administrator of the row's company, asked
-- ONCE per statement through app.payroll_admin_company_ids() (an uncorrelated sub-select, planned as an InitPlan),
-- never with the row's columns. Timing evidence: test/payroll-exclusion-8210-policy-timing.test.ts.
CREATE FUNCTION app.payroll_admin_company_ids() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN app.payroll_admin_claimed() THEN coalesce((
  SELECT array_agg(c.id ORDER BY c.id) FROM public.company c
  WHERE c.tenant_id=app.current_tenant_id() AND app.can_admin_payroll_for(c.id)),'{}'::uuid[]) ELSE '{}'::uuid[] END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_admin_company_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_admin_company_ids() TO ai_hr_app;
--> statement-breakpoint
CREATE TABLE public.payroll_exclusion(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 company_id uuid NOT NULL REFERENCES public.company(id),
 employment_id uuid NOT NULL REFERENCES public.employment(id),
 effective_from date NOT NULL,
 effective_to date,
 reason text NOT NULL,
 created_by uuid,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 updated_by uuid,
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 removed_at timestamp with time zone,
 removed_by uuid,
 remove_reason text,
 CONSTRAINT payroll_exclusion_company_tenant_fk FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id),
 CONSTRAINT payroll_exclusion_employment_tenant_fk FOREIGN KEY(employment_id,tenant_id) REFERENCES public.employment(id,tenant_id),
 CONSTRAINT payroll_exclusion_window CHECK(effective_to IS NULL OR effective_to>=effective_from),
 CONSTRAINT payroll_exclusion_reason CHECK(reason=btrim(reason) AND char_length(reason) BETWEEN 1 AND 500),
 CONSTRAINT payroll_exclusion_remove_reason CHECK(remove_reason IS NULL OR char_length(remove_reason) BETWEEN 1 AND 500),
 CONSTRAINT payroll_exclusion_removed CHECK(removed_at IS NOT NULL OR (removed_by IS NULL AND remove_reason IS NULL)),
 CONSTRAINT payroll_exclusion_no_overlap EXCLUDE USING gist(
  tenant_id WITH =,
  company_id WITH =,
  employment_id WITH =,
  daterange(effective_from,coalesce(effective_to,DATE '9999-12-31'),'[]') WITH &&
 ) WHERE (removed_at IS NULL)
);
--> statement-breakpoint
-- The payroll population's "covered for the whole month" EXISTS and the generation's window read, by employment.
CREATE INDEX payroll_exclusion_employment_live_idx ON public.payroll_exclusion(tenant_id,employment_id,company_id,effective_from)
 WHERE removed_at IS NULL;
--> statement-breakpoint
-- The Payroll Exclusion list (keyset by Effective From, newest first) and the run page's count, by company.
CREATE INDEX payroll_exclusion_company_list_idx ON public.payroll_exclusion(tenant_id,company_id,effective_from DESC,id DESC);
--> statement-breakpoint
ALTER TABLE public.payroll_exclusion ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.payroll_exclusion FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.payroll_exclusion FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON public.payroll_exclusion TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY payroll_exclusion_read ON public.payroll_exclusion FOR SELECT TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_exclusion_insert ON public.payroll_exclusion FOR INSERT TO ai_hr_app
 WITH CHECK(tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[])
  AND removed_at IS NULL AND created_by IS NOT DISTINCT FROM app.current_user_id());
--> statement-breakpoint
CREATE POLICY payroll_exclusion_update ON public.payroll_exclusion FOR UPDATE TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[]))
 WITH CHECK(tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[]));
