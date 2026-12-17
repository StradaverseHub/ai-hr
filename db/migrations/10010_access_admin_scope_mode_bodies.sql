-- Allocated 17 December 2026 (docs/MIGRATION-ALLOCATION.md): 10010_access_admin_scope_mode_bodies, idx 13410, when 1795495010010.
-- Applies after 9660_access_admin_scope_fast_path, whose objects it changes.
--
-- Access-primitive sweep, Part 1.2 follow-up (docs/adr/2026-12-14-access-primitive-sweep.md, amended 17 December 2026):
-- the administration-scope step costs nothing while it is off, and serving it pays.
--
-- Why. Measured on staging (16-17 December, step 'admin_scope_memo' at shadow, read as ai_hr_app with the functions
-- owned by ai_hr_owner, NOSUPERUSER NOBYPASSRLS, forced RLS on the company tree tables, the epoch and
-- admin_scope_serving), the two administration checks of the employment read rule over the largest tenant's
-- employment rows: 9660's installed bodies cost +9-12% over the previous bodies with the step off, and serving them
-- would not recover it. Two causes, both reproduced locally under the same roles:
--   * with the step off, every company-scoped grant still paid the served path's entry on every call: a SECURITY DEFINER
--     call of app.admin_scope_descendant and its read of admin_scope_serving (about 10 us a pair over a 40 us walk);
--     the one-call SQL bodies over PL/pgSQL workers cost the group administrator +10% too;
--   * served, every call read the epoch and serving rows through their owner policy, app.acting_as_owner(): a SQL
--     function with its own search_path, so never inlined, evaluated per row and set up again on every execution.
--
-- What changes.
--   1. The step's mode decides which bodies are installed. app.payroll_read_access_set_mode (through the existing mode
--      trigger on payroll_read_access_control) calls app.admin_scope_install_bodies in the same transaction:
--      * off ('legacy', 'shadow', or no step row): app.is_admin_for and app.can_admin_payroll_for are their previous
--        bodies byte for byte (2303 and 2304, kept as the _legacy copies and md5 checked), and app.has_role_for is
--        9660's PL/pgSQL body with the previous walk, app.is_company_descendant, in place of app.admin_scope_descendant.
--        Nothing reads the serving row or the epoch. app.has_role_for stays PL/pgSQL: its previous SQL body was a
--        SECURITY DEFINER function, never inlined, and dearer than 9660's (staging 254 against 197 us a call).
--      * 'precomputed': each is its _fast source with app.admin_scope_descendant_fast replaced by
--        app.admin_scope_descendant, as 9660 assembled them. app.is_admin_for_fast and app.can_admin_payroll_for_fast
--        become the previous SQL bodies with the walk replaced by app.admin_scope_descendant_fast (they were PL/pgSQL
--        copies of the same predicate), so the served bodies are the previous ones with one call renamed: the same plan
--        for a group-wide grant (which never reaches the walk), and the comparison checks exactly the served text.
--      The installed attributes, owner and grants never change (checked after every replacement). A replacement is
--      skipped when the body is already the one wanted. The workers 9660 added (app.admin_scope_is_admin_for,
--      app.admin_scope_can_admin_payroll_for) are no longer called and are dropped.
--      Rollback stays app.payroll_read_access_set_mode('admin_scope_memo','legacy') at READ COMMITTED (the mode trigger
--      still refuses other isolation levels): it now also puts the previous bodies back, in that transaction.
--      Per tenant serving is unchanged: precomputed bodies serve only a trusted tenant compared in the last two days,
--      as app.admin_scope_descendant decides on every pair; another tenant takes the walk.
--      Concurrency: CREATE OR REPLACE FUNCTION takes no lock a caller waits on; a statement already running keeps the
--      body it started with, the next statement plans with the new one, and both answer the same. Two mode changes
--      are serialised by the control row (FOR UPDATE in set_mode).
--   2. The owner policies of admin_scope_serving (9660) and company_organisation_source_epoch (2126) state
--      app.acting_as_owner()'s predicate as a plain qual: pg_has_role(current_user, <app_user's owner>, 'USAGE'), the
--      same function, arguments and schema-qualified names, so the same rows pass for the same role; the owner look-up
--      is an uncorrelated sub-query, evaluated once per statement instead of a function set up per row. Only these two
--      policies change: the walk's tables (company_organisation_mapping, company_organisation_run) keep theirs, so the
--      previous walk costs what it cost.
--
--   3. The epoch (2126's company_organisation_source_epoch) moves once per writing statement instead of once per row.
--      Why: every served call reads the tenant's epoch row (and its serving row) by key, and a statement writing N rows
--      of a source table left N versions of that one row. A 5,000-company insert left about 5,000, all live to the
--      writing transaction so never pruned in it: one read then cost 33 buffers against 2, and the 5,000-company first
--      calls measured 1.09-1.11 times the previous body on Actions, 2.48 times after three such tenants (run
--      49883597068). The revision is also the Group structure runs' freshness stamp (2126 and 5010 copy it into
--      company_organisation_run.source_epoch; app.company_org_run_fresh compares), so it must still move after every
--      writing statement: once per transaction would let a run prepared between two writes of one transaction read
--      fresh. Once per statement keeps exactly that: row triggers fire at the end of their statement, so the revision
--      only ever moved at statement boundaries; it now moves by one there.
--      * The row triggers of 2126 (app_user, assignment, business_unit, company, employment,
--        employment_organisation_classification, label_company_assignment, person, role_assignment and
--        app_external_identity) and 9660's on company_organisation_mapping become AFTER STATEMENT triggers over the
--        statement's transition tables, one per event, with the same rule per row (each tenant once, in tenant order).
--        They are named to fire first among each table's AFTER STATEMENT triggers, as the row bumps fired before all
--        of them: before 9660's admin_scope_tree_write_end lets the memo serve again.
--      * Unchanged, as row triggers: the run triggers (one run row per statement, with their WHEN), the tenant move,
--        TRUNCATE (every tenant), and the explicit bumps of 5012, 5070 and 8630 (one per call).
--      * The serving row is rewritten only when its copy changes.
--      * Both per-call tables: fillfactor 50 (updated versions stay on their page, heap-only), and autovacuum after 50
--        dead or inserted versions instead of a share of the table.
--
-- Not changed: the memo, its key and invalidation (9660's app.admin_scope_descendant, byte for byte), the comparison
-- (it calls the _fast copies by name), app.can_admin_perfcomp_for, app.admin_company_ids, any grant, and any table's
-- columns, keys or data. When the epoch moves is unchanged (after each writing statement); only by how much.
--
-- Locks: catalogue locks for the functions; ALTER POLICY takes ACCESS EXCLUSIVE on admin_scope_serving (owner only,
-- read only by the served path) and company_organisation_source_epoch (owner only: the served path and the tree
-- writers' bump) for a moment; replacing the triggers takes SHARE ROW EXCLUSIVE on the eleven tables (writes wait,
-- reads do not); ALTER TABLE SET takes SHARE UPDATE EXCLUSIVE on the two per-call tables. All under lock_timeout 5s,
-- so the migration fails rather than queues behind a writer. Applies as the restricted owner.
DO $admin_scope_mode_bodies_predecessor$
DECLARE r record;p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 -- 9660 as installed: the three bodies, the workers, the reference and served copies, the served path and the mode
 -- triggers' functions.
 FOR r IN SELECT * FROM (VALUES
  ('app.is_admin_for(uuid)','fad75d10f395b5f02c4f6e739c255110'),
  ('app.can_admin_payroll_for(uuid)','33de4826481e03be00b04d2e6f3769c2'),
  ('app.has_role_for(text,uuid)','9367fd8090fd2be91c37b3007696973d'),
  ('app.admin_scope_is_admin_for(uuid)','93b75fe5486cdd6214dcd386d28e5423'),
  ('app.admin_scope_can_admin_payroll_for(uuid)','917fc89ef22700947defbde0281e3c36'),
  ('app.is_admin_for_legacy(uuid)','8a83ceba9a9ccfcc503bf3591a38d6ef'),
  ('app.can_admin_payroll_for_legacy(uuid)','fc01a7300d64de6a324c63d973b98fd5'),
  ('app.is_admin_for_fast(uuid)','3336b76663e2b939da58806a5ff6d0c1'),
  ('app.can_admin_payroll_for_fast(uuid)','dd549b8d9c569d459ea2e2daf50da32c'),
  ('app.has_role_for_fast(text,uuid)','4bc131e1b2db7271fb35d7f06cd2c742'),
  ('app.admin_scope_descendant_fast(uuid,uuid)','6aa92c7f99ee522c987c71f05f8e338b'),
  ('app.is_company_descendant(uuid,uuid)','c2eef5afe581a29e6d041200bdcac85c'),
  ('app.acting_as_owner()','0666ef90c25d733f4c2d699d4c916c44'),
  ('app.admin_scope_serving_mode()','4cf4039e36802fe6b2953a6ea04f245b'),
  ('app.admin_scope_serving_truncated()','a7c2b33f3b16533d2a96fa1b4f5c6f73')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before building on it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 IF to_regprocedure('app.admin_scope_install_bodies(boolean)') IS NOT NULL THEN
  RAISE EXCEPTION 'app.admin_scope_install_bodies already exists' USING ERRCODE='55000';
 END IF;
 -- Nothing but the two bodies calls the workers this migration drops (function bodies record no dependency).
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_proc x WHERE x.prosrc ~ 'admin_scope_(is_admin_for|can_admin_payroll_for)\('
   AND x.oid NOT IN ('app.is_admin_for(uuid)'::regprocedure,'app.can_admin_payroll_for(uuid)'::regprocedure))
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_policy y WHERE pg_catalog.pg_get_expr(y.polqual,y.polrelid) ~ 'admin_scope_(is_admin_for|can_admin_payroll_for)\('
   OR pg_catalog.pg_get_expr(y.polwithcheck,y.polrelid) ~ 'admin_scope_(is_admin_for|can_admin_payroll_for)\(')
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_views w WHERE w.definition ~ 'admin_scope_(is_admin_for|can_admin_payroll_for)\(') THEN
  RAISE EXCEPTION 'Something else calls the 9660 workers; review before dropping them' USING ERRCODE='55000';
 END IF;
 -- The two policies restated below, exactly as 2126 and 9660 wrote them.
 FOR r IN SELECT * FROM (VALUES ('public.admin_scope_serving','admin_scope_serving_owner'),
  ('public.company_organisation_source_epoch','company_org_epoch_owner')) v(tbl,pol) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_policy y WHERE y.polrelid=r.tbl::regclass AND y.polname=r.pol AND y.polcmd='*' AND y.polpermissive
    AND y.polroles='{0}' AND pg_catalog.pg_get_expr(y.polqual,y.polrelid)='app.acting_as_owner()'
    AND pg_catalog.pg_get_expr(y.polwithcheck,y.polrelid)='app.acting_as_owner()')
   OR (SELECT count(*) FROM pg_catalog.pg_policy y WHERE y.polrelid=r.tbl::regclass)<>1
   OR NOT (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid=r.tbl::regclass) THEN
   RAISE EXCEPTION 'Unexpected policies on %; review before restating them',r.tbl USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$admin_scope_mode_bodies_predecessor$;
