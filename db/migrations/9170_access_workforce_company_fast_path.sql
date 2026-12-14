-- Allocated 14 December 2026 (docs/MIGRATION-ALLOCATION.md): 9170_access_workforce_company_fast_path, idx 12570, when 1795495009170
-- (renumbered from 9050 / 12450 and 9130 / 12530, neither installed; the PL/pgSQL body below replaced their single SQL
-- statement after a contract posting test timed out on it).
--
-- Access-primitive sweep, Part 1.1 (docs/adr/2026-12-14-access-primitive-sweep.md; the owner approved building it on
-- 14 December 2026, "Approve both"): a fast path inside app.access_workforce_company(company, capability) that answers
-- from 7210's precomputed access_effective_company rows by one index lookup, as a new step of the 7460 read switch
-- ('workforce_company_access'). Installed inert: the step is 'legacy', and every answer is computed exactly as today.
--
-- Why: 42 functions call app.access_workforce_company once per row, and policies and readers call those per row too.
-- Each call re-derives the answer (role scope over the company tree, the configurable-access allowance): 200–900 µs
-- and 30–90 buffers per call on the staging demo tenant (Phase 0 spike). The precomputed rows already hold the
-- company-dependent part of that answer, maintained in the same transaction as every change to its inputs (7210).
--
-- Mechanism (the spike showed that relying on PostgreSQL to fold the function into its caller does not work on
-- PostgreSQL 16, so callers are not touched): only the body and its language change. The signature, SECURITY DEFINER,
-- STABLE, COST 100, ROWS, PARALLEL UNSAFE, the search_path setting, the owner and the grants stay as installed (checked
-- below), so every caller, plan and planner estimate is unchanged by construction: the function was never inlinable
-- (SECURITY DEFINER with SET), stays opaque and is still called once per row. The new body is PL/pgSQL:
--   IF NOT coalesce(capability check, true) THEN RETURN false; END IF;
--   IF <the step serves this session> THEN RETURN capability check AND (<fast>); END IF;
--   RETURN capability check AND (<the previous body, unchanged>);
-- (the first line keeps the previous function's short cut: any other capability is false before anything is read; a
-- NULL capability still goes through, so its answer is the previous one, NULL or false)
-- PL/pgSQL rather than one SQL statement (amended 14 December 2026, before any installation): many callers reach this
-- function from inside a per-row policy or helper whose own SQL executor is rebuilt for each row (personnel_posting's
-- read rule through app.access_workforce_employment, for one), so an SQL body is planned again on every such call. A
-- single SQL statement holding both branches was planned whole each time, about 40-55% more per call than the previous
-- body while the step is off (measured, and timed by the test below); it timed out a 1,000-posting contract test under
-- load. PL/pgSQL plans only the branch it runs and keeps that plan for the session, so a call now costs about the
-- previous body's executor time with the step off and a fraction of it when served, on either kind of caller.
-- where
--   * <the previous body> is exactly the installed body after its capability check, read back from the installed
--     source of app.access_workforce_company_legacy below (which this migration pins to the reviewed predecessor), so
--     whenever the step does not serve, the answer and any error are the previous function's;
--   * <the step serves this session> is: the session has a user; the step's mode is 'precomputed'; the tenant has a
--     trusted row for this step written by a clean comparison in the last two days (stricter than other 7460 steps,
--     where no row means trusted: a tenant never compared, or whose nightly comparison stopped finishing, is not
--     served); 7210's own control is 'precomputed'; and 7210's state for the tenant is trusted and inside its date
--     window (app.access_effective_company_unusable's rule).
--     Each is a primary-key or single-row read of a small owner-only table. In 'legacy' mode only the first two are
--     read (one primary-key probe, about two buffers and 10–15 µs on the test fixture), which is the whole cost this
--     migration adds to a call while the step is off;
--   * <fast> is one primary-key lookup of the session's (tenant, user, capability, company) row, kept only when a
--     claimed grant of one of the row's roles covers the company (the stored closure), and then
--     app.principal_snapshot_current(): app.access_effective_company_stored's predicate for one company. The lookup
--     comes first, so a session with no row for the company (every user who administers no company, and every company
--     outside an administrator's scope) is answered by about three buffers without the session checks.
-- Why <fast> equals the previous body when the step serves: with a user in the session,
-- app.access_workforce_owner_company is false (its first conjunct is current_user_id() IS NULL), so the previous body is
-- principal_snapshot_current() AND EXISTS(company in the tenant, the session's user, an hr_admin or super_admin
-- assignment whose scope covers the company, a claimed grant of that role covering it, and the capability allowed).
-- principal_snapshot_current() already requires the user to belong to the tenant, not be archived and not be login
-- blocked, so the previous body's repeated user conditions add nothing. The rest is exactly what 7210 stores per
-- (user, capability, company) with the roles that cover it, and its claimed-grant test is the stored function's. The
-- stored rows are trusted only while 7210's nightly verification finds them identical to a from-scratch recompute and
-- only inside their date window (a published restructure ends the window). 7210 proved the set form equal for every
-- role shape; this step's own comparison (below) proves the per-company form for every user, company and capability.
-- Both conjuncts of <fast> are plain booleans (EXISTS, and a PL/pgSQL EXISTS), so their order changes no answer. It can
-- change an error: a session whose app.grants setting is not valid JSON makes the previous body raise in
-- principal_snapshot_current(), and <fast> raises only where the lookup finds a row; elsewhere it answers false, a
-- denial either way. No session the application opens carries such a setting (db/client.ts writes JSON).
--
-- Why a 7460 step and not 7210's control: 7210's control already serves Job descriptions where an installation switched
-- it on, so tying this to it would switch 42 callers on at install without their own shadow period, comparison or owner
-- go. A 7460 step brings the per-step mode, the per-tenant trust and the nightly check every other read step uses, and
-- its rollback is app.payroll_read_access_set_mode('workforce_company_access','legacy'). It also requires 7210 to serve
-- the tenant, so rolling 7210 back to 'legacy' (or 7210 distrusting a tenant) turns this off too. The fallback is always
-- the previous answer, never a denial.
--
-- Comparison: app.workforce_company_access_compare(tenant), operator only. The 7460 piece comparison has no pieces to
-- evaluate for this step (it changes no policy), so this step has its own, and the generic
-- app.payroll_read_access_compare hands the step to it; app.payroll_read_access_retrust and the nightly
-- scripts/payroll-read-access-check.ts (once the step is in 'shadow' or 'precomputed') therefore work unchanged. It
-- first runs 7210's verification (a state outside its date window is recomputed; a stored row or closure that differs
-- from a from-scratch recompute distrusts 7210 for the tenant, and so this step). Then, for every user who holds an
-- hr_admin or super_admin assignment or has a stored row (plus 20 others as a control; for anyone else both sides are
-- false), under the user's full assignments and under each assignment alone, for every company of the tenant (plus no
-- company, an unknown id and another tenant's company) and both Workforce capabilities, it evaluates the previous
-- body (app.access_workforce_company_legacy) and the fast branch as if served (app.access_workforce_company_fast) and
-- counts differences in value and in raising, company by company when anything raised. Any difference marks the
-- tenant's step untrusted and 7210's state for the tenant untrusted, so its calls take the previous body. Re-trust
-- after the cause is fixed: app.access_effective_company_retrust(tenant), then
-- app.payroll_read_access_retrust('workforce_company_access', tenant). Counts only. Sessions without a user are never
-- served and are not compared.
--
-- No table, column, index, policy or data change. Catalogue locks only (CREATE [OR REPLACE] FUNCTION, one row in
-- payroll_read_access_control). The predecessor guard also pins the live rules 7210 mirrors, 7210's maintenance
-- trigger functions and its 36 statement triggers (present and enabled), and the generic comparison and re-trusts. Applies as the restricted owner.
DO $workforce_company_access_predecessor$
DECLARE r record;p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 IF to_regclass('public.payroll_read_access_control') IS NULL OR to_regclass('public.payroll_read_access_tenant') IS NULL THEN
  RAISE EXCEPTION 'The 7460 read switch is missing' USING ERRCODE='55000';
 END IF;
 IF to_regclass('public.access_effective_company') IS NULL OR to_regclass('public.access_company_closure') IS NULL
  OR to_regclass('public.access_company_state') IS NULL OR to_regclass('public.access_precompute_control') IS NULL THEN
  RAISE EXCEPTION 'The 7210 precomputed company access is missing' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.payroll_read_access_control WHERE step='workforce_company_access') THEN
  RAISE EXCEPTION 'Read switch step workforce_company_access already exists' USING ERRCODE='55000';
 END IF;
 IF to_regprocedure('app.access_workforce_company_legacy(uuid,text)') IS NOT NULL OR to_regprocedure('app.access_workforce_company_fast(uuid,text)') IS NOT NULL THEN
  RAISE EXCEPTION 'Unexpected access_workforce_company helpers; review before installing' USING ERRCODE='55000';
 END IF;
 -- The function restated here, exactly as 0579 created it and 5071 re-created it, with its attributes.
 SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app.access_workforce_company(uuid,text)');
 IF NOT FOUND OR md5(p.prosrc) IS DISTINCT FROM '553170b575b843a2cc2aae888eeeec2d' OR p.prosecdef IS DISTINCT FROM true
  OR p.provolatile<>'s' OR p.proretset OR p.prorettype IS DISTINCT FROM ('boolean'::regtype)::oid OR p.procost<>100 OR p.proparallel<>'u'
  OR p.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='sql')
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp']
  OR p.proowner IS DISTINCT FROM (SELECT o.oid FROM pg_catalog.pg_roles o WHERE o.rolname=current_user) THEN
  RAISE EXCEPTION 'Unexpected access_workforce_company predecessor; review before restating it' USING ERRCODE='55000';
 END IF;
 -- Bodies the fast path re-derives (the 7210 stored predicate, its usability rule, the 7460 serving rule), relies on
 -- (the owner branch is false with a user; principal_snapshot_current covers the user conditions; the claims and
 -- session readers), or whose output it reads (the maintained rows and their verification).
 FOR r IN SELECT * FROM (VALUES
  ('app.access_effective_company_stored(text)','4e7782454faff8af289aba90782f9f8b'),
  ('app.access_effective_company_unusable()','8c404916c33f974238280524c7833848'),
  ('app.access_effective_company_refresh(uuid,uuid[])','83fdf41309b191ec15d0642d94083d63'),
  ('app.access_effective_company_compute(uuid,uuid[])','b802ea8fd3010460d14ebc2a018ec594'),
  ('app.access_company_closure_compute(uuid)','31d33b4932681b9efcaa46c546e701f7'),
  ('app.access_effective_company_verify(uuid)','3f2fb4aacbe07bf007b909881bacd450'),
  ('app.payroll_read_access_on(text)','437a7e7d9d32a852f5cd0bac7098ebf3'),
  ('app.access_workforce_owner_company(uuid)','11f5531003b3e304b0d4ae9f37fa8c16'),
  ('app.principal_snapshot_current()','4eac75e69dbb1793bb23c2b1f28a38f4'),
  ('app.current_grants()','679ec30dd6af3cbb0062da878bb11a8e'),
  ('app.current_user_id()','3bc28e512c0d45b405e5e34682c31d25'),
  ('app.current_tenant_id()','b69de56599d1d372c0a775eccd111aef'),
  ('app.acting_as_owner()','0666ef90c25d733f4c2d699d4c916c44'),
  -- The generic comparison this step's own one is plugged into, and the re-trusts that act on its result.
  ('app.payroll_read_access_compare(text,uuid)','c633385cf859aa071f94aea004921bf0'),
  ('app.payroll_read_access_retrust(text,uuid)','119e659c55b3421080d6a02ecd7dbe18'),
  ('app.access_effective_company_retrust(uuid)','9a55bfe0a114c2e56a63b66e2ffca5b6'),
  -- The live rules the previous body evaluates and 7210's compute mirrors: the stored rows equal the previous answer
  -- only while these are the reviewed ones.
  ('app.has_role_for(text,uuid)','e8a6315d53cf3e89b21852823e1d3589'),
  ('app.is_company_descendant(uuid,uuid)','c2eef5afe581a29e6d041200bdcac85c'),
  ('app.company_org_parent_for_tenant(uuid,uuid)','3ae3f6628230ba9775a4a5609922e1e2'),
  ('app.company_org_descendant_for_tenant(uuid,uuid,uuid)','611ae737787339a50c98e136d4b0e964'),
  ('app.access_scope_covers(uuid,uuid,uuid)','b8fdee28a9b177b35f8cd10bfeeb79e7'),
  ('app.access_allowed_for(uuid,text,uuid)','6c7c84b9fd5f186d752ece831f7e1bc1'),
  ('app.access_allowed_for_tenant(uuid,uuid,text,uuid)','1aadfa3400577c5ca1215a4d8d8bd7eb'),
  ('app.access_capability_effective(uuid)','f35838b8412fdb126145a42e65b499ee'),
  ('app.login_blocked(uuid)','e8fac8ece4ebc528771feb357a870e4b'),
  -- 7210's maintenance: the statement triggers that keep the stored rows current in the writing transaction.
  ('app.access_effective_company_role_changed()','a40c78bdb9fe60c05b85db126e1a9275'),
  ('app.access_effective_company_user_rows_changed()','7e7bbcaaab01f7974f1f64382ae3aaf7'),
  ('app.access_effective_company_tenant_rows_changed()','f06953e1f4ad5c12155ed91bab14ef4d'),
  ('app.access_effective_company_configuration_changed()','5e4332ccde565022a7ba76934f39a3d3'),
  ('app.access_effective_company_company_changed()','0a94250ea538d4599b7a0baa13ec3597'),
  ('app.access_effective_company_capability_changed()','edf745a3ab775fcc5c1cebb8659a1d3c'),
  ('app.access_effective_company_publication_changed()','52aafaaf9151ba31fc4bc3da36dd0e1a')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before building on it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 -- Each of 7210's 12 maintained tables has its INSERT, UPDATE and DELETE statement trigger, enabled, calling its
 -- reviewed function: a missing or disabled one would leave stored rows stale after a role or access change.
 IF (SELECT count(*) FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc f ON f.oid=t.tgfoid JOIN pg_catalog.pg_namespace n ON n.oid=f.pronamespace
   WHERE NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND n.nspname='app' AND f.proname LIKE 'access\_effective\_company\_%\_changed'
    AND t.tgname IN ('access_effective_company_insert','access_effective_company_update','access_effective_company_delete')
    -- AFTER ... FOR EACH STATEMENT (no ROW, BEFORE or INSTEAD OF bit), on exactly the event its name says.
    AND (t.tgtype & 67)=0 AND (t.tgtype & 28)=CASE t.tgname WHEN 'access_effective_company_insert' THEN 4 WHEN 'access_effective_company_delete' THEN 8 ELSE 16 END)<>36
  OR (SELECT count(DISTINCT t.tgrelid) FROM pg_catalog.pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgname IN ('access_effective_company_insert','access_effective_company_update','access_effective_company_delete'))<>12 THEN
  RAISE EXCEPTION 'The 7210 maintenance triggers are not all present and enabled; review before building on them' USING ERRCODE='55000';
 END IF;
 -- The definer reads the owner-only 7210 and 7460 tables as itself: their policies admit it only when it acts as the
 -- storage owner.
 IF NOT pg_catalog.pg_has_role(p.proowner,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::regclass),'USAGE') THEN
  RAISE EXCEPTION 'access_workforce_company is not owned by the storage owner' USING ERRCODE='55000';
 END IF;
 FOR r IN SELECT * FROM (VALUES ('public.access_effective_company'),('public.access_company_closure'),('public.access_company_state'),
  ('public.access_precompute_control'),('public.payroll_read_access_control'),('public.payroll_read_access_tenant')) v(tbl) LOOP
  IF NOT pg_catalog.has_table_privilege(p.proowner,r.tbl::regclass,'SELECT') THEN
   RAISE EXCEPTION 'access_workforce_company owner cannot read %',r.tbl USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$workforce_company_access_predecessor$;
