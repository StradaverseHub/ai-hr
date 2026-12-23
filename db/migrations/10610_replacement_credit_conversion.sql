-- 10610: Replacement Credit Configuration, conversion tables (board cc6006e7, plan revision 3, stage 2, points 8 and 9).
--
-- How many hours earn how much credit becomes four tables, one each for a normal working day, an off day, a rest day and a
-- public holiday (a replacement holiday uses the public holiday table), with a start date. toil_conversion_version holds one
-- row per company policy and start date, with all four tables. A table is a list of steps {"from": minutes, "days": credit}:
-- the last step whose "from" the counted minutes reach gives the credit, and below the first step there is none.
--
--   valid_from NULL    the first version. It applies to every day worked before the next version starts.
--   valid_from a date  applies to days worked from that date. The WORKED date chooses (lib/replacement-credit-conversion.ts).
--   withdrawn_at       a change that had not started and that HR replaced or took back. Kept, never read by a calculation.
--
-- WHERE A FIRST VERSION COMES FROM. For the policies that exist now, from this migration; for every policy inserted later, by
-- any writer and either web version, from an AFTER INSERT trigger on toil_policy. Both write the company's own half-day and
-- full-day minutes into all four tables, so a request and an HR Add give exactly what they gave before. The two minute
-- columns stay as the record of that first version and can no longer be changed (trigger toil_policy_conversion_frozen).
--
-- NO CREDIT CHANGES. toil_accrual gains four nullable columns, never filled in on a credit that exists: how its days were
-- found (conversion_basis), the version and the step that gave them, and the minutes they were read at.
--
-- THE WEB VERSION BEFORE THIS ONE MUST NEVER BANK A WRONG CREDIT. It runs beside this one during a release and can come back.
-- It knows only the two minute columns, and it works out a roster or automatic credit on a rest day or a holiday as minutes
-- over eight hours, which this stage ends. Its credits have no conversion_basis, and for those the trigger
-- toil_accrual_conversion_guard refuses exactly the ones it would get wrong:
--   1. a rest day or holiday credit from the roster or an attendance approval (day_type is set on these and only on these),
--      or the same inside a credit that runs over several dates;
--   2. any credit whose worked date, or one of its dates, falls under a version after the first.
-- Everything else it banks equals the first version, because the two columns cannot move. Its settings page can save every
-- other setting; a change of the two minute boxes is refused. The trigger's WHEN is false for this version's credits.
--
-- A credit's version is checked by the trigger toil_accrual_version_guard, not by a foreign key: it must belong to the credit's own
-- policy, not be withdrawn and have started by the worked date, which a foreign key cannot say. Versions go with their policy
-- when a company nobody used is deleted (core/company-refs.ts lets nothing hang off such a table); a policy with a credit cannot be
-- deleted (toil_accrual.policy_id) and the web role cannot delete a version, so a named version stays. What a credit records of its
-- conversion is never changed afterwards (toil_accrual_conversion_kept).
--
-- app.guard_attendance_policy_settlement_stage (0590) checks the rule named on each part of a credit that runs over several
-- dates. It is restated here with one difference: a rest day part may also be named tableRestDay and a holiday part
-- tableHoliday, the names this stage writes. The names of existing credits stay accepted. Same signature, owner, grants and
-- trigger.
--
-- Writers reviewed. toil_policy: core/toil.ts setToilPolicy (writes the two minutes on insert only from now on),
-- core/module-activation.ts and core/replacement-credit-settings.ts (never write them). toil_accrual: core/toil.ts
-- bankToilCreditTx is the only writer of new credits.
--
-- Locks: the new table's foreign key takes a SHARE ROW EXCLUSIVE lock on toil_policy, held until commit, so no policy can
-- be inserted between the seed and the trigger that seeds later ones. toil_accrual gains nullable columns without a default
-- (no rewrite); its CHECK and partial index read it once, one row per credit. lock_timeout bounds the wait.
-- Applies as the restricted owner, which owns every table and function named here. toil_policy's row security is enabled,
-- not forced, so the seed reads every tenant's policies.
--
-- Rollback: leave this in place under the earlier web version, for the reasons above. To remove it, first make sure no
-- company has a version after the first and no credit names a version, then drop the triggers, the functions, the four
-- columns and the table, and restore 0590's function body.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.toil_conversion_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  policy_id uuid NOT NULL,
  valid_from date,
  workday jsonb NOT NULL,
  off_day jsonb NOT NULL,
  rest_day jsonb NOT NULL,
  holiday jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  CONSTRAINT toil_conversion_version_policy_fk FOREIGN KEY (policy_id, tenant_id)
    REFERENCES public.toil_policy (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT toil_conversion_version_first_stays CHECK (valid_from IS NOT NULL OR withdrawn_at IS NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX toil_conversion_version_first_uq ON public.toil_conversion_version (policy_id) WHERE valid_from IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX toil_conversion_version_start_uq ON public.toil_conversion_version (policy_id, valid_from) WHERE withdrawn_at IS NULL;
--> statement-breakpoint

-- No DELETE, also where the schema's default privileges would give it: a version is taken back, never removed.
REVOKE ALL ON public.toil_conversion_version FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.toil_conversion_version TO ai_hr_app;
--> statement-breakpoint

-- Read by every session of the tenant, like the policy it belongs to: an employee's own form shows the credit it will give.
-- Written only by an administrator of the policy's company. The same shape as toil_request_member (10570).
ALTER TABLE public.toil_conversion_version ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY toil_conversion_version_read ON public.toil_conversion_version FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY toil_conversion_version_insert ON public.toil_conversion_version FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(
    SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY toil_conversion_version_update ON public.toil_conversion_version FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(
    SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(
    SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint

ALTER TABLE public.toil_accrual ADD COLUMN conversion_basis text, ADD COLUMN conversion_version_id uuid,
  ADD COLUMN conversion_from_minutes integer, ADD COLUMN conversion_minutes integer;
--> statement-breakpoint
-- 'table': the version, the step it matched and the minutes it was read at are all named. 'dated': work over several dates,
-- each date's version and step in dated_credit. 'declared': the days were given, not read from a table. NULL: granted before.
ALTER TABLE public.toil_accrual ADD CONSTRAINT toil_accrual_conversion_check CHECK (
  CASE WHEN conversion_basis = 'table' THEN
    conversion_version_id IS NOT NULL AND conversion_from_minutes IS NOT NULL AND conversion_minutes IS NOT NULL
    AND conversion_from_minutes BETWEEN 1 AND conversion_minutes
  ELSE (conversion_basis IS NULL OR conversion_basis IN ('dated', 'declared'))
    AND conversion_version_id IS NULL AND conversion_from_minutes IS NULL AND conversion_minutes IS NULL END
);
--> statement-breakpoint
CREATE INDEX toil_accrual_conversion_version_idx ON public.toil_accrual (conversion_version_id) WHERE conversion_version_id IS NOT NULL;
--> statement-breakpoint

-- The shape of the tables, on every insert; and a version is never edited, only withdrawn, once, before a credit names it.
CREATE FUNCTION app.guard_toil_conversion_version() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  steps jsonb;
  step jsonb;
  starts integer;
  previous integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'withdrawn_at') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at')
      OR OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL THEN
      RAISE EXCEPTION 'A version of the conversion tables cannot be changed';
    END IF;
    IF EXISTS (SELECT 1 FROM public.toil_accrual a WHERE a.conversion_version_id = OLD.id) THEN
      RAISE EXCEPTION 'A version of the conversion tables that a credit was granted under cannot be withdrawn';
    END IF;
    RETURN NEW;
  END IF;
  FOREACH steps IN ARRAY ARRAY[NEW.workday, NEW.off_day, NEW.rest_day, NEW.holiday] LOOP
    IF jsonb_typeof(steps) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'A conversion table must be a list of steps'; END IF;
    IF jsonb_array_length(steps) > 24 THEN RAISE EXCEPTION 'A conversion table has at most 24 steps'; END IF;
    previous := 0;
    FOR step IN SELECT e.value FROM jsonb_array_elements(steps) WITH ORDINALITY AS e(value, place) ORDER BY e.place LOOP
      IF jsonb_typeof(step) IS DISTINCT FROM 'object' OR COALESCE(step ->> 'from', '') !~ '^[1-9][0-9]{0,3}$'
        OR COALESCE(step ->> 'days', '') !~ '^(0(\.[0-9]{1,2})?|1(\.0{1,2})?)$' THEN
        RAISE EXCEPTION 'A step needs whole minutes above 0 and a credit from 0 to 1.00 with at most two decimals';
      END IF;
      starts := (step ->> 'from')::integer;
      IF starts > 1440 OR starts <= previous THEN
        RAISE EXCEPTION 'The steps of a conversion table must start in ascending order, within one day';
      END IF;
      previous := starts;
    END LOOP;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_toil_conversion_version() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER toil_conversion_version_guard BEFORE INSERT OR UPDATE ON public.toil_conversion_version FOR EACH ROW
  EXECUTE FUNCTION app.guard_toil_conversion_version();
--> statement-breakpoint

-- The first version of every policy that exists now. The full day wins where it is not above the half day, as today. Minutes
-- outside one day, which the settings page never allowed, keep today's meaning: below 1 counts as 1, above 1440 is never reached.
INSERT INTO public.toil_conversion_version (tenant_id, policy_id, workday, off_day, rest_day, holiday)
SELECT p.tenant_id, p.id, first.steps, first.steps, first.steps, first.steps
FROM public.toil_policy p
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object('from', s.starts, 'days', s.days) ORDER BY s.starts), '[]'::jsonb) AS steps
  FROM (VALUES (GREATEST(p.extended_half_day_minutes, 1), 0.5), (GREATEST(p.extended_full_day_minutes, 1), 1)) AS s(starts, days)
  WHERE s.starts <= 1440 AND (s.days = 1 OR GREATEST(p.extended_half_day_minutes, 1) < GREATEST(p.extended_full_day_minutes, 1))
) AS first;
--> statement-breakpoint
CREATE FUNCTION app.seed_toil_conversion_version() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.toil_conversion_version (tenant_id, policy_id, workday, off_day, rest_day, holiday)
  SELECT NEW.tenant_id, NEW.id, first.steps, first.steps, first.steps, first.steps
  FROM (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('from', s.starts, 'days', s.days) ORDER BY s.starts), '[]'::jsonb) AS steps
    FROM (VALUES (GREATEST(NEW.extended_half_day_minutes, 1), 0.5), (GREATEST(NEW.extended_full_day_minutes, 1), 1)) AS s(starts, days)
    WHERE s.starts <= 1440 AND (s.days = 1 OR GREATEST(NEW.extended_half_day_minutes, 1) < GREATEST(NEW.extended_full_day_minutes, 1))
  ) AS first;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.seed_toil_conversion_version() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER toil_policy_first_conversion AFTER INSERT ON public.toil_policy FOR EACH ROW
  EXECUTE FUNCTION app.seed_toil_conversion_version();
