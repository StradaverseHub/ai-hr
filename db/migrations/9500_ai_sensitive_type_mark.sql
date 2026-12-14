-- AI-native rebuild S6b (docs/adr/2026-12-14-ai-native-rebuild.md, "Data sent to a model", gaps 2 and 3).
-- PROVISIONAL allocation 9500 / journal index 12900 / when 1795495009500 (docs/MIGRATION-ALLOCATION.md): the release
-- coordinator renumbers it above whatever has landed before admission.
--
-- 1. Every leave type, claim type, claim item and pay item carries `ai_sensitive`: true keeps the type's name from the
--    AI model. A type an administrator or an import creates after this migration starts sensitive (column default
--    true) until an administrator clears the mark on the type's settings screen. The product's own standard types (the
--    country pack's leave catalogue, the default pay catalogue, Back Pay, Replacement Leave) are marked by the same
--    frozen rule as the backfill below (core/ai-sensitive-names.ts), so a new tenant matches an existing one.
-- 2. Existing types keep today's behaviour (coordinator ruling 1, 14 December 2026): a type is marked sensitive exactly
--    when a name the application shows for it matches the word list the AI disclosure step applies today
--    (SENSITIVE_LABEL in core/harness/disclosure.ts, copied below). The names are: a leave type's name and each of its
--    localized names (i18n.<locale>.name), a claim type's and a claim item's name, a pay item's name and its payslip
--    label. Every other existing type is not sensitive. The match follows the JavaScript expression exactly:
--    case-insensitive for ASCII letters only, and a word boundary is a change between [A-Za-z0-9_] and anything else.
--    Upper-case ASCII letters are translated to lower case (translate, never lower(), which also folds other
--    letters), and \b and \w are spelled with explicit ASCII classes (PostgreSQL's \y and \w follow the locale).
-- 3. One strict-disclosure setting per company (the decision record says per company; coordinator ruling, 14 December
--    2026), keyed (tenant_id, company_id): no row means off (ruling 2). A turn counts as strict when its chat's company is
--    strict or a strict company is one the caller administers by app.is_admin_for, the predicate that decides whose
--    names an administrator's turn may send (core/ai-sensitivity.ts readTurnStrictnessTx). The same read says whether
--    any company of the tenant is strict; while one is, no turn sends a type's name.
--    The setting lives in a private table with no application grant, read and written through two definers: anyone in
--    the tenant reads which companies are strict (the AI turn needs it); only a current group administrator, as a
--    person (never an agent), changes it.
--    There is no foreign key to company, on purpose: a key would need a company-deletion path for a private table, and
--    that path's per-company access check is what the function-authority ratchet now refuses. The setter accepts only a
--    company of the caller's tenant, and the reader ignores a row whose company no longer exists.
-- 4. leave_type's rule version (0925) no longer moves when only the mark changes (coordinator ruling, 14 December 2026).
--    The trigger keeps 0925's function and gains a WHEN condition that skips it when nothing but ai_sensitive (and the
--    columns the function itself ignores) changed. For every update that leaves ai_sensitive alone the outcome is
--    exactly as before: when the condition is false the row's other columns, rule_version included, are unchanged, which
--    is what the function would have kept. The shared function and every other table's trigger are untouched.
-- 5. leave_type and claim_item get a plain tenant index. The AI turn reads every type of the caller's tenant, archived
--    ones included (past records still name them), and both tables had only partial tenant indexes (live rows only), so
--    every turn would have scanned them whole. claim_type and pay_component already have a plain tenant index.
--
-- Small catalogue tables only: each ADD COLUMN with a constant default is a catalogue change (no table rewrite) that
-- holds its table's ACCESS EXCLUSIVE lock until commit, as any ADD COLUMN does; replacing the trigger in place (CREATE OR
-- REPLACE, same name, so the same firing order) needs no wider lock than that. The backfill updates only the matching
-- rows (the new trigger condition keeps their rule versions). Each new index is built later in the same transaction,
-- after its table's ADD COLUMN, so the build runs under the ACCESS EXCLUSIVE lock that table already holds until commit
-- and takes no further lock. The Access configuration lock is not taken.
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_attribute a
   WHERE a.attrelid IN ('public.leave_type'::regclass,'public.claim_type'::regclass,'public.claim_item'::regclass,'public.pay_component'::regclass)
    AND a.attname='ai_sensitive' AND NOT a.attisdropped)
  OR to_regclass('app.ai_disclosure_setting') IS NOT NULL
  OR to_regclass('public.leave_type_tenant_idx') IS NOT NULL OR to_regclass('public.claim_item_tenant_idx') IS NOT NULL
  OR to_regprocedure('app.ai_strict_disclosure_companies(uuid[])') IS NOT NULL
  OR to_regprocedure('app.ai_strict_disclosure_set(uuid,boolean)') IS NOT NULL THEN
  RAISE EXCEPTION '9500: the AI sensitivity mark or the strict disclosure setting already exists' USING ERRCODE='55000';
 END IF;
 -- The backfill runs as the tables' owner, which row security skips unless it is forced; forced, it would update no
 -- row and report zero instead of failing.
 IF EXISTS(SELECT 1 FROM pg_class c WHERE c.oid IN ('public.leave_type'::regclass,'public.claim_type'::regclass,
   'public.claim_item'::regclass,'public.pay_component'::regclass) AND c.relforcerowsecurity) THEN
  RAISE EXCEPTION '9500: row security is forced on a type table, so the owner''s backfill would see no row' USING ERRCODE='55000';
 END IF;
 -- The trigger replaced below must be exactly 0925's, calling 0924's function body unchanged.
 IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public.leave_type'::regclass AND t.tgname='leave_type_rule_version'
   AND t.tgenabled='O' AND NOT t.tgisinternal AND t.tgfoid='app.teras_bump_version()'::regprocedure
   AND pg_get_triggerdef(t.oid)='CREATE TRIGGER leave_type_rule_version BEFORE UPDATE ON public.leave_type FOR EACH ROW EXECUTE FUNCTION app.teras_bump_version(''rule_version'')')<>1
  OR (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid='app.teras_bump_version()'::regprocedure) IS DISTINCT FROM '20c706b8b3a32536341edf558e1d81e9' THEN
  RAISE EXCEPTION '9500: leave_type_rule_version is not the enabled 0925 trigger over the 0924 function' USING ERRCODE='55000';
 END IF;
