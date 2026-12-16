-- Allocated 16 December 2026 (docs/MIGRATION-ALLOCATION.md): 9660_access_admin_scope_fast_path, idx 13060, when 1795495009660 (first allocated as 9620, idx 13020; renumbered above BOARD 1's 9640 the same day).
-- Applies after the combined board release's 9560, 9580 and 9600, and after BOARD 1's 9640.
--
-- Access-primitive sweep, Part 1.2 (docs/adr/2026-12-14-access-primitive-sweep.md, amended 16 December 2026): the
-- administration-scope fast path. Five shared access functions keep their names, signatures, security, attributes,
-- owner, grants and answers; only how they compute changes, behind a new 7460 read-switch step 'admin_scope_memo'.
-- Installed inert: the step is 'legacy', and every answer is computed as today.
--   app.is_admin_for(uuid), app.can_admin_payroll_for(uuid): one-call SQL bodies over new PL/pgSQL workers (below)
--   app.has_role_for(text,uuid): a new PL/pgSQL body (below)
--   app.can_admin_perfcomp_for(uuid), app.admin_company_ids(): unchanged; they call the first ones.
--
-- Why: each call of the three re-derives, for every company-scoped grant in the session's claims, whether the company
-- lies under the grant's company by walking the company tree upwards one parent at a time
-- (app.is_company_descendant -> company_org_descendant_for_tenant -> company_org_parent_for_tenant: a probe of company
-- and a probe of the latest published organisation mapping per level). Policies and readers call them once per row, so
-- a company administrator pays that walk on every row; a group-wide grant (company NULL) answers without it.
--
-- Mechanism. Each of the three is computed by a PL/pgSQL body (its plans kept for the session, so callers that re-plan
-- per row do not re-plan it; measured in the test). app.has_role_for, already SECURITY DEFINER, becomes that body.
-- app.is_admin_for and app.can_admin_payroll_for stay SQL functions, invoker, without settings, whose whole body is
-- one call of their worker, app.admin_scope_is_admin_for(uuid) and app.admin_scope_can_admin_payroll_for(uuid) (PL/pgSQL,
-- invoker, STABLE, executable as the functions they serve): no sub-query, so the planner inlines the call into the
-- caller (the previous `SELECT EXISTS (...)` bodies were never inlined and were planned again on every call under a
-- caller that re-plans per row, the cost Part 1.1 measured under personnel_posting's read rule); the policies calling
-- the two keep calling a SQL invoker function, as before. In each body app.is_company_descendant is replaced by
-- app.admin_scope_descendant, which answers exactly as app.is_company_descendant does:
--   * when the step serves the session (below), from a per-transaction memo of the walk's own answers: the first call
--     for a (company, grant company) pair walks (app.is_company_descendant's walk, one query a level) and keeps the
--     answer in the transaction-local setting app.admin_scope_memo_<hh> (hh: the company id's first two hex digits,
--     so a lookup reads one of 256 parts) as '<key>;<company>><grant company>=1;' (or '=0'); a later call for the same
--     pair under the same key reads it back. Nothing is read beyond what the walk reads, so the memo never holds more
--     than the pairs the transaction asked about. Each part stops growing past 512 bytes (about 7 answers, about 1,700
--     in all; later pairs walk every time): a transaction-local setting is copied on every write, so a small part keeps
--     a pair's first call no dearer than the walk (measured at 5,000 companies). A raise and NULL arguments are never
--     kept.
--   * otherwise by app.is_company_descendant itself: the previous answer and any error.
--   <the step serves this session>: the session has a user (app.user_id is not empty), no statement writing the company
--   tree is running (below), the step's mode is 'precomputed', and the tenant has a trusted row for the step written by
--   a clean comparison in the last two days (a tenant never compared, or whose nightly comparison stopped finishing, is
--   not served). One statement reads it, on every call in the calling statement's snapshot: the tenant's row of
--   public.admin_scope_serving (below) by primary key, and, only when that row serves, the epoch revision by primary
--   key. That row holds the step's mode and the tenant's trust and last comparison time, copied by triggers in the
--   transaction that writes payroll_read_access_control or payroll_read_access_tenant, so it changes when they
--   commit and is read as they would be: a rollback to 'legacy' or a comparison that withdraws trust committed by
--   another connection stops serving from the next statement (an inner statement of a running PL/pgSQL job
--   included), and from the next statement of the same transaction or DO block that wrote it. Two days are measured
--   against now() in the reader, as before. The revision stays on the epoch row: the epoch row is locked by every
--   writer of the company tree, employment, person and grants until it commits, so a copy of the mode on it (or a
--   row its bump also wrote) would make a rollback wait for those transactions. A write of a tenant's trust holds the
--   step's control row (FOR SHARE) until it commits, so app.payroll_read_access_set_mode (lock_timeout 5s) fails
--   rather than waits while a comparison is open: the nightly check commits each tenant's comparison on its own; a
--   hand-run comparison of many tenants in one transaction holds a rollback off for its length. The mode and TRUNCATE
--   triggers refuse a write outside READ COMMITTED (an older snapshot would miss a newer tenant's copy).
--   <key>: md5 of the tenant's company_organisation_source_epoch.revision (read by primary key on every call, in the
--   calling statement's snapshot) and the tenant, user, roles, grants and agent principal settings (the full claims),
--   each written by quote_nullable and joined by '|' (one tuple per text). The text is built on every call and hashed
--   only when it differs from the last one (kept in app.admin_scope_memo_source, its hash in app.admin_scope_memo_key,
--   both transaction-local). Any difference empties the memo's part. The transaction's now(), which fixes
--   the mapping's effective date, is the same for the memo's whole life (the transaction).
--
-- Invalidation (owner decision 16 December 2026: the company-organisation epoch, not access_profile_write_generation,
-- which no write to the company tree changes). Every input of the walk is in company, company_organisation_mapping
-- and company_organisation_run:
--   * company: 2126's row trigger company_org_company_epoch already bumps the tenant's epoch on every INSERT, UPDATE and
--     DELETE (pinned below), for the row's new tenant; a company moved to another tenant (owner only: the application's
--     tenant_isolation check refuses it) also bumps the tenant it leaves (admin_scope_company_tenant_moved).
--   * company_organisation_mapping and company_organisation_run: this migration adds row triggers that bump the same
--     epoch row, with the same statement (INSERT ... ON CONFLICT DO UPDATE revision+1), when a write can change a parent:
--     a mapping row of a published run (or of a run that no longer exists), and a run entering or leaving 'published' or
--     a published run's effective date, publication time or key changing. A mapping row of a run being prepared or
--     staged is read by nothing until its run is published, which bumps. This closes 8230's gap: a Business Unit
--     decision publishes runs and mapping rows without bumping the epoch. It changes one existing behaviour: a 8230
--     publication now ends the freshness of other prepared Group structure runs of the tenant
--     (company_org_run_fresh), as 2126 and 8630 publications already do. No new lock class: the bump takes the same
--     epoch row lock that company's row trigger takes, and 8230 takes the tenant's company-organisation advisory lock
--     before it, the order company_org_lock() uses.
--   * Within the writing statement the epoch moves only when its AFTER ROW triggers run, so a statement-level depth
--     (app.admin_scope_tree_writes, incremented by a BEFORE STATEMENT trigger and decremented by an AFTER STATEMENT
--     trigger on all three tables) stops the memo serving until the statement has finished; a statement that fails
--     takes its setting change with it (transaction-local settings roll back with the subtransaction).
--   * TRUNCATE fires no row trigger: an AFTER TRUNCATE trigger on the three tables bumps every tenant's epoch (creating
--     the row of a tenant that has none).
--   * The memo lives in a transaction-local setting, so it ends with the transaction, and a savepoint rolled back
--     restores the setting as it was. Another transaction's commit is seen by the next statement through the epoch
--     row, exactly when the previous walk would see the tree change (READ COMMITTED).
-- Not covered, as for every trigger: session_replication_role=replica and disabled triggers (superuser and owner only).
-- That includes the serving row's copy of the mode and trust (below): a mode written with triggers off leaves the copy
-- as it was, so a rollback must be made with triggers on (app.payroll_read_access_set_mode is).
--
-- The setting is written by the application role as the claims are: a session that can write app.admin_scope_memo_<hh> can
-- write app.grants, so a forged memo grants nothing a forged claim could not. The comparison leaves its own claims'
-- memo behind; the caller's claims, restored after it, key a different memo. Its key and tokens are matched exactly
-- (uuid text between ';' delimiters), and a memo with another key is replaced, never read. It holds only answers to
-- pairs the session itself asked about. app.admin_scope_memo_key is the same kind of setting: writing it to match a
-- forged part needs the same app.* writes.
--
-- Comparison: app.admin_scope_compare(tenant), operator only; the generic app.payroll_read_access_compare hands the
-- step to it (one line after BEGIN), so app.payroll_read_access_retrust and the nightly
-- scripts/payroll-read-access-check.ts work unchanged. For every user who holds a company-scoped assignment (plus 20
-- others as a control), under all of the user's assignments and under each alone, for every company of the tenant
-- (plus no company, an unknown id and another tenant's company), it evaluates the previous bodies (the _legacy copies)
-- and the new ones as if served (the _fast copies): is_admin_for, can_admin_payroll_for, can_admin_perfcomp_for's
-- composition, has_role_for for every role (and NULL), admin_company_ids' set, and the descendant predicate for every
-- claimed ancestor; then the predicate for every company of the tenant as an ancestor (up to 300 companies). Value and
-- raise differences are counted, company by company when anything raised. Any difference marks the tenant untrusted,
-- so its calls take the previous walk; app.payroll_read_access_retrust('admin_scope_memo', tenant) re-trusts only a
-- clean comparison. Rollback: app.payroll_read_access_set_mode('admin_scope_memo','legacy'). The comparison runs in
-- one transaction, so it checks answers read back from the memo against the walk, but not invalidation across writes:
-- the tests cover that (test/access-admin-scope-fast-path.test.ts).
--
-- Locks: catalogue locks for the functions; CREATE TRIGGER takes SHARE ROW EXCLUSIVE on company,
-- company_organisation_mapping, company_organisation_run, payroll_read_access_control and payroll_read_access_tenant
-- for a moment (lock_timeout 5s); one row in payroll_read_access_control. One new owner-only table
-- (admin_scope_serving, empty: the step is new, so no tenant has a row for it); no existing table's column, index,
-- policy or data changes. Applies as the restricted owner.
DO $admin_scope_predecessor$
DECLARE r record;p pg_catalog.pg_proc%ROWTYPE;owner_oid oid;
BEGIN
 IF to_regclass('public.payroll_read_access_control') IS NULL OR to_regclass('public.payroll_read_access_tenant') IS NULL THEN
  RAISE EXCEPTION 'The 7460 read switch is missing' USING ERRCODE='55000';
 END IF;
 IF to_regclass('public.company_organisation_source_epoch') IS NULL OR to_regclass('public.company_organisation_mapping') IS NULL
  OR to_regclass('public.company_organisation_run') IS NULL THEN
  RAISE EXCEPTION 'The 2126 company organisation tables are missing' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.payroll_read_access_control WHERE step='admin_scope_memo') THEN
  RAISE EXCEPTION 'Read switch step admin_scope_memo already exists' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_proc x JOIN pg_catalog.pg_namespace n ON n.oid=x.pronamespace WHERE n.nspname='app'
   AND (x.proname LIKE 'admin\_scope\_%' OR x.proname IN ('is_admin_for_legacy','is_admin_for_fast','can_admin_payroll_for_legacy',
    'can_admin_payroll_for_fast','has_role_for_legacy','has_role_for_fast')))
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgname LIKE 'admin\_scope\_%') OR to_regclass('public.admin_scope_serving') IS NOT NULL THEN
  RAISE EXCEPTION 'Unexpected admin_scope helpers; review before installing' USING ERRCODE='55000';
 END IF;
 -- The three bodies replaced here and the two that call them, exactly as installed (2303, 2304, 0603, 0099, 7360),
 -- with the attributes they keep.
 owner_oid:=(SELECT o.oid FROM pg_catalog.pg_roles o WHERE o.rolname=current_user);
 FOR r IN SELECT * FROM (VALUES
  ('app.is_admin_for(uuid)','8a83ceba9a9ccfcc503bf3591a38d6ef',false,NULL::text[]),
  ('app.can_admin_payroll_for(uuid)','fc01a7300d64de6a324c63d973b98fd5',false,NULL),
  ('app.has_role_for(text,uuid)','e8a6315d53cf3e89b21852823e1d3589',true,ARRAY['search_path=pg_catalog, public, pg_temp']),
  ('app.can_admin_perfcomp_for(uuid)','57f094709f0279dfb4c21c4002d064c1',false,NULL),
  ('app.admin_company_ids()','721d53202139c58af14d02b22b62d66f',true,ARRAY['search_path=pg_catalog, public, pg_temp'])) v(fn,body,definer,config) LOOP
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure(r.fn);
  IF NOT FOUND OR md5(p.prosrc) IS DISTINCT FROM r.body OR p.prosecdef IS DISTINCT FROM r.definer OR p.proconfig IS DISTINCT FROM r.config
   OR p.provolatile<>'s' OR p.proretset OR p.procost<>100 OR p.proparallel<>'u' OR p.proisstrict OR p.proleakproof
   OR p.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='sql')
   OR p.proowner IS DISTINCT FROM owner_oid THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before restating it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 -- Bodies the memo re-derives (the walk and its parent rule), relies on (the claims and session readers, the epoch
 -- bump of company's row trigger), or plugs into (the generic comparison, its re-trust and the mode switch).
 FOR r IN SELECT * FROM (VALUES
  ('app.is_company_descendant(uuid,uuid)','c2eef5afe581a29e6d041200bdcac85c'),
  ('app.company_org_descendant_for_tenant(uuid,uuid,uuid)','611ae737787339a50c98e136d4b0e964'),
  ('app.company_org_parent_for_tenant(uuid,uuid)','3ae3f6628230ba9775a4a5609922e1e2'),
  ('app.grants_have_role_for(jsonb,text,uuid)','3f18bf0fb0482ea472c649521198989c'),
  ('app.current_grants()','679ec30dd6af3cbb0062da878bb11a8e'),
  ('app.current_user_id()','3bc28e512c0d45b405e5e34682c31d25'),
  ('app.current_tenant_id()','b69de56599d1d372c0a775eccd111aef'),
  ('app.acting_as_owner()','0666ef90c25d733f4c2d699d4c916c44'),
  ('app.company_org_source_changed()','d6aa4e45fa55f2fc780dc66c843e19c5'),
  ('app.payroll_read_access_compare(text,uuid)','27504dac65549dbd91c0e9e8aaeee514'),
  ('app.payroll_read_access_retrust(text,uuid)','119e659c55b3421080d6a02ecd7dbe18'),
  ('app.payroll_read_access_set_mode(text,text)','1fe2d254ccb8d0585e777c3f44d91538')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before building on it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 -- company's epoch bump: AFTER ... FOR EACH ROW on INSERT, UPDATE and DELETE (tgtype 1|4|8|16), enabled, calling the
 -- reviewed function. Without it a company insert, delete or parent change would leave a memo standing.
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid='public.company'::regclass AND t.tgname='company_org_company_epoch'
   AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=29 AND t.tgfoid='app.company_org_source_changed()'::regprocedure
   AND t.tgqual IS NULL AND t.tgattr='') THEN
  RAISE EXCEPTION 'company_org_company_epoch is not the 2126 epoch trigger; review before keying on the epoch' USING ERRCODE='55000';
 END IF;
 -- The epoch is per tenant (primary key tenant_id) and owner only; the definers below read and write it, the company
 -- tree tables and the 7460 tables as their owner, which their policies admit only when it acts as the storage owner.
 IF (SELECT array_agg(a.attname::text ORDER BY a.attnum) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
   WHERE i.indrelid='public.company_organisation_source_epoch'::regclass AND i.indisprimary) IS DISTINCT FROM ARRAY['tenant_id'] THEN
  RAISE EXCEPTION 'company_organisation_source_epoch is not keyed by tenant' USING ERRCODE='55000';
 END IF;
 IF NOT pg_catalog.pg_has_role(owner_oid,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::regclass),'USAGE') THEN
  RAISE EXCEPTION 'The access functions are not owned by the storage owner' USING ERRCODE='55000';
 END IF;
 FOR r IN SELECT * FROM (VALUES ('public.company','SELECT'),('public.company_organisation_mapping','SELECT'),('public.company_organisation_run','SELECT'),
  ('public.company_organisation_source_epoch','SELECT'),('public.company_organisation_source_epoch','INSERT'),('public.company_organisation_source_epoch','UPDATE'),
  ('public.payroll_read_access_control','SELECT'),('public.payroll_read_access_control','UPDATE'),('public.tenant','REFERENCES'),
  ('public.payroll_read_access_tenant','SELECT'),('public.payroll_read_access_tenant','INSERT'),
  ('public.payroll_read_access_tenant','UPDATE')) v(tbl,priv) LOOP
  IF NOT pg_catalog.has_table_privilege(owner_oid,r.tbl::regclass,r.priv) THEN
   RAISE EXCEPTION 'The access function owner cannot % %',r.priv,r.tbl USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$admin_scope_predecessor$;
