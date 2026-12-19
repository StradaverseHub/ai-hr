-- 10230 — System Configuration > Holiday: one holiday for several states (board 2f9fa1de, stage 1).
-- The Holidays dialog's National / State becomes a multi-select. Saving one holiday for several states writes one
-- holiday row per state (holiday_uq and holiday_scope_excl are unchanged, so every reader keeps reading one row per
-- state) and ties the rows together with a shared holiday_set_id. The list shows one line per set; edit and delete
-- change the whole set in one transaction (core/admin.ts). NULL means a set of its own row: national rows, single-state
-- rows, company and Holiday Group rows keep NULL.
-- Additive: one nullable column and one index. No grant, policy, constraint, function or trigger definition changes;
-- row security already covers the table.
-- Backfill, one set-based UPDATE: state rows that share tenant, country, date, name, holiday type, company and Holiday
-- Group, with more than one state, get one new set id per group. The replacement-holiday re-queue trigger (0547,
-- replacement_holiday_dirty, FOR EACH ROW) would re-queue every employment of the tenant once per updated row, although
-- no date or scope changes, so that one trigger is held for the backfill only (0174 and 0665 precedents). The table
-- lock taken by DISABLE TRIGGER holds other holiday writes until the migration commits, so none is missed.
ALTER TABLE "holiday" ADD COLUMN "holiday_set_id" uuid;--> statement-breakpoint
CREATE INDEX "holiday_set_idx" ON "holiday" USING btree ("tenant_id","holiday_set_id");--> statement-breakpoint
ALTER TABLE "holiday" DISABLE TRIGGER "replacement_holiday_dirty";--> statement-breakpoint
WITH sets AS MATERIALIZED (
  SELECT tenant_id, country, holiday_date, name, holiday_type, company_id, holiday_group_id, gen_random_uuid() AS set_id
  FROM holiday
  WHERE state IS NOT NULL
  GROUP BY tenant_id, country, holiday_date, name, holiday_type, company_id, holiday_group_id
  HAVING count(*) > 1
)
UPDATE holiday h SET holiday_set_id = s.set_id
FROM sets s
WHERE h.state IS NOT NULL
  AND h.tenant_id = s.tenant_id AND h.country = s.country AND h.holiday_date = s.holiday_date
  AND h.name = s.name AND h.holiday_type = s.holiday_type
  AND h.company_id IS NOT DISTINCT FROM s.company_id
  AND h.holiday_group_id IS NOT DISTINCT FROM s.holiday_group_id;--> statement-breakpoint
ALTER TABLE "holiday" ENABLE TRIGGER "replacement_holiday_dirty";
