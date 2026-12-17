-- Board 030d6d8d r4 (17 December 2026): leave type categories. Allocated 10030 (journal index 13430, when
-- 1795495010030) from BOARD 3's reservation 10020-10060 (docs/MIGRATION-ALLOCATION.md). Journal index 13420 (10020,
-- board 2e1666ba) is left free. ADR: docs/adr/2026-12-17-leave-type-category.md.
--
-- Every leave type belongs to one of four categories, which group the Leave config > Leave types panel: statutory,
-- operational, special_event and extended. A new type gets the category of the "+ Add New Leave" button it was
-- created from (core/admin.ts createLeaveType requires and checks it). No app path changes it afterwards; a support
-- move is an operator data fix through a reviewed script. The category is presentation only: no entitlement,
-- eligibility, approval, application, payroll or report reader branches on it.
--
-- 1. Preflight (read-only). The backfill runs as the table's owner, which row security skips unless it is forced;
--    forced, it would update no row and report zero instead of failing. The rule-version trigger replaced in step 4
--    must be exactly 9500's, and it must be the table's only trigger, so step 5 moves nothing else.
-- 2. app.leave_type_category_rule(role, name) is the placement rule of lib/leave-category.ts, written once in SQL. It
--    returns the category and the rule that decided it (decided_by):
--     role:     annual, sick, hospitalization, maternity, paternity -> statutory; emergency, replacement ->
--               operational; marriage -> special_event. Every role leave_type_role_check allows (0387, 0485) is here.
--     name:     a keyword anywhere in the name, the four groups tried in this order, first match wins.
--     fallback: operational.
--    Upper-case ASCII letters are translated to lower case (translate, never lower(), which also folds other letters
--    and follows the locale), exactly as the JavaScript rule folds them (9500's lesson). test/leave-category.test.ts
--    pins these lists to lib/leave-category.ts, and test/leave-category-upgrade.test.ts compares the function with
--    the JavaScript rule name by name. IMMUTABLE and reads no table. ai_hr_app may execute it, because step 6's
--    trigger calls it on the application's inserts.
-- 3. leave_type.category, added nullable: a catalogue change, no rewrite.
-- 4. leave_type_rule_version (0925, replaced by 9500) also skips a change to the category alone. The category is not
--    a rule of the leave type, so placing a type, now or by a later operator fix, must not move the rule version that
--    outcome records cite. For every update that leaves the category alone the trigger behaves exactly as before.
--    Replaced in place (CREATE OR REPLACE, same name, same function), so it keeps its firing order.
-- 5. The backfill. One set-based UPDATE over every tenant, archived types included (their place in the panel's
--    Archived group still needs a category to return to on Unarchive). Only the category changes on each row: the
--    trigger of step 4 skips it, so no rule version moves. A NOTICE in the deploy log gives the count per category
--    and per rule, and names each type placed by the fallback.
-- 6. leave_type_category_fill: BEFORE INSERT, a row that names no category is given the rule's answer for its own
--    role and name. This keeps every writer correct during the release window and after a code rollback: the
--    previous release's code inserts leave types (provisioning, Replacement Leave) without the column, and a writer
--    that names a category (createLeaveType, from the button) keeps it.
-- 7. CHECK (leave_type_category_check) and NOT NULL. A forged value is refused by the database as well as by
--    createLeaveType.
--
-- One small table (56 rows on staging). ADD COLUMN takes leave_type's ACCESS EXCLUSIVE lock until commit; every later
-- step runs under it and takes no further table lock. lock_timeout bounds the wait so a busy table fails the release
-- fast. No grant on the table changes: the table-level grants of 0001 and the tenant RLS policy cover the new column.
DO $preflight$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid='public.leave_type'::regclass AND a.attname='category' AND NOT a.attisdropped)
  OR to_regprocedure('app.leave_type_category_rule(text,text)') IS NOT NULL
  OR to_regprocedure('app.leave_type_category_fill()') IS NOT NULL THEN
  RAISE EXCEPTION '10030: the leave type category already exists' USING ERRCODE='55000';
 END IF;
 IF (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.leave_type'::regclass) THEN
  RAISE EXCEPTION '10030: row security is forced on leave_type, so the owner''s backfill would see no row' USING ERRCODE='55000';
 END IF;
 IF (SELECT count(*) FROM pg_catalog.pg_trigger t WHERE t.tgrelid='public.leave_type'::regclass AND NOT t.tgisinternal)<>1
  OR (SELECT count(*) FROM pg_catalog.pg_trigger t WHERE t.tgrelid='public.leave_type'::regclass AND t.tgname='leave_type_rule_version'
   AND t.tgenabled='O' AND NOT t.tgisinternal AND t.tgfoid='app.teras_bump_version()'::regprocedure
   AND pg_catalog.pg_get_triggerdef(t.oid) ~ '^CREATE TRIGGER leave_type_rule_version BEFORE UPDATE ON public\.leave_type FOR EACH ROW WHEN \(.*''ai_sensitive''.*\) EXECUTE FUNCTION app\.teras_bump_version\(''rule_version''\)$'
   AND pg_catalog.pg_get_triggerdef(t.oid) !~ '''category'''
   AND (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid='app.teras_bump_version()'::regprocedure)='20c706b8b3a32536341edf558e1d81e9')<>1 THEN
  RAISE EXCEPTION '10030: leave_type does not carry exactly 9500''s rule-version trigger' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.leave_type_category_rule(p_role text,p_name text,OUT category text,OUT decided_by text)
 LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(r.category,k.category,'operational'),
  CASE WHEN r.category IS NOT NULL THEN 'role' WHEN k.category IS NOT NULL THEN 'name' ELSE 'fallback' END
 FROM (SELECT CASE
   WHEN p_role IN ('annual','sick','hospitalization','maternity','paternity') THEN 'statutory'
   WHEN p_role IN ('emergency','replacement') THEN 'operational'
   WHEN p_role IN ('marriage') THEN 'special_event'
  END AS category) r,
  (SELECT CASE
   WHEN EXISTS(SELECT 1 FROM unnest(ARRAY['annual','sick','medical','hospital','maternity','paternity']) AS w(word) WHERE strpos(f.n,w.word)>0) THEN 'statutory'
   WHEN EXISTS(SELECT 1 FROM unnest(ARRAY['replacement','unpaid','emergency']) AS w(word) WHERE strpos(f.n,w.word)>0) THEN 'operational'
   WHEN EXISTS(SELECT 1 FROM unnest(ARRAY['compassionate','marriage','exam','graduat','disaster']) AS w(word) WHERE strpos(f.n,w.word)>0) THEN 'special_event'
   WHEN EXISTS(SELECT 1 FROM unnest(ARRAY['study','caregiver','special']) AS w(word) WHERE strpos(f.n,w.word)>0) THEN 'extended'
  END AS category
  FROM (SELECT translate(coalesce(p_name,''),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz') AS n) f) k
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_type_category_rule(text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_type_category_rule(text,text) TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN category text;
--> statement-breakpoint
-- 9500's trigger, also skipped when only the category changed.
CREATE OR REPLACE TRIGGER leave_type_rule_version BEFORE UPDATE ON public.leave_type FOR EACH ROW
 WHEN ((to_jsonb(OLD)-ARRAY['ai_sensitive','category','updated_at','changed_at','changed_by_user_id'])
  IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['ai_sensitive','category','updated_at','changed_at','changed_by_user_id']))
 EXECUTE FUNCTION app.teras_bump_version('rule_version');
--> statement-breakpoint
DO $backfill$
DECLARE per_category text;per_rule text;fallback text;
BEGIN
 UPDATE public.leave_type t SET category=(app.leave_type_category_rule(t.role,t.name)).category;
 SELECT string_agg(c||' '||coalesce(n,0),', ' ORDER BY o) INTO per_category
  FROM unnest(ARRAY['statutory','operational','special_event','extended']) WITH ORDINALITY AS l(c,o)
  LEFT JOIN (SELECT t.category,count(*) AS n FROM public.leave_type t GROUP BY t.category) s ON s.category=l.c;
 SELECT string_agg(r||' '||coalesce(n,0),', ' ORDER BY o) INTO per_rule
  FROM unnest(ARRAY['role','name','fallback']) WITH ORDINALITY AS l(r,o)
  LEFT JOIN (SELECT (app.leave_type_category_rule(t.role,t.name)).decided_by AS decided_by,count(*) AS n FROM public.leave_type t GROUP BY 1) s ON s.decided_by=l.r;
 SELECT string_agg(format('%s %s %L',t.tenant_id,t.code,t.name),'; ' ORDER BY t.tenant_id,t.code,t.id) INTO fallback
  FROM public.leave_type t WHERE (app.leave_type_category_rule(t.role,t.name)).decided_by='fallback';
 RAISE NOTICE '10030 leave type categories: %; by rule: %; placed by the fallback: %',per_category,per_rule,coalesce(fallback,'none');
END $backfill$;
--> statement-breakpoint
CREATE FUNCTION app.leave_type_category_fill() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.category IS NULL THEN
  NEW.category:=(app.leave_type_category_rule(NEW.role,NEW.name)).category;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_type_category_fill() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER leave_type_category_fill BEFORE INSERT ON public.leave_type FOR EACH ROW EXECUTE FUNCTION app.leave_type_category_fill();
--> statement-breakpoint
ALTER TABLE public.leave_type ADD CONSTRAINT leave_type_category_check CHECK (category IN ('statutory','operational','special_event','extended'));
--> statement-breakpoint
ALTER TABLE public.leave_type ALTER COLUMN category SET NOT NULL;