--> statement-breakpoint
-- The previous bodies, byte for byte from the installed source (md5 checked above): the reference side of the
-- comparison. Same language and attributes as the functions they come from. Owner only.
DO $admin_scope_legacy$
DECLARE r record;src text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.is_admin_for(uuid)','app.is_admin_for_legacy(p_company uuid)','LANGUAGE sql STABLE','8a83ceba9a9ccfcc503bf3591a38d6ef'),
  ('app.can_admin_payroll_for(uuid)','app.can_admin_payroll_for_legacy(p_company uuid)','LANGUAGE sql STABLE','fc01a7300d64de6a324c63d973b98fd5'),
  ('app.has_role_for(text,uuid)','app.has_role_for_legacy(p_role text,p_company uuid)','LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp',
   'e8a6315d53cf3e89b21852823e1d3589')) v(fn,head,attrs,body) LOOP
  SELECT x.prosrc INTO src FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn);
  IF md5(src) IS DISTINCT FROM r.body THEN RAISE EXCEPTION 'Unexpected % body',r.fn USING ERRCODE='55000'; END IF;
  EXECUTE format('CREATE FUNCTION %s RETURNS boolean %s AS %L',r.head,r.attrs,src);
 END LOOP;
END;
$admin_scope_legacy$;
--> statement-breakpoint
-- The memo as if the step served the session (the comparison's side, and the text the served path runs: the body of
-- app.admin_scope_descendant below is assembled from this source). Owner only. Every answer is the walk's own, kept for
-- the rest of the transaction under the key; a later call for the same pair reads it back. The walk is
-- app.is_company_descendant's (app.company_org_descendant_for_tenant for the session's tenant, both pinned above with
-- app.company_org_parent_for_tenant), written out with each level's company probe and parent rule in one query: the
-- same companies visited in the same order, the same stops (a company not in the tenant, the ancestor, a cycle), the
-- same parent rule; it saves two function calls and one query per level, so a pair's first call costs no more than the
-- previous walk. Raises propagate as from the walk, and nothing is kept for them. NULL arguments take
-- app.is_company_descendant itself and are not kept.
CREATE FUNCTION app.admin_scope_descendant_fast(p_child uuid,p_ancestor uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE k text;memo text;r bigint;hit integer;answer boolean;bucket text;t uuid;cur uuid;nxt uuid;seen uuid[];
BEGIN
 SELECT e.revision INTO r FROM public.company_organisation_source_epoch e WHERE e.tenant_id=app.current_tenant_id();
 IF p_child IS NOT NULL AND p_ancestor IS NOT NULL THEN
  -- The key's source: the revision and the five claims, each as quote_nullable writes it (NULL, or one quoted literal
  -- with its quotes doubled), so the joined text names one tuple. Hashed only when it changes.
  k:=concat_ws('|',quote_nullable(r::text),quote_nullable(current_setting('app.tenant_id',true)),quote_nullable(current_setting('app.user_id',true)),
   quote_nullable(current_setting('app.roles',true)),quote_nullable(current_setting('app.grants',true)),quote_nullable(current_setting('app.agent_principal_id',true)));
  IF k IS DISTINCT FROM current_setting('app.admin_scope_memo_source',true) THEN
   PERFORM set_config('app.admin_scope_memo_source',k,true),set_config('app.admin_scope_memo_key',md5(k),true);
  END IF;
  k:=current_setting('app.admin_scope_memo_key',true);
  bucket:='app.admin_scope_memo_'||left(p_child::text,2);
  memo:=current_setting(bucket,true);
  IF memo IS NULL OR NOT starts_with(memo,k||';') THEN memo:=k||';'; END IF;
  hit:=strpos(memo,';'||p_child::text||'>'||p_ancestor::text||'=');
  IF hit>0 THEN RETURN substr(memo,hit+75,1)='1'; END IF;
  -- The walk of app.company_org_descendant_for_tenant(app.current_tenant_id(),p_child,p_ancestor) (the whole body of
  -- app.is_company_descendant), with each level's company probe and app.company_org_parent_for_tenant's parent rule
  -- read by one query.
  answer:=false;t:=app.current_tenant_id();cur:=p_child;seen:=ARRAY[]::uuid[];
  IF t IS NOT NULL THEN
   WHILE cur IS NOT NULL AND NOT (cur=ANY(seen)) LOOP
    SELECT CASE WHEN latest.company_id IS NOT NULL THEN latest.parent_company_id ELSE c.parent_company_id END INTO nxt
     FROM public.company c LEFT JOIN LATERAL(
      SELECT m.company_id,m.parent_company_id FROM public.company_organisation_mapping m JOIN public.company_organisation_run x ON x.id=m.run_id AND x.tenant_id=m.tenant_id
      WHERE m.tenant_id=c.tenant_id AND m.company_id=c.id AND x.state='published' AND x.effective_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      ORDER BY x.effective_on DESC,x.published_at DESC,x.id DESC LIMIT 1
     ) latest ON true WHERE c.tenant_id=t AND c.id=cur;
    IF NOT FOUND THEN EXIT; END IF;
    IF cur=p_ancestor THEN answer:=true; EXIT; END IF;
    seen:=array_append(seen,cur);cur:=nxt;
   END LOOP;
  END IF;
  IF length(memo)<=512 THEN
   PERFORM set_config(bucket,memo||p_child::text||'>'||p_ancestor::text||'='||CASE WHEN answer THEN '1' ELSE '0' END||';',true);
  END IF;
  RETURN answer;
 END IF;
 RETURN app.is_company_descendant(p_child,p_ancestor);
