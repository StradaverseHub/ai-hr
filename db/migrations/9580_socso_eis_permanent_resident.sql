-- Board f9b437f4 revision 3 (15 December 2026): "Malaysian Permanent Resident" for SOCSO and EIS.
-- Allocated 9580 by the staging release coordinator (docs/MIGRATION-ALLOCATION.md). Applies as the restricted owner.
--
-- By the reporter's ruling, SOCSO and EIS on Auto decide Malaysian or Non-Malaysian from person.nationality only; EPF
-- citizenship (employee_statutory_my.epf_citizenship) stays EPF's own fact. A permanent resident of another nationality
-- is covered by PERKESO for EIS, so the SOCSO & EIS card gets one person-owned tick, socso_eis_permanent_resident: when
-- it is set and the Nationality is filled in and not Malaysian, SOCSO and EIS are calculated as for a Malaysian.
--
-- 1. The column. NOT NULL DEFAULT false: ADD COLUMN with a constant default is a catalogue-only change (no table
--    rewrite), with a brief ACCESS EXCLUSIVE lock bounded below so a busy table fails the release fast instead of
--    queueing reads behind it. The table-level grant of 0004 covers it for ai_hr_app and the person-scoped RLS
--    policies (0492, 0683) are column-blind, so no grant or policy changes. Every writer either names its columns
--    (the default applies) or carries the stored row (docs/MIGRATION-ALLOCATION.md lists them).
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.employee_statutory_my ADD COLUMN socso_eis_permanent_resident boolean NOT NULL DEFAULT false;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
--> statement-breakpoint
-- 2. The one-time backfill, so nobody's SOCSO or EIS changes on release: every record whose EPF citizenship says
--    permanent resident and whose Nationality is filled in and not Malaysian (the pack's own match,
--    localization/my/ic-dob.ts isMalaysianNationality: Malaysian / Malaysia / MY / MYS, trimmed, any case) gets the
--    tick. One set-based statement, no loop; idempotent (a row already ticked is not touched again). After this, only
--    the tick counts: there is no later coupling to epf_citizenship.
UPDATE public.employee_statutory_my s SET socso_eis_permanent_resident=true
FROM public.person p
WHERE p.id=s.person_id AND p.tenant_id=s.tenant_id
 AND s.epf_citizenship='pr' AND NOT s.socso_eis_permanent_resident
 AND btrim(coalesce(p.nationality,''))<>''
 AND lower(btrim(p.nationality)) NOT IN ('malaysian','malaysia','my','mys');
--> statement-breakpoint
-- 3. The ESS insert baseline. app.profile_direct_statutory_guard (0683) lets an employee's own direct identity or
--    passport edit create their statutory row only with declared identity fields and the installation's exact column
--    defaults; it compares the new row with a baseline that names every NOT NULL default. A new defaulted column must
--    be named there, or that insert is refused. The body below is the 0683 body with one key added to the baseline
--    ("socso_eis_permanent_resident":false); nothing else changes. The predecessor is pinned (owner, language,
--    security, volatility, search path, body md5) and the function's attributes and privileges are asserted unchanged.
CREATE TEMP TABLE statutory_guard_9580 ON COMMIT DROP AS
 SELECT p.oid,p.proacl::text AS acl,p.proconfig::text AS config FROM pg_catalog.pg_proc p
 WHERE p.oid=to_regprocedure('app.profile_direct_statutory_guard()');
--> statement-breakpoint
DO $preimage$
DECLARE observed pg_proc;
BEGIN
 IF (SELECT count(*) FROM statutory_guard_9580)<>1 THEN RAISE EXCEPTION 'Statutory direct guard is missing' USING ERRCODE='55000';END IF;
 SELECT * INTO observed FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app.profile_direct_statutory_guard()');
 IF observed.proowner<>current_user::regrole OR NOT observed.prosecdef OR observed.provolatile<>'v'
  OR observed.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp']
  OR observed.prorettype<>'trigger'::regtype
  OR observed.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
  OR md5(observed.prosrc) IS DISTINCT FROM '7e000471d2e04167bd765a524753bf2d'
 THEN RAISE EXCEPTION 'Unexpected statutory direct guard predecessor' USING ERRCODE='55000';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid='public.employee_statutory_my'::regclass
  AND t.tgname='profile_direct_statutory_guard' AND t.tgfoid=observed.oid AND t.tgdeferrable AND t.tginitdeferred)
 THEN RAISE EXCEPTION 'Statutory direct guard trigger is missing' USING ERRCODE='55000';END IF;
