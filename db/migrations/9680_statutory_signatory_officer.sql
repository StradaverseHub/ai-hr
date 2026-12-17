-- Board 3c2cbc4e plan revision 1 (16 December 2026): the authorised signatory of a company's statutory body.
-- Allocated 9680 by the staging release coordinator (docs/MIGRATION-ALLOCATION.md). Applies as the restricted owner.
--
-- A company's signatory (company_statutory_authority.signatory_person_id) may now be an active employee of any company
-- the administrator manages, for example a group director employed by a sister company. Every statutory form prints
-- that person's name, IC and position (Jawatan), and today each reader found the position only from a job in the SAME
-- company, under the caller's row security, so a cross-company signatory printed a blank position (and, for an
-- administrator of the filing company only, a blank name). This migration adds the one owner of that answer and
-- points app.ea_signatory at it; the TypeScript form readers call the bounded projection (core/statutory-signatory.ts).
--
-- 1. app.statutory_signatory_officer(company, person): THE one owner, private. Name, IC, e-mail and position of one
--    person as the signatory of one company: the position of their current assignment in THAT company first (the
--    exact rule app.ea_signatory used since 0499), otherwise of their current active assignment in any company of the
--    tenant; blank when they hold none. It also says which employment describes them (an active one first, this
--    company's first, the latest hire first) and whether they still hold an active employment (terminated_on null,
--    the meaning "active" has everywhere else). Owner only: neither PUBLIC nor ai_hr_app may execute it, so it is
--    reachable only through the two bounded definers below. It calls no access function.
-- 2. app.statutory_signatory_officers(company): the request-callable projection. One row per body of that company
--    whose configuration names a signatory, and only when the caller administers payroll for the company, which is
--    company_statutory_authority's own read rule (0276: app.can_admin_payroll_for), asked once per statement through
--    app.payroll_admin_company_ids() (8210, an uncorrelated sub-select planned as an InitPlan). It discloses to that
--    administrator what the forms they may already print show: the saved signatory's name, IC, e-mail and position,
--    plus the Employee ID and company of the employment that describes them and whether they are still active.
--    Nothing about anyone who is not a saved signatory.
-- 3. app.ea_signatory (latest body 0698): the same signature, result, self/effective-year authorization and paying
--    company rule, unchanged; only the officer comes from (1), so a cross-company signatory now prints a position.
--    The predecessor is pinned (owner, language, security, volatility, search path, result, body md5) and its
--    attributes and privileges are asserted unchanged afterwards.
--
-- No table, column, constraint, policy, index or data changes; no writer is affected. Grants: (1) REVOKE ALL FROM
-- PUBLIC and ai_hr_app (owner only); (2) REVOKE ALL FROM PUBLIC, GRANT EXECUTE TO ai_hr_app; (3) keeps 0499's ACL (asserted).
-- CREATE OR REPLACE takes a row lock on the function's catalogue row only; lock_timeout bounds it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TEMP TABLE ea_signatory_9680 ON COMMIT DROP AS
 SELECT p.oid, p.proacl::text AS acl, p.proconfig::text AS config FROM pg_catalog.pg_proc p
 WHERE p.oid = pg_catalog.to_regprocedure('app.ea_signatory(uuid,uuid,text)');