END
$$;
--> statement-breakpoint
-- The three bodies as if served (the comparison's other side). The installed bodies below are these with
-- app.admin_scope_descendant_fast replaced by app.admin_scope_descendant. Owner only.
CREATE FUNCTION app.is_admin_for_fast(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
 RETURN EXISTS (
  SELECT 1 FROM app.current_grants() g
  WHERE g.role IN ('hr_admin', 'super_admin')
   AND (g.company_id IS NULL OR g.company_id = p_company
    OR app.admin_scope_descendant_fast(p_company, g.company_id))
 );
END
$$;
--> statement-breakpoint
CREATE FUNCTION app.can_admin_payroll_for_fast(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
 RETURN EXISTS (
  SELECT 1 FROM app.current_grants() g
  WHERE g.role IN ('hr_admin', 'super_admin', 'payroll_partner')
   AND (g.company_id IS NULL OR g.company_id = p_company
    OR app.admin_scope_descendant_fast(p_company, g.company_id))
 );
END
$$;
--> statement-breakpoint
-- 0603's body passed the claims through jsonb to app.grants_have_role_for; with the same rows from app.current_grants()
-- the round trip changes nothing (a NULL company stays NULL, a uuid stays the same uuid, a role the same text) and
-- raises where it raised (app.current_grants() itself), so the predicate is read from the rows directly.
CREATE FUNCTION app.has_role_for_fast(p_role text,p_company uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN EXISTS (
  SELECT 1 FROM app.current_grants() g
  WHERE g.role = p_role
   AND (g.company_id IS NULL OR g.company_id = p_company
    OR app.admin_scope_descendant_fast(p_company, g.company_id))
 );
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.is_admin_for_legacy(uuid),app.can_admin_payroll_for_legacy(uuid),app.has_role_for_legacy(text,uuid),
 app.admin_scope_descendant_fast(uuid,uuid),app.is_admin_for_fast(uuid),app.can_admin_payroll_for_fast(uuid),app.has_role_for_fast(text,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
INSERT INTO public.payroll_read_access_control(step,mode) VALUES('admin_scope_memo','legacy');
--> statement-breakpoint
-- The served path: the fast source's memo block, run only when the step serves the session; otherwise the previous
-- walk. Executable as app.is_company_descendant is (PUBLIC): the invoker functions above call it as their caller.
DO $admin_scope_descendant$
DECLARE
 head constant text:=E'\nDECLARE k text;memo text;r bigint;hit integer;answer boolean;bucket text;t uuid;cur uuid;nxt uuid;seen uuid[];\nBEGIN\n SELECT e.revision INTO r FROM public.company_organisation_source_epoch e WHERE e.tenant_id=app.current_tenant_id();\n';
 tail constant text:=E' RETURN app.is_company_descendant(p_child,p_ancestor);\nEND\n';
 serves constant text:=$s$ IF coalesce(current_setting('app.user_id',true),'')<>'' AND coalesce(current_setting('app.admin_scope_tree_writes',true),'') IN ('','0') THEN
  SELECT true,(SELECT e.revision FROM public.company_organisation_source_epoch e WHERE e.tenant_id=s.tenant_id) INTO serve,r
   FROM public.admin_scope_serving s
   WHERE s.tenant_id=app.current_tenant_id() AND s.mode='precomputed' AND s.trusted AND s.last_compared_at>now()-interval '2 days';
  IF serve THEN
$s$;
 src text;block text;body text;after pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT x.prosrc INTO src FROM pg_catalog.pg_proc x WHERE x.oid='app.admin_scope_descendant_fast(uuid,uuid)'::regprocedure;
 IF md5(src) IS DISTINCT FROM '6aa92c7f99ee522c987c71f05f8e338b' THEN
  RAISE EXCEPTION 'admin_scope_descendant_fast is not the reviewed memo' USING ERRCODE='55000';
 END IF;
 IF left(src,length(head))<>head OR right(src,length(tail))<>tail THEN
  RAISE EXCEPTION 'Unexpected admin_scope_descendant_fast shape' USING ERRCODE='55000';
 END IF;
 block:=substr(src,length(head)+1,length(src)-length(head)-length(tail));
 body:=E'\nDECLARE k text;memo text;r bigint;hit integer;answer boolean;bucket text;t uuid;cur uuid;nxt uuid;seen uuid[];serve boolean;\nBEGIN\n'||serves||block||E'  END IF;\n END IF;\n'||tail;
 EXECUTE format('CREATE FUNCTION app.admin_scope_descendant(p_child uuid,p_ancestor uuid) RETURNS boolean '
  'LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS %L',body);
 SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid='app.admin_scope_descendant(uuid,uuid)'::regprocedure;
 IF after.prosrc IS DISTINCT FROM body THEN RAISE EXCEPTION 'admin_scope_descendant was not installed as assembled' USING ERRCODE='55000'; END IF;
END;
$admin_scope_descendant$;
--> statement-breakpoint
-- Executable as app.is_company_descendant is: the invoker functions call it as whichever role evaluates them. Stated
-- explicitly (PUBLIC and the application), so the grant does not rest on default privileges.
GRANT EXECUTE ON FUNCTION app.admin_scope_descendant(uuid,uuid) TO PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The installed bodies: each _fast source with the served path's name (for the two invokers, in their workers).
-- CREATE OR REPLACE keeps the owner and the grants; every attribute is checked unchanged after, the language too but
-- for app.has_role_for (SQL to PL/pgSQL; it was already SECURITY DEFINER, so never inlined).
DO $admin_scope_bodies$
DECLARE r record;src text;body text;installed text;before pg_catalog.pg_proc%ROWTYPE;after pg_catalog.pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.is_admin_for(uuid)','app.is_admin_for(p_company uuid)','app.is_admin_for_fast(uuid)','app.admin_scope_is_admin_for','sql',
   '3336b76663e2b939da58806a5ff6d0c1'),
  ('app.can_admin_payroll_for(uuid)','app.can_admin_payroll_for(p_company uuid)','app.can_admin_payroll_for_fast(uuid)','app.admin_scope_can_admin_payroll_for','sql',
   'dd549b8d9c569d459ea2e2daf50da32c'),
  ('app.has_role_for(text,uuid)','app.has_role_for(p_role text,p_company uuid)','app.has_role_for_fast(text,uuid)',NULL,'plpgsql',
   '4bc131e1b2db7271fb35d7f06cd2c742')) v(fn,head,fast,worker,lang,body) LOOP
  SELECT x.prosrc INTO src FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fast);
  IF md5(src) IS DISTINCT FROM r.body THEN RAISE EXCEPTION '% is not the reviewed body',r.fast USING ERRCODE='55000'; END IF;
  IF (length(src)-length(replace(src,'app.admin_scope_descendant_fast(','')))<>length('app.admin_scope_descendant_fast(') THEN
   RAISE EXCEPTION 'Unexpected % shape',r.fast USING ERRCODE='55000';
  END IF;
  body:=replace(src,'app.admin_scope_descendant_fast(','app.admin_scope_descendant(');
  SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn);
  IF r.worker IS NULL THEN
   installed:=body;
   EXECUTE format('CREATE OR REPLACE FUNCTION %s RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS %L',
    r.head,installed);
  ELSE
   -- The worker: the reviewed body, invoker like the function it serves, executable by whoever may call that function
   -- (stated explicitly, as for app.admin_scope_descendant). Then the function itself: one call of it, inlined.
   EXECUTE format('CREATE FUNCTION %s(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS %L',r.worker,body);
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s(uuid) TO PUBLIC,ai_hr_app',r.worker);
   installed:=format(' SELECT %s(p_company) ',r.worker);
   EXECUTE format('CREATE OR REPLACE FUNCTION %s RETURNS boolean LANGUAGE sql STABLE AS %L',r.head,installed);
  END IF;
  SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn);
  IF after.oid IS DISTINCT FROM before.oid OR after.prosrc IS DISTINCT FROM installed OR after.prosecdef IS DISTINCT FROM before.prosecdef
   OR after.provolatile<>before.provolatile OR after.procost<>before.procost OR after.prorows<>before.prorows OR after.proparallel<>before.proparallel
   OR after.proleakproof IS DISTINCT FROM before.proleakproof OR after.proisstrict IS DISTINCT FROM before.proisstrict
   OR after.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname=r.lang)
   OR after.proconfig IS DISTINCT FROM before.proconfig OR after.proowner IS DISTINCT FROM before.proowner OR after.proacl IS DISTINCT FROM before.proacl
   OR after.prosupport IS DISTINCT FROM before.prosupport OR after.prorettype IS DISTINCT FROM before.prorettype
   OR after.proargnames IS DISTINCT FROM before.proargnames OR after.proargtypes IS DISTINCT FROM before.proargtypes THEN
   RAISE EXCEPTION '% attributes changed',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$admin_scope_bodies$;