--> statement-breakpoint
-- The comparison's served side for the two invoker functions: their previous SQL bodies with the walk replaced by the
-- memo's reference copy (one call each, checked), as the installed served bodies will be with the served path's name.
-- Same attributes as before but the language (PL/pgSQL to SQL, as the functions they stand for). Owner only, unchanged.
DO $admin_scope_fast_sql$
DECLARE r record;src text;body text;before pg_catalog.pg_proc%ROWTYPE;after pg_catalog.pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.is_admin_for_legacy(uuid)','app.is_admin_for_fast(uuid)','app.is_admin_for_fast(p_company uuid)'),
  ('app.can_admin_payroll_for_legacy(uuid)','app.can_admin_payroll_for_fast(uuid)','app.can_admin_payroll_for_fast(p_company uuid)')) v(prev,fast,head) LOOP
  SELECT x.prosrc INTO src FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.prev);
  IF (length(src)-length(replace(src,'app.is_company_descendant(p_company, g.company_id)','')))<>length('app.is_company_descendant(p_company, g.company_id)')
   OR (length(src)-length(replace(src,'app.is_company_descendant(','')))<>length('app.is_company_descendant(') THEN
   RAISE EXCEPTION 'Unexpected % shape',r.prev USING ERRCODE='55000';
  END IF;
  body:=replace(src,'app.is_company_descendant(p_company, g.company_id)','app.admin_scope_descendant_fast(p_company, g.company_id)');
  SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fast);
  EXECUTE format('CREATE OR REPLACE FUNCTION %s RETURNS boolean LANGUAGE sql STABLE AS %L',r.head,body);
  SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fast);
  IF after.oid IS DISTINCT FROM before.oid OR after.prosrc IS DISTINCT FROM body OR after.prosecdef OR after.provolatile<>'s'
   OR after.proconfig IS NOT NULL OR after.proowner IS DISTINCT FROM before.proowner OR after.proacl IS DISTINCT FROM before.proacl
   OR after.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='sql') THEN
   RAISE EXCEPTION '% was not installed as assembled',r.fast USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$admin_scope_fast_sql$;
