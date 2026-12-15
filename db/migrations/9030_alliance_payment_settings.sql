-- Board 6b7f4edf (9 December 2026): Alliance Bank file settings for one company bank account. Allocated 9030
-- (docs/MIGRATION-ALLOCATION.md; renumbered from 8790, never applied, on 14 December 2026). Bank file arrangement metadata, not payment or settlement state; mirrors 3702.
-- One nullable column and its shape check. No existing row has a value (NULL = not configured, so no Alliance file is
-- offered until an administrator saves the settings). The table-level grant of 0072 already covers the new column for
-- ai_hr_app and RLS (0099) is unchanged. ADD COLUMN without a default and a CHECK that every existing row passes
-- trivially (all NULL) need only a brief ACCESS EXCLUSIVE lock on this small configuration table.
SET LOCAL lock_timeout='5s';
ALTER TABLE public.company_bank_profile ADD COLUMN alliance_payment_settings jsonb;
ALTER TABLE public.company_bank_profile ADD CONSTRAINT alliance_payment_settings_shape CHECK (
 alliance_payment_settings IS NULL OR coalesce((
  bank='alliance_bank' AND jsonb_typeof(alliance_payment_settings)='object'
  AND alliance_payment_settings->'version'='1'::jsonb
  AND alliance_payment_settings->>'salaryFileType' IN('bp','sbp')
  AND jsonb_typeof(alliance_payment_settings->'description') IN('string','null')
  AND length(coalesce(alliance_payment_settings->>'description',''))<=20
  AND jsonb_typeof(alliance_payment_settings->'formats')='object'
  AND alliance_payment_settings->'formats' ?& ARRAY['salary','kwsp','socso','eis','lhdn','zakat']
  AND (alliance_payment_settings->'formats')-ARRAY['salary','kwsp','socso','eis','lhdn','zakat']='{}'::jsonb
  AND coalesce(alliance_payment_settings->'formats'->>'salary','text') IN('text','excel')
  AND coalesce(alliance_payment_settings->'formats'->>'kwsp','text') IN('text','excel')
  AND coalesce(alliance_payment_settings->'formats'->>'socso','text') IN('text','excel')
  AND coalesce(alliance_payment_settings->'formats'->>'eis','text') IN('text','excel')
  AND coalesce(alliance_payment_settings->'formats'->>'lhdn','text') IN('text','excel')
  AND coalesce(alliance_payment_settings->'formats'->>'zakat','text') IN('text','excel')
  AND alliance_payment_settings ?& ARRAY['version','salaryFileType','description','formats']
  AND alliance_payment_settings-ARRAY['version','salaryFileType','description','formats']='{}'::jsonb),false));
SET LOCAL lock_timeout TO DEFAULT;