--> statement-breakpoint
-- Invalidation triggers (see the header). The depth counter is the session's own transaction-local setting; a value
-- that is not a small number (written by the session) counts as 0 here and stops serving in the reader.
CREATE FUNCTION app.admin_scope_tree_write_begin() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d text:=current_setting('app.admin_scope_tree_writes',true);
BEGIN
 PERFORM set_config('app.admin_scope_tree_writes',((CASE WHEN d ~ '^[0-9]{1,9}$' THEN d::integer ELSE 0 END)+1)::text,true);
 RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION app.admin_scope_tree_write_end() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d text:=current_setting('app.admin_scope_tree_writes',true);
BEGIN
 PERFORM set_config('app.admin_scope_tree_writes',greatest((CASE WHEN d ~ '^[0-9]{1,9}$' THEN d::integer ELSE 1 END)-1,0)::text,true);
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- A mapping row moves a parent only while its run is published (or the run is gone): bump that tenant's epoch, with
-- the statement company_org_source_changed uses. Prepared and staged runs' rows are read by nothing.
CREATE FUNCTION app.admin_scope_mapping_epoch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP<>'INSERT' AND NOT EXISTS(SELECT 1 FROM company_organisation_run x WHERE x.id=OLD.run_id AND x.state<>'published') THEN
  INSERT INTO company_organisation_source_epoch(tenant_id,revision) VALUES(OLD.tenant_id,1) ON CONFLICT(tenant_id) DO UPDATE SET revision=company_organisation_source_epoch.revision+1;
 END IF;
 IF TG_OP<>'DELETE' AND NOT EXISTS(SELECT 1 FROM company_organisation_run x WHERE x.id=NEW.run_id AND x.state<>'published') THEN
  INSERT INTO company_organisation_source_epoch(tenant_id,revision) VALUES(NEW.tenant_id,1) ON CONFLICT(tenant_id) DO UPDATE SET revision=company_organisation_source_epoch.revision+1;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- A run entering or leaving 'published', or a published run's date, time or key changing (the trigger's WHEN).