END $preimage$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.profile_direct_statutory_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE direct_delta jsonb;baseline jsonb;
BEGIN
 IF app.access_workforce_storage_owner() OR NOT app.profile_direct_person(NEW.person_id) THEN RETURN NULL;END IF;
 IF TG_OP='UPDATE' AND (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.person_id IS DISTINCT FROM OLD.person_id OR NEW.id IS DISTINCT FROM OLD.id) THEN RAISE EXCEPTION 'Statutory identity is immutable' USING ERRCODE='42501';END IF;
 -- A canonical identity/passport seed may introduce only declared identity fields and these exact
 -- installation defaults. Unknown or non-default financial columns remain refused.
 IF TG_OP='INSERT' THEN
  baseline:=to_jsonb(jsonb_populate_record(NULL::public.employee_statutory_my,'{}'::jsonb))||'{"tax_category":1,"tax_applicability_epoch":0,"num_children":0,"child_relief_mode":"manual","is_resident":true,"tax_residency":"resident","employer_bears_tax":false,"eis_eligible":true,"socso_category":"auto","eis_category":"auto","subject_to_socso":true,"subject_to_skbbk":false,"employer_bears_socso":false,"employer_bears_eis":false,"employer_bears_skbbk":false,"employer_bears_epf":false,"epf_citizenship":"citizen","epf_mode":"auto","enable_custom_holder_name":false,"enable_custom_holder_id":false,"zakat_active":false,"disabled_individual":false,"disabled_spouse":false,"socso_eis_permanent_resident":false}'::jsonb;
 ELSE baseline:=to_jsonb(OLD);END IF;
 SELECT COALESCE(jsonb_object_agg(d.key,d.value),'{}'::jsonb) INTO direct_delta FROM jsonb_each(to_jsonb(NEW)) d WHERE d.key<>ALL(ARRAY['updated_at','created_at','id','tenant_id','person_id']) AND d.value IS DISTINCT FROM baseline->d.key;
 IF NOT app.profile_direct_value_matches('statutory',NEW.person_id,NULL,NEW.id,direct_delta,false,false) AND NOT EXISTS(SELECT 1 FROM app.profile_direct_family_delta d JOIN app.profile_direct_intent i ON i.xact_id=d.xact_id AND i.tenant_id=d.tenant_id AND i.user_id=d.user_id AND i.person_id=d.person_id WHERE d.xact_id=pg_current_xact_id() AND d.tenant_id=app.current_tenant_id() AND d.user_id=app.current_user_id() AND d.person_id=NEW.person_id AND d.delta=direct_delta AND i.audited) THEN RAISE EXCEPTION 'Direct statutory fields unavailable' USING ERRCODE='42501';END IF;
 RETURN NULL;
END;$$;
--> statement-breakpoint
DO $postimage$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM statutory_guard_9580 a JOIN pg_catalog.pg_proc p ON p.oid=a.oid
   WHERE p.proacl::text IS NOT DISTINCT FROM a.acl AND p.proconfig::text IS NOT DISTINCT FROM a.config
    AND p.proowner=current_user::regrole AND p.prosecdef AND p.provolatile='v' AND p.prorettype='trigger'::regtype
    AND p.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
    AND md5(p.prosrc) IS DISTINCT FROM '7e000471d2e04167bd765a524753bf2d')
 THEN RAISE EXCEPTION 'Statutory direct guard changed more than its baseline' USING ERRCODE='55000';END IF;
END $postimage$;
--> statement-breakpoint
DROP TABLE pg_temp.statutory_guard_9580;