--> statement-breakpoint
CREATE FUNCTION app.guard_toil_policy_conversion() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'The half-day and full-day hours are now the conversion tables, which change with a start date';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_toil_policy_conversion() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER toil_policy_conversion_frozen BEFORE UPDATE ON public.toil_policy FOR EACH ROW
  WHEN (NEW.extended_half_day_minutes IS DISTINCT FROM OLD.extended_half_day_minutes
    OR NEW.extended_full_day_minutes IS DISTINCT FROM OLD.extended_full_day_minutes)
  EXECUTE FUNCTION app.guard_toil_policy_conversion();
--> statement-breakpoint
CREATE FUNCTION app.guard_toil_accrual_conversion() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.day_type IS NOT NULL
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.dated_credit -> 'parts') AS part
      WHERE part ->> 'rule' IN ('measuredRestDay', 'measuredHoliday'))
    OR EXISTS (SELECT 1 FROM public.toil_conversion_version v
      WHERE v.policy_id = NEW.policy_id AND v.withdrawn_at IS NULL AND v.valid_from <= GREATEST(NEW.worked_date,
        (SELECT max((part ->> 'date')::date) FROM jsonb_array_elements(NEW.dated_credit -> 'parts') AS part))) THEN
    RAISE EXCEPTION 'A credit must name the conversion table it came from';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_toil_accrual_conversion() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER toil_accrual_conversion_guard BEFORE INSERT ON public.toil_accrual FOR EACH ROW
  WHEN (NEW.conversion_basis IS NULL AND NEW.policy_id IS NOT NULL)
  EXECUTE FUNCTION app.guard_toil_accrual_conversion();