--> statement-breakpoint
-- The bodies for the step's mode (header, 1). Owner only: the mode triggers below call it, as their owner.
CREATE FUNCTION app.admin_scope_install_bodies(p_serve boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
-- Functions are named without their argument lists here (built with format), so this body reads as calling none of
-- them: it only rewrites their definitions.
DECLARE r record;fn regprocedure;src text;body text;before pg_catalog.pg_proc%ROWTYPE;after pg_catalog.pg_proc%ROWTYPE;
BEGIN
 IF p_serve IS NULL THEN RAISE EXCEPTION 'p_serve is required' USING ERRCODE='22004'; END IF;
 FOR r IN SELECT * FROM (VALUES
  ('is_admin_for','uuid','p_company uuid','LANGUAGE sql STABLE','sql','8a83ceba9a9ccfcc503bf3591a38d6ef','ac84e47d9dc522524f40321066aa116d'),
  ('can_admin_payroll_for','uuid','p_company uuid','LANGUAGE sql STABLE','sql','fc01a7300d64de6a324c63d973b98fd5','5f9666a5d6332870cd9da62a50ffc171'),
  ('has_role_for','text,uuid','p_role text,p_company uuid','LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp','plpgsql',
   NULL,'4bc131e1b2db7271fb35d7f06cd2c742')) v(name,argtypes,args,attrs,lang,prev_md5,fast_md5) LOOP
  fn:=to_regprocedure(format('app.%s(%s)',r.name,r.argtypes));
  SELECT x.prosrc INTO src FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(format('app.%s_fast(%s)',r.name,r.argtypes));
  IF fn IS NULL OR md5(src) IS DISTINCT FROM r.fast_md5
   OR (length(src)-length(replace(src,'app.admin_scope_descendant_fast(','')))<>length('app.admin_scope_descendant_fast(') THEN
   RAISE EXCEPTION 'app.%_fast is not the reviewed body',r.name USING ERRCODE='55000';
  END IF;
  IF p_serve THEN
   body:=replace(src,'app.admin_scope_descendant_fast(','app.admin_scope_descendant(');
  ELSIF r.prev_md5 IS NULL THEN
   body:=replace(src,'app.admin_scope_descendant_fast(','app.is_company_descendant(');
  ELSE
   SELECT x.prosrc INTO body FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(format('app.%s_legacy(%s)',r.name,r.argtypes));
   IF md5(body) IS DISTINCT FROM r.prev_md5 THEN RAISE EXCEPTION 'app.%_legacy is not the previous body',r.name USING ERRCODE='55000'; END IF;
  END IF;
  SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid=fn;
  CONTINUE WHEN before.prosrc=body;
  EXECUTE format('CREATE OR REPLACE FUNCTION app.%s(%s) RETURNS boolean %s AS %L',r.name,r.args,r.attrs,body);
  SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid=fn;
  IF NOT FOUND OR after.prosrc IS DISTINCT FROM body OR after.prosecdef IS DISTINCT FROM before.prosecdef
   OR after.provolatile<>before.provolatile OR after.procost<>before.procost OR after.prorows<>before.prorows OR after.proparallel<>before.proparallel
   OR after.proleakproof IS DISTINCT FROM before.proleakproof OR after.proisstrict IS DISTINCT FROM before.proisstrict
   OR after.prolang IS DISTINCT FROM before.prolang OR after.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname=r.lang)
   OR after.proconfig IS DISTINCT FROM before.proconfig OR after.proowner IS DISTINCT FROM before.proowner OR after.proacl IS DISTINCT FROM before.proacl
   OR after.prosupport IS DISTINCT FROM before.prosupport OR after.prorettype IS DISTINCT FROM before.prorettype
   OR after.proargnames IS DISTINCT FROM before.proargnames OR after.proargtypes IS DISTINCT FROM before.proargtypes THEN
   RAISE EXCEPTION 'app.% attributes changed',r.name USING ERRCODE='55000';
  END IF;
 END LOOP;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_scope_install_bodies(boolean) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The mode triggers' functions: as 9660 wrote them, then the bodies for the mode they copy. A DELETE of the step row
