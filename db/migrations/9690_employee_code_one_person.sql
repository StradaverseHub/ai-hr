-- Board a1412a3d (16 December 2026): Rehired may keep the previous Employee ID. Allocated 9690 / idx 13090 / when
-- 1795495009690 by the staging release coordinator (docs/MIGRATION-ALLOCATION.md).
-- ADR: docs/adr/2026-12-16-rehire-keep-employee-id.md (supersedes "Keeping the old Employee ID: not built" of
-- docs/adr/2026-11-15-rehired-movement.md).
--
-- The Employee ID rule changes from ONE EMPLOYMENT PER ID to ONE PERSON PER ID: the same person's earlier and
-- returning employment periods may share an Employee ID; two different people never can.
--
-- 1. app.employee_code_claim gains an optional fifth parameter, p_same_person. With it, an employment of THAT person
--    whose period has ended (the earliest of resignation_date, last_working_date and terminated_on is on or before
--    today's HR date) does not claim the code. Everything else still does: any other person's employment, the same
--    person's open period, and every draft reservation. Without it (every existing caller, including the previous
--    release's code during the switch, whose four-argument calls resolve to the defaulted parameter) the answer is
--    exactly today's. Only the Rehired "Keep existing Employee ID" command passes it (core/rehire.ts). The four-
--    argument function is pinned to its reviewed body (5001) and dropped first: PostgreSQL would find a four-argument
--    call ambiguous between it and a five-argument function with a default. Owner, SECURITY DEFINER, search_path and
--    the ai_hr_app grant are restated as installed; the per-code advisory lock and the Workforce barrier are unchanged.
-- 2. app.probation_form_import (5762) found the employee by Employee ID in the company with a plain SELECT INTO, which
--    takes an arbitrary row when two periods share the ID. Pinned anchor edits (prosrc SHA-256 of 5762, one exact
--    occurrence each): the exact match takes the NEWEST period (open first, then the latest end, then the latest
--    created); the case-insensitive fallback counts distinct PEOPLE (still at most two) and takes the newest period of
--    the one person. Nothing else in the function changes.
-- 3. The constraint. employment_employee_code_uq (0003: UNIQUE (tenant_id, employee_code)) is replaced by
--    employment_employee_code_person_ex: EXCLUDE USING gist (tenant_id WITH =, employee_code WITH =, person_id WITH <>)
--    WHERE (employee_code IS NOT NULL AND person_id IS NOT NULL). A NULL employee_code (voided rows, legacy blanks)
--    never conflicts, as before; person_id is NOT NULL. So the predicate changes no answer: it only keeps the gist
--    for enforcement. btree_gist is installed by 0001 and already backs nine EXCLUDE constraints (0590 also uses
--    WITH <>). A plain btree index employment_employee_code_idx on the same two columns serves Employee ID lookups.
--    Every existing row satisfies the new rule (the unique index guaranteed one row per code), so the build cannot
--    fail on data.
--    WHY THE PREDICATE. Without it the planner used the gist for READS. A gist answers a condition on any of its
--    columns, and its cost estimate prices a person_id-only search as if every column narrowed it, so person lookups
--    (app.login_blocked_on through the access functions, app.employment_search_candidates' person join) moved from
--    employment_person_idx to the gist. person_id is its third column and does not narrow the search, so every probe
--    read the tenant's whole subtree. The batch4 gate (run 49828604568) caught three read-cost regressions: the
--    directory search "rahman" 139,397 buffers against 25,209, the approver codes 2,108 against 2,000, and the 8490
--    employment read 108,433 against 100,000. EXPLAIN (ANALYZE, BUFFERS) runs 49838511065 (head) and 49838519998
--    (main) showed main plus the same gist reproduces them, and PR 542's own code adds nothing. A query that does not
--    name both employee_code and person_id cannot prove this predicate, so it cannot plan on the gist. Run
--    49842138048 measured the same three reads at 3,551, 926 and 29,000 buffers (main: 10,461, 944, 29,000), and
--    Employee ID and person lookups on employment_employee_code_idx and employment_person_idx, as on main.
--
-- WRITERS REVIEWED (every path that sets employee_code): hireEmployee (core/org.ts, via app.employee_code_claim; the
-- Rehired Keep path passes the person), the employee import and its staged job (claim per code, unchanged), drafts
-- (reservation + activation, unchanged), app.access_workforce_set_employee_code (claim without a person: unchanged,
-- so correcting an Employee ID still refuses the same person's other period), the assistant Employee ID maintenance
-- (same function), and the void writers (0676, 5010, 5012, 5062, 5064, 5695) that set it NULL. Only Rehired Keep can
-- create a shared ID; the constraint refuses a different person even through a direct insert.
--
-- LOCKS. Read with docs/SCALE-AND-RELEASE-RULES.md and the 15 November zero-downtime decisions. CREATE INDEX takes SHARE
-- (writes wait, reads continue); ADD CONSTRAINT ... EXCLUDE and DROP INDEX take ACCESS EXCLUSIVE on employment, which
-- every page reads. An exclusion constraint cannot be built CONCURRENTLY or attached from a prebuilt index (PostgreSQL
-- allows ADD CONSTRAINT ... USING INDEX for UNIQUE and PRIMARY KEY only), and drizzle-kit applies a release's
-- migrations in one transaction, so the lock is held from the constraint build until that transaction commits. The
-- build is the only work under it: these statements are the LAST of this migration, after the function changes, and
-- 9690 is the highest number reserved. The gist build over (uuid, text, uuid) is measured by
-- test/employee-code-one-person-migration.test.ts (see the ADR for the figures); staging held 3,029 employments on
-- 16 December 2026. lock_timeout 5s bounds the WAIT for the lock: a long transaction already reading employment makes
-- the migration fail cleanly (the whole release transaction rolls back, nothing is half-applied) instead of queueing
-- every reader of the tenant behind it. The release must be planned with that in mind: see the ADR, "Release".
--
-- Grants and row security: no new table or column. The new constraint and index need no grant; employment keeps its
-- table grants and policies. Applies as the restricted owner: employment, its index, both functions and their grants
-- belong to the migration owner (no purpose role owns any object touched here).
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $preflight$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_extension WHERE extname='btree_gist') THEN
  RAISE EXCEPTION 'btree_gist is required for employment_employee_code_person_ex' USING ERRCODE='55000';
 END IF;
 IF (SELECT pg_catalog.pg_get_indexdef(i.indexrelid) FROM pg_catalog.pg_index i
     WHERE i.indexrelid=to_regclass('public.employment_employee_code_uq') AND i.indrelid='public.employment'::regclass AND i.indisunique)
   IS DISTINCT FROM 'CREATE UNIQUE INDEX employment_employee_code_uq ON public.employment USING btree (tenant_id, employee_code)' THEN
  RAISE EXCEPTION 'Expected the reviewed employment_employee_code_uq' USING ERRCODE='55000';
 END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc
     WHERE oid=to_regprocedure('app.employee_code_claim(uuid,text,uuid,uuid)'))
   IS DISTINCT FROM '12dbe6785bb969e74e4b3b7ffeeb43a9b566705a79626d9579235c593c9c3576' THEN
  RAISE EXCEPTION 'Expected the reviewed body of app.employee_code_claim (5001)' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
DROP FUNCTION app.employee_code_claim(uuid,text,uuid,uuid);
--> statement-breakpoint
-- One bounded claim owner for hire, draft and code correction. The result names only the kind of collision, never
-- another employee/draft identity or its private payload. Tenant uniqueness is independent of which other company's
-- records happen to be visible to this caller. p_same_person: the returning person's own ENDED periods are not claims
-- (board a1412a3d); their open period and every draft still are.
CREATE FUNCTION app.employee_code_claim(p_tenant uuid,p_code text,p_exclude_employment uuid DEFAULT NULL,p_exclude_draft uuid DEFAULT NULL,p_same_person uuid DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.access_workforce_storage_owner() THEN
  PERFORM app.access_workforce_write_lock();
  IF p_tenant IS DISTINCT FROM app.current_tenant_id() OR NOT EXISTS(
   SELECT 1 FROM public.company c WHERE c.tenant_id=p_tenant AND app.access_workforce_command_company(c.id)) THEN
   RAISE EXCEPTION 'Workforce maintenance unavailable' USING ERRCODE='42501';
  END IF;
 END IF;
 -- The per-code lock, held to commit, replaces tenant-wide exclusivity across employment and draft claims.
 PERFORM pg_advisory_xact_lock(hashtextextended('employee-code:'||p_tenant::text||':'||p_code,0));
 IF EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=p_tenant AND e.employee_code=p_code
  AND e.id IS DISTINCT FROM p_exclude_employment
  AND NOT (p_same_person IS NOT NULL AND e.person_id=p_same_person
   AND coalesce(least(e.resignation_date,e.last_working_date,e.terminated_on)<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date,false))) THEN
  RETURN 'employment';
 END IF;
 IF EXISTS(SELECT 1 FROM public.employee_draft d WHERE d.tenant_id=p_tenant AND d.reserved_employee_code=p_code
  AND d.id IS DISTINCT FROM p_exclude_draft) THEN RETURN 'draft'; END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.employee_code_claim(uuid,text,uuid,uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.employee_code_claim(uuid,text,uuid,uuid,uuid) TO ai_hr_app;
--> statement-breakpoint
DO $probation_import_newest$
DECLARE f regprocedure:=to_regprocedure('app.probation_form_import(uuid,text,text,bytea,jsonb)');src text;def text;e jsonb;
BEGIN
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
 IF src IS NULL OR encode(sha256(convert_to(src,'UTF8')),'hex')<>'c7d77af6b6614334d99bc90eb8634fcf51e7d8e8b5cf441df08ccaf3918b0662' THEN
  RAISE EXCEPTION 'Expected the reviewed body of app.probation_form_import (5762)' USING ERRCODE='55000';
 END IF;
 def:=pg_catalog.pg_get_functiondef(f);
 FOR e IN SELECT * FROM jsonb_array_elements($edits$[
  ["employee_code=btrim(p_employee_code) AND voided_at IS NULL AND import_pending_attempt_id IS NULL;",
   "employee_code=btrim(p_employee_code) AND voided_at IS NULL AND import_pending_attempt_id IS NULL ORDER BY least(resignation_date,last_working_date,terminated_on) DESC NULLS FIRST,created_at DESC,id DESC LIMIT 1;"],
  ["SELECT count(*) INTO matches FROM (SELECT 1 FROM employment",
   "SELECT count(*) INTO matches FROM (SELECT DISTINCT person_id FROM employment"],
  ["AND import_pending_attempt_id IS NULL;END IF;",
   "AND import_pending_attempt_id IS NULL ORDER BY least(resignation_date,last_working_date,terminated_on) DESC NULLS FIRST,created_at DESC,id DESC LIMIT 1;END IF;"]
 ]$edits$::jsonb) LOOP
  IF (length(def)-length(replace(def,e->>0,'')))/length(e->>0)<>1 THEN
   RAISE EXCEPTION 'Expected one anchor in app.probation_form_import: %',left(e->>0,80) USING ERRCODE='55000';
  END IF;
  def:=replace(def,e->>0,e->>1);
 END LOOP;
 EXECUTE def;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
 IF (length(src)-length(replace(src,'DESC NULLS FIRST,created_at DESC,id DESC LIMIT 1;','')))/length('DESC NULLS FIRST,created_at DESC,id DESC LIMIT 1;')<>2
  OR position('SELECT DISTINCT person_id FROM employment' IN src)=0 THEN
  RAISE EXCEPTION 'The newest-period lookup of app.probation_form_import did not install' USING ERRCODE='55000';
 END IF;
END $probation_import_newest$;
--> statement-breakpoint
-- Last: the constraint swap, the only work under ACCESS EXCLUSIVE (see LOCKS above).
CREATE INDEX employment_employee_code_idx ON public.employment USING btree (tenant_id, employee_code);
--> statement-breakpoint
ALTER TABLE public.employment ADD CONSTRAINT employment_employee_code_person_ex
 EXCLUDE USING gist (tenant_id WITH =, employee_code WITH =, person_id WITH <>)
 WHERE (employee_code IS NOT NULL AND person_id IS NOT NULL);
--> statement-breakpoint
DROP INDEX public.employment_employee_code_uq;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