--> statement-breakpoint
-- This version's credits: the version named is one of the credit's own policy that applies on its worked date. And whatever a credit
-- records of its conversion stays as it was granted.
CREATE FUNCTION app.guard_toil_accrual_version() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'The conversion recorded on a credit cannot be changed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.toil_conversion_version v
    WHERE v.id = NEW.conversion_version_id AND v.policy_id = NEW.policy_id AND v.tenant_id = NEW.tenant_id
      AND v.withdrawn_at IS NULL AND (v.valid_from IS NULL OR v.valid_from <= NEW.worked_date)) THEN
    RAISE EXCEPTION 'A credit must name a version of its own company''s conversion tables that applies on its worked date';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_toil_accrual_version() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER toil_accrual_version_guard BEFORE INSERT ON public.toil_accrual FOR EACH ROW
  WHEN (NEW.conversion_version_id IS NOT NULL)
  EXECUTE FUNCTION app.guard_toil_accrual_version();
--> statement-breakpoint
CREATE TRIGGER toil_accrual_conversion_kept BEFORE UPDATE ON public.toil_accrual FOR EACH ROW
  WHEN (NEW.conversion_basis IS DISTINCT FROM OLD.conversion_basis
    OR NEW.conversion_version_id IS DISTINCT FROM OLD.conversion_version_id
    OR NEW.conversion_from_minutes IS DISTINCT FROM OLD.conversion_from_minutes
    OR NEW.conversion_minutes IS DISTINCT FROM OLD.conversion_minutes)
  EXECUTE FUNCTION app.guard_toil_accrual_version();