--> statement-breakpoint
-- The previous body, byte for byte (md5 checked below): what the step serves when it does not serve the fast path, and
-- the reference side of the comparison. Owner only.
CREATE FUNCTION app.access_workforce_company_legacy(p_company uuid,p_capability text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p_capability IN ('workforce.view','workforce.maintain') AND (app.access_workforce_owner_company(p_company)
  OR app.principal_snapshot_current() AND EXISTS(SELECT 1 FROM public.company co JOIN public.app_user u ON u.tenant_id=co.tenant_id
   JOIN public.role_assignment r ON r.tenant_id=u.tenant_id AND r.app_user_id=u.id
   JOIN app.access_capability_effective(app.current_tenant_id()) c ON c.id=p_capability
   WHERE co.id=p_company AND co.tenant_id=app.current_tenant_id() AND u.id=app.current_user_id()
    AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
    AND r.role::text IN ('hr_admin','super_admin') AND app.has_role_for(r.role::text,co.id)
    AND app.access_scope_covers(r.company_id,co.id,co.tenant_id)
    AND (NOT c.supported OR app.access_allowed_for(u.id,c.id,co.id))));
$$;
--> statement-breakpoint
-- The fast branch as if the step served the session (the comparison's other side). Owner only.
CREATE FUNCTION app.access_workforce_company_fast(p_company uuid,p_capability text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p_capability IN ('workforce.view','workforce.maintain') AND EXISTS(SELECT 1 FROM public.access_effective_company e
   WHERE e.tenant_id=app.current_tenant_id() AND e.user_id=app.current_user_id() AND e.capability=p_capability AND e.company_id=p_company
    AND EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role=ANY(e.roles)
     AND (g.company_id IS NULL OR EXISTS(SELECT 1 FROM public.access_company_closure k
      WHERE k.tenant_id=e.tenant_id AND k.ancestor_id=g.company_id AND k.descendant_id=e.company_id))))
   AND app.principal_snapshot_current();
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.access_workforce_company_legacy(uuid,text),app.access_workforce_company_fast(uuid,text) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
INSERT INTO public.payroll_read_access_control(step,mode) VALUES('workforce_company_access','legacy');
--> statement-breakpoint
-- The new body, assembled from the two helpers' installed sources so that each branch is exactly the reviewed text.
-- CREATE OR REPLACE keeps the owner and the grants; every attribute but the language is checked unchanged after.
DO $workforce_company_access_body$
DECLARE
 head constant text:=E'\n SELECT p_capability IN (''workforce.view'',''workforce.maintain'') AND ';
 check_expr constant text:=' p_capability IN (''workforce.view'',''workforce.maintain'') AND (';
 serves constant text:=$s$app.current_user_id() IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.payroll_read_access_control x WHERE x.step='workforce_company_access' AND x.mode='precomputed')
   AND EXISTS(SELECT 1 FROM public.payroll_read_access_tenant x WHERE x.tenant_id=app.current_tenant_id() AND x.step='workforce_company_access'
    AND x.trusted AND x.last_compared_at>now()-interval '2 days')
   AND EXISTS(SELECT 1 FROM public.access_precompute_control x WHERE x.singleton AND x.mode='precomputed')
   AND EXISTS(SELECT 1 FROM public.access_company_state x WHERE x.tenant_id=app.current_tenant_id() AND x.trusted
    AND x.computed_for<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (x.valid_until IS NULL OR (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date<x.valid_until))$s$;
 legacy_src text;fast_src text;legacy_rest text;fast_rest text;body text;
 before pg_catalog.pg_proc%ROWTYPE;after pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT x.prosrc INTO legacy_src FROM pg_catalog.pg_proc x WHERE x.oid='app.access_workforce_company_legacy(uuid,text)'::regprocedure;
 SELECT x.prosrc INTO fast_src FROM pg_catalog.pg_proc x WHERE x.oid='app.access_workforce_company_fast(uuid,text)'::regprocedure;
 IF md5(legacy_src) IS DISTINCT FROM '553170b575b843a2cc2aae888eeeec2d' THEN
  RAISE EXCEPTION 'access_workforce_company_legacy is not the reviewed predecessor' USING ERRCODE='55000';
 END IF;
 IF md5(fast_src) IS DISTINCT FROM '931291777dc717e54bdbb977ad5122ae' THEN
  RAISE EXCEPTION 'access_workforce_company_fast is not the reviewed fast branch' USING ERRCODE='55000';
 END IF;
 IF left(legacy_src,length(head))<>head OR left(fast_src,length(head))<>head OR right(legacy_src,2)<>E';\n' OR right(fast_src,2)<>E';\n' THEN
  RAISE EXCEPTION 'Unexpected access_workforce_company helper shape' USING ERRCODE='55000';
 END IF;
 legacy_rest:=substr(legacy_src,length(head)+1,length(legacy_src)-length(head)-2);
 fast_rest:=substr(fast_src,length(head)+1,length(fast_src)-length(head)-2);
 body:=E'\nBEGIN\n IF NOT coalesce(p_capability IN (''workforce.view'',''workforce.maintain''),true) THEN RETURN false; END IF;\n IF '||serves||E' THEN\n  RETURN'||check_expr||fast_rest||E');\n END IF;\n RETURN'||check_expr||legacy_rest||E');\nEND\n';
 SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid='app.access_workforce_company(uuid,text)'::regprocedure;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.access_workforce_company(p_company uuid,p_capability text) RETURNS boolean '
  'LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS %L',body);
 SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid='app.access_workforce_company(uuid,text)'::regprocedure;
 IF after.prosrc IS DISTINCT FROM body OR after.prosecdef IS DISTINCT FROM before.prosecdef OR after.provolatile<>before.provolatile
  OR after.procost<>before.procost OR after.prorows<>before.prorows OR after.proparallel<>before.proparallel
  OR after.proleakproof IS DISTINCT FROM before.proleakproof OR after.proisstrict IS DISTINCT FROM before.proisstrict
  OR after.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='plpgsql')
  OR after.proconfig IS DISTINCT FROM before.proconfig
  OR after.proowner IS DISTINCT FROM before.proowner OR after.proacl IS DISTINCT FROM before.proacl
  OR after.prosupport IS DISTINCT FROM before.prosupport OR after.prorettype IS DISTINCT FROM before.prorettype THEN
  RAISE EXCEPTION 'access_workforce_company attributes changed' USING ERRCODE='55000';
 END IF;
