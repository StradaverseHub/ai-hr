-- 10590: Replacement Credit Configuration, a fixed calendar expiry date (board cc6006e7, plan revision 3, stage 3, point 10).
--
-- A company may let its credits expire on a day and a month, such as 31 December, instead of a number of days or months.
-- toil_policy.expiry_unit gains the value 'fixed_date', and two new columns hold the month and the day. The date itself is
-- worked out once, when a credit is granted (lib/replacement-credit-expiry.ts resolveExpiry: the next such date on or after
-- the basis date; 29 February is 28 February in a year without one), and kept on the credit in expires_on, as today.
-- NO BACKFILL and no UPDATE: every policy keeps its unit, every credit keeps its expires_on, and the expiry and year-end
-- runs go on reading expires_on only.
--
-- THE WEB VERSION BEFORE THIS ONE MUST NEVER WORK OUT A WRONG DATE. It reads any unit it does not know as days, and its
-- settings page would save 'days' over a fixed date it cannot show. Two rules here make it refuse instead:
--   1. toil_policy: the month and the day are set exactly when the unit is 'fixed_date'. The earlier version does not know
--      the two columns, so its save of such a company leaves them set beside 'days' and is refused.
--   2. toil_accrual.expiry_rule: which rule gave a credit its expiry date. This version writes it on every credit; the
--      earlier one leaves it NULL, and then the trigger refuses a credit under a policy on a fixed date. The trigger's WHEN
--      is false for a credit that names its rule, so the function never runs for this version.
-- Companies on days or months are not affected by either rule, on either version.
--
-- Writers reviewed. toil_policy: core/toil.ts setToilPolicy writes the unit and both columns together, on insert and on
-- update; core/module-activation.ts and core/replacement-credit-settings.ts never write them (an inserted row takes the
-- default 'days' with both NULL). toil_accrual: core/toil.ts bankToilCreditTx is the only writer of new credits.
-- expiry_rule is NULL on every credit granted before this and is never filled in: they do not record their rule.
--
-- The new enum value is compared as text here on purpose: a value added by ALTER TYPE cannot be used as the enum before the
-- transaction that adds it commits, and the migrator runs all pending migrations in one.
--
-- Locks: every column is nullable without a default, so no table is rewritten. The two CHECKs read each table once under its
-- ACCESS EXCLUSIVE lock: toil_policy holds one row per company, toil_accrual one row per credit. lock_timeout bounds the
-- wait. No policy or grant changes: both tables have table-level grants to ai_hr_app and their own row security. Applies as
-- the restricted owner, which owns the type and both tables.
--
-- Rollback: leave this in place under the earlier web version, for the reasons above. To remove it, first move every company
-- off 'fixed_date', then drop the trigger, the function, the two constraints and the three columns. The enum value stays
-- (PostgreSQL cannot drop one) and does nothing.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TYPE public.toil_expiry_unit ADD VALUE IF NOT EXISTS 'fixed_date';
--> statement-breakpoint
ALTER TABLE public.toil_policy ADD COLUMN expiry_fixed_month integer, ADD COLUMN expiry_fixed_day integer;
--> statement-breakpoint
ALTER TABLE public.toil_policy ADD CONSTRAINT toil_policy_expiry_fixed_date_check CHECK (
  CASE WHEN expiry_unit::text = 'fixed_date' THEN
    expiry_fixed_month IS NOT NULL AND expiry_fixed_day IS NOT NULL
    AND expiry_fixed_month BETWEEN 1 AND 12
    AND expiry_fixed_day BETWEEN 1 AND
      CASE WHEN expiry_fixed_month = 2 THEN 29 WHEN expiry_fixed_month IN (4, 6, 9, 11) THEN 30 ELSE 31 END
  ELSE expiry_fixed_month IS NULL AND expiry_fixed_day IS NULL END
);
--> statement-breakpoint
ALTER TABLE public.toil_accrual ADD COLUMN expiry_rule text;
--> statement-breakpoint
ALTER TABLE public.toil_accrual ADD CONSTRAINT toil_accrual_expiry_rule_check
  CHECK (expiry_rule IS NULL OR expiry_rule IN ('days', 'months', 'fixed_date', 'typed'));
--> statement-breakpoint
CREATE FUNCTION app.guard_toil_accrual_expiry_rule() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.toil_policy p WHERE p.id = NEW.policy_id AND p.expiry_unit::text = 'fixed_date') THEN
    RAISE EXCEPTION 'A credit under a fixed calendar expiry date must name the rule its expiry date came from';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_toil_accrual_expiry_rule() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER toil_accrual_expiry_rule_guard BEFORE INSERT ON public.toil_accrual FOR EACH ROW
  WHEN (NEW.expiry_rule IS NULL AND NEW.policy_id IS NOT NULL)
  EXECUTE FUNCTION app.guard_toil_accrual_expiry_rule();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