--> statement-breakpoint
-- 0590's body, unchanged except for the rule names of a rest day and a holiday part.
CREATE OR REPLACE FUNCTION app.guard_attendance_policy_settlement_stage() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE source public.attendance_overtime_source;header public.attendance_overtime_calculation;data jsonb;clock jsonb;
BEGIN
 IF NEW.released_at IS NOT NULL THEN RETURN NEW;END IF;
 SELECT * INTO source FROM public.attendance_overtime_source
  WHERE id=NEW.source_id AND tenant_id=NEW.tenant_id AND company_id=NEW.company_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Current settlement subject is unavailable' USING ERRCODE='42501';END IF;
 IF source.current_calculation_id IS NULL THEN RETURN NEW;END IF;
 SELECT * INTO header FROM public.attendance_overtime_calculation
  WHERE id=source.current_calculation_id AND source_id=source.id AND tenant_id=source.tenant_id AND company_id=source.company_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Current settlement calculation is unavailable' USING ERRCODE='42501';END IF;
 IF header.binding_kind<>'attendanceGroupPolicy' THEN RETURN NEW;END IF;
 IF app.attendance_policy_principal_current() IS NOT TRUE OR header.ordinal<>source.revision
  OR header.duration_outcome<>'ready' OR header.approval_status NOT IN('approved','notRequired')
  OR header.policy_part_count<1 THEN
  RAISE EXCEPTION 'Complete current policy duration and approval required' USING ERRCODE='23514';END IF;
 SELECT evidence INTO data FROM public.attendance_overtime_calculation_evidence WHERE calculation_id=header.id
  AND tenant_id=source.tenant_id AND company_id=source.company_id;
 IF NOT FOUND OR data#>>'{policyFinancialDurationContract,state}' IS DISTINCT FROM 'prepared'
  OR data#>>'{policyFinancialDurationContract,durationDigest}' IS DISTINCT FROM header.duration_input_digest THEN
  RAISE EXCEPTION 'Complete retained policy duration contract required' USING ERRCODE='23514';END IF;
 -- This epoch barrier is not settlement authority. The private coverage owner below
 -- independently replays the exact live attested effect or original capture footprint.
 IF data#>>'{policyRawEffectSource,attested,authority}'='attestedSourceOnly' THEN
  PERFORM app.lock_attendance_policy_raw_context(source.employment_id,source.attendance_date);
 ELSE PERFORM app.lock_attendance_policy_execution_context(source.employment_id,source.attendance_date);END IF;
 IF NEW.mode='cash' AND (NEW.calculation_id IS DISTINCT FROM header.id OR header.outcome<>'ready' OR NOT header.transferable
  OR data#>>'{policyFinancialContract,state}' IS DISTINCT FROM 'prepared') THEN
  RAISE EXCEPTION 'Complete current policy cash contract required' USING ERRCODE='23514';END IF;
 -- Historical capture evidence alone survives voiding; a NEW reservation must also retain the
 -- entire current nonvoided source. Canonical consumers separately replay policy/approval/refs.
 IF data#>>'{policyRawEffectSource,attested,authority}'='attestedSourceOnly' THEN
  IF EXISTS(SELECT 1 FROM public.attendance_punch WHERE attendance_id=source.attendance_id AND tenant_id=source.tenant_id AND voided_at IS NULL) THEN
   RAISE EXCEPTION 'Clock evidence was added to the attested work source' USING ERRCODE='23514';END IF;
 ELSE
 IF jsonb_typeof(data#>'{policyClockSource,clocks}') IS DISTINCT FROM 'array'
  OR (SELECT count(*) FROM public.attendance_punch WHERE attendance_id=source.attendance_id AND tenant_id=source.tenant_id
   AND voided_at IS NULL)<>jsonb_array_length(data#>'{policyClockSource,clocks}') THEN
  RAISE EXCEPTION 'Current policy clock source changed' USING ERRCODE='23514';END IF;
 FOR clock IN SELECT value FROM jsonb_array_elements(data#>'{policyClockSource,clocks}') LOOP
  IF NOT EXISTS(SELECT 1 FROM public.attendance_punch WHERE id=(clock->>'id')::uuid
   AND tenant_id=source.tenant_id AND attendance_id=source.attendance_id AND employment_id=source.employment_id
   AND clock_capture_id=(clock->>'captureId')::uuid AND voided_at IS NULL) THEN
   RAISE EXCEPTION 'Current policy clock source changed' USING ERRCODE='23514';END IF;
 END LOOP;
 END IF;
 IF NEW.mode='toil' AND NOT EXISTS(SELECT 1 FROM public.toil_accrual credit
  WHERE credit.id=NEW.toil_accrual_id AND credit.tenant_id=source.tenant_id
   AND credit.employment_id=source.employment_id AND credit.worked_date=source.attendance_date
   AND credit.status<>'reversed' AND credit.ot_minutes>0
   AND credit.ot_minutes::numeric*header.payable_denominator::numeric<=header.payable_numerator::numeric
   AND ((credit.dated_credit IS NULL AND credit.worked_day_kind IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM public.attendance_overtime_policy_part part
     WHERE part.calculation_id=header.id AND coalesce((part.duration_evidence#>>'{planQuantity,payableMinutes}')::integer,(part.duration_evidence->>'attributedPayableMinutes')::integer,part.allocated_payable_minutes)>0
      AND credit.worked_day_kind::text IS DISTINCT FROM CASE part.day_class
       WHEN 'normal' THEN 'workday' WHEN 'off' THEN 'off_day' WHEN 'rest' THEN 'rest_day'
       WHEN 'publicHoliday' THEN 'holiday' WHEN 'replacementHoliday' THEN 'holiday' ELSE NULL END))
    OR(credit.dated_credit IS NOT NULL AND credit.worked_day_kind IS NULL AND credit.day_type IS NULL
     AND credit.dated_credit->>'v'='1' AND credit.dated_credit->>'sourceDate'=source.attendance_date::text
     AND credit.dated_credit->>'calculationId'=header.id::text AND credit.dated_credit->>'sourceRevision'=source.revision::text
     AND credit.dated_credit->>'durationDigest'=header.duration_input_digest
     AND credit.dated_credit->>'path' IN('roster','claim')
     AND credit.dated_credit->>'consumptionOrder'='earliestDateFirst'
     AND credit.dated_credit->>'sourceMinutes'=header.payable_numerator
     AND credit.dated_credit->>'countedMinutes'=credit.ot_minutes::text
     AND coalesce(credit.dated_credit->>'days','')~'^[0-9]{1,4}(\.[0-9]{1,2})?$'
     AND (credit.dated_credit->>'days')::numeric=credit.days_credited
     AND jsonb_typeof(credit.dated_credit->'parts')='array'
     AND jsonb_array_length(credit.dated_credit->'parts')=(SELECT count(*) FROM public.attendance_overtime_policy_part part
      WHERE part.calculation_id=header.id AND coalesce((part.duration_evidence#>>'{planQuantity,payableMinutes}')::integer,(part.duration_evidence->>'attributedPayableMinutes')::integer,part.allocated_payable_minutes)>0)
     AND NOT EXISTS(SELECT 1 FROM public.attendance_overtime_policy_part part
      WHERE part.calculation_id=header.id AND coalesce((part.duration_evidence#>>'{planQuantity,payableMinutes}')::integer,(part.duration_evidence->>'attributedPayableMinutes')::integer,part.allocated_payable_minutes)>0
       AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(credit.dated_credit->'parts') item
        WHERE item->>'sequence'=part.sequence::text AND item->>'date'=part.calendar_date::text AND item->>'dayClass'=part.day_class
         AND item->>'sourceMinutes'=coalesce(part.duration_evidence#>>'{planQuantity,payableMinutes}',part.duration_evidence->>'attributedPayableMinutes',part.allocated_payable_minutes::text)
         AND item->>'rule'=ANY(CASE WHEN credit.dated_credit->>'path'='claim' THEN ARRAY['claimWindow']
          WHEN part.day_class='normal' THEN ARRAY['extendedHours'] WHEN part.day_class='rest' THEN ARRAY['measuredRestDay','tableRestDay']
          WHEN part.day_class IN('publicHoliday','replacementHoliday') THEN ARRAY['measuredHoliday','tableHoliday'] ELSE NULL END)
         AND coalesce(item->>'qualifyingMinutes','')~'^[0-9]{1,4}$' AND coalesce(item->>'countedMinutes','')~'^[0-9]{1,4}$'
         AND coalesce(item->>'days','')~'^[0-9]{1,4}(\.[0-9]{1,2})?$'
         AND (item->>'qualifyingMinutes')::integer<=(item->>'sourceMinutes')::integer
         AND (item->>'countedMinutes')::integer<=(item->>'qualifyingMinutes')::integer))
     AND (SELECT sum((item->>'countedMinutes')::integer) FROM jsonb_array_elements(credit.dated_credit->'parts') item)=credit.ot_minutes
     AND (SELECT sum((item->>'days')::numeric) FROM jsonb_array_elements(credit.dated_credit->'parts') item)=credit.days_credited))) THEN
  RAISE EXCEPTION 'TOIL credit must bind a reviewed subset of the current policy duration and class' USING ERRCODE='23514';END IF;
 -- The mandatory SECURITY DEFINER ab coverage trigger independently validates the private
 -- physical proof next. This invoker trigger must never grant app EXECUTE on that owner.

 RETURN NEW;
END $$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