END $guard$;
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN ai_sensitive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.claim_type ADD COLUMN ai_sensitive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.claim_item ADD COLUMN ai_sensitive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.pay_component ADD COLUMN ai_sensitive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE INDEX leave_type_tenant_idx ON public.leave_type USING btree (tenant_id);
--> statement-breakpoint
CREATE INDEX claim_item_tenant_idx ON public.claim_item USING btree (tenant_id);
--> statement-breakpoint
-- 0925's trigger, skipped when only the mark (or a column the function ignores) changed.
CREATE OR REPLACE TRIGGER leave_type_rule_version BEFORE UPDATE ON public.leave_type FOR EACH ROW
 WHEN ((to_jsonb(OLD)-ARRAY['ai_sensitive','updated_at','changed_at','changed_by_user_id'])
  IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['ai_sensitive','updated_at','changed_at','changed_by_user_id']))
 EXECUTE FUNCTION app.teras_bump_version('rule_version');
--> statement-breakpoint
DO $backfill$
DECLARE
 -- SENSITIVE_LABEL's alternatives, byte for byte as core/harness/disclosure.ts spells them on 14 December 2026.
 words constant text:='medical|sick|ill(?:ness)?|hospital(?:i[sz]ation)?|outpatient|inpatient|clinic|dental|optical|health|surgery|quarantine|covid|cancer|chemo\w*|mental|counsell?ing|rehab\w*|disab\w*|maternity|paternity|pregnan\w*|prenatal|antenatal|miscarriage|fertility|ivf|hajj?|haji|umrah|pilgrim\w*|zakat|fitrah|religio\w*|baptism|union|court|garnish\w*|sakit|perubatan|rawatan|bersalin|kesihatan|kesatuan|mahkamah';
 word constant text:='[abcdefghijklmnopqrstuvwxyz0123456789_]';
 other constant text:='[^abcdefghijklmnopqrstuvwxyz0123456789_]';
 upper constant text:='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
 lower constant text:='abcdefghijklmnopqrstuvwxyz';
 pattern text;
 leave_types integer;claim_types integer;claim_items integer;pay_items integer;
