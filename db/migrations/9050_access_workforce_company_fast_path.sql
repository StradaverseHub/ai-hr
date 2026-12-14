-- Allocated 14 December 2026 (docs/MIGRATION-ALLOCATION.md): 9050_access_workforce_company_fast_path, idx 12450, when 1795495009050.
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
-- PostgreSQL 16, so callers are not touched): only the BODY changes. The signature, LANGUAGE sql, SECURITY DEFINER,
-- STABLE, COST 100, PARALLEL UNSAFE, the search_path setting, the owner and the grants stay as installed (checked
-- below), so every caller, plan and planner estimate is unchanged by construction: the function stays opaque and is
-- still called once per row. The new body is
--   capability check AND CASE WHEN <the step serves this session> THEN <fast> ELSE <the previous body, unchanged> END
-- where
--   * <the previous body> is exactly the installed body after its capability check, read back from the installed
--     source of app.access_workforce_company_legacy below (which this migration pins to the reviewed predecessor), so
--     whenever the step does not serve, the answer and any error are the previous function's;
--   * <the step serves this session> is: the session has a user; the step's mode is 'precomputed'; the tenant is not
--     marked untrusted for this step (app.payroll_read_access_on's rule); 7210's own control is 'precomputed'; and
--     7210's state for the tenant is trusted and inside its date window (app.access_effective_company_unusable's rule).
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
-- evaluate for this step (it changes no policy), so this step has its own, as 8040 does; use it, and
-- app.workforce_company_access_retrust, not the generic app.payroll_read_access_compare / _retrust. For every user of
-- the tenant under that user's own role assignments (the claims a sign-in carries), for every company of the tenant
-- (plus no company, an unknown id and another tenant's company) and both Workforce capabilities, it evaluates the
-- previous body (app.access_workforce_company_legacy) and the fast branch as if served
-- (app.access_workforce_company_fast) and counts differences in value and in raising. Any difference marks the
-- tenant's step untrusted, so its calls take the previous body. Counts only. A 7210 state outside its date window is
-- recomputed first, as 7210's verification does. Sessions without a user are never served and are not compared.
-- scripts/payroll-read-access-check.ts runs it nightly for this step once it is in 'shadow' or 'precomputed'.
--
-- No table, column, index, policy or data change. Catalogue locks only (CREATE [OR REPLACE] FUNCTION, one row in
-- payroll_read_access_control). Applies as the restricted owner.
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
  ('app.acting_as_owner()','0666ef90c25d733f4c2d699d4c916c44')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before building on it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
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
-- CREATE OR REPLACE keeps the owner and the grants; every attribute is checked after.
DO $workforce_company_access_body$
DECLARE
 head constant text:=E'\n SELECT p_capability IN (''workforce.view'',''workforce.maintain'') AND ';
 serves constant text:=$s$app.current_user_id() IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.payroll_read_access_control x WHERE x.step='workforce_company_access' AND x.mode='precomputed')
   AND NOT EXISTS(SELECT 1 FROM public.payroll_read_access_tenant x WHERE x.tenant_id=app.current_tenant_id() AND x.step='workforce_company_access' AND NOT x.trusted)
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
 IF left(legacy_src,length(head))<>head OR left(fast_src,length(head))<>head OR right(legacy_src,2)<>E';\n' OR right(fast_src,2)<>E';\n' THEN
  RAISE EXCEPTION 'Unexpected access_workforce_company helper shape' USING ERRCODE='55000';
 END IF;
 legacy_rest:=substr(legacy_src,length(head)+1,length(legacy_src)-length(head)-2);
 fast_rest:=substr(fast_src,length(head)+1,length(fast_src)-length(head)-2);
 body:=head||E'CASE\n  WHEN '||serves||E'\n  THEN '||fast_rest||E'\n  ELSE '||legacy_rest||E' END;\n';
 SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid='app.access_workforce_company(uuid,text)'::regprocedure;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.access_workforce_company(p_company uuid,p_capability text) RETURNS boolean '
  'LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS %L',body);
 SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid='app.access_workforce_company(uuid,text)'::regprocedure;
 IF after.prosrc IS DISTINCT FROM body OR after.prosecdef IS DISTINCT FROM before.prosecdef OR after.provolatile<>before.provolatile
  OR after.procost<>before.procost OR after.prorows<>before.prorows OR after.proparallel<>before.proparallel
  OR after.proleakproof IS DISTINCT FROM before.proleakproof OR after.proisstrict IS DISTINCT FROM before.proisstrict
  OR after.prolang IS DISTINCT FROM before.prolang OR after.proconfig IS DISTINCT FROM before.proconfig
  OR after.proowner IS DISTINCT FROM before.proowner OR after.proacl IS DISTINCT FROM before.proacl
  OR after.prosupport IS DISTINCT FROM before.prosupport OR after.prorettype IS DISTINCT FROM before.prorettype THEN
  RAISE EXCEPTION 'access_workforce_company attributes changed' USING ERRCODE='55000';
 END IF;