CREATE FUNCTION app.admin_scope_run_epoch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN
  INSERT INTO company_organisation_source_epoch(tenant_id,revision) VALUES(OLD.tenant_id,1) ON CONFLICT(tenant_id) DO UPDATE SET revision=company_organisation_source_epoch.revision+1;
 END IF;
 IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN
  INSERT INTO company_organisation_source_epoch(tenant_id,revision) VALUES(NEW.tenant_id,1) ON CONFLICT(tenant_id) DO UPDATE SET revision=company_organisation_source_epoch.revision+1;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- A company moved to another tenant: 2126's trigger bumps the tenant it moves to; this bumps the one it leaves.
CREATE FUNCTION app.admin_scope_company_tenant_moved() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 INSERT INTO company_organisation_source_epoch(tenant_id,revision) VALUES(OLD.tenant_id,1) ON CONFLICT(tenant_id) DO UPDATE SET revision=company_organisation_source_epoch.revision+1;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- TRUNCATE: every tenant's revision moves, including a tenant whose tree was never written since 2126 (no row yet).
CREATE FUNCTION app.admin_scope_tree_truncated() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 INSERT INTO company_organisation_source_epoch(tenant_id,revision) SELECT t.id,1 FROM tenant t
  ON CONFLICT(tenant_id) DO UPDATE SET revision=company_organisation_source_epoch.revision+1;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- The serve decision's row (see the header): one per tenant that has a payroll_read_access_tenant row for the step,