--> statement-breakpoint
DO $preimage$
DECLARE observed pg_catalog.pg_proc%ROWTYPE;
BEGIN
 IF (SELECT count(*) FROM ea_signatory_9680) <> 1 THEN
  RAISE EXCEPTION 'app.ea_signatory is missing' USING ERRCODE = '55000';
 END IF;
 SELECT * INTO observed FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure('app.ea_signatory(uuid,uuid,text)');
 IF observed.proowner <> current_user::regrole OR NOT observed.prosecdef OR observed.provolatile <> 's'
  OR NOT observed.proretset OR observed.prorettype <> 'record'::regtype
  OR observed.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp']
  OR observed.prolang <> (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'sql')
  OR pg_catalog.md5(observed.prosrc) IS DISTINCT FROM '4ab009f74b94965e01369c98687cf937'
 THEN
  RAISE EXCEPTION 'Unexpected app.ea_signatory predecessor (0698); review before restating it' USING ERRCODE = '55000';
 END IF;
 IF pg_catalog.to_regprocedure('app.statutory_signatory_officer(uuid,uuid)') IS NOT NULL
  OR pg_catalog.to_regprocedure('app.statutory_signatory_officers(uuid)') IS NOT NULL THEN
  RAISE EXCEPTION 'The statutory signatory officer functions already exist' USING ERRCODE = '55000';
 END IF;