-- (or a TRUNCATE of the control table) leaves the step off.
CREATE OR REPLACE FUNCTION app.admin_scope_serving_mode() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed'
  AND ((TG_OP<>'DELETE' AND NEW.step='admin_scope_memo') OR (TG_OP<>'INSERT' AND OLD.step='admin_scope_memo')) THEN
  RAISE EXCEPTION 'Change the admin_scope_memo mode under READ COMMITTED' USING ERRCODE='25001';
 END IF;
 IF TG_OP<>'DELETE' AND NEW.step='admin_scope_memo' THEN
  UPDATE public.admin_scope_serving s SET mode=NEW.mode WHERE s.mode IS DISTINCT FROM NEW.mode;
  PERFORM app.admin_scope_install_bodies(NEW.mode='precomputed');
 ELSIF TG_OP<>'INSERT' AND OLD.step='admin_scope_memo' THEN
  UPDATE public.admin_scope_serving s SET mode='legacy' WHERE s.mode<>'legacy';
  PERFORM app.admin_scope_install_bodies(false);
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.admin_scope_serving_truncated() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'Truncate the 7460 tables under READ COMMITTED' USING ERRCODE='25001';
 END IF;
 IF TG_TABLE_NAME='payroll_read_access_control' THEN
  UPDATE public.admin_scope_serving s SET mode='legacy' WHERE s.mode<>'legacy';
  PERFORM app.admin_scope_install_bodies(false);
 ELSE
  DELETE FROM public.admin_scope_serving;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- The bodies for the step's mode now (on every installation the step is off or 'shadow' when this applies, so the