END;
$workforce_company_access_body$;
--> statement-breakpoint
-- Operator only: this step's every-user comparison on one tenant (see the header). Counts only, in the result and in
-- one log line. Any difference marks the tenant's step untrusted; a clean run records the time and leaves the trust as
-- it was. The caller's settings are restored before it returns. The result has the 7460 comparison's keys.
CREATE FUNCTION app.workforce_company_access_compare(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 v_today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
 u record;cap text;targets uuid[];refreshed boolean:=false;
 users integer:=0;evaluations bigint:=0;values_differ bigint:=0;raises_differ bigint:=0;n bigint;m bigint;
 legacy_state text;fast_state text;
 prior_tenant text:=current_setting('app.tenant_id',true);prior_user text:=current_setting('app.user_id',true);
 prior_roles text:=current_setting('app.roles',true);prior_grants text:=current_setting('app.grants',true);
 prior_agent text:=current_setting('app.agent_principal_id',true);prior_jit text:=current_setting('jit');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.payroll_read_access_control c WHERE c.step='workforce_company_access') THEN RAISE EXCEPTION 'Unknown payroll read access step' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tenant t WHERE t.id=p_tenant) THEN RAISE EXCEPTION 'Unknown tenant' USING ERRCODE='22023'; END IF;
 -- The expected midnight case, not a difference: a stored answer outside its date window is recomputed first.
 IF NOT EXISTS(SELECT 1 FROM public.access_company_state s WHERE s.tenant_id=p_tenant AND s.computed_for<=v_today
  AND (s.valid_until IS NULL OR v_today<s.valid_until)) THEN
  PERFORM app.access_effective_company_refresh(p_tenant,NULL);refreshed:=true;
 END IF;
 targets:=array(SELECT c.id FROM public.company c WHERE c.tenant_id=p_tenant ORDER BY c.id)
  ||ARRAY[NULL::uuid,gen_random_uuid(),(SELECT c.id FROM public.company c WHERE c.tenant_id<>p_tenant ORDER BY c.id LIMIT 1)];
 -- As every tenant transaction does (scale rule 6).
 PERFORM set_config('jit','off',true);
 FOR u IN SELECT au.id,
   coalesce((SELECT string_agg(DISTINCT r.role::text,',') FROM public.role_assignment r WHERE r.app_user_id=au.id),'') AS roles,
   coalesce((SELECT json_agg(json_build_object('role',r.role,'companyId',r.company_id) ORDER BY r.role,r.company_id)::text FROM public.role_assignment r WHERE r.app_user_id=au.id),'[]') AS grants
  FROM public.app_user au WHERE au.tenant_id=p_tenant ORDER BY au.id LOOP
  users:=users+1;
  PERFORM set_config('app.tenant_id',p_tenant::text,true),set_config('app.user_id',u.id::text,true),set_config('app.roles',u.roles,true),
   set_config('app.grants',u.grants,true),set_config('app.agent_principal_id','',true);
  FOREACH cap IN ARRAY ARRAY['workforce.view','workforce.maintain'] LOOP
   BEGIN
    SELECT count(*) FILTER (WHERE app.access_workforce_company_legacy(t.id,cap) IS DISTINCT FROM app.access_workforce_company_fast(t.id,cap)),count(*)
     INTO n,m FROM unnest(targets) t(id);
    values_differ:=values_differ+n;evaluations:=evaluations+m;
   EXCEPTION WHEN OTHERS THEN
    -- At least one side raised: compare each side's outcome on its own.
    legacy_state:=NULL;fast_state:=NULL;
    BEGIN PERFORM count(*) FILTER (WHERE app.access_workforce_company_legacy(t.id,cap)) FROM unnest(targets) t(id);
    EXCEPTION WHEN OTHERS THEN legacy_state:=SQLSTATE;
    END;
    BEGIN PERFORM count(*) FILTER (WHERE app.access_workforce_company_fast(t.id,cap)) FROM unnest(targets) t(id);
    EXCEPTION WHEN OTHERS THEN fast_state:=SQLSTATE;
    END;
    IF legacy_state IS DISTINCT FROM fast_state THEN raises_differ:=raises_differ+1; END IF;
    evaluations:=evaluations+cardinality(targets);
   END;
  END LOOP;
 END LOOP;
 PERFORM set_config('app.tenant_id',coalesce(prior_tenant,''),true),set_config('app.user_id',coalesce(prior_user,''),true),set_config('app.roles',coalesce(prior_roles,''),true),
  set_config('app.grants',coalesce(prior_grants,''),true),set_config('app.agent_principal_id',coalesce(prior_agent,''),true),set_config('jit',prior_jit,true);
 INSERT INTO public.payroll_read_access_tenant AS t(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
  VALUES(p_tenant,'workforce_company_access',values_differ+raises_differ=0,now(),users,values_differ+raises_differ)
  ON CONFLICT(tenant_id,step) DO UPDATE SET trusted=t.trusted AND excluded.trusted,last_compared_at=excluded.last_compared_at,
   last_users=excluded.last_users,last_difference_count=excluded.last_difference_count;
 RAISE LOG 'workforce_company_access compare users=% evaluations=% values_differ=% raises_differ=% window_refreshed=%',users,evaluations,values_differ,raises_differ,refreshed;
 RETURN jsonb_build_object('step','workforce_company_access','users',users,'evaluations',evaluations,'valuesDiffer',values_differ,'raisesDiffer',raises_differ,
  'windowRefreshed',refreshed,'trusted',(SELECT t.trusted FROM public.payroll_read_access_tenant t WHERE t.tenant_id=p_tenant AND t.step='workforce_company_access'));
END;
$$;
--> statement-breakpoint
-- Operator only: after the cause of a difference is fixed, compare again and trust the tenant's step only when that
-- comparison is clean.
CREATE FUNCTION app.workforce_company_access_retrust(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r jsonb;
BEGIN
 r:=app.workforce_company_access_compare(p_tenant);
 IF (r->>'valuesDiffer')::bigint=0 AND (r->>'raisesDiffer')::bigint=0 THEN
  UPDATE public.payroll_read_access_tenant t SET trusted=true WHERE t.tenant_id=p_tenant AND t.step='workforce_company_access';
  r:=r||jsonb_build_object('trusted',true);
 END IF;
 RETURN r;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.workforce_company_access_compare(uuid),app.workforce_company_access_retrust(uuid) FROM PUBLIC,ai_hr_app;
