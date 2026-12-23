-- Board a32e894e Stages 2 and 3 (owner decisions of 21 December 2026): carry forward per entitlement table, and the
-- Payroll Impact tab's unpaid-leave pay item. Number 10370 (journal index 13770, when 1795495010370), allocated by the
-- release coordinator on 22 December 2026, above 10360 (0bf0b3f9, batch25); first proposed as 10350
-- (docs/MIGRATION-ALLOCATION.md). It carries no deployment authority.
-- ADR: docs/adr/2026-12-21-entitlement-table-carry-forward.md.
--
-- 1. Preflight (read-only). The seed runs as the tables' owner, which row security skips unless it is forced; forced,
--    it would update no row and report zero instead of failing.
-- 2. entitlement_template gains seven nullable columns: its own carry forward (method, days, percentage and the expiry
--    in the leave type's own shape). CHECKs are added NOT VALID and validated in their own statement.
-- 3. The seed, one set-based statement over every tenant: every table version, closed ones included, gets the carry
--    its leave type resolves to TODAY, by the engine's own branches (core/leave-table-carry.ts `tableCarryFromRules`,
--    which is this statement in TypeScript, and core/leave-compute.ts `applyLeaveTypeRules` / `carryEnabled`):
--      · a leave type with any rule of its own (`hasAnyLeaveTypeRule`): carry off ⇒ 'none'; a percentage above 0 ⇒
--        'percent' with its maximum (when above 0) as the table's limit; otherwise 'fixed' with its maximum. The expiry
--        mode is copied, and the months / month-day only when the engine would read them (1..12; a real day).
--      · a leave type with no rule of its own reads each range's own Carry Forward Days today ⇒ 'fixed' with no table
--        figure, so every range keeps its own figure and one without carries 0, as now.
--    NOTHING READS THESE COLUMNS YET. The engines read a table's carry only for a leave type HR has confirmed
--    (step 4's column), and only for leave years opening from the confirmed year, so no balance, grant, forfeit,
--    expiry or report moves on release. Idempotent: a seeded row is no longer NULL, so a second run matches nothing.
-- 4. leave_type gains four nullable columns: the carry switch (`carry_by_table_from_year`, with who confirmed it and
--    when) and Stage 3's `unpaid_pay_item_id` (a reference to pay_component, ON DELETE SET NULL). All NULL on every
--    row: every leave type keeps its own carry forward, and every payslip keeps its unnamed unpaid-leave figure. No
--    CHECK on leave_type (a NOT VALID check still fires on every later UPDATE of the table); the services validate.
-- 5. The counts, as NOTICEs in the deploy log: versions seeded per method, and tables whose ranges hold a Carry Forward
--    Days figure their leave type ignores today (where a switch could change what someone carries).
--
-- Writers of entitlement_template reviewed: core/entitlement-template.ts createEntitlementTemplate (from this release
-- writes the carry posted, or its leave type's seed), updateEntitlementTemplateTx (in place: keeps or replaces the
-- carry; supersede: the successor inherits it unless a new one is posted) and copyEntitlementTablesTx (copies it). No
-- other code inserts or updates the table. Writers of leave_type reviewed as for 10170: none names the new columns
-- except core/leave-unpaid-pay-item.ts (unpaid_pay_item_id, validated as a visible, non-archived, non-statutory
-- deduction item) and core/table-carry.ts (the switch); duplicateLeaveType copies unpaid_pay_item_id and not the
-- switch. The rule-version trigger (0925, as replaced by 9500 and 10030) moves leave_type.rule_version when the switch
-- or the pay item changes, as for any stored rule.
-- No grant or policy changes: the columns inherit the tables' existing row security and table privileges (0001, 0396).
DO $preflight$
BEGIN
 IF (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.entitlement_template'::regclass)
  OR (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.leave_type'::regclass) THEN
  RAISE EXCEPTION '10370: row security is forced on entitlement_template or leave_type, so the owner''s seed would see no row' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.entitlement_template
 ADD COLUMN carry_method text,
 ADD COLUMN carry_days numeric(6,2),
 ADD COLUMN carry_percent numeric(5,2),
 ADD COLUMN carry_expiry_mode text,
 ADD COLUMN carry_expiry_months integer,
 ADD COLUMN carry_expiry_month integer,
 ADD COLUMN carry_expiry_day integer;
--> statement-breakpoint
ALTER TABLE public.entitlement_template
 ADD CONSTRAINT entitlement_template_carry_method_check
  CHECK (carry_method IS NULL OR carry_method IN ('none','fixed','percent')) NOT VALID,
 ADD CONSTRAINT entitlement_template_carry_days_check
  CHECK (carry_days IS NULL OR (carry_days >= 0 AND carry_days <= 999)) NOT VALID,
 ADD CONSTRAINT entitlement_template_carry_percent_check
  CHECK (carry_percent IS NULL OR (carry_percent >= 0 AND carry_percent <= 100)) NOT VALID,
 ADD CONSTRAINT entitlement_template_carry_expiry_check
  CHECK ((carry_expiry_mode IS NULL OR carry_expiry_mode IN ('date','months'))
   AND (carry_expiry_months IS NULL OR carry_expiry_months BETWEEN 1 AND 12)
   AND ((carry_expiry_month IS NULL) = (carry_expiry_day IS NULL))
   AND (carry_expiry_month IS NULL OR (carry_expiry_month BETWEEN 1 AND 12 AND carry_expiry_day BETWEEN 1 AND 31))) NOT VALID;
--> statement-breakpoint
DO $seed$
DECLARE n_none bigint;n_fixed bigint;n_percent bigint;n_ignored bigint;
BEGIN
 WITH rules AS (
  SELECT t.id,
   (t.accrual_method IS NOT NULL OR t.accrual_day IS NOT NULL OR t.carry_forward_max IS NOT NULL
    OR t.carry_forward_percent IS NOT NULL OR t.carry_forward_enabled IS NOT NULL OR t.carry_forward_expiry_mode IS NOT NULL
    OR t.carry_forward_expiry_months IS NOT NULL OR t.carry_forward_expiry_month IS NOT NULL OR t.carry_forward_expiry_day IS NOT NULL
    OR t.rounding_method IS NOT NULL OR t.rounding_bands IS NOT NULL OR t.max_balance_days IS NOT NULL) AS ruled,
   greatest(0::numeric, coalesce(nullif(t.carry_forward_max,'NaN'::numeric),0)) AS mx,
   least(100::numeric, greatest(0::numeric, nullif(t.carry_forward_percent,'NaN'::numeric))) AS pct,
   t.carry_forward_enabled AS en,
   CASE WHEN t.carry_forward_expiry_mode='months' THEN 'months' ELSE 'date' END AS xmode,
   CASE WHEN t.carry_forward_expiry_months BETWEEN 1 AND 12 THEN t.carry_forward_expiry_months END AS xmonths,
   -- Nested CASE, not AND: make_date must never see a month outside 1..12 (CASE fixes the order; AND does not).
   -- 2024 is a leap year, so 29 February is a real day, as isValidMonthDay accepts it.
   CASE WHEN t.carry_forward_expiry_month BETWEEN 1 AND 12 THEN
    CASE WHEN t.carry_forward_expiry_day >= 1
      AND t.carry_forward_expiry_day <= extract(day FROM (make_date(2024,t.carry_forward_expiry_month,1) + interval '1 month - 1 day'))
     THEN t.carry_forward_expiry_month END END AS xmonth,
   CASE WHEN t.carry_forward_expiry_month BETWEEN 1 AND 12 THEN
    CASE WHEN t.carry_forward_expiry_day >= 1
      AND t.carry_forward_expiry_day <= extract(day FROM (make_date(2024,t.carry_forward_expiry_month,1) + interval '1 month - 1 day'))
     THEN t.carry_forward_expiry_day END END AS xday
  FROM public.leave_type t
 ), seed AS (
  SELECT
   CASE
    WHEN NOT r.ruled THEN 'fixed'
    WHEN NOT (coalesce(r.pct,0) > 0 OR coalesce(r.en, r.mx > 0)) THEN 'none'
    WHEN coalesce(r.pct,0) > 0 THEN 'percent'
    ELSE 'fixed'
   END AS method,
   r.*
  FROM rules r
 ), s AS (
  UPDATE public.entitlement_template et
  SET carry_method=seed.method,
   carry_days=CASE
    WHEN NOT seed.ruled THEN NULL
    WHEN seed.method='none' THEN NULL
    WHEN seed.method='percent' THEN nullif(seed.mx,0)
    ELSE seed.mx END,
   carry_percent=CASE WHEN seed.ruled AND seed.method='percent' THEN seed.pct END,
   carry_expiry_mode=CASE WHEN seed.ruled THEN seed.xmode ELSE 'date' END,
   carry_expiry_months=CASE WHEN seed.ruled THEN seed.xmonths END,
   carry_expiry_month=CASE WHEN seed.ruled THEN seed.xmonth END,
   carry_expiry_day=CASE WHEN seed.ruled THEN seed.xday END
  FROM seed
  WHERE et.leave_type_id=seed.id
   AND et.carry_method IS NULL
  RETURNING et.carry_method
 )
 SELECT count(*) FILTER (WHERE carry_method='none'),count(*) FILTER (WHERE carry_method='fixed'),count(*) FILTER (WHERE carry_method='percent')
 INTO n_none,n_fixed,n_percent
 FROM s;
 SELECT count(DISTINCT et.lineage_id)
 INTO n_ignored
 FROM public.entitlement_template et
 WHERE et.valid_to IS NULL
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(et.service_bands)='array' THEN et.service_bands ELSE '[]'::jsonb END) b
   WHERE jsonb_typeof(b->'carryForwardDays')='number');
 RAISE NOTICE '10370: seeded the carry forward of % entitlement table version(s): % No Carry Forward, % Fixed Days, % Percentage, each from its leave type',
  n_none+n_fixed+n_percent,n_none,n_fixed,n_percent;
 RAISE NOTICE '10370: % running table(s) hold a per-range Carry Forward Days figure; nothing reads the table carry until HR confirms the leave type after the comparison',
  n_ignored;
END $seed$;
--> statement-breakpoint
ALTER TABLE public.entitlement_template VALIDATE CONSTRAINT entitlement_template_carry_method_check;
--> statement-breakpoint
ALTER TABLE public.entitlement_template VALIDATE CONSTRAINT entitlement_template_carry_days_check;
--> statement-breakpoint
ALTER TABLE public.entitlement_template VALIDATE CONSTRAINT entitlement_template_carry_percent_check;
--> statement-breakpoint
ALTER TABLE public.entitlement_template VALIDATE CONSTRAINT entitlement_template_carry_expiry_check;
--> statement-breakpoint
ALTER TABLE public.leave_type
 ADD COLUMN unpaid_pay_item_id uuid,
 ADD COLUMN carry_by_table_from_year integer,
 ADD COLUMN carry_by_table_confirmed_at timestamptz,
 ADD COLUMN carry_by_table_confirmed_by uuid;
--> statement-breakpoint
ALTER TABLE public.leave_type
 ADD CONSTRAINT leave_type_unpaid_pay_item_id_pay_component_id_fk
 FOREIGN KEY (unpaid_pay_item_id) REFERENCES public.pay_component(id) ON DELETE SET NULL NOT VALID;
--> statement-breakpoint
ALTER TABLE public.leave_type VALIDATE CONSTRAINT leave_type_unpaid_pay_item_id_pay_component_id_fk;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