-- previous bodies; 'precomputed' installs the served ones).
SELECT app.admin_scope_install_bodies(coalesce((SELECT c.mode='precomputed' FROM public.payroll_read_access_control c WHERE c.step='admin_scope_memo'),false));
--> statement-breakpoint
DROP FUNCTION app.admin_scope_is_admin_for(uuid),app.admin_scope_can_admin_payroll_for(uuid);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- Header, 2: app.acting_as_owner()'s predicate as a plain qual (0312: pg_has_role(current_user, <owner of
-- public.app_user>, 'USAGE'), its search_path pg_catalog, public, pg_temp; every name here is schema-qualified).
ALTER POLICY admin_scope_serving_owner ON public.admin_scope_serving
 USING (pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE'))
 WITH CHECK (pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE'));
--> statement-breakpoint
ALTER POLICY company_org_epoch_owner ON public.company_organisation_source_epoch
 USING (pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE'))
 WITH CHECK (pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE'));
--> statement-breakpoint
-- Header, 3: the epoch moves once per writing statement, not once per row. Every check below must hold first.
DO $admin_scope_epoch_statement_predecessor$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.company_org_source_changed()','d6aa4e45fa55f2fc780dc66c843e19c5'),
  ('app.company_org_identity_changed()','6a251776667757d5dc32b3e66bdf6163'),
  ('app.admin_scope_mapping_epoch()','a99b8c15aba12ceae5e57f1b3bd0b07b'),
  ('app.admin_scope_serving_trust()','32418836fbef4eb029d04a65c9a88461')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before building on it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 -- The row triggers replaced below, exactly: AFTER INSERT OR UPDATE OR DELETE FOR EACH ROW, no WHEN, no columns, enabled;
 -- and nothing else fires the three functions.
 FOR r IN SELECT * FROM (VALUES
  ('public.app_user','company_org_user_epoch','app.company_org_source_changed()'),
  ('public.assignment','company_org_assignment_epoch','app.company_org_source_changed()'),
  ('public.business_unit','company_org_bu_epoch','app.company_org_source_changed()'),
  ('public.company','company_org_company_epoch','app.company_org_source_changed()'),
  ('public.employment','company_org_employment_epoch','app.company_org_source_changed()'),
  ('public.employment_organisation_classification','company_org_classification_epoch','app.company_org_source_changed()'),
  ('public.label_company_assignment','company_org_criteria_epoch','app.company_org_source_changed()'),
  ('public.person','company_org_person_epoch','app.company_org_source_changed()'),
  ('public.role_assignment','company_org_grant_epoch','app.company_org_source_changed()'),
  ('public.app_external_identity','company_org_identity_epoch','app.company_org_identity_changed()'),
  ('public.company_organisation_mapping','admin_scope_mapping_epoch','app.admin_scope_mapping_epoch()')) v(tbl,trg,fn) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid=r.tbl::regclass AND t.tgname=r.trg AND t.tgfoid=r.fn::regprocedure
    AND t.tgtype=29 AND t.tgqual IS NULL AND t.tgattr::text='' AND t.tgenabled='O' AND NOT t.tgisinternal AND t.tgnargs=0) THEN
   RAISE EXCEPTION 'Unexpected trigger % on %; review before replacing it',r.trg,r.tbl USING ERRCODE='55000';
  END IF;
 END LOOP;
 IF (SELECT count(*) FROM pg_catalog.pg_trigger t WHERE t.tgfoid IN ('app.company_org_source_changed()'::regprocedure,
   'app.company_org_identity_changed()'::regprocedure,'app.admin_scope_mapping_epoch()'::regprocedure))<>11
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc x WHERE x.prosrc ~ '(company_org_source_changed|company_org_identity_changed|admin_scope_mapping_epoch)\(') THEN
  RAISE EXCEPTION 'Something else uses the epoch row-trigger functions; review before replacing them' USING ERRCODE='55000';
 END IF;
 IF to_regprocedure('app.company_org_source_rows_changed()') IS NOT NULL OR to_regprocedure('app.company_org_identity_rows_changed()') IS NOT NULL
  OR to_regprocedure('app.admin_scope_mapping_rows_epoch()') IS NOT NULL THEN
  RAISE EXCEPTION 'The statement-level epoch functions already exist' USING ERRCODE='55000';
 END IF;
END;
$admin_scope_epoch_statement_predecessor$;
--> statement-breakpoint
-- The nine source tables (2126's app.company_org_source_changed): a row bumped its own tenant, the old row's for a
-- DELETE and the new row's otherwise. Now each tenant in the statement's rows is bumped once, in tenant order (two
-- statements bump overlapping tenants in the same order, so they cannot deadlock on the epoch rows).
CREATE FUNCTION app.company_org_source_rows_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  INSERT INTO public.company_organisation_source_epoch AS e(tenant_id,revision) SELECT DISTINCT o.tenant_id,1 FROM old_rows o ORDER BY 1
   ON CONFLICT(tenant_id) DO UPDATE SET revision=e.revision+1;
 ELSE
  INSERT INTO public.company_organisation_source_epoch AS e(tenant_id,revision) SELECT DISTINCT n.tenant_id,1 FROM new_rows n ORDER BY 1
   ON CONFLICT(tenant_id) DO UPDATE SET revision=e.revision+1;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- app_external_identity (2126's app.company_org_identity_changed): the tenant of the row's user, when it has one.
CREATE FUNCTION app.company_org_identity_rows_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  INSERT INTO public.company_organisation_source_epoch AS e(tenant_id,revision)
   SELECT DISTINCT u.tenant_id,1 FROM old_rows o JOIN public.app_user u ON u.id=o.app_user_id WHERE u.tenant_id IS NOT NULL ORDER BY 1
   ON CONFLICT(tenant_id) DO UPDATE SET revision=e.revision+1;
 ELSE
  INSERT INTO public.company_organisation_source_epoch AS e(tenant_id,revision)
   SELECT DISTINCT u.tenant_id,1 FROM new_rows n JOIN public.app_user u ON u.id=n.app_user_id WHERE u.tenant_id IS NOT NULL ORDER BY 1
   ON CONFLICT(tenant_id) DO UPDATE SET revision=e.revision+1;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- company_organisation_mapping (9660's app.admin_scope_mapping_epoch): the old row's tenant (UPDATE, DELETE) and the
-- new row's (INSERT, UPDATE), each only while its run is published or gone.
CREATE FUNCTION app.admin_scope_mapping_rows_epoch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO public.company_organisation_source_epoch AS e(tenant_id,revision)
   SELECT DISTINCT n.tenant_id,1 FROM new_rows n
    WHERE NOT EXISTS(SELECT 1 FROM public.company_organisation_run x WHERE x.id=n.run_id AND x.state<>'published') ORDER BY 1
   ON CONFLICT(tenant_id) DO UPDATE SET revision=e.revision+1;
 ELSIF TG_OP='DELETE' THEN
  INSERT INTO public.company_organisation_source_epoch AS e(tenant_id,revision)
   SELECT DISTINCT o.tenant_id,1 FROM old_rows o
    WHERE NOT EXISTS(SELECT 1 FROM public.company_organisation_run x WHERE x.id=o.run_id AND x.state<>'published') ORDER BY 1
   ON CONFLICT(tenant_id) DO UPDATE SET revision=e.revision+1;
 ELSE
  INSERT INTO public.company_organisation_source_epoch AS e(tenant_id,revision)
   SELECT DISTINCT z.tenant_id,1 FROM (
    SELECT o.tenant_id FROM old_rows o WHERE NOT EXISTS(SELECT 1 FROM public.company_organisation_run x WHERE x.id=o.run_id AND x.state<>'published')
    UNION ALL
    SELECT n.tenant_id FROM new_rows n WHERE NOT EXISTS(SELECT 1 FROM public.company_organisation_run x WHERE x.id=n.run_id AND x.state<>'published')) z
   ORDER BY 1
   ON CONFLICT(tenant_id) DO UPDATE SET revision=e.revision+1;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.company_org_source_rows_changed(),app.company_org_identity_rows_changed(),app.admin_scope_mapping_rows_epoch() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The triggers, one per event (a trigger with transition tables takes one event). Named aa_* so that each fires first
-- among its table's AFTER STATEMENT triggers (they fire in name order, after every AFTER ROW trigger), as the row bumps
-- did: in particular before 9660's admin_scope_tree_write_end lets the memo serve again on company and the mapping.
DO $admin_scope_epoch_statement_triggers$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public.app_user','company_org_user_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.assignment','company_org_assignment_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.business_unit','company_org_bu_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.company','company_org_company_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.employment','company_org_employment_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.employment_organisation_classification','company_org_classification_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.label_company_assignment','company_org_criteria_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.person','company_org_person_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.role_assignment','company_org_grant_epoch','company_org','app.company_org_source_rows_changed'),
  ('public.app_external_identity','company_org_identity_epoch','company_org_identity','app.company_org_identity_rows_changed'),
  ('public.company_organisation_mapping','admin_scope_mapping_epoch','admin_scope_mapping','app.admin_scope_mapping_rows_epoch')) v(tbl,old_trg,stem,fn) LOOP
  EXECUTE format('DROP TRIGGER %I ON %s',r.old_trg,r.tbl);
  EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON %s REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION %s()',
   'aa_'||r.stem||'_epoch_insert',r.tbl,r.fn);
  EXECUTE format('CREATE TRIGGER %I AFTER UPDATE ON %s REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION %s()',
   'aa_'||r.stem||'_epoch_update',r.tbl,r.fn);
  EXECUTE format('CREATE TRIGGER %I AFTER DELETE ON %s REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION %s()',
   'aa_'||r.stem||'_epoch_delete',r.tbl,r.fn);
 END LOOP;
 -- Each new trigger is its table's first AFTER STATEMENT trigger.
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_trigger a JOIN pg_catalog.pg_trigger o ON o.tgrelid=a.tgrelid AND NOT o.tgisinternal
   AND (o.tgtype & 1)=0 AND (o.tgtype & 2)=0 AND (o.tgtype & 64)=0 AND (o.tgtype & a.tgtype & 28)<>0 AND o.tgname<a.tgname AND o.tgname NOT LIKE 'aa\_%'
   WHERE a.tgname LIKE 'aa\_%\_epoch\_%' AND a.tgfoid IN ('app.company_org_source_rows_changed()'::regprocedure,
    'app.company_org_identity_rows_changed()'::regprocedure,'app.admin_scope_mapping_rows_epoch()'::regprocedure)) THEN
  RAISE EXCEPTION 'An AFTER STATEMENT trigger would fire before an epoch bump; review the trigger names' USING ERRCODE='55000';
 END IF;
END;
$admin_scope_epoch_statement_triggers$;
--> statement-breakpoint
DROP FUNCTION app.company_org_source_changed(),app.company_org_identity_changed(),app.admin_scope_mapping_epoch();
--> statement-breakpoint
-- The serving row is rewritten only when its copy changes (a comparison that finds the same trust and time, or a
-- repeated write, leaves the row and its version as they are). Otherwise as 9660 wrote it.
CREATE OR REPLACE FUNCTION app.admin_scope_serving_trust() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m text;
BEGIN
 IF TG_OP<>'INSERT' AND OLD.step='admin_scope_memo' AND (TG_OP='DELETE' OR NEW.step IS DISTINCT FROM 'admin_scope_memo' OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN
  DELETE FROM public.admin_scope_serving s WHERE s.tenant_id=OLD.tenant_id;
 END IF;
 IF TG_OP<>'DELETE' AND NEW.step='admin_scope_memo' THEN
  SELECT c.mode INTO m FROM public.payroll_read_access_control c WHERE c.step='admin_scope_memo' FOR SHARE;
  INSERT INTO public.admin_scope_serving AS s(tenant_id,mode,trusted,last_compared_at) VALUES(NEW.tenant_id,m,NEW.trusted,NEW.last_compared_at)
   ON CONFLICT(tenant_id) DO UPDATE SET mode=excluded.mode,trusted=excluded.trusted,last_compared_at=excluded.last_compared_at
   WHERE (s.mode,s.trusted,s.last_compared_at) IS DISTINCT FROM (excluded.mode,excluded.trusted,excluded.last_compared_at);
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- The two rows every served call reads: room on their pages for updated versions (heap-only, no new index entry), and
-- their committed dead versions vacuumed after a small fixed count instead of a share of a table this small.
ALTER TABLE public.company_organisation_source_epoch SET (fillfactor=50,autovacuum_vacuum_scale_factor=0,autovacuum_vacuum_threshold=50,autovacuum_vacuum_insert_scale_factor=0,autovacuum_vacuum_insert_threshold=50);
--> statement-breakpoint
ALTER TABLE public.admin_scope_serving SET (fillfactor=50,autovacuum_vacuum_scale_factor=0,autovacuum_vacuum_threshold=50,autovacuum_vacuum_insert_scale_factor=0,autovacuum_vacuum_insert_threshold=50);