END;
$workforce_company_access_body$;
--> statement-breakpoint
-- Operator only: this step's comparison on one tenant (see the header). Counts only, in the result and in one log line.
-- Any difference marks the tenant's step untrusted and 7210's state for the tenant untrusted; a clean run records the
-- time (the step serves a tenant only within two days of a clean run) and leaves the trust as it was. The caller's
-- settings are restored before it returns. The result has the 7460 comparison's keys; the generic
-- app.payroll_read_access_compare and _retrust hand this step to it (below).
CREATE FUNCTION app.workforce_company_access_compare(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 u record;cl record;v record;cap text;t uuid;targets uuid[];
 users integer:=0;claim_sets integer:=0;evaluations bigint:=0;values_differ bigint:=0;raises_differ bigint:=0;stored_differ bigint;
 n bigint;m bigint;legacy_value boolean;fast_value boolean;legacy_state text;fast_state text;
 prior_tenant text:=current_setting('app.tenant_id',true);prior_user text:=current_setting('app.user_id',true);
 prior_roles text:=current_setting('app.roles',true);prior_grants text:=current_setting('app.grants',true);
 prior_agent text:=current_setting('app.agent_principal_id',true);prior_jit text:=current_setting('jit');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.payroll_read_access_control c WHERE c.step='workforce_company_access') THEN RAISE EXCEPTION 'Unknown payroll read access step' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tenant t WHERE t.id=p_tenant) THEN RAISE EXCEPTION 'Unknown tenant' USING ERRCODE='22023'; END IF;
 -- 7210's own verification first: it recomputes a state outside its date window (the expected midnight case), and any
 -- difference between the stored rows or closure and a from-scratch recompute marks 7210 untrusted for the tenant,
 -- which stops this step serving it too. That covers every claim shape whose answer goes through the stored closure,
 -- narrowed company claims included.
 SELECT * INTO v FROM app.access_effective_company_verify(p_tenant);
 stored_differ:=v.closure_missing+v.closure_extra+v.rows_missing+v.rows_extra;
 targets:=array(SELECT c.id FROM public.company c WHERE c.tenant_id=p_tenant ORDER BY c.id)
  ||ARRAY[NULL::uuid,gen_random_uuid(),(SELECT c.id FROM public.company c WHERE c.tenant_id<>p_tenant ORDER BY c.id LIMIT 1)];
 -- As every tenant transaction does (scale rule 6).
 PERFORM set_config('jit','off',true);
 -- Users: everyone who holds an hr_admin or super_admin assignment or has a stored row, and the first 20 others as a
 -- control. For anyone else both sides answer false without reading the company: the fast side needs a stored row for
 -- the user, and the previous body needs one of those assignments (and with a user in the session its owner branch is
 -- false).
 FOR u IN SELECT x.id FROM (SELECT au.id,h.holds,row_number() OVER (PARTITION BY h.holds ORDER BY au.id) AS k
   FROM public.app_user au CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.app_user_id=au.id AND r.role::text IN ('hr_admin','super_admin'))
    OR EXISTS(SELECT 1 FROM public.access_effective_company e WHERE e.tenant_id=p_tenant AND e.user_id=au.id) AS holds) h
   WHERE au.tenant_id=p_tenant) x WHERE x.holds OR x.k<=20 ORDER BY x.id LOOP
  users:=users+1;
  -- Claims: all of the user's assignments (what a sign-in carries), and each assignment on its own (a narrower sign-in).
  FOR cl IN SELECT coalesce(string_agg(DISTINCT r.role::text,','),'') AS roles,
    coalesce(json_agg(json_build_object('role',r.role,'companyId',r.company_id) ORDER BY r.role,r.company_id)::text,'[]') AS grants
    FROM public.role_assignment r WHERE r.app_user_id=u.id
   UNION ALL
   SELECT r.role::text,json_build_array(json_build_object('role',r.role,'companyId',r.company_id))::text
    FROM public.role_assignment r WHERE r.app_user_id=u.id AND (SELECT count(*) FROM public.role_assignment q WHERE q.app_user_id=u.id)>1 LOOP
   claim_sets:=claim_sets+1;
   PERFORM set_config('app.tenant_id',p_tenant::text,true),set_config('app.user_id',u.id::text,true),set_config('app.roles',cl.roles,true),
    set_config('app.grants',cl.grants,true),set_config('app.agent_principal_id','',true);
   FOREACH cap IN ARRAY ARRAY['workforce.view','workforce.maintain'] LOOP
    BEGIN
     SELECT count(*) FILTER (WHERE app.access_workforce_company_legacy(x.id,cap) IS DISTINCT FROM app.access_workforce_company_fast(x.id,cap)),count(*)
      INTO n,m FROM unnest(targets) x(id);
     values_differ:=values_differ+n;evaluations:=evaluations+m;
    EXCEPTION WHEN OTHERS THEN
     -- One side raised somewhere: compare each company on its own, the value and the error alike.
     FOREACH t IN ARRAY targets LOOP
      legacy_value:=NULL;fast_value:=NULL;legacy_state:=NULL;fast_state:=NULL;
      BEGIN legacy_value:=app.access_workforce_company_legacy(t,cap); EXCEPTION WHEN OTHERS THEN legacy_state:=SQLSTATE; END;
      BEGIN fast_value:=app.access_workforce_company_fast(t,cap); EXCEPTION WHEN OTHERS THEN fast_state:=SQLSTATE; END;
      IF legacy_state IS DISTINCT FROM fast_state THEN raises_differ:=raises_differ+1;
      ELSIF legacy_state IS NULL AND legacy_value IS DISTINCT FROM fast_value THEN values_differ:=values_differ+1;
      END IF;
      evaluations:=evaluations+1;
     END LOOP;
    END;
   END LOOP;
  END LOOP;
 END LOOP;
 PERFORM set_config('app.tenant_id',coalesce(prior_tenant,''),true),set_config('app.user_id',coalesce(prior_user,''),true),set_config('app.roles',coalesce(prior_roles,''),true),
  set_config('app.grants',coalesce(prior_grants,''),true),set_config('app.agent_principal_id',coalesce(prior_agent,''),true),set_config('jit',prior_jit,true);
 INSERT INTO public.payroll_read_access_tenant AS x(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
  VALUES(p_tenant,'workforce_company_access',values_differ+raises_differ=0,now(),users,values_differ+raises_differ)
  ON CONFLICT(tenant_id,step) DO UPDATE SET trusted=x.trusted AND excluded.trusted,last_compared_at=excluded.last_compared_at,
   last_users=excluded.last_users,last_difference_count=excluded.last_difference_count;
 -- A difference means the stored rows cannot be relied on either: Job descriptions (7210) fall back too, until
 -- app.access_effective_company_retrust recomputes the tenant.
 IF values_differ+raises_differ>0 THEN
  UPDATE public.access_company_state s SET trusted=false WHERE s.tenant_id=p_tenant;
 END IF;
 RAISE LOG 'workforce_company_access compare users=% claim_sets=% evaluations=% values_differ=% raises_differ=% stored_differ=% window_refreshed=%',
  users,claim_sets,evaluations,values_differ,raises_differ,stored_differ,v.window_refreshed;
 RETURN jsonb_build_object('step','workforce_company_access','users',users,'claimSets',claim_sets,'evaluations',evaluations,
  'valuesDiffer',values_differ,'raisesDiffer',raises_differ,'storedDiffer',stored_differ,'windowRefreshed',v.window_refreshed,
  'trusted',(SELECT x.trusted FROM public.payroll_read_access_tenant x WHERE x.tenant_id=p_tenant AND x.step='workforce_company_access'));
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.workforce_company_access_compare(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The generic comparison has no policy pieces to evaluate for this step and would report it clean, so it hands the
-- step to the comparison above. That keeps the nightly check (scripts/payroll-read-access-check.ts) and the generic
-- re-trust (app.payroll_read_access_retrust, which trusts only a clean comparison) correct for this step. One line is
-- added after BEGIN of the installed body (md5-pinned above); every attribute is checked after.
DO $workforce_company_access_generic$
DECLARE
 src text;at integer;body text;
 hand constant text:=E' IF p_step=''workforce_company_access'' THEN RETURN app.workforce_company_access_compare(p_tenant); END IF;\n';
 before pg_catalog.pg_proc%ROWTYPE;after pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid='app.payroll_read_access_compare(text,uuid)'::regprocedure;
 src:=before.prosrc;
 IF md5(src) IS DISTINCT FROM 'c633385cf859aa071f94aea004921bf0' THEN
  RAISE EXCEPTION 'payroll_read_access_compare is not the reviewed 7460 body' USING ERRCODE='55000';
 END IF;
 at:=strpos(src,E'\nBEGIN\n');
 IF at=0 OR strpos(substr(src,at+1),E'\nBEGIN\n')<>0 THEN RAISE EXCEPTION 'Unexpected payroll_read_access_compare shape' USING ERRCODE='55000'; END IF;
 body:=left(src,at+6)||hand||substr(src,at+7);
 EXECUTE format('CREATE OR REPLACE FUNCTION app.payroll_read_access_compare(p_step text,p_tenant uuid) RETURNS jsonb '
  'LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS %L',body);
 SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid='app.payroll_read_access_compare(text,uuid)'::regprocedure;
 IF after.prosrc IS DISTINCT FROM body OR after.prosecdef IS DISTINCT FROM before.prosecdef OR after.provolatile<>before.provolatile
  OR after.procost<>before.procost OR after.proparallel<>before.proparallel OR after.prolang IS DISTINCT FROM before.prolang
  OR after.proconfig IS DISTINCT FROM before.proconfig OR after.proowner IS DISTINCT FROM before.proowner
  OR after.proacl IS DISTINCT FROM before.proacl OR after.prorettype IS DISTINCT FROM before.prorettype THEN
  RAISE EXCEPTION 'payroll_read_access_compare attributes changed' USING ERRCODE='55000';
 END IF;
END;
$workforce_company_access_generic$;