END $preimage$;
--> statement-breakpoint
CREATE FUNCTION app.statutory_signatory_officer(p_company_id uuid, p_person_id uuid)
RETURNS TABLE(officer_name text, officer_ic text, officer_email text, officer_position text, employee_code text,
  employment_company_id uuid, employment_company_name text, same_company boolean, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT sp.full_name, st.ic_number, sp.primary_email, title.title, job.employee_code,
    job.company_id, job.legal_name, COALESCE(job.company_id = co.id, false), COALESCE(job.active, false)
  FROM public.company co
  JOIN public.person sp ON sp.id = p_person_id AND sp.tenant_id = co.tenant_id
  LEFT JOIN public.employee_statutory_my st ON st.person_id = sp.id AND st.tenant_id = sp.tenant_id
  -- The position: this company's current assignment first (app.ea_signatory's rule since 0499), otherwise the
  -- person's current active assignment anywhere in the tenant, each as of today in Malaysia.
  LEFT JOIN LATERAL (
    SELECT pos.title
    FROM public.employment se
    JOIN public.assignment a ON a.employment_id = se.id AND a.tenant_id = se.tenant_id
    JOIN public.position pos ON pos.id = a.position_id AND pos.tenant_id = se.tenant_id
    WHERE se.person_id = sp.id AND se.tenant_id = co.tenant_id AND se.voided_at IS NULL
      AND se.hired_on <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (se.terminated_on IS NULL OR se.terminated_on >= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      AND a.superseded_at IS NULL
      AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    ORDER BY (se.company_id = co.id AND COALESCE(a.company_id, se.company_id) = co.id) DESC,
      a.valid_from DESC, se.hired_on DESC, a.id
    LIMIT 1
  ) title ON true
  -- The employment that describes them on the setup screen: an active one first, this company's first, the latest
  -- hire first; a leaver's last employment otherwise.
  LEFT JOIN LATERAL (
    SELECT je.employee_code, je.company_id, jc.legal_name, je.terminated_on IS NULL AS active
    FROM public.employment je
    JOIN public.company jc ON jc.id = je.company_id AND jc.tenant_id = je.tenant_id
    WHERE je.person_id = sp.id AND je.tenant_id = co.tenant_id AND je.voided_at IS NULL
    ORDER BY (je.terminated_on IS NULL) DESC, (je.company_id = co.id) DESC, je.hired_on DESC, je.id
    LIMIT 1
  ) job ON true
  WHERE co.id = p_company_id AND co.tenant_id = app.current_tenant_id();
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.statutory_signatory_officer(uuid, uuid) FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.statutory_signatory_officers(p_company_id uuid)
RETURNS TABLE(authority text, signatory_person_id uuid, officer_name text, officer_ic text, officer_email text,
  officer_position text, employee_code text, employment_company_id uuid, employment_company_name text,
  same_company boolean, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT auth.authority, auth.signatory_person_id, o.officer_name, o.officer_ic, o.officer_email, o.officer_position,
    o.employee_code, o.employment_company_id, o.employment_company_name, o.same_company, o.active
  FROM public.company_statutory_authority auth
  CROSS JOIN LATERAL app.statutory_signatory_officer(auth.company_id, auth.signatory_person_id) o
  WHERE auth.company_id = p_company_id AND auth.tenant_id = app.current_tenant_id()
    AND auth.signatory_person_id IS NOT NULL
    AND p_company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
  ORDER BY auth.authority;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.statutory_signatory_officers(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.statutory_signatory_officers(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The existing signatory owner keeps its self/effective-year rules and the retained paying-company authority (0698);
-- the officer comes from the shared owner.
CREATE OR REPLACE FUNCTION app.ea_signatory(p_employment_id uuid, p_company_id uuid, p_year text)
RETURNS TABLE(officer_name text, officer_position text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT officer.officer_name, officer.officer_position
  FROM public.employment subject
  JOIN public.company co ON co.id = p_company_id AND co.tenant_id = subject.tenant_id
  JOIN public.company_statutory_authority auth
    ON auth.company_id = co.id AND auth.tenant_id = co.tenant_id AND auth.authority = 'lhdn'
  CROSS JOIN LATERAL app.statutory_signatory_officer(co.id, auth.signatory_person_id) officer
  WHERE subject.id = p_employment_id AND subject.tenant_id = app.current_tenant_id()
    AND p_year ~ '^[0-9]{4}$'
    AND (
      EXISTS (SELECT 1 FROM public.app_user u
        WHERE u.id = app.current_user_id() AND u.tenant_id = subject.tenant_id AND u.person_id = subject.person_id)
      OR (app.can_admin_payroll_for(co.id) AND (app.can_admin_payroll_for(subject.company_id)
        OR EXISTS(SELECT 1 FROM public.information_payslip_snapshot f
          JOIN public.payslip sl ON sl.id=f.payslip_id AND sl.employment_id=f.employment_id AND sl.tenant_id=f.tenant_id
          JOIN public.payroll_batch b ON b.id=sl.batch_id AND b.company_id=f.company_id AND b.tenant_id=f.tenant_id
          WHERE f.employment_id=subject.id AND f.tenant_id=subject.tenant_id AND b.company_id=co.id
          AND b.pay_period LIKE p_year||'-%' AND app.information_payslip_document(sl.id) IS NOT NULL)))
    )
    AND (subject.company_id = co.id OR EXISTS (
      SELECT 1 FROM public.payslip ps
      JOIN public.payroll_batch pb ON pb.id = ps.batch_id AND pb.tenant_id = ps.tenant_id
      WHERE app.payroll_history_effective(ps.id) AND ps.employment_id = subject.id AND ps.tenant_id = subject.tenant_id
        AND pb.company_id = co.id AND pb.pay_period LIKE p_year || '-%'
    ));
$$;
--> statement-breakpoint
DO $postimage$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM ea_signatory_9680 a JOIN pg_catalog.pg_proc p ON p.oid = a.oid
   WHERE p.proacl::text IS NOT DISTINCT FROM a.acl AND p.proconfig::text IS NOT DISTINCT FROM a.config
    AND p.proowner = current_user::regrole AND p.prosecdef AND p.provolatile = 's' AND p.proretset
    AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'sql')
    AND pg_catalog.md5(p.prosrc) IS DISTINCT FROM '4ab009f74b94965e01369c98687cf937')
 THEN
  RAISE EXCEPTION 'app.ea_signatory changed more than its officer' USING ERRCODE = '55000';
 END IF;
 IF has_function_privilege('ai_hr_app', 'app.statutory_signatory_officer(uuid,uuid)', 'EXECUTE')
  OR NOT has_function_privilege('ai_hr_app', 'app.statutory_signatory_officers(uuid)', 'EXECUTE') THEN
  RAISE EXCEPTION 'Unexpected statutory signatory officer grants' USING ERRCODE = '55000';
 END IF;
END $postimage$;
--> statement-breakpoint
DROP TABLE pg_temp.ea_signatory_9680;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