BEGIN
 pattern:='(^|'||other||')(?:'||replace(words,'\w',word)||')($|'||other||')';
 UPDATE public.leave_type t SET ai_sensitive=true
  WHERE translate(t.name,upper,lower) ~ pattern
   OR (jsonb_typeof(t.i18n)='object' AND EXISTS(SELECT 1 FROM jsonb_each(t.i18n) e(locale,value)
    WHERE jsonb_typeof(e.value)='object' AND jsonb_typeof(e.value->'name')='string' AND translate(e.value->>'name',upper,lower) ~ pattern));
 GET DIAGNOSTICS leave_types=ROW_COUNT;
 UPDATE public.claim_type t SET ai_sensitive=true WHERE translate(t.name,upper,lower) ~ pattern;
 GET DIAGNOSTICS claim_types=ROW_COUNT;
 UPDATE public.claim_item t SET ai_sensitive=true WHERE translate(t.name,upper,lower) ~ pattern;
 GET DIAGNOSTICS claim_items=ROW_COUNT;
 UPDATE public.pay_component t SET ai_sensitive=true
  WHERE translate(t.name,upper,lower) ~ pattern OR translate(coalesce(t.label,''),upper,lower) ~ pattern;
 GET DIAGNOSTICS pay_items=ROW_COUNT;
 RAISE NOTICE '9500 AI sensitivity backfill: % leave types, % claim types, % claim items and % pay items marked sensitive',
  leave_types,claim_types,claim_items,pay_items;
END $backfill$;
--> statement-breakpoint
ALTER TABLE public.leave_type ALTER COLUMN ai_sensitive SET DEFAULT true;
--> statement-breakpoint
ALTER TABLE public.claim_type ALTER COLUMN ai_sensitive SET DEFAULT true;
--> statement-breakpoint
ALTER TABLE public.claim_item ALTER COLUMN ai_sensitive SET DEFAULT true;
--> statement-breakpoint
ALTER TABLE public.pay_component ALTER COLUMN ai_sensitive SET DEFAULT true;
--> statement-breakpoint
CREATE TABLE app.ai_disclosure_setting (
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 company_id uuid NOT NULL,
 strict boolean NOT NULL DEFAULT false,
 changed_by_user_id uuid NOT NULL REFERENCES public.app_user(id),
 changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (tenant_id, company_id)
);
--> statement-breakpoint
ALTER TABLE app.ai_disclosure_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.ai_disclosure_setting FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The strict companies of the caller's tenant among p_companies (NULL: all of them), sorted. One read of the primary
-- key; a row whose company no longer exists is ignored.
CREATE FUNCTION app.ai_strict_disclosure_companies(p_companies uuid[]) RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(s.company_id ORDER BY s.company_id),'{}'::uuid[])
 FROM app.ai_disclosure_setting s
 WHERE s.tenant_id=app.current_tenant_id() AND s.strict
  AND (p_companies IS NULL OR s.company_id=ANY(p_companies))
  AND EXISTS(SELECT 1 FROM public.company c WHERE c.tenant_id=s.tenant_id AND c.id=s.company_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_strict_disclosure_companies(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_strict_disclosure_companies(uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- Sets one company's setting and returns the value it replaced, decided from what this call actually found: the row is
-- created first (ON CONFLICT DO NOTHING waits for a concurrent first insert), then locked and read, then changed only if
-- it differs. Two concurrent first-time sets therefore cannot both report off-to-on. Refused (42501) unless the caller
-- is a person (no agent principal) who is a current group administrator of the tenant (the AI Centre controls' own
-- authority, 0924's teras_control_admin_* policies), and the company is one of the tenant's.
CREATE FUNCTION app.ai_strict_disclosure_set(p_company uuid,p_strict boolean) RETURNS boolean
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tid uuid:=app.current_tenant_id();uid uuid:=app.current_user_id();previous boolean;
BEGIN
 IF p_company IS NULL OR p_strict IS NULL OR tid IS NULL OR uid IS NULL OR app.current_agent_principal() IS NOT NULL
  OR app.is_group_admin() IS NOT TRUE OR app.principal_snapshot_current() IS NOT TRUE
  OR NOT EXISTS(SELECT 1 FROM public.company c WHERE c.tenant_id=tid AND c.id=p_company) THEN
  RAISE EXCEPTION 'ai_disclosure_setting_refused' USING ERRCODE='42501';
 END IF;
 INSERT INTO app.ai_disclosure_setting(tenant_id,company_id,strict,changed_by_user_id,changed_at)
 VALUES(tid,p_company,false,uid,statement_timestamp())
 ON CONFLICT (tenant_id,company_id) DO NOTHING;
 SELECT s.strict INTO STRICT previous FROM app.ai_disclosure_setting s WHERE s.tenant_id=tid AND s.company_id=p_company FOR UPDATE;
 IF previous IS DISTINCT FROM p_strict THEN
  UPDATE app.ai_disclosure_setting s SET strict=p_strict,changed_by_user_id=uid,changed_at=statement_timestamp()
  WHERE s.tenant_id=tid AND s.company_id=p_company;
 END IF;
 RETURN previous;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_strict_disclosure_set(uuid,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_strict_disclosure_set(uuid,boolean) TO ai_hr_app;