-- holding the step's mode and that row's trust and comparison time. Written only by the triggers below, in the
-- transaction that writes the 7460 tables; read only by app.admin_scope_descendant (its owner). A tenant without a row
-- is not served. Owner only, as the 7460 tables are.
CREATE TABLE public.admin_scope_serving(
 tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id) ON DELETE CASCADE,
 mode text NOT NULL CHECK(mode IN ('legacy','shadow','precomputed')),
 trusted boolean NOT NULL,
 last_compared_at timestamptz
);
--> statement-breakpoint
ALTER TABLE public.admin_scope_serving ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.admin_scope_serving FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY admin_scope_serving_owner ON public.admin_scope_serving FOR ALL USING(app.acting_as_owner()) WITH CHECK(app.acting_as_owner());
--> statement-breakpoint
REVOKE ALL ON public.admin_scope_serving FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- A tenant's row for the step written: copy it, with the step's mode read FOR SHARE, so a mode change in progress
-- (app.payroll_read_access_set_mode holds the control row FOR UPDATE from its start) is waited for and its result
-- copied; a mode change that starts later waits for this transaction and then rewrites the row. A row leaving the step
-- or the tenant (DELETE, or an UPDATE of its key) removes the tenant's copy.
CREATE FUNCTION app.admin_scope_serving_trust() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m text;
BEGIN
 IF TG_OP<>'INSERT' AND OLD.step='admin_scope_memo' AND (TG_OP='DELETE' OR NEW.step IS DISTINCT FROM 'admin_scope_memo' OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN
  DELETE FROM public.admin_scope_serving s WHERE s.tenant_id=OLD.tenant_id;
 END IF;
 IF TG_OP<>'DELETE' AND NEW.step='admin_scope_memo' THEN
  SELECT c.mode INTO m FROM public.payroll_read_access_control c WHERE c.step='admin_scope_memo' FOR SHARE;
  INSERT INTO public.admin_scope_serving AS s(tenant_id,mode,trusted,last_compared_at) VALUES(NEW.tenant_id,m,NEW.trusted,NEW.last_compared_at)
   ON CONFLICT(tenant_id) DO UPDATE SET mode=excluded.mode,trusted=excluded.trusted,last_compared_at=excluded.last_compared_at;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- The step's mode written: every tenant's copy takes it (one statement). The step's row leaving (DELETE, or an UPDATE
-- of its key: refused while tenants' rows reference it) sets every copy to 'legacy'. Only under READ COMMITTED: in an
-- older snapshot (REPEATABLE READ, SERIALIZABLE) the UPDATE would not see a tenant's copy committed after it began,
-- which would keep serving; such a write is refused, and the operator repeats it under READ COMMITTED.
CREATE FUNCTION app.admin_scope_serving_mode() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed'
  AND ((TG_OP<>'DELETE' AND NEW.step='admin_scope_memo') OR (TG_OP<>'INSERT' AND OLD.step='admin_scope_memo')) THEN
  RAISE EXCEPTION 'Change the admin_scope_memo mode under READ COMMITTED' USING ERRCODE='25001';
 END IF;
 IF TG_OP<>'DELETE' AND NEW.step='admin_scope_memo' THEN
  UPDATE public.admin_scope_serving s SET mode=NEW.mode WHERE s.mode IS DISTINCT FROM NEW.mode;
 ELSIF TG_OP<>'INSERT' AND OLD.step='admin_scope_memo' THEN
  UPDATE public.admin_scope_serving s SET mode='legacy' WHERE s.mode<>'legacy';
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
-- TRUNCATE fires no row trigger: of payroll_read_access_tenant, every copy goes; of payroll_read_access_control (which
-- needs CASCADE, so truncates payroll_read_access_tenant too), every copy goes to 'legacy' first. Only under READ
-- COMMITTED, as for the mode.
CREATE FUNCTION app.admin_scope_serving_truncated() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'Truncate the 7460 tables under READ COMMITTED' USING ERRCODE='25001';
 END IF;
 IF TG_TABLE_NAME='payroll_read_access_control' THEN
  UPDATE public.admin_scope_serving s SET mode='legacy' WHERE s.mode<>'legacy';
 ELSE
  DELETE FROM public.admin_scope_serving;
 END IF;
 RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_scope_tree_write_begin(),app.admin_scope_tree_write_end(),app.admin_scope_mapping_epoch(),
 app.admin_scope_run_epoch(),app.admin_scope_company_tenant_moved(),app.admin_scope_tree_truncated(),
 app.admin_scope_serving_trust(),app.admin_scope_serving_mode(),app.admin_scope_serving_truncated() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE TRIGGER admin_scope_serving_trust AFTER INSERT OR UPDATE OR DELETE ON public.payroll_read_access_tenant
 FOR EACH ROW EXECUTE FUNCTION app.admin_scope_serving_trust();
--> statement-breakpoint
CREATE TRIGGER admin_scope_serving_trust_truncated AFTER TRUNCATE ON public.payroll_read_access_tenant
 FOR EACH STATEMENT EXECUTE FUNCTION app.admin_scope_serving_truncated();
--> statement-breakpoint
CREATE TRIGGER admin_scope_serving_mode AFTER INSERT OR UPDATE OR DELETE ON public.payroll_read_access_control
 FOR EACH ROW EXECUTE FUNCTION app.admin_scope_serving_mode();
--> statement-breakpoint
CREATE TRIGGER admin_scope_serving_mode_truncated AFTER TRUNCATE ON public.payroll_read_access_control
 FOR EACH STATEMENT EXECUTE FUNCTION app.admin_scope_serving_truncated();
--> statement-breakpoint
DO $admin_scope_triggers$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['company','company_organisation_mapping','company_organisation_run'] LOOP
  EXECUTE format('CREATE TRIGGER admin_scope_tree_write_begin BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION app.admin_scope_tree_write_begin()',t);
  EXECUTE format('CREATE TRIGGER admin_scope_tree_write_end AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION app.admin_scope_tree_write_end()',t);
  EXECUTE format('CREATE TRIGGER admin_scope_tree_truncated AFTER TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION app.admin_scope_tree_truncated()',t);
 END LOOP;
END;
$admin_scope_triggers$;
--> statement-breakpoint
CREATE TRIGGER admin_scope_company_tenant_moved AFTER UPDATE OF tenant_id ON public.company
 FOR EACH ROW WHEN (OLD.tenant_id IS DISTINCT FROM NEW.tenant_id) EXECUTE FUNCTION app.admin_scope_company_tenant_moved();
--> statement-breakpoint
CREATE TRIGGER admin_scope_mapping_epoch AFTER INSERT OR UPDATE OR DELETE ON public.company_organisation_mapping
 FOR EACH ROW EXECUTE FUNCTION app.admin_scope_mapping_epoch();
--> statement-breakpoint
CREATE TRIGGER admin_scope_run_epoch_insert AFTER INSERT ON public.company_organisation_run
 FOR EACH ROW WHEN (NEW.state='published') EXECUTE FUNCTION app.admin_scope_run_epoch();
--> statement-breakpoint
CREATE TRIGGER admin_scope_run_epoch_update AFTER UPDATE ON public.company_organisation_run
 FOR EACH ROW WHEN ((OLD.state='published' OR NEW.state='published') AND (OLD.state IS DISTINCT FROM NEW.state
  OR OLD.effective_on IS DISTINCT FROM NEW.effective_on OR OLD.published_at IS DISTINCT FROM NEW.published_at
  OR OLD.id IS DISTINCT FROM NEW.id OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id)) EXECUTE FUNCTION app.admin_scope_run_epoch();
--> statement-breakpoint
CREATE TRIGGER admin_scope_run_epoch_delete AFTER DELETE ON public.company_organisation_run
 FOR EACH ROW WHEN (OLD.state='published') EXECUTE FUNCTION app.admin_scope_run_epoch();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
--> statement-breakpoint
-- Operator only: this step's comparison on one tenant (see the header). Counts only, in the result and in one log line.
-- Any difference marks the tenant's step untrusted; a clean run records the time (the step serves a tenant only within
-- two days of a clean run) and leaves the trust as it was. The caller's settings are restored before it returns.
CREATE FUNCTION app.admin_scope_compare(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 u record;cl record;chk record;t uuid;targets uuid[];roles text[];companies integer;
 users integer:=0;claim_sets integer:=0;evaluations bigint:=0;values_differ bigint:=0;raises_differ bigint:=0;
 n bigint;m bigint;legacy_value boolean;fast_value boolean;legacy_state text;fast_state text;legacy_ids uuid[];fast_ids uuid[];
 prior_tenant text:=current_setting('app.tenant_id',true);prior_user text:=current_setting('app.user_id',true);
 prior_roles text:=current_setting('app.roles',true);prior_grants text:=current_setting('app.grants',true);
 prior_agent text:=current_setting('app.agent_principal_id',true);
 prior_jit text:=current_setting('jit');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.payroll_read_access_control c WHERE c.step='admin_scope_memo') THEN RAISE EXCEPTION 'Unknown payroll read access step' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tenant x WHERE x.id=p_tenant) THEN RAISE EXCEPTION 'Unknown tenant' USING ERRCODE='22023'; END IF;
 companies:=(SELECT count(*) FROM public.company c WHERE c.tenant_id=p_tenant);
 targets:=array(SELECT c.id FROM public.company c WHERE c.tenant_id=p_tenant ORDER BY c.id)
  ||ARRAY[NULL::uuid,gen_random_uuid(),(SELECT c.id FROM public.company c WHERE c.tenant_id<>p_tenant ORDER BY c.id LIMIT 1)];
 roles:=array(SELECT x::text FROM unnest(enum_range(NULL::public.role)) x)||ARRAY[NULL::text];
 -- As every tenant transaction does (scale rule 6).
 PERFORM set_config('jit','off',true);
 -- Users: everyone who holds a company-scoped assignment, and the first 20 others as a control (for anyone else no
 -- claimed grant has a company, so neither side reaches the tree).
 FOR u IN SELECT x.id FROM (SELECT au.id,h.holds,row_number() OVER (PARTITION BY h.holds ORDER BY au.id) AS k
   FROM public.app_user au CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM public.role_assignment r WHERE r.tenant_id=au.tenant_id AND r.app_user_id=au.id AND r.company_id IS NOT NULL) AS holds) h
   WHERE au.tenant_id=p_tenant) x WHERE x.holds OR x.k<=20 ORDER BY x.id LOOP
  users:=users+1;
  -- Claims: all of the user's assignments (what a sign-in carries), and each assignment on its own (a narrower sign-in).
  FOR cl IN SELECT coalesce(string_agg(DISTINCT r.role::text,','),'') AS roles,
    coalesce(json_agg(json_build_object('role',r.role,'companyId',r.company_id) ORDER BY r.role,r.company_id)::text,'[]') AS grants
    FROM public.role_assignment r WHERE r.tenant_id=p_tenant AND r.app_user_id=u.id
   UNION ALL
   SELECT r.role::text,json_build_array(json_build_object('role',r.role,'companyId',r.company_id))::text
    FROM public.role_assignment r WHERE r.tenant_id=p_tenant AND r.app_user_id=u.id
     AND (SELECT count(*) FROM public.role_assignment q WHERE q.tenant_id=p_tenant AND q.app_user_id=u.id)>1 LOOP
   claim_sets:=claim_sets+1;
   PERFORM set_config('app.tenant_id',p_tenant::text,true),set_config('app.user_id',u.id::text,true),set_config('app.roles',cl.roles,true),
    set_config('app.grants',cl.grants,true),set_config('app.agent_principal_id','',true);
   BEGIN
    SELECT count(*) FILTER (WHERE v.l IS DISTINCT FROM v.f),count(*) INTO n,m FROM (
     SELECT app.is_admin_for_legacy(x.id) AS l,app.is_admin_for_fast(x.id) AS f FROM unnest(targets) x(id)
     UNION ALL SELECT app.can_admin_payroll_for_legacy(x.id),app.can_admin_payroll_for_fast(x.id) FROM unnest(targets) x(id)
     UNION ALL SELECT app.is_admin_for_legacy(x.id) OR app.has_role_for_legacy('performance_comp_partner',x.id),
      app.is_admin_for_fast(x.id) OR app.has_role_for_fast('performance_comp_partner',x.id) FROM unnest(targets) x(id)
     UNION ALL SELECT app.has_role_for_legacy(y.r,x.id),app.has_role_for_fast(y.r,x.id) FROM unnest(roles) y(r) CROSS JOIN unnest(targets) x(id)
     UNION ALL SELECT app.is_company_descendant(x.id,g.a),app.admin_scope_descendant_fast(x.id,g.a)
      FROM (SELECT DISTINCT q.company_id AS a FROM app.current_grants() q WHERE q.company_id IS NOT NULL) g CROSS JOIN unnest(targets) x(id)) v;
    values_differ:=values_differ+n;evaluations:=evaluations+m;
    -- The administered-company set, as app.admin_company_ids reads it.
    legacy_ids:=(SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}'::uuid[]) FROM public.company c WHERE c.tenant_id=app.current_tenant_id() AND app.is_admin_for_legacy(c.id));
    fast_ids:=(SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}'::uuid[]) FROM public.company c WHERE c.tenant_id=app.current_tenant_id() AND app.is_admin_for_fast(c.id));
    IF legacy_ids IS DISTINCT FROM fast_ids THEN values_differ:=values_differ+1; END IF;
    evaluations:=evaluations+1;
   EXCEPTION WHEN OTHERS THEN
    -- One side raised somewhere: compare each evaluation on its own, the value and the error alike.
    FOR chk IN SELECT * FROM (VALUES ('app.is_admin_for_legacy($1)','app.is_admin_for_fast($1)',NULL::text,NULL::uuid),
      ('app.can_admin_payroll_for_legacy($1)','app.can_admin_payroll_for_fast($1)',NULL,NULL),
      ('app.is_admin_for_legacy($1) OR app.has_role_for_legacy(''performance_comp_partner'',$1)','app.is_admin_for_fast($1) OR app.has_role_for_fast(''performance_comp_partner'',$1)',NULL,NULL)) w(l,f,r,a)
     UNION ALL SELECT 'app.has_role_for_legacy($2,$1)','app.has_role_for_fast($2,$1)',y.r,NULL FROM unnest(roles) y(r)
     UNION ALL SELECT 'app.is_company_descendant($1,$3)','app.admin_scope_descendant_fast($1,$3)',NULL,g.a
      FROM (SELECT DISTINCT q.company_id AS a FROM app.current_grants() q WHERE q.company_id IS NOT NULL) g LOOP
     FOREACH t IN ARRAY targets LOOP
      legacy_value:=NULL;fast_value:=NULL;legacy_state:=NULL;fast_state:=NULL;
      BEGIN EXECUTE 'SELECT '||chk.l INTO legacy_value USING t,chk.r,chk.a; EXCEPTION WHEN OTHERS THEN legacy_state:=SQLSTATE; END;
      BEGIN EXECUTE 'SELECT '||chk.f INTO fast_value USING t,chk.r,chk.a; EXCEPTION WHEN OTHERS THEN fast_state:=SQLSTATE; END;
      IF legacy_state IS DISTINCT FROM fast_state THEN raises_differ:=raises_differ+1;
      ELSIF legacy_state IS NULL AND legacy_value IS DISTINCT FROM fast_value THEN values_differ:=values_differ+1;
      END IF;
      evaluations:=evaluations+1;
     END LOOP;
    END LOOP;
    -- And the administered-company set, the value and the error alike.
    legacy_state:=NULL;fast_state:=NULL;legacy_ids:=NULL;fast_ids:=NULL;
    BEGIN legacy_ids:=(SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}'::uuid[]) FROM public.company c WHERE c.tenant_id=app.current_tenant_id() AND app.is_admin_for_legacy(c.id));
    EXCEPTION WHEN OTHERS THEN legacy_state:=SQLSTATE; END;
    BEGIN fast_ids:=(SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}'::uuid[]) FROM public.company c WHERE c.tenant_id=app.current_tenant_id() AND app.is_admin_for_fast(c.id));
    EXCEPTION WHEN OTHERS THEN fast_state:=SQLSTATE; END;
    IF legacy_state IS DISTINCT FROM fast_state THEN raises_differ:=raises_differ+1;
    ELSIF legacy_state IS NULL AND legacy_ids IS DISTINCT FROM fast_ids THEN values_differ:=values_differ+1;
    END IF;
    evaluations:=evaluations+1;
   END;
  END LOOP;
 END LOOP;
 -- The whole tree: every company of the tenant as a claimed ancestor (up to 300 companies), so a grant given tomorrow
 -- is covered too. The claims are those of the first user compared (any user: a kept answer depends only on the tree).
 IF companies BETWEEN 1 AND 300 THEN
  claim_sets:=claim_sets+1;
  PERFORM set_config('app.tenant_id',p_tenant::text,true),
   set_config('app.user_id',coalesce((SELECT au.id::text FROM public.app_user au WHERE au.tenant_id=p_tenant ORDER BY au.id LIMIT 1),''),true),
   set_config('app.roles','hr_admin',true),set_config('app.agent_principal_id','',true),
   set_config('app.grants',(SELECT json_agg(json_build_object('role','hr_admin','companyId',c.id) ORDER BY c.id)::text FROM public.company c WHERE c.tenant_id=p_tenant),true);
  BEGIN
   SELECT count(*) FILTER (WHERE app.is_company_descendant(x.id,g.id) IS DISTINCT FROM app.admin_scope_descendant_fast(x.id,g.id)),count(*) INTO n,m
    FROM public.company g CROSS JOIN unnest(targets) x(id) WHERE g.tenant_id=p_tenant;
   values_differ:=values_differ+n;evaluations:=evaluations+m;
  EXCEPTION WHEN OTHERS THEN
   raises_differ:=raises_differ+1;evaluations:=evaluations+1;
  END;
 END IF;
 PERFORM set_config('app.tenant_id',coalesce(prior_tenant,''),true),set_config('app.user_id',coalesce(prior_user,''),true),set_config('app.roles',coalesce(prior_roles,''),true),
  set_config('app.grants',coalesce(prior_grants,''),true),set_config('app.agent_principal_id',coalesce(prior_agent,''),true),
  set_config('jit',prior_jit,true);
 INSERT INTO public.payroll_read_access_tenant AS x(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
  VALUES(p_tenant,'admin_scope_memo',values_differ+raises_differ=0,now(),users,values_differ+raises_differ)
  ON CONFLICT(tenant_id,step) DO UPDATE SET trusted=x.trusted AND excluded.trusted,last_compared_at=excluded.last_compared_at,
   last_users=excluded.last_users,last_difference_count=excluded.last_difference_count;
 RAISE LOG 'admin_scope_memo compare users=% claim_sets=% evaluations=% values_differ=% raises_differ=%',
  users,claim_sets,evaluations,values_differ,raises_differ;
 RETURN jsonb_build_object('step','admin_scope_memo','users',users,'claimSets',claim_sets,'evaluations',evaluations,
  'valuesDiffer',values_differ,'raisesDiffer',raises_differ,
  'trusted',(SELECT x.trusted FROM public.payroll_read_access_tenant x WHERE x.tenant_id=p_tenant AND x.step='admin_scope_memo'));
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.admin_scope_compare(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The generic comparison has no policy pieces to evaluate for this step and would report it clean, so it hands the
-- step to the comparison above (one line after BEGIN of the installed body, md5-pinned above); every attribute is
-- checked after.
DO $admin_scope_generic$
DECLARE
 src text;at integer;body text;
 hand constant text:=E' IF p_step=''admin_scope_memo'' THEN RETURN app.admin_scope_compare(p_tenant); END IF;\n';
 before pg_catalog.pg_proc%ROWTYPE;after pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid='app.payroll_read_access_compare(text,uuid)'::regprocedure;
 src:=before.prosrc;
 IF md5(src) IS DISTINCT FROM '27504dac65549dbd91c0e9e8aaeee514' THEN
  RAISE EXCEPTION 'payroll_read_access_compare is not the reviewed 9170 body' USING ERRCODE='55000';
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
$admin_scope_generic$;
