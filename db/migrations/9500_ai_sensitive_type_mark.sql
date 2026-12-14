-- AI-native rebuild S6b (docs/adr/2026-12-14-ai-native-rebuild.md, "Data sent to a model", gaps 2 and 3).
-- PROVISIONAL allocation 9500 / journal index 12900 / when 1795495009500 (docs/MIGRATION-ALLOCATION.md): the release
-- coordinator renumbers it above whatever has landed before admission.
--
-- 1. Every leave type, claim type, claim item and pay item carries `ai_sensitive`: true keeps the type's name from the
--    AI model. A type created after this migration starts sensitive (column default true) until an administrator
--    clears the mark on the type's settings screen.
-- 2. Existing types keep today's behaviour (coordinator ruling 1, 14 December 2026): a type is marked sensitive exactly
--    when a name the application shows for it matches the word list the AI disclosure step applies today
--    (SENSITIVE_LABEL in core/harness/disclosure.ts, copied below). The names are: a leave type's name and each of its
--    localized names (i18n.<locale>.name), a claim type's and a claim item's name, a pay item's name and its payslip
--    label. Every other existing type is not sensitive. The match follows the JavaScript expression exactly:
--    case-insensitive for ASCII letters only, and a word boundary is a change between [A-Za-z0-9_] and anything else.
--    Upper-case ASCII letters are translated to lower case (translate, never lower(), which also folds other
--    letters), and \b and \w are spelled with explicit ASCII classes (PostgreSQL's \y and \w follow the locale).
-- 3. One strict-disclosure setting per tenant (the customer's group of companies): no row means off (ruling 2). The
--    setting lives in a private table with no application grant, read and written through two definers: anyone in the
--    tenant reads it (the AI turn needs it); only a current group administrator, as a person (never an agent), changes it.
--
-- Small catalogue tables only: each ADD COLUMN with a constant default is a catalogue change (no table rewrite), the
-- backfill updates only the matching rows, and no Access lock is taken. leave_type's rule-version trigger (0925) is
-- disabled for the backfill alone so a type's rule version does not move when only the mark is written; an
-- administrator's later change of the mark bumps it like every other edit of the type.
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_attribute a
   WHERE a.attrelid IN ('public.leave_type'::regclass,'public.claim_type'::regclass,'public.claim_item'::regclass,'public.pay_component'::regclass)
    AND a.attname='ai_sensitive' AND NOT a.attisdropped)
  OR to_regclass('app.ai_disclosure_setting') IS NOT NULL
  OR to_regprocedure('app.ai_strict_disclosure()') IS NOT NULL
  OR to_regprocedure('app.ai_strict_disclosure_set(boolean)') IS NOT NULL THEN
  RAISE EXCEPTION '9500: the AI sensitivity mark or the strict disclosure setting already exists' USING ERRCODE='55000';
 END IF;
 -- The backfill runs as the tables' owner, which row security skips unless it is forced; forced, it would update no
 -- row and report zero instead of failing.
 IF EXISTS(SELECT 1 FROM pg_class c WHERE c.oid IN ('public.leave_type'::regclass,'public.claim_type'::regclass,
   'public.claim_item'::regclass,'public.pay_component'::regclass) AND c.relforcerowsecurity) THEN
  RAISE EXCEPTION '9500: row security is forced on a type table, so the owner''s backfill would see no row' USING ERRCODE='55000';
 END IF;
 IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public.leave_type'::regclass AND t.tgname='leave_type_rule_version'
   AND t.tgenabled='O' AND NOT t.tgisinternal AND t.tgfoid='app.teras_bump_version()'::regprocedure)<>1 THEN
  RAISE EXCEPTION '9500: leave_type_rule_version is not the enabled 0925 trigger' USING ERRCODE='55000';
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
ALTER TABLE public.leave_type DISABLE TRIGGER leave_type_rule_version;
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
ALTER TABLE public.leave_type ENABLE TRIGGER leave_type_rule_version;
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
 tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id),
 strict boolean NOT NULL DEFAULT false,
 changed_by_user_id uuid NOT NULL REFERENCES public.app_user(id),
 changed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
--> statement-breakpoint
ALTER TABLE app.ai_disclosure_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.ai_disclosure_setting FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The caller's tenant's setting; false when it was never set. One indexed read.
CREATE FUNCTION app.ai_strict_disclosure() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce((SELECT s.strict FROM app.ai_disclosure_setting s WHERE s.tenant_id=app.current_tenant_id()),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_strict_disclosure() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_strict_disclosure() TO ai_hr_app;
--> statement-breakpoint
-- Sets the caller's tenant's setting and returns the value it replaced. Refused (42501) unless the caller is a person
-- (no agent principal) who is a current group administrator of the tenant: the AI Centre controls' own authority
-- (0924's teras_control_admin_* policies).
CREATE FUNCTION app.ai_strict_disclosure_set(p_strict boolean) RETURNS boolean
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tid uuid:=app.current_tenant_id();uid uuid:=app.current_user_id();previous boolean;
BEGIN
 IF p_strict IS NULL OR tid IS NULL OR uid IS NULL OR app.current_agent_principal() IS NOT NULL
  OR app.is_group_admin() IS NOT TRUE OR app.principal_snapshot_current() IS NOT TRUE THEN
  RAISE EXCEPTION 'ai_disclosure_setting_refused' USING ERRCODE='42501';
 END IF;
 SELECT s.strict INTO previous FROM app.ai_disclosure_setting s WHERE s.tenant_id=tid FOR UPDATE;
 INSERT INTO app.ai_disclosure_setting AS s(tenant_id,strict,changed_by_user_id,changed_at)
 VALUES(tid,p_strict,uid,statement_timestamp())
 ON CONFLICT (tenant_id) DO UPDATE SET strict=excluded.strict,changed_by_user_id=excluded.changed_by_user_id,changed_at=excluded.changed_at
  WHERE s.strict IS DISTINCT FROM excluded.strict;
 RETURN coalesce(previous,false);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_strict_disclosure_set(boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_strict_disclosure_set(boolean) TO ai_hr_app;
